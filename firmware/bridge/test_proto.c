/* Host tests for the bridge protocol. Run with: make test */
#include <assert.h>
#include <stdio.h>
#include <string.h>
#include "proto.h"

static uint32_t last_addr, last_val, writes;
static uint8_t sent[256];
static uint32_t sent_len;

static void w(uint32_t a, uint32_t v) { last_addr = a; last_val = v; writes++; }
static uint32_t r(uint32_t a) { (void)a; return 0; }
static void s(const uint8_t *b, uint32_t n) { memcpy(sent + sent_len, b, n); sent_len += n; }
static const eda_io_t io = {w, r, s};

static int feed_frame(eda_parser_t *p, uint8_t cmd, const uint8_t *pl, uint8_t len) {
  uint8_t ck = cmd ^ len;
  int done = eda_feed(p, &io, EDA_SYNC);
  done |= eda_feed(p, &io, cmd);
  done |= eda_feed(p, &io, len);
  for (uint8_t i = 0; i < len; i++) { ck ^= pl[i]; done |= eda_feed(p, &io, pl[i]); }
  done |= eda_feed(p, &io, ck);
  return done;
}

static void put32(uint8_t *b, uint32_t v) { for (int i = 0; i < 4; i++) b[i] = (uint8_t)(v >> (8 * i)); }

/* A tiny register file for the clock tests. */
static uint32_t mem_a[64], mem_v[64];
static unsigned mem_n;
static uint32_t *slot(uint32_t a) {
  for (unsigned i = 0; i < mem_n; i++) if (mem_a[i] == a) return &mem_v[i];
  mem_a[mem_n] = a; mem_v[mem_n] = 0; return &mem_v[mem_n++];
}
static void mw(uint32_t a, uint32_t v) {
  if (a == RCC_CR) v = (v & ~((1u << 17) | (1u << 25))) | ((v & (1u << 16)) << 1) | ((v & (1u << 24)) << 1);
  if (a == RCC_CFGR) v = (v & ~(3u << 2)) | ((v & 3u) << 2);   /* SWS follows SW */
  if (a == PWR_CR1) *slot(PWR_CSR1) = v & (3u << 16);
  *slot(a) = v;
}
static uint32_t mr(uint32_t a) { if (a == USART3_ISR_ADDR) return 0xC0; return *slot(a); }
static const eda_io_t mio = {mw, mr, s};

static int wr(eda_parser_t *p, uint32_t a, uint32_t v) {
  uint8_t pl[8];
  put32(pl, a); put32(pl + 4, v);
  sent_len = 0;
  uint8_t ck = 'W' ^ 8;
  eda_feed(p, &mio, EDA_SYNC); eda_feed(p, &mio, 'W'); eda_feed(p, &mio, 8);
  for (int i = 0; i < 8; i++) { ck ^= pl[i]; eda_feed(p, &mio, pl[i]); }
  eda_feed(p, &mio, ck);
  return !(sent_len && sent[1] == 'x');
}

static void clock_tests(void) {
  eda_parser_t p;
  eda_init(&p);
  mem_n = 0;
  mw(RCC_CR, 0x83); mw(RCC_PLLCFGR, 0x24003010u); mw(USART3_CR1_ADDR, 0x2D);
  assert(!wr(&p, RCC_CFGR, 2));                       /* PLL not ready: refused */
  assert(wr(&p, RCC_CR, 0x83 | (1u << 18) | (1u << 16)));
  assert(*slot(RCC_CR) & (1u << 17));
  assert(!wr(&p, RCC_PLLCFGR, 1));                    /* M = 1 is invalid */
  assert(wr(&p, RCC_PLLCFGR, 0x09403604u));            /* M 4, N 216, P /2, HSE, Q 9 */
  assert(wr(&p, RCC_CR, *slot(RCC_CR) | (1u << 24)));
  assert(!wr(&p, RCC_PLLCFGR, 0x09403604u));           /* PLL on: refused */
  assert(!wr(&p, RCC_CFGR, (5u << 10) | (4u << 13) | 2)); /* 0 wait states: refused */
  assert(wr(&p, FLASH_ACR, 0x307));
  assert(!wr(&p, RCC_CFGR, (5u << 10) | (4u << 13) | 2)); /* no over-drive yet: refused */
  assert(wr(&p, PWR_CR1, 0xC000u | (1u << 16)));
  assert(wr(&p, PWR_CR1, 0xC000u | (3u << 16)));
  assert(!wr(&p, RCC_CFGR, 2));                       /* APB1 at 216 MHz: refused */
  assert(wr(&p, RCC_CFGR, (5u << 10) | (4u << 13) | 2));
  assert(*slot(USART3_BRR_ADDR) == 469 && *slot(SYST_RVR_ADDR) == 215999u && (*slot(USART3_CR1_ADDR) & 1u));
  assert(!wr(&p, FLASH_ACR, 2));                      /* too few wait states at 216 MHz */
  eda_reset_clock(&mio);
  assert(*slot(RCC_CFGR) == 0 && *slot(USART3_BRR_ADDR) == 139 && *slot(SYST_RVR_ADDR) == 15999u && !(*slot(RCC_CR) & (1u << 24)));
}

int main(void) {
  eda_parser_t p;
  eda_init(&p);

  /* ping */
  sent_len = 0;
  assert(feed_frame(&p, 'P', NULL, 0));
  assert(sent_len == 9 && sent[0] == EDA_SYNC && sent[1] == 'p' && memcmp(sent + 3, "EDA1", 4) == 0);

  /* write GPIOB->ODR */
  uint8_t pl[8];
  put32(pl, GPIO_BASE(1) + 0x14); put32(pl + 4, 0x4081);
  writes = 0;
  assert(feed_frame(&p, 'W', pl, 8));
  assert(writes == 1 && last_addr == 0x40020414u && last_val == 0x4081u);

  /* GPIOD->MODER keeps PD8/PD9 in AF mode */
  put32(pl, GPIO_BASE(3)); put32(pl + 4, 0x00000000);
  feed_frame(&p, 'W', pl, 8);
  assert(last_val == (0xAu << 16));

  /* RCC->AHB1ENR keeps GPIO clocks, APB1ENR keeps USART3 */
  put32(pl, RCC_AHB1ENR); put32(pl + 4, 0x2);
  feed_frame(&p, 'W', pl, 8);
  assert(last_val == 0x7Fu);
  put32(pl, RCC_APB1ENR); put32(pl + 4, 0);
  feed_frame(&p, 'W', pl, 8);
  assert(last_val == (1u << 18));

  /* USART3 and IDR writes are refused with an 'x' frame */
  sent_len = 0; writes = 0;
  put32(pl, 0x40004800u); put32(pl + 4, 0);
  feed_frame(&p, 'W', pl, 8);
  assert(writes == 0 && sent[1] == 'x');
  put32(pl, GPIO_BASE(2) + 0x10); feed_frame(&p, 'W', pl, 8);
  assert(writes == 0);

  /* a bad checksum is dropped, and the parser resyncs on the next frame */
  writes = 0;
  put32(pl, GPIO_BASE(1) + 0x14); put32(pl + 4, 1);
  eda_feed(&p, &io, EDA_SYNC); eda_feed(&p, &io, 'W'); eda_feed(&p, &io, 8);
  for (int i = 0; i < 8; i++) eda_feed(&p, &io, pl[i]);
  assert(!eda_feed(&p, &io, 0x00));
  assert(writes == 0);
  eda_feed(&p, &io, 0x13); /* junk */
  assert(feed_frame(&p, 'W', pl, 8) && writes == 1);

  /* timers and ADC1 are accepted; SMCR and ADC DR are refused */
  writes = 0;
  put32(pl, TIM_BASE(1) + 0x3C); put32(pl + 4, 250);   /* TIM3->CCR3 */
  feed_frame(&p, 'W', pl, 8);
  assert(writes == 1 && last_addr == 0x4000043Cu && last_val == 250);
  put32(pl, TIM_BASE(1) + 0x08); feed_frame(&p, 'W', pl, 8);
  assert(writes == 1);
  put32(pl, ADC1_BASE + 0x08); put32(pl + 4, 0x40000001u);   /* ADC1->CR2 ADON | SWSTART */
  feed_frame(&p, 'W', pl, 8);
  assert(writes == 2 && last_addr == 0x40012008u);
  put32(pl, ADC1_BASE + 0x4C); feed_frame(&p, 'W', pl, 8);
  assert(writes == 2);

  /* reset touches all 7 ports, then stops 3 timers and the ADC */
  writes = 0;
  assert(feed_frame(&p, 'Z', NULL, 0));
  assert(writes == 7 * 7 + 2 + 3 * 5 + 2);

  /* v4 clock tree, against a fake register file whose ready flags follow their ON bits */
  {
    clock_tests();
  }

  puts("bridge protocol tests passed");
  return 0;
}
