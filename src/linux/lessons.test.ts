import { describe, expect, it } from "vitest";
import { Shell } from "./shell";
import { LINUX_LESSONS } from "./lessons";

const io = { out: () => {}, err: () => {}, cancelled: () => false };

/** Solve each lesson with the hint commands; a few need a little help. */
describe("linux lessons", () => {
  for (const lesson of LINUX_LESSONS) {
    it(`${lesson.slug}: every task can be completed`, async () => {
      const sh = new Shell();
      expect(lesson.tasks.every((t) => !t.done(sh))).toBe(true);
      for (const t of lesson.tasks) {
        if (t.hint.startsWith("kill")) {
          const pid = sh.sys.procs.find((p) => p.cmd.includes("sensor_logger"))!.pid;
          await sh.run(`kill ${pid}`, io);
        } else if (lesson.slug === "gpio" && t.hint.includes("hold the button")) {
          await sh.run("echo 27 > /sys/class/gpio/export", io);
          sh.sys.setButton(true);
          await sh.run("cat /sys/class/gpio/gpio27/value", io);
          sh.sys.setButton(false);
        } else {
          for (const cmd of t.hint.split(/\s{3}then\s{3}/)) await sh.run(cmd.trim(), io);
        }
        expect(t.done(sh), `${lesson.slug}: ${t.text}`).toBe(true);
      }
    }, 30000);
  }
});
