// A small git for the Git and CI/CD lesson: init, config, status, add, commit, log, diff,
// branch, switch/checkout, merge (fast-forward or a simple merge commit), restore, .gitignore,
// remote and push. After a push, `gh run watch` runs the steps of .github/workflows/*.yml on a
// fresh "runner" machine holding a copy of the pushed commit, the way GitHub Actions does.

import type { IO, Shell } from "./shell";
import type { FileNode, LinuxSystem } from "./system";

type Cmd = (args: string[], stdin: string, io: IO, sh: Shell) => Promise<number> | number;
type Tree = Map<string, string>;

interface Commit { hash: string; parent: string | null; parent2?: string; msg: string; author: string; email: string; date: Date; tree: Tree }
interface CiStep { name: string; ok: boolean | null; log: string }
export interface CiRun { id: number; commit: string; msg: string; branch: string; workflow: string; steps: CiStep[]; status: "queued" | "success" | "failure"; done: boolean }
interface Repo {
  root: string;
  commits: Map<string, Commit>;
  branches: Map<string, string | null>;
  head: string;
  index: Tree;
  remotes: Map<string, string>;
  pushed: Map<string, string>;
  runs: CiRun[];
  /** Commits made so far (feeds the hash, so the same steps give the same hashes). */
  n: number;
}

const repos = new WeakMap<LinuxSystem, Map<string, Repo>>();
const configs = new WeakMap<LinuxSystem, Map<string, string>>();

function hashOf(text: string) {
  let h1 = 0x811c9dc5, h2 = 0x01000193;
  for (let i = 0; i < text.length; i++) { h1 = Math.imul(h1 ^ text.charCodeAt(i), 16777619); h2 = Math.imul(h2 + text.charCodeAt(i), 2246822519); }
  const hex = (n: number) => (n >>> 0).toString(16).padStart(8, "0");
  return (hex(h1) + hex(h2) + hex(h1 ^ h2) + hex(Math.imul(h1, 31) ^ h2) + hex(h2 * 7 + h1)).slice(0, 40);
}

const cfg = (sys: LinuxSystem) => { let c = configs.get(sys); if (!c) { c = new Map(); configs.set(sys, c); } return c; };

/** The repository that contains the current folder, if any. */
function findRepo(sys: LinuxSystem): Repo | null {
  const all = repos.get(sys);
  if (!all) return null;
  let dir = sys.cwd;
  for (;;) {
    const r = all.get(dir);
    if (r && sys.find(dir + "/.git")) return r;
    if (dir === "/" || !dir) return null;
    dir = dir.slice(0, dir.lastIndexOf("/")) || "/";
  }
}

function globRe(p: string) {
  return new RegExp("^" + p.replace(/[.+^${}()|\\]/g, "\\$&").replace(/\*/g, "[^/]*").replace(/\?/g, ".") + "$");
}

function ignored(sys: LinuxSystem, r: Repo, rel: string) {
  const gi = sys.find(r.root + "/.gitignore");
  if (!gi) return false;
  const name = rel.split("/").pop()!;
  for (let line of gi.content.split("\n")) {
    line = line.trim();
    if (!line || line.startsWith("#")) continue;
    const dirOnly = line.endsWith("/");
    const pat = line.replace(/\/$/, "").replace(/^\//, "");
    if (dirOnly) { if (rel === pat || rel.startsWith(pat + "/")) return true; continue; }
    if (pat.includes("/") ? globRe(pat).test(rel) : globRe(pat).test(name) || rel.split("/").some((part) => globRe(pat).test(part))) return true;
  }
  return false;
}

/** Every file of the working tree, relative to the repo root (without .git and ignored files). */
function workTree(sys: LinuxSystem, r: Repo, all = false): Tree {
  const out: Tree = new Map();
  const walk = (n: FileNode, rel: string) => {
    for (const [name, c] of n.children) {
      const p = rel ? `${rel}/${name}` : name;
      if (p === ".git") continue;
      if (c.kind === "dir") walk(c, p);
      else if (c.kind === "file" && (all || !ignored(sys, r, p))) out.set(p, c.content);
    }
  };
  const root = sys.find(r.root);
  if (root) walk(root, "");
  return out;
}

const headCommit = (r: Repo) => { const h = r.branches.get(r.head); return h ? r.commits.get(h)! : null; };
const headTree = (r: Repo): Tree => headCommit(r)?.tree ?? new Map();
const short = (h: string) => h.slice(0, 7);
const rel = (sys: LinuxSystem, r: Repo, p: string) => { const abs = sys.resolve(p); return abs === r.root ? "" : abs.startsWith(r.root + "/") ? abs.slice(r.root.length + 1) : null; };
const isBinary = (t: string) => t.startsWith("\u007fELF");

/** A small line diff (longest common subsequence), as unified-diff lines. */
function lineDiff(a: string, b: string): { lines: string[]; add: number; del: number } {
  const x = a ? a.replace(/\n$/, "").split("\n") : [], y = b ? b.replace(/\n$/, "").split("\n") : [];
  const n = x.length, m = y.length;
  const L: number[][] = Array.from({ length: n + 1 }, () => new Array(m + 1).fill(0));
  for (let i = n - 1; i >= 0; i--) for (let j = m - 1; j >= 0; j--) L[i][j] = x[i] === y[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
  const out: string[] = []; let i = 0, j = 0, add = 0, del = 0;
  while (i < n || j < m) {
    if (i < n && j < m && x[i] === y[j]) { out.push(" " + x[i]); i++; j++; }
    else if (i < n && (j >= m || L[i + 1][j] >= L[i][j + 1])) { out.push("-" + x[i]); i++; del++; }
    else { out.push("+" + y[j]); j++; add++; }
  }
  return { lines: out, add, del };
}

function showDiff(io: IO, path: string, a: string | undefined, b: string | undefined) {
  if (a === b) return;
  if ((a && isBinary(a)) || (b && isBinary(b))) { io.out(`diff --git a/${path} b/${path}\nBinary files ${a === undefined ? "/dev/null" : "a/" + path} and ${b === undefined ? "/dev/null" : "b/" + path} differ\n`); return; }
  const d = lineDiff(a ?? "", b ?? "");
  // Keep 3 lines of context around changes, like git.
  const keep = d.lines.map((l, k) => l[0] !== " " || d.lines.slice(Math.max(0, k - 3), k + 4).some((x) => x[0] !== " "));
  io.out(`diff --git a/${path} b/${path}\n${a === undefined ? "new file mode 100644\n" : b === undefined ? "deleted file mode 100644\n" : ""}--- ${a === undefined ? "/dev/null" : "a/" + path}\n+++ ${b === undefined ? "/dev/null" : "b/" + path}\n`);
  let oldLine = 1, newLine = 1, k = 0;
  while (k < d.lines.length) {
    if (!keep[k]) { if (d.lines[k][0] !== "+") oldLine++; if (d.lines[k][0] !== "-") newLine++; k++; continue; }
    const start = k, o0 = oldLine, n0 = newLine;
    let body = "";
    while (k < d.lines.length && keep[k]) { const l = d.lines[k]; body += l + "\n"; if (l[0] !== "+") oldLine++; if (l[0] !== "-") newLine++; k++; }
    const oc = oldLine - o0, nc = newLine - n0;
    io.out(`@@ -${oc ? o0 : o0 - 1}${oc === 1 ? "" : "," + oc} +${nc ? n0 : n0 - 1}${nc === 1 ? "" : "," + nc} @@\n${body}`);
    void start;
  }
}

function changes(from: Tree, to: Tree) {
  const out: { path: string; kind: "new file" | "modified" | "deleted" }[] = [];
  for (const [p, c] of to) if (!from.has(p)) out.push({ path: p, kind: "new file" }); else if (from.get(p) !== c) out.push({ path: p, kind: "modified" });
  for (const p of from.keys()) if (!to.has(p)) out.push({ path: p, kind: "deleted" });
  return out.sort((a, b) => (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}

function writeTree(sys: LinuxSystem, r: Repo, from: Tree, to: Tree) {
  for (const [p, c] of to) {
    const abs = `${r.root}/${p}`;
    const n = sys.find(abs);
    if (n && n.kind === "file") { if (n.content !== c) { n.content = c; n.mtime = new Date(); } }
    else sys.writeNew(abs, c, isBinary(c) ? 0o755 : 0o644, sys.user);
  }
  for (const p of from.keys()) if (!to.has(p)) { const { parent, name } = sys.parentOf(`${r.root}/${p}`); parent?.children.delete(name); }
}

function ancestors(r: Repo, h: string | null) {
  const seen = new Set<string>();
  const stack = h ? [h] : [];
  while (stack.length) { const x = stack.pop()!; if (seen.has(x)) continue; seen.add(x); const c = r.commits.get(x)!; if (c.parent) stack.push(c.parent); if (c.parent2) stack.push(c.parent2); }
  return seen;
}

// ---------------------------------------------------------------- the CI runner

function parseWorkflow(text: string): { name: string; steps: { name: string; run?: string; uses?: string }[]; on: string[] } | string {
  const lines = text.split("\n");
  const name = /^name:\s*(.+)$/m.exec(text)?.[1].trim().replace(/^["']|["']$/g, "") ?? "CI";
  const on = /^on:\s*\[?([^\]\n]*)\]?/m.exec(text)?.[1].split(",").map((x) => x.trim()).filter(Boolean) ?? [];
  if (!/^on:/m.test(text)) return "missing 'on:' (when should it run? for example on: [push])";
  if (!/^jobs:/m.test(text)) return "missing 'jobs:'";
  const si = lines.findIndex((l) => /^\s+steps:\s*$/.test(l));
  if (si < 0) return "missing 'steps:' under the job";
  const steps: { name: string; run?: string; uses?: string }[] = [];
  const stepIndent = (lines[si + 1]?.match(/^(\s*)-/)?.[1].length) ?? -1;
  if (stepIndent < 0) return `line ${si + 2}: each step must start with "- " (check the indentation)`;
  for (let k = si + 1; k < lines.length; k++) {
    const l = lines[k];
    if (!l.trim()) continue;
    const ind = l.match(/^(\s*)/)![1].length;
    if (ind < stepIndent) break;
    if (/\t/.test(l)) return `line ${k + 1}: YAML does not allow tabs, use spaces`;
    const item = new RegExp(`^\\s{${stepIndent}}-\\s+(\\w+):\\s*(.*)$`).exec(l);
    const field = ind === stepIndent + 2 ? /^\s+(\w+):\s*(.*)$/.exec(l) : null;
    if (item) steps.push({ name: "" });
    const f = item ? [item[1], item[2]] : field ? [field[1], field[2]] : null;
    if (!f || !steps.length) continue;
    const s = steps[steps.length - 1];
    let v = f[1].trim().replace(/^["']|["']$/g, "");
    if (v === "|") {
      const body: string[] = [];
      const bi = (lines[k + 1]?.match(/^(\s*)/)?.[1].length) ?? 0;
      while (k + 1 < lines.length && (lines[k + 1].trim() === "" || (lines[k + 1].match(/^(\s*)/)![1].length >= bi && bi > ind))) { body.push(lines[++k].slice(bi)); }
      v = body.join("\n").trim();
    }
    if (f[0] === "name") s.name = v; else if (f[0] === "run") s.run = v; else if (f[0] === "uses") s.uses = v;
  }
  for (const s of steps) if (!s.name) s.name = s.run ? `Run ${s.run.split("\n")[0]}` : s.uses ? `Run ${s.uses}` : "step";
  return { name, steps, on };
}

async function runCi(run: CiRun, wf: ReturnType<typeof parseWorkflow>, tree: Tree, makeShell: () => Shell) {
  if (typeof wf === "string") return;
  const sh = makeShell();
  const work = "/home/runner/work/project";
  for (const st of [{ name: "Set up job", log: "Runner: ubuntu-24.04 (x86-64)\n" }, ...wf.steps]) {
    const step: CiStep = { name: st.name, ok: null, log: "" };
    run.steps.push(step);
    if ("log" in st) { step.log = st.log as string; step.ok = true; continue; }
    if (run.status === "failure") { step.log = "(skipped because an earlier step failed)\n"; continue; }
    if (st.uses) {
      if (/actions\/checkout/.test(st.uses)) {
        sh.sys.mkdirs(work, 0o755, "learner");
        for (const [p, c] of tree) sh.sys.writeNew(`${work}/${p}`, c, isBinary(c) || /\.sh$/.test(p) ? 0o755 : 0o644, "learner");
        sh.sys.cwd = work;
        step.log = `Syncing repository: ${run.commit}\nChecked out ${tree.size} files.\n`;
      } else if (/actions\/upload-artifact/.test(st.uses)) step.log = "Uploaded artifact: firmware\n";
      else step.log = `${st.uses}: done\n`;
      step.ok = true; continue;
    }
    let out = "";
    const io: IO = { out: (t) => { out += t; }, err: (t) => { out += t; }, cancelled: () => false };
    let status = 0;
    for (const line of (st.run ?? "").split("\n")) {
      if (!line.trim()) continue;
      out += `+ ${line}\n`;
      status = await sh.run(line, io);
      if (status !== 0) break;
    }
    step.log = out + (status !== 0 ? `Error: Process completed with exit code ${status}.\n` : "");
    step.ok = status === 0;
    if (!step.ok) run.status = "failure";
  }
  if (run.status !== "failure") run.status = "success";
  run.done = true;
}

// ---------------------------------------------------------------- git

const git: Cmd = async (args, _stdin, io, sh) => {
  const sys = sh.sys;
  const sub = args[0];
  const rest = args.slice(1);
  if (!sub || sub === "--help" || sub === "help") { io.out("usage: git <command>\n  init, config, status, add, commit, log, diff, branch, switch, checkout, merge, restore, remote, push\n"); return sub ? 0 : 1; }
  if (sub === "--version" || sub === "version") { io.out("git version 2.43.0\n"); return 0; }
  if (sub === "config") {
    const c = cfg(sys);
    const keys = rest.filter((a) => !a.startsWith("--"));
    if (rest.includes("--list") || rest.includes("-l")) { io.out([...c].map(([k, v]) => `${k}=${v}\n`).join("")); return 0; }
    if (keys.length === 1) { const v = c.get(keys[0]); if (v === undefined) return 1; io.out(v + "\n"); return 0; }
    if (keys.length >= 2) { c.set(keys[0], keys.slice(1).join(" ")); return 0; }
    io.err("usage: git config [--global] name [value]\n"); return 129;
  }
  if (sub === "init") {
    const dir = sys.resolve(rest[0] ?? ".");
    if (!sys.find(dir)) sys.mkdirs(dir, 0o755, sys.user);
    let all = repos.get(sys); if (!all) { all = new Map(); repos.set(sys, all); }
    const again = all.has(dir) && !!sys.find(dir + "/.git");
    sys.mkdirs(dir + "/.git", 0o755, sys.user);
    sys.writeNew(dir + "/.git/HEAD", "ref: refs/heads/main\n", 0o644, sys.user);
    if (!again) all.set(dir, { root: dir, commits: new Map(), branches: new Map([["main", null]]), head: "main", index: new Map(), remotes: new Map(), pushed: new Map(), runs: [], n: 0 });
    io.out(`${again ? "Reinitialized existing" : "Initialized empty"} Git repository in ${dir}/.git/\n`);
    return 0;
  }
  const r = findRepo(sys);
  if (!r) { io.err("fatal: not a git repository (or any of the parent directories): .git\n(Run git init in your project folder first.)\n"); return 128; }

  if (sub === "status") {
    const work = workTree(sys, r), head = headTree(r);
    const staged = changes(head, r.index);
    const unstaged = changes(r.index, work).filter((c) => c.kind !== "new file" || r.index.has(c.path));
    // An untracked folder shows as "dir/", like git, when nothing inside it is tracked.
    const tracked = [...r.index.keys()];
    const untracked = [...new Set([...work.keys()].filter((p) => !r.index.has(p)).map((p) => {
      const parts = p.split("/");
      for (let k = 1; k < parts.length; k++) { const d = parts.slice(0, k).join("/") + "/"; if (!tracked.some((t) => t.startsWith(d))) return d; }
      return p;
    }))].sort();
    if (rest.includes("-s") || rest.includes("--short")) {
      const all = new Set([...staged.map((c) => c.path), ...unstaged.map((c) => c.path)]);
      for (const p of [...all].sort()) {
        const s = staged.find((c) => c.path === p), u = unstaged.find((c) => c.path === p);
        const code = (c?: { kind: string }) => (!c ? " " : c.kind === "new file" ? "A" : c.kind === "deleted" ? "D" : "M");
        io.out(`${code(s)}${code(u)} ${p}\n`);
      }
      for (const p of untracked) io.out(`?? ${p}\n`);
      return 0;
    }
    let out = `On branch ${r.head}\n`;
    if (!headCommit(r)) out += "\nNo commits yet\n";
    if (staged.length) out += `\nChanges to be committed:\n  (use "git restore --staged <file>..." to unstage)\n${staged.map((c) => `\t${(c.kind + ":").padEnd(12)}${c.path}\n`).join("")}`;
    if (unstaged.length) out += `\nChanges not staged for commit:\n  (use "git add <file>..." to update what will be committed)\n  (use "git restore <file>..." to discard changes in working directory)\n${unstaged.map((c) => `\t${(c.kind + ":").padEnd(12)}${c.path}\n`).join("")}`;
    if (untracked.length) out += `\nUntracked files:\n  (use "git add <file>..." to include in what will be committed)\n${untracked.map((p) => `\t${p}\n`).join("")}`;
    if (!staged.length && !unstaged.length && !untracked.length) out += headCommit(r) ? "nothing to commit, working tree clean\n" : "\nnothing to commit (create/copy files and use \"git add\" to track)\n";
    else if (!staged.length) out += unstaged.length ? `\nno changes added to commit (use "git add" and/or "git commit -a")\n` : `\nnothing added to commit but untracked files present (use "git add" to track)\n`;
    io.out(out);
    return 0;
  }

  if (sub === "add") {
    if (!rest.length) { io.out("Nothing specified, nothing added.\nhint: Maybe you wanted to say 'git add .'?\n"); return 0; }
    const work = workTree(sys, r), allFiles = workTree(sys, r, true);
    for (const a of rest) {
      if (a === "-A" || a === "--all" || a === "." || a === "*") {
        for (const [p, c] of work) r.index.set(p, c);
        for (const p of [...r.index.keys()]) if (!work.has(p) && !allFiles.has(p)) r.index.delete(p);
        continue;
      }
      if (a.startsWith("-")) continue;
      const p = rel(sys, r, a);
      if (p === null) { io.err(`fatal: ${a}: '${a}' is outside repository at '${r.root}'\n`); return 128; }
      const matches = [...allFiles.keys()].filter((f) => f === p || f.startsWith(p + "/") || p === "");
      if (!matches.length) {
        if (r.index.has(p)) { r.index.delete(p); continue; }
        io.err(`fatal: pathspec '${a}' did not match any files\n`); return 128;
      }
      const ign = matches.filter((f) => !work.has(f));
      if (ign.length && ign.length === matches.length) { io.err(`The following paths are ignored by one of your .gitignore files:\n${ign.join("\n")}\nhint: Use -f if you really want to add them.\n`); return 1; }
      for (const f of matches) if (work.has(f)) r.index.set(f, work.get(f)!);
    }
    return 0;
  }

  if (sub === "commit") {
    const c = cfg(sys);
    const name = c.get("user.name"), email = c.get("user.email");
    if (!name || !email) { io.err(`Author identity unknown\n\n*** Please tell me who you are.\n\nRun\n\n  git config --global user.email "you@example.com"\n  git config --global user.name "Your Name"\n\nto set your account's default identity.\nfatal: unable to auto-detect email address (got '${sys.user}@${sys.hostname}.(none)')\n`); return 128; }
    // Flags may be combined: -m, -am, -qm, -qam.
    const flagArgs = rest.filter((a) => /^-[a-z]+$/.test(a));
    const letters = flagArgs.join("").replace(/-/g, "");
    const quiet = letters.includes("q");
    const mi = rest.findIndex((a) => /^-[a-z]*m$/.test(a)), am = -1;
    if (letters.includes("a")) { const work = workTree(sys, r); for (const p of [...r.index.keys()]) { if (work.has(p)) r.index.set(p, work.get(p)!); else r.index.delete(p); } }
    const msg = mi >= 0 ? rest[mi + 1] : am >= 0 ? rest[am + 1] : undefined;
    if (!msg) { io.err("error: write the message with -m \"what you changed\" (here there is no editor for git)\n"); return 1; }
    const parent = r.branches.get(r.head) ?? null;
    const ch = changes(headTree(r), r.index);
    if (!ch.length) {
      const work = workTree(sys, r);
      const pending = changes(r.index, work).length;
      io.out(`On branch ${r.head}\n${pending ? "Changes not staged for commit:\n\t(use \"git add\" first)\n\nno changes added to commit (use \"git add\" and/or \"git commit -a\")\n" : "nothing to commit, working tree clean\n"}`);
      return 1;
    }
    const tree: Tree = new Map(r.index);
    const hash = hashOf(`${parent}${msg}${++r.n}${[...tree].join()}`);
    r.commits.set(hash, { hash, parent, msg, author: name, email, date: new Date(), tree });
    r.branches.set(r.head, hash);
    let add = 0, del = 0;
    const before = parent ? r.commits.get(parent)!.tree : new Map<string, string>();
    for (const x of ch) { const d = lineDiff(before.get(x.path) ?? "", tree.get(x.path) ?? ""); add += d.add; del += d.del; }
    if (!quiet) io.out(`[${r.head}${parent ? "" : " (root-commit)"} ${short(hash)}] ${msg}\n ${ch.length} file${ch.length === 1 ? "" : "s"} changed${add ? `, ${add} insertion${add === 1 ? "" : "s"}(+)` : ""}${del ? `, ${del} deletion${del === 1 ? "" : "s"}(-)` : ""}\n${ch.filter((x) => x.kind !== "modified").map((x) => ` ${x.kind === "new file" ? "create" : "delete"} mode 100644 ${x.path}\n`).join("")}`);
    return 0;
  }

  if (sub === "log") {
    let h = r.branches.get(r.head) ?? null;
    if (!h) { io.err(`fatal: your current branch '${r.head}' does not have any commits yet\n`); return 128; }
    const one = rest.includes("--oneline");
    const nIdx = rest.findIndex((a) => /^-n$|^-\d+$/.test(a));
    let limit = nIdx >= 0 ? (rest[nIdx] === "-n" ? Number(rest[nIdx + 1]) : Number(rest[nIdx].slice(1))) : Infinity;
    const tips = new Map<string, string[]>();
    for (const [b, t] of r.branches) if (t) tips.set(t, [...(tips.get(t) ?? []), b]);
    const deco = (x: string, first: boolean) => {
      const names = (tips.get(x) ?? []).sort((a, b) => (a === r.head ? -1 : b === r.head ? 1 : a.localeCompare(b)));
      const remote = [...r.pushed].filter(([, t]) => t === x).map(([b]) => `origin/${b}`);
      if (!names.length && !remote.length) return "";
      return ` (${names.map((b) => (b === r.head && first ? `HEAD -> ${b}` : b)).concat(remote).join(", ")})`;
    };
    let first = true;
    while (h && limit-- > 0) {
      const c: Commit = r.commits.get(h)!;
      if (one) io.out(`${short(c.hash)}${deco(c.hash, first)} ${c.msg}\n`);
      else io.out(`commit ${c.hash}${deco(c.hash, first)}\n${c.parent2 ? `Merge: ${short(c.parent!)} ${short(c.parent2)}\n` : ""}Author: ${c.author} <${c.email}>\nDate:   ${c.date.toDateString()} ${c.date.toTimeString().slice(0, 8)} +0530\n\n    ${c.msg}\n\n`);
      first = false;
      h = c.parent;
    }
    return 0;
  }

  if (sub === "diff") {
    const staged = rest.includes("--staged") || rest.includes("--cached");
    const from = staged ? headTree(r) : r.index;
    const to = staged ? r.index : workTree(sys, r);
    const only = rest.filter((a) => !a.startsWith("-")).map((a) => rel(sys, r, a));
    for (const c of changes(from, to)) {
      if (!staged && c.kind === "new file") continue;
      if (only.length && !only.includes(c.path)) continue;
      showDiff(io, c.path, from.get(c.path), to.get(c.path));
    }
    return 0;
  }

  if (sub === "restore") {
    const stagedOnly = rest.includes("--staged");
    for (const a of rest.filter((x) => !x.startsWith("-"))) {
      const p = rel(sys, r, a);
      if (p === null) continue;
      if (stagedOnly) { const h = headTree(r).get(p); if (h === undefined) r.index.delete(p); else r.index.set(p, h); continue; }
      const c = r.index.get(p) ?? headTree(r).get(p);
      if (c === undefined) { io.err(`error: pathspec '${a}' did not match any file(s) known to git\n`); return 1; }
      writeTree(sys, r, new Map(), new Map([[p, c]]));
    }
    return 0;
  }

  if (sub === "branch") {
    const names = rest.filter((a) => !a.startsWith("-"));
    if (rest.includes("-d") || rest.includes("-D")) {
      const b = names[0];
      if (b === r.head) { io.err(`error: cannot delete branch '${b}' used by worktree at '${r.root}'\n`); return 1; }
      if (!r.branches.has(b)) { io.err(`error: branch '${b}' not found\n`); return 1; }
      const t = r.branches.get(b)!;
      if (!rest.includes("-D") && t && !ancestors(r, r.branches.get(r.head) ?? null).has(t)) { io.err(`error: the branch '${b}' is not fully merged.\nIf you are sure you want to delete it, run 'git branch -D ${b}'\n`); return 1; }
      r.branches.delete(b); io.out(`Deleted branch ${b} (was ${t ? short(t) : "0000000"}).\n`); return 0;
    }
    if (!names.length) { io.out([...r.branches.keys()].sort().map((b) => (b === r.head ? `* ${b}\n` : `  ${b}\n`)).join("")); return 0; }
    if (!r.branches.get(r.head)) { io.err(`fatal: not a valid object name: '${r.head}'\n(Make a first commit before creating branches.)\n`); return 128; }
    if (r.branches.has(names[0])) { io.err(`fatal: a branch named '${names[0]}' already exists\n`); return 128; }
    r.branches.set(names[0], r.branches.get(r.head)!); return 0;
  }

  if (sub === "switch" || sub === "checkout") {
    const create = rest.includes("-c") || rest.includes("-b");
    if (sub === "checkout" && rest[0] === "--") return git(["restore", ...rest.slice(1)], "", io, sh);
    const b = rest.filter((a) => !a.startsWith("-"))[0];
    if (!b) { io.err(`fatal: missing branch name\n`); return 128; }
    if (create) {
      if (r.branches.has(b)) { io.err(`fatal: a branch named '${b}' already exists\n`); return 128; }
      r.branches.set(b, r.branches.get(r.head) ?? null); r.head = b; io.err(`Switched to a new branch '${b}'\n`); return 0;
    }
    if (!r.branches.has(b)) {
      if (sub === "checkout" && sys.find(sys.resolve(b))) return git(["restore", b], "", io, sh);
      io.err(`fatal: invalid reference: ${b}\n${sub === "switch" ? `(To make a new branch: git switch -c ${b})\n` : ""}`); return 128;
    }
    if (b === r.head) { io.err(`Already on '${b}'\n`); return 0; }
    const work = workTree(sys, r);
    if (changes(r.index, work).some((c) => c.kind !== "new file") || changes(headTree(r), r.index).length) {
      io.err(`error: Your local changes to the following files would be overwritten by checkout:\n${changes(headTree(r), work).filter((c) => c.kind !== "new file").map((c) => `\t${c.path}\n`).join("")}Please commit your changes or stash them before you switch branches.\nAborting\n`); return 1;
    }
    const from = headTree(r);
    r.head = b;
    const to = headTree(r);
    writeTree(sys, r, from, to);
    r.index = new Map(to);
    io.err(`Switched to branch '${b}'\n`);
    return 0;
  }

  if (sub === "merge") {
    const b = rest[0];
    if (!b || !r.branches.has(b)) { io.err(`merge: ${b ?? ""} - not something we can merge\n`); return 1; }
    const ours = r.branches.get(r.head) ?? null, theirs = r.branches.get(b) ?? null;
    if (!theirs || ancestors(r, ours).has(theirs)) { io.out("Already up to date.\n"); return 0; }
    const from = headTree(r);
    if (!ours || ancestors(r, theirs).has(ours)) {
      const to = r.commits.get(theirs)!.tree;
      const ch = changes(from, to);
      writeTree(sys, r, from, to); r.index = new Map(to); r.branches.set(r.head, theirs);
      let add = 0, del = 0; for (const x of ch) { const d = lineDiff(from.get(x.path) ?? "", to.get(x.path) ?? ""); add += d.add; del += d.del; }
      const w = Math.max(...ch.map((x) => x.path.length));
      const stat = ch.map((x) => { const d = lineDiff(from.get(x.path) ?? "", to.get(x.path) ?? ""); return ` ${x.path.padEnd(w)} | ${d.add + d.del} ${"+".repeat(d.add)}${"-".repeat(d.del)}`; });
      io.out(`Updating ${ours ? short(ours) : "0000000"}..${short(theirs)}\nFast-forward\n${stat.join("\n")}\n ${ch.length} file${ch.length === 1 ? "" : "s"} changed${add ? `, ${add} insertions(+)` : ""}${del ? `, ${del} deletions(-)` : ""}\n`);
      return 0;
    }
    // A three-way merge where each file changed on only one side.
    const base = (() => { const a = ancestors(r, ours); let h: string | null = theirs; while (h && !a.has(h)) h = r.commits.get(h)!.parent; return h ? r.commits.get(h)!.tree : new Map<string, string>(); })();
    const mine = r.commits.get(ours)!.tree, other = r.commits.get(theirs)!.tree;
    const merged: Tree = new Map(mine);
    const conflicts: string[] = [];
    for (const p of new Set([...mine.keys(), ...other.keys(), ...base.keys()])) {
      const bv = base.get(p), mv = mine.get(p), ov = other.get(p);
      if (ov === bv || ov === mv) continue;
      if (mv === bv) { if (ov === undefined) merged.delete(p); else merged.set(p, ov); continue; }
      conflicts.push(p);
    }
    if (conflicts.length) {
      for (const p of conflicts) merged.set(p, `<<<<<<< HEAD\n${mine.get(p) ?? ""}=======\n${other.get(p) ?? ""}>>>>>>> ${b}\n`);
      writeTree(sys, r, from, merged);
      io.out(`${conflicts.map((p) => `Auto-merging ${p}\nCONFLICT (content): Merge conflict in ${p}\n`).join("")}Automatic merge failed; fix conflicts and then commit the result.\n`);
      return 1;
    }
    const c = cfg(sys);
    const hash = hashOf(`merge${ours}${theirs}${++r.n}`);
    r.commits.set(hash, { hash, parent: ours, parent2: theirs, msg: `Merge branch '${b}'`, author: c.get("user.name") ?? sys.user, email: c.get("user.email") ?? "", date: new Date(), tree: merged });
    r.branches.set(r.head, hash);
    writeTree(sys, r, from, merged); r.index = new Map(merged);
    io.out(`Merge made by the 'ort' strategy.\n${changes(from, merged).map((x) => ` ${x.path}`).join("\n")}\n`);
    return 0;
  }

  if (sub === "remote") {
    if (rest[0] === "add" && rest[1] && rest[2]) { if (r.remotes.has(rest[1])) { io.err(`error: remote ${rest[1]} already exists.\n`); return 3; } r.remotes.set(rest[1], rest[2]); return 0; }
    if (rest[0] === "-v") { io.out([...r.remotes].map(([n, u]) => `${n}\t${u} (fetch)\n${n}\t${u} (push)\n`).join("")); return 0; }
    io.out([...r.remotes.keys()].map((n) => n + "\n").join("")); return 0;
  }

  if (sub === "push") {
    const names = rest.filter((a) => !a.startsWith("-"));
    const remote = names[0] ?? "origin";
    const branch = names[1] ?? r.head;
    if (!r.remotes.size) { io.err("fatal: No configured push destination.\nEither specify the URL from the command-line or configure a remote repository using\n\n    git remote add <name> <url>\n\nand then push using the remote name\n\n    git push <name>\n"); return 128; }
    if (!r.remotes.has(remote)) { io.err(`fatal: '${remote}' does not appear to be a git repository\nfatal: Could not read from remote repository.\n`); return 128; }
    if (!names[1] && !rest.includes("-u") && !r.pushed.has(r.head)) { io.err(`fatal: The current branch ${r.head} has no upstream branch.\nTo push the current branch and set the remote as upstream, use\n\n    git push --set-upstream ${remote} ${r.head}\n\n`); return 128; }
    const tip = r.branches.get(branch);
    if (!tip) { io.err(`error: src refspec ${branch} does not match any\nerror: failed to push some refs to '${r.remotes.get(remote)}'\n`); return 1; }
    const was = r.pushed.get(branch);
    if (was === tip) { io.err("Everything up-to-date\n"); return 0; }
    const url = r.remotes.get(remote)!;
    const n = ancestors(r, tip).size - (was ? ancestors(r, was).size : 0);
    io.err(`Enumerating objects: ${n * 3}, done.\nCounting objects: 100% (${n * 3}/${n * 3}), done.\nWriting objects: 100% (${n * 3}/${n * 3}), 1.2 KiB | 1.2 MiB/s, done.\nTotal ${n * 3} (delta 0), reused 0 (delta 0)\nTo ${url.replace(/^git@([^:]+):/, "$1:")}\n ${was ? `${short(was)}..${short(tip)}  ${branch} -> ${branch}` : `* [new branch]      ${branch} -> ${branch}`}\n${!was ? `branch '${branch}' set up to track '${remote}/${branch}'.\n` : ""}`);
    r.pushed.set(branch, tip);
    // GitHub Actions: every workflow that runs on push starts a run for this commit.
    const tree = r.commits.get(tip)!.tree;
    for (const [p, text] of tree) {
      if (!/^\.github\/workflows\/[^/]+\.ya?ml$/.test(p)) continue;
      const wf = parseWorkflow(text);
      const run: CiRun = { id: 7000000 + r.runs.length * 13 + 1, commit: short(tip), msg: r.commits.get(tip)!.msg, branch, workflow: typeof wf === "string" ? p : wf.name, steps: [], status: "queued", done: false };
      if (typeof wf === "string") { run.steps.push({ name: "Read the workflow", ok: false, log: `Invalid workflow file: ${p}\n${wf}\n` }); run.status = "failure"; run.done = true; r.runs.push(run); continue; }
      if (wf.on.length && !wf.on.includes("push")) continue;
      r.runs.push(run);
      void runCi(run, wf, tree, () => sh.newRunner());
    }
    return 0;
  }

  io.err(`git: '${sub}' is not a git command. See 'git --help'.\n`);
  return 1;
};

// ---------------------------------------------------------------- gh: watch the CI runs

const gh: Cmd = async (args, _i, io, sh) => {
  const r = findRepo(sh.sys);
  if (args[0] !== "run") { io.err("(This simulator's gh only knows: gh run list, gh run watch, gh run view --log)\n"); return 1; }
  if (!r) { io.err("failed to determine base repo: not a git repository\n"); return 1; }
  const runs = r.runs;
  if (args[1] === "list") {
    if (!runs.length) { io.out("no runs found\n"); return 0; }
    const rows = [...runs].reverse().map((x) => `${x.done ? "completed" : "in_progress"}\t${x.done ? x.status : ""}\t${x.msg}\t${x.workflow}\t${x.branch}\tpush\t${x.id}`);
    io.out("STATUS\tCONCLUSION\tTITLE\tWORKFLOW\tBRANCH\tEVENT\tID\n" + rows.join("\n") + "\n");
    return 0;
  }
  const run = runs[runs.length - 1];
  if (!run) { io.err("no runs found (push a commit that contains .github/workflows/ci.yml)\n"); return 1; }
  if (args[1] === "watch" || args[1] === "view") {
    const wait = Date.now() + 15000;
    while (!run.done && Date.now() < wait) await new Promise((res) => setTimeout(res, 50));
    io.out(`✓ ${run.branch} ${run.workflow} · ${run.id}\nTriggered via push · commit ${run.commit} "${run.msg}"\n\n`);
    for (const s of run.steps) io.out(`${s.ok === null ? "-" : s.ok ? "✓" : "X"} ${s.name}\n`);
    const showLog = args.includes("--log") || args.includes("--log-failed");
    if (showLog || run.status === "failure") {
      for (const s of run.steps) if (showLog ? s.log : s.ok === false) io.out(`\n${s.name}\n${s.log.split("\n").filter(Boolean).map((l) => "  " + l).join("\n")}\n`);
    }
    io.out(`\n${run.status === "success" ? "✓ Run completed successfully" : "X Run failed"}\n`);
    return run.status === "success" ? 0 : 1;
  }
  io.err("usage: gh run list | gh run watch | gh run view --log\n");
  return 1;
};

/** apt: installing packages (the runner and the PC already have what the lessons need). */
const apt: Cmd = (args, _i, io, sh) => {
  const pk = args.filter((a) => !a.startsWith("-") && a !== "install" && a !== "update");
  if (args.includes("update")) { if (!sh.sys.isRoot()) { io.err("E: Could not open lock file /var/lib/apt/lists/lock - open (13: Permission denied)\n(Installing needs root: put sudo in front.)\n"); return 100; } io.out("Hit:1 http://archive.ubuntu.com/ubuntu noble InRelease\nReading package lists... Done\n"); return 0; }
  if (args.includes("install")) {
    if (!sh.sys.isRoot()) { io.err("E: Could not open lock file /var/lib/dpkg/lock-frontend - open (13: Permission denied)\nE: Unable to acquire the dpkg frontend lock, are you root?\n(Installing needs root: put sudo in front.)\n"); return 100; }
    io.out(`Reading package lists... Done\nBuilding dependency tree... Done\n${pk.map((p) => `${p} is already the newest version.\n`).join("")}0 upgraded, 0 newly installed, 0 to remove and 0 not upgraded.\n`);
    return 0;
  }
  io.err("usage: sudo apt-get install PACKAGE\n"); return 1;
};

export const GIT_COMMANDS: Record<string, Cmd> = { git, gh, apt, "apt-get": apt };

/** For lesson checks. */
export function repoAt(sys: LinuxSystem, path: string) { return repos.get(sys)?.get(path) ?? null; }
/** The file as committed on a branch (for lesson checks). */
export function committed(sys: LinuxSystem, path: string, branch: string, file: string) {
  const r = repoAt(sys, path); const h = r?.branches.get(branch);
  return h ? r!.commits.get(h)!.tree.get(file) ?? null : null;
}
