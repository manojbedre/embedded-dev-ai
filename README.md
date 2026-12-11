# Embedded Dev AI

Learn embedded firmware from HAL down to bare-metal registers, with a live STM32F767ZI (NUCLEO-F767ZI) simulator that runs in the browser.

## What's in this first version

- **Five Beginner lessons**: GPIO output, blinking with BSRR, reading a button, EXTI and NVIC interrupts, and UART. Each lesson has three parts: the steps, HAL vs registers side by side, and a live board with automatic checks.
- **Register-level simulator** (`src/sim`): a small C interpreter plus a model of RCC clock gates, GPIO, SYSCFG, EXTI, NVIC and USART3. It ignores writes to peripherals whose clock is off, garbles UART output at the wrong baud rate and catches interrupt storms, just like real hardware would.
- **HAL subset**: `HAL_GPIO_Init`, `HAL_GPIO_WritePin/TogglePin/ReadPin`, EXTI callbacks, `HAL_UART_Init/Transmit/Receive` and more. Every HAL call performs real register writes, so you can watch what it does.
- **Instruments**: 2D board with clickable user button, register bit viewer with a write log, logic analyser (including UART frames) and a serial terminal.
- **AI tutor**: each learner can add their own Anthropic API key in Settings. The key stays in their browser. The site works without it.
- Progress and code are saved in the browser (no accounts yet).

## Run it locally

```bash
npm install
npm run dev        # http://localhost:3000
npm test           # simulator and lesson tests
npm run build      # static site in ./out
```

## Deploy for free

`.github/workflows/deploy.yml` tests, builds and publishes the site to GitHub Pages on every push to `main`. In the repository settings, open **Pages** and set **Source** to **GitHub Actions**. On a free GitHub plan, Pages needs the repository to be public.

## Project layout

| Path | What it is |
| --- | --- |
| `src/sim/registers.ts` | Register map (names, offsets, reset values, bit fields) from RM0410 |
| `src/sim/mcu.ts` | The chip and board model: clocks, pins, LEDs, button, EXTI, NVIC, USART3 |
| `src/sim/parser.ts` | Tokenizer and parser for the supported C subset |
| `src/sim/runtime.ts` | Interpreter and the scheduler that runs code against simulated time |
| `src/sim/hal.ts` | HAL functions implemented with register writes |
| `src/content/lessons.ts` | All lesson content, starter code, solutions and checks |
| `src/components/` | Board view, instruments, editor, lesson and tutor UI |
| `src/app/` | Next.js pages |

## Add a lesson

1. Add an entry to `LESSONS` in `src/content/lessons.ts` with steps, HAL code, solution, starter and checks.
2. Run `npm test`. The lesson tests run every solution and HAL version and confirm they pass their own checks.
3. If the lesson needs a new peripheral, add its registers to `src/sim/registers.ts` and its behaviour to `src/sim/mcu.ts`.

## Supported C subset

Functions, globals and locals, `if/else`, `while`, `do/while`, `for`, `break/continue/return`, `#define` constants, arrays, string literals, structs used through `.` and `->`, casts, and all integer operators. Not yet supported: pointer dereference (`*p`), `sizeof`, floating point, function-like macros.

`delay_ms(n)` and `HAL_Delay(n)` pause for n simulated milliseconds. The core clock is the 16 MHz HSI reset default.
