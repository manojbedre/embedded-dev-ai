"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { bridge } from "@/hw/bridge";
import { useBridgeStatus } from "@/hw/useBridge";

const BASE = process.env.NEXT_PUBLIC_BASE_PATH || "";
const FIRMWARE = `${BASE}/firmware/eda-bridge-f767zi.bin`;
const GPIOB = 0x40020400;
const LEDS = [
  { id: "LD1", color: "green", pin: 0 },
  { id: "LD2", color: "blue", pin: 7 },
  { id: "LD3", color: "red", pin: 14 },
];

export function BoardSetup() {
  const status = useBridgeStatus();
  const [odr, setOdr] = useState(0);
  const [, tick] = useState(0);
  useEffect(() => {
    const t = setInterval(() => tick((n) => n + 1), 100);
    return () => clearInterval(t);
  }, []);

  const toggle = (pin: number) => {
    const next = odr ^ (1 << pin);
    setOdr(next);
    bridge.write(GPIOB + 0x00, 0x280 | (1 << 0) | (1 << 14) | (1 << 28)); // PB0, PB7, PB14 outputs
    bridge.write(GPIOB + 0x14, next);
  };
  const inputs = bridge.inputs;
  const b1 = inputs ? ((inputs[2] >> 13) & 1) === 1 : false;

  return (
    <div className="page narrow board-setup">
      <h1>Connect your NUCLEO-F767ZI</h1>
      <p className="lead">
        Run any lesson on the real board: the code runs in your browser and every register write goes to the chip over USB, so the real
        LEDs, pins and button follow your code.
      </p>

      <h2>1. Flash the bridge firmware (once, and again after updates)</h2>
      <p className="small">
        Current version: <b>v4</b> (it can now switch the chip's clock up to 216 MHz for the clock project, and refuses any clock change that would crash the chip).
        {status === "connected" && (bridge.version >= 4 ? " Your board is up to date." : ` Your board has v${bridge.version}: flash the new file below.`)}
      </p>
      <ol>
        <li>Plug the board into your computer with the USB cable on the ST-LINK side (the end with the small debugger chip).</li>
        <li>A USB drive called <b>NODE_F767ZI</b> appears.</li>
        <li>
          <a className="button primary" href={FIRMWARE} download>Download eda-bridge-f767zi.bin</a> (2 KB) and drag it onto that drive.
          The COM LED flickers while it programs, then the drive reappears.
        </li>
        <li>Press the black <b>RESET</b> button.</li>
      </ol>
      <p className="small muted">
        No NODE_F767ZI drive? Update the ST-LINK firmware with ST&apos;s ST-LINK upgrade tool, or write the .bin at address 0x08000000 with
        STM32CubeProgrammer. To go back to your own projects later, just flash them as usual from STM32CubeIDE.
      </p>

      <h2>2. Connect</h2>
      <p>Use Chrome or Edge on a computer. Pick the port named <b>STLink Virtual COM Port</b> (or STM32 STLink).</p>
      <div className="row">
        {status === "connected" ? (
          <>
            <span className="badge ok">Connected{bridge.monitor ? ": your flashed program (live view)" : bridge.plain ? ": plain serial (your own program)" : ": bridge firmware"}</span>
            <button onClick={() => bridge.disconnect()}>Disconnect</button>
          </>
        ) : (
          <button className="primary" onClick={() => bridge.connect()} disabled={status === "connecting"}>
            {status === "connecting" ? "Connecting…" : "Connect board"}
          </button>
        )}
      </div>
      {(status === "error" || status === "unsupported") && <div className="note error">{bridge.error}</div>}
      <p className="small muted">Close STM32CubeIDE&apos;s serial console, PuTTY or any other program using the port first.</p>

      <h2>3. Test it</h2>
      {status !== "connected" ? (
        <p className="muted">Connect the board to try its LEDs and button here.</p>
      ) : (
        <>
          <div className="row">
            {LEDS.map((l) => (
              <button key={l.id} onClick={() => toggle(l.pin)}>
                {(odr >> l.pin) & 1 ? "Turn off" : "Turn on"} {l.id} ({l.color})
              </button>
            ))}
          </div>
          <p>
            Blue button B1:{" "}
            <span className={`lvl ${b1 ? "hi" : "lo"}`}>{b1 ? "PRESSED" : "released"}</span>{" "}
            <span className="small muted">press it on the board</span>
          </p>
          <table className="pins">
            <thead><tr><th>Port</th><th>IDR (live from the chip)</th></tr></thead>
            <tbody>
              {"ABCDEFG".split("").map((p, i) => (
                <tr key={p}>
                  <td className="mono">GPIO{p}</td>
                  <td className="mono">{inputs ? inputs[i].toString(2).padStart(16, "0").replace(/(.{4})/g, "$1 ") : "…"}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <p className="small muted">Wire a switch or sensor to any free pin and you will see its bit change here.</p>
          <p>
            Working? Open any <Link href="/learn/">lesson</Link>, choose <b>Run on: Real board</b> above the editor, and press Build and run.
          </p>
        </>
      )}

      <h2>How it works and its limits</h2>
      <ul>
        <li>The bridge firmware listens on USART3 (PD8/PD9), the ST-LINK virtual COM port, at 115200 baud.</li>
        <li>Your program is interpreted in the browser. GPIO, clock-enable, timer (TIM2 to TIM4) and ADC1 writes are copied to the chip, so PWM really dims the LEDs and the ADC reads the real pins. EXTI, NVIC and interrupts are emulated in the browser using the real pin levels, so interrupts react to the real button.</li>
        <li>Each write takes about 1 ms over USB, so very fast loops are slowed down. Use delays when you toggle pins quickly.</li>
        <li>USART3 carries the link, so UART lessons print to the on-screen terminal. The bridge also refuses writes that would break the link (PD8/PD9, USART3) or the debugger pins (PA13/PA14).</li>
        <li>Flashing your own compiled code onto the board is the next step on the roadmap.</li>
      </ul>
    </div>
  );
}
