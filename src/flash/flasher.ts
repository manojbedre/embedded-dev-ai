// Getting a compiled image onto the board. The Nucleo's ST-LINK shows up as a USB drive
// (NODE_F767ZI); copying a .bin onto it flashes the chip. In Chrome and Edge the site can
// write to that drive itself once you pick it, so "Flash to board" is one click after the first time.

type DirHandle = FileSystemDirectoryHandle & {
  queryPermission?: (d: { mode: "readwrite" }) => Promise<PermissionState>;
  requestPermission?: (d: { mode: "readwrite" }) => Promise<PermissionState>;
};

const DB = "eda-flash", STORE = "handles", KEY = "board-drive";

function idb<T>(mode: IDBTransactionMode, fn: (s: IDBObjectStore) => IDBRequest<T>): Promise<T | undefined> {
  return new Promise((resolve) => {
    const open = indexedDB.open(DB, 1);
    open.onupgradeneeded = () => open.result.createObjectStore(STORE);
    open.onerror = () => resolve(undefined);
    open.onsuccess = () => {
      const req = fn(open.result.transaction(STORE, mode).objectStore(STORE));
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(undefined);
    };
  });
}

export const canFlashDirectly = () => typeof window !== "undefined" && "showDirectoryPicker" in window;

export function downloadBin(bin: Uint8Array, name: string) {
  const url = URL.createObjectURL(new Blob([bin as BlobPart], { type: "application/octet-stream" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 5000);
}

async function looksLikeBoard(dir: FileSystemDirectoryHandle): Promise<boolean> {
  for (const name of ["MBED.HTM", "DETAILS.TXT", "mbed.htm"]) {
    try { await dir.getFileHandle(name); return true; } catch { /* keep looking */ }
  }
  return false;
}

/** Pick (first time) or reuse the board's drive. Returns null if the person cancelled. */
async function boardDrive(forcePick: boolean): Promise<DirHandle | null> {
  if (!forcePick) {
    const saved = (await idb("readonly", (s) => s.get(KEY))) as DirHandle | undefined;
    if (saved) {
      let perm = (await saved.queryPermission?.({ mode: "readwrite" })) ?? "prompt";
      if (perm !== "granted") perm = (await saved.requestPermission?.({ mode: "readwrite" })) ?? "denied";
      if (perm === "granted") {
        try { if (await looksLikeBoard(saved)) return saved; } catch { /* drive was unplugged or remounted */ }
      }
    }
  }
  const pick = (window as unknown as { showDirectoryPicker: (o: object) => Promise<DirHandle> }).showDirectoryPicker;
  let dir: DirHandle;
  try {
    dir = await pick({ id: "nucleo-drive", mode: "readwrite" });
  } catch {
    return null;
  }
  await idb("readwrite", (s) => s.put(dir, KEY));
  return dir;
}

export type FlashResult = { ok: true; warn?: string } | { ok: false; cancelled?: boolean; notFlashed?: boolean; error: string };

export async function flashToBoard(bin: Uint8Array, name: string, forcePick = false): Promise<FlashResult> {
  const dir = await boardDrive(forcePick);
  if (!dir) return { ok: false, cancelled: true, error: "No drive chosen." };
  const warn = (await looksLikeBoard(dir).catch(() => false))
    ? undefined
    : "That folder doesn't look like the board's drive (no MBED.HTM inside). If nothing happens on the board, pick the NODE_F767ZI drive.";
  try {
    const file = await dir.getFileHandle(name, { create: true });
    const w = await file.createWritable();
    await w.write(bin as unknown as BufferSource);
    await w.close();
  } catch (e) {
    return { ok: false, error: `Couldn't write to the drive: ${(e as Error).message}. Use "Download .bin" and drag the file onto the drive instead.` };
  }
  // After a real flash the ST-LINK remounts its drive and the file is gone. If the file is still
  // there a few seconds later, or FAIL.TXT appeared, the chip was not programmed.
  await new Promise((r) => setTimeout(r, 4000));
  try {
    const fail = await dir.getFileHandle("FAIL.TXT").then((h) => h.getFile()).then((f) => f.text()).catch(() => null);
    if (fail) return { ok: false, error: `The board refused the file: "${fail.trim()}". Use "Download .bin" and drag the file onto the drive instead.` };
    await dir.getFileHandle(name);
    return { ok: false, notFlashed: true, error: `The file reached the drive, but the board didn't program it (the ST-LINK ignores how Chrome writes files). Click "Download .bin" and drag the file onto the NODE_F767ZI drive instead. That always works.` };
  } catch {
    return { ok: true, warn };
  }
}
