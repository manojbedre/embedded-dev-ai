"use client";
import Link from "next/link";
import { BuildrootPanel } from "./BuildrootPanel";
import { initBuildroot } from "@/linux/buildroot";
import { initYocto } from "@/linux/yocto";
import { useEffect, useMemo, useRef, useState } from "react";
import { Shell } from "@/linux/shell";
import { LinuxSystem } from "@/linux/system";
import { LINUX_LESSONS, linuxLessonBySlug } from "@/linux/lessons";
import { loadProgress, saveLesson } from "@/lib/progress";
import { LinuxTerminal } from "./LinuxTerminal";
import { LinuxLayers } from "./LinuxLayers";
import { SchedulerSim } from "./SchedulerSim";
import { RaceSim } from "./RaceSim";
import { TcpUdpSim } from "./TcpUdpSim";

/** The LED on GPIO 17 and the button on GPIO 27, as the simulated board sees them. */
function GpioPanel({ shell, tick, remote, sensor }: { shell: Shell; tick: number; remote?: boolean; sensor?: boolean }) {
  const on = shell.sys.ledOn();
  const [temp, setTemp] = useState(shell.sys.tempC);
  const [held, setHeld] = useState(false);
  const press = (p: boolean) => { setHeld(p); shell.sys.setButton(p); };
  void tick;
  return (
    <div className="lx-gpio">
      <h3>{remote ? "The board (learner@embedded-lab)" : "Board"}</h3>
      {remote && <p className="small muted">Your terminal is the PC. This is the board it reaches over the network.</p>}
      <div className="lx-gpio-row">
        <svg viewBox="0 0 60 70" width="60" height="70" aria-label={on ? "LED on" : "LED off"}>
          {on && <circle cx="30" cy="26" r="24" fill="#22c55e" opacity="0.25" />}
          <path d="M18 40 V24 a12 12 0 0 1 24 0 V40 Z" fill={on ? "#4ade80" : "#1e3a2a"} stroke="#3f6b52" />
          <rect x="15" y="40" width="30" height="5" fill="#2a3b33" />
          <line x1="24" y1="45" x2="24" y2="68" stroke="#9aa" strokeWidth="2" />
          <line x1="36" y1="45" x2="36" y2="62" stroke="#9aa" strokeWidth="2" />
        </svg>
        <div><b>LED</b> on GPIO 17<div className="small muted">{on ? "ON" : "off"}</div></div>
      </div>
      <div className="lx-gpio-row">
        <button
          className={held ? "lx-btn held" : "lx-btn"}
          onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); press(true); }}
          onPointerUp={() => press(false)}
          onPointerCancel={() => press(false)}
          aria-pressed={held}
        >
          <span />
        </button>
        <div><b>Button</b> on GPIO 27<div className="small muted">{held ? "held: reads 0" : "released: reads 1"}</div><div className="small muted">Hold it, then read the value in the terminal.</div></div>
      </div>
      {sensor && (
        <div className="lx-gpio-row lx-sensor">
          <div className="lx-chip" aria-hidden>TMP<br />102</div>
          <div style={{ flex: 1 }}>
            <b>Temperature sensor</b> on I2C bus 1, address 0x48
            <input type="range" min={-40} max={125} step={0.5} value={temp} aria-label="Sensor temperature"
              onChange={(e) => { const v = Number(e.target.value); setTemp(v); shell.sys.tempC = v; }} style={{ width: "100%" }} />
            <div className="small muted">{temp.toFixed(1)} °C. Move it, then read the sensor again.</div>
          </div>
        </div>
      )}
    </div>
  );
}

/** An example script with a Copy button, to paste into nano. */
function CodeSample({ code }: { code: string }) {
  const [copied, setCopied] = useState(false);
  return (
    <div className="lx-code">
      <div className="lx-code-bar small muted">
        Example script. Open nano, paste it (Ctrl+V), then save with Ctrl+S.
        <button className="link" onClick={() => { navigator.clipboard?.writeText(code).then(() => { setCopied(true); setTimeout(() => setCopied(false), 1500); }); }}>{copied ? "Copied ✓" : "Copy"}</button>
      </div>
      <pre>{code}</pre>
    </div>
  );
}

/** A hint like "a   then   b   then press Ctrl+C" shown as numbered steps, each command on its own line. */
function HintSteps({ hint, type }: { hint: string; type: (cmd: string) => void }) {
  const steps = hint.split(/\s{3}(?:then|and)\s{3}/);
  return (
    <ol className="lx-steps">
      {steps.map((st, i) => {
        const pre = /^((?:press|hold) the button, then )(.*)$/.exec(st);
        const post = /^(.*?)(\s+then press .*)$/.exec(pre ? pre[2] : st);
        const cmd = post ? post[1] : pre ? pre[2] : st;
        const typeable = !cmd.includes("<") && !/^press\b|^use |^click |^tick |^T1 |^Theory tab/.test(cmd);
        const board = /^\[board\]\s*/.exec(cmd);
        return (
          <li key={i}>
            {pre && <span>{pre[1].replace(/, then $/, ", then type:")} </span>}
            {board && <span className="badge lx-on-board">board</span>}
            {/^Theory tab/.test(cmd) ? <span>{cmd}</span> : <code>{board ? cmd.slice(board[0].length) : cmd}</code>}
            {post && <span> {post[2].trim()}</span>}
            {typeable && <> <button className="link" onClick={() => type(cmd)}>Type it for me</button></>}
          </li>
        );
      })}
    </ol>
  );
}

export function LinuxLessonView({ slug }: { slug: string }) {
  const lesson = linuxLessonBySlug(slug)!;
  const idx = LINUX_LESSONS.indexOf(lesson);
  const shell = useMemo(() => {
    const sh = new Shell(lesson.machine === "pc" ? new LinuxSystem("pc") : undefined);
    if (lesson.buildroot) initBuildroot(sh.sys);
    if (lesson.yocto) initYocto(sh.sys);
    return sh;
  }, [lesson.machine, lesson.buildroot, lesson.yocto]);
  const [view, setView] = useState<"learn" | "practice">("learn");
  const [tick, setTick] = useState(0);
  const [shown, setShown] = useState<Set<number>>(new Set());
  const typeRef = useRef<((cmd: string) => void) | null>(null);
  const boardTypeRef = useRef<((cmd: string) => void) | null>(null);
  /** Hint steps that start with "[board]" go to the board's terminal. */
  const typeInto = (c: string) => { const b = /^\[board\]\s*/.exec(c); (b ? boardTypeRef : typeRef).current?.(b ? c.slice(b[0].length) : c); };
  const key = `linux/${slug}`;
  const [wasDone, setWasDone] = useState(false);
  const [layer, setLayer] = useState<string | undefined>(undefined);

  useEffect(() => { setWasDone(!!loadProgress()[key]?.done); }, [key]);
  useEffect(() => {
    if (!lesson.diagram || view !== "learn") return;
    const secs = [...document.querySelectorAll<HTMLElement>(".lx-concept[data-layer]")];
    const io = new IntersectionObserver((entries) => {
      const vis = entries.filter((e) => e.isIntersecting).sort((a, b) => a.boundingClientRect.top - b.boundingClientRect.top)[0];
      if (vis) setLayer((vis.target as HTMLElement).dataset.layer);
    }, { rootMargin: "-30% 0px -55% 0px" });
    secs.forEach((s) => io.observe(s));
    return () => io.disconnect();
  }, [lesson.diagram, view]);
  useEffect(() => {
    const redraw = () => setTick((t) => t + 1);
    shell.sys.onChange = redraw;
    shell.onBoardChange = redraw;
    if (lesson.machine === "pc") shell.board.sys.onChange = redraw;
    return () => { shell.sys.onChange = null; shell.onBoardChange = null; if (lesson.machine === "pc") shell.board.sys.onChange = null; };
  }, [shell, lesson.machine]);

  const [pending, setPending] = useState<string | null>(null);
  const tryExample = (ex: { file?: { name: string; text: string }; cmd: string; on?: "board" }) => {
    const target = ex.on === "board" ? shell.board : shell;
    if (ex.file) target.sys.writeNew(`${target.sys.cwd}/${ex.file.name}`, ex.file.text, 0o755, target.sys.user);
    setView("practice");
    setPending((ex.on === "board" ? "[board] " : "") + ex.cmd);
  };
  useEffect(() => {
    if (view !== "practice" || pending === null) return;
    const t = setTimeout(() => { typeInto(pending); setPending(null); }, 50);
    return () => clearTimeout(t);
  }, [view, pending]);
  const mark = (e: string) => { shell.events.add(e); setTick((t) => t + 1); };
  const simTasks = lesson.concepts.some((c) => c.sim);
  const status = lesson.tasks.map((t) => t.done(shell));
  const count = status.filter(Boolean).length;
  const allDone = count === lesson.tasks.length;
  const next = status.findIndex((s) => !s);

  useEffect(() => {
    if (allDone && !wasDone) { saveLesson(key, { done: true }); setWasDone(true); }
  }, [allDone, wasDone, key]);

  return (
    <div className="lesson">
      <div className="lesson-head">
        <div className="crumbs small muted"><Link href="/linux/">Linux</Link> / {lesson.track ?? "Basic Linux"}</div>
        <h1>{lesson.title}</h1>
        <p className="lead">{lesson.goal}</p>
        <div className="view-tabs">
          <button className={view === "learn" ? "tab active" : "tab"} onClick={() => setView("learn")}>1. Understand it</button>
          <button className={view === "practice" ? "tab active" : "tab"} onClick={() => setView("practice")}>2. Try it in the terminal</button>
        </div>
      </div>

      {view === "learn" && (
        <div className={lesson.diagram ? "lx-theory-wrap" : undefined}>
        {lesson.diagram && <aside className="lx-diagram"><LinuxLayers active={layer as never} /></aside>}
        <div className="lx-theory">
          <div className="callout"><b>Why you need this:</b> {lesson.why}</div>
          <h2>New words</h2>
          <dl className="lx-terms">
            {lesson.terms.map((t) => (
              <div key={t.term}><dt className="mono">{t.term}</dt><dd>{t.meaning}</dd></div>
            ))}
          </dl>
          {lesson.concepts.map((c, i) => (
            <section key={i} className="lx-concept" data-layer={c.layer} onMouseEnter={() => c.layer && setLayer(c.layer)}>
              <h2>{i + 1}. {c.title}</h2>
              {c.body.map((p, j) => /^1\) /.test(p)
                ? <ol key={j} className="lx-flow">{p.split(/\s+(?=\d\) )/).map((st, k) => <li key={k}>{st.replace(/^\d\)\s*/, "")}</li>)}</ol>
                : <p key={j}>{p}</p>)}
              {c.table && (
                <table className="lx-table">
                  <thead><tr>{c.table[0].map((h, j) => <th key={j}>{h}</th>)}</tr></thead>
                  <tbody>{c.table.slice(1).map((r, j) => <tr key={j}>{r.map((v, k) => k === 0 ? <th key={k}>{v}</th> : <td key={k}>{v}</td>)}</tr>)}</tbody>
                </table>
              )}
              {c.sim === "scheduler" && <SchedulerSim onEvent={mark} />}
              {c.sim === "race" && <RaceSim onEvent={mark} />}
              {c.sim === "tcpudp" && <TcpUdpSim onEvent={mark} />}
              {c.examples?.map((ex, k) => (
                <div key={k} className="lx-wex">
                  <h3>Example {i + 1}.{k + 1}: {ex.title}</h3>
                  {ex.file && <><div className="small muted mono">{ex.file.name}</div><CodeSample code={ex.file.text} /></>}
                  <div className="small muted">{ex.file ? "Run it" : "You type"}</div>
                  <pre className="lx-ex-cmd">{ex.cmd.split("\n").map((l) => "$ " + l).join("\n")}</pre>
                  <div className="small muted">Output</div>
                  <pre className="lx-ex-out">{ex.out || "(nothing is printed)"}</pre>
                  <p className="small">{ex.note}</p>
                  {ex.check !== false && <button className="link" onClick={() => tryExample(ex)}>Try it in the terminal →</button>}
                </div>
              ))}
              {c.example && (
                <div className="lx-example">
                  <div className="small muted">You type</div>
                  <pre className="lx-ex-cmd">{c.example.cmd.split("\n").map((l) => "$ " + l).join("\n")}</pre>
                  <div className="small muted">You see</div>
                  <pre className="lx-ex-out">{c.example.out}</pre>
                  <p className="small">{c.example.note}</p>
                </div>
              )}
            </section>
          ))}
          {simTasks && (
            <div className="checks lx-sim-tasks">
              <h3>Tasks <span className="small muted">({count} of {lesson.tasks.length} done; the rest are in the terminal tab)</span></h3>
              {lesson.tasks.map((t, i) => (
                <div key={i} className={status[i] ? "check ok" : "check"}><span>{status[i] ? "✓" : "○"}</span> <div>{t.text}</div></div>
              ))}
            </div>
          )}
          {lesson.quickRef && (
            <>
              <h2>Quick reference</h2>
              <table className="lx-table lx-quickref">
                <thead><tr>{lesson.quickRef[0].map((h, j) => <th key={j}>{h}</th>)}</tr></thead>
                <tbody>{lesson.quickRef.slice(1).map((r, j) => <tr key={j}>{r.map((v, k) => <td key={k} className={k === 0 ? "mono" : undefined}>{v}</td>)}</tr>)}</tbody>
              </table>
            </>
          )}
          {lesson.troubleshoot && (
            <>
              <h2>Troubleshooting</h2>
              <div className="lx-trouble">
                {lesson.troubleshoot.map((t, j) => (
                  <div key={j}><pre className="lx-ex-out">{t.error}</pre><p><b>Why:</b> {t.why}</p><p><b>Fix:</b> {t.fix}</p></div>
                ))}
              </div>
            </>
          )}
          <h2>Common mistakes</h2>
          <ul className="lx-mistakes">{lesson.mistakes.map((m, i) => <li key={i}>{m}</li>)}</ul>
          {lesson.jetson && (
            <details className="lx-realboard">
              <summary>On a real board: Jetson Orin Nano</summary>
              {lesson.jetson.notes.map((n, i) => <p key={i}>{n}</p>)}
              {lesson.jetson.cmds && <CodeSample code={lesson.jetson.cmds} />}
            </details>
          )}
          {lesson.interview && (
            <>
              <h2>Interview questions</h2>
              <p className="small muted">Try to answer out loud first, then open the model answer.</p>
              <div className="lx-interview">
                {lesson.interview.map((x, i) => (
                  <details key={i}>
                    <summary>{x.q}</summary>
                    <p>{x.a}</p>
                  </details>
                ))}
              </div>
            </>
          )}
          <div className="lesson-nav"><button className="primary" onClick={() => setView("practice")}>Next: try it in the terminal →</button></div>
        </div>
        </div>
      )}

      {view === "practice" && (
        <div className="lx-practice">
          {lesson.boardTerminal
            ? <div className="lx-two-terms">
                <LinuxTerminal shell={shell} onRan={() => setTick((t) => t + 1)} typeRef={typeRef} label="💻 PC terminal (dev-pc, 192.168.1.10)" compact />
                <LinuxTerminal shell={shell.board} onRan={() => setTick((t) => t + 1)} typeRef={boardTypeRef} label="🔌 Board terminal (ssh learner@embedded-lab, 192.168.1.50)" compact />
              </div>
            : <LinuxTerminal shell={shell} onRan={() => setTick((t) => t + 1)} typeRef={typeRef} />}
          <div className="lx-side">
            <div className="checks">
              <h3>Tasks {allDone && <span className="badge ok">Lesson complete</span>}</h3>
              <p className="small muted">{count} of {lesson.tasks.length} done. Each one ticks itself when you do it.</p>
              {lesson.tasks.map((t, i) => (
                <div key={i} className={status[i] ? "check ok" : i === next ? "check lx-current" : "check"}>
                  <span>{status[i] ? "✓" : "○"}</span>
                  <div>
                    {t.text}
                    {!status[i] && (
                      shown.has(i)
                        ? <div className="lx-hint">
                            <HintSteps hint={t.hint} type={typeInto} />
                            {t.code && <CodeSample code={t.code} />}
                          </div>
                        : <div><button className="link" onClick={() => setShown(new Set(shown).add(i))}>Show me</button></div>
                    )}
                  </div>
                </div>
              ))}
              {allDone && idx < LINUX_LESSONS.length - 1 && (
                <p className="small"><b>Well done.</b> Next: <Link href={`/linux/${LINUX_LESSONS[idx + 1].slug}/`}>{LINUX_LESSONS[idx + 1].title}</Link></p>
              )}
            </div>
            {lesson.buildroot && <BuildrootPanel shell={shell} />}
            {lesson.hardware && <GpioPanel shell={lesson.machine === "pc" ? shell.board : shell} tick={tick} remote={lesson.machine === "pc"} sensor={lesson.sensor} />}
            <div className="small muted lx-keys">
              <b>Keys:</b> ↑ ↓ earlier commands · Tab finishes names · Ctrl+C stops a running command · Ctrl+L clears the screen
            </div>
          </div>
        </div>
      )}

      <div className="lesson-nav">
        {idx > 0 ? <Link href={`/linux/${LINUX_LESSONS[idx - 1].slug}/`}>← {LINUX_LESSONS[idx - 1].title}</Link> : <span />}
        {idx < LINUX_LESSONS.length - 1 && <Link href={`/linux/${LINUX_LESSONS[idx + 1].slug}/`}>{LINUX_LESSONS[idx + 1].title} →</Link>}
      </div>
    </div>
  );
}
