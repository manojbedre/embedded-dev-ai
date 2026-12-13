// Plain-language explanations of each register, shown beside the editor.
// Written for this site, following the behaviour described in RM0410 (STM32F76xxx reference manual).

import { PERIPHERAL_BY_NAME, findRegister } from "./registers";

/** Longer notes per register, keyed by peripheral kind and register name. */
const ABOUT: Record<string, string> = {
  "RCC.CR":
    "Switches the clock sources on and tells you when each is stable. Set an ON bit, then wait for its RDY bit before using that clock. On the Nucleo the 8 MHz HSE comes from the ST-LINK as a finished clock signal, so set HSEBYP before HSEON.",
  "RCC.PLLCFGR":
    "The PLL multiplies a slow, clean clock up to a fast one: divide by M to get 1-2 MHz, multiply by N to get the VCO (100-432 MHz), divide by P for SYSCLK. For 216 MHz from the Nucleo's 8 MHz HSE: M = 4, N = 216, P = /2. Write it while the PLL is off.",
  "RCC.CFGR":
    "SW picks the CPU clock; SWS shows which one is really in use, so wait until SWS matches. HPRE, PPRE1 and PPRE2 divide the clock for the AHB, APB1 (max 54 MHz) and APB2 (max 108 MHz) buses. Timers on an APB bus that is divided get twice the bus clock.",
  "PWR.CR1":
    "Above 180 MHz the core needs a little more voltage headroom, called over-drive. Set ODEN, wait for ODRDY, set ODSWEN, wait for ODSWRDY, and only then switch to 216 MHz.",
  "PWR.CSR1": "Ready flags for over-drive. ODSWRDY = 1 means the core can now run above 180 MHz.",
  "FLASH.ACR":
    "Flash memory is slower than the CPU. LATENCY adds wait states so each read has time to finish: 1 per 30 MHz, 7 at 216 MHz. Raise it BEFORE speeding up and lower it only AFTER slowing down, or the CPU reads garbage and crashes.",
  "RCC.AHB1ENR":
    "Clock gates for the peripherals on the AHB1 bus, including every GPIO port. After reset almost all of them are off to save power. A peripheral with its clock off ignores writes and reads back 0, so turning on its bit here is always the first step.",
  "RCC.APB1ENR":
    "Clock gates for the slower APB1 bus: TIM2 to TIM7, USART2/3, UART4/5, I2C1 to I2C3 and more. Set the bit before touching that peripheral's registers.",
  "RCC.APB2ENR":
    "Clock gates for the APB2 bus: TIM1/TIM8, USART1/6, the ADCs, SPI1 and SYSCFG. SYSCFG is easy to forget: EXTI routing does nothing without it.",

  "GPIO.MODER":
    "Two bits per pin pick what the pin is: 00 input (the reset state for most pins), 01 general-purpose output, 10 alternate function (a peripheral such as a timer or UART drives it) or 11 analog (for the ADC). Pin n uses bits 2n+1:2n, so clear both bits with ~(3U << 2n) before setting the new value.",
  "GPIO.OTYPER":
    "One bit per pin: 0 push-pull (drives both high and low, the normal choice) or 1 open-drain (only pulls low; a pull-up resistor makes the high). I2C and shared lines need open-drain.",
  "GPIO.OSPEEDR":
    "Two bits per pin set how fast the output edges are. Faster edges allow higher frequencies but cause more noise. Low speed is fine for LEDs; use high for SPI clocks or fast PWM.",
  "GPIO.PUPDR":
    "Two bits per pin turn on an internal resistor: 00 none, 01 pull-up, 10 pull-down. Use one for buttons or open-drain lines so the input is never left floating.",
  "GPIO.IDR":
    "Read-only. Each bit is the level the pin has right now, 1 for high and 0 for low, whatever its mode. Read it to check buttons and digital inputs.",
  "GPIO.ODR":
    "The level each output pin drives. Writing it with |= or ^= is a read-modify-write, so an interrupt that changes the same port in between can be lost. BSRR avoids that.",
  "GPIO.BSRR":
    "Write-only and atomic. Writing 1 to bit n (0 to 15) sets pin n high, and writing 1 to bit n+16 sets it low. Zeros do nothing, so you never disturb other pins and need no read first.",
  "GPIO.AFR":
    "Alternate function selection, 4 bits per pin. AFR[0] covers pins 0 to 7 and AFR[1] pins 8 to 15. The number picks which peripheral gets the pin when MODER is 10: for example AF7 for USART3 on PD8/PD9, AF2 for TIM3/TIM4 and AF4 for I2C1. The datasheet's alternate function table lists them.",

  "SYSCFG.EXTICR":
    "Each EXTI line n can watch pin n of exactly one port. These four registers pick the port, 4 bits per line (0 = A, 1 = B, 2 = C ...). Line 13 lives in EXTICR[3] bits 7:4. The SYSCFG clock must be on.",
  "EXTI.IMR":
    "Interrupt mask: a 1 on bit n lets EXTI line n raise an interrupt. Without it, edges are ignored.",
  "EXTI.RTSR": "Rising-edge trigger: a 1 on bit n makes line n fire when its pin goes from 0 to 1.",
  "EXTI.FTSR": "Falling-edge trigger: a 1 on bit n makes line n fire when its pin goes from 1 to 0. Set both RTSR and FTSR to catch every change.",
  "EXTI.PR":
    "Pending flags, set by hardware when a line fires. Clear one by writing 1 to it (not 0). If the handler does not clear it, the interrupt fires again as soon as the handler returns.",
  "EXTI.EMR": "Event mask: a 1 on bit n lets line n generate an event (to wake the CPU from WFE) without an interrupt. Lessons here use IMR instead.",
  "EXTI.SWIER": "Writing 1 to bit n fires line n from software, which is handy for testing a handler.",

  "NVIC.ISER":
    "Interrupt set-enable in the Cortex-M7 core. IRQ n is bit n%32 of ISER[n/32]. A peripheral can flag an interrupt, but the CPU only takes it if the IRQ is enabled here. NVIC_EnableIRQ() writes this for you.",
  "NVIC.ICER": "Interrupt clear-enable: writing 1 to a bit disables that IRQ. Writing 0 does nothing.",

  "USART.CR1":
    "Main control: UE switches the USART on, TE and RE enable the transmitter and receiver, and RXNEIE/TXEIE/TCIE enable interrupts. Configure BRR and the other settings while UE is 0, then set UE last.",
  "USART.BRR":
    "Baud rate divider. With 16x oversampling, BRR = USART clock / baud. On this board the clock is 16 MHz after reset, so 115200 baud needs BRR = 139.",
  "USART.ISR":
    "Status flags. TXE (bit 7) means you can write the next byte to TDR. TC (bit 6) means the last byte has completely left. RXNE (bit 5) means a byte is waiting in RDR. ORE (bit 3) means a byte was lost because RDR was not read in time.",
  "USART.TDR": "Write a byte here to send it. Wait for TXE first, or the byte is lost.",
  "USART.RDR": "The last received byte. Reading it clears RXNE.",
  "USART.ICR": "Write 1 to clear a flag in ISR, for example ORECF (bit 3) after an overrun.",

  "TIM.CR1": "Counter control. CEN (bit 0) starts and stops counting. ARPE makes a new ARR value take effect only at the next update, which avoids glitches.",
  "TIM.PSC":
    "Prescaler. The counter ticks at timer clock / (PSC + 1). The new value is used only after an update event, so write EGR = UG after setting it.",
  "TIM.ARR":
    "Auto-reload. The counter counts 0, 1 ... ARR, then wraps to 0 and raises an update event. The period is (ARR + 1) ticks.",
  "TIM.CNT": "The counter itself. You can read it to measure time, or write it to restart from a value.",
  "TIM.SR":
    "Status flags. UIF (bit 0) is set at every update (wrap); CCxIF when channel x matches or captures. Clear a flag by writing 0 to it, for example TIM2->SR &= ~1U.",
  "TIM.DIER": "Interrupt enables. UIE (bit 0) raises an interrupt at every update. CCxIE per channel. The IRQ must also be enabled in the NVIC.",
  "TIM.EGR": "Write UG (bit 0) to force an update now: it reloads PSC and ARR, restarts the counter and sets UIF (clear it if you do not want an immediate interrupt).",
  "TIM.CCMR1":
    "Mode of channels 1 and 2. For PWM set OCxM to 110 (PWM mode 1: output high while CNT < CCRx) and OCxPE so a new CCRx applies at the next period.",
  "TIM.CCMR2": "Same as CCMR1, for channels 3 and 4.",
  "TIM.CCER": "Turns each channel's output on (CCxE) and sets its polarity (CCxP). The pin also needs MODER = 10 and the right AF number.",
  "TIM.CCR1": "Compare value for channel 1. In PWM mode 1 the duty cycle is CCR1 / (ARR + 1).",
  "TIM.CCR2": "Compare value for channel 2. In PWM mode 1 the duty cycle is CCR2 / (ARR + 1).",
  "TIM.CCR3": "Compare value for channel 3. In PWM mode 1 the duty cycle is CCR3 / (ARR + 1).",
  "TIM.CCR4": "Compare value for channel 4. In PWM mode 1 the duty cycle is CCR4 / (ARR + 1).",

  "ADC.CR2": "ADON (bit 0) powers the ADC. SWSTART (bit 30) starts a conversion and clears itself. CONT (bit 1) starts the next conversion automatically.",
  "ADC.SR": "EOC (bit 1) is set when a result is ready in DR. Reading DR clears it. OVR means a result was overwritten before you read it.",
  "ADC.SQR3": "The conversion sequence. SQ1 (bits 4:0) is the channel converted first, so for one channel just write its number here.",
  "ADC.SQR1": "L (bits 23:20) is the number of conversions in the sequence minus 1. 0 means one conversion.",
  "ADC.SMPR2": "Sample time for channels 0 to 9, 3 bits each. Longer sampling gives steadier readings from high-impedance sources like potentiometers.",
  "ADC.SMPR1": "Sample time for channels 10 to 18, 3 bits each.",
  "ADC.DR": "The conversion result: 0 for 0 V up to 4095 for 3.3 V at 12-bit resolution.",
  "ADC.CR1": "RES picks the resolution (12, 10, 8 or 6 bits); EOCIE raises an interrupt at every end of conversion; SCAN converts the whole sequence.",

  "I2C.CR1": "PE (bit 0) enables I2C1. Set TIMINGR while PE is 0. Clearing PE also resets a stuck bus state.",
  "I2C.CR2":
    "Describes one transfer: SADD is the slave address (7-bit address in bits 7:1, so shift it left by 1), RD_WRN the direction, NBYTES how many bytes, AUTOEND whether to send STOP automatically. Setting START sends the address.",
  "I2C.TIMINGR": "Clock timing for SCL. CubeMX or ST's calculator gives the value; 0x00303D5B is 100 kHz from 16 MHz.",
  "I2C.ISR":
    "TXIS: write the next byte to TXDR. RXNE: a byte is in RXDR. TC: NBYTES done, waiting for a repeated START or STOP. STOPF: the transfer ended. NACKF: nobody answered, usually a wrong address.",
  "I2C.ICR": "Write 1 to clear STOPF (bit 5) or NACKF (bit 4).",
  "I2C.TXDR": "The next byte to send. Write it only when TXIS is set.",
  "I2C.RXDR": "The received byte. Reading it clears RXNE.",

  "SPI.CR1":
    "MSTR makes the STM32 the master. BR sets the clock (PCLK / 2^(BR+1)). CPOL/CPHA choose the SPI mode the device expects. With software chip select set SSM and SSI together, or the SPI reports a mode fault. SPE switches it on.",
  "SPI.CR2": "DS sets the frame size (0111 = 8 bits). FRXTH = 1 makes RXNE appear after one byte, which you want for 8-bit frames.",
  "SPI.SR": "TXE: room to write the next byte. RXNE: a received byte is waiting. BSY: a transfer is in progress. FRLVL: how many bytes wait in the receive FIFO.",
  "SPI.DR":
    "Write to send, read to receive. SPI always does both at once, so read DR after every byte. On the F7, use an 8-bit access, *(volatile uint8_t *)&SPI1->DR, or a 16-bit write sends two bytes.",
};

/** Section title in RM0410 for a register, such as "GPIO port mode register (GPIOx_MODER)". */
const SECTION_NAMES: Record<string, string> = {
  "GPIO.MODER": "GPIO port mode register", "GPIO.OTYPER": "GPIO port output type register", "GPIO.OSPEEDR": "GPIO port output speed register",
  "GPIO.PUPDR": "GPIO port pull-up/pull-down register", "GPIO.IDR": "GPIO port input data register", "GPIO.ODR": "GPIO port output data register",
  "GPIO.BSRR": "GPIO port bit set/reset register", "GPIO.AFR": "GPIO alternate function low/high register",
};

export interface RegisterInfo {
  periph: string;
  reg: string;
  index?: number;
  kind: string;
  address: number;
  reset: number;
  access: string;
  desc: string;
  about: string;
  section: string;
}

export function registerInfo(periph: string, reg: string, index?: number): RegisterInfo | null {
  const p = PERIPHERAL_BY_NAME[periph];
  const r = findRegister(periph, reg);
  if (!p || !r) return null;
  const kind = p.kind;
  const typeName = kind === "GPIO" ? "GPIOx" : kind === "TIM" ? "TIMx" : kind === "USART" ? "USARTx" : kind === "I2C" ? "I2Cx" : kind === "SPI" ? "SPIx" : kind === "NVIC" ? "NVIC" : kind;
  const regName = kind === "GPIO" && reg === "AFR" ? (index === 1 ? "AFRH" : "AFRL") : reg;
  const title = SECTION_NAMES[`${kind}.${reg}`] ?? r.desc.split(":")[0];
  const doc = kind === "NVIC" ? "PM0253 (Cortex-M7 programming manual)" : "RM0410";
  return {
    periph,
    reg,
    index,
    kind,
    address: p.base + r.offset + (index ?? 0) * 4,
    reset: r.reset,
    access: { rw: "read/write", r: "read-only", w: "write-only", rc_w1: "read, write 1 to clear" }[r.access],
    desc: r.desc,
    about: ABOUT[`${kind}.${reg}`] ?? r.desc,
    section: `${doc}: ${title} (${typeName}_${regName})`,
  };
}

/** The PERIPH->REG under (or nearest to) the caret on a line of code. */
export function registerAt(line: string, col: number): { periph: string; reg: string; index?: number } | null {
  const re = /\b([A-Z][A-Z0-9]*)->([A-Z][A-Z0-9_]*)(?:\[(\d+)\])?/g;
  let best: { periph: string; reg: string; index?: number; dist: number } | null = null;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    if (!PERIPHERAL_BY_NAME[m[1]] || !findRegister(m[1], m[2])) continue;
    const start = m.index;
    const end = m.index + m[0].length;
    const dist = col < start ? start - col : col > end ? col - end : 0;
    if (!best || dist < best.dist) best = { periph: m[1], reg: m[2], index: m[3] !== undefined ? Number(m[3]) : undefined, dist };
  }
  return best ? { periph: best.periph, reg: best.reg, index: best.index } : null;
}

/** Bit positions a line of code shifts to, such as 28 in (1U << 28) or 6 in (3U << (3 * 2)). */
export function shiftedBits(line: string): Set<number> {
  const out = new Set<number>();
  const re = /<<\s*(\(?[\d\s*+\-()]+\)?)/g;
  for (let m = re.exec(line); m; m = re.exec(line)) {
    const expr = m[1].trim();
    if (!/^[\d\s*+\-()]+$/.test(expr)) continue;
    let opens = 0;
    let cut = expr.length;
    for (let i = 0; i < expr.length; i++) {
      if (expr[i] === "(") opens++;
      else if (expr[i] === ")") { if (--opens < 0) { cut = i; break; } }
    }
    try {
      const v = Function(`"use strict"; return (${expr.slice(0, cut)});`)();
      if (Number.isInteger(v) && v >= 0 && v < 32) out.add(v);
    } catch { /* not a plain number */ }
  }
  return out;
}
