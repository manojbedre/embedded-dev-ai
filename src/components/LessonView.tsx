"use client";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { DOCS, LESSONS, type Lesson } from "@/content/lessons";
import type { Runner } from "@/sim/runtime";
import { loadProgress, saveLesson } from "@/lib/progress";
import { CodeEditor, Workbench } from "./Workbench";
import { HelpPanel, type HelpMode } from "./HelpPanel";
import { TheoryView } from "./TheoryView";
import { StmExamplesView } from "./StmExamplesView";
import { STM_EXTRAS } from "@/content/stmExamples";
import { THEORY } from "@/content/theory";
import { RTOS_EXTRAS, RTOS_LESSONS, RTOS_THEORY } from "@/content/rtosLessons";
import { RtosPanel } from "./RtosPanel";
import { DEBUG_EXTRAS, DEBUG_LESSONS, DEBUG_THEORY } from "@/content/debugLessons";

type View = "theory" | "examples" | "learn" | "compare" | "practice";

export function LessonView({ slug }: { slug: string }) {
  const isRtos = RTOS_LESSONS.some((l) => l.slug === slug);
  const isDebug = DEBUG_LESSONS.some((l) => l.slug === slug);
  const list = isRtos ? RTOS_LESSONS : isDebug ? DEBUG_LESSONS : LESSONS;
  const base = isRtos ? "/rtos/" : isDebug ? "/debug/" : "/learn/";
  const lesson = list.find((l) => l.slug === slug)!;
  const idx = list.indexOf(lesson);
  const theory = isRtos ? RTOS_THEORY[slug] : isDebug ? DEBUG_THEORY[slug] : THEORY[slug];
  const extras = isRtos ? RTOS_EXTRAS[slug] : isDebug ? DEBUG_EXTRAS[slug] : STM_EXTRAS[slug];
  const [view, setView] = useState<View>(theory ? "theory" : "learn");
  const [code, setCodeState] = useState(lesson.starter);
  const [passed, setPassed] = useState<Set<string>>(new Set());
  const passedRef = useRef(passed);
  const codeRef = useRef(code);
  const runnerRef = useRef<Runner | null>(null);
  const [help, setHelp] = useState<HelpMode>(null);
  const [saved, setSaved] = useState<string | null>(null);

  /** Replace the editor contents but keep the learner's code so it can be restored. */
  const replaceCode = (next: string, what: string) => {
    if (!window.confirm(`Replace your code with the ${what}? You can restore your code afterwards.`)) return;
    if (codeRef.current !== next) setSaved(codeRef.current);
    setCode(next);
  };

  useEffect(() => {
    const saved = loadProgress()[slug];
    if (saved?.code) { setCodeState(saved.code); codeRef.current = saved.code; }
    if (saved?.passed) { const s = new Set(saved.passed); setPassed(s); passedRef.current = s; }
  }, [slug]);

  const setCode = (v: string) => {
    setCodeState(v);
    codeRef.current = v;
    saveLesson(slug, { code: v });
  };

  const onFrame = useCallback((r: Runner) => {
    runnerRef.current = r;
    if (r.state === "idle") return;
    const p = passedRef.current;
    let changed = false;
    for (const c of lesson.checks) {
      if (!p.has(c.id) && c.test(r, codeRef.current, p)) { p.add(c.id); changed = true; }
    }
    if (changed) {
      const s = new Set(p);
      passedRef.current = s;
      setPassed(s);
      saveLesson(slug, { passed: [...s], done: lesson.checks.every((c) => s.has(c.id)) });
    }
  }, [lesson, slug]);

  const done = lesson.checks.every((c) => passed.has(c.id));
  const tabs: { id: View; label: string }[] = [
    ...(theory ? [{ id: "theory" as View, label: "Understand it" }] : []),
    ...(extras ? [{ id: "examples" as View, label: "Worked examples" }] : []),
    { id: "learn", label: "Quick steps" },
    { id: "compare", label: isRtos ? "FreeRTOS vs CubeIDE" : isDebug ? "In STM32CubeIDE and gdb" : "HAL vs registers" },
    { id: "practice", label: "Try it on the board" },
  ];

  return (
    <div className="lesson">
      <div className="lesson-head">
        <div className="crumbs small muted">
          <Link href={base}>{isRtos ? "FreeRTOS" : isDebug ? "Debugging" : "Learn"}</Link> / {lesson.level} / {lesson.track}
        </div>
        <h1>{lesson.title}</h1>
        <p className="lead">{lesson.goal}</p>
        <div className="view-tabs">
          {tabs.map((t, i) => (
            <button key={t.id} className={view === t.id ? "tab active" : "tab"} onClick={() => setView(t.id)}>{i + 1}. {t.label}</button>
          ))}
        </div>
      </div>

      {view === "theory" && theory && (
        <>
          <TheoryView theory={theory} />
          <div className="lesson-nav"><button className="primary" onClick={() => setView(extras ? "examples" : "learn")}>{extras ? "Next: worked examples →" : "Next: the quick steps →"}</button></div>
        </>
      )}
      {view === "examples" && extras && (
        <>
          <StmExamplesView extras={extras} onTry={(c, what) => { replaceCode(c, what); setView("practice"); }} />
          <div className="lesson-nav"><button className="primary" onClick={() => setView("learn")}>Next: the quick steps →</button></div>
        </>
      )}
      {view === "learn" && <Steps lesson={lesson} onPractice={() => setView("practice")} />}
      {view === "compare" && <Compare lesson={lesson} rtos={isRtos} debug={isDebug} />}
      {view === "practice" && (
        <Workbench
          flashName={lesson.slug}
          code={code}
          setCode={setCode}
          onFrame={onFrame}
          helper={{ steps: lesson.steps, mapping: lesson.mapping, goal: lesson.goal }}
          toolbarExtra={
            <>
              <button onClick={() => setHelp(help === "hint" ? null : "hint")}>Hint</button>
              <button onClick={() => setHelp(help === "compare" ? null : "compare")}>Compare with solution</button>
              {!isRtos && <button onClick={() => replaceCode(lesson.hal, "HAL version")}>Load HAL version</button>}
              <button onClick={() => replaceCode(lesson.starter, "starter code")}>Start over</button>
              {saved !== null && (
                <button onClick={() => { setCode(saved); setSaved(null); }}>Restore my code</button>
              )}
            </>
          }
          side={
            <>
              {isRtos && <RtosPanel runner={() => runnerRef.current} />}
              <HelpPanel
                lesson={lesson}
                code={code}
                mode={help}
                setMode={setHelp}
                onUseSolution={() => replaceCode(lesson.solution, "full solution")}
              />
              <div className="checks">
                <h3>Checks {done && <span className="badge ok">Lesson complete</span>}</h3>
                {lesson.checks.map((c) => (
                  <div key={c.id} className={passed.has(c.id) ? "check ok" : "check"}>
                    <span>{passed.has(c.id) ? "✓" : "○"}</span> {c.label}
                  </div>
                ))}
                {done && <p className="small"><b>Try next:</b> {lesson.tryNext}</p>}
              </div>
            </>
          }
        />
      )}

      <div className="lesson-nav">
        {idx > 0 ? <Link href={`${base}${list[idx - 1].slug}/`}>← {list[idx - 1].title}</Link> : <span />}
        {idx < list.length - 1 && <Link href={`${base}${list[idx + 1].slug}/`}>{list[idx + 1].title} →</Link>}
      </div>
    </div>
  );
}

function Steps({ lesson, onPractice }: { lesson: Lesson; onPractice: () => void }) {
  return (
    <div className="steps-view">
      <div className="callout">
        <b>Where this is used:</b> {lesson.realWorld}
      </div>
      <ol className="steps">
        {lesson.steps.map((s, i) => (
          <li key={i}>
            <h3>{s.title}</h3>
            <p>{s.detail}</p>
            {s.code && <pre className="mono code">{s.code}</pre>}
            {s.ref && (
              <p className="ref small">
                Read more: <a href={DOCS[s.ref.doc].url} target="_blank" rel="noreferrer">{s.ref.doc}</a>, section “{s.ref.section}”
              </p>
            )}
          </li>
        ))}
      </ol>
      <button className="primary" onClick={onPractice}>Try it on the board →</button>
    </div>
  );
}

function Compare({ lesson, rtos, debug }: { lesson: Lesson; rtos?: boolean; debug?: boolean }) {
  return (
    <div className="compare">
      <p className="muted">{rtos
        ? "STM32CubeIDE wraps FreeRTOS in CMSIS-RTOS v2 (the osXxx functions). Same kernel underneath: here is how the names map, so you can use either on your board."
        : debug
          ? "Everything here works the same way on your real NUCLEO-F767ZI with STM32CubeIDE or gdb, over the ST-LINK's SWD link. This is how the buttons and registers map."
          : "Each HAL call is a few register writes. Load the HAL version in “Try it” and open the Registers tab to watch them happen."}</p>
      <table className="map">
        <thead><tr><th>{rtos ? "CMSIS-RTOS v2 (CubeIDE)" : debug ? "STM32CubeIDE / gdb / register" : "HAL"}</th><th>{rtos ? "FreeRTOS" : debug ? "Here and what it means" : "What it does to the registers"}</th></tr></thead>
        <tbody>
          {lesson.mapping.map((m, i) => (
            <tr key={i}><td><pre className="mono">{m.hal}</pre></td><td><pre className="mono">{m.registers}</pre></td></tr>
          ))}
        </tbody>
      </table>
      <div className="side-by-side">
        <div>
          <h3>{rtos ? "CubeIDE (CMSIS-RTOS v2) version" : debug ? "On the real board (CubeIDE / gdb)" : "HAL version"}</h3>
          <CodeEditor value={lesson.hal} readOnly />
        </div>
        <div>
          <h3>{rtos ? "FreeRTOS version" : debug ? "This lesson's solution" : "Register version"}</h3>
          <CodeEditor value={lesson.solution} readOnly />
        </div>
      </div>
    </div>
  );
}
