"use client";
import { useRef } from "react";

/**
 * A round potentiometer knob. Turn it by dragging up/down (or around), with the mouse wheel,
 * or with the arrow keys. It sweeps 270°, like a real pot.
 */
export function Knob({
  value, min, max, step, onChange, label, display, disabled, size = 64,
}: {
  value: number; min: number; max: number; step: number;
  onChange: (v: number) => void; label: string; display: string;
  disabled?: boolean; size?: number;
}) {
  const drag = useRef<{ y: number; v: number } | null>(null);
  const clamp = (v: number) => {
    const s = Math.round((Math.min(max, Math.max(min, v)) - min) / step) * step + min;
    return Number(s.toFixed(6));
  };
  const frac = (value - min) / (max - min || 1);
  const angle = -135 + frac * 270;
  const r = size / 2;
  // Arc showing how far the knob is turned.
  const arc = (a0: number, a1: number, rad: number) => {
    const p = (a: number) => [r + rad * Math.sin((a * Math.PI) / 180), r - rad * Math.cos((a * Math.PI) / 180)];
    const [x0, y0] = p(a0); const [x1, y1] = p(a1);
    return `M ${x0} ${y0} A ${rad} ${rad} 0 ${a1 - a0 > 180 ? 1 : 0} 1 ${x1} ${y1}`;
  };
  const range = (max - min) / step;
  return (
    <div className={`rknob${disabled ? " off" : ""}`}>
      <svg
        width={size} height={size} viewBox={`0 0 ${size} ${size}`}
        role="slider" tabIndex={disabled ? -1 : 0} aria-label={label}
        aria-valuemin={min} aria-valuemax={max} aria-valuenow={value} aria-valuetext={display}
        aria-disabled={disabled || undefined}
        onPointerDown={(e) => {
          if (disabled) return;
          (e.target as Element).setPointerCapture?.(e.pointerId);
          drag.current = { y: e.clientY, v: value };
        }}
        onPointerMove={(e) => {
          if (!drag.current || disabled) return;
          // 150 px of vertical drag turns the knob end to end.
          const dv = ((drag.current.y - e.clientY) / 150) * (max - min);
          onChange(clamp(drag.current.v + dv));
        }}
        onPointerUp={() => { drag.current = null; }}
        onPointerCancel={() => { drag.current = null; }}
        onWheel={(e) => {
          if (disabled) return;
          e.preventDefault();
          const n = Math.max(1, Math.round(range / 50));
          onChange(clamp(value + (e.deltaY < 0 ? n : -n) * step));
        }}
        onKeyDown={(e) => {
          if (disabled) return;
          const big = Math.max(1, Math.round(range / 10));
          const k: Record<string, number> = { ArrowUp: 1, ArrowRight: 1, ArrowDown: -1, ArrowLeft: -1, PageUp: big, PageDown: -big };
          if (e.key === "Home") { onChange(min); e.preventDefault(); return; }
          if (e.key === "End") { onChange(max); e.preventDefault(); return; }
          if (k[e.key]) { onChange(clamp(value + k[e.key] * step)); e.preventDefault(); }
        }}
        style={{ touchAction: "none", cursor: disabled ? "default" : "ns-resize" }}
      >
        <path d={arc(-135, 135, r - 3)} className="rknob-track" />
        {frac > 0.001 && <path d={arc(-135, -135 + Math.min(frac, 0.9999) * 270, r - 3)} className="rknob-fill" />}
        <circle cx={r} cy={r} r={r - 9} className="rknob-body" />
        {Array.from({ length: 11 }, (_, i) => {
          const a = ((-135 + i * 27) * Math.PI) / 180;
          return <line key={i} x1={r + (r - 9) * Math.sin(a)} y1={r - (r - 9) * Math.cos(a)} x2={r + (r - 13) * Math.sin(a)} y2={r - (r - 13) * Math.cos(a)} className="rknob-tick" />;
        })}
        <g transform={`rotate(${angle} ${r} ${r})`}>
          <line x1={r} y1={r - 4} x2={r} y2={14} className="rknob-pointer" />
        </g>
      </svg>
      <span className="mono rknob-value">{display}</span>
    </div>
  );
}
