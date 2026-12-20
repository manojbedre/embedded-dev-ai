// Cortex-M7 faults as the simulator models them. A fault is raised by a bad memory
// access, a trapped divide by zero or a stack overflow; the Runner then records the
// fault registers in SCB (CFSR, HFSR, BFAR) and jumps to HardFault_Handler, just like
// the real chip does.

export type FaultCause = "IACCVIOL" | "DACCVIOL" | "PRECISERR" | "IMPRECISERR" | "STKERR" | "UNDEFINSTR" | "UNALIGNED" | "DIVBYZERO";
export type FaultGroup = "MemManage" | "BusFault" | "UsageFault";

/** Bit of each cause in SCB->CFSR (ARMv7-M Architecture Reference Manual, B3.2.15). */
export const CFSR_BIT: Record<FaultCause, number> = {
  IACCVIOL: 0, DACCVIOL: 1, PRECISERR: 9, IMPRECISERR: 10, STKERR: 12, UNDEFINSTR: 16, UNALIGNED: 24, DIVBYZERO: 25,
};
export const CFSR_MMARVALID = 7;
export const CFSR_BFARVALID = 15;
export const HFSR_FORCED = 30;
/** SHCSR enable bit for each configurable fault. */
export const SHCSR_ENABLE: Record<FaultGroup, number> = { MemManage: 16, BusFault: 17, UsageFault: 18 };

export const faultGroup = (c: FaultCause): FaultGroup => {
  const bit = CFSR_BIT[c];
  return bit < 8 ? "MemManage" : bit < 16 ? "BusFault" : "UsageFault";
};

/** Plain-language explanation of each CFSR bit, for the fault panel and the lessons. */
export const CFSR_EXPLAIN: { bit: number; name: string; group: FaultGroup | "valid"; text: string }[] = [
  { bit: 0, name: "IACCVIOL", group: "MemManage", text: "Tried to run code from an address the MPU forbids (or a non-executable region)." },
  { bit: 1, name: "DACCVIOL", group: "MemManage", text: "A load or store broke an MPU rule. MMFAR holds the address." },
  { bit: 7, name: "MMARVALID", group: "valid", text: "MMFAR holds the address that caused the MemManage fault." },
  { bit: 8, name: "IBUSERR", group: "BusFault", text: "Bus error while fetching an instruction." },
  { bit: 9, name: "PRECISERR", group: "BusFault", text: "Precise bus error: a read from an address where nothing answers. BFAR holds the exact address and the stacked PC is the faulting instruction." },
  { bit: 10, name: "IMPRECISERR", group: "BusFault", text: "Imprecise bus error: a buffered write went to a bad address. The CPU had already moved on, so BFAR is not valid and the stacked PC points a few instructions later." },
  { bit: 12, name: "STKERR", group: "BusFault", text: "Bus error while pushing registers on exception entry: almost always the stack ran past the end of RAM (stack overflow)." },
  { bit: 15, name: "BFARVALID", group: "valid", text: "BFAR holds the address that caused the BusFault." },
  { bit: 16, name: "UNDEFINSTR", group: "UsageFault", text: "The CPU hit an instruction it doesn't know: often a jump through a corrupted or NULL function pointer." },
  { bit: 17, name: "INVSTATE", group: "UsageFault", text: "Tried to run in ARM state (bit 0 of a jump address was 0). Cortex-M only runs Thumb code." },
  { bit: 24, name: "UNALIGNED", group: "UsageFault", text: "An unaligned access while SCB->CCR UNALIGN_TRP is set." },
  { bit: 25, name: "DIVBYZERO", group: "UsageFault", text: "Integer divide by zero while SCB->CCR DIV_0_TRP is set." },
];

/** Thrown by the MCU or runtime; the Runner turns it into a fault. */
export class FaultSignal extends Error {
  line = 0;
  frames: { fn: string; line: number }[] = [];
  constructor(public cause: FaultCause, message: string, public addr?: number) {
    super(message);
  }
}

/** What the debugger shows after a fault. */
export interface FaultInfo {
  cause: FaultCause;
  group: FaultGroup;
  /** The handler that ran (or that the chip would run), e.g. HardFault_Handler. */
  handler: string;
  /** True when the fault was escalated to HardFault (HFSR FORCED). */
  forced: boolean;
  /** True when the program defines the handler, so it is running now. */
  handled: boolean;
  cfsr: number;
  hfsr: number;
  bfar?: number;
  line: number;
  frames: { fn: string; line: number }[];
  message: string;
}

export const hex32 = (v: number) => "0x" + (v >>> 0).toString(16).toUpperCase().padStart(8, "0");

/** Decode CFSR into the names of the bits that are set. */
export function decodeCfsr(cfsr: number) {
  return CFSR_EXPLAIN.filter((b) => (cfsr >>> b.bit) & 1);
}
