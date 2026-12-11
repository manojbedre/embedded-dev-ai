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
  GPIO_AF1_TIM2: 1,
  GPIO_AF2_TIM3: 2,
  GPIO_AF2_TIM4: 2,
  TIM_COUNTERMODE_UP: 0,
  TIM_CLOCKDIVISION_DIV1: 0,
  TIM_AUTORELOAD_PRELOAD_DISABLE: 0,
  TIM_AUTORELOAD_PRELOAD_ENABLE: 0x80,
  TIM_OCMODE_TIMING: 0,
  TIM_OCMODE_TOGGLE: 0x30,
  TIM_OCMODE_PWM1: 0x60,
  TIM_OCMODE_PWM2: 0x70,
  TIM_OCPOLARITY_HIGH: 0,
  TIM_OCPOLARITY_LOW: 2,
  TIM_OCFAST_DISABLE: 0,
  TIM_CHANNEL_1: 0,
  TIM_CHANNEL_2: 4,
  TIM_CHANNEL_3: 8,
  TIM_CHANNEL_4: 12,
  ENABLE: 1,
  DISABLE: 0,
  ...Object.fromEntries(Array.from({ length: 19 }, (_, i) => [`ADC_CHANNEL_${i}`, i])),
  ADC_RESOLUTION_12B: 0,
  ADC_RESOLUTION_10B: 0x01000000,
  ADC_RESOLUTION_8B: 0x02000000,
  ADC_RESOLUTION_6B: 0x03000000,
  ADC_DATAALIGN_RIGHT: 0,
  ADC_SOFTWARE_START: 0x0f000001,
  ADC_CLOCK_SYNC_PCLK_DIV2: 0,
  ADC_EOC_SINGLE_CONV: 1,
  ADC_SAMPLETIME_3CYCLES: 0,
  ADC_SAMPLETIME_15CYCLES: 1,
  ADC_SAMPLETIME_28CYCLES: 2,
  ADC_SAMPLETIME_56CYCLES: 3,
  ADC_SAMPLETIME_84CYCLES: 4,
  ADC_SAMPLETIME_112CYCLES: 5,
  ADC_SAMPLETIME_144CYCLES: 6,
  ADC_SAMPLETIME_480CYCLES: 7,
  GPIO_AF4_I2C1: 4,
  GPIO_AF5_SPI1: 5,
  I2C_ADDRESSINGMODE_7BIT: 1,
  I2C_DUALADDRESS_DISABLE: 0,
  I2C_GENERALCALL_DISABLE: 0,
  I2C_NOSTRETCH_DISABLE: 0,
  I2C_MEMADD_SIZE_8BIT: 1,
  SPI_MODE_MASTER: 0x104,
  SPI_DIRECTION_2LINES: 0,
  SPI_DATASIZE_8BIT: 0x700,
  SPI_POLARITY_LOW: 0,
  SPI_POLARITY_HIGH: 2,
  SPI_PHASE_1EDGE: 0,
  SPI_PHASE_2EDGE: 1,
  SPI_NSS_SOFT: 0x200,
  SPI_FIRSTBIT_MSB: 0,
  SPI_TIMODE_DISABLE: 0,
  SPI_CRCCALCULATION_DISABLE: 0,
  ...Object.fromEntries([2, 4, 8, 16, 32, 64, 128, 256].map((d, i) => [`SPI_BAUDRATEPRESCALER_${d}`, i << 3])),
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

/** Wait until any bit in mask is set in I2C1->ISR; NACK ends the wait with an error. */
function* i2cWait(rt: Runtime, mask: number, line: number): Gen<number> {
  for (let guard = 0; guard < 200000; guard++) {
    const isr = rt.regRead("I2C1", "ISR", undefined, line);
    if (isr & (1 << 4)) {
      rt.regWrite("I2C1", "ICR", (1 << 4) | (1 << 5), undefined, line);
      return 1;
    }
    if (isr & mask) return 0;
    yield null;
  }
  return 3;
}

/** HAL addresses are already shifted left by one, as in the real HAL. */
function* i2cWrite(rt: Runtime, addr: number, bytes: number[], autoend: boolean, line: number): Gen<number> {
  if (!(rt.regRead("I2C1", "CR1", undefined, line) & 1)) return 1;
  rt.regWrite("I2C1", "CR2", (addr & 0x3fe) | (bytes.length << 16) | (autoend ? 1 << 25 : 0) | (1 << 13), undefined, line);
  for (const b of bytes) {
    const st = yield* i2cWait(rt, 1 << 1, line);
    if (st) return st;
    rt.regWrite("I2C1", "TXDR", b, undefined, line);
  }
  const st = yield* i2cWait(rt, autoend ? 1 << 5 : 1 << 6, line);
  if (st) return st;
  if (autoend) rt.regWrite("I2C1", "ICR", 1 << 5, undefined, line);
  return 0;
}

function* i2cRead(rt: Runtime, addr: number, buf: ArrVal, size: number, line: number): Gen<number> {
  rt.regWrite("I2C1", "CR2", (addr & 0x3fe) | (1 << 10) | (size << 16) | (1 << 25) | (1 << 13), undefined, line);
  for (let i = 0; i < size; i++) {
    const st = yield* i2cWait(rt, 1 << 2, line);
    if (st) return st;
    buf.a[i] = rt.regRead("I2C1", "RXDR", undefined, line);
  }
  const st = yield* i2cWait(rt, 1 << 5, line);
  if (st) return st;
  rt.regWrite("I2C1", "ICR", 1 << 5, undefined, line);
  return 0;
}

function* spiXfer(rt: Runtime, tx: ArrVal | null, rx: ArrVal | null, size: number, line: number): Gen<number> {
  if (!(rt.regRead("SPI1", "CR1", undefined, line) & (1 << 6))) modify(rt, "SPI1", "CR1", 0, 1 << 6, line);
  for (let i = 0; i < size; i++) {
    let guard = 0;
    while (!(rt.regRead("SPI1", "SR", undefined, line) & 2)) { yield null; if (++guard > 200000) return 3; }
    rt.regWrite("SPI1", "DR", tx ? num(tx.a[i] ?? 0, line) : 0xff, undefined, line, 8);
    guard = 0;
    while (!(rt.regRead("SPI1", "SR", undefined, line) & 1)) { yield null; if (++guard > 200000) return 3; }
    const v = rt.regRead("SPI1", "DR", undefined, line, 8);
    if (rx) rx.a[i] = v;
    yield null;
  }
  return 0;
}

/** TIM handle (&htim) to the peripheral name in htim.Instance. */
function timInstance(h: Val, line: number): string {
  if (!isObj(h)) throw new RuntimeError(line, "Expected &htim, a TIM_HandleTypeDef");
  const inst = h.f.Instance;
  if (!inst || typeof inst !== "object" || inst.t !== "periph" || !/^TIM[234]$/.test(inst.name)) {
    throw new RuntimeError(line, "Set htim.Instance to TIM2, TIM3 or TIM4 first");
  }
  return inst.name;
}

function timChannel(c: number, line: number): number {
  if (c !== 0 && c !== 4 && c !== 8 && c !== 12) throw new RuntimeError(line, "Use TIM_CHANNEL_1 to TIM_CHANNEL_4");
  return c / 4 + 1;
}

function timBaseConfig(rt: Runtime, h: Val, tim: string, line: number) {
  const init = isObj(h) ? h.f.Init : undefined;
  const get = (n: string) => (init && isObj(init) ? num(init.f[n] ?? 0, line) : 0);
  modify(rt, tim, "CR1", 0x80 | 0x70, get("AutoReloadPreload") & 0x80, line);
  rt.regWrite(tim, "ARR", get("Period"), undefined, line);
  rt.regWrite(tim, "PSC", get("Prescaler"), undefined, line);
  rt.regWrite(tim, "EGR", 1, undefined, line);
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
  __HAL_RCC_ADC1_CLK_ENABLE: clockEnable("APB2ENR", 8),

  *HAL_ADC_Init(rt, args, line) {
    const h = args[0];
    if (!isObj(h) || !h.f.Instance || typeof h.f.Instance !== "object" || h.f.Instance.t !== "periph" || h.f.Instance.name !== "ADC1") {
      throw new RuntimeError(line, "Set hadc.Instance = ADC1 before HAL_ADC_Init");
    }
    const msp = rt.program.funcs.get("HAL_ADC_MspInit");
    if (msp) yield* rt.call(msp, [h]);
    const init = h.f.Init;
    const get = (n: string) => (init && isObj(init) ? num(init.f[n] ?? 0, line) : 0);
    modify(rt, "ADC1", "CR1", (3 << 24) | (1 << 8), (get("Resolution") & (3 << 24)) | (get("ScanConvMode") ? 1 << 8 : 0), line);
    modify(rt, "ADC1", "CR2", (1 << 1) | (1 << 11), (get("ContinuousConvMode") ? 2 : 0) | (get("DataAlign") & (1 << 11)), line);
    const n = Math.max(1, get("NbrOfConversion"));
    modify(rt, "ADC1", "SQR1", 0xf << 20, (n - 1) << 20, line);
    return 0;
  },
  *HAL_ADC_MspInit() { return 0; },
  *HAL_ADC_ConfigChannel(rt, args, line) {
    const ch = field(args[1], "Channel", line);
    const rank = field(args[1], "Rank", line) || 1;
    const smp = field(args[1], "SamplingTime", line) & 7;
    if (ch < 10) modify(rt, "ADC1", "SMPR2", 7 << (ch * 3), smp << (ch * 3), line);
    else modify(rt, "ADC1", "SMPR1", 7 << ((ch - 10) * 3), smp << ((ch - 10) * 3), line);
    if (rank >= 1 && rank <= 6) modify(rt, "ADC1", "SQR3", 0x1f << ((rank - 1) * 5), ch << ((rank - 1) * 5), line);
    return 0;
  },
  *HAL_ADC_Start(rt, _args, line) {
    modify(rt, "ADC1", "CR2", 0, 1, line);
    modify(rt, "ADC1", "CR2", 0, 1 << 30, line);
    return 0;
  },
  *HAL_ADC_Stop(rt, _args, line) {
    modify(rt, "ADC1", "CR2", 1, 0, line);
    return 0;
  },
  *HAL_ADC_PollForConversion(rt, args, line) {
    const timeout = num(args[1] ?? 0xffffffff, line);
    const start = rt.mcu.now;
    while (!(rt.regRead("ADC1", "SR", undefined, line) & 2)) {
      if (timeout !== 0xffffffff && rt.mcu.now - start > timeout) return 3;
      yield null;
    }
    return 0;
  },
  *HAL_ADC_GetValue(rt, _args, line) {
    return rt.regRead("ADC1", "DR", undefined, line);
  },
  __HAL_RCC_I2C1_CLK_ENABLE: clockEnable("APB1ENR", 21),
  __HAL_RCC_SPI1_CLK_ENABLE: clockEnable("APB2ENR", 12),

  *HAL_I2C_Init(rt, args, line) {
    const h = args[0];
    if (!isObj(h) || !h.f.Instance || typeof h.f.Instance !== "object" || h.f.Instance.t !== "periph" || h.f.Instance.name !== "I2C1") {
      throw new RuntimeError(line, "Set hi2c1.Instance = I2C1 before HAL_I2C_Init");
    }
    const msp = rt.program.funcs.get("HAL_I2C_MspInit");
    if (msp) yield* rt.call(msp, [h]);
    const init = h.f.Init;
    modify(rt, "I2C1", "CR1", 1, 0, line);
    rt.regWrite("I2C1", "TIMINGR", init && isObj(init) ? num(init.f.Timing ?? 0, line) : 0, undefined, line);
    modify(rt, "I2C1", "CR1", 0, 1, line);
    return 0;
  },
  *HAL_I2C_MspInit() { return 0; },
  *HAL_I2C_Master_Transmit(rt, args, line) {
    const addr = num(args[1], line);
    const data = args[2];
    const size = num(args[3], line);
    if (!isArr(data)) throw new RuntimeError(line, "HAL_I2C_Master_Transmit needs a byte array");
    return yield* i2cWrite(rt, addr, data.a.slice(0, size).map((v) => num(v, line)), true, line);
  },
  *HAL_I2C_Master_Receive(rt, args, line) {
    const buf = args[2];
    if (!isArr(buf)) throw new RuntimeError(line, "HAL_I2C_Master_Receive needs a byte array");
    return yield* i2cRead(rt, num(args[1], line), buf, num(args[3], line), line);
  },
  *HAL_I2C_Mem_Read(rt, args, line) {
    const addr = num(args[1], line);
    const mem = num(args[2], line);
    const buf = args[4];
    if (!isArr(buf)) throw new RuntimeError(line, "HAL_I2C_Mem_Read needs a byte array");
    const st = yield* i2cWrite(rt, addr, [mem], false, line);
    if (st) return st;
    return yield* i2cRead(rt, addr, buf, num(args[5], line), line);
  },
  *HAL_I2C_IsDeviceReady(rt, args, line) {
    return yield* i2cWrite(rt, num(args[1], line), [], true, line);
  },

  *HAL_SPI_Init(rt, args, line) {
    const h = args[0];
    if (!isObj(h) || !h.f.Instance || typeof h.f.Instance !== "object" || h.f.Instance.t !== "periph" || h.f.Instance.name !== "SPI1") {
      throw new RuntimeError(line, "Set hspi1.Instance = SPI1 before HAL_SPI_Init");
    }
    const msp = rt.program.funcs.get("HAL_SPI_MspInit");
    if (msp) yield* rt.call(msp, [h]);
    const init = h.f.Init;
    const get = (n: string) => (init && isObj(init) ? num(init.f[n] ?? 0, line) : 0);
    modify(rt, "SPI1", "CR1", 1 << 6, 0, line);
    rt.regWrite("SPI1", "CR1", get("Mode") | get("CLKPolarity") | get("CLKPhase") | get("NSS") | get("BaudRatePrescaler") | get("FirstBit"), undefined, line);
    const ds = get("DataSize") || 0x700;
    rt.regWrite("SPI1", "CR2", ds | (ds <= 0x700 ? 1 << 12 : 0), undefined, line);
    return 0;
  },
  *HAL_SPI_MspInit() { return 0; },
  *HAL_SPI_TransmitReceive(rt, args, line) {
    const tx = args[1];
    const rx = args[2];
    if (!isArr(tx) || !isArr(rx)) throw new RuntimeError(line, "HAL_SPI_TransmitReceive needs two byte arrays");
    return yield* spiXfer(rt, tx, rx, num(args[3], line), line);
  },
  *HAL_SPI_Transmit(rt, args, line) {
    const tx = args[1];
    if (!isArr(tx)) throw new RuntimeError(line, "HAL_SPI_Transmit needs a byte array");
    return yield* spiXfer(rt, tx, null, num(args[2], line), line);
  },
  *HAL_SPI_Receive(rt, args, line) {
    const rx = args[1];
    if (!isArr(rx)) throw new RuntimeError(line, "HAL_SPI_Receive needs a byte array");
    return yield* spiXfer(rt, null, rx, num(args[2], line), line);
  },
  __HAL_RCC_TIM2_CLK_ENABLE: clockEnable("APB1ENR", 0),
  __HAL_RCC_TIM3_CLK_ENABLE: clockEnable("APB1ENR", 1),
  __HAL_RCC_TIM4_CLK_ENABLE: clockEnable("APB1ENR", 2),

  *HAL_TIM_Base_Init(rt, args, line) {
    const tim = timInstance(args[0], line);
    const msp = rt.program.funcs.get("HAL_TIM_Base_MspInit");
    if (msp) yield* rt.call(msp, [args[0]]);
    timBaseConfig(rt, args[0], tim, line);
    return 0;
  },
  *HAL_TIM_PWM_Init(rt, args, line) {
    const tim = timInstance(args[0], line);
    const msp = rt.program.funcs.get("HAL_TIM_PWM_MspInit") ?? rt.program.funcs.get("HAL_TIM_Base_MspInit");
    if (msp) yield* rt.call(msp, [args[0]]);
    timBaseConfig(rt, args[0], tim, line);
    return 0;
  },
  *HAL_TIM_Base_MspInit() { return 0; },
  *HAL_TIM_PWM_MspInit() { return 0; },
  *HAL_TIM_Base_Start(rt, args, line) {
    modify(rt, timInstance(args[0], line), "CR1", 0, 1, line);
    return 0;
  },
  *HAL_TIM_Base_Start_IT(rt, args, line) {
    const tim = timInstance(args[0], line);
    modify(rt, tim, "DIER", 0, 1, line);
    modify(rt, tim, "CR1", 0, 1, line);
    return 0;
  },
  *HAL_TIM_Base_Stop_IT(rt, args, line) {
    const tim = timInstance(args[0], line);
    modify(rt, tim, "DIER", 1, 0, line);
    modify(rt, tim, "CR1", 1, 0, line);
    return 0;
  },
  *HAL_TIM_IRQHandler(rt, args, line) {
    const tim = timInstance(args[0], line);
    const sr = rt.regRead(tim, "SR", undefined, line);
    const dier = rt.regRead(tim, "DIER", undefined, line);
    if (sr & dier & 1) {
      rt.regWrite(tim, "SR", ~1 >>> 0, undefined, line);
      const cb = rt.program.funcs.get("HAL_TIM_PeriodElapsedCallback");
      if (cb) yield* rt.call(cb, [args[0]]);
    }
    return 0;
  },
  *HAL_TIM_PWM_ConfigChannel(rt, args, line) {
    const tim = timInstance(args[0], line);
    const ch = timChannel(num(args[2], line), line);
    const mode = field(args[1], "OCMode", line);
    const pulse = field(args[1], "Pulse", line);
    const pol = field(args[1], "OCPolarity", line);
    const reg = ch <= 2 ? "CCMR1" : "CCMR2";
    const sh = ch % 2 === 1 ? 0 : 8;
    modify(rt, tim, "CCER", 1 << ((ch - 1) * 4), 0, line);
    modify(rt, tim, reg, 0xff << sh, (mode | 0x08) << sh, line);
    modify(rt, tim, "CCER", 2 << ((ch - 1) * 4), (pol & 2) << ((ch - 1) * 4), line);
    rt.regWrite(tim, `CCR${ch}`, pulse, undefined, line);
    return 0;
  },
  *HAL_TIM_PWM_Start(rt, args, line) {
    const tim = timInstance(args[0], line);
    const ch = timChannel(num(args[1], line), line);
    modify(rt, tim, "CCER", 0, 1 << ((ch - 1) * 4), line);
    modify(rt, tim, "CR1", 0, 1, line);
    return 0;
  },
  *HAL_TIM_PWM_Stop(rt, args, line) {
    const tim = timInstance(args[0], line);
    const ch = timChannel(num(args[1], line), line);
    modify(rt, tim, "CCER", 1 << ((ch - 1) * 4), 0, line);
    return 0;
  },
  *__HAL_TIM_SET_COMPARE(rt, args, line) {
    const tim = timInstance(args[0], line);
    const ch = timChannel(num(args[1], line), line);
    rt.regWrite(tim, `CCR${ch}`, num(args[2], line), undefined, line);
    return 0;
  },
  *__HAL_TIM_GET_COUNTER(rt, args, line) {
    return rt.regRead(timInstance(args[0], line), "CNT", undefined, line);
  },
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
