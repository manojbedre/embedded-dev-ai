/* Minimal startup for the STM32F767ZI: vector table, .data copy, .bss clear. */
#include <stdint.h>

extern uint32_t _estack, _sidata, _sdata, _edata, _sbss, _ebss;
int main(void);

void Reset_Handler(void) {
  uint32_t *src = &_sidata;
  for (uint32_t *dst = &_sdata; dst < &_edata;) *dst++ = *src++;
  for (uint32_t *dst = &_sbss; dst < &_ebss;) *dst++ = 0;
  main();
  for (;;) { }
}

void Default_Handler(void) { for (;;) { } }
void SysTick_Handler(void) __attribute__((weak, alias("Default_Handler")));
void USART3_IRQHandler(void) __attribute__((weak, alias("Default_Handler")));

/* 16 system exceptions + IRQ 0..39 (USART3 is IRQ 39). */
__attribute__((section(".isr_vector"), used))
void (*const vectors[16 + 40])(void) = {
  [0] = (void (*)(void))&_estack,
  [1] = Reset_Handler,
  [2] = Default_Handler,  /* NMI */
  [3] = Default_Handler,  /* HardFault */
  [4] = Default_Handler,  /* MemManage */
  [5] = Default_Handler,  /* BusFault */
  [6] = Default_Handler,  /* UsageFault */
  [11] = Default_Handler, /* SVCall */
  [12] = Default_Handler, /* DebugMon */
  [14] = Default_Handler, /* PendSV */
  [15] = SysTick_Handler,
  [16 + 39] = USART3_IRQHandler,
};

/* The compiler may call these for struct copies and zeroing; there is no libc. */
#include <stddef.h>
void *memset(void *d, int c, size_t n) {
  unsigned char *p = d;
  while (n--) *p++ = (unsigned char)c;
  return d;
}
void *memcpy(void *d, const void *s, size_t n) {
  unsigned char *a = d;
  const unsigned char *b = s;
  while (n--) *a++ = *b++;
  return d;
}
