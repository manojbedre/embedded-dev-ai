import type { Runner } from "@/sim/runtime";
import { EMPTY_CONFIG, type ProjectConfig } from "./config";

export interface ProjectCheck {
  id: string;
  label: string;
  test: (r: Runner, app: string, passed: Set<string>, config: ProjectConfig) => boolean;
}

export interface Project {
  slug: string;
  title: string;
  track: string;
  minutes: number;
  summary: string;
  goal: string;
  realWorld: string;
  /** What the learner should set in the configurator. */
  configure: string[];
  /** What the app code should do. */
  build: string[];
  startConfig: ProjectConfig;
  solutionConfig: ProjectConfig;
  starter: string;
  solution: string;
  checks: ProjectCheck[];
  /** Interaction a test (or the learner) performs, described for the checks panel. */
  tryIt: string;
  onBoard: string;
}

const cfg = (over: Partial<ProjectConfig>): ProjectConfig => ({
  ...structuredClone(EMPTY_CONFIG),
  ...structuredClone(over),
});

const linesOf = (out: string, re: RegExp) => out.split(/\r?\n/).filter((l) => re.test(l));

export const PROJECTS: Project[] = [
  {
    slug: "uart-command-line",
    title: "A command line over UART",
    track: "UART + interrupts",
    minutes: 45,
    summary: "Receive bytes in an interrupt, queue them in a ring buffer, and parse whole commands in main().",
    goal: "Type commands in the serial terminal to control the LEDs: on 2, off 2, toggle 1 and status.",
    realWorld: "Almost every product has a debug or factory console like this. The pattern of a short interrupt that only queues bytes, with the parsing done in main(), is the same one used for GPS modules, modems and Bluetooth chips.",
    configure: [
      "LEDs: tick LD1, LD2 and LD3.",
      "USART3: enable it at 115200 baud and tick 'Receive interrupt'.",
    ],
    build: [
      "In on_uart_byte(), only store the byte in a ring buffer: buf[head] = b; head = (head + 1) % SIZE. No parsing and no printing in the interrupt.",
      "In main(), take bytes out while tail != head and collect them into a line until you get '\\r' or '\\n'.",
      "When a line is complete, compare it with strcmp() or strncmp() and act: on N, off N, toggle N, status.",
      "Answer every command, for example \"OK\" or \"LD1=1 LD2=0 LD3=0\", so the user sees it worked.",
    ],
    startConfig: cfg({}),
    solutionConfig: cfg({ leds: { LD1: true, LD2: true, LD3: true }, uart: { enabled: true, baud: 115200, rxInterrupt: true } }),
    starter: `// app.c: your logic. init.c (generated) sets up the hardware.

#define RX_SIZE 64

// Step 1: the ring buffer, filled by the interrupt
volatile uint8_t rx_buf[RX_SIZE];
volatile int rx_head = 0;
int rx_tail = 0;

void on_uart_byte(uint8_t b)
{
  // store b and move head on (no parsing here)
}

int main(void)
{
  system_init();
  uart_send("Ready. Commands: on N, off N, toggle N, status\\r\\n");

  char line[32];
  int len = 0;

  while (1) {
    // Step 2: take bytes out of the buffer and build a line

    // Step 3: when the line ends, run the command
  }
}
`,
    solution: `// app.c: your logic. init.c (generated) sets up the hardware.

#define RX_SIZE 64

volatile uint8_t rx_buf[RX_SIZE];
volatile int rx_head = 0;
int rx_tail = 0;

// Runs in the USART3 interrupt for each byte: store it and get out.
void on_uart_byte(uint8_t b)
{
  int next = (rx_head + 1) % RX_SIZE;
  if (next != rx_tail) {          // drop the byte if the buffer is full
    rx_buf[rx_head] = b;
    rx_head = next;
  }
}

int led_state(int n)
{
  int pin = n == 1 ? 0 : n == 2 ? 7 : 14;
  return (GPIOB->ODR >> pin) & 1;
}

void run_command(char *cmd)
{
  int n = cmd[strlen(cmd) - 1] - '0';           // last character is the LED number
  if (strncmp(cmd, "on ", 3) == 0 && n >= 1 && n <= 3) { led_set(n, 1); uart_send("OK\\r\\n"); }
  else if (strncmp(cmd, "off ", 4) == 0 && n >= 1 && n <= 3) { led_set(n, 0); uart_send("OK\\r\\n"); }
  else if (strncmp(cmd, "toggle ", 7) == 0 && n >= 1 && n <= 3) { led_toggle(n); uart_send("OK\\r\\n"); }
  else if (strcmp(cmd, "status") == 0) {
    uart_send("LD1="); uart_send_int(led_state(1));
    uart_send(" LD2="); uart_send_int(led_state(2));
    uart_send(" LD3="); uart_send_int(led_state(3));
    uart_send("\\r\\n");
  }
  else uart_send("Unknown command\\r\\n");
}

int main(void)
{
  system_init();
  uart_send("Ready. Commands: on N, off N, toggle N, status\\r\\n");

  char line[32];
  int len = 0;

  while (1) {
    while (rx_tail != rx_head) {
      char c = rx_buf[rx_tail];
      rx_tail = (rx_tail + 1) % RX_SIZE;
      if (c == '\\r' || c == '\\n') {
        if (len > 0) {
          line[len] = 0;
          run_command(line);
          len = 0;
        }
      } else if (len < 31) {
        line[len++] = c;
      }
    }
  }
}
`,
    checks: [
      { id: "rx", label: "USART3 receives with an interrupt", test: (r) => r.mcu.irqEnabled(39) && (r.mcu.snapshot()["USART3.CR1"] & (1 << 5)) !== 0 },
      { id: "on", label: "\"on 2\" turns LD2 on", test: (r) => /on 2\s/.test(r.mcu.uartIn) && r.mcu.ledOn("LD2") },
      { id: "off", label: "\"off 2\" turns it off again", test: (r, _a, p) => p.has("on") && /off 2\s/.test(r.mcu.uartIn) && !r.mcu.ledOn("LD2") },
      { id: "status", label: "\"status\" prints LD1=x LD2=x LD3=x", test: (r) => /LD1=\d LD2=\d LD3=\d/.test(r.mcu.uartOut) },
      { id: "short", label: "The interrupt only queues bytes (no uart_send in on_uart_byte)", test: (_r, app, p) => p.has("status") && !/on_uart_byte[^}]*uart_send/.test(app) },
    ],
    tryIt: "Run it, open the Serial terminal and type on 2, off 2 and status, pressing Enter after each.",
    onBoard: "Works on the real board too: the simulated USART3 terminal stays in the browser, and the LEDs switch on the board.",
  },
  {
    slug: "fan-controller",
    title: "A fan speed controller",
    track: "ADC + PWM + timer",
    minutes: 45,
    summary: "Sample a knob on a timer tick, drive a PWM output from it, raise a warning and report over UART.",
    goal: "Every 50 ms, read A0 and set LD1's PWM (the fan) to match. Above 90% light LD3 as a warning. Print the speed once a second.",
    realWorld: "This is the skeleton of most control firmware: a fixed-rate tick samples inputs, computes an output, drives an actuator and reports status. Fans, heaters, motor drivers and dimmers all look like this.",
    configure: [
      "PWM: on LD1 at 1000 Hz (that is TIM3 channel 3).",
      "ADC: enable it on A0.",
      "Tick: enable it every 50 ms.",
      "LEDs: tick LD3 only (LD1 now belongs to the PWM).",
      "USART3: enable it at 115200 baud (no receive interrupt needed).",
    ],
    build: [
      "In on_tick(), read the knob with adc_read(), convert it to a percentage (value * 100 / 4095) and call pwm_set().",
      "Light LD3 when the speed is above 90%, otherwise turn it off.",
      "Count ticks: every 20 ticks (1 s) set a flag. Print from main(), not from the interrupt, because sending text is slow.",
    ],
    startConfig: cfg({}),
    solutionConfig: cfg({
      leds: { LD1: false, LD2: false, LD3: true },
      uart: { enabled: true, baud: 115200, rxInterrupt: false },
      tick: { enabled: true, periodMs: 50 },
      pwm: { enabled: true, led: "LD1", freqHz: 1000 },
      adc: { enabled: true, pin: "A0" },
    }),
    starter: `// app.c: your logic. init.c (generated) sets up the hardware.

volatile int speed = 0;        // percent
volatile int report = 0;       // set once a second by on_tick()
int ticks = 0;

void on_tick(void)
{
  // read A0, set the PWM, warning LED, and count to one second
}

int main(void)
{
  system_init();
  while (1) {
    if (report) {
      report = 0;
      // print the speed
    }
  }
}
`,
    solution: `// app.c: your logic. init.c (generated) sets up the hardware.

volatile int speed = 0;        // percent
volatile int report = 0;       // set once a second by on_tick()
int ticks = 0;

// Every 50 ms from TIM2: sample, compute, drive. Short and predictable.
void on_tick(void)
{
  speed = adc_read() * 100 / 4095;
  pwm_set(speed);
  led_set(3, speed > 90);
  if (++ticks >= 20) {         // 20 x 50 ms = 1 s
    ticks = 0;
    report = 1;
  }
}

int main(void)
{
  system_init();
  uart_send("Fan controller\\r\\n");
  while (1) {
    if (report) {              // slow work happens here, not in the interrupt
      report = 0;
      uart_send("speed ");
      uart_send_int(speed);
      uart_send("%\\r\\n");
    }
  }
}
`,
    checks: [
      { id: "tick", label: "TIM2 ticks every 50 ms", test: (r) => Math.abs(r.mcu.timerPeriodMs("TIM2") - 50) < 0.5 && r.mcu.irqEnabled(28) },
      {
        id: "follow", label: "LD1's brightness follows the A0 knob",
        test: (r) => { const d = r.mcu.pwmDuty("B", 0); return d !== null && d > 0.02 && Math.abs(d - r.mcu.adcRaw(3) / 4095) < 0.03; },
      },
      { id: "warn", label: "LD3 warns above 90% (turn A0 to the top)", test: (r, _a, p) => p.has("follow") && r.mcu.adcRaw(3) > 0.93 * 4095 && r.mcu.ledOn("LD3") },
      { id: "calm", label: "LD3 goes off again below 90%", test: (r, _a, p) => p.has("warn") && r.mcu.adcRaw(3) < 0.87 * 4095 && !r.mcu.ledOn("LD3") },
      { id: "report", label: "The speed is printed about once a second", test: (r) => { const n = linesOf(r.mcu.uartOut, /speed \d+%/).length; return n >= 2 && n <= Math.floor(r.mcu.now / 1000) + 1; } },
    ],
    tryIt: "Run it and turn the A0 knob under the board all the way up, then back down. Watch LD1, LD3 and the Serial terminal.",
    onBoard: "Works on the real board with bridge firmware v2: wire a potentiometer to A0, and the real LD1 dims with it.",
  },
  {
    slug: "full-speed-clock",
    title: "Full speed: 216 MHz",
    track: "Clock tree + PLL",
    minutes: 40,
    summary: "Move the chip from its 16 MHz reset clock to 216 MHz with the PLL, and keep the UART and timers exactly on time.",
    goal: "Run the CPU at 216 MHz from the PLL, print the clock speeds you read back from the RCC registers, and keep a 500 ms heartbeat on LD1.",
    realWorld: "Every real product sets its clocks first thing in main(): motor controllers and audio need the speed, battery devices pick the slowest clock that does the job. Getting the order wrong is one of the classic ways to brick a board on the bench.",
    configure: [
      "System clock: 216 MHz. Then open init.c and read system_clock_config(): every step of the theory is there, in order.",
      "LEDs: tick LD1.",
      "USART3: enable it at 115200 baud. Look how BRR changed from 139 to 469.",
      "Tick: every 500 ms. Look how TIM2's prescaler changed.",
    ],
    build: [
      "on_tick() runs every 500 ms: toggle LD1.",
      "In main(), after system_init(), read the clock back from the registers: SWS = (RCC->CFGR >> 2) & 3 tells you the source.",
      "For the PLL, read M, N and P from RCC->PLLCFGR and work out SYSCLK = 8000000 / M * N / P (P = 2, 4, 6 or 8 from bits 17:16).",
      "Read PPRE1 from RCC->CFGR bits 12:10 to get APB1: 0xx = /1, 100 = /2, 101 = /4, 110 = /8.",
      "Print SYSCLK=216 MHz and APB1=54 MHz on separate lines. Open the Clocks tab to compare.",
    ],
    startConfig: cfg({}),
    solutionConfig: cfg({
      leds: { LD1: true, LD2: false, LD3: false },
      uart: { enabled: true, baud: 115200, rxInterrupt: false },
      tick: { enabled: true, periodMs: 500 },
      clock: { mhz: 216 },
    }),
    starter: `// app.c: your logic. init.c (generated) sets up the hardware, clocks first.

void on_tick(void)
{
  // heartbeat on LD1
}

int main(void)
{
  system_init();

  // 1. Which clock runs the CPU? SWS = RCC->CFGR bits 3:2 (0 HSI, 1 HSE, 2 PLL)
  // 2. If PLL: read M, N, P from RCC->PLLCFGR and compute SYSCLK
  // 3. Read PPRE1 (RCC->CFGR bits 12:10) and compute APB1
  // 4. Print "SYSCLK=... MHz" and "APB1=... MHz"

  while (1) { }
}
`,
    solution: `// app.c: your logic. init.c (generated) sets up the hardware, clocks first.

void on_tick(void)                     // every 500 ms
{
  led_toggle(1);
}

int main(void)
{
  system_init();

  int sws = (RCC->CFGR >> 2) & 3;      // which clock really runs the CPU
  int sysclk = 16000000;               // HSI
  if (sws == 1) sysclk = 8000000;      // HSE from the ST-LINK
  if (sws == 2) {                      // PLL
    int m = RCC->PLLCFGR & 0x3F;
    int n = (RCC->PLLCFGR >> 6) & 0x1FF;
    int p = (((RCC->PLLCFGR >> 16) & 3) + 1) * 2;
    int src = (RCC->PLLCFGR & (1 << 22)) ? 8000000 : 16000000;
    sysclk = src / m * n / p;
  }

  int ppre1 = (RCC->CFGR >> 10) & 7;   // 0xx = /1, 100 = /2, 101 = /4 ...
  int apb1 = sysclk;
  if (ppre1 >= 4) apb1 = sysclk >> (ppre1 - 3);

  uart_send("SYSCLK=");
  uart_send_int(sysclk / 1000000);
  uart_send(" MHz\\r\\n");
  uart_send("APB1=");
  uart_send_int(apb1 / 1000000);
  uart_send(" MHz\\r\\n");

  while (1) { }
}
`,
    checks: [
      { id: "pll", label: "The CPU runs from the PLL at 216 MHz", test: (r) => { const c = r.mcu.clockInfo(); return c.source === "PLL" && c.sysclk === 216e6; } },
      { id: "buses", label: "APB1 is at most 54 MHz and APB2 at most 108 MHz", test: (r) => { const c = r.mcu.clockInfo(); return c.sysclk === 216e6 && c.pclk1 <= 54e6 && c.pclk2 <= 108e6; } },
      { id: "sysclk", label: "Prints SYSCLK=216 MHz, read back from the registers", test: (r) => linesOf(r.mcu.uartOut, /^SYSCLK=216 MHz$/).length > 0 },
      { id: "apb1", label: "Prints APB1=54 MHz", test: (r) => linesOf(r.mcu.uartOut, /^APB1=54 MHz$/).length > 0 },
      { id: "heartbeat", label: "LD1 still blinks every 500 ms at the new speed", test: (r) => { const t = r.mcu.traces.PB0.filter((p) => p.t > 0); return t.length >= 3 && Math.abs(t[t.length - 1].t - t[t.length - 2].t - 500) < 2; } },
    ],
    tryIt: "Run it, open the Clocks tab and the terminal. Then try 96 MHz in the configurator and run again: the numbers change and LD1 keeps its beat.",
    onBoard: "On the real board the bridge firmware (version 4 or later) switches the chip's clock for real and keeps its USB link at 115200 baud.",
  },
  {
    slug: "dma-report",
    title: "Send without waiting: UART with DMA",
    track: "DMA + UART + timer",
    minutes: 45,
    summary: "Hand a whole message to the DMA and let main() carry on, instead of waiting for every byte.",
    goal: "Every second, send a status line such as #3 up=3s loops=412 with DMA. LD1 blinks every 250 ms, LD2 toggles each time a transfer completes, and main() keeps counting loops while the bytes go out.",
    realWorld: "At 115200 baud one byte takes 87 µs: a 40-byte log line keeps a waiting CPU busy for 3.5 ms. Loggers, GPS parsers, audio and displays all use DMA so the CPU can do real work while data moves on its own.",
    configure: [
      "LEDs: tick LD1 and LD2.",
      "USART3: enable it at 115200 baud and tick 'Send with DMA'. Read init.c: the stream is set up once, and uart_send_dma() only gives it an address and a length.",
      "Tick: every 250 ms.",
    ],
    build: [
      "on_tick() runs every 250 ms: toggle LD1 and, every 4th tick, set due = 1.",
      "Keep the report in a global char array, report[64]. The DMA reads it after uart_send_dma() returns, so it must not be a local that disappears.",
      "In main(), count loops (loops++) all the time. When due is set and uart_dma_busy() is 0, write the line into report and call uart_send_dma(report, length).",
      "on_uart_dma_done() runs in the DMA interrupt: count the transfers and toggle LD2.",
      "Never call uart_send() here: the point is that no byte goes through the CPU.",
    ],
    startConfig: cfg({}),
    solutionConfig: cfg({
      leds: { LD1: true, LD2: true, LD3: false },
      uart: { enabled: true, baud: 115200, rxInterrupt: false, dmaTx: true },
      tick: { enabled: true, periodMs: 250 },
    }),
    starter: `// app.c: your logic. init.c (generated) sets up the hardware.

char report[64];               // global: the DMA reads it after uart_send_dma() returns
volatile int due = 0;
volatile int seconds = 0;
volatile int sent = 0;
int quarter = 0;

void on_tick(void)             // every 250 ms
{
  // toggle LD1; every 4th tick: seconds++ and due = 1
}

void on_uart_dma_done(void)    // DMA interrupt: the transfer is complete
{
  // count it and toggle LD2
}

int main(void)
{
  system_init();
  int loops = 0;

  while (1) {
    loops++;
    // when due and the DMA is free: build "#<n> up=<s>s loops=<loops>\\r\\n" in report
    // and start it with uart_send_dma(report, length)
  }
}
`,
    solution: `// app.c: your logic. init.c (generated) sets up the hardware.

char report[64];               // global: the DMA reads it after uart_send_dma() returns
volatile int due = 0;
volatile int seconds = 0;
volatile int sent = 0;
int quarter = 0;

void on_tick(void)             // every 250 ms
{
  led_toggle(1);
  if (++quarter >= 4) {
    quarter = 0;
    seconds++;
    due = 1;
  }
}

void on_uart_dma_done(void)    // DMA interrupt: the transfer is complete
{
  sent++;
  led_toggle(2);
}

// Append text or a number to report[] at position pos; returns the new length.
int put_text(int pos, const char *s)
{
  for (int i = 0; s[i] != 0; i++) report[pos++] = s[i];
  return pos;
}

int put_num(int pos, int n)
{
  char d[12];
  int len = 0;
  do { d[len++] = '0' + n % 10; n = n / 10; } while (n > 0);
  while (len > 0) report[pos++] = d[--len];
  return pos;
}

int main(void)
{
  system_init();
  int loops = 0;

  while (1) {
    loops++;
    if (due && !uart_dma_busy()) {
      due = 0;
      int n = put_text(0, "#");
      n = put_num(n, sent + 1);
      n = put_text(n, " up=");
      n = put_num(n, seconds);
      n = put_text(n, "s loops=");
      n = put_num(n, loops);
      n = put_text(n, "\\r\\n");
      uart_send_dma(report, n);    // returns at once: the DMA does the rest
    }
  }
}
`,
    checks: [
      { id: "dma", label: "The report goes out through DMA1 stream 3, not byte by byte from the CPU", test: (r) => r.mcu.uartOut.length > 10 && !r.mcu.writes.some((w) => w.key === "USART3.TDR") && r.mcu.writes.some((w) => w.key === "DMA1_Stream3.NDTR") },
      { id: "lines", label: "A line like #2 up=2s loops=... every second", test: (r) => linesOf(r.mcu.uartOut, /^#\d+ up=\d+s loops=\d+$/).length >= 2 },
      { id: "done", label: "LD2 toggles when each transfer completes (DMA interrupt)", test: (r) => r.mcu.traces.PB7.filter((p) => p.t > 0).length >= 2 },
      {
        id: "free", label: "main() keeps running while bytes go out (loops keeps growing)",
        test: (r) => { const n = linesOf(r.mcu.uartOut, /loops=\d+$/).map((l) => Number(l.split("loops=")[1])); return n.length >= 2 && n[n.length - 1] > n[n.length - 2]; },
      },
      { id: "heartbeat", label: "LD1 blinks every 250 ms", test: (r) => { const t = r.mcu.traces.PB0.filter((p) => p.t > 0); return t.length >= 3 && Math.abs(t[t.length - 1].t - t[t.length - 2].t - 250) < 2; } },
    ],
    tryIt: "Run it and watch the terminal and LD2. Open the Registers tab on DMA1_Stream3 and watch NDTR count down as each line goes out.",
    onBoard: "Flash it to run the DMA on the real chip. In the Real board (bridge) mode the DMA runs in the simulator, because the program's memory lives in the browser.",
  },
  {
    slug: "frequency-meter",
    title: "A frequency meter with input capture",
    track: "Timer input capture",
    minutes: 40,
    summary: "Let a timer stamp the exact moment of every edge on a pin, and turn the time between edges into a frequency.",
    goal: "Measure the square wave on PA0 and print it once a second as f=1000 Hz. LD1 is on while a signal is present; with no edges for a second, print no signal and turn LD1 off.",
    realWorld: "Input capture measures fan tachometers, wheel speed sensors, ultrasonic distance echoes, IR remote codes and RPM in engines. The hardware takes the timestamp, so the answer doesn't depend on how fast your code reacts.",
    configure: [
      "Input capture: enable it. Read init.c: PA0 goes to TIM2 channel 1, the counter ticks every 1 µs, and each rising edge copies the count into CCR1.",
      "LEDs: tick LD1.",
      "USART3: enable it at 115200 baud.",
      "Leave the tick timer off: capture already uses TIM2.",
    ],
    build: [
      "on_capture(t) gets the count at each rising edge. Store period = t - last and last = t. Use uint32_t: then the subtraction is right even when the counter wraps.",
      "Also remember when the last edge came: last_ms = HAL_GetTick().",
      "In main(), once a second (HAL_GetTick() - printed >= 1000): if an edge came in the last second, print f = 1000000 / period Hz and turn LD1 on; otherwise print no signal and turn LD1 off.",
      "Move the signal generator slider under the board and watch your meter follow.",
    ],
    startConfig: cfg({}),
    solutionConfig: cfg({
      leds: { LD1: true, LD2: false, LD3: false },
      uart: { enabled: true, baud: 115200, rxInterrupt: false },
      capture: { enabled: true },
    }),
    starter: `// app.c: your logic. init.c (generated) sets up the hardware.

volatile uint32_t last = 0;      // count at the previous edge
volatile uint32_t period = 0;    // µs between the last two edges
volatile uint32_t last_ms = 0;   // when the last edge came

void on_capture(uint32_t t)      // every rising edge on PA0, t in µs
{
  // period = t - last; last = t; remember the time
}

int main(void)
{
  system_init();
  uint32_t printed = 0;

  while (1) {
    // once a second: print f=<Hz> Hz, or no signal
  }
}
`,
    solution: `// app.c: your logic. init.c (generated) sets up the hardware.

volatile uint32_t last = 0;      // count at the previous edge
volatile uint32_t period = 0;    // µs between the last two edges
volatile uint32_t last_ms = 0;   // when the last edge came
volatile int edges = 0;

void on_capture(uint32_t t)      // every rising edge on PA0, t in µs
{
  period = t - last;             // unsigned: still right when the counter wraps
  last = t;
  last_ms = HAL_GetTick();
  edges++;
}

int main(void)
{
  system_init();
  uint32_t printed = 0;

  while (1) {
    if (HAL_GetTick() - printed >= 1000) {
      printed = HAL_GetTick();
      if (edges >= 2 && printed - last_ms < 1000 && period > 0) {
        uart_send("f=");
        uart_send_int(1000000 / period);
        uart_send(" Hz\\r\\n");
        led_set(1, 1);
      } else {
        uart_send("no signal\\r\\n");
        led_set(1, 0);
      }
    }
  }
}
`,
    checks: [
      { id: "measure", label: "Prints the PA0 frequency as f=... Hz (within 1 %)", test: (r) => r.mcu.signalHz > 0 && linesOf(r.mcu.uartOut, /^f=\d+ Hz$/).some((l) => Math.abs(parseInt(l.slice(2)) - r.mcu.signalHz) <= r.mcu.signalHz * 0.01) },
      { id: "follow", label: "Follows a new frequency when the generator changes", test: (r, _a, p) => p.has("measure") && new Set(linesOf(r.mcu.uartOut, /^f=\d+ Hz$/).map((l) => Math.round(parseInt(l.slice(2)) / 10))).size >= 2 && linesOf(r.mcu.uartOut, /^f=\d+ Hz$/).slice(-1).some((l) => Math.abs(parseInt(l.slice(2)) - r.mcu.signalHz) <= r.mcu.signalHz * 0.01) },
      { id: "nosignal", label: "Says no signal and turns LD1 off when the signal stops", test: (r, _a, p) => p.has("measure") && r.mcu.signalHz === 0 && /no signal\r?\n$/.test(r.mcu.uartOut) && !r.mcu.ledOn("LD1") },
      { id: "led", label: "LD1 is on while a signal is measured", test: (r) => r.mcu.signalHz > 0 && r.mcu.ledOn("LD1") },
    ],
    tryIt: "Set the signal generator under the board to 1000 Hz and run. Then try 50 Hz and 12000 Hz, and finally switch it off.",
    onBoard: "On a flashed board, feed PA0 with a real signal, such as a PWM output wired to it with a jumper. In the Real board (bridge) mode the capture runs in the simulator with the slider.",
  },
  {
    slug: "data-logger",
    title: "A temperature data logger",
    track: "I2C + UART + interrupts",
    minutes: 50,
    summary: "Log a sensor once a second with a heartbeat LED, and pause or resume logging with the button.",
    goal: "Every second, read the I2C temperature sensor and print it as T=24.5 C. B1 pauses and resumes logging, LD2 shows that logging is on, and LD1 blinks as a heartbeat.",
    realWorld: "Data loggers, environmental monitors and test rigs all combine a periodic sensor read, a status LED, a user control and an output channel, without the parts getting in each other's way.",
    configure: [
      "LEDs: tick LD1 and LD2.",
      "Button: interrupt.",
      "USART3: enable it at 115200 baud.",
      "I2C1: enable it (the sensor is at 0x48).",
      "Tick: every 500 ms.",
    ],
    build: [
      "on_tick() runs every 500 ms: toggle LD1 (heartbeat) and, every second tick, set a flag that it is time to log.",
      "on_button() flips a 'logging' variable and shows it on LD2. Keep it short.",
      "In main(), when the flag is set and logging is on, read 2 bytes from register 0 of the sensor with i2c_read(0x48, 0, buf, 2) and print T=<whole>.<0 or 5> C. Bit 7 of the second byte is the half degree.",
    ],
    startConfig: cfg({}),
    solutionConfig: cfg({
      leds: { LD1: true, LD2: true, LD3: false },
      button: "interrupt",
      uart: { enabled: true, baud: 115200, rxInterrupt: false },
      tick: { enabled: true, periodMs: 500 },
      i2c: { enabled: true },
    }),
    starter: `// app.c: your logic. init.c (generated) sets up the hardware.

volatile int logging = 1;
volatile int due = 0;
int half_seconds = 0;

void on_tick(void)
{
  // heartbeat on LD1, and every second set due = 1
}

void on_button(void)
{
  // flip logging and show it on LD2
}

int main(void)
{
  system_init();
  led_set(2, logging);
  uint8_t buf[2];

  while (1) {
    if (due) {
      due = 0;
      // read the sensor and print T=xx.x C when logging
    }
  }
}
`,
    solution: `// app.c: your logic. init.c (generated) sets up the hardware.

#define SENSOR 0x48

volatile int logging = 1;
volatile int due = 0;
int half_seconds = 0;

void on_tick(void)                 // every 500 ms
{
  led_toggle(1);                   // heartbeat: the firmware is alive
  if (++half_seconds >= 2) {
    half_seconds = 0;
    due = 1;
  }
}

void on_button(void)               // B1 pressed
{
  logging = !logging;
  led_set(2, logging);
}

int main(void)
{
  system_init();
  led_set(2, logging);
  uart_send("Logger ready. B1 pauses and resumes.\\r\\n");
  uint8_t buf[2];

  while (1) {
    if (due) {
      due = 0;
      if (logging) {
        if (i2c_read(SENSOR, 0x00, buf, 2) == 0) {
          uart_send("T=");
          uart_send_int(buf[0]);
          uart_send((buf[1] & 0x80) ? ".5 C\\r\\n" : ".0 C\\r\\n");
        } else {
          uart_send("sensor not answering\\r\\n");
        }
      }
    }
  }
}
`,
    checks: [
      { id: "heartbeat", label: "LD1 blinks every 500 ms", test: (r) => { const t = r.mcu.traces.PB0.filter((p) => p.t > 0); return t.length >= 3 && Math.abs(t[t.length - 1].t - t[t.length - 2].t - 500) < 2; } },
      {
        id: "log", label: "The temperature is printed as T=xx.x C",
        test: (r) => linesOf(r.mcu.uartOut, /^T=-?\d+\.[05] C$/).some((l) => Math.abs(parseFloat(l.slice(2)) - r.mcu.temperature) <= 0.5),
      },
      { id: "button", label: "B1 pauses logging and LD2 goes off", test: (r, _a, p) => p.has("log") && r.isrCount > 0 && r.mcu.buttonPressed === false && !r.mcu.ledOn("LD2") },
      { id: "resume", label: "B1 again resumes logging and LD2 comes back on", test: (r, _a, p) => p.has("button") && r.mcu.ledOn("LD2") },
    ],
    tryIt: "Run it and watch the terminal. Move the temperature knob, then press B1 to pause and press again to resume.",
    onBoard: "On the real board the LEDs and B1 are real, while the I2C sensor is simulated.",
  },
];

export const projectBySlug = (slug: string) => PROJECTS.find((p) => p.slug === slug);
