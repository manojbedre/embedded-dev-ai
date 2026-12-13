"use client";
// Connection to the bridge firmware on a real NUCLEO-F767ZI over Web Serial.
// One connection is shared by every page, so it survives navigation.

import { FrameParser, frame, writeFrame } from "./protocol";

export type BridgeStatus = "unsupported" | "disconnected" | "connecting" | "connected" | "error";

const ST_VENDOR_ID = 0x0483;
const MAX_QUEUE = 256;

class Bridge {
  status: BridgeStatus = "disconnected";
  error = "";
  /** Latest IDR of ports A..G from the real chip. */
  inputs: number[] | null = null;
  /** Every distinct pin snapshot since the simulator last looked, so a short press between two screen frames is never lost. */
  private snaps: number[][] = [];
  /** Presses of the real B1 seen in the reports (rising edges of PC13). */
  b1Presses = 0;
  /** The board runs your own flashed program and only reports its pins (no register writes). */
  monitor = false;
  /** The flashed program accepts virtual knob values for A0-A2 ('K' frames). */
  knobs = false;
  /** Neither the bridge nor a live-view program answered: the board is shown as a plain serial port (your own UART program). */
  plain = false;
  /** Text received in plain serial mode (most recent part). */
  rxText = "";
  refused: number[] = [];
  dropped = 0;
  sent = 0;
  /** Input frames ('I') received since connecting: proves the board is reporting its pins. */
  inputFrames = 0;
  /** Latest real ADC1 result per channel (12-bit), from 'A' frames. */
  adc: Record<number, number> = {};
  /** Where lessons run: the simulator alone, or mirrored to the real board. Shared by every page. */
  target: "sim" | "board" = typeof localStorage !== "undefined" && localStorage.getItem("eda.target.v1") === "board" ? "board" : "sim";
  private port: SerialPort | null = null;
  private writer: WritableStreamDefaultWriter<Uint8Array> | null = null;
  private reader: ReadableStreamDefaultReader<Uint8Array> | null = null;
  private queue: { addr: number; value: number }[] = [];
  private pumping = false;
  private listeners = new Set<() => void>();
  private pong: (() => void) | null = null;
  version = 0;

  get supported() {
    return typeof navigator !== "undefined" && !!navigator.serial;
  }

  subscribe = (fn: () => void) => {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  };
  private emit() {
    for (const fn of this.listeners) fn();
  }
  setTarget(t: "sim" | "board") {
    this.target = t;
    try { localStorage.setItem("eda.target.v1", t); } catch { /* ignore */ }
    this.emit();
  }

  private set(status: BridgeStatus, error = "") {
    this.status = status;
    this.error = error;
    this.emit();
  }

  private triedAuto = false;

  /**
   * Reconnect without a prompt to a board this site was already allowed to use.
   * A page reload or a new tab closes the USB link, so without this a lesson would silently fall back to the simulator.
   */
  async autoConnect() {
    if (this.triedAuto || !this.supported || this.status !== "disconnected") return;
    this.triedAuto = true;
    try {
      const ports = await navigator.serial!.getPorts();
      const port = ports.find((p) => p.getInfo().usbVendorId === ST_VENDOR_ID);
      if (port) await this.connect(port, true);
    } catch { /* stay disconnected; the Connect button still works */ }
  }

  async connect(known?: SerialPort, quiet = false) {
    if (!this.supported) return this.set("unsupported", "This browser has no Web Serial. Use Chrome or Edge on a computer.");
    if (this.status === "connected" || this.status === "connecting") return;
    this.set("connecting");
    try {
      const port = known ?? await navigator.serial!.requestPort({ filters: [{ usbVendorId: ST_VENDOR_ID }] });
      await port.open({ baudRate: 115200 });
      this.port = port;
      this.writer = port.writable!.getWriter();
      this.inputFrames = 0;
      this.monitor = false;
      this.knobs = false;
      this.plain = false;
      this.rxText = "";
      this.readLoop(port);
      // A flashed program that shares USART3 with its own text announces itself every 500 ms and must not
      // receive ping bytes (they would land in the program's input), so listen first.
      let ok = await this.waitForPong(700);
      if (!ok) ok = await this.ping();
      if (!ok && this.inputFrames > 0) {
        // No answer to the ping, but pin reports are arriving: a flashed program with the live-view monitor.
        ok = true;
        this.monitor = true;
        this.version = 3;
      }
      if (!ok) {
        if (quiet) { await this.disconnect(); return; }
        // Something else is running, such as your own UART program: keep the port open as a plain serial terminal.
        this.plain = true;
        this.set("connected");
        return;
      }
      this.inputFrames = 0;
      this.b1Presses = 0;
      this.snaps = [];
      this.adc = {};
      this.refused = [];
      this.sent = 0;
      // Connecting means the learner wants the real board, so switch every lesson to it.
      this.target = "board";
      try { localStorage.setItem("eda.target.v1", "board"); } catch { /* ignore */ }
      this.set("connected");
    } catch (e) {
      const msg = (e as Error).message || String(e);
      if (quiet) return this.set("disconnected");
      if (/No port selected/i.test(msg)) return this.set("disconnected");
      this.set("error", msg.includes("Failed to open") ? "The port is busy. Close any other serial terminal (CubeIDE, PuTTY, Arduino) and try again." : msg);
    }
  }

  private waitForPong(ms: number): Promise<boolean> {
    return new Promise((resolve) => {
      const t = setTimeout(() => { this.pong = null; resolve(false); }, ms);
      this.pong = () => { clearTimeout(t); this.pong = null; resolve(true); };
    });
  }

  private ping(): Promise<boolean> {
    return new Promise((resolve) => {
      const t = setTimeout(() => { this.pong = null; resolve(false); }, 1500);
      this.pong = () => { clearTimeout(t); this.pong = null; resolve(true); };
      void this.writer?.write(frame("P"));
    });
  }

  private async readLoop(port: SerialPort) {
    const parser = new FrameParser();
    while (port.readable && this.port === port) {
      this.reader = port.readable.getReader();
      try {
        for (;;) {
          const { value, done } = await this.reader.read();
          if (done) break;
          if (!value) continue;
          if (this.plain) {
            this.rxText = (this.rxText + new TextDecoder().decode(value)).slice(-8000);
            this.emit();
            continue;
          }
          for (const f of parser.push(value)) this.onFrame(f.cmd, f.payload);
          // Bytes outside frames are the program's own text (shared UART) or text seen before plain mode starts.
          const t = parser.takeText();
          if (t.length) {
            this.rxText = (this.rxText + new TextDecoder().decode(Uint8Array.from(t))).slice(-8000);
            this.emit();
          }
        }
      } catch {
        if (this.port === port) this.set("error", "The USB link was lost. Is the board still plugged in?");
        break;
      } finally {
        this.reader.releaseLock();
      }
    }
  }

  private onFrame(cmd: string, p: Uint8Array) {
    if (cmd === "p" && p.length >= 4 && String.fromCharCode(...p.slice(0, 4)) === "EDA1") {
      this.version = (p[4] ?? 0) & 0x3f;
      this.knobs = ((p[4] ?? 0) & 0xc0) === 0xc0;
      // Bit 7: the board runs a learner's flashed program with the live-view monitor, not the bridge.
      this.monitor = ((p[4] ?? 0) & 0x80) !== 0;
      this.pong?.();
    } else if (cmd === "I" && p.length === 14) {
      const v: number[] = [];
      for (let i = 0; i < 7; i++) v.push(p[i * 2] | (p[i * 2 + 1] << 8));
      const prev = this.inputs;
      if (prev && !((prev[2] >> 13) & 1) && ((v[2] >> 13) & 1)) this.b1Presses++;
      const lastQueued = this.snaps[this.snaps.length - 1] ?? prev;
      if (!lastQueued || lastQueued.some((x, i) => x !== v[i])) {
        this.snaps.push(v);
        if (this.snaps.length > 64) this.snaps.shift();
      }
      this.inputs = v;
      this.inputFrames++;
    } else if (cmd === "A" && p.length === 3) {
      this.adc[p[0]] = p[1] | (p[2] << 8);
    } else if (cmd === "x" && p.length === 4) {
      this.refused.push(p[0] | (p[1] << 8) | (p[2] << 16) | (p[3] << 24));
    }
  }

  /** Pin snapshots received since the last call, oldest first. */
  takeInputs(): number[][] {
    const q = this.snaps;
    this.snaps = [];
    return q;
  }

  async disconnect() {
    const port = this.port;
    this.port = null;
    this.queue = [];
    this.inputs = null;
    try { await this.reader?.cancel(); } catch { /* ignore */ }
    try { this.writer?.releaseLock(); } catch { /* ignore */ }
    try { await port?.close(); } catch { /* ignore */ }
    this.writer = null;
    this.set("disconnected");
  }

  /** Plain serial mode: send typed text to the board. */
  async sendText(text: string) {
    if (!(this.plain || this.monitor) || !this.writer) return;
    await this.writer.write(new TextEncoder().encode(text));
  }

  clearText() { this.rxText = ""; this.emit(); }

  /** Virtual knob: tell a flashed program what ADC channel ch should read (0-4095), or null for the real pin. */
  async sendKnob(ch: number, value: number | null) {
    if (!this.monitor || !this.knobs || !this.writer) return;
    const v = value === null ? 0xffff : Math.max(0, Math.min(4095, Math.round(value)));
    await this.writer.write(frame("K", [ch, v & 0xff, v >> 8]));
  }

  /**
   * After a flash the ST-LINK restarts the chip and may drop the USB serial port for a moment.
   * Close the link now and reconnect quietly once the new program is up, so the live view returns by itself.
   */
  async reconnectAfterFlash() {
    if (!this.supported) return;
    const wasConnected = this.status === "connected";
    await this.disconnect();
    for (const wait of [2500, 2500, 4000, 6000]) {
      await new Promise((r) => setTimeout(r, wait));
      try {
        const ports = await navigator.serial!.getPorts();
        const port = ports.find((p) => p.getInfo().usbVendorId === ST_VENDOR_ID);
        if (!port) continue;
        await this.connect(port, true);
        if (this.status === "connected") return;
      } catch { /* try again */ }
    }
    if (wasConnected) this.set("disconnected");
  }

  /** Queue a register write. A newer value for the same register replaces a pending one at the end of the queue. */
  write(addr: number, value: number) {
    if (this.status !== "connected" || this.plain || this.monitor) return;
    const last = this.queue[this.queue.length - 1];
    if (last && last.addr === addr) last.value = value;
    else if (this.queue.length >= MAX_QUEUE) { this.dropped++; this.queue.shift(); this.queue.push({ addr, value }); }
    else this.queue.push({ addr, value });
    void this.pump();
  }

  /** Put every pin on the real board back to its reset state. */
  resetPins() {
    if (this.status !== "connected") return;
    this.queue = [];
    this.dropped = 0;
    void this.writer?.write(frame("Z"));
  }

  get backlog() {
    return this.queue.length;
  }

  private async pump() {
    if (this.pumping || !this.writer) return;
    this.pumping = true;
    try {
      while (this.queue.length && this.writer) {
        // A clock switch (RCC->CFGR) retunes the board's UART: send it last in its batch and
        // give the board a moment, so no byte arrives while the baud rate changes.
        const cut = this.queue.slice(0, 8).findIndex((w) => w.addr >>> 0 === 0x40023808);
        const batch = this.queue.splice(0, cut >= 0 ? cut + 1 : 8);
        const bytes = new Uint8Array(batch.length * 12);
        batch.forEach((w, i) => bytes.set(writeFrame(w.addr, w.value), i * 12));
        await this.writer.write(bytes);
        this.sent += batch.length;
        if (cut >= 0) await new Promise((r) => setTimeout(r, 30));
      }
    } catch {
      this.set("error", "Writing to the board failed. Unplug it, plug it back in and connect again.");
    } finally {
      this.pumping = false;
    }
  }
}

export const bridge = new Bridge();
