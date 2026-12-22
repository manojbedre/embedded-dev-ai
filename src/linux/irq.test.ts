import { describe, expect, it } from "vitest";
import { Shell } from "./shell";

function term() {
  let out = "", stop = false;
  return {
    io: { out: (t: string) => { out += t; }, err: (t: string) => { out += t; }, cancelled: () => stop },
    get out() { return out; }, stop() { stop = true; }, clear() { out = ""; },
  };
}
const tick = (ms = 120) => new Promise((r) => setTimeout(r, ms));
const SETUP = "cd drivers/eda_button && make >/dev/null && sudo insmod eda_button.ko && dtc -@ -I dts -O dtb -o eda-button.dtbo eda-button-overlay.dts && sudo dtoverlay eda-button.dtbo";

describe("interrupt-driven button driver", () => {
  it("probes, blocks in read, and reports presses (with bounce)", async () => {
    const sh = new Shell();
    const t = term();
    await sh.run(SETUP, t.io);
    await sh.run("dmesg -t | tail -1; grep eda_button /proc/interrupts", t.io);
    expect(t.out).toContain("eda_button eda-button: ready on IRQ 45: cat /dev/eda_button");
    expect(t.out).toMatch(/45:\s+3\s+0\s+pinctrl\s+27 Edge\s+eda_button/);
    const c = term();
    const done = sh.run("cat /dev/eda_button", c.io);
    await tick();
    expect(c.out).toBe("");
    sh.sys.setButton(true); await tick(); sh.sys.setButton(false); await tick();
    expect(c.out).toBe("pressed 2\n");             // the contact bounced: two falling edges
    c.stop();
    expect(await done).toBe(130);
    const g = term();
    await sh.run("grep eda_button /proc/interrupts", g.io);
    expect(g.out).toMatch(/45:\s+5\s/);
  });

  it("hardware debounce gives one interrupt per press", async () => {
    const sh = new Shell();
    const t = term();
    await sh.run("cd drivers/eda_button && sed -i 's/    irq = gpiod_to_irq(btn);/    gpiod_set_debounce(btn, 20000);\\n    irq = gpiod_to_irq(btn);/' eda_button.c && cd ~ && " + SETUP, t.io);
    const c = term();
    const done = sh.run("cat /dev/eda_button", c.io);
    for (let i = 0; i < 3; i++) { sh.sys.setButton(true); await tick(60); sh.sys.setButton(false); await tick(60); }
    expect(c.out).toBe("pressed 1\npressed 2\npressed 3\n");
    c.stop(); await done;
  });

  it("sleeping in the handler is a BUG, and unloading without free_irq warns", async () => {
    const sh = new Shell();
    const t = term();
    await sh.run("cd drivers/eda_button && sed -i 's/    presses[+][+];/    msleep(10);\\n    presses++;/; s/devm_request_irq(&pdev->dev, irq,/request_irq(irq,/' eda_button.c && cd ~ && " + SETUP, t.io);
    sh.sys.setButton(true); sh.sys.setButton(false);
    await sh.run("dmesg -t | grep BUG | head -1; sudo rmmod eda_button; dmesg -t | grep 'still requested'", t.io);
    expect(t.out).toContain("BUG: sleeping function called from invalid context");
    expect(t.out).toContain("was unloaded with IRQ 45 still requested");
  });

  it("a threaded handler without ONESHOT is refused", async () => {
    const sh = new Shell();
    const t = term();
    await sh.run("cd drivers/eda_button && sed -i 's/devm_request_irq(&pdev->dev, irq, eda_button_irq,/devm_request_threaded_irq(\\&pdev->dev, irq, NULL, eda_button_irq,/' eda_button.c && cd ~ && " + SETUP + "; dmesg -t | tail -3", t.io);
    expect(t.out).toContain("genirq: Threaded irq requested with handler=NULL and !ONESHOT for eda_button (irq 45)");
    expect(t.out).toContain("probe with driver eda_button failed with error -22");
  });
});
