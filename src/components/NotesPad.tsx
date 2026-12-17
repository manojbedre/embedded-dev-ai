"use client";
import { useEffect, useMemo, useRef, useState } from "react";
import { usePathname } from "next/navigation";

const KEY = "eda.notes.v1";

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

  useEffect(() => { setNotes(load()); }, []);
  useEffect(() => {
    const sync = (e: StorageEvent) => { if (e.key === KEY) setNotes(load()); };
    window.addEventListener("storage", sync);
    return () => window.removeEventListener("storage", sync);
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

  return (
    <div className="notes-dock" role="dialog" aria-label="Notes">
      <div className="notes-head">
        <b>📝 My notes</b>
        <span className="small muted">saved in this browser</span>
        <button className="notes-x" onClick={() => setOpen(false)} aria-label="Close notes">✕</button>
      </div>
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
              ? <button className="danger" onClick={() => { save(notes.filter((n) => n.id !== current.id)); setSel(null); setConfirmDel(false); }}>Really delete?</button>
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
    </div>
  );
}
