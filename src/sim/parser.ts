// A small C subset parser: enough for register-level firmware and simple HAL code.
// Supports functions, globals, locals, if/else, while, do/while, for, break,
// continue, return, #define object macros, register access (GPIOB->ODR,
// GPIOD->AFR[1]), struct members (init.Pin), arrays and string literals.

export class CompileError extends Error {
  constructor(public line: number, message: string) {
    super(`Line ${line}: ${message}`);
  }
}

type TokKind = "num" | "str" | "char" | "id" | "op" | "eof";
export interface Token {
  kind: TokKind;
  value: string;
  num?: number;
  line: number;
}

const OPS = [
  "<<=", ">>=", "->", "++", "--", "<<", ">>", "<=", ">=", "==", "!=", "&&", "||",
  "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=",
  "+", "-", "*", "/", "%", "&", "|", "^", "~", "!", "=", "<", ">", "?", ":",
  ";", ",", ".", "(", ")", "[", "]", "{", "}",
];

const ESCAPES: Record<string, string> = { n: "\n", r: "\r", t: "\t", "0": "\0", "\\": "\\", "'": "'", '"': '"' };

export function tokenize(src: string): Token[] {
  const out: Token[] = [];
  const defines = new Map<string, Token[]>();
  let i = 0;
  let line = 1;
  let lineStart = true;
  const push = (t: Token) => {
    if (t.kind === "id" && defines.has(t.value)) {
      for (const d of defines.get(t.value)!) out.push({ ...d, line: t.line });
    } else out.push(t);
  };
  while (i < src.length) {
    const c = src[i];
    if (c === "\n") { line++; i++; lineStart = true; continue; }
    if (c === " " || c === "\t" || c === "\r") { i++; continue; }
    if (c === "/" && src[i + 1] === "/") { while (i < src.length && src[i] !== "\n") i++; continue; }
    if (c === "/" && src[i + 1] === "*") {
      i += 2;
      while (i < src.length && !(src[i] === "*" && src[i + 1] === "/")) { if (src[i] === "\n") line++; i++; }
      i += 2;
      continue;
    }
    if (c === "#" && lineStart) {
      let end = i;
      while (end < src.length && src[end] !== "\n") end++;
      const directive = src.slice(i + 1, end).trim();
      const m = /^define\s+([A-Za-z_]\w*)(?!\()\s*(.*)$/.exec(directive);
      if (m) {
        const body = tokenize(m[2]).filter((t) => t.kind !== "eof");
        defines.set(m[1], body);
      } else if (!/^(include|pragma|ifndef|ifdef|endif|if|else|undef)\b/.test(directive)) {
        throw new CompileError(line, `Unsupported preprocessor directive: #${directive}`);
      }
      i = end;
      continue;
    }
    lineStart = false;
    if (/[0-9]/.test(c)) {
      const m = /^(0[xX][0-9a-fA-F]+|0[bB][01]+|[0-9]+)[uUlL]*/.exec(src.slice(i))!;
      const text = m[1];
      const num = text.startsWith("0b") || text.startsWith("0B") ? parseInt(text.slice(2), 2) : Number(text);
      push({ kind: "num", value: m[0], num, line });
      i += m[0].length;
      continue;
    }
    if (/[A-Za-z_]/.test(c)) {
      const m = /^[A-Za-z_]\w*/.exec(src.slice(i))!;
      push({ kind: "id", value: m[0], line });
      i += m[0].length;
      continue;
    }
    if (c === "'" || c === '"') {
      let j = i + 1;
      let s = "";
      while (j < src.length && src[j] !== c) {
        if (src[j] === "\n") throw new CompileError(line, "Unterminated literal");
        if (src[j] === "\\") { s += ESCAPES[src[j + 1]] ?? src[j + 1]; j += 2; }
        else { s += src[j]; j++; }
      }
      if (c === "'") {
        if (s.length !== 1) throw new CompileError(line, `A character literal holds one character: '${s}'`);
        push({ kind: "num", value: `'${s}'`, num: s.charCodeAt(0), line });
      } else {
        const prev = out[out.length - 1];
        if (prev && prev.kind === "str") prev.value += s; // "a" "b" concatenation
        else push({ kind: "str", value: s, line });
      }
      i = j + 1;
      continue;
    }
    const op = OPS.find((o) => src.startsWith(o, i));
    if (!op) throw new CompileError(line, `Unexpected character '${c}'`);
    push({ kind: "op", value: op, line });
    i += op.length;
  }
  out.push({ kind: "eof", value: "", line });
  return out;
}

// ---------- AST ----------

export type Expr =
  | { k: "num"; v: number; line: number }
  | { k: "str"; v: string; line: number }
  | { k: "id"; name: string; line: number }
  | { k: "reg"; periph: string; reg: string; index?: Expr; line: number; width?: 8 | 16 }
  | { k: "member"; obj: Expr; name: string; line: number }
  | { k: "index"; obj: Expr; index: Expr; line: number }
  | { k: "call"; name: string; args: Expr[]; line: number }
  | { k: "unary"; op: string; e: Expr; line: number }
  | { k: "addr"; e: Expr; line: number }
  /** A load or store through a pointer: *(volatile uint32_t *)0x40020414 or *p. */
  | { k: "deref"; addr: Expr; width: 8 | 16 | 32; line: number }
  | { k: "incdec"; op: "++" | "--"; prefix: boolean; e: Expr; line: number }
  | { k: "bin"; op: string; a: Expr; b: Expr; line: number }
  | { k: "assign"; op: string; target: Expr; value: Expr; line: number }
  | { k: "cond"; c: Expr; a: Expr; b: Expr; line: number }
  | { k: "init"; items: Expr[]; line: number };

export type Stmt =
  | { k: "expr"; e: Expr; line: number }
  | { k: "decl"; name: string; init?: Expr; isArray: boolean; size?: Expr; line: number; type?: CType }
  | { k: "block"; body: Stmt[]; line: number }
  | { k: "if"; c: Expr; then: Stmt; else?: Stmt; line: number }
  | { k: "while"; c: Expr; body: Stmt; line: number }
  | { k: "do"; c: Expr; body: Stmt; line: number }
  | { k: "for"; init?: Stmt; c?: Expr; step?: Expr; body: Stmt; line: number }
  | { k: "return"; e?: Expr; line: number }
  | { k: "break"; line: number }
  | { k: "continue"; line: number }
  | { k: "empty"; line: number };

/** What the flash compiler needs to know about a C type: element size and whether it is a pointer. */
export interface CType {
  width: 1 | 2 | 4;
  ptr: boolean;
}

export interface FuncDef {
  name: string;
  params: string[];
  paramTypes?: CType[];
  body: Stmt;
  line: number;
}

export interface Program {
  funcs: Map<string, FuncDef>;
  globals: Stmt[];
}

const TYPE_WORDS = new Set([
  "void", "int", "char", "short", "long", "unsigned", "signed", "float", "double", "bool", "_Bool",
  "uint8_t", "uint16_t", "uint32_t", "uint64_t", "int8_t", "int16_t", "int32_t", "int64_t", "size_t",
  "volatile", "const", "static", "extern", "register", "inline", "struct",
  "GPIO_InitTypeDef", "UART_HandleTypeDef", "GPIO_TypeDef", "USART_TypeDef", "HAL_StatusTypeDef", "GPIO_PinState",
  "TIM_HandleTypeDef", "TIM_OC_InitTypeDef", "TIM_TypeDef", "ADC_HandleTypeDef", "ADC_ChannelConfTypeDef", "ADC_TypeDef",
  "I2C_HandleTypeDef", "I2C_TypeDef", "SPI_HandleTypeDef", "SPI_TypeDef",
  // FreeRTOS
  "TaskHandle_t", "QueueHandle_t", "SemaphoreHandle_t", "BaseType_t", "UBaseType_t", "TickType_t", "TimerHandle_t",
]);

export class Parser {
  private p = 0;
  /** Element size of each pointer variable seen so far, so *p loads the right width. */
  private ptrWidth = new Map<string, 8 | 16 | 32>();
  constructor(private toks: Token[], private isPeripheral: (name: string) => boolean) {}

  private peek(o = 0) { return this.toks[this.p + o]; }
  private next() { return this.toks[this.p++]; }
  private is(v: string, o = 0) { const t = this.peek(o); return (t.kind === "op" || t.kind === "id") && t.value === v; }
  private eat(v: string) {
    const t = this.next();
    if (t.value !== v || (t.kind !== "op" && t.kind !== "id")) {
      throw new CompileError(t.line, `Expected '${v}' but found '${t.value || "end of file"}'`);
    }
    return t;
  }
  private isTypeStart(o = 0) {
    const t = this.peek(o);
    return t.kind === "id" && TYPE_WORDS.has(t.value);
  }
  /** The type most recently skipped (the simulator ignores types; the flash compiler uses them). */
  private lastType: CType = { width: 4, ptr: false };

  private skipType() {
    let width: 1 | 2 | 4 = 4;
    while (this.isTypeStart()) {
      const t = this.next();
      if (["char", "uint8_t", "int8_t", "bool", "_Bool"].includes(t.value)) width = 1;
      else if (["short", "uint16_t", "int16_t"].includes(t.value)) width = 2;
      if (t.value === "struct" && this.peek().kind === "id") this.next();
    }
    let ptr = false;
    while (this.is("*")) { this.next(); ptr = true; }
    while (this.is("const") || this.is("volatile")) this.next();
    this.lastType = { width, ptr };
  }

  parseProgram(): Program {
    const funcs = new Map<string, FuncDef>();
    const globals: Stmt[] = [];
    while (this.peek().kind !== "eof") {
      if (this.is(";")) { this.next(); continue; }
      if (!this.isTypeStart()) {
        const t = this.peek();
        throw new CompileError(t.line, `Expected a function or variable declaration, found '${t.value}'`);
      }
      this.skipType();
      const nameTok = this.next();
      if (nameTok.kind !== "id") throw new CompileError(nameTok.line, "Expected a name");
      if (this.is("(")) {
        this.next();
        const params: string[] = [];
        const paramTypes: CType[] = [];
        while (!this.is(")")) {
          if (this.is("void") && this.is(")", 1)) { this.next(); break; }
          this.skipType();
          const pt = { ...this.lastType };
          const pn = this.next();
          if (pn.kind !== "id") throw new CompileError(pn.line, "Expected a parameter name");
          params.push(pn.value);
          while (this.is("[")) { this.next(); this.eat("]"); pt.ptr = true; }
          paramTypes.push(pt);
          if (pt.ptr) this.ptrWidth.set(pn.value, (pt.width * 8) as 8 | 16 | 32);
          if (this.is(",")) this.next();
        }
        this.eat(")");
        if (this.is(";")) { this.next(); continue; } // prototype
        const body = this.block();
        funcs.set(nameTok.value, { name: nameTok.value, params, paramTypes, body, line: nameTok.line });
      } else {
        globals.push(...this.declRest(nameTok));
      }
    }
    return { funcs, globals };
  }

  private declRest(first: Token): Stmt[] {
    const out: Stmt[] = [];
    let nameTok = first;
    const base = this.lastType;
    let type = { ...base };
    for (;;) {
      let isArray = false;
      let size: Expr | undefined;
      while (this.is("[")) {
        this.next();
        if (!this.is("]")) size = this.expr();
        this.eat("]");
        isArray = true;
      }
      let init: Expr | undefined;
      if (this.is("=")) { this.next(); init = this.is("{") ? this.initList() : this.assign(); }
      out.push({ k: "decl", name: nameTok.value, init, isArray, size, line: nameTok.line, type });
      if (type.ptr) this.ptrWidth.set(nameTok.value, (type.width * 8) as 8 | 16 | 32);
      if (this.is(",")) {
        this.next();
        type = { width: base.width, ptr: false };
        while (this.is("*")) { this.next(); type.ptr = true; }
        nameTok = this.next();
        continue;
      }
      this.eat(";");
      return out;
    }
  }

  private initList(): Expr {
    const t = this.eat("{");
    const items: Expr[] = [];
    while (!this.is("}")) {
      items.push(this.is("{") ? this.initList() : this.assign());
      if (this.is(",")) this.next();
    }
    this.eat("}");
    return { k: "init", items, line: t.line };
  }

  private block(): Stmt {
    const t = this.eat("{");
    const body: Stmt[] = [];
    while (!this.is("}")) {
      if (this.peek().kind === "eof") throw new CompileError(t.line, "Missing '}' for this block");
      body.push(...this.stmt());
    }
    this.eat("}");
    return { k: "block", body, line: t.line };
  }

  private stmt(): Stmt[] {
    const t = this.peek();
    if (this.is("{")) return [this.block()];
    if (this.is(";")) { this.next(); return [{ k: "empty", line: t.line }]; }
    if (this.is("if")) {
      this.next(); this.eat("(");
      const c = this.expr(); this.eat(")");
      const then = this.single();
      let els: Stmt | undefined;
      if (this.is("else")) { this.next(); els = this.single(); }
      return [{ k: "if", c, then, else: els, line: t.line }];
    }
    if (this.is("while")) {
      this.next(); this.eat("(");
      const c = this.expr(); this.eat(")");
      return [{ k: "while", c, body: this.single(), line: t.line }];
    }
    if (this.is("do")) {
      this.next();
      const body = this.single();
      this.eat("while"); this.eat("(");
      const c = this.expr(); this.eat(")"); this.eat(";");
      return [{ k: "do", c, body, line: t.line }];
    }
    if (this.is("for")) {
      this.next(); this.eat("(");
      let init: Stmt | undefined;
      if (this.isTypeStart()) {
        this.skipType();
        const decls = this.declRest(this.next());
        init = decls.length === 1 ? decls[0] : { k: "block", body: decls, line: t.line };
      } else if (this.is(";")) this.next();
      else { init = { k: "expr", e: this.expr(), line: t.line }; this.eat(";"); }
      const c = this.is(";") ? undefined : this.expr();
      this.eat(";");
      const step = this.is(")") ? undefined : this.expr();
      this.eat(")");
      return [{ k: "for", init, c, step, body: this.single(), line: t.line }];
    }
    if (this.is("return")) {
      this.next();
      const e = this.is(";") ? undefined : this.expr();
      this.eat(";");
      return [{ k: "return", e, line: t.line }];
    }
    if (this.is("break")) { this.next(); this.eat(";"); return [{ k: "break", line: t.line }]; }
    if (this.is("continue")) { this.next(); this.eat(";"); return [{ k: "continue", line: t.line }]; }
    if (this.isTypeStart() && !(this.peek(1).kind === "op" && this.peek(1).value === "(")) {
      this.skipType();
      return this.declRest(this.next());
    }
    const e = this.expr();
    this.eat(";");
    return [{ k: "expr", e, line: t.line }];
  }

  private single(): Stmt {
    const s = this.stmt();
    return s.length === 1 ? s[0] : { k: "block", body: s, line: s[0]?.line ?? 0 };
  }

  // ---------- expressions ----------

  expr(): Expr {
    let e = this.assign();
    while (this.is(",")) { this.next(); e = this.assign(); }
    return e;
  }

  private assign(): Expr {
    const lhs = this.conditional();
    const t = this.peek();
    if (t.kind === "op" && ["=", "+=", "-=", "*=", "/=", "%=", "&=", "|=", "^=", "<<=", ">>="].includes(t.value)) {
      this.next();
      if (!["id", "reg", "member", "index", "deref"].includes(lhs.k)) throw new CompileError(t.line, "The left side of an assignment must be a variable or register");
      return { k: "assign", op: t.value, target: lhs, value: this.assign(), line: t.line };
    }
    return lhs;
  }

  private conditional(): Expr {
    const c = this.binary(0);
    if (this.is("?")) {
      const t = this.next();
      const a = this.assign();
      this.eat(":");
      const b = this.conditional();
      return { k: "cond", c, a, b, line: t.line };
    }
    return c;
  }

  private static PREC: string[][] = [
    ["||"], ["&&"], ["|"], ["^"], ["&"], ["==", "!="], ["<", "<=", ">", ">="], ["<<", ">>"], ["+", "-"], ["*", "/", "%"],
  ];

  private binary(level: number): Expr {
    if (level >= Parser.PREC.length) return this.unary();
    let a = this.binary(level + 1);
    for (;;) {
      const t = this.peek();
      if (t.kind === "op" && Parser.PREC[level].includes(t.value)) {
        this.next();
        a = { k: "bin", op: t.value, a, b: this.binary(level + 1), line: t.line };
      } else return a;
    }
  }

  private unary(): Expr {
    const t = this.peek();
    if (t.kind === "op") {
      if (["!", "~", "-", "+"].includes(t.value)) { this.next(); return { k: "unary", op: t.value, e: this.unary(), line: t.line }; }
      if (t.value === "++" || t.value === "--") { this.next(); return { k: "incdec", op: t.value, prefix: true, e: this.unary(), line: t.line }; }
      if (t.value === "&") { this.next(); return { k: "addr", e: this.unary(), line: t.line }; }
      if (t.value === "*") {
        // The one pointer form embedded code needs: a narrow access to a register,
        // *(volatile uint8_t *)&SPI1->DR, which sends one byte instead of two.
        if (this.peek(1).kind === "op" && this.peek(1).value === "(" && this.isTypeStart(2)) {
          this.next();
          this.next();
          let width: 8 | 16 | undefined;
          while (!(this.peek().kind === "op" && this.peek().value === ")") && this.peek().kind !== "eof") {
            const w = this.next().value;
            if (["uint8_t", "int8_t", "char"].includes(w)) width = 8;
            else if (["uint16_t", "int16_t", "short"].includes(w)) width = 16;
          }
          this.eat(")");
          if (this.is("&")) {
            // *(volatile uint8_t *)&SPI1->DR: a narrow access to a register, which sends one byte instead of two.
            this.next();
            const e = this.unary();
            if (e.k === "reg") return { ...e, width };
            return { k: "deref", addr: { k: "addr", e, line: t.line }, width: width ?? 32, line: t.line };
          }
          return { k: "deref", addr: this.unary(), width: width ?? 32, line: t.line };
        }
        this.next();
        const e = this.unary();
        const width = e.k === "id" ? this.ptrWidth.get(e.name) ?? 32 : 32;
        return { k: "deref", addr: e, width, line: t.line };
      }
      if (t.value === "(" && this.isTypeStart(1)) {
        // cast: (uint32_t)x or (uint8_t*)msg
        this.next();
        this.skipType();
        this.eat(")");
        return this.unary();
      }
    }
    if (t.kind === "id" && t.value === "sizeof") {
      // sizeof(type) becomes a number; sizeof(variable) is worked out when it runs.
      this.next();
      if (this.is("(") && this.isTypeStart(1)) {
        this.next();
        this.skipType();
        const size = this.lastType.ptr ? 4 : this.lastType.width;
        this.eat(")");
        return { k: "num", v: size, line: t.line };
      }
      const e = this.unary();
      return { k: "call", name: "__sizeof", args: [e], line: t.line };
    }
    return this.postfix();
  }

  private postfix(): Expr {
    let e = this.primary();
    for (;;) {
      const t = this.peek();
      if (this.is("->")) {
        this.next();
        const name = this.next();
        if (e.k === "id" && this.isPeripheral(e.name)) {
          let index: Expr | undefined;
          if (this.is("[")) { this.next(); index = this.expr(); this.eat("]"); }
          e = { k: "reg", periph: e.name, reg: name.value, index, line: t.line };
        } else {
          // pointer to a struct, such as huart->Instance
          e = { k: "member", obj: e, name: name.value, line: t.line };
        }
      } else if (this.is(".")) {
        this.next();
        e = { k: "member", obj: e, name: this.next().value, line: t.line };
      } else if (this.is("[")) {
        this.next();
        const index = this.expr();
        this.eat("]");
        e = { k: "index", obj: e, index, line: t.line };
      } else if (this.is("++") || this.is("--")) {
        this.next();
        e = { k: "incdec", op: t.value as "++" | "--", prefix: false, e, line: t.line };
      } else return e;
    }
  }

  private primary(): Expr {
    const t = this.next();
    if (t.kind === "num") return { k: "num", v: t.num!, line: t.line };
    if (t.kind === "str") return { k: "str", v: t.value, line: t.line };
    if (t.kind === "id") {
      if (this.is("(")) {
        this.next();
        const args: Expr[] = [];
        while (!this.is(")")) {
          args.push(this.assign());
          if (this.is(",")) this.next();
          else if (!this.is(")")) throw new CompileError(this.peek().line, `Expected ',' or ')' in call to ${t.value}`);
        }
        this.eat(")");
        return { k: "call", name: t.value, args, line: t.line };
      }
      return { k: "id", name: t.value, line: t.line };
    }
    if (t.kind === "op" && t.value === "(") {
      const e = this.expr();
      this.eat(")");
      return e;
    }
    throw new CompileError(t.line, `Unexpected '${t.value || "end of file"}'`);
  }
}

export function parseProgram(src: string, isPeripheral: (n: string) => boolean): Program {
  return new Parser(tokenize(src), isPeripheral).parseProgram();
}
