// Advanced level: the learner configures peripherals in forms and this file turns the
// configuration into readable, register-level init code (like a small CubeMX).
// The generated code is plain C that the simulator runs before the learner's app code.

export type LedId = "LD1" | "LD2" | "LD3";
export type AnalogPin = "A0" | "A1" | "A2";

export interface ProjectConfig {
  leds: Record<LedId, boolean>;
  button: "off" | "input" | "interrupt";
  uart: { enabled: boolean; baud: number; rxInterrupt: boolean; dmaTx?: boolean };
  tick: { enabled: boolean; periodMs: number };
  pwm: { enabled: boolean; led: "LD1" | "LD2"; freqHz: number };
  adc: { enabled: boolean; pin: AnalogPin };
  i2c: { enabled: boolean };
  /** TIM2 channel 1 input capture on PA0. */
  capture?: { enabled: boolean };
  /** System clock. Older saved configurations have none, which means 16 MHz. */
  clock?: { mhz: ClockMhz };
}

export type ClockMhz = 16 | 96 | 216;

export interface ClockPlan {
  mhz: ClockMhz;
  sysclk: number; pclk1: number; pclk2: number; timclk1: number;
  /** PLL settings from the Nucleo's 8 MHz HSE (ST-LINK clock, bypass). */
  m: number; n: number; p: number; q: number; latency: number; apb1Div: number; apb2Div: number; overdrive: boolean;
}

/** The three clock setups the configurator offers. 96 and 216 MHz use the PLL from HSE. */
export function clockPlan(c: ProjectConfig): ClockPlan {
  const mhz = c.clock?.mhz ?? 16;
  if (mhz === 96) return { mhz, sysclk: 96e6, pclk1: 48e6, pclk2: 96e6, timclk1: 96e6, m: 4, n: 192, p: 4, q: 8, latency: 3, apb1Div: 2, apb2Div: 1, overdrive: false };
  if (mhz === 216) return { mhz, sysclk: 216e6, pclk1: 54e6, pclk2: 108e6, timclk1: 108e6, m: 4, n: 216, p: 2, q: 9, latency: 7, apb1Div: 4, apb2Div: 2, overdrive: true };
  return { mhz: 16, sysclk: 16e6, pclk1: 16e6, pclk2: 16e6, timclk1: 16e6, m: 0, n: 0, p: 0, q: 0, latency: 0, apb1Div: 1, apb2Div: 1, overdrive: false };
}

/** I2C TIMINGR for 100 kHz standard mode, from the I2C kernel clock (APB1). Gives 0x00303D5B at 16 MHz. */
export function i2cTiming(pclk1: number): number {
  const presc = Math.max(0, Math.round(pclk1 / 16e6) - 1);
  const t = (presc + 1) / pclk1;
  const scll = Math.round(5.75e-6 / t) - 1, sclh = Math.round(3.875e-6 / t) - 1;
  const scldel = Math.max(0, Math.ceil(250e-9 / t - 1e-9) - 1);
  return ((presc << 28) | (scldel << 20) | (0 << 16) | (sclh << 8) | scll) >>> 0;
}

const MHZ = (hz: number) => `${hz / 1e6} MHz`;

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
  const clk = clockPlan(c);
  if (clk.mhz !== 16) out.push({ level: "info", text: `Clock: HSE 8 MHz -> PLL (M ${clk.m}, N ${clk.n}, P ${clk.p}) = ${MHZ(clk.sysclk)}. APB1 ${MHZ(clk.pclk1)} (timers ${MHZ(clk.timclk1)}), APB2 ${MHZ(clk.pclk2)}, ${clk.latency} flash wait states${clk.overdrive ? ", over-drive on" : ""}.` });
  if (c.uart.enabled) {
    const brr = Math.round(clk.pclk1 / c.uart.baud);
    const real = clk.pclk1 / brr;
    const err = Math.abs(real - c.uart.baud) / c.uart.baud;
    out.push({ level: err > 0.02 ? "warn" : "info", text: `USART3: BRR = ${brr}, real baud ${Math.round(real)} (${(err * 100).toFixed(2)}% off).${err > 0.02 ? " Over 2% is likely to garble characters." : ""}` });
    if (c.uart.baud !== 115200) out.push({ level: "warn", text: "The on-screen terminal and the ST-LINK port listen at 115200 baud." });
  }
  if (c.capture?.enabled && c.tick.enabled) out.push({ level: "error", text: "Input capture and the tick timer both need TIM2. Use one of them; for a once-a-second job with capture, check HAL_GetTick() in main()." });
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
    if (c.uart.dmaTx) {
      api.push({ sig: "void uart_send_dma(const char *buf, int n)", desc: "Start sending n bytes with DMA and return at once. buf must stay unchanged until the transfer is done." });
      api.push({ sig: "int uart_dma_busy(void)", desc: "1 while a DMA transfer is still running" });
      api.push({ sig: "void on_uart_dma_done(void)", desc: "You write this. Runs in the DMA interrupt when the last byte has been handed to the UART." });
    }
  }
  if (c.tick.enabled) api.push({ sig: "void on_tick(void)", desc: `You write this. Runs in the TIM2 interrupt every ${c.tick.periodMs} ms.` });
  if (c.pwm.enabled) api.push({ sig: "void pwm_set(int percent)", desc: `Brightness of ${c.pwm.led}, 0 to 100` });
  if (c.adc.enabled) api.push({ sig: "int adc_read(void)", desc: `Voltage on ${c.adc.pin}, 0 to 4095 (0 to 3.3 V)` });
  if (c.i2c.enabled) api.push({ sig: "int i2c_read(int addr, int reg, uint8_t *buf, int n)", desc: "Read n bytes from register reg of device addr (7-bit). Returns 0 on success, -1 if nobody answered." });
  if (c.capture?.enabled) api.push({ sig: "void on_capture(uint32_t t)", desc: "You write this. Runs on every rising edge on PA0 with the TIM2 count at that edge, in 1 µs ticks. The difference between two calls is the period." });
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
  const clk = clockPlan(c);
  const ahb = new Set<number>();
  if (leds.length || c.pwm.enabled || c.i2c.enabled) ahb.add(1);
  if (c.button !== "off") ahb.add(2);
  if (c.capture?.enabled) ahb.add(0);
  if (c.uart.enabled) ahb.add(3);
  if (c.adc.enabled) ahb.add("ABCDEFG".indexOf(ADC_CH[c.adc.pin].port));
  const apb1: string[] = [];
  if (c.tick.enabled || c.capture?.enabled) apb1.push("(1 << 0)  /* TIM2 */");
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
    if (c.uart.dmaTx) {
      out("volatile int uart_dma_running = 0;");
      out();
      out("int uart_dma_busy(void)");
      out("{");
      out("  return uart_dma_running;");
      out("}");
      out();
      out("void uart_send_dma(const char *buf, int n)");
      out("{");
      out("  while (uart_dma_running) { }                       // the last transfer must finish first");
      out("  uart_dma_running = 1;");
      out("  DMA1_Stream3->CR &= ~1U;                           // EN off: addresses can only change while it is off");
      out("  while (DMA1_Stream3->CR & 1) { }");
      out("  DMA1->LIFCR = (0x3DU << 22);                       // clear every stream 3 flag");
      out("  DMA1_Stream3->M0AR = (uint32_t)buf;                // where the bytes are");
      out("  DMA1_Stream3->NDTR = n;                            // how many");
      out("  DMA1_Stream3->CR |= 1;                             // go: the UART pulls each byte when TDR is empty");
      out("}");
      out();
    }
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
    [c.uart.enabled && !!c.uart.dmaTx, "on_uart_dma_done", "void on_uart_dma_done(void) { }"],
    [!!c.capture?.enabled, "on_capture", "void on_capture(uint32_t t) { }"],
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
  if (c.uart.enabled && c.uart.dmaTx) {
    out("void DMA1_Stream3_IRQHandler(void)");
    out("{");
    out("  if (DMA1->LISR & (1 << 27)) {                      // TCIF3: all bytes handed over");
    out("    DMA1->LIFCR = (1 << 27);                         // clear it by writing 1");
    out("    uart_dma_running = 0;");
    out("    on_uart_dma_done();");
    out("  }");
    out("}");
    out();
  }
  if (c.capture?.enabled && !c.tick.enabled) {
    out("void TIM2_IRQHandler(void)");
    out("{");
    out("  if (TIM2->SR & (1 << 1)) {                         // CC1IF: an edge was captured");
    out("    on_capture(TIM2->CCR1);                          // reading CCR1 clears CC1IF");
    out("  }");
    out("  if (TIM2->SR & (1 << 9)) TIM2->SR &= ~(1U << 9);   // CC1OF: an edge came before the last was read");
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

  // ---- system clock ----
  if (clk.mhz !== 16) {
    const pBits = clk.p / 2 - 1;
    const ppre = (d: number) => (d === 1 ? 0 : 3 + Math.log2(d));
    out(`void system_clock_config(void)`);
    out("{");
    out(`  // ${MHZ(clk.sysclk)} from the 8 MHz HSE that the ST-LINK supplies. Order matters: every step waits for the last.`);
    out("  RCC->APB1ENR |= (1 << 28);                         // PWR clock (for over-drive)");
    out("  RCC->CR |= (1 << 18) | (1 << 16);                  // HSEBYP + HSEON: take the ST-LINK's ready-made clock");
    out("  while (!(RCC->CR & (1 << 17))) { }                 // HSERDY");
    out(`  RCC->PLLCFGR = (${clk.m} << 0)                          // M: 8 MHz / ${clk.m} = ${8 / clk.m} MHz into the VCO`);
    out(`               | (${clk.n} << 6)                        // N: x ${clk.n} = ${(8 / clk.m) * clk.n} MHz VCO`);
    out(`               | (${pBits} << 16)                         // P: /${clk.p} = ${MHZ(clk.sysclk)} SYSCLK`);
    out("               | (1 << 22)                         // source: HSE");
    out(`               | (${clk.q} << 24);                       // Q: /${clk.q} = 48 MHz for USB`);
    out("  RCC->CR |= (1 << 24);                              // PLLON");
    out("  while (!(RCC->CR & (1 << 25))) { }                 // PLLRDY");
    if (clk.overdrive) {
      out("  PWR->CR1 |= (1 << 16);                             // over-drive: needed above 180 MHz");
      out("  while (!(PWR->CSR1 & (1 << 16))) { }              // ODRDY");
      out("  PWR->CR1 |= (1 << 17);                             // ODSWEN");
      out("  while (!(PWR->CSR1 & (1 << 17))) { }              // ODSWRDY");
    }
    out(`  FLASH->ACR = ${clk.latency} | (1 << 8) | (1 << 9);                 // ${clk.latency} wait states BEFORE speeding up, prefetch + ART`);
    out(`  RCC->CFGR = (${ppre(clk.apb1Div)} << 10)                       // APB1 = HCLK / ${clk.apb1Div} = ${MHZ(clk.pclk1)} (max 54)`);
    out(`            | (${ppre(clk.apb2Div)} << 13)                       // APB2 = HCLK / ${clk.apb2Div} = ${MHZ(clk.pclk2)} (max 108)`);
    out("            | (2 << 0);                        // SW = PLL");
    out("  while (((RCC->CFGR >> 2) & 3) != 2) { }            // wait until SWS says PLL");
    out("}");
    out();
  }

  // ---- system_init ----
  out("void system_init(void)");
  out("{");
  if (clk.mhz === 16) out("  // Clock: 16 MHz HSI after reset (no PLL). Timers, USART3 and I2C1 all run from 16 MHz.");
  else {
    out(`  system_clock_config();                             // ${MHZ(clk.sysclk)}: do this first, everything below is timed from it`);
  }
  if (c.uart.enabled && c.uart.dmaTx) ahb.add(21);
  if (ahb.size) {
    const bits = [...ahb].sort((x, y) => x - y).map((i) => `(1 << ${i})`).join(" | ");
    out(`  RCC->AHB1ENR |= ${bits};   // ${[...ahb].sort((x, y) => x - y).map((i) => (i === 21 ? "DMA1" : `GPIO${"ABCDEFG"[i]}`)).join(", ")}`);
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
    const brr = Math.round(clk.pclk1 / c.uart.baud);
    out();
    out(`  // USART3 on PD8 (TX) / PD9 (RX), AF7, ${c.uart.baud} baud: the ST-LINK virtual COM port`);
    out("  GPIOD->MODER  = (GPIOD->MODER & ~(0xFU << 16)) | (0xAU << 16);");
    out("  GPIOD->AFR[1] = (GPIOD->AFR[1] & ~0xFFU) | 0x77U;");
    out(`  USART3->BRR = ${brr};                                 // APB1 ${MHZ(clk.pclk1)} / ${c.uart.baud}`);
    out(`  USART3->CR1 = (1 << 3) | (1 << 2)${c.uart.rxInterrupt ? " | (1 << 5)" : ""};   // TE, RE${c.uart.rxInterrupt ? ", RXNEIE" : ""}`);
    out("  USART3->CR1 |= (1 << 0);                           // UE");
    if (c.uart.rxInterrupt) out("  NVIC_EnableIRQ(USART3_IRQn);");
    if (c.uart.dmaTx) {
      out();
      out("  // DMA1 stream 3, channel 4 = USART3_TX: memory -> USART3->TDR, one byte per request");
      out("  DMA1_Stream3->PAR = (uint32_t)&USART3->TDR;          // fixed destination");
      out("  DMA1_Stream3->CR = (4U << 25)                        // CHSEL = 4: USART3_TX");
      out("                   | (1 << 10)                         // MINC: next byte of the buffer each time");
      out("                   | (1 << 6)                          // DIR = 01: memory to peripheral");
      out("                   | (1 << 4);                         // TCIE: interrupt when done");
      out("  USART3->CR3 |= (1 << 7);                           // DMAT: TXE now asks the DMA instead of the CPU");
      out("  NVIC_EnableIRQ(DMA1_Stream3_IRQn);");
    }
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
    out(`  ${m.tim}->PSC = ${clk.timclk1 / 1e6} - 1;                              // timer clock ${MHZ(clk.timclk1)} / ${clk.timclk1 / 1e6} = 1 MHz count`);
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
    if (clk.pclk2 / 2 > 36e6) out(`  ADC->CCR = (1 << 16);                              // ADC clock = APB2 ${MHZ(clk.pclk2)} / 4 = ${MHZ(clk.pclk2 / 4)} (max 36)`);
    out("  ADC1->CR2 |= 1;                                    // ADON");
  }
  if (c.i2c.enabled) {
    out();
    out("  // I2C1 on PB8 (SCL) / PB9 (SDA): open-drain, pull-up, AF4, 100 kHz");
    out("  GPIOB->MODER  = (GPIOB->MODER & ~(0xFU << 16)) | (0xAU << 16);");
    out("  GPIOB->OTYPER |= (1 << 8) | (1 << 9);");
    out("  GPIOB->PUPDR  = (GPIOB->PUPDR & ~(0xFU << 16)) | (0x5U << 16);");
    out("  GPIOB->AFR[1] = (GPIOB->AFR[1] & ~0xFFU) | 0x44U;");
    out(`  I2C1->TIMINGR = 0x${i2cTiming(clk.pclk1).toString(16).toUpperCase().padStart(8, "0")};                       // 100 kHz from APB1 ${MHZ(clk.pclk1)}`);
    out("  I2C1->CR1 |= 1;                                    // PE");
  }
  if (c.capture?.enabled && !c.tick.enabled) {
    out();
    out("  // TIM2 channel 1 on PA0 (AF1): capture the counter on each rising edge, 1 µs per count");
    out("  GPIOA->MODER = (GPIOA->MODER & ~(3U << 0)) | (2U << 0);   // PA0 alternate function");
    out("  GPIOA->AFR[0] = (GPIOA->AFR[0] & ~0xFU) | 1U;            // AF1 = TIM2_CH1");
    out(`  TIM2->PSC = ${clk.timclk1 / 1e6} - 1;                              // ${MHZ(clk.timclk1)} / ${clk.timclk1 / 1e6} = 1 MHz`);
    out("  TIM2->ARR = 0xFFFFFFFF;                            // TIM2 is 32-bit: wraps after 71 minutes");
    out("  TIM2->CCMR1 = (TIM2->CCMR1 & ~3U) | 1U;            // CC1S = 01: channel 1 is an input, from TI1 (PA0)");
    out("  TIM2->CCER = (1 << 0);                             // CC1E: capture on, CC1P = 0: rising edges");
    out("  TIM2->EGR = 1;");
    out("  TIM2->SR = 0;");
    out("  TIM2->DIER |= (1 << 1);                            // CC1IE: interrupt on each capture");
    out("  NVIC_EnableIRQ(TIM2_IRQn);");
    out("  TIM2->CR1 |= 1;                                    // CEN");
  }
  if (c.tick.enabled) {
    out();
    if (clk.timclk1 / 1000 <= 65536) {
      out(`  // TIM2: 1 ms ticks, interrupt every ${c.tick.periodMs} ms -> on_tick()`);
      out(`  TIM2->PSC = ${clk.timclk1 / 1000} - 1;                            // ${MHZ(clk.timclk1)} / ${clk.timclk1 / 1000} = 1 kHz`);
      out(`  TIM2->ARR = ${c.tick.periodMs} - 1;`);
    } else {
      out(`  // TIM2: 0.1 ms ticks (PSC is only 16 bits, so 1 ms ticks don't fit at ${MHZ(clk.timclk1)}), interrupt every ${c.tick.periodMs} ms -> on_tick()`);
      out(`  TIM2->PSC = ${clk.timclk1 / 10000} - 1;                            // ${MHZ(clk.timclk1)} / ${clk.timclk1 / 10000} = 10 kHz`);
      out(`  TIM2->ARR = ${c.tick.periodMs * 10} - 1;                           // TIM2 is 32-bit`);
    }
    out("  TIM2->EGR = 1;");
    out("  TIM2->SR = 0;");
    out("  TIM2->DIER |= 1;                                   // UIE");
    out("  NVIC_EnableIRQ(TIM2_IRQn);");
    out("  TIM2->CR1 |= 1;                                    // CEN");
  }
  out("}");
  return L.join("\n") + "\n";
}
