/* Startup for learner programs on the STM32F767ZI: vector table with the lesson
   interrupts, .data copy, .bss clear. Runs on the 16 MHz internal clock (HSI). */
#include <stdint.h>
#include <stddef.h>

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
#define WEAK __attribute__((weak, alias("Default_Handler")))
void SysTick_Handler(void) WEAK;
void EXTI0_IRQHandler(void) WEAK;
void EXTI1_IRQHandler(void) WEAK;
void EXTI2_IRQHandler(void) WEAK;
void EXTI3_IRQHandler(void) WEAK;
void EXTI4_IRQHandler(void) WEAK;
void ADC_IRQHandler(void) WEAK;
void EXTI9_5_IRQHandler(void) WEAK;
void TIM2_IRQHandler(void) WEAK;
void TIM3_IRQHandler(void) WEAK;
void TIM4_IRQHandler(void) WEAK;
void USART3_IRQHandler(void) WEAK;
void EXTI15_10_IRQHandler(void) WEAK;

__attribute__((section(".isr_vector"), used))
void (*const vectors[16 + 110])(void) = {
  [0] = (void (*)(void))&_estack,
  [1] = Reset_Handler,
  [2 ... 16 + 109] = Default_Handler,
  [15] = SysTick_Handler,
  [16 + 6] = EXTI0_IRQHandler,
  [16 + 7] = EXTI1_IRQHandler,
  [16 + 8] = EXTI2_IRQHandler,
  [16 + 9] = EXTI3_IRQHandler,
  [16 + 10] = EXTI4_IRQHandler,
  [16 + 18] = ADC_IRQHandler,
  [16 + 23] = EXTI9_5_IRQHandler,
  [16 + 28] = TIM2_IRQHandler,
  [16 + 29] = TIM3_IRQHandler,
  [16 + 30] = TIM4_IRQHandler,
  [16 + 39] = USART3_IRQHandler,
  [16 + 40] = EXTI15_10_IRQHandler,
};

void *memset(void *d, int c, size_t n) { unsigned char *p = d; while (n--) *p++ = (unsigned char)c; return d; }
void *memcpy(void *d, const void *s, size_t n) { unsigned char *a = d; const unsigned char *b = s; while (n--) *a++ = *b++; return d; }
