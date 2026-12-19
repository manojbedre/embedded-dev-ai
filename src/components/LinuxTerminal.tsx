"use client";
import { useEffect, useRef, useState } from "react";
import { commandGroups, type Shell } from "@/linux/shell";

type Chunk = { text: string; kind: "out" | "err" | "cmd" };

/** A terminal for the simulated Linux shell: history, Tab completion, Ctrl+C. */
export function LinuxTerminal({ shell, onRan, typeRef, label, compact }: {
  shell: Shell;
  /** Called after each command finishes. */
  onRan?: () => void;
  /** Lets the page put a command into the input line ("Type it for me"). */
  typeRef?: React.MutableRefObject<((cmd: string) => void) | null>;
  /** A heading above the terminal, for lessons with two machines. */
  label?: string;
  /** Half height, so two terminals fit on one screen. */
  compact?: boolean;
}) {
  const [chunks, setChunks] = useState<Chunk[]>([
    { text: "Welcome to the Embedded Dev AI Linux lab. This is a practice Linux that runs in your browser.\nType help to see the commands, or follow the tasks on the right.\n\n", kind: "out" },
  ]);
  const [line, setLine] = useState("");
  const [busy, setBusy] = useState(false);
  const [prompt, setPrompt] = useState(() => shell.prompt());
  const histPos = useRef<number | null>(null);
  const pending = useRef<string[]>([]);
  const [more, setMore] = useState(false);
  const [edit, setEdit] = useState<{ path: string; text: string; done: (t: string | null) => void } | null>(null);
  const editBox = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    shell.editor = (path, text) => new Promise((done) => setEdit({ path, text, done }));
    return () => { shell.editor = null; };
  }, [shell]);
  useEffect(() => { if (edit) setTimeout(() => editBox.current?.focus(), 0); }, [edit]);
  const closeEditor = (save: boolean) => {
    if (!edit) return;
    edit.done(save ? editBox.current?.value ?? edit.text : null);
    setEdit(null);
    setTimeout(() => input.current?.focus(), 0);
  };
  const cancel = useRef(false);
  const input = useRef<HTMLInputElement>(null);
  const screen = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (typeRef) typeRef.current = (cmd) => {
      const groups = commandGroups(shell, cmd);
      queued.current = groups.slice(1);
      setLine(groups[0] ?? "");
      input.current?.focus();
    };
  }, [typeRef, shell]);

  useEffect(() => {
    const el = screen.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [chunks, busy]);

  const add = (text: string, kind: Chunk["kind"]) => {
    if (text.includes("\u001bc")) { setChunks([]); text = text.split("\u001bc").pop() ?? ""; if (!text) return; }
    setChunks((c) => {
      const last = c[c.length - 1];
      if (last && last.kind === kind && kind !== "cmd") return [...c.slice(0, -1), { text: last.text + text, kind }];
      return [...c, { text, kind }];
    });
  };

  /** The rest of an example the user asked us to type: each Enter fills in the next command. */
  const queued = useRef<string[]>([]);
  const submit = async () => {
    if (busy) return;
    const typed = line;
    setLine("");
    histPos.current = null;
    add((more ? "> " : prompt) + typed + "\n", "cmd");
    pending.current.push(typed);
    const cmd = pending.current.join("\n");
    if (shell.needsMore(cmd)) { setMore(true); return; }
    pending.current = [];
    setMore(false);
    cancel.current = false;
    setBusy(true);
    try {
      await shell.run(cmd, {
        out: (t) => add(t, "out"),
        err: (t) => add(t, "err"),
        cancelled: () => cancel.current,
      });
    } catch (e) {
      add(`bash: ${(e as Error).message}\n`, "err");
    }
    setBusy(false);
    setPrompt(shell.prompt());
    onRan?.();
    const next = queued.current.shift();
    if (next !== undefined) setLine(next);
    setTimeout(() => input.current?.focus(), 0);
  };

  const onKey = (e: React.KeyboardEvent<HTMLInputElement>) => {
    const hist = shell.sys.history;
    if (e.key === "Enter") { e.preventDefault(); submit(); }
    else if (e.key === "c" && e.ctrlKey) {
      e.preventDefault();
      if (busy) { cancel.current = true; add("^C\n", "err"); }
      else { add((more ? "> " : prompt) + line + "^C\n", "cmd"); setLine(""); pending.current = []; queued.current = []; setMore(false); }
    } else if (e.key === "l" && e.ctrlKey) { e.preventDefault(); setChunks([]); }
    else if (e.key === "ArrowUp") {
      e.preventDefault();
      if (!hist.length) return;
      const p = histPos.current === null ? hist.length - 1 : Math.max(0, histPos.current - 1);
      histPos.current = p; setLine(hist[p]);
    } else if (e.key === "ArrowDown") {
      e.preventDefault();
      if (histPos.current === null) return;
      const p = histPos.current + 1;
      if (p >= hist.length) { histPos.current = null; setLine(""); } else { histPos.current = p; setLine(hist[p]); }
    } else if (e.key === "Tab") {
      e.preventDefault();
      const opts = shell.complete(line);
      if (opts.length === 0) return;
      const head = line.slice(0, line.length - (line.split(/\s+/).pop() ?? "").length);
      if (opts.length === 1) { setLine(head + opts[0] + (opts[0].endsWith("/") ? "" : " ")); return; }
      let common = opts[0];
      for (const o of opts) while (!o.startsWith(common)) common = common.slice(0, -1);
      if (common.length > (line.split(/\s+/).pop() ?? "").length) setLine(head + common);
      else add(prompt + line + "\n" + opts.map((o) => o.split("/").filter(Boolean).pop() + (o.endsWith("/") ? "/" : "")).join("  ") + "\n", "out");
    }
  };

  return (
    <div className="lx-term-wrap">
    {edit && (
      <div className="lx-editor" role="dialog" aria-label={`Editing ${edit.path}`}>
        <div className="lx-ed-head"><b>nano</b> <span className="mono">{edit.path}</span><span className="small muted">Ctrl+S save and close · Esc close without saving · Tab inserts 2 spaces</span></div>
        <textarea
          ref={editBox}
          className="lx-ed-text"
          defaultValue={edit.text}
          spellCheck={false}
          onKeyDown={(e) => {
            if ((e.ctrlKey || e.metaKey) && (e.key === "s" || e.key === "o")) { e.preventDefault(); closeEditor(true); }
            else if (e.key === "Escape" || ((e.ctrlKey || e.metaKey) && e.key === "x")) { e.preventDefault(); closeEditor(false); }
            else if (e.key === "Tab") {
              e.preventDefault();
              const t = e.currentTarget, a = t.selectionStart;
              t.setRangeText("  ", a, t.selectionEnd, "end");
            }
          }}
        />
        <div className="lx-ed-bar">
          <button className="primary" onClick={() => closeEditor(true)}>Save and close</button>
          <button onClick={() => closeEditor(false)}>Close without saving</button>
        </div>
      </div>
    )}
    {label && <div className="lx-term-label">{label}</div>}
    <div className={compact ? "lx-term compact" : "lx-term"} ref={screen} onClick={() => { if (!window.getSelection()?.toString()) input.current?.focus(); }}>
      {chunks.map((c, i) => <span key={i} className={`lx-${c.kind}`}>{c.text}</span>)}
      <div className="lx-line">
        {!busy && <span className="lx-prompt">{more ? "> " : prompt}</span>}
        <input
          ref={input}
          className="lx-input"
          value={line}
          onChange={(e) => setLine(e.target.value)}
          onKeyDown={onKey}
          spellCheck={false}
          autoCapitalize="off"
          autoComplete="off"
          aria-label="Terminal input"
          placeholder={busy ? "running… (Ctrl+C stops it)" : ""}
        />
      </div>
    </div>
    </div>
  );
}
