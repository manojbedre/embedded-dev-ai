"use client";
import { useEffect, useState } from "react";
import { ADC_PINS, TIMER_PINS } from "@/sim/registers";

const timerOf = (port: string, pin: number) => TIMER_PINS.find((t) => t.port === port && t.pin === pin)?.tim ?? "TIM3";
import type { Runner } from "@/sim/runtime";

const LED_COLORS: Record<string, string> = { LD1: "#22c55e", LD2: "#3b82f6", LD3: "#ef4444" };

const MODE_NAMES = ["input", "output", "alt func", "analog"];

const PINS = [
  { port: "B", pin: 0, wired: "LD1 green LED" },
  { port: "B", pin: 7, wired: "LD2 blue LED" },
  { port: "B", pin: 14, wired: "LD3 red LED" },
  { port: "C", pin: 13, wired: "B1 user button" },
  { port: "D", pin: 8, wired: "USART3 TX to ST-Link" },
  { port: "D", pin: 9, wired: "USART3 RX from ST-Link" },
];

/** A 2D top view of the NUCLEO-F767ZI with live LEDs and a pressable user button. */
export function BoardView({ runner, onReset, realBoard = false }: { runner: Runner; onReset: () => void; realBoard?: boolean }) {
  const mcu = runner.mcu;
  // On the real board B1 is read from the chip, so the drawn button only shows the real state.
  const press = (down: boolean) => { if (!realBoard) mcu.setButton(down); };
  const led = (id: string, x: number, y: number) => {
    const b = mcu.ledBrightness(id);
    const on = b > 0;
    // Perceived brightness is closer to the square root of the duty cycle than to the duty cycle itself.
    const look = Math.sqrt(b);
    return (
      <g key={id}>
        {on && <circle cx={x} cy={y} r={16} fill={LED_COLORS[id]} opacity={0.35 * look} filter="url(#glow)" />}
        <rect x={x - 6} y={y - 4} width={12} height={8} rx={2} fill="#d4d4d8" stroke="#71717a" strokeWidth={0.8} />
        {on && <rect x={x - 6} y={y - 4} width={12} height={8} rx={2} fill={LED_COLORS[id]} opacity={0.25 + 0.75 * look} />}
        {on && b < 0.995 && <text x={x} y={y - 9} textAnchor="middle" className="silk">{Math.round(b * 100)}%</text>}
        <text x={x} y={y + 18} textAnchor="middle" className="silk">{id}</text>
      </g>
    );
  };
  const txActive = mcu.uartOut.length > 0 && runner.state === "running";

  return (
    <div className="board">
      <svg viewBox="0 0 640 300" role="img" aria-label="NUCLEO-F767ZI board">
        <defs>
          <filter id="glow" x="-1" y="-1" width="3" height="3">
            <feGaussianBlur stdDeviation="5" />
          </filter>
        </defs>
        {/* PCB */}
        <rect x={10} y={10} width={620} height={280} rx={14} fill="#f4f4f5" stroke="#a1a1aa" strokeWidth={1.5} />
        {/* ST-LINK section */}
        <rect x={10} y={10} width={150} height={280} rx={14} fill="#e4e4e7" />
        <line x1={160} y1={14} x2={160} y2={286} stroke="#a1a1aa" strokeDasharray="4 4" />
        <text x={85} y={36} textAnchor="middle" className="silk strong">ST-LINK V2-1</text>
        <rect x={0} y={130} width={34} height={36} rx={4} fill="#a1a1aa" stroke="#52525b" />
        <text x={40} y={182} className="silk">USB: power,</text>
        <text x={40} y={194} className="silk">flash, UART</text>
        <rect x={60} y={70} width={50} height={50} rx={4} fill="#27272a" />
        <text x={85} y={99} textAnchor="middle" className="chip-text small">STM32F103</text>
        <circle cx={60} cy={225} r={6} fill={txActive ? "#f59e0b" : "#d4d4d8"} stroke="#71717a" />
        <text x={72} y={229} className="silk">COM</text>
        {/* Morpho headers */}
        {Array.from({ length: 34 }, (_, i) => (
          <g key={i}>
            <circle cx={185 + i * 12} cy={24} r={2.6} fill="#a16207" />
            <circle cx={185 + i * 12} cy={32} r={2.6} fill="#a16207" />
            <circle cx={185 + i * 12} cy={268} r={2.6} fill="#a16207" />
            <circle cx={185 + i * 12} cy={276} r={2.6} fill="#a16207" />
          </g>
        ))}
        {/* MCU */}
        <g>
          {Array.from({ length: 18 }, (_, i) => (
            <g key={i} fill="#9ca3af">
              <rect x={292 + i * 5} y={92} width={2} height={8} />
              <rect x={292 + i * 5} y={196} width={2} height={8} />
              <rect x={280} y={104 + i * 5} width={8} height={2} />
              <rect x={384} y={104 + i * 5} width={8} height={2} />
            </g>
          ))}
          <rect x={288} y={100} width={96} height={96} rx={4} fill="#18181b" />
          <circle cx={298} cy={110} r={3} fill="#3f3f46" />
          <text x={336} y={142} textAnchor="middle" className="chip-text">STM32</text>
          <text x={336} y={158} textAnchor="middle" className="chip-text">F767ZI</text>
          <text x={336} y={174} textAnchor="middle" className="chip-text small">Cortex-M7 · 216 MHz</text>
        </g>
        {/* Ethernet */}
        <rect x={560} y={96} width={70} height={84} rx={4} fill="#a1a1aa" stroke="#52525b" />
        <rect x={572} y={116} width={46} height={44} rx={2} fill="#3f3f46" />
        <text x={595} y={196} textAnchor="middle" className="silk">ETHERNET</text>
        {/* User USB */}
        <rect x={600} y={210} width={30} height={30} rx={3} fill="#a1a1aa" stroke="#52525b" />
        <text x={585} y={256} textAnchor="middle" className="silk">USB USER</text>
        {/* LEDs */}
        {led("LD1", 470, 210)}
        {led("LD2", 500, 210)}
        {led("LD3", 530, 210)}
        {/* Buttons */}
        <g
          className="btn"
          onPointerDown={(e) => { (e.target as Element).setPointerCapture?.(e.pointerId); press(true); }}
          onPointerUp={() => press(false)}
          onPointerCancel={() => press(false)}
          onKeyDown={(e) => { if (e.key === " " || e.key === "Enter") press(true); }}
          onKeyUp={() => press(false)}
          tabIndex={0}
          role="button"
          aria-label={realBoard ? "B1 user button, shows the real button" : "B1 user button, hold to press"}
        >
          <rect x={190} y={190} width={44} height={44} rx={6} fill="#d4d4d8" stroke="#71717a" />
          <circle cx={212} cy={212} r={mcu.buttonPressed ? 13 : 15} fill={mcu.buttonPressed ? "#1d4ed8" : "#2563eb"} />
          <text x={212} y={250} textAnchor="middle" className="silk strong">B1 USER</text>
          {realBoard && <text x={212} y={262} textAnchor="middle" className="silk">press the real one</text>}
        </g>
        <g className="btn" onClick={onReset} role="button" aria-label="B2 reset button" tabIndex={0}>
          <rect x={250} y={196} width={34} height={34} rx={6} fill="#d4d4d8" stroke="#71717a" />
          <circle cx={267} cy={213} r={11} fill="#18181b" />
          <text x={267} y={250} textAnchor="middle" className="silk">B2 RESET</text>
        </g>
        <text x={470} y={60} className="silk strong">NUCLEO-F767ZI</text>
      </svg>
      <AnalogKnobs runner={runner} realBoard={realBoard} />
      <table className="pins">
        <thead>
          <tr><th>Pin</th><th>Mode</th><th>Level</th><th>Wired to</th></tr>
        </thead>
        <tbody>
          {PINS.map((p) => {
            const lvl = mcu.pinLevel(p.port, p.pin);
            const duty = mcu.pwmDuty(p.port, p.pin);
            return (
              <tr key={`${p.port}${p.pin}`}>
                <td className="mono">P{p.port}{p.pin}</td>
                <td>{mcu.mirror ? "real pin" : MODE_NAMES[mcu.pinMode(p.port, p.pin)]}</td>
                <td>
                  {duty !== null && mcu.timerPeriodMs(timerOf(p.port, p.pin)) < 20
                    ? <span className="lvl hi">PWM {Math.round(duty * 100)}%</span>
                    : <span className={`lvl ${lvl ? "hi" : "lo"}`}>{lvl ? "HIGH" : "LOW"}</span>}
                </td>
                <td>{p.wired}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}


/** Signal generator frequencies: off, then 1 Hz to 20 kHz in roughly 1-2-5 steps. */
const GEN_STEPS = [0, 1, 2, 5, 10, 20, 25, 50, 60, 100, 120, 200, 250, 300, 400, 440, 500, 600, 750, 800, 1000, 1200, 1500, 2000, 2500, 3000, 4000, 5000, 6000, 7500, 8000, 10000, 12000, 12500, 15000, 16000, 17500, 18000, 19000, 19500, 20000];

/** Knobs for the analog header pins A0..A2. On a real board the ADC reads the real pins instead. */
const PIN_KEY = "eda.adcFromPin.v1";
const loadPinChoice = (): number[] => { try { return JSON.parse(localStorage.getItem(PIN_KEY) ?? "[]"); } catch { return []; } };

function AnalogKnobs({ runner, realBoard }: { runner: Runner; realBoard: boolean }) {
  const mcu = runner.mcu;
  const [, redraw] = useState(0);
  // Which channels read the real pin (a knob wired to it). Default: the web slider, because an
  // unconnected pin just floats near 0 V.
  const [fromPin, setFromPin] = useState<number[]>([]);
  useEffect(() => { setFromPin(loadPinChoice()); }, []);
  mcu.adcFromPin = new Set(fromPin);
  const togglePin = (ch: number, on: boolean) => {
    const next = on ? [...new Set([...fromPin, ch])] : fromPin.filter((c) => c !== ch);
    setFromPin(next);
    try { localStorage.setItem(PIN_KEY, JSON.stringify(next)); } catch { /* ignore */ }
  };
  return (
    <div className="knobs small">
      {ADC_PINS.filter((a) => a.header).map((a) => {
        const key = `P${a.port}${a.pin}`;
        const usePin = realBoard && fromPin.includes(a.ch);
        const real = usePin ? mcu.externalAdc[a.ch] : undefined;
        const volts = real !== undefined ? (real / 4095) * 3.3 : mcu.analog[key] ?? 0;
        return (
          <label key={key} className="knob">
            <span className="mono">{a.header} · {key} · ADC ch {a.ch}</span>
            <input
              type="range" min={0} max={3.3} step={0.01} value={volts} disabled={usePin}
              onChange={(e) => { mcu.analog[key] = Number(e.target.value); redraw((n) => n + 1); }}
              aria-label={`Voltage on ${a.header} (${key})`}
            />
            <span className="mono">{volts.toFixed(2)} V</span>
            {realBoard && (
              <span className="muted">
                <select value={usePin ? "pin" : "web"} onChange={(e) => togglePin(a.ch, e.target.value === "pin")} aria-label={`Source for ${a.header}`}>
                  <option value="web">web slider</option>
                  <option value="pin">real pin (knob wired to {a.header})</option>
                </select>
                {usePin && real === undefined ? " read when your code converts it" : ""}
              </span>
            )}
          </label>
        );
      })}
      <label className="knob">
        <span className="mono">I2C sensor 0x48 · temperature</span>
        <input
          type="range" min={-10} max={50} step={0.5} value={mcu.temperature}
          onChange={(e) => { mcu.temperature = Number(e.target.value); redraw((n) => n + 1); }}
          aria-label="Temperature of the simulated I2C sensor"
        />
        <span className="mono">{mcu.temperature.toFixed(1)} °C</span>
        {realBoard && <span className="muted">The I2C and SPI sensors are simulated, also in Real board mode.</span>}
      </label>
      <label className="knob">
        <span className="mono">Signal generator · PA0 (TIM2_CH1)</span>
        <input
          type="range" min={0} max={40} step={1} value={GEN_STEPS.indexOf(mcu.signalHz) < 0 ? 0 : GEN_STEPS.indexOf(mcu.signalHz)}
          onChange={(e) => { mcu.signalHz = GEN_STEPS[Number(e.target.value)]; redraw((n) => n + 1); }}
          aria-label="Frequency of the square wave on PA0"
        />
        <span className="mono">{mcu.signalHz ? `${mcu.signalHz} Hz` : "off"}</span>
        {realBoard && <span className="muted">Simulated. On the real board, wire a signal to PA0.</span>}
      </label>
      {(mcu.i2cLog.length > 0 || mcu.spiLog.length > 0) && (
        <div className="bus mono">
          {mcu.i2cLog.length > 0 && <div>I2C1: {mcu.i2cLog.slice(-3).join(" · ")}</div>}
          {mcu.spiLog.length > 0 && (
            <div>SPI1 MOSI/MISO: {mcu.spiLog.slice(-8).map(([o, i]) => `${hex(o)}/${hex(i)}`).join(" ")}</div>
          )}
        </div>
      )}
    </div>
  );
}

const hex = (v: number) => v.toString(16).toUpperCase().padStart(2, "0");
