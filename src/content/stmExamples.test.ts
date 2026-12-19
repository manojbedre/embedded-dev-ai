import { describe, expect, it } from "vitest";
import { Runner } from "@/sim/runtime";
import { LESSONS } from "./lessons";
import { STM_EXTRAS, makeTester } from "./stmExamples";

describe("STM32 worked examples", () => {
  it("every lesson has examples, a quick reference and troubleshooting", () => {
    for (const l of LESSONS) {
      const x = STM_EXTRAS[l.slug];
      expect(x, l.slug).toBeTruthy();
      expect(x.examples.length, l.slug).toBeGreaterThanOrEqual(2);
      expect(x.quickRef.length, l.slug).toBeGreaterThan(2);
      expect(x.troubleshoot.length, l.slug).toBeGreaterThan(2);
    }
  });
  for (const [slug, x] of Object.entries(STM_EXTRAS)) {
    x.examples.forEach((ex, i) => {
      it(`${slug} ${i + 1}: ${ex.title}`, () => {
        const r = new Runner();
        const ok = r.load(ex.code);
        expect(r.error, r.error ?? "").toBeNull();
        expect(ok).toBe(true);
        if (ex.check) expect(ex.check(makeTester(r)), r.error ?? "").toBe(true);
        else { makeTester(r).run(200); }
      });
    });
  }
});
