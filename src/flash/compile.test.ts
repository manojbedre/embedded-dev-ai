import { describe, expect, it } from "vitest";
import { compileForFlash, FLASH_BASE } from "./compile";
import { LESSONS } from "@/content/lessons";
import { PROJECTS } from "@/advanced/projects";
import { generateInit } from "@/advanced/config";

const word = (b: Uint8Array, i: number) => new DataView(b.buffer).getUint32(i * 4, true);

describe("flash compiler", () => {
  it("builds the interrupt lesson with the handler in the EXTI15_10 slot", () => {
    const img = compileForFlash(LESSONS.find((l) => l.slug === "exti-interrupt")!.solution);
    expect(word(img.bin, 0)).toBe(0x20080000);
    const handler = img.symbols.find((s) => s.name === "EXTI15_10_IRQHandler")!;
    expect(word(img.bin, 16 + 40)).toBe(handler.addr | 1);
    expect(word(img.bin, 1)).toBe(img.symbols.find((s) => s.name === "Reset_Handler")!.addr | 1);
    expect(word(img.bin, 16 + 39) & ~1).toBeGreaterThan(FLASH_BASE); // unused IRQs go to the fault trap
  });

  it("builds every register-level lesson", () => {
    for (const l of LESSONS) expect(() => compileForFlash(l.solution), l.slug).not.toThrow();
  });

  it("reports unsupported HAL calls with a line number", () => {
    expect(() => compileForFlash(`int main(void) {\n  HAL_Init();\n  while (1) {}\n}`)).toThrow(/Line 2: HAL_Init\(\) can't be flashed yet/);
  });

  it("rejects handler names the board doesn't have", () => {
    expect(() => compileForFlash(`void EXTI13_IRQHandler(void) {}\nint main(void) { while (1) {} }`)).toThrow(/not an interrupt this board knows/);
  });

  it("reports which Advanced projects can be flashed", () => {
    const res = PROJECTS.map((p) => {
      try { compileForFlash(`${generateInit(p.solutionConfig, p.solution)}\n${p.solution}`); return `${p.slug}: ok`; } catch (e) { return `${p.slug}: ${(e as Error).message}`; }
    });
    expect(res).toEqual(PROJECTS.map((p) => `${p.slug}: ok`));
  });

  it("links the live-view monitor, sharing USART3 with programs that use it", () => {
    const lesson = (slug: string) => LESSONS.find((l) => l.slug === slug)!.solution;
    expect(compileForFlash(lesson("exti-interrupt")).monitor).toBe(true);
    expect(compileForFlash(lesson("exti-interrupt")).sharedUart).toBe(false);
    const uart = compileForFlash(lesson("uart-hello"));
    expect([uart.monitor, uart.sharedUart]).toEqual([true, true]);
    for (const p of PROJECTS) {
      const img = compileForFlash(`${generateInit(p.solutionConfig, p.solution)}\n${p.solution}`);
      expect([p.slug, img.monitor, img.sharedUart]).toEqual([p.slug, true, true]);
    }
    expect(compileForFlash(lesson("exti-interrupt"), { monitor: false }).monitor).toBe(false);
    expect(compileForFlash(`void SysTick_Handler(void) {}\nint main(void) { while (1) {} }`).monitor).toBe(false);
    expect(() => compileForFlash(`void __eda_monitor(void) {}\nint main(void) { while (1) {} }`)).toThrow(/reserved/);
  });
});
