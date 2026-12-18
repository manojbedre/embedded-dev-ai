"use client";
import { useState } from "react";

/** Two threads each run counter++ once. counter++ is really three steps: load, add, store. */
type Step = "lock" | "load" | "add" | "store" | "unlock";
type Th = { pc: number; reg: number | null; done: boolean };

const stepsFor = (mutex: boolean): Step[] => (mutex ? ["lock", "load", "add", "store", "unlock"] : ["load", "add", "store"]);
const CODE: Record<Step, string> = {
  lock: "pthread_mutex_lock(&m);",
  load: "reg = counter;      // load",
  add: "reg = reg + 1;      // add",
  store: "counter = reg;      // store",
  unlock: "pthread_mutex_unlock(&m);",
};

export function RaceSim({ onEvent }: { onEvent?: (e: string) => void }) {
  const [mutex, setMutex] = useState(false);
  const [counter, setCounter] = useState(0);
  const [owner, setOwner] = useState<number | null>(null);
  const [th, setTh] = useState<Th[]>([{ pc: 0, reg: null, done: false }, { pc: 0, reg: null, done: false }]);
  const [log, setLog] = useState<string[]>([]);
  const [stress, setStress] = useState<string | null>(null);
  const steps = stepsFor(mutex);

  const reset = (m = mutex) => {
    setMutex(m); setCounter(0); setOwner(null); setLog([]);
    setTh([{ pc: 0, reg: null, done: false }, { pc: 0, reg: null, done: false }]);
  };

  const step = (i: number) => {
    const t = th[i];
    if (t.done) return;
    const s = steps[t.pc];
    const nt = { ...t };
    let c = counter, o = owner, msg = "";
    if (s === "lock") {
      if (o !== null && o !== i) { setLog([...log, `Thread ${i + 1}: mutex is held by thread ${o + 1}, so it waits (sleeps)`]); return; }
      o = i; msg = "takes the mutex";
    } else if (s === "load") { nt.reg = c; msg = `loads counter (${c}) into its register`; }
    else if (s === "add") { nt.reg = (nt.reg ?? 0) + 1; msg = `adds 1 → register = ${nt.reg}`; }
    else if (s === "store") { c = nt.reg ?? 0; msg = `stores ${c} into counter`; }
    else if (s === "unlock") { o = null; msg = "releases the mutex"; }
    nt.pc++;
    if (nt.pc >= steps.length) nt.done = true;
    const next = th.map((x, k) => (k === i ? nt : x));
    setTh(next); setCounter(c); setOwner(o);
    setLog([...log, `Thread ${i + 1}: ${msg}`]);
    if (next.every((x) => x.done)) {
      if (c === 1) onEvent?.("race-lost");
      if (c === 2 && mutex && log.some((l) => l.includes("waits"))) onEvent?.("race-mutex-wait");
      if (c === 2 && mutex) onEvent?.("race-mutex-ok");
    }
  };

  const runMany = () => {
    // 1000 rounds of two threads, each switched at a random moment.
    let lost = 0;
    for (let r = 0; r < 1000; r++) {
      let c = 0;
      const regs = [0, 0], pcs = [0, 0];
      let holder: number | null = null;
      while (pcs[0] < steps.length || pcs[1] < steps.length) {
        let i = Math.random() < 0.5 ? 0 : 1;
        if (pcs[i] >= steps.length) i = 1 - i;
        const s = steps[pcs[i]];
        if (s === "lock") { if (holder !== null && holder !== i) { i = 1 - i; if (pcs[i] >= steps.length) break; continue; } holder = i; }
        if (s === "load") regs[i] = c;
        if (s === "add") regs[i]++;
        if (s === "store") c = regs[i];
        if (s === "unlock") holder = null;
        pcs[i]++;
      }
      if (c !== 2) lost++;
    }
    setStress(`${mutex ? "With" : "Without"} the mutex: ${lost} of 1000 runs ended with counter = 1 instead of 2.`);
    onEvent?.(mutex ? "race-stress-mutex" : "race-stress");
  };

  const done = th.every((x) => x.done);
  return (
    <div className="race">
      <div className="race-top">
        <label><input type="checkbox" checked={mutex} onChange={(e) => reset(e.target.checked)} /> Protect it with a mutex</label>
        <button onClick={() => reset()}>Start over</button>
        <button onClick={runMany}>Run 1000 times at random</button>
      </div>
      <div className="race-cols">
        {th.map((t, i) => (
          <div key={i} className={`race-th ${owner === i ? "owner" : ""}`}>
            <h4>Thread {i + 1} {t.done && <span className="badge ok">done</span>}</h4>
            <pre>{steps.map((s, k) => `${k === t.pc && !t.done ? "▶ " : "  "}${CODE[s]}`).join("\n")}</pre>
            <div className="small">register: <b>{t.reg ?? "-"}</b></div>
            <button className="primary" disabled={t.done} onClick={() => step(i)}>Run one step</button>
          </div>
        ))}
        <div className="race-mem">
          <h4>Shared memory</h4>
          <div className="race-counter">counter = {counter}</div>
          {mutex && <div className="small">mutex: {owner === null ? "free" : `held by thread ${owner + 1}`}</div>}
          {done && <div className={counter === 2 ? "ok-text" : "err-text"}><b>{counter === 2 ? "Correct: 2" : "Lost update! Both added 1, but counter is 1."}</b></div>}
        </div>
      </div>
      <ol className="race-log small">{log.map((l, i) => <li key={i}>{l}</li>)}</ol>
      {stress && <p className="small"><b>{stress}</b></p>}
      <p className="small muted">Try this order without the mutex: thread 1 load, thread 2 load, thread 1 add, thread 1 store, thread 2 add, thread 2 store.</p>
    </div>
  );
}
