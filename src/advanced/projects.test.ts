import { describe, expect, it } from "vitest";
import { PROJECTS } from "./projects";
import { checkConfig, generateInit } from "./config";
import { Runner } from "@/sim/runtime";

function play(slug: string, app: string, config: (typeof PROJECTS)[number]["solutionConfig"]) {
  const project = PROJECTS.find((p) => p.slug === slug)!;
  const r = new Runner();
  r.load(generateInit(config, app) + "\n" + app);
  const passed = new Set<string>();
  const tick = (ms: number) => {
    for (let t = 0; t < ms; t += 10) {
      r.step(10, 1e6);
      for (const c of project.checks) if (!passed.has(c.id) && c.test(r, app, passed, config)) passed.add(c.id);
    }
  };
  const type = (s: string) => { for (const ch of s) r.mcu.receive(ch.charCodeAt(0)); };
  const press = () => { r.mcu.setButton(true); tick(30); r.mcu.setButton(false); tick(30); };
  return { r, passed, tick, type, press, project };
}

const script: Record<string, (p: ReturnType<typeof play>) => void> = {
  "uart-command-line": ({ tick, type }) => {
    tick(50); type("on 2\r"); tick(50); type("off 2\r"); tick(50); type("status\r"); tick(50); type("toggle 1\r"); tick(50);
  },
  "fan-controller": ({ r, tick }) => {
    r.mcu.analog.PA3 = 1.65; tick(300);
    r.mcu.analog.PA3 = 3.25; tick(300);
    r.mcu.analog.PA3 = 1.0; tick(2200);
  },
  "frequency-meter": ({ r, tick }) => {
    r.mcu.signalHz = 1000; tick(2100);
    r.mcu.signalHz = 250; tick(2100);
    r.mcu.signalHz = 0; tick(2600);
  },
  "dma-report": ({ tick }) => {
    tick(3200);
  },
  "full-speed-clock": ({ tick }) => {
    tick(1600);
  },
  "data-logger": ({ tick, press }) => {
    tick(2100); press(); tick(1200); press(); tick(1200);
  },
};

describe.each(PROJECTS)("project $slug", (project) => {
  it("solution config has no errors", () => {
    expect(checkConfig(project.solutionConfig).filter((i) => i.level === "error")).toEqual([]);
  });

  it("solution passes every check", () => {
    const p = play(project.slug, project.solution, project.solutionConfig);
    script[project.slug](p);
    expect(p.r.error).toBeNull();
    expect([...p.passed].sort()).toEqual(project.checks.map((c) => c.id).sort());
  });

  it("starter builds and runs with the solution config", () => {
    const p = play(project.slug, project.starter, project.solutionConfig);
    p.tick(200);
    expect(p.r.error).toBeNull();
  });
});

describe("full-speed-clock", () => {
  it("does not pass on the 16 MHz default clock", () => {
    const project = PROJECTS.find((x) => x.slug === "full-speed-clock")!;
    const p = play(project.slug, project.solution, { ...project.solutionConfig, clock: { mhz: 16 } });
    p.tick(1600);
    expect(p.passed.has("pll")).toBe(false);
    expect(p.r.mcu.uartOut).toContain("SYSCLK=16 MHz");
  });
});
