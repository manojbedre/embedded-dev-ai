// Linux track, "Kernel and drivers": the device tree, kernel modules, and a real GPIO driver.

import type { LinuxLesson } from "./lessons";
import type { Shell } from "./shell";
import { BLINKCTL_C, EDA_BLINK_IOCTL_H, EDA_BUTTON_C, EDA_LED_C, kernelState } from "./kmod";

const ran = (sh: Shell, re: RegExp, any = false) => sh.log.some((e) => re.test(e.line.trim()) && (any || e.status === 0));
const did = (sh: Shell, ev: string) => sh.events.has(ev);
const exists = (sh: Shell, path: string) => !!sh.sys.find(path);

const TOGGLE_WRITE = `static ssize_t eda_led_write(struct file *file, const char __user *buf,
                             size_t count, loff_t *ppos)
{
    char c;

    if (copy_from_user(&c, buf, 1))
        return -EFAULT;

    if (c == 't')
        led_state = !led_state;          /* echo t: toggle */
    else if (c == '0' || c == '1')
        led_state = c - '0';
    else
        return -EINVAL;

    gpiod_set_value(led, led_state);
    pr_info("LED %s\\n", led_state ? "on" : "off");
    return count;
}`;

/** The whole driver with the toggle feature, for the task's Copy button. */
const TOGGLE_DRIVER = (() => {
  const a = EDA_LED_C.indexOf("static ssize_t eda_led_write");
  const b = EDA_LED_C.indexOf("/* cat /dev/eda_led");
  return EDA_LED_C.slice(0, a) + TOGGLE_WRITE + "\n\n" + EDA_LED_C.slice(b);
})();

export const DRIVER_LESSONS: LinuxLesson[] = [
  // ------------------------------------------------------------------ 24
  {
    slug: "device-tree",
    track: "Kernel and drivers",
    title: "24. The device tree: how Linux learns about the hardware",
    goal: "Read the board's device tree from /proc/device-tree, understand nodes, properties and compatible strings, and change the hardware description at run time with an overlay.",
    why: "On ARM boards the kernel can't discover most hardware by itself. The device tree is the file that tells it what is there, at which address, and which driver to use. Every embedded Linux job touches it: adding a sensor, enabling a UART, porting to a new board. Interviewers ask about it almost every time.",
    terms: [
      { term: "Device tree (DT)", meaning: "A description of the board's hardware for the kernel: which chips are on it, at which addresses, on which pins." },
      { term: ".dts / .dtsi", meaning: "Device tree source, a text file you edit. .dtsi files are shared parts (for one SoC) that board .dts files include." },
      { term: ".dtb / .dtbo", meaning: "The compiled binary (device tree blob) the bootloader hands to the kernel. A .dtbo is a compiled overlay." },
      { term: "dtc", meaning: "The device tree compiler: turns .dts into .dtb, and back." },
      { term: "Node", meaning: "One piece of hardware, written name@address { ... };  For example serial@fe201000 is the UART at address 0xfe201000." },
      { term: "Property", meaning: "A setting inside a node: name = value;  Values are strings (\"okay\"), numbers in <angle brackets>, or nothing (a true/false flag)." },
      { term: "compatible", meaning: "The property that says what the hardware is, like \"arm,pl011\". The kernel uses it to pick the driver." },
      { term: "reg", meaning: "Where the device's registers are: <address size>." },
      { term: "status", meaning: "\"okay\" means use this device; \"disabled\" means the kernel ignores it." },
      { term: "Label and phandle", meaning: "A label (gpio:) names a node so others can point to it with &gpio. In the compiled tree that pointer becomes a number, the phandle." },
      { term: "Overlay", meaning: "A small .dtbo that changes the tree: adds a node, or switches one on or off, without rebuilding the whole board file." },
      { term: "Platform device", meaning: "A device the kernel created from a device tree node. It waits for a driver with a matching compatible." },
    ],
    concepts: [
      {
        title: "Why ARM boards need a device tree",
        layer: "boot",
        body: [
          "A PC can ask its hardware what's there: PCI and USB devices announce themselves, and the BIOS/UEFI hands over tables (ACPI) describing the rest. A system-on-chip can't. The UART, I2C and GPIO controllers sit at fixed addresses inside the chip, and nothing on the bus says \"I'm a UART at 0xfe201000\". Someone has to write it down.",
          "Before 2011, that was C code in the kernel: one \"board file\" per board, so every new board meant a new kernel. Now the description lives in a separate device tree. One kernel image runs on many boards, and each board ships its own .dtb.",
          "At boot, the bootloader (U-Boot here) loads the kernel (Image) and the board's board.dtb into RAM and passes the tree's address to the kernel. The kernel reads it, creates a device for each node, and loads the drivers whose compatible strings match. You can read the tree the kernel got in /proc/device-tree: one folder per node, one file per property.",
        ],
        examples: [
          { title: "What board is this?", cmd: "cat /proc/device-tree/model; echo", out: "Embedded Lab board (simulated)", note: "The model property of the root node. (The ; echo just adds the newline the file doesn't end with.)" },
          { title: "One folder per node", cmd: "ls /proc/device-tree\nls /proc/device-tree/soc", out: "__symbols__/  #address-cells  #size-cells  chosen/  compatible  cpus/  memory@0/  model  name  soc/\n#address-cells  #size-cells  compatible  gpio@fe200000/  i2c@fe804000/  name  ranges  serial@fe201000/  serial@fe215040/  spi@fe204000/", note: "soc is the chip's internal bus. Its children are the controllers inside the SoC, named by their register address. __symbols__ lists the labels, so overlays can find nodes by name." },
          { title: "It is on the boot partition", cmd: "ls /boot", out: "board.dtb  config.txt  Image  overlays/  u-boot.bin", note: "board.dtb is the compiled tree the bootloader loads with the kernel (Image). overlays/ holds small changes to it." },
        ],
      },
      {
        title: "Reading device tree source",
        body: [
          "dtc can print the live tree as source. Read it top-down: / is the root. Each name { ... }; is a node; each name = value; inside is a property.",
          "Values come in three kinds: strings in quotes, 32-bit numbers in <angle brackets> (dtc prints them in hex, 0x01), and properties with no value at all, which are flags that are simply present (gpio-controller;). reg = <0xfe200000 0xb4> means: registers start at 0xfe200000 and are 0xb4 bytes long. #address-cells and #size-cells on the parent say how many numbers each of those takes.",
          "In the source file, the GPIO controller has a label: gpio: gpio@fe200000. Other nodes point to it with &gpio. When compiled, the label becomes a number, the phandle (phandle = <0x01>), and every &gpio becomes that number.",
        ],
        table: [
          ["You write", "Means"],
          ["node@addr { ... };", "a device whose registers start at addr"],
          ["compatible = \"vendor,device\";", "what it is; picks the driver"],
          ["reg = <addr size>;", "its register window"],
          ["status = \"okay\";", "use it (\"disabled\": ignore it)"],
          ["gpio-controller;", "a flag: present means true"],
          ["label: node { };", "a name others can point to with &label"],
          ["led-gpios = <&gpio 17 0>;", "\"pin 17 of the gpio controller, active high\""],
        ],
        examples: [
          { title: "The live tree as source", cmd: "dtc -I fs -O dts /proc/device-tree | head -28", out: "/dts-v1/;\n\n/ {\n\tmodel = \"Embedded Lab board (simulated)\";\n\tcompatible = \"embedded-lab,board\";\n\t#address-cells = <0x01>;\n\t#size-cells = <0x01>;\n\n\tchosen {\n\t\tbootargs = \"console=ttyS0,115200 root=/dev/mmcblk0p2 rootwait\";\n\t};\n\n\tmemory@0 {\n\t\tdevice_type = \"memory\";\n\t\treg = <0x00 0x3b400000>;\n\t};\n\n\tcpus {\n\t\t#address-cells = <0x01>;\n\t\t#size-cells = <0x00>;\n\n\t\tcpu@0 {\n\t\t\tdevice_type = \"cpu\";\n\t\t\tcompatible = \"arm,cortex-a72\";\n\t\t\treg = <0x00>;\n\t\t};\n\n\t\tcpu@1 {", note: "-I fs reads the folder tree in /proc; -O dts prints source. cpus and memory describe the CPU cores and the RAM (0x3b400000 bytes, about 948 MB)." },
          { title: "The GPIO controller node", cmd: "ls /proc/device-tree/soc/gpio@fe200000", out: "#gpio-cells  #interrupt-cells  compatible  gpio-controller  interrupt-controller  name  phandle  reg", note: "gpio-controller and #gpio-cells say other nodes can use its pins, giving two numbers each: the pin, then flags." },
          { title: "A string property and a status", cmd: "cat /proc/device-tree/soc/serial@fe201000/compatible; echo\ncat /proc/device-tree/soc/serial@fe201000/status; echo", out: "arm,pl011\nokay", note: "The first UART is an ARM PL011, and it's switched on." },
        ],
      },
      {
        title: "compatible: how the kernel picks a driver",
        body: [
          "Every driver carries a list of compatible strings it can handle. When the kernel finds a node whose compatible matches one of them, it creates a platform device and calls the driver's probe() function. That is the whole matching rule: a string comparison. One typo, and nothing happens, with no error.",
          "The string is \"vendor,device\". A node can list several, most specific first, so a newer chip can say it also works like an older one: compatible = \"vendor,uart-v2\", \"vendor,uart\";",
          "Disabled nodes are skipped entirely. That's how one SoC .dtsi describes every controller on the chip, and each board's .dts switches on only the ones it wires out.",
        ],
        examples: [
          { title: "Devices the kernel made from the tree", cmd: "ls /sys/bus/platform/devices", out: "fe200000.gpio/  fe201000.serial/  fe204000.spi/  fe804000.i2c/  soc/", note: "Names are address.nodename. There is no serial@fe215040: that second UART is in the tree, but disabled." },
          { title: "Find the disabled device", cmd: "cat /proc/device-tree/soc/serial@fe215040/status; echo\nls /dev/ttyS*", out: "disabled\n/dev/ttyS0", note: "The hardware exists in the chip, but status = \"disabled\" so no driver uses it and there's no /dev/ttyS1." },
        ],
      },
      {
        title: "Overlays: change the tree without rebuilding it",
        body: [
          "Adding a sensor or switching on a UART shouldn't mean recompiling the board's whole .dtb. An overlay is a small file that only says what changes. /plugin/; marks it as one. &uart1 { ... }; changes the node labelled uart1, and &{/} { ... }; adds to the root.",
          "Compile it with dtc -@ (keep the labels so the kernel can resolve &gpio when the overlay is applied). The labels you use are looked up in the live tree's __symbols__ at that moment, which is why dtc doesn't complain about an unknown label in an overlay: the kernel will.",
          "Loading: on Raspberry Pi style boards, sudo dtoverlay NAME applies it right now, and dtoverlay=NAME in /boot/config.txt applies it at every boot. Other boards apply overlays in U-Boot (fdt apply) or list them in extlinux.conf (Jetson). The tree changes; the kernel creates or removes devices, and drivers probe them.",
        ],
        examples: [
          { title: "The board's stock overlays", cmd: "ls /boot/overlays", out: "README  spi0-off.dtbo  uart1-on.dtbo", note: "Each .dtbo flips one setting. uart1-on switches on the second UART." },
          { title: "Switch on the second UART", cmd: "sudo dtoverlay uart1-on\ndtoverlay -l\nls /dev/ttyS*", out: "Overlays (in load order):\n0:  uart1-on\n/dev/ttyS0\n/dev/ttyS1", note: "status changed to \"okay\" in the live tree, the UART driver probed it, and /dev/ttyS1 appeared. No reboot." },
          { title: "Write and compile your own overlay", cmd: "cd drivers/eda_led\ncat eda-led-overlay.dts\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nfile eda-led.dtbo", out: "/dts-v1/;\n/plugin/;\n\n/* Adds one node to the board's device tree: an LED on GPIO 17.\n   compatible is how the kernel finds the driver for it. */\n&{/} {\n\teda-led {\n\t\tcompatible = \"eda,led\";\n\t\tled-gpios = <&gpio 17 0>;\t/* GPIO controller, line 17, active high */\n\t\tstatus = \"okay\";\n\t};\n};\neda-led.dtbo: Device Tree Blob version 17, size=1437, boot CPU=0, string block size=240, DT structure block size=719", note: "This one adds a whole node, eda-led, describing an LED on GPIO 17. In dtc, no output means it worked." },
          { title: "Load it and find the new node", cmd: "cd drivers/eda_led\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nsudo dtoverlay eda-led.dtbo\nls /proc/device-tree/eda-led\ncat /proc/device-tree/eda-led/compatible; echo", out: "compatible  led-gpios  name  status\neda,led", note: "The node is in the live tree. No driver claims \"eda,led\" yet: lesson 26 writes that driver." },
          { title: "What dtc did with &gpio", cmd: "cd drivers/eda_led\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\ndtc -I dtb -O dts eda-led.dtbo", out: "/dts-v1/;\n\n/ {\n\n\tfragment@0 {\n\t\ttarget-path = \"/\";\n\n\t\t__overlay__ {\n\n\t\t\teda-led {\n\t\t\t\tcompatible = \"eda,led\";\n\t\t\t\tled-gpios = <0xffffffff 0x11 0x00>;\n\t\t\t\tstatus = \"okay\";\n\t\t\t};\n\t\t};\n\t};\n\n\t__fixups__ {\n\t\tgpio = \"/fragment@0/__overlay__/eda-led:led-gpios:0\";\n\t};\n};", note: "Decompiled, the overlay is a fragment with a target and an __overlay__ body. &gpio became a placeholder 0xffffffff, and __fixups__ records where to put the real phandle when the overlay is applied. 0x11 is 17." },
          { title: "Remove an overlay", cmd: "sudo dtoverlay uart1-on\nsudo dtoverlay -r uart1-on\nls /dev/ttyS*", out: "/dev/ttyS0", note: "The node goes back to disabled, the device is removed, and /dev/ttyS1 disappears." },
        ],
      },
    ],
    tasks: [
      { text: "Print the board's model from the device tree the kernel booted with.", hint: "cat /proc/device-tree/model; echo", done: (sh) => ran(sh, /cat\s+\/(proc\/device-tree|sys\/firmware\/devicetree\/base)\/model/) },
      { text: "Print the whole live tree as source with dtc.", hint: "dtc -I fs -O dts /proc/device-tree | head -40", done: (sh) => ran(sh, /^dtc\s+.*-I\s+fs/) },
      { text: "Find which UART is disabled: read the status of serial@fe215040.", hint: "cat /proc/device-tree/soc/serial@fe215040/status; echo", done: (sh) => ran(sh, /serial@fe215040\/status/) },
      { text: "Switch that UART on with the uart1-on overlay, and check that /dev/ttyS1 appeared.", hint: "sudo dtoverlay uart1-on   then   ls /dev/ttyS*", done: (sh) => did(sh, "dtoverlay:uart1-on") && ran(sh, /^ls\s+.*\/dev\/ttyS/) },
      { text: "Compile the LED overlay in ~/drivers/eda_led.", hint: "cd ~/drivers/eda_led   then   dtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts", done: (sh) => exists(sh, "/home/learner/drivers/eda_led/eda-led.dtbo") },
      { text: "Load it and look at the new eda-led node in /proc/device-tree.", hint: "sudo dtoverlay eda-led.dtbo   then   ls /proc/device-tree/eda-led", done: (sh) => kernelState(sh.sys).overlays.includes("eda-led") && ran(sh, /\/proc\/device-tree\/eda-led/) },
    ],
    mistakes: [
      "A typo in compatible. The node and the driver never meet, and nothing tells you. Compare the two strings character by character.",
      "Forgetting status = \"okay\" on a node the .dtsi disabled. The node is there, and ignored.",
      "Leaving out /plugin/; in an overlay. dtc then treats &label as a mistake.",
      "Editing a .dts and expecting the board to change. Only the compiled .dtb/.dtbo is used, and only once loaded (or after a reboot).",
      "Copying a node from another board without checking the addresses and pin numbers. The tree describes this board's wiring.",
      "Forgetting the ; after a property or after the closing }; of a node. dtc then reports a syntax error on the next line.",
    ],
    quickRef: [
      ["Command", "What it does"],
      ["cat /proc/device-tree/model; echo", "read one property of the live tree"],
      ["ls /proc/device-tree/soc", "list the nodes under soc"],
      ["dtc -I fs -O dts /proc/device-tree", "print the live tree as source"],
      ["dtc -I dtb -O dts /boot/board.dtb", "decompile a .dtb or .dtbo"],
      ["dtc -@ -I dts -O dtb -o x.dtbo x.dts", "compile an overlay"],
      ["sudo dtoverlay x.dtbo", "apply an overlay now (Raspberry Pi style boards)"],
      ["dtoverlay -l   /   sudo dtoverlay -r x", "list / remove applied overlays"],
      ["dtoverlay=x in /boot/config.txt", "apply /boot/overlays/x.dtbo at every boot"],
      ["ls /sys/bus/platform/devices", "devices the kernel made from the tree"],
    ],
    troubleshoot: [
      { error: "Error: x.dts:11.2-3 syntax error", why: "dtc found something it didn't expect at line 11. Usually the line before is missing its ; (or a node's closing }; ).", fix: "Look at line 10 and 11. Every property ends with ; and every node with };" },
      { error: "Label or path {/} not found", why: "The file uses &{/} or &label but isn't marked as an overlay.", fix: "Add /plugin/; on the line after /dts-v1/;" },
      { error: "* Failed to apply overlay '0_x' (kernel)", why: "The kernel couldn't resolve a label. dmesg says which: \"node label 'gpioo' not found in live devicetree symbols table\".", fix: "Fix the label's spelling. ls /proc/device-tree/__symbols__ lists the ones that exist." },
      { error: "The node is there, but no driver uses it", why: "No loaded driver has a matching compatible, or the node is disabled.", fix: "cat the node's compatible and status. Compare compatible with the driver's of_device_id table." },
    ],
    jetson: {
      notes: [
        "The Jetson Orin Nano boots with a device tree too: ls /proc/device-tree and dtc -I fs -O dts /proc/device-tree work exactly as here, and the model is \"NVIDIA Jetson Orin Nano Developer Kit\".",
        "There is no dtoverlay tool. NVIDIA's Jetson-IO tool configures the 40-pin header and writes an OVERLAYS line into /boot/extlinux/extlinux.conf; your own .dtbo goes in /boot and is added to that line, then you reboot.",
        "GPIO references use NVIDIA's macros from the kernel's dt-bindings headers instead of a plain pin number, so check the pin's name with gpioinfo first.",
      ],
      cmds: "cat /proc/device-tree/model; echo\ndtc -I fs -O dts /proc/device-tree 2>/dev/null | less\nsudo /opt/nvidia/jetson-io/jetson-io.py\ngrep -n -e FDT -e OVERLAYS /boot/extlinux/extlinux.conf",
    },
    interview: [
      { q: "What is a device tree and why does ARM Linux use it?", a: "A data structure describing hardware that can't be discovered: which peripherals exist, their register addresses, interrupts, clocks, GPIOs. The bootloader passes the compiled .dtb to the kernel. It replaced per-board C files, so one kernel binary supports many boards and a board change is a data change, not a kernel change." },
      { q: "How does the kernel decide which driver to use for a node?", a: "By the compatible property. Each driver has an of_device_id table of compatible strings; when a node's compatible matches one, the driver core calls that driver's probe() with the device. Nodes with status = \"disabled\" are skipped." },
      { q: "What is a phandle?", a: "A number that uniquely identifies a node, used by other nodes to refer to it (interrupt-parent, clocks, gpios). In source you write &label; dtc assigns the phandle and replaces the reference with it." },
      { q: "What is a device tree overlay and when would you use one?", a: "A fragment that modifies the base tree: adds nodes or changes properties. Used for add-on boards (HATs, capes), optional peripherals and per-product variants, without rebuilding the base .dtb. Applied by the bootloader, or at run time through configfs or a tool like dtoverlay." },
      { q: "What do #address-cells and #size-cells mean?", a: "They're set on a parent node and say how many 32-bit cells its children's reg property uses for the address and for the size. <1> and <1> means reg = <address size>; a 64-bit address space uses <2>." },
    ],
  },

  // ------------------------------------------------------------------ 25
  {
    slug: "kernel-modules",
    track: "Kernel and drivers",
    title: "25. Kernel modules: your first code inside the kernel",
    goal: "Build a kernel module, load and unload it, read its messages with dmesg, pass it parameters, and understand why kernel code follows different rules from programs.",
    why: "Drivers are kernel modules. Before you can write one you need the routine: build against the running kernel, insmod, dmesg, rmmod, and the rules (no C library, no floating point, a bug can crash the whole board). It is also where interviews start: \"what is a kernel module?\", \"what does MODULE_LICENSE do?\", \"insmod or modprobe?\".",
    terms: [
      { term: "Kernel module (.ko)", meaning: "Code you load into the running kernel, and unload again, without rebooting. Most drivers are modules." },
      { term: "Kernel space", meaning: "Where the kernel runs: full access to memory and hardware. A bug here can freeze or crash the whole system, not just one program." },
      { term: "module_init / module_exit", meaning: "Name the functions the kernel calls when the module is loaded and unloaded." },
      { term: "printk / pr_info", meaning: "The kernel's printf. Messages go to the kernel log, which dmesg shows." },
      { term: "kbuild", meaning: "The kernel's build system. You build a module with make -C <kernel build folder> M=<your folder> modules." },
      { term: "Kernel headers", meaning: "The kernel's .h files and build scripts for one exact kernel version, in /lib/modules/$(uname -r)/build." },
      { term: "vermagic", meaning: "The kernel version and options a module was built for. The kernel refuses a module whose vermagic doesn't match." },
      { term: "insmod / rmmod", meaning: "Load a .ko file / unload a module. They need root." },
      { term: "modprobe", meaning: "Load an installed module by name, with the modules it depends on." },
      { term: "Module parameter", meaning: "A variable you can set when loading: sudo insmod hello.ko count=3. It also appears in /sys/module/<name>/parameters/." },
      { term: "Taint", meaning: "A flag the kernel sets when something it can't vouch for is loaded (out-of-tree or non-GPL modules). Bug reports from a tainted kernel get less help." },
    ],
    concepts: [
      {
        title: "A module is code inside the kernel",
        layer: "kernel",
        body: [
          "Programs live in user space: each has its own memory, and if one crashes, the kernel cleans up and carries on. A module is loaded into the kernel itself. It can touch any memory and any register, and if it dereferences a bad pointer, the whole board can stop.",
          "Kernel code also has different tools. There is no C library: no printf, malloc or sleep. The kernel has its own: pr_info, kmalloc, msleep. You can't use float or double (the kernel doesn't save the FPU registers on every switch), so drivers work in whole numbers: millivolts, tenths of a degree. And there is no main(): the kernel calls your init function when the module loads and your exit function when it unloads.",
          "Your board already runs modules. lsmod lists them.",
        ],
        table: [
          ["", "User program", "Kernel module"],
          ["Starts at", "main()", "the module_init() function"],
          ["Prints with", "printf (to the terminal)", "pr_info (to the kernel log: dmesg)"],
          ["Memory", "malloc / free", "kmalloc / kfree"],
          ["Waits with", "sleep, usleep", "msleep, usleep_range"],
          ["A bad pointer", "Segmentation fault, the program ends", "a kernel oops: the board may hang"],
          ["Floating point", "yes", "no"],
          ["Runs as", "a user", "the kernel: full access"],
        ],
        examples: [
          { title: "Modules already loaded", cmd: "lsmod", out: "Module                  Size  Used by\ni2c_dev                16384  0", note: "i2c_dev makes /dev/i2c-1 for user-space I2C programs. Size is in bytes; Used by counts who depends on it." },
          { title: "The module you'll build", cmd: "cd drivers/hello\nls\ncat hello.c", out: "hello.c  Makefile\n// hello.c: the smallest useful kernel module.\n// pr_fmt puts \"hello: \" in front of every message, so you can find them in dmesg.\n#define pr_fmt(fmt) KBUILD_MODNAME \": \" fmt\n\n#include <linux/init.h>\n#include <linux/module.h>\n#include <linux/kernel.h>\n\nstatic int count = 1;\nmodule_param(count, int, 0644);\nMODULE_PARM_DESC(count, \"How many times to say hello\");\n\nstatic int __init hello_init(void)\n{\n    int i;\n\n    for (i = 0; i < count; i++)\n        pr_info(\"Hello, kernel! (%d of %d)\\n\", i + 1, count);\n    return 0;\n}\n\nstatic void __exit hello_exit(void)\n{\n    pr_info(\"Goodbye, kernel.\\n\");\n}\n\nmodule_init(hello_init);\nmodule_exit(hello_exit);\n\nMODULE_LICENSE(\"GPL\");\nMODULE_AUTHOR(\"Embedded Dev AI learner\");\nMODULE_DESCRIPTION(\"My first kernel module\");", note: "module_param makes count settable at load time. pr_fmt puts the module's name in front of every message. MODULE_LICENSE(\"GPL\") is required." },
        ],
      },
      {
        title: "Building with kbuild",
        body: [
          "A module must be built with the exact headers of the kernel it will run in. Those live in /lib/modules/$(uname -r)/build. You don't call gcc yourself: you ask the kernel's own build system (kbuild) to build your folder, with make -C that-folder M=$(pwd) modules. The Makefile in hello/ says just that, plus obj-m += hello.o, which tells kbuild \"build hello.c into hello.ko\".",
          "kbuild compiles hello.c (CC [M]), checks every kernel function the module uses (MODPOST), and links hello.ko (LD [M]). The extra files (.mod.c, Module.symvers, modules.order) are kbuild's bookkeeping; make clean removes them.",
          "On a real product you'd cross-compile on the PC instead, against the board's kernel source: make ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- -C ~/linux M=$(pwd) modules. The board here has its headers installed, so you build on it directly.",
        ],
        examples: [
          { title: "The Makefile", cmd: "cat drivers/hello/Makefile", out: "# Builds hello.ko against the kernel this board runs.\nobj-m += hello.o\n\nKDIR := /lib/modules/$(shell uname -r)/build\n\nall:\n\tmake -C $(KDIR) M=$(PWD) modules\n\nclean:\n\tmake -C $(KDIR) M=$(PWD) clean", note: "$(shell uname -r) is the running kernel's version, so this always builds for the kernel you're on. The make -C lines must start with a Tab." },
          { title: "Build it", cmd: "cd drivers/hello\nmake\nls", out: "make -C /lib/modules/6.12.0-embedded/build M=/home/learner/drivers/hello modules\nmake[1]: Entering directory '/usr/src/linux-headers-6.12.0-embedded'\n  CC [M]  /home/learner/drivers/hello/hello.o\n  MODPOST /home/learner/drivers/hello/Module.symvers\n  CC [M]  /home/learner/drivers/hello/hello.mod.o\n  LD [M]  /home/learner/drivers/hello/hello.ko\nmake[1]: Leaving directory '/usr/src/linux-headers-6.12.0-embedded'\nhello.c  hello.ko  hello.mod  hello.mod.c  hello.mod.o  hello.o  Makefile  Module.symvers  modules.order", note: "hello.ko is the module. The rest is kbuild's working files." },
          { title: "Look inside the .ko", cmd: "cd drivers/hello\nmake >/dev/null\nfile hello.ko\nmodinfo hello.ko", out: "hello.ko: ELF 64-bit LSB relocatable, ARM aarch64, version 1 (SYSV), BuildID[sha1]=3e1eb8a60ffe70fc85b85c210fe580bf31532806, not stripped\nfilename:       /home/learner/drivers/hello/hello.ko\ndescription:    My first kernel module\nauthor:         Embedded Dev AI learner\nlicense:        GPL\nsrcversion:     5FB8CFA745592C319761254\ndepends:        \nname:           hello\nvermagic:       6.12.0-embedded SMP preempt mod_unload aarch64\nparm:           count:How many times to say hello (int)", note: "A .ko is an ARM ELF file. vermagic records the kernel it was built for; parm lists the parameters with their MODULE_PARM_DESC text." },
          { title: "Cross-compiling a module on the PC", cmd: "make ARCH=arm64 CROSS_COMPILE=aarch64-linux-gnu- -C ~/linux M=$(pwd) modules", out: "  CC [M]  /home/you/hello/hello.o\n  MODPOST /home/you/hello/Module.symvers\n  CC [M]  /home/you/hello/hello.mod.o\n  LD [M]  /home/you/hello/hello.ko", note: "How it's done in a real project: ~/linux is the board's kernel source, already configured and built. Same Makefile, two extra variables.", check: false },
        ],
      },
      {
        title: "Loading, logging, unloading",
        body: [
          "sudo insmod hello.ko loads the module and runs its init function. Its pr_info messages go to the kernel's log buffer, not to your terminal: read them with dmesg (dmesg -t hides the timestamps; dmesg | tail shows the newest). sudo rmmod hello runs the exit function and unloads it. Note: rmmod takes the module's name, not the file.",
          "The first out-of-tree module since boot taints the kernel, and the log says so. That's normal for your own modules; it's a flag for people reading crash reports.",
          "modprobe is the tool systems use: it loads installed modules by name (from /lib/modules) and their dependencies first. A module you just built isn't installed, so use insmod for it.",
        ],
        examples: [
          { title: "Loading needs root", cmd: "cd drivers/hello\nmake >/dev/null\ninsmod hello.ko", out: "insmod: ERROR: could not insert module hello.ko: Operation not permitted", note: "Putting code in the kernel is the most powerful thing you can do on the board, so only root may." },
          { title: "Load it and read the log", cmd: "cd drivers/hello\nmake >/dev/null\nsudo insmod hello.ko\nlsmod\ndmesg -t | tail -2", out: "Module                  Size  Used by\nhello                  12288  0\ni2c_dev                16384  0\nhello: loading out-of-tree module taints kernel.\nhello: Hello, kernel! (1 of 1)", note: "hello is now part of the kernel. Its message is in the kernel log, with the hello: prefix from pr_fmt." },
          { title: "Unload it", cmd: "cd drivers/hello\nmake >/dev/null\nsudo insmod hello.ko\nsudo rmmod hello\ndmesg -t | tail -1\nsudo rmmod hello", out: "hello: Goodbye, kernel.\nrmmod: ERROR: Module hello is not currently loaded", note: "rmmod ran hello_exit(). The second rmmod fails: it's already gone." },
          { title: "modprobe looks in /lib/modules", cmd: "modprobe hello", out: "modprobe: FATAL: Module hello not found in directory /lib/modules/6.12.0-embedded\n(Hint: modprobe only loads installed modules (sudo make -C /lib/modules/6.12.0-embedded/build M=$(pwd) modules_install, then sudo depmod). For one you just built, use sudo insmod ./hello.ko.)", note: "modprobe only knows installed modules. modules_install copies yours there; depmod updates the index modprobe uses." },
        ],
      },
      {
        title: "Module parameters",
        body: [
          "module_param(count, int, 0644) turns a global variable into a parameter. Give it a value when loading: sudo insmod hello.ko count=3. Unknown parameters are ignored with a warning in dmesg; a wrong type makes insmod fail.",
          "The last number is the permission of the file /sys/module/hello/parameters/count. 0644 means everyone can read it and root can change it while the module runs. 0 hides it.",
        ],
        examples: [
          { title: "Pass a parameter", cmd: "cd drivers/hello\nmake >/dev/null\nsudo insmod hello.ko count=3\ndmesg -t | tail -3\ncat /sys/module/hello/parameters/count", out: "hello: Hello, kernel! (1 of 3)\nhello: Hello, kernel! (2 of 3)\nhello: Hello, kernel! (3 of 3)\n3", note: "The loop ran three times. The value is also visible in /sys." },
          { title: "Change it while it runs", cmd: "cd drivers/hello\nmake >/dev/null\nsudo insmod hello.ko\necho 5 | sudo tee /sys/module/hello/parameters/count\ncat /sys/module/hello/parameters/count", out: "5\n5", note: "Root can write it because of 0644. (A redirect like sudo echo 5 > file wouldn't work: the > is done by your shell, not by sudo.)" },
          { title: "Bad and unknown parameters", cmd: "cd drivers/hello\nmake >/dev/null\nsudo insmod hello.ko count=many\ndmesg -t | tail -1\nsudo insmod hello.ko colour=red\ndmesg -t | tail -2", out: "insmod: ERROR: could not insert module hello.ko: Invalid parameters\nhello: `many' invalid for parameter `count'\nhello: unknown parameter 'colour' ignored\nhello: Hello, kernel! (1 of 1)", note: "A value that isn't a number is refused. An unknown name is ignored and the module loads anyway, so check dmesg for typos." },
        ],
      },
      {
        title: "When it goes wrong",
        body: [
          "Most first mistakes are caught when building. The compiler complains if you include <stdio.h> or call printf (there is no C library), and if you use float. modpost (the step after compiling) refuses a module without MODULE_LICENSE, and a non-GPL module that calls functions the kernel exports only to GPL code (EXPORT_SYMBOL_GPL).",
          "If init returns a negative error code like -ENODEV, the load fails and insmod prints the matching message. That's how a driver says \"the hardware isn't here\". Without a module_exit function, the module can't be unloaded until reboot.",
        ],
        examples: [
          { title: "printf doesn't exist here", cmd: "cd drivers/hello\nsed -i 's/pr_info(\"Goodbye/printf(\"Goodbye/' hello.c\nmake", out: "make -C /lib/modules/6.12.0-embedded/build M=/home/learner/drivers/hello modules\nmake[1]: Entering directory '/usr/src/linux-headers-6.12.0-embedded'\n  CC [M]  /home/learner/drivers/hello/hello.o\n/home/learner/drivers/hello/hello.c: In function 'hello_exit':\n/home/learner/drivers/hello/hello.c:24:5: error: implicit declaration of function 'printf'; did you mean 'printk'? [-Werror=implicit-function-declaration]\n   24 |     printf(\"Goodbye, kernel.\\n\");\n      |     ^~~~~~\n      |     printk\ncc1: some warnings being treated as errors\n(Hint: kernel code can't call C library functions like printf(). The kernel's own version is printk().)\nmake[3]: *** [scripts/Makefile.build:229: /home/learner/drivers/hello/hello.o] Error 1\nmake[2]: *** [/usr/src/linux-headers-6.12.0-embedded/Makefile:1945: /home/learner/drivers/hello] Error 2\nmake[1]: *** [Makefile:224: __sub-make] Error 2\nmake[1]: Leaving directory '/usr/src/linux-headers-6.12.0-embedded'\nmake: *** [Makefile:7: all] Error 2", note: "gcc even suggests the kernel's version. In the kernel, an implicit declaration is an error, not a warning." },
          { title: "No licence, no module", cmd: "cd drivers/hello\nsed -i '/MODULE_LICENSE/d' hello.c\nmake", out: "make -C /lib/modules/6.12.0-embedded/build M=/home/learner/drivers/hello modules\nmake[1]: Entering directory '/usr/src/linux-headers-6.12.0-embedded'\n  CC [M]  /home/learner/drivers/hello/hello.o\n  MODPOST /home/learner/drivers/hello/Module.symvers\nERROR: modpost: missing MODULE_LICENSE() in /home/learner/drivers/hello/hello.o\n(Hint: add MODULE_LICENSE(\"GPL\"); at the end. The kernel refuses to build modules that don't say their licence.)\nmake[3]: *** [scripts/Makefile.modpost:145: /home/learner/drivers/hello/Module.symvers] Error 1\nmake[2]: *** [/usr/src/linux-headers-6.12.0-embedded/Makefile:1945: modpost] Error 2\nmake[1]: *** [Makefile:224: __sub-make] Error 2\nmake[1]: Leaving directory '/usr/src/linux-headers-6.12.0-embedded'\nmake: *** [Makefile:7: all] Error 2", note: "It compiled, but modpost stopped it. Use GPL (or a GPL-compatible licence) for anything that uses GPL-only kernel functions." },
          { title: "init can refuse to load", cmd: "cd drivers/hello\nsed -i 's/    return 0;/    return -ENODEV;/' hello.c\nmake >/dev/null\nsudo insmod hello.ko\nlsmod", out: "insmod: ERROR: could not insert module hello.ko: No such device\nModule                  Size  Used by\ni2c_dev                16384  0", note: "init ran (its message is in dmesg) but returned -ENODEV, so the kernel unloaded it again. Drivers do this when their hardware isn't found." },
        ],
      },
    ],
    tasks: [
      { text: "Build the hello module in ~/drivers/hello.", hint: "cd ~/drivers/hello   then   make", done: (sh) => did(sh, "kbuild:hello") },
      { text: "Look at its details with modinfo.", hint: "modinfo hello.ko", done: (sh) => ran(sh, /^modinfo\s+\S*hello\.ko/) },
      { text: "Load it, and find its message with dmesg.", hint: "sudo insmod hello.ko   then   dmesg | tail", done: (sh) => did(sh, "insmod:hello") && ran(sh, /^dmesg/) },
      { text: "Unload it, then load it again saying hello 3 times.", hint: "sudo rmmod hello   then   sudo insmod hello.ko count=3", done: (sh) => did(sh, "rmmod:hello") && ran(sh, /insmod\s+\S*hello\.ko\s+.*count=3/) },
      { text: "Read the count parameter from /sys/module.", hint: "cat /sys/module/hello/parameters/count", done: (sh) => ran(sh, /\/sys\/module\/hello\/parameters\/count/) },
      { text: "Make it say your own message: change the text in hello.c (with nano, or sed as shown), rebuild, unload, and load it again.", hint: "sed -i 's/Hello, kernel!/Hello from my first module!/' hello.c   then   make   then   sudo rmmod hello   then   sudo insmod hello.ko   then   dmesg | tail -2", done: (sh) => sh.sys.dmesg.some((l) => / hello: /.test(l) && !/Hello, kernel!|Goodbye, kernel\.|taints kernel|parameter/.test(l)) },
    ],
    mistakes: [
      "Running insmod or rmmod without sudo. Loading code into the kernel needs root.",
      "rmmod hello.ko. rmmod wants the module's name (hello), though recent versions accept the file name too.",
      "Looking for pr_info output in the terminal. It goes to the kernel log: dmesg.",
      "Building against headers of a different kernel. insmod then says \"Invalid module format\" and dmesg shows a version magic mismatch. Build with /lib/modules/$(uname -r)/build.",
      "Spaces instead of a Tab before the make -C line in the Makefile: \"missing separator\".",
      "Forgetting to rmmod before insmod-ing a rebuilt version: \"File exists\".",
      "pr_debug messages that never appear. They're compiled out unless DEBUG is defined or dynamic debug turns them on. Use pr_info while learning.",
    ],
    quickRef: [
      ["Command", "What it does"],
      ["make", "build the module (the Makefile calls kbuild)"],
      ["make -C /lib/modules/$(uname -r)/build M=$(pwd) modules", "the same, by hand"],
      ["make clean", "remove the built files"],
      ["modinfo hello.ko", "licence, parameters, vermagic"],
      ["sudo insmod hello.ko count=3", "load, with a parameter"],
      ["lsmod", "loaded modules"],
      ["dmesg -t | tail", "the newest kernel messages, without times"],
      ["sudo dmesg -C", "clear the kernel log"],
      ["sudo rmmod hello", "unload"],
      ["cat /sys/module/hello/parameters/count", "a parameter's current value"],
      ["sudo modprobe NAME", "load an installed module and what it needs"],
    ],
    troubleshoot: [
      { error: "insmod: ERROR: could not insert module hello.ko: Operation not permitted", why: "Only root may load kernel code.", fix: "sudo insmod hello.ko" },
      { error: "insmod: ERROR: could not insert module hello.ko: File exists", why: "A module called hello is already loaded (maybe the old build).", fix: "sudo rmmod hello, then insmod again." },
      { error: "insmod: ERROR: could not insert module hello.ko: Invalid module format", why: "The .ko was built for another kernel or CPU. dmesg shows the vermagic it expected.", fix: "Rebuild on the board, or against exactly the board's kernel when cross-compiling." },
      { error: "fatal error: stdio.h: No such file or directory", why: "Kernel code can't use the C library.", fix: "Remove the include; use <linux/module.h> and pr_info." },
      { error: "ERROR: modpost: missing MODULE_LICENSE()", why: "Every module must declare its licence.", fix: "Add MODULE_LICENSE(\"GPL\"); at the end of the file." },
      { error: "ERROR: modpost: GPL-incompatible module x.ko uses GPL-only symbol 'gpiod_set_value'", why: "That function is exported with EXPORT_SYMBOL_GPL.", fix: "Use a GPL-compatible licence, or don't use that function." },
      { error: "rmmod: ERROR: could not remove module hello: Device or resource busy", why: "The module has no exit function, or something still uses it (an open /dev file, another module).", fix: "Close what uses it. Without module_exit, it stays until reboot." },
    ],
    jetson: {
      notes: [
        "On the Jetson Orin Nano you build modules natively, the same way. Install the headers for the running kernel first (JetPack's nvidia-l4t-kernel-headers package), then make, sudo insmod, dmesg, sudo rmmod.",
        "Secure Boot setups may refuse unsigned modules. On a developer kit as shipped, insmod works.",
      ],
      cmds: "uname -r\nls /lib/modules/$(uname -r)/build\nmake -C /lib/modules/$(uname -r)/build M=$(pwd) modules\nsudo insmod hello.ko && dmesg | tail -3",
    },
    interview: [
      { q: "What is a loadable kernel module?", a: "Object code (.ko) linked into the running kernel at run time with insmod/modprobe and removed with rmmod. It runs in kernel space with full privileges. It lets drivers be loaded only when needed and updated without rebuilding or rebooting the kernel." },
      { q: "What's the difference between insmod and modprobe?", a: "insmod loads exactly the file you give it and fails if its dependencies aren't loaded. modprobe takes a module name, looks it up in /lib/modules/$(uname -r) using the index built by depmod, loads its dependencies first, and reads options from /etc/modprobe.d." },
      { q: "Why can't you use printf or floating point in a kernel module?", a: "There is no C library in the kernel; it provides its own functions (printk, kmalloc, msleep). Floating point isn't allowed because the kernel doesn't save and restore the FPU/SIMD registers on every entry, so using them would corrupt user programs' state; on arm64 the kernel is even built with -mgeneral-regs-only." },
      { q: "What does MODULE_LICENSE do?", a: "Declares the module's licence. A non-GPL module taints the kernel and can't use symbols exported with EXPORT_SYMBOL_GPL; modpost refuses to build a module with no licence at all." },
      { q: "What are __init and __exit?", a: "Section markers. __init code is freed after initialisation (for built-in code, after boot), saving memory; __exit code is dropped entirely when the driver is built into the kernel, since it can never be unloaded." },
      { q: "How do you debug a kernel module?", a: "printk/pr_info and dmesg first, with pr_debug and dynamic debug for verbose output. Read oops messages (the pc line names the function and offset; addr2line or gdb on the .ko maps it to a line). For deeper work: ftrace, KGDB over a serial port, or a JTAG debugger." },
    ],
  },

  // ------------------------------------------------------------------ 26
  {
    slug: "gpio-driver",
    track: "Kernel and drivers",
    hardware: true,
    title: "26. Writing a GPIO driver: device tree, probe and /dev",
    goal: "Build a real platform driver: the device tree says where the LED is, the kernel calls your probe() when the node appears, and your driver gives user space a /dev/eda_led file that switches it.",
    why: "This is what an embedded Linux driver job looks like: hardware described in the device tree, a driver matched by compatible, resources taken in probe(), and an interface for user space. Each piece (of_match_table, devm_, gpiod, file_operations, copy_from_user) is a standard interview question.",
    terms: [
      { term: "Platform driver", meaning: "A driver for a device that sits at a fixed place in the chip or board (not on USB or PCI). It's matched to device tree nodes by compatible." },
      { term: "probe()", meaning: "The driver function the kernel calls when it finds a matching device. It takes the device's resources (GPIOs, registers) and sets it up. remove() undoes it." },
      { term: "of_device_id table", meaning: "The driver's list of compatible strings. of = Open Firmware, where the device tree came from." },
      { term: "gpiod (GPIO descriptor) API", meaning: "How drivers use GPIO pins: devm_gpiod_get(dev, \"led\", ...) finds the pin named by the led-gpios property, gpiod_set_value() drives it." },
      { term: "devm_ (managed) functions", meaning: "Resources the kernel frees for you when the device goes away, so error paths and remove() stay short." },
      { term: "Character device", meaning: "A /dev file that programs read and write as a stream of bytes. Its file_operations decide what read and write do." },
      { term: "misc device", meaning: "The easy way to get one character device: misc_register() makes /dev/NAME with major number 10." },
      { term: "file_operations", meaning: "A table of the driver's functions for open, read, write, ioctl and so on." },
      { term: "copy_from_user / copy_to_user", meaning: "The only safe way to move data between a user program's memory and the kernel." },
      { term: "Major / minor number", meaning: "The two numbers that identify a device file to the kernel: major picks the driver, minor the device." },
    ],
    concepts: [
      {
        title: "The whole path: from echo to the pin",
        layer: "kernel",
        body: [
          "When you type echo 1 > /dev/eda_led, a lot happens. echo calls the write() system call on the file. The kernel sees it's a character device with major number 10 (misc), finds the driver that registered it, and calls that driver's write function. The driver copies the \"1\" from the program's memory and calls gpiod_set_value(). The GPIO controller's driver sets the pin's bit in a register. The LED lights.",
          "And how did the driver know which pin? It didn't, until probe(). The device tree node eda-led says compatible = \"eda,led\" and led-gpios = <&gpio 17 0>. The driver's table lists \"eda,led\". When both are present, the kernel calls eda_led_probe(), which asks for the \"led\" GPIO and gets pin 17. The C code never says 17: change the wiring, change one line of the device tree.",
          "~/drivers/eda_led has the whole driver (eda_led.c, about 100 lines) and the overlay from lesson 24.",
        ],
        table: [
          ["Piece", "Where", "Its job"],
          ["eda-led node", "device tree overlay", "says the LED exists and is on GPIO 17"],
          ["eda_led_ids[]", "driver", "says \"I handle eda,led\""],
          ["eda_led_probe()", "driver", "takes the GPIO, creates /dev/eda_led"],
          ["eda_led_fops", "driver", "what read and write on /dev/eda_led do"],
          ["eda_led_remove()", "driver", "removes /dev/eda_led (devm frees the GPIO)"],
        ],
        examples: [
          { title: "The driver's files", cmd: "cd drivers/eda_led\nls\ngrep -n 'eda,led' eda-led-overlay.dts eda_led.c\ngrep -n '\"led\"' eda_led.c", out: "eda_led.c  eda-led-overlay.dts  Makefile\neda-led-overlay.dts:8:\t\tcompatible = \"eda,led\";\neda_led.c:3:// compatible = \"eda,led\" exists, the kernel calls eda_led_probe(),\neda_led.c:83:    { .compatible = \"eda,led\" },\n62:    led = devm_gpiod_get(&pdev->dev, \"led\", GPIOD_OUT_LOW);", note: "The same string, \"eda,led\", in both files: that's the link. The driver asks for \"led\", and the kernel looks for led-gpios." },
        ],
      },
      {
        title: "probe(): when the driver meets its device",
        body: [
          "module_platform_driver(eda_led_driver) registers the driver when the module loads. From then on, the kernel calls probe() for every matching node: those already in the tree, and any that appear later (from an overlay). The order doesn't matter: load the driver first or the overlay first, and probe runs as soon as both exist.",
          "probe() returns 0 when it worked. A negative error code means \"this device can't be used\", and the kernel logs it: -2 (ENOENT) usually means a property is missing, -16 (EBUSY) that something else already holds the pin. The driver stays loaded, waiting for a device it can use.",
        ],
        examples: [
          { title: "Driver first: nothing happens yet", cmd: "cd drivers/eda_led\nmake >/dev/null\nsudo insmod eda_led.ko\nls /sys/bus/platform/drivers/eda_led\nls /dev/eda_led", out: "ls: cannot access '/dev/eda_led': No such file or directory", note: "The driver is registered, but there's no eda,led node, so probe() hasn't run and there's no /dev file." },
          { title: "Then the device appears: probe runs", cmd: "cd drivers/eda_led\nmake >/dev/null\nsudo insmod eda_led.ko\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nsudo dtoverlay eda-led.dtbo\ndmesg -t | tail -1\nls /sys/bus/platform/drivers/eda_led\nls /dev/eda_led\ncat /sys/class/misc/eda_led/dev", out: "eda_led eda-led: ready: echo 1 > /dev/eda_led\neda-led@\n/dev/eda_led\n10:122", note: "The overlay added the node, the kernel matched it, and probe() printed its message. dev_info prefixes the driver and device names. 10:122 is the device number: major 10 (misc), minor 122 (ls -l /dev/eda_led shows it too)." },
          { title: "The other order works too", cmd: "cd drivers/eda_led\nmake >/dev/null\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nsudo dtoverlay eda-led.dtbo\nsudo insmod eda_led.ko\ndmesg -t | tail -1", out: "eda_led eda-led: ready: echo 1 > /dev/eda_led", note: "Node first, driver second: probe runs during insmod." },
          { title: "One wrong letter in compatible", cmd: "cd drivers/eda_led\nmake >/dev/null\nsed -i 's/\"eda,led\"/\"eda,leds\"/' eda-led-overlay.dts\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nsudo dtoverlay eda-led.dtbo\nsudo insmod eda_led.ko\nls /sys/bus/platform/devices | grep eda\nls /dev/eda_led", out: "eda-led\nls: cannot access '/dev/eda_led': No such file or directory", note: "The device exists and the driver is loaded, but they never meet. No error anywhere: the most common driver bug." },
        ],
      },
      {
        title: "Getting the GPIO: the descriptor API",
        body: [
          "led = devm_gpiod_get(&pdev->dev, \"led\", GPIOD_OUT_LOW) looks in the device's node for a property called led-gpios, takes that pin, and makes it an output, starting low. gpiod_set_value(led, 1) then drives it. The pin number, and whether the LED is active-high or active-low, come from the device tree, so the code stays the same on every board.",
          "devm_ means managed: when the device goes away, the kernel releases the pin for you. Without it, every error path and remove() must remember to free what probe took.",
          "A GPIO can only have one owner. If user space exported pin 17 through /sys/class/gpio, the driver can't take it (-EBUSY), and once the driver owns it, user space can't export it.",
          "You'll also see the old integer API (gpio_request(17, ...), gpio_set_value(17, 1)) in older drivers. New code shouldn't use it: it hard-codes the pin number in C.",
        ],
        examples: [
          { title: "Wrong property name: probe fails", cmd: "cd drivers/eda_led\nmake >/dev/null\nsed -i 's/led-gpios/leds-gpios/' eda-led-overlay.dts\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nsudo insmod eda_led.ko\nsudo dtoverlay eda-led.dtbo\ndmesg -t | tail -2", out: "eda_led eda-led: can't get the LED GPIO (led-gpios in the device tree?)\neda_led eda-led: probe with driver eda_led failed with error -2", note: "The driver asked for \"led\", so the kernel looked for led-gpios. -2 is ENOENT: not found." },
          { title: "Someone else has the pin", cmd: "cd drivers/eda_led\nmake >/dev/null\necho 17 > /sys/class/gpio/export\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nsudo insmod eda_led.ko\nsudo dtoverlay eda-led.dtbo\ndmesg -t | tail -1", out: "eda_led eda-led: probe with driver eda_led failed with error -16", note: "-16 is EBUSY. Unexport it (echo 17 > /sys/class/gpio/unexport) and the pin is free again." },
        ],
      },
      {
        title: "The /dev file: file_operations, copy_from_user and *ppos",
        body: [
          "misc_register() creates /dev/eda_led and connects it to eda_led_fops, the table that says which of your functions handle read and write. .mode = 0666 lets every user use it; without it, the file belongs to root with mode 0600 (on a real system you'd set this with a udev rule).",
          "Write: buf points into the program's memory, not the kernel's. Never read it directly: copy_from_user(&c, buf, 1) checks the address and copies safely, and returns non-zero if it's bad. The function returns count, the number of bytes it used; returning 0 would make the program try again forever. Wrong input gets -EINVAL, which echo reports as \"Invalid argument\".",
          "Read: cat keeps reading until read returns 0. simple_read_from_buffer() copies the text to the user and moves *ppos (the file position) forward, so the second call returns 0 and cat stops.",
        ],
        examples: [
          { title: "Use it", cmd: "cd drivers/eda_led\nmake >/dev/null\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nsudo insmod eda_led.ko\nsudo dtoverlay eda-led.dtbo\necho 1 > /dev/eda_led\ncat /dev/eda_led\necho 0 > /dev/eda_led\ncat /dev/eda_led\ndmesg -t | tail -2", out: "1\n0\neda_led: LED on\neda_led: LED off", note: "write() switched the LED; read() reports the state. No sudo needed thanks to .mode = 0666. (Watch the LED next to the terminal when you try it.)" },
          { title: "The driver refuses bad input", cmd: "cd drivers/eda_led\nmake >/dev/null\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nsudo insmod eda_led.ko\nsudo dtoverlay eda-led.dtbo\necho 7 > /dev/eda_led", out: "bash: echo: write error: Invalid argument", note: "write() returned -EINVAL. Validating input is the driver's job: anything can be written to a /dev file." },
          { title: "Reading the user's buffer directly: an oops", cmd: "cd drivers/eda_led\nsed -i 's/if (copy_from_user(&c, buf, 1))/c = buf[0];\\n    if (0)/' eda_led.c\nmake >/dev/null\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nsudo insmod eda_led.ko\nsudo dtoverlay eda-led.dtbo\necho 1 > /dev/eda_led\ndmesg -t | tail -15 | head -9", out: "bash: /dev/eda_led: Segmentation fault (the kernel oopsed: your write() read the user's buffer directly. See dmesg, then use copy_from_user().)\nUnable to handle kernel access to user memory outside uaccess routines at virtual address 0000aaaad3e1c2a0\nMem abort info:\n  ESR = 0x000000009600000f\n  EC = 0x25: DABT (current EL), IL = 32 bits\nInternal error: Oops: 000000009600000f [#1] PREEMPT SMP\nModules linked in: eda_led(O) i2c_dev\nCPU: 1 PID: 1342 Comm: bash Tainted: G           O       6.12.0-embedded #1\npc : eda_led_write+0x24/0x88 [eda_led]\nlr : vfs_write+0xd0/0x2f8", note: "On arm64 the kernel isn't allowed to touch user memory outside copy_from_user (a CPU feature called PAN), so this is an oops: the kernel's own crash report. pc names the function that crashed." },
          { title: "A read() that never ends", cmd: "cd drivers/eda_led\nsed -i 's/return simple_read_from_buffer(buf, count, ppos, msg, len);/if (copy_to_user(buf, msg, len))\\n        return -EFAULT;\\n    return len;/' eda_led.c\nmake >/dev/null\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nsudo insmod eda_led.ko\nsudo dtoverlay eda-led.dtbo\ncat /dev/eda_led", out: "0\n0\n0\n\n(cat never stops: eda_led_read() returned data on every call. A read handler must return 0 at the end of the data, which simple_read_from_buffer() does by moving *ppos. Press Ctrl+C on a real board.)", note: "This read() returns the text every time and never 0, so cat never sees the end. Use simple_read_from_buffer, or move *ppos yourself and return 0 when *ppos is past the end." },
        ],
      },
      {
        title: "Taking it away: remove() and rmmod",
        body: [
          "Remove the overlay and the device disappears: the kernel calls remove(), which deregisters /dev/eda_led, and devm releases the GPIO. rmmod does the same for every device the driver has, then unloads it.",
          "Real-world note: for a plain LED you wouldn't write this driver. The kernel's leds-gpio driver already does it, with compatible = \"gpio-leds\", and gives you /sys/class/leds/NAME/brightness and triggers like heartbeat. Writing your own is how you learn the pattern used by every other driver: a sensor on I2C, a motor controller, an FPGA.",
          "For a device that needs more than one /dev file, or a fixed major number, drivers use the full character device API instead of misc: alloc_chrdev_region() for the numbers, cdev_add() to connect file_operations, and class_create()/device_create() so udev makes the /dev files.",
        ],
        examples: [
          { title: "Remove the device, then the driver", cmd: "cd drivers/eda_led\nmake >/dev/null\ndtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts\nsudo insmod eda_led.ko\nsudo dtoverlay eda-led.dtbo\necho 1 > /dev/eda_led\nsudo dtoverlay -r eda-led\ndmesg -t | tail -1\nls /dev/eda_led\nsudo rmmod eda_led\nlsmod", out: "eda_led eda-led: removed\nls: cannot access '/dev/eda_led': No such file or directory\nModule                  Size  Used by\ni2c_dev                16384  0", note: "remove() ran when the node vanished; the pin was released (the LED goes out). Then rmmod unloaded the driver." },
          { title: "The full character device API (for reference)", cmd: "static dev_t devno;\nstatic struct cdev my_cdev;\nstatic struct class *my_class;\n\nalloc_chrdev_region(&devno, 0, 1, \"mydev\");      /* get a major/minor */\ncdev_init(&my_cdev, &my_fops);\ncdev_add(&my_cdev, devno, 1);                    /* connect the fops */\nmy_class = class_create(\"mydev\");\ndevice_create(my_class, NULL, devno, NULL, \"mydev0\");  /* udev makes /dev/mydev0 */", out: "(in init or probe; the exit/remove path calls device_destroy, class_destroy, cdev_del and unregister_chrdev_region in reverse order)", note: "What misc_register does for you in one call. Interviewers often ask for these steps.", check: false },
        ],
      },
    ],
    tasks: [
      { text: "Build the driver in ~/drivers/eda_led.", hint: "cd ~/drivers/eda_led   then   make", done: (sh) => did(sh, "kbuild:eda_led") },
      { text: "Load the driver and the overlay (either order) so probe() runs.", hint: "sudo insmod eda_led.ko   then   dtc -@ -I dts -O dtb -o eda-led.dtbo eda-led-overlay.dts   then   sudo dtoverlay eda-led.dtbo   then   dmesg | tail -2", done: (sh) => kernelState(sh.sys).bound.includes("eda-led") },
      { text: "Switch the LED on through your driver.", hint: "echo 1 > /dev/eda_led", done: (sh) => ran(sh, /^echo\s+1\s*>\s*\/dev\/eda_led/) },
      { text: "Read the LED state back from the driver.", hint: "cat /dev/eda_led", done: (sh) => ran(sh, /^cat\s+\/dev\/eda_led/) },
      {
        text: "Add a feature: make echo t > /dev/eda_led toggle the LED. Open eda_led.c, replace it with the code below (only eda_led_write changed), rebuild, reload the driver, and try it.",
        hint: "nano eda_led.c   then   make   then   sudo dtoverlay -r eda-led   then   sudo rmmod eda_led   then   sudo insmod eda_led.ko   then   sudo dtoverlay eda-led.dtbo   then   echo t > /dev/eda_led",
        code: TOGGLE_DRIVER,
        done: (sh) => ran(sh, /^echo\s+t\s*>\s*\/dev\/eda_led/) && sh.sys.dmesg.some((l) => /eda_led: LED (on|off)/.test(l)),
      },
      { text: "Clean up: remove the overlay, then unload the driver.", hint: "sudo dtoverlay -r eda-led   then   sudo rmmod eda_led", done: (sh) => did(sh, "dtoverlay-r") && did(sh, "rmmod:eda_led") },
    ],
    mistakes: [
      "compatible strings that differ by one character between the .dts and the driver. Nothing probes, nothing complains.",
      "Reading or writing the user's buffer directly instead of copy_from_user/copy_to_user. On a good day an oops; on a bad day a security hole.",
      "write() returning 0. The program assumes nothing was written and calls write again, forever. Return count.",
      "read() that never returns 0, so cat never stops. Track *ppos, or use simple_read_from_buffer.",
      "Hard-coding pin numbers in C (gpio_request(17)). Take them from the device tree with devm_gpiod_get.",
      "Taking resources in probe without devm_ and forgetting one on an error path: the next load fails with -EBUSY.",
      "Exporting the pin in /sys/class/gpio for testing and forgetting to unexport it: the driver's probe gets -EBUSY.",
    ],
    quickRef: [
      ["Code", "What it's for"],
      ["static const struct of_device_id ids[] = { { .compatible = \"eda,led\" }, { } };", "which device tree nodes this driver handles"],
      ["module_platform_driver(drv);", "register the driver at insmod, unregister at rmmod"],
      ["devm_gpiod_get(&pdev->dev, \"led\", GPIOD_OUT_LOW)", "take the pin from the led-gpios property"],
      ["gpiod_set_value(led, 1)", "drive it (the active-low flag from the DT is handled for you)"],
      ["misc_register(&misc)", "create /dev/NAME, major 10"],
      ["copy_from_user(&c, buf, 1)", "safely take bytes from the program"],
      ["simple_read_from_buffer(buf, count, ppos, msg, len)", "give text to the program and stop at the end"],
      ["return -EINVAL; / return count;", "reject bad input / say how much you used"],
      ["dev_info(&pdev->dev, \"...\")", "a log line prefixed with the driver and device"],
    ],
    troubleshoot: [
      { error: "The driver loads, the node exists, but no /dev file and no probe message", why: "compatible doesn't match, or the node's status isn't \"okay\".", fix: "cat /proc/device-tree/eda-led/compatible; echo  and compare with the of_device_id table." },
      { error: "eda_led eda-led: probe with driver eda_led failed with error -2", why: "ENOENT: something probe asked for isn't in the device tree, usually the led-gpios property (name must be <con_id>-gpios).", fix: "Check the property name in the overlay." },
      { error: "probe with driver eda_led failed with error -16", why: "EBUSY: the GPIO is already taken, by /sys/class/gpio or another driver.", fix: "echo 17 > /sys/class/gpio/unexport, then reload the overlay." },
      { error: "bash: /dev/eda_led: Permission denied", why: "The device file is root's, mode 0600.", fix: "Set .mode = 0666 in the miscdevice, use a udev rule, or echo 1 | sudo tee /dev/eda_led." },
      { error: "echo: write error: Invalid argument", why: "The driver's write() returned -EINVAL: it rejected what you wrote.", fix: "Write what the driver accepts (0 or 1 here)." },
      { error: "Unable to handle kernel access to user memory ... Internal error: Oops", why: "Kernel code touched the user's buffer directly.", fix: "Use copy_from_user / copy_to_user." },
    ],
    jetson: {
      notes: [
        "The same driver works on the Jetson Orin Nano once its node is in the device tree: build it with the board's headers, add the node through a .dtbo listed in /boot/extlinux/extlinux.conf, reboot, and insmod.",
        "In the Jetson's device tree, GPIOs are written with NVIDIA's macros, for example <&gpio TEGRA234_MAIN_GPIO(Q, 5) GPIO_ACTIVE_HIGH>. Use gpioinfo and the developer kit's pinout to find the line for a header pin.",
      ],
      cmds: "make -C /lib/modules/$(uname -r)/build M=$(pwd) modules\nsudo insmod eda_led.ko\ndmesg | tail\necho 1 | sudo tee /dev/eda_led",
    },
    interview: [
      { q: "Walk me through what happens when a platform driver is loaded.", a: "module_platform_driver registers the platform_driver with the driver core. The core walks the platform devices (created from device tree nodes) and compares each node's compatible with the driver's of_match_table. For each match it calls probe() with the device; probe gets resources (registers via devm_ioremap_resource, GPIOs via devm_gpiod_get, IRQs), initialises the hardware and registers an interface (char device, input device, sysfs). Returning an error leaves the device unbound." },
      { q: "Why use copy_from_user instead of dereferencing the pointer?", a: "The pointer is a user-space address: it may be invalid, paged out, or point into kernel memory on purpose. copy_from_user checks the range belongs to user space, handles page faults safely and returns how many bytes couldn't be copied. Direct access is a security hole, and with PAN/SMAP the CPU traps it outright." },
      { q: "What is the difference between devm_ and plain resource functions?", a: "devm_ (device-managed) resources are recorded against the struct device and released automatically, in reverse order, when probe fails or the device is unbound. It removes most cleanup code and the leaks that come with forgotten error paths." },
      { q: "Explain major and minor numbers.", a: "Every device file has a dev_t made of a major number, which selects the driver (10 for misc, 4 for tty), and a minor number, which the driver uses to tell its devices apart. They're allocated with alloc_chrdev_region (or by misc_register) and shown by ls -l in place of the size." },
      { q: "What should read() return, and what is *ppos for?", a: "The number of bytes copied to the user, 0 at end of file, or a negative errno. *ppos is the file position: the driver reads it to know where to continue and advances it by the bytes returned. A read that never returns 0 makes cat loop forever." },
      { q: "GPIO descriptor API vs legacy integer API?", a: "The descriptor API (gpiod_*) takes pins from the device tree by function name (led-gpios), handles active-low flags, and keeps pin numbers out of C. The legacy integer API (gpio_request(17)) uses global numbers that change between boards and kernels; it's deprecated for new code." },
    ],
  },
];

// ------------------------------------------------------------------ 27: the button, with an interrupt

const B_SETUP = "cd drivers/eda_button\nmake >/dev/null\nsudo insmod eda_button.ko\ndtc -@ -I dts -O dtb -o eda-button.dtbo eda-button-overlay.dts\nsudo dtoverlay eda-button.dtbo";

const DEBOUNCE_IRQ = `static unsigned long last;              /* jiffies at the last real press */

static irqreturn_t eda_button_irq(int irq, void *dev_id)
{
    /* A contact bounces for a few ms: ignore edges within 50 ms of the last press */
    if (time_before(jiffies, last + msecs_to_jiffies(50)))
        return IRQ_HANDLED;
    last = jiffies;

    presses++;
    event = 1;
    wake_up_interruptible(&btn_wq);
    return IRQ_HANDLED;
}`;

/** The whole driver with software debounce, for the task's Copy button. */
const DEBOUNCE_DRIVER = (() => {
  const a = EDA_BUTTON_C.indexOf("/* Top half:");
  const b = EDA_BUTTON_C.indexOf("/* cat /dev/eda_button");
  return EDA_BUTTON_C.slice(0, a) + "/* Top half: runs in interrupt context on every falling edge. Short, never sleeps. */\n" + DEBOUNCE_IRQ + "\n\n" + EDA_BUTTON_C.slice(b);
})();

DRIVER_LESSONS.push({
  slug: "button-irq",
  track: "Kernel and drivers",
  hardware: true,
  title: "27. An interrupt-driven button driver",
  goal: "Write a driver that gets an interrupt every time the button is pressed, counts the presses in the handler, and lets a program sleep in read() until the next press. Then deal with the problem every real button has: contact bounce.",
  why: "Almost every driver handles interrupts: a sensor saying data is ready, a UART receiving a byte, a network card with a packet. Top half vs bottom half, what you may not do in interrupt context, wait queues and threaded IRQs are among the most asked embedded Linux interview questions.",
  terms: [
    { term: "Interrupt (IRQ)", meaning: "A signal from hardware that makes the CPU stop what it's doing and run a handler right away. Each source has a number: the button here is IRQ 45." },
    { term: "Polling", meaning: "Asking the hardware again and again \"anything new?\". Simple, but it wastes CPU and can miss short events." },
    { term: "Interrupt handler (top half)", meaning: "Your function the kernel calls when the IRQ fires. It runs in interrupt context: it must be quick and must never sleep." },
    { term: "Interrupt context", meaning: "Code running because of an interrupt, not on behalf of a process. There's no process to put to sleep, so anything that can wait (msleep, mutex_lock, copy_to_user) is forbidden." },
    { term: "Bottom half", meaning: "The slower part of the work, moved out of the handler to run a little later where sleeping is allowed: a threaded IRQ, a workqueue, a tasklet or a softirq." },
    { term: "Threaded IRQ", meaning: "request_threaded_irq(): the kernel runs your handler in its own real-time kernel thread (irq/45-NAME), where it may sleep." },
    { term: "gpiod_to_irq()", meaning: "Asks the GPIO controller which IRQ number belongs to a GPIO pin." },
    { term: "Edge trigger", meaning: "Fire on a change: IRQF_TRIGGER_FALLING (high to low), _RISING (low to high), or both. Level triggers fire while the line is high or low." },
    { term: "Wait queue", meaning: "A list of sleeping processes waiting for something. wait_event_interruptible() puts the caller to sleep; wake_up_interruptible() wakes them." },
    { term: "-ERESTARTSYS", meaning: "What a sleeping read() returns when a signal (Ctrl+C) wakes it, so the kernel can deliver the signal." },
    { term: "Contact bounce", meaning: "A mechanical button doesn't switch cleanly: for a few milliseconds the contacts touch and separate several times, so one press gives several edges." },
    { term: "jiffies", meaning: "The kernel's tick counter, HZ times a second (250 here: one jiffy is 4 ms). Used for simple timing like debouncing." },
  ],
  concepts: [
    {
      title: "Polling vs interrupts",
      layer: "hardware",
      body: [
        "In lesson 9 the button script read /sys/class/gpio/gpio27/value in a loop. That's polling: the CPU keeps asking, and a press shorter than the loop's sleep is missed.",
        "With an interrupt the hardware does the watching. The GPIO controller sees the pin fall, raises IRQ 45, and the CPU runs your handler within microseconds, whatever else it was doing. In between, nothing uses the CPU at all.",
        "It's the same idea as EXTI on the STM32 (lessons in the STM32 track): there EXTI15_10_IRQHandler runs on a pin edge. In Linux the kernel owns the interrupt controller, and your driver asks for an IRQ with request_irq().",
        "~/drivers/eda_button has the driver (eda_button.c) and its overlay. The overlay says the button is on GPIO 27, active low: pressed pulls the line to ground.",
      ],
      table: [
        ["", "Polling (lesson 9 script)", "Interrupt (this driver)"],
        ["Who watches the pin", "your loop, again and again", "the GPIO controller hardware"],
        ["CPU use while waiting", "some, every loop", "none: the reader sleeps"],
        ["Reaction time", "up to the loop's sleep", "microseconds"],
        ["Short presses", "can be missed", "always seen"],
      ],
      examples: [
        { title: "Load the driver and find its IRQ", cmd: `${B_SETUP}\ndmesg -t | tail -1\ngrep eda_button /proc/interrupts`, out: "eda_button eda-button: ready on IRQ 45: cat /dev/eda_button\n 45:          3          0  pinctrl  27 Edge      eda_button", note: "gpiod_to_irq() gave IRQ 45, and /proc/interrupts now names it eda_button. The 3 is how often it has fired so far (from before the driver took it over)." },
        { title: "The driver's key lines", cmd: "cd drivers/eda_button\ngrep -n 'gpiod_to_irq\\|request_irq\\|IRQF_\\|wake_up\\|wait_event' eda_button.c", out: "29:    wake_up_interruptible(&btn_wq);      /* wake whoever sleeps in read() */\n40:    if (wait_event_interruptible(btn_wq, event))\n70:    irq = gpiod_to_irq(btn);             /* the GPIO controller's IRQ for this pin */\n74:    ret = devm_request_irq(&pdev->dev, irq, eda_button_irq,\n75:                           IRQF_TRIGGER_FALLING, \"eda_button\", NULL);", note: "Four calls do all the interrupt work: find the IRQ, request it (falling edge), wake readers from the handler, sleep in read()." },
      ],
    },
    {
      title: "The top half: the interrupt handler",
      layer: "kernel",
      body: [
        "eda_button_irq() is called with the IRQ number and the dev_id you gave request_irq(). It counts the press, sets event = 1, wakes the readers, and returns IRQ_HANDLED. Return IRQ_NONE if the interrupt wasn't from your device: on a shared line (IRQF_SHARED) that lets the kernel try the next handler.",
        "The handler runs in interrupt context. Other interrupts on this CPU may be blocked while it runs, and there is no process behind it that could be put to sleep. So: keep it to a few lines, and never call anything that can sleep or wait: msleep(), mutex_lock(), copy_to_user(), kmalloc(GFP_KERNEL). The kernel checks this and prints a BUG.",
        "devm_request_irq() frees the IRQ automatically when the device goes away. With plain request_irq() you must call free_irq() in remove() or exit; if you forget, the handler's code is unloaded while the IRQ still points at it, and the next press crashes the kernel.",
      ],
      examples: [
        { title: "Sleeping in the handler: a BUG", cmd: "cd drivers/eda_button\nsed -i 's/    presses[+][+];/    msleep(10);\\n    presses++;/' eda_button.c\ncd ~\n" + B_SETUP + "\ncd ~\necho 'now press the button once'", out: "now press the button once", note: "Press the button in the panel, then run dmesg | tail -12. You'll see \"BUG: sleeping function called from invalid context ... in_atomic(): 1\" and a call trace through msleep and eda_button_irq. Remove the msleep." },
        { title: "request_irq without free_irq", cmd: "cd drivers/eda_button\nsed -i 's/devm_request_irq(&pdev->dev, irq,/request_irq(irq,/' eda_button.c\ncd ~\n" + B_SETUP + "\nsudo rmmod eda_button\ndmesg -t | tail -1", out: "WARNING: eda_button was unloaded with IRQ 45 still requested. Its handler is gone, so the next interrupt would crash the kernel. Call free_irq(45, ...) in the exit function, or use devm_request_irq().", note: "The simulator warns you; a real kernel doesn't, it just crashes on the next interrupt. Use devm_request_irq(), or call free_irq(irq, NULL) in remove()." },
      ],
    },
    {
      title: "Sleeping in read(): wait queues",
      layer: "syscall",
      body: [
        "cat /dev/eda_button calls read(). There's nothing to report until someone presses the button, so the driver puts cat to sleep: wait_event_interruptible(btn_wq, event) checks event, and if it's 0, adds the process to the btn_wq wait queue and sleeps (state S in ps). It uses no CPU while it waits.",
        "When the button is pressed, the handler sets event = 1 and calls wake_up_interruptible(&btn_wq). The kernel wakes cat, wait_event_interruptible checks event again (now 1) and returns 0. read() clears event, copies \"pressed N\" to the user and returns its length. cat prints it and calls read() again, which sleeps until the next press.",
        "Press Ctrl+C while cat sleeps: the signal wakes it early, wait_event_interruptible returns non-zero, and read() returns -ERESTARTSYS so the kernel can deliver the signal. With plain wait_event() (no _interruptible) signals are ignored and the process can't be killed: it's stuck in state D.",
        "This read() never returns 0, on purpose: it's a stream of events, like /dev/input/event0 or a serial port, not a file with an end.",
      ],
      examples: [
        { title: "Wait for presses", cmd: "cat /dev/eda_button\n(press the button three times, then Ctrl+C)", out: "pressed 2\npressed 4\npressed 6\n^C", note: "Each press wakes cat and prints a line. Why 2, 4, 6 and not 1, 2, 3? The next section explains: the button bounces.", check: false },
        { title: "Who is sleeping, and where", cmd: "cat /dev/eda_button &\nps -o pid,stat,wchan:20,comm | grep cat", out: "1360 S    eda_button_read      cat", note: "On a real board: state S (sleeping) and the wait channel is your read function. It uses no CPU until the next press.", check: false },
        { title: "wait_event without _interruptible", cmd: "cat /dev/eda_button   (with wait_event(btn_wq, event) in read)\n(press Ctrl+C)", out: "(cat can't be stopped: the driver sleeps with wait_event(), which ignores signals. Use wait_event_interruptible() and return -ERESTARTSYS. On a real board this process is now stuck in state D.)", note: "Uninterruptible sleep is for very short waits on hardware. For a user waiting on a button, always use the interruptible version.", check: false },
      ],
    },
    {
      title: "Contact bounce, and two ways to debounce",
      layer: "hardware",
      body: [
        "Every press counts twice. Real button contacts bounce: for 1 to 10 ms they touch, separate and touch again, so one press gives a falling edge, a rising edge and another falling edge. With IRQF_TRIGGER_FALLING that's two interrupts. The simulator models this, like a real board would.",
        "Hardware debounce: some GPIO controllers can filter edges themselves. gpiod_set_debounce(btn, 20000) asks for 20 ms (20000 µs). It returns an error if the controller can't, so check it.",
        "Software debounce: in the handler, ignore edges that come too soon after the last accepted one. jiffies counts kernel ticks; time_before(jiffies, last + msecs_to_jiffies(50)) is true for 50 ms after the last press. Always compare jiffies with time_before/time_after, never with <, because jiffies wraps around.",
      ],
      examples: [
        { title: "Count the interrupts for one press", cmd: `${B_SETUP}\n(press the button once)\ngrep eda_button /proc/interrupts`, out: " 45:          5          0  pinctrl  27 Edge      eda_button", note: "From 3 to 5: two falling edges for one press. The first was the press, the second a bounce.", check: false },
        { title: "Hardware debounce", cmd: "cd drivers/eda_button\nsed -i 's/    irq = gpiod_to_irq(btn);/    gpiod_set_debounce(btn, 20000);\\n    irq = gpiod_to_irq(btn);/' eda_button.c\ncd ~\n" + B_SETUP + "\ncat /dev/eda_button\n(press three times, then Ctrl+C)", out: "pressed 1\npressed 2\npressed 3\n^C", note: "The controller now filters the bounces, so there's one interrupt per press.", check: false },
        { title: "Software debounce in the handler", cmd: DEBOUNCE_IRQ, out: "(one accepted press per 50 ms; bounces still interrupt, but are ignored)", note: "/proc/interrupts still counts every edge (the hardware still interrupts), but presses only goes up once per press.", check: false },
      ],
    },
    {
      title: "Bottom halves: threaded IRQs and workqueues",
      layer: "kernel",
      body: [
        "Some work can't be done in the handler: reading an I2C sensor sleeps while the bus transfers. The answer is to split the work: a tiny top half that acknowledges the hardware, and a bottom half that runs a little later in a context that may sleep.",
        "The modern way is a threaded IRQ: devm_request_threaded_irq(dev, irq, NULL, thread_fn, IRQF_TRIGGER_FALLING | IRQF_ONESHOT, name, dev_id). The kernel creates a real-time thread irq/45-NAME and runs thread_fn there. IRQF_ONESHOT keeps the line masked until the thread finishes; without it, a level interrupt would fire again forever, so the kernel refuses a NULL top half without ONESHOT.",
        "Other bottom halves you'll meet: a workqueue (schedule_work(), runs in a kernel worker thread, may sleep), a tasklet or softirq (runs soon after the interrupt, may not sleep; tasklets are being phased out), and timers.",
      ],
      table: [
        ["Mechanism", "Context", "May sleep?", "Typical use"],
        ["Hard handler (top half)", "interrupt", "no", "acknowledge the device, record the event"],
        ["Threaded IRQ", "kernel thread irq/N-name", "yes", "I2C/SPI devices: read the data"],
        ["Workqueue", "kernel worker thread", "yes", "longer jobs, can be delayed"],
        ["Tasklet / softirq", "softirq", "no", "networking, fast deferred work"],
      ],
      examples: [
        { title: "Threaded, but forgot IRQF_ONESHOT", cmd: "cd drivers/eda_button\nsed -i 's/devm_request_irq(&pdev->dev, irq, eda_button_irq,/devm_request_threaded_irq(\\&pdev->dev, irq, NULL, eda_button_irq,/' eda_button.c\ncd ~\n" + B_SETUP + "\ndmesg -t | tail -3", out: "genirq: Threaded irq requested with handler=NULL and !ONESHOT for eda_button (irq 45)\neda_button eda-button: can't get IRQ 45\neda_button eda-button: probe with driver eda_button failed with error -22", note: "-22 is EINVAL. Add IRQF_ONESHOT to the flags." },
        { title: "A threaded handler, done right", cmd: "cd drivers/eda_button\nsed -i 's/devm_request_irq(&pdev->dev, irq, eda_button_irq,/devm_request_threaded_irq(\\&pdev->dev, irq, NULL, eda_button_irq,/; s/IRQF_TRIGGER_FALLING,/IRQF_TRIGGER_FALLING | IRQF_ONESHOT,/' eda_button.c\ncd ~\n" + B_SETUP + "\ndmesg -t | tail -1\nps aux | grep 'irq/45-eda'", out: "eda_button eda-button: ready on IRQ 45: cat /dev/eda_button\nroot       161  0.0  0.0 S    [irq/45-eda_button]", note: "Now the handler runs in the thread irq/45-eda_button and may sleep (msleep would be fine here). ps shows it like any process." },
      ],
    },
    {
      title: "In real products: gpio-keys and the input subsystem",
      layer: "user",
      body: [
        "For a plain button you wouldn't write this driver: the kernel's gpio-keys driver does it, debounce included, and reports presses as key events on /dev/input/eventN, which every GUI and evtest understands. You only add a device tree node.",
        "Writing eda_button is how you learn the pattern every interrupt-driven driver uses: get the IRQ from the device tree, request it in probe, do the minimum in the handler, defer the rest, and wake up user space through a wait queue (or poll(), or the input or IIO subsystems).",
      ],
      examples: [
        { title: "The same button with gpio-keys (device tree only)", cmd: "buttons {\n\tcompatible = \"gpio-keys\";\n\tuser-button {\n\t\tlabel = \"User button\";\n\t\tgpios = <&gpio 27 GPIO_ACTIVE_LOW>;\n\t\tlinux,code = <KEY_ENTER>;\n\t\tdebounce-interval = <20>;\n\t};\n};", out: "(after a reboot: evtest /dev/input/event0 shows EV_KEY KEY_ENTER 1 / 0 for press and release)", note: "No C code at all. Know both: interviewers like to hear that you'd reuse gpio-keys in a product, and could write the driver yourself.", check: false },
      ],
    },
  ],
  tasks: [
    { text: "Build the button driver in ~/drivers/eda_button.", hint: "cd ~/drivers/eda_button   then   make", done: (sh) => did(sh, "kbuild:eda_button") },
    { text: "Load the driver and its overlay, then find its IRQ in /proc/interrupts.", hint: "sudo insmod eda_button.ko   then   dtc -@ -I dts -O dtb -o eda-button.dtbo eda-button-overlay.dts   then   sudo dtoverlay eda-button.dtbo   then   grep eda_button /proc/interrupts", done: (sh) => kernelState(sh.sys).bound.includes("eda-button") && ran(sh, /\/proc\/interrupts/) },
    { text: "Run cat /dev/eda_button, press the button in the panel a few times, then press Ctrl+C. Each press prints a line.", hint: "cat /dev/eda_button   then   press the button in the panel   then   press Ctrl+C", done: (sh) => ran(sh, /^cat\s+\/dev\/eda_button/, true) && sh.sys.irqName === "eda_button" && sh.sys.irqCount > 3 },
    {
      text: "The count goes up by 2 per press: the button bounces. Replace eda_button.c with the version below (software debounce with jiffies), rebuild, reload, and check that each press now counts once.",
      hint: "nano eda_button.c   then   make   then   sudo dtoverlay -r eda-button   then   sudo rmmod eda_button   then   sudo insmod eda_button.ko   then   sudo dtoverlay eda-button.dtbo   then   cat /dev/eda_button   then   press the button in the panel   then   press Ctrl+C",
      code: DEBOUNCE_DRIVER,
      done: (sh) => /time_before|gpiod_set_debounce/.test(kernelState(sh.sys).source("eda_button")) && kernelState(sh.sys).bound.includes("eda-button") && ran(sh, /^cat\s+\/dev\/eda_button/, true),
    },
    { text: "Clean up: remove the overlay, then unload the driver.", hint: "sudo dtoverlay -r eda-button   then   sudo rmmod eda_button", done: (sh) => did(sh, "rmmod:eda_button") && !kernelState(sh.sys).irqs.some((i) => i.irq === 45) },
  ],
  mistakes: [
    "Sleeping in the interrupt handler: msleep, mutex_lock, copy_to_user or kmalloc(GFP_KERNEL). Move that work to a threaded IRQ or a workqueue.",
    "request_irq() without free_irq() on every exit path. Use devm_request_irq().",
    "Forgetting IRQF_ONESHOT on a threaded IRQ with no top half: the request fails with -EINVAL.",
    "Not handling bounce: one press counts several times.",
    "Comparing jiffies with < or >. It wraps around; use time_before() and time_after().",
    "wait_event() instead of wait_event_interruptible() for a user waiting: Ctrl+C can't stop the program.",
    "Not resetting the event flag after reporting it, so read() never sleeps again and cat floods the screen.",
    "Sharing a variable between the handler and read() on a multi-core CPU without thinking about it. Here a simple int is fine; for more, use a spinlock (spin_lock_irqsave) or atomic_t.",
  ],
  quickRef: [
    ["Code", "What it's for"],
    ["irq = gpiod_to_irq(btn);", "the IRQ number of a GPIO pin"],
    ["devm_request_irq(dev, irq, handler, IRQF_TRIGGER_FALLING, \"name\", dev_id)", "call handler on every falling edge; freed automatically"],
    ["static irqreturn_t handler(int irq, void *dev_id) { ...; return IRQ_HANDLED; }", "the top half: short, never sleeps"],
    ["devm_request_threaded_irq(dev, irq, NULL, thread_fn, flags | IRQF_ONESHOT, ...)", "run the handler in a kernel thread, where it may sleep"],
    ["static DECLARE_WAIT_QUEUE_HEAD(wq);", "a wait queue"],
    ["if (wait_event_interruptible(wq, cond)) return -ERESTARTSYS;", "sleep until cond is true (or Ctrl+C)"],
    ["wake_up_interruptible(&wq);", "wake the sleepers so they re-check cond"],
    ["gpiod_set_debounce(btn, 20000)", "hardware debounce, 20 ms (if the controller supports it)"],
    ["time_before(jiffies, last + msecs_to_jiffies(50))", "software debounce: true for 50 ms after last"],
    ["cat /proc/interrupts", "how often each IRQ fired, per CPU"],
  ],
  troubleshoot: [
    { error: "BUG: sleeping function called from invalid context ... in_atomic(): 1", why: "Something in the interrupt handler can sleep (msleep, mutex_lock, copy_to_user, GFP_KERNEL allocation).", fix: "Move it to a threaded IRQ or workqueue. In the handler, only record the event and wake someone." },
    { error: "genirq: Threaded irq requested with handler=NULL and !ONESHOT", why: "A threaded IRQ with no top half must keep the line masked until the thread runs.", fix: "Add IRQF_ONESHOT to the flags." },
    { error: "genirq: Flags mismatch irq 45", why: "Another driver already has this IRQ, and not both used IRQF_SHARED.", fix: "Find it in /proc/interrupts. Unload it, or make both share the line (and return IRQ_NONE when it isn't yours)." },
    { error: "Every press counts two or three times", why: "Contact bounce.", fix: "gpiod_set_debounce(), or ignore edges within ~20-50 ms using jiffies." },
    { error: "cat /dev/eda_button prints nothing", why: "Nobody pressed the button yet (it's sleeping, as it should), or the IRQ trigger doesn't match the wiring (RISING for an active-low button fires on release).", fix: "Press the button. Check the trigger flag and /proc/interrupts: does the count go up?" },
    { error: "cat floods the screen with lines", why: "read() doesn't actually wait: the condition is always true because event is never reset.", fix: "Set event = 0 after wait_event_interruptible returns." },
    { error: "Kernel panic after rmmod, on the next press", why: "request_irq() without free_irq(): the IRQ still points at the unloaded handler.", fix: "free_irq() in exit/remove, or devm_request_irq()." },
  ],
  jetson: {
    notes: [
      "On the Jetson Orin Nano, wire a button between a 40-pin header GPIO and GND. Find the line with gpioinfo, and use NVIDIA's macro in the overlay, for example button-gpios = <&gpio TEGRA234_MAIN_GPIO(Q, 5) GPIO_ACTIVE_LOW>;  and enable the pin's pull-up (in the pinmux, or with an external 10 kΩ resistor to 3.3 V).",
      "The Tegra GPIO controller supports hardware debounce, so gpiod_set_debounce() works there. Watch the interrupt with: watch -n0.5 grep eda_button /proc/interrupts",
    ],
    cmds: "make -C /lib/modules/$(uname -r)/build M=$(pwd) modules\nsudo insmod eda_button.ko\ndmesg | tail\ngrep eda_button /proc/interrupts\ncat /dev/eda_button",
  },
  interview: [
    { q: "What can't you do in an interrupt handler, and why?", a: "Anything that can sleep: msleep, mutex_lock, wait_event, copy_to/from_user (may page-fault), kmalloc(GFP_KERNEL). Interrupt context has no process to put to sleep and may run with interrupts disabled, so sleeping would deadlock or crash. Use spinlocks, GFP_ATOMIC, and defer slow work to a bottom half." },
    { q: "What are top and bottom halves?", a: "The top half is the interrupt handler: it runs immediately, acknowledges the device and records the event. The bottom half does the rest later, in a context chosen for it: a threaded IRQ or workqueue (may sleep) or a softirq/tasklet (fast, may not sleep). This keeps interrupt latency low for everyone." },
    { q: "Threaded IRQ vs workqueue?", a: "A threaded IRQ has a dedicated real-time thread per IRQ and, with IRQF_ONESHOT, keeps the line masked until the thread finishes: ideal for I2C/SPI devices behind an interrupt. A workqueue is shared, general deferred work that can also be delayed or scheduled from anywhere." },
    { q: "How does a blocking read work in a driver?", a: "read() calls wait_event_interruptible(wq, condition), which sleeps the process on a wait queue until the condition is true. The interrupt handler sets the condition and calls wake_up_interruptible(&wq). If a signal arrives, wait_event_interruptible returns -ERESTARTSYS and read returns it, so the signal can be handled." },
    { q: "What is IRQF_SHARED and what must the handler do?", a: "Several devices can share one IRQ line if all request it with IRQF_SHARED and a unique dev_id. Each handler must check its own device's status register and return IRQ_NONE if the interrupt wasn't its, so the kernel calls the next one (and can detect a stuck line)." },
    { q: "How do you debounce a button in a driver?", a: "Hardware debounce via gpiod_set_debounce() if the GPIO controller supports it, otherwise in software: ignore edges within a few tens of ms of the last accepted one using jiffies and time_before(), or start a timer on the first edge and read the level when it expires. In a product, use gpio-keys with debounce-interval." },
    { q: "Edge vs level triggered interrupts?", a: "Edge-triggered fires once on a transition (rising/falling); if you miss it, it's gone. Level-triggered fires as long as the line is active, so the handler must clear the cause in the device or it fires again immediately; that's why threaded level IRQs need IRQF_ONESHOT." },
  ],
});

// ------------------------------------------------------------------ 28: sysfs attributes and ioctl

const K_SETUP = "cd drivers/eda_blink\nmake >/dev/null\nsudo insmod eda_blink.ko\ndtc -@ -I dts -O dtb -o eda-blink.dtbo eda-blink-overlay.dts\nsudo dtoverlay eda-blink.dtbo";
const ATTR = "/sys/bus/platform/devices/eda-blink";

DRIVER_LESSONS.push({
  slug: "sysfs-ioctl",
  track: "Kernel and drivers",
  hardware: true,
  title: "28. Controlling a driver: sysfs and ioctl",
  goal: "Write a driver that blinks the LED with a kernel timer, then control it from user space in the two standard ways: sysfs files you can cat and echo, and ioctl() commands sent from a C program.",
  why: "Every real driver needs settings: a sample rate, a mode, a threshold. Choosing between sysfs and ioctl, getting the show/store and ioctl number rules right, and using kernel timers safely come up in almost every embedded Linux interview and code review.",
  terms: [
    { term: "sysfs", meaning: "The /sys file system. The kernel shows devices, drivers and their settings there as small text files, one value per file." },
    { term: "Attribute", meaning: "One file in a device's sysfs folder. Reading it calls the driver's show() function, writing it calls store()." },
    { term: "DEVICE_ATTR_RW(name)", meaning: "Declares an attribute called name, mode 0644, using the functions name_show() and name_store(). _RO and _WO make read-only and write-only ones." },
    { term: "sysfs_emit()", meaning: "The safe way for show() to write its text into the page-sized buffer sysfs gives it." },
    { term: ".dev_groups", meaning: "A list of attribute groups in the driver. The driver core creates the files after probe() succeeds and removes them on unbind, so you can't forget." },
    { term: "ioctl()", meaning: "\"Input/output control\": a system call that sends a numbered command, and optionally a pointer to data, to a device. For things that aren't plain reads and writes." },
    { term: "_IOW / _IOR / _IO", meaning: "Macros that build an ioctl command number from a direction (write to the driver, read from it, or none), a magic type byte, a command number and the data size." },
    { term: "unlocked_ioctl", meaning: "The file_operations entry the kernel calls for ioctl(). It gets the command number and the user's pointer as an unsigned long." },
    { term: "Kernel timer", meaning: "struct timer_list: runs a function once, at a time measured in jiffies. Re-arm it in the function with mod_timer() to repeat." },
    { term: "Softirq context", meaning: "Where timer functions run: right after an interrupt, not in a process. Like a hard interrupt handler, it must not sleep." },
    { term: "-ENOTTY", meaning: "\"Inappropriate ioctl for device\": what a driver returns for a command number it doesn't know." },
  ],
  concepts: [
    {
      title: "Three ways to talk to a driver",
      layer: "user",
      body: [
        "In lessons 26 and 27 programs used read() and write() on /dev files. That's right for data: bytes to send, events to wait for. Settings need something else.",
        "sysfs files are for simple values a person or a shell script can use: cat to read, echo to set, one value per file. ioctl() is for programs: numbered commands that can carry an int or a whole struct, or no data at all.",
        "This lesson's driver, eda_blink, blinks the LED on GPIO 17 with a kernel timer. Its period can be read and set both ways: through /sys/bus/platform/devices/eda-blink/blink_ms, and with the EDA_BLINK_SET_PERIOD ioctl on /dev/eda_blink. Both change the same variable in the driver.",
      ],
      table: [
        ["", "read/write on /dev", "sysfs attribute", "ioctl"],
        ["Best for", "streams of data, events", "one setting or status value", "commands, several values at once"],
        ["Used from", "programs, cat/echo", "shell scripts, udev rules, people", "C programs"],
        ["Data format", "bytes, your own format", "text, one value per file", "an int or struct, by pointer"],
        ["Kernel side", ".read / .write", "show() / store()", ".unlocked_ioctl with a switch"],
      ],
      examples: [
        { title: "Load the driver: the LED starts blinking", cmd: `${K_SETUP}\ndmesg -t | tail -1\nls ${ATTR}\ncat ${ATTR}/blink_ms\nls /dev/eda_blink`, out: "eda_blink eda-blink: blinking every 500 ms\nblink_ms  enabled\n500\n/dev/eda_blink", note: "Watch the LED in the panel: on for 500 ms, off for 500 ms. blink_ms and enabled are the driver's sysfs files; /dev/eda_blink is for ioctl." },
      ],
    },
    {
      title: "sysfs attributes: show() and store()",
      layer: "kernel",
      body: [
        "cat blink_ms calls blink_ms_show(dev, attr, buf). It writes the value as text into buf with sysfs_emit() and returns the length. Always end with a newline, and put one value in each file: that's the sysfs rule.",
        "echo 200 > blink_ms calls blink_ms_store(dev, attr, buf, count). buf holds the text that was written, \"200\\n\". kstrtoint() turns it into a number and refuses anything that isn't one. Check the range too, then return count to say you used all of it. Return -EINVAL for bad input: echo prints \"Invalid argument\".",
        "DEVICE_ATTR_RW(blink_ms) ties it together. It expects functions named exactly blink_ms_show and blink_ms_store, and gives the file mode 0644: everyone can read, only root can write. So as a normal user you write with sudo tee, because in sudo echo 200 > file the > is done by your own shell, not by sudo.",
      ],
      examples: [
        { title: "Writing needs root", cmd: `${K_SETUP}\necho 200 > ${ATTR}/blink_ms\necho 200 | sudo tee ${ATTR}/blink_ms\ncat ${ATTR}/blink_ms`, out: "bash: /sys/bus/platform/devices/eda-blink/blink_ms: Permission denied\n200\n200", note: "The first echo fails because the file is 0644 root. tee runs as root under sudo and writes it. The LED now blinks faster." },
        { title: "store() checks its input", cmd: `${K_SETUP}\necho fast | sudo tee ${ATTR}/blink_ms\necho 5 | sudo tee ${ATTR}/blink_ms\ncat ${ATTR}/blink_ms`, out: "tee: /sys/bus/platform/devices/eda-blink/blink_ms: Invalid argument\nfast\ntee: /sys/bus/platform/devices/eda-blink/blink_ms: Invalid argument\n5\n500", note: "kstrtoint rejects \"fast\", and 5 ms is outside the 20-5000 range, so store() returned -EINVAL both times. The value didn't change." },
        { title: "Switch blinking off and on", cmd: `${K_SETUP}\necho 0 | sudo tee ${ATTR}/enabled >/dev/null\ncat ${ATTR}/enabled\necho on | sudo tee ${ATTR}/enabled >/dev/null\ncat ${ATTR}/enabled`, out: "0\n1", note: "kstrtobool accepts 0/1, y/n and on/off. With 0 the timer is stopped and the LED goes out." },
      ],
    },
    {
      title: "Creating the files: .dev_groups",
      layer: "kernel",
      body: [
        "The attributes are collected in an array, eda_blink_attrs[], ending with NULL. ATTRIBUTE_GROUPS(eda_blink) turns that into eda_blink_groups, and the driver points .driver.dev_groups at it.",
        "The driver core then creates the files after probe() succeeds and removes them when the device goes away. You'll see older drivers call device_create_file() in probe() instead. It works, but the files appear after the kernel has already announced the device to user space (the uevent), so a udev rule that runs right away may not find them, and every error path in probe() has to remove them again.",
      ],
      examples: [
        { title: "The parts that make the files", cmd: "cd drivers/eda_blink\ngrep -n 'DEVICE_ATTR\\|ATTRIBUTE_GROUPS\\|dev_groups\\|dev_attr_' eda_blink.c", out: "64:static DEVICE_ATTR_RW(blink_ms);    /* mode 0644, calls blink_ms_show / blink_ms_store */\n85:static DEVICE_ATTR_RW(enabled);\n88:    &dev_attr_blink_ms.attr,\n89:    &dev_attr_enabled.attr,\n92:ATTRIBUTE_GROUPS(eda_blink);        /* makes eda_blink_groups for .dev_groups below */\n173:        .dev_groups     = eda_blink_groups,", note: "Two attributes, one array, one group, and one line in the driver struct." },
        { title: "Unbind the device: the files go with it", cmd: `${K_SETUP}\nsudo dtoverlay -r eda-blink\nls ${ATTR}`, out: "ls: cannot access '/sys/bus/platform/devices/eda-blink': No such file or directory", note: "Removing the overlay removed the device: remove() ran, and the device's whole sysfs folder, attributes included, went with it. Nothing to clean up by hand." },
      ],
    },
    {
      title: "Kernel timers: blinking without a thread",
      layer: "kernel",
      body: [
        "timer_setup(&blink_timer, eda_blink_tick, 0) tells the kernel which function the timer runs. mod_timer(&blink_timer, jiffies + msecs_to_jiffies(blink_ms)) arms it: run eda_blink_tick once, blink_ms from now. The tick flips the LED and arms the timer again, so it repeats.",
        "Timer functions run in softirq context, like an interrupt handler: no sleeping, no mutexes, no msleep(). gpiod_set_value() is fine because this GPIO controller doesn't sleep (a GPIO on an I2C expander would need gpiod_set_value_cansleep() and a workqueue instead).",
        "Before the module goes away the timer must be stopped and finished: timer_delete_sync() (called del_timer_sync() in kernels before 6.2) removes it and waits if it's running on another CPU right now. Forget it, and the kernel later jumps into code that is no longer there.",
      ],
      examples: [
        { title: "Forget to stop the timer", cmd: "cd drivers/eda_blink\nsed -i 's/    blink_stop();                   \\/\\* the timer/    \\/\\* the timer/' eda_blink.c\ncd ~\n" + K_SETUP + "\nsudo rmmod eda_blink\ndmesg -t | tail -1", out: "WARNING: eda_blink was unloaded with timer blink_timer still pending. When it expires the kernel jumps into eda_blink_tick(), which is gone: a crash. Call timer_delete_sync(&blink_timer) in remove() or the exit function.", note: "remove() no longer stops the timer. The simulator catches it; a real kernel would crash at the next tick, sometimes seconds later, which makes it hard to trace." },
      ],
    },
    {
      title: "ioctl: numbered commands",
      layer: "syscall",
      body: [
        "A program calls ioctl(fd, EDA_BLINK_SET_PERIOD, &ms). The kernel calls the driver's unlocked_ioctl function with that command number and the pointer, as an unsigned long. The driver switches on the number.",
        "Command numbers aren't just 1, 2, 3. _IOW('b', 1, int) packs four things into 32 bits: the direction (W: the program writes data to the driver), the size of the data (an int, 4 bytes), a \"magic\" type byte ('b') and the command number (1). The magic byte makes accidental collisions with other drivers unlikely, and tools like strace can decode the number. _IOR is for data coming back, _IO for commands with no data.",
        "The numbers live in a header both sides include, eda_blink_ioctl.h. The pointer is a user-space address, so the driver copies through it with copy_from_user() and copy_to_user(), exactly as in write() and read(). Unknown commands return -ENOTTY.",
      ],
      examples: [
        { title: "The shared header", cmd: "cd drivers/eda_blink\ngrep define eda_blink_ioctl.h", out: "#define EDA_BLINK_IOCTL_H\n#define EDA_BLINK_MAGIC       'b'                              /* this driver's \"type\" byte */\n#define EDA_BLINK_SET_PERIOD  _IOW(EDA_BLINK_MAGIC, 1, int)   /* user -> driver: ms per half blink */\n#define EDA_BLINK_GET_PERIOD  _IOR(EDA_BLINK_MAGIC, 2, int)   /* driver -> user */\n#define EDA_BLINK_STOP        _IO(EDA_BLINK_MAGIC, 3)         /* no data */", note: "The driver and blinkctl.c both #include this file, so they agree on the numbers." },
        { title: "Build blinkctl and use it", cmd: `${K_SETUP}\ngcc -o blinkctl blinkctl.c\n./blinkctl\n./blinkctl 150\ncat ${ATTR}/blink_ms`, out: "blink period: 500 ms\nblink period: 150 ms\n150", note: "The ioctl and the sysfs file change the same variable. No sudo needed: the misc device was registered with mode 0666." },
        { title: "The driver says no", cmd: `${K_SETUP}\ngcc -o blinkctl blinkctl.c\n./blinkctl 3\nsudo rmmod eda_blink\n./blinkctl`, out: "EDA_BLINK_SET_PERIOD: Invalid argument\nopen /dev/eda_blink: No such file or directory\n(Hint: /dev/eda_blink appears when the driver's probe() runs: load the driver and its overlay.)", note: "The driver returned -EINVAL for 3 ms, and perror() printed it. After rmmod there's no /dev/eda_blink, so open() fails." },
      ],
    },
    {
      title: "Which one should a driver use?",
      layer: "user",
      body: [
        "Use sysfs for simple settings and status that scripts and people use: a period, a mode, an enable switch, a firmware version. Most new interfaces in the kernel are sysfs.",
        "Use ioctl when a program needs commands with structured data, several values changed together atomically, or speed (one system call instead of open/write/close of a text file). Media (V4L2), sound (ALSA) and GPIO character devices all use ioctl.",
        "Others you'll meet: debugfs for debug-only files (no rules, may change any time), configfs for creating kernel objects from user space, and netlink for networking. And for common device types, don't invent anything: the LED, hwmon, IIO and input subsystems already define the sysfs files and tools, and the next lesson's sensor could plug into hwmon.",
      ],
      examples: [
        { title: "The kernel's own LED class does this already", cmd: "ls /sys/class/leds/led0\n(on a real board)", out: "brightness  device  max_brightness  power  subsystem  trigger  uevent", note: "A real product would use the LED subsystem (leds-gpio and the 'timer' trigger, delay_on/delay_off in sysfs). You wrote eda_blink to learn the pieces they're made of.", check: false },
      ],
    },
  ],
  tasks: [
    { text: "Build and load the blink driver and its overlay. Watch the LED blink in the panel.", hint: "cd ~/drivers/eda_blink   then   make   then   sudo insmod eda_blink.ko   then   dtc -@ -I dts -O dtb -o eda-blink.dtbo eda-blink-overlay.dts   then   sudo dtoverlay eda-blink.dtbo", done: (sh) => kernelState(sh.sys).bound.includes("eda-blink") },
    { text: "Read the blink period from sysfs, then set it to 200 ms.", hint: `cat ${ATTR}/blink_ms   then   echo 200 | sudo tee ${ATTR}/blink_ms`, done: (sh) => ran(sh, /cat\s+\S*blink_ms/) && ran(sh, /echo\s+200\s*\|\s*sudo\s+tee\s+\S*blink_ms/) },
    { text: "Switch the blinking off with the enabled file, then on again.", hint: `echo 0 | sudo tee ${ATTR}/enabled   then   echo 1 | sudo tee ${ATTR}/enabled`, done: (sh) => ran(sh, /echo\s+(0|n|off)\b.*\btee\b.*enabled/) && ran(sh, /echo\s+(1|y|on)\b.*\btee\b.*enabled/) },
    { text: "Build blinkctl.c with gcc and use it to set a 1000 ms period with ioctl.", hint: "gcc -o blinkctl blinkctl.c   then   ./blinkctl 1000", done: (sh) => ran(sh, /\.\/blinkctl\s+1000\b/) && ran(sh, /gcc\b.*blinkctl\.c/) },
    { text: "Clean up: remove the overlay, then unload the driver. The LED must be off and no timer left running.", hint: "sudo dtoverlay -r eda-blink   then   sudo rmmod eda_blink", done: (sh) => did(sh, "rmmod:eda_blink") && !sh.sys.gpio.get(17)?.value },
  ],
  mistakes: [
    "Naming the functions wrong: DEVICE_ATTR_RW(blink_ms) needs blink_ms_show and blink_ms_store exactly.",
    "store() returning 0 instead of count: echo calls write() again forever.",
    "Putting several values in one sysfs file, or forgetting the newline at the end.",
    "Using sprintf(buf, ...) in show(). Use sysfs_emit(), which knows the buffer is one page.",
    "Writing with sudo echo 200 > file: the redirect runs as you, not root. Use echo 200 | sudo tee file.",
    "Plain numbers like 1, 2, 3 as ioctl commands. Build them with _IOW/_IOR/_IO and a magic byte, in a header both sides share.",
    "Dereferencing the ioctl arg directly. It's a user address: copy_from_user / copy_to_user, or get_user / put_user for one value.",
    "Returning -EINVAL for an unknown ioctl command. The convention is -ENOTTY.",
    "Not stopping a timer in remove() or exit, or using timer_delete() (no _sync) when the timer function might be running on another CPU.",
    "Sleeping in a timer function: msleep, mutex_lock, or a GPIO that needs the _cansleep calls.",
  ],
  quickRef: [
    ["Code", "What it's for"],
    ["static ssize_t x_show(struct device *dev, struct device_attribute *attr, char *buf)", "cat FILE: return sysfs_emit(buf, \"%d\\n\", x);"],
    ["static ssize_t x_store(struct device *dev, struct device_attribute *attr, const char *buf, size_t count)", "echo V > FILE: parse buf, return count or -EINVAL"],
    ["static DEVICE_ATTR_RW(x);", "the attribute x, mode 0644 (_RO 0444, _WO 0200)"],
    ["static struct attribute *drv_attrs[] = { &dev_attr_x.attr, NULL }; ATTRIBUTE_GROUPS(drv);", "a group, used as .driver.dev_groups = drv_groups"],
    ["kstrtoint(buf, 10, &v) / kstrtobool(buf, &b)", "text to number / to true-false, 0 on success"],
    ["#define CMD _IOW('b', 1, int)", "an ioctl that passes an int to the driver (_IOR back, _IO no data)"],
    [".unlocked_ioctl = drv_ioctl", "long drv_ioctl(struct file *f, unsigned int cmd, unsigned long arg)"],
    ["copy_from_user(&v, (int __user *)arg, sizeof(v))", "read the program's int"],
    ["return -ENOTTY;", "unknown command"],
    ["timer_setup(&t, fn, 0); mod_timer(&t, jiffies + msecs_to_jiffies(ms));", "run fn once, ms from now"],
    ["timer_delete_sync(&t);", "stop it and wait until it's not running"],
  ],
  troubleshoot: [
    { error: "bash: /sys/.../blink_ms: Permission denied", why: "The attribute is mode 0644 (root writes), and your shell does the > redirect as your user.", fix: "echo 200 | sudo tee /sys/.../blink_ms" },
    { error: "tee: ...: Invalid argument", why: "store() returned -EINVAL: the text isn't a number, or it's out of range.", fix: "Check what store() accepts (kstrtoint needs digits only; a trailing newline is fine)." },
    { error: "The sysfs file doesn't exist", why: "The device isn't bound (probe didn't run or failed), or the attribute isn't in the group list, or .dev_groups isn't set.", fix: "ls /sys/bus/platform/drivers/NAME, dmesg for probe errors, check the attrs[] array and .dev_groups." },
    { error: "error: 'blink_ms_show' undeclared", why: "DEVICE_ATTR_RW(name) looks for name_show and name_store.", fix: "Rename the functions, or use DEVICE_ATTR(name, 0644, my_show, my_store)." },
    { error: "ioctl: Inappropriate ioctl for device", why: "The driver returned -ENOTTY: the command number doesn't match any case, often because the program and driver were built with different headers.", fix: "Include the same header in both, and rebuild both after changing it." },
    { error: "ioctl: Bad address", why: "copy_from_user/copy_to_user failed: the program passed a bad pointer (forgot the &?).", fix: "ioctl(fd, CMD, &value), not ioctl(fd, CMD, value), for commands that pass data." },
    { error: "Kernel crash some time after rmmod", why: "A timer (or work item) was still pending when the module was unloaded.", fix: "timer_delete_sync() in remove() and in every probe() error path after timer_setup/mod_timer." },
  ],
  jetson: {
    notes: [
      "On the Jetson Orin Nano the same driver works with an LED on a 40-pin header GPIO: change led-gpios in the overlay to the Tegra pin, for example <&gpio TEGRA234_MAIN_GPIO(Q, 6) GPIO_ACTIVE_HIGH>.",
      "Cross-check your ioctl numbers with strace on the board: strace -e ioctl ./blinkctl 200 shows ioctl(3, _IOC(_IOC_WRITE, 0x62, 0x1, 0x4), [200]) = 0, which is exactly _IOW('b', 1, int) (0x62 is 'b').",
    ],
    cmds: "make -C /lib/modules/$(uname -r)/build M=$(pwd) modules\nsudo insmod eda_blink.ko\necho 200 | sudo tee /sys/bus/platform/devices/eda-blink/blink_ms\ngcc -o blinkctl blinkctl.c && strace -e ioctl ./blinkctl 150",
  },
  interview: [
    { q: "sysfs or ioctl: how do you choose?", a: "sysfs for simple, human- and script-friendly settings and status, one text value per file, discoverable with ls. ioctl for programs that need commands, binary or structured data, several values at once atomically, or low overhead. New kernel interfaces lean towards sysfs (or a standard subsystem); ioctl is still the norm in media, sound and GPIO character devices." },
    { q: "What are the rules for a sysfs attribute?", a: "One value per file, as text, ending in a newline. show() writes with sysfs_emit() into a one-page buffer and returns the length. store() parses with kstrto*(), validates, returns count on success or a negative errno. Create attributes through .dev_groups so they exist before the uevent and are removed automatically." },
    { q: "How is an ioctl command number made, and why?", a: "With _IO/_IOR/_IOW/_IOWR(type, nr, datatype): 2 bits direction, 14 bits size, 8 bits type (a magic byte per driver), 8 bits number. Encoding the size and direction lets the kernel and tools like strace check and decode calls, and the magic byte makes collisions between drivers unlikely. The definitions go in a header shared with user space." },
    { q: "How does the driver get the data an ioctl passes?", a: "arg is a user-space address cast to unsigned long. The driver copies with copy_from_user()/copy_to_user() (or get_user()/put_user() for one value), checks the return value and returns -EFAULT on failure. It never dereferences it directly." },
    { q: "What context does a kernel timer run in, and what follows from that?", a: "Softirq context, after the timer interrupt: atomic, no process. So it can't sleep: no msleep, mutex_lock, GFP_KERNEL allocations or sleeping GPIO/I2C calls. For work that sleeps, have the timer schedule a work item, or use a delayed_work instead of a timer." },
    { q: "del_timer vs del_timer_sync (timer_delete vs timer_delete_sync)?", a: "The plain version deactivates a pending timer but returns immediately, even if the function is running on another CPU right now. The _sync version also waits for a running function to finish, so it's the one to use before freeing data the timer uses or unloading the module. It must not be called from the timer function itself or while holding a lock that function takes." },
  ],
});

// ------------------------------------------------------------------ 29: an I2C sensor driver

const T_SETUP = "cd drivers/eda_tmp102\nmake >/dev/null\nsudo insmod eda_tmp102.ko\ndtc -@ -I dts -O dtb -o eda-tmp102.dtbo eda-tmp102-overlay.dts\nsudo dtoverlay eda-tmp102.dtbo";
const TDEV = "/sys/bus/i2c/devices/1-0048";

DRIVER_LESSONS.push({
  slug: "i2c-driver",
  track: "Kernel and drivers",
  hardware: true,
  sensor: true,
  title: "29. An I2C sensor driver",
  goal: "Find a TMP102 temperature sensor on the I2C bus, read its registers by hand with i2c-tools, then write the kernel driver for it: described in the device tree, matched by the I2C core, read with SMBus calls, and shown in sysfs.",
  why: "Sensors, EEPROMs, PMICs, touch controllers and IO expanders are nearly all I2C. Writing or fixing an I2C client driver is everyday embedded Linux work, and byte order, addressing and the device tree are where it usually goes wrong.",
  terms: [
    { term: "I2C", meaning: "A two-wire bus (SDA data, SCL clock) shared by many chips. The board's controller is the master; each chip answers to its own 7-bit address." },
    { term: "7-bit address", meaning: "Each chip's number on the bus, such as 0x48. Often set partly by pins on the chip (the TMP102's ADD0 pin picks 0x48 to 0x4B)." },
    { term: "Register", meaning: "A numbered value inside the chip. You write the register number, then read or write its data. The TMP102 has four 16-bit registers." },
    { term: "ACK / NACK", meaning: "After each byte the receiver pulls SDA low (ACK). If no chip has that address, nobody does (NACK) and the transfer fails with -ENXIO." },
    { term: "SMBus", meaning: "A stricter subset of I2C with standard transfers: read a byte, read a word (16 bits), and so on. Linux has ready-made calls for each: i2c_smbus_read_word_data() and friends." },
    { term: "i2c-tools", meaning: "Command-line programs for poking a bus from user space: i2cdetect (scan), i2cget (read), i2cset (write), i2cdump." },
    { term: "i2c_client", meaning: "The kernel's object for one chip on one bus. The I2C core creates it from the device tree and passes it to your probe()." },
    { term: "i2c_driver", meaning: "Like platform_driver, but for I2C chips. module_i2c_driver() registers it." },
    { term: "Byte order (endianness)", meaning: "Which byte of a 16-bit value comes first. The TMP102 sends the most significant byte first; SMBus word reads expect the least significant first." },
    { term: "Two's complement", meaning: "How negative numbers are stored. The TMP102's 12-bit temperature uses it, so -10 °C is 0xF60, and sign_extend32() turns it into a proper negative int." },
  ],
  concepts: [
    {
      title: "I2C in two minutes",
      layer: "hardware",
      body: [
        "I2C needs two wires plus ground: SDA carries data, SCL the clock. Both have pull-up resistors to 3.3 V, and every chip only ever pulls them low, so many chips can share them safely. The usual speeds are 100 kHz and 400 kHz.",
        "Every transfer starts with the master sending an address. The chip with that address acknowledges; the others stay quiet. To read a register, the master writes the register number, then reads the bytes back.",
        "This board's bus 1 has a TMP102 temperature sensor at 0x48. Its registers: 0x00 temperature (read only), 0x01 configuration, 0x02 and 0x03 the low and high alarm limits. Each is 16 bits, most significant byte first. The slider in the panel sets the temperature the chip measures.",
      ],
      table: [
        ["Register", "Name", "Contents"],
        ["0x00", "Temperature", "12-bit two's complement in bits 15..4, 0.0625 °C per step"],
        ["0x01", "Configuration", "0x60A0 at power-up: 12-bit, continuous conversion, 4 Hz"],
        ["0x02", "T_LOW", "alarm off below this (75 °C at power-up)"],
        ["0x03", "T_HIGH", "alarm on above this (80 °C at power-up)"],
      ],
      examples: [
        { title: "Which buses are there?", cmd: "i2cdetect -l\nls /dev/i2c*", out: "i2c-1\ti2c       \tembedded-lab I2C adapter        \tI2C adapter\n/dev/i2c-1", note: "One I2C bus, number 1. /dev/i2c-1 is the i2c-dev interface that i2c-tools use." },
        { title: "Scan bus 1", cmd: "i2cdetect -y 1", out: "     0  1  2  3  4  5  6  7  8  9  a  b  c  d  e  f\n00:                         -- -- -- -- -- -- -- --\n10: -- -- -- -- -- -- -- -- -- -- -- -- -- -- -- --\n20: -- -- -- -- -- -- -- -- -- -- -- -- -- -- -- --\n30: -- -- -- -- -- -- -- -- -- -- -- -- -- -- -- --\n40: -- -- -- -- -- -- -- -- 48 -- -- -- -- -- -- --\n50: -- -- -- -- -- -- -- -- -- -- -- -- -- -- -- --\n60: -- -- -- -- -- -- -- -- -- -- -- -- -- -- -- --\n70: -- -- -- -- -- -- -- --", note: "i2cdetect tries every address. Only 0x48 answered: that's the TMP102. -y skips the \"are you sure\" question (scanning can upset some chips)." },
      ],
    },
    {
      title: "Reading the chip by hand",
      layer: "user",
      body: [
        "i2cget -y 1 0x48 0x00 w reads register 0x00 as an SMBus word. Before writing a driver, always check the chip like this: it proves the wiring, the address and your reading of the datasheet.",
        "Look closely at the answer, 0x8018. SMBus word reads take the first byte that arrives as the low byte. The TMP102 sends its high byte first, so the two bytes come out swapped. The real register value is 0x1880.",
        "0x1880 >> 4 is 0x188, 392 steps. 392 × 0.0625 = 24.5 °C. The kernel doesn't do floating point, so drivers work in millidegrees: 392 × 625 / 10 = 24500.",
      ],
      examples: [
        { title: "Read the temperature register", cmd: "i2cget -y 1 0x48 0x00 w\ni2cget -y 1 0x48 0x00", out: "0x8018\n0x18", note: "As a word: bytes swapped. As one byte (the default mode): just the first byte, 0x18, which is 24 °C in whole degrees." },
        { title: "Undo the swap and convert", cmd: "echo $(( 0x1880 >> 4 ))\necho $(( (0x1880 >> 4) * 625 / 10 ))", out: "392\n24500", note: "392 steps, 24500 millidegrees: 24.5 °C. Move the slider and read again to see it change." },
        { title: "Nobody at that address", cmd: "i2cget -y 1 0x49 0x00 w", out: "Error: Read failed", note: "No chip acknowledged 0x49. A wrong address, a missing pull-up or bad wiring all look like this." },
        { title: "The configuration register", cmd: "i2cget -y 1 0x48 0x01 w", out: "0xa060", note: "0xa060 swapped is 0x60A0, the power-up value from the datasheet. A good first check that you're talking to the right chip." },
      ],
    },
    {
      title: "Describing the chip in the device tree",
      layer: "boot",
      body: [
        "Unlike USB or PCI, I2C chips can't announce themselves: the kernel has to be told they exist. The overlay adds a child node to the bus node &i2c1. Its reg is the chip's 7-bit address, and compatible names the driver.",
        "#address-cells = <1> and #size-cells = <0> describe how children of this bus are addressed: one number, no size. The I2C core turns the node into an i2c_client named BUS-00ADDR, 1-0048, under /sys/bus/i2c/devices.",
      ],
      examples: [
        { title: "Apply the overlay", cmd: "cd drivers/eda_tmp102\ndtc -@ -I dts -O dtb -o eda-tmp102.dtbo eda-tmp102-overlay.dts\nsudo dtoverlay eda-tmp102.dtbo\nls /sys/bus/i2c/devices\ncat /sys/bus/i2c/devices/1-0048/name", out: "1-0048/  i2c-1/\ntmp102", note: "The device exists now, with the name from its compatible. No driver is bound yet." },
      ],
    },
    {
      title: "The i2c_driver",
      layer: "kernel",
      body: [
        "eda_tmp102.c is shaped like the platform drivers in lessons 26 to 28: an of_device_id table, probe() and remove(), and module_i2c_driver() instead of module_platform_driver(). probe() gets the struct i2c_client: client->addr is the address, &client->dev the device for dev_info and dev_err_probe.",
        "A good probe() talks to the chip once before saying yes. Here it reads the configuration register. If the read fails, the chip isn't there (or isn't working), and returning the error means the driver doesn't bind to a device it can't use.",
        "The temperature appears through a read-only sysfs attribute, DEVICE_ATTR_RO(temp). Its temp_show() reads the chip on every cat, so the value is always fresh. to_i2c_client(dev) gets from the device back to the client.",
      ],
      examples: [
        { title: "Load the driver: probe talks to the chip", cmd: `${T_SETUP}\ndmesg -t | tail -1\nls ${TDEV}\ncat ${TDEV}/temp`, out: "eda_tmp102 1-0048: TMP102 at 0x48, config 0x60a0\nconfig  name  temp\n24500", note: "probe() read the configuration register to make sure the chip answers. temp is in millidegrees: 24.5 °C." },
        { title: "The driver owns the chip now", cmd: `${T_SETUP}\ni2cdetect -y 1 | grep 40:\ni2cget -y 1 0x48 0x00 w`, out: "40: -- -- -- -- -- -- -- -- UU -- -- -- -- -- -- --\nError: Could not set address to 0x48: Device or resource busy\n(A kernel driver owns this chip. Read it through the driver's files, or add -f to force, which can confuse the driver.)", note: "UU means \"a kernel driver uses this address\". i2c-tools then refuse to touch it, so they can't confuse the driver." },
        { title: "Wrong address in the device tree", cmd: "cd drivers/eda_tmp102\nsed -i 's/0x48/0x49/; s/@48/@49/' eda-tmp102-overlay.dts\ncd ~\n" + T_SETUP + "\ndmesg -t | tail -2", out: "eda_tmp102 1-0049: error -ENXIO: no TMP102 at 0x49\neda_tmp102 1-0049: probe with driver eda_tmp102 failed with error -6", note: "-ENXIO: nothing answered at 0x49. probe() refused, so there are no files to read. This is why probe() checks the chip." },
      ],
    },
    {
      title: "SMBus calls and byte order",
      layer: "kernel",
      body: [
        "i2c_smbus_read_word_data(client, reg) has the same byte order as i2cget ... w: first byte low. For chips that send the high byte first, like the TMP102 and most sensors, use i2c_smbus_read_word_swapped(), which returns the register as the datasheet shows it. The same pair exists for writes.",
        "The result is negative on failure (an errno), so check it before using it, and return it from show(): cat then prints the error.",
        "The TMP102 stores the temperature as 12-bit two's complement. raw >> 4 gives the 12 bits; sign_extend32(value, 11) copies bit 11 into all the higher bits, so 0xF60 becomes -160. Without it, -10 °C would read as +246 °C.",
        "These calls sleep while the bus transfer runs, so they're only allowed in process context: probe, show/store, read/write, a threaded IRQ or a workqueue. Never in a timer or a hard interrupt handler.",
      ],
      examples: [
        { title: "The classic bug: forgetting _swapped", cmd: "cd drivers/eda_tmp102\nsed -i 's/raw = i2c_smbus_read_word_swapped/raw = i2c_smbus_read_word_data/' eda_tmp102.c\ncd ~\n" + T_SETUP + `\ncat ${TDEV}/temp`, out: "-127937", note: "-127.9 °C at room temperature. The bytes were swapped (0x8018), bit 15 looked like a sign bit, and the result is nonsense. If a sensor reads wildly wrong, suspect byte order first." },
        { title: "Below zero", cmd: "(move the slider to -10 °C)\ncat " + TDEV + "/temp", out: "-10000", note: "0xF60 in 12 bits. sign_extend32() makes it -160 steps, × 62.5 = -10000 m°C.", check: false },
      ],
    },
    {
      title: "In real products: hwmon, IIO and regmap",
      layer: "kernel",
      body: [
        "The kernel already has a TMP102 driver, drivers/hwmon/tmp102.c. It registers with the hwmon subsystem, so the temperature appears as temp1_input in /sys/class/hwmon/hwmonN, where the sensors command and every monitoring tool find it. A real product would use it with compatible = \"ti,tmp102\".",
        "Sensors that measure faster things (accelerometers, ADCs, light) use the IIO subsystem instead, which adds buffers and triggers. And most real drivers use regmap on top of I2C: it handles byte order, caching and register access rules for you, and the same driver can then work over SPI too.",
        "What you wrote in this lesson is what those are built from: a device tree node, an i2c_driver that matches it, a careful probe(), SMBus reads with the right byte order, and sysfs to show the result.",
      ],
      examples: [
        { title: "The kernel's own driver, on a real board", cmd: "sensors\n(with compatible = \"ti,tmp102\" and the hwmon driver)", out: "tmp102-i2c-1-48\nAdapter: embedded-lab I2C adapter\ntemp1:        +24.5°C  (high = +80.0°C, hyst = +75.0°C)", note: "The 80 and 75 come from the T_HIGH and T_LOW registers you saw in the table.", check: false },
      ],
    },
  ],
  tasks: [
    { text: "Scan I2C bus 1 and find the sensor's address.", hint: "i2cdetect -y 1", done: (sh) => ran(sh, /^i2cdetect\s+(-y\s+1|1\s+-y)\b/) },
    { text: "Read the temperature register (0x00) as a word with i2cget. Work out the temperature: swap the bytes, shift right by 4, multiply by 0.0625.", hint: "i2cget -y 1 0x48 0x00 w", done: (sh) => ran(sh, /^i2cget\s+-y\s+1\s+0x48\s+0x0?0\s+w\b/) },
    { text: "Build the eda_tmp102 driver, load it, and apply its overlay.", hint: "cd ~/drivers/eda_tmp102   then   make   then   sudo insmod eda_tmp102.ko   then   dtc -@ -I dts -O dtb -o eda-tmp102.dtbo eda-tmp102-overlay.dts   then   sudo dtoverlay eda-tmp102.dtbo", done: (sh) => kernelState(sh.sys).bound.includes("1-0048") },
    { text: `Read the temperature through the driver, move the slider in the panel to 30 °C, and read it again.`, hint: `cat ${TDEV}/temp   then   set the temperature slider to 30 °C   then   cat ${TDEV}/temp`, done: (sh) => sh.log.filter((e) => /^cat\s+\S*1-0048\/temp\b/.test(e.line.trim()) && e.status === 0).length >= 2 && Math.abs(sh.sys.tempC - 24.5) > 1 },
    { text: "Clean up: remove the overlay, then unload the driver.", hint: "sudo dtoverlay -r eda-tmp102   then   sudo rmmod eda_tmp102", done: (sh) => did(sh, "rmmod:eda_tmp102") && !kernelState(sh.sys).bound.includes("1-0048") },
  ],
  mistakes: [
    "Using i2c_smbus_read_word_data() on a chip that sends the high byte first. Use _swapped, or regmap.",
    "Forgetting sign extension for signed registers: negative temperatures read as huge positive ones.",
    "Using floating point in the kernel. Work in millidegrees (or millivolts, micro-units...).",
    "Not checking the SMBus return value: a negative errno used as a temperature.",
    "Writing the 8-bit address (0x90) from a datasheet's bus diagram into reg. Linux wants the 7-bit address, 0x48.",
    "Missing #address-cells/#size-cells on the bus node, so dtc warns and reg is read wrongly.",
    "Calling I2C functions from a timer or hard IRQ handler. They sleep: use a threaded IRQ or workqueue.",
    "Leaving i2c-tools poking a chip a driver owns (i2cget -f). Fine for debugging, but it can confuse the driver.",
  ],
  quickRef: [
    ["Command / code", "What it's for"],
    ["i2cdetect -y 1", "scan bus 1 (UU = a driver owns it)"],
    ["i2cget -y 1 0x48 0x00 w", "read register 0x00 as an SMBus word (first byte low)"],
    ["i2cset -y 1 0x48 0x01 0x60a0 w", "write a word register"],
    ["&i2c1 { #address-cells = <1>; #size-cells = <0>; sensor@48 { compatible = \"...\"; reg = <0x48>; }; };", "a chip on bus 1 at 0x48"],
    ["static int drv_probe(struct i2c_client *client)", "probe for an I2C chip; client->addr, &client->dev"],
    ["module_i2c_driver(drv);", "register the i2c_driver"],
    ["i2c_smbus_read_word_swapped(client, reg)", "16-bit register, high byte first (most sensors)"],
    ["i2c_smbus_read_byte_data(client, reg)", "8-bit register"],
    ["to_i2c_client(dev)", "from a struct device (in show/store) back to the client"],
    ["sign_extend32(raw >> 4, 11)", "12-bit two's complement to int"],
  ],
  troubleshoot: [
    { error: "i2cdetect shows -- where the chip should be", why: "Wrong bus or address, chip not powered, SDA/SCL swapped, or no pull-up resistors.", fix: "Check the address pins in the datasheet, the wiring, and that the bus is enabled in the device tree." },
    { error: "Error: Could not set address to 0x48: Device or resource busy", why: "A kernel driver is bound to that chip (UU in i2cdetect).", fix: "Use the driver's sysfs files, unbind the driver, or i2cget -f for a one-off debug read." },
    { error: "probe with driver ... failed with error -6", why: "-ENXIO: the chip didn't acknowledge its address. Usually reg in the device tree is wrong.", fix: "Run i2cdetect without the driver loaded and use the address it shows." },
    { error: "The driver is loaded but probe never runs", why: "No device node matches: compatible differs, the node isn't under the right bus, or the bus is disabled.", fix: "ls /sys/bus/i2c/devices; compare compatible strings; check status = \"okay\" on the bus." },
    { error: "Temperature reads -127 °C or other nonsense", why: "Byte order: i2c_smbus_read_word_data() on a big-endian register.", fix: "Use i2c_smbus_read_word_swapped()." },
    { error: "Negative temperatures read around +250 °C", why: "No sign extension of the 12-bit value.", fix: "sign_extend32(raw >> 4, 11)." },
    { error: "BUG: sleeping function called from invalid context in i2c_smbus_...", why: "An I2C call from a timer or hard interrupt handler.", fix: "Move it to a threaded IRQ, a workqueue, or show()." },
  ],
  jetson: {
    notes: [
      "The Jetson Orin Nano's 40-pin header has I2C on pins 3 (SDA) and 5 (SCL), which is bus 7 in Linux (i2cdetect -l lists them all, with their Tegra names). Wire a TMP102 board there, with 3.3 V and GND, and scan it: sudo i2cdetect -y -r 7.",
      "In the overlay, target that bus's node instead of &i2c1 (for example &gen8_i2c on recent JetPack; check with ls /proc/device-tree/bus@0/ and the board's pinmux docs). The driver code doesn't change at all, which is the point of the device tree.",
    ],
    cmds: "sudo apt install i2c-tools\nsudo i2cdetect -y -r 7\nsudo i2cget -y 7 0x48 0x00 w\nmake -C /lib/modules/$(uname -r)/build M=$(pwd) modules\nsudo insmod eda_tmp102.ko\ncat /sys/bus/i2c/devices/7-0048/temp",
  },
  interview: [
    { q: "Walk through how an I2C client driver gets probed.", a: "The device tree has a child node under the I2C controller with compatible and reg (the 7-bit address). When the controller's driver registers the adapter, the I2C core creates an i2c_client for each child. When an i2c_driver with a matching of_match_table registers (module_i2c_driver), the core calls its probe() with that client. probe() should verify the chip responds, set up state, and return 0 or an errno." },
    { q: "What does i2cdetect actually do, and what does UU mean?", a: "For each address it tries a quick transfer (a write-quick or a read-byte) and watches for an ACK; addresses that acknowledge are printed. UU means the address is in use by a kernel driver, so i2cdetect skipped it rather than disturbing it." },
    { q: "Why might a 16-bit register read come back with its bytes swapped?", a: "SMBus defines word transfers as low byte first, but many chips send the high byte first. i2c_smbus_read_word_data() follows SMBus, so on those chips the value is byte-swapped. Use i2c_smbus_read_word_swapped() (or regmap with the right val_format_endian) to get the value as the datasheet shows it." },
    { q: "How do you handle a 12-bit signed value from a sensor?", a: "Extract the bits (here raw >> 4), then sign-extend from bit 11 with sign_extend32(v, 11), and scale with integer maths into milli-units, since the kernel avoids floating point." },
    { q: "I2C vs SPI: when do you pick each?", a: "I2C: two wires shared by many chips with addresses, slower (100 kHz-1 MHz), good for sensors and configuration. SPI: four wires plus a chip select per device, full duplex and much faster (tens of MHz), no addressing or acknowledgements, good for displays, flash and fast ADCs." },
    { q: "Why use regmap in an I2C driver?", a: "It abstracts register access: byte order and register/value widths, a register cache (fewer bus transfers, suspend/resume restore), read-only/volatile register rules, debugfs dumps, and the same driver can support I2C and SPI variants of a chip by changing only the regmap init." },
    { q: "Can you read an I2C sensor in an interrupt handler?", a: "Not in the hard handler: I2C transfers sleep while the controller works. Use request_threaded_irq with IRQF_ONESHOT and do the I2C reads in the thread function, which runs in process context." },
  ],
});
