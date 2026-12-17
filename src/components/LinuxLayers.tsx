"use client";

type Layer = "hardware" | "kernel" | "syscall" | "user" | "boot";

/** The Linux stack: user space on top, the system-call doorway, the kernel with its drivers, and the hardware. */
export function LinuxLayers({ active }: { active?: Layer }) {
  const on = (l: Layer) => (active === l ? "lx-layer on" : active ? "lx-layer dim" : "lx-layer");
  return (
    <figure className="lx-layers">
      <svg viewBox="0 0 360 400" role="img" aria-label="Linux layers: user space, system calls, kernel, hardware">
        <g className={on("user")}>
          <rect x="10" y="10" width="340" height="96" rx="8" className="ly-user" />
          <text x="22" y="32" className="ly-title">User space</text>
          <text x="22" y="48" className="ly-note">user mode · each program has private memory</text>
          {["bash", "ls", "python3", "your app"].map((t, i) => (
            <g key={t}><rect x={22 + i * 82} y="60" width="74" height="32" rx="5" className="ly-box" /><text x={59 + i * 82} y="81" className="ly-box-t">{t}</text></g>
          ))}
        </g>
        <g className={on("syscall")}>
          <rect x="10" y="116" width="340" height="40" rx="8" className="ly-sys" />
          <text x="180" y="134" className="ly-title mid">System calls</text>
          <text x="180" y="149" className="ly-note mid">open · read · write · ioctl</text>
        </g>
        <g className={on("kernel")}>
          <rect x="10" y="166" width="340" height="120" rx="8" className="ly-kernel" />
          <text x="22" y="188" className="ly-title">Kernel</text>
          <text x="22" y="204" className="ly-note">kernel mode · the only code that touches hardware</text>
          {["scheduler", "memory", "files"].map((t, i) => (
            <g key={t}><rect x={22 + i * 110} y="214" width="100" height="26" rx="5" className="ly-box" /><text x={72 + i * 110} y="231" className="ly-box-t">{t}</text></g>
          ))}
          {["GPIO driver", "I2C driver", "UART driver"].map((t, i) => (
            <g key={t}><rect x={22 + i * 110} y="248" width="100" height="26" rx="5" className="ly-box drv" /><text x={72 + i * 110} y="265" className="ly-box-t">{t}</text></g>
          ))}
        </g>
        <g className={on("hardware")}>
          <rect x="10" y="296" width="340" height="56" rx="8" className="ly-hw" />
          <text x="22" y="318" className="ly-title">Hardware</text>
          <text x="22" y="336" className="ly-note">CPU · RAM · registers · pins · LED · sensors</text>
        </g>
        <g className={on("boot")}>
          <text x="180" y="372" className="ly-note mid">Boot order: ROM → bootloader (U-Boot) →</text>
          <text x="180" y="388" className="ly-note mid">kernel + device tree → init (PID 1) → shell</text>
        </g>
        <path d="M340 100 V300" className="ly-arrow" markerEnd="url(#lyArrow)" />
        <defs><marker id="lyArrow" viewBox="0 0 10 10" refX="5" refY="8" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 0 L5 10 z" fill="#fbbf24" /></marker></defs>
      </svg>
      <figcaption className="small muted">{active ? "The highlighted layer is the one this part is about." : "Programs ask; the kernel does."}</figcaption>
    </figure>
  );
}
