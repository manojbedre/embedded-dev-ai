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
