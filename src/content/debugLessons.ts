// The Debugging track: breakpoints and stepping, then HardFaults and the fault registers.
// Same Lesson shape as the Beginner lessons; the simulator's debugger is in src/sim/runtime.ts.
import type { Runner } from "@/sim/runtime";
import type { Lesson } from "./lessons";
import type { Theory } from "./theory";
import type { StmExtras } from "./stmExamples";

/** Line number (from 1) of the first line containing text. */
export const lineOf = (code: string, text: string) => code.split("\n").findIndex((l) => l.includes(text)) + 1;
const g = (r: Runner, name: string) => r.globals().find(([k]) => k === name)?.[1];

const LED_INIT = `  RCC->AHB1ENR |= (1 << 1);                       // GPIOB clock
  GPIOB->MODER |= (1 << 0) | (1 << 14) | (1 << 28); // LD1, LD2, LD3 outputs`;

const AVG_BUGGY = `#include "stm32f7xx.h"

int samples[5] = {12, 15, 11, 14, 13};   // five temperature readings

int average(int *data, int n)
{
  int sum = 0;
  for (int i = 1; i < n; i++) {
    sum += data[i];
  }
  return sum / n;
}

int main(void)
{
${LED_INIT}

  int avg = average(samples, 5);          // should be 13

  if (avg == 13) GPIOB->ODR |= (1 << 0);  // LD1 green: right answer
  else GPIOB->ODR |= (1 << 14);           // LD3 red: wrong answer
  while (1) { }
}
`;

const FAULT_STARTER = `#include "stm32f7xx.h"

// A log counter kept "at the end of RAM". The address is wrong: RAM on the
// STM32F767 ends at 0x2007FFFF, so 0x20080000 is one byte past the end.
volatile uint32_t *log_ptr = (volatile uint32_t *)0x20080000;

// TODO 1: write void HardFault_Handler(void). In it:
//   - copy SCB->CFSR into fault_cfsr and SCB->BFAR into fault_bfar
//   - turn LD3 (PB14) on
//   - stay there: while (1) { }
volatile uint32_t fault_cfsr, fault_bfar;

int main(void)
{
${LED_INIT}
  RCC->AHB1ENR |= (1 << 2);               // GPIOC clock, for B1

  while (1) {
    GPIOB->ODR ^= (1 << 0);               // heartbeat on LD1
    uint32_t count = *log_ptr;            // TODO 2: once your handler catches this, fix the bug
    *log_ptr = count + 1;
    HAL_Delay(250);
  }
}
`;

const FAULT_SOLUTION = `#include "stm32f7xx.h"

uint32_t log_count;                       // fixed: a real variable the linker places in RAM
volatile uint32_t fault_cfsr, fault_bfar;

void HardFault_Handler(void)
{
  fault_cfsr = SCB->CFSR;                 // WHY it faulted
  fault_bfar = SCB->BFAR;                 // WHERE (valid if CFSR bit 15, BFARVALID, is 1)
  GPIOB->ODR |= (1 << 14);                // LD3 on: "I crashed"
  while (1) { }                           // stop here so a debugger can look around
}

int main(void)
{
${LED_INIT}
  RCC->AHB1ENR |= (1 << 2);               // GPIOC clock, for B1

  while (1) {
    GPIOB->ODR ^= (1 << 0);               // heartbeat on LD1
    log_count++;
    // Test button: B1 does the old, broken read on purpose, to prove the handler works.
    if (GPIOC->IDR & (1 << 13)) {
      uint32_t x = *(volatile uint32_t *)0x20080000;
    }
    HAL_Delay(250);
  }
}
`;

export const DEBUG_LESSONS: Lesson[] = [
  {
    slug: "breakpoints",
    title: "Breakpoints and stepping",
    level: "Advanced",
    track: "Debugging",
    minutes: 30,
    summary: "Stop the program on any line, look at every variable, then run it one line at a time. The fastest way to find a bug.",
    goal: "The average of five readings should be 13, but LD3 (red) lights up. Use a breakpoint and stepping to find the bug, fix it, and get LD1 (green).",
    realWorld: "Every embedded job uses a debugger daily: STM32CubeIDE, VS Code with Cortex-Debug, or gdb with OpenOCD. Interviewers often ask how you would find a bug without printf, because printf is slow, changes timing, and needs a UART.",
    steps: [
      { title: "Run it and see the symptom", detail: "Press Build and run. LD3 turns on: the answer is wrong. Reading the code may not show why." },
      { title: "Set a breakpoint", detail: "Click the line number of sum += data[i]; (line 9). A red dot appears. Press Build and run again: the program stops before that line runs, and the Debug tab opens." },
      { title: "Read the variables", detail: "The Debug tab shows the call stack (average() called from main()) and every local variable. Look at i the first time it stops. Is it the first element?" },
      { title: "Step and continue", detail: "Step over runs one line. Continue runs until the breakpoint is hit again. Watch i and sum change each time round the loop." },
      { title: "Fix and check", detail: "Remove the breakpoint (click the dot), fix the loop so it adds all five readings, and run. LD1 lights up.", code: "for (int i = 0; i < n; i++) {" },
    ],
    hal: `// The same session in STM32CubeIDE (it uses gdb underneath)
// 1. Run > Debug As > STM32 C/C++ Application (or F11). The board is flashed and stops in main().
// 2. Double-click the left margin of a line to set a breakpoint (blue dot).
// 3. Resume (F8) runs to it. The Variables view shows locals, Expressions lets you watch anything.
// 4. Step Over (F6), Step Into (F5), Step Return (F7) are the buttons above the code here.
// 5. The SFRs view shows live registers, like this site's Registers tab.
//
// The same with gdb on the command line:
//   arm-none-eabi-gdb build/app.elf
//   (gdb) target extended-remote :3333     // OpenOCD or ST-LINK gdb server
//   (gdb) break average
//   (gdb) continue
//   (gdb) print i
//   (gdb) next          // step over
//   (gdb) step          // step into
//   (gdb) finish        // step out
//   (gdb) backtrace     // the call stack
`,
    solution: AVG_BUGGY.replace("for (int i = 1; i < n; i++) {", "for (int i = 0; i < n; i++) {"),
    starter: AVG_BUGGY,
    mapping: [
      { hal: "CubeIDE: double-click the margin", registers: "Here: click a line number (red dot)" },
      { hal: "Resume (F8) / gdb continue", registers: "▶ Continue" },
      { hal: "Step Over (F6) / gdb next", registers: "Step over" },
      { hal: "Step Into (F5) / gdb step", registers: "Step into" },
      { hal: "Step Return (F7) / gdb finish", registers: "Step out" },
      { hal: "Variables view / gdb info locals", registers: "Debug tab: Call stack and locals" },
      { hal: "Debug view / gdb backtrace", registers: "Debug tab: Call stack" },
    ],
    checks: [
      { id: "paused", label: "You stopped the program with a breakpoint or Pause", test: (r) => r.state === "paused" },
      { id: "avg", label: "average() returns 13", test: (r, code) => !/int i = 1/.test(code) && r.mcu.ledOn("LD1") },
      { id: "green", label: "LD1 (green) is on and LD3 (red) is off", test: (r) => r.mcu.ledOn("LD1") && !r.mcu.ledOn("LD3") },
    ],
    tryNext: "Put a breakpoint on return sum / n; and change samples[] so the sum is 66. What does integer division give? Step over it and check avg.",
  },
  {
    slug: "hardfaults",
    title: "HardFaults: catch and decode a crash",
    level: "Advanced",
    track: "Debugging",
    minutes: 40,
    summary: "When a Cortex-M CPU does something impossible, it jumps to HardFault_Handler. Learn to catch it and read the fault registers that say what went wrong and where.",
    goal: "The heartbeat LED stops after one blink. Write a HardFault_Handler that records SCB->CFSR and SCB->BFAR and lights LD3, read the registers to find the bad address, fix the bug, and keep a test button (B1) that proves the handler works.",
    realWorld: "\"The board just freezes\" is the most common embedded bug report, and it is usually a HardFault. Product firmware saves CFSR, BFAR and the stacked PC to a reserved RAM area or flash before resetting, so the crash can be read back later. Interviewers ask: what is a HardFault, how do you find which line caused it, and what is the difference between a precise and an imprecise bus fault.",
    steps: [
      { title: "Run the starter", detail: "LD1 blinks once and stops. The Messages and Debug tabs say there was a HardFault and no handler, so a real chip would sit in Default_Handler forever." },
      { title: "Write the handler", detail: "Its name must be exactly HardFault_Handler, so the vector table entry 3 points to it. Copy the fault registers into globals, light LD3, then loop forever.", code: "void HardFault_Handler(void)\n{\n  fault_cfsr = SCB->CFSR;\n  fault_bfar = SCB->BFAR;\n  GPIOB->ODR |= (1 << 14);\n  while (1) { }\n}" },
      { title: "Decode CFSR", detail: "Run again and open the Debug tab. CFSR = 0x00008200: bit 9 PRECISERR (a read from an address where nothing answers) and bit 15 BFARVALID (BFAR holds that address). BFAR = 0x20080000, one byte past the end of RAM." },
      { title: "Fix the bug", detail: "Replace the hand-made pointer with a normal variable, uint32_t log_count;, and let the linker pick its address. LD1 now blinks forever." },
      { title: "Keep a test button", detail: "Add: if B1 is pressed, read *(volatile uint32_t *)0x20080000 on purpose. Press B1: LD3 lights, so you know the handler really works.", code: "if (GPIOC->IDR & (1 << 13)) {\n  uint32_t x = *(volatile uint32_t *)0x20080000;\n}" },
    ],
    hal: `// A production-style handler (stm32f7xx_it.c in a CubeIDE project).
// The CPU pushed r0-r3, r12, lr, pc and xPSR on the stack when the fault happened.
// The stacked pc is the address of the faulting instruction: look it up with
//   arm-none-eabi-addr2line -e build/app.elf 0x0800xxxx
// to get the file and line.

typedef struct { uint32_t r0, r1, r2, r3, r12, lr, pc, xpsr; } fault_frame_t;
volatile fault_frame_t last_frame;
volatile uint32_t last_cfsr, last_hfsr, last_bfar;

void HardFault_Handler_C(fault_frame_t *frame)
{
  last_frame = *frame;
  last_cfsr = SCB->CFSR;
  last_hfsr = SCB->HFSR;
  last_bfar = SCB->BFAR;
  __BKPT(0);                       // stops here when a debugger is attached
  NVIC_SystemReset();              // in the field: reset and report on the next boot
}

__attribute__((naked)) void HardFault_Handler(void)
{
  __asm volatile(
    "tst lr, #4      \\n"          // which stack was in use: MSP or PSP (an RTOS task)?
    "ite eq          \\n"
    "mrseq r0, msp   \\n"
    "mrsne r0, psp   \\n"
    "b HardFault_Handler_C \\n");
}
// CubeIDE also has Window > Show View > Fault Analyzer, which decodes all of this for you.
`,
    solution: FAULT_SOLUTION,
    starter: FAULT_STARTER,
    mapping: [
      { hal: "SCB->CFSR", registers: "0xE000ED28: why (MemManage, BusFault and UsageFault bits)" },
      { hal: "SCB->HFSR", registers: "0xE000ED2C: FORCED = 1 means a smaller fault was escalated" },
      { hal: "SCB->BFAR", registers: "0xE000ED38: the bad address, if CFSR BFARVALID = 1" },
      { hal: "SCB->SHCSR", registers: "0xE000ED24: turn on MemManage/BusFault/UsageFault handlers" },
      { hal: "SCB->CCR", registers: "0xE000ED14: DIV_0_TRP and UNALIGN_TRP make silent bugs fault" },
      { hal: "CubeIDE Fault Analyzer", registers: "Debug tab: the decoded fault and backtrace" },
    ],
    checks: [
      { id: "handler", label: "Your HardFault_Handler ran", test: (r) => !!r.fault?.handled && r.fault.handler === "HardFault_Handler" },
      { id: "cfsr", label: "It saved CFSR (PRECISERR and BFARVALID set)", test: (r) => ((Number(g(r, "fault_cfsr") ?? 0) >>> 9) & 1) === 1 && ((Number(g(r, "fault_cfsr") ?? 0) >>> 15) & 1) === 1 },
      { id: "bfar", label: "It saved BFAR = 0x20080000", test: (r) => g(r, "fault_bfar") === 0x20080000 },
      { id: "ld3", label: "LD3 lights when it faults", test: (r) => !!r.fault && r.mcu.ledOn("LD3") },
      { id: "fixed", label: "Fixed: the heartbeat keeps blinking until you press B1", test: (r) => !r.fault && (r.mcu.traces.PB0?.length ?? 0) >= 6 },
    ],
    tryNext: "Make the fault imprecise: write to 0x08000000 (flash) instead of reading. CFSR now shows IMPRECISERR and BFARVALID stays 0. Why can't the CPU tell you the address?",
  },
];

export const DEBUG_THEORY: Record<string, Theory> = {
  breakpoints: {
    terms: [
      { term: "Debugger", plain: "A tool that can stop your program, show its variables and registers, and run it one line at a time.", like: "A pause button and a magnifying glass for code." },
      { term: "Breakpoint", plain: "A mark on a line. When the CPU reaches it, it stops before running that line.", why: "You choose exactly where to look, instead of adding printf everywhere." },
      { term: "Step over", plain: "Run the current line, including any function it calls, and stop at the next line (gdb: next)." },
      { term: "Step into", plain: "If the line calls a function, stop at that function's first line (gdb: step)." },
      { term: "Step out", plain: "Run until the current function returns, then stop in the caller (gdb: finish)." },
      { term: "Call stack", plain: "The chain of function calls that led to here: average() was called by main(). Also called a backtrace.", why: "It answers \"how did I get here?\"" },
      { term: "SWD", plain: "Serial Wire Debug: the two-wire link (SWDIO, SWCLK) the ST-LINK uses to control the CPU. On the Nucleo it runs over the same USB cable." },
      { term: "Debug probe", plain: "The hardware between the PC and the chip: the ST-LINK on the Nucleo, a J-Link, or a CMSIS-DAP probe." },
    ],
    bigPicture: [
      "Inside every Cortex-M there is a debug unit. Through SWD, the ST-LINK can halt the CPU, read and write any memory or register, and set hardware breakpoints (the Cortex-M7 has 8 of them).",
      "A hardware breakpoint compares the program counter with an address. When they match, the CPU halts before running that instruction. The debugger maps your source line to that address using the .elf file's debug information.",
      "Stepping is repeated short runs: step over sets a temporary breakpoint after the current line, step out sets one at the return address.",
      "Halting a real CPU stops the code, but not the hardware: timers keep counting and a UART keeps receiving. That's why a breakpoint in fast motor or communication code can cause new errors.",
    ],
    chain: ["your source line", ".elf debug info", "address in flash", "ST-LINK over SWD", "breakpoint unit in the CPU", "CPU halts"],
    steps: [
      { title: "Stop where the data goes wrong", why: "Put the breakpoint where a value is calculated, then check it against what you expect.", code: "for (int i = 1; i < n; i++) {\n  sum += data[i];       // breakpoint here: look at i", mistake: "Putting the breakpoint on the line after the bug. Breakpoints stop BEFORE the line runs." },
      { title: "Step over, not into, library calls", why: "Step into HAL_Delay or printf and you'll spend minutes inside code that works. Step over it and only step into your own functions.", code: "int avg = average(samples, 5);   // Step into: go inside average()\nHAL_Delay(100);                   // Step over: just let it run" },
      { title: "Use Pause for a program that hangs", why: "If the board seems frozen, pause it: the debugger shows the exact line it is stuck on, usually a while loop waiting for a flag that never comes.", code: "while (!(USART3->ISR & (1 << 7))) { }   // stuck: is the USART3 clock on?" },
    ],
    remember: [
      "A breakpoint stops BEFORE its line runs.",
      "Step over for lines you trust, step into for functions you suspect, step out to get back.",
      "Frozen board? Pause it and read the line it is stuck on.",
      "Interview: \"How do you debug without printf?\" With breakpoints, watch expressions, the call stack, and live registers over SWD.",
    ],
  },
  hardfaults: {
    terms: [
      { term: "Exception", plain: "An event that makes the CPU stop what it is doing and run a handler. Interrupts are exceptions, and so are faults." },
      { term: "HardFault", plain: "Exception number 3: the CPU's \"something impossible happened\" handler. Any fault without its own enabled handler ends up here." },
      { term: "BusFault", plain: "A memory access got an error from the bus: nothing answers at that address, or the memory refused (such as a write to locked flash)." },
      { term: "UsageFault", plain: "The program asked for something illegal: an unknown instruction, or (if trapped) a divide by zero or an unaligned access." },
      { term: "MemManage fault", plain: "The memory protection unit (MPU) blocked an access. Only happens if you set the MPU up." },
      { term: "Escalation", plain: "If the BusFault, UsageFault or MemManage handler is not turned on in SHCSR, the fault becomes a HardFault and HFSR FORCED is set." },
      { term: "Precise / imprecise", plain: "Precise: the CPU knows exactly which instruction faulted (reads). Imprecise: a buffered write failed later, after the CPU had moved on, so the address is lost." },
      { term: "Stack frame", plain: "On any exception the CPU pushes 8 registers on the stack (r0-r3, r12, lr, pc, xPSR). The stacked pc tells you the faulting instruction." },
    ],
    bigPicture: [
      "A Cortex-M CPU never ignores an impossible request. It saves 8 registers on the stack, looks up entry 3 of the vector table and jumps to HardFault_Handler.",
      "The startup file (startup_stm32f767xx.s) points every handler you don't write to Default_Handler, which is just an endless loop. That's why a crash looks like a frozen board.",
      "Before jumping, the CPU writes the reason into SCB->CFSR (and the address into BFAR or MMFAR when it knows it). Reading these is the first step in every crash investigation.",
      "Some real bugs never fault: on the STM32F7 a NULL pointer points to ITCM RAM, so reads return garbage and writes silently corrupt memory, and divide by zero returns 0 unless you set DIV_0_TRP.",
    ],
    chain: ["bad access or illegal instruction", "CPU sets CFSR/BFAR", "stacks r0-r3, r12, lr, pc, xPSR", "vector table entry 3", "HardFault_Handler()", "your handler saves the evidence"],
    steps: [
      {
        title: "Catch the fault",
        why: "Without a handler, the startup file's Default_Handler loops forever with no clue left behind.",
        register: { name: "SCB->CFSR", address: "0xE000ED28", what: "Configurable Fault Status: bits 0-7 MemManage, 8-15 BusFault, 16-31 UsageFault", whyThis: "It is the only place the CPU says WHY it faulted" },
        example: {
          reg: "SCB->CFSR", start: 0, startNote: "0 after reset: no fault yet",
          ops: [{ code: "the CPU sets bits 9 and 15", op: "or", v: (1 << 9) | (1 << 15), note: "PRECISERR + BFARVALID = 0x00008200" }],
          fields: [{ name: "BFARVALID", hi: 15, lo: 15 }, { name: "PRECISERR", hi: 9, lo: 9 }],
        },
        code: "void HardFault_Handler(void)\n{\n  fault_cfsr = SCB->CFSR;\n  fault_bfar = SCB->BFAR;\n  while (1) { }\n}",
        mistake: "Misspelling the name (Hardfault_Handler). The linker doesn't complain: the vector table keeps pointing at Default_Handler.",
      },
      {
        title: "Read the address",
        why: "For a precise BusFault, BFAR holds the exact address that failed. Check BFARVALID (bit 15) first: if it is 0, BFAR is stale.",
        register: { name: "SCB->BFAR", address: "0xE000ED38", what: "BusFault Address Register", whyThis: "0x20080000 is just past the end of the 512 KB of RAM (0x20000000-0x2007FFFF)" },
        code: "if (fault_cfsr & (1 << 15)) {   // BFARVALID\n  // fault_bfar is the bad address\n}",
        math: ["RAM: 0x20000000 + 512 KB = 0x20000000 + 0x80000 = 0x20080000", "so 0x20080000 is the first address AFTER RAM"],
      },
      {
        title: "Make silent bugs loud",
        why: "Turn on the traps and separate handlers early in main(), so bugs fault where they happen instead of corrupting data.",
        register: { name: "SCB->CCR / SCB->SHCSR", address: "0xE000ED14 / 0xE000ED24", what: "CCR bit 4 DIV_0_TRP, bit 3 UNALIGN_TRP. SHCSR bits 16-18 enable MemManage, BusFault, UsageFault handlers", whyThis: "A specific handler tells you the fault type without decoding, and HFSR FORCED stays 0" },
        code: "SCB->CCR |= SCB_CCR_DIV_0_TRP_Msk;\nSCB->SHCSR |= SCB_SHCSR_USGFAULTENA_Msk | SCB_SHCSR_BUSFAULTENA_Msk;",
        mistake: "Returning from a fault handler. The CPU goes back to the instruction that faulted and faults again, forever.",
      },
    ],
    remember: [
      "Frozen board = probably a HardFault sitting in Default_Handler.",
      "CFSR says why, BFAR/MMFAR say where (check the VALID bits), the stacked PC says which instruction.",
      "Precise faults (reads) give the address; imprecise ones (buffered writes) don't.",
      "NULL and divide by zero don't fault on a Cortex-M7 unless you make them.",
      "Never return from a fault handler: save the evidence, then loop or reset.",
    ],
  },
};

const STUCK_UART = `#include "stm32f7xx.h"

int main(void)
{
  // Bug: the USART3 clock (RCC->APB1ENR bit 18) is never turned on.
  USART3->CR1 = (1 << 3) | (1 << 0);
  while (1) {
    while (!(USART3->ISR & (1 << 7))) { }   // wait for TXE
    USART3->TDR = 'A';
  }
}
`;

const STEP_INTO = `#include "stm32f7xx.h"

int square(int x)
{
  int y = x * x;
  return y;
}

int sum_of_squares(int n)
{
  int total = 0;
  for (int i = 1; i <= n; i++) {
    total += square(i);
  }
  return total;
}

int result;

int main(void)
{
  result = sum_of_squares(3);   // breakpoint here, then Step into twice
  while (1) { }
}
`;

const CONDITIONAL = `#include "stm32f7xx.h"

int hits;

int main(void)
{
  for (int i = 0; i < 100; i++) {
    if (i == 37) {
      hits++;                 // breakpoint here: it only stops when i is 37
    }
  }
  while (1) { }
}
`;

export const DEBUG_EXTRAS: Record<string, StmExtras> = {
  breakpoints: {
    examples: [
      {
        title: "Watch a loop with a breakpoint",
        code: AVG_BUGGY,
        result: "Breakpoint on line 9 (sum += data[i]). The first stop shows i = 1, sum = 0: the loop skipped data[0].",
        note: "Press Continue and watch sum at each stop: 0, 15, 26, 40, and the loop ends with 53. Only four readings were added, so 53 / 5 = 10. The fix is int i = 0.",
        check: (t) => {
          t.r.breakpoints.add(lineOf(AVG_BUGGY, "sum += data[i]"));
          t.run(50);
          const st = t.r.callStack();
          return t.r.state === "paused" && st[0].fn === "average" && st[0].locals.some(([k, v]) => k === "i" && v === 1);
        },
      },
      {
        title: "Pause a program that hangs",
        code: STUCK_UART,
        result: "Nothing is ever sent. Press Pause: it stops on line 8, the while loop waiting for TXE.",
        note: "With the USART3 clock off, every read of USART3->ISR returns 0, so TXE never looks set. Add RCC->APB1ENR |= (1 << 18); at the start and it works. On a real board the debugger shows the same thing.",
        check: (t) => {
          t.run(50);
          t.r.pause();
          t.run(5);
          return t.r.state === "paused" && t.r.pausedAt === lineOf(STUCK_UART, "while (!(USART3");
        },
      },
      {
        title: "Step into versus step over",
        code: STEP_INTO,
        result: "Step into from line 22 goes to sum_of_squares (line 11), then into square (line 5). Step out goes back up. Step over on line 13 runs square() in one go.",
        note: "The call stack shows main → sum_of_squares → square while you are inside square. That chain is exactly what gdb's backtrace prints.",
        check: (t) => {
          t.r.breakpoints.add(lineOf(STEP_INTO, "result = sum_of_squares"));
          t.run(20);
          t.r.breakpoints.clear();
          t.r.stepInto(); t.run(5);
          t.r.stepInto(); t.run(5);
          t.r.stepInto(); t.run(5);
          t.r.stepInto(); t.run(5);
          t.r.stepInto(); t.run(5);
          return t.r.callStack().map((f) => f.fn).join(">") === "square>sum_of_squares>main";
        },
      },
      {
        title: "A breakpoint that only stops on one value",
        code: CONDITIONAL,
        result: "It stops once, with i = 37. A breakpoint on the for line would stop 100 times.",
        note: "Debuggers have conditional breakpoints (gdb: break 9 if i == 37), but on a real chip they are slow: the CPU halts every time and the PC checks the condition. An if around a dummy line is the fast trick firmware engineers use.",
        check: (t) => {
          t.r.breakpoints.add(lineOf(CONDITIONAL, "hits++"));
          t.run(50);
          return t.r.state === "paused" && t.r.callStack()[0].locals.some(([k, v]) => k === "i" && v === 37);
        },
      },
    ],
    quickRef: [
      ["Action", "Here", "STM32CubeIDE", "gdb"],
      ["Start debugging", "Build and run", "F11 (Debug)", "target extended-remote :3333, load, continue"],
      ["Set a breakpoint", "Click a line number", "Double-click the margin", "break main.c:9"],
      ["Continue", "▶ Continue", "F8 Resume", "continue (c)"],
      ["Step over", "Step over", "F6", "next (n)"],
      ["Step into", "Step into", "F5", "step (s)"],
      ["Step out", "Step out", "F7", "finish"],
      ["Pause", "Pause", "Suspend", "Ctrl+C"],
      ["Variables", "Debug tab", "Variables view", "info locals, print x"],
      ["Call stack", "Debug tab", "Debug view", "backtrace (bt)"],
      ["Registers", "Registers tab", "SFRs view", "x/x 0x40020414"],
    ],
    troubleshoot: [
      { error: "The breakpoint is never hit", why: "That line never runs (the code takes another branch), or it ran before you set the breakpoint.", fix: "Set the breakpoint, then press Build and run again to start from the beginning." },
      { error: "It stops on the loop line every time round", why: "A breakpoint on a for or while line stops at every check of the condition.", fix: "Put it on a line inside the loop, or inside an if that tests the case you want." },
      { error: "CubeIDE: \"No source available\" while stepping", why: "You stepped into a library or startup code without debug information.", fix: "Step out (F7), and use step over on HAL calls." },
      { error: "CubeIDE: variables show \"optimized out\"", why: "The compiler kept the value in a register or removed it (-O2).", fix: "Debug with -O0 or -Og, or make the variable volatile while you look at it." },
      { error: "The board misbehaves only while stopped at a breakpoint", why: "Timers, UART and other hardware keep running while the CPU is halted, so buffers overrun and watchdogs fire.", fix: "Freeze the peripherals in debug mode (DBGMCU->APB1FZ for timers and the watchdog), or use breakpoints only where timing doesn't matter." },
    ],
    interview: [
      { q: "How would you find a bug on an MCU without printf?", a: "Attach a debugger over SWD, set a breakpoint where the data is produced, check variables and the call stack, step through, and watch peripheral registers. For timing bugs, toggle a spare GPIO and look at it with a logic analyser, since a breakpoint changes the timing." },
      { q: "What is the difference between a hardware and a software breakpoint?", a: "A hardware breakpoint uses a comparator in the CPU's debug unit (8 on the Cortex-M7) and works in flash. A software breakpoint replaces the instruction with BKPT, which only works in RAM, so code in flash needs hardware ones." },
      { q: "Why might a variable show \"optimized out\"?", a: "With optimisation the compiler may keep it only in a register or remove it. Build the debug configuration with -O0/-Og, or mark it volatile temporarily." },
    ],
  },
  hardfaults: {
    examples: [
      {
        title: "Divide by zero: silent, then a fault",
        code: `#include "stm32f7xx.h"

volatile int a = 10, b = 0, c;

int main(void)
{
  c = a / b;                              // no trap: c becomes 0 and nobody notices
  SCB->CCR |= SCB_CCR_DIV_0_TRP_Msk;      // now make it a UsageFault
  c = a / b;                              // HardFault (a UsageFault escalated)
  while (1) { }
}
`,
        result: "The first division sets c = 0 and the program carries on. The second one faults: CFSR = 0x02000000 (DIVBYZERO), HFSR = 0x40000000 (FORCED).",
        note: "FORCED means UsageFault_Handler wasn't turned on in SHCSR, so the fault became a HardFault. Turn on DIV_0_TRP in every project: a silent 0 is much harder to find.",
        check: (t) => { t.run(20); return t.r.fault?.cause === "DIVBYZERO" && t.r.fault.forced && t.r.fault.line === 9; },
      },
      {
        title: "A NULL pointer that does NOT crash",
        code: `#include "stm32f7xx.h"

volatile uint32_t *settings = 0;           // forgot to point it at the real settings
volatile uint32_t value;

int main(void)
{
${LED_INIT}
  *settings = 1234;                        // writes to address 0x00000000
  value = *settings;                       // reads it back: 1234
  GPIOB->ODR |= (1 << 0);                  // LD1: the program is still running
  while (1) { }
}
`,
        result: "LD1 lights. No fault at all, and value is 1234.",
        note: "On the STM32F7, address 0 is ITCM RAM, so NULL is a valid address. On a PC this would be a segfault. To catch NULL on a Cortex-M you set up the MPU to block the first bytes of memory.",
        check: (t) => { t.run(20); return !t.r.fault && t.led("LD1"); },
      },
      {
        title: "Writing to flash: an imprecise BusFault",
        code: `#include "stm32f7xx.h"

const uint32_t calibration = 100;          // const data lives in flash

int main(void)
{
  *(volatile uint32_t *)0x08000000 = 5;    // try to change flash like RAM
  while (1) { }
}
`,
        result: "HardFault. CFSR = 0x00000400 (IMPRECISERR) and BFARVALID is 0, so BFAR does not hold the address.",
        note: "Writes go through a write buffer: the CPU carries on and the error comes back a few instructions later. That's why imprecise faults don't give the address, and the stacked PC points slightly after the bad line. Flash must be unlocked and programmed through the FLASH registers.",
        check: (t) => { t.run(20); return t.r.fault?.cause === "IMPRECISERR" && t.r.fault.bfar === undefined; },
      },
      {
        title: "Runaway recursion: a stack overflow",
        code: `#include "stm32f7xx.h"

int countdown(int n)
{
  return countdown(n - 1) + 1;             // forgot: if (n == 0) return 0;
}

int main(void)
{
  countdown(10);
  while (1) { }
}
`,
        result: "HardFault with STKERR: the stack ran past the end of its RAM. The backtrace in the Debug tab shows countdown() over 100 times.",
        note: "The stack grows down from 0x20080000. Each call uses some of it. Without a stop condition it never stops growing. In an RTOS each task has its own small stack, and FreeRTOS can check for overflow (configCHECK_FOR_STACK_OVERFLOW).",
        check: (t) => { t.run(200); return t.r.fault?.cause === "STKERR" && t.r.fault.frames.length > 100; },
      },
      {
        title: "A separate UsageFault handler",
        code: `#include "stm32f7xx.h"

volatile int a = 7, b = 0, c;
volatile uint32_t usage_cfsr;

void UsageFault_Handler(void)
{
  usage_cfsr = SCB->CFSR;
  GPIOB->ODR |= (1 << 14);                 // LD3
  while (1) { }
}

int main(void)
{
${LED_INIT}
  SCB->SHCSR |= SCB_SHCSR_USGFAULTENA_Msk; // UsageFaults go to UsageFault_Handler
  SCB->CCR |= SCB_CCR_DIV_0_TRP_Msk;
  c = a / b;
  while (1) { }
}
`,
        result: "LD3 lights from UsageFault_Handler. HFSR stays 0, because nothing was escalated.",
        note: "With separate handlers you know the fault type from which handler ran. HardFault_Handler is then left for the truly serious cases, such as a fault inside a fault handler.",
        check: (t) => { t.run(20); return t.r.fault?.handler === "UsageFault_Handler" && !t.r.fault.forced && t.led("LD3"); },
      },
      {
        title: "Registers are just addresses",
        code: `#include "stm32f7xx.h"

int main(void)
{
  *(volatile uint32_t *)0x40023830 |= (1 << 1);   // RCC->AHB1ENR: GPIOB clock
  *(volatile uint32_t *)0x40020400 |= (1 << 0);   // GPIOB->MODER: PB0 output
  while (1) {
    *(volatile uint32_t *)0x40020414 ^= (1 << 0); // GPIOB->ODR: toggle LD1
    HAL_Delay(250);
  }
}
`,
        result: "LD1 blinks, exactly as with GPIOB->ODR.",
        note: "GPIOB->ODR is a macro for *(volatile uint32_t *)(0x40020400 + 0x14). Get one digit of an address wrong and you either change the wrong register or hit an address where nothing answers, which is a BusFault.",
        check: (t) => t.changes("LD1", 1100) >= 4,
      },
    ],
    quickRef: [
      ["Register", "Address", "What to look at"],
      ["SCB->CFSR", "0xE000ED28", "Bits 0-7 MemManage, 8-15 BusFault, 16-31 UsageFault. Write 1 to clear."],
      ["SCB->HFSR", "0xE000ED2C", "Bit 30 FORCED: escalated from a smaller fault. Bit 1 VECTTBL: bad vector table."],
      ["SCB->MMFAR", "0xE000ED34", "MemManage address, valid if CFSR bit 7 MMARVALID"],
      ["SCB->BFAR", "0xE000ED38", "BusFault address, valid if CFSR bit 15 BFARVALID"],
      ["SCB->SHCSR", "0xE000ED24", "Bits 16/17/18 enable MemManage / BusFault / UsageFault handlers"],
      ["SCB->CCR", "0xE000ED14", "Bit 4 DIV_0_TRP, bit 3 UNALIGN_TRP"],
      ["CFSR value", "Meaning", ""],
      ["0x00008200", "PRECISERR + BFARVALID: read from a bad address, BFAR has it", ""],
      ["0x00000400", "IMPRECISERR: a write went to a bad address (BFAR not valid)", ""],
      ["0x00001000", "STKERR: stack overflow while entering an exception", ""],
      ["0x00010000", "UNDEFINSTR: jumped into data or through a bad function pointer", ""],
      ["0x00020000", "INVSTATE: jumped to an even address (function pointer without bit 0)", ""],
      ["0x02000000", "DIVBYZERO (with DIV_0_TRP)", ""],
    ],
    troubleshoot: [
      { error: "HardFault on the first line of main()", why: "Often the clock or stack setup: a wrong stack pointer in the vector table, or code running before RAM is initialised.", fix: "Check the linker script's _estack and that the startup file is the one for your chip." },
      { error: "CFSR = 0x00020000 (INVSTATE)", why: "A jump to an address with bit 0 clear, usually a function pointer that was never set or was overwritten.", fix: "Check function pointers and callbacks are set before use. Look at the stacked LR to see who called it." },
      { error: "CFSR = 0x00000400 and the stacked PC looks wrong", why: "Imprecise faults are reported a few instructions after the bad write.", fix: "Look at the writes just before that PC. While debugging, you can make them precise by turning off write buffering (SCnSCB->ACTLR DISDEFWBUF)." },
      { error: "HardFault only with the RTOS running", why: "A task stack overflowed into another task's memory.", fix: "Give the task a bigger stack and set configCHECK_FOR_STACK_OVERFLOW to 2 with a vApplicationStackOverflowHook." },
      { error: "My handler never runs", why: "The name doesn't match the vector table exactly (HardFault_Handler, case sensitive), so the startup file's weak Default_Handler is used.", fix: "Copy the name from the startup file." },
    ],
    interview: [
      { q: "What is a HardFault and how do you debug one?", a: "The Cortex-M exception for faults with no enabled handler of their own. Read CFSR for the cause, BFAR/MMFAR for the address (if valid), and the stacked PC from the exception frame, then use addr2line on the .elf to get the source line." },
      { q: "Precise vs imprecise BusFault?", a: "Precise: the faulting instruction is known and BFAR holds the address (typically a load). Imprecise: a buffered store failed later, so neither the exact instruction nor the address is available." },
      { q: "How do you find the faulting instruction?", a: "On entry the CPU pushes r0-r3, r12, LR, PC and xPSR. Bit 2 of LR (EXC_RETURN) says whether MSP or PSP was in use. Read the stacked PC from that stack at offset 24." },
      { q: "Does dereferencing NULL crash on a Cortex-M?", a: "Not by default. Address 0 is usually the vector table or ITCM/flash, which is readable. You need the MPU to make address 0 fault." },
      { q: "What do you do in a HardFault handler in a shipped product?", a: "Save CFSR, HFSR, BFAR and the stacked registers to RAM that survives reset (or flash), then reset with NVIC_SystemReset(), and report the crash on the next boot." },
    ],
  },
};
