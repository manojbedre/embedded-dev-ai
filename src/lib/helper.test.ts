import { describe, expect, it } from "vitest";
import { Runner } from "@/sim/runtime";
import { answer, diagnose } from "./helper";
import { LESSONS } from "@/content/lessons";

const ledCode = `int main(void) {
  RCC->AHB1ENR |= (1 << 1);
  GPIOB->ODR |= (1 << 7);
  while (1) { }
}`;

function ran(code: string) {
  const r = new Runner();
  r.load(code);
  r.step(5, 1e5);
  return r;
}

describe("built-in helper", () => {
  it("diagnoses an LED left in input mode", () => {
    const r = ran(ledCode);
    const d = diagnose({ runner: r, code: ledCode }).join("\n");
    expect(d).toMatch(/LD2.*input/);
    expect(answer("why isn't my LED on?", { runner: r, code: ledCode })).toMatch(/MODER/);
  });

  it("spots a clock that is off", () => {
    const code = "int main(void) { GPIOB->MODER |= 1; while (1) { } }";
    expect(diagnose({ runner: ran(code), code }).join("\n")).toMatch(/clock is off|AHB1ENR/);
  });

  it("explains registers by name or PERIPH->REG", () => {
    const r = ran(ledCode);
    expect(answer("what is BSRR", { runner: r, code: ledCode })).toMatch(/GPIOB->BSRR.*bit n\+16/s);
    expect(answer("explain gpioa moder", { runner: r, code: ledCode })).toMatch(/^GPIOA->MODER/);
    expect(answer("explain line 3", { runner: r, code: ledCode })).toMatch(/GPIOB->ODR/);
  });

  it("gives the next missing step as a hint", () => {
    const lesson = LESSONS.find((l) => l.slug === "gpio-output")!;
    const code = "int main(void) {\n  RCC->AHB1ENR |= (1 << 1);\n  while (1) { }\n}";
    const a = answer("hint", { runner: ran(code), code, steps: lesson.steps });
    expect(a).toMatch(/MODER/);
  });

  it("answers concept questions from the glossary", () => {
    const r = ran(ledCode);
    expect(answer("what is pwm duty cycle?", { runner: r, code: ledCode })).toMatch(/PWM/);
    expect(answer("I2C address shift", { runner: r, code: ledCode })).toMatch(/addr << 1/);
    expect(answer("asdf qwerty", { runner: r, code: ledCode })).toMatch(/Try:/);
  });
});
