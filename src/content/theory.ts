// "Understand it first": the theory behind every Beginner lesson, step by step.
// For each step: what we want, why the hardware needs it, which register does it and why
// that one, a worked bit example (computed and drawn by the page), the code line, and the
// usual mistake. Facts follow RM0410 (reference manual) and UM1974 (Nucleo-144 user manual).

export interface BitOp {
  /** How the step reads in C, such as "|= (1 << 1)". */
  code: string;
  /** or: x |= v · clear: x &= ~v · set: x = v · test: x & v (result shown, register unchanged) */
  op: "or" | "clear" | "set" | "test";
  v: number;
  note?: string;
}

export interface BitExample {
  reg: string;
  /** Value before the step, usually the reset value. */
  start: number;
  startNote?: string;
  ops: BitOp[];
  /** Bit fields to label, such as [{ name: "MODER0", hi: 1, lo: 0 }]. */
  fields: { name: string; hi: number; lo: number }[];
}

export interface TheoryStep {
  title: string;
  /** Why this step is needed at all (the hardware reason). */
  why: string;
  register?: { name: string; address: string; what: string; whyThis: string };
  example?: BitExample;
  /** Extra worked arithmetic, such as a baud rate or a period. */
  math?: string[];
  code: string;
  mistake?: string;
}

export interface Term {
  term: string;
  /** What it is, in plain words. */
  plain: string;
  /** An everyday comparison. */
  like?: string;
  /** Why this lesson needs it. */
  why?: string;
}

export interface Theory {
  /** A drawn explanation for this lesson, if there is one. */
  diagram?: "pwm" | "timer";
  /** Every new word in the lesson, explained before anything else. */
  terms: Term[];
  /** How this piece of hardware works, before any code. */
  bigPicture: string[];
  /** The path the signal takes, drawn as a chain of boxes. */
  chain: string[];
  steps: TheoryStep[];
  /** The pattern to remember. */
  remember: string[];
}

/** Bit idioms used in every lesson, shown once at the top. */
export const BIT_BASICS: { code: string; meaning: string }[] = [
  { code: "REG |= (1 << n);", meaning: "Set bit n to 1. Every other bit keeps its value." },
  { code: "REG &= ~(1 << n);", meaning: "Clear bit n to 0. ~ flips the mask, so every other bit is ANDed with 1 and kept." },
  { code: "REG &= ~(3U << p); REG |= (v << p);", meaning: "Write a 2-bit field at position p: clear both bits first, then set the new value. Without the clear, old 1s would stay." },
  { code: "if (REG & (1 << n))", meaning: "Test bit n. The result is 0 or (1 << n), not 0 or 1." },
  { code: "REG ^= (1 << n);", meaning: "Toggle bit n." },
  { code: "PERIPH->REG", meaning: "A register is a 32-bit memory location at base address + offset. GPIOB is at 0x40020400 and MODER has offset 0x00, so GPIOB->MODER lives at 0x40020400." },
];

const rcc = (bits: string) => ({
  name: "RCC->AHB1ENR",
  address: "0x40023830",
  what: "AHB1 peripheral clock enable register. One bit per peripheral on the AHB1 bus: 1 = clock on.",
  whyThis: `The GPIO ports are connected to the AHB1 bus (RM0410, system architecture), so their clock switches live in AHB1ENR. ${bits}`,
});

const AHB1_FIELDS = [
  { name: "GPIOAEN", hi: 0, lo: 0 }, { name: "GPIOBEN", hi: 1, lo: 1 }, { name: "GPIOCEN", hi: 2, lo: 2 }, { name: "GPIODEN", hi: 3, lo: 3 },
  { name: "DTCMRAMEN", hi: 20, lo: 20 },
];

const CLOCK_WHY = "At reset almost every peripheral's clock is switched off to save power. A peripheral without a clock is frozen: it ignores your writes and reads back zeros. So step one is always: switch on the clock of every peripheral you use.";
const CLOCK_MISTAKE = "Writing RCC->AHB1ENR = ... with = instead of |=. The reset value is 0x00100000: bit 20 keeps the DTCM RAM running. = clears it and every other clock someone else turned on.";

const moderStep = (port: string, pin: number, mode: 0 | 1 | 2 | 3, start: number, extra = ""): TheoryStep => {
  const p = pin * 2;
  const name = ["input", "output", "alternate function", "analog"][mode];
  return {
    title: `Make P${port}${pin} ${mode === 2 ? "an alternate function pin" : mode === 3 ? "an analog pin" : `an ${name}`}`,
    why: `Each pin can be an input, an output, connected to a peripheral (alternate function) or analog. The chip doesn't know which you want, so you choose with a 2-bit mode field. ${extra}`,
    register: {
      name: `GPIO${port}->MODER`,
      address: `0x${(0x40020000 + "ABCDEFG".indexOf(port) * 0x400).toString(16).toUpperCase()}`,
      what: "Mode register: 2 bits per pin. 00 input, 01 output, 10 alternate function, 11 analog.",
      whyThis: `Pin n uses bits 2n+1 and 2n, so P${port}${pin} uses bits ${p + 1}:${p}. That is why the code shifts by ${pin} × 2 = ${p}.`,
    },
    example: {
      reg: `GPIO${port}->MODER`,
      start,
      startNote: start ? "reset value (some pins start as debug pins)" : "reset value",
      ops: [
        { code: `&= ~(3U << ${p})`, op: "clear", v: 3 << p, note: `clear MODER${pin} to 00` },
        ...(mode ? [{ code: `|= (${mode}U << ${p})`, op: "or" as const, v: mode << p, note: `MODER${pin} = ${mode.toString(2).padStart(2, "0")} (${name})` }] : []),
      ],
      fields: [{ name: `MODER${pin}`, hi: p + 1, lo: p }],
    },
    code: `GPIO${port}->MODER &= ~(3U << ${p});\n${mode ? `GPIO${port}->MODER |=  (${mode}U << ${p});` : ""}`.trim(),
    mistake: mode === 0 || mode === 3 ? undefined : `Only doing |= (${mode}U << ${p}) without clearing first. If the field held 10 or 11, OR-ing gives 11 (analog) and the pin does nothing.`,
  };
};

export const THEORY: Record<string, Theory> = {
  "gpio-output": {
    terms: [
      { term: "Register", plain: "A 32-bit box in memory that controls hardware. Writing a number into it changes what the chip does; reading it tells you what the hardware is doing.", like: "A row of 32 light switches on a wall: each switch (bit) controls one thing.", why: "Everything in this course is done by writing registers." },
      { term: "Bit", plain: "One switch in a register: 0 or 1. Bits are numbered from 0 (rightmost) to 31.", why: "You will set, clear and test single bits all the time." },
      { term: "GPIO", plain: "General-purpose input/output: the block that controls the chip's pins. Ports are named A, B, C\u2026; each has 16 pins (PB0 = port B, pin 0).", why: "LD1 is connected to PB0." },
      { term: "Clock (enable)", plain: "The heartbeat signal a peripheral needs to work. Each peripheral has its own on/off switch in the RCC block.", like: "Plugging a device into the power socket before switching it on.", why: "GPIOB is unplugged after reset; we plug it in first." },
      { term: "RCC", plain: "Reset and clock control: the block that holds all the clock switches.", like: "The fuse box of the chip." },
      { term: "MODER", plain: "GPIO mode register: decides what each pin is (input, output, alternate function, analog).", why: "PB0 must become an output." },
      { term: "ODR", plain: "Output data register: the level each output pin drives, 1 = 3.3 V, 0 = 0 V.", why: "Bit 0 = 1 lights LD1." },
    ],
    bigPicture: [
      "Every pin belongs to a GPIO port (A, B, C…). A port is a small peripheral with its own registers: one says what each pin is (input, output…), one holds the level each output pin drives.",
      "On the Nucleo board the green LED LD1 is wired to pin PB0 through a resistor (UM1974). So to light LD1 the chip must drive PB0 to 3.3 V.",
      "Three things must be true: the GPIOB port is powered (clock on), PB0 is an output, and PB0's output bit is 1. The three steps below do exactly that, in that order.",
    ],
    chain: ["your code", "GPIOB->ODR bit 0", "PB0 output driver", "PB0 pin = 3.3 V", "LD1 lights"],
    steps: [
      {
        title: "Switch on the clock of GPIOB",
        why: CLOCK_WHY,
        register: rcc("GPIOB is bit 1 (GPIOA is bit 0, GPIOC bit 2…)."),
        example: { reg: "RCC->AHB1ENR", start: 0x00100000, startNote: "reset value: only DTCM RAM (bit 20) is on", ops: [{ code: "|= (1 << 1)", op: "or", v: 1 << 1, note: "GPIOBEN = 1" }], fields: AHB1_FIELDS },
        code: "RCC->AHB1ENR |= (1 << 1);",
        mistake: CLOCK_MISTAKE,
      },
      moderStep("B", 0, 1, 0x00000280, "We want PB0 to drive the LED, so: output."),
      {
        title: "Drive PB0 high",
        why: "An output pin drives whatever its bit in the output data register says: 1 = 3.3 V, 0 = 0 V.",
        register: { name: "GPIOB->ODR", address: "0x40020414", what: "Output data register: bit n is the level of pin n.", whyThis: "PB0 is pin 0, so bit 0." },
        example: { reg: "GPIOB->ODR", start: 0, ops: [{ code: "|= (1 << 0)", op: "or", v: 1, note: "PB0 = 1, LD1 on" }], fields: [{ name: "ODR0", hi: 0, lo: 0 }] },
        code: "GPIOB->ODR |= (1 << 0);",
        mistake: "Writing ODR before MODER: the bit is stored, but the pin is still an input, so nothing lights until the mode is output.",
      },
    ],
    remember: [
      "Every output pin, on any port: clock → MODER = 01 → ODR bit = 1.",
      "Pin n: MODER field at bit 2n, ODR bit n.",
      "Same recipe for LD2 (PB7) and LD3 (PB14): only the numbers change.",
    ],
  },

  blink: {
    terms: [
      { term: "BSRR", plain: "Bit set/reset register: write 1 to a low bit to switch that pin on, or to the matching high bit (pin + 16) to switch it off. Writing 0 does nothing.", like: "A remote with separate ON and OFF buttons for every pin, instead of one shared switch.", why: "Switches LD2 without touching other pins." },
      { term: "Delay", plain: "Making the program wait. delay_ms(250) waits 250 milliseconds.", why: "Without it the blink is too fast to see." },
      { term: "Read-modify-write", plain: "Reading a register, changing it, writing it back (what |=, &= and ^= do). It can lose changes if something else writes in between.", why: "BSRR avoids it." },
    ],
    bigPicture: [
      "Blinking is just: LED on, wait, LED off, wait, forever. The new tools are BSRR, a register made for switching pins, and a delay.",
      "BSRR (bit set/reset register) is write-only. Writing 1 to bit n (0–15) sets pin n. Writing 1 to bit n+16 clears pin n. Bits you write as 0 do nothing, so you never disturb other pins.",
      "Why not ODR ^= ...? That is a read-modify-write (read, change, write back). If an interrupt changes ODR between the read and the write, its change is lost. A BSRR write is a single step.",
    ],
    chain: ["BSRR write", "ODR bit 7 changes", "PB7 pin", "LD2 (blue)"],
    steps: [
      { title: "Clock for GPIOB", why: CLOCK_WHY, register: rcc("GPIOB is bit 1."), code: "RCC->AHB1ENR |= (1 << 1);", mistake: CLOCK_MISTAKE },
      moderStep("B", 7, 1, 0x00000280, "LD2 (blue) is on PB7."),
      {
        title: "LED on with BSRR",
        why: "Setting a pin through BSRR touches only that pin.",
        register: { name: "GPIOB->BSRR", address: "0x40020418", what: "Bit set/reset register. Bits 0–15: write 1 to set that pin. Bits 16–31: write 1 to reset pin (bit − 16).", whyThis: "BS7 (bit 7) sets PB7." },
        example: { reg: "GPIOB->BSRR", start: 0, startNote: "write-only, reads as 0", ops: [{ code: "= (1 << 7)", op: "set", v: 1 << 7, note: "BS7: ODR bit 7 becomes 1" }], fields: [{ name: "BS7", hi: 7, lo: 7 }, { name: "BR7", hi: 23, lo: 23 }] },
        code: "GPIOB->BSRR = (1 << 7);",
        mistake: "Using |= with BSRR. It is write-only, so reading it gives 0: |= works by luck but hides what is happening. Use =.",
      },
      {
        title: "LED off with BSRR",
        why: "Resetting uses the upper half: pin 7's reset bit is 7 + 16 = 23.",
        example: { reg: "GPIOB->BSRR", start: 0, ops: [{ code: "= (1 << (7 + 16))", op: "set", v: 1 << 23, note: "BR7: ODR bit 7 becomes 0" }], fields: [{ name: "BS7", hi: 7, lo: 7 }, { name: "BR7", hi: 23, lo: 23 }] },
        code: "GPIOB->BSRR = (1 << (7 + 16));",
      },
      {
        title: "Wait between changes",
        why: "The CPU runs millions of instructions per second. Without a pause, on and off would alternate far too fast to see.",
        math: ["delay_ms(250) waits 250 ms (SysTick counts milliseconds).", "250 ms on + 250 ms off = 500 ms per blink = 2 blinks per second."],
        code: "delay_ms(250);",
      },
    ],
    remember: ["BSRR = (1 << n) sets pin n; BSRR = (1 << (n + 16)) clears it.", "One write, no read: safe even with interrupts running."],
  },

  "button-polling": {
    terms: [
      { term: "Input pin", plain: "A pin that the chip only reads. Its voltage becomes a 1 or a 0.", why: "B1 is connected to PC13." },
      { term: "IDR", plain: "Input data register: the live level on each pin of a port.", like: "Looking at a window to see if the light outside is on.", why: "We read bit 13 to see the button." },
      { term: "Polling", plain: "Checking something again and again in a loop.", like: "Opening the door every few seconds to see if the postman came.", why: "Simple, but the CPU can't do anything else." },
      { term: "Mask", plain: "A number used with & to keep only the bits you care about, such as (1 << 13).", like: "A stencil that only lets one spot of paint through." },
    ],
    bigPicture: [
      "An input pin is sampled into the input data register (IDR) on every clock. Reading IDR tells you the voltage on the pin right now: 1 = high, 0 = low.",
      "On the Nucleo, the blue button B1 is on PC13. When pressed it connects PC13 to 3.3 V; when released a resistor pulls it to 0 V (UM1974). So pressed = 1.",
      "Polling means checking IDR again and again in the main loop and reacting each time. Simple, but the CPU can do nothing else (the interrupt lesson fixes that).",
    ],
    chain: ["B1 pressed", "PC13 = 3.3 V", "GPIOC->IDR bit 13 = 1", "your if()", "BSRR sets PB14", "LD3 (red)"],
    steps: [
      {
        title: "Clocks for GPIOB and GPIOC",
        why: `${CLOCK_WHY} We use two ports: B for the LED, C for the button.`,
        register: rcc("GPIOB is bit 1 and GPIOC bit 2, so both at once: (1 << 1) | (1 << 2) = 0x6."),
        example: { reg: "RCC->AHB1ENR", start: 0x00100000, ops: [{ code: "|= (1 << 1) | (1 << 2)", op: "or", v: 0x6, note: "GPIOBEN and GPIOCEN" }], fields: AHB1_FIELDS },
        code: "RCC->AHB1ENR |= (1 << 1) | (1 << 2);",
        mistake: CLOCK_MISTAKE,
      },
      moderStep("B", 14, 1, 0x00000280, "LD3 (red) is on PB14."),
      moderStep("C", 13, 0, 0, "PC13 is already an input after reset, but writing it makes the code say what it means, and protects you if something changed it."),
      {
        title: "Read the button",
        why: "IDR holds the live level of every pin of the port. Mask out bit 13 to look only at the button.",
        register: { name: "GPIOC->IDR", address: "0x40020810", what: "Input data register: bit n is the level on pin n. Read-only.", whyThis: "B1 is PC13, so bit 13." },
        example: { reg: "GPIOC->IDR", start: 0x2000, startNote: "B1 held down (other pins 0 here)", ops: [{ code: "& (1 << 13)", op: "test", v: 1 << 13, note: "result 0x2000, which is 'true'" }], fields: [{ name: "IDR13", hi: 13, lo: 13 }] },
        code: "if (GPIOC->IDR & (1 << 13)) { /* pressed */ }",
        mistake: "Writing if ((GPIOC->IDR & (1 << 13)) == 1). The AND gives 0x2000, not 1, so it is never equal. Test for non-zero.",
      },
      {
        title: "Switch the LED to match",
        why: "Pressed: set PB14. Released: reset PB14 (bit 14 + 16 = 30).",
        example: { reg: "GPIOB->BSRR", start: 0, ops: [{ code: "= (1 << 14)", op: "set", v: 1 << 14, note: "pressed: LD3 on" }, { code: "= (1 << 30)", op: "set", v: 1 << 30, note: "released: LD3 off" }], fields: [{ name: "BS14", hi: 14, lo: 14 }, { name: "BR14", hi: 30, lo: 30 }] },
        code: "if (GPIOC->IDR & (1 << 13)) GPIOB->BSRR = (1 << 14);\nelse                        GPIOB->BSRR = (1 << 30);",
      },
    ],
    remember: ["Input pin: clock → MODER = 00 → read IDR bit n with &.", "& gives 0 or the bit's value, never 1 (unless n = 0)."],
  },

  "exti-interrupt": {
    terms: [
      { term: "Interrupt", plain: "A hardware signal that pauses your main program, runs a special function (the handler), then resumes where it stopped.", like: "A doorbell: you don't keep checking the door, you go when it rings.", why: "Instead of polling the button." },
      { term: "Edge", plain: "The moment a signal changes: rising edge 0 \u2192 1, falling edge 1 \u2192 0.", why: "Pressing B1 is a rising edge." },
      { term: "EXTI", plain: "External interrupt controller: watches pins for edges. It has 16 lines, one per pin number.", why: "Line 13 watches pin 13." },
      { term: "SYSCFG", plain: "System configuration block. Among other things it chooses which port (A, B, C\u2026) feeds each EXTI line.", like: "A railway switch deciding which track reaches the station.", why: "Line 13 must come from port C." },
      { term: "NVIC", plain: "Nested vectored interrupt controller, inside the CPU core. It decides which interrupt requests the CPU accepts, and in which order.", like: "The receptionist who decides which visitors get through." },
      { term: "IRQ number / vector table", plain: "Each interrupt source has a number; the vector table is a list in flash with the address of the handler for each number.", like: "A phone directory: number 40 \u2192 call EXTI15_10_IRQHandler.", why: "EXTI lines 10\u201315 share IRQ 40." },
      { term: "Handler (ISR)", plain: "The function that runs when the interrupt fires. Its name must match the vector table exactly." },
      { term: "Pending flag", plain: "A bit that says 'this interrupt happened and hasn't been handled'. You must clear it in the handler.", like: "A missed-call notification you must dismiss." },
    ],
    bigPicture: [
      "With polling the CPU must keep asking 'is the button pressed?'. With an interrupt, the hardware watches the pin and stops the CPU only when something happens. The CPU jumps to your handler function, runs it, then goes back to what it was doing.",
      "The signal travels through four blocks, and each needs one setting: SYSCFG chooses which port feeds the EXTI line; EXTI detects the edge and raises a request; the NVIC (the CPU's interrupt controller) decides whether to accept it; the CPU looks up the handler in the vector table and runs it.",
      "EXTI has 16 lines, one per pin number: line 13 can watch PA13 or PB13 or PC13… but only one at a time. That choice is the SYSCFG step.",
    ],
    chain: ["B1 press", "PC13 rises", "SYSCFG: line 13 ← port C", "EXTI line 13: edge + unmask", "NVIC IRQ 40", "EXTI15_10_IRQHandler()"],
    steps: [
      {
        title: "Clocks: GPIOB, GPIOC and SYSCFG",
        why: `${CLOCK_WHY} SYSCFG matters here because the port-to-line selector lives in it. SYSCFG is on a different bus (APB2), so its switch is in a different register.`,
        register: { name: "RCC->APB2ENR", address: "0x40023844", what: "APB2 peripheral clock enable register.", whyThis: "SYSCFG sits on the APB2 bus; its enable bit is SYSCFGEN, bit 14." },
        example: { reg: "RCC->APB2ENR", start: 0, ops: [{ code: "|= (1 << 14)", op: "or", v: 1 << 14, note: "SYSCFGEN = 1" }], fields: [{ name: "SYSCFGEN", hi: 14, lo: 14 }] },
        code: "RCC->AHB1ENR |= (1 << 1) | (1 << 2);   // GPIOB, GPIOC\nRCC->APB2ENR |= (1 << 14);             // SYSCFG",
        mistake: "Forgetting SYSCFG's clock. The EXTICR write is ignored, line 13 keeps listening to port A, and pressing B1 does nothing.",
      },
      moderStep("B", 0, 1, 0x00000280, "LD1 on PB0 shows each interrupt."),
      {
        title: "Route PC13 to EXTI line 13",
        why: "Line 13 can come from any port's pin 13. You pick the port with a 4-bit number: A = 0, B = 1, C = 2, D = 3…",
        register: { name: "SYSCFG->EXTICR[3]", address: "0x40013814", what: "External interrupt configuration register 4: four 4-bit fields, for lines 12, 13, 14 and 15.", whyThis: "Four lines per register: line 13 ÷ 4 = register 3 (EXTICR[3]); its position inside is (13 mod 4) × 4 = bit 4. So bits 7:4." },
        example: { reg: "SYSCFG->EXTICR[3]", start: 0, startNote: "reset: every line takes port A", ops: [{ code: "&= ~(0xF << 4)", op: "clear", v: 0xf << 4, note: "clear EXTI13 field" }, { code: "|= (0x2 << 4)", op: "or", v: 0x2 << 4, note: "EXTI13 = 0010 = port C" }], fields: [{ name: "EXTI12", hi: 3, lo: 0 }, { name: "EXTI13", hi: 7, lo: 4 }, { name: "EXTI14", hi: 11, lo: 8 }, { name: "EXTI15", hi: 15, lo: 12 }] },
        code: "SYSCFG->EXTICR[3] &= ~(0xF << 4);\nSYSCFG->EXTICR[3] |=  (0x2 << 4);   // EXTI13 = port C",
      },
      {
        title: "Choose the edge",
        why: "Pressing B1 makes PC13 go 0 → 1: a rising edge. (Releasing is a falling edge; enable FTSR too if you want both.)",
        register: { name: "EXTI->RTSR", address: "0x40013C08", what: "Rising trigger selection: bit n = 1 means line n reacts to rising edges.", whyThis: "Line 13 → bit 13. FTSR (0x40013C0C) is the same for falling edges." },
        example: { reg: "EXTI->RTSR", start: 0, ops: [{ code: "|= (1 << 13)", op: "or", v: 1 << 13, note: "TR13: rising edge" }], fields: [{ name: "TR13", hi: 13, lo: 13 }] },
        code: "EXTI->RTSR |= (1 << 13);",
      },
      {
        title: "Unmask the line",
        why: "Even when an edge is seen, a masked line raises no interrupt. Unmasking lets line 13 talk to the NVIC.",
        register: { name: "EXTI->IMR", address: "0x40013C00", what: "Interrupt mask register: 1 = interrupt request allowed.", whyThis: "Line 13 → bit 13." },
        example: { reg: "EXTI->IMR", start: 0, ops: [{ code: "|= (1 << 13)", op: "or", v: 1 << 13, note: "MR13: not masked" }], fields: [{ name: "MR13", hi: 13, lo: 13 }] },
        code: "EXTI->IMR |= (1 << 13);",
      },
      {
        title: "Enable the interrupt in the NVIC",
        why: "EXTI only raises a request. The NVIC, inside the Cortex-M7 core, decides which requests may interrupt the CPU. Lines 10–15 share one request, EXTI15_10, number 40 in the vector table.",
        register: { name: "NVIC->ISER[1]", address: "0xE000E104", what: "Interrupt set-enable register: 32 interrupts per register, write 1 to enable.", whyThis: "IRQ 40: register 40 ÷ 32 = 1 (ISER[1]), bit 40 mod 32 = 8. NVIC_EnableIRQ(EXTI15_10_IRQn) does this write for you." },
        example: { reg: "NVIC->ISER[1]", start: 0, ops: [{ code: "= (1 << 8)", op: "set", v: 1 << 8, note: "IRQ 40 enabled" }], fields: [{ name: "IRQ40", hi: 8, lo: 8 }] },
        code: "NVIC_EnableIRQ(EXTI15_10_IRQn);",
      },
      {
        title: "Write the handler and clear the pending flag",
        why: "When the edge comes, EXTI sets bit 13 in its pending register and the CPU jumps to the function named in the vector table. You must clear the flag, or the CPU re-enters the handler forever.",
        register: { name: "EXTI->PR", address: "0x40013C14", what: "Pending register: bit n = 1 means line n saw its edge. Cleared by writing 1 (rc_w1).", whyThis: "Writing 1 clears, writing 0 does nothing, so EXTI->PR = (1 << 13) clears only line 13 without touching other lines." },
        example: { reg: "EXTI->PR", start: 1 << 13, startNote: "B1 was pressed: line 13 pending", ops: [{ code: "& (1 << 13)", op: "test", v: 1 << 13, note: "is it line 13? yes" }, { code: "= (1 << 13)", op: "clear", v: 1 << 13, note: "writing 1 to bit 13 clears the flag" }], fields: [{ name: "PR13", hi: 13, lo: 13 }] },
        code: "void EXTI15_10_IRQHandler(void)\n{\n  if (EXTI->PR & (1 << 13)) {\n    EXTI->PR = (1 << 13);     // clear: write 1\n    GPIOB->ODR ^= (1 << 0);   // toggle LD1\n  }\n}",
        mistake: "A typo in the handler name (such as EXTI13_IRQHandler). It is then just a normal function, and the vector table points to the default handler, so nothing happens.",
      },
    ],
    remember: ["Interrupt from a pin = SYSCFG (which port) → EXTI (edge + unmask) → NVIC (enable) → handler (clear PR).", "Line n: EXTICR[n / 4], field at (n % 4) × 4. IRQ k: ISER[k / 32], bit k % 32."],
  },

  "uart-hello": {
    terms: [
      { term: "UART / USART", plain: "A peripheral that sends and receives bytes one bit at a time over a wire.", like: "Morse code with a fixed speed.", why: "USART3 is connected to your PC through the ST-LINK." },
      { term: "Baud rate", plain: "Speed in bits per second. Both sides must use the same one: 115200 here.", like: "Two people agreeing to speak at the same speed." },
      { term: "TX / RX", plain: "Transmit (chip \u2192 PC) and receive (PC \u2192 chip) wires." },
      { term: "Alternate function (AF)", plain: "Giving a pin to a peripheral (USART, timer\u2026) instead of controlling it with ODR. AF0\u2013AF15 picks which peripheral.", like: "Lending a pin to someone else to drive.", why: "PD8 and PD9 go to USART3 with AF7." },
      { term: "BRR", plain: "Baud rate register: clock \u00f7 BRR = baud rate." },
      { term: "TDR / RDR", plain: "Transmit data register (write a byte to send) and receive data register (read the byte that arrived).", like: "Outbox and inbox." },
      { term: "TXE / RXNE", plain: "Status flags: TXE = 'outbox empty, you may write', RXNE = 'inbox not empty, a byte is waiting'." },
    ],
    bigPicture: [
      "UART sends bytes one bit at a time over a single wire. Each byte is a frame: a start bit (0), 8 data bits starting with the lowest, then a stop bit (1). Both sides must agree on the speed: 115200 bits per second here.",
      "USART3's TX and RX are wired to PD8 and PD9, which the Nucleo connects to the ST-LINK. The ST-LINK turns them into the 'virtual COM port' you open in a terminal (UM1974).",
      "Sending: wait until the transmit register is empty (TXE), then write a byte to TDR; the hardware shifts it out. Receiving: when a byte has arrived (RXNE), read RDR.",
    ],
    chain: ["your code writes TDR", "USART3 shifts bits", "PD8 (TX)", "ST-LINK", "USB COM port", "terminal"],
    steps: [
      {
        title: "Clocks: GPIOD and USART3",
        why: `${CLOCK_WHY} USART3 is on the APB1 bus, so its switch is in APB1ENR.`,
        register: { name: "RCC->APB1ENR", address: "0x40023840", what: "APB1 peripheral clock enable register.", whyThis: "USART3EN is bit 18. (GPIOD is AHB1ENR bit 3.)" },
        example: { reg: "RCC->APB1ENR", start: 0, ops: [{ code: "|= (1 << 18)", op: "or", v: 1 << 18, note: "USART3EN" }], fields: [{ name: "USART3EN", hi: 18, lo: 18 }] },
        code: "RCC->AHB1ENR |= (1 << 3);    // GPIOD\nRCC->APB1ENR |= (1 << 18);   // USART3",
      },
      {
        title: "Give PD8 and PD9 to a peripheral",
        why: "As outputs, the pins would follow ODR. We want USART3 to drive them, so mode 10 (alternate function) for both.",
        register: { name: "GPIOD->MODER", address: "0x40020C00", what: "Mode register, 2 bits per pin.", whyThis: "PD8 uses bits 17:16 and PD9 bits 19:18: four bits starting at 16. 10 10 in binary = 0xA." },
        example: { reg: "GPIOD->MODER", start: 0, ops: [{ code: "&= ~(0xF << 16)", op: "clear", v: 0xf << 16, note: "clear MODER8 and MODER9" }, { code: "|= (0xA << 16)", op: "or", v: 0xa << 16, note: "both = 10 (AF)" }], fields: [{ name: "MODER8", hi: 17, lo: 16 }, { name: "MODER9", hi: 19, lo: 18 }] },
        code: "GPIOD->MODER &= ~(0xF << 16);\nGPIOD->MODER |=  (0xA << 16);",
      },
      {
        title: "Pick which peripheral: AF7",
        why: "Each pin can connect to up to 16 peripherals (AF0–AF15). The datasheet's alternate function table says USART3_TX/RX on PD8/PD9 is AF7.",
        register: { name: "GPIOD->AFR[1]", address: "0x40020C24", what: "Alternate function high register: 4 bits per pin for pins 8–15.", whyThis: "AFR[0] covers pins 0–7, AFR[1] pins 8–15. PD8 → bits 3:0, PD9 → bits 7:4. 7 and 7 = 0x77." },
        example: { reg: "GPIOD->AFR[1]", start: 0, ops: [{ code: "&= ~0xFF", op: "clear", v: 0xff, note: "clear AFR8, AFR9" }, { code: "|= 0x77", op: "or", v: 0x77, note: "AF7 on both" }], fields: [{ name: "AFR8", hi: 3, lo: 0 }, { name: "AFR9", hi: 7, lo: 4 }] },
        code: "GPIOD->AFR[1] &= ~0xFF;\nGPIOD->AFR[1] |=  0x77;   // AF7 = USART3",
      },
      {
        title: "Set the speed",
        why: "The USART divides its clock to get the bit rate. After reset the chip runs on the 16 MHz internal oscillator (HSI), and APB1 runs at the same 16 MHz.",
        register: { name: "USART3->BRR", address: "0x4000480C", what: "Baud rate register: clock ÷ BRR = bits per second.", whyThis: "BRR = 16 000 000 ÷ 115 200 = 138.9 → 138 (C integer division). Actual speed 115 942 bit/s, 0.6 % fast: well within the ±2 % UART tolerates." },
        math: ["16 000 000 / 115 200 = 138.88", "16 000 000 / 138 = 115 942 bit/s (0.6 % off)", "one bit = 8.7 µs, one byte (10 bits with start and stop) ≈ 87 µs"],
        code: "USART3->BRR = 16000000 / 115200;",
      },
      {
        title: "Switch on transmitter, receiver and the USART",
        why: "Three separate switches: TE (transmit enable), RE (receive enable) and UE (USART enable, last).",
        register: { name: "USART3->CR1", address: "0x40004800", what: "Control register 1.", whyThis: "UE is bit 0, RE bit 2, TE bit 3." },
        example: { reg: "USART3->CR1", start: 0, ops: [{ code: "= (1 << 3) | (1 << 2) | (1 << 0)", op: "set", v: 0xd, note: "TE, RE, UE" }], fields: [{ name: "UE", hi: 0, lo: 0 }, { name: "RE", hi: 2, lo: 2 }, { name: "TE", hi: 3, lo: 3 }] },
        code: "USART3->CR1 = (1 << 3) | (1 << 2) | (1 << 0);",
      },
      {
        title: "Send a character",
        why: "Writing TDR while the previous byte is still waiting would overwrite it. TXE = 1 means TDR is free.",
        register: { name: "USART3->ISR / TDR", address: "0x4000481C / 0x40004828", what: "ISR holds status flags; TDR is where the next byte goes.", whyThis: "TXE is ISR bit 7. Writing TDR clears TXE until the byte moves into the shift register." },
        example: { reg: "USART3->TDR", start: 0, ops: [{ code: "= 'H'", op: "set", v: 0x48, note: "'H' = 0x48 = 0100 1000; sent as 0, 0001 0010, 1 (LSB first)" }], fields: [{ name: "TDR", hi: 7, lo: 0 }] },
        code: "while (!(USART3->ISR & (1 << 7))) { }   // wait for TXE\nUSART3->TDR = c;",
        mistake: "Writing TDR in a loop without waiting for TXE: most characters are overwritten and only a few arrive.",
      },
      {
        title: "Receive and echo",
        why: "RXNE (ISR bit 5) = 1 means a byte is waiting in RDR. Reading RDR clears RXNE.",
        code: "if (USART3->ISR & (1 << 5)) {   // RXNE\n  uart_putc(USART3->RDR);       // echo it back\n}",
        mistake: "Enter in a terminal sends only '\\r' (carriage return), which moves the cursor to the start of the line. Echo '\\r\\n' to get a new line.",
      },
    ],
    remember: ["UART = clocks → pins to AF (MODER 10) → AF number (AFR) → BRR = clock / baud → CR1 TE|RE|UE.", "Send: wait TXE, write TDR. Receive: wait RXNE, read RDR."],
  },

  "timer-interrupt": {
    diagram: "timer",
    terms: [
      { term: "Timer", plain: "A hardware counter that counts clock ticks on its own, without the CPU.", like: "A kitchen timer that runs while you do other things." },
      { term: "PSC (prescaler)", plain: "Divides the timer's input clock by PSC + 1 before counting. It slows the count down.", like: "A gearbox: the motor spins fast, the wheel turns slowly.", why: "16 MHz \u00f7 16000 = 1 kHz, one tick per millisecond." },
      { term: "CNT (counter)", plain: "The current count, going 0, 1, 2\u2026 on every slowed-down tick.", like: "The seconds hand." },
      { term: "ARR (auto-reload register)", plain: "The highest number the counter reaches before starting again from 0.", like: "The number of minutes on a clock face before it starts over.", why: "ARR = 499 \u2192 wraps every 500 ms." },
      { term: "Update event / UIF", plain: "When CNT wraps from ARR to 0, the timer sets the UIF flag (and can raise an interrupt).", like: "The alarm ringing every time the timer completes a round." },
    ],
    bigPicture: [
      "A timer is a hardware counter. The prescaler (PSC) divides the input clock; every divided tick adds 1 to the counter (CNT). When CNT reaches the auto-reload value (ARR) it wraps to 0 and raises an 'update event'.",
      "If you allow it, the update event raises an interrupt. Your handler runs on a precise beat while main() does other things, or nothing.",
      "Period = (PSC + 1) × (ARR + 1) ÷ clock. With the 16 MHz clock: PSC = 15999 gives 1 kHz ticks (1 ms), ARR = 499 gives an update every 500 ms.",
    ],
    chain: ["16 MHz clock", "PSC ÷16000 → 1 kHz", "CNT 0…499", "update event (UIF)", "NVIC IRQ 28", "TIM2_IRQHandler()"],
    steps: [
      {
        title: "Clocks: GPIOB and TIM2",
        why: `${CLOCK_WHY} TIM2 is on APB1.`,
        register: { name: "RCC->APB1ENR", address: "0x40023840", what: "APB1 peripheral clock enable register.", whyThis: "TIM2EN is bit 0." },
        example: { reg: "RCC->APB1ENR", start: 0, ops: [{ code: "|= (1 << 0)", op: "or", v: 1, note: "TIM2EN" }], fields: [{ name: "TIM2EN", hi: 0, lo: 0 }] },
        code: "RCC->AHB1ENR |= (1 << 1);   // GPIOB\nRCC->APB1ENR |= (1 << 0);   // TIM2",
      },
      moderStep("B", 0, 1, 0x00000280, "LD1 shows each update."),
      {
        title: "Slow the clock down: prescaler",
        why: "16 million ticks per second is too fast to count to 500 ms in a reasonable number. The prescaler divides by PSC + 1.",
        register: { name: "TIM2->PSC", address: "0x40000028", what: "Prescaler: counter clock = timer clock ÷ (PSC + 1).", whyThis: "We want 1 tick = 1 ms, so divide 16 000 000 by 16 000: PSC = 15 999." },
        math: ["16 000 000 / (15 999 + 1) = 1 000 ticks per second", "1 tick = 1 ms"],
        code: "TIM2->PSC = 16000 - 1;",
        mistake: "Writing PSC = 16000. The divider is PSC + 1, so that gives 16001 and the timing drifts slightly.",
      },
      {
        title: "How far to count: auto-reload",
        why: "The counter counts 0, 1, … ARR, then wraps. That is ARR + 1 ticks per period.",
        register: { name: "TIM2->ARR", address: "0x4000002C", what: "Auto-reload register: the value where the counter wraps.", whyThis: "500 ticks of 1 ms = 500 ms, so ARR = 499." },
        math: ["period = (PSC + 1) × (ARR + 1) / 16 MHz = 16 000 × 500 / 16 000 000 = 0.5 s"],
        code: "TIM2->ARR = 500 - 1;",
      },
      {
        title: "Load the prescaler now, then clear the flag",
        why: "PSC is buffered: a new value only takes effect at the next update. Writing UG (update generation) forces an update now. That update also sets UIF, which would fire the interrupt at once, so clear SR afterwards.",
        register: { name: "TIM2->EGR / SR", address: "0x40000014 / 0x40000010", what: "EGR triggers events by software; SR holds status flags.", whyThis: "UG is EGR bit 0; UIF is SR bit 0." },
        code: "TIM2->EGR = (1 << 0);   // UG\nTIM2->SR  = 0;          // clear UIF",
      },
      {
        title: "Ask for an interrupt on update",
        why: "By default an update only sets the UIF flag. UIE allows it to request an interrupt.",
        register: { name: "TIM2->DIER", address: "0x4000000C", what: "DMA/interrupt enable register.", whyThis: "UIE (update interrupt enable) is bit 0." },
        code: "TIM2->DIER |= (1 << 0);",
      },
      {
        title: "Enable TIM2 in the NVIC",
        why: "Same as for EXTI: the NVIC decides which requests reach the CPU. TIM2 is IRQ 28.",
        register: { name: "NVIC->ISER[0]", address: "0xE000E100", what: "Interrupt set-enable register 0 (IRQs 0–31).", whyThis: "IRQ 28 → ISER[0] bit 28." },
        example: { reg: "NVIC->ISER[0]", start: 0, ops: [{ code: "= (1 << 28)", op: "set", v: 1 << 28, note: "IRQ 28 = TIM2" }], fields: [{ name: "IRQ28", hi: 28, lo: 28 }] },
        code: "NVIC_EnableIRQ(TIM2_IRQn);",
      },
      {
        title: "Start counting",
        why: "Everything is set; CEN (counter enable) starts the counter. Do this last so it doesn't run half-configured.",
        register: { name: "TIM2->CR1", address: "0x40000000", what: "Control register 1.", whyThis: "CEN is bit 0." },
        code: "TIM2->CR1 |= (1 << 0);",
      },
      {
        title: "The handler: clear UIF by writing 0",
        why: "UIF stays 1 until you clear it. Timer flags are cleared by writing 0 (rc_w0), the opposite of EXTI->PR.",
        example: { reg: "TIM2->SR", start: 1, startNote: "update happened: UIF = 1", ops: [{ code: "&= ~(1U << 0)", op: "clear", v: 1, note: "UIF = 0" }], fields: [{ name: "UIF", hi: 0, lo: 0 }] },
        code: "void TIM2_IRQHandler(void)\n{\n  if (TIM2->SR & (1 << 0)) {\n    TIM2->SR &= ~(1U << 0);\n    GPIOB->ODR ^= (1 << 0);\n  }\n}",
        mistake: "Clearing UIF by writing 1 (as with EXTI). For timers that does nothing, and the handler runs non-stop.",
      },
    ],
    remember: ["period = (PSC + 1)(ARR + 1) / f_clock.", "Timer interrupt = PSC, ARR → UG → DIER.UIE → NVIC → CR1.CEN; handler clears SR.UIF with 0."],
  },

  "pwm-dimming": {
    diagram: "pwm",
    terms: [
      { term: "PWM (pulse-width modulation)", plain: "Switching a pin on and off very fast and changing how long it stays on. The device (or your eye) only feels the average.", like: "Flicking a light switch faster than the eye can see: on 25 % of the time looks like 25 % brightness.", why: "Dimming LD1 without a dimmer." },
      { term: "Duty cycle", plain: "The share of each period the signal is on: 25 % duty = on for a quarter of the time." },
      { term: "PSC (prescaler)", plain: "Divides the 16 MHz clock by PSC + 1 so the counter runs at a useful speed.", like: "A gearbox between a fast motor and a slow wheel.", why: "PSC = 15 \u2192 1 MHz: one count per microsecond." },
      { term: "ARR (auto-reload register)", plain: "The top value of the count. The counter runs 0 \u2026 ARR and starts again; that is one PWM period. It sets the PWM frequency.", like: "The length of a running track: one lap = one period.", why: "ARR = 999 \u2192 1000 counts = 1 ms \u2192 1 kHz." },
      { term: "CCR (capture/compare register)", plain: "The switching point inside each period. In PWM mode 1 the output is ON while the count is below CCR and OFF above it. It sets the duty cycle.", like: "A mark on the running track: lights on before the mark, off after it.", why: "CCR3 = 250 of 1000 \u2192 25 % brightness." },
      { term: "Channel", plain: "Each timer has 4 outputs (channels), each with its own CCR. The timer's count is shared." },
    ],
    bigPicture: [
      "PWM switches a pin on and off so fast (here 1000 times a second) that your eye only sees the average. On 25 % of the time looks like a dim LED.",
      "The timer does it alone. The counter runs 0…ARR. In PWM mode 1 the output is high while CNT < CCR and low from CCR to ARR. So duty cycle = CCR ÷ (ARR + 1).",
      "Only certain pins can carry a timer's output. PB0 can be TIM3 channel 3 when set to alternate function 2 (datasheet table).",
    ],
    chain: ["16 MHz", "PSC → 1 MHz", "CNT 0…999", "compare with CCR3 = 250", "OC3 high 25 % of the time", "PB0 (AF2)", "LD1 dim"],
    steps: [
      {
        title: "Clocks: GPIOB and TIM3",
        why: `${CLOCK_WHY} TIM3 is on APB1.`,
        register: { name: "RCC->APB1ENR", address: "0x40023840", what: "APB1 peripheral clock enable register.", whyThis: "TIM3EN is bit 1." },
        code: "RCC->AHB1ENR |= (1 << 1);\nRCC->APB1ENR |= (1 << 1);",
      },
      moderStep("B", 0, 2, 0x00000280, "The timer, not ODR, must drive PB0."),
      {
        title: "Connect PB0 to TIM3: AF2",
        why: "The datasheet lists TIM3_CH3 on PB0 as AF2.",
        register: { name: "GPIOB->AFR[0]", address: "0x40020420", what: "Alternate function low register: 4 bits per pin for pins 0–7.", whyThis: "PB0 → bits 3:0." },
        example: { reg: "GPIOB->AFR[0]", start: 0, ops: [{ code: "&= ~0xFU", op: "clear", v: 0xf, note: "clear AFR0" }, { code: "|= 2U", op: "or", v: 2, note: "AF2 = TIM3" }], fields: [{ name: "AFR0", hi: 3, lo: 0 }] },
        code: "GPIOB->AFR[0] = (GPIOB->AFR[0] & ~0xFU) | 2U;",
      },
      {
        title: "PWM frequency: PSC and ARR",
        why: "Fast enough not to flicker (above ~100 Hz), with a round number of steps for the duty cycle.",
        math: ["PSC = 15: 16 MHz / 16 = 1 MHz count (1 µs per tick)", "ARR = 999: 1000 ticks per period = 1 ms → 1 kHz PWM", "1000 steps: CCR = 250 means 25.0 %"],
        code: "TIM3->PSC = 16 - 1;\nTIM3->ARR = 1000 - 1;",
      },
      {
        title: "Put channel 3 in PWM mode 1",
        why: "Each channel has an output-compare mode field. 110 = PWM mode 1 (high while CNT < CCR). The preload bit makes a new CCR take effect at the next period, so changing brightness never glitches.",
        register: { name: "TIM3->CCMR2", address: "0x4000041C", what: "Capture/compare mode register 2: settings for channels 3 and 4 (CCMR1 has channels 1 and 2).", whyThis: "OC3M is bits 6:4, OC3PE is bit 3." },
        example: { reg: "TIM3->CCMR2", start: 0, ops: [{ code: "&= ~(7U << 4)", op: "clear", v: 7 << 4, note: "clear OC3M" }, { code: "|= (6U << 4) | (1U << 3)", op: "or", v: (6 << 4) | (1 << 3), note: "OC3M = 110, OC3PE = 1" }], fields: [{ name: "OC3PE", hi: 3, lo: 3 }, { name: "OC3M", hi: 6, lo: 4 }] },
        code: "TIM3->CCMR2 &= ~(7U << 4);\nTIM3->CCMR2 |= (6U << 4) | (1U << 3);",
      },
      {
        title: "Set the duty cycle",
        why: "The compare value decides where in each period the output switches off.",
        register: { name: "TIM3->CCR3", address: "0x4000043C", what: "Capture/compare register for channel 3.", whyThis: "250 / 1000 = 25 % duty." },
        code: "TIM3->CCR3 = 250;",
      },
      {
        title: "Connect the channel to the pin",
        why: "The channel computes its output internally, but it only reaches the pin when its output enable is set.",
        register: { name: "TIM3->CCER", address: "0x40000420", what: "Capture/compare enable register: 4 bits per channel.", whyThis: "CC3E (channel 3 output enable) is bit 8." },
        example: { reg: "TIM3->CCER", start: 0, ops: [{ code: "|= (1 << 8)", op: "or", v: 1 << 8, note: "CC3E" }], fields: [{ name: "CC3E", hi: 8, lo: 8 }] },
        code: "TIM3->CCER |= (1 << 8);",
      },
      {
        title: "Load and start",
        why: "UG copies the buffered PSC, ARR and CCR3 into the active registers; CEN starts the counter.",
        code: "TIM3->EGR = (1 << 0);\nTIM3->CR1 |= (1 << 0);",
        mistake: "Forgetting CCER or the AF setting: the timer runs (CNT changes in the register view) but the LED stays off.",
      },
    ],
    remember: ["duty = CCR / (ARR + 1); frequency = clock / ((PSC + 1)(ARR + 1)).", "Timer output on a pin = MODER 10 + AFR number + CCMR mode + CCER enable."],
  },

  "adc-read": {
    terms: [
      { term: "ADC", plain: "Analog-to-digital converter: turns a voltage into a number.", like: "A ruler for voltage." },
      { term: "Resolution", plain: "How many steps the ADC has. 12 bits = 4096 steps: 0 V \u2192 0, 3.3 V \u2192 4095." },
      { term: "Channel", plain: "An ADC input. Each analog-capable pin is wired to a fixed channel; PA3 = channel 3." },
      { term: "Sample time", plain: "How long the ADC lets its input capacitor charge before measuring. Longer = more accurate.", like: "Letting a thermometer settle before reading it." },
      { term: "EOC", plain: "End of conversion flag: the result is ready in DR." },
    ],
    bigPicture: [
      "The ADC (analog-to-digital converter) measures a voltage and gives a number. It is 12-bit: 0 V → 0, 3.3 V → 4095. value = V ÷ 3.3 × 4095.",
      "A conversion has two phases: sampling (a tiny capacitor charges to the pin's voltage) and converting (the ADC compares it 12 times). Longer sampling = more accurate.",
      "Which pin goes to which ADC input is fixed in silicon: PA3 (Arduino header A0) is ADC1 channel 3 (datasheet).",
    ],
    chain: ["voltage on PA3", "analog mode pin", "ADC1 channel 3", "sample + convert", "DR = 0…4095", "your if()", "LEDs"],
    steps: [
      {
        title: "Clocks: GPIOA, GPIOB and ADC1",
        why: `${CLOCK_WHY} ADC1 is on APB2.`,
        register: { name: "RCC->APB2ENR", address: "0x40023844", what: "APB2 peripheral clock enable register.", whyThis: "ADC1EN is bit 8." },
        example: { reg: "RCC->APB2ENR", start: 0, ops: [{ code: "|= (1 << 8)", op: "or", v: 1 << 8, note: "ADC1EN" }], fields: [{ name: "ADC1EN", hi: 8, lo: 8 }] },
        code: "RCC->AHB1ENR |= (1 << 0) | (1 << 1);\nRCC->APB2ENR |= (1 << 8);",
      },
      moderStep("A", 3, 3, 0xa8000000, "Analog mode disconnects the digital input circuit, which would otherwise disturb the measurement."),
      {
        title: "Tell the ADC what to convert",
        why: "The ADC can convert a list (sequence) of channels. We want a list of one: channel 3.",
        register: { name: "ADC1->SQR1 / SQR3", address: "0x4001202C / 0x40012034", what: "Regular sequence registers. SQR1 bits 23:20 (L) = length − 1; SQR3 bits 4:0 = first channel.", whyThis: "L = 0 means 1 conversion; SQ1 = 3 means channel 3." },
        example: { reg: "ADC1->SQR3", start: 0, ops: [{ code: "= 3", op: "set", v: 3, note: "SQ1 = channel 3" }], fields: [{ name: "SQ1", hi: 4, lo: 0 }] },
        code: "ADC1->SQR1 = 0;   // 1 conversion\nADC1->SQR3 = 3;   // channel 3 = PA3",
      },
      {
        title: "Give it time to sample",
        why: "The shortest sample time (3 ADC cycles) is too short for a knob with a big resistance. 84 cycles is safe.",
        register: { name: "ADC1->SMPR2", address: "0x40012010", what: "Sample time register 2: 3 bits per channel for channels 0–9.", whyThis: "Channel 3 → bits 11:9 (3 × 3 = 9). Code 100 = 84 cycles." },
        example: { reg: "ADC1->SMPR2", start: 0, ops: [{ code: "|= (4U << 9)", op: "or", v: 4 << 9, note: "SMP3 = 100 (84 cycles)" }], fields: [{ name: "SMP3", hi: 11, lo: 9 }] },
        code: "ADC1->SMPR2 |= (4U << (3 * 3));",
      },
      {
        title: "Power the ADC on",
        why: "The ADC is off after reset even with its clock on, to save power.",
        register: { name: "ADC1->CR2", address: "0x40012008", what: "Control register 2.", whyThis: "ADON is bit 0. SWSTART (bit 30) starts a conversion." },
        code: "ADC1->CR2 |= (1 << 0);   // ADON",
      },
      {
        title: "Start, wait, read",
        why: "SWSTART begins one conversion. EOC (end of conversion) in SR tells you it finished. Reading DR gives the value and clears EOC.",
        register: { name: "ADC1->SR / DR", address: "0x40012000 / 0x4001204C", what: "SR: status flags; DR: the result.", whyThis: "EOC is SR bit 1." },
        math: ["1.65 V → 1.65 / 3.3 × 4095 ≈ 2047", "value > 1000 ≈ 0.8 V, > 2000 ≈ 1.6 V, > 3000 ≈ 2.4 V"],
        code: "ADC1->CR2 |= (1 << 30);              // SWSTART\nwhile (!(ADC1->SR & (1 << 1))) { }   // EOC\nuint32_t value = ADC1->DR;",
        mistake: "Reading DR without waiting for EOC: you get the previous result (or 0 the first time).",
      },
    ],
    remember: ["ADC = clock → pin analog (MODER 11) → sequence (SQR) → sample time (SMPR) → ADON → SWSTART, wait EOC, read DR.", "value = V / 3.3 × 4095 (12 bits)."],
  },

  "i2c-temperature": {
    terms: [
      { term: "I2C", plain: "A two-wire bus (SCL clock, SDA data) shared by many devices, each with its own 7-bit address.", like: "A party line: everyone shares the wire, you call someone by name." },
      { term: "Address", plain: "The 7-bit number a device answers to; the sensor here is 0x48." },
      { term: "Open-drain + pull-up", plain: "Pins only pull the line low; a resistor pulls it high when nobody pulls. Two devices can never short each other.", like: "A rope everyone can pull down, with a spring pulling it back up." },
      { term: "START / STOP / ACK", plain: "START: the master takes the bus. ACK: the receiver says 'got it' after each byte. STOP: the master releases the bus." },
      { term: "Register pointer", plain: "The sensor's own register number you write first, so it knows what to send back." },
    ],
    bigPicture: [
      "I2C uses two shared wires: SCL (clock) and SDA (data). Many devices can share them; each has a 7-bit address. The temperature sensor here is at 0x48.",
      "Devices never drive the lines high, only pull them low (open-drain). Pull-up resistors make the line high when nobody pulls. That is why two devices can never short each other.",
      "A read from a sensor register is two transactions: write the register number (the 'pointer'), then a repeated START and read the bytes. On the F7 you describe each transaction in CR2 (address, byte count, direction) and the hardware drives the bus.",
    ],
    chain: ["CR2: address + count + START", "I2C1 drives SCL/SDA", "PB8/PB9 (open-drain + pull-ups)", "sensor 0x48 answers", "RXDR bytes", "temperature"],
    steps: [
      {
        title: "Clocks: GPIOB and I2C1",
        why: `${CLOCK_WHY} I2C1 is on APB1.`,
        register: { name: "RCC->APB1ENR", address: "0x40023840", what: "APB1 peripheral clock enable register.", whyThis: "I2C1EN is bit 21." },
        code: "RCC->AHB1ENR |= (1 << 1);\nRCC->APB1ENR |= (1 << 21);",
      },
      {
        title: "PB8 (SCL) and PB9 (SDA): alternate function, open-drain, pull-ups",
        why: "The I2C peripheral must drive the pins (AF), they must only pull low (open-drain), and something must pull them high (pull-ups).",
        register: { name: "GPIOB->MODER / OTYPER / PUPDR", address: "0x40020400 / 0x40020404 / 0x4002040C", what: "Mode, output type (1 = open-drain), pull-up/pull-down (01 = pull-up).", whyThis: "Pins 8 and 9: MODER bits 19:16 = 1010 (0xA), OTYPER bits 8 and 9, PUPDR bits 19:16 = 0101 (0x5)." },
        example: { reg: "GPIOB->OTYPER", start: 0, ops: [{ code: "|= (1 << 8) | (1 << 9)", op: "or", v: 0x300, note: "open-drain on PB8, PB9" }], fields: [{ name: "OT8", hi: 8, lo: 8 }, { name: "OT9", hi: 9, lo: 9 }] },
        code: "GPIOB->MODER  = (GPIOB->MODER & ~(0xFU << 16)) | (0xAU << 16);\nGPIOB->OTYPER |= (1 << 8) | (1 << 9);\nGPIOB->PUPDR  = (GPIOB->PUPDR & ~(0xFU << 16)) | (0x5U << 16);",
        mistake: "Push-pull instead of open-drain: when the sensor answers 0 while the chip drives 1, the line fights itself and data is garbage.",
      },
      {
        title: "Connect them to I2C1: AF4",
        why: "The datasheet lists I2C1_SCL/SDA on PB8/PB9 as AF4.",
        register: { name: "GPIOB->AFR[1]", address: "0x40020424", what: "Alternate function high register (pins 8–15).", whyThis: "PB8 → bits 3:0, PB9 → bits 7:4, both 4 → 0x44." },
        example: { reg: "GPIOB->AFR[1]", start: 0, ops: [{ code: "&= ~0xFFU", op: "clear", v: 0xff }, { code: "|= 0x44U", op: "or", v: 0x44, note: "AF4 on both" }], fields: [{ name: "AFR8", hi: 3, lo: 0 }, { name: "AFR9", hi: 7, lo: 4 }] },
        code: "GPIOB->AFR[1] = (GPIOB->AFR[1] & ~0xFFU) | 0x44U;",
      },
      {
        title: "Bus speed and enable",
        why: "TIMINGR sets the SCL high and low times and the data setup/hold delays. The value for 100 kHz at a 16 MHz clock comes from ST's timing tool (STM32CubeMX); you rarely compute it by hand.",
        register: { name: "I2C1->TIMINGR / CR1", address: "0x40005410 / 0x40005400", what: "Timing register; control register 1 (PE = peripheral enable, bit 0).", whyThis: "0x00303D5B = PRESC 0, SCLDEL 3, SDADEL 0, SCLH 0x3D, SCLL 0x5B → about 100 kHz." },
        code: "I2C1->TIMINGR = 0x00303D5B;\nI2C1->CR1 |= (1 << 0);   // PE",
      },
      {
        title: "Write the register pointer (0x00)",
        why: "Tell the sensor which of its registers we want: 0 = temperature. One byte, write direction.",
        register: { name: "I2C1->CR2", address: "0x40005404", what: "Describes the next transfer: SADD (bits 7:1 = address), RD_WRN (bit 10, 1 = read), START (bit 13), NBYTES (bits 23:16), AUTOEND (bit 25).", whyThis: "The 7-bit address goes in bits 7:1, so shift it left by 1: 0x48 << 1 = 0x90." },
        example: { reg: "I2C1->CR2", start: 0, ops: [{ code: "= (0x48 << 1) | (1 << 16) | (1 << 13)", op: "set", v: (0x48 << 1) | (1 << 16) | (1 << 13), note: "address 0x48, 1 byte, write, START" }], fields: [{ name: "SADD", hi: 7, lo: 1 }, { name: "RD_WRN", hi: 10, lo: 10 }, { name: "START", hi: 13, lo: 13 }, { name: "NBYTES", hi: 23, lo: 16 }, { name: "AUTOEND", hi: 25, lo: 25 }] },
        code: "I2C1->CR2 = (SENSOR << 1) | (1 << 16) | (1 << 13);\nwhile (!(I2C1->ISR & (1 << 1))) { }   // TXIS: ready for a byte\nI2C1->TXDR = 0x00;\nwhile (!(I2C1->ISR & (1 << 6))) { }   // TC: transfer complete",
      },
      {
        title: "Read two bytes, then STOP",
        why: "A repeated START in read direction. AUTOEND sends STOP by itself after the last byte. Each byte arrives in RXDR (RXNE, ISR bit 2).",
        example: { reg: "I2C1->CR2", start: 0, ops: [{ code: "= 0x90 | (1 << 10) | (2 << 16) | (1 << 25) | (1 << 13)", op: "set", v: 0x90 | (1 << 10) | (2 << 16) | (1 << 25) | (1 << 13), note: "read, 2 bytes, AUTOEND, START" }], fields: [{ name: "SADD", hi: 7, lo: 1 }, { name: "RD_WRN", hi: 10, lo: 10 }, { name: "START", hi: 13, lo: 13 }, { name: "NBYTES", hi: 23, lo: 16 }, { name: "AUTOEND", hi: 25, lo: 25 }] },
        math: ["first byte = whole degrees (for example 24 → 24 °C)", "second byte bit 7 = half a degree"],
        code: "I2C1->CR2 = (SENSOR << 1) | (1 << 10) | (2 << 16) | (1 << 25) | (1 << 13);\nwhile (!(I2C1->ISR & (1 << 2))) { }  uint8_t msb = I2C1->RXDR;\nwhile (!(I2C1->ISR & (1 << 2))) { }  uint8_t lsb = I2C1->RXDR;\nwhile (!(I2C1->ISR & (1 << 5))) { }  I2C1->ICR = (1 << 5);   // STOPF",
        mistake: "Putting the address unshifted (0x48 instead of 0x90) in SADD: the chip calls address 0x24, nobody answers (NACK).",
      },
    ],
    remember: ["I2C pins: AF + open-drain + pull-ups.", "F7 I2C: describe the transfer in CR2 (address << 1, NBYTES, RD_WRN, START), then feed TXDR on TXIS / read RXDR on RXNE."],
  },

  "spi-who-am-i": {
    terms: [
      { term: "SPI", plain: "A fast 4-wire bus: SCK (clock), MOSI (master out), MISO (master in), CS (chip select)." },
      { term: "Master / slave", plain: "The master (our chip) makes the clock; the slave (sensor) answers." },
      { term: "Chip select (CS)", plain: "A line you pull low to talk to one particular device.", like: "Calling someone's name before talking to them." },
      { term: "Full duplex", plain: "Every clock sends one bit and receives one bit at the same time; sending a byte always brings one back.", like: "Swapping letters: you only get one by handing one over." },
      { term: "WHO_AM_I", plain: "A sensor register with a fixed ID number, used to check that the sensor answers." },
    ],
    bigPicture: [
      "SPI uses four wires: SCK (clock, from the master), MOSI (master out), MISO (master in) and CS (chip select, low = 'talking to you').",
      "Every clock moves one bit out on MOSI and one bit in on MISO at the same time. So every byte sent is also a byte received: SPI is an exchange.",
      "To read a sensor register: pull CS low, send the register address with bit 7 set (= read), send a dummy byte to clock the answer in, pull CS high. WHO_AM_I (register 0x0F) answers a fixed ID, here 0x33.",
    ],
    chain: ["CS low (PD14)", "DR write 0x8F", "SCK clocks 8 bits", "dummy 0xFF", "sensor shifts 0x33 on MISO", "DR read", "CS high"],
    steps: [
      {
        title: "Clocks: GPIOA, GPIOB, GPIOD and SPI1",
        why: `${CLOCK_WHY} SPI1 is on APB2.`,
        register: { name: "RCC->APB2ENR", address: "0x40023844", what: "APB2 peripheral clock enable register.", whyThis: "SPI1EN is bit 12." },
        code: "RCC->AHB1ENR |= (1 << 0) | (1 << 1) | (1 << 3);\nRCC->APB2ENR |= (1 << 12);",
      },
      {
        title: "PA5 (SCK), PA6 (MISO), PA7 (MOSI) to SPI1: AF5",
        why: "SPI1 must drive these pins. The datasheet lists SPI1 on PA5–PA7 as AF5.",
        register: { name: "GPIOA->MODER / AFR[0]", address: "0x40020000 / 0x40020020", what: "Mode (10 = AF) and alternate function low (4 bits per pin, pins 0–7).", whyThis: "MODER bits 15:10 = 10 10 10 (0x2A << 10). AFR[0] fields for pins 5, 6, 7 are bits 23:20, 27:24, 31:28 → 0x555 << 20." },
        example: { reg: "GPIOA->AFR[0]", start: 0, ops: [{ code: "&= ~0xFFF00000U", op: "clear", v: 0xfff00000 }, { code: "|= 0x55500000U", op: "or", v: 0x55500000, note: "AF5 on PA5, PA6, PA7" }], fields: [{ name: "AFR5", hi: 23, lo: 20 }, { name: "AFR6", hi: 27, lo: 24 }, { name: "AFR7", hi: 31, lo: 28 }] },
        code: "GPIOA->MODER  = (GPIOA->MODER & ~(0x3FU << 10)) | (0x2AU << 10);\nGPIOA->AFR[0] = (GPIOA->AFR[0] & ~0xFFF00000U) | 0x55500000U;",
      },
      {
        title: "Chip select on PD14, idle high",
        why: "CS is a plain output you drive yourself. High = sensor ignores the bus. Set it high before enabling SPI.",
        code: "GPIOD->MODER = (GPIOD->MODER & ~(3U << 28)) | (1U << 28);\nGPIOD->BSRR  = (1 << 14);   // CS high",
      },
      {
        title: "Configure SPI1 as master",
        why: "MSTR makes the chip generate the clock. SSM + SSI: we drive CS by hand, so tell SPI1 its own slave-select input is permanently 'not selected' (else it thinks another master took over: MODF error). BR sets the clock divider.",
        register: { name: "SPI1->CR1", address: "0x40013000", what: "Control register 1: MSTR bit 2, BR bits 5:3, SPE bit 6, SSI bit 8, SSM bit 9.", whyThis: "BR = 011 → clock / 16 = 1 MHz. Many sensors allow up to 10 MHz, so this is safely slow." },
        example: { reg: "SPI1->CR1", start: 0, ops: [{ code: "= (1 << 2) | (1 << 9) | (1 << 8) | (3U << 3)", op: "set", v: (1 << 2) | (1 << 9) | (1 << 8) | (3 << 3), note: "MSTR, SSM, SSI, BR = 011" }, { code: "|= (1 << 6)", op: "or", v: 1 << 6, note: "SPE: enable last" }], fields: [{ name: "MSTR", hi: 2, lo: 2 }, { name: "BR", hi: 5, lo: 3 }, { name: "SPE", hi: 6, lo: 6 }, { name: "SSI", hi: 8, lo: 8 }, { name: "SSM", hi: 9, lo: 9 }] },
        code: "SPI1->CR1 = (1 << 2) | (1 << 9) | (1 << 8) | (3U << 3);\nSPI1->CR2 = (7U << 8) | (1 << 12);   // 8-bit frames, FRXTH\nSPI1->CR1 |= (1 << 6);               // SPE",
        mistake: "SSM without SSI: the mode-fault flag (MODF) clears MSTR and SPI silently stops being a master.",
      },
      {
        title: "Exchange one byte",
        why: "Wait until TXE (SR bit 1) says there is room, write the byte, wait for RXNE (SR bit 0), read the byte that came in. The DR access must be 8-bit: a 32-bit write would send two frames.",
        register: { name: "SPI1->SR / DR", address: "0x40013008 / 0x4001300C", what: "Status register and data register.", whyThis: "With 8-bit frames, write and read DR as a byte: *(volatile uint8_t *)&SPI1->DR." },
        code: "while (!(SPI1->SR & (1 << 1))) { }        // TXE\n*(volatile uint8_t *)&SPI1->DR = b;\nwhile (!(SPI1->SR & (1 << 0))) { }        // RXNE\nreturn *(volatile uint8_t *)&SPI1->DR;",
      },
      {
        title: "Read WHO_AM_I",
        why: "Bit 7 of the first byte = read. 0x80 | 0x0F = 0x8F. Then send anything (0xFF) to clock the answer in.",
        math: ["0x80 | 0x0F = 1000 0000 | 0000 1111 = 1000 1111 = 0x8F", "expected answer 0x33 = 0011 0011"],
        code: "GPIOD->BSRR = (1 << 30);        // CS low\nspi_xfer(0x80 | 0x0F);\nuint8_t id = spi_xfer(0xFF);\nGPIOD->BSRR = (1 << 14);        // CS high",
        mistake: "Forgetting the dummy byte: the master only gets the answer while it clocks, so reading without sending returns the byte received during the address (garbage).",
      },
    ],
    remember: ["SPI = an exchange: send a byte, get a byte.", "Read register r: CS low → send 0x80 | r → send 0xFF and keep what comes back → CS high."],
  },

  "full-speed-clock": {
    terms: [
      { term: "Clock", plain: "A steady on/off signal. Every tick lets the CPU and each peripheral do one more step of work.", like: "The beat a band plays to: faster beat, more notes per second.", why: "Everything that measures time (baud rate, timer periods, ADC speed) is counted in clock ticks." },
      { term: "HSI", plain: "High-Speed Internal oscillator: a 16 MHz clock made inside the chip. The chip starts on it after every reset.", like: "The built-in speaker on a laptop: always there, good enough, not the best." },
      { term: "HSE", plain: "High-Speed External clock: a more accurate clock from outside the chip. On the Nucleo it is 8 MHz, made by the ST-LINK chip.", like: "Plugging in a proper metronome instead of counting in your head." },
      { term: "HSE bypass (HSEBYP)", plain: "Tells the chip that HSE is already a finished clock signal, not a crystal it has to make swing.", why: "The Nucleo has no crystal there, so without HSEBYP the HSE never becomes ready." },
      { term: "PLL", plain: "Phase-Locked Loop: a circuit that turns a slow, clean clock into a fast one.", like: "A bicycle gear: the same pedalling turns the wheel much faster.", why: "No crystal runs at 216 MHz. The PLL makes 216 MHz from 8 MHz." },
      { term: "M, N, P", plain: "The PLL's three settings. Divide by M (down to about 2 MHz), multiply by N (the VCO, 100 to 432 MHz), divide by P (the final speed).", why: "8 MHz / 4 = 2 MHz, x 216 = 432 MHz, / 2 = 216 MHz." },
      { term: "VCO", plain: "The PLL's internal fast oscillator. Its speed must stay between 100 and 432 MHz or the PLL can't lock." },
      { term: "SYSCLK, HCLK", plain: "SYSCLK is the clock the switch picks (HSI, HSE or PLL). HCLK is SYSCLK after the AHB divider: the speed of the CPU, memory and DMA." },
      { term: "APB1, APB2 (PCLK1, PCLK2)", plain: "Two slower buses that the peripherals hang on. APB1 may run at most 54 MHz, APB2 at most 108 MHz.", like: "Side roads off a motorway: they have lower speed limits.", why: "USART3, I2C1 and TIM2-4 are on APB1, so their timing comes from 54 MHz at full speed." },
      { term: "Timer clock x2", plain: "When an APB bus is divided, its timers get twice the bus clock.", why: "APB1 = 54 MHz, so TIM2 counts at 108 MHz." },
      { term: "Flash wait states (LATENCY)", plain: "Flash memory can't answer as fast as the CPU asks. Each wait state gives it one more clock tick per read.", like: "Giving a slow librarian extra seconds to fetch each book.", why: "216 MHz needs 7 wait states. Too few and the CPU reads garbage and crashes." },
      { term: "Over-drive", plain: "A power mode that lets the core run above 180 MHz.", why: "216 MHz is above 180 MHz, so it must be on before switching." },
    ],
    bigPicture: [
      "After reset the chip runs from HSI at 16 MHz. That is safe but slow: the F767 can go 13.5 times faster.",
      "To speed up we build a clock path: take the 8 MHz HSE from the ST-LINK, let the PLL multiply it to 216 MHz, then switch the CPU over to the PLL. Before the switch we prepare everything that must cope with the higher speed: the flash wait states and the over-drive power mode.",
      "The order is the whole lesson. Each step turns something on and waits for its ready flag, because oscillators and the PLL need time to settle. Switching to a clock that isn't ready, or speeding up before the flash can keep up, crashes the chip.",
      "When the clock changes, every number that was worked out from 16 MHz changes too: UART BRR, timer prescalers, I2C timing. The configurator recalculates them from the new APB1 and APB2 clocks; you can see the results in init.c.",
    ],
    chain: ["HSE 8 MHz (ST-LINK)", "/M 4 = 2 MHz", "xN 216 = 432 MHz VCO", "/P 2 = 216 MHz", "SYSCLK switch", "HCLK 216 (CPU)", "APB1 54 / APB2 108"],
    steps: [
      {
        title: "Switch on the PWR clock",
        why: "Over-drive lives in the power controller (PWR). Like every peripheral, PWR's registers ignore writes while its clock is off.",
        register: { name: "RCC->APB1ENR", address: "0x40023840", what: "APB1 peripheral clock enable.", whyThis: "PWREN is bit 28." },
        code: "RCC->APB1ENR |= (1 << 28);   // PWR",
      },
      {
        title: "Turn on HSE in bypass mode and wait",
        why: "The 8 MHz clock comes from the ST-LINK as a ready-made signal, so we set HSEBYP together with HSEON. An oscillator takes time to start, so wait for HSERDY before using it.",
        register: { name: "RCC->CR", address: "0x40023800", what: "Clock control register: ON bits and RDY flags for HSI, HSE and the PLL.", whyThis: "HSEON is bit 16, HSERDY bit 17, HSEBYP bit 18." },
        example: { reg: "RCC->CR", start: 0x83, startNote: "reset: HSION + HSIRDY + trim", ops: [{ code: "|= (1 << 18) | (1 << 16)", op: "or", v: (1 << 18) | (1 << 16), note: "HSEBYP + HSEON" }, { code: "& (1 << 17)", op: "test", v: 1 << 17, note: "HSERDY: the hardware sets it once HSE runs" }], fields: [{ name: "HSION", hi: 0, lo: 0 }, { name: "HSIRDY", hi: 1, lo: 1 }, { name: "HSEON", hi: 16, lo: 16 }, { name: "HSERDY", hi: 17, lo: 17 }, { name: "HSEBYP", hi: 18, lo: 18 }] },
        code: "RCC->CR |= (1 << 18) | (1 << 16);    // HSEBYP + HSEON\nwhile (!(RCC->CR & (1 << 17))) { }  // wait for HSERDY",
        mistake: "Setting HSEON without HSEBYP on a Nucleo. There is no crystal to drive, so HSERDY never comes and the while loop waits forever.",
      },
      {
        title: "Set up the PLL: M, N, P, Q and the source",
        why: "The PLL settings can only be changed while it is off, so write them first. M brings 8 MHz down to 2 MHz (the PLL's best input), N multiplies to a 432 MHz VCO, P divides by 2 for 216 MHz. Q makes 48 MHz for USB.",
        register: { name: "RCC->PLLCFGR", address: "0x40023804", what: "Main PLL configuration.", whyThis: "PLLM bits 5:0, PLLN bits 14:6, PLLP bits 17:16 (00 = /2), PLLSRC bit 22 (1 = HSE), PLLQ bits 27:24." },
        example: { reg: "RCC->PLLCFGR", start: 0x24003010, startNote: "reset value", ops: [{ code: "= (4 << 0) | (216 << 6) | (0 << 16) | (1 << 22) | (9 << 24)", op: "set", v: 0x09403604, note: "M 4, N 216, P /2, HSE, Q 9" }], fields: [{ name: "PLLM", hi: 5, lo: 0 }, { name: "PLLN", hi: 14, lo: 6 }, { name: "PLLP", hi: 17, lo: 16 }, { name: "PLLSRC", hi: 22, lo: 22 }, { name: "PLLQ", hi: 27, lo: 24 }] },
        math: ["8 MHz / M 4 = 2 MHz into the VCO (must be 1 to 2 MHz)", "2 MHz x N 216 = 432 MHz VCO (must be 100 to 432 MHz)", "432 MHz / P 2 = 216 MHz SYSCLK", "432 MHz / Q 9 = 48 MHz for USB"],
        code: "RCC->PLLCFGR = (4 << 0) | (216 << 6) | (0 << 16) | (1 << 22) | (9 << 24);",
        mistake: "Using |= on PLLCFGR. Its reset value already has bits set (M = 16, N = 192), so OR-ing mixes old and new numbers. Write the whole register with =.",
      },
      {
        title: "Start the PLL and wait for it to lock",
        why: "The PLL needs a moment to lock onto its input. PLLRDY tells you when the 216 MHz output is stable.",
        register: { name: "RCC->CR", address: "0x40023800", what: "Clock control register.", whyThis: "PLLON is bit 24, PLLRDY bit 25." },
        code: "RCC->CR |= (1 << 24);                 // PLLON\nwhile (!(RCC->CR & (1 << 25))) { }   // PLLRDY",
      },
      {
        title: "Turn on over-drive",
        why: "Above 180 MHz the core needs the over-drive power mode. It is a two-step handshake: enable it, wait, then switch to it, wait.",
        register: { name: "PWR->CR1 / PWR->CSR1", address: "0x40007000 / 0x40007004", what: "Power control and power status.", whyThis: "ODEN is CR1 bit 16 with ODRDY in CSR1 bit 16; ODSWEN is CR1 bit 17 with ODSWRDY in CSR1 bit 17." },
        code: "PWR->CR1 |= (1 << 16);                 // ODEN\nwhile (!(PWR->CSR1 & (1 << 16))) { }  // ODRDY\nPWR->CR1 |= (1 << 17);                 // ODSWEN\nwhile (!(PWR->CSR1 & (1 << 17))) { }  // ODSWRDY",
      },
      {
        title: "Give the flash more time BEFORE speeding up",
        why: "At 16 MHz the flash answers within one tick. At 216 MHz a tick lasts only 4.6 ns, far shorter than a flash read, so the CPU must wait 7 extra ticks per read. If you switch first and set the wait states afterwards, the very next instruction is read wrong and the chip crashes.",
        register: { name: "FLASH->ACR", address: "0x40023C00", what: "Flash access control.", whyThis: "LATENCY is bits 3:0. PRFTEN (bit 8) and ARTEN (bit 9) switch on prefetch and the ART cache, which hide most of the waiting." },
        example: { reg: "FLASH->ACR", start: 0, ops: [{ code: "= 7 | (1 << 8) | (1 << 9)", op: "set", v: 0x307, note: "7 wait states, prefetch, ART" }], fields: [{ name: "LATENCY", hi: 3, lo: 0 }, { name: "PRFTEN", hi: 8, lo: 8 }, { name: "ARTEN", hi: 9, lo: 9 }] },
        math: ["wait states = one per started 30 MHz, minus one", "216 MHz / 30 MHz = 7.2, so 8 slots: 0 + 7 extra = LATENCY 7"],
        code: "FLASH->ACR = 7 | (1 << 8) | (1 << 9);",
        mistake: "Setting the wait states after the switch, or lowering them before slowing down. The rule: wait states up first when speeding up, down last when slowing down.",
      },
      {
        title: "Set the bus dividers and switch SYSCLK to the PLL",
        why: "APB1 may run at most 54 MHz and APB2 at most 108 MHz, so divide 216 MHz by 4 and by 2. SW picks the new source; the chip switches only when that source is ready, and SWS tells you when it has really happened.",
        register: { name: "RCC->CFGR", address: "0x40023808", what: "Clock configuration register.", whyThis: "SW bits 1:0 (10 = PLL), SWS bits 3:2 (read-only), PPRE1 bits 12:10 (101 = /4), PPRE2 bits 15:13 (100 = /2)." },
        example: { reg: "RCC->CFGR", start: 0, ops: [{ code: "= (5 << 10) | (4 << 13) | (2 << 0)", op: "set", v: 0x9402, note: "APB1 /4, APB2 /2, SW = PLL" }], fields: [{ name: "SW", hi: 1, lo: 0 }, { name: "SWS", hi: 3, lo: 2 }, { name: "PPRE1", hi: 12, lo: 10 }, { name: "PPRE2", hi: 15, lo: 13 }] },
        math: ["HCLK = 216 MHz (AHB not divided)", "APB1 = 216 / 4 = 54 MHz, timers 2 x 54 = 108 MHz", "APB2 = 216 / 2 = 108 MHz"],
        code: "RCC->CFGR = (5 << 10) | (4 << 13) | (2 << 0);\nwhile (((RCC->CFGR >> 2) & 3) != 2) { }   // SWS = PLL",
      },
      {
        title: "Redo every timing number for the new clocks",
        why: "Peripherals don't know the clock changed. The same BRR or PSC now gives a different speed, so recompute them from APB1 and the timer clock.",
        math: ["USART3 BRR = 54 000 000 / 115 200 = 469 (it was 139 at 16 MHz)", "TIM2 at 108 MHz: PSC = 10 800 - 1 gives 10 kHz; ARR = 5 000 - 1 gives 500 ms", "PSC is 16 bits (max 65 535), so 108 000 - 1 for 1 ms ticks doesn't fit"],
        code: "USART3->BRR = 469;\nTIM2->PSC = 10800 - 1;\nTIM2->ARR = 5000 - 1;",
        mistake: "Keeping BRR = 139 after the switch. The UART then runs at about 388 000 baud and the terminal shows garbage.",
      },
    ],
    remember: [
      "Speeding up: source on → wait RDY → PLL (while off) → PLLON → wait → over-drive → flash wait states → bus dividers + SW → wait SWS.",
      "Every baud rate, prescaler and timing value is computed from the bus clock. Change the clock, recompute them.",
    ],
  },

  "dma-report": {
    terms: [
      { term: "DMA", plain: "Direct Memory Access: a small helper inside the chip that copies data between memory and peripherals on its own, while the CPU does something else.", like: "A conveyor belt: you load the parcels once, and they arrive at the door one by one without you carrying each.", why: "Sending 40 bytes at 115200 baud takes 3.5 ms. With DMA the CPU spends almost none of that time." },
      { term: "Stream and channel", plain: "DMA1 has 8 streams (independent conveyor belts). Each stream can listen to one of 8 request lines, chosen by the channel number (CHSEL).", why: "USART3_TX is wired to DMA1 stream 3, channel 4 (RM0410 table 27). Any other combination never gets a request." },
      { term: "Request (DMAT)", plain: "The signal a peripheral sends to say 'give me the next byte'. USART3 sends it whenever TDR is empty, but only if DMAT is set.", like: "The person at the door ringing a bell for the next parcel." },
      { term: "PAR", plain: "Peripheral address: where each byte goes. For sending that is USART3->TDR, at 0x40004828." },
      { term: "M0AR", plain: "Memory address: where the bytes come from, the start of your buffer." },
      { term: "NDTR", plain: "Number of data items left. You load the length; the DMA counts it down to 0.", why: "Reading NDTR while it runs shows how far it has got." },
      { term: "MINC / DIR", plain: "MINC makes the memory address step forward after each byte. DIR = 01 means memory to peripheral." },
      { term: "TCIF and LIFCR", plain: "TCIF (transfer complete flag) is set when NDTR reaches 0. You clear it by writing 1 to the matching bit in LIFCR, the flag-clear register.", like: "A 'delivery done' light that you switch off by pressing its button." },
    ],
    bigPicture: [
      "Without DMA, sending text means: wait for TXE, write one byte to TDR, wait again, 40 times. The CPU is stuck for the whole message.",
      "With DMA you set up the conveyor once: from your buffer (M0AR) to USART3->TDR (PAR), so many bytes (NDTR), one byte per request. Then the UART asks for a byte each time TDR is empty and the DMA hands it over. When NDTR reaches 0, the DMA raises an interrupt.",
      "Two things trip people up. The buffer must stay valid and unchanged until the transfer is complete, because the DMA reads it later, not during the call. And the addresses and length can only be changed while the stream is disabled.",
    ],
    chain: ["report[] in RAM", "DMA1 stream 3 (ch 4)", "USART3->TDR", "PD8 TX pin", "ST-LINK", "your terminal"],
    steps: [
      {
        title: "Clock the DMA controller",
        why: "DMA1 is a peripheral like any other: no clock, no work.",
        register: { name: "RCC->AHB1ENR", address: "0x40023830", what: "AHB1 clock enable register.", whyThis: "DMA1 sits on the AHB1 bus; DMA1EN is bit 21." },
        code: "RCC->AHB1ENR |= (1 << 21);   // DMA1",
      },
      {
        title: "Tell the stream where bytes go: PAR",
        why: "The destination is always the same register, the UART's transmit data register.",
        register: { name: "DMA1_Stream3->PAR", address: "0x40026060", what: "Peripheral address register of stream 3.", whyThis: "&USART3->TDR is the bus address of TDR: 0x40004800 + 0x28." },
        code: "DMA1_Stream3->PAR = (uint32_t)&USART3->TDR;",
        mistake: "Writing PAR = USART3->TDR (the value inside TDR) instead of its address &USART3->TDR.",
      },
      {
        title: "Choose the request, direction and stepping: CR",
        why: "CHSEL connects the stream to USART3_TX. DIR = 01 copies memory to the peripheral. MINC steps through the buffer. TCIE asks for an interrupt at the end.",
        register: { name: "DMA1_Stream3->CR", address: "0x40026058", what: "Stream configuration register.", whyThis: "CHSEL bits 27:25 = 100 (4), MINC bit 10, DIR bits 7:6 = 01, TCIE bit 4, EN bit 0 (set it last)." },
        example: { reg: "DMA1_Stream3->CR", start: 0, ops: [{ code: "= (4U << 25) | (1 << 10) | (1 << 6) | (1 << 4)", op: "set", v: (4 << 25) | (1 << 10) | (1 << 6) | (1 << 4), note: "channel 4, MINC, mem to periph, TCIE" }], fields: [{ name: "EN", hi: 0, lo: 0 }, { name: "TCIE", hi: 4, lo: 4 }, { name: "DIR", hi: 7, lo: 6 }, { name: "MINC", hi: 10, lo: 10 }, { name: "CHSEL", hi: 27, lo: 25 }] },
        code: "DMA1_Stream3->CR = (4U << 25) | (1 << 10) | (1 << 6) | (1 << 4);",
        mistake: "Forgetting MINC: the DMA then sends the first character over and over.",
      },
      {
        title: "Let the UART ask for bytes: DMAT",
        why: "Normally TXE only sets a flag for the CPU. With DMAT it also rings the DMA's bell.",
        register: { name: "USART3->CR3", address: "0x40004808", what: "USART control register 3.", whyThis: "DMAT (DMA enable transmitter) is bit 7." },
        code: "USART3->CR3 |= (1 << 7);",
      },
      {
        title: "Enable the interrupt in the NVIC",
        why: "TCIE lets the stream raise its interrupt; the NVIC must let it through. DMA1 stream 3 is IRQ 14.",
        code: "NVIC_EnableIRQ(DMA1_Stream3_IRQn);",
      },
      {
        title: "Each message: disable, clear flags, load address and length, enable",
        why: "M0AR and NDTR can only change while EN = 0. Old flags must be cleared, or the interrupt fires at once. Setting EN starts the conveyor; the function returns immediately.",
        register: { name: "DMA1_Stream3->M0AR / NDTR", address: "0x40026064 / 0x4002605C", what: "Memory address and item count of stream 3.", whyThis: "Stream 3 flags are LISR bits 22-27, cleared through LIFCR at the same positions." },
        example: { reg: "DMA1->LIFCR", start: 0, ops: [{ code: "= (0x3DU << 22)", op: "set", v: 0x3d << 22, note: "clear FEIF3, DMEIF3, TEIF3, HTIF3, TCIF3" }], fields: [{ name: "CFEIF3", hi: 22, lo: 22 }, { name: "CTEIF3", hi: 25, lo: 25 }, { name: "CHTIF3", hi: 26, lo: 26 }, { name: "CTCIF3", hi: 27, lo: 27 }] },
        code: "DMA1_Stream3->CR &= ~1U;\nwhile (DMA1_Stream3->CR & 1) { }\nDMA1->LIFCR = (0x3DU << 22);\nDMA1_Stream3->M0AR = (uint32_t)report;\nDMA1_Stream3->NDTR = n;\nDMA1_Stream3->CR |= 1;   // go",
        mistake: "Building the message in a local array inside a function that then returns. The DMA keeps reading that memory after it has been reused: garbage on the terminal.",
      },
      {
        title: "The handler: clear TCIF by writing 1 to LIFCR",
        why: "TCIF3 stays set until you clear it. Like EXTI->PR, DMA flags are cleared by writing 1, here into the separate LIFCR register.",
        code: "void DMA1_Stream3_IRQHandler(void)\n{\n  if (DMA1->LISR & (1 << 27)) {   // TCIF3\n    DMA1->LIFCR = (1 << 27);       // clear it\n    // transfer done: the buffer may be reused\n  }\n}",
      },
    ],
    remember: [
      "DMA = PAR (where to) + M0AR (from where) + NDTR (how many) + CR (which request, direction, MINC, TCIE) + the peripheral's request bit, then EN.",
      "The buffer belongs to the DMA until the transfer-complete interrupt.",
    ],
  },

  "frequency-meter": {
    diagram: "timer",
    terms: [
      { term: "Input capture", plain: "A timer channel used the other way round: instead of driving a pin, it watches one. On each chosen edge the hardware copies the counter into CCR1.", like: "A photo-finish camera: it stamps the exact time each runner crosses the line, however busy the judges are." },
      { term: "Edge", plain: "The moment a signal changes: rising (0 to 1) or falling (1 to 0)." },
      { term: "Period and frequency", plain: "Period = time from one rising edge to the next. Frequency = 1 / period.", why: "With a 1 µs count, f = 1 000 000 / period in counts." },
      { term: "CC1S", plain: "Two bits in CCMR1 that decide whether channel 1 is an output (00) or an input (01 = from its own pin, TI1)." },
      { term: "CCR1", plain: "In capture mode it holds the counter value at the last edge. Reading it clears the CC1IF flag." },
      { term: "CC1IF / CC1OF", plain: "CC1IF: a new capture is waiting. CC1OF (over-capture): another edge came before you read the last one, so one value was lost." },
      { term: "Unsigned wrap-around", plain: "When a uint32_t counter passes 0xFFFFFFFF it starts at 0 again. now - before is still correct in unsigned maths.", why: "So the measurement never breaks when the counter wraps." },
    ],
    bigPicture: [
      "Measuring a frequency in software (wait for an edge, read the time, wait again) is only as accurate as your code's reaction time, and interrupts make that jumpy.",
      "Input capture moves the timestamp into hardware. TIM2 counts at 1 MHz. When an edge reaches PA0, the timer copies its count into CCR1 in the same clock tick, and raises CC1IF. Your interrupt can run a few microseconds late: the number in CCR1 is still exact.",
      "Two captures give a period: 1000 µs between edges means 1 kHz. The counter is 32 bits, so with unsigned subtraction nothing goes wrong when it wraps.",
    ],
    chain: ["signal on PA0", "AF1 → TIM2 CH1 (TI1)", "edge detector (CC1P)", "CNT → CCR1, CC1IF", "NVIC IRQ 28", "on_capture(t)"],
    steps: [
      {
        title: "Clocks: GPIOA and TIM2",
        why: "PA0 is on GPIOA (AHB1) and TIM2 is on APB1. Both need their clock.",
        code: "RCC->AHB1ENR |= (1 << 0);   // GPIOA\nRCC->APB1ENR |= (1 << 0);   // TIM2",
      },
      {
        title: "Connect PA0 to TIM2 channel 1",
        why: "A pin reaches a timer only through the alternate-function switch. On PA0, AF1 is TIM2_CH1 (datasheet, alternate function table).",
        register: { name: "GPIOA->MODER / AFR[0]", address: "0x40020000 / 0x40020020", what: "Pin mode and alternate function selection.", whyThis: "MODER bits 1:0 = 10 (alternate function), AFR[0] bits 3:0 = 0001 (AF1)." },
        example: { reg: "GPIOA->AFR[0]", start: 0, ops: [{ code: "= (GPIOA->AFR[0] & ~0xFU) | 1U", op: "set", v: 1, note: "AFRL0 = AF1: TIM2_CH1" }], fields: [{ name: "AFRL0", hi: 3, lo: 0 }, { name: "AFRL1", hi: 7, lo: 4 }] },
        code: "GPIOA->MODER = (GPIOA->MODER & ~(3U << 0)) | (2U << 0);\nGPIOA->AFR[0] = (GPIOA->AFR[0] & ~0xFU) | 1U;",
      },
      {
        title: "Count microseconds, as far as possible",
        why: "The resolution of the measurement is one count. 1 µs counts give 0.1 % accuracy at 1 kHz. ARR at its maximum lets the 32-bit counter run for 71 minutes before wrapping.",
        register: { name: "TIM2->PSC / ARR", address: "0x40000028 / 0x4000002C", what: "Prescaler and auto-reload.", whyThis: "16 MHz / (15 + 1) = 1 MHz." },
        math: ["16 000 000 / (PSC + 1) = 1 000 000 counts per second → PSC = 15", "f = 1 000 000 / (t2 - t1)"],
        code: "TIM2->PSC = 16 - 1;\nTIM2->ARR = 0xFFFFFFFF;",
      },
      {
        title: "Make channel 1 an input: CC1S = 01",
        why: "The same channel hardware does compare (output, PWM) or capture (input). CC1S picks capture from TI1, the channel's own pin.",
        register: { name: "TIM2->CCMR1", address: "0x40000018", what: "Capture/compare mode register 1, channels 1 and 2.", whyThis: "CC1S is bits 1:0. In input mode bits 7:2 become the input filter and prescaler (leave them 0)." },
        example: { reg: "TIM2->CCMR1", start: 0, ops: [{ code: "= (TIM2->CCMR1 & ~3U) | 1U", op: "set", v: 1, note: "CC1S = 01: input from TI1" }], fields: [{ name: "CC1S", hi: 1, lo: 0 }, { name: "IC1PSC", hi: 3, lo: 2 }, { name: "IC1F", hi: 7, lo: 4 }] },
        code: "TIM2->CCMR1 = (TIM2->CCMR1 & ~3U) | 1U;",
        mistake: "Leaving CC1S at 00. Then the channel is an output compare, CCR1 never changes and no capture ever happens.",
      },
      {
        title: "Choose the edge and switch capture on: CCER",
        why: "CC1P = 0 captures rising edges (1 = falling; both bits CC1P and CC1NP = both edges). CC1E enables the capture.",
        register: { name: "TIM2->CCER", address: "0x40000020", what: "Capture/compare enable register.", whyThis: "CC1E bit 0, CC1P bit 1, CC1NP bit 3." },
        code: "TIM2->CCER = (1 << 0);   // CC1E, rising edges",
      },
      {
        title: "Interrupt on each capture, then start",
        why: "CC1IE lets each capture raise the TIM2 interrupt (IRQ 28). CEN starts the counter last.",
        register: { name: "TIM2->DIER", address: "0x4000000C", what: "Interrupt enable register.", whyThis: "CC1IE is bit 1 (UIE, bit 0, is the update interrupt used by the tick timer)." },
        code: "TIM2->DIER |= (1 << 1);\nNVIC_EnableIRQ(TIM2_IRQn);\nTIM2->CR1 |= 1;",
      },
      {
        title: "The handler: read CCR1, subtract, keep",
        why: "Reading CCR1 clears CC1IF, so no separate clear is needed. The difference to the previous capture is the period in µs.",
        math: ["edges at 12 000 and 13 000 → period 1 000 µs → f = 1 000 Hz", "wrap: 0xFFFFFF00 then 0x000002E8 → 0x2E8 - 0xFFFFFF00 = 1 000 in uint32_t"],
        code: "void TIM2_IRQHandler(void)\n{\n  if (TIM2->SR & (1 << 1)) {        // CC1IF\n    uint32_t t = TIM2->CCR1;         // clears CC1IF\n    period = t - last;\n    last = t;\n  }\n}",
        mistake: "Using int instead of uint32_t: after the counter passes 0x7FFFFFFF the numbers turn negative and the periods jump.",
      },
    ],
    remember: [
      "Capture = pin AF → CCMR1.CC1S = 01 → CCER.CC1E (+ edge) → DIER.CC1IE → NVIC → CEN.",
      "The hardware stamps the time; your code only subtracts.",
    ],
  },
};
