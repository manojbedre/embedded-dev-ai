import { describe, expect, it } from "vitest";
import { Shell } from "./shell";
import { LinuxSystem } from "./system";

function term() {
  let out = "", err = "", stop = false;
  return {
    io: { out: (t: string) => { out += t; }, err: (t: string) => { err += t; }, cancelled: () => stop },
    get out() { return out; }, get err() { return err; },
    stop() { stop = true; },
    clear() { out = ""; err = ""; },
  };
}
const tick = (ms = 120) => new Promise((r) => setTimeout(r, ms));

function machines() {
  const pc = new Shell(new LinuxSystem("pc"));
  return { pc, board: pc.board };
}

describe("network", () => {
  it("ip addr and ip route show each machine's address", async () => {
    const { pc, board } = machines();
    const a = term(); await board.run("ip -br a", a.io);
    expect(a.out).toContain("192.168.1.50/24");
    const b = term(); await pc.run("hostname -I", b.io);
    expect(b.out).toBe("192.168.1.10 \n");
    const c = term(); await pc.run("ip route", c.io);
    expect(c.out).toMatch(/^default via 192.168.1.1 dev eth0/);
  });

  it("ping reaches the board, fails for unknown and missing hosts", async () => {
    const { pc } = machines();
    const a = term(); expect(await pc.run("ping -c 2 -i 0.2 embedded-lab", a.io)).toBe(0);
    expect(a.out).toContain("64 bytes from embedded-lab (192.168.1.50): icmp_seq=1 ttl=64 time=0.433 ms");
    expect(a.out).toContain("2 packets transmitted, 2 received, 0% packet loss");
    const b = term(); expect(await pc.run("ping -c 1 nosuchbox", b.io)).toBe(2);
    expect(b.err).toBe("ping: nosuchbox: Name or service not known\n");
    const c = term(); expect(await pc.run("ping -c 1 192.168.1.99", c.io)).toBe(1);
    expect(c.out).toContain("Destination Host Unreachable");
  });

  it("TCP: refused with no server, then a board server gets the PC's message", async () => {
    const { pc, board } = machines();
    const a = term(); expect(await pc.run("echo hi | nc embedded-lab 5000", a.io)).toBe(1);
    expect(a.err).toContain("nc: connect to embedded-lab (192.168.1.50) port 5000 (tcp) failed: Connection refused");
    const srv = term();
    const running = board.run("echo 'hello from the board' | nc -l 5000", srv.io);
    await tick();
    const s = term(); await board.run("ss -tln", s.io);
    expect(s.out).toMatch(/LISTEN .*0\.0\.0\.0:5000/);
    const b = term(); expect(await pc.run("echo 'hello from the PC' | nc embedded-lab 5000", b.io)).toBe(0);
    expect(b.out).toBe("hello from the board\n");
    expect(await running).toBe(0);
    expect(srv.out).toBe("hello from the PC\n");
  });

  it("UDP: sending to nobody is silent; a listener prints every datagram", async () => {
    const { pc, board } = machines();
    const a = term(); expect(await pc.run("echo lost | nc -u -w1 embedded-lab 6000", a.io)).toBe(0);
    expect(a.out + a.err).toBe("");
    const srv = term();
    const running = board.run("nc -lu 6000", srv.io);
    await tick();
    await pc.run("echo temp=24 | nc -u -w1 embedded-lab 6000", term().io);
    await pc.run("echo temp=25 | nc -u -w1 embedded-lab 6000", term().io);
    srv.stop(); await running;
    expect(srv.out).toBe("temp=24\ntemp=25\n");
  });

  it("port in use, privileged ports and tcpdump without root", async () => {
    const { board } = machines();
    const one = term(); const r1 = board.run("nc -l 5000", one.io); await tick();
    const two = term(); expect(await board.run("nc -l 5000", two.io)).toBe(1);
    expect(two.err).toContain("nc: Address already in use");
    one.stop(); await r1;
    const p = term(); expect(await board.run("nc -l 80", p.io)).toBe(1);
    expect(p.err).toContain("Permission denied");
    const t = term(); expect(await board.run("tcpdump -i eth0", t.io)).toBe(1);
    expect(t.err).toContain("You don't have permission");
  });

  it("tcpdump shows the three-way handshake", async () => {
    const { pc, board } = machines();
    const srv = term(); const s = board.run("nc -l 5000", srv.io); await tick();
    const cap = term(); const c = board.run("sudo tcpdump -n -t -c 3 port 5000", cap.io); await tick();
    await pc.run("echo hi | nc embedded-lab 5000", term().io);
    await c; await s;
    const lines = cap.out.trim().split("\n");
    expect(lines[0]).toMatch(/^IP 192\.168\.1\.10\.\d+ > 192\.168\.1\.50\.5000: Flags \[S\], seq/);
    expect(lines[1]).toMatch(/^IP 192\.168\.1\.50\.5000 > 192\.168\.1\.10\.\d+: Flags \[S\.\]/);
    expect(lines[2]).toMatch(/Flags \[\.\], ack 1/);
  });

  it("curl fetches files from python3 -m http.server on the board", async () => {
    const { pc, board } = machines();
    await board.run("echo 24.5 > temp.txt", term().io);
    const srv = term(); const s = board.run("python3 -m http.server 8000", srv.io); await tick();
    const a = term(); await pc.run("curl http://embedded-lab:8000/temp.txt", a.io);
    expect(a.out).toBe("24.5\n");
    const b = term(); await pc.run("curl -i http://embedded-lab:8000/nothere", b.io);
    expect(b.out).toMatch(/^HTTP\/1.0 404 Not Found/);
    srv.stop(); await s;
    expect(srv.err).toMatch(/192\.168\.1\.10 - - \[.*\] "GET \/temp\.txt HTTP\/1\.1" 200 -/);
    const c = term(); expect(await pc.run("curl http://embedded-lab:8000/", c.io)).toBe(7);
    expect(c.err).toContain("Couldn't connect to server");
  });

  it("MQTT: the board publishes, the PC subscribes with wildcards", async () => {
    const { pc, board } = machines();
    const sub = term(); const s = pc.run("mosquitto_sub -h dev-pc -t 'board/#' -v", sub.io); await tick();
    expect(await board.run("mosquitto_pub -h dev-pc -t board/temp -m 46.2", term().io)).toBe(0);
    expect(await board.run("mosquitto_pub -h dev-pc -t board/led -m on", term().io)).toBe(0);
    await board.run("mosquitto_pub -h dev-pc -t other/x -m no", term().io);
    sub.stop(); await s;
    expect(sub.out).toBe("board/temp 46.2\nboard/led on\n");
    const e = term(); expect(await board.run("mosquitto_pub -t a -m b", e.io)).toBe(1);
    expect(e.err).toContain("Error: Connection refused");
  });

  it("a downed link makes the network unreachable", async () => {
    const { board } = machines();
    const a = term(); expect(await board.run("ip link set eth0 down", a.io)).toBe(2);
    await board.run("sudo ip link set eth0 down", term().io);
    const b = term(); expect(await board.run("ping -c 1 dev-pc", b.io)).toBe(2);
    expect(b.err).toBe("ping: connect: Network is unreachable\n");
    await board.run("sudo ip link set eth0 up", term().io);
    expect(await board.run("ping -c 1 dev-pc", term().io)).toBe(0);
  });

  it("C sockets: a TCP server built on the board answers a client built on the PC", async () => {
    const { pc, board } = machines();
    await board.run("cd net", term().io);
    const b = term(); expect(await board.run("gcc -Wall -o tcp_server tcp_server.c", b.io)).toBe(0);
    const p = term(); await pc.run("cd net", p.io); expect(await pc.run("gcc -o tcp_client tcp_client.c", p.io)).toBe(0);
    const early = term(); expect(await pc.run("./tcp_client", early.io)).toBe(1);
    expect(early.out + early.err).toBe("Connecting to 192.168.1.50:5000\nconnect: Connection refused\n");
    const srv = term(); const running = board.run("./tcp_server", srv.io); await tick();
    const c = term(); expect(await pc.run("./tcp_client", c.io)).toBe(0);
    expect(c.out).toBe("Connecting to 192.168.1.50:5000\nServer replied: OK from the board\n");
    const twice = term(); expect(await board.run("./tcp_server", twice.io)).toBe(1);
    expect(twice.err).toBe("bind: Address already in use\n");
    srv.stop(); expect(await running).toBe(130);
    expect(srv.out).toBe("Listening on port 5000\nClient connected: 192.168.1.10\nReceived 17 bytes: Hello from the PC\n");
  });

  it("C sockets: UDP readings arrive at the board; without htons the port is wrong", async () => {
    const { pc, board } = machines();
    await board.run("cd net && gcc -o udp_server udp_server.c", term().io);
    await pc.run("cd net && gcc -o udp_client udp_client.c", term().io);
    const srv = term(); const running = board.run("./udp_server", srv.io); await tick();
    const c = term(); expect(await pc.run("./udp_client", c.io)).toBe(0);
    expect(c.out).toBe("Sent 1: temp=24.5\nSent 2: temp=24.5\nSent 3: temp=24.5\n");
    srv.stop(); await running;
    expect(srv.out).toBe("Waiting for UDP messages on port 6000\nFrom 192.168.1.10: temp=24.5\nFrom 192.168.1.10: temp=24.5\nFrom 192.168.1.10: temp=24.5\n");
    await board.run("sed -i 's/htons(PORT)/PORT/' tcp_server.c && gcc -o tcp_server tcp_server.c", term().io);
    const s2 = term(); const r2 = board.run("./tcp_server", s2.io); await tick();
    const ss = term(); await board.run("ss -tln", ss.io);
    expect(ss.out).toContain("0.0.0.0:34835");
    s2.stop(); await r2;
  });
});
