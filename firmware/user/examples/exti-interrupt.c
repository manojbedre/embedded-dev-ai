#include "stm32f7xx.h"

// Step 5: the interrupt handler (name must be exactly EXTI15_10_IRQHandler)
void EXTI15_10_IRQHandler(void)
{
  if (EXTI->PR & (1 << 13)) {
    EXTI->PR = (1 << 13);        // clear by writing 1
    GPIOB->ODR ^= (1 << 0);      // toggle LD1
  }
}

int main(void)
{
  // Step 1: clocks for GPIOB, GPIOC and SYSCFG
RCC->AHB1ENR = (1<<1) | (1<<2);
RCC->APB2ENR = (1<< 14);

  // PB0 as output
GPIOB->MODER &= ~(3U<<0);
GPIOB->MODER |= (1U<<0);

  // Step 2: route EXTI13 to port C (SYSCFG->EXTICR[3], bits 7:4 = 2)
       SYSCFG->EXTICR[3] &= ~(0xF << 4);
  SYSCFG->EXTICR[3] |=  (0x2 << 4);      // EXTI13 <- PC13
 
 
  // Step 3: rising edge and unmask line 13
EXTI->RTSR |= (1 << 13);
EXTI->IMR  |= (1 << 13);
  // Step 4: enable EXTI15_10 in the NVIC
NVIC_EnableIRQ(EXTI15_10_IRQn);
  while (1) { }
}
