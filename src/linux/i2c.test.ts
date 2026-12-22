import { describe, expect, it } from "vitest";
import { Shell } from "./shell";

const run = async (sh: Shell, cmds: string) => {
  let out = "";
  const io = { out: (t: string) => { out += t; }, err: (t: string) => { out += t; }, cancelled: () => false };
  for (const c of cmds.split("\n")) await sh.run(c, io);
  return out;
};
const SETUP = "cd drivers/eda_tmp102\nmake >/dev/null\nsudo insmod eda_tmp102.ko\ndtc -@ -I dts -O dtb -o eda-tmp102.dtbo eda-tmp102-overlay.dts\nsudo dtoverlay eda-tmp102.dtbo";

describe("I2C sensor driver", () => {
  it("i2c-tools see the chip", async () => {
    const sh = new Shell();
    const out = await run(sh, "i2cdetect -y 1\ni2cget -y 1 0x48 0x00 w\ni2cget -y 1 0x48 0x00\ni2cget -y 1 0x49 0x00");
    process.stderr.write(out + "\n====\n");
    expect(out).toContain("40: -- -- -- -- -- -- -- -- 48 --");
    expect(out).toContain("0x8018\n0x18\nError: Read failed");
  });
  it("driver binds and reads temperature", async () => {
    const sh = new Shell();
    let out = await run(sh, SETUP + "\ndmesg -t | tail -1\ncat /sys/bus/i2c/devices/1-0048/temp\ncat /sys/bus/i2c/devices/1-0048/config\ni2cdetect -y 1 | grep 40:\ni2cget -y 1 0x48 0x00 w");
    process.stderr.write(out + "\n====\n");
    expect(out).toContain("eda_tmp102 1-0048: TMP102 at 0x48, config 0x60a0");
    expect(out).toContain("24500\n0x60a0\n40: -- -- -- -- -- -- -- -- UU");
    expect(out).toContain("Device or resource busy");
    sh.sys.tempC = -10;
    out = await run(sh, "cat /sys/bus/i2c/devices/1-0048/temp");
    expect(out.trim()).toBe("-10000");
  });
  it("wrong address fails probe", async () => {
    const sh = new Shell();
    const out = await run(sh, "cd drivers/eda_tmp102\nsed -i 's/0x48/0x49/; s/@48/@49/' eda-tmp102-overlay.dts\ncd ~\n" + SETUP + "\ndmesg -t | tail -2\nls /sys/bus/i2c/devices");
    process.stderr.write(out + "\n====\n");
    expect(out).toContain("probe with driver eda_tmp102 failed with error -6");
  });
});
