import { describe, expect, it } from "vitest";
import { Runner } from "@/sim/runtime";
import { DEBUG_EXTRAS, DEBUG_LESSONS, DEBUG_THEORY, lineOf } from "./debugLessons";
import { makeTester } from "./stmExamples";

type L = (typeof DEBUG_LESSONS)[number];

/** Play a lesson the way a learner would: use the debugger once, then run, then press B1. */
function play(code: string, lesson: L) {
  const r = new Runner();
  const passed = new Set<string>();
  const check = () => { for (const c of lesson.checks) if (!passed.has(c.id) && c.test(r, code, passed)) passed.add(c.id); };
  const tick = (ms: number) => { for (let t = 0; t < ms; t += 10) { r.step(10, 1e6); check(); } };
  if (lesson.slug === "breakpoints") {
    r.breakpoints.add(lineOf(code, "sum += data[i]"));
    r.load(code);
    tick(50);
    r.breakpoints.clear();
    r.resume();
  } else r.load(code);
  tick(2000);
  r.mcu.setButton(true); tick(400); r.mcu.setButton(false); tick(200);
  return { r, passed };
}

describe.each(DEBUG_LESSONS)("Debugging lesson $slug", (lesson) => {
  it("solution passes every check", () => {
    const { r, passed } = play(lesson.solution, lesson);
    expect(r.error).toBeNull();
    expect([...passed].sort()).toEqual(lesson.checks.map((c) => c.id).sort());
  });
  it("starter doesn't pass everything", () => {
    const { passed } = play(lesson.starter, lesson);
    expect(passed.size).toBeLessThan(lesson.checks.length);
  });
  it("has theory, examples and interview answers", () => {
    expect(DEBUG_THEORY[lesson.slug]).toBeTruthy();
    expect(DEBUG_EXTRAS[lesson.slug].examples.length).toBeGreaterThanOrEqual(4);
    expect(DEBUG_EXTRAS[lesson.slug].interview?.length).toBeGreaterThanOrEqual(3);
  });
  for (const [i, ex] of (DEBUG_EXTRAS[lesson.slug]?.examples ?? []).entries()) {
    it(`example ${i + 1}: ${ex.title}`, () => {
      const r = new Runner();
      r.load(ex.code);
      expect(ex.check!(makeTester(r)), `${r.state} ${r.error ?? ""} ${r.pausedAt}`).toBe(true);
    });
  }
});
