// Kernel modules and drivers on the simulated board: kbuild (make -C .../build M=... modules),
// insmod/rmmod/lsmod/modinfo/modprobe, dmesg output, module parameters under /sys/module,
// misc character devices under /dev, platform drivers matched against the device tree,
// and dtc/dtoverlay for the device tree itself.

import type { FileNode, LinuxSystem } from "./system";
import type { IO, Shell } from "./shell";
import { cformat, num, readModule, Return, Runtime, stripComments, tokenize, Parser, type Host, type ModSource, type Obj, type Val, type Var } from "./kcode";
import { compileDts, decodeDtb, encodeDtb, gpioFromProp, liveTree, platformDevices, phandles, printLive, printOverlay, printSource, propFile, propStrings, type DtNode, type Overlay } from "./dt";

type Cmd = (args: string[], stdin: string, io: IO, sh: Shell) => Promise<number> | number;

export const KVER = "6.12.0-embedded";
export const KBUILD = `/lib/modules/${KVER}/build`;
const HEADERS = `/usr/src/linux-headers-${KVER}`;
const VERMAGIC = `${KVER} SMP preempt mod_unload aarch64`;

export const ERRNO: Record<string, [number, string]> = {
  EPERM: [1, "Operation not permitted"], ENOENT: [2, "No such file or directory"], EIO: [5, "Input/output error"], ENXIO: [6, "No such device or address"],
  ENOMEM: [12, "Cannot allocate memory"], EFAULT: [14, "Bad address"], EBUSY: [16, "Device or resource busy"], EEXIST: [17, "File exists"],
  ENODEV: [19, "No such device"], EINVAL: [22, "Invalid argument"], ENOSPC: [28, "No space left on device"], ENOSYS: [38, "Function not implemented"],
  ETIMEDOUT: [110, "Connection timed out"], EAGAIN: [11, "Resource temporarily unavailable"], EACCES: [13, "Permission denied"],
};
const strerror = (n: number) => Object.values(ERRNO).find(([k]) => k === Math.abs(n))?.[1] ?? `Unknown error ${Math.abs(n)}`;

// ------------------------------------------------------------------ the .ko file

export interface Ko {
  name: string; arch: "aarch64"; vermagic: string; src: string; srcversion: string;
  license?: string; author?: string; description?: string; version?: string;
  params: { name: string; type: string; perm: number; desc?: string }[];
}
const KO_HEAD = "\u007fELF\u0002\u0001\u0001\u0000";
const KO_MARK = "\u0000EDA-KO:";
export const encodeKo = (k: Ko) => KO_HEAD + KO_MARK + JSON.stringify(k) + "\u0000".repeat(9000);
export function decodeKo(content: string): Ko | null {
  const i = content.indexOf(KO_MARK);
  if (!content.startsWith("\u007fELF") || i < 0) return null;
  const end = content.indexOf("\u0000", i + KO_MARK.length);
  try { return JSON.parse(content.slice(i + KO_MARK.length, end < 0 ? undefined : end)); } catch { return null; }
}
export const isKo = (content: string) => content.startsWith("\u007fELF") && content.includes(KO_MARK);
export const describeKo = (content: string) => `ELF 64-bit LSB relocatable, ARM aarch64, version 1 (SYSV), BuildID[sha1]=${hash(content.slice(0, 400), 40).toLowerCase()}, not stripped`;

function hash(s: string, len: number) {
  let h1 = 0x811c9dc5, h2 = 0x1234567;
  for (let k = 0; k < s.length; k++) { h1 = Math.imul(h1 ^ s.charCodeAt(k), 16777619); h2 = Math.imul(h2 ^ s.charCodeAt(k), 2246822519); }
  let out = "";
  while (out.length < len) { out += (h1 >>> 0).toString(16).toUpperCase().padStart(8, "0") + (h2 >>> 0).toString(16).toUpperCase().padStart(8, "0"); h1 = Math.imul(h1, 31) + 7; h2 = Math.imul(h2, 17) + 3; }
  return out.slice(0, len);
}

// ------------------------------------------------------------------ compiling a module

const GPL = new Set(["GPL", "GPL v2", "GPL and additional rights", "Dual BSD/GPL", "Dual MIT/GPL", "Dual MPL/GPL"]);
const GPL_ONLY = /^(gpiod_\w+|devm_gpiod_\w+|__platform_driver_register|platform_driver_register|of_property_read_\w+|device_property_read_\w+|class_create|device_create|devm_kzalloc|gpiod_to_irq)$/;
const USER_HEADERS: Record<string, string> = {
  "stdio.h": "Kernel code has no C library. Print with pr_info() (from <linux/printk.h>, included by <linux/module.h>).",
  "stdlib.h": "Kernel code has no C library. Allocate memory with kmalloc()/kfree() from <linux/slab.h>.",
  "string.h": "Use <linux/string.h>: the kernel has its own strlen, strcmp and memcpy.",
  "unistd.h": "There is no sleep() in the kernel: use msleep() from <linux/delay.h>.",
  "stdint.h": "Use <linux/types.h>: the kernel's types are u8, u16, u32, s32...",
  "stdbool.h": "Use <linux/types.h>: bool, true and false are already there.",
};
const NO_LIBC: Record<string, string> = { printf: "printk", malloc: "kmalloc", free: "kfree", sleep: "ssleep", usleep: "msleep", puts: "pr_info", exit: "return", calloc: "kzalloc", scanf: "kstrtoint" };

function caret(file: string, lineNo: number, raw: string, col: number, len: number) {
  return `${String(lineNo).padStart(5)} | ${raw}\n      | ${" ".repeat(col - 1)}^${"~".repeat(Math.max(0, len - 1))}`;
}

/** Compile one X.c of a module the way kbuild would; returns the .ko or gcc's/modpost's complaint. */
export function compileModule(path: string, name: string, src: string): { ok: true; ko: Ko } | { ok: false; stage: "cc" | "modpost"; msg: string } {
  const lines = src.split("\n");
  const fileName = path;
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*#\s*include\s*[<"]([^>"]+)[>"]/.exec(lines[i]);
    if (!m) continue;
    const h = m[1];
    if (/^(linux|asm|uapi|dt-bindings|generated)\//.test(h)) continue;
    const col = lines[i].indexOf(h) + 1;
    return { ok: false, stage: "cc", msg: `${fileName}:${i + 1}:${col - 1}: fatal error: ${h}: No such file or directory\n${caret(fileName, i + 1, lines[i], col - 1, h.length + 2)}\ncompilation terminated.\n${USER_HEADERS[h] ? `(Hint: ${USER_HEADERS[h]})\n` : "(Hint: kernel headers live under linux/..., like <linux/module.h>.)\n"}` };
  }
  const bare = stripComments(src).replace(/"(?:[^"\\\n]|\\.)*"/g, (s) => `"${" ".repeat(s.length - 2)}"`);
  const bl = bare.split("\n");
  // function names for error context
  const fnAt = (line: number) => { let f = ""; for (let k = 0; k <= line; k++) { const m = /^\s*(?:static\s+)?[\w\s*]+?\b(\w+)\s*\([^;]*\)\s*\{?\s*$/.exec(bl[k]); if (m && !/^\s*(if|for|while|switch)\b/.test(bl[k])) f = m[1]; } return f; };
  for (let i = 0; i < bl.length; i++) {
    const fm = /\b(float|double)\b/.exec(bl[i]);
    if (fm) return { ok: false, stage: "cc", msg: `${fileName}: In function '${fnAt(i) || "?"}':\n${fileName}:${i + 1}:${fm.index + 1}: error: '-mgeneral-regs-only' is incompatible with the use of floating-point types\n${caret(fileName, i + 1, lines[i], fm.index + 1, fm[0].length)}\n(Hint: the kernel doesn't save the FPU registers for you, so kernel code uses whole numbers only. Work in millivolts or tenths of a degree instead.)\n` };
    for (const [fn, sug] of Object.entries(NO_LIBC)) {
      const re = new RegExp(`(^|[^\\w.>])(${fn})\\s*\\(`);
      const m = re.exec(bl[i]);
      if (m && !new RegExp(`\\b\\w+\\s+${fn}\\s*\\(`).test(bl[i])) {
        const col = m.index + m[1].length + 1;
        return { ok: false, stage: "cc", msg: `${fileName}: In function '${fnAt(i) || "?"}':\n${fileName}:${i + 1}:${col}: error: implicit declaration of function '${fn}'; did you mean '${sug}'? [-Werror=implicit-function-declaration]\n${caret(fileName, i + 1, lines[i], col, fn.length)}\n      | ${" ".repeat(col - 1)}${sug}\ncc1: some warnings being treated as errors\n(Hint: kernel code can't call C library functions like ${fn}(). The kernel's own version is ${sug}().)\n` };
      }
    }
  }
  // missing semicolons inside function bodies
  let depth = 0;
  const real: { n: number; t: string; d: number }[] = [];
  for (let i = 0; i < bl.length; i++) {
    const t = bl[i].trim();
    if (t && !t.startsWith("#")) real.push({ n: i, t, d: depth });
    for (const ch of bl[i]) { if (ch === "{") depth++; else if (ch === "}") depth--; }
  }
  if (depth > 0) return { ok: false, stage: "cc", msg: `${fileName}:${lines.length}:1: error: expected declaration or statement at end of input\n(Hint: a '}' is missing: every { needs its }.)\n` };
  if (depth < 0) return { ok: false, stage: "cc", msg: `${fileName}: error: expected identifier or '(' before '}' token\n(Hint: there is one '}' too many.)\n` };
  for (let k = 0; k < real.length; k++) {
    const { n, t, d } = real[k];
    if (d < 1) continue;
    const next = real[k + 1]?.t ?? "}";
    const call = /^(?!if\b|for\b|while\b|switch\b|else\b|return\b)[A-Za-z_][\w>.-]*\s*\(.*\)$/.test(t) && !next.startsWith("{");
    const ret = /^return\b[^;{}]*$/.test(t) && !/[,(]$/.test(t) && !/^[?:&|+-]/.test(next);
    const assign = /^[A-Za-z_][\w\s*[\]>.-]*=\s*[^;{=]+$/.test(t) && !/[,(]$/.test(t) && !/^[?:&|+-]/.test(next) && !/^(if|for|while)\b/.test(t);
    if (call || ret || assign) {
      const raw = lines[n].trimEnd();
      const col = raw.length + 1;
      const tok = next.startsWith("}") ? "'}' token" : `'${/^[A-Za-z_]\w*|./.exec(next)![0]}'`;
      return { ok: false, stage: "cc", msg: `${fileName}: In function '${fnAt(n) || "?"}':\n${fileName}:${n + 1}:${col}: error: expected ';' before ${tok}\n${String(n + 1).padStart(5)} | ${raw}\n      | ${" ".repeat(col - 1)}^\n      | ${" ".repeat(col - 1)};\n` };
    }
  }
  // modpost
  const lic = /MODULE_LICENSE\s*\(\s*"([^"]*)"\s*\)/.exec(bare.length ? src : "")?.[1];
  const dir = path.slice(0, path.lastIndexOf("/"));
  if (lic === undefined) return { ok: false, stage: "modpost", msg: `ERROR: modpost: missing MODULE_LICENSE() in ${dir}/${name}.o\n(Hint: add MODULE_LICENSE("GPL"); at the end. The kernel refuses to build modules that don't say their licence.)\n` };
  if (!GPL.has(lic)) {
    const calls = [...bare.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)].map((m) => (m[1] === "module_platform_driver" ? "__platform_driver_register" : m[1]));
    const bad = calls.find((c) => GPL_ONLY.test(c));
    if (bad) return { ok: false, stage: "modpost", msg: `ERROR: modpost: GPL-incompatible module ${name}.ko uses GPL-only symbol '${bad}'\n(Hint: ${bad} is exported with EXPORT_SYMBOL_GPL, so only GPL-compatible modules may use it. Your licence is "${lic}".)\n` };
  }
  const str = (macro: string) => new RegExp(`${macro}\\s*\\(\\s*"([^"]*)"\\s*\\)`).exec(src)?.[1];
  const params: Ko["params"] = [];
  for (const m of bare.matchAll(/module_param\s*\(\s*(\w+)\s*,\s*(\w+)\s*,\s*(\w+)\s*\)/g)) {
    const desc = new RegExp(`MODULE_PARM_DESC\\s*\\(\\s*${m[1]}\\s*,\\s*"([^"]*)"`).exec(src)?.[1];
    params.push({ name: m[1], type: m[2], perm: parseInt(m[3], m[3].startsWith("0") ? 8 : 10) || 0, desc });
  }
  return { ok: true, ko: { name, arch: "aarch64", vermagic: VERMAGIC, src, srcversion: hash(src, 23), license: lic, author: str("MODULE_AUTHOR"), description: str("MODULE_DESCRIPTION"), version: str("MODULE_VERSION"), params } };
}

// ------------------------------------------------------------------ kernel state

interface Loaded {
  ko: Ko; path: string; src: ModSource; globals: Map<string, Var>; prefix: string;
  init?: string; exit?: string;
  driver?: { name: string; compatible: string[]; probe?: string; remove?: string };
  bound: Map<string, { node: DtNode; gpios: number[]; misc: string[] }>;
  misc: string[]; gpios: number[];
  /** module_param name -> global variable */
}

interface KState {
  mods: Map<string, Loaded>;
  overlays: Overlay[];
  tainted: boolean;
  tree: DtNode;
  claims: Map<number, string>;
}

const STATE = new WeakMap<LinuxSystem, KState>();
function ks(sys: LinuxSystem): KState {
  let s = STATE.get(sys);
  if (!s) { s = { mods: new Map(), overlays: [], tainted: false, tree: liveTree([]), claims: new Map() }; STATE.set(sys, s); }
  return s;
}

const stamp = (sys: LinuxSystem) => `[${sys.uptime().toFixed(6).padStart(12)}]`;
const klog = (sys: LinuxSystem, text: string) => { for (const l of text.replace(/\n$/, "").split("\n")) sys.dmesg.push(`${stamp(sys)} ${l}`); };

/** Set up the board's kernel side: headers for kbuild, the device tree in /proc, starter driver sources. */
export function initKernel(sys: LinuxSystem) {
  const st = ks(sys);
  sys.writeNew(`${KBUILD}/Makefile`, `# Kernel build system (kbuild) for ${KVER}.\n# Use it from your module's folder:\n#   make -C ${KBUILD} M=$(pwd) modules\n`, 0o644, "root");
  sys.writeNew(`${HEADERS}/Makefile`, `# Kernel headers and build files for ${KVER}\n`, 0o644, "root");
  sys.writeNew(`${HEADERS}/include/linux/module.h`, "/* struct module, module_init(), MODULE_LICENSE() ... */\n", 0o644, "root");
  sys.mkdirs("/boot/overlays", 0o755, "root");
  sys.writeNew("/boot/overlays/README", "Compiled device tree overlays (.dtbo) live here.\nLoad one now:            sudo dtoverlay NAME\nLoad one at every boot:  add dtoverlay=NAME to /boot/config.txt\n", 0o644, "root");
  for (const [nm, lab, st] of [["uart1-on", "uart1", "okay"], ["spi0-off", "spi0", "disabled"]]) {
    const o = compileDts(`/dts-v1/;\n/plugin/;\n\n&${lab} {\n\tstatus = "${st}";\n};\n`, `${nm}.dts`);
    if (o.ok) sys.writeNew(`/boot/overlays/${nm}.dtbo`, encodeDtb(o.dtb), 0o644, "root");
  }
  sys.mkdirs("/home/learner/drivers/hello", 0o755, "learner");
  sys.writeNew("/home/learner/drivers/hello/hello.c", HELLO_KO_C, 0o644, "learner");
  sys.writeNew("/home/learner/drivers/hello/Makefile", kbuildMakefile("hello"), 0o644, "learner");
  sys.mkdirs("/home/learner/drivers/eda_led", 0o755, "learner");
  sys.writeNew("/home/learner/drivers/eda_led/eda_led.c", EDA_LED_C, 0o644, "learner");
  sys.writeNew("/home/learner/drivers/eda_led/eda-led-overlay.dts", EDA_LED_DTS, 0o644, "learner");
  sys.writeNew("/home/learner/drivers/eda_led/Makefile", kbuildMakefile("eda_led"), 0o644, "learner");
  const pm = sys.writeNew("/proc/modules", "", 0o444, "root");
  pm.read = () => [...st.mods.values()].map((m) => `${m.ko.name} ${modSize(m)} 0 - Live 0xffffffc0009${hash(m.ko.name, 5).toLowerCase()} (O)`).concat(["i2c_dev 16384 0 - Live 0xffffffc000962000"]).join("\n") + "\n";
  rebuildTree(sys);
}

export function kbuildMakefile(name: string) {
  return `# Builds ${name}.ko against the kernel this board runs.
obj-m += ${name}.o

KDIR := /lib/modules/$(shell uname -r)/build

all:
\tmake -C $(KDIR) M=$(PWD) modules

clean:
\tmake -C $(KDIR) M=$(PWD) clean
`;
}

const modSize = (m: Loaded) => (m.src.fns.size > 4 ? 20480 : 12288);

// ------------------------------------------------------------------ the device tree in /proc and /sys

function rebuildTree(sys: LinuxSystem) {
  const st = ks(sys);
  st.tree = liveTree(st.overlays);
  const ph = phandles(st.tree);
  const fill = (dirPath: string) => {
    const parentPath = dirPath.slice(0, dirPath.lastIndexOf("/"));
    sys.find(parentPath)?.children.delete(dirPath.slice(dirPath.lastIndexOf("/") + 1));
    const walk = (n: DtNode, p: string) => {
      sys.mkdirs(p, 0o755, "root");
      sys.writeNew(`${p}/name`, n.name.split("@")[0] || "", 0o444, "root");
      for (const [k, v] of n.props) sys.writeNew(`${p}/${k}`, propFile(v, ph), 0o444, "root");
      const label = n.label;
      if (label) sys.writeNew(`${p}/phandle`, propFile({ c: [ph.get(label)!] }, ph), 0o444, "root");
      for (const c of n.children) walk(c, `${p}/${c.name}`);
    };
    walk(st.tree, dirPath);
    const syms = (n: DtNode, p: string) => { if (n.label) sys.writeNew(`${dirPath}/__symbols__/${n.label}`, p || "/", 0o444, "root"); n.children.forEach((c) => syms(c, `${p}/${c.name}`)); };
    syms(st.tree, "");
  };
  fill("/sys/firmware/devicetree/base");
  fill("/proc/device-tree");
  // controllers that are switched on get their /dev files: spidev for SPI, ttyS1 for the second UART
  const soc = st.tree.children.find((c) => c.name === "soc")!;
  for (const [node, dev, nums] of [["spi@", "spidev0.0", "153, 0"], ["serial@fe215040", "ttyS1", "4, 65"]]) {
    const on = propStrings(soc.children.find((c) => c.name.startsWith(node))!, "status")[0] === "okay";
    if (on && !sys.find(`/dev/${dev}`)) { const n = sys.writeNew(`/dev/${dev}`, "", 0o660, "root"); n.kind = "dev"; n.dev = nums; }
    if (!on) sys.find("/dev")?.children.delete(dev);
  }
  // platform devices
  sys.find("/sys/bus/platform")?.children.delete("devices");
  for (const d of platformDevices(st.tree)) sys.mkdirs(`/sys/bus/platform/devices/${d.dev}`, 0o755, "root");
  rebind(sys);
}

// ------------------------------------------------------------------ running module code

interface Ctx { dev?: { name: string; node: DtNode; drv: string }; text?: string; out?: string; comm: string; claimed?: number[]; misc?: string[] }

function hostFor(sys: LinuxSystem, m: Loaded, ctx: Ctx): Host {
  const st = ks(sys);
  const log = (s: string) => klog(sys, s);
  const varOf = (rt: Runtime, v: Val) => (v && typeof v === "object" && "ref" in v ? rt.lookup(v.ref) ?? rt.globals.get(v.ref) : undefined);
  const str = (rt: Runtime, v: Val): string => (typeof v === "string" ? v : v && typeof v === "object" && "ref" in v ? String(varOf(rt, v)?.v ?? "") : String(v ?? ""));
  const err = (code: number): Obj => ({ obj: "err", err: -Math.abs(code) });
  const claim = (line: number): number => {
    if (st.claims.has(line) || sys.gpio.has(line)) return -16;
    st.claims.set(line, m.ko.name);
    sys.gpioClaimed.add(line);
    ctx.claimed?.push(line);
    return 0;
  };
  const setLed = (line: number, v: number) => { sys.gpio.set(line, { direction: "out", value: v ? 1 : 0 }); sys.onChange?.(); };
  const nodeOf = (v: Val): DtNode | undefined => (v && typeof v === "object" && "obj" in v ? ((v as Obj).node as DtNode | undefined) : undefined);
  const parseNum = (s: string, base: number) => { const t = s.trim(); if (!t) return null; const n = base === 16 || (base === 0 && /^0x/i.test(t)) ? parseInt(t, 16) : base === 0 && /^0\d/.test(t) ? parseInt(t, 8) : /^[-+]?\d+$/.test(t) ? parseInt(t, 10) : NaN; return Number.isNaN(n) ? null : n; };
  return {
    name(n) {
      if (n === "KBUILD_MODNAME") return m.ko.name;
      if (n === "THIS_MODULE") return { obj: "module", name: m.ko.name };
      if (n === "NULL") return null;
      if (n === "true") return 1;
      if (n === "false") return 0;
      if (n === "HZ") return 250;
      if (n === "jiffies") return Math.floor(sys.uptime() * 250);
      if (n === "current") return { obj: "task", comm: ctx.comm, pid: 1342 };
      if (n === "MISC_DYNAMIC_MINOR") return 255;
      if (/^GPIOD_/.test(n)) return n;
      if (ERRNO[n]) return ERRNO[n][0];
      return undefined;
    },
    call(f, a, raw, rt) {
      const msg = (level: string, fmtIdx: number, prefix: string) => {
        if (/debug|dbg/.test(level)) return 0;
        const fmt = typeof a[fmtIdx] === "string" ? (a[fmtIdx] as string) : "";
        log(prefix + cformat(fmt, a.slice(fmtIdx + 1)));
        return 0;
      };
      if (/^pr_(info|err|warn|notice|alert|crit|emerg|debug|cont)$/.test(f)) return msg(f, 0, f === "pr_cont" ? "" : m.prefix);
      if (f === "printk") return msg("info", 0, "");
      if (/^dev_(info|err|warn|notice|dbg|alert|crit)$/.test(f)) { const d = a[0] as Obj | null; return msg(f, 1, d && typeof d === "object" ? `${String(d.drv ?? m.ko.name)} ${String(d.name ?? "")}: ` : ""); }
      switch (f) {
        case "copy_from_user": {
          const v = varOf(rt, a[0]);
          const text = ctx.text ?? "";
          const n = num(a[2]);
          if (v) v.v = v.arr !== undefined ? text.slice(0, n) : text.charCodeAt(0) || 0;
          return 0;
        }
        case "copy_to_user": ctx.out = (ctx.out ?? "") + str(rt, a[1]).slice(0, num(a[2])); return 0;
        case "simple_read_from_buffer": {
          const pv = varOf(rt, a[2]);
          const pos = pv ? num(pv.v) : 0;
          const from = str(rt, a[3]);
          const avail = num(a[4]);
          if (pos >= avail) return 0;
          const chunk = from.slice(pos, Math.min(avail, pos + num(a[1])));
          ctx.out = (ctx.out ?? "") + chunk;
          if (pv) pv.v = pos + chunk.length;
          return chunk.length;
        }
        case "sprintf": case "snprintf": case "scnprintf": {
          const v = varOf(rt, a[0]) ?? (raw[0].e === "id" ? rt.lookup(raw[0].n) : undefined);
          const fi = f === "sprintf" ? 1 : 2;
          let s = cformat(String(a[fi] ?? ""), a.slice(fi + 1));
          if (f !== "sprintf") s = s.slice(0, Math.max(0, num(a[1]) - 1));
          if (v) v.v = s;
          return s.length;
        }
        case "kstrtoint": case "kstrtouint": case "kstrtol": case "kstrtoul": case "kstrtou8": case "kstrtou16": case "kstrtou32": case "kstrtos32": {
          const n = parseNum(str(rt, a[0]), num(a[1]));
          if (n === null) return -22;
          const v = varOf(rt, a[2]); if (v) v.v = n; return 0;
        }
        case "kstrtoint_from_user": case "kstrtouint_from_user": case "kstrtoul_from_user": case "kstrtou8_from_user": {
          const n = parseNum(ctx.text ?? "", num(a[2]));
          if (n === null) return -22;
          const v = varOf(rt, a[3]); if (v) v.v = n; return 0;
        }
        case "kstrtobool": {
          const t = str(rt, a[0]).trim().toLowerCase();
          const b = ["1", "y", "yes", "on", "true"].includes(t) ? 1 : ["0", "n", "no", "off", "false"].includes(t) ? 0 : null;
          if (b === null) return -22;
          const v = varOf(rt, a[1]); if (v) v.v = b; return 0;
        }
        case "strlen": return str(rt, a[0]).length;
        case "strcmp": { const x = str(rt, a[0]), y = str(rt, a[1]); return x === y ? 0 : x < y ? -1 : 1; }
        case "strncmp": { const k = num(a[2]); const x = str(rt, a[0]).slice(0, k), y = str(rt, a[1]).slice(0, k); return x === y ? 0 : x < y ? -1 : 1; }
        case "sysfs_streq": return str(rt, a[0]).replace(/\n$/, "") === str(rt, a[1]).replace(/\n$/, "") ? 1 : 0;
        case "strim": return str(rt, a[0]).trim();
        case "strscpy": { const v = varOf(rt, a[0]); const s = str(rt, a[1]).slice(0, num(a[2]) - 1); if (v) v.v = s; return s.length; }
        case "IS_ERR": return a[0] && typeof a[0] === "object" && (a[0] as Obj).obj === "err" ? 1 : 0;
        case "IS_ERR_OR_NULL": return !a[0] || (typeof a[0] === "object" && (a[0] as Obj).obj === "err") ? 1 : 0;
        case "PTR_ERR": return a[0] && typeof a[0] === "object" && (a[0] as Obj).obj === "err" ? Number((a[0] as Obj).err) : 0;
        case "ERR_PTR": return err(num(a[0]));
        case "dev_err_probe": { const d = a[0] as Obj | null; log(`${String(d?.drv ?? m.ko.name)} ${String(d?.name ?? "")}: error ${num(a[1])}: ${cformat(String(a[2] ?? ""), a.slice(3))}`); return num(a[1]); }
        case "devm_gpiod_get": case "gpiod_get": case "devm_gpiod_get_optional": case "gpiod_get_optional": {
          const node = nodeOf(a[0]);
          const con = typeof a[1] === "string" ? a[1] : "";
          if (!node) return err(2);
          const line = gpioFromProp(node, con || "gpios");
          if (line === "missing") return f.includes("optional") ? null : err(2);
          if (line === "bad") return err(22);
          const r = claim(line);
          if (r) return err(16);
          const flag = String(a[2] ?? "");
          if (flag === "GPIOD_OUT_HIGH") setLed(line, 1); else if (flag.startsWith("GPIOD_OUT")) setLed(line, 0); else sys.gpio.set(line, { direction: "in", value: 0 });
          return { obj: "gpio", line };
        }
        case "gpiod_set_value": case "gpiod_set_value_cansleep": case "gpiod_direction_output": {
          const g = a[0] as Obj | null;
          if (g && typeof g === "object" && g.obj === "gpio") setLed(Number(g.line), num(a[1]));
          return 0;
        }
        case "gpiod_get_value": case "gpiod_get_value_cansleep": { const g = a[0] as Obj | null; return g && typeof g === "object" && g.obj === "gpio" ? sys.gpioValue(Number(g.line)) : -22; }
        case "gpio_is_valid": return num(a[0]) >= 0 && num(a[0]) < 54 ? 1 : 0;
        case "gpio_request": return claim(num(a[0]));
        case "gpio_free": { const l = num(a[0]); if (st.claims.get(l) === m.ko.name) { st.claims.delete(l); sys.gpioClaimed.delete(l); sys.gpio.delete(l); sys.onChange?.(); } return 0; }
        case "gpio_direction_output": case "gpio_set_value": { const l = num(a[0]); if (st.claims.get(l) === m.ko.name) setLed(l, num(a[1])); return 0; }
        case "gpio_direction_input": return 0;
        case "gpio_get_value": return sys.gpioValue(num(a[0]));
        case "misc_register": {
          const ref = a[0] && typeof a[0] === "object" && "ref" in a[0] ? a[0].ref : "";
          const s = m.src.structs.get(ref);
          const name = s?.fields.get("name")?.replace(/^"|"$/g, "") ?? ref;
          if (sys.find(`/dev/${name}`)) return -16;
          const mode = s?.fields.get("mode") ? parseInt(s.fields.get("mode")!, 8) : 0o600;
          makeDevNode(sys, m, name, s?.fields.get("fops")?.replace(/^&/, "") ?? "", mode);
          (ctx.misc ?? m.misc).push(name);
          return 0;
        }
        case "misc_deregister": {
          const ref = a[0] && typeof a[0] === "object" && "ref" in a[0] ? a[0].ref : "";
          const name = m.src.structs.get(ref)?.fields.get("name")?.replace(/^"|"$/g, "") ?? ref;
          sys.find("/dev")?.children.delete(name);
          sys.find("/sys/class/misc")?.children.delete(name);
          for (const list of [m.misc, ...[...m.bound.values()].map((b) => b.misc)]) { const k = list.indexOf(name); if (k >= 0) list.splice(k, 1); }
          return 0;
        }
        case "platform_driver_register": case "__platform_driver_register": {
          const ref = a[0] && typeof a[0] === "object" && "ref" in a[0] ? a[0].ref : "";
          registerDriver(sys, m, ref);
          return 0;
        }
        case "platform_driver_unregister": unregisterDriver(sys, m); return 0;
        case "of_property_read_u32": case "device_property_read_u32": {
          const node = nodeOf(a[0]) ?? nodeOf((a[0] as Obj | null)?.of_node as Val);
          const v = node?.props.find(([p]) => p === a[1])?.[1];
          if (!v || !("c" in v) || typeof v.c[0] !== "number") return -22;
          const t = varOf(rt, a[2]); if (t) t.v = v.c[0]; return 0;
        }
        case "of_property_read_string": case "device_property_read_string": {
          const node = nodeOf(a[0]) ?? nodeOf((a[0] as Obj | null)?.of_node as Val);
          const v = node?.props.find(([p]) => p === a[1])?.[1];
          if (!v || !("s" in v)) return -22;
          const t = varOf(rt, a[2]); if (t) t.v = v.s[0]; return 0;
        }
        case "of_device_is_compatible": { const node = nodeOf(a[0]); return node && propStrings(node, "compatible").includes(String(a[1])) ? 1 : 0; }
        case "kmalloc": case "kzalloc": case "devm_kzalloc": case "vmalloc": return { obj: "mem" };
        case "kfree": case "vfree": case "msleep": case "mdelay": case "udelay": case "ssleep": case "usleep_range": case "platform_set_drvdata": case "dev_set_drvdata": case "mutex_init": case "mutex_lock": case "mutex_unlock": case "spin_lock": case "spin_unlock": case "spin_lock_init": return 0;
        case "platform_get_drvdata": case "dev_get_drvdata": return { obj: "mem" };
        case "dump_stack": log(`CPU: 1 PID: 1342 Comm: ${ctx.comm} Tainted: G           O       ${KVER} #1\nCall trace:\n ${rt.src.fns.keys().next().value ?? "?"}+0x1c/0x40 [${m.ko.name}]`); return 0;
        case "BUG": case "BUG_ON": if (f === "BUG" || num(a[0])) throw new Oops("kernel BUG"); return 0;
        case "WARN_ON": if (num(a[0])) log(`WARNING: CPU: 1 PID: 1342 at ${m.ko.name}.c (${m.ko.name})`); return num(a[0]);
      }
      return undefined;
    },
  };
}

class Oops extends Error {}

function runtimeFor(sys: LinuxSystem, m: Loaded, ctx: Ctx) {
  return new Runtime(m.src, m.globals, hostFor(sys, m, ctx));
}

function call(sys: LinuxSystem, m: Loaded, fn: string | undefined, args: Val[], ctx: Ctx): { ret: number; error?: string } {
  if (!fn) return { ret: 0 };
  const rt = runtimeFor(sys, m, ctx);
  try {
    const r = rt.callFn(fn, args);
    return { ret: typeof r === "number" ? r : r && typeof r === "object" && (r as Obj).obj === "err" ? Number((r as Obj).err) : 0 };
  } catch (e) {
    if (e instanceof Return) return { ret: num(e.v) };
    if (e instanceof Oops) throw e;
    return { ret: 0, error: (e as Error).message };
  }
}

/** A /dev node for a misc device: reads and writes run the module's file_operations. */
function makeDevNode(sys: LinuxSystem, m: Loaded, name: string, fopsName: string, mode: number) {
  const fops = m.src.structs.get(fopsName)?.fields ?? new Map<string, string>();
  const n = sys.writeNew(`/dev/${name}`, "", mode, "root");
  n.kind = "dev";
  const minor = 122 + [...ks(sys).mods.keys()].indexOf(m.ko.name);
  n.dev = `10, ${minor}`;
  sys.writeNew(`/sys/class/misc/${name}/dev`, `10:${minor}\n`, 0o444, "root");
  const readFn = fops.get("read"), writeFn = fops.get("write");
  n.read = () => {
    if (!readFn) return "";
    const ctx: Ctx = { comm: "cat", out: "" };
    m.globals.set("__ppos", { v: 0 });
    let out = "";
    for (let k = 0; k < 3; k++) {
      ctx.out = "";
      const r = call(sys, m, readFn, [{ obj: "file" }, { obj: "user" }, 4096, { ref: "__ppos" }], ctx);
      if (r.ret <= 0) {
        if (r.ret < 0) return out + `cat: /dev/${name}: ${strerror(r.ret)}\n`;
        return out;
      }
      out += ctx.out;
    }
    return out + `\n(cat never stops: ${readFn}() returned data on every call. A read handler must return 0 at the end of the data, which simple_read_from_buffer() does by moving *ppos. Press Ctrl+C on a real board.)\n`;
  };
  n.write = (text) => {
    if (!writeFn) return "write error: Invalid argument";
    const fn = m.src.fns.get(writeFn);
    const ubuf = fn?.params[1] ?? "buf";
    const body = fnText(m.ko.src, writeFn);
    if (new RegExp(`\\b${ubuf}\\s*\\[|\\*\\s*${ubuf}\\b`).test(body)) {
      klog(sys, `Unable to handle kernel access to user memory outside uaccess routines at virtual address 0000aaaad3e1c2a0\nMem abort info:\n  ESR = 0x000000009600000f\n  EC = 0x25: DABT (current EL), IL = 32 bits\nInternal error: Oops: 000000009600000f [#1] PREEMPT SMP\nModules linked in: ${[...ks(sys).mods.keys()].map((x) => `${x}(O)`).join(" ")} i2c_dev\nCPU: 1 PID: 1342 Comm: bash Tainted: G           O       ${KVER} #1\npc : ${writeFn}+0x24/0x88 [${m.ko.name}]\nlr : vfs_write+0xd0/0x2f8\nCall trace:\n ${writeFn}+0x24/0x88 [${m.ko.name}]\n vfs_write+0xd0/0x2f8\n ksys_write+0x74/0x110\n __arm64_sys_write+0x24/0x38\n---[ end trace 0000000000000000 ]---`);
      return "Segmentation fault (the kernel oopsed: your write() read the user's buffer directly. See dmesg, then use copy_from_user().)";
    }
    const ctx: Ctx = { comm: "bash", text };
    m.globals.set("__ppos", { v: 0 });
    const r = call(sys, m, writeFn, [{ obj: "file" }, { obj: "user" }, text.length, { ref: "__ppos" }], ctx);
    if (r.error) return `write error: ${r.error}`;
    if (r.ret < 0) return `write error: ${strerror(r.ret)}`;
    if (r.ret === 0) return `write error: the driver's ${writeFn}() returned 0, so echo would try again forever. Return count (the bytes you used).`;
    return null;
  };
}

function fnText(src: string, name: string) {
  const s = stripComments(src);
  const m = new RegExp(`\\b${name}\\s*\\([^)]*\\)\\s*\\{`).exec(s);
  if (!m) return "";
  let d = 0;
  for (let k = m.index + m[0].length - 1; k < s.length; k++) { if (s[k] === "{") d++; else if (s[k] === "}") { d--; if (!d) return s.slice(m.index + m[0].length, k); } }
  return "";
}

function registerDriver(sys: LinuxSystem, m: Loaded, ref: string) {
  const s = m.src.structs.get(ref);
  if (!s) return;
  const table = s.fields.get("driver.of_match_table") ?? "";
  m.driver = {
    name: s.fields.get("driver.name")?.replace(/^"|"$/g, "") ?? m.ko.name,
    compatible: m.src.ofTables.get(table) ?? [],
    probe: s.fields.get("probe"),
    remove: s.fields.get("remove") ?? s.fields.get("remove_new"),
  };
  sys.mkdirs(`/sys/bus/platform/drivers/${m.driver.name}`, 0o755, "root");
  rebind(sys);
}

function release(sys: LinuxSystem, m: Loaded, gpios: number[], misc: string[]) {
  const st = ks(sys);
  for (const l of gpios) { if (st.claims.get(l) === m.ko.name) { st.claims.delete(l); sys.gpioClaimed.delete(l); sys.gpio.delete(l); } }
  for (const d of misc) { sys.find("/dev")?.children.delete(d); sys.find("/sys/class/misc")?.children.delete(d); }
  sys.onChange?.();
}

function unregisterDriver(sys: LinuxSystem, m: Loaded) {
  if (!m.driver) return;
  for (const [dev, b] of [...m.bound]) unbind(sys, m, dev, b);
  sys.find("/sys/bus/platform/drivers")?.children.delete(m.driver.name);
  m.driver = undefined;
}

function unbind(sys: LinuxSystem, m: Loaded, dev: string, b: { node: DtNode; gpios: number[]; misc: string[] }) {
  call(sys, m, m.driver?.remove, [{ obj: "pdev", name: dev, dev: devObj(m, dev, b.node) }], { comm: "rmmod", dev: { name: dev, node: b.node, drv: m.driver!.name } });
  release(sys, m, b.gpios, b.misc);
  m.bound.delete(dev);
  sys.find(`/sys/bus/platform/drivers/${m.driver!.name}`)?.children.delete(dev);
}

const devObj = (m: Loaded, dev: string, node: DtNode): Obj => ({ obj: "dev", name: dev, drv: m.driver?.name ?? m.ko.name, node, of_node: { obj: "node", node } as unknown as Val });

/** Match every loaded platform driver against the live device tree: probe new matches, remove vanished ones. */
function rebind(sys: LinuxSystem) {
  const st = ks(sys);
  const devs = platformDevices(st.tree);
  for (const m of st.mods.values()) {
    if (!m.driver) continue;
    for (const [dev, b] of [...m.bound]) if (!devs.some((d) => d.dev === dev)) unbind(sys, m, dev, b);
    for (const d of devs) {
      if (m.bound.has(d.dev)) continue;
      if (!propStrings(d.node, "compatible").some((c) => m.driver!.compatible.includes(c))) continue;
      if ([...st.mods.values()].some((o) => o.bound.has(d.dev))) continue;
      const ctx: Ctx = { comm: "insmod", dev: { name: d.dev, node: d.node, drv: m.driver.name }, claimed: [], misc: [] };
      const pdev: Obj = { obj: "pdev", name: d.dev, dev: devObj(m, d.dev, d.node) };
      const r = call(sys, m, m.driver.probe, [pdev], ctx);
      if (r.ret < 0 || r.error) {
        klog(sys, `${m.driver.name} ${d.dev}: probe with driver ${m.driver.name} failed with error ${r.ret || -22}`);
        release(sys, m, ctx.claimed!, ctx.misc!);
        continue;
      }
      m.bound.set(d.dev, { node: d.node, gpios: ctx.claimed!, misc: ctx.misc! });
      sys.writeNew(`/sys/bus/platform/drivers/${m.driver.name}/${d.dev}`, "", 0o777, "root").link = `../../../../devices/platform/${d.dev}`;
    }
  }
}

// ------------------------------------------------------------------ commands

const needRoot = (sh: Shell) => !sh.sys.isRoot();

function prefixFor(ko: Ko) {
  const m = /^[ \t]*#\s*define\s+pr_fmt\s*\(\s*fmt\s*\)\s*(.*)$/m.exec(ko.src);
  if (!m) return "";
  return [...m[1].replace(/KBUILD_MODNAME/g, JSON.stringify(ko.name)).matchAll(/"((?:[^"\\]|\\.)*)"/g)].map((x) => x[1]).join("");
}

const insmod: Cmd = (args, _i, io, sh) => {
  const s = sh.sys;
  if (s.machine !== "board") { io.err("insmod: the driver lessons run on the board (this is the PC)\n"); return 1; }
  const file = args[0];
  if (!file) { io.err("Usage: insmod FILE [ARGS...]\n"); return 1; }
  const n = s.find(s.resolve(file));
  if (!n || n.kind !== "file") { io.err(`insmod: ERROR: could not load module ${file}: No such file or directory\n`); return 1; }
  const ko = decodeKo(n.content);
  if (!ko) { io.err(`insmod: ERROR: could not insert module ${file}: Invalid module format\n`); klog(s, `module: ${file.split("/").pop()}: invalid ELF header magic: != \\x7fELF`); return 1; }
  if (needRoot(sh)) { io.err(`insmod: ERROR: could not insert module ${file}: Operation not permitted\n`); return 1; }
  const st = ks(s);
  if (st.mods.has(ko.name)) { io.err(`insmod: ERROR: could not insert module ${file}: File exists\n`); return 1; }
  const src = readModule(ko.src);
  const m: Loaded = { ko, path: s.resolve(file), src, globals: new Map(), prefix: prefixFor(ko), bound: new Map(), misc: [], gpios: [] };
  // globals and their initial values
  const rt0 = runtimeFor(s, m, { comm: "insmod" });
  for (const [g, d] of src.globals) {
    const arr = d.arr ? num(rt0.eval(d.arr)) : undefined;
    m.globals.set(g, { v: d.init ? (d.init.e === "init" ? 0 : rt0.eval(d.init)) : arr !== undefined && d.char ? "" : 0, arr, char: d.char });
  }
  if (!st.tainted) { klog(s, `${ko.name}: loading out-of-tree module taints kernel.`); st.tainted = true; }
  for (const a of args.slice(1)) {
    const eq = a.indexOf("=");
    const k = eq < 0 ? a : a.slice(0, eq), v = eq < 0 ? "" : a.slice(eq + 1);
    const p = ko.params.find((x) => x.name === k);
    if (!p) { klog(s, `${ko.name}: unknown parameter '${k}' ignored`); continue; }
    let val: Val;
    if (p.type === "charp") val = v;
    else if (p.type === "bool" || p.type === "invbool") { const b = ["1", "y", "Y", "true", ""].includes(v) ? 1 : ["0", "n", "N", "false"].includes(v) ? 0 : null; if (b === null) { klog(s, `${ko.name}: \`${v}' invalid for parameter \`${k}'`); io.err(`insmod: ERROR: could not insert module ${file}: Invalid parameters\n`); return 1; } val = p.type === "invbool" ? 1 - b : b; }
    else { if (!/^-?\d+$|^0x[0-9a-f]+$/i.test(v)) { klog(s, `${ko.name}: \`${v}' invalid for parameter \`${k}'`); io.err(`insmod: ERROR: could not insert module ${file}: Invalid parameters\n`); return 1; } val = Number(v); }
    const g = m.globals.get(k) ?? { v: 0 };
    g.v = val; m.globals.set(k, g);
  }
  const bare = stripComments(ko.src);
  m.init = /module_init\s*\(\s*(\w+)\s*\)/.exec(bare)?.[1];
  m.exit = /module_exit\s*\(\s*(\w+)\s*\)/.exec(bare)?.[1];
  const pdrv = /module_platform_driver\s*\(\s*(\w+)\s*\)/.exec(bare)?.[1];
  const mdev = /module_misc_device\s*\(\s*(\w+)\s*\)/.exec(bare)?.[1];
  st.mods.set(ko.name, m);
  const ctx: Ctx = { comm: "insmod" };
  try {
    let ret = 0;
    if (pdrv) { const h = hostFor(s, m, ctx); h.call("platform_driver_register", [{ ref: pdrv }], [], rt0); }
    else if (mdev) { const h = hostFor(s, m, ctx); ret = num(h.call("misc_register", [{ ref: mdev }], [], rt0) ?? 0); }
    else { const r = call(s, m, m.init, [], ctx); ret = r.ret; if (r.error) klog(s, `${ko.name}: (the practice kernel couldn't follow this code: ${r.error})`); }
    if (ret < 0) {
      unregisterDriver(s, m);
      release(s, m, m.gpios, m.misc);
      st.mods.delete(ko.name);
      io.err(`insmod: ERROR: could not insert module ${file}: ${strerror(ret)}\n`);
      return 1;
    }
  } catch (e) {
    if (!(e instanceof Oops)) throw e;
    io.err("Segmentation fault\n"); return 139;
  }
  // parameters under /sys/module
  for (const p of ko.params) {
    const node = s.writeNew(`/sys/module/${ko.name}/parameters/${p.name}`, "", p.perm & 0o777, "root");
    node.read = () => { const v = m.globals.get(p.name)?.v ?? 0; return (p.type === "bool" || p.type === "invbool" ? (num(v) ? "Y" : "N") : p.type === "charp" ? String(v ?? "(null)") : String(num(v))) + "\n"; };
    if (p.perm & 0o222) node.write = (t) => { const g = m.globals.get(p.name)!; if (p.type === "charp") g.v = t.replace(/\n$/, ""); else { const v = t.trim(); if (!/^-?\d+$/.test(v)) return "write error: Invalid argument"; g.v = Number(v); } return null; };
  }
  s.writeNew(`/sys/module/${ko.name}/refcnt`, "0\n", 0o444, "root");
  sh.events.add(`insmod:${ko.name}`);
  return 0;
};

const rmmod: Cmd = (args, _i, io, sh) => {
  const s = sh.sys;
  const name = (args.find((a) => !a.startsWith("-")) ?? "").replace(/^.*\//, "").replace(/\.ko$/, "").replace(/-/g, "_");
  if (!name) { io.err("Usage: rmmod MODULE\n"); return 1; }
  const st = ks(s);
  const m = st.mods.get(name);
  if (!m) { io.err(`rmmod: ERROR: Module ${name} is not currently loaded\n`); return 1; }
  if (needRoot(sh)) { io.err(`rmmod: ERROR: ../libkmod/libkmod-module.c:799 kmod_module_remove_module() could not remove '${name}': Operation not permitted\nrmmod: ERROR: could not remove module ${name}: Operation not permitted\n`); return 1; }
  const bare = stripComments(m.ko.src);
  if (!m.exit && !/module_platform_driver|module_misc_device/.test(bare)) { io.err(`rmmod: ERROR: ../libkmod/libkmod-module.c:799 kmod_module_remove_module() could not remove '${name}': Device or resource busy\nrmmod: ERROR: could not remove module ${name}: Device or resource busy\n(Hint: the module has no module_exit() function, so the kernel can't unload it. Reboot, and add an exit function.)\n`); return 1; }
  if (m.exit) call(s, m, m.exit, [], { comm: "rmmod" });
  unregisterDriver(s, m);
  release(s, m, m.gpios, m.misc);
  st.mods.delete(name);
  s.find("/sys/module")?.children.delete(name);
  sh.events.add(`rmmod:${name}`);
  return 0;
};

const lsmod: Cmd = (_a, _i, io, sh) => {
  const st = ks(sh.sys);
  const rows = [...st.mods.values()].reverse().map((m) => [m.ko.name, String(modSize(m)), "0"]);
  rows.push(["i2c_dev", "16384", "0"]);
  io.out("Module                  Size  Used by\n" + rows.map(([n, s, u]) => `${n.padEnd(19)}${s.padStart(9)}  ${u}`).join("\n") + "\n");
  return 0;
};

const modinfo: Cmd = (args, _i, io, sh) => {
  const s = sh.sys;
  const a = args.find((x) => !x.startsWith("-"));
  if (!a) { io.err("Usage: modinfo FILE.ko\n"); return 1; }
  const n = a.includes("/") || a.endsWith(".ko") ? s.find(s.resolve(a)) : null;
  if (!n) { io.err(`modinfo: ERROR: Module ${a} not found.\n${a.endsWith(".ko") ? "" : "(Hint: modinfo finds a module by name only once it is installed in /lib/modules. Give the file instead: modinfo ./" + a + ".ko)\n"}`); return 1; }
  const ko = decodeKo(n.content);
  if (!ko) { io.err(`modinfo: ERROR: could not get modinfo from '${a}': Invalid argument\n`); return 1; }
  const rows: [string, string][] = [["filename", s.resolve(a)]];
  if (ko.version) rows.push(["version", ko.version]);
  if (ko.description) rows.push(["description", ko.description]);
  if (ko.author) rows.push(["author", ko.author]);
  if (ko.license) rows.push(["license", ko.license]);
  rows.push(["srcversion", ko.srcversion]);
  const src = readModule(ko.src);
  for (const t of src.ofTables.values()) for (const c of t) rows.push(["alias", `of:N*T*C${c}C*`], ["alias", `of:N*T*C${c}`]);
  rows.push(["depends", ""], ["name", ko.name], ["vermagic", ko.vermagic]);
  for (const p of ko.params) rows.push(["parm", `${p.name}:${p.desc ? p.desc + " " : ""}(${p.type})`]);
  io.out(rows.map(([k, v]) => `${(k + ":").padEnd(16)}${v}`).join("\n") + "\n");
  return 0;
};

const modprobe: Cmd = (args, _i, io, sh) => {
  const name = args.find((x) => !x.startsWith("-")) ?? "";
  if (!name) { io.err("modprobe: ERROR: missing module name\n"); return 1; }
  if (["i2c_dev", "i2c-dev"].includes(name)) return 0;
  if (ks(sh.sys).mods.has(name.replace(/-/g, "_"))) return 0;
  io.err(`modprobe: FATAL: Module ${name} not found in directory /lib/modules/${KVER}\n(Hint: modprobe only loads installed modules (sudo make -C ${KBUILD} M=$(pwd) modules_install, then sudo depmod). For one you just built, use sudo insmod ./${name}.ko.)\n`);
  return 1;
};

const dtc: Cmd = (args, _i, io, sh) => {
  const s = sh.sys;
  let inF = "dts", outF = "dts", out = "", input = "";
  for (let k = 0; k < args.length; k++) {
    const a = args[k];
    if (a === "-I") inF = args[++k] ?? inF;
    else if (a === "-O") outF = args[++k] ?? outF;
    else if (a === "-o") out = args[++k] ?? out;
    else if (a === "-@" || a === "-q" || a === "-f") continue;
    else if (a === "-v" || a === "--version") { io.out("Version: DTC 1.7.0\n"); return 0; }
    else if (!a.startsWith("-")) input = a;
  }
  if (!input) { io.err("dtc: no input file (usage: dtc -@ -I dts -O dtb -o OUT.dtbo IN.dts)\n"); return 1; }
  let text: string;
  const st = ks(s);
  if (inF === "fs") {
    const p = s.resolve(input);
    if (!["/proc/device-tree", "/sys/firmware/devicetree/base"].includes(p.replace(/\/$/, ""))) { io.err(`FATAL ERROR: Couldn't open "${input}": not a device tree folder (use /proc/device-tree)\n`); return 1; }
    text = printLive(st.tree);
  } else {
    const n = s.find(s.resolve(input));
    if (!n || n.kind !== "file") { io.err(`FATAL ERROR: Couldn't open "${input}": No such file or directory\n`); return 1; }
    if (inF === "dtb") {
      if (n.name === "board.dtb" && n.content.startsWith("(")) text = printLive(liveTree([]));
      else { const f = decodeDtb(n.content); if (!f) { io.err(`FATAL ERROR: Blob has incorrect magic number\n(Hint: ${input} is not a compiled .dtb/.dtbo. Use -I dts for source files.)\n`); return 1; } text = printSource(f); }
      if (outF === "dts" && !out) { io.out(text); return 0; }
      if (outF === "dts") { s.writeNew(s.resolve(out), text, 0o644, s.user); return 0; }
      io.err("dtc: this practice dtc only decompiles a blob to dts\n"); return 1;
    }
    const r = compileDts(n.content, input);
    if (!r.ok) { io.err(r.msg); return 1; }
    if (outF === "dtb") {
      if (!out) { io.err("(dtc would write the binary blob to the screen: give an output file with -o NAME.dtbo)\n"); return 1; }
      const abs = s.resolve(out);
      const { parent } = s.parentOf(abs);
      if (!parent || !s.can(parent, "w")) { io.err(`FATAL ERROR: Couldn't open output file ${out}: Permission denied\n`); return 1; }
      s.writeNew(abs, encodeDtb(r.dtb), 0o644, s.user);
      sh.events.add(`dtc:${out.split("/").pop()}`);
      return 0;
    }
    text = printSource(r.dtb);
  }
  if (out) s.writeNew(s.resolve(out), text, 0o644, s.user); else io.out(text);
  return 0;
};

const dtoverlay: Cmd = (args, _i, io, sh) => {
  const s = sh.sys;
  if (s.machine !== "board") { io.err("dtoverlay: command not found (it is a board tool)\n"); return 127; }
  const st = ks(s);
  if (args.includes("-l")) {
    io.out(st.overlays.length ? "Overlays (in load order):\n" + st.overlays.map((o, k) => `${k}:  ${o.name}`).join("\n") + "\n" : "No overlays loaded\n");
    return 0;
  }
  if (needRoot(sh)) { io.err(`* dtoverlay needs root: run it with sudo (sudo dtoverlay ${args.join(" ")})\n`); return 1; }
  if (args[0] === "-r") {
    if (!st.overlays.length) { io.err("* No overlays loaded\n"); return 1; }
    const want = args[1];
    const k = want === undefined ? st.overlays.length - 1 : /^\d+$/.test(want) ? Number(want) : st.overlays.findIndex((o) => o.name === want);
    if (k < 0 || k >= st.overlays.length) { io.err(`* Overlay '${want}' is not loaded (dtoverlay -l lists them)\n`); return 1; }
    st.overlays.splice(k, 1);
    rebuildTree(s);
    sh.events.add("dtoverlay-r");
    return 0;
  }
  const a = args.find((x) => !x.startsWith("-"));
  if (!a) { io.err("Usage: sudo dtoverlay NAME.dtbo   (load)   dtoverlay -l   (list)   sudo dtoverlay -r NAME   (remove)\n"); return 1; }
  const path = a.endsWith(".dtbo") || a.includes("/") ? s.resolve(a) : `/boot/overlays/${a}.dtbo`;
  const n = s.find(path);
  if (!n) { io.err(`* Failed to find overlay '${a}'\n(Hint: give the path to a .dtbo you compiled with dtc, like ./eda-led.dtbo)\n`); return 1; }
  const f = decodeDtb(n.content);
  if (!f) { io.err(`* Failed to load overlay '${a}': not a compiled overlay (compile the .dts with dtc -@ -I dts -O dtb -o NAME.dtbo NAME.dts)\n`); return 1; }
  const name = path.split("/").pop()!.replace(/\.dtbo$/, "");
  if (st.overlays.some((o) => o.name === name)) { io.err(`* Overlay '${name}' is already loaded (dtoverlay -l lists them)\n`); return 1; }
  try { liveTree([...st.overlays, { name, dtb: f }]); } catch (e) {
    klog(s, `${(e as Error).message}\nOF: resolver: overlay phandle fixup failed: -22\ncreate_overlay: Failed to create overlay (err=-22)`);
    io.err(`* Failed to apply overlay '${st.overlays.length}_${name}' (kernel)\n`);
    return 1;
  }
  st.overlays.push({ name, dtb: f });
  rebuildTree(s);
  sh.events.add(`dtoverlay:${name}`);
  return 0;
};

/** make -C <kernel build dir> M=<module dir> modules|clean: kbuild. Returns null if -C isn't a kernel tree. */
export async function kbuild(args: string[], io: IO, sh: Shell): Promise<number | null> {
  const s = sh.sys;
  const ci = args.indexOf("-C");
  if (ci < 0) return null;
  const kdir = s.resolve(args[ci + 1] ?? "");
  if (!kdir.startsWith("/lib/modules/") && !kdir.startsWith("/usr/src/linux-headers")) return null;
  if (!s.find(kdir)) { io.err(`make: *** ${args[ci + 1]}: No such file or directory.  Stop.\n${s.machine === "pc" ? "(Hint: this PC has no headers for the board's kernel. Build drivers on the board in these lessons.)\n" : ""}`); return 2; }
  const mArg = args.find((a) => a.startsWith("M="));
  const goal = args.find((a, k) => !a.startsWith("-") && !a.includes("=") && k !== ci + 1) ?? "modules";
  io.out(`make[1]: Entering directory '${HEADERS}'\n`);
  const leave = () => io.out(`make[1]: Leaving directory '${HEADERS}'\n`);
  if (!mArg) { io.err("(Hint: say which folder to build with M=$(pwd). Without it, kbuild would try to build the whole kernel.)\nmake[1]: *** No rule to make target 'modules'.  Stop.\n"); leave(); return 2; }
  const mdir = s.resolve(mArg.slice(2) || ".");
  const md = s.find(mdir);
  if (!md || md.kind !== "dir") { io.err(`make[2]: *** ${mdir}: No such file or directory.  Stop.\n`); leave(); return 2; }
  const kbFile = s.find(`${mdir}/Kbuild`) ?? s.find(`${mdir}/Makefile`);
  const objs = [...(kbFile?.content ?? "").matchAll(/^obj-m\s*[+:]?=\s*(.+)$/gm)].flatMap((m) => m[1].trim().split(/\s+/)).filter((o) => o.endsWith(".o")).map((o) => o.slice(0, -2));
  const gen = (n: string) => [`${n}.o`, `${n}.ko`, `${n}.mod`, `${n}.mod.c`, `${n}.mod.o`];
  if (goal === "clean") {
    for (const n of objs) for (const g of gen(n)) md.children.delete(g);
    for (const g of ["modules.order", "Module.symvers"]) md.children.delete(g);
    io.out(`  CLEAN   ${mdir}/Module.symvers\n`);
    leave();
    return 0;
  }
  if (goal !== "modules") { io.err(`(This practice kbuild knows 'modules' and 'clean'.)\nmake[1]: *** No rule to make target '${goal}'.  Stop.\n`); leave(); return 2; }
  if (!objs.length) { io.err(`(Hint: kbuild found no obj-m line in ${mdir}/Makefile. Add: obj-m += yourfile.o)\n`); io.out(`  MODPOST ${mdir}/Module.symvers\n`); leave(); return 0; }
  const fail = (path: string, stage: "cc" | "modpost", msg: string) => {
    io.err(msg);
    io.err(stage === "cc" ? `make[3]: *** [scripts/Makefile.build:229: ${path}] Error 1\n` : `make[3]: *** [scripts/Makefile.modpost:145: ${mdir}/Module.symvers] Error 1\n`);
    io.err(`make[2]: *** [${HEADERS}/Makefile:1945: ${stage === "cc" ? mdir : "modpost"}] Error 2\nmake[1]: *** [Makefile:224: __sub-make] Error 2\n`);
    leave();
    return 2;
  };
  const built: Ko[] = [];
  for (const n of objs) {
    const c = s.find(`${mdir}/${n}.c`);
    if (!c) { io.err(`make[3]: *** No rule to make target '${mdir}/${n}.c', needed by '${mdir}/${n}.o'.  Stop.\n`); leave(); return 2; }
    io.out(`  CC [M]  ${mdir}/${n}.o\n`);
    const r = compileModule(`${mdir}/${n}.c`, n, c.content);
    if (!r.ok && r.stage === "cc") return fail(`${mdir}/${n}.o`, "cc", r.msg);
    s.writeNew(`${mdir}/${n}.o`, "\u007fELF (object file)", 0o644, s.user);
    if (!r.ok) { io.out(`  MODPOST ${mdir}/Module.symvers\n`); return fail(`${mdir}/${n}.o`, "modpost", r.msg); }
    built.push(r.ko);
  }
  io.out(`  MODPOST ${mdir}/Module.symvers\n`);
  for (const ko of built) {
    io.out(`  CC [M]  ${mdir}/${ko.name}.mod.o\n  LD [M]  ${mdir}/${ko.name}.ko\n`);
    s.writeNew(`${mdir}/${ko.name}.mod`, `${mdir}/${ko.name}.o\n`, 0o644, s.user);
    s.writeNew(`${mdir}/${ko.name}.mod.c`, `#include <linux/module.h>\n/* generated by modpost: the module's name, vermagic and dependencies */\nMODULE_INFO(vermagic, "${VERMAGIC}");\nMODULE_INFO(name, "${ko.name}");\n`, 0o644, s.user);
    s.writeNew(`${mdir}/${ko.name}.mod.o`, "\u007fELF (object file)", 0o644, s.user);
    s.writeNew(`${mdir}/${ko.name}.ko`, encodeKo(ko), 0o644, s.user);
  }
  s.writeNew(`${mdir}/modules.order`, built.map((k) => `${mdir}/${k.name}.o`).join("\n") + "\n", 0o644, s.user);
  s.writeNew(`${mdir}/Module.symvers`, "", 0o644, s.user);
  leave();
  sh.events.add(`kbuild:${built.map((k) => k.name).join(",")}`);
  return 0;
}

export const KMOD_COMMANDS: Record<string, Cmd> = { insmod, rmmod, lsmod, modinfo, modprobe, dtc, dtoverlay };
export const KMOD_HELP: Record<string, string> = {
  insmod: "load a kernel module (sudo insmod hello.ko count=3)", rmmod: "unload a kernel module (sudo rmmod hello)", lsmod: "list loaded kernel modules",
  modinfo: "show a module's details (modinfo hello.ko)", modprobe: "load an installed module by name, with its dependencies",
  dtc: "device tree compiler (dtc -@ -I dts -O dtb -o x.dtbo x.dts; dtc -I fs -O dts /proc/device-tree)", dtoverlay: "load a device tree overlay now (sudo dtoverlay x.dtbo; -l lists; -r removes)",
};

/** For the lessons' checks and the hardware panel. */
export const kernelState = (sys: LinuxSystem) => {
  const st = ks(sys);
  return { modules: [...st.mods.keys()], overlays: st.overlays.map((o) => o.name), bound: [...st.mods.values()].flatMap((m) => [...m.bound.keys()]) };
};

// keep the unused-import checker quiet for helpers that only some builds use
void Parser; void tokenize; void printOverlay;
export type { FileNode };

// ------------------------------------------------------------------ starter sources

export const HELLO_KO_C = `// hello.c: the smallest useful kernel module.
// pr_fmt puts "hello: " in front of every message, so you can find them in dmesg.
#define pr_fmt(fmt) KBUILD_MODNAME ": " fmt

#include <linux/init.h>
#include <linux/module.h>
#include <linux/kernel.h>

static int count = 1;
module_param(count, int, 0644);
MODULE_PARM_DESC(count, "How many times to say hello");

static int __init hello_init(void)
{
    int i;

    for (i = 0; i < count; i++)
        pr_info("Hello, kernel! (%d of %d)\\n", i + 1, count);
    return 0;
}

static void __exit hello_exit(void)
{
    pr_info("Goodbye, kernel.\\n");
}

module_init(hello_init);
module_exit(hello_exit);

MODULE_LICENSE("GPL");
MODULE_AUTHOR("Embedded Dev AI learner");
MODULE_DESCRIPTION("My first kernel module");
`;

export const EDA_LED_C = `// eda_led.c: a platform driver for the LED on GPIO 17.
// The device tree says where the LED is. When a node with
// compatible = "eda,led" exists, the kernel calls eda_led_probe(),
// which takes the GPIO and makes /dev/eda_led for user space.
#define pr_fmt(fmt) KBUILD_MODNAME ": " fmt

#include <linux/module.h>
#include <linux/platform_device.h>
#include <linux/of.h>
#include <linux/gpio/consumer.h>
#include <linux/miscdevice.h>
#include <linux/fs.h>
#include <linux/uaccess.h>

static struct gpio_desc *led;
static int led_state;

/* echo 1 > /dev/eda_led ends up here */
static ssize_t eda_led_write(struct file *file, const char __user *buf,
                             size_t count, loff_t *ppos)
{
    char c;

    if (copy_from_user(&c, buf, 1))
        return -EFAULT;
    if (c != '0' && c != '1')
        return -EINVAL;

    led_state = c - '0';
    gpiod_set_value(led, led_state);
    pr_info("LED %s\\n", led_state ? "on" : "off");
    return count;
}

/* cat /dev/eda_led ends up here */
static ssize_t eda_led_read(struct file *file, char __user *buf,
                            size_t count, loff_t *ppos)
{
    char msg[8];
    int len = scnprintf(msg, sizeof(msg), "%d\\n", led_state);

    return simple_read_from_buffer(buf, count, ppos, msg, len);
}

static const struct file_operations eda_led_fops = {
    .owner = THIS_MODULE,
    .read  = eda_led_read,
    .write = eda_led_write,
};

static struct miscdevice eda_led_misc = {
    .minor = MISC_DYNAMIC_MINOR,
    .name  = "eda_led",
    .fops  = &eda_led_fops,
    .mode  = 0666,
};

static int eda_led_probe(struct platform_device *pdev)
{
    int ret;

    led = devm_gpiod_get(&pdev->dev, "led", GPIOD_OUT_LOW);
    if (IS_ERR(led)) {
        dev_err(&pdev->dev, "can't get the LED GPIO (led-gpios in the device tree?)\\n");
        return PTR_ERR(led);
    }

    ret = misc_register(&eda_led_misc);
    if (ret)
        return ret;

    dev_info(&pdev->dev, "ready: echo 1 > /dev/eda_led\\n");
    return 0;
}

static void eda_led_remove(struct platform_device *pdev)
{
    misc_deregister(&eda_led_misc);
    dev_info(&pdev->dev, "removed\\n");
}

static const struct of_device_id eda_led_ids[] = {
    { .compatible = "eda,led" },
    { }
};
MODULE_DEVICE_TABLE(of, eda_led_ids);

static struct platform_driver eda_led_driver = {
    .probe  = eda_led_probe,
    .remove = eda_led_remove,
    .driver = {
        .name           = "eda_led",
        .of_match_table = eda_led_ids,
    },
};
module_platform_driver(eda_led_driver);

MODULE_LICENSE("GPL");
MODULE_DESCRIPTION("The LED on GPIO 17, found through the device tree");
`;

export const EDA_LED_DTS = `/dts-v1/;
/plugin/;

/* Adds one node to the board's device tree: an LED on GPIO 17.
   compatible is how the kernel finds the driver for it. */
&{/} {
	eda-led {
		compatible = "eda,led";
		led-gpios = <&gpio 17 0>;	/* GPIO controller, line 17, active high */
		status = "okay";
	};
};
`;
