// A small slice of the STM32F7 HAL, implemented on top of the register model.
// Every HAL call performs real register writes, so learners can run the HAL
// version of a lesson and watch exactly which registers it touches.

import type { Gen, Runtime, Val, ObjVal, ArrVal } from "./runtime";
import { RuntimeError, num } from "./runtime";
import { extiIrqForLine } from "./registers";

const PIN = Object.fromEntries(Array.from({ length: 16 }, (_, i) => [`GPIO_PIN_${i}`, 1 << i]));

export const HAL_CONSTANTS: Record<string, number> = {
  ...PIN,
  GPIO_PIN_All: 0xffff,
  GPIO_PIN_RESET: 0,
  GPIO_PIN_SET: 1,
  GPIO_MODE_INPUT: 0x00000000,
  GPIO_MODE_OUTPUT_PP: 0x00000001,
  GPIO_MODE_OUTPUT_OD: 0x00000011,
  GPIO_MODE_AF_PP: 0x00000002,
  GPIO_MODE_AF_OD: 0x00000012,
  GPIO_MODE_ANALOG: 0x00000003,
  GPIO_MODE_IT_RISING: 0x10110000,
  GPIO_MODE_IT_FALLING: 0x10210000,
  GPIO_MODE_IT_RISING_FALLING: 0x10310000,
  GPIO_NOPULL: 0,
  GPIO_PULLUP: 1,
  GPIO_PULLDOWN: 2,
  GPIO_SPEED_FREQ_LOW: 0,
  GPIO_SPEED_FREQ_MEDIUM: 1,
  GPIO_SPEED_FREQ_HIGH: 2,
  GPIO_SPEED_FREQ_VERY_HIGH: 3,
  GPIO_AF7_USART3: 7,
  UART_WORDLENGTH_8B: 0,
  UART_STOPBITS_1: 0,
  UART_PARITY_NONE: 0,
  UART_MODE_RX: 0x04,
  UART_MODE_TX: 0x08,
  UART_MODE_TX_RX: 0x0c,
  UART_HWCONTROL_NONE: 0,
  UART_OVERSAMPLING_16: 0,
  HAL_OK: 0,
  HAL_ERROR: 1,
  HAL_BUSY: 2,
  HAL_TIMEOUT: 3,
  HAL_MAX_DELAY: 0xffffffff,
};

type Hal = (rt: Runtime, args: Val[], line: number) => Gen<Val>;

const isObj = (v: Val): v is ObjVal => typeof v === "object" && v.t === "obj";
const isArr = (v: Val): v is ArrVal => typeof v === "object" && v.t === "arr";

function gpioName(v: Val, line: number): string {
  if (typeof v === "object" && v.t === "periph" && v.name.startsWith("GPIO")) return v.name;
  throw new RuntimeError(line, "Expected a GPIO port such as GPIOB");
}

function field(o: Val, name: string, line: number): number {
  if (!isObj(o)) throw new RuntimeError(line, "Expected a pointer to a struct, such as &init");
  return num(o.f[name] ?? 0, line);
}

function modify(rt: Runtime, periph: string, reg: string, clear: number, set: number, line: number, idx?: number) {
  const v = rt.regRead(periph, reg, idx, line);
  rt.regWrite(periph, reg, (v & ~clear) | set, idx, line);
}

function clockEnable(reg: string, bit: number): Hal {
  return function* (rt, _args, line) {
    modify(rt, "RCC", reg, 0, 1 << bit, line);
    return 0;
  };
}

const HAL: Record<string, Hal> = {
  *HAL_Init() {
    return 0;
  },
  *SystemClock_Config() {
    return 0;
  },
  ...Object.fromEntries(
    "ABCDEFG".split("").map((p, i) => [`__HAL_RCC_GPIO${p}_CLK_ENABLE`, clockEnable("AHB1ENR", i)]),
  ),
  __HAL_RCC_USART3_CLK_ENABLE: clockEnable("APB1ENR", 18),
  __HAL_RCC_SYSCFG_CLK_ENABLE: clockEnable("APB2ENR", 14),

  *HAL_GPIO_Init(rt, args, line) {
    const port = gpioName(args[0], line);
    const init = args[1];
    const pins = field(init, "Pin", line);
    const mode = field(init, "Mode", line);
    const pull = field(init, "Pull", line);
    const speed = field(init, "Speed", line);
    const alt = field(init, "Alternate", line);
    const ioMode = mode & 3;
    for (let pin = 0; pin < 16; pin++) {
      if (!(pins & (1 << pin))) continue;
      if (ioMode === 1 || ioMode === 2) {
        modify(rt, port, "OSPEEDR", 3 << (pin * 2), speed << (pin * 2), line);
        modify(rt, port, "OTYPER", 1 << pin, ((mode >> 4) & 1) << pin, line);
      }
      modify(rt, port, "PUPDR", 3 << (pin * 2), pull << (pin * 2), line);
      if (ioMode === 2) {
        const idx = pin >> 3;
        modify(rt, port, "AFR", 0xf << ((pin & 7) * 4), alt << ((pin & 7) * 4), line, idx);
      }
      modify(rt, port, "MODER", 3 << (pin * 2), ioMode << (pin * 2), line);
      if (mode & 0x10000000) {
        // The F7 HAL turns on the SYSCFG clock itself before routing EXTI.
        modify(rt, "RCC", "APB2ENR", 0, 1 << 14, line);
        const portIdx = "ABCDEFGHIJK".indexOf(port.slice(4));
        modify(rt, "SYSCFG", "EXTICR", 0xf << ((pin & 3) * 4), portIdx << ((pin & 3) * 4), line, pin >> 2);
        modify(rt, "EXTI", "RTSR", 1 << pin, mode & 0x00100000 ? 1 << pin : 0, line);
        modify(rt, "EXTI", "FTSR", 1 << pin, mode & 0x00200000 ? 1 << pin : 0, line);
        modify(rt, "EXTI", "IMR", 1 << pin, mode & 0x00010000 ? 1 << pin : 0, line);
      }
    }
    return 0;
  },

  *HAL_GPIO_WritePin(rt, args, line) {
    const port = gpioName(args[0], line);
    const pin = num(args[1], line);
    const state = num(args[2], line);
    rt.regWrite(port, "BSRR", state ? pin : pin << 16, undefined, line);
    return 0;
  },

  *HAL_GPIO_TogglePin(rt, args, line) {
    const port = gpioName(args[0], line);
    const pin = num(args[1], line);
    const odr = rt.regRead(port, "ODR", undefined, line);
    rt.regWrite(port, "BSRR", ((odr & pin) << 16) | (~odr & pin), undefined, line);
    return 0;
  },

  *HAL_GPIO_ReadPin(rt, args, line) {
    const port = gpioName(args[0], line);
    const pin = num(args[1], line);
    return rt.regRead(port, "IDR", undefined, line) & pin ? 1 : 0;
  },

  *HAL_NVIC_SetPriority() {
    return 0;
  },
  *HAL_NVIC_EnableIRQ(rt, args, line) {
    const irq = num(args[0], line);
    rt.regWrite("NVIC", "ISER", 1 << (irq & 31), irq >> 5, line);
    return 0;
  },
  *HAL_NVIC_DisableIRQ(rt, args, line) {
    const irq = num(args[0], line);
    rt.regWrite("NVIC", "ICER", 1 << (irq & 31), irq >> 5, line);
    return 0;
  },

  *HAL_GPIO_EXTI_IRQHandler(rt, args, line) {
    const pin = num(args[0], line);
    if (rt.regRead("EXTI", "PR", undefined, line) & pin) {
      rt.regWrite("EXTI", "PR", pin, undefined, line);
      const cb = rt.program.funcs.get("HAL_GPIO_EXTI_Callback");
      if (cb) yield* rt.call(cb, [pin]);
    }
    return 0;
  },

  *HAL_UART_Init(rt, args, line) {
    const h = args[0];
    if (!isObj(h)) throw new RuntimeError(line, "HAL_UART_Init needs &huart");
    const inst = h.f.Instance;
    if (!inst || typeof inst !== "object" || inst.t !== "periph" || inst.name !== "USART3") {
      throw new RuntimeError(line, "Set huart.Instance = USART3 before HAL_UART_Init (only USART3 is wired to the ST-Link on this board)");
    }
    const msp = rt.program.funcs.get("HAL_UART_MspInit");
    if (msp) yield* rt.call(msp, [h]);
    const cfg = h.f.Init;
    const baud = isObj(cfg) ? num(cfg.f.BaudRate ?? 0, line) : 0;
    const mode = isObj(cfg) ? num(cfg.f.Mode ?? 0, line) : 0;
    if (!baud) throw new RuntimeError(line, "huart.Init.BaudRate is not set");
    modify(rt, "USART3", "CR1", 1, 0, line);
    rt.regWrite("USART3", "BRR", Math.floor((16_000_000 + baud / 2) / baud), undefined, line);
    modify(rt, "USART3", "CR1", 0x0c, mode & 0x0c, line);
    modify(rt, "USART3", "CR1", 0, 1, line);
    return 0;
  },

  *HAL_UART_MspInit() {
    return 0;
  },

  *HAL_UART_Transmit(rt, args, line) {
    const data = args[1];
    const size = num(args[2], line);
    if (!isArr(data)) throw new RuntimeError(line, "HAL_UART_Transmit needs a byte array or string");
    for (let i = 0; i < size; i++) {
      let guard = 0;
      while (!(rt.regRead("USART3", "ISR", undefined, line) & (1 << 7))) {
        yield null;
        if (++guard > 200000) return 3;
      }
      rt.regWrite("USART3", "TDR", data.a[i] ?? 0, undefined, line);
      yield null;
    }
    let guard = 0;
    while (!(rt.regRead("USART3", "ISR", undefined, line) & (1 << 6))) {
      yield null;
      if (++guard > 200000) return 3;
    }
    return 0;
  },

  *HAL_UART_Receive(rt, args, line) {
    const buf = args[1];
    const size = num(args[2], line);
    const timeout = num(args[3], line);
    if (!isArr(buf)) throw new RuntimeError(line, "HAL_UART_Receive needs a byte array");
    const start = rt.mcu.now;
    for (let i = 0; i < size; i++) {
      while (!(rt.regRead("USART3", "ISR", undefined, line) & (1 << 5))) {
        if (timeout !== 0xffffffff && rt.mcu.now - start > timeout) return 3;
        yield { delay: 1 };
      }
      buf.a[i] = rt.regRead("USART3", "RDR", undefined, line);
    }
    return 0;
  },
};

export function halBuiltin(name: string): Hal | undefined {
  return Object.prototype.hasOwnProperty.call(HAL, name) ? HAL[name] : undefined;
}

export { extiIrqForLine };
