// A bash-like shell for the simulated system: quoting, $VARS, globs, pipes, > and >>,
// ; && ||, simple for loops, scripts with #!, sudo, and the commands the basic lessons use.

import { LinuxSystem, modeString, type FileNode, type Proc } from "./system";
import { decodeElf, describeElf, DEV_COMMANDS, runProgram } from "./devtools";
import { arith, Flow, Incomplete, parse, ScriptSyntaxError, testCmd, type Node } from "./script";

export interface IO {
  out: (text: string) => void;
  err: (text: string) => void;
  /** True once the learner pressed Ctrl+C. */
  cancelled: () => boolean;
}

type Result = number; // exit status
type Cmd = (args: string[], stdin: string, io: IO, sh: Shell) => Promise<Result> | Result;

const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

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
      const d = inner.indexOf(":-");
      if (d > 0) { const v = env[inner.slice(0, d)]; return [v ? v : inner.slice(d + 2), e + 1]; }
      if (inner.startsWith("#")) return [String((env[inner.slice(1)] ?? "").length), e + 1];
      return [env[inner] ?? "", e + 1];
    }
    const m = /^[A-Za-z_][A-Za-z0-9_]*/.exec(s.slice(j + 1));
    if (!m) return ["$", j + 1];
    return [env[m[0]] ?? "", j + 1 + m[0].length];
  };
  while (i < line.length) {
    const c = line[i];
    if (c === "'") { const e = line.indexOf("'", i + 1); if (e < 0) return null; cur += line.slice(i + 1, e); has = true; i = e + 1; continue; }
    if (c === '"') {
      let j = i + 1; has = true;
      while (j < line.length && line[j] !== '"') {
        if (line[j] === "\\" && j + 1 < line.length) { cur += line[j + 1]; j += 2; continue; }
        if (line[j] === "$") { const [v, n] = expand(line, j); cur += v; j = n; continue; }
        cur += line[j]; j++;
      }
      if (j >= line.length) return null;
      i = j + 1; continue;
    }
    if (c === "\\" && i + 1 < line.length) { cur += line[i + 1]; has = true; i += 2; continue; }
    if (c === "$") { const [v, n] = expand(line, i); cur += v; has = true; i = n; continue; }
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
  /** How deep we are inside scripts and functions (0 = typing at the prompt). */
  depth = 0;
  /** Opens the page's text editor for nano; resolves with the new text, or null if closed without saving. */
  editor: ((path: string, text: string) => Promise<string | null>) | null = null;

  constructor(sys = new LinuxSystem()) {
    this.sys = sys;
    this.commands = { ...COMMANDS, ...DEV_COMMANDS };
  }

  private boardShell: Shell | null = null;
  /** The board this PC can reach over the network (scp, ssh). Made the first time it is needed. */
  get board(): Shell {
    if (!this.boardShell) {
      this.boardShell = new Shell(new LinuxSystem("board"));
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
      if (t === "exit" || t === "logout") { io.out(`logout\nConnection to ${this.session.sys.hostname} closed.\n`); this.session = null; st = 0; }
      else st = await this.session.run(line, tee);
      if (t) this.log.push({ line: `[board] ${t}`, status: st, out: seen });
      return st;
    }
    const flat = line.trim().split("\n").map((l) => l.trim()).filter(Boolean).join(" ; ").replace(/\s;\s(then|do|else|fi|done|\})\b/g, "; $1").replace(/\b(then|do|else|\{) ;/g, "$1");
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
      } else if (n.k === "for") {
        st = 0;
        const items = (tokenize(await this.substitute(n.items, io), this.sys.env, this.sys.lastStatus) ?? []).flatMap((x) => this.glob(x));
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
      try { v = arith(ar[2], this.sys.env); } catch (e) { io.err(`bash: ((: ${(e as Error).message}\n`); return 1; }
      const st = v !== 0 ? 0 : 1;
      return ar[1] ? 1 - st : st;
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
        await this.execNodes(parse(inner), { out: (t) => { buf += t; }, err: io.err, cancelled: io.cancelled });
        this.sys.lastStatus = saved;
        out += buf.replace(/\n+$/, "");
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
      const stageIO: IO = last ? io : { out: (t) => { buf += t; }, err: io.err, cancelled: io.cancelled };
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
      words.push(...this.glob(t));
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
    const runIO: IO = { out: outFn, err: errFn, cancelled: io.cancelled };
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
    const c = this.commands[name];
    if (!c) {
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
    if (elf) {
      if (elf.arch !== s.arch) {
        io.err(`bash: ${path}: cannot execute binary file: Exec format error\n(This program was built for ${elf.arch === "aarch64" ? "ARM (aarch64)" : "x86-64"}, but this computer is ${s.arch === "aarch64" ? "ARM (aarch64)" : "x86-64"}.)\n`);
        return 126;
      }
      return runProgram(elf, s, io);
    }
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
  pwd: "print the folder you are in", ls: "list files (-l long, -a hidden)", cd: "change folder (cd .., cd ~, cd /path)",
  cat: "print a file", echo: "print text (echo hi > file writes it)", mkdir: "make a folder (-p makes parents)", touch: "make an empty file",
  rm: "remove files (-r folders)", cp: "copy", mv: "move or rename", head: "first lines (-n N)", tail: "last lines (-n N)", wc: "count lines, words, bytes",
  grep: "find lines that match (-i ignore case, -n line numbers, -c count)", chmod: "change permissions (chmod +x file, chmod 644 file)",
  whoami: "your user name", sudo: "run one command as root", ps: "list processes (ps aux)", kill: "send a signal to a process (kill -l lists them)", uname: "kernel and machine (-a)",
  top: "busiest processes (one snapshot)", pstree: "processes as a family tree", trap: "run a command when a signal arrives (in scripts)", seq: "count: seq 1 5", test: "check files, text and numbers ([ ] is the same)", nice: "start a command with lower priority", renice: "change a running process's nice value", chrt: "show or set real-time scheduling",
  free: "memory use (-h)", df: "disk space (-h)", dmesg: "kernel messages", history: "commands you ran", clear: "clear the screen", man: "a short manual",
  find: "search for files (find . -name '*.txt')", sort: "sort lines", uniq: "drop repeated lines", which: "where a command lives", env: "environment variables",
  export: "set an environment variable", sleep: "wait N seconds", date: "the date and time", uptime: "how long the system has run", hostname: "the machine name",
  id: "your user and groups", file: "what kind of file it is", tree: "show folders as a tree", nano: "edit a file in a simple editor (Ctrl+S saves)",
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
      if (n.kind === "dir" && !s.can(n, "r")) { io.err(`ls: cannot open directory '${t}': Permission denied\n`); st = 2; continue; }
      const items: FileNode[] = n.kind === "dir" ? [...n.children.values()].filter((c) => f.has("a") || !c.name.startsWith(".")).sort((x, y) => x.name.localeCompare(y.name)) : [n];
      if (targets.length > 1 && n.kind === "dir") io.out(`${t}:\n`);
      const show = (c: FileNode) => (n.kind === "dir" ? c.name : t);
      if (f.has("l")) {
        if (n.kind === "dir") io.out(`total ${items.length * 4}\n`);
        for (const c of items) {
          const size = c.read ? 4096 : c.kind === "dir" ? 4096 : c.content.length;
          io.out(`${modeString(c)} 1 ${c.owner.padEnd(7)} ${(c.owner === "learner" ? "learner" : c.name.startsWith("gpio") ? "gpio" : "root").padEnd(7)} ${String(size).padStart(5)} ${fmtDate(c.mtime)} ${show(c)}${c.kind === "dir" ? "/" : ""}${c.link ? ` -> ${c.link}` : ""}\n`);
        }
      } else if (items.length) io.out(items.map((c) => show(c) + (c.kind === "dir" ? "/" : (c.mode & 0o111) ? "*" : "")).join("  ") + "\n");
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
  cat: (args, stdin, io, sh) => {
    const { rest } = flags(args);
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
  printf: (args, _i, io) => { io.out((args[0] ?? "").replace(/\\n/g, "\n").replace(/%s/g, () => args.splice(1, 1)[0] ?? "")); return 0; },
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
    try { re = new RegExp(pat, f.has("i") ? "i" : ""); } catch { re = new RegExp(pat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), f.has("i") ? "i" : ""); }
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
    else for (const file of files) { const t = readNode(sh, file, io, "grep"); if (t === null) return 2; scan(t, files.length > 1 ? file : null); }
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
    const rel = sh.sys.machine === "pc" ? "6.12.0-generic" : "6.12.0-embedded";
    io.out(a ? `Linux ${sh.sys.hostname} ${rel} #1 SMP PREEMPT ${sh.sys.arch} GNU/Linux\n` : r ? rel + "\n" : m ? sh.sys.arch + "\n" : "Linux\n"); return 0;
  },
  hostname: (_a, _i, io, sh) => { io.out(sh.sys.hostname + "\n"); return 0; },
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
  dmesg: (_a, _i, io, sh) => { io.out(sh.sys.dmesg.join("\n") + "\n"); return 0; },
  history: (_a, _i, io, sh) => { sh.sys.history.forEach((h, i) => io.out(`${String(i + 1).padStart(5)}  ${h}\n`)); return 0; },
  clear: (_a, _i, io) => { io.out("\u001bc"); return 0; },
  which: (args, _i, io, sh) => { let st = 0; for (const a of args) { if (sh.commands[a]) io.out(`/usr/bin/${a}\n`); else st = 1; } return st; },
  env: (_a, _i, io, sh) => { for (const [k, v] of Object.entries(sh.sys.env)) if (!/^\d+$/.test(k)) io.out(`${k}=${v}\n`); return 0; },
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
      const kind = n.kind === "file" && n.content.startsWith("\u007fELF") ? describeElf(n.content) : n.kind === "dir" ? "directory" : n.kind === "dev" ? "character special (device)" : n.content.startsWith("#!") ? "POSIX shell script, ASCII text executable" : n.content ? "ASCII text" : n.read ? "a kernel file (made up when you read it)" : "empty";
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
    const pat = (x: string, y: string) => new RegExp("^" + y.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, ".*").replace(/\?/g, ".") + "$").test(x);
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
    const names = a.filter((x) => !x.startsWith("-"));
    if (!stdin) { io.err("read: in this web terminal read only works with a pipe (echo 5 | read n) or a file (read n < file). In scripts, pass values as arguments: ./script.sh 5\n"); return 1; }
    const words = stdin.split("\n")[0].trim().split(/\s+/);
    names.forEach((n, i) => { sh.sys.env[n] = i === names.length - 1 ? words.slice(i).join(" ") : words[i] ?? ""; });
    return 0;
  },
  local: (a, _i, _io, sh) => { for (const x of a) { const i = x.indexOf("="); if (i > 0) sh.sys.env[x.slice(0, i)] = x.slice(i + 1); } return 0; },
  basename: (a, _i, io) => { io.out((a[0] ?? "").replace(/\/+$/, "").split("/").pop()!.replace(a[1] ?? "\u0000", "") + "\n"); return 0; },
};
