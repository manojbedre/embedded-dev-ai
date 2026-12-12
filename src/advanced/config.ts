// Advanced level: the learner configures peripherals in forms and this file turns the
// configuration into readable, register-level init code (like a small CubeMX).
// The generated code is plain C that the simulator runs before the learner's app code.

export type LedId = "LD1" | "LD2" | "LD3";
export type AnalogPin = "A0" | "A1" | "A2";

export interface ProjectConfig {
  leds: Record<LedId, boolean>;
  button: "off" | "input" | "interrupt";
  uart: { enabled: boolean; baud: number; rxInterrupt: boolean };
  tick: { enabled: boolean; periodMs: number };
  pwm: { enabled: boolean; led: "LD1" | "LD2"; freqHz: number };
  adc: { enabled: boolean; pin: AnalogPin };
  i2c: { enabled: boolean };
}

export const EMPTY_CONFIG: ProjectConfig = {
  leds: { LD1: false, LD2: false, LD3: false },
  button: "off",
  uart: { enabled: false, baud: 115200, rxInterrupt: false },
  tick: { enabled: false, periodMs: 100 },
  pwm: { enabled: false, led: "LD1", freqHz: 1000 },
  adc: { enabled: false, pin: "A0" },
  i2c: { enabled: false },
};

const LED_PIN: Record<LedId, number> = { LD1: 0, LD2: 7, LD3: 14 };
const ADC_CH: Record<AnalogPin, { port: string; pin: number; ch: number }> = {
  A0: { port: "A", pin: 3, ch: 3 },
  A1: { port: "C", pin: 0, ch: 10 },
  A2: { port: "C", pin: 3, ch: 13 },
};
const PWM_MAP = {
  LD1: { tim: "TIM3", ch: 3, pin: 0, ccmr: "CCMR2", shift: 4, ccer: 8 },
  LD2: { tim: "TIM4", ch: 2, pin: 7, ccmr: "CCMR1", shift: 12, ccer: 4 },
} as const;

export interface ConfigIssue {
  level: "error" | "warn" | "info";
  text: string;
}

/** Problems a configurator should show next to the form, like CubeMX's pin conflicts. */
export function checkConfig(c: ProjectConfig): ConfigIssue[] {
  const out: ConfigIssue[] = [];
  if (c.pwm.enabled && c.leds[c.pwm.led]) {
    out.push({ level: "error", text: `${c.pwm.led} is set as a plain output and as the PWM output. A pin can only have one job: untick it under LEDs.` });
  }
  if (c.uart.enabled) {
    const brr = Math.round(16_000_000 / c.uart.baud);
    const real = 16_000_000 / brr;
    const err = Math.abs(real - c.uart.baud) / c.uart.baud;
    out.push({ level: err > 0.02 ? "warn" : "info", text: `USART3: BRR = ${brr}, real baud ${Math.round(real)} (${(err * 100).toFixed(2)}% off).${err > 0.02 ? " Over 2% is likely to garble characters." : ""}` });
    if (c.uart.baud !== 115200) out.push({ level: "warn", text: "The on-screen terminal and the ST-LINK port listen at 115200 baud." });
  }
  if (c.tick.enabled && (c.tick.periodMs < 1 || c.tick.periodMs > 60000)) out.push({ level: "error", text: "Tick period must be 1 to 60000 ms." });
  if (c.pwm.enabled) {
    const arr = Math.round(1_000_000 / c.pwm.freqHz) - 1;
    if (arr < 99) out.push({ level: "warn", text: `At ${c.pwm.freqHz} Hz there are only ${arr + 1} duty steps.` });
    if (arr > 0xffff) out.push({ level: "error", text: `${c.pwm.freqHz} Hz is too slow for a 16-bit timer at 1 MHz. Use 16 Hz or more.` });
    if (c.pwm.freqHz < 100) out.push({ level: "warn", text: "Below about 100 Hz an LED visibly flickers." });
  }
  return out;
}

/** The functions the generated code offers the app, for the docs panel. */
export function apiFor(c: ProjectConfig): { sig: string; desc: string }[] {
  const api = [{ sig: "void system_init(void)", desc: "Call first in main(). Sets up everything you configured." }];
  const leds = (Object.keys(c.leds) as LedId[]).filter((l) => c.leds[l]);
  if (leds.length) {
    api.push({ sig: "void led_set(int n, int on)", desc: `n = ${leds.map((l) => l.slice(2)).join(", ")}` });
    api.push({ sig: "void led_toggle(int n)", desc: "Flip an LED" });
  }
  if (c.button === "input") api.push({ sig: "int button_pressed(void)", desc: "1 while B1 is held" });
  if (c.button === "interrupt") api.push({ sig: "void on_button(void)", desc: "You write this. Runs in the interrupt each time B1 is pressed." });
  if (c.uart.enabled) {
    api.push({ sig: "void uart_send(const char *s)", desc: "Send a string" });
    api.push({ sig: "void uart_send_int(int n)", desc: "Send a number in decimal" });
    if (c.uart.rxInterrupt) api.push({ sig: "void on_uart_byte(uint8_t b)", desc: "You write this. Runs in the interrupt for every received byte. Keep it short." });
  }
  if (c.tick.enabled) api.push({ sig: "void on_tick(void)", desc: `You write this. Runs in the TIM2 interrupt every ${c.tick.periodMs} ms.` });
  if (c.pwm.enabled) api.push({ sig: "void pwm_set(int percent)", desc: `Brightness of ${c.pwm.led}, 0 to 100` });
  if (c.adc.enabled) api.push({ sig: "int adc_read(void)", desc: `Voltage on ${c.adc.pin}, 0 to 4095 (0 to 3.3 V)` });
  if (c.i2c.enabled) api.push({ sig: "int i2c_read(int addr, int reg, uint8_t *buf, int n)", desc: "Read n bytes from register reg of device addr (7-bit). Returns 0 on success, -1 if nobody answered." });
  api.push({ sig: "uint32_t HAL_GetTick(void)", desc: "Milliseconds since start" });
  return api;
}

const hasFn = (app: string, name: string) => new RegExp(`\\b${name}\\s*\\([^;{]*\\)\\s*\\{`).test(app);

/**
 * Generate init.c from a configuration. Callbacks the app does not define get an empty default,
 * the way weak functions work in real firmware.
 */
export function generateInit(c: ProjectConfig, app = ""): string {
  const L: string[] = [];
  const out = (s = "") => L.push(s);
  const leds = (Object.keys(c.leds) as LedId[]).filter((l) => c.leds[l]);
  const ahb = new Set<number>();
  if (leds.length || c.pwm.enabled || c.i2c.enabled) ahb.add(1);
  if (c.button !== "off") ahb.add(2);
  if (c.uart.enabled) ahb.add(3);
  if (c.adc.enabled) ahb.add("ABCDEFG".indexOf(ADC_CH[c.adc.pin].port));
  const apb1: string[] = [];
  if (c.tick.enabled) apb1.push("(1 << 0)  /* TIM2 */");
  if (c.pwm.enabled) apb1.push(c.pwm.led === "LD1" ? "(1 << 1)  /* TIM3 */" : "(1 << 2)  /* TIM4 */");
  if (c.uart.enabled) apb1.push("(1 << 18) /* USART3 */");
  if (c.i2c.enabled) apb1.push("(1 << 21) /* I2C1 */");
  const apb2: string[] = [];
  if (c.button === "interrupt") apb2.push("(1 << 14) /* SYSCFG */");
  if (c.adc.enabled) apb2.push("(1 << 8)  /* ADC1 */");

  out("// init.c: generated from your configuration. Read it to see the registers behind each setting.");
  out("// Change the configuration to change this file; edit app.c for your own logic.");
  out('#include "stm32f7xx.h"');
  out();

  // ---- helpers ----
  if (leds.length) {
    out("void led_set(int n, int on)");
    out("{");
    out("  int pin = n == 1 ? 0 : n == 2 ? 7 : 14;           // LD1 = PB0, LD2 = PB7, LD3 = PB14");
    out("  GPIOB->BSRR = on ? (1U << pin) : (1U << (pin + 16));");
    out("}");
    out();
    out("void led_toggle(int n)");
    out("{");
    out("  int pin = n == 1 ? 0 : n == 2 ? 7 : 14;");
    out("  GPIOB->ODR ^= (1U << pin);");
    out("}");
    out();
  }
  if (c.button === "input") {
    out("int button_pressed(void)");
    out("{");
    out("  return (GPIOC->IDR >> 13) & 1;                     // B1 = PC13, high when pressed");
    out("}");
    out();
  }
  if (c.uart.enabled) {
    out("void uart_putc(char ch)");
    out("{");
    out("  while (!(USART3->ISR & (1 << 7))) { }              // TXE");
    out("  USART3->TDR = ch;");
    out("}");
    out();
    out("void uart_send(const char *s)");
    out("{");
    out("  for (int i = 0; s[i] != 0; i++) uart_putc(s[i]);");
    out("}");
    out();
    out("void uart_send_int(int n)");
    out("{");
    out("  char digits[12];");
    out("  int len = 0;");
    out("  if (n < 0) { uart_putc('-'); n = -n; }");
    out("  do { digits[len++] = '0' + n % 10; n = n / 10; } while (n > 0);");
    out("  while (len > 0) uart_putc(digits[--len]);");
    out("}");
    out();
  }
  if (c.pwm.enabled) {
    const m = PWM_MAP[c.pwm.led];
    out("void pwm_set(int percent)");
    out("{");
    out("  if (percent < 0) percent = 0;");
    out("  if (percent > 100) percent = 100;");
    out(`  ${m.tim}->CCR${m.ch} = (${m.tim}->ARR + 1) * percent / 100;`);
    out("}");
    out();
  }
  if (c.adc.enabled) {
    out("int adc_read(void)");
    out("{");
    out("  ADC1->CR2 |= (1 << 30);                            // SWSTART");
    out("  while (!(ADC1->SR & (1 << 1))) { }                 // EOC");
    out("  return ADC1->DR;                                    // reading DR clears EOC");
    out("}");
    out();
  }
  if (c.i2c.enabled) {
    out("int i2c_read(int addr, int reg, uint8_t *buf, int n)");
    out("{");
    out("  I2C1->CR2 = (addr << 1) | (1 << 16) | (1 << 13);  // write 1 byte, START");
    out("  while (!(I2C1->ISR & ((1 << 1) | (1 << 4)))) { }   // TXIS or NACKF");
    out("  if (I2C1->ISR & (1 << 4)) { I2C1->ICR = (1 << 4) | (1 << 5); return -1; }");
    out("  I2C1->TXDR = reg;");
    out("  while (!(I2C1->ISR & (1 << 6))) { }                // TC");
    out("  I2C1->CR2 = (addr << 1) | (1 << 10) | (n << 16) | (1 << 25) | (1 << 13);   // read n, AUTOEND");
    out("  for (int i = 0; i < n; i++) {");
    out("    while (!(I2C1->ISR & (1 << 2))) { }              // RXNE");
    out("    buf[i] = I2C1->RXDR;");
    out("  }");
    out("  while (!(I2C1->ISR & (1 << 5))) { }                // STOPF");
    out("  I2C1->ICR = (1 << 5);");
    out("  return 0;");
    out("}");
    out();
  }

  // ---- default callbacks ----
  const defaults: [boolean, string, string][] = [
    [c.button === "interrupt", "on_button", "void on_button(void) { }"],
    [c.uart.enabled && c.uart.rxInterrupt, "on_uart_byte", "void on_uart_byte(uint8_t b) { }"],
    [c.tick.enabled, "on_tick", "void on_tick(void) { }"],
  ];
  for (const [on, name, body] of defaults) {
    if (on && !hasFn(app, name)) { out(`${body}   // default: app.c does not define ${name}()`); out(); }
  }

  // ---- interrupt handlers ----
  if (c.button === "interrupt") {
    out("void EXTI15_10_IRQHandler(void)");
    out("{");
    out("  if (EXTI->PR & (1 << 13)) {");
    out("    EXTI->PR = (1 << 13);                            // clear by writing 1");
    out("    on_button();");
    out("  }");
    out("}");
    out();
  }
  if (c.uart.enabled && c.uart.rxInterrupt) {
    out("void USART3_IRQHandler(void)");
    out("{");
    out("  if (USART3->ISR & (1 << 5)) on_uart_byte(USART3->RDR);   // RXNE; reading RDR clears it");
    out("  if (USART3->ISR & (1 << 3)) USART3->ICR = (1 << 3);      // overrun: clear it");
    out("}");
    out();
  }
  if (c.tick.enabled) {
    out("void TIM2_IRQHandler(void)");
    out("{");
    out("  if (TIM2->SR & 1) {");
    out("    TIM2->SR &= ~1U;                                 // clear UIF");
    out("    on_tick();");
    out("  }");
    out("}");
    out();
  }

  // ---- system_init ----
  out("void system_init(void)");
  out("{");
  out("  // Clock: 16 MHz HSI after reset (no PLL). Timers, USART3 and I2C1 all run from 16 MHz.");
  if (ahb.size) {
    const bits = [...ahb].sort().map((i) => `(1 << ${i})`).join(" | ");
    out(`  RCC->AHB1ENR |= ${bits};   // GPIO ${[...ahb].sort().map((i) => "ABCDEFG"[i]).join(", ")}`);
  }
  if (apb1.length) out(`  RCC->APB1ENR |= ${apb1.join(" | ")};`);
  if (apb2.length) out(`  RCC->APB2ENR |= ${apb2.join(" | ")};`);

  if (leds.length) {
    out();
    out(`  // LEDs ${leds.join(", ")}: output, push-pull`);
    const clr = leds.map((l) => `(3U << ${LED_PIN[l] * 2})`).join(" | ");
    const set = leds.map((l) => `(1U << ${LED_PIN[l] * 2})`).join(" | ");
    out(`  GPIOB->MODER = (GPIOB->MODER & ~(${clr})) | ${set};`);
  }
  if (c.button !== "off") {
    out();
    out("  // B1 on PC13: input (the board has its own pull-down)");
    out("  GPIOC->MODER &= ~(3U << 26);");
    if (c.button === "interrupt") {
      out("  SYSCFG->EXTICR[3] = (SYSCFG->EXTICR[3] & ~(0xFU << 4)) | (2U << 4);   // EXTI13 = port C");
      out("  EXTI->RTSR |= (1 << 13);                           // rising edge = press");
      out("  EXTI->IMR  |= (1 << 13);");
      out("  NVIC_EnableIRQ(EXTI15_10_IRQn);");
    }
  }
  if (c.uart.enabled) {
    const brr = Math.round(16_000_000 / c.uart.baud);
    out();
    out(`  // USART3 on PD8 (TX) / PD9 (RX), AF7, ${c.uart.baud} baud: the ST-LINK virtual COM port`);
    out("  GPIOD->MODER  = (GPIOD->MODER & ~(0xFU << 16)) | (0xAU << 16);");
    out("  GPIOD->AFR[1] = (GPIOD->AFR[1] & ~0xFFU) | 0x77U;");
    out(`  USART3->BRR = ${brr};                                 // 16 MHz / ${c.uart.baud}`);
    out(`  USART3->CR1 = (1 << 3) | (1 << 2)${c.uart.rxInterrupt ? " | (1 << 5)" : ""};   // TE, RE${c.uart.rxInterrupt ? ", RXNEIE" : ""}`);
    out("  USART3->CR1 |= (1 << 0);                           // UE");
    if (c.uart.rxInterrupt) out("  NVIC_EnableIRQ(USART3_IRQn);");
  }
  if (c.pwm.enabled) {
    const m = PWM_MAP[c.pwm.led];
    const arr = Math.round(1_000_000 / c.pwm.freqHz) - 1;
    out();
    out(`  // PWM on ${c.pwm.led} (PB${m.pin}) = ${m.tim} channel ${m.ch}, AF2, ${c.pwm.freqHz} Hz`);
    const afr = m.pin < 8 ? 0 : 1;
    const sh = (m.pin % 8) * 4;
    out(`  GPIOB->MODER = (GPIOB->MODER & ~(3U << ${m.pin * 2})) | (2U << ${m.pin * 2});`);
    out(`  GPIOB->AFR[${afr}] = (GPIOB->AFR[${afr}] & ~(0xFU << ${sh})) | (2U << ${sh});`);
    out(`  ${m.tim}->PSC = 16 - 1;                              // 1 MHz count`);
    out(`  ${m.tim}->ARR = ${arr};                                // ${c.pwm.freqHz} Hz`);
    out(`  ${m.tim}->${m.ccmr} |= (6U << ${m.shift}) | (1U << ${m.shift - 1});   // PWM mode 1, preload`);
    out(`  ${m.tim}->CCR${m.ch} = 0;                                // start at 0 %`);
    out(`  ${m.tim}->CCER |= (1 << ${m.ccer});                       // channel output on`);
    out(`  ${m.tim}->EGR = 1;`);
    out(`  ${m.tim}->CR1 |= 1;`);
  }
  if (c.adc.enabled) {
    const a = ADC_CH[c.adc.pin];
    out();
    out(`  // ADC1 channel ${a.ch} on ${c.adc.pin} (P${a.port}${a.pin}), analog mode, single conversions`);
    out(`  GPIO${a.port}->MODER |= (3U << ${a.pin * 2});`);
    out(`  ADC1->SQR3 = ${a.ch};`);
    if (a.ch < 10) out(`  ADC1->SMPR2 |= (4U << ${a.ch * 3});                // 84-cycle sample time`);
    else out(`  ADC1->SMPR1 |= (4U << ${(a.ch - 10) * 3});                // 84-cycle sample time`);
    out("  ADC1->CR2 |= 1;                                    // ADON");
  }
  if (c.i2c.enabled) {
    out();
    out("  // I2C1 on PB8 (SCL) / PB9 (SDA): open-drain, pull-up, AF4, 100 kHz");
    out("  GPIOB->MODER  = (GPIOB->MODER & ~(0xFU << 16)) | (0xAU << 16);");
    out("  GPIOB->OTYPER |= (1 << 8) | (1 << 9);");
    out("  GPIOB->PUPDR  = (GPIOB->PUPDR & ~(0xFU << 16)) | (0x5U << 16);");
    out("  GPIOB->AFR[1] = (GPIOB->AFR[1] & ~0xFFU) | 0x44U;");
    out("  I2C1->TIMINGR = 0x00303D5B;");
    out("  I2C1->CR1 |= 1;                                    // PE");
  }
  if (c.tick.enabled) {
    out();
    out(`  // TIM2: 1 ms ticks, interrupt every ${c.tick.periodMs} ms -> on_tick()`);
    out("  TIM2->PSC = 16000 - 1;");
    out(`  TIM2->ARR = ${c.tick.periodMs} - 1;`);
    out("  TIM2->EGR = 1;");
    out("  TIM2->SR = 0;");
    out("  TIM2->DIER |= 1;                                   // UIE");
    out("  NVIC_EnableIRQ(TIM2_IRQn);");
    out("  TIM2->CR1 |= 1;                                    // CEN");
  }
  out("}");
  return L.join("\n") + "\n";
}
