"use client";
import { useEffect, useState } from "react";
import { CompileError } from "@/sim/parser";
import { compileForFlash } from "@/flash/compile";
import { canFlashDirectly, downloadBin, flashToBoard } from "@/flash/flasher";
import { bridge } from "@/hw/bridge";

let monitorRef = false;

type Msg = { kind: "ok" | "warn" | "err" | "info"; text: string } | null;

/** Compile the editor's code for the real chip and put it on the board. */
export function FlashBar({ source, name, mapLine, runLabel }: {
  source: () => string; name: string; mapLine?: (line: number) => string;
  /** A bigger, plainer button for the Pro level, such as "Run on my real board". */
  runLabel?: string;
}) {
  const [msg, setMsg] = useState<Msg>(null);
  const [busy, setBusy] = useState(false);
  const file = `${name}.bin`;
  // Only known in the browser: decide after the first render so the server HTML matches.
  const [direct, setDirect] = useState(false);
  useEffect(() => setDirect(canFlashDirectly()), []);

  const build = () => {
    try {
      if (/\b(xTaskCreate|vTaskStartScheduler)\s*\(/.test(source())) {
        setMsg({ kind: "err", text: "FreeRTOS programs run in the simulator here. To run one on your board, create an STM32CubeIDE project for the NUCLEO-F767ZI, turn on FREERTOS (CMSIS_V2) in the .ioc file, and paste your tasks in; the \"FreeRTOS vs CubeIDE\" tab shows the matching names." });
        return null;
      }
      const img = compileForFlash(source());
      monitorRef = img.monitor;
      return img.bin;
    } catch (e) {
      const where = e instanceof CompileError && mapLine ? `${mapLine(e.line)}: ` : "";
      const text = e instanceof CompileError ? e.message.replace(/^Line \d+: /, "") : String((e as Error).message);
      setMsg({ kind: "err", text: `Can't build for the board. ${where}${text}` });
      return null;
    }
  };

  const flash = async (forcePick = false) => {
    const bin = build();
    if (!bin) return;
    if (!canFlashDirectly()) {
      downloadBin(bin, file);
      setMsg({ kind: "info", text: `This browser can't write to the board directly, so ${file} was downloaded (${bin.length} bytes). Drag it onto the NODE_F767ZI drive.` });
      return;
    }
    setBusy(true);
    setMsg({ kind: "info", text: "Writing to the board… (the first time, choose the NODE_F767ZI drive). Checking that it really flashed takes a few seconds." });
    const r = await flashToBoard(bin, file, forcePick);
    setBusy(false);
    if (r.ok) {
      setMsg({
        kind: r.warn ? "warn" : "ok",
        text: `${r.warn ? r.warn + " " : ""}Sent ${bin.length} bytes. The COM LED flickers while it flashes, then your program starts on its own. ` +
          (monitorRef
            ? "It also reports its pins over USB, so once the board is connected the live view below shows what it is doing."
            : "This program uses USART3 or SysTick itself, so it can't report its pins: watch the board directly."),
      });
      if (monitorRef) {
        void bridge.reconnectAfterFlash().then(() => {
          if (bridge.status !== "connected") {
            setMsg({ kind: "warn", text: "Your program is on the board and running. To see it here and use the virtual buttons and knobs, press Connect board above once (choose the STLink port). After that it reconnects by itself." });
          } else {
            setMsg({ kind: "ok", text: "Running on your board and connected: the bench shows the real board, and pressing virtual buttons or turning virtual knobs here reaches the real program." });
          }
        });
      }
    } else if (r.cancelled) setMsg(null);
    else if (r.notFlashed) {
      downloadBin(bin, file);
      setMsg({ kind: "warn", text: `${r.error} ${file} has been downloaded for you.` });
    }
    else setMsg({ kind: "err", text: r.error });
  };

  const download = () => {
    const bin = build();
    if (!bin) return;
    downloadBin(bin, file);
    setMsg({ kind: "info", text: `Downloaded ${file} (${bin.length} bytes). Drag it onto the NODE_F767ZI drive to flash it.${monitorRef ? " Then connect the board on the Real board page to watch it live here." : ""}` });
  };

  return (
    <div className="flash-bar">
      <span className="small muted">Put it on the chip</span>
      <button className={runLabel ? "primary big" : "chip primary"} disabled={busy} onClick={() => flash()} title="Compile your code for the STM32F767ZI and write it to the board's USB drive">
        {runLabel ?? "⚡ Flash to board"}
      </button>
      <button className="chip" onClick={download}>Download .bin</button>
      {direct && <button className="chip" disabled={busy} onClick={() => flash(true)} title="Pick the board's drive again">Change drive</button>}
      {msg && <div className={`note small ${msg.kind === "err" ? "err" : msg.kind === "warn" ? "warn" : ""}`}>{msg.text}</div>}
    </div>
  );
}
