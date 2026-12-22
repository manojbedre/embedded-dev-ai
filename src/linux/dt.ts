// The board's device tree: a small dtc (device tree compiler) for .dts source and overlays,
// the live tree the kernel holds, /proc/device-tree generated from it, and overlays applied
// and removed at run time (the Raspberry Pi style dtoverlay tool).

export type DtVal = { s: string[] } | { c: (number | string)[] } | { b: true };
export interface DtNode { name: string; label?: string; props: [string, DtVal][]; children: DtNode[] }
/** One top-level block of a source file: "/" (the root), "&label" or "&{/path}". */
export interface DtBlock { target: string; node: DtNode }
export interface DtFile { plugin: boolean; blocks: DtBlock[] }

export class DtsError extends Error {}

export const BOARD_DTS = `/dts-v1/;

/ {
	model = "Embedded Lab board (simulated)";
	compatible = "embedded-lab,board";
	#address-cells = <1>;
	#size-cells = <1>;

	chosen {
		bootargs = "console=ttyS0,115200 root=/dev/mmcblk0p2 rootwait";
	};

	memory@0 {
		device_type = "memory";
		reg = <0x0 0x3b400000>;
	};

	cpus {
		#address-cells = <1>;
		#size-cells = <0>;

		cpu@0 {
			device_type = "cpu";
			compatible = "arm,cortex-a72";
			reg = <0>;
		};

		cpu@1 {
			device_type = "cpu";
			compatible = "arm,cortex-a72";
			reg = <1>;
		};
	};

	soc {
		compatible = "simple-bus";
		#address-cells = <1>;
		#size-cells = <1>;
		ranges;

		gpio: gpio@fe200000 {
			compatible = "embedded-lab,gpio";
			reg = <0xfe200000 0xb4>;
			gpio-controller;
			#gpio-cells = <2>;
			interrupt-controller;
			#interrupt-cells = <2>;
		};

		uart0: serial@fe201000 {
			compatible = "arm,pl011";
			reg = <0xfe201000 0x200>;
			status = "okay";
		};

		i2c1: i2c@fe804000 {
			compatible = "embedded-lab,i2c";
			reg = <0xfe804000 0x1000>;
			clock-frequency = <100000>;
			status = "okay";
		};

		uart1: serial@fe215040 {
			compatible = "embedded-lab,mini-uart";
			reg = <0xfe215040 0x40>;
			status = "disabled";
		};

		spi0: spi@fe204000 {
			compatible = "embedded-lab,spi";
			reg = <0xfe204000 0x200>;
			status = "okay";
		};
	};
};
`;

// ------------------------------------------------------------------ parsing .dts

export function parseDts(src: string, file: string): DtFile {
  let i = 0, line = 1, col = 1;
  const err = (msg = "syntax error"): never => { throw new DtsError(`Error: ${file}:${line}.${col}-${col + 1} ${msg}\nFATAL ERROR: Unable to parse input tree\n`); };
  const adv = (n: number) => { for (let k = 0; k < n; k++) { if (src[i] === "\n") { line++; col = 1; } else col++; i++; } };
  const skip = () => {
    for (;;) {
      if (/\s/.test(src[i] ?? "")) { adv(1); continue; }
      if (src.startsWith("//", i)) { while (i < src.length && src[i] !== "\n") adv(1); continue; }
      if (src.startsWith("/*", i)) { const e = src.indexOf("*/", i + 2); if (e < 0) err("unterminated comment"); adv(e + 2 - i); continue; }
      break;
    }
  };
  const peek = (s: string) => { skip(); return src.startsWith(s, i); };
  const eat = (s: string) => { if (!peek(s)) err(); adv(s.length); };
  const NAME = /[A-Za-z0-9,._+@#?-]+/y;
  const name = () => { skip(); NAME.lastIndex = i; const m = NAME.exec(src); if (!m) err(); adv(m![0].length); return m![0]; };
  const num = (t: string) => {
    const v = /^0x[0-9a-f]+$/i.test(t) ? parseInt(t, 16) : /^\d+$/.test(t) ? parseInt(t, 10) : NaN;
    if (Number.isNaN(v)) err();
    return v;
  };
  const value = (): DtVal => {
    skip();
    if (src[i] === '"') {
      const out: string[] = [];
      for (;;) {
        skip();
        if (src[i] !== '"') err();
        adv(1);
        let s = "";
        while (i < src.length && src[i] !== '"') { if (src[i] === "\n") err("unterminated string"); if (src[i] === "\\") { adv(1); s += src[i] === "n" ? "\n" : src[i]; } else s += src[i]; adv(1); }
        adv(1);
        out.push(s);
        if (!peek(",")) break;
        adv(1);
      }
      return { s: out };
    }
    if (src[i] === "<") {
      adv(1);
      const c: (number | string)[] = [];
      for (;;) {
        skip();
        if (src[i] === ">") { adv(1); break; }
        if (src[i] === "&") { adv(1); c.push("&" + name()); continue; }
        if (src[i] === "(") { // a simple sum like (17 + 1) is not supported: keep it plain
          err("expressions are not supported here: write the number");
        }
        const t = name();
        c.push(num(t));
      }
      if (peek(",")) err("only one <...> list per property in this practice dtc");
      return { c };
    }
    return err();
  };
  const body = (n: DtNode) => {
    eat("{");
    for (;;) {
      skip();
      if (src[i] === "}") { adv(1); eat(";"); return; }
      if (i >= src.length) err("unexpected end of file (a '}' is missing)");
      let label: string | undefined;
      let nm = name();
      skip();
      if (src[i] === ":") { adv(1); label = nm; nm = name(); skip(); }
      if (src[i] === "{") {
        const child: DtNode = { name: nm, label, props: [], children: [] };
        body(child);
        const old = n.children.findIndex((c) => c.name === nm);
        if (old >= 0) n.children[old] = mergeNode(n.children[old], child); else n.children.push(child);
      } else if (src[i] === "=") {
        adv(1);
        const v = value();
        eat(";");
        setProp(n, nm, v);
      } else if (src[i] === ";") {
        adv(1);
        setProp(n, nm, { b: true });
      } else err();
    }
  };
  const out: DtFile = { plugin: false, blocks: [] };
  skip();
  if (!peek("/dts-v1/")) err("the file must start with /dts-v1/;");
  eat("/dts-v1/"); eat(";");
  for (;;) {
    skip();
    if (i >= src.length) break;
    if (peek("/plugin/")) { eat("/plugin/"); eat(";"); out.plugin = true; continue; }
    let target: string;
    if (peek("&{")) { adv(2); const e = src.indexOf("}", i); if (e < 0) err(); target = "&{" + src.slice(i, e).trim() + "}"; adv(e + 1 - i); }
    else if (peek("&")) { adv(1); target = "&" + name(); }
    else if (peek("/")) { adv(1); target = "/"; }
    else return err();
    const node: DtNode = { name: "", props: [], children: [] };
    body(node);
    out.blocks.push({ target, node });
  }
  return out;
}

function setProp(n: DtNode, name: string, v: DtVal) {
  const k = n.props.findIndex(([p]) => p === name);
  if (k >= 0) n.props[k] = [name, v]; else n.props.push([name, v]);
}

function mergeNode(a: DtNode, b: DtNode): DtNode {
  for (const [p, v] of b.props) setProp(a, p, v);
  for (const c of b.children) {
    const k = a.children.findIndex((x) => x.name === c.name);
    if (k >= 0) a.children[k] = mergeNode(a.children[k], c); else a.children.push(c);
  }
  if (b.label) a.label = b.label;
  return a;
}

const clone = (n: DtNode): DtNode => ({ name: n.name, label: n.label, props: n.props.map(([p, v]) => [p, JSON.parse(JSON.stringify(v))]), children: n.children.map(clone) });

/** All labels in a tree, with the node's path. */
function labels(n: DtNode, path = ""): Map<string, string> {
  const m = new Map<string, string>();
  const walk = (x: DtNode, p: string) => {
    if (x.label) m.set(x.label, p || "/");
    for (const c of x.children) walk(c, `${p}/${c.name}`);
  };
  walk(n, path);
  return m;
}

export function findNode(root: DtNode, path: string): DtNode | null {
  let n = root;
  for (const part of path.split("/").filter(Boolean)) {
    const c = n.children.find((x) => x.name === part);
    if (!c) return null;
    n = c;
  }
  return n;
}

export const prop = (n: DtNode, name: string) => n.props.find(([p]) => p === name)?.[1];
export const propStrings = (n: DtNode, name: string) => { const v = prop(n, name); return v && "s" in v ? v.s : []; };

// ------------------------------------------------------------------ compiled blobs

const DTB_MAGIC = "\u00d0\u000d\u00fe\u00ed";
const MARK = "\u0000EDA-DTB:";

export function encodeDtb(f: DtFile): string { return DTB_MAGIC + MARK + JSON.stringify(f) + "\u0000".repeat(1200); }
export function decodeDtb(content: string): DtFile | null {
  if (!content.startsWith(DTB_MAGIC)) return null;
  const i = content.indexOf(MARK);
  if (i < 0) return null;
  const end = content.indexOf("\u0000", i + MARK.length);
  try { return JSON.parse(content.slice(i + MARK.length, end < 0 ? undefined : end)); } catch { return null; }
}
export const isDtb = (content: string) => content.startsWith(DTB_MAGIC);
export function describeDtb(content: string) {
  return `Device Tree Blob version 17, size=${content.length}, boot CPU=0, string block size=${Math.round(content.length / 6)}, DT structure block size=${Math.round(content.length / 2)}`;
}

/** Compile a .dts file: check every &label it uses (unless it is an overlay, which resolves them when applied). */
export function compileDts(src: string, file: string): { ok: true; dtb: DtFile } | { ok: false; msg: string } {
  let f: DtFile;
  try { f = parseDts(src, file); } catch (e) { if (e instanceof DtsError) return { ok: false, msg: e.message }; throw e; }
  if (!f.blocks.length) return { ok: false, msg: `Error: ${file}: no nodes: add a / { ... }; or &{/} { ... }; block\nFATAL ERROR: Unable to parse input tree\n` };
  if (!f.plugin) {
    const root: DtNode = { name: "", props: [], children: [] };
    for (const b of f.blocks) if (b.target === "/") mergeNode(root, clone(b.node));
    const known = labels(root);
    for (const b of f.blocks) {
      if (b.target !== "/") return { ok: false, msg: `Error: ${file}: Label or path ${b.target.slice(1)} not found\n(Hint: a file that changes nodes it doesn't define is an overlay: add /plugin/; under /dts-v1/;)\nFATAL ERROR: Syntax error parsing input tree\n` };
    }
    const bad = refs(root).find((r) => !known.has(r.label));
    if (bad) return { ok: false, msg: `ERROR (phandle_references): ${bad.path}: Reference to non-existent node or label "${bad.label}"\n\nERROR: Input tree has errors, aborting (use -f to force output)\n` };
  }
  return { ok: true, dtb: f };
}

function refs(n: DtNode, path = ""): { path: string; prop: string; label: string; index: number }[] {
  const out: { path: string; prop: string; label: string; index: number }[] = [];
  for (const [p, v] of n.props) if ("c" in v) v.c.forEach((x, k) => { if (typeof x === "string") out.push({ path: path || "/", prop: p, label: x.slice(1), index: k * 4 }); });
  for (const c of n.children) out.push(...refs(c, `${path}/${c.name}`));
  return out;
}

// ------------------------------------------------------------------ printing (dtc -O dts)

function hex(v: number) { return "0x" + v.toString(16).padStart(2, "0"); }

function printProp(p: string, v: DtVal, phandles: Map<string, number>): string {
  if ("b" in v) return `${p};`;
  if ("s" in v) return `${p} = ${v.s.map((s) => JSON.stringify(s)).join(", ")};`;
  return `${p} = <${v.c.map((x) => (typeof x === "string" ? (phandles.has(x.slice(1)) ? hex(phandles.get(x.slice(1))!) : x) : hex(x))).join(" ")}>;`;
}

function printNode(n: DtNode, depth: number, phandles: Map<string, number>, keepLabels: boolean): string {
  const tab = "\t".repeat(depth);
  const head = n.name === "" ? "/" : (keepLabels && n.label ? `${n.label}: ` : "") + n.name;
  const lines = [`${tab}${head} {`];
  for (const [p, v] of n.props) lines.push(`${tab}\t${printProp(p, v, keepLabels ? new Map() : phandles)}`);
  if (!keepLabels && n.label && phandles.has(n.label)) lines.push(`${tab}\tphandle = <${hex(phandles.get(n.label)!)}>;`);
  for (const c of n.children) lines.push("", printNode(c, depth + 1, phandles, keepLabels));
  lines.push(`${tab}};`);
  return lines.join("\n");
}

/** What `dtc -O dts` prints for a compiled overlay: fragments, __overlay__ and __fixups__, as the real dtc does. */
export function printOverlay(f: DtFile): string {
  const out = ["/dts-v1/;", "", "/ {"];
  const fixups = new Map<string, string[]>();
  f.blocks.forEach((b, k) => {
    const tgt = b.target === "/" ? 'target-path = "/";' : b.target.startsWith("&{") ? `target-path = ${JSON.stringify(b.target.slice(2, -1))};` : "target = <0xffffffff>;";
    if (b.target.startsWith("&") && !b.target.startsWith("&{")) fixups.set(b.target.slice(1), [...(fixups.get(b.target.slice(1)) ?? []), `/fragment@${k}:target:0`]);
    for (const r of refs(b.node, `/fragment@${k}/__overlay__`)) fixups.set(r.label, [...(fixups.get(r.label) ?? []), `${r.path}:${r.prop}:${r.index}`]);
    const body = printNode({ ...b.node, name: "__overlay__" }, 2, new Map(), false).replace(/<&\w+/g, "<0xffffffff");
    out.push("", `\tfragment@${k} {`, `\t\t${tgt}`, "", body, "\t};");
  });
  if (fixups.size) {
    out.push("", "\t__fixups__ {");
    for (const [l, ps] of fixups) out.push(`\t\t${l} = ${ps.map((p) => JSON.stringify(p)).join(", ")};`);
    out.push("\t};");
  }
  out.push("};", "");
  return out.join("\n");
}

// ------------------------------------------------------------------ the live tree

export interface Overlay { name: string; dtb: DtFile }

/** The base board tree with the overlays applied, in order. Throws the kernel's complaint for a bad overlay. */
export function liveTree(overlays: Overlay[]): DtNode {
  const base = parseDts(BOARD_DTS, "board.dts");
  const root = clone(base.blocks[0].node);
  for (const o of overlays) applyOverlay(root, o.dtb);
  return root;
}

export function applyOverlay(root: DtNode, f: DtFile) {
  const lab = labels(root);
  for (const b of f.blocks) {
    let target: DtNode | null;
    if (b.target === "/") target = root;
    else if (b.target.startsWith("&{")) target = findNode(root, b.target.slice(2, -1));
    else { const p = lab.get(b.target.slice(1)); if (!p) throw new Error(`OF: resolver: node label '${b.target.slice(1)}' not found in live devicetree symbols table`); target = findNode(root, p); }
    if (!target) throw new Error(`OF: overlay: find target, node: /fragment@0, path '${b.target.slice(2, -1)}' not found`);
    for (const r of refs(b.node)) if (!lab.has(r.label)) throw new Error(`OF: resolver: node label '${r.label}' not found in live devicetree symbols table`);
    mergeNode(target, clone(b.node));
  }
}

export function phandles(root: DtNode): Map<string, number> {
  const m = new Map<string, number>();
  let k = 1;
  const walk = (n: DtNode) => { if (n.label) m.set(n.label, k++); n.children.forEach(walk); };
  walk(root);
  return m;
}

/** dtc -I fs -O dts /proc/device-tree: the live tree, as the kernel holds it (labels become phandles). */
export function printLive(root: DtNode): string {
  const ph = phandles(root);
  const lab = labels(root);
  const sym: DtNode = { name: "__symbols__", props: [...lab].map(([l, p]) => [l, { s: [p] }] as [string, DtVal]), children: [] };
  const withSym: DtNode = { ...root, children: [...root.children, sym] };
  return "/dts-v1/;\n\n" + printNode(withSym, 0, ph, false) + "\n";
}

/** The source of a plain .dts, re-printed (dtc -I dts -O dts). */
export function printSource(f: DtFile): string {
  if (f.plugin) return printOverlay(f);
  const root: DtNode = { name: "", props: [], children: [] };
  for (const b of f.blocks) mergeNode(root, clone(b.node));
  return "/dts-v1/;\n\n" + printNode(root, 0, phandles(root), false) + "\n";
}

/** Nodes that become platform devices: children of / and of simple-bus nodes that have a compatible. */
export function platformDevices(root: DtNode): { path: string; node: DtNode; dev: string }[] {
  const out: { path: string; node: DtNode; dev: string }[] = [];
  const walk = (n: DtNode, path: string, bus: boolean) => {
    for (const c of n.children) {
      const p = `${path}/${c.name}`;
      const st = propStrings(c, "status")[0];
      if (st && st !== "okay" && st !== "ok") continue;
      if (propStrings(c, "compatible").length && !["cpus", "memory", "chosen"].includes(c.name.split("@")[0])) {
        const [base, addr] = c.name.split("@");
        out.push({ path: p, node: c, dev: addr && bus ? `${addr}.${base}` : c.name });
      }
      if (propStrings(c, "compatible").includes("simple-bus")) walk(c, p, true);
    }
  };
  walk(root, "", false);
  return out;
}

/** The files the kernel shows for one property under /proc/device-tree. */
export function propFile(v: DtVal, ph: Map<string, number>): string {
  if ("b" in v) return "";
  if ("s" in v) return v.s.join("\u0000");
  return v.c.map((x) => { const n = typeof x === "string" ? ph.get(x.slice(1)) ?? 0 : x; return String.fromCharCode((n >>> 24) & 255, (n >>> 16) & 255, (n >>> 8) & 255, n & 255); }).join("");
}

/** Which GPIO line a "<&gpio 17 0>" property names, or why it can't. */
/** The flags cell of a GPIO property: 1 = GPIO_ACTIVE_LOW. */
export function gpioFlagsFromProp(n: DtNode, con: string): number {
  const v = prop(n, `${con}-gpios`) ?? prop(n, `${con}-gpio`);
  return v && "c" in v && typeof v.c[2] === "number" ? v.c[2] : 0;
}

export function gpioFromProp(n: DtNode, con: string): number | "missing" | "bad" {
  const v = prop(n, `${con}-gpios`) ?? prop(n, `${con}-gpio`);
  if (!v) return "missing";
  if (!("c" in v) || v.c[0] !== "&gpio" || typeof v.c[1] !== "number") return "bad";
  return v.c[1];
}

/** Devices on the I2C buses: children of an enabled I2C controller, named BUS-00ADDR like the kernel does (1-0048). */
export function i2cDevices(root: DtNode): { path: string; node: DtNode; dev: string; bus: number; addr: number }[] {
  const out: { path: string; node: DtNode; dev: string; bus: number; addr: number }[] = [];
  const ok = (n: DtNode) => { const st = propStrings(n, "status")[0]; return !st || st === "okay" || st === "ok"; };
  const walk = (n: DtNode, path: string) => {
    for (const c of n.children) {
      const p = `${path}/${c.name}`;
      if (propStrings(c, "compatible").some((x) => /,i2c$/.test(x)) && ok(c)) {
        const bus = c.label && /^i2c(\d+)$/.test(c.label) ? Number(c.label.slice(3)) : 1;
        for (const d of c.children) {
          if (!ok(d) || !propStrings(d, "compatible").length) continue;
          const reg = prop(d, "reg");
          const addr = reg && "c" in reg && typeof reg.c[0] === "number" ? reg.c[0] : parseInt(d.name.split("@")[1] ?? "0", 16);
          out.push({ path: `${p}/${d.name}`, node: d, dev: `${bus}-${addr.toString(16).padStart(4, "0")}`, bus, addr });
        }
      }
      walk(c, p);
    }
  };
  walk(root, "");
  return out;
}
