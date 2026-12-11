"use client";
import { useEffect, useRef, useState } from "react";
import type { Runner } from "@/sim/runtime";
import { Workbench } from "./Workbench";
import { TutorPanel } from "./TutorPanel";

const KEY = "eda.playground.v1";

const DEFAULT = `#include "stm32f7xx.h"

// Free play on the NUCLEO-F767ZI.
// LD1 = PB0 (green), LD2 = PB7 (blue), LD3 = PB14 (red), B1 = PC13, USART3 = PD8/PD9.

int main(void)
{
  RCC->AHB1ENR |= (1 << 1);                                     // GPIOB clock
  GPIOB->MODER = (GPIOB->MODER & ~((3U << 0) | (3U << 14) | (3U << 28)))
               | (1U << 0) | (1U << 14) | (1U << 28);           // PB0, PB7, PB14 outputs

  int pins[3] = {0, 7, 14};
  int i = 0;
  while (1) {
    GPIOB->BSRR = (1 << pins[i]);            // one LED on
    delay_ms(200);
    GPIOB->BSRR = (1 << (pins[i] + 16));     // and off again
    i = (i + 1) % 3;
  }
}
`;

export function Playground() {
  const [code, setCode] = useState(DEFAULT);
  const runnerRef = useRef<Runner | null>(null);
  useEffect(() => {
    const saved = localStorage.getItem(KEY);
    if (saved) setCode(saved);
  }, []);
  const update = (v: string) => {
    setCode(v);
    localStorage.setItem(KEY, v);
  };
  return (
    <div className="lesson">
      <div className="lesson-head">
        <h1>Playground</h1>
        <p className="lead">Write any register-level or HAL code for the NUCLEO-F767ZI and run it.</p>
      </div>
      <Workbench
        code={code}
        setCode={update}
        onFrame={(r) => { runnerRef.current = r; }}
        toolbarExtra={<button onClick={() => update(DEFAULT)}>Reset example</button>}
        side={
          <TutorPanel
            getContext={() => {
              const r = runnerRef.current;
              const notes = r ? [r.error, ...r.mcu.notes.map((n) => n.text)].filter(Boolean).join("\n") : "";
              return `Playground code:\n\`\`\`c\n${code}\n\`\`\`\nSimulator messages:\n${notes || "(none)"}`;
            }}
          />
        }
      />
    </div>
  );
}
