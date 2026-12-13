"use client";
import { useState } from "react";
import { BIT_BASICS, type BitExample, type Theory } from "@/content/theory";

const hex = (v: number) => "0x" + (v >>> 0).toString(16).toUpperCase().padStart(8, "0");

/** Draws a register as 32 bit boxes, row by row: the start value, each operand, each result. */
function BitTable({ ex }: { ex: BitExample }) {
  type Row = { label: string; value: number; kind: "value" | "operand"; note?: string; prev?: number };
  const rows: Row[] = [{ label: "before", value: ex.start >>> 0, kind: "value", note: ex.startNote }];
  let cur = ex.start >>> 0;
  for (const op of ex.ops) {
    if (op.op === "clear") rows.push({ label: `mask ${op.code.replace(/^&= |^= /, "")}`, value: op.v >>> 0, kind: "operand", note: "bits that will be cleared" });
    else rows.push({ label: op.code, value: op.v >>> 0, kind: "operand" });
    const next = op.op === "or" ? (cur | op.v) >>> 0 : op.op === "clear" ? (cur & ~op.v) >>> 0 : op.op === "set" ? op.v >>> 0 : (cur & op.v) >>> 0;
    rows.push({ label: op.op === "test" ? "result (register unchanged)" : `after ${op.code}`, value: next, kind: "value", note: op.note, prev: cur });
    if (op.op !== "test") cur = next;
  }
  const inField = (b: number) => ex.fields.find((f) => b <= f.hi && b >= f.lo);
  const bits = Array.from({ length: 32 }, (_, i) => 31 - i);
  return (
    <div className="bit-table-wrap">
      <div className="small muted">{ex.reg}</div>
      <table className="bit-table">
        <thead>
          <tr>
            <th />
            {bits.map((b) => {
              const f = inField(b);
              if (f && b !== f.hi) return null;
              if (f) return <th key={b} colSpan={f.hi - f.lo + 1} className="field-name" title={f.name}>{f.name}</th>;
              return <th key={b} />;
            })}
            <th />
            <th />
          </tr>
          <tr>
            <th />
            {bits.map((b) => <th key={b} className={`bitno ${b % 4 === 0 ? "nib" : ""}`}>{b}</th>)}
            <th />
            <th />
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => (
            <tr key={i} className={r.kind}>
              <td className="row-label mono">{r.label}</td>
              {bits.map((b) => {
                const v = (r.value >>> b) & 1;
                const changed = r.prev !== undefined && ((r.prev >>> b) & 1) !== v;
                return (
                  <td key={b} className={`bit ${v ? "one" : ""} ${inField(b) ? "in-field" : ""} ${changed ? "changed" : ""} ${b % 4 === 0 ? "nib" : ""}`}>
                    {v}
                  </td>
                );
              })}
              <td className="mono hexv">{hex(r.value)}</td>
              <td className="row-note">{r.note}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The counter ramp, the CCR line and the output it makes: PWM in one picture. */
function PwmDiagram() {
  const [ccr, setCcr] = useState(250);
  const arr = 999, W = 600, H = 120, periods = 3, pw = W / periods;
  const y = (cnt: number) => 10 + (1 - cnt / arr) * 80;
  const ramp = Array.from({ length: periods }, (_, i) => `M ${i * pw} ${y(0)} L ${(i + 1) * pw} ${y(arr)}`).join(" ");
  const cut = (ccr / (arr + 1)) * pw;
  const out = Array.from({ length: periods }, (_, i) => `M ${i * pw} 150 L ${i * pw} 125 L ${i * pw + cut} 125 L ${i * pw + cut} 150 L ${(i + 1) * pw} 150`).join(" ");
  return (
    <div className="diagram">
      <svg viewBox={`0 0 ${W + 70} 170`} className="diagram-svg">
        <text x={W + 6} y={y(arr) + 4} className="dlabel">ARR = 999</text>
        <text x={W + 6} y={y(ccr) + 4} className="dlabel ccr">CCR = {ccr}</text>
        <text x={W + 6} y={y(0) + 4} className="dlabel">0</text>
        <path d={ramp} className="ramp" />
        <line x1={0} x2={W} y1={y(ccr)} y2={y(ccr)} className="ccr-line" />
        <path d={out} className="pwm-out" />
        <text x={W + 6} y={140} className="dlabel">pin</text>
        <text x={4} y={166} className="dlabel">one period = (ARR + 1) counts = 1 ms</text>
      </svg>
      <label className="small">
        Move CCR: <input type="range" min={0} max={1000} step={10} value={ccr} onChange={(e) => setCcr(Number(e.target.value))} />
        {" "}duty = {ccr} / 1000 = <b>{(ccr / 10).toFixed(0)} %</b>
      </label>
      <p className="small muted">The blue ramp is the counter (CNT) climbing from 0 to ARR, then starting again. The pin is high while CNT is below the orange CCR line, and low above it. ARR decides how long a period is; CCR decides how much of it is &quot;on&quot;. PSC only decides how fast the ramp climbs.</p>
    </div>
  );
}

function TimerDiagram() {
  const W = 600, periods = 4, pw = W / periods;
  const ramp = Array.from({ length: periods }, (_, i) => `M ${i * pw} 90 L ${(i + 1) * pw} 10`).join(" ");
  return (
    <div className="diagram">
      <svg viewBox={`0 0 ${W + 80} 140`} className="diagram-svg">
        <path d={ramp} className="ramp" />
        {Array.from({ length: periods }, (_, i) => (
          <g key={i}>
            <line x1={(i + 1) * pw} x2={(i + 1) * pw} y1={10} y2={110} className="tick" />
            <text x={(i + 1) * pw - 14} y={126} className="dlabel ccr">UIF</text>
          </g>
        ))}
        <text x={W + 6} y={14} className="dlabel">ARR = 499</text>
        <text x={W + 6} y={94} className="dlabel">0</text>
        <text x={4} y={138} className="dlabel">each ramp = 500 ticks of 1 ms = 500 ms → interrupt → toggle LD1</text>
      </svg>
      <p className="small muted">PSC turns 16 MHz into 1 kHz ticks. The counter climbs one step per tick up to ARR, then wraps to 0 and sets UIF: that is when your handler runs.</p>
    </div>
  );
}

export function TheoryView({ theory }: { theory: Theory }) {
  return (
    <div className="theory">
      <details className="bit-basics">
        <summary><b>Bit basics</b>: the 6 patterns every lesson uses (open if &lt;&lt;, |= or &amp;= ~ look strange)</summary>
        <table className="map">
          <tbody>
            {BIT_BASICS.map((b) => (
              <tr key={b.code}><td className="mono">{b.code}</td><td>{b.meaning}</td></tr>
            ))}
          </tbody>
        </table>
      </details>

      <section>
        <h3>New words in this lesson</h3>
        <div className="terms">
          {theory.terms.map((t) => (
            <div key={t.term} className="term">
              <div className="term-name">{t.term}</div>
              <div>{t.plain}</div>
              {t.like && <div className="small muted">Like: {t.like}</div>}
              {t.why && <div className="small">Here: {t.why}</div>}
            </div>
          ))}
        </div>
      </section>

      <section>
        <h3>How it works</h3>
        {theory.bigPicture.map((p, i) => <p key={i}>{p}</p>)}
        <div className="chain">
          {theory.chain.map((c, i) => (
            <span key={i} className="chain-item">
              <span className="chain-box">{c}</span>
              {i < theory.chain.length - 1 && <span className="chain-arrow">→</span>}
            </span>
          ))}
        </div>
        {theory.diagram === "pwm" && <PwmDiagram />}
        {theory.diagram === "timer" && <TimerDiagram />}
      </section>

      <section>
        <h3>Step by step, and why</h3>
        <ol className="theory-steps">
          {theory.steps.map((s, i) => (
            <li key={i} className="theory-step">
              <h4>{s.title}</h4>
              <p><b>Why:</b> {s.why}</p>
              {s.register && (
                <div className="reg-card">
                  <div><span className="mono"><b>{s.register.name}</b></span> <span className="muted mono">@ {s.register.address}</span></div>
                  <div>{s.register.what}</div>
                  <div><b>Why this register:</b> {s.register.whyThis}</div>
                </div>
              )}
              {s.example && <BitTable ex={s.example} />}
              {s.math && (
                <ul className="math">
                  {s.math.map((m, j) => <li key={j} className="mono">{m}</li>)}
                </ul>
              )}
              <pre className="code">{s.code}</pre>
              {s.mistake && <div className="note warn small"><b>Common mistake:</b> {s.mistake}</div>}
            </li>
          ))}
        </ol>
      </section>

      <section className="remember">
        <h3>Remember</h3>
        <ul>{theory.remember.map((r, i) => <li key={i}>{r}</li>)}</ul>
      </section>
    </div>
  );
}
