// Basic Linux lessons. Each one teaches the idea first (theory), then gives tasks that
// are checked against what the learner actually did in the terminal.

import type { Shell } from "./shell";
import { committed, repoAt } from "./git";
import { DRIVER_LESSONS } from "./driverLessons";
import { IMAGE_LESSONS } from "./imageLessons";

export interface LinuxTask {
  /** What to do, in plain words. */
  text: string;
  /** A command that does it, shown on "Show me". */
  hint: string;
  /** An example script for this task, shown with a Copy button. */
  code?: string;
  /** True once the learner has done it. */
  done: (sh: Shell) => boolean;
}

/** A complete worked example: an optional script file, what you type, and exactly what you see. */
export interface WorkedExample {
  title: string;
  /** A script saved in the home folder (made executable) before the commands run. */
  file?: { name: string; text: string };
  /** The command lines typed, one per line. */
  cmd: string;
  /** The output, exactly as the terminal prints it (checked by the tests). */
  out: string;
  /** Why it works, in a sentence or two. */
  note: string;
  /** false: don't check this one in the simulated terminal (for example, it needs a real board). */
  check?: false;
  /** In two-terminal lessons: type this one into the board's terminal. */
  on?: "board";
}

export interface LinuxConcept {
  title: string;
  /** Paragraphs of plain explanation. */
  body: string[];
  /** A worked example: what you type, what you see. */
  example?: { cmd: string; out: string; note: string };
  /** A small comparison table: the first row is the header. */
  table?: string[][];
  /** Which layer of the diagram this section is about. */
  layer?: "hardware" | "kernel" | "syscall" | "user" | "boot";
  /** Several complete worked examples for this section. */
  examples?: WorkedExample[];
  /** An interactive simulator shown in this section. */
  sim?: "scheduler" | "race" | "tcpudp";
}

export interface LinuxLesson {
  slug: string;
  /** Which part of the Linux track this lesson belongs to. */
  track?: "Basic Linux" | "Shell scripting" | "How Linux works" | "Programming the board" | "Networking" | "Professional workflow" | "Kernel and drivers" | "Building Linux images";
  /** "pc": the terminal is the developer PC, which reaches the board over the network. */
  machine?: "pc";
  /** Show a second terminal, logged in to the board, under the PC's (networking lessons). */
  boardTerminal?: boolean;
  title: string;
  goal: string;
  /** Why an embedded developer needs this. */
  why: string;
  terms: { term: string; meaning: string }[];
  concepts: LinuxConcept[];
  tasks: LinuxTask[];
  mistakes: string[];
  /** Show the LED and button panel next to the terminal. */
  hardware?: boolean;
  /** Put a Buildroot tree and a BR2_EXTERNAL tree in the PC's home folder, and show the menuconfig panel. */
  buildroot?: boolean;
  /** Put a Yocto (Poky) tree in the PC's home folder. */
  yocto?: boolean;
  /** Show the TMP102 temperature slider in the board panel. */
  sensor?: boolean;
  /** Show the Linux layer diagram at the top of the theory. */
  diagram?: "layers";
  /** A cheat sheet: the first row is the header. */
  quickRef?: string[][];
  /** Error messages learners will meet, and how to fix each. */
  troubleshoot?: { error: string; why: string; fix: string }[];
  /** How to do this lesson on a real Jetson Orin Nano: paragraphs, then commands. */
  jetson?: { notes: string[]; cmds?: string };
  /** Interview questions with model answers. */
  interview?: { q: string; a: string }[];
}

/** Did the learner run a command whose words match? (successful runs only unless any is true) */
const ran = (sh: Shell, re: RegExp, any = false) => sh.log.some((e) => re.test(e.line.trim()) && (any || e.status === 0));
const exists = (sh: Shell, path: string) => !!sh.sys.find(path);
const read = (sh: Shell, path: string) => sh.sys.find(path)?.content ?? "";
const file = (sh: Shell, name: string) => read(sh, `/home/learner/${name}`);
/** Runs of a command (any status) with what they printed. */
const runs = (sh: Shell, re: RegExp) => sh.log.filter((e) => re.test(e.line.trim()));
const did = (sh: Shell, ev: string) => sh.events.has(ev);


export const LINUX_LESSONS: LinuxLesson[] = [
  {
    slug: "what-is-linux",
    title: "0. What is Linux?",
    goal: "Understand what Linux is made of, the kernel and user space, and how a Linux board starts, before typing any commands.",
    why: "Every command you will type later is a request from user space to the kernel. Once you see the layers, errors like \"Permission denied\" or \"No such device\" stop being mysterious: you know which layer said no.",
    diagram: "layers",
    terms: [
      { term: "Kernel", meaning: "The core program of Linux. It owns the hardware: the CPU time, the memory, and every device. Linux, strictly speaking, is just the kernel." },
      { term: "User space", meaning: "Everything that is not the kernel: the shell, commands like ls, your own programs. They can't touch hardware directly; they ask the kernel." },
      { term: "System call", meaning: "The doorway between the two: a request like open, read or write that a program makes to the kernel." },
      { term: "Driver", meaning: "Kernel code that knows one piece of hardware, for example the GPIO controller. It is where the register writes you did on the STM32 happen." },
      { term: "Distribution (distro)", meaning: "The kernel plus all the user-space tools, packaged together: Raspberry Pi OS, Ubuntu, Debian, or a custom Yocto/Buildroot image." },
      { term: "Bootloader", meaning: "A small program (often U-Boot) that runs first after power-on and loads the kernel into memory." },
      { term: "Device tree", meaning: "A file that describes the board's hardware (which chip, which pins, which sensors) so one kernel can run on many boards." },
      { term: "MMU", meaning: "Memory Management Unit: hardware in the CPU that gives every program its own private memory, so one crashing program can't damage another." },
    ],
    concepts: [
      {
        title: "From the STM32 to Linux",
        layer: "hardware",
        body: [
          "On the STM32 your program was the only thing running. It wrote GPIOB->ODR directly, and if it crashed, everything stopped. That is called bare metal.",
          "A Linux board (Raspberry Pi, BeagleBone, STM32MP1) has a bigger processor with an MMU and runs many programs at once: a web server, a logger, your app, the shell. Letting all of them write registers directly would be chaos, so one program, the kernel, is put in charge of the hardware and everyone else must ask it.",
        ],
        table: [
          ["", "STM32 (bare metal)", "Embedded Linux"],
          ["Programs running", "One: yours", "Many at the same time"],
          ["Who touches registers", "Your code, directly", "Only kernel drivers"],
          ["If your program crashes", "The whole chip stops", "Only that program stops"],
          ["Memory", "KB, shared by everything", "MB to GB, private per program"],
          ["Starts in", "Milliseconds", "Seconds"],
          ["Good at", "Exact timing, low power", "Networking, files, screens, many tasks"],
        ],
      },
      {
        title: "The kernel: the only one allowed to touch hardware",
        examples: [
          {"title": "Which kernel is running?", "cmd": "uname -r\nuname -m", "out": "6.12.0-embedded\naarch64", "note": "The version and the CPU it was built for. You'll need both when you build drivers."},
          {"title": "The kernel's own description", "cmd": "cat /proc/version", "out": "Linux version 6.12.0-embedded (gcc 14.2) #1 SMP PREEMPT", "note": "/proc/version isn't a real file: the kernel writes this text the moment you read it."},
          {"title": "The kernel's first words after power-on", "cmd": "dmesg | head -n 4", "out": "[    0.000000] Booting Linux on physical CPU 0x0\n[    0.000000] Linux version 6.12.0-embedded (gcc 14.2) #1 SMP PREEMPT\n[    0.000000] Machine model: Embedded Lab board (simulated)\n[    0.000000] Memory: 948056K/1048576K available", "note": "Every driver that loads says hello here. This is the first place to look when hardware doesn't work."},
        ],
        layer: "kernel",
        body: [
          "The CPU itself has two modes. Code in kernel mode can do anything: write any register, reach any memory. Code in user mode can't; if it tries, the CPU stops it and the kernel ends that program.",
          "The kernel runs in kernel mode and does four big jobs: it shares CPU time between programs (scheduling), gives each program its own memory, keeps the files, and runs the drivers that talk to the hardware.",
        ],
        example: { cmd: "uname -r\ncat /proc/version", out: "6.12.0-embedded\nLinux version 6.12.0-embedded (gcc 14.2) #1 SMP PREEMPT", note: "This asks the kernel which version it is. -r means release." },
      },
      {
        title: "User space: where your programs live",
        examples: [
          {"title": "The very first program", "cmd": "ps aux | head -n 2", "out": "USER       PID %CPU %MEM STAT COMMAND\nroot         1  0.0  0.4 S    /sbin/init", "note": "PID 1 (init) is the first user-space program. The kernel starts it, and it starts everything else."},
          {"title": "Your own shell is a process too", "cmd": "echo $$\nps aux | grep bash", "out": "785\nlearner    785  0.5  0.4 S    -bash", "note": "$$ is the PID of the shell you're typing in."},
        ],
        layer: "user",
        body: [
          "The shell, ls, grep, Python, and the C programs you will write all run in user mode. Each one is a process with its own private memory.",
          "That protection is why Linux is safe to experiment on: a bug in your program gets it killed with a message like \"Segmentation fault\" while the rest of the system keeps running.",
        ],
        example: { cmd: "ps aux", out: "USER       PID %CPU %MEM COMMAND\nroot         1  0.0  0.4 /sbin/init\n...\nlearner    882 12.5  3.2 python3 sensor_logger.py", note: "Every line is a user-space program. PID 1 is the first one the kernel starts." },
      },
      {
        title: "System calls: how user space asks the kernel",
        layer: "syscall",
        body: [
          "When a program wants hardware, a file or memory, it makes a system call. Follow one command all the way down, the one you will use in lesson 6 to light an LED:",
          "1) You type echo 1 > /sys/class/gpio/gpio17/value. The shell (user space) opens that file and writes \"1\" with the open and write system calls.  2) The CPU switches to kernel mode.  3) The kernel sees the file belongs to the GPIO driver and passes it the \"1\".  4) The driver writes the GPIO controller's output register, exactly like GPIOB->ODR |= (1<<0) on the STM32.  5) The LED turns on and the CPU goes back to user mode.",
          "So on Linux you still have registers; the driver just writes them for you, and your program uses files instead.",
        ],
      },
      {
        title: "Everything is a file",
        examples: [
          {"title": "Devices are files in /dev", "cmd": "ls /dev", "out": "gpiochip0  i2c-1  mmcblk0  mmcblk0p1  mmcblk0p2  null  random  spidev0.0  ttyS0  zero", "note": "ttyS0 is a serial port, i2c-1 an I2C bus, gpiochip0 the GPIO controller."},
          {"title": "Read live kernel information", "cmd": "grep -c processor /proc/cpuinfo\nhead -n 1 /proc/meminfo", "out": "2\nMemTotal:         948056 kB", "note": "Two cores and the total memory, read like ordinary text files."},
          {"title": "Read the CPU temperature", "cmd": "cat /sys/class/thermal/thermal_zone0/temp", "out": "46250", "note": "Millidegrees: 46250 means 46.25 °C. A driver fills this file in every time you read it."},
        ],
        layer: "kernel",
        body: [
          "The kernel shows almost everything as files, so the same few commands work on all of it: /dev holds devices (serial ports like /dev/ttyS0, I2C buses like /dev/i2c-1), /sys holds live driver settings like GPIO, and /proc holds live information about the kernel and processes.",
          "None of these are stored on the SD card. When you read them, the kernel makes up the answer on the spot.",
        ],
        example: { cmd: "ls /dev", out: "gpiochip0  i2c-1  mmcblk0  mmcblk0p1  mmcblk0p2  null  random  spidev0.0  ttyS0  zero", note: "Each name is a door into a driver." },
      },
      {
        title: "How a Linux board starts",
        examples: [
          {"title": "The boot partition", "cmd": "ls /boot", "out": "board.dtb  config.txt  Image  overlays/  u-boot.bin", "note": "u-boot.bin is the bootloader, Image is the kernel, board.dtb is the device tree. overlays/ holds small additions to the device tree (lesson 24)."},
          {"title": "How the kernel is started", "cmd": "cat /boot/config.txt", "out": "# Board firmware settings\nenable_uart=1\ndtparam=i2c_arm=on", "note": "The bootloader reads this to know which kernel and device tree to load, and what to pass to the kernel."},
        ],
        layer: "boot",
        body: [
          "1) Power on: a tiny program in the chip's ROM runs and finds the boot device (SD card, eMMC or flash).  2) The bootloader (U-Boot) starts, sets up the RAM and loads two files into memory: the kernel (Image) and the device tree (.dtb).  3) The kernel starts, reads the device tree to learn what hardware exists, and loads the right drivers. You see this in dmesg.  4) The kernel mounts the root file system and starts the first user-space program, init (usually systemd), with PID 1.  5) init starts services (network, SSH, your app) and finally a login prompt. Then you get a shell.",
          "Compare that with the STM32: there, reset jumps straight to your Reset_Handler and main(). On Linux there are several stages first, which is why it takes seconds instead of milliseconds.",
        ],
        example: { cmd: "ls /boot", out: "board.dtb  config.txt  Image  overlays/  u-boot.bin", note: "The bootloader, the kernel and the device tree, sitting on the boot partition." },
      },
    ],
    tasks: [
      { text: "Ask the kernel its version.", hint: "uname -r", done: (sh) => ran(sh, /^uname\b/) || ran(sh, /^cat\s+\/proc\/version/) },
      { text: "Look at the boot files: bootloader, kernel and device tree.", hint: "ls /boot", done: (sh) => ran(sh, /^ls\s+(-\w+\s+)?\/boot\/?$/) },
      { text: "See the user-space programs that are running.", hint: "ps aux", done: (sh) => ran(sh, /^ps\b/) },
      { text: "See the devices the kernel offers as files.", hint: "ls /dev", done: (sh) => ran(sh, /^ls\s+(-\w+\s+)?\/dev\/?$/) },
      { text: "Read the first kernel messages from boot.", hint: "dmesg | head", done: (sh) => ran(sh, /^dmesg\b/) },
    ],
    quickRef: [
      ["Command", "Shows you"],
      ["uname -r", "the kernel version"],
      ["uname -m", "the CPU architecture"],
      ["cat /proc/version", "the kernel and how it was built"],
      ["dmesg | head", "the first kernel messages from boot"],
      ["ps aux", "the user-space programs"],
      ["ls /dev", "devices as files"],
      ["ls /boot", "bootloader, kernel, device tree"],
      ["cat /sys/class/thermal/thermal_zone0/temp", "CPU temperature (millidegrees)"],
    ],
    troubleshoot: [
      {"error": "dmesg: read kernel buffer failed: Operation not permitted", "why": "Many systems only let root read the kernel log.", "fix": "sudo dmesg"},
      {"error": "cat: /proc/1234/status: No such file or directory", "why": "That process has finished, so its /proc folder is gone.", "fix": "Find the current PID with ps aux."},
    ],
    mistakes: [
      "Thinking Linux = Ubuntu: Ubuntu is one distribution. Linux is the kernel inside it, and the same kernel runs your phone, routers and the Raspberry Pi.",
      "Expecting to write registers from your program like on the STM32: on Linux the kernel blocks that. You go through a driver (files in /dev or /sys) instead.",
      "Using Linux where a microcontroller fits better: for exact microsecond timing or battery life, a bare-metal MCU is often the right choice. Many products use both.",
    ],
  },
  {
    slug: "navigation",
    title: "1. Finding your way around",
    goal: "Know where you are, look around, and move between folders.",
    why: "On a board you usually have no desktop, only a terminal over SSH or a serial cable. Moving around the file system is the first thing you do every time you log in.",
    terms: [
      { term: "Terminal / shell", meaning: "The text window where you type commands. The shell (here bash) is the program that reads what you type and runs it." },
      { term: "Prompt", meaning: "The text before your cursor: learner@embedded-lab:~$ means user learner, on the machine embedded-lab, in folder ~ (your home). $ means a normal user; # means root." },
      { term: "Directory", meaning: "Linux's word for a folder." },
      { term: "Path", meaning: "The address of a file. /home/learner/notes.txt starts at the very top (/) and goes down one folder at a time." },
      { term: "~ (tilde)", meaning: "Short for your home folder, here /home/learner." },
      { term: ". and ..", meaning: ". is the folder you are in, .. is the folder above it." },
    ],
    concepts: [
      {
        title: "Everything hangs from one tree",
        examples: [
          {"title": "The top of the tree", "cmd": "ls /", "out": "bin/  boot/  dev/  etc/  home/  lib/  mnt/  opt/  proc/  root/  sbin/  srv/  sys/  tmp/  usr/  var/", "note": "Every path on the board starts somewhere in this list."},
          {"title": "Look inside a folder without going there", "cmd": "ls /home", "out": "learner/", "note": "Each user gets a folder in /home. Here there is only learner."},
          {"title": "The settings folder", "cmd": "ls /etc", "out": "fstab  group  hostname  hosts  os-release  passwd  shadow", "note": "Plain text files that set up the system: the hostname, users, network names."},
          {"title": "See the shape of a folder", "cmd": "tree projects", "out": "projects\n├── blink.sh\n└── sensor.log", "note": "tree draws the folders and files below a folder. It's great for seeing a project at a glance."},
        ],
        body: [
          "Windows has C:, D: and so on. Linux has a single tree that starts at / (called root). Every file, every USB stick, even hardware, appears somewhere under /.",
          "Folders you will meet on every board: /home (users' files), /etc (settings), /dev (devices), /sys and /proc (live information from the kernel), /boot (the kernel and boot settings).",
        ],
        example: { cmd: "ls /", out: "bin/  boot/  dev/  etc/  home/  lib/  mnt/  opt/  proc/  root/  sbin/  srv/  sys/  tmp/  usr/  var/", note: "ls with a path lists that folder instead of the one you are in. A / after a name marks a folder." },
      },
      {
        title: "Absolute and relative paths",
        examples: [
          {"title": "Down one level and back up", "cmd": "cd projects\npwd\ncd ..\npwd", "out": "/home/learner/projects\n/home/learner", "note": ".. always means \"the folder above this one\"."},
          {"title": "Two levels up in one go", "cmd": "cd /home/learner/projects\ncd ../..\npwd", "out": "/home", "note": "../.. is the folder above the folder above."},
          {"title": "Absolute paths work from anywhere", "cmd": "cd /etc\npwd\ncd /home/learner/projects\npwd", "out": "/etc\n/home/learner/projects", "note": "Because they start at /, it doesn't matter where you were."},
          {"title": "Going home", "cmd": "cd /var/log\ncd\npwd", "out": "/home/learner", "note": "cd with nothing after it always goes home. cd ~ does the same."},
          {"title": "A folder that isn't there", "cmd": "cd project", "out": "bash: cd: project: No such file or directory", "note": "One letter wrong is a different name. Use ls to see the exact spelling, or press Tab to complete it."},
        ],
        body: [
          "An absolute path starts with / and works from anywhere: cd /etc always goes to /etc.",
          "A relative path starts from where you are now: if you are in /home/learner, cd projects goes to /home/learner/projects. cd .. goes up one level.",
        ],
        example: { cmd: "cd projects\npwd", out: "/home/learner/projects", note: "pwd (print working directory) answers \"where am I?\"" },
      },
      {
        title: "Hidden files",
        examples: [
          {"title": "ls hides dot files", "cmd": "ls\nls -a", "out": "drivers/  net/  notes.txt  projects/\n.bashrc  drivers/  net/  notes.txt  projects/", "note": "Same folder, two answers. .bashrc was there all along."},
          {"title": "Read a hidden settings file", "cmd": "cat .bashrc", "out": "# ~/.bashrc: runs when you open a shell\nexport EDITOR=nano\nalias ll='ls -l'", "note": "bash runs this file every time you log in. People put their shortcuts and settings here."},
          {"title": "Find every file below a folder", "cmd": "find projects", "out": "projects\nprojects/blink.sh\nprojects/sensor.log", "note": "find lists every file and folder under a path, hidden ones too."},
        ],
        body: ["A name that starts with a dot, like .bashrc, is hidden. It is not secret; ls just skips it unless you add -a (all). Settings files are usually hidden so they don't clutter your folder."],
        example: { cmd: "ls -a", out: ".bashrc  notes.txt  projects/", note: "-a is an option. Options change how a command behaves and usually start with -." },
      },
    ],
    tasks: [
      { text: "Print the folder you are in.", hint: "pwd", done: (sh) => ran(sh, /^pwd$/) },
      { text: "List what is in your home folder.", hint: "ls", done: (sh) => ran(sh, /^ls(\s|$)/) },
      { text: "Show hidden files too.", hint: "ls -a", done: (sh) => ran(sh, /^ls\s+(-\w*a|--all)/) },
      { text: "Go into the projects folder.", hint: "cd projects", done: (sh) => ran(sh, /^cd\s+(\S*\/)?projects\/?$/) },
      { text: "Jump to /etc using an absolute path, and list it.", hint: "cd /etc", done: (sh) => ran(sh, /^cd\s+\/etc\/?$/) },
      { text: "Come back home in one step.", hint: "cd ~", done: (sh) => ran(sh, /^cd(\s+~\/?)?$/) && sh.sys.cwd === "/home/learner" },
    ],
    quickRef: [
      ["Command", "What it does"],
      ["pwd", "print the folder you are in"],
      ["ls", "list this folder"],
      ["ls -a", "include hidden (dot) files"],
      ["ls PATH", "list another folder"],
      ["cd DIR", "go into DIR"],
      ["cd ..", "up one level"],
      ["cd  or  cd ~", "go home"],
      ["cd /etc", "absolute path: from the top"],
      ["tree DIR", "draw the folders below DIR"],
      ["find DIR", "list every file below DIR"],
    ],
    troubleshoot: [
      {"error": "bash: cd: project: No such file or directory", "why": "The name is spelled differently (often a missing letter or capital).", "fix": "ls to see the real name, or type the start and press Tab."},
      {"error": "bash: cd/etc: No such file or directory", "why": "No space between the command and its argument.", "fix": "cd /etc"},
      {"error": "bash: cd: notes.txt: Not a directory", "why": "cd only goes into folders.", "fix": "Use cat notes.txt to read a file."},
      {"error": "ls: cannot access 'x': No such file or directory", "why": "There's nothing with that name where you are.", "fix": "pwd to check where you are; use an absolute path if needed."},
    ],
    mistakes: [
      "cd/etc (no space): the shell looks for a command called \"cd/etc\". Commands and their arguments are always separated by spaces.",
      "Typing Projects instead of projects: Linux names are case sensitive, so they are two different names.",
      "Getting lost: pwd tells you where you are, and cd with nothing after it always takes you home.",
    ],
  },
  {
    slug: "files",
    title: "2. Making and changing files",
    goal: "Create folders and files, copy, move, rename and delete them.",
    why: "You will set up project folders, edit config files, back up a file before changing it, and clean up logs, all from the command line.",
    terms: [
      { term: "mkdir", meaning: "make directory. mkdir -p a/b/c makes the parents too." },
      { term: "touch", meaning: "Creates an empty file (or updates the time on an existing one)." },
      { term: "> and >>", meaning: "Redirection. Instead of printing to the screen, > writes the output into a file (replacing it), >> adds to the end." },
      { term: "cp / mv / rm", meaning: "copy, move (also used to rename), remove." },
    ],
    concepts: [
      {
        title: "Writing a file without an editor",
        examples: [
          {"title": "> replaces, >> adds", "cmd": "echo one > t.txt\necho two > t.txt\ncat t.txt\necho three >> t.txt\ncat t.txt", "out": "two\ntwo\nthree", "note": "After the second > only \"two\" is left. >> kept it and added a line."},
          {"title": "An empty file with touch", "cmd": "touch empty.txt\nwc -c empty.txt", "out": "0 empty.txt", "note": "wc -c counts bytes: zero. Handy for creating a file a program expects to exist."},
          {"title": "Several lines at once", "cmd": "printf 'ssid=lab\\nchannel=6\\n' > wifi.conf\ncat wifi.conf", "out": "ssid=lab\nchannel=6", "note": "printf understands \\n as \"new line\", so one command writes a whole small config."},
          {"title": "A folder inside a folder inside a folder", "cmd": "mkdir -p lab/logs/old\ntree lab", "out": "lab\n└── logs/\n    └── old/", "note": "-p makes every missing folder on the way. Without it, mkdir fails if lab doesn't exist yet."},
        ],
        body: [
          "echo prints text. Add > file and the text goes into the file instead of the screen. This is how scripts and setup instructions write config files.",
          "Careful: > replaces the whole file. Use >> when you want to add a line.",
        ],
        example: { cmd: "echo \"led=on\" > config.txt\necho \"speed=50\" >> config.txt\ncat config.txt", out: "led=on\nspeed=50", note: "cat (concatenate) prints a file." },
      },
      {
        title: "Copy, move and rename",
        examples: [
          {"title": "Back up before you edit", "cmd": "echo led=on > config.txt\ncp config.txt config.txt.bak\ncat config.txt.bak", "out": "led=on", "note": "If your change goes wrong, cp config.txt.bak config.txt puts the old one back."},
          {"title": "Rename a file", "cmd": "mkdir lab\ntouch lab/a.txt\nmv lab/a.txt lab/b.txt\nls lab", "out": "b.txt", "note": "mv to a new name in the same folder is a rename."},
          {"title": "Move a file into a folder", "cmd": "mkdir -p lab/backup\ntouch lab/x.txt\nmv lab/x.txt lab/backup/\nls lab/backup", "out": "x.txt", "note": "When the target is a folder, mv puts the file inside it and keeps its name."},
          {"title": "Copying a folder needs -r", "cmd": "cp projects copy\ncp -r projects copy\nls copy", "out": "cp: -r not specified; omitting directory 'projects'\nblink.sh  sensor.log", "note": "-r (recursive) copies the folder and everything in it."},
        ],
        body: [
          "cp source destination makes a copy. A common habit before editing a config: cp config.txt config.txt.bak.",
          "mv does two jobs: mv a.txt b.txt renames, and mv a.txt backup/ moves it into a folder.",
        ],
      },
      {
        title: "Deleting is permanent",
        examples: [
          {"title": "Delete a file", "cmd": "touch old.log\nrm old.log\nls old.log", "out": "ls: cannot access 'old.log': No such file or directory", "note": "No question, no undo. ls proves it's gone."},
          {"title": "rm won't delete a folder by itself", "cmd": "mkdir lab\nrm lab", "out": "rm: cannot remove 'lab': Is a directory (use rm -r for folders)", "note": "A safety net: you must say -r to delete a folder."},
          {"title": "rmdir only removes empty folders", "cmd": "mkdir -p lab/inside\nrmdir lab\nrmdir lab/inside\nrmdir lab\nls lab", "out": "rmdir: failed to remove 'lab': Directory not empty\nls: cannot access 'lab': No such file or directory", "note": "rmdir is the safe way to tidy up: it refuses if anything is still inside."},
          {"title": "Delete a folder and everything in it", "cmd": "mkdir -p lab/logs\ntouch lab/logs/a.log lab/logs/b.log\nrm -r lab\nls lab", "out": "ls: cannot access 'lab': No such file or directory", "note": "rm -r is powerful. Read the path twice before pressing Enter."},
        ],
        body: ["There is no recycle bin in the terminal. rm file deletes a file, rm -r folder deletes a folder and everything in it. Check with ls before you press Enter."],
      },
    ],
    tasks: [
      { text: "Make a folder called lab.", hint: "mkdir lab", done: (sh) => sh.sys.find("/home/learner/lab")?.kind === "dir" },
      { text: "Create lab/config.txt containing the line led=on.", hint: "echo \"led=on\" > lab/config.txt", done: (sh) => /led=on/.test(read(sh, "/home/learner/lab/config.txt")) },
      { text: "Add a second line speed=50 without losing the first.", hint: "echo \"speed=50\" >> lab/config.txt", done: (sh) => /led=on[\s\S]*speed=50/.test(read(sh, "/home/learner/lab/config.txt")) },
      { text: "Make a backup copy called lab/config.bak.", hint: "cp lab/config.txt lab/config.bak", done: (sh) => /speed=50/.test(read(sh, "/home/learner/lab/config.bak")) },
      { text: "Rename lab/config.bak to lab/old.txt.", hint: "mv lab/config.bak lab/old.txt", done: (sh) => exists(sh, "/home/learner/lab/old.txt") && !exists(sh, "/home/learner/lab/config.bak") },
      { text: "Delete lab/old.txt.", hint: "rm lab/old.txt", done: (sh) => ran(sh, /^rm\s/) && !exists(sh, "/home/learner/lab/old.txt") && exists(sh, "/home/learner/lab/config.txt") },
    ],
    quickRef: [
      ["Command", "What it does"],
      ["mkdir DIR", "make a folder"],
      ["mkdir -p a/b/c", "make a folder and its parents"],
      ["touch F", "make an empty file"],
      ["echo text > F", "write F (replaces it)"],
      ["echo text >> F", "add a line to F"],
      ["cat F", "print F"],
      ["cp A B", "copy"],
      ["cp -r DIR NEW", "copy a folder"],
      ["mv A B", "rename or move"],
      ["rm F", "delete a file"],
      ["rm -r DIR", "delete a folder and its contents"],
      ["rmdir DIR", "delete an empty folder"],
    ],
    troubleshoot: [
      {"error": "rm: cannot remove 'lab': Is a directory", "why": "rm deletes files; folders need -r.", "fix": "rm -r lab (after checking what's inside with ls lab)."},
      {"error": "cp: -r not specified; omitting directory 'projects'", "why": "Copying a folder needs -r.", "fix": "cp -r projects copy"},
      {"error": "rmdir: failed to remove 'lab': Directory not empty", "why": "rmdir only removes empty folders.", "fix": "Empty it first, or rm -r lab."},
      {"error": "mkdir: cannot create directory 'a/b': No such file or directory", "why": "The parent folder a doesn't exist.", "fix": "mkdir -p a/b"},
      {"error": "My file lost its old lines", "why": "> replaces the file.", "fix": "Use >> to add. Make a .bak copy before changing important files."},
    ],
    mistakes: [
      "Using > when you meant >>: the file is replaced and the old lines are gone.",
      "rm on a folder without -r: rm refuses, which is a safety net. Only add -r when you really want the whole folder gone.",
      "Spaces in names: my file.txt is two arguments. Use quotes (\"my file.txt\") or avoid spaces.",
    ],
  },
  {
    slug: "reading",
    title: "3. Reading and searching",
    goal: "Read long files, find the lines that matter, and chain commands with pipes.",
    why: "Debugging a board is mostly reading logs: the kernel log, your program's output, sensor logs. You need the one warning among thousands of lines.",
    terms: [
      { term: "head / tail", meaning: "The first or last lines of a file. -n 5 picks how many." },
      { term: "grep", meaning: "Prints only the lines that contain a word. -i ignores case, -n shows line numbers, -c counts." },
      { term: "wc", meaning: "word count: lines, words and bytes. wc -l counts lines." },
      { term: "| (pipe)", meaning: "Sends the output of one command into the next one, instead of to the screen." },
      { term: "dmesg", meaning: "Shows the kernel's messages: drivers loading, USB devices plugged in, errors." },
    ],
    concepts: [
      {
        title: "Only the part you need",
        examples: [
          {"title": "The first lines", "cmd": "head -n 3 projects/sensor.log", "out": "2026-12-17 08:00 temp=21.0C\n2026-12-17 08:15 temp=22.0C\n2026-12-17 08:30 temp=22.9C", "note": "Logs start with the oldest lines, so head shows when it started."},
          {"title": "The newest lines", "cmd": "tail -n 2 projects/sensor.log", "out": "2026-12-17 13:30 temp=23.6C\n2026-12-17 13:45 temp=23.9C", "note": "Logs grow at the bottom, so tail shows what happened last."},
          {"title": "Lines from the middle", "cmd": "head -n 19 projects/sensor.log | tail -n 3", "out": "2026-12-17 12:00 temp=18.6C\n2026-12-17 12:15 temp=33.3C WARNING overheat\n2026-12-17 12:30 temp=20.2C", "note": "Take the first 19 lines, then keep the last 3 of those: lines 17 to 19."},
          {"title": "How big is it?", "cmd": "wc -l projects/sensor.log\nwc -w notes.txt", "out": "24 projects/sensor.log\n18 notes.txt", "note": "-l counts lines, -w counts words. Check before you cat a file."},
        ],
        body: ["A log can be thousands of lines. tail shows the newest lines (logs grow at the bottom), head shows the start."],
        example: { cmd: "tail -n 3 projects/sensor.log", out: "2026-12-17 13:15 temp=23.0C\n2026-12-17 13:30 temp=23.6C\n2026-12-17 13:45 temp=23.9C", note: "-n 3 means three lines." },
      },
      {
        title: "grep finds the needle",
        examples: [
          {"title": "Find a word, with the line number", "cmd": "grep -n WARNING projects/sensor.log", "out": "18:2026-12-17 12:15 temp=33.3C WARNING overheat", "note": "Now you know to look around line 18."},
          {"title": "Ignore upper and lower case", "cmd": "grep warning projects/sensor.log\ngrep -i warning projects/sensor.log", "out": "2026-12-17 12:15 temp=33.3C WARNING overheat", "note": "The first finds nothing because the log says WARNING. -i matches any case."},
          {"title": "Count matches", "cmd": "grep -c temp= projects/sensor.log", "out": "24", "note": "-c prints how many lines match instead of the lines themselves."},
          {"title": "Everything that does NOT match", "cmd": "grep -v '^-' notes.txt", "out": "Things to learn:", "note": "-v flips it: keep the lines that don't match. ^ means \"at the start of the line\"."},
          {"title": "Search a whole folder", "cmd": "grep -rn sleep projects", "out": "projects/blink.sh:7:  sleep 1\nprojects/blink.sh:9:  sleep 1", "note": "-r looks in every file under the folder and shows which file each match is in."},
        ],
        body: ["grep WORD file prints only the lines containing WORD. Add -n to see which line number it is on, so you can look around it."],
        example: { cmd: "grep -n WARNING projects/sensor.log", out: "18:2026-12-17 12:15 temp=33.3C WARNING overheat", note: "Line 18 is the one you care about." },
      },
      {
        title: "Pipes build tools out of small parts",
        examples: [
          {"title": "Count the readings", "cmd": "cat projects/sensor.log | wc -l", "out": "24", "note": "cat sends the file into wc instead of the screen."},
          {"title": "The last reading at noon", "cmd": "grep ' 12:' projects/sensor.log | tail -n 1", "out": "2026-12-17 12:45 temp=21.2C", "note": "First keep only the 12 o'clock lines, then the last of those."},
          {"title": "The highest temperature", "cmd": "cut -d' ' -f3 projects/sensor.log | sort | tail -n 1", "out": "temp=33.3C", "note": "cut keeps the 3rd space-separated column, sort puts them in order, tail takes the biggest."},
          {"title": "What did the kernel say about GPIO?", "cmd": "dmesg | grep -i gpio", "out": "[    0.512301] gpiochip0: registered GPIOs 0 to 53 on pinctrl", "note": "This is how you check that a driver loaded on a real board."},
        ],
        body: [
          "Each command does one small job. The pipe | connects them: the output of the left side becomes the input of the right side.",
          "dmesg | grep -i usb means: take all kernel messages, keep only the ones about USB. This is how you check if the board saw your device.",
        ],
        example: { cmd: "cat projects/sensor.log | wc -l", out: "24", note: "How many readings are in the log?" },
      },
    ],
    tasks: [
      { text: "Show the first 5 lines of projects/sensor.log.", hint: "head -n 5 projects/sensor.log", done: (sh) => ran(sh, /^head\b.*sensor\.log/) },
      { text: "Show the last lines of it.", hint: "tail projects/sensor.log", done: (sh) => ran(sh, /^tail\b.*sensor\.log/) },
      { text: "Find the warning, with its line number.", hint: "grep -n WARNING projects/sensor.log", done: (sh) => ran(sh, /grep\s+(-\w*n\w*\s+)?.*(warning|overheat)/i) && ran(sh, /grep.*-\w*n/) },
      { text: "Count the lines in the log using a pipe.", hint: "cat projects/sensor.log | wc -l", done: (sh) => ran(sh, /\|\s*wc\s+-l/) },
      { text: "Find the GPIO messages in the kernel log.", hint: "dmesg | grep -i gpio", done: (sh) => ran(sh, /^dmesg\s*\|\s*grep\s+.*gpio/i) },
    ],
    quickRef: [
      ["Command", "What it does"],
      ["head -n N F", "first N lines"],
      ["tail -n N F", "last N lines"],
      ["wc -l F", "count lines"],
      ["grep WORD F", "lines containing WORD"],
      ["grep -i / -n / -c / -v", "ignore case / line numbers / count / not matching"],
      ["grep -r WORD DIR", "search every file in a folder"],
      ["cut -d' ' -f3", "keep the 3rd column"],
      ["sort", "put lines in order"],
      ["A | B", "send A's output into B"],
      ["dmesg | grep -i usb", "kernel messages about USB"],
    ],
    troubleshoot: [
      {"error": "grep prints nothing", "why": "No line matches exactly; grep is case sensitive.", "fix": "Add -i, or check the spelling in the file with head."},
      {"error": "grep: WARNING: No such file or directory", "why": "The word and the file are in the wrong order.", "fix": "grep WORD file"},
      {"error": "The screen floods with text", "why": "cat on a huge file.", "fix": "Press Ctrl+C, then use head, tail or grep."},
      {"error": "cut prints the whole line", "why": "The separator after -d isn't in the line (for example a tab instead of a space).", "fix": "Check the line with head -n 1 and use the right -d."},
    ],
    mistakes: [
      "grep warning finds nothing because the log says WARNING: grep is case sensitive unless you add -i.",
      "Putting the file in the wrong place: grep WORD file, not grep file WORD.",
      "Opening a huge log with cat: it floods the screen. Use head, tail or grep first.",
    ],
  },
  {
    slug: "permissions",
    title: "4. Permissions, scripts and sudo",
    goal: "Read permissions, make a script runnable, and know when you need root.",
    why: "\"Permission denied\" is the most common error on embedded Linux: running scripts, opening /dev/ttyUSB0, writing to /sys. Understanding the rwx letters fixes it in seconds.",
    terms: [
      { term: "r w x", meaning: "read, write, execute (run). For a folder, x means you can go into it." },
      { term: "owner / group / others", meaning: "Each file has three sets of rwx: one for its owner, one for its group, one for everyone else." },
      { term: "chmod", meaning: "change mode: changes the permissions. chmod +x file makes it runnable." },
      { term: "root", meaning: "The administrator account. It can do anything." },
      { term: "sudo", meaning: "Runs one command as root. Use it only when a command really needs it." },
      { term: "./", meaning: "\"In this folder\". To run a script that is here, type ./script.sh." },
    ],
    concepts: [
      {
        title: "Reading -rwxr-xr--",
        examples: [
          {"title": "A folder starts with d", "cmd": "ls -ld projects | cut -d' ' -f1", "out": "drwxr-xr-x", "note": "-d shows the folder itself instead of what's in it. rwx on a folder means list, change and enter it."},
          {"title": "A file only root can read", "cmd": "ls -l /etc/shadow | cut -d' ' -f1,3", "out": "-rw------- root", "note": "rw for the owner (root), nothing for anyone else. That's why cat /etc/shadow fails for you."},
          {"title": "Who am I, and which groups am I in?", "cmd": "id", "out": "uid=1000(learner) gid=1000(learner) groups=1000(learner),997(gpio)", "note": "The group list matters: on many boards you must be in the gpio or dialout group to use pins or serial ports."},
        ],
        body: [
          "ls -l shows ten characters at the start of each line. The first says what it is (- file, d folder). Then come three groups of three: owner, group, others.",
          "-rwxr-xr-- means: the owner can read, write and run it; the group can read and run it; others can only read it.",
        ],
        example: { cmd: "ls -l projects/blink.sh", out: "-rw-r--r-- 1 learner learner 260 17 Dec 10:00 projects/blink.sh", note: "No x anywhere, so nobody can run it yet." },
      },
      {
        title: "The numbers in chmod 755",
        examples: [
          {"title": "755: the usual for scripts", "cmd": "touch t.sh\nchmod 755 t.sh\nls -l t.sh | cut -d' ' -f1", "out": "-rwxr-xr-x", "note": "7 = rwx for you, 5 = r-x for the group, 5 = r-x for others."},
          {"title": "644: the usual for normal files", "cmd": "touch notes.md\nchmod 644 notes.md\nls -l notes.md | cut -d' ' -f1", "out": "-rw-r--r--", "note": "6 = rw- for you, 4 = r-- for everyone else."},
          {"title": "700: only you", "cmd": "touch secret.txt\nchmod 700 secret.txt\nls -l secret.txt | cut -d' ' -f1", "out": "-rwx------", "note": "Nobody else can even read it."},
          {"title": "+x adds run permission, -w takes write away", "cmd": "touch t.sh\nchmod +x t.sh\nls -l t.sh | cut -d' ' -f1\nchmod -w t.sh\nls -l t.sh | cut -d' ' -f1", "out": "-rwxr-xr-x\n-r-xr-xr-x", "note": "Letters change only what you name and leave the rest as it was."},
        ],
        body: [
          "Each group is a number from 0 to 7, made by adding r=4, w=2, x=1. So rwx = 4+2+1 = 7, r-x = 4+1 = 5, r-- = 4.",
          "chmod 755 file gives rwxr-xr-x (the usual for scripts), chmod 644 gives rw-r--r-- (the usual for normal files). chmod +x just adds x for everyone.",
        ],
      },
      {
        title: "Running a script",
        examples: [
          {"title": "No x, no run", "cmd": "echo 'echo hi from the script' > hi.sh\n./hi.sh\nchmod +x hi.sh\n./hi.sh", "out": "bash: ./hi.sh: Permission denied\n(Hint: a script needs the execute permission. Try: chmod +x ./hi.sh)\nhi from the script", "note": "The same file runs once it has the x permission."},
          {"title": "The ./ matters", "cmd": "echo 'echo hi' > hi.sh\nchmod +x hi.sh\nhi.sh", "out": "hi.sh: command not found", "note": "Without ./ the shell only looks in the system folders (PATH)."},
          {"title": "Run it with sh instead", "cmd": "echo 'echo hi' > hi.sh\nsh hi.sh", "out": "hi", "note": "sh reads the file itself, so the file doesn't need x. Useful for a quick test."},
          {"title": "A proper script with a #! line", "cmd": "printf '#!/bin/sh\\necho \"Board: $(hostname)\"\\n' > who.sh\nchmod +x who.sh\n./who.sh", "out": "Board: embedded-lab", "note": "#!/bin/sh on the first line tells Linux which program runs the file."},
        ],
        body: [
          "A script is a text file full of commands. The first line, #!/bin/sh, says which program should run it.",
          "Linux will only run it if it has the x permission. Then you start it with its path: ./projects/blink.sh.",
        ],
      },
      {
        title: "sudo, carefully",
        examples: [
          {"title": "Same command, different user", "cmd": "whoami\nsudo whoami", "out": "learner\nroot", "note": "sudo runs just that one command as root."},
          {"title": "Permission denied, then sudo", "cmd": "cat /etc/shadow\nsudo head -n 1 /etc/shadow", "out": "cat: /etc/shadow: Permission denied\nroot:*:19000:0:99999:7:::", "note": "The file belongs to root and has no r for others, so only root can read it."},
          {"title": "sudo and > don't mix the way you expect", "cmd": "sudo echo 1 > /etc/test.txt", "out": "bash: /etc/test.txt: Permission denied", "note": "sudo runs echo as root, but the > is done by your own shell, which isn't root. The fix comes in the troubleshooting table."},
          {"title": "The fix: tee", "cmd": "echo 1 | sudo tee /etc/test.txt\ncat /etc/test.txt", "out": "1\n1", "note": "tee runs as root and writes the file. It also prints what it wrote."},
        ],
        body: ["Some files belong to root, like /etc/shadow (the password hashes). sudo runs one command as root. It is powerful: a wrong sudo rm can break the system, so use it only when a command fails with Permission denied and you know why it needs root."],
        example: { cmd: "whoami\nsudo whoami", out: "learner\nroot", note: "Same command, different user." },
      },
    ],
    tasks: [
      { text: "Look at the permissions of projects/blink.sh.", hint: "ls -l projects/blink.sh", done: (sh) => ran(sh, /^ls\s+-\w*l/) },
      { text: "Try to run it (it will fail, and that's the point).", hint: "./projects/blink.sh", done: (sh) => ran(sh, /blink\.sh/, true) },
      { text: "Make it executable.", hint: "chmod +x projects/blink.sh", done: (sh) => ((sh.sys.find("/home/learner/projects/blink.sh")?.mode ?? 0) & 0o100) !== 0 },
      { text: "Run it, and watch the LED in the panel blink.", hint: "./projects/blink.sh", done: (sh) => {
        // Any run after the chmod counts, even one stopped early with Ctrl+C.
        const from = sh.log.findIndex((e) => /^chmod\s/.test(e.line) && e.status === 0);
        return from >= 0 && sh.log.slice(from + 1).some((e) => /^(\.\/|sh\s|bash\s)?\S*blink\.sh/.test(e.line) && e.status !== 126);
      } },
      { text: "Try to read /etc/shadow, then read it with sudo.", hint: "sudo cat /etc/shadow", done: (sh) => ran(sh, /^sudo\s+cat\s+\/etc\/shadow/) },
    ],
    quickRef: [
      ["Write", "Meaning"],
      ["ls -l F", "show permissions, owner and size"],
      ["r=4 w=2 x=1", "add them up per group"],
      ["chmod 755 F", "rwxr-xr-x (scripts)"],
      ["chmod 644 F", "rw-r--r-- (normal files)"],
      ["chmod +x F", "let it run"],
      ["chmod -w F", "take write away"],
      ["./script.sh", "run a script in this folder"],
      ["sh script.sh", "run it without needing x"],
      ["sudo CMD", "run one command as root"],
      ["echo x | sudo tee F", "write a root-owned file"],
      ["id", "your user and groups"],
    ],
    troubleshoot: [
      {"error": "bash: ./hi.sh: Permission denied", "why": "The file has no x permission.", "fix": "chmod +x hi.sh"},
      {"error": "hi.sh: command not found", "why": "The shell only searches PATH, not the folder you're in.", "fix": "./hi.sh"},
      {"error": "cat: /etc/shadow: Permission denied", "why": "Only root may read it.", "fix": "sudo cat /etc/shadow, only if you really need it."},
      {"error": "sudo echo 1 > F says Permission denied", "why": "The > is done by your shell, not by sudo.", "fix": "echo 1 | sudo tee F"},
      {"error": "/dev/ttyUSB0: Permission denied", "why": "Serial ports belong to the dialout group.", "fix": "sudo usermod -aG dialout $USER, then log out and back in."},
    ],
    mistakes: [
      "Typing blink.sh without ./: the shell only looks in the system folders (PATH), not in the folder you are in.",
      "chmod 777 to \"fix\" everything: it lets anyone change the file. Give only the permission that is missing.",
      "Putting sudo in front of everything: it hides the real problem and can damage files.",
    ],
    hardware: true,
  },
  {
    slug: "processes",
    title: "5. Processes and the system",
    goal: "See what is running, stop a program, and check the board's memory, disk and CPU.",
    why: "When your program hangs, eats the CPU or the disk fills up with logs, you have to find and fix it from the terminal, often on a board with very little memory.",
    terms: [
      { term: "Process", meaning: "A program that is running. The same program started twice is two processes." },
      { term: "PID", meaning: "Process ID: the number Linux gives each process. You use it to stop one." },
      { term: "ps aux", meaning: "Lists every process, with its user, PID, CPU and memory use." },
      { term: "kill PID", meaning: "Asks a process to stop. kill -9 PID forces it." },
      { term: "/proc", meaning: "Not real files: the kernel makes them up when you read them, with live information like /proc/cpuinfo." },
    ],
    concepts: [
      {
        title: "Find it, then stop it",
        examples: [
          {"title": "Find a program by name", "cmd": "ps aux | grep sensor_logger", "out": "learner    882 12.5  3.2 R    python3 sensor_logger.py", "note": "The second column (882) is the PID you need for kill. R in the state column means it is running right now."},
          {"title": "How many processes are running?", "cmd": "ps aux | wc -l", "out": "13", "note": "One of those lines is the header."},
          {"title": "Stop it, then check", "cmd": "kill 882\nps aux | grep sensor_logger\necho \"grep exit code: $?\"", "out": "grep exit code: 1", "note": "No line matched, so grep's exit code is 1: the logger is gone."},
          {"title": "You can't stop someone else's process", "cmd": "kill 1", "out": "bash: kill: (1) - Operation not permitted", "note": "PID 1 belongs to root. Even with sudo, never kill it: it is the parent of everything."},
          {"title": "A PID that doesn't exist", "cmd": "kill 4242", "out": "bash: kill: (4242) - No such process", "note": "Check the PID again with ps. It changes every time a program starts."},
        ],
        body: [
          "ps aux shows everything. Combine it with grep to find your program: ps aux | grep sensor.",
          "Then kill with the PID from the second column. Only your own processes can be killed without sudo, and PID 1 (init) must never be killed: it is the parent of everything.",
        ],
        example: { cmd: "ps aux | grep python", out: "learner    882 12.5  3.2 python3 sensor_logger.py", note: "PID 882 is using 12.5% of the CPU." },
      },
      {
        title: "Know your board",
        examples: [
          {"title": "The CPU type", "cmd": "uname -m", "out": "aarch64", "note": "aarch64 is 64-bit ARM. A PC says x86_64. Programs must be built for the right one."},
          {"title": "The kernel version", "cmd": "uname -r", "out": "6.12.0-embedded", "note": "Drivers and kernel modules must match this version."},
          {"title": "Memory", "cmd": "free -h", "out": "               total        used        free      shared  buff/cache   available\nMem:           925Mi       142Mi       596Mi       2.1Mi       185Mi       763Mi\nSwap:          100Mi          0B       100Mi", "note": "Look at available: that's what new programs can still use."},
          {"title": "Disk space", "cmd": "df -h", "out": "Filesystem      Size  Used Avail Use% Mounted on\n/dev/root        15G  2.6G   12G  19% /\n/dev/mmcblk0p1  510M   62M  449M  13% /boot\ntmpfs           463M     0  463M   0% /tmp", "note": "Use% near 100% means logs or files are filling the disk."},
          {"title": "How many CPU cores?", "cmd": "grep -c processor /proc/cpuinfo", "out": "2", "note": "Each core shows up as a processor line in /proc/cpuinfo."},
        ],
        body: [
          "uname -a: the kernel version and CPU architecture (aarch64 means 64-bit ARM). You need this to pick the right compiler and drivers.",
          "free -h: memory. df -h: disk space. cat /proc/cpuinfo: CPU details. -h means human-readable (M, G instead of raw bytes).",
        ],
      },
    ],
    tasks: [
      { text: "List all processes.", hint: "ps aux", done: (sh) => ran(sh, /^ps\s+(aux|-e|-ef|-A)/) },
      { text: "Find the sensor logger with a pipe.", hint: "ps aux | grep sensor", done: (sh) => ran(sh, /^ps\b.*\|\s*grep\s+\S*(sensor|python)/i) },
      { text: "Stop it with kill and its PID.", hint: "kill <PID from the list>", done: (sh) => !sh.sys.procs.some((p) => p.cmd.includes("sensor_logger")) },
      { text: "Check the kernel and architecture.", hint: "uname -a", done: (sh) => ran(sh, /^uname\s+-a/) },
      { text: "Check memory and disk space.", hint: "free -h   then   df -h", done: (sh) => ran(sh, /^free\b/) && ran(sh, /^df\b/) },
      { text: "Read the CPU details from /proc.", hint: "cat /proc/cpuinfo", done: (sh) => ran(sh, /^(cat|head|less|more)\s+\/proc\/cpuinfo/) },
    ],
    quickRef: [
      ["Command", "What it does"],
      ["ps aux", "every process"],
      ["ps aux | grep NAME", "find one"],
      ["kill PID", "ask it to stop (SIGTERM)"],
      ["kill -9 PID", "force it (SIGKILL)"],
      ["top", "live CPU and memory use (q quits)"],
      ["uname -a / -m / -r", "kernel info / CPU type / kernel version"],
      ["free -h", "memory"],
      ["df -h", "disk space"],
      ["cat /proc/cpuinfo", "CPU details"],
      ["uptime", "how long since boot, and load"],
    ],
    troubleshoot: [
      {"error": "bash: kill: (1) - Operation not permitted", "why": "The process belongs to another user (here root).", "fix": "Only stop your own processes, and never PID 1."},
      {"error": "bash: kill: (4242) - No such process", "why": "Wrong PID, or it has already stopped.", "fix": "Look it up again with ps aux | grep NAME."},
      {"error": "The program is still running after kill", "why": "It ignored or is still handling SIGTERM.", "fix": "Wait a moment, then kill -9 PID."},
      {"error": "No space left on device", "why": "The disk is full, often from logs.", "fix": "df -h to confirm, then find big files with du -sh * and remove old logs."},
    ],
    mistakes: [
      "Killing the grep line: ps aux | grep sensor also lists the grep itself. Pick the line with the real program.",
      "Using kill -9 first: it gives the program no chance to save its files. Try plain kill first.",
    ],
  },
  {
    slug: "gpio",
    title: "6. Hardware is a file",
    goal: "Switch an LED and read a button using only files in /sys.",
    why: "This is the big idea of embedded Linux: drivers show hardware as files. The same echo and cat you just learned now drive real pins. On a Raspberry Pi these exact commands work (older kernels), and newer tools like gpioset do the same through /dev/gpiochip.",
    terms: [
      { term: "GPIO", meaning: "General Purpose Input/Output: a pin you can switch on/off or read, like PB0 on the STM32." },
      { term: "sysfs (/sys)", meaning: "A folder the kernel fills with live files for devices. Writing to them talks to the driver." },
      { term: "export", meaning: "Writing a pin number to /sys/class/gpio/export asks the kernel to give you that pin. A folder gpioN appears." },
      { term: "direction", meaning: "in or out, like the MODER register on the STM32." },
      { term: "value", meaning: "1 or 0. Write it to drive an output (like ODR), read it for an input (like IDR)." },
    ],
    concepts: [
      {
        title: "The same steps as on the STM32",
        examples: [
          {"title": "Before and after export", "cmd": "ls /sys/class/gpio\necho 17 > /sys/class/gpio/export\nls /sys/class/gpio", "out": "export  unexport\nexport  gpio17/  unexport", "note": "The gpio17 folder appears only after the kernel gives you the pin."},
          {"title": "What's inside a pin's folder", "cmd": "echo 17 > /sys/class/gpio/export\nls /sys/class/gpio/gpio17", "out": "direction  value", "note": "direction and value are the two you'll use most."},
          {"title": "LED on, and read it back", "cmd": "echo 17 > /sys/class/gpio/export\necho out > /sys/class/gpio/gpio17/direction\necho 1 > /sys/class/gpio/gpio17/value\ncat /sys/class/gpio/gpio17/value", "out": "1", "note": "Reading an output pin tells you what you last wrote, like reading ODR."},
          {"title": "Give the pin back", "cmd": "echo 17 > /sys/class/gpio/export\necho 17 > /sys/class/gpio/unexport\nls /sys/class/gpio", "out": "export  unexport", "note": "unexport removes the folder. Do it when your program finishes."},
        ],
        body: [
          "On the STM32 you enabled the clock, set MODER, then wrote ODR. On Linux the kernel driver does the register work; you just ask for it through files:",
          "1) Export the pin.  2) Set its direction.  3) Write or read its value.  The LED here is on GPIO 17, the button on GPIO 27.",
        ],
        example: {
          cmd: "echo 17 > /sys/class/gpio/export\necho out > /sys/class/gpio/gpio17/direction\necho 1 > /sys/class/gpio/gpio17/value",
          out: "(nothing printed: the LED turns on)",
          note: "Silence means success in Linux. An error would be printed.",
        },
      },
      {
        title: "Reading a button",
        examples: [
          {"title": "A new pin starts as an input", "cmd": "echo 27 > /sys/class/gpio/export\ncat /sys/class/gpio/gpio27/direction\ncat /sys/class/gpio/gpio27/value", "out": "in\n1", "note": "1 means released (the pull-up holds it high)."},
          {"title": "Name your pins", "cmd": "BTN=/sys/class/gpio/gpio27\necho 27 > /sys/class/gpio/export\necho \"Button reads $(cat $BTN/value)\"", "out": "Button reads 1", "note": "A variable for the folder makes scripts shorter and easier to read."},
        ],
        body: [
          "Export 27, leave its direction as in, and cat its value. The button has a pull-up resistor, so it reads 1 when released and 0 while pressed (active low), just like many STM32 buttons.",
        ],
        example: { cmd: "cat /sys/class/gpio/gpio27/value", out: "1", note: "Hold the button in the panel and read it again: it says 0." },
      },
      {
        title: "Why this matters",
        examples: [
          {"title": "Blink three times from the shell", "cmd": "echo 17 > /sys/class/gpio/export\necho out > /sys/class/gpio/gpio17/direction\nfor i in 1 2 3; do echo 1 > /sys/class/gpio/gpio17/value; sleep 0.2; echo 0 > /sys/class/gpio/gpio17/value; sleep 0.2; echo \"blink $i\"; done", "out": "blink 1\nblink 2\nblink 3", "note": "Watch the LED in the panel. This is all blink.sh does."},
          {"title": "A tiny function for the LED", "cmd": "echo 17 > /sys/class/gpio/export\necho out > /sys/class/gpio/gpio17/direction\nled() { echo $1 > /sys/class/gpio/gpio17/value; }\nled 1\ncat /sys/class/gpio/gpio17/value\nled 0\ncat /sys/class/gpio/gpio17/value", "out": "1\n0", "note": "led 1 and led 0 read like the HAL calls you wrote on the STM32."},
        ],
        body: ["Because hardware is a file, any language can drive it: a shell script, Python, C. Your blink.sh from lesson 4 was doing exactly this in a loop."],
      },
    ],
    tasks: [
      { text: "Export GPIO 17 (the LED).", hint: "echo 17 > /sys/class/gpio/export", done: (sh) => sh.sys.gpio.has(17) },
      { text: "Make it an output.", hint: "echo out > /sys/class/gpio/gpio17/direction", done: (sh) => sh.sys.gpio.get(17)?.direction === "out" },
      { text: "Turn the LED on.", hint: "echo 1 > /sys/class/gpio/gpio17/value", done: (sh) => ran(sh, /echo\s+1\s*>\s*\/sys\/class\/gpio\/gpio17\/value/) },
      { text: "Turn it off again.", hint: "echo 0 > /sys/class/gpio/gpio17/value", done: (sh) => ran(sh, /echo\s+0\s*>\s*\/sys\/class\/gpio\/gpio17\/value/) && !sh.sys.ledOn() },
      { text: "Export GPIO 27 (the button) and read it while you hold the button.", hint: "echo 27 > /sys/class/gpio/export   then hold the button and   cat /sys/class/gpio/gpio27/value", done: (sh) => sh.sys.gpio.has(27) && sh.sys.sawButtonPressed },
    ],
    jetson: {
      notes: ["Wiring: LED on header pin 7 through a 330 Ω resistor to GND (pin 9); button from pin 15 to GND (pin 14) with a 10 kΩ resistor from pin 15 to 3.3V (pin 1). 3.3V only: never connect 5V to a GPIO pin.",
        "The Orin Nano runs JetPack 6, where the /sys/class/gpio numbers are large and change between releases, so on that board use the libgpiod tools instead (they come up properly in lesson 18). The ideas in this lesson are the same.",
        "On the Orin Nano the lessons' GPIO 17 is line 144 and GPIO 27 is line 85 on the tegra234-gpio chip (usually gpiochip0). Check with gpioinfo, because NVIDIA's numbers can change between JetPack versions."],
      cmds: "sudo apt install gpiod\nsudo gpioset --mode=wait gpiochip0 144=1   # LED on until you press Enter\nsudo gpioget gpiochip0 85                  # 1 = released, 0 = pressed",
    },
    quickRef: [
      ["Write", "Meaning"],
      ["echo N > /sys/class/gpio/export", "claim pin N"],
      ["echo out > …/gpioN/direction", "make it an output (like MODER)"],
      ["echo 1 > …/gpioN/value", "drive it high (like ODR)"],
      ["cat …/gpioN/value", "read it (like IDR)"],
      ["echo N > /sys/class/gpio/unexport", "give it back"],
      ["gpioset / gpioget", "the newer libgpiod tools"],
    ],
    troubleshoot: [
      {"error": "write error: Device or resource busy", "why": "The pin is already exported (or a driver owns it).", "fix": "Carry on, or check first: [ -d /sys/class/gpio/gpio17 ] || echo 17 > /sys/class/gpio/export"},
      {"error": "No such file or directory: /sys/class/gpio/gpio17/value", "why": "The pin isn't exported yet.", "fix": "echo 17 > /sys/class/gpio/export first."},
      {"error": "write error: Operation not permitted (writing value)", "why": "The pin is still an input.", "fix": "echo out > /sys/class/gpio/gpio17/direction"},
      {"error": "Permission denied on /sys/class/gpio/export", "why": "On real boards only root or the gpio group may use it.", "fix": "sudo, or add your user to the gpio group."},
      {"error": "/sys/class/gpio doesn't exist", "why": "Newer kernels (and the Jetson's JetPack 6) turn the old interface off.", "fix": "Use gpioset and gpioget from libgpiod."},
    ],
    mistakes: [
      "Writing to value before setting direction out: the pin is still an input, so nothing lights.",
      "export twice: the second time says Device or resource busy. The pin is already yours; just carry on.",
      "Forgetting the pin numbers are the chip's GPIO numbers, not the header pin numbers printed on the board.",
    ],
    hardware: true,
  },
  {
    slug: "first-script",
    track: "Shell scripting",
    title: "7. Your first script: variables and arguments",
    goal: "Write a script in an editor, store values in variables, do maths, and pass values in from the command line.",
    why: "On a real board you automate everything with scripts: start-up jobs, test sequences, flashing, collecting logs. A script is just the commands you already know, saved in a file so they run the same way every time.",
    terms: [
      { term: "Script", meaning: "A text file of shell commands that runs from top to bottom, like a program." },
      { term: "#!/bin/bash (shebang)", meaning: "The first line. It tells Linux which program should run the file: here bash." },
      { term: "Variable", meaning: "A named value: name=Manoj stores it, $name uses it. No spaces around =." },
      { term: "$(command)", meaning: "Runs a command and puts its output right there: now=$(date)." },
      { term: "$(( maths ))", meaning: "Whole-number arithmetic: $((3 * 4 + 1)) becomes 13." },
      { term: "$1 $2 … $#", meaning: "Arguments: the words typed after the script's name. $1 is the first, $# how many there are." },
      { term: "nano", meaning: "A small text editor. Here it opens over the terminal: Ctrl+S saves and closes, Esc closes without saving." },
    ],
    concepts: [
      {
        title: "Variables",
        body: [
          "A variable is a box with a name. You fill it with NAME=value and read it with $NAME. The shell replaces $NAME with the value before running the command.",
          "Two rules catch everyone: no spaces around the = (name = x means \"run a command called name\"), and put \"double quotes\" around $NAME when the value might contain spaces.",
        ],
        example: { cmd: "board=\"Raspberry Pi\"\necho \"Hello from $board\"", out: "Hello from Raspberry Pi", note: "Single quotes would print $board literally: '$board' is never replaced." },
      },
      {
        title: "Using the output of a command, and doing maths",
        body: [
          "$(command) runs the command first and drops its output in place. This is how scripts read sensors and files: v=$(cat /sys/class/gpio/gpio27/value).",
          "$(( )) does whole-number maths with + - * / and % (remainder). Inside it you can drop the $ from variable names.",
        ],
        example: { cmd: "n=$(grep -c temp projects/sensor.log)\necho \"readings: $n, doubled: $((n * 2))\"", out: "readings: 24, doubled: 48", note: "grep -c counts matching lines." },
      },
      {
        title: "A script, step by step",
        body: [
          "1) Open an editor: nano hello.sh.  2) Write #!/bin/bash on the first line, then your commands.  3) Save with Ctrl+S.  4) Make it executable: chmod +x hello.sh.  5) Run it: ./hello.sh.",
          "Arguments make one script work for many cases. ./hello.sh Manoj puts Manoj into $1. ${1:-friend} means \"use $1, or the word friend if nothing was given\".",
        ],
        example: {
          cmd: "cat hello.sh\n./hello.sh Manoj",
          out: "#!/bin/bash\nname=${1:-friend}\necho \"Hello, $name!\"\necho \"You gave $# argument(s).\"\nHello, Manoj!\nYou gave 1 argument(s).",
          note: "The first four lines are the file; the last two are what running it prints.",
        },
      },
      {
        title: "Variables in depth",
        body: [
          "A variable is a name for a piece of text. Write name=value with no spaces around =, and read it back with $name. Bash has no types: \"17\" and \"Raspberry Pi\" are both just text, and maths turns text into numbers when needed.",
          "Use double quotes when you print variables: they keep spaces and still replace $name. Single quotes print everything exactly as typed.",
        ],
        examples: [
          { title: "Set a variable and use it", cmd: "pin=17\necho \"LED is on GPIO $pin\"\necho 'LED is on GPIO $pin'", out: "LED is on GPIO 17\nLED is on GPIO $pin", note: "Double quotes replace $pin with its value; single quotes don't." },
          { title: "Spaces around = break it", cmd: "pin = 17", out: "pin: command not found\n(To set a variable, write pin=17 with no spaces around =.)", note: "With spaces, bash thinks pin is a command and = and 17 are its arguments. Always write pin=17." },
          { title: "Braces mark where the name ends", cmd: "dev=sensor\necho \"${dev}1 is ready\"\necho \"$dev1 is ready\"", out: "sensor1 is ready\n is ready", note: "$dev1 looks for a variable called dev1, which is empty. ${dev}1 means \"the variable dev, then the text 1\"." },
          { title: "A default value when a variable is empty", cmd: "echo \"Port: ${PORT:-/dev/ttyS0}\"\nPORT=/dev/ttyUSB0\necho \"Port: ${PORT:-/dev/ttyS0}\"", out: "Port: /dev/ttyS0\nPort: /dev/ttyUSB0", note: "${NAME:-default} uses the default only when NAME is empty or unset. Great for settings a user may or may not give." },
        ],
      },
      {
        title: "Working with text: length, trimming, replacing, case",
        body: ["Bash can change text inside ${ } without starting another program. These are fast and common in scripts that handle file names and device names."],
        examples: [
          { title: "Length, trimming and replacing", cmd: "f=sensor_log.csv\necho ${#f}\necho ${f%.csv}\necho ${f#sensor_}\necho ${f/log/data}\necho ${f^^}", out: "14\nsensor_log\nlog.csv\nsensor_data.csv\nSENSOR_LOG.CSV", note: "${#f} length · ${f%.csv} remove from the end · ${f#sensor_} remove from the start · ${f/log/data} replace · ${f^^} upper case." },
          { title: "Cutting out part of the text", cmd: "id=BOARD-2026-0042\necho ${id:6:4}\necho ${id: -4}", out: "2026\n0042", note: "${id:6:4} starts at position 6 (counting from 0) and takes 4 characters. A negative start counts from the end; it needs a space after the colon." },
          { title: "Changing a file's extension", cmd: "for f in data.txt log.txt; do echo \"$f -> ${f%.txt}.csv\"; done", out: "data.txt -> data.csv\nlog.txt -> log.csv", note: "A common real job: build the new name from the old one." },
        ],
      },
      {
        title: "Command output and maths",
        body: [
          "$(command) runs a command and puts its output in place, so you can store it in a variable. $(( )) does whole-number maths: + - * / % and ** (power).",
          "Division drops the fraction: $((7 / 2)) is 3. For decimals, use printf or a tool like awk.",
        ],
        examples: [
          { title: "Store a command's output", cmd: "host=$(hostname)\necho \"Running on $host\"", out: "Running on embedded-lab", note: "Whatever hostname prints becomes the value of host." },
          { title: "Count something", cmd: "n=$(grep -c WARNING projects/sensor.log)\necho \"Warnings in the log: $n\"", out: "Warnings in the log: 1", note: "grep -c prints how many lines match, so n holds a number you can use in an if." },
          { title: "Arithmetic", cmd: "a=7; b=2\necho $((a + b)) $((a - b)) $((a * b)) $((a / b)) $((a % b))\necho $((2 ** 10))", out: "9 5 14 3 1\n1024", note: "Inside $(( )) you don't need $ before variable names. % is the remainder." },
          { title: "Counting up", cmd: "count=0\ncount=$((count + 1))\n(( count++ ))\n(( count += 5 ))\necho $count", out: "7", note: "Three ways to add: the first works in any shell; (( )) is bash's shorter form." },
        ],
      },
      {
        title: "Script arguments",
        body: ["Values typed after the script's name arrive as $1, $2 and so on. $# is how many there are, $@ is all of them, and $0 is the script's own name."],
        examples: [
          {
            title: "What a script receives",
            file: { name: "args.sh", text: "#!/bin/bash\necho \"Script name: $0\"\necho \"First: $1, second: $2\"\necho \"Number of arguments: $#\"\necho \"All: $@\"" },
            cmd: "./args.sh red green blue",
            out: "Script name: ./args.sh\nFirst: red, second: green\nNumber of arguments: 3\nAll: red green blue",
            note: "Arguments are split at spaces. To pass one argument containing a space, quote it: ./args.sh \"dark red\" green.",
          },
          {
            title: "A blink script with a default",
            file: { name: "blinkn.sh", text: "#!/bin/bash\ntimes=${1:-3}\necho \"Blinking $times times\"\nfor i in $(seq 1 $times); do\n  echo \"blink $i\"\ndone" },
            cmd: "./blinkn.sh\n./blinkn.sh 2",
            out: "Blinking 3 times\nblink 1\nblink 2\nblink 3\nBlinking 2 times\nblink 1\nblink 2",
            note: "${1:-3} means \"the first argument, or 3 if none was given\".",
          },
        ],
      },
      {
        title: "Tidy output with printf",
        body: ["echo prints text as it is. printf takes a format: %s for text, %d for whole numbers, %.2f for 2 decimals, %x for hex, and a width like %-8s (left-aligned in 8 spaces). It does not add a newline, so end with \\n."],
        examples: [
          { title: "A neat table", cmd: "printf \"%-8s %5s\\n\" PIN STATE\nprintf \"%-8s %5s\\n\" GPIO17 on\nprintf \"%-8s %5s\\n\" GPIO27 off", out: "PIN      STATE\nGPIO17      on\nGPIO27     off", note: "%-8s pads to 8 characters on the right; %5s pads on the left." },
          { title: "Numbers: decimals and hex", cmd: "printf \"Voltage: %.2f V\\n\" 3.28734\nprintf \"Register: 0x%04X\\n\" 255", out: "Voltage: 3.29 V\nRegister: 0x00FF", note: "%.2f rounds to 2 decimals. %04X prints hex in capitals, padded to 4 digits with zeros: handy for register values." },
        ],
      },
      {
        title: "Lists of values: arrays",
        body: ["An array holds several values under one name: pins=(17 27 22). ${pins[0]} is the first (counting from 0), ${pins[@]} is all of them, ${#pins[@]} is how many. Add with pins+=(5)."],
        examples: [
          { title: "Create and read an array", cmd: "pins=(17 27 22)\necho \"first: ${pins[0]}\"\necho \"all: ${pins[@]}\"\necho \"count: ${#pins[@]}\"", out: "first: 17\nall: 17 27 22\ncount: 3", note: "Arrays are bash-only; BusyBox sh on tiny boards doesn't have them." },
          { title: "Add to it and loop over it", cmd: "pins=(17 27)\npins+=(22)\nfor p in \"${pins[@]}\"; do echo \"GPIO $p\"; done", out: "GPIO 17\nGPIO 27\nGPIO 22", note: "\"${pins[@]}\" in quotes gives one item per element, even if an element contains spaces." },
        ],
      },
    ],
    tasks: [
      { text: "Store your name in a variable and print it with echo.", hint: "name=\"Manoj\"   then   echo \"Hello $name\"", done: (sh) => ran(sh, /^[A-Za-z_]\w*=/) && sh.log.some((e) => /^echo\b.*\$\{?[A-Za-z_]/.test(e.line) && e.status === 0) },
      { text: "Do some maths with $(( )).", hint: "echo $((7 * 6))", done: (sh) => sh.log.some((e) => e.line.includes("$((") && e.status === 0) },
      { text: "Save a command's output in a variable with $( ).", hint: "n=$(grep -c temp projects/sensor.log)   then   echo $n", done: (sh) => sh.log.some((e) => /^[A-Za-z_]\w*=\$\(/.test(e.line) && e.status === 0) },
      {
        text: "Write hello.sh with nano. Start it with #!/bin/bash and make it greet $1.",
        hint: "nano hello.sh",
        code: "#!/bin/bash\nname=${1:-friend}\necho \"Hello, $name!\"\necho \"You gave $# argument(s).\"",
        done: (sh) => file(sh, "hello.sh").startsWith("#!") && /\$\{?1/.test(file(sh, "hello.sh")),
      },
      { text: "Make it executable and run it with your name after it.", hint: "chmod +x hello.sh   then   ./hello.sh Manoj", done: (sh) => runs(sh, /^(\.\/|bash\s+|sh\s+)hello\.sh\s+\S/).some((e) => e.status === 0) },
    ],
    quickRef: [
      ["Write", "Meaning"],
      ["name=value", "set a variable (no spaces around =)"],
      ["$name  ${name}", "use it; braces when text follows"],
      ["\"…$name…\"  '…$name…'", "double quotes expand, single quotes don't"],
      ["${name:-default}", "the value, or default if empty"],
      ["${#name}", "length"],
      ["${name%.txt}  ${name#pre}", "remove from the end / the start"],
      ["${name/old/new}", "replace the first match (// for all)"],
      ["${name^^}  ${name,,}", "upper / lower case"],
      ["${name:start:len}", "part of the text"],
      ["$(command)", "the command's output"],
      ["$(( a + b ))  (( n++ ))", "whole-number maths"],
      ["$0 $1 $2 … $# $@", "script name, arguments, how many, all"],
      ["printf \"%-8s %d %.2f\\n\" …", "formatted output"],
      ["arr=(a b c)  ${arr[0]}  ${arr[@]}  ${#arr[@]}", "arrays"],
    ],
    troubleshoot: [
      { error: "pin: command not found", why: "You wrote pin = 17 with spaces, so bash ran a command called pin.", fix: "pin=17, no spaces." },
      { error: "bash: ./hello.sh: Permission denied", why: "The script has no execute permission.", fix: "chmod +x hello.sh, or run it as bash hello.sh." },
      { error: "./hello.sh: line 3: $'\\r': command not found", why: "The file was saved on Windows with CRLF line endings, and bash sees the hidden \\r.", fix: "Save with LF endings (in VS Code: bottom bar CRLF → LF), or run dos2unix hello.sh." },
      { error: "Bad substitution", why: "The script ran with sh (dash or BusyBox), which doesn't know bash extras like ${name^^} or arrays.", fix: "Start the script with #!/bin/bash and run it with ./script.sh." },
      { error: "(the variable is empty inside the script)", why: "Variables set at the prompt aren't passed to scripts unless exported.", fix: "export NAME=value, or pass it as an argument: ./script.sh value." },
    ],
    mistakes: [
      "name = Manoj (spaces around =): bash runs a command called name. Write name=Manoj.",
      "echo '$name' prints $name: single quotes switch off variables. Use double quotes.",
      "Forgetting #!/bin/bash or chmod +x: the script won't start with ./ (you can still run it as bash hello.sh).",
    ],
  },
  {
    slug: "decisions",
    track: "Shell scripting",
    title: "8. Making decisions: if, test and exit codes",
    goal: "Make a script react to what it finds: a value too high, a missing file, a command that failed.",
    why: "Board scripts constantly check things: is the sensor connected, did the build succeed, is the temperature too high. if and exit codes are how a script decides what to do next.",
    terms: [
      { term: "Exit code", meaning: "The number every command leaves behind when it finishes. 0 means success; anything else means a problem. $? holds the last one." },
      { term: "if … then … fi", meaning: "Runs a block only when a command succeeds (exit code 0). fi is if backwards and closes it." },
      { term: "[ ] (test)", meaning: "A command that checks something and exits 0 (true) or 1 (false). The spaces inside the brackets are required." },
      { term: "-eq -ne -gt -lt -ge -le", meaning: "Number comparisons: equal, not equal, greater than, less than, greater or equal, less or equal." },
      { term: "= and !=", meaning: "Text comparisons: [ \"$mode\" = \"auto\" ]." },
      { term: "-f -d -e", meaning: "File checks: is it a file, a folder, does it exist at all." },
      { term: "&& and ||", meaning: "Short ifs: a && b runs b only if a succeeded; a || b runs b only if a failed." },
    ],
    concepts: [
      {
        title: "Every command says whether it worked",
        body: [
          "In C, main() returns 0 on success. Linux commands do the same: each one leaves an exit code, and the shell keeps the last one in $?. 0 means success; 1 to 255 mean some kind of failure.",
          "This matters because bash's if doesn't compare values itself. It runs a command and checks whether that command succeeded. Everything else in this lesson is built on that.",
        ],
        examples: [
          { title: "Reading exit codes with $?", cmd: "ls notes.txt\necho $?\nls nothing.txt\necho $?", out: "notes.txt\n0\nls: cannot access 'nothing.txt': No such file or directory\n2", note: "0 means ls found the file. 2 is ls's code for \"couldn't access it\". Each command has its own codes, but 0 is always success." },
          { title: "true and false are commands too", cmd: "true\necho $?\nfalse\necho $?", out: "0\n1", note: "true does nothing and succeeds; false does nothing and fails. Handy for testing conditions and for endless loops (while true)." },
        ],
      },
      {
        title: "if: run something only when a test passes",
        body: [
          "The shape is: if COMMAND; then … fi. Most of the time the command is [ ], also called test, which compares values and exits 0 (true) or 1 (false).",
          "[ is a real command, so it needs spaces around it and around every part inside it: [ \"$temp\" -gt 70 ]. Use -gt, -lt and friends for numbers. Put quotes around variables so an empty one doesn't break the test.",
        ],
        examples: [
          {
            title: "A single if",
            file: { name: "check.sh", text: "#!/bin/bash\ntemp=$1\nif [ \"$temp\" -gt 70 ]; then\n  echo \"Too hot: $temp C\"\nfi\necho \"Check done\"" },
            cmd: "./check.sh 85\n./check.sh 30",
            out: "Too hot: 85 C\nCheck done\nCheck done",
            note: "85 > 70, so the line inside the if runs. With 30 the test fails and the script skips straight to after fi.",
          },
          {
            title: "if … else",
            file: { name: "fan.sh", text: "#!/bin/bash\ntemp=$1\nif [ \"$temp\" -gt 70 ]; then\n  echo \"Fan ON ($temp C)\"\nelse\n  echo \"Fan off ($temp C)\"\nfi" },
            cmd: "./fan.sh 75\n./fan.sh 40",
            out: "Fan ON (75 C)\nFan off (40 C)",
            note: "else runs when the test fails. Exactly one of the two blocks runs, never both.",
          },
          {
            title: "if … elif … else: more than two choices",
            file: { name: "level.sh", text: "#!/bin/bash\ntemp=$1\nif [ \"$temp\" -gt 70 ]; then\n  echo \"HOT\"\nelif [ \"$temp\" -gt 40 ]; then\n  echo \"WARM\"\nelif [ \"$temp\" -gt 10 ]; then\n  echo \"OK\"\nelse\n  echo \"COLD\"\nfi" },
            cmd: "./level.sh 80\n./level.sh 55\n./level.sh 25\n./level.sh 5",
            out: "HOT\nWARM\nOK\nCOLD",
            note: "Checks run top to bottom and stop at the first one that passes. That's why 80 says HOT and not WARM, even though 80 > 40 too. Order the checks from most to least specific.",
          },
          {
            title: "Nested if: the largest of three numbers",
            file: { name: "largest.sh", text: "#!/bin/bash\na=$1; b=$2; c=$3\nif [ \"$a\" -ge \"$b\" ]; then\n  if [ \"$a\" -ge \"$c\" ]; then\n    echo \"Largest: $a\"\n  else\n    echo \"Largest: $c\"\n  fi\nelse\n  if [ \"$b\" -ge \"$c\" ]; then\n    echo \"Largest: $b\"\n  else\n    echo \"Largest: $c\"\n  fi\nfi" },
            cmd: "./largest.sh 4 9 2\n./largest.sh 7 3 5\n./largest.sh 1 2 8",
            out: "Largest: 9\nLargest: 7\nLargest: 8",
            note: "An if can sit inside another. Each one needs its own fi. Indenting shows which fi closes which if. The next section shows a shorter way with &&.",
          },
        ],
      },
      {
        title: "Several conditions at once: && and ||",
        body: [
          "Join tests with && (and: both must pass) or || (or: at least one must pass). Each side is its own [ ] test.",
          "Inside [[ ]] (bash's improved test) you can write them in one bracket: [[ $t -ge 20 && $t -le 40 ]].",
        ],
        examples: [
          {
            title: "A range check with &&",
            file: { name: "range.sh", text: "#!/bin/bash\nv=$1\nif [ \"$v\" -ge 20 ] && [ \"$v\" -le 40 ]; then\n  echo \"$v is in range (20-40)\"\nelse\n  echo \"$v is OUT of range\"\nfi" },
            cmd: "./range.sh 30\n./range.sh 55",
            out: "30 is in range (20-40)\n55 is OUT of range",
            note: "Both tests must pass. With 55 the second test (≤ 40) fails, so the whole condition fails.",
          },
          {
            title: "Accepting y or Y with ||",
            file: { name: "confirm.sh", text: "#!/bin/bash\nanswer=$1\nif [ \"$answer\" = \"y\" ] || [ \"$answer\" = \"Y\" ]; then\n  echo \"Flashing the board...\"\nelse\n  echo \"Cancelled\"\nfi" },
            cmd: "./confirm.sh Y\n./confirm.sh n",
            out: "Flashing the board...\nCancelled",
            note: "One passing test is enough with ||. = compares text; use -eq only for numbers.",
          },
          {
            title: "The largest of three, shorter",
            file: { name: "largest2.sh", text: "#!/bin/bash\na=$1; b=$2; c=$3\nif [ \"$a\" -ge \"$b\" ] && [ \"$a\" -ge \"$c\" ]; then\n  echo \"Largest: $a\"\nelif [ \"$b\" -ge \"$a\" ] && [ \"$b\" -ge \"$c\" ]; then\n  echo \"Largest: $b\"\nelse\n  echo \"Largest: $c\"\nfi" },
            cmd: "./largest2.sh 4 9 2",
            out: "Largest: 9",
            note: "Same result as the nested version, in fewer lines. Pick whichever reads more clearly.",
          },
          {
            title: "Both in one [[ ]]",
            cmd: "t=35\nif [[ $t -ge 20 && $t -le 40 ]]; then echo \"normal\"; fi",
            out: "normal",
            note: "[[ ]] understands && and || inside it, and doesn't need quotes around variables. It's bash-only; on tiny boards whose /bin/sh is BusyBox, stick to [ ].",
          },
        ],
      },
      {
        title: "Any command can be the condition",
        body: [
          "Because if just checks an exit code, you can put any command there, not only [ ]. grep -q (quiet) succeeds when it finds a match; ls succeeds when the file exists.",
          "! in front flips the result: if ! command means \"if the command fails\". To hide a command's messages, send them to /dev/null: > /dev/null 2>&1.",
        ],
        examples: [
          { title: "Is this user on the system?", cmd: "if grep -q \"^learner:\" /etc/passwd; then echo \"user exists\"; fi", out: "user exists", note: "grep -q prints nothing; it only sets the exit code, which is exactly what if needs." },
          { title: "Is the I2C device there?", cmd: "if ls /dev/i2c-1 > /dev/null 2>&1; then echo \"I2C bus found\"; else echo \"no I2C bus\"; fi", out: "I2C bus found", note: "A real board start-up script does exactly this before starting a sensor program. > /dev/null 2>&1 throws away ls's normal output and its errors." },
          { title: "Create a folder only if it's missing", cmd: "if ! [ -d backup ]; then mkdir backup; echo \"created backup/\"; fi\nif ! [ -d backup ]; then mkdir backup; echo \"created backup/\"; fi", out: "created backup/", note: "The second time, backup already exists, so ! [ -d backup ] is false and nothing happens. (mkdir -p does this too, but the pattern works for anything.)" },
        ],
      },
      {
        title: "The test operators you'll use",
        body: ["The table below has the most common ones. The examples show one of each kind: text, files and numbers with (( ))."],
        table: [
          ["Kind", "Operator", "True when"],
          ["Text", "-z \"$s\" / -n \"$s\"", "s is empty / not empty"],
          ["Text", "\"$a\" = \"$b\" / \"$a\" != \"$b\"", "the texts are equal / different"],
          ["Numbers", "-eq -ne -gt -ge -lt -le", "=, ≠, >, ≥, <, ≤"],
          ["Files", "-e / -f / -d", "exists / is a regular file / is a folder"],
          ["Files", "-r / -w / -x / -s", "readable / writable / executable / not empty"],
          ["Files", "-c", "is a character device (like /dev/ttyS0)"],
          ["Logic", "!  &&  ||", "not / and / or"],
          ["Arithmetic", "(( a > b ))", "maths comparison with normal symbols"],
          ["Pattern", "[[ $s == sensor* ]]", "s matches a wildcard pattern"],
        ],
        examples: [
          {
            title: "Did the user give an argument? (-z)",
            file: { name: "greet.sh", text: "#!/bin/bash\nif [ -z \"$1\" ]; then\n  echo \"usage: $0 NAME\"\n  exit 1\nfi\necho \"Hello, $1\"" },
            cmd: "./greet.sh\n./greet.sh Manoj",
            out: "usage: ./greet.sh NAME\nHello, Manoj",
            note: "-z is true for empty text. exit 1 stops the script and reports failure, so a calling script can notice.",
          },
          { title: "Text comparison", cmd: "mode=auto\nif [ \"$mode\" = \"auto\" ]; then echo \"automatic mode\"; else echo \"manual mode\"; fi", out: "automatic mode", note: "Use = (or ==) for text. The quotes keep the test working even if mode is empty." },
          { title: "File checks", cmd: "if [ -f /etc/hostname ]; then echo \"hostname file exists\"; fi\nif [ -x projects/blink.sh ]; then echo \"can run it\"; else echo \"not executable yet\"; fi", out: "hostname file exists\nnot executable yet", note: "blink.sh exists but has no x permission, so -x is false. chmod +x would change that (lesson 4)." },
          { title: "Numbers with (( ))", cmd: "count=12\nif (( count > 10 )); then echo \"more than ten\"; fi\nif (( count % 2 == 0 )); then echo \"even\"; fi", out: "more than ten\neven", note: "Inside (( )) you can use >, <, ==, %, + and so on, and no $ is needed. It's bash-only and works with whole numbers." },
          { title: "Wildcard match with [[ ]]", cmd: "dev=sensor3\nif [[ $dev == sensor* ]]; then echo \"$dev is a sensor\"; fi", out: "sensor3 is a sensor", note: "In [[ ]], == with * or ? matches a pattern. In [ ] the * would be taken literally." },
        ],
      },
      {
        title: "One-line forms and short-circuits",
        body: [
          "At the prompt it's handy to write a whole if on one line: put ; before then, else and fi.",
          "For a single action, cmd1 && cmd2 runs cmd2 only if cmd1 succeeded, and cmd1 || cmd2 only if it failed. This is short and very common in scripts.",
        ],
        examples: [
          { title: "A one-line if … else", cmd: "t=75; if [ $t -gt 70 ]; then echo HOT; else echo OK; fi", out: "HOT", note: "Exactly the same as the multi-line version. The ; marks where each part ends." },
          { title: "&& and ||", cmd: "[ -f notes.txt ] && echo \"notes found\"\n[ -f nothing.txt ] || echo \"nothing.txt is missing\"", out: "notes found\nnothing.txt is missing", note: "&& means \"and then, if that worked\". || means \"otherwise\"." },
          { title: "Stop early when something is missing", cmd: "cd /sys/class/gpio && echo \"in $(pwd)\"\ncd /no/such/dir 2> /dev/null || echo \"cd failed, stopping here\"", out: "in /sys/class/gpio\ncd failed, stopping here", note: "cd dir && next_command is a safe habit: if cd fails, the next command doesn't run in the wrong folder." },
        ],
      },
    ],
    tasks: [
      { text: "Run a command that fails, then look at its exit code.", hint: "ls nothing.txt   then   echo $?", done: (sh) => runs(sh, /^echo\s+\$\?$/).some((e) => e.out.trim() !== "0") },
      { text: "Write an if on one line that prints HOT when t is over 70.", hint: "t=75; if [ $t -gt 70 ]; then echo HOT; fi", done: (sh) => runs(sh, /\bif\b.*\bfi\b/).some((e) => e.status === 0 && /HOT/i.test(e.out)) },
      { text: "Use && or || to run a command only if a file exists.", hint: "[ -f notes.txt ] && echo \"notes found\"", done: (sh) => runs(sh, /\[\s+-[fde]\s+\S+\s+\]\s*(&&|\|\|)/).length > 0 },
      {
        text: "Write temp.sh: it prints HOT above 70, WARM above 40, otherwise OK, and a usage message if no number is given.",
        hint: "nano temp.sh",
        code: "#!/bin/bash\nif [ $# -lt 1 ]; then\n  echo \"usage: $0 TEMPERATURE\"\n  exit 1\nfi\nif [ $1 -gt 70 ]; then\n  echo \"HOT: $1\"\nelif [ $1 -gt 40 ]; then\n  echo \"WARM: $1\"\nelse\n  echo \"OK: $1\"\nfi",
        done: (sh) => /\bif\b/.test(file(sh, "temp.sh")) && /\belif\b/.test(file(sh, "temp.sh")),
      },
      {
        text: "Test it three times: with 80, with 50 and with 20.",
        hint: "chmod +x temp.sh   then   ./temp.sh 80   and   ./temp.sh 50   and   ./temp.sh 20",
        done: (sh) => {
          const r = runs(sh, /^(\.\/|bash\s+|sh\s+)temp\.sh\s+\d+/);
          const out = (min: number, max: number, word: RegExp) => r.some((e) => { const n = Number(e.line.split(/\s+/)[1]); return n > min && n <= max && word.test(e.out); });
          return out(70, 1e9, /HOT/i) && out(40, 70, /WARM/i) && out(-1e9, 40, /OK/i);
        },
      },
      { text: "Run it with no number and check it stops with exit code 1.", hint: "./temp.sh   then   echo $?", done: (sh) => runs(sh, /^(\.\/|bash\s+|sh\s+)temp\.sh$/).some((e) => e.status === 1) },
    ],
    quickRef: [
      ["Write", "Meaning"],
      ["if CMD; then …; fi", "run … when CMD succeeds (exit code 0)"],
      ["if CMD; then …; else …; fi", "one block or the other"],
      ["if A; then …; elif B; then …; else …; fi", "first passing check wins"],
      ["[ \"$x\" -gt 5 ]", "number test (also -eq -ne -ge -lt -le)"],
      ["[ \"$s\" = \"text\" ]", "text equal (!= for different)"],
      ["[ -z \"$s\" ]  [ -n \"$s\" ]", "empty / not empty"],
      ["[ -f F ]  [ -d D ]  [ -e P ]", "file / folder / anything exists"],
      ["[ A ] && [ B ]   [ A ] || [ B ]", "and / or"],
      ["[[ $a > 1 && $s == x* ]]", "bash's test: && || and patterns inside"],
      ["(( n > 10 ))", "arithmetic comparison"],
      ["! CMD", "true when CMD fails"],
      ["CMD1 && CMD2   CMD1 || CMD2", "run CMD2 if CMD1 worked / failed"],
      ["echo $?", "exit code of the last command"],
      ["exit 1", "stop the script and report failure"],
    ],
    troubleshoot: [
      { error: "bash: syntax error near unexpected token `fi'", why: "Usually a missing ; before then on a one-line if (if [ $t -gt 70 ] then …), or a then/fi in the wrong place.", fix: "Write if [ … ]; then …; fi, or put then on its own line." },
      { error: "[: missing `]'", why: "[ is a command, so the closing ] must be a separate word: [ $t -gt 70] runs [ with \"70]\" as its last word.", fix: "Spaces everywhere: [ $t -gt 70 ]." },
      { error: "[30: command not found", why: "No space after [ , so bash looks for a command called [30.", fix: "[ $t -gt 70 ] with a space after [." },
      { error: "[: -gt: unary operator expected", why: "The variable was empty and unquoted, so the test became [ -gt 70 ].", fix: "Quote variables: [ \"$t\" -gt 70 ], and check arguments with -z first." },
      { error: "[: abc: integer expression expected", why: "-gt, -lt and -eq only work with whole numbers, and the value was text (or a decimal like 21.5).", fix: "Check the input, use = for text, or use awk or bc for decimals." },
      { error: "a file called 70 appears in your folder", why: "[ $t > 70 ] treats > as \"write output to a file\".", fix: "Use -gt inside [ ], or (( t > 70 ))." },
      { error: "[[: not found", why: "The script ran with sh (dash or BusyBox), which doesn't have bash's [[ ]].", fix: "Start the script with #!/bin/bash and run it as ./script.sh, or use [ ] for portable scripts." },
    ],
    mistakes: [
      "[$t -gt 70] without spaces: [ is a command, so it needs spaces around it just like any other command.",
      "if [ $t > 70 ]: > means \"write to a file\" and creates a file called 70. Use -gt for numbers.",
      "[ $mode = auto ] when mode is empty becomes [ = auto ], an error. Quote it: [ \"$mode\" = auto ].",
    ],
  },
  {
    slug: "loops",
    track: "Shell scripting",
    title: "9. Repeating work: for and while loops",
    goal: "Repeat commands over a list of items or until something changes.",
    why: "Reading a sensor every second, processing every log file, retrying until a device appears: all of these are loops. They are the heart of any monitoring or test script.",
    terms: [
      { term: "for … in … do … done", meaning: "Runs the block once for each item in a list, putting the item into a variable." },
      { term: "while … do … done", meaning: "Keeps running the block as long as a command succeeds (exit code 0)." },
      { term: "until", meaning: "The opposite of while: keeps going until the command succeeds." },
      { term: "seq", meaning: "Prints a range of numbers: seq 1 5 gives 1 2 3 4 5, one per line." },
      { term: "break / continue", meaning: "break leaves the loop now; continue skips to the next round." },
      { term: "Ctrl+C", meaning: "Stops a running command or a loop that never ends." },
    ],
    concepts: [
      {
        title: "for: once per item",
        body: [
          "for takes a list and runs the block for each item. The list can be written out, come from seq, or be file names from a pattern like *.txt.",
        ],
        example: { cmd: "for pin in 17 27 22; do echo \"setting up GPIO $pin\"; done", out: "setting up GPIO 17\nsetting up GPIO 27\nsetting up GPIO 22", note: "Same idea as for (int i...) in C, but over a list of words." },
      },
      {
        title: "while: keep going while something is true",
        body: [
          "while runs a check, and if it passes, runs the block, then checks again. Change something inside the loop (like a counter), or it never ends.",
          "Board scripts often use while true with sleep inside: an endless loop that checks a sensor every second until you press Ctrl+C. That's the same as the while (1) loop in your STM32 main().",
        ],
        example: { cmd: "i=3\nwhile [ $i -gt 0 ]; do echo $i; i=$((i - 1)); done\necho Go!", out: "3\n2\n1\nGo!", note: "i=$((i - 1)) counts down, so the check eventually fails and the loop ends." },
      },
      {
        title: "for loops: every way you'll meet them",
        body: ["for runs its body once for each item in a list. The list can be typed out, a range, a set of files, an array, or a C-style counter."],
        examples: [
          { title: "A typed list", cmd: "for pin in 17 27 22; do echo \"setting up GPIO $pin\"; done", out: "setting up GPIO 17\nsetting up GPIO 27\nsetting up GPIO 22", note: "pin takes each value in turn." },
          { title: "A range with {start..end}", cmd: "for i in {1..5}; do echo -n \"$i \"; done\necho\nfor i in {0..10..5}; do echo \"step $i\"; done", out: "1 2 3 4 5 \nstep 0\nstep 5\nstep 10", note: "{1..5} expands to 1 2 3 4 5; {0..10..5} counts in steps of 5. echo -n prints without a newline." },
          { title: "seq, when the end is in a variable", cmd: "n=3\nfor i in $(seq 1 $n); do echo \"reading $i\"; done", out: "reading 1\nreading 2\nreading 3", note: "{1..$n} does NOT work (braces expand before variables), so use $(seq 1 $n)." },
          { title: "C-style counter", cmd: "for ((i = 0; i < 3; i++)); do echo \"i = $i\"; done", out: "i = 0\ni = 1\ni = 2", note: "The same three parts as a C for loop: start; condition; step." },
          { title: "Every file that matches a pattern", cmd: "for f in projects/*; do echo \"found: $f\"; done", out: "found: projects/blink.sh\nfound: projects/sensor.log", note: "projects/* expands to the matching names, sorted." },
          { title: "Over an array", cmd: "boards=(\"Raspberry Pi\" \"Jetson Orin\" BeagleBone)\nfor b in \"${boards[@]}\"; do echo \"board: $b\"; done", out: "board: Raspberry Pi\nboard: Jetson Orin\nboard: BeagleBone", note: "Quoting \"${boards[@]}\" keeps \"Raspberry Pi\" as one item." },
        ],
      },
      {
        title: "while and until loops",
        body: [
          "while repeats as long as its condition succeeds; until repeats until it succeeds. Use them when you don't know in advance how many times to go round: waiting for a device, reading a file line by line, retrying.",
        ],
        examples: [
          { title: "Count down with while", cmd: "i=3\nwhile [ $i -gt 0 ]; do echo $i; i=$((i - 1)); done\necho Go!", out: "3\n2\n1\nGo!", note: "Something inside the loop must change the condition, or it never ends." },
          { title: "The same with until", cmd: "i=3\nuntil [ $i -eq 0 ]; do echo $i; i=$((i - 1)); done", out: "3\n2\n1", note: "until is while with the condition flipped. Pick whichever reads more naturally." },
          { title: "while with (( ))", cmd: "i=0\nwhile (( i < 3 )); do echo \"try $i\"; (( i++ )); done", out: "try 0\ntry 1\ntry 2", note: "(( )) lets you write the condition with < and ++ as in C." },
          { title: "Read a file line by line", cmd: "while read line; do echo \"> $line\"; done < notes.txt", out: "> Things to learn:\n> - the shell\n> - files and folders\n> - permissions\n> - processes\n> - talking to hardware", note: "< notes.txt after done feeds the file to the loop; read takes one line each time and fails at the end, which stops the loop." },
          { title: "Split each line into fields", cmd: "while IFS=: read user x uid rest; do echo \"$user has id $uid\"; done < /etc/passwd", out: "root has id 0\nlearner has id 1000", note: "IFS=: tells read to split at colons. The last name (rest) gets everything left over." },
          { title: "Loop over a command's output", cmd: "grep WARNING projects/sensor.log | while read day time rest; do echo \"overheat at $time\"; done", out: "overheat at 12:15", note: "cmd | while read … is the standard way to process each line another command prints." },
        ],
      },
      {
        title: "Stopping early: break and continue",
        body: ["break leaves the loop straight away. continue skips the rest of this round and starts the next one."],
        examples: [
          { title: "break: stop at the first problem", cmd: "for t in 21 23 26 22; do\n  if [ $t -gt 25 ]; then echo \"too hot: $t, stopping\"; break; fi\n  echo \"ok: $t\"\ndone", out: "ok: 21\nok: 23\ntoo hot: 26, stopping", note: "22 is never checked: break ended the loop." },
          { title: "continue: skip some items", cmd: "for n in {1..6}; do\n  (( n % 2 == 0 )) && continue\n  echo \"odd: $n\"\ndone", out: "odd: 1\nodd: 3\nodd: 5", note: "For even numbers continue jumps straight to the next round, so echo is skipped." },
        ],
      },
      {
        title: "Loops that do real work",
        body: ["A few patterns you'll reuse again and again: adding things up, counting, nesting, and retrying until something is ready."],
        examples: [
          { title: "Add up values", cmd: "total=0\nfor n in 4 8 15 16; do total=$((total + n)); done\necho \"total: $total\"", out: "total: 43", note: "Start at 0 and add each item." },
          { title: "Count lines in a log", cmd: "count=0\nwhile read line; do count=$((count + 1)); done < projects/sensor.log\necho \"$count readings\"", out: "24 readings", note: "wc -l does this in one command, but the loop lets you count only some lines, or do more per line." },
          { title: "Nested loops: a small table", cmd: "for r in 1 2 3; do\n  for c in 1 2 3; do printf \"%3d\" $((r * c)); done\n  echo\ndone", out: "  1  2  3\n  2  4  6\n  3  6  9", note: "The inner loop runs completely for each round of the outer loop." },
          { title: "Retry until a device appears", cmd: "tries=0\nuntil [ -e /dev/i2c-1 ] || [ $tries -ge 5 ]; do sleep 1; tries=$((tries + 1)); done\n[ -e /dev/i2c-1 ] && echo \"I2C ready after $tries retries\"", out: "I2C ready after 0 retries", note: "Start-up scripts wait like this for a driver to create its /dev file, with a limit so they never hang for ever." },
          { title: "A loop that runs for ever (stop with Ctrl+C)", cmd: "while true; do echo \"tick\"; sleep 1; done", out: "tick\ntick\ntick\n^C", note: "while true never ends by itself. Board programs often look like this; Ctrl+C (SIGINT) stops it. Try it in the terminal.", check: false },
        ],
      },
    ],
    tasks: [
      { text: "Print three GPIO numbers with a for loop.", hint: "for pin in 17 27 22; do echo \"GPIO $pin\"; done", done: (sh) => runs(sh, /^for\s/).some((e) => e.status === 0 && e.out.split("\n").filter(Boolean).length >= 3) },
      { text: "Loop over numbers made by seq.", hint: "for n in $(seq 1 5); do echo \"reading $n\"; done", done: (sh) => runs(sh, /^for\s.*\bseq\b/).some((e) => e.status === 0) },
      { text: "Count down from 3 with a while loop.", hint: "i=3; while [ $i -gt 0 ]; do echo $i; i=$((i - 1)); done", done: (sh) => runs(sh, /\bwhile\b.*\bdone\b/).some((e) => e.status === 0 && /3\s+2\s+1/.test(e.out)) },
      {
        text: "Write countdown.sh that counts down from $1 and then prints Go!",
        hint: "nano countdown.sh   then   chmod +x countdown.sh   then   ./countdown.sh 3",
        code: "#!/bin/bash\ni=${1:-3}\nwhile [ $i -gt 0 ]; do\n  echo $i\n  sleep 1\n  i=$((i - 1))\ndone\necho \"Go!\"",
        done: (sh) => runs(sh, /^(\.\/|bash\s+|sh\s+)countdown\.sh\s+\d+/).some((e) => e.status === 0 && /Go/.test(e.out)),
      },
      { text: "Start an endless loop and stop it with Ctrl+C.", hint: "while true; do date; sleep 1; done   then press Ctrl+C", done: (sh) => runs(sh, /^while\s+(true|:)/).some((e) => e.status === 130) },
    ],
    quickRef: [
      ["Write", "Meaning"],
      ["for x in a b c; do …; done", "once per item"],
      ["for i in {1..10}; do", "a range ({1..10..2} for steps)"],
      ["for i in $(seq 1 $n); do", "a range that uses a variable"],
      ["for ((i=0; i<n; i++)); do", "C-style counter"],
      ["for f in *.log; do", "every matching file"],
      ["for x in \"${arr[@]}\"; do", "every array element"],
      ["while COND; do …; done", "repeat while COND succeeds"],
      ["until COND; do …; done", "repeat until COND succeeds"],
      ["while read line; do …; done < file", "each line of a file"],
      ["cmd | while read a b; do", "each line of cmd's output, split into fields"],
      ["IFS=: read a b c", "split at : instead of spaces"],
      ["break  /  continue", "leave the loop / skip to the next round"],
      ["while true; do …; sleep 1; done", "forever (Ctrl+C stops it)"],
    ],
    troubleshoot: [
      { error: "bash: syntax error near unexpected token `done'", why: "Usually a missing do, or a missing ; before do on one line (for i in 1 2 3 do …).", fix: "for i in 1 2 3; do …; done" },
      { error: "(the loop prints {1..$n} literally)", why: "Brace ranges are expanded before variables, so {1..$n} is never a range.", fix: "Use $(seq 1 $n) or for ((i=1; i<=n; i++))." },
      { error: "(the loop never stops)", why: "Nothing inside the loop changes the condition, e.g. i=$((i - 1)) is missing.", fix: "Press Ctrl+C, then make sure the condition can become false." },
      { error: "(a variable set inside cmd | while … is empty after the loop)", why: "In real bash each side of a pipe runs in its own subshell, so changes inside the loop are lost when it ends.", fix: "Feed the loop with done < file or done < <(cmd) instead of a pipe." },
      { error: "(a file name with spaces is split into two)", why: "for f in $(ls) splits at spaces.", fix: "Use for f in * and quote \"$f\" everywhere." },
    ],
    mistakes: [
      "Forgetting to change the counter in a while loop: it runs forever. Ctrl+C gets you out.",
      "for f in ls: loops over the single word ls. You meant for f in $(ls), or better, for f in *.",
      "No sleep in a polling loop: it uses 100% of the CPU. Even sleep 0.1 makes a huge difference on a small board.",
    ],
  },
  {
    slug: "button-script",
    track: "Shell scripting",
    title: "10. Project: a button that controls the LED",
    goal: "Combine everything: a script that watches the button on GPIO 27 and switches the LED on GPIO 17.",
    why: "This is a complete little embedded Linux program: set up hardware, loop forever, read an input, drive an output. Many real products start life as a script like this before being rewritten in C.",
    terms: [
      { term: "Polling", meaning: "Checking an input again and again in a loop, like reading IDR in your STM32 while (1) loop." },
      { term: "Active low", meaning: "The button reads 0 when pressed because a pull-up resistor holds it at 1 otherwise." },
      { term: "2>/dev/null", meaning: "Throws away error messages. Handy when export complains the pin is already exported." },
    ],
    concepts: [
      {
        title: "The plan",
        body: [
          "1) Export GPIO 17 and 27 and make 17 an output (from lesson 6).  2) Loop forever.  3) Read the button's value into a variable.  4) If it is 0 (pressed), write 1 to the LED, otherwise write 0.  5) Sleep a little so the CPU can rest.",
          "Compare it with the STM32 version you wrote: the structure is identical. Only the way you reach the pins changed, from registers to files.",
        ],
        table: [
          ["Step", "STM32 (registers)", "Linux (shell)"],
          ["Set up output", "GPIOB->MODER |= 1 << 0", "echo out > …/gpio17/direction"],
          ["Loop forever", "while (1) { … }", "while true; do … done"],
          ["Read button", "GPIOC->IDR & (1 << 13)", "v=$(cat …/gpio27/value)"],
          ["LED on", "GPIOB->ODR |= 1 << 0", "echo 1 > …/gpio17/value"],
        ],
      },
      {
        title: "The script",
        body: ["Read it line by line before you type it. Every line is something you have already used."],
        example: {
          cmd: "cat button.sh",
          out: "#!/bin/bash\nG=/sys/class/gpio\necho 17 > $G/export 2>/dev/null\necho 27 > $G/export 2>/dev/null\necho out > $G/gpio17/direction\necho \"Press the button (Ctrl+C to stop)\"\nwhile true; do\n  v=$(cat $G/gpio27/value)\n  if [ \"$v\" = \"0\" ]; then\n    echo 1 > $G/gpio17/value\n  else\n    echo 0 > $G/gpio17/value\n  fi\n  sleep 0.1\ndone",
          note: "G=/sys/class/gpio saves typing the long path every time.",
        },
      },
      {
        title: "The building blocks, one at a time",
        body: ["Before running the full project, try each piece on its own. Every one of these is something you will reuse in real board scripts."],
        examples: [
          { title: "Export a pin only if needed", cmd: "[ -d /sys/class/gpio/gpio17 ] || echo 17 > /sys/class/gpio/export\n[ -d /sys/class/gpio/gpio17 ] || echo 17 > /sys/class/gpio/export\nls /sys/class/gpio", out: "export  gpio17/  unexport", note: "The second line does nothing because gpio17 already exists, so there's no \"Device or resource busy\" error." },
          { title: "A function for the LED", cmd: "echo 17 > /sys/class/gpio/export\necho out > /sys/class/gpio/gpio17/direction\nled() { echo \"$1\" > /sys/class/gpio/gpio17/value; echo \"LED set to $1\"; }\nled 1\nled 0", out: "LED set to 1\nLED set to 0", note: "A function gives a sequence of commands a name; $1 inside it is the function's first argument." },
          { title: "Read the button into a variable", cmd: "echo 27 > /sys/class/gpio/export\nv=$(cat /sys/class/gpio/gpio27/value)\nif [ \"$v\" = \"0\" ]; then echo pressed; else echo released; fi", out: "released", note: "The button pulls the pin to 0 when pressed, so 1 means released." },
          { title: "React only when the value changes", cmd: "prev=1\nfor v in 1 1 0 0 1; do\n  if [ \"$v\" != \"$prev\" ]; then echo \"changed to $v\"; fi\n  prev=$v\ndone", out: "changed to 0\nchanged to 1", note: "Here a list stands in for five button readings. Remembering the last value means you act once per press, not on every loop." },
          { title: "Clean up when stopped", file: { name: "cleanup.sh", text: "#!/bin/bash\nstop() {\n  echo \"stopping: LED off\"\n  exit 0\n}\ntrap stop INT\necho \"running (Ctrl+C to stop)\"\nwhile true; do sleep 1; done" }, cmd: "./cleanup.sh", out: "running (Ctrl+C to stop)\n^C\nstopping: LED off", note: "trap stop INT runs stop when you press Ctrl+C, so the script can switch the LED off before leaving.", check: false },
        ],
      },
    ],
    tasks: [
      {
        text: "Write button.sh with nano.",
        hint: "nano button.sh",
        code: "#!/bin/bash\nG=/sys/class/gpio\necho 17 > $G/export 2>/dev/null\necho 27 > $G/export 2>/dev/null\necho out > $G/gpio17/direction\necho \"Press the button (Ctrl+C to stop)\"\nwhile true; do\n  v=$(cat $G/gpio27/value)\n  if [ \"$v\" = \"0\" ]; then\n    echo 1 > $G/gpio17/value\n  else\n    echo 0 > $G/gpio17/value\n  fi\n  sleep 0.1\ndone",
        done: (sh) => /gpio27/.test(file(sh, "button.sh")) && /gpio17/.test(file(sh, "button.sh")) && /\bwhile\b/.test(file(sh, "button.sh")),
      },
      { text: "Make it executable and start it.", hint: "chmod +x button.sh   then   ./button.sh", done: (sh) => sh.sys.ledFollowedButton || runs(sh, /^(\.\/|bash\s+|sh\s+)button\.sh/).some((e) => e.status !== 126 && e.status !== 127) },
      { text: "Hold the button in the Board panel: the LED should light while you hold it.", hint: "press and hold the button on the right while the script runs", done: (sh) => sh.sys.ledFollowedButton },
      { text: "Stop the script with Ctrl+C.", hint: "click in the terminal and press Ctrl+C", done: (sh) => runs(sh, /^(\.\/|bash\s+|sh\s+)button\.sh/).some((e) => e.status === 130) },
    ],
    quickRef: [
      ["Write", "Meaning"],
      ["[ -d $G/gpio17 ] || echo 17 > $G/export", "export once"],
      ["echo out > $G/gpio17/direction", "make it an output"],
      ["echo 1 > $G/gpio17/value", "LED on (0 = off)"],
      ["v=$(cat $G/gpio27/value)", "read the button (0 = pressed)"],
      ["name() { …; }", "define a function; call it as name arg"],
      ["trap func INT", "run func on Ctrl+C"],
      ["sleep 0.1", "wait 100 ms so the loop doesn't use 100% CPU"],
    ],
    troubleshoot: [
      { error: "bash: echo: write error: Device or resource busy", why: "The pin is already exported (or used by a driver).", fix: "Check first: [ -d /sys/class/gpio/gpio17 ] || echo 17 > /sys/class/gpio/export." },
      { error: "bash: echo: write error: Operation not permitted", why: "You wrote a value before setting the direction to out.", fix: "echo out > /sys/class/gpio/gpio17/direction first." },
      { error: "bash: /sys/class/gpio/export: Permission denied", why: "On a real board GPIO files belong to root or the gpio group.", fix: "Run with sudo, or add your user to the gpio group (sudo usermod -aG gpio $USER, then log in again)." },
      { error: "(the LED stays on after Ctrl+C)", why: "The script stopped mid-loop with no cleanup.", fix: "Add a trap that switches the LED off and unexports the pins." },
    ],
    mistakes: [
      "Writing if [ $v = 0 ] while the pin isn't exported yet: $v is empty, and [ = 0 ] is an error. Export first, and quote \"$v\".",
      "Using == inside [ ]: it works in bash but not in plain sh. = is the safe choice.",
      "Forgetting sleep: the loop spins as fast as it can and the board feels slow.",
    ],
    hardware: true,
  },
  {
    slug: "processes-threads",
    track: "How Linux works",
    title: "11. Processes and threads",
    goal: "Know what a process and a thread really are, how they are created, the states they move through, and what a context switch costs.",
    why: "Every interview for embedded Linux starts here, and it decides how you design an application: one process or several, threads or not, and how they talk to each other.",
    terms: [
      { term: "Program vs process", meaning: "A program is a file on disk. A process is that program running: its own memory, open files, PID and at least one thread." },
      { term: "Thread", meaning: "A path of execution inside a process. Threads of one process share its memory and files, but each has its own stack and registers." },
      { term: "PID / PPID", meaning: "Process ID, and the parent's process ID. Every process except PID 1 was created by a parent." },
      { term: "fork()", meaning: "Creates a copy of the calling process. The parent gets the child's PID back; the child gets 0." },
      { term: "exec()", meaning: "Replaces the current program in a process with a new one. fork + exec is how the shell starts every command." },
      { term: "wait()", meaning: "A parent waits for a child to finish and collects its exit code." },
      { term: "Context switch", meaning: "The kernel stops one task, saves its registers, and loads another's. Switching between processes also switches the memory map." },
      { term: "Zombie", meaning: "A child that has finished but whose parent hasn't called wait() yet. It holds only a PID and an exit code." },
    ],
    concepts: [
      {
        title: "Process: a program with its own world",
        examples: [
          {"title": "Parent and child", "cmd": "echo \"my shell is $$\"\nps -o pid,ppid,comm", "out": "my shell is 785\n PID PPID COMMAND\n 785    1 bash\n 882  785 python3\n1031  785 camera_app\n1044  785 backup.sh\n1059  785 motor_ctrl", "note": "Every process except init has a parent (PPID). Here your shell is the parent of the programs it started."},
        ],
        body: [
          "When you run a program, the kernel creates a process: a private virtual memory space (code, data, heap, stack), a table of open files, a PID, a user ID for permissions, and one thread to run it.",
          "Because each process has private memory, a bug in one can't corrupt another. That isolation is why your camera_app crashing doesn't take down sshd.",
        ],
        example: { cmd: "ps -o pid,ppid,stat,comm", out: "PID PPID STAT COMMAND\n785    1 S    bash\n882  785 R    python3\n1031 785 R    camera_app\n...", note: "PPID 785 means bash started them: bash is their parent." },
      },
      {
        title: "How a new process starts: fork, exec, wait",
        examples: [
          {"title": "The whole family", "cmd": "pstree -p", "out": "init(1)\n├─systemd-journald(494)\n├─sshd(591)\n├─cron(688)\n└─bash(785)\n  ├─python3(882)\n  ├─camera_app(1031)───3*[{threads}]\n  ├─backup.sh(1044)\n  └─motor_ctrl(1059)", "note": "init(1) at the top, then services, then your bash and everything it started."},
        ],
        body: [
          "1) The shell calls fork(): the kernel makes a child that is a copy of the shell (thanks to copy-on-write, nothing is really copied until someone writes).  2) The child calls exec(\"/bin/ls\"), which throws away the shell's code and loads ls.  3) The parent shell calls wait() and sleeps until ls exits, then reads its exit code into $?.",
          "If a parent never calls wait(), its finished children stay as zombies (state Z). If a parent dies first, its children become orphans and are adopted by PID 1 (init/systemd), which reaps them.",
        ],
        example: { cmd: "pstree -p", out: "init(1)\n├─systemd-journald(494)\n├─sshd(591)\n├─cron(688)\n└─bash(785)\n  ├─python3(882)\n  ├─camera_app(1031)───3*[{threads}]\n  ...", note: "Every process is in one family tree that starts at PID 1." },
      },
      {
        title: "Threads: several workers sharing one process",
        examples: [
          {"title": "The threads of one process", "cmd": "ps -T -p 1031", "out": "  PID  SPID CMD\n 1031  1031 camera_app\n 1031  1032 capture\n 1031  1033 encode\n 1031  1034 network", "note": "Same PID, different SPID (thread ID). All four share camera_app's memory."},
          {"title": "Count them", "cmd": "grep Threads /proc/1031/status", "out": "Threads:\t4", "note": "The kernel keeps this number up to date for every process."},
        ],
        body: [
          "A thread is cheaper than a process: it shares the process's memory, so creating it and switching between threads of the same process doesn't change the memory map (no page-table switch, fewer TLB flushes).",
          "The price is safety: threads can overwrite each other's data, which is why they need locks (lesson 14). In Linux, the kernel schedules threads, not processes: each thread is a task with its own ID.",
        ],
        table: [
          ["", "Process", "Thread"],
          ["Memory", "Private", "Shared with the other threads of its process"],
          ["Create with", "fork() + exec()", "pthread_create()"],
          ["Cost to create and switch", "Higher", "Lower"],
          ["If it crashes", "Only that process dies", "The whole process dies"],
          ["Talk to each other with", "Pipes, sockets, shared memory, signals", "Shared variables (with locks)"],
        ],
        example: { cmd: "ps -T -p 1031", out: "  PID  SPID CMD\n 1031  1031 camera_app\n 1031  1032 capture\n 1031  1033 encode\n 1031  1034 network", note: "One process (PID 1031), four threads, each with its own ID (SPID)." },
      },
      {
        title: "Process states",
        examples: [
          {"title": "Who is running, who is waiting?", "cmd": "ps -o pid,stat,comm", "out": " PID STAT COMMAND\n 785    S bash\n 882    R python3\n1031    R camera_app\n1044    R backup.sh\n1059    S motor_ctrl", "note": "R running or ready, S sleeping (waiting for something), D waiting for hardware, Z finished but not collected, T stopped."},
          {"title": "Stop and continue a process", "cmd": "kill -STOP 1044\nps -o pid,stat,comm | grep backup\nkill -CONT 1044\nps -o pid,stat,comm | grep backup", "out": "[backup.sh 1044 is stopped (state T). kill -CONT 1044 resumes it]\n1044    T backup.sh\n1044    S backup.sh", "note": "SIGSTOP freezes it (T), SIGCONT lets it carry on (S)."},
          {"title": "Context switches", "cmd": "grep ctxt /proc/1031/status", "out": "voluntary_ctxt_switches:\t900\nnonvoluntary_ctxt_switches:\t4100", "note": "voluntary: it gave the CPU up itself (waiting for I/O). nonvoluntary: the scheduler took it away."},
        ],
        body: [
          "R = running or ready to run, waiting for a CPU.  S = sleeping until something happens (a key press, data, a timer). Most processes are here most of the time.  D = uninterruptible sleep, usually waiting for disk or hardware. It can't be killed until the I/O finishes.  T = stopped (Ctrl+Z or a debugger).  Z = zombie: finished, waiting for its parent to read the exit code.",
        ],
        example: { cmd: "cat /proc/1031/status", out: "Name:\tcamera_app\nState:\tR (running)\nPid:\t1031\nPPid:\t785\nThreads:\t4\n...\nvoluntary_ctxt_switches:\t900\nnonvoluntary_ctxt_switches:\t4100", note: "Voluntary = it went to sleep by itself. Non-voluntary = the scheduler took the CPU away (preempted it)." },
      },
    ],
    tasks: [
      { text: "Find your shell's PID, then list processes with their parent PIDs.", hint: "echo $$   then   ps -o pid,ppid,stat,comm", done: (sh) => ran(sh, /^echo\s+\$\$/) && ran(sh, /^ps\b.*ppid/) },
      { text: "See the whole process family tree.", hint: "pstree -p", done: (sh) => ran(sh, /^pstree/) },
      { text: "List the threads of camera_app (PID 1031).", hint: "ps -T -p 1031", done: (sh) => ran(sh, /^ps\b.*-[TL]/) },
      { text: "Read camera_app's state, thread count and context switches from /proc.", hint: "cat /proc/1031/status", done: (sh) => ran(sh, /\/proc\/\d+\/status/) },
    ],
    quickRef: [
      ["Command", "Shows you"],
      ["echo $$", "your shell's PID"],
      ["ps -o pid,ppid,stat,comm", "PIDs, parents and states"],
      ["pstree -p", "the family tree"],
      ["ps -T -p PID", "a process's threads"],
      ["cat /proc/PID/status", "state, threads, context switches"],
      ["kill -STOP / -CONT PID", "freeze / continue"],
    ],
    troubleshoot: [
      {"error": "A Z (zombie) process won't go away", "why": "It has finished, but its parent never called wait() to collect it.", "fix": "Fix or restart the parent. Killing a zombie does nothing."},
      {"error": "A D process won't die, even with kill -9", "why": "It is waiting inside a driver for hardware and can't be interrupted.", "fix": "Find the stuck device in dmesg; often only a reboot clears it."},
    ],
    mistakes: [
      "Saying a thread is \"a small process\": the key difference is that threads share one address space.",
      "Thinking kill -9 removes a zombie: it is already dead. Its parent must wait() for it, or the parent must exit.",
      "Forgetting that fork() returns twice: once in the parent (child's PID) and once in the child (0).",
    ],
    interview: [
      { q: "What is the difference between a process and a thread?", a: "A process has its own virtual address space, file table and resources; a thread is an execution path inside a process. Threads of a process share memory and open files but have their own stack, registers and thread ID. Threads are cheaper to create and switch, but a bug in one thread can corrupt or crash the whole process, and shared data needs synchronization." },
      { q: "What happens when you type ls in the shell?", a: "The shell parses the line, calls fork() to create a child, and the child calls exec() to replace itself with /bin/ls. The parent calls wait() (waitpid) and sleeps. ls runs, makes system calls (open, getdents, write) and exits; the kernel wakes the shell, which stores the exit status in $? and prints the next prompt." },
      { q: "What is a zombie process, and how do you get rid of it?", a: "A child that has exited but whose parent hasn't collected its exit status with wait(). It uses no CPU or memory except a process-table entry. You fix the parent so it calls wait() (or handles SIGCHLD), or kill the parent; the zombie is then adopted by init, which reaps it." },
      { q: "What is a context switch and why is it expensive?", a: "The kernel saves the current task's registers and state and restores another task's. Between processes it also switches the page tables, which can flush the TLB and pollute caches. It happens on a timer tick when the slice runs out, when a task blocks, or when a higher-priority task wakes up. Too many switches waste CPU time." },
      { q: "What is copy-on-write in fork()?", a: "After fork(), parent and child share the same physical pages, marked read-only. Only when one of them writes to a page does the kernel make a private copy of that page. This makes fork() fast, especially when exec() follows immediately." },
    ],
  },
  {
    slug: "scheduling",
    track: "How Linux works",
    title: "12. Scheduling: who gets the CPU",
    goal: "Understand how Linux decides which task runs next: time slices, preemption, nice values, the fair scheduler, and real-time policies.",
    why: "\"Explain the Linux scheduler\" and \"what is the difference between SCHED_FIFO and SCHED_OTHER\" are classic embedded interview questions. In products it decides whether your motor-control loop is late while a backup runs.",
    terms: [
      { term: "Scheduler", meaning: "The part of the kernel that picks which ready task runs on each CPU, and for how long." },
      { term: "Time slice (quantum)", meaning: "How long a task may run before the scheduler checks if someone else should get a turn." },
      { term: "Preemption", meaning: "Taking the CPU away from a running task, for example when its slice ends or a more important task wakes up." },
      { term: "Rescheduling", meaning: "The moment the kernel runs the scheduler again to choose the next task: after an interrupt, when a task sleeps, wakes or its slice ends." },
      { term: "nice", meaning: "A hint from -20 (most CPU) to 19 (least CPU) for normal tasks. Each step is about 10% more or less CPU time." },
      { term: "SCHED_OTHER", meaning: "The default policy for normal tasks, shared fairly by nice weight (CFS, and since kernel 6.6 its successor EEVDF)." },
      { term: "SCHED_FIFO / SCHED_RR", meaning: "Real-time policies with priority 1-99. They always run before normal tasks. FIFO runs until it blocks; RR also takes turns with equal-priority tasks." },
      { term: "Starvation", meaning: "A task that never gets the CPU because others always win." },
    ],
    concepts: [
      {
        title: "Why there is a scheduler at all",
        body: [
          "A CPU core runs one thing at a time. With 100 tasks and 4 cores, the kernel has to keep choosing. Switching every few milliseconds makes it look as if everything runs at once.",
          "The scheduler balances three goals that fight each other: throughput (get the most work done), latency (respond quickly to input) and fairness (nobody waits forever).",
        ],
      },
      {
        title: "Classic algorithms (these come up in interviews)",
        body: [
          "Try each one in the simulator below. Change the tasks and watch the waiting times and the number of context switches.",
          "Things to notice: with first come, first served, the \"one long task\" preset makes ssh wait for the backup (the convoy effect). Round robin fixes that, but a tiny quantum means many context switches. Priority scheduling serves important tasks fast but can starve unimportant ones.",
        ],
        sim: "scheduler",
      },
      {
        title: "What Linux actually does for normal tasks: fair share by weight",
        examples: [
          {"title": "Nice value, priority and policy", "cmd": "ps -eo pid,ni,pri,cls,comm", "out": " PID NI PRI CLS COMMAND\n   1  0  20  TS init\n   2  0  20  TS [kthreadd]\n 494  0  20  TS systemd-journald\n 591  0  20  TS sshd\n 688  0  20  TS cron\n 785  0  20  TS bash\n 882  0  20  TS python3\n  14  0  20  TS [ksoftirqd/0]\n 152  - -51  FF [irq/45-gpio-button]\n1031  0  20  TS camera_app\n1044  0  20  TS backup.sh\n1059  0  20  TS motor_ctrl", "note": "NI is the nice value (-20 most important, 19 least). CLS TS means the normal fair scheduler."},
          {"title": "Make a CPU hog nicer", "cmd": "renice -n 10 -p 1044\nps -eo pid,ni,comm | grep backup", "out": "1044 (process ID) old priority 0, new priority 10\n1044 10 backup.sh", "note": "Raising nice is allowed for your own processes. Lowering it below 0 needs root."},
          {"title": "Being greedy needs root", "cmd": "renice -n -5 -p 882", "out": "renice: failed to set priority for 882 (process ID): Permission denied\n(Normal users may only make their tasks *less* important. Lowering nice needs sudo.)", "note": "Only root may make a process more important than normal."},
        ],
        body: [
          "Linux's normal scheduler doesn't hand out fixed slices. Each task has a virtual runtime that grows as it runs, scaled by its nice weight (nice 0 = 1024, and each nice step changes the weight by about 1.25 times). The scheduler always picks the task that is furthest behind. CFS did this for 15 years; since kernel 6.6, EEVDF uses the same weighting and adds deadlines so short, interactive tasks get served sooner.",
          "The result: two busy tasks at nice 0 get 50/50. At nice 0 versus nice 10, the nice 0 task gets about 90% of the CPU. Pick the \"nice 0 vs nice 10\" preset with the Linux fair scheduler to see it.",
        ],
        example: { cmd: "ps -eo pid,ni,pri,cls,comm", out: "PID  NI PRI CLS COMMAND\n 882   0  20 TS  python3\n1044   0  20 TS  backup.sh\n 152   - -51 FF  [irq/45-gpio-button]", note: "CLS TS = normal (SCHED_OTHER), FF = SCHED_FIFO. The IRQ thread is real-time." },
      },
      {
        title: "Real-time policies: when late means broken",
        examples: [
          {"title": "Check a process's policy", "cmd": "chrt -p 152", "out": "pid 152's current scheduling policy: SCHED_FIFO\npid 152's current scheduling priority: 50", "note": "The button's IRQ thread runs as SCHED_FIFO: it always runs before normal tasks."},
          {"title": "Make the motor task real-time", "cmd": "sudo chrt -f -p 60 1059\nchrt -p 1059", "out": "pid 1059's current scheduling policy: SCHED_FIFO\npid 1059's current scheduling priority: 60", "note": "-f is SCHED_FIFO, 60 is the real-time priority (1 to 99)."},
          {"title": "Real-time needs root", "cmd": "chrt -f -p 60 1059", "out": "chrt: failed to set pid 1059's policy: Operation not permitted (real-time scheduling needs sudo)", "note": "A runaway real-time task can freeze the board, so normal users aren't allowed."},
        ],
        body: [
          "SCHED_FIFO and SCHED_RR tasks have a priority from 1 to 99 and always run before every normal task. A FIFO task keeps the CPU until it blocks or a higher real-time priority wakes up; there is no time slice. SCHED_RR is the same but rotates between tasks of equal priority.",
          "Use them for control loops, audio and motor control. Be careful: a buggy FIFO task in an endless loop can freeze everything below it. Linux keeps 5% of each second for normal tasks by default (RT throttling) so you can still log in and kill it. With the PREEMPT_RT patches, now part of the mainline kernel since 6.12, even most kernel code can be preempted, giving latencies in the tens of microseconds.",
        ],
        table: [
          ["Policy", "Who uses it", "Priority", "Time slice"],
          ["SCHED_OTHER (TS)", "Almost everything", "nice -20..19", "Fair share by weight"],
          ["SCHED_FIFO (FF)", "Control loops, IRQ threads", "1..99, higher first", "None: runs until it blocks"],
          ["SCHED_RR (RR)", "Several equal real-time tasks", "1..99", "Rotates at equal priority"],
          ["SCHED_IDLE", "Work that runs only when idle", "Lowest", "Only when nothing else wants the CPU"],
        ],
      },
      {
        title: "When does rescheduling happen?",
        body: [
          "1) The timer interrupt fires and the current task has used its fair share.  2) The running task blocks: it reads from a socket with no data, sleeps, or waits for a lock.  3) A task wakes up (data arrived, timer expired) and is more deserving than the current one.  4) A task changes priority or yields (sched_yield).",
          "In each case the kernel sets a \"need reschedule\" flag, and on the way back from the interrupt or system call it calls the scheduler, which picks the next task and does the context switch.",
        ],
      },
    ],
    tasks: [
      { text: "In the simulator, load \"One long task\" and compare First come, first served with Round robin.", hint: "use the buttons above the task table", done: (sh) => did(sh, "sched-preset-convoy") && did(sh, "sched-algo-fcfs") && did(sh, "sched-algo-rr") },
      { text: "With the Linux fair scheduler, load \"nice 0 vs nice 10\" and see who gets the CPU.", hint: "click Linux fair scheduler, then the nice preset", done: (sh) => did(sh, "sched-preset-nice") && did(sh, "sched-algo-cfs") },
      { text: "Load \"Real-time motor task\" and see the motor task jump ahead of everything.", hint: "click the Real-time motor task preset", done: (sh) => did(sh, "sched-preset-rt") },
      { text: "In the terminal, list processes with their nice value, priority and policy.", hint: "ps -eo pid,ni,pri,cls,comm", done: (sh) => ran(sh, /^ps\b.*\b(ni|cls)\b/) },
      { text: "backup.sh (PID 1044) is hogging the CPU. Make it nicer (nice 10).", hint: "renice -n 10 -p 1044", done: (sh) => (sh.sys.findProc(1044)?.nice ?? 0) >= 5 },
      { text: "Check the policy of the button's IRQ thread (PID 152), then make motor_ctrl (PID 1059) SCHED_FIFO priority 60.", hint: "chrt -p 152   then   sudo chrt -f -p 60 1059", done: (sh) => sh.sys.findProc(1059)?.policy === "FF" },
    ],
    quickRef: [
      ["Command", "Does"],
      ["ps -eo pid,ni,pri,cls,comm", "show nice, priority and policy"],
      ["nice -n 10 CMD", "start CMD with lower priority"],
      ["renice -n 10 -p PID", "change a running process's nice value"],
      ["chrt -p PID", "show its policy"],
      ["sudo chrt -f -p 60 PID", "SCHED_FIFO priority 60"],
      ["sudo chrt -r -p 60 PID", "SCHED_RR priority 60"],
    ],
    troubleshoot: [
      {"error": "renice: failed to set priority for 882 (process ID): Permission denied", "why": "Only root may lower nice below 0 (make a process greedier).", "fix": "sudo renice, or raise nice on the other processes instead."},
      {"error": "chrt: failed to set pid 1059's policy: Operation not permitted", "why": "Real-time policies need root (or CAP_SYS_NICE).", "fix": "sudo chrt -f -p 60 1059"},
      {"error": "The whole board froze after making a task real-time", "why": "A SCHED_FIFO task in an endless loop never gives the CPU up.", "fix": "Make real-time tasks sleep or wait in their loop, and keep their work short."},
    ],
    mistakes: [
      "Saying a higher nice value means higher priority: it is the opposite. nice 19 is the most polite (least CPU).",
      "Making everything real-time to \"make it fast\": real-time doesn't make code faster, it only makes it go first. Too many RT tasks starve the system.",
      "Thinking Linux uses fixed time slices for normal tasks: the fair scheduler shares the CPU by weight instead.",
    ],
    interview: [
      { q: "How does the Linux scheduler work?", a: "Linux has scheduling classes checked in order: stop, deadline (SCHED_DEADLINE), real-time (SCHED_FIFO/RR, priorities 1-99), fair (SCHED_OTHER/BATCH/IDLE) and idle. Normal tasks use the fair class: CFS until 6.6, EEVDF since. It tracks each task's virtual runtime weighted by its nice value and runs the task that is most behind, with EEVDF adding virtual deadlines so latency-sensitive tasks get served earlier. Real-time tasks always preempt normal ones." },
      { q: "What is the difference between SCHED_FIFO and SCHED_RR?", a: "Both are real-time with static priorities 1-99 and preempt all normal tasks. SCHED_FIFO runs a task until it blocks, yields or is preempted by a higher priority, with no time slice. SCHED_RR is the same except tasks of equal priority share the CPU in round-robin time slices." },
      { q: "What is preemption? What is a preemptive kernel?", a: "Preemption is taking the CPU away from a running task without it giving it up. User-space code is always preemptible. A preemptive kernel (CONFIG_PREEMPT) can also preempt a task while it is running kernel code, except in critical sections, which lowers latency. PREEMPT_RT goes further, making most spinlocks sleepable and interrupt handlers threaded, for hard real-time behaviour." },
      { q: "What do nice values do?", a: "nice ranges from -20 to 19 for normal tasks (default 0). It sets the task's weight in the fair scheduler; each step changes CPU share by roughly 10%. Higher nice = less CPU. Users can only raise their own tasks' nice; lowering it needs root (CAP_SYS_NICE). nice has no effect on real-time tasks." },
      { q: "Compare FCFS, round robin and priority scheduling.", a: "FCFS is simple with no context-switch overhead, but short tasks wait behind long ones (convoy effect) and response time is poor. Round robin gives each task a quantum in turn: fair and responsive, but a small quantum adds switching overhead and a big one degrades to FCFS. Priority scheduling serves important tasks first but can starve low-priority tasks, which is fixed with aging (raising priority over time)." },
      { q: "When does the kernel reschedule?", a: "When the running task blocks or sleeps, when its time share is used up (checked on the timer tick), when a higher-priority or more deserving task wakes up, on explicit sched_yield, or after a priority change. The kernel sets TIF_NEED_RESCHED and calls schedule() on return from the interrupt or system call, or at a preemption point." },
    ],
  },
  {
    slug: "memory",
    track: "How Linux works",
    title: "13. Memory: virtual memory, paging and segfaults",
    goal: "Understand virtual addresses, pages and the MMU, how a process's memory is laid out, and what really happens in a segmentation fault.",
    why: "On a microcontroller an address is a real place in RAM. On Linux it isn't, and that difference explains crashes, memory leaks, why a device driver needs ioremap, and most memory questions in interviews.",
    terms: [
      { term: "Virtual address", meaning: "The address a program uses. Every process has its own, so two programs can both use address 0x400000 for different data." },
      { term: "Physical address", meaning: "The real location in RAM chips." },
      { term: "MMU", meaning: "Memory Management Unit: hardware that translates virtual to physical addresses on every access, using page tables the kernel sets up." },
      { term: "Page", meaning: "The unit of memory the MMU maps, usually 4 KB." },
      { term: "Page table / TLB", meaning: "The page table maps each virtual page to a physical page. The TLB is a small cache of recent translations, inside the CPU." },
      { term: "Page fault", meaning: "The MMU finds no valid mapping. The kernel either fixes it (loads the page) or, for a bad address, kills the program." },
      { term: "Segmentation fault", meaning: "The kernel's answer to an access to an address the process doesn't own: it sends SIGSEGV and the process dies." },
      { term: "Heap / stack", meaning: "The heap is for malloc() and grows up; each thread's stack holds local variables and return addresses and grows down." },
    ],
    concepts: [
      {
        title: "From the STM32 to virtual memory",
        examples: [
          {"title": "How much memory is there?", "cmd": "free -h", "out": "               total        used        free      shared  buff/cache   available\nMem:           925Mi       142Mi       596Mi       2.1Mi       185Mi       763Mi\nSwap:          100Mi          0B       100Mi", "note": "available is what new programs can still get without anything being thrown out."},
          {"title": "The kernel's detailed view", "cmd": "head -n 3 /proc/meminfo", "out": "MemTotal:         948056 kB\nMemFree:          611204 kB\nMemAvailable:     782340 kB", "note": "free reads its numbers from this file."},
        ],
        body: [
          "On the STM32, 0x20000000 is always the same SRAM cell, and any code can write anywhere, including over other code. On Linux every process sees its own private address space, from 0 up to a very large number, and the MMU translates every single access into a physical address.",
          "That gives three big wins: isolation (a process can't even name another process's memory), flexibility (memory doesn't need to be contiguous in RAM), and efficiency (pages are only loaded when first touched, and identical pages such as library code are shared).",
        ],
        table: [
          ["", "STM32 (no MMU)", "Linux (MMU)"],
          ["Address 0x20000000 means", "The same SRAM cell for all code", "Something different in each process"],
          ["Bad pointer write", "Silently corrupts memory, or a HardFault", "Segmentation fault: only that process dies"],
          ["Memory protection", "Optional MPU regions", "Every page has read/write/execute bits"],
          ["Running out", "malloc returns NULL", "Swap, or the OOM killer stops a process"],
        ],
      },
      {
        title: "The layout of a process",
        examples: [
          {"title": "Code, data, heap, stack", "cmd": "cat /proc/1031/maps", "out": "00400000-00452000 r-xp 00000000 b3:02 4012  /usr/bin/camera_app      <- code (text): read + execute\n00462000-00464000 rw-p 00052000 b3:02 4012  /usr/bin/camera_app      <- global variables (data, bss)\n01a3c000-01e5d000 rw-p 00000000 00:00 0     [heap]                   <- malloc() memory, grows up\n7f8a100000-7f8a2a0000 r-xp 00000000 b3:02 811  /usr/lib/libc.so.6     <- shared library code\n7f8a400000-7f8a800000 rw-p 00000000 00:00 0     [stack:capture]          <- a thread's own stack\n7ffd5e000000-7ffd5e021000 rw-p 00000000 00:00 0 [stack]               <- main thread stack, grows down", "note": "Each line is one region of camera_app's virtual memory, with its permissions (r w x p)."},
          {"title": "Just the stack and heap", "cmd": "grep -E 'heap|stack' /proc/1031/maps", "out": "01a3c000-01e5d000 rw-p 00000000 00:00 0     [heap]                   <- malloc() memory, grows up\n7f8a400000-7f8a800000 rw-p 00000000 00:00 0     [stack:capture]          <- a thread's own stack\n7ffd5e000000-7ffd5e021000 rw-p 00000000 00:00 0 [stack]               <- main thread stack, grows down", "note": "The heap grows up from below, the stack grows down from the top."},
        ],
        body: [
          "From low to high addresses: the program's code (text, read-only and executable), its global variables (data and bss), the heap that grows upward when you malloc, shared libraries like libc, and at the top the stack that grows downward. Each thread gets its own stack.",
        ],
        example: { cmd: "cat /proc/1031/maps", out: "00400000-00452000 r-xp ... /usr/bin/camera_app   <- code\n00462000-00464000 rw-p ... /usr/bin/camera_app   <- globals\n01a3c000-01e5d000 rw-p ... [heap]\n7f8a100000-...    r-xp ... libc.so.6\n7f8a400000-...    rw-p ... [stack:capture]\n7ffd5e000000-...  rw-p ... [stack]", note: "r-x-p: readable, not writable, executable, private. Writing to the code would be a segfault." },
      },
      {
        title: "What happens on a segmentation fault",
        examples: [
          {"title": "A program that crashes", "cmd": "/opt/demos/bad_pointer\necho \"exit code: $?\"", "out": "writing through p...\nSegmentation fault (core dumped)\nexit code: 139", "note": "139 = 128 + 11, and signal 11 is SIGSEGV."},
          {"title": "The kernel writes it down", "cmd": "/opt/demos/bad_pointer\ndmesg | tail -n 1", "out": "writing through p...\nSegmentation fault (core dumped)\n[  754.200000] bad_pointer[1200]: segfault at 0 ip 0000aaaab2c10754 sp 0000ffffe3a1c9e0 error 6 in bad_pointer[aaaab2c10000+1000]", "note": "The address it tried (0) and where in the program it happened. The numbers depend on how long the board has been up.", "check": false},
        ],
        body: [
          "1) The program writes through a pointer to address 0.  2) The MMU looks it up: no page is mapped there, so it raises a page-fault exception.  3) The kernel's page-fault handler checks: is this address in one of the process's valid areas? No.  4) The kernel sends signal SIGSEGV to the process. Its default action is to terminate (and dump core).  5) The shell sees the process died from signal 11 and prints \"Segmentation fault\"; the exit status is 128 + 11 = 139.",
          "Valid page faults happen constantly and are normal: the first touch of new heap memory, a page of a program not yet loaded from disk (major fault), or a copy-on-write page after fork().",
        ],
        example: { cmd: "cat /opt/demos/bad_pointer.c\n/opt/demos/bad_pointer\necho $?", out: "...\n    int *p = NULL;\n    *p = 5;\n...\nwriting through p...\nSegmentation fault (core dumped)\n139", note: "dmesg also records the fault, with the address (0) and the instruction pointer." },
      },
      {
        title: "Kernel memory and drivers",
        body: [
          "The kernel has its own part of the address space that user programs can't touch. A driver can't simply use the physical address of a peripheral register (like GPIO at 0xFE200000): it must ask for a virtual mapping with ioremap(), then use readl() and writel(). From user space, mmap() on /dev/mem or a UIO device can map registers too, but only with root rights.",
          "When memory runs out, Linux first reclaims caches, then swaps if there is a swap area (usually not on embedded boards), and finally the OOM killer picks a process to kill.",
        ],
      },
    ],
    tasks: [
      { text: "Check how much memory the board has and how much is free.", hint: "free -h", done: (sh) => ran(sh, /^(free|cat\s+\/proc\/meminfo)/) },
      { text: "Look at camera_app's memory layout.", hint: "cat /proc/1031/maps", done: (sh) => ran(sh, /\/proc\/\d+\/maps/) },
      { text: "Read the crashing program's source, then run it.", hint: "cat /opt/demos/bad_pointer.c   then   /opt/demos/bad_pointer", done: (sh) => runs(sh, /bad_pointer$/).some((e) => e.status === 139) },
      { text: "Find the kernel's record of the segfault.", hint: "dmesg | tail -n 3", done: (sh) => runs(sh, /^dmesg/).some((e) => /segfault/.test(e.out)) },
    ],
    quickRef: [
      ["Command", "Shows you"],
      ["free -h", "total, used and available memory"],
      ["cat /proc/meminfo", "the detailed numbers"],
      ["cat /proc/PID/maps", "a process's memory regions"],
      ["cat /proc/PID/status | grep Vm", "its memory use (VmRSS is what's really in RAM)"],
      ["dmesg | tail", "segfault and out-of-memory messages"],
    ],
    troubleshoot: [
      {"error": "Segmentation fault (core dumped)", "why": "The program used an address it isn't allowed to (NULL, freed or out of range memory).", "fix": "Build with -g and run it in gdb, or check pointers before using them."},
      {"error": "Out of memory: Killed process 1031 (camera_app)", "why": "RAM ran out and the kernel's OOM killer stopped the biggest process.", "fix": "Find the leak (memory growing over time in VmRSS), or reduce buffers."},
      {"error": "Exit code 139", "why": "128 + 11: the program was killed by signal 11, SIGSEGV.", "fix": "Same as a segmentation fault."},
    ],
    mistakes: [
      "Thinking a pointer value is a RAM address on Linux: it is a virtual address, only meaningful inside that process.",
      "Assuming free memory should be high: Linux uses spare RAM as cache. Look at \"available\", not \"free\".",
      "Returning a pointer to a local variable: the stack frame is gone after return, so the data is garbage even if it doesn't crash.",
    ],
    interview: [
      { q: "What is virtual memory and why do we need it?", a: "Each process gets its own virtual address space; the MMU translates virtual addresses to physical ones using page tables maintained by the kernel. This gives isolation and protection between processes, lets non-contiguous physical memory look contiguous, enables demand paging, shared libraries, copy-on-write and swapping, and lets the kernel overcommit memory." },
      { q: "What happens on a page fault?", a: "The MMU can't translate the address (not present, or a permission violation) and traps into the kernel. The handler checks the process's memory areas: if the access is valid, it allocates or loads the page (minor fault if it's already in RAM, major if it must be read from disk), updates the page table and retries the instruction. If the access is invalid, it sends SIGSEGV." },
      { q: "What is the difference between stack and heap?", a: "The stack holds function frames: local variables, arguments and return addresses. Allocation is automatic and very fast, the size is limited (often 8 MB for the main thread, less for others), each thread has its own, and it grows down. The heap is for dynamic memory from malloc/new, lives until freed, is shared by all threads (so it needs locking inside malloc), and is slower; it grows up via brk or mmap." },
      { q: "What is the TLB?", a: "The Translation Lookaside Buffer is a small cache in the MMU of recent virtual-to-physical translations. A TLB hit avoids walking the page tables. Context switches between processes may flush it (ASIDs reduce this), which is part of why process switches cost more than thread switches." },
      { q: "How does a Linux driver access a peripheral register?", a: "It gets the physical address from the device tree resource and maps it with ioremap() (or devm_ioremap_resource), then uses readl()/writel() on the returned virtual address. These accessors handle the memory ordering and barriers that I/O needs. User space can't do this directly without /dev/mem or a UIO/VFIO driver." },
    ],
  },
  {
    slug: "synchronization",
    track: "How Linux works",
    title: "14. Synchronization: races, mutexes and deadlocks",
    goal: "See a race condition happen, fix it with a mutex, and know when to use a mutex, a semaphore or a spinlock, and how deadlock and priority inversion arise.",
    why: "Concurrency bugs are the hardest bugs in embedded software: they appear once a week in the field and never on your desk. Interviewers always ask about them because they show real understanding.",
    terms: [
      { term: "Race condition", meaning: "The result depends on the exact timing of two threads touching the same data. Sometimes it is right, sometimes wrong." },
      { term: "Critical section", meaning: "The code that touches shared data and must be run by one thread at a time." },
      { term: "Atomic", meaning: "Happens as one step that can't be interrupted halfway. counter++ is not atomic: it is load, add, store." },
      { term: "Mutex", meaning: "A lock with an owner. One thread takes it; others that try go to sleep until it's released. Only the owner may unlock it." },
      { term: "Semaphore", meaning: "A counter: up to N threads may pass. With N = 1 it acts like a lock but has no owner; often used for signalling (\"data is ready\")." },
      { term: "Spinlock", meaning: "A lock that waits by spinning in a loop instead of sleeping. For very short sections, and in interrupt handlers, where sleeping isn't allowed." },
      { term: "Deadlock", meaning: "Two or more threads each wait for a lock the other holds, so none can ever continue." },
      { term: "Priority inversion", meaning: "A high-priority task waits for a lock held by a low-priority task, which is itself kept off the CPU by a medium-priority task." },
    ],
    concepts: [
      {
        title: "See a race condition",
        body: [
          "Two threads each add 1 to a shared counter that starts at 0. You'd expect 2. counter++ is really three machine steps: load into a register, add, store back. If the scheduler switches threads between them, one update is lost.",
          "Step the threads yourself in the order given under the simulator and watch the counter end at 1. Then press \"Run 1000 times at random\" to see how often it goes wrong by chance. Then tick \"Protect it with a mutex\" and try to break it again.",
        ],
        sim: "race",
      },
      {
        title: "Mutex, semaphore or spinlock?",
        body: ["All three protect critical sections, but they wait differently, and that decides where you may use them."],
        table: [
          ["", "Mutex", "Semaphore", "Spinlock"],
          ["While waiting", "Sleeps", "Sleeps", "Spins (busy loop)"],
          ["Owner", "Yes: only the locker unlocks", "No: anyone can signal", "Yes"],
          ["How many inside", "1", "Up to N", "1"],
          ["In an interrupt handler", "No (can't sleep)", "No (except up/give)", "Yes"],
          ["Best for", "Normal shared data in threads", "Counting resources, signalling events", "Very short sections, multi-core kernel code"],
          ["User space API", "pthread_mutex_lock", "sem_wait / sem_post", "pthread_spin_lock (rarely right)"],
        ],
      },
      {
        title: "Deadlock",
        body: [
          "Thread 1 takes lock A, then waits for lock B. Thread 2 took lock B and waits for lock A. Both wait forever.",
          "A deadlock needs four things at once (the Coffman conditions): mutual exclusion, hold and wait, no preemption of locks, and a circular wait. Break any one and it can't happen. The practical rule is to always take locks in the same global order (A before B, everywhere). Others: lock with a timeout (pthread_mutex_timedlock), or take everything you need at once.",
        ],
      },
      {
        title: "Priority inversion, and how Linux fixes it",
        body: [
          "A low-priority logger holds a mutex. The high-priority motor task needs the same mutex, so it waits: fine, the logger will be quick. But then a medium-priority task becomes ready and preempts the logger, so the logger can't finish, and the motor task waits behind a task less important than itself. This famously reset the Mars Pathfinder lander in 1997.",
          "The fix is priority inheritance: while the logger holds a lock that the motor task wants, it temporarily runs at the motor task's priority, finishes quickly and releases the lock. In Linux user space you enable it with pthread_mutexattr_setprotocol(&attr, PTHREAD_PRIO_INHERIT); the kernel's rt_mutex does it internally, and PREEMPT_RT uses it for most kernel locks.",
        ],
      },
    ],
    tasks: [
      { text: "Make the race happen: step the threads so the counter ends at 1.", hint: "T1 load, T2 load, T1 add, T1 store, T2 add, T2 store", done: (sh) => did(sh, "race-lost") },
      { text: "Run it 1000 times at random without the mutex.", hint: "press Run 1000 times at random", done: (sh) => did(sh, "race-stress") },
      { text: "Turn on the mutex and step the threads again. Try to make thread 2 lock while thread 1 holds it.", hint: "tick Protect it with a mutex, then step T1 once and T2 once", done: (sh) => did(sh, "race-mutex-wait") || did(sh, "race-mutex-ok") },
      { text: "Run it 1000 times with the mutex: no lost updates.", hint: "press Run 1000 times at random with the mutex on", done: (sh) => did(sh, "race-stress-mutex") },
    ],
    quickRef: [
      ["Tool", "Use it when"],
      ["mutex", "one thread at a time in a block of code; it may sleep while waiting"],
      ["semaphore", "counting free slots (for example 4 buffers)"],
      ["spinlock", "very short sections in the kernel or interrupt code; it never sleeps"],
      ["atomic variable", "a single counter or flag"],
      ["lock order", "always take several locks in the same order to avoid deadlock"],
      ["PTHREAD_PRIO_INHERIT", "stop priority inversion on a mutex"],
    ],
    troubleshoot: [
      {"error": "The counter is sometimes lower than expected", "why": "A race: two threads read, add and write back at the same time.", "fix": "Protect the read-add-write with a mutex, or use an atomic increment."},
      {"error": "The program hangs and uses no CPU", "why": "Deadlock: each thread holds one lock and waits for the other.", "fix": "Take locks in one fixed order everywhere, or use pthread_mutex_trylock."},
      {"error": "A high-priority task misses its deadline now and then", "why": "Priority inversion: it waits for a lock held by a low-priority task that keeps getting preempted.", "fix": "Use priority-inheritance mutexes (PTHREAD_PRIO_INHERIT)."},
    ],
    mistakes: [
      "Thinking volatile makes code thread-safe: it stops the compiler caching a value, but doesn't make counter++ atomic or order memory between cores.",
      "Holding a lock while doing slow work (printing, file I/O): every other thread waits. Keep critical sections short.",
      "Sleeping (or calling something that may sleep, like kmalloc with GFP_KERNEL or mutex_lock) while holding a spinlock or inside an interrupt handler.",
    ],
    interview: [
      { q: "What is the difference between a mutex and a semaphore?", a: "A mutex is a lock with ownership: only the thread that locked it can unlock it, it allows one holder, and it can support priority inheritance. A semaphore is a counter with no owner: wait (P) decrements and blocks at 0, post (V) increments and can be called by any thread or even from an ISR (give). Use a mutex for mutual exclusion, a semaphore for counting resources or signalling between tasks." },
      { q: "When would you use a spinlock instead of a mutex?", a: "When the critical section is very short and/or you can't sleep, typically in kernel code running in interrupt context or with preemption disabled, on multi-core systems. A spinlock busy-waits, so it wastes CPU if held long, and on a single core it only makes sense with interrupts or preemption disabled (spin_lock_irqsave). In user space, a mutex is almost always the right choice." },
      { q: "What is a deadlock and how do you prevent it?", a: "Two or more threads wait forever for resources held by each other. It needs mutual exclusion, hold-and-wait, no preemption and circular wait. Prevent it by imposing a global lock order, acquiring all locks at once, using trylock/timeouts and backing off, keeping lock scope small, and using tools such as lockdep in the kernel to detect ordering violations." },
      { q: "Explain priority inversion and its solutions.", a: "A high-priority task blocks on a resource held by a low-priority task, and a medium-priority task preempts the low one, indefinitely delaying the high one. Solutions are priority inheritance (the holder temporarily inherits the waiter's priority, as with PTHREAD_PRIO_INHERIT and the kernel's rt_mutex) and the priority ceiling protocol (the holder runs at the highest priority of any possible user of that lock)." },
      { q: "Is i++ atomic? How do you make it atomic?", a: "No: it compiles to load, add and store, and another thread or core can interleave between them. Use a lock, or an atomic operation: C11 atomic_fetch_add, GCC __atomic builtins, or atomic_t / atomic_inc in the kernel. These use special CPU instructions (LDREX/STREX or LDADD on ARM) to make the read-modify-write indivisible." },
    ],
  },
  {
    slug: "interrupts",
    track: "How Linux works",
    title: "15. Interrupts in Linux: top and bottom halves",
    goal: "Follow an interrupt from the pin to your program on Linux, and understand why Linux splits handling into a fast top half and a deferred bottom half.",
    why: "You wrote EXTI interrupts on the STM32. On Linux the idea is the same but the rules are stricter, and \"what is a bottom half / tasklet / workqueue\" is a standard driver interview question.",
    terms: [
      { term: "IRQ", meaning: "Interrupt request: a numbered signal from hardware asking the CPU for attention." },
      { term: "Top half (hard IRQ)", meaning: "The handler that runs immediately, with that interrupt line blocked. It must be very short and can't sleep." },
      { term: "Bottom half", meaning: "The slower part of the work, deferred to run a little later with interrupts enabled." },
      { term: "softirq / tasklet", meaning: "Bottom halves that run in interrupt context soon after the top half. They still can't sleep. Tasklets are being phased out." },
      { term: "Workqueue", meaning: "A bottom half that runs in a kernel thread, so it may sleep (allocate memory, take mutexes, talk over I2C)." },
      { term: "Threaded IRQ", meaning: "request_threaded_irq(): the kernel runs your handler's main part in its own real-time kernel thread, like irq/45-gpio-button here." },
      { term: "Interrupt context", meaning: "Code running because of an interrupt, not on behalf of any process. It must never sleep." },
    ],
    concepts: [
      {
        title: "The same idea as the STM32, with more layers",
        body: [
          "On the STM32: the pin changes, EXTI raises the interrupt, the NVIC jumps to EXTI15_10_IRQHandler, you clear the pending bit and toggle the LED. On Linux: the pin changes, the interrupt controller (GIC) signals the CPU, the kernel's generic IRQ code finds the handler registered for that IRQ, the driver's handler runs, and later your program is woken up.",
        ],
        table: [
          ["Step", "STM32", "Linux"],
          ["Interrupt controller", "NVIC + EXTI", "GIC + GPIO controller (pinctrl)"],
          ["Who registers the handler", "You name the function in the vector table", "The driver calls request_irq() / request_threaded_irq()"],
          ["Handler runs", "Directly", "In the kernel, in interrupt context"],
          ["How your program learns about it", "It's your program", "A read() or poll() on a device file returns"],
        ],
      },
      {
        title: "Why split into top and bottom halves",
        body: [
          "While a top half runs, its interrupt line is blocked and the current task has been interrupted. If it takes long, other interrupts are delayed, data can be lost and latency suffers. So the top half does only the urgent minimum: acknowledge the hardware, grab the data (or a timestamp), and schedule the rest.",
          "The bottom half then does the heavy work with interrupts enabled. If that work needs to sleep (for example reading a sensor over I2C), it must go in a workqueue or a threaded IRQ, never in a softirq or tasklet.",
        ],
        table: [
          ["Mechanism", "Runs in", "May sleep?", "Typical use"],
          ["Top half (hard IRQ)", "Interrupt context", "No", "Acknowledge, read a register, timestamp"],
          ["softirq", "Interrupt context", "No", "Networking, block I/O, timers (kernel core only)"],
          ["tasklet", "Interrupt context", "No", "Older drivers (being replaced)"],
          ["workqueue", "Kernel thread", "Yes", "Anything slow: I2C/SPI transfers, memory allocation"],
          ["Threaded IRQ", "Dedicated RT kernel thread", "Yes", "Most new drivers, especially I2C/SPI devices"],
        ],
      },
      {
        title: "Watch the interrupt count",
        examples: [
          {"title": "All the interrupt counters", "cmd": "cat /proc/interrupts", "out": "           CPU0       CPU1\n 11:     754200     739116     GICv2  30 Level     arch_timer\n 23:      48211          0     GICv2  66 Level     mmc0\n 31:       2290          0     GICv2 153 Level     dwc2_usb\n 45:          3          0  pinctrl  27 Edge      gpio-button\n 52:        611          0     GICv2 121 Level     ttyS0 (uart)\nIPI0:      9112       8807       Rescheduling interrupts", "note": "One row per interrupt line, one column per CPU core. The timer counts keep growing, so yours will differ.", "check": false},
          {"title": "Just the button", "cmd": "grep gpio-button /proc/interrupts", "out": " 45:          3          0  pinctrl  27 Edge      gpio-button", "note": "Press the button in the panel and run this again: the number goes up."},
          {"title": "Find the interrupt threads", "cmd": "ps -eo pid,cls,rtprio,comm | grep -E 'irq|softirq'", "out": "  14  TS      - [ksoftirqd/0]\n 152  FF     50 [irq/45-gpio-button]", "note": "Threaded handlers run as FF (SCHED_FIFO) with priority 50, above all normal programs."},
        ],
        body: ["/proc/interrupts shows every IRQ and how many times it fired on each CPU. Read it, press the button in the Board panel a few times, and read it again: line 45 (gpio-button) goes up."],
        example: { cmd: "cat /proc/interrupts", out: "           CPU0       CPU1\n 11:     754210     739125  GICv2  30 Level  arch_timer\n...\n 45:          3          0  pinctrl 27 Edge  gpio-button", note: "Edge = triggered on a change, like EXTI rising/falling. arch_timer is the scheduler tick, firing all the time." },
      },
    ],
    tasks: [
      { text: "Read the interrupt counters.", hint: "cat /proc/interrupts", done: (sh) => sh.sys.irqReads.length > 0 },
      { text: "Press the button in the Board panel a few times, then read them again: IRQ 45 should have grown.", hint: "press the button, then   cat /proc/interrupts", done: (sh) => { const r = sh.sys.irqReads; return r.length > 1 && r[r.length - 1] > r[0]; } },
      { text: "Find the threaded IRQ handler and the softirq thread among the processes, with their policy.", hint: "ps -eo pid,cls,rtprio,comm", done: (sh) => runs(sh, /^ps\b.*\bcls\b/).some((e) => /irq\//.test(e.out)) },
    ],
    quickRef: [
      ["Command", "Shows you"],
      ["cat /proc/interrupts", "how many times each IRQ fired, per CPU"],
      ["grep NAME /proc/interrupts", "one device's count"],
      ["ps -eo pid,cls,rtprio,comm", "threaded IRQ handlers (irq/N-name) and softirq threads"],
      ["dmesg | grep -i irq", "IRQ setup messages and errors"],
    ],
    troubleshoot: [
      {"error": "The IRQ count doesn't change when you press the button", "why": "The interrupt isn't set up: wrong pin in the device tree, or the driver didn't load.", "fix": "Check dmesg for the driver, and the pin in the device tree."},
      {"error": "irq 45: nobody cared (try booting with the \"irqpoll\" option)", "why": "The interrupt keeps firing and no handler says it was theirs, so the kernel turns it off.", "fix": "The handler must clear the interrupt in the hardware and return IRQ_HANDLED."},
      {"error": "BUG: scheduling while atomic", "why": "Something that may sleep (a mutex, msleep, a big kmalloc) was used in an interrupt handler.", "fix": "Move that work to the threaded handler or a workqueue."},
    ],
    mistakes: [
      "Calling something that may sleep in a top half (mutex_lock, msleep, I2C transfers): the kernel warns \"scheduling while atomic\" or locks up.",
      "Doing all the work in the top half: it raises latency for every other interrupt in the system.",
      "Forgetting to tell the hardware the interrupt was handled (clearing the pending flag, as on the STM32): it fires again forever (an interrupt storm).",
    ],
    interview: [
      { q: "What are top half and bottom half in Linux interrupt handling?", a: "The top half is the hard IRQ handler registered with request_irq: it runs immediately in interrupt context, must be fast and can't sleep; it acknowledges the device, grabs urgent data and schedules deferred work. The bottom half does the rest later with interrupts enabled, using softirqs, tasklets, workqueues or a threaded IRQ handler." },
      { q: "Tasklet vs workqueue vs threaded IRQ?", a: "Tasklets (built on softirqs) run in interrupt context soon after the IRQ, can't sleep, and the same tasklet never runs on two CPUs at once; they're deprecated for new code. Workqueues run in kernel worker threads (process context) and can sleep, so they suit I2C/SPI access or allocation. Threaded IRQs (request_threaded_irq) give the handler its own SCHED_FIFO kernel thread, which can sleep and has a controllable priority; this is the preferred modern approach." },
      { q: "Why can't you sleep in interrupt context?", a: "Interrupt context isn't tied to a schedulable task, so there's nothing for the scheduler to put to sleep and wake up later; calling schedule() there would corrupt state or deadlock (the code might hold a spinlock the next task needs). The kernel detects it and reports a BUG: scheduling while atomic." },
      { q: "How does a user-space program wait for a hardware interrupt on Linux?", a: "Through a driver that exposes it as a file: a read() or poll()/select()/epoll() blocks until the driver's handler wakes the wait queue. For GPIOs the modern way is the character device /dev/gpiochipN through libgpiod, requesting edge events and reading them; the older way was poll() on /sys/class/gpio/gpioN/value with edge set." },
      { q: "Compare interrupt handling on a bare-metal MCU and Linux.", a: "On an MCU the vector table points straight to your ISR, which runs at a hardware priority (NVIC) with almost no overhead, and you may do whatever is safe. On Linux the kernel owns the vectors; drivers register handlers, handling is split into top and bottom halves, user space can never run an ISR directly, and latency is higher and less deterministic unless you use PREEMPT_RT and real-time priorities." },
    ],
    hardware: true,
  },
  {
    slug: "ipc",
    track: "How Linux works",
    title: "16. Files, signals and talking between programs",
    goal: "Understand file descriptors, how pipes and redirection really work, what signals are, and the ways processes exchange data (IPC).",
    why: "Real embedded products are several programs working together: a sensor reader, a controller, a web UI. How they talk, and how they shut down cleanly when told to, is everyday design work and a favourite interview topic.",
    terms: [
      { term: "File descriptor (fd)", meaning: "A small number a process uses for an open file, pipe, device or socket. 0 = standard input, 1 = standard output, 2 = standard error." },
      { term: "Redirection", meaning: "Pointing an fd somewhere else: > file for fd 1, 2> file for fd 2, 2>&1 sends errors where output goes." },
      { term: "Pipe", meaning: "A one-way channel in the kernel: what one process writes into one end, the other reads from the other. cmd1 | cmd2 connects cmd1's fd 1 to cmd2's fd 0." },
      { term: "Signal", meaning: "A tiny notification the kernel delivers to a process: SIGINT (Ctrl+C), SIGTERM (please stop), SIGKILL (stop now), SIGSEGV (bad memory access)…" },
      { term: "Signal handler", meaning: "A function the program registers to run when a signal arrives, for example to save data before exiting. In a script: trap." },
      { term: "IPC", meaning: "Inter-process communication: pipes, FIFOs, message queues, shared memory, sockets, signals, D-Bus." },
    ],
    concepts: [
      {
        title: "Everything open is a numbered file descriptor",
        examples: [
          {"title": "What a process has open", "cmd": "ls -l /proc/1031/fd", "out": "total 28\nlrwx------ 1 learner learner  4096 19 Dec 18:12 0 -> /dev/null\nlrwx------ 1 learner learner  4096 19 Dec 18:12 1 -> /var/log/camera.log\nlrwx------ 1 learner learner  4096 19 Dec 18:12 2 -> /var/log/camera.log\nlrwx------ 1 learner learner  4096 19 Dec 18:12 3 -> /dev/video0\nlrwx------ 1 learner learner  4096 19 Dec 18:12 4 -> socket:[20481]\nlrwx------ 1 learner learner  4096 19 Dec 18:12 5 -> pipe:[19876]\nlrwx------ 1 learner learner  4096 19 Dec 18:12 6 -> anon_inode:[eventfd]", "note": "0 stdin, 1 stdout, 2 stderr, then whatever it opened: here the camera and a network socket.", "check": false},
        ],
        body: [
          "When a program calls open(\"/dev/ttyS0\", O_RDWR), the kernel returns the lowest free number, say 3. From then on the program just says read(3, …) and write(3, …). The same calls work for files, serial ports, pipes and network sockets, which is the \"everything is a file\" idea from lesson 0, seen from C.",
          "Every process starts with three already open: 0 (stdin, the keyboard), 1 (stdout, the screen) and 2 (stderr, also the screen, kept separate so errors don't get mixed into data).",
        ],
        example: { cmd: "ls -l /proc/1031/fd", out: "lrwx------ 1 learner ... 0 -> /dev/null\nlrwx------ 1 learner ... 1 -> /var/log/camera.log\nlrwx------ 1 learner ... 2 -> /var/log/camera.log\nlrwx------ 1 learner ... 3 -> /dev/video0\nlrwx------ 1 learner ... 4 -> socket:[20481]\nlrwx------ 1 learner ... 5 -> pipe:[19876]\n...", note: "camera_app's fd 3 is the camera, fd 4 a network socket, fd 5 a pipe. motor_ctrl's fd 1 is the other end of the same pipe [19876]: that is how the two talk." },
      },
      {
        title: "Redirection and pipes, from the inside",
        examples: [
          {"title": "Output and errors to separate files", "cmd": "ls notes.txt nothing.txt > out.txt 2> err.txt\ncat out.txt\ncat err.txt", "out": "notes.txt\nls: cannot access 'nothing.txt': No such file or directory", "note": "> is short for 1>, and 2> sends descriptor 2 (errors) somewhere else."},
          {"title": "Both to the same file", "cmd": "ls notes.txt nothing.txt > all.txt 2>&1\ncat all.txt", "out": "notes.txt\nls: cannot access 'nothing.txt': No such file or directory", "note": "2>&1 means \"send errors wherever 1 is going now\". The order matters: it must come after > all.txt."},
          {"title": "Throw errors away", "cmd": "ls notes.txt nothing.txt 2> /dev/null", "out": "notes.txt", "note": "/dev/null swallows anything written to it."},
          {"title": "A pipe connects stdout to stdin", "cmd": "ps aux | grep -c python", "out": "1", "note": "The | gives grep's descriptor 0 the other end of ps's descriptor 1."},
        ],
        body: [
          "Before starting a command, the shell rearranges its file descriptors. For ls > out.txt, it opens out.txt and puts it at fd 1 (the dup2() call), then runs ls. ls has no idea: it just writes to fd 1 as always.",
          "For a | b, the shell asks the kernel for a pipe (the pipe() call gives two fds, a read end and a write end), starts both programs, and connects a's fd 1 to the write end and b's fd 0 to the read end. Both run at the same time; if b is slow, a blocks when the pipe's buffer (64 KB) is full.",
        ],
        example: { cmd: "ls notes.txt nothing.txt > out.txt 2> err.txt\ncat out.txt\ncat err.txt", out: "notes.txt\nls: cannot access 'nothing.txt': No such file or directory", note: "Output and errors went to different files because they are different fds." },
      },
      {
        title: "Signals: tapping a process on the shoulder",
        examples: [
          {"title": "The list of signals", "cmd": "kill -l", "out": " 1) SIGHUP\n 2) SIGINT\n 3) SIGQUIT\n 4) SIGILL\n 6) SIGABRT\n 8) SIGFPE\n 9) SIGKILL\n10) SIGUSR1\n11) SIGSEGV\n12) SIGUSR2\n13) SIGPIPE\n14) SIGALRM\n15) SIGTERM\n17) SIGCHLD\n18) SIGCONT\n19) SIGSTOP\n20) SIGTSTP\n28) SIGWINCH", "note": "The ones you'll use: 2 INT (Ctrl+C), 9 KILL, 15 TERM (the default), 10 USR1, 19 STOP, 18 CONT."},
          {"title": "Ask for status, then stop politely", "cmd": "kill -USR1 1059\nkill 1059", "out": "[motor_ctrl caught SIGUSR1: printing its status]\nmotor_ctrl: speed=1200rpm temp=41C errors=0\n[motor_ctrl caught SIGTERM: ramping the motor down safely, closing files, then exiting]", "note": "The program chose what to do with each signal: print status, then stop the motor safely."},
        ],
        body: [
          "A signal interrupts a process wherever it is and runs a handler, or the default action: terminate, dump core, stop or ignore. Ctrl+C sends SIGINT to the foreground program; kill PID sends SIGTERM; a crash sends SIGSEGV; a child ending sends SIGCHLD to its parent.",
          "Two signals can't be caught or ignored: SIGKILL (9) and SIGSTOP. That's why kill -9 always works, and also why it's a last resort: the program gets no chance to save files, release hardware or stop a motor. Always try SIGTERM first.",
        ],
        table: [
          ["Signal", "Number", "Sent by", "Default", "Can catch?"],
          ["SIGINT", "2", "Ctrl+C", "Terminate", "Yes"],
          ["SIGTERM", "15", "kill PID, systemd at shutdown", "Terminate", "Yes: clean up and exit"],
          ["SIGKILL", "9", "kill -9 PID, the OOM killer", "Terminate", "No"],
          ["SIGSEGV", "11", "The kernel, after a bad memory access", "Core dump", "Yes, but rarely useful"],
          ["SIGCHLD", "17", "The kernel, when a child exits", "Ignore", "Yes: call wait() here"],
          ["SIGUSR1/2", "10/12", "Your own programs", "Terminate", "Yes: use them for \"print status\" or \"rotate logs\""],
          ["SIGHUP", "1", "Terminal closed; by convention \"reload config\"", "Terminate", "Yes"],
        ],
        example: { cmd: "kill -USR1 1059\nkill 1059", out: "[motor_ctrl caught SIGUSR1: printing its status]\nmotor_ctrl: speed=1200rpm temp=41C errors=0\n[motor_ctrl caught SIGTERM: ramping the motor down safely, closing files, then exiting]", note: "In C: signal(SIGTERM, on_term) or better sigaction(). In a shell script: trap." },
      },
      {
        title: "Choosing an IPC method",
        body: ["Every method below is a different trade-off between speed, simplicity and whether the programs must be on the same machine."],
        table: [
          ["Method", "How it works", "Good for"],
          ["Pipe", "One-way byte stream between related processes", "Chaining commands, parent to child"],
          ["Named pipe (FIFO)", "A pipe with a name in the file system (mkfifo)", "Unrelated processes, simple streams"],
          ["Message queue", "The kernel keeps separate messages, optionally with priorities (mq_open)", "Commands and events between daemons"],
          ["Shared memory", "The same physical pages mapped into both processes (shm_open + mmap)", "Fastest: camera frames, big buffers. Needs a semaphore or mutex"],
          ["Unix socket", "Like a network socket, but local; two-way", "Client and server on one board (many daemons use these)"],
          ["TCP/UDP socket", "Network communication", "Talking to other machines, web UIs"],
          ["Signal", "A number, no data", "Notifications: stop, reload, print status"],
          ["D-Bus", "A message bus built on Unix sockets", "System services (Bluetooth, NetworkManager)"],
        ],
      },
    ],
    tasks: [
      { text: "List camera_app's open file descriptors.", hint: "ls -l /proc/1031/fd", done: (sh) => ran(sh, /^ls\b.*\/proc\/\d+\/fd/) },
      { text: "Send errors to their own file with 2>, then read it.", hint: "ls notes.txt nothing.txt > out.txt 2> err.txt   then   cat err.txt", done: (sh) => sh.log.some((e) => /\s2>\s*\S/.test(e.line)) && [...(sh.sys.find("/home/learner")?.children.values() ?? [])].some((n) => n.kind === "file" && /No such file/.test(n.content)) },
      { text: "List all the signals.", hint: "kill -l", done: (sh) => ran(sh, /^kill\s+-l/) },
      { text: "Ask motor_ctrl (PID 1059) for its status with SIGUSR1.", hint: "kill -USR1 1059", done: (sh) => sh.sys.signals.some((x) => x.pid === 1059 && x.sig === "USR1") },
      { text: "Stop motor_ctrl politely, with SIGTERM (not -9).", hint: "kill 1059", done: (sh) => sh.sys.signals.some((x) => x.pid === 1059 && x.sig === "TERM") },
      {
        text: "Write cleanup.sh that loops forever but catches Ctrl+C with trap, prints a goodbye and exits. Run it and press Ctrl+C.",
        hint: "nano cleanup.sh   then   chmod +x cleanup.sh   then   ./cleanup.sh   then press Ctrl+C",
        code: "#!/bin/bash\non_stop() {\n  echo \"Caught Ctrl+C: switching the LED off and exiting cleanly\"\n  exit 0\n}\ntrap on_stop INT\necho \"Working... press Ctrl+C\"\nwhile true; do\n  sleep 1\ndone",
        done: (sh) => sh.sys.signals.some((x) => x.sig === "INT-trapped"),
      },
    ],
    quickRef: [
      ["Write", "Meaning"],
      ["> F  /  2> F", "send output / errors to F"],
      ["> F 2>&1", "both to F"],
      ["2> /dev/null", "throw errors away"],
      ["A | B", "A's output becomes B's input"],
      ["kill -l", "list signals"],
      ["kill -USR1 PID", "a custom signal"],
      ["kill PID", "SIGTERM: please stop"],
      ["kill -9 PID", "SIGKILL: stop now, no cleanup"],
      ["trap 'CMD' TERM INT", "run CMD when the signal arrives"],
    ],
    troubleshoot: [
      {"error": "Errors still appear on screen after > out.txt", "why": "> only redirects stdout (1); errors go to stderr (2).", "fix": "Add 2> err.txt, or 2>&1 to send them to the same place."},
      {"error": "2>&1 > all.txt still prints errors", "why": "The order matters: 2>&1 copied where 1 pointed before the > changed it.", "fix": "Write > all.txt 2>&1"},
      {"error": "The program left a half-written file after kill -9", "why": "SIGKILL can't be caught, so it had no chance to clean up.", "fix": "Use kill (SIGTERM) first and handle it in the program."},
    ],
    mistakes: [
      "Reaching for kill -9 first: the program can't clean up. Send SIGTERM, wait a moment, and only then use -9.",
      "Writing 2>&1 > file and expecting both in the file: order matters. > file 2>&1 is the one that works.",
      "Using shared memory without a lock: it is the fastest IPC precisely because the kernel does nothing to keep the two sides apart.",
      "Doing real work inside a C signal handler (printf, malloc): only async-signal-safe functions are allowed there. Set a flag and handle it in the main loop.",
    ],
    interview: [
      { q: "What is a file descriptor?", a: "A small non-negative integer that indexes the process's table of open files. Each entry points to a kernel open-file object (with its offset and flags) for a file, device, pipe or socket. 0, 1 and 2 are stdin, stdout and stderr. fork() copies the table, so parent and child share open files; dup2() duplicates an fd onto a chosen number, which is how redirection works." },
      { q: "How does the shell implement cmd1 | cmd2?", a: "It calls pipe() to get a read fd and a write fd, then forks twice. In the first child it dup2()s the write end onto fd 1 and execs cmd1; in the second it dup2()s the read end onto fd 0 and execs cmd2. All unused ends are closed (otherwise cmd2 never sees end-of-file), and the shell waits for both." },
      { q: "Difference between SIGTERM and SIGKILL?", a: "SIGTERM (15) is a request: the process can catch it, clean up (flush files, release hardware, stop actuators) and exit, or even ignore it. SIGKILL (9) can't be caught, blocked or ignored; the kernel terminates the process immediately. Graceful shutdown should always try SIGTERM first; systemd does exactly that, then sends SIGKILL after a timeout." },
      { q: "Which IPC mechanism would you choose to send video frames between two processes, and why?", a: "Shared memory (shm_open + mmap, or DMA-BUF for hardware buffers), because frames are large and copying them through a pipe or socket wastes CPU and memory bandwidth. I'd pair it with a synchronization mechanism, such as a POSIX semaphore, a futex-based mutex in the shared area, or an eventfd/socket message to signal that a frame is ready, and use a ring of buffers so producer and consumer don't block each other." },
      { q: "What can and can't you do in a signal handler?", a: "The handler can interrupt the program at any instruction, so it may only call async-signal-safe functions (write, _exit, sem_post, setting a volatile sig_atomic_t flag…). printf, malloc and most library calls aren't safe because they may hold internal locks. Best practice: set a flag or write to a self-pipe/eventfd, and do the real work in the main loop. Use sigaction() rather than signal() for well-defined behaviour." },
    ],
  },
  {
    slug: "cross-compiling",
    track: "Programming the board",
    machine: "pc",
    hardware: true,
    title: "17. Cross-compiling C for the board",
    goal: "Build a C program on your PC that runs on the ARM board, copy it over the network and run it there, the way every embedded Linux developer works.",
    why: "Boards are slow, small and often have no compiler at all. So you write and build on a fast PC, then send the program to the board. Knowing why a program says \"Exec format error\", what a toolchain and a sysroot are, and how to link a library is day-one knowledge in any embedded Linux job.",
    terms: [
      { term: "Native compiling", meaning: "Building a program on the same kind of computer that will run it. gcc on your PC makes PC programs." },
      { term: "Cross-compiling", meaning: "Building on one kind of CPU (your x86-64 PC) for another (the board's ARM aarch64)." },
      { term: "Toolchain", meaning: "The set of tools that turns C into a program for one CPU: compiler (gcc), assembler, linker (ld), C library. A cross toolchain's tools have a prefix, like aarch64-linux-gnu-gcc." },
      { term: "Target triple", meaning: "The name for what you are building for: aarch64-linux-gnu means 64-bit ARM, Linux kernel, GNU C library." },
      { term: "Architecture (arch)", meaning: "The CPU's instruction set. x86-64 (PC) and aarch64 (ARM) machine code are completely different, so a program only runs on the arch it was built for." },
      { term: "ELF", meaning: "The file format of Linux programs and libraries. Its header records the arch, which is how the kernel (and the file command) know who can run it." },
      { term: "Linker", meaning: "The last step of building: joins your code with the libraries it calls. \"undefined reference\" is a linker error: a function was declared but its code wasn't found." },
      { term: "Sysroot", meaning: "A folder on the PC holding the board's headers and libraries (here /usr/aarch64-linux-gnu), so the cross compiler can build against them." },
      { term: "QEMU (user mode)", meaning: "A program that translates ARM instructions so you can test an ARM program on the PC without the board." },
      { term: "scp and ssh", meaning: "Secure copy and secure shell: copy files to the board and run commands on it over the network." },
      { term: "Makefile", meaning: "A recipe file for make: which files to build, from what, with which command. make rebuilds only what changed." },
    ],
    concepts: [
      {
        title: "Why not just compile on the board?",
        examples: [
          {"title": "Two machines, two CPUs", "cmd": "uname -m\nssh learner@embedded-lab uname -m", "out": "x86_64\naarch64", "note": "The PC is x86_64, the board aarch64. A program built for one won't run on the other."},
        ],
        body: [
          "You can on a big board, but a real product board may have 256 MB of RAM, a slow CPU and no compiler installed at all; building a large program there could take hours or simply fail. Your PC does the same job in seconds.",
          "So the normal loop is: edit on the PC, build with the cross compiler, copy to the board (scp, NFS or a new image), run and test, repeat. Lesson 0 said the board's CPU is ARM; this lesson's terminal is a different machine, your PC (dev-pc, x86-64), which can reach the board learner@embedded-lab over the network.",
        ],
        table: [
          ["", "Native: gcc on the PC", "Cross: aarch64-linux-gnu-gcc on the PC"],
          ["Runs where it's built?", "Yes", "No: the program is for ARM"],
          ["Program's arch", "x86-64", "aarch64"],
          ["Headers and libraries from", "The PC's /usr/include, /usr/lib", "The sysroot /usr/aarch64-linux-gnu"],
          ["Used for", "Tools that run on your PC", "Everything that runs on the board"],
        ],
      },
      {
        title: "Step by step: what gcc really does",
        examples: [
          {"title": "Build and run natively", "cmd": "gcc hello.c -o hello\n./hello", "out": "Hello from C!\nBuilt for: x86-64, the PC's CPU", "note": "On the PC, for the PC."},
          {"title": "Cross-compile for the board", "cmd": "aarch64-linux-gnu-gcc hello.c -o hello_arm\nfile hello_arm", "out": "hello_arm: ELF 64-bit LSB pie executable, ARM aarch64, version 1 (SYSV), dynamically linked, interpreter /lib/ld-linux-aarch64.so.1, for GNU/Linux 3.7.0, not stripped", "note": "Same source, different compiler, ARM machine code."},
          {"title": "Forgetting a library is a link error", "cmd": "aarch64-linux-gnu-gcc led.c -o led", "out": "aarch64-linux-gnu-ld: /tmp/cc8Hq2Xa.o: in function `main':\nled.c:(.text.startup+0x18): undefined reference to `gpiod_chip_open'\naarch64-linux-gnu-ld: led.c:(.text.startup+0x2c): undefined reference to `gpiod_chip_get_line'\ncollect2: error: ld returned 1 exit status\n(Hint: the compiler found gpiod.h, but the code of those functions is in the library. Add -lgpiod at the end.)", "note": "It compiled fine, but the linker couldn't find gpiod_chip_open. Add -lgpiod."},
        ],
        body: [
          "1) Preprocess: handle #include and #define, and pick #if blocks. hello.c uses #if defined(__aarch64__), which each compiler answers differently, so the same source says which CPU it was built for. 2) Compile: turn C into assembly for one CPU. 3) Assemble: turn that into machine code (an object file .o). 4) Link: join the object file with the C library and any -l libraries into an ELF program.",
          "Errors tell you which step failed. \"fatal error: gpiod.h: No such file or directory\" is the preprocessor (it can't find a header). \"expected ';'\" is the compiler. \"undefined reference to `gpiod_chip_open'\" is the linker: the header promised the function exists, but you didn't say which library contains it. Add -lgpiod, which means \"link libgpiod.so\".",
        ],
        example: { cmd: "aarch64-linux-gnu-gcc led.c -o led\naarch64-linux-gnu-gcc led.c -o led -lgpiod", out: "aarch64-linux-gnu-ld: ... undefined reference to `gpiod_chip_open'\ncollect2: error: ld returned 1 exit status\n(the second command prints nothing: success)", note: "In gcc, no output means it worked. Put -l options after the source files." },
      },
      {
        title: "How Linux knows who can run a program",
        examples: [
          {"title": "Compare the two builds", "cmd": "gcc hello.c -o hello\naarch64-linux-gnu-gcc hello.c -o hello_arm\nfile hello hello_arm", "out": "hello: ELF 64-bit LSB pie executable, x86-64, version 1 (SYSV), dynamically linked, interpreter /lib64/ld-linux-x86-64.so.2, for GNU/Linux 3.2.0, not stripped\nhello_arm: ELF 64-bit LSB pie executable, ARM aarch64, version 1 (SYSV), dynamically linked, interpreter /lib/ld-linux-aarch64.so.1, for GNU/Linux 3.7.0, not stripped", "note": "file reads the header at the start of the program (the ELF header), which says which CPU it's for."},
          {"title": "Run the wrong one", "cmd": "aarch64-linux-gnu-gcc hello.c -o hello_arm\n./hello_arm", "out": "bash: ./hello_arm: cannot execute binary file: Exec format error\n(This program was built for ARM (aarch64), but this computer is x86-64.)", "note": "\"cannot execute binary file\" means it was built for another CPU."},
        ],
        body: [
          "Every program starts with an ELF header that names its architecture. When you run ./hello_arm, the kernel's execve() reads that header, sees ARM code on an x86 CPU, and refuses with \"Exec format error\". The file command reads the same header for you.",
          "QEMU's user mode can still run it on the PC by translating each ARM instruction. A dynamically linked program also needs the ARM loader and C library (ld-linux-aarch64.so.1, libc.so.6), so you point QEMU at the sysroot with -L. Or link everything inside the program with -static, which makes it bigger but self-contained.",
        ],
        example: { cmd: "file hello_arm\n./hello_arm\nqemu-aarch64 -L /usr/aarch64-linux-gnu ./hello_arm", out: "hello_arm: ELF 64-bit LSB pie executable, ARM aarch64, ...\nbash: ./hello_arm: cannot execute binary file: Exec format error\nHello from C!\nBuilt for: ARM 64-bit (aarch64), the board's CPU", note: "QEMU is great for quick logic tests. It can't reach the board's GPIO, so hardware code is still tested on the board." },
      },
      {
        title: "Getting the program onto the board",
        body: [
          "scp file user@host:path copies over SSH (an empty path after the colon means the home folder). ssh user@host command runs one command on the board and shows its output on your PC; plain ssh user@host logs you in until you type exit. Watch the prompt: learner@dev-pc is the PC, learner@embedded-lab is the board.",
          "scp keeps the execute permission, so ./led works straight away. In companies the same idea is automated: deploy scripts, the board mounting the PC's folder over NFS, or building a full image with Buildroot or Yocto (a later lesson).",
        ],
        example: { cmd: "scp led learner@embedded-lab:\nssh learner@embedded-lab ./led", out: "led                              100%    16KB   1.3MB/s   00:00\nLED on\nLED off\n...", note: "Watch the board's LED next to the terminal while it runs." },
      },
      {
        title: "make: building with one word",
        examples: [
          {"title": "Build only what changed", "cmd": "make CROSS_COMPILE=aarch64-linux-gnu-\nmake CROSS_COMPILE=aarch64-linux-gnu-", "out": "aarch64-linux-gnu-gcc -Wall -O2 -o hello hello.c\naarch64-linux-gnu-gcc -Wall -O2 -o led led.c -lgpiod\nmake: Nothing to be done for 'all'.", "note": "The second make has nothing to do: the programs are newer than their sources."},
        ],
        body: [
          "Typing long gcc lines gets old fast, so projects have a Makefile. Each rule says target: what it needs, then a tab-indented command. make compares file times and rebuilds only targets older than their sources.",
          "The common embedded trick is the CROSS_COMPILE variable: the Makefile uses CC = $(CROSS_COMPILE)gcc, so plain make builds for the PC and make CROSS_COMPILE=aarch64-linux-gnu- builds for the board. The Linux kernel and U-Boot use exactly this variable. If the programs already exist, make says \"Nothing to be done\", so run make clean when switching between PC and board builds.",
        ],
        example: { cmd: "cat Makefile\nmake clean\nmake CROSS_COMPILE=aarch64-linux-gnu-", out: "CC     = $(CROSS_COMPILE)gcc\n...\nrm -f hello led\naarch64-linux-gnu-gcc -Wall -O2 -o hello hello.c\naarch64-linux-gnu-gcc -Wall -O2 -o led led.c -lgpiod", note: "$@ means the target's name and $< the first thing it needs." },
      },
    ],
    tasks: [
      { text: "Check which CPU this machine (the PC) has.", hint: "uname -m", done: (sh) => ran(sh, /^uname\s+(-m|-a)/) },
      { text: "Build hello.c natively for the PC and run it.", hint: "gcc hello.c -o hello   then   ./hello", done: (sh) => ran(sh, /^(gcc|cc)\b.*hello\.c/) && ran(sh, /^\.\/hello$/) },
      { text: "Ask file what kind of program hello is.", hint: "file hello", done: (sh) => ran(sh, /^file\b.*\bhello\b/) },
      { text: "Cross-compile hello.c for the board as hello_arm, then check it with file.", hint: "aarch64-linux-gnu-gcc hello.c -o hello_arm   then   file hello_arm", done: (sh) => ran(sh, /^aarch64-linux-gnu-gcc\b.*hello\.c/) && ran(sh, /^file\b.*hello_arm/) },
      { text: "Try to run hello_arm on the PC and read the error.", hint: "./hello_arm", done: (sh) => runs(sh, /^\.\/hello_arm$/).some((e) => e.status === 126) },
      { text: "Run it on the PC anyway, through QEMU with the ARM sysroot.", hint: "qemu-aarch64 -L /usr/aarch64-linux-gnu ./hello_arm", done: (sh) => did(sh, "qemu-ran") },
      { text: "Cross-compile led.c. It fails at the link step until you add the library, so add -lgpiod.", hint: "aarch64-linux-gnu-gcc led.c -o led -lgpiod", done: (sh) => ran(sh, /^aarch64-linux-gnu-gcc\b.*led\.c.*-lgpiod/) },
      { text: "Copy led to the board's home folder.", hint: "scp led learner@embedded-lab:", done: (sh) => !!sh.board.sys.find("/home/learner/led")?.content.startsWith("\u007fELF") },
      { text: "Run led on the board over ssh and watch the LED blink.", hint: "ssh learner@embedded-lab ./led", done: (sh) => sh.board.sys.cLedToggles >= 2 },
      { text: "Rebuild everything for the board with make and CROSS_COMPILE.", hint: "make clean   then   make CROSS_COMPILE=aarch64-linux-gnu-", done: (sh) => runs(sh, /^make\b.*CROSS_COMPILE=aarch64-linux-gnu-/).some((e) => e.status === 0 && /aarch64-linux-gnu-gcc/.test(e.out)) },
    ],
    quickRef: [
      ["Command", "Does"],
      ["gcc x.c -o x", "build for this machine"],
      ["aarch64-linux-gnu-gcc x.c -o x", "build for 64-bit ARM"],
      ["file x", "which CPU a program is for"],
      ["-lgpiod", "link with libgpiod"],
      ["qemu-aarch64 -L /usr/aarch64-linux-gnu ./x", "run an ARM program on the PC"],
      ["scp x learner@embedded-lab:", "copy it to the board"],
      ["ssh learner@embedded-lab ./x", "run it there"],
      ["make CROSS_COMPILE=aarch64-linux-gnu-", "rebuild everything for the board"],
    ],
    troubleshoot: [
      {"error": "cannot execute binary file: Exec format error", "why": "It was built for a different CPU.", "fix": "Check with file, then rebuild with the right compiler."},
      {"error": "undefined reference to `gpiod_chip_open'", "why": "A link error: the library wasn't given to the linker.", "fix": "Add -lgpiod at the end of the command."},
      {"error": "fatal error: gpiod.h: No such file or directory", "why": "The library's header isn't installed for the cross compiler.", "fix": "Install the ARM version of the -dev package, or point -I at your sysroot."},
      {"error": "error: expected ';' before '}' token", "why": "A missing semicolon on the line before.", "fix": "Read the line and column in the message and look just before it."},
    ],
    mistakes: [
      "Copying a program built with plain gcc to the board: it is x86 code, so the board says Exec format error. Check with file before copying.",
      "Putting -lgpiod before the source file (gcc -lgpiod led.c): the linker reads left to right and may drop the library before it knows it's needed. Put libraries last.",
      "Mixing up the PC and the board in the terminal: always read the prompt (dev-pc or embedded-lab).",
      "Switching between PC and board builds without make clean: make sees the old programs are newer than the sources and builds nothing.",
      "Cross toolchain and board C library versions too far apart: a program built against a newer glibc fails on the board with \"version `GLIBC_2.38' not found\". Use the toolchain that matches the board image (the SDK from Buildroot or Yocto).",
    ],
    jetson: {
      notes: ["Wiring: LED on header pin 7 through a 330 Ω resistor to GND (pin 9); button from pin 15 to GND (pin 14) with a 10 kΩ resistor from pin 15 to 3.3V (pin 1). 3.3V only: never connect 5V to a GPIO pin.",
        "The Orin Nano is aarch64 like the simulated board, so the same aarch64-linux-gnu-gcc programs run on it. Install the cross compiler on your PC with sudo apt install gcc-aarch64-linux-gnu, copy with scp to your Jetson's user and IP address (hostname -I on the Jetson shows it), and run with ssh.",
        "The Jetson is powerful enough to compile natively too: sudo apt install build-essential libgpiod-dev, then gcc led.c -o led -lgpiod right on the board. Companies still cross-compile because product boards are much smaller."],
      cmds: "# on the PC\nsudo apt install gcc-aarch64-linux-gnu\naarch64-linux-gnu-gcc hello.c -o hello_arm\nscp hello_arm YOUR_USER@JETSON_IP:\nssh YOUR_USER@JETSON_IP ./hello_arm",
    },
    interview: [
      { q: "What is cross-compilation, and why is it used in embedded Linux?", a: "Building on a host machine (usually x86-64) for a different target architecture (ARM, RISC-V). Targets are slow, have little RAM and storage, and often no compiler, so building there is slow or impossible. A cross toolchain on the host is much faster and integrates with build systems like Buildroot and Yocto that build the whole image." },
      { q: "What does a toolchain contain?", a: "A compiler (gcc or clang), binutils (assembler as, linker ld, objdump, strip, objcopy), the C library for the target (glibc, musl or uClibc-ng) with its headers, and the kernel headers. Cross tools are prefixed with the target triple, for example aarch64-linux-gnu-gcc." },
      { q: "What is a sysroot?", a: "A directory on the host that mirrors the target's root file system for building: target headers in usr/include and libraries in usr/lib. The cross compiler is pointed at it (--sysroot, or built in) so it compiles and links against the target's libraries rather than the host's." },
      { q: "You copy a program to the board and get \"Exec format error\". What happened?", a: "The ELF file's architecture doesn't match the CPU (for example x86-64 code on ARM, or 64-bit code on a 32-bit-only kernel), so execve() refuses it. Check with file or readelf -h, rebuild with the right cross toolchain. A similar-looking problem, \"No such file or directory\" on a file that exists, usually means the dynamic loader named in the ELF header is missing on the target." },
      { q: "Explain the difference between a compile error and a linker error.", a: "A compile error is in the source: syntax, types or an undeclared name, reported with file:line. A linker error happens after every file compiled: a symbol is referenced but no object file or library defines it (\"undefined reference\"), or it is defined twice. The fix is usually adding the right -l library, the missing .c file, or matching declarations." },
      { q: "Static vs dynamic linking: trade-offs on an embedded device?", a: "Static linking copies library code into the program: one self-contained file, no version mismatches, but bigger programs and every program carries its own copy, and a library security fix means rebuilding everything. Dynamic linking shares one copy of each library in RAM and on flash and lets you update libraries separately, but the target must have compatible versions. Most embedded Linux systems link dynamically; small rescue tools and initramfs utilities are often static." },
    ],
  },
  {
    slug: "gpio-in-c",
    track: "Programming the board",
    machine: "pc",
    hardware: true,
    title: "18. GPIO from C with libgpiod",
    goal: "Control the board's LED and read its button the modern way, through /dev/gpiochip0 and libgpiod, first from the command line and then from your own C program.",
    why: "Lesson 6 used /sys/class/gpio because it's easy to try. It is deprecated: new kernels and products use the GPIO character device (/dev/gpiochipN), usually through libgpiod. This is what you'll meet in real code reviews and interviews.",
    terms: [
      { term: "GPIO chip", meaning: "A controller that owns a group of GPIO pins. The kernel shows each one as /dev/gpiochipN." },
      { term: "Line", meaning: "One GPIO pin of a chip, numbered from 0 on that chip (offset). Lines can have names like \"LED\"." },
      { term: "Character device", meaning: "A /dev file you open, read, write and send ioctl() commands to. The GPIO chardev replaced writing text into /sys files." },
      { term: "libgpiod", meaning: "The standard C library (and tools: gpiodetect, gpioinfo, gpioget, gpioset) for the GPIO character device." },
      { term: "Request", meaning: "Asking the kernel for exclusive use of a line, as input or output, with a consumer name. While you hold it, no other program can take that line." },
      { term: "Consumer", meaning: "The label of who is using a line (shown by gpioinfo), like \"blink\". Helps debugging when a pin is \"busy\"." },
      { term: "Active-low", meaning: "The electrical level is the opposite of the meaning: the button reads 0 when pressed because it pulls the pin to ground." },
    ],
    concepts: [
      {
        title: "Why sysfs GPIO was replaced",
        body: [
          "The /sys/class/gpio interface has real problems: a program that crashes leaves the pin exported for ever, any program can change any exported pin, global pin numbers change between kernels and boards, and setting several pins at once isn't possible.",
          "The character device fixes all of this. A program opens /dev/gpiochip0 and requests lines; the kernel gives it exclusive ownership and frees them automatically when the program exits or crashes. Lines are numbered per chip, can be found by name, and many can be read or set in one call. Edge events (\"tell me when the button is pressed\") come with timestamps, so you no longer poll in a loop.",
        ],
        table: [
          ["", "sysfs: /sys/class/gpio", "Character device: /dev/gpiochipN"],
          ["Status", "Deprecated since kernel 4.8", "The current interface"],
          ["Ownership", "None: any program, left behind after a crash", "Exclusive per request, freed automatically"],
          ["Numbering", "Global numbers that move between boards", "Chip + line offset, or a line name"],
          ["Many pins at once", "No", "Yes, in one call"],
          ["Button events", "Poll the value file", "Wait for edge events with timestamps"],
          ["From C", "open, write text, close", "libgpiod functions"],
        ],
      },
      {
        title: "The command-line tools first",
        examples: [
          {"title": "The GPIO chips", "cmd": "gpiodetect", "out": "gpiochip0 [pinctrl-embedded] (54 lines)", "note": "Usually one chip on a small board. Big SoCs like the Jetson have several.", "on": "board"},
          {"title": "Read the button", "cmd": "gpioget gpiochip0 27", "out": "1", "note": "1 = released. Hold the button in the panel and run it again to see 0.", "on": "board"},
        ],
        body: [
          "libgpiod comes with four tools that are perfect for checking wiring before writing code. gpiodetect lists the chips, gpioinfo lists each chip's lines with names, direction and who is using them, gpioget reads lines and gpioset writes them.",
          "These run on the board, so either log in with ssh learner@embedded-lab first or put the command after ssh learner@embedded-lab.",
        ],
        example: { cmd: "gpiodetect\ngpioinfo\ngpioset gpiochip0 17=1\ngpioget gpiochip0 27", out: "gpiochip0 [pinctrl-embedded] (54 lines)\ngpiochip0 - 54 lines:\n\tline  17:  \"LED\"   unused  input  active-high\n\tline  27:  \"BUTTON\" unused input active-high\n...\n(the LED switches on)\n1", note: "gpioget prints 1 while the button is up and 0 while it's held down, because it pulls the pin to ground." },
      },
      {
        title: "Reading led.c, step by step",
        body: [
          "1) gpiod_chip_open(\"/dev/gpiochip0\") opens the chip; it returns NULL on failure, and perror() prints why (on the PC: No such file or directory). 2) gpiod_chip_get_line(chip, 17) gets a handle for line 17. 3) gpiod_line_request_output(led, \"blink\", 0) asks the kernel for the line as an output named \"blink\", starting at 0. 4) gpiod_line_set_value(led, 1) and (led, 0) switch the LED; sleep(1) waits. 5) gpiod_line_release() and gpiod_chip_close() hand the line back.",
          "It's the same three steps as lesson 6 (choose the pin, set the direction, write the value) and the same as STM32 (enable the clock, set MODER, write ODR). Only the layer you talk to changes. This lesson uses the libgpiod v1 functions, which most board images still ship. libgpiod v2 renamed them (gpiod_line_request, gpiod_line_request_set_value) but the ideas are identical.",
        ],
        table: [
          ["Step", "STM32 (bare metal)", "Linux sysfs (lesson 6)", "Linux libgpiod (this lesson)"],
          ["Get the pin", "RCC->AHB1ENR |= GPIOBEN", "echo 17 > export", "gpiod_chip_open + get_line"],
          ["Make it an output", "MODER bits = 01", "echo out > direction", "gpiod_line_request_output"],
          ["Switch it", "ODR |= (1 << 0)", "echo 1 > value", "gpiod_line_set_value(led, 1)"],
          ["Who touches the register", "Your code", "The kernel driver", "The kernel driver"],
        ],
      },
      {
        title: "The edit, build, copy, run loop",
        body: [
          "Change BLINKS in led.c, rebuild for the board, copy and run. That short loop is most of an embedded Linux developer's day, so get used to it: nano led.c, make CROSS_COMPILE=aarch64-linux-gnu- led, scp led learner@embedded-lab:, ssh learner@embedded-lab ./led.",
          "If the program is stopped with Ctrl+C in the middle, the kernel still releases the line, because the request belongs to the process and the process has ended. With sysfs, the pin stayed exported and switched on.",
        ],
      },
    ],
    tasks: [
      { text: "List the board's GPIO chips with gpiodetect (on the board).", hint: "ssh learner@embedded-lab gpiodetect", done: (sh) => sh.log.some((e) => /\bgpiodetect\b/.test(e.line) && e.status === 0) },
      { text: "Show the lines with their names using gpioinfo.", hint: "ssh learner@embedded-lab gpioinfo", done: (sh) => sh.log.some((e) => /\bgpioinfo\b/.test(e.line) && e.status === 0) },
      { text: "Switch the LED on from the command line with gpioset.", hint: "ssh learner@embedded-lab gpioset gpiochip0 17=1", done: (sh) => sh.log.some((e) => /\bgpioset\b.*\b17=1\b/.test(e.line) && e.status === 0) },
      { text: "Hold the board's button and read line 27 with gpioget (you should see 0).", hint: "hold the button, then ssh learner@embedded-lab gpioget gpiochip0 27", done: (sh) => sh.board.sys.sawButtonPressed },
      {
        text: "Open led.c and change BLINKS from 3 to 5, then save.",
        hint: "nano led.c",
        code: "// Blink the LED on GPIO 17 from C, using libgpiod (the v1 API).\n#include <stdio.h>\n#include <unistd.h>\n#include <gpiod.h>\n\n#define LED_LINE 17\n#define BLINKS   5\n\nint main(void)\n{\n    struct gpiod_chip *chip = gpiod_chip_open(\"/dev/gpiochip0\");\n    if (!chip) {\n        perror(\"gpiod_chip_open\");\n        return 1;\n    }\n\n    struct gpiod_line *led = gpiod_chip_get_line(chip, LED_LINE);\n    gpiod_line_request_output(led, \"blink\", 0);\n\n    for (int i = 0; i < BLINKS; i++) {\n        gpiod_line_set_value(led, 1);\n        printf(\"LED on\\n\");\n        sleep(1);\n        gpiod_line_set_value(led, 0);\n        printf(\"LED off\\n\");\n        sleep(1);\n    }\n\n    gpiod_line_release(led);\n    gpiod_chip_close(chip);\n    return 0;\n}\n",
        done: (sh) => /#define\s+BLINKS\s+5\b/.test(read(sh, "/home/learner/project/led.c")),
      },
      { text: "Rebuild led for the board, copy it and run it: the LED should blink 5 times.", hint: "make CROSS_COMPILE=aarch64-linux-gnu- led   then   scp led learner@embedded-lab:   then   ssh learner@embedded-lab ./led", done: (sh) => { const n = sh.board.sys.find("/home/learner/led"); return !!n && /"blinks":5\b/.test(n.content) && sh.board.sys.cLedToggles >= 10; } },
      { text: "Run the ARM build of led on the PC with QEMU and read why it fails there.", hint: "qemu-aarch64 -L /usr/aarch64-linux-gnu ./led", done: (sh) => runs(sh, /^qemu-aarch64\b.*\bled\b/).some((e) => e.status === 1) },
    ],
    quickRef: [
      ["Command / call", "Does"],
      ["gpiodetect", "list GPIO chips"],
      ["gpioinfo", "list lines with their names and users"],
      ["gpioset gpiochip0 17=1", "drive line 17 high"],
      ["gpioget gpiochip0 27", "read line 27"],
      ["gpiod_chip_open(\"/dev/gpiochip0\")", "open the chip in C"],
      ["gpiod_line_request_output(...)", "claim a line as output"],
      ["gpiod_line_set_value(line, 1)", "write it"],
      ["gpiod_line_release(line)", "give it back"],
    ],
    troubleshoot: [
      {"error": "gpioset: error setting the GPIO line values: Device or resource busy", "why": "Another program (or the sysfs export) already owns that line.", "fix": "gpioinfo shows who uses it. Stop that program or unexport the pin."},
      {"error": "gpiodetect: unable to access GPIO chips: Permission denied", "why": "/dev/gpiochip0 belongs to root or the gpio group.", "fix": "sudo, or add your user to the gpio group."},
      {"error": "The LED doesn't change but no error", "why": "Wrong line number: header pin numbers aren't GPIO line numbers.", "fix": "Check gpioinfo and the board's pinout."},
    ],
    mistakes: [
      "Using global sysfs numbers with libgpiod: libgpiod wants the chip and the line offset on that chip (gpiochip0 line 17), and the two can differ on boards with several chips.",
      "\"Device or resource busy\": another program (or the kernel, for a pin used by I2C or UART) has requested the line. gpioinfo shows the consumer.",
      "Forgetting to check gpiod_chip_open() for NULL: the program then crashes with a segfault instead of a clear error.",
      "Polling a button in a tight loop: it burns CPU. Request the line for edge events and wait for them (gpiomon from the shell, gpiod_line_event_wait() in C).",
      "Expecting GPIO to work under QEMU or on the PC: there is no GPIO chip there. Test logic in QEMU, hardware on the board.",
    ],
    jetson: {
      notes: ["Wiring: LED on header pin 7 through a 330 Ω resistor to GND (pin 9); button from pin 15 to GND (pin 14) with a 10 kΩ resistor from pin 15 to 3.3V (pin 1). 3.3V only: never connect 5V to a GPIO pin.",
        "JetPack 6 ships libgpiod v1, the same API as led.c, so only the line number changes: set #define LED_LINE 144 and run the program with sudo (or add your user to the gpio group).",
        "If the LED stays dark, the pin may still be in another mode. Run sudo /opt/nvidia/jetson-io/jetson-io.py, set the header pin to GPIO, save and reboot, then check gpioinfo shows line 144 as unused before your program runs."],
      cmds: "sudo apt install gpiod libgpiod-dev\nsudo gpiodetect\ngpioinfo gpiochip0 | grep -E \"line +(144|85):\"\ngcc led.c -o led -lgpiod      # natively on the Jetson\nsudo ./led",
    },
    interview: [
      { q: "Why is the sysfs GPIO interface deprecated, and what replaces it?", a: "sysfs GPIO has no ownership (any process can change an exported pin and it stays exported after a crash), uses fragile global numbers, can't change several lines atomically and only supports polling for events. Since Linux 4.8 the GPIO character device /dev/gpiochipN replaces it, used through libgpiod: lines are requested exclusively by a process and released automatically, addressed by chip and offset or name, set in bulk, and edge events arrive with timestamps." },
      { q: "How would you read a button efficiently in Linux user space?", a: "Request the line with edge detection (both or falling, with a bias pull-up if the hardware needs it) and block in gpiod_line_event_wait() or poll() on the request's fd, then read the events. That uses no CPU while waiting and gives kernel timestamps. Add debouncing, either in software by ignoring events within a few ms or with the debounce setting in libgpiod v2 where the driver supports it." },
      { q: "A GPIO request fails with EBUSY. How do you debug it?", a: "Run gpioinfo to see the line's consumer: another process, a leftover sysfs export, or a kernel driver that claimed the pin through the device tree (for example as an LED, I2C or a regulator enable). Check /sys/kernel/debug/gpio and /sys/kernel/debug/pinctrl for pin muxing. The fix is to stop the other user, remove the export, or change the device tree so the pin is free." },
      { q: "When would you write a kernel driver instead of using libgpiod from user space?", a: "When timing is tight (microsecond reactions), when the pin belongs to a bigger device that other kernel subsystems should see (an LED trigger, a button as an input device, a regulator), when an interrupt must be handled with low latency, or when several programs need a safe shared interface. For simple application control of a few pins, libgpiod from user space is preferred: easier to write, debug and update." },
    ],
  },
  {
    slug: "network-basics",
    track: "Networking",
    machine: "pc",
    boardTerminal: true,
    title: "19. Network basics: addresses, ports and ping",
    goal: "Find each machine's IP address, check that the PC can reach the board, and see which programs wait for connections on which ports.",
    why: "Almost every embedded Linux product talks over a network: a camera streams video, a sensor sends readings to a server, you log in with ssh to update it. When it doesn't work, the first questions are always the same: what is my address, can I reach the other side, and is anything listening on that port?",
    terms: [
      { term: "IP address", meaning: "A machine's number on the network, like 192.168.1.50. Like a house number: other machines send packets to it." },
      { term: "Subnet (/24)", meaning: "Which addresses are \"local\". 192.168.1.50/24 means every 192.168.1.x is on the same home network and can be reached directly." },
      { term: "Gateway (router)", meaning: "The machine that forwards packets to everything that isn't local, such as the internet. Here: 192.168.1.1." },
      { term: "Port", meaning: "A number from 1 to 65535 that picks one program on a machine. IP address = the building, port = the flat number. ssh uses 22, web servers 80." },
      { term: "Packet", meaning: "One small piece of data sent over the network, with the sender's and receiver's address and port written on it." },
      { term: "Interface", meaning: "A network connection of the machine: eth0 is the Ethernet cable, wlan0 Wi-Fi, lo the loopback (the machine talking to itself)." },
      { term: "localhost / 127.0.0.1", meaning: "\"This same machine\". Packets to it never leave the computer." },
      { term: "Listening", meaning: "A program waiting for others to connect to its port, like a shop with its door open." },
    ],
    concepts: [
      {
        title: "Two machines on one network",
        body: [
          "In this lesson you have two terminals. The top one is your PC (dev-pc). The bottom one is logged in to the board (embedded-lab), the way you'd use ssh in a second window on a real desk.",
          "Both are plugged into the same home router. Each has an IP address on the 192.168.1.x network, so they can send packets straight to each other. The router (192.168.1.1) is only needed to reach the internet.",
          "Names like embedded-lab are a convenience. Before anything is sent, the name is turned into an address. Here that happens with the /etc/hosts file; on a real network a DNS server or mDNS (embedded-lab.local) does it.",
        ],
        table: [
          ["Machine", "Name", "Address", "What runs there"],
          ["Your PC", "dev-pc", "192.168.1.10", "compiler, MQTT broker (port 1883)"],
          ["The board", "embedded-lab", "192.168.1.50", "ssh server (port 22), your programs"],
          ["Home router", "router", "192.168.1.1", "gateway to the internet"],
        ],
        examples: [
          { title: "Your address, the short way", cmd: "hostname -I", out: "192.168.1.10 ", note: "-I (capital i) prints only the IP addresses. It's the quickest answer to \"what is this machine's address?\"." },
          { title: "Every interface, short form", cmd: "ip -br a", out: "lo               UNKNOWN        127.0.0.1/8\neth0             UP             192.168.1.10/24", note: "-br means brief: one line per interface. eth0 is UP and has 192.168.1.10/24. lo is the loopback that every Linux machine has." },
          { title: "How names become addresses", cmd: "cat /etc/hosts", out: "127.0.0.1\tlocalhost\n127.0.1.1\tdev-pc\n\n# The other machines on the home network\n192.168.1.1\trouter\n192.168.1.10\tdev-pc\n192.168.1.50\tembedded-lab", note: "When you type embedded-lab, Linux finds 192.168.1.50 here. On real products you add the board's name here if your network has no DNS." },
          { title: "Ask for one name", cmd: "host embedded-lab", out: "embedded-lab has address 192.168.1.50", note: "host looks a name up and prints its address. If it says \"not found\", nothing else that uses the name will work either." },
        ],
      },
      {
        title: "ip: what the board's network looks like",
        body: [
          "ip is the modern tool for everything about the network. The old ifconfig is not installed on most new systems, so learn ip.",
          "ip addr shows addresses, ip route shows where packets go, ip link shows whether the cable is connected.",
        ],
        examples: [
          { title: "The full picture of the board's addresses", on: "board", cmd: "ip addr", out: "1: lo: <LOOPBACK,UP,LOWER_UP> mtu 65536 qdisc noqueue state UNKNOWN group default qlen 1000\n    link/loopback 00:00:00:00:00:00 brd 00:00:00:00:00:00\n    inet 127.0.0.1/8 scope host lo\n       valid_lft forever preferred_lft forever\n2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc mq state UP group default qlen 1000\n    link/ether dc:a6:32:12:34:56 brd ff:ff:ff:ff:ff:ff\n    inet 192.168.1.50/24 brd 192.168.1.255 scope global dynamic eth0\n       valid_lft 86234sec preferred_lft 86234sec", note: "Read it like this: eth0 is UP; LOWER_UP means the cable is plugged in; link/ether is the MAC address burned into the chip; inet is the IPv4 address. \"dynamic\" means the router handed it out (DHCP)." },
          { title: "Where do packets go?", on: "board", cmd: "ip route", out: "default via 192.168.1.1 dev eth0 proto dhcp src 192.168.1.50 metric 100\n192.168.1.0/24 dev eth0 proto kernel scope link src 192.168.1.50 metric 100", note: "Line 2: any 192.168.1.x is reached directly through eth0. Line 1: everything else (the internet) goes to the router, 192.168.1.1. If the default line is missing, the board can reach the PC but not the internet." },
          { title: "Only IPv4, only eth0", on: "board", cmd: "ip -4 addr show eth0", out: "2: eth0: <BROADCAST,MULTICAST,UP,LOWER_UP> mtu 1500 qdisc mq state UP group default qlen 1000\n    inet 192.168.1.50/24 brd 192.168.1.255 scope global dynamic eth0\n       valid_lft 86234sec preferred_lft 86234sec", note: "-4 hides the MAC line and IPv6; show eth0 picks one interface. Handy in scripts." },
          { title: "ifconfig is gone", cmd: "ifconfig", out: "bash: ifconfig: command not found\n(ifconfig is the old tool and is not installed on new systems. Use ip addr instead, or ip -br a for a short list.)", note: "Old tutorials use ifconfig. ip addr shows the same information." },
        ],
      },
      {
        title: "ping: can I reach it?",
        body: [
          "ping sends a tiny packet (an ICMP echo request) and the other machine answers. It tells you two things: the other side is reachable, and how long a round trip takes.",
          "On a local network a reply takes well under 1 ms. Over the internet it's 10 to 100 ms. On Linux ping runs until you press Ctrl+C, so use -c to send a fixed number.",
        ],
        examples: [
          { title: "Ping the board three times", cmd: "ping -c 3 embedded-lab", out: "PING embedded-lab (192.168.1.50) 56(84) bytes of data.\n64 bytes from embedded-lab (192.168.1.50): icmp_seq=1 ttl=64 time=0.433 ms\n64 bytes from embedded-lab (192.168.1.50): icmp_seq=2 ttl=64 time=0.454 ms\n64 bytes from embedded-lab (192.168.1.50): icmp_seq=3 ttl=64 time=0.412 ms\n\n--- embedded-lab ping statistics ---\n3 packets transmitted, 3 received, 0% packet loss, time 2003ms\nrtt min/avg/max/mdev = 0.412/0.433/0.454/0.017 ms", note: "icmp_seq counts the packets; a gap means one was lost. time is the round trip. The summary at the end is what you check: 0% packet loss means the link is healthy." },
          { title: "A name that doesn't exist", cmd: "ping -c 1 embeded-lab", out: "ping: embeded-lab: Name or service not known", note: "A typo in the name. ping never sent anything: it couldn't turn the name into an address. Check /etc/hosts or use the IP address." },
          { title: "An address where nothing answers", cmd: "ping -c 2 192.168.1.99", out: "PING 192.168.1.99 (192.168.1.99) 56(84) bytes of data.\nFrom 192.168.1.10 icmp_seq=1 Destination Host Unreachable\nFrom 192.168.1.10 icmp_seq=2 Destination Host Unreachable\n\n--- 192.168.1.99 ping statistics ---\n2 packets transmitted, 0 received, +2 errors, 100% packet loss, time 1003ms", note: "The address is local, but no machine has it: the board is off, its cable is out, or it got a different address. Check the board's ip addr." },
          { title: "Use the result in a script", file: { name: "wait-for-board.sh", text: "#!/bin/bash\n# Wait until the board answers, then say so.\nfor try in 1 2 3; do\n  if ping -c 1 embedded-lab > /dev/null 2>&1; then\n    echo \"board is up (try $try)\"\n    exit 0\n  fi\n  echo \"no answer, trying again\"\n  sleep 1\ndone\necho \"board did not answer\"\nexit 1\n" }, cmd: "./wait-for-board.sh", out: "board is up (try 1)", note: "ping's exit status is 0 when a reply came back. Scripts that flash or update a board often start with a loop like this." },
        ],
      },
      {
        title: "Ports and ss: who is listening?",
        body: [
          "An address gets a packet to the right machine; the port gets it to the right program. Programs that offer a service listen on a fixed, well-known port: ssh on 22, web servers on 80 and 443, MQTT on 1883.",
          "Ports below 1024 are reserved: only root may listen on them. Your own programs use bigger numbers such as 5000 or 8080.",
          "ss lists sockets: the programs that listen and the connections that are open. The flags you'll type most are -t (TCP), -u (UDP), -l (listening), -n (numbers, not names) and -p (which program).",
        ],
        table: [
          ["Port", "Service", "Used for"],
          ["22", "ssh", "logging in and copying files (scp)"],
          ["80 / 443", "http / https", "web pages and web APIs"],
          ["53", "DNS", "turning names into addresses"],
          ["1883", "MQTT", "IoT messages (lesson 22)"],
          ["5000–9000", "(yours)", "your own servers while developing"],
        ],
        examples: [
          { title: "What listens on the board?", on: "board", cmd: "ss -tln", out: "State   Recv-Q  Send-Q  Local Address:Port  Peer Address:Port\nLISTEN  0       128     0.0.0.0:22          0.0.0.0:*", note: "One listener: port 22 is the ssh server. 0.0.0.0 means \"on every address of this machine\", so you can reach it from the network." },
          { title: "Names instead of numbers", on: "board", cmd: "ss -tl", out: "State   Recv-Q  Send-Q  Local Address:Port  Peer Address:Port\nLISTEN  0       128     0.0.0.0:ssh         0.0.0.0:*", note: "Without -n, ss shows the service name from /etc/services. -n is clearer when you're looking for your own port number." },
          { title: "The PC runs an MQTT broker", cmd: "ss -tln", out: "State   Recv-Q  Send-Q  Local Address:Port  Peer Address:Port\nLISTEN  0       128     0.0.0.0:1883        0.0.0.0:*", note: "mosquitto, the MQTT broker you'll use in lesson 22, waits on port 1883 of the PC." },
          { title: "Is the port open? Ask from the other side", cmd: "nc -zv embedded-lab 22", out: "Connection to embedded-lab (192.168.1.50) 22 port [tcp/ssh] succeeded!", note: "nc -z only checks if something accepts a connection, without sending data. -v prints the result. This is the fastest test for \"is my server reachable?\"." },
          { title: "Scan a few ports", cmd: "nc -zv embedded-lab 20-23", out: "nc: connect to embedded-lab (192.168.1.50) port 20 (tcp) failed: Connection refused\nnc: connect to embedded-lab (192.168.1.50) port 21 (tcp) failed: Connection refused\nConnection to embedded-lab (192.168.1.50) 22 port [tcp/ssh] succeeded!\nnc: connect to embedded-lab (192.168.1.50) port 23 (tcp) failed: Connection refused", note: "\"Connection refused\" means the board is reachable but nothing listens on that port. That's a different problem from \"No route to host\", where the board itself can't be reached." },
        ],
      },
      {
        title: "When the network is down",
        body: [
          "Taking an interface down is like pulling out the cable. It needs root, because it changes the whole machine.",
          "Try it on the board, then bring it back up. Watch how the error changes: the board can't even try to send.",
        ],
        examples: [
          { title: "Without sudo", on: "board", cmd: "ip link set eth0 down", out: "RTNETLINK answers: Operation not permitted\n(Changing network settings needs root: put sudo in front.)", note: "Reading settings is for everyone; changing them needs root." },
          { title: "Cable out, then back in", on: "board", cmd: "sudo ip link set eth0 down\nping -c 1 dev-pc\nsudo ip link set eth0 up\nhostname -I", out: "ping: connect: Network is unreachable\n192.168.1.50 ", note: "With eth0 down the board has no route to anything, so ping fails at once with \"Network is unreachable\". After up, the address is back." },
        ],
      },
    ],
    quickRef: [
      ["Command", "What it tells you"],
      ["hostname -I", "this machine's IP addresses"],
      ["ip -br a", "every interface, one line each"],
      ["ip addr show eth0", "full details of one interface"],
      ["ip route", "where packets go (default = the router)"],
      ["ip link", "is the cable connected (UP, LOWER_UP)?"],
      ["host NAME", "the address a name stands for"],
      ["ping -c 3 HOST", "can I reach it, and how fast?"],
      ["ss -tln", "TCP ports this machine listens on"],
      ["ss -tulpn", "TCP and UDP, with the program names"],
      ["nc -zv HOST PORT", "does that port accept connections?"],
      ["sudo ip link set eth0 down/up", "disconnect or reconnect an interface"],
    ],
    troubleshoot: [
      { error: "ping: NAME: Name or service not known", why: "The name couldn't be turned into an address: a typo, or the name is not in /etc/hosts or DNS.", fix: "Check the spelling, try the IP address instead, or add the name to /etc/hosts." },
      { error: "Destination Host Unreachable", why: "The address is on your network but no machine answers it. The board is off, unplugged, or has a different address.", fix: "On the board run ip -br a and compare. Check the cable or Wi-Fi." },
      { error: "ping: connect: Network is unreachable", why: "This machine has no route to that network: its own interface is down or it has no address.", fix: "ip -br a: is eth0 UP and does it have an address? Try sudo ip link set eth0 up." },
      { error: "Connection refused", why: "The machine answered, but no program listens on that port.", fix: "On the server run ss -tln and check the port. Is the server running? Is it the right port?" },
      { error: "bash: ifconfig: command not found", why: "ifconfig is the old tool and isn't installed on new systems.", fix: "Use ip addr (or ip -br a)." },
      { error: "RTNETLINK answers: Operation not permitted", why: "Changing network settings needs root.", fix: "Put sudo in front." },
    ],
    tasks: [
      { text: "On the PC, find your IP address.", hint: "hostname -I", done: (sh) => ran(sh, /^hostname\s+-I/) || ran(sh, /^ip\s+(-br\s+)?a(ddr)?\b/) },
      { text: "In the board's terminal, find the board's address with ip.", hint: "[board] ip -br a", done: (sh) => ran(sh.board, /^ip\s+(-\S+\s+)*a(ddr)?\b/) },
      { text: "From the PC, ping the board 3 times.", hint: "ping -c 3 embedded-lab", done: (sh) => ran(sh, /^ping\b.*(embedded-lab|192\.168\.1\.50)/) },
      { text: "On the board, show which ports it listens on.", hint: "[board] ss -tln", done: (sh) => ran(sh.board, /^ss\b.*l/) },
      { text: "From the PC, check that the board's ssh port is open with nc.", hint: "nc -zv embedded-lab 22", done: (sh) => sh.sys.net.tcpLog.some((t) => t.from === "192.168.1.10" && t.to === "192.168.1.50" && t.port === 22 && t.ok) },
      { text: "Ping an address where no machine is, and read the error.", hint: "ping -c 2 192.168.1.99", done: (sh) => runs(sh, /^ping\b.*192\.168\.1\.99/).length > 0 },
    ],
    mistakes: [
      "Mixing up \"Connection refused\" (machine is there, port is closed) with \"No route to host\" or \"Unreachable\" (machine can't be reached at all). They point to different fixes.",
      "Forgetting -c with ping and waiting forever. Press Ctrl+C to stop it.",
      "Trying to run a server on port 80 or 22 as a normal user: ports below 1024 need root.",
    ],
    interview: [
      { q: "What is the difference between an IP address and a port?", a: "The IP address picks the machine; the port picks the program on that machine. A connection is identified by four numbers: source IP and port, destination IP and port." },
      { q: "What does /24 mean in 192.168.1.50/24?", a: "The first 24 bits (192.168.1) are the network part, so every 192.168.1.x address is on the same local network and is reached directly. Anything else goes through the default gateway." },
      { q: "The board doesn't respond to your app. How do you debug it?", a: "From the bottom up. ip -br a on the board: does it have an address and is the link up? ping it from the PC: is it reachable? ss -tln on the board: is my program listening on the right port and address (0.0.0.0, not 127.0.0.1)? nc -zv from the PC: does the port accept connections? Then a firewall, then the application itself." },
      { q: "What is 127.0.0.1 and why does a server bound to it not work from another machine?", a: "It's the loopback address: packets to it never leave the machine. A server bound to 127.0.0.1 only accepts connections from the same machine. Bind to 0.0.0.0 (all addresses) to accept connections from the network." },
    ],
  },
  {
    slug: "tcp-udp",
    track: "Networking",
    machine: "pc",
    boardTerminal: true,
    title: "20. TCP vs UDP: reliable or fast",
    goal: "See what TCP adds on top of plain packets (a handshake, acknowledgements, resending, order), what UDP leaves out, and when an embedded product should use each.",
    why: "Every network program you write picks one of the two. Picking wrong means either a sluggish video stream (TCP waiting for a lost frame that's already too old) or a firmware update with missing bytes (UDP dropping a packet). It's also one of the most common embedded interview questions.",
    terms: [
      { term: "TCP", meaning: "Transmission Control Protocol. A connection that delivers every byte, in order, or tells you it failed. Like a phone call." },
      { term: "UDP", meaning: "User Datagram Protocol. Separate messages sent with no connection and no guarantee. Like sending postcards." },
      { term: "Three-way handshake", meaning: "How TCP opens a connection: SYN (may I?), SYN-ACK (yes, may I?), ACK (yes). Only then does data flow." },
      { term: "ACK", meaning: "Acknowledgement: \"I got everything up to here\". TCP resends whatever isn't acknowledged in time." },
      { term: "Retransmission", meaning: "Sending a packet again after a timeout because no ACK came back." },
      { term: "Datagram", meaning: "One UDP message. It arrives whole, or not at all." },
      { term: "netcat (nc)", meaning: "A tool that sends or receives raw TCP or UDP from the command line. Perfect for testing before you write C." },
      { term: "tcpdump", meaning: "Shows every packet that passes through an interface. Needs sudo." },
    ],
    concepts: [
      {
        title: "Watch the packets",
        sim: "tcpudp",
        body: [
          "The PC sends 5 messages to the board over a link that loses some packets. Press Send, first with TCP, then with UDP. Then move the loss slider and try \"New luck\".",
          "With TCP you'll see the handshake first, an ACK for every message, and every lost message sent again. The board always gets #1 to #5, in order, but it costs more packets and more time.",
          "With UDP each message is sent once. Lost ones are simply gone, and the PC never finds out. Tick \"out of order\" to see that UDP doesn't keep order either. In exchange there's no setup and no waiting.",
        ],
      },
      {
        title: "TCP and UDP side by side",
        body: [
          "Neither is better. TCP is for data that must be complete: files, commands, configuration, firmware updates, web pages. UDP is for data where the newest value matters more than every value: live audio and video, sensor streams sent many times a second, game positions, and discovery broadcasts.",
          "UDP is also simpler and lighter, which matters on tiny devices. Protocols built on it (like DNS, or QUIC for HTTP/3) add their own resending only where they need it.",
        ],
        table: [
          ["", "TCP", "UDP"],
          ["Connection", "yes: handshake first", "no: just send"],
          ["Delivery", "every byte, or an error", "maybe"],
          ["Order", "kept", "not kept"],
          ["Lost packet", "sent again automatically", "gone, nobody is told"],
          ["Message edges", "a stream of bytes: no edges", "each datagram arrives whole"],
          ["Overhead", "20-byte header, ACKs, setup", "8-byte header, nothing else"],
          ["Socket type in C", "SOCK_STREAM", "SOCK_DGRAM"],
          ["Used by", "ssh, HTTP, MQTT, file copies", "DNS, video/audio, sensor streams"],
        ],
      },
      {
        title: "TCP with netcat: a message from the PC to the board",
        body: [
          "nc -l PORT listens; nc HOST PORT connects. Whatever goes into one end comes out of the other. This is how you test a network path before writing any code.",
          "Do it with both terminals: start the listener on the board first, then send from the PC.",
        ],
        examples: [
          { title: "Step 1: the board listens on port 5000", on: "board", check: false, cmd: "echo 'got it, thanks' | nc -l 5000", out: "(waits)\nhello board", note: "nc waits for a connection. The text piped in (got it, thanks) is the board's answer. When the PC connects, its message appears here and nc exits." },
          { title: "Step 2: the PC connects and sends", check: false, cmd: "echo 'hello board' | nc embedded-lab 5000", out: "got it, thanks", note: "The PC's line went to the board, and the board's answer came back over the same connection. TCP is two-way." },
          { title: "Nobody listening: TCP tells you at once", cmd: "echo hi | nc embedded-lab 5000", out: "nc: connect to embedded-lab (192.168.1.50) port 5000 (tcp) failed: Connection refused", note: "The board answered the SYN with a reset (RST) because no program listens on 5000. With TCP the sender always finds out." },
          { title: "See your listener while it waits", on: "board", check: false, cmd: "ss -tlnp", out: "State   Recv-Q  Send-Q  Local Address:Port  Peer Address:Port  Process\nLISTEN  0       128     0.0.0.0:22          0.0.0.0:*\nLISTEN  0       128     0.0.0.0:5000        0.0.0.0:*          users:((\"nc\",pid=1203,fd=3))", note: "Run this in a moment when nc -l is waiting (Ctrl+C it afterwards). -p shows which program owns the port. ss shows the ssh server's program only to root." },
        ],
      },
      {
        title: "UDP with netcat: send and hope",
        body: [
          "Add -u for UDP. There's no connection: each line is sent as one datagram, whether anyone is listening or not.",
        ],
        examples: [
          { title: "Nobody listening: UDP doesn't care", cmd: "echo 'temp=24' | nc -u -w1 embedded-lab 6000\necho $?", out: "0", note: "No error, exit status 0, and the message is lost. This is the most important difference to remember: a UDP sender can't tell whether anyone received anything." },
          { title: "Step 1: the board listens for UDP", on: "board", check: false, cmd: "nc -lu 6000", out: "temp=24\ntemp=25", note: "Every datagram is printed as it arrives. Press Ctrl+C to stop." },
          { title: "Step 2: the PC sends two readings", check: false, cmd: "echo 'temp=24' | nc -u -w1 embedded-lab 6000\necho 'temp=25' | nc -u -w1 embedded-lab 6000", out: "", note: "Nothing is printed on the PC: UDP sends and forgets. -w1 makes nc quit after a second instead of waiting for a reply." },
          { title: "nc -z can't really check UDP", cmd: "nc -zvu embedded-lab 6000", out: "Connection to embedded-lab (192.168.1.50) 6000 port [udp/*] succeeded!", note: "It says \"succeeded\" even though nothing listens: without a handshake there's nothing to check. Never trust a UDP port scan." },
        ],
      },
      {
        title: "tcpdump: see the handshake for real",
        body: [
          "tcpdump prints every packet that passes an interface. It needs root, because it sees everyone's traffic. -n shows numbers instead of names, -t hides the timestamps, and a filter like \"port 5000\" keeps only the packets you care about.",
          "On the board you'd normally open a third window for this, because the listener and tcpdump both wait. Here, capture a refused connection: in the board's terminal start sudo tcpdump -n -t port 5000, then on the PC run nc -zv embedded-lab 5000, then press Ctrl+C in the board's terminal.",
        ],
        examples: [
          { title: "A refused connection, packet by packet", on: "board", check: false, cmd: "sudo tcpdump -n -t port 5000", out: "tcpdump: verbose output suppressed, use -v[v]... for full protocol decode\nlistening on eth0, link-type EN10MB (Ethernet), snapshot length 262144 bytes\nIP 192.168.1.10.43129 > 192.168.1.50.5000: Flags [S], seq 2000, win 64240, options [mss 1460], length 0\nIP 192.168.1.50.5000 > 192.168.1.10.43129: Flags [R.], seq 0, ack 2001, win 0, length 0\n^C\n2 packets captured\n2 packets received by filter\n0 packets dropped by kernel", note: "Flags [S] is the PC's SYN. Flags [R.] is the board's reset: \"nobody here\". That reset is what nc reports as Connection refused." },
          { title: "A full TCP conversation", on: "board", check: false, cmd: "sudo tcpdump -n -t port 5000", out: "IP 192.168.1.10.43136 > 192.168.1.50.5000: Flags [S], seq 3000, win 64240, options [mss 1460], length 0\nIP 192.168.1.50.5000 > 192.168.1.10.43136: Flags [S.], seq 3500, ack 3001, win 65160, options [mss 1460], length 0\nIP 192.168.1.10.43136 > 192.168.1.50.5000: Flags [.], ack 1, win 502, length 0\nIP 192.168.1.10.43136 > 192.168.1.50.5000: Flags [P.], seq 1:13, ack 1, win 502, length 12\nIP 192.168.1.50.5000 > 192.168.1.10.43136: Flags [.], ack 13, win 509, length 0\nIP 192.168.1.10.43136 > 192.168.1.50.5000: Flags [F.], seq 13, ack 1, win 502, length 0\nIP 192.168.1.50.5000 > 192.168.1.10.43136: Flags [F.], seq 1, ack 14, win 509, length 0\nIP 192.168.1.10.43136 > 192.168.1.50.5000: Flags [.], ack 2, win 502, length 0", note: "Captured with a third window: nc -l 5000 running on the board, and echo 'hello board' | nc embedded-lab 5000 on the PC. Lines 1–3 are the handshake (S, S., .). Line 4 [P.] carries the 12 bytes of data, line 5 acknowledges them, and the last three close the connection (F = FIN). 8 packets to send 12 bytes." },
          { title: "The same message over UDP", on: "board", check: false, cmd: "sudo tcpdump -n -t udp port 6000", out: "IP 192.168.1.10.43150 > 192.168.1.50.6000: UDP, length 8\nIP 192.168.1.50 > 192.168.1.10: ICMP 192.168.1.50 udp port 6000 unreachable, length 44", note: "One packet, no handshake. Because nothing listened, the board's kernel sent back an ICMP \"port unreachable\". nc ignored it: UDP programs usually never see it." },
          { title: "Without sudo", on: "board", cmd: "tcpdump -i eth0", out: "tcpdump: eth0: You don't have permission to perform this capture on that device\n(socket: Operation not permitted)\n(Watching all traffic needs root: put sudo in front.)", note: "Capturing packets would let any user read everyone's traffic, so it needs root." },
        ],
      },
    ],
    quickRef: [
      ["Command", "What it does"],
      ["nc -l 5000", "wait for one TCP connection on port 5000, print what arrives"],
      ["nc -lk 5000", "same, but keep listening after each client"],
      ["echo text | nc HOST 5000", "connect by TCP, send text, print the answer"],
      ["nc -lu 6000", "print every UDP datagram that arrives on 6000"],
      ["echo text | nc -u -w1 HOST 6000", "send one UDP datagram"],
      ["nc -zv HOST PORT", "is a TCP port open? (useless for UDP)"],
      ["sudo tcpdump -n port 5000", "show packets to or from port 5000"],
      ["sudo tcpdump -n -t udp", "only UDP, without timestamps"],
      ["Flags [S] [S.] [.]", "SYN, SYN-ACK, ACK: the handshake"],
      ["Flags [P.] [F.] [R.]", "data (push), close (FIN), reset (refused)"],
    ],
    troubleshoot: [
      { error: "nc: connect to … failed: Connection refused", why: "TCP: the machine is reachable, but no program listens on that port (or it listens on another one).", fix: "Start the listener first, and check its port with ss -tln on that machine." },
      { error: "nc: Address already in use", why: "Another program already listens on that port, maybe an nc from earlier that's still running.", fix: "ss -tlnp shows who has it. Stop that program (Ctrl+C) or pick another port." },
      { error: "nc: Permission denied", why: "Ports below 1024 need root.", fix: "Use a port above 1024, like 5000." },
      { error: "UDP: nothing arrives, no error anywhere", why: "That's UDP: the sender isn't told. The listener may be on another port, not running, or the packet was lost.", fix: "Run sudo tcpdump -n udp on the receiver to see whether packets arrive at all." },
      { error: "tcpdump: You don't have permission to perform this capture", why: "Packet capture needs root.", fix: "sudo tcpdump …" },
    ],
    tasks: [
      { text: "In the simulator above, send with TCP while some packets are lost, and watch TCP resend them.", hint: "Theory tab: choose TCP, keep packet loss above 0, press ▶ Send 5 messages", done: (sh) => did(sh, "tcpudp-tcp-recovered") },
      { text: "Now send with UDP and lose a packet.", hint: "Theory tab: choose UDP, press ▶ Send 5 messages (try 🎲 New luck if nothing is lost)", done: (sh) => did(sh, "tcpudp-udp-lost") },
      { text: "From the PC, send to port 5000 on the board while nothing listens, and read the error.", hint: "echo hi | nc embedded-lab 5000", done: (sh) => sh.sys.net.tcpLog.some((t) => t.from === "192.168.1.10" && t.port === 5000 && !t.ok) },
      { text: "Make the board listen on TCP port 5000, then send it a message from the PC.", hint: "[board] nc -l 5000   then   echo 'hello board' | nc embedded-lab 5000", done: (sh) => sh.sys.net.tcpLog.some((t) => t.from === "192.168.1.10" && t.to === "192.168.1.50" && t.port === 5000 && t.ok) },
      { text: "Make the board listen for UDP on port 6000 and send it a reading from the PC.", hint: "[board] nc -lu 6000   then   echo 'temp=24' | nc -u -w1 embedded-lab 6000", done: (sh) => sh.sys.net.udpLog.some((t) => t.port === 6000 && t.delivered) },
      { text: "On the board, capture the packets of a TCP connection with tcpdump (start it, connect from the PC, then Ctrl+C).", hint: "[board] sudo tcpdump -n -t port 5000   then   nc -zv embedded-lab 5000   then   press Ctrl+C in the board's terminal", done: (sh) => runs(sh.board, /^sudo\s+tcpdump\b/).length > 0 },
    ],
    mistakes: [
      "Starting the client before the server. With TCP you get Connection refused; with UDP the message is silently lost.",
      "Thinking UDP \"failed\" because nothing printed. A UDP sender never prints anything about delivery: check the receiver.",
      "Expecting TCP to keep message boundaries. TCP is a byte stream: two sends can arrive as one recv, or one send as two. Mark where messages end (a newline or a length).",
      "Using UDP for something that must arrive completely, such as a firmware file, without adding your own checks and resends.",
    ],
    interview: [
      { q: "Explain the TCP three-way handshake.", a: "The client sends SYN with its starting sequence number. The server answers SYN-ACK: its own sequence number, and an ACK of the client's. The client sends ACK. Both sides now know the other is there and agree on sequence numbers, so data can flow and be acknowledged." },
      { q: "When would you choose UDP over TCP on an embedded device?", a: "When fresh data matters more than complete data, or when it must be very light: live audio or video, frequent sensor readings where the next one replaces a lost one, broadcasts for discovery, or a tiny device with no room for a TCP stack. If every byte matters (commands, files, updates), use TCP or add acknowledgements on top of UDP." },
      { q: "How does TCP make delivery reliable?", a: "Every byte has a sequence number. The receiver acknowledges what it got. If an ACK doesn't arrive in time, the sender retransmits. The receiver puts segments back in order and drops duplicates. Flow control (the window) stops a fast sender from overrunning a slow receiver." },
      { q: "What does \"Connection refused\" tell you, compared with a timeout?", a: "Refused means the machine answered with a reset: it's reachable, but nothing listens on that port. A timeout means nothing answered at all: the machine is down, unreachable, or a firewall drops the packets." },
      { q: "Is TCP message-based?", a: "No. TCP is a byte stream. The receiver may get two messages in one recv() or half a message. The application must frame messages, for example with a newline or a length prefix. UDP keeps each datagram whole." },
    ],
  },
  {
    slug: "sockets-in-c",
    track: "Networking",
    machine: "pc",
    boardTerminal: true,
    title: "21. Sockets in C: a TCP server on the board",
    goal: "Read, build and run a real TCP server on the board and a client on the PC, then do the same with UDP, and recognise the classic socket bugs.",
    why: "nc is for testing; products use C. A board that reports sensor data, takes commands from an app, or receives updates does it through the socket calls in this lesson: socket, bind, listen, accept, connect, send and recv. Interviewers expect you to name them in order.",
    terms: [
      { term: "Socket", meaning: "A file descriptor for a network connection. You read and write it with recv/send, much like a file." },
      { term: "socket()", meaning: "Creates a socket. SOCK_STREAM gives TCP, SOCK_DGRAM gives UDP." },
      { term: "bind()", meaning: "Server side: attach the socket to a port (and address) on this machine." },
      { term: "listen()", meaning: "TCP server: start accepting connections; the number is how many may wait in the queue." },
      { term: "accept()", meaning: "TCP server: wait for one client and return a new socket just for it." },
      { term: "connect()", meaning: "TCP client: do the handshake with the server." },
      { term: "htons()", meaning: "Host To Network Short: turns a port number into network byte order (big-endian). Forgetting it is a classic bug." },
      { term: "struct sockaddr_in", meaning: "An IPv4 address plus port, the way the socket calls want it." },
    ],
    concepts: [
      {
        title: "The calls, in order",
        body: [
          "A TCP server and client are mirror images. The server prepares a socket and waits; the client connects to it. After that both sides just send and recv.",
          "UDP is shorter: no listen, no accept, no connect. The receiver binds and calls recvfrom; the sender calls sendto with the address every time.",
        ],
        table: [
          ["Step", "TCP server (board)", "TCP client (PC)", "UDP receiver", "UDP sender"],
          ["1", "socket(SOCK_STREAM)", "socket(SOCK_STREAM)", "socket(SOCK_DGRAM)", "socket(SOCK_DGRAM)"],
          ["2", "bind(port 5000)", "", "bind(port 6000)", ""],
          ["3", "listen(5)", "", "", ""],
          ["4", "accept() → new socket", "connect(board:5000)", "", ""],
          ["5", "recv / send", "send / recv", "recvfrom", "sendto(board:6000)"],
          ["6", "close(client), loop", "close", "loop", "close"],
        ],
      },
      {
        title: "The server, line by line",
        body: [
          "Open net/tcp_server.c on the board (cd net, then nano tcp_server.c). The comments number the steps from the table. Three details matter most:",
          "INADDR_ANY binds to every address the board has, so the PC can reach it. htons(PORT) puts the port in network byte order. accept() returns a new socket (client_fd) for this one client, while server_fd keeps listening for the next.",
          "SO_REUSEADDR lets you restart the server straight away. Without it, Linux keeps the port reserved for about a minute after the server stops (the TIME_WAIT state), and bind fails with \"Address already in use\".",
        ],
        examples: [
          { title: "Build the server on the board", on: "board", cmd: "cd net\ngcc -Wall -o tcp_server tcp_server.c\nls", out: "tcp_server*  tcp_server.c  udp_server.c", note: "No output from gcc means it worked (ls marks the new program with * because it can run). The board has its own gcc, so small programs can be built right there. For bigger projects you cross-compile on the PC (lesson 17)." },
          { title: "Run it", on: "board", check: false, cmd: "./tcp_server", out: "Listening on port 5000", note: "It's now blocked inside accept(), waiting for a client. Leave it running." },
          { title: "Check that it really listens", check: false, cmd: "nc -zv embedded-lab 5000", out: "Connection to embedded-lab (192.168.1.50) 5000 port [tcp/*] succeeded!", note: "Testing the port with nc before writing a client is a good habit: if this fails, the client would too." },
        ],
      },
      {
        title: "The client on the PC",
        body: [
          "net/tcp_client.c is on the PC. It fills in the server's address with inet_pton (text \"192.168.1.50\" to binary), connects, sends one message and prints the reply.",
          "connect() is where the handshake happens. If it fails, perror(\"connect\") prints the reason from errno, such as Connection refused.",
        ],
        examples: [
          { title: "Build it for the PC", cmd: "cd net\ngcc -Wall -o tcp_client tcp_client.c", out: "", note: "The client runs on the PC, so the PC's own gcc builds it." },
          { title: "Run it before the server is up", cmd: "cd net\ngcc -o tcp_client tcp_client.c\n./tcp_client", out: "Connecting to 192.168.1.50:5000\nconnect: Connection refused", note: "If you stopped the server (or never started it), connect() fails. Your code must handle this: check the return value of every socket call." },
          { title: "Run it while the server runs", check: false, cmd: "./tcp_client", out: "Connecting to 192.168.1.50:5000\nServer replied: OK from the board", note: "In the board's terminal the server prints Client connected: 192.168.1.10 and Received 17 bytes: Hello from the PC, then waits for the next client because of while (1)." },
        ],
      },
      {
        title: "The same with UDP",
        body: [
          "udp_server.c (on the board) and udp_client.c (on the PC) send three readings. Notice what's missing: no listen, accept or connect, and the client never learns whether anything arrived.",
        ],
        examples: [
          { title: "Build and start the receiver", on: "board", check: false, cmd: "cd net\ngcc -o udp_server udp_server.c\n./udp_server", out: "Waiting for UDP messages on port 6000\nFrom 192.168.1.10: temp=24.5\nFrom 192.168.1.10: temp=24.5\nFrom 192.168.1.10: temp=24.5", note: "The three lines appear when the PC sends. Ctrl+C stops it." },
          { title: "Send from the PC", cmd: "cd net\ngcc -o udp_client udp_client.c\n./udp_client", out: "Sent 1: temp=24.5\nSent 2: temp=24.5\nSent 3: temp=24.5", note: "This prints the same whether or not the board's receiver is running. sendto() succeeding only means the packet left the PC." },
        ],
      },
      {
        title: "Bugs every embedded developer meets",
        body: [
          "These four cause most \"my server doesn't work\" questions. Each has a clear sign once you know it.",
        ],
        examples: [
          { title: "Port still in use", on: "board", check: false, cmd: "./tcp_server", out: "bind: Address already in use", note: "Another copy is still running (maybe in another window), or the port is in TIME_WAIT and the code has no SO_REUSEADDR. ss -tlnp shows who has it." },
          { title: "Forgot htons()", on: "board", check: false, cmd: "sed -i 's/htons(PORT)/PORT/' tcp_server.c\ngcc -o tcp_server tcp_server.c\n./tcp_server", out: "Listening on port 5000", note: "It still says 5000, because printf prints the PORT macro. But from the PC, nc -zv embedded-lab 5000 is refused, while nc -zv embedded-lab 34835 succeeds. 5000 is 0x1388; stored without htons on a little-endian CPU (ARM and x86 both are), the bytes are swapped: 0x8813 = 34835. Put it back with sed -i 's/= PORT;/= htons(PORT);/' tcp_server.c and rebuild." },
          { title: "Bound to 127.0.0.1", check: false, cmd: "./tcp_client", out: "connect: Connection refused", note: "If the server binds to 127.0.0.1 (inet_pton(…\"127.0.0.1\"…) instead of INADDR_ANY), only programs on the board itself can connect. From the PC it looks as if nothing listens." },
          { title: "Port below 1024", on: "board", check: false, cmd: "./tcp_server", out: "bind: Permission denied", note: "With #define PORT 80 a normal user can't bind. Use a high port, or (on a product) give the program the CAP_NET_BIND_SERVICE capability instead of running it as root." },
        ],
      },
    ],
    quickRef: [
      ["Call", "Meaning"],
      ["socket(AF_INET, SOCK_STREAM, 0)", "a TCP socket (SOCK_DGRAM for UDP)"],
      ["addr.sin_port = htons(5000)", "port in network byte order"],
      ["addr.sin_addr.s_addr = INADDR_ANY", "server: accept on every address"],
      ["inet_pton(AF_INET, \"192.168.1.50\", &a.sin_addr)", "client: text address to binary"],
      ["bind(fd, &addr, sizeof addr)", "server: take the port"],
      ["listen(fd, 5)", "TCP server: start accepting, queue of 5"],
      ["cfd = accept(fd, &peer, &len)", "TCP server: wait for one client"],
      ["connect(fd, &addr, sizeof addr)", "TCP client: handshake"],
      ["send / recv", "TCP data (check the return value!)"],
      ["sendto / recvfrom", "UDP data, with the address each time"],
      ["setsockopt(… SO_REUSEADDR …)", "restart a server without waiting"],
      ["perror(\"bind\")", "print why the last call failed"],
    ],
    troubleshoot: [
      { error: "bind: Address already in use", why: "The port is taken by another program, or still in TIME_WAIT after the last run.", fix: "ss -tlnp to find it; stop it. Add SO_REUSEADDR to your server." },
      { error: "connect: Connection refused", why: "Nothing listens on that address and port: server not running, wrong port (htons!), or bound to 127.0.0.1.", fix: "On the board: ss -tln. Check the port number and that it shows 0.0.0.0." },
      { error: "bind: Permission denied", why: "Ports below 1024 need root.", fix: "Use a port above 1024." },
      { error: "Server shows garbage after the message", why: "recv() doesn't add a '\\0'. Printing buf with %s reads past the data.", fix: "buf[n] = '\\0'; after recv, and receive at most sizeof(buf) - 1 bytes." },
      { error: "Client hangs in connect() for a long time", why: "Packets are dropped (machine off, wrong address, firewall), so no reset comes back.", fix: "ping the server first. Set a timeout with SO_SNDTIMEO or a non-blocking connect." },
    ],
    tasks: [
      { text: "On the board, build the TCP server.", hint: "[board] cd net   then   [board] gcc -Wall -o tcp_server tcp_server.c", done: (sh) => !!sh.board.sys.find("/home/learner/net/tcp_server") },
      { text: "On the PC, build the TCP client.", hint: "cd net   then   gcc -Wall -o tcp_client tcp_client.c", done: (sh) => !!sh.sys.find("/home/learner/project/net/tcp_client") },
      { text: "Start the server on the board, then run the client on the PC and read the reply.", hint: "[board] ./tcp_server   then   ./tcp_client", done: (sh) => sh.sys.net.tcpLog.some((t) => t.from === "192.168.1.10" && t.to === "192.168.1.50" && t.port === 5000 && t.ok) && runs(sh, /tcp_client/).some((e) => e.status === 0) },
      { text: "Build and start the UDP receiver on the board, then send readings from the PC.", hint: "[board] gcc -o udp_server udp_server.c && ./udp_server   then   gcc -o udp_client udp_client.c && ./udp_client", done: (sh) => sh.sys.net.udpLog.filter((t) => t.port === 6000 && t.delivered).length >= 3 },
      { text: "Stop the board's TCP server (Ctrl+C), run the client again, and read the error.", hint: "press Ctrl+C in the board's terminal   then   ./tcp_client", done: (sh) => runs(sh, /tcp_client/).some((e) => e.status === 1) && sh.sys.net.tcpLog.some((t) => t.port === 5000 && t.ok) },
    ],
    mistakes: [
      "Not checking return values. Every socket call can fail; perror() tells you why.",
      "Forgetting htons() for the port (and ntohs() when reading one). The program builds fine and listens on the wrong port.",
      "Treating recv() as \"one message\". It returns however many bytes have arrived: maybe part of a message, maybe two.",
      "Using strlen() on received data without adding the '\\0' first.",
      "Closing server_fd instead of client_fd after each client: the server stops listening.",
    ],
    interview: [
      { q: "List the system calls a TCP server makes, in order.", a: "socket(), optionally setsockopt(SO_REUSEADDR), bind(), listen(), then a loop of accept(), recv()/send() on the returned socket, and close() of that socket. The client calls socket(), connect(), send()/recv(), close()." },
      { q: "Why do we need htons() and what happens without it?", a: "Network protocols send multi-byte numbers big-endian. ARM and x86 are little-endian, so the port must be converted. Without htons, port 5000 (0x1388) is stored as 0x8813 = 34835, and clients can't find the server." },
      { q: "What does accept() return and why is it a new socket?", a: "A new file descriptor connected to that one client. The original socket keeps listening, so the server can accept more clients (and give each its own socket, thread or process)." },
      { q: "How would a server handle several clients at once?", a: "A thread or process per client (simple, costs memory), or one thread with select/poll/epoll that waits on many sockets and serves whichever is ready. On small embedded systems poll or epoll is common." },
      { q: "What is TIME_WAIT and why does bind fail after a restart?", a: "After a TCP connection closes, the side that closed first keeps the address and port reserved for a while (twice the maximum packet lifetime) so late packets aren't mistaken for a new connection. SO_REUSEADDR allows binding the listening port anyway." },
    ],
    jetson: {
      notes: [
        "On the Jetson the server code is exactly the same. Build it on the Jetson with gcc (it has a full toolchain), and run the client on your PC with the Jetson's address from hostname -I.",
        "If your PC can't connect, check the Jetson's firewall: Ubuntu's ufw may block the port. sudo ufw status shows it; sudo ufw allow 5000/tcp opens it.",
      ],
      cmds: "hostname -I\ngcc -Wall -o tcp_server tcp_server.c\n./tcp_server\nsudo ufw allow 5000/tcp",
    },
  },
  {
    slug: "http-mqtt",
    track: "Networking",
    machine: "pc",
    boardTerminal: true,
    hardware: true,
    title: "22. HTTP and MQTT: a connected sensor",
    goal: "Serve and fetch data over HTTP, then build a small IoT system with MQTT: the board publishes its temperature, the PC watches it, and a message from the PC switches the board's LED.",
    why: "Raw sockets are the foundation, but products rarely invent their own protocol. Devices fetch updates and talk to cloud APIs over HTTP, and IoT devices report and take commands over MQTT. Knowing both, and when each fits, is expected for connected-product jobs.",
    terms: [
      { term: "HTTP", meaning: "The web's protocol, on top of TCP. The client sends a request (GET /temp.txt), the server sends a response (200 OK and the data)." },
      { term: "Status code", meaning: "The number in an HTTP response: 200 OK, 404 Not Found, 500 server error." },
      { term: "curl", meaning: "Command-line HTTP client: fetches a URL and prints the answer." },
      { term: "MQTT", meaning: "A light publish/subscribe protocol for IoT, on top of TCP, port 1883." },
      { term: "Broker", meaning: "The MQTT server that passes messages on. Devices never talk to each other directly. Here: mosquitto on the PC." },
      { term: "Topic", meaning: "The name a message is published under, like board/temp. Levels are separated by /." },
      { term: "Wildcards", meaning: "In a subscription, + matches one level (board/+/temp) and # matches everything below (board/#)." },
      { term: "Retained message", meaning: "A message the broker keeps and hands to anyone who subscribes later: the last known value." },
    ],
    concepts: [
      {
        title: "HTTP: ask and answer",
        body: [
          "HTTP is a request and a response over a TCP connection. The client names a path and a method (GET to read, POST to send), and the server answers with a status code, some headers and the body.",
          "Python ships a tiny web server that serves the files of the folder it runs in. On a board it's a quick way to share logs or readings while developing. Real products use a proper server, but the protocol is the same.",
        ],
        examples: [
          { title: "Fetch a page from the internet", cmd: "curl http://example.com/", out: "<!doctype html>\n<html><head><title>Example Domain</title></head>\n<body><h1>Example Domain</h1></body></html>", note: "The request went out through the router. curl prints only the body." },
          { title: "See the response headers too", cmd: "curl -i http://example.com/", out: "HTTP/1.0 200 OK\nServer: nginx\nDate: (now)\nContent-type: text/html\nContent-Length: 115\n\n<!doctype html>\n<html><head><title>Example Domain</title></head>\n<body><h1>Example Domain</h1></body></html>", check: false, note: "-i adds the status line and headers. 200 OK means success; Content-Length is the size of the body in bytes." },
          { title: "Step 1: the board serves its files", on: "board", check: false, cmd: "cat /sys/class/thermal/thermal_zone0/temp > temp.txt\npython3 -m http.server 8000", out: "Serving HTTP on 0.0.0.0 port 8000 (http://0.0.0.0:8000/) ...\n192.168.1.10 - - [19/Dec/2026 22:41:07] \"GET /temp.txt HTTP/1.1\" 200 -", note: "The temperature file is in millidegrees: 46250 means 46.25 °C. The server logs one line for every request: who asked, what, and the status." },
          { title: "Step 2: the PC reads the board's temperature", check: false, cmd: "curl http://embedded-lab:8000/temp.txt", out: "46250", note: "Any program that speaks HTTP (a browser, a phone app, a script) can now read the board." },
          { title: "A file that isn't there", check: false, cmd: "curl -i http://embedded-lab:8000/nothere", out: "HTTP/1.0 404 Not Found\nServer: SimpleHTTP/0.6 Python/3.12.3\n…\n<h1>Error response</h1>\n<p>Error code: 404</p>\n<p>Message: File not found.</p>", note: "The connection worked; the server just has no such file. Don't confuse an HTTP error (the server answered) with a connection error." },
          { title: "No server running", cmd: "curl http://embedded-lab:8000/temp.txt", out: "curl: (7) Failed to connect to embedded-lab port 8000 after 1 ms: Couldn't connect to server", note: "Error 7 is curl's way of saying Connection refused: nothing listens on port 8000." },
          { title: "Check it in a script", file: { name: "check-web.sh", text: "#!/bin/bash\n# curl -f fails (exit 22) on HTTP errors; exit 7 means no server.\ncurl -sf http://embedded-lab:8000/temp.txt > /dev/null\ncase $? in\n  0)  echo \"server OK\" ;;\n  7)  echo \"server not running\" ;;\n  22) echo \"server answered with an error\" ;;\n  *)  echo \"other problem\" ;;\nesac\n" }, cmd: "./check-web.sh", out: "server not running", note: "-s hides progress output, -f turns HTTP errors into a failing exit status. Health checks in deployment scripts look like this." },
        ],
      },
      {
        title: "MQTT: publish and subscribe",
        body: [
          "With HTTP the client has to ask. With MQTT, devices publish messages to topics on a broker, and anyone subscribed to a topic receives them as they come. Nobody needs to know anybody else's address, only the broker's.",
          "That fits IoT well: a sensor publishes board/temp every few seconds; a dashboard, a logger and a phone app all subscribe; and the board subscribes to board/led/set to receive commands. The connection to the broker stays open, so messages arrive in both directions even when the board is behind a router.",
          "In this lesson the broker (mosquitto) runs on the PC, at dev-pc port 1883. mosquitto_pub publishes one message; mosquitto_sub subscribes and prints what arrives until you press Ctrl+C.",
        ],
        table: [
          ["", "HTTP", "MQTT"],
          ["Style", "request → response", "publish → many subscribers"],
          ["Who starts", "the client asks every time", "messages are pushed as they happen"],
          ["Addressing", "the server's URL", "a topic on the broker"],
          ["Connection", "short, one per request (often)", "long-lived, to the broker"],
          ["Good for", "APIs, files, updates, web pages", "telemetry, commands, many small devices"],
        ],
        examples: [
          { title: "Step 1: the PC subscribes to everything from the board", check: false, cmd: "mosquitto_sub -h dev-pc -t 'board/#' -v", out: "board/temp 46.2\nboard/status online", note: "# matches every topic under board/. -v prints the topic before each message. It keeps waiting until Ctrl+C." },
          { title: "Step 2: the board publishes", on: "board", check: false, cmd: "mosquitto_pub -h dev-pc -t board/temp -m 46.2\nmosquitto_pub -h dev-pc -t board/status -m online", out: "", note: "mosquitto_pub prints nothing when it works. The messages appear at once in the PC's terminal." },
          { title: "Forgot -h: the broker isn't on the board", on: "board", cmd: "mosquitto_pub -t board/temp -m 46.2", out: "Error: Connection refused\n(No broker runs on this machine. Add -h with the broker's name, for example -h dev-pc.)", note: "Without -h the clients use localhost. The board has no broker, so the connection is refused." },
          { title: "Missing message", on: "board", cmd: "mosquitto_pub -h dev-pc -t board/temp", out: "Error: Both topic and message must be supplied.\nUse 'mosquitto_pub --help' to see usage.", note: "-t names the topic, -m is the message text." },
          { title: "Wait for exactly one message", file: { name: "last-temp.sh", text: "#!/bin/bash\n# Publish a reading as retained, then read it back once.\nmosquitto_pub -h dev-pc -t board/temp -m 47.0 -r\nmosquitto_sub -h dev-pc -t board/temp -C 1\n" }, on: "board", cmd: "./last-temp.sh", out: "47.0", note: "-r asks the broker to keep the message. A subscriber that joins later gets it at once, so -C 1 (stop after one message) returns immediately. Retained messages are how a new dashboard shows the last value without waiting." },
        ],
      },
      {
        title: "Topic wildcards",
        body: [
          "Design topics like a folder path, from general to specific: building/room/device/measurement. Subscribers then pick what they need with + (one level) and # (all levels below, only at the end).",
        ],
        table: [
          ["Subscription", "board/temp", "board/led/set", "lab2/board/temp"],
          ["board/temp", "✓", "", ""],
          ["board/#", "✓", "✓", ""],
          ["board/+", "✓", "", ""],
          ["board/+/set", "", "✓", ""],
          ["+/board/temp", "", "", "✓"],
          ["#", "✓", "✓", "✓"],
        ],
      },
      {
        title: "Project: a connected board",
        body: [
          "Put it together. The board publishes its CPU temperature every 2 seconds. The PC watches it. Then the board waits for commands on board/led/set, and the PC switches the LED on and off from across the network.",
          "Both scripts are in the examples below; Try it puts them on the board. For the LED you need GPIO 17 exported as an output first (lesson 6).",
        ],
        examples: [
          { title: "The temperature publisher (board)", on: "board", check: false, file: { name: "publish-temp.sh", text: "#!/bin/bash\n# Publish the CPU temperature in °C every 2 seconds. Ctrl+C stops it.\nwhile true; do\n  milli=$(cat /sys/class/thermal/thermal_zone0/temp)\n  temp=\"$((milli / 1000)).$(( (milli % 1000) / 100 ))\"\n  mosquitto_pub -h dev-pc -t board/temp -m \"$temp\" -r\n  echo \"published $temp\"\n  sleep 2\ndone\n" }, cmd: "./publish-temp.sh", out: "published 46.2\npublished 46.5\npublished 46.7", note: "46250 millidegrees becomes 46.2. On the PC, mosquitto_sub -h dev-pc -t board/temp shows each value as it's published." },
          { title: "The LED controller (board)", on: "board", check: false, file: { name: "led-control.sh", text: "#!/bin/bash\n# Switch the LED on GPIO 17 when a message arrives on board/led/set.\nLED=/sys/class/gpio/gpio17\n[ -d $LED ] || echo 17 > /sys/class/gpio/export\necho out > $LED/direction\necho \"waiting for commands on board/led/set\"\nwhile true; do\n  cmd=$(mosquitto_sub -h dev-pc -t board/led/set -C 1)\n  case \"$cmd\" in\n    on)  echo 1 > $LED/value ;;\n    off) echo 0 > $LED/value ;;\n    *)   echo \"unknown command: $cmd\"; continue ;;\n  esac\n  mosquitto_pub -h dev-pc -t board/led/state -m \"$cmd\" -r\n  echo \"LED $cmd\"\ndone\n" }, cmd: "./led-control.sh", out: "waiting for commands on board/led/set\nLED on\nLED off", note: "mosquitto_sub -C 1 waits for one command and exits, so the loop handles each command and then waits again. After switching, it publishes the new state, so the PC can confirm it worked." },
          { title: "Control it from the PC", check: false, cmd: "mosquitto_pub -h dev-pc -t board/led/set -m on\nmosquitto_sub -h dev-pc -t board/led/state -C 1", out: "on", note: "Watch the LED in the panel light up. The second line reads the retained state the board published back." },
        ],
      },
    ],
    quickRef: [
      ["Command", "What it does"],
      ["curl URL", "fetch a URL, print the body"],
      ["curl -i URL", "also show status and headers"],
      ["curl -sf URL", "quiet, and fail on HTTP errors (for scripts)"],
      ["curl -o file URL", "save the body to a file"],
      ["python3 -m http.server 8000", "serve this folder's files on port 8000"],
      ["mosquitto_sub -h B -t T -v", "print every message on topic T (with topics)"],
      ["mosquitto_sub -h B -t 'a/#'", "everything below a/"],
      ["mosquitto_sub … -C 1", "stop after one message"],
      ["mosquitto_pub -h B -t T -m M", "publish message M on topic T"],
      ["mosquitto_pub … -r", "retained: the broker keeps it for later subscribers"],
    ],
    troubleshoot: [
      { error: "curl: (7) Failed to connect … Couldn't connect to server", why: "Nothing listens on that host and port.", fix: "Start the server; check the port with ss -tln on that machine." },
      { error: "curl: (6) Could not resolve host", why: "Unknown name: typo or missing DNS / /etc/hosts entry.", fix: "Check the spelling or use the IP address." },
      { error: "HTTP/1.0 404 Not Found", why: "The server works, but that path doesn't exist (python serves files from the folder it was started in).", fix: "Check the path and the folder the server runs in." },
      { error: "Error: Connection refused (mosquitto)", why: "No broker on that host. Without -h it tries localhost.", fix: "Add -h dev-pc (wherever the broker runs)." },
      { error: "Subscriber prints nothing", why: "Topic mismatch: topics are case-sensitive and must match exactly, or the wildcard is wrong.", fix: "Subscribe to # with -v to see every topic that is really published." },
      { error: "OSError: [Errno 98] Address already in use", why: "Another server (maybe an earlier one) already has the port.", fix: "Stop it with Ctrl+C, or use another port." },
    ],
    tasks: [
      { text: "On the board, save the temperature to temp.txt and start a web server on port 8000.", hint: "[board] cat /sys/class/thermal/thermal_zone0/temp > temp.txt   then   [board] python3 -m http.server 8000", done: (sh) => runs(sh.board, /python3\s+-m\s+http\.server/).length > 0 || sh.sys.net.listeners.some((l) => l.prog === "python3") },
      { text: "From the PC, fetch temp.txt from the board with curl.", hint: "curl http://embedded-lab:8000/temp.txt", done: (sh) => runs(sh, /^curl\b.*embedded-lab:8000/).some((e) => e.status === 0 && /\d/.test(e.out)) },
      { text: "Stop the web server (Ctrl+C in the board's terminal). On the PC, subscribe to everything under board/.", hint: "mosquitto_sub -h dev-pc -t 'board/#' -v", done: (sh) => runs(sh, /^mosquitto_sub\b/).length > 0 || sh.sys.procs.some((p) => p.cmd.startsWith("mosquitto_sub")) },
      { text: "From the board, publish a temperature to board/temp and see it arrive on the PC.", hint: "[board] mosquitto_pub -h dev-pc -t board/temp -m 46.2", done: (sh) => sh.sys.net.mqttLog.some((m) => m.from === "embedded-lab" && m.topic === "board/temp") },
      { text: "Project: run led-control.sh on the board (Try it in the last section), then switch the LED on from the PC.", hint: "Theory tab → Project → The LED controller → Try it   then   mosquitto_pub -h dev-pc -t board/led/set -m on", done: (sh) => sh.sys.net.mqttLog.some((m) => m.topic === "board/led/state" && m.msg === "on") },
    ],
    mistakes: [
      "Leaving out -h, so the client looks for a broker on its own machine.",
      "Topics that don't match: Board/Temp and board/temp are different topics.",
      "Using # in the middle of a filter (board/#/temp is not allowed); # only goes at the end.",
      "Treating an HTTP 404 or 500 as a network failure. The network worked; read the status code.",
      "Publishing to a public test broker with real device data: anyone can subscribe to it.",
    ],
    interview: [
      { q: "Why is MQTT popular for IoT?", a: "It's small (a 2-byte header), runs over one long-lived TCP connection that the device opens (so it works behind NAT and firewalls), and decouples devices: publishers and subscribers only know the broker and the topic. It has QoS levels, retained messages and a last-will message for when a device drops off." },
      { q: "What are MQTT QoS 0, 1 and 2?", a: "0: at most once, fire and forget. 1: at least once, the broker acknowledges and the sender retries, so duplicates are possible. 2: exactly once, with a four-step handshake: the slowest, used rarely." },
      { q: "HTTP or MQTT for a device that sends a reading every second and must take commands?", a: "MQTT: one open connection carries frequent small messages with little overhead, and commands are pushed to the device immediately. With HTTP the device would have to keep polling the server for commands." },
      { q: "What happens in an HTTP GET, end to end?", a: "The name is resolved to an IP address, a TCP connection is made to port 80 (or 443 with TLS on top), the client sends \"GET /path HTTP/1.1\" with headers, the server replies with a status line, headers and a body, and the connection is closed or kept for more requests." },
    ],
  },
  {
    slug: "git-ci",
    track: "Professional workflow",
    machine: "pc",
    title: "23. Git and CI/CD for embedded",
    goal: "Keep your firmware in git (commit, see what changed, branch, merge, push), then add a CI workflow that builds and tests it on every push, and see it catch a broken build.",
    why: "Every company keeps code in git and almost every team builds it automatically on each push. You'll be asked how you version and test your code, and on day one at a job you'll clone, branch, commit and open a pull request. For embedded, CI also cross-compiles the firmware for the board and can flash a real test board (hardware-in-the-loop).",
    terms: [
      { term: "Repository (repo)", meaning: "A project folder whose whole history git keeps, in a hidden .git folder." },
      { term: "Commit", meaning: "A saved snapshot of the project with a message, an author and an ID (hash) like 3a9f2c1." },
      { term: "Staging (git add)", meaning: "Choosing which changes go into the next commit." },
      { term: "Branch", meaning: "A separate line of work. You try a change on a branch, and merge it into main when it works." },
      { term: "Remote / push", meaning: "A copy of the repo on a server such as GitHub. git push sends your commits there." },
      { term: "CI (Continuous Integration)", meaning: "A server builds and tests the code automatically on every push, so a broken change is caught in minutes." },
      { term: "CD (Continuous Delivery)", meaning: "When CI passes, the result (the firmware) is packaged and published automatically, ready to install." },
      { term: "Workflow", meaning: "GitHub Actions' recipe for CI: a YAML file in .github/workflows/ listing the steps to run." },
      { term: "HIL (hardware-in-the-loop)", meaning: "CI that flashes the firmware onto a real board on a test bench and checks how it behaves." },
    ],
    concepts: [
      {
        title: "Your first repository",
        body: [
          "git keeps snapshots of a folder. You work as usual, then tell git which changes to save (git add) and save them with a message (git commit). The three places to keep in mind: your files (the working tree), the staging area (what the next commit will contain), and the history (commits).",
          "git needs to know who you are before the first commit. You set that once per computer.",
        ],
        table: [
          ["Where", "What it holds", "Moves there with"],
          ["Working tree", "the files as you edit them", "(you edit)"],
          ["Staging area", "the changes chosen for the next commit", "git add file"],
          ["History", "saved commits", "git commit -m \"message\""],
        ],
        examples: [
          { title: "Make the project a repository", cmd: "git init\ngit status", out: "Initialized empty Git repository in /home/learner/project/.git/\nOn branch main\n\nNo commits yet\n\nUntracked files:\n  (use \"git add <file>...\" to include in what will be committed)\n\tMakefile\n\tREADME.txt\n\thello.c\n\tled.c\n\tnet/\n\nnothing added to commit but untracked files present (use \"git add\" to track)", note: "git init creates the hidden .git folder. git status is the command you'll type most: it tells you what changed and what to do next." },
          { title: "Commit without a name", cmd: "git init\ngit add .\ngit commit -m 'First version'", out: "Initialized empty Git repository in /home/learner/project/.git/\nAuthor identity unknown\n\n*** Please tell me who you are.\n\nRun\n\n  git config --global user.email \"you@example.com\"\n  git config --global user.name \"Your Name\"\n\nto set your account's default identity.\nfatal: unable to auto-detect email address (got 'learner@dev-pc.(none)')", note: "git refuses to commit until it knows the author. Every commit records who made it." },
          { title: "Tell git who you are, then commit", cmd: "git init\ngit config --global user.name 'Learner'\ngit config --global user.email learner@example.com\ngit add .\ngit commit -m 'First version'\ngit log --oneline", out: "Initialized empty Git repository in /home/learner/project/.git/\n[main (root-commit) 8cdf5ea] First version\n 6 files changed, 143 insertions(+)\n create mode 100644 Makefile\n create mode 100644 README.txt\n create mode 100644 hello.c\n create mode 100644 led.c\n create mode 100644 net/tcp_client.c\n create mode 100644 net/udp_client.c\n8cdf5ea (HEAD -> main) First version", note: "git add . stages everything. The commit gets a short ID (the hash). git log --oneline lists commits, newest first; HEAD -> main means you are on branch main." },
        ],
      },
      {
        title: "See what changed, and undo it",
        body: [
          "Before every commit, look at what you're about to save. git status lists the files; git diff shows the lines: - for removed, + for added.",
          "If you don't like a change, git restore puts the file back the way it was in the last commit.",
        ],
        examples: [
          { title: "Change a line and look at it", cmd: "git init\ngit config --global user.name 'Learner'\ngit config --global user.email learner@example.com\ngit add . && git commit -qm 'First version'\nsed -i 's/#define BLINKS   3/#define BLINKS   5/' led.c\ngit status -s\ngit diff", out: "Initialized empty Git repository in /home/learner/project/.git/\n M led.c\ndiff --git a/led.c b/led.c\n--- a/led.c\n+++ b/led.c\n@@ -4,7 +4,7 @@\n #include <gpiod.h>\n \n #define LED_LINE 17\n-#define BLINKS   3\n+#define BLINKS   5\n \n int main(void)\n {", note: "M means modified. The @@ line says where in the file the change is: from line 4, 7 lines shown. One line was removed (-) and one added (+)." },
          { title: "Commit it with a clear message", cmd: "git init\ngit config --global user.name 'Learner'\ngit config --global user.email learner@example.com\ngit add . && git commit -qm 'First version'\nsed -i 's/#define BLINKS   3/#define BLINKS   5/' led.c\ngit commit -am 'Blink 5 times instead of 3'\ngit log --oneline", out: "Initialized empty Git repository in /home/learner/project/.git/\n[main 895d023] Blink 5 times instead of 3\n 1 file changed, 1 insertion(+), 1 deletion(-)\n895d023 (HEAD -> main) Blink 5 times instead of 3\n8cdf5ea First version", note: "-a stages every file git already tracks, so you can skip git add for changes to existing files. Write messages that say what and why: \"Blink 5 times instead of 3\", not \"update\"." },
          { title: "Throw a change away", cmd: "git init\ngit config --global user.name 'Learner'\ngit config --global user.email learner@example.com\ngit add . && git commit -qm 'First version'\necho 'oops' >> led.c\ngit status -s\ngit restore led.c\ngit status -s\necho \"clean again\"", out: "Initialized empty Git repository in /home/learner/project/.git/\n M led.c\nclean again", note: "git restore copies the last committed version back. The extra line is gone. (Careful: changes you never committed can't be recovered.)" },
        ],
      },
      {
        title: "Don't commit build outputs: .gitignore",
        body: [
          "Commit the source, not what the compiler makes from it. Binaries change every build, are large, and can always be rebuilt. List them in a .gitignore file, and git stops offering them.",
        ],
        examples: [
          { title: "Built programs show up as untracked", cmd: "git init\ngit config --global user.name 'Learner'\ngit config --global user.email learner@example.com\ngit add . && git commit -qm 'First version'\nmake CROSS_COMPILE=aarch64-linux-gnu-\ngit status -s", out: "Initialized empty Git repository in /home/learner/project/.git/\naarch64-linux-gnu-gcc -Wall -O2 -o hello hello.c\naarch64-linux-gnu-gcc -Wall -O2 -o led led.c -lgpiod\n?? hello\n?? led", note: "?? means untracked: git sees new files it doesn't keep yet. You don't want hello and led in the history." },
          { title: "Ignore them", cmd: "git init\ngit config --global user.name 'Learner'\ngit config --global user.email learner@example.com\ngit add . && git commit -qm 'First version'\nmake CROSS_COMPILE=aarch64-linux-gnu-\nprintf 'hello\\nled\\n*.o\\n' > .gitignore\ngit status -s", out: "Initialized empty Git repository in /home/learner/project/.git/\naarch64-linux-gnu-gcc -Wall -O2 -o hello hello.c\naarch64-linux-gnu-gcc -Wall -O2 -o led led.c -lgpiod\n?? .gitignore", note: "Now only .gitignore itself is new; commit it. *.o ignores every object file, a pattern you'll see in every C project." },
        ],
      },
      {
        title: "Branches: try a change safely",
        body: [
          "main should always build and work. For a new feature or a risky fix, make a branch, commit there, and merge it into main when it's ready. In a team, the merge usually happens through a pull request that a colleague reviews and CI checks first.",
        ],
        examples: [
          { title: "Branch, change, merge", cmd: "git init\ngit config --global user.name 'Learner'\ngit config --global user.email learner@example.com\ngit add . && git commit -qm 'First version'\ngit switch -c faster-blink\nsed -i 's/sleep(1)/usleep(200000)/g' led.c\ngit commit -qam 'Blink five times faster'\ngit switch main\ngrep -c 'usleep' led.c\ngit merge faster-blink\ngrep -c 'usleep' led.c", out: "Initialized empty Git repository in /home/learner/project/.git/\nSwitched to a new branch 'faster-blink'\nSwitched to branch 'main'\n0\nUpdating 8cdf5ea..6acddc5\nFast-forward\n led.c | 4 ++--\n 1 file changed, 2 insertions(+), 2 deletions(-)\n2", note: "On main the change isn't there yet (0 lines contain usleep). After the merge it is (2). \"Fast-forward\" means main had no new commits of its own, so git just moved main forward." },
          { title: "Which branch am I on?", cmd: "git init\ngit config --global user.name 'Learner'\ngit config --global user.email learner@example.com\ngit add . && git commit -qm 'First version'\ngit branch fix-uart\ngit branch", out: "Initialized empty Git repository in /home/learner/project/.git/\n  fix-uart\n* main", note: "* marks the current branch. git branch NAME creates a branch without switching to it; git switch -c NAME creates and switches." },
        ],
      },
      {
        title: "Push to GitHub",
        body: [
          "A remote is the copy of your repository on a server. On GitHub you create an empty repository, then connect it once with git remote add origin URL. After that, git push sends your commits.",
        ],
        examples: [
          { title: "Push without a remote", cmd: "git init\ngit config --global user.name 'Learner'\ngit config --global user.email learner@example.com\ngit add . && git commit -qm 'First version'\ngit push", out: "Initialized empty Git repository in /home/learner/project/.git/\nfatal: No configured push destination.\nEither specify the URL from the command-line or configure a remote repository using\n\n    git remote add <name> <url>\n\nand then push using the remote name\n\n    git push <name>", note: "git doesn't know where to send it yet." },
          { title: "Connect and push", cmd: "git init\ngit config --global user.name 'Learner'\ngit config --global user.email learner@example.com\ngit add . && git commit -qm 'First version'\ngit remote add origin git@github.com:learner/blink.git\ngit push -u origin main", out: "Initialized empty Git repository in /home/learner/project/.git/\nEnumerating objects: 3, done.\nCounting objects: 100% (3/3), done.\nWriting objects: 100% (3/3), 1.2 KiB | 1.2 MiB/s, done.\nTotal 3 (delta 0), reused 0 (delta 0)\nTo github.com:learner/blink.git\n * [new branch]      main -> main\nbranch 'main' set up to track 'origin/main'.", note: "-u remembers origin/main as the place this branch goes, so next time plain git push is enough." },
        ],
      },
      {
        title: "CI: build and test on every push",
        body: [
          "With GitHub Actions, a YAML file in .github/workflows/ describes what to do on every push. GitHub starts a fresh Linux machine (a runner), checks out your commit, and runs your steps one by one. If any step fails, the run fails and you get a red X on the commit. A failing build can't sneak into main unnoticed.",
          "For embedded, the typical steps are: install the cross compiler, build the firmware for the board, run unit tests on the PC, check the size of the binary, and upload the firmware as a downloadable artifact (that last part is the CD: delivery). Bigger teams add a hardware-in-the-loop job that flashes a real board and runs tests on it.",
          "YAML is strict about indentation: use spaces, never tabs. Each step starts with \"- \". A step either uses a ready-made action (uses:) or runs shell commands (run:).",
        ],
        table: [
          ["Line in ci.yml", "Meaning"],
          ["on: [push]", "start a run on every push"],
          ["runs-on: ubuntu-24.04", "the runner machine"],
          ["uses: actions/checkout@v4", "copy the pushed commit onto the runner"],
          ["run: make CROSS_COMPILE=…", "a shell command; a non-zero exit status fails the step"],
          ["uses: actions/upload-artifact@v4", "keep the built firmware for download (CD)"],
        ],
        examples: [
          { title: "A test script CI can run", file: { name: "test.sh", text: "#!/bin/bash\n# Quick checks that run on every push.\ngcc -o hello_test hello.c\nout=$(./hello_test)\nif [[ \"$out\" == *\"Hello from C\"* ]]; then\n  echo \"PASS: hello prints its greeting\"\nelse\n  echo \"FAIL: hello printed: $out\"\n  exit 1\nfi\n" }, cmd: "./test.sh\necho \"exit status: $?\"", out: "PASS: hello prints its greeting\nexit status: 0", note: "CI only understands exit statuses: 0 passes, anything else fails. Test scripts print what they check and exit 1 on a failure." },
          { title: "The CI result", check: false, cmd: "git push\ngh run watch", out: "✓ main Build firmware · 7000001\nTriggered via push · commit 4f1c2aa \"Add CI\"\n\n✓ Set up job\n✓ Run actions/checkout@v4\n✓ Install the ARM cross compiler\n✓ Build for the board\n✓ Check they are ARM programs\n✓ Run the tests\n✓ Run actions/upload-artifact@v4\n\n✓ Run completed successfully", note: "gh is GitHub's command-line tool. gh run watch follows the newest run until it finishes; gh run list shows earlier ones." },
          { title: "CI catches a broken build", check: false, cmd: "sed -i 's/gpiod_line_release(led);/gpiod_line_release(led)/' led.c\ngit commit -qam 'Tidy up'\ngit push\ngh run watch", out: "X main Build firmware · 7000014\n…\n✓ Install the ARM cross compiler\nX Build for the board\n- Check they are ARM programs\n- Run the tests\n- Run actions/upload-artifact@v4\n\nBuild for the board\n  + make CROSS_COMPILE=aarch64-linux-gnu-\n  led.c:29:28: error: expected ';' before 'gpiod_chip_close'\n  make: *** [Makefile:13: led] Error 1\n  Error: Process completed with exit code 2.\n\nX Run failed", note: "A missing semicolon in led.c. The build step fails, the later steps are skipped (-), and the log shows the exact compiler error. Fix it, commit, push, and the next run goes green." },
        ],
      },
    ],
    quickRef: [
      ["Command", "What it does"],
      ["git init", "make this folder a repository"],
      ["git config --global user.name/user.email", "who you are (once per computer)"],
      ["git status / git status -s", "what changed (long / short)"],
      ["git add FILE / git add .", "stage changes for the next commit"],
      ["git commit -m \"msg\"", "save a snapshot (-am: also stage tracked files)"],
      ["git log --oneline", "history, one line per commit"],
      ["git diff / git diff --staged", "line changes not yet staged / staged"],
      ["git restore FILE", "throw away changes to a file"],
      ["git switch -c NAME", "make a branch and switch to it"],
      ["git merge NAME", "bring a branch's commits into this one"],
      ["git remote add origin URL", "connect to GitHub (once)"],
      ["git push -u origin main", "send commits (later just git push)"],
      [".github/workflows/ci.yml", "the CI recipe GitHub runs on every push"],
      ["gh run watch / gh run list", "follow the CI run / list runs"],
    ],
    troubleshoot: [
      { error: "fatal: not a git repository", why: "You're in a folder that isn't (inside) a repository.", fix: "cd into the project, or run git init there." },
      { error: "Author identity unknown … Please tell me who you are", why: "git doesn't know your name and email yet.", fix: "git config --global user.name \"Your Name\" and git config --global user.email you@example.com." },
      { error: "nothing added to commit but untracked files present", why: "New files aren't tracked until you add them; commit -a only covers tracked files.", fix: "git add the files (or add them to .gitignore if they're build outputs)." },
      { error: "fatal: No configured push destination", why: "The repository has no remote yet.", fix: "git remote add origin URL, then git push -u origin main." },
      { error: "The current branch … has no upstream branch", why: "First push of this branch: git doesn't know where it goes.", fix: "git push -u origin BRANCH (once)." },
      { error: "Your local changes … would be overwritten by checkout", why: "You have uncommitted changes and the other branch changes the same files.", fix: "Commit them first (or git stash on a real git)." },
      { error: "CI: Error: Process completed with exit code 2", why: "A command in that step failed. The lines above it say which and why.", fix: "Read the step's log (gh run view --log), fix it locally, run the same command on your PC, push again." },
    ],
    tasks: [
      { text: "Make ~/project a repository and tell git your name and email.", hint: "git init   then   git config --global user.name 'Learner'   then   git config --global user.email learner@example.com", done: (sh) => !!repoAt(sh.sys, "/home/learner/project") && ran(sh, /^git\s+config\s+--global\s+user\.email\s+\S/) },
      { text: "Build the programs, ignore them with a .gitignore, and commit everything else.", hint: "make CROSS_COMPILE=aarch64-linux-gnu-   then   printf 'hello\\nled\\nhello_test\\n' > .gitignore   then   git add .   then   git commit -m 'First version'", done: (sh) => committed(sh.sys, "/home/learner/project", "main", ".gitignore") !== null && committed(sh.sys, "/home/learner/project", "main", "led") === null },
      { text: "On a new branch blink-5, set BLINKS to 5 in led.c and commit it. Then merge it into main.", hint: "git switch -c blink-5   then   sed -i 's/#define BLINKS   3/#define BLINKS   5/' led.c   then   git commit -am 'Blink 5 times'   then   git switch main   then   git merge blink-5", done: (sh) => /#define\s+BLINKS\s+5/.test(committed(sh.sys, "/home/learner/project", "main", "led.c") ?? "") },
      {
        text: "Write test.sh (the test CI will run), make it executable and run it: it should print PASS.",
        hint: "nano test.sh   then   chmod +x test.sh   then   ./test.sh",
        code: "#!/bin/bash\n# Quick checks that run on every push.\ngcc -o hello_test hello.c\nout=$(./hello_test)\nif [[ \"$out\" == *\"Hello from C\"* ]]; then\n  echo \"PASS: hello prints its greeting\"\nelse\n  echo \"FAIL: hello printed: $out\"\n  exit 1\nfi\n",
        done: (sh) => runs(sh, /^\.\/test\.sh/).some((e) => e.status === 0 && /PASS/.test(e.out)),
      },
      {
        text: "Write the CI workflow, commit both files, connect GitHub and push.",
        hint: "mkdir -p .github/workflows   then   nano .github/workflows/ci.yml   then   git add .   then   git commit -m 'Add CI'   then   git remote add origin git@github.com:learner/blink.git   then   git push -u origin main",
        code: "name: Build firmware\non: [push]\n\njobs:\n  build:\n    runs-on: ubuntu-24.04\n    steps:\n      - uses: actions/checkout@v4\n\n      - name: Install the ARM cross compiler\n        run: sudo apt-get install -y gcc-aarch64-linux-gnu\n\n      - name: Build for the board\n        run: make CROSS_COMPILE=aarch64-linux-gnu-\n\n      - name: Check they are ARM programs\n        run: file hello led\n\n      - name: Run the tests\n        run: ./test.sh\n\n      - uses: actions/upload-artifact@v4\n        with:\n          name: firmware\n          path: |\n            hello\n            led\n",
        done: (sh) => (repoAt(sh.sys, "/home/learner/project")?.runs.length ?? 0) > 0,
      },
      { text: "Watch the CI run until it passes.", hint: "gh run watch", done: (sh) => runs(sh, /^gh\s+run\s+(watch|view)/).some((e) => e.status === 0) },
      { text: "Break the build on purpose (remove a ; in led.c), push, and see CI fail. Then fix it and push again.", hint: "sed -i 's/gpiod_line_release(led);/gpiod_line_release(led)/' led.c   then   git commit -am 'Break the build'   then   git push   then   gh run watch   then   sed -i 's/gpiod_line_release(led)$/gpiod_line_release(led);/' led.c   then   git commit -am 'Fix the build'   then   git push   then   gh run watch", done: (sh) => { const r = repoAt(sh.sys, "/home/learner/project")?.runs ?? []; const k = r.findIndex((x) => x.status === "failure"); return k >= 0 && r.slice(k + 1).some((x) => x.status === "success"); } },
    ],
    mistakes: [
      "Committing build outputs (binaries, .o files, build/ folders). Add them to .gitignore before the first commit.",
      "Vague commit messages like \"fix\" or \"update\". Say what changed and why; future you will search for it.",
      "Huge commits mixing many changes. Small commits are easier to review and to undo.",
      "Working directly on main in a team. Use a branch and a pull request so CI and a reviewer check it first.",
      "Tabs in YAML. GitHub rejects the workflow; use spaces.",
      "Fixing CI by retrying until it passes. A flaky test is a bug: find out why it fails sometimes.",
    ],
    interview: [
      { q: "What does your CI do for an embedded project?", a: "On every push and pull request: install the cross toolchain (or use a Docker image with it), build the firmware for every target, run unit tests on the host, run static analysis (warnings as errors, cppcheck or clang-tidy), check the binary size, and upload the build as an artifact. On main or a tag it publishes a release. A hardware-in-the-loop stage flashes a test board and runs smoke tests over UART or the network." },
      { q: "What is the difference between git merge and git rebase?", a: "Both bring changes from one branch into another. merge keeps history as it happened and adds a merge commit (or fast-forwards). rebase replays your commits on top of the other branch, giving a straight line but rewriting those commits, so don't rebase commits others already have." },
      { q: "How do you test firmware without hardware?", a: "Separate hardware access behind a small interface (a HAL), so the logic can be compiled for the PC and unit-tested there with fake drivers. Use QEMU or a simulator for integration tests. Keep a smaller set of tests for real hardware (HIL)." },
      { q: "What is a git commit, technically?", a: "A snapshot of the whole project tree, identified by a hash of its contents, plus the author, the date, the message and a pointer to its parent commit(s). A branch is just a movable name pointing at a commit." },
    ],
  },
  ...DRIVER_LESSONS,
  ...IMAGE_LESSONS,
];

export const linuxLessonBySlug = (slug: string) => LINUX_LESSONS.find((l) => l.slug === slug);
