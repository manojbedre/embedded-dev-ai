import { describe, expect, it } from "vitest";
import { cpuShare, niceWeight, simulate, type SimTask } from "./scheduler";

const T = (name: string, arrival: number, burst: number, nice = 0, rt = false): SimTask => ({ name, arrival, burst, nice, rt, rtPrio: 50 });
const seq = (r: ReturnType<typeof simulate>) => r.slices.map((s) => `${s.task}${s.start}-${s.end}`).join(" ");

describe("scheduler simulator", () => {
  const classic = [T("A", 0, 5), T("B", 1, 3), T("C", 2, 1)];
  it("FCFS runs in arrival order without preemption", () => {
    const r = simulate(classic, "fcfs");
    expect(seq(r)).toBe("A0-5 B5-8 C8-9");
    expect(r.avgWaiting).toBeCloseTo((0 + 4 + 6) / 3);
  });
  it("round robin takes turns with the quantum", () => {
    const r = simulate(classic, "rr", 2);
    expect(seq(r)).toBe("A0-2 B2-4 C4-5 A5-7 B7-8 A8-9");
    expect(r.contextSwitches).toBe(5);
  });
  it("preemptive priority lets the important task in at once", () => {
    const r = simulate([T("low", 0, 4, 10), T("high", 1, 2, -5)], "priority");
    expect(seq(r)).toBe("low0-1 high1-3 low3-6");
  });
  it("CFS gives a nice 0 task much more CPU than a nice 10 task", () => {
    const r = simulate([T("normal", 0, 40, 0), T("nice10", 0, 40, 10)], "cfs");
    const share = cpuShare(r, 30);
    expect(share.normal / (share.nice10 ?? 1)).toBeGreaterThan(4);
    expect(niceWeight(0)).toBe(1024);
  });
  it("SCHED_FIFO preempts normal tasks and is not time-sliced", () => {
    const r = simulate([T("app", 0, 6), T("motor", 2, 3, 0, true), T("ui", 0, 4)], "rr", 2);
    expect(r.slices.find((s) => s.task === "motor")).toEqual({ task: "motor", start: 2, end: 5 });
  });
  it("finishes every task and handles idle gaps", () => {
    const r = simulate([T("a", 0, 1), T("b", 5, 2)], "cfs");
    expect(r.stats.b.finish).toBe(7);
  });
});
