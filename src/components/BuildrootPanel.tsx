"use client";
import { useEffect, useState } from "react";
import type { Shell } from "@/linux/shell";
import { BR_OPTIONS, brExternal, readConfig, setOption, type BrOption } from "@/linux/buildroot";

const MENUS: BrOption["menu"][] = ["Toolchain", "System configuration", "Kernel", "Target packages", "Filesystem images", "External options"];

/** The menuconfig screen, as a panel: every change is written to ~/buildroot-2026.11/.config straight away. */
export function BuildrootPanel({ shell }: { shell: Shell }) {
  const [, setN] = useState(0);
  const redraw = () => setN((n) => n + 1);
  useEffect(() => { const t = setInterval(redraw, 800); return () => clearInterval(t); }, []);
  const [open, setOpen] = useState<string>("Target packages");
  const c = readConfig(shell.sys);
  const ext = brExternal(shell.sys);
  const set = (o: BrOption, v: string) => { setOption(shell.sys, o.sym, v); shell.events.add(`br-set:${o.sym}`); redraw(); };

  return (
    <div className="br-panel">
      <div className="br-head">
        <b>Buildroot configuration</b> <span className="small muted">(make menuconfig)</span>
      </div>
      {!c ? (
        <p className="small muted br-empty">No .config yet. In the terminal, go to <code>~/buildroot-2026.11</code> and load a starting point, such as <code>make qemu_aarch64_virt_defconfig</code>. The options appear here.</p>
      ) : (
        <>
          <p className="small muted br-empty">Changes are saved to <code>.config</code> at once. Then run <code>make</code> to rebuild.</p>
          {MENUS.filter((m) => m !== "External options" || ext).map((m) => (
            <div key={m} className="br-menu">
              <button className="br-menu-title" onClick={() => setOpen(open === m ? "" : m)}>{open === m ? "▾" : "▸"} {m}</button>
              {open === m && BR_OPTIONS.filter((o) => o.menu === m).map((o) => {
                const v = c.get(o.sym) ?? o.def;
                const blocked = o.depends && c.get(o.depends) !== "y";
                return (
                  <label key={o.sym} className={`br-opt${blocked ? " br-blocked" : ""}`} title={o.help}>
                    {o.type === "string" ? (
                      <>
                        <span className="br-prompt">{o.prompt}</span>
                        <input
                          className="br-str"
                          defaultValue={v}
                          key={v}
                          onBlur={(e) => e.target.value !== v && set(o, e.target.value)}
                          onKeyDown={(e) => { if (e.key === "Enter") (e.target as HTMLInputElement).blur(); }}
                        />
                      </>
                    ) : (
                      <>
                        <input
                          type={o.type === "choice" ? "radio" : "checkbox"}
                          name={o.group}
                          checked={v === "y"}
                          disabled={!!blocked}
                          onChange={(e) => set(o, o.type === "choice" ? "y" : e.target.checked ? "y" : "n")}
                        />
                        <span className="br-prompt">{o.prompt}</span>
                      </>
                    )}
                    <span className="br-sym">{o.sym}{blocked ? ` (needs ${o.depends})` : ""}</span>
                    <span className="br-help">{o.help}</span>
                  </label>
                );
              })}
            </div>
          ))}
          {!ext && <p className="small muted br-empty">Your own packages appear under <b>External options</b> once you run <code>make BR2_EXTERNAL=~/br-external menuconfig</code>.</p>}
        </>
      )}
    </div>
  );
}
