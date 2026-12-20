"use client";
import type { Runner, Val } from "@/sim/runtime";
import { decodeCfsr, hex32 } from "@/sim/fault";

/** A variable's value the way a debugger's watch window shows it. */
export function fmtVal(v: Val): string {
  if (typeof v === "number") {
    const n = v;
    if (!Number.isInteger(n)) return String(n);
    return n > 9 || n < 0 ? `${n} (${hex32(n)})` : String(n);
  }
  if (v.t === "periph") return v.name;
  if (v.t === "obj") {
    const items = Object.entries(v.f).slice(0, 6).map(([k, x]) => `${k} = ${typeof x === "number" ? x : "…"}`);
    return `{ ${items.join(", ")}${Object.keys(v.f).length > 6 ? ", …" : ""} }`;
  }
  const a = v.a;
  if (v.w === 1) {
    const end = a.indexOf(0);
    const text = a.slice(0, end < 0 ? a.length : end);
    if (text.length && text.every((c) => c >= 32 && c < 127)) return JSON.stringify(String.fromCharCode(...text));
  }
  return `[${a.slice(0, 8).join(", ")}${a.length > 8 ? ", …" : ""}]  (${a.length} items)`;
}

export function DebugPanel({ runner, mapLine }: { runner: Runner; mapLine: (l: number) => string }) {
  const f = runner.fault;
  const paused = runner.state === "paused";
  const stack = runner.rt && (paused || f) ? runner.callStack() : [];
  const globals = runner.rt ? runner.globals() : [];
  return (
    <div className="debug-panel small">
      {f && (
        <div className="fault-box">
          <div className="fault-title">
            {f.forced ? "HardFault" : f.group}
            {f.forced && f.group ? <span className="muted"> (a {f.group} escalated: HFSR FORCED = 1)</span> : null}
          </div>
          <div>Faulting code: <b>{f.line ? mapLine(f.line) : "?"}</b>. {f.message}.</div>
          <div className="muted">
            {f.handled ? `The CPU is now running ${f.handler}().` : `There is no ${f.handler}() in your code, so the real chip would hang in Default_Handler.`}
          </div>
          <table className="dbg-table mono">
            <tbody>
              <tr><td>SCB-&gt;CFSR</td><td>{hex32(f.cfsr)}</td><td>{decodeCfsr(f.cfsr).map((b) => b.name).join(", ") || "none"}</td></tr>
              <tr><td>SCB-&gt;HFSR</td><td>{hex32(f.hfsr)}</td><td>{(f.hfsr >>> 30) & 1 ? "FORCED" : "none"}</td></tr>
              {f.bfar !== undefined && <tr><td>SCB-&gt;BFAR</td><td>{hex32(f.bfar)}</td><td>the address that failed</td></tr>}
            </tbody>
          </table>
          <ul className="fault-bits">
            {decodeCfsr(f.cfsr).map((b) => <li key={b.bit}><b className="mono">{b.name}</b> (bit {b.bit}): {b.text}</li>)}
          </ul>
          {f.frames.length > 0 && (
            <>
              <div className="dbg-head">Call stack when it faulted (backtrace)</div>
              <ol className="dbg-stack mono">
                {f.frames.slice(0, 8).map((fr, i) => <li key={i}>{fr.fn}() at {mapLine(fr.line)}</li>)}
                {f.frames.length > 8 && <li className="muted">… {f.frames.length - 8} more frames</li>}
              </ol>
            </>
          )}
        </div>
      )}
      {paused && (
        <div className="dbg-head">Paused at <b>{mapLine(runner.pausedAt)}</b>, before it runs. Use the step buttons above the code.</div>
      )}
      {stack.length > 0 && !f && (
        <>
          <div className="dbg-head">Call stack</div>
          {stack.map((fr, i) => (
            <div key={i} className={i === 0 ? "dbg-frame top" : "dbg-frame"}>
              <div className="mono"><b>#{i} {fr.fn}()</b> <span className="muted">at {mapLine(fr.line)}</span></div>
              {fr.locals.length ? (
                <table className="dbg-table mono"><tbody>
                  {fr.locals.map(([k, v]) => <tr key={k}><td>{k}</td><td colSpan={2}>{fmtVal(v)}</td></tr>)}
                </tbody></table>
              ) : <div className="muted">no local variables</div>}
            </div>
          ))}
        </>
      )}
      {(paused || f) && globals.length > 0 && (
        <>
          <div className="dbg-head">Global variables</div>
          <table className="dbg-table mono"><tbody>
            {globals.map(([k, v]) => <tr key={k}><td>{k}</td><td colSpan={2}>{fmtVal(v)}</td></tr>)}
          </tbody></table>
        </>
      )}
      {!paused && !f && (
        <div className="muted">
          <p><b>Click a line number</b> in the code to set a breakpoint (a red dot), then press Build and run. The program stops before that line runs,
            and this tab shows the call stack and every variable.</p>
          <p>Or press <b>Pause</b> while it runs to stop wherever it is. Then: <b>Step over</b> runs one line, <b>Step into</b> goes inside a function call,
            <b> Step out</b> finishes the current function, and <b>Continue</b> runs to the next breakpoint.</p>
        </div>
      )}
    </div>
  );
}
