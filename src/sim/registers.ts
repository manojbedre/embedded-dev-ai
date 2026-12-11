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
  kind: "RCC" | "GPIO" | "SYSCFG" | "EXTI" | "NVIC" | "USART";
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

export const PERIPHERALS: PeripheralDef[] = [
  {
    name: "RCC", base: 0x40023800, kind: "RCC",
    registers: [
      {
        name: "AHB1ENR", offset: 0x30, reset: 0x00100000, access: "rw",
        desc: "AHB1 peripheral clock enable (GPIO ports, DMA, Ethernet)",
        fields: [
          ...ports.map((p, i) => ({ name: `GPIO${p}EN`, hi: i, lo: i, desc: `GPIO${p} clock enable` })),
          { name: "DTCMRAMEN", hi: 20, lo: 20, desc: "DTCM RAM clock enable" },
        ],
      },
      {
        name: "APB1ENR", offset: 0x40, reset: 0, access: "rw",
        desc: "APB1 peripheral clock enable (USART2-3, UART4-5, I2C, timers 2-7)",
        fields: [
          { name: "USART2EN", hi: 17, lo: 17, desc: "USART2 clock enable" },
          { name: "USART3EN", hi: 18, lo: 18, desc: "USART3 clock enable" },
        ],
      },
      {
        name: "APB2ENR", offset: 0x44, reset: 0, access: "rw",
        desc: "APB2 peripheral clock enable (USART1/6, SPI1, SYSCFG, timers 1/8)",
        fields: [{ name: "SYSCFGEN", hi: 14, lo: 14, desc: "SYSCFG clock enable" }],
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
      { name: "CR3", offset: 0x08, reset: 0, access: "rw", desc: "Control register 3 (DMA, flow control)", fields: [] },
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
  EXTI9_5_IRQn: 23,
  USART3_IRQn: 39,
  EXTI15_10_IRQn: 40,
};

export const IRQ_HANDLER: Record<number, string> = {
  6: "EXTI0_IRQHandler",
  7: "EXTI1_IRQHandler",
  8: "EXTI2_IRQHandler",
  9: "EXTI3_IRQHandler",
  10: "EXTI4_IRQHandler",
  23: "EXTI9_5_IRQHandler",
  39: "USART3_IRQHandler",
  40: "EXTI15_10_IRQHandler",
};

export function extiIrqForLine(line: number): number {
  if (line <= 4) return 6 + line;
  if (line <= 9) return 23;
  return 40;
}

/** A few CMSIS bit-mask macros learners see in real code. */
export const CMSIS_MACROS: Record<string, number> = {
  ...Object.fromEntries(ports.map((p, i) => [`RCC_AHB1ENR_GPIO${p}EN`, 1 << i])),
  RCC_APB1ENR_USART3EN: 1 << 18,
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
