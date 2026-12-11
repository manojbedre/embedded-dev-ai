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
];

export const lessonBySlug = (slug: string) => LESSONS.find((l) => l.slug === slug);
