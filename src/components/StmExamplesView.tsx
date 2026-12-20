"use client";
import type { StmExtras } from "@/content/stmExamples";

/** Worked examples, quick reference and troubleshooting for one STM32 lesson. */
export function StmExamplesView({ extras, onTry }: { extras: StmExtras; onTry: (code: string, title: string) => void }) {
  return (
    <div className="theory stm-examples">
      <p className="lead small">Each example is a complete program. Read it, guess what the board will do, then open it in the editor and run it. Every one of them has been run in the simulator.</p>
      {extras.examples.map((ex, i) => (
        <div key={i} className="lx-wex">
          <h3>Example {i + 1}: {ex.title}</h3>
          <pre className="code">{ex.code}</pre>
          <div className="small muted">What you see</div>
          <pre className="lx-ex-out">{ex.result}</pre>
          <p className="small">{ex.note}</p>
          <button className="link" onClick={() => onTry(ex.code, `example "${ex.title}"`)}>Open it in the editor and run it →</button>
        </div>
      ))}
      <h2>Quick reference</h2>
      <table className="lx-table lx-quickref">
        <thead><tr>{extras.quickRef[0].map((h, j) => <th key={j}>{h}</th>)}</tr></thead>
        <tbody>{extras.quickRef.slice(1).map((r, j) => <tr key={j}>{r.map((v, k) => <td key={k} className={k === 0 ? "mono" : undefined}>{v}</td>)}</tr>)}</tbody>
      </table>
      <h2>Troubleshooting</h2>
      <div className="lx-trouble">
        {extras.troubleshoot.map((t, j) => (
          <div key={j}><pre className="lx-ex-out">{t.error}</pre><p><b>Why:</b> {t.why}</p><p><b>Fix:</b> {t.fix}</p></div>
        ))}
      </div>
      {extras.interview && (
        <>
          <h2>Interview questions</h2>
          <div className="lx-interview">
            {extras.interview.map((q, i) => (
              <details key={i}>
                <summary>{q.q}</summary>
                <p>{q.a}</p>
              </details>
            ))}
          </div>
        </>
      )}
    </div>
  );
}
