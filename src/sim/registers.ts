// Register map for the parts of the STM32F767ZI that the simulator models.
// Names, offsets and reset values follow RM0410 (STM32F76xxx reference manual).

export type Access = "rw" | "r" | "w" | "rc_w1";

export interface FieldDef {
  name: string;
  hi: number;
  lo: number;
  desc: string;
}

export interface RegisterDef {
  name: string;
  offset: number;
  reset: number;
  access: Access;
  desc: string;
  fields: FieldDef[];
  /** For array registers such as AFR[2] or EXTICR[4]. */
  count?: number;
}

export interface PeripheralDef {
  name: string;
  base: number;
  kind: "RCC" | "GPIO" | "SYSCFG" | "EXTI" | "NVIC" | "USART" | "TIM" | "ADC" | "I2C" | "SPI" | "PWR" | "FLASH" | "DMA" | "DMASTREAM" | "SCB";
  /** Which RCC enable register and bit gate this peripheral's clock. */
  clock?: { reg: "AHB1ENR" | "APB1ENR" | "APB2ENR"; bit: number };
  registers: RegisterDef[];
}

const bitFields = (prefix: string, n: number, width: number, desc: (i: number) => string): FieldDef[] =>
  Array.from({ length: n }, (_, i) => ({
    name: `${prefix}${i}`,
    lo: i * width,
    hi: i * width + width - 1,
    desc: desc(i),
  }));

function gpioRegisters(port: string): RegisterDef[] {
  const resetModer: Record<string, number> = { A: 0xa8000000, B: 0x00000280 };
  const resetSpeed: Record<string, number> = { A: 0x0c000000, B: 0x000000c0 };
  const resetPupd: Record<string, number> = { A: 0x64000000, B: 0x00000100 };
  return [
    {
      name: "MODER", offset: 0x00, reset: resetModer[port] ?? 0, access: "rw",
      desc: "Mode of each pin: 00 input, 01 output, 10 alternate function, 11 analog",
      fields: bitFields("MODER", 16, 2, (i) => `P${port}${i} mode`),
    },
    {
      name: "OTYPER", offset: 0x04, reset: 0, access: "rw",
      desc: "Output type: 0 push-pull, 1 open-drain",
      fields: bitFields("OT", 16, 1, (i) => `P${port}${i} output type`),
    },
    {
      name: "OSPEEDR", offset: 0x08, reset: resetSpeed[port] ?? 0, access: "rw",
      desc: "Output speed: 00 low, 01 medium, 10 high, 11 very high",
      fields: bitFields("OSPEEDR", 16, 2, (i) => `P${port}${i} speed`),
    },
    {
      name: "PUPDR", offset: 0x0c, reset: resetPupd[port] ?? 0, access: "rw",
      desc: "Pull-up / pull-down: 00 none, 01 pull-up, 10 pull-down",
      fields: bitFields("PUPDR", 16, 2, (i) => `P${port}${i} pull`),
    },
    {
      name: "IDR", offset: 0x10, reset: 0, access: "r",
      desc: "Input data: the level currently seen on each pin",
      fields: bitFields("IDR", 16, 1, (i) => `P${port}${i} input level`),
    },
    {
      name: "ODR", offset: 0x14, reset: 0, access: "rw",
      desc: "Output data: the level driven on each output pin",
      fields: bitFields("ODR", 16, 1, (i) => `P${port}${i} output level`),
    },
    {
      name: "BSRR", offset: 0x18, reset: 0, access: "w",
      desc: "Bit set/reset: write 1 to bit n to set pin n, to bit n+16 to reset it",
      fields: [
        ...bitFields("BS", 16, 1, (i) => `Set P${port}${i}`),
        ...bitFields("BR", 16, 1, (i) => `Reset P${port}${i}`).map((f, i) => ({ ...f, lo: i + 16, hi: i + 16 })),
      ],
    },
    {
      name: "AFR", offset: 0x20, reset: 0, access: "rw", count: 2,
      desc: "Alternate function select, 4 bits per pin. AFR[0] pins 0-7, AFR[1] pins 8-15",
      fields: bitFields("AFSEL", 8, 4, (i) => `Alternate function of pin ${i} (AFR[0]) or ${i + 8} (AFR[1])`),
    },
  ];
}

const ports = ["A", "B", "C", "D", "E", "F", "G"] as const;

/** General-purpose timer registers (TIM2 to TIM5 share this layout). TIM2 is 32-bit, TIM3 and TIM4 are 16-bit. */
function timRegisters(bits32: boolean): RegisterDef[] {
  const top = bits32 ? 0xffffffff : 0xffff;
  const ccmr = (a: number, b: number): FieldDef[] => [
    { name: `CC${a}S`, hi: 1, lo: 0, desc: `Channel ${a} direction: 00 output` },
    { name: `OC${a}PE`, hi: 3, lo: 3, desc: `Channel ${a} compare preload enable` },
    { name: `OC${a}M`, hi: 6, lo: 4, desc: `Channel ${a} output mode: 110 PWM mode 1, 111 PWM mode 2, 011 toggle` },
    { name: `CC${b}S`, hi: 9, lo: 8, desc: `Channel ${b} direction: 00 output` },
    { name: `OC${b}PE`, hi: 11, lo: 11, desc: `Channel ${b} compare preload enable` },
    { name: `OC${b}M`, hi: 14, lo: 12, desc: `Channel ${b} output mode: 110 PWM mode 1, 111 PWM mode 2, 011 toggle` },
  ];
  return [
    {
      name: "CR1", offset: 0x00, reset: 0, access: "rw", desc: "Control register 1",
      fields: [
        { name: "CEN", hi: 0, lo: 0, desc: "Counter enable: 1 starts counting" },
        { name: "UDIS", hi: 1, lo: 1, desc: "Update disable" },
        { name: "URS", hi: 2, lo: 2, desc: "Update request source" },
        { name: "OPM", hi: 3, lo: 3, desc: "One-pulse mode" },
        { name: "DIR", hi: 4, lo: 4, desc: "Direction: 0 up, 1 down" },
        { name: "ARPE", hi: 7, lo: 7, desc: "Auto-reload preload enable" },
      ],
    },
    {
      name: "DIER", offset: 0x0c, reset: 0, access: "rw", desc: "DMA and interrupt enable",
      fields: [
        { name: "UIE", hi: 0, lo: 0, desc: "Update interrupt enable: interrupt each time the counter wraps" },
        ...[1, 2, 3, 4].map((c) => ({ name: `CC${c}IE`, hi: c, lo: c, desc: `Channel ${c} compare interrupt enable` })),
      ],
    },
    {
      name: "SR", offset: 0x10, reset: 0, access: "rw", desc: "Status flags. Hardware sets them; clear one by writing 0 to its bit",
      fields: [
        { name: "UIF", hi: 0, lo: 0, desc: "Update interrupt flag: the counter wrapped" },
        ...[1, 2, 3, 4].map((c) => ({ name: `CC${c}IF`, hi: c, lo: c, desc: `Channel ${c} compare match flag` })),
      ],
    },
    { name: "EGR", offset: 0x14, reset: 0, access: "w", desc: "Event generation: write UG = 1 to reload PSC and ARR and restart the count", fields: [{ name: "UG", hi: 0, lo: 0, desc: "Update generation" }] },
    { name: "CCMR1", offset: 0x18, reset: 0, access: "rw", desc: "Capture/compare mode for channels 1 and 2", fields: ccmr(1, 2) },
    { name: "CCMR2", offset: 0x1c, reset: 0, access: "rw", desc: "Capture/compare mode for channels 3 and 4", fields: ccmr(3, 4) },
    {
      name: "CCER", offset: 0x20, reset: 0, access: "rw", desc: "Capture/compare enable: turns each channel's output on",
      fields: [1, 2, 3, 4].flatMap((c) => [
        { name: `CC${c}E`, hi: (c - 1) * 4, lo: (c - 1) * 4, desc: `Channel ${c} output enable` },
        { name: `CC${c}P`, hi: (c - 1) * 4 + 1, lo: (c - 1) * 4 + 1, desc: `Channel ${c} polarity: 0 active high` },
      ]),
    },
    { name: "CNT", offset: 0x24, reset: 0, access: "rw", desc: "The counter itself", fields: [{ name: "CNT", hi: bits32 ? 31 : 15, lo: 0, desc: "Counter value" }] },
    { name: "PSC", offset: 0x28, reset: 0, access: "rw", desc: "Prescaler: the counter ticks at timer clock / (PSC + 1). The timer clock is 16 MHz after reset (APB1 timer clock: x2 when APB1 is divided)", fields: [{ name: "PSC", hi: 15, lo: 0, desc: "Prescaler value" }] },
    { name: "ARR", offset: 0x2c, reset: top, access: "rw", desc: "Auto-reload: the counter counts 0..ARR, then wraps and raises an update", fields: [{ name: "ARR", hi: bits32 ? 31 : 15, lo: 0, desc: "Auto-reload value" }] },
    ...[1, 2, 3, 4].map((c): RegisterDef => ({
      name: `CCR${c}`, offset: 0x34 + (c - 1) * 4, reset: 0, access: "rw",
      desc: `Channel ${c} compare value. In PWM mode 1 the output is high while CNT < CCR${c}`,
      fields: [{ name: `CCR${c}`, hi: bits32 ? 31 : 15, lo: 0, desc: "Compare value" }],
    })),
  ];
}

export const PERIPHERALS: PeripheralDef[] = [
  {
    name: "RCC", base: 0x40023800, kind: "RCC",
    registers: [
      {
        name: "CR", offset: 0x00, reset: 0x00000083, access: "rw",
        desc: "Clock control: switch the oscillators and the main PLL on, and see when each one is ready",
        fields: [
          { name: "HSION", hi: 0, lo: 0, desc: "Internal 16 MHz RC oscillator on (on after reset)" },
          { name: "HSIRDY", hi: 1, lo: 1, desc: "HSI ready (read-only)" },
          { name: "HSEON", hi: 16, lo: 16, desc: "External clock (HSE) on" },
          { name: "HSERDY", hi: 17, lo: 17, desc: "HSE ready (read-only)" },
          { name: "HSEBYP", hi: 18, lo: 18, desc: "HSE bypass: take a ready-made clock signal instead of driving a crystal. Needed on the Nucleo, where the ST-LINK supplies 8 MHz" },
          { name: "PLLON", hi: 24, lo: 24, desc: "Main PLL on" },
          { name: "PLLRDY", hi: 25, lo: 25, desc: "Main PLL locked (read-only)" },
        ],
      },
      {
        name: "PLLCFGR", offset: 0x04, reset: 0x24003010, access: "rw",
        desc: "Main PLL settings: VCO in = source / M, VCO out = VCO in x N, SYSCLK = VCO out / P. Change only while the PLL is off",
        fields: [
          { name: "PLLM", hi: 5, lo: 0, desc: "Input divider M, 2 to 63. Aim for 1 to 2 MHz into the VCO" },
          { name: "PLLN", hi: 14, lo: 6, desc: "Multiplier N, 50 to 432. VCO output must be 100 to 432 MHz" },
          { name: "PLLP", hi: 17, lo: 16, desc: "Output divider P for SYSCLK: 00 = /2, 01 = /4, 10 = /6, 11 = /8" },
          { name: "PLLSRC", hi: 22, lo: 22, desc: "PLL source: 0 = HSI, 1 = HSE" },
          { name: "PLLQ", hi: 27, lo: 24, desc: "Divider Q for USB/SDMMC (48 MHz), 2 to 15" },
        ],
      },
      {
        name: "CFGR", offset: 0x08, reset: 0, access: "rw",
        desc: "Clock configuration: which clock drives the CPU, and the bus dividers",
        fields: [
          { name: "SW", hi: 1, lo: 0, desc: "System clock switch: 00 = HSI, 01 = HSE, 10 = PLL" },
          { name: "SWS", hi: 3, lo: 2, desc: "System clock actually in use (read-only), same coding as SW" },
          { name: "HPRE", hi: 7, lo: 4, desc: "AHB divider (HCLK = SYSCLK / HPRE): 0xxx = /1, 1000 = /2 ... 1111 = /512" },
          { name: "PPRE1", hi: 12, lo: 10, desc: "APB1 divider (max 54 MHz): 0xx = /1, 100 = /2, 101 = /4, 110 = /8, 111 = /16" },
          { name: "PPRE2", hi: 15, lo: 13, desc: "APB2 divider (max 108 MHz), same coding as PPRE1" },
        ],
      },
      {
        name: "AHB1ENR", offset: 0x30, reset: 0x00100000, access: "rw",
        desc: "AHB1 peripheral clock enable (GPIO ports, DMA, Ethernet)",
        fields: [
          ...ports.map((p, i) => ({ name: `GPIO${p}EN`, hi: i, lo: i, desc: `GPIO${p} clock enable` })),
          { name: "DTCMRAMEN", hi: 20, lo: 20, desc: "DTCM RAM clock enable" },
          { name: "DMA1EN", hi: 21, lo: 21, desc: "DMA1 clock enable" },
          { name: "DMA2EN", hi: 22, lo: 22, desc: "DMA2 clock enable" },
        ],
      },
      {
        name: "APB1ENR", offset: 0x40, reset: 0, access: "rw",
        desc: "APB1 peripheral clock enable (USART2-3, UART4-5, I2C, timers 2-7)",
        fields: [
          { name: "TIM2EN", hi: 0, lo: 0, desc: "TIM2 clock enable" },
          { name: "TIM3EN", hi: 1, lo: 1, desc: "TIM3 clock enable" },
          { name: "TIM4EN", hi: 2, lo: 2, desc: "TIM4 clock enable" },
          { name: "USART2EN", hi: 17, lo: 17, desc: "USART2 clock enable" },
          { name: "USART3EN", hi: 18, lo: 18, desc: "USART3 clock enable" },
          { name: "I2C1EN", hi: 21, lo: 21, desc: "I2C1 clock enable" },
          { name: "PWREN", hi: 28, lo: 28, desc: "Power controller clock enable (needed for over-drive)" },
        ],
      },
      {
        name: "APB2ENR", offset: 0x44, reset: 0, access: "rw",
        desc: "APB2 peripheral clock enable (USART1/6, SPI1, SYSCFG, timers 1/8)",
        fields: [
          { name: "ADC1EN", hi: 8, lo: 8, desc: "ADC1 clock enable" },
          { name: "SPI1EN", hi: 12, lo: 12, desc: "SPI1 clock enable" },
          { name: "SYSCFGEN", hi: 14, lo: 14, desc: "SYSCFG clock enable" },
        ],
      },
    ],
  },
  {
    name: "PWR", base: 0x40007000, kind: "PWR",
    clock: { reg: "APB1ENR", bit: 28 },
    registers: [
      {
        name: "CR1", offset: 0x00, reset: 0x0000c000, access: "rw",
        desc: "Power control: over-drive lets the core run above 180 MHz",
        fields: [
          { name: "VOS", hi: 15, lo: 14, desc: "Voltage scaling: 11 = scale 1 (highest, needed for 216 MHz)" },
          { name: "ODEN", hi: 16, lo: 16, desc: "Over-drive enable. Wait for CSR1.ODRDY" },
          { name: "ODSWEN", hi: 17, lo: 17, desc: "Over-drive switching enable. Wait for CSR1.ODSWRDY" },
        ],
      },
      {
        name: "CSR1", offset: 0x04, reset: 0, access: "r",
        desc: "Power status",
        fields: [
          { name: "ODRDY", hi: 16, lo: 16, desc: "Over-drive ready" },
          { name: "ODSWRDY", hi: 17, lo: 17, desc: "Over-drive switching ready: now the core may go above 180 MHz" },
        ],
      },
    ],
  },
  {
    name: "ADC", base: 0x40012300, kind: "ADC",
    clock: { reg: "APB2ENR", bit: 8 },
    registers: [
      {
        name: "CCR", offset: 0x04, reset: 0, access: "rw",
        desc: "Common ADC control (CMSIS name ADC123_COMMON, also ADC): the ADC clock divider",
        fields: [{ name: "ADCPRE", hi: 17, lo: 16, desc: "ADC clock = APB2 / 2, 4, 6 or 8 (00..11). Keep it at or under 36 MHz" }],
      },
    ],
  },
  {
    name: "DMA1", base: 0x40026000, kind: "DMA",
    clock: { reg: "AHB1ENR", bit: 21 },
    registers: [
      {
        name: "LISR", offset: 0x00, reset: 0, access: "r",
        desc: "Low interrupt status, streams 0-3: transfer complete (TCIF), half transfer (HTIF), error flags",
        fields: [
          { name: "TCIF1", hi: 11, lo: 11, desc: "Stream 1 transfer complete" },
          { name: "HTIF1", hi: 10, lo: 10, desc: "Stream 1 half transfer" },
          { name: "TEIF1", hi: 9, lo: 9, desc: "Stream 1 transfer error" },
          { name: "TCIF3", hi: 27, lo: 27, desc: "Stream 3 transfer complete" },
          { name: "HTIF3", hi: 26, lo: 26, desc: "Stream 3 half transfer" },
          { name: "TEIF3", hi: 25, lo: 25, desc: "Stream 3 transfer error" },
        ],
      },
      { name: "HISR", offset: 0x04, reset: 0, access: "r", desc: "High interrupt status, streams 4-7", fields: [] },
      {
        name: "LIFCR", offset: 0x08, reset: 0, access: "w",
        desc: "Low interrupt flag clear: write 1 to clear the matching LISR flag",
        fields: [
          { name: "CTCIF1", hi: 11, lo: 11, desc: "Clear stream 1 transfer complete" },
          { name: "CTCIF3", hi: 27, lo: 27, desc: "Clear stream 3 transfer complete" },
          { name: "CHTIF3", hi: 26, lo: 26, desc: "Clear stream 3 half transfer" },
        ],
      },
      { name: "HIFCR", offset: 0x0c, reset: 0, access: "w", desc: "High interrupt flag clear, streams 4-7", fields: [] },
    ],
  },
  ...Array.from({ length: 8 }, (_, n): PeripheralDef => ({
    name: `DMA1_Stream${n}`, base: 0x40026010 + 0x18 * n, kind: "DMASTREAM",
    clock: { reg: "AHB1ENR", bit: 21 },
    registers: [
      {
        name: "CR", offset: 0x00, reset: 0, access: "rw",
        desc: `DMA1 stream ${n} configuration: which request (channel), direction, sizes, increments, interrupts and enable`,
        fields: [
          { name: "EN", hi: 0, lo: 0, desc: "Stream enable. Hardware clears it when the transfer is done" },
          { name: "TCIE", hi: 4, lo: 4, desc: "Transfer complete interrupt enable" },
          { name: "HTIE", hi: 3, lo: 3, desc: "Half transfer interrupt enable" },
          { name: "DIR", hi: 7, lo: 6, desc: "Direction: 00 peripheral to memory, 01 memory to peripheral, 10 memory to memory" },
          { name: "CIRC", hi: 8, lo: 8, desc: "Circular mode: start again when NDTR reaches 0" },
          { name: "PINC", hi: 9, lo: 9, desc: "Peripheral address increment" },
          { name: "MINC", hi: 10, lo: 10, desc: "Memory address increment: step through the buffer" },
          { name: "PSIZE", hi: 12, lo: 11, desc: "Peripheral data size: 00 byte, 01 half-word, 10 word" },
          { name: "MSIZE", hi: 14, lo: 13, desc: "Memory data size: 00 byte, 01 half-word, 10 word" },
          { name: "PL", hi: 17, lo: 16, desc: "Priority level" },
          { name: "CHSEL", hi: 27, lo: 25, desc: "Channel: which peripheral request drives this stream (USART3_TX = stream 3 channel 4)" },
        ],
      },
      { name: "NDTR", offset: 0x04, reset: 0, access: "rw", desc: "Number of data items left to transfer. Counts down to 0", fields: [{ name: "NDT", hi: 15, lo: 0, desc: "Items left" }] },
      { name: "PAR", offset: 0x08, reset: 0, access: "rw", desc: "Peripheral address, such as (uint32_t)&USART3->TDR", fields: [] },
      { name: "M0AR", offset: 0x0c, reset: 0, access: "rw", desc: "Memory address: where the buffer starts, such as (uint32_t)buf", fields: [] },
      { name: "M1AR", offset: 0x10, reset: 0, access: "rw", desc: "Second memory address for double-buffer mode", fields: [] },
      { name: "FCR", offset: 0x14, reset: 0x21, access: "rw", desc: "FIFO control. Reset value = direct mode, which is what simple transfers use", fields: [] },
    ],
  })),
  {
    name: "FLASH", base: 0x40023c00, kind: "FLASH",
    registers: [
      {
        name: "ACR", offset: 0x00, reset: 0, access: "rw",
        desc: "Flash access control: how many extra CPU cycles (wait states) each flash read gets",
        fields: [
          { name: "LATENCY", hi: 3, lo: 0, desc: "Wait states: 0 up to 30 MHz, +1 for every 30 MHz more, 7 at 216 MHz" },
          { name: "PRFTEN", hi: 8, lo: 8, desc: "Prefetch enable" },
          { name: "ARTEN", hi: 9, lo: 9, desc: "ART accelerator enable" },
        ],
      },
    ],
  },
  ...ports.map((p, i): PeripheralDef => ({
    name: `GPIO${p}`, base: 0x40020000 + i * 0x400, kind: "GPIO",
    clock: { reg: "AHB1ENR", bit: i },
    registers: gpioRegisters(p),
  })),
  {
    name: "SYSCFG", base: 0x40013800, kind: "SYSCFG",
    clock: { reg: "APB2ENR", bit: 14 },
    registers: [
      {
        name: "EXTICR", offset: 0x08, reset: 0, access: "rw", count: 4,
        desc: "Selects which port drives each EXTI line, 4 bits per line (0 = A, 1 = B, 2 = C ...)",
        fields: bitFields("EXTI", 4, 4, (i) => `EXTI line ${i} (EXTICR[0]), ${i + 4}, ${i + 8} or ${i + 12} for EXTICR[1..3]`),
      },
    ],
  },
  {
    name: "EXTI", base: 0x40013c00, kind: "EXTI",
    registers: [
      { name: "IMR", offset: 0x00, reset: 0, access: "rw", desc: "Interrupt mask: 1 lets line n raise an interrupt", fields: bitFields("IM", 24, 1, (i) => `Line ${i} interrupt unmask`) },
      { name: "EMR", offset: 0x04, reset: 0, access: "rw", desc: "Event mask", fields: bitFields("EM", 24, 1, (i) => `Line ${i} event unmask`) },
      { name: "RTSR", offset: 0x08, reset: 0, access: "rw", desc: "Rising-edge trigger enable", fields: bitFields("TR", 24, 1, (i) => `Line ${i} rising edge`) },
      { name: "FTSR", offset: 0x0c, reset: 0, access: "rw", desc: "Falling-edge trigger enable", fields: bitFields("TR", 24, 1, (i) => `Line ${i} falling edge`) },
      { name: "SWIER", offset: 0x10, reset: 0, access: "rw", desc: "Software interrupt event", fields: bitFields("SWIER", 24, 1, (i) => `Line ${i} software trigger`) },
      { name: "PR", offset: 0x14, reset: 0, access: "rc_w1", desc: "Pending: set by hardware on a trigger, cleared by writing 1", fields: bitFields("PR", 24, 1, (i) => `Line ${i} pending`) },
    ],
  },
  {
    name: "NVIC", base: 0xe000e100, kind: "NVIC",
    registers: [
      { name: "ISER", offset: 0x00, reset: 0, access: "rw", count: 8, desc: "Interrupt set-enable: write 1 to enable IRQ (32 per register)", fields: bitFields("SETENA", 32, 1, (i) => `IRQ ${i} (+32 per index) enable`) },
      { name: "ICER", offset: 0x80, reset: 0, access: "rw", count: 8, desc: "Interrupt clear-enable: write 1 to disable IRQ", fields: bitFields("CLRENA", 32, 1, (i) => `IRQ ${i} (+32 per index) disable`) },
    ],
  },
  {
    // System Control Block (ARMv7-M): CPU identity, configuration and the fault status registers.
    name: "SCB", base: 0xe000ed00, kind: "SCB",
    registers: [
      { name: "CPUID", offset: 0x00, reset: 0x411fc270, access: "r", desc: "CPU identity: 0x411FC270 is an Arm Cortex-M7 r1p0", fields: [
        { name: "IMPLEMENTER", hi: 31, lo: 24, desc: "0x41 = Arm" }, { name: "VARIANT", hi: 23, lo: 20, desc: "Major revision (r1)" },
        { name: "PARTNO", hi: 15, lo: 4, desc: "0xC27 = Cortex-M7" }, { name: "REVISION", hi: 3, lo: 0, desc: "Minor revision (p0)" }] },
      { name: "ICSR", offset: 0x04, reset: 0, access: "rw", desc: "Interrupt control and state: which exception is active and pending", fields: [
        { name: "VECTACTIVE", hi: 8, lo: 0, desc: "Number of the exception running now (0 = thread mode, 3 = HardFault)" },
        { name: "PENDSVSET", hi: 28, lo: 28, desc: "Write 1 to make PendSV pending (RTOS context switch)" }] },
      { name: "VTOR", offset: 0x08, reset: 0x08000000, access: "rw", desc: "Vector table offset: where the CPU looks up handler addresses", fields: [{ name: "TBLOFF", hi: 31, lo: 7, desc: "Vector table address" }] },
      { name: "AIRCR", offset: 0x0c, reset: 0xfa050000, access: "rw", desc: "Application interrupt and reset control. Write 0x05FA0004 to reset the chip", fields: [
        { name: "VECTKEY", hi: 31, lo: 16, desc: "Must be 0x05FA on writes" }, { name: "PRIGROUP", hi: 10, lo: 8, desc: "Priority grouping" },
        { name: "SYSRESETREQ", hi: 2, lo: 2, desc: "Request a system reset" }] },
      { name: "SCR", offset: 0x10, reset: 0, access: "rw", desc: "System control: sleep behaviour", fields: [
        { name: "SLEEPONEXIT", hi: 1, lo: 1, desc: "Sleep again after each interrupt returns" }, { name: "SLEEPDEEP", hi: 2, lo: 2, desc: "Use deep sleep (Stop mode)" }] },
      { name: "CCR", offset: 0x14, reset: 0x00000200, access: "rw", desc: "Configuration and control: choose which mistakes trap as a UsageFault", fields: [
        { name: "UNALIGN_TRP", hi: 3, lo: 3, desc: "1 = an unaligned word or halfword access causes a UsageFault" },
        { name: "DIV_0_TRP", hi: 4, lo: 4, desc: "1 = integer divide by zero causes a UsageFault (0 = the result is silently 0)" },
        { name: "STKALIGN", hi: 9, lo: 9, desc: "Stack aligned to 8 bytes on exception entry" },
        { name: "DC", hi: 16, lo: 16, desc: "Data cache enable" }, { name: "IC", hi: 17, lo: 17, desc: "Instruction cache enable" }] },
      { name: "SHCSR", offset: 0x24, reset: 0, access: "rw", desc: "System handler control: turn on the separate MemManage, BusFault and UsageFault handlers", fields: [
        { name: "MEMFAULTENA", hi: 16, lo: 16, desc: "1 = MemManage faults go to MemManage_Handler instead of HardFault" },
        { name: "BUSFAULTENA", hi: 17, lo: 17, desc: "1 = BusFaults go to BusFault_Handler instead of HardFault" },
        { name: "USGFAULTENA", hi: 18, lo: 18, desc: "1 = UsageFaults go to UsageFault_Handler instead of HardFault" }] },
      { name: "CFSR", offset: 0x28, reset: 0, access: "rc_w1", desc: "Configurable fault status: WHY the fault happened. Bits stay set until you write 1 to them", fields: [
        { name: "MMFSR", hi: 7, lo: 0, desc: "MemManage fault status (IACCVIOL 0, DACCVIOL 1, MMARVALID 7)" },
        { name: "BFSR", hi: 15, lo: 8, desc: "BusFault status (IBUSERR 8, PRECISERR 9, IMPRECISERR 10, STKERR 12, BFARVALID 15)" },
        { name: "UFSR", hi: 31, lo: 16, desc: "UsageFault status (UNDEFINSTR 16, INVSTATE 17, UNALIGNED 24, DIVBYZERO 25)" }] },
      { name: "HFSR", offset: 0x2c, reset: 0, access: "rc_w1", desc: "HardFault status: FORCED means a configurable fault was escalated to HardFault", fields: [
        { name: "VECTTBL", hi: 1, lo: 1, desc: "Bus error while reading the vector table" },
        { name: "FORCED", hi: 30, lo: 30, desc: "A MemManage, BusFault or UsageFault became a HardFault because its handler is off" }] },
      { name: "MMFAR", offset: 0x34, reset: 0, access: "rw", desc: "MemManage fault address (valid when CFSR MMARVALID is 1)", fields: [{ name: "ADDRESS", hi: 31, lo: 0, desc: "Faulting address" }] },
      { name: "BFAR", offset: 0x38, reset: 0, access: "rw", desc: "BusFault address (valid when CFSR BFARVALID is 1)", fields: [{ name: "ADDRESS", hi: 31, lo: 0, desc: "Faulting address" }] },
    ],
  },
  ...(["TIM2", "TIM3", "TIM4"] as const).map((name, i): PeripheralDef => ({
    name, base: 0x40000000 + i * 0x400, kind: "TIM",
    clock: { reg: "APB1ENR", bit: i },
    registers: timRegisters(name === "TIM2"),
  })),
  {
    name: "ADC1", base: 0x40012000, kind: "ADC",
    clock: { reg: "APB2ENR", bit: 8 },
    registers: [
      {
        name: "SR", offset: 0x00, reset: 0, access: "rw", desc: "Status flags. Clear one by writing 0; reading DR also clears EOC",
        fields: [
          { name: "EOC", hi: 1, lo: 1, desc: "End of conversion: a result is waiting in DR" },
          { name: "STRT", hi: 4, lo: 4, desc: "A regular conversion has started" },
          { name: "OVR", hi: 5, lo: 5, desc: "Overrun: a result was lost because DR was not read in time" },
        ],
      },
      {
        name: "CR1", offset: 0x04, reset: 0, access: "rw", desc: "Control register 1",
        fields: [
          { name: "EOCIE", hi: 5, lo: 5, desc: "Interrupt when EOC is set" },
          { name: "SCAN", hi: 8, lo: 8, desc: "Scan mode: convert every channel in the sequence" },
          { name: "RES", hi: 25, lo: 24, desc: "Resolution: 00 12-bit, 01 10-bit, 10 8-bit, 11 6-bit" },
        ],
      },
      {
        name: "CR2", offset: 0x08, reset: 0, access: "rw", desc: "Control register 2",
        fields: [
          { name: "ADON", hi: 0, lo: 0, desc: "ADC on" },
          { name: "CONT", hi: 1, lo: 1, desc: "Continuous: start the next conversion as soon as one ends" },
          { name: "ALIGN", hi: 11, lo: 11, desc: "Data alignment: 0 right" },
          { name: "SWSTART", hi: 30, lo: 30, desc: "Start a regular conversion (cleared by hardware)" },
        ],
      },
      { name: "SMPR1", offset: 0x0c, reset: 0, access: "rw", desc: "Sample time for channels 10 to 18, 3 bits each", fields: bitFields("SMP1", 9, 3, (i) => `Channel ${i + 10} sample time`) },
      { name: "SMPR2", offset: 0x10, reset: 0, access: "rw", desc: "Sample time for channels 0 to 9, 3 bits each: 000 = 3 cycles ... 111 = 480 cycles", fields: bitFields("SMP", 10, 3, (i) => `Channel ${i} sample time`) },
      { name: "SQR1", offset: 0x2c, reset: 0, access: "rw", desc: "Regular sequence: L (bits 23:20) is the number of conversions minus 1", fields: [{ name: "L", hi: 23, lo: 20, desc: "Sequence length - 1" }] },
      { name: "SQR2", offset: 0x30, reset: 0, access: "rw", desc: "Regular sequence: conversions 7 to 12", fields: [] },
      { name: "SQR3", offset: 0x34, reset: 0, access: "rw", desc: "Regular sequence: SQ1 (bits 4:0) is the first channel converted", fields: bitFields("SQ", 6, 5, (i) => `Conversion ${i + 1} channel`) },
      { name: "DR", offset: 0x4c, reset: 0, access: "r", desc: "Conversion result. Reading it clears EOC", fields: [{ name: "DATA", hi: 15, lo: 0, desc: "Result" }] },
    ],
  },
  {
    name: "I2C1", base: 0x40005400, kind: "I2C",
    clock: { reg: "APB1ENR", bit: 21 },
    registers: [
      {
        name: "CR1", offset: 0x00, reset: 0, access: "rw", desc: "Control register 1",
        fields: [
          { name: "PE", hi: 0, lo: 0, desc: "Peripheral enable" },
          { name: "TXIE", hi: 1, lo: 1, desc: "TX interrupt enable" },
          { name: "RXIE", hi: 2, lo: 2, desc: "RX interrupt enable" },
          { name: "NACKIE", hi: 4, lo: 4, desc: "NACK interrupt enable" },
          { name: "STOPIE", hi: 5, lo: 5, desc: "STOP interrupt enable" },
        ],
      },
      {
        name: "CR2", offset: 0x04, reset: 0, access: "rw", desc: "Control register 2: who to talk to, how many bytes, and START/STOP",
        fields: [
          { name: "SADD", hi: 9, lo: 0, desc: "Slave address. For a 7-bit address put it in bits 7:1" },
          { name: "RD_WRN", hi: 10, lo: 10, desc: "Direction: 0 write, 1 read" },
          { name: "START", hi: 13, lo: 13, desc: "Generate a START (or repeated START) and send the address" },
          { name: "STOP", hi: 14, lo: 14, desc: "Generate a STOP after the current byte" },
          { name: "NBYTES", hi: 23, lo: 16, desc: "Number of bytes in this transfer" },
          { name: "AUTOEND", hi: 25, lo: 25, desc: "1: send STOP automatically after NBYTES" },
        ],
      },
      { name: "TIMINGR", offset: 0x10, reset: 0, access: "rw", desc: "Bus timing. 0x00303D5B gives 100 kHz from a 16 MHz clock", fields: [{ name: "PRESC", hi: 31, lo: 28, desc: "Timing prescaler" }, { name: "SCLL", hi: 7, lo: 0, desc: "SCL low period" }] },
      {
        name: "ISR", offset: 0x18, reset: 0x00000001, access: "r", desc: "Interrupt and status flags",
        fields: [
          { name: "TXE", hi: 0, lo: 0, desc: "Transmit data register empty" },
          { name: "TXIS", hi: 1, lo: 1, desc: "Write the next byte to TXDR now" },
          { name: "RXNE", hi: 2, lo: 2, desc: "A received byte is waiting in RXDR" },
          { name: "NACKF", hi: 4, lo: 4, desc: "The slave did not acknowledge (wrong address?)" },
          { name: "STOPF", hi: 5, lo: 5, desc: "A STOP was sent: the transfer is over" },
          { name: "TC", hi: 6, lo: 6, desc: "Transfer complete, waiting for a repeated START or STOP" },
          { name: "BUSY", hi: 15, lo: 15, desc: "Bus busy" },
        ],
      },
      { name: "ICR", offset: 0x1c, reset: 0, access: "w", desc: "Interrupt clear", fields: [{ name: "NACKCF", hi: 4, lo: 4, desc: "Clear NACKF" }, { name: "STOPCF", hi: 5, lo: 5, desc: "Clear STOPF" }] },
      { name: "RXDR", offset: 0x24, reset: 0, access: "r", desc: "Received byte", fields: [{ name: "RXDATA", hi: 7, lo: 0, desc: "Byte" }] },
      { name: "TXDR", offset: 0x28, reset: 0, access: "rw", desc: "Byte to send", fields: [{ name: "TXDATA", hi: 7, lo: 0, desc: "Byte" }] },
    ],
  },
  {
    name: "SPI1", base: 0x40013000, kind: "SPI",
    clock: { reg: "APB2ENR", bit: 12 },
    registers: [
      {
        name: "CR1", offset: 0x00, reset: 0, access: "rw", desc: "Control register 1",
        fields: [
          { name: "CPHA", hi: 0, lo: 0, desc: "Clock phase" },
          { name: "CPOL", hi: 1, lo: 1, desc: "Clock polarity" },
          { name: "MSTR", hi: 2, lo: 2, desc: "1: master" },
          { name: "BR", hi: 5, lo: 3, desc: "Baud rate: PCLK / 2^(BR+1)" },
          { name: "SPE", hi: 6, lo: 6, desc: "SPI enable" },
          { name: "LSBFIRST", hi: 7, lo: 7, desc: "0: MSB first" },
          { name: "SSI", hi: 8, lo: 8, desc: "Internal slave select level (with SSM)" },
          { name: "SSM", hi: 9, lo: 9, desc: "Software slave management: you drive CS with a GPIO" },
        ],
      },
      {
        name: "CR2", offset: 0x04, reset: 0x00000700, access: "rw", desc: "Control register 2",
        fields: [
          { name: "DS", hi: 11, lo: 8, desc: "Data size minus 1: 0111 = 8 bits" },
          { name: "FRXTH", hi: 12, lo: 12, desc: "RXNE when 1 byte arrives (set it for 8-bit frames)" },
        ],
      },
      {
        name: "SR", offset: 0x08, reset: 0x00000002, access: "r", desc: "Status",
        fields: [
          { name: "RXNE", hi: 0, lo: 0, desc: "Receive buffer not empty" },
          { name: "TXE", hi: 1, lo: 1, desc: "Transmit buffer empty" },
          { name: "MODF", hi: 5, lo: 5, desc: "Mode fault: NSS went low while master" },
          { name: "OVR", hi: 6, lo: 6, desc: "Overrun" },
          { name: "BSY", hi: 7, lo: 7, desc: "Busy" },
          { name: "FRLVL", hi: 10, lo: 9, desc: "Bytes waiting in the receive FIFO" },
        ],
      },
      { name: "DR", offset: 0x0c, reset: 0, access: "rw", desc: "Data. Use an 8-bit access for 8-bit frames: *(volatile uint8_t *)&SPI1->DR", fields: [{ name: "DR", hi: 15, lo: 0, desc: "Data" }] },
    ],
  },
  {
    name: "USART3", base: 0x40004800, kind: "USART",
    clock: { reg: "APB1ENR", bit: 18 },
    registers: [
      {
        name: "CR1", offset: 0x00, reset: 0, access: "rw", desc: "Control register 1",
        fields: [
          { name: "UE", hi: 0, lo: 0, desc: "USART enable" },
          { name: "RE", hi: 2, lo: 2, desc: "Receiver enable" },
          { name: "TE", hi: 3, lo: 3, desc: "Transmitter enable" },
          { name: "RXNEIE", hi: 5, lo: 5, desc: "RXNE interrupt enable" },
          { name: "TCIE", hi: 6, lo: 6, desc: "Transmission complete interrupt enable" },
          { name: "TXEIE", hi: 7, lo: 7, desc: "TXE interrupt enable" },
          { name: "OVER8", hi: 15, lo: 15, desc: "Oversampling by 8" },
        ],
      },
      { name: "CR2", offset: 0x04, reset: 0, access: "rw", desc: "Control register 2 (stop bits, LIN, clock)", fields: [{ name: "STOP", hi: 13, lo: 12, desc: "Stop bits" }] },
      {
        name: "CR3", offset: 0x08, reset: 0, access: "rw", desc: "Control register 3 (DMA, flow control)",
        fields: [
          { name: "DMAR", hi: 6, lo: 6, desc: "DMA receive: each received byte is a DMA request" },
          { name: "DMAT", hi: 7, lo: 7, desc: "DMA transmit: each time TDR is empty, ask the DMA for the next byte" },
        ],
      },
      { name: "BRR", offset: 0x0c, reset: 0, access: "rw", desc: "Baud rate: USART clock / baud (16 MHz HSI by default)", fields: [{ name: "BRR", hi: 15, lo: 0, desc: "Divider" }] },
      {
        name: "ISR", offset: 0x1c, reset: 0x000000c0, access: "r", desc: "Interrupt and status flags",
        fields: [
          { name: "ORE", hi: 3, lo: 3, desc: "Overrun error" },
          { name: "RXNE", hi: 5, lo: 5, desc: "Read data register not empty" },
          { name: "TC", hi: 6, lo: 6, desc: "Transmission complete" },
          { name: "TXE", hi: 7, lo: 7, desc: "Transmit data register empty" },
        ],
      },
      { name: "ICR", offset: 0x20, reset: 0, access: "w", desc: "Interrupt flag clear", fields: [{ name: "TCCF", hi: 6, lo: 6, desc: "Clear TC" }, { name: "ORECF", hi: 3, lo: 3, desc: "Clear overrun" }] },
      { name: "RDR", offset: 0x24, reset: 0, access: "r", desc: "Received data", fields: [{ name: "RDR", hi: 8, lo: 0, desc: "Received byte" }] },
      { name: "TDR", offset: 0x28, reset: 0, access: "w", desc: "Transmit data", fields: [{ name: "TDR", hi: 8, lo: 0, desc: "Byte to send" }] },
    ],
  },
];

export const PERIPHERAL_BY_NAME: Record<string, PeripheralDef> = Object.fromEntries(
  PERIPHERALS.map((p) => [p.name, p]),
);

export function findRegister(periph: string, reg: string): RegisterDef | undefined {
  return PERIPHERAL_BY_NAME[periph]?.registers.find((r) => r.name === reg);
}

/** Stable key for a register slot, e.g. "GPIOB.MODER" or "GPIOD.AFR[1]". */
export const regKey = (periph: string, reg: string, index?: number) =>
  index === undefined ? `${periph}.${reg}` : `${periph}.${reg}[${index}]`;

/** IRQ numbers from the STM32F767 vector table. */
export const IRQN: Record<string, number> = {
  EXTI0_IRQn: 6,
  EXTI1_IRQn: 7,
  EXTI2_IRQn: 8,
  EXTI3_IRQn: 9,
  EXTI4_IRQn: 10,
  ADC_IRQn: 18,
  EXTI9_5_IRQn: 23,
  DMA1_Stream0_IRQn: 11,
  DMA1_Stream1_IRQn: 12,
  DMA1_Stream2_IRQn: 13,
  DMA1_Stream3_IRQn: 14,
  DMA1_Stream4_IRQn: 15,
  DMA1_Stream5_IRQn: 16,
  DMA1_Stream6_IRQn: 17,
  DMA1_Stream7_IRQn: 47,
  TIM2_IRQn: 28,
  TIM3_IRQn: 29,
  TIM4_IRQn: 30,
  USART3_IRQn: 39,
  EXTI15_10_IRQn: 40,
};

export const IRQ_HANDLER: Record<number, string> = {
  6: "EXTI0_IRQHandler",
  7: "EXTI1_IRQHandler",
  8: "EXTI2_IRQHandler",
  9: "EXTI3_IRQHandler",
  10: "EXTI4_IRQHandler",
  11: "DMA1_Stream0_IRQHandler",
  12: "DMA1_Stream1_IRQHandler",
  13: "DMA1_Stream2_IRQHandler",
  14: "DMA1_Stream3_IRQHandler",
  15: "DMA1_Stream4_IRQHandler",
  16: "DMA1_Stream5_IRQHandler",
  17: "DMA1_Stream6_IRQHandler",
  47: "DMA1_Stream7_IRQHandler",
  18: "ADC_IRQHandler",
  23: "EXTI9_5_IRQHandler",
  28: "TIM2_IRQHandler",
  29: "TIM3_IRQHandler",
  30: "TIM4_IRQHandler",
  39: "USART3_IRQHandler",
  40: "EXTI15_10_IRQHandler",
};

/** Pins that can carry a timer channel, with the alternate function number that connects them (DS11532 table 13). */
export const TIMER_PINS: { port: string; pin: number; af: number; tim: string; ch: number }[] = [
  { port: "A", pin: 0, af: 1, tim: "TIM2", ch: 1 },
  { port: "A", pin: 5, af: 1, tim: "TIM2", ch: 1 },
  { port: "B", pin: 3, af: 1, tim: "TIM2", ch: 2 },
  { port: "B", pin: 10, af: 1, tim: "TIM2", ch: 3 },
  { port: "B", pin: 11, af: 1, tim: "TIM2", ch: 4 },
  { port: "A", pin: 6, af: 2, tim: "TIM3", ch: 1 },
  { port: "B", pin: 4, af: 2, tim: "TIM3", ch: 1 },
  { port: "B", pin: 5, af: 2, tim: "TIM3", ch: 2 },
  { port: "B", pin: 0, af: 2, tim: "TIM3", ch: 3 },
  { port: "B", pin: 1, af: 2, tim: "TIM3", ch: 4 },
  { port: "B", pin: 6, af: 2, tim: "TIM4", ch: 1 },
  { port: "B", pin: 7, af: 2, tim: "TIM4", ch: 2 },
  { port: "B", pin: 8, af: 2, tim: "TIM4", ch: 3 },
  { port: "B", pin: 9, af: 2, tim: "TIM4", ch: 4 },
  { port: "D", pin: 12, af: 2, tim: "TIM4", ch: 1 },
  { port: "D", pin: 13, af: 2, tim: "TIM4", ch: 2 },
  { port: "D", pin: 14, af: 2, tim: "TIM4", ch: 3 },
  { port: "D", pin: 15, af: 2, tim: "TIM4", ch: 4 },
];

/** ADC1 input channels and their pins. A0, A1 and A2 are the Arduino header names on the NUCLEO-F767ZI (UM1974). */
export const ADC_PINS: { ch: number; port: string; pin: number; header?: string }[] = [
  { ch: 0, port: "A", pin: 0 },
  { ch: 3, port: "A", pin: 3, header: "A0" },
  { ch: 4, port: "A", pin: 4 },
  { ch: 5, port: "A", pin: 5 },
  { ch: 6, port: "A", pin: 6 },
  { ch: 9, port: "B", pin: 1 },
  { ch: 10, port: "C", pin: 0, header: "A1" },
  { ch: 13, port: "C", pin: 3, header: "A2" },
];

export function extiIrqForLine(line: number): number {
  if (line <= 4) return 6 + line;
  if (line <= 9) return 23;
  return 40;
}

/** A few CMSIS bit-mask macros learners see in real code. */
export const CMSIS_MACROS: Record<string, number> = {
  SCB_CCR_UNALIGN_TRP_Msk: 1 << 3,
  SCB_CCR_DIV_0_TRP_Msk: 1 << 4,
  SCB_SHCSR_MEMFAULTENA_Msk: 1 << 16,
  SCB_SHCSR_BUSFAULTENA_Msk: 1 << 17,
  SCB_SHCSR_USGFAULTENA_Msk: 1 << 18,
  SCB_CFSR_PRECISERR_Msk: 1 << 9,
  SCB_CFSR_IMPRECISERR_Msk: 1 << 10,
  SCB_CFSR_STKERR_Msk: 1 << 12,
  SCB_CFSR_BFARVALID_Msk: 1 << 15,
  SCB_CFSR_UNDEFINSTR_Msk: 1 << 16,
  SCB_CFSR_UNALIGNED_Msk: 1 << 24,
  SCB_CFSR_DIVBYZERO_Msk: 1 << 25,
  SCB_HFSR_FORCED_Msk: 1 << 30,
  ...Object.fromEntries(ports.map((p, i) => [`RCC_AHB1ENR_GPIO${p}EN`, 1 << i])),
  RCC_APB1ENR_USART3EN: 1 << 18,
  RCC_APB1ENR_PWREN: 1 << 28,
  RCC_AHB1ENR_DMA1EN: 1 << 21,
  DMA_SxCR_EN: 1 << 0,
  DMA_SxCR_HTIE: 1 << 3,
  DMA_SxCR_TCIE: 1 << 4,
  DMA_SxCR_DIR_0: 1 << 6,
  DMA_SxCR_DIR_1: 1 << 7,
  DMA_SxCR_CIRC: 1 << 8,
  DMA_SxCR_MINC: 1 << 10,
  DMA_SxCR_CHSEL_Pos: 25,
  DMA_LISR_TCIF1: 1 << 11,
  DMA_LISR_TCIF3: 1 << 27,
  DMA_LISR_HTIF3: 1 << 26,
  DMA_LIFCR_CTCIF1: 1 << 11,
  DMA_LIFCR_CTCIF3: 1 << 27,
  DMA_LIFCR_CHTIF3: 1 << 26,
  USART_CR3_DMAR: 1 << 6,
  USART_CR3_DMAT: 1 << 7,
  RCC_CR_HSION: 1 << 0,
  RCC_CR_HSIRDY: 1 << 1,
  RCC_CR_HSEON: 1 << 16,
  RCC_CR_HSERDY: 1 << 17,
  RCC_CR_HSEBYP: 1 << 18,
  RCC_CR_PLLON: 1 << 24,
  RCC_CR_PLLRDY: 1 << 25,
  RCC_PLLCFGR_PLLSRC_HSE: 1 << 22,
  RCC_PLLCFGR_PLLM_Pos: 0,
  RCC_PLLCFGR_PLLN_Pos: 6,
  RCC_PLLCFGR_PLLP_Pos: 16,
  RCC_PLLCFGR_PLLQ_Pos: 24,
  RCC_CFGR_SW: 3,
  RCC_CFGR_SW_HSI: 0,
  RCC_CFGR_SW_HSE: 1,
  RCC_CFGR_SW_PLL: 2,
  RCC_CFGR_SWS: 3 << 2,
  RCC_CFGR_SWS_PLL: 2 << 2,
  RCC_CFGR_PPRE1_DIV2: 4 << 10,
  RCC_CFGR_PPRE1_DIV4: 5 << 10,
  RCC_CFGR_PPRE2_DIV2: 4 << 13,
  RCC_CFGR_PPRE2_DIV4: 5 << 13,
  PWR_CR1_ODEN: 1 << 16,
  PWR_CR1_ODSWEN: 1 << 17,
  PWR_CSR1_ODRDY: 1 << 16,
  PWR_CSR1_ODSWRDY: 1 << 17,
  FLASH_ACR_LATENCY: 0xf,
  FLASH_ACR_PRFTEN: 1 << 8,
  FLASH_ACR_ARTEN: 1 << 9,
  RCC_APB1ENR_TIM2EN: 1 << 0,
  RCC_APB1ENR_TIM3EN: 1 << 1,
  RCC_APB1ENR_TIM4EN: 1 << 2,
  RCC_APB2ENR_ADC1EN: 1 << 8,
  ADC_SR_EOC: 1 << 1,
  ADC_SR_OVR: 1 << 5,
  ADC_CR1_EOCIE: 1 << 5,
  ADC_CR2_ADON: 1 << 0,
  ADC_CR2_CONT: 1 << 1,
  ADC_CR2_SWSTART: 1 << 30,
  RCC_APB1ENR_I2C1EN: 1 << 21,
  RCC_APB2ENR_SPI1EN: 1 << 12,
  I2C_CR1_PE: 1 << 0,
  I2C_CR2_RD_WRN: 1 << 10,
  I2C_CR2_START: 1 << 13,
  I2C_CR2_STOP: 1 << 14,
  I2C_CR2_AUTOEND: 1 << 25,
  I2C_CR2_NBYTES_Pos: 16,
  I2C_ISR_TXE: 1 << 0,
  I2C_ISR_TXIS: 1 << 1,
  I2C_ISR_RXNE: 1 << 2,
  I2C_ISR_NACKF: 1 << 4,
  I2C_ISR_STOPF: 1 << 5,
  I2C_ISR_TC: 1 << 6,
  I2C_ISR_BUSY: 1 << 15,
  I2C_ICR_NACKCF: 1 << 4,
  I2C_ICR_STOPCF: 1 << 5,
  SPI_CR1_CPHA: 1 << 0,
  SPI_CR1_CPOL: 1 << 1,
  SPI_CR1_MSTR: 1 << 2,
  SPI_CR1_SPE: 1 << 6,
  SPI_CR1_SSI: 1 << 8,
  SPI_CR1_SSM: 1 << 9,
  SPI_CR2_FRXTH: 1 << 12,
  SPI_SR_RXNE: 1 << 0,
  SPI_SR_TXE: 1 << 1,
  SPI_SR_BSY: 1 << 7,
  TIM_CR1_CEN: 1 << 0,
  TIM_CR1_ARPE: 1 << 7,
  TIM_DIER_UIE: 1 << 0,
  TIM_SR_UIF: 1 << 0,
  TIM_EGR_UG: 1 << 0,
  TIM_CCMR1_OC1M_1: 1 << 5,
  TIM_CCMR1_OC1M_2: 1 << 6,
  TIM_CCMR1_OC1PE: 1 << 3,
  TIM_CCMR1_OC2M_1: 1 << 13,
  TIM_CCMR1_OC2M_2: 1 << 14,
  TIM_CCMR1_OC2PE: 1 << 11,
  TIM_CCMR2_OC3M_1: 1 << 5,
  TIM_CCMR2_OC3M_2: 1 << 6,
  TIM_CCMR2_OC3PE: 1 << 3,
  TIM_CCMR2_OC4M_1: 1 << 13,
  TIM_CCMR2_OC4M_2: 1 << 14,
  TIM_CCMR2_OC4PE: 1 << 11,
  TIM_CCER_CC1E: 1 << 0,
  TIM_CCER_CC2E: 1 << 4,
  TIM_CCER_CC3E: 1 << 8,
  TIM_CCER_CC4E: 1 << 12,
  RCC_APB2ENR_SYSCFGEN: 1 << 14,
  USART_CR1_UE: 1 << 0,
  USART_CR1_RE: 1 << 2,
  USART_CR1_TE: 1 << 3,
  USART_CR1_RXNEIE: 1 << 5,
  USART_ISR_RXNE: 1 << 5,
  USART_ISR_TC: 1 << 6,
  USART_ISR_TXE: 1 << 7,
  ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`EXTI_IMR_MR${i}`, 1 << i])),
  ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`EXTI_IMR_IM${i}`, 1 << i])),
  ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`EXTI_RTSR_TR${i}`, 1 << i])),
  ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`EXTI_FTSR_TR${i}`, 1 << i])),
  ...Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`EXTI_PR_PR${i}`, 1 << i])),
  SYSCFG_EXTICR4_EXTI13_PC: 0x0020,
};
