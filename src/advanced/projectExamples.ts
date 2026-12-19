// Worked examples for the Advanced projects. Each one is an app.c that runs with the project's
// solution configuration; projectExamples.test.ts runs every one in the simulator.
import type { StmExtras } from "@/content/stmExamples";

const HEAD = "// app.c: runs with the project's finished configuration.\n\n";
const RING = `#define RX_SIZE 64
volatile uint8_t rx_buf[RX_SIZE];
volatile int rx_head = 0;
int rx_tail = 0;

void on_uart_byte(uint8_t b)          // USART3 interrupt, one byte at a time
{
  int next = (rx_head + 1) % RX_SIZE;
  if (next != rx_tail) { rx_buf[rx_head] = b; rx_head = next; }
}
`;

export const PROJECT_EXTRAS: Record<string, StmExtras> = {
  "uart-command-line": {
    examples: [
      {
        title: "Echo each line back",
        code: `${HEAD}${RING}
int main(void)
{
  system_init();
  char line[32];
  int len = 0;
  while (1) {
    while (rx_tail != rx_head) {
      char c = rx_buf[rx_tail];
      rx_tail = (rx_tail + 1) % RX_SIZE;
      if (c == '\\r') {
        line[len] = 0;
        uart_send("You said: ");
        uart_send(line);
        uart_send("\\r\\n");
        len = 0;
      } else if (len < 31) line[len++] = c;
    }
  }
}
`,
        result: "Type hello and press Enter: the board answers \"You said: hello\".",
        note: "The interrupt only stores bytes; main collects them into a line and acts when Enter (\\r) arrives. That split is the whole idea of this project.",
        check: (t) => { t.run(30); t.type("hello\r"); t.run(200); return t.r.mcu.uartOut.includes("You said: hello"); },
      },
      {
        title: "How many bytes are waiting?",
        code: `${HEAD}${RING}
int main(void)
{
  system_init();
  uint32_t shown = 0;
  while (1) {
    if (HAL_GetTick() - shown >= 500) {
      shown = HAL_GetTick();
      int waiting = (rx_head - rx_tail + RX_SIZE) % RX_SIZE;
      uart_send("waiting=");
      uart_send_int(waiting);
      uart_send("\\r\\n");
    }
  }
}
`,
        result: "Type abc: the next report says waiting=3, because main never takes them out.",
        note: "head - tail is the count, and + RX_SIZE then % RX_SIZE fixes it when head has wrapped round to the start.",
        check: (t) => { t.run(30); t.type("abc"); t.run(600); return t.r.mcu.uartOut.includes("waiting=3"); },
      },
      {
        title: "A command with a number: blink N",
        code: `${HEAD}${RING}
int main(void)
{
  system_init();
  char line[32];
  int len = 0;
  while (1) {
    while (rx_tail != rx_head) {
      char c = rx_buf[rx_tail];
      rx_tail = (rx_tail + 1) % RX_SIZE;
      if (c != '\\r') { if (len < 31) line[len++] = c; continue; }
      line[len] = 0;
      len = 0;
      if (strncmp(line, "blink ", 6) == 0) {
        int n = 0;
        for (int i = 6; line[i] >= '0' && line[i] <= '9'; i++) n = n * 10 + (line[i] - '0');
        uart_send("blinking ");
        uart_send_int(n);
        uart_send(" times\\r\\n");
        for (int i = 0; i < n; i++) { led_set(1, 1); HAL_Delay(100); led_set(1, 0); HAL_Delay(100); }
      }
    }
  }
}
`,
        result: "blink 3 answers \"blinking 3 times\" and LD1 flashes three times. blink 12 works too.",
        note: "n = n * 10 + digit turns the characters 1, 2 into the number 12, one digit at a time. This is what atoi() does.",
        check: (t) => { t.run(30); t.type("blink 12\r"); t.run(300); return t.r.mcu.uartOut.includes("blinking 12 times"); },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["next = (head + 1) % SIZE", "where the next byte goes, wrapping round"],
      ["head == tail", "the buffer is empty"],
      ["next == tail", "the buffer is full: drop the byte"],
      ["(head - tail + SIZE) % SIZE", "how many bytes are waiting"],
      ["strcmp(a, b) == 0", "the two texts are equal"],
      ["strncmp(a, \"on \", 3) == 0", "a starts with \"on \""],
      ["n = n * 10 + (c - '0')", "build a number from digits"],
    ],
    troubleshoot: [
      { error: "Characters go missing when I type fast", why: "Work was done in the interrupt, or the buffer filled up.", fix: "Keep the interrupt to store-and-return, and make RX_SIZE bigger." },
      { error: "Commands never match", why: "The line still contains \\r or \\n, or a space at the end.", fix: "End the line at \\r or \\n and don't copy it into the text." },
      { error: "The board stops responding after a long line", why: "line[] overflowed and wrote over other variables.", fix: "Check len < sizeof(line) - 1 before storing." },
      { error: "Nothing arrives at all", why: "The RX interrupt isn't enabled in the configuration.", fix: "Tick \"Receive with interrupt\" in Configure." },
    ],
  },

  "fan-controller": {
    examples: [
      {
        title: "Report only when the speed changes",
        code: `${HEAD}volatile int speed = 0;
void on_tick(void) { speed = adc_read() * 100 / 4095; pwm_set(speed); }

int main(void)
{
  system_init();
  int shown = -100;
  while (1) {
    int s = speed;
    if (s > shown + 4 || s < shown - 4) {   // changed by 5 % or more
      shown = s;
      uart_send("speed ");
      uart_send_int(s);
      uart_send("%\\r\\n");
    }
  }
}
`,
        result: "One line when it starts, then a new line only when you turn the knob.",
        note: "Copy the shared variable into s once, so the test and the print use the same value even if the interrupt changes it in between.",
        check: (t) => { t.r.mcu.analog.PA3 = 1.65; t.run(200); const a = t.r.mcu.uartOut; t.run(500); const same = t.r.mcu.uartOut === a; t.r.mcu.analog.PA3 = 3.3; t.run(200); return same && t.r.mcu.uartOut.includes("speed 100%"); },
      },
      {
        title: "A minimum speed: fans stall below 20 %",
        code: `${HEAD}volatile int speed = 0;
void on_tick(void)
{
  int s = adc_read() * 100 / 4095;
  if (s < 20) s = 0;                 // too slow to spin: switch it off instead
  speed = s;
  pwm_set(s);
}

int main(void)
{
  system_init();
  while (1) {
    uart_send("speed ");
    uart_send_int(speed);
    uart_send("%\\r\\n");
    HAL_Delay(1000);
  }
}
`,
        result: "Below a fifth of the knob the speed reads 0 %, then jumps to 20 %.",
        note: "Real motors need a minimum duty to start. Small PWM values just make them hum.",
        check: (t) => { t.r.mcu.analog.PA3 = 0.3; t.run(1200); return t.r.mcu.uartOut.includes("speed 0%"); },
      },
      {
        title: "Hysteresis on the alarm LED",
        code: `${HEAD}volatile int speed = 0;
int alarm = 0;
void on_tick(void)
{
  speed = adc_read() * 100 / 4095;
  pwm_set(speed);
  if (speed > 90) alarm = 1;          // switch on above 90 %
  if (speed < 80) alarm = 0;          // but only off again below 80 %
  led_set(3, alarm);
}

int main(void) { system_init(); while (1) { } }
`,
        result: "LD3 comes on above 90 % and stays on until you go back below 80 %.",
        note: "With one threshold, a value sitting right at 90 % makes the LED flicker. Two thresholds (hysteresis) stop that.",
        check: (t) => { t.r.mcu.analog.PA3 = 3.2; t.run(200); const on = t.led("LD3"); t.r.mcu.analog.PA3 = 2.8; t.run(200); const still = t.led("LD3"); t.r.mcu.analog.PA3 = 2.4; t.run(200); return on && still && !t.led("LD3"); },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["adc_read() * 100 / 4095", "0..4095 to 0..100 %"],
      ["pwm_set(percent)", "duty cycle of the fan / LED"],
      ["on_tick()", "runs every 50 ms from TIM2: sample, compute, drive"],
      ["volatile int x;", "shared between on_tick and main"],
      ["if (v > hi) on = 1; if (v < lo) on = 0;", "hysteresis"],
    ],
    troubleshoot: [
      { error: "The UART output stutters or the board feels slow", why: "uart_send in on_tick: printing takes far longer than the 50 ms tick allows.", fix: "Set a flag in on_tick and print from main." },
      { error: "Speed is always 0", why: "Dividing first: adc_read() / 4095 is 0 in integer maths.", fix: "Multiply by 100 first." },
      { error: "The alarm LED flickers near the limit", why: "Noise crosses one threshold back and forth.", fix: "Use two thresholds (hysteresis), or average readings." },
    ],
  },

  "full-speed-clock": {
    examples: [
      {
        title: "Which clock is running the CPU?",
        code: `${HEAD}int main(void)
{
  system_init();
  int sws = (RCC->CFGR >> 2) & 3;     // what the hardware actually switched to
  if (sws == 0) uart_send("HSI (16 MHz inside the chip)\\r\\n");
  if (sws == 1) uart_send("HSE (8 MHz from the ST-LINK)\\r\\n");
  if (sws == 2) uart_send("PLL\\r\\n");
  while (1) { }
}
`,
        result: "PLL",
        note: "SW (bits 1:0) is what you asked for; SWS (bits 3:2) is what the hardware did. Always check SWS.",
        check: (t) => { t.run(200); return t.r.mcu.uartOut.includes("PLL"); },
      },
      {
        title: "Print the PLL numbers",
        code: `${HEAD}int main(void)
{
  system_init();
  int m = RCC->PLLCFGR & 0x3F;
  int n = (RCC->PLLCFGR >> 6) & 0x1FF;
  int p = (((RCC->PLLCFGR >> 16) & 3) + 1) * 2;
  uart_send("M="); uart_send_int(m);
  uart_send(" N="); uart_send_int(n);
  uart_send(" P="); uart_send_int(p);
  uart_send("\\r\\n");
  while (1) { }
}
`,
        result: "M=4 N=216 P=2: 8 MHz / 4 × 216 / 2 = 216 MHz.",
        note: "The input is divided by M to 1–2 MHz, multiplied by N to 100–432 MHz, then divided by P for the CPU.",
        check: (t) => { t.run(200); return /M=\d+ N=\d+ P=\d+/.test(t.r.mcu.uartOut); },
      },
    ],
    quickRef: [
      ["Register / field", "Meaning"],
      ["RCC->CR: HSEON, HSERDY", "start the external clock, wait until stable"],
      ["RCC->PLLCFGR: M, N, P, PLLSRC", "SYSCLK = in / M × N / P"],
      ["RCC->CR: PLLON, PLLRDY", "start the PLL, wait for lock"],
      ["FLASH->ACR LATENCY = 7", "wait states for 216 MHz at 3.3 V (set before switching!)"],
      ["RCC->CFGR: PPRE1 = /4, PPRE2 = /2", "APB1 ≤ 54 MHz, APB2 ≤ 108 MHz"],
      ["RCC->CFGR: SW = 10, check SWS", "switch to the PLL and confirm"],
    ],
    troubleshoot: [
      { error: "The board crashes right after switching to the PLL", why: "Flash wait states weren't raised first, so the CPU reads garbage.", fix: "Set FLASH->ACR LATENCY before SW, and lower it after switching down." },
      { error: "The UART shows garbage after the clock change", why: "BRR was calculated for 16 MHz but APB1 is now 54 MHz.", fix: "Recalculate BRR from the new APB1 clock." },
      { error: "Stuck waiting for HSERDY", why: "No external clock: on the Nucleo the 8 MHz comes from the ST-LINK and needs HSEBYP.", fix: "Set HSEBYP with HSEON, or use HSI as the PLL source." },
    ],
  },

  "dma-report": {
    examples: [
      {
        title: "The CPU is free during a DMA transfer",
        code: `${HEAD}const char msg[] = "This whole line is sent by the DMA, byte by byte, while the CPU counts.\\r\\n";

int main(void)
{
  system_init();
  uart_send_dma(msg, strlen(msg));
  int loops = 0;
  while (uart_dma_busy()) loops++;          // count while the DMA works
  uart_send("CPU loops during the transfer: ");
  uart_send_int(loops);
  uart_send("\\r\\n");
  while (1) { }
}
`,
        result: "The line, then a large number of loops: the CPU kept running the whole time.",
        note: "With uart_send the CPU waits for every byte. With DMA it starts the transfer and gets on with other work.",
        check: (t) => { t.run(300); const m = /during the transfer: (\d+)/.exec(t.r.mcu.uartOut); return !!m && Number(m[1]) > 10; },
      },
      {
        title: "Wait before reusing the buffer",
        code: `${HEAD}char buf[32];

int main(void)
{
  system_init();
  for (int i = 0; i < 3; i++) {
    while (uart_dma_busy()) { }             // the last transfer must finish first
    buf[0] = 'A' + i; buf[1] = '\\r'; buf[2] = '\\n';
    uart_send_dma(buf, 3);
  }
  while (1) { }
}
`,
        result: "A, B and C on three lines. Remove the wait and you get C three times, or a mix.",
        note: "The DMA reads buf while it sends. Changing buf before it's done changes what goes out.",
        check: (t) => { t.run(300); return /A\r\nB\r\nC\r\n/.test(t.r.mcu.uartOut); },
      },
    ],
    quickRef: [
      ["Code / register", "Meaning"],
      ["uart_send_dma(buf, n)", "start sending n bytes and return at once"],
      ["uart_dma_busy()", "1 until the DMA has finished"],
      ["on_uart_dma_done()", "runs in the DMA interrupt when it's done"],
      ["DMA1 Stream 3, channel 4", "USART3_TX on the F767"],
      ["USART3->CR3 |= (1 << 7)", "DMAT: let the USART ask the DMA for bytes"],
      ["DMA_SxCR: MINC, DIR = 01, TCIE, EN", "memory increments, memory to peripheral, interrupt, start"],
    ],
    troubleshoot: [
      { error: "The message is garbled or repeated", why: "The buffer was changed (or was a local variable that went away) before the DMA finished.", fix: "Use a global buffer and wait for uart_dma_busy() == 0 before touching it." },
      { error: "Nothing is sent", why: "DMAT isn't set in USART3->CR3, or the wrong stream/channel.", fix: "Stream 3, channel 4 for USART3_TX; set DMAT." },
      { error: "The second transfer never starts", why: "The stream's transfer-complete flag wasn't cleared.", fix: "Clear the flags in LIFCR/HIFCR before enabling the stream again." },
    ],
  },

  "frequency-meter": {
    examples: [
      {
        title: "Print the period in microseconds",
        code: `${HEAD}volatile uint32_t last = 0;
volatile uint32_t period = 0;

void on_capture(uint32_t t)      // every rising edge, t in µs
{
  period = t - last;
  last = t;
}

int main(void)
{
  system_init();
  while (1) {
    HAL_Delay(1000);
    uart_send("period=");
    uart_send_int(period);
    uart_send(" us\\r\\n");
  }
}
`,
        result: "With a 1 kHz signal: period=1000 us.",
        note: "The timer counts in 1 µs steps, so the difference between two captures is the period in µs. Frequency = 1 000 000 / period.",
        check: (t) => { t.r.mcu.signalHz = 1000; t.run(1200); return t.r.mcu.uartOut.includes("period=1000 us"); },
      },
      {
        title: "Count edges for one second instead",
        code: `${HEAD}volatile int edges = 0;
void on_capture(uint32_t t) { edges++; }

int main(void)
{
  system_init();
  while (1) {
    edges = 0;
    HAL_Delay(1000);
    uart_send("f=");
    uart_send_int(edges);
    uart_send(" Hz\\r\\n");
  }
}
`,
        result: "With 250 Hz: f=250 Hz (sometimes 249 or 251).",
        note: "Counting is better for fast signals, measuring the period is better for slow ones, because each is only accurate to one count.",
        check: (t) => { t.r.mcu.signalHz = 250; t.run(2100); const m = [...t.r.mcu.uartOut.matchAll(/f=(\d+) Hz/g)]; const v = m.length ? Number(m[m.length - 1][1]) : 0; return v >= 245 && v <= 255; },
      },
    ],
    quickRef: [
      ["Code / register", "Meaning"],
      ["TIM2 PSC = 16 - 1", "1 count = 1 µs"],
      ["TIM2->CCMR1 CC1S = 01", "channel 1 captures from its pin (PA0)"],
      ["TIM2->CCER CC1E", "capture enabled, rising edge"],
      ["TIM2->CCR1", "the count at the edge (reading it clears CC1IF)"],
      ["period = now - last (unsigned)", "still right when the counter wraps"],
      ["f = 1000000 / period", "Hz from µs"],
    ],
    troubleshoot: [
      { error: "The frequency is twice what it should be", why: "Capturing both edges (CC1P and CC1NP set).", fix: "Rising edge only." },
      { error: "Huge random numbers now and then", why: "period computed with signed ints when the counter wrapped.", fix: "Use uint32_t for times and the difference." },
      { error: "It never says \"no signal\" when the signal stops", why: "The last period stays in the variable forever.", fix: "Remember when the last edge came and treat old data as no signal." },
    ],
  },

  "data-logger": {
    examples: [
      {
        title: "Alarm above 28 °C",
        code: `${HEAD}int main(void)
{
  system_init();
  uint8_t buf[2];
  while (1) {
    if (i2c_read(0x48, 0x00, buf, 2) == 0) {
      uart_send("T=");
      uart_send_int(buf[0]);
      uart_send(buf[0] >= 28 ? " ALARM\\r\\n" : " ok\\r\\n");
    }
    HAL_Delay(500);
  }
}
`,
        result: "T=24 ok while it's cool; warm the sensor above 28 °C and the line says ALARM.",
        note: "buf[0] is the whole degrees from the LM75. The ? : picks one of two texts in one line.",
        check: (t) => { t.run(300); const ok = t.r.mcu.uartOut.includes("T=24 ok"); t.r.mcu.temperature = 30; t.run(600); return ok && t.r.mcu.uartOut.includes("T=30 ALARM"); },
      },
      {
        title: "Lowest and highest so far",
        code: `${HEAD}int main(void)
{
  system_init();
  uint8_t buf[2];
  int lo = 1000, hi = -1000;
  while (1) {
    if (i2c_read(0x48, 0x00, buf, 2) == 0) {
      int t = buf[0];
      if (t < lo) lo = t;
      if (t > hi) hi = t;
      uart_send("min="); uart_send_int(lo);
      uart_send(" max="); uart_send_int(hi);
      uart_send("\\r\\n");
    }
    HAL_Delay(500);
  }
}
`,
        result: "min and max follow the sensor: min=24 max=24, then min=24 max=31 after it warms up.",
        note: "Start lo very high and hi very low, so the first reading replaces both.",
        check: (t) => { t.run(300); t.r.mcu.temperature = 31; t.run(600); return t.r.mcu.uartOut.includes("min=24 max=31"); },
      },
      {
        title: "Handle a missing sensor",
        code: `${HEAD}int main(void)
{
  system_init();
  uint8_t buf[2];
  while (1) {
    if (i2c_read(0x49, 0x00, buf, 2) != 0) uart_send("sensor not answering\\r\\n");   // wrong address on purpose
    HAL_Delay(500);
  }
}
`,
        result: "sensor not answering, every half second, and the program keeps running.",
        note: "i2c_read returns -1 on a NACK instead of waiting forever. Always check the result of anything that talks to hardware.",
        check: (t) => { t.run(300); return t.r.mcu.uartOut.includes("sensor not answering") && t.r.error === null; },
      },
    ],
    quickRef: [
      ["Code", "Meaning"],
      ["i2c_read(0x48, 0x00, buf, 2)", "read the LM75's temperature register"],
      ["buf[0], buf[1] & 0x80", "whole degrees, and the 0.5 °C bit"],
      ["returns 0 / -1", "success / nobody answered"],
      ["on_tick()", "heartbeat LED and \"a reading is due\" flag"],
      ["on_button()", "B1 pauses and resumes"],
    ],
    troubleshoot: [
      { error: "sensor not answering", why: "Wrong address, no pull-ups, or SDA and SCL swapped.", fix: "0x48 for the LM75 with A0–A2 to GND; check wiring and pull-ups." },
      { error: "The heartbeat LED stops while logging", why: "The I2C read or the printing is in on_tick, blocking the timer interrupt.", fix: "Set a flag in on_tick and do the slow work in main." },
      { error: "B1 sometimes toggles twice", why: "Contact bounce triggers the interrupt more than once.", fix: "Ignore presses less than 50 ms after the last one (HAL_GetTick)." },
    ],
  },
};
