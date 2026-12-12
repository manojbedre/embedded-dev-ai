"use client";
import Link from "next/link";
import { PROJECTS } from "@/advanced/projects";
import { useProgress } from "@/lib/progress";

export function ProjectList() {
  const progress = useProgress();
  const done = PROJECTS.filter((p) => progress[`adv/${p.slug}`]?.done).length;
  return (
    <>
      <div className="progress-bar"><div style={{ width: `${(done / PROJECTS.length) * 100}%` }} /></div>
      <p className="small muted">{done} of {PROJECTS.length} projects complete. More are coming: clock tree and PLL, DMA, and timer input capture.</p>
      <ol className="lesson-list">
        {PROJECTS.map((p) => {
          const pr = progress[`adv/${p.slug}`];
          return (
            <li key={p.slug} className={pr?.done ? "done" : ""}>
              <Link href={`/advanced/${p.slug}/`}>
                <div className="ll-top">
                  <span className="badge">{p.track}</span>
                  <span className="small muted">{p.minutes} min</span>
                  {pr?.done && <span className="badge ok">Complete</span>}
                </div>
                <h3>{p.title}</h3>
                <p className="muted">{p.summary}</p>
              </Link>
            </li>
          );
        })}
      </ol>
    </>
  );
}
