"use client";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Runner } from "@/sim/runtime";
import {
  HEADER, PWM_PIN, TERMINALS, allowedPins, kindInfo, wireProblem, setWire as setWireLocal,
  type Machine, type Module, type ModuleKind, type Terminal,
} from "@/pro/machine";

// Bench geometry (SVG units).
export const BENCH_W = 1000;
export const BENCH_H = 620;
const PIN_X = 262;
const pinY = (i: number) => 16 + i * 21.4;
const headerPoint = (pin: string) => {
  const i = HEADER.findIndex((h) => h.pin === pin);
  return { x: PIN_X + 5, y: pinY(i) + 5 };
};

/** Where each terminal of a part ends, relative to the part's top-left corner. */
const TERM_POS: Record<ModuleKind, Record<string, { x: number; y: number }>> = {
  led: { sig: { x: 52, y: 150 }, gnd: { x: 82, y: 138 } },
  button: { sig: { x: 38, y: 132 }, gnd: { x: 102, y: 132 } },
  knob: { vcc: { x: 40, y: 150 }, sig: { x: 70, y: 150 }, gnd: { x: 100, y: 150 } },
  servo: { gnd: { x: 46, y: 176 }, vcc: { x: 66, y: 176 }, sig: { x: 86, y: 176 } },
  motor: { sig: { x: 40, y: 172 }, vcc: { x: 70, y: 172 }, gnd: { x: 100, y: 172 } },
  buzzer: { sig: { x: 55, y: 140 }, gnd: { x: 85, y: 140 } },
  temp: { vcc: { x: 34, y: 150 }, gnd: { x: 58, y: 150 }, scl: { x: 82, y: 150 }, sda: { x: 106, y: 150 } },
};

const LED_COLORS: [RegExp, string][] = [
  [/green|grn/i, "#22c55e"], [/blue/i, "#3b82f6"], [/amber|orange/i, "#f59e0b"], [/yellow/i, "#facc15"], [/white/i, "#f8fafc"], [/red/i, "#ef4444"],
];
const ledColor = (name: string) => LED_COLORS.find(([re]) => re.test(name))?.[1] ?? "#ef4444";

interface Live {
  runner: Runner;
  realBoard: boolean;
  redraw: () => void;
}

function pwmOf(r: Runner, m: Module) {
  const t = PWM_PIN[m.pin];
  if (!t) return { on: false, pulseUs: 0, duty: 0, hz: 0, ccr: 0 };
  const mcu = r.mcu;
  const on = (mcu.peek(t.tim, "CR1") & 1) === 1 && ((mcu.peek(t.tim, "CCER") >>> ((t.ch - 1) * 4)) & 1) === 1;
  const psc = mcu.peek(t.tim, "PSC"), arr = mcu.peek(t.tim, "ARR"), ccr = mcu.peek(t.tim, `CCR${t.ch}`);
  const tick = 16e6 / (psc + 1);
  return { on, ccr, pulseUs: (ccr / tick) * 1e6, duty: arr ? Math.min(1, ccr / (arr + 1)) : 0, hz: tick / (arr + 1) };
}

/** The drawing of one part. Live state comes from the simulated chip when running. */
function PartArt({ m, live, toneHz }: { m: Module; live?: Live; toneHz: number }) {
  const mcu = live?.runner.mcu;
  const level = (pin: string) => (mcu && pin ? mcu.pinLevel(pin[1], Number(pin.slice(2))) : 0);
  switch (m.kind) {
    case "led": {
      const c = ledColor(m.name);
      const lit = level(m.pin) === 1;
      return (
        <g>
          {lit && <circle cx="67" cy="48" r="40" fill={c} opacity="0.28" />}
          <line x1="52" y1="96" x2="52" y2="150" stroke="#a1a1aa" strokeWidth="3" />
          <line x1="82" y1="96" x2="82" y2="138" stroke="#a1a1aa" strokeWidth="3" />
          <path d="M 47 96 L 47 50 A 20 20 0 0 1 87 50 L 87 96 Z" fill={c} opacity={lit ? 1 : 0.45} stroke="#00000055" />
          <rect x="43" y="92" width="48" height="7" rx="2" fill={c} opacity={lit ? 1 : 0.55} />
          <path d="M 54 52 A 13 13 0 0 1 66 38" stroke="#ffffffaa" strokeWidth="3" fill="none" />
        </g>
      );
    }
    case "button": {
      const down = mcu ? level(m.pin) === 0 && mcu.pinMode(m.pin[1], Number(m.pin.slice(2))) === 0 && mcu.grounded.has(m.pin.slice(1)) : false;
      return (
        <g>
          <line x1="38" y1="100" x2="38" y2="132" stroke="#a1a1aa" strokeWidth="3" />
          <line x1="102" y1="100" x2="102" y2="132" stroke="#a1a1aa" strokeWidth="3" />
          <rect x="30" y="40" width="80" height="62" rx="4" fill="#27272a" stroke="#52525b" />
          {[[36, 46], [104, 46], [36, 96], [104, 96]].map(([x, y]) => <circle key={`${x}${y}`} cx={x} cy={y} r="3" fill="#71717a" />)}
          <circle cx="70" cy={down ? 73 : 70} r="22" fill={down ? "#b91c1c" : "#ef4444"} stroke="#7f1d1d" strokeWidth="3" />
          <circle cx="64" cy={down ? 67 : 64} r="6" fill="#ffffff33" />
        </g>
      );
    }
    case "knob": {
      const v = mcu?.analog[m.pin] ?? 1.65;
      const a = -135 + (v / 3.3) * 270;
      return (
        <g>
          {[40, 70, 100].map((x) => <line key={x} x1={x} y1="112" x2={x} y2="150" stroke="#a1a1aa" strokeWidth="3" />)}
          <rect x="28" y="54" width="84" height="62" rx="5" fill="#1d4ed8" stroke="#1e3a8a" />
          <circle cx="70" cy="62" r="30" fill="#9ca3af" stroke="#4b5563" strokeWidth="3" />
          <circle cx="70" cy="62" r="22" fill="#d1d5db" />
          <g transform={`rotate(${a} 70 62)`}><rect x="67" y="40" width="6" height="18" rx="2" fill="#374151" /></g>
          <text x="70" y="108" textAnchor="middle" fontSize="10" fill="#bfdbfe">{Math.round((v / 3.3) * 100)} %</text>
        </g>
      );
    }
    case "servo": {
      const p = live ? pwmOf(live.runner, m) : null;
      const deg = p?.on ? Math.max(0, Math.min(180, ((p.pulseUs - 1000) / 1000) * 180)) : 90;
      return (
        <g>
          <path d="M 66 120 C 66 140, 46 150, 46 176" stroke="#78350f" strokeWidth="3" fill="none" />
          <path d="M 66 120 C 66 140, 66 150, 66 176" stroke="#dc2626" strokeWidth="3" fill="none" />
          <path d="M 66 120 C 66 140, 86 150, 86 176" stroke="#f97316" strokeWidth="3" fill="none" />
          <rect x="18" y="58" width="104" height="64" rx="4" fill="#1d4ed8" stroke="#1e3a8a" strokeWidth="2" />
          <rect x="6" y="80" width="128" height="8" rx="2" fill="#1e40af" />
          <text x="78" y="112" fontSize="11" fill="#bfdbfe" fontWeight="bold">SG90</text>
          <circle cx="48" cy="58" r="14" fill="#e5e7eb" />
          <g transform={`rotate(${deg - 90} 48 58)`}>
            <path d="M 44 58 L 46 14 A 4 4 0 0 1 50 14 L 52 58 Z" fill="#f8fafc" stroke="#94a3b8" />
          </g>
          <circle cx="48" cy="58" r="5" fill="#9ca3af" />
          {live && <text x="122" y="40" textAnchor="end" fontSize="12" fill="#e2e8f0">{p?.on ? `${Math.round(deg)}°` : ""}</text>}
        </g>
      );
    }
    case "motor": {
      const p = live ? pwmOf(live.runner, m) : null;
      const speed = p?.on ? p.duty : 0;
      const turning = live?.runner.state === "running";
      const ang = turning && mcu ? ((mcu.now / 1000) * speed * 5 * 360) % 360 : 20;
      return (
        <g>
          {[40, 70, 100].map((x) => <line key={x} x1={x} y1="146" x2={x} y2="172" stroke="#a1a1aa" strokeWidth="3" />)}
          <rect x="22" y="118" width="96" height="30" rx="3" fill="#b91c1c" stroke="#7f1d1d" />
          <rect x="54" y="124" width="32" height="18" fill="#111827" />
          <text x="70" y="137" textAnchor="middle" fontSize="8" fill="#e5e7eb">DRIVER</text>
          <line x1="70" y1="104" x2="70" y2="118" stroke="#dc2626" strokeWidth="3" />
          <circle cx="70" cy="56" r="48" fill="#0f172a" stroke="#475569" strokeWidth="3" />
          <g transform={`rotate(${ang} 70 56)`}>
            {[0, 90, 180, 270].map((a) => <ellipse key={a} cx="70" cy="30" rx="10" ry="24" fill="#38bdf8" opacity="0.9" transform={`rotate(${a} 70 56)`} />)}
          </g>
          <circle cx="70" cy="56" r="9" fill="#cbd5e1" />
          {live && <text x="70" y="114" textAnchor="middle" fontSize="11" fill="#e2e8f0">{p?.on ? `${Math.round(speed * 100)} %` : ""}</text>}
        </g>
      );
    }
    case "buzzer": {
      const on = toneHz > 0;
      return (
        <g>
          <line x1="55" y1="100" x2="55" y2="140" stroke="#a1a1aa" strokeWidth="3" />
          <line x1="85" y1="100" x2="85" y2="140" stroke="#a1a1aa" strokeWidth="3" />
          <circle cx="70" cy="62" r="40" fill="#18181b" stroke="#3f3f46" strokeWidth="3" />
          <circle cx="70" cy="62" r="6" fill="#3f3f46" />
          <text x="44" y="46" fontSize="14" fill="#e4e4e7">+</text>
          {on && [0, 1, 2].map((i) => <path key={i} d={`M ${116 + i * 8} ${40 - i * 4} Q ${124 + i * 8} 62 ${116 + i * 8} ${84 + i * 4}`} stroke="#f59e0b" strokeWidth="3" fill="none" />)}
          {on && <text x="70" y="118" textAnchor="middle" fontSize="11" fill="#fde68a">{Math.round(toneHz)} Hz</text>}
        </g>
      );
    }
    case "temp": {
      const t = mcu?.temperature ?? 24.5;
      return (
        <g>
          {[34, 58, 82, 106].map((x) => <line key={x} x1={x} y1="118" x2={x} y2="150" stroke="#a1a1aa" strokeWidth="3" />)}
          <rect x="20" y="40" width="100" height="80" rx="5" fill="#6d28d9" stroke="#4c1d95" strokeWidth="2" />
          <rect x="54" y="58" width="32" height="22" fill="#111827" />
          <text x="70" y="73" textAnchor="middle" fontSize="8" fill="#e5e7eb">LM75</text>
          {[34, 58, 82, 106].map((x, i) => <text key={x} x={x} y="112" textAnchor="middle" fontSize="8" fill="#ede9fe">{["VCC", "GND", "SCL", "SDA"][i]}</text>)}
          {live && <text x="70" y="98" textAnchor="middle" fontSize="12" fill="#fff">{t.toFixed(1)} °C</text>}
        </g>
      );
    }
  }
}

/**
 * The wiring bench: the board's header on the left, parts on the right, wires between them.
 * Build mode: drag parts, click a part's leg and then a board pin to wire it, click a wire to remove it.
 * Run mode: wires are fixed; buttons can be pressed, knobs turned, and every part shows what the chip does.
 */
export function WiringBench({
  machine, onChange, onMessage, live, onDropPart, onToggleBoard,
}: {
  /** Use or stop using B1 / LD1..LD3 (build mode). */
  onToggleBoard?: (pin: string) => void;
  machine: Machine;
  onChange?: (m: Machine) => void;
  onMessage?: (text: string) => void;
  live?: Live;
  onDropPart?: (kind: ModuleKind, at: { x: number; y: number }) => void;
}) {
  const svg = useRef<SVGSVGElement>(null);
  const [sel, setSel] = useState<{ mod: string; term: string } | null>(null);
  const drag = useRef<{ id: string; dx: number; dy: number } | null>(null);
  const [pos, setPos] = useState<Record<string, { x: number; y: number }>>({});
  const editing = !!onChange && !live;
  const toSvg = (cx: number, cy: number) => {
    const el = svg.current; if (!el) return { x: 0, y: 0 };
    const p = el.createSVGPoint(); p.x = cx; p.y = cy;
    const q = p.matrixTransform(el.getScreenCTM()!.inverse());
    return { x: q.x, y: q.y };
  };
  const at = (m: Module) => pos[m.id] ?? { x: m.x, y: m.y };

  // Sound for the buzzer, when switched on.
  const [sound, setSound] = useState(false);
  const buzzer = machine.modules.find((m) => m.kind === "buzzer" && m.pin);
  const tone = live && buzzer ? pwmOf(live.runner, buzzer) : null;
  const toneHz = tone && tone.on && tone.ccr > 0 && live?.runner.state === "running" ? tone.hz : 0;
  const audio = useRef<{ ctx: AudioContext; osc: OscillatorNode; gain: GainNode } | null>(null);
  useEffect(() => {
    if (!sound) { audio.current?.ctx.close(); audio.current = null; return; }
    if (!audio.current) {
      const ctx = new AudioContext(); const osc = ctx.createOscillator(); const gain = ctx.createGain();
      osc.type = "square"; gain.gain.value = 0; osc.connect(gain).connect(ctx.destination); osc.start();
      audio.current = { ctx, osc, gain };
    }
    if (toneHz > 20 && toneHz < 20000) { audio.current.osc.frequency.value = toneHz; audio.current.gain.gain.value = 0.04; }
    else audio.current.gain.gain.value = 0;
  }, [sound, toneHz]);
  useEffect(() => () => { audio.current?.ctx.close(); }, []);

  const selMod = sel ? machine.modules.find((m) => m.id === sel.mod) : undefined;
  const selTerm = selMod ? TERMINALS[selMod.kind].find((t) => t.id === sel!.term) : undefined;
  const okPins = selMod && selTerm ? new Set(allowedPins(selMod.kind, selTerm.role)) : null;

  const connect = (mod: Module, term: Terminal, pin: string) => {
    const problem = wireProblem(machine, mod, term, pin);
    if (problem) { onMessage?.(problem); return; }
    onMessage?.("");
    onChange?.(setWireLocal(machine, mod.id, term.id, pin));
    setSel(null);
  };

  const mcu = live?.runner.mcu;
  const boardLed = (pin: string) => (mcu ? mcu.pinLevel(pin[1], Number(pin.slice(2))) === 1 : false);

  let wires: ReactNode[] = [];
  wires = machine.wires.map((w) => {
    const m = machine.modules.find((x) => x.id === w.mod);
    if (!m) return null;
    const t = TERMINALS[m.kind].find((x) => x.id === w.term)!;
    const p = at(m); const tp = TERM_POS[m.kind][w.term];
    const a = { x: p.x + tp.x, y: p.y + tp.y };
    const b = headerPoint(w.pin);
    const d = `M ${a.x} ${a.y} C ${a.x} ${a.y + 60}, ${b.x + 140} ${b.y}, ${b.x} ${b.y}`;
    return (
      <g key={`${w.mod}-${w.term}`} className={editing ? "wire editable" : "wire"}
        onClick={() => { if (editing) { onChange!(setWireLocal(machine, w.mod, w.term, null)); onMessage?.(`Removed the wire from ${m.name}'s ${t.label}.`); } }}>
        <title>{`${m.name} ${t.label} → ${w.pin}${editing ? " (click to remove)" : ""}`}</title>
        <path d={d} stroke="#00000088" strokeWidth="6" fill="none" />
        <path d={d} stroke={t.color === "#111827" ? "#4b5563" : t.color} strokeWidth="3.5" fill="none" />
      </g>
    );
  });

  return (
    <div className="bench">
      <svg
        ref={svg} viewBox={`0 0 ${BENCH_W} ${BENCH_H}`} className="bench-svg"
        onPointerMove={(e) => {
          if (!drag.current || !editing) return;
          const q = toSvg(e.clientX, e.clientY);
          const x = Math.max(285, Math.min(BENCH_W - 140, q.x - drag.current.dx));
          const y = Math.max(0, Math.min(BENCH_H - 180, q.y - drag.current.dy));
          setPos((s) => ({ ...s, [drag.current!.id]: { x, y } }));
        }}
        onPointerUp={() => {
          const d = drag.current; drag.current = null;
          if (d && pos[d.id] && onChange) {
            onChange({ ...machine, modules: machine.modules.map((m) => (m.id === d.id ? { ...m, ...pos[d.id] } : m)) });
            setPos((s) => { const n = { ...s }; delete n[d.id]; return n; });
          }
        }}
        onDragOver={(e) => { if (onDropPart && e.dataTransfer.types.includes("text/x-eda-part")) e.preventDefault(); }}
        onDrop={(e) => {
          const k = e.dataTransfer.getData("text/x-eda-part");
          if (!k || !onDropPart) return;
          e.preventDefault();
          const q = toSvg(e.clientX, e.clientY);
          onDropPart(k as ModuleKind, { x: Math.max(285, Math.min(BENCH_W - 140, q.x - 70)), y: Math.max(0, Math.min(BENCH_H - 180, q.y - 80)) });
        }}
      >
        <defs>
          <pattern id="bench-grid" width="20" height="20" patternUnits="userSpaceOnUse">
            <circle cx="10" cy="10" r="1" fill="#1e293b" />
          </pattern>
        </defs>
        <rect width={BENCH_W} height={BENCH_H} fill="url(#bench-grid)" />

        {/* The board */}
        <rect x="8" y="6" width="262" height={BENCH_H - 12} rx="10" fill="#f1f5f9" stroke="#94a3b8" />
        <rect x="40" y="6" width="56" height="26" fill="#9ca3af" stroke="#6b7280" />
        <text x="68" y="24" textAnchor="middle" fontSize="9" fill="#111827">USB</text>
        <text x="20" y="54" fontSize="13" fontWeight="bold" fill="#0f172a">NUCLEO-F767ZI</text>
        <rect x="40" y="250" width="110" height="110" rx="4" fill="#111827" />
        <text x="95" y="300" textAnchor="middle" fontSize="10" fill="#e5e7eb">STM32</text>
        <text x="95" y="314" textAnchor="middle" fontSize="10" fill="#e5e7eb">F767ZI</text>
        {[["PB0", "LD1", "#22c55e", 90], ["PB7", "LD2", "#3b82f6", 120], ["PB14", "LD3", "#ef4444", 150]].map(([pin, id, c, y]) => {
          const used = machine.modules.find((m) => m.board && m.pin === pin);
          return (
            <g key={id as string} className={editing ? "editable" : ""} onClick={() => editing && onToggleBoard?.(pin as string)}>
              <title>{editing ? (used ? `Stop using ${id}` : `Use ${id} in the flowchart (no wires needed)`) : (id as string)}</title>
              <rect x="22" y={(y as number) - 12} width="118" height="24" fill="transparent" />
              {boardLed(pin as string) && <circle cx="40" cy={y as number} r="12" fill={c as string} opacity="0.35" />}
              <rect x="32" y={(y as number) - 5} width="16" height="10" rx="2" fill={boardLed(pin as string) ? (c as string) : "#cbd5e1"} stroke={used ? "#0891b2" : "#64748b"} strokeWidth={used ? 2.5 : 1} />
              <text x="56" y={(y as number) + 4} fontSize="11" fill="#334155" fontWeight={used ? "bold" : "normal"}>{used ? `${id} · "${used.name}"` : id}</text>
            </g>
          );
        })}
        {(() => {
          const b1 = machine.modules.find((m) => m.board && m.pin === "PC13");
          const down = !!mcu && mcu.pinLevel("C", 13) === 1;
          return (
            <g className={editing || (live && b1 && !live.realBoard) ? "editable" : ""}
              onClick={() => editing && onToggleBoard?.("PC13")}
              onPointerDown={() => { if (live && b1 && !live.realBoard) { mcu!.setButton(true); live.redraw(); } }}
              onPointerUp={() => { if (live && b1 && !live.realBoard) { mcu!.setButton(false); live.redraw(); } }}
              onPointerLeave={() => { if (live && b1 && !live.realBoard && mcu!.buttonPressed) { mcu!.setButton(false); live.redraw(); } }}>
              <title>{editing ? (b1 ? "Stop using B1" : "Use B1 in the flowchart (no wires needed)") : live?.realBoard ? "Press the real B1" : "Press B1"}</title>
              {b1 && <circle cx="60" cy="440" r="23" fill="none" stroke="#0891b2" strokeWidth="3" />}
              <circle cx="60" cy={down ? 442 : 440} r="16" fill={down ? "#1e40af" : "#2563eb"} stroke="#1e3a8a" strokeWidth="3" />
              <text x="84" y="436" fontSize="11" fill="#334155" fontWeight={b1 ? "bold" : "normal"}>{b1 ? `B1 · "${b1.name}"` : "B1 (on board)"}</text>
              <text x="84" y="450" fontSize="9" fill="#64748b">{b1 ? "PC13, pressed = 1" : editing ? "click to use it" : ""}</text>
            </g>
          );
        })()}
        {editing && <text x="20" y="190" fontSize="9" fill="#64748b">Click LD1–LD3 or B1 to use them</text>}
        <text x="20" y={BENCH_H - 20} fontSize="9" fill="#64748b">Header pins →</text>

        {/* Header pins */}
        {HEADER.map((h, i) => {
          const y = pinY(i);
          const used = machine.wires.some((w) => w.pin === h.pin);
          const ok = okPins?.has(h.pin);
          const dim = okPins && !ok;
          return (
            <g key={h.pin} className={editing ? "hpin editable" : "hpin"} opacity={dim ? 0.35 : 1}
              onClick={() => { if (editing && selMod && selTerm) connect(selMod, selTerm, h.pin); else if (editing) onMessage?.("Click a leg or wire end of a part first, then the board pin to connect it to."); }}>
              <title>{`${h.pin}${h.label ? ` (${h.label})` : ""}`}</title>
              <rect x="150" y={y - 4} width="120" height="19" fill={ok ? "#bbf7d0" : "transparent"} />
              <text x="256" y={y + 9} textAnchor="end" fontSize="11" fill={h.pin === "GND" ? "#111827" : h.pin === "3V3" || h.pin === "5V" ? "#b91c1c" : "#1e293b"} fontWeight={used ? "bold" : "normal"}>
                {h.pin.startsWith("P") ? `${h.label ? `${h.label} · ` : ""}${h.pin}` : h.label}
              </text>
              <rect x={PIN_X} y={y} width="11" height="11" fill={used ? "#eab308" : "#ca8a04"} stroke="#713f12" />
              <rect x={PIN_X + 3} y={y + 3} width="5" height="5" fill="#1c1917" />
            </g>
          );
        })}

        {wires}

        {/* Parts */}
        {machine.modules.filter((m) => !m.board).map((m) => {
          const p = at(m);
          const info = kindInfo(m.kind);
          return (
            <g key={m.id} transform={`translate(${p.x} ${p.y})`}>
              <g
                className={editing ? "part editable" : "part"}
                onPointerDown={(e) => {
                  if (live) {
                    if (m.kind === "button" && m.pin && !live.realBoard) { live.runner.mcu.pressPin(m.pin[1], Number(m.pin.slice(2)), true); live.redraw(); }
                    if (m.kind === "knob" || m.kind === "temp") {
                      (e.target as Element).setPointerCapture?.(e.pointerId);
                      drag.current = { id: `turn:${m.id}`, dx: e.clientY, dy: m.kind === "knob" ? live.runner.mcu.analog[m.pin] ?? 0 : live.runner.mcu.temperature };
                    }
                    return;
                  }
                  if (!editing) return;
                  const q = toSvg(e.clientX, e.clientY);
                  drag.current = { id: m.id, dx: q.x - p.x, dy: q.y - p.y };
                }}
                onPointerUp={() => {
                  if (live && m.kind === "button" && m.pin) { live.runner.mcu.pressPin(m.pin[1], Number(m.pin.slice(2)), false); live.redraw(); }
                  if (drag.current?.id.startsWith("turn:")) drag.current = null;
                }}
                onPointerLeave={() => { if (live && m.kind === "button" && m.pin && live.runner.mcu.grounded.has(m.pin.slice(1))) { live.runner.mcu.pressPin(m.pin[1], Number(m.pin.slice(2)), false); live.redraw(); } }}
                onPointerMove={(e) => {
                  const d = drag.current;
                  if (!live || !d || d.id !== `turn:${m.id}`) return;
                  const dy = d.dx - e.clientY;
                  if (m.kind === "knob") live.runner.mcu.analog[m.pin] = Math.max(0, Math.min(3.3, d.dy + (dy / 150) * 3.3));
                  else live.runner.mcu.temperature = Math.max(-10, Math.min(50, Math.round((d.dy + dy / 4) * 2) / 2));
                  live.redraw();
                }}
                onWheel={(e) => {
                  if (!live) return;
                  if (m.kind === "knob") live.runner.mcu.analog[m.pin] = Math.max(0, Math.min(3.3, (live.runner.mcu.analog[m.pin] ?? 0) + (e.deltaY < 0 ? 0.066 : -0.066)));
                  else if (m.kind === "temp") live.runner.mcu.temperature = Math.max(-10, Math.min(50, live.runner.mcu.temperature + (e.deltaY < 0 ? 0.5 : -0.5)));
                  else return;
                  live.redraw();
                }}
                style={{ cursor: editing ? "grab" : live && (m.kind === "button" || m.kind === "knob" || m.kind === "temp") ? (m.kind === "button" ? "pointer" : "ns-resize") : "default", touchAction: "none" }}
              >
                <rect x="0" y="0" width="140" height="185" fill="transparent" />
                <text x="70" y="14" textAnchor="middle" fontSize="12" fill="#e2e8f0">{info.icon} {m.name}</text>
                <PartArt m={m} live={live} toneHz={m.kind === "buzzer" ? toneHz : 0} />
              </g>
              {TERMINALS[m.kind].map((t) => {
                const tp = TERM_POS[m.kind][t.id];
                const wired = machine.wires.some((w) => w.mod === m.id && w.term === t.id);
                const isSel = sel?.mod === m.id && sel.term === t.id;
                return (
                  <g key={t.id} className={editing ? "term editable" : "term"}
                    onClick={() => { if (!editing) return; setSel(isSel ? null : { mod: m.id, term: t.id }); onMessage?.(isSel ? "" : `Now click the board pin for ${m.name}'s ${t.label}. Green pins fit.`); }}>
                    <title>{`${t.label}${wired ? "" : " (not wired)"}`}</title>
                    <circle cx={tp.x} cy={tp.y} r={isSel ? 8 : 6} fill={wired ? t.color : "#0f172a"} stroke={isSel ? "#22d3ee" : wired ? "#e2e8f0" : "#f87171"} strokeWidth={isSel ? 3 : 2} />
                  </g>
                );
              })}
              {editing && (
                <text x="70" y="200" textAnchor="middle" fontSize="9" fill="#94a3b8">
                  {TERMINALS[m.kind].map((t) => t.label).join(" · ")}
                </text>
              )}
            </g>
          );
        })}
      </svg>
      {buzzer && live && <label className="small"><input type="checkbox" checked={sound} onChange={(e) => setSound(e.target.checked)} /> Play the buzzer through your speakers</label>}
    </div>
  );
}
