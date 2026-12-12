// The built-in helper: answers questions while you code, for free and offline.
// It uses no AI model. It reads the live simulator (registers, notes, errors), your code,
// the lesson steps and a glossary, and answers from those.

import type { Runner } from "@/sim/runtime";
import { PERIPHERALS, PERIPHERAL_BY_NAME, findRegister } from "@/sim/registers";
import { registerAt, registerInfo, shiftedBits } from "@/sim/reference";
import { BOARD } from "@/sim/mcu";

export interface HelperStep {
  title: string;
  detail: string;
  code?: string;
}

export interface HelperContext {
  runner: Runner;
  /** The learner's code (app.c on the Advanced level). */
  code: string;
  /** Lines of generated code before the learner's code, if any. */
  preludeLines?: number;
  steps?: HelperStep[];
  mapping?: { hal: string; registers: string }[];
  goal?: string;
}

/** Short explanations of the ideas learners ask about most. */
const GLOSSARY: { keys: string[]; title: string; text: string }[] = [
  { keys: ["clock", "rcc", "enable clock", "enr"], title: "Peripheral clocks", text: "Every peripheral has a clock gate in RCC (AHB1ENR for GPIO, APB1ENR for TIM2-4, USART3 and I2C1, APB2ENR for SYSCFG, ADC1 and SPI1). While the gate is off, the peripheral ignores writes and reads 0. Turn the clock on before anything else." },
  { keys: ["gpio", "pin", "output", "input", "moder"], title: "GPIO basics", text: "Each pin has a mode in MODER (00 input, 01 output, 10 alternate function, 11 analog). Outputs are driven from ODR or, better, BSRR. Inputs are read from IDR. Pin n uses bits 2n+1:2n in MODER and bit n in ODR/IDR." },
  { keys: ["bsrr", "atomic", "set reset"], title: "BSRR", text: "Write 1 to bit n to set pin n high, or to bit n+16 to set it low. Zeros are ignored, so BSRR changes one pin without a read-modify-write, which makes it safe next to interrupts." },
  { keys: ["alternate", "af", "afr"], title: "Alternate functions", text: "To let a peripheral drive a pin, set MODER to 10 and write the AF number into AFR[0] (pins 0-7) or AFR[1] (pins 8-15), 4 bits per pin. USART3 on PD8/PD9 is AF7, TIM3/TIM4 are AF2, I2C1 is AF4, SPI1 is AF5." },
  { keys: ["pull", "pull-up", "pullup", "pull-down", "floating"], title: "Pull-ups and pull-downs", text: "An input that nothing drives floats and reads random values. PUPDR adds an internal resistor: 01 pull-up, 10 pull-down. B1 on this board already has its own external pull-down." },
  { keys: ["open-drain", "open drain", "otyper", "push-pull"], title: "Open-drain vs push-pull", text: "Push-pull drives both high and low. Open-drain only pulls low and lets a resistor pull high, so several devices can share a line safely. I2C must be open-drain (OTYPER bit = 1)." },
  { keys: ["interrupt", "isr", "irq", "handler", "nvic"], title: "Interrupts", text: "An interrupt needs three things: the peripheral raises a flag and has its interrupt enabled (for example EXTI IMR, TIM DIER, USART CR1 RXNEIE), the NVIC enables that IRQ (NVIC_EnableIRQ), and a handler with exactly the vector-table name exists. Inside the handler, clear the flag or it fires again forever." },
  { keys: ["exti", "button interrupt", "edge"], title: "EXTI", text: "EXTI line n watches pin n of one port, chosen in SYSCFG->EXTICR (SYSCFG clock needed). Pick edges in RTSR/FTSR, unmask in IMR, enable the IRQ in the NVIC (lines 10-15 share EXTI15_10_IRQn) and clear EXTI->PR by writing 1." },
  { keys: ["volatile"], title: "volatile", text: "Mark variables shared between an interrupt and main() as volatile, so the compiler reads them from memory every time instead of keeping a stale copy in a register." },
  { keys: ["uart", "usart", "serial", "baud", "terminal"], title: "UART", text: "USART3 on PD8 (TX) and PD9 (RX), AF7, goes to the ST-LINK virtual COM port. BRR = 16 MHz / baud, so 139 for 115200. Set TE, RE then UE in CR1. Wait for TXE before writing TDR; RXNE says a byte is in RDR." },
  { keys: ["timer", "prescaler", "psc", "arr", "period"], title: "Timers", text: "The counter ticks at 16 MHz / (PSC + 1) and counts 0..ARR, then wraps and sets UIF. Period = (PSC + 1) x (ARR + 1) / 16 MHz. Write EGR = UG after changing PSC so it takes effect, set CEN in CR1 to start, and clear UIF by writing 0 to it." },
  { keys: ["pwm", "duty", "dim", "brightness"], title: "PWM", text: "Put the pin in AF mode with the timer's AF number, set OCxM = 110 (PWM mode 1) in CCMRx, CCxE in CCER, and start the timer. Duty = CCRx / (ARR + 1). Above about 100 Hz an LED looks dimmed rather than blinking." },
  { keys: ["adc", "analog", "voltage", "potentiometer"], title: "ADC", text: "Put the pin in analog mode (MODER 11), choose the channel in SQR3, set ADON, then write SWSTART, wait for EOC and read DR (0 to 4095 for 0 to 3.3 V). A0 on the header is PA3, channel 3." },
  { keys: ["i2c", "sda", "scl", "address", "nack"], title: "I2C", text: "PB8/PB9, AF4, open-drain with pull-ups, TIMINGR 0x00303D5B for 100 kHz, then PE. In CR2 the 7-bit address goes in bits 7:1, so write (addr << 1). NACKF means nobody answered: usually the address was not shifted." },
  { keys: ["spi", "mosi", "miso", "sck", "chip select", "cs"], title: "SPI", text: "PA5/PA6/PA7 on AF5, chip select on a GPIO (PD14) driven low around each transfer. Master with SSM and SSI set, 8-bit frames with FRXTH. Every byte you send returns one byte, so read DR each time, using an 8-bit access on the F7." },
  { keys: ["hal", "difference", "register vs"], title: "HAL vs registers", text: "Each HAL call is a handful of register writes. HAL_GPIO_Init sets MODER, OTYPER, OSPEEDR, PUPDR and AFR. HAL_GPIO_WritePin writes BSRR. Load the HAL version of a lesson and watch the Registers tab to see every write it makes." },
  { keys: ["delay", "blocking", "busy"], title: "Delays", text: "delay_ms() and HAL_Delay() block the CPU. They are fine in main() for simple blinking but never inside an interrupt handler. A timer interrupt keeps time without blocking." },
  { keys: ["ring buffer", "circular", "queue", "fifo"], title: "Ring buffers", text: "The interrupt writes buf[head] and advances head; main() reads buf[tail] and advances tail, both modulo the size. The buffer is empty when head == tail. This keeps the interrupt short and never loses bytes while main() is busy." },
];

const words = (s: string) => s.toLowerCase().match(/[a-z0-9_+-]+/g) ?? [];

/** Things the helper notices on its own while the program runs. */
export function noticeKey(r: Runner): string[] {
  return [...(r.error ? [`err:${r.error}`] : []), ...r.mcu.notes.map((n) => `note:${n.id}`)];
}

export function noticeText(r: Runner, key: string, preludeLines = 0): string {
  if (key.startsWith("err:")) {
    const line = r.errorLine > preludeLines ? r.errorLine - preludeLines : r.errorLine;
    return `Your program stopped${line ? ` at line ${line}` : ""}: ${r.error}${hintForError(r.error ?? "")}`;
  }
  const n = r.mcu.notes.find((x) => `note:${x.id}` === key);
  return n ? `I noticed something: ${n.text}` : "";
}

function hintForError(msg: string): string {
  if (/not defined/.test(msg)) return " Check the spelling, and that the function is written above where you call it or comes from a peripheral you configured.";
  if (/Expected/.test(msg)) return " This is usually a missing semicolon, bracket or parenthesis on that line or the one before.";
  if (/no \w+IRQHandler/.test(msg)) return " The handler name must match the vector table exactly, such as EXTI15_10_IRQHandler or TIM2_IRQHandler.";
  if (/keeps firing/.test(msg)) return " Clear the interrupt flag at the start of the handler.";
  return "";
}

/** Look at the code and the chip, and list what looks wrong. */
export function diagnose(ctx: HelperContext): string[] {
  const { runner: r, code } = ctx;
  const out: string[] = [];
  if (r.state === "idle") return ["Run your code first (Build and run), then ask me again: I check the simulated chip while it runs."];
  if (r.error) out.push(noticeText(r, `err:${r.error}`, ctx.preludeLines));
  for (const n of r.mcu.notes.filter((x) => x.level !== "info")) out.push(n.text);
  // Peripherals the code uses whose clock is still off.
  const used = new Set([...code.matchAll(/\b([A-Z][A-Z0-9]*)->/g)].map((m) => m[1]).filter((p) => PERIPHERAL_BY_NAME[p]));
  for (const p of used) {
    const def = PERIPHERAL_BY_NAME[p];
    if (def.clock && !r.mcu.clockOn(def)) out.push(`${p} is used in your code but its clock is off. Set bit ${def.clock.bit} of RCC->${def.clock.reg} first.`);
  }
  // LEDs the code tries to drive.
  const driven = new Set<string>();
  for (const line of code.split("\n")) {
    const m = /GPIO([A-K])->(ODR|BSRR)/.exec(line);
    if (m) for (const b of shiftedBits(line)) driven.add(`${m[1]}${b % 16}`);
  }
  for (const led of BOARD.leds) {
    if (!driven.has(`${led.port}${led.pin}`)) continue;
    if (r.mcu.notes.some((n) => n.id === `led-not-output-${led.id}`)) continue;
    const mode = r.mcu.pinMode(led.port, led.pin);
    if (mode === 0) out.push(`${led.id} (P${led.port}${led.pin}) is still an input, so it cannot light. Set MODER bits ${led.pin * 2 + 1}:${led.pin * 2} to 01.`);
  }
  if (r.mcu.irqEnabled(40) && !/EXTI15_10_IRQHandler/.test(code) && !ctx.preludeLines) out.push("EXTI15_10 is enabled in the NVIC but there is no EXTI15_10_IRQHandler() in your code.");
  if (!out.length) out.push("I don't see a problem on the chip right now: no errors or warnings, and every peripheral you use has its clock on. If the result still isn't what you expect, ask me about a register, or ask for a hint.");
  return [...new Set(out)];
}

/** The first lesson step whose registers don't appear in the code yet. */
function nextStep(ctx: HelperContext): string {
  const steps = ctx.steps ?? [];
  if (!steps.length) return "Tell me what you're trying to do, or ask about a register such as GPIOB->MODER.";
  const norm = ctx.code.replace(/\s+/g, "");
  for (const [i, s] of steps.entries()) {
    const regs = [...(s.code ?? "").matchAll(/\b([A-Z][A-Z0-9]*->[A-Z][A-Z0-9_]*(?:\[\d\])?)/g)].map((m) => m[1]);
    const fns = [...(s.code ?? "").matchAll(/\b(NVIC_EnableIRQ\(\w+\)|void \w+IRQHandler)/g)].map((m) => m[1].replace(/\s+/g, ""));
    const missing = [...regs, ...fns].filter((x) => !norm.includes(x.replace(/\s+/g, "")));
    if (missing.length) {
      return `Step ${i + 1}, ${s.title}: ${s.detail}${missing.length ? `\n\nStill missing in your code: ${[...new Set(missing)].join(", ")}.` : ""}`;
    }
  }
  return "Your code already touches every register the steps need. Run it and check the list of checks; if one fails, ask me \"why isn't it working\".";
}

function explainRegister(periph: string, reg: string, r: Runner, index?: number): string {
  const info = registerInfo(periph, reg, index);
  if (!info) return "";
  const key = index !== undefined ? `${periph}.${reg}[${index}]` : `${periph}.${reg}`;
  const v = r.mcu.snapshot()[key] ?? 0;
  return `${periph}->${reg}${index !== undefined ? `[${index}]` : ""}: ${info.about}\n\nIt is at 0x${info.address.toString(16).toUpperCase()}, ${info.access}, and holds 0x${(v >>> 0).toString(16).toUpperCase().padStart(8, "0")} now. ${info.section}. Click it in the editor to see every bit field.`;
}

/** Answer a question. Returns plain text. */
export function answer(question: string, ctx: HelperContext): string {
  const q = question.trim();
  const lower = q.toLowerCase();
  const { runner: r, code } = ctx;

  // 1. A specific register: "GPIOB->MODER", "what is BSRR", "explain TIM3 ARR".
  const toks = q.toUpperCase().replace(/\s*->\s*/g, "->").split(/[\s,?.!]+/);
  const joined = toks.map((t, i) => (PERIPHERAL_BY_NAME[t] && toks[i + 1] && findRegister(t, toks[i + 1].replace(/\[\d\]$/, "")) ? `${t}->${toks[i + 1]}` : t)).join(" ");
  const full = registerAt(joined, 0);
  if (full) return explainRegister(full.periph, full.reg, r, full.index);
  for (const w of words(q).map((x) => x.toUpperCase())) {
    const holders = PERIPHERALS.filter((p) => p.registers.some((rg) => rg.name === w));
    if (holders.length && w.length >= 2) {
      const inCode = holders.find((p) => code.includes(`${p.name}->${w}`)) ?? holders.find((p) => code.includes(`${p.name}->`)) ?? holders[0];
      return explainRegister(inCode.name, w, r, findRegister(inCode.name, w)?.count ? 0 : undefined);
    }
  }

  // 2. A line of the learner's code: "explain line 12", "what does line 5 do".
  const lineNo = /line\s+(\d+)/.exec(lower);
  if (lineNo) {
    const line = code.split("\n")[Number(lineNo[1]) - 1];
    if (line === undefined) return `Your code has ${code.split("\n").length} lines.`;
    const regs = [...line.matchAll(/\b([A-Z][A-Z0-9]*)->([A-Z][A-Z0-9_]*)/g)].filter((m) => findRegister(m[1], m[2]));
    if (!regs.length) return `Line ${lineNo[1]} is: ${line.trim() || "(empty)"}\n\nIt does not touch a register. Ask me about a line that has PERIPH->REG in it.`;
    return `Line ${lineNo[1]}: ${line.trim()}\n\n` + regs.map((m) => explainRegister(m[1], m[2], r)).join("\n\n");
  }

  // 3. Something is wrong.
  if (/(why|not work|doesn'?t|does not|didn'?t|isn'?t|wrong|bug|error|broken|stuck on|nothing happens|not (lighting|blinking|turning))/.test(lower)) {
    return diagnose(ctx).map((s) => `• ${s}`).join("\n");
  }

  // 4. What next.
  if (/(hint|next|what (do|should) i|stuck|help me|how do i start|where do i)/.test(lower)) return nextStep(ctx);

  // 5. HAL to registers.
  if (/\bhal\b/.test(lower) && ctx.mapping?.length) {
    return "Here is what the HAL calls in this lesson do to the registers:\n\n" + ctx.mapping.map((m) => `${m.hal}\n  → ${m.registers.replace(/\n/g, "\n    ")}`).join("\n\n");
  }

  // 6. Goal.
  if (/(goal|task|what am i|what is this lesson)/.test(lower) && ctx.goal) return `The goal: ${ctx.goal}`;

  // 7. Glossary search.
  const qw = new Set(words(q));
  const scored = GLOSSARY.map((g) => ({
    g,
    score: g.keys.reduce((s, k) => s + (lower.includes(k) ? (k.includes(" ") ? 3 : 2) : 0), 0) + words(g.title).filter((w) => qw.has(w)).length,
  })).filter((x) => x.score > 0).sort((a, b) => b.score - a.score);
  if (scored.length) return scored.slice(0, 2).map((x) => `${x.g.title}: ${x.g.text}`).join("\n\n");

  // 8. Lesson steps that mention the words.
  const stepHit = (ctx.steps ?? []).find((s) => [...qw].some((w) => w.length > 3 && (s.title + s.detail).toLowerCase().includes(w)));
  if (stepHit) return `${stepHit.title}: ${stepHit.detail}`;

  return "I'm a built-in helper without an AI model, so I answer a fixed set of questions. Try:\n• \"why isn't it working?\" (I check your code and the chip)\n• \"hint\" or \"what next?\"\n• \"what is MODER?\" or \"explain GPIOB->BSRR\"\n• \"explain line 12\"\n• \"what is PWM?\", \"interrupts\", \"open-drain\", \"I2C address\"";
}
