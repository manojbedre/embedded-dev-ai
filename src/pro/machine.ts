// Pro level: a machine is a set of modules wired to pins plus a flowchart of actions and decisions.
// generateCode() turns it into a readable register-level C program that the simulator runs
// and the flash compiler builds, so the same machine works in the browser and on the board.

export type ModuleKind = "led" | "button" | "knob" | "servo" | "motor" | "buzzer" | "temp";

export interface Module {
  id: string;
  kind: ModuleKind;
  name: string;
  /** Signal pin such as "PB0" (from its wire), "I2C1" for the temperature sensor, "" while unwired. */
  pin: string;
  /** Where the part sits on the wiring bench. */
  x: number;
  y: number;
  /** Already on the NUCLEO board (B1, LD1..LD3): no wires needed. */
  board?: boolean;
}

/** A wire from a part's terminal to a board header pin ("PA6", "GND", "3V3", "5V"). */
export interface Wire { mod: string; term: string; pin: string }

export type Cmp = ">" | "<";

export type Step =
  | { k: "led"; mod: string; action: "on" | "off" | "toggle" }
  | { k: "wait"; ms: number }
  | { k: "waitButton"; mod: string; state: "pressed" | "released" }
  | { k: "servo"; mod: string; angle: number }
  | { k: "motor"; mod: string; speed: number }
  | { k: "buzzer"; mod: string; hz: number }
  | { k: "follow"; mod: string; knob: string; ms: number }
  | { k: "waitKnob"; mod: string; cmp: Cmp; value: number }
  | { k: "waitTemp"; mod: string; cmp: Cmp; value: number };

/** A yes/no question in the flowchart. */
export type Cond =
  | { c: "button"; mod: string; state: "pressed" | "released" }
  | { c: "knob"; mod: string; cmp: Cmp; value: number }
  | { c: "temp"; mod: string; cmp: Cmp; value: number };

/** A flowchart box: an action, or a decision with a Yes and a No branch. */
export type FlowNode =
  | { id: string; t: "do"; step: Step }
  | { id: string; t: "if"; cond: Cond; yes: FlowNode[]; no: FlowNode[] };

export interface Machine {
  name: string;
  modules: Module[];
  wires: Wire[];
  /** The flowchart from Start, top to bottom. */
  flow: FlowNode[];
  repeat: boolean;
}

export interface KindInfo {
  kind: ModuleKind;
  label: string;
  icon: string;
  what: string;
  /** How the chip drives it, in one line, for the curious. */
  how: string;
  max: number;
}

export const KINDS: KindInfo[] = [
  { kind: "led", label: "LED", icon: "💡", what: "A light you switch on and off.", how: "GPIO output: one ODR bit. (A real LED needs a ~220 Ω resistor.)", max: 8 },
  { kind: "button", label: "Push button", icon: "🔘", what: "A button between a pin and GND.", how: "GPIO input with pull-up: pressed reads 0.", max: 4 },
  { kind: "knob", label: "Knob", icon: "🎛️", what: "A potentiometer you turn, read as 0–100 %.", how: "ADC1: start a conversion, read DR.", max: 3 },
  { kind: "servo", label: "Servo", icon: "🦾", what: "An arm that moves to an angle from 0° to 180°.", how: "PWM at 50 Hz on TIM3: a 1–2 ms pulse sets the angle.", max: 3 },
  { kind: "motor", label: "DC motor", icon: "🌀", what: "A motor or fan with speed 0–100 % (through a driver).", how: "PWM at 1 kHz on TIM4: the duty cycle sets the speed.", max: 4 },
  { kind: "buzzer", label: "Buzzer", icon: "🔔", what: "Plays a tone at the frequency you choose.", how: "PWM on TIM2: ARR sets the pitch, 50 % duty.", max: 1 },
  { kind: "temp", label: "Temperature sensor", icon: "🌡️", what: "Reads the temperature in °C.", how: "I2C1 sensor at address 0x48 on PB8/PB9.", max: 1 },
];
export const kindInfo = (k: ModuleKind) => KINDS.find((x) => x.kind === k)!;

/** On-board LEDs keep their board names. */
export const BOARD_LEDS: Record<string, string> = { PB0: "LD1 (green)", PB7: "LD2 (blue)", PB14: "LD3 (red)" };

/** Digital header pins (Arduino D2..D8 on the Zio connector) for LEDs and buttons. */
const DIGITAL = ["PF15", "PE13", "PF14", "PE11", "PF13", "PF12", "PA0"];

/** Pins each kind's signal may use, in the order auto-wiring picks them. */
export const PIN_CHOICES: Record<ModuleKind, string[]> = {
  led: ["PB0", "PB7", "PB14", ...DIGITAL],
  button: [...DIGITAL].reverse(),
  knob: ["PA3", "PC0", "PC3"],
  servo: ["PA6", "PB5", "PB1"],
  motor: ["PD12", "PD13", "PD14", "PD15"],
  buzzer: ["PA5", "PB10", "PB11"],
  temp: ["I2C1"],
};

/** The board pins drawn on the bench, top to bottom, with their header names. */
export const HEADER: { pin: string; label: string }[] = [
  { pin: "5V", label: "5V" }, { pin: "3V3", label: "3V3" }, { pin: "GND", label: "GND" },
  { pin: "PA3", label: "A0" }, { pin: "PC0", label: "A1" }, { pin: "PC3", label: "A2" },
  { pin: "PF15", label: "D2" }, { pin: "PE13", label: "D3" }, { pin: "PF14", label: "D4" }, { pin: "PE11", label: "D5" },
  { pin: "PF13", label: "D7" }, { pin: "PF12", label: "D8" }, { pin: "PD15", label: "D9" }, { pin: "PD14", label: "D10" },
  { pin: "PA6", label: "D12" }, { pin: "PA5", label: "D13" }, { pin: "PB9", label: "D14 SDA" }, { pin: "PB8", label: "D15 SCL" },
  { pin: "PD12", label: "" }, { pin: "PD13", label: "" }, { pin: "PB5", label: "" }, { pin: "PB1", label: "" },
  { pin: "PB10", label: "" }, { pin: "PB11", label: "" }, { pin: "PA0", label: "" },
  { pin: "PB0", label: "LD1" }, { pin: "PB7", label: "LD2" }, { pin: "PB14", label: "LD3" },
];
export const POWER_PINS = new Set(["5V", "3V3", "GND"]);

export type TermRole = "signal" | "gnd" | "3v3" | "5v" | "scl" | "sda";
export interface Terminal { id: string; label: string; role: TermRole; color: string }

/** Each part's legs or wires, with the colours real parts use. */
export const TERMINALS: Record<ModuleKind, Terminal[]> = {
  led: [{ id: "sig", label: "+ long leg", role: "signal", color: "#eab308" }, { id: "gnd", label: "− short leg", role: "gnd", color: "#111827" }],
  button: [{ id: "sig", label: "leg 1", role: "signal", color: "#22c55e" }, { id: "gnd", label: "leg 2", role: "gnd", color: "#111827" }],
  knob: [{ id: "vcc", label: "3V3", role: "3v3", color: "#dc2626" }, { id: "sig", label: "wiper", role: "signal", color: "#a855f7" }, { id: "gnd", label: "GND", role: "gnd", color: "#111827" }],
  servo: [{ id: "gnd", label: "brown GND", role: "gnd", color: "#78350f" }, { id: "vcc", label: "red 5V", role: "5v", color: "#dc2626" }, { id: "sig", label: "orange signal", role: "signal", color: "#f97316" }],
  motor: [{ id: "sig", label: "driver IN", role: "signal", color: "#0ea5e9" }, { id: "vcc", label: "5V", role: "5v", color: "#dc2626" }, { id: "gnd", label: "GND", role: "gnd", color: "#111827" }],
  buzzer: [{ id: "sig", label: "+", role: "signal", color: "#ec4899" }, { id: "gnd", label: "−", role: "gnd", color: "#111827" }],
  temp: [{ id: "vcc", label: "VCC", role: "3v3", color: "#dc2626" }, { id: "gnd", label: "GND", role: "gnd", color: "#111827" }, { id: "scl", label: "SCL", role: "scl", color: "#facc15" }, { id: "sda", label: "SDA", role: "sda", color: "#3b82f6" }],
};

/** Board pins a terminal may be wired to. */
export function allowedPins(kind: ModuleKind, role: TermRole): string[] {
  if (role === "gnd") return ["GND"];
  if (role === "3v3") return ["3V3"];
  if (role === "5v") return ["5V"];
  if (role === "scl") return ["PB8"];
  if (role === "sda") return ["PB9"];
  return PIN_CHOICES[kind];
}

/** Why a wire can't go there, in words a beginner understands. */
export function wireProblem(machine: Machine, mod: Module, term: Terminal, pin: string): string | null {
  const ok = allowedPins(mod.kind, term.role);
  if (!ok.includes(pin)) {
    const why: Record<TermRole, string> = {
      gnd: `${mod.name}'s ${term.label} goes to GND, the 0 V return path.`,
      "3v3": `${mod.name}'s ${term.label} goes to 3V3: this part runs at 3.3 V.`,
      "5v": `${mod.name}'s ${term.label} goes to 5V: it needs more power than 3.3 V.`,
      scl: "The sensor's SCL (clock) goes to PB8 (D15), the I2C1 clock pin.",
      sda: "The sensor's SDA (data) goes to PB9 (D14), the I2C1 data pin.",
      signal:
        mod.kind === "servo" ? `A servo needs a PWM pin from TIM3: ${ok.join(", ")}.`
        : mod.kind === "motor" ? `The motor driver needs a PWM pin from TIM4: ${ok.join(", ")}.`
        : mod.kind === "buzzer" ? `A buzzer needs a PWM pin from TIM2: ${ok.join(", ")}.`
        : mod.kind === "knob" ? `A knob's wiper needs an analog pin: A0 (PA3), A1 (PC0) or A2 (PC3).`
        : `Use a digital pin: ${ok.join(", ")}.`,
    };
    return why[term.role];
  }
  const boardUser = machine.modules.find((m) => m.board && m.pin === pin);
  if (boardUser) return `${pin} is used by ${boardUser.name} on the board. Click it on the board drawing to stop using it.`;
  if (!POWER_PINS.has(pin)) {
    const taken = machine.wires.find((w) => w.pin === pin && !(w.mod === mod.id && w.term === term.id));
    if (taken) {
      const other = machine.modules.find((m) => m.id === taken.mod);
      if (!(mod.kind === "temp" && other?.kind === "temp")) return `${pin} is already wired to ${other?.name ?? "another part"}. One signal per pin.`;
    }
  }
  return null;
}

/** The module's signal pin as its wires say. */
function pinFromWires(wires: Wire[], m: Module): string {
  if (m.kind === "temp") {
    const scl = wires.some((w) => w.mod === m.id && w.term === "scl" && w.pin === "PB8");
    const sda = wires.some((w) => w.mod === m.id && w.term === "sda" && w.pin === "PB9");
    return scl && sda ? "I2C1" : "";
  }
  return wires.find((w) => w.mod === m.id && w.term === "sig")?.pin ?? "";
}

/** Connect (or move) one terminal's wire. */
export function setWire(machine: Machine, modId: string, termId: string, pin: string | null): Machine {
  const wires = machine.wires.filter((w) => !(w.mod === modId && w.term === termId));
  if (pin) wires.push({ mod: modId, term: termId, pin });
  return { ...machine, wires, modules: machine.modules.map((m) => ({ ...m, pin: pinFromWires(wires, m) })) };
}

/** Wire every loose terminal to the first pin that fits. */
export function autoWire(machine: Machine, modId?: string): Machine {
  let m = machine;
  for (const mod of machine.modules) {
    if ((modId && mod.id !== modId) || mod.board) continue;
    for (const t of TERMINALS[mod.kind]) {
      if (m.wires.some((w) => w.mod === mod.id && w.term === t.id)) continue;
      const pin = allowedPins(mod.kind, t.role).find((p) => !wireProblem(m, mod, t, p));
      if (pin) m = setWire(m, mod.id, t.id, pin);
    }
  }
  return m;
}

/** Timer channel behind each PWM pin (all alternate function 2 for TIM3/TIM4, 1 for TIM2). */
export const PWM_PIN: Record<string, { tim: string; ch: number; af: number }> = {
  PA6: { tim: "TIM3", ch: 1, af: 2 }, PB5: { tim: "TIM3", ch: 2, af: 2 }, PB1: { tim: "TIM3", ch: 4, af: 2 },
  PD12: { tim: "TIM4", ch: 1, af: 2 }, PD13: { tim: "TIM4", ch: 2, af: 2 }, PD14: { tim: "TIM4", ch: 3, af: 2 }, PD15: { tim: "TIM4", ch: 4, af: 2 },
  PA5: { tim: "TIM2", ch: 1, af: 1 }, PB10: { tim: "TIM2", ch: 3, af: 1 }, PB11: { tim: "TIM2", ch: 4, af: 1 },
};

export const KNOB_CH: Record<string, { ch: number; header: string }> = {
  PA3: { ch: 3, header: "A0" }, PC0: { ch: 10, header: "A1" }, PC3: { ch: 13, header: "A2" },
};

const headerName = (pin: string) => HEADER.find((h) => h.pin === pin)?.label;
export const pinLabel = (m: Module) =>
  m.board ? (m.kind === "button" ? "PC13 · B1 on the board" : `${m.pin} · ${BOARD_LEDS[m.pin]} on the board`)
  : !m.pin ? "not wired"
  : m.kind === "temp" ? "I2C1 · PB8 SCL / PB9 SDA"
  : m.kind === "button" ? `${m.pin}${headerName(m.pin) ? ` (${headerName(m.pin)})` : ""} · to GND`
  : m.kind === "knob" ? `${m.pin} (${KNOB_CH[m.pin].header})`
  : m.kind === "led" && BOARD_LEDS[m.pin] ? `${m.pin} · ${BOARD_LEDS[m.pin]}`
  : PWM_PIN[m.pin] ? `${m.pin} · ${PWM_PIN[m.pin].tim} CH${PWM_PIN[m.pin].ch}`
  : m.pin;

let seq = 0;
const newId = (kind: ModuleKind) => `${kind}${Date.now().toString(36)}${(seq++).toString(36)}`;

/** Put a new, unwired part on the bench, or explain why it can't be added. */
export function addModule(machine: Machine, kind: ModuleKind, at?: { x: number; y: number }): Machine | string {
  const info = kindInfo(kind);
  const same = machine.modules.filter((m) => m.kind === kind);
  if (same.length >= info.max) return `This version supports up to ${info.max} ${info.label.toLowerCase()}${info.max > 1 ? "s" : ""}.`;
  const n = machine.modules.length;
  const pos = at ?? { x: 420 + (n % 4) * 190, y: 40 + Math.floor(n / 4) * 200 };
  const name = `${info.label} ${same.length + 1}`;
  return { ...machine, modules: [...machine.modules, { id: newId(kind), kind, name, pin: "", ...pos }] };
}

const usesMod = (st: Step, id: string) => ("mod" in st && st.mod === id) || (st.k === "follow" && st.knob === id);
function pruneFlow(nodes: FlowNode[], id: string): FlowNode[] {
  return nodes.flatMap((n): FlowNode[] => {
    if (n.t === "do") return usesMod(n.step, id) ? [] : [n];
    if (n.cond.mod === id) return [];
    return [{ ...n, yes: pruneFlow(n.yes, id), no: pruneFlow(n.no, id) }];
  });
}

/** Every node in the flowchart, depth first. */
export function allNodes(nodes: FlowNode[]): FlowNode[] {
  return nodes.flatMap((n) => (n.t === "if" ? [n, ...allNodes(n.yes), ...allNodes(n.no)] : [n]));
}

export const newNodeId = () => `n${Date.now().toString(36)}${(seq++).toString(36)}`;

export const COND_KINDS: { c: Cond["c"]; label: string; needs: ModuleKind }[] = [
  { c: "button", label: "Is a button pressed?", needs: "button" },
  { c: "knob", label: "Is a knob above/below…?", needs: "knob" },
  { c: "temp", label: "Is it warmer/colder than…?", needs: "temp" },
];

export function newCond(machine: Machine, c: Cond["c"]): Cond | null {
  const first = (kind: ModuleKind) => machine.modules.find((m) => m.kind === kind)?.id;
  if (c === "button") { const mod = first("button"); return mod ? { c, mod, state: "pressed" } : null; }
  if (c === "knob") { const mod = first("knob"); return mod ? { c, mod, cmp: ">", value: 50 } : null; }
  const mod = first("temp"); return mod ? { c, mod, cmp: ">", value: 30 } : null;
}

export function describeCond(machine: Machine, c: Cond): string {
  const n = machine.modules.find((m) => m.id === c.mod)?.name ?? "?";
  if (c.c === "button") return `${n} ${c.state}?`;
  if (c.c === "knob") return `${n} ${c.cmp === ">" ? "above" : "below"} ${c.value} %?`;
  return `${n} ${c.cmp === ">" ? "above" : "below"} ${c.value} °C?`;
}

/** Turn a list of steps into a straight flowchart. */
export const stepsToFlow = (steps: Step[]): FlowNode[] => steps.map((step) => ({ id: newNodeId(), t: "do", step }));

/** The parts already on the NUCLEO board. */
export const BOARD_PARTS: { pin: string; kind: ModuleKind; name: string }[] = [
  { pin: "PC13", kind: "button", name: "B1" },
  { pin: "PB0", kind: "led", name: "LD1 green" },
  { pin: "PB7", kind: "led", name: "LD2 blue" },
  { pin: "PB14", kind: "led", name: "LD3 red" },
];

/** Use (or stop using) a part that is already on the board. */
export function toggleBoardPart(machine: Machine, pin: string): Machine {
  const have = machine.modules.find((m) => m.board && m.pin === pin);
  if (have) return removeModule(machine, have.id);
  const bp = BOARD_PARTS.find((b) => b.pin === pin)!;
  if (machine.wires.some((w) => w.pin === pin)) return machine;
  return { ...machine, modules: [...machine.modules, { id: `board${pin}`, kind: bp.kind, name: bp.name, pin, x: 0, y: 0, board: true }] };
}

export function removeModule(machine: Machine, id: string): Machine {
  return {
    ...machine,
    modules: machine.modules.filter((m) => m.id !== id),
    wires: machine.wires.filter((w) => w.mod !== id),
    flow: pruneFlow(machine.flow, id),
  };
}

// ---------------------------------------------------------------------------------------------
// Steps

export type StepKind = Step["k"];

export const STEP_KINDS: { k: StepKind; label: string; needs?: ModuleKind[] }[] = [
  { k: "led", label: "Switch an LED", needs: ["led"] },
  { k: "wait", label: "Wait" },
  { k: "waitButton", label: "Wait for the button", needs: ["button"] },
  { k: "servo", label: "Move a servo", needs: ["servo"] },
  { k: "motor", label: "Set motor speed", needs: ["motor"] },
  { k: "buzzer", label: "Play a tone", needs: ["buzzer"] },
  { k: "follow", label: "Follow a knob", needs: ["knob"] },
  { k: "waitKnob", label: "Wait for a knob position", needs: ["knob"] },
  { k: "waitTemp", label: "Wait for a temperature", needs: ["temp"] },
];

/** A sensible new step of this kind for the machine. */
export function newStep(machine: Machine, k: StepKind): Step | null {
  const first = (kind: ModuleKind) => machine.modules.find((m) => m.kind === kind)?.id;
  switch (k) {
    case "wait": return { k, ms: 500 };
    case "led": { const mod = first("led"); return mod ? { k, mod, action: "on" } : null; }
    case "waitButton": { const mod = first("button"); return mod ? { k, mod, state: "pressed" } : null; }
    case "servo": { const mod = first("servo"); return mod ? { k, mod, angle: 90 } : null; }
    case "motor": { const mod = first("motor"); return mod ? { k, mod, speed: 50 } : null; }
    case "buzzer": { const mod = first("buzzer"); return mod ? { k, mod, hz: 440 } : null; }
    case "follow": {
      const knob = first("knob");
      const mod = machine.modules.find((m) => m.kind === "servo" || m.kind === "motor" || m.kind === "led")?.id;
      return knob && mod ? { k, mod, knob, ms: 0 } : null;
    }
    case "waitKnob": { const mod = first("knob"); return mod ? { k, mod, cmp: ">", value: 50 } : null; }
    case "waitTemp": { const mod = first("temp"); return mod ? { k, mod, cmp: ">", value: 30 } : null; }
  }
}

const nameOf = (machine: Machine, id: string) => machine.modules.find((m) => m.id === id)?.name ?? "?";

/** One line describing a step, in plain words. */
export function describeStep(machine: Machine, s: Step): string {
  const n = (id: string) => nameOf(machine, id);
  switch (s.k) {
    case "led": return `${s.action === "toggle" ? "Toggle" : `Switch ${s.action}`} ${n(s.mod)}`;
    case "wait": return `Wait ${s.ms} ms`;
    case "waitButton": return `Wait until ${n(s.mod)} is ${s.state}`;
    case "servo": return `Move ${n(s.mod)} to ${s.angle}°`;
    case "motor": return `Run ${n(s.mod)} at ${s.speed} %`;
    case "buzzer": return s.hz ? `Play ${s.hz} Hz on ${n(s.mod)}` : `Silence ${n(s.mod)}`;
    case "follow": return `${n(s.mod)} follows ${n(s.knob)}${s.ms ? ` for ${s.ms} ms` : " (once per pass)"}`;
    case "waitKnob": return `Wait until ${n(s.mod)} is ${s.cmp === ">" ? "above" : "below"} ${s.value} %`;
    case "waitTemp": return `Wait until ${n(s.mod)} reads ${s.cmp === ">" ? "above" : "below"} ${s.value} °C`;
  }
}

/** Problems that stop the machine from being built. */
export function checkMachine(machine: Machine): string[] {
  const out: string[] = [];
  if (!machine.flow.length) out.push("Add at least one box to the flowchart.");
  const ids = new Set(machine.modules.map((m) => m.id));
  for (const n of allNodes(machine.flow)) {
    if (n.t === "do" && "mod" in n.step && !ids.has(n.step.mod)) out.push(`"${describeStep(machine, n.step)}" uses a part that was removed.`);
    if (n.t === "do" && n.step.k === "follow" && !ids.has(n.step.knob)) out.push("A Follow box uses a knob that was removed.");
    if (n.t === "if" && !ids.has(n.cond.mod)) out.push("A decision uses a part that was removed.");
  }
  for (const m of machine.modules.filter((x) => !x.board)) {
    for (const t of TERMINALS[m.kind]) {
      const w = machine.wires.find((x) => x.mod === m.id && x.term === t.id);
      if (!w) out.push(`Wire ${m.name}'s ${t.label} (to ${allowedPins(m.kind, t.role).length > 3 ? "a pin" : allowedPins(m.kind, t.role).join(" or ")}).`);
      else { const p = wireProblem(machine, m, t, w.pin); if (p) out.push(p); }
    }
  }
  const steps = allNodes(machine.flow).flatMap((n) => (n.t === "do" ? [n.step] : []));
  const hasWaitOrBlock = steps.some((s) => s.k.startsWith("wait") || (s.k === "follow" && s.ms > 0));
  if (machine.repeat && !hasWaitOrBlock && steps.some((s) => s.k === "led" && s.action === "toggle")) {
    out.push("The flowchart repeats with no wait, so a toggling LED would flicker too fast to see. Add a Wait box.");
  }
  return out;
}

// ---------------------------------------------------------------------------------------------
// Code generation

const cIdent = (s: string) => {
  const id = s.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "") || "module";
  return /^[0-9]/.test(id) ? `m_${id}` : id;
};

const port = (pin: string) => pin[1];
const bit = (pin: string) => Number(pin.slice(2));

/** Generate the C program for a machine. Every line is plain register code with a comment. */
export function generateCode(machine: Machine): string {
  return generateCodeMap(machine).code;
}

/** The program, and which flowchart box each line of it belongs to (to light up the running box). */
export function generateCodeMap(machine: Machine): { code: string; lineToNode: Map<number, string> } {
  const lineToNode = new Map<number, string>();
  const L: string[] = [];
  const out = (s = "") => L.push(s);
  const mods = machine.modules;
  const of = (k: ModuleKind) => mods.filter((m) => m.kind === k);
  const leds = of("led"), servos = of("servo"), motors = of("motor"), buzzers = of("buzzer"), knobs = of("knob");
  const buttons = of("button"), temp = of("temp")[0];
  const pwm = [...servos, ...motors, ...buzzers];
  const tims = [...new Set(pwm.map((m) => PWM_PIN[m.pin].tim))].sort();

  const ccr = (m: Module) => `${PWM_PIN[m.pin].tim}->CCR${PWM_PIN[m.pin].ch}`;
  out(`// ${machine.name || "My machine"}`);
  out("// Generated by the Pro machine builder. Every line below is plain register code:");
  out("// open the Registers tab while it runs to see each write land.");
  out("//");
  for (const m of mods) out(`//   ${kindInfo(m.kind).icon} ${m.name}: ${kindInfo(m.kind).label} on ${pinLabel(m)}`);
  out();
  out('#include "stm32f7xx.h"');
  out();

  // Every part gets a name, so the code reads like the flowchart.
  const NAME = new Map<string, string>();
  const taken = new Set<string>();
  for (const m of mods) {
    let n = cIdent(m.name).toUpperCase();
    while (taken.has(n)) n = `${n}_2`;
    taken.add(n); NAME.set(m.id, n);
  }
  const N = (m: Module) => NAME.get(m.id)!;
  if (mods.some((m) => m.pin)) {
    out("// Part names: change a pin here and the whole program follows.");
    for (const m of mods.filter((x) => x.pin)) {
      if (m.kind === "led" || m.kind === "button") {
        out(`#define ${N(m)}_PORT GPIO${port(m.pin)}`);
        out(`#define ${N(m)}_PIN  ${bit(m.pin)}      // ${m.name} on ${pinLabel(m)}`);
      } else if (PWM_PIN[m.pin]) {
        out(`#define ${N(m)}_PWM  ${ccr(m)}   // ${m.name}: its PWM compare register`);
        if (m.kind === "buzzer") out(`#define ${N(m)}_TIMER ${PWM_PIN[m.pin].tim}`);
      } else if (m.kind === "knob") {
        out(`#define ${N(m)}_CH   ${KNOB_CH[m.pin].ch}      // ${m.name}: ADC channel of ${KNOB_CH[m.pin].header}`);
      }
    }
    out();
  }

  // ---- helpers ----
  if (servos.length) {
    out("// Servo: the timer counts in 1 µs steps, so CCR is the pulse width in µs.");
    out("// 1000 µs = 0°, 2000 µs = 180°.");
    out();
  }
  if (knobs.length) {
    out("// Read a knob as 0..100 %: pick the ADC channel, start a conversion, wait for EOC.");
    out("int knob_read(int ch)");
    out("{");
    out("  ADC1->SQR3 = ch;                 // the channel to convert");
    out("  ADC1->CR2 |= (1 << 30);          // SWSTART");
    out("  while (!(ADC1->SR & (1 << 1))) { }   // EOC");
    out("  return ADC1->DR * 100 / 4095;    // 12-bit result to percent");
    out("}");
    out();
  }
  if (temp) {
    out("// Read the temperature sensor (0x48, LM75 style) over I2C: whole degrees C.");
    out("// Returns -100 if the sensor doesn't answer.");
    out("int temp_read(void)");
    out("{");
    out("  I2C1->CR2 = (0x48 << 1) | (1 << 16) | (1 << 13);   // write 1 byte (register 0), START");
    out("  while (!(I2C1->ISR & ((1 << 1) | (1 << 4)))) { }   // TXIS or NACKF");
    out("  if (I2C1->ISR & (1 << 4)) { I2C1->ICR = (1 << 4) | (1 << 5); return -100; }");
    out("  I2C1->TXDR = 0;                                    // temperature register");
    out("  while (!(I2C1->ISR & (1 << 6))) { }                // TC");
    out("  I2C1->CR2 = (0x48 << 1) | (1 << 10) | (2 << 16) | (1 << 25) | (1 << 13);   // read 2 bytes, AUTOEND");
    out("  while (!(I2C1->ISR & (1 << 2))) { }                // RXNE");
    out("  int whole = I2C1->RXDR;                            // MSB = whole degrees");
    out("  while (!(I2C1->ISR & (1 << 2))) { }");
    out("  int half = I2C1->RXDR;                             // LSB bit 7 = 0.5 degree (ignored)");
    out("  while (!(I2C1->ISR & (1 << 5))) { }                // STOPF");
    out("  I2C1->ICR = (1 << 5);");
    out("  if (whole > 127) whole = whole - 256;              // negative temperatures");
    out("  return whole;");
    out("}");
    out();
  }

  // ---- main: init ----
  out("int main(void)");
  out("{");
  const ahb = new Set<string>();
  for (const m of mods.filter((x) => x.pin)) {
    if (m.kind === "temp") ahb.add("B");
    else ahb.add(port(m.pin));
  }
  const apb1: string[] = [];
  for (const t of tims) apb1.push(t === "TIM2" ? "(1 << 0)  /* TIM2 */" : t === "TIM3" ? "(1 << 1)  /* TIM3 */" : "(1 << 2)  /* TIM4 */");
  if (temp) apb1.push("(1 << 21) /* I2C1 */");
  out("  // 1. Clocks: nothing works until its clock is switched on.");
  if (ahb.size) out(`  RCC->AHB1ENR |= ${[...ahb].sort().map((p) => `(1 << ${"ABCDEFG".indexOf(p)})`).join(" | ")};   // GPIO ${[...ahb].sort().join(", ")}`);
  if (apb1.length) out(`  RCC->APB1ENR |= ${apb1.join(" | ")};`);
  if (knobs.length) out("  RCC->APB2ENR |= (1 << 8);    // ADC1");

  if (leds.length) {
    out();
    out("  // 2. LEDs: output mode (MODER = 01).");
    for (const m of leds) out(`  GPIO${port(m.pin)}->MODER = (GPIO${port(m.pin)}->MODER & ~(3U << ${bit(m.pin) * 2})) | (1U << ${bit(m.pin) * 2});   // ${m.name}`);
  }
  if (buttons.length) {
    out();
    for (const m of buttons) {
      out(`  ${N(m)}_PORT->MODER &= ~(3U << (${N(m)}_PIN * 2));   // ${m.name}: input mode (MODER = 00)`);
      if (m.board) out(`  // ${m.name} is the board's own button: it has a pull-down, so pressed reads 1.`);
      else {
        out(`  ${N(m)}_PORT->PUPDR = (${N(m)}_PORT->PUPDR & ~(3U << (${N(m)}_PIN * 2))) | (1U << (${N(m)}_PIN * 2));   // pull-up on`);
        out(`  // ${m.name} connects its pin to GND, so pressed reads 0 and released reads 1.`);
      }
    }
  }
  if (knobs.length) {
    out();
    out("  // Knobs: analog mode (MODER = 11), then switch the ADC on.");
    for (const m of knobs) out(`  GPIO${port(m.pin)}->MODER |= (3U << ${bit(m.pin) * 2});   // ${m.name} on ${KNOB_CH[m.pin].header}`);
    out("  ADC1->SMPR1 = 0x24924924;    // a long sample time on every channel: steady readings");
    out("  ADC1->SMPR2 = 0x24924924;");
    out("  ADC1->CR2 |= 1;              // ADON");
  }
  if (pwm.length) {
    out();
    out("  // PWM pins: alternate function mode (MODER = 10) and the timer's AF number.");
    for (const m of pwm) {
      const p = port(m.pin), b = bit(m.pin), af = PWM_PIN[m.pin].af;
      const reg = b < 8 ? 0 : 1, sh = (b % 8) * 4;
      out(`  GPIO${p}->MODER = (GPIO${p}->MODER & ~(3U << ${b * 2})) | (2U << ${b * 2});`);
      out(`  GPIO${p}->AFR[${reg}] = (GPIO${p}->AFR[${reg}] & ~(0xFU << ${sh})) | (${af}U << ${sh});   // ${m.name}: AF${af} = ${PWM_PIN[m.pin].tim}`);
    }
    for (const t of tims) {
      const on = pwm.filter((m) => PWM_PIN[m.pin].tim === t);
      const kind = on[0].kind;
      out();
      if (kind === "servo") out(`  // ${t} for servos: 16 MHz / 16 = 1 MHz (1 µs ticks), 20000 ticks = 20 ms = 50 Hz.`);
      else if (kind === "motor") out(`  // ${t} for motors: 1 µs ticks, 1000 ticks = 1 kHz. CCR 0..1000 = 0..100 % speed.`);
      else out(`  // ${t} for the buzzer: 1 µs ticks. ARR sets the pitch, CCR = ARR / 2 gives a square wave.`);
      out(`  ${t}->PSC = 15;`);
      out(`  ${t}->ARR = ${kind === "servo" ? 19999 : kind === "motor" ? 999 : 2272};`);
      for (const m of on) {
        const ch = PWM_PIN[m.pin].ch;
        const ccmr = ch <= 2 ? "CCMR1" : "CCMR2";
        const sh = ch % 2 === 1 ? 0 : 8;
        out(`  ${t}->${ccmr} |= (6U << ${sh + 4}) | (1U << ${sh + 3});   // CH${ch}: PWM mode 1, preload`);
        out(`  ${t}->CCR${ch} = ${kind === "servo" ? 1500 : 0};   // ${m.name} ${kind === "servo" ? "starts at 90°" : "starts off"}`);
      }
      out(`  ${t}->CCER |= ${on.map((m) => `(1 << ${(PWM_PIN[m.pin].ch - 1) * 4})`).join(" | ")};   // enable the outputs`);
      out(`  ${t}->EGR = 1;                // load PSC and ARR now`);
      out(`  ${t}->CR1 |= 1;               // start counting`);
    }
  }
  if (temp) {
    out();
    out("  // I2C1 on PB8 (SCL) / PB9 (SDA): open-drain, pull-up, AF4, 100 kHz.");
    out("  GPIOB->MODER  = (GPIOB->MODER & ~(0xFU << 16)) | (0xAU << 16);");
    out("  GPIOB->OTYPER |= (1 << 8) | (1 << 9);");
    out("  GPIOB->PUPDR  = (GPIOB->PUPDR & ~(0xFU << 16)) | (0x5U << 16);");
    out("  GPIOB->AFR[1] = (GPIOB->AFR[1] & ~0xFFU) | 0x44U;");
    out("  I2C1->TIMINGR = 0x00303D5B;   // 100 kHz from 16 MHz");
    out("  I2C1->CR1 |= 1;               // PE");
  }

  // ---- the flowchart ----
  out();
  out(machine.repeat ? "  // 3. The flowchart, from Start, repeated forever." : "  // 3. The flowchart, from Start, once.");
  if (machine.repeat) out("  while (1) {");
  let tmp = 0;
  const cond = (c: Cond): string => {
    const m = mods.find((x) => x.id === c.mod);
    if (!m || !m.pin) return "0";
    if (c.c === "button") {
      const high = `(${N(m)}_PORT->IDR & (1 << ${N(m)}_PIN))`;
      return (c.state === "pressed") === !!m.board ? high : `!${high}`;
    }
    if (c.c === "knob") return `knob_read(${N(m)}_CH) ${c.cmp} ${Math.round(c.value)}`;
    return `temp_read() ${c.cmp} ${Math.round(c.value)}`;
  };
  const emit = (nodes: FlowNode[], ind: string) => {
    const say = (line: string) => out(`${ind}${line}`);
    for (const node of nodes) {
      const mark = (from: number) => { for (let l = from + 1; l <= L.length; l++) lineToNode.set(l, node.id); };
      if (node.t === "if") {
        const from = L.length;
        say(`// Decision: ${describeCond(machine, node.cond)}`);
        const bm = mods.find((x) => x.id === node.cond.mod);
        say(`if (${cond(node.cond)}) {   // ${node.cond.c === "button" ? (bm?.board ? "B1 reads 1 when pressed" : "a pressed button reads 0") : "yes"}`);
        mark(from);
        emit(node.yes, ind + "  ");
        if (node.no.length) { say("} else {"); emit(node.no, ind + "  "); }
        say("}");
        continue;
      }
      const s = node.step;
      const from = L.length;
      say(`// ${describeStep(machine, s)}`);
      const m = "mod" in s ? mods.find((x) => x.id === s.mod) : undefined;
      if ((!m || !m.pin) && s.k !== "wait") { say("// (part missing or not wired: skipped)"); mark(from); continue; }
      switch (s.k) {
        case "led":
          if (s.action === "on") say(`${N(m!)}_PORT->BSRR = (1 << ${N(m!)}_PIN);          // set: on`);
          else if (s.action === "off") say(`${N(m!)}_PORT->BSRR = (1 << (${N(m!)}_PIN + 16));   // reset: off`);
          else say(`${N(m!)}_PORT->ODR ^= (1 << ${N(m!)}_PIN);           // flip`);
          break;
        case "wait": say(`HAL_Delay(${Math.max(0, Math.round(s.ms))});`); break;
        case "waitButton": {
          const high = `(${N(m!)}_PORT->IDR & (1 << ${N(m!)}_PIN))`;
          const waitFor = (s.state === "pressed") === !!m!.board ? "1" : "0";
          say(`while (${waitFor === "1" ? `!${high}` : high}) { }   // until it reads ${waitFor} (${s.state})`);
          say("HAL_Delay(20);   // let the contacts stop bouncing");
          break;
        }
        case "servo": {
          const a = Math.max(0, Math.min(180, Math.round(s.angle)));
          say(`${N(m!)}_PWM = ${1000 + Math.round((a * 1000) / 180)};          // ${a}° = ${1000 + Math.round((a * 1000) / 180)} µs pulse`);
          break;
        }
        case "motor": {
          const v = Math.max(0, Math.min(100, Math.round(s.speed)));
          say(`${N(m!)}_PWM = ${v * 10};          // ${v} % of 1000`);
          break;
        }
        case "buzzer":
          if (s.hz > 0) {
            const arr = Math.max(1, Math.round(1e6 / s.hz) - 1);
            say(`${N(m!)}_TIMER->ARR = ${arr};          // 1 MHz / ${arr + 1} = ${s.hz} Hz`);
            say(`${N(m!)}_PWM = ${Math.floor((arr + 1) / 2)};          // half the period: a square wave`);
          } else say(`${N(m!)}_PWM = 0;          // silent`);
          break;
        case "follow": {
          const k = mods.find((x) => x.id === s.knob);
          if (!k || !k.pin) { say("// (knob missing: skipped)"); break; }
          const read = `knob_read(${N(k)}_CH)`;
          const apply = (pct: string) =>
            m!.kind === "servo" ? `${N(m!)}_PWM = 1000 + ${pct} * 10;   // 0..100 % = 0..180°`
            : m!.kind === "motor" ? `${N(m!)}_PWM = ${pct} * 10;          // 0..100 % speed`
            : `if (${pct} > 50) ${N(m!)}_PORT->BSRR = (1 << ${N(m!)}_PIN); else ${N(m!)}_PORT->BSRR = (1 << (${N(m!)}_PIN + 16));   // on above half`;
          tmp++;
          if (s.ms > 0) {
            say(`uint32_t until${tmp} = HAL_GetTick() + ${s.ms};`);
            say(`while (HAL_GetTick() < until${tmp}) {`);
            say(`  int pct = ${read};`);
            say(`  ${apply("pct")}`);
            say("  HAL_Delay(10);");
            say("}");
          } else {
            say(`int pct${tmp} = ${read};`);
            say(apply(`pct${tmp}`));
          }
          break;
        }
        case "waitKnob": say(`while (!(knob_read(${N(m!)}_CH) ${s.cmp} ${Math.round(s.value)})) { HAL_Delay(10); }`); break;
        case "waitTemp": say(`while (!(temp_read() ${s.cmp} ${Math.round(s.value)})) { HAL_Delay(100); }`); break;
      }
      mark(from);
    }
  };
  emit(machine.flow, machine.repeat ? "    " : "  ");
  if (machine.repeat) out("  }");
  else out("  while (1) { }   // done: stay here");
  out("}");
  return { code: L.join("\n") + "\n", lineToNode };
}

// ---------------------------------------------------------------------------------------------
// Ready-made machines

/** A template: parts with their signal pins, wired up including power and GND. */
function tpl(name: string, parts: [string, ModuleKind, string, string, number, number][], steps: Step[] | FlowNode[], repeat = true): Machine {
  const flow = (steps as (Step | FlowNode)[]).map((x) => ("t" in x ? x : { id: newNodeId(), t: "do" as const, step: x }));
  let m: Machine = { name, modules: parts.map(([id, kind, n, , x, y]) => ({ id, kind, name: n, pin: "", x, y })), wires: [], flow, repeat };
  for (const [id, kind, , pin] of parts) {
    if (kind === "temp") { m = setWire(m, id, "scl", "PB8"); m = setWire(m, id, "sda", "PB9"); }
    else m = setWire(m, id, "sig", pin);
  }
  return autoWire(m);
}


export const TEMPLATES: { id: string; title: string; text: string; machine: Machine }[] = [
  {
    id: "blank", title: "Blank", text: "Start from nothing.",
    machine: { name: "My machine", modules: [], wires: [], flow: [], repeat: true },
  },
  {
    id: "button-led", title: "Button lights an LED", text: "Start → is the button pressed? Yes: LED on. No: LED off. Then back to Start.",
    machine: tpl("Button lights an LED", [
      ["b", "button", "Button", "PF13", 460, 80], ["l", "led", "Red LED", "PF12", 700, 60],
    ], [
      { id: "d1", t: "if", cond: { c: "button", mod: "b", state: "pressed" },
        yes: [{ id: "y1", t: "do", step: { k: "led", mod: "l", action: "on" } }],
        no: [{ id: "n1", t: "do", step: { k: "led", mod: "l", action: "off" } }] },
    ]),
  },
  {
    id: "traffic", title: "Traffic light", text: "Three LEDs: green, then blue as amber, then red, on a timer.",
    machine: tpl("Traffic light", [
      ["g", "led", "Green", "PF12", 440, 60], ["a", "led", "Amber", "PF13", 600, 60], ["r", "led", "Red", "PF14", 760, 60],
    ], [
      { k: "led", mod: "r", action: "off" }, { k: "led", mod: "g", action: "on" }, { k: "wait", ms: 2000 },
      { k: "led", mod: "g", action: "off" }, { k: "led", mod: "a", action: "on" }, { k: "wait", ms: 700 },
      { k: "led", mod: "a", action: "off" }, { k: "led", mod: "r", action: "on" }, { k: "wait", ms: 2000 },
    ]),
  },
  {
    id: "door", title: "Door opener", text: "Press the button: beep, the servo opens the door, waits, then closes it.",
    machine: tpl("Door opener", [
      ["b", "button", "Open button", "PF13", 440, 70], ["l", "led", "Open light", "PF12", 620, 50],
      ["s", "servo", "Door servo", "PA6", 440, 330], ["z", "buzzer", "Beeper", "PA5", 760, 320],
    ], [
      { k: "waitButton", mod: "b", state: "pressed" },
      { k: "buzzer", mod: "z", hz: 880 }, { k: "wait", ms: 150 }, { k: "buzzer", mod: "z", hz: 0 },
      { k: "led", mod: "l", action: "on" }, { k: "servo", mod: "s", angle: 180 }, { k: "wait", ms: 3000 },
      { k: "servo", mod: "s", angle: 0 }, { k: "led", mod: "l", action: "off" },
    ]),
  },
  {
    id: "fan", title: "Smart fan", text: "The fan waits until it is warmer than 28 °C, then a knob sets its speed for 5 s.",
    machine: tpl("Smart fan", [
      ["t", "temp", "Room sensor", "I2C1", 440, 330], ["k", "knob", "Speed knob", "PA3", 440, 60],
      ["l", "led", "Hot light", "PF12", 640, 50], ["m", "motor", "Fan", "PD12", 760, 300],
    ], [
      { k: "motor", mod: "m", speed: 0 }, { k: "led", mod: "l", action: "off" },
      { k: "waitTemp", mod: "t", cmp: ">", value: 28 },
      { k: "led", mod: "l", action: "on" },
      { k: "follow", mod: "m", knob: "k", ms: 5000 },
    ]),
  },
];

export const cloneMachine = (m: Machine): Machine => JSON.parse(JSON.stringify(m));
