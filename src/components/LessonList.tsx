"use client";
import Link from "next/link";
import { LESSONS } from "@/content/lessons";
import { RTOS_LESSONS } from "@/content/rtosLessons";
import { DEBUG_LESSONS } from "@/content/debugLessons";
import { useProgress } from "@/lib/progress";

export function LessonList({ track = "beginner" }: { track?: "beginner" | "rtos" | "debug" }) {
  const lessons = track === "rtos" ? RTOS_LESSONS : track === "debug" ? DEBUG_LESSONS : LESSONS;
  const base = track === "rtos" ? "/rtos/" : track === "debug" ? "/debug/" : "/learn/";
  const progress = useProgress();
  const done = lessons.filter((l) => progress[l.slug]?.done).length;
  return (
    <>
      <div className="progress-bar"><div style={{ width: `${(done / lessons.length) * 100}%` }} /></div>
      <p className="small muted">{done} of {lessons.length} lessons complete. Progress is saved in this browser.</p>
      <ol className="lesson-list">
        {lessons.map((l) => {
          const p = progress[l.slug];
          return (
            <li key={l.slug} className={p?.done ? "done" : ""}>
              <Link href={`${base}${l.slug}/`}>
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
