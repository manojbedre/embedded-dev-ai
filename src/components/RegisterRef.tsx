"use client";
import { findRegister } from "@/sim/registers";
import { registerInfo } from "@/sim/reference";
import type { Runner } from "@/sim/runtime";
import { DOCS } from "@/content/lessons";

const hex = (v: number) => "0x" + (v >>> 0).toString(16).toUpperCase().padStart(8, "0");

/** Bit positions a line of code shifts to, such as 28 in (1U << 28) or 6 in (3U << (3 * 2)). */
export function shiftedBits(line: string): Set<number> {
  const out = new Set<number>();
  const re = /<<\s*(\(?[\d\s*+\-()]+\)?)/g;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    const expr = m[1].trim();
    if (!/^[\d\s*+\-()]+$/.test(expr)) continue;
    let opens = 0;
    let cut = expr.length;
    for (let i = 0; i < expr.length; i++) {
      if (expr[i] === "(") opens++;
      else if (expr[i] === ")") { if (--opens < 0) { cut = i; break; } }
    }
    try {
      const v = Function(`"use strict"; return (${expr.slice(0, cut)});`)();
      if (Number.isInteger(v) && v >= 0 && v < 32) out.add(v);
    } catch { /* not a plain number */ }
  }
  return out;
}

const DECODE: Record<string, string[]> = {
  MODER: ["input", "output", "alternate function", "analog"],
  PUPDR: ["no pull", "pull-up", "pull-down", "reserved"],
  OSPEEDR: ["low", "medium", "high", "very high"],
  OTYPER: ["push-pull", "open-drain"],
};

/** What a field's current value means, where the meaning is a fixed list. */
function decode(reg: string, field: string, v: number): string {
  if (DECODE[reg]) return DECODE[reg][v] ?? "";
  if (reg === "AFR") return `AF${v}`;
  if (/^OC\dM$/.test(field)) return ["frozen", "active on match", "inactive on match", "toggle", "force low", "force high", "PWM mode 1", "PWM mode 2"][v];
  return "";
}

export function RegisterRef({ target, line, runner }: { target: { periph: string; reg: string; index?: number } | null; line: string; runner: Runner }) {
  if (!target) {
    return (
      <div className="regref muted small">
        <b>Register reference.</b> Click on any register in your code, such as GPIOB-&gt;MODER, to see what it does, its bits and its live value here.
      </div>
    );
  }
  const info = registerInfo(target.periph, target.reg, target.index);
  const def = findRegister(target.periph, target.reg);
  if (!info || !def) return null;
  const snap = runner.mcu.snapshot();
  const key = target.index !== undefined ? `${target.periph}.${target.reg}[${target.index}]` : `${target.periph}.${target.reg}`;
  const value = snap[key] ?? 0;
  const touched = shiftedBits(line);
  const fields = [...def.fields].sort((a, b) => b.lo - a.lo);
  const hot = (lo: number, hi: number) => [...touched].some((b) => b >= lo && b <= hi);
  const doc = info.section.startsWith("RM0410") ? DOCS.RM0410 : null;

  return (
    <div className="regref">
      <div className="regref-head">
        <span className="mono strong">{target.periph}-&gt;{target.reg}{target.index !== undefined ? `[${target.index}]` : ""}</span>
        <span className="mono small muted">{hex(info.address)} · reset {hex(info.reset)} · {info.access}</span>
      </div>
      <p className="small">{info.about}</p>
      <div className="small muted">
        Manual: {doc ? <a href={doc.url} target="_blank" rel="noreferrer">{info.section}</a> : info.section}
      </div>
      <div className="small">
        Value now: <span className="mono strong">{hex(value)}</span>
        {touched.size > 0 && <span className="muted"> · fields this line touches are highlighted</span>}
      </div>
      <div className="regref-fields">
        <table className="small">
          <thead><tr><th>Field</th><th>Bits</th><th>Now</th><th>Meaning</th></tr></thead>
          <tbody>
            {fields.map((f) => {
              const w = f.hi - f.lo + 1;
              const v = w === 32 ? value >>> 0 : (value >>> f.lo) & ((1 << w) - 1);
              return (
                <tr key={f.name} className={hot(f.lo, f.hi) ? "hot" : ""}>
                  <td className="mono">{f.name}</td>
                  <td className="mono">{f.hi === f.lo ? f.lo : `${f.hi}:${f.lo}`}</td>
                  <td className="mono">{w > 4 ? `0x${v.toString(16).toUpperCase()}` : v.toString(2).padStart(w, "0")}</td>
                  <td>{f.desc}{decode(target.reg, f.name, v) && <b>: {decode(target.reg, f.name, v)}</b>}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
