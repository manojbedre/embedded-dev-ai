"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";

const KEY = "eda.notes.v1";
const WIN_KEY = "eda.notes.win.v1";

type Win = { x: number; y: number; w: number; h: number; mode: "normal" | "min" | "max"; faded: boolean };
const MIN_W = 280, MIN_H = 220;

function clampWin(w: Win): Win {
  const vw = window.innerWidth, vh = window.innerHeight;
  const width = Math.min(Math.max(w.w, MIN_W), vw - 16);
  const height = Math.min(Math.max(w.h, MIN_H), vh - 16);
  return { ...w, w: width, h: height, x: Math.min(Math.max(w.x, 8 - width + 120), vw - 120), y: Math.min(Math.max(w.y, 8), vh - 44) };
}
function defaultWin(): Win {
  const h = Math.min(540, window.innerHeight - 100);
  return { x: 20, y: window.innerHeight - h - 20, w: Math.min(380, window.innerWidth - 40), h, mode: "normal", faded: false };
}

export interface Note { id: string; title: string; body: string; page: string; pageTitle: string; updated: number }

function load(): Note[] {
  try { return JSON.parse(localStorage.getItem(KEY) || "[]"); } catch { return []; }
}

const nice = (t: number) => new Date(t).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
const pageName = () => document.title.split(" · ")[0] || location.pathname;

/** A small notepad on every page. Notes stay in this browser and remember which page they were written on. */
export function NotesPad() {
  const path = usePathname();
  const [open, setOpen] = useState(false);
  const [notes, setNotes] = useState<Note[]>([]);
  const [sel, setSel] = useState<string | null>(null);
  const [q, setQ] = useState("");
  const [onlyHere, setOnlyHere] = useState(false);
  const [confirmDel, setConfirmDel] = useState(false);
  const body = useRef<HTMLTextAreaElement>(null);
  const picked = useRef("");
  const [win, setWinState] = useState<Win | null>(null);
  const drag = useRef<{ kind: "move" | "size"; px: number; py: number; start: Win } | null>(null);

  const setWin = (w: Win) => { const c = clampWin(w); setWinState(c); localStorage.setItem(WIN_KEY, JSON.stringify(c)); };
  useEffect(() => {
    let w: Win | null = null;
    try { w = JSON.parse(localStorage.getItem(WIN_KEY) || "null"); } catch { /* use default */ }
    setWinState(clampWin(w ?? defaultWin()));
    const onResize = () => setWinState((cur) => (cur ? clampWin(cur) : cur));
    window.addEventListener("resize", onResize);
    return () => window.removeEventListener("resize", onResize);
  }, []);

  const startDrag = (kind: "move" | "size") => (e: React.PointerEvent) => {
    if (!win || win.mode === "max") return;
    if (kind === "move" && (e.target as HTMLElement).closest("button")) return;
    e.preventDefault();
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    drag.current = { kind, px: e.clientX, py: e.clientY, start: win };
  };
  const onDrag = (e: React.PointerEvent) => {
    const d = drag.current; if (!d) return;
    const dx = e.clientX - d.px, dy = e.clientY - d.py;
    const next = d.kind === "move" ? { ...d.start, x: d.start.x + dx, y: d.start.y + dy } : { ...d.start, w: d.start.w + dx, h: d.start.h + dy };
    setWinState(clampWin(next));
  };
  const endDrag = () => { if (drag.current && win) setWin(win); drag.current = null; };
  const setMode = (mode: Win["mode"]) => win && setWin({ ...win, mode: win.mode === mode ? "normal" : mode });

  useEffect(() => { setNotes(load()); }, []);
  useEffect(() => {
    const sync = (e: StorageEvent) => { if (e.key === KEY) setNotes(load()); };
    const reload = () => setNotes(load());
    window.addEventListener("storage", sync);
    window.addEventListener("eda-progress", reload);
    return () => { window.removeEventListener("storage", sync); window.removeEventListener("eda-progress", reload); };
  }, []);

  const save = (list: Note[]) => { setNotes(list); localStorage.setItem(KEY, JSON.stringify(list)); };
  const current = notes.find((n) => n.id === sel) ?? null;
  const update = (patch: Partial<Note>) => {
    if (!current) return;
    save(notes.map((n) => (n.id === current.id ? { ...n, ...patch, updated: Date.now() } : n)));
  };
  const create = (text = "") => {
    const n: Note = { id: Math.random().toString(36).slice(2, 10), title: "", body: text, page: path, pageTitle: pageName(), updated: Date.now() };
    save([n, ...notes]); setSel(n.id); setConfirmDel(false);
    setTimeout(() => { const el = body.current; if (el) { el.focus(); el.setSelectionRange(el.value.length, el.value.length); } }, 0);
  };
  const addSelection = () => {
    const t = picked.current.trim();
    if (!t) return;
    const quote = t.split("\n").map((l) => "> " + l).join("\n") + "\n\n";
    if (current) update({ body: (current.body ? current.body.replace(/\s*$/, "\n\n") : "") + quote });
    else create(quote);
  };
  const exportAll = () => {
    const md = notes.map((n) => `# ${n.title || "Untitled"}\n_${n.pageTitle} · ${nice(n.updated)}_\n\n${n.body}\n`).join("\n---\n\n");
    const a = document.createElement("a");
    a.href = URL.createObjectURL(new Blob([md], { type: "text/markdown" }));
    a.download = "embedded-dev-ai-notes.md";
    a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const list = useMemo(() => {
    const s = q.toLowerCase();
    return notes
      .filter((n) => !onlyHere || n.page === path)
      .filter((n) => !s || (n.title + "\n" + n.body).toLowerCase().includes(s))
      .sort((a, b) => b.updated - a.updated);
  }, [notes, q, onlyHere, path]);

  // Remember text the learner selected on the page, before the click on our button clears it.
  const remember = () => { picked.current = window.getSelection()?.toString() ?? ""; };

  if (!open) {
    return (
      <button className="notes-fab" onMouseDown={remember} onClick={() => setOpen(true)} title="Your notes">
        📝 Notes{notes.length ? ` (${notes.length})` : ""}
      </button>
    );
  }

  if (!win) return null;
  const style: React.CSSProperties = win.mode === "max"
    ? { left: 8, top: 8, width: "calc(100vw - 16px)", height: "calc(100vh - 16px)" }
    : { left: win.x, top: win.y, width: win.w, height: win.mode === "min" ? "auto" : win.h };

  return (
    <div className={`notes-dock ${win.mode} ${win.faded ? "faded" : ""}`} role="dialog" aria-label="Notes" style={style}>
      <div
        className="notes-head"
        onPointerDown={startDrag("move")}
        onPointerMove={onDrag}
        onPointerUp={endDrag}
        onPointerCancel={endDrag}
        onDoubleClick={(e) => { if (!(e.target as HTMLElement).closest("button")) setMode("max"); }}
        title="Drag to move · double-click to maximise"
      >
        <b>📝 My notes</b>
        {win.mode === "min" && current && <span className="small muted notes-where">{current.title || "Untitled"}</span>}
        <span className="notes-ctl">
          <button onClick={() => setWin({ ...win, faded: !win.faded })} aria-label="See-through" title={win.faded ? "Solid" : "See-through (read the lesson behind it)"}>👁</button>
          <button onClick={() => setMode("min")} aria-label={win.mode === "min" ? "Restore" : "Minimise"} title={win.mode === "min" ? "Restore" : "Minimise"}>{win.mode === "min" ? "▢" : "—"}</button>
          <button onClick={() => setMode("max")} aria-label={win.mode === "max" ? "Restore size" : "Maximise"} title={win.mode === "max" ? "Restore size" : "Maximise"}>{win.mode === "max" ? "❐" : "□"}</button>
          <button onClick={() => setOpen(false)} aria-label="Close notes" title="Close (notes are kept)">✕</button>
        </span>
      </div>
      {win.mode !== "min" && <>
      {current ? (
        <div className="notes-edit">
          <div className="notes-bar">
            <button onClick={() => { setSel(null); setConfirmDel(false); }}>← All notes</button>
            <span className="small muted notes-where" title={current.page}>from {current.pageTitle}</span>
          </div>
          <input className="notes-title" placeholder="Title (e.g. chmod numbers)" value={current.title} onChange={(e) => update({ title: e.target.value })} />
          <textarea ref={body} className="notes-body" placeholder="Write anything you want to remember…" value={current.body} onChange={(e) => update({ body: e.target.value })} />
          <div className="notes-bar">
            <button onMouseDown={remember} onClick={addSelection} title="Select text on the page first">+ Add selected text</button>
            <span className="small muted">saved {nice(current.updated)}</span>
            {confirmDel
              ? <button className="danger" onClick={() => { const gone: string[] = JSON.parse(localStorage.getItem("eda.notes.deleted.v1") ?? "[]"); localStorage.setItem("eda.notes.deleted.v1", JSON.stringify([...gone, current.id])); save(notes.filter((n) => n.id !== current.id)); setSel(null); setConfirmDel(false); }}>Really delete?</button>
              : <button onClick={() => setConfirmDel(true)}>Delete</button>}
          </div>
        </div>
      ) : (
        <div className="notes-list-wrap">
          <div className="notes-bar">
            <button className="primary" onClick={() => create()}>+ New note</button>
            <button onMouseDown={remember} onClick={addSelection} title="Select text on the page first">+ From selection</button>
            <button onClick={exportAll} disabled={!notes.length}>Export</button>
          </div>
          <input className="notes-search" placeholder="Search notes" value={q} onChange={(e) => setQ(e.target.value)} />
          <label className="small muted notes-here"><input type="checkbox" checked={onlyHere} onChange={(e) => setOnlyHere(e.target.checked)} /> Only notes from this page</label>
          <ul className="notes-list">
            {list.map((n) => (
              <li key={n.id}>
                <button onClick={() => { setSel(n.id); setConfirmDel(false); }}>
                  <b>{n.title || n.body.split("\n").find((l) => l.trim())?.replace(/^>\s*/, "").slice(0, 50) || "Untitled"}</b>
                  <span className="small muted">{n.pageTitle} · {nice(n.updated)}</span>
                </button>
              </li>
            ))}
            {!list.length && <li className="small muted notes-empty">{notes.length ? "No notes match." : "No notes yet. Tip: select text in a lesson, then press “+ From selection” to save it."}</li>}
          </ul>
        </div>
      )}
      {win.mode === "normal" && (
        <div className="notes-grip" onPointerDown={startDrag("size")} onPointerMove={onDrag} onPointerUp={endDrag} onPointerCancel={endDrag} title="Drag to resize" aria-hidden />
      )}
      </>}
    </div>
  );
}
