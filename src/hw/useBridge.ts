"use client";
import { useEffect, useSyncExternalStore } from "react";
import { bridge } from "./bridge";

export function useBridgeStatus() {
  useEffect(() => { void bridge.autoConnect(); }, []);
  return useSyncExternalStore(bridge.subscribe, () => bridge.status, () => "disconnected" as const);
}

export type Target = "sim" | "board";

/** The run target is kept in the bridge, so every page and lesson agrees and connecting switches them all. */
export function useTarget(): [Target, (t: Target) => void] {
  const t = useSyncExternalStore(bridge.subscribe, () => bridge.target, () => "sim" as const);
  return [t, (n: Target) => bridge.setTarget(n)];
}
