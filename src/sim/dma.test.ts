import { describe, expect, it } from "vitest";
import { Runner } from "./runtime";

const UART = `
void uart_init(void) {
  RCC->AHB1ENR |= (1 << 3) | (1 << 21);       // GPIOD, DMA1
  RCC->APB1ENR |= (1 << 18);                  // USART3
  GPIOD->MODER = (GPIOD->MODER & ~(0xF << 16)) | (0xA << 16);
  GPIOD->AFR[1] = (GPIOD->AFR[1] & ~0xFF) | 0x77;
  USART3->BRR = 139;
  USART3->CR3 |= (1 << 7) | (1 << 6);         // DMAT, DMAR
  USART3->CR1 = (1 << 3) | (1 << 2) | 1;
}
`;

describe("DMA1 with USART3", () => {
  it("sends a whole buffer with no CPU help and raises transfer complete", () => {
    const r = new Runner();
    r.load(`${UART}
      char msg[] = "Hello from DMA!\\r\\n";
      volatile int done = 0;
      void DMA1_Stream3_IRQHandler(void) {
        if (DMA1->LISR & (1 << 27)) { DMA1->LIFCR = (1 << 27); done++; }
      }
      int main(void) {
        uart_init();
        DMA1_Stream3->PAR  = (uint32_t)&USART3->TDR;
        DMA1_Stream3->M0AR = (uint32_t)msg;
        DMA1_Stream3->NDTR = 17;
        DMA1_Stream3->CR = (4 << 25) | (1 << 10) | (1 << 6) | (1 << 4);
        NVIC_EnableIRQ(DMA1_Stream3_IRQn);
        DMA1_Stream3->CR |= 1;
        while (1) { }
      }`);
    r.step(10, 5_000_000);
    expect(r.error).toBeNull();
    expect(r.mcu.uartOut).toBe("Hello from DMA!\r\n");
    expect(Number(r.rt!.globals.get("done")!.v)).toBe(1);
    expect(r.mcu.read("DMA1_Stream3", "NDTR")).toBe(0);
    expect(r.mcu.read("DMA1_Stream3", "CR") & 1).toBe(0);
  });

  it("explains a wrong channel and a wrong peripheral address", () => {
    const r = new Runner();
    r.load(`${UART}
      char msg[] = "x";
      int main(void) {
        uart_init();
        DMA1_Stream3->PAR = (uint32_t)&USART3->RDR;
        DMA1_Stream3->M0AR = (uint32_t)msg;
        DMA1_Stream3->NDTR = 1;
        DMA1_Stream3->CR = (4 << 25) | (1 << 10) | (1 << 6) | 1;
        while (1) { }
      }`);
    r.step(5, 1_000_000);
    expect(r.mcu.uartOut).toBe("");
    expect(r.mcu.notes.map((n) => n.id)).toContain("dma-par-3");
  });

  it("receives typed bytes into a circular buffer", () => {
    const r = new Runner();
    r.load(`${UART}
      uint8_t rx[8];
      int main(void) {
        uart_init();
        DMA1_Stream1->PAR = (uint32_t)&USART3->RDR;
        DMA1_Stream1->M0AR = (uint32_t)rx;
        DMA1_Stream1->NDTR = 8;
        DMA1_Stream1->CR = (4 << 25) | (1 << 10) | (1 << 8) | 1;
        while (1) { }
      }`);
    r.step(2, 1_000_000);
    for (const ch of "abcdefghij") r.mcu.receive(ch.charCodeAt(0));
    r.step(20, 5_000_000);
    expect(r.error).toBeNull();
    const rx = r.rt!.globals.get("rx")!.v as { a: number[] };
    expect(String.fromCharCode(...rx.a)).toBe("ijcdefgh");
    expect(r.mcu.read("DMA1_Stream1", "NDTR")).toBe(6);
  });
});
