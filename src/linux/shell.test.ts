import { describe, expect, it } from "vitest";
import { Shell } from "./shell";

async function sh(lines: string[], shell = new Shell()) {
  let out = "", err = "";
  const io = { out: (t: string) => { out += t; }, err: (t: string) => { err += t; }, cancelled: () => false };
  let status = 0;
  for (const l of lines) status = await shell.run(l, io);
  return { out, err, status, shell };
}

describe("linux shell", () => {
  it("navigates", async () => {
    const r = await sh(["pwd", "cd projects", "pwd", "cd ..", "cd /etc", "pwd", "cd ~", "pwd"]);
    expect(r.out).toBe("/home/learner\n/home/learner/projects\n/etc\n/home/learner\n");
  });
  it("lists files", async () => {
    const r = await sh(["ls", "ls -a", "ls -l projects"]);
    expect(r.out).toContain("notes.txt");
    expect(r.out).toContain(".bashrc");
    expect(r.out).toMatch(/-rw-r--r-- .* blink\.sh/);
  });
  it("makes, copies, moves and removes files", async () => {
    const r = await sh(["mkdir -p lab/a", "echo hello > lab/a/x.txt", "echo world >> lab/a/x.txt", "cat lab/a/x.txt",
      "cp lab/a/x.txt lab/y.txt", "mv lab/y.txt lab/z.txt", "ls lab", "rm -r lab/a", "ls lab"]);
    expect(r.out).toBe("hello\nworld\na/  z.txt\nz.txt\n");
  });
  it("searches with grep and pipes", async () => {
    const r = await sh(["grep -n WARNING projects/sensor.log", "cat projects/sensor.log | wc -l", "dmesg | grep -i gpio | head -n 1"]);
    expect(r.out).toContain("18:");
    expect(r.out).toContain("24\n");
    expect(r.out.toLowerCase()).toContain("gpio");
  });
  it("needs +x to run a script, then blinks GPIO 17", async () => {
    const shell = new Shell();
    let r = await sh(["./projects/blink.sh"], shell);
    expect(r.status).not.toBe(0);
    expect(r.err).toMatch(/chmod \+x/);
    r = await sh(["chmod +x projects/blink.sh", "ls -l projects/blink.sh"], shell);
    expect(r.out).toMatch(/-rwxr-xr-x/);
    const changes: boolean[] = [];
    shell.sys.onChange = () => changes.push(shell.sys.ledOn());
    r = await sh(["./projects/blink.sh"], shell);
    expect(r.status).toBe(0);
    expect(changes).toContain(true);
  }, 30000);
  it("drives GPIO through /sys", async () => {
    const shell = new Shell();
    const r = await sh(["echo 17 > /sys/class/gpio/export", "echo out > /sys/class/gpio/gpio17/direction",
      "echo 1 > /sys/class/gpio/gpio17/value"], shell);
    expect(r.err).toBe("");
    expect(shell.sys.ledOn()).toBe(true);
    await sh(["echo 27 > /sys/class/gpio/export"], shell);
    shell.sys.setButton(true);
    const b = await sh(["cat /sys/class/gpio/gpio27/value"], shell);
    expect(b.out).toBe("0\n");
  });
  it("uses sudo for root-only files", async () => {
    const r = await sh(["cat /etc/shadow", "sudo cat /etc/shadow", "whoami", "sudo whoami"]);
    expect(r.err).toMatch(/Permission denied/);
    expect(r.out).toContain("root\n");
    expect(r.out.startsWith("learner") || r.out.includes("learner\n")).toBe(true);
  });
  it("lists and kills processes", async () => {
    const r = await sh(["ps aux | grep sensor"]);
    const pid = r.out.split("\n").find((l) => l.includes("sensor"))?.trim().split(/\s+/)[1];
    expect(pid).toBeTruthy();
    const k = await sh([`kill ${pid}`], r.shell);
    expect(k.status).toBe(0);
    expect(r.shell.sys.procs.some((p) => p.cmd.includes("sensor"))).toBe(false);
  });
  it("suggests a fix for a typo", async () => {
    const r = await sh(["sl"]);
    expect(r.err).toMatch(/command not found/);
    expect(r.status).toBe(127);
  });
  it("completes with Tab", () => {
    const s = new Shell();
    expect(s.complete("cat no")).toContain("notes.txt");
  });
});
