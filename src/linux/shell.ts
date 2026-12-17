// A bash-like shell for the simulated system: quoting, $VARS, globs, pipes, > and >>,
// ; && ||, simple for loops, scripts with #!, sudo, and the commands the basic lessons use.

import { LinuxSystem, modeString, type FileNode } from "./system";

export interface IO {
  out: (text: string) => void;
  err: (text: string) => void;
  /** True once the learner pressed Ctrl+C. */
  cancelled: () => boolean;
}

type Result = number; // exit status
type Cmd = (args: string[], stdin: string, io: IO, sh: Shell) => Promise<Result> | Result;

const sleepMs = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Split a line into words, keeping quotes together. Returns null when a quote is left open. */
export function tokenize(line: string, env: Record<string, string>, status: number): string[] | null {
  const out: string[] = [];
  let cur = "", has = false, i = 0;
  const expand = (s: string, j: number): [string, number] => {
    if (s[j + 1] === "?") return [String(status), j + 2];
    if (s[j + 1] === "{") { const e = s.indexOf("}", j); const name = s.slice(j + 2, e); return [env[name] ?? "", e + 1]; }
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
    if (c === " " || c === "\t") { if (has) { out.push(cur); cur = ""; has = false; } i++; continue; }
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
  log: { line: string; status: number }[] = [];

  constructor(sys = new LinuxSystem()) {
    this.sys = sys;
    this.commands = COMMANDS;
  }

  prompt() {
    const s = this.sys;
    const home = s.env.HOME;
    const where = s.cwd === home ? "~" : s.cwd.startsWith(home + "/") ? "~" + s.cwd.slice(home.length) : s.cwd;
    return `${s.user}@${s.hostname}:${where}${s.isRoot() ? "#" : "$"} `;
  }

  /** Run one line the learner typed. */
  async run(line: string, io: IO): Promise<number> {
    if (line.trim()) this.sys.history.push(line);
    const status = await this.runLine(line, io);
    this.sys.lastStatus = status;
    if (line.trim()) this.log.push({ line: line.trim(), status });
    return status;
  }

  async runLine(line: string, io: IO): Promise<number> {
    // for VAR in a b c; do ...; done (on one line)
    const forM = /^\s*for\s+([A-Za-z_]\w*)\s+in\s+(.*?);\s*do\s+(.*);\s*done\s*$/.exec(line);
    if (forM) {
      const items = tokenize(forM[2], this.sys.env, this.sys.lastStatus) ?? [];
      let st = 0;
      for (const it of items.flatMap((x) => this.glob(x))) {
        if (io.cancelled()) return 130;
        this.sys.env[forM[1]] = it;
        st = await this.runLine(forM[3], io);
      }
      return st;
    }
    const toks = tokenize(line, this.sys.env, this.sys.lastStatus);
    if (!toks) { io.err("bash: unexpected end of line: a quote was not closed\n"); return 2; }
    let status = 0;
    let seg: string[] = [];
    let mode = ";";
    const flush = async () => {
      if (!seg.length) return;
      if (mode === "&&" && status !== 0) { seg = []; return; }
      if (mode === "||" && status === 0) { seg = []; return; }
      status = await this.pipeline(seg, io);
      seg = [];
    };
    for (const t of toks) {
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
    for (let i = 0; i < toks.length; i++) {
      const t = toks[i];
      if (isOp(t) && (op(t) === ">" || op(t) === ">>")) {
        const f = toks[i + 1];
        if (!f || isOp(f)) { io.err("bash: syntax error near unexpected token `newline'\n"); return 2; }
        redirect = { file: f, append: op(t) === ">>" }; i++; continue;
      }
      if (isOp(t) && op(t) === "<") { inFile = toks[i + 1]; i++; continue; }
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
    let captured = "";
    const runIO: IO = redirect ? { out: (t) => { captured += t; }, err: io.err, cancelled: io.cancelled } : io;
    const status = await this.exec(words, stdin, runIO);
    if (redirect) {
      const err = this.writeFile(redirect.file, captured, redirect.append);
      if (err) { io.err(`bash: ${redirect.file}: ${err}\n`); return 1; }
    }
    return status;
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
    return this.runText(n.content, args, io);
  }

  async runText(text: string, args: string[], io: IO): Promise<number> {
    const lines = text.split("\n");
    let st = 0;
    const saved = { ...this.sys.env };
    args.forEach((a, i) => { this.sys.env[String(i + 1)] = a; });
    for (let i = 0; i < lines.length; i++) {
      if (io.cancelled()) return 130;
      let l = lines[i].trim();
      if (!l || l.startsWith("#")) continue;
      // Gather a multi-line for loop into one line.
      if (/^for\s/.test(l) && !/;\s*done\s*$/.test(l)) {
        const body: string[] = [];
        let header = l.replace(/;?\s*do\s*$/, "");
        i++;
        if (!/do\s*$/.test(l)) { while (i < lines.length && lines[i].trim() !== "do") i++; i++; }
        while (i < lines.length && lines[i].trim() !== "done") { if (lines[i].trim()) body.push(lines[i].trim()); i++; }
        header = header.replace(/;\s*$/, "");
        l = `${header}; do ${body.join("; ")}; done`;
      }
      st = await this.runLine(l, io);
    }
    for (const k of Object.keys(this.sys.env)) if (/^\d+$/.test(k)) delete this.sys.env[k];
    Object.assign(this.sys.env, Object.fromEntries(Object.entries(saved).filter(([k]) => !/^\d+$/.test(k))));
    return st;
  }

  /** Completions for the last word (Tab key). */
  complete(line: string): string[] {
    const words = line.split(/\s+/);
    const last = words[words.length - 1] ?? "";
    if (words.length === 1) return Object.keys(this.commands).filter((c) => c.startsWith(last)).sort();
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
const lines = (t: string) => (t.endsWith("\n") ? t.slice(0, -1) : t).split("\n");
const fmtDate = (d: Date) => d.toLocaleString("en-GB", { month: "short", day: "2-digit", hour: "2-digit", minute: "2-digit", hour12: false }).replace(",", "");

const MAN: Record<string, string> = {
  pwd: "print the folder you are in", ls: "list files (-l long, -a hidden)", cd: "change folder (cd .., cd ~, cd /path)",
  cat: "print a file", echo: "print text (echo hi > file writes it)", mkdir: "make a folder (-p makes parents)", touch: "make an empty file",
  rm: "remove files (-r folders)", cp: "copy", mv: "move or rename", head: "first lines (-n N)", tail: "last lines (-n N)", wc: "count lines, words, bytes",
  grep: "find lines that match (-i ignore case, -n line numbers, -c count)", chmod: "change permissions (chmod +x file, chmod 644 file)",
  whoami: "your user name", sudo: "run one command as root", ps: "list processes (ps aux)", kill: "stop a process by PID", uname: "kernel and machine (-a)",
  free: "memory use (-h)", df: "disk space (-h)", dmesg: "kernel messages", history: "commands you ran", clear: "clear the screen", man: "a short manual",
  find: "search for files (find . -name '*.txt')", sort: "sort lines", uniq: "drop repeated lines", which: "where a command lives", env: "environment variables",
  export: "set an environment variable", sleep: "wait N seconds", date: "the date and time", uptime: "how long the system has run", hostname: "the machine name",
  id: "your user and groups", file: "what kind of file it is", tree: "show folders as a tree", nano: "a text editor (here: use echo > or cat > instead)",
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
          io.out(`${modeString(c)} 1 ${c.owner.padEnd(7)} ${(c.owner === "learner" ? "learner" : c.name.startsWith("gpio") ? "gpio" : "root").padEnd(7)} ${String(size).padStart(5)} ${fmtDate(c.mtime)} ${show(c)}${c.kind === "dir" ? "/" : ""}\n`);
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
        if (!f.has("c")) io.out(`${label ? label + ":" : ""}${f.has("n") ? `${i + 1}:` : ""}${l}\n`);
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
    const all = args.some((a) => /a|e/.test(a));
    const list = sh.sys.procs.filter((p) => all || p.user === sh.sys.user);
    if (all) { io.out("USER       PID %CPU %MEM COMMAND\n"); for (const p of list) io.out(`${p.user.padEnd(8)} ${String(p.pid).padStart(5)} ${p.cpu.toFixed(1).padStart(4)} ${p.mem.toFixed(1).padStart(4)} ${p.cmd}\n`); }
    else { io.out("  PID TTY          TIME CMD\n"); for (const p of list) io.out(`${String(p.pid).padStart(5)} pts/0    00:00:0${p.cpu > 1 ? 9 : 0} ${p.cmd.split(" ")[0].replace(/^-/, "")}\n`); }
    return 0;
  },
  kill: (args, _i, io, sh) => {
    const s = sh.sys;
    const pids = args.filter((a) => !a.startsWith("-")).map(Number);
    if (!pids.length) { io.err("kill: usage: kill [-9] pid\n"); return 2; }
    for (const pid of pids) {
      const i = s.procs.findIndex((p) => p.pid === pid);
      if (i < 0) { io.err(`bash: kill: (${pid}) - No such process\n`); return 1; }
      if (s.procs[i].user !== s.user && !s.isRoot()) { io.err(`bash: kill: (${pid}) - Operation not permitted\n`); return 1; }
      if (pid === 1) { io.err("bash: kill: (1) - Operation not permitted (that is init: the system needs it)\n"); return 1; }
      s.dmesg.push(`[${s.uptime().toFixed(6).padStart(12)}] process ${pid} (${s.procs[i].cmd.split(" ")[0]}) killed`);
      s.procs.splice(i, 1);
    }
    return 0;
  },
  uname: (args, _i, io) => {
    const a = args.includes("-a"); const r = args.includes("-r"); const m = args.includes("-m");
    io.out(a ? "Linux embedded-lab 6.12.0-embedded #1 SMP PREEMPT aarch64 GNU/Linux\n" : r ? "6.12.0-embedded\n" : m ? "aarch64\n" : "Linux\n"); return 0;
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
      const kind = n.kind === "dir" ? "directory" : n.kind === "dev" ? "character special (device)" : n.content.startsWith("#!") ? "POSIX shell script, ASCII text executable" : n.content ? "ASCII text" : n.read ? "a kernel file (made up when you read it)" : "empty";
      io.out(`${p}: ${kind}\n`);
    }
    return 0;
  },
  nano: (args, _i, io) => { io.err(`nano: there is no full-screen editor in this web terminal. Write files with echo instead:\n  echo "your text" > ${args[0] ?? "file.txt"}      (replace)\n  echo "more text" >> ${args[0] ?? "file.txt"}     (add a line)\n`); return 1; },
  vi: (args, i, io, sh) => COMMANDS.nano(args, i, io, sh),
  vim: (args, i, io, sh) => COMMANDS.nano(args, i, io, sh),
  less: (args, stdin, io, sh) => COMMANDS.cat(args, stdin, io, sh),
  more: (args, stdin, io, sh) => COMMANDS.cat(args, stdin, io, sh),
  sh: (args, _i, io, sh) => (args[0] ? (() => { const n = sh.sys.find(sh.sys.resolve(args[0])); if (!n) { io.err(`sh: ${args[0]}: No such file\n`); return 127; } return sh.runText(n.content, args.slice(1), io); })() : 0),
  bash: (args, i, io, sh) => COMMANDS.sh(args, i, io, sh),
  exit: (_a, _i, io) => { io.out("logout (this terminal stays open on the web page)\n"); return 0; },
};
