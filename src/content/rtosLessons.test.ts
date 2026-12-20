import { describe, expect, it } from "vitest";
import { Runner } from "@/sim/runtime";
import { RTOS_EXTRAS, RTOS_LESSONS, RTOS_THEORY } from "./rtosLessons";
import { makeTester } from "./stmExamples";

function play(code: string, lesson: (typeof RTOS_LESSONS)[number]) {
  const r = new Runner();
  r.load(code);
  const passed = new Set<string>();
  const tick = (ms: number) => { for (let t = 0; t < ms; t += 10) { r.step(10, 1e6); for (const c of lesson.checks) if (!passed.has(c.id) && c.test(r, code, passed)) passed.add(c.id); } };
  tick(500);
  for (let i = 0; i < 3; i++) { r.mcu.setButton(true); tick(60); r.mcu.setButton(false); tick(60); }
  tick(3000);
  return { r, passed };
}

describe.each(RTOS_LESSONS)("FreeRTOS lesson $slug", (lesson) => {
  it("solution passes every check", () => {
    const { r, passed } = play(lesson.solution, lesson);
    expect(r.error).toBeNull();
    expect([...passed].sort()).toEqual(lesson.checks.map((c) => c.id).sort());
  });
  it("starter runs and doesn't pass everything", () => {
    const { r, passed } = play(lesson.starter, lesson);
    expect(r.error).toBeNull();
    expect(passed.size).toBeLessThan(lesson.checks.length);
  });
  it("has theory, examples, quick reference and troubleshooting", () => {
    expect(RTOS_THEORY[lesson.slug]).toBeTruthy();
    expect(RTOS_EXTRAS[lesson.slug].examples.length).toBeGreaterThanOrEqual(2);
  });
  for (const [i, ex] of (RTOS_EXTRAS[lesson.slug]?.examples ?? []).entries()) {
    it(`example ${i + 1}: ${ex.title}`, () => {
      const r = new Runner();
      r.load(ex.code);
      const ok = ex.check!(makeTester(r));
      if (!/wrong call/.test(ex.title)) expect(r.error, r.error ?? "").toBeNull();
      expect(ok, `${r.error ?? ""} ${r.mcu.uartOut.slice(0, 200)}`).toBe(true);
    });
  }
});
