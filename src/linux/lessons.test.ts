import { describe, expect, it } from "vitest";
import { Shell } from "./shell";
import { LinuxSystem } from "./system";
import { initBuildroot } from "./buildroot";
import { initYocto } from "./yocto";
import { LINUX_LESSONS } from "./lessons";

const io = { out: () => {}, err: () => {}, cancelled: () => false };

/** Run a command and press Ctrl+C after a moment, as a learner would. */
async function runThenStop(sh: Shell, cmd: string, during?: () => void) {
  let stop = false;
  const p = sh.run(cmd, { ...io, cancelled: () => stop });
  await new Promise((r) => setTimeout(r, 400));
  during?.();
  await new Promise((r) => setTimeout(r, 400));
  stop = true;
  await p;
}

/** Programs that keep running until Ctrl+C (servers, listeners, subscribers). */
const BLOCKING = /^(nc\s+-\S*l|\.\/(tcp_server|udp_server|led-control\.sh|publish-temp\.sh)|python3\s+-m\s+http\.server|sudo\s+tcpdump|mosquitto_sub(?!.*-C))|&&\s*\.\/(tcp_server|udp_server)$/;
const background: { stop: () => void; done: Promise<number> }[] = [];
const stopAll = async () => { for (const b of background.splice(0)) { b.stop(); await b.done; } };

/** Hints for two-terminal lessons: "[board] cmd" runs in the board's terminal; servers keep running. */
async function twoTerminals(lesson: (typeof LINUX_LESSONS)[number], sh: Shell, hint: string) {
  if (hint.startsWith("Theory tab")) {
    if (/TCP/.test(hint)) { sh.events.add("tcpudp-tcp-recovered"); sh.events.add("tcpudp-tcp"); }
    if (/UDP/.test(hint)) { sh.events.add("tcpudp-udp-lost"); sh.events.add("tcpudp-udp"); }
    if (/LED controller/.test(hint)) {
      const ex = lesson.concepts.flatMap((c) => c.examples ?? []).find((e) => e.title.startsWith("The LED controller"))!;
      sh.board.sys.writeNew(`${sh.board.sys.cwd}/${ex.file!.name}`, ex.file!.text, 0o755, "learner");
      await twoTerminals(lesson, sh, "[board] ./led-control.sh" + (hint.includes("then") ? "   then   " + hint.split(/\s{3}then\s{3}/)[1] : ""));
    }
    return;
  }
  for (let step of hint.split(/\s{3}(?:then|and)\s{3}/)) {
    step = step.trim();
    if (/^press Ctrl\+C/.test(step)) { await stopAll(); continue; }
    const onBoard = step.startsWith("[board]");
    const target = onBoard ? sh.board : sh;
    const cmd = step.replace(/^\[board\]\s*/, "");
    if (BLOCKING.test(cmd)) {
      let stop = false;
      const done = target.run(cmd, { ...io, cancelled: () => stop });
      background.push({ stop: () => { stop = true; }, done });
      await new Promise((r) => setTimeout(r, 150));
    } else await target.run(cmd, io);
  }
  await new Promise((r) => setTimeout(r, 100));
}

/** Solve each lesson the way its hints say, and check every task ticks. */
describe("linux lessons", () => {
  for (const lesson of LINUX_LESSONS) {
    it(`${lesson.slug}: every task can be completed`, async () => {
      const sh = new Shell(lesson.machine === "pc" ? new LinuxSystem("pc") : undefined);
      if (lesson.buildroot) initBuildroot(sh.sys);
      if (lesson.yocto) initYocto(sh.sys);
      let code = "";
      sh.editor = async () => code;
      expect(lesson.tasks.every((t) => !t.done(sh))).toBe(true);
      for (const t of lesson.tasks) {
        if (t.code) code = t.code;
        const simEvents: Record<string, string[]> = {
          "use the buttons above the task table": ["sched-preset-convoy", "sched-algo-fcfs", "sched-algo-rr"],
          "click Linux fair scheduler, then the nice preset": ["sched-algo-cfs", "sched-preset-nice"],
          "click the Real-time motor task preset": ["sched-preset-rt"],
          "T1 load, T2 load, T1 add, T1 store, T2 add, T2 store": ["race-lost"],
          "press Run 1000 times at random": ["race-stress"],
          "tick Protect it with a mutex, then step T1 once and T2 once": ["race-mutex-wait"],
          "press Run 1000 times at random with the mutex on": ["race-stress-mutex"],
        };
        if (lesson.boardTerminal) {
          await twoTerminals(lesson, sh, t.hint);
        } else if (simEvents[t.hint]) {
          for (const e of simEvents[t.hint]) sh.events.add(e);
        } else if (t.hint.startsWith("press the button, then")) {
          sh.sys.setButton(true); sh.sys.setButton(false); sh.sys.setButton(true); sh.sys.setButton(false);
          await sh.run("cat /proc/interrupts", io);
        } else if (t.hint.startsWith("hold the button, then ")) {
          sh.board.sys.setButton(true);
          await sh.run(t.hint.slice("hold the button, then ".length), io);
          sh.board.sys.setButton(false);
        } else if (t.hint.startsWith("kill <PID")) {
          const pid = sh.sys.procs.find((p) => p.cmd.includes("sensor_logger"))!.pid;
          await sh.run(`kill ${pid}`, io);
        } else if (lesson.slug === "gpio" && t.hint.includes("hold the button")) {
          await sh.run("echo 27 > /sys/class/gpio/export", io);
          sh.sys.setButton(true);
          await sh.run("cat /sys/class/gpio/gpio27/value", io);
          sh.sys.setButton(false);
        } else if (lesson.slug === "button-script" && /\.\/button\.sh|press and hold|Ctrl\+C/.test(t.hint)) {
          if (t.hint.startsWith("chmod")) await sh.run("chmod +x button.sh", io);
          if (!t.done(sh)) await runThenStop(sh, "./button.sh", () => sh.sys.setButton(true));
          sh.sys.setButton(false);
        } else if (lesson.sensor && /temperature slider/.test(t.hint)) {
          for (const part of t.hint.split(/\s{3}then\s{3}/)) {
            const m = /set the temperature slider to (-?\d+)/.exec(part);
            if (m) sh.sys.tempC = Number(m[1]); else await sh.run(part.trim(), io);
          }
        } else if (lesson.slug === "button-irq" && /press the button in the panel/.test(t.hint)) {
          const parts = t.hint.split(/\s{3}then\s{3}/);
          const catAt = parts.findIndex((c) => c.startsWith("cat "));
          for (const c of parts.slice(0, catAt)) await sh.run(c.trim(), io);
          await runThenStop(sh, parts[catAt], () => { sh.sys.setButton(true); sh.sys.setButton(false); });
        } else if (/Ctrl\+C/.test(t.hint)) {
          const parts = t.hint.replace(/\s+then press Ctrl\+C$/, "").split(/\s{3}then\s{3}/);
          for (const c of parts.slice(0, -1)) await sh.run(c.trim(), io);
          await runThenStop(sh, parts[parts.length - 1]);
        } else {
          for (const cmd of t.hint.split(/\s{3}(?:then|and)\s{3}/)) await sh.run(cmd.trim(), io);
        }
        expect(t.done(sh), `${lesson.slug}: ${t.text}`).toBe(true);
      }
      await stopAll();
    }, 30000);
  }
});
