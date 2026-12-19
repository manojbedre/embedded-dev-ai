"use client";
import { useEffect, useMemo, useState } from "react";
import {
  KINDS, PIN_CHOICES, TEMPLATES, addModule, allNodes, autoWire, checkMachine, cloneMachine, describeCond, describeStep, generateCodeMap,
  kindInfo, pinLabel, removeModule, toggleBoardPart, type Machine, type Module, type ModuleKind,
} from "@/pro/machine";
import type { Runner } from "@/sim/runtime";
import { Workbench } from "./Workbench";
import { WiringBench } from "./WiringBench";
import { FlowChart } from "./FlowChart";

const KEY_VERSION = 3;

/** The bench in run mode: parts follow the chip, buttons and knobs can be used. */
function LiveBench({ machine, runner, realBoard, flashed, lineToNode }: { machine: Machine; runner: Runner; realBoard: boolean; flashed: boolean; lineToNode: Map<number, string> }) {
  const [, setN] = useState(0);
  const activeId = runner.state === "running" && !flashed ? lineToNode.get(runner.currentLine) : undefined;
  return (
    <div>
      <div className="live-bench">
        <WiringBench machine={machine} live={{ runner, realBoard, redraw: () => setN((n) => n + 1) }} />
        <div className="live-flow"><FlowChart machine={machine} activeId={activeId} /></div>
      </div>
      <p className="muted tiny">
        Press the push buttons, drag knobs up or down (or scroll) and drag the sensor to change the temperature.
        {flashed ? " With a flashed program, LEDs and buttons show the real board; servo, motor and buzzer pictures follow the simulator, so use Real board link mode to see them move." : ""}
      </p>
    </div>
  );
}

const KEY = "eda.pro.machine.v2";
type View = "build" | "run" | "guide";

export function ProBuilder() {
  const [machine, setMachineState] = useState<Machine>(() => cloneMachine(TEMPLATES.find((t) => t.id === "button-led")!.machine));
  const [view, setView] = useState<View>("build");
  const [msg, setMsg] = useState("");
  const [dragOver, setDragOver] = useState(false);

  useEffect(() => {
    try { const s = localStorage.getItem(KEY); if (s) { const m = JSON.parse(s); if (m.v === KEY_VERSION) setMachineState(m.machine); } } catch { /* ignore */ }
  }, []);
  const setMachine = (m: Machine) => {
    setMachineState(m);
    try { localStorage.setItem(KEY, JSON.stringify({ v: KEY_VERSION, machine: m })); } catch { /* ignore */ }
  };
  const gen = useMemo(() => generateCodeMap(machine), [machine]);
  const code = gen.code;
  const problems = checkMachine(machine);

  const add = (k: ModuleKind, at?: { x: number; y: number }) => {
    const r = addModule(machine, k, at);
    if (typeof r === "string") setMsg(r); else { setMsg(`Added ${kindInfo(k).label.toLowerCase()}. Wire it: click one of its red-ringed legs, then a green board pin. Or press Auto-wire.`); setMachine(r); }
  };
  const setMod = (id: string, patch: Partial<Module>) =>
    setMachine({ ...machine, modules: machine.modules.map((m) => (m.id === id ? { ...m, ...patch } : m)) });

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
          <button className={view === "guide" ? "tab active" : "tab"} onClick={() => setView("guide")}>3. Guide and examples</button>
        </div>
      </div>

      {view === "guide" && (
        <ProGuide onLoad={(id) => {
          const t = TEMPLATES.find((x) => x.id === id)!;
          if (machine.modules.length === 0 || confirm(`Replace your machine with "${t.title}"?`)) { setMachine(cloneMachine(t.machine)); setMsg(""); setView("build"); }
        }} />
      )}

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
            <WiringBench machine={machine} onChange={setMachine} onMessage={setMsg} onDropPart={(k, at) => add(k, at)}
              onToggleBoard={(pin) => {
                const next = toggleBoardPart(machine, pin);
                if (next === machine) { setMsg(`${pin} already has a wire. Remove it first.`); return; }
                const on = next.modules.length > machine.modules.length;
                setMsg(on ? `${pin === "PC13" ? "B1" : "The LED"} is now a part of your machine: use it in the flowchart. Rename it in the list below.` : "Stopped using it.");
                setMachine(next);
              }} />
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
              <h2>2. Flowchart</h2>
              <p className="small muted">
                What the machine does, from Start. Press <b>+</b> on any arrow to add a box there: an action (switch an LED, wait, move a servo…)
                or a question with Yes and No paths (is the button pressed?). Click the bottom box to choose between repeating and stopping.
              </p>
              <FlowChart machine={machine} onChange={setMachine} />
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
          runLabel="⚡ Run on my real board"
          flashName={(machine.name || "machine").toLowerCase().replace(/[^a-z0-9]+/g, "-")}
          helper={{ goal: `Run the machine "${machine.name}": ${allNodes(machine.flow).map((n) => (n.t === "do" ? describeStep(machine, n.step) : `if ${describeCond(machine, n.cond)}`)).join("; ")}.` }}
          toolbarExtra={<button onClick={() => setView("build")}>← Edit machine</button>}
          aboveBoard={(r, mode) => <LiveBench machine={machine} runner={r} realBoard={mode.realBoard} flashed={mode.flashed} lineToNode={gen.lineToNode} />}
          side={
            <div className="small muted">
              <p><b>On the real board:</b> press <b>⚡ Run on my real board</b>. The machine is compiled and written to your NUCLEO-F767ZI, then the website reconnects:
                the bench shows the real LEDs and B1, and your clicks on virtual buttons and knobs reach the real program, so you can test before wiring anything.</p>
              <p>This code was written by the builder from your parts, wires and flowchart. Change the machine, not the code: go back with ← Edit machine.</p>
            </div>
          }
        />
      )}
    </div>
  );
}

/** What to notice in each example machine. */
const TEMPLATE_NOTES: Record<string, { see: string; learn: string }> = {
  "button-led": { see: "LD1 is on only while you hold the button.", learn: "A decision box with a Yes and a No path, then back to Start, is the same as an if/else inside while (1). Look at main.c: it reads IDR and writes BSRR." },
  traffic: { see: "Green, then blue (as amber), then red, each for a few seconds, forever.", learn: "A straight line of boxes with Wait boxes between them. In the code each Wait is a HAL_Delay, so this machine can't react to anything while it waits." },
  door: { see: "Press the button: a beep, the servo swings to 90°, waits, and swings back.", learn: "The servo is PWM at 50 Hz: the angle sets a pulse of 1 to 2 ms. The buzzer is another timer whose ARR sets the pitch." },
  fan: { see: "Nothing until the sensor is above 28 °C (drag it up), then the knob sets the fan speed for 5 seconds.", learn: "A decision on the I2C temperature sensor, then a Follow box that copies the knob (ADC) to the motor's PWM duty, over and over." },
};

function ProGuide({ onLoad }: { onLoad: (id: string) => void }) {
  return (
    <div className="theory stm-examples">
      <h2>Worked examples</h2>
      <p className="small">Load one, press Run, and compare what happens with the flowchart and the generated main.c.</p>
      {TEMPLATES.filter((t) => TEMPLATE_NOTES[t.id]).map((t) => (
        <div key={t.id} className="lx-wex">
          <h3>{t.title}</h3>
          <p>{t.text}</p>
          <div className="small muted">What you see</div>
          <pre className="lx-ex-out">{TEMPLATE_NOTES[t.id].see}</pre>
          <p className="small"><b>What it teaches:</b> {TEMPLATE_NOTES[t.id].learn}</p>
          <button className="link" onClick={() => onLoad(t.id)}>Load this machine →</button>
        </div>
      ))}
      <h2>Parts quick reference</h2>
      <table className="lx-table lx-quickref">
        <thead><tr><th>Part</th><th>What it does</th><th>How the chip drives it</th><th>Pins you can use</th></tr></thead>
        <tbody>{KINDS.map((k) => (
          <tr key={k.kind}><td>{k.icon} {k.label}</td><td>{k.what}</td><td>{k.how}</td><td className="mono">{(PIN_CHOICES[k.kind] ?? []).join(", ")}</td></tr>
        ))}</tbody>
      </table>
      <h2>Flowchart boxes</h2>
      <table className="lx-table lx-quickref">
        <thead><tr><th>Box</th><th>Becomes in main.c</th></tr></thead>
        <tbody>
          <tr><td>Do (LED, motor, servo, buzzer)</td><td>one register write: BSRR for an LED, a CCR value for PWM</td></tr>
          <tr><td>Wait</td><td>HAL_Delay(ms): nothing else happens meanwhile</td></tr>
          <tr><td>Decision (button, knob, temperature)</td><td>{"if (…) { Yes path } else { No path }"}</td></tr>
          <tr><td>Follow a knob</td><td>a loop that reads the ADC and writes the PWM duty, for the time you set</td></tr>
          <tr><td>Arrow back to Start</td><td>the while (1) loop</td></tr>
        </tbody>
      </table>
      <h2>Troubleshooting</h2>
      <div className="lx-trouble">
        {[
          { error: "Wire LED's + (to a pin).", why: "A part has a terminal that isn't connected.", fix: "Drag from the terminal to a header pin, or use Auto-wire." },
          { error: "The flowchart repeats with no wait, so a toggling LED would flicker too fast to see.", why: "The loop goes back to Start without a Wait box.", fix: "Add a Wait box of at least 100 ms in the loop." },
          { error: "A decision uses a part that was removed.", why: "You deleted a part that a box still refers to.", fix: "Edit the box and pick another part, or delete the box." },
          { error: "The servo jitters or doesn't move on the real board", why: "Servos draw more current than the board's 3.3 V pin can give.", fix: "Power the servo from 5 V (or its own supply) and connect the grounds together." },
          { error: "The motor doesn't spin on the real board", why: "A GPIO pin can't power a motor directly.", fix: "Use a driver (a transistor or a board like the L298N) between the pin and the motor." },
          { error: "The real button reads backwards", why: "Buttons here are wired to GND with a pull-up, so pressed = 0.", fix: "Wire it from the pin to GND, not to 3.3 V." },
        ].map((t, j) => (
          <div key={j}><pre className="lx-ex-out">{t.error}</pre><p><b>Why:</b> {t.why}</p><p><b>Fix:</b> {t.fix}</p></div>
        ))}
      </div>
    </div>
  );
}
