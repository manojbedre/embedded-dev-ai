"use client";
import { useEffect, useRef, useState } from "react";
import type { Runner } from "@/sim/runtime";
import { BOARD_LEDS, KNOB_CH, PWM_PIN, kindInfo, pinLabel, type Machine, type Module } from "@/pro/machine";
import { Knob } from "./Knob";

const LED_COLOR: Record<string, string> = { PB0: "#22c55e", PB7: "#3b82f6", PB14: "#ef4444" };

/** What a PWM channel is doing right now, read from the timer registers. */
function pwmState(r: Runner, m: Module) {
  const t = PWM_PIN[m.pin];
  const mcu = r.mcu;
  const on = (mcu.peek(t.tim, "CR1") & 1) === 1 && ((mcu.peek(t.tim, "CCER") >>> ((t.ch - 1) * 4)) & 1) === 1;
  const psc = mcu.peek(t.tim, "PSC"), arr = mcu.peek(t.tim, "ARR"), ccr = mcu.peek(t.tim, `CCR${t.ch}`);
  const tick = 16e6 / (psc + 1);
  return { on, ccr, arr, pulseUs: (ccr / tick) * 1e6, duty: arr ? Math.min(1, ccr / (arr + 1)) : 0, hz: tick / (arr + 1) };
}

/** The machine's modules, drawn live from the simulated (or mirrored) chip. */
export function MachineView({ runner, machine, realBoard, flashed }: { runner: Runner; machine: Machine; realBoard: boolean; flashed: boolean }) {
  const mcu = runner.mcu;
  const [, redraw] = useState(0);
  const [sound, setSound] = useState(false);
  const audio = useRef<{ ctx: AudioContext; osc: OscillatorNode; gain: GainNode } | null>(null);
  const buzzer = machine.modules.find((m) => m.kind === "buzzer");
  const tone = buzzer ? pwmState(runner, buzzer) : null;
  const toneHz = tone && tone.on && tone.ccr > 0 && runner.state === "running" ? tone.hz : 0;

  // The buzzer plays through the speakers when sound is on.
  useEffect(() => {
    if (!sound) { audio.current?.ctx.close(); audio.current = null; return; }
    if (!audio.current) {
      const ctx = new AudioContext();
      const osc = ctx.createOscillator(); const gain = ctx.createGain();
      osc.type = "square"; gain.gain.value = 0; osc.connect(gain).connect(ctx.destination); osc.start();
      audio.current = { ctx, osc, gain };
    }
    const a = audio.current;
    if (toneHz > 20 && toneHz < 20000) { a.osc.frequency.value = toneHz; a.gain.gain.value = 0.04; } else a.gain.gain.value = 0;
  }, [sound, toneHz]);
  useEffect(() => () => { audio.current?.ctx.close(); }, []);

  if (!machine.modules.length) return null;
  return (
    <div className="machine-view">
      <div className="machine-head">
        <b>{machine.name || "My machine"}</b>
        {buzzer && <label className="small"><input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} /> buzzer sound</label>}
      </div>
      <div className="machine-mods">
        {machine.modules.map((m) => {
          const info = kindInfo(m.kind);
          let body: React.ReactNode = null;
          let status = "";
          if (m.kind === "led") {
            const lit = mcu.pinLevel(m.pin[1], Number(m.pin.slice(2))) === 1;
            const c = LED_COLOR[m.pin] ?? "#f59e0b";
            body = (
              <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden>
                {lit && <circle cx="28" cy="26" r="22" fill={c} opacity="0.25" />}
                <circle cx="28" cy="26" r="13" fill={lit ? c : "#1e293b"} stroke={c} strokeWidth="2" />
                <rect x="22" y="40" width="3" height="12" fill="#94a3b8" /><rect x="31" y="40" width="3" height="12" fill="#94a3b8" />
              </svg>
            );
            status = lit ? "on" : "off";
          } else if (m.kind === "button") {
            const down = mcu.pinLevel("C", 13) === 1;
            body = (
              <button
                className={`mod-button${down ? " down" : ""}`} disabled={realBoard}
                onPointerDown={() => { mcu.setButton(true); redraw((n) => n + 1); }}
                onPointerUp={() => { mcu.setButton(false); redraw((n) => n + 1); }}
                onPointerLeave={() => { if (down && !realBoard) { mcu.setButton(false); redraw((n) => n + 1); } }}
                aria-label={`Press ${m.name}`}
              />
            );
            status = realBoard ? (down ? "pressed (real B1)" : "press the real B1") : down ? "pressed" : "press me";
          } else if (m.kind === "knob") {
            const key = m.pin;
            const v = mcu.analog[key] ?? 0;
            body = (
              <Knob value={v} min={0} max={3.3} step={0.01} size={56}
                onChange={(x) => { mcu.analog[key] = x; redraw((n) => n + 1); }}
                label={`${m.name} (${KNOB_CH[m.pin].header})`} display={`${Math.round((v / 3.3) * 100)} %`} />
            );
          } else if (m.kind === "temp") {
            body = (
              <Knob value={mcu.temperature} min={-10} max={50} step={0.5} size={56}
                onChange={(x) => { mcu.temperature = x; redraw((n) => n + 1); }}
                label={`${m.name} temperature`} display={`${mcu.temperature.toFixed(1)} °C`} />
            );
            status = realBoard ? "simulated sensor" : "";
          } else if (m.kind === "servo") {
            const p = pwmState(runner, m);
            const deg = p.on ? Math.max(0, Math.min(180, ((p.pulseUs - 1000) / 1000) * 180)) : 90;
            body = (
              <svg width="72" height="56" viewBox="0 0 72 56" aria-hidden>
                <rect x="14" y="30" width="44" height="22" rx="3" fill="#1e3a8a" />
                <g transform={`rotate(${deg - 90} 36 34)`}>
                  <rect x="33" y="6" width="6" height="30" rx="3" fill="#e2e8f0" />
                </g>
                <circle cx="36" cy="34" r="5" fill="#94a3b8" />
              </svg>
            );
            status = p.on ? `${Math.round(deg)}° · ${Math.round(p.pulseUs)} µs` : "no PWM yet";
          } else if (m.kind === "motor") {
            const p = pwmState(runner, m);
            const speed = p.on ? p.duty : 0;
            const angle = runner.state === "running" ? (mcu.now / 1000) * speed * 4 * 360 : 0;
            body = (
              <svg width="56" height="56" viewBox="0 0 56 56" aria-hidden>
                <circle cx="28" cy="28" r="25" fill="#0f172a" stroke="#334155" strokeWidth="2" />
                <g transform={`rotate(${angle % 360} 28 28)`}>
                  {[0, 120, 240].map((a) => <ellipse key={a} cx="28" cy="15" rx="6" ry="11" fill="#38bdf8" transform={`rotate(${a} 28 28)`} />)}
                </g>
                <circle cx="28" cy="28" r="4" fill="#e2e8f0" />
              </svg>
            );
            status = p.on ? `${Math.round(speed * 100)} %` : "no PWM yet";
          } else if (m.kind === "buzzer") {
            const sounding = toneHz > 0;
            body = (
              <svg width="64" height="56" viewBox="0 0 64 56" aria-hidden>
                <circle cx="22" cy="28" r="16" fill="#111827" stroke="#475569" strokeWidth="2" />
                <circle cx="22" cy="28" r="4" fill="#475569" />
                {sounding && [0, 1, 2].map((i) => <path key={i} d={`M ${42 + i * 6} ${18 - i * 3} Q ${48 + i * 6} 28 ${42 + i * 6} ${38 + i * 3}`} stroke="#f59e0b" strokeWidth="2" fill="none" />)}
              </svg>
            );
            status = sounding ? `${Math.round(toneHz)} Hz` : "quiet";
          }
          return (
            <div key={m.id} className="mod-card">
              <span className="mod-title">{info.icon} {m.name}</span>
              {body}
              {status && <span className="mono small">{status}</span>}
              <span className="muted tiny">{pinLabel(m)}</span>
            </div>
          );
        })}
      </div>
      {flashed && (
        <p className="muted tiny">
          With a flashed program the LEDs and B1 show the real board. Servo, motor and buzzer pictures follow the simulator, so for those use
          Real board (link) mode, or watch the real parts.
        </p>
      )}
    </div>
  );
}
