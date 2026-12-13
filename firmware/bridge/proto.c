#include "proto.h"

enum { S_SYNC, S_CMD, S_LEN, S_PAYLOAD, S_CHECK };

void eda_init(eda_parser_t *p) { p->state = S_SYNC; }

void eda_send_frame(const eda_io_t *io, uint8_t cmd, const uint8_t *payload, uint8_t len) {
  uint8_t buf[EDA_MAX_PAYLOAD + 4];
  uint8_t check = cmd ^ len;
  buf[0] = EDA_SYNC;
  buf[1] = cmd;
  buf[2] = len;
  for (uint8_t i = 0; i < len; i++) {
    buf[3 + i] = payload[i];
    check ^= payload[i];
  }
  buf[3 + len] = check;
  io->send(buf, (uint32_t)len + 4u);
}

static uint32_t le32(const uint8_t *b) {
  return (uint32_t)b[0] | ((uint32_t)b[1] << 8) | ((uint32_t)b[2] << 16) | ((uint32_t)b[3] << 24);
}

/* GPIO register offsets a learner may write. IDR and LCKR are left out. */
static int gpio_offset_ok(uint32_t off) {
  return off == 0x00 || off == 0x04 || off == 0x08 || off == 0x0C || off == 0x14 || off == 0x18 || off == 0x20 || off == 0x24;
}

/* Timer registers a learner may write: CR1..CCR4, except SMCR (slave mode) and DCR/DMAR. */
static int tim_offset_ok(uint32_t off) {
  return off <= 0x40u && (off & 3u) == 0 && off != 0x08u && off != 0x30u;
}

/* ADC1 registers a learner may write: SR, CR1, CR2, SMPR1/2, SQR1..3. DR is read-only. */
static int adc_offset_ok(uint32_t off) {
  return off <= 0x10u || (off >= 0x2Cu && off <= 0x34u);
}

/* ---- system clock (v4) ---- */

static const uint16_t AHB_DIV[16] = {1, 1, 1, 1, 1, 1, 1, 1, 2, 4, 8, 16, 64, 128, 256, 512};
static const uint8_t APB_DIV[8] = {1, 1, 1, 1, 2, 4, 8, 16};

static int wait_bits(const eda_io_t *io, uint32_t addr, uint32_t mask, uint32_t want) {
  for (uint32_t i = 0; i < 200000u; i++) {
    if ((io->reg_read(addr) & mask) == want) return 1;
  }
  return 0;
}

/* Frequency of a SYSCLK source: 0 HSI, 1 HSE (8 MHz from the ST-LINK), 2 PLL. */
static uint32_t source_hz(const eda_io_t *io, uint32_t sw) {
  if (sw == 0) return 16000000u;
  if (sw == 1) return 8000000u;
  uint32_t pll = io->reg_read(RCC_PLLCFGR);
  uint32_t m = pll & 0x3Fu, n = (pll >> 6) & 0x1FFu, p = (((pll >> 16) & 3u) + 1u) * 2u;
  uint32_t src = (pll & (1u << 22)) ? 8000000u : 16000000u;
  return m ? src / m * n / p : 0;
}

static uint32_t hclk_of(const eda_io_t *io, uint32_t cfgr, uint32_t sw) {
  return source_hz(io, sw) / AHB_DIV[(cfgr >> 4) & 15u];
}

static uint32_t wait_states_for(uint32_t hz) { return hz <= 30000000u ? 0 : (hz - 1u) / 30000000u; }

/* The link must stay at 115200 baud whatever the clock: recompute BRR and the 1 ms SysTick. */
static void retune_link(const eda_io_t *io, uint32_t cfgr, uint32_t sw) {
  uint32_t hclk = hclk_of(io, cfgr, sw);
  uint32_t pclk1 = hclk / APB_DIV[(cfgr >> 10) & 7u];
  uint32_t cr1 = io->reg_read(USART3_CR1_ADDR);
  io->reg_write(USART3_CR1_ADDR, cr1 & ~1u);          /* BRR can only change with UE = 0 */
  io->reg_write(USART3_BRR_ADDR, (pclk1 + 57600u) / 115200u);
  io->reg_write(USART3_CR1_ADDR, cr1 | 1u);
  io->reg_write(SYST_RVR_ADDR, hclk / 1000u - 1u);
  io->reg_write(SYST_CVR_ADDR, 0);
}

/* Switch SYSCLK with the link paused around it. Refuses (returns 0) what would crash the chip. */
static int switch_clock(const eda_io_t *io, uint32_t value) {
  uint32_t sw = value & 3u;
  if (sw == 3u) return 0;
  uint32_t cr = io->reg_read(RCC_CR);
  uint32_t ready = sw == 0 ? (cr & (1u << 1)) : sw == 1 ? (cr & (1u << 17)) : (cr & (1u << 25));
  if (!ready) return 0;
  uint32_t h = hclk_of(io, value, sw);
  if (h == 0 || h > 216000000u) return 0;
  if ((io->reg_read(FLASH_ACR) & 0xFu) < wait_states_for(h)) return 0;
  if (h > 180000000u && !(io->reg_read(PWR_CSR1) & (1u << 17))) return 0;
  if (h / APB_DIV[(value >> 10) & 7u] > 54000000u || h / APB_DIV[(value >> 13) & 7u] > 108000000u) return 0;
  wait_bits(io, USART3_ISR_ADDR, 1u << 6, 1u << 6);   /* last byte fully sent (TC) */
  io->reg_write(RCC_CFGR, value & ~(3u << 2));
  wait_bits(io, RCC_CFGR, 3u << 2, sw << 2);
  retune_link(io, value, sw);
  return 1;
}

static int clock_write(const eda_io_t *io, uint32_t addr, uint32_t value) {
  if (addr == RCC_CR) {
    const uint32_t mask = (1u << 0) | (1u << 16) | (1u << 18) | (1u << 24); /* HSION HSEON HSEBYP PLLON */
    uint32_t v = (io->reg_read(RCC_CR) & ~mask) | (value & mask);
    io->reg_write(RCC_CR, v);
    if (v & (1u << 16)) wait_bits(io, RCC_CR, 1u << 17, 1u << 17);
    if (v & (1u << 24)) wait_bits(io, RCC_CR, 1u << 25, 1u << 25);
    return 1;
  }
  if (addr == RCC_PLLCFGR) {
    uint32_t m = value & 0x3Fu, n = (value >> 6) & 0x1FFu;
    if (io->reg_read(RCC_CR) & (1u << 24)) return 0; /* only while the PLL is off */
    if (m < 2u || n < 50u || n > 432u) return 0;
    io->reg_write(RCC_PLLCFGR, value);
    return 1;
  }
  if (addr == RCC_CFGR) return switch_clock(io, value);
  if (addr == FLASH_ACR) {
    uint32_t cfgr = io->reg_read(RCC_CFGR);
    if ((value & 0xFu) < wait_states_for(hclk_of(io, cfgr, (cfgr >> 2) & 3u))) return 0;
    io->reg_write(FLASH_ACR, value);
    return 1;
  }
  if (addr == PWR_CR1) {
    uint32_t cfgr = io->reg_read(RCC_CFGR);
    if (!(value & (1u << 17)) && hclk_of(io, cfgr, (cfgr >> 2) & 3u) > 180000000u) return 0;
    io->reg_write(PWR_CR1, value);
    if (value & (1u << 16)) wait_bits(io, PWR_CSR1, 1u << 16, 1u << 16);
    if (value & (1u << 17)) wait_bits(io, PWR_CSR1, 1u << 17, 1u << 17);
    return 1;
  }
  if (addr == ADC_CCR) {
    io->reg_write(ADC_CCR, value & (3u << 16));
    return 1;
  }
  return -1;
}

void eda_reset_clock(const eda_io_t *io) {
  uint32_t cfgr = io->reg_read(RCC_CFGR);
  if (((cfgr >> 2) & 3u) == 0 && (cfgr & 0xFFF0u) == 0) return;   /* already 16 MHz HSI, no dividers */
  wait_bits(io, USART3_ISR_ADDR, 1u << 6, 1u << 6);
  io->reg_write(RCC_CFGR, 0);
  wait_bits(io, RCC_CFGR, 3u << 2, 0);
  retune_link(io, 0, 0);
  io->reg_write(RCC_CR, io->reg_read(RCC_CR) & ~((1u << 24) | (1u << 16)));   /* PLL and HSE off */
  io->reg_write(RCC_CR, io->reg_read(RCC_CR) & ~(1u << 18));                  /* then HSEBYP off */
  io->reg_write(FLASH_ACR, 0);
}

int eda_write(const eda_io_t *io, uint32_t addr, uint32_t value) {
  int c = clock_write(io, addr, value);
  if (c >= 0) return c;
  if (addr == RCC_AHB1ENR) {
    value |= 0x7Fu; /* GPIOA..G stay clocked so the bridge can read every IDR */
  } else if (addr == RCC_APB1ENR) {
    value |= (1u << 18); /* USART3 is the link to the browser */
  } else if (addr == RCC_APB2ENR) {
    /* SYSCFG and friends: harmless */
  } else if (addr >= GPIO_BASE(0) && addr < GPIO_BASE(GPIO_PORTS)) {
    uint32_t port = (addr - GPIO_BASE(0)) / 0x400u;
    uint32_t off = (addr - GPIO_BASE(0)) % 0x400u;
    if (!gpio_offset_ok(off)) return 0;
    if (port == 0 && off == 0x00) {
      /* PA13/PA14 stay on SWD (AF, 10) so the ST-Link can still reflash */
      value = (value & ~(0xFu << 26)) | (0xAu << 26);
    }
    if (port == 3 && off == 0x00) {
      /* PD8/PD9 stay on USART3 (AF, 10) */
      value = (value & ~(0xFu << 16)) | (0xAu << 16);
    }
    if (port == 3 && off == 0x24) {
      value = (value & ~0xFFu) | 0x77u; /* AF7 on PD8/PD9 */
    }
  } else if (addr >= TIM_BASE(0) && addr < TIM_BASE(TIM_COUNT)) {
    if (!tim_offset_ok((addr - TIM_BASE(0)) % 0x400u)) return 0;
  } else if (addr >= ADC1_BASE && addr < ADC1_BASE + 0x100u) {
    if (!adc_offset_ok(addr - ADC1_BASE)) return 0;
  } else {
    return 0;
  }
  io->reg_write(addr, value);
  return 1;
}

void eda_reset_gpio(const eda_io_t *io) {
  static const uint32_t moder[GPIO_PORTS] = {0xA8000000u, 0x00000280u, 0, 0, 0, 0, 0};
  static const uint32_t ospeed[GPIO_PORTS] = {0x0C000000u, 0x000000C0u, 0, 0, 0, 0, 0};
  static const uint32_t pupd[GPIO_PORTS] = {0x64000000u, 0x00000100u, 0, 0, 0, 0, 0};
  for (uint32_t i = 0; i < GPIO_PORTS; i++) {
    uint32_t b = GPIO_BASE(i);
    eda_write(io, b + 0x14, 0);        /* ODR low first, so nothing glitches high */
    eda_write(io, b + 0x00, moder[i]);
    eda_write(io, b + 0x04, 0);
    eda_write(io, b + 0x08, ospeed[i]);
    eda_write(io, b + 0x0C, pupd[i]);
    eda_write(io, b + 0x20, 0);
    eda_write(io, b + 0x24, 0);
  }
  /* Stop timers and the ADC left running by the last program. Their clocks stay on, which is harmless. */
  io->reg_write(RCC_APB1ENR, io->reg_read(RCC_APB1ENR) | 0x7u | (1u << 18));
  io->reg_write(RCC_APB2ENR, io->reg_read(RCC_APB2ENR) | (1u << 8));
  for (uint32_t i = 0; i < TIM_COUNT; i++) {
    uint32_t b = TIM_BASE(i);
    io->reg_write(b + 0x00, 0); /* CR1: stop */
    io->reg_write(b + 0x0C, 0); /* DIER */
    io->reg_write(b + 0x20, 0); /* CCER: outputs off */
    io->reg_write(b + 0x24, 0); /* CNT */
    io->reg_write(b + 0x10, 0); /* SR */
  }
  io->reg_write(ADC1_BASE + 0x08, 0); /* CR2: ADC off */
  io->reg_write(ADC1_BASE + 0x00, 0); /* SR */
}

static void handle(eda_parser_t *p, const eda_io_t *io) {
  switch (p->cmd) {
    case 'P':
      if (p->len == 0) {
        const uint8_t pong[5] = {'E', 'D', 'A', '1', EDA_VERSION};
        eda_send_frame(io, 'p', pong, 5);
      }
      break;
    case 'W':
      if (p->len == 8 && !eda_write(io, le32(p->payload), le32(p->payload + 4))) {
        eda_send_frame(io, 'x', p->payload, 4);
      }
      break;
    case 'Z':
      if (p->len == 0) {
        eda_reset_clock(io);
        eda_reset_gpio(io);
      }
      break;
    default:
      break;
  }
}

int eda_feed(eda_parser_t *p, const eda_io_t *io, uint8_t byte) {
  switch (p->state) {
    case S_SYNC:
      if (byte == EDA_SYNC) p->state = S_CMD;
      return 0;
    case S_CMD:
      p->cmd = byte;
      p->check = byte;
      p->state = S_LEN;
      return 0;
    case S_LEN:
      if (byte > EDA_MAX_PAYLOAD) { p->state = S_SYNC; return 0; }
      p->len = byte;
      p->check ^= byte;
      p->pos = 0;
      p->state = byte ? S_PAYLOAD : S_CHECK;
      return 0;
    case S_PAYLOAD:
      p->payload[p->pos++] = byte;
      p->check ^= byte;
      if (p->pos == p->len) p->state = S_CHECK;
      return 0;
    case S_CHECK:
      p->state = S_SYNC;
      if (byte != p->check) return 0;
      handle(p, io);
      return 1;
  }
  p->state = S_SYNC;
  return 0;
}
