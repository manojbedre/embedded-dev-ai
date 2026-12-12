import { describe, expect, it } from "vitest";
import { registerAt, registerInfo } from "./reference";
import { shiftedBits } from "@/components/RegisterRef";
import { PERIPHERALS } from "./registers";

describe("register reference", () => {
  it("finds the register under the caret", () => {
    const line = "  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U; RCC->AHB1ENR |= 2;";
    expect(registerAt(line, 4)).toEqual({ periph: "GPIOB", reg: "MODER", index: undefined });
    expect(registerAt(line, line.indexOf("RCC") + 2)).toEqual({ periph: "RCC", reg: "AHB1ENR", index: undefined });
    expect(registerAt("GPIOD->AFR[1] = 0x77;", 3)).toEqual({ periph: "GPIOD", reg: "AFR", index: 1 });
    expect(registerAt("int x = 3;", 2)).toBeNull();
  });

  it("works out which bits a line shifts to", () => {
    expect([...shiftedBits("GPIOB->MODER |= (1U << 28);")]).toEqual([28]);
    expect([...shiftedBits("GPIOA->MODER |= (3U << (3 * 2));")]).toEqual([6]);
    expect([...shiftedBits("RCC->AHB1ENR |= (1 << 1) | (1 << 2);")].sort()).toEqual([1, 2]);
    expect([...shiftedBits("x = y << n;")]).toEqual([]);
  });

  it("has an explanation and address for every modelled register", () => {
    for (const p of PERIPHERALS) for (const r of p.registers) {
      const info = registerInfo(p.name, r.name, r.count ? 0 : undefined)!;
      expect(info.about.length, `${p.name}->${r.name}`).toBeGreaterThan(20);
      expect(info.section).toMatch(/\(/);
    }
    expect(registerInfo("GPIOB", "MODER")!.address).toBe(0x40020400);
  });
});
