// A tiny live-view monitor linked into flashed programs. It runs from the 1 ms SysTick:
// every 20 ms it sends the pin levels of ports A..G over USART3 (the ST-LINK's virtual
// COM port) in the same 'I' frame the bridge firmware uses, and it answers the website's
// ping with version 0x80 | 3, which means "a learner's own program is running".
// It sends one byte per tick, so it never blocks the learner's code.
// Written in the lesson C subset, so the flash compiler builds it like any other code.

export const MONITOR_VERSION = 0x80 | 3;

export const MONITOR_SOURCE = `
int __eda_buf[20];
int __eda_len;
int __eda_pos;
int __eda_ms;
int __eda_pong;

void __eda_monitor_init(void) {
  RCC->AHB1ENR |= (1 << 3);
  RCC->APB1ENR |= (1 << 18);
  GPIOD->MODER = (GPIOD->MODER & ~(0xF << 16)) | (0xA << 16);
  GPIOD->AFR[1] = (GPIOD->AFR[1] & ~0xFF) | 0x77;
  USART3->BRR = 139;
  USART3->CR1 = 0xD;
}

void __eda_frame(int cmd, int len) {
  int check = cmd ^ len;
  __eda_buf[0] = 0xA5;
  __eda_buf[1] = cmd;
  __eda_buf[2] = len;
  for (int i = 0; i < len; i++) check ^= __eda_buf[3 + i];
  __eda_buf[3 + len] = check & 0xFF;
  __eda_len = len + 4;
  __eda_pos = 0;
}

void __eda_put(int i, int v) {
  __eda_buf[3 + i * 2] = v & 0xFF;
  __eda_buf[4 + i * 2] = (v >> 8) & 0xFF;
}

void __eda_monitor(void) {
  RCC->AHB1ENR |= (1 << 3);
  RCC->APB1ENR |= (1 << 18);
  if ((GPIOD->MODER & (0xF << 16)) != (0xA << 16)) __eda_monitor_init();
  // The website's ping (A5 50 00 50) arrives faster than this 1 ms loop can read it, so the
  // UART overruns and only the first byte survives. Any incoming byte therefore counts as a
  // ping: the website only ever sends to this program to ask who is there.
  if (USART3->ISR & (1 << 3)) { USART3->ICR = (1 << 3); __eda_pong = 1; }
  if (USART3->ISR & (1 << 5)) { USART3->RDR; __eda_pong = 1; }
  __eda_ms++;
  if (__eda_pos < __eda_len) {
    if (USART3->ISR & (1 << 7)) {
      USART3->TDR = __eda_buf[__eda_pos];
      __eda_pos++;
    }
    return;
  }
  if (__eda_pong) {
    __eda_pong = 0;
    __eda_buf[3] = 0x45; __eda_buf[4] = 0x44; __eda_buf[5] = 0x41; __eda_buf[6] = 0x31; __eda_buf[7] = ${MONITOR_VERSION};
    __eda_frame(0x70, 5);
    return;
  }
  if (__eda_ms >= 20) {
    __eda_ms = 0;
    __eda_put(0, GPIOA->IDR);
    __eda_put(1, GPIOB->IDR);
    __eda_put(2, GPIOC->IDR);
    __eda_put(3, GPIOD->IDR & ~(3 << 8));
    __eda_put(4, GPIOE->IDR);
    __eda_put(5, GPIOF->IDR);
    __eda_put(6, GPIOG->IDR);
    __eda_frame(0x49, 14);
  }
}
`;

/**
 * Shared-UART version, for programs that use USART3 themselves (the UART lesson, the Advanced
 * projects). It never reads the receiver, so every byte you type still reaches the program.
 * Every 50 ms it sends a whole frame at once (about 1.6 ms) so frames never mix with the
 * program's text, then adds the tick it missed. Every 500 ms it also announces itself, so
 * the website can recognise it without sending a ping the program would receive.
 * The compiler wraps the program's own USART3->TDR writes so they can't land inside a frame.
 */
export const SHARED_MONITOR_SOURCE = `
int __eda_ms;
int __eda_hello;
int __eda_tick_fix;

void __eda_monitor_init(void) {
  RCC->AHB1ENR |= (1 << 3);
  RCC->APB1ENR |= (1 << 18);
  GPIOD->MODER = (GPIOD->MODER & ~(0xF << 16)) | (0xA << 16);
  GPIOD->AFR[1] = (GPIOD->AFR[1] & ~0xFF) | 0x77;
  USART3->BRR = 139;
  USART3->CR1 = 0xD;
}

int __eda_sendb(int b, int check) {
  while (!(USART3->ISR & (1 << 7))) { }
  USART3->TDR = b & 0xFF;
  return check ^ (b & 0xFF);
}

void __eda_sendw(int v) {
  __eda_sendb(v, 0);
  __eda_sendb(v >> 8, 0);
}

int __eda_x2(int v) { return (v & 0xFF) ^ ((v >> 8) & 0xFF); }

void __eda_monitor(void) {
  int x;
  RCC->AHB1ENR |= (1 << 3);
  RCC->APB1ENR |= (1 << 18);
  if (!(USART3->CR1 & 1)) return;   // the program hasn't switched the UART on (yet)
  if ((RCC->AHB1ENR & (1 << 21)) && (DMA1_Stream3->CR & 1)) return;   // its DMA is sending: don't mix bytes in
  __eda_ms++;
  __eda_hello++;
  if (__eda_hello >= 500) {
    __eda_hello = 0;
    __eda_sendb(0xA5, 0);
    x = __eda_sendb(0x70, 0);
    x = __eda_sendb(5, x);
    x = __eda_sendb(0x45, x); x = __eda_sendb(0x44, x); x = __eda_sendb(0x41, x); x = __eda_sendb(0x31, x);
    x = __eda_sendb(${MONITOR_VERSION}, x);
    __eda_sendb(x, 0);
    __eda_tick_fix = 1;
  }
  if (__eda_ms >= 50) {
    int a = GPIOA->IDR & 0xFFFF;
    int b = GPIOB->IDR & 0xFFFF;
    int c = GPIOC->IDR & 0xFFFF;
    int d = GPIOD->IDR & ~(3 << 8) & 0xFFFF;
    int e = GPIOE->IDR & 0xFFFF;
    int f = GPIOF->IDR & 0xFFFF;
    int g = GPIOG->IDR & 0xFFFF;
    __eda_ms = 0;
    x = 0x49 ^ 14 ^ __eda_x2(a) ^ __eda_x2(b) ^ __eda_x2(c) ^ __eda_x2(d) ^ __eda_x2(e) ^ __eda_x2(f) ^ __eda_x2(g);
    __eda_sendb(0xA5, 0);
    __eda_sendb(0x49, 0);
    __eda_sendb(14, 0);
    __eda_sendw(a); __eda_sendw(b); __eda_sendw(c); __eda_sendw(d); __eda_sendw(e); __eda_sendw(f); __eda_sendw(g);
    __eda_sendb(x, 0);
    __eda_tick_fix = 1;
  }
}
`;

/** Shared mode: the program uses USART3 too. Not possible when it brings its own SysTick_Handler. */
export function monitorMode(src: string, funcs: Set<string>): "own" | "shared" | null {
  if (funcs.has("SysTick_Handler")) return null;
  if (/\bHAL_UART|\bhuart/.test(src)) return null;
  return /\bUSART3\b/.test(src) || funcs.has("USART3_IRQHandler") ? "shared" : "own";
}

/**
 * Linked when a program writes RCC->CFGR. After every such write it works out the new HCLK
 * from the RCC registers, keeps SysTick at 1 ms, and (when the live view owns USART3) keeps
 * its link at 115200 baud.
 */
export function clockSource(ownUart: boolean): string {
  return `
void __eda_clock_changed(void) {
  int cfgr = RCC->CFGR;
  int sws = (cfgr >> 2) & 3;
  int f = 16000000;
  if (sws == 1) f = 8000000;
  if (sws == 2) {
    int pll = RCC->PLLCFGR;
    int m = pll & 0x3F;
    int n = (pll >> 6) & 0x1FF;
    int p = (((pll >> 16) & 3) + 1) * 2;
    int src = 16000000;
    if (pll & (1 << 22)) src = 8000000;
    if (m > 0) f = src / m * n / p;
  }
  int hpre = (cfgr >> 4) & 15;
  if (hpre >= 12) f = f >> (hpre - 6);
  else if (hpre >= 8) f = f >> (hpre - 7);
  __eda_set_systick(f / 1000 - 1);
${ownUart ? `  int ppre1 = (cfgr >> 10) & 7;
  int pclk1 = f;
  if (ppre1 >= 4) pclk1 = f >> (ppre1 - 3);
  USART3->CR1 &= ~1;
  USART3->BRR = (pclk1 + 57600) / 115200;
  USART3->CR1 |= 1;` : ""}
}
`;
}

/**
 * Virtual knobs for flashed programs that share USART3 but never read it. The website sends
 * A5 'K' 03 ch lo hi check; from then on ADC1->DR reads of channel ch return that value instead
 * of the pin's (0xFFFF hands the channel back to the real pin).
 */
export const KNOB_SOURCE = `
int __eda_knob[20];
int __eda_knob_on;
int __eda_rx_state;
int __eda_rx_n;
int __eda_rx_buf[4];
int __eda_ping;
int __eda_vmask[7];
int __eda_vval[7];

void __eda_knob_poll(void) {
  if (!(USART3->CR1 & (1 << 5))) USART3->CR1 |= (1 << 5);
  NVIC_EnableIRQ(USART3_IRQn);
}

void __eda_knob_byte(int b) {
  if (__eda_rx_state == 0) {
    if (b == 0xA5) __eda_rx_state = 1;
  } else if (__eda_rx_state == 1) {
    if (b == 0x4B) __eda_rx_state = 2;
    else if (b == 0x50) __eda_rx_state = 5;
    else __eda_rx_state = 0;
  } else if (__eda_rx_state == 5) {
    if (b == 0) __eda_rx_state = 6; else __eda_rx_state = 0;
  } else if (__eda_rx_state == 6) {
    if (b == 0x50) __eda_ping = 1;   // the website's ping: A5 50 00 50
    __eda_rx_state = 0;
  } else if (__eda_rx_state == 2) {
    __eda_rx_n = 0;
    if (b == 3) __eda_rx_state = 3; else __eda_rx_state = 0;
  } else {
    __eda_rx_buf[__eda_rx_n] = b;
    __eda_rx_n++;
    if (__eda_rx_n == 4) {
      __eda_rx_state = 0;
      int ch = __eda_rx_buf[0];
      int v = __eda_rx_buf[1] | (__eda_rx_buf[2] << 8);
      int check = 0x4B ^ 3 ^ ch ^ __eda_rx_buf[1] ^ __eda_rx_buf[2];
      if ((check & 0xFF) == __eda_rx_buf[3] && ch < 20) {
        if (v == 0xFFFF) __eda_knob_on &= ~(1 << ch);
        else { __eda_knob[ch] = v & 0xFFF; __eda_knob_on |= (1 << ch); }
      } else if ((check & 0xFF) == __eda_rx_buf[3] && ch >= 0x40 && ch < 0xB0) {
        // A virtual button on the website: 0x40 + port * 16 + pin, value = level, 0xFFFF = let go.
        int port = (ch - 0x40) >> 4;
        int bit = 1 << ((ch - 0x40) & 15);
        if (v == 0xFFFF) __eda_vmask[port] &= ~bit;
        else {
          __eda_vmask[port] |= bit;
          if (v) __eda_vval[port] |= bit; else __eda_vval[port] &= ~bit;
        }
      }
    }
  }
}

void USART3_IRQHandler(void) {
  if (USART3->ISR & (1 << 3)) USART3->ICR = (1 << 3);
  if (USART3->ISR & (1 << 5)) __eda_knob_byte(USART3->RDR & 0xFF);
}

int __eda_idr(int port) {
  int v = 0;
  if (port == 0) v = GPIOA->IDR;
  else if (port == 1) v = GPIOB->IDR;
  else if (port == 2) v = GPIOC->IDR;
  else if (port == 3) v = GPIOD->IDR;
  else if (port == 4) v = GPIOE->IDR;
  else if (port == 5) v = GPIOF->IDR;
  else v = GPIOG->IDR;
  return (v & ~__eda_vmask[port]) | (__eda_vval[port] & __eda_vmask[port]);
}

int __eda_adc_dr(void) {
  int v = ADC1->DR;
  int ch = ADC1->SQR3 & 0x1F;
  if (__eda_knob_on & (1 << ch)) return __eda_knob[ch];
  return v;
}
`;
