"use client";
import { useState, type ReactNode } from "react";
import {
  COND_KINDS, STEP_KINDS, describeCond, describeStep, kindInfo, newCond, newNodeId, newStep,
  type Cond, type FlowNode, type Machine, type ModuleKind, type Step, type StepKind,
} from "@/pro/machine";

// ---- immutable flowchart edits. A list is "root" or "<decision id>:yes" / ":no". ----

function mapLists(nodes: FlowNode[], owner: string, fn: (list: FlowNode[]) => FlowNode[]): FlowNode[] {
  if (owner === "root") return fn(nodes);
  return nodes.map((n) => {
    if (n.t !== "if") return n;
    return {
      ...n,
      yes: owner === `${n.id}:yes` ? fn(n.yes) : mapLists(n.yes, owner, fn),
      no: owner === `${n.id}:no` ? fn(n.no) : mapLists(n.no, owner, fn),
    };
  });
}
const insertAt = (flow: FlowNode[], owner: string, idx: number, node: FlowNode) =>
  mapLists(flow, owner, (l) => [...l.slice(0, idx), node, ...l.slice(idx)]);
function replaceNode(nodes: FlowNode[], id: string, next: FlowNode | null): FlowNode[] {
  return nodes.flatMap((n): FlowNode[] => {
    if (n.id === id) return next ? [next] : [];
    if (n.t === "if") return [{ ...n, yes: replaceNode(n.yes, id, next), no: replaceNode(n.no, id, next) }];
    return [n];
  });
}
function moveNode(nodes: FlowNode[], id: string, d: number): FlowNode[] {
  const i = nodes.findIndex((n) => n.id === id);
  if (i >= 0) {
    const j = i + d;
    if (j < 0 || j >= nodes.length) return nodes;
    const out = [...nodes]; [out[i], out[j]] = [out[j], out[i]]; return out;
  }
  return nodes.map((n) => (n.t === "if" ? { ...n, yes: moveNode(n.yes, id, d), no: moveNode(n.no, id, d) } : n));
}

/** The flowchart: Start at the top, boxes and decisions, then back to Start (or End). */
export function FlowChart({ machine, onChange, activeId }: { machine: Machine; onChange?: (m: Machine) => void; activeId?: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const [msg, setMsg] = useState("");
  const edit = !!onChange;
  const set = (flow: FlowNode[]) => onChange?.({ ...machine, flow });
  const has = (k: ModuleKind) => machine.modules.some((m) => m.kind === k);

  // Plain functions, not components: inputs inside keep their focus while typing.
  const inserter = (owner: string, idx: number): ReactNode => {
    const key = `${owner}@${idx}`;
    if (!edit) return <div className="fl-line" />;
    if (open !== key) {
      return (
        <div className="fl-line">
          <button className="fl-plus" onClick={() => { setOpen(key); setMsg(""); }} aria-label="Add a box here" title="Add a box here">+</button>
        </div>
      );
    }
    const add = (node: FlowNode | null, need: string) => {
      if (!node) { setMsg(`Add a ${need} on the bench first.`); return; }
      set(insertAt(machine.flow, owner, idx, node)); setOpen(null); setMsg("");
    };
    return (
      <div className="fl-line">
        <div className="fl-menu">
          <div className="fl-menu-title">Do something</div>
          {STEP_KINDS.map((s) => {
            const ok = (s.needs ?? []).every(has);
            return (
              <button key={s.k} className="chip" disabled={!ok} title={ok ? "" : `Needs a ${kindInfo(s.needs![0]).label.toLowerCase()} on the bench`}
                onClick={() => add(stepNode(machine, s.k), kindInfo((s.needs ?? ["led"])[0]).label.toLowerCase())}>{s.label}</button>
            );
          })}
          <div className="fl-menu-title">Ask a question (Yes / No)</div>
          {COND_KINDS.map((c) => (
            <button key={c.c} className="chip if" disabled={!has(c.needs)} title={has(c.needs) ? "" : `Needs a ${kindInfo(c.needs).label.toLowerCase()} on the bench`}
              onClick={() => { const cond = newCond(machine, c.c); add(cond ? { id: newNodeId(), t: "if", cond, yes: [], no: [] } : null, kindInfo(c.needs).label.toLowerCase()); }}>{c.label}</button>
          ))}
          <button className="chip" onClick={() => setOpen(null)}>Cancel</button>
        </div>
      </div>
    );
  };

  const list = (nodes: FlowNode[], owner: string): ReactNode => (
    <div className="fl-list">
      {nodes.map((n, i) => (
        <div key={n.id} className="fl-item">
          {inserter(owner, i)}
          {n.t === "do" ? (
            <div className={`fl-box${activeId === n.id ? " active" : ""}`}>
              {edit ? <StepEditor machine={machine} step={n.step} onChange={(step) => set(replaceNode(machine.flow, n.id, { ...n, step }))} /> : <span>{describeStep(machine, n.step)}</span>}
              {edit && (
                <span className="fl-tools">
                  <button className="chip" onClick={() => set(moveNode(machine.flow, n.id, -1))} disabled={i === 0} aria-label="Move up">↑</button>
                  <button className="chip" onClick={() => set(moveNode(machine.flow, n.id, 1))} disabled={i === nodes.length - 1} aria-label="Move down">↓</button>
                  <button className="chip" onClick={() => set(replaceNode(machine.flow, n.id, null))} aria-label="Delete box">✕</button>
                </span>
              )}
            </div>
          ) : (
            <div className="fl-decision">
              <div className={`fl-if${activeId === n.id ? " active" : ""}`}>
                <span className="fl-q">◆</span>
                {edit ? <CondEditor machine={machine} cond={n.cond} onChange={(cond) => set(replaceNode(machine.flow, n.id, { ...n, cond }))} /> : <span>{describeCond(machine, n.cond)}</span>}
                {edit && (
                  <span className="fl-tools">
                    <button className="chip" onClick={() => set(moveNode(machine.flow, n.id, -1))} disabled={i === 0} aria-label="Move up">↑</button>
                    <button className="chip" onClick={() => set(moveNode(machine.flow, n.id, 1))} disabled={i === nodes.length - 1} aria-label="Move down">↓</button>
                    <button className="chip" onClick={() => set(replaceNode(machine.flow, n.id, null))} aria-label="Delete decision">✕</button>
                  </span>
                )}
              </div>
              <div className="fl-branches">
                <div className="fl-branch yes"><div className="fl-tag">Yes</div>{list(n.yes, `${n.id}:yes`)}</div>
                <div className="fl-branch no"><div className="fl-tag">No</div>{list(n.no, `${n.id}:no`)}</div>
              </div>
            </div>
          )}
        </div>
      ))}
      {inserter(owner, nodes.length)}
    </div>
  );

  return (
    <div className="flow">
      <div className="fl-start">Start</div>
      {list(machine.flow, "root")}
      {edit ? (
        <button className={`fl-end${machine.repeat ? " loop" : ""}`} onClick={() => onChange!({ ...machine, repeat: !machine.repeat })} title="Click to switch between repeating and stopping">
          {machine.repeat ? "↺ Back to Start (repeat forever)" : "■ End (run once)"}
        </button>
      ) : (
        <div className={`fl-end${machine.repeat ? " loop" : ""}`}>{machine.repeat ? "↺ Back to Start" : "■ End"}</div>
      )}
      {msg && <div className="note warn small">{msg}</div>}
    </div>
  );
}

const stepNode = (machine: Machine, k: StepKind): FlowNode | null => {
  const step = newStep(machine, k);
  return step ? { id: newNodeId(), t: "do", step } : null;
};

function CondEditor({ machine, cond, onChange }: { machine: Machine; cond: Cond; onChange: (c: Cond) => void }) {
  const kind: ModuleKind = cond.c === "button" ? "button" : cond.c === "knob" ? "knob" : "temp";
  const mods = machine.modules.filter((m) => m.kind === kind);
  const c = cond;
  return (
    <span className="step-body">
      Is
      <select value={c.mod} onChange={(e) => onChange({ ...c, mod: e.target.value })}>{mods.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}</select>
      {c.c === "button" ? (
        <select value={c.state} onChange={(e) => onChange({ ...c, state: e.target.value as "pressed" | "released" })}><option value="pressed">pressed</option><option value="released">released</option></select>
      ) : (
        <>
          <select value={c.cmp} onChange={(e) => onChange({ ...c, cmp: e.target.value as ">" | "<" })}><option value=">">above</option><option value="<">below</option></select>
          <span className="num"><input type="number" value={c.value} min={c.c === "knob" ? 0 : -10} max={c.c === "knob" ? 100 : 50} onChange={(e) => onChange({ ...c, value: Number(e.target.value) || 0 })} /> {c.c === "knob" ? "%" : "°C"}</span>
        </>
      )}
      ?
    </span>
  );
}

export function StepEditor({ machine, step, onChange }: { machine: Machine; step: Step; onChange: (s: Step) => void }) {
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
  let body: ReactNode;
  switch (s.k) {
    case "led":
      body = <>
        {pick(["led"], s.mod, (mod) => onChange({ ...s, mod }))}
        <select value={s.action} onChange={(e) => onChange({ ...s, action: e.target.value as "on" | "off" | "toggle" })}>
          <option value="on">ON</option><option value="off">OFF</option><option value="toggle">toggle</option>
        </select>
      </>;
      break;
    case "wait": body = <>Wait {num(s.ms, (ms) => onChange({ ...s, ms }), 0, 60000, "ms")}</>; break;
    case "waitButton":
      body = <>Wait until {pick(["button"], s.mod, (mod) => onChange({ ...s, mod }))} is
        <select value={s.state} onChange={(e) => onChange({ ...s, state: e.target.value as "pressed" | "released" })}><option value="pressed">pressed</option><option value="released">released</option></select></>;
      break;
    case "servo": body = <>{pick(["servo"], s.mod, (mod) => onChange({ ...s, mod }))} to {num(s.angle, (angle) => onChange({ ...s, angle }), 0, 180, "°")}</>; break;
    case "motor": body = <>{pick(["motor"], s.mod, (mod) => onChange({ ...s, mod }))} speed {num(s.speed, (speed) => onChange({ ...s, speed }), 0, 100, "%")}</>; break;
    case "buzzer": body = <>{pick(["buzzer"], s.mod, (mod) => onChange({ ...s, mod }))} plays {num(s.hz, (hz) => onChange({ ...s, hz }), 0, 10000, "Hz (0 = off)")}</>; break;
    case "follow":
      body = <>{pick(["servo", "motor", "led"], s.mod, (mod) => onChange({ ...s, mod }))} follows {pick(["knob"], s.knob, (knob) => onChange({ ...s, knob }))}
        for {num(s.ms, (ms) => onChange({ ...s, ms }), 0, 600000, "ms (0 = once)")}</>;
      break;
    case "waitKnob":
      body = <>Wait until {pick(["knob"], s.mod, (mod) => onChange({ ...s, mod }))} is {cmp(s.cmp, (c) => onChange({ ...s, cmp: c }))} {num(s.value, (value) => onChange({ ...s, value }), 0, 100, "%")}</>;
      break;
    case "waitTemp":
      body = <>Wait until {pick(["temp"], s.mod, (mod) => onChange({ ...s, mod }))} is {cmp(s.cmp, (c) => onChange({ ...s, cmp: c }))} {num(s.value, (value) => onChange({ ...s, value }), -10, 50, "°C")}</>;
      break;
  }
  return <span className="step-body" title={describeStep(machine, s)}>{body}</span>;
}
