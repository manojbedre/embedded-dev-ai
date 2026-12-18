"use client";
import { useEffect, useState } from "react";
import { MODELS, loadSettings, saveSettings, type TutorSettings } from "@/lib/tutor";

export function SettingsForm() {
  const [s, setS] = useState<TutorSettings | null>(null);
  const [saved, setSaved] = useState(false);
  useEffect(() => setS(loadSettings()), []);
  if (!s) return null;
  return (
    <form
      className="settings"
      onSubmit={(e) => { e.preventDefault(); saveSettings(s); setSaved(true); }}
    >
      <h2>Claude for deeper answers (optional)</h2>
      <p className="muted">
        The Helper chat is free and works without this. If you add your own Anthropic API key, the Helper can also ask Claude for
        longer explanations when you tick &quot;Ask Claude instead&quot;. The key is stored only in this browser and sent only to Anthropic&apos;s API.
        Get a key from the Claude Console. Usage is billed to your account.
      </p>
      <label>
        API key
        <input type="password" value={s.apiKey} autoComplete="off" placeholder="sk-ant-..." onChange={(e) => { setS({ ...s, apiKey: e.target.value.trim() }); setSaved(false); }} />
      </label>
      <label>
        Model
        <select value={s.model} onChange={(e) => { setS({ ...s, model: e.target.value }); setSaved(false); }}>
          {MODELS.map((m) => <option key={m.id} value={m.id}>{m.label}</option>)}
        </select>
      </label>
      <div className="row">
        <button className="primary" type="submit">Save</button>
        <button type="button" onClick={() => { const n = { ...s, apiKey: "" }; setS(n); saveSettings(n); setSaved(true); }}>Remove key</button>
        {saved && <span className="badge ok">Saved</span>}
      </div>
      <h2>Your progress</h2>
      <p className="muted">Lesson progress and code are saved in this browser. Use the backup above to move them to another device.</p>
      <button type="button" onClick={() => { if (confirm("Delete all lesson progress and saved code?")) { localStorage.removeItem("eda.progress.v1"); localStorage.removeItem("eda.playground.v1"); } }}>
        Reset progress
      </button>
    </form>
  );
}
