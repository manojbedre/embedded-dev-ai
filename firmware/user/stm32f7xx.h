/* Minimal register header for the STM32F767ZI, compatible with the names used in the
   Embedded Dev AI lessons (a small subset of ST's CMSIS stm32f767xx.h). */
#ifndef STM32F7XX_H
#define STM32F7XX_H
#include <stdint.h>
#define __IO volatile

typedef struct { __IO uint32_t CR, PLLCFGR, CFGR, CIR, AHB1RSTR, AHB2RSTR, AHB3RSTR, RESERVED0,
  APB1RSTR, APB2RSTR, RESERVED1[2], AHB1ENR, AHB2ENR, AHB3ENR, RESERVED2, APB1ENR, APB2ENR; } RCC_TypeDef;
typedef struct { __IO uint32_t MODER, OTYPER, OSPEEDR, PUPDR, IDR, ODR, BSRR, LCKR, AFR[2]; } GPIO_TypeDef;
typedef struct { __IO uint32_t MEMRMP, PMC, EXTICR[4]; } SYSCFG_TypeDef;
typedef struct { __IO uint32_t IMR, EMR, RTSR, FTSR, SWIER, PR; } EXTI_TypeDef;
typedef struct { __IO uint32_t CR1, CR2, SMCR, DIER, SR, EGR, CCMR1, CCMR2, CCER, CNT, PSC, ARR, RCR,
  CCR1, CCR2, CCR3, CCR4, BDTR, DCR, DMAR; } TIM_TypeDef;
typedef struct { __IO uint32_t CR1, CR2, CR3, BRR, GTPR, RTOR, RQR, ISR, ICR, RDR, TDR; } USART_TypeDef;
typedef struct { __IO uint32_t SR, CR1, CR2, SMPR1, SMPR2, JOFR1, JOFR2, JOFR3, JOFR4, HTR, LTR,
  SQR1, SQR2, SQR3, JSQR, JDR1, JDR2, JDR3, JDR4, DR; } ADC_TypeDef;

#define RCC    ((RCC_TypeDef *)0x40023800UL)
#define GPIOA  ((GPIO_TypeDef *)0x40020000UL)
#define GPIOB  ((GPIO_TypeDef *)0x40020400UL)
#define GPIOC  ((GPIO_TypeDef *)0x40020800UL)
#define GPIOD  ((GPIO_TypeDef *)0x40020C00UL)
#define GPIOE  ((GPIO_TypeDef *)0x40021000UL)
#define GPIOF  ((GPIO_TypeDef *)0x40021400UL)
#define GPIOG  ((GPIO_TypeDef *)0x40021800UL)
#define SYSCFG ((SYSCFG_TypeDef *)0x40013800UL)
#define EXTI   ((EXTI_TypeDef *)0x40013C00UL)
#define TIM2   ((TIM_TypeDef *)0x40000000UL)
#define TIM3   ((TIM_TypeDef *)0x40000400UL)
#define TIM4   ((TIM_TypeDef *)0x40000800UL)
#define USART3 ((USART_TypeDef *)0x40004800UL)
#define ADC1   ((ADC_TypeDef *)0x40012000UL)

typedef enum { EXTI0_IRQn = 6, EXTI1_IRQn = 7, EXTI2_IRQn = 8, EXTI3_IRQn = 9, EXTI4_IRQn = 10,
  ADC_IRQn = 18, EXTI9_5_IRQn = 23, TIM2_IRQn = 28, TIM3_IRQn = 29, TIM4_IRQn = 30,
  USART3_IRQn = 39, EXTI15_10_IRQn = 40 } IRQn_Type;

static inline void NVIC_EnableIRQ(IRQn_Type n) {
  ((volatile uint32_t *)0xE000E100UL)[(uint32_t)n >> 5] = 1UL << ((uint32_t)n & 31U);
}
static inline void NVIC_DisableIRQ(IRQn_Type n) {
  ((volatile uint32_t *)0xE000E180UL)[(uint32_t)n >> 5] = 1UL << ((uint32_t)n & 31U);
}
static inline void __enable_irq(void) { __asm volatile ("cpsie i" ::: "memory"); }
static inline void __disable_irq(void) { __asm volatile ("cpsid i" ::: "memory"); }
#endif
