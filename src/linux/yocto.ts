// A practice Yocto Project 6.0 ("Wrynose") setup on the PC: bitbake-setup, the build
// environment, configuration fragments, layers, recipes, bitbake builds into tmp/deploy,
// and booting the image with runqemu. The steps, file names and messages follow the real
// tools; the "build" takes seconds instead of hours.

import type { FileNode, LinuxSystem } from "./system";
import type { IO, Shell } from "./shell";
import { compileC, encodeElf } from "./devtools";
import { BUSYBOX_APPLETS, wait } from "./buildroot";

type Cmd = (args: string[], stdin: string, io: IO, sh: Shell) => Promise<number> | number;

export const YOCTO_VERSION = "6.0";
export const YOCTO_CODENAME = "wrynose";
const HOME = "/home/learner";
const SETUP = `${HOME}/poky-${YOCTO_CODENAME}`;
const BUILD = `${SETUP}/build`;
const LAYERS = `${SETUP}/layers`;
const KVER = "6.18.12";
const MIT_MD5 = "0835ade698e0bcf8506ecda2f7b4f302";

export const EDA_RECIPE = `SUMMARY = "Says hello from your own Yocto image"
LICENSE = "MIT"
LIC_FILES_CHKSUM = "file://\${COMMON_LICENSE_DIR}/MIT;md5=${MIT_MD5}"

SRC_URI = "file://eda-hello.c"
S = "\${UNPACKDIR}"

do_compile() {
    \${CC} \${CFLAGS} \${LDFLAGS} -o eda-hello \${S}/eda-hello.c
}

do_install() {
    install -d \${D}\${bindir}
    install -m 0755 eda-hello \${D}\${bindir}
}
`;
const EDA_C = `#include <stdio.h>

int main(void)
{
    printf("Hello from your own Yocto image!\\n");
    return 0;
}
`;

/** Recipes that live in the layers bitbake-setup fetches (openembedded-core and meta-yocto). */
const CORE_RECIPES: Record<string, { ver: string; layer: string; dir: string; bins: string[]; image?: boolean; summary: string }> = {
  "core-image-minimal": { ver: "1.0", layer: "core", dir: "recipes-core/images", bins: [], image: true, summary: "A small image just capable of allowing a device to boot." },
  "core-image-base": { ver: "1.0", layer: "core", dir: "recipes-core/images", bins: [], image: true, summary: "A console-only image that fully supports the target device hardware." },
  "core-image-full-cmdline": { ver: "1.0", layer: "core", dir: "recipes-extended/images", bins: [], image: true, summary: "A console-only image with more full-featured Linux system functionality installed." },
  busybox: { ver: "1.37.0", layer: "core", dir: "recipes-core/busybox", bins: [], summary: "Tiny versions of many common UNIX utilities in a single small executable." },
  dropbear: { ver: "2025.88", layer: "core", dir: "recipes-core/dropbear", bins: ["dropbear", "dbclient"], summary: "A lightweight SSH and SCP implementation" },
  "i2c-tools": { ver: "4.4", layer: "core", dir: "recipes-devtools/i2c-tools", bins: ["i2cdetect", "i2cget", "i2cset"], summary: "Set of i2c tools for linux" },
  python3: { ver: "3.13.9", layer: "core", dir: "recipes-devtools/python", bins: ["python3"], summary: "The Python Programming Language" },
  "linux-yocto": { ver: KVER, layer: "core", dir: "recipes-kernel/linux", bins: [], summary: "Linux kernel" },
};
const FRAGMENTS: Record<string, string> = {
  "core/yocto/root-login-with-empty-password": "Allow root to log in with no password (development images only)",
  "core/yocto/sstate-mirror-cdn": "Use the Yocto Project's shared state mirror to download prebuilt results",
  "machine/qemuarm64": "Build for an emulated 64-bit ARM board (QEMU)",
  "machine/qemux86-64": "Build for an emulated 64-bit x86 PC (QEMU)",
  "machine/raspberrypi5": "Raspberry Pi 5 (needs the meta-raspberrypi layer)",
  "distro/poky": "Poky, the Yocto Project's reference distribution",
};

// ------------------------------------------------------------------ state

interface YState {
  /** Recipes built (name -> version), and images built with what went in. */
  built: Map<string, string>;
  images: Map<string, string[]>;
  sstate: number;
}
const STATE = new WeakMap<LinuxSystem, YState>();
const ys = (sys: LinuxSystem) => { let s = STATE.get(sys); if (!s) { s = { built: new Map(), images: new Map(), sstate: 0 }; STATE.set(sys, s); } return s; };

export function initYocto(sys: LinuxSystem) {
  sys.mkdirs(`${HOME}/yocto-files/eda-hello/files`, 0o755, "learner");
  sys.writeNew(`${HOME}/yocto-files/eda-hello/eda-hello_1.0.bb`, EDA_RECIPE, 0o644, "learner");
  sys.writeNew(`${HOME}/yocto-files/eda-hello/files/eda-hello.c`, EDA_C, 0o644, "learner");
  sys.writeNew(`${HOME}/yocto-files/README`, "A ready-made recipe for your own program. Copy the eda-hello folder into your layer, in a recipes-eda folder.\n", 0o644, "learner");
}

// ------------------------------------------------------------------ reading the configuration

const read = (sys: LinuxSystem, p: string) => sys.find(p)?.content ?? "";
function layersOf(sys: LinuxSystem): string[] {
  const t = read(sys, `${BUILD}/conf/bblayers.conf`);
  const m = /BBLAYERS\s*\?*=\s*"([^"]*)"/.exec(t);
  return (m?.[1] ?? "").split(/\s+/).filter((p) => p && p !== "\\").map((p) => p.replace("${TOPDIR}", BUILD));
}
const bblayers = (ls: string[]) => `# POKY_BBLAYERS_CONF_VERSION is increased each time build/conf/bblayers.conf\n# changes incompatibly\nPOKY_BBLAYERS_CONF_VERSION = "2"\n\nBBPATH = "\${TOPDIR}"\nBBFILES ?= ""\n\nBBLAYERS ?= " \\\n${ls.map((l) => `  ${l} \\\n`).join("")}  "\n`;
const layerName = (sys: LinuxSystem, path: string) => /BBFILE_COLLECTIONS\s*\+=\s*"(\S+)"/.exec(read(sys, `${path}/conf/layer.conf`))?.[1] ?? path.split("/").pop()!;
function fragments(sys: LinuxSystem): string[] {
  const t = read(sys, `${BUILD}/conf/toolcfg.conf`);
  return [...t.matchAll(/OE_FRAGMENTS\s*\+=\s*"([^"]*)"/g)].flatMap((m) => m[1].split(/\s+/)).filter(Boolean);
}
const machineOf = (sys: LinuxSystem) => fragments(sys).find((f) => f.startsWith("machine/"))?.slice(8) ?? "qemux86-64";

/** local.conf plus the fragments: the variables a build sees. Returns an error for old-style syntax. */
function confVars(sys: LinuxSystem): { vars: Map<string, string>; err?: string } {
  const vars = new Map<string, string>([["DISTRO", "poky"], ["MACHINE", machineOf(sys)], ["IMAGE_INSTALL", "packagegroup-core-boot run-postinsts"]]);
  const lines = read(sys, `${BUILD}/conf/local.conf`).split("\n");
  for (let i = 0; i < lines.length; i++) {
    const l = lines[i].trim();
    if (!l || l.startsWith("#")) continue;
    const old = /^(\w+)_(append|prepend|remove)\b/.exec(l);
    if (old) return { vars, err: `ERROR: Variable ${old[1]}_${old[2]} contains an operation using the old override syntax. Please convert this layer/metadata before attempting to use with a newer bitbake.\n(Since Yocto 3.4 it's ${old[1]}:${old[2]}, with a colon.)\n` };
    const m = /^([\w:]+)\s*(\+=|=\+|\?\?=|\?=|:=|=)\s*"(.*)"\s*$/.exec(l);
    if (!m) { return { vars, err: `ERROR: ParseError at ${BUILD}/conf/local.conf:${i + 1}: unparsed line: '${l}'\n` }; }
    const [, name, op, val] = m;
    const base = name.replace(/:(append|prepend|remove)$/, "");
    const cur = vars.get(base) ?? "";
    if (name.endsWith(":append")) vars.set(base, cur + val);
    else if (name.endsWith(":prepend")) vars.set(base, val + cur);
    else if (name.endsWith(":remove")) vars.set(base, cur.split(/\s+/).filter((w) => w && !val.split(/\s+/).includes(w)).join(" "));
    else if (op === "+=") vars.set(base, `${cur} ${val}`.trim());
    else if (op === "?=" || op === "??=") { if (!vars.has(base) || base === "MACHINE") { if (!vars.has(base)) vars.set(base, val); } }
    else vars.set(base, val);
  }
  return { vars };
}

interface Recipe { name: string; ver: string; layer: string; file: string; text?: string; bins: string[]; image?: boolean; summary: string }
function recipes(sys: LinuxSystem): Map<string, Recipe> {
  const out = new Map<string, Recipe>();
  const ls = layersOf(sys);
  const names = ls.map((l) => layerName(sys, l));
  for (const [n, r] of Object.entries(CORE_RECIPES)) if (names.includes(r.layer)) out.set(n, { name: n, ver: r.ver, layer: r.layer, file: `${LAYERS}/openembedded-core/meta/${r.dir}/${n}_${r.ver}.bb`, bins: r.bins, image: r.image, summary: r.summary });
  const walk = (n: FileNode, path: string, layer: string) => {
    for (const c of n.children.values()) {
      const p = `${path}/${c.name}`;
      if (c.kind === "dir") walk(c, p, layer);
      else if (/\.bb$/.test(c.name) && !p.includes("/openembedded-core/")) {
        const m = /^([\w.+-]+?)_([\w.+-]+)\.bb$/.exec(c.name);
        if (m) out.set(m[1], { name: m[1], ver: m[2], layer, file: p, text: c.content, bins: [m[1]], summary: /SUMMARY\s*=\s*"([^"]*)"/.exec(c.content)?.[1] ?? "" });
      }
    }
  };
  for (const l of ls) { const n = sys.find(l); if (n && !l.includes("/openembedded-core/") && !l.includes("/meta-yocto/")) walk(n, l, layerName(sys, l)); }
  return out;
}

// ------------------------------------------------------------------ bitbake-setup

const bitbakeSetup: Cmd = async (args, _i, io, sh) => {
  const s = sh.sys;
  if (args[0] === "list") {
    io.out(`Available configurations:\npoky-${YOCTO_CODENAME}\tPoky reference distribution, Yocto ${YOCTO_VERSION} (${YOCTO_CODENAME[0].toUpperCase() + YOCTO_CODENAME.slice(1)}, LTS)\npoky-master\tPoky reference distribution, development branch\noe-nodistro-${YOCTO_CODENAME}\tOpenEmbedded-Core only, no distro\n`);
    return 0;
  }
  if (args[0] !== "init") { io.err("usage: bitbake-setup [-h] {init,list,status,update,install-buildtools,settings} ...\n"); return 2; }
  const rest = args.slice(1).filter((a) => a !== "--non-interactive");
  if (!args.includes("--non-interactive") || rest.length < 4) {
    io.err(`(bitbake-setup init asks four questions: the configuration, the bitbake configuration, the MACHINE and the DISTRO. This terminal can't answer menus, so give them on the command line:)\nbitbake-setup init --non-interactive poky-${YOCTO_CODENAME} poky distro/poky machine/qemuarm64\n`);
    return 2;
  }
  const [conf, , distro, machine] = rest;
  if (conf !== `poky-${YOCTO_CODENAME}` && conf !== "poky-master") { io.err(`ERROR: Configuration '${conf}' not found. Run bitbake-setup list.\n`); return 1; }
  if (!FRAGMENTS[machine] || !machine.startsWith("machine/")) { io.err(`ERROR: Unknown machine fragment '${machine}'. Choose from: ${Object.keys(FRAGMENTS).filter((f) => f.startsWith("machine/qemu")).join(", ")}\n`); return 1; }
  const dir = `${s.cwd === "/" ? "" : s.cwd}/${conf}`;
  if (s.find(dir)) { io.err(`ERROR: Setup directory ${dir} already exists.\n`); return 1; }
  const w = async (t: string, ms = 60) => { io.out(t + "\n"); return wait(ms, io); };
  await w(`Initializing a setup directory in\n    ${dir}`);
  for (const [repo, path] of [["bitbake", "layers/bitbake"], ["openembedded-core", "layers/openembedded-core"], ["meta-yocto", "layers/meta-yocto"], ["yocto-docs", "layers/yocto-docs"]]) {
    if (!(await w(`Fetching layer/tool repository ${repo} into ${dir}/${path}`, 120))) return 130;
  }
  // the tree
  const d = (p: string) => s.mkdirs(p, 0o755, "learner");
  const f = (p: string, c: string) => s.writeNew(p, c, 0o644, "learner");
  const L = `${dir}/layers`;
  const layer = (path: string, coll: string, prio: number) => { d(`${path}/conf`); f(`${path}/conf/layer.conf`, `BBPATH .= ":\${LAYERDIR}"\nBBFILES += "\${LAYERDIR}/recipes-*/*/*.bb \${LAYERDIR}/recipes-*/*/*.bbappend"\nBBFILE_COLLECTIONS += "${coll}"\nBBFILE_PATTERN_${coll} = "^\${LAYERDIR}/"\nBBFILE_PRIORITY_${coll} = "${prio}"\nLAYERSERIES_COMPAT_${coll} = "${YOCTO_CODENAME}"\n`); };
  layer(`${L}/openembedded-core/meta`, "core", 5);
  for (const [n, r] of Object.entries(CORE_RECIPES)) { d(`${L}/openembedded-core/meta/${r.dir}`); f(`${L}/openembedded-core/meta/${r.dir}/${n}_${r.ver}.bb`, `SUMMARY = "${r.summary}"\n`); }
  d(`${L}/openembedded-core/meta/files/common-licenses`);
  f(`${L}/openembedded-core/meta/files/common-licenses/MIT`, "Permission is hereby granted, free of charge, to any person obtaining a copy...\n");
  d(`${L}/openembedded-core/scripts`);
  layer(`${L}/meta-yocto/meta-poky`, "yocto", 5);
  d(`${L}/meta-yocto/meta-poky/conf/distro`);
  f(`${L}/meta-yocto/meta-poky/conf/distro/poky.conf`, `DISTRO = "poky"\nDISTRO_NAME = "Poky (Yocto Project Reference Distro)"\nDISTRO_VERSION = "${YOCTO_VERSION}"\nDISTRO_CODENAME = "${YOCTO_CODENAME}"\n`);
  layer(`${L}/meta-yocto/meta-yocto-bsp`, "yoctobsp", 5);
  d(`${L}/bitbake/bin`);
  d(`${dir}/config`);
  f(`${dir}/config/config-upstream.json`, `{\n  "configuration": "${conf}",\n  "bitbake-config": "poky",\n  "fragments": ["${distro}", "${machine}"]\n}\n`);
  const B = `${dir}/build`;
  d(`${B}/conf`);
  f(`${B}/conf/bblayers.conf`, bblayers([`${L}/openembedded-core/meta`, `${L}/meta-yocto/meta-poky`, `${L}/meta-yocto/meta-yocto-bsp`]));
  f(`${B}/conf/local.conf`, `#\n# This file is your local configuration file and is where all local user settings\n# are placed. The comments in this file give some guide to the options a new user\n# to the system might want to change but pretty much any configuration which is\n# local to this build can be set here.\n#\n# MACHINE and DISTRO come from configuration fragments (see conf/toolcfg.conf\n# and bitbake-config-build list-fragments).\n#\n# Add packages to every image built here, for example:\n#IMAGE_INSTALL:append = " i2c-tools"\n\nCONF_VERSION = "2"\n`);
  f(`${B}/conf/toolcfg.conf`, `# Written by bitbake-config-build. Don't edit by hand.\nOE_FRAGMENTS += "${distro} ${machine}"\n`);
  f(`${B}/README`, "This is a build directory. Set up the environment first:\n    source init-build-env\nthen build an image:\n    bitbake core-image-minimal\n");
  f(`${B}/init-build-env`, `# Source this file: it sets up the shell to run bitbake in this build directory.\n# YOCTO-INIT-ENV\ncd ${B}\nexport BUILDDIR=${B}\nexport BBPATH=${B}\nexport PATH=${L}/bitbake/bin:${L}/openembedded-core/scripts:$PATH\necho "Poky reference distro build"\necho\necho "### Shell environment set up for builds. ###"\necho\necho "You can now run 'bitbake <target>'"\necho\necho "Common targets are:"\necho "    core-image-minimal"\necho "    core-image-base"\necho "    core-image-full-cmdline"\necho\necho "You can also run generated QEMU images with a command like 'runqemu qemuarm64'."\n`);
  await w(`\nSetup complete. To start building, run:\n    source ${dir.replace(s.cwd + "/", "")}/build/init-build-env\nthen\n    bitbake core-image-minimal`, 0);
  sh.events.add("yocto-setup");
  return 0;
};

// ------------------------------------------------------------------ the environment check

function needEnv(name: string, io: IO, sh: Shell): boolean {
  if (sh.sys.env.BUILDDIR && sh.sys.find(sh.sys.env.BUILDDIR)) return true;
  io.err(`${name}: command not found\n(bitbake and its tools only exist after you set up the build environment: source poky-${YOCTO_CODENAME}/build/init-build-env)\n`);
  return false;
}

// ------------------------------------------------------------------ bitbake-config-build

const configBuild: Cmd = (args, _i, io, sh) => {
  if (!needEnv("bitbake-config-build", io, sh)) return 127;
  const s = sh.sys;
  const p = `${BUILD}/conf/toolcfg.conf`;
  const frags = fragments(s);
  const save = (fs: string[]) => s.writeNew(p, `# Written by bitbake-config-build. Don't edit by hand.\nOE_FRAGMENTS += "${fs.join(" ")}"\n`, 0o644, "learner");
  if (args[0] === "list-fragments") {
    io.out("Available fragments in core layer located at " + `${LAYERS}/openembedded-core/meta` + ":\n\n");
    for (const [k, v] of Object.entries(FRAGMENTS)) if (k.startsWith("core/")) io.out(`${frags.includes(k) ? "Enabled " : "Disabled"} ${k}\t${v}\n`);
    io.out("\nAvailable fragments in yocto layer located at " + `${LAYERS}/meta-yocto/meta-poky` + ":\n\n");
    for (const [k, v] of Object.entries(FRAGMENTS)) if (!k.startsWith("core/")) io.out(`${frags.includes(k) ? "Enabled " : "Disabled"} ${k}\t${v}\n`);
    return 0;
  }
  if (args[0] === "enable-fragment" || args[0] === "disable-fragment") {
    const fr = args[1];
    if (!fr || !FRAGMENTS[fr]) { io.err(`ERROR: Fragment '${fr ?? ""}' doesn't exist in this build's layers. See bitbake-config-build list-fragments.\n`); return 1; }
    if (fr === "machine/raspberrypi5" && !layersOf(s).some((l) => l.endsWith("meta-raspberrypi"))) { io.err(`ERROR: Fragment machine/raspberrypi5 is provided by the meta-raspberrypi layer, which isn't in bblayers.conf.\n`); return 1; }
    let next = frags.filter((f) => f !== fr);
    if (args[0] === "enable-fragment") {
      if (fr.startsWith("machine/") || fr.startsWith("distro/")) next = next.filter((f) => !f.startsWith(fr.split("/")[0] + "/"));
      next.push(fr);
      io.out(`Fragment ${fr} added to ${p}.\n`);
    } else io.out(`Fragment ${fr} removed from ${p}.\n`);
    save(next);
    sh.events.add(`yocto-${args[0] === "enable-fragment" ? "enable" : "disable"}:${fr}`);
    return 0;
  }
  if (args[0] === "show-fragment" && args[1]) { io.out(`${args[1]}: ${FRAGMENTS[args[1]] ?? "(no such fragment)"}\n`); return FRAGMENTS[args[1]] ? 0 : 1; }
  io.err("usage: bitbake-config-build {list-fragments,enable-fragment,disable-fragment,show-fragment} ...\n");
  return 2;
};

// ------------------------------------------------------------------ bitbake-layers

const START_SERVER = "NOTE: Starting bitbake server...\n";
const bitbakeLayers: Cmd = (args, _i, io, sh) => {
  if (!needEnv("bitbake-layers", io, sh)) return 127;
  const s = sh.sys;
  const sub = args[0];
  if (sub === "show-layers") {
    io.out(START_SERVER + `${"layer".padEnd(22)}${"path".padEnd(62)}priority\n${"=".repeat(92)}\n`);
    for (const l of layersOf(s)) io.out(`${layerName(s, l).padEnd(22)}${l.padEnd(62)}${/BBFILE_PRIORITY_\S+\s*=\s*"(\d+)"/.exec(read(s, `${l}/conf/layer.conf`))?.[1] ?? "6"}\n`);
    return 0;
  }
  if (sub === "create-layer") {
    const target = args[1];
    if (!target) { io.err("usage: bitbake-layers create-layer [--priority PRIORITY] [--example-recipe-name EXAMPLERECIPE] layerdir\n"); return 2; }
    const path = s.resolve(target);
    if (s.find(path)) { io.err(`ERROR: Specified layer directory ${path} exists\n`); return 1; }
    const name = path.split("/").pop()!.replace(/^meta-/, "");
    s.mkdirs(`${path}/conf`, 0o755, "learner");
    s.writeNew(`${path}/conf/layer.conf`, `# We have a conf and classes directory, add to BBPATH\nBBPATH .= ":\${LAYERDIR}"\n\n# We have recipes-* directories, add to BBFILES\nBBFILES += "\${LAYERDIR}/recipes-*/*/*.bb \\\n            \${LAYERDIR}/recipes-*/*/*.bbappend"\n\nBBFILE_COLLECTIONS += "${name}"\nBBFILE_PATTERN_${name} = "^\${LAYERDIR}/"\nBBFILE_PRIORITY_${name} = "6"\n\nLAYERDEPENDS_${name} = "core"\nLAYERSERIES_COMPAT_${name} = "${YOCTO_CODENAME}"\n`, 0o644, "learner");
    s.writeNew(`${path}/COPYING.MIT`, "Permission is hereby granted, free of charge, to any person obtaining a copy...\n", 0o644, "learner");
    s.writeNew(`${path}/README`, `This README file contains information on the contents of the ${path.split("/").pop()} layer.\n`, 0o644, "learner");
    s.mkdirs(`${path}/recipes-example/example`, 0o755, "learner");
    s.writeNew(`${path}/recipes-example/example/example_0.1.bb`, `SUMMARY = "bitbake-layers recipe"\nDESCRIPTION = "Recipe created by bitbake-layers"\nLICENSE = "MIT"\n\npython do_display_banner() {\n    bb.plain("***********************************************");\n    bb.plain("*                                             *");\n    bb.plain("*  Example recipe created by bitbake-layers   *");\n    bb.plain("*                                             *");\n    bb.plain("***********************************************");\n}\n\naddtask display_banner before do_build\n`, 0o644, "learner");
    io.out(START_SERVER + `Add your new layer with 'bitbake-layers add-layer ${target}'\n`);
    sh.events.add(`yocto-create-layer:${path}`);
    return 0;
  }
  if (sub === "add-layer" || sub === "remove-layer") {
    const target = args[1];
    if (!target) { io.err(`usage: bitbake-layers ${sub} layerdir\n`); return 2; }
    const path = s.resolve(target);
    const conf = `${BUILD}/conf/bblayers.conf`;
    const cur = layersOf(s);
    if (sub === "add-layer") {
      if (!s.find(path)) { io.err(START_SERVER + `ERROR: Specified layer directory ${path} doesn't exist\n`); return 1; }
      if (!s.find(`${path}/conf/layer.conf`)) { io.err(START_SERVER + `ERROR: Specified layer directory ${path} doesn't contain a conf/layer.conf file\n`); return 1; }
      if (cur.includes(path)) { io.out(START_SERVER + `NOTE: Layer ${path} is already in BBLAYERS\n`); return 0; }
      const compat = /LAYERSERIES_COMPAT_\S+\s*=\s*"([^"]*)"/.exec(read(s, `${path}/conf/layer.conf`))?.[1] ?? "";
      if (!compat.split(/\s+/).includes(YOCTO_CODENAME)) { io.err(START_SERVER + `ERROR: Layer ${layerName(s, path)} is not compatible with the core layer which only supports these series: ${YOCTO_CODENAME} (layer is compatible with ${compat || "nothing"})\n`); return 1; }
      cur.push(path);
    } else {
      if (!cur.includes(path)) { io.err(START_SERVER + `WARNING: No layers matching ${target} found in BBLAYERS\n`); return 0; }
      cur.splice(cur.indexOf(path), 1);
    }
    s.writeNew(conf, bblayers(cur), 0o644, "learner");
    io.out(START_SERVER);
    sh.events.add(`yocto-${sub}:${path}`);
    return 0;
  }
  if (sub === "show-recipes") {
    io.out(START_SERVER + "Loading cache...done.\nParsing recipes...done.\n=== Available recipes: ===\n");
    const filter = args[1];
    for (const r of [...recipes(s).values()].sort((a, b) => a.name.localeCompare(b.name))) if (!filter || r.name.includes(filter)) io.out(`${r.name}:\n  ${r.layer.padEnd(20)}${r.ver}\n`);
    return 0;
  }
  io.err("usage: bitbake-layers [-h] [-d] [-q] <subcommand> ...\nsubcommands: show-layers, add-layer, remove-layer, create-layer, show-recipes, show-appends\n");
  return 2;
};

// ------------------------------------------------------------------ bitbake

/** Check a recipe of your own and compile it. Returns the error bitbake would print. */
function buildOwn(s: LinuxSystem, r: Recipe): { err?: string; elf?: string } {
  const t = r.text ?? "";
  const pv = `${r.name}-${r.ver}-r0`;
  const work = `${BUILD}/tmp/work/cortexa57-poky-linux/${r.name}/${r.ver}`;
  if (!/^LICENSE\s*=/m.test(t)) return { err: `ERROR: ${r.file}: This recipe does not have the LICENSE field set (${r.name})\nERROR: Parsing halted due to errors, see error messages above\n` };
  const srcs = [...(/SRC_URI\s*=\s*"([^"]*)"/.exec(t)?.[1] ?? "").matchAll(/file:\/\/(\S+)/g)].map((m) => m[1]);
  if (srcs.length && !/^LIC_FILES_CHKSUM\s*=/m.test(t)) return { err: `ERROR: ${pv} do_populate_lic: QA Issue: ${r.name}: Recipe file fetches files and does not have license file information (LIC_FILES_CHKSUM) [license-checksum]\nERROR: ${pv} do_populate_lic: Fatal QA errors were found, failing task.\n` };
  const md5 = /md5=([0-9a-f]+)/.exec(t)?.[1];
  if (md5 && md5 !== MIT_MD5) return { err: `ERROR: ${pv} do_populate_lic: QA Issue: ${r.name}: The LIC_FILES_CHKSUM does not match for file://\${COMMON_LICENSE_DIR}/MIT;md5=${md5}\n${r.name}: The new md5 checksum is ${MIT_MD5}\n${r.name}: Check if the license information has changed in ${LAYERS}/openembedded-core/meta/files/common-licenses/MIT to verify that the LICENSE value "MIT" remains valid [license-checksum]\n` };
  const dir = r.file.replace(/\/[^/]*$/, "");
  const files: Record<string, string> = {};
  for (const src of srcs) {
    const n = s.find(`${dir}/files/${src}`) ?? s.find(`${dir}/${r.name}/${src}`) ?? s.find(`${dir}/${r.name}-${r.ver}/${src}`);
    if (!n) return { err: `ERROR: ${pv} do_fetch: Fetcher failure: Unable to find file file://${src} anywhere to unpack. The paths that were searched were:\n    ${dir}/${r.name}-${r.ver}/poky\n    ${dir}/${r.name}/poky\n    ${dir}/files/poky\n    ${dir}/${r.name}-${r.ver}\n    ${dir}/${r.name}\n    ${dir}/files\nERROR: ${pv} do_fetch: Bitbake Fetcher Error: FetchError('Unable to fetch URL from any source.', 'file://${src}')\n` };
    files[src] = n.content;
  }
  const cfile = Object.keys(files).find((f) => f.endsWith(".c"));
  if (!/do_compile\s*\(\)\s*\{[\s\S]*?\$\{CC\}/.test(t) || !cfile) return { err: `ERROR: ${pv} do_compile: no compile command for the program. (do_compile should run \${CC} \${CFLAGS} \${LDFLAGS} -o ${r.name} \${S}/${cfile ?? "file.c"})\n` };
  const c = compileC(cfile, files[cfile], "aarch64", { libs: [], static: false, hasGpiodHeader: false, linker: "aarch64-poky-linux-ld" });
  if (!c.ok) return { err: `ERROR: ${pv} do_compile: ExecutionError('${work}/temp/run.do_compile.4242', 1, None, None)\nERROR: Logfile of failure stored in: ${work}/temp/log.do_compile.4242\nLog data follows:\n| DEBUG: Executing shell function do_compile\n${c.msg.trimEnd().split("\n").map((l) => "| " + l.replace(new RegExp(`^${cfile}`), `${work}/sources/${cfile}`)).join("\n")}\n| ERROR: Execution of '${work}/temp/run.do_compile.4242' failed with exit code 1\nERROR: Task (${r.file}:do_compile) failed with exit code '1'\n` };
  if (!/do_install\s*\(\)\s*\{[\s\S]*?\$\{D\}\$\{bindir\}/.test(t)) return { err: `ERROR: ${pv} do_package_qa: QA Issue: ${r.name}: Files/directories were installed but not shipped in any package, or nothing was installed: do_install must copy the program into \${D}\${bindir} [installed-vs-shipped]\n` };
  return { elf: encodeElf(c.elf!) };
}

const bitbake: Cmd = async (args, _i, io, sh) => {
  if (!needEnv("bitbake", io, sh)) return 127;
  // bitbake prints its errors in the build log, on stdout, so pipes keep them in order.
  const s = sh.sys;
  const st = ys(s);
  let task = "build";
  const targets: string[] = [];
  let env = false;
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-c") task = (args[++i] ?? "").replace(/^do_/, "");
    else if (a === "-e") env = true;
    else if (a === "-k" || a === "-f") continue;
    else if (!a.startsWith("-")) targets.push(a);
  }
  if (!targets.length) { io.out("Nothing to do. Use 'bitbake world' to build everything, or run 'bitbake --help' for usage information.\n"); return 1; }
  const { vars, err: confErr } = confVars(s);
  const quiet = env || task === "listtasks";
  if (!quiet) io.out("Loading cache: 100% |##########################################| Time: 0:00:00\n");
  if (confErr) { io.out(confErr); return 1; }
  const all = recipes(s);
  for (const r of all.values()) if (r.text && !/^LICENSE\s*=/m.test(r.text) && targets.includes(r.name)) { const e = buildOwn(s, r).err!; io.out(e); return 1; }
  if (!quiet) io.out(`Loaded ${1800 + all.size} entries from dependency cache.\nParsing recipes: 100% |########################################| Time: 0:00:01\nParsing of ${960 + all.size} .bb files complete (0 cached, ${960 + all.size} parsed). ${1800 + all.size} targets, 52 skipped, 0 masked, 0 errors.\n`);
  for (const t of targets) {
    if (!all.has(t)) {
      const hint = t === "htop" || t === "nano" ? `\n(${t} isn't in openembedded-core. It's in the meta-oe layer of meta-openembedded: fetch it and bitbake-layers add-layer it.)` : t === "eda-hello" ? "\n(Is your layer added? bitbake-layers show-layers lists the layers bitbake reads.)" : "";
      io.out(`ERROR: Nothing PROVIDES '${t}'${hint}\n`);
      return 1;
    }
  }
  const machine = vars.get("MACHINE")!;
  if (env) {
    const r = all.get(targets[0])!;
    const work = `${BUILD}/tmp/work/${r.image ? `${machine}-poky-linux` : "cortexa57-poky-linux"}/${r.name}/${r.ver}`;
    io.out(`# The final value of every variable for ${r.name}, after all the .conf, .bbclass and .bb files:\nBB_VERSION="2.18.0"\nDISTRO="poky"\nDISTRO_VERSION="${YOCTO_VERSION}"\nMACHINE="${machine}"\nTARGET_SYS="${machine === "qemux86-64" ? "x86_64" : "aarch64"}-poky-linux"\nPN="${r.name}"\nPV="${r.ver}"\nPR="r0"\nWORKDIR="${work}"\nUNPACKDIR="${work}/sources"\nS="${work}/sources"\nD="${work}/image"\nbindir="/usr/bin"\nCC="${machine === "qemux86-64" ? "x86_64" : "aarch64"}-poky-linux-gcc  -mcpu=cortex-a57 --sysroot=${work}/recipe-sysroot"\nDEPLOY_DIR_IMAGE="${BUILD}/tmp/deploy/images/${machine}"\n${r.image ? `IMAGE_INSTALL="${vars.get("IMAGE_INSTALL")}"\nIMAGE_FSTYPES="ext4 tar.bz2"\n` : ""}`);
    return 0;
  }
  if (task === "listtasks") {
    io.out("do_build                       Default task for a recipe - depends on all other normal tasks required to 'build' a recipe\ndo_fetch                       Fetches the source code\ndo_unpack                      Unpacks the source code into a working directory\ndo_patch                       Locates patch files and applies them to the source code\ndo_configure                   Configures the source by enabling and disabling any build-time and configuration options for the software being built\ndo_compile                     Compiles the source in the compilation directory\ndo_install                     Copies files from the compilation directory to a holding area\ndo_package                     Analyzes the content of the holding area and splits it into subsets based on available packages and files\ndo_package_qa                  Runs QA checks on packaged files\ndo_populate_lic                Writes license information for the recipe that is collected later when the image is constructed\ndo_cleansstate                 Removes all output files, shared state cache, and downloaded source files for a target\ndo_listtasks                   Lists all defined tasks for a target\n");
    return 0;
  }
  if (task === "clean" || task === "cleansstate" || task === "cleanall") {
    for (const t of targets) { st.built.delete(t); s.find(`${BUILD}/tmp/work/cortexa57-poky-linux`)?.children.delete(t); }
    if (task !== "clean") st.sstate = Math.max(0, st.sstate - 40);
    io.out(`NOTE: Tasks Summary: Attempted ${targets.length * 2} tasks of which 0 didn't need to be rerun and all succeeded.\n`);
    return 0;
  }
  // a build
  io.out(`NOTE: Resolving any missing task queue dependencies\n\nBuild Configuration:\nBB_VERSION           = "2.18.0"\nBUILD_SYS            = "x86_64-linux"\nNATIVELSBSTRING      = "ubuntu-24.04"\nTARGET_SYS           = "${machine === "qemux86-64" ? "x86_64" : "aarch64"}-poky-linux"\nMACHINE              = "${machine}"\nDISTRO               = "poky"\nDISTRO_VERSION       = "${YOCTO_VERSION}"\nTUNE_FEATURES        = "${machine === "qemux86-64" ? "m64 core2" : "aarch64 crc cortexa57"}"\nTARGET_FPU           = ""\n`);
  for (const l of layersOf(s)) io.out(`${layerName(s, l).padEnd(21)}= "${l.includes("/openembedded-core/") || l.includes("/meta-yocto/") ? `${YOCTO_CODENAME}:4b2f9c1e7a03d65c8f1e2a9b0c7d4e6f5a8b3c21` : "<unknown>:<unknown>"}"\n`);
  io.out("\n");
  // what to build: images pull in what IMAGE_INSTALL names
  const want: Recipe[] = [];
  const add = (n: string) => { const r = all.get(n); if (r && !want.includes(r)) want.push(r); };
  for (const t of targets) {
    const r = all.get(t)!;
    if (r.image) {
      for (const p of (vars.get("IMAGE_INSTALL") ?? "").split(/\s+/).filter(Boolean)) {
        if (p === "packagegroup-core-boot" || p === "run-postinsts") continue;
        if (!all.has(p)) { io.out(`ERROR: Nothing RPROVIDES '${p}' (but ${r.file} RDEPENDS on or otherwise requires it)\nNOTE: Runtime target '${p}' is unbuildable, removing...\nMissing or unbuildable dependency chain was: ['${p}']\nERROR: Required build target '${t}' has no buildable providers.\nMissing or unbuildable dependency chain was: ['${t}', '${p}']\n${/run-postinsts\S/.test(p) ? "(No space before the package name: IMAGE_INSTALL:append = \" eda-hello\" needs the space inside the quotes, because :append glues text on exactly as written.)\n" : ""}`); return 1; }
        add(p);
      }
      add("busybox"); add("linux-yocto");
    }
    add(t);
  }
  const newTasks = want.filter((r) => st.built.get(r.name) !== r.ver);
  const first = st.sstate === 0;
  const wanted = first ? 3412 : st.sstate + newTasks.length * 12;
  const current = first ? 0 : st.sstate;
  io.out(`Initialising tasks: 100% |#######################################| Time: 0:00:0${first ? 3 : 1}\nSstate summary: Wanted ${Math.round(wanted * 0.36)} Local 0 Mirrors 0 Missed ${Math.round(wanted * 0.36) - Math.round(current * 0.36)} Current ${Math.round(current * 0.36)} (0% match, ${Math.round((current / wanted) * 100)}% complete)\nNOTE: Executing Tasks\n`);
  const line = async (t: string, ms = 40) => { io.out(t + "\n"); return wait(ms, io); };
  if (first) for (const r of ["gcc-cross-aarch64 15.2.0", "glibc 2.43", "linux-libc-headers 6.18", "openssl 3.5.4", "systemd-systemctl-native 1.0", "busybox 1.37.0"]) {
    const [n, v] = r.split(" ");
    if (!(await line(`NOTE: recipe ${n}-${v}-r0: task do_compile: Started`, 30))) return 130;
    if (!(await line(`NOTE: recipe ${n}-${v}-r0: task do_compile: Succeeded`, 70))) return 130;
  }
  const work = (r: Recipe) => `${BUILD}/tmp/work/cortexa57-poky-linux/${r.name}/${r.ver}`;
  for (const r of newTasks) {
    if (r.image) continue;
    if (r.text) {
      for (const tk of ["do_fetch", "do_unpack"]) { await line(`NOTE: recipe ${r.name}-${r.ver}-r0: task ${tk}: Started`, 20); }
      const b = buildOwn(s, r);
      if (b.err) { io.out(b.err); io.out(`NOTE: Tasks Summary: Attempted ${wanted - 3} tasks of which ${current} didn't need to be rerun and 1 failed.\n\nSummary: 1 task failed:\n  ${r.file}:do_${/do_(\w+):/.exec(b.err)?.[1] ?? "compile"}\nSummary: There was 1 ERROR message, returning a non-zero exit code.\n`); return 1; }
      for (const tk of ["do_compile", "do_install", "do_package", "do_package_qa"]) await line(`NOTE: recipe ${r.name}-${r.ver}-r0: task ${tk}: Succeeded`, 25);
      const w = work(r);
      s.mkdirs(`${w}/image/usr/bin`, 0o755, "learner");
      s.mkdirs(`${w}/sources`, 0o755, "learner");
      s.mkdirs(`${w}/temp`, 0o755, "learner");
      s.writeNew(`${w}/image/usr/bin/${r.name}`, b.elf!, 0o755, "learner");
      s.writeNew(`${w}/temp/log.do_compile`, `DEBUG: Executing shell function do_compile\naarch64-poky-linux-gcc -mcpu=cortex-a57 ... -o ${r.name} ${w}/sources/${r.name}.c\nDEBUG: Shell function do_compile finished\n`, 0o644, "learner");
      s.writeNew(`${w}/temp/log.do_install`, `DEBUG: Executing shell function do_install\nDEBUG: Shell function do_install finished\n`, 0o644, "learner");
    } else {
      await line(`NOTE: recipe ${r.name}-${r.ver}-r0: task do_compile: Started`, 25);
      await line(`NOTE: recipe ${r.name}-${r.ver}-r0: task do_compile: Succeeded`, r.name === "linux-yocto" ? 120 : 45);
    }
    st.built.set(r.name, r.ver);
  }
  for (const t of targets) {
    const r = all.get(t)!;
    if (!r.image) continue;
    const dep = `${BUILD}/tmp/deploy/images/${machine}`;
    await line(`NOTE: recipe ${t}-1.0-r0: task do_rootfs: Started`, 40);
    await line(`NOTE: recipe ${t}-1.0-r0: task do_rootfs: Succeeded`, 60);
    await line(`NOTE: recipe ${t}-1.0-r0: task do_image_ext4: Succeeded`, 30);
    const pkgs = ["base-files", "base-passwd", "busybox", "busybox-hwclock", "busybox-syslog", "busybox-udhcpc", "init-ifupdown", "initscripts", "kernel-6.18.12-yocto-standard", "libc6", "modutils-initscripts", "netbase", "sysvinit", "update-alternatives-opkg", ...want.filter((w) => !w.image && !["busybox", "linux-yocto"].includes(w.name)).map((w) => w.name)].sort();
    st.images.set(`${machine}:${t}`, pkgs);
    s.mkdirs(dep, 0o755, "learner");
    const sz = (p: string, c: string, kb: number) => { const n = s.writeNew(p, c, 0o644, "learner"); n.size = kb * 1024; };
    sz(`${dep}/Image-${machine}.bin`, "(the Linux kernel)", machine === "qemux86-64" ? 11800 : 24600);
    s.writeNew(`${dep}/Image`, "", 0o777, "learner").link = `Image-${machine}.bin`;
    const extra = want.filter((w) => w.name === "python3").length ? 30000 : 0;
    sz(`${dep}/${t}-${machine}.rootfs.ext4`, "(ext4 root filesystem image)", 9200 + extra);
    sz(`${dep}/${t}-${machine}.rootfs.tar.bz2`, "(root filesystem archive)", 2900 + extra / 3);
    s.writeNew(`${dep}/${t}-${machine}.rootfs.manifest`, pkgs.map((p) => `${p} ${p.startsWith("busybox") ? "cortexa57" : machine} 1.0`).join("\n") + "\n", 0o644, "learner");
    s.writeNew(`${dep}/${t}-${machine}.qemuboot.conf`, `[config_bsp]\ndeploy_dir_image = ${dep}\nmachine = ${machine}\nqb_system_name = qemu-system-${machine === "qemux86-64" ? "x86_64" : "aarch64"}\nqb_default_kernel = Image\nqb_default_fstype = ext4\n`, 0o644, "learner");
    sh.events.add(`yocto-built:${t}`);
  }
  for (const t of targets) sh.events.add(`yocto-built:${t}`);
  const done = first ? 3412 : current + newTasks.length * 12 + 9;
  st.sstate = Math.max(st.sstate, done);
  io.out(`NOTE: Tasks Summary: Attempted ${done} tasks of which ${current} didn't need to be rerun and all succeeded.\n`);
  if (first) io.out(`(A real first build like this runs for 1 to 3 hours and uses about 50 GB. Rebuilds reuse the shared state cache in sstate-cache/, which is why the next one is quick.)\n`);
  return 0;
};

// ------------------------------------------------------------------ runqemu

const runqemu: Cmd = async (args, _i, io, sh) => {
  if (!needEnv("runqemu", io, sh)) return 127;
  const s = sh.sys;
  const st = ys(s);
  const machine = args.find((a) => /^qemu/.test(a)) ?? machineOf(s);
  const image = args.find((a) => /^core-image/.test(a)) ?? [...st.images.keys()].filter((k) => k.startsWith(machine + ":")).map((k) => k.split(":")[1])[0];
  if (!args.includes("nographic")) { io.err("runqemu - INFO - (This terminal has no graphics window. Add nographic: runqemu qemuarm64 nographic. The serial console then appears right here.)\n"); return 1; }
  const pkgs = image ? st.images.get(`${machine}:${image}`) : undefined;
  if (!image || !pkgs) { io.err(`runqemu - ERROR - Failed to find rootfs: ${BUILD}/tmp/deploy/images/${machine}/*.ext4\nrunqemu - INFO - Cleaning up\n(Build an image first: bitbake core-image-minimal.)\n`); return 1; }
  const dep = `${BUILD}/tmp/deploy/images/${machine}`;
  const stamp = (t: number) => `[${t.toFixed(6).padStart(12)}]`;
  io.out(`runqemu - INFO - Running MACHINE=${machine} bitbake -e ...\nruncqemu - INFO - Continuing with the following parameters:\nKERNEL: [${dep}/Image]\nMACHINE: [${machine}]\nFSTYPE: [ext4]\nROOTFS: [${dep}/${image}-${machine}.rootfs.ext4]\nCONFFILE: [${dep}/${image}-${machine}.qemuboot.conf]\n\n`.replace("runcqemu", "runqemu"));
  const lines: [number, string][] = [
    [0, "Booting Linux on physical CPU 0x0000000000 [0x411fd070]"],
    [0, `Linux version ${KVER}-yocto-standard (oe-user@oe-host) (aarch64-poky-linux-gcc (GCC) 15.2.0, GNU ld (GNU Binutils) 2.45) #1 SMP PREEMPT`],
    [0, "Machine model: linux,dummy-virt"],
    [0.132401, "Serial: AMBA PL011 UART driver"],
    [0.181277, "printk: console [ttyAMA0] enabled"],
    [0.611902, "EXT4-fs (vda): mounted filesystem with ordered data mode."],
    [0.634118, "Run /sbin/init as init process"],
  ];
  for (const [t, l] of lines) { io.out(`${stamp(t)} ${l}\n`); if (!(await wait(35, io))) return 130; }
  for (const l of ["INIT: version 3.14 booting", "Starting udev", "Configuring network interfaces... done.", "Starting syslogd/klogd: done", ...(pkgs.includes("dropbear") ? ["Starting Dropbear SSH server: dropbear."] : [])]) { io.out(l + "\n"); await wait(30, io); }
  io.out(`\nPoky (Yocto Project Reference Distro) ${YOCTO_VERSION} ${machine} ttyAMA0\n\n${machine} login: root\n`);
  if (!fragments(s).includes("core/yocto/root-login-with-empty-password")) {
    io.out("Password: \nLogin incorrect\n(root has no password you can type: Poky locks it unless you allow it. For a development image, run bitbake-config-build enable-fragment core/yocto/root-login-with-empty-password, rebuild the image, and boot again.)\nrunqemu - INFO - Host is shutting down QEMU\n");
    sh.events.add("yocto-login-refused");
    return 1;
  }
  const guest = new (sh.constructor as new (sys?: LinuxSystem) => Shell)();
  const g = guest.sys;
  g.hostname = machine;
  g.user = "root";
  g.env.HOME = "/root"; g.env.USER = "root"; g.env.PATH = "/usr/sbin:/usr/bin:/sbin:/bin";
  g.find("/home")?.children.clear();
  g.find("/")?.children.delete("opt");
  g.mkdirs("/root", 0o700, "root");
  g.cwd = "/root";
  g.qemu = true;
  g.release = `${KVER}-yocto-standard`;
  g.dmesg.length = 0;
  for (const [t, l] of lines) g.dmesg.push(`${stamp(t)} ${l}`);
  for (const d of ["/usr/bin", "/usr/sbin"]) g.find(d)?.children.clear();
  g.writeNew("/etc/hostname", machine + "\n", 0o644, "root");
  g.writeNew("/etc/os-release", `ID=poky\nNAME="Poky (Yocto Project Reference Distro)"\nVERSION="${YOCTO_VERSION} (${YOCTO_CODENAME})"\nVERSION_ID=${YOCTO_VERSION}\nVERSION_CODENAME="${YOCTO_CODENAME}"\nPRETTY_NAME="Poky (Yocto Project Reference Distro) ${YOCTO_VERSION} (${YOCTO_CODENAME})"\n`, 0o644, "root");
  const bins = new Set<string>();
  const all = recipes(s);
  for (const p of pkgs) {
    const r = all.get(p);
    if (!r || r.image) continue;
    for (const b of r.bins) {
      bins.add(b);
      const own = s.find(`${BUILD}/tmp/work/cortexa57-poky-linux/${r.name}/${r.ver}/image/usr/bin/${b}`);
      g.writeNew(`/usr/bin/${b}`, own?.content ?? `\u007fELF ${r.name} ${r.ver}`, 0o755, "root");
    }
  }
  guest.allowed = new Set([...BUSYBOX_APPLETS, ...bins]);
  guest.editor = sh.editor;
  io.out(`root@${machine}:~# \n(You're on the console of your Yocto image. Type poweroff to shut it down.)\n`.replace(`root@${machine}:~# \n`, ""));
  sh.session = guest;
  sh.events.add("yocto-booted");
  return 0;
};

export const YOCTO_COMMANDS: Record<string, Cmd> = { "bitbake-setup": bitbakeSetup, "bitbake-config-build": configBuild, "bitbake-layers": bitbakeLayers, bitbake, runqemu };
