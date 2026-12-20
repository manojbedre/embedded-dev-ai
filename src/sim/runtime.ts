// Runs a parsed program against the MCU model, one small step at a time,
// so the page can animate the board while code runs.

import { Mcu } from "./mcu";
import { CMSIS_MACROS, IRQN, IRQ_HANDLER, PERIPHERAL_BY_NAME } from "./registers";
import { CompileError, parseProgram, type Expr, type FuncDef, type Program, type Stmt } from "./parser";
import { HAL_CONSTANTS, halBuiltin } from "./hal";
import { RTOS_CONSTANTS, RtosKernel, type RtosTask, type Wait } from "./rtos";

export type Val = number | ArrVal | ObjVal | PeriphVal;
/** w: element size in bytes (1 for char/uint8_t arrays and strings), used for DMA addresses. */
export interface ArrVal { t: "arr"; a: number[]; w?: 1 | 2 | 4 }
export interface ObjVal { t: "obj"; f: Record<string, Val> }
export interface PeriphVal { t: "periph"; name: string }

export type Yield = { delay: number } | { block: Wait } | { start: true } | { yieldTask: true } | null;
export type Gen<T> = Generator<Yield, T, void>;
type Completion = "n" | "b" | "c" | { r: Val };

export class RuntimeError extends Error {
  constructor(public line: number, message: string) {
    super(line ? `Line ${line}: ${message}` : message);
  }
}

const isNum = (v: Val): v is number => typeof v === "number";

export function num(v: Val, line: number): number {
  if (isNum(v)) return v;
  if (v.t === "periph") throw new RuntimeError(line, `${v.name} is a peripheral, not a number`);
  if (v.t === "arr") throw new RuntimeError(line, "An array cannot be used as a number here");
  throw new RuntimeError(line, "A struct cannot be used as a number here");
}

const u32 = (x: number) => x >>> 0;

export class Runtime {
  globals = new Map<string, { v: Val }>();
  scopes: Map<string, { v: Val }>[] = [];
  line = 0;
  irqEnabled = true;
  inIsr = false;
  rtos = new RtosKernel();

  constructor(public program: Program, public mcu: Mcu) {}

  static compile(src: string): Program {
    return parseProgram(src, (n) => n in PERIPHERAL_BY_NAME);
  }

  *init(): Gen<void> {
    for (const g of this.program.globals) {
      if (g.k === "decl") {
        const v = g.init ? yield* this.initValue(g) : g.isArray ? yield* this.emptyArray(g) : 0;
        this.globals.set(g.name, { v });
      }
    }
  }

  // ---------- statements ----------

  *execBlock(body: Stmt[]): Gen<Completion> {
    this.scopes.push(new Map());
    try {
      for (const s of body) {
        const c = yield* this.exec(s);
        if (c !== "n") return c;
      }
      return "n";
    } finally {
      this.scopes.pop();
    }
  }

  *exec(s: Stmt): Gen<Completion> {
    this.line = s.line;
    this.mcu.source = this.inIsr ? `line ${s.line} (interrupt)` : `line ${s.line}`;
    switch (s.k) {
      case "empty":
        return "n";
      case "expr":
        yield null;
        yield* this.eval(s.e);
        return "n";
      case "decl": {
        yield null;
        const v = s.init ? yield* this.initValue(s) : s.isArray ? yield* this.emptyArray(s) : 0;
        this.scopes[this.scopes.length - 1].set(s.name, { v });
        return "n";
      }
      case "block":
        return yield* this.execBlock(s.body);
      case "if": {
        yield null;
        const c = num(yield* this.eval(s.c), s.line);
        if (c) return yield* this.exec(s.then);
        if (s.else) return yield* this.exec(s.else);
        return "n";
      }
      case "while":
        for (;;) {
          yield null;
          this.line = s.line;
          if (!num(yield* this.eval(s.c), s.line)) return "n";
          const c = yield* this.exec(s.body);
          if (c === "b") return "n";
          if (typeof c === "object") return c;
        }
      case "do":
        for (;;) {
          yield null;
          const c = yield* this.exec(s.body);
          if (c === "b") return "n";
          if (typeof c === "object") return c;
          this.line = s.line;
          if (!num(yield* this.eval(s.c), s.line)) return "n";
        }
      case "for": {
        this.scopes.push(new Map());
        try {
          if (s.init) yield* this.exec(s.init);
          for (;;) {
            yield null;
            this.line = s.line;
            if (s.c && !num(yield* this.eval(s.c), s.line)) return "n";
            const c = yield* this.exec(s.body);
            if (c === "b") return "n";
            if (typeof c === "object") return c;
            if (s.step) yield* this.eval(s.step);
          }
        } finally {
          this.scopes.pop();
        }
      }
      case "return":
        return { r: s.e ? yield* this.eval(s.e) : 0 };
      case "break":
        return "b";
      case "continue":
        return "c";
    }
  }

  private *initValue(s: Extract<Stmt, { k: "decl" }>): Gen<Val> {
    const init = s.init!;
    if (init.k === "init") {
      if (!s.isArray) return { t: "obj", f: {} };
      const a: number[] = [];
      for (const it of init.items) a.push(num(yield* this.eval(it), s.line));
      if (s.size) {
        const n = num(yield* this.eval(s.size), s.line);
        while (a.length < n) a.push(0);
      }
      return { t: "arr", a, w: s.type?.width };
    }
    const v = yield* this.eval(init);
    if (!isNum(v) && v.t === "arr") return { t: "arr", a: [...v.a], w: s.type?.width ?? v.w };
    return v;
  }

  private *emptyArray(s: Extract<Stmt, { k: "decl" }>): Gen<Val> {
    const n = s.size ? num(yield* this.eval(s.size), s.line) : 0;
    if (n > 4096) throw new RuntimeError(s.line, "Arrays are limited to 4096 elements in the simulator");
    return { t: "arr", a: new Array(n).fill(0), w: s.type?.width };
  }

  // ---------- calls ----------

  *call(fn: FuncDef, args: Val[]): Gen<Val> {
    if (this.scopes.length > 200) throw new RuntimeError(this.line, "Too many nested calls (is a function calling itself?)");
    const saved = this.scopes;
    const frame = new Map<string, { v: Val }>();
    fn.params.forEach((p, i) => frame.set(p, { v: args[i] ?? 0 }));
    this.scopes = [frame];
    try {
      const c = yield* this.exec(fn.body);
      return typeof c === "object" ? c.r : 0;
    } finally {
      this.scopes = saved;
    }
  }

  // ---------- variables ----------

  private lookup(name: string): { v: Val } | undefined {
    for (let i = this.scopes.length - 1; i >= 0; i--) {
      const hit = this.scopes[i].get(name);
      if (hit) return hit;
    }
    return this.globals.get(name);
  }

  private constant(name: string, line: number): Val {
    if (name in PERIPHERAL_BY_NAME) return { t: "periph", name };
    if (name in IRQN) return IRQN[name];
    if (name in CMSIS_MACROS) return CMSIS_MACROS[name];
    if (name in HAL_CONSTANTS) return HAL_CONSTANTS[name];
    if (name in RTOS_CONSTANTS) return u32(RTOS_CONSTANTS[name]);
    if (name === "true") return 1;
    if (name === "false" || name === "NULL") return 0;
    throw new RuntimeError(line, `'${name}' is not declared`);
  }

  // ---------- expressions ----------

  *eval(e: Expr): Gen<Val> {
    switch (e.k) {
      case "num":
        return e.v;
      case "str":
        return { t: "arr", a: [...Array.from(e.v, (c) => c.charCodeAt(0)), 0], w: 1 };
      case "init":
        return { t: "obj", f: {} };
      case "id": {
        const hit = this.lookup(e.name);
        return hit ? hit.v : this.constant(e.name, e.line);
      }
      case "reg": {
        const idx = e.index ? num(yield* this.eval(e.index), e.line) : undefined;
        return this.regRead(e.periph, e.reg, idx, e.line, e.width);
      }
      case "member": {
        const obj = yield* this.eval(e.obj);
        if (isNum(obj) || obj.t !== "obj") throw new RuntimeError(e.line, `'.${e.name}' used on something that is not a struct`);
        return obj.f[e.name] ?? 0;
      }
      case "index": {
        const arr = yield* this.eval(e.obj);
        const i = num(yield* this.eval(e.index), e.line);
        if (isNum(arr) || arr.t !== "arr") throw new RuntimeError(e.line, "Indexing something that is not an array");
        if (i < 0 || i >= arr.a.length) throw new RuntimeError(e.line, `Index ${i} is outside the array (size ${arr.a.length})`);
        return arr.a[i];
      }
      case "addr": {
        // &PERIPH->REG is the register's bus address, used for DMA (PAR = (uint32_t)&USART3->TDR).
        const target = e.e;
        if (target.k === "reg") {
          const p = PERIPHERAL_BY_NAME[target.periph];
          const r = p?.registers.find((x) => x.name === target.reg);
          if (p && r) {
            const idx = target.index ? num(yield* this.eval(target.index), e.line) : 0;
            return u32(p.base + r.offset + idx * 4);
          }
        }
        // &buf[i] is an address inside the array.
        if (e.e.k === "index") {
          const arr = yield* this.eval(e.e.obj);
          const i = num(yield* this.eval(e.e.index), e.line);
          if (!isNum(arr) && arr.t === "arr") return u32(this.mcu.addressOf(arr) + i * (arr.w ?? 1));
        }
        return yield* this.eval(e.e);
      }
      case "call":
        return yield* this.evalCall(e);
      case "unary": {
        const v = num(yield* this.eval(e.e), e.line);
        if (e.op === "!") return v ? 0 : 1;
        if (e.op === "~") return u32(~v);
        if (e.op === "-") return -v;
        return v;
      }
      case "incdec": {
        const old = num(yield* this.eval(e.e), e.line);
        const nv = e.op === "++" ? old + 1 : old - 1;
        yield* this.store(e.e, nv);
        return e.prefix ? nv : old;
      }
      case "cond":
        return num(yield* this.eval(e.c), e.line) ? yield* this.eval(e.a) : yield* this.eval(e.b);
      case "bin": {
        if (e.op === "&&") return num(yield* this.eval(e.a), e.line) && num(yield* this.eval(e.b), e.line) ? 1 : 0;
        if (e.op === "||") return num(yield* this.eval(e.a), e.line) || num(yield* this.eval(e.b), e.line) ? 1 : 0;
        const av = yield* this.eval(e.a);
        const bv = yield* this.eval(e.b);
        if ((e.op === "==" || e.op === "!=") && !isNum(av) && !isNum(bv) && av.t === "periph" && bv.t === "periph") {
          return (av.name === bv.name) === (e.op === "==") ? 1 : 0;
        }
        return binop(e.op, num(av, e.line), num(bv, e.line), e.line);
      }
      case "assign": {
        let v = yield* this.eval(e.value);
        if (e.op !== "=") {
          const old = num(yield* this.eval(e.target), e.line);
          v = binop(e.op.slice(0, -1), old, num(v, e.line), e.line);
        }
        yield* this.store(e.target, v);
        return v;
      }
    }
  }

  private *store(target: Expr, v: Val): Gen<void> {
    switch (target.k) {
      case "id": {
        const hit = this.lookup(target.name);
        if (!hit) {
          if (target.name in PERIPHERAL_BY_NAME) throw new RuntimeError(target.line, `Write to a register, such as ${target.name}->ODR, not to ${target.name} itself`);
          throw new RuntimeError(target.line, `'${target.name}' is not declared`);
        }
        hit.v = v;
        return;
      }
      case "reg": {
        const idx = target.index ? num(yield* this.eval(target.index), target.line) : undefined;
        // An array stored in a register (DMA1_Stream3->M0AR = (uint32_t)buf) becomes its RAM address.
        const val = !isNum(v) && v.t === "arr" ? this.mcu.addressOf(v) : num(v, target.line);
        this.regWrite(target.periph, target.reg, val, idx, target.line, target.width);
        return;
      }
      case "member": {
        const obj = yield* this.objectFor(target.obj);
        obj.f[target.name] = v;
        return;
      }
      case "index": {
        const arr = yield* this.eval(target.obj);
        const i = num(yield* this.eval(target.index), target.line);
        if (isNum(arr) || arr.t !== "arr") throw new RuntimeError(target.line, "Indexing something that is not an array");
        if (i < 0 || i >= arr.a.length) throw new RuntimeError(target.line, `Index ${i} is outside the array (size ${arr.a.length})`);
        arr.a[i] = num(v, target.line);
        return;
      }
      default:
        throw new RuntimeError(target.line, "Cannot assign to this expression");
    }
  }

  /** The struct an expression names, created on first member write (huart.Init.BaudRate = ...). */
  private *objectFor(e: Expr): Gen<ObjVal> {
    if (e.k === "id") {
      const hit = this.lookup(e.name);
      if (!hit) throw new RuntimeError(e.line, `'${e.name}' is not declared`);
      if (isNum(hit.v)) hit.v = { t: "obj", f: {} };
      if (isNum(hit.v) || hit.v.t !== "obj") throw new RuntimeError(e.line, `'${e.name}' is not a struct`);
      return hit.v;
    }
    if (e.k === "member") {
      const parent = yield* this.objectFor(e.obj);
      let child = parent.f[e.name];
      if (child === undefined || isNum(child)) parent.f[e.name] = child = { t: "obj", f: {} };
      if (isNum(child) || child.t !== "obj") throw new RuntimeError(e.line, `'${e.name}' is not a struct`);
      return child;
    }
    throw new RuntimeError(e.line, "Expected a struct variable");
  }

  regRead(periph: string, reg: string, idx: number | undefined, line: number, width?: 8 | 16): number {
    try {
      return this.mcu.read(periph, reg, idx, width);
    } catch (err) {
      throw new RuntimeError(line, (err as Error).message);
    }
  }

  regWrite(periph: string, reg: string, value: number, idx: number | undefined, line: number, width?: 8 | 16) {
    try {
      this.mcu.write(periph, reg, value, idx, width);
    } catch (err) {
      throw new RuntimeError(line, (err as Error).message);
    }
  }

  // ---------- FreeRTOS ----------

  /** Write v through a pointer argument like &value. */
  private *storeTo(p: Expr | undefined, v: number): Gen<void> {
    if (!p || (p.k === "num" && p.v === 0) || (p.k === "id" && p.name === "NULL")) return;
    if (p.k !== "addr") throw new RuntimeError(p.line, "Pass the address of a variable here, for example &value");
    yield* this.eval({ k: "assign", op: "=", target: p.e, value: { k: "num", v, line: p.line }, line: p.line });
  }

  /** Read the value a pointer argument like &value points at. */
  private *loadFrom(p: Expr | undefined, line: number): Gen<number> {
    if (!p) throw new RuntimeError(line, "Missing argument");
    return num(yield* this.eval(p.k === "addr" ? p.e : p), line);
  }

  private notInIsr(name: string, line: number) {
    if (this.inIsr) throw new RuntimeError(line, `${name}() can block, so it must not be called in an interrupt handler. Use the FromISR version (for example xQueueSendFromISR).`);
  }

  private needsScheduler(name: string, line: number) {
    if (!this.rtos.started) throw new RuntimeError(line, `${name}() was called before vTaskStartScheduler(). Call it from inside a task.`);
  }

  /** Block the calling task until ready() is true or the timeout runs out. Returns true if ready() won. */
  private *blockUntil(ready: () => boolean, ticks: number, why: string): Gen<boolean> {
    const until = ticks >= 0xffffffff ? Infinity : this.mcu.now + ticks;
    while (!ready()) {
      if (this.mcu.now >= until) return false;
      yield { block: { until, ready, why } };
    }
    return true;
  }

  private *rtosCall(e: Extract<Expr, { k: "call" }>): Gen<Val | undefined> {
    const k = this.rtos;
    const a = e.args;
    const n = function* (this: Runtime, i: number): Gen<number> { return a[i] ? num(yield* this.eval(a[i]), e.line) : 0; }.bind(this);
    switch (e.name) {
      case "pdMS_TO_TICKS": return yield* n(0);
      case "xTaskCreate": {
        const f = a[0];
        if (!f || f.k !== "id" || !this.program.funcs.has(f.name)) throw new RuntimeError(e.line, "xTaskCreate's first argument must be the name of a task function, for example xTaskCreate(blink_task, \"blink\", 128, NULL, 1, NULL)");
        const nameV = a[1] ? yield* this.eval(a[1]) : 0;
        const name = !isNum(nameV) && nameV.t === "arr" ? String.fromCharCode(...nameV.a.filter((c) => c !== 0)) : f.name;
        const param = yield* n(3);
        const prio = yield* n(4);
        if (prio >= RTOS_CONSTANTS.configMAX_PRIORITIES) throw new RuntimeError(e.line, `Priority ${prio} is too high: configMAX_PRIORITIES is ${RTOS_CONSTANTS.configMAX_PRIORITIES}, so use 0 to ${RTOS_CONSTANTS.configMAX_PRIORITIES - 1}.`);
        const t = k.createTask(f.name, name, prio, param);
        yield* this.storeTo(a[5], t.handle);
        return 1;
      }
      case "vTaskStartScheduler":
        if (!k.tasks.length) throw new RuntimeError(e.line, "vTaskStartScheduler() with no tasks: create at least one with xTaskCreate first.");
        yield { start: true };
        return 0; // never reached: main does not continue once the scheduler runs
      case "vTaskDelay": {
        const ticks = yield* n(0);
        this.notInIsr("vTaskDelay", e.line); this.needsScheduler("vTaskDelay", e.line);
        yield* this.blockUntil(() => false, ticks, `delay ${ticks} ms`);
        return 0;
      }
      case "vTaskDelayUntil": case "xTaskDelayUntil": {
        this.notInIsr(e.name, e.line); this.needsScheduler(e.name, e.line);
        const last = yield* this.loadFrom(a[0], e.line);
        const period = yield* n(1);
        const next = last + period;
        yield* this.storeTo(a[0], next);
        if (next > this.mcu.now) yield* this.blockUntil(() => false, next - this.mcu.now, `delay until ${next}`);
        return 1;
      }
      case "taskYIELD": case "portYIELD":
        if (!this.inIsr) yield { yieldTask: true };
        return 0;
      case "portYIELD_FROM_ISR": case "portEND_SWITCHING_ISR":
        if (a[0]) yield* this.eval(a[0]);
        return 0;
      case "xTaskGetTickCount": case "xTaskGetTickCountFromISR":
        return Math.floor(this.mcu.now);
      case "vTaskDelete": {
        const h = yield* n(0);
        const t = k.task(h);
        if (!t) throw new RuntimeError(e.line, "vTaskDelete: unknown task handle");
        t.state = "deleted";
        if (t === k.current && !this.inIsr) yield { yieldTask: true };
        return 0;
      }
      case "vTaskSuspend": case "vTaskResume": {
        const h = yield* n(0);
        const t = k.task(h);
        if (!t) throw new RuntimeError(e.line, `${e.name}: unknown task handle`);
        if (e.name === "vTaskSuspend") { t.state = "suspended"; if (t === k.current && !this.inIsr) yield { yieldTask: true }; }
        else if (t.state === "suspended") t.state = "ready";
        return 0;
      }
      case "vTaskPrioritySet": {
        const h = yield* n(0); const p = yield* n(1);
        const t = k.task(h);
        if (!t) throw new RuntimeError(e.line, "vTaskPrioritySet: unknown task handle");
        t.base = t.prio = p;
        if (!this.inIsr) yield { yieldTask: true };
        return 0;
      }
      case "uxTaskPriorityGet": {
        const t = k.task(yield* n(0));
        return t ? t.prio : 0;
      }
      case "xQueueCreate":
        return k.createQueue(yield* n(0));
      case "xQueueSend": case "xQueueSendToBack": case "xQueueSendToFront": case "xQueueSendFromISR": case "xQueueSendToBackFromISR": {
        const q = k.queue(yield* n(0));
        if (!q) throw new RuntimeError(e.line, `${e.name}: that queue was never created (did xQueueCreate run first?)`);
        const v = yield* this.loadFrom(a[1], e.line);
        const fromIsr = e.name.endsWith("FromISR");
        if (!fromIsr) this.notInIsr(e.name, e.line);
        if (fromIsr && !this.inIsr) throw new RuntimeError(e.line, `${e.name}() is only for interrupt handlers. In a task use xQueueSend().`);
        const ticks = fromIsr ? 0 : yield* n(2);
        const room = () => q.items.length < q.len;
        if (!room()) {
          q.full++;
          if (fromIsr || !(yield* this.blockUntil(room, ticks, "queue full"))) return 0;
        }
        if (e.name === "xQueueSendToFront") q.items.unshift(u32(v)); else q.items.push(u32(v));
        q.sent++;
        if (fromIsr) yield* this.storeTo(a[2], 1);
        return 1;
      }
      case "xQueueReceive": case "xQueuePeek": case "xQueueReceiveFromISR": {
        const q = k.queue(yield* n(0));
        if (!q) throw new RuntimeError(e.line, `${e.name}: that queue was never created (did xQueueCreate run first?)`);
        const fromIsr = e.name.endsWith("FromISR");
        if (!fromIsr) { this.notInIsr(e.name, e.line); this.needsScheduler(e.name, e.line); }
        const ticks = fromIsr ? 0 : yield* n(2);
        const has = () => q.items.length > 0;
        if (!has() && (fromIsr || !(yield* this.blockUntil(has, ticks, "waiting for queue")))) return 0;
        const v = e.name === "xQueuePeek" ? q.items[0] : q.items.shift()!;
        yield* this.storeTo(a[1], v);
        return 1;
      }
      case "uxQueueMessagesWaiting": case "uxQueueMessagesWaitingFromISR": {
        const q = k.queue(yield* n(0));
        return q ? q.items.length : 0;
      }
      case "uxQueueSpacesAvailable": {
        const q = k.queue(yield* n(0));
        return q ? q.len - q.items.length : 0;
      }
      case "xSemaphoreCreateBinary": return k.createSem("binary", 1, 0);
      case "xSemaphoreCreateMutex": return k.createSem("mutex", 1, 1);
      case "xSemaphoreCreateCounting": { const max = yield* n(0); const init = yield* n(1); return k.createSem("counting", max, init); }
      case "xSemaphoreTake": {
        const s = k.sem(yield* n(0));
        if (!s) throw new RuntimeError(e.line, "xSemaphoreTake: that semaphore was never created");
        this.notInIsr("xSemaphoreTake", e.line); this.needsScheduler("xSemaphoreTake", e.line);
        const ticks = yield* n(1);
        const me = k.current!;
        if (s.kind === "mutex" && s.holder === me) throw new RuntimeError(e.line, `Task "${me.name}" tried to take a mutex it already holds: that's a deadlock with itself. Give it back first, or use a recursive mutex.`);
        const free = () => s.count > 0;
        if (!free()) {
          k.inherit(s, me);
          if (!(yield* this.blockUntil(free, ticks, s.kind === "mutex" ? `waiting for mutex (held by ${s.holder?.name ?? "?"})` : "waiting for semaphore"))) return 0;
        }
        s.count--;
        if (s.kind === "mutex") s.holder = me;
        return 1;
      }
      case "xSemaphoreGive": case "xSemaphoreGiveFromISR": {
        const s = k.sem(yield* n(0));
        if (!s) throw new RuntimeError(e.line, `${e.name}: that semaphore was never created`);
        const fromIsr = e.name.endsWith("FromISR");
        if (fromIsr && !this.inIsr) throw new RuntimeError(e.line, "xSemaphoreGiveFromISR() is only for interrupt handlers. In a task use xSemaphoreGive().");
        if (!fromIsr) this.notInIsr("xSemaphoreGive", e.line);
        if (s.kind === "mutex") {
          if (s.holder !== k.current) throw new RuntimeError(e.line, "Only the task that took a mutex may give it back.");
          if (s.holder) s.holder.prio = s.holder.base;   // inherited priority ends here
          s.holder = null;
        }
        if (s.count >= s.max) return 0;
        s.count++;
        if (fromIsr) yield* this.storeTo(a[1], 1);
        else yield { yieldTask: true };          // a more important waiter may run now
        return 1;
      }
      case "uxSemaphoreGetCount": {
        const s = k.sem(yield* n(0));
        return s ? s.count : 0;
      }
    }
    return undefined;
  }

  private *evalCall(e: Extract<Expr, { k: "call" }>): Gen<Val> {
    if (!this.program.funcs.has(e.name)) {
      const r = yield* this.rtosCall(e);
      if (r !== undefined) return r;
    }
    const args: Val[] = [];
    for (const a of e.args) args.push(yield* this.eval(a));
    const user = this.program.funcs.get(e.name);
    if (user) return yield* this.call(user, args);
    const n = (i: number) => num(args[i] ?? 0, e.line);
    switch (e.name) {
      case "delay_ms":
      case "HAL_Delay":
        yield { delay: Math.max(0, n(0)) };
        return 0;
      case "NVIC_EnableIRQ": {
        const irq = n(0);
        this.regWrite("NVIC", "ISER", 1 << (irq & 31), irq >> 5, e.line);
        return 0;
      }
      case "NVIC_DisableIRQ": {
        const irq = n(0);
        this.regWrite("NVIC", "ICER", 1 << (irq & 31), irq >> 5, e.line);
        return 0;
      }
      case "NVIC_SetPriority":
      case "__NOP":
      case "__DSB":
      case "__ISB":
        return 0;
      case "__enable_irq":
        this.irqEnabled = true;
        return 0;
      case "__disable_irq":
        this.irqEnabled = false;
        return 0;
      case "__WFI":
        yield { delay: 0.01 };
        return 0;
      case "HAL_GetTick":
      case "millis":
        return Math.floor(this.mcu.now);
      case "strcmp":
      case "strncmp": {
        const a = args[0];
        const b = args[1];
        if (isNum(a) || a.t !== "arr" || isNum(b) || b.t !== "arr") throw new RuntimeError(e.line, `${e.name}() needs two strings`);
        const lim = e.name === "strncmp" ? n(2) : Infinity;
        for (let i = 0; i < lim; i++) {
          const x = num(a.a[i] ?? 0, e.line) & 0xff;
          const y = num(b.a[i] ?? 0, e.line) & 0xff;
          if (x !== y) return x < y ? -1 : 1;
          if (x === 0) return 0;
        }
        return 0;
      }
      case "__sizeof": {
        const v = args[0];
        if (isNum(v)) return 4;
        if (v.t === "arr") return v.a.length * (v.w ?? 4);
        return 4;
      }
      case "strlen": {
        const a = args[0];
        if (isNum(a) || a.t !== "arr") throw new RuntimeError(e.line, "strlen() needs a string");
        const z = a.a.indexOf(0);
        return z < 0 ? a.a.length : z;
      }
    }
    const hal = halBuiltin(e.name);
    if (hal) return yield* hal(this, args, e.line);
    throw new RuntimeError(e.line, `Function '${e.name}' is not defined`);
  }
}

function binop(op: string, a: number, b: number, line: number): number {
  switch (op) {
    case "+": return a + b;
    case "-": return a - b;
    case "*": return a * b;
    case "/":
      if (b === 0) throw new RuntimeError(line, "Division by zero");
      return Math.trunc(a / b);
    case "%":
      if (b === 0) throw new RuntimeError(line, "Division by zero");
      return a % b;
    case "&": return u32(a & b);
    case "|": return u32(a | b);
    case "^": return u32(a ^ b);
    case "<<": return u32(a << b);
    case ">>": return a >>> b;
    case "<": return a < b ? 1 : 0;
    case "<=": return a <= b ? 1 : 0;
    case ">": return a > b ? 1 : 0;
    case ">=": return a >= b ? 1 : 0;
    case "==": return a === b ? 1 : 0;
    case "!=": return a !== b ? 1 : 0;
  }
  throw new RuntimeError(line, `Unknown operator ${op}`);
}

// ---------- the scheduler ----------

export type RunState = "idle" | "running" | "done" | "error";

export const OP_MS = 0.001; // each simulated step costs about 1 microsecond

export class Runner {
  mcu = new Mcu();
  rt: Runtime | null = null;
  state: RunState = "idle";
  error: string | null = null;
  errorLine = 0;
  private main: Gen<Val> | null = null;
  private isr: Gen<Val> | null = null;
  private mainWait = 0;
  private isrWait = 0;
  private stormCount = 0;
  isrCount = 0;
  /** True once main() has called vTaskStartScheduler(). */
  rtosMode = false;
  private ctxs = new Map<RtosTask, { gen: Gen<Val>; scopes: Map<string, { v: Val }>[]; busyUntil: number }>();

  /** Run one step of whichever FreeRTOS task should have the CPU now. Returns the ops used. */
  private stepTask(target: number): number {
    const rt = this.rt!;
    const k = rt.rtos;
    const now = this.mcu.now;
    const t = k.pick(now);
    if (t !== k.current) k.switchTo(t, now);
    this.stormCount = 0;
    if (!t) {
      // Idle: sleep until the next task wakes up or the hardware does something.
      let wake = Math.min(target, this.mcu.nextEvent());
      for (const x of k.tasks) if (x.wait && x.wait.until < wake) wake = x.wait.until;
      this.mcu.advance(Math.max(wake, now + OP_MS));
      k.mark("idle", this.mcu.now);
      return 0;
    }
    let c = this.ctxs.get(t);
    if (!c) {
      const fn = rt.program.funcs.get(t.fn)!;
      const saved = rt.scopes;
      rt.scopes = [];
      const gen: Gen<Val> = (function* () { return yield* rt.call(fn, [t.param]); })();
      rt.scopes = saved;
      c = { gen, scopes: [], busyUntil: 0 };
      this.ctxs.set(t, c);
    }
    if (c.busyUntil > now) {
      // HAL_Delay inside a task: it spins on the CPU, so only higher priorities (or its time slice ending) stop it.
      const end = Math.min(c.busyUntil, target, this.mcu.nextEvent(), Math.floor(now) + 1);
      t.cpuMs += end - now;
      this.mcu.advance(end);
      k.mark(t.name, this.mcu.now);
      return 0;
    }
    rt.scopes = c.scopes;
    const r = c.gen.next();
    c.scopes = rt.scopes;
    this.mcu.advance(this.mcu.now + OP_MS);
    t.cpuMs += OP_MS;
    k.mark(t.name, this.mcu.now);
    if (r.done) {
      const fn = rt.program.funcs.get(t.fn)!;
      throw new RuntimeError(fn.line, `Task "${t.name}" returned from ${t.fn}(). A FreeRTOS task must never return: loop forever with for (;;) or while (1), or end it with vTaskDelete(NULL).`);
    }
    const v = r.value;
    if (v && "block" in v) { t.wait = v.block; t.state = "blocked"; }
    else if (v && "yieldTask" in v) k.expireSlice();
    else if (v && "delay" in v) {
      c.busyUntil = this.mcu.now + v.delay;
      this.mcu.note("rtos-hal-delay", "warn", `HAL_Delay / delay_ms in task "${t.name}" keeps the CPU busy, so lower-priority tasks can't run meanwhile. In a task use vTaskDelay().`);
    }
    return 1;
  }

  load(src: string): boolean {
    this.mcu.reset();
    this.isr = null;
    this.main = null;
    this.mainWait = this.isrWait = 0;
    this.stormCount = 0;
    this.isrCount = 0;
    this.rtosMode = false;
    this.ctxs.clear();
    this.error = null;
    this.errorLine = 0;
    try {
      const program = Runtime.compile(src);
      const mainFn = program.funcs.get("main");
      if (!mainFn) throw new CompileError(1, "No main() function found");
      const rt = new Runtime(program, this.mcu);
      this.rt = rt;
      this.main = (function* () {
        yield* rt.init();
        return yield* rt.call(mainFn, []);
      })();
      this.state = "running";
      return true;
    } catch (err) {
      this.fail(err);
      return false;
    }
  }

  private fail(err: unknown) {
    this.state = "error";
    const e = err as Error & { line?: number };
    this.error = e.message;
    this.errorLine = e.line ?? this.rt?.line ?? 0;
  }

  get currentLine() {
    return this.rt?.line ?? 0;
  }

  /** Run until simulated time has moved forward by `ms`. */
  step(ms: number, maxOps = 60000) {
    if (this.state !== "running" || !this.main || !this.rt) return;
    const rt = this.rt;
    const target = this.mcu.now + ms;
    let ops = 0;
    try {
      while (this.state === "running" && this.mcu.now < target && ops < maxOps) {
        if (!this.isr && rt.irqEnabled) {
          const irq = this.mcu.pendingIrq();
          if (irq >= 0) {
            const name = IRQ_HANDLER[irq];
            const handler = rt.program.funcs.get(name);
            if (!handler) {
              throw new RuntimeError(0, `Interrupt ${irq} fired but there is no ${name}() in your code. On a real chip the CPU jumps to Default_Handler and hangs.`);
            }
            if (++this.stormCount > 500) {
              throw new RuntimeError(handler.line, `${name} keeps firing without main() getting a turn. The pending flag is probably never cleared (for EXTI write 1 to EXTI->PR, for a timer write 0 to TIMx->SR bit UIF, for the ADC read ADC1->DR).`);
            }
            this.isrCount++;
            this.isr = (function* () {
              rt.inIsr = true;
              try {
                return yield* rt.call(handler, []);
              } finally {
                rt.inIsr = false;
              }
            })();
            this.mcu.source = name;
          }
        }
        if (this.isr) {
          if (this.isrWait > this.mcu.now) {
            this.mcu.advance(Math.min(this.isrWait, target, this.mcu.nextEvent()));
            continue;
          }
          if (this.rtosMode) rt.rtos.mark("ISR", this.mcu.now);
          const r = this.isr.next();
          ops++;
          this.mcu.advance(this.mcu.now + OP_MS);
          if (this.rtosMode) rt.rtos.mark("ISR", this.mcu.now);
          if (r.done) this.isr = null;
          else if (r.value && "delay" in r.value) {
            this.isrWait = this.mcu.now + r.value.delay;
            this.mcu.note("isr-delay", "warn", "A delay inside an interrupt handler blocks the whole program. Keep handlers short.");
          }
          continue;
        }
        if (this.rtosMode) { ops += this.stepTask(target); continue; }
        if (this.mainWait > this.mcu.now) {
          // Nothing is pending and main is only sleeping (HAL_Delay): that's not a storm.
          this.stormCount = 0;
          this.mcu.advance(Math.min(this.mainWait, target, this.mcu.nextEvent()));
          continue;
        }
        const r = this.main.next();
        ops++;
        this.mcu.advance(this.mcu.now + OP_MS);
        this.stormCount = 0;
        if (r.done) {
          this.state = "done";
          this.mcu.note("main-returned", "info", "main() returned. Firmware normally ends in while (1) so the chip keeps running.");
        } else if (r.value && "delay" in r.value) {
          this.mainWait = this.mcu.now + r.value.delay;
        } else if (r.value && "start" in r.value) {
          this.rtosMode = true;
          rt.rtos.started = true;
        }
      }
    } catch (err) {
      this.fail(err);
    }
  }
}
