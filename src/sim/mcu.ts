// A register-level model of the STM32F767ZI on a NUCLEO-F767ZI board.
// It models only what the lessons use: RCC clock gates, GPIO, SYSCFG EXTI
// routing, EXTI, NVIC enables and USART3 (the ST-Link virtual COM port).

import type { ArrVal } from "./runtime";
import {
  PERIPHERALS,
  PERIPHERAL_BY_NAME,
  findRegister,
  regKey,
  extiIrqForLine,
  TIMER_PINS,
  ADC_PINS,
  type PeripheralDef,
  type RegisterDef,
} from "./registers";
import { FaultSignal, hex32 } from "./fault";

export const HSI_HZ = 16_000_000;
export const TERMINAL_BAUD = 115200;

/** Board wiring on the NUCLEO-F767ZI (UM1974). */
export const BOARD = {
  leds: [
    { id: "LD1", color: "green", port: "B", pin: 0 },
    { id: "LD2", color: "blue", port: "B", pin: 7 },
    { id: "LD3", color: "red", port: "B", pin: 14 },
  ],
  button: { id: "B1", port: "C", pin: 13 },
  uart: { periph: "USART3", tx: { port: "D", pin: 8 }, rx: { port: "D", pin: 9 }, af: 7 },
  /** Arduino header D15/D14: I2C1 SCL on PB8, SDA on PB9, AF4. */
  i2c: { scl: { port: "B", pin: 8 }, sda: { port: "B", pin: 9 }, af: 4 },
  /** Arduino header D13/D12/D11 and D10: SPI1 SCK PA5, MISO PA6, MOSI PA7 (AF5), chip select PD14. */
  spi: { sck: { port: "A", pin: 5 }, miso: { port: "A", pin: 6 }, mosi: { port: "A", pin: 7 }, cs: { port: "D", pin: 14 }, af: 5 },
} as const;

/** The simulated I2C temperature sensor at address 0x48, with an LM75-style register layout. */
export const TEMP_SENSOR_ADDR = 0x48;
/** The simulated SPI motion sensor's identity register and value. */
export const MOTION_WHO_AM_I = { reg: 0x0f, value: 0x33 };

export const SIGNALS = [
  { id: "PB0", label: "PB0 · LD1 green" },
  { id: "PB7", label: "PB7 · LD2 blue" },
  { id: "PB14", label: "PB14 · LD3 red" },
  { id: "PC13", label: "PC13 · B1 button" },
  { id: "PD8", label: "PD8 · USART3 TX" },
] as const;

export type NoteLevel = "info" | "warn" | "error";
export interface Note {
  id: string;
  level: NoteLevel;
  text: string;
  time: number;
}

export interface WriteRecord {
  time: number;
  key: string;
  before: number;
  after: number;
  source: string;
}

export interface TracePoint {
  t: number;
  v: 0 | 1;
}

const PORTS = "ABCDEFG";
const TIMERS = ["TIM2", "TIM3", "TIM4"] as const;
/** The Nucleo's ST-LINK feeds the F767's OSC_IN with a ready-made 8 MHz clock (MCO), used with HSEBYP. */
export const HSE_HZ = 8_000_000;
const AHB_DIV = [1, 1, 1, 1, 1, 1, 1, 1, 2, 4, 8, 16, 64, 128, 256, 512];
const APB_DIV = [1, 1, 1, 1, 2, 4, 8, 16];
const SRC_NAMES = ["HSI", "HSE", "PLL", "(invalid)"];
/** Flash wait states needed at a given HCLK (2.7 to 3.6 V): one per started 30 MHz. RM0410 table 7. */
export const flashLatencyFor = (hz: number) => Math.max(0, Math.ceil(hz / 30e6 - 1e-9) - 1);

export interface ClockInfo {
  sws: number; source: string;
  pllSrc: "HSI" | "HSE"; m: number; n: number; p: number;
  vcoIn: number; vco: number; pllOut: number; pllProblem: string | null;
  hsi: boolean; hse: boolean; hseBypass: boolean; pll: boolean;
  sysclk: number; hclk: number; pclk1: number; pclk2: number; timclk1: number; timclk2: number;
  latency: number; latencyNeeded: number; overdrive: boolean;
}

/** Where a running counter was at a known moment, so CNT can be worked out for any later time. */
interface TimerState {
  base: number;
  t0: number;
  wraps: number;
}

const mhz = (hz: number) => `${+(hz / 1e6).toFixed(2)} MHz`;

export class Mcu {
  regs = new Map<string, number>();
  now = 0;
  buttonPressed = false;
  /** Real pin levels (IDR of ports A..G) from a board running a flashed program. When set, the board picture shows them. */
  mirror: number[] | null = null;
  uartOut = "";
  /** Every byte that reached USART3's receiver, as text. */
  uartIn = "";
  notes: Note[] = [];
  writes: WriteRecord[] = [];
  traces: Record<string, TracePoint[]> = {};
  /** Which source is writing right now (a line number or a HAL function). */
  source = "";
  /** Called with the bus address and new value of every register that changes (used to mirror to a real board). */
  onWrite: ((addr: number, value: number, key: string) => void) | null = null;
  /** Live IDR of ports A..G from a real board. When set, input pins read these levels. */
  external: number[] | null = null;
  /** Pins a virtual button is holding right now ("F13" -> 0 for a button to GND, "C13" -> 1 for B1). */
  forced = new Map<string, 0 | 1>();

  private isr = 0xc0; // TXE and TC set after reset
  private rdr = 0;
  private txBusyUntil = 0;
  private rxQueue: number[] = [];
  /** Program arrays that were given a RAM address (for DMA), and the next free address. */
  private mem: { base: number; arr: ArrVal }[] = [];
  private nextAddr = 0x20020000;
  private rxNext = 0;
  private lastLevels: Record<string, 0 | 1> = {};
  private tim: Record<string, TimerState> = {};
  /** Voltage on each analog pin, keyed like "PA3". Set from the board view's knobs. */
  analog: Record<string, number> = { PA3: 1.65, PC0: 0.8, PC3: 2.5 };
  /** Signal generator on PA0 (TIM2_CH1): a 50 % square wave, 0 = off. */
  signalHz = 0;
  /** Raw 12-bit results from a real board's ADC, by channel. When present they replace the knobs. */
  externalAdc: Record<number, number> = {};
  /** ADC channels whose value comes from the real board's pin. The rest use the web slider, even on a real board. */
  adcFromPin = new Set<number>();
  /** ADC channels the program has converted since the last reset (to show only knobs in use). */
  adcUsed = new Set<number>();
  private adcDoneAt = 0;
  /** Temperature the simulated I2C sensor reports, in degrees C. */
  temperature = 24.5;
  private i2c = { active: false, read: false, left: 0, nextAt: 0, phase: "idle" as "idle" | "addr" | "byte", ptr: 0, idx: 0, wrote: 0, txPending: false };
  private spiRx: number[] = [];
  private spiCsLow = false;
  private spiDev = { cmd: -1, addr: 0, ctrl: 0 };
  /** Bytes seen on the SPI bus, for the instruments: [mosi, miso]. */
  spiLog: [number, number][] = [];
  /** I2C transactions seen on the bus, for the instruments. */
  i2cLog: string[] = [];

  constructor() {
    this.reset();
  }

  reset() {
    this.adcUsed.clear();
    this.forced.clear();
    this.regs.clear();
    for (const p of PERIPHERALS) {
      for (const r of p.registers) {
        const n = r.count ?? 0;
        if (n) for (let i = 0; i < n; i++) this.regs.set(regKey(p.name, r.name, i), r.reset);
        else this.regs.set(regKey(p.name, r.name), r.reset);
      }
    }
    this.now = 0;
    this.buttonPressed = false;
    this.uartOut = "";
    this.uartIn = "";
    this.notes = [];
    this.writes = [];
    this.isr = 0xc0;
    this.rdr = 0;
    this.txBusyUntil = 0;
    this.rxQueue = [];
    this.mem = [];
    this.ram.clear();
    this.nextAddr = 0x20020000;
    this.rxNext = 0;
    this.traces = {};
    this.lastLevels = {};
    this.tim = {};
    this.adcDoneAt = 0;
    this.i2c = { active: false, read: false, left: 0, nextAt: 0, phase: "idle", ptr: 0, idx: 0, wrote: 0, txPending: false };
    this.spiRx = [];
    this.spiCsLow = false;
    this.spiDev = { cmd: -1, addr: 0, ctrl: 0 };
    this.spiLog = [];
    this.i2cLog = [];
    for (const t of TIMERS) this.tim[t] = { base: 0, t0: 0, wraps: 0 };
    for (const s of SIGNALS) {
      const lvl = this.signalLevel(s.id);
      this.traces[s.id] = [{ t: 0, v: lvl }];
      this.lastLevels[s.id] = lvl;
    }
  }

  note(id: string, level: NoteLevel, text: string) {
    if (this.notes.some((n) => n.id === id)) return;
    this.notes.push({ id, level, text, time: this.now });
  }

  // ---------- clocks ----------

  clockOn(p: PeripheralDef): boolean {
    if (!p.clock) return true;
    return ((this.raw("RCC", p.clock.reg) >>> p.clock.bit) & 1) === 1;
  }

  private raw(periph: string, reg: string, index?: number) {
    return this.regs.get(regKey(periph, reg, index)) ?? 0;
  }

  private setRaw(periph: string, reg: string, value: number, index?: number) {
    this.regs.set(regKey(periph, reg, index), value >>> 0);
  }

  // ---------- memory addresses and DMA1 ----------

  /** The RAM address of a program array, so it can be handed to the DMA. Stable for the array's life. */
  addressOf(arr: ArrVal): number {
    const hit = this.mem.find((m) => m.arr === arr);
    if (hit) return hit.base;
    const base = this.nextAddr;
    this.nextAddr += Math.ceil((arr.a.length * (arr.w ?? 1)) / 4) * 4 + 16;
    this.mem.push({ base, arr });
    return base;
  }

  /** Bytes written through pointers to RAM that no program array owns (little-endian). */
  private ram = new Map<number, number>();
  private regMap: Map<number, { p: PeripheralDef; r: RegisterDef; index?: number }> | null = null;

  /** Which register lives at a bus address (word aligned), if the simulator models it. */
  regAt(addr: number) {
    if (!this.regMap) {
      this.regMap = new Map();
      for (const p of PERIPHERALS) for (const r of p.registers) {
        if (r.count) for (let i = 0; i < r.count; i++) this.regMap.set((p.base + r.offset + i * 4) >>> 0, { p, r, index: i });
        else this.regMap.set((p.base + r.offset) >>> 0, { p, r });
      }
    }
    return this.regMap.get((addr & ~3) >>> 0);
  }

  /** The memory region an address falls in, as on the STM32F767 memory map (RM0410 2.2). */
  static region(addr: number): "itcm" | "flash" | "sysmem" | "sram" | "periph" | "ppb" | "none" {
    addr >>>= 0;
    if (addr < 0x4000) return "itcm";
    if ((addr >= 0x00200000 && addr < 0x00400000) || (addr >= 0x08000000 && addr < 0x08200000)) return "flash";
    if (addr >= 0x1ff00000 && addr < 0x1ff10000) return "sysmem";
    if (addr >= 0x20000000 && addr < 0x20080000) return "sram";
    if (addr >= 0x40000000 && addr < 0x60000000) return "periph";
    if (addr >= 0xe0000000 && addr < 0xe0100000) return "ppb";
    return "none";
  }

  private ramByte(addr: number) {
    const at = this.memAt(addr);
    if (at) return at.arr.a[at.i] & 0xff;
    return this.ram.get(addr) ?? 0;
  }

  /** A load through a pointer: *(volatile uint32_t *)addr. Throws FaultSignal where the chip would fault. */
  busRead(addr: number, width: 8 | 16 | 32): number {
    addr >>>= 0;
    const size = width / 8;
    if (addr % size && size > 1 && (this.raw("SCB", "CCR") & (1 << 3))) {
      throw new FaultSignal("UNALIGNED", `Unaligned ${width}-bit read at ${hex32(addr)} with SCB->CCR UNALIGN_TRP set`);
    }
    const region = Mcu.region(addr);
    if (region === "periph" || region === "ppb") {
      const hit = this.regAt(addr);
      if (!hit) {
        this.note(`unmodelled-${addr & ~0x3ff}`, "info", `Nothing at ${hex32(addr)} is modelled in this simulator, so the read returned 0. On the chip this may be a peripheral the lessons don't use.`);
        return 0;
      }
      const v = this.read(hit.p.name, hit.r.name, hit.index, width === 32 ? undefined : width);
      const shift = (addr & 3) * 8;
      return width === 32 ? v >>> 0 : (v >>> shift) & (width === 8 ? 0xff : 0xffff);
    }
    if (region === "itcm" || region === "sram") {
      const at = this.memAt(addr);
      if (at && size === (at.arr.w ?? 1)) return at.arr.a[at.i] >>> 0;
      let v = 0;
      for (let i = size - 1; i >= 0; i--) v = (v << 8) | this.ramByte(addr + i);
      return v >>> 0;
    }
    if (region === "flash") {
      // The vector table: initial stack pointer, then the reset handler (Thumb bit set). The rest reads as erased flash.
      const off = addr & 0x1fffff;
      const word = off < 4 ? 0x20080000 : off < 8 ? 0x08000199 : 0xffffffff;
      return width === 32 ? word >>> 0 : (word >>> ((addr & 3) * 8)) & (width === 8 ? 0xff : 0xffff);
    }
    if (region === "sysmem") {
      if ((addr & ~1) === 0x1ff0f442) return 2048; // flash size in KB
      return 0;
    }
    throw new FaultSignal("PRECISERR", `Read from ${hex32(addr)}: nothing on the bus answers at this address`, addr);
  }

  /** A store through a pointer. Writes to flash or to nowhere fault like on the chip (imprecise BusFault). */
  busWrite(addr: number, value: number, width: 8 | 16 | 32) {
    addr >>>= 0;
    value >>>= 0;
    const size = width / 8;
    if (addr % size && size > 1 && (this.raw("SCB", "CCR") & (1 << 3))) {
      throw new FaultSignal("UNALIGNED", `Unaligned ${width}-bit write at ${hex32(addr)} with SCB->CCR UNALIGN_TRP set`);
    }
    const region = Mcu.region(addr);
    if (region === "periph" || region === "ppb") {
      const hit = this.regAt(addr);
      if (!hit) {
        this.note(`unmodelled-${addr & ~0x3ff}`, "info", `Nothing at ${hex32(addr)} is modelled in this simulator, so the write was ignored.`);
        return;
      }
      const shift = (addr & 3) * 8;
      this.write(hit.p.name, hit.r.name, width === 32 ? value : value << shift, hit.index, width === 32 ? undefined : width);
      return;
    }
    if (region === "itcm" || region === "sram") {
      const at = this.memAt(addr);
      if (at && size === (at.arr.w ?? 1)) { at.arr.a[at.i] = width === 32 ? value : value & ((1 << width) - 1); return; }
      for (let i = 0; i < size; i++) {
        const b = (value >>> (8 * i)) & 0xff;
        const el = this.memAt(addr + i);
        if (el) el.arr.a[el.i] = b; else this.ram.set(addr + i, b);
      }
      if (addr < 8) this.note("null-write", "warn", `Wrote to address ${hex32(addr)} (a NULL pointer). On the STM32F7 that is ITCM RAM, so nothing crashed: the bug just silently corrupts memory.`);
      return;
    }
    if (region === "flash") {
      throw new FaultSignal("IMPRECISERR", `Write to flash at ${hex32(addr)}: flash is read-only until it is unlocked and programmed through the FLASH registers`, addr);
    }
    throw new FaultSignal("IMPRECISERR", `Write to ${hex32(addr)}: nothing on the bus answers at this address`, addr);
  }

  /** Raw SCB register value, for the fault logic. */
  scb(reg: string) { return this.raw("SCB", reg); }
  setScb(reg: string, value: number) { this.setRaw("SCB", reg, value); }

  /** The array element at a RAM address, or null if no array lives there. */
  private memAt(addr: number): { arr: ArrVal; i: number } | null {
    for (const m of this.mem) {
      const w = m.arr.w ?? 1;
      const off = addr - m.base;
      if (off >= 0 && off < m.arr.a.length * w && off % w === 0) return { arr: m.arr, i: off / w };
    }
    return null;
  }

  private dmaStreamNo(periph: string) { return Number(periph.slice(-1)); }

  /** Bit offset of a stream's flags in LISR/HISR: FEIF +0, DMEIF +2, TEIF +3, HTIF +4, TCIF +5. */
  private dmaFlagShift(n: number) { return [0, 6, 16, 22][n % 4]; }

  private dmaSetFlag(n: number, bit: number) {
    const reg = n < 4 ? "LISR" : "HISR";
    this.setRaw("DMA1", reg, this.raw("DMA1", reg) | (1 << (this.dmaFlagShift(n) + bit)));
  }

  private dmaFlags(n: number): number {
    return (this.raw("DMA1", n < 4 ? "LISR" : "HISR") >>> this.dmaFlagShift(n)) & 0x3d;
  }

  /** What a stream may legally carry here: USART3 TX on stream 3 and RX on stream 1, both channel 4. */
  private dmaRole(n: number): "tx" | "rx" | null {
    const cr = this.raw(`DMA1_Stream${n}`, "CR");
    const ch = (cr >>> 25) & 7, dir = (cr >>> 6) & 3;
    if (n === 3 && ch === 4 && dir === 1) return "tx";
    if (n === 1 && ch === 4 && dir === 0) return "rx";
    return null;
  }

  private dmaTotal: Record<number, number> = {};

  private dmaWrite(periph: string, reg: string, before: number, value: number) {
    const n = this.dmaStreamNo(periph);
    const key = regKey(periph, reg);
    const enabled = (this.raw(periph, "CR") & 1) === 1;
    if (reg !== "CR" && enabled) {
      this.note(`dma-busy-${n}-${reg}`, "error", `${periph}->${reg} was written while the stream is enabled, so the DMA ignored it. Clear EN (CR bit 0), wait until it reads 0, then change ${reg}.`);
      return;
    }
    if (reg !== "CR") { this.setRaw(periph, reg, value); this.log(key, before, value); return; }
    this.setRaw(periph, "CR", value);
    this.log(key, before, value);
    if (!(value & 1) || enabled) return;
    // EN rising: check the setup the way the hardware would and explain what it means.
    const flags = this.dmaFlags(n);
    if (flags & (1 << 5)) this.note(`dma-tcif-${n}`, "warn", `Stream ${n} was enabled while its old transfer-complete flag (TCIF${n}) was still set. Clear it first with DMA1->${n < 4 ? "LIFCR" : "HIFCR"}, or the next interrupt fires at once.`);
    const role = this.dmaRole(n);
    const ch = (value >>> 25) & 7, dir = (value >>> 6) & 3;
    const par = this.raw(periph, "PAR") >>> 0, m0 = this.raw(periph, "M0AR") >>> 0, ndtr = this.raw(periph, "NDTR") & 0xffff;
    if (!role) {
      this.note(`dma-role-${n}`, "error",
        `DMA1 stream ${n} channel ${ch} with DIR = ${dir.toString(2).padStart(2, "0")} is not connected to anything this simulator models. USART3 TX is stream 3 channel 4, memory to peripheral (DIR = 01); USART3 RX is stream 1 channel 4, peripheral to memory (DIR = 00). RM0410 table 27.`);
      return;
    }
    const wantPar = role === "tx" ? 0x40004828 : 0x40004824;
    if (par !== wantPar) {
      this.note(`dma-par-${n}`, "error", `PAR is 0x${par.toString(16).toUpperCase()}, but for USART3 ${role.toUpperCase()} it must be the address of ${role === "tx" ? "TDR" : "RDR"}: (uint32_t)&USART3->${role === "tx" ? "TDR" : "RDR"} = 0x${wantPar.toString(16).toUpperCase()}.`);
      this.dmaSetFlag(n, 3);
      this.setRaw(periph, "CR", value & ~1);
      return;
    }
    if (!this.memAt(m0)) {
      this.note(`dma-m0-${n}`, "error", `M0AR = 0x${m0.toString(16).toUpperCase()} does not point at any of your arrays. Write M0AR = (uint32_t)buf; with the array itself.`);
      this.dmaSetFlag(n, 3);
      this.setRaw(periph, "CR", value & ~1);
      return;
    }
    if (!ndtr) {
      this.note(`dma-ndtr-${n}`, "error", "NDTR is 0, so there is nothing to transfer. Set NDTR to the number of bytes before setting EN.");
      this.setRaw(periph, "CR", value & ~1);
      return;
    }
    if (!(value & (1 << 10))) this.note(`dma-minc-${n}`, "warn", "MINC (CR bit 10) is 0, so the DMA uses the same memory byte over and over. Set MINC to walk through the buffer.");
    this.dmaTotal[n] = ndtr;
    const cr3 = this.raw("USART3", "CR3");
    const req = role === "tx" ? 7 : 6;
    if (!(cr3 & (1 << req))) this.note(`dma-req-${n}`, "info", `Stream ${n} is armed and waiting. It moves a byte only when USART3 asks for one: set USART3->CR3 bit ${req} (${role === "tx" ? "DMAT" : "DMAR"}).`);
    this.dmaService();
  }

  /** One data item moved by stream n: count down, set HT/TC flags, stop or wrap around. */
  private dmaStep(n: number) {
    const periph = `DMA1_Stream${n}`;
    const cr = this.raw(periph, "CR");
    const total = this.dmaTotal[n] || 1;
    let left = (this.raw(periph, "NDTR") & 0xffff) - 1;
    if (left === Math.floor(total / 2)) this.dmaSetFlag(n, 4);
    if (left <= 0) {
      this.dmaSetFlag(n, 5);
      if (cr & (1 << 8)) left = total;                    // circular: start over
      else { left = 0; this.setRaw(periph, "CR", cr & ~1); }
    }
    this.setRaw(periph, "NDTR", left);
  }

  /** Address of the next memory item of a running stream. */
  private dmaMemAddr(n: number): number {
    const periph = `DMA1_Stream${n}`;
    const cr = this.raw(periph, "CR");
    const size = 1 << ((cr >>> 13) & 3);
    const done = (this.dmaTotal[n] || 0) - (this.raw(periph, "NDTR") & 0xffff);
    return (this.raw(periph, "M0AR") >>> 0) + ((cr & (1 << 10)) ? done * size : 0);
  }

  /** USART3 asks for the next byte whenever TDR is empty and DMAT is set. */
  private dmaService() {
    const n = 3;
    if (!(this.raw("DMA1_Stream3", "CR") & 1) || this.dmaRole(n) !== "tx") return;
    if (!(this.raw("USART3", "CR3") & (1 << 7)) || !(this.isr & (1 << 7)) || !this.clockOn(PERIPHERAL_BY_NAME.DMA1)) return;
    const at = this.memAt(this.dmaMemAddr(n));
    if (!at) { this.dmaSetFlag(n, 3); this.setRaw("DMA1_Stream3", "CR", this.raw("DMA1_Stream3", "CR") & ~1); return; }
    this.transmit(at.arr.a[at.i] & 0xff);
    this.dmaStep(n);
  }

  /** A received byte goes straight to memory when DMAR is set and stream 1 is running. */
  private dmaReceive(byte: number): boolean {
    const n = 1;
    if (!(this.raw("USART3", "CR3") & (1 << 6)) || !(this.raw("DMA1_Stream1", "CR") & 1) || this.dmaRole(n) !== "rx") return false;
    const at = this.memAt(this.dmaMemAddr(n));
    if (!at) return false;
    at.arr.a[at.i] = byte & 0xff;
    this.dmaStep(n);
    return true;
  }

  // ---------- system clock tree (RCC CR, PLLCFGR, CFGR, FLASH ACR, PWR) ----------

  /** Everything about the clock tree right now, for the clock diagram and the checks. */
  clockInfo(): ClockInfo {
    const cr = this.raw("RCC", "CR"), pll = this.raw("RCC", "PLLCFGR"), cfgr = this.raw("RCC", "CFGR");
    const pllSrc = (pll >>> 22) & 1 ? "HSE" : "HSI";
    const m = pll & 0x3f, n = (pll >>> 6) & 0x1ff, p = 2 * (((pll >>> 16) & 3) + 1);
    const srcHz = pllSrc === "HSE" ? HSE_HZ : HSI_HZ;
    const vcoIn = m ? srcHz / m : 0, vco = vcoIn * n, pllOut = vco / p;
    const sws = (cfgr >>> 2) & 3;
    return {
      sws, source: SRC_NAMES[sws], pllSrc, m, n, p, vcoIn, vco, pllOut, pllProblem: this.pllProblem(),
      hsi: (cr & 2) !== 0, hse: (cr & (1 << 17)) !== 0, hseBypass: (cr & (1 << 18)) !== 0, pll: (cr & (1 << 25)) !== 0,
      sysclk: this.sysclk(), hclk: this.hclk(), pclk1: this.pclk1(), pclk2: this.pclk2(), timclk1: this.timclk1(),
      timclk2: this.pclk2() * (APB_DIV[(cfgr >>> 13) & 7] > 1 ? 2 : 1),
      latency: this.raw("FLASH", "ACR") & 0xf, latencyNeeded: flashLatencyFor(this.hclk()),
      overdrive: (this.raw("PWR", "CSR1") & (1 << 17)) !== 0,
    };
  }

  private pllProblem(): string | null {
    const pll = this.raw("RCC", "PLLCFGR");
    const srcHz = (pll >>> 22) & 1 ? HSE_HZ : HSI_HZ;
    const m = pll & 0x3f, n = (pll >>> 6) & 0x1ff, p = 2 * (((pll >>> 16) & 3) + 1);
    if (m < 2) return `PLLM = ${m}, but M must be 2 to 63.`;
    if (n < 50 || n > 432) return `PLLN = ${n}, but N must be 50 to 432.`;
    const vcoIn = srcHz / m, vco = vcoIn * n;
    if (vcoIn < 0.95e6 || vcoIn > 2.1e6) return `The VCO input is ${mhz(vcoIn)} (source / M). It must be 1 to 2 MHz: pick M so that source / M is about 2 MHz.`;
    if (vco < 100e6 || vco > 432e6) return `The VCO runs at ${mhz(vco)} (VCO input x N). It must be 100 to 432 MHz.`;
    if (vco / p > 216e6) return `The PLL output would be ${mhz(vco / p)}, over the 216 MHz limit.`;
    return null;
  }

  private srcHz(sw: number): number {
    if (sw === 0) return HSI_HZ;
    if (sw === 1) return HSE_HZ;
    const pll = this.raw("RCC", "PLLCFGR");
    const srcHz = (pll >>> 22) & 1 ? HSE_HZ : HSI_HZ;
    const m = pll & 0x3f, n = (pll >>> 6) & 0x1ff, p = 2 * (((pll >>> 16) & 3) + 1);
    return m ? (srcHz / m) * n / p : 0;
  }

  sysclk(): number { return this.srcHz((this.raw("RCC", "CFGR") >>> 2) & 3); }
  hclk(): number { return this.sysclk() / AHB_DIV[(this.raw("RCC", "CFGR") >>> 4) & 15]; }
  pclk1(): number { return this.hclk() / APB_DIV[(this.raw("RCC", "CFGR") >>> 10) & 7]; }
  pclk2(): number { return this.hclk() / APB_DIV[(this.raw("RCC", "CFGR") >>> 13) & 7]; }
  /** TIM2..7 run from APB1, at twice PCLK1 whenever APB1 is divided. */
  timclk1(): number { return this.pclk1() * (APB_DIV[(this.raw("RCC", "CFGR") >>> 10) & 7] > 1 ? 2 : 1); }

  /** Freeze every timer's count before its clock changes, so it carries on from where it was. */
  private rebaseTimers() {
    for (const name of TIMERS) {
      if (!this.timRunning(name)) continue;
      const cnt = this.timCnt(name);
      this.setRaw(name, "CNT", cnt);
      this.tim[name] = { base: cnt, t0: this.now, wraps: 0 };
    }
  }

  private srcReady(sw: number, cr = this.raw("RCC", "CR")): boolean {
    if (sw === 0) return (cr & 2) !== 0;
    if (sw === 1) return (cr & (1 << 17)) !== 0;
    if (sw === 2) return (cr & (1 << 25)) !== 0;
    return false;
  }

  private rccWrite(reg: string, before: number, value: number) {
    const key = regKey("RCC", reg);
    const cfgr = this.raw("RCC", "CFGR");
    const sws = (cfgr >>> 2) & 3;
    if (reg === "PLLCFGR") {
      if (this.raw("RCC", "CR") & (1 << 24)) {
        this.note("pll-cfg-on", "error", "RCC->PLLCFGR was written while the PLL is on, so the chip ignores it. Configure the PLL first, then set PLLON.");
        return;
      }
      this.setRaw("RCC", reg, value);
      this.log(key, before, value);
      return;
    }
    if (reg === "CR") {
      let v = value & ~((1 << 1) | (1 << 17) | (1 << 25)); // RDY bits are read-only
      const pllHse = ((this.raw("RCC", "PLLCFGR") >>> 22) & 1) === 1;
      // A clock that is driving the CPU can't be switched off.
      if (!(v & 1) && (sws === 0 || (sws === 2 && !pllHse))) v |= 1;
      if (!(v & (1 << 16)) && (sws === 1 || (sws === 2 && pllHse))) v |= 1 << 16;
      if (!(v & (1 << 24)) && sws === 2) v |= 1 << 24;
      // HSEBYP can only change while HSE is off.
      if ((before & (1 << 16)) && ((v ^ before) & (1 << 18))) v = (v & ~(1 << 18)) | (before & (1 << 18));
      if (v & 1) v |= 1 << 1;
      if (v & (1 << 16)) {
        if (v & (1 << 18)) v |= 1 << 17;
        else this.note("hse-no-bypass", "error", "HSEON is set but HSERDY never comes: the Nucleo has no crystal on OSC_IN, it gets a ready-made 8 MHz clock from the ST-LINK. Set HSEBYP (bit 18) together with HSEON: RCC->CR |= (1 << 18) | (1 << 16);");
      }
      if (v & (1 << 24)) {
        const problem = this.pllProblem();
        const src = pllHse ? (v & (1 << 17)) !== 0 : (v & 2) !== 0;
        if (problem) this.note("pll-bad", "error", `PLLON is set but the PLL can't lock, so PLLRDY stays 0. ${problem}`);
        else if (!src) this.note("pll-nosrc", "warn", `PLLON is set but its source (${pllHse ? "HSE" : "HSI"}) isn't ready yet, so PLLRDY stays 0 until it is.`);
        else v |= 1 << 25;
      }
      this.setRaw("RCC", "CR", v);
      this.log(key, before, v);
      return;
    }
    // CFGR
    const sw = value & 3;
    let next = (value & ~(3 << 2)) >>> 0;
    if (sw === 3) this.note("sw-3", "error", "SW = 11 is not a valid clock. Use 00 (HSI), 01 (HSE) or 10 (PLL).");
    const ok = sw !== 3 && this.srcReady(sw);
    if (!ok && sw !== sws && sw !== 3) {
      this.note(`sw-notready-${sw}`, "error", `SW asks for ${SRC_NAMES[sw]}, but ${SRC_NAMES[sw]} isn't ready (its RDY bit in RCC->CR is 0), so the chip keeps running from ${SRC_NAMES[sws]}. Turn it on and wait for its RDY bit first.`);
    }
    const newSws = ok ? sw : sws;
    next |= newSws << 2;
    const newHclk = this.srcHz(newSws) / AHB_DIV[(next >>> 4) & 15];
    const lat = this.raw("FLASH", "ACR") & 0xf;
    const need = flashLatencyFor(newHclk);
    if (lat < need) {
      throw new Error(`The chip would crash here: HCLK becomes ${mhz(newHclk)}, which needs FLASH->ACR LATENCY >= ${need}, but it is ${lat}. The CPU would fetch garbage from flash and hard-fault. Set the wait states BEFORE switching: FLASH->ACR = ${need};`);
    }
    if (newHclk > 180e6 && !(this.raw("PWR", "CSR1") & (1 << 17))) {
      throw new Error(`The chip would crash here: above 180 MHz (${mhz(newHclk)}) the core needs over-drive. Enable PWR's clock (RCC->APB1ENR bit 28), set PWR->CR1 ODEN and wait for ODRDY, then ODSWEN and wait for ODSWRDY, before switching.`);
    }
    this.rebaseTimers();
    this.setRaw("RCC", "CFGR", next);
    this.log(key, before, next);
    if (this.pclk1() > 54e6) this.note("apb1-fast", "error", `APB1 runs at ${mhz(this.pclk1())}, over its 54 MHz limit. Divide it: PPRE1 = 101 (/4) at 216 MHz.`);
    if (this.pclk2() > 108e6) this.note("apb2-fast", "error", `APB2 runs at ${mhz(this.pclk2())}, over its 108 MHz limit. Divide it: PPRE2 = 100 (/2) at 216 MHz.`);
    if (newSws !== sws) {
      this.note(`clk-${newSws}-${Math.round(newHclk / 1e6)}`, "info", `The CPU now runs from ${SRC_NAMES[newSws]} at ${mhz(this.sysclk())}. HCLK ${mhz(this.hclk())}, APB1 ${mhz(this.pclk1())} (timers ${mhz(this.timclk1())}), APB2 ${mhz(this.pclk2())}. Baud rates and timer prescalers now follow these clocks.`);
    }
  }

  // ---------- time ----------

  advance(to: number) {
    this.drawPwm(this.now, to);
    this.captureEdges(this.now, to);
    this.now = to;
    this.updateTimers();
    if (this.adcDoneAt && this.now >= this.adcDoneAt) this.adcFinish();
    while (this.i2c.nextAt && this.now >= this.i2c.nextAt) this.i2cStep();
    if (this.txBusyUntil && this.now >= this.txBusyUntil) {
      this.txBusyUntil = 0;
      this.isr |= 0xc0;
    }
    this.dmaService();
    if (this.rxQueue.length && this.now >= this.rxNext) {
      this.deliver(this.rxQueue.shift()!);
      this.rxNext = this.now + (10 * 1000) / TERMINAL_BAUD;
    }
  }

  // ---------- register access ----------

  read(periph: string, reg: string, index?: number, width?: 8 | 16): number {
    const p = PERIPHERAL_BY_NAME[periph];
    const def = findRegister(periph, reg);
    if (!p || !def) throw new Error(`${periph}->${reg} is not modelled in this simulator`);
    this.checkIndex(periph, def.name, def.count, index);
    if (!this.clockOn(p)) {
      this.note(`clk-read-${periph}`, "warn",
        `Read ${periph}->${reg} returned 0 because the ${periph} clock is off. Enable it in RCC->${p.clock!.reg} bit ${p.clock!.bit}.`);
      return 0;
    }
    if (p.kind === "GPIO" && reg === "IDR") return this.computeIdr(periph.slice(4));
    if (p.kind === "GPIO" && reg === "BSRR") return 0;
    if (p.kind === "I2C" && reg === "RXDR") return this.i2cReadRx();
    if (p.kind === "SPI" && reg === "SR") return this.spiSr();
    if (p.kind === "SPI" && reg === "DR") return this.spiReadDr(width);
    if (p.kind === "ADC" && reg === "DR") {
      this.setRaw(periph, "SR", this.raw(periph, "SR") & ~(1 << 1));
      return this.raw(periph, "DR");
    }
    if (p.kind === "TIM") {
      if (reg === "CNT") return this.timCnt(periph);
      if (reg === "EGR") return 0;
      const ch = /^CCR([1-4])$/.exec(reg);
      // Reading a captured value clears its CCxIF flag, as on the chip.
      if (ch && this.chanIsInput(periph, Number(ch[1]))) this.setRaw(periph, "SR", this.raw(periph, "SR") & ~(1 << Number(ch[1])));
    }
    if (p.kind === "USART") {
      if (reg === "ISR") return this.isr >>> 0;
      if (reg === "RDR") {
        this.isr &= ~(1 << 5);
        return this.rdr;
      }
      if (reg === "TDR" || reg === "ICR") return 0;
    }
    return this.raw(periph, reg, index);
  }

  write(periph: string, reg: string, value: number, index?: number, width?: 8 | 16) {
    const p = PERIPHERAL_BY_NAME[periph];
    const def = findRegister(periph, reg);
    if (!p || !def) throw new Error(`${periph}->${reg} is not modelled in this simulator`);
    this.checkIndex(periph, def.name, def.count, index);
    value = value >>> 0;
    const key = regKey(periph, reg, index);
    if (!this.clockOn(p)) {
      this.note(`clk-write-${periph}`, "error",
        `Write to ${periph}->${reg} was ignored because the ${periph} clock is off. Enable it first: RCC->${p.clock!.reg} |= (1 << ${p.clock!.bit});`);
      return;
    }
    if (def.access === "r") {
      this.note(`ro-${key}`, "warn", `${periph}->${reg} is read-only. The write had no effect.`);
      return;
    }
    const before = this.raw(periph, reg, index);

    if (p.kind === "GPIO" && reg === "BSRR") {
      const set = value & 0xffff;
      const clr = (value >>> 16) & 0xffff;
      const odr = this.raw(periph, "ODR");
      const next = ((odr & ~clr) | set) & 0xffff;
      this.setRaw(periph, "ODR", next);
      this.log(regKey(periph, "ODR"), odr, next);
    } else if (p.kind === "EXTI" && reg === "PR") {
      this.setRaw(periph, reg, before & ~value);
      this.log(key, before, before & ~value);
    } else if (p.kind === "EXTI" && reg === "SWIER") {
      this.setRaw(periph, reg, value);
      const imr = this.raw("EXTI", "IMR");
      const pr = this.raw("EXTI", "PR");
      this.setRaw("EXTI", "PR", pr | (value & imr));
      this.log(key, before, value);
    } else if (p.kind === "NVIC" && reg === "ICER") {
      const iser = this.raw("NVIC", "ISER", index);
      this.setRaw("NVIC", "ISER", iser & ~value, index);
      this.log(regKey("NVIC", "ISER", index), iser, iser & ~value);
    } else if (p.kind === "NVIC" && reg === "ISER") {
      this.setRaw("NVIC", "ISER", before | value, index);
      this.log(key, before, before | value);
    } else if (p.kind === "USART" && reg === "TDR") {
      this.transmit(value & 0x1ff);
      this.log(key, before, value & 0x1ff);
    } else if (p.kind === "I2C" && reg === "CR2") {
      this.setRaw(periph, reg, value & ~((1 << 13) | (1 << 14)));
      this.log(key, before, value);
      if (value & (1 << 13)) this.i2cStart();
      else if (value & (1 << 14)) this.i2cStop();
    } else if (p.kind === "I2C" && reg === "ICR") {
      this.setRaw("I2C1", "ISR", this.raw("I2C1", "ISR") & ~(value & 0x3f38));
      this.log(key, 0, value);
    } else if (p.kind === "I2C" && reg === "TXDR") {
      this.setRaw(periph, reg, value & 0xff);
      this.log(key, before, value & 0xff);
      this.i2cWriteTx(value & 0xff);
    } else if (p.kind === "I2C" && reg === "CR1") {
      this.setRaw(periph, reg, value);
      this.log(key, before, value);
      if (!(value & 1)) this.i2cReset();
    } else if (p.kind === "SPI" && reg === "DR") {
      this.log(key, before, value & 0xffff);
      this.spiWriteDr(value, width);
    } else if (p.kind === "SPI" && reg === "CR1") {
      this.setRaw(periph, reg, value);
      this.log(key, before, value);
      this.spiCheckMode();
    } else if (p.kind === "ADC" && reg === "SR") {
      this.setRaw(periph, reg, before & value);
      this.log(key, before, before & value);
    } else if (p.kind === "ADC" && reg === "CR2") {
      this.setRaw(periph, reg, value & ~(1 << 30));
      this.log(key, before, value);
      if (value & (1 << 30)) this.adcStart();
      if (!(value & 1)) this.adcDoneAt = 0;
    } else if (p.kind === "TIM" && reg === "SR") {
      // rc_w0: writing 0 clears a flag, writing 1 leaves it alone.
      this.setRaw(periph, reg, before & value);
      this.log(key, before, before & value);
    } else if (p.kind === "TIM" && reg === "EGR") {
      if (value & 1) {
        this.setRaw(periph, "CNT", 0);
        this.tim[periph] = { base: 0, t0: this.now, wraps: 0 };
        if (!(this.raw(periph, "CR1") & (1 << 2))) this.setRaw(periph, "SR", this.raw(periph, "SR") | 1);
        this.log(key, 0, value & 1);
      }
    } else if (p.kind === "TIM") {
      // Freeze the count at its current value before PSC, ARR, CNT or CEN change, then carry on from there.
      const cnt = reg === "CNT" ? value : this.timCnt(periph);
      this.setRaw(periph, reg, value, index);
      this.setRaw(periph, "CNT", cnt);
      this.tim[periph] = { base: cnt, t0: this.now, wraps: 0 };
      this.log(key, before, value);
    } else if (p.kind === "DMA" && (reg === "LIFCR" || reg === "HIFCR")) {
      const isr = reg === "LIFCR" ? "LISR" : "HISR";
      this.setRaw("DMA1", isr, this.raw("DMA1", isr) & ~value);
      this.log(key, 0, value);
    } else if (p.kind === "DMASTREAM") {
      this.dmaWrite(periph, reg, before, value);
    } else if (periph === "RCC" && (reg === "CR" || reg === "PLLCFGR" || reg === "CFGR")) {
      this.rccWrite(reg, before, value);
    } else if (periph === "FLASH" && reg === "ACR") {
      const need = flashLatencyFor(this.hclk());
      if ((value & 0xf) < need) {
        throw new Error(`The chip would crash here: FLASH->ACR LATENCY = ${value & 0xf}, but at HCLK ${mhz(this.hclk())} the flash needs at least ${need} wait states. The CPU would read garbage instructions and hard-fault. Lower the clock first, then the wait states.`);
      }
      this.setRaw(periph, reg, value);
      this.log(key, before, value);
    } else if (periph === "PWR" && reg === "CR1") {
      const csr = this.raw("PWR", "CSR1");
      let next = csr;
      if (value & (1 << 16)) next |= 1 << 16; else next &= ~((1 << 16) | (1 << 17));
      if ((value & (1 << 17)) && (next & (1 << 16))) next |= 1 << 17;
      if ((value & (1 << 17)) && !(next & (1 << 16))) this.note("od-order", "warn", "ODSWEN was set before over-drive was ready. Set ODEN, wait for PWR->CSR1 ODRDY (bit 16), then set ODSWEN.");
      if (!(value & (1 << 17))) next &= ~(1 << 17);
      if (!(next & (1 << 17)) && this.hclk() > 180e6) {
        throw new Error(`The chip would crash here: over-drive is being switched off while the core runs at ${mhz(this.hclk())}. Above 180 MHz it needs over-drive.`);
      }
      this.setRaw("PWR", "CSR1", next);
      this.setRaw(periph, reg, value);
      this.log(key, before, value);
    } else if (p.kind === "SCB" && (reg === "CFSR" || reg === "HFSR")) {
      // Fault status bits are sticky: writing 1 clears them.
      this.setRaw(periph, reg, before & ~value);
      this.log(key, before, before & ~value);
    } else if (p.kind === "USART" && reg === "ICR") {
      if (value & (1 << 6)) this.isr &= ~(1 << 6);
      if (value & (1 << 3)) this.isr &= ~(1 << 3);
    } else {
      this.setRaw(periph, reg, value, index);
      this.log(key, before, value);
    }
    this.afterWrite(periph, reg);
    this.sampleSignals();
  }

  /** Hint when an LED pin is driven high in ODR but its MODER still says input. */
  private checkLedOutputs(port: string) {
    const odr = this.raw(`GPIO${port}`, "ODR");
    for (const led of BOARD.leds) {
      if (led.port !== port || !((odr >>> led.pin) & 1)) continue;
      const mode = this.pinMode(port, led.pin);
      if (mode !== 1) {
        const hi = led.pin * 2 + 1;
        this.note(`led-not-output-${led.id}`, "warn",
          `ODR bit ${led.pin} is 1, but P${port}${led.pin} (${led.id}) is still in ${["input", "output", "alternate function", "analog"][mode]} mode, so the pin is not driven and the LED stays off. Set MODER bits ${hi}:${hi - 1} to 01: GPIO${port}->MODER |= (1U << ${led.pin * 2});`);
      }
    }
  }

  private checkIndex(periph: string, reg: string, count: number | undefined, index?: number) {
    if (count && index === undefined) throw new Error(`${periph}->${reg} is an array: write ${periph}->${reg}[0] to ${periph}->${reg}[${count - 1}]`);
    if (!count && index !== undefined) throw new Error(`${periph}->${reg} is not an array`);
    if (count && index !== undefined && (index < 0 || index >= count)) throw new Error(`${periph}->${reg}[${index}] is out of range (0 to ${count - 1})`);
  }

  private log(key: string, before: number, after: number) {
    if (before === after) return;
    if (this.onWrite) {
      const m = /^(\w+)\.(\w+)(?:\[(\d+)\])?$/.exec(key)!;
      const p = PERIPHERAL_BY_NAME[m[1]];
      const r = findRegister(m[1], m[2])!;
      this.onWrite(p.base + r.offset + (m[3] ? Number(m[3]) * 4 : 0), after >>> 0, key);
    }
    this.writes.push({ time: this.now, key, before, after: after >>> 0, source: this.source });
    if (this.writes.length > 400) this.writes.splice(0, this.writes.length - 400);
  }

  private afterWrite(periph: string, reg: string) {
    // Friendly checks for common mistakes.
    if (periph === "GPIOD" && (reg === "ODR" || reg === "BSRR" || reg === "MODER")) this.spiTrackCs();
    if (periph.startsWith("GPIO") && (reg === "ODR" || reg === "BSRR")) this.checkLedOutputs(periph.slice(4));
    if (periph.startsWith("GPIO") && reg === "MODER") {
      const port = periph.slice(4);
      for (const led of BOARD.leds) {
        if (led.port !== port) continue;
        const mode = this.pinMode(port, led.pin);
        if (mode === 3) this.note(`analog-${led.id}`, "warn", `P${port}${led.pin} (${led.id}) is in analog mode (11). For an LED use output mode 01.`);
      }
    }
  }

  // ---------- I2C1 and the simulated temperature sensor ----------

  private setIsr(set: number, clear = 0) {
    this.setRaw("I2C1", "ISR", (this.raw("I2C1", "ISR") & ~clear) | set);
  }

  private i2cPinsProblem(): string | null {
    const { scl, sda, af } = BOARD.i2c;
    for (const p of [scl, sda]) {
      if (!this.clockOn(PERIPHERAL_BY_NAME[`GPIO${p.port}`])) return `the GPIO${p.port} clock is off`;
      if (this.pinMode(p.port, p.pin) !== 2 || this.pinAf(p.port, p.pin) !== af) return `P${p.port}${p.pin} is not in alternate function ${af} (I2C1)`;
    }
    for (const p of [scl, sda]) {
      if (!((this.raw(`GPIO${p.port}`, "OTYPER") >>> p.pin) & 1)) {
        this.note("i2c-od", "warn", `P${p.port}${p.pin} is push-pull. I2C lines must be open-drain (GPIO${p.port}->OTYPER bit ${p.pin} = 1) so devices can pull them low. It may work on a short bus but can damage parts.`);
      }
    }
    return null;
  }

  private i2cStart() {
    const cr1 = this.raw("I2C1", "CR1");
    if (!(cr1 & 1)) { this.note("i2c-pe", "error", "START was set but I2C1 is not enabled. Set PE (I2C1->CR1 bit 0) first."); return; }
    if (!this.raw("I2C1", "TIMINGR")) this.note("i2c-timing", "warn", "I2C1->TIMINGR is 0, so the bus timing is undefined. Use 0x00303D5B for 100 kHz with the 16 MHz clock.");
    const pinProblem = this.i2cPinsProblem();
    const cr2 = this.raw("I2C1", "CR2");
    const addr = (cr2 >>> 1) & 0x7f;
    this.i2c.active = true;
    this.i2c.read = ((cr2 >>> 10) & 1) === 1;
    this.i2c.left = (cr2 >>> 16) & 0xff;
    this.i2c.phase = "addr";
    this.i2c.nextAt = this.now + 0.1;
    this.i2c.idx = 0;
    this.i2c.wrote = 0;
    this.i2c.txPending = false;
    this.setIsr(1 << 15, (1 << 6) | (1 << 1) | (1 << 2));
    const present = !pinProblem && addr === TEMP_SENSOR_ADDR;
    if (pinProblem) this.note("i2c-pins", "error", `I2C1 started, but nothing reached the bus: ${pinProblem}.`);
    else if (addr !== TEMP_SENSOR_ADDR) {
      this.note(`i2c-addr-${addr}`, "warn", `No device answered at address 0x${addr.toString(16)}. The temperature sensor is at 0x48; in CR2 the 7-bit address goes in SADD bits 7:1, so write (0x48 << 1).`);
    }
    (this.i2c as { ack?: boolean }).ack = present;
    this.i2cLog.push(`START 0x${addr.toString(16)} ${this.i2c.read ? "read" : "write"} ${this.i2c.left} byte${this.i2c.left === 1 ? "" : "s"}`);
    if (this.i2cLog.length > 50) this.i2cLog.shift();
  }

  private i2cEnd() {
    const cr2 = this.raw("I2C1", "CR2");
    if (cr2 & (1 << 25)) this.i2cStop();
    else { this.setIsr(1 << 6); this.i2c.nextAt = 0; }
  }

  private i2cStop() {
    this.i2c.active = false;
    this.i2c.nextAt = 0;
    this.i2c.phase = "idle";
    this.setIsr(1 << 5, (1 << 15) | (1 << 6) | (1 << 1));
  }

  private i2cReset() {
    this.i2c.active = false;
    this.i2c.nextAt = 0;
    this.setRaw("I2C1", "ISR", 1);
  }

  /** One bus event: the address phase finished, or the next byte finished. */
  private i2cStep() {
    const s = this.i2c;
    s.nextAt = 0;
    if (s.phase === "addr") {
      if (!(s as { ack?: boolean }).ack) {
        this.setIsr(1 << 4);
        this.i2cStop();
        return;
      }
      s.phase = "byte";
    } else if (!s.read && s.txPending) {
      s.txPending = false;
      s.left--;
    }
    if (s.left <= 0) { this.i2cEnd(); return; }
    if (s.read) {
      this.setRaw("I2C1", "RXDR", this.tempSensorRead());
      this.setIsr(1 << 2);
      s.left--;
    } else {
      this.setIsr(1 << 1, 0);
    }
  }

  private i2cWriteTx(byte: number) {
    const s = this.i2c;
    if (!s.active || s.read || !(this.raw("I2C1", "ISR") & 2)) {
      this.note("i2c-tx-early", "warn", "TXDR was written when I2C1 was not asking for a byte. Wait for TXIS (I2C1->ISR bit 1) before each write.");
      return;
    }
    this.setIsr(0, 1 << 1);
    if (s.wrote++ === 0) s.ptr = byte & 3; // first byte selects the sensor register
    s.idx = 0;
    s.txPending = true;
    s.nextAt = this.now + 0.09;
  }

  private i2cReadRx(): number {
    const s = this.i2c;
    const v = this.raw("I2C1", "RXDR");
    const had = this.raw("I2C1", "ISR") & 4;
    this.setIsr(0, 1 << 2);
    if (had && s.active && s.read) {
      if (s.left > 0) s.nextAt = this.now + 0.09;
      else this.i2cEnd();
    }
    return v;
  }

  /** LM75-style: register 0 is the temperature, MSB = whole degrees, bit 7 of LSB = 0.5 degree. */
  private tempSensorRead(): number {
    const s = this.i2c;
    let v = 0;
    if (s.ptr === 0) {
      const half = Math.round(this.temperature * 2);
      const raw = (half << 7) & 0xffff;
      v = s.idx === 0 ? raw >> 8 : raw & 0xff;
    } else if (s.ptr === 1) v = 0;
    else v = s.idx === 0 ? (s.ptr === 2 ? 0x4b : 0x50) : 0;
    s.idx = (s.idx + 1) & 1;
    return v;
  }

  // ---------- SPI1 and the simulated motion sensor ----------

  private spiTrackCs() {
    const { cs } = BOARD.spi;
    const low = this.pinMode(cs.port, cs.pin) === 1 && this.pinLevel(cs.port, cs.pin) === 0;
    if (low !== this.spiCsLow) {
      this.spiCsLow = low;
      this.spiDev.cmd = -1;
    }
  }

  private spiCheckMode() {
    const cr1 = this.raw("SPI1", "CR1");
    if ((cr1 & (1 << 6)) && (cr1 & (1 << 2)) && (cr1 & (1 << 9)) && !(cr1 & (1 << 8))) {
      // Real hardware: NSS reads low, so the master falls back to slave mode and flags MODF.
      this.setRaw("SPI1", "CR1", cr1 & ~((1 << 6) | (1 << 2)));
      this.setRaw("SPI1", "SR", this.raw("SPI1", "SR") | (1 << 5));
      this.note("spi-modf", "error", "Mode fault: with SSM = 1 and SSI = 0 the SPI thinks another master selected it, so it cleared MSTR and SPE. Set SSI (CR1 bit 8) together with SSM.");
    }
  }

  private spiSr(): number {
    const ds = ((this.raw("SPI1", "CR2") >>> 8) & 0xf) + 1;
    const frxth = (this.raw("SPI1", "CR2") >>> 12) & 1;
    const n = this.spiRx.length;
    const rxne = n > 0 && (frxth || ds > 8 || n >= 2) ? 1 : 0;
    return ((this.raw("SPI1", "SR") & (1 << 5)) | (1 << 1) | rxne | (Math.min(3, n) << 9)) >>> 0;
  }

  private spiWriteDr(value: number, width?: 8 | 16) {
    const cr1 = this.raw("SPI1", "CR1");
    if (!(cr1 & (1 << 6))) { this.note("spi-off", "error", "SPI1->DR was written but SPI1 is not enabled. Set SPE (CR1 bit 6) after configuring it."); return; }
    if (!(cr1 & (1 << 2))) { this.note("spi-slave", "error", "SPI1 is not a master (CR1 bit MSTR), so it waits for someone else's clock and nothing is sent."); return; }
    const ds = ((this.raw("SPI1", "CR2") >>> 8) & 0xf) + 1;
    const frames = ds <= 8 && width !== 8 ? [value & 0xff, (value >>> 8) & 0xff] : [value & 0xff];
    if (frames.length === 2) {
      this.note("spi-packing", "warn", "SPI1->DR was written with a 16-bit access while frames are 8 bits, so two bytes were sent (data packing). Write one byte with *(volatile uint8_t *)&SPI1->DR = x;");
    }
    const { sck, miso, mosi, af } = BOARD.spi;
    const pinsOk = [sck, miso, mosi].every((p) => this.clockOn(PERIPHERAL_BY_NAME[`GPIO${p.port}`]) && this.pinMode(p.port, p.pin) === 2 && this.pinAf(p.port, p.pin) === af);
    if (!pinsOk) this.note("spi-pins", "error", "SPI1 sent data but PA5 (SCK), PA6 (MISO) and PA7 (MOSI) are not all in alternate function 5, so nothing reached the sensor.");
    this.spiTrackCs();
    for (const f of frames) {
      const rx = pinsOk && this.spiCsLow ? this.motionTransfer(f) : 0xff;
      if (pinsOk && !this.spiCsLow) this.note("spi-cs", "warn", "A byte went out on SPI1 but the sensor's chip select PD14 is not low, so it ignored it. Drive PD14 low before the transfer and high after.");
      if (this.spiRx.length >= 4) { this.setRaw("SPI1", "SR", this.raw("SPI1", "SR") | (1 << 6)); this.note("spi-ovr", "warn", "SPI1 receive FIFO overflowed: read DR after every byte you send, even when you ignore it."); }
      else this.spiRx.push(rx);
      this.spiLog.push([f, rx]);
      if (this.spiLog.length > 64) this.spiLog.shift();
    }
  }

  private spiReadDr(width?: 8 | 16): number {
    const ds = ((this.raw("SPI1", "CR2") >>> 8) & 0xf) + 1;
    if (width === 8 || ds > 8) return this.spiRx.shift() ?? 0;
    const lo = this.spiRx.shift() ?? 0;
    const hi = this.spiRx.shift() ?? 0;
    return lo | (hi << 8);
  }

  /** Motion sensor: first byte = command (bit 7 = read, bits 5:0 = register), then data with auto-increment. */
  private motionTransfer(mosi: number): number {
    const cr1 = this.raw("SPI1", "CR1");
    const mode = cr1 & 3;
    if (mode !== 0 && mode !== 3) {
      this.note("spi-mode", "warn", "The sensor uses SPI mode 0 or 3 (CPOL = CPHA). With mode " + mode + " it samples on the wrong clock edge and the data is shifted.");
      return (mosi << 1) & 0xff;
    }
    const d = this.spiDev;
    if (d.cmd < 0) { d.cmd = mosi; d.addr = mosi & 0x3f; return 0xff; }
    const read = (d.cmd & 0x80) !== 0;
    const reg = d.addr++;
    if (!read) { if (reg === 0x20) d.ctrl = mosi; return 0xff; }
    if (reg === MOTION_WHO_AM_I.reg) return MOTION_WHO_AM_I.value;
    if (reg === 0x20) return d.ctrl;
    if (reg >= 0x28 && reg <= 0x2d) {
      if (!(d.ctrl & 1)) return 0; // powered down until CTRL bit 0 is set
      const axis = [0, 0, 16384][(reg - 0x28) >> 1];
      return (reg & 1) ? (axis >> 8) & 0xff : axis & 0xff;
    }
    return 0;
  }

  // ---------- ADC ----------

  private adcStart() {
    const cr2 = this.raw("ADC1", "CR2");
    if (!(cr2 & 1)) {
      this.note("adc-off", "error", "SWSTART was set but the ADC is off. Set ADON (ADC1->CR2 bit 0) first, then start a conversion.");
      return;
    }
    const ch = this.raw("ADC1", "SQR3") & 0x1f;
    this.adcUsed.add(ch);
    const smp = ch < 10 ? (this.raw("ADC1", "SMPR2") >>> (ch * 3)) & 7 : (this.raw("ADC1", "SMPR1") >>> ((ch - 10) * 3)) & 7;
    const cycles = [3, 15, 28, 56, 84, 112, 144, 480][smp] + 12;
    this.setRaw("ADC1", "SR", this.raw("ADC1", "SR") | (1 << 4));
    const adcclk = this.pclk2() / (2 * (((this.raw("ADC", "CCR") >>> 16) & 3) + 1));
    if (adcclk > 36e6) this.note("adcclk-fast", "warn", `The ADC clock is ${mhz(adcclk)}, over its 36 MHz limit, so results would be inaccurate. Divide it more: ADC->CCR |= (1 << 16); gives APB2 / 4.`);
    this.adcDoneAt = this.now + cycles / (adcclk / 1000);
  }

  /** Channel n's input as a 12-bit value. */
  adcRaw(ch: number): number {
    if (ch in this.externalAdc && this.adcFromPin.has(ch)) return this.externalAdc[ch];
    const m = ADC_PINS.find((a) => a.ch === ch);
    if (!m) return 0;
    const v = this.analog[`P${m.port}${m.pin}`] ?? 0;
    return Math.max(0, Math.min(4095, Math.round((v / 3.3) * 4095)));
  }

  private adcFinish() {
    this.adcDoneAt = 0;
    const ch = this.raw("ADC1", "SQR3") & 0x1f;
    const m = ADC_PINS.find((a) => a.ch === ch);
    if (!m) this.note(`adc-ch-${ch}`, "warn", `ADC1 channel ${ch} is not wired to a pin this simulator models. Try channel 3 (PA3, header A0).`);
    else if (this.pinMode(m.port, m.pin) !== 3) {
      this.note(`adc-pin-${ch}`, "warn", `P${m.port}${m.pin} is not in analog mode (MODER = 11). The ADC still converts it, but the digital input buffer disturbs the reading on a real chip.`);
    }
    const res = (this.raw("ADC1", "CR1") >>> 24) & 3;
    const value = this.adcRaw(ch) >> (res * 2);
    let sr = this.raw("ADC1", "SR");
    if (sr & (1 << 1)) sr |= 1 << 5; // previous result never read
    this.setRaw("ADC1", "DR", value);
    this.setRaw("ADC1", "SR", (sr | (1 << 1)) & ~(1 << 4));
    if (this.raw("ADC1", "CR2") & 2) this.adcStart();
  }

  // ---------- timers ----------

  /** CCxS != 00: the channel captures an input instead of driving an output. */
  private chanIsInput(name: string, ch: number): boolean {
    const ccmr = this.raw(name, ch <= 2 ? "CCMR1" : "CCMR2");
    return ((ccmr >>> (ch % 2 === 1 ? 0 : 8)) & 3) !== 0;
  }

  private genLevel(t: number): 0 | 1 {
    return Math.floor((t * this.signalHz) / 500) % 2 === 0 ? 1 : 0;
  }

  /** TIM2 channel 1 input capture from the PA0 signal: latch CNT into CCR1 on each chosen edge in (from, to]. */
  private captureEdges(from: number, to: number) {
    const name = "TIM2";
    if (!this.signalHz || !this.timRunning(name) || !this.chanIsInput(name, 1) || !(this.raw(name, "CCER") & 1)) return;
    if (this.pinMode("A", 0) !== 2 || this.pinAf("A", 0) !== 1) {
      this.note("ic-pin", "warn", "TIM2 channel 1 is set to capture, but PA0 is not connected to it. Put PA0 in alternate function mode (MODER bits 1:0 = 10) with AF1 (GPIOA->AFR[0] bits 3:0 = 1).");
      return;
    }
    const ccer = this.raw(name, "CCER");
    const both = (ccer & 0xa) === 0xa, falling = !both && (ccer & 2) !== 0;
    const halfMs = 500 / this.signalHz;
    // Edges happen every half period; even ones (k = 0, 2, ...) are rising.
    const step = both ? halfMs : 2 * halfMs;
    const offset = falling ? halfMs : 0;
    const first = Math.floor((from - offset) / step) + 1;
    const last = Math.floor((to - offset) / step);
    if (last < first) return;
    const sr = this.raw(name, "SR");
    const at = last * step + offset;
    this.setRaw(name, "CCR1", this.timCnt(name, at));
    this.setRaw(name, "SR", sr | (1 << 1) | ((sr & (1 << 1)) || last > first ? 1 << 9 : 0));
  }

  /** When the next capture edge is due, so a capture interrupt is never stepped over. */
  private nextCapture(): number {
    const name = "TIM2";
    if (!this.signalHz || !this.timRunning(name) || !this.chanIsInput(name, 1) || !(this.raw(name, "CCER") & 1) || !(this.raw(name, "DIER") & 2)) return Infinity;
    const ccer = this.raw(name, "CCER");
    const both = (ccer & 0xa) === 0xa, falling = !both && (ccer & 2) !== 0;
    const halfMs = 500 / this.signalHz, step = both ? halfMs : 2 * halfMs, offset = falling ? halfMs : 0;
    return (Math.floor((this.now - offset) / step) + 1) * step + offset + 1e-7;
  }

  private timRunning(name: string): boolean {
    return this.clockOn(PERIPHERAL_BY_NAME[name]) && (this.raw(name, "CR1") & 1) === 1;
  }

  private timTicksPerMs(name: string): number {
    return this.timclk1() / 1000 / ((this.raw(name, "PSC") & 0xffff) + 1);
  }

  private timPeriod(name: string): number {
    return (this.raw(name, "ARR") >>> 0) + 1;
  }

  /** Counter ticks since the timer state was last rebased, counted from 0 at base. */
  private timTicks(name: string, t: number): number {
    const st = this.tim[name];
    if (!this.timRunning(name)) return st.base;
    return st.base + Math.floor((t - st.t0) * this.timTicksPerMs(name) + 1e-6);
  }

  timCnt(name: string, t = this.now): number {
    if (!this.timRunning(name)) return this.raw(name, "CNT");
    return this.timTicks(name, t) % this.timPeriod(name);
  }

  /** Set UIF for every wrap since the last look, like the hardware does on each update event. */
  private updateTimers() {
    for (const name of TIMERS) {
      if (!this.timRunning(name)) continue;
      const st = this.tim[name];
      const wraps = Math.floor(this.timTicks(name, this.now) / this.timPeriod(name));
      if (wraps > st.wraps) {
        st.wraps = wraps;
        this.setRaw(name, "SR", this.raw(name, "SR") | 1);
      }
    }
  }

  /** Time of the next counter wrap of a timer whose interrupt is enabled, so the scheduler never steps over it. */
  nextEvent(): number {
    let next = Infinity;
    // A running DMA transmit moves its next byte the moment the UART finishes the last one.
    if (this.txBusyUntil > this.now && (this.raw("DMA1_Stream3", "CR") & 1)) next = this.txBusyUntil + 1e-7;
    next = Math.min(next, this.nextCapture());
    if (this.adcDoneAt > this.now && (this.raw("ADC1", "CR1") & (1 << 5))) next = this.adcDoneAt;
    for (const name of TIMERS) {
      if (!this.timRunning(name) || !(this.raw(name, "DIER") & 1)) continue;
      const st = this.tim[name];
      const at = st.t0 + ((st.wraps + 1) * this.timPeriod(name) - st.base) / this.timTicksPerMs(name);
      if (at > this.now) next = Math.min(next, at + 1e-7);
    }
    return next;
  }

  /** Output level of a timer channel at time t (PWM modes 1 and 2, forced levels and toggle). */
  private channelLevel(name: string, ch: number, t: number): 0 | 1 {
    const ccer = this.raw(name, "CCER");
    if (!((ccer >>> ((ch - 1) * 4)) & 1)) return 0;
    const ccmr = this.raw(name, ch <= 2 ? "CCMR1" : "CCMR2");
    const mode = (ccmr >>> (ch % 2 === 1 ? 4 : 12)) & 7;
    const ccr = this.raw(name, `CCR${ch}`) >>> 0;
    const cnt = this.timCnt(name, t);
    let lvl: number;
    if (mode === 6) lvl = cnt < ccr ? 1 : 0;
    else if (mode === 7) lvl = cnt < ccr ? 0 : 1;
    else if (mode === 5) lvl = 1;
    else if (mode === 3) lvl = Math.floor(this.timTicks(name, t) / this.timPeriod(name)) & 1;
    else lvl = 0;
    if ((ccer >>> ((ch - 1) * 4 + 1)) & 1) lvl ^= 1;
    return lvl as 0 | 1;
  }

  /** The timer channel driving a pin through its alternate function, if any. */
  private pinTimer(port: string, pin: number) {
    if (this.pinMode(port, pin) !== 2) return null;
    const af = this.pinAf(port, pin);
    const hit = TIMER_PINS.find((m) => m.port === port && m.pin === pin && m.af === af);
    if (!hit || !this.clockOn(PERIPHERAL_BY_NAME[hit.tim])) return null;
    return hit;
  }

  /** Fraction of time a PWM pin is high (0..1), or null when the pin is not a timer output. */
  pwmDuty(port: string, pin: number): number | null {
    const m = this.pinTimer(port, pin);
    if (!m) return null;
    const ccer = this.raw(m.tim, "CCER");
    if (!((ccer >>> ((m.ch - 1) * 4)) & 1)) return 0;
    const mode = (this.raw(m.tim, m.ch <= 2 ? "CCMR1" : "CCMR2") >>> (m.ch % 2 === 1 ? 4 : 12)) & 7;
    const pol = (ccer >>> ((m.ch - 1) * 4 + 1)) & 1;
    let d: number;
    if (!this.timRunning(m.tim)) d = this.channelLevel(m.tim, m.ch, this.now);
    else if (mode === 6 || mode === 7) {
      d = Math.min(1, (this.raw(m.tim, `CCR${m.ch}`) >>> 0) / this.timPeriod(m.tim));
      if (mode === 7) d = 1 - d;
      if (pol) d = 1 - d;
    } else if (mode === 3) d = 0.5;
    else return this.channelLevel(m.tim, m.ch, this.now);
    return d;
  }

  /** Timer period in ms, or Infinity when the timer is stopped. */
  timerPeriodMs(name: string): number {
    if (!this.timRunning(name)) return Infinity;
    return this.timPeriod(name) / this.timTicksPerMs(name);
  }

  /** Draw PWM edges into the logic analyser for the time that is about to pass. */
  private drawPwm(from: number, to: number) {
    if (to <= from) return;
    for (const s of SIGNALS) {
      if (s.id === "PD8") continue;
      const port = s.id[1];
      const pin = Number(s.id.slice(2));
      const m = this.pinTimer(port, pin);
      if (!m || !this.timRunning(m.tim)) continue;
      const tpm = this.timTicksPerMs(m.tim);
      const P = this.timPeriod(m.tim);
      const periodMs = P / tpm;
      if (periodMs < 0.005) continue; // too fast to draw; the LED just looks dimmed
      const st = this.tim[m.tim];
      const ccr = this.raw(m.tim, `CCR${m.ch}`) >>> 0;
      const tr = this.traces[s.id];
      let k = Math.floor(this.timTicks(m.tim, from) / P);
      const kEnd = Math.floor(this.timTicks(m.tim, to) / P);
      if (kEnd - k > 2000) k = kEnd - 2000;
      for (; k <= kEnd; k++) {
        const ts = st.t0 + (k * P - st.base) / tpm;
        for (const t of [ts, ts + Math.min(ccr, P) / tpm]) {
          if (t <= from || t > to) continue;
          const v = this.channelLevel(m.tim, m.ch, t + 1e-6);
          if (v !== this.lastLevels[s.id]) {
            tr.push({ t, v });
            this.lastLevels[s.id] = v;
          }
        }
      }
      if (tr.length > 4000) tr.splice(0, tr.length - 4000);
    }
  }

  // ---------- GPIO ----------

  /** A register's value without the side effects of a program read. */
  peek(periph: string, reg: string, index?: number): number {
    return this.raw(periph, reg, index);
  }

  pinMode(port: string, pin: number): number {
    return (this.raw(`GPIO${port}`, "MODER") >>> (pin * 2)) & 3;
  }

  private pinAf(port: string, pin: number): number {
    const idx = pin < 8 ? 0 : 1;
    return (this.raw(`GPIO${port}`, "AFR", idx) >>> ((pin % 8) * 4)) & 0xf;
  }

  /** The electrical level on a pin, as the outside world would measure it. */
  pinLevel(port: string, pin: number): 0 | 1 {
    if (this.mirror) return ((this.mirror[PORTS.indexOf(port)] >>> pin) & 1) as 0 | 1;
    const gpio = PERIPHERAL_BY_NAME[`GPIO${port}`];
    const mode = this.pinMode(port, pin);
    const clk = this.clockOn(gpio);
    if (clk && mode === 1) {
      const odr = (this.raw(`GPIO${port}`, "ODR") >>> pin) & 1;
      const od = (this.raw(`GPIO${port}`, "OTYPER") >>> pin) & 1;
      if (!od || odr === 0) return odr as 0 | 1;
      return this.pullLevel(port, pin);
    }
    if (clk && mode === 2 && port === BOARD.uart.tx.port && pin === BOARD.uart.tx.pin) {
      return this.txLevel();
    }
    if (port === "A" && pin === 0 && this.signalHz > 0 && !this.external) return this.genLevel(this.now);
    if (clk && mode === 2) {
      const m = this.pinTimer(port, pin);
      if (m && !this.chanIsInput(m.tim, m.ch)) return this.channelLevel(m.tim, m.ch, this.now);
    }
    const forced = this.forced.get(`${port}${pin}`);
    if (forced !== undefined) return forced;
    if (this.external) return ((this.external[PORTS.indexOf(port)] >>> pin) & 1) as 0 | 1;
    if (port === BOARD.button.port && pin === BOARD.button.pin) return this.buttonPressed ? 1 : 0;
    if (port === BOARD.uart.tx.port && pin === BOARD.uart.tx.pin) return 0;
    if (clk && mode === 2 && port === BOARD.uart.rx.port && pin === BOARD.uart.rx.pin) return 1; // ST-Link idles high
    return clk ? this.pullLevel(port, pin) : 0;
  }

  private pullLevel(port: string, pin: number): 0 | 1 {
    const pupd = (this.raw(`GPIO${port}`, "PUPDR") >>> (pin * 2)) & 3;
    return pupd === 1 ? 1 : 0;
  }

  private computeIdr(port: string): number {
    let v = 0;
    for (let pin = 0; pin < 16; pin++) if (this.pinLevel(port, pin)) v |= 1 << pin;
    return v >>> 0;
  }

  ledOn(id: string): boolean {
    const led = BOARD.leds.find((l) => l.id === id);
    if (!led) return false;
    if (this.mirror) return this.pinLevel(led.port, led.pin) === 1;
    const mode = this.pinMode(led.port, led.pin);
    return (mode === 1 || mode === 2) && this.pinLevel(led.port, led.pin) === 1;
  }

  /** How bright an LED looks (0..1). A fast PWM signal looks dimmed rather than blinking. */
  ledBrightness(id: string): number {
    const led = BOARD.leds.find((l) => l.id === id);
    if (!led) return 0;
    if (this.mirror) return this.ledOn(id) ? 1 : 0;
    const m = this.pinTimer(led.port, led.pin);
    if (m && this.timerPeriodMs(m.tim) < 20) return this.pwmDuty(led.port, led.pin) ?? 0;
    return this.ledOn(id) ? 1 : 0;
  }

  // ---------- button and EXTI ----------

  setButton(pressed: boolean) {
    if (pressed === this.buttonPressed) return;
    const port = BOARD.button.port;
    const pin = BOARD.button.pin;
    const before = this.pinLevel(port, pin);
    this.buttonPressed = pressed;
    const after = this.pinLevel(port, pin);
    if (before !== after) this.edge(port, pin, after === 1);
    this.sampleSignals();
  }

  /** A virtual button on a pin: pressed holds the pin at `level` (0 for a button to GND, 1 for B1). */
  pressPin(port: string, pin: number, pressed: boolean, level: 0 | 1 = 0) {
    const key = `${port}${pin}`;
    if (pressed === this.forced.has(key)) return;
    const before = this.pinLevel(port, pin);
    if (pressed) this.forced.set(key, level); else this.forced.delete(key);
    const after = this.pinLevel(port, pin);
    if (before !== after) this.edge(port, pin, after === 1);
    this.sampleSignals();
  }

  /** New input levels from a real board: update pins and fire EXTI edges like the real chip would. */
  setExternalInputs(idr: number[] | null) {
    if (!idr) { this.external = null; return; }
    const before = PORTS.split("").map((port) => Array.from({ length: 16 }, (_, pin) => this.pinLevel(port, pin)));
    this.external = idr.slice();
    this.buttonPressed = ((idr[2] >>> 13) & 1) === 1;
    PORTS.split("").forEach((port, i) => {
      for (let pin = 0; pin < 16; pin++) {
        const now = this.pinLevel(port, pin);
        if (now !== before[i][pin] && this.pinMode(port, pin) === 0) this.edge(port, pin, now === 1, true);
      }
    });
    this.sampleSignals();
  }

  private edge(port: string, pin: number, rising: boolean, external = false) {
    const line = pin;
    const sel = (this.raw("SYSCFG", "EXTICR", line >> 2) >>> ((line & 3) * 4)) & 0xf;
    if (PORTS[sel] !== port) {
      // On a real board, unconnected (floating) pins flicker on their own. Only the button is worth a warning.
      const isButton = port === BOARD.button.port && pin === BOARD.button.pin;
      if ((!external || isButton) && this.raw("EXTI", "IMR") & (1 << line)) {
        this.note(`exti-port-${line}`, "warn",
          `EXTI line ${line} is listening to port ${PORTS[sel]}, not port ${port}. Set SYSCFG->EXTICR[${line >> 2}] bits ${(line & 3) * 4}-${(line & 3) * 4 + 3} to ${PORTS.indexOf(port)} (and enable the SYSCFG clock first).`);
      }
      return;
    }
    const trig = rising ? this.raw("EXTI", "RTSR") : this.raw("EXTI", "FTSR");
    if (!(trig & (1 << line))) return;
    if (this.raw("EXTI", "IMR") & (1 << line)) {
      this.setRaw("EXTI", "PR", this.raw("EXTI", "PR") | (1 << line));
    }
  }

  // ---------- NVIC ----------

  irqEnabled(irq: number): boolean {
    return ((this.raw("NVIC", "ISER", irq >> 5) >>> (irq & 31)) & 1) === 1;
  }

  /** The lowest-numbered IRQ that is both pending and enabled, or -1. */
  pendingIrq(): number {
    const candidates: number[] = [];
    const pr = this.raw("EXTI", "PR") & this.raw("EXTI", "IMR");
    for (let line = 0; line < 16; line++) {
      if (pr & (1 << line)) candidates.push(extiIrqForLine(line));
    }
    const cr1 = this.raw("USART3", "CR1");
    const usartPending =
      ((cr1 & (1 << 5)) && (this.isr & (1 << 5))) ||
      ((cr1 & (1 << 7)) && (this.isr & (1 << 7))) ||
      ((cr1 & (1 << 6)) && (this.isr & (1 << 6)));
    if (usartPending && this.clockOn(PERIPHERAL_BY_NAME.USART3)) candidates.push(39);
    if ((this.raw("ADC1", "CR1") & (1 << 5)) && (this.raw("ADC1", "SR") & (1 << 1))) candidates.push(18);
    TIMERS.forEach((name, i) => {
      if (this.raw(name, "DIER") & this.raw(name, "SR") & 0x1f) candidates.push(28 + i);
    });
    if (this.clockOn(PERIPHERAL_BY_NAME.DMA1)) {
      for (let n = 0; n < 8; n++) {
        const cr = this.raw(`DMA1_Stream${n}`, "CR"), f = this.dmaFlags(n);
        if (((cr & (1 << 4)) && (f & (1 << 5))) || ((cr & (1 << 3)) && (f & (1 << 4))) || ((cr & (1 << 2)) && (f & (1 << 3)))) candidates.push(n < 7 ? 11 + n : 47);
      }
    }
    const enabled = candidates.filter((irq) => this.irqEnabled(irq)).sort((a, b) => a - b);
    if (candidates.length && !enabled.length) {
      for (const irq of candidates) {
        this.note(`nvic-off-${irq}`, "info",
          `IRQ ${irq} is pending but not enabled in the NVIC. Call NVIC_EnableIRQ() or set NVIC->ISER[${irq >> 5}] bit ${irq & 31}.`);
      }
    }
    return enabled.length ? enabled[0] : -1;
  }

  // ---------- USART3 ----------

  private uartReady(): string | null {
    const cr1 = this.raw("USART3", "CR1");
    if (!(cr1 & 1)) return "USART3 is not enabled (CR1 bit UE)";
    const { tx, af } = BOARD.uart;
    const gpio = PERIPHERAL_BY_NAME[`GPIO${tx.port}`];
    if (!this.clockOn(gpio)) return `GPIO${tx.port} clock is off, so PD8 cannot drive TX`;
    if (this.pinMode(tx.port, tx.pin) !== 2) return "PD8 is not in alternate function mode (MODER = 10)";
    if (this.pinAf(tx.port, tx.pin) !== af) return "PD8 alternate function is not AF7 (GPIOD->AFR[1] bits 0-3)";
    return null;
  }

  baud(): number {
    const brr = this.raw("USART3", "BRR") & 0xffff;
    if (!brr) return 0;
    const over8 = (this.raw("USART3", "CR1") >>> 15) & 1;
    if (over8) {
      const div = (brr & 0xfff0) | ((brr & 0x7) << 1);
      return (2 * this.pclk1()) / div;
    }
    return this.pclk1() / brr;
  }

  private transmit(byte: number) {
    const cr1 = this.raw("USART3", "CR1");
    if (!(cr1 & (1 << 3)) || !(cr1 & 1)) {
      this.note("uart-te", "error", "TDR was written but USART3 is not enabled with TE and UE set in CR1. Nothing was sent.");
      return;
    }
    if (!(this.isr & (1 << 7))) {
      this.note("uart-overwrite", "warn", "TDR was written before TXE was set, so a byte was lost. Wait for USART3->ISR bit 7 (TXE) before each write.");
      return;
    }
    const baud = this.baud();
    if (!baud) {
      this.note("uart-brr", "error", `USART3->BRR is 0, so no baud rate is set. For 115200 baud with APB1 at ${mhz(this.pclk1())} use BRR = ${Math.round(this.pclk1() / 115200)}.`);
      return;
    }
    const bitMs = 1000 / baud;
    this.isr &= ~((1 << 7) | (1 << 6));
    this.txBusyUntil = this.now + bitMs * 10;
    this.isr |= 0; // TXE comes back in advance()
    const problem = this.uartReady();
    if (problem) {
      this.note("uart-pin", "error", `A byte was sent inside USART3, but it never left the chip: ${problem}.`);
      return;
    }
    // Draw the frame on PD8: start bit, 8 data bits LSB first, stop bit.
    const trace = this.traces.PD8;
    const bits = [0, ...Array.from({ length: 8 }, (_, i) => (byte >> i) & 1), 1];
    bits.forEach((b, i) => trace.push({ t: this.now + i * bitMs, v: b as 0 | 1 }));
    this.lastLevels.PD8 = 1;
    const err = Math.abs(baud - TERMINAL_BAUD) / TERMINAL_BAUD;
    if (err > 0.03) {
      this.note("uart-baud", "warn",
        `USART3 is running at about ${Math.round(baud)} baud but the terminal expects ${TERMINAL_BAUD}. Characters arrive garbled. With APB1 at ${mhz(this.pclk1())}, BRR = ${Math.round(this.pclk1())} / 115200 = ${Math.round(this.pclk1() / 115200)}.`);
      this.uartOut += "�";
    } else {
      this.uartOut += String.fromCharCode(byte & 0xff);
    }
  }

  /** A byte typed into the terminal. Bytes arrive on PD9 one frame time apart, like a real line. */
  receive(byte: number) {
    this.rxQueue.push(byte & 0xff);
  }

  private deliver(byte: number) {
    const cr1 = this.raw("USART3", "CR1");
    const { rx, af } = BOARD.uart;
    const ok =
      this.clockOn(PERIPHERAL_BY_NAME.USART3) && (cr1 & 1) && (cr1 & (1 << 2)) &&
      this.pinMode(rx.port, rx.pin) === 2 && this.pinAf(rx.port, rx.pin) === af;
    if (!ok) {
      this.note("uart-rx", "info", "A key was typed, but USART3 is not set up to receive (needs UE, RE, and PD9 in AF7).");
      return;
    }
    this.uartIn += String.fromCharCode(byte & 0xff);
    if (this.uartIn.length > 2000) this.uartIn = this.uartIn.slice(-1000);
    if (this.dmaReceive(byte)) return;
    if (this.isr & (1 << 5)) this.isr |= 1 << 3; // overrun
    else this.rdr = byte & 0xff;
    this.isr |= 1 << 5;
  }

  private txLevel(): 0 | 1 {
    return 1; // idle high; frames are drawn into the trace directly
  }

  // ---------- logic analyser ----------

  signalLevel(id: string): 0 | 1 {
    const port = id[1];
    const pin = Number(id.slice(2));
    if (id === "PD8") return this.uartReady() === null ? 1 : 0;
    return this.pinLevel(port, pin);
  }

  sampleSignals() {
    for (const s of SIGNALS) {
      if (s.id === "PD8" && this.txBusyUntil) continue;
      const lvl = this.signalLevel(s.id);
      if (lvl !== this.lastLevels[s.id]) {
        this.lastLevels[s.id] = lvl;
        const tr = this.traces[s.id];
        tr.push({ t: this.now, v: lvl });
        if (tr.length > 4000) tr.splice(0, tr.length - 4000);
      }
    }
  }

  /** Snapshot of every register, for the register viewer. */
  snapshot(): Record<string, number> {
    const out: Record<string, number> = {};
    for (const [k, v] of this.regs) out[k] = v;
    for (const port of PORTS) {
      const name = `GPIO${port}`;
      out[`${name}.IDR`] = this.clockOn(PERIPHERAL_BY_NAME[name]) ? this.computeIdr(port) : 0;
    }
    for (const t of TIMERS) out[`${t}.CNT`] = this.timCnt(t);
    out["USART3.ISR"] = this.isr >>> 0;
    out["USART3.RDR"] = this.rdr;
    return out;
  }
}
