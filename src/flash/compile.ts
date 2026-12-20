// Compiles a lesson program (the same C subset the simulator runs) into a real
// STM32F767ZI flash image, entirely in the browser. The image starts with the
// vector table at 0x08000000, so it can be dragged onto the board's drive as-is.
//
// Model: every variable is a 32-bit word (arrays are arrays of words). Expressions
// are evaluated into r0 with the stack for temporaries; r7 is the frame pointer.

import { CompileError, parseProgram, type Expr, type FuncDef, type Program, type Stmt } from "@/sim/parser";
import { CMSIS_MACROS, IRQN, PERIPHERAL_BY_NAME } from "@/sim/registers";
import { HAL_CONSTANTS } from "@/sim/hal";
import { Asm, Label, type Cond } from "./thumb";
import { KNOB_SOURCE, MONITOR_SOURCE, MONITOR_VERSION, SHARED_MONITOR_SOURCE, clockSource, monitorMode } from "./monitor";

export const FLASH_BASE = 0x08000000;
// Variables live in SRAM1, not in DTCM (0x20000000). A lesson line such as
// RCC->AHB1ENR = (1 << 1) | (1 << 2); clears DTCMRAMEN (bit 20), and with the DTCM clock
// off the chip silently ignores writes there: counters stop and the live view goes quiet.
const RAM_BASE = 0x20020000;
const STACK_TOP = 0x20080000;
const VECTORS = 16 + 110;

/** Exception and IRQ handler names by vector number (RM0410 table 46). */
const HANDLERS: Record<string, number> = {
  NMI_Handler: 2, HardFault_Handler: 3, MemManage_Handler: 4, BusFault_Handler: 5, UsageFault_Handler: 6,
  SVC_Handler: 11, DebugMon_Handler: 12, PendSV_Handler: 14, SysTick_Handler: 15,
  ...Object.fromEntries(Object.entries({
    WWDG: 0, EXTI0: 6, EXTI1: 7, EXTI2: 8, EXTI3: 9, EXTI4: 10, ADC: 18, EXTI9_5: 23,
    DMA1_Stream0: 11, DMA1_Stream1: 12, DMA1_Stream2: 13, DMA1_Stream3: 14, DMA1_Stream4: 15, DMA1_Stream5: 16, DMA1_Stream6: 17, DMA1_Stream7: 47,
    TIM1_UP_TIM10: 25, TIM2: 28, TIM3: 29, TIM4: 30, I2C1_EV: 31, I2C1_ER: 32, I2C2_EV: 33, I2C2_ER: 34,
    SPI1: 35, SPI2: 36, USART1: 37, USART2: 38, USART3: 39, EXTI15_10: 40, TIM6_DAC: 54, TIM7: 55,
  }).map(([n, irq]) => [`${n}_IRQHandler`, 16 + irq])),
};

/** strlen/strcmp/strncmp for flashed programs, in the same C subset. */
const STRING_LIB = `
int __eda_strlen(const char *s) { int n = 0; while (s[n]) n++; return n; }
int __eda_strcmp(const char *a, const char *b) { int i = 0; while (a[i] && a[i] == b[i]) i++; return a[i] - b[i]; }
int __eda_strncmp(const char *a, const char *b, int n) {
  int i = 0;
  while (i < n && a[i] && a[i] == b[i]) i++;
  if (i == n) return 0;
  return a[i] - b[i];
}
`;

export interface FlashImage {
  bin: Uint8Array;
  /** Functions and where they ended up, for the curious. */
  symbols: { name: string; addr: number }[];
  ramBytes: number;
  /** True when the live-view monitor is linked in (the website can watch the pins). */
  monitor: boolean;
  /** The monitor shares USART3 with the program's own text. */
  sharedUart: boolean;
  /** The website's A0-A2 knobs can stand in for the ADC pins, and its buttons for input pins (virtual inputs). */
  knobs: boolean;
}

type Elem = 1 | 2 | 4;
/** elem: size of one array element, or of what a pointer points to. ptr: the variable holds an address. */
type Var = ({ where: "local"; off: number } | { where: "global"; addr: number }) & { isArray: boolean; elem: Elem; ptr: boolean };
type Width = 1 | 2 | 4;

const fail = (line: number, msg: string): never => { throw new CompileError(line, msg); };

class Compiler {
  a = new Asm();
  private globals = new Map<string, Var>();
  private ramTop = RAM_BASE;
  private scopes: Map<string, Var>[] = [];
  private frame = 0;
  private retLabel: Label | null = null;
  private loops: { brk: Label; cont: Label }[] = [];
  private funcPos = new Map<string, number>();
  private inMonitor = false;
  /** The program writes RCC->CFGR, so __eda_clock_changed() is linked and called after each write. */
  clockHook = false;
  /** ADC1->DR reads go through __eda_adc_dr(), which the website's virtual knobs can override. */
  knobHook = false;
  private tickAddr = 0;
  private strings: { at: number; reg: number; bytes: number[] }[] = [];
  needTick = false;

  constructor(private prog: Program, private monitor: boolean, private sharedUart = false) {}

  private alloc(bytes: number): number {
    const addr = this.ramTop;
    this.ramTop += (bytes + 3) & ~3;
    return addr;
  }

  private static strBytes(text: string): number[] {
    return [...Array.from(text, (c) => c.charCodeAt(0) & 0xff), 0];
  }

  /** r = address of a string literal (placed in flash after the code). */
  private stringAddr(reg: number, text: string) {
    this.strings.push({ at: this.a.immLater(reg), reg, bytes: Compiler.strBytes(text) });
  }

  /** Bytes an array declaration needs, and its element count. */
  private arraySize(s: Extract<Stmt, { k: "decl" }>, elem: Elem): number {
    let n = s.size ? this.constValue(s.size) : null;
    if (n == null && s.init?.k === "init") n = s.init.items.length;
    if (n == null && s.init?.k === "str") n = s.init.v.length + 1;
    if (n == null || n <= 0) fail(s.line, `Array ${s.name} needs a constant size`);
    return n! * elem;
  }

  // ---------- names ----------

  private lookup(name: string): Var | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const v = this.scopes[i].get(name);
      if (v) return v;
    }
    return this.globals.get(name);
  }

  private constant(name: string, line: number): number {
    if (name in IRQN) return IRQN[name];
    if (name in CMSIS_MACROS) return CMSIS_MACROS[name];
    if (name in HAL_CONSTANTS) return HAL_CONSTANTS[name];
    if (name === "true") return 1;
    if (name === "false" || name === "NULL") return 0;
    if (name in PERIPHERAL_BY_NAME) return fail(line, `Use a register such as ${name}->ODR, not ${name} on its own`);
    return fail(line, `'${name}' is not declared`);
  }

  /** Value of a compile-time constant expression, or null. */
  private constValue(e: Expr): number | null {
    if (e.k === "num") return e.v;
    if (e.k === "id" && !this.lookup(e.name)) {
      try { return this.constant(e.name, e.line); } catch { return null; }
    }
    if (e.k === "bin") {
      const x = this.constValue(e.a), y = this.constValue(e.b);
      if (x == null || y == null) return null;
      switch (e.op) {
        case "+": return x + y; case "-": return x - y; case "*": return Math.imul(x, y);
        case "<<": return (x << y) >>> 0; case "|": return (x | y) >>> 0; case "&": return (x & y) >>> 0;
      }
    }
    return null;
  }

  // ---------- expressions: result in r0 ----------

  /** Leaves the address of an lvalue in r0 and returns the access width. */
  private addr(e: Expr): Width {
    const a = this.a;
    switch (e.k) {
      case "id": {
        const v = this.lookup(e.name);
        if (!v) {
          if (e.name in PERIPHERAL_BY_NAME) fail(e.line, `Write to a register, such as ${e.name}->ODR, not to ${e.name} itself`);
          fail(e.line, `'${e.name}' is not declared`);
        }
        if (v!.where === "local") a.addw(0, 7, v!.off);
        else a.imm(0, v!.addr);
        return 4;
      }
      case "deref": {
        // *(volatile uint32_t *)0x40020414: the address is just a number in r0.
        this.expr(e.addr);
        return (e.width / 8) as Width;
      }
      case "reg": {
        const p = PERIPHERAL_BY_NAME[e.periph];
        const r = p?.registers.find((x) => x.name === e.reg);
        if (!p || !r) return fail(e.line, `${e.periph} has no register ${e.reg}`);
        const base = p.base + r.offset;
        if (e.index) {
          if (!r.count) fail(e.line, `${e.periph}->${e.reg} is not an array`);
          const k = this.constValue(e.index);
          if (k != null) {
            if (k < 0 || k >= r.count!) fail(e.line, `${e.periph}->${e.reg}[${k}] is out of range (0..${r.count! - 1})`);
            a.imm(0, base + k * 4);
          } else {
            this.expr(e.index);
            a.imm(1, 2); a.lsl(0, 0, 1);
            a.imm(1, base); a.add(0, 0, 1);
          }
        } else a.imm(0, base);
        return (e.width ?? 4) as Width;
      }
      case "index": {
        if (e.obj.k !== "id") return fail(e.line, "Only arrays and pointers declared in your code can be indexed");
        const v = this.lookup(e.obj.name);
        if (!v) return fail(e.line, `'${e.obj.name}' is not declared`);
        if (!v.isArray && !v.ptr) return fail(e.line, `'${e.obj.name}' is not an array or a pointer`);
        if (v.isArray) this.addr(e.obj); else this.expr(e.obj); // a pointer's value is the address
        a.push([0]);
        this.expr(e.index);
        if (v.elem > 1) { a.imm(1, v.elem === 2 ? 1 : 2); a.lsl(0, 0, 1); }
        a.pop([1]);
        a.add(0, 1, 0);
        return v.elem;
      }
    }
    return fail(e.line, "This can't be assigned to");
  }

  private expr(e: Expr): void {
    const a = this.a;
    switch (e.k) {
      case "num": a.imm(0, e.v); return;
      case "id": {
        const v = this.lookup(e.name);
        if (!v) { a.imm(0, this.constant(e.name, e.line)); return; }
        this.addr(e);
        if (!v.isArray) a.ldr(0, 0);
        return;
      }
      case "reg": case "index": case "deref": {
        if (this.knobHook && !this.inMonitor && e.k === "reg" && e.periph === "ADC1" && e.reg === "DR") {
          // Virtual knob: the website may stand in for the pin's voltage.
          a.bl("__eda_adc_dr", e.line);
          return;
        }
        if (this.knobHook && !this.inMonitor && e.k === "reg" && /^GPIO[A-G]$/.test(e.periph) && e.reg === "IDR") {
          // Virtual button: the website may hold a pin high or low.
          a.imm(0, "ABCDEFG".indexOf(e.periph[4]));
          a.bl("__eda_idr", e.line);
          return;
        }
        const w = this.addr(e);
        a.load(0, 0, w);
        return;
      }
      case "addr": this.addr(e.e); return;
      case "unary": {
        this.expr(e.e);
        if (e.op === "-") a.neg(0, 0);
        else if (e.op === "~") a.mvn(0, 0);
        else if (e.op === "!") { a.cmp0(0); this.bool("EQ"); }
        return;
      }
      case "incdec": {
        const w = this.addr(e.e);
        a.mov(3, 0);
        a.load(0, 3, w);
        a.imm(1, 1);
        if (e.op === "++") a.add(1, 0, 1); else a.sub(1, 0, 1);
        a.store(1, 3, w);
        if (e.prefix) a.mov(0, 1);
        return;
      }
      case "bin": {
        if (e.op === "&&" || e.op === "||") {
          const done = new Label(), out = new Label();
          this.expr(e.a); a.cmp0(0);
          a.bcond(e.op === "&&" ? "EQ" : "NE", done);
          this.expr(e.b); a.cmp0(0);
          a.bcond(e.op === "&&" ? "EQ" : "NE", done);
          a.movi8(0, e.op === "&&" ? 1 : 0); a.b(out);
          a.bind(done); a.movi8(0, e.op === "&&" ? 0 : 1);
          a.bind(out);
          return;
        }
        this.expr(e.a);
        a.push([0]);
        this.expr(e.b);
        a.mov(1, 0);
        a.pop([0]);
        this.binop(e.op, e.line);
        return;
      }
      case "assign": {
        if (this.sharedUart && e.op === "=" && e.target.k === "reg" && e.target.periph === "USART3" && e.target.reg === "TDR" && !this.inMonitor) {
          // Shared UART: send with interrupts off and TXE re-checked, so a live-view frame
          // can't start between the program's own TXE wait and this write.
          this.expr(e.value);
          a.mov(1, 0);
          a.cpsid();
          const wait = new Label();
          a.bind(wait);
          a.imm(3, 0x4000481c); a.ldr(2, 3); a.imm(3, 1 << 7); a.and(2, 2, 3); a.cmp0(2); a.bcond("EQ", wait);
          a.imm(3, 0x40004828); a.str(1, 3);
          a.cpsie();
          a.mov(0, 1);
          return;
        }
        const w = this.addr(e.target);
        a.push([0]);
        this.expr(e.value);
        a.mov(1, 0);
        a.pop([3]);
        if (e.op === "=") a.mov(0, 1);
        else { a.load(0, 3, w); this.binop(e.op.slice(0, -1), e.line); }
        a.store(0, 3, w);
        if (this.clockHook && !this.inMonitor && e.target.k === "reg" && e.target.periph === "RCC" && e.target.reg === "CFGR") {
          // The clock may have changed: retune the 1 ms SysTick (and the live-view UART).
          a.push([0]); a.bl("__eda_clock_changed", e.line); a.pop([0]);
        }
        return;
      }
      case "cond": {
        const no = new Label(), end = new Label();
        this.expr(e.c); a.cmp0(0); a.bcond("EQ", no);
        this.expr(e.a); a.b(end);
        a.bind(no); this.expr(e.b);
        a.bind(end);
        return;
      }
      case "call": this.call(e); return;
      case "str": this.stringAddr(0, e.v); return;
      case "member": fail(e.line, "HAL structs (like huart.Instance) can't be flashed yet. The register version of this code can.");
      case "init": fail(e.line, "A { ... } list can only initialise an array");
    }
  }

  /** r0 = r0 op r1 (uses r2) */
  private binop(op: string, line: number) {
    const a = this.a;
    switch (op) {
      case "+": a.add(0, 0, 1); return;
      case "-": a.sub(0, 0, 1); return;
      case "*": a.mul(0, 0, 1); return;
      case "/": a.sdiv(0, 0, 1); return;
      case "%": a.sdiv(2, 0, 1); a.mls(0, 2, 1, 0); return;
      case "&": a.and(0, 0, 1); return;
      case "|": a.orr(0, 0, 1); return;
      case "^": a.eor(0, 0, 1); return;
      case "<<": a.lsl(0, 0, 1); return;
      case ">>": a.lsr(0, 0, 1); return;
    }
    const cond: Record<string, Cond> = { "==": "EQ", "!=": "NE", "<": "LT", "<=": "LE", ">": "GT", ">=": "GE" };
    if (!(op in cond)) fail(line, `Operator ${op} is not supported`);
    a.cmp(0, 1);
    this.bool(cond[op]);
  }

  /** r0 = condition ? 1 : 0, from the flags. */
  private bool(c: Cond) {
    const a = this.a, skip = new Label();
    a.movi8(0, 1);
    a.bcond(c, skip);
    a.movi8(0, 0);
    a.bind(skip);
  }

  private call(e: Extract<Expr, { k: "call" }>): void {
    const a = this.a, n = e.args.length;
    const arity = (k: number) => { if (n !== k) fail(e.line, `${e.name} takes ${k} argument${k === 1 ? "" : "s"}`); };
    switch (e.name) {
      case "NVIC_EnableIRQ": case "NVIC_DisableIRQ": {
        arity(1);
        this.expr(e.args[0]);
        a.imm(2, 5); a.lsr(1, 0, 2);
        a.imm(2, 2); a.lsl(1, 1, 2);
        a.imm(2, e.name === "NVIC_EnableIRQ" ? 0xe000e100 : 0xe000e180); a.add(1, 1, 2);
        a.imm(2, 31); a.and(0, 0, 2);
        a.imm(2, 1); a.lsl(0, 2, 0);
        a.str(0, 1);
        return;
      }
      case "NVIC_SetPriority": {
        arity(2);
        this.expr(e.args[0]); a.push([0]);
        this.expr(e.args[1]);
        a.imm(2, 4); a.lsl(0, 0, 2);
        a.pop([1]);
        a.imm(2, 0xe000e400); a.add(1, 1, 2);
        a.strb(0, 1);
        return;
      }
      case "__eda_set_systick": {
        if (!this.inMonitor) break;
        arity(1);
        this.expr(e.args[0]);
        a.imm(1, 0xe000e014); a.str(0, 1);     // LOAD
        a.movi8(0, 0); a.imm(1, 0xe000e018); a.str(0, 1);   // VAL = 0
        return;
      }
      case "__NOP": arity(0); a.nop(); return;
      case "__WFI": arity(0); a.wfi(); return;
      case "__DSB": arity(0); a.dsb(); return;
      case "__ISB": arity(0); a.isb(); return;
      case "__enable_irq": arity(0); a.cpsie(); return;
      case "__disable_irq": arity(0); a.cpsid(); return;
      case "HAL_GetTick": case "millis":
        arity(0);
        this.needTick = true;
        a.imm(3, this.tickAddr); a.ldr(0, 3);
        return;
      case "HAL_Delay": case "delay_ms": {
        arity(1);
        this.needTick = true;
        this.expr(e.args[0]);
        a.imm(3, this.tickAddr);
        a.ldr(1, 3);
        const loop = new Label();
        a.bind(loop);
        a.ldr(2, 3); a.sub(2, 2, 1); a.cmp(2, 0);
        a.bcond("LO", loop);
        return;
      }
    }
    if (e.name === "strlen" || e.name === "strcmp" || e.name === "strncmp") {
      this.call({ ...e, name: `__eda_${e.name}` });
      return;
    }
    const f = this.prog.funcs.get(e.name);
    if (!f) {
      if (/^HAL_|printf$|^str|^mem/.test(e.name))
        fail(e.line, `${e.name}() can't be flashed yet: only register-level code can. Run this one in the simulator, or rewrite it with registers.`);
      fail(e.line, `Function ${e.name}() is not defined`);
    }
    if (n !== f!.params.length) fail(e.line, `${e.name} takes ${f!.params.length} argument(s), got ${n}`);
    if (n > 4) fail(e.line, "Functions with more than 4 parameters can't be flashed yet");
    for (const arg of e.args) { this.expr(arg); a.push([0]); }
    for (let i = n - 1; i >= 0; i--) a.pop([i]);
    a.bl(e.name, e.line);
  }

  // ---------- statements ----------

  private declare(s: Extract<Stmt, { k: "decl" }>) {
    const elem = (s.type?.width ?? 4) as Elem, ptr = s.type?.ptr ?? false;
    const bytes = s.isArray ? this.arraySize(s, elem) : 4;
    const v: Var = { where: "local", off: this.frame, isArray: s.isArray, elem: s.isArray || ptr ? elem : 4, ptr };
    this.frame += (bytes + 3) & ~3;
    if (this.frame > 500) fail(s.line, "Too many local variables to flash (the limit is about 500 bytes per function)");
    this.scopes[this.scopes.length - 1].set(s.name, v);
    this.initVar(s, v);
  }

  /** Store a declaration's initial value. */
  private initVar(s: Extract<Stmt, { k: "decl" }>, v: Var) {
    const a = this.a;
    if (!s.init) return;
    const at = (reg: number, extra: number) => {
      if (v.where === "local") a.addw(reg, 7, v.off + extra); else a.imm(reg, v.addr + extra);
    };
    if (s.isArray) {
      if (s.init.k === "str") {
        Compiler.strBytes(s.init.v).forEach((b, i) => { a.imm(0, b); at(1, i * v.elem); a.store(0, 1, v.elem); });
        return;
      }
      if (s.init.k !== "init") return void fail(s.line, `Initialise array ${s.name} with { ... }`);
      const n = this.arraySize(s, v.elem) / v.elem;
      s.init.items.forEach((item, i) => {
        if (i >= n) fail(s.line, `Too many values for ${s.name}`);
        this.expr(item);
        at(1, i * v.elem);
        a.store(0, 1, v.elem);
      });
      return;
    }
    if (s.init.k === "init") return; // HAL struct such as GPIO_InitTypeDef x = {0}: nothing to do
    this.expr(s.init);
    at(1, 0);
    a.str(0, 1);
  }

  private stmt(s: Stmt): void {
    const a = this.a;
    switch (s.k) {
      case "expr": this.expr(s.e); return;
      case "decl": this.declare(s); return;
      case "block":
        this.scopes.push(new Map());
        s.body.forEach((x) => this.stmt(x));
        this.scopes.pop();
        return;
      case "if": {
        const no = new Label(), end = new Label();
        this.expr(s.c); a.cmp0(0); a.bcond("EQ", no);
        this.stmt(s.then);
        if (s.else) { a.b(end); a.bind(no); this.stmt(s.else); a.bind(end); }
        else a.bind(no);
        return;
      }
      case "while": {
        const top = new Label(), end = new Label();
        a.bind(top);
        this.expr(s.c); a.cmp0(0); a.bcond("EQ", end);
        this.loops.push({ brk: end, cont: top });
        this.stmt(s.body);
        this.loops.pop();
        a.b(top);
        a.bind(end);
        return;
      }
      case "do": {
        const top = new Label(), cont = new Label(), end = new Label();
        a.bind(top);
        this.loops.push({ brk: end, cont });
        this.stmt(s.body);
        this.loops.pop();
        a.bind(cont);
        this.expr(s.c); a.cmp0(0); a.bcond("NE", top);
        a.bind(end);
        return;
      }
      case "for": {
        this.scopes.push(new Map());
        if (s.init) this.stmt(s.init);
        const top = new Label(), cont = new Label(), end = new Label();
        a.bind(top);
        if (s.c) { this.expr(s.c); a.cmp0(0); a.bcond("EQ", end); }
        this.loops.push({ brk: end, cont });
        this.stmt(s.body);
        this.loops.pop();
        a.bind(cont);
        if (s.step) this.expr(s.step);
        a.b(top);
        a.bind(end);
        this.scopes.pop();
        return;
      }
      case "return":
        if (s.e) this.expr(s.e);
        a.b(this.retLabel!);
        return;
      case "break": case "continue": {
        const l = this.loops[this.loops.length - 1];
        if (!l) fail(s.line, `${s.k} outside a loop`);
        a.b(s.k === "break" ? l!.brk : l!.cont);
        return;
      }
      case "empty": return;
    }
  }

  private func(f: FuncDef) {
    const a = this.a;
    if (f.params.length > 4) fail(f.line, "Functions with more than 4 parameters can't be flashed yet");
    this.funcPos.set(f.name, a.pos);
    this.inMonitor = f.name.startsWith("__eda_");
    this.frame = 0;
    this.scopes = [new Map()];
    this.retLabel = new Label();
    a.push([7], true);
    const sub = a.subSpLater();
    a.mov(7, 13);
    f.params.forEach((p, i) => {
      const t = f.paramTypes?.[i] ?? { width: 4, ptr: false };
      this.scopes[0].set(p, { where: "local", off: this.frame, isArray: false, elem: t.ptr ? t.width : 4, ptr: t.ptr });
      a.str(i, 7, this.frame);
      this.frame += 4;
    });
    this.stmt(f.body);
    a.bind(this.retLabel);
    const frame = (this.frame + 7) & ~7;
    a.patchSubSp(sub, frame);
    a.mov(13, 7);
    a.addSp(frame);
    a.pop([7], true);
  }

  // ---------- the image ----------

  build(): FlashImage {
    const a = this.a, prog = this.prog;
    if (!prog.funcs.has("main")) fail(1, "There is no main() function");
    for (let i = 0; i < VECTORS; i++) a.word(0);

    this.tickAddr = this.alloc(4);
    for (const g of prog.globals) if (g.k === "decl") this.declareGlobalSlot(g);

    // Reset handler: clear RAM variables, run global initialisers, start SysTick if needed, call main.
    const reset = a.pos;
    const ramWords = (this.ramTop - RAM_BASE) / 4;
    a.imm(0, 0); a.imm(1, RAM_BASE); a.imm(2, this.ramTop);
    const clr = new Label();
    a.bind(clr);
    a.str(0, 1); a.imm(3, 4); a.add(1, 1, 3); a.cmp(1, 2); a.bcond("LO", clr);
    this.scopes = [];
    for (const g of prog.globals) if (g.k === "decl" && g.init) this.initGlobal(g);
    else if (g.k !== "decl") this.stmt(g);
    const tickSetup = a.pos; // SysTick setup is patched in below only when the program needs a tick
    for (let i = 0; i < 9; i++) a.w32(0xf3af, 0x8000); // NOP.W x9, room for the SysTick setup
    if (this.monitor) { this.needTick = true; a.bl("__eda_monitor_init", 1); }
    a.bl("main", 1);
    const hang = new Label(); a.bind(hang); a.b(hang);

    // Fault / unused interrupt: light the red LED (LD3, PB14) and stop, so a crash is visible.
    const fault = a.pos;
    a.imm(1, 0x40023830); a.ldr(0, 1); a.imm(2, 2); a.orr(0, 0, 2); a.str(0, 1);
    a.imm(1, 0x40020400); a.ldr(0, 1); a.imm(2, 3 << 28); a.mvn(2, 2); a.and(0, 0, 2); a.imm(2, 1 << 28); a.orr(0, 0, 2); a.str(0, 1);
    a.imm(1, 0x40020418); a.imm(0, 1 << 14); a.str(0, 1);
    const stop = new Label(); a.bind(stop); a.b(stop);

    for (const f of prog.funcs.values()) this.func(f);

    // Our millisecond tick, unless the program brings its own SysTick_Handler.
    let sysTick = -1;
    if (this.needTick) {
      if (prog.funcs.has("SysTick_Handler")) fail(prog.funcs.get("SysTick_Handler")!.line, "HAL_Delay/HAL_GetTick use SysTick, so this program can't also define SysTick_Handler");
      sysTick = a.pos;
      a.imm(3, this.tickAddr); a.ldr(0, 3); a.imm(1, 1); a.add(0, 0, 1); a.str(0, 3);
      if (this.monitor && this.sharedUart) {
        // A frame just took ~1.6 ms with this handler busy: add the tick that was missed.
        const fix = this.globals.get("__eda_tick_fix") as Extract<Var, { where: "global" }>;
        const skip = new Label();
        a.imm(2, fix.addr); a.ldr(1, 2); a.cmp0(1); a.bcond("EQ", skip);
        a.movi8(1, 0); a.str(1, 2);
        a.ldr(0, 3); a.imm(1, 1); a.add(0, 0, 1); a.str(0, 3);
        a.bind(skip);
      }
      if (this.monitor) a.bTail("__eda_monitor", 1); else a.bx(14);
    }

    // String literals go after the code, in flash.
    for (const str of this.strings) {
      const addr = FLASH_BASE + a.pos;
      a.raw(str.bytes);
      a.patchImm(str.at, str.reg, addr);
    }
    a.align4();

    // Link calls.
    for (const c of a.calls) {
      const at = this.funcPos.get(c.name);
      if (at == null) fail(c.line, `Function ${c.name}() is not defined`);
      a.patchBranch(c.at, at!, !c.tail);
    }
    a.resolve();

    if (this.needTick) {
      // LOAD = 16000 - 1 (1 ms at the 16 MHz HSI clock), VAL = 0, CTRL = clock | interrupt | enable
      const t = new Asm();
      t.imm(1, 0xe000e014); t.imm(0, 15999); t.str(0, 1);
      t.imm(1, 0xe000e010); t.imm(0, 7); t.str(0, 1);
      const code = t.out();
      const img = a.out();
      img.set(code, tickSetup);
      return this.finish(img, reset, fault, sysTick, ramWords);
    }
    return this.finish(a.out(), reset, fault, sysTick, ramWords);
  }

  private declareGlobalSlot(g: Extract<Stmt, { k: "decl" }>) {
    const elem = (g.type?.width ?? 4) as Elem, ptr = g.type?.ptr ?? false;
    const bytes = g.isArray ? this.arraySize(g, elem) : 4;
    this.globals.set(g.name, { where: "global", addr: this.alloc(bytes), isArray: g.isArray, elem: g.isArray || ptr ? elem : 4, ptr });
  }

  private initGlobal(g: Extract<Stmt, { k: "decl" }>) {
    this.initVar(g, this.globals.get(g.name)!);
  }

  private finish(img: Uint8Array, reset: number, fault: number, sysTick: number, ramWords: number): FlashImage {
    const dv = new DataView(img.buffer);
    const vec = (i: number, off: number) => dv.setUint32(i * 4, (FLASH_BASE + off) | 1, true);
    dv.setUint32(0, STACK_TOP, true);
    for (let i = 1; i < VECTORS; i++) vec(i, fault);
    vec(1, reset);
    if (sysTick >= 0) vec(15, sysTick);
    for (const [name, pos] of this.funcPos) {
      if (name in HANDLERS) vec(HANDLERS[name], pos);
      else if (/_IRQHandler$|_Handler$/.test(name)) {
        const f = this.prog.funcs.get(name)!;
        fail(f.line, `${name} is not an interrupt this board knows. Check the spelling against the vector table.`);
      }
    }
    const symbols = [{ name: "Reset_Handler", addr: FLASH_BASE + reset }, ...[...this.funcPos].map(([name, pos]) => ({ name, addr: FLASH_BASE + pos }))];
    return { bin: img, symbols, ramBytes: ramWords * 4, monitor: this.monitor, sharedUart: this.monitor && this.sharedUart, knobs: this.knobHook };
  }
}

/** Compile a lesson program to a flash image. Throws CompileError with a line number on failure. */
export function compileForFlash(src: string, opts: { monitor?: boolean } = {}): FlashImage {
  const isPeriph = (n: string) => n in PERIPHERAL_BY_NAME;
  const prog = parseProgram(src, isPeriph);
  for (const name of prog.funcs.keys()) if (name.startsWith("__eda_")) fail(prog.funcs.get(name)!.line, "Names starting with __eda_ are reserved");
  const mode = (opts.monitor ?? true) ? monitorMode(src, new Set(prog.funcs.keys())) : null;
  const withMonitor = mode !== null;
  // Virtual knobs: a shared-UART program that reads the ADC but never reads the UART itself
  // gets a small receiver, so the website's A0-A2 sliders can stand in for the real pins.
  // A program that doesn't touch USART3 at all ("own" mode) gets them too.
  const readsAdc = /\bADC1\s*->\s*DR\b/.test(src);
  // Reading an input register (GPIOx->IDR, or a #define'd port such as BUTTON_PORT->IDR) gets virtual buttons.
  const readsIdr = /->\s*IDR\b/.test(src);
  const knob = (readsAdc || readsIdr) && (mode === "own" || (mode === "shared" && !/\bUSART3\s*->\s*RDR\b/.test(src) && !prog.funcs.has("USART3_IRQHandler")));
  if (/\bstr(len|cmp|ncmp)\s*\(/.test(src)) {
    const lib = parseProgram(STRING_LIB, isPeriph);
    for (const [k, f] of lib.funcs) prog.funcs.set(k, f);
  }
  if (withMonitor) {
    // Link the monitor after the learner's code, so their line numbers stay the same.
    // With knobs the monitor also says so in its hello: version bit 6 = "virtual knobs accepted".
    const shared = knob
      ? SHARED_MONITOR_SOURCE
          .replace("return;   // the program hasn't switched the UART on (yet)", "return;   // the program hasn't switched the UART on (yet)\n  __eda_knob_poll();")
          .replace(`__eda_sendb(${MONITOR_VERSION}, x)`, `__eda_sendb(${MONITOR_VERSION | 0x40}, x)`)
      : SHARED_MONITOR_SOURCE;
    // Own-UART monitor with knobs: an interrupt receives bytes, so pings are parsed properly instead
    // of "any byte is a ping" (which polling needed because the UART overran).
    const own = knob
      ? MONITOR_SOURCE
          .replace("  if (USART3->ISR & (1 << 3)) { USART3->ICR = (1 << 3); __eda_pong = 1; }\n  if (USART3->ISR & (1 << 5)) { USART3->RDR; __eda_pong = 1; }",
            "  __eda_knob_poll();\n  if (__eda_ping) { __eda_ping = 0; __eda_pong = 1; }")
          .replace(`__eda_buf[7] = ${MONITOR_VERSION};`, `__eda_buf[7] = ${MONITOR_VERSION | 0x40};`)
      : MONITOR_SOURCE;
    const mon = parseProgram(mode === "shared" ? shared : own, isPeriph);
    for (const [k, f] of mon.funcs) prog.funcs.set(k, f);
    prog.globals.push(...mon.globals);
  }
  const compiler = new Compiler(prog, withMonitor, mode === "shared");
  if (knob) {
    const k = parseProgram(KNOB_SOURCE, isPeriph);
    for (const [name, f] of k.funcs) prog.funcs.set(name, f);
    prog.globals.push(...k.globals);
    compiler.knobHook = true;
  }
  if (/\bRCC\s*->\s*CFGR\s*[|&^]?=(?!=)/.test(src)) {
    const clk = parseProgram(clockSource(mode === "own"), isPeriph);
    for (const [k, f] of clk.funcs) prog.funcs.set(k, f);
    compiler.clockHook = true;
  }
  return compiler.build();
}
