// A small CPU scheduler simulator for the scheduling lesson. One CPU, time in ticks (think ms).
// It is a teaching model: the shapes match the real algorithms, the numbers are simplified.

export type Algo = "fcfs" | "rr" | "priority" | "cfs";

export interface SimTask {
  name: string;
  /** When it becomes ready to run. */
  arrival: number;
  /** How much CPU time it needs in total. */
  burst: number;
  /** For "priority": smaller number = more important (like Linux nice). For "cfs": the nice value, -20..19. */
  nice: number;
  /** Real-time task (SCHED_FIFO): always runs before normal tasks, and is not time-sliced. */
  rt?: boolean;
  /** Real-time priority 1..99, higher runs first. */
  rtPrio?: number;
}

export interface Slice { task: string; start: number; end: number }

export interface SimResult {
  slices: Slice[];
  /** Per task: when it finished, turnaround (finish - arrival), waiting (turnaround - burst), response (first run - arrival). */
  stats: Record<string, { finish: number; turnaround: number; waiting: number; response: number }>;
  contextSwitches: number;
  avgWaiting: number;
  avgTurnaround: number;
}

/** CFS weight for a nice value: each step is about 25% more or less CPU (the kernel's table follows 1.25^nice). */
export const niceWeight = (nice: number) => Math.round(1024 / 1.25 ** Math.max(-20, Math.min(19, nice)));

export function simulate(tasks: SimTask[], algo: Algo, quantum = 2): SimResult {
  const left = new Map(tasks.map((t) => [t.name, t.burst]));
  const first = new Map<string, number>();
  const finish = new Map<string, number>();
  const vr = new Map(tasks.map((t) => [t.name, 0]));
  const slices: Slice[] = [];
  const rrQueue: string[] = [];
  const queued = new Set<string>();
  let t = 0, cur: string | null = null, sliceLeft = 0;
  const byName = new Map(tasks.map((x) => [x.name, x]));
  const order = new Map(tasks.map((x, i) => [x.name, i]));
  const total = tasks.reduce((s, x) => s + x.burst, 0);
  const ready = () => tasks.filter((x) => x.arrival <= t && (left.get(x.name) ?? 0) > 0);

  const pickCfs = (cands: SimTask[]) => {
    // New arrivals start at the smallest vruntime among the running set, so they can't starve others.
    const minV = Math.min(...cands.map((c) => vr.get(c.name)!).filter((v) => v > 0), Infinity);
    for (const c of cands) if (vr.get(c.name) === 0 && first.get(c.name) === undefined && Number.isFinite(minV)) vr.set(c.name, minV);
    return cands.slice().sort((a, b) => vr.get(a.name)! - vr.get(b.name)! || order.get(a.name)! - order.get(b.name)!)[0];
  };

  let guard = 0;
  while ([...left.values()].some((v) => v > 0) && guard++ < 100000) {
    const r = ready();
    for (const x of r) if (!queued.has(x.name) && x.name !== cur) { rrQueue.push(x.name); queued.add(x.name); }
    if (!r.length) { t++; cur = null; continue; }

    const rts = r.filter((x) => x.rt);
    let next: string;
    if (rts.length) {
      // SCHED_FIFO: highest real-time priority runs until it finishes; it preempts any normal task.
      next = rts.sort((a, b) => (b.rtPrio ?? 50) - (a.rtPrio ?? 50) || order.get(a.name)! - order.get(b.name)!)[0].name;
    } else if (algo === "fcfs") {
      next = cur && (left.get(cur) ?? 0) > 0 && !byName.get(cur)!.rt ? cur : r.slice().sort((a, b) => a.arrival - b.arrival || order.get(a.name)! - order.get(b.name)!)[0].name;
    } else if (algo === "priority") {
      // Preemptive: the most important ready task always runs.
      next = r.filter((x) => !x.rt).sort((a, b) => a.nice - b.nice || a.arrival - b.arrival || order.get(a.name)! - order.get(b.name)!)[0].name;
    } else if (algo === "rr") {
      if (cur && (left.get(cur) ?? 0) > 0 && sliceLeft > 0 && !byName.get(cur)!.rt) next = cur;
      else {
        if (cur && (left.get(cur) ?? 0) > 0) { rrQueue.push(cur); queued.add(cur); }
        let n: string | undefined;
        while ((n = rrQueue.shift()) !== undefined) { queued.delete(n); if ((left.get(n) ?? 0) > 0 && byName.get(n)!.arrival <= t && !byName.get(n)!.rt) break; }
        next = n ?? r[0].name;
        sliceLeft = quantum;
      }
    } else {
      const normal = r.filter((x) => !x.rt);
      if (cur && (left.get(cur) ?? 0) > 0 && sliceLeft > 0 && !byName.get(cur)!.rt) next = cur;
      else {
        const pick = pickCfs(normal);
        next = pick.name;
        // Time slice: a 6-tick "target latency" shared by weight, at least 1 tick.
        const w = normal.reduce((s, x) => s + niceWeight(x.nice), 0);
        sliceLeft = Math.max(1, Math.round((6 * niceWeight(pick.nice)) / w));
      }
    }
    if (first.get(next) === undefined) first.set(next, t);
    const last = slices[slices.length - 1];
    if (last && last.task === next && last.end === t) last.end = t + 1;
    else slices.push({ task: next, start: t, end: t + 1 });
    left.set(next, left.get(next)! - 1);
    vr.set(next, vr.get(next)! + 1024 / niceWeight(byName.get(next)!.nice));
    if (cur !== next && algo === "rr" && !byName.get(next)!.rt) { /* slice already reset above */ }
    sliceLeft--;
    cur = next;
    t++;
    if (left.get(next) === 0) { finish.set(next, t); sliceLeft = 0; }
    if (t > total + Math.max(0, ...tasks.map((x) => x.arrival)) + 1) break;
  }

  const stats: SimResult["stats"] = {};
  for (const x of tasks) {
    const f = finish.get(x.name) ?? t;
    stats[x.name] = { finish: f, turnaround: f - x.arrival, waiting: f - x.arrival - x.burst, response: (first.get(x.name) ?? f) - x.arrival };
  }
  const switches = slices.reduce((n, s, i) => n + (i > 0 && (slices[i - 1].task !== s.task || slices[i - 1].end !== s.start) ? 1 : 0), 0);
  const vals = Object.values(stats);
  return {
    slices, stats, contextSwitches: switches,
    avgWaiting: vals.reduce((s, v) => s + v.waiting, 0) / vals.length,
    avgTurnaround: vals.reduce((s, v) => s + v.turnaround, 0) / vals.length,
  };
}

/** How much CPU each task got in a window, for comparing nice values. */
export function cpuShare(res: SimResult, upTo: number): Record<string, number> {
  const out: Record<string, number> = {};
  for (const s of res.slices) { const e = Math.min(s.end, upTo); if (e > s.start) out[s.task] = (out[s.task] ?? 0) + e - s.start; }
  return out;
}
