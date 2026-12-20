"use client";
import { ClockTree } from "./ClockTree";
import { ADC_PINS } from "@/sim/registers";
import Link from "next/link";
import { useEffect, useRef, useState, useSyncExternalStore, type MutableRefObject, type ReactNode } from "react";
import type { Runner } from "@/sim/runtime";
import { useRunner } from "@/lib/useRunner";
import { BoardView } from "./BoardView";
import { LogicAnalyzer, Messages, RegisterViewer, Terminal } from "./Instruments";
import { bridge } from "@/hw/bridge";
import { useBridgeStatus, useTarget } from "@/hw/useBridge";
import { registerAt } from "@/sim/reference";
import { RegisterRef } from "./RegisterRef";
import { HelperChat } from "./HelperChat";
import { FlashBar } from "./FlashBar";
import { DebugPanel } from "./DebugPanel";
import type { HelperContext } from "@/lib/helper";

export function CodeEditor({
  value, onChange, activeLine, errorLine, readOnly, onCaret, breakpoints, onToggleBreak, pausedLine,
}: {
  value: string; onChange?: (v: string) => void; activeLine?: number; errorLine?: number; readOnly?: boolean;
  /** Lines (in this editor) with a breakpoint, and the line the debugger stopped on. */
  breakpoints?: Set<number>; onToggleBreak?: (line: number) => void; pausedLine?: number;
  /** Called with the caret's line text and column when the learner clicks or moves in the code. */
  onCaret?: (line: string, col: number) => void;
}) {
  const caret = (t: HTMLTextAreaElement) => {
    if (!onCaret) return;
    const pos = t.selectionStart;
    const start = value.lastIndexOf("\n", pos - 1) + 1;
    const end = value.indexOf("\n", pos);
    onCaret(value.slice(start, end < 0 ? undefined : end), pos - start);
  };
  const gutter = useRef<HTMLDivElement>(null);
  const lines = value.split("\n").length;
  return (
    <div className="editor">
      <div className={onToggleBreak ? "gutter mono clickable" : "gutter mono"} ref={gutter}>
        {Array.from({ length: lines }, (_, i) => {
          const n = i + 1;
          const cls = [n === errorLine ? "err" : n === pausedLine ? "brk" : n === activeLine ? "act" : "", breakpoints?.has(n) ? "bp" : ""].join(" ").trim();
          return (
            <div key={i} className={cls} onClick={onToggleBreak ? () => onToggleBreak(n) : undefined}
              title={onToggleBreak ? (breakpoints?.has(n) ? "Remove breakpoint" : "Set a breakpoint on this line") : undefined}>{n}</div>
          );
        })}
      </div>
      <textarea
        className="mono"
        spellCheck={false}
        value={value}
        readOnly={readOnly}
        onScroll={(e) => { if (gutter.current) gutter.current.scrollTop = e.currentTarget.scrollTop; }}
        onChange={(e) => onChange?.(e.target.value)}
        onClick={(e) => caret(e.currentTarget)}
        onKeyUp={(e) => { if (e.key.startsWith("Arrow") || e.key === "Home" || e.key === "End") caret(e.currentTarget); }}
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

/** ADC channels a program converts, read from its code (the simulator isn't running a flashed program). */
function codeAdcChannels(src: string): number[] {
  return [...src.matchAll(/(?:SQR3\s*\|?=\s*\(?\s*|knob_read\()(\d+)/g)].map((m) => Number(m[1]));
}

type Tab = "registers" | "debug" | "clocks" | "analyzer" | "terminal" | "messages";

export function Workbench({
  code, setCode, onFrame, side, toolbarExtra, prelude, runRef, helper, flashName, readOnly, aboveBoard, runLabel,
}: {
  /** Label for a big flash button (Pro level). */
  runLabel?: string;
  /** The code is generated (Pro level): show it, but don't let it be edited. */
  readOnly?: boolean;
  /** Drawn full width above the workbench, such as the Pro machine's wiring bench. */
  aboveBoard?: (r: Runner, mode: { realBoard: boolean; flashed: boolean }) => ReactNode;
  /** What the helper chat knows about the current lesson or project. */
  helper?: Pick<HelperContext, "steps" | "mapping" | "goal">;
  code: string;
  setCode: (v: string) => void;
  onFrame?: (r: Runner) => void;
  side?: ReactNode;
  toolbarExtra?: ReactNode;
  /** Generated code that runs before the editor's code (Advanced level init.c). Shown read-only. */
  prelude?: string;
  /** File name for the flashed image, without .bin. */
  flashName?: string;
  /** Lets the page start a run itself, such as a Deploy button. */
  runRef?: MutableRefObject<(() => void) | null>;
}) {
  const [file, setFile] = useState<"app" | "init">("app");
  const [ref, setRef] = useState<{ target: { periph: string; reg: string; index?: number } | null; line: string }>({ target: null, line: "" });
  const onCaret = (line: string, col: number) => {
    const t = registerAt(line, col);
    if (t) setRef({ target: t, line });
  };
  const preludeLines = prelude ? prelude.split("\n").length : 0;
  const [target, setTarget] = useTarget();
  const hwStatus = useBridgeStatus();
  // Only while "Real board" is chosen: picking Simulator gives the normal simulator back, even with the board plugged in.
  const watching = target === "board" && hwStatus === "connected" && bridge.monitor;
  const onBoard = target === "board" && hwStatus === "connected" && !bridge.monitor && !bridge.plain;
  const plainSerial = hwStatus === "connected" && bridge.plain;
  const onBoardRef = useRef(onBoard);
  onBoardRef.current = onBoard;
  const { runner, run: runSim, stop, speed, setSpeed, paused, setPaused } = useRunner((r) => {
    if (onBoardRef.current) {
      // Replay every snapshot in order: a press and release that both arrive within one
      // screen frame still leave the EXTI pending bit set, just like on the chip.
      const snaps = bridge.takeInputs();
      if (snaps.length) snaps.forEach((s) => r.mcu.setExternalInputs(s));
      else if (bridge.inputs) r.mcu.setExternalInputs(bridge.inputs);
      r.mcu.externalAdc = bridge.adc;
    }
    onFrame?.(r);
  });
  const [tab, setTab] = useState<Tab>("registers");
  const [, setBpTick] = useState(0);
  // Open the Debug tab the moment the program stops at a breakpoint or faults.
  const lastStop = useRef("");
  const stopKey = runner.state === "paused" ? `p${runner.pausedAt}` : runner.fault ? `f${runner.fault.line}` : "";
  useEffect(() => {
    if (stopKey && stopKey !== lastStop.current) setTab("debug");
    lastStop.current = stopKey;
  }, [stopKey]);

  // A flashed program is running on the board: the picture, LEDs, B1 and pin table follow the real pins.
  const [, setMirrorTick] = useState(0);
  useEffect(() => {
    if (!watching) { runner.mcu.mirror = null; return; }
    // Virtual knobs: the A0-A2 sliders stand in for the pins of the flashed program.
    let knobTick = 0;
    const sentKnob: Record<number, number | null> = {};
    const sentPin = new Map<number, number>();
    const t = setInterval(() => {
      if (bridge.knobs && ++knobTick % 5 === 0) {
        for (const a of ADC_PINS.filter((x) => x.header)) {
          const v = runner.mcu.adcFromPin.has(a.ch) ? null : Math.round(((runner.mcu.analog[`P${a.port}${a.pin}`] ?? 0) / 3.3) * 4095);
          // Resend now and then, so a board that was reset picks the values up again.
          if (sentKnob[a.ch] !== v || knobTick % 50 === 0) { sentKnob[a.ch] = v; void bridge.sendKnob(a.ch, v); }
        }
      }
      // Virtual buttons: a press on the website holds the real program's input pin (every tick, so it feels instant).
      if (bridge.knobs) {
        const now = new Map<number, number>();
        for (const [key, level] of runner.mcu.forced) now.set(0x40 + "ABCDEFG".indexOf(key[0]) * 16 + Number(key.slice(1)), level);
        for (const [ch, level] of now) if (sentPin.get(ch) !== level || knobTick % 50 === 0) { sentPin.set(ch, level); void bridge.sendKnob(ch, level); }
        for (const ch of [...sentPin.keys()]) if (!now.has(ch)) { sentPin.delete(ch); void bridge.sendKnob(ch, null); }
      }
      const idr = bridge.inputs;
      runner.mcu.mirror = idr ? idr.slice() : null;
      runner.mcu.buttonPressed = idr ? ((idr[2] >> 13) & 1) === 1 : false;
      setMirrorTick((n) => n + 1);
    }, 50);
    return () => { clearInterval(t); runner.mcu.mirror = null; runner.mcu.buttonPressed = false; };
  }, [watching, runner]);

  // Mirror every register change to the real board while it is the target.
  useEffect(() => {
    // GPIO, RCC and timers are copied to the chip. EXTI, SYSCFG, NVIC and interrupts are emulated here from the real pin levels.
    // TIM2..TIM4 are copied too, so PWM runs in the real timer and the LED really dims.
    const mirrored = (a: number) =>
      (a >= 0x40020000 && a < 0x40021c00) || (a >= 0x40023830 && a <= 0x40023844) || (a >= 0x40000000 && a < 0x40000c00) || (a >= 0x40012000 && a < 0x40012050) ||
      // Clock tree (bridge v4): RCC CR/PLLCFGR/CFGR, FLASH ACR, PWR CR1 and the ADC clock divider.
      (a >= 0x40023800 && a <= 0x40023808) || a === 0x40023c00 || a === 0x40007000 || a === 0x40012304;
    runner.mcu.onWrite = onBoard ? (addr, value) => { if (mirrored(addr)) bridge.write(addr, value); } : null;
    if (!onBoard) { runner.mcu.setExternalInputs(null); runner.mcu.externalAdc = {}; }
    if (onBoard) setSpeed(1);
  }, [onBoard, runner, setSpeed]);

  const run = (src: string) => {
    if (onBoard) bridge.resetPins();
    runSim(prelude ? `${prelude}\n${src}` : src);
  };
  if (runRef) runRef.current = () => run(code);
  // Lines in the combined program: the prelude first, then the editor's code.
  const toApp = (line: number) => (line > preludeLines ? line - preludeLines : undefined);
  const toInit = (line: number) => (prelude && line > 0 && line <= preludeLines ? line : undefined);
  const errInInit = runner.state === "error" && toInit(runner.errorLine) !== undefined;
  const running = runner.state === "running";
  const dbgPaused = runner.state === "paused";
  const live = running || dbgPaused;
  // Breakpoints live in the runner as lines of the whole program (init.c first, then app.c).
  const toggleBreak = (programLine: number) => {
    const b = runner.breakpoints;
    if (b.has(programLine)) b.delete(programLine); else b.add(programLine);
    setBpTick((n) => n + 1);
  };
  const appBps = new Set([...runner.breakpoints].map((l) => (prelude ? toApp(l) : l)).filter((l): l is number => l !== undefined));
  const initBps = new Set([...runner.breakpoints].map((l) => toInit(l)).filter((l): l is number => l !== undefined));
  const mapLine = (l: number) => (prelude ? (l <= preludeLines ? `init.c line ${l}` : `app.c line ${l - preludeLines}`) : `line ${l}`);
  const noteCount = runner.mcu.notes.length + (runner.error ? 1 : 0);

  return (
    <div className="workbench">
      {aboveBoard && <div className="wb-banner">{aboveBoard(runner, { realBoard: onBoard || watching, flashed: watching })}</div>}
      <div className="wb-left">
        <div className="toolbar">
          <button className="primary" onClick={() => run(code)}>{running ? "Restart" : "Build and run"}</button>
          <button onClick={stop} disabled={!live}>Stop</button>
          {dbgPaused ? (
            <span className="dbg-buttons">
              <button onClick={() => runner.resume()} title="Run until the next breakpoint">▶ Continue</button>
              <button onClick={() => runner.stepOver()} title="Run this line, including any function it calls">Step over</button>
              <button onClick={() => runner.stepInto()} title="Go inside the function this line calls">Step into</button>
              <button onClick={() => runner.stepOut()} title="Finish this function and stop in the caller">Step out</button>
            </span>
          ) : (
            <button onClick={() => { if (paused) setPaused(false); runner.pause(); }} disabled={!running} title="Stop at the next line and show the variables">Pause</button>
          )}
          <label className="small">
            Speed{" "}
            <select value={speed} disabled={onBoard} onChange={(e) => setSpeed(Number(e.target.value))}>
              <option value={0.1}>0.1x</option>
              <option value={0.25}>0.25x</option>
              <option value={1}>1x</option>
              <option value={4}>4x</option>
            </select>
          </label>
          {toolbarExtra}
          <span className={`status ${runner.state}`}>
            {runner.state === "paused" ? `paused at ${mapLine(runner.pausedAt)}` : runner.state === "running" && runner.fault ? "in fault handler" : runner.state}
            {" · "}
            {runner.mcu.now.toFixed(0)} ms
          </span>
        </div>
        <TargetBar target={target} setTarget={setTarget} status={hwStatus} />
        <FlashBar
          runLabel={runLabel}
          name={flashName ?? "program"}
          source={() => (prelude ? `${prelude}\n${code}` : code)}
          mapLine={(l) => (prelude ? (l <= preludeLines ? `init.c line ${l}` : `app.c line ${l - preludeLines}`) : `line ${l}`)}
        />
        {hwStatus === "connected" && target === "sim" && (
          <div className="note warn small">
            Your board is connected, but this lesson is running on the <b>Simulator</b>, so nothing is sent to it.{" "}
            <button className="chip primary" onClick={() => setTarget("board")}>Run on the real board</button>
          </div>
        )}
        {onBoard && <LinkStats isrCount={runner.isrCount} />}
        {watching && <LiveBoard />}
        {(plainSerial || (watching && bridge.rxText !== "")) && <BoardSerial />}
        {target === "board" && hwStatus !== "connected" && (
          <div className="note warn small">
            <b>The board is not connected</b>, so this run only happens in the simulator and the real LEDs and B1 do nothing.
            Press <b>Connect board</b> above. Reloading the page or opening a new tab closes the USB link.
          </div>
        )}
        {prelude && (
          <div className="file-tabs">
            <button className={file === "app" ? "chip active" : "chip"} onClick={() => setFile("app")}>app.c (yours)</button>
            <button className={file === "init" ? "chip active" : "chip"} onClick={() => setFile("init")}>init.c (generated, read-only)</button>
          </div>
        )}
        {prelude && file === "init" ? (
          <CodeEditor
            value={prelude}
            readOnly
            onCaret={onCaret}
            activeLine={running ? toInit(runner.currentLine) : undefined}
            errorLine={runner.state === "error" ? toInit(runner.errorLine) : undefined}
            breakpoints={initBps}
            onToggleBreak={(l) => toggleBreak(l)}
            pausedLine={dbgPaused ? toInit(runner.pausedAt) : undefined}
          />
        ) : (
          <CodeEditor
            value={code}
            onChange={readOnly ? undefined : setCode}
            readOnly={readOnly}
            onCaret={onCaret}
            activeLine={running ? (prelude ? toApp(runner.currentLine) : runner.currentLine) : undefined}
            errorLine={runner.state === "error" ? (prelude ? toApp(runner.errorLine) : runner.errorLine) : undefined}
            breakpoints={appBps}
            onToggleBreak={(l) => toggleBreak(l + preludeLines)}
            pausedLine={dbgPaused ? (prelude ? toApp(runner.pausedAt) : runner.pausedAt) : undefined}
          />
        )}
        {runner.state === "error" && (
          <div className="note error">
            <b>Stopped{prelude ? (errInInit ? ` in init.c line ${runner.errorLine}` : runner.errorLine ? ` in app.c line ${runner.errorLine - preludeLines}` : "") : ""}.</b> {runner.error}
          </div>
        )}
        <RegisterRef target={ref.target} line={ref.line} runner={runner} />
        {side}
        <HelperChat runner={runner} ctx={{ code, preludeLines: prelude ? preludeLines : 0, ...helper }} />
      </div>
      <div className="wb-right">
        {onBoard && (
          <div className="note info small">
            Real board connected. Your code runs here in the browser and every register write is sent to your NUCLEO-F767ZI over USB,
            so the real LEDs and pins follow it. Press the real blue B1 button. USART3 is used for the USB link, so UART output stays in the
            terminal below.{bridge.backlog > 32 ? ` ${bridge.backlog} writes are waiting for the USB link; add delays to slow your loop.` : ""}
          </div>
        )}
        <BoardView runner={runner} onReset={() => run(code)} realBoard={onBoard || watching} knobChannels={watching ? codeAdcChannels(`${prelude ?? ""}\n${code}`) : undefined} />
        <div className="tabs">
          {(["registers", "debug", "clocks", "analyzer", "terminal", "messages"] as Tab[]).map((t) => (
            <button key={t} className={tab === t ? "tab active" : "tab"} onClick={() => setTab(t)}>
              {t === "registers" ? "Registers" : t === "debug" ? `Debug${runner.fault ? " ⚠" : dbgPaused ? " ⏸" : ""}` : t === "clocks" ? "Clocks" : t === "analyzer" ? "Logic analyser" : t === "terminal" ? "Serial terminal" : `Messages${noteCount ? ` (${noteCount})` : ""}`}
            </button>
          ))}
        </div>
        <div className="tab-body">
          {tab === "registers" && <RegisterViewer runner={runner} />}
          {tab === "debug" && <DebugPanel runner={runner} mapLine={mapLine} />}
          {tab === "clocks" && <ClockTree runner={runner} />}
          {tab === "analyzer" && <LogicAnalyzer runner={runner} />}
          {tab === "terminal" && <Terminal runner={runner} />}
          {tab === "messages" && <Messages runner={runner} />}
        </div>
      </div>
    </div>
  );
}

/** Live numbers that show whether the USB link really works in both directions. */
function LinkStats({ isrCount }: { isrCount: number }) {
  const idr = bridge.inputs;
  const b1 = idr ? ((idr[2] >> 13) & 1) === 1 : null;
  const pb = idr ? idr[1] : null;
  const leds = pb == null ? "?" : ["LD1", "LD2", "LD3"].filter((_, i) => (pb >> [0, 7, 14][i]) & 1).join(" ") || "all off";
  return (
    <div className="small muted link-stats">
      Board link: {bridge.sent} writes sent · {bridge.inputFrames} pin reports received
      {" · "}real B1: {b1 == null ? "no report yet" : b1 ? <b>PRESSED</b> : "released"} ({bridge.b1Presses} presses seen)
      {" · "}interrupts run: {isrCount}
      {" · "}real LEDs reading high: {leds}
      {bridge.refused.length > 0 && <span className="err-text"> · {bridge.refused.length} writes refused by the board</span>}
      {bridge.version < 4 && bridge.refused.some((a) => (a >>> 0) === 0x40023808 || (a >>> 0) === 0x40023800 || (a >>> 0) === 0x40023c00) && (
        <span className="err-text"> · Your board has bridge firmware v{bridge.version}, which can't change the clock. This lesson needs v4: download it again on the <Link href="/board/">Real board</Link> page and drag it onto the board.</span>
      )}
      {bridge.version < 3 && (
        <span className="err-text"> · Your board has bridge firmware v{bridge.version}. This lesson needs v3, which fixes lost button presses: download it again on the <Link href="/board/">Real board</Link> page and drag it onto the board.</span>
      )}
      {bridge.inputFrames === 0 && <span className="err-text"> · No pin reports yet: press RESET on the board, then reconnect.</span>}
    </div>
  );
}

/** The board runs a program that talks plain text over the ST-LINK COM port (USART3, 115200). */
function BoardSerial() {
  const text = useSyncExternalStore(bridge.subscribe, () => bridge.rxText, () => "");
  const [line, setLine] = useState("");
  const [eol, setEol] = useState("\r\n");
  const out = useRef<HTMLPreElement>(null);
  useEffect(() => { if (out.current) out.current.scrollTop = out.current.scrollHeight; }, [text]);
  const send = () => { void bridge.sendText(line + eol); setLine(""); };
  return (
    <div className="note small live-board">
      <div>
        <b>Board serial (COM port, 115200).</b> The board is running your own program, which talks plain text over USART3.
        Press the black RESET button on the board to see its output from the start.
      </div>
      <pre ref={out} className="board-serial">{text || "(nothing received yet)"}</pre>
      <div className="live-row">
        <input value={line} onChange={(e) => setLine(e.target.value)} onKeyDown={(e) => { if (e.key === "Enter") send(); }} placeholder="Type and press Enter to send" style={{ flex: 1 }} />
        <select value={eol} onChange={(e) => setEol(e.target.value)} title="Line ending sent after your text">
          <option value={"\r\n"}>CR+LF</option>
          <option value={"\n"}>LF</option>
          <option value={""}>none</option>
        </select>
        <button className="chip" onClick={send}>Send</button>
        <button className="chip" onClick={() => bridge.clearText()}>Clear</button>
      </div>
    </div>
  );
}

/** The board is running a flashed program: show its real pins, live. */
function LiveBoard() {
  const [, setN] = useState(0);
  useEffect(() => {
    const t = setInterval(() => setN((n) => n + 1), 100);
    return () => clearInterval(t);
  }, []);
  const idr = bridge.inputs;
  const pb = idr?.[1] ?? 0, pc = idr?.[2] ?? 0;
  const led = (name: string, on: boolean, color: string) => (
    <span className="live-led">
      <span className="dot" style={{ background: on ? color : "transparent", boxShadow: on ? `0 0 10px ${color}` : "none", borderColor: color }} />
      {name}
    </span>
  );
  return (
    <div className="note small live-board">
      <div>
        <b>Live from your board.</b> It is running the program you flashed, on its own. The board picture, LEDs, B1 and pin levels on the right now show the real board. Press B1 on it and watch.
        {bridge.knobs && " The A0-A2 knobs under the board act as virtual pots for your program: move one and its ADC reads that voltage (pick \"real pin\" to use a wired knob instead)."}
        {" "}(Registers can't be read back from a flashed program. To drive the board from the browser again, flash the bridge firmware on the <Link href="/board/">Real board</Link> page.)
      </div>
      <div className="live-row">
        {led("LD1 · PB0", ((pb >> 0) & 1) === 1, "#22c55e")}
        {led("LD2 · PB7", ((pb >> 7) & 1) === 1, "#3b82f6")}
        {led("LD3 · PB14", ((pb >> 14) & 1) === 1, "#ef4444")}
        <span className="live-led">B1 · PC13: {idr ? (((pc >> 13) & 1) === 1 ? <b>PRESSED</b> : "released") : "waiting…"} ({bridge.b1Presses} presses)</span>
        <span className="muted">{bridge.inputFrames} reports</span>
      </div>
    </div>
  );
}

function TargetBar({ target, setTarget, status }: { target: "sim" | "board"; setTarget: (t: "sim" | "board") => void; status: string }) {
  return (
    <div className="target-bar">
      <span className="small muted">Run on</span>
      <button className={target === "sim" ? "chip active" : "chip"} onClick={() => setTarget("sim")}>Simulator</button>
      <button className={target === "board" ? "chip active" : "chip"} onClick={() => setTarget("board")}>Real board</button>
      {target === "board" && (
        <>
          {status === "connected" ? (
            <>
              <span className="badge ok">NUCLEO-F767ZI connected</span>
              <button className="chip" onClick={() => bridge.disconnect()}>Disconnect</button>
            </>
          ) : (
            <>
              <button className="chip primary" onClick={() => bridge.connect()} disabled={status === "connecting"}>
                {status === "connecting" ? "Connecting…" : "Connect board"}
              </button>
              <Link className="small" href="/board/">First time? Set up your board</Link>
            </>
          )}
          {(status === "error" || status === "unsupported") && <span className="small err-text">{bridge.error}</span>}
        </>
      )}
    </div>
  );
}
