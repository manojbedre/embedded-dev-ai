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

int eda_write(const eda_io_t *io, uint32_t addr, uint32_t value) {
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
      if (p->len == 0) eda_reset_gpio(io);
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
