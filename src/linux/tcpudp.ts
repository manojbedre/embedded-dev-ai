// The packets of a small TCP or UDP exchange over a link that can lose packets, for the
// TCP vs UDP simulator. Pure and seeded, so the same settings always give the same story.

export interface Pkt {
  /** Who sends it. */
  dir: "pc" | "board";
  label: string;
  kind: "setup" | "data" | "ack" | "close";
  lost?: boolean;
  /** For data: which message (1-based). */
  msg?: number;
  /** A retransmission after a timeout. */
  resent?: boolean;
  /** Arrives after the packet that was sent after it. */
  late?: boolean;
  note?: string;
}

export interface Exchange {
  pkts: Pkt[];
  /** Messages the board's program received, in the order it got them. */
  received: number[];
  sent: number;
  /** Round trips the exchange took (each timeout costs extra). */
  time: number;
}

/** A small seeded random generator (mulberry32). */
export function rng(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function exchange(proto: "tcp" | "udp", messages: number, lossPct: number, seed: number, reorder = false): Exchange {
  const r = rng(seed);
  const lost = () => r() * 100 < lossPct;
  const pkts: Pkt[] = [];
  let time = 0;
  if (proto === "udp") {
    const arrive: number[] = [];
    for (let m = 1; m <= messages; m++) {
      const l = lost();
      pkts.push({ dir: "pc", label: `DATA ${m}`, kind: "data", msg: m, lost: l, note: l ? "lost on the way: nobody notices" : undefined });
      if (!l) arrive.push(m);
    }
    // Two packets that take different paths can swap places.
    if (reorder && arrive.length >= 3) {
      const k = 1 + Math.floor(r() * (arrive.length - 2));
      [arrive[k], arrive[k + 1]] = [arrive[k + 1], arrive[k]];
      const p = pkts.find((x) => x.msg === arrive[k + 1]);
      if (p) { p.late = true; p.note = "overtaken: arrives after the next one"; }
    }
    return { pkts, received: arrive, sent: pkts.length, time: 1 };
  }
  pkts.push({ dir: "pc", label: "SYN", kind: "setup", note: "may I connect?" });
  pkts.push({ dir: "board", label: "SYN-ACK", kind: "setup", note: "yes, and may I?" });
  pkts.push({ dir: "pc", label: "ACK", kind: "setup", note: "yes: connected" });
  time += 1.5;
  const received: number[] = [];
  for (let m = 1; m <= messages; m++) {
    let tries = 0;
    for (;;) {
      tries++;
      const l = tries < 4 && lost();
      pkts.push({ dir: "pc", label: `DATA ${m}`, kind: "data", msg: m, lost: l, resent: tries > 1, note: l ? "lost: no ACK will come back" : tries > 1 ? "sent again after the timeout" : undefined });
      time += 1;
      if (l) { time += 2; continue; }
      received.push(m);
      pkts.push({ dir: "board", label: `ACK ${m}`, kind: "ack", note: tries > 1 ? "got it this time" : undefined });
      break;
    }
  }
  pkts.push({ dir: "pc", label: "FIN", kind: "close", note: "I'm done" });
  pkts.push({ dir: "board", label: "FIN-ACK", kind: "close" });
  pkts.push({ dir: "pc", label: "ACK", kind: "close", note: "closed" });
  time += 1.5;
  return { pkts, received, sent: pkts.length, time };
}
