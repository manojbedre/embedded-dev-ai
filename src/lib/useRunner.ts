"use client";
import { useCallback, useEffect, useRef, useState } from "react";
import { Runner } from "@/sim/runtime";

/** Drives a Runner from requestAnimationFrame and re-renders about 20 times a second. */
export function useRunner(onFrame?: (r: Runner) => void) {
  const runner = useRef(new Runner());
  const [, setTick] = useState(0);
  const [speed, setSpeed] = useState(1);
  const [paused, setPaused] = useState(false);
  const frameCb = useRef(onFrame);
  frameCb.current = onFrame;

  useEffect(() => {
    let raf = 0;
    let last = performance.now();
    let lastPaint = 0;
    const loop = (now: number) => {
      const dt = Math.min(50, now - last);
      last = now;
      const r = runner.current;
      if (!paused && r.state === "running") r.step(dt * speed);
      frameCb.current?.(r);
      if (now - lastPaint > 50) {
        lastPaint = now;
        setTick((t) => t + 1);
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => cancelAnimationFrame(raf);
  }, [paused, speed]);

  const run = useCallback((code: string) => {
    runner.current.load(code);
    setPaused(false);
    setTick((t) => t + 1);
  }, []);

  const stop = useCallback(() => {
    runner.current.state = "idle";
    setTick((t) => t + 1);
  }, []);

  return { runner: runner.current, run, stop, speed, setSpeed, paused, setPaused };
}
