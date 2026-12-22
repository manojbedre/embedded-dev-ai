// A practice Buildroot on the PC: defconfigs, .config and the menuconfig panel, a build that
// writes the same output/ tree a real one does (images, target, host, build), packages from a
// BR2_EXTERNAL tree, rootfs overlays, savedefconfig, and booting the result in QEMU, where the
// terminal becomes the new system's console and only what you put in the image is there.

import type { FileNode, LinuxSystem } from "./system";
import type { IO, Shell } from "./shell";
import { compileC, encodeElf } from "./devtools";

type Cmd = (args: string[], stdin: string, io: IO, sh: Shell) => Promise<number> | number;

export const BR_VERSION = "2026.11";
export const BR_DIR = `/home/learner/buildroot-${BR_VERSION}`;
export const BR_EXT = "/home/learner/br-external";
const KVER = "6.12.47";
const GCC = "14.3.0";

// ------------------------------------------------------------------ the options the panel shows

export interface BrOption {
  sym: string;
  menu: "Toolchain" | "System configuration" | "Kernel" | "Target packages" | "Filesystem images" | "External options";
  prompt: string;
  help: string;
  type: "bool" | "string" | "choice";
  /** For choice options: the group they belong to (one of them is y). */
  group?: string;
  def: string;
  /** Another option that must be y for this one to be offered. */
  depends?: string;
  /** Options this one turns on (Kconfig select). */
  selects?: string[];
  /** Only offered when the BR2_EXTERNAL tree is in use. */
  external?: boolean;
  /** For packages: what it installs (commands in /usr/bin), its version and size in KiB. */
  pkg?: { name: string; ver: string; kib: number; bins: string[] };
}

export const BR_OPTIONS: BrOption[] = [
  { sym: "BR2_TOOLCHAIN_BUILDROOT_UCLIBC", menu: "Toolchain", prompt: "C library: uClibc-ng", help: "Small C library made for embedded systems. Buildroot's default.", type: "choice", group: "libc", def: "y" },
  { sym: "BR2_TOOLCHAIN_BUILDROOT_MUSL", menu: "Toolchain", prompt: "C library: musl", help: "Small, clean and strict C library.", type: "choice", group: "libc", def: "n" },
  { sym: "BR2_TOOLCHAIN_BUILDROOT_GLIBC", menu: "Toolchain", prompt: "C library: glibc", help: "The GNU C library, as on desktop Linux. Biggest, most compatible. systemd needs it.", type: "choice", group: "libc", def: "n" },
  { sym: "BR2_TARGET_GENERIC_HOSTNAME", menu: "System configuration", prompt: "System hostname", help: "Written to /etc/hostname.", type: "string", def: "buildroot" },
  { sym: "BR2_TARGET_GENERIC_ISSUE", menu: "System configuration", prompt: "System banner", help: "Shown above the login prompt (/etc/issue).", type: "string", def: "Welcome to Buildroot" },
  { sym: "BR2_TARGET_GENERIC_ROOT_PASSWD", menu: "System configuration", prompt: "Root password", help: "Empty means root logs in without a password. Fine for development, never for a product.", type: "string", def: "" },
  { sym: "BR2_INIT_BUSYBOX", menu: "System configuration", prompt: "Init system: BusyBox", help: "A tiny init that runs the scripts in /etc/init.d. Boots in a fraction of a second.", type: "choice", group: "init", def: "y" },
  { sym: "BR2_INIT_SYSTEMD", menu: "System configuration", prompt: "Init system: systemd", help: "The init system of desktop distributions: services, journald, dependencies. Needs glibc and adds several MB.", type: "choice", group: "init", def: "n", depends: "BR2_TOOLCHAIN_BUILDROOT_GLIBC" },
  { sym: "BR2_ROOTFS_OVERLAY", menu: "System configuration", prompt: "Root filesystem overlay directories", help: "Folders copied over the root filesystem at the end of the build: your config files, scripts, /etc/motd.", type: "string", def: "" },
  { sym: "BR2_LINUX_KERNEL", menu: "Kernel", prompt: "Linux Kernel", help: `Build the kernel (${KVER}) and its device trees.`, type: "bool", def: "y" },
  { sym: "BR2_PACKAGE_DROPBEAR", menu: "Target packages", prompt: "dropbear (Networking applications)", help: "A small SSH server, so you can log in over the network.", type: "bool", def: "n", pkg: { name: "dropbear", ver: "2025.88", kib: 420, bins: ["dropbear", "dbclient"] } },
  { sym: "BR2_PACKAGE_HTOP", menu: "Target packages", prompt: "htop (System tools)", help: "Interactive process viewer. Selects ncurses.", type: "bool", def: "n", selects: ["BR2_PACKAGE_NCURSES"], pkg: { name: "htop", ver: "3.4.1", kib: 310, bins: ["htop"] } },
  { sym: "BR2_PACKAGE_NCURSES", menu: "Target packages", prompt: "ncurses (Libraries / Text and terminal handling)", help: "Library for full-screen terminal programs.", type: "bool", def: "n", pkg: { name: "ncurses", ver: "6.5", kib: 1450, bins: [] } },
  { sym: "BR2_PACKAGE_I2C_TOOLS", menu: "Target packages", prompt: "i2c-tools (Hardware handling)", help: "i2cdetect, i2cget, i2cset.", type: "bool", def: "n", pkg: { name: "i2c-tools", ver: "4.4", kib: 180, bins: ["i2cdetect", "i2cget", "i2cset"] } },
  { sym: "BR2_PACKAGE_LIBGPIOD", menu: "Target packages", prompt: "libgpiod (Libraries / Hardware handling)", help: "Library for the GPIO character device.", type: "bool", def: "n", pkg: { name: "libgpiod", ver: "1.6.5", kib: 90, bins: [] } },
  { sym: "BR2_PACKAGE_LIBGPIOD_TOOLS", menu: "Target packages", prompt: "libgpiod tools", help: "gpiodetect, gpioinfo, gpioget, gpioset.", type: "bool", def: "n", depends: "BR2_PACKAGE_LIBGPIOD", pkg: { name: "libgpiod-tools", ver: "1.6.5", kib: 120, bins: ["gpiodetect", "gpioinfo", "gpioget", "gpioset"] } },
  { sym: "BR2_PACKAGE_NANO", menu: "Target packages", prompt: "nano (Text editors and viewers)", help: "A friendly text editor. BusyBox already has vi.", type: "bool", def: "n", selects: ["BR2_PACKAGE_NCURSES"], pkg: { name: "nano", ver: "8.4", kib: 460, bins: ["nano"] } },
  { sym: "BR2_PACKAGE_PYTHON3", menu: "Target packages", prompt: "python3 (Interpreter languages and scripting)", help: "The Python interpreter and standard library. Adds about 30 MB.", type: "bool", def: "n", pkg: { name: "python3", ver: "3.13.9", kib: 31200, bins: ["python3"] } },
  { sym: "BR2_TARGET_ROOTFS_EXT2_SIZE", menu: "Filesystem images", prompt: "ext4 image size", help: "Size of rootfs.ext4. Must be bigger than everything in output/target.", type: "string", def: "60M" },
  { sym: "BR2_TARGET_ROOTFS_SQUASHFS", menu: "Filesystem images", prompt: "squashfs root filesystem", help: "A compressed, read-only image as well: smaller, and can't be corrupted by a power cut.", type: "bool", def: "n" },
  { sym: "BR2_PACKAGE_EDA_HELLO", menu: "External options", prompt: "eda-hello (from your BR2_EXTERNAL tree)", help: "Your own program, packaged in ~/br-external/package/eda-hello.", type: "bool", def: "n", external: true, pkg: { name: "eda-hello", ver: "1.0", kib: 12, bins: ["eda-hello"] } },
];
const OPT = new Map(BR_OPTIONS.map((o) => [o.sym, o]));

/** What every image has: BusyBox and the C library. */
export const BUSYBOX_APPLETS = ["sh", "ash", "ls", "cat", "echo", "cd", "pwd", "mkdir", "rmdir", "rm", "cp", "mv", "ln", "touch", "chmod", "chown", "ps", "top", "kill", "free", "df", "du", "uname", "hostname", "uptime", "date", "dmesg", "mount", "umount", "grep", "head", "tail", "wc", "sed", "awk", "cut", "sort", "find", "sleep", "true", "false", "test", "[", "printf", "clear", "env", "export", "which", "ip", "ifconfig", "ping", "poweroff", "reboot", "halt", "vi", "less", "more", "tr", "xargs", "id", "whoami", "basename", "dirname", "stat", "tee", "yes", "seq", "exit", "set", "unset", "read", "history", "alias", "type", "help", "lsmod", "insmod", "rmmod", "modprobe", "sync", "watch", "md5sum", "tar", "gzip", "gunzip", "wget", "nc", "udhcpc", "logger", "syslogd", "klogd", "init", "cmp", "diff", "od", "hexdump", "file"];
export const LIBC_NAME: Record<string, string> = { BR2_TOOLCHAIN_BUILDROOT_UCLIBC: "uclibc", BR2_TOOLCHAIN_BUILDROOT_MUSL: "musl", BR2_TOOLCHAIN_BUILDROOT_GLIBC: "gnu" };
const LIBC_KIB: Record<string, number> = { uclibc: 640, musl: 620, gnu: 4900 };

// ------------------------------------------------------------------ .config

export type BrConfig = Map<string, string>;

const DEFCONFIG_QEMU = `BR2_aarch64=y
BR2_SYSTEM_DHCP="eth0"
BR2_ROOTFS_POST_IMAGE_SCRIPT="board/qemu/post-image.sh"
BR2_ROOTFS_POST_SCRIPT_ARGS="$(BR2_DEFCONFIG)"
BR2_LINUX_KERNEL=y
BR2_LINUX_KERNEL_CUSTOM_VERSION=y
BR2_LINUX_KERNEL_CUSTOM_VERSION_VALUE="${KVER}"
BR2_LINUX_KERNEL_USE_CUSTOM_CONFIG=y
BR2_LINUX_KERNEL_CUSTOM_CONFIG_FILE="board/qemu/aarch64-virt/linux.config"
BR2_TARGET_ROOTFS_EXT2=y
BR2_TARGET_ROOTFS_EXT2_4=y
# BR2_TARGET_ROOTFS_TAR is not set
BR2_PACKAGE_HOST_QEMU=y
BR2_PACKAGE_HOST_QEMU_SYSTEM_MODE=y
`;
const DEFCONFIGS: Record<string, string> = {
  qemu_aarch64_virt_defconfig: DEFCONFIG_QEMU,
  raspberrypi4_64_defconfig: "BR2_aarch64=y\nBR2_cortex_a72=y\nBR2_LINUX_KERNEL=y\nBR2_LINUX_KERNEL_DEFCONFIG=\"bcm2711\"\nBR2_LINUX_KERNEL_DTS_SUPPORT=y\nBR2_PACKAGE_RPI_FIRMWARE=y\nBR2_TARGET_ROOTFS_EXT2=y\nBR2_TARGET_ROOTFS_EXT2_4=y\nBR2_ROOTFS_POST_IMAGE_SCRIPT=\"board/raspberrypi4-64/post-image.sh\"\n",
  beaglebone_defconfig: "BR2_arm=y\nBR2_cortex_a8=y\nBR2_TARGET_UBOOT=y\nBR2_LINUX_KERNEL=y\nBR2_LINUX_KERNEL_DEFCONFIG=\"omap2plus\"\nBR2_TARGET_ROOTFS_EXT2=y\nBR2_TARGET_ROOTFS_EXT2_4=y\n",
  qemu_x86_64_defconfig: "BR2_x86_64=y\nBR2_LINUX_KERNEL=y\nBR2_TARGET_ROOTFS_EXT2=y\nBR2_TARGET_ROOTFS_EXT2_4=y\n",
  stm32mp157c_dk2_defconfig: "BR2_arm=y\nBR2_cortex_a7=y\nBR2_TARGET_UBOOT=y\nBR2_TARGET_ARM_TRUSTED_FIRMWARE=y\nBR2_LINUX_KERNEL=y\nBR2_TARGET_ROOTFS_EXT2=y\nBR2_TARGET_ROOTFS_EXT2_4=y\n",
};

export function parseConfig(text: string): BrConfig {
  const c: BrConfig = new Map();
  for (const line of text.split("\n")) {
    const m = /^(BR2_\w+)=(.*)$/.exec(line.trim());
    if (m) { c.set(m[1], m[2].replace(/^"(.*)"$/, "$1")); continue; }
    const n = /^#\s*(BR2_\w+) is not set/.exec(line.trim());
    if (n) c.set(n[1], "n");
  }
  return c;
}

/** Kconfig's job: fill in defaults, apply selects, drop what has unmet dependencies, keep one per choice. */
export function normalize(c: BrConfig, external: boolean): BrConfig {
  const out: BrConfig = new Map(c);
  for (const o of BR_OPTIONS) if (!out.has(o.sym)) out.set(o.sym, o.def);
  for (const g of ["libc", "init"]) {
    const members = BR_OPTIONS.filter((o) => o.group === g);
    const on = members.filter((o) => out.get(o.sym) === "y");
    const keep = on.find((o) => c.get(o.sym) === "y" && o.def !== "y") ?? on[0] ?? members.find((o) => o.def === "y")!;
    for (const o of members) out.set(o.sym, o === keep ? "y" : "n");
  }
  for (let k = 0; k < 3; k++) {
    for (const o of BR_OPTIONS) {
      if (out.get(o.sym) !== "y") continue;
      if ((o.depends && out.get(o.depends) !== "y") || (o.external && !external)) { out.set(o.sym, "n"); continue; }
      for (const s of o.selects ?? []) out.set(s, "y");
    }
  }
  // the init choice falls back to BusyBox when systemd lost its dependency
  if (out.get("BR2_INIT_SYSTEMD") !== "y") out.set("BR2_INIT_BUSYBOX", "y");
  return out;
}

export function writeConfig(c: BrConfig): string {
  const lines = [`#\n# Automatically generated file; DO NOT EDIT.\n# Buildroot ${BR_VERSION} Configuration\n#`];
  const seen = new Set<string>();
  for (const [k, v] of c) {
    seen.add(k);
    const o = OPT.get(k);
    if (v === "n") lines.push(`# ${k} is not set`);
    else if (o?.type === "string" || (!o && v !== "y")) lines.push(`${k}="${v}"`);
    else lines.push(`${k}=${v}`);
  }
  void seen;
  return lines.join("\n") + "\n";
}

const str = (c: BrConfig, k: string) => c.get(k) ?? OPT.get(k)?.def ?? "";
const on = (c: BrConfig, k: string) => c.get(k) === "y";
export const libcOf = (c: BrConfig) => LIBC_NAME[BR_OPTIONS.find((o) => o.group === "libc" && on(c, o.sym))?.sym ?? "BR2_TOOLCHAIN_BUILDROOT_UCLIBC"];

// ------------------------------------------------------------------ per-machine state

interface BrState {
  external: boolean;
  /** Packages whose files are in output/target (name -> version), and the C library they were built with. */
  built: Map<string, string>;
  builtLibc?: string;
  /** The configuration of the last finished build (what's in the image). */
  image?: BrConfig;
}
const STATE = new WeakMap<LinuxSystem, BrState>();
function br(sys: LinuxSystem): BrState {
  let s = STATE.get(sys);
  if (!s) { s = { external: false, built: new Map() }; STATE.set(sys, s); }
  return s;
}
export const brExternal = (sys: LinuxSystem) => br(sys).external;

export function readConfig(sys: LinuxSystem): BrConfig | null {
  const n = sys.find(`${BR_DIR}/.config`);
  return n ? normalize(parseConfig(n.content), br(sys).external) : null;
}
/** The menuconfig panel changes one option. */
export function setOption(sys: LinuxSystem, sym: string, value: string) {
  const n = sys.find(`${BR_DIR}/.config`);
  if (!n) return;
  const c = parseConfig(n.content);
  const o = OPT.get(sym);
  if (o?.group) for (const m of BR_OPTIONS) if (m.group === o.group) c.set(m.sym, m.sym === sym ? "y" : "n");
  c.set(sym, value);
  n.content = writeConfig(normalize(c, br(sys).external));
  n.mtime = new Date();
}

// ------------------------------------------------------------------ the tree on the PC

const EXT_DESC = "name: EDA\ndesc: Embedded Dev AI packages and configs\n";
const EXT_CONFIG_IN = 'menu "Embedded Dev AI packages"\nsource "$BR2_EXTERNAL_EDA_PATH/package/eda-hello/Config.in"\nendmenu\n';
const EXT_MK = "include $(sort $(wildcard $(BR2_EXTERNAL_EDA_PATH)/package/*/*.mk))\n";
const PKG_CONFIG_IN = `config BR2_PACKAGE_EDA_HELLO
	bool "eda-hello"
	help
	  A small program that says hello from your own Linux image.
`;
export const PKG_MK = `################################################################################
#
# eda-hello
#
################################################################################

EDA_HELLO_VERSION = 1.0
EDA_HELLO_SITE = $(BR2_EXTERNAL_EDA_PATH)/package/eda-hello/src
EDA_HELLO_SITE_METHOD = local
EDA_HELLO_LICENSE = MIT

define EDA_HELLO_BUILD_CMDS
	$(TARGET_CC) $(TARGET_CFLAGS) $(TARGET_LDFLAGS) -o $(@D)/eda-hello $(@D)/eda-hello.c
endef

define EDA_HELLO_INSTALL_TARGET_CMDS
	$(INSTALL) -D -m 0755 $(@D)/eda-hello $(TARGET_DIR)/usr/bin/eda-hello
endef

$(eval $(generic-package))
`;
export const PKG_C = `#include <stdio.h>

int main(void)
{
    printf("Hello from your own Linux image!\\n");
    printf("This program was built by Buildroot's cross compiler for ARM.\\n");
    return 0;
}
`;

export function initBuildroot(sys: LinuxSystem) {
  const f = (p: string, c: string, mode = 0o644) => sys.writeNew(p, c, mode, "learner");
  const d = (p: string) => sys.mkdirs(p, 0o755, "learner");
  d(BR_DIR);
  f(`${BR_DIR}/Makefile`, `# Buildroot ${BR_VERSION} top-level Makefile\n# Run 'make help' for the targets.\n`);
  f(`${BR_DIR}/Config.in`, 'mainmenu "Buildroot $BR2_VERSION Configuration"\n');
  f(`${BR_DIR}/README`, `Buildroot ${BR_VERSION}\n\nBuildroot is a simple, efficient and easy-to-use tool to generate embedded\nLinux systems through cross-compilation.\n\nTo use it:\n  make <board>_defconfig   (see make list-defconfigs)\n  make menuconfig          (optional: change what goes in)\n  make                     (build everything)\nThe result is in output/images/.\n`);
  for (const sub of ["arch", "board/qemu/aarch64-virt", "boot", "docs", "fs", "linux", "support", "system", "toolchain", "utils", "dl"]) d(`${BR_DIR}/${sub}`);
  f(`${BR_DIR}/utils/config`, "#!/bin/bash\n# BR2-UTILS-CONFIG\n# Change .config from the command line: --enable, --disable, --set-str, --set-val, --state\n", 0o755);
  f(`${BR_DIR}/board/qemu/aarch64-virt/linux.config`, "CONFIG_SMP=y\nCONFIG_VIRTIO_BLK=y\nCONFIG_VIRTIO_NET=y\nCONFIG_SERIAL_AMBA_PL011=y\n");
  d(`${BR_DIR}/configs`);
  for (const [k, v] of Object.entries(DEFCONFIGS)) f(`${BR_DIR}/configs/${k}`, v);
  d(`${BR_DIR}/package`);
  for (const p of ["busybox", "dropbear", "htop", "i2c-tools", "libgpiod", "nano", "ncurses", "python3", "zlib", "openssl", "mosquitto"]) {
    d(`${BR_DIR}/package/${p}`);
    f(`${BR_DIR}/package/${p}/Config.in`, `config BR2_PACKAGE_${p.toUpperCase().replace(/-/g, "_")}\n\tbool "${p}"\n`);
    f(`${BR_DIR}/package/${p}/${p}.mk`, `${p.toUpperCase().replace(/-/g, "_")}_VERSION = ...\n${p.toUpperCase().replace(/-/g, "_")}_SITE = https://...\n$(eval $(autotools-package))\n`);
  }
  // your BR2_EXTERNAL tree: your own packages and configs, outside Buildroot's folder
  d(`${BR_EXT}/package/eda-hello/src`);
  d(`${BR_EXT}/configs`);
  d(`${BR_EXT}/board/eda/rootfs-overlay/etc`);
  f(`${BR_EXT}/external.desc`, EXT_DESC);
  f(`${BR_EXT}/Config.in`, EXT_CONFIG_IN);
  f(`${BR_EXT}/external.mk`, EXT_MK);
  f(`${BR_EXT}/package/eda-hello/Config.in`, PKG_CONFIG_IN);
  f(`${BR_EXT}/package/eda-hello/eda-hello.mk`, PKG_MK);
  f(`${BR_EXT}/package/eda-hello/src/eda-hello.c`, PKG_C);
  f(`${BR_EXT}/board/eda/rootfs-overlay/etc/motd`, "Built with Buildroot by Embedded Dev AI\n");
}

// ------------------------------------------------------------------ make inside the Buildroot folder

export const wait = async (ms: number, io: IO) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (io.cancelled()) return false; await new Promise((r) => setTimeout(r, Math.min(40, end - Date.now()))); }
  return true;
};
const kib = (n: number) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)}G` : n >= 1024 ? `${(n / 1024).toFixed(n >= 10240 ? 0 : 1)}M` : `${n}K`);
const sized = (sys: LinuxSystem, path: string, content: string, kb: number, mode = 0o644) => { const n = sys.writeNew(path, content, mode, "learner"); n.size = kb * 1024; return n; };

function inBuildroot(sh: Shell, args: string[]): boolean {
  const o = args.indexOf("-C");
  const dir = o >= 0 ? sh.sys.resolve(args[o + 1] ?? "") : sh.sys.cwd;
  return dir === BR_DIR;
}

function pkgList(c: BrConfig): { name: string; ver: string; kib: number; bins: string[]; sym: string }[] {
  const out = [{ name: "busybox", ver: "1.37.0", kib: 980, bins: BUSYBOX_APPLETS, sym: "BR2_PACKAGE_BUSYBOX" }];
  for (const o of BR_OPTIONS) if (o.pkg && on(c, o.sym)) out.push({ ...o.pkg, sym: o.sym });
  if (on(c, "BR2_INIT_SYSTEMD")) out.push({ name: "systemd", ver: "257.9", kib: 7400, bins: ["systemctl", "journalctl"], sym: "BR2_INIT_SYSTEMD" });
  return out;
}

/** Check and build the eda-hello package from the external tree: returns an error to print, or the program. */
function buildExternalPkg(sys: LinuxSystem, arch: "aarch64"): { err?: string; elf?: string; dest?: string; skipped?: string } {
  const mk = sys.find(`${BR_EXT}/package/eda-hello/eda-hello.mk`)?.content ?? "";
  if (!/\$\(eval\s+\$\((generic|autotools|cmake|meson)-package\)\)/.test(mk)) return { skipped: "eda-hello.mk has no $(eval $(generic-package)) line, so Buildroot never learned there is a package called eda-hello. Nothing was built for it, and no error was printed." };
  const site = /EDA_HELLO_SITE\s*=\s*(.+)/.exec(mk)?.[1]?.trim().replace("$(BR2_EXTERNAL_EDA_PATH)", BR_EXT) ?? "";
  const srcPath = `${site}/eda-hello.c`;
  const src = sys.find(srcPath);
  if (!/EDA_HELLO_SITE_METHOD\s*=\s*local/.test(mk) || !src) return { err: `>>> eda-hello 1.0 Syncing from source dir ${site}\nrsync: change_dir "${site}" failed: No such file or directory (2)\nmake: *** [package/pkg-generic.mk:217: ${BR_DIR}/output/build/eda-hello-1.0/.stamp_rsynced] Error 23\n` };
  const r = compileC("eda-hello.c", src.content, arch, { libs: [], static: false, hasGpiodHeader: false, linker: "aarch64-buildroot-linux-uclibc-ld" });
  if (!r.ok) return { err: `>>> eda-hello 1.0 Building\n${r.msg.replace(/^eda-hello\.c/gm, `${BR_DIR}/output/build/eda-hello-1.0/eda-hello.c`)}make[1]: *** [package/pkg-generic.mk:283: ${BR_DIR}/output/build/eda-hello-1.0/.stamp_built] Error 1\nmake: *** [Makefile:83: _all] Error 2\n` };
  const inst = /define EDA_HELLO_INSTALL_TARGET_CMDS([\s\S]*?)endef/.exec(mk)?.[1] ?? "";
  const dest = /\$\(TARGET_DIR\)(\/\S+)/.exec(inst)?.[1];
  return { elf: encodeElf(r.elf!), dest };
}

async function brBuild(sh: Shell, io: IO, only?: string): Promise<number> {
  const s = sh.sys;
  const st = br(s);
  const cfgNode = s.find(`${BR_DIR}/.config`);
  if (!cfgNode) { io.err('Please configure Buildroot first (e.g. "make menuconfig")\nmake: *** [Makefile:543: outputmakefile] Error 1\n'); return 2; }
  const c = normalize(parseConfig(cfgNode.content), st.external);
  const libc = libcOf(c);
  const out = `${BR_DIR}/output`;
  const line = async (t: string, ms = 45) => { io.out(t + "\n"); return wait(ms, io); };
  const first = !s.find(`${out}/host/bin`);
  if (st.builtLibc && st.builtLibc !== libc) {
    io.out(`(Practice note: you changed the C library from ${st.builtLibc} to ${libc}. Buildroot does NOT notice: everything already in output/ was built with the old one. After any toolchain change run: make clean all)\n`);
  }
  for (const dir of ["build", "host/bin", "images", "target/bin", "target/sbin", "target/usr/bin", "target/usr/sbin", "target/lib", "target/etc/init.d", "target/root", "target/tmp", "target/dev", "target/proc", "target/sys"]) s.mkdirs(`${out}/${dir}`, 0o755, "learner");
  const triple = `aarch64-buildroot-linux-${libc}`;
  if (first) {
    if (!(await line(">>> host-skeleton  Installing to host directory"))) return 130;
    for (const [p, v] of [["host-m4", "1.4.20"], ["host-binutils", "2.44"], ["host-gmp", "6.3.0"], ["host-mpfr", "4.2.2"], ["host-mpc", "1.3.1"], ["host-gcc-initial", GCC], [`toolchain-buildroot`, ""], [libc === "gnu" ? "glibc" : libc === "musl" ? "musl" : "uclibc", libc === "gnu" ? "2.42" : libc === "musl" ? "1.2.5" : "1.0.54"], ["host-gcc-final", GCC]]) {
      if (!(await line(`>>> ${p} ${v} Downloading`, 25))) return 130;
      if (!(await line(`>>> ${p} ${v} Building`, 60))) return 130;
      s.mkdirs(`${out}/build/${p}-${v}`.replace(/-$/, ""), 0o755, "learner");
    }
    for (const t of ["gcc", "g++", "ld", "as", "objdump", "strip", "readelf"]) sized(s, `${out}/host/bin/${triple}-${t}`, `#!/bin/sh\n# ${triple}-${t}: Buildroot's cross ${t}\n`, 900, 0o755);
    s.writeNew(`${out}/host/bin/aarch64-linux-gcc`, "", 0o777, "learner").link = `${triple}-gcc`;
    st.builtLibc = libc;
    if (!(await line(">>> skeleton-init-common  Installing to target"))) return 130;
  }
  const want = pkgList(c).filter((p) => !only || p.name === only);
  for (const p of want) {
    if (st.built.get(p.name) === p.ver && only !== p.name) continue;
    if (p.name === "eda-hello") {
      const r = buildExternalPkg(s, "aarch64");
      if (r.skipped) { io.out(`(Practice note: ${r.skipped})\n`); continue; }
      if (!(await line(`>>> eda-hello 1.0 Syncing from source dir ${BR_EXT}/package/eda-hello/src`))) return 130;
      if (r.err) { io.err(r.err); return 2; }
      await line(">>> eda-hello 1.0 Building");
      await line(">>> eda-hello 1.0 Installing to target");
      s.mkdirs(`${out}/build/eda-hello-1.0`, 0o755, "learner");
      sized(s, `${out}/build/eda-hello-1.0/eda-hello`, r.elf!, 12, 0o755);
      if (r.dest) { const dir = r.dest.replace(/\/[^/]*$/, ""); s.mkdirs(`${out}/target${dir}`, 0o755, "learner"); sized(s, `${out}/target${r.dest}`, r.elf!, 12, 0o755); }
      else io.out("(Practice note: EDA_HELLO_INSTALL_TARGET_CMDS doesn't copy anything into $(TARGET_DIR), so the program was built but isn't in the image.)\n");
      st.built.set(p.name, p.ver);
      continue;
    }
    for (const step of ["Downloading", "Extracting", "Configuring", "Building", "Installing to target"]) if (!(await line(`>>> ${p.name} ${p.ver} ${step}`, step === "Building" ? 70 : 20))) return 130;
    s.mkdirs(`${out}/build/${p.name}-${p.ver}`, 0o755, "learner");
    if (p.name === "busybox") {
      sized(s, `${out}/target/bin/busybox`, `\u007fELF busybox ${p.ver} (${libc})`, p.kib, 0o755);
      for (const a of ["sh", "ls", "cat", "ps", "mount", "dmesg", "vi"]) s.writeNew(`${out}/target/bin/${a}`, "", 0o777, "learner").link = "busybox";
      sized(s, `${out}/target/lib/libc.so.${libc === "gnu" ? "6" : "1"}`, `(${libc} C library)`, LIBC_KIB[libc]);
      s.writeNew(`${out}/target/etc/init.d/rcS`, "#!/bin/sh\n# Start all init scripts in /etc/init.d\nfor i in /etc/init.d/S??* ; do\n     [ ! -f \"$i\" ] && continue\n     $i start\ndone\n", 0o755, "learner");
    } else {
      for (const b of p.bins) sized(s, `${out}/target/usr/bin/${b}`, `\u007fELF ${p.name} ${p.ver}`, Math.max(8, Math.round(p.kib / Math.max(1, p.bins.length))), 0o755);
      if (!p.bins.length) sized(s, `${out}/target/usr/lib/lib${p.name.replace(/^lib/, "")}.so`, `(${p.name} library)`, p.kib);
    }
    st.built.set(p.name, p.ver);
  }
  if (only) { io.out(`(Rebuilt ${only} into output/target. The images in output/images are NOT updated until you run make again.)\n`); return 0; }
  if (on(c, "BR2_LINUX_KERNEL") && !s.find(`${out}/images/Image`)) {
    for (const step of ["Downloading", "Extracting", "Configuring", "Building", "Installing to target", "Installing to images directory"]) if (!(await line(`>>> linux ${KVER} ${step}`, step === "Building" ? 160 : 25))) return 130;
    sized(s, `${out}/images/Image`, "(the Linux kernel, ARM64 Image)", 38400);
    s.mkdirs(`${out}/build/linux-${KVER}`, 0o755, "learner");
  }
  // target finalize: system files from the configuration, then the overlays
  await line(">>> Finalizing target directory");
  const hostname = str(c, "BR2_TARGET_GENERIC_HOSTNAME");
  s.writeNew(`${out}/target/etc/hostname`, hostname + "\n", 0o644, "learner");
  s.writeNew(`${out}/target/etc/issue`, str(c, "BR2_TARGET_GENERIC_ISSUE") + "\n\n", 0o644, "learner");
  s.writeNew(`${out}/target/etc/os-release`, `NAME=Buildroot\nVERSION=${BR_VERSION}\nID=buildroot\nVERSION_ID=${BR_VERSION}\nPRETTY_NAME="Buildroot ${BR_VERSION}"\n`, 0o644, "learner");
  s.writeNew(`${out}/target/etc/shadow`, `root:${str(c, "BR2_TARGET_GENERIC_ROOT_PASSWD") ? "$6$Qk3pZ...(hashed)" : ""}::::::::\n`, 0o600, "learner");
  for (const ov of str(c, "BR2_ROOTFS_OVERLAY").split(/\s+/).filter(Boolean)) {
    const dir = ov.startsWith("/") ? ov : ov.replace(/^\$\(BR2_EXTERNAL_EDA_PATH\)/, BR_EXT).startsWith("/") ? ov.replace(/^\$\(BR2_EXTERNAL_EDA_PATH\)/, BR_EXT) : `${BR_DIR}/${ov}`;
    const root = s.find(dir);
    if (!root || root.kind !== "dir") { io.err(`ERROR: overlay ${ov}: no such directory\nmake: *** [Makefile:767: target-finalize] Error 1\n`); return 2; }
    await line(`>>> Copying overlay ${ov}`);
    const copy = (n: FileNode, rel: string) => {
      for (const ch of n.children.values()) {
        const p = `${rel}/${ch.name}`;
        if (ch.kind === "dir") { s.mkdirs(`${out}/target${p}`, 0o755, "learner"); copy(ch, p); }
        else s.writeNew(`${out}/target${p}`, ch.content, ch.mode, "learner");
      }
    };
    copy(root, "");
  }
  // images
  const used = dirSize(s.find(`${out}/target`)!) / 1024;
  const limit = parseSize(str(c, "BR2_TARGET_ROOTFS_EXT2_SIZE"));
  await line(`>>> Generating root filesystems common tables`);
  await line(`>>> Generating filesystem image rootfs.ext2`);
  if (used > limit) {
    io.err(`mkfs.ext4: Could not allocate block in ext2 filesystem while populating file system\n*** Maybe you need to increase the filesystem size (BR2_TARGET_ROOTFS_EXT2_SIZE)\nmake: *** [fs/ext2/ext2.mk:66: ${out}/images/rootfs.ext2] Error 1\n`);
    return 2;
  }
  sized(s, `${out}/images/rootfs.ext2`, "(ext4 root filesystem image)", limit);
  s.writeNew(`${out}/images/rootfs.ext4`, "", 0o777, "learner").link = "rootfs.ext2";
  if (on(c, "BR2_TARGET_ROOTFS_SQUASHFS")) { await line(">>> Generating filesystem image rootfs.squashfs"); sized(s, `${out}/images/rootfs.squashfs`, "(squashfs image)", Math.max(1200, Math.round(used * 0.45))); }
  else s.find(`${out}/images`)?.children.delete("rootfs.squashfs");
  await line(">>> Executing post-image script board/qemu/post-image.sh");
  s.writeNew(`${out}/images/start-qemu.sh`, `#!/bin/sh\n# Made by board/qemu/post-image.sh: boots the images in this folder.\n# BR2-START-QEMU\nexec qemu-system-aarch64 -M virt -cpu cortex-a53 -nographic -smp 1 -kernel Image \\\n    -append "rootwait root=/dev/vda console=ttyAMA0" \\\n    -drive file=rootfs.ext4,if=none,format=raw,id=hd0 -device virtio-blk-device,drive=hd0 \\\n    -netdev user,id=eth0 -device virtio-net-device,netdev=eth0\n`, 0o755, "learner");
  st.image = c;
  sh.events.add("br-built");
  sh.events.add(`br-built-${hostname}`);
  io.out(`(Done. A real ${first ? "first build takes 30 to 60 minutes" : "rebuild like this takes a few minutes"}; the practice one is quicker. Your system is in output/images.)\n`);
  return 0;
}

export function dirSize(n: FileNode): number {
  let t = 0;
  for (const c of n.children.values()) t += c.kind === "dir" ? dirSize(c) : c.link ? 0 : c.size ?? c.content.length;
  return t;
}
const parseSize = (t: string) => { const m = /^(\d+)\s*([KMG])?$/i.exec(t.trim()); if (!m) return 61440; const n = Number(m[1]); const u = (m[2] ?? "K").toUpperCase(); return u === "G" ? n * 1024 * 1024 : u === "M" ? n * 1024 : n; };

/** make in the Buildroot folder, or null to let the normal make handle it. */
export async function brMake(args: string[], io: IO, sh: Shell): Promise<number | null> {
  if (!inBuildroot(sh, args)) return null;
  const s = sh.sys;
  const st = br(s);
  const vars = new Map<string, string>();
  const goals: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-C") { i++; continue; }
    if (/^\w+=/.test(a)) { const k = a.indexOf("="); vars.set(a.slice(0, k), a.slice(k + 1)); }
    else if (!a.startsWith("-")) goals.push(a);
  }
  if (vars.has("BR2_EXTERNAL")) {
    const p = s.resolve(vars.get("BR2_EXTERNAL")!.replace(/^~/, "/home/learner"));
    if (!s.find(`${p}/external.desc`)) { io.err(`Makefile:183: *** BR2_EXTERNAL='${vars.get("BR2_EXTERNAL")}' does not have an external.desc. Stop.\n`); return 2; }
    if (p !== BR_EXT) { io.err(`(The practice Buildroot only knows the external tree in ${BR_EXT}.)\n`); return 2; }
    st.external = true;
    s.mkdirs(`${BR_DIR}/output`, 0o755, "learner");
    s.writeNew(`${BR_DIR}/output/.br2-external.mk`, `BR2_EXTERNAL ?= ${BR_EXT}\nBR2_EXTERNAL_NAMES = EDA\nBR2_EXTERNAL_EDA_PATH = ${BR_EXT}\n`, 0o644, "learner");
  }
  const cfgPath = `${BR_DIR}/.config`;
  const writeCfg = (c: BrConfig) => s.writeNew(cfgPath, writeConfig(c), 0o644, "learner");
  if (!goals.length) return brBuild(sh, io);
  let status = 0;
  for (const g of goals) {
    if (g === "all") { status = await brBuild(sh, io); if (status) return status; continue; }
    if (g === "help") { io.out("Cleaning:\n  clean                  - delete all files created by build\n  distclean              - delete all non-source files (including .config)\n\nBuild:\n  all                    - make world\n  <pkg>-rebuild          - force recompile <pkg>\n  <pkg>-dirclean         - remove <pkg> build directory\n\nConfiguration:\n  menuconfig             - interactive curses-based configurator\n  savedefconfig          - Save current config to BR2_DEFCONFIG (minimal config)\n  olddefconfig           - Same as syncconfig but sets new symbols to their default value\n  <board>_defconfig      - start from a board's ready-made configuration\n  list-defconfigs        - list all defconfigs (pre-configured minimal systems)\n\nMiscellaneous:\n  source                 - download all sources needed for offline-build\n  graph-size             - generate a graph of the filesystem size\n"); continue; }
    if (g === "list-defconfigs") {
      io.out("Built-in configs:\n" + Object.keys(DEFCONFIGS).sort().map((k) => `  ${k.padEnd(38)} - Build for ${k.replace(/_defconfig$/, "")}`).join("\n") + "\n");
      if (st.external) io.out("\nExternal configs in \"Embedded Dev AI packages and configs\":\n" + [...(s.find(`${BR_EXT}/configs`)?.children.keys() ?? [])].map((k) => `  ${k.padEnd(38)} - Build for ${k.replace(/_defconfig$/, "")}`).join("\n") + "\n");
      continue;
    }
    if (/_defconfig$/.test(g)) {
      const builtin = DEFCONFIGS[g];
      const ext = st.external ? s.find(`${BR_EXT}/configs/${g}`)?.content : undefined;
      const text = ext ?? builtin;
      if (text === undefined) { io.err(`make[1]: *** No rule to make target '${g}'.  Stop.\nmake: *** [Makefile:83: _all] Error 2\n(See make list-defconfigs for the names.)\n`); return 2; }
      const c = normalize(parseConfig(text), st.external);
      c.set("BR2_DEFCONFIG", ext !== undefined ? `${BR_EXT}/configs/${g}` : `$(CONFIG_DIR)/configs/${g}`);
      writeCfg(c);
      io.out(`#\n# configuration written to ${cfgPath}\n#\n`);
      sh.events.add(`br-defconfig:${g}`);
      continue;
    }
    if (g === "menuconfig" || g === "nconfig" || g === "xconfig") {
      if (!s.find(cfgPath)) writeCfg(normalize(new Map(), st.external));
      io.out(`(${g} opens a full-screen menu. In this lab it is the Buildroot configuration panel next to the terminal: change options there, and they are saved to .config right away. When you're done, run make.)\n`);
      sh.events.add("br-menuconfig");
      continue;
    }
    if (g === "olddefconfig" || g === "syncconfig" || g === "oldconfig") {
      const n = s.find(cfgPath);
      if (!n) { io.err('Please configure Buildroot first (e.g. "make menuconfig")\n'); return 2; }
      const before = parseConfig(n.content);
      const c = normalize(before, st.external);
      const dropped = [...before].filter(([k, v]) => v === "y" && c.get(k) !== "y").map(([k]) => k);
      writeCfg(c);
      io.out(`#\n# configuration written to ${cfgPath}\n#\n`);
      if (dropped.length) io.out(`(Kconfig turned off ${dropped.join(", ")}: ${dropped.map((d) => { const o = OPT.get(d); return o?.depends ? `it depends on ${o.depends}` : o?.external ? "it lives in a BR2_EXTERNAL tree you didn't pass" : "a dependency is missing"; }).join("; ")}.)\n`);
      continue;
    }
    if (g === "savedefconfig") {
      const c = readConfig(s);
      if (!c) { io.err('Please configure Buildroot first (e.g. "make menuconfig")\n'); return 2; }
      const raw = parseConfig(s.find(cfgPath)!.content);
      const dest0 = vars.get("BR2_DEFCONFIG") ?? raw.get("BR2_DEFCONFIG") ?? `${BR_DIR}/defconfig`;
      const dest = s.resolve(dest0.replace("$(CONFIG_DIR)", BR_DIR).replace(/^~/, "/home/learner"));
      const base = parseConfig(DEFCONFIG_QEMU);
      const lines: string[] = [];
      for (const [k, v] of parseConfig(DEFCONFIG_QEMU)) if (v !== "n") lines.push(v === "y" ? `${k}=y` : `${k}="${v}"`);
      for (const o of BR_OPTIONS) {
        const v = c.get(o.sym) ?? o.def;
        if (v === o.def || base.has(o.sym)) continue;
        if (o.type === "string") lines.push(`${o.sym}="${v}"`);
        else if (v === "y") lines.push(`${o.sym}=y`);
        else lines.push(`# ${o.sym} is not set`);
      }
      const { parent } = s.parentOf(dest);
      if (!parent) { io.err(`savedefconfig: can't write ${dest}: No such file or directory\n`); return 2; }
      s.writeNew(dest, lines.join("\n") + "\n", 0o644, "learner");
      sh.events.add(`br-savedefconfig:${dest}`);
      continue;
    }
    if (g === "clean" || g === "distclean") {
      s.find(BR_DIR)?.children.delete("output");
      st.built.clear(); st.builtLibc = undefined; st.image = undefined;
      if (g === "distclean") { s.find(BR_DIR)?.children.delete(".config"); st.external = false; }
      else if (st.external) { s.mkdirs(`${BR_DIR}/output`, 0o755, "learner"); s.writeNew(`${BR_DIR}/output/.br2-external.mk`, `BR2_EXTERNAL ?= ${BR_EXT}\nBR2_EXTERNAL_EDA_PATH = ${BR_EXT}\n`, 0o644, "learner"); }
      sh.events.add(`br-${g}`);
      continue;
    }
    if (g === "linux-menuconfig" || g === "busybox-menuconfig") { io.out(`(${g} opens the ${g.split("-")[0]} configuration menu. The practice lab doesn't change kernel or BusyBox options; the lesson explains how you'd save them.)\n`); continue; }
    const pm = /^(.+)-(rebuild|reconfigure|dirclean|source)$/.exec(g);
    if (pm) {
      const c = readConfig(s);
      const p = c ? pkgList(c).find((x) => x.name === pm[1]) : undefined;
      if (!p) { io.err(`make: *** No rule to make target '${g}'.  Stop.\n(${pm[1]} isn't a selected package. Turn it on in menuconfig first.)\n`); return 2; }
      if (pm[2] === "dirclean") { s.find(`${BR_DIR}/output/build`)?.children.delete(`${p.name}-${p.ver}`); st.built.delete(p.name); continue; }
      st.built.delete(p.name);
      status = await brBuild(sh, io, p.name);
      if (status) return status;
      continue;
    }
    if (g === "graph-size") { io.out("(graph-size draws a pie chart of what takes space in output/target, in output/graphs/graph-size.pdf. Here: du -sh output/target/usr/bin/* shows the same idea.)\n"); continue; }
    io.err(`make[1]: *** No rule to make target '${g}'.  Stop.\nmake: *** [Makefile:83: _all] Error 2\n`);
    return 2;
  }
  return status;
}

// ------------------------------------------------------------------ booting the image

const stamp = (t: number) => `[${t.toFixed(6).padStart(12)}]`;

export async function bootImage(imagesDir: string, io: IO, sh: Shell): Promise<number> {
  const s = sh.sys;
  const st = br(s);
  if (!s.find(`${imagesDir}/Image`)) { io.err(`qemu-system-aarch64: could not load kernel '${imagesDir}/Image': No such file or directory\n(Build first: run make in ${BR_DIR}.)\n`); return 1; }
  if (!s.find(`${imagesDir}/rootfs.ext2`)) { io.err(`qemu-system-aarch64: -drive file=rootfs.ext4: Could not open 'rootfs.ext4': No such file or directory\n`); return 1; }
  const c = st.image ?? normalize(new Map(), st.external);
  const libc = libcOf(c);
  const hostname = str(c, "BR2_TARGET_GENERIC_HOSTNAME") || "buildroot";
  const lines: [number, string][] = [
    [0, "Booting Linux on physical CPU 0x0000000000 [0x410fd034]"],
    [0, `Linux version ${KVER} (learner@dev-pc) (aarch64-buildroot-linux-${libc}-gcc.br_real (Buildroot ${BR_VERSION}) ${GCC}, GNU ld (GNU Binutils) 2.44) #1 SMP PREEMPT`],
    [0, "Machine model: linux,dummy-virt"],
    [0, "Memory: 1987436K/2097152K available (13568K kernel code, 1092K rwdata, 4480K rodata, 2496K init, 662K bss)"],
    [0.000187, "Kernel command line: rootwait root=/dev/vda console=ttyAMA0"],
    [0.148021, "Serial: AMBA PL011 UART driver"],
    [0.152634, "9000000.pl011: ttyAMA0 at MMIO 0x9000000 (irq = 14, base_baud = 0) is a PL011 rev1"],
    [0.161980, "printk: console [ttyAMA0] enabled"],
    [0.428311, "virtio_blk virtio1: [vda] 122880 512-byte logical blocks (62.9 MB/60.0 MiB)"],
    [0.512007, "EXT4-fs (vda): mounted filesystem with ordered data mode. Quota mode: disabled."],
    [0.512455, "VFS: Mounted root (ext4 filesystem) readonly on device 254:0."],
    [0.519300, "Freeing unused kernel memory: 2496K"],
    [0.531889, "Run /sbin/init as init process"],
  ];
  io.out(`(Booting ${imagesDir.replace("/home/learner", "~")} in QEMU: an emulated ARM64 computer)\n`);
  for (const [t, l] of lines) { io.out(`${stamp(t)} ${l}\n`); if (!(await wait(35, io))) return 130; }
  const pkgs = new Set([...st.built.keys()]);
  if (on(c, "BR2_INIT_SYSTEMD") && pkgs.has("systemd")) {
    for (const l of [`\nWelcome to Buildroot ${BR_VERSION}!\n`, "[  OK  ] Created slice Slice /system/getty.", "[  OK  ] Started Journal Service.", "[  OK  ] Reached target Local File Systems.", "[  OK  ] Started Network Configuration.", ...(pkgs.has("dropbear") ? ["[  OK  ] Started Dropbear SSH Daemon."] : []), "[  OK  ] Reached target Multi-User System."]) { io.out(l + "\n"); await wait(30, io); }
  } else {
    for (const l of ["Saving 256 bits of non-creditable seed for next boot", "Starting syslogd: OK", "Starting klogd: OK", "Running sysctl: OK", "Starting network: udhcpc: started, v1.37.0", "udhcpc: broadcasting discover", "udhcpc: lease of 10.0.2.15 obtained from 10.0.2.2, lease time 86400", "OK", ...(pkgs.has("dropbear") ? ["Starting dropbear sshd: OK"] : [])]) { io.out(l + "\n"); await wait(30, io); }
  }
  // the guest: a fresh small machine whose files come from output/target
  const guest = new (sh.constructor as new (sys?: LinuxSystem) => Shell)();
  const g = guest.sys;
  g.hostname = hostname;
  g.user = "root";
  g.env.HOME = "/root"; g.env.USER = "root"; g.env.PATH = "/bin:/sbin:/usr/bin:/usr/sbin";
  g.find("/home")?.children.clear();
  g.find("/")?.children.delete("opt");
  g.mkdirs("/root", 0o700, "root");
  g.cwd = "/root";
  g.ps1 = "# ";
  g.qemu = true;
  g.dmesg.length = 0;
  for (const [t, l] of lines) g.dmesg.push(`${stamp(t)} ${l}`);
  const target = s.find(`${BR_DIR}/output/target`);
  const copy = (n: FileNode, rel: string) => {
    for (const ch of n.children.values()) {
      const p = `${rel}/${ch.name}`;
      if (ch.kind === "dir") { g.mkdirs(p, ch.mode, "root"); copy(ch, p); }
      else { const x = g.writeNew(p, ch.content, ch.mode, "root"); x.link = ch.link; x.size = ch.size; }
    }
  };
  for (const d of ["/usr/bin", "/usr/sbin"]) g.find(d)?.children.clear();
  if (target) copy(target, "");
  const bins = new Set<string>();
  for (const d of ["/usr/bin", "/usr/sbin"]) for (const k of g.find(d)?.children.keys() ?? []) bins.add(k);
  guest.allowed = new Set([...BUSYBOX_APPLETS, ...bins]);
  guest.commands = { ...guest.commands, htop, python3 };
  const issue = g.find("/etc/issue")?.content.trim() ?? "Welcome to Buildroot";
  const pw = str(c, "BR2_TARGET_GENERIC_ROOT_PASSWD");
  io.out(`\n${issue}\n${hostname} login: root\n${pw ? "Password: \n(The lab typed the root password you set in menuconfig.)\n" : ""}`);
  const motd = g.find("/etc/motd")?.content;
  if (motd) io.out(motd);
  io.out(`(You are now on the console of your own Linux, as root. Type poweroff to shut it down and come back to the PC.)\n`);
  guest.editor = sh.editor;
  sh.session = guest;
  sh.events.add("br-booted");
  return 0;
}

// ------------------------------------------------------------------ utils/config

/** utils/config: change .config from the command line, the scriptable twin of menuconfig. */
const utilsConfig: Cmd = (args, _i, io, sh) => {
  const s = sh.sys;
  const rest = args.slice(1);
  let file = `${BR_DIR}/.config`;
  const usage = "Usage: utils/config [--file .config] options commands...\ncommands:\n\t--enable|-e option   Enable option\n\t--disable|-d option  Disable option\n\t--set-str option string\n\t--set-val option value\n\t--state|-s option    Print state of option (n,y,m,undef)\n";
  if (!rest.length) { io.err(usage); return 1; }
  const sym = (x: string | undefined) => (!x ? "" : x.startsWith("BR2_") ? x : `BR2_${x}`);
  for (let i = 0; i < rest.length; i++) {
    const a = rest[i];
    if (a === "--file") { file = s.resolve(rest[++i] ?? ""); continue; }
    const n = s.find(file);
    if (!n) { io.err(`${file}: No such file or directory\n(Load a defconfig first, such as make qemu_aarch64_virt_defconfig.)\n`); return 1; }
    const k = sym(rest[i + 1]);
    if (!k) { io.err(usage); return 1; }
    if (a === "--enable" || a === "-e") { setOption(s, k, "y"); i++; }
    else if (a === "--disable" || a === "-d") { setOption(s, k, "n"); i++; }
    else if (a === "--set-str") { setOption(s, k, rest[i + 2] ?? ""); i += 2; }
    else if (a === "--set-val") { setOption(s, k, rest[i + 2] ?? ""); i += 2; }
    else if (a === "--state" || a === "-s") {
      const c = parseConfig(n.content);
      io.out((c.has(k) ? c.get(k) : "undef") + "\n");
      i++;
      continue;
    } else { io.err(usage); return 1; }
    sh.events.add(`br-set:${k}`);
    if (!OPT.has(k)) io.out(`(${k} isn't an option the practice Buildroot knows. Real Buildroot would write it to .config and make olddefconfig would drop it.)\n`);
  }
  return 0;
};

// ------------------------------------------------------------------ commands

const qemuSystem: Cmd = async (args, _i, io, sh) => {
  if (sh.sys.machine !== "pc") { io.err("qemu-system-aarch64: command not found\n"); return 127; }
  const k = args.indexOf("-kernel");
  if (k < 0) { io.err("qemu-system-aarch64: no -kernel given. Use the start-qemu.sh script Buildroot made in output/images.\n"); return 1; }
  const kernel = sh.sys.resolve(args[k + 1] ?? "");
  return bootImage(kernel.replace(/\/[^/]*$/, ""), io, sh);
};

const startQemu: Cmd = async (args, _i, io, sh) => bootImage(sh.sys.resolve(args[0]).replace(/\/[^/]*$/, ""), io, sh);

const htop: Cmd = (_a, _i, io, sh) => {
  const u = sh.sys.uptime();
  io.out(`    0[||                       1.3%]   Tasks: 12, 0 thr; 1 running\n  Mem[|||                24.2M/1.89G]   Load average: 0.00 0.01 0.00\n  Swp[                         0K/0K]   Uptime: 00:00:${String(Math.floor(u % 60)).padStart(2, "0")}\n\n    PID USER       PRI  NI  VIRT   RES   SHR S CPU% MEM%   TIME+  Command\n      1 root        20   0  2.6M  1.4M  1.2M S  0.0  0.1  0:00.21 init\n     81 root        20   0  2.6M  1.3M  1.1M S  0.0  0.1  0:00.00 /sbin/syslogd -n\n     84 root        20   0  2.6M  1.3M  1.1M S  0.0  0.1  0:00.00 /sbin/klogd -n\n    121 root        20   0  2.7M  1.5M  1.2M S  0.0  0.1  0:00.02 -sh\n    130 root        20   0  4.1M  2.6M  1.9M R  0.7  0.1  0:00.03 htop\nF1Help  F2Setup F3SearchF4FilterF5Tree  F6SortByF7Nice -F8Nice +F9Kill  F10Quit\n(htop is interactive. The lab shows one screen and quits, as if you pressed q.)\n`);
  return 0;
};

const python3: Cmd = (args, _i, io) => {
  if (args[0] === "--version" || args[0] === "-V") { io.out("Python 3.13.9\n"); return 0; }
  io.out("Python 3.13.9 (main, Dec 22 2026) [GCC 14.3.0] on linux\n(The lab's Python only answers --version. It's here so you can see what it costs in image size.)\n");
  return 0;
};

/** du: disk usage, with -s (one total) and -h (K, M, G). */
const du: Cmd = (args, _i, io, sh) => {
  const human = args.some((a) => /^-\w*h/.test(a));
  const summary = args.some((a) => /^-\w*s/.test(a));
  const paths = args.filter((a) => !a.startsWith("-"));
  let st = 0;
  for (const p of paths.length ? paths : ["."]) {
    const n = sh.sys.find(sh.sys.resolve(p));
    if (!n) { io.err(`du: cannot access '${p}': No such file or directory\n`); st = 1; continue; }
    const k = Math.max(4, Math.ceil((n.kind === "dir" ? dirSize(n) : n.link ? 0 : n.size ?? n.content.length) / 1024));
    if (!summary && n.kind === "dir") for (const c of n.children.values()) if (c.kind === "dir") { const ck = Math.max(4, Math.ceil(dirSize(c) / 1024)); io.out(`${human ? kib(ck) : ck}\t${p.replace(/\/$/, "")}/${c.name}\n`); }
    io.out(`${human ? kib(k) : k}\t${p}\n`);
  }
  return st;
};

export const BR_COMMANDS: Record<string, Cmd> = { "qemu-system-aarch64": qemuSystem, __br_start_qemu: startQemu, __br_config: utilsConfig, du };
