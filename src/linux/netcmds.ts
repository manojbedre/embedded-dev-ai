// Network commands for the networking lessons: ip, ping, ss, nc, tcpdump, curl,
// python3 -m http.server, and the mosquitto MQTT clients. They work on the shared Net, so a
// server started in the board's terminal answers a client in the PC's terminal.

import { HOSTS, httpResponse, SERVICES, type Listener, type Proto } from "./net";
import type { IO, Shell } from "./shell";

type Cmd = (args: string[], stdin: string, io: IO, sh: Shell) => Promise<number> | number;

const wait = async (ms: number, io: IO) => {
  const end = Date.now() + ms;
  while (Date.now() < end) { if (io.cancelled()) return false; await new Promise((r) => setTimeout(r, Math.min(50, end - Date.now()))); }
  return !io.cancelled();
};
/** Waits until Ctrl+C (or `until` says stop), up to 10 minutes. */
const waitUntil = async (io: IO, until: () => boolean) => {
  const end = Date.now() + 10 * 60 * 1000;
  while (Date.now() < end) { if (io.cancelled() || until()) return; await new Promise((r) => setTimeout(r, 40)); }
};

const myIp = (sh: Shell) => sh.sys.net.ipFor(sh.sys);
const host = (sh: Shell) => HOSTS.find((h) => h.ip === myIp(sh))!;

/** Flags like -tulpn: every letter becomes a flag; values follow for the letters in `withValue`. */
function opts(args: string[], withValue = "") {
  const flags = new Set<string>();
  const vals: Record<string, string> = {};
  const rest: string[] = [];
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (/^-[A-Za-z0-9][A-Za-z0-9.]*$/.test(a)) {
      for (let k = 1; k < a.length; k++) {
        const c = a[k];
        if (withValue.includes(c)) { vals[c] = k < a.length - 1 ? a.slice(k + 1) : args[++i] ?? ""; break; }
        flags.add(c);
      }
    } else rest.push(a);
  }
  return { flags, vals, rest };
}

function spawn(sh: Shell, cmd: string) {
  const pid = sh.sys.nextPid++;
  sh.sys.procs.push({ pid, user: sh.sys.user, cmd, cpu: 0, mem: 0.3, state: "S" });
  return { pid, done: () => { sh.sys.procs = sh.sys.procs.filter((p) => p.pid !== pid); } };
}

const stamp = () => {
  const d = new Date();
  const p = (n: number, w = 2) => String(n).padStart(w, "0");
  return `${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}.${p(d.getMilliseconds() * 1000 + Math.floor(Math.random() * 1000), 6)}`;
};

function table(rows: string[][]) {
  const w = rows[0].map((_, c) => Math.max(...rows.map((r) => (r[c] ?? "").length)));
  return rows.map((r) => r.map((x, c) => (c === r.length - 1 ? x : x.padEnd(w[c]))).join("  ").trimEnd()).join("\n") + "\n";
}

// ---------------------------------------------------------------- ip

const ipCmd: Cmd = (args, _i, io, sh) => {
  const { flags, rest } = opts(args);
  const brief = args.includes("-br") || args.includes("-brief") || (flags.has("b") && flags.has("r"));
  const four = flags.has("4");
  const obj = rest[0] ?? "";
  const h = host(sh);
  const up = !sh.sys.net.down.has(h.ip);
  const dev = (rest.includes("dev") ? rest[rest.indexOf("dev") + 1] : null) ?? (["show", "s"].includes(rest[1] ?? "") ? rest[2] : null);
  if (!obj) { io.err("Usage: ip [ OPTIONS ] OBJECT { COMMAND | help }\nwhere  OBJECT := { address | link | route | neigh }\n(Try: ip addr   ip route   ip link)\n"); return 255; }
  if ("address".startsWith(obj) || obj === "a") {
    const lo = { name: "lo", state: "UNKNOWN", addr: "127.0.0.1/8" };
    const eth = { name: "eth0", state: up ? "UP" : "DOWN", addr: `${h.ip}/24` };
    let list = [lo, eth];
    if (dev) { list = list.filter((x) => x.name === dev); if (!list.length) { io.err(`Device "${dev}" does not exist.\n`); return 1; } }
    if (brief) { io.out(list.map((x) => `${x.name.padEnd(16)} ${x.state.padEnd(14)} ${x.state === "DOWN" ? "" : x.addr + " "}`.trimEnd() + "\n").join("")); return 0; }
    let out = "";
    for (const x of list) {
      if (x.name === "lo") {
        out += "1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN group default qlen 1000\n";
        if (!four) out += "    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00\n";
        out += "    inet 127.0.0.1/8 scope host lo\n       valid_lft forever preferred_lft forever\n";
      } else {
        out += `2: eth0: <BROADCAST,MULTICAST${up ? ",UP,LOWER_UP" : ""}> mtu 1500 qdisc mq state ${up ? "UP" : "DOWN"} group default qlen 1000\n`;
        if (!four) out += `    link/ether ${h.mac} brd ff:ff:ff:ff:ff:ff\n`;
        if (up) out += `    inet ${h.ip}/24 brd 192.168.1.255 scope global dynamic eth0\n       valid_lft 86234sec preferred_lft 86234sec\n`;
      }
    }
    io.out(out);
    return 0;
  }
  if ("route".startsWith(obj) || obj === "r") {
    if (!up) { io.out(""); return 0; }
    io.out(`default via 192.168.1.1 dev eth0 proto dhcp src ${h.ip} metric 100\n192.168.1.0/24 dev eth0 proto kernel scope link src ${h.ip} metric 100\n`);
    return 0;
  }
  if ("link".startsWith(obj) || obj === "l") {
    if (rest[1] === "set") {
      const d = rest[2], st = rest[3];
      if (d !== "eth0" && d !== "lo") { io.err(`Cannot find device "${d}"\n`); return 1; }
      if (!sh.sys.isRoot()) { io.err("RTNETLINK answers: Operation not permitted\n(Changing network settings needs root: put sudo in front.)\n"); return 2; }
      if (st === "down") sh.sys.net.down.add(h.ip); else if (st === "up") sh.sys.net.down.delete(h.ip);
      else { io.err(`Error: either "dev" is duplicate, or "${st ?? ""}" is a garbage.\n`); return 1; }
      return 0;
    }
    if (brief) { io.out(`${"lo".padEnd(16)} UNKNOWN        00:00:00:00:00:00 <LOOPBACK,UP,LOWER_UP>\n${"eth0".padEnd(16)} ${(up ? "UP" : "DOWN").padEnd(14)} ${h.mac} <BROADCAST,MULTICAST${up ? ",UP,LOWER_UP" : ""}>\n`); return 0; }
    io.out(`1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN mode DEFAULT group default qlen 1000\n    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00\n2: eth0: <BROADCAST,MULTICAST${up ? ",UP,LOWER_UP" : ""}> mtu 1500 qdisc mq state ${up ? "UP" : "DOWN"} mode DEFAULT group default qlen 1000\n    link/ether ${h.mac} brd ff:ff:ff:ff:ff:ff\n`);
    return 0;
  }
  if ("neighbour".startsWith(obj) || "neighbor".startsWith(obj) || obj === "n") {
    const others = HOSTS.filter((x) => !x.internet && x.ip !== h.ip);
    io.out(others.map((x) => `${x.ip} dev eth0 lladdr ${x.mac} REACHABLE\n`).join(""));
    return 0;
  }
  io.err(`Object "${obj}" is unknown, try "ip help".\n`);
  return 1;
};

// ---------------------------------------------------------------- ping

const ping: Cmd = async (args, _i, io, sh) => {
  const { vals, rest } = opts(args, "ciW");
  const target = rest[0];
  if (!target) { io.err("ping: usage error: Destination address required\n"); return 2; }
  const count = vals.c ? Math.max(1, Number(vals.c)) : 30;
  const interval = Math.max(200, (Number(vals.i) || 1) * 1000);
  const net = sh.sys.net;
  const ip = net.resolve(target);
  if (!ip) { io.err(`ping: ${target}: Name or service not known\n`); return 2; }
  const from = myIp(sh);
  if (net.route(from, ip) === "unreachable-net") { io.err("ping: connect: Network is unreachable\n"); return 2; }
  const shown = /^\d/.test(target) ? ip : `${target} (${ip})`;
  const ttl = HOSTS.find((h) => h.ip === ip)?.internet ? 56 : 64;
  io.out(`PING ${/^\d/.test(target) ? ip : target} (${ip}) 56(84) bytes of data.\n`);
  const times: number[] = [];
  let sent = 0, errors = 0;
  const t0 = Date.now();
  for (let seq = 1; seq <= count; seq++) {
    sent++;
    const r = net.ping(from, ip, seq);
    if (typeof r === "number") { times.push(r); io.out(`64 bytes from ${shown}: icmp_seq=${seq} ttl=${ttl} time=${r < 1 ? r.toFixed(3) : r.toFixed(1)} ms\n`); }
    else { errors++; io.out(`From ${from} icmp_seq=${seq} Destination Host Unreachable\n`); }
    if (seq < count && !(await wait(interval, io))) { io.out("^C\n"); break; }
  }
  const ms = (sent - 1) * Math.round(interval) + 3;
  void t0;
  const loss = Math.round(((sent - times.length) / sent) * 100);
  io.out(`\n--- ${target} ping statistics ---\n${sent} packets transmitted, ${times.length} received, ${errors ? `+${errors} errors, ` : ""}${loss}% packet loss, time ${ms}ms\n`);
  if (times.length) {
    const avg = times.reduce((a, b) => a + b, 0) / times.length;
    const mdev = Math.sqrt(times.reduce((a, b) => a + (b - avg) ** 2, 0) / times.length);
    io.out(`rtt min/avg/max/mdev = ${Math.min(...times).toFixed(3)}/${avg.toFixed(3)}/${Math.max(...times).toFixed(3)}/${mdev.toFixed(3)} ms\n`);
  }
  return times.length ? 0 : 1;
};

// ---------------------------------------------------------------- ss

const ss: Cmd = (args, _i, io, sh) => {
  const { flags } = opts(args);
  const net = sh.sys.net;
  const me = myIp(sh);
  let tcp = flags.has("t"), udp = flags.has("u");
  if (!tcp && !udp) { tcp = true; udp = true; }
  const numeric = flags.has("n");
  const listening = flags.has("l"), all = flags.has("a");
  const port = (p: number) => (numeric ? String(p) : SERVICES[p] ?? String(p));
  const proc = (l: { prog: string; pid: number; user?: string }) => {
    if (!flags.has("p")) return "";
    if ((l.user ?? "root") !== sh.sys.user && !sh.sys.isRoot()) return "";
    return `users:(("${l.prog}",pid=${l.pid},fd=3))`;
  };
  const both = tcp && udp;
  const rows: string[][] = [[...(both ? ["Netid"] : []), "State", "Recv-Q", "Send-Q", "Local Address:Port", "Peer Address:Port", ...(flags.has("p") ? ["Process"] : [])]];
  if (listening || all) {
    for (const l of net.listenersOn(me).sort((a, b) => a.port - b.port)) {
      if ((l.proto === "tcp" && !tcp) || (l.proto === "udp" && !udp)) continue;
      rows.push([...(both ? [l.proto] : []), l.proto === "tcp" ? "LISTEN" : "UNCONN", "0", l.proto === "tcp" ? "128" : "0", `${l.ip}:${port(l.port)}`, "0.0.0.0:*", ...(flags.has("p") ? [proc(l as Listener & { user?: string })] : [])]);
    }
  }
  if (!listening || all) {
    for (const c of net.conns) {
      const [lip, lport] = c.local.split(":"), [pip, pport] = c.peer.split(":");
      const mine = lip === me ? { l: [lip, lport], p: [pip, pport] } : pip === me ? { l: [pip, pport], p: [lip, lport] } : null;
      if (!mine || (c.proto === "tcp" && !tcp) || (c.proto === "udp" && !udp)) continue;
      rows.push([...(both ? [c.proto] : []), "ESTAB", "0", "0", `${mine.l[0]}:${port(Number(mine.l[1]))}`, `${mine.p[0]}:${port(Number(mine.p[1]))}`, ...(flags.has("p") ? [lip === me ? proc(c) : ""] : [])]);
    }
  }
  io.out(table(rows));
  return 0;
};

// ---------------------------------------------------------------- nc

const PRIVILEGED = (p: number) => p > 0 && p < 1024;

const nc: Cmd = async (args, stdin, io, sh) => {
  const { flags, vals, rest } = opts(args, "wpq");
  const proto: Proto = flags.has("u") ? "udp" : "tcp";
  const net = sh.sys.net;
  const me = myIp(sh);
  const verbose = flags.has("v");
  if (flags.has("l")) {
    const port = Number(vals.p ?? rest[rest.length - 1]);
    const bindIp = rest.length >= 2 ? net.resolve(rest[0]) ?? "0.0.0.0" : "0.0.0.0";
    if (!Number.isInteger(port) || port <= 0 || port > 65535) { io.err("nc: missing port number\nusage: nc -l [-u] [-k] port\n"); return 1; }
    if (PRIVILEGED(port) && !sh.sys.isRoot()) { io.err("nc: Permission denied\n(Ports below 1024 need root. Pick a port like 5000, or use sudo.)\n"); return 1; }
    const p = spawn(sh, `nc ${args.join(" ")}`);
    let conns = 0;
    let finished = false;
    const l: Listener & { user: string } = {
      proto, host: me, ip: bindIp, port, prog: "nc", pid: p.pid, user: sh.sys.user,
      handle: (m) => {
        if (finished) return "";
        conns++;
        if (verbose && proto === "tcp") io.err(`Connection received on ${net.nameOf(m.fromIp)} ${m.fromPort}\n`);
        if (verbose && proto === "udp" && conns === 1) io.err(`Connection received on ${net.nameOf(m.fromIp)} ${m.fromPort}\n`);
        io.out(m.data);
        if (proto === "tcp" && !flags.has("k")) finished = true;
        return proto === "tcp" ? stdin : "";
      },
    };
    const r = net.listen(l);
    if (r === "in-use") { p.done(); io.err("nc: Address already in use\n(Another program is already listening on this port. Find it with: ss -tulpn)\n"); return 1; }
    if (verbose) io.err(`Listening on ${bindIp} ${port}\n`);
    await waitUntil(io, () => finished);
    net.close(l); p.done();
    return io.cancelled() ? 130 : 0;
  }
  const target = rest[0], portSpec = rest[1];
  if (!target || !portSpec) { io.err("usage: nc [-u] [-v] [-z] host port\n       nc -l [-u] [-k] port\n"); return 1; }
  const ip = net.resolve(target);
  if (!ip) { io.err(`nc: getaddrinfo for host "${target}" port ${portSpec}: Name or service not known\n`); return 1; }
  const [lo, hi] = portSpec.split("-").map(Number);
  const ports: number[] = [];
  for (let q = lo; q <= (hi || lo); q++) ports.push(q);
  const svc = (q: number) => `${proto}/${SERVICES[q] ?? "*"}`;
  const label = /^\d/.test(target) ? ip : `${target} (${ip})`;
  let status = 1;
  for (const port of ports) {
    if (proto === "udp") {
      const r = await net.udp(me, ip, port, flags.has("z") ? "X" : stdin);
      if (r === "unreachable-net") { io.err(`nc: connect to ${label} port ${port} (udp) failed: Network is unreachable\n`); continue; }
      if (verbose || flags.has("z")) { if (verbose) io.err(`Connection to ${label} ${port} port [${svc(port)}] succeeded!\n`); }
      status = 0;
      continue;
    }
    const r = await net.tcp(me, ip, port, flags.has("z") ? "" : stdin, "nc");
    if (!r.ok) {
      const why = r.error === "refused" ? "Connection refused" : r.error === "unreachable-net" ? "Network is unreachable" : "No route to host";
      if (verbose || !flags.has("z")) io.err(`nc: connect to ${label} port ${port} (tcp) failed: ${why}\n`);
      continue;
    }
    status = 0;
    if (verbose) io.err(`Connection to ${label} ${port} port [${svc(port)}] succeeded!\n`);
    if (!flags.has("z")) io.out(r.reply);
  }
  return status;
};

// ---------------------------------------------------------------- tcpdump

const tcpdump: Cmd = async (args, _i, io, sh) => {
  const { flags, vals, rest } = opts(args, "ic");
  if (!sh.sys.isRoot()) { io.err(`tcpdump: ${vals.i ?? "eth0"}: You don't have permission to perform this capture on that device\n(socket: Operation not permitted)\n(Watching all traffic needs root: put sudo in front.)\n`); return 1; }
  const net = sh.sys.net;
  const me = myIp(sh);
  const words = rest.map((w) => w.toLowerCase());
  const want = (pkt: { src: string; dst: string; proto: string; sport?: number; dport?: number }) => {
    // Simple filters joined by "and": tcp, udp, icmp, port N, host X.
    let ok = true;
    for (let k = 0; k < words.length; k++) {
      const w = words[k];
      if (w === "and" || w === "&&") continue;
      if (w === "tcp" || w === "udp" || w === "icmp") ok &&= pkt.proto === w;
      else if (w === "port") { const p = Number(words[++k]); ok &&= pkt.sport === p || pkt.dport === p; }
      else if (w === "host") { const ip = net.resolve(rest[++k]); ok &&= pkt.src === ip || pkt.dst === ip; }
    }
    return ok;
  };
  const iface = vals.i ?? "eth0";
  const limit = vals.c ? Number(vals.c) : Infinity;
  io.err(`tcpdump: verbose output suppressed, use -v[v]... for full protocol decode\nlistening on ${iface}, link-type EN10MB (Ethernet), snapshot length 262144 bytes\n`);
  let n = 0;
  const tap = {
    ip: iface === "any" ? null : me,
    filter: want,
    fn: (line: string, pkt: { src: string; dst: string }) => {
      if (n >= limit) return;
      n++;
      let text = line;
      if (flags.has("n")) for (const h of HOSTS) text = text.split(h.name + ".").join(h.ip + ".").split(" " + h.name + ":").join(" " + h.ip + ":").replace(new RegExp(`IP ${h.name} `, "g"), `IP ${h.ip} `);
      if (flags.has("n")) text = text.replace(/\.(ssh|mqtt|http|https|irdmi|http-alt|domain)\b/g, (_m, s) => "." + Object.entries(SERVICES).find(([, v]) => v === s)![0]);
      void pkt;
      io.out(`${flags.has("t") ? "" : stamp() + " "}${text}\n`);
    },
  };
  net.taps.add(tap);
  await waitUntil(io, () => n >= limit);
  net.taps.delete(tap);
  io.err(`${io.cancelled() ? "^C" : ""}\n${n} packets captured\n${n} packets received by filter\n0 packets dropped by kernel\n`);
  return 0;
};

// ---------------------------------------------------------------- curl and a tiny web server

const curl: Cmd = async (args, _i, io, sh) => {
  const { flags, vals, rest } = opts(args, "oXd");
  const url = rest[0];
  if (!url) { io.err("curl: try 'curl --help' or 'curl --manual' for more information\n"); return 2; }
  const m = /^(?:(https?):\/\/)?([^/:]+)(?::(\d+))?(\/.*)?$/.exec(url);
  if (!m) { io.err(`curl: (3) URL rejected: Malformed input to a URL function\n`); return 3; }
  const [, scheme = "http", hostName, portStr, path = "/"] = m;
  const port = Number(portStr ?? (scheme === "https" ? 443 : 80));
  const net = sh.sys.net;
  const ip = net.resolve(hostName);
  // -s is silent: no progress and no error messages (unless -S asks for errors).
  if (flags.has("s") && !flags.has("S")) io = { ...io, err: () => {} };
  if (!ip) { io.err(`curl: (6) Could not resolve host: ${hostName}\n`); return 6; }
  const method = vals.X ?? (vals.d !== undefined ? "POST" : "GET");
  const body = vals.d ?? "";
  const req = `${method} ${path} HTTP/1.1\r\nHost: ${hostName}${portStr ? ":" + portStr : ""}\r\nUser-Agent: curl/8.5.0\r\nAccept: */*\r\n${body ? `Content-Length: ${body.length}\r\n` : ""}\r\n${body}`;
  const r = await net.tcp(myIp(sh), ip, port, req, "curl");
  if (!r.ok) { io.err(r.error === "refused" ? `curl: (7) Failed to connect to ${hostName} port ${port} after 1 ms: Couldn't connect to server\n` : `curl: (7) Failed to connect to ${hostName} port ${port} after 3002 ms: ${r.error === "unreachable-net" ? "Network is unreachable" : "No route to host"}\n`); return 7; }
  const split = r.reply.indexOf("\r\n\r\n");
  const head = split >= 0 ? r.reply.slice(0, split) : "";
  const text = split >= 0 ? r.reply.slice(split + 4) : r.reply;
  if (flags.has("v")) io.err(`*   Trying ${ip}:${port}...\n* Connected to ${hostName} (${ip}) port ${port}\n${req.split("\r\n").filter((x, k, a) => k < a.length - 2 || x).map((x) => "> " + x).join("\n")}\n${head.split("\r\n").map((x) => "< " + x).join("\n")}\n<\n`);
  if (flags.has("i")) io.out(head.replace(/\r/g, "") + "\n\n");
  if (vals.o) { sh.sys.writeNew(sh.sys.resolve(vals.o), text, 0o644, sh.sys.user); if (!flags.has("s")) io.err(`  % Total    % Received % Xferd  Average Speed   Time\n100  ${String(text.length).padStart(5)}  100  ${String(text.length).padStart(5)}    0     0   ${text.length}k      0 --:--:--\n`); }
  else io.out(text);
  return flags.has("f") && /^HTTP\/\S+ [45]/.test(head) ? 22 : 0;
};

const httpServer = async (args: string[], io: IO, sh: Shell) => {
  const { vals, rest } = opts(args, "b");
  const port = Number(rest[0] ?? 8000);
  const bind = vals.b ?? (args.includes("--bind") ? args[args.indexOf("--bind") + 1] : "0.0.0.0");
  if (PRIVILEGED(port) && !sh.sys.isRoot()) { io.err("Traceback (most recent call last):\n  ...\nPermissionError: [Errno 13] Permission denied\n(Ports below 1024 need root. Use a port like 8000.)\n"); return 1; }
  const net = sh.sys.net;
  const root = sh.sys.cwd;
  const p = spawn(sh, `python3 -m http.server ${port}`);
  const l: Listener & { user: string } = {
    proto: "tcp", host: myIp(sh), ip: bind === "127.0.0.1" ? "127.0.0.1" : "0.0.0.0", port, prog: "python3", pid: p.pid, user: sh.sys.user,
    handle: (m) => {
      const first = m.data.split("\r\n")[0] ?? "";
      const [method, path = "/"] = first.split(" ");
      const d = new Date();
      const when = `${String(d.getDate()).padStart(2, "0")}/${d.toLocaleString("en", { month: "short" })}/${d.getFullYear()} ${d.toTimeString().slice(0, 8)}`;
      const file = sh.sys.find(sh.sys.resolve(root + decodeURIComponent(path.split("?")[0])));
      let code = 200, resp: string;
      if (method !== "GET" && method !== "HEAD") { code = 501; resp = httpResponse(501, "text/html", "<h1>Error response</h1>\n<p>Error code: 501</p>\n<p>Message: Unsupported method ('" + method + "').</p>\n"); }
      else if (!file) { code = 404; resp = httpResponse(404, "text/html;charset=utf-8", "<h1>Error response</h1>\n<p>Error code: 404</p>\n<p>Message: File not found.</p>\n"); }
      else if (file.kind === "dir") {
        const names = [...file.children.keys()].sort();
        resp = httpResponse(200, "text/html; charset=utf-8", `<!DOCTYPE HTML>\n<html>\n<title>Directory listing for ${path}</title>\n<body>\n<h1>Directory listing for ${path}</h1>\n<ul>\n${names.map((nm) => `<li><a href="${nm}">${nm}</a></li>`).join("\n")}\n</ul>\n</body>\n</html>\n`);
      } else resp = httpResponse(200, /\.html?$/.test(path) ? "text/html" : /\.json$/.test(path) ? "application/json" : "text/plain", file.content);
      io.err(`${m.fromIp} - - [${when}] "${first}" ${code} -\n`);
      return resp;
    },
  };
  const r = net.listen(l);
  if (r === "in-use") { p.done(); io.err("Traceback (most recent call last):\n  ...\nOSError: [Errno 98] Address already in use\n(Something already listens on this port. Find it with ss -tlpn, stop it, or pick another port.)\n"); return 1; }
  io.out(`Serving HTTP on ${l.ip} port ${port} (http://${l.ip}:${port}/) ...\n`);
  await waitUntil(io, () => false);
  net.close(l); p.done();
  io.out("\nKeyboard interrupt received, exiting.\n");
  return 0;
};

const python3: Cmd = async (args, _i, io, sh) => {
  if (args[0] === "-m" && args[1] === "http.server") return httpServer(args.slice(2), io, sh);
  if (args[0] === "--version" || args[0] === "-V") { io.out("Python 3.12.3\n"); return 0; }
  io.err("(In this simulator python3 only runs the built-in web server: python3 -m http.server 8000)\n");
  return 1;
};

// ---------------------------------------------------------------- MQTT clients

function mqttArgs(args: string[]) {
  const o = { h: "localhost", p: 1883, topics: [] as string[], m: undefined as string | undefined, r: false, v: false, C: Infinity, l: false, n: false };
  for (let i = 0; i < args.length; i++) {
    const a = args[i];
    if (a === "-h") o.h = args[++i] ?? "";
    else if (a === "-p") o.p = Number(args[++i]);
    else if (a === "-t") o.topics.push(args[++i] ?? "");
    else if (a === "-m") o.m = args[++i] ?? "";
    else if (a === "-q") i++;
    else if (a === "-r") o.r = true;
    else if (a === "-v") o.v = true;
    else if (a === "-l") o.l = true;
    else if (a === "-n") o.n = true;
    else if (a === "-C") o.C = Number(args[++i]);
  }
  return o;
}

async function mqttConnect(sh: Shell, io: IO, h: string, p: number, what: string) {
  const net = sh.sys.net;
  const ip = net.resolve(h);
  if (!ip) { io.err("Error: Name or service not known\n"); return null; }
  const r = await net.tcp(myIp(sh), ip, p, what, "mosquitto");
  if (!r.ok) { io.err(`Error: ${r.error === "refused" ? "Connection refused" : r.error === "unreachable-net" ? "Network is unreachable" : "No route to host"}\n${h === "localhost" && r.error === "refused" ? "(No broker runs on this machine. Add -h with the broker's name, for example -h dev-pc.)\n" : ""}`); return null; }
  if (!(ip === "192.168.1.10" && p === 1883)) { io.err("Error: The connection was lost.\n(That port answered, but it is not an MQTT broker.)\n"); return null; }
  return ip;
}

const mosquittoPub: Cmd = async (args, stdin, io, sh) => {
  const o = mqttArgs(args);
  if (!o.topics.length) { io.err("Error: No topic specified.\nUse 'mosquitto_pub --help' to see usage.\n"); return 1; }
  if (o.m === undefined && !o.l && !o.n) { io.err("Error: Both topic and message must be supplied.\nUse 'mosquitto_pub --help' to see usage.\n"); return 1; }
  if (!(await mqttConnect(sh, io, o.h, o.p, `CONNECT, PUBLISH ${o.topics[0]}`))) return 1;
  const msgs = o.l ? stdin.split("\n").filter(Boolean) : [o.n ? "" : o.m ?? ""];
  for (const m of msgs) sh.sys.net.publish(o.topics[0], m, o.r, sh.sys.hostname);
  return 0;
};

const mosquittoSub: Cmd = async (args, _i, io, sh) => {
  const o = mqttArgs(args);
  if (!o.topics.length) { io.err("Error: You must specify a topic to subscribe to.\nUse 'mosquitto_sub --help' to see usage.\n"); return 1; }
  if (!(await mqttConnect(sh, io, o.h, o.p, `CONNECT, SUBSCRIBE ${o.topics.join(" ")}`))) return 1;
  const net = sh.sys.net;
  let n = 0;
  const p = spawn(sh, `mosquitto_sub ${args.join(" ")}`);
  const conn = { proto: "tcp" as const, local: `${myIp(sh)}:${net.ephemeral()}`, peer: `${net.resolve(o.h)}:1883`, prog: "mosquitto_sub", pid: p.pid };
  net.conns.push(conn);
  const offs = o.topics.map((t) => net.subscribe(t, (topic, msg) => { if (n >= o.C) return; n++; io.out(o.v ? `${topic} ${msg}\n` : `${msg}\n`); }));
  await waitUntil(io, () => n >= o.C);
  offs.forEach((f) => f());
  net.conns = net.conns.filter((c) => c !== conn);
  p.done();
  return io.cancelled() ? 130 : 0;
};

// ---------------------------------------------------------------- small helpers

const hostCmd: Cmd = (args, _i, io, sh) => {
  const name = args[args.length - 1];
  if (!name) { io.err("Usage: host name\n"); return 1; }
  const ip = sh.sys.net.resolve(name);
  if (!ip) { io.out(`Host ${name} not found: 3(NXDOMAIN)\n`); return 1; }
  io.out(`${name} has address ${ip}\n`);
  return 0;
};

const ifconfig: Cmd = (_a, _i, io) => {
  io.err("bash: ifconfig: command not found\n(ifconfig is the old tool and is not installed on new systems. Use ip addr instead, or ip -br a for a short list.)\n");
  return 127;
};

export const NET_COMMANDS: Record<string, Cmd> = {
  ip: ipCmd, ping, ss, nc, netcat: nc, tcpdump, curl, python3, python: python3,
  mosquitto_pub: mosquittoPub, mosquitto_sub: mosquittoSub, host: hostCmd, ifconfig,
};

export const NET_HELP: Record<string, string> = {
  ip: "network addresses, links and routes (ip addr, ip route)", ping: "check another machine answers", ss: "list open ports and connections (ss -tulpn)",
  nc: "netcat: send or receive over TCP or UDP", tcpdump: "watch packets go past (needs sudo)", curl: "fetch a web address",
  mosquitto_pub: "publish an MQTT message", mosquitto_sub: "listen for MQTT messages", host: "look up a name's address",
};
