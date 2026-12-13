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

/** The monitor shares USART3 and SysTick, so it stays out of programs that use either. */
export function monitorFits(src: string, funcs: Set<string>): boolean {
  return !/\bUSART3\b|\bHAL_UART|\bhuart/.test(src) && !funcs.has("SysTick_Handler") && !funcs.has("USART3_IRQHandler");
}
