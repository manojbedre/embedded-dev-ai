// A small FreeRTOS model for the simulator: tasks with priorities, a 1 ms tick with
// round-robin time slicing between equal priorities, delays, queues, binary and counting
// semaphores, and mutexes with priority inheritance. The Runner does the switching;
// the builtins in runtime.ts put tasks to sleep by yielding a "block" with a wake-up test.

export const RTOS_TYPES = [
  "TaskHandle_t", "QueueHandle_t", "SemaphoreHandle_t", "BaseType_t", "UBaseType_t", "TickType_t", "TimerHandle_t",
];

export const RTOS_CONSTANTS: Record<string, number> = {
  pdTRUE: 1, pdFALSE: 0, pdPASS: 1, pdFAIL: 0, errQUEUE_FULL: 0, errQUEUE_EMPTY: 0,
  portMAX_DELAY: 0xffffffff, portTICK_PERIOD_MS: 1, configTICK_RATE_HZ: 1000,
  configMAX_PRIORITIES: 8, tskIDLE_PRIORITY: 0, configMINIMAL_STACK_SIZE: 128,
};

export type TaskState = "running" | "ready" | "blocked" | "suspended" | "deleted";

export interface Wait { until: number; ready: () => boolean; why: string }

export interface RtosTask {
  id: number;
  handle: number;
  name: string;
  /** The priority it was given. */
  base: number;
  /** The priority it runs at now (higher while it holds a mutex someone more important wants). */
  prio: number;
  fn: string;
  param: number;
  state: TaskState;
  wait: Wait | null;
  /** Milliseconds of CPU time used, for the run-time stats. */
  cpuMs: number;
  started: boolean;
}

export interface RtosQueue { handle: number; len: number; items: number[]; sent: number; full: number }
export interface RtosSem {
  handle: number;
  kind: "binary" | "counting" | "mutex";
  count: number;
  max: number;
  holder: RtosTask | null;
}

/** One stretch of time a task (or an interrupt, or idle) had the CPU. */
export interface Slice { who: string; from: number; to: number }

export class RtosKernel {
  tasks: RtosTask[] = [];
  queues: RtosQueue[] = [];
  sems: RtosSem[] = [];
  started = false;
  current: RtosTask | null = null;
  trace: Slice[] = [];
  private sliceStart = 0;

  createTask(fn: string, name: string, prio: number, param: number): RtosTask {
    const t: RtosTask = {
      id: this.tasks.length, handle: 0x3000 + this.tasks.length, name, base: prio, prio, fn, param,
      state: "ready", wait: null, cpuMs: 0, started: false,
    };
    this.tasks.push(t);
    return t;
  }

  createQueue(len: number): number {
    const q: RtosQueue = { handle: 0x1000 + this.queues.length, len: Math.max(1, len), items: [], sent: 0, full: 0 };
    this.queues.push(q);
    return q.handle;
  }

  createSem(kind: RtosSem["kind"], max: number, init: number): number {
    const s: RtosSem = { handle: 0x2000 + this.sems.length, kind, count: init, max, holder: null };
    this.sems.push(s);
    return s.handle;
  }

  queue(h: number): RtosQueue | undefined { return this.queues[h - 0x1000]; }
  sem(h: number): RtosSem | undefined { return this.sems[h - 0x2000]; }
  task(h: number): RtosTask | undefined { return h === 0 ? this.current ?? undefined : this.tasks[h - 0x3000]; }

  /** Is the task able to run at time now? Wakes it if its wait is over. */
  runnable(t: RtosTask, now: number): boolean {
    if (t.state === "deleted" || t.state === "suspended") return false;
    if (t.wait) {
      if (now >= t.wait.until || t.wait.ready()) { t.wait = null; t.state = "ready"; }
      else return false;
    }
    return true;
  }

  /** Pick the task to run: the highest priority that can run; equal priorities share the CPU tick by tick. */
  pick(now: number): RtosTask | null {
    let best = -1;
    for (const t of this.tasks) if (this.runnable(t, now) && t.prio > best) best = t.prio;
    if (best < 0) return null;
    const cur = this.current;
    const sameTick = Math.floor(now) === Math.floor(this.sliceStart);
    if (cur && cur.prio === best && this.runnable(cur, now) && sameTick) return cur;
    // Round robin: the next task of the best priority after the current one.
    this.sliceStart = now;
    const n = this.tasks.length;
    const startAt = cur ? cur.id + 1 : 0;
    for (let k = 0; k < n; k++) {
      const t = this.tasks[(startAt + k) % n];
      if (t.prio === best && this.runnable(t, now)) return t;
    }
    return null;
  }

  /** taskYIELD(): let another task of the same priority have the rest of this tick. */
  expireSlice() { this.sliceStart = -1; }

  /** Record who has the CPU from now on. */
  switchTo(t: RtosTask | null, now: number, who?: string) {
    if (this.current && this.current !== t && this.current.state === "running") this.current.state = "ready";
    if (t) t.state = "running";
    this.current = t;
    this.mark(who ?? (t ? t.name : "idle"), now);
  }

  mark(who: string, now: number) {
    const last = this.trace[this.trace.length - 1];
    if (last && last.who === who) { last.to = now; return; }
    if (last) last.to = now;
    this.trace.push({ who, from: now, to: now });
    if (this.trace.length > 4000) this.trace.splice(0, 1000);
  }

  /** Give the mutex holder the waiter's priority while the waiter is blocked on it (priority inheritance). */
  inherit(s: RtosSem, waiter: RtosTask) {
    if (s.kind === "mutex" && s.holder && s.holder.prio < waiter.prio) s.holder.prio = waiter.prio;
  }
}
