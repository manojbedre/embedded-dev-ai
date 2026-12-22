// Linux track, "Building Linux images": Buildroot, then Yocto.

import type { LinuxLesson } from "./lessons";
import type { Shell } from "./shell";
import { BR_EXT, readConfig } from "./buildroot";

const ran = (sh: Shell, re: RegExp, any = false) => sh.log.some((e) => re.test(e.line.trim()) && (any || e.status === 0));
const did = (sh: Shell, ev: string) => sh.events.has(ev);

/** Every example starts in a fresh PC terminal: go to the tree and load the QEMU board first. */
const START = "cd ~/buildroot-2026.11\nmake qemu_aarch64_virt_defconfig >/dev/null";
const BUILT = `${START}\nmake >/dev/null`;

export const IMAGE_LESSONS: LinuxLesson[] = [
  {
    slug: "buildroot",
    track: "Building Linux images",
    machine: "pc",
    buildroot: true,
    title: "30. Build your own Linux with Buildroot",
    goal: "Build a complete, tiny Linux system from source for an ARM board: pick a board, choose what goes in, build it, boot it in QEMU, then add your own program as a package and save the configuration so anyone can rebuild it.",
    why: "Products don't ship Ubuntu. A router, a camera or a dashboard runs a small Linux built for exactly that board, with only what the product needs. Building, changing and debugging that image is a core embedded Linux job, and Buildroot is the simplest tool that does it, so it's the best place to learn how an image is put together.",
    terms: [
      { term: "Image", meaning: "The files you write to the board's storage: a kernel, a root filesystem, often a bootloader. Together they are the whole operating system." },
      { term: "Root filesystem (rootfs)", meaning: "The / folder of the new system: /bin, /etc, /usr and everything in them, packed into one file such as rootfs.ext4." },
      { term: "Cross compiler", meaning: "A compiler that runs on your PC but makes programs for another CPU, here ARM64. Buildroot builds its own first: the toolchain." },
      { term: "BusyBox", meaning: "One small program that acts as about 300 commands (ls, cp, sh, mount...). It's why a Buildroot system can be a few megabytes." },
      { term: "defconfig", meaning: "A short file listing only the options that differ from the defaults. configs/ has one per supported board; yours goes in your own tree." },
      { term: ".config", meaning: "The full configuration Buildroot builds from: every option, set or not. make menuconfig edits it." },
      { term: "Package", meaning: "Buildroot's recipe for one piece of software: where to download it, how to build it, what to install. Each is a Config.in plus a .mk file." },
      { term: "BR2_EXTERNAL", meaning: "Your own folder of packages, configs and board files, kept outside Buildroot's folder so you can upgrade Buildroot without losing them." },
      { term: "QEMU", meaning: "A program that pretends to be another computer. Here it emulates an ARM64 board, so you can boot the image without hardware." },
    ],
    concepts: [
      {
        title: "What Buildroot makes",
        body: [
          "A Linux system is four things: a bootloader that starts the board, the kernel, a root filesystem with the programs and libraries, and your application. On Ubuntu someone else chose all of that. Buildroot builds every piece from source for one board, and you choose what goes in.",
          "It's a set of Makefiles. You give it a configuration, run make, and it downloads each source tarball, builds a cross compiler, cross-compiles the kernel and every package, installs them into a staging copy of the new root folder, and packs that into images.",
          "The result lands in output/. The two folders you'll look at most are output/target (the new system's / as plain files, handy to inspect) and output/images (what you flash or boot). Real first builds take 30 to 60 minutes and 10 GB or so; the practice tree here does the same steps in seconds.",
        ],
        table: [
          ["Folder in output/", "What's in it"],
          ["images/", "Image (the kernel), rootfs.ext4, bootloader files, start-qemu.sh"],
          ["target/", "the new system's root folder, before it's packed into rootfs.ext4"],
          ["host/", "tools that run on your PC: the cross compiler aarch64-buildroot-linux-...-gcc"],
          ["build/", "one folder per package, where it was unpacked and compiled"],
        ],
        examples: [
          { title: "Look at the tree", cmd: "cd ~/buildroot-2026.11\nls", out: "arch/  board/  boot/  Config.in  configs/  dl/  docs/  fs/  linux/  Makefile  package/  README  support/  system/  toolchain/  utils/", note: "configs/ holds ready-made board configurations, package/ holds a recipe per program, board/ holds board-specific files. There is no output/ until you build." },
          { title: "Ready-made boards", cmd: "cd ~/buildroot-2026.11\nmake list-defconfigs", out: "Built-in configs:\n  beaglebone_defconfig                   - Build for beaglebone\n  qemu_aarch64_virt_defconfig            - Build for qemu_aarch64_virt\n  qemu_x86_64_defconfig                  - Build for qemu_x86_64\n  raspberrypi4_64_defconfig              - Build for raspberrypi4_64\n  stm32mp157c_dk2_defconfig              - Build for stm32mp157c_dk2", note: "Real Buildroot has a few hundred of these. qemu_aarch64_virt is an ARM64 board that only exists inside QEMU, which makes it perfect for learning." },
          { title: "A package is a recipe, not the code", cmd: "cd ~/buildroot-2026.11\nls package | head -5\nls package/i2c-tools", out: "busybox\ndropbear\nhtop\ni2c-tools\nlibgpiod\nConfig.in  i2c-tools.mk", note: "Buildroot doesn't keep the source of i2c-tools. Its .mk file says where to download it and how to build it; Config.in adds the option to menuconfig." },
        ],
      },
      {
        title: "Start from a defconfig",
        body: [
          "You never start from nothing. Pick the defconfig closest to your board and load it with make <name>_defconfig. That writes .config: the full list of options, with the board's choices plus a default for everything else.",
          "A defconfig is short on purpose. It lists only what differs from the defaults, which is why it's the file you keep in version control and share. .config is the long, generated version.",
        ],
        examples: [
          { title: "Load the QEMU ARM64 board", cmd: "cd ~/buildroot-2026.11\nmake qemu_aarch64_virt_defconfig", out: "#\n# configuration written to /home/learner/buildroot-2026.11/.config\n#", note: "That's all a defconfig target does: write .config. Nothing is built yet." },
          { title: "Short defconfig, long .config", cmd: "cd ~/buildroot-2026.11\nwc -l < configs/qemu_aarch64_virt_defconfig\nmake qemu_aarch64_virt_defconfig >/dev/null\ngrep -c BR2_ .config\ngrep KERNEL_CUSTOM_VERSION_VALUE .config", out: "14\n35\nBR2_LINUX_KERNEL_CUSTOM_VERSION_VALUE=\"6.12.47\"", note: "The defconfig pins the kernel version and the board; the .config spells out every other option too. (A real .config has a few thousand lines.)" },
          { title: "Building before configuring", cmd: "cd ~/buildroot-2026.11\nmake", out: "Please configure Buildroot first (e.g. \"make menuconfig\")\nmake: *** [Makefile:543: outputmakefile] Error 1", note: "Buildroot refuses to guess a board. Load a defconfig, or run make menuconfig and choose one." },
          { title: "A typo in the board name", cmd: "cd ~/buildroot-2026.11\nmake qemu_arm64_defconfig", out: "make[1]: *** No rule to make target 'qemu_arm64_defconfig'.  Stop.\nmake: *** [Makefile:83: _all] Error 2\n(See make list-defconfigs for the names.)", note: "make only knows the names in configs/. Copy the exact name from make list-defconfigs." },
        ],
      },
      {
        title: "Choose what goes in: menuconfig",
        body: [
          "make menuconfig opens a full-screen menu of every option: the CPU, the C library, the init system, the hostname, and about 3000 packages under Target packages. Here, that menu is the Buildroot configuration panel next to the terminal. Every change is saved to .config right away.",
          "Options have rules (Kconfig): some depend on others, so they only appear when allowed (systemd needs glibc), and some select others automatically (htop pulls in ncurses). menuconfig enforces these as you click.",
          "For scripts there's utils/config, which edits .config from the command line. Symbol names drop the BR2_ prefix. With the real tool, run make olddefconfig afterwards so Kconfig applies its rules; the practice tree applies them at once, like the menu does.",
        ],
        table: [
          ["Menu", "Typical choices"],
          ["Target options", "CPU architecture and variant (already set by the defconfig)"],
          ["Toolchain", "C library: uClibc-ng (small), musl (small, strict), glibc (big, most compatible)"],
          ["System configuration", "hostname, banner, root password, init system, rootfs overlay"],
          ["Kernel", "kernel version, its config, device trees"],
          ["Target packages", "everything else: SSH server, Python, i2c-tools, Qt..."],
          ["Filesystem images", "ext4, squashfs, the image size"],
        ],
        examples: [
          { title: "Set the hostname and add i2c-tools from the command line", cmd: `${START}\nutils/config --set-str TARGET_GENERIC_HOSTNAME edabox\nutils/config --enable PACKAGE_I2C_TOOLS\ngrep -E 'HOSTNAME|I2C_TOOLS' .config`, out: "BR2_TARGET_GENERIC_HOSTNAME=\"edabox\"\nBR2_PACKAGE_I2C_TOOLS=y", note: "The same as typing the hostname and ticking i2c-tools in the panel. Both end up as lines in .config." },
          { title: "Ask the state of an option", cmd: `${START}\nutils/config --state PACKAGE_DROPBEAR\nutils/config --enable PACKAGE_DROPBEAR\nutils/config --state PACKAGE_DROPBEAR`, out: "n\ny", note: "n means off. After --enable it's y." },
          { title: "A dependency says no", cmd: `${START}\nutils/config --enable INIT_SYSTEMD\nutils/config --state INIT_SYSTEMD`, out: "n", note: "systemd needs glibc, and the default C library is uClibc-ng, so Kconfig turns it straight back off. In menuconfig the systemd entry is simply hidden until you pick glibc." },
          { title: "One option selects another", cmd: `${START}\nutils/config --enable PACKAGE_HTOP\nutils/config --state PACKAGE_NCURSES`, out: "y", note: "htop needs the ncurses library, so its Config.in says select BR2_PACKAGE_NCURSES. You get it without asking." },
        ],
      },
      {
        title: "Build it",
        body: [
          "Run make with no target. Buildroot builds in a fixed order: tools for the PC, then the cross compiler and C library, then each package, then the kernel, then it finishes the target folder (hostname, banner, overlays) and packs the images.",
          "Every package step prints a line starting with >>>, so when a build fails, the last >>> line tells you which package and which step broke.",
          "A second make only does what's missing. If you add a package, only that package is built. But Buildroot never removes things: a package you turn off stays in output/target until you run make clean. And after a toolchain change (like the C library), you must run make clean all.",
        ],
        examples: [
          { title: "The end of a build", cmd: `${START}\nmake 2>&1 | tail -6`, out: ">>> linux 6.12.47 Installing to images directory\n>>> Finalizing target directory\n>>> Generating root filesystems common tables\n>>> Generating filesystem image rootfs.ext2\n>>> Executing post-image script board/qemu/post-image.sh\n(Done. A real first build takes 30 to 60 minutes; the practice one is quicker. Your system is in output/images.)", note: "Finalizing, the root filesystem, then the post-image script that wrote start-qemu.sh. In a real build the lines above take most of an hour." },
          { title: "What you get", cmd: `${BUILT}\nls output\nls output/images\ndu -h output/images/Image`, out: "build/  host/  images/  target/\nImage  rootfs.ext2  rootfs.ext4@  start-qemu.sh*\n38M\toutput/images/Image", note: "Image is the kernel (about 38 MB), rootfs.ext2 is the root filesystem, rootfs.ext4 is a link to it, and start-qemu.sh boots both." },
          { title: "How small is the system?", cmd: `${BUILT}\ndu -sh output/target\nls output/target\nls output/target/usr/bin`, out: "1.6M\toutput/target\nbin/  dev/  etc/  lib/  proc/  root/  sbin/  sys/  tmp/  usr/", note: "A couple of megabytes for a complete Linux. /usr/bin is empty because BusyBox in /bin provides the commands; packages you choose add files there." },
          { title: "Your cross compiler", cmd: `${BUILT}\nls output/host/bin | grep gcc`, out: "aarch64-buildroot-linux-uclibc-gcc\naarch64-linux-gcc", note: "Buildroot built its own ARM64 gcc. The name says the CPU, the vendor, the OS and the C library. Use it to build programs for this image by hand." },
          { title: "Adding a package rebuilds only that package", cmd: `${BUILT}\nutils/config --enable PACKAGE_I2C_TOOLS\nmake 2>&1 | grep i2c-tools`, out: ">>> i2c-tools 4.4 Downloading\n>>> i2c-tools 4.4 Extracting\n>>> i2c-tools 4.4 Configuring\n>>> i2c-tools 4.4 Building\n>>> i2c-tools 4.4 Installing to target", note: "Everything else was already built, so only i2c-tools goes through Downloading, Extracting, Configuring, Building and Installing." },
          { title: "Turning a package off doesn't remove it", cmd: `${BUILT}\nutils/config --enable PACKAGE_NANO\nmake >/dev/null\nutils/config --disable PACKAGE_NANO\nmake >/dev/null\nls output/target/usr/bin\nmake clean\nmake >/dev/null\nls output/target/usr/bin`, out: "nano*", note: "Buildroot only adds to output/target. After turning things off, make clean then make gives a clean image. That rebuilds everything, so on a real PC it takes the full hour again." },
        ],
      },
      {
        title: "Boot it in QEMU",
        body: [
          "The QEMU defconfig builds QEMU for your PC too, and the post-image script writes output/images/start-qemu.sh. Run it and the terminal becomes the serial console of an emulated ARM64 board booting your image: kernel messages, then BusyBox init running the scripts in /etc/init.d, then a login prompt.",
          "You're root on a system with only what you put in it. Commands from packages you didn't select really aren't there. Type poweroff to shut it down and get your PC prompt back.",
        ],
        examples: [
          { title: "Boot and look around", cmd: `${BUILT}\noutput/images/start-qemu.sh\nuname -a\ncat /etc/os-release\npoweroff`, out: "(Booting ~/buildroot-2026.11/output/images in QEMU: an emulated ARM64 computer)\n[    0.000000] Booting Linux on physical CPU 0x0000000000 [0x410fd034]\n[    0.000000] Linux version 6.12.47 (learner@dev-pc) (aarch64-buildroot-linux-uclibc-gcc.br_real (Buildroot 2026.11) 14.3.0, GNU ld (GNU Binutils) 2.44) #1 SMP PREEMPT\n[    0.000000] Machine model: linux,dummy-virt\n[    0.000000] Memory: 1987436K/2097152K available (13568K kernel code, 1092K rwdata, 4480K rodata, 2496K init, 662K bss)\n[    0.000187] Kernel command line: rootwait root=/dev/vda console=ttyAMA0\n[    0.148021] Serial: AMBA PL011 UART driver\n[    0.152634] 9000000.pl011: ttyAMA0 at MMIO 0x9000000 (irq = 14, base_baud = 0) is a PL011 rev1\n[    0.161980] printk: console [ttyAMA0] enabled\n[    0.428311] virtio_blk virtio1: [vda] 122880 512-byte logical blocks (62.9 MB/60.0 MiB)\n[    0.512007] EXT4-fs (vda): mounted filesystem with ordered data mode. Quota mode: disabled.\n[    0.512455] VFS: Mounted root (ext4 filesystem) readonly on device 254:0.\n[    0.519300] Freeing unused kernel memory: 2496K\n[    0.531889] Run /sbin/init as init process\nSaving 256 bits of non-creditable seed for next boot\nStarting syslogd: OK\nStarting klogd: OK\nRunning sysctl: OK\nStarting network: udhcpc: started, v1.37.0\nudhcpc: broadcasting discover\nudhcpc: lease of 10.0.2.15 obtained from 10.0.2.2, lease time 86400\nOK\n\nWelcome to Buildroot\nbuildroot login: root\n(You are now on the console of your own Linux, as root. Type poweroff to shut it down and come back to the PC.)\nLinux buildroot 6.12.47 #1 SMP PREEMPT aarch64 Linux\nNAME=Buildroot\nVERSION=2026.11\nID=buildroot\nVERSION_ID=2026.11\nPRETTY_NAME=\"Buildroot 2026.11\"\nStopping network: OK\nStopping klogd: OK\nStopping syslogd: OK\numount: devtmpfs busy - remounted read-only\nThe system is going down NOW!\nSent SIGTERM to all processes\nSent SIGKILL to all processes\nRequesting system poweroff\n[   42.118734] reboot: Power down\n(QEMU stopped. You're back on the PC.)", note: "The kernel version and hostname are the ones you built. The init scripts (syslogd, klogd, network) come from BusyBox; DHCP works because the defconfig sets BR2_SYSTEM_DHCP=\"eth0\"." },
          { title: "Only what you chose is there", cmd: `${BUILT}\noutput/images/start-qemu.sh >/dev/null\nls /usr/bin\nhtop\ncat /etc/issue\npoweroff >/dev/null`, out: "-sh: htop: not found\n(This small Linux only has BusyBox and the packages you selected in menuconfig.)\nWelcome to Buildroot\n\nStopping network: OK\nStopping klogd: OK\nStopping syslogd: OK\numount: devtmpfs busy - remounted read-only\nThe system is going down NOW!\nSent SIGTERM to all processes\nSent SIGKILL to all processes\nRequesting system poweroff\n[   42.118734] reboot: Power down\n(QEMU stopped. You're back on the PC.)", note: "/usr/bin is empty and there's no htop: it wasn't selected. Everything that does work (ls, cat, sh, vi, ps...) is BusyBox. Want htop? Tick it, make, boot again." },
          { title: "Your settings in the running system", cmd: `${START}\nutils/config --set-str TARGET_GENERIC_HOSTNAME edabox\nutils/config --set-str TARGET_GENERIC_ISSUE 'EDA test image'\nutils/config --enable PACKAGE_I2C_TOOLS\nmake >/dev/null\noutput/images/start-qemu.sh | tail -4\ncat /etc/hostname\nls /usr/bin\npoweroff >/dev/null`, out: "\nEDA test image\nedabox login: root\n(You are now on the console of your own Linux, as root. Type poweroff to shut it down and come back to the PC.)\nedabox\ni2cdetect*  i2cget*  i2cset*\nStopping network: OK\nStopping klogd: OK\nStopping syslogd: OK\numount: devtmpfs busy - remounted read-only\nThe system is going down NOW!\nSent SIGTERM to all processes\nSent SIGKILL to all processes\nRequesting system poweroff\n[   42.118734] reboot: Power down\n(QEMU stopped. You're back on the PC.)", note: "The banner and hostname you typed in the configuration are now /etc/issue and /etc/hostname, and i2c-tools is installed." },
          { title: "Booting before building", cmd: "cd ~/buildroot-2026.11\nqemu-system-aarch64 -M virt -kernel output/images/Image", out: "qemu-system-aarch64: could not load kernel '/home/learner/buildroot-2026.11/output/images/Image': No such file or directory\n(Build first: run make in /home/learner/buildroot-2026.11.)", note: "No build, no Image. Run make first." },
        ],
      },
      {
        title: "Add your own program as a package",
        body: [
          "Real products add their own software. Don't put it inside Buildroot's folder: make a BR2_EXTERNAL tree with your packages, configs and board files, and point Buildroot at it once with make BR2_EXTERNAL=~/br-external menuconfig. Buildroot remembers it in output/.",
          "~/br-external already has a package called eda-hello. A package is two files. Config.in adds the option to menuconfig. eda-hello.mk says where the source is (SITE, here a local folder), how to build it (BUILD_CMDS, using Buildroot's cross compiler $(TARGET_CC)) and what to install (INSTALL_TARGET_CMDS, into $(TARGET_DIR)). The last line, $(eval $(generic-package)), turns those variables into the Download, Build and Install steps.",
          "Most packages don't need custom commands at all: if the software uses autotools, CMake or Meson, write $(eval $(cmake-package)) and so on, and Buildroot knows how to build it.",
        ],
        table: [
          ["File", "Job"],
          ["external.desc", "names the tree (EDA), which gives you $(BR2_EXTERNAL_EDA_PATH)"],
          ["Config.in", "adds your packages to menuconfig"],
          ["external.mk", "includes every package's .mk"],
          ["package/eda-hello/Config.in", "the BR2_PACKAGE_EDA_HELLO option"],
          ["package/eda-hello/eda-hello.mk", "where the source is, how to build and install it"],
          ["configs/", "your own defconfigs"],
        ],
        examples: [
          { title: "Your external tree", cmd: "cd ~/br-external\nfind . -type f | sort\ncat external.desc", out: "./Config.in\n./board/eda/rootfs-overlay/etc/motd\n./external.desc\n./external.mk\n./package/eda-hello/Config.in\n./package/eda-hello/eda-hello.mk\n./package/eda-hello/src/eda-hello.c\nname: EDA\ndesc: Embedded Dev AI packages and configs", note: "The name in external.desc becomes part of the variable BR2_EXTERNAL_EDA_PATH, which the .mk and Config.in files use to find their own folder." },
          { title: "The package recipe", cmd: "cat ~/br-external/package/eda-hello/eda-hello.mk", out: "################################################################################\n#\n# eda-hello\n#\n################################################################################\n\nEDA_HELLO_VERSION = 1.0\nEDA_HELLO_SITE = $(BR2_EXTERNAL_EDA_PATH)/package/eda-hello/src\nEDA_HELLO_SITE_METHOD = local\nEDA_HELLO_LICENSE = MIT\n\ndefine EDA_HELLO_BUILD_CMDS\n\t$(TARGET_CC) $(TARGET_CFLAGS) $(TARGET_LDFLAGS) -o $(@D)/eda-hello $(@D)/eda-hello.c\nendef\n\ndefine EDA_HELLO_INSTALL_TARGET_CMDS\n\t$(INSTALL) -D -m 0755 $(@D)/eda-hello $(TARGET_DIR)/usr/bin/eda-hello\nendef\n\n$(eval $(generic-package))", note: "$(@D) is this package's build folder. SITE_METHOD = local copies the source from your folder instead of downloading a tarball. TARGET_CC is Buildroot's ARM64 gcc." },
          { title: "Use it: point at the tree, enable, build, boot", cmd: `${START}\nmake BR2_EXTERNAL=~/br-external menuconfig >/dev/null\nutils/config --enable PACKAGE_EDA_HELLO\nmake 2>&1 | grep eda-hello\noutput/images/start-qemu.sh >/dev/null\neda-hello\npoweroff >/dev/null`, out: ">>> eda-hello 1.0 Syncing from source dir /home/learner/br-external/package/eda-hello/src\n>>> eda-hello 1.0 Building\n>>> eda-hello 1.0 Installing to target\nHello from your own Linux image!\nThis program was built by Buildroot's cross compiler for ARM.\nStopping network: OK\nStopping klogd: OK\nStopping syslogd: OK\numount: devtmpfs busy - remounted read-only\nThe system is going down NOW!\nSent SIGTERM to all processes\nSent SIGKILL to all processes\nRequesting system poweroff\n[   42.118734] reboot: Power down\n(QEMU stopped. You're back on the PC.)", note: "Your program went through the same steps as every other package and runs on the new system." },
          { title: "Forgetting the eval line", cmd: `${START}\nmake BR2_EXTERNAL=~/br-external menuconfig >/dev/null\nutils/config --enable PACKAGE_EDA_HELLO\nsed -i '/generic-package/d' ~/br-external/package/eda-hello/eda-hello.mk\nmake 2>&1 | grep -i eda`, out: "(Practice note: eda-hello.mk has no $(eval $(generic-package)) line, so Buildroot never learned there is a package called eda-hello. Nothing was built for it, and no error was printed.)", note: "Without $(eval $(generic-package)) the .mk only sets variables. No error, and no program in the image. This is the most common new-package mistake." },
          { title: "A compile error inside a package", cmd: `${START}\nmake BR2_EXTERNAL=~/br-external menuconfig >/dev/null\nutils/config --enable PACKAGE_EDA_HELLO\nsed -i 's/return 0;/return 0/' ~/br-external/package/eda-hello/src/eda-hello.c\nmake 2>&1 | tail -6`, out: "/home/learner/buildroot-2026.11/output/build/eda-hello-1.0/eda-hello.c:7:13: error: expected ';' before '}' token\n    7 |     return 0\n      |             ^\n      |             ;\nmake[1]: *** [package/pkg-generic.mk:283: /home/learner/buildroot-2026.11/output/build/eda-hello-1.0/.stamp_built] Error 1\nmake: *** [Makefile:83: _all] Error 2", note: "The last >>> line names the package and step, then comes the compiler's message. Fix the source and run make again; Buildroot picks up where it stopped. (After changing a local package's source, make eda-hello-rebuild forces it to copy and rebuild.)" },
          { title: "Enabling your package without the external tree", cmd: `${START}\nutils/config --enable PACKAGE_EDA_HELLO\nutils/config --state PACKAGE_EDA_HELLO`, out: "n", note: "Buildroot doesn't know the option exists until you pass BR2_EXTERNAL once, so the setting is dropped." },
        ],
      },
      {
        title: "Overlays, sizes, and saving your configuration",
        body: [
          "A rootfs overlay is a folder whose contents are copied over output/target at the end of every build. It's the simple way to add config files, scripts and /etc/motd. Set BR2_ROOTFS_OVERLAY to its path.",
          "Every package costs space. Watch du -sh output/target, and the image size in Filesystem images: if the files don't fit, the ext4 step fails.",
          "Finally, make savedefconfig writes the short defconfig for your current .config. Save it in your external tree's configs/ folder and commit it: anyone with Buildroot and your tree can then rebuild the exact same image with make eda_defconfig and make.",
        ],
        examples: [
          { title: "An overlay adds /etc/motd", cmd: `${START}\nmake BR2_EXTERNAL=~/br-external menuconfig >/dev/null\ncat ~/br-external/board/eda/rootfs-overlay/etc/motd\nutils/config --set-str ROOTFS_OVERLAY '$(BR2_EXTERNAL_EDA_PATH)/board/eda/rootfs-overlay'\nmake 2>&1 | grep -i overlay\noutput/images/start-qemu.sh | tail -2\npoweroff >/dev/null`, out: "Built with Buildroot by Embedded Dev AI\n>>> Copying overlay $(BR2_EXTERNAL_EDA_PATH)/board/eda/rootfs-overlay\nBuilt with Buildroot by Embedded Dev AI\n(You are now on the console of your own Linux, as root. Type poweroff to shut it down and come back to the PC.)\nStopping network: OK\nStopping klogd: OK\nStopping syslogd: OK\numount: devtmpfs busy - remounted read-only\nThe system is going down NOW!\nSent SIGTERM to all processes\nSent SIGKILL to all processes\nRequesting system poweroff\n[   42.118734] reboot: Power down\n(QEMU stopped. You're back on the PC.)", note: "The motd file in the overlay is printed after login. Overlay files win over files from packages, so this is also how you replace a package's default config file." },
          { title: "What Python costs", cmd: `${BUILT}\ndu -sh output/target\nutils/config --enable PACKAGE_PYTHON3\nmake >/dev/null\ndu -sh output/target`, out: "1.6M\toutput/target\n32M\toutput/target", note: "Python alone is about 15 times the rest of the system. On a device with 64 MB of flash that's a design decision, not a checkbox." },
          { title: "The image is too small", cmd: `${BUILT}\nutils/config --enable PACKAGE_PYTHON3\nutils/config --set-str TARGET_ROOTFS_EXT2_SIZE 16M\nmake 2>&1 | tail -3`, out: "mkfs.ext4: Could not allocate block in ext2 filesystem while populating file system\n*** Maybe you need to increase the filesystem size (BR2_TARGET_ROOTFS_EXT2_SIZE)\nmake: *** [fs/ext2/ext2.mk:66: /home/learner/buildroot-2026.11/output/images/rootfs.ext2] Error 1", note: "The files no longer fit in a 16 MB ext4 image. Make the image bigger, or remove packages." },
          { title: "Save your configuration", cmd: `${START}\nmake BR2_EXTERNAL=~/br-external menuconfig >/dev/null\nutils/config --set-str TARGET_GENERIC_HOSTNAME edabox\nutils/config --enable PACKAGE_EDA_HELLO\nmake savedefconfig BR2_DEFCONFIG=~/br-external/configs/eda_defconfig\ncat ~/br-external/configs/eda_defconfig`, out: "BR2_aarch64=y\nBR2_SYSTEM_DHCP=\"eth0\"\nBR2_ROOTFS_POST_IMAGE_SCRIPT=\"board/qemu/post-image.sh\"\nBR2_ROOTFS_POST_SCRIPT_ARGS=\"$(BR2_DEFCONFIG)\"\nBR2_LINUX_KERNEL=y\nBR2_LINUX_KERNEL_CUSTOM_VERSION=y\nBR2_LINUX_KERNEL_CUSTOM_VERSION_VALUE=\"6.12.47\"\nBR2_LINUX_KERNEL_USE_CUSTOM_CONFIG=y\nBR2_LINUX_KERNEL_CUSTOM_CONFIG_FILE=\"board/qemu/aarch64-virt/linux.config\"\nBR2_TARGET_ROOTFS_EXT2=y\nBR2_TARGET_ROOTFS_EXT2_4=y\nBR2_PACKAGE_HOST_QEMU=y\nBR2_PACKAGE_HOST_QEMU_SYSTEM_MODE=y\nBR2_TARGET_GENERIC_HOSTNAME=\"edabox\"\nBR2_PACKAGE_EDA_HELLO=y", note: "The board's own lines, plus only your changes. This short file, in git, is your product's whole configuration." },
          { title: "Rebuild from your own defconfig", cmd: `cd ~/buildroot-2026.11\nmake BR2_EXTERNAL=~/br-external menuconfig >/dev/null\nutils/config --set-str TARGET_GENERIC_HOSTNAME edabox\nmake savedefconfig BR2_DEFCONFIG=~/br-external/configs/eda_defconfig\nmake distclean\nmake BR2_EXTERNAL=~/br-external eda_defconfig\ngrep HOSTNAME .config`, out: "#\n# configuration written to /home/learner/buildroot-2026.11/.config\n#\nBR2_TARGET_GENERIC_HOSTNAME=\"edabox\"", note: "distclean wipes everything, including .config and the external setting. Your defconfig brings it all back. This is how a build server or a new teammate builds your image." },
        ],
      },
      {
        title: "Buildroot in real life",
        body: [
          "On your own PC (Ubuntu, or WSL on Windows) the commands are the same as here. Install the build tools, download a release from buildroot.org, and run the same make commands. Use make -j$(nproc) to build on every core. Keep the dl/ folder between builds: it caches every downloaded tarball.",
          "Things you'll meet next: linux-menuconfig and busybox-menuconfig to change the kernel's and BusyBox's own options (saved with linux-update-defconfig), post-build scripts, BR2_CCACHE to make rebuilds faster, and U-Boot for real boards.",
        ],
        table: [
          ["", "Buildroot", "Yocto (next lesson)", "Ubuntu / Debian"],
          ["You get", "one image", "an image plus a package feed", "a ready distribution"],
          ["Configure with", "menuconfig", "layers, recipes, local.conf", "apt install"],
          ["First build", "30 to 60 min", "several hours", "none (download)"],
          ["Smallest image", "a few MB", "about 10 MB and up", "hundreds of MB"],
          ["Update in the field", "replace the whole image", "packages or whole image", "apt upgrade"],
          ["Good for", "small, fixed products; learning", "big product lines, long support", "prototypes, desktops, Jetson dev kits"],
        ],
      },
    ],
    tasks: [
      { text: "Go to the Buildroot tree and load the QEMU ARM64 board's defconfig.", hint: "cd ~/buildroot-2026.11   then   make qemu_aarch64_virt_defconfig", done: (sh) => did(sh, "br-defconfig:qemu_aarch64_virt_defconfig") },
      { text: "Name your system edabox and add i2c-tools. Use the configuration panel, or utils/config.", hint: "utils/config --set-str TARGET_GENERIC_HOSTNAME edabox   then   utils/config --enable PACKAGE_I2C_TOOLS", done: (sh) => { const c = readConfig(sh.sys); return did(sh, "br-built-edabox") || (!!c && c.get("BR2_TARGET_GENERIC_HOSTNAME") === "edabox" && c.get("BR2_PACKAGE_I2C_TOOLS") === "y"); } },
      { text: "Build the image, then list output/images.", hint: "make   then   ls output/images", done: (sh) => did(sh, "br-built") && ran(sh, /^ls\s+(\S*\/)?output\/images\/?$/) },
      { text: "Boot it in QEMU. On your new system, read /etc/hostname and list the I2C buses, then power it off.", hint: "output/images/start-qemu.sh   then   cat /etc/hostname   then   i2cdetect -l   then   poweroff", done: (sh) => ran(sh, /^\[qemu\] cat \/etc\/hostname$/) && ran(sh, /^\[qemu\] i2cdetect\s+-l$/) && did(sh, "br-poweroff") },
      { text: "Add your own program: point Buildroot at ~/br-external, enable eda-hello, rebuild, boot, and run eda-hello on the new system.", hint: "make BR2_EXTERNAL=~/br-external menuconfig   then   utils/config --enable PACKAGE_EDA_HELLO   then   make   then   output/images/start-qemu.sh   then   eda-hello   then   poweroff", done: (sh) => ran(sh, /^\[qemu\] eda-hello$/) },
      { text: "Save your configuration as eda_defconfig in your external tree, and look at it.", hint: "make savedefconfig BR2_DEFCONFIG=~/br-external/configs/eda_defconfig   then   cat ~/br-external/configs/eda_defconfig", done: (sh) => did(sh, `br-savedefconfig:${BR_EXT}/configs/eda_defconfig`) },
    ],
    mistakes: [
      "Building as root. Buildroot refuses (and it's dangerous): build as your normal user.",
      "Building in a folder whose path has spaces, or on a Windows drive under WSL (/mnt/c). Use a Linux folder such as ~/buildroot.",
      "Turning a package off and expecting it to vanish from the image. Run make clean, then make.",
      "Changing the toolchain or C library without make clean all: you get a mix of old and new binaries.",
      "Editing files in output/target or output/build by hand. The next build or clean throws the changes away. Use an overlay or a package.",
      "Putting your packages inside Buildroot's own package/ folder. Use a BR2_EXTERNAL tree so upgrading Buildroot is easy.",
      "Forgetting $(eval $(generic-package)) at the end of a .mk file: no error, no package.",
      "Committing .config instead of the defconfig. Commit the output of make savedefconfig.",
      "Deleting dl/ between builds: every tarball has to be downloaded again.",
    ],
    quickRef: [
      ["Command", "What it does"],
      ["make list-defconfigs", "list the ready-made board configurations"],
      ["make <board>_defconfig", "write .config from a board's defconfig"],
      ["make menuconfig", "change options in a menu (saved to .config)"],
      ["utils/config --enable X / --disable X / --set-str X val", "change .config from a script (then make olddefconfig)"],
      ["make  (or make -j$(nproc))", "build everything that's missing"],
      ["make <pkg>-rebuild", "rebuild one package (then make, to update the images)"],
      ["make clean", "delete output/ (keeps .config and dl/)"],
      ["make distclean", "delete output/ and .config"],
      ["make BR2_EXTERNAL=path menuconfig", "use your own tree of packages and configs (remembered)"],
      ["make savedefconfig BR2_DEFCONFIG=file", "save the short version of .config"],
      ["output/images/start-qemu.sh", "boot the QEMU board's image"],
      ["du -sh output/target", "how big the root filesystem is"],
      ["make linux-menuconfig", "the kernel's own configuration"],
      ["make graph-size", "a chart of what takes space"],
    ],
    troubleshoot: [
      { error: "Please configure Buildroot first (e.g. \"make menuconfig\")", why: "There's no .config.", fix: "Load a defconfig: make qemu_aarch64_virt_defconfig (or your board's)." },
      { error: "make: *** No rule to make target 'xyz_defconfig'", why: "No file with that name in configs/ (or in your external tree's configs/, which needs BR2_EXTERNAL).", fix: "Copy the exact name from make list-defconfigs." },
      { error: "You seem to have the current working directory in your PATH", why: "Buildroot refuses a PATH containing '.' or an empty entry (common in WSL, where Windows paths with spaces are added).", fix: "Build with a clean PATH: PATH=/usr/sbin:/usr/bin:/sbin:/bin make" },
      { error: "make[1]: *** [package/pkg-generic.mk:...: .../build/foo-1.0/.stamp_built] Error 1", why: "A package failed to compile. The real error is a few lines above.", fix: "Scroll up to the first 'error:' line. Fix the source or the .mk, then make again." },
      { error: "mkfs.ext4: Could not allocate block in ext2 filesystem", why: "The root filesystem doesn't fit in BR2_TARGET_ROOTFS_EXT2_SIZE.", fix: "Raise the size in Filesystem images, or remove packages." },
      { error: "-sh: htop: not found (on the new system)", why: "The package wasn't selected, so it isn't in the image.", fix: "Enable it in menuconfig, make, and boot again." },
      { error: "My package's option doesn't appear in menuconfig", why: "BR2_EXTERNAL wasn't passed, or the package isn't sourced from the tree's Config.in.", fix: "Run make BR2_EXTERNAL=~/br-external menuconfig once, and check Config.in has a source line for it." },
      { error: "The package builds but isn't in the image", why: "INSTALL_TARGET_CMDS doesn't copy it into $(TARGET_DIR), or the eval line is missing.", fix: "Install to $(TARGET_DIR)/usr/bin/... and end the .mk with $(eval $(generic-package))." },
      { error: "wget: unable to resolve host / download failed", why: "No network, a proxy, or the upstream site moved.", fix: "Check the network; Buildroot also tries its backup mirror (sources.buildroot.net). Put tarballs in dl/ by hand if needed." },
    ],
    jetson: {
      notes: [
        "Buildroot has no defconfig for the Jetson Orin Nano: NVIDIA's GPU and boot firmware are only supported in their L4T/JetPack and in Yocto (the meta-tegra layer, next lesson). So for Jetson products, Yocto is the usual route.",
        "To do this lesson for real, use your PC. On Ubuntu or WSL, the same commands build a real image and start-qemu.sh boots it in a real QEMU in about 30 to 60 minutes of build time. For real hardware, the easiest boards are the Raspberry Pi 4 (raspberrypi4_64_defconfig, then write output/images/sdcard.img to an SD card) and the BeagleBone.",
      ],
      cmds: "sudo apt install build-essential gcc g++ make patch perl rsync wget cpio unzip bc file libncurses-dev git\nwget https://buildroot.org/downloads/buildroot-2026.11.tar.gz\ntar xf buildroot-2026.11.tar.gz && cd buildroot-2026.11\nmake qemu_aarch64_virt_defconfig\nmake menuconfig\nmake -j$(nproc)\noutput/images/start-qemu.sh",
    },
    interview: [
      { q: "What does Buildroot produce, and how does it work?", a: "A complete embedded Linux image: a cross toolchain, the kernel, a bootloader if needed, and a root filesystem image. It's a set of Makefiles driven by Kconfig: you pick options in menuconfig, and make downloads each source, builds a cross compiler, cross-compiles every package into output/target, then packs output/images." },
      { q: "Buildroot or Yocto: how would you choose?", a: "Buildroot for small, fixed-function products and quick results: simple, fast, a few MB. Yocto for product lines that need several images from shared layers, package feeds for updates, long-term maintenance, and vendor BSP layers. Many silicon vendors ship Yocto BSPs, which often decides it." },
      { q: "What's the difference between a defconfig and .config?", a: ".config is the full generated configuration with every option. A defconfig lists only the options that differ from the defaults. You commit the defconfig (from make savedefconfig) and regenerate .config from it." },
      { q: "How do you add your own application to a Buildroot image?", a: "As a package in a BR2_EXTERNAL tree: a Config.in for the option and a .mk file with the version, SITE, the build and install commands, ending in $(eval $(generic-package)), or cmake-package or autotools-package if it uses those build systems. For config files, a rootfs overlay." },
      { q: "You disabled a package but it's still on the target. Why?", a: "Buildroot builds incrementally and never removes files from output/target. After removing packages or changing the toolchain, do make clean (or make clean all) for a full rebuild." },
      { q: "Why does Buildroot build its own toolchain?", a: "The target is a different CPU and C library from the PC, so programs need a cross compiler built for exactly that architecture, ABI and C library. Buildroot can also use an external prebuilt toolchain to save build time." },
      { q: "What's BusyBox and why is it used?", a: "A single binary that implements hundreds of Unix commands and a small init. It replaces coreutils, util-linux and others, saving many megabytes, which is why small images use it." },
      { q: "uClibc-ng, musl or glibc?", a: "uClibc-ng and musl are small and good for tight flash. glibc is bigger but the most compatible, needed by some software and by systemd. It's set in the toolchain menu, and changing it means a full rebuild." },
    ],
  },
];

