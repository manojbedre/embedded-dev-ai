"use client";
import { useEffect, useMemo, useState } from "react";
import {
  KINDS, STEP_KINDS, TEMPLATES, addModule, autoWire, checkMachine, cloneMachine, describeStep, generateCode,
  kindInfo, newStep, pinLabel, removeModule, type Machine, type Module, type ModuleKind, type Step, type StepKind,
} from "@/pro/machine";
import type { Runner } from "@/sim/runtime";
import { Workbench } from "./Workbench";
import { WiringBench } from "./WiringBench";

const KEY_VERSION = 2;

/** The bench in run mode: parts follow the chip, buttons and knobs can be used. */
function LiveBench({ machine, runner, realBoard, flashed }: { machine: Machine; runner: Runner; realBoard: boolean; flashed: boolean }) {
  const [, setN] = useState(0);
  return (
    <div>
      <WiringBench machine={machine} live={{ runner, realBoard, redraw: () => setN((n) => n + 1) }} />
      <p className="muted tiny">
        Press the push buttons, drag knobs up or down (or scroll) and drag the sensor to change the temperature.
        {flashed ? " With a flashed program, LEDs and buttons show the real board; servo, motor and buzzer pictures follow the simulator, so use Real board link mode to see them move." : ""}
      </p>
    </div>
  );
}

const KEY = "eda.pro.machine.v2";
type View = "build" | "run";

export function ProBuilder() {
  const [machine, setMachineState] = useState<Machine>(() => cloneMachine(TEMPLATES[1].machine));
  const [view, setView] = useState<View>("build");
  const [msg, setMsg] = useState("");
  const [addKind, setAddKind] = useState<StepKind>("wait");
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    try { const s = localStorage.getItem(KEY); if (s) { const m = JSON.parse(s); if (m.v === KEY_VERSION) setMachineState(m.machine); } } catch { /* ignore */ }
  }, []);
  const setMachine = (m: Machine) => {
    setMachineState(m);
    try { localStorage.setItem(KEY, JSON.stringify({ v: KEY_VERSION, machine: m })); } catch { /* ignore */ }
  };
  const code = useMemo(() => generateCode(machine), [machine]);
  const problems = checkMachine(machine);

  const add = (k: ModuleKind, at?: { x: number; y: number }) => {
    const r = addModule(machine, k, at);
    if (typeof r === "string") setMsg(r); else { setMsg(`Added ${kindInfo(k).label.toLowerCase()}. Wire it: click one of its red-ringed legs, then a green board pin. Or press Auto-wire.`); setMachine(r); }
  };
  const setMod = (id: string, patch: Partial<Module>) =>
    setMachine({ ...machine, modules: machine.modules.map((m) => (m.id === id ? { ...m, ...patch } : m)) });
  const setStep = (i: number, s: Step) => setMachine({ ...machine, steps: machine.steps.map((x, j) => (j === i ? s : x)) });
  const moveStep = (i: number, d: number) => {
    const st = [...machine.steps]; const j = i + d;
    if (j < 0 || j >= st.length) return;
    [st[i], st[j]] = [st[j], st[i]]; setMachine({ ...machine, steps: st });
  };
  const has = (k: ModuleKind) => machine.modules.some((m) => m.kind === k);
  const canAdd = (k: StepKind) => (STEP_KINDS.find((s) => s.k === k)!.needs ?? []).every(has);
  const addStep = () => {
    const s = newStep(machine, addKind);
    if (!s) { setMsg(`Add the module this step needs first.`); return; }
    setMsg(""); setMachine({ ...machine, steps: [...machine.steps, s] });
  };

  return (
    <div className="pro">
      <div className="pro-head">
        <div>
          <h1>Machine builder <span className="badge">Pro</span></h1>
          <p className="lead small">
            No code: pick the parts, put the steps in order, press Run. The builder writes the register code for you, runs it on the
            simulated board, and flashes it to your NUCLEO-F767ZI.
          </p>
        </div>
        <div className="pro-views">
          <button className={view === "build" ? "tab active" : "tab"} onClick={() => setView("build")}>1. Build the machine</button>
          <button className={view === "run" ? "tab active" : "tab"} onClick={() => setView("run")} disabled={problems.length > 0}
            title={problems.length ? "Fix the problems listed first" : undefined}>2. Run it</button>
        </div>
      </div>

      {view === "build" && (
        <>
          <section className="pro-templates">
            <span className="small muted">Start from:</span>
            {TEMPLATES.map((t) => (
              <button key={t.id} className="chip" title={t.text}
                onClick={() => { if (machine.modules.length === 0 || confirm(`Replace your machine with "${t.title}"?`)) { setMachine(cloneMachine(t.machine)); setMsg(""); } }}>
                {t.title}
              </button>
            ))}
          </section>

          <label className="pro-name small">
            Machine name <input value={machine.name} onChange={(e) => setMachine({ ...machine, name: e.target.value })} maxLength={40} />
          </label>

          <section>
            <h2>1. Parts and wiring</h2>
            <div className="pro-library">
              {KINDS.map((k) => (
                <button key={k.kind} className="lib-item" onClick={() => add(k.kind)} title={`${k.how} Click, or drag it onto the bench.`}
                  draggable onDragStart={(e) => e.dataTransfer.setData("text/x-eda-part", k.kind)}>
                  <span className="lib-icon">{k.icon}</span>
                  <span><b>{k.label}</b><br /><span className="muted tiny">{k.what}</span></span>
                </button>
              ))}
            </div>
            <p className="small muted">
              Drag parts onto the bench. To wire one, click a leg (a red ring means it isn't connected yet), then click the board pin it goes to:
              pins that fit turn green. Click a wire to remove it. Or press <b>Auto-wire</b> and study what it did.
            </p>
            <div className="bench-tools">
              <button onClick={() => { setMachine(autoWire(machine)); setMsg("Every loose leg was wired to a pin that fits."); }}>Auto-wire</button>
              <button onClick={() => { setMachine({ ...machine, wires: [], modules: machine.modules.map((m) => ({ ...m, pin: "" })) }); setMsg("All wires removed."); }} disabled={!machine.wires.length}>Remove all wires</button>
            </div>
            {msg && <div className="note info small">{msg}</div>}
            <WiringBench machine={machine} onChange={setMachine} onMessage={setMsg} onDropPart={(k, at) => add(k, at)} />
            {machine.modules.length > 0 && (
              <ul className="pro-mods">
                {machine.modules.map((m) => (
                  <li key={m.id}>
                    <span className="lib-icon">{kindInfo(m.kind).icon}</span>
                    <input value={m.name} onChange={(e) => setMod(m.id, { name: e.target.value })} aria-label="Part name" maxLength={24} />
                    <span className="mono small">{pinLabel(m)}</span>
                    <button className="chip" onClick={() => setMachine(removeModule(machine, m.id))} aria-label={`Remove ${m.name}`}>✕</button>
                    <span className="muted tiny how">{kindInfo(m.kind).how}</span>
                  </li>
                ))}
              </ul>
            )}
          </section>

          <div className="pro-seq">
            <section>
              <h2>2. Sequence</h2>
              <ol className="pro-steps">
                {machine.steps.map((s, i) => (
                  <li key={i}>
                    <StepEditor machine={machine} step={s} onChange={(x) => setStep(i, x)} />
                    <span className="step-tools">
                      <button className="chip" onClick={() => moveStep(i, -1)} disabled={i === 0} aria-label="Move up">↑</button>
                      <button className="chip" onClick={() => moveStep(i, 1)} disabled={i === machine.steps.length - 1} aria-label="Move down">↓</button>
                      <button className="chip" onClick={() => setMachine({ ...machine, steps: machine.steps.filter((_, j) => j !== i) })} aria-label="Delete step">✕</button>
                    </span>
                  </li>
                ))}
              </ol>
              {machine.steps.length === 0 && <p className="muted small">No steps yet. Add parts, then add steps that use them.</p>}
              <div className="pro-add">
                <select value={addKind} onChange={(e) => setAddKind(e.target.value as StepKind)} aria-label="Step to add">
                  {STEP_KINDS.map((s) => <option key={s.k} value={s.k} disabled={!canAdd(s.k)}>{s.label}{canAdd(s.k) ? "" : ` (needs a ${kindInfo(s.needs![0]).label.toLowerCase()})`}</option>)}
                </select>
                <button onClick={addStep}>+ Add step</button>
              </div>
              <label className="small block"><input type="checkbox" checked={machine.repeat} onChange={(e) => setMachine({ ...machine, repeat: e.target.checked })} /> Repeat the sequence forever</label>
              {problems.length > 0 && <div className="note error small">{problems.map((p) => <div key={p}>{p}</div>)}</div>}
              <button className="primary" disabled={problems.length > 0} onClick={() => setView("run")}>Next: run it →</button>
            </section>
          </div>
        </>
      )}

      {view === "run" && (
        <Workbench
          code={code}
          setCode={() => {}}
          readOnly
          flashName={(machine.name || "machine").toLowerCase().replace(/[^a-z0-9]+/g, "-")}
          helper={{ goal: `Run the machine "${machine.name}": ${machine.steps.map((s) => describeStep(machine, s)).join("; ")}.` }}
          toolbarExtra={<button onClick={() => setView("build")}>← Edit machine</button>}
          aboveBoard={(r, mode) => <LiveBench machine={machine} runner={r} realBoard={mode.realBoard} flashed={mode.flashed} />}
          side={<p className="small muted">This code was written by the builder from your parts and steps. Change the machine, not the code: go back with ← Edit machine.</p>}
        />
      )}
    </div>
  );
}

function StepEditor({ machine, step, onChange }: { machine: Machine; step: Step; onChange: (s: Step) => void }) {
  const mods = (...kinds: ModuleKind[]) => machine.modules.filter((m) => kinds.includes(m.kind));
  const pick = (kinds: ModuleKind[], value: string, set: (id: string) => void) => (
    <select value={value} onChange={(e) => set(e.target.value)}>
      {mods(...kinds).map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
    </select>
  );
  const num = (value: number, set: (v: number) => void, min: number, max: number, unit: string) => (
    <span className="num"><input type="number" value={value} min={min} max={max} onChange={(e) => set(Math.max(min, Math.min(max, Number(e.target.value) || 0)))} /> {unit}</span>
  );
  const cmp = (value: ">" | "<", set: (v: ">" | "<") => void) => (
    <select value={value} onChange={(e) => set(e.target.value as ">" | "<")}><option value=">">above</option><option value="<">below</option></select>
  );
  const s = step;
  let body: React.ReactNode;
  switch (s.k) {
    case "led":
      body = <>
        <select value={s.action} onChange={(e) => onChange({ ...s, action: e.target.value as "on" | "off" | "toggle" })}>
          <option value="on">Switch on</option><option value="off">Switch off</option><option value="toggle">Toggle</option>
        </select>
        {pick(["led"], s.mod, (mod) => onChange({ ...s, mod }))}
      </>;
      break;
    case "wait": body = <>Wait {num(s.ms, (ms) => onChange({ ...s, ms }), 0, 60000, "ms")}</>; break;
    case "waitButton":
      body = <>Wait until {pick(["button"], s.mod, (mod) => onChange({ ...s, mod }))} is
        <select value={s.state} onChange={(e) => onChange({ ...s, state: e.target.value as "pressed" | "released" })}><option value="pressed">pressed</option><option value="released">released</option></select></>;
      break;
    case "servo": body = <>Move {pick(["servo"], s.mod, (mod) => onChange({ ...s, mod }))} to {num(s.angle, (angle) => onChange({ ...s, angle }), 0, 180, "°")}</>; break;
    case "motor": body = <>Run {pick(["motor"], s.mod, (mod) => onChange({ ...s, mod }))} at {num(s.speed, (speed) => onChange({ ...s, speed }), 0, 100, "%")}</>; break;
    case "buzzer": body = <>Play {pick(["buzzer"], s.mod, (mod) => onChange({ ...s, mod }))} at {num(s.hz, (hz) => onChange({ ...s, hz }), 0, 10000, "Hz (0 = silent)")}</>; break;
    case "follow":
      body = <>{pick(["servo", "motor", "led"], s.mod, (mod) => onChange({ ...s, mod }))} follows {pick(["knob"], s.knob, (knob) => onChange({ ...s, knob }))}
        for {num(s.ms, (ms) => onChange({ ...s, ms }), 0, 600000, "ms (0 = read once)")}</>;
      break;
    case "waitKnob":
      body = <>Wait until {pick(["knob"], s.mod, (mod) => onChange({ ...s, mod }))} is {cmp(s.cmp, (c) => onChange({ ...s, cmp: c }))} {num(s.value, (value) => onChange({ ...s, value }), 0, 100, "%")}</>;
      break;
    case "waitTemp":
      body = <>Wait until {pick(["temp"], s.mod, (mod) => onChange({ ...s, mod }))} reads {cmp(s.cmp, (c) => onChange({ ...s, cmp: c }))} {num(s.value, (value) => onChange({ ...s, value }), -10, 50, "°C")}</>;
      break;
  }
  return <span className="step-body" title={describeStep(machine, s)}>{body}</span>;
}
