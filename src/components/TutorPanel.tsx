"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { askTutor, loadSettings, type ChatTurn, type TutorSettings } from "@/lib/tutor";

export function TutorPanel({ getContext }: { getContext: () => string }) {
  const [settings, setSettings] = useState<TutorSettings | null>(null);
  const [history, setHistory] = useState<ChatTurn[]>([]);
  const [input, setInput] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => setSettings(loadSettings()), []);

  if (!settings) return null;
  if (!settings.apiKey) {
    return (
      <div className="tutor">
        <h3>AI tutor</h3>
        <p className="muted">
          Add your own Anthropic API key in <Link href="/settings/">Settings</Link> to ask the tutor about your code.
          Everything else on the site works without it.
        </p>
      </div>
    );
  }

  const send = async () => {
    const q = input.trim();
    if (!q || busy) return;
    const next: ChatTurn[] = [...history, { role: "user", content: q }];
    setHistory([...next, { role: "assistant", content: "" }]);
    setInput("");
    setBusy(true);
    setError(null);
    let acc = "";
    try {
      await askTutor({
        settings,
        history: next,
        context: getContext(),
        onText: (t) => {
          acc += t;
          setHistory([...next, { role: "assistant", content: acc }]);
        },
      });
    } catch (e) {
      setError((e as Error).message);
      setHistory(next);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="tutor">
      <h3>AI tutor</h3>
      <div className="chat">
        {history.map((m, i) => (
          <div key={i} className={`msg ${m.role}`}>{m.content || (busy ? "Thinking…" : "")}</div>
        ))}
        {!history.length && (
          <div className="muted small">
            Ask anything: “Why doesn’t my LED turn on?”, “What does MODER do?”, “Explain the HAL version line by line.”
            The tutor sees your code and the simulator’s messages.
          </div>
        )}
      </div>
      {error && <div className="note error">{error}</div>}
      <div className="term-in">
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          onKeyDown={(e) => { if (e.key === "Enter") send(); }}
          placeholder="Ask the tutor…"
          disabled={busy}
        />
        <button onClick={send} disabled={busy}>Ask</button>
      </div>
    </div>
  );
}
