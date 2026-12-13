"use client";
import type { Runner } from "@/sim/runtime";

const mhz = (hz: number) => (hz ? `${+(hz / 1e6).toFixed(hz % 1e6 ? 2 : 0)} MHz` : "off");

/** Live clock tree of the simulated chip: sources, PLL, the SYSCLK switch and the buses. */
export function ClockTree({ runner }: { runner: Runner }) {
  const c = runner.mcu.clockInfo();
  const on = "#38bdf8", off = "#475569";
  const used = (name: string) => c.source === name || (c.source === "PLL" && name === c.pllSrc);
  const box = (x: number, y: number, w: number, title: string, value: string, active: boolean, sub?: string, bad?: boolean) => (
    <g>
      <rect x={x} y={y} width={w} height={sub ? 50 : 40} rx={6} fill={active ? "#0c2a3e" : "#111827"} stroke={bad ? "#ef4444" : active ? on : off} strokeWidth={active ? 2 : 1} />
      <text x={x + w / 2} y={y + 16} textAnchor="middle" fontSize={11} fill="#cbd5e1">{title}</text>
      <text x={x + w / 2} y={y + 32} textAnchor="middle" fontSize={12} fontWeight={700} fill={active ? "#e0f2fe" : "#94a3b8"}>{value}</text>
      {sub && <text x={x + w / 2} y={y + 45} textAnchor="middle" fontSize={9} fill={bad ? "#fca5a5" : "#94a3b8"}>{sub}</text>}
    </g>
  );
  const line = (x1: number, y1: number, x2: number, y2: number, active: boolean) => (
    <path d={`M${x1},${y1} H${(x1 + x2) / 2} V${y2} H${x2}`} fill="none" stroke={active ? on : off} strokeWidth={active ? 2 : 1} />
  );
  const pllOk = !c.pllProblem;
  const latBad = c.latency < c.latencyNeeded;
  return (
    <div className="clock-tree">
      <svg viewBox="0 0 780 250" width="100%" role="img" aria-label="Clock tree">
        {box(10, 20, 120, "HSI (inside chip)", "16 MHz", used("HSI"), c.hsi ? "ready" : "off")}
        {box(10, 110, 120, "HSE (from ST-LINK)", "8 MHz", used("HSE"), c.hse ? "ready (bypass)" : c.hseBypass ? "bypass set, off" : "off")}
        {line(130, 45, 170, 90, c.pllSrc === "HSI" && c.pll)}
        {line(130, 135, 170, 90, c.pllSrc === "HSE" && c.pll)}
        {box(170, 65, 70, "/ M", `${c.m}`, c.pll, mhz(c.vcoIn))}
        {line(240, 90, 260, 90, c.pll)}
        {box(260, 65, 80, "x N (VCO)", `${c.n}`, c.pll, mhz(c.vco), !pllOk)}
        {line(340, 90, 360, 90, c.pll)}
        {box(360, 65, 70, "/ P", `${c.p}`, c.pll, c.pll ? mhz(c.pllOut) : pllOk ? "PLL off" : "can't lock", !pllOk)}
        <path d="M130,30 H448 V112 H460" fill="none" stroke={c.source === "HSI" ? on : off} strokeWidth={c.source === "HSI" ? 2 : 1} />
        <path d="M130,150 H448 V128 H460" fill="none" stroke={c.source === "HSE" ? on : off} strokeWidth={c.source === "HSE" ? 2 : 1} />
        {line(430, 90, 460, 120, c.source === "PLL")}
        {box(460, 95, 80, "SYSCLK", mhz(c.sysclk), true, `from ${c.source}`)}
        {line(540, 120, 560, 120, true)}
        {box(560, 95, 90, "HCLK (CPU)", mhz(c.hclk), true, `flash ${c.latency} WS${latBad ? `, needs ${c.latencyNeeded}` : ""}`, latBad)}
        {line(650, 120, 670, 45, true)}
        {line(650, 120, 670, 185, true)}
        {box(670, 20, 85, "APB1 (≤54)", mhz(c.pclk1), true, `timers ${mhz(c.timclk1)}`, c.pclk1 > 54e6)}
        {box(670, 160, 85, "APB2 (≤108)", mhz(c.pclk2), true, `timers ${mhz(c.timclk2)}`, c.pclk2 > 108e6)}
        <text x={670} y={90} fontSize={9} fill="#94a3b8">USART3, I2C1, TIM2-4</text>
        <text x={670} y={228} fontSize={9} fill="#94a3b8">ADC1, SPI1, SYSCFG</text>
        <text x={460} y={175} fontSize={10} fill="#94a3b8">{c.sysclk > 180e6 ? `over-drive ${c.overdrive ? "on" : "OFF"}` : ""}</text>
      </svg>
      <div className="muted small">
        Blue is the path the clock takes right now. Everything that counts time (UART baud, timer prescalers, the ADC) is worked out from APB1 or APB2, so change the clock and those numbers must change too.
        {c.pllProblem && <span className="err-text"> PLL: {c.pllProblem}</span>}
      </div>
    </div>
  );
}
