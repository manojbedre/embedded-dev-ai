import { describe, expect, it } from "vitest";
import { Runner } from "@/sim/runtime";
import { compileForFlash } from "@/flash/compile";
import { TEMPLATES, generateCode, checkMachine, addModule, autoWire, newStep, setWire, wireProblem, TERMINALS, STEP_KINDS, COND_KINDS, toggleBoardPart, newCond, stepsToFlow, type Machine } from "./machine";

const tpl = (id: string) => TEMPLATES.find((t) => t.id === id)!.machine;
function run(m: Machine) {
  const r = new Runner();
  r.load(generateCode(m));
  const tick = (ms: number) => { for (let t = 0; t < ms; t += 10) r.step(10, 1e6); };
  return { r, tick };
}
const reg = (r: Runner, p: string, n: string) => r.mcu.peek(p, n);

describe("Pro machine builder", () => {
  it("every template is valid, runs and builds for the board", () => {
    for (const t of TEMPLATES.filter((x) => x.id !== "blank")) {
      expect(checkMachine(t.machine), t.id).toEqual([]);
      const { r, tick } = run(t.machine);
      tick(300);
      expect(r.state, `${t.id}: ${r.error}`).not.toBe("error");
      expect(() => compileForFlash(generateCode(t.machine), { monitor: true }), t.id).not.toThrow();
    }
  });

  it("traffic light cycles its LEDs", () => {
    const { r, tick } = run(tpl("traffic"));
    tick(100);
    expect(r.mcu.pinLevel("F", 12)).toBe(1);
    expect(r.mcu.pinLevel("F", 14)).toBe(0);
    tick(2300);
    expect(r.mcu.pinLevel("F", 13)).toBe(1);
    tick(1000);
    expect(r.mcu.pinLevel("F", 14)).toBe(1);
  });

  it("door opener waits for the button, then moves the servo", () => {
    const { r, tick } = run(tpl("door"));
    tick(200);
    expect(reg(r, "TIM3", "CCR1")).toBe(1500);
    expect(reg(r, "TIM3", "ARR")).toBe(19999);
    expect(r.mcu.pinLevel("F", 13)).toBe(1); // pull-up: released reads 1
    r.mcu.pressPin("F", 13, true); tick(60); r.mcu.pressPin("F", 13, false);
    tick(500);
    expect(reg(r, "TIM3", "CCR1")).toBe(2000);
    expect(r.mcu.pinLevel("F", 12)).toBe(1);
    tick(3500);
    expect(reg(r, "TIM3", "CCR1")).toBe(1000);
  });

  it("smart fan waits for heat, then follows the knob", () => {
    const { r, tick } = run(tpl("fan"));
    r.mcu.temperature = 24; r.mcu.analog.PA3 = 3.3 * 0.7;
    tick(400);
    expect(reg(r, "TIM4", "CCR1")).toBe(0);
    r.mcu.temperature = 31;
    tick(600);
    expect(r.mcu.pinLevel("F", 12)).toBe(1);
    expect(reg(r, "TIM4", "CCR1")).toBeGreaterThan(650);
    expect(reg(r, "TIM4", "CCR1")).toBeLessThan(720);
  });

  it("adds modules on free pins and offers every step kind they need", () => {
    let m: Machine = { name: "x", modules: [], wires: [], flow: [], repeat: true };
    for (const k of ["led", "button", "knob", "servo", "motor", "buzzer", "temp"] as const) {
      const next = addModule(m, k);
      expect(typeof next).not.toBe("string");
      m = next as Machine;
    }
    expect(checkMachine({ ...m, flow: stepsToFlow([{ k: "wait", ms: 1 }]) }).some((p) => p.startsWith("Wire"))).toBe(true);
    m = autoWire(m);
    const steps = STEP_KINDS.map((s) => { const st = newStep(m, s.k)!; expect(st, s.k).not.toBeNull(); return st; });
    // Every action, inside both branches of every kind of decision.
    m = { ...m, flow: COND_KINDS.map((c) => ({ id: c.c, t: "if" as const, cond: newCond(m, c.c)!, yes: stepsToFlow(steps), no: stepsToFlow(steps.slice(0, 3)) })) };
    expect(checkMachine(m)).toEqual([]);
    expect(() => compileForFlash(generateCode(m), { monitor: true })).not.toThrow();
    const { r, tick } = run({ ...m, flow: stepsToFlow(steps.filter((s) => !s.k.startsWith("wait"))) });
    tick(300);
    expect(r.state, r.error ?? undefined).not.toBe("error");
    expect(typeof addModule(m, "temp")).toBe("string");
  });

  it("button lights an LED: a decision with yes and no", () => {
    const m = tpl("button-led");
    const code = generateCode(m);
    expect(code).toMatch(/#define BUTTON_PORT GPIOF/);
    expect(code).toMatch(/if \(!\(BUTTON_PORT->IDR & \(1 << BUTTON_PIN\)\)\)/);
    const { r, tick } = run(m);
    tick(50);
    expect(r.mcu.pinLevel("F", 12)).toBe(0);
    r.mcu.pressPin("F", 13, true); tick(50);
    expect(r.mcu.pinLevel("F", 12)).toBe(1);
    r.mcu.pressPin("F", 13, false); tick(50);
    expect(r.mcu.pinLevel("F", 12)).toBe(0);
  });

  it("uses B1 and LD1 on the board without wires", () => {
    let m: Machine = { name: "b", modules: [], wires: [], flow: [], repeat: true };
    m = toggleBoardPart(toggleBoardPart(m, "PC13"), "PB0");
    const b1 = m.modules.find((x) => x.pin === "PC13")!, ld1 = m.modules.find((x) => x.pin === "PB0")!;
    m = { ...m, flow: [{ id: "d", t: "if", cond: { c: "button", mod: b1.id, state: "pressed" }, yes: stepsToFlow([{ k: "led", mod: ld1.id, action: "on" }]), no: stepsToFlow([{ k: "led", mod: ld1.id, action: "off" }]) }] };
    expect(checkMachine(m)).toEqual([]);
    expect(() => compileForFlash(generateCode(m), { monitor: true })).not.toThrow();
    const { r, tick } = run(m);
    tick(50);
    expect(r.mcu.pinLevel("B", 0)).toBe(0);
    r.mcu.setButton(true); tick(50);
    expect(r.mcu.pinLevel("B", 0)).toBe(1);
    r.mcu.setButton(false); tick(50);
    expect(r.mcu.pinLevel("B", 0)).toBe(0);
    expect(toggleBoardPart(m, "PC13").modules.some((x) => x.pin === "PC13")).toBe(false);
  });

  it("explains wrong wires", () => {
    let m = autoWire(addModule({ name: "x", modules: [], wires: [], flow: [], repeat: true }, "servo") as Machine);
    const servo = m.modules[0];
    expect(servo.pin).toBe("PA6");
    const sig = TERMINALS.servo.find((t) => t.id === "sig")!;
    expect(wireProblem(m, servo, sig, "PF12")).toMatch(/PWM pin/);
    expect(wireProblem(m, servo, TERMINALS.servo[1], "3V3")).toMatch(/5V/);
    m = setWire(m, servo.id, "sig", null);
    expect(m.modules[0].pin).toBe("");
  });
});

describe("Pro machines on the real board", () => {
  it("flashed machines accept virtual buttons", () => {
    const img = compileForFlash(generateCode(TEMPLATES.find((t) => t.id === "button-led")!.machine), { monitor: true });
    expect(img.monitor).toBe(true);
    expect(img.knobs).toBe(true);
    expect(img.symbols.some((s) => s.name === "__eda_idr")).toBe(true);
  });
});
