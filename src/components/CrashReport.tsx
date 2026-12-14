"use client";
import { useEffect } from "react";

const RELOAD_KEY = "eda.chunkReload";

/** Shown instead of a blank "page couldn't load": what went wrong, and ways out. */
export function CrashReport({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  const text = `${error.name}: ${error.message}`;
  // After a new version is published, an open tab may ask for files that no longer exist. One fresh load fixes it.
  const stale = /ChunkLoadError|Loading chunk|Failed to fetch dynamically imported module|Importing a module script failed/i.test(text);
  useEffect(() => {
    if (stale && !sessionStorage.getItem(RELOAD_KEY)) {
      sessionStorage.setItem(RELOAD_KEY, "1");
      location.reload();
    }
  }, [stale]);
  const clearSaved = () => {
    for (const k of Object.keys(localStorage)) if (k.startsWith("eda.") && k !== "eda.target.v1") localStorage.removeItem(k);
    location.reload();
  };
  return (
    <div className="crash">
      <h2>Something went wrong on this page</h2>
      <p className="small">
        {stale ? "A newer version of the site was published while this tab was open. Reloading fixes it." : "The page hit an error. Copy the details below and send them to the developer, then try the buttons."}
      </p>
      <pre className="mono small">{text}{"\n"}{location.pathname}{"\n"}{(error.stack ?? "").split("\n").slice(1, 6).join("\n")}</pre>
      <div className="cta">
        <button className="primary" onClick={() => { sessionStorage.removeItem(RELOAD_KEY); location.reload(); }}>Reload</button>
        <button onClick={reset}>Try again</button>
        <button onClick={clearSaved} title="Removes your saved code, machines and progress on this computer">Clear saved data and reload</button>
      </div>
    </div>
  );
}
