# Embedded Dev AI

**A free, browser-based platform for learning embedded systems, from STM32 HAL down to bare-metal registers, and on to FreeRTOS, debugging and embedded Linux.**

Live site: **https://manojbedre.github.io/embedded-dev-ai/**

Everything runs in the browser, with nothing to install. Code runs on a register-level simulator of the **STM32F767ZI (NUCLEO-F767ZI)**. When a real board is plugged in over USB, the same lesson drives the real LEDs, reads the real button and can flash your program onto the chip.

![Breakpoints and stepping in the simulator](docs/screenshots/breakpoint-stepping.png)

## Features

### STM32 tracks

| Track | Contents |
| --- | --- |
| **Beginner** (10 lessons) | GPIO output, blinking, button polling, EXTI interrupts, UART, timer interrupts, PWM, ADC, I2C, SPI |
| **Advanced** (6 projects) | Peripheral configurator that generates readable init code, UART command line, PWM fan controller, clock tree / PLL to 216 MHz, DMA, timer input capture, data logger |
| **Pro** | No-code machine builder: drag parts (LEDs, buttons, servo, motor, buzzer, sensors) onto a wiring bench, describe the behaviour as a flowchart, and the C code is generated and flashed |
| **FreeRTOS** (5 lessons) | Tasks, priorities and preemption, queues, semaphores from interrupts, mutexes and priority inheritance, with a live timeline of which task has the CPU |
| **Debugging** (2 lessons) | Breakpoints, stepping and the call stack. HardFaults: decoding SCB->CFSR, HFSR and BFAR, and precise vs imprecise bus faults |

Every lesson has the same five parts:

1. **Theory:** a plain-language explanation with worked bit examples.
2. **Worked examples:** complete programs that you can open and run.
3. **Quick steps.**
4. **HAL vs registers comparison.**
5. **Practice task:** automatic checks tell you when you've got it right.

Lessons also include troubleshooting tables and interview questions.

### Embedded Linux track (27 lessons)

A simulated Linux shell in the browser, a "board" and a "PC" terminal side by side, with no VM needed. It covers:

- Shell basics, files and permissions, and shell scripting
- Processes, scheduling, memory, IPC and signals
- Interrupts
- Networking: TCP/UDP and sockets in C
- Cross-compiling and GPIO from C
- Git and CI/CD
- The device tree, kernel modules and a real platform GPIO driver

Notes for the **Jetson Orin Nano** are included where they differ.

![A GPIO kernel driver controlling an LED](docs/screenshots/gpio-driver-lesson.png)

### The simulator

- **A C interpreter and register-level chip model** (`src/sim`) for:
  - clocks: RCC and the PLL
  - pins and interrupts: GPIO, EXTI, NVIC
  - communication: USART3, I2C, SPI
  - timers and conversion: TIM2–TIM4 (PWM and input capture), the ADC and DMA1
  - the System Control Block (SCB)
- **Realistic mistakes.** Writes to a peripheral whose clock is off are ignored. UART output is garbled at the wrong baud rate. Interrupt storms are detected. Bad memory accesses cause real HardFaults.
- **Instruments:** a 2D board with clickable buttons and analog knobs, a register bit viewer with a write log, a logic analyser, a serial terminal and a **debugger** (breakpoints, step over/into/out, locals and globals).
- **A HAL subset.** Every HAL call performs real register writes, so you can watch what it does.

![Decoding a HardFault](docs/screenshots/hardfault-debug-panel.png)

### Real hardware (NUCLEO-F767ZI)

- **Live mode:** flash the small bridge firmware (`firmware/bridge`) once by drag and drop. Then connect from Chrome or Edge (Web Serial), and each register write in the simulator is mirrored to the real chip.
- **Flash your own code:** an in-browser compiler turns your C into an ARM Thumb-2 `.bin` with no server. "Flash to board" writes it to the ST-LINK drive, and an optional live view keeps the website's board picture in sync with the real pins.

### For learners

- Notes window: draggable, resizable and see-through.
- Progress tracking.
- Google sign-in to sync notes and progress across devices (Firebase), plus backup and restore to a file.
- A built-in helper chat that works offline. Learners can add their own Anthropic API key for longer answers.

<p>
  <img src="docs/screenshots/rtos-task-timeline.png" alt="FreeRTOS task timeline" width="49%">
  <img src="docs/screenshots/pro-wiring-bench.png" alt="Pro machine builder" width="49%">
</p>

## Tech stack

- **Front end:** Next.js (static export), React and TypeScript.
- **Simulator, compiler and Linux shell model:** TypeScript, written from scratch for this project.
- **Firmware:** C for the Cortex-M7 (bridge firmware and user build kit), built with `arm-none-eabi-gcc`.
- **Browser APIs:** Web Serial for the board link, and the File System Access API for flashing.
- **Accounts and sync:** Firebase Authentication and Firestore.
- **Tests:** Vitest. 570 tests run every lesson solution, worked example and simulator feature.
- **Deploy:** GitHub Actions to GitHub Pages.

## Run it locally

```bash
npm install
npm run dev        # http://localhost:3000/embedded-dev-ai
npm test           # all simulator, lesson and example tests
npm run build      # static site in ./out
```

Bridge firmware (needs `arm-none-eabi-gcc`):

```bash
cd firmware/bridge
make               # build/eda-bridge-f767zi.bin
make test          # host tests of the USB protocol
```

## Project layout

| Path | What it is |
| --- | --- |
| `src/sim/` | Chip model (`mcu.ts`), register map from RM0410 (`registers.ts`), C parser and interpreter (`parser.ts`, `runtime.ts`), HAL (`hal.ts`), FreeRTOS model (`rtos.ts`), faults (`fault.ts`) |
| `src/flash/` | In-browser C-to-ARM compiler, live-view monitor and flashing |
| `src/hw/` | Web Serial link to the bridge firmware |
| `src/content/` | Beginner, FreeRTOS and Debugging lessons, theory and worked examples |
| `src/advanced/`, `src/pro/` | Advanced projects and configurator; Pro machine builder and code generator |
| `src/linux/` | Simulated Linux system, shell, device tree, kernel modules and Linux lessons |
| `src/components/`, `src/app/` | React components and Next.js pages |
| `firmware/bridge/` | Bridge firmware for the NUCLEO-F767ZI |
| `firmware/user/` | Minimal build kit (startup code, linker script) for your own programs |

## Deploy

`.github/workflows/deploy.yml` tests, builds and publishes the site to GitHub Pages on every push to `main`.

## Author

Built by **Manoj** ([@manojbedre](https://github.com/manojbedre)), with Claude (Anthropic's AI assistant) as a coding assistant. Feedback and ideas are welcome through GitHub issues.
