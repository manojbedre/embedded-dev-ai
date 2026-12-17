import Link from "next/link";
import { LESSONS } from "@/content/lessons";

const LEVELS = [
  {
    name: "Beginner",
    status: "Available now",
    text: "Pick your board, learn each peripheral step by step, see the HAL call and the registers behind it, and watch it run live.",
  },
  {
    name: "Advanced",
    status: "Available now",
    text: "Configure peripherals with a form, write only the logic, then build, simulate and deploy: clocks, DMA, timers, ADC, I2C.",
  },
  {
    name: "Pro",
    status: "New",
    text: "No code: drag in LEDs, buttons, knobs, servos, motors, a buzzer and a temperature sensor, set the steps, press Run, then flash it.",
  },
];

export default function Home() {
  return (
    <div className="home">
      <section className="hero">
        <h1>Learn what HAL hides.</h1>
        <p className="lead">
          Write register-level firmware for the STM32F767ZI and watch it run on a live board in your browser:
          LEDs, buttons, interrupts, UART, every register bit and every signal edge.
        </p>
        <div className="cta">
          <Link className="button primary" href={`/learn/${LESSONS[0].slug}/`}>Start the first lesson</Link>
          <Link className="button" href="/playground/">Open the playground</Link>
          <Link className="button" href="/pro/">Build a machine (no code)</Link>
        </div>
      </section>
      <section className="pillars">
        <div>
          <h3>The steps, not the names</h3>
          <p>Nobody remembers every register. Each lesson teaches the short checklist behind a peripheral: clock, mode, configure, enable.</p>
        </div>
        <div>
          <h3>HAL beside bare metal</h3>
          <p>Run the HAL version and the register version of the same program and see exactly which bits each HAL call sets.</p>
        </div>
        <div>
          <h3>Live board, real feedback</h3>
          <p>A 2D NUCLEO-F767ZI, a register viewer, a logic analyser and a serial terminal, all driven by your code.</p>
        </div>
      </section>
      <section>
        <h2>Three levels</h2>
        <div className="levels">
          {LEVELS.map((l) => (
            <div key={l.name} className="level">
              <div className="level-top"><h3>{l.name}</h3><span className="badge">{l.status}</span></div>
              <p>{l.text}</p>
            </div>
          ))}
        </div>
      </section>
      <section>
        <h2>Embedded Linux</h2>
        <div className="levels">
          <div className="level">
            <div className="level-top"><h3>Basic Linux</h3><span className="badge ok">New</span></div>
            <p>Learn the terminal from zero in a practice Linux that runs in your browser: files, searching logs, permissions, processes, and finally an LED and a button driven through /sys.</p>
            <p><Link href="/linux/">Start the Linux lessons →</Link></p>
          </div>
        </div>
      </section>
    </div>
  );
}
