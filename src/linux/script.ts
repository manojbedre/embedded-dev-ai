// Shell scripting for the practice Linux: if/elif/else, while/until, for, functions,
// break/continue/return/exit, $(( arithmetic )) and $( command substitution ).

export type Node =
  | { k: "cmd"; line: string }
  | { k: "if"; arms: { cond: Node[]; body: Node[] }[]; els: Node[] | null }
  | { k: "loop"; until: boolean; cond: Node[]; body: Node[]; input?: { file?: string; cmd?: string } }
  | { k: "cfor"; init: string; cond: string; step: string; body: Node[] }
  | { k: "for"; v: string; items: string; body: Node[] }
  | { k: "func"; name: string; body: Node[] }
  | { k: "case"; word: string; arms: { pats: string[]; body: Node[] }[] };

/** Thrown when the text stops in the middle of an if/while/for: the terminal asks for more lines. */
export class Incomplete extends Error {}
export class ScriptSyntaxError extends Error {}

/** Control flow inside a running script. */
export class Flow {
  constructor(public kind: "break" | "continue" | "return" | "exit", public code = 0) {}
}

/** Split script text into statements: by line and by ; outside quotes and $( ). Keywords like then/do/else are peeled off. */
export function statements(text: string): string[] {
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    let cur = "", q: string | null = null, depth = 0;
    const push = () => {
      let s = cur.trim();
      cur = "";
      // peel keywords that start a statement: "then echo hi" -> "then", "echo hi"
      for (;;) {
        const m = /^(then|do|else|\{)\s+(.+)$/.exec(s) ?? /^((?:function\s+)?[A-Za-z_][\w-]*\s*\(\)\s*\{)\s+(.+)$/.exec(s);
        if (!m) break;
        out.push(m[1]); s = m[2].trim();
      }
      if (s) out.push(s);
    };
    for (let i = 0; i < raw.length; i++) {
      const c = raw[i];
      if (q) { cur += c; if (c === "\\" && q === '"') { cur += raw[++i] ?? ""; continue; } if (c === q) q = null; continue; }
      if (c === "'" || c === '"' || c === "`") { q = c; cur += c; continue; }
      if (c === "#" && (i === 0 || /\s/.test(raw[i - 1])) && depth === 0) break;
      if (c === "(") { depth++; cur += c; continue; }
      if (c === ")" && depth > 0) { depth--; cur += c; continue; }
      if (c === ";" && depth === 0) {
        if (raw[i + 1] === ";") { cur += ";;"; i++; continue; }
        push(); continue;
      }
      cur += c;
    }
    push();
  }
  return out;
}

const first = (s: string) => s.split(/\s+/)[0];

/** Splits a case body at ;; (outside quotes). */
function splitArms(body: string): string[] {
  const out: string[] = []; let cur = "", q: string | null = null;
  for (let i = 0; i < body.length; i++) {
    const c = body[i];
    if (q) { cur += c; if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; cur += c; continue; }
    if (c === ";" && body[i + 1] === ";") { out.push(cur); cur = ""; i++; continue; }
    cur += c;
  }
  out.push(cur);
  return out;
}

/** Where the ) that ends a case pattern is (outside quotes and brackets). */
function patternEnd(item: string): number {
  let q: string | null = null, br = 0;
  for (let i = 0; i < item.length; i++) {
    const c = item[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === "'" || c === '"') { q = c; continue; }
    if (c === "[") br++; else if (c === "]") br = Math.max(0, br - 1);
    else if (c === ")" && br === 0) return i;
    else if (c === "\n") return -1;
  }
  return -1;
}

export function parse(text: string): Node[] {
  const st = statements(text);
  let i = 0;
  const list = (stops: string[]): Node[] => {
    const nodes: Node[] = [];
    while (i < st.length) {
      const s = st[i];
      const w = first(s);
      if (stops.includes(w)) return nodes;
      if (["then", "do", "done", "fi", "else", "elif", "}"].includes(w)) throw new ScriptSyntaxError(`syntax error near unexpected token \`${w}'`);
      i++;
      if (w === "if") {
        const arms: { cond: Node[]; body: Node[] }[] = [];
        let condText = s.slice(2).trim();
        for (;;) {
          const cond = condText ? parse(condText) : list(["then"]);
          if (condText) { if (i >= st.length) throw new Incomplete(); }
          if (i >= st.length) throw new Incomplete();
          if (st[i] !== "then") throw new ScriptSyntaxError("syntax error: expected `then' after the if condition");
          i++;
          const body = list(["elif", "else", "fi"]);
          if (i >= st.length) throw new Incomplete();
          arms.push({ cond, body });
          const kw = first(st[i]);
          if (kw === "elif") { condText = st[i].slice(4).trim(); i++; continue; }
          if (kw === "else") { i++; const els = list(["fi"]); if (i >= st.length) throw new Incomplete(); i++; nodes.push({ k: "if", arms, els }); break; }
          i++; nodes.push({ k: "if", arms, els: null }); break;
        }
      } else if (w === "while" || w === "until" || /\|\s*(while|until)\s/.test(s.replace(/'[^']*'|"(?:[^"\\]|\\.)*"/g, '""'))) {
        // cmd | while read line; do ... done  feeds cmd's output to the loop
        const piped = w !== "while" && w !== "until" ? /^(.*)\|\s*(while|until)\s+(.*)$/.exec(s) : null;
        const kw = piped ? piped[2] : w;
        const condText = piped ? piped[3].trim() : s.slice(w.length).trim();
        const cond = condText ? parse(condText) : list(["do"]);
        if (i >= st.length) throw new Incomplete();
        if (st[i] !== "do") throw new ScriptSyntaxError(`syntax error: expected \`do' after the ${kw} condition`);
        i++;
        const body = list(["done"]);
        if (i >= st.length) throw new Incomplete();
        const redir = /^done\s*<\s*(\S+)\s*$/.exec(st[i]);
        i++;
        const input = piped ? { cmd: piped[1].trim() } : redir ? { file: redir[1] } : undefined;
        nodes.push({ k: "loop", until: kw === "until", cond, body, ...(input ? { input } : {}) });
      } else if (w === "case") {
        // Gather everything up to esac, then split it into "pattern) commands ;;" arms.
        const parts = [s];
        while (!/(^|\s|;)esac$/.test(parts[parts.length - 1].trim())) {
          if (i >= st.length) throw new Incomplete();
          parts.push(st[i++]);
        }
        const all = parts.join("\n").replace(/\s*esac$/, "");
        const head = /^case\s+(.+?)\s+in\b([\s\S]*)$/.exec(all);
        if (!head) throw new ScriptSyntaxError("syntax error: write it as  case WORD in  pattern) commands ;;  esac");
        const arms: { pats: string[]; body: Node[] }[] = [];
        for (const raw of splitArms(head[2])) {
          const item = raw.trim();
          if (!item) continue;
          const close = patternEnd(item);
          if (close < 0) throw new ScriptSyntaxError(`syntax error near \`${item.split(/\s/)[0]}': a case pattern needs a ) after it`);
          const pats = item.slice(0, close).replace(/^\(/, "").split("|").map((x) => x.trim()).filter(Boolean);
          arms.push({ pats, body: parse(item.slice(close + 1).trim()) });
        }
        nodes.push({ k: "case", word: head[1].trim(), arms });
      } else if (/^for\s*\(\(/.test(s)) {
        const m = /^for\s*\(\((.*)\)\)\s*$/.exec(s);
        const parts = m ? m[1].split(";") : [];
        if (!m || parts.length !== 3) throw new ScriptSyntaxError("syntax error: write it as  for ((i=0; i<5; i++))");
        if (i >= st.length) throw new Incomplete();
        if (st[i] !== "do") throw new ScriptSyntaxError("syntax error: expected `do' after the for line");
        i++;
        const body = list(["done"]);
        if (i >= st.length) throw new Incomplete();
        i++;
        nodes.push({ k: "cfor", init: parts[0].trim(), cond: parts[1].trim(), step: parts[2].trim(), body });
      } else if (w === "for") {
        const m = /^for\s+([A-Za-z_]\w*)(?:\s+in\s+(.*))?$/.exec(s);
        if (!m) throw new ScriptSyntaxError("syntax error: write it as  for NAME in item1 item2 ...");
        if (i >= st.length) throw new Incomplete();
        if (st[i] !== "do") throw new ScriptSyntaxError("syntax error: expected `do' after the for line");
        i++;
        const body = list(["done"]);
        if (i >= st.length) throw new Incomplete();
        i++;
        nodes.push({ k: "for", v: m[1], items: m[2] ?? '"$@"', body });
      } else if (/^(function\s+)?[A-Za-z_][\w-]*\s*\(\)\s*\{?$/.test(s) || /^function\s+[A-Za-z_][\w-]*\s*\{?$/.test(s)) {
        const name = s.replace(/^function\s+/, "").replace(/\s*\(\).*$/, "").replace(/\s*\{$/, "").trim();
        if (!s.endsWith("{")) { if (i >= st.length) throw new Incomplete(); if (st[i] !== "{") throw new ScriptSyntaxError("syntax error: expected `{' to start the function"); i++; }
        const body = list(["}"]);
        if (i >= st.length) throw new Incomplete();
        i++;
        nodes.push({ k: "func", name, body });
      } else nodes.push({ k: "cmd", line: s });
    }
    if (stops.length) throw new Incomplete();
    return nodes;
  };
  const nodes = list([]);
  if (i < st.length) throw new ScriptSyntaxError(`syntax error near unexpected token \`${first(st[i])}'`);
  return nodes;
}

/** Integer arithmetic for $(( )): + - * / % ** << >> & | ^ ~ comparisons && || ! parentheses, and 0x hex numbers. */
export function arith(expr: string, env: Record<string, string>): number {
  const src = expr.replace(/\$\{?([A-Za-z_]\w*|\d+|#)\}?/g, (_m, n) => env[n] || "0");
  const toks = src.match(/0[xX][0-9a-fA-F]+|\d+|[A-Za-z_]\w*|\*\*|<<|>>|<=|>=|==|!=|&&|\|\||[-+*/%()<>!&|^~]/g) ?? [];
  let p = 0;
  const peek = () => toks[p];
  const bin = (next: () => number, ops: Record<string, (a: number, b: number) => number>) => () => {
    let a = next();
    while (peek() in ops) { const o = toks[p++]; a = ops[o](a, next()); }
    return a;
  };
  const atom = (): number => {
    const t = toks[p++];
    if (t === undefined) throw new Error("arithmetic: expression is incomplete");
    if (t === "(") { const v = or(); if (toks[p++] !== ")") throw new Error("arithmetic: missing )"); return v; }
    if (t === "-") return -atom();
    if (t === "+") return atom();
    if (t === "!") return atom() ? 0 : 1;
    if (t === "~") return ~atom();
    if (/^0[xX]/.test(t)) return parseInt(t, 16);
    if (/^\d+$/.test(t)) return parseInt(t, 10);
    if (/^[A-Za-z_]/.test(t)) return parseInt(env[t] || "0", 10) || 0;
    throw new Error(`arithmetic: unexpected '${t}'`);
  };
  const pow = (): number => { const a = atom(); if (peek() === "**") { p++; return a ** pow(); } return a; };
  const mul = bin(pow, { "*": (a, b) => a * b, "/": (a, b) => { if (!b) throw new Error("division by 0"); return Math.trunc(a / b); }, "%": (a, b) => { if (!b) throw new Error("division by 0"); return a % b; } });
  const add = bin(mul, { "+": (a, b) => a + b, "-": (a, b) => a - b });
  const shift = bin(add, { "<<": (a, b) => a << b, ">>": (a, b) => a >> b });
  const cmp = bin(shift, { "<": (a, b) => +(a < b), ">": (a, b) => +(a > b), "<=": (a, b) => +(a <= b), ">=": (a, b) => +(a >= b), "==": (a, b) => +(a === b), "!=": (a, b) => +(a !== b) });
  const band = bin(cmp, { "&": (a, b) => a & b });
  const bxor = bin(band, { "^": (a, b) => a ^ b });
  const bor = bin(bxor, { "|": (a, b) => a | b });
  const and = bin(bor, { "&&": (a, b) => +(!!a && !!b) });
  const or = bin(and, { "||": (a, b) => +(!!a || !!b) });
  const v = or();
  if (p < toks.length) throw new Error(`arithmetic: unexpected '${toks[p]}'`);
  return v;
}

/** The test / [ command: files, strings and numbers. Returns 0 (true), 1 (false) or 2 (error). */
export function testCmd(args: string[], exists: (p: string) => "file" | "dir" | "dev" | null, err: (t: string) => void): number {
  const a = [...args];
  if (a[0] === "!") return testCmd(a.slice(1), exists, err) === 0 ? 1 : 0;
  const ai = a.indexOf("-a"), oi = a.indexOf("-o");
  if (oi > 0) return testCmd(a.slice(0, oi), exists, err) === 0 || testCmd(a.slice(oi + 1), exists, err) === 0 ? 0 : 1;
  if (ai > 0) return testCmd(a.slice(0, ai), exists, err) === 0 && testCmd(a.slice(ai + 1), exists, err) === 0 ? 0 : 1;
  const ok = (b: boolean) => (b ? 0 : 1);
  if (a.length === 0) return 1;
  if (a.length === 1) return ok(a[0] !== "");
  if (a.length === 2) {
    const [o, v] = a;
    if (o === "-z") return ok(v === "");
    if (o === "-n") return ok(v !== "");
    if (o === "-e") return ok(!!exists(v));
    if (o === "-f") return ok(exists(v) === "file");
    if (o === "-d") return ok(exists(v) === "dir");
    if (o === "-c") return ok(exists(v) === "dev");
    if (o === "-r" || o === "-w" || o === "-x" || o === "-s") return ok(!!exists(v));
    err(`test: ${o}: unknown test. Try -f (file), -d (folder), -e (exists), -z (empty), -n (not empty)\n`); return 2;
  }
  if (a.length === 3) {
    const [x, o, y] = a;
    if (o === "=" || o === "==") return ok(x === y);
    if (o === "!=") return ok(x !== y);
    const nums = ["-eq", "-ne", "-lt", "-le", "-gt", "-ge"];
    if (nums.includes(o)) {
      if (!/^-?\d+$/.test(x) || !/^-?\d+$/.test(y)) { err(`test: integer expression expected (got "${!/^-?\d+$/.test(x) ? x : y}")\n`); return 2; }
      const m = parseInt(x, 10), n = parseInt(y, 10);
      return ok({ "-eq": m === n, "-ne": m !== n, "-lt": m < n, "-le": m <= n, "-gt": m > n, "-ge": m >= n }[o]!);
    }
    if (o === "<") return ok(x < y);
    if (o === ">") return ok(x > y);
  }
  err("test: too many arguments (put \"quotes\" around variables that may contain spaces)\n");
  return 2;
}
