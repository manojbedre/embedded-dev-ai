import { describe, expect, it } from "vitest";
import { Runner } from "./runtime";

const METER = `
volatile uint32_t last = 0, period = 0;
volatile int edges = 0;
void TIM2_IRQHandler(void) {
  if (TIM2->SR & (1 << 1)) {
    uint32_t t = TIM2->CCR1;          // clears CC1IF
    period = t - last;
    last = t;
    edges++;
  }
}
int main(void) {
  RCC->AHB1ENR |= 1;                  // GPIOA
  RCC->APB1ENR |= 1;                  // TIM2
  GPIOA->MODER = (GPIOA->MODER & ~3U) | 2U;
  GPIOA->AFR[0] = (GPIOA->AFR[0] & ~0xFU) | 1U;
  TIM2->PSC = 16 - 1;                 // 1 MHz
  TIM2->ARR = 0xFFFFFFFF;
  TIM2->CCMR1 = (TIM2->CCMR1 & ~3U) | 1U;
  TIM2->CCER = 1;
  TIM2->DIER |= (1 << 1);
  NVIC_EnableIRQ(TIM2_IRQn);
  TIM2->EGR = 1;
  TIM2->CR1 |= 1;
  while (1) { }
}`;

describe("TIM2 input capture", () => {
  it("measures the PA0 signal period in 1 µs ticks", () => {
    const r = new Runner();
    r.load(METER);
    r.mcu.signalHz = 1000;
    r.step(20, 5_000_000);
    expect(r.error).toBeNull();
    const g = (n: string) => Number(r.rt!.globals.get(n)!.v);
    expect(g("period")).toBe(1000);
    expect(g("edges")).toBeGreaterThanOrEqual(19);
    r.mcu.signalHz = 250;
    r.step(30, 5_000_000);
    expect(g("period")).toBe(4000);
  });

  it("explains a missing pin connection", () => {
    const r = new Runner();
    r.load(METER.replace("GPIOA->AFR[0] = (GPIOA->AFR[0] & ~0xFU) | 1U;", ""));
    r.mcu.signalHz = 1000;
    r.step(5, 1_000_000);
    expect(r.mcu.notes.map((n) => n.id)).toContain("ic-pin");
  });
});
