// A small simulated Linux system for the basic lessons: a file system, users and permissions,
// processes, a kernel log and /sys/class/gpio wired to a simulated LED and button.
// It is not a real kernel: it behaves like one for the commands the lessons teach, instantly,
// so every lesson can check what the learner did.

import { Net } from "./net";
import { initKernel } from "./kmod";
import { TCP_CLIENT_C, TCP_SERVER_C, UDP_CLIENT_C, UDP_SERVER_C } from "./netsrc";

export interface FileNode {
  kind: "file" | "dir" | "dev";
  name: string;
  mode: number; // permission bits, such as 0o644
  owner: string;
  content: string;
  children: Map<string, FileNode>;
  mtime: Date;
  /** Size shown by ls -l and du when it differs from the stored text (big images and binaries). */
  size?: number;
  /** For files under /sys and /proc: produce the content when read. */
  read?: () => string;
  /** A device whose read() can sleep: out() gets each chunk; resolves with an error message or null at the end. */
  readAsync?: (out: (text: string) => void, cancelled: () => boolean) => Promise<string | null>;
  /** A device's ioctl(): the command number and the int the program points at; returns the result and the int afterwards. */
  ioctl?: (cmd: number, val: number) => { ret: number; val: number; err?: string };
  /** For files under /sys: react when written. */
  write?: (text: string) => string | null; // returns an error message, or null
  /** A device file's major, minor numbers (shown by ls -l in place of the size). */
  dev?: string;
  /** A symbolic link: where it points (shown by ls -l). */
  link?: string;
}

export interface Proc {
  pid: number; user: string; cmd: string; cpu: number; mem: number;
  ppid?: number;
  /** Nice value -20..19 for normal tasks. */
  nice?: number;
  /** TS = normal (SCHED_OTHER), FF = SCHED_FIFO, RR = SCHED_RR. */
  policy?: "TS" | "FF" | "RR";
  /** Real-time priority 1..99 for FF and RR. */
  rtprio?: number;
  /** R running, S sleeping, D waiting for I/O, Z zombie. */
  state?: "R" | "S" | "D" | "Z" | "T";
  threads?: string[];
  vctx?: number; nvctx?: number;
}

const HELLO_C = `#include <stdio.h>

int main(void)
{
    printf("Hello from C!\\n");

#if defined(__aarch64__)
    printf("Built for: ARM 64-bit (aarch64), the board's CPU\\n");
#elif defined(__x86_64__)
    printf("Built for: x86-64, the PC's CPU\\n");
#endif
    return 0;
}
`;

const LED_C = `// Blink the LED on GPIO 17 from C, using libgpiod (the v1 API).
#include <stdio.h>
#include <unistd.h>
#include <gpiod.h>

#define LED_LINE 17
#define BLINKS   3

int main(void)
{
    struct gpiod_chip *chip = gpiod_chip_open("/dev/gpiochip0");
    if (!chip) {
        perror("gpiod_chip_open");
        return 1;
    }

    struct gpiod_line *led = gpiod_chip_get_line(chip, LED_LINE);
    gpiod_line_request_output(led, "blink", 0);

    for (int i = 0; i < BLINKS; i++) {
        gpiod_line_set_value(led, 1);
        printf("LED on\\n");
        sleep(1);
        gpiod_line_set_value(led, 0);
        printf("LED off\\n");
        sleep(1);
    }

    gpiod_line_release(led);
    gpiod_chip_close(chip);
    return 0;
}
`;

const MAKEFILE = `# Build the programs for the board.
# Run "make" for the PC, or "make CROSS_COMPILE=aarch64-linux-gnu-" for the board.
CROSS_COMPILE ?=
CC     = $(CROSS_COMPILE)gcc
CFLAGS = -Wall -O2

all: hello led

hello: hello.c
\t$(CC) $(CFLAGS) -o $@ $<

led: led.c
\t$(CC) $(CFLAGS) -o $@ $< -lgpiod

clean:
\trm -f hello led
`;

const BOOT = new Date(2026, 11, 17, 9, 0, 0);

export class LinuxSystem {
  root: FileNode;
  cwd = "/home/learner";
  user = "learner";
  hostname = "embedded-lab";
  /** A fixed prompt, such as "# " on a BusyBox console. */
  ps1?: string;
  /** The kernel release uname -r prints, when it isn't the lab's usual one. */
  release?: string;
  /** This machine is a Buildroot or Yocto image running in QEMU. */
  qemu?: boolean;
  env: Record<string, string> = {
    HOME: "/home/learner", USER: "learner", SHELL: "/bin/bash", PATH: "/usr/local/bin:/usr/bin:/bin", LANG: "C.UTF-8",
  };
  procs: Proc[] = [];
  nextPid = 1200;
  dmesg: string[] = [];
  history: string[] = [];
  lastStatus = 0;
  startedAt = Date.now();
  /** GPIO lines exported through /sys/class/gpio, with direction and value. */
  gpio = new Map<number, { direction: "in" | "out"; value: 0 | 1 }>();
  /** GPIO lines a kernel driver has taken: user space can't export them. */
  gpioClaimed = new Set<number>();
  /** The simulated button on GPIO 27 (pressed = 0, it has a pull-up). */
  buttonPressed = false;
  /** Set once the learner read GPIO 27 while the button was held. */
  sawButtonPressed = false;
  /** Set once GPIO 17 was switched on while the button was held (a button script works). */
  ledFollowedButton = false;
  /** Listeners redraw the hardware picture when a GPIO changes. */
  onChange: (() => void) | null = null;

  /** "board" is the embedded Linux board; "pc" is the developer's computer used to cross-compile. */
  machine: "board" | "pc";
  /** What uname -m prints and which programs this CPU can run. */
  arch: "aarch64" | "x86_64";
  /** How many times a compiled C program switched the LED (set by the C runner). */
  cLedToggles = 0;

  /** The home network this machine is on (shared with the other machine in two-machine lessons). */
  net: Net;
  /** Reads of the CPU temperature so far (it drifts a little each time). */
  private tempReads = 0;

  constructor(machine: "board" | "pc" = "board", net?: Net) {
    this.machine = machine;
    this.arch = machine === "pc" ? "x86_64" : "aarch64";
    if (machine === "pc") this.hostname = "dev-pc";
    this.root = dir("", 0o755, "root");
    this.build();
    if (machine === "pc") {
      this.buildPc();
      this.mkdirs("/home/learner/project/net", 0o755, "learner");
      this.writeNew("/home/learner/project/net/tcp_client.c", TCP_CLIENT_C, 0o644, "learner");
      this.writeNew("/home/learner/project/net/udp_client.c", UDP_CLIENT_C, 0o644, "learner");
    }
    this.net = net ?? new Net();
    this.net.attach(this);
    this.writeNew("/etc/hosts", `127.0.0.1\tlocalhost\n127.0.1.1\t${this.hostname}\n\n# The other machines on the home network\n192.168.1.1\trouter\n192.168.1.10\tdev-pc\n192.168.1.50\tembedded-lab\n`, 0o644, "root");
    if (machine === "board") {
      this.mkdirs("/home/learner/net", 0o755, "learner");
      this.writeNew("/home/learner/net/tcp_server.c", TCP_SERVER_C, 0o644, "learner");
      this.writeNew("/home/learner/net/udp_server.c", UDP_SERVER_C, 0o644, "learner");
      this.mkdirs("/sys/class/thermal/thermal_zone0", 0o755, "root");
      this.dyn("/sys/class/thermal/thermal_zone0/temp", () => `${46250 + 250 * (this.tempReads++ % 5)}\n`);
      this.writeNew("/sys/class/thermal/thermal_zone0/type", "cpu-thermal\n", 0o444, "root");
      initKernel(this);
    }
  }

  /** The developer PC: an x86 machine with a cross toolchain and a C project for the board. */
  private buildPc() {
    const f = (p: string, c: string, mode = 0o644, owner = "learner") => this.writeNew(p, c, mode, owner);
    this.find("/etc/hostname")!.content = "dev-pc\n";
    this.find("/etc/os-release")!.content = 'NAME="Dev PC Linux"\nPRETTY_NAME="Dev PC Linux (simulated x86-64 workstation)"\n';
    this.dyn("/proc/cpuinfo", () => "processor\t: 0\nvendor_id\t: GenuineIntel\nmodel name\t: Intel(R) Core(TM) i5-1235U\nflags\t\t: fpu sse sse2 avx avx2\n\nprocessor\t: 1\nmodel name\t: Intel(R) Core(TM) i5-1235U\n");
    for (const n of ["gpiochip0", "i2c-1", "spidev0.0", "ttyS0", "mmcblk0", "mmcblk0p1", "mmcblk0p2"]) this.find("/dev")!.children.delete(n);
    this.find("/sys/class")!.children.delete("gpio");
    this.mkdirs("/home/learner/project", 0o755, "learner");
    f("/home/learner/project/hello.c", HELLO_C);
    f("/home/learner/project/led.c", LED_C);
    f("/home/learner/project/Makefile", MAKEFILE);
    f("/home/learner/project/README.txt", "Cross-compiling practice.\n\nhello.c   prints a greeting and the CPU it was built for\nled.c     blinks the LED on GPIO 17 using libgpiod\nMakefile  builds both for the board\n\nThe board is reachable as learner@embedded-lab (192.168.1.50).\n");
    this.mkdirs("/usr/aarch64-linux-gnu/lib", 0o755, "root");
    f("/usr/aarch64-linux-gnu/lib/libc.so.6", "(the C library compiled for ARM: used when linking for the board)\n", 0o755, "root");
    f("/usr/aarch64-linux-gnu/lib/libgpiod.so.2", "(libgpiod compiled for ARM)\n", 0o755, "root");
    f("/usr/aarch64-linux-gnu/lib/ld-linux-aarch64.so.1", "(the ARM program loader)\n", 0o755, "root");
    this.mkdirs("/usr/aarch64-linux-gnu/include", 0o755, "root");
    f("/usr/aarch64-linux-gnu/include/gpiod.h", "/* libgpiod: talk to GPIO lines through /dev/gpiochipN */\n", 0o644, "root");
    this.dmesg.length = 0;
    this.dmesg.push("[    0.000000] Linux version 6.12.0-generic (x86_64)", "[    1.204411] e1000e 0000:00:1f.6 eth0: link up, 1000 Mbps");
    this.cwd = "/home/learner/project";
  }

  // ---------------------------------------------------------------- building the tree

  private build() {
    const d = (path: string, mode = 0o755, owner = "root") => this.mkdirs(path, mode, owner);
    const f = (path: string, content: string, mode = 0o644, owner = "root") => this.writeNew(path, content, mode, owner);
    for (const p of ["/bin", "/sbin", "/usr/bin", "/usr/lib", "/lib/modules/6.12.0", "/boot", "/etc", "/tmp", "/var/log", "/root", "/mnt", "/opt", "/srv"]) d(p);
    this.find("/tmp")!.mode = 0o1777;
    this.find("/root")!.mode = 0o700;
    d("/home/learner", 0o755, "learner");
    d("/home/learner/projects", 0o755, "learner");
    f("/home/learner/notes.txt", "Things to learn:\n- the shell\n- files and folders\n- permissions\n- processes\n- talking to hardware\n", 0o644, "learner");
    f("/home/learner/projects/blink.sh", "#!/bin/sh\n# Blink the LED on GPIO 17 three times\necho 17 > /sys/class/gpio/export\necho out > /sys/class/gpio/gpio17/direction\nfor i in 1 2 3; do\n  echo 1 > /sys/class/gpio/gpio17/value\n  sleep 1\n  echo 0 > /sys/class/gpio/gpio17/value\n  sleep 1\ndone\necho done\n", 0o644, "learner");
    f("/home/learner/projects/sensor.log", Array.from({ length: 24 }, (_, i) => `2026-12-17 ${String(8 + Math.floor(i / 4)).padStart(2, "0")}:${String((i % 4) * 15).padStart(2, "0")} temp=${(21 + Math.sin(i / 3) * 3 + (i === 17 ? 14 : 0)).toFixed(1)}C${i === 17 ? " WARNING overheat" : ""}`).join("\n") + "\n", 0o644, "learner");
    f("/home/learner/.bashrc", "# ~/.bashrc: runs when you open a shell\nexport EDITOR=nano\nalias ll='ls -l'\n", 0o644, "learner");
    f("/etc/hostname", "embedded-lab\n");
    f("/etc/os-release", 'NAME="Embedded Lab Linux"\nVERSION="1.0"\nID=embeddedlab\nPRETTY_NAME="Embedded Lab Linux 1.0 (simulated)"\n');
    f("/etc/passwd", "root:x:0:0:root:/root:/bin/sh\nlearner:x:1000:1000:Learner:/home/learner:/bin/bash\n");
    f("/etc/group", "root:x:0:\ngpio:x:997:learner\nlearner:x:1000:\n");
    f("/etc/shadow", "root:*:19000:0:99999:7:::\nlearner:*:19000:0:99999:7:::\n", 0o600);
    f("/etc/fstab", "/dev/mmcblk0p2  /      ext4  defaults  0 1\n/dev/mmcblk0p1  /boot  vfat  defaults  0 2\n");
    f("/boot/Image", "(the Linux kernel: about 25 MB of ARM machine code)\n", 0o644, "root");
    f("/boot/board.dtb", "(the device tree: a description of this board's hardware for the kernel)\n", 0o644, "root");
    f("/boot/u-boot.bin", "(the bootloader: starts first and loads the kernel)\n", 0o644, "root");
    f("/lib/modules/6.12.0/i2c-dev.ko", "(a kernel module: a driver that can be loaded while the system runs)\n", 0o644, "root");
    f("/lib/modules/6.12.0/spidev.ko", "(a kernel module)\n", 0o644, "root");
    f("/boot/config.txt", "# Board firmware settings\nenable_uart=1\ndtparam=i2c_arm=on\n");
    f("/var/log/syslog", "");
    d("/opt/demos");
    f("/opt/demos/bad_pointer", "\u007fELF (a compiled program: int *p = NULL; *p = 5;)\n", 0o755, "learner");
    f("/opt/demos/bad_pointer.c", "#include <stdio.h>\n\nint main(void) {\n    int *p = NULL;      // a pointer to address 0\n    printf(\"writing through p...\\n\");\n    *p = 5;             // address 0 is not mapped in this process\n    printf(\"never printed\\n\");\n    return 0;\n}\n", 0o644, "learner");
    d("/proc"); d("/sys/class/gpio"); d("/dev");
    this.dyn("/proc/cpuinfo", () => "processor\t: 0\nmodel name\t: ARMv8 Processor rev 4 (v8l)\nBogoMIPS\t: 108.00\nFeatures\t: fp asimd evtstrm crc32 cpuid\nCPU architecture: 8\n\nprocessor\t: 1\nmodel name\t: ARMv8 Processor rev 4 (v8l)\n\nHardware\t: Embedded Lab board (simulated)\n");
    this.dyn("/proc/meminfo", () => "MemTotal:         948056 kB\nMemFree:          611204 kB\nMemAvailable:     782340 kB\nBuffers:           21532 kB\nCached:           168220 kB\n");
    this.dyn("/proc/uptime", () => `${this.uptime().toFixed(2)} ${(this.uptime() * 1.8).toFixed(2)}\n`);
    this.dyn("/proc/interrupts", () => {
      this.irqReads.push(this.irqCount);
      const t = Math.floor(this.uptime() * 1000);
      return `           CPU0       CPU1\n 11:  ${String(t).padStart(9)}  ${String(Math.floor(t * 0.98)).padStart(9)}     GICv2  30 Level     arch_timer\n 23:      ${String(48211).padStart(5)}          0     GICv2  66 Level     mmc0\n 31:      ${String(2290).padStart(5)}          0     GICv2 153 Level     dwc2_usb\n 45:  ${String(this.irqCount).padStart(9)}          0  pinctrl  27 Edge      ${this.irqName}\n 52:        ${String(611).padStart(3)}          0     GICv2 121 Level     ttyS0 (uart)\nIPI0:     ${String(9112).padStart(5)}      ${String(8807).padStart(5)}       Rescheduling interrupts\n`;
    });
    this.dyn("/proc/version", () => "Linux version 6.12.0-embedded (gcc 14.2) #1 SMP PREEMPT\n");
    for (const name of ["null", "zero", "random", "ttyS0", "i2c-1", "spidev0.0", "gpiochip0", "mmcblk0", "mmcblk0p1", "mmcblk0p2"]) {
      const n = this.writeNew(`/dev/${name}`, "", name.startsWith("tty") ? 0o660 : 0o666, "root");
      n.kind = "dev";
      if (name === "null") { n.read = () => ""; n.write = () => null; }
    }
    // /sys/class/gpio: the classic sysfs GPIO interface
    this.dyn("/sys/class/gpio/export", () => "", (t) => this.gpioExport(t, true), 0o220);
    this.dyn("/sys/class/gpio/unexport", () => "", (t) => this.gpioExport(t, false), 0o220);
    this.dmesg = [
      "[    0.000000] Booting Linux on physical CPU 0x0",
      "[    0.000000] Linux version 6.12.0-embedded (gcc 14.2) #1 SMP PREEMPT",
      "[    0.000000] Machine model: Embedded Lab board (simulated)",
      "[    0.000000] Memory: 948056K/1048576K available",
      "[    0.512301] gpiochip0: registered GPIOs 0 to 53 on pinctrl",
      "[    0.733812] i2c_dev: i2c /dev entries driver",
      "[    0.801224] mmc0: new high speed SDHC card at address 59b4",
      "[    0.845571] mmcblk0: mmc0:59b4 SD16G 14.8 GiB",
      "[    1.203411] EXT4-fs (mmcblk0p2): mounted filesystem with ordered data mode",
      "[    1.981004] usb 1-1: new high-speed USB device number 2 using dwc2",
      "[    2.410775] brcmfmac: Firmware version = wl0: Oct 2026",
      "[    3.002318] systemd[1]: Started Journal Service.",
      "[    3.874422] random: crng init done",
    ];
    const ps: [string, string][] = [["root", "/sbin/init"], ["root", "[kthreadd]"], ["root", "/lib/systemd/systemd-journald"], ["root", "/usr/sbin/sshd -D"], ["root", "/usr/sbin/cron -f"], ["learner", "-bash"], ["learner", "python3 sensor_logger.py"]];
    ps.forEach(([user, cmd], i) => this.procs.push({ pid: i === 0 ? 1 : i === 1 ? 2 : 300 + i * 97, user, cmd, cpu: cmd.startsWith("python") ? 12.5 : 0.1 * i, mem: cmd.startsWith("python") ? 3.2 : 0.4, ppid: i <= 1 ? 0 : i === 6 ? 785 : 1, state: cmd.startsWith("python") ? "R" : "S", vctx: 40 + i * 13, nvctx: i * 3 }));
    // Processes for the operating-system lessons.
    const more: Proc[] = [
      { pid: 14, user: "root", cmd: "[ksoftirqd/0]", cpu: 0.2, mem: 0, ppid: 2, state: "S", vctx: 5120, nvctx: 2 },
      { pid: 152, user: "root", cmd: "[irq/45-gpio-button]", cpu: 0.0, mem: 0, ppid: 2, policy: "FF", rtprio: 50, state: "S", vctx: 88, nvctx: 0 },
      { pid: 1031, user: "learner", cmd: "camera_app", cpu: 31.0, mem: 8.4, ppid: 785, state: "R", threads: ["camera_app", "capture", "encode", "network"], vctx: 900, nvctx: 4100 },
      { pid: 1044, user: "learner", cmd: "backup.sh", cpu: 45.2, mem: 1.1, ppid: 785, state: "R", vctx: 12, nvctx: 6800 },
      { pid: 1059, user: "learner", cmd: "motor_ctrl", cpu: 4.0, mem: 0.6, ppid: 785, state: "S", vctx: 15000, nvctx: 310 },
    ];
    this.procs.push(...more);
    for (const p of this.procs) this.procFiles(p);
  }

  /** Live /proc/PID files for a process. */
  procFiles(p: Proc) {
    const policyName = { TS: "SCHED_OTHER (normal)", FF: "SCHED_FIFO (real-time)", RR: "SCHED_RR (real-time)" };
    const stateName = { R: "R (running)", S: "S (sleeping)", D: "D (disk sleep)", Z: "Z (zombie)", T: "T (stopped)" };
    this.dyn(`/proc/${p.pid}/status`, () => `Name:\t${p.cmd.replace(/^\[|\]$/g, "").split(" ")[0].split("/").pop()}\nState:\t${stateName[p.state ?? "S"]}\nPid:\t${p.pid}\nPPid:\t${p.ppid ?? 1}\nUid:\t${p.user === "root" ? 0 : 1000}\nThreads:\t${p.threads?.length ?? 1}\nVmRSS:\t${Math.round(p.mem * 9480)} kB\nvoluntary_ctxt_switches:\t${p.vctx ?? 0}\nnonvoluntary_ctxt_switches:\t${p.nvctx ?? 0}\n`);
    this.dyn(`/proc/${p.pid}/sched`, () => `${p.cmd.split(" ")[0]} (${p.pid})\npolicy: ${policyName[p.policy ?? "TS"]}\nnice: ${p.nice ?? 0}\nprio: ${p.policy && p.policy !== "TS" ? 99 - (p.rtprio ?? 1) : 120 + (p.nice ?? 0)}\nse.load.weight: ${Math.round(1024 / 1.25 ** (p.nice ?? 0))}\nnr_switches: ${(p.vctx ?? 0) + (p.nvctx ?? 0)}\n`);
    this.dyn(`/proc/${p.pid}/cmdline`, () => p.cmd + "\n");
    // Open files: 0 stdin, 1 stdout, 2 stderr, then whatever the program opened.
    const fds: Record<number, string[]> = {
      785: ["/dev/pts/0", "/dev/pts/0", "/dev/pts/0"],
      882: ["/dev/null", "/home/learner/projects/sensor.log", "/dev/pts/0", "/dev/i2c-1"],
      1031: ["/dev/null", "/var/log/camera.log", "/var/log/camera.log", "/dev/video0", "socket:[20481]", "pipe:[19876]", "anon_inode:[eventfd]"],
      1059: ["/dev/null", "pipe:[19876]", "/dev/null", "/dev/gpiochip0", "/dev/ttyS0"],
    };
    if (fds[p.pid]) fds[p.pid].forEach((target, fd) => {
      const n = this.writeNew(`/proc/${p.pid}/fd/${fd}`, "", 0o700, p.user);
      n.link = target; n.read = () => `(file descriptor ${fd} of process ${p.pid} points to ${target})\n`;
    });
    if (p.pid === 1031) this.dyn(`/proc/${p.pid}/maps`, () => [
      "00400000-00452000 r-xp 00000000 b3:02 4012  /usr/bin/camera_app      <- code (text): read + execute",
      "00462000-00464000 rw-p 00052000 b3:02 4012  /usr/bin/camera_app      <- global variables (data, bss)",
      "01a3c000-01e5d000 rw-p 00000000 00:00 0     [heap]                   <- malloc() memory, grows up",
      "7f8a100000-7f8a2a0000 r-xp 00000000 b3:02 811  /usr/lib/libc.so.6     <- shared library code",
      "7f8a400000-7f8a800000 rw-p 00000000 00:00 0     [stack:capture]          <- a thread's own stack",
      "7ffd5e000000-7ffd5e021000 rw-p 00000000 00:00 0 [stack]               <- main thread stack, grows down",
    ].join("\n") + "\n");
  }

  findProc(pid: number) { return this.procs.find((p) => p.pid === pid); }

  /** Remove a process and its /proc folder. */
  removeProc(pid: number) {
    const i = this.procs.findIndex((p) => p.pid === pid);
    if (i >= 0) this.procs.splice(i, 1);
    this.find("/proc")?.children.delete(String(pid));
  }

  private dyn(path: string, read: () => string, write?: (t: string) => string | null, mode = 0o444) {
    const n = this.writeNew(path, "", write ? mode | 0o200 : mode, "root");
    n.read = read;
    if (write) n.write = write;
    return n;
  }

  uptime() { return 754.2 + (Date.now() - this.startedAt) / 1000; }
  now() { return new Date(BOOT.getTime() + this.uptime() * 1000); }

  // ---------------------------------------------------------------- GPIO through /sys

  private gpioExport(text: string, on: boolean): string | null {
    const n = Number(text.trim());
    if (!Number.isInteger(n) || n < 0 || n > 53) return "write error: Invalid argument";
    const base = `/sys/class/gpio/gpio${n}`;
    if (on) {
      if (this.gpio.has(n) || this.gpioClaimed.has(n)) return "write error: Device or resource busy";
      this.gpio.set(n, { direction: "in", value: 0 });
      this.mkdirs(base, 0o755, "root");
      this.dyn(`${base}/direction`, () => `${this.gpio.get(n)?.direction ?? "in"}\n`, (t) => {
        const v = t.trim();
        if (v !== "in" && v !== "out") return "write error: Invalid argument";
        this.gpio.get(n)!.direction = v; this.onChange?.(); return null;
      }, 0o644);
      this.dyn(`${base}/value`, () => `${this.gpioValue(n)}\n`, (t) => {
        const g = this.gpio.get(n)!;
        if (g.direction !== "out") return "write error: Operation not permitted (set direction to out first)";
        const v = t.trim();
        if (v !== "0" && v !== "1") return "write error: Invalid argument";
        g.value = v === "1" ? 1 : 0;
        if (n === 17 && g.value === 1 && this.buttonPressed && g.direction === "out") this.ledFollowedButton = true;
        this.onChange?.(); return null;
      }, 0o644);
      this.dmesg.push(`[${this.uptime().toFixed(6).padStart(12)}] gpio-${n}: exported to user space`);
    } else {
      if (!this.gpio.has(n)) return "write error: Invalid argument";
      this.gpio.delete(n);
      this.find("/sys/class/gpio")!.children.delete(`gpio${n}`);
    }
    this.onChange?.();
    return null;
  }

  /** What reading a GPIO's value gives: the LED line returns what was written, the button its level. */
  gpioValue(n: number): 0 | 1 {
    const g = this.gpio.get(n);
    if (!g) return 0;
    if (g.direction === "out") return g.value;
    if (n === 27) { if (this.buttonPressed) this.sawButtonPressed = true; return this.buttonPressed ? 0 : 1; }
    return 0;
  }

  /** The LED on GPIO 17 is lit when the line is an output driven high. */
  ledOn() { const g = this.gpio.get(17); return !!g && g.direction === "out" && g.value === 1; }

  setButton(pressed: boolean) {
    if (pressed === this.buttonPressed) return;
    // A kernel driver that requested the button's IRQ gets the edges (bounces included) and does the counting.
    if (this.buttonEdge?.(pressed)) { this.buttonPressed = pressed; this.onChange?.(); return; }
    if (pressed) this.irqCount++;
    this.buttonPressed = pressed; this.onChange?.();
  }
  /** Set by the kernel model: delivers a button change to a driver's interrupt handler. Returns true if one handled it. */
  buttonEdge: ((pressed: boolean) => boolean) | null = null;
  /** The TMP102 temperature sensor at 0x48 on I2C bus 1: its temperature (the panel slider sets it) and its other registers. */
  tempC = 24.5;
  tmp102 = new Map<number, number>([[1, 0x60a0], [2, 0x4b00], [3, 0x5000]]);
  /** Read a 16-bit register of an I2C chip, most significant byte first as the chip sends it; null if no chip answers (NACK). */
  i2cRead(bus: number, addr: number, reg: number): number | null {
    if (bus !== 1 || addr !== 0x48) return null;
    if (reg === 0) return ((Math.round(this.tempC / 0.0625) & 0xfff) << 4) & 0xffff;
    return this.tmp102.get(reg & 3) ?? 0;
  }
  i2cWrite(bus: number, addr: number, reg: number, val: number): boolean {
    if (bus !== 1 || addr !== 0x48) return false;
    if (reg >= 1 && reg <= 3) this.tmp102.set(reg, val & 0xffff);
    return true;
  }
  /** Name shown for IRQ 45 in /proc/interrupts (the driver that requested it). */
  irqName = "gpio-button";
  /** Signals sent with kill (and Ctrl+C caught by trap), for lesson checks. */
  signals: { pid: number; sig: string }[] = [];
  /** Interrupts from the button (GPIO 27 is wired to IRQ 45). */
  irqCount = 3;
  /** The button counts seen each time /proc/interrupts was read. */
  irqReads: number[] = [];

  // ---------------------------------------------------------------- paths

  resolve(path: string): string {
    if (!path) return this.cwd;
    const home = this.env.HOME;
    if (path === "~" || path.startsWith("~/")) path = home + path.slice(1);
    const parts = (path.startsWith("/") ? path : `${this.cwd}/${path}`).split("/");
    const out: string[] = [];
    for (const p of parts) {
      if (!p || p === ".") continue;
      if (p === "..") out.pop(); else out.push(p);
    }
    return "/" + out.join("/");
  }

  find(abs: string): FileNode | null {
    let n = this.root;
    for (const p of abs.split("/").filter(Boolean)) {
      if (n.kind !== "dir") return null;
      const c = n.children.get(p);
      if (!c) return null;
      n = c;
    }
    return n;
  }

  parentOf(abs: string): { parent: FileNode | null; name: string } {
    const i = abs.lastIndexOf("/");
    return { parent: this.find(abs.slice(0, i) || "/"), name: abs.slice(i + 1) };
  }

  mkdirs(abs: string, mode = 0o755, owner = this.user): FileNode {
    let n = this.root;
    for (const p of abs.split("/").filter(Boolean)) {
      let c = n.children.get(p);
      if (!c) { c = dir(p, mode, owner); n.children.set(p, c); }
      n = c;
    }
    return n;
  }

  writeNew(abs: string, content: string, mode = 0o644, owner = this.user): FileNode {
    const { name } = this.parentOf(abs);
    const parent = this.mkdirs(abs.slice(0, abs.lastIndexOf("/")) || "/", 0o755, "root");
    const n: FileNode = { kind: "file", name, mode, owner, content, children: new Map(), mtime: new Date() };
    parent.children.set(name, n);
    return n;
  }

  // ---------------------------------------------------------------- permissions

  isRoot() { return this.user === "root"; }

  can(n: FileNode, what: "r" | "w" | "x"): boolean {
    if (this.isRoot()) return what !== "x" || n.kind === "dir" || (n.mode & 0o111) !== 0;
    // The learner is in the gpio group, so /sys/class/gpio is theirs to read and write.
    if (this.inGpioTree(n) && what !== "x") return true;
    const bit = what === "r" ? 4 : what === "w" ? 2 : 1;
    const shift = n.owner === this.user ? 6 : 0;
    return ((n.mode >> shift) & bit) !== 0;
  }

  private inGpioTree(n: FileNode) {
    const g = this.find("/sys/class/gpio");
    if (!g) return false;
    const walk = (d: FileNode): boolean => d === n || [...d.children.values()].some(walk);
    return walk(g);
  }
}

function dir(name: string, mode: number, owner: string): FileNode {
  return { kind: "dir", name, mode, owner, content: "", children: new Map(), mtime: new Date() };
}

export function modeString(n: FileNode): string {
  const t = n.link ? "l" : n.kind === "dir" ? "d" : n.kind === "dev" ? "c" : "-";
  let s = "";
  for (let i = 2; i >= 0; i--) {
    const b = (n.mode >> (i * 3)) & 7;
    s += (b & 4 ? "r" : "-") + (b & 2 ? "w" : "-") + (b & 1 ? "x" : "-");
  }
  if (n.mode & 0o1000) s = s.slice(0, 8) + "t";
  return t + s;
}
