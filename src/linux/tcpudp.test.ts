import { describe, expect, it } from "vitest";
import { exchange } from "./tcpudp";

describe("TCP vs UDP simulator", () => {
  it("TCP always delivers every message in order, resending lost ones", () => {
    for (let seed = 1; seed < 30; seed++) {
      const e = exchange("tcp", 5, 40, seed);
      expect(e.received).toEqual([1, 2, 3, 4, 5]);
      expect(e.pkts.slice(0, 3).map((p) => p.label)).toEqual(["SYN", "SYN-ACK", "ACK"]);
      const lost = e.pkts.filter((p) => p.lost).length;
      expect(e.pkts.filter((p) => p.resent).length).toBe(lost);
    }
  });
  it("UDP sends each message once and loses some", () => {
    const e = exchange("udp", 5, 40, 3);
    expect(e.sent).toBe(5);
    expect(e.received.length).toBe(5 - e.pkts.filter((p) => p.lost).length);
    expect(exchange("udp", 5, 0, 1).received).toEqual([1, 2, 3, 4, 5]);
  });
  it("UDP can reorder packets", () => {
    const e = exchange("udp", 5, 0, 4, true);
    expect([...e.received].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(e.received).not.toEqual([1, 2, 3, 4, 5]);
  });
  it("no loss means no extra packets for TCP", () => {
    expect(exchange("tcp", 5, 0, 1).sent).toBe(3 + 10 + 3);
  });
});
