"use client";
import { useMemo, useState } from "react";
import { simulate, type Algo, type SimTask } from "@/linux/scheduler";

const COLORS = ["#38bdf8", "#f59e0b", "#a78bfa", "#4ade80", "#f472b6", "#fb7185"];

const ALGOS: { id: Algo; name: string; idea: string }[] = [
  { id: "fcfs", name: "First come, first served", idea: "Runs each task to the end in arrival order. Simple, but one long task makes everyone wait (the convoy effect)." },
  { id: "rr", name: "Round robin", idea: "Every task gets a fixed time slice (the quantum), then goes to the back of the queue. Fair and responsive, but more context switches." },
  { id: "priority", name: "Priority (preemptive)", idea: "The most important ready task always runs and interrupts less important ones. Fast for important work, but low-priority tasks can starve." },
  { id: "cfs", name: "Linux fair scheduler (CFS/EEVDF idea)", idea: "Each task's run time is counted as virtual runtime, scaled by its nice weight. The task that has had the least runs next, so CPU is shared by weight." },
];

const PRESETS: Record<string, { label: string; tasks: SimTask[] }> = {
  classic: { label: "Three tasks", tasks: [{ name: "A", arrival: 0, burst: 5, nice: 0 }, { name: "B", arrival: 1, burst: 3, nice: 0 }, { name: "C", arrival: 2, burst: 1, nice: 0 }] },
  convoy: { label: "One long task", tasks: [{ name: "backup", arrival: 0, burst: 12, nice: 0 }, { name: "ssh", arrival: 1, burst: 1, nice: 0 }, { name: "ui", arrival: 2, burst: 2, nice: 0 }] },
  nice: { label: "nice 0 vs nice 10", tasks: [{ name: "app", arrival: 0, burst: 12, nice: 0 }, { name: "backup", arrival: 0, burst: 12, nice: 10 }] },
  rt: { label: "Real-time motor task", tasks: [{ name: "camera", arrival: 0, burst: 8, nice: 0 }, { name: "logger", arrival: 0, burst: 6, nice: 0 }, { name: "motor", arrival: 3, burst: 2, nice: 0, rt: true, rtPrio: 80 }] },
};

/** Pick an algorithm, edit the tasks, and watch the timeline. */
export function SchedulerSim({ onEvent }: { onEvent?: (e: string) => void }) {
  const [algo, setAlgo] = useState<Algo>("rr");
  const [quantum, setQuantum] = useState(2);
  const [tasks, setTasks] = useState<SimTask[]>(PRESETS.classic.tasks);
  const res = useMemo(() => simulate(tasks, algo, quantum), [tasks, algo, quantum]);
  const end = Math.max(1, ...res.slices.map((s) => s.end));
  const color = (n: string) => COLORS[tasks.findIndex((t) => t.name === n) % COLORS.length];
  const W = 640, unit = Math.min(36, (W - 70) / end);

  const set = (i: number, patch: Partial<SimTask>) => { setTasks(tasks.map((t, k) => (k === i ? { ...t, ...patch } : t))); onEvent?.("sched-edit"); };
  const pickAlgo = (a: Algo) => { setAlgo(a); onEvent?.(`sched-algo-${a}`); };

  return (
    <div className="sched">
      <div className="sched-algos">
        {ALGOS.map((a) => (
          <button key={a.id} className={algo === a.id ? "tab active" : "tab"} onClick={() => pickAlgo(a.id)}>{a.name}</button>
        ))}
      </div>
      <p className="small">{ALGOS.find((a) => a.id === algo)!.idea}</p>
      <div className="sched-presets small">
        Try:{" "}
        {Object.entries(PRESETS).map(([k, p]) => (
          <button key={k} className="link" onClick={() => { setTasks(p.tasks); onEvent?.(`sched-preset-${k}`); }}>{p.label}</button>
        ))}
        {algo === "rr" && (
          <label> · quantum <input type="number" min={1} max={8} value={quantum} onChange={(e) => { setQuantum(Math.max(1, Math.min(8, Number(e.target.value) || 1))); onEvent?.("sched-quantum"); }} /> ticks</label>
        )}
      </div>

      <table className="sched-tasks">
        <thead><tr><th>Task</th><th>Arrives</th><th>Needs CPU</th><th>{algo === "cfs" ? "nice" : algo === "priority" ? "Priority (low = important)" : "nice"}</th><th>Real-time (FIFO)</th><th /></tr></thead>
        <tbody>
          {tasks.map((t, i) => (
            <tr key={i}>
              <td><span className="sched-dot" style={{ background: color(t.name) }} /> <input value={t.name} onChange={(e) => set(i, { name: e.target.value.slice(0, 10) || `T${i}` })} /></td>
              <td><input type="number" min={0} max={30} value={t.arrival} onChange={(e) => set(i, { arrival: Math.max(0, Math.min(30, Number(e.target.value) || 0)) })} /></td>
              <td><input type="number" min={1} max={20} value={t.burst} onChange={(e) => set(i, { burst: Math.max(1, Math.min(20, Number(e.target.value) || 1)) })} /></td>
              <td><input type="number" min={-20} max={19} value={t.nice} onChange={(e) => { set(i, { nice: Math.max(-20, Math.min(19, Number(e.target.value) || 0)) }); onEvent?.("sched-nice"); }} /></td>
              <td><input type="checkbox" checked={!!t.rt} onChange={(e) => { set(i, { rt: e.target.checked, rtPrio: 80 }); onEvent?.("sched-rt"); }} /></td>
              <td>{tasks.length > 1 && <button className="link" onClick={() => setTasks(tasks.filter((_, k) => k !== i))}>remove</button>}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {tasks.length < 6 && <button className="link" onClick={() => setTasks([...tasks, { name: String.fromCharCode(65 + tasks.length), arrival: 0, burst: 2, nice: 0 }])}>+ add a task</button>}

      <svg className="sched-gantt" viewBox={`0 0 ${W} ${tasks.length * 30 + 40}`} role="img" aria-label="Timeline of which task runs when">
        {tasks.map((t, i) => (
          <g key={i}>
            <text x={4} y={i * 30 + 21} className="sg-label">{t.name}</text>
            <rect x={70} y={i * 30 + 6} width={end * unit} height={22} className="sg-lane" />
            {t.arrival < end && <line x1={70 + t.arrival * unit} x2={70 + t.arrival * unit} y1={i * 30 + 3} y2={i * 30 + 31} className="sg-arrive" />}
            {res.slices.filter((s) => s.task === t.name).map((s, k) => (
              <rect key={k} x={70 + s.start * unit + 0.5} y={i * 30 + 7} width={(s.end - s.start) * unit - 1} height={20} rx={3} fill={color(t.name)} />
            ))}
          </g>
        ))}
        {Array.from({ length: end + 1 }, (_, k) => k).filter((k) => end <= 30 || k % 5 === 0).map((k) => (
          <text key={k} x={70 + k * unit} y={tasks.length * 30 + 22} className="sg-tick">{k}</text>
        ))}
        <text x={70} y={tasks.length * 30 + 36} className="sg-tick">time (ticks) → · the thin line marks when each task arrives</text>
      </svg>

      <div className="sched-stats">
        <table>
          <thead><tr><th>Task</th><th>Finished</th><th>Turnaround</th><th>Waiting</th><th>Response</th></tr></thead>
          <tbody>
            {tasks.map((t) => { const s = res.stats[t.name]; return s && <tr key={t.name}><td>{t.name}</td><td>{s.finish}</td><td>{s.turnaround}</td><td>{s.waiting}</td><td>{s.response}</td></tr>; })}
          </tbody>
        </table>
        <div>
          <div><b>Average waiting:</b> {res.avgWaiting.toFixed(2)}</div>
          <div><b>Average turnaround:</b> {res.avgTurnaround.toFixed(2)}</div>
          <div><b>Context switches:</b> {res.contextSwitches}</div>
          <p className="small muted">Turnaround = finished − arrived. Waiting = turnaround − CPU needed. Response = first run − arrived.</p>
        </div>
      </div>
    </div>
  );
}
