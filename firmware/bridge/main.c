/* Embedded Dev AI bridge firmware for the NUCLEO-F767ZI.
 * Flash it once (drag the .bin onto the NODE_F767ZI drive). The website then
 * drives this chip's GPIO registers over the ST-Link virtual COM port
 * (USART3 on PD8/PD9, 115200 8N1) and sees every input pin live.
 * Starts on the 16 MHz HSI clock. A lesson may switch the clock (up to 216 MHz);
 * the bridge then retunes its UART and SysTick so the link keeps working. */
#include "proto.h"

#define REG(a) (*(volatile uint32_t *)(a))

#define USART3_BASE 0x40004800u
#define USART3_CR1 REG(USART3_BASE + 0x00)
#define USART3_BRR REG(USART3_BASE + 0x0C)
#define USART3_ISR REG(USART3_BASE + 0x1C)
#define USART3_ICR REG(USART3_BASE + 0x20)
#define USART3_RDR REG(USART3_BASE + 0x24)
#define USART3_TDR REG(USART3_BASE + 0x28)
#define NVIC_ISER1 REG(0xE000E104u)
#define SYST_CSR REG(0xE000E010u)
#define SYST_RVR REG(0xE000E014u)
#define SYST_CVR REG(0xE000E018u)

static volatile uint8_t rx_buf[256];
static volatile uint8_t rx_head, rx_tail;
static volatile uint32_t ms_ticks;

void USART3_IRQHandler(void) {
  uint32_t isr = USART3_ISR;
  if (isr & (1u << 5)) {
    uint8_t b = (uint8_t)USART3_RDR; /* reading RDR clears RXNE */
    uint8_t next = (uint8_t)(rx_head + 1);
    if (next != rx_tail) {
      rx_buf[rx_head] = b;
      rx_head = next;
    }
  }
  if (isr & (1u << 3)) USART3_ICR = (1u << 3); /* clear overrun */
}

void SysTick_Handler(void) { ms_ticks++; }

static void hw_write(uint32_t addr, uint32_t value) { REG(addr) = value; }
static uint32_t hw_read(uint32_t addr) { return REG(addr); }
static void hw_send(const uint8_t *buf, uint32_t len) {
  for (uint32_t i = 0; i < len; i++) {
    while (!(USART3_ISR & (1u << 7))) { }
    USART3_TDR = buf[i];
  }
}

static const eda_io_t io = {hw_write, hw_read, hw_send};

static void link_init(void) {
  REG(RCC_AHB1ENR) |= 0x7Fu;          /* GPIOA..G */
  REG(RCC_APB1ENR) |= (1u << 18);     /* USART3 */
  (void)REG(RCC_APB1ENR);             /* let the clock settle */

  uint32_t d = GPIO_BASE(3);
  REG(d + 0x24) = (REG(d + 0x24) & ~0xFFu) | 0x77u;                    /* AF7 */
  REG(d + 0x08) |= (0xFu << 16);                                         /* fast */
  REG(d + 0x00) = (REG(d + 0x00) & ~(0xFu << 16)) | (0xAu << 16);      /* AF mode */

  USART3_BRR = 139;                                                      /* 16 MHz / 115200 */
  USART3_CR1 = (1u << 5) | (1u << 3) | (1u << 2) | (1u << 0);            /* RXNEIE TE RE UE */
  NVIC_ISER1 = (1u << (39 - 32));                                        /* USART3 IRQ 39 */

  SYST_RVR = 16000u - 1u;                                                /* 1 ms */
  SYST_CVR = 0;
  SYST_CSR = 7u;                                                         /* core clock, IRQ, on */
}

static void send_inputs(void) {
  uint8_t p[GPIO_PORTS * 2];
  for (uint32_t i = 0; i < GPIO_PORTS; i++) {
    uint32_t idr = REG(GPIO_BASE(i) + 0x10);
    p[i * 2] = (uint8_t)idr;
    p[i * 2 + 1] = (uint8_t)(idr >> 8);
  }
  eda_send_frame(&io, 'I', p, sizeof p);
}

int main(void) {
  eda_parser_t parser;
  eda_init(&parser);
  link_init();
  eda_reset_gpio(&io);

  uint16_t last[GPIO_PORTS] = {0};
  uint32_t last_sent = 0;
  uint32_t last_adc = 0;
  int pending = 0;
  for (;;) {
    while (rx_tail != rx_head) {
      uint8_t b = rx_buf[rx_tail];
      rx_tail = (uint8_t)(rx_tail + 1);
      eda_feed(&parser, &io, b);
    }
    int urgent = 0;
    for (uint32_t i = 0; i < GPIO_PORTS; i++) {
      uint16_t v = (uint16_t)REG(GPIO_BASE(i) + 0x10);
      if (i == 3) v &= (uint16_t)~(3u << 8); /* ignore the link pins themselves */
      if (v != last[i]) {
        /* The user button (PC13) is reported at once. Other pins can float and flicker
           on their own, so their changes are batched to at most one report every 5 ms:
           otherwise they flood the link and the button press gets lost in the noise. */
        if (i == 2 && ((v ^ last[i]) & (1u << 13))) urgent = 1;
        last[i] = v;
        pending = 1;
      }
    }
    if (urgent || (pending && ms_ticks - last_sent >= 5u) || ms_ticks - last_sent >= 100u) {
      last_sent = ms_ticks;
      pending = 0;
      send_inputs();
    }
    /* A finished ADC conversion: send the result (channel, value) at most every 10 ms. */
    if ((REG(ADC1_BASE + 0x00) & (1u << 1)) && ms_ticks - last_adc >= 10u) {
      uint32_t v = REG(ADC1_BASE + 0x4C);             /* reading DR clears EOC */
      uint8_t a[3] = {(uint8_t)(REG(ADC1_BASE + 0x34) & 0x1Fu), (uint8_t)v, (uint8_t)(v >> 8)};
      last_adc = ms_ticks;
      eda_send_frame(&io, 'A', a, sizeof a);
    }
  }
}
