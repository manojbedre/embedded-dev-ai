// A small simulated network for the networking lessons. The developer PC (dev-pc, 192.168.1.10)
// and the board (embedded-lab, 192.168.1.50) sit on one home network behind a router
// (192.168.1.1). Programs on either machine can listen on TCP or UDP ports, connect, send, and
// watch the packets go past with tcpdump. An MQTT broker (mosquitto) runs on the PC.

import type { LinuxSystem } from "./system";

export type Proto = "tcp" | "udp";

export interface HostInfo { name: string; ip: string; mac: string; gateway?: boolean; internet?: boolean }

export const HOSTS: HostInfo[] = [
  { name: "dev-pc", ip: "192.168.1.10", mac: "3c:52:82:4a:7e:10" },
  { name: "embedded-lab", ip: "192.168.1.50", mac: "dc:a6:32:12:34:56" },
  { name: "router", ip: "192.168.1.1", mac: "f4:f2:6d:00:11:01", gateway: true },
  { name: "example.com", ip: "93.184.215.14", mac: "", internet: true },
];

export const SERVICES: Record<number, string> = { 22: "ssh", 53: "domain", 80: "http", 443: "https", 1883: "mqtt", 8000: "irdmi", 8080: "http-alt" };

/** One end of a TCP connection as the server sees it. */
export interface Incoming { fromIp: string; fromPort: number; data: string }

export interface Listener {
  proto: Proto;
  /** The machine it runs on. */
  host: string;
  /** The address it is bound to: 0.0.0.0 (every address), 127.0.0.1 (this machine only) or the host's own. */
  ip: string;
  port: number;
  /** Program name and pid for ss -p. */
  prog: string;
  pid: number;
  /** Who started it (ss -p shows other users' programs only to root). */
  user?: string;
  /** TCP: handle one connection and return the reply. UDP: handle one datagram. */
  handle: (msg: Incoming) => Promise<string> | string;
}

export interface Conn { proto: Proto; local: string; peer: string; prog: string; pid: number }

type Tap = (line: string, pkt: { src: string; dst: string; proto: Proto | "icmp"; sport?: number; dport?: number }) => void;

/** What the broker keeps per subscriber. */
interface Sub { id: number; filter: string; deliver: (topic: string, msg: string) => void }

export class Net {
  systems = new Map<string, LinuxSystem>();
  listeners: Listener[] = [];
  conns: Conn[] = [];
  taps = new Set<{ ip: string | null; filter: (p: Parameters<Tap>[1]) => boolean; fn: Tap }>();
  /** Interfaces taken down with `ip link set eth0 down`, by host IP. */
  down = new Set<string>();
  private nextPort = 43122;
  private seq = 1000;
  // MQTT broker on dev-pc:1883
  private subs: Sub[] = [];
  private nextSub = 1;
  retained = new Map<string, string>();
  /** Every message the broker passed on, for lesson checks. */
  mqttLog: { topic: string; msg: string; from: string }[] = [];
  /** Every TCP connection attempt, for lesson checks. */
  tcpLog: { from: string; to: string; port: number; ok: boolean }[] = [];
  udpLog: { from: string; to: string; port: number; delivered: boolean }[] = [];

  constructor() {
    // Services that are always running.
    this.listeners.push(
      { proto: "tcp", host: "192.168.1.50", ip: "0.0.0.0", port: 22, prog: "sshd", pid: 612, handle: () => "SSH-2.0-OpenSSH_9.6p1\r\n" },
      { proto: "tcp", host: "192.168.1.10", ip: "0.0.0.0", port: 1883, prog: "mosquitto", pid: 845, handle: () => "" },
      { proto: "tcp", host: "93.184.215.14", ip: "0.0.0.0", port: 80, prog: "nginx", pid: 1, handle: () => httpResponse(200, "text/html", "<!doctype html>\n<html><head><title>Example Domain</title></head>\n<body><h1>Example Domain</h1></body></html>\n", "nginx") },
    );
  }

  attach(sys: LinuxSystem) { this.systems.set(ipOf(sys.hostname) ?? "192.168.1.50", sys); }
  /** The address of the machine `sys` runs on. */
  ipFor(sys: LinuxSystem) { return ipOf(sys.hostname) ?? "192.168.1.50"; }

  /** Name or address → address, or null when the name is unknown. */
  resolve(host: string): string | null {
    if (host === "localhost") return "127.0.0.1";
    if (/^\d+\.\d+\.\d+\.\d+$/.test(host)) return host;
    return HOSTS.find((h) => h.name === host || h.name === host.replace(/\.local$/, ""))?.ip ?? null;
  }

  nameOf(ip: string) { return HOSTS.find((h) => h.ip === ip)?.name ?? ip; }

  ephemeral() { this.nextPort += 7; return this.nextPort; }

  /** Can `from` reach `to` at all? Returns an error message or null. */
  route(from: string, to: string): "unreachable-net" | "unreachable-host" | null {
    if (to === "127.0.0.1" || to === from) return null;
    if (this.down.has(from)) return "unreachable-net";
    if (this.down.has(to)) return "unreachable-host";
    if (!HOSTS.some((h) => h.ip === to)) return "unreachable-host";
    return null;
  }

  /** The listener that a packet from `fromIp` to `toIp:port` reaches. */
  find(proto: Proto, fromIp: string, toIp: string, port: number) {
    const host = toIp === "127.0.0.1" ? fromIp : toIp;
    return this.listeners.find((l) => l.proto === proto && l.port === port && l.host === host && (l.ip === "0.0.0.0" || l.ip === toIp));
  }

  listen(l: Listener): Listener | "in-use" {
    const clash = this.listeners.find((x) => x.proto === l.proto && x.port === l.port && x.host === l.host && (x.ip === l.ip || x.ip === "0.0.0.0" || l.ip === "0.0.0.0"));
    if (clash) return "in-use";
    this.listeners.push(l);
    return l;
  }

  close(l: Listener) { this.listeners = this.listeners.filter((x) => x !== l); }

  /** Listeners that live on `hostIp` (for ss). */
  listenersOn(hostIp: string) { return this.listeners.filter((l) => l.host === hostIp); }

  private emit(src: string, dst: string, proto: Proto | "icmp", text: (names: boolean) => string, sport?: number, dport?: number) {
    for (const t of this.taps) {
      if (t.ip && t.ip !== src && t.ip !== dst) continue;
      const pkt = { src, dst, proto, sport, dport };
      if (!t.filter(pkt)) continue;
      t.fn(text(true), pkt);
    }
  }

  private addr(ip: string, port: number | undefined, names: boolean) {
    const host = names ? this.nameOf(ip) : ip;
    const p = port === undefined ? "" : "." + (names && SERVICES[port] ? SERVICES[port] : port);
    return host + p;
  }

  /** A full TCP exchange: handshake, send `data`, read the reply, close. */
  async tcp(fromIp: string, toIp: string, port: number, data: string, prog = "nc", pid = 0): Promise<{ ok: true; reply: string; sport: number } | { ok: false; error: "refused" | "unreachable-net" | "unreachable-host" | "timeout" }> {
    const r = this.route(fromIp, toIp);
    const sport = this.ephemeral();
    if (r) { this.tcpLog.push({ from: fromIp, to: toIp, port, ok: false }); return { ok: false, error: r === "unreachable-net" ? "unreachable-net" : "timeout" }; }
    const pk = (s: string, d: string, sp: number, dp: number, rest: string) =>
      this.emit(s, d, "tcp", (n) => `IP ${this.addr(s, sp, n)} > ${this.addr(d, dp, n)}: ${rest}`, sp, dp);
    const a = this.seq += 1000, b = this.seq + 500;
    pk(fromIp, toIp, sport, port, `Flags [S], seq ${a}, win 64240, options [mss 1460], length 0`);
    const l = this.find("tcp", fromIp, toIp, port);
    if (!l) {
      pk(toIp, fromIp, port, sport, `Flags [R.], seq 0, ack ${a + 1}, win 0, length 0`);
      this.tcpLog.push({ from: fromIp, to: toIp, port, ok: false });
      return { ok: false, error: "refused" };
    }
    pk(toIp, fromIp, port, sport, `Flags [S.], seq ${b}, ack ${a + 1}, win 65160, options [mss 1460], length 0`);
    pk(fromIp, toIp, sport, port, `Flags [.], ack 1, win 502, length 0`);
    this.conns.push({ proto: "tcp", local: `${fromIp}:${sport}`, peer: `${toIp}:${port}`, prog, pid });
    const len = new TextEncoder().encode(data).length;
    if (len) {
      pk(fromIp, toIp, sport, port, `Flags [P.], seq 1:${len + 1}, ack 1, win 502, length ${len}`);
      pk(toIp, fromIp, port, sport, `Flags [.], ack ${len + 1}, win 509, length 0`);
    }
    const reply = await l.handle({ fromIp, fromPort: sport, data });
    const rlen = new TextEncoder().encode(reply).length;
    if (rlen) {
      pk(toIp, fromIp, port, sport, `Flags [P.], seq 1:${rlen + 1}, ack ${len + 1}, win 509, length ${rlen}`);
      pk(fromIp, toIp, sport, port, `Flags [.], ack ${rlen + 1}, win 502, length 0`);
    }
    pk(fromIp, toIp, sport, port, `Flags [F.], seq ${len + 1}, ack ${rlen + 1}, win 502, length 0`);
    pk(toIp, fromIp, port, sport, `Flags [F.], seq ${rlen + 1}, ack ${len + 2}, win 509, length 0`);
    pk(fromIp, toIp, sport, port, `Flags [.], ack ${rlen + 2}, win 502, length 0`);
    this.conns = this.conns.filter((c) => c.local !== `${fromIp}:${sport}`);
    this.tcpLog.push({ from: fromIp, to: toIp, port, ok: true });
    return { ok: true, reply, sport };
  }

  /** Send one UDP datagram. Nobody listening is not an error for the sender. */
  async udp(fromIp: string, toIp: string, port: number, data: string): Promise<"sent" | "unreachable-net"> {
    const r = this.route(fromIp, toIp);
    if (r === "unreachable-net") return "unreachable-net";
    const sport = this.ephemeral();
    const len = new TextEncoder().encode(data).length;
    this.emit(fromIp, toIp, "udp", (n) => `IP ${this.addr(fromIp, sport, n)} > ${this.addr(toIp, port, n)}: UDP, length ${len}`, sport, port);
    if (r) { this.udpLog.push({ from: fromIp, to: toIp, port, delivered: false }); return "sent"; }
    const l = this.find("udp", fromIp, toIp, port);
    if (!l) {
      this.emit(toIp, fromIp, "icmp", (n) => `IP ${n ? this.nameOf(toIp) : toIp} > ${n ? this.nameOf(fromIp) : fromIp}: ICMP ${toIp} udp port ${port} unreachable, length ${len + 36}`);
      this.udpLog.push({ from: fromIp, to: toIp, port, delivered: false });
      return "sent";
    }
    this.udpLog.push({ from: fromIp, to: toIp, port, delivered: true });
    await l.handle({ fromIp, fromPort: sport, data });
    return "sent";
  }

  /** One ping: the round trip in ms, or why it failed. */
  ping(fromIp: string, toIp: string, seq: number): number | "unreachable-net" | "unreachable-host" {
    const r = this.route(fromIp, toIp);
    if (r) return r;
    this.emit(fromIp, toIp, "icmp", (n) => `IP ${n ? this.nameOf(fromIp) : fromIp} > ${n ? this.nameOf(toIp) : toIp}: ICMP echo request, id 4711, seq ${seq}, length 64`);
    this.emit(toIp, fromIp, "icmp", (n) => `IP ${n ? this.nameOf(toIp) : toIp} > ${n ? this.nameOf(fromIp) : fromIp}: ICMP echo reply, id 4711, seq ${seq}, length 64`);
    if (toIp === "127.0.0.1" || toIp === fromIp) return 0.031 + 0.004 * (seq % 3);
    if (HOSTS.find((h) => h.ip === toIp)?.internet) return 11.8 + 0.7 * (seq % 3);
    return 0.412 + 0.021 * (seq % 3);
  }

  // ---------------------------------------------------------------- MQTT broker

  subscribe(filter: string, deliver: Sub["deliver"]) {
    const s: Sub = { id: this.nextSub++, filter, deliver };
    this.subs.push(s);
    for (const [t, m] of this.retained) if (topicMatches(filter, t)) deliver(t, m);
    return () => { this.subs = this.subs.filter((x) => x !== s); };
  }

  publish(topic: string, msg: string, retain: boolean, from: string) {
    if (retain) { if (msg === "") this.retained.delete(topic); else this.retained.set(topic, msg); }
    this.mqttLog.push({ topic, msg, from });
    for (const s of [...this.subs]) if (topicMatches(s.filter, topic)) s.deliver(topic, msg);
  }
}

/** MQTT topic filters: + matches one level, # matches the rest. */
export function topicMatches(filter: string, topic: string): boolean {
  const f = filter.split("/"), t = topic.split("/");
  for (let i = 0; i < f.length; i++) {
    if (f[i] === "#") return true;
    if (i >= t.length) return false;
    if (f[i] !== "+" && f[i] !== t[i]) return false;
  }
  return f.length === t.length;
}

export function ipOf(hostname: string) { return HOSTS.find((h) => h.name === hostname)?.ip ?? null; }

export function httpResponse(code: number, type: string, body: string, server = "SimpleHTTP/0.6 Python/3.12.3") {
  const reason = code === 200 ? "OK" : code === 404 ? "Not Found" : "Error";
  return `HTTP/1.0 ${code} ${reason}\r\nServer: ${server}\r\nDate: ${new Date().toUTCString()}\r\nContent-type: ${type}\r\nContent-Length: ${new TextEncoder().encode(body).length}\r\n\r\n${body}`;
}
