import { describe, expect, it } from "vitest";
import { Runner } from "@/sim/runtime";
import { PROJECTS } from "./projects";
import { generateInit } from "./config";
import { PROJECT_EXTRAS } from "./projectExamples";
import { makeTester } from "@/content/stmExamples";

describe("Advanced worked examples", () => {
  for (const p of PROJECTS) {
    const x = PROJECT_EXTRAS[p.slug];
    it(`${p.slug} has examples, a quick reference and troubleshooting`, () => {
      expect(x).toBeTruthy();
      expect(x.examples.length).toBeGreaterThanOrEqual(2);
    });
    x?.examples.forEach((ex, i) => {
      it(`${p.slug} ${i + 1}: ${ex.title}`, () => {
        const r = new Runner();
        r.load(generateInit(p.solutionConfig, ex.code) + "\n" + ex.code);
        expect(r.error, r.error ?? "").toBeNull();
        expect(ex.check!(makeTester(r)), `${r.error ?? ""}\n${r.mcu.uartOut.slice(-300)}`).toBe(true);
      });
    });
  }
});
