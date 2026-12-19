"use client";
import { useEffect, useMemo, useState } from "react";
import { exchange } from "@/linux/tcpudp";

const COLORS = { setup: "#60a5fa", data: "#fbbf24", ack: "#34d399", close: "#a78bfa" };

/** Sends a few messages from the PC to the board over TCP or UDP, on a link that loses packets. */
export function TcpUdpSim({ onEvent }: { onEvent?: (e: string) => void }) {
  const [proto, setProto] = useState<"tcp" | "udp">("tcp");
  const [loss, setLoss] = useState(25);
  const [reorder, setReorder] = useState(false);
  const [seed, setSeed] = useState(7);
  const [shown, setShown] = useState(0);
  const [playing, setPlaying] = useState(false);
  const ex = useMemo(() => exchange(proto, 5, loss, seed, reorder), [proto, loss, seed, reorder]);

  useEffect(() => { setShown(0); setPlaying(false); }, [proto, loss, seed, reorder]);
  useEffect(() => {
    if (!playing) return;
    if (shown >= ex.pkts.length) {
      setPlaying(false);
      const lostAny = ex.pkts.some((p) => p.lost);
      if (proto === "tcp" && lostAny) onEvent?.("tcpudp-tcp-recovered");
      if (proto === "udp" && lostAny) onEvent?.("tcpudp-udp-lost");
      onEvent?.(`tcpudp-${proto}`);
      return;
    }
    const t = setTimeout(() => setShown((n) => n + 1), 550);
    return () => clearTimeout(t);
  }, [playing, shown, ex, proto, onEvent]);

  const rowH = 30, top = 34, W = 720, L = 70, R = 420;
  const H = top + ex.pkts.length * rowH + 20;
  const visible = ex.pkts.slice(0, shown);
  const done = shown >= ex.pkts.length;
  const got = done ? ex.received : ex.received.filter((m) => visible.some((p) => p.msg === m && !p.lost && p.dir === "pc"));

  return (
    <div className="tu-sim">
      <div className="tu-controls">
        <div className="sched-algos">
          <button className={proto === "tcp" ? "primary" : ""} onClick={() => setProto("tcp")}>TCP</button>
          <button className={proto === "udp" ? "primary" : ""} onClick={() => setProto("udp")}>UDP</button>
        </div>
        <label>Packet loss: <b>{loss}%</b> <input type="range" min={0} max={60} step={5} value={loss} onChange={(e) => setLoss(Number(e.target.value))} /></label>
        {proto === "udp" && <label><input type="checkbox" checked={reorder} onChange={(e) => setReorder(e.target.checked)} /> packets may arrive out of order</label>}
        <button className="primary" onClick={() => { if (done) setShown(0); setPlaying(true); }}>{done ? "Send again" : playing ? "Sending…" : "▶ Send 5 messages"}</button>
        <button onClick={() => { setPlaying(false); setShown((n) => Math.min(ex.pkts.length, n + 1)); }}>Step</button>
        <button onClick={() => setSeed((s) => s + 1)} title="Different packets get lost">🎲 New luck</button>
      </div>
      <svg viewBox={`0 0 ${W} ${H}`} className="tu-svg" role="img" aria-label={`${proto.toUpperCase()} packets between the PC and the board`}>
        <text x={L} y={18} textAnchor="middle" className="tu-head">💻 PC</text>
        <text x={R} y={18} textAnchor="middle" className="tu-head">🔌 Board</text>
        <line x1={L} y1={top - 8} x2={L} y2={H - 6} className="tu-life" />
        <line x1={R} y1={top - 8} x2={R} y2={H - 6} className="tu-life" />
        {visible.map((p, i) => {
          const y = top + i * rowH + 8;
          const fromX = p.dir === "pc" ? L : R, toX = p.dir === "pc" ? R : L;
          const endX = p.lost ? (fromX + toX) / 2 : toX;
          const c = COLORS[p.kind];
          const midX = (fromX + endX) / 2;
          return (
            <g key={i}>
              <line x1={fromX} y1={y} x2={endX} y2={y + 14} stroke={c} strokeWidth={2} strokeDasharray={p.resent ? "5 3" : undefined} />
              {!p.lost && <polygon points={p.dir === "pc" ? `${endX},${y + 14} ${endX - 8},${y + 8} ${endX - 9},${y + 16}` : `${endX},${y + 14} ${endX + 8},${y + 8} ${endX + 9},${y + 16}`} fill={c} />}
              {p.lost && <text x={endX + 2} y={y + 19} className="tu-lost">✗</text>}
              <text x={midX} y={y + 2} textAnchor="middle" className="tu-label" fill={c}>{p.label}{p.resent ? " (again)" : ""}</text>
              {p.note && <text x={R + 14} y={y + 12} className="tu-note">{p.note}</text>}
            </g>
          );
        })}
      </svg>
      <div className="tu-result">
        <div><b>The board's program received:</b> {got.length ? got.map((m) => `#${m}`).join("  ") : "nothing yet"}</div>
        {done && (
          <div className="small">
            {proto === "tcp"
              ? <>All 5 arrived, in order, because every lost packet was sent again. It cost {ex.sent} packets and about {ex.time.toFixed(1)} round trips{ex.pkts.some((p) => p.lost) ? ", including waits for timeouts" : ""}.</>
              : <>{ex.received.length} of 5 arrived{ex.received.length < 5 ? `: ${5 - ex.received.length} lost and nobody knows` : ""}{ex.pkts.some((p) => p.late) ? ", and not in order" : ""}. Only {ex.sent} packets and one trip: no setup, no ACKs, no waiting.</>}
          </div>
        )}
      </div>
    </div>
  );
}
