"use client";
import Link from "next/link";
import { LINUX_LESSONS } from "@/linux/lessons";
import { useProgress } from "@/lib/progress";

export function LinuxLessonList() {
  const progress = useProgress();
  const done = LINUX_LESSONS.filter((l) => progress[`linux/${l.slug}`]?.done).length;
  return (
    <>
      <div className="progress-bar"><div style={{ width: `${(done / LINUX_LESSONS.length) * 100}%` }} /></div>
      <p className="small muted">{done} of {LINUX_LESSONS.length} lessons complete. Progress is saved in this browser.</p>
      {(["Basic Linux", "Shell scripting", "How Linux works", "Programming the board", "Networking", "Professional workflow", "Kernel and drivers", "Building Linux images"] as const).map((track) => (
      <section key={track}>
      <h2 className="track-title">{track}</h2>
      <ol className="lesson-list">
        {LINUX_LESSONS.filter((l) => (l.track ?? "Basic Linux") === track).map((l) => {
          const p = progress[`linux/${l.slug}`];
          return (
            <li key={l.slug} className={p?.done ? "done" : ""}>
              <Link href={`/linux/${l.slug}/`}>
                <div className="ll-top">
                  <span className="badge">{track}</span>
                  <span className="small muted">{l.tasks.length} tasks</span>
                  {l.hardware && <span className="badge">LED + button</span>}
                  {l.interview && <span className="badge">{l.interview.length} interview Qs</span>}
                  {p?.done && <span className="badge ok">Complete</span>}
                </div>
                <h3>{l.title}</h3>
                <p className="muted">{l.goal}</p>
              </Link>
            </li>
          );
        })}
      </ol>
      </section>
      ))}
    </>
  );
}
