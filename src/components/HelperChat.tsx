"use client";
import { useEffect, useRef, useState } from "react";
import type { Runner } from "@/sim/runtime";
import { answer, noticeKey, noticeText, type HelperContext } from "@/lib/helper";
import { askTutor, loadSettings, type TutorSettings } from "@/lib/tutor";

interface Msg { role: "user" | "helper"; text: string; auto?: boolean }

const SUGGESTIONS = ["Why isn't it working?", "Hint", "What is MODER?", "Explain line 5"];

/**
 * A chat dock that stays open while you code. Answers come from the built-in helper,
 * which is free and offline. If you added your own API key in Settings, you can ask Claude instead.
 */
export function HelperChat({ runner, ctx }: { runner: Runner; ctx: Omit<HelperContext, "runner"> }) {
  const [open, setOpen] = useState(false);
  const [msgs, setMsgs] = useState<Msg[]>([
    { role: "helper", text: "Hi! I'm the built-in helper. I'm free and work offline: I read your code and the simulated chip while it runs. Ask me anything below, and I'll also speak up when I notice a problem." },
  ]);
  const [input, setInput] = useState("");
  const [unread, setUnread] = useState(0);
  const [settings, setSettings] = useState<TutorSettings | null>(null);
  const [useClaude, setUseClaude] = useState(false);
  const [busy, setBusy] = useState(false);
  const seen = useRef(new Set<string>());
  const lastNow = useRef(0);
  const scroller = useRef<HTMLDivElement>(null);
  const ctxRef = useRef(ctx);
  ctxRef.current = ctx;

  useEffect(() => setSettings(loadSettings()), []);
  useEffect(() => { scroller.current?.scrollTo({ top: 1e9 }); }, [msgs, open]);

  // Speak up when the program hits an error or the simulator raises a new warning.
  useEffect(() => {
    if (runner.mcu.now < lastNow.current) seen.current.clear(); // a new run started
    lastNow.current = runner.mcu.now;
    const fresh = noticeKey(runner).filter((k) => !seen.current.has(k));
    if (!fresh.length) return;
    for (const k of fresh) seen.current.add(k);
    const texts = fresh.map((k) => noticeText(runner, k, ctx.preludeLines)).filter(Boolean).slice(0, 3);
    if (!texts.length) return;
    setMsgs((m) => [...m, ...texts.map((t) => ({ role: "helper" as const, text: t, auto: true }))]);
    if (!open) setUnread((u) => u + texts.length);
  });

  const ask = async (q: string) => {
    q = q.trim();
    if (!q || busy) return;
    setInput("");
    const withQ: Msg[] = [...msgs, { role: "user", text: q }];
    setMsgs(withQ);
    if (!(useClaude && settings?.apiKey)) {
      setMsgs([...withQ, { role: "helper", text: answer(q, { ...ctxRef.current, runner }) }]);
      return;
    }
    setBusy(true);
    let acc = "";
    try {
      const r = runner;
      const notes = [r.error, ...r.mcu.notes.map((n) => n.text)].filter(Boolean).join("\n");
      await askTutor({
        settings,
        history: withQ.filter((m) => !m.auto).map((m) => ({ role: m.role === "user" ? "user" : "assistant", content: m.text })),
        context: `${ctx.goal ? `Goal: ${ctx.goal}\n` : ""}Learner's code:\n\`\`\`c\n${ctx.code}\n\`\`\`\nSimulator messages:\n${notes || "(none)"}`,
        onText: (t) => { acc += t; setMsgs([...withQ, { role: "helper", text: acc }]); },
      });
    } catch (e) {
      setMsgs([...withQ, { role: "helper", text: `Claude could not answer (${(e as Error).message}). Here is the built-in answer instead:\n\n${answer(q, { ...ctxRef.current, runner })}` }]);
    } finally {
      setBusy(false);
    }
  };

  if (!open) {
    return (
      <button className="helper-fab" onClick={() => { setOpen(true); setUnread(0); }} aria-label="Open the helper chat">
        💬 Helper{unread > 0 && <span className="helper-badge">{unread}</span>}
      </button>
    );
  }

  return (
    <div className="helper-dock" role="dialog" aria-label="Helper chat">
      <div className="helper-head">
        <b>Helper</b>
        <span className="small muted">free · offline</span>
        <button className="chip" onClick={() => setOpen(false)} aria-label="Minimise">—</button>
      </div>
      <div className="helper-msgs" ref={scroller}>
        {msgs.map((m, i) => <div key={i} className={`hmsg ${m.role}${m.auto ? " auto" : ""}`}>{m.text || "…"}</div>)}
      </div>
      <div className="helper-suggest">
        {SUGGESTIONS.map((s) => <button key={s} className="chip" onClick={() => ask(s)}>{s}</button>)}
      </div>
      <div className="term-in">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") ask(input); }}
          placeholder="Ask while you code…"
          disabled={busy}
        />
        <button onClick={() => ask(input)} disabled={busy}>Ask</button>
      </div>
      {settings?.apiKey && (
        <label className="small muted helper-claude">
          <input type="checkbox" checked={useClaude} onChange={(e) => setUseClaude(e.target.checked)} /> Ask Claude instead (uses your API key and its tokens)
        </label>
      )}
    </div>
  );
}
