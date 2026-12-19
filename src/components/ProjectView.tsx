"use client";
import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { StmExamplesView } from "./StmExamplesView";
import { PROJECT_EXTRAS } from "@/advanced/projectExamples";
import { PROJECTS } from "@/advanced/projects";
import { apiFor, checkConfig, generateInit, type ProjectConfig } from "@/advanced/config";
import { Runtime, type Runner } from "@/sim/runtime";
import { loadProgress, saveLesson } from "@/lib/progress";
import { bridge } from "@/hw/bridge";
import { Workbench } from "./Workbench";
import { Configurator } from "./Configurator";
import { TheoryView } from "./TheoryView";
import { THEORY } from "@/content/theory";

type View = "brief" | "examples" | "configure" | "code";

/** Functions the generated code provides, and the setting that provides each. */
const PROVIDER: Record<string, string> = {
  led_set: "LEDs", led_toggle: "LEDs", button_pressed: "Button B1: Input", uart_send: "USART3", uart_send_int: "USART3",
  pwm_set: "PWM output", adc_read: "ADC1", i2c_read: "I2C1",
};

export function ProjectView({ slug }: { slug: string }) {
  const project = PROJECTS.find((p) => p.slug === slug)!;
  const key = `adv/${slug}`;
  const [view, setView] = useState<View>("brief");
  const [config, setConfigState] = useState<ProjectConfig>(project.startConfig);
  const [app, setAppState] = useState(project.starter);
  const [passed, setPassed] = useState<Set<string>>(new Set());
  const [build, setBuild] = useState<{ ok: boolean; text: string } | null>(null);
  const [saved, setSaved] = useState<{ app: string; config: ProjectConfig } | null>(null);
  const passedRef = useRef(passed);
  const appRef = useRef(app);
  const configRef = useRef(config);
  const runRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    const p = loadProgress()[key];
    if (p?.code) { setAppState(p.code); appRef.current = p.code; }
    if (p?.config) { setConfigState(p.config as ProjectConfig); configRef.current = p.config as ProjectConfig; }
    if (p?.passed) { const s = new Set(p.passed); setPassed(s); passedRef.current = s; }
  }, [key]);

  const setApp = (v: string) => { setAppState(v); appRef.current = v; setBuild(null); saveLesson(key, { code: v }); };
  const setConfig = (c: ProjectConfig) => { setConfigState(c); configRef.current = c; setBuild(null); saveLesson(key, { config: c }); };
  const prelude = useMemo(() => generateInit(config, app), [config, app]);
  const preludeLines = prelude.split("\n").length;

  const onFrame = useCallback((r: Runner) => {
    if (r.state === "idle") return;
    const p = passedRef.current;
    let changed = false;
    for (const c of project.checks) {
      if (!p.has(c.id) && c.test(r, appRef.current, p, configRef.current)) { p.add(c.id); changed = true; }
    }
    if (changed) {
      const s = new Set(p);
      passedRef.current = s;
      setPassed(s);
      saveLesson(key, { passed: [...s], done: project.checks.every((c) => s.has(c.id)) });
    }
  }, [project, key]);

  const explain = (msg: string) => {
    const m = /Function '(\w+)' is not defined/.exec(msg);
    if (m && PROVIDER[m[1]]) return `${msg}. ${m[1]}() comes from the generated init.c: switch on ${PROVIDER[m[1]]} under Configure.`;
    return msg;
  };

  const doBuild = () => {
    const errors = checkConfig(config).filter((i) => i.level === "error");
    if (errors.length) { setBuild({ ok: false, text: `Configuration: ${errors[0].text}` }); return false; }
    try {
      Runtime.compile(`${prelude}\n${app}`);
      setBuild({ ok: true, text: `Build OK: init.c ${preludeLines} lines + app.c ${app.split("\n").length} lines.` });
      return true;
    } catch (err) {
      const e = err as Error & { line?: number };
      const where = e.line ? (e.line > preludeLines ? ` (app.c line ${e.line - preludeLines})` : ` (init.c line ${e.line})`) : "";
      setBuild({ ok: false, text: `Build failed${where}: ${explain(e.message)}` });
      return false;
    }
  };

  const deploy = async () => {
    if (!doBuild()) return;
    if (bridge.status !== "connected") await bridge.connect();
    if (bridge.status !== "connected") { setBuild({ ok: false, text: "Could not connect to the board. Set it up on the Real board page first." }); return; }
    if (bridge.plain || bridge.monitor) { setBuild({ ok: false, text: "The board is running a program you flashed, not the bridge firmware, so Deploy can't drive it. Use ⚡ Flash to board instead, or flash the bridge firmware on the Real board page." }); return; }
    bridge.setTarget("board");
    setTimeout(() => runRef.current?.(), 150);
  };

  const loadSolution = () => {
    if (!window.confirm("Replace your configuration and app.c with the solution? You can restore yours afterwards.")) return;
    setSaved({ app: appRef.current, config: configRef.current });
    setConfig(structuredClone(project.solutionConfig));
    setApp(project.solution);
  };

  const extras = PROJECT_EXTRAS[project.slug];
  const tryExample = (code: string, what: string) => {
    if (!window.confirm(`Replace your configuration and app.c with the ${what}? You can restore yours afterwards.`)) return;
    setSaved({ app: appRef.current, config: configRef.current });
    setConfig(structuredClone(project.solutionConfig));
    setApp(code);
    setView("code");
  };
  const done = project.checks.every((c) => passed.has(c.id));
  const idx = PROJECTS.indexOf(project);

  return (
    <div className="lesson">
      <div className="lesson-head">
        <div className="crumbs small muted"><Link href="/advanced/">Advanced</Link> / {project.track}</div>
        <h1>{project.title}</h1>
        <p className="lead">{project.goal}</p>
        <div className="view-tabs">
          {([["brief", "The brief"], ...(extras ? [["examples", "Worked examples"]] : []), ["configure", "Configure"], ["code", "Code, build and run"]] as [View, string][]).map(([id, label], i) => (
            <button key={id} className={view === id ? "tab active" : "tab"} onClick={() => setView(id)}>{i + 1}. {label}</button>
          ))}
        </div>
      </div>

      {view === "brief" && (
        <div className="brief">
          <p>{project.summary}</p>
          <p className="muted">{project.realWorld}</p>
          <div className="flow small">
            <span className="badge">Configure</span><span className="arrow">→</span>
            <span className="badge">Write app.c</span><span className="arrow">→</span>
            <span className="badge">Build</span><span className="arrow">→</span>
            <span className="badge">Simulate</span><span className="arrow">→</span>
            <span className="badge">Deploy to board</span>
          </div>
          {THEORY[project.slug] && (
            <>
              <h2>Understand it first</h2>
              <TheoryView theory={THEORY[project.slug]} />
            </>
          )}
          <h2>Configure</h2>
          <ul>{project.configure.map((t) => <li key={t}>{t}</li>)}</ul>
          <h2>Then write the logic</h2>
          <ol>{project.build.map((t) => <li key={t}>{t}</li>)}</ol>
          <p className="small muted">{project.onBoard}</p>
          <button className="primary" onClick={() => setView("configure")}>Start configuring</button>
        </div>
      )}

      {view === "examples" && extras && (
        <>
          <p className="small muted">These run with the project&apos;s finished configuration, so opening one also sets the configuration for you.</p>
          <StmExamplesView extras={extras} onTry={tryExample} />
          <button className="primary" onClick={() => setView("configure")}>Next: configure your own</button>
        </>
      )}

      {view === "configure" && (
        <div className="two-col">
          <Configurator config={config} onChange={setConfig} />
          <div>
            <h3>What your app.c gets</h3>
            <table className="api mono">
              <tbody>{apiFor(config).map((a) => <tr key={a.sig}><td>{a.sig}</td><td className="muted">{a.desc}</td></tr>)}</tbody>
            </table>
            <p className="small muted">The register code behind each setting is in init.c on the next tab. It updates as you change the form.</p>
            <button className="primary" onClick={() => setView("code")}>Next: write the logic</button>
          </div>
        </div>
      )}

      {view === "code" && (
        <Workbench
          flashName={project.slug}
          code={app}
          setCode={setApp}
          prelude={prelude}
          runRef={runRef}
          onFrame={onFrame}
          helper={{ goal: project.goal, steps: project.build.map((b, i) => ({ title: `Part ${i + 1}`, detail: b })) }}
          toolbarExtra={
            <>
              <button onClick={doBuild}>Build</button>
              <button onClick={deploy}>Deploy to board</button>
              <button onClick={loadSolution}>Load solution</button>
              {saved && <button onClick={() => { setConfig(saved.config); setApp(saved.app); setSaved(null); }}>Restore mine</button>}
            </>
          }
          side={
            <>
              {build && <div className={`note ${build.ok ? "info" : "error"} small`}>{build.text}</div>}
              <div className="checks">
                <h3>Checks {done && <span className="badge ok">Project complete</span>}</h3>
                <p className="small muted">{project.tryIt}</p>
                <ul>
                  {project.checks.map((c) => (
                    <li key={c.id} className={passed.has(c.id) ? "check ok" : "check"}>{passed.has(c.id) ? "✓" : "○"} {c.label}</li>
                  ))}
                </ul>
              </div>
              <details className="api-box">
                <summary className="small">Functions from init.c</summary>
                <table className="api mono"><tbody>{apiFor(config).map((a) => <tr key={a.sig}><td>{a.sig}</td><td className="muted">{a.desc}</td></tr>)}</tbody></table>
              </details>
            </>
          }
        />
      )}

      <div className="lesson-nav">
        {idx > 0 ? <Link href={`/advanced/${PROJECTS[idx - 1].slug}/`}>← {PROJECTS[idx - 1].title}</Link> : <span />}
        {idx < PROJECTS.length - 1 ? <Link href={`/advanced/${PROJECTS[idx + 1].slug}/`}>{PROJECTS[idx + 1].title} →</Link> : <span />}
      </div>
    </div>
  );
}
