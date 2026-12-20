import { describe, expect, it } from "vitest";
import { Runner } from "./runtime";

const LEDS = `  RCC->AHB1ENR |= (1 << 1) | (1 << 2);
  GPIOB->MODER = (GPIOB->MODER & ~((3U << 0) | (3U << 14) | (3U << 28))) | (1U << 0) | (1U << 14) | (1U << 28);`;

function run(code: string, ms: number, during?: (r: Runner, t: number) => void) {
  const r = new Runner();
  r.load(code);
  for (let t = 0; t < ms; t += 5) { r.step(5, 1e6); during?.(r, t); }
  return r;
}
const changes = (code: string, led: string, ms: number) => {
  let n = 0, prev = false;
  run(code, ms, (r) => { const on = r.mcu.ledOn(led); if (on !== prev) n++; prev = on; });
  return n;
};

describe("FreeRTOS model", () => {
  it("two tasks blink at their own rates", () => {
    const code = `#include "FreeRTOS.h"
void fast(void *p) { for (;;) { GPIOB->ODR ^= (1 << 0); vTaskDelay(pdMS_TO_TICKS(100)); } }
void slow(void *p) { for (;;) { GPIOB->ODR ^= (1 << 7); vTaskDelay(500); } }
int main(void) {
${LEDS}
  xTaskCreate(fast, "fast", 128, NULL, 1, NULL);
  xTaskCreate(slow, "slow", 128, NULL, 1, NULL);
  vTaskStartScheduler();
  while (1) { }
}`;
    const r = run(code, 10);
    expect(r.error).toBeNull();
    expect(changes(code, "LD1", 1000)).toBeGreaterThanOrEqual(9);
    const s = changes(code, "LD2", 1000);
    expect(s).toBeGreaterThanOrEqual(2);
    expect(s).toBeLessThanOrEqual(3);
  });

  it("a busy high-priority task starves a lower one; equal priorities share", () => {
    const starve = `void hog(void *p) { for (;;) { } }
void blink(void *p) { for (;;) { GPIOB->ODR ^= (1 << 0); vTaskDelay(50); } }
int main(void) {
${LEDS}
  xTaskCreate(hog, "hog", 128, NULL, 2, NULL);
  xTaskCreate(blink, "blink", 128, NULL, 1, NULL);
  vTaskStartScheduler();
}`;
    expect(changes(starve, "LD1", 500)).toBe(0);
    const share = starve.replace("NULL, 2, NULL", "NULL, 1, NULL");
    expect(changes(share, "LD1", 500)).toBeGreaterThanOrEqual(8);
  });

  it("a queue carries values from a producer to a consumer", () => {
    const code = `QueueHandle_t q;
volatile int got = 0;
void producer(void *p) { int n = 0; for (;;) { n++; xQueueSend(q, &n, portMAX_DELAY); vTaskDelay(100); } }
void consumer(void *p) { int v; for (;;) { if (xQueueReceive(q, &v, portMAX_DELAY) == pdTRUE) got = v; } }
int main(void) {
  q = xQueueCreate(4, sizeof(int));
  xTaskCreate(producer, "prod", 128, NULL, 1, NULL);
  xTaskCreate(consumer, "cons", 128, NULL, 2, NULL);
  vTaskStartScheduler();
}`;
    const r = run(code, 550);
    expect(r.error).toBeNull();
    expect(r.rt!.globals.get("got")!.v).toBe(6);
    const cons = r.rt!.rtos.tasks[1];
    expect(cons.cpuMs).toBeLessThan(5);   // it sleeps while the queue is empty
  });

  it("a button interrupt gives a semaphore that wakes a task", () => {
    const code = `SemaphoreHandle_t sem;
void EXTI15_10_IRQHandler(void) {
  if (EXTI->PR & (1 << 13)) { EXTI->PR = (1 << 13); BaseType_t woken = pdFALSE; xSemaphoreGiveFromISR(sem, &woken); portYIELD_FROM_ISR(woken); }
}
void handler(void *p) { for (;;) { xSemaphoreTake(sem, portMAX_DELAY); GPIOB->ODR ^= (1 << 14); } }
int main(void) {
${LEDS}
  RCC->APB2ENR |= (1 << 14);
  SYSCFG->EXTICR[3] = (SYSCFG->EXTICR[3] & ~(0xF << 4)) | (0x2 << 4);
  EXTI->RTSR |= (1 << 13); EXTI->IMR |= (1 << 13);
  NVIC_EnableIRQ(EXTI15_10_IRQn);
  sem = xSemaphoreCreateBinary();
  xTaskCreate(handler, "btn", 128, NULL, 2, NULL);
  vTaskStartScheduler();
}`;
    const r = new Runner(); r.load(code);
    r.step(20, 1e6);
    expect(r.mcu.ledOn("LD3")).toBe(false);
    r.mcu.setButton(true); r.step(20, 1e6);
    expect(r.error).toBeNull();
    expect(r.mcu.ledOn("LD3")).toBe(true);
  });

  it("mutex priority inheritance lifts the holder", () => {
    const code = `SemaphoreHandle_t m;
volatile int lowPrioWhileHolding = 0;
void low(void *p) { for (;;) { xSemaphoreTake(m, portMAX_DELAY); for (int i = 0; i < 3000; i++) { lowPrioWhileHolding = uxTaskPriorityGet(NULL); } xSemaphoreGive(m); vTaskDelay(100); } }
void high(void *p) { vTaskDelay(1); for (;;) { xSemaphoreTake(m, portMAX_DELAY); xSemaphoreGive(m); vTaskDelay(100); } }
int main(void) {
  m = xSemaphoreCreateMutex();
  xTaskCreate(low, "low", 128, NULL, 1, NULL);
  xTaskCreate(high, "high", 128, NULL, 3, NULL);
  vTaskStartScheduler();
}`;
    const r = run(code, 50);
    expect(r.error).toBeNull();
    expect(r.rt!.globals.get("lowPrioWhileHolding")!.v).toBe(3);
  });

  it("explains a task that returns", () => {
    const r = run(`void t(void *p) { GPIOB->ODR = 1; }
int main(void) { xTaskCreate(t, "once", 128, NULL, 1, NULL); vTaskStartScheduler(); }`, 20);
    expect(r.error).toMatch(/must never return/);
  });
});
