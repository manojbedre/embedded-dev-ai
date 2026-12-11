"use client";
import { useState } from "react";
import type { Lesson } from "@/content/lessons";
import { diffLines } from "@/lib/diff";

export type HelpMode = "hint" | "compare" | null;

/** Hints one step at a time, and a comparison with the solution that never touches the learner's code. */
export function HelpPanel({
  lesson, code, mode, setMode, onUseSolution,
}: {
  lesson: Lesson;
  code: string;
  mode: HelpMode;
  setMode: (m: HelpMode) => void;
  onUseSolution: () => void;
}) {
  const hints = lesson.steps.filter((s) => s.code);
  const [hint, setHint] = useState(0);
  const [copied, setCopied] = useState(false);
  if (!mode) return null;

  if (mode === "hint") {
    const h = hints[Math.min(hint, hints.length - 1)];
    return (
      <div className="help">
        <div className="help-head">
          <h3>Hint {hint + 1} of {hints.length}: {h.title}</h3>
          <button className="chip" onClick={() => setMode(null)}>Close</button>
        </div>
        <p>{h.detail}</p>
        {h.code && <pre className="mono code">{h.code}</pre>}
        <div className="row">
          <button disabled={hint === 0} onClick={() => setHint(hint - 1)}>Previous hint</button>
          <button disabled={hint >= hints.length - 1} onClick={() => setHint(hint + 1)}>Next hint</button>
          {h.code && (
            <button onClick={() => { void navigator.clipboard?.writeText(h.code!); setCopied(true); setTimeout(() => setCopied(false), 1200); }}>
              {copied ? "Copied" : "Copy snippet"}
            </button>
          )}
          <button onClick={() => setMode("compare")}>Compare with solution</button>
        </div>
      </div>
    );
  }

  const rows = diffLines(code, lesson.solution);
  const missing = rows.filter((r) => r.kind === "missing").length;
  const extra = rows.filter((r) => r.kind === "extra").length;
  return (
    <div className="help">
      <div className="help-head">
        <h3>Your code vs the solution</h3>
        <button className="chip" onClick={() => setMode(null)}>Close</button>
      </div>
      <p className="small muted">
        {missing === 0 && extra === 0
          ? "Your code matches the solution (comments and spacing ignored)."
          : `${missing} line${missing === 1 ? "" : "s"} from the solution ${missing === 1 ? "is" : "are"} not in your code yet` +
            (extra ? `, and ${extra} of your lines ${extra === 1 ? "differs" : "differ"}. Different code can still be right: the checks decide.` : ".")}
      </p>
      <pre className="diff mono">
        {rows.map((r, i) => (
          <div key={i} className={`d-${r.kind}`}>
            <span className="d-mark">{r.kind === "missing" ? "+" : r.kind === "extra" ? "~" : " "}</span>
            {r.text}
          </div>
        ))}
      </pre>
      <p className="small muted"><b>+</b> in the solution but not in your code · <b>~</b> only in your code</p>
      <div className="row">
        <button onClick={() => setMode("hint")}>Back to hints</button>
        <button onClick={onUseSolution}>Replace my code with the solution</button>
      </div>
    </div>
  );
}
