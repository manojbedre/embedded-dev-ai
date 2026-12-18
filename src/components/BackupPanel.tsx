"use client";
import { useRef, useState } from "react";
import { applyUserData, collectUserData } from "@/lib/userData";

/** Save everything to a file, and load it on another device. */
export function BackupPanel() {
  const file = useRef<HTMLInputElement>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [mode, setMode] = useState<"merge" | "replace">("merge");

  const backup = () => {
    const data = collectUserData();
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([JSON.stringify(data, null, 1)], { type: "application/json" }));
    a.download = `embedded-dev-ai-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    const notes = Array.isArray(data.items["eda.notes.v1"]) ? (data.items["eda.notes.v1"] as unknown[]).length : 0;
    const done = Object.values((data.items["eda.progress.v1"] ?? {}) as Record<string, { done?: boolean }>).filter((p) => p.done).length;
    setMsg({ ok: true, text: `Saved a backup with ${notes} notes and ${done} finished lessons.` });
  };

  const restore = async (f: File) => {
    try {
      applyUserData(JSON.parse(await f.text()), mode);
      setMsg({ ok: true, text: "Restored. Reloading so every page picks it up…" });
      setTimeout(() => location.reload(), 900);
    } catch (e) {
      setMsg({ ok: false, text: (e as Error).message.includes("JSON") ? "That file couldn't be read. Pick the .json backup file." : (e as Error).message });
    }
  };

  return (
    <section className="backup">
      <h2>Backup and move to another device</h2>
      <p className="muted">Your notes, lesson progress, saved code and Pro machines live in this browser. Make a backup file here, then restore it on your other computer or browser. (Your API key, if you added one, is never included.)</p>
      <div className="row">
        <button className="primary" type="button" onClick={backup}>⬇ Download backup</button>
        <button type="button" onClick={() => file.current?.click()}>⬆ Restore from file…</button>
        <input ref={file} type="file" accept=".json,application/json" hidden onChange={(e) => { const f = e.target.files?.[0]; if (f) restore(f); e.target.value = ""; }} />
      </div>
      <div className="row small">
        <label><input type="radio" checked={mode === "merge"} onChange={() => setMode("merge")} /> Combine with what&apos;s here (keeps notes from both)</label>
        <label><input type="radio" checked={mode === "replace"} onChange={() => setMode("replace")} /> Replace what&apos;s here</label>
      </div>
      {msg && <p className={msg.ok ? "small ok-text" : "small err-text"}>{msg.text}</p>}
    </section>
  );
}
