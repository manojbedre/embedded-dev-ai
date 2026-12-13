import { describe, expect, it } from "vitest";
import { Runner } from "./runtime";

function run(src: string, ms = 50) {
  const r = new Runner();
  r.load(src);
  r.step(ms, 5_000_000);
  return r;
}

describe("GPIO", () => {
  it("turns LD1 on with registers", () => {
    const r = run(`
      #include "stm32f7xx.h"
      int main(void) {
        RCC->AHB1ENR |= (1 << 1);          // GPIOB clock
        GPIOB->MODER &= ~(3U << (0 * 2));
        GPIOB->MODER |=  (1U << (0 * 2));  // PB0 output
        GPIOB->ODR |= (1 << 0);
        while (1) { }
      }`);
    expect(r.error).toBeNull();
    expect(r.mcu.ledOn("LD1")).toBe(true);
    expect(r.mcu.ledOn("LD2")).toBe(false);
  });

  it("ignores writes while the port clock is off and explains why", () => {
    const r = run(`int main(void) { GPIOB->MODER |= 1; GPIOB->ODR |= 1; while (1); }`);
    expect(r.mcu.ledOn("LD1")).toBe(false);
    expect(r.mcu.notes.some((n) => n.text.includes("clock is off"))).toBe(true);
  });

  it("blinks LD2 with BSRR and delays", () => {
    const r = new Runner();
    r.load(`
      #define LED_PIN 7
      int main(void) {
        RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN;
        GPIOB->MODER = (GPIOB->MODER & ~(3U << (LED_PIN * 2))) | (1U << (LED_PIN * 2));
        while (1) {
          GPIOB->BSRR = (1 << LED_PIN);
          delay_ms(100);
          GPIOB->BSRR = (1 << (LED_PIN + 16));
          delay_ms(100);
        }
      }`);
    r.step(50, 1e6);
    expect(r.mcu.ledOn("LD2")).toBe(true);
    r.step(100, 1e6);
    expect(r.mcu.ledOn("LD2")).toBe(false);
    r.step(1000, 1e7);
    const edges = r.mcu.traces.PB7.length;
    expect(edges).toBeGreaterThan(8);
  });

  it("reads the button by polling IDR", () => {
    const r = run(`
      int main(void) {
        RCC->AHB1ENR |= (1 << 1) | (1 << 2);
        GPIOB->MODER |= (1 << 28);          // PB14 output
        GPIOC->MODER &= ~(3U << 26);        // PC13 input
        while (1) {
          if (GPIOC->IDR & (1 << 13)) GPIOB->BSRR = 1 << 14;
          else GPIOB->BSRR = 1 << 30;
        }
      }`, 5);
    expect(r.mcu.ledOn("LD3")).toBe(false);
    r.mcu.setButton(true);
    r.step(1, 1e6);
    expect(r.mcu.ledOn("LD3")).toBe(true);
  });
});

describe("EXTI", () => {
  const exti = (clearPr: boolean) => `
    volatile int presses = 0;
    void EXTI15_10_IRQHandler(void) {
      ${clearPr ? "EXTI->PR = (1 << 13);" : ""}
      presses++;
      GPIOB->ODR ^= (1 << 0);
    }
    int main(void) {
      RCC->AHB1ENR |= (1 << 1) | (1 << 2);
      RCC->APB2ENR |= (1 << 14);              // SYSCFG clock
      GPIOB->MODER |= (1 << 0);
      SYSCFG->EXTICR[3] &= ~(0xF << 4);
      SYSCFG->EXTICR[3] |=  (0x2 << 4);       // EXTI13 <- port C
      EXTI->IMR  |= (1 << 13);
      EXTI->RTSR |= (1 << 13);
      NVIC_EnableIRQ(EXTI15_10_IRQn);
      while (1) { }
    }`;

  it("toggles LD1 from the button interrupt", () => {
    const r = run(exti(true), 5);
    expect(r.mcu.ledOn("LD1")).toBe(false);
    r.mcu.setButton(true);
    r.step(1, 1e6);
    expect(r.mcu.ledOn("LD1")).toBe(true);
    expect(r.isrCount).toBe(1);
    r.mcu.setButton(false);
    r.mcu.setButton(true);
    r.step(1, 1e6);
    expect(r.mcu.ledOn("LD1")).toBe(false);
    expect(r.error).toBeNull();
  });

  it("reports an interrupt storm when PR is never cleared", () => {
    const r = run(exti(false), 5);
    r.mcu.setButton(true);
    r.step(5, 1e6);
    expect(r.state).toBe("error");
    expect(r.error).toContain("EXTI->PR");
  });
});

describe("USART3", () => {
  it("prints Hello at 115200 baud", () => {
    const r = run(`
      void uart_putc(char c) {
        while (!(USART3->ISR & (1 << 7)));
        USART3->TDR = c;
      }
      int main(void) {
        RCC->AHB1ENR |= (1 << 3);
        RCC->APB1ENR |= (1 << 18);
        GPIOD->MODER &= ~(0xF << 16);
        GPIOD->MODER |=  (0xA << 16);           // PD8, PD9 alternate function
        GPIOD->AFR[1] &= ~0xFF;
        GPIOD->AFR[1] |=  0x77;                 // AF7
        USART3->BRR = 16000000 / 115200;
        USART3->CR1 = (1 << 3) | (1 << 2) | (1 << 0);
        const char *msg = "Hello\\r\\n";
        for (int i = 0; msg[i] != 0; i++) uart_putc(msg[i]);
        while (1);
      }`, 20);
    expect(r.error).toBeNull();
    expect(r.mcu.uartOut).toBe("Hello\r\n");
    expect(r.mcu.traces.PD8.length).toBeGreaterThan(50);
  });

  it("garbles output with the wrong baud rate", () => {
    const r = run(`
      int main(void) {
        RCC->AHB1ENR |= (1 << 3); RCC->APB1ENR |= (1 << 18);
        GPIOD->MODER |= (0xA << 16); GPIOD->AFR[1] |= 0x77;
        USART3->BRR = 16000000 / 9600;
        USART3->CR1 = (1 << 3) | 1;
        USART3->TDR = 'A';
        while (1);
      }`);
    expect(r.mcu.uartOut).toBe("�");
  });
});

describe("HAL", () => {
  it("runs the HAL blink and touches the same registers", () => {
    const r = run(`
      int main(void) {
        HAL_Init();
        __HAL_RCC_GPIOB_CLK_ENABLE();
        GPIO_InitTypeDef init = {0};
        init.Pin = GPIO_PIN_0 | GPIO_PIN_7;
        init.Mode = GPIO_MODE_OUTPUT_PP;
        init.Pull = GPIO_NOPULL;
        init.Speed = GPIO_SPEED_FREQ_LOW;
        HAL_GPIO_Init(GPIOB, &init);
        HAL_GPIO_WritePin(GPIOB, GPIO_PIN_0, GPIO_PIN_SET);
        while (1) { HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_7); HAL_Delay(100); }
      }`, 10);
    expect(r.error).toBeNull();
    expect(r.mcu.ledOn("LD1")).toBe(true);
    expect(r.mcu.ledOn("LD2")).toBe(true);
    expect(r.mcu.writes.some((w) => w.key === "GPIOB.MODER")).toBe(true);
  });

  it("runs HAL EXTI with the callback", () => {
    const r = run(`
      void EXTI15_10_IRQHandler(void) { HAL_GPIO_EXTI_IRQHandler(GPIO_PIN_13); }
      void HAL_GPIO_EXTI_Callback(uint16_t pin) {
        if (pin == GPIO_PIN_13) HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_14);
      }
      int main(void) {
        __HAL_RCC_GPIOB_CLK_ENABLE(); __HAL_RCC_GPIOC_CLK_ENABLE();
        GPIO_InitTypeDef g = {0};
        g.Pin = GPIO_PIN_14; g.Mode = GPIO_MODE_OUTPUT_PP;
        HAL_GPIO_Init(GPIOB, &g);
        g.Pin = GPIO_PIN_13; g.Mode = GPIO_MODE_IT_RISING; g.Pull = GPIO_NOPULL;
        HAL_GPIO_Init(GPIOC, &g);
        HAL_NVIC_SetPriority(EXTI15_10_IRQn, 2, 0);
        HAL_NVIC_EnableIRQ(EXTI15_10_IRQn);
        while (1);
      }`, 5);
    r.mcu.setButton(true);
    r.step(1, 1e6);
    expect(r.error).toBeNull();
    expect(r.mcu.ledOn("LD3")).toBe(true);
  });

  it("prints with HAL_UART_Transmit", () => {
    const r = run(`
      UART_HandleTypeDef huart3;
      void HAL_UART_MspInit(UART_HandleTypeDef *huart) {
        if (huart->Instance == USART3) {
          __HAL_RCC_USART3_CLK_ENABLE(); __HAL_RCC_GPIOD_CLK_ENABLE();
          GPIO_InitTypeDef g = {0};
          g.Pin = GPIO_PIN_8 | GPIO_PIN_9; g.Mode = GPIO_MODE_AF_PP;
          g.Speed = GPIO_SPEED_FREQ_VERY_HIGH; g.Alternate = GPIO_AF7_USART3;
          HAL_GPIO_Init(GPIOD, &g);
        }
      }
      int main(void) {
        huart3.Instance = USART3;
        huart3.Init.BaudRate = 115200;
        huart3.Init.Mode = UART_MODE_TX_RX;
        HAL_UART_Init(&huart3);
        char msg[] = "Hi from HAL\\n";
        HAL_UART_Transmit(&huart3, (uint8_t *)msg, strlen(msg), HAL_MAX_DELAY);
        while (1);
      }`, 20);
    expect(r.error).toBeNull();
    expect(r.mcu.uartOut).toBe("Hi from HAL\n");
  });
});

describe("errors", () => {
  it("reports the line of a syntax error", () => {
    const r = new Runner();
    r.load("int main(void) {\n  GPIOB->ODR = 1\n}");
    expect(r.state).toBe("error");
    expect(r.error).toContain("Line 3");
  });

  it("complains about a missing handler", () => {
    const r = run(`int main(void) {
      RCC->AHB1ENR |= 4; RCC->APB2ENR |= (1 << 14);
      SYSCFG->EXTICR[3] = 0x20; EXTI->IMR = 1 << 13; EXTI->RTSR = 1 << 13;
      NVIC_EnableIRQ(EXTI15_10_IRQn); while (1); }`, 5);
    r.mcu.setButton(true);
    r.step(1, 1e6);
    expect(r.error).toContain("EXTI15_10_IRQHandler");
  });
});

describe("USART3 receive", () => {
  it("echoes typed characters one frame apart", () => {
    const r = run(`
      int main(void) {
        RCC->AHB1ENR |= (1 << 3); RCC->APB1ENR |= (1 << 18);
        GPIOD->MODER |= (0xA << 16); GPIOD->AFR[1] |= 0x77;
        USART3->BRR = 139; USART3->CR1 = (1 << 3) | (1 << 2) | 1;
        while (1) {
          if (USART3->ISR & (1 << 5)) {
            char c = USART3->RDR;
            while (!(USART3->ISR & (1 << 7)));
            USART3->TDR = c;
          }
        }
      }`, 2);
    for (const ch of "abc") r.mcu.receive(ch.charCodeAt(0));
    r.step(5, 1e6);
    expect(r.mcu.uartOut).toBe("abc");
  });
});

describe("hints", () => {
  it("explains why an LED with ODR set but MODER input stays off", () => {
    const r = run(`int main(void) {
      RCC->AHB1ENR |= (1 << 1);
      GPIOB->MODER |= 1;
      GPIOB->ODR |= (1 << 0) | (1 << 7) | (1 << 14);
      while (1) { } }`);
    expect(r.mcu.ledOn("LD1")).toBe(true);
    expect(r.mcu.ledOn("LD2")).toBe(false);
    const hints = r.mcu.notes.filter((n) => n.id.startsWith("led-not-output"));
    expect(hints.map((n) => n.id)).toEqual(["led-not-output-LD2", "led-not-output-LD3"]);
    expect(hints[0].text).toContain("GPIOB->MODER |= (1U << 14)");
  });
});

describe("real board mirroring", () => {
  it("reports bus addresses of changed registers", () => {
    const r = new Runner();
    const seen: string[] = [];
    r.mcu.onWrite = (a, v) => seen.push(`${a.toString(16)}=${v.toString(16)}`);
    r.load(`int main(void) {
      RCC->AHB1ENR |= (1 << 1);
      GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;
      GPIOB->BSRR = 1;
      GPIOD->AFR[1] = 0x77;
      while (1); }`);
    r.step(5, 1e6);
    expect(seen).toEqual(["40023830=100002", "40020400=281", "40020414=1"]);
  });

  it("takes real button levels and fires EXTI from them", () => {
    const r = new Runner();
    r.load(`
      void EXTI15_10_IRQHandler(void) { EXTI->PR = 1 << 13; GPIOB->ODR ^= 1; }
      int main(void) {
        RCC->AHB1ENR |= 6; RCC->APB2ENR |= 1 << 14; GPIOB->MODER |= 1;
        SYSCFG->EXTICR[3] = 0x20; EXTI->IMR = 1 << 13; EXTI->RTSR = 1 << 13;
        NVIC_EnableIRQ(EXTI15_10_IRQn); while (1); }`);
    r.step(2, 1e6);
    r.mcu.setExternalInputs([0, 0, 0, 0, 0, 0, 0]);
    r.mcu.setExternalInputs([0, 0, 1 << 13, 0, 0, 0, 0]);
    r.step(1, 1e6);
    expect(r.error).toBeNull();
    expect(r.isrCount).toBe(1);
    expect(r.mcu.ledOn("LD1")).toBe(true);
  });
});

describe("Timers", () => {
  const timerBlink = `
    volatile int ticks = 0;
    void TIM2_IRQHandler(void) {
      if (TIM2->SR & TIM_SR_UIF) {
        TIM2->SR &= ~TIM_SR_UIF;
        GPIOB->ODR ^= (1 << 0);
        ticks++;
      }
    }
    int main(void) {
      RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN;
      GPIOB->MODER = (GPIOB->MODER & ~3U) | 1U;
      RCC->APB1ENR |= RCC_APB1ENR_TIM2EN;
      TIM2->PSC = 15999;        // 16 MHz / 16000 = 1 kHz
      TIM2->ARR = 499;          // 500 ticks = 500 ms
      TIM2->EGR = TIM_EGR_UG;
      TIM2->SR = 0;
      TIM2->DIER |= TIM_DIER_UIE;
      NVIC_EnableIRQ(TIM2_IRQn);
      TIM2->CR1 |= TIM_CR1_CEN;
      while (1) { }
    }`;

  it("fires the update interrupt every period", () => {
    const r = new Runner();
    r.load(timerBlink);
    r.step(2100, 10_000_000);
    expect(r.error).toBeNull();
    expect(r.isrCount).toBe(4);
    const tr = r.mcu.traces.PB0;
    const gaps = tr.slice(2).map((p, i) => p.t - tr[i + 1].t);
    for (const g of gaps) expect(g).toBeCloseTo(500, 0);
  });

  it("keeps time while main() sleeps in HAL_Delay", () => {
    const r = new Runner();
    r.load(timerBlink.replace("while (1) { }", "while (1) { HAL_Delay(1000); }"));
    r.step(2100, 10_000_000);
    expect(r.isrCount).toBe(4);
  });

  it("explains a storm when UIF is never cleared", () => {
    const r = run(timerBlink.replace("TIM2->SR &= ~TIM_SR_UIF;", ""), 600);
    expect(r.error).toMatch(/UIF/);
  });

  it("counts CNT up at the prescaled rate", () => {
    const r = run(`int main(void) {
      RCC->APB1ENR |= RCC_APB1ENR_TIM3EN;
      TIM3->PSC = 15; TIM3->ARR = 0xFFFF; TIM3->CR1 |= 1;
      while (1) { }
    }`, 10);
    const cnt = r.mcu.read("TIM3", "CNT");
    expect(cnt).toBeGreaterThan(9900);
    expect(cnt).toBeLessThan(10100);
  });

  it("dims LD1 with PWM on TIM3 channel 3", () => {
    const r = run(`int main(void) {
      RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN;
      RCC->APB1ENR |= RCC_APB1ENR_TIM3EN;
      GPIOB->MODER = (GPIOB->MODER & ~3U) | 2U;        // PB0 alternate function
      GPIOB->AFR[0] = (GPIOB->AFR[0] & ~0xFU) | 2U;    // AF2 = TIM3_CH3
      TIM3->PSC = 15;            // 1 MHz
      TIM3->ARR = 999;           // 1 kHz PWM
      TIM3->CCR3 = 250;          // 25 %
      TIM3->CCMR2 |= (6U << 4) | TIM_CCMR2_OC3PE;
      TIM3->CCER |= TIM_CCER_CC3E;
      TIM3->CR1 |= TIM_CR1_CEN;
      while (1) { }
    }`, 20);
    expect(r.error).toBeNull();
    expect(r.mcu.ledBrightness("LD1")).toBeCloseTo(0.25, 2);
    const tr = r.mcu.traces.PB0.filter((p) => p.t > 5 && p.t < 15);
    expect(tr.length).toBeGreaterThan(15);
    const highs = tr.filter((p) => p.v === 1).map((p) => p.t);
    const lows = tr.filter((p) => p.v === 0).map((p) => p.t);
    expect(lows.find((t) => t > highs[0])! - highs[0]).toBeCloseTo(0.25, 2);
  });

  it("runs the HAL PWM version too", () => {
    const r = run(`
      TIM_HandleTypeDef htim4;
      int main(void) {
        HAL_Init();
        __HAL_RCC_GPIOB_CLK_ENABLE();
        __HAL_RCC_TIM4_CLK_ENABLE();
        GPIO_InitTypeDef g = {0};
        g.Pin = GPIO_PIN_7; g.Mode = GPIO_MODE_AF_PP; g.Alternate = GPIO_AF2_TIM4;
        HAL_GPIO_Init(GPIOB, &g);
        htim4.Instance = TIM4;
        htim4.Init.Prescaler = 15;
        htim4.Init.Period = 999;
        HAL_TIM_PWM_Init(&htim4);
        TIM_OC_InitTypeDef oc = {0};
        oc.OCMode = TIM_OCMODE_PWM1; oc.Pulse = 800; oc.OCPolarity = TIM_OCPOLARITY_HIGH;
        HAL_TIM_PWM_ConfigChannel(&htim4, &oc, TIM_CHANNEL_2);
        HAL_TIM_PWM_Start(&htim4, TIM_CHANNEL_2);
        while (1) { }
      }`, 10);
    expect(r.error).toBeNull();
    expect(r.mcu.ledBrightness("LD2")).toBeCloseTo(0.8, 2);
  });
});

describe("ADC", () => {
  const adcRead = `
    volatile uint32_t value = 0;
    int main(void) {
      RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN;
      RCC->APB2ENR |= RCC_APB2ENR_ADC1EN;
      GPIOA->MODER |= (3U << (3 * 2));     // PA3 analog
      ADC1->SQR3 = 3;                      // channel 3 first
      ADC1->CR2 |= ADC_CR2_ADON;
      while (1) {
        ADC1->CR2 |= ADC_CR2_SWSTART;
        while (!(ADC1->SR & ADC_SR_EOC)) { }
        value = ADC1->DR;
        delay_ms(10);
      }
    }`;

  it("converts the voltage on PA3", () => {
    const r = new Runner();
    r.load(adcRead);
    r.mcu.analog.PA3 = 1.0;
    r.step(25, 1e6);
    expect(r.error).toBeNull();
    expect(r.mcu.read("ADC1", "DR")).toBe(Math.round((1.0 / 3.3) * 4095));
    expect(r.mcu.notes.filter((n) => n.id.startsWith("adc"))).toEqual([]);
  });

  it("uses a real board's reading when one arrives", () => {
    const r = new Runner();
    r.load(adcRead);
    r.mcu.externalAdc[3] = 1234;
    r.mcu.adcFromPin.add(3);
    r.step(25, 1e6);
    expect(r.mcu.read("ADC1", "DR")).toBe(1234);
  });

  it("explains SWSTART with the ADC off", () => {
    const r = run(adcRead.replace("ADC1->CR2 |= ADC_CR2_ADON;", ""), 5);
    expect(r.mcu.notes.some((n) => n.id === "adc-off")).toBe(true);
  });

  it("runs the HAL polling version", () => {
    const r = new Runner();
    r.load(`
      ADC_HandleTypeDef hadc1;
      volatile uint32_t v = 0;
      int main(void) {
        HAL_Init();
        __HAL_RCC_GPIOA_CLK_ENABLE();
        __HAL_RCC_ADC1_CLK_ENABLE();
        GPIO_InitTypeDef g = {0};
        g.Pin = GPIO_PIN_3; g.Mode = GPIO_MODE_ANALOG;
        HAL_GPIO_Init(GPIOA, &g);
        hadc1.Instance = ADC1;
        hadc1.Init.Resolution = ADC_RESOLUTION_12B;
        hadc1.Init.NbrOfConversion = 1;
        HAL_ADC_Init(&hadc1);
        ADC_ChannelConfTypeDef c = {0};
        c.Channel = ADC_CHANNEL_3; c.Rank = 1; c.SamplingTime = ADC_SAMPLETIME_84CYCLES;
        HAL_ADC_ConfigChannel(&hadc1, &c);
        while (1) {
          HAL_ADC_Start(&hadc1);
          if (HAL_ADC_PollForConversion(&hadc1, 10) == HAL_OK) v = HAL_ADC_GetValue(&hadc1);
          HAL_Delay(10);
        }
      }`);
    r.mcu.analog.PA3 = 3.3;
    r.step(25, 1e6);
    expect(r.error).toBeNull();
    expect(r.mcu.read("ADC1", "DR")).toBe(4095);
  });
});

describe("I2C", () => {
  const i2cRegs = `
    volatile int whole = 0;
    volatile int half = 0;
    int main(void) {
      RCC->AHB1ENR |= RCC_AHB1ENR_GPIOBEN;
      RCC->APB1ENR |= RCC_APB1ENR_I2C1EN;
      GPIOB->MODER = (GPIOB->MODER & ~((3U << 16) | (3U << 18))) | (2U << 16) | (2U << 18);
      GPIOB->OTYPER |= (1 << 8) | (1 << 9);
      GPIOB->PUPDR = (GPIOB->PUPDR & ~((3U << 16) | (3U << 18))) | (1U << 16) | (1U << 18);
      GPIOB->AFR[1] = (GPIOB->AFR[1] & ~0xFFU) | 0x44U;
      I2C1->TIMINGR = 0x00303D5B;
      I2C1->CR1 |= I2C_CR1_PE;
      while (1) {
        I2C1->CR2 = (0x48 << 1) | (1 << 16) | I2C_CR2_START;
        while (!(I2C1->ISR & I2C_ISR_TXIS)) { }
        I2C1->TXDR = 0x00;
        while (!(I2C1->ISR & I2C_ISR_TC)) { }
        I2C1->CR2 = (0x48 << 1) | I2C_CR2_RD_WRN | (2 << 16) | I2C_CR2_AUTOEND | I2C_CR2_START;
        while (!(I2C1->ISR & I2C_ISR_RXNE)) { }
        whole = I2C1->RXDR;
        while (!(I2C1->ISR & I2C_ISR_RXNE)) { }
        half = I2C1->RXDR;
        while (!(I2C1->ISR & I2C_ISR_STOPF)) { }
        I2C1->ICR = I2C_ICR_STOPCF;
        delay_ms(100);
      }
    }`;

  it("reads the temperature sensor with registers", () => {
    const r = new Runner();
    r.load(i2cRegs);
    r.mcu.temperature = 21.5;
    r.step(50, 1e6);
    expect(r.error).toBeNull();
    expect(r.rt!.globals.get("whole")?.v).toBe(21);
    expect(r.rt!.globals.get("half")?.v).toBe(0x80);
    expect(r.mcu.notes).toEqual([]);
  });

  it("NACKs a wrong address and explains the shift", () => {
    const r = run(i2cRegs.replace("(0x48 << 1) | (1 << 16)", "0x48 | (1 << 16)").replace("while (!(I2C1->ISR & I2C_ISR_TXIS)) { }", "while (!(I2C1->ISR & (I2C_ISR_TXIS | I2C_ISR_NACKF))) { }"), 5);
    expect(r.mcu.notes.some((n) => n.text.includes("0x48 << 1"))).toBe(true);
    expect(r.mcu.read("I2C1", "ISR") & (1 << 4)).toBeTruthy();
  });

  it("runs HAL_I2C_Mem_Read", () => {
    const r = new Runner();
    r.load(`
      I2C_HandleTypeDef hi2c1;
      uint8_t buf[2];
      volatile int st = 9;
      int main(void) {
        __HAL_RCC_GPIOB_CLK_ENABLE();
        __HAL_RCC_I2C1_CLK_ENABLE();
        GPIO_InitTypeDef g = {0};
        g.Pin = GPIO_PIN_8 | GPIO_PIN_9; g.Mode = GPIO_MODE_AF_OD; g.Pull = GPIO_PULLUP; g.Alternate = GPIO_AF4_I2C1;
        HAL_GPIO_Init(GPIOB, &g);
        hi2c1.Instance = I2C1;
        hi2c1.Init.Timing = 0x00303D5B;
        hi2c1.Init.AddressingMode = I2C_ADDRESSINGMODE_7BIT;
        HAL_I2C_Init(&hi2c1);
        st = HAL_I2C_Mem_Read(&hi2c1, 0x48 << 1, 0x00, I2C_MEMADD_SIZE_8BIT, buf, 2, 100);
        while (1) { }
      }`);
    r.mcu.temperature = 30;
    r.step(20, 1e6);
    expect(r.error).toBeNull();
    expect(r.rt!.globals.get("st")?.v).toBe(0);
    expect((r.rt!.globals.get("buf")?.v as { a: number[] }).a.slice(0, 2)).toEqual([30, 0]);
  });
});

describe("SPI", () => {
  const spiRegs = (dr: string) => `
    volatile int id = 0;
    uint8_t spi_xfer(uint8_t b) {
      while (!(SPI1->SR & SPI_SR_TXE)) { }
      ${dr} = b;
      while (!(SPI1->SR & SPI_SR_RXNE)) { }
      return ${dr};
    }
    int main(void) {
      RCC->AHB1ENR |= RCC_AHB1ENR_GPIOAEN | RCC_AHB1ENR_GPIODEN;
      RCC->APB2ENR |= RCC_APB2ENR_SPI1EN;
      GPIOA->MODER = (GPIOA->MODER & ~(0x3FU << 10)) | (0x2AU << 10);   // PA5..7 AF
      GPIOA->AFR[0] = (GPIOA->AFR[0] & ~0xFFF00000U) | 0x55500000U;   // AF5
      GPIOD->MODER = (GPIOD->MODER & ~(3U << 28)) | (1U << 28);       // PD14 output
      GPIOD->BSRR = (1 << 14);                                         // CS high
      SPI1->CR1 = SPI_CR1_MSTR | SPI_CR1_SSM | SPI_CR1_SSI | (3U << 3);
      SPI1->CR2 = (7U << 8) | SPI_CR2_FRXTH;
      SPI1->CR1 |= SPI_CR1_SPE;
      GPIOD->BSRR = (1 << 30);          // CS low
      spi_xfer(0x80 | 0x0F);
      id = spi_xfer(0xFF);
      GPIOD->BSRR = (1 << 14);          // CS high
      while (1) { }
    }`;

  it("reads WHO_AM_I with 8-bit DR access", () => {
    const r = run(spiRegs("*(volatile uint8_t *)&SPI1->DR"), 5);
    expect(r.error).toBeNull();
    expect(r.rt!.globals.get("id")?.v).toBe(0x33);
    expect(r.mcu.notes).toEqual([]);
  });

  it("warns about data packing with a plain DR write", () => {
    const r = run(spiRegs("SPI1->DR"), 5);
    expect(r.mcu.notes.some((n) => n.id === "spi-packing")).toBe(true);
    expect(r.rt!.globals.get("id")?.v).not.toBe(0x33);
  });

  it("flags a mode fault without SSI", () => {
    const r = run(spiRegs("*(volatile uint8_t *)&SPI1->DR").replace("SPI_CR1_SSM | SPI_CR1_SSI", "SPI_CR1_SSM"), 5);
    expect(r.mcu.notes.some((n) => n.id === "spi-modf")).toBe(true);
  });
});

describe("real board inputs", () => {
  it("ignores floating pins on other ports for the EXTI port warning", () => {
    const r = new Runner();
    r.load(`void EXTI15_10_IRQHandler(void) { EXTI->PR = (1 << 13); }
      int main(void) {
        RCC->AHB1ENR |= 0x7F; RCC->APB2ENR |= (1 << 14);
        SYSCFG->EXTICR[3] = (2U << 4); EXTI->RTSR |= (1 << 13); EXTI->IMR |= (1 << 13);
        NVIC_EnableIRQ(EXTI15_10_IRQn);
        while (1) { }
      }`);
    r.step(1, 1e5);
    r.mcu.setExternalInputs([0, 0, 0, 0, 0, 1 << 13, 0]);   // PF13 flickers
    r.mcu.setExternalInputs([0, 0, 0, 0, 0, 0, 0]);
    expect(r.mcu.notes.some((n) => n.id.startsWith("exti-port"))).toBe(false);
    r.mcu.setExternalInputs([0, 0, 1 << 13, 0, 0, 0, 0]);   // real B1
    r.step(1, 1e5);
    expect(r.isrCount).toBe(1);
  });

  it("catches a short press that starts and ends between two screen frames", () => {
    const r = new Runner();
    r.load(`void EXTI15_10_IRQHandler(void) { if (EXTI->PR & (1 << 13)) { EXTI->PR = (1 << 13); GPIOB->ODR ^= 1; } }
      int main(void) {
        RCC->AHB1ENR = (1<<1) | (1<<2); RCC->APB2ENR = (1 << 14);
        GPIOB->MODER &= ~(3U<<0); GPIOB->MODER |= (1U<<0);
        SYSCFG->EXTICR[3] &= ~(0xF << 4); SYSCFG->EXTICR[3] |= (0x2 << 4);
        EXTI->RTSR |= (1 << 13); EXTI->IMR |= (1 << 13);
        NVIC_EnableIRQ(EXTI15_10_IRQn);
        while (1) { }
      }`);
    r.step(1, 1e5);
    // Noisy port F plus a press and release, all replayed before the code runs again.
    for (let i = 0; i < 20; i++) r.mcu.setExternalInputs([0, 0, 0, 0, 0, i & 1 ? 0xffff : 0, 0]);
    r.mcu.setExternalInputs([0, 0, 1 << 13, 0, 0, 0, 0]);
    r.mcu.setExternalInputs([0, 0, 0, 0, 0, 0x1234, 0]);
    r.step(1, 1e5);
    expect(r.isrCount).toBe(1);
    expect(r.mcu.read("GPIOB", "ODR") & 1).toBe(1);
  });
});
