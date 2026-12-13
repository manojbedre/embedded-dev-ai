// Frame encoding for the bridge firmware (see firmware/bridge/proto.h).
export const SYNC = 0xa5;

export function frame(cmd: string, payload: number[] = []): Uint8Array {
  const c = cmd.charCodeAt(0);
  let check = c ^ payload.length;
  for (const b of payload) check ^= b;
  return Uint8Array.from([SYNC, c, payload.length, ...payload, check & 0xff]);
}

const le32 = (v: number) => [v & 0xff, (v >>> 8) & 0xff, (v >>> 16) & 0xff, (v >>> 24) & 0xff];

export const writeFrame = (addr: number, value: number) => frame("W", [...le32(addr >>> 0), ...le32(value >>> 0)]);

export interface Frame { cmd: string; payload: Uint8Array }

/** Incremental parser: feed bytes, get complete frames with valid checks. */
export class FrameParser {
  private buf: number[] = [];
  /** Bytes that were not part of any frame, such as a program's own text on a shared UART. */
  text: number[] = [];

  push(bytes: Uint8Array): Frame[] {
    const out: Frame[] = [];
    for (const b of bytes) this.buf.push(b);
    for (;;) {
      const start = this.buf.indexOf(SYNC);
      if (start < 0) { this.text.push(...this.buf); this.buf = []; break; }
      if (start > 0) this.text.push(...this.buf.splice(0, start));
      if (this.buf.length < 4) break;
      const len = this.buf[2];
      if (len > 32) { this.text.push(this.buf.shift()!); continue; }
      if (this.buf.length < len + 4) break;
      let check = this.buf[1] ^ len;
      for (let i = 0; i < len; i++) check ^= this.buf[3 + i];
      if (check !== this.buf[3 + len]) { this.text.push(this.buf.shift()!); continue; }
      out.push({ cmd: String.fromCharCode(this.buf[1]), payload: Uint8Array.from(this.buf.slice(3, 3 + len)) });
      this.buf.splice(0, len + 4);
    }
    return out;
  }

  /** Take the non-frame bytes collected so far. */
  takeText(): number[] {
    const t = this.text;
    this.text = [];
    return t;
  }
}
