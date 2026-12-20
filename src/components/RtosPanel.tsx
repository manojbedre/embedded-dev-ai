"use client";
import { useEffect, useState } from "react";
import type { Runner } from "@/sim/runtime";

const COLORS = ["#38bdf8", "#a78bfa", "#f472b6", "#34d399", "#fbbf24", "#fb923c", "#60a5fa", "#e879f9"];
const WINDOW = 200; // ms of history drawn

/** Live view of the FreeRTOS model: each task's state and a timeline of who had the CPU. */
export function RtosPanel({ runner }: { runner: () => Runner | null }) {
  const [, setN] = useState(0);
  useEffect(() => { const id = setInterval(() => setN((n) => n + 1), 150); return () => clearInterval(id); }, []);
  const r = runner();
  const k = r?.rt?.rtos;
  if (!r || !k || !k.tasks.length) {
    return <div className="rtos-panel"><h3>FreeRTOS</h3><p className="small muted">Press Run. Once vTaskStartScheduler() is called, the tasks and a timeline of who has the CPU appear here.</p></div>;
  }
  const now = r.mcu.now;
  const rows = [...k.tasks.map((t) => t.name), "ISR", "idle"];
  const color = (who: string) => who === "idle" ? "#475569" : who === "ISR" ? "#ef4444" : COLORS[k.tasks.findIndex((t) => t.name === who) % COLORS.length];
  const from = Math.max(0, now - WINDOW);
  const W = 300, rowH = 14, lab = 70;
  const x = (t: number) => lab + ((t - from) / WINDOW) * (W - lab);
  const total = Math.max(1, now);
  return (
    <div className="rtos-panel">
      <h3>FreeRTOS {r.rtosMode ? <span className="badge ok">scheduler running</span> : <span className="badge">not started</span>}</h3>
      <table className="rtos-tasks small">
        <thead><tr><th>Task</th><th>Prio</th><th>State</th><th>CPU</th></tr></thead>
        <tbody>
          {k.tasks.map((t, i) => (
            <tr key={i}>
              <td><span className="rtos-dot" style={{ background: color(t.name) }} /> {t.name}</td>
              <td>{t.prio}{t.prio !== t.base ? ` (was ${t.base})` : ""}</td>
              <td className={`rtos-st rtos-${t.state}`}>{t.state}{t.wait && t.state === "blocked" ? `: ${t.wait.why}` : ""}</td>
              <td>{Math.round((t.cpuMs / total) * 100)} %</td>
            </tr>
          ))}
        </tbody>
      </table>
      {k.queues.length > 0 && (
        <p className="small">Queues: {k.queues.map((q, i) => <span key={i} className="mono"> q{i + 1} {q.items.length}/{q.len}</span>)}</p>
      )}
      {k.sems.length > 0 && (
        <p className="small">{k.sems.map((s, i) => <span key={i} className="mono">{s.kind} {i + 1}: {s.kind === "mutex" ? (s.holder ? `held by ${s.holder.name}` : "free") : `count ${s.count}`}  </span>)}</p>
      )}
      <div className="small muted">Who had the CPU in the last {WINDOW} ms</div>
      <svg viewBox={`0 0 ${W} ${rows.length * rowH + 4}`} className="rtos-timeline">
        {rows.map((name, i) => (
          <g key={name}>
            <text x={2} y={i * rowH + 11} fontSize={9} fill="currentColor">{name}</text>
            <line x1={lab} x2={W} y1={i * rowH + rowH - 1} y2={i * rowH + rowH - 1} stroke="#1e293b" />
            {k.trace.filter((s) => s.who === name && s.to >= from).map((s, j) => (
              <rect key={j} x={x(Math.max(s.from, from))} y={i * rowH + 2} height={rowH - 5}
                width={Math.max(0.6, x(s.to) - x(Math.max(s.from, from)))} fill={color(name)} />
            ))}
          </g>
        ))}
      </svg>
    </div>
  );
}
