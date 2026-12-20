// Worked examples for the STM32 Beginner lessons: small complete programs, what you will see,
// and why. Every example with a check is run in the simulator by stmExamples.test.ts.
import type { Runner } from "@/sim/runtime";

export interface ExampleTester {
  r: Runner;
  /** Run the program for ms milliseconds of simulated time. */
  run(ms: number): void;
  led(id: "LD1" | "LD2" | "LD3"): boolean;
  /** How many times the LED switched during the next ms milliseconds. */
  changes(id: "LD1" | "LD2" | "LD3", ms: number): number;
  press(): void;
  release(): void;
  /** Type text into the serial terminal. */
  type(text: string): void;
}

export interface StmExample {
  title: string;
  code: string;
  /** What you see on the board or in the terminal. */
  result: string;
  note: string;
  check?: (t: ExampleTester) => boolean;
}

export interface StmExtras {
  examples: StmExample[];
  quickRef: string[][];
  troubleshoot: { error: string; why: string; fix: string }[];
  /** Interview questions with model answers. */
  interview?: { q: string; a: string }[];
}

export function makeTester(r: Runner): ExampleTester {
  const run = (ms: number) => { for (let t = 0; t < ms; t += 5) r.step(5, 1e6); };
  return {
    r,
    run,
    led: (id) => r.mcu.ledOn(id),
    changes: (id, ms) => {
      let n = 0, prev = r.mcu.ledOn(id);
      for (let t = 0; t < ms; t += 5) { r.step(5, 1e6); const now = r.mcu.ledOn(id); if (now !== prev) n++; prev = now; }
      return n;
    },
    press: () => r.mcu.setButton(true),
    release: () => r.mcu.setButton(false),
    type: (text) => { for (const ch of text) r.mcu.receive(ch.charCodeAt(0)); },
  };
}

const H = `#include "stm32f7xx.h"\n\n`;
const LEDS_OUT = `  RCC->AHB1ENR |= (1 << 1);                         // GPIOB clock
  GPIOB->MODER = (GPIOB->MODER & ~((3U << 0) | (3U << 14) | (3U << 28)))
               | (1U << 0) | (1U << 14) | (1U << 28);  // PB0, PB7, PB14 outputs`;
const UART_INIT = `void uart_init(void)
{
  RCC->AHB1ENR |= (1 << 3);                        // GPIOD
  RCC->APB1ENR |= (1 << 18);                       // USART3
  GPIOD->MODER = (GPIOD->MODER & ~(0xFU << 16)) | (0xAU << 16);   // PD8, PD9 AF
  GPIOD->AFR[1] = (GPIOD->AFR[1] & ~0xFFU) | 0x77U;              // AF7
  USART3->BRR = 16000000 / 115200;
  USART3->CR1 = (1 << 3) | (1 << 2) | (1 << 0);    // TE, RE, UE
}

void uart_putc(char c)
{
  while (!(USART3->ISR & (1 << 7))) { }            // TXE
  USART3->TDR = c;
}

void uart_puts(const char *s)
{
  for (int i = 0; s[i] != 0; i++) uart_putc(s[i]);
}
`;

export const STM_EXTRAS: Record<string, StmExtras> = {
  "gpio-output": {
    examples: [
      {
        title: "All three LEDs on",
        code: `${H}int main(void)
{
${LEDS_OUT}

  GPIOB->ODR |= (1 << 0) | (1 << 7) | (1 << 14);   // green, blue, red
  while (1) { }
}
`,
        result: "LD1 (green), LD2 (blue) and LD3 (red) all light.",
        note: "One write can set several bits at once: OR the masks together.",
        check: (t) => { t.run(50); return t.led("LD1") && t.led("LD2") && t.led("LD3"); },
      },
      {
        title: "Only the red LED (PB14)",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  GPIOB->MODER &= ~(3U << (14 * 2));      // bits 29:28
  GPIOB->MODER |=  (1U << (14 * 2));      // 01 = output
  GPIOB->ODR   |=  (1 << 14);
  while (1) { }
}
`,
        result: "Only LD3 (red) lights.",
        note: "Each pin owns two MODER bits, at position pin × 2. For PB14 that is bits 28 and 29.",
        check: (t) => { t.run(50); return t.led("LD3") && !t.led("LD1") && !t.led("LD2"); },
      },
      {
        title: "Forgetting the clock",
        code: `${H}int main(void)
{
  // RCC->AHB1ENR |= (1 << 1);   <- missing
  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;
  GPIOB->ODR |= (1 << 0);
  while (1) { }
}
`,
        result: "Nothing lights. The simulator also warns that GPIOB's clock is off.",
        note: "A peripheral without its clock ignores every write. This is the most common first bug on any STM32.",
        check: (t) => { t.run(50); return !t.led("LD1"); },
      },
      {
        title: "Forgetting MODER",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  // MODER not set: PB0 is still an input (00)
  GPIOB->ODR |= (1 << 0);
  while (1) { }
}
`,
        result: "LD1 stays off, even though ODR bit 0 is 1.",
        note: "ODR only reaches the pin when the pin is an output. Open the register view: ODR is 1, MODER0 is 00.",
        check: (t) => { t.run(50); return !t.led("LD1"); },
      },
      {
        title: "Set and reset with BSRR",
        code: `${H}int main(void)
{
${LEDS_OUT}

  GPIOB->BSRR = (1 << 0) | (1 << 7);       // LD1 and LD2 on
  GPIOB->BSRR = (1 << (0 + 16));           // LD1 off again (reset half)
  while (1) { }
}
`,
        result: "Only LD2 (blue) is on.",
        note: "BSRR bits 0–15 set pins, bits 16–31 reset them. No read-modify-write, so it's safe even if an interrupt touches other pins.",
        check: (t) => { t.run(50); return !t.led("LD1") && t.led("LD2") && !t.led("LD3"); },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["RCC->AHB1ENR |= (1 << n);", "clock on for GPIOA (n=0), GPIOB (1), GPIOC (2), GPIOD (3)"],
      ["GPIOx->MODER: 00 / 01 / 10 / 11", "input / output / alternate function / analog"],
      ["MODER bits for pin p", "2p and 2p+1"],
      ["GPIOx->ODR |= (1 << p);", "drive pin p high"],
      ["GPIOx->ODR &= ~(1 << p);", "drive pin p low"],
      ["GPIOx->BSRR = (1 << p);", "set pin p (atomic)"],
      ["GPIOx->BSRR = (1 << (p + 16));", "reset pin p (atomic)"],
      ["LD1 / LD2 / LD3", "PB0 green / PB7 blue / PB14 red"],
    ],
    troubleshoot: [
      { error: "The LED never lights and no error", why: "The GPIO clock is off, so every write was ignored.", fix: "RCC->AHB1ENR |= (1 << 1); before touching GPIOB." },
      { error: "ODR shows 1 but the LED is off", why: "The pin is still an input (MODER = 00).", fix: "Set the pin's two MODER bits to 01." },
      { error: "Another LED stopped working after I set MODER", why: "GPIOB->MODER = 1; overwrote every other pin's mode.", fix: "Clear only your two bits with &= ~(3U << 2p), then |= (1U << 2p)." },
      { error: "The wrong LED lights", why: "Shift by the pin number for ODR, but by pin × 2 for MODER.", fix: "PB7: ODR uses 1 << 7, MODER uses 3U << 14." },
    ],
  },

  blink: {
    examples: [
      {
        title: "Toggle with ^=",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;   // PB0 output

  while (1) {
    GPIOB->ODR ^= (1 << 0);     // flip LD1
    delay_ms(250);
  }
}
`,
        result: "LD1 blinks twice a second (250 ms on, 250 ms off).",
        note: "XOR with 1 flips a bit, so one line replaces the on/off pair.",
        check: (t) => { const n = t.changes("LD1", 1000); return n >= 3 && n <= 5; },
      },
      {
        title: "Two LEDs taking turns",
        code: `${H}int main(void)
{
${LEDS_OUT}

  while (1) {
    GPIOB->BSRR = (1 << 0) | (1 << (7 + 16));   // LD1 on, LD2 off
    delay_ms(300);
    GPIOB->BSRR = (1 << 7) | (1 << (0 + 16));   // LD2 on, LD1 off
    delay_ms(300);
  }
}
`,
        result: "Green and blue swap every 300 ms, like a railway crossing.",
        note: "One BSRR write can switch one pin on and another off at exactly the same moment.",
        check: (t) => { t.run(100); const a = t.led("LD1"), b = t.led("LD2"); t.run(300); return a !== b && t.led("LD1") === b && t.led("LD2") === a; },
      },
      {
        title: "A heartbeat: short on, long off",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  GPIOB->MODER = (GPIOB->MODER & ~(3U << 28)) | (1U << 28);   // PB14 output

  while (1) {
    GPIOB->BSRR = (1 << 14);          // LD3 on
    delay_ms(100);
    GPIOB->BSRR = (1 << (14 + 16));   // LD3 off
    delay_ms(900);
  }
}
`,
        result: "LD3 flashes briefly once a second.",
        note: "Products use a pattern like this as an \"I'm alive\" light. Change the two delays to change the rhythm.",
        check: (t) => { t.run(20); const on = t.led("LD3"); t.run(200); return on && !t.led("LD3"); },
      },
      {
        title: "Blink five times, then stay on",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;

  for (int i = 0; i < 5; i++) {
    GPIOB->ODR |= (1 << 0);
    delay_ms(200);
    GPIOB->ODR &= ~(1 << 0);
    delay_ms(200);
  }
  GPIOB->ODR |= (1 << 0);     // done: leave it on
  while (1) { }
}
`,
        result: "LD1 blinks 5 times, then stays on.",
        note: "A for loop before the endless while(1) is a common start-up signal.",
        check: (t) => { t.run(2200); return t.led("LD1") && t.changes("LD1", 500) === 0; },
      },
      {
        title: "Blink without blocking: HAL_GetTick",
        code: `${H}int main(void)
{
${LEDS_OUT}
  uint32_t last = 0;

  while (1) {
    if (HAL_GetTick() - last >= 250) {   // 250 ms passed?
      last = HAL_GetTick();
      GPIOB->ODR ^= (1 << 0);
    }
    // The loop never waits, so it can do other work here,
    // for example check the button every time round.
  }
}
`,
        result: "LD1 blinks like the first example, but the CPU never stops in a delay.",
        note: "HAL_GetTick() counts milliseconds since start-up. Comparing times instead of waiting lets one loop do many things at once.",
        check: (t) => { const n = t.changes("LD1", 1000); return n >= 3 && n <= 5; },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["GPIOB->ODR ^= (1 << p);", "toggle pin p"],
      ["delay_ms(n); / HAL_Delay(n);", "wait n milliseconds (the CPU does nothing else)"],
      ["HAL_GetTick()", "milliseconds since start-up"],
      ["if (HAL_GetTick() - last >= n)", "non-blocking timing"],
      ["for (int i = 0; i < 5; i++) { … }", "repeat a fixed number of times"],
    ],
    troubleshoot: [
      { error: "The LED looks always on (or dim)", why: "The delay is too short (or missing), so it toggles faster than your eye can see.", fix: "Use at least 50–100 ms, or check that delay_ms is actually called." },
      { error: "It blinks once and then stays off", why: "The toggle is outside the while(1) loop.", fix: "Put the toggle and the delay inside while(1)." },
      { error: "The button doesn't respond while blinking", why: "delay_ms blocks the whole loop.", fix: "Use the HAL_GetTick() pattern, or a timer interrupt (lesson 6)." },
    ],
  },

  "button-polling": {
    examples: [
      {
        title: "LD1 follows the button",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1) | (1 << 2);           // GPIOB, GPIOC
  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;      // PB0 output
  GPIOC->MODER &= ~(3U << 26);                   // PC13 input

  while (1) {
    if (GPIOC->IDR & (1 << 13)) GPIOB->BSRR = (1 << 0);
    else                        GPIOB->BSRR = (1 << 16);
  }
}
`,
        result: "LD1 is on only while you hold B1.",
        note: "B1 on the Nucleo reads 1 when pressed (it has a pull-down), so the test is simply IDR bit 13.",
        check: (t) => { t.run(20); const off = !t.led("LD1"); t.press(); t.run(20); const on = t.led("LD1"); t.release(); t.run(20); return off && on && !t.led("LD1"); },
      },
      {
        title: "Toggle on each press",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1) | (1 << 2);
  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;
  GPIOC->MODER &= ~(3U << 26);

  int was = 0;
  while (1) {
    int now = (GPIOC->IDR >> 13) & 1;   // 0 or 1
    if (now && !was) {                  // it just went from 0 to 1
      GPIOB->ODR ^= (1 << 0);
      delay_ms(20);                     // let the contacts stop bouncing
    }
    was = now;
  }
}
`,
        result: "Press once: LD1 on. Press again: off. Holding the button changes nothing.",
        note: "Remembering the last state and acting only on the change is called edge detection.",
        check: (t) => { t.run(20); t.press(); t.run(60); const a = t.led("LD1"); t.release(); t.run(60); const b = t.led("LD1"); t.press(); t.run(60); t.release(); t.run(60); return a && b && !t.led("LD1"); },
      },
      {
        title: "Store the pin in a variable first",
        code: `${H}int main(void)
{
${LEDS_OUT}
  RCC->AHB1ENR |= (1 << 2);
  GPIOC->MODER &= ~(3U << 26);

  while (1) {
    int pressed = (GPIOC->IDR & (1 << 13)) != 0;
    if (pressed) GPIOB->BSRR = (1 << 14) | (1 << (0 + 16));   // red on, green off
    else         GPIOB->BSRR = (1 << 0)  | (1 << (14 + 16));  // green on, red off
  }
}
`,
        result: "Green while released, red while pressed.",
        note: "(IDR & mask) != 0 turns the bit into a clean 0 or 1, which reads better and is easy to print.",
        check: (t) => { t.run(20); const g = t.led("LD1") && !t.led("LD3"); t.press(); t.run(20); return g && t.led("LD3") && !t.led("LD1"); },
      },
      {
        title: "Forgetting GPIOC's clock",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1);                      // GPIOB only!
  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;

  while (1) {
    if (GPIOC->IDR & (1 << 13)) GPIOB->BSRR = (1 << 0);
    else                        GPIOB->BSRR = (1 << 16);
  }
}
`,
        result: "LD1 never lights, however hard you press.",
        note: "Inputs need their port's clock too: without it IDR always reads 0.",
        check: (t) => { t.press(); t.run(50); return !t.led("LD1"); },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["GPIOC->MODER &= ~(3U << 26);", "PC13 as input (00)"],
      ["GPIOx->IDR & (1 << p)", "non-zero when pin p is high"],
      ["(GPIOx->IDR >> p) & 1", "the pin as 0 or 1"],
      ["GPIOx->PUPDR: 01 / 10", "pull-up / pull-down for buttons without a resistor"],
      ["if (now && !was)", "react to a press, not to holding it"],
      ["B1", "PC13, reads 1 when pressed"],
    ],
    troubleshoot: [
      { error: "The button never does anything", why: "The input port's clock is off, so IDR reads 0.", fix: "RCC->AHB1ENR |= (1 << 2); for GPIOC." },
      { error: "It works backwards", why: "Your button is active low (pressed = 0), like most external buttons with a pull-up.", fix: "Test !(IDR & mask) for those." },
      { error: "One press toggles several times", why: "Contacts bounce for a few milliseconds.", fix: "Wait 20 ms after a change, or check that it's still pressed after the wait." },
      { error: "A loose wire reads random values", why: "A floating input with no pull resistor.", fix: "Enable the pull-up or pull-down in PUPDR." },
    ],
  },

  "exti-interrupt": {
    examples: [
      {
        title: "Count presses in the interrupt",
        code: `${H}volatile int presses = 0;

void EXTI15_10_IRQHandler(void)
{
  if (EXTI->PR & (1 << 13)) {
    EXTI->PR = (1 << 13);
    presses++;
  }
}

int main(void)
{
${LEDS_OUT}
  RCC->AHB1ENR |= (1 << 2);
  RCC->APB2ENR |= (1 << 14);                       // SYSCFG
  SYSCFG->EXTICR[3] = (SYSCFG->EXTICR[3] & ~(0xF << 4)) | (0x2 << 4);   // EXTI13 <- PC13
  EXTI->RTSR |= (1 << 13);
  EXTI->IMR  |= (1 << 13);
  NVIC_EnableIRQ(EXTI15_10_IRQn);

  while (1) {
    if (presses >= 3) GPIOB->BSRR = (1 << 14);     // LD3 after 3 presses
  }
}
`,
        result: "LD3 lights after the third press.",
        note: "volatile tells the compiler the variable can change behind main's back (in the interrupt), so it must re-read it every time.",
        check: (t) => { t.run(20); for (let i = 0; i < 2; i++) { t.press(); t.run(30); t.release(); t.run(30); } const before = t.led("LD3"); t.press(); t.run(30); return !before && t.led("LD3"); },
      },
      {
        title: "React when the button is released",
        code: `${H}void EXTI15_10_IRQHandler(void)
{
  if (EXTI->PR & (1 << 13)) {
    EXTI->PR = (1 << 13);
    GPIOB->ODR ^= (1 << 7);       // toggle LD2
  }
}

int main(void)
{
${LEDS_OUT}
  RCC->AHB1ENR |= (1 << 2);
  RCC->APB2ENR |= (1 << 14);
  SYSCFG->EXTICR[3] = (SYSCFG->EXTICR[3] & ~(0xF << 4)) | (0x2 << 4);
  EXTI->FTSR |= (1 << 13);        // falling edge = release
  EXTI->IMR  |= (1 << 13);
  NVIC_EnableIRQ(EXTI15_10_IRQn);

  while (1) { }
}
`,
        result: "Pressing does nothing; LD2 toggles when you let go.",
        note: "RTSR picks rising edges (press on B1), FTSR falling edges (release). Set both to react to each.",
        check: (t) => { t.run(20); t.press(); t.run(30); const p = t.led("LD2"); t.release(); t.run(30); return !p && t.led("LD2"); },
      },
      {
        title: "Main keeps blinking while the interrupt handles the button",
        code: `${H}void EXTI15_10_IRQHandler(void)
{
  if (EXTI->PR & (1 << 13)) {
    EXTI->PR = (1 << 13);
    GPIOB->ODR ^= (1 << 14);      // toggle LD3
  }
}

int main(void)
{
${LEDS_OUT}
  RCC->AHB1ENR |= (1 << 2);
  RCC->APB2ENR |= (1 << 14);
  SYSCFG->EXTICR[3] = (SYSCFG->EXTICR[3] & ~(0xF << 4)) | (0x2 << 4);
  EXTI->RTSR |= (1 << 13);
  EXTI->IMR  |= (1 << 13);
  NVIC_EnableIRQ(EXTI15_10_IRQn);

  while (1) {
    GPIOB->ODR ^= (1 << 0);       // LD1 keeps blinking
    delay_ms(500);
  }
}
`,
        result: "LD1 blinks steadily, and LD3 toggles the moment you press B1, even in the middle of a delay.",
        note: "This is why interrupts exist: with polling, a press during delay_ms(500) would be missed or late.",
        check: (t) => { t.run(100); t.press(); t.run(20); return t.led("LD3") && t.changes("LD1", 1100) >= 2; },
      },
      {
        title: "Forgetting to clear the pending bit",
        code: `${H}void EXTI15_10_IRQHandler(void)
{
  // EXTI->PR = (1 << 13);   <- missing
  GPIOB->ODR ^= (1 << 0);
}

int main(void)
{
${LEDS_OUT}
  RCC->AHB1ENR |= (1 << 2);
  RCC->APB2ENR |= (1 << 14);
  SYSCFG->EXTICR[3] = (SYSCFG->EXTICR[3] & ~(0xF << 4)) | (0x2 << 4);
  EXTI->RTSR |= (1 << 13);
  EXTI->IMR  |= (1 << 13);
  NVIC_EnableIRQ(EXTI15_10_IRQn);
  while (1) { }
}
`,
        result: "After one press the simulator stops with: \"EXTI15_10_IRQHandler keeps firing without main() getting a turn\".",
        note: "The pending bit stays 1, so the CPU re-enters the handler forever. On a real board the program seems frozen.",
        check: (t) => { t.run(20); t.press(); t.run(100); return t.r.error !== null && /keeps firing/.test(t.r.error); },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["RCC->APB2ENR |= (1 << 14);", "SYSCFG clock (needed for EXTICR)"],
      ["SYSCFG->EXTICR[p / 4]", "which port drives EXTI line p (0=A, 1=B, 2=C …), 4 bits per line"],
      ["EXTI->RTSR / FTSR |= (1 << p)", "rising / falling edge"],
      ["EXTI->IMR |= (1 << p)", "unmask the line"],
      ["NVIC_EnableIRQ(EXTI15_10_IRQn)", "let the CPU take it (lines 10–15 share one)"],
      ["EXTI->PR = (1 << p);", "clear the pending bit (write 1)"],
      ["volatile int x;", "a variable shared with an interrupt"],
    ],
    troubleshoot: [
      { error: "The handler never runs", why: "One step is missing: SYSCFG clock, EXTICR port, edge, IMR or NVIC.", fix: "Check all five, in that order. The register view shows each one." },
      { error: "keeps firing without main() getting a turn", why: "The pending bit in EXTI->PR was never cleared.", fix: "EXTI->PR = (1 << 13); at the start of the handler." },
      { error: "Interrupt N fired but there is no …IRQHandler()", why: "The handler's name is misspelled, so the CPU can't find it.", fix: "Copy the exact name: EXTI15_10_IRQHandler." },
      { error: "main() never sees the change", why: "The shared variable isn't volatile, so the compiler kept an old copy.", fix: "Declare it volatile." },
    ],
  },

  "uart-hello": {
    examples: [
      {
        title: "Print a number",
        code: `${H}${UART_INIT}
void uart_putnum(int n)
{
  char buf[10];
  int i = 0;
  if (n == 0) { uart_putc('0'); return; }
  while (n > 0) { buf[i] = '0' + n % 10; n = n / 10; i++; }   // digits, last first
  while (i > 0) { i--; uart_putc(buf[i]); }                    // print them in order
}

int main(void)
{
  uart_init();
  uart_puts("Answer: ");
  uart_putnum(42);
  uart_puts("\\r\\n");
  while (1) { }
}
`,
        result: "The terminal shows: Answer: 42",
        note: "There is no printf without a C library, so you turn the number into digit characters yourself: '0' + 4 is the character '4'.",
        check: (t) => { t.run(100); return t.r.mcu.uartOut.includes("Answer: 42"); },
      },
      {
        title: "A counter once a second",
        code: `${H}${UART_INIT}
int main(void)
{
  uart_init();
  int n = 0;
  while (1) {
    uart_puts("tick ");
    uart_putc('0' + n % 10);
    uart_puts("\\r\\n");
    n++;
    delay_ms(1000);
  }
}
`,
        result: "tick 0, tick 1, tick 2 … one line per second.",
        note: "\\r\\n moves the cursor to the start of the next line. Some terminals need both.",
        check: (t) => { t.run(2100); return /tick 0[\s\S]*tick 1[\s\S]*tick 2/.test(t.r.mcu.uartOut); },
      },
      {
        title: "Echo in upper case",
        code: `${H}${UART_INIT}
int main(void)
{
  uart_init();
  while (1) {
    if (USART3->ISR & (1 << 5)) {          // RXNE: a byte arrived
      char c = USART3->RDR;
      if (c >= 'a' && c <= 'z') c = c - 32;   // 'a' is 97, 'A' is 65
      uart_putc(c);
    }
  }
}
`,
        result: "Type abc in the terminal and it answers ABC.",
        note: "Characters are just numbers: lower case letters are 32 more than their capitals.",
        check: (t) => { t.run(20); t.type("abc"); t.run(200); return t.r.mcu.uartOut.includes("ABC"); },
      },
      {
        title: "Commands: 1 turns LD1 on, 0 turns it off",
        code: `${H}${UART_INIT}
int main(void)
{
  uart_init();
  RCC->AHB1ENR |= (1 << 1);
  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;
  uart_puts("Type 1 or 0\\r\\n");

  while (1) {
    if (USART3->ISR & (1 << 5)) {
      char c = USART3->RDR;
      if (c == '1') { GPIOB->BSRR = (1 << 0);  uart_puts("LED on\\r\\n"); }
      if (c == '0') { GPIOB->BSRR = (1 << 16); uart_puts("LED off\\r\\n"); }
    }
  }
}
`,
        result: "Typing 1 lights LD1 and prints \"LED on\"; 0 switches it off.",
        note: "This is the start of every command line on a device: read a byte, decide, answer.",
        check: (t) => { t.run(50); t.type("1"); t.run(100); const on = t.led("LD1"); t.type("0"); t.run(100); return on && !t.led("LD1") && t.r.mcu.uartOut.includes("LED off"); },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["RCC->APB1ENR |= (1 << 18);", "USART3 clock"],
      ["PD8 / PD9 in AF7", "USART3 TX / RX, wired to the ST-LINK's USB serial port"],
      ["USART3->BRR = 16000000 / 115200;", "115200 baud at 16 MHz"],
      ["USART3->CR1 = TE | RE | UE", "bits 3, 2 and 0: transmit, receive, enable"],
      ["while (!(USART3->ISR & (1 << 7)));", "wait for TXE before writing TDR"],
      ["USART3->ISR & (1 << 5)", "RXNE: a byte is waiting in RDR"],
      ["'0' + d", "the character for digit d"],
    ],
    troubleshoot: [
      { error: "The terminal shows nothing", why: "Wrong COM port, the pins aren't in AF7, or UE/TE aren't set.", fix: "Check the board's COM port, then MODER/AFR for PD8 and PD9, then CR1." },
      { error: "The terminal shows garbage like ��x", why: "The baud rate in BRR doesn't match the terminal's.", fix: "Both 115200; BRR = clock / baud (16 MHz unless you changed the clock)." },
      { error: "Only some characters arrive", why: "Writing TDR before TXE is set overwrites the previous byte.", fix: "Wait for TXE before every byte." },
      { error: "Lines pile up diagonally", why: "\\n alone moves down but not back to the start.", fix: "Send \\r\\n." },
    ],
  },

  "timer-interrupt": {
    examples: [
      {
        title: "Once a second instead of twice",
        code: `${H}void TIM2_IRQHandler(void)
{
  if (TIM2->SR & 1) { TIM2->SR &= ~1U; GPIOB->ODR ^= (1 << 0); }
}

int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  RCC->APB1ENR |= (1 << 0);
  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;

  TIM2->PSC = 16000 - 1;      // 1 tick = 1 ms
  TIM2->ARR = 1000 - 1;       // 1000 ticks = 1 s
  TIM2->EGR = 1; TIM2->SR = 0;
  TIM2->DIER |= 1;
  NVIC_EnableIRQ(TIM2_IRQn);
  TIM2->CR1 |= 1;
  while (1) { }
}
`,
        result: "LD1 changes once a second.",
        note: "Time = (PSC + 1) × (ARR + 1) / 16 MHz = 16000 × 1000 / 16 000 000 = 1 s.",
        check: (t) => { const n = t.changes("LD1", 3100); return n === 3; },
      },
      {
        title: "Two speeds from one timer",
        code: `${H}volatile int ticks = 0;

void TIM2_IRQHandler(void)
{
  if (TIM2->SR & 1) {
    TIM2->SR &= ~1U;
    ticks++;                                   // every 100 ms
    GPIOB->ODR ^= (1 << 0);                    // LD1: fast
    if (ticks % 5 == 0) GPIOB->ODR ^= (1 << 7); // LD2: 5 times slower
  }
}

int main(void)
{
${LEDS_OUT}
  RCC->APB1ENR |= (1 << 0);
  TIM2->PSC = 16000 - 1;
  TIM2->ARR = 100 - 1;        // 100 ms
  TIM2->EGR = 1; TIM2->SR = 0;
  TIM2->DIER |= 1;
  NVIC_EnableIRQ(TIM2_IRQn);
  TIM2->CR1 |= 1;
  while (1) { }
}
`,
        result: "LD1 flickers every 100 ms, LD2 changes every 500 ms.",
        note: "One timer can drive many jobs: count its ticks and do each job every N ticks.",
        check: (t) => { const a = t.changes("LD1", 1000); return a >= 9 && a <= 11; },
      },
      {
        title: "Polling UIF without an interrupt",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  RCC->APB1ENR |= (1 << 0);
  GPIOB->MODER = (GPIOB->MODER & ~(3U << 28)) | (1U << 28);

  TIM2->PSC = 16000 - 1;
  TIM2->ARR = 250 - 1;
  TIM2->EGR = 1; TIM2->SR = 0;
  TIM2->CR1 |= 1;

  while (1) {
    if (TIM2->SR & 1) {          // the timer wrapped
      TIM2->SR &= ~1U;
      GPIOB->ODR ^= (1 << 14);   // LD3
    }
  }
}
`,
        result: "LD3 blinks every 250 ms, with no interrupt at all.",
        note: "The timer still keeps exact time; main just checks the flag. Good when there is nothing else to do.",
        check: (t) => { const n = t.changes("LD3", 1000); return n >= 3 && n <= 5; },
      },
      {
        title: "Forgetting to clear UIF",
        code: `${H}void TIM2_IRQHandler(void)
{
  GPIOB->ODR ^= (1 << 0);     // SR never cleared
}

int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  RCC->APB1ENR |= (1 << 0);
  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;
  TIM2->PSC = 16000 - 1;
  TIM2->ARR = 500 - 1;
  TIM2->EGR = 1; TIM2->SR = 0;
  TIM2->DIER |= 1;
  NVIC_EnableIRQ(TIM2_IRQn);
  TIM2->CR1 |= 1;
  while (1) { }
}
`,
        result: "After 500 ms the simulator stops: \"TIM2_IRQHandler keeps firing without main() getting a turn\".",
        note: "UIF stays 1, so the handler runs again the moment it returns.",
        check: (t) => { t.run(800); return t.r.error !== null && /keeps firing/.test(t.r.error); },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["RCC->APB1ENR |= (1 << 0);", "TIM2 clock"],
      ["TIMx->PSC = P - 1;", "divide the 16 MHz clock by P"],
      ["TIMx->ARR = A - 1;", "wrap after A ticks"],
      ["period = P × A / 16 MHz", "for example 16000 × 500 → 0.5 s"],
      ["TIMx->EGR = 1; TIMx->SR = 0;", "load PSC now, clear the flag that causes"],
      ["TIMx->DIER |= 1;", "UIE: interrupt on update"],
      ["TIMx->CR1 |= 1;", "CEN: start"],
      ["TIMx->SR &= ~1U;", "clear UIF in the handler"],
    ],
    troubleshoot: [
      { error: "The first period is wrong (much faster)", why: "PSC only loads at the next update event.", fix: "TIM2->EGR = 1; then TIM2->SR = 0; before starting." },
      { error: "keeps firing without main() getting a turn", why: "UIF wasn't cleared in the handler.", fix: "TIM2->SR &= ~1U; first thing in the handler." },
      { error: "The handler never runs", why: "Missing DIER, NVIC_EnableIRQ, CEN or the TIM2 clock.", fix: "Check all four in the register view." },
      { error: "Timing is off by one tick", why: "PSC and ARR count from 0.", fix: "Write the value you want minus 1." },
    ],
  },

  "pwm-dimming": {
    examples: [
      {
        title: "Half brightness",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  RCC->APB1ENR |= (1 << 1);                       // TIM3
  GPIOB->MODER  = (GPIOB->MODER & ~3U) | 2U;      // PB0 AF
  GPIOB->AFR[0] = (GPIOB->AFR[0] & ~0xFU) | 2U;   // AF2 = TIM3_CH3

  TIM3->PSC = 16 - 1;
  TIM3->ARR = 1000 - 1;
  TIM3->CCMR2 = (TIM3->CCMR2 & ~(7U << 4)) | (6U << 4) | (1U << 3);
  TIM3->CCR3 = 500;                               // 500 / 1000 = 50 %
  TIM3->CCER |= (1 << 8);
  TIM3->EGR = 1;
  TIM3->CR1 |= 1;
  while (1) { }
}
`,
        result: "LD1 glows at half brightness.",
        note: "Duty = CCR3 / (ARR + 1). The LED is on half of every millisecond, too fast to see flicker.",
        check: (t) => { t.run(50); return Math.abs(t.r.mcu.ledBrightness("LD1") - 0.5) < 0.02; },
      },
      {
        title: "Breathing: fade up and down",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  RCC->APB1ENR |= (1 << 1);
  GPIOB->MODER  = (GPIOB->MODER & ~3U) | 2U;
  GPIOB->AFR[0] = (GPIOB->AFR[0] & ~0xFU) | 2U;
  TIM3->PSC = 16 - 1;
  TIM3->ARR = 1000 - 1;
  TIM3->CCMR2 = (TIM3->CCMR2 & ~(7U << 4)) | (6U << 4) | (1U << 3);
  TIM3->CCER |= (1 << 8);
  TIM3->EGR = 1;
  TIM3->CR1 |= 1;

  while (1) {
    for (int d = 0; d <= 1000; d += 20) { TIM3->CCR3 = d; delay_ms(10); }
    for (int d = 1000; d >= 0; d -= 20) { TIM3->CCR3 = d; delay_ms(10); }
  }
}
`,
        result: "LD1 slowly brightens and dims, about once a second.",
        note: "Changing CCR3 while the timer runs is safe because preload (bit 3) applies it at the next period.",
        check: (t) => { t.run(150); const a = t.r.mcu.ledBrightness("LD1"); t.run(300); const b = t.r.mcu.ledBrightness("LD1"); return b > a; },
      },
      {
        title: "PWM mode 2: the opposite",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  RCC->APB1ENR |= (1 << 1);
  GPIOB->MODER  = (GPIOB->MODER & ~3U) | 2U;
  GPIOB->AFR[0] = (GPIOB->AFR[0] & ~0xFU) | 2U;
  TIM3->PSC = 16 - 1;
  TIM3->ARR = 1000 - 1;
  TIM3->CCMR2 = (TIM3->CCMR2 & ~(7U << 4)) | (7U << 4) | (1U << 3);   // 111 = mode 2
  TIM3->CCR3 = 250;
  TIM3->CCER |= (1 << 8);
  TIM3->EGR = 1;
  TIM3->CR1 |= 1;
  while (1) { }
}
`,
        result: "LD1 is at 75 % brightness, not 25 %.",
        note: "Mode 1 is high while the count is below CCR; mode 2 is low then. Useful for LEDs wired to 3.3 V instead of GND.",
        check: (t) => { t.run(50); return Math.abs(t.r.mcu.ledBrightness("LD1") - 0.75) < 0.02; },
      },
      {
        title: "Forgetting CCER",
        code: `${H}int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  RCC->APB1ENR |= (1 << 1);
  GPIOB->MODER  = (GPIOB->MODER & ~3U) | 2U;
  GPIOB->AFR[0] = (GPIOB->AFR[0] & ~0xFU) | 2U;
  TIM3->PSC = 16 - 1;
  TIM3->ARR = 1000 - 1;
  TIM3->CCMR2 = (TIM3->CCMR2 & ~(7U << 4)) | (6U << 4) | (1U << 3);
  TIM3->CCR3 = 500;
  // TIM3->CCER |= (1 << 8);   <- missing
  TIM3->EGR = 1;
  TIM3->CR1 |= 1;
  while (1) { }
}
`,
        result: "LD1 stays dark. The timer runs, but its output never reaches the pin.",
        note: "CC3E in CCER is the switch between channel 3 and its pin.",
        check: (t) => { t.run(50); return t.r.mcu.ledBrightness("LD1") === 0; },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["GPIOB->MODER: 10, AFR[0] = 2", "PB0 as TIM3_CH3"],
      ["frequency = 16 MHz / (PSC+1) / (ARR+1)", "16 / 16 / 1000 → 1 kHz"],
      ["duty = CCR / (ARR + 1)", "250 / 1000 → 25 %"],
      ["CCMR2 OC3M = 110 / 111", "PWM mode 1 / mode 2"],
      ["CCMR2 bit 3 (OC3PE)", "preload: CCR changes at the next period"],
      ["CCER |= (1 << 8)", "CC3E: connect channel 3 to the pin"],
      ["EGR = 1; CR1 |= 1;", "load the settings and start"],
    ],
    troubleshoot: [
      { error: "The LED stays off", why: "CCER isn't set, the pin isn't in AF mode, or the AF number is wrong.", fix: "CC3E in CCER, MODER = 10, AFR = 2 for TIM3 on PB0." },
      { error: "The LED flickers visibly", why: "The PWM frequency is too low (under ~100 Hz).", fix: "Smaller PSC or ARR; 1 kHz is a safe choice." },
      { error: "Brightness never changes", why: "The PWM mode bits in CCMR are still 000 (frozen).", fix: "OC3M = 110 for PWM mode 1." },
      { error: "100 % brightness at any CCR", why: "CCR is larger than ARR.", fix: "Keep CCR between 0 and ARR + 1." },
    ],
  },

  "adc-read": {
    examples: [
      {
        title: "Convert the reading to millivolts",
        code: `${H}int main(void)
{
${LEDS_OUT}
  RCC->AHB1ENR |= (1 << 0);
  RCC->APB2ENR |= (1 << 8);
  GPIOA->MODER |= (3U << 6);              // PA3 analog
  ADC1->SQR3 = 3;
  ADC1->CR2 |= 1;

  while (1) {
    ADC1->CR2 |= (1 << 30);
    while (!(ADC1->SR & (1 << 1))) { }
    uint32_t mv = ADC1->DR * 3300 / 4095;  // 0..4095 -> 0..3300 mV
    if (mv > 1600 && mv < 1700) GPIOB->BSRR = (1 << 0);   // about 1.65 V
    else                        GPIOB->BSRR = (1 << 16);
    delay_ms(20);
  }
}
`,
        result: "With the A0 knob in the middle (1.65 V), LD1 is on. Turn it and LD1 goes off.",
        note: "Multiply before dividing: DR / 4095 would always be 0 in integer maths.",
        check: (t) => { t.run(100); return t.led("LD1"); },
      },
      {
        title: "Average 8 readings",
        code: `${H}uint32_t adc_read(void)
{
  ADC1->CR2 |= (1 << 30);
  while (!(ADC1->SR & (1 << 1))) { }
  return ADC1->DR;
}

int main(void)
{
${LEDS_OUT}
  RCC->AHB1ENR |= (1 << 0);
  RCC->APB2ENR |= (1 << 8);
  GPIOA->MODER |= (3U << 6);
  ADC1->SQR3 = 3;
  ADC1->CR2 |= 1;

  while (1) {
    uint32_t sum = 0;
    for (int i = 0; i < 8; i++) sum += adc_read();
    uint32_t avg = sum / 8;
    if (avg > 2048) GPIOB->BSRR = (1 << 14) | (1 << 16);   // red: above half
    else            GPIOB->BSRR = (1 << 0)  | (1 << 30);   // green: below half
    delay_ms(20);
  }
}
`,
        result: "Green below the middle of the knob, red above it, without flickering at the edge.",
        note: "Real sensors are noisy. Averaging a few readings is the simplest filter.",
        check: (t) => { t.r.mcu.analog.PA3 = 2.5; t.run(100); return t.led("LD3") && !t.led("LD1"); },
      },
      {
        title: "A different pin: PC0 is channel 10",
        code: `${H}int main(void)
{
${LEDS_OUT}
  RCC->AHB1ENR |= (1 << 0) | (1 << 2);
  RCC->APB2ENR |= (1 << 8);
  GPIOC->MODER |= (3U << 0);              // PC0 analog
  ADC1->SQR3 = 10;                        // channel 10 = PC0
  ADC1->CR2 |= 1;

  while (1) {
    ADC1->CR2 |= (1 << 30);
    while (!(ADC1->SR & (1 << 1))) { }
    if (ADC1->DR > 2048) GPIOB->BSRR = (1 << 7);
    else                 GPIOB->BSRR = (1 << 23);
    delay_ms(20);
  }
}
`,
        result: "LD2 follows the PC0 knob instead of A0.",
        note: "Every analog pin has a channel number in the datasheet. SQR3 picks which one to convert.",
        check: (t) => { t.r.mcu.analog.PC0 = 3.0; t.run(100); const on = t.led("LD2"); t.r.mcu.analog.PC0 = 0.5; t.run(100); return on && !t.led("LD2"); },
      },
      {
        title: "Forgetting the analog mode",
        code: `${H}int main(void)
{
${LEDS_OUT}
  RCC->AHB1ENR |= (1 << 0);
  RCC->APB2ENR |= (1 << 8);
  // GPIOA->MODER |= (3U << 6);   <- missing
  ADC1->SQR3 = 3;
  ADC1->CR2 |= 1;

  while (1) {
    ADC1->CR2 |= (1 << 30);
    while (!(ADC1->SR & (1 << 1))) { }
    if (ADC1->DR > 1000) GPIOB->BSRR = (1 << 0);
    delay_ms(20);
  }
}
`,
        result: "The value is wrong or stuck, and the simulator warns that PA3 isn't in analog mode.",
        note: "As a digital input, the pin's input circuit disturbs the voltage the ADC measures.",
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["RCC->APB2ENR |= (1 << 8);", "ADC1 clock"],
      ["GPIOx->MODER: 11", "analog mode for the pin"],
      ["ADC1->SQR3 = ch;", "which channel to convert (PA3 = 3, PC0 = 10, PC3 = 13)"],
      ["ADC1->CR2 |= 1;", "ADON: switch the ADC on"],
      ["ADC1->CR2 |= (1 << 30);", "SWSTART: start one conversion"],
      ["ADC1->SR & (1 << 1)", "EOC: the result is ready"],
      ["ADC1->DR", "the result, 0..4095 (reading it clears EOC)"],
      ["mV = DR * 3300 / 4095", "convert to millivolts"],
    ],
    troubleshoot: [
      { error: "The program hangs in the EOC loop", why: "ADON isn't set, the ADC clock is off, or SWSTART was never written.", fix: "Check APB2ENR bit 8, CR2 bit 0, then CR2 bit 30 each time." },
      { error: "The value is always 0 or 4095", why: "Wrong channel in SQR3, or the pin isn't in analog mode.", fix: "Look up the pin's channel number; set MODER to 11." },
      { error: "mV is always 0", why: "DR / 4095 * 3300 divides first, and integer division drops the fraction.", fix: "Multiply first: DR * 3300 / 4095." },
      { error: "The reading jumps around", why: "Noise on the wire or a short sample time.", fix: "Average several readings, or raise SMPR." },
    ],
  },

  "i2c-temperature": {
    examples: [
      {
        title: "Half degrees from the second byte",
        code: `${H}#define SENSOR 0x48

int main(void)
{
${LEDS_OUT}
  RCC->APB1ENR |= (1 << 21);
  GPIOB->MODER  = (GPIOB->MODER & ~(0xFU << 16)) | (0xAU << 16);
  GPIOB->OTYPER |= (1 << 8) | (1 << 9);
  GPIOB->PUPDR  = (GPIOB->PUPDR & ~(0xFU << 16)) | (0x5U << 16);
  GPIOB->AFR[1] = (GPIOB->AFR[1] & ~0xFFU) | 0x44U;
  I2C1->TIMINGR = 0x00303D5B;
  I2C1->CR1 |= 1;

  I2C1->CR2 = (SENSOR << 1) | (1 << 16) | (1 << 13);
  while (!(I2C1->ISR & (1 << 1))) { }
  I2C1->TXDR = 0x00;
  while (!(I2C1->ISR & (1 << 6))) { }
  I2C1->CR2 = (SENSOR << 1) | (1 << 10) | (2 << 16) | (1 << 25) | (1 << 13);
  while (!(I2C1->ISR & (1 << 2))) { }
  uint8_t msb = I2C1->RXDR;
  while (!(I2C1->ISR & (1 << 2))) { }
  uint8_t lsb = I2C1->RXDR;

  int half_degrees = msb * 2 + (lsb >> 7);   // 24.5 °C -> 49
  if (half_degrees == 49) GPIOB->BSRR = (1 << 7);   // LD2: exactly 24.5
  while (1) { }
}
`,
        result: "LD2 lights: the sensor reads 24.5 °C, which is 49 half-degrees.",
        note: "The LM75's top bit of the second byte is the 0.5 °C bit. Working in half-degrees keeps everything in whole numbers.",
        check: (t) => { t.run(100); return t.led("LD2"); },
      },
      {
        title: "A wrong address gets no answer",
        code: `${H}int main(void)
{
${LEDS_OUT}
  RCC->APB1ENR |= (1 << 21);
  GPIOB->MODER  = (GPIOB->MODER & ~(0xFU << 16)) | (0xAU << 16);
  GPIOB->OTYPER |= (1 << 8) | (1 << 9);
  GPIOB->PUPDR  = (GPIOB->PUPDR & ~(0xFU << 16)) | (0x5U << 16);
  GPIOB->AFR[1] = (GPIOB->AFR[1] & ~0xFFU) | 0x44U;
  I2C1->TIMINGR = 0x00303D5B;
  I2C1->CR1 |= 1;

  I2C1->CR2 = (0x49 << 1) | (1 << 16) | (1 << 25) | (1 << 13);   // nobody at 0x49
  while (!(I2C1->ISR & ((1 << 1) | (1 << 4)))) { }              // TXIS or NACKF
  if (I2C1->ISR & (1 << 4)) GPIOB->BSRR = (1 << 14);             // LD3: NACK
  else                      GPIOB->BSRR = (1 << 0);
  while (1) { }
}
`,
        result: "LD3 (red) lights: no device answered at 0x49.",
        note: "NACKF (bit 4) tells you the address wasn't acknowledged. Always check it, or your loop waits forever for TXIS.",
        check: (t) => { t.run(100); return t.led("LD3") && !t.led("LD1"); },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["PB8 / PB9 in AF4, open-drain, pull-up", "I2C1 SCL / SDA"],
      ["I2C1->TIMINGR = 0x00303D5B;", "100 kHz with a 16 MHz clock"],
      ["CR2: addr << 1, NBYTES << 16", "who, and how many bytes"],
      ["CR2 bit 10 / 13 / 25", "RD_WRN (read) / START / AUTOEND (send STOP)"],
      ["ISR bit 1 / 2 / 4 / 5 / 6", "TXIS / RXNE / NACKF / STOPF / TC"],
      ["TXDR / RXDR", "the byte to send / the byte received"],
      ["LM75 at 0x48, register 0x00", "temperature: MSB = °C, LSB bit 7 = 0.5 °C"],
    ],
    troubleshoot: [
      { error: "Stuck waiting for TXIS", why: "The device didn't answer (NACK): wrong address, missing pull-ups, or SDA/SCL swapped.", fix: "Check NACKF, the address (7-bit, shifted left by 1) and the wiring." },
      { error: "Every reading is 0xFF", why: "Nothing drives the bus; the pull-ups read as all ones.", fix: "Check power and ground to the sensor." },
      { error: "The address 0x90 doesn't work", why: "Datasheets sometimes give the 8-bit address with the R/W bit included.", fix: "Use 0x48 (7-bit) and shift it: 0x48 << 1." },
      { error: "The bus hangs after a reset", why: "A device is still holding SDA low mid-transfer.", fix: "Toggle SCL 9 times as GPIO before enabling I2C, or power-cycle the sensor." },
    ],
  },

  "spi-who-am-i": {
    examples: [
      {
        title: "Forgetting the read bit",
        code: `${H}uint8_t spi_xfer(uint8_t b)
{
  while (!(SPI1->SR & (1 << 1))) { }
  *(volatile uint8_t *)&SPI1->DR = b;
  while (!(SPI1->SR & (1 << 0))) { }
  return *(volatile uint8_t *)&SPI1->DR;
}

int main(void)
{
  RCC->AHB1ENR |= (1 << 0) | (1 << 1) | (1 << 3);
  RCC->APB2ENR |= (1 << 12);
  GPIOA->MODER  = (GPIOA->MODER & ~(0x3FU << 10)) | (0x2AU << 10);
  GPIOA->AFR[0] = (GPIOA->AFR[0] & ~0xFFF00000U) | 0x55500000U;
  GPIOD->MODER  = (GPIOD->MODER & ~(3U << 28)) | (1U << 28);
  GPIOD->BSRR   = (1 << 14);
  GPIOB->MODER  = (GPIOB->MODER & ~((3U << 0) | (3U << 28))) | (1U << 0) | (1U << 28);
  SPI1->CR1 = (1 << 2) | (1 << 9) | (1 << 8) | (3U << 3);
  SPI1->CR2 = (7U << 8) | (1 << 12);
  SPI1->CR1 |= (1 << 6);

  GPIOD->BSRR = (1 << 30);
  spi_xfer(0x0F);                 // 0x0F without 0x80: a WRITE to WHO_AM_I
  uint8_t id = spi_xfer(0xFF);
  GPIOD->BSRR = (1 << 14);

  if (id == 0x33) GPIOB->BSRR = (1 << 0);
  else            GPIOB->BSRR = (1 << 14);
  while (1) { }
}
`,
        result: "LD3 (red): the sensor treated it as a write and sent nothing back.",
        note: "Many SPI sensors use the top bit of the first byte to mean read (1) or write (0).",
        check: (t) => { t.run(100); return t.led("LD3") && !t.led("LD1"); },
      },
      {
        title: "Forgetting chip select",
        code: `${H}uint8_t spi_xfer(uint8_t b)
{
  while (!(SPI1->SR & (1 << 1))) { }
  *(volatile uint8_t *)&SPI1->DR = b;
  while (!(SPI1->SR & (1 << 0))) { }
  return *(volatile uint8_t *)&SPI1->DR;
}

int main(void)
{
  RCC->AHB1ENR |= (1 << 0) | (1 << 1) | (1 << 3);
  RCC->APB2ENR |= (1 << 12);
  GPIOA->MODER  = (GPIOA->MODER & ~(0x3FU << 10)) | (0x2AU << 10);
  GPIOA->AFR[0] = (GPIOA->AFR[0] & ~0xFFF00000U) | 0x55500000U;
  GPIOD->MODER  = (GPIOD->MODER & ~(3U << 28)) | (1U << 28);
  GPIOD->BSRR   = (1 << 14);      // CS high...
  GPIOB->MODER  = (GPIOB->MODER & ~((3U << 0) | (3U << 28))) | (1U << 0) | (1U << 28);
  SPI1->CR1 = (1 << 2) | (1 << 9) | (1 << 8) | (3U << 3);
  SPI1->CR2 = (7U << 8) | (1 << 12);
  SPI1->CR1 |= (1 << 6);

  // ...and never pulled low
  spi_xfer(0x80 | 0x0F);
  uint8_t id = spi_xfer(0xFF);

  if (id == 0x33) GPIOB->BSRR = (1 << 0);
  else            GPIOB->BSRR = (1 << 14);
  while (1) { }
}
`,
        result: "LD3 (red): the clock ran, but the sensor wasn't listening.",
        note: "A device only answers while its CS line is low. That's how several devices share one SPI bus.",
        check: (t) => { t.run(100); return t.led("LD3") && !t.led("LD1"); },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["PA5 / PA6 / PA7 in AF5", "SPI1 SCK / MISO / MOSI"],
      ["PD14 as output", "chip select (CS), driven by you"],
      ["CR1: MSTR, SSM, SSI, BR = 011", "master, software CS, PCLK/16"],
      ["CR2: DS = 0111, FRXTH", "8-bit frames, RXNE after 1 byte"],
      ["CR1 |= (1 << 6)", "SPE: enable"],
      ["*(volatile uint8_t *)&SPI1->DR", "8-bit access, so one frame is sent"],
      ["0x80 | reg", "read a register (top bit = 1)"],
    ],
    troubleshoot: [
      { error: "The ID reads 0xFF or 0x00", why: "CS isn't low, the read bit is missing, or MISO isn't wired.", fix: "Pull CS low around the transfer, use 0x80 | reg, check PA6." },
      { error: "Two bytes are sent for each write", why: "A 16-bit write to DR packs two frames.", fix: "Write DR through a uint8_t pointer." },
      { error: "Stuck waiting for RXNE", why: "SPE isn't set, or FRXTH is 0 so RXNE waits for 16 bits.", fix: "Set SPE last, and FRXTH in CR2." },
      { error: "The ID is shifted (0x66 instead of 0x33)", why: "Wrong clock mode (CPOL/CPHA) for the sensor.", fix: "Match the datasheet's SPI mode, usually mode 0 or 3." },
    ],
  },
};
