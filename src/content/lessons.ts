import type { Runner } from "@/sim/runtime";

export interface DocRef {
  doc: "RM0410" | "UM1974" | "DS11532";
  section: string;
}

export interface Step {
  title: string;
  detail: string;
  code?: string;
  ref?: DocRef;
}

export interface Check {
  id: string;
  label: string;
  /** Evaluated every frame while code runs. Once true it stays passed. */
  test: (r: Runner, code: string, passed: Set<string>) => boolean;
}

export interface Lesson {
  slug: string;
  title: string;
  level: "Beginner" | "Advanced" | "Pro";
  track: string;
  minutes: number;
  summary: string;
  goal: string;
  realWorld: string;
  steps: Step[];
  hal: string;
  solution: string;
  starter: string;
  mapping: { hal: string; registers: string }[];
  checks: Check[];
  tryNext: string;
}

export const DOCS: Record<DocRef["doc"], { title: string; url: string }> = {
  RM0410: {
    title: "RM0410 Reference manual, STM32F76xxx and STM32F77xxx",
    url: "https://www.st.com/en/microcontrollers-microprocessors/stm32f767zi.html#documentation",
  },
  UM1974: {
    title: "UM1974 User manual, STM32 Nucleo-144 boards",
    url: "https://www.st.com/en/evaluation-tools/nucleo-f767zi.html#documentation",
  },
  DS11532: {
    title: "DS11532 Datasheet, STM32F765xx / STM32F767xx",
    url: "https://www.st.com/en/microcontrollers-microprocessors/stm32f767zi.html#documentation",
  },
};

const usesRegistersOnly = (code: string) => !/\bHAL_\w+\s*\(|__HAL_RCC/.test(code);

export const LESSONS: Lesson[] = [
  {
    slug: "gpio-output",
    title: "Turn on an LED with registers",
    level: "Beginner",
    track: "GPIO",
    minutes: 15,
    summary: "Enable a clock, set a pin to output and drive it high: the three steps behind every GPIO output.",
    goal: "Turn on LD1, the green LED on pin PB0, without using HAL.",
    realWorld: "Every status LED, relay driver, buzzer or chip-select line starts with exactly these steps.",
    steps: [
      {
        title: "Find the pin",
        detail: "On the NUCLEO-F767ZI, the green LED LD1 is wired to PB0: port B, pin 0. The board's user manual lists every LED and button.",
        ref: { doc: "UM1974", section: "LEDs" },
      },
      {
        title: "Turn on the port's clock",
        detail: "After reset, almost every peripheral has its clock switched off to save power. Writes to a peripheral with no clock are ignored. GPIOB's clock is bit 1 (GPIOBEN) of RCC->AHB1ENR.",
        code: "RCC->AHB1ENR |= (1 << 1);   // GPIOBEN",
        ref: { doc: "RM0410", section: "RCC AHB1 peripheral clock enable register (RCC_AHB1ENR)" },
      },
      {
        title: "Make the pin an output",
        detail: "MODER gives each pin two bits: 00 input, 01 output, 10 alternate function, 11 analog. Pin n uses bits 2n+1 and 2n. Clear both bits first, then set 01.",
        code: "GPIOB->MODER &= ~(3U << (0 * 2));\nGPIOB->MODER |=  (1U << (0 * 2));",
        ref: { doc: "RM0410", section: "GPIO port mode register (GPIOx_MODER)" },
      },
      {
        title: "Leave type and speed at their defaults",
        detail: "OTYPER = 0 means push-pull, which suits an LED. The reset speed is fine for something that changes this slowly, so no writes are needed.",
        ref: { doc: "RM0410", section: "GPIO port output type register (GPIOx_OTYPER)" },
      },
      {
        title: "Drive the pin high",
        detail: "Set bit 0 of ODR. BSRR does the same in one atomic write: writing 1 to bit n sets pin n, writing 1 to bit n+16 clears it.",
        code: "GPIOB->ODR |= (1 << 0);\n// or: GPIOB->BSRR = (1 << 0);",
        ref: { doc: "RM0410", section: "GPIO port bit set/reset register (GPIOx_BSRR)" },
      },
    ],
    hal: `int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOB_CLK_ENABLE();

  GPIO_InitTypeDef init = {0};
  init.Pin   = GPIO_PIN_0;
  init.Mode  = GPIO_MODE_OUTPUT_PP;
  init.Pull  = GPIO_NOPULL;
  init.Speed = GPIO_SPEED_FREQ_LOW;
  HAL_GPIO_Init(GPIOB, &init);

  HAL_GPIO_WritePin(GPIOB, GPIO_PIN_0, GPIO_PIN_SET);
  while (1) { }
}
`,
    solution: `#include "stm32f7xx.h"

int main(void)
{
  // 1. Clock for GPIOB
  RCC->AHB1ENR |= (1 << 1);

  // 2. PB0 as output (MODER0 = 01)
  GPIOB->MODER &= ~(3U << (0 * 2));
  GPIOB->MODER |=  (1U << (0 * 2));

  // 3. Drive PB0 high
  GPIOB->ODR |= (1 << 0);

  while (1) { }
}
`,
    starter: `#include "stm32f7xx.h"

int main(void)
{
  // Step 1: turn on the clock for GPIOB (RCC->AHB1ENR, bit 1)


  // Step 2: set PB0 to output mode (GPIOB->MODER, bits 1:0 = 01)


  // Step 3: drive PB0 high (GPIOB->ODR, bit 0)


  while (1) { }
}
`,
    mapping: [
      { hal: "__HAL_RCC_GPIOB_CLK_ENABLE();", registers: "RCC->AHB1ENR |= (1 << 1);" },
      { hal: "init.Mode = GPIO_MODE_OUTPUT_PP;\nHAL_GPIO_Init(GPIOB, &init);", registers: "GPIOB->OSPEEDR, OTYPER, PUPDR set,\nthen GPIOB->MODER bits 1:0 = 01" },
      { hal: "HAL_GPIO_WritePin(GPIOB, GPIO_PIN_0, GPIO_PIN_SET);", registers: "GPIOB->BSRR = (1 << 0);" },
    ],
    checks: [
      { id: "clock", label: "GPIOB clock is on", test: (r) => (r.mcu.snapshot()["RCC.AHB1ENR"] & 2) !== 0 },
      { id: "mode", label: "PB0 is an output", test: (r) => r.mcu.pinMode("B", 0) === 1 },
      { id: "led", label: "LD1 is lit", test: (r) => r.mcu.ledOn("LD1") },
      { id: "regs", label: "Done with registers only, no HAL calls", test: (r, code, p) => p.has("led") && usesRegistersOnly(code) },
    ],
    tryNext: "Light all three LEDs: LD2 is on PB7 and LD3 is on PB14. Can you set all three MODER fields in one write?",
  },
  {
    slug: "blink",
    title: "Blink an LED with BSRR",
    level: "Beginner",
    track: "GPIO",
    minutes: 15,
    summary: "Toggle a pin in a loop and learn why BSRR is safer than read-modify-write on ODR.",
    goal: "Blink LD2, the blue LED on PB7, on for 250 ms and off for 250 ms.",
    realWorld: "Heartbeat LEDs tell a technician at a glance that firmware is alive. The same loop drives buzzers and simple PWM.",
    steps: [
      {
        title: "Set up PB7 as an output",
        detail: "Same pattern as before: GPIOB clock on, then MODER7 (bits 15:14) = 01.",
        code: "RCC->AHB1ENR |= (1 << 1);\nGPIOB->MODER = (GPIOB->MODER & ~(3U << 14)) | (1U << 14);",
        ref: { doc: "RM0410", section: "GPIO port mode register (GPIOx_MODER)" },
      },
      {
        title: "Set and clear the pin with BSRR",
        detail: "ODR |= reads the register, changes it and writes it back. If an interrupt changes ODR in between, its change is lost. BSRR has no read: bit 7 sets PB7, bit 23 (7 + 16) clears it.",
        code: "GPIOB->BSRR = (1 << 7);          // PB7 high\nGPIOB->BSRR = (1 << (7 + 16));   // PB7 low",
        ref: { doc: "RM0410", section: "GPIO port bit set/reset register (GPIOx_BSRR)" },
      },
      {
        title: "Wait between changes",
        detail: "delay_ms(n) pauses for n milliseconds. On real hardware this is usually HAL_Delay(), which counts SysTick interrupts. Both work in the simulator.",
        code: "delay_ms(250);",
      },
      {
        title: "Loop forever",
        detail: "Firmware never returns from main(). Put the blink inside while (1).",
      },
    ],
    hal: `int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOB_CLK_ENABLE();

  GPIO_InitTypeDef init = {0};
  init.Pin  = GPIO_PIN_7;
  init.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIOB, &init);

  while (1) {
    HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_7);
    HAL_Delay(250);
  }
}
`,
    solution: `#include "stm32f7xx.h"
#define LED_PIN 7

int main(void)
{
  RCC->AHB1ENR |= (1 << 1);
  GPIOB->MODER = (GPIOB->MODER & ~(3U << (LED_PIN * 2))) | (1U << (LED_PIN * 2));

  while (1) {
    GPIOB->BSRR = (1 << LED_PIN);          // on
    delay_ms(250);
    GPIOB->BSRR = (1 << (LED_PIN + 16));   // off
    delay_ms(250);
  }
}
`,
    starter: `#include "stm32f7xx.h"
#define LED_PIN 7

int main(void)
{
  // Clock for GPIOB and PB7 as output


  while (1) {
    // LED on with BSRR, wait 250 ms
    // LED off with BSRR, wait 250 ms

  }
}
`,
    mapping: [
      { hal: "HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_7);", registers: "odr = GPIOB->ODR;\nGPIOB->BSRR = ((odr & pin) << 16) | (~odr & pin);" },
      { hal: "HAL_Delay(250);", registers: "Counts 250 SysTick interrupts (1 ms each)" },
    ],
    checks: [
      { id: "out", label: "PB7 is an output", test: (r) => r.mcu.pinMode("B", 7) === 1 },
      { id: "blink", label: "LD2 has blinked at least 3 times", test: (r) => r.mcu.traces.PB7.filter((p) => p.v === 1).length >= 3 },
      { id: "bsrr", label: "Used BSRR for the pin changes", test: (_r, code, p) => p.has("blink") && /BSRR/.test(code) },
      { id: "regs", label: "Done with registers only, no HAL calls", test: (r, code, p) => p.has("blink") && usesRegistersOnly(code) },
    ],
    tryNext: "Make LD1, LD2 and LD3 chase each other: green, blue, red, repeat.",
  },
  {
    slug: "button-polling",
    title: "Read a button (GPIO input)",
    level: "Beginner",
    track: "GPIO",
    minutes: 15,
    summary: "Read IDR in a loop and copy the button state to an LED.",
    goal: "Light LD3 (red, PB14) while the blue user button B1 (PC13) is held down.",
    realWorld: "Limit switches, door sensors and keypads are all read this way when timing is not critical.",
    steps: [
      {
        title: "Know how the button is wired",
        detail: "B1 connects PC13 to 3.3 V when pressed, and the board has its own resistor holding the pin low otherwise. So pressed reads 1 and released reads 0, and no internal pull resistor is needed.",
        ref: { doc: "UM1974", section: "Push-buttons" },
      },
      {
        title: "Turn on both port clocks",
        detail: "The LED is on port B (bit 1) and the button on port C (bit 2), so enable both in one write.",
        code: "RCC->AHB1ENR |= (1 << 1) | (1 << 2);",
        ref: { doc: "RM0410", section: "RCC AHB1 peripheral clock enable register (RCC_AHB1ENR)" },
      },
      {
        title: "PB14 output, PC13 input",
        detail: "PB14 uses MODER bits 29:28 = 01. PC13 uses bits 27:26 = 00 (input), which is already the reset value, but writing it makes the code clear.",
        code: "GPIOB->MODER = (GPIOB->MODER & ~(3U << 28)) | (1U << 28);\nGPIOC->MODER &= ~(3U << 26);",
      },
      {
        title: "Read IDR and copy it to the LED",
        detail: "IDR shows the live level of every pin on the port. Test bit 13, then set or clear PB14 with BSRR.",
        code: "if (GPIOC->IDR & (1 << 13)) GPIOB->BSRR = (1 << 14);\nelse                        GPIOB->BSRR = (1 << 30);",
        ref: { doc: "RM0410", section: "GPIO port input data register (GPIOx_IDR)" },
      },
    ],
    hal: `int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();

  GPIO_InitTypeDef init = {0};
  init.Pin  = GPIO_PIN_14;
  init.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIOB, &init);

  init.Pin  = GPIO_PIN_13;
  init.Mode = GPIO_MODE_INPUT;
  init.Pull = GPIO_NOPULL;
  HAL_GPIO_Init(GPIOC, &init);

  while (1) {
    GPIO_PinState s = HAL_GPIO_ReadPin(GPIOC, GPIO_PIN_13);
    HAL_GPIO_WritePin(GPIOB, GPIO_PIN_14, s);
  }
}
`,
    solution: `#include "stm32f7xx.h"

int main(void)
{
  RCC->AHB1ENR |= (1 << 1) | (1 << 2);                       // GPIOB, GPIOC
  GPIOB->MODER = (GPIOB->MODER & ~(3U << 28)) | (1U << 28);  // PB14 output
  GPIOC->MODER &= ~(3U << 26);                               // PC13 input

  while (1) {
    if (GPIOC->IDR & (1 << 13)) GPIOB->BSRR = (1 << 14);       // pressed: LED on
    else                        GPIOB->BSRR = (1 << (14 + 16)); // released: LED off
  }
}
`,
    starter: `#include "stm32f7xx.h"

int main(void)
{
  // Clocks for GPIOB and GPIOC

  // PB14 output, PC13 input

  while (1) {
    // If PC13 reads 1, turn LD3 on, otherwise off

  }
}
`,
    mapping: [
      { hal: "HAL_GPIO_ReadPin(GPIOC, GPIO_PIN_13)", registers: "(GPIOC->IDR & (1 << 13)) ? 1 : 0" },
      { hal: "HAL_GPIO_WritePin(GPIOB, GPIO_PIN_14, s);", registers: "GPIOB->BSRR = s ? (1 << 14) : (1 << 30);" },
    ],
    checks: [
      { id: "on", label: "LD3 lights while B1 is held (press the button on the board)", test: (r) => r.mcu.buttonPressed && r.mcu.ledOn("LD3") },
      { id: "off", label: "LD3 goes dark when B1 is released", test: (r, _c, p) => p.has("on") && !r.mcu.buttonPressed && !r.mcu.ledOn("LD3") },
      { id: "regs", label: "Done with registers only, no HAL calls", test: (r, code, p) => p.has("off") && usesRegistersOnly(code) },
    ],
    tryNext: "Make each press toggle the LED instead of holding it. You will need to remember the last button state and act on the change.",
  },
  {
    slug: "exti-interrupt",
    title: "Button interrupts with EXTI and NVIC",
    level: "Beginner",
    track: "Interrupts",
    minutes: 25,
    summary: "Route a pin to an EXTI line, unmask it, enable it in the NVIC and handle it in an ISR.",
    goal: "Toggle LD1 (PB0) every time B1 (PC13) is pressed, using an interrupt instead of polling.",
    realWorld: "Interrupts let the CPU sleep or do other work until something happens: an encoder tick, a sensor's data-ready line, an emergency stop.",
    steps: [
      {
        title: "Clocks, including SYSCFG",
        detail: "Besides GPIOB and GPIOC, the EXTI routing lives in SYSCFG, whose clock is bit 14 of RCC->APB2ENR. Forgetting it is the most common reason an EXTI never fires.",
        code: "RCC->AHB1ENR |= (1 << 1) | (1 << 2);\nRCC->APB2ENR |= (1 << 14);   // SYSCFGEN",
        ref: { doc: "RM0410", section: "RCC APB2 peripheral clock enable register (RCC_APB2ENR)" },
      },
      {
        title: "Route PC13 to EXTI line 13",
        detail: "There are 16 EXTI lines, one per pin number. Each line picks a port in SYSCFG->EXTICR. Line 13 is in EXTICR[3] (the fourth register), bits 7:4. Port C is 2.",
        code: "SYSCFG->EXTICR[3] &= ~(0xF << 4);\nSYSCFG->EXTICR[3] |=  (0x2 << 4);   // EXTI13 = port C",
        ref: { doc: "RM0410", section: "SYSCFG external interrupt configuration register 4 (SYSCFG_EXTICR4)" },
      },
      {
        title: "Pick the edge and unmask the line",
        detail: "Pressing B1 makes PC13 go from 0 to 1, a rising edge. Enable it in RTSR, then unmask the line in IMR.",
        code: "EXTI->RTSR |= (1 << 13);\nEXTI->IMR  |= (1 << 13);",
        ref: { doc: "RM0410", section: "Extended interrupts and events controller (EXTI)" },
      },
      {
        title: "Enable the interrupt in the NVIC",
        detail: "Lines 10 to 15 share one interrupt, EXTI15_10, IRQ number 40. NVIC_EnableIRQ sets bit 8 of NVIC->ISER[1] (40 = 32 + 8).",
        code: "NVIC_EnableIRQ(EXTI15_10_IRQn);",
      },
      {
        title: "Write the handler and clear the flag",
        detail: "The handler's name must match the vector table exactly. Inside, check the pending bit, clear it by writing 1 to EXTI->PR, then do the work. If you never clear it, the interrupt fires again forever.",
        code: "void EXTI15_10_IRQHandler(void) {\n  if (EXTI->PR & (1 << 13)) {\n    EXTI->PR = (1 << 13);\n    GPIOB->ODR ^= (1 << 0);\n  }\n}",
        ref: { doc: "RM0410", section: "EXTI pending register (EXTI_PR)" },
      },
    ],
    hal: `void EXTI15_10_IRQHandler(void)
{
  HAL_GPIO_EXTI_IRQHandler(GPIO_PIN_13);
}

void HAL_GPIO_EXTI_Callback(uint16_t pin)
{
  if (pin == GPIO_PIN_13) HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_0);
}

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_GPIOC_CLK_ENABLE();

  GPIO_InitTypeDef init = {0};
  init.Pin  = GPIO_PIN_0;
  init.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIOB, &init);

  init.Pin  = GPIO_PIN_13;
  init.Mode = GPIO_MODE_IT_RISING;
  init.Pull = GPIO_NOPULL;
  HAL_GPIO_Init(GPIOC, &init);

  HAL_NVIC_SetPriority(EXTI15_10_IRQn, 2, 0);
  HAL_NVIC_EnableIRQ(EXTI15_10_IRQn);

  while (1) { }
}
`,
    solution: `#include "stm32f7xx.h"

void EXTI15_10_IRQHandler(void)
{
  if (EXTI->PR & (1 << 13)) {
    EXTI->PR = (1 << 13);        // clear by writing 1
    GPIOB->ODR ^= (1 << 0);      // toggle LD1
  }
}

int main(void)
{
  RCC->AHB1ENR |= (1 << 1) | (1 << 2);   // GPIOB, GPIOC
  RCC->APB2ENR |= (1 << 14);             // SYSCFG

  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;   // PB0 output

  SYSCFG->EXTICR[3] &= ~(0xF << 4);
  SYSCFG->EXTICR[3] |=  (0x2 << 4);      // EXTI13 <- PC13

  EXTI->RTSR |= (1 << 13);               // rising edge
  EXTI->IMR  |= (1 << 13);               // unmask

  NVIC_EnableIRQ(EXTI15_10_IRQn);

  while (1) {
    // The CPU is free here. The LED changes only inside the interrupt.
  }
}
`,
    starter: `#include "stm32f7xx.h"

// Step 5: the interrupt handler (name must be exactly EXTI15_10_IRQHandler)


int main(void)
{
  // Step 1: clocks for GPIOB, GPIOC and SYSCFG

  // PB0 as output

  // Step 2: route EXTI13 to port C (SYSCFG->EXTICR[3], bits 7:4 = 2)

  // Step 3: rising edge and unmask line 13

  // Step 4: enable EXTI15_10 in the NVIC

  while (1) { }
}
`,
    mapping: [
      { hal: "init.Mode = GPIO_MODE_IT_RISING;\nHAL_GPIO_Init(GPIOC, &init);", registers: "RCC->APB2ENR |= SYSCFGEN;\nSYSCFG->EXTICR[3] bits 7:4 = 2;\nEXTI->RTSR |= 1 << 13; EXTI->IMR |= 1 << 13;" },
      { hal: "HAL_NVIC_EnableIRQ(EXTI15_10_IRQn);", registers: "NVIC->ISER[1] = (1 << 8);" },
      { hal: "HAL_GPIO_EXTI_IRQHandler(GPIO_PIN_13);", registers: "if (EXTI->PR & (1 << 13)) {\n  EXTI->PR = (1 << 13);\n  HAL_GPIO_EXTI_Callback(GPIO_PIN_13);\n}" },
    ],
    checks: [
      { id: "routed", label: "EXTI13 is routed to port C", test: (r) => ((r.mcu.snapshot()["SYSCFG.EXTICR[3]"] >>> 4) & 0xf) === 2 },
      { id: "nvic", label: "EXTI15_10 is enabled in the NVIC", test: (r) => r.mcu.irqEnabled(40) },
      { id: "isr", label: "The interrupt handler ran (press B1)", test: (r) => r.isrCount > 0 },
      { id: "toggle", label: "LD1 toggled on two presses", test: (r) => r.isrCount >= 2 && r.mcu.traces.PB0.length >= 3 },
      { id: "regs", label: "Done with registers only, no HAL calls", test: (r, code, p) => p.has("toggle") && usesRegistersOnly(code) },
    ],
    tryNext: "Add a second interrupt: count presses in a volatile variable and show the count in binary on LD1, LD2 and LD3.",
  },
  {
    slug: "uart-hello",
    title: "Send text over UART",
    level: "Beginner",
    track: "UART",
    minutes: 25,
    summary: "Set up USART3 on PD8/PD9, pick a baud rate and send bytes by polling TXE.",
    goal: "Print \"Hello, STM32!\" on the serial terminal at 115200 baud.",
    realWorld: "UART is how firmware prints debug logs, talks to GPS and GSM modules, and how most bootloaders receive new firmware.",
    steps: [
      {
        title: "Find the UART wired to the ST-Link",
        detail: "On the Nucleo-144, USART3 on PD8 (TX) and PD9 (RX) goes to the ST-Link, which shows up on your PC as a virtual COM port.",
        ref: { doc: "UM1974", section: "USART communication" },
      },
      {
        title: "Turn on GPIOD and USART3 clocks",
        detail: "GPIOD is bit 3 of RCC->AHB1ENR. USART3 sits on the APB1 bus: bit 18 of RCC->APB1ENR.",
        code: "RCC->AHB1ENR |= (1 << 3);\nRCC->APB1ENR |= (1 << 18);",
      },
      {
        title: "Hand PD8 and PD9 to the USART",
        detail: "Alternate function mode is MODER = 10. Then pick which alternate function: AF7 is USART3. Pins 8 to 15 use AFR[1], 4 bits per pin, so PD8 is bits 3:0 and PD9 is bits 7:4.",
        code: "GPIOD->MODER &= ~(0xF << 16);\nGPIOD->MODER |=  (0xA << 16);   // PD8, PD9 = 10\nGPIOD->AFR[1] &= ~0xFF;\nGPIOD->AFR[1] |=  0x77;          // AF7 on both",
        ref: { doc: "RM0410", section: "GPIO alternate function high register (GPIOx_AFRH)" },
      },
      {
        title: "Set the baud rate",
        detail: "After reset the chip runs from the 16 MHz HSI oscillator. With 16x oversampling, BRR = clock / baud = 16000000 / 115200, about 139.",
        code: "USART3->BRR = 16000000 / 115200;",
        ref: { doc: "RM0410", section: "USART baud rate generation" },
      },
      {
        title: "Enable transmitter, receiver and USART",
        detail: "In CR1, TE is bit 3, RE is bit 2 and UE (USART enable) is bit 0 on the F7.",
        code: "USART3->CR1 = (1 << 3) | (1 << 2) | (1 << 0);",
        ref: { doc: "RM0410", section: "USART control register 1 (USART_CR1)" },
      },
      {
        title: "Send each byte when TXE says it is safe",
        detail: "TXE (bit 7 of ISR) is 1 when the transmit register is empty. Wait for it, then write the next byte to TDR. Writing too early loses bytes.",
        code: "void uart_putc(char c) {\n  while (!(USART3->ISR & (1 << 7))) { }\n  USART3->TDR = c;\n}",
        ref: { doc: "RM0410", section: "USART interrupt and status register (USART_ISR)" },
      },
    ],
    hal: `UART_HandleTypeDef huart3;

void HAL_UART_MspInit(UART_HandleTypeDef *huart)
{
  if (huart->Instance == USART3) {
    __HAL_RCC_USART3_CLK_ENABLE();
    __HAL_RCC_GPIOD_CLK_ENABLE();
    GPIO_InitTypeDef init = {0};
    init.Pin       = GPIO_PIN_8 | GPIO_PIN_9;
    init.Mode      = GPIO_MODE_AF_PP;
    init.Speed     = GPIO_SPEED_FREQ_VERY_HIGH;
    init.Alternate = GPIO_AF7_USART3;
    HAL_GPIO_Init(GPIOD, &init);
  }
}

int main(void)
{
  HAL_Init();
  huart3.Instance        = USART3;
  huart3.Init.BaudRate   = 115200;
  huart3.Init.WordLength = UART_WORDLENGTH_8B;
  huart3.Init.StopBits   = UART_STOPBITS_1;
  huart3.Init.Parity     = UART_PARITY_NONE;
  huart3.Init.Mode       = UART_MODE_TX_RX;
  HAL_UART_Init(&huart3);

  char msg[] = "Hello, STM32!\\r\\n";
  HAL_UART_Transmit(&huart3, (uint8_t *)msg, strlen(msg), HAL_MAX_DELAY);
  while (1) { }
}
`,
    solution: `#include "stm32f7xx.h"

void uart_putc(char c)
{
  while (!(USART3->ISR & (1 << 7))) { }   // wait for TXE
  USART3->TDR = c;
}

void uart_puts(const char *s)
{
  for (int i = 0; s[i] != 0; i++) uart_putc(s[i]);
}

int main(void)
{
  RCC->AHB1ENR |= (1 << 3);                // GPIOD
  RCC->APB1ENR |= (1 << 18);               // USART3

  GPIOD->MODER &= ~(0xF << 16);
  GPIOD->MODER |=  (0xA << 16);            // PD8, PD9 alternate function
  GPIOD->AFR[1] &= ~0xFF;
  GPIOD->AFR[1] |=  0x77;                  // AF7 = USART3

  USART3->BRR = 16000000 / 115200;         // 16 MHz HSI
  USART3->CR1 = (1 << 3) | (1 << 2) | (1 << 0);   // TE, RE, UE

  uart_puts("Hello, STM32!\\r\\n");

  while (1) {
    // Bonus: echo back what you type in the terminal
    if (USART3->ISR & (1 << 5)) {          // RXNE
      uart_putc(USART3->RDR);
    }
  }
}
`,
    starter: `#include "stm32f7xx.h"

void uart_putc(char c)
{
  // Wait until TXE (USART3->ISR bit 7) is 1, then write c to USART3->TDR

}

int main(void)
{
  // Clocks: GPIOD (AHB1ENR bit 3) and USART3 (APB1ENR bit 18)

  // PD8 and PD9 to alternate function 7

  // Baud rate and CR1

  const char *msg = "Hello, STM32!\\r\\n";
  for (int i = 0; msg[i] != 0; i++) uart_putc(msg[i]);

  while (1) { }
}
`,
    mapping: [
      { hal: "HAL_UART_MspInit(...)  // you write this", registers: "Clocks for USART3 and GPIOD,\nPD8/PD9 MODER = 10, AFR[1] = 7" },
      { hal: "HAL_UART_Init(&huart3);", registers: "USART3->CR1 &= ~UE;\nUSART3->BRR = 139;\nUSART3->CR1 |= TE | RE; then UE" },
      { hal: "HAL_UART_Transmit(&huart3, msg, len, timeout);", registers: "for each byte: wait ISR.TXE, write TDR;\nthen wait ISR.TC" },
    ],
    checks: [
      { id: "pins", label: "PD8 is in alternate function 7", test: (r) => r.mcu.pinMode("D", 8) === 2 && ((r.mcu.snapshot()["GPIOD.AFR[1]"] & 0xf) === 7) },
      { id: "baud", label: "Baud rate is within 3% of 115200", test: (r) => Math.abs(r.mcu.baud() - 115200) / 115200 < 0.03 },
      { id: "hello", label: "Terminal shows Hello, STM32!", test: (r) => r.mcu.uartOut.includes("Hello, STM32!") },
      { id: "regs", label: "Done with registers only, no HAL calls", test: (r, code, p) => p.has("hello") && usesRegistersOnly(code) },
    ],
    tryNext: "Type in the terminal and make the board echo each character back, in capitals.",
  },
  {
    slug: "timer-interrupt",
    title: "Blink with a hardware timer interrupt",
    level: "Beginner",
    track: "Timers",
    minutes: 25,
    summary: "Set a timer's prescaler and auto-reload so it overflows every 500 ms, then toggle an LED in its interrupt.",
    goal: "Toggle LD1 (PB0) every 500 ms from the TIM2 interrupt, with no delay loop in main().",
    realWorld: "Timers keep exact time while the CPU does other work: control loops, sensor sampling, timeouts, RTOS ticks and motor commutation all run from timer interrupts.",
    steps: [
      {
        title: "Turn on the clocks",
        detail: "TIM2 sits on the APB1 bus, so its clock is bit 0 (TIM2EN) of RCC->APB1ENR. You also need GPIOB for LD1.",
        code: "RCC->AHB1ENR |= (1 << 1);   // GPIOBEN\nRCC->APB1ENR |= (1 << 0);   // TIM2EN\nGPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;   // PB0 output",
        ref: { doc: "RM0410", section: "RCC APB1 peripheral clock enable register (RCC_APB1ENR)" },
      },
      {
        title: "Slow the counter down with PSC",
        detail: "After reset the timer clock is 16 MHz. The prescaler divides it by PSC + 1. With PSC = 15999 the counter ticks 16 000 000 / 16 000 = 1000 times a second, so one tick is 1 ms.",
        code: "TIM2->PSC = 16000 - 1;   // 1 tick = 1 ms",
        ref: { doc: "RM0410", section: "TIMx prescaler (TIMx_PSC)" },
      },
      {
        title: "Set the period with ARR",
        detail: "The counter counts 0, 1, 2 ... ARR, then wraps to 0 and raises an update event. That is ARR + 1 ticks, so for 500 ms set ARR = 499. Then write UG in EGR: PSC only takes effect at an update event, and UG forces one now.",
        code: "TIM2->ARR = 500 - 1;     // 500 ms\nTIM2->EGR = (1 << 0);    // UG: load PSC now\nTIM2->SR  = 0;           // UG also set UIF; clear it",
        ref: { doc: "RM0410", section: "TIMx auto-reload register (TIMx_ARR)" },
      },
      {
        title: "Enable the update interrupt and start",
        detail: "UIE in DIER lets the update event raise an interrupt. TIM2 is IRQ 28 in the NVIC. CEN in CR1 starts the count.",
        code: "TIM2->DIER |= (1 << 0);        // UIE\nNVIC_EnableIRQ(TIM2_IRQn);\nTIM2->CR1  |= (1 << 0);        // CEN",
        ref: { doc: "RM0410", section: "TIMx DMA/Interrupt enable register (TIMx_DIER)" },
      },
      {
        title: "Handle it and clear UIF",
        detail: "The timer sets UIF in SR at every wrap. Unlike EXTI, timer flags clear when you write 0 to them. If you forget, the handler runs again immediately, forever.",
        code: "void TIM2_IRQHandler(void) {\n  if (TIM2->SR & (1 << 0)) {\n    TIM2->SR &= ~(1U << 0);    // clear UIF\n    GPIOB->ODR ^= (1 << 0);\n  }\n}",
        ref: { doc: "RM0410", section: "TIMx status register (TIMx_SR)" },
      },
    ],
    hal: `TIM_HandleTypeDef htim2;

void TIM2_IRQHandler(void)
{
  HAL_TIM_IRQHandler(&htim2);
}

void HAL_TIM_PeriodElapsedCallback(TIM_HandleTypeDef *htim)
{
  HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_0);
}

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_TIM2_CLK_ENABLE();

  GPIO_InitTypeDef init = {0};
  init.Pin  = GPIO_PIN_0;
  init.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIOB, &init);

  htim2.Instance = TIM2;
  htim2.Init.Prescaler = 16000 - 1;
  htim2.Init.CounterMode = TIM_COUNTERMODE_UP;
  htim2.Init.Period = 500 - 1;
  HAL_TIM_Base_Init(&htim2);

  HAL_NVIC_EnableIRQ(TIM2_IRQn);
  HAL_TIM_Base_Start_IT(&htim2);

  while (1) { }
}
`,
    solution: `#include "stm32f7xx.h"

void TIM2_IRQHandler(void)
{
  if (TIM2->SR & (1 << 0)) {      // UIF: the counter wrapped
    TIM2->SR &= ~(1U << 0);       // clear it by writing 0
    GPIOB->ODR ^= (1 << 0);       // toggle LD1
  }
}

int main(void)
{
  RCC->AHB1ENR |= (1 << 1);       // GPIOB
  RCC->APB1ENR |= (1 << 0);       // TIM2
  GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;   // PB0 output

  TIM2->PSC = 16000 - 1;          // 16 MHz / 16000 = 1 kHz, 1 tick = 1 ms
  TIM2->ARR = 500 - 1;            // wrap every 500 ticks = 500 ms
  TIM2->EGR = (1 << 0);           // UG: load PSC now
  TIM2->SR  = 0;                  // UG set UIF too; clear it

  TIM2->DIER |= (1 << 0);         // UIE: interrupt on update
  NVIC_EnableIRQ(TIM2_IRQn);
  TIM2->CR1  |= (1 << 0);         // CEN: start counting

  while (1) {
    // Nothing here. The timer keeps time on its own.
  }
}
`,
    starter: `#include "stm32f7xx.h"

// Step 5: TIM2_IRQHandler (check UIF, clear it, toggle LD1)


int main(void)
{
  // Step 1: clocks for GPIOB and TIM2, PB0 as output

  // Step 2: prescaler for a 1 ms tick

  // Step 3: auto-reload for 500 ms, then UG

  // Step 4: UIE, NVIC, CEN

  while (1) { }
}
`,
    mapping: [
      { hal: "htim2.Init.Prescaler = 15999;\nhtim2.Init.Period = 499;\nHAL_TIM_Base_Init(&htim2);", registers: "TIM2->ARR = 499;\nTIM2->PSC = 15999;\nTIM2->EGR = UG;" },
      { hal: "HAL_TIM_Base_Start_IT(&htim2);", registers: "TIM2->DIER |= UIE;\nTIM2->CR1 |= CEN;" },
      { hal: "HAL_TIM_IRQHandler(&htim2);", registers: "if (TIM2->SR & UIF) {\n  TIM2->SR = ~UIF;\n  HAL_TIM_PeriodElapsedCallback(&htim2);\n}" },
    ],
    checks: [
      { id: "period", label: "TIM2 is running with a 500 ms period", test: (r) => Math.abs(r.mcu.timerPeriodMs("TIM2") - 500) < 1 },
      { id: "nvic", label: "TIM2 interrupt is enabled in the NVIC", test: (r) => r.mcu.irqEnabled(28) },
      { id: "isr", label: "TIM2_IRQHandler ran", test: (r) => r.isrCount > 0 },
      {
        id: "blink", label: "LD1 toggles every 500 ms",
        test: (r) => {
          const tr = r.mcu.traces.PB0.filter((p) => p.t > 0);
          if (tr.length < 2) return false;
          const gap = tr[tr.length - 1].t - tr[tr.length - 2].t;
          return Math.abs(gap - 500) < 2;
        },
      },
      { id: "regs", label: "Done with registers only, no HAL calls", test: (r, code, p) => p.has("blink") && usesRegistersOnly(code) },
    ],
    tryNext: "Use TIM3 as a second timer at 125 ms for LD2, so two LEDs blink at different rates with an empty main().",
  },
  {
    slug: "pwm-dimming",
    title: "Dim an LED with PWM",
    level: "Beginner",
    track: "Timers",
    minutes: 30,
    summary: "Connect a timer channel to a pin through its alternate function and set the duty cycle to control brightness.",
    goal: "Make LD1 (PB0) glow at about 25% brightness using TIM3 channel 3 in PWM mode.",
    realWorld: "PWM sets motor speed, LED brightness, servo angle, heater power and buck converter output: anything where you control the average of a fast on/off signal.",
    steps: [
      {
        title: "Find which timer reaches the pin",
        detail: "A pin can only be driven by the timer channels wired to it. The datasheet's alternate function table shows PB0 can be TIM3_CH3 on AF2. So LD1 can be dimmed by TIM3 channel 3.",
        ref: { doc: "DS11532", section: "Alternate function mapping, port B" },
      },
      {
        title: "Clocks, and hand the pin to the timer",
        detail: "Set PB0 to alternate function mode (MODER = 10), then choose AF2 in AFR[0] bits 3:0. Now the timer, not ODR, drives the pin.",
        code: "RCC->AHB1ENR |= (1 << 1);   // GPIOB\nRCC->APB1ENR |= (1 << 1);   // TIM3\nGPIOB->MODER  = (GPIOB->MODER & ~3U) | 2U;     // PB0 AF mode\nGPIOB->AFR[0] = (GPIOB->AFR[0] & ~0xFU) | 2U;  // AF2 = TIM3_CH3",
        ref: { doc: "RM0410", section: "GPIO alternate function low register (GPIOx_AFRL)" },
      },
      {
        title: "Pick the PWM frequency",
        detail: "Frequency = 16 MHz / (PSC + 1) / (ARR + 1). PSC = 15 gives a 1 MHz count, and ARR = 999 gives 1000 steps, so the PWM runs at 1 kHz. That is far too fast to see flicker.",
        code: "TIM3->PSC = 16 - 1;     // 1 MHz\nTIM3->ARR = 1000 - 1;   // 1 kHz, 1000 brightness steps",
        ref: { doc: "RM0410", section: "PWM mode" },
      },
      {
        title: "Set PWM mode 1 and the duty cycle",
        detail: "In PWM mode 1 (OC3M = 110 in CCMR2 bits 6:4) the output is high while CNT < CCR3. So CCR3 = 250 out of 1000 means high 25% of the time. OC3PE makes new CCR3 values apply cleanly at the next period.",
        code: "TIM3->CCMR2 &= ~(7U << 4);\nTIM3->CCMR2 |= (6U << 4) | (1U << 3);   // OC3M = PWM1, OC3PE\nTIM3->CCR3   = 250;                     // 25 %",
        ref: { doc: "RM0410", section: "TIMx capture/compare mode register 2 (TIMx_CCMR2)" },
      },
      {
        title: "Enable the output and start",
        detail: "CC3E in CCER connects channel 3 to its pin. Then UG loads the settings and CEN starts the counter.",
        code: "TIM3->CCER |= (1 << 8);   // CC3E\nTIM3->EGR  = (1 << 0);    // UG\nTIM3->CR1  |= (1 << 0);   // CEN",
        ref: { doc: "RM0410", section: "TIMx capture/compare enable register (TIMx_CCER)" },
      },
    ],
    hal: `TIM_HandleTypeDef htim3;

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_TIM3_CLK_ENABLE();

  GPIO_InitTypeDef init = {0};
  init.Pin = GPIO_PIN_0;
  init.Mode = GPIO_MODE_AF_PP;
  init.Alternate = GPIO_AF2_TIM3;
  HAL_GPIO_Init(GPIOB, &init);

  htim3.Instance = TIM3;
  htim3.Init.Prescaler = 16 - 1;
  htim3.Init.Period = 1000 - 1;
  HAL_TIM_PWM_Init(&htim3);

  TIM_OC_InitTypeDef oc = {0};
  oc.OCMode = TIM_OCMODE_PWM1;
  oc.Pulse = 250;
  oc.OCPolarity = TIM_OCPOLARITY_HIGH;
  HAL_TIM_PWM_ConfigChannel(&htim3, &oc, TIM_CHANNEL_3);
  HAL_TIM_PWM_Start(&htim3, TIM_CHANNEL_3);

  while (1) { }
}
`,
    solution: `#include "stm32f7xx.h"

int main(void)
{
  RCC->AHB1ENR |= (1 << 1);                       // GPIOB
  RCC->APB1ENR |= (1 << 1);                       // TIM3

  GPIOB->MODER  = (GPIOB->MODER & ~3U) | 2U;      // PB0 alternate function
  GPIOB->AFR[0] = (GPIOB->AFR[0] & ~0xFU) | 2U;   // AF2 = TIM3_CH3

  TIM3->PSC = 16 - 1;                             // 1 MHz count
  TIM3->ARR = 1000 - 1;                           // 1 kHz PWM

  TIM3->CCMR2 &= ~(7U << 4);
  TIM3->CCMR2 |= (6U << 4) | (1U << 3);           // OC3M = PWM mode 1, preload
  TIM3->CCR3 = 250;                               // 25 % duty

  TIM3->CCER |= (1 << 8);                         // CC3E: output on
  TIM3->EGR = (1 << 0);                           // UG: load everything
  TIM3->CR1 |= (1 << 0);                          // CEN: start

  while (1) { }
}
`,
    starter: `#include "stm32f7xx.h"

int main(void)
{
  // Step 2: clocks for GPIOB and TIM3, PB0 to AF2

  // Step 3: PSC and ARR for 1 kHz

  // Step 4: PWM mode 1 on channel 3, CCR3 for 25 %

  // Step 5: CC3E, UG, CEN

  while (1) { }
}
`,
    mapping: [
      { hal: "init.Mode = GPIO_MODE_AF_PP;\ninit.Alternate = GPIO_AF2_TIM3;", registers: "GPIOB->MODER bits 1:0 = 10;\nGPIOB->AFR[0] bits 3:0 = 2;" },
      { hal: "HAL_TIM_PWM_ConfigChannel(&htim3, &oc, TIM_CHANNEL_3);", registers: "TIM3->CCMR2 OC3M = 110, OC3PE = 1;\nTIM3->CCR3 = oc.Pulse;" },
      { hal: "HAL_TIM_PWM_Start(&htim3, TIM_CHANNEL_3);", registers: "TIM3->CCER |= CC3E;\nTIM3->CR1 |= CEN;" },
      { hal: "__HAL_TIM_SET_COMPARE(&htim3, TIM_CHANNEL_3, x);", registers: "TIM3->CCR3 = x;" },
    ],
    checks: [
      { id: "af", label: "PB0 is handed to TIM3 (alternate function 2)", test: (r) => r.mcu.pinMode("B", 0) === 2 && (r.mcu.snapshot()["GPIOB.AFR[0]"] & 0xf) === 2 },
      { id: "fast", label: "PWM is fast enough not to flicker (over 100 Hz)", test: (r) => r.mcu.timerPeriodMs("TIM3") < 10 },
      { id: "dim", label: "LD1 glows dimmed, between 5% and 60%", test: (r) => { const b = r.mcu.ledBrightness("LD1"); return b > 0.05 && b < 0.6; } },
      { id: "regs", label: "Done with registers only, no HAL calls", test: (r, code, p) => p.has("dim") && usesRegistersOnly(code) },
    ],
    tryNext: "Make LD1 breathe: in a loop, raise CCR3 from 0 to 999 and back with a short delay at each step.",
  },
  {
    slug: "adc-read",
    title: "Read a voltage with the ADC",
    level: "Beginner",
    track: "ADC",
    minutes: 30,
    summary: "Put a pin in analog mode, pick an ADC channel, start a conversion and read the result.",
    goal: "Read the voltage on header pin A0 (PA3) and show it as a bar graph: LD1 above 1000, LD2 above 2000 and LD3 above 3000 (out of 4095).",
    realWorld: "Potentiometers, light and temperature sensors, battery voltage and current-sense resistors all reach the MCU as a voltage that the ADC turns into a number.",
    steps: [
      {
        title: "Find the channel for the pin",
        detail: "Header pin A0 on the NUCLEO-F767ZI is PA3, which is ADC1 input channel 3 (ADC123_IN3). On the board, connect a potentiometer's middle leg to A0 and its outer legs to 3V3 and GND. In the simulator, turn the A0 knob under the board.",
        ref: { doc: "UM1974", section: "ST Zio connectors (Arduino Uno V3)" },
      },
      {
        title: "Clocks and analog mode",
        detail: "ADC1 is on APB2, bit 8 of RCC->APB2ENR. Set PA3 to analog mode (MODER = 11) so the digital input circuitry lets go of the pin.",
        code: "RCC->AHB1ENR |= (1 << 0);          // GPIOA\nRCC->AHB1ENR |= (1 << 1);          // GPIOB for the LEDs\nRCC->APB2ENR |= (1 << 8);          // ADC1\nGPIOA->MODER |= (3U << (3 * 2));   // PA3 analog",
        ref: { doc: "RM0410", section: "RCC APB2 peripheral clock enable register (RCC_APB2ENR)" },
      },
      {
        title: "Choose the channel and sample time",
        detail: "The regular sequence decides which channels are converted. With one conversion (SQR1 L = 0), SQR3 bits 4:0 hold the channel. A longer sample time (SMPR2) gives a steadier reading from a high-impedance source like a potentiometer.",
        code: "ADC1->SQR1 = 0;                  // 1 conversion\nADC1->SQR3 = 3;                  // first conversion = channel 3\nADC1->SMPR2 |= (4U << (3 * 3));  // channel 3: 84 cycles",
        ref: { doc: "RM0410", section: "ADC regular sequence register 3 (ADC_SQR3)" },
      },
      {
        title: "Switch the ADC on",
        detail: "ADON in CR2 powers the converter. It needs a few microseconds to settle before the first conversion.",
        code: "ADC1->CR2 |= (1 << 0);   // ADON",
        ref: { doc: "RM0410", section: "ADC control register 2 (ADC_CR2)" },
      },
      {
        title: "Start, wait for EOC, read DR",
        detail: "Writing SWSTART starts one conversion. When it finishes, EOC in SR goes to 1. Reading DR gives the 12-bit result (0 = 0 V, 4095 = 3.3 V) and clears EOC.",
        code: "ADC1->CR2 |= (1 << 30);              // SWSTART\nwhile (!(ADC1->SR & (1 << 1))) { }   // wait for EOC\nuint32_t value = ADC1->DR;",
        ref: { doc: "RM0410", section: "ADC status register (ADC_SR)" },
      },
    ],
    hal: `ADC_HandleTypeDef hadc1;

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_ADC1_CLK_ENABLE();

  GPIO_InitTypeDef init = {0};
  init.Pin = GPIO_PIN_3;
  init.Mode = GPIO_MODE_ANALOG;
  HAL_GPIO_Init(GPIOA, &init);

  init.Pin = GPIO_PIN_0 | GPIO_PIN_7 | GPIO_PIN_14;
  init.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIOB, &init);

  hadc1.Instance = ADC1;
  hadc1.Init.Resolution = ADC_RESOLUTION_12B;
  hadc1.Init.ContinuousConvMode = DISABLE;
  hadc1.Init.NbrOfConversion = 1;
  HAL_ADC_Init(&hadc1);

  ADC_ChannelConfTypeDef ch = {0};
  ch.Channel = ADC_CHANNEL_3;
  ch.Rank = 1;
  ch.SamplingTime = ADC_SAMPLETIME_84CYCLES;
  HAL_ADC_ConfigChannel(&hadc1, &ch);

  while (1) {
    HAL_ADC_Start(&hadc1);
    HAL_ADC_PollForConversion(&hadc1, 10);
    uint32_t value = HAL_ADC_GetValue(&hadc1);

    HAL_GPIO_WritePin(GPIOB, GPIO_PIN_0,  value > 1000);
    HAL_GPIO_WritePin(GPIOB, GPIO_PIN_7,  value > 2000);
    HAL_GPIO_WritePin(GPIOB, GPIO_PIN_14, value > 3000);
    HAL_Delay(20);
  }
}
`,
    solution: `#include "stm32f7xx.h"

int main(void)
{
  RCC->AHB1ENR |= (1 << 0) | (1 << 1);   // GPIOA, GPIOB
  RCC->APB2ENR |= (1 << 8);              // ADC1

  GPIOA->MODER |= (3U << (3 * 2));       // PA3 (A0) analog
  GPIOB->MODER = (GPIOB->MODER & ~((3U << 0) | (3U << 14) | (3U << 28)))
               | (1U << 0) | (1U << 14) | (1U << 28);   // LD1, LD2, LD3 outputs

  ADC1->SQR1 = 0;                        // one conversion
  ADC1->SQR3 = 3;                        // channel 3 = PA3
  ADC1->SMPR2 |= (4U << (3 * 3));        // 84-cycle sample time
  ADC1->CR2 |= (1 << 0);                 // ADON

  while (1) {
    ADC1->CR2 |= (1 << 30);              // SWSTART
    while (!(ADC1->SR & (1 << 1))) { }   // wait for EOC
    uint32_t value = ADC1->DR;           // 0..4095, clears EOC

    uint32_t on = 0;
    if (value > 1000) on |= (1 << 0);
    if (value > 2000) on |= (1 << 7);
    if (value > 3000) on |= (1 << 14);
    GPIOB->BSRR = on | (((1 << 0) | (1 << 7) | (1 << 14)) & ~on) << 16;

    delay_ms(20);
  }
}
`,
    starter: `#include "stm32f7xx.h"

int main(void)
{
  // Step 2: clocks for GPIOA, GPIOB and ADC1; PA3 analog; LEDs as outputs

  // Step 3: one conversion of channel 3, 84-cycle sample time

  // Step 4: ADON

  while (1) {
    // Step 5: SWSTART, wait for EOC, read DR

    // Bar graph: LD1 > 1000, LD2 > 2000, LD3 > 3000

    delay_ms(20);
  }
}
`,
    mapping: [
      { hal: "init.Mode = GPIO_MODE_ANALOG;", registers: "GPIOA->MODER bits 7:6 = 11;" },
      { hal: "HAL_ADC_ConfigChannel(&hadc1, &ch);", registers: "ADC1->SMPR2 channel 3 = 100;\nADC1->SQR3 SQ1 = 3;" },
      { hal: "HAL_ADC_Start(&hadc1);", registers: "ADC1->CR2 |= ADON;\nADC1->CR2 |= SWSTART;" },
      { hal: "HAL_ADC_PollForConversion(&hadc1, 10);\nHAL_ADC_GetValue(&hadc1);", registers: "while (!(ADC1->SR & EOC)) { }\nvalue = ADC1->DR;" },
    ],
    checks: [
      { id: "analog", label: "PA3 is in analog mode", test: (r) => r.mcu.pinMode("A", 3) === 3 },
      { id: "chan", label: "ADC1 converts channel 3", test: (r) => (r.mcu.snapshot()["ADC1.SQR3"] & 0x1f) === 3 && (r.mcu.snapshot()["ADC1.CR2"] & 1) === 1 },
      { id: "read", label: "A conversion result was read", test: (r) => r.mcu.snapshot()["ADC1.DR"] > 0 },
      {
        id: "bar", label: "The LEDs show the A0 level as a bar graph",
        test: (r) => {
          const v = r.mcu.adcRaw(3);
          if (Math.min(Math.abs(v - 1000), Math.abs(v - 2000), Math.abs(v - 3000)) < 40) return false;
          return r.mcu.ledOn("LD1") === v > 1000 && r.mcu.ledOn("LD2") === v > 2000 && r.mcu.ledOn("LD3") === v > 3000;
        },
      },
      { id: "regs", label: "Done with registers only, no HAL calls", test: (r, code, p) => p.has("bar") && usesRegistersOnly(code) },
    ],
    tryNext: "Combine it with the PWM lesson: set TIM3->CCR3 from the ADC value so the A0 knob controls LD1's brightness.",
  },
  {
    slug: "i2c-temperature",
    title: "Read a temperature sensor over I2C",
    level: "Beginner",
    track: "I2C",
    minutes: 40,
    summary: "Set up I2C1, address a sensor, write its register pointer, then read two bytes back with a repeated START.",
    goal: "Read the temperature from the sensor at address 0x48 every 200 ms. Light LD3 (red) above 28 °C, otherwise LD1 (green).",
    realWorld: "Temperature, pressure and humidity sensors, EEPROMs, real-time clocks, small displays and battery gauges all talk I2C: two wires, many devices, each with its own address.",
    steps: [
      {
        title: "Pins: open-drain, alternate function 4",
        detail: "I2C1 uses PB8 (SCL) and PB9 (SDA), on header pins D15 and D14. I2C lines are open-drain: devices only pull them low and a pull-up brings them high. Set AF mode, open-drain, a pull-up and AF4. The simulated sensor is a common LM75-style part at address 0x48.",
        code: "RCC->AHB1ENR |= (1 << 1);     // GPIOB\nRCC->APB1ENR |= (1 << 21);    // I2C1\nGPIOB->MODER  = (GPIOB->MODER & ~(0xFU << 16)) | (0xAU << 16);   // PB8, PB9 AF\nGPIOB->OTYPER |= (1 << 8) | (1 << 9);                            // open-drain\nGPIOB->PUPDR  = (GPIOB->PUPDR & ~(0xFU << 16)) | (0x5U << 16);   // pull-up\nGPIOB->AFR[1] = (GPIOB->AFR[1] & ~0xFFU) | 0x44U;                // AF4",
        ref: { doc: "UM1974", section: "ST Zio connectors (Arduino Uno V3)" },
      },
      {
        title: "Timing and enable",
        detail: "TIMINGR sets the SCL high and low times. ST's CubeMX computes it; 0x00303D5B gives 100 kHz from the 16 MHz clock. Then set PE.",
        code: "I2C1->TIMINGR = 0x00303D5B;   // 100 kHz\nI2C1->CR1 |= (1 << 0);        // PE",
        ref: { doc: "RM0410", section: "I2C timings" },
      },
      {
        title: "Write the register pointer",
        detail: "Tell the sensor which register to read: a 1-byte write of 0x00 (temperature). In CR2, the 7-bit address goes in bits 7:1, so (0x48 << 1). NBYTES = 1, no AUTOEND, then START. Wait for TXIS, write the byte, then wait for TC.",
        code: "I2C1->CR2 = (0x48 << 1) | (1 << 16) | (1 << 13);   // addr, 1 byte, START\nwhile (!(I2C1->ISR & (1 << 1))) { }               // TXIS\nI2C1->TXDR = 0x00;                                  // temperature register\nwhile (!(I2C1->ISR & (1 << 6))) { }               // TC",
        ref: { doc: "RM0410", section: "I2C master mode" },
      },
      {
        title: "Read two bytes with a repeated START",
        detail: "Now START again in read mode (RD_WRN = 1) for 2 bytes with AUTOEND, which sends STOP by itself. Each byte arrives in RXDR when RXNE is set. Then wait for STOPF and clear it.",
        code: "I2C1->CR2 = (0x48 << 1) | (1 << 10) | (2 << 16) | (1 << 25) | (1 << 13);\nwhile (!(I2C1->ISR & (1 << 2))) { }  uint8_t msb = I2C1->RXDR;\nwhile (!(I2C1->ISR & (1 << 2))) { }  uint8_t lsb = I2C1->RXDR;\nwhile (!(I2C1->ISR & (1 << 5))) { }  I2C1->ICR = (1 << 5);   // STOPF",
        ref: { doc: "RM0410", section: "I2C control register 2 (I2C_CR2)" },
      },
      {
        title: "Turn the bytes into degrees",
        detail: "This sensor sends whole degrees in the first byte and 0.5 °C in bit 7 of the second. So msb is the temperature, rounded down. Compare it with 28 and light the right LED.",
        code: "int temp = (int8_t)msb;            // whole degrees, can be negative\nif (temp >= 28) { /* LD3 on, LD1 off */ } else { /* LD1 on, LD3 off */ }",
      },
    ],
    hal: `I2C_HandleTypeDef hi2c1;

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_I2C1_CLK_ENABLE();

  GPIO_InitTypeDef init = {0};
  init.Pin = GPIO_PIN_8 | GPIO_PIN_9;
  init.Mode = GPIO_MODE_AF_OD;
  init.Pull = GPIO_PULLUP;
  init.Alternate = GPIO_AF4_I2C1;
  HAL_GPIO_Init(GPIOB, &init);

  init.Pin = GPIO_PIN_0 | GPIO_PIN_14;
  init.Mode = GPIO_MODE_OUTPUT_PP;
  init.Pull = GPIO_NOPULL;
  HAL_GPIO_Init(GPIOB, &init);

  hi2c1.Instance = I2C1;
  hi2c1.Init.Timing = 0x00303D5B;
  hi2c1.Init.AddressingMode = I2C_ADDRESSINGMODE_7BIT;
  HAL_I2C_Init(&hi2c1);

  uint8_t buf[2];
  while (1) {
    if (HAL_I2C_Mem_Read(&hi2c1, 0x48 << 1, 0x00, I2C_MEMADD_SIZE_8BIT, buf, 2, 100) == HAL_OK) {
      int temp = buf[0];
      HAL_GPIO_WritePin(GPIOB, GPIO_PIN_14, temp >= 28);
      HAL_GPIO_WritePin(GPIOB, GPIO_PIN_0,  temp < 28);
    }
    HAL_Delay(200);
  }
}
`,
    solution: `#include "stm32f7xx.h"

#define SENSOR 0x48

int main(void)
{
  RCC->AHB1ENR |= (1 << 1);                                       // GPIOB
  RCC->APB1ENR |= (1 << 21);                                      // I2C1

  GPIOB->MODER  = (GPIOB->MODER & ~(0xFU << 16)) | (0xAU << 16);  // PB8, PB9 AF
  GPIOB->OTYPER |= (1 << 8) | (1 << 9);                           // open-drain
  GPIOB->PUPDR  = (GPIOB->PUPDR & ~(0xFU << 16)) | (0x5U << 16);  // pull-ups
  GPIOB->AFR[1] = (GPIOB->AFR[1] & ~0xFFU) | 0x44U;               // AF4 = I2C1

  GPIOB->MODER = (GPIOB->MODER & ~((3U << 0) | (3U << 28))) | (1U << 0) | (1U << 28);   // LD1, LD3

  I2C1->TIMINGR = 0x00303D5B;                                     // 100 kHz at 16 MHz
  I2C1->CR1 |= (1 << 0);                                          // PE

  while (1) {
    // 1. Write the register pointer (0x00 = temperature)
    I2C1->CR2 = (SENSOR << 1) | (1 << 16) | (1 << 13);            // 1 byte, START
    while (!(I2C1->ISR & (1 << 1))) { }                           // TXIS
    I2C1->TXDR = 0x00;
    while (!(I2C1->ISR & (1 << 6))) { }                           // TC

    // 2. Repeated START, read 2 bytes, STOP automatically
    I2C1->CR2 = (SENSOR << 1) | (1 << 10) | (2 << 16) | (1 << 25) | (1 << 13);
    while (!(I2C1->ISR & (1 << 2))) { }
    uint8_t msb = I2C1->RXDR;
    while (!(I2C1->ISR & (1 << 2))) { }
    uint8_t lsb = I2C1->RXDR;
    while (!(I2C1->ISR & (1 << 5))) { }                           // STOPF
    I2C1->ICR = (1 << 5);

    int temp = msb;                                               // whole degrees
    if (temp >= 28) GPIOB->BSRR = (1 << 14) | (1 << 16);          // LD3 on, LD1 off
    else            GPIOB->BSRR = (1 << 0)  | (1 << 30);          // LD1 on, LD3 off

    delay_ms(200);
  }
}
`,
    starter: `#include "stm32f7xx.h"

#define SENSOR 0x48

int main(void)
{
  // Step 1: clocks, PB8/PB9 as open-drain AF4 with pull-ups, LD1 and LD3 as outputs

  // Step 2: TIMINGR and PE

  while (1) {
    // Step 3: write register pointer 0x00

    // Step 4: repeated START, read 2 bytes, wait for STOPF

    // Step 5: LD3 if 28 C or more, otherwise LD1

    delay_ms(200);
  }
}
`,
    mapping: [
      { hal: "init.Mode = GPIO_MODE_AF_OD;\ninit.Alternate = GPIO_AF4_I2C1;", registers: "MODER = 10, OTYPER = 1, AFR[1] = 4\nfor PB8 and PB9" },
      { hal: "HAL_I2C_Init(&hi2c1);", registers: "I2C1->CR1 &= ~PE;\nI2C1->TIMINGR = Init.Timing;\nI2C1->CR1 |= PE;" },
      { hal: "HAL_I2C_Mem_Read(&hi2c1, addr, reg, 1, buf, 2, t);", registers: "CR2 = addr | 1 byte | START; TXIS; TXDR = reg; TC;\nCR2 = addr | RD | 2 bytes | AUTOEND | START;\n2 x (RXNE, RXDR); STOPF" },
    ],
    checks: [
      { id: "od", label: "PB8 and PB9 are open-drain AF4", test: (r) => r.mcu.pinMode("B", 8) === 2 && r.mcu.pinMode("B", 9) === 2 && ((r.mcu.snapshot()["GPIOB.OTYPER"] >>> 8) & 3) === 3 && (r.mcu.snapshot()["GPIOB.AFR[1]"] & 0xff) === 0x44 },
      { id: "ack", label: "The sensor answered at 0x48", test: (r) => r.mcu.i2cLog.some((l) => l.startsWith("START 0x48")) && !(r.mcu.read("I2C1", "ISR") & (1 << 4)) },
      { id: "read", label: "Two temperature bytes were read", test: (r) => r.mcu.i2cLog.some((l) => l === "START 0x48 read 2 bytes") },
      {
        id: "leds", label: "The right LED shows the temperature (turn the knob past 28 °C)",
        test: (r, _c, p) => p.has("read") && (r.mcu.temperature >= 28 ? r.mcu.ledOn("LD3") && !r.mcu.ledOn("LD1") : r.mcu.ledOn("LD1") && !r.mcu.ledOn("LD3")),
      },
      { id: "regs", label: "Done with registers only, no HAL calls", test: (r, code, p) => p.has("leds") && usesRegistersOnly(code) },
    ],
    tryNext: "Print the temperature to the serial terminal every second, including the half degree from bit 7 of the second byte.",
  },
  {
    slug: "spi-who-am-i",
    title: "Talk to a sensor over SPI",
    level: "Beginner",
    track: "SPI",
    minutes: 40,
    summary: "Configure SPI1 as a master, drive chip select by hand and read a sensor's identity register.",
    goal: "Read register 0x0F (WHO_AM_I) of the motion sensor on SPI1. If it answers 0x33, light LD1 (green), otherwise LD3 (red).",
    realWorld: "SPI is the fast bus for sensors, flash memory, SD cards, displays and ADCs. Reading an ID register is always the first test when you bring up a new SPI device.",
    steps: [
      {
        title: "Pins: SCK, MISO, MOSI and chip select",
        detail: "SPI1 uses PA5 (SCK), PA6 (MISO) and PA7 (MOSI) on AF5, header pins D13, D12 and D11. Chip select (CS) is an ordinary output, PD14 on D10. CS is active low: the sensor only listens while it is low, so start with it high.",
        code: "RCC->AHB1ENR |= (1 << 0) | (1 << 3);   // GPIOA, GPIOD\nRCC->APB2ENR |= (1 << 12);             // SPI1\nGPIOA->MODER  = (GPIOA->MODER & ~(0x3FU << 10)) | (0x2AU << 10);   // PA5-7 AF\nGPIOA->AFR[0] = (GPIOA->AFR[0] & ~0xFFF00000U) | 0x55500000U;    // AF5\nGPIOD->MODER  = (GPIOD->MODER & ~(3U << 28)) | (1U << 28);       // PD14 output\nGPIOD->BSRR   = (1 << 14);                                        // CS high",
        ref: { doc: "UM1974", section: "ST Zio connectors (Arduino Uno V3)" },
      },
      {
        title: "Master mode with software chip select",
        detail: "MSTR makes SPI1 the master. BR = 011 divides the 16 MHz clock by 16 for 1 MHz. Because you drive CS yourself, set SSM and also SSI: without SSI the SPI believes another master pulled its NSS low and gives up (a mode fault).",
        code: "SPI1->CR1 = (1 << 2) | (1 << 9) | (1 << 8) | (3U << 3);   // MSTR, SSM, SSI, /16\n// CPOL = CPHA = 0: SPI mode 0",
        ref: { doc: "RM0410", section: "SPI control register 1 (SPI_CR1)" },
      },
      {
        title: "8-bit frames and enable",
        detail: "DS = 0111 means 8-bit frames. FRXTH = 1 makes RXNE appear after one byte instead of two. Then SPE switches SPI1 on.",
        code: "SPI1->CR2 = (7U << 8) | (1 << 12);   // DS = 8 bit, FRXTH\nSPI1->CR1 |= (1 << 6);               // SPE",
        ref: { doc: "RM0410", section: "SPI control register 2 (SPI_CR2)" },
      },
      {
        title: "Exchange one byte",
        detail: "SPI always sends and receives at the same time. Write a byte to DR, wait for RXNE, read DR. On the F7, access DR as 8 bits: a normal 32-bit write sends two bytes because of data packing.",
        code: "uint8_t spi_xfer(uint8_t b) {\n  while (!(SPI1->SR & (1 << 1))) { }       // TXE\n  *(volatile uint8_t *)&SPI1->DR = b;\n  while (!(SPI1->SR & (1 << 0))) { }       // RXNE\n  return *(volatile uint8_t *)&SPI1->DR;\n}",
        ref: { doc: "RM0410", section: "Data packing" },
      },
      {
        title: "Read WHO_AM_I",
        detail: "Pull CS low, send the register address with bit 7 set (read), send a dummy byte to clock the answer back, then raise CS.",
        code: "GPIOD->BSRR = (1 << 30);            // CS low\nspi_xfer(0x80 | 0x0F);              // read register 0x0F\nuint8_t id = spi_xfer(0xFF);        // dummy byte, answer comes back\nGPIOD->BSRR = (1 << 14);            // CS high",
      },
    ],
    hal: `SPI_HandleTypeDef hspi1;

int main(void)
{
  HAL_Init();
  __HAL_RCC_GPIOA_CLK_ENABLE();
  __HAL_RCC_GPIOB_CLK_ENABLE();
  __HAL_RCC_GPIOD_CLK_ENABLE();
  __HAL_RCC_SPI1_CLK_ENABLE();

  GPIO_InitTypeDef init = {0};
  init.Pin = GPIO_PIN_5 | GPIO_PIN_6 | GPIO_PIN_7;
  init.Mode = GPIO_MODE_AF_PP;
  init.Alternate = GPIO_AF5_SPI1;
  HAL_GPIO_Init(GPIOA, &init);

  init.Pin = GPIO_PIN_14;
  init.Mode = GPIO_MODE_OUTPUT_PP;
  HAL_GPIO_Init(GPIOD, &init);
  HAL_GPIO_WritePin(GPIOD, GPIO_PIN_14, GPIO_PIN_SET);

  init.Pin = GPIO_PIN_0 | GPIO_PIN_14;
  HAL_GPIO_Init(GPIOB, &init);

  hspi1.Instance = SPI1;
  hspi1.Init.Mode = SPI_MODE_MASTER;
  hspi1.Init.Direction = SPI_DIRECTION_2LINES;
  hspi1.Init.DataSize = SPI_DATASIZE_8BIT;
  hspi1.Init.CLKPolarity = SPI_POLARITY_LOW;
  hspi1.Init.CLKPhase = SPI_PHASE_1EDGE;
  hspi1.Init.NSS = SPI_NSS_SOFT;
  hspi1.Init.BaudRatePrescaler = SPI_BAUDRATEPRESCALER_16;
  hspi1.Init.FirstBit = SPI_FIRSTBIT_MSB;
  HAL_SPI_Init(&hspi1);

  uint8_t tx[2] = {0x80 | 0x0F, 0xFF};
  uint8_t rx[2];
  HAL_GPIO_WritePin(GPIOD, GPIO_PIN_14, GPIO_PIN_RESET);
  HAL_SPI_TransmitReceive(&hspi1, tx, rx, 2, 100);
  HAL_GPIO_WritePin(GPIOD, GPIO_PIN_14, GPIO_PIN_SET);

  if (rx[1] == 0x33) HAL_GPIO_WritePin(GPIOB, GPIO_PIN_0, GPIO_PIN_SET);
  else HAL_GPIO_WritePin(GPIOB, GPIO_PIN_14, GPIO_PIN_SET);

  while (1) { }
}
`,
    solution: `#include "stm32f7xx.h"

uint8_t spi_xfer(uint8_t b)
{
  while (!(SPI1->SR & (1 << 1))) { }          // TXE
  *(volatile uint8_t *)&SPI1->DR = b;         // 8-bit write: one frame
  while (!(SPI1->SR & (1 << 0))) { }          // RXNE
  return *(volatile uint8_t *)&SPI1->DR;
}

int main(void)
{
  RCC->AHB1ENR |= (1 << 0) | (1 << 1) | (1 << 3);   // GPIOA, GPIOB, GPIOD
  RCC->APB2ENR |= (1 << 12);                        // SPI1

  GPIOA->MODER  = (GPIOA->MODER & ~(0x3FU << 10)) | (0x2AU << 10);   // PA5-7 AF
  GPIOA->AFR[0] = (GPIOA->AFR[0] & ~0xFFF00000U) | 0x55500000U;    // AF5 = SPI1
  GPIOD->MODER  = (GPIOD->MODER & ~(3U << 28)) | (1U << 28);       // PD14 = CS
  GPIOD->BSRR   = (1 << 14);                                        // CS high (idle)
  GPIOB->MODER  = (GPIOB->MODER & ~((3U << 0) | (3U << 28))) | (1U << 0) | (1U << 28);

  SPI1->CR1 = (1 << 2) | (1 << 9) | (1 << 8) | (3U << 3);   // MSTR, SSM, SSI, PCLK/16
  SPI1->CR2 = (7U << 8) | (1 << 12);                        // 8-bit, FRXTH
  SPI1->CR1 |= (1 << 6);                                    // SPE

  GPIOD->BSRR = (1 << 30);              // CS low
  spi_xfer(0x80 | 0x0F);                // read WHO_AM_I
  uint8_t id = spi_xfer(0xFF);          // clock the answer out
  GPIOD->BSRR = (1 << 14);              // CS high

  if (id == 0x33) GPIOB->BSRR = (1 << 0);    // LD1: sensor found
  else            GPIOB->BSRR = (1 << 14);   // LD3: no answer

  while (1) { }
}
`,
    starter: `#include "stm32f7xx.h"

// Step 4: uint8_t spi_xfer(uint8_t b) { ... }


int main(void)
{
  // Step 1: clocks, PA5-7 to AF5, PD14 as CS output (high), LD1 and LD3 as outputs

  // Step 2: CR1: master, SSM + SSI, baud rate

  // Step 3: CR2: 8-bit frames, FRXTH; then SPE

  // Step 5: CS low, send 0x80 | 0x0F, read the answer, CS high

  // LD1 if the answer is 0x33, otherwise LD3

  while (1) { }
}
`,
    mapping: [
      { hal: "hspi1.Init.Mode = SPI_MODE_MASTER;\nhspi1.Init.NSS = SPI_NSS_SOFT;", registers: "SPI1->CR1 |= MSTR | SSI;\nSPI1->CR1 |= SSM;" },
      { hal: "hspi1.Init.DataSize = SPI_DATASIZE_8BIT;", registers: "SPI1->CR2 = DS(0111) | FRXTH;" },
      { hal: "HAL_SPI_TransmitReceive(&hspi1, tx, rx, 2, t);", registers: "SPE on; for each byte:\nTXE, *(uint8_t *)&DR = tx[i];\nRXNE, rx[i] = *(uint8_t *)&DR;" },
    ],
    checks: [
      { id: "master", label: "SPI1 is an enabled master with software chip select", test: (r) => { const c = r.mcu.snapshot()["SPI1.CR1"]; return (c & 0x344) === 0x344; } },
      { id: "cs", label: "Chip select PD14 was low during the transfer", test: (r) => r.mcu.spiLog.length > 0 && !r.mcu.notes.some((n) => n.id === "spi-cs") },
      { id: "id", label: "The sensor answered 0x33 to WHO_AM_I", test: (r) => r.mcu.spiLog.some(([, miso]) => miso === 0x33) },
      { id: "led", label: "LD1 shows the sensor was found", test: (r, _c, p) => p.has("id") && r.mcu.ledOn("LD1") && !r.mcu.ledOn("LD3") },
      { id: "regs", label: "Done with registers only, no HAL calls", test: (r, code, p) => p.has("led") && usesRegistersOnly(code) },
    ],
    tryNext: "Power the sensor up by writing 0x01 to register 0x20, then read the six bytes from 0x28 to 0x2D and print the Z axis (it should be about 16384, which is 1 g).",
  },
];

export const lessonBySlug = (slug: string) => LESSONS.find((l) => l.slug === slug);
