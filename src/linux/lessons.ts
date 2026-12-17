// Basic Linux lessons. Each one teaches the idea first (theory), then gives tasks that
// are checked against what the learner actually did in the terminal.

import type { Shell } from "./shell";

export interface LinuxTask {
  /** What to do, in plain words. */
  text: string;
  /** A command that does it, shown on "Show me". */
  hint: string;
  /** True once the learner has done it. */
  done: (sh: Shell) => boolean;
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
}

export interface LinuxLesson {
  slug: string;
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
  /** Show the Linux layer diagram at the top of the theory. */
  diagram?: "layers";
}

/** Did the learner run a command whose words match? (successful runs only unless any is true) */
const ran = (sh: Shell, re: RegExp, any = false) => sh.log.some((e) => re.test(e.line.trim()) && (any || e.status === 0));
const exists = (sh: Shell, path: string) => !!sh.sys.find(path);
const read = (sh: Shell, path: string) => sh.sys.find(path)?.content ?? "";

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
        layer: "kernel",
        body: [
          "The CPU itself has two modes. Code in kernel mode can do anything: write any register, reach any memory. Code in user mode can't; if it tries, the CPU stops it and the kernel ends that program.",
          "The kernel runs in kernel mode and does four big jobs: it shares CPU time between programs (scheduling), gives each program its own memory, keeps the files, and runs the drivers that talk to the hardware.",
        ],
        example: { cmd: "uname -r\ncat /proc/version", out: "6.12.0-embedded\nLinux version 6.12.0-embedded (gcc 14.2) #1 SMP PREEMPT", note: "This asks the kernel which version it is. -r means release." },
      },
      {
        title: "User space: where your programs live",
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
        layer: "kernel",
        body: [
          "The kernel shows almost everything as files, so the same few commands work on all of it: /dev holds devices (serial ports like /dev/ttyS0, I2C buses like /dev/i2c-1), /sys holds live driver settings like GPIO, and /proc holds live information about the kernel and processes.",
          "None of these are stored on the SD card. When you read them, the kernel makes up the answer on the spot.",
        ],
        example: { cmd: "ls /dev", out: "gpiochip0  i2c-1  mmcblk0  mmcblk0p1  mmcblk0p2  null  random  spidev0.0  ttyS0  zero", note: "Each name is a door into a driver." },
      },
      {
        title: "How a Linux board starts",
        layer: "boot",
        body: [
          "1) Power on: a tiny program in the chip's ROM runs and finds the boot device (SD card, eMMC or flash).  2) The bootloader (U-Boot) starts, sets up the RAM and loads two files into memory: the kernel (Image) and the device tree (.dtb).  3) The kernel starts, reads the device tree to learn what hardware exists, and loads the right drivers. You see this in dmesg.  4) The kernel mounts the root file system and starts the first user-space program, init (usually systemd), with PID 1.  5) init starts services (network, SSH, your app) and finally a login prompt. Then you get a shell.",
          "Compare that with the STM32: there, reset jumps straight to your Reset_Handler and main(). On Linux there are several stages first, which is why it takes seconds instead of milliseconds.",
        ],
        example: { cmd: "ls /boot", out: "board.dtb  config.txt  Image  u-boot.bin", note: "The bootloader, the kernel and the device tree, sitting on the boot partition." },
      },
    ],
    tasks: [
      { text: "Ask the kernel its version.", hint: "uname -r", done: (sh) => ran(sh, /^uname\b/) || ran(sh, /^cat\s+\/proc\/version/) },
      { text: "Look at the boot files: bootloader, kernel and device tree.", hint: "ls /boot", done: (sh) => ran(sh, /^ls\s+(-\w+\s+)?\/boot\/?$/) },
      { text: "See the user-space programs that are running.", hint: "ps aux", done: (sh) => ran(sh, /^ps\b/) },
      { text: "See the devices the kernel offers as files.", hint: "ls /dev", done: (sh) => ran(sh, /^ls\s+(-\w+\s+)?\/dev\/?$/) },
      { text: "Read the first kernel messages from boot.", hint: "dmesg | head", done: (sh) => ran(sh, /^dmesg\b/) },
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
        body: [
          "Windows has C:, D: and so on. Linux has a single tree that starts at / (called root). Every file, every USB stick, even hardware, appears somewhere under /.",
          "Folders you will meet on every board: /home (users' files), /etc (settings), /dev (devices), /sys and /proc (live information from the kernel), /boot (the kernel and boot settings).",
        ],
        example: { cmd: "ls /", out: "bin/  boot/  dev/  etc/  home/  lib/  mnt/  opt/  proc/  root/  sbin/  srv/  sys/  tmp/  usr/  var/", note: "ls with a path lists that folder instead of the one you are in. A / after a name marks a folder." },
      },
      {
        title: "Absolute and relative paths",
        body: [
          "An absolute path starts with / and works from anywhere: cd /etc always goes to /etc.",
          "A relative path starts from where you are now: if you are in /home/learner, cd projects goes to /home/learner/projects. cd .. goes up one level.",
        ],
        example: { cmd: "cd projects\npwd", out: "/home/learner/projects", note: "pwd (print working directory) answers \"where am I?\"" },
      },
      {
        title: "Hidden files",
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
        body: [
          "echo prints text. Add > file and the text goes into the file instead of the screen. This is how scripts and setup instructions write config files.",
          "Careful: > replaces the whole file. Use >> when you want to add a line.",
        ],
        example: { cmd: "echo \"led=on\" > config.txt\necho \"speed=50\" >> config.txt\ncat config.txt", out: "led=on\nspeed=50", note: "cat (concatenate) prints a file." },
      },
      {
        title: "Copy, move and rename",
        body: [
          "cp source destination makes a copy. A common habit before editing a config: cp config.txt config.txt.bak.",
          "mv does two jobs: mv a.txt b.txt renames, and mv a.txt backup/ moves it into a folder.",
        ],
      },
      {
        title: "Deleting is permanent",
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
        body: ["A log can be thousands of lines. tail shows the newest lines (logs grow at the bottom), head shows the start."],
        example: { cmd: "tail -n 3 projects/sensor.log", out: "2026-12-17 13:15 temp=23.0C\n2026-12-17 13:30 temp=23.6C\n2026-12-17 13:45 temp=23.9C", note: "-n 3 means three lines." },
      },
      {
        title: "grep finds the needle",
        body: ["grep WORD file prints only the lines containing WORD. Add -n to see which line number it is on, so you can look around it."],
        example: { cmd: "grep -n WARNING projects/sensor.log", out: "18:2026-12-17 12:15 temp=33.3C WARNING overheat", note: "Line 18 is the one you care about." },
      },
      {
        title: "Pipes build tools out of small parts",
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
        body: [
          "ls -l shows ten characters at the start of each line. The first says what it is (- file, d folder). Then come three groups of three: owner, group, others.",
          "-rwxr-xr-- means: the owner can read, write and run it; the group can read and run it; others can only read it.",
        ],
        example: { cmd: "ls -l projects/blink.sh", out: "-rw-r--r-- 1 learner learner 260 17 Dec 10:00 projects/blink.sh", note: "No x anywhere, so nobody can run it yet." },
      },
      {
        title: "The numbers in chmod 755",
        body: [
          "Each group is a number from 0 to 7, made by adding r=4, w=2, x=1. So rwx = 4+2+1 = 7, r-x = 4+1 = 5, r-- = 4.",
          "chmod 755 file gives rwxr-xr-x (the usual for scripts), chmod 644 gives rw-r--r-- (the usual for normal files). chmod +x just adds x for everyone.",
        ],
      },
      {
        title: "Running a script",
        body: [
          "A script is a text file full of commands. The first line, #!/bin/sh, says which program should run it.",
          "Linux will only run it if it has the x permission. Then you start it with its path: ./projects/blink.sh.",
        ],
      },
      {
        title: "sudo, carefully",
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
        body: [
          "ps aux shows everything. Combine it with grep to find your program: ps aux | grep sensor.",
          "Then kill with the PID from the second column. Only your own processes can be killed without sudo, and PID 1 (init) must never be killed: it is the parent of everything.",
        ],
        example: { cmd: "ps aux | grep python", out: "learner    882 12.5  3.2 python3 sensor_logger.py", note: "PID 882 is using 12.5% of the CPU." },
      },
      {
        title: "Know your board",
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
        body: [
          "Export 27, leave its direction as in, and cat its value. The button has a pull-up resistor, so it reads 1 when released and 0 while pressed (active low), just like many STM32 buttons.",
        ],
        example: { cmd: "cat /sys/class/gpio/gpio27/value", out: "1", note: "Hold the button in the panel and read it again: it says 0." },
      },
      {
        title: "Why this matters",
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
    mistakes: [
      "Writing to value before setting direction out: the pin is still an input, so nothing lights.",
      "export twice: the second time says Device or resource busy. The pin is already yours; just carry on.",
      "Forgetting the pin numbers are the chip's GPIO numbers, not the header pin numbers printed on the board.",
    ],
    hardware: true,
  },
];

export const linuxLessonBySlug = (slug: string) => LINUX_LESSONS.find((l) => l.slug === slug);
