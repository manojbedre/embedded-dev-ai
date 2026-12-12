"use client";
import { useEffect, useState } from "react";

const KEY = "eda.progress.v1";

export type Progress = Record<string, { done: boolean; code?: string; passed?: string[]; config?: unknown }>;

export function loadProgress(): Progress {
  if (typeof window === "undefined") return {};
  try {
    return JSON.parse(localStorage.getItem(KEY) || "{}");
  } catch {
    return {};
  }
}

export function saveLesson(slug: string, patch: Partial<Progress[string]>) {
  const all = loadProgress();
  all[slug] = { ...{ done: false }, ...all[slug], ...patch };
  localStorage.setItem(KEY, JSON.stringify(all));
  window.dispatchEvent(new Event("eda-progress"));
}

export function useProgress(): Progress {
  const [p, setP] = useState<Progress>({});
  useEffect(() => {
    const load = () => setP(loadProgress());
    load();
    window.addEventListener("eda-progress", load);
    window.addEventListener("storage", load);
    return () => {
      window.removeEventListener("eda-progress", load);
      window.removeEventListener("storage", load);
    };
  }, []);
  return p;
}
