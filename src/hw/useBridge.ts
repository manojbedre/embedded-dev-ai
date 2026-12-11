"use client";
import { useEffect, useState, useSyncExternalStore } from "react";
import { bridge } from "./bridge";

export function useBridgeStatus() {
  return useSyncExternalStore(bridge.subscribe, () => bridge.status, () => "disconnected" as const);
}

const TARGET_KEY = "eda.target.v1";
export type Target = "sim" | "board";

export function useTarget(): [Target, (t: Target) => void] {
  const [t, setT] = useState<Target>("sim");
  useEffect(() => {
    if (localStorage.getItem(TARGET_KEY) === "board") setT("board");
  }, []);
  return [t, (n: Target) => { setT(n); localStorage.setItem(TARGET_KEY, n); }];
}
