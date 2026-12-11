import { describe, expect, it } from "vitest";
import { LESSONS } from "./lessons";
import { Runner } from "@/sim/runtime";

function exercise(code: string) {
  const r = new Runner();
  r.load(code);
  const passed = new Set<string>();
  const lesson = (l: (typeof LESSONS)[number]) => {
    for (const c of l.checks) if (!passed.has(c.id) && c.test(r, code, passed)) passed.add(c.id);
  };
  return { r, passed, lesson };
}

describe.each(LESSONS)("lesson $slug", (lesson) => {
  const script = (code: string) => {
    const { r, passed, lesson: check } = exercise(code);
    const tick = (ms: number) => { for (let t = 0; t < ms; t += 10) { r.step(10, 1e6); check(lesson); } };
    tick(1200);
    r.mcu.setButton(true); tick(50);
    r.mcu.setButton(false); tick(50);
    r.mcu.setButton(true); tick(50);
    r.mcu.setButton(false); tick(50);
    return { r, passed };
  };

  it("solution passes every check", () => {
    const { r, passed } = script(lesson.solution);
    expect(r.error).toBeNull();
    expect([...passed].sort()).toEqual(lesson.checks.map((c) => c.id).sort());
  });

  it("HAL version passes every check except registers-only", () => {
    const { r, passed } = script(lesson.hal);
    expect(r.error).toBeNull();
    const want = lesson.checks.map((c) => c.id).filter((id) => id !== "regs" && id !== "bsrr");
    for (const id of want) expect(passed.has(id), id).toBe(true);
  });

  it("starter compiles and runs", () => {
    const { r } = script(lesson.starter);
    expect(r.error).toBeNull();
  });
});
