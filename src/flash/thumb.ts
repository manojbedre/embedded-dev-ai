// A tiny Thumb-2 assembler: just the instructions the flash compiler emits (ARMv7E-M, Cortex-M7).
// Every 32-bit instruction is written as two little-endian halfwords, first halfword first.

export type Reg = number; // r0..r15
export const SP = 13, LR = 14, PC = 15;

export const COND = { EQ: 0, NE: 1, HS: 2, LO: 3, HI: 8, LS: 9, GE: 10, LT: 11, GT: 12, LE: 13 } as const;
export type Cond = keyof typeof COND;

export class Label {
  pos = -1;
}

type Fixup = { at: number; label: Label; kind: "b" | "bl" | "bcond"; cond?: number };

export class Asm {
  private bytes: number[] = [];
  private fixups: Fixup[] = [];
  /** Calls to functions by name, resolved by the linker. */
  calls: { at: number; name: string; line: number; tail?: boolean }[] = [];

  get pos() { return this.bytes.length; }

  h(v: number) { this.bytes.push(v & 0xff, (v >> 8) & 0xff); }
  w32(hi: number, lo: number) { this.h(hi); this.h(lo); }
  word(v: number) { this.bytes.push(v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff); }

  bind(l: Label) { l.pos = this.pos; }

  // ---- moves ----
  movw(d: Reg, imm: number) {
    const i = (imm >> 11) & 1, imm4 = (imm >> 12) & 0xf, imm3 = (imm >> 8) & 7, imm8 = imm & 0xff;
    this.w32(0xf240 | (i << 10) | imm4, (imm3 << 12) | (d << 8) | imm8);
  }
  movt(d: Reg, imm: number) {
    const i = (imm >> 11) & 1, imm4 = (imm >> 12) & 0xf, imm3 = (imm >> 8) & 7, imm8 = imm & 0xff;
    this.w32(0xf2c0 | (i << 10) | imm4, (imm3 << 12) | (d << 8) | imm8);
  }
  /** Load any 32-bit constant without touching the flags. */
  imm(d: Reg, v: number) {
    v = v >>> 0;
    this.movw(d, v & 0xffff);
    if (v >>> 16) this.movt(d, v >>> 16);
  }
  /** MOVW+MOVT with a value filled in later (such as the address of a string placed after the code). */
  immLater(d: Reg): number { const at = this.pos; this.movw(d, 0); this.movt(d, 0); return at; }
  patchImm(at: number, d: Reg, v: number) {
    const save = this.bytes;
    this.bytes = [];
    this.movw(d, v & 0xffff); this.movt(d, v >>> 16);
    const code = this.bytes;
    this.bytes = save;
    for (let i = 0; i < 8; i++) this.bytes[at + i] = code[i];
  }
  /** Raw bytes, such as string data. */
  raw(b: number[]) { this.bytes.push(...b); }
  mov(d: Reg, m: Reg) { this.h(0x4600 | ((d & 8) << 4) | (m << 3) | (d & 7)); }

  // ---- data processing, register forms (flags untouched) ----
  private dp(op: number, d: Reg, n: Reg, m: Reg) { this.w32(op | n, (d << 8) | m); }
  add(d: Reg, n: Reg, m: Reg) { this.dp(0xeb00, d, n, m); }
  sub(d: Reg, n: Reg, m: Reg) { this.dp(0xeba0, d, n, m); }
  and(d: Reg, n: Reg, m: Reg) { this.dp(0xea00, d, n, m); }
  orr(d: Reg, n: Reg, m: Reg) { this.dp(0xea40, d, n, m); }
  eor(d: Reg, n: Reg, m: Reg) { this.dp(0xea80, d, n, m); }
  mvn(d: Reg, m: Reg) { this.w32(0xea6f, (d << 8) | m); }
  mul(d: Reg, n: Reg, m: Reg) { this.w32(0xfb00 | n, 0xf000 | (d << 8) | m); }
  sdiv(d: Reg, n: Reg, m: Reg) { this.w32(0xfb90 | n, 0xf0f0 | (d << 8) | m); }
  /** d = a - n * m */
  mls(d: Reg, n: Reg, m: Reg, a: Reg) { this.w32(0xfb00 | n, (a << 12) | (d << 8) | 0x10 | m); }
  lsl(d: Reg, n: Reg, m: Reg) { this.w32(0xfa00 | n, 0xf000 | (d << 8) | m); }
  lsr(d: Reg, n: Reg, m: Reg) { this.w32(0xfa20 | n, 0xf000 | (d << 8) | m); }
  /** d = 0 - n */
  neg(d: Reg, n: Reg) { this.w32(0xf1c0 | n, d << 8); }
  cmp(n: Reg, m: Reg) { this.w32(0xebb0 | n, 0x0f00 | m); }
  cmp0(n: Reg) { this.w32(0xf1b0 | n, 0x0f00); }
  /** MOV.W d, #imm8 (no flags) */
  movi8(d: Reg, imm8: number) { this.w32(0xf04f, (d << 8) | (imm8 & 0xff)); }
  /** ADDW d, n, #imm12 */
  addw(d: Reg, n: Reg, imm12: number) {
    if (imm12 < 0 || imm12 > 4095) throw new Error("addw range");
    const i = (imm12 >> 11) & 1, imm3 = (imm12 >> 8) & 7, imm8 = imm12 & 0xff;
    this.w32(0xf200 | (i << 10) | n, (imm3 << 12) | (d << 8) | imm8);
  }

  // ---- memory ----
  private ls(op: number, t: Reg, n: Reg, imm12: number) {
    if (imm12 < 0 || imm12 > 4095) throw new Error("offset range");
    this.w32(op | n, (t << 12) | imm12);
  }
  ldr(t: Reg, n: Reg, off = 0) { this.ls(0xf8d0, t, n, off); }
  str(t: Reg, n: Reg, off = 0) { this.ls(0xf8c0, t, n, off); }
  ldrb(t: Reg, n: Reg, off = 0) { this.ls(0xf890, t, n, off); }
  strb(t: Reg, n: Reg, off = 0) { this.ls(0xf880, t, n, off); }
  ldrh(t: Reg, n: Reg, off = 0) { this.ls(0xf8b0, t, n, off); }
  strh(t: Reg, n: Reg, off = 0) { this.ls(0xf8a0, t, n, off); }
  load(t: Reg, n: Reg, width: 1 | 2 | 4) { if (width === 1) this.ldrb(t, n); else if (width === 2) this.ldrh(t, n); else this.ldr(t, n); }
  store(t: Reg, n: Reg, width: 1 | 2 | 4) { if (width === 1) this.strb(t, n); else if (width === 2) this.strh(t, n); else this.str(t, n); }

  /** PUSH/POP of low registers, optionally with LR / PC. */
  push(regs: Reg[], lr = false) { this.h(0xb400 | (lr ? 0x100 : 0) | regs.reduce((a, r) => a | (1 << r), 0)); }
  pop(regs: Reg[], pc = false) { this.h(0xbc00 | (pc ? 0x100 : 0) | regs.reduce((a, r) => a | (1 << r), 0)); }
  subSp(bytes: number) { this.h(0xb080 | (bytes >> 2)); }
  addSp(bytes: number) { this.h(0xb000 | (bytes >> 2)); }
  /** A SUB SP placeholder, patched once the frame size is known. */
  subSpLater(): number { const at = this.pos; this.h(0xb080); return at; }
  patchSubSp(at: number, bytes: number) {
    if (bytes > 508) throw new Error("frame too large");
    const v = 0xb080 | (bytes >> 2);
    this.bytes[at] = v & 0xff; this.bytes[at + 1] = v >> 8;
  }

  bx(m: Reg) { this.h(0x4700 | (m << 3)); }
  nop() { this.h(0xbf00); }
  wfi() { this.h(0xbf30); }
  cpsie() { this.h(0xb662); }
  cpsid() { this.h(0xb672); }
  dsb() { this.w32(0xf3bf, 0x8f4f); }
  isb() { this.w32(0xf3bf, 0x8f6f); }

  // ---- branches (always the 32-bit forms, fixed up at the end) ----
  b(l: Label) { this.fixups.push({ at: this.pos, label: l, kind: "b" }); this.w32(0, 0); }
  bcond(c: Cond, l: Label) { this.fixups.push({ at: this.pos, label: l, kind: "bcond", cond: COND[c] }); this.w32(0, 0); }
  bl(name: string, line: number) { this.calls.push({ at: this.pos, name, line }); this.w32(0, 0); }
  /** B.W to a function by name (a tail call: it returns straight to our caller). */
  bTail(name: string, line: number) { this.calls.push({ at: this.pos, name, line, tail: true }); this.w32(0, 0); }
  blTo(l: Label) { this.fixups.push({ at: this.pos, label: l, kind: "bl" }); this.w32(0, 0); }

  private put32(at: number, hi: number, lo: number) {
    this.bytes[at] = hi & 0xff; this.bytes[at + 1] = (hi >> 8) & 0xff;
    this.bytes[at + 2] = lo & 0xff; this.bytes[at + 3] = (lo >> 8) & 0xff;
  }

  /** Write a B.W or BL from `at` to `target` (both byte offsets in this buffer). */
  patchBranch(at: number, target: number, link: boolean) {
    const off = target - (at + 4);
    if (off < -(1 << 24) || off >= 1 << 24) throw new Error("branch range");
    const s = off < 0 ? 1 : 0;
    const i1 = (off >> 23) & 1, i2 = (off >> 22) & 1;
    const j1 = (~(i1 ^ s)) & 1, j2 = (~(i2 ^ s)) & 1;
    const imm10 = (off >> 12) & 0x3ff, imm11 = (off >> 1) & 0x7ff;
    this.put32(at, 0xf000 | (s << 10) | imm10, (link ? 0xd000 : 0x9000) | (j1 << 13) | (j2 << 11) | imm11);
  }

  private patchCond(at: number, target: number, cond: number) {
    const off = target - (at + 4);
    if (off < -(1 << 20) || off >= 1 << 20) throw new Error("branch range");
    const s = off < 0 ? 1 : 0;
    const j2 = (off >> 19) & 1, j1 = (off >> 18) & 1;
    const imm6 = (off >> 12) & 0x3f, imm11 = (off >> 1) & 0x7ff;
    this.put32(at, 0xf000 | (s << 10) | (cond << 6) | imm6, 0x8000 | (j1 << 13) | (j2 << 11) | imm11);
  }

  resolve() {
    for (const f of this.fixups) {
      if (f.label.pos < 0) throw new Error("unbound label");
      if (f.kind === "bcond") this.patchCond(f.at, f.label.pos, f.cond!);
      else this.patchBranch(f.at, f.label.pos, f.kind === "bl");
    }
  }

  align4() { while (this.pos & 3) this.bytes.push(0); }
  out(): Uint8Array { return Uint8Array.from(this.bytes); }
  setWord(at: number, v: number) {
    this.bytes[at] = v & 0xff; this.bytes[at + 1] = (v >>> 8) & 0xff;
    this.bytes[at + 2] = (v >>> 16) & 0xff; this.bytes[at + 3] = (v >>> 24) & 0xff;
  }
}
