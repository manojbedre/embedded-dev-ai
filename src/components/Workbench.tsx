"use client";
import { useRef, useState, type ReactNode } from "react";
import type { Runner } from "@/sim/runtime";
import { useRunner } from "@/lib/useRunner";
import { BoardView } from "./BoardView";
import { LogicAnalyzer, Messages, RegisterViewer, Terminal } from "./Instruments";

export function CodeEditor({
  value, onChange, activeLine, errorLine, readOnly,
}: { value: string; onChange?: (v: string) => void; activeLine?: number; errorLine?: number; readOnly?: boolean }) {
  const gutter = useRef<HTMLDivElement>(null);
  const lines = value.split("\n").length;
  return (
    <div className="editor">
      <div className="gutter mono" ref={gutter} aria-hidden>
        {Array.from({ length: lines }, (_, i) => (
          <div key={i} className={i + 1 === errorLine ? "err" : i + 1 === activeLine ? "act" : ""}>{i + 1}</div>
        ))}
      </div>
      <textarea
        className="mono"
        spellCheck={false}
        value={value}
        readOnly={readOnly}
        onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
        onChange={(e) => onChange?.(e.target.value)}
        onKeyDown={(e) => {
          if (e.key === "Tab" && onChange) {
            e.preventDefault();
            const t = e.currentTarget;
            const s = t.selectionStart;
            const next = value.slice(0, s) + "  " + value.slice(t.selectionEnd);
            onChange(next);
            requestAnimationFrame(() => { t.selectionStart = t.selectionEnd = s + 2; });
          }
        }}
      />
    </div>
  );
}

type Tab = "registers" | "analyzer" | "terminal" | "messages";

export function Workbench({
  code, setCode, onFrame, side, toolbarExtra,
}: {
  code: string;
  setCode: (v: string) => void;
  onFrame?: (r: Runner) => void;
  side?: ReactNode;
  toolbarExtra?: ReactNode;
}) {
  const { runner, run, stop, speed, setSpeed, paused, setPaused } = useRunner(onFrame);
  const [tab, setTab] = useState<Tab>("registers");
  const running = runner.state === "running";
  const noteCount = runner.mcu.notes.length + (runner.error ? 1 : 0);

  return (
    <div className="workbench">
      <div className="wb-left">
        <div className="toolbar">
          <button className="primary" onClick={() => run(code)}>{running ? "Restart" : "Build and run"}</button>
          <button onClick={stop} disabled={!running}>Stop</button>
          <button onClick={() => setPaused(!paused)} disabled={!running}>{paused ? "Resume" : "Pause"}</button>
          <label className="small">
            Speed{" "}
            <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))}>
              <option value={0.1}>0.1x</option>
              <option value={0.25}>0.25x</option>
              <option value={1}>1x</option>
              <option value={4}>4x</option>
            </select>
          </label>
          {toolbarExtra}
          <span className={`status ${runner.state}`}>
            {runner.state === "running" ? (paused ? "paused" : "running") : runner.state}
            {" · "}
            {runner.mcu.now.toFixed(0)} ms
          </span>
        </div>
        <CodeEditor
          value={code}
          onChange={setCode}
          activeLine={running ? runner.currentLine : undefined}
          errorLine={runner.state === "error" ? runner.errorLine : undefined}
        />
        {runner.state === "error" && <div className="note error"><b>Stopped.</b> {runner.error}</div>}
        {side}
      </div>
      <div className="wb-right">
        <BoardView runner={runner} onReset={() => run(code)} />
        <div className="tabs">
          {(["registers", "analyzer", "terminal", "messages"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>
              {t === "registers" ? "Registers" : t === "analyzer" ? "Logic analyser" : t === "terminal" ? "Serial terminal" : `Messages${noteCount ? ` (${noteCount})` : ""}`}
            </button>
          ))}
        </div>
        <div className="tab-body">
          {tab === "registers" && <RegisterViewer runner={runner} />}
          {tab === "analyzer" && <LogicAnalyzer runner={runner} />}
          {tab === "terminal" && <Terminal runner={runner} />}
          {tab === "messages" && <Messages runner={runner} />}
        </div>
      </div>
    </div>
  );
}
