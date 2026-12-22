import { describe, expect, it } from "vitest";
import { Shell } from "./shell";

const run = async (sh: Shell, cmds: string) => {
  let out = "";
  const io = { out: (t: string) => { out += t; }, err: (t: string) => { out += t; }, cancelled: () => false };
  for (const c of cmds.split("\n")) await sh.run(c, io);
  return out;
};
const SETUP = "cd drivers/eda_blink\nmake >/dev/null\nsudo insmod eda_blink.ko\ndtc -@ -I dts -O dtb -o eda-blink.dtbo eda-blink-overlay.dts\nsudo dtoverlay eda-blink.dtbo";

describe("blink driver: sysfs, ioctl, timers", () => {
  it("probes, blinks, and has sysfs files", async () => {
    const sh = new Shell();
    const out = await run(sh, SETUP + "\ndmesg -t | tail -1\nls /sys/bus/platform/devices/eda-blink\ncat /sys/bus/platform/devices/eda-blink/blink_ms");
    expect(out).toContain("eda_blink eda-blink: blinking every 500 ms");
    expect(out).toContain("blink_ms");
    expect(out).toContain("enabled");
    expect(out.trimEnd().endsWith("500")).toBe(true);
    const before = sh.sys.gpio.get(17)?.value ?? 0;
    await new Promise((r) => setTimeout(r, 560));
    expect(sh.sys.gpio.get(17)?.value).not.toBe(before);
  });
  it("store checks its input, needs root", async () => {
    const sh = new Shell();
    const out = await run(sh, SETUP + "\necho 100 > /sys/bus/platform/devices/eda-blink/blink_ms\necho 100 | sudo tee /sys/bus/platform/devices/eda-blink/blink_ms\necho abc | sudo tee /sys/bus/platform/devices/eda-blink/blink_ms\necho 5 | sudo tee /sys/bus/platform/devices/eda-blink/blink_ms\ncat /sys/bus/platform/devices/eda-blink/blink_ms\necho 0 | sudo tee /sys/bus/platform/devices/eda-blink/enabled\ncat /sys/bus/platform/devices/eda-blink/enabled");
    process.stderr.write(out + "\n=====\n");
    expect(out).toContain("Permission denied");
    expect(out).toContain(": Invalid argument");
    expect(out.trimEnd().endsWith("0")).toBe(true);
  });
  it("ioctl from a C program", async () => {
    const sh = new Shell();
    const out = await run(sh, SETUP + "\ngcc -o blinkctl blinkctl.c\n./blinkctl\n./blinkctl 150\ncat /sys/bus/platform/devices/eda-blink/blink_ms\n./blinkctl 3\nsudo rmmod eda_blink\n./blinkctl");
    process.stderr.write(out + "\n=====\n");
    expect(out).toContain("blink period: 500 ms\nblink period: 150 ms\n150");
    expect(out).toContain("EDA_BLINK_SET_PERIOD: Invalid argument");
    expect(out).toContain("open /dev/eda_blink: No such file or directory");
  });
  it("warns about a pending timer on rmmod", async () => {
    const sh = new Shell();
    const out = await run(sh, "cd drivers/eda_blink\nsed -i 's/    blink_stop();                   \\/\\* the timer/    \\/\\* the timer/' eda_blink.c\ncd ~\n" + SETUP + "\nsudo rmmod eda_blink\ndmesg -t | tail -1");
    expect(out).toContain("still pending");
  });
});
