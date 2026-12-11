"use client";
import { useState } from "react";
import type { Runner } from "@/sim/runtime";
import { SIGNALS } from "@/sim/mcu";
import { PERIPHERALS, regKey } from "@/sim/registers";

const hex = (v: number) => "0x" + (v >>> 0).toString(16).toUpperCase().padStart(8, "0");

// ---------------- Register viewer ----------------

export function RegisterViewer({ runner }: { runner: Runner }) {
  const mcu = runner.mcu;
  const [periph, setPeriph] = useState("GPIOB");
  const [follow, setFollow] = useState(true);
  const snap = mcu.snapshot();
  const lastWrite = mcu.writes[mcu.writes.length - 1];
  const shown = follow && lastWrite ? lastWrite.key.split(".")[0] : periph;
  const def = PERIPHERALS.find((p) => p.name === shown)!;
  const recent = new Set(mcu.writes.filter((w) => mcu.now - w.time < 400).map((w) => w.key));
  const clockOn = mcu.clockOn(def);

  const rows = def.registers.flatMap((r) =>
    r.count
      ? Array.from({ length: r.count }, (_, i) => ({ def: r, key: regKey(def.name, r.name, i), label: `${r.name}[${i}]` }))
      : [{ def: r, key: regKey(def.name, r.name), label: r.name }],
  ).filter((row) => def.kind !== "NVIC" || row.label.endsWith("[0]") || row.label.endsWith("[1]"));

  return (
    <div className="regview">
      <div className="toolbar">
        <select value={shown} onChange={(e) => { setPeriph(e.target.value); setFollow(false); }}>
          {PERIPHERALS.map((p) => <option key={p.name}>{p.name}</option>)}
        </select>
        <label><input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} /> Follow writes</label>
        <span className={`badge ${clockOn ? "ok" : "off"}`}>{clockOn ? "clock on" : "clock off"}</span>
        <span className="muted mono">base {hex(def.base)}</span>
      </div>
      <div className="regs">
        {rows.map(({ def: r, key, label }) => {
          const v = snap[key] ?? 0;
          return (
            <div key={key} className={`reg ${recent.has(key) ? "flash" : ""}`}>
              <div className="reg-head">
                <span className="mono strong">{def.name}-&gt;{label}</span>
                <span className="mono">{hex(v)}</span>
                <span className="muted small">{r.desc}</span>
              </div>
              <div className="bits">
                {Array.from({ length: 32 }, (_, i) => 31 - i).map((bit) => {
                  const f = r.fields.find((fd) => bit >= fd.lo && bit <= fd.hi);
                  const on = (v >>> bit) & 1;
                  return (
                    <span
                      key={bit}
                      className={`bit ${on ? "on" : ""} ${f ? "" : "unused"} ${bit % 4 === 0 ? "nib" : ""}`}
                      title={`bit ${bit}${f ? ` · ${f.name}: ${f.desc}` : ""}`}
                    >
                      {on}
                    </span>
                  );
                })}
              </div>
            </div>
          );
        })}
      </div>
      <h4>Recent register writes</h4>
      <div className="writes mono small">
        {mcu.writes.slice(-12).reverse().map((w, i) => (
          <div key={i}>
            <span className="muted">{w.time.toFixed(3)} ms</span> {w.key.replace(".", "->")} {hex(w.before)} → <b>{hex(w.after)}</b>{" "}
            <span className="muted">{w.source}</span>
          </div>
        ))}
        {!mcu.writes.length && <div className="muted">No writes yet. Run your code.</div>}
      </div>
    </div>
  );
}

// ---------------- Logic analyser ----------------

const WINDOWS = [2, 20, 200, 1000, 5000];

export function LogicAnalyzer({ runner }: { runner: Runner }) {
  const [win, setWin] = useState(1000);
  const mcu = runner.mcu;
  const end = mcu.now;
  const start = Math.max(0, end - win);
  const W = 640;
  const rowH = 34;
  const x = (t: number) => 150 + ((t - start) / (end - start || 1)) * (W - 160);

  const paths = SIGNALS.map((s) => {
      const tr = mcu.traces[s.id] ?? [];
      let lvl = 0;
      let i = 0;
      while (i < tr.length && tr[i].t <= start) { lvl = tr[i].v; i++; }
      const pts: string[] = [];
      let cx = x(start);
      const y = (v: number) => (v ? 6 : 24);
      pts.push(`M${cx},${y(lvl)}`);
      for (; i < tr.length && tr[i].t <= end; i++) {
        cx = x(tr[i].t);
        pts.push(`H${cx}`, `V${y(tr[i].v)}`);
        lvl = tr[i].v;
      }
      pts.push(`H${x(end)}`);
      return { id: s.id, label: s.label, d: pts.join(" "), lvl };
  });

  return (
    <div className="analyzer">
      <div className="toolbar">
        <span>Window</span>
        {WINDOWS.map((w) => (
          <button key={w} className={w === win ? "chip active" : "chip"} onClick={() => setWin(w)}>
            {w >= 1000 ? `${w / 1000} s` : `${w} ms`}
          </button>
        ))}
        <span className="muted small">Pause the run to inspect UART bits with the 2 ms window.</span>
      </div>
      <svg viewBox={`0 0 ${W} ${SIGNALS.length * rowH + 20}`} className="la">
        {paths.map((p, i) => (
          <g key={p.id} transform={`translate(0 ${i * rowH + 4})`}>
            <text x={4} y={19} className="la-label">{p.label}</text>
            <line x1={150} x2={W - 10} y1={30} y2={30} className="la-grid" />
            <path d={p.d} className={`la-trace ${p.lvl ? "hi" : ""}`} />
          </g>
        ))}
        <text x={150} y={SIGNALS.length * rowH + 16} className="la-label">{start.toFixed(1)} ms</text>
        <text x={W - 10} y={SIGNALS.length * rowH + 16} textAnchor="end" className="la-label">{end.toFixed(1)} ms</text>
      </svg>
    </div>
  );
}

// ---------------- Serial terminal ----------------

export function Terminal({ runner }: { runner: Runner }) {
  const [line, setLine] = useState("");
  const send = () => {
    for (const ch of line + "\r") runner.mcu.receive(ch.charCodeAt(0));
    setLine("");
  };
  return (
    <div className="terminal">
      <div className="muted small">ST-Link virtual COM port · 115200 baud · 8N1</div>
      <pre className="term-out">{runner.mcu.uartOut || " "}</pre>
      <div className="term-in">
        <input
          value={line}
          placeholder="Type and press Enter to send to PD9 (RX)"
          onChange={(e) => setLine(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") send(); }}
        />
        <button onClick={send}>Send</button>
      </div>
    </div>
  );
}

// ---------------- Messages ----------------

export function Messages({ runner }: { runner: Runner }) {
  const notes = runner.mcu.notes;
  return (
    <div className="messages">
      {runner.error && <div className="note error"><b>Stopped.</b> {runner.error}</div>}
      {notes.map((n) => (
        <div key={n.id} className={`note ${n.level}`}>
          <span className="muted mono small">{n.time.toFixed(2)} ms</span> {n.text}
        </div>
      ))}
      {!runner.error && !notes.length && <div className="muted">No warnings. Hints about common mistakes appear here.</div>}
    </div>
  );
}
