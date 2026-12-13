/* Embedded Dev AI bridge protocol. Shared by the firmware and its host tests.
 *
 * Every frame:  0xA5, cmd, len, payload[len], check
 * check = XOR of cmd, len and every payload byte.
 *
 * Host to board
 *   'P' len 0  ping. Board answers 'p' with "EDA1" and a version byte.
 *   'W' len 8  write u32 value (LE) to u32 address (LE). GPIO, RCC, timers,
 *              ADC1 and the clock tree (v4) are accepted. The pins and clocks the
 *              bridge itself needs are protected, and a clock switch that would
 *              crash the chip is refused. After a clock switch the bridge retunes
 *              its own UART, so the link stays at 115200 baud.
 *   'Z' len 0  put every GPIO back to its reset state (link pins kept).
 *
 * Board to host
 *   'I' len 14 IDR of ports A..G as u16 LE, sent on any change and every 100 ms.
 *   'x' len 4  a write to this address was refused.
 */
#ifndef EDA_PROTO_H
#define EDA_PROTO_H
#include <stdint.h>

#define EDA_SYNC 0xA5
#define EDA_VERSION 4 /* 2: timers TIM2-4 and ADC1, 'A' frames. 3: PC13 sent at once. 4: system clock (RCC CR/PLLCFGR/CFGR, FLASH ACR, PWR) */
#define EDA_MAX_PAYLOAD 32

typedef struct {
  /* Hardware hooks, so the parser can run in host tests. */
  void (*reg_write)(uint32_t addr, uint32_t value);
  uint32_t (*reg_read)(uint32_t addr);
  void (*send)(const uint8_t *buf, uint32_t len);
} eda_io_t;

typedef struct {
  uint8_t state, cmd, len, pos, check;
  uint8_t payload[EDA_MAX_PAYLOAD];
} eda_parser_t;

void eda_init(eda_parser_t *p);
/* Feed one received byte. Returns 1 when a full valid frame was handled. */
int eda_feed(eda_parser_t *p, const eda_io_t *io, uint8_t byte);
/* Apply a register write after filtering. Returns 0 if it was refused. */
int eda_write(const eda_io_t *io, uint32_t addr, uint32_t value);
void eda_reset_gpio(const eda_io_t *io);
/* Put the system clock back to 16 MHz HSI (and the link back to 115200 at that clock). */
void eda_reset_clock(const eda_io_t *io);
void eda_send_frame(const eda_io_t *io, uint8_t cmd, const uint8_t *payload, uint8_t len);

#define RCC_BASE 0x40023800u
#define RCC_AHB1ENR (RCC_BASE + 0x30u)
#define RCC_APB1ENR (RCC_BASE + 0x40u)
#define RCC_APB2ENR (RCC_BASE + 0x44u)
#define GPIO_BASE(i) (0x40020000u + (uint32_t)(i) * 0x400u)
#define GPIO_PORTS 7u /* A..G */
#define TIM_BASE(i) (0x40000000u + (uint32_t)(i) * 0x400u) /* TIM2, TIM3, TIM4 */
#define TIM_COUNT 3u
#define ADC1_BASE 0x40012000u
#define ADC_CCR 0x40012304u
#define RCC_CR (RCC_BASE + 0x00u)
#define RCC_PLLCFGR (RCC_BASE + 0x04u)
#define RCC_CFGR (RCC_BASE + 0x08u)
#define FLASH_ACR 0x40023C00u
#define PWR_CR1 0x40007000u
#define PWR_CSR1 0x40007004u
#define USART3_CR1_ADDR 0x40004800u
#define USART3_BRR_ADDR 0x4000480Cu
#define USART3_ISR_ADDR 0x4000481Cu
#define SYST_RVR_ADDR 0xE000E014u
#define SYST_CVR_ADDR 0xE000E018u
#endif
