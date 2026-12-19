// Account sync with Firebase: Google sign-in, and one Firestore document per learner holding
// everything collectUserData() gathers. Firebase loads only when sync is used.

import { collectUserData, isSkipped, syncMerge } from "./userData";

const firebaseConfig = {
  apiKey: "AIzaSyB5PAvwPS7n6E3WkXyLiAJZI_qdVO1YX7o",
  authDomain: "embedded-dev-ai.firebaseapp.com",
  projectId: "embedded-dev-ai",
  storageBucket: "embedded-dev-ai.firebasestorage.app",
  messagingSenderId: "133048995858",
  appId: "1:133048995858:web:5bb8a59d17cb4bd23848cb",
};

export interface SyncUser { uid: string; name: string; email: string; photo: string | null }
export type SyncState = "off" | "syncing" | "synced" | "error";

type FB = {
  auth: import("firebase/auth").Auth;
  db: import("firebase/firestore").Firestore;
  authMod: typeof import("firebase/auth");
  fsMod: typeof import("firebase/firestore");
};
let fb: Promise<FB> | null = null;

function load(): Promise<FB> {
  fb ??= (async () => {
    const [{ initializeApp }, authMod, fsMod] = await Promise.all([import("firebase/app"), import("firebase/auth"), import("firebase/firestore")]);
    const app = initializeApp(firebaseConfig);
    return { auth: authMod.getAuth(app), db: fsMod.getFirestore(app), authMod, fsMod };
  })();
  return fb;
}

export const syncWanted = () => typeof window !== "undefined" && localStorage.getItem("eda.sync.on") === "1";

export async function signIn() {
  const { auth, authMod } = await load();
  localStorage.setItem("eda.sync.on", "1");
  await authMod.signInWithPopup(auth, new authMod.GoogleAuthProvider());
}

export async function signOutNow() {
  const { auth, authMod } = await load();
  localStorage.removeItem("eda.sync.on");
  localStorage.removeItem("eda.sync.base");
  await authMod.signOut(auth);
}

export async function watchUser(cb: (u: SyncUser | null) => void) {
  const { auth, authMod } = await load();
  return authMod.onAuthStateChanged(auth, (u) => cb(u ? { uid: u.uid, name: u.displayName ?? "", email: u.email ?? "", photo: u.photoURL } : null));
}

/** Pull the account's copy, merge it with this browser, write both sides. Returns true when this browser's data changed. */
export async function syncNow(uid: string): Promise<boolean> {
  const { db, fsMod } = await load();
  const ref = fsMod.doc(db, "users", uid, "data", "main");
  const snap = await fsMod.getDoc(ref);
  const remote: Record<string, unknown> = snap.exists() ? JSON.parse((snap.data().items as string) ?? "{}") : {};
  const local = collectUserData().items;
  const base: Record<string, unknown> = JSON.parse(localStorage.getItem("eda.sync.base") ?? "{}");
  const merged = syncMerge(local, remote, base);
  let changedHere = false;
  for (const [k, v] of Object.entries(merged)) {
    if (JSON.stringify(local[k]) !== JSON.stringify(v)) { localStorage.setItem(k, typeof v === "string" ? v : JSON.stringify(v)); changedHere = true; }
  }
  for (const k of Object.keys(local)) if (!(k in merged) && !isSkipped(k)) { localStorage.removeItem(k); changedHere = true; }
  const text = JSON.stringify(merged);
  if (text !== JSON.stringify(remote)) await fsMod.setDoc(ref, { items: text, updated: Date.now() });
  localStorage.setItem("eda.sync.base", text);
  if (changedHere) window.dispatchEvent(new Event("eda-progress"));
  return changedHere;
}
