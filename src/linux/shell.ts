// A bash-like shell for the simulated system: quoting, $VARS, globs, pipes, > and >>,
// ; && ||, simple for loops, scripts with #!, sudo, and the commands the basic lessons use.

import { LinuxSystem, modeString, type FileNode, type Proc } from "./system";
import { decodeElf, describeElf, DEV_COMMANDS, runProgram } from "./devtools";
import { KMOD_COMMANDS, KMOD_HELP } from "./kmod";
import { BR_COMMANDS } from "./buildroot";
import { YOCTO_COMMANDS } from "./yocto";
import { describeDtb, isDtb } from "./dt";
import { NET_COMMANDS, NET_HELP } from "./netcmds";
import { GIT_COMMANDS } from "./git";
import { arith, Flow, Incomplete, parse, ScriptSyntaxError, testCmd, type Node } from "./script";

export interface IO {
  out: (text: string) => void;
  err: (text: string) => void;
  /** True once the learner pressed Ctrl+C. */
  cancelled: () => boolean;
  /** Output goes to a pipe, a file or $( ), not the screen: ls then lists one name per line, like real ls. */
  piped?: boolean;
}

type Result = number; // exit status
type Cmd = (args: string[], stdin: string, io: IO, sh: Shell) => Promise<Result> | Result;

const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));


/** Expand braces: {1..5} -> 1 2 3 4 5, {a,b}.txt -> a.txt b.txt, file{1..3} -> file1 file2 file3. */
export function expandBraces(word: string): string[] {
  const m = /^(.*?)(?<!\$)\{([^{}]*)\}(.*)$/s.exec(word);
  if (!m) return [word];
  const [, pre, body, post] = m;
  let items: string[] | null = null;
  const r = /^(-?\d+)\.\.(-?\d+)(?:\.\.(-?\d+))?$/.exec(body);
  const rc = /^([a-zA-Z])\.\.([a-zA-Z])$/.exec(body);
  if (r) {
    const a = Number(r[1]), b = Number(r[2]), st = Math.abs(Number(r[3] ?? 1)) || 1;
    const w = r[1].length > 1 && r[1].startsWith("0") ? r[1].length : 0;
    items = [];
    for (let v = a; a <= b ? v <= b : v >= b; v += a <= b ? st : -st) { items.push(w ? String(v).padStart(w, "0") : String(v)); if (items.length > 10000) break; }
  } else if (rc) {
    const a = rc[1].charCodeAt(0), b = rc[2].charCodeAt(0); items = [];
    for (let v = a; a <= b ? v <= b : v >= b; v += a <= b ? 1 : -1) items.push(String.fromCharCode(v));
  } else if (body.includes(",")) items = body.split(",");
  if (!items) return [word];
  return items.flatMap((it) => expandBraces(pre + it + post));
}

const globRe = (p: string, anchorStart: boolean, anchorEnd: boolean, greedy: boolean) =>
  new RegExp((anchorStart ? "^" : "") + p.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, greedy ? ".*" : ".*?").replace(/\?/g, ".") + (anchorEnd ? "$" : ""));

/** ${...}: arrays, defaults, length, case changes, trimming, replacing and slicing. */
export function braceVar(inner: string, env: Record<string, string>): string {
  const count = (n: string) => Number(env[`${n}[#]`] ?? (env[n] !== undefined ? 1 : 0));
  const elems = (n: string) => env[`${n}[#]`] !== undefined ? Array.from({ length: count(n) }, (_, i) => env[`${n}[${i}]`] ?? "") : env[n] !== undefined ? [env[n]] : [];
  let m: RegExpExecArray | null;
  if ((m = /^#(\w+)\[[@*]\]$/.exec(inner))) return String(elems(m[1]).length);
  if ((m = /^!(\w+)\[[@*]\]$/.exec(inner))) return elems(m[1]).map((_, i) => i).join(" ");
  if ((m = /^(\w+)\[[@*]\]$/.exec(inner))) return elems(m[1]).join(" ");
  if ((m = /^(#?)(\w+)\[([^\]]+)\]$/.exec(inner))) {
    const ix = /^\d+$/.test(m[3]) ? Number(m[3]) : /^\w+$/.test(m[3]) ? Number(env[m[3]] ?? 0) : arith(m[3], env);
    const v = elems(m[2])[ix < 0 ? elems(m[2]).length + ix : ix] ?? "";
    return m[1] ? String(v.length) : v;
  }
  if ((m = /^#(\w+)$/.exec(inner))) return String((env[m[1]] ?? "").length);
  if ((m = /^(\w+)(:?)([-=+?])(.*)$/.exec(inner))) {
    const v = env[m[1]]; const set = m[2] ? !!v : v !== undefined;
    if (m[3] === "-") return set ? v! : m[4];
    if (m[3] === "=") { if (!set) env[m[1]] = m[4]; return env[m[1]]; }
    if (m[3] === "+") return set ? m[4] : "";
    return set ? v! : "";
  }
  if ((m = /^(\w+)(\^\^|,,|\^|,)$/.exec(inner))) {
    const v = env[m[1]] ?? "";
    return m[2] === "^^" ? v.toUpperCase() : m[2] === ",," ? v.toLowerCase() : m[2] === "^" ? v.charAt(0).toUpperCase() + v.slice(1) : v.charAt(0).toLowerCase() + v.slice(1);
  }
  if ((m = /^(\w+)(##?|%%?)(.+)$/.exec(inner))) {
    const v = env[m[1]] ?? "", op = m[2], pat = m[3];
    if (op[0] === "#") { const re = globRe(pat, true, false, op === "##"); const x = re.exec(v); return x ? v.slice(x[0].length) : v; }
    for (let k = op === "%%" ? 0 : v.length; op === "%%" ? k <= v.length : k >= 0; k += op === "%%" ? 1 : -1) if (globRe(pat, true, true, true).test(v.slice(k))) return v.slice(0, k);
    return v;
  }
  if ((m = /^(\w+)\/(\/?)([^/]*)\/?(.*)$/.exec(inner))) {
    const v = env[m[1]] ?? ""; const re = globRe(m[3], false, false, true);
    return m[2] ? v.split(re).join(m[4]) : v.replace(re, m[4]);
  }
  if ((m = /^(\w+):\s*(-?\d+)(?::(\d+))?$/.exec(inner))) {
    const v = env[m[1]] ?? ""; const off = Number(m[2]) < 0 ? Math.max(0, v.length + Number(m[2])) : Number(m[2]);
    return m[3] !== undefined ? v.substr(off, Number(m[3])) : v.slice(off);
  }
  return env[inner] ?? "";
}

/** printf FORMAT ARGS: %s %d %i %f %.2f %x %X %o %c %e %5d %-8s %05d %%, and \n \t escapes; the format repeats for extra arguments. */
export function printfFormat(fmt: string, args: string[]): string {
  const esc = (t: string) => t.replace(/\\(n|t|r|\\|a|e|0)/g, (_m, c) => ({ n: "\n", t: "\t", r: "\r", "\\": "\\", a: "", e: "\u001b", 0: "" } as Record<string, string>)[c]);
  let out = "", i = 0;
  do {
    let used = 0;
    out += esc(fmt).replace(/%([-+ 0#]*)(\d+)?(?:\.(\d+))?([sdifxXocebg%])/g, (_m, fl: string, w?: string, pr?: string, t?: string) => {
      if (t === "%") return "%";
      const a = args[i++] ?? ""; used++;
      let v: string;
      const num = () => { const n = Number(a); return Number.isFinite(n) ? n : (/^'/.test(a) ? a.charCodeAt(1) : 0); };
      if (t === "s") v = pr !== undefined ? a.slice(0, Number(pr)) : a;
      else if (t === "c") v = a.charAt(0);
      else if (t === "d" || t === "i") v = String(Math.trunc(num()));
      else if (t === "f") v = num().toFixed(pr !== undefined ? Number(pr) : 6);
      else if (t === "e") v = num().toExponential(pr !== undefined ? Number(pr) : 6).replace(/e([+-])(\d)$/, "e$10$2");
      else if (t === "g") v = String(Number(num().toPrecision(pr !== undefined ? Number(pr) || 1 : 6)));
      else if (t === "x") v = (Math.trunc(num()) >>> 0).toString(16);
      else if (t === "X") v = (Math.trunc(num()) >>> 0).toString(16).toUpperCase();
      else v = (Math.trunc(num()) >>> 0).toString(8);
      if (fl.includes("+") && /[dif]/.test(t!) && num() >= 0) v = "+" + v;
      const width = Number(w ?? 0);
      if (v.length < width) {
        if (fl.includes("-")) v = v.padEnd(width);
        else if (fl.includes("0") && t !== "s") { const neg = v.startsWith("-") || v.startsWith("+"); v = neg ? v[0] + v.slice(1).padStart(width - 1, "0") : v.padStart(width, "0"); }
        else v = v.padStart(width);
      }
      return v;
    });
    if (!used) break;
  } while (i < args.length);
  return out;
}

/** Arithmetic statements for (( )) and for ((;;)): i++, i--, ++i, x+=2, x=y*3, comma lists. Returns the last value. */
export function arithStmt(expr: string, env: Record<string, string>): number {
  let last = 0;
  for (const part of expr.split(",").map((x) => x.trim()).filter(Boolean)) {
    let m: RegExpExecArray | null;
    if ((m = /^(\w+)\s*(\+\+|--)$/.exec(part))) { last = Number(env[m[1]] ?? 0); env[m[1]] = String(last + (m[2] === "++" ? 1 : -1)); continue; }
    if ((m = /^(\+\+|--)\s*(\w+)$/.exec(part))) { last = Number(env[m[2]] ?? 0) + (m[1] === "++" ? 1 : -1); env[m[2]] = String(last); continue; }
    if ((m = /^(\w+)\s*([-+*/%]?)=(?!=)\s*(.+)$/.exec(part))) {
      const r = arith(m[3], env), cur = Number(env[m[1]] ?? 0);
      last = m[2] === "+" ? cur + r : m[2] === "-" ? cur - r : m[2] === "*" ? cur * r : m[2] === "/" ? Math.trunc(cur / r) : m[2] === "%" ? cur % r : r;
      env[m[1]] = String(last); continue;
    }
    last = arith(part, env);
  }
  return last;
}

/** Spot the usual beginner slips in if/while lines and say exactly what to change. */
export function lintLine(line: string): string | null {
  const t = line.replace(/'[^']*'|"[^"]*"/g, '""');
  if (/(^|[\s;])(if|elif|while|until)\[/.test(t)) return "put a space between the keyword and [, like: if [ $t -gt 70 ]";
  if (/(^|[\s;])\[\[?[^\s\[]/.test(t)) return "put a space after [, like: [ $t -gt 70 ]";
  if (/\[\s[^\]]*[^\s\]]\](?!\])/.test(t)) return "put a space before ], like: [ $t -gt 70 ]";
  if (/\]\s+then\b/.test(t)) return "on one line, then needs a ; before it: if [ ... ]; then ...; fi";
  if (/\)\s+do\b|\]\s+do\b/.test(t)) return "on one line, do needs a ; before it: while [ ... ]; do ...; done";
  if (/\bif\b/.test(t) && !/\bfi\b/.test(t) && !/\n/.test(t) && /\bthen\b/.test(t)) return "every if ends with fi";
  if (/(^|\s)then\s+[A-Z]+\s*(;|$)/.test(t)) return "after then, write a command, for example: then echo HOT";
  if (/\sthen\s/.test(t) && !/\b(if|elif)\b/.test(t)) return "\"then\" in a lesson hint means \"next\". Run each command on its own line: type the first, press Enter, then type the next";
  return null;
}

/** Split a command line at ; && || that are outside quotes, $( ), backticks and [[ ]]. */
function splitTop(line: string): { text: string; how: ";" | "&&" | "||" }[] {
  const out: { text: string; how: ";" | "&&" | "||" }[] = [];
  let cur = "", how: ";" | "&&" | "||" = ";", q: string | null = null, depth = 0, tick = false, dbl = 0;
  for (let i = 0; i < line.length; i++) {
    const c = line[i];
    if (q) { cur += c; if (c === "\\" && q === '"') { cur += line[++i] ?? ""; continue; } if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; cur += c; continue; }
    if (c === "\\") { cur += c + (line[++i] ?? ""); continue; }
    if (c === "`") { tick = !tick; cur += c; continue; }
    if (c === "(") depth++;
    if (c === ")") depth = Math.max(0, depth - 1);
    if (line.startsWith("[[", i) && /^\s*$|[\s;&|]$/.test(cur.slice(-1) || " ")) dbl++;
    if (line.startsWith("]]", i) && dbl) dbl--;
    if (!tick && depth === 0 && dbl === 0) {
      const two = line.slice(i, i + 2);
      if (two === "&&" || two === "||") { out.push({ text: cur, how }); how = two; cur = ""; i++; continue; }
      if (c === ";" && line[i + 1] !== ";") { out.push({ text: cur, how }); how = ";"; cur = ""; continue; }
    }
    cur += c;
  }
  out.push({ text: cur, how });
  return out.filter((p) => p.text.trim());
}

/** Split a line into words, keeping quotes together. Returns null when a quote is left open. */
export function tokenize(line: string, env: Record<string, string>, status: number): string[] | null {
  const out: string[] = [];
  let cur = "", has = false, i = 0;
  const expand = (s: string, j: number): [string, number] => {
    if (s[j + 1] === "?") return [String(status), j + 2];
    if (s[j + 1] === "$") return [env["$"] ?? "785", j + 2];
    if (/[0-9#@*]/.test(s[j + 1] ?? "")) return [env[s[j + 1] === "*" ? "@" : s[j + 1]] ?? "", j + 2];
    if (s[j + 1] === "{") {
      const e = s.indexOf("}", j); const inner = s.slice(j + 2, e);
      return [braceVar(inner, env), e + 1];
    }
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(j + 1));
    if (!m) return ["$", j + 1];
    return [env[m[0]] ?? "", j + 1 + m[0].length];
  };
  while (i < line.length) {
    const c = line[i];
    if (c === "'") { const e = line.indexOf("'", i + 1); if (e < 0) return null; cur += line.slice(i + 1, e); has = true; i = e + 1; continue; }
    if (c === '"') {
      // "${arr[@]}" gives one word per element
      const am = /^"\$\{(\w+)\[@\]\}"/.exec(line.slice(i));
      if (am && !has) {
        const n = Number(env[`${am[1]}[#]`] ?? 0);
        for (let k = 0; k < n; k++) out.push(env[`${am[1]}[${k}]`] ?? "");
        i += am[0].length; continue;
      }
      let j = i + 1; has = true;
      while (j < line.length && line[j] !== '"') {
        // Inside double quotes a backslash only escapes $ ` " and \ (so "\n" stays \n for printf and echo -e)
        if (line[j] === "\\" && j + 1 < line.length) { cur += "$`\"\\".includes(line[j + 1]) ? line[j + 1] : "\\" + line[j + 1]; j += 2; continue; }
        if (line[j] === "$") { const [v, n] = expand(line, j); cur += v; j = n; continue; }
        cur += line[j]; j++;
      }
      if (j >= line.length) return null;
      i = j + 1; continue;
    }
    if (c === "\\" && i + 1 < line.length) { cur += line[i + 1]; has = true; i += 2; continue; }
    if (c === "$") {
      const [v, n] = expand(line, i); i = n;
      // Unquoted expansions split into words at spaces, as in bash: for w in $list
      const parts = v.split(/[ \t\n]+/);
      if (parts.length === 1) { cur += v; if (v !== "") has = true; continue; }
      parts.forEach((pt, k) => {
        if (k > 0) { if (has) out.push(cur); cur = ""; has = false; }
        if (pt) { cur += pt; has = true; }
      });
      continue;
    }
    if (c === " " || c === "\t" || c === "\n") { if (has) { out.push(cur); cur = ""; has = false; } i++; continue; }
    if (c === "2" && !has && line[i + 1] === ">") {
      if (line.startsWith("2>&1", i)) { out.push("\u00002>&1"); i += 4; continue; }
      out.push("\u00002>"); i += 2; continue;
    }
    if (c === "&" && line[i + 1] === ">") { out.push("\u0000&>"); i += 2; continue; }
    if ("|;&<>".includes(c)) {
      if (has) { out.push(cur); cur = ""; has = false; }
      const two = line.slice(i, i + 2);
      if (two === "&&" || two === "||" || two === ">>") { out.push(`\u0000${two}`); i += 2; } else { out.push(`\u0000${c}`); i++; }
      continue;
    }
    if (c === "#" && !has) break;
    cur += c; has = true; i++;
  }
  if (has) out.push(cur);
  return out;
}
const isOp = (t: string) => t.startsWith("\u0000");
const op = (t: string) => t.slice(1);

export class Shell {
  sys: LinuxSystem;
  commands: Record<string, Cmd>;
  aliases: Record<string, string> = { ll: "ls -l" };
  /** Every command line the learner ran, with its exit status (lessons check these). */
  log: { line: string; status: number; out: string }[] = [];

  /** trap handlers set in the running script: signal name -> command. */
  traps = new Map<string, string>();
  /** Things the learner did outside the terminal (in the simulators), for lesson checks. */
  events = new Set<string>();
  /** Shell functions the learner defined: name() { ... } */
  functions = new Map<string, Node[]>();
  /** Lines waiting for read, while a loop is fed from a file or a pipe. */
  stdinLines: string[] | null = null;
  /** How deep we are inside scripts and functions (0 = typing at the prompt). */
  depth = 0;
  /** Opens the page's text editor for nano; resolves with the new text, or null if closed without saving. */
  editor: ((path: string, text: string) => Promise<string | null>) | null = null;

  constructor(sys = new LinuxSystem()) {
    this.sys = sys;
    this.commands = { ...COMMANDS, ...DEV_COMMANDS, ...NET_COMMANDS, ...GIT_COMMANDS, ...KMOD_COMMANDS, ...BR_COMMANDS, ...YOCTO_COMMANDS };
  }

  /** On a small image (Buildroot in QEMU) only these commands exist: BusyBox applets and what was installed. */
  allowed: Set<string> | null = null;

  private boardShell: Shell | null = null;
  /** The board this PC can reach over the network (scp, ssh). Made the first time it is needed. */
  /** A fresh machine for a CI run (GitHub's runner): a clean x86 PC with the cross compiler. */
  newRunner(): Shell {
    const s = new Shell(new LinuxSystem("pc"));
    s.sys.hostname = "fv-az512-77";
    return s;
  }

  get board(): Shell {
    if (!this.boardShell) {
      this.boardShell = new Shell(new LinuxSystem("board", this.sys.net));
      this.boardShell.sys.onChange = this.onBoardChange;
    }
    return this.boardShell;
  }
  /** Redraws the board's LED when a program on the board changes it. */
  onBoardChange: (() => void) | null = null;
  /** While logged in with ssh, every line goes to this shell instead. */
  session: Shell | null = null;

  prompt(): string {
    if (this.session) return this.session.prompt();
    const s = this.sys;
    if (s.ps1) return s.ps1;
    const home = s.env.HOME;
    const where = s.cwd === home ? "~" : s.cwd.startsWith(home + "/") ? "~" + s.cwd.slice(home.length) : s.cwd;
    return `${s.user}@${s.hostname}:${where}${s.isRoot() ? "#" : "$"} `;
  }

  /** Run one line the learner typed. */
  async run(line: string, io: IO): Promise<number> {
    if (this.session) {
      const t = line.trim();
      let st: number;
      let seen = "";
      const tee: IO = { ...io, out: (x) => { if (seen.length < 4000) seen += x; io.out(x); } };
      const guest = this.session.sys.qemu;
      if (guest && /^(poweroff|halt|reboot|exit|logout)(\s|$)/.test(t)) {
        io.out(t.startsWith("exit") || t.startsWith("logout") ? "(On this console, exit would only log you out and show the login prompt again. Shutting down instead.)\n" : "");
        io.out("Stopping network: OK\nStopping klogd: OK\nStopping syslogd: OK\numount: devtmpfs busy - remounted read-only\nThe system is going down NOW!\nSent SIGTERM to all processes\nSent SIGKILL to all processes\nRequesting system poweroff\n[   42.118734] reboot: Power down\n(QEMU stopped. You're back on the PC.)\n");
        this.session = null; st = 0; this.events.add("br-poweroff");
      } else if (t === "exit" || t === "logout") { io.out(`logout\nConnection to ${this.session.sys.hostname} closed.\n`); this.session = null; st = 0; }
      else st = await this.session.run(line, tee);
      if (t) this.log.push({ line: `[${guest ? "qemu" : "board"}] ${t}`, status: st, out: seen });
      return st;
    }
    const flat = flattenCommand(line);
    if (line.trim()) this.sys.history.push(line.includes("\n") ? flat : line);
    let status: number;
    let seen = "";
    const outer = io;
    io = { ...outer, out: (t) => { if (seen.length < 4000) seen += t; outer.out(t); } };
    try {
      status = await this.execNodes(parse(line), io);
    } catch (e) {
      if (e instanceof Flow) status = e.code;
      else if (e instanceof Incomplete) { io.err("bash: syntax error: unexpected end of input (an if, while or for is missing its fi or done)\n"); status = 2; }
      else if (e instanceof ScriptSyntaxError) { io.err(`bash: ${e.message}\n`); status = 2; }
      else throw e;
    }
    if (status !== 0 && status !== 130) { const h = lintLine(line); if (h) io.err(`(Hint: ${h})\n`); }
    this.sys.lastStatus = status;
    if (line.trim()) this.log.push({ line: flat, status, out: seen });
    return status;
  }

  /** True when the text stops in the middle of an if, while, for or function: the terminal shows "> " and waits for more. */
  needsMore(text: string): boolean {
    try { parse(text); return false; } catch (e) { return e instanceof Incomplete; }
  }

  /** Run parsed script nodes. */
  async execNodes(nodes: Node[], io: IO): Promise<number> {
    let st = this.sys.lastStatus;
    for (const n of nodes) {
      if (io.cancelled()) throw new Flow("exit", 130);
      if (n.k === "cmd") st = await this.runCmd(n.line, io);
      else if (n.k === "func") { this.functions.set(n.name, n.body); st = 0; }
      else if (n.k === "if") {
        st = 0;
        let hit = false;
        for (const arm of n.arms) {
          if ((await this.execNodes(arm.cond, io)) === 0) { st = await this.execNodes(arm.body, io); hit = true; break; }
        }
        if (!hit && n.els) st = await this.execNodes(n.els, io);
        else if (!hit) st = 0;
      } else if (n.k === "cfor") {
        st = 0;
        try { if (n.init) arithStmt(n.init, this.sys.env); } catch (e) { io.err(`bash: for: ${(e as Error).message}\n`); return 1; }
        for (let count = 0; ; count++) {
          if (io.cancelled()) throw new Flow("exit", 130);
          if (count % 20 === 19) await sleepMs(0);
          if (count > 20000) { io.err("bash: stopped a loop that ran 20000 times (is the condition ever false?)\n"); throw new Flow("exit", 1); }
          if (n.cond && arithStmt(n.cond, this.sys.env) === 0) break;
          try { st = await this.execNodes(n.body, io); } catch (e) {
            if (e instanceof Flow && e.kind === "break") break;
            if (!(e instanceof Flow && e.kind === "continue")) throw e;
          }
          if (n.step) arithStmt(n.step, this.sys.env);
        }
      } else if (n.k === "loop" && n.input) {
        // Feed lines to read: from a file (done < file) or a command (cmd | while read)
        let text = "";
        if (n.input.file) {
          const f = this.sys.find(this.sys.resolve(n.input.file));
          if (!f || f.kind === "dir") { io.err(`bash: ${n.input.file}: No such file or directory\n`); st = 1; this.sys.lastStatus = st; continue; }
          text = f.read ? f.read() : f.content;
        } else {
          await this.runCmd(n.input.cmd!, { ...io, out: (t) => { text += t; } });
        }
        const saved = this.stdinLines;
        this.stdinLines = text.replace(/\n$/, "").split("\n").filter((l, k, a) => l !== "" || k < a.length - 1);
        if (!text) this.stdinLines = [];
        try { st = await this.execNodes([{ ...n, input: undefined }], io); } finally { this.stdinLines = saved; }
      } else if (n.k === "loop") {
        st = 0;
        for (let count = 0; ; count++) {
          if (io.cancelled()) throw new Flow("exit", 130);
          if (count % 20 === 19) await sleepMs(0); // let the page breathe (and Ctrl+C work) in tight loops
          if (count > 20000) { io.err("bash: stopped a loop that ran 20000 times (is the condition ever false?)\n"); throw new Flow("exit", 1); }
          const c = await this.execNodes(n.cond, io);
          if ((c === 0) === n.until) break;
          try { st = await this.execNodes(n.body, io); } catch (e) {
            if (e instanceof Flow && e.kind === "break") break;
            if (e instanceof Flow && e.kind === "continue") continue;
            throw e;
          }
        }
      } else if (n.k === "case") {
        st = 0;
        const word = (tokenize(await this.substitute(n.word, io), this.sys.env, this.sys.lastStatus) ?? []).join(" ");
        arms: for (const arm of n.arms) {
          for (const p of arm.pats) {
            const pat = (tokenize(await this.substitute(p, io), this.sys.env, this.sys.lastStatus) ?? [""]).join(" ");
            const re = new RegExp("^" + pat.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, "[\\s\\S]*").replace(/\?/g, "[\\s\\S]") + "$");
            if (re.test(word)) { st = await this.execNodes(arm.body, io); break arms; }
          }
        }
      } else if (n.k === "for") {
        st = 0;
        const items = (tokenize(await this.substitute(n.items, io), this.sys.env, this.sys.lastStatus) ?? []).flatMap((x) => expandBraces(x)).flatMap((x) => this.glob(x));
        const list = n.items === '"$@"' ? (this.sys.env["@"] ?? "").split(" ").filter(Boolean) : items;
        for (const it of list) {
          if (io.cancelled()) throw new Flow("exit", 130);
          this.sys.env[n.v] = it;
          try { st = await this.execNodes(n.body, io); } catch (e) {
            if (e instanceof Flow && e.kind === "break") break;
            if (e instanceof Flow && e.kind === "continue") continue;
            throw e;
          }
        }
      }
      this.sys.lastStatus = st;
    }
    return st;
  }

  /** One command line: $(( )) and $( ) first, then the usual ; && || | handling. */
  async runCmd(line: string, io: IO): Promise<number> {
    const ar = /^\s*(!\s+)?\(\((.*)\)\)\s*$/s.exec(line);
    if (ar) {
      let v: number;
      try { v = arithStmt(ar[2], this.sys.env); } catch (e) { io.err(`bash: ((: ${(e as Error).message}\n`); return 1; }
      const st = v !== 0 ? 0 : 1;
      return ar[1] ? 1 - st : st;
    }
    const arr = /^\s*([A-Za-z_]\w*)(\+?)=\((.*)\)\s*$/s.exec(line);
    if (arr) {
      const env = this.sys.env;
      const items = (tokenize(await this.substitute(arr[3], io), env, this.sys.lastStatus) ?? []).flatMap((w) => expandBraces(w)).flatMap((w) => this.glob(w));
      const start = arr[2] ? Number(env[`${arr[1]}[#]`] ?? 0) : 0;
      if (!arr[2]) for (const k of Object.keys(env)) if (k.startsWith(arr[1] + "[")) delete env[k];
      items.forEach((v, k) => { env[`${arr[1]}[${start + k}]`] = v; });
      env[`${arr[1]}[#]`] = String(start + items.length);
      env[arr[1]] = env[`${arr[1]}[0]`] ?? "";
      return 0;
    }
    const el = /^\s*([A-Za-z_]\w*)\[([^\]]+)\]=(.*)$/.exec(line);
    if (el) {
      const env = this.sys.env;
      const ix = /^\d+$/.test(el[2]) ? Number(el[2]) : arith(el[2], env);
      env[`${el[1]}[${ix}]`] = (tokenize(await this.substitute(el[3], io), env, this.sys.lastStatus) ?? []).join(" ");
      env[`${el[1]}[#]`] = String(Math.max(Number(env[`${el[1]}[#]`] ?? 0), ix + 1));
      if (ix === 0) env[el[1]] = env[`${el[1]}[0]`];
      return 0;
    }
    // Split on ; && || first, so $( ) in a later part sees what earlier parts did (cd dir && echo $(pwd)).
    const parts = splitTop(line);
    if (parts.length > 1) {
      let st = this.sys.lastStatus;
      for (const { text, how } of parts) {
        if (how === "&&" && st !== 0) continue;
        if (how === "||" && st === 0) continue;
        st = await this.runCmd(text, io);
        this.sys.lastStatus = st;
      }
      return st;
    }
    let l: string;
    try { l = await this.substitute(line, io); } catch (e) {
      if (e instanceof Flow) throw e;
      io.err(`bash: ${(e as Error).message}\n`); return 1;
    }
    return this.runLine(l, io);
  }

  /** Replace $(( expr )) with its value and $( cmd ) or `cmd` with the command's output. */
  async substitute(line: string, io: IO): Promise<string> {
    let out = "", q: string | null = null;
    for (let i = 0; i < line.length; i++) {
      const c = line[i];
      if (q === "'") { out += c; if (c === "'") q = null; continue; }
      if (c === "'" && !q) { q = "'"; out += c; continue; }
      if (c === '"') { q = q === '"' ? null : '"'; out += c; continue; }
      if (c === "\\") { out += c + (line[i + 1] ?? ""); i++; continue; }
      if (c === "$" && line.startsWith("((", i + 1)) {
        let d = 0, j = i + 1;
        for (; j < line.length; j++) { if (line[j] === "(") d++; else if (line[j] === ")") { d--; if (d === 0) break; } }
        const inner = line.slice(i + 3, j - 1);
        out += String(arith(inner, this.sys.env));
        i = j; continue;
      }
      if ((c === "$" && line[i + 1] === "(") || c === "`") {
        let j: number, inner: string;
        if (c === "`") { j = line.indexOf("`", i + 1); if (j < 0) throw new Error("unexpected end of line: a ` was not closed"); inner = line.slice(i + 1, j); }
        else {
          let d = 0; j = i + 1;
          for (; j < line.length; j++) { if (line[j] === "(") d++; else if (line[j] === ")") { d--; if (d === 0) break; } }
          if (j >= line.length) throw new Error("unexpected end of line: a $( was not closed");
          inner = line.slice(i + 2, j);
        }
        let buf = "";
        const saved = this.sys.lastStatus;
        await this.execNodes(parse(inner), { out: (t) => { buf += t; }, err: io.err, cancelled: io.cancelled, piped: true });
        this.sys.lastStatus = saved;
        // The output is data, not shell syntax: quotes, $ and ; in it must stay plain characters.
        const text = buf.replace(/\n+$/, "");
        const dq = text.replace(/(["\\$`])/g, "\\$1");
        // In NAME=$(...) bash keeps the output as one value, spaces and newlines included.
        if (q === '"') out += dq;
        else if (/(^|[\s;&|])[A-Za-z_]\w*(\[[^\]]*\])?\+?=[^\s]*$/.test(out)) out += `"${dq}"`;
        else out += text.replace(/(["'\\$`|&;<>(){}])/g, "\\$1");
        i = j; continue;
      }
      out += c;
    }
    return out;
  }

  /** Run a function or script body with its own $1 $2 ... $# $@. */
  async withArgs(name: string, args: string[], body: () => Promise<number>): Promise<number> {
    const env = this.sys.env;
    const keys = ["0", "#", "@", ...Array.from({ length: 10 }, (_, i) => String(i + 1))];
    const saved = Object.fromEntries(keys.map((k) => [k, env[k]]));
    for (const k of keys) delete env[k];
    env["0"] = name; env["#"] = String(args.length); env["@"] = args.join(" ");
    args.forEach((a, i) => { env[String(i + 1)] = a; });
    this.depth++;
    try {
      return await body();
    } catch (e) {
      if (e instanceof Flow && (e.kind === "return" || e.kind === "exit")) return e.code;
      if (e instanceof Flow) return 0;
      throw e;
    } finally {
      this.depth--;
      for (const k of keys) { if (saved[k] === undefined) delete env[k]; else env[k] = saved[k]!; }
    }
  }

  async runLine(line: string, io: IO): Promise<number> {
    const toks = tokenize(line, this.sys.env, this.sys.lastStatus);
    if (!toks) { io.err("bash: unexpected end of line: a quote was not closed\n"); return 2; }
    let status = 0;
    let seg: string[] = [];
    let mode = ";";
    const flush = async () => {
      if (!seg.length) return;
      if (mode === "&&" && status !== 0) { seg = []; return; }
      if (mode === "||" && status === 0) { seg = []; return; }
      const neg = seg[0] === "!" && seg.length > 1;
      status = await this.pipeline(neg ? seg.slice(1) : seg, io);
      if (neg) status = status === 0 ? 1 : 0;
      seg = [];
    };
    for (const t of toks) {
      const inBrackets = seg.includes("[[") && !seg.includes("]]");
      if (inBrackets && isOp(t) && (op(t) === "&&" || op(t) === "||")) { seg.push(op(t)); continue; }
      if (isOp(t) && [";", "&&", "||", "&"].includes(op(t))) { await flush(); mode = op(t) === "&" ? ";" : op(t); continue; }
      seg.push(t);
    }
    await flush();
    return status;
  }

  private async pipeline(toks: string[], io: IO): Promise<number> {
    const stages: string[][] = [[]];
    for (const t of toks) { if (isOp(t) && op(t) === "|") stages.push([]); else stages[stages.length - 1].push(t); }
    let input = "";
    let status = 0;
    for (let i = 0; i < stages.length; i++) {
      const last = i === stages.length - 1;
      let buf = "";
      const stageIO: IO = last ? io : { out: (t) => { buf += t; }, err: io.err, cancelled: io.cancelled, piped: true };
      status = await this.simple(stages[i], input, stageIO);
      input = buf;
    }
    return status;
  }

  /** Expand * and ? against the file system; a pattern that matches nothing stays as typed. */
  glob(word: string): string[] {
    if (!/[*?]/.test(word)) return [word];
    const abs = word.startsWith("/");
    const dirPart = word.includes("/") ? word.slice(0, word.lastIndexOf("/") + 1) : "";
    const pat = word.slice(dirPart.length);
    const d = this.sys.find(this.sys.resolve(dirPart || "."));
    if (!d || d.kind !== "dir") return [word];
    const re = new RegExp("^" + pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$");
    const hits = [...d.children.keys()].filter((n) => re.test(n) && (pat.startsWith(".") || !n.startsWith("."))).sort();
    void abs;
    return hits.length ? hits.map((h) => dirPart + h) : [word];
  }

  private async simple(toks: string[], stdin: string, io: IO): Promise<number> {
    let words: string[] = [];
    let redirect: { file: string; append: boolean } | null = null;
    let inFile: string | null = null;
    let errFile: string | null = null;
    let errToOut = false;
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (isOp(t) && (op(t) === ">" || op(t) === ">>")) {
        const f = toks[i + 1];
        if (!f || isOp(f)) { io.err("bash: syntax error near unexpected token `newline'\n"); return 2; }
        redirect = { file: f, append: op(t) === ">>" }; i++; continue;
      }
      if (isOp(t) && op(t) === "<") { inFile = toks[i + 1]; i++; continue; }
      if (isOp(t) && op(t) === "2>&1") { errToOut = true; continue; }
      if (isOp(t) && (op(t) === "2>" || op(t) === "&>")) {
        const f = toks[i + 1];
        if (!f || isOp(f)) { io.err("bash: syntax error near unexpected token `newline'\n"); return 2; }
        errFile = f; if (op(t) === "&>") redirect = { file: f, append: false };
        i++; continue;
      }
      for (const b of isOp(t) ? [t] : expandBraces(t)) words.push(...this.glob(b));
    }
    // VAR=value cmd ...: the variable is set only while cmd runs
    if (words.length > 1 && /^[A-Za-z_]\w*=/.test(words[0])) {
      const pre: [string, string][] = [];
      while (words.length > 1 && /^[A-Za-z_]\w*=/.test(words[0])) { const w = words.shift()!; pre.push([w.slice(0, w.indexOf("=")), w.slice(w.indexOf("=") + 1)]); }
      const saved = pre.map(([k]) => [k, this.sys.env[k]] as const);
      for (const [k, v] of pre) this.sys.env[k] = v;
      try { return await this.simple(words, stdin, io); }
      finally { for (const [k, v] of saved) { if (v === undefined) delete this.sys.env[k]; else this.sys.env[k] = v; } }
    }
    // VAR=value
    if (words.length === 1 && /^[A-Za-z_]\w*=/.test(words[0])) {
      const k = words[0].slice(0, words[0].indexOf("="));
      this.sys.env[k] = words[0].slice(k.length + 1);
      return 0;
    }
    if (!words.length) return 0;
    if (this.aliases[words[0]]) words = [...(tokenize(this.aliases[words[0]], this.sys.env, 0) ?? []), ...words.slice(1)];
    if (inFile) {
      const n = this.sys.find(this.sys.resolve(inFile));
      if (!n || n.kind === "dir") { io.err(`bash: ${inFile}: No such file or directory\n`); return 1; }
      stdin = n.read ? n.read() : n.content;
    }
    let captured = "", errText = "";
    const outFn = redirect ? (t: string) => { captured += t; } : io.out;
    const errFn = errFile ? (t: string) => { errText += t; } : errToOut ? outFn : io.err;
    const runIO: IO = { out: outFn, err: errFn, cancelled: io.cancelled, piped: !!redirect || io.piped };
    const status = await this.exec(words, stdin, runIO);
    let st = status;
    if (redirect && this.sys.resolve(redirect.file) !== "/dev/null") {
      const err = this.writeFile(redirect.file, captured, redirect.append);
      // A device refusing the data is the command's own error (echo: write error), so it follows 2>.
      if (err && err.startsWith("write error")) { errFn(`bash: ${words[0]}: ${err}\n`); st = 1; }
      else if (err) { io.err(`bash: ${redirect.file}: ${err}\n`); return 1; }
    }
    if (errFile && errFile !== redirect?.file && this.sys.resolve(errFile) !== "/dev/null") {
      const err = this.writeFile(errFile, errText, false);
      if (err) { io.err(`bash: ${errFile}: ${err}\n`); return 1; }
    }
    return st;
  }

  /** Write (or append to) a file, as a redirection would. Returns an error, or null. */
  writeFile(path: string, text: string, append: boolean): string | null {
    const s = this.sys;
    const abs = s.resolve(path);
    const n = s.find(abs);
    if (n) {
      if (n.kind === "dir") return "Is a directory";
      if (!s.can(n, "w")) return "Permission denied";
      if (n.write) return n.write(text);
      n.content = append ? n.content + text : text;
      n.mtime = new Date();
      return null;
    }
    const { parent, name } = s.parentOf(abs);
    if (!parent || parent.kind !== "dir") return "No such file or directory";
    if (!s.can(parent, "w")) return "Permission denied";
    s.writeNew(abs, text, 0o644, s.user);
    void name;
    return null;
  }

  async exec(words: string[], stdin: string, io: IO): Promise<number> {
    const [name, ...args] = words;
    const s = this.sys;
    if (name.includes("/")) return this.runScript(name, args, io);
    const fn = this.functions.get(name);
    if (fn) return this.withArgs(name, args, () => this.execNodes(fn, io));
    if (this.allowed && !this.allowed.has(name)) { io.err(`-sh: ${name}: not found\n(This small Linux only has BusyBox and the packages that were built into its image.)\n`); return 127; }
    let c = this.commands[name];
    if (!c && this.allowed) {
      // A program installed in the image (like your own package): run it from PATH.
      for (const dir of (s.env.PATH ?? "").split(":")) {
        const f = s.find(`${dir}/${name}`);
        if (f && f.kind === "file") { const p = `${dir}/${name}`; c = () => this.runScript(p, args, io); break; }
      }
    }
    if (!c) {
      // "pin = 17" is a variable with spaces, not a typo for ping: say that instead.
      if (args[0] === "=" || args[0]?.startsWith("=")) { io.err(`${name}: command not found\n(To set a variable, write ${name}=${args.join("").replace(/^=/, "")} with no spaces around =.)\n`); return 127; }
      const near = Object.keys(this.commands).find((k) => lev(k, name) === 1);
      io.err(`${name}: command not found${near ? `. Did you mean '${near}'?` : ""}\n`);
      return 127;
    }
    void s;
    try {
      return await c(args, stdin, io, this);
    } catch (e) {
      if (e instanceof Flow) throw e;
      io.err(`${name}: ${(e as Error).message}\n`);
      return 1;
    }
  }

  /** ./script.sh: needs the x permission, then runs its lines. */
  async runScript(path: string, args: string[], io: IO): Promise<number> {
    const s = this.sys;
    const n = s.find(s.resolve(path));
    if (!n) { io.err(`bash: ${path}: No such file or directory\n`); return 127; }
    if (n.kind === "dir") { io.err(`bash: ${path}: Is a directory\n`); return 126; }
    if (!s.can(n, "x")) { io.err(`bash: ${path}: Permission denied\n(Hint: a script needs the execute permission. Try: chmod +x ${path})\n`); return 126; }
    const elf = decodeElf(n.content);
    if (n.content.includes("# BR2-START-QEMU")) return this.commands.__br_start_qemu([path], "", io, this);
    if (n.content.includes("# BR2-UTILS-CONFIG")) return this.commands.__br_config([path, ...args], "", io, this);
    if (elf) {
      if (elf.arch !== s.arch) {
        io.err(`bash: ${path}: cannot execute binary file: Exec format error\n(This program was built for ${elf.arch === "aarch64" ? "ARM (aarch64)" : "x86-64"}, but this computer is ${s.arch === "aarch64" ? "ARM (aarch64)" : "x86-64"}.)\n`);
        return 126;
      }
      return runProgram(elf, s, io, args);
    }
    if (/^\u007fELF (?!.*segv)/.test(n.content) && s.qemu) { io.out(`(${n.name} is installed in your image. The practice lab doesn't run this program, but it's really there: see ls -l ${path}.)\n`); return 0; }
    if (n.content.startsWith("\u007fELF")) {
      // A compiled program. The only one here is the segfault demo.
      const pid = s.nextPid++;
      io.out("writing through p...\n");
      io.err("Segmentation fault (core dumped)\n");
      s.dmesg.push(`[${s.uptime().toFixed(6).padStart(12)}] ${n.name}[${pid}]: segfault at 0 ip 0000aaaab2c10754 sp 0000ffffe3a1c9e0 error 6 in ${n.name}[aaaab2c10000+1000]`);
      return 139;
    }
    return this.runText(n.content, args, io, path);
  }

  async runText(text: string, args: string[], io: IO, name = "script"): Promise<number> {
    let nodes: Node[];
    try { nodes = parse(text); } catch (e) {
      if (e instanceof Incomplete) { io.err(`${name}: syntax error: unexpected end of file (an if, while or for is missing its fi or done)\n`); return 2; }
      if (e instanceof ScriptSyntaxError) { io.err(`${name}: ${e.message}\n`); return 2; }
      throw e;
    }
    const savedTraps = this.traps;
    this.traps = new Map();
    let st = await this.withArgs(name, args, () => this.execNodes(nodes, io));
    const calm: IO = { ...io, cancelled: () => false };
    if (st === 130 && this.traps.has("INT")) {
      this.sys.signals.push({ pid: 0, sig: "INT-trapped" });
      st = await this.withArgs(name, args, () => this.execNodes(parse(this.traps.get("INT")!), calm));
    }
    if (this.traps.has("EXIT")) await this.withArgs(name, args, () => this.execNodes(parse(this.traps.get("EXIT")!), calm));
    this.traps = savedTraps;
    return st;
  }

  complete(line: string): string[] {
    const words = line.split(/\s+/);
    const last = words[words.length - 1] ?? "";
    if (words.length === 1) return Object.keys(this.commands).filter((c) => c.startsWith(last) && /^[a-z][a-z0-9]*$/.test(c)).sort();
    const dirPart = last.includes("/") ? last.slice(0, last.lastIndexOf("/") + 1) : "";
    const d = this.sys.find(this.sys.resolve(dirPart || "."));
    if (!d || d.kind !== "dir") return [];
    const base = last.slice(dirPart.length);
    return [...d.children.values()].filter((c) => c.name.startsWith(base) && (base.startsWith(".") || !c.name.startsWith("."))).map((c) => dirPart + c.name + (c.kind === "dir" ? "/" : "")).sort();
  }
}

function lev(a: string, b: string): number {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)]);
  for (let j = 1; j <= b.length; j++) d[0][j] = j;
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
  return d[a.length][b.length];
}

// ------------------------------------------------------------------ commands

const flags = (args: string[]) => {
  const f = new Set<string>(); const rest: string[] = [];
  for (const a of args) { if (/^-[A-Za-z]+$/.test(a)) for (const c of a.slice(1)) f.add(c); else rest.push(a); }
  return { f, rest };
};
const readNode = (sh: Shell, path: string, io: IO, cmd: string): string | null => {
  const s = sh.sys; const n = s.find(s.resolve(path));
  if (!n) { io.err(`${cmd}: ${path}: No such file or directory\n`); return null; }
  if (n.kind === "dir") { io.err(`${cmd}: ${path}: Is a directory\n`); return null; }
  if (!s.can(n, "r")) { io.err(`${cmd}: ${path}: Permission denied\n`); return null; }
  return n.read ? n.read() : n.content;
};
const inputs = (sh: Shell, files: string[], stdin: string, io: IO, cmd: string): string | null => {
  if (!files.length) return stdin;
  let all = "";
  for (const f of files) { const t = readNode(sh, f, io, cmd); if (t === null) return null; all += t; }
  return all;
};
/** Signals: number and default action. */
const SIGNALS: Record<string, [number, string]> = {
  HUP: [1, "terminate (often used as \"reload config\")"], INT: [2, "terminate (Ctrl+C)"], QUIT: [3, "core dump (Ctrl+\\)"], ILL: [4, "core dump"], ABRT: [6, "core dump (abort())"],
  FPE: [8, "core dump (divide by zero)"], KILL: [9, "terminate, can't be caught"], USR1: [10, "terminate (free for your program)"], SEGV: [11, "core dump (bad memory access)"],
  USR2: [12, "terminate (free for your program)"], PIPE: [13, "terminate (writing to a closed pipe)"], ALRM: [14, "terminate (alarm())"], TERM: [15, "terminate (polite stop)"],
  CHLD: [17, "ignore (a child finished)"], CONT: [18, "continue"], STOP: [19, "stop, can't be caught"], TSTP: [20, "stop (Ctrl+Z)"], WINCH: [28, "ignore (window resized)"],
};
const sigName = (x: string) => {
  const u = x.toUpperCase().replace(/^SIG/, "");
  if (/^\d+$/.test(u)) return Object.entries(SIGNALS).find(([, [n]]) => n === Number(u))?.[0] ?? u;
  return u;
};
const lines = (t: string) => (t.endsWith("\n") ? t.slice(0, -1) : t).split("\n");
const fmtDate = (d: Date) => d.toLocaleString("en-GB", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "");

const MAN: Record<string, string> = {
  git: "version control: git status, add, commit -m, log --oneline, diff, switch -c, merge, push",
  gh: "GitHub CLI: gh run list, gh run watch (CI results)",
  sed: "edit text: sed 's/old/new/g' file (-i changes the file)",
  pwd: "print the folder you are in", ls: "list files (-l long, -a hidden)", cd: "change folder (cd .., cd ~, cd /path)",
  cat: "print a file", echo: "print text (echo hi > file writes it)", mkdir: "make a folder (-p makes parents)", touch: "make an empty file",
  rm: "remove files (-r folders)", cp: "copy", mv: "move or rename", head: "first lines (-n N)", tail: "last lines (-n N)", wc: "count lines, words, bytes",
  grep: "find lines that match (-i ignore case, -n line numbers, -c count, -v not matching, -r a whole folder)", tee: "copy input to a file and the screen (echo 1 | sudo tee FILE)", chmod: "change permissions (chmod +x file, chmod 644 file)",
  whoami: "your user name", sudo: "run one command as root", ps: "list processes (ps aux)", kill: "send a signal to a process (kill -l lists them)", uname: "kernel and machine (-a)",
  top: "busiest processes (one snapshot)", pstree: "processes as a family tree", trap: "run a command when a signal arrives (in scripts)", seq: "count: seq 1 5", test: "check files, text and numbers ([ ] is the same)", nice: "start a command with lower priority", renice: "change a running process's nice value", chrt: "show or set real-time scheduling",
  free: "memory use (-h)", df: "disk space (-h)", dmesg: "kernel messages (-t without times, sudo dmesg -C clears)", history: "commands you ran", clear: "clear the screen", man: "a short manual",
  find: "search for files (find . -name '*.txt')", sort: "sort lines", uniq: "drop repeated lines", which: "where a command lives", env: "environment variables",
  export: "set an environment variable", sleep: "wait N seconds", date: "the date and time", uptime: "how long the system has run", hostname: "the machine name",
  id: "your user and groups", file: "what kind of file it is", tree: "show folders as a tree", nano: "edit a file in a simple editor (Ctrl+S saves)",
  ...NET_HELP,
  ...KMOD_HELP,
};

const COMMANDS: Record<string, Cmd> = {
  help: (_a, _i, io) => {
    io.out("Commands you can use here:\n");
    for (const k of Object.keys(MAN).sort()) io.out(`  ${k.padEnd(9)} ${MAN[k]}\n`);
    io.out("Pipes (|), redirection (> >>), ; && ||, $VARS, * globs and ./scripts work too. Ctrl+C stops a running command.\n");
    return 0;
  },
  man: (a, _i, io) => {
    if (!a[0]) { io.err("What manual page do you want?\n"); return 1; }
    if (!MAN[a[0]]) { io.err(`No manual entry for ${a[0]}\n`); return 16; }
    io.out(`${a[0]} - ${MAN[a[0]]}\n`); return 0;
  },
  pwd: (_a, _i, io, sh) => { io.out(sh.sys.cwd + "\n"); return 0; },
  cd: (a, _i, io, sh) => {
    const s = sh.sys;
    const target = s.resolve(a[0] ?? "~");
    const n = s.find(target);
    if (!n) { io.err(`bash: cd: ${a[0]}: No such file or directory\n`); return 1; }
    if (n.kind !== "dir") { io.err(`bash: cd: ${a[0]}: Not a directory\n`); return 1; }
    if (!s.can(n, "x")) { io.err(`bash: cd: ${a[0]}: Permission denied\n`); return 1; }
    s.env.OLDPWD = s.cwd; s.cwd = target; s.env.PWD = target; return 0;
  },
  ls: (args, _i, io, sh) => {
    const s = sh.sys; const { f, rest } = flags(args);
    const targets = rest.length ? rest : ["."];
    let st = 0;
    for (const t of targets) {
      const n = s.find(s.resolve(t));
      if (!n) { io.err(`ls: cannot access '${t}': No such file or directory\n`); st = 2; continue; }
      if (n.kind === "dir" && !f.has("d") && !s.can(n, "r")) { io.err(`ls: cannot open directory '${t}': Permission denied\n`); st = 2; continue; }
      const asDir = n.kind === "dir" && !f.has("d");
      const items: FileNode[] = asDir ? [...n.children.values()].filter((c) => f.has("a") || !c.name.startsWith(".")).sort((x, y) => x.name.localeCompare(y.name)) : [n];
      if (targets.length > 1 && asDir) io.out(`${t}:\n`);
      const show = (c: FileNode) => (asDir ? c.name : t);
      if (f.has("l")) {
        if (asDir) io.out(`total ${items.length * 4}\n`);
        for (const c of items) {
          const size = c.dev ?? (c.read ? 4096 : c.kind === "dir" ? 4096 : c.link ? c.link.length : c.size ?? c.content.length);
          io.out(`${modeString(c)} 1 ${c.owner.padEnd(7)} ${(c.owner === "learner" ? "learner" : c.name.startsWith("gpio") ? "gpio" : "root").padEnd(7)} ${String(size).padStart(5)} ${fmtDate(c.mtime)} ${show(c)}${c.kind === "dir" ? "/" : ""}${c.link ? ` -> ${c.link}` : ""}\n`);
        }
      } else if (items.length && io.piped) io.out(items.map((c) => show(c) + "\n").join(""));
      else if (items.length) io.out(items.map((c) => show(c) + (c.link ? "@" : c.kind === "dir" ? "/" : (c.mode & 0o111) ? "*" : "")).join("  ") + "\n");
    }
    return st;
  },
  tree: (args, _i, io, sh) => {
    const s = sh.sys; const start = args[0] ?? ".";
    const n = s.find(s.resolve(start));
    if (!n || n.kind !== "dir") { io.err(`${start} [error opening dir]\n`); return 2; }
    io.out(start + "\n");
    const walk = (d: FileNode, pre: string) => {
      const kids = [...d.children.values()].filter((c) => !c.name.startsWith(".")).sort((x, y) => x.name.localeCompare(y.name));
      kids.forEach((c, i) => {
        const lastOne = i === kids.length - 1;
        io.out(`${pre}${lastOne ? "└── " : "├── "}${c.name}${c.kind === "dir" ? "/" : ""}\n`);
        if (c.kind === "dir") walk(c, pre + (lastOne ? "    " : "│   "));
      });
    };
    walk(n, ""); return 0;
  },
  cat: async (args, stdin, io, sh) => {
    const { rest } = flags(args);
    const dev = rest.length === 1 ? sh.sys.find(sh.sys.resolve(rest[0])) : undefined;
    if (dev?.readAsync) {
      if (!sh.sys.can(dev, "r")) { io.err(`cat: ${rest[0]}: Permission denied\n`); return 1; }
      const e = await dev.readAsync((t) => io.out(t), io.cancelled);
      if (e) { (e.startsWith("cat:") ? io.err : io.out)(e); return e.startsWith("cat:") ? 1 : 0; }
      return io.cancelled() ? 130 : 0;
    }
    const t = inputs(sh, rest, stdin, io, "cat");
    if (t === null) return 1;
    io.out(t); return 0;
  },
  echo: (args, _i, io) => {
    const n = args[0] === "-n";
    const e = args[0] === "-e";
    let text = (n || e ? args.slice(1) : args).join(" ");
    if (e) text = text.replace(/\\n/g, "\n").replace(/\\t/g, "\t");
    io.out(text + (n ? "" : "\n")); return 0;
  },
  printf: (args, _i, io, sh) => {
    if (args[0] === "-v" && args[1]) { sh.sys.env[args[1]] = printfFormat(args[2] ?? "", args.slice(3)); return 0; }
    io.out(printfFormat(args[0] ?? "", args.slice(1))); return 0;
  },
  cut: (args, stdin, io, sh) => {
    let d = "\t", f: string | null = null, c: string | null = null; const files: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "-d") d = args[++i] ?? d; else if (a.startsWith("-d")) d = a.slice(2);
      else if (a === "-f") f = args[++i] ?? null; else if (a.startsWith("-f")) f = a.slice(2);
      else if (a === "-c") c = args[++i] ?? null; else if (a.startsWith("-c")) c = a.slice(2);
      else files.push(a);
    }
    if (!f && !c) { io.err("cut: you must specify a list of fields (-f) or characters (-c)\n"); return 1; }
    const pick = (spec: string, n: number) => { const set = new Set<number>(); for (const r of spec.split(",")) { const [a, b] = r.split("-"); const lo = a ? Number(a) : 1, hi = r.includes("-") ? (b ? Number(b) : n) : lo; for (let k = lo; k <= hi; k++) set.add(k); } return [...set].sort((x, y) => x - y).filter((k) => k <= n); };
    let text = stdin;
    if (files.length) { const n = sh.sys.find(sh.sys.resolve(files[0])); if (!n) { io.err(`cut: ${files[0]}: No such file or directory\n`); return 1; } text = n.read ? n.read() : n.content; }
    for (const line of text.replace(/\n$/, "").split("\n")) {
      if (c) io.out(pick(c, line.length).map((k) => line[k - 1]).join("") + "\n");
      else { const parts = line.split(d); io.out((parts.length === 1 ? line : pick(f!, parts.length).map((k) => parts[k - 1]).join(d)) + "\n"); }
    }
    return 0;
  },
  sed: (args, stdin, io, sh) => {
    let inPlace = false, quiet = false; const scripts: string[] = []; const files: string[] = [];
    for (let i = 0; i < args.length; i++) {
      const a = args[i];
      if (a === "-i") inPlace = true; else if (a === "-n") quiet = true; else if (a === "-e") scripts.push(args[++i] ?? "");
      else if (a === "-E" || a === "-r") continue;
      else if (!scripts.length && !a.startsWith("-")) scripts.push(a); else files.push(a);
    }
    if (!scripts.length) { io.err("Usage: sed [-i] [-n] 'script' [file...]\n  sed 's/old/new/' file    replace the first 'old' on each line\n  sed 's/old/new/g' file   replace every one\n  sed -n '3p' file         print only line 3\n  sed '/word/d' file       delete lines that contain word\n"); return 1; }
    // Basic regular expressions: \( \) group, plain ( ) are literal; & and \1 in the replacement.
    const re = (src: string, flags: string) => new RegExp(src.replace(/\\\(|\\\)|\\\{|\\\}|\(|\)|\{|\}|\\\||\|/g, (m) => (m.length === 2 ? m[1] : "\\" + m)).replace(/\\\+/g, "+").replace(/\\\?/g, "?"), flags);
    type Op = { addr?: { line?: number; last?: boolean; re?: RegExp }; cmd: string; s?: { re: RegExp; rep: string; print: boolean } };
    const ops: Op[] = [];
    const pieces: string[] = [];
    for (const script of scripts) {
      let cur = "";
      for (let k = 0; k < script.length; k++) {
        const ch = script[k];
        // An s command: copy s, the delimiter and both parts whole, so ; inside them is kept.
        if (ch === "s" && !cur.trim().replace(/^(\d+|\$|\/(?:[^/\\]|\\.)*\/)\s*/, "") && script[k + 1] && !/[\w\s;]/.test(script[k + 1])) {
          const dl = script[k + 1]; let seen = 0; cur += ch + dl; k += 2;
          for (; k < script.length && seen < 2; k++) { if (script[k] === "\\") { cur += script[k] + (script[k + 1] ?? ""); k++; continue; } if (script[k] === dl) seen++; cur += script[k]; }
          k--; continue;
        }
        if (ch === ";") { pieces.push(cur); cur = ""; continue; }
        cur += ch;
      }
      pieces.push(cur);
    }
    for (const sc of pieces) {
      let t = sc.trim(); if (!t) continue;
      const op: Op = { cmd: "" };
      let m: RegExpExecArray | null;
      if ((m = /^(\d+)/.exec(t))) { op.addr = { line: Number(m[1]) }; t = t.slice(m[0].length); }
      else if (t.startsWith("$")) { op.addr = { last: true }; t = t.slice(1); }
      else if ((m = /^\/((?:[^/\\]|\\.)*)\//.exec(t))) { op.addr = { re: re(m[1], "") }; t = t.slice(m[0].length); }
      t = t.trim();
      if (t.startsWith("s") && t.length > 1) {
        const dl = t[1]; const parts: string[] = []; let cur = "";
        for (let k = 2; k < t.length; k++) { if (t[k] === "\\" && t[k + 1] === dl) { cur += dl; k++; continue; } if (t[k] === dl) { parts.push(cur); cur = ""; continue; } cur += t[k]; }
        const fl = cur;
        if (parts.length < 2) { io.err(`sed: -e expression #1, char ${sc.length}: unterminated \`s' command\n`); return 1; }
        op.cmd = "s"; op.s = { re: re(parts[0], (fl.includes("g") ? "g" : "") + (fl.includes("I") || fl.includes("i") ? "i" : "")), rep: parts[1].replace(/\$/g, "$$$$").replace(/\\(\d)/g, "$$$1").replace(/(^|[^\\])&/g, "$1$$&").replace(/\\&/g, "&").replace(/\\n/g, "\n"), print: fl.includes("p") };
      } else if (["d", "p", "q"].includes(t)) op.cmd = t;
      else { io.err(`sed: -e expression #1, char 1: unknown command: \`${t[0] ?? ""}'\n`); return 1; }
      ops.push(op);
    }
    const run = (text: string) => {
      const ls = text.replace(/\n$/, "").split("\n"); let out = "";
      for (let n = 0; n < ls.length; n++) {
        let line = ls[n]; let del = false; let stop = false;
        for (const op of ops) {
          const a = op.addr;
          if (a && !((a.line && a.line === n + 1) || (a.last && n === ls.length - 1) || (a.re && a.re.test(line)))) continue;
          if (op.cmd === "d") { del = true; break; }
          if (op.cmd === "p") out += line + "\n";
          if (op.cmd === "q") { stop = true; break; }
          if (op.cmd === "s" && op.s) { const before = line; line = line.replace(op.s.re, op.s.rep); if (op.s.print && line !== before) out += line + "\n"; }
        }
        if (!del && !quiet) out += line + "\n";
        if (stop) break;
      }
      return text === "" ? "" : out;
    };
    if (!files.length) { if (inPlace) { io.err("sed: no input files\n"); return 1; } io.out(run(stdin)); return 0; }
    for (const f of files) {
      const node = sh.sys.find(sh.sys.resolve(f));
      if (!node || node.kind === "dir") { io.err(`sed: can't read ${f}: ${node ? "Is a directory" : "No such file or directory"}\n`); return 2; }
      const res = run(node.read ? node.read() : node.content);
      if (inPlace) { if (!sh.sys.can(node, "w")) { io.err(`sed: couldn't open temporary file ${f}: Permission denied\n`); return 4; } node.content = res; node.mtime = new Date(); }
      else io.out(res);
    }
    return 0;
  },
  tr: (args, stdin, io) => {
    const del = args[0] === "-d", sq = args[0] === "-s"; const rest = del || sq ? args.slice(1) : args;
    const set = (x: string) => x.replace(/\[:upper:\]/g, "A-Z").replace(/\[:lower:\]/g, "a-z").replace(/\[:digit:\]/g, "0-9").replace(/\[:space:\]/g, " \t\n").replace(/(.)-(.)/g, (_m, a: string, b: string) => { let o = ""; for (let k = a.charCodeAt(0); k <= b.charCodeAt(0); k++) o += String.fromCharCode(k); return o; }).replace(/\\n/g, "\n").replace(/\\t/g, "\t");
    const a = set(rest[0] ?? ""), b = set(rest[1] ?? "");
    if (del) { io.out([...stdin].filter((ch) => !a.includes(ch)).join("")); return 0; }
    if (sq) { io.out(stdin.replace(new RegExp(`([${a.replace(/[\]\\^-]/g, "\\$&")}])\\1+`, "g"), "$1")); return 0; }
    io.out([...stdin].map((ch) => { const k = a.indexOf(ch); return k < 0 ? ch : b[Math.min(k, b.length - 1)] ?? ""; }).join(""));
    return 0;
  },
  mkdir: (args, _i, io, sh) => {
    const s = sh.sys; const { f, rest } = flags(args);
    if (!rest.length) { io.err("mkdir: missing operand\n"); return 1; }
    for (const p of rest) {
      const abs = s.resolve(p);
      if (s.find(abs)) { if (!f.has("p")) { io.err(`mkdir: cannot create directory '${p}': File exists\n`); return 1; } continue; }
      const { parent } = s.parentOf(abs);
      if (!parent && !f.has("p")) { io.err(`mkdir: cannot create directory '${p}': No such file or directory\n`); return 1; }
      if (parent && !s.can(parent, "w")) { io.err(`mkdir: cannot create directory '${p}': Permission denied\n`); return 1; }
      s.mkdirs(abs, 0o755, s.user);
    }
    return 0;
  },
  rmdir: (args, _i, io, sh) => {
    const s = sh.sys;
    for (const p of args) {
      const abs = s.resolve(p); const n = s.find(abs);
      if (!n || n.kind !== "dir") { io.err(`rmdir: failed to remove '${p}': Not a directory\n`); return 1; }
      if (n.children.size) { io.err(`rmdir: failed to remove '${p}': Directory not empty\n`); return 1; }
      s.parentOf(abs).parent!.children.delete(n.name);
    }
    return 0;
  },
  tee: (args, stdin, io, sh) => {
    const { f, rest } = flags(args);
    let st = 0;
    for (const p of rest) {
      const e = sh.writeFile(p, stdin, f.has("a"));
      if (e) { io.err(`tee: ${p}: ${e.replace(/^write error: /, "")}\n`); st = 1; }
    }
    io.out(stdin);
    return st;
  },
  touch: (args, _i, io, sh) => {
    const s = sh.sys;
    if (!args.length) { io.err("touch: missing file operand\n"); return 1; }
    for (const p of args) {
      const n = s.find(s.resolve(p));
      if (n) { n.mtime = new Date(); continue; }
      const e = sh.writeFile(p, "", true);
      if (e) { io.err(`touch: cannot touch '${p}': ${e}\n`); return 1; }
    }
    return 0;
  },
  rm: (args, _i, io, sh) => {
    const s = sh.sys; const { f, rest } = flags(args);
    if (!rest.length) { io.err("rm: missing operand\n"); return 1; }
    for (const p of rest) {
      const abs = s.resolve(p); const n = s.find(abs);
      if (!n) { if (!f.has("f")) { io.err(`rm: cannot remove '${p}': No such file or directory\n`); return 1; } continue; }
      if (abs === "/" ) { io.err("rm: it is dangerous to operate recursively on '/'\n"); return 1; }
      if (n.kind === "dir" && !f.has("r")) { io.err(`rm: cannot remove '${p}': Is a directory (use rm -r for folders)\n`); return 1; }
      const { parent } = s.parentOf(abs);
      if (!parent || !s.can(parent, "w")) { io.err(`rm: cannot remove '${p}': Permission denied\n`); return 1; }
      parent.children.delete(n.name);
    }
    return 0;
  },
  cp: (args, _i, io, sh) => {
    const s = sh.sys; const { f, rest } = flags(args);
    if (rest.length < 2) { io.err("cp: missing destination file operand\n"); return 1; }
    const dest = rest[rest.length - 1];
    const dn = s.find(s.resolve(dest));
    for (const src of rest.slice(0, -1)) {
      const n = s.find(s.resolve(src));
      if (!n) { io.err(`cp: cannot stat '${src}': No such file or directory\n`); return 1; }
      if (n.kind === "dir" && !f.has("r")) { io.err(`cp: -r not specified; omitting directory '${src}'\n`); return 1; }
      const target = dn && dn.kind === "dir" ? `${s.resolve(dest)}/${n.name}` : s.resolve(dest);
      const copy = (from: FileNode, to: string) => {
        if (from.kind === "dir") { s.mkdirs(to, from.mode, s.user); for (const c of from.children.values()) copy(c, `${to}/${c.name}`); }
        else { const e = sh.writeFile(to, from.read ? from.read() : from.content, false); if (e) throw new Error(`cannot create '${to}': ${e}`); }
      };
      copy(n, target);
    }
    return 0;
  },
  mv: (args, _i, io, sh) => {
    const s = sh.sys;
    if (args.length < 2) { io.err("mv: missing destination file operand\n"); return 1; }
    const dest = args[args.length - 1];
    const dn = s.find(s.resolve(dest));
    for (const src of args.slice(0, -1)) {
      const abs = s.resolve(src); const n = s.find(abs);
      if (!n) { io.err(`mv: cannot stat '${src}': No such file or directory\n`); return 1; }
      const { parent } = s.parentOf(abs);
      if (!parent || !s.can(parent, "w")) { io.err(`mv: cannot move '${src}': Permission denied\n`); return 1; }
      const target = dn && dn.kind === "dir" ? `${s.resolve(dest)}/${n.name}` : s.resolve(dest);
      const { parent: tp, name } = s.parentOf(target);
      if (!tp || tp.kind !== "dir") { io.err(`mv: cannot move '${src}' to '${dest}': No such file or directory\n`); return 1; }
      parent.children.delete(n.name); n.name = name; tp.children.set(name, n);
    }
    return 0;
  },
  head: (args, stdin, io, sh) => {
    let n = 10; const rest: string[] = [];
    for (let i = 0; i < args.length; i++) { if (args[i] === "-n") n = Number(args[++i]); else if (/^-\d+$/.test(args[i])) n = Number(args[i].slice(1)); else rest.push(args[i]); }
    const t = inputs(sh, rest, stdin, io, "head"); if (t === null) return 1;
    const l = lines(t); if (t) io.out(l.slice(0, n).join("\n") + "\n"); return 0;
  },
  tail: (args, stdin, io, sh) => {
    let n = 10; const rest: string[] = [];
    for (let i = 0; i < args.length; i++) { if (args[i] === "-n") n = Number(args[++i]); else if (/^-\d+$/.test(args[i])) n = Number(args[i].slice(1)); else rest.push(args[i]); }
    const t = inputs(sh, rest, stdin, io, "tail"); if (t === null) return 1;
    const l = lines(t); if (t) io.out(l.slice(-n).join("\n") + "\n"); return 0;
  },
  wc: (args, stdin, io, sh) => {
    const { f, rest } = flags(args);
    const t = inputs(sh, rest, stdin, io, "wc"); if (t === null) return 1;
    const L = t ? (t.match(/\n/g) ?? []).length : 0, W = t.split(/\s+/).filter(Boolean).length, B = t.length;
    const parts = f.size ? [f.has("l") ? L : null, f.has("w") ? W : null, f.has("c") ? B : null].filter((x) => x !== null) : [L, W, B];
    io.out(parts.map((x) => String(x).padStart(f.size ? 1 : 7)).join(" ") + (rest.length ? ` ${rest.join(" ")}` : "") + "\n"); return 0;
  },
  grep: (args, stdin, io, sh) => {
    const { f, rest } = flags(args);
    const pat = rest[0];
    if (pat === undefined) { io.err("Usage: grep [OPTION]... PATTERN [FILE]...\n"); return 2; }
    let re: RegExp;
    // Plain grep uses basic regular expressions (GNU): \| \( \) \+ \? are the operators, bare | ( ) + ? are literal.
    const bre = (p: string) => {
      let o = "";
      for (let i = 0; i < p.length; i++) {
        const c = p[i];
        if (c === "\\" && i + 1 < p.length) { const n = p[++i]; o += "|()+?{}".includes(n) ? n : "\\" + n; }
        else o += "|()+?{}".includes(c) ? "\\" + c : c;
      }
      return o;
    };
    const src = f.has("E") ? pat : bre(pat);
    try { re = new RegExp(src, f.has("i") ? "i" : ""); } catch { re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), f.has("i") ? "i" : ""); }
    const files = rest.slice(1);
    let found = 0;
    const scan = (text: string, label: string | null) => {
      lines(text).forEach((l, i) => {
        if (!text) return;
        const hit = re.test(l) !== f.has("v");
        if (!hit) return;
        found++;
        if (!f.has("c") && !f.has("q")) io.out(`${label ? label + ":" : ""}${f.has("n") ? `${i + 1}:` : ""}${l}\n`);
      });
    };
    if (!files.length) scan(stdin, null);
    else for (const file of files) {
      const node = sh.sys.find(sh.sys.resolve(file));
      if (node?.kind === "dir" && (f.has("r") || f.has("R"))) {
        // Search every readable file below the folder, labelling each match with its path.
        const walk = (d: FileNode, path: string) => {
          for (const c of [...d.children.values()].sort((x, y) => x.name.localeCompare(y.name))) {
            const cp = `${path.replace(/\/$/, "")}/${c.name}`;
            if (c.kind === "dir") { if (sh.sys.can(c, "r")) walk(c, cp); }
            else if (!c.read && sh.sys.can(c, "r")) scan(c.content, cp);
          }
        };
        walk(node, file);
        continue;
      }
      const t = readNode(sh, file, io, "grep"); if (t === null) return 2; scan(t, files.length > 1 ? file : null);
    }
    if (f.has("c")) io.out(`${found}\n`);
    return found ? 0 : 1;
  },
  sort: (args, stdin, io, sh) => {
    const { f, rest } = flags(args);
    const t = inputs(sh, rest, stdin, io, "sort"); if (t === null) return 1;
    let l = lines(t).filter((x, i, a) => x !== "" || i < a.length - 1);
    l = f.has("n") ? l.sort((a, b) => parseFloat(a) - parseFloat(b)) : l.sort();
    if (f.has("r")) l.reverse();
    if (l.length) io.out(l.join("\n") + "\n"); return 0;
  },
  uniq: (args, stdin, io, sh) => {
    const { f, rest } = flags(args);
    const t = inputs(sh, rest, stdin, io, "uniq"); if (t === null) return 1;
    const out: [string, number][] = [];
    for (const l of lines(t)) { if (out.length && out[out.length - 1][0] === l) out[out.length - 1][1]++; else out.push([l, 1]); }
    io.out(out.map(([l, n]) => (f.has("c") ? `${String(n).padStart(7)} ${l}` : l)).join("\n") + "\n"); return 0;
  },
  find: (args, _i, io, sh) => {
    const s = sh.sys;
    const start = args[0] && !args[0].startsWith("-") ? args[0] : ".";
    const ni = args.indexOf("-name"); const ti = args.indexOf("-type");
    const pat = ni >= 0 ? args[ni + 1] : null; const type = ti >= 0 ? args[ti + 1] : null;
    const re = pat ? new RegExp("^" + pat.replace(/[.+^${}()|[\]\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$") : null;
    const root = s.find(s.resolve(start));
    if (!root) { io.err(`find: '${start}': No such file or directory\n`); return 1; }
    const walk = (n: FileNode, path: string) => {
      const ok = (!re || re.test(n.name)) && (!type || (type === "d" ? n.kind === "dir" : n.kind !== "dir"));
      if (ok) io.out(path + "\n");
      if (n.kind === "dir" && s.can(n, "r")) for (const c of [...n.children.values()].sort((a, b) => a.name.localeCompare(b.name))) walk(c, `${path === "/" ? "" : path}/${c.name}`);
    };
    walk(root, start); return 0;
  },
  chmod: (args, _i, io, sh) => {
    const s = sh.sys;
    if (args.length < 2) { io.err("chmod: missing operand\n"); return 1; }
    const [modeArg, ...files] = args;
    for (const p of files) {
      const n = s.find(s.resolve(p));
      if (!n) { io.err(`chmod: cannot access '${p}': No such file or directory\n`); return 1; }
      if (n.owner !== s.user && !s.isRoot()) { io.err(`chmod: changing permissions of '${p}': Operation not permitted\n`); return 1; }
      if (/^[0-7]{3,4}$/.test(modeArg)) n.mode = parseInt(modeArg, 8);
      else {
        const m = /^([ugoa]*)([+-=])([rwx]+)$/.exec(modeArg);
        if (!m) { io.err(`chmod: invalid mode: '${modeArg}'\n`); return 1; }
        const who = m[1] || "a";
        let bits = 0;
        for (const c of m[3]) bits |= c === "r" ? 4 : c === "w" ? 2 : 1;
        let mask = 0;
        if (who.includes("u") || who.includes("a")) mask |= bits << 6;
        if (who.includes("g") || who.includes("a")) mask |= bits << 3;
        if (who.includes("o") || who.includes("a")) mask |= bits;
        if (m[2] === "+") n.mode |= mask; else if (m[2] === "-") n.mode &= ~mask; else n.mode = (n.mode & ~0o777) | mask;
      }
    }
    return 0;
  },
  whoami: (_a, _i, io, sh) => { io.out(sh.sys.user + "\n"); return 0; },
  id: (_a, _i, io, sh) => { io.out(sh.sys.isRoot() ? "uid=0(root) gid=0(root) groups=0(root)\n" : "uid=1000(learner) gid=1000(learner) groups=1000(learner),997(gpio)\n"); return 0; },
  sudo: async (args, stdin, io, sh) => {
    if (!args.length) { io.err("usage: sudo command\n"); return 1; }
    const s = sh.sys; const was = s.user;
    s.user = "root";
    try { return await sh.exec(args, stdin, io); } finally { s.user = was; }
  },
  su: (_a, _i, io) => { io.err("su: here, use sudo before one command instead (for example: sudo cat /etc/shadow)\n"); return 1; },
  ps: (args, _i, io, sh) => {
    const s = sh.sys;
    const joined = args.join(" ");
    const all = /(^|\s)(-?\w*[ae]\w*|-A)(\s|$)/.test(joined) || args.includes("aux");
    const pidArg = args.indexOf("-p") >= 0 ? Number(args[args.indexOf("-p") + 1]) : null;
    let list = s.procs.filter((p) => all || p.user === s.user || p.pid === pidArg);
    if (pidArg !== null) list = list.filter((p) => p.pid === pidArg);
    const pri = (p: Proc) => (p.policy && p.policy !== "TS" ? -1 - (p.rtprio ?? 1) : 20 + (p.nice ?? 0));
    const comm = (p: Proc) => (p.cmd.startsWith("[") ? p.cmd : p.cmd.split(" ")[0].split("/").pop()!.replace(/^-/, ""));
    // -T: one line per thread
    if (args.includes("-T") || args.includes("-L")) {
      io.out("  PID  SPID CMD\n");
      for (const p of list) (p.threads ?? [comm(p)]).forEach((t, k) => io.out(`${String(p.pid).padStart(5)} ${String(p.pid + k).padStart(5)} ${t}\n`));
      return 0;
    }
    const oi = args.indexOf("-o");
    if (oi >= 0 || args.some((a) => a.startsWith("-eo") || a.startsWith("-o"))) {
      const spec = (oi >= 0 ? args[oi + 1] : args.find((a) => /^-e?o/.test(a))!.replace(/^-e?o/, "") || args[args.findIndex((a) => /^-e?o/.test(a)) + 1]) ?? "pid,comm";
      const cols = spec.split(",");
      const val: Record<string, [string, (p: Proc) => string]> = {
        pid: ["PID", (p) => String(p.pid)], ppid: ["PPID", (p) => String(p.ppid ?? 1)], user: ["USER", (p) => p.user],
        ni: ["NI", (p) => (p.policy && p.policy !== "TS" ? "-" : String(p.nice ?? 0))], nice: ["NI", (p) => String(p.nice ?? 0)],
        pri: ["PRI", (p) => String(pri(p))], rtprio: ["RTPRIO", (p) => (p.rtprio ? String(p.rtprio) : "-")],
        cls: ["CLS", (p) => p.policy ?? "TS"], policy: ["POL", (p) => p.policy ?? "TS"], stat: ["STAT", (p) => p.state ?? "S"], s: ["S", (p) => p.state ?? "S"],
        comm: ["COMMAND", comm], cmd: ["CMD", (p) => p.cmd], args: ["COMMAND", (p) => p.cmd], nlwp: ["NLWP", (p) => String(p.threads?.length ?? 1)],
        "%cpu": ["%CPU", (p) => p.cpu.toFixed(1)], pcpu: ["%CPU", (p) => p.cpu.toFixed(1)], "%mem": ["%MEM", (p) => p.mem.toFixed(1)],
      };
      const bad = cols.find((c) => !val[c.toLowerCase()]);
      if (bad) { io.err(`ps: unknown column ${bad}. Try: pid,ppid,user,ni,pri,rtprio,cls,stat,nlwp,%cpu,comm\n`); return 1; }
      const rows = [cols.map((c) => val[c.toLowerCase()][0]), ...(all || pidArg !== null ? list : list).map((p) => cols.map((c) => val[c.toLowerCase()][1](p)))];
      const w = cols.map((_, k) => Math.max(...rows.map((r) => r[k].length)));
      for (const r of rows) io.out(r.map((v, k) => (k === r.length - 1 ? v : v.padStart(w[k]))).join(" ") + "\n");
      return 0;
    }
    if (args.some((a) => /^-\w*l/.test(a))) {
      io.out("S   UID   PID  PPID PRI  NI CMD\n");
      for (const p of list) io.out(`${p.state ?? "S"} ${String(p.user === "root" ? 0 : 1000).padStart(5)} ${String(p.pid).padStart(5)} ${String(p.ppid ?? 1).padStart(5)} ${String(pri(p) + 60).padStart(3)} ${(p.policy && p.policy !== "TS" ? "-" : String(p.nice ?? 0)).padStart(3)} ${comm(p)}\n`);
      return 0;
    }
    if (all) { io.out("USER       PID %CPU %MEM STAT COMMAND\n"); for (const p of list) io.out(`${p.user.padEnd(8)} ${String(p.pid).padStart(5)} ${p.cpu.toFixed(1).padStart(4)} ${p.mem.toFixed(1).padStart(4)} ${(p.state ?? "S").padEnd(4)} ${p.cmd}\n`); }
    else { io.out("  PID TTY          TIME CMD\n"); for (const p of list) io.out(`${String(p.pid).padStart(5)} pts/0    00:00:0${p.cpu > 1 ? 9 : 0} ${comm(p)}\n`); }
    return 0;
  },
  pstree: (args, _i, io, sh) => {
    const s = sh.sys;
    const kids = (pid: number) => s.procs.filter((p) => (p.ppid ?? 1) === pid && p.pid !== pid);
    const name = (p: Proc) => p.cmd.split(" ")[0].split("/").pop()!.replace(/^-/, "") + (args.includes("-p") ? `(${p.pid})` : "") + (p.threads && p.threads.length > 1 ? `───${p.threads.length - 1}*[{threads}]` : "");
    const walk = (p: Proc, pre: string, last: boolean, top: boolean) => {
      io.out(top ? name(p) + "\n" : `${pre}${last ? "└─" : "├─"}${name(p)}\n`);
      const k = kids(p.pid);
      k.forEach((c, i) => walk(c, top ? "" : pre + (last ? "  " : "│ "), i === k.length - 1, false));
    };
    const root = s.findProc(1);
    if (root) walk(root, "", true, true);
    return 0;
  },
  top: (_a, _i, io, sh) => {
    const s = sh.sys;
    const load = s.procs.reduce((t, p) => t + p.cpu, 0) / 100;
    io.out(`top - ${fmtDate(s.now())}  up ${Math.floor(s.uptime() / 60)} min,  load average: ${load.toFixed(2)}, ${(load * 0.9).toFixed(2)}, ${(load * 0.8).toFixed(2)}\n`);
    io.out(`Tasks: ${s.procs.length} total, ${s.procs.filter((p) => p.state === "R").length} running, ${s.procs.filter((p) => p.state !== "R").length} sleeping\n\n`);
    io.out("  PID USER      PR  NI S  %CPU %MEM COMMAND\n");
    for (const p of [...s.procs].sort((a, b) => b.cpu - a.cpu)) {
      const pr = p.policy && p.policy !== "TS" ? (p.rtprio === 99 ? "rt" : String(-1 - (p.rtprio ?? 1))) : String(20 + (p.nice ?? 0));
      io.out(`${String(p.pid).padStart(5)} ${p.user.padEnd(8)} ${pr.padStart(4)} ${(p.policy && p.policy !== "TS" ? "-" : String(p.nice ?? 0)).padStart(3)} ${p.state ?? "S"} ${p.cpu.toFixed(1).padStart(5)} ${p.mem.toFixed(1).padStart(4)} ${p.cmd.split(" ")[0]}\n`);
    }
    io.out("\n(This web terminal shows one snapshot. On a board, top keeps refreshing until you press q.)\n");
    return 0;
  },
  nice: async (args, stdin, io, sh) => {
    let n = 10, rest = args;
    if (args[0] === "-n") { n = Number(args[1]); rest = args.slice(2); } else if (/^-\d+$/.test(args[0] ?? "")) { n = -Number(args[0]); rest = args.slice(1); } else if (/^--?n?\d/.test(args[0] ?? "")) { n = Number(args[0].replace(/^-+n?/, "")); rest = args.slice(1); }
    if (!rest.length) { io.out("0\n"); return 0; }
    if (!Number.isFinite(n)) { io.err("nice: give a number, like nice -n 10 COMMAND\n"); return 125; }
    if (n < 0 && !sh.sys.isRoot()) { io.err("nice: cannot set niceness: Permission denied (only root can make a task more important: use sudo)\n"); return 125; }
    io.err(`(running "${rest.join(" ")}" with nice ${Math.max(-20, Math.min(19, n))})\n`);
    return sh.exec(rest, stdin, io);
  },
  renice: (args, _i, io, sh) => {
    const s = sh.sys;
    const nums = args.filter((a) => /^[+-]?\d+$/.test(a));
    const ni = args.indexOf("-n") >= 0 ? Number(args[args.indexOf("-n") + 1]) : Number(nums[0]);
    const pid = args.indexOf("-p") >= 0 ? Number(args[args.indexOf("-p") + 1]) : Number(nums[nums.length - 1]);
    const p = s.findProc(pid);
    if (!Number.isFinite(ni) || !p) { io.err("renice: usage: renice -n NICE -p PID   (for example renice -n 10 -p 1044)\n"); return 1; }
    if (p.user !== s.user && !s.isRoot()) { io.err(`renice: failed to set priority for ${pid} (process ID): Operation not permitted\n`); return 1; }
    const v = Math.max(-20, Math.min(19, ni));
    if (v < (p.nice ?? 0) && !s.isRoot()) { io.err(`renice: failed to set priority for ${pid} (process ID): Permission denied\n(Normal users may only make their tasks *less* important. Lowering nice needs sudo.)\n`); return 1; }
    io.out(`${pid} (process ID) old priority ${p.nice ?? 0}, new priority ${v}\n`);
    p.nice = v;
    if (p.cpu > 5) p.cpu = +(p.cpu * 1.25 ** -(v - 0) ).toFixed(1);
    return 0;
  },
  chrt: (args, _i, io, sh) => {
    const s = sh.sys;
    const nums = args.filter((a) => /^\d+$/.test(a)).map(Number);
    if (!args.includes("-p")) { io.err("chrt: in this terminal use it on a running process: chrt -p PID   or   sudo chrt -f -p PRIORITY PID\n"); return 1; }
    const pid = nums[nums.length - 1];
    const p = s.findProc(pid);
    if (!p) { io.err(`chrt: failed to get pid ${pid}'s policy: No such process\n`); return 1; }
    const name = { TS: "SCHED_OTHER", FF: "SCHED_FIFO", RR: "SCHED_RR" };
    const pol = args.includes("-f") ? "FF" : args.includes("-r") ? "RR" : args.includes("-o") ? "TS" : null;
    if (!pol) {
      io.out(`pid ${pid}'s current scheduling policy: ${name[p.policy ?? "TS"]}\npid ${pid}'s current scheduling priority: ${p.policy && p.policy !== "TS" ? p.rtprio : 0}\n`);
      return 0;
    }
    if (!s.isRoot()) { io.err(`chrt: failed to set pid ${pid}'s policy: Operation not permitted (real-time scheduling needs sudo)\n`); return 1; }
    const prio = nums.length >= 2 ? nums[0] : pol === "TS" ? 0 : 50;
    if (pol !== "TS" && (prio < 1 || prio > 99)) { io.err("chrt: real-time priority must be 1..99\n"); return 1; }
    p.policy = pol; p.rtprio = pol === "TS" ? undefined : prio;
    if (pol !== "TS") p.nice = 0;
    return 0;
  },
  kill: (args, _i, io, sh) => {
    const s = sh.sys;
    if (args[0] === "-l" || args[0] === "-L") { io.out(Object.entries(SIGNALS).map(([n, [num]]) => `${String(num).padStart(2)}) SIG${n}`).join("\n") + "\n"); return 0; }
    let sig = "TERM";
    const pids: number[] = [];
    for (let k = 0; k < args.length; k++) {
      const a = args[k];
      if (a === "-s" || a === "-n") { sig = sigName(args[++k] ?? ""); continue; }
      if (a.startsWith("-")) { sig = sigName(a.slice(1)); continue; }
      pids.push(Number(a));
    }
    if (!SIGNALS[sig]) { io.err(`bash: kill: ${sig}: invalid signal specification (kill -l lists them)\n`); return 1; }
    if (!pids.length) { io.err("kill: usage: kill [-SIGNAL] PID   (kill -l lists the signals)\n"); return 2; }
    for (const pid of pids) {
      const p = s.findProc(pid);
      if (!p) { io.err(`bash: kill: (${pid}) - No such process\n`); return 1; }
      if (p.user !== s.user && !s.isRoot()) { io.err(`bash: kill: (${pid}) - Operation not permitted\n`); return 1; }
      if (pid === 1) { io.err("bash: kill: (1) - Operation not permitted (that is init: the system needs it)\n"); return 1; }
      const name = p.cmd.split(" ")[0].split("/").pop();
      s.signals.push({ pid, sig });
      if (sig === "STOP" || sig === "TSTP") { p.state = "T"; io.out(`[${name} ${pid} is stopped (state T). kill -CONT ${pid} resumes it]\n`); continue; }
      if (sig === "CONT") { p.state = "S"; continue; }
      if (sig === "USR1" && pid === 1059) { io.out(`[motor_ctrl caught SIGUSR1: printing its status]\nmotor_ctrl: speed=1200rpm temp=41C errors=0\n`); continue; }
      if (sig === "HUP" && pid === 1059) { io.out("[motor_ctrl caught SIGHUP: reloading /etc/motor.conf]\n"); continue; }
      if (sig === "TERM" && pid === 1059) io.out("[motor_ctrl caught SIGTERM: ramping the motor down safely, closing files, then exiting]\n");
      else if (sig === "KILL" && pid === 1059) io.out("[motor_ctrl got SIGKILL: it can't catch this, so it died instantly. The motor was left running!]\n");
      else if (["USR1", "USR2", "HUP", "CHLD", "WINCH"].includes(sig)) { io.out(`[${name} has no handler for SIG${sig}${sig === "CHLD" || sig === "WINCH" ? ", which is ignored by default" : ", so the default action applies: it terminates"}]\n`); if (sig === "CHLD" || sig === "WINCH") continue; }
      s.dmesg.push(`[${s.uptime().toFixed(6).padStart(12)}] process ${pid} (${name}) ended by SIG${sig}`);
      s.removeProc(pid);
    }
    return 0;
  },
  trap: (args, _i, io, sh) => {
    if (!args.length) { for (const [k, v] of sh.traps) io.out(`trap -- '${v}' ${k}\n`); return 0; }
    const [cmd, ...sigs] = args;
    for (const x of sigs) { const n = x === "0" || x.toUpperCase() === "EXIT" ? "EXIT" : sigName(x); if (cmd === "-" || cmd === "") sh.traps.delete(n); else sh.traps.set(n, cmd); }
    return 0;
  },
  uname: (args, _i, io, sh) => {
    const a = args.includes("-a"); const r = args.includes("-r"); const m = args.includes("-m");
    const rel = sh.sys.release ?? (sh.sys.qemu ? "6.12.47" : sh.sys.machine === "pc" ? "6.12.0-generic" : "6.12.0-embedded");
    io.out(a ? `Linux ${sh.sys.hostname} ${rel} #1 SMP PREEMPT ${sh.sys.arch} ${sh.sys.qemu ? "" : "GNU/"}Linux\n` : r ? rel + "\n" : m ? sh.sys.arch + "\n" : "Linux\n"); return 0;
  },
  hostname: (a, _i, io, sh) => { io.out(a.includes("-I") ? `${sh.sys.net.down.has(sh.sys.net.ipFor(sh.sys)) ? "" : sh.sys.net.ipFor(sh.sys) + " "}\n` : sh.sys.hostname + "\n"); return 0; },
  uptime: (_a, _i, io, sh) => { const u = sh.sys.uptime(); io.out(` up ${Math.floor(u / 60)} min,  1 user,  load average: 0.08, 0.05, 0.01\n`); return 0; },
  date: (_a, _i, io) => { io.out(new Date().toString().replace(/ GMT.*/, "") + "\n"); return 0; },
  free: (args, _i, io) => {
    const h = args.includes("-h");
    io.out("               total        used        free      shared  buff/cache   available\n");
    io.out(h ? "Mem:           925Mi       142Mi       596Mi       2.1Mi       185Mi       763Mi\nSwap:          100Mi          0B       100Mi\n" : "Mem:          948056      145220      611204        2180      189752      782340\nSwap:         102396           0      102396\n");
    return 0;
  },
  df: (args, _i, io) => {
    const h = args.includes("-h");
    io.out(h ? "Filesystem      Size  Used Avail Use% Mounted on\n/dev/root        15G  2.6G   12G  19% /\n/dev/mmcblk0p1  510M   62M  449M  13% /boot\ntmpfs           463M     0  463M   0% /tmp\n" : "Filesystem     1K-blocks    Used Available Use% Mounted on\n/dev/root       15282688 2711324  11921872  19% /\n/dev/mmcblk0p1    522224   63216    459008  13% /boot\n");
    return 0;
  },
  dmesg: (a, _i, io, sh) => {
    if (a.includes("-C") || a.includes("--clear")) { if (!sh.sys.isRoot()) { io.err("dmesg: klogctl failed: Operation not permitted\n"); return 1; } sh.sys.dmesg.length = 0; return 0; }
    const t = a.includes("-t") || a.includes("--notime");
    if (sh.sys.dmesg.length) io.out(sh.sys.dmesg.map((l) => (t ? l.replace(/^\[[^\]]*\] /, "") : l)).join("\n") + "\n");
    return 0;
  },
  history: (_a, _i, io, sh) => { sh.sys.history.forEach((h, i) => io.out(`${String(i + 1).padStart(5)}  ${h}\n`)); return 0; },
  clear: (_a, _i, io) => { io.out("\u001bc"); return 0; },
  which: (args, _i, io, sh) => { let st = 0; for (const a of args) { if (sh.commands[a]) io.out(`/usr/bin/${a}\n`); else st = 1; } return st; },
  env: (_a, _i, io, sh) => { for (const [k, v] of Object.entries(sh.sys.env)) if (!/^\d+$/.test(k)) io.out(`${k}=${v}\n`); return 0; },
  ".": (args, i, io, sh) => COMMANDS.source(args, i, io, sh),
  source: async (args, _i, io, sh) => {
    if (!args[0]) { io.err("bash: source: filename argument required\n"); return 2; }
    const n = sh.sys.find(sh.sys.resolve(args[0]));
    if (!n || n.kind !== "file") { io.err(`bash: ${args[0]}: No such file or directory\n`); return 1; }
    return sh.runText(n.content, args.slice(1), io, args[0]);
  },
  export: (args, _i, _io, sh) => { for (const a of args) { const i = a.indexOf("="); if (i > 0) sh.sys.env[a.slice(0, i)] = a.slice(i + 1); } return 0; },
  sleep: async (args, _i, io) => {
    const ms = Math.min(30, Number(args[0] ?? 0)) * 1000;
    const end = Date.now() + ms;
    while (Date.now() < end) { if (io.cancelled()) return 130; await sleepMs(Math.min(100, end - Date.now())); }
    return 0;
  },
  true: () => 0,
  false: () => 1,
  file: (args, _i, io, sh) => {
    for (const p of args) {
      const n = sh.sys.find(sh.sys.resolve(p));
      if (!n) { io.err(`${p}: cannot open (No such file or directory)\n`); return 1; }
      const kind = n.kind === "file" && isDtb(n.content) ? describeDtb(n.content) : n.kind === "file" && n.content.startsWith("\u007fELF") ? describeElf(n.content) : n.kind === "dir" ? "directory" : n.kind === "dev" ? "character special (device)" : n.content.startsWith("#!") ? "POSIX shell script, ASCII text executable" : n.content ? "ASCII text" : n.read ? "a kernel file (made up when you read it)" : "empty";
      io.out(`${p}: ${kind}\n`);
    }
    return 0;
  },
  nano: async (args, i, io, sh) => {
    if (sh.editor && args[0]) {
      const abs = sh.sys.resolve(args[0]);
      const n = sh.sys.find(abs);
      if (n && n.kind === "dir") { io.err(`nano: ${args[0]} is a directory\n`); return 1; }
      if (n && (n.read || n.write)) { io.err(`nano: ${args[0]} is made by the kernel, not stored on disk. Use echo VALUE > ${args[0]} instead.\n`); return 1; }
      if (n && !sh.sys.can(n, "r")) { io.err(`nano: ${args[0]}: Permission denied\n`); return 1; }
      const text = await sh.editor(abs, n ? n.content : "");
      if (text === null) return 0;
      const err = sh.writeFile(args[0], text, false);
      if (err) { io.err(`nano: could not save ${args[0]}: ${err}\n`); return 1; }
      return 0;
    }
    return COMMANDS.nanoHelp(args, i, io, sh);
  },
  nanoHelp: (args, _i, io) => { io.err(`nano: there is no full-screen editor in this web terminal. Write files with echo instead:\n  echo "your text" > ${args[0] ?? "file.txt"}      (replace)\n  echo "more text" >> ${args[0] ?? "file.txt"}     (add a line)\n`); return 1; },
  vi: (args, i, io, sh) => COMMANDS.nano(args, i, io, sh),
  vim: (args, i, io, sh) => COMMANDS.nano(args, i, io, sh),
  less: (args, stdin, io, sh) => COMMANDS.cat(args, stdin, io, sh),
  more: (args, stdin, io, sh) => COMMANDS.cat(args, stdin, io, sh),
  sh: (args, _i, io, sh) => (args[0] ? (() => { const n = sh.sys.find(sh.sys.resolve(args[0])); if (!n) { io.err(`sh: ${args[0]}: No such file\n`); return 127; } return sh.runText(n.content, args.slice(1), io, args[0]); })() : 0),
  bash: (args, i, io, sh) => COMMANDS.sh(args, i, io, sh),
  exit: (a, _i, io, sh) => {
    if (sh.depth > 0) throw new Flow("exit", Number(a[0] ?? sh.sys.lastStatus) || 0);
    io.out("logout (this terminal stays open on the web page)\n"); return 0;
  },
  return: (a, _i, io, sh) => { if (sh.depth === 0) { io.err("bash: return: can only be used in a function or script\n"); return 1; } throw new Flow("return", Number(a[0] ?? sh.sys.lastStatus) || 0); },
  break: () => { throw new Flow("break"); },
  continue: () => { throw new Flow("continue"); },
  test: (a, _i, io, sh) => {
    const args = a[0] === "!" ? a.slice(1) : a;
    if (args.length === 2 && ["-r", "-w", "-x", "-s"].includes(args[0])) {
      const n = sh.sys.find(sh.sys.resolve(args[1]));
      const yes = !!n && (args[0] === "-s" ? (n.content.length > 0 || !!n.read) : sh.sys.can(n, args[0][1] as "r" | "w" | "x"));
      return (yes !== (a[0] === "!")) ? 0 : 1;
    }
    return testCmd(a, (p) => { const n = sh.sys.find(sh.sys.resolve(p)); return n ? n.kind : null; }, io.err);
  },
  "[": (a, i, io, sh) => {
    if (a[a.length - 1] !== "]") { io.err("[: missing `]' (it needs a space before it, like [ $x -gt 3 ])\n"); return 2; }
    return COMMANDS.test(a.slice(0, -1), i, io, sh);
  },
  "[[": async (a, i, io, sh) => {
    if (a[a.length - 1] !== "]]") { io.err("[[: missing `]]'\n"); return 2; }
    const inner = a.slice(0, -1);
    const pat = (x: string, y: string) => new RegExp("^" + y.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, "[\\s\\S]*").replace(/\?/g, "[\\s\\S]") + "$").test(x);
    const one = async (w: string[]): Promise<number> => {
      if (w[0] === "!") return (await one(w.slice(1))) === 0 ? 1 : 0;
      if (w.length === 3 && (w[1] === "==" || w[1] === "=" || w[1] === "!=") && /[*?]/.test(w[2])) return pat(w[0], w[2]) === (w[1] !== "!=") ? 0 : 1;
      if (w.length === 3 && w[1] === "=~") { try { return new RegExp(w[2]).test(w[0]) ? 0 : 1; } catch { io.err("[[: bad regular expression\n"); return 2; } }
      return COMMANDS.test(w, i, io, sh);
    };
    // && binds tighter than ||, as in bash.
    const groups: string[][][] = [[[]]];
    for (const w of inner) {
      if (w === "||") groups.push([[]]);
      else if (w === "&&") groups[groups.length - 1].push([]);
      else { const g = groups[groups.length - 1]; g[g.length - 1].push(w); }
    }
    for (const g of groups) {
      let ok = true;
      for (const atom of g) if ((await one(atom)) !== 0) { ok = false; break; }
      if (ok) return 0;
    }
    return 1;
  },
  seq: (a, _i, io) => {
    const n = a.map(Number);
    const [from, step, to] = n.length >= 3 ? [n[0], n[1], n[2]] : n.length === 2 ? [n[0], 1, n[1]] : [1, 1, n[0]];
    if ([from, step, to].some((x) => !Number.isFinite(x)) || !step) { io.err("seq: give numbers, like seq 5 or seq 1 10\n"); return 1; }
    let out = "";
    for (let v = from, c = 0; (step > 0 ? v <= to : v >= to) && c < 10000; v += step, c++) out += v + "\n";
    io.out(out); return 0;
  },
  read: (a, stdin, io, sh) => {
    const names = a.filter((x, k) => !x.startsWith("-") && a[k - 1] !== "-p" && a[k - 1] !== "-d");
    if (!names.length) names.push("REPLY");
    if (!stdin && sh.stdinLines) {
      if (!sh.stdinLines.length) return 1;
      const line = sh.stdinLines.shift()!;
      const ifs = sh.sys.env.IFS;
      const words = ifs && ifs !== " " ? line.split(new RegExp(`[${ifs.replace(/[\]\\^-]/g, "\\$&")}]`)) : line.trim().split(/\s+/);
      names.forEach((nm, k) => { sh.sys.env[nm] = k === names.length - 1 ? words.slice(k).join(ifs && ifs !== " " ? ifs[0] : " ") : words[k] ?? ""; });
      return 0;
    }
    if (!stdin) { io.err("read: in this web terminal read only works with a pipe (echo 5 | read n) or a file (read n < file). In scripts, pass values as arguments: ./script.sh 5\n"); return 1; }
    const words = stdin.split("\n")[0].trim().split(/\s+/);
    names.forEach((n, i) => { sh.sys.env[n] = i === names.length - 1 ? words.slice(i).join(" ") : words[i] ?? ""; });
    return 0;
  },
  local: (a, _i, _io, sh) => { for (const x of a) { const i = x.indexOf("="); if (i > 0) sh.sys.env[x.slice(0, i)] = x.slice(i + 1); } return 0; },
  basename: (a, _i, io) => { io.out((a[0] ?? "").replace(/\/+$/, "").split("/").pop()!.replace(a[1] ?? "\u0000", "") + "\n"); return 0; },
};

/** Joins a multi-line if/for/while into one line, the way bash stores it in history. */
export function flattenCommand(text: string): string {
  return text.trim().split("\n").map((l) => l.trim()).filter(Boolean).join(" ; ")
    .replace(/\s;\s(then|do|else|elif|fi|done|\})\b/g, "; $1").replace(/\b(then|do|else|\{) ;/g, "$1");
}

/** Splits example text into the commands a person would enter one by one (a whole loop counts as one). */
export function commandGroups(sh: Shell, text: string): string[] {
  const groups: string[] = [];
  let buf: string[] = [];
  for (const l of text.split("\n")) {
    buf.push(l);
    const c = buf.join("\n");
    if (sh.needsMore(c)) continue;
    groups.push(buf.length > 1 ? flattenCommand(c) : c);
    buf = [];
  }
  if (buf.length) groups.push(flattenCommand(buf.join("\n")));
  return groups;
}
