"use client";
import Link from "next/link";
import { LESSONS } from "@/content/lessons";
import { useProgress } from "@/lib/progress";

export function LessonList() {
  const progress = useProgress();
  const done = LESSONS.filter((l) => progress[l.slug]?.done).length;
  return (
    <>
      <div className="progress-bar"><div style={{ width: `${(done / LESSONS.length) * 100}%` }} /></div>
      <p className="small muted">{done} of {LESSONS.length} lessons complete. Progress is saved in this browser.</p>
      <ol className="lesson-list">
        {LESSONS.map((l) => {
          const p = progress[l.slug];
          return (
            <li key={l.slug} className={p?.done ? "done" : ""}>
              <Link href={`/learn/${l.slug}/`}>
                <div className="ll-top">
                  <span className="badge">{l.track}</span>
                  <span className="small muted">{l.minutes} min</span>
                  {p?.done && <span className="badge ok">Complete</span>}
                </div>
                <h3>{l.title}</h3>
                <p className="muted">{l.summary}</p>
              </Link>
            </li>
          );
        })}
      </ol>
    </>
  );
}
