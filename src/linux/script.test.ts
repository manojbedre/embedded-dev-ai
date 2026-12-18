import { describe, expect, it } from "vitest";
import { Shell } from "./shell";

async function run(lines: string[], shell = new Shell()) {
  let out = "", err = "";
  const io = { out: (t: string) => { out += t; }, err: (t: string) => { err += t; }, cancelled: () => false };
  let status = 0;
  for (const l of lines) status = await shell.run(l, io);
  return { out, err, status, shell };
}
const write = (sh: Shell, path: string, text: string, mode = 0o755) => { sh.writeFile(path, text, false); sh.sys.find(sh.sys.resolve(path))!.mode = mode; };

describe("shell scripting", () => {
  it("variables, arithmetic and command substitution", async () => {
    const r = await run(['name="Manoj"', 'echo "Hello $name"', "x=4", "y=$((x * 3 + 1))", "echo $y", 'n=$(grep -c temp projects/sensor.log)', 'echo "lines: $n"', "echo $(( (7 + 3) / 4 )) $((10 % 4)) $((2 ** 5))"]);
    expect(r.out).toBe("Hello Manoj\n13\nlines: 24\n2 2 32\n");
  });
  it("if / elif / else with test and [ ]", async () => {
    const r = await run([
      "t=75; if [ $t -gt 70 ]; then echo hot; elif [ $t -gt 40 ]; then echo warm; else echo cold; fi",
      "t=50; if [ $t -gt 70 ]; then echo hot; elif [ $t -gt 40 ]; then echo warm; else echo cold; fi",
      "if [ -f notes.txt ]; then echo file; fi",
      "if [ -d projects ] && [ ! -e nope ]; then echo dir; fi",
      'if [ "$x" = "" ]; then echo empty; fi',
      "if grep -q WARNING projects/sensor.log; then echo found; fi",
    ]);
    expect(r.out).toBe("hot\nwarm\nfile\ndir\nempty\nfound\n");
  });
  it("while, until, for, break and continue", async () => {
    const r = await run([
      "i=1; while [ $i -le 3 ]; do echo $i; i=$((i+1)); done",
      "i=3; until [ $i -eq 0 ]; do echo -n $i; i=$((i-1)); done; echo",
      "for f in $(seq 1 6); do if [ $f -eq 2 ]; then continue; fi; if [ $f -eq 5 ]; then break; fi; echo n$f; done",
      "for f in *.txt; do echo $f; done",
    ]);
    expect(r.out).toBe("1\n2\n3\n321\nn1\nn3\nn4\nnotes.txt\n");
  });
  it("multi-line scripts with arguments and functions", async () => {
    const sh = new Shell();
    write(sh, "check.sh", `#!/bin/bash
# say if a temperature is too high
limit=\${2:-70}
show() {
  echo "[$1] $2"
}
if [ $# -lt 1 ]; then
  echo "usage: $0 TEMP"
  exit 1
fi
if [ $1 -gt 70 ]
then
  show ALERT "$1 is too hot"
else
  show OK "$1 is fine"
fi
echo "never" > /dev/null
`);
    let r = await run(["./check.sh 80", "./check.sh 20", "./check.sh", "echo status $?"], sh);
    expect(r.out).toBe("[ALERT] 80 is too hot\n[OK] 20 is fine\nusage: ./check.sh TEMP\nstatus 1\n");
  });
  it("a button script polls GPIO 27 and lights the LED", async () => {
    const sh = new Shell();
    write(sh, "button.sh", `#!/bin/sh
echo 17 > /sys/class/gpio/export
echo 27 > /sys/class/gpio/export
echo out > /sys/class/gpio/gpio17/direction
count=0
while [ $count -lt 3 ]; do
  v=$(cat /sys/class/gpio/gpio27/value)
  if [ "$v" = "0" ]; then
    echo 1 > /sys/class/gpio/gpio17/value
    count=$((count + 1))
  else
    echo 0 > /sys/class/gpio/gpio17/value
  fi
  sleep 0.1
done
echo "pressed $count times"
`);
    let reads = 0;
    sh.sys.onChange = () => {};
    const orig = sh.sys.gpioValue.bind(sh.sys);
    sh.sys.gpioValue = (n) => { if (n === 27) { reads++; sh.sys.buttonPressed = reads % 2 === 0; } return orig(n); };
    const r = await run(["./button.sh"], sh);
    expect(r.err).toBe("");
    expect(r.out).toBe("pressed 3 times\n");
  }, 20000);
  it("reports unfinished blocks and asks for more at the prompt", async () => {
    const sh = new Shell();
    expect(sh.needsMore("if [ 1 -eq 1 ]; then")).toBe(true);
    expect(sh.needsMore("if [ 1 -eq 1 ]; then\necho yes\nfi")).toBe(false);
    const r = await run(["if [ 1 -eq 1 ]; then\necho yes\nfi", "fi"], sh);
    expect(r.out).toBe("yes\n");
    expect(r.err).toMatch(/unexpected token `fi'/);
  });
  it("stops runaway loops and gives friendly test errors", async () => {
    const r = await run(["while true; do :; done", "[ 5 -gt ]", "[ abc -gt 3 ]", "[ 1 -eq 1"]);
    expect(r.err).toMatch(/20000 times/);
    expect(r.err).toMatch(/missing `]'/);
    expect(r.err).toMatch(/integer expression expected/);
  });
  it("nano uses the page editor when there is one", async () => {
    const sh = new Shell();
    sh.editor = async (_p, text) => text + "echo from-editor\n";
    await run(["nano hi.sh", "chmod +x hi.sh"], sh);
    const r = await run(["./hi.sh"], sh);
    expect(r.out).toBe("from-editor\n");
  });
});
