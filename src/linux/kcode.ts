// A small interpreter for the C inside a kernel module: enough to run init/exit functions,
// file_operations read/write handlers and platform driver probe/remove the way the lessons
// write them (if/else, for/while, locals, globals, ?:, calls into a few kernel APIs).

export type Val = number | string | null | Ref | Obj;
export interface Ref { ref: string }
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface Obj { obj: string; [k: string]: any }
export interface Var { v: Val; arr?: number; char?: boolean }

interface Tok { t: string; k: "id" | "num" | "str" | "chr" | "op"; pos: number }

const TOK = /\s+|\/\/[^\n]*|\/\*[\s\S]*?\*\/|"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|0[xX][0-9a-fA-F]+[uUlL]*|\d+[uUlL]*|[A-Za-z_]\w*|->|\+\+|--|<<=|>>=|<<|>>|<=|>=|==|!=|&&|\|\||\+=|-=|\*=|\/=|\|=|&=|\.\.\.|[{}()[\];,.?:~!%^&|*/+\-<>=#]/y;

function unesc(s: string) {
  return s.replace(/\\(n|t|r|0|\\|"|'|x[0-9a-fA-F]{2})/g, (_m, e: string) => (e === "n" ? "\n" : e === "t" ? "\t" : e === "r" ? "\r" : e === "0" ? "\u0000" : e[0] === "x" ? String.fromCharCode(parseInt(e.slice(1), 16)) : e));
}

export function tokenize(src: string): Tok[] {
  const out: Tok[] = [];
  TOK.lastIndex = 0;
  let i = 0;
  while (i < src.length) {
    TOK.lastIndex = i;
    const m = TOK.exec(src);
    if (!m) throw new Error(`unexpected character '${src[i]}'`);
    const t = m[0];
    i = TOK.lastIndex;
    if (/^\s/.test(t) || t.startsWith("//") || t.startsWith("/*")) continue;
    const k: Tok["k"] = t[0] === '"' ? "str" : t[0] === "'" ? "chr" : /^\d/.test(t) ? "num" : /^[A-Za-z_]/.test(t) ? "id" : "op";
    out.push({ t, k, pos: m.index });
  }
  return out;
}

// ------------------------------------------------------------------ AST

export type Expr =
  | { e: "num"; v: number } | { e: "str"; v: string } | { e: "id"; n: string }
  | { e: "call"; f: string; a: Expr[] } | { e: "un"; op: string; x: Expr } | { e: "post"; op: string; x: Expr }
  | { e: "bin"; op: string; l: Expr; r: Expr } | { e: "tern"; c: Expr; a: Expr; b: Expr }
  | { e: "idx"; x: Expr; i: Expr } | { e: "mem"; x: Expr; m: string } | { e: "asg"; op: string; l: Expr; r: Expr }
  | { e: "sizeof"; n: string } | { e: "init"; items: Expr[] };

export type Stmt =
  | { s: "block"; b: Stmt[] } | { s: "if"; c: Expr; t: Stmt; f?: Stmt } | { s: "for"; i?: Stmt; c?: Expr; st?: Expr; b: Stmt }
  | { s: "while"; c: Expr; b: Stmt } | { s: "ret"; x?: Expr } | { s: "expr"; x: Expr } | { s: "decl"; vars: { n: string; arr?: Expr; init?: Expr; char: boolean }[] }
  | { s: "break" } | { s: "continue" } | { s: "nop" }
  | { s: "switch"; x: Expr; cases: { v?: Expr; b: Stmt[] }[] };

const TYPE_WORDS = new Set(["int", "char", "unsigned", "signed", "long", "short", "size_t", "ssize_t", "u8", "u16", "u32", "u64", "s8", "s16", "s32", "s64", "bool", "const", "static", "volatile", "struct", "loff_t", "void", "enum", "uint8_t", "uint16_t", "uint32_t", "int32_t", "__user", "__iomem", "unsigned"]);

export class Parser {
  i = 0;
  constructor(public toks: Tok[]) {}
  peek(o = 0) { return this.toks[this.i + o]; }
  is(t: string, o = 0) { return this.toks[this.i + o]?.t === t; }
  next() { const t = this.toks[this.i++]; if (!t) throw new Error("unexpected end"); return t; }
  eat(t: string) { const x = this.next(); if (x.t !== t) throw new Error(`expected '${t}' but found '${x.t}'`); return x; }

  isTypeStart() {
    const t = this.peek();
    if (!t || t.k !== "id" || !TYPE_WORDS.has(t.t)) return false;
    return true;
  }

  block(): Stmt[] {
    this.eat("{");
    const out: Stmt[] = [];
    while (!this.is("}")) out.push(this.stmt());
    this.eat("}");
    return out;
  }

  stmt(): Stmt {
    const t = this.peek();
    if (!t) throw new Error("unexpected end");
    if (t.t === "{") return { s: "block", b: this.block() };
    if (t.t === ";") { this.next(); return { s: "nop" }; }
    if (t.t === "if") {
      this.next(); this.eat("("); const c = this.expr(); this.eat(")");
      const th = this.stmt();
      let f: Stmt | undefined;
      if (this.is("else")) { this.next(); f = this.stmt(); }
      return { s: "if", c, t: th, f };
    }
    if (t.t === "for") {
      this.next(); this.eat("(");
      const i = this.is(";") ? undefined : this.isTypeStart() ? this.decl() : { s: "expr" as const, x: this.expr() };
      if (!i || i.s !== "decl") this.eat(";");
      const c = this.is(";") ? undefined : this.expr(); this.eat(";");
      const st = this.is(")") ? undefined : this.expr(); this.eat(")");
      return { s: "for", i, c, st, b: this.stmt() };
    }
    if (t.t === "while") { this.next(); this.eat("("); const c = this.expr(); this.eat(")"); return { s: "while", c, b: this.stmt() }; }
    if (t.t === "switch") {
      this.next(); this.eat("("); const x = this.expr(); this.eat(")"); this.eat("{");
      const cases: { v?: Expr; b: Stmt[] }[] = [];
      while (!this.is("}")) {
        if (this.is("case")) { this.next(); const v = this.ternary(); this.eat(":"); cases.push({ v, b: [] }); continue; }
        if (this.is("default")) { this.next(); this.eat(":"); cases.push({ b: [] }); continue; }
        if (!cases.length) throw new Error("code before the first case");
        cases[cases.length - 1].b.push(this.stmt());
      }
      this.eat("}");
      return { s: "switch", x, cases };
    }
    if (t.t === "return") { this.next(); const x = this.is(";") ? undefined : this.expr(); this.eat(";"); return { s: "ret", x }; }
    if (t.t === "break") { this.next(); this.eat(";"); return { s: "break" }; }
    if (t.t === "continue") { this.next(); this.eat(";"); return { s: "continue" }; }
    if (this.isTypeStart()) return this.decl();
    const x = this.expr(); this.eat(";");
    return { s: "expr", x };
  }

  /** int a = 1, b; char buf[16]; struct gpio_desc *led; */
  decl(): Stmt {
    let char = false;
    while (this.isTypeStart()) { const w = this.next().t; if (w === "char") char = true; if (w === "struct" || w === "enum") this.next(); }
    const vars: { n: string; arr?: Expr; init?: Expr; char: boolean }[] = [];
    for (;;) {
      let ptr = false;
      while (this.is("*")) { this.next(); ptr = true; }
      const n = this.next().t;
      let arr: Expr | undefined;
      if (this.is("[")) { this.next(); arr = this.is("]") ? { e: "num", v: 0 } : this.expr(); this.eat("]"); }
      let init: Expr | undefined;
      if (this.is("=")) { this.next(); init = this.is("{") ? this.initList() : this.ternary(); }
      vars.push({ n, arr, init, char: char && !ptr });
      if (this.is(",")) { this.next(); continue; }
      break;
    }
    this.eat(";");
    return { s: "decl", vars };
  }

  initList(): Expr {
    this.eat("{");
    const items: Expr[] = [];
    while (!this.is("}")) { items.push(this.ternary()); if (this.is(",")) this.next(); }
    this.eat("}");
    return { e: "init", items };
  }

  expr(): Expr {
    let x = this.assign();
    while (this.is(",")) { this.next(); x = this.assign(); }
    return x;
  }

  assign(): Expr {
    const l = this.ternary();
    const t = this.peek()?.t;
    if (t && ["=", "+=", "-=", "*=", "/=", "|=", "&="].includes(t)) { this.next(); return { e: "asg", op: t, l, r: this.assign() }; }
    return l;
  }

  ternary(): Expr {
    const c = this.bin(0);
    if (this.is("?")) { this.next(); const a = this.assign(); this.eat(":"); const b = this.ternary(); return { e: "tern", c, a, b }; }
    return c;
  }

  static LEVELS = [["||"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", ">", "<=", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"]];

  bin(level: number): Expr {
    if (level >= Parser.LEVELS.length) return this.unary();
    let l = this.bin(level + 1);
    while (this.peek() && Parser.LEVELS[level].includes(this.peek().t)) { const op = this.next().t; l = { e: "bin", op, l, r: this.bin(level + 1) }; }
    return l;
  }

  unary(): Expr {
    const t = this.peek();
    if (!t) throw new Error("unexpected end");
    if (["!", "-", "&", "*", "~", "+"].includes(t.t)) { this.next(); return { e: "un", op: t.t, x: this.unary() }; }
    if (t.t === "++" || t.t === "--") { this.next(); const x = this.unary(); return { e: "asg", op: t.t === "++" ? "+=" : "-=", l: x, r: { e: "num", v: 1 } }; }
    if (t.t === "sizeof") {
      this.next();
      const paren = this.is("(");
      if (paren) this.next();
      const parts: string[] = [];
      while (paren ? !this.is(")") : this.peek()?.k === "id") parts.push(this.next().t);
      if (paren) this.eat(")");
      return { e: "sizeof", n: parts.join(" ") };
    }
    // a cast such as (int) or (char *)
    if (t.t === "(" && this.toks[this.i + 1]?.k === "id" && TYPE_WORDS.has(this.toks[this.i + 1].t)) {
      let k = this.i + 1;
      while (this.toks[k] && this.toks[k].t !== ")") k++;
      this.i = k + 1;
      return this.unary();
    }
    return this.postfix();
  }

  postfix(): Expr {
    let x = this.primary();
    for (;;) {
      if (this.is("(") && x.e === "id") {
        this.next();
        const a: Expr[] = [];
        while (!this.is(")")) { a.push(this.assign()); if (this.is(",")) this.next(); }
        this.eat(")");
        x = { e: "call", f: x.n, a };
      } else if (this.is("[")) { this.next(); const i = this.expr(); this.eat("]"); x = { e: "idx", x, i }; }
      else if (this.is("->") || this.is(".")) { this.next(); x = { e: "mem", x, m: this.next().t }; }
      else if (this.is("++") || this.is("--")) { const op = this.next().t; x = { e: "post", op, x }; }
      else return x;
    }
  }

  primary(): Expr {
    const t = this.next();
    if (t.k === "num") return { e: "num", v: parseInt(t.t.replace(/[uUlL]+$/, ""), /^0x/i.test(t.t) ? 16 : 10) };
    if (t.k === "chr") return { e: "num", v: unesc(t.t.slice(1, -1)).charCodeAt(0) };
    if (t.k === "str") {
      let s = unesc(t.t.slice(1, -1));
      while (this.peek()?.k === "str") s += unesc(this.next().t.slice(1, -1));
      return { e: "str", v: s };
    }
    if (t.k === "id") {
      // KERN_INFO "text" and KBUILD_MODNAME ": " fmt are string pastes
      if (/^KERN_[A-Z]+$/.test(t.t) && this.peek()?.k === "str") return this.primary();
      return { e: "id", n: t.t };
    }
    if (t.t === "(") { const x = this.expr(); this.eat(")"); return x; }
    if (t.t === ".") { this.next(); this.eat("="); return this.ternary(); } // designated initialiser in a list
    throw new Error(`unexpected '${t.t}'`);
  }
}

// ------------------------------------------------------------------ module source

export interface FnDef { name: string; params: string[]; body: Stmt[] | null; ret: string }
export interface ModSource {
  fns: Map<string, FnDef>;
  globals: Map<string, { init?: Expr; char: boolean; arr?: Expr }>;
  /** Structs with designated initialisers: name -> field -> raw text */
  structs: Map<string, { type: string; fields: Map<string, string> }>;
  /** of_device_id tables: name -> compatible strings */
  ofTables: Map<string, string[]>;
  macros: Map<string, string>;
  calls: string[];
  /** DEVICE_ATTR_RW(x) and friends: sysfs attribute -> its show/store functions and mode. */
  attrs: Map<string, { show?: string; store?: string; mode: number }>;
  /** ATTRIBUTE_GROUPS(x): x_groups -> the attribute names in x_attrs[]. */
  groups: Map<string, string[]>;
}

function matchBrace(src: string, open: number, o = "{", c = "}") {
  let depth = 0;
  for (let k = open; k < src.length; k++) {
    const ch = src[k];
    if (ch === '"' || ch === "'") { k++; while (k < src.length && src[k] !== ch) { if (src[k] === "\\") k++; k++; } continue; }
    if (ch === o) depth++;
    else if (ch === c) { depth--; if (!depth) return k; }
  }
  return -1;
}

export function stripComments(src: string) {
  return src.replace(/"(?:[^"\\\n]|\\.)*"|'(?:[^'\\\n]|\\.)*'|\/\/[^\n]*|\/\*[\s\S]*?\*\//g, (m) => (m.startsWith("/") ? m.replace(/[^\n]/g, " ") : m));
}

/** Read a module's top level: functions, globals, struct initialisers, of_device_id tables. */
export function readModule(raw: string): ModSource {
  const src = stripComments(raw);
  const macros = new Map<string, string>();
  for (const m of src.matchAll(/^[ \t]*#\s*define\s+(\w+)(\([^)]*\))?[ \t]*(.*)$/gm)) if (!m[2]) macros.set(m[1], m[3].trim());
  const body = src.replace(/^[ \t]*#.*$/gm, (l) => l.replace(/[^\n]/g, " "));
  const fns = new Map<string, FnDef>();
  const covered: [number, number][] = [];
  const FN = /(?:^|\n)[ \t]*((?:static\s+|inline\s+|const\s+)*)(int|void|ssize_t|long|bool|char\s*\*|unsigned\s+int|irqreturn_t)\s+(?:__init\s+|__exit\s+)?\*?\s*(\w+)\s*\(([^)]*)\)\s*\{/g;
  for (const m of body.matchAll(FN)) {
    const open = m.index! + m[0].length - 1;
    const close = matchBrace(body, open);
    if (close < 0) continue;
    covered.push([m.index!, close]);
    const params = m[4].split(",").map((p) => /(\w+)\s*(\[\s*\])?\s*$/.exec(p.trim())?.[1] ?? "").filter((p) => p && p !== "void");
    let parsed: Stmt[] | null = null;
    try { const p = new Parser(tokenize(expandMacros(body.slice(open, close + 1), macros))); parsed = p.block(); } catch { parsed = null; }
    fns.set(m[3], { name: m[3], params, body: parsed, ret: m[2] });
  }
  const outside = body.split("").map((ch, k) => (covered.some(([a, b]) => k >= a && k <= b) ? (ch === "\n" ? "\n" : " ") : ch)).join("");
  const structs = new Map<string, { type: string; fields: Map<string, string> }>();
  const ofTables = new Map<string, string[]>();
  for (const m of outside.matchAll(/struct\s+(\w+)\s+(\w+)(\s*\[\s*\])?\s*=\s*\{/g)) {
    const open = m.index! + m[0].length - 1;
    const close = matchBrace(outside, open);
    const text = outside.slice(open + 1, close);
    if (m[3]) { ofTables.set(m[2], [...text.matchAll(/\.compatible\s*=\s*"([^"]*)"/g)].map((x) => x[1])); continue; }
    const fields = new Map<string, string>();
    for (const f of text.matchAll(/\.(\w+)\s*=\s*(\{[^}]*\}|[^,]+)/g)) {
      if (f[2].startsWith("{")) for (const g of f[2].matchAll(/\.(\w+)\s*=\s*([^,}]+)/g)) fields.set(`${f[1]}.${g[1]}`, g[2].trim());
      else fields.set(f[1], f[2].trim());
    }
    structs.set(m[2], { type: m[1], fields });
  }
  const globals = new Map<string, { init?: Expr; char: boolean; arr?: Expr }>();
  const noStructs = outside.replace(/struct\s+\w+\s+\w+(\s*\[\s*\])?\s*=\s*\{[\s\S]*?\};/g, "");
  for (const m of noStructs.matchAll(/(?:^|\n)[ \t]*((?:static\s+|const\s+|volatile\s+)*(?:unsigned\s+)?(?:int|char|long|bool|u8|u16|u32|unsigned|size_t|struct\s+\w+)\s*\**\s*\w+[^;(]*;)/g)) {
    try {
      const st = new Parser(tokenize(expandMacros(m[1], macros))).decl();
      if (st.s === "decl") for (const v of st.vars) globals.set(v.n, { init: v.init, char: v.char, arr: v.arr });
    } catch { /* not a plain variable */ }
  }
  const calls = [...body.matchAll(/\b([A-Za-z_]\w*)\s*\(/g)].map((m) => m[1]);
  const attrs = new Map<string, { show?: string; store?: string; mode: number }>();
  for (const m of outside.matchAll(/\bDEVICE_ATTR_(RW|RO|WO)\s*\(\s*(\w+)\s*\)/g)) {
    const [, kind, n] = m;
    attrs.set(n, { show: kind !== "WO" ? `${n}_show` : undefined, store: kind !== "RO" ? `${n}_store` : undefined, mode: kind === "RW" ? 0o644 : kind === "RO" ? 0o444 : 0o200 });
  }
  for (const m of outside.matchAll(/\bDEVICE_ATTR\s*\(\s*(\w+)\s*,\s*([^,]+),\s*(\w+)\s*,\s*(\w+)\s*\)/g)) {
    const mode = /^0[0-7]+$/.test(m[2].trim()) ? parseInt(m[2].trim(), 8) : 0o644;
    attrs.set(m[1], { show: m[3] === "NULL" ? undefined : m[3], store: m[4] === "NULL" ? undefined : m[4], mode });
  }
  const lists = new Map<string, string[]>();
  for (const m of outside.matchAll(/struct\s+attribute\s*\*\s*(\w+)\s*\[\s*\]\s*=\s*\{([^}]*)\}/g)) lists.set(m[1], [...m[2].matchAll(/&\s*dev_attr_(\w+)\.attr/g)].map((x) => x[1]));
  const groups = new Map<string, string[]>();
  for (const m of outside.matchAll(/\bATTRIBUTE_GROUPS\s*\(\s*(\w+)\s*\)/g)) groups.set(`${m[1]}_groups`, lists.get(`${m[1]}_attrs`) ?? []);
  return { fns, globals, structs, ofTables, macros, calls, attrs, groups };
}

export function expandMacros(text: string, macros: Map<string, string>) {
  let out = text;
  for (let k = 0; k < 4; k++) {
    const next = out.replace(/\b[A-Za-z_]\w*\b/g, (w) => (macros.has(w) && !/^pr_fmt$/.test(w) ? macros.get(w)! : w));
    if (next === out) break;
    out = next;
  }
  return out;
}

// ------------------------------------------------------------------ printf-style formatting

export function cformat(fmt: string, args: Val[]): string {
  let k = 0;
  return fmt.replace(/%([-0 +#]*)(\d*)(?:\.(\d+))?(hh|h|ll|l|z|j|t)?([diuxXcspo%])/g, (_m, flags: string, width: string, prec: string | undefined, _len, conv: string) => {
    if (conv === "%") return "%";
    const a = args[k++];
    let s: string;
    const n = typeof a === "number" ? a : typeof a === "string" ? Number(a) || 0 : 0;
    switch (conv) {
      case "d": case "i": s = String(Math.trunc(n)); break;
      case "u": s = String(n >>> 0); break;
      case "x": s = (n >>> 0).toString(16); break;
      case "X": s = (n >>> 0).toString(16).toUpperCase(); break;
      case "o": s = (n >>> 0).toString(8); break;
      case "c": s = typeof a === "string" ? a[0] ?? "" : String.fromCharCode(n); break;
      case "s": s = a === null || a === undefined ? "(null)" : typeof a === "string" ? a : String(a); if (prec) s = s.slice(0, Number(prec)); break;
      case "p": s = "00000000a1b2c3d4"; break;
      default: s = String(a);
    }
    const w = Number(width || 0);
    if (s.length < w) s = flags.includes("-") ? s.padEnd(w) : flags.includes("0") && conv !== "s" ? s.padStart(w, "0") : s.padStart(w);
    return s;
  });
}

// ------------------------------------------------------------------ running

export class Return { constructor(public v: Val) {} }
class Break {}
class Continue {}

export interface Host {
  /** A kernel API call, or undefined if the name is not one we know. */
  call(name: string, args: Val[], raw: Expr[], rt: Runtime): Val | undefined;
  /** A name that isn't a variable: KBUILD_MODNAME, THIS_MODULE, jiffies, -EINVAL... */
  name(n: string): Val | undefined;
}

export class Runtime {
  scopes: Map<string, Var>[] = [];
  steps = 0;
  constructor(public src: ModSource, public globals: Map<string, Var>, public host: Host) {}

  lookup(n: string): Var | undefined {
    for (let k = this.scopes.length - 1; k >= 0; k--) { const v = this.scopes[k].get(n); if (v) return v; }
    return this.globals.get(n);
  }

  callFn(name: string, args: Val[]): Val {
    const f = this.src.fns.get(name);
    if (!f || !f.body) return 0;
    const scope = new Map<string, Var>();
    f.params.forEach((p, k) => scope.set(p, { v: args[k] ?? 0 }));
    this.scopes.push(scope);
    try { this.block(f.body); return 0; } catch (e) { if (e instanceof Return) return e.v; throw e; } finally { this.scopes.pop(); }
  }

  block(b: Stmt[]) { this.scopes.push(new Map()); try { for (const s of b) this.exec(s); } finally { this.scopes.pop(); } }

  exec(s: Stmt): void {
    if (++this.steps > 20000) throw new Error("the code ran too long (an endless loop?)");
    switch (s.s) {
      case "block": this.block(s.b); return;
      case "nop": return;
      case "expr": this.eval(s.x); return;
      case "ret": throw new Return(s.x ? this.eval(s.x) : 0);
      case "break": throw new Break();
      case "continue": throw new Continue();
      case "if": if (truthy(this.eval(s.c))) this.exec(s.t); else if (s.f) this.exec(s.f); return;
      case "decl": {
        const top = this.scopes[this.scopes.length - 1];
        for (const v of s.vars) {
          const arr = v.arr ? Number(this.eval(v.arr)) || 0 : undefined;
          const init = v.init ? (v.init.e === "init" ? 0 : this.eval(v.init)) : arr !== undefined && v.char ? "" : 0;
          top.set(v.n, { v: init, arr, char: v.char });
        }
        return;
      }
      case "switch": {
        const v = num(this.eval(s.x));
        let at = s.cases.findIndex((c) => c.v && num(this.eval(c.v)) === v);
        if (at < 0) at = s.cases.findIndex((c) => !c.v);
        if (at < 0) return;
        this.scopes.push(new Map());
        try { for (const c of s.cases.slice(at)) for (const st of c.b) this.exec(st); } // falls through, like C
        catch (e) { if (!(e instanceof Break)) throw e; }
        finally { this.scopes.pop(); }
        return;
      }
      case "while": {
        let n = 0;
        while (truthy(this.eval(s.c))) {
          if (++n > 1000) throw new Error("a while loop never ended");
          try { this.exec(s.b); } catch (e) { if (e instanceof Break) break; if (e instanceof Continue) continue; throw e; }
        }
        return;
      }
      case "for": {
        this.scopes.push(new Map());
        try {
          if (s.i) this.exec(s.i);
          let n = 0;
          while (!s.c || truthy(this.eval(s.c))) {
            if (++n > 1000) throw new Error("a for loop never ended");
            try { this.exec(s.b); } catch (e) { if (e instanceof Break) break; if (!(e instanceof Continue)) throw e; }
            if (s.st) this.eval(s.st);
          }
        } finally { this.scopes.pop(); }
        return;
      }
    }
  }

  lvalue(x: Expr): { get(): Val; set(v: Val): void } {
    if (x.e === "id") {
      const v = this.lookup(x.n);
      if (!v) { const g: Var = { v: 0 }; this.globals.set(x.n, g); return { get: () => g.v, set: (n) => { g.v = n; } }; }
      return { get: () => v.v, set: (n) => { v.v = n; } };
    }
    if (x.e === "un" && x.op === "*") {
      const p = this.eval(x.x);
      if (p && typeof p === "object" && "ref" in p) { const v = this.lookup(p.ref) ?? this.globals.get(p.ref); if (v) return { get: () => v.v, set: (n) => { v.v = n; } }; }
      return { get: () => 0, set: () => {} };
    }
    if (x.e === "idx") {
      const base = this.lvalue(x.x);
      const i = Number(this.eval(x.i)) || 0;
      return {
        get: () => { const s = base.get(); return typeof s === "string" ? s.charCodeAt(i) || 0 : 0; },
        set: (n) => {
          const s = base.get();
          if (typeof s !== "string") return;
          const ch = typeof n === "number" ? String.fromCharCode(n) : String(n);
          base.set(ch === "\u0000" ? s.slice(0, i) : s.slice(0, i).padEnd(i, " ") + ch + s.slice(i + 1));
        },
      };
    }
    return { get: () => this.eval(x), set: () => {} };
  }

  eval(x: Expr): Val {
    switch (x.e) {
      case "num": return x.v;
      case "str": return x.v;
      case "init": return 0;
      case "id": {
        const v = this.lookup(x.n);
        if (v) return v.v;
        const h = this.host.name(x.n);
        if (h !== undefined) return h;
        if (this.src.macros.has(x.n)) { try { return this.eval(new Parser(tokenize(this.src.macros.get(x.n)!)).expr()); } catch { return 0; } }
        return 0;
      }
      case "sizeof": {
        const v = this.lookup(x.n);
        if (v?.arr !== undefined) return v.arr;
        return /char|u8|bool/.test(x.n) ? 1 : /long|u64|\*/.test(x.n) ? 8 : 4;
      }
      case "tern": return truthy(this.eval(x.c)) ? this.eval(x.a) : this.eval(x.b);
      case "un": {
        if (x.op === "&") {
          if (x.x.e === "id") return this.lookup(x.x.n) || this.src.structs.has(x.x.n) ? { ref: x.x.n } : this.eval(x.x);
          return this.eval(x.x);
        }
        if (x.op === "*") return this.lvalue(x).get();
        const v = this.eval(x.x);
        if (x.op === "!") return truthy(v) ? 0 : 1;
        if (x.op === "-") return -num(v);
        if (x.op === "~") return ~num(v);
        return num(v);
      }
      case "post": { const lv = this.lvalue(x.x); const old = lv.get(); lv.set(num(old) + (x.op === "++" ? 1 : -1)); return old; }
      case "asg": {
        const lv = this.lvalue(x.l);
        const r = this.eval(x.r);
        const old = lv.get();
        const v = x.op === "=" ? r : x.op === "+=" ? num(old) + num(r) : x.op === "-=" ? num(old) - num(r) : x.op === "*=" ? num(old) * num(r) : x.op === "/=" ? Math.trunc(num(old) / (num(r) || 1)) : x.op === "|=" ? num(old) | num(r) : num(old) & num(r);
        lv.set(v);
        return v;
      }
      case "bin": {
        if (x.op === "&&") return truthy(this.eval(x.l)) && truthy(this.eval(x.r)) ? 1 : 0;
        if (x.op === "||") return truthy(this.eval(x.l)) || truthy(this.eval(x.r)) ? 1 : 0;
        const a = this.eval(x.l), b = this.eval(x.r);
        if (x.op === "==" || x.op === "!=") {
          const eq = typeof a === "object" || typeof b === "object" ? a === b : num(a) === num(b);
          return (x.op === "==") === eq ? 1 : 0;
        }
        const l = num(a), r = num(b);
        switch (x.op) {
          case "+": return l + r; case "-": return l - r; case "*": return l * r; case "/": return Math.trunc(l / (r || 1)); case "%": return l % (r || 1);
          case "<": return l < r ? 1 : 0; case ">": return l > r ? 1 : 0; case "<=": return l <= r ? 1 : 0; case ">=": return l >= r ? 1 : 0;
          case "&": return l & r; case "|": return l | r; case "^": return l ^ r; case "<<": return l << r; case ">>": return l >> r;
        }
        return 0;
      }
      case "idx": return this.lvalue(x).get();
      case "mem": {
        const o = this.eval(x.x);
        if (o && typeof o === "object" && "obj" in o) return (o[x.m] as Val) ?? o;
        return o;
      }
      case "call": {
        const args = x.a.map((a) => this.eval(a));
        const h = this.host.call(x.f, args, x.a, this);
        if (h !== undefined) return h;
        if (this.src.fns.has(x.f)) return this.callFn(x.f, args);
        return 0;
      }
    }
  }
}

export function num(v: Val): number {
  if (typeof v === "number") return v;
  if (typeof v === "string") return v.charCodeAt(0) || 0;
  if (v && typeof v === "object" && "err" in v) return Number((v as Obj).err);
  return v ? 1 : 0;
}
export function truthy(v: Val) { return typeof v === "object" ? v !== null : typeof v === "string" ? true : v !== 0; }

/** An ioctl command number, the way <linux/ioctl.h> builds it: direction, size, type ('magic') and number. */
export function ioc(dir: 0 | 1 | 2 | 3, type: number, nr: number, size: number) {
  return ((dir << 30) | ((size & 0x3fff) << 16) | ((type & 0xff) << 8) | (nr & 0xff)) >>> 0;
}
/** sizeof() for the type names an ioctl definition uses. */
export function sizeOfType(t: string) {
  const w = t.replace(/\b(const|unsigned|signed|volatile)\b/g, "").trim();
  if (/\*/.test(w)) return 8;
  return /^(char|u8|s8|bool|__u8|uint8_t|int8_t)$/.test(w) ? 1 : /^(short|u16|s16|__u16|uint16_t|int16_t)$/.test(w) ? 2 : /^(long|u64|s64|__u64|uint64_t|int64_t|size_t|long long)$/.test(w) ? 8 : 4;
}
