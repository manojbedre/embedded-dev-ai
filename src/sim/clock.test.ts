import { describe, expect, it } from "vitest";
import { Runner } from "./runtime";

const CLOCK_216 = `
void clock_216(void) {
  RCC->APB1ENR |= (1 << 28);                 // PWR clock
  RCC->CR |= (1 << 18) | (1 << 16);          // HSE bypass + on
  while (!(RCC->CR & (1 << 17))) { }
  RCC->PLLCFGR = (4 << 0) | (216 << 6) | (0 << 16) | (1 << 22) | (9 << 24);
  RCC->CR |= (1 << 24);
  while (!(RCC->CR & (1 << 25))) { }
  PWR->CR1 |= (1 << 16);
  while (!(PWR->CSR1 & (1 << 16))) { }
  PWR->CR1 |= (1 << 17);
  while (!(PWR->CSR1 & (1 << 17))) { }
  FLASH->ACR = 7 | (1 << 8) | (1 << 9);
  RCC->CFGR = (RCC->CFGR & ~0xFCF3) | (5 << 10) | (4 << 13) | 2;
  while (((RCC->CFGR >> 2) & 3) != 2) { }
}
`;

function run(src: string, ms = 20) {
  const r = new Runner();
  r.load(src);
  r.step(ms, 5_000_000);
  return r;
}

describe("clock tree", () => {
  it("runs at 16 MHz HSI after reset", () => {
    const r = run(`int main(void) { while (1) {} }`);
    const c = r.mcu.clockInfo();
    expect([c.source, c.sysclk, c.pclk1, c.timclk1]).toEqual(["HSI", 16e6, 16e6, 16e6]);
  });

  it("reaches 216 MHz with HSE bypass, PLL, over-drive and 7 wait states", () => {
    const r = run(`${CLOCK_216}\nint main(void) { clock_216(); while (1) {} }`);
    expect(r.error).toBeNull();
    const c = r.mcu.clockInfo();
    expect([c.source, c.sysclk, c.hclk, c.pclk1, c.pclk2, c.timclk1]).toEqual(["PLL", 216e6, 216e6, 54e6, 108e6, 108e6]);
  });

  it("crashes when switching to 216 MHz without enough flash wait states", () => {
    const r = run(`${CLOCK_216.replace("FLASH->ACR = 7", "FLASH->ACR = 2")}\nint main(void) { clock_216(); while (1) {} }`);
    expect(r.error).toMatch(/LATENCY >= 7/);
  });

  it("refuses to switch to HSE without the bypass on the Nucleo", () => {
    const r = run(`int main(void) { RCC->CR |= (1 << 16); RCC->CFGR |= 1; while (1) {} }`);
    expect(r.mcu.clockInfo().source).toBe("HSI");
    expect(r.mcu.notes.map((n) => n.id)).toEqual(expect.arrayContaining(["hse-no-bypass", "sw-notready-1"]));
  });

  it("keeps a 500 ms timer and 115200 baud correct at 216 MHz", () => {
    const r = new Runner();
    r.load(`${CLOCK_216}
      volatile int ticks = 0;
      void TIM2_IRQHandler(void) { TIM2->SR = 0; ticks++; }
      int main(void) {
        clock_216();
        RCC->APB1ENR |= (1 << 0) | (1 << 18);
        TIM2->PSC = 10800 - 1;   // 108 MHz / 10800 = 10 kHz
        TIM2->ARR = 5000 - 1;    // 500 ms
        TIM2->DIER = 1; TIM2->CR1 = 1;
        NVIC_EnableIRQ(TIM2_IRQn);
        USART3->BRR = 469;       // 54 MHz / 115200
        while (1) {}
      }`);
    r.step(2100, 20_000_000);
    expect(r.error).toBeNull();
    expect(Number(r.rt!.globals.get("ticks")!.v)).toBe(4); // 2.1 s / 500 ms
    expect(Math.round(r.mcu.baud())).toBe(115139);
    expect(r.mcu.notes.some((n) => n.id === "uart-baud")).toBe(false);
  });
});

import { EMPTY_CONFIG, generateInit, i2cTiming, type ProjectConfig } from "@/advanced/config";

describe("configurator clock choice", () => {
  it("keeps the 16 MHz I2C timing and computes others", () => {
    expect(i2cTiming(16e6)).toBe(0x00303d5b);
    expect(i2cTiming(54e6) >>> 28).toBe(2);
  });

  for (const mhz of [16, 96, 216] as const) {
    it(`generates working init code at ${mhz} MHz`, () => {
      const cfg: ProjectConfig = { ...structuredClone(EMPTY_CONFIG), leds: { LD1: false, LD2: true, LD3: false }, uart: { enabled: true, baud: 115200, rxInterrupt: true },
        tick: { enabled: true, periodMs: 250 }, pwm: { enabled: true, led: "LD1", freqHz: 1000 }, adc: { enabled: true, pin: "A0" }, i2c: { enabled: true }, clock: { mhz } };
      const app = `volatile int ticks = 0;\nvoid on_tick(void) { ticks++; }\nint main(void) { system_init(); uart_send("hi\\r\\n"); pwm_set(50); int v = adc_read(); uint8_t b[2]; int ok = i2c_read(0x48, 0, b, 2); while (1) {} }`;
      const r = new Runner();
      r.load(`${generateInit(cfg, app)}\n${app}`);
      r.step(1010, 50_000_000);
      expect(r.error).toBeNull();
      expect(r.mcu.clockInfo().sysclk).toBe(mhz * 1e6);
      expect(Number(r.rt!.globals.get("ticks")!.v)).toBe(4);
      expect(r.mcu.uartOut).toContain("hi");
      expect(r.mcu.notes.filter((n) => n.level !== "info").map((n) => n.text)).toEqual([]);
    });
  }
});
