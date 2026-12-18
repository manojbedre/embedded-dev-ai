// Everything a learner builds up (progress, notes, saved code, machines), gathered into one
// object so it can be backed up to a file now and synced to an account later.

/** Keys that are not learner data, or hold secrets that must never leave this browser. */
const SKIP = new Set(["eda.chunkReload", "eda.tutor.v1"]);

export interface UserData { app: "embedded-dev-ai"; version: 1; saved: number; items: Record<string, unknown> }

export function collectUserData(): UserData {
  const items: Record<string, unknown> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (!k.startsWith("eda.") || SKIP.has(k)) continue;
    const raw = localStorage.getItem(k);
    try { items[k] = JSON.parse(raw ?? "null"); } catch { items[k] = raw; }
  }
  return { app: "embedded-dev-ai", version: 1, saved: Date.now(), items };
}

type Note = { id: string; updated: number };
type Prog = Record<string, { done?: boolean } & Record<string, unknown>>;

/** Combine incoming data with what is here: notes by newest edit, lessons done anywhere stay done, other things take the incoming copy. */
export function mergeItems(here: Record<string, unknown>, incoming: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = { ...here };
  for (const [k, v] of Object.entries(incoming)) {
    if (SKIP.has(k) || !k.startsWith("eda.")) continue;
    if (k === "eda.notes.v1" && Array.isArray(v) && Array.isArray(here[k])) {
      const byId = new Map<string, Note>();
      for (const n of [...(here[k] as Note[]), ...(v as Note[])]) {
        const cur = byId.get(n.id);
        if (!cur || n.updated > cur.updated) byId.set(n.id, n);
      }
      out[k] = [...byId.values()];
    } else if (k === "eda.progress.v1" && v && typeof v === "object" && here[k] && typeof here[k] === "object") {
      const a = here[k] as Prog, b = v as Prog;
      const m: Prog = { ...a };
      for (const [slug, p] of Object.entries(b)) m[slug] = { ...a[slug], ...p, done: !!(a[slug]?.done || p.done) };
      out[k] = m;
    } else out[k] = v;
  }
  return out;
}

export function applyUserData(data: UserData, mode: "merge" | "replace") {
  if (data?.app !== "embedded-dev-ai" || !data.items) throw new Error("This file is not an Embedded Dev AI backup.");
  const here = collectUserData().items;
  const items = mode === "merge" ? mergeItems(here, data.items) : data.items;
  if (mode === "replace") for (const k of Object.keys(here)) localStorage.removeItem(k);
  for (const [k, v] of Object.entries(items)) {
    if (SKIP.has(k) || !k.startsWith("eda.")) continue;
    localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v));
  }
  window.dispatchEvent(new Event("eda-progress"));
}
