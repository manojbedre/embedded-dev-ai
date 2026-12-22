// Kernel modules and drivers on the simulated board: kbuild (make -C .../build M=... modules),
// insmod/rmmod/lsmod/modinfo/modprobe, dmesg output, module parameters under /sys/module,
// misc character devices under /dev, platform drivers matched against the device tree,
// and dtc/dtoverlay for the device tree itself.

import type { FileNode, LinuxSystem } from "./system";
import type { IO, Shell } from "./shell";
import { cformat, ioc, num, readModule, sizeOfType, Return, Runtime, stripComments, tokenize, Parser, type Expr, type Host, type ModSource, type Obj, type Val, type Var } from "./kcode";
import { compileDts, decodeDtb, encodeDtb, gpioFlagsFromProp, gpioFromProp, i2cDevices, liveTree, platformDevices, phandles, printLive, printOverlay, printSource, propFile, propStrings, type DtNode, type Overlay } from "./dt";

type Cmd = (args: string[], stdin: string, io: IO, sh: Shell) => Promise<number> | number;

export const KVER = "6.12.0-embedded";
export const KBUILD = `/lib/modules/${KVER}/build`;
const HEADERS = `/usr/src/linux-headers-${KVER}`;
const VERMAGIC = `${KVER} SMP preempt mod_unload aarch64`;

export const ERRNO: Record<string, [number, string]> = {
  EPERM: [1, "Operation not permitted"], ENOENT: [2, "No such file or directory"], EIO: [5, "Input/output error"], ENXIO: [6, "No such device or address"],
  ENOMEM: [12, "Cannot allocate memory"], EFAULT: [14, "Bad address"], EBUSY: [16, "Device or resource busy"], EEXIST: [17, "File exists"],
  EREMOTEIO: [121, "Remote I/O error"], ENOTTY: [25, "Inappropriate ioctl for device"], ENODEV: [19, "No such device"], EINVAL: [22, "Invalid argument"], ENOSPC: [28, "No space left on device"], ENOSYS: [38, "Function not implemented"],
  ETIMEDOUT: [110, "Connection timed out"], EAGAIN: [11, "Resource temporarily unavailable"], EACCES: [13, "Permission denied"],
  EINTR: [4, "Interrupted system call"], ERESTARTSYS: [512, "Interrupted system call"],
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
export function compileModule(path: string, name: string, src0: string, local?: (h: string) => string | null): { ok: true; ko: Ko } | { ok: false; stage: "cc" | "modpost"; msg: string } {
  // #include "x.h" from the module's own folder: its #defines are added at the end, so line numbers stay right.
  let extra = "";
  const src = src0.replace(/^([ \t]*#[ \t]*include[ \t]*"([^"]+)".*)$/gm, (line, _l, h: string) => { const t = local?.(h); if (t === null || t === undefined) return line; extra += "\n" + t; return "/* " + line.replace(/\*\//g, "") + " */"; }) + extra;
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
    const calls = [...bare.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)].map((m) => (m[1] === "module_platform_driver" ? "__platform_driver_register" : m[1] === "module_i2c_driver" ? "i2c_register_driver" : m[1]));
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
  driver?: { name: string; compatible: string[]; probe?: string; remove?: string; groups?: string; bus: "platform" | "i2c" };
  bound: Map<string, Bound>;
  misc: string[]; gpios: number[];
  /** module_param name -> global variable */
}

interface Bound { node: DtNode; gpios: number[]; misc: string[]; attrs: string[]; client?: Obj }

interface KState {
  mods: Map<string, Loaded>;
  overlays: Overlay[];
  tainted: boolean;
  tree: DtNode;
  claims: Map<number, string>;
  /** Requested interrupts, by IRQ number. */
  irqs: Map<number, IrqReg>;
  /** Wait queues that were woken since a reader last looked. */
  woken: Set<string>;
  /** GPIO lines with hardware debounce turned on (gpiod_set_debounce). */
  debounce: Set<number>;
  /** Kernel timers (timer_setup), by the timer variable's name. */
  timers: Map<string, KTimer>;
}

interface KTimer { mod: string; fn: string; h?: ReturnType<typeof setTimeout>; fired: number }

interface IrqReg {
  mod: string; dev?: string; name: string; flags: number; hard?: string; thread?: string; devm: boolean;
}

/** The button's GPIO line and the IRQ the GPIO controller gives it (gpiod_to_irq). */
const BUTTON_LINE = 27;
const BUTTON_IRQ = 45;
const irqForLine = (line: number) => (line === BUTTON_LINE ? BUTTON_IRQ : 200 + line);

/** Thrown by wait_event*(): the caller sleeps until the wait queue is woken. */
class Blocked extends Error {
  constructor(public wq: string, public interruptible: boolean) { super("blocked"); }
}

const STATE = new WeakMap<LinuxSystem, KState>();
function ks(sys: LinuxSystem): KState {
  let s = STATE.get(sys);
  if (!s) { s = { mods: new Map(), overlays: [], tainted: false, tree: liveTree([]), claims: new Map(), irqs: new Map(), woken: new Set(), debounce: new Set(), timers: new Map() }; STATE.set(sys, s); }
  return s;
}

const stamp = (sys: LinuxSystem) => `[${sys.uptime().toFixed(6).padStart(12)}]`;
const klog = (sys: LinuxSystem, text: string) => { for (const l of text.replace(/\n$/, "").split("\n")) sys.dmesg.push(`${stamp(sys)} ${l}`); };

/** Set up the board's kernel side: headers for kbuild, the device tree in /proc, starter driver sources. */
export function initKernel(sys: LinuxSystem) {
  const st = ks(sys);
  sys.buttonEdge = (pressed) => buttonEdge(sys, pressed);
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
  sys.mkdirs("/home/learner/drivers/eda_button", 0o755, "learner");
  sys.writeNew("/home/learner/drivers/eda_button/eda_button.c", EDA_BUTTON_C, 0o644, "learner");
  sys.writeNew("/home/learner/drivers/eda_button/eda-button-overlay.dts", EDA_BUTTON_DTS, 0o644, "learner");
  sys.writeNew("/home/learner/drivers/eda_button/Makefile", kbuildMakefile("eda_button"), 0o644, "learner");
  if (!sys.find("/dev/i2c-1")) { const n = sys.writeNew("/dev/i2c-1", "", 0o666, "root"); n.kind = "dev"; n.dev = "89, 1"; }
  sys.mkdirs("/home/learner/drivers/eda_tmp102", 0o755, "learner");
  sys.writeNew("/home/learner/drivers/eda_tmp102/eda_tmp102.c", EDA_TMP102_C, 0o644, "learner");
  sys.writeNew("/home/learner/drivers/eda_tmp102/eda-tmp102-overlay.dts", EDA_TMP102_DTS, 0o644, "learner");
  sys.writeNew("/home/learner/drivers/eda_tmp102/Makefile", kbuildMakefile("eda_tmp102"), 0o644, "learner");
  sys.mkdirs("/home/learner/drivers/eda_blink", 0o755, "learner");
  sys.writeNew("/home/learner/drivers/eda_blink/eda_blink.c", EDA_BLINK_C, 0o644, "learner");
  sys.writeNew("/home/learner/drivers/eda_blink/eda_blink_ioctl.h", EDA_BLINK_IOCTL_H, 0o644, "learner");
  sys.writeNew("/home/learner/drivers/eda_blink/eda-blink-overlay.dts", EDA_BLINK_DTS, 0o644, "learner");
  sys.writeNew("/home/learner/drivers/eda_blink/blinkctl.c", BLINKCTL_C, 0o644, "learner");
  sys.writeNew("/home/learner/drivers/eda_blink/Makefile", kbuildMakefile("eda_blink"), 0o644, "learner");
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
  sys.find("/sys/bus/i2c")?.children.delete("devices");
  sys.mkdirs("/sys/bus/i2c/devices/i2c-1", 0o755, "root");
  sys.writeNew("/sys/bus/i2c/devices/i2c-1/name", "embedded-lab I2C adapter\n", 0o444, "root");
  for (const d of i2cDevices(st.tree)) {
    sys.mkdirs(`/sys/bus/i2c/devices/${d.dev}`, 0o755, "root");
    sys.writeNew(`/sys/bus/i2c/devices/${d.dev}/name`, (propStrings(d.node, "compatible")[0] ?? "").replace(/^[^,]*,/, "") + "\n", 0o444, "root");
  }
  rebind(sys);
}

// ------------------------------------------------------------------ running module code

interface Ctx { dev?: { name: string; node: DtNode; drv: string }; text?: string; out?: string; comm: string; claimed?: number[]; misc?: string[]; /** Running in a hard interrupt handler: sleeping is a bug. */ atomic?: boolean;
  /** Inside an ioctl(): the int the user's pointer points at. */ ioctl?: boolean; uval?: number;
  /** sysfs files probe() created with device_create_file(). */ attrs?: string[] }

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
  const sleepingInAtomic = (f: string) => {
    log(`BUG: sleeping function called from invalid context at kernel/time/sleep_timeout.c:298\nin_atomic(): 1, irqs_disabled(): 128, non_block: 0, pid: 0, name: swapper/1\npreempt_count: 10001, expected: 0\nCPU: 1 PID: 0 Comm: swapper/1 Tainted: G           O       ${KVER} #1\nCall trace:\n dump_backtrace+0x9c/0x100\n __might_resched+0x150/0x1b8\n ${f}+0x30/0x68\n ${ctx.comm}+0x2c/0x60 [${m.ko.name}]\n __handle_irq_event_percpu+0x5c/0x1d0\n handle_irq_event+0x4c/0xa8`);
  };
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
      if (n in IRQ_CONST) return IRQ_CONST[n];
      if (/^dev_attr_\w+$/.test(n) && m.src.attrs.has(n.slice(9))) return { obj: "attr", name: n.slice(9) };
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
        case "_IO": case "_IOW": case "_IOR": case "_IOWR": {
          const dir = f === "_IO" ? 0 : f === "_IOW" ? 1 : f === "_IOR" ? 2 : 3;
          const t = raw[2] ? (raw[2].e === "id" ? raw[2].n : raw[2].e === "un" && raw[2].op === "*" ? "void *" : "int") : "int";
          return ioc(dir, num(a[0]), num(a[1]), f === "_IO" ? 0 : sizeOfType(t));
        }
        case "get_user": { if (raw[0]?.e === "id") { const v = rt.lookup(raw[0].n) ?? rt.globals.get(raw[0].n); if (v) v.v = ctx.uval ?? 0; } return 0; }
        case "put_user": ctx.uval = num(a[0]); return 0;
        case "sysfs_emit": case "sysfs_emit_at": {
          const v = varOf(rt, a[0]);
          const fi = f === "sysfs_emit" ? 1 : 2;
          const text = cformat(String(a[fi] ?? ""), a.slice(fi + 1));
          if (v) v.v = (f === "sysfs_emit_at" ? String(v.v ?? "") : "") + text;
          return text.length;
        }
        case "device_create_file": {
          const at = a[1] as Obj | null;
          if (!at || typeof at !== "object" || at.obj !== "attr") return -22;
          const d = a[0] as Obj | null;
          const dev = d && typeof d === "object" ? String(d.name ?? ctx.dev?.name ?? "") : ctx.dev?.name ?? "";
          (ctx.attrs ??= []).push(String(at.name));
          const b = m.bound.get(dev); if (b && !b.attrs.includes(String(at.name))) b.attrs.push(String(at.name));
          ensureAttrs(sys);
          return 0;
        }
        case "device_remove_file": {
          const at = a[1] as Obj | null; const d = a[0] as Obj | null;
          const dev = d && typeof d === "object" ? String(d.name ?? "") : "";
          if (at && typeof at === "object") { const b = m.bound.get(dev); if (b) b.attrs = b.attrs.filter((x) => x !== at.name); ctx.attrs = ctx.attrs?.filter((x) => x !== at.name); sys.find(`/sys/bus/platform/devices/${dev}`)?.children.delete(String(at.name)); }
          return 0;
        }
        case "i2c_add_driver": case "i2c_register_driver": { const ref = a[0] && typeof a[0] === "object" && "ref" in a[0] ? a[0].ref : ""; registerDriver(sys, m, ref); return 0; }
        case "i2c_del_driver": unregisterDriver(sys, m); return 0;
        case "to_i2c_client": { const d = a[0] as Obj | null; return d && typeof d === "object" ? ((d.client as Obj) ?? null) : null; }
        case "i2c_set_clientdata": { const c = a[0] as Obj | null; if (c && typeof c === "object") c.drvdata = a[1]; return 0; }
        case "i2c_get_clientdata": { const c = a[0] as Obj | null; return c && typeof c === "object" ? ((c.drvdata as Val) ?? null) : null; }
        case "sign_extend32": { const v = num(a[0]) >>> 0, b = num(a[1]); const sh = 31 - b; return (v << sh) >> sh; }
        case "i2c_smbus_read_byte_data": case "i2c_smbus_read_word_data": case "i2c_smbus_read_word_swapped":
        case "i2c_smbus_write_byte_data": case "i2c_smbus_write_word_data": case "i2c_smbus_write_word_swapped": {
          if (ctx.atomic) sleepingInAtomic(f);
          const c = a[0] as Obj | null;
          if (!c || typeof c !== "object" || c.obj !== "i2c") return -22;
          const reg = num(a[1]) & 0xff;
          if (f.includes("read")) {
            const w = sys.i2cRead(Number(c.bus), Number(c.addr), reg);
            if (w === null) return -6;
            // The chip sends its most significant byte first. SMBus "word" reads put the FIRST byte in the LOW half.
            return f === "i2c_smbus_read_word_swapped" ? w : f === "i2c_smbus_read_byte_data" ? w >> 8 : ((w >> 8) | ((w & 0xff) << 8));
          }
          const v = num(a[2]) & 0xffff;
          const w = f === "i2c_smbus_write_word_swapped" ? v : f === "i2c_smbus_write_byte_data" ? (v & 0xff) << 8 : ((v >> 8) | ((v & 0xff) << 8));
          return sys.i2cWrite(Number(c.bus), Number(c.addr), reg, w) ? 0 : -6;
        }
        case "timer_setup": {
          const t = a[0] && typeof a[0] === "object" && "ref" in a[0] ? a[0].ref : "";
          const fn = raw[1]?.e === "id" ? raw[1].n : "";
          const old = st.timers.get(t); if (old?.h) clearTimeout(old.h);
          st.timers.set(t, { mod: m.ko.name, fn, fired: 0 });
          return 0;
        }
        case "mod_timer": {
          const t = a[0] && typeof a[0] === "object" && "ref" in a[0] ? a[0].ref : "";
          const tm = st.timers.get(t);
          if (!tm) { log(`------------[ cut here ]------------\nODEBUG: activate not available (active state 0) object: timer_list hint: 0x0\nWARNING: mod_timer() on ${t} before timer_setup(). Call timer_setup() first, in probe().`); return 0; }
          const pending = tm.h ? 1 : 0;
          if (tm.h) clearTimeout(tm.h);
          const now = Math.floor(sys.uptime() * 250);
          const ms = Math.max(1, num(a[1]) - now) * 4;
          tm.h = setTimeout(() => fireTimer(sys, t), ms);
          (tm.h as { unref?: () => void }).unref?.();
          return pending;
        }
        case "timer_delete_sync": case "timer_delete": case "del_timer_sync": case "del_timer": case "timer_shutdown_sync": {
          const t = a[0] && typeof a[0] === "object" && "ref" in a[0] ? a[0].ref : "";
          const tm = st.timers.get(t);
          if (!tm?.h) return 0;
          clearTimeout(tm.h); tm.h = undefined;
          return 1;
        }
        case "timer_pending": { const t = a[0] && typeof a[0] === "object" && "ref" in a[0] ? a[0].ref : ""; return st.timers.get(t)?.h ? 1 : 0; }
        case "copy_from_user": {
          if (ctx.ioctl) { const v = varOf(rt, a[0]); if (v) v.v = ctx.uval ?? 0; return 0; }
          const v = varOf(rt, a[0]);
          const text = ctx.text ?? "";
          const n = num(a[2]);
          if (v) v.v = v.arr !== undefined ? text.slice(0, n) : text.charCodeAt(0) || 0;
          return 0;
        }
        case "copy_to_user":
          if (ctx.ioctl) { const v = varOf(rt, a[1]); ctx.uval = num(v ? v.v : a[1]); return 0; }
          ctx.out = (ctx.out ?? "") + str(rt, a[1]).slice(0, num(a[2])); return 0;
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
        case "dev_err_probe": { const d = a[0] as Obj | null; log(`${String(d?.drv ?? m.ko.name)} ${String(d?.name ?? "")}: error ${Object.entries(ERRNO).find(([, [k]]) => k === -num(a[1]))?.[0].replace(/^/, "-") ?? num(a[1])}: ${cformat(String(a[2] ?? ""), a.slice(3))}`); return num(a[1]); }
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
          const activeLow = (gpioFlagsFromProp(node, con || "gpios") & 1) === 1;
          if (flag === "GPIOD_OUT_HIGH") setLed(line, activeLow ? 0 : 1); else if (flag.startsWith("GPIOD_OUT")) setLed(line, activeLow ? 1 : 0); else sys.gpio.set(line, { direction: "in", value: 0 });
          return { obj: "gpio", line, activeLow: activeLow ? 1 : 0 };
        }
        case "gpiod_set_value": case "gpiod_set_value_cansleep": case "gpiod_direction_output": {
          const g = a[0] as Obj | null;
          if (g && typeof g === "object" && g.obj === "gpio") setLed(Number(g.line), num(a[1]) ? (g.activeLow ? 0 : 1) : (g.activeLow ? 1 : 0));
          return 0;
        }
        case "gpiod_get_value": case "gpiod_get_value_cansleep": { const g = a[0] as Obj | null; return g && typeof g === "object" && g.obj === "gpio" ? sys.gpioValue(Number(g.line)) ^ (g.activeLow ? 1 : 0) : -22; }
        case "gpiod_get_raw_value": { const g = a[0] as Obj | null; return g && typeof g === "object" && g.obj === "gpio" ? sys.gpioValue(Number(g.line)) : -22; }
        case "gpiod_to_irq": { const g = a[0] as Obj | null; return g && typeof g === "object" && g.obj === "gpio" ? irqForLine(Number(g.line)) : -22; }
        case "gpio_to_irq": return irqForLine(num(a[0]));
        case "gpiod_set_debounce": { const g = a[0] as Obj | null; if (g && typeof g === "object" && g.obj === "gpio") { if (num(a[1]) > 0) st.debounce.add(Number(g.line)); else st.debounce.delete(Number(g.line)); } return 0; }
        case "request_irq": case "devm_request_irq": case "request_threaded_irq": case "devm_request_threaded_irq": {
          const devm = f.startsWith("devm_");
          const o = devm ? 1 : 0;
          const threaded = f.includes("threaded");
          const irq = num(a[o]);
          const fnName = (e: Expr | undefined) => (e && e.e === "id" && e.n !== "NULL" && rt.src.fns.has(e.n) ? e.n : undefined);
          const hard = fnName(raw[o + 1]);
          const thread = threaded ? fnName(raw[o + 2]) : undefined;
          const flags = num(a[o + (threaded ? 3 : 2)]);
          const name = str(rt, a[o + (threaded ? 4 : 3)]) || m.ko.name;
          if (!hard && !thread) return -22;
          if (threaded && !hard && !(flags & IRQ_CONST.IRQF_ONESHOT)) {
            log(`genirq: Threaded irq requested with handler=NULL and !ONESHOT for ${name} (irq ${irq})`);
            return -22;
          }
          const cur = st.irqs.get(irq);
          if (cur && !(cur.flags & flags & IRQ_CONST.IRQF_SHARED)) {
            log(`genirq: Flags mismatch irq ${irq}. ${hex8(flags)} (${name}) vs. ${hex8(cur.flags)} (${cur.name})`);
            return -16;
          }
          if (irq !== BUTTON_IRQ) { log(`${name}: irq ${irq} has no hardware behind it in this simulator`); }
          st.irqs.set(irq, { mod: m.ko.name, dev: ctx.dev?.name, name, flags, hard, thread, devm });
          if (irq === BUTTON_IRQ) sys.irqName = name;
          if (thread) sys.procs.push({ pid: 160 + st.irqs.size, user: "root", cmd: `[irq/${irq}-${name}]`, cpu: 0, mem: 0, ppid: 2, policy: "FF", rtprio: 50, state: "S", vctx: 0, nvctx: 0 } as never);
          return 0;
        }
        case "free_irq": case "devm_free_irq": {
          const irq = num(a[f === "devm_free_irq" ? 1 : 0]);
          const cur = st.irqs.get(irq);
          if (!cur) { log(`------------[ cut here ]------------\nTrying to free already-free IRQ ${irq}\nWARNING: CPU: 1 PID: 1342 at kernel/irq/manage.c:1893 free_irq+0x2a0/0x388`); return 0; }
          freeIrq(sys, irq);
          return 0;
        }
        case "disable_irq": case "disable_irq_nosync": case "enable_irq": return 0;
        case "wake_up": case "wake_up_interruptible": case "wake_up_all": case "wake_up_interruptible_all": {
          st.woken.add(wqName(raw[0]));
          return 0;
        }
        case "init_waitqueue_head": return 0;
        case "wait_event": case "wait_event_interruptible": case "wait_event_timeout": case "wait_event_interruptible_timeout": case "wait_event_killable": {
          if (ctx.atomic) sleepingInAtomic(f);
          if (num(a[1])) return f.includes("timeout") ? Math.max(1, num(a[2])) : 0;
          throw new Blocked(wqName(raw[0]), f !== "wait_event");
        }
        case "msecs_to_jiffies": return Math.ceil(num(a[0]) / 4);
        case "jiffies_to_msecs": return num(a[0]) * 4;
        case "time_after": return num(a[0]) > num(a[1]) ? 1 : 0;
        case "time_before": return num(a[0]) < num(a[1]) ? 1 : 0;
        case "time_after_eq": return num(a[0]) >= num(a[1]) ? 1 : 0;
        case "time_before_eq": return num(a[0]) <= num(a[1]) ? 1 : 0;
        case "in_interrupt": case "in_irq": case "in_hardirq": return ctx.atomic ? 1 : 0;
        case "msleep": case "ssleep": case "usleep_range": case "mutex_lock": case "mutex_lock_interruptible": {
          if (ctx.atomic) sleepingInAtomic(f);
          return 0;
        }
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
        case "kfree": case "vfree": case "mdelay": case "udelay": case "platform_set_drvdata": case "dev_set_drvdata": case "mutex_init": case "mutex_unlock": case "spin_lock": case "spin_unlock": case "spin_lock_init": return 0;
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

const IRQ_CONST: Record<string, number> = {
  IRQF_TRIGGER_NONE: 0, IRQF_TRIGGER_RISING: 1, IRQF_TRIGGER_FALLING: 2, IRQF_TRIGGER_HIGH: 4, IRQF_TRIGGER_LOW: 8,
  IRQF_SHARED: 0x80, IRQF_ONESHOT: 0x2000, IRQ_NONE: 0, IRQ_HANDLED: 1, IRQ_WAKE_THREAD: 2,
};
const hex8 = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
/** The wait queue named in wake_up(&btn_wq) or wait_event(btn_wq, ...). */
const wqName = (e: Expr | undefined): string => {
  if (!e) return "?";
  if (e.e === "id") return e.n;
  if (e.e === "un") return wqName(e.x);
  if (e.e === "mem") return e.m;
  return "?";
};

function freeIrq(sys: LinuxSystem, irq: number) {
  const st = ks(sys);
  const cur = st.irqs.get(irq);
  st.irqs.delete(irq);
  if (irq === BUTTON_IRQ) sys.irqName = "gpio-button";
  if (cur?.thread) sys.procs = sys.procs.filter((p) => p.cmd !== `[irq/${irq}-${cur.name}]`);
}

/** The button changed: the GPIO controller turns each edge (bounces included) into an interrupt. */
function buttonEdge(sys: LinuxSystem, pressed: boolean): boolean {
  const st = ks(sys);
  const reg = st.irqs.get(BUTTON_IRQ);
  if (!reg) return false;
  const m = st.mods.get(reg.mod);
  if (!m) return false;
  // Pressed pulls the line low (it has a pull-up). A real contact bounces a few times on the way down.
  const levels = pressed ? (st.debounce.has(BUTTON_LINE) ? [true] : [true, false, true]) : [false];
  const trig = reg.flags & 0xf || IRQ_CONST.IRQF_TRIGGER_FALLING;
  for (const down of levels) {
    sys.buttonPressed = down;
    const falling = down;
    if (!((falling && trig & IRQ_CONST.IRQF_TRIGGER_FALLING) || (!falling && trig & IRQ_CONST.IRQF_TRIGGER_RISING) || (trig & (IRQ_CONST.IRQF_TRIGGER_LOW | IRQ_CONST.IRQF_TRIGGER_HIGH)))) continue;
    sys.irqCount++;
    try {
      let ret = 2;
      if (reg.hard) ret = call(sys, m, reg.hard, [BUTTON_IRQ, null], { comm: reg.hard, atomic: true, dev: undefined }).ret;
      if (reg.thread && ret === 2) call(sys, m, reg.thread, [BUTTON_IRQ, null], { comm: `irq/${BUTTON_IRQ}-${reg.name}` });
    } catch (e) {
      if (e instanceof Oops) klog(sys, `Internal error: Oops: ${e.message} [#1] PREEMPT SMP\nCPU: 1 PID: 0 Comm: swapper/1 Tainted: G           O       ${KVER} #1\nKernel panic - not syncing: Oops: Fatal exception in interrupt`);
    }
  }
  return true;
}

/** A kernel timer expired: run its function in softirq context (it may not sleep). */
function fireTimer(sys: LinuxSystem, name: string) {
  const st = ks(sys);
  const tm = st.timers.get(name);
  if (!tm) return;
  tm.h = undefined;
  const m = st.mods.get(tm.mod);
  if (!m) return;
  tm.fired++;
  try {
    const r = call(sys, m, tm.fn, [{ ref: name }], { comm: "swapper/1", atomic: true });
    if (r.error) klog(sys, `${m.ko.name}: ${tm.fn}: ${r.error}`);
  } catch (e) {
    if (e instanceof Oops) return;
    if (e instanceof Blocked) klog(sys, `BUG: scheduling while atomic: swapper/1/0/0x00000101\n(${tm.fn}() runs from a timer, in softirq context, and tried to sleep in wait_event().)`);
  }
  sys.onChange?.();
}

/** Make the sysfs files of every bound device: /sys/bus/platform/devices/DEV/ATTR runs its show() and store(). */
function ensureAttrs(sys: LinuxSystem) {
  for (const m of ks(sys).mods.values()) {
    for (const [dev, b] of m.bound) {
      for (const a of b.attrs) {
        const def = m.src.attrs.get(a);
        if (!def) continue;
        const base = `/sys/bus/${m.driver?.bus ?? "platform"}/devices/${dev}`;
        const path = `${base}/${a}`;
        if (sys.find(path)?.read) continue;
        sys.mkdirs(base, 0o755, "root");
        const n = sys.writeNew(path, "", def.mode, "root");
        const dobj = b.client ? (b.client.dev as Obj) : devObj(m, dev, b.node);
        n.read = () => {
          if (!def.show) return `cat: ${path}: Input/output error\n`;
          m.globals.set("__sysbuf", { v: "", arr: 4096, char: true });
          const r = call(sys, m, def.show, [dobj, { obj: "attrd", name: a }, { ref: "__sysbuf" }], { comm: "cat", dev: { name: dev, node: b.node, drv: m.driver?.name ?? m.ko.name } });
          if (r.error) return `cat: ${path}: ${r.error}\n`;
          if (r.ret < 0) return `cat: ${path}: ${strerror(r.ret)}\n`;
          return String(m.globals.get("__sysbuf")?.v ?? "").slice(0, r.ret);
        };
        n.write = (text) => {
          if (!def.store) return "write error: Permission denied";
          const r = call(sys, m, def.store, [dobj, { obj: "attrd", name: a }, text, text.length], { comm: "bash", dev: { name: dev, node: b.node, drv: m.driver?.name ?? m.ko.name } });
          sys.onChange?.();
          if (r.error) return `write error: ${r.error}`;
          if (r.ret < 0) return `write error: ${strerror(r.ret)}`;
          if (r.ret === 0) return `write error: ${def.store}() returned 0, so echo would try again forever. Return count.`;
          return null;
        };
      }
    }
  }
}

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
    if (e instanceof Oops || e instanceof Blocked) throw e;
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
  const ioctlFn = fops.get("unlocked_ioctl");
  n.ioctl = (cmd, val) => {
    if (!ioctlFn) return { ret: -25, val, err: strerror(-25) };
    const ctx: Ctx = { comm: "ioctl", ioctl: true, uval: val };
    const r = call(sys, m, ioctlFn, [{ obj: "file" }, cmd, { obj: "user" }], ctx);
    sys.onChange?.();
    if (r.error) return { ret: -22, val, err: r.error };
    return { ret: r.ret, val: ctx.uval ?? val, err: r.ret < 0 ? strerror(r.ret) : undefined };
  };
  if (readFn && /\bwait_event/.test(fnText(m.ko.src, readFn))) {
    // A read() that sleeps: cat waits in the kernel until the driver wakes it, and prints each result.
    n.readAsync = async (out, cancelled) => {
      const st = ks(sys);
      let fast = 0;
      for (;;) {
        const ctx: Ctx = { comm: "cat", out: "" };
        m.globals.set("__ppos", { v: 0 });
        let r: { ret: number; error?: string };
        try {
          r = call(sys, m, readFn, [{ obj: "file" }, { obj: "user" }, 4096, { ref: "__ppos" }], ctx);
        } catch (e) {
          if (!(e instanceof Blocked)) throw e;
          // Asleep on the wait queue (process state S) until wake_up(), or until Ctrl+C sends SIGINT.
          fast = 0;
          st.woken.delete(e.wq);
          while (!st.woken.has(e.wq)) {
            if (cancelled()) return e.interruptible ? null : `\n(cat can't be stopped: the driver sleeps with wait_event(), which ignores signals. Use wait_event_interruptible() and return -ERESTARTSYS. On a real board this process is now stuck in state D.)\n`;
            await new Promise((res) => setTimeout(res, 30));
          }
          st.woken.delete(e.wq);
          continue;
        }
        if (r.error) return `cat: /dev/${name}: ${r.error}\n`;
        if (r.ret < 0) return r.ret === -512 || r.ret === -4 ? null : `cat: /dev/${name}: ${strerror(r.ret)}\n`;
        if (r.ret === 0) return null;
        out(ctx.out ?? "");
        if (++fast > 20) return `\n(cat never stops: ${readFn}() didn't wait, it returned data on every call. Check the condition you pass to wait_event_interruptible() and that you reset it after reporting an event.)\n`;
        if (cancelled()) return null;
        await new Promise((res) => setTimeout(res, 0));
      }
    };
  }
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
    groups: s.fields.get("driver.dev_groups"),
    bus: s.type === "i2c_driver" ? "i2c" : "platform",
  };
  sys.mkdirs(`/sys/bus/${m.driver.bus}/drivers/${m.driver.name}`, 0o755, "root");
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
  sys.find(`/sys/bus/${m.driver.bus}/drivers`)?.children.delete(m.driver.name);
  m.driver = undefined;
}

function unbind(sys: LinuxSystem, m: Loaded, dev: string, b: Bound) {
  call(sys, m, m.driver?.remove, [b.client ?? { obj: "pdev", name: dev, dev: devObj(m, dev, b.node) }], { comm: "rmmod", dev: { name: dev, node: b.node, drv: m.driver!.name } });
  // devm_request_irq: the IRQ is freed with the device.
  for (const [irq, r] of [...ks(sys).irqs]) if (r.mod === m.ko.name && r.devm && r.dev === dev) freeIrq(sys, irq);
  for (const a of b.attrs) sys.find(`/sys/bus/${m.driver!.bus}/devices/${dev}`)?.children.delete(a);
  release(sys, m, b.gpios, b.misc);
  m.bound.delete(dev);
  sys.find(`/sys/bus/${m.driver!.bus}/drivers/${m.driver!.name}`)?.children.delete(dev);
}

const devObj = (m: Loaded, dev: string, node: DtNode): Obj => ({ obj: "dev", name: dev, drv: m.driver?.name ?? m.ko.name, node, of_node: { obj: "node", node } as unknown as Val });

/** Match every loaded platform driver against the live device tree: probe new matches, remove vanished ones. */
function rebind(sys: LinuxSystem) {
  const st = ks(sys);
  const pdevs = platformDevices(st.tree);
  const idevs = i2cDevices(st.tree);
  for (const m of st.mods.values()) {
    if (!m.driver) continue;
    const devs: { node: DtNode; dev: string; addr?: number; bus?: number }[] = m.driver.bus === "i2c" ? idevs : pdevs;
    for (const [dev, b] of [...m.bound]) if (!devs.some((d) => d.dev === dev)) unbind(sys, m, dev, b);
    for (const d of devs) {
      if (m.bound.has(d.dev)) continue;
      if (!propStrings(d.node, "compatible").some((c) => m.driver!.compatible.includes(c))) continue;
      if ([...st.mods.values()].some((o) => o.bound.has(d.dev))) continue;
      const ctx: Ctx = { comm: "insmod", dev: { name: d.dev, node: d.node, drv: m.driver.name }, claimed: [], misc: [], attrs: [] };
      const pdev: Obj = { obj: "pdev", name: d.dev, dev: devObj(m, d.dev, d.node) };
      let client: Obj | undefined;
      if (m.driver.bus === "i2c") {
        client = { obj: "i2c", name: d.dev, addr: d.addr ?? 0, bus: d.bus ?? 1, adapter: { obj: "adapter", nr: d.bus ?? 1 } };
        client.dev = { ...devObj(m, d.dev, d.node), client };
      }
      const r = call(sys, m, m.driver.probe, [client ?? pdev], ctx);
      if (r.ret < 0 || r.error) {
        klog(sys, `${m.driver.name} ${d.dev}: probe with driver ${m.driver.name} failed with error ${r.ret || -22}`);
        for (const [irq, x] of [...ks(sys).irqs]) if (x.mod === m.ko.name && x.devm && x.dev === d.dev) freeIrq(sys, irq);
        release(sys, m, ctx.claimed!, ctx.misc!);
        continue;
      }
      // .dev_groups: the driver core makes these sysfs files after probe() succeeds, and removes them on unbind.
      const groups = m.driver.groups ? m.src.groups.get(m.driver.groups) ?? [] : [];
      m.bound.set(d.dev, { node: d.node, gpios: ctx.claimed!, misc: ctx.misc!, attrs: [...new Set([...ctx.attrs!, ...groups])], client });
      sys.writeNew(`/sys/bus/${m.driver.bus}/drivers/${m.driver.name}/${d.dev}`, "", 0o777, "root").link = m.driver.bus === "i2c" ? `../../../../devices/platform/soc/fe804000.i2c/i2c-1/${d.dev}` : `../../../../devices/platform/${d.dev}`;
    }
  }
  ensureAttrs(sys);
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
  const pdrv = /module_(?:platform|i2c)_driver\s*\(\s*(\w+)\s*\)/.exec(bare)?.[1];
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
  if (!m.exit && !/module_platform_driver|module_i2c_driver|module_misc_device/.test(bare)) { io.err(`rmmod: ERROR: ../libkmod/libkmod-module.c:799 kmod_module_remove_module() could not remove '${name}': Device or resource busy\nrmmod: ERROR: could not remove module ${name}: Device or resource busy\n(Hint: the module has no module_exit() function, so the kernel can't unload it. Reboot, and add an exit function.)\n`); return 1; }
  if (m.exit) call(s, m, m.exit, [], { comm: "rmmod" });
  unregisterDriver(s, m);
  for (const [irq, r] of [...st.irqs]) {
    if (r.mod !== name) continue;
    klog(s, `------------[ cut here ]------------\nWARNING: ${name} was unloaded with IRQ ${irq} still requested. Its handler is gone, so the next interrupt would crash the kernel. Call free_irq(${irq}, ...) in the exit function, or use devm_request_irq().`);
    freeIrq(s, irq);
  }
  for (const [t, tm] of [...st.timers]) {
    if (tm.mod !== name) continue;
    if (tm.h) {
      clearTimeout(tm.h);
      klog(s, `------------[ cut here ]------------\nWARNING: ${name} was unloaded with timer ${t} still pending. When it expires the kernel jumps into ${tm.fn}(), which is gone: a crash. Call timer_delete_sync(&${t}) in remove() or the exit function.`);
    }
    st.timers.delete(t);
  }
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
    const r = compileModule(`${mdir}/${n}.c`, n, c.content, (h) => { const f = s.find(`${mdir}/${h}`); return f && f.kind === "file" ? f.content : null; });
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

// ------------------------------------------------------------------ i2c-tools (the board's /dev/i2c-1)

const i2cBusArg = (a: string | undefined, io: IO, sh: Shell): number | null => {
  const bus = Number(a);
  if (a === undefined || !/^\d+$/.test(a)) { io.err("Error: No i2c-bus specified!\n"); return null; }
  if (bus !== 1 || !sh.sys.find("/dev/i2c-1")) { io.err(`Error: Could not open file \`/dev/i2c-${bus}' or \`/dev/i2c/${bus}': No such file or directory\n`); return null; }
  return bus;
};
const boundAddr = (sys: LinuxSystem, addr: number) => [...ks(sys).mods.values()].some((m) => [...m.bound.values()].some((b) => b.client && Number(b.client.addr) === addr));
const parseByte = (t: string | undefined) => (t === undefined ? NaN : /^0x[0-9a-f]+$/i.test(t) ? parseInt(t, 16) : /^\d+$/.test(t) ? Number(t) : NaN);

const i2cdetect: Cmd = (args, _i, io, sh) => {
  if (args.includes("-l")) { io.out("i2c-1\ti2c       \tembedded-lab I2C adapter        \tI2C adapter\n"); return 0; }
  const rest = args.filter((x) => !x.startsWith("-"));
  const bus = i2cBusArg(rest[0], io, sh);
  if (bus === null) return 1;
  if (!args.includes("-y")) { io.out(`WARNING! This program can confuse your I2C bus, cause data loss and worse!\nI will probe file /dev/i2c-${bus}.\nI will probe address range 0x08-0x77.\nContinue? [Y/n] \n(The practice terminal can't answer questions. Add -y to skip this one: i2cdetect -y ${bus})\n`); return 1; }
  const lines = ["     0  1  2  3  4  5  6  7  8  9  a  b  c  d  e  f"];
  for (let row = 0; row < 0x80; row += 16) {
    const cells: string[] = [];
    for (let a = row; a < row + 16; a++) cells.push(a < 0x08 || a > 0x77 ? "  " : boundAddr(sh.sys, a) ? "UU" : sh.sys.i2cRead(bus, a, 0) !== null ? a.toString(16).padStart(2, "0") : "--");
    lines.push(`${row.toString(16).padStart(2, "0")}: ${cells.join(" ")}`.trimEnd());
  }
  io.out(lines.join("\n") + "\n");
  return 0;
};

const i2cget: Cmd = (args, _i, io, sh) => {
  const force = args.includes("-f");
  const rest = args.filter((x) => !x.startsWith("-"));
  if (rest.length < 2) { io.err("Usage: i2cget [-f] [-y] I2CBUS CHIP-ADDRESS [DATA-ADDRESS [MODE]]\n  MODE is one of:\n    b (read byte data, default)\n    w (read word data)\n"); return 1; }
  const bus = i2cBusArg(rest[0], io, sh);
  if (bus === null) return 1;
  const addr = parseByte(rest[1]), reg = rest[2] === undefined ? 0 : parseByte(rest[2]), mode = rest[3] ?? "b";
  if (!(addr >= 0x08 && addr <= 0x77)) { io.err(`Error: Chip address invalid!\n`); return 1; }
  if (!(reg >= 0 && reg <= 0xff)) { io.err("Error: Data address invalid!\n"); return 1; }
  if (!args.includes("-y")) { io.out(`WARNING! This program can confuse your I2C bus, cause data loss and worse!\nI will read from device file /dev/i2c-${bus}, chip address 0x${addr.toString(16).padStart(2, "0")}, data address 0x${reg.toString(16).padStart(2, "0")}, using ${mode === "w" ? "read word data" : "read byte data"}.\nContinue? [Y/n] \n(Add -y to skip this question.)\n`); return 1; }
  if (boundAddr(sh.sys, addr) && !force) { io.err(`Error: Could not set address to 0x${addr.toString(16).padStart(2, "0")}: Device or resource busy\n(A kernel driver owns this chip. Read it through the driver's files, or add -f to force, which can confuse the driver.)\n`); return 1; }
  const w = sh.sys.i2cRead(bus, addr, reg);
  if (w === null) { io.err("Error: Read failed\n"); return 2; }
  if (mode === "w") io.out(`0x${((w >> 8) | ((w & 0xff) << 8)).toString(16).padStart(4, "0")}\n`); // SMBus word: first byte (MSB) in the low half
  else io.out(`0x${(w >> 8).toString(16).padStart(2, "0")}\n`);
  return 0;
};

const i2cset: Cmd = (args, _i, io, sh) => {
  const force = args.includes("-f");
  const rest = args.filter((x) => !x.startsWith("-"));
  if (rest.length < 4) { io.err("Usage: i2cset [-f] [-y] I2CBUS CHIP-ADDRESS DATA-ADDRESS VALUE [MODE]\n"); return 1; }
  const bus = i2cBusArg(rest[0], io, sh);
  if (bus === null) return 1;
  const addr = parseByte(rest[1]), reg = parseByte(rest[2]), val = parseByte(rest[3]), mode = rest[4] ?? "b";
  if (!args.includes("-y")) { io.out("WARNING! This program can confuse your I2C bus, cause data loss and worse!\nContinue? [Y/n] \n(Add -y to skip this question.)\n"); return 1; }
  if (boundAddr(sh.sys, addr) && !force) { io.err(`Error: Could not set address to 0x${addr.toString(16).padStart(2, "0")}: Device or resource busy\n`); return 1; }
  // SMBus word write: the low byte goes on the wire first
  const w = mode === "w" ? ((val & 0xff) << 8) | ((val >> 8) & 0xff) : (val & 0xff) << 8;
  if (!sh.sys.i2cWrite(bus, addr, reg, w)) { io.err("Error: Write failed\n"); return 1; }
  return 0;
};

export const KMOD_COMMANDS: Record<string, Cmd> = { insmod, rmmod, lsmod, modinfo, modprobe, dtc, dtoverlay, i2cdetect, i2cget, i2cset };
export const KMOD_HELP: Record<string, string> = {
  insmod: "load a kernel module (sudo insmod hello.ko count=3)", rmmod: "unload a kernel module (sudo rmmod hello)", lsmod: "list loaded kernel modules",
  modinfo: "show a module's details (modinfo hello.ko)", modprobe: "load an installed module by name, with its dependencies",
  dtc: "device tree compiler (dtc -@ -I dts -O dtb -o x.dtbo x.dts; dtc -I fs -O dts /proc/device-tree)", dtoverlay: "load a device tree overlay now (sudo dtoverlay x.dtbo; -l lists; -r removes)",
};

/** For the lessons' checks and the hardware panel. */
export const kernelState = (sys: LinuxSystem) => {
  const st = ks(sys);
  return {
    modules: [...st.mods.keys()], overlays: st.overlays.map((o) => o.name), bound: [...st.mods.values()].flatMap((m) => [...m.bound.keys()]),
    /** The C source a loaded module was built from. */
    source: (name: string) => st.mods.get(name)?.ko.src ?? "",
    irqs: [...st.irqs].map(([irq, r]) => ({ irq, name: r.name, threaded: !!r.thread })),
  };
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

export const EDA_BUTTON_C = `// eda_button.c: an interrupt-driven driver for the button on GPIO 27.
// The button's GPIO comes from the device tree (compatible = "eda,button").
// Each press raises an interrupt. The handler counts it and wakes up any
// program sleeping in read(), so "cat /dev/eda_button" prints one line per press.
#define pr_fmt(fmt) KBUILD_MODNAME ": " fmt

#include <linux/module.h>
#include <linux/platform_device.h>
#include <linux/of.h>
#include <linux/gpio/consumer.h>
#include <linux/interrupt.h>
#include <linux/wait.h>
#include <linux/miscdevice.h>
#include <linux/fs.h>
#include <linux/uaccess.h>

static struct gpio_desc *btn;
static int irq;
static int presses;                      /* presses counted by the interrupt handler */
static int event;                        /* 1 = a press read() hasn't reported yet */
static DECLARE_WAIT_QUEUE_HEAD(btn_wq);  /* where read() sleeps */

/* Top half: runs in interrupt context on every falling edge (a press).
   It must be short and must never sleep. */
static irqreturn_t eda_button_irq(int irq, void *dev_id)
{
    presses++;
    event = 1;
    wake_up_interruptible(&btn_wq);      /* wake whoever sleeps in read() */
    return IRQ_HANDLED;
}

/* cat /dev/eda_button: sleep until the button is pressed, then report it */
static ssize_t eda_button_read(struct file *file, char __user *buf,
                               size_t count, loff_t *ppos)
{
    char msg[32];
    int len;

    if (wait_event_interruptible(btn_wq, event))
        return -ERESTARTSYS;             /* Ctrl+C while sleeping */
    event = 0;

    len = scnprintf(msg, sizeof(msg), "pressed %d\\n", presses);
    if (copy_to_user(buf, msg, len))
        return -EFAULT;
    return len;
}

static const struct file_operations eda_button_fops = {
    .owner = THIS_MODULE,
    .read  = eda_button_read,
};

static struct miscdevice eda_button_misc = {
    .minor = MISC_DYNAMIC_MINOR,
    .name  = "eda_button",
    .fops  = &eda_button_fops,
    .mode  = 0444,
};

static int eda_button_probe(struct platform_device *pdev)
{
    int ret;

    btn = devm_gpiod_get(&pdev->dev, "button", GPIOD_IN);
    if (IS_ERR(btn))
        return dev_err_probe(&pdev->dev, PTR_ERR(btn), "can't get button-gpios\\n");

    irq = gpiod_to_irq(btn);             /* the GPIO controller's IRQ for this pin */
    if (irq < 0)
        return irq;

    ret = devm_request_irq(&pdev->dev, irq, eda_button_irq,
                           IRQF_TRIGGER_FALLING, "eda_button", NULL);
    if (ret) {
        dev_err(&pdev->dev, "can't get IRQ %d\\n", irq);
        return ret;
    }

    ret = misc_register(&eda_button_misc);
    if (ret)
        return ret;

    dev_info(&pdev->dev, "ready on IRQ %d: cat /dev/eda_button\\n", irq);
    return 0;
}

static void eda_button_remove(struct platform_device *pdev)
{
    misc_deregister(&eda_button_misc);
    dev_info(&pdev->dev, "removed after %d presses\\n", presses);
}

static const struct of_device_id eda_button_ids[] = {
    { .compatible = "eda,button" },
    { }
};
MODULE_DEVICE_TABLE(of, eda_button_ids);

static struct platform_driver eda_button_driver = {
    .probe  = eda_button_probe,
    .remove = eda_button_remove,
    .driver = {
        .name           = "eda_button",
        .of_match_table = eda_button_ids,
    },
};
module_platform_driver(eda_button_driver);

MODULE_LICENSE("GPL");
MODULE_DESCRIPTION("The button on GPIO 27, with an interrupt and a blocking read");
`;

export const EDA_BUTTON_DTS = `/dts-v1/;
/plugin/;

/* A push button on GPIO 27, wired to ground with a pull-up:
   pressed = low, so the flag is 1 (GPIO_ACTIVE_LOW). */
&{/} {
	eda-button {
		compatible = "eda,button";
		button-gpios = <&gpio 27 1>;
		status = "okay";
	};
};
`;

export const EDA_BLINK_IOCTL_H = `/* eda_blink_ioctl.h: the ioctl commands of /dev/eda_blink.
 * Shared by the driver and by user programs, so both use the same numbers. */
#ifndef EDA_BLINK_IOCTL_H
#define EDA_BLINK_IOCTL_H

#include <linux/ioctl.h>

#define EDA_BLINK_MAGIC       'b'                              /* this driver's "type" byte */
#define EDA_BLINK_SET_PERIOD  _IOW(EDA_BLINK_MAGIC, 1, int)   /* user -> driver: ms per half blink */
#define EDA_BLINK_GET_PERIOD  _IOR(EDA_BLINK_MAGIC, 2, int)   /* driver -> user */
#define EDA_BLINK_STOP        _IO(EDA_BLINK_MAGIC, 3)         /* no data */

#endif
`;

export const EDA_BLINK_C = `// eda_blink.c: blinks the LED on GPIO 17 with a kernel timer.
// User space controls it in two ways:
//   sysfs:  /sys/bus/platform/devices/eda-blink/blink_ms and .../enabled
//   ioctl:  /dev/eda_blink with the commands in eda_blink_ioctl.h (see blinkctl.c)
#define pr_fmt(fmt) KBUILD_MODNAME ": " fmt

#include <linux/module.h>
#include <linux/platform_device.h>
#include <linux/of.h>
#include <linux/gpio/consumer.h>
#include <linux/timer.h>
#include <linux/miscdevice.h>
#include <linux/fs.h>
#include <linux/uaccess.h>
#include "eda_blink_ioctl.h"

static struct gpio_desc *led;
static struct timer_list blink_timer;
static int blink_ms = 500;          /* time on, then the same time off */
static bool enabled = true;
static int led_on;

/* The timer expired: runs in softirq context, so it must not sleep. */
static void eda_blink_tick(struct timer_list *t)
{
    led_on = !led_on;
    gpiod_set_value(led, led_on);
    mod_timer(&blink_timer, jiffies + msecs_to_jiffies(blink_ms));
}

static void blink_start(void)
{
    if (enabled)
        mod_timer(&blink_timer, jiffies + msecs_to_jiffies(blink_ms));
}

static void blink_stop(void)
{
    timer_delete_sync(&blink_timer);    /* waits if the tick is running right now */
    led_on = 0;
    gpiod_set_value(led, 0);
}

/* ---- sysfs: cat and echo on files in /sys/bus/platform/devices/eda-blink/ ---- */

static ssize_t blink_ms_show(struct device *dev, struct device_attribute *attr, char *buf)
{
    return sysfs_emit(buf, "%d\\n", blink_ms);
}

static ssize_t blink_ms_store(struct device *dev, struct device_attribute *attr,
                              const char *buf, size_t count)
{
    int v;

    if (kstrtoint(buf, 10, &v))
        return -EINVAL;             /* not a number */
    if (v < 20 || v > 5000)
        return -EINVAL;             /* out of range */
    blink_ms = v;
    blink_start();
    return count;                   /* we used all of it */
}
static DEVICE_ATTR_RW(blink_ms);    /* mode 0644, calls blink_ms_show / blink_ms_store */

static ssize_t enabled_show(struct device *dev, struct device_attribute *attr, char *buf)
{
    return sysfs_emit(buf, "%d\\n", enabled);
}

static ssize_t enabled_store(struct device *dev, struct device_attribute *attr,
                             const char *buf, size_t count)
{
    bool v;

    if (kstrtobool(buf, &v))
        return -EINVAL;
    enabled = v;
    if (enabled)
        blink_start();
    else
        blink_stop();
    return count;
}
static DEVICE_ATTR_RW(enabled);

static struct attribute *eda_blink_attrs[] = {
    &dev_attr_blink_ms.attr,
    &dev_attr_enabled.attr,
    NULL,
};
ATTRIBUTE_GROUPS(eda_blink);        /* makes eda_blink_groups for .dev_groups below */

/* ---- ioctl: commands with a number, for programs ---- */

static long eda_blink_ioctl(struct file *file, unsigned int cmd, unsigned long arg)
{
    int v;

    switch (cmd) {
    case EDA_BLINK_SET_PERIOD:
        if (copy_from_user(&v, (int __user *)arg, sizeof(v)))
            return -EFAULT;
        if (v < 20 || v > 5000)
            return -EINVAL;
        blink_ms = v;
        enabled = true;
        blink_start();
        return 0;
    case EDA_BLINK_GET_PERIOD:
        if (copy_to_user((int __user *)arg, &blink_ms, sizeof(blink_ms)))
            return -EFAULT;
        return 0;
    case EDA_BLINK_STOP:
        enabled = false;
        blink_stop();
        return 0;
    default:
        return -ENOTTY;             /* not one of our commands */
    }
}

static const struct file_operations eda_blink_fops = {
    .owner          = THIS_MODULE,
    .unlocked_ioctl = eda_blink_ioctl,
};

static struct miscdevice eda_blink_misc = {
    .minor = MISC_DYNAMIC_MINOR,
    .name  = "eda_blink",
    .fops  = &eda_blink_fops,
    .mode  = 0666,
};

static int eda_blink_probe(struct platform_device *pdev)
{
    int ret;

    led = devm_gpiod_get(&pdev->dev, "led", GPIOD_OUT_LOW);
    if (IS_ERR(led))
        return dev_err_probe(&pdev->dev, PTR_ERR(led), "can't get the LED GPIO\\n");

    timer_setup(&blink_timer, eda_blink_tick, 0);

    ret = misc_register(&eda_blink_misc);
    if (ret)
        return ret;

    blink_start();
    dev_info(&pdev->dev, "blinking every %d ms\\n", blink_ms);
    return 0;
}

static void eda_blink_remove(struct platform_device *pdev)
{
    blink_stop();                   /* the timer must not fire after the module is gone */
    misc_deregister(&eda_blink_misc);
    dev_info(&pdev->dev, "stopped\\n");
}

static const struct of_device_id eda_blink_ids[] = {
    { .compatible = "eda,blink" },
    { }
};
MODULE_DEVICE_TABLE(of, eda_blink_ids);

static struct platform_driver eda_blink_driver = {
    .probe  = eda_blink_probe,
    .remove = eda_blink_remove,
    .driver = {
        .name           = "eda_blink",
        .of_match_table = eda_blink_ids,
        .dev_groups     = eda_blink_groups,
    },
};
module_platform_driver(eda_blink_driver);

MODULE_LICENSE("GPL");
MODULE_DESCRIPTION("Blinks the LED on GPIO 17; control it with sysfs or ioctl");
`;

export const EDA_BLINK_DTS = `/dts-v1/;
/plugin/;

/* The LED on GPIO 17 again, this time for the blink driver. */
&{/} {
	eda-blink {
		compatible = "eda,blink";
		led-gpios = <&gpio 17 0>;
		status = "okay";
	};
};
`;

export const BLINKCTL_C = `/* blinkctl.c: set or read the blink period of /dev/eda_blink with ioctl().
 *   ./blinkctl          prints the period
 *   ./blinkctl 200      sets it to 200 ms, then prints it        */
#include <stdio.h>
#include <stdlib.h>
#include <fcntl.h>
#include <unistd.h>
#include <sys/ioctl.h>
#include "eda_blink_ioctl.h"

int main(int argc, char *argv[])
{
    int fd = open("/dev/eda_blink", O_RDWR);
    if (fd < 0) {
        perror("open /dev/eda_blink");
        return 1;
    }

    if (argc > 1) {
        int ms = atoi(argv[1]);
        if (ioctl(fd, EDA_BLINK_SET_PERIOD, &ms) < 0) {
            perror("EDA_BLINK_SET_PERIOD");
            close(fd);
            return 1;
        }
    }

    int period = 0;
    if (ioctl(fd, EDA_BLINK_GET_PERIOD, &period) < 0) {
        perror("EDA_BLINK_GET_PERIOD");
        close(fd);
        return 1;
    }
    printf("blink period: %d ms\\n", period);

    close(fd);
    return 0;
}
`;

export const EDA_TMP102_C = `// eda_tmp102.c: a driver for the TMP102 temperature sensor on I2C bus 1.
// The device tree says where the chip is (compatible = "eda,tmp102", reg = <0x48>);
// the I2C core then calls probe() with an i2c_client for it.
// Read the temperature in millidegrees Celsius:
//   cat /sys/bus/i2c/devices/1-0048/temp
#include <linux/module.h>
#include <linux/i2c.h>
#include <linux/of.h>
#include <linux/bitops.h>

#define TMP102_TEMP     0x00        /* temperature register (read only) */
#define TMP102_CONFIG   0x01        /* configuration register */

static ssize_t temp_show(struct device *dev, struct device_attribute *attr, char *buf)
{
    struct i2c_client *client = to_i2c_client(dev);
    int raw, mc;

    /* The chip sends the most significant byte first: use the _swapped read */
    raw = i2c_smbus_read_word_swapped(client, TMP102_TEMP);
    if (raw < 0)
        return raw;                 /* the I2C transfer failed */

    /* 12-bit two's complement in bits 15..4, 0.0625 degrees per step */
    mc = sign_extend32(raw >> 4, 11) * 625 / 10;
    return sysfs_emit(buf, "%d\\n", mc);
}
static DEVICE_ATTR_RO(temp);

static ssize_t config_show(struct device *dev, struct device_attribute *attr, char *buf)
{
    struct i2c_client *client = to_i2c_client(dev);
    int cfg = i2c_smbus_read_word_swapped(client, TMP102_CONFIG);

    if (cfg < 0)
        return cfg;
    return sysfs_emit(buf, "0x%04x\\n", cfg);
}
static DEVICE_ATTR_RO(config);

static struct attribute *eda_tmp102_attrs[] = {
    &dev_attr_temp.attr,
    &dev_attr_config.attr,
    NULL,
};
ATTRIBUTE_GROUPS(eda_tmp102);

static int eda_tmp102_probe(struct i2c_client *client)
{
    int cfg;

    /* Talk to the chip once: if nothing answers at this address, don't bind */
    cfg = i2c_smbus_read_word_swapped(client, TMP102_CONFIG);
    if (cfg < 0)
        return dev_err_probe(&client->dev, cfg, "no TMP102 at 0x%02x\\n", client->addr);

    dev_info(&client->dev, "TMP102 at 0x%02x, config 0x%04x\\n", client->addr, cfg);
    return 0;
}

static void eda_tmp102_remove(struct i2c_client *client)
{
    dev_info(&client->dev, "removed\\n");
}

static const struct of_device_id eda_tmp102_ids[] = {
    { .compatible = "eda,tmp102" },
    { }
};
MODULE_DEVICE_TABLE(of, eda_tmp102_ids);

static struct i2c_driver eda_tmp102_driver = {
    .probe  = eda_tmp102_probe,
    .remove = eda_tmp102_remove,
    .driver = {
        .name           = "eda_tmp102",
        .of_match_table = eda_tmp102_ids,
        .dev_groups     = eda_tmp102_groups,
    },
};
module_i2c_driver(eda_tmp102_driver);

MODULE_LICENSE("GPL");
MODULE_DESCRIPTION("TMP102 temperature sensor on I2C");
`;

export const EDA_TMP102_DTS = `/dts-v1/;
/plugin/;

/* A TMP102 sensor on I2C bus 1 at address 0x48 (its ADD0 pin tied to ground).
   An I2C device's reg is its 7-bit address, so the bus needs
   #address-cells = 1 (one number) and #size-cells = 0 (no size). */
&i2c1 {
	#address-cells = <1>;
	#size-cells = <0>;

	temp-sensor@48 {
		compatible = "eda,tmp102";
		reg = <0x48>;
	};
};
`;
