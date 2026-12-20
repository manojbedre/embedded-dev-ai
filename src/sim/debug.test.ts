import { describe, expect, it } from "vitest";
import { Runner } from "./runtime";
import { decodeCfsr } from "./fault";

function runTo(r: Runner, ms = 200) {
  for (let i = 0; i < 400 && r.state === "running"; i++) r.step(ms / 50);
}

const COUNT = `#include "stm32f7xx.h"
int total = 0;
int add(int a, int b) {
  int s = a + b;
  return s;
}
int main(void) {
  int i = 0;
  while (1) {
    total = add(total, i);
    i++;
  }
}`;

describe("debugger", () => {
  it("stops at a breakpoint and shows the call stack", () => {
    const r = new Runner();
    r.breakpoints.add(4);
    r.load(COUNT);
    runTo(r);
    expect(r.state).toBe("paused");
    expect(r.pausedAt).toBe(4);
    const st = r.callStack();
    expect(st.map((f) => f.fn)).toEqual(["add", "main"]);
    expect(st[0].locals).toEqual([["a", 0], ["b", 0]]);
    expect(st[1].line).toBe(10);
  });

  it("steps over, into and out", () => {
    const r = new Runner();
    r.breakpoints.add(10);
    r.load(COUNT);
    runTo(r);
    expect(r.pausedAt).toBe(10);
    r.breakpoints.clear();
    r.stepOver();
    runTo(r);
    expect(r.state).toBe("paused");
    expect(r.pausedAt).toBe(11);
    r.stepOver(); runTo(r);
    expect(r.pausedAt).toBe(9); // the loop condition, as gdb shows it
    r.stepOver(); runTo(r);
    expect(r.pausedAt).toBe(10);
    r.stepInto(); runTo(r);
    expect(r.pausedAt).toBe(4);
    expect(r.callStack()[0].fn).toBe("add");
    r.stepOut(); runTo(r);
    expect(r.callStack().length).toBe(1);
    expect(r.globals()).toContainEqual(["total", 1]);
  });

  it("continues to the next hit and can pause a running program", () => {
    const r = new Runner();
    r.breakpoints.add(11);
    r.load(COUNT);
    runTo(r);
    const first = r.callStack()[0].locals.find(([k]) => k === "i")![1];
    r.resume(); runTo(r);
    const second = r.callStack()[0].locals.find(([k]) => k === "i")![1];
    expect(second).toBe((first as number) + 1);
    r.breakpoints.clear();
    r.resume();
    r.step(5);
    expect(r.state).toBe("running");
    r.pause();
    r.step(1);
    expect(r.state).toBe("paused");
  });
});

describe("faults", () => {
  it("divide by zero gives 0 unless DIV_0_TRP is on", () => {
    const r = new Runner();
    r.load(`int main(void) { int a = 10; int b = 0; int c = a / b; while (1) { } }`);
    runTo(r, 20);
    expect(r.state).toBe("running");
    expect(r.mcu.notes.some((n) => n.text.includes("divided by zero"))).toBe(true);

    r.load(`#include "stm32f7xx.h"
int main(void) {
  SCB->CCR |= SCB_CCR_DIV_0_TRP_Msk;
  int a = 10; int b = 0;
  int c = a / b;
  while (1) { }
}`);
    runTo(r, 20);
    expect(r.state).toBe("error");
    expect(r.fault?.cause).toBe("DIVBYZERO");
    expect(r.fault?.forced).toBe(true);
    expect(r.fault?.line).toBe(5);
    expect(r.error).toContain("HardFault");
    expect(decodeCfsr(r.mcu.read("SCB", "CFSR")).map((b) => b.name)).toEqual(["DIVBYZERO"]);
    expect(r.mcu.read("SCB", "HFSR") >>> 30).toBe(1);
  });

  it("a read from nowhere is a precise BusFault with BFAR", () => {
    const r = new Runner();
    r.load(`#include "stm32f7xx.h"
volatile uint32_t fault_cfsr, fault_bfar;
void HardFault_Handler(void) {
  fault_cfsr = SCB->CFSR;
  fault_bfar = SCB->BFAR;
  while (1) { }
}
int main(void) {
  uint32_t v = *(volatile uint32_t *)0xCAFE0000;
  while (1) { }
}`);
    runTo(r, 20);
    expect(r.state).toBe("running");
    expect(r.fault?.handled).toBe(true);
    expect(r.fault?.bfar).toBe(0xcafe0000);
    expect(r.globals()).toContainEqual(["fault_bfar", 0xcafe0000]);
    expect(r.globals()).toContainEqual(["fault_cfsr", (1 << 9) | (1 << 15)]);
    expect(r.currentLine).toBe(6);
  });

  it("registers are addresses: a raw pointer write lights LD1", () => {
    const r = new Runner();
    r.load(`int main(void) {
  *(volatile uint32_t *)0x40023830 |= 1 << 1;
  *(volatile uint32_t *)0x40020400 = (1 << 0);
  *(volatile uint32_t *)0x40020414 = 1;
  while (1) { }
}`);
    runTo(r, 20);
    expect(r.state).toBe("running");
    expect(r.mcu.read("GPIOB", "ODR") & 1).toBe(1);
  });

  it("writing flash and runaway recursion fault", () => {
    const r = new Runner();
    r.load(`int main(void) { *(volatile uint32_t *)0x08000000 = 5; while (1) { } }`);
    runTo(r, 20);
    expect(r.fault?.cause).toBe("IMPRECISERR");
    r.load(`int f(int n) { return f(n + 1); }
int main(void) { f(0); while (1) { } }`);
    runTo(r, 200);
    expect(r.fault?.cause).toBe("STKERR");
    expect(r.fault?.frames.length).toBeGreaterThan(100);
  });

  it("a handler that returns is reported", () => {
    const r = new Runner();
    r.load(`void HardFault_Handler(void) { }
int main(void) { *(volatile uint32_t *)0x08000000 = 5; while (1) { } }`);
    runTo(r, 20);
    expect(r.state).toBe("error");
    expect(r.error).toContain("returned");
  });

  it("pointer variables load with their own width", () => {
    const r = new Runner();
    r.load(`uint32_t out;
int main(void) {
  uint8_t buf[4] = {1, 2, 3, 4};
  uint32_t *p = (uint32_t *)0x20000100;
  *p = 0x11223344;
  uint8_t *b = (uint8_t *)0x20000100;
  out = *b;
  while (1) { }
}`);
    runTo(r, 20);
    expect(r.globals()).toContainEqual(["out", 0x44]);
  });
});
