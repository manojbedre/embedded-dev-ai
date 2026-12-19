// Everything a learner builds up (progress, notes, saved code, machines), gathered into one
// object so it can be backed up to a file now and synced to an account later.

/** Keys that are not learner data, or hold secrets that must never leave this browser. */
const SKIP = new Set(["eda.chunkReload", "eda.tutor.v1", "eda.sync.base", "eda.sync.on", "eda.notes.win.v1"]);

export interface UserData { app: "embedded-dev-ai"; version: 1; saved: number; items: Record<string, unknown> }

export function collectUserData(): UserData {
  const items: Record<string, unknown> = {};
  for (let i = 0; i < localStorage.length; i++) {
    const k = localStorage.key(i)!;
    if (!k.startsWith("eda.") || SKIP.has(k)) continue;
    const raw = localStorage.getItem(k);
    // Strings stay exactly as stored, so they are written back unchanged.
    try { const v = JSON.parse(raw ?? "null"); items[k] = typeof v === "string" ? raw : v; } catch { items[k] = raw; }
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
    if (k === "eda.notes.deleted.v1" && Array.isArray(v)) {
      out[k] = [...new Set([...((here[k] as string[]) ?? []), ...(v as string[])])];
    } else if (k === "eda.notes.v1" && Array.isArray(v) && Array.isArray(here[k])) {
      const gone = new Set([...((here["eda.notes.deleted.v1"] as string[]) ?? []), ...((incoming["eda.notes.deleted.v1"] as string[]) ?? [])]);
      const byId = new Map<string, Note>();
      for (const n of [...(here[k] as Note[]), ...(v as Note[])]) {
        if (gone.has(n.id)) continue;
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

/**
 * Three-way merge for syncing: `base` is what both sides agreed on at the last sync.
 * Notes and progress are combined; for anything else, a key changed here since the last sync
 * keeps this browser's copy, otherwise the account's copy wins (including deletions).
 */
export function syncMerge(local: Record<string, unknown>, remote: Record<string, unknown>, base: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
  const special = new Set(["eda.notes.v1", "eda.progress.v1", "eda.notes.deleted.v1"]);
  const combined = mergeItems(local, remote);
  for (const k of new Set([...Object.keys(local), ...Object.keys(remote)])) {
    if (SKIP.has(k) || !k.startsWith("eda.")) continue;
    if (special.has(k)) { if (k in combined) out[k] = combined[k]; continue; }
    const changedHere = !same(local[k], base[k]);
    if (changedHere && k in local) out[k] = local[k];
    else if (k in remote) out[k] = remote[k];
    else if (!(k in base) && k in local) out[k] = local[k];
  }
  return out;
}

export const isSkipped = (k: string) => SKIP.has(k) || !k.startsWith("eda.");
