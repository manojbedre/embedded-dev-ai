import { describe, expect, it } from "vitest";
import { Shell } from "./shell";
import { LinuxSystem } from "./system";
import { initBuildroot } from "./buildroot";
import { initYocto } from "./yocto";
import { LINUX_LESSONS } from "./lessons";

/** Every worked example prints exactly what the lesson says it prints. */
describe("worked examples", () => {
  for (const lesson of LINUX_LESSONS) {
    lesson.concepts.forEach((c, i) => c.examples?.forEach((ex, k) => {
      if (ex.check === false) return;
      it(`${lesson.slug} ${i + 1}.${k + 1}: ${ex.title}`, async () => {
        const pc = new Shell(lesson.machine === "pc" ? new LinuxSystem("pc") : undefined);
        if (lesson.buildroot) initBuildroot(pc.sys);
        if (lesson.yocto) initYocto(pc.sys);
        const sh = ex.on === "board" ? pc.board : pc;
        let out = "";
        const io = { out: (t: string) => { out += t; }, err: (t: string) => { out += t; }, cancelled: () => false };
        if (ex.file) sh.sys.writeNew(`${sh.sys.cwd}/${ex.file.name}`, ex.file.text, 0o755, "learner");
        let buf: string[] = [];
        for (const line of ex.cmd.split("\n")) { buf.push(line); const c = buf.join("\n"); if (sh.needsMore(c)) continue; buf = []; await sh.run(c, io); }
        expect(out.trimEnd()).toBe(ex.out.trimEnd());
      }, 20000);
    }));
  }
});
