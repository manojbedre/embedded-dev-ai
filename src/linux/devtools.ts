// Developer tools for the cross-compiling lessons: gcc and aarch64-linux-gnu-gcc, the programs
// they make (ELF files that remember which CPU they were built for), qemu-aarch64, scp, ssh
// and make. The "compiler" understands just enough C to build the lesson programs: it runs the
// preprocessor (#define, #include, #if defined), checks braces and missing semicolons, links
// against libraries, and records what the program prints and which GPIO it blinks.

import type { FileNode, LinuxSystem } from "./system";
import type { IO, Shell } from "./shell";
import { parse } from "./script";
import { describeKo, isKo, kbuild } from "./kmod";
import { brMake } from "./buildroot";
import { ioc, sizeOfType } from "./kcode";

type Cmd = (args: string[], stdin: string, io: IO, sh: Shell) => Promise<number> | number;

export interface Elf {
  arch: "aarch64" | "x86_64";
  static: boolean;
  libs: string[];
  /** Text printed by printf, in order. */
  out: string[];
  /** For programs that blink an LED through libgpiod. */
  gpio?: { line: number; blinks: number };
  /** For socket programs: what they do on the network. */
  net?: NetModel;
  /** For programs that talk to a driver with ioctl(). */
  ioctl?: IoctlModel;
}

/** What the compiler learned about a program that opens a device and calls ioctl() on it. */
export interface IoctlModel {
  dev: string;
  /** perror() label for a failed open(). */
  openErr: string;
  steps: IoctlStep[];
}
type IoctlStep =
  | { k: "ioctl"; cmd: number; name: string; v: string; init: "arg" | "lit" | "none"; lit: number; needArgs: boolean; perror?: string }
  | { k: "printf"; fmt: string; args: string[]; needArgs: boolean };

/** What the compiler learned about a socket program. */
export interface NetModel {
  role: "tcp-server" | "tcp-client" | "udp-server" | "udp-client";
  /** The port as the program really uses it (byte-swapped if htons was forgotten). */
  port: number;
  /** The address it connects or sends to (clients), or binds to (servers). */
  addr: string;
  /** Text it sends: the request (clients) or the reply (TCP servers). */
  send: string;
  /** The variable or literal passed to send(), so printf can show it. */
  sendArg: string;
  /** Keeps serving after the first client (a while (1) loop). */
  loop: boolean;
  /** printf calls before the first network call, then those after it, with their argument names. */
  start: { fmt: string; args: string[] }[];
  each: { fmt: string; args: string[] }[];
  /** perror() labels, so errors print the way the program wrote them. */
  perror: Record<string, string>;
  /** sendto() called this many times (UDP clients), from a for loop count if any. */
  repeat: number;
}

const MARK = "\u0000EDA-ELF:";
const ELF_HEAD = "\u007fELF\u0002\u0001\u0001\u0000";

export function encodeElf(e: Elf): string {
  // Pad so ls -l shows a size close to a real small program (about 16 KB).
  return ELF_HEAD + MARK + JSON.stringify(e) + "\u0000".repeat(16 * 1024);
}

export function decodeElf(content: string): Elf | null {
  if (!content.startsWith("\u007fELF")) return null;
  const i = content.indexOf(MARK);
  if (i < 0) return null;
  const end = content.indexOf("\u0000", i + MARK.length);
  try { return JSON.parse(content.slice(i + MARK.length, end < 0 ? undefined : end)); } catch { return null; }
}

export const isElf = (n: FileNode | null) => !!n && n.kind === "file" && n.content.startsWith("\u007fELF");

/** What `file` says about a program. */
export function describeElf(content: string): string {
  if (isKo(content)) return describeKo(content);
  const e = decodeElf(content) ?? { arch: "aarch64" as const, static: false, libs: [], out: [] };
  const arm = e.arch === "aarch64";
  const link = e.static ? "statically linked" : `dynamically linked, interpreter ${arm ? "/lib/ld-linux-aarch64.so.1" : "/lib64/ld-linux-x86-64.so.2"}`;
  return `ELF 64-bit LSB ${e.static ? "executable" : "pie executable"}, ${arm ? "ARM aarch64" : "x86-64"}, version 1 (SYSV), ${link}, for GNU/Linux ${arm ? "3.7.0" : "3.2.0"}, not stripped`;
}

const STD_HEADERS = new Set(["stdio.h", "stdlib.h", "string.h", "unistd.h", "stdint.h", "stdbool.h", "errno.h", "fcntl.h", "signal.h", "time.h", "math.h", "sys/ioctl.h", "sys/types.h", "sys/stat.h", "linux/gpio.h", "sys/socket.h", "netinet/in.h", "arpa/inet.h", "netdb.h", "linux/ioctl.h"]);

function unescapeC(s: string) {
  return s.replace(/\\(n|t|\\|"|0)/g, (_m, c) => (c === "n" ? "\n" : c === "t" ? "\t" : c === "0" ? "" : c)).replace(/%%/g, "%");
}

interface CompileResult { ok: boolean; msg: string; elf?: Elf }

/** Compile one C file for `arch`. `hasGpiodHeader` is false for the PC's own compiler (libgpiod is a board library). */
export function compileC(name: string, src: string, arch: Elf["arch"], opts: { libs: string[]; static: boolean; hasGpiodHeader: boolean; linker: string }): CompileResult {
  const defs = new Map<string, string>([[arch === "aarch64" ? "__aarch64__" : "__x86_64__", "1"], ["__linux__", "1"], ["__GNUC__", "13"]]);
  const lines = src.split("\n");
  const stack: { on: boolean; taken: boolean }[] = [];
  const active = () => stack.every((s) => s.on);
  const cond = (expr: string) => {
    const e = expr.replace(/defined\s*\(\s*(\w+)\s*\)|defined\s+(\w+)/g, (_m, a, b) => (defs.has(a ?? b) ? "1" : "0")).replace(/\b[A-Za-z_]\w*\b/g, (w) => defs.get(w) ?? "0");
    if (!/^[\d\s|&!()<>=+-]*$/.test(e)) return false;
    try { return !!Function(`return (${e});`)(); } catch { return false; }
  };
  const code: { n: number; text: string }[] = [];
  for (let i = 0; i < lines.length; i++) {
    const raw = lines[i];
    const t = raw.trim();
    const m = /^#\s*(\w+)\s*(.*)$/.exec(t);
    if (m) {
      const [, d, rest] = m;
      if (d === "ifdef" || d === "ifndef") { const has = defs.has(rest.trim()); const on = d === "ifdef" ? has : !has; stack.push({ on, taken: on }); continue; }
      if (d === "if") { const on = cond(rest); stack.push({ on, taken: on }); continue; }
      if (d === "elif") { const top = stack[stack.length - 1]; if (!top) return { ok: false, msg: `${name}:${i + 1}:2: error: #elif without #if\n` }; const on = !top.taken && cond(rest); top.on = on; top.taken ||= on; continue; }
      if (d === "else") { const top = stack[stack.length - 1]; if (!top) return { ok: false, msg: `${name}:${i + 1}:2: error: #else without #if\n` }; top.on = !top.taken; top.taken = true; continue; }
      if (d === "endif") { if (!stack.pop()) return { ok: false, msg: `${name}:${i + 1}:2: error: #endif without #if\n` }; continue; }
      if (!active()) continue;
      if (d === "define") { const dm = /^(\w+)\s*(.*)$/.exec(rest.replace(/\/\*.*?\*\/|\/\/.*$/g, "").trim()); if (dm) defs.set(dm[1], dm[2].trim() || "1"); continue; }
      if (d === "include") {
        const hm = /^[<"]([^>"]+)[>"]/.exec(rest);
        const h = hm?.[1] ?? rest;
        const ok = STD_HEADERS.has(h) || (h === "gpiod.h" && opts.hasGpiodHeader);
        if (!ok) {
          const col = raw.indexOf(rest) + 1;
          return { ok: false, msg: `${name}:${i + 1}:${col}: fatal error: ${h}: No such file or directory\n${String(i + 1).padStart(5)} | ${raw}\n      | ${" ".repeat(col - 1)}^~~~~~~~~\ncompilation terminated.\n${h === "gpiod.h" ? "(Hint: libgpiod belongs to the board. The PC's own gcc can't see it; the cross compiler finds it in its ARM sysroot, /usr/aarch64-linux-gnu.)\n" : ""}` };
        }
        continue;
      }
      continue;
    }
    if (active()) code.push({ n: i + 1, text: raw });
  }
  if (stack.length) return { ok: false, msg: `${name}: error: unterminated #if (add the missing #endif)\n` };

  // Strip comments and string contents for the structure checks.
  const bare = code.map((c) => ({ n: c.n, raw: c.text, t: c.text.replace(/"(?:[^"\\]|\\.)*"/g, '""').replace(/\/\/.*$/, "").replace(/\/\*.*?\*\//g, "").trim() }));
  const real = bare.filter((b) => b.t);
  for (let k = 0; k < real.length; k++) {
    const { n, raw, t } = real[k];
    const call = /^(?!if\b|for\b|while\b|switch\b|else\b|return\b)[A-Za-z_]\w*\s*\(.*\)$/.test(t);
    const ret = /^return\b[^;{}]*$/.test(t);
    const assign = /^[A-Za-z_][\w\s*]*=\s*[^;{]+$/.test(t) && !t.endsWith(",");
    if (call || ret || assign) {
      const next = real[k + 1]?.t ?? "}";
      const tok = next.startsWith("}") ? "'}' token" : `'${/^[A-Za-z_]\w*|./.exec(next)![0]}'`;
      const col = raw.trimEnd().length + 1;
      return { ok: false, msg: `${name}: In function 'main':\n${name}:${n}:${col}: error: expected ';' before ${tok}\n${String(n).padStart(5)} | ${raw.trimEnd()}\n      | ${" ".repeat(col - 1)}^\n      | ${" ".repeat(col - 1)};\n` };
    }
  }
  const all = real.map((r) => r.t).join("\n");
  const opens = (all.match(/\{/g) ?? []).length, closes = (all.match(/\}/g) ?? []).length;
  if (opens > closes) return { ok: false, msg: `${name}:${real[real.length - 1]?.n ?? 1}:1: error: expected declaration or statement at end of input (a '}' is missing)\n` };
  if (closes > opens) return { ok: false, msg: `${name}: error: expected identifier or '(' before '}' token (one '}' too many)\n` };
  if (!/\bmain\s*\(/.test(all)) return { ok: false, msg: `${opts.linker}: /usr/lib/${arch === "aarch64" ? "aarch64" : "x86_64"}-linux-gnu/crt1.o: in function \`_start':\n(.text+0x1c): undefined reference to \`main'\ncollect2: error: ld returned 1 exit status\n` };

  // Linking: every gpiod_ function lives in libgpiod.
  const gpiodFn = /\b(gpiod_\w+)\s*\(/.exec(all)?.[1];
  if (gpiodFn && !opts.libs.includes("gpiod")) {
    return { ok: false, msg: `${opts.linker}: /tmp/cc8Hq2Xa.o: in function \`main':\n${name.replace(/\.c$/, "")}.c:(.text.startup+0x18): undefined reference to \`${gpiodFn}'\n${opts.linker}: ${name.replace(/\.c$/, "")}.c:(.text.startup+0x2c): undefined reference to \`gpiod_chip_get_line'\ncollect2: error: ld returned 1 exit status\n(Hint: the compiler found gpiod.h, but the code of those functions is in the library. Add -lgpiod at the end.)\n` };
  }
  const out = [...code.map((c) => c.text).join("\n").matchAll(/\bprintf\s*\(\s*"((?:[^"\\]|\\.)*)"/g)].map((m) => unescapeC(m[1]));
  const elf: Elf = { arch, static: opts.static, libs: opts.libs, out };
  if (/\bgpiod_line_set_value\s*\(/.test(all)) {
    const num = (k: string, dflt: number) => { const v = Number(defs.get(k)); return Number.isFinite(v) && v > 0 ? v : dflt; };
    const loop = /for\s*\([^;]*;\s*\w+\s*<\s*(\w+)/.exec(all)?.[1];
    const blinks = loop ? (/^\d+$/.test(loop) ? Number(loop) : num(loop, 3)) : 1;
    const lineArg = /gpiod_chip_get_line\s*\(\s*\w+\s*,\s*(\w+)\s*\)/.exec(all)?.[1] ?? "17";
    elf.gpio = { line: /^\d+$/.test(lineArg) ? Number(lineArg) : num(lineArg, 17), blinks: Math.min(blinks, 20) };
  }
  if (/\bioctl\s*\(/.test(all)) {
    const m = ioctlModel(code.map((c) => c.text).join("\n"), defs);
    if (typeof m === "string") return { ok: false, msg: `${name}: In function 'main':\n${name}: ${m}\n` };
    elf.ioctl = m;
  }
  if (/\bsocket\s*\(/.test(all)) {
    const m = netModel(code.map((c) => c.text).join("\n"), defs);
    if (typeof m === "string") return { ok: false, msg: `${name}: ${m}\n` };
    elf.net = m;
  }
  return { ok: true, msg: "", elf };
}

/** Reads an ioctl program: which device it opens, which commands it sends with which int, and what it prints. */
function ioctlModel(src: string, defs: Map<string, string>): IoctlModel | string {
  const text = src.replace(/\/\/.*$/gm, "").replace(/\/\*[\s\S]*?\*\//g, "");
  const expand = (t: string) => { let o = t; for (let k = 0; k < 6; k++) { const n = o.replace(/\b[A-Za-z_]\w*\b/g, (w) => defs.get(w) ?? w); if (n === o) break; o = n; } return o.trim(); };
  const value = (t: string): number | null => {
    const e = expand(t);
    const ch = /^'(\\?.)'$/.exec(e); if (ch) return ch[1].charCodeAt(ch[1].length - 1);
    if (/^0x[0-9a-f]+$/i.test(e)) return parseInt(e, 16);
    if (/^\d+$/.test(e)) return Number(e);
    const m = /^_IO(R|W|WR)?\s*\(\s*([^,]+?)\s*,\s*([^,]+?)\s*(?:,\s*([^)]+?)\s*)?\)$/.exec(e);
    if (!m) return null;
    const type = value(m[2]), nr = value(m[3]);
    if (type === null || nr === null) return null;
    const dir = !m[1] ? 0 : m[1] === "W" ? 1 : m[1] === "R" ? 2 : 3;
    return ioc(dir, type, nr, dir ? sizeOfType(m[4] ?? "int") : 0);
  };
  const dev = /\bopen\s*\(\s*"([^"]+)"/.exec(text)?.[1];
  if (!dev) return "error: open() the device first (for example open(\"/dev/eda_blink\", O_RDWR)), then pass its fd to ioctl()";
  const openErr = /perror\s*\(\s*"([^"]*open[^"]*)"/.exec(text)?.[1] ?? "open";
  // the if (argc > 1) { ... } block: calls in it only happen when the program gets an argument
  const argBlocks: [number, number][] = [];
  for (const m of text.matchAll(/if\s*\(\s*argc\s*(?:>\s*1|>=\s*2|==\s*2)\s*\)\s*\{/g)) {
    let d = 0; const open = m.index! + m[0].length - 1;
    for (let k = open; k < text.length; k++) { if (text[k] === "{") d++; else if (text[k] === "}") { d--; if (!d) { argBlocks.push([open, k]); break; } } }
  }
  const inArgs = (i: number) => argBlocks.some(([a, b]) => i > a && i < b);
  const steps: IoctlStep[] = [];
  const RE = /\bioctl\s*\(\s*\w+\s*,\s*(\w+)\s*(?:,\s*&?\s*(\w+)\s*)?\)|\bprintf\s*\(\s*"((?:[^"\\]|\\.)*)"\s*((?:,\s*\w+\s*)*)\)/g;
  for (const m of text.matchAll(RE)) {
    if (m[1]) {
      const cmd = value(m[1]);
      if (cmd === null) return `error: '${m[1]}' undeclared (first use in this function)\n(Hint: the command numbers come from the driver's header. #include "eda_blink_ioctl.h", or #define them with _IOW()/_IOR().)`;
      const v = m[2] ?? "";
      const init = v && new RegExp(`\\b${v}\\s*=\\s*(?:atoi|strtol|strtoul)\\s*\\(\\s*argv\\s*\\[\\s*1`).test(text) ? "arg" : v && new RegExp(`\\b${v}\\s*=\\s*(\\d+)`).test(text) ? "lit" : "none";
      const lit = init === "lit" ? Number(new RegExp(`\\b${v}\\s*=\\s*(\\d+)`).exec(text)![1]) : 0;
      const after = text.slice(m.index! + m[0].length, m.index! + m[0].length + 160);
      const perror = /^\s*<\s*0\s*\)\s*\{?\s*perror\s*\(\s*"([^"]*)"/.exec(after)?.[1];
      steps.push({ k: "ioctl", cmd, name: m[1], v, init, lit, needArgs: inArgs(m.index!), perror });
    } else {
      if (/perror|fprintf/.test(text.slice(Math.max(0, m.index! - 8), m.index!))) continue;
      steps.push({ k: "printf", fmt: unescapeC(m[3]), args: (m[4] ?? "").split(",").map((x) => x.trim()).filter(Boolean), needArgs: inArgs(m.index!) });
    }
  }
  return { dev, openErr, steps };
}

async function runIoctl(e: IoctlModel, sys: LinuxSystem, io: IO, args: string[]): Promise<number> {
  const n = sys.find(e.dev);
  if (!n) { io.err(`${e.openErr}: No such file or directory\n(Hint: ${e.dev} appears when the driver's probe() runs: load the driver and its overlay.)\n`); return 1; }
  if (!sys.can(n, "w") || !sys.can(n, "r")) { io.err(`${e.openErr}: Permission denied\n`); return 1; }
  const vars = new Map<string, number>();
  for (const st of e.steps) {
    if (st.needArgs && !args.length) continue;
    if (st.k === "printf") { io.out(st.fmt.replace(/%(\d*)(l?)([dux])/g, (_m, w: string, _l, c: string) => { const v = vars.get(st.args.shift() ?? "") ?? 0; const t = c === "x" ? (v >>> 0).toString(16) : String(c === "u" ? v >>> 0 : v); return t.padStart(Number(w) || 0); })); continue; }
    if (!vars.has(st.v)) vars.set(st.v, st.init === "arg" ? (parseInt(args[0], 10) || 0) : st.init === "lit" ? st.lit : 0);
    const r = n.ioctl ? n.ioctl(st.cmd, vars.get(st.v) ?? 0) : { ret: -25, val: 0, err: "Inappropriate ioctl for device" };
    if (st.v) vars.set(st.v, r.val);
    if (r.ret < 0) { if (st.perror !== undefined) { io.err(`${st.perror}: ${r.err ?? "Invalid argument"}\n`); return 1; } }
  }
  return 0;
}

/** Reads a socket program closely enough to act it out on the simulated network. */
function netModel(src: string, defs: Map<string, string>): NetModel | string {
  const val = (x: string) => defs.get(x) ?? x;
  const lit = (x: string | undefined): string | null => {
    if (!x) return null;
    x = val(x.trim());
    const q = /^"((?:[^"\\]|\\.)*)"$/.exec(x);
    if (q) return unescapeC(q[1]);
    const v = new RegExp(`\\b${x.replace(/\W/g, "")}\\s*(?:\\[\\s*\\d*\\s*\\])?\\s*=\\s*"((?:[^"\\\\]|\\\\.)*)"`).exec(src);
    return v ? unescapeC(v[1]) : null;
  };
  const udp = /SOCK_DGRAM/.test(src);
  const server = /\bbind\s*\(/.test(src);
  if (!udp && server && !/\blisten\s*\(/.test(src)) return "error: this TCP server never calls listen(), so clients will be refused (add listen(server_fd, 5) after bind)";
  if (!udp && server && !/\baccept\s*\(/.test(src)) return "error: this TCP server never calls accept(), so it can't take a client (add accept() inside the loop)";
  const pm = /sin_port\s*=\s*(htons\s*\(\s*)?([\w]+)/.exec(src);
  let port = pm ? Number(val(pm[2])) : 0;
  if (pm && !pm[1] && port) port = ((port & 0xff) << 8) | (port >> 8);
  const am = /inet_pton\s*\(\s*AF_INET\s*,\s*([^,]+),/.exec(src) ?? /inet_addr\s*\(\s*([^)]+)\)/.exec(src);
  const addr = /INADDR_ANY/.test(src) && server ? "0.0.0.0" : lit(am?.[1]) ?? (server ? "0.0.0.0" : "127.0.0.1");
  const sm = /\b(?:send|sendto|write)\s*\(\s*\w+\s*,\s*([^,]+),/.exec(src);
  const send = lit(sm?.[1]) ?? "";
  const lines = src.split("\n");
  const firstNet = lines.findIndex((l) => /\b(accept|connect|recvfrom|sendto|recv)\s*\(/.test(l));
  const prints = (from: number, to: number) => {
    const out: { fmt: string; args: string[] }[] = [];
    for (const m of lines.slice(from, to).join("\n").matchAll(/\bprintf\s*\(\s*"((?:[^"\\]|\\.)*)"\s*((?:,[^;]*)?)\)\s*;/g))
      out.push({ fmt: unescapeC(m[1]).replace(/%%/g, "%"), args: m[2].split(",").map((a) => a.trim()).filter(Boolean) });
    return out;
  };
  const perror: Record<string, string> = {};
  for (const m of src.matchAll(/(\w+)\s*\([^;]*\)\s*<\s*0\s*\)\s*\{?\s*perror\s*\(\s*"([^"]*)"\s*\)/g)) perror[m[1]] = m[2];
  for (const k of ["socket", "bind", "listen", "accept", "connect", "sendto", "recvfrom"]) if (!perror[k] && new RegExp(`perror\\s*\\(\\s*"${k}"`).test(src)) perror[k] = k;
  const loopN = /for\s*\([^;]*;\s*\w+\s*<\s*(\w+)/.exec(src)?.[1];
  return {
    role: `${udp ? "udp" : "tcp"}-${server ? "server" : "client"}` as NetModel["role"],
    port, addr, send, sendArg: sm?.[1].trim() ?? "",
    loop: /while\s*\(\s*(1|true)\s*\)|for\s*\(\s*;\s*;\s*\)/.test(src),
    start: prints(0, firstNet < 0 ? lines.length : firstNet),
    each: firstNet < 0 ? [] : prints(firstNet, lines.length),
    perror,
    repeat: !server && udp && loopN ? Math.min(20, Number(val(loopN)) || 1) : 1,
  };
}

const wait = async (ms: number, io: IO) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (io.cancelled()) return false; await new Promise((r) => setTimeout(r, Math.min(50, end - Date.now()))); }
  return true;
};

/** Run a compiled program on `sys` (the CPU check was done by the caller). */
export async function runProgram(e: Elf, sys: LinuxSystem, io: IO, args: string[] = []): Promise<number> {
  if (e.ioctl) return runIoctl(e.ioctl, sys, io, args);
  if (e.net) return runNet(e.net, sys, io);
  if (!e.gpio) { io.out(e.out.join("")); return 0; }
  if (!sys.find("/dev/gpiochip0")) { io.err("gpiod_chip_open: No such file or directory\n(This computer has no GPIO chip. The program has to run on the board.)\n"); return 1; }
  const set = (v: 0 | 1) => {
    sys.gpio.set(e.gpio!.line, { direction: "out", value: v });
    if (e.gpio!.line === 17) sys.cLedToggles++;
    sys.onChange?.();
  };
  const [onText, offText] = [e.out[0] ?? "", e.out[1] ?? ""];
  for (let i = 0; i < e.gpio.blinks; i++) {
    set(1); io.out(onText);
    if (!(await wait(350, io))) { set(0); return 130; }
    set(0); io.out(offText);
    if (!(await wait(350, io))) return 130;
  }
  return 0;
}

const BOARD_HOSTS = new Set(["embedded-lab", "192.168.1.50"]);
const notHere = (name: string, io: IO) => { io.err(`${name}: command not found (it is installed on the PC, not on the board)\n`); return 127; };

function gccCmd(cross: boolean): Cmd {
  return (args, _stdin, io, sh) => {
    const s = sh.sys;
    const me = cross ? "aarch64-linux-gnu-gcc" : "gcc";
    if (cross && s.machine !== "pc") return notHere(me, io);
    const arch: Elf["arch"] = cross ? "aarch64" : s.arch;
    if (args.includes("--version")) { io.out(`${me} (Ubuntu 13.3.0-6ubuntu2) 13.3.0\nCopyright (C) 2023 Free Software Foundation, Inc.\n`); return 0; }
    if (args.includes("-dumpmachine")) { io.out(`${arch === "aarch64" ? "aarch64" : "x86_64"}-linux-gnu\n`); return 0; }
    let out = "a.out"; const libs: string[] = []; const files: string[] = []; let stat = false;
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "-o") out = args[++i] ?? out;
      else if (a === "-l") libs.push(args[++i] ?? "");
      else if (a.startsWith("-l")) libs.push(a.slice(2));
      else if (a === "-static") stat = true;
      else if (a === "-c") { io.err(`${me}: this practice compiler builds whole programs; leave out -c\n`); return 1; }
      else if (a === "-I" || a === "-L") i++;
      else if (a.startsWith("-")) continue;
      else files.push(a);
    }
    if (!files.length) { io.err(`${me}: fatal error: no input files\ncompilation terminated.\n`); return 1; }
    let elf: Elf | undefined;
    for (const f of files) {
      const n = s.find(s.resolve(f));
      if (!n || n.kind !== "file") { io.err(`${me}: error: ${f}: No such file or directory\n${me}: fatal error: no input files\ncompilation terminated.\n`); return 1; }
      if (!f.endsWith(".c")) { io.err(`${me}: error: ${f}: file format not recognized (give it a .c source file)\n`); return 1; }
      // #include "x.h" from the same folder is pasted in, as the preprocessor does.
      const dir = s.resolve(f).replace(/\/[^/]*$/, "");
      const src = n.content.replace(/^[ \t]*#[ \t]*include[ \t]*"([^"]+)".*$/gm, (line, h: string) => { const hn = s.find(`${dir}/${h}`); return hn && hn.kind === "file" ? hn.content.replace(/\n$/, "") : line; });
      const r = compileC(f.split("/").pop()!, src, arch, { libs, static: stat, hasGpiodHeader: cross || s.machine === "board", linker: cross ? "aarch64-linux-gnu-ld" : "/usr/bin/ld" });
      if (!r.ok) { io.err(r.msg); return 1; }
      elf = r.elf;
    }
    if (libs.includes("gpiod") && !cross && s.machine === "pc") { io.err(`/usr/bin/ld: cannot find -lgpiod: No such file or directory\ncollect2: error: ld returned 1 exit status\n`); return 1; }
    const abs = s.resolve(out);
    const { parent } = s.parentOf(abs);
    if (!parent || !s.can(parent, "w")) { io.err(`/usr/bin/ld: cannot open output file ${out}: Permission denied\n`); return 1; }
    s.writeNew(abs, encodeElf(elf!), 0o755, s.user);
    return 0;
  };
}

function remoteSpec(x: string): { user: string; host: string; path: string } | null {
  const m = /^(?:([\w.-]+)@)?([\w.-]+):(.*)$/.exec(x);
  return m ? { user: m[1] ?? "learner", host: m[2], path: m[3] } : null;
}

function checkHost(host: string, user: string, io: IO, prog: string) {
  if (!BOARD_HOSTS.has(host)) { io.err(`ssh: Could not resolve hostname ${host}: Name or service not known\n${prog === "scp" ? "scp: Connection closed\n" : ""}`); return 255; }
  if (user !== "learner") { io.err(`${user}@${host}: Permission denied (publickey,password).\n`); return 255; }
  return 0;
}

const remotePath = (p: string) => (!p || p === "~" ? "/home/learner" : p.startsWith("~/") ? "/home/learner/" + p.slice(2) : p.startsWith("/") ? p : "/home/learner/" + p);

const scp: Cmd = (args, _i, io, sh) => {
  if (sh.sys.machine !== "pc") return notHere("scp", io);
  const list = args.filter((a) => !a.startsWith("-"));
  if (list.length < 2) { io.err("usage: scp source ... [user@]host:[path]\n"); return 1; }
  const dest = list[list.length - 1], srcs = list.slice(0, -1);
  const d = remoteSpec(dest);
  const copy = (from: LinuxSystem, fromPath: string, to: LinuxSystem, toPath: string, owner: string) => {
    const n = from.find(fromPath);
    if (!n) { io.err(`scp: ${fromPath}: No such file or directory\n`); return 1; }
    if (n.kind === "dir") { io.err(`scp: ${fromPath}: not a regular file (use scp -r for folders)\n`); return 1; }
    const name = fromPath.split("/").pop()!;
    const target = to.find(toPath)?.kind === "dir" ? `${toPath.replace(/\/$/, "")}/${name}` : toPath;
    to.writeNew(target, n.content, n.mode, owner);
    const kb = Math.max(1, Math.round(n.content.length / 1024));
    io.out(`${name.padEnd(32)} 100%   ${String(kb).padStart(3)}KB   ${(kb / 12).toFixed(1)}MB/s   00:00\n`);
    return 0;
  };
  if (d) {
    const bad = checkHost(d.host, d.user, io, "scp"); if (bad) return bad;
    const board = sh.board.sys;
    for (const x of srcs) { const st = copy(sh.sys, sh.sys.resolve(x), board, remotePath(d.path), "learner"); if (st) return st; }
    return 0;
  }
  const s0 = remoteSpec(srcs[0]);
  if (s0 && srcs.length === 1) {
    const bad = checkHost(s0.host, s0.user, io, "scp"); if (bad) return bad;
    return copy(sh.board.sys, remotePath(s0.path), sh.sys, sh.sys.resolve(dest), sh.sys.user);
  }
  io.err("scp: one side must be the board, like learner@embedded-lab:\n"); return 1;
};

const ssh: Cmd = async (args, _i, io, sh) => {
  if (sh.sys.machine !== "pc") return notHere("ssh", io);
  // Options come before the host; everything after the host is the remote command, flags and all.
  const first = args.findIndex((a) => !/^-[a-zA-Z]$/.test(a));
  const rest = first < 0 ? [] : args.slice(first);
  if (!rest.length) { io.err("usage: ssh [user@]host [command]\n"); return 255; }
  const m = /^(?:([\w.-]+)@)?([\w.-]+)$/.exec(rest[0]);
  if (!m) { io.err(`ssh: Could not resolve hostname ${rest[0]}\n`); return 255; }
  const bad = checkHost(m[2], m[1] ?? "learner", io, "ssh"); if (bad) return bad;
  const board = sh.board;
  if (rest.length > 1) return board.run(rest.slice(1).join(" "), io);
  board.editor = sh.editor;
  sh.session = board;
  io.out("Welcome to Embedded Lab Linux 1.0 (simulated board, aarch64)\nYou are now typing on the board. Type exit to come back to the PC.\n");
  return 0;
};

const qemu: Cmd = async (args, _i, io, sh) => {
  if (sh.sys.machine !== "pc") return notHere("qemu-aarch64", io);
  let sysroot = ""; const rest: string[] = [];
  for (let i = 0; i < args.length; i++) { if (args[i] === "-L") sysroot = args[++i] ?? ""; else rest.push(args[i]); }
  if (!rest.length) { io.err("usage: qemu-aarch64 [-L sysroot] program [args]\n"); return 1; }
  const n = sh.sys.find(sh.sys.resolve(rest[0]));
  if (!n) { io.err(`qemu-aarch64: Could not open '${rest[0]}': No such file or directory\n`); return 1; }
  const e = decodeElf(n.content);
  if (!e) { io.err(`qemu-aarch64: ${rest[0]}: Invalid ELF image for this architecture\n`); return 1; }
  if (e.arch !== "aarch64") { io.err(`qemu-aarch64: ${rest[0]}: Invalid ELF image for this architecture\n(This program was built for x86-64. qemu-aarch64 only runs ARM programs.)\n`); return 1; }
  if (!e.static && !sh.sys.find(sysroot.replace(/\/$/, "") + "/lib/ld-linux-aarch64.so.1")) {
    io.err("qemu-aarch64: Could not open '/lib/ld-linux-aarch64.so.1': No such file or directory\n(Hint: the program needs the ARM C library. Point qemu at it with -L /usr/aarch64-linux-gnu, or build with -static.)\n");
    return 255;
  }
  sh.events.add("qemu-ran");
  return runProgram(e, sh.sys, io);
};

interface Rule { target: string; deps: string[]; recipe: { text: string; line: number }[] }

const make: Cmd = async (args, _i, io, sh) => {
  const s = sh.sys;
  const kb = await kbuild(args, io, sh);
  if (kb !== null) return kb;
  const brm = await brMake(args, io, sh);
  if (brm !== null) return brm;
  const vars = new Map<string, string>();
  const cli = new Map<string, string>();
  const goals: string[] = [];
  let file = "Makefile";
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-f") file = args[++i] ?? file;
    else if (/^\w+=/.test(a)) { const k = a.indexOf("="); cli.set(a.slice(0, k), a.slice(k + 1)); }
    else if (!a.startsWith("-")) goals.push(a);
  }
  const mf = s.find(s.resolve(file));
  if (!mf) { io.err(`make: *** No targets specified and no makefile found.  Stop.\n`); return 2; }
  const rules = new Map<string, Rule>();
  let first = "", cur: Rule | null = null;
  mf.content.split("\n").forEach((raw, idx) => {
    if (raw.startsWith("\t")) { if (cur) cur.recipe.push({ text: raw.slice(1), line: idx + 1 }); return; }
    const t = raw.replace(/#.*$/, "").trimEnd();
    if (!t.trim()) return;
    const v = /^([\w-]+)\s*(\?=|:=|\+=|=)\s*(.*)$/.exec(t);
    if (v) { if (v[2] === "+=") vars.set(v[1], ((vars.get(v[1]) ?? "") + " " + v[3]).trim()); else if (v[2] !== "?=" || !vars.has(v[1])) vars.set(v[1], v[3]); cur = null; return; }
    const r = /^([^:=]+):(?!=)\s*(.*)$/.exec(t);
    if (r) { for (const tg of r[1].trim().split(/\s+/)) { cur = { target: tg, deps: r[2].trim().split(/\s+/).filter(Boolean), recipe: [] }; rules.set(tg, cur); if (!first && !tg.startsWith(".")) first = tg; } }
  });
  for (const [k, v] of cli) vars.set(k, v);
  const shellOut = (c: string) => (c.trim() === "uname -r" ? (s.machine === "pc" ? "6.12.0-generic" : "6.12.0-embedded") : c.trim() === "pwd" ? s.cwd : "");
  const expand = (x: string, depth = 0): string => depth > 10 ? x : x.replace(/\$\(shell ([^)]*)\)/g, (_m, c) => shellOut(c)).replace(/\$\(([\w-]+)\)/g, (_m, k) => expand(k === "PWD" || k === "CURDIR" ? s.cwd : vars.get(k) ?? s.env[k] ?? "", depth + 1));
  const mtime = (p: string) => s.find(s.resolve(p))?.mtime.getTime();
  let did = false;
  const build = async (tg: string, parent?: string): Promise<number> => {
    const rule = rules.get(tg);
    if (!rule) {
      if (s.find(s.resolve(tg))) return 0;
      io.err(`make: *** No rule to make target '${tg}'${parent ? `, needed by '${parent}'` : ""}.  Stop.\n`); return 2;
    }
    for (const d of rule.deps) { const st = await build(d, tg); if (st) return st; }
    const mine = mtime(tg);
    const stale = mine === undefined || rule.deps.some((d) => (mtime(d) ?? 0) > mine);
    if (!stale || !rule.recipe.length) return 0;
    for (const r of rule.recipe) {
      let line = expand(r.text).replace(/\$@/g, tg).replace(/\$</g, rule.deps[0] ?? "").replace(/\$\^/g, rule.deps.join(" "));
      const quiet = line.startsWith("@");
      if (quiet) line = line.slice(1);
      line = line.replace(/\s+/g, " ").trim();
      if (!quiet) io.out(line + "\n");
      did = true;
      const st = await sh.execNodes(parse(line), io);
      if (st) { io.err(`make: *** [${file}:${r.line}: ${tg}] Error ${st}\n`); return 2; }
    }
    return 0;
  };
  const list = goals.length ? goals : [first];
  for (const g of list) {
    did = false;
    const st = await build(g);
    if (st) return st;
    if (!did) io.out(rules.get(g)?.recipe.length && mtime(g) !== undefined ? `make: '${g}' is up to date.\n` : `make: Nothing to be done for '${g}'.\n`);
  }
  return 0;
};

// The libgpiod command-line tools (v1 syntax), which exist on the board.
const noChip = (name: string, sh: Shell, io: IO) => {
  if (sh.sys.find("/dev/gpiochip0")) return 0;
  io.err(`${name}: unable to access GPIO chips: No such file or directory\n(This is the PC. GPIO lives on the board: ssh learner@embedded-lab first.)\n`);
  return 1;
};
const LINE_NAMES: Record<number, string> = { 2: "I2C1_SDA", 3: "I2C1_SCL", 14: "UART_TX", 15: "UART_RX", 17: "LED", 27: "BUTTON" };
const gpiodetect: Cmd = (_a, _i, io, sh) => noChip("gpiodetect", sh, io) || (io.out("gpiochip0 [pinctrl-embedded] (54 lines)\n"), 0);
const gpioinfo: Cmd = (_a, _i, io, sh) => {
  if (noChip("gpioinfo", sh, io)) return 1;
  io.out("gpiochip0 - 54 lines:\n");
  for (const [n, name] of Object.entries(LINE_NAMES)) {
    const k = Number(n);
    const g = sh.sys.gpio.get(k);
    const used = k === 2 || k === 3 ? '"i2c-1"' : k === 14 || k === 15 ? '"serial0"' : g ? '"sysfs"' : "unused";
    const dir = g?.direction === "out" || (k === 17 && g) ? "output" : "input";
    io.out(`\tline ${String(k).padStart(3)}:  ${('"' + name + '"').padEnd(12)} ${used.padEnd(10)} ${dir.padEnd(6)} active-high\n`);
  }
  io.out("\t(the other 48 lines are unnamed and unused)\n");
  return 0;
};
const gpioget: Cmd = (args, _i, io, sh) => {
  if (noChip("gpioget", sh, io)) return 1;
  const lines = args.filter((a) => /^\d+$/.test(a)).map(Number);
  if (args[0] !== "gpiochip0" || !lines.length) { io.err("usage: gpioget gpiochip0 LINE...   for example: gpioget gpiochip0 27\n"); return 1; }
  io.out(lines.map((l) => {
    if (l === 27) { if (sh.sys.buttonPressed) sh.sys.sawButtonPressed = true; return sh.sys.buttonPressed ? 0 : 1; }
    return sh.sys.gpio.get(l)?.value ?? 0;
  }).join(" ") + "\n");
  return 0;
};
const gpioset: Cmd = (args, _i, io, sh) => {
  if (noChip("gpioset", sh, io)) return 1;
  const pairs = args.slice(1).map((a) => /^(\d+)=([01])$/.exec(a));
  if (args[0] !== "gpiochip0" || !pairs.length || pairs.some((m) => !m)) { io.err("usage: gpioset gpiochip0 LINE=VALUE...   for example: gpioset gpiochip0 17=1\n"); return 1; }
  for (const m of pairs) {
    const line = Number(m![1]), v = Number(m![2]) as 0 | 1;
    if (line === 27) { io.err("gpioset: error setting the GPIO line values: Device or resource busy (27 is the button, an input)\n"); return 1; }
    sh.sys.gpio.set(line, { direction: "out", value: v });
  }
  sh.sys.onChange?.();
  return 0;
};

export const DEV_COMMANDS: Record<string, Cmd> = {
  gpiodetect, gpioinfo, gpioget, gpioset,
  gcc: gccCmd(false),
  cc: gccCmd(false),
  "aarch64-linux-gnu-gcc": gccCmd(true),
  "qemu-aarch64": qemu,
  scp,
  ssh,
  make,
};

interface NetCtx { peerIp?: string; peerPort?: number; data?: string; i?: number }

/** printf with the program's own arguments, filled in from what happened on the network. */
function fill(m: NetModel, p: { fmt: string; args: string[] }, c: NetCtx) {
  let k = 0;
  return p.fmt.replace(/%-?\d*(?:z|l|ll|h)?([sdiuxc])/g, (spec, t: string) => {
    const a = (p.args[k++] ?? "").toLowerCase();
    let v: string | number;
    if (/ntohs|sin_port/.test(a)) v = c.peerPort ?? m.port;
    else if (/port/.test(a)) v = m.port;
    else if (a === m.sendArg.toLowerCase() && m.sendArg) v = m.send;
    else if (/ip|addr|host|ntoa|ntop/.test(a)) v = c.peerIp ?? m.addr;
    else if (/^(i|k|count|seq)(\s*\+\s*\d+)?$/.test(a)) v = (c.i ?? 0) + Number(/\+\s*(\d+)/.exec(a)?.[1] ?? 0);
    else if (/^(n|len|bytes|got|received|nbytes|r)$/.test(a) || /strlen/.test(a)) v = new TextEncoder().encode(c.data ?? m.send).length;
    else v = c.data ?? "";
    const w = /^%(-?)(\d+)/.exec(spec);
    let str = t === "s" ? String(v) : String(Number(v) || 0);
    if (w) str = w[1] ? str.padEnd(Number(w[2])) : str.padStart(Number(w[2]));
    return str;
  });
}

async function runNet(m: NetModel, sys: LinuxSystem, io: IO): Promise<number> {
  const net = sys.net;
  const me = net.ipFor(sys);
  const say = (list: NetModel["start"], c: NetCtx) => { for (const p of list) io.out(fill(m, p, c)); };
  const fail = (call: string, why: string) => { io.err(`${m.perror[call] ?? call}: ${why}\n`); return 1; };
  const server = m.role.endsWith("server");
  if (server) {
    if (m.port > 0 && m.port < 1024 && !sys.isRoot()) return fail("bind", "Permission denied");
    const proto = m.role.startsWith("udp") ? "udp" : "tcp";
    const pid = sys.nextPid++;
    sys.procs.push({ pid, user: sys.user, cmd: "./server", cpu: 0, mem: 0.2, state: "S" });
    let done = false, n = 0;
    const l = net.listen({
      proto, host: me, ip: m.addr, port: m.port, prog: "server", pid, user: sys.user,
      handle: (msg) => {
        if (done) return "";
        n++;
        say(m.each, { peerIp: msg.fromIp, peerPort: msg.fromPort, data: msg.data, i: n });
        if (!m.loop) done = true;
        return proto === "tcp" ? m.send : "";
      },
    });
    if (l === "in-use") { sys.procs = sys.procs.filter((p) => p.pid !== pid); return fail("bind", "Address already in use"); }
    say(m.start, {});
    const end = Date.now() + 10 * 60 * 1000;
    while (!done && !io.cancelled() && Date.now() < end) await new Promise((r) => setTimeout(r, 40));
    net.close(l);
    sys.procs = sys.procs.filter((p) => p.pid !== pid);
    return io.cancelled() ? 130 : 0;
  }
  const ip = net.resolve(m.addr) ?? m.addr;
  say(m.start, {});
  if (m.role === "tcp-client") {
    const r = await net.tcp(me, ip, m.port, m.send, "client");
    if (!r.ok) return fail("connect", r.error === "refused" ? "Connection refused" : r.error === "unreachable-net" ? "Network is unreachable" : "No route to host");
    say(m.each, { peerIp: ip, data: r.reply });
    return 0;
  }
  for (let i = 0; i < m.repeat; i++) {
    const r = await net.udp(me, ip, m.port, m.send);
    if (r === "unreachable-net") return fail("sendto", "Network is unreachable");
    say(m.each, { peerIp: ip, i, data: m.send });
    if (i < m.repeat - 1 && !(await wait(300, io))) return 130;
  }
  return 0;
}
