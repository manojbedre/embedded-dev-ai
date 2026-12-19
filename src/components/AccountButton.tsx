"use client";
import { useEffect, useRef, useState } from "react";
import type { SyncState, SyncUser } from "@/lib/sync";

/** Header button: Sign in with Google, then keep notes and progress in sync on every device. */
export function AccountButton() {
  const [user, setUser] = useState<SyncUser | null>(null);
  const [state, setState] = useState<SyncState>("off");
  const [open, setOpen] = useState(false);
  const [err, setErr] = useState("");
  const started = useRef(false);

  const run = async (u: SyncUser, first = false) => {
    const { syncNow } = await import("@/lib/sync");
    setState("syncing");
    try {
      const changed = await syncNow(u.uid);
      setState("synced"); setErr("");
      // The first sync on a new device brings in notes and progress: reload once so every page shows them.
      if (first && changed && !sessionStorage.getItem("eda.sync.reloaded")) { sessionStorage.setItem("eda.sync.reloaded", "1"); location.reload(); }
    } catch (e) { setState("error"); setErr((e as Error).message); }
  };

  const start = async () => {
    if (started.current) return;
    started.current = true;
    const { watchUser } = await import("@/lib/sync");
    let first = true;
    await watchUser((u) => {
      setUser(u);
      if (u) { void run(u, first); first = false; } else setState("off");
    });
  };

  useEffect(() => {
    if (localStorage.getItem("eda.sync.on") === "1") void start();
  }, []);

  useEffect(() => {
    if (!user) return;
    const t = setInterval(() => void run(user), 20000);
    const hide = () => { if (document.visibilityState === "hidden") void run(user); };
    document.addEventListener("visibilitychange", hide);
    return () => { clearInterval(t); document.removeEventListener("visibilitychange", hide); };
  }, [user]);

  const signInClick = async () => {
    setErr("");
    try {
      const { signIn } = await import("@/lib/sync");
      await start();
      await signIn();
    } catch (e) {
      const m = (e as Error).message;
      if (!/popup-closed|cancelled-popup/.test(m)) setErr(m.includes("unauthorized-domain") ? "This web address isn't allowed in Firebase yet (Authentication → Settings → Authorized domains)." : /configuration-not-found|operation-not-allowed/.test(m) ? "Google sign-in isn't switched on in Firebase yet (Authentication → Sign-in method → Google → Enable)." : m);
    }
  };

  if (!user) {
    return (
      <span className="acct">
        <button className="acct-btn" onClick={signInClick} title="Keep your notes and progress on every device">Sign in</button>
        {err && <span className="acct-err small">{err}</span>}
      </span>
    );
  }
  const label = state === "syncing" ? "Syncing…" : state === "error" ? "Sync problem" : "Synced";
  return (
    <span className="acct">
      <button className={`acct-btn acct-${state}`} onClick={() => setOpen(!open)} title={user.email}>
        {user.photo ? <img src={user.photo} alt="" width={22} height={22} referrerPolicy="no-referrer" /> : <b>{(user.name || user.email)[0]?.toUpperCase()}</b>}
        <span className="small">{label}</span>
      </button>
      {open && (
        <div className="acct-menu">
          <div><b>{user.name}</b></div>
          <div className="small muted">{user.email}</div>
          <p className="small">Your notes, lesson progress, saved code and Pro machines are kept in your account and sync on every device you sign in on.</p>
          {err && <p className="small acct-err">{err}</p>}
          <button onClick={() => void run(user)}>Sync now</button>{" "}
          <button onClick={async () => { const { signOutNow } = await import("@/lib/sync"); await signOutNow(); setOpen(false); }}>Sign out</button>
        </div>
      )}
    </span>
  );
}
