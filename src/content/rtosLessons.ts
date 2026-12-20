// The FreeRTOS track: the same Lesson shape as the Beginner lessons, run on the simulator's
// FreeRTOS model (src/sim/rtos.ts).
import type { Runner } from "@/sim/runtime";
import type { Lesson } from "./lessons";
import type { Theory } from "./theory";
import type { StmExtras } from "./stmExamples";

/** The gaps in ms between the last few changes of a pin. */
function gaps(r: Runner, pin: string, n = 4): number[] {
  const tr = r.mcu.traces[pin] ?? [];
  const t = tr.slice(-(n + 1)).map((p) => p.t);
  return t.slice(1).map((x, i) => x - t[i]);
}
/** True if the pin has changed at least n times and every recent gap is close to ms. */
export function blinksEvery(r: Runner, pin: string, ms: number, n = 4): boolean {
  const g = gaps(r, pin, n);
  return g.length >= n && g.every((x) => Math.abs(x - ms) <= Math.max(3, ms * 0.1));
}
const started = (r: Runner) => r.rtosMode;
const tasks = (r: Runner) => r.rt?.rtos.tasks ?? [];
const noBusyDelay = (code: string) => !/\b(HAL_Delay|delay_ms)\s*\(/.test(code);

const INCLUDES = `#include "FreeRTOS.h"
#include "task.h"
#include "stm32f7xx.h"
`;
const LED_INIT = `  RCC->AHB1ENR |= (1 << 1);                                   // GPIOB clock
  GPIOB->MODER = (GPIOB->MODER & ~((3U << 0) | (3U << 14) | (3U << 28)))
               | (1U << 0) | (1U << 14) | (1U << 28);         // LD1, LD2, LD3 outputs`;
const BTN_INIT = `  RCC->AHB1ENR |= (1 << 2);                                   // GPIOC clock
  GPIOC->MODER &= ~(3U << 26);                                // PC13 (B1) input`;
const UART = `void uart_init(void)
{
  RCC->AHB1ENR |= (1 << 3);
  RCC->APB1ENR |= (1 << 18);
  GPIOD->MODER = (GPIOD->MODER & ~(0xFU << 16)) | (0xAU << 16);
  GPIOD->AFR[1] = (GPIOD->AFR[1] & ~0xFFU) | 0x77U;
  USART3->BRR = 16000000 / 115200;
  USART3->CR1 = (1 << 3) | (1 << 2) | (1 << 0);
}

void uart_puts(const char *s)
{
  for (int i = 0; s[i] != 0; i++) {
    while (!(USART3->ISR & (1 << 7))) { }
    USART3->TDR = s[i];
  }
}
`;

export const RTOS_LESSONS: Lesson[] = [
  {
    slug: "rtos-tasks",
    title: "Your first FreeRTOS tasks",
    level: "Advanced",
    track: "FreeRTOS",
    minutes: 30,
    summary: "Two independent jobs, each written as if it had the CPU to itself: the scheduler shares it out.",
    goal: "Blink LD1 every 200 ms and LD2 every 500 ms from two separate tasks, using vTaskDelay.",
    realWorld: "Every product with an RTOS is split into tasks this way: one reads sensors, one drives a motor, one talks to the network. Each is a simple loop, and the scheduler decides who runs.",
    steps: [
      { title: "Write each job as a task function", detail: "A task is a normal C function that takes a void * argument and never returns. Inside, an endless for (;;) loop does the work.", code: "void green_task(void *arg)\n{\n  for (;;) {\n    GPIOB->ODR ^= (1 << 0);\n    vTaskDelay(pdMS_TO_TICKS(200));\n  }\n}" },
      { title: "Wait with vTaskDelay, not HAL_Delay", detail: "vTaskDelay puts the task to sleep and gives the CPU to someone else. HAL_Delay spins in a loop and wastes it." },
      { title: "Create the tasks in main", detail: "xTaskCreate(function, name, stack size in words, parameter, priority, handle). Both tasks here get priority 1.", code: "xTaskCreate(green_task, \"green\", 128, NULL, 1, NULL);" },
      { title: "Start the scheduler", detail: "vTaskStartScheduler() never returns: from now on the tasks run. Anything after it in main only runs if there wasn't enough memory to start.", code: "vTaskStartScheduler();" },
    ],
    hal: `// The same in STM32CubeIDE, with CMSIS-RTOS v2 (the wrapper CubeMX generates around FreeRTOS)
#include "cmsis_os2.h"

void green_task(void *arg)
{
  for (;;) {
    HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_0);
    osDelay(200);                       // = vTaskDelay(200)
  }
}

void blue_task(void *arg)
{
  for (;;) {
    HAL_GPIO_TogglePin(GPIOB, GPIO_PIN_7);
    osDelay(500);
  }
}

int main(void)
{
  HAL_Init();
  SystemClock_Config();
  MX_GPIO_Init();
  osKernelInitialize();
  const osThreadAttr_t green = { .name = "green", .stack_size = 512, .priority = osPriorityNormal };
  const osThreadAttr_t blue  = { .name = "blue",  .stack_size = 512, .priority = osPriorityNormal };
  osThreadNew(green_task, NULL, &green);
  osThreadNew(blue_task, NULL, &blue);
  osKernelStart();                      // = vTaskStartScheduler()
  while (1) { }
}
`,
    solution: `${INCLUDES}
void green_task(void *arg)
{
  for (;;) {
    GPIOB->ODR ^= (1 << 0);             // LD1
    vTaskDelay(pdMS_TO_TICKS(200));
  }
}

void blue_task(void *arg)
{
  for (;;) {
    GPIOB->ODR ^= (1 << 7);             // LD2
    vTaskDelay(pdMS_TO_TICKS(500));
  }
}

int main(void)
{
${LED_INIT}

  xTaskCreate(green_task, "green", 128, NULL, 1, NULL);
  xTaskCreate(blue_task, "blue", 128, NULL, 1, NULL);
  vTaskStartScheduler();

  while (1) { }                         // only reached if the scheduler couldn't start
}
`,
    starter: `${INCLUDES}
void green_task(void *arg)
{
  for (;;) {
    GPIOB->ODR ^= (1 << 0);             // LD1
    vTaskDelay(pdMS_TO_TICKS(200));
  }
}

// TODO: write blue_task: toggle LD2 (PB7) every 500 ms

int main(void)
{
${LED_INIT}

  xTaskCreate(green_task, "green", 128, NULL, 1, NULL);
  // TODO: create blue_task
  vTaskStartScheduler();

  while (1) { }
}
`,
    mapping: [
      { hal: "osThreadNew(fn, NULL, &attr)", registers: "xTaskCreate(fn, \"name\", 128, NULL, prio, &handle)" },
      { hal: "osDelay(200)", registers: "vTaskDelay(pdMS_TO_TICKS(200))" },
      { hal: "osKernelStart()", registers: "vTaskStartScheduler()" },
      { hal: "osPriorityNormal", registers: "a number: higher = more important (0 is the idle task's)" },
    ],
    checks: [
      { id: "start", label: "The scheduler is running", test: (r) => started(r) },
      { id: "two", label: "Two tasks were created", test: (r) => tasks(r).length >= 2 },
      { id: "green", label: "LD1 blinks every 200 ms", test: (r) => blinksEvery(r, "PB0", 200) },
      { id: "blue", label: "LD2 blinks every 500 ms", test: (r) => blinksEvery(r, "PB7", 500, 3) },
      { id: "sleep", label: "Tasks wait with vTaskDelay, not HAL_Delay", test: (r, code, p) => p.has("green") && p.has("blue") && noBusyDelay(code) },
    ],
    tryNext: "Add a third task that blinks LD3 every 1 s. Then pass the pin number as the parameter, so one task function serves all three LEDs.",
  },
  {
    slug: "rtos-priorities",
    title: "Priorities and preemption",
    level: "Advanced",
    track: "FreeRTOS",
    minutes: 30,
    summary: "The most important task that can run always runs. Get the priorities wrong and a busy task starves everyone below it.",
    goal: "Fix the priorities so the alarm (LD3, every 100 ms) and the heartbeat (LD1, every 500 ms) keep their timing while a number-crunching task uses all the spare CPU.",
    realWorld: "A motor controller must react within microseconds while logging and display updates use whatever time is left. Choosing priorities is how you guarantee that.",
    steps: [
      { title: "Run the starter and watch the timeline", detail: "crunch never waits, and it has the highest priority, so LD1 and LD3 never get a turn." },
      { title: "Give the most urgent job the highest number", detail: "The alarm must never be late: priority 3. The heartbeat: 2. crunch, which can run any time: 1." },
      { title: "Check the timeline again", detail: "crunch now runs only when the other two are asleep in vTaskDelay. They wake on time and preempt it at once." },
    ],
    hal: `// CMSIS-RTOS v2 names for the same priorities
const osThreadAttr_t alarm = { .name = "alarm", .priority = osPriorityHigh };
const osThreadAttr_t heart = { .name = "heart", .priority = osPriorityAboveNormal };
const osThreadAttr_t crunch = { .name = "crunch", .priority = osPriorityBelowNormal };
`,
    solution: `${INCLUDES}
volatile uint32_t results = 0;

void alarm_task(void *arg)              // must never be late
{
  for (;;) {
    GPIOB->ODR ^= (1 << 14);            // LD3
    vTaskDelay(100);
  }
}

void heartbeat_task(void *arg)
{
  for (;;) {
    GPIOB->ODR ^= (1 << 0);             // LD1
    vTaskDelay(500);
  }
}

void crunch_task(void *arg)             // never waits: uses every spare moment
{
  for (;;) {
    results++;
  }
}

int main(void)
{
${LED_INIT}

  xTaskCreate(alarm_task, "alarm", 128, NULL, 3, NULL);
  xTaskCreate(heartbeat_task, "heart", 128, NULL, 2, NULL);
  xTaskCreate(crunch_task, "crunch", 128, NULL, 1, NULL);
  vTaskStartScheduler();
  while (1) { }
}
`,
    starter: `${INCLUDES}
volatile uint32_t results = 0;

void alarm_task(void *arg)              // must never be late
{
  for (;;) {
    GPIOB->ODR ^= (1 << 14);            // LD3
    vTaskDelay(100);
  }
}

void heartbeat_task(void *arg)
{
  for (;;) {
    GPIOB->ODR ^= (1 << 0);             // LD1
    vTaskDelay(500);
  }
}

void crunch_task(void *arg)             // never waits: uses every spare moment
{
  for (;;) {
    results++;
  }
}

int main(void)
{
${LED_INIT}

  // TODO: these priorities are wrong. Fix them.
  xTaskCreate(alarm_task, "alarm", 128, NULL, 1, NULL);
  xTaskCreate(heartbeat_task, "heart", 128, NULL, 1, NULL);
  xTaskCreate(crunch_task, "crunch", 128, NULL, 3, NULL);
  vTaskStartScheduler();
  while (1) { }
}
`,
    mapping: [
      { hal: "osPriorityHigh", registers: "a higher number in xTaskCreate" },
      { hal: "osThreadSetPriority(id, p)", registers: "vTaskPrioritySet(handle, p)" },
      { hal: "osThreadYield()", registers: "taskYIELD()" },
    ],
    checks: [
      { id: "alarm", label: "LD3 (alarm) blinks every 100 ms", test: (r) => blinksEvery(r, "PB14", 100, 6) },
      { id: "heart", label: "LD1 (heartbeat) blinks every 500 ms", test: (r) => blinksEvery(r, "PB0", 500, 3) },
      { id: "crunch", label: "crunch still gets the spare CPU time", test: (r) => (tasks(r).find((t) => t.fn === "crunch_task")?.cpuMs ?? 0) > 500 },
      { id: "order", label: "alarm > heartbeat > crunch", test: (r) => { const p = (f: string) => tasks(r).find((t) => t.fn === f)?.base ?? -1; return p("alarm_task") > p("heartbeat_task") && p("heartbeat_task") > p("crunch_task"); } },
    ],
    tryNext: "Change crunch_task's loop to HAL_Delay(1) between increments and watch the timeline: a busy wait still blocks everything below it.",
  },
  {
    slug: "rtos-queues",
    title: "Queues: passing data between tasks",
    level: "Advanced",
    track: "FreeRTOS",
    minutes: 35,
    summary: "One task reads the button, another drives the LED. A queue carries the messages and wakes the receiver.",
    goal: "The button task sends the press count into a queue. The LED task waits on the queue and blinks LD2 that many times.",
    realWorld: "Queues are the main way tasks talk: a UART task queues received commands, a sensor task queues readings for a logger. No shared variables, no races.",
    steps: [
      { title: "Create the queue before the scheduler starts", detail: "xQueueCreate(length, item size). Here 5 items of one int each.", code: "q = xQueueCreate(5, sizeof(int));" },
      { title: "Send a copy of a variable", detail: "xQueueSend copies the item into the queue. Pass its address. The last argument is how long to wait if the queue is full.", code: "xQueueSend(q, &count, 0);" },
      { title: "Receive and sleep until something arrives", detail: "With portMAX_DELAY the LED task sleeps without using any CPU until a message comes.", code: "if (xQueueReceive(q, &n, portMAX_DELAY) == pdTRUE) { … }" },
    ],
    hal: `// CMSIS-RTOS v2
osMessageQueueId_t q = osMessageQueueNew(5, sizeof(int), NULL);
osMessageQueuePut(q, &count, 0, 0);                  // = xQueueSend(q, &count, 0)
osMessageQueueGet(q, &n, NULL, osWaitForever);       // = xQueueReceive(q, &n, portMAX_DELAY)
`,
    solution: `${INCLUDES}#include "queue.h"

QueueHandle_t q;

void button_task(void *arg)
{
  int count = 0;
  int was = 0;
  for (;;) {
    int now = (GPIOC->IDR >> 13) & 1;
    if (now && !was) {                  // a new press
      count++;
      xQueueSend(q, &count, 0);
    }
    was = now;
    vTaskDelay(10);                     // check 100 times a second
  }
}

void led_task(void *arg)
{
  int n;
  for (;;) {
    if (xQueueReceive(q, &n, portMAX_DELAY) == pdTRUE) {
      for (int i = 0; i < n; i++) {
        GPIOB->BSRR = (1 << 7);  vTaskDelay(100);
        GPIOB->BSRR = (1 << 23); vTaskDelay(100);
      }
    }
  }
}

int main(void)
{
${LED_INIT}
${BTN_INIT}

  q = xQueueCreate(5, sizeof(int));
  xTaskCreate(button_task, "button", 128, NULL, 2, NULL);
  xTaskCreate(led_task, "led", 128, NULL, 1, NULL);
  vTaskStartScheduler();
  while (1) { }
}
`,
    starter: `${INCLUDES}#include "queue.h"

QueueHandle_t q;

void button_task(void *arg)
{
  int count = 0;
  int was = 0;
  for (;;) {
    int now = (GPIOC->IDR >> 13) & 1;
    if (now && !was) {                  // a new press
      count++;
      // TODO: send count into the queue
    }
    was = now;
    vTaskDelay(10);
  }
}

void led_task(void *arg)
{
  int n;
  for (;;) {
    // TODO: wait for a number from the queue, then blink LD2 n times
  }
}

int main(void)
{
${LED_INIT}
${BTN_INIT}

  // TODO: create the queue (5 ints)
  xTaskCreate(button_task, "button", 128, NULL, 2, NULL);
  xTaskCreate(led_task, "led", 128, NULL, 1, NULL);
  vTaskStartScheduler();
  while (1) { }
}
`,
    mapping: [
      { hal: "osMessageQueueNew(5, sizeof(int), NULL)", registers: "xQueueCreate(5, sizeof(int))" },
      { hal: "osMessageQueuePut(q, &v, 0, timeout)", registers: "xQueueSend(q, &v, timeout)" },
      { hal: "osMessageQueueGet(q, &v, NULL, osWaitForever)", registers: "xQueueReceive(q, &v, portMAX_DELAY)" },
      { hal: "osMessageQueueGetCount(q)", registers: "uxQueueMessagesWaiting(q)" },
    ],
    checks: [
      { id: "queue", label: "A queue was created", test: (r) => (r.rt?.rtos.queues.length ?? 0) > 0 },
      { id: "sent", label: "A button press was sent into the queue", test: (r) => (r.rt?.rtos.queues[0]?.sent ?? 0) > 0 },
      { id: "blink", label: "LD2 blinked after a press", test: (r, _c, p) => p.has("sent") && (r.mcu.traces.PB7 ?? []).filter((x) => x.v === 1).length >= 1 },
      { id: "asleep", label: "The LED task sleeps on the queue (no polling)", test: (r, _c, p) => { const t = tasks(r).find((x) => x.fn === "led_task"); return p.has("blink") && !!t && t.cpuMs < r.mcu.now * 0.05; } },
    ],
    tryNext: "Press B1 five times quickly: the LED task works through them in order. Make the queue length 1 and send with a timeout of 0: what happens to presses while it's blinking?",
  },
  {
    slug: "rtos-isr-semaphore",
    title: "Interrupts and semaphores",
    level: "Advanced",
    track: "FreeRTOS",
    minutes: 35,
    summary: "Keep the interrupt tiny: it only gives a semaphore. A high-priority task wakes up and does the real work.",
    goal: "The B1 interrupt gives a binary semaphore with xSemaphoreGiveFromISR. A task waiting on it toggles LD3 for every press.",
    realWorld: "This is called deferred interrupt processing. A UART, a DMA transfer or a sensor's data-ready pin interrupt does almost nothing in the handler; a task does the parsing and logic.",
    steps: [
      { title: "Create a binary semaphore", detail: "It starts empty (0). Giving makes it 1; taking waits until it is 1, then makes it 0.", code: "sem = xSemaphoreCreateBinary();" },
      { title: "Give it from the interrupt", detail: "In an interrupt use the FromISR version, which never blocks. woken tells you if a more important task became ready.", code: "BaseType_t woken = pdFALSE;\nxSemaphoreGiveFromISR(sem, &woken);\nportYIELD_FROM_ISR(woken);" },
      { title: "Take it in the task", detail: "The task sleeps in xSemaphoreTake until the interrupt gives the semaphore.", code: "xSemaphoreTake(sem, portMAX_DELAY);" },
    ],
    hal: `// CMSIS-RTOS v2: a semaphore with max count 1, starting at 0
osSemaphoreId_t sem = osSemaphoreNew(1, 0, NULL);
osSemaphoreRelease(sem);                  // works in an ISR too
osSemaphoreAcquire(sem, osWaitForever);
`,
    solution: `${INCLUDES}#include "semphr.h"

SemaphoreHandle_t button_sem;

void EXTI15_10_IRQHandler(void)
{
  if (EXTI->PR & (1 << 13)) {
    EXTI->PR = (1 << 13);
    BaseType_t woken = pdFALSE;
    xSemaphoreGiveFromISR(button_sem, &woken);   // the only work done here
    portYIELD_FROM_ISR(woken);
  }
}

void button_task(void *arg)
{
  for (;;) {
    xSemaphoreTake(button_sem, portMAX_DELAY);    // sleep until the interrupt
    GPIOB->ODR ^= (1 << 14);                      // LD3
  }
}

int main(void)
{
${LED_INIT}
${BTN_INIT}
  RCC->APB2ENR |= (1 << 14);                      // SYSCFG
  SYSCFG->EXTICR[3] = (SYSCFG->EXTICR[3] & ~(0xF << 4)) | (0x2 << 4);
  EXTI->RTSR |= (1 << 13);
  EXTI->IMR  |= (1 << 13);
  NVIC_EnableIRQ(EXTI15_10_IRQn);

  button_sem = xSemaphoreCreateBinary();
  xTaskCreate(button_task, "button", 128, NULL, 3, NULL);
  vTaskStartScheduler();
  while (1) { }
}
`,
    starter: `${INCLUDES}#include "semphr.h"

SemaphoreHandle_t button_sem;

void EXTI15_10_IRQHandler(void)
{
  if (EXTI->PR & (1 << 13)) {
    EXTI->PR = (1 << 13);
    // TODO: give button_sem (FromISR version)
  }
}

void button_task(void *arg)
{
  for (;;) {
    // TODO: wait for the semaphore, then toggle LD3
  }
}

int main(void)
{
${LED_INIT}
${BTN_INIT}
  RCC->APB2ENR |= (1 << 14);
  SYSCFG->EXTICR[3] = (SYSCFG->EXTICR[3] & ~(0xF << 4)) | (0x2 << 4);
  EXTI->RTSR |= (1 << 13);
  EXTI->IMR  |= (1 << 13);
  NVIC_EnableIRQ(EXTI15_10_IRQn);

  // TODO: create the binary semaphore
  xTaskCreate(button_task, "button", 128, NULL, 3, NULL);
  vTaskStartScheduler();
  while (1) { }
}
`,
    mapping: [
      { hal: "osSemaphoreNew(1, 0, NULL)", registers: "xSemaphoreCreateBinary()" },
      { hal: "osSemaphoreRelease(s) (in an ISR)", registers: "xSemaphoreGiveFromISR(s, &woken); portYIELD_FROM_ISR(woken);" },
      { hal: "osSemaphoreAcquire(s, osWaitForever)", registers: "xSemaphoreTake(s, portMAX_DELAY)" },
    ],
    checks: [
      { id: "sem", label: "A semaphore was created", test: (r) => (r.rt?.rtos.sems.length ?? 0) > 0 },
      { id: "fromisr", label: "The interrupt uses xSemaphoreGiveFromISR", test: (r, code) => r.isrCount > 0 && /xSemaphoreGiveFromISR/.test(code) },
      { id: "toggle", label: "LD3 toggles on a press", test: (r, _c, p) => p.has("fromisr") && (r.mcu.traces.PB14 ?? []).length >= 2 },
      { id: "sleeps", label: "The task sleeps while nothing happens", test: (r, _c, p) => { const t = tasks(r).find((x) => x.fn === "button_task"); return p.has("toggle") && !!t && t.cpuMs < r.mcu.now * 0.05; } },
    ],
    tryNext: "Press B1 twice very quickly: a binary semaphore can only remember one give. Switch to xSemaphoreCreateCounting(10, 0) so no press is lost.",
  },
  {
    slug: "rtos-mutex",
    title: "Mutexes: sharing the UART safely",
    level: "Advanced",
    track: "FreeRTOS",
    minutes: 35,
    summary: "Two tasks printing at the same time mix their letters. A mutex lets one finish its line before the other starts.",
    goal: "Protect uart_puts with a mutex so every line from the sensor and motor tasks arrives whole.",
    realWorld: "Any shared resource needs this: a UART, an I2C bus, an SPI flash, a global settings struct. Interviewers love the follow-up: priority inversion, and how a mutex fixes it with priority inheritance.",
    steps: [
      { title: "Run the starter and read the terminal", detail: "Each line takes about 2 ms to send. The scheduler switches between equal-priority tasks every 1 ms tick, so lines get mixed." },
      { title: "Create one mutex for the UART", detail: "A mutex is a lock that only its owner can unlock.", code: "uart_mutex = xSemaphoreCreateMutex();" },
      { title: "Take it before printing, give it after", detail: "If the other task holds it, this one sleeps until it's given back.", code: "xSemaphoreTake(uart_mutex, portMAX_DELAY);\nuart_puts(\"[sensor] temperature 24\\r\\n\");\nxSemaphoreGive(uart_mutex);" },
    ],
    hal: `// CMSIS-RTOS v2
osMutexId_t uart_mutex = osMutexNew(NULL);       // priority inheritance on by default in CubeMX
osMutexAcquire(uart_mutex, osWaitForever);
osMutexRelease(uart_mutex);
`,
    solution: `${INCLUDES}#include "semphr.h"

${UART}
SemaphoreHandle_t uart_mutex;

void sensor_task(void *arg)
{
  for (;;) {
    xSemaphoreTake(uart_mutex, portMAX_DELAY);
    uart_puts("[sensor] temperature 24\\r\\n");
    xSemaphoreGive(uart_mutex);
    vTaskDelay(20);
  }
}

void motor_task(void *arg)
{
  for (;;) {
    xSemaphoreTake(uart_mutex, portMAX_DELAY);
    uart_puts("[motor] speed 1200 rpm\\r\\n");
    xSemaphoreGive(uart_mutex);
    vTaskDelay(20);
  }
}

int main(void)
{
  uart_init();
  uart_mutex = xSemaphoreCreateMutex();
  xTaskCreate(sensor_task, "sensor", 256, NULL, 1, NULL);
  xTaskCreate(motor_task, "motor", 256, NULL, 1, NULL);
  vTaskStartScheduler();
  while (1) { }
}
`,
    starter: `${INCLUDES}#include "semphr.h"

${UART}
SemaphoreHandle_t uart_mutex;

void sensor_task(void *arg)
{
  for (;;) {
    uart_puts("[sensor] temperature 24\\r\\n");   // TODO: protect with the mutex
    vTaskDelay(20);
  }
}

void motor_task(void *arg)
{
  for (;;) {
    uart_puts("[motor] speed 1200 rpm\\r\\n");    // TODO: protect with the mutex
    vTaskDelay(20);
  }
}

int main(void)
{
  uart_init();
  // TODO: create the mutex
  xTaskCreate(sensor_task, "sensor", 256, NULL, 1, NULL);
  xTaskCreate(motor_task, "motor", 256, NULL, 1, NULL);
  vTaskStartScheduler();
  while (1) { }
}
`,
    mapping: [
      { hal: "osMutexNew(NULL)", registers: "xSemaphoreCreateMutex()" },
      { hal: "osMutexAcquire(m, osWaitForever)", registers: "xSemaphoreTake(m, portMAX_DELAY)" },
      { hal: "osMutexRelease(m)", registers: "xSemaphoreGive(m)" },
    ],
    checks: [
      { id: "mutex", label: "A mutex was created", test: (r) => (r.rt?.rtos.sems ?? []).some((s) => s.kind === "mutex") },
      { id: "both", label: "Both tasks printed", test: (r) => r.mcu.uartOut.includes("[sensor]") && r.mcu.uartOut.includes("[motor]") },
      { id: "clean", label: "20 lines in a row arrived whole", test: (r, _c, p) => {
        if (!p.has("mutex")) return false;
        const lines = r.mcu.uartOut.split("\r\n").slice(0, -1);
        return lines.length >= 20 && lines.every((l) => l === "[sensor] temperature 24" || l === "[motor] speed 1200 rpm");
      } },
    ],
    tryNext: "Give motor_task priority 2 and add a third task at priority 3 that also prints. Then read about priority inversion in the theory tab: which task would wait for whom without priority inheritance?",
  },
];

export const RTOS_THEORY: Record<string, Theory> = {
  "rtos-tasks": {
    terms: [
      { term: "RTOS", plain: "Real-time operating system: a small piece of code that lets several jobs share one CPU and still meet their deadlines.", like: "A referee giving each player turns, always giving the ball to the most urgent one." },
      { term: "Task", plain: "One job, written as a function with an endless loop. Each task has its own stack, so it keeps its local variables while others run.", why: "You write each job as if it had the CPU to itself." },
      { term: "Scheduler", plain: "The part of FreeRTOS that decides which task runs. It runs on every tick and whenever a task waits or wakes." },
      { term: "Tick", plain: "A timer interrupt (SysTick), here every 1 ms. Delays are counted in ticks.", like: "The clock on the wall the referee looks at." },
      { term: "Blocked", plain: "A task waiting for something (time to pass, a queue item, a semaphore). It uses no CPU while blocked." },
      { term: "Idle task", plain: "FreeRTOS's own lowest-priority task. It runs when nobody else can, and is where the chip can sleep to save power." },
    ],
    bigPicture: [
      "Without an RTOS, one while(1) loop must juggle everything: blink this every 200 ms, that every 500 ms, check the button, talk to the UART. You end up with HAL_GetTick() comparisons everywhere.",
      "With FreeRTOS each job is its own simple loop. When a task calls vTaskDelay, it goes to sleep and the scheduler runs another one. The CPU is never wasted spinning.",
      "Each task has its own stack, which is where its local variables and return addresses live. That's why you give a stack size in xTaskCreate.",
    ],
    chain: ["main()", "xTaskCreate × N", "vTaskStartScheduler()", "SysTick every 1 ms", "scheduler picks a task", "task runs until it waits"],
    steps: [
      { title: "A task is a loop that waits", why: "A task that never waits keeps the CPU from every task of equal or lower priority.", code: "void green_task(void *arg)\n{\n  for (;;) {\n    GPIOB->ODR ^= (1 << 0);\n    vTaskDelay(pdMS_TO_TICKS(200));\n  }\n}", mistake: "Returning from a task function. FreeRTOS tasks must never return; end one with vTaskDelete(NULL)." },
      { title: "Create, then start", why: "xTaskCreate only registers the task. Nothing runs until vTaskStartScheduler().", code: "xTaskCreate(green_task, \"green\", 128, NULL, 1, NULL);\nvTaskStartScheduler();", math: ["stack 128 words = 512 bytes on a 32-bit CPU", "priority: 0 (idle) up to configMAX_PRIORITIES - 1"] },
    ],
    remember: [
      "One job per task, each an endless loop.",
      "Wait with vTaskDelay (sleeps), never HAL_Delay (spins).",
      "Nothing runs until vTaskStartScheduler(), and it never returns.",
    ],
  },
  "rtos-priorities": {
    terms: [
      { term: "Priority", plain: "A number per task. The scheduler always runs the highest-priority task that is ready." },
      { term: "Preemption", plain: "Stopping a running task immediately because a more important one became ready.", like: "An ambulance doesn't wait at the traffic light." },
      { term: "Time slicing", plain: "Tasks of the same priority take turns, one tick each." },
      { term: "Starvation", plain: "A task never runs because a higher-priority task never waits." },
    ],
    bigPicture: [
      "FreeRTOS is preemptive: the moment a higher-priority task wakes (its delay ends, a queue gets data), it takes the CPU, even in the middle of another task's line of code.",
      "Give the highest priority to the job with the tightest deadline, not to the most \"important-sounding\" or the busiest one. Busy, deadline-free work goes lowest.",
      "Rule of thumb: every task above the lowest must block regularly, or it starves everything beneath it.",
    ],
    chain: ["alarm wakes (prio 3)", "preempts crunch (prio 1)", "alarm toggles LD3", "alarm sleeps", "crunch continues"],
    steps: [
      { title: "Rate-monotonic: shorter period → higher priority", why: "It's the classic way to make every deadline when tasks are periodic.", code: "xTaskCreate(alarm_task, \"alarm\", 128, NULL, 3, NULL);   // every 100 ms\nxTaskCreate(heartbeat_task, \"heart\", 128, NULL, 2, NULL); // every 500 ms\nxTaskCreate(crunch_task, \"crunch\", 128, NULL, 1, NULL);   // no deadline" },
    ],
    remember: ["The highest-priority ready task always runs.", "Busy loops go at the lowest priority.", "Equal priorities share the CPU tick by tick."],
  },
  "rtos-queues": {
    terms: [
      { term: "Queue", plain: "A fixed-size FIFO of items, copied in and out. Safe to use from several tasks at once.", like: "A letterbox: drop a letter in, the other person takes it out later." },
      { term: "Blocking receive", plain: "xQueueReceive with a timeout puts the task to sleep until an item arrives." },
      { term: "By copy", plain: "The queue stores a copy of your variable, so you can reuse the variable right after sending." },
    ],
    bigPicture: [
      "Sharing a global variable between tasks invites races: one task can be interrupted halfway through updating it.",
      "A queue does the locking for you, wakes the receiver when data arrives, and buffers bursts (5 presses while the LED is busy are not lost).",
    ],
    chain: ["button_task sees a press", "xQueueSend(q, &count)", "led_task wakes from xQueueReceive", "blinks LD2 count times", "sleeps on the queue again"],
    steps: [
      { title: "Create it before the scheduler starts", why: "Both tasks need the handle from the first moment they run.", code: "q = xQueueCreate(5, sizeof(int));" },
      { title: "Send and receive by address", why: "The queue copies item-size bytes from / to that address.", code: "xQueueSend(q, &count, 0);\nxQueueReceive(q, &n, portMAX_DELAY);", mistake: "Passing the value instead of its address: xQueueSend(q, count, 0)." },
    ],
    remember: ["Tasks talk through queues, not globals.", "Receiving with portMAX_DELAY costs no CPU while waiting.", "The queue length decides how big a burst you can absorb."],
  },
  "rtos-isr-semaphore": {
    terms: [
      { term: "Binary semaphore", plain: "A flag that is either given (1) or not (0). Taking it waits until it's given, then clears it.", like: "A doorbell: someone rings, the person inside wakes up and answers." },
      { term: "FromISR", plain: "The interrupt-safe versions of FreeRTOS calls. They never block, because an interrupt can't wait." },
      { term: "Deferred processing", plain: "The interrupt only signals; a task does the work. Interrupts stay short, and the work runs at a priority you choose." },
    ],
    bigPicture: [
      "Long interrupt handlers delay every other interrupt and every task. The FreeRTOS way is: acknowledge the hardware, give a semaphore, return.",
      "A high-priority task waiting on that semaphore wakes immediately (portYIELD_FROM_ISR switches to it as the interrupt returns), so the response time is almost the same as doing the work in the handler.",
    ],
    chain: ["B1 pressed", "EXTI15_10 interrupt", "xSemaphoreGiveFromISR", "button_task wakes", "toggles LD3", "waits again"],
    steps: [
      { title: "In the handler: clear, give, yield", why: "Clear the hardware flag first, then signal the task.", code: "EXTI->PR = (1 << 13);\nBaseType_t woken = pdFALSE;\nxSemaphoreGiveFromISR(button_sem, &woken);\nportYIELD_FROM_ISR(woken);", mistake: "Calling xSemaphoreGive (without FromISR) in an interrupt: on a real board that corrupts the kernel or asserts." },
    ],
    remember: ["Interrupts: acknowledge, signal, return.", "Only FromISR functions in handlers.", "Binary semaphores remember one event; counting semaphores remember several."],
  },
  "rtos-mutex": {
    terms: [
      { term: "Mutex", plain: "A lock with an owner. Only the task that took it may give it back.", like: "The key to a single bathroom." },
      { term: "Critical section", plain: "Code that must not be interleaved with another task's use of the same resource." },
      { term: "Priority inversion", plain: "A high-priority task waits for a mutex held by a low-priority task, while a medium-priority task keeps the low one from running. The high task ends up waiting for the medium one." },
      { term: "Priority inheritance", plain: "While a high-priority task waits for a mutex, the holder runs at the high priority, so it finishes quickly. FreeRTOS mutexes do this; binary semaphores don't." },
      { term: "Deadlock", plain: "Two tasks each hold one lock and wait forever for the other's." },
    ],
    bigPicture: [
      "Sending one line over the UART takes about 2 ms. The scheduler switches between equal-priority tasks every 1 ms, so without a lock their letters interleave.",
      "A mutex makes the whole line a critical section. The second task sleeps on the mutex and runs as soon as it's given back.",
      "Use a mutex (not a binary semaphore) for locking: it has an owner and priority inheritance, which prevents priority inversion (the bug that famously reset the Mars Pathfinder lander).",
    ],
    chain: ["sensor takes the mutex", "motor tries, sleeps", "sensor sends its line", "sensor gives", "motor wakes and prints"],
    steps: [
      { title: "Lock around the whole use, and keep it short", why: "Hold a mutex only as long as you need the resource.", code: "xSemaphoreTake(uart_mutex, portMAX_DELAY);\nuart_puts(\"[sensor] temperature 24\\r\\n\");\nxSemaphoreGive(uart_mutex);", mistake: "Calling vTaskDelay while holding the mutex: everyone else waits for nothing." },
      { title: "Several locks: always the same order", why: "If task A takes X then Y, and task B takes Y then X, they can deadlock.", code: "// everywhere: take uart_mutex, then i2c_mutex" },
    ],
    remember: ["Mutex for locking, semaphore for signalling.", "Short critical sections.", "Same lock order everywhere prevents deadlock."],
  },
};

export const RTOS_EXTRAS: Record<string, StmExtras> = {
  "rtos-tasks": {
    examples: [
      {
        title: "One task function, three LEDs, using the parameter",
        code: `${INCLUDES}
void blink_task(void *arg)
{
  int pin = (int)arg;                     // which LED this copy drives
  for (;;) {
    GPIOB->ODR ^= (1 << pin);
    vTaskDelay(100 + pin * 20);
  }
}

int main(void)
{
${LED_INIT}
  xTaskCreate(blink_task, "ld1", 128, (void *)0, 1, NULL);
  xTaskCreate(blink_task, "ld2", 128, (void *)7, 1, NULL);
  xTaskCreate(blink_task, "ld3", 128, (void *)14, 1, NULL);
  vTaskStartScheduler();
}
`,
        result: "All three LEDs blink at slightly different speeds from one function.",
        note: "Each task has its own stack, so each copy has its own pin variable. The parameter is how you tell copies apart.",
        check: (t) => t.changes("LD1", 1000) >= 8 && t.changes("LD3", 1000) >= 2,
      },
      {
        title: "HAL_Delay in a task hogs the CPU",
        code: `${INCLUDES}
void spinner(void *arg) { for (;;) { GPIOB->ODR ^= (1 << 0); HAL_Delay(200); } }
void sleeper(void *arg) { for (;;) { GPIOB->ODR ^= (1 << 7); vTaskDelay(200); } }

int main(void)
{
${LED_INIT}
  xTaskCreate(spinner, "spinner", 128, NULL, 2, NULL);
  xTaskCreate(sleeper, "sleeper", 128, NULL, 1, NULL);
  vTaskStartScheduler();
}
`,
        result: "LD1 blinks, LD2 never does. The timeline shows spinner using 100 % of the CPU.",
        note: "HAL_Delay is a busy loop. At a higher priority it never lets sleeper run. Change it to vTaskDelay and both blink.",
        check: (t) => t.changes("LD1", 1000) >= 4 && t.changes("LD2", 1000) === 0,
      },
      {
        title: "A task that ends itself",
        code: `${INCLUDES}
void startup_task(void *arg)
{
  for (int i = 0; i < 6; i++) { GPIOB->ODR ^= (1 << 14); vTaskDelay(100); }
  vTaskDelete(NULL);                      // NULL = this task
}

void main_task(void *arg) { for (;;) { GPIOB->ODR ^= (1 << 0); vTaskDelay(500); } }

int main(void)
{
${LED_INIT}
  xTaskCreate(startup_task, "startup", 128, NULL, 2, NULL);
  xTaskCreate(main_task, "main", 128, NULL, 1, NULL);
  vTaskStartScheduler();
}
`,
        result: "LD3 flashes three times at start-up, then only LD1 keeps blinking.",
        note: "A task must never just return. vTaskDelete(NULL) is the proper way for a one-off job to finish.",
        check: (t) => { t.run(1000); return t.changes("LD3", 1000) === 0 && t.changes("LD1", 1100) >= 2; },
      },
    ],
    quickRef: [
      ["Call", "Does"],
      ["xTaskCreate(fn, \"name\", words, param, prio, &h)", "make a task (pdPASS if it worked)"],
      ["vTaskStartScheduler()", "start running tasks; never returns"],
      ["vTaskDelay(pdMS_TO_TICKS(ms))", "sleep for ms"],
      ["vTaskDelayUntil(&last, period)", "wake at exact multiples of period"],
      ["xTaskGetTickCount()", "ticks (ms) since the scheduler started"],
      ["vTaskDelete(NULL)", "end the calling task"],
      ["vTaskSuspend(h) / vTaskResume(h)", "pause / continue a task"],
    ],
    troubleshoot: [
      { error: "Task \"x\" returned from x_task()", why: "The loop ended or there was no loop.", fix: "Use for (;;) { … }, or call vTaskDelete(NULL) at the end." },
      { error: "Only one LED blinks", why: "A higher-priority task never waits (busy loop or HAL_Delay).", fix: "Use vTaskDelay in every task above the lowest priority." },
      { error: "Nothing runs at all", why: "vTaskStartScheduler() was never called, or xTaskCreate failed (out of heap).", fix: "Check the return value of xTaskCreate; raise configTOTAL_HEAP_SIZE." },
      { error: "HardFault after adding a local array", why: "Stack overflow: the task's stack was too small.", fix: "Give it more words in xTaskCreate; turn on configCHECK_FOR_STACK_OVERFLOW." },
    ],
  },
  "rtos-priorities": {
    examples: [
      {
        title: "Equal priorities share the CPU",
        code: `${INCLUDES}
volatile uint32_t a = 0;
volatile uint32_t b = 0;
void task_a(void *arg) { for (;;) a++; }
void task_b(void *arg) { for (;;) b++; }

int main(void)
{
  xTaskCreate(task_a, "A", 128, NULL, 1, NULL);
  xTaskCreate(task_b, "B", 128, NULL, 1, NULL);
  vTaskStartScheduler();
}
`,
        result: "Both counters grow at about the same rate. The timeline shows A and B swapping every 1 ms.",
        note: "That's time slicing: at each tick the scheduler hands the CPU to the next ready task of the same priority.",
        check: (t) => { t.run(200); const k = t.r.rt!.rtos.tasks; return Math.abs(k[0].cpuMs - k[1].cpuMs) < 5; },
      },
      {
        title: "Raise a priority at run time",
        code: `${INCLUDES}
TaskHandle_t worker;
void worker_task(void *arg) { for (;;) { } }
void boss_task(void *arg)
{
  vTaskDelay(300);
  vTaskPrioritySet(worker, 0);          // demote the busy worker to 0, the lowest
  for (;;) { GPIOB->ODR ^= (1 << 0); vTaskDelay(100); }
}

int main(void)
{
${LED_INIT}
  xTaskCreate(worker_task, "worker", 128, NULL, 1, &worker);
  xTaskCreate(boss_task, "boss", 128, NULL, 2, NULL);
  vTaskStartScheduler();
}
`,
        result: "LD1 starts blinking after 300 ms and keeps going.",
        note: "The handle from xTaskCreate lets other tasks control a task: change its priority, suspend or delete it.",
        check: (t) => { t.run(400); return t.changes("LD1", 1000) >= 8; },
      },
    ],
    quickRef: [
      ["Call / rule", "Meaning"],
      ["higher number = more important", "0 is the idle task's priority"],
      ["vTaskPrioritySet(h, p)", "change a priority"],
      ["uxTaskPriorityGet(NULL)", "the calling task's priority"],
      ["taskYIELD()", "let another task of the same priority run now"],
      ["configUSE_PREEMPTION 1", "a waking high-priority task runs at once"],
      ["configUSE_TIME_SLICING 1", "equal priorities share each tick"],
    ],
    troubleshoot: [
      { error: "A low-priority task never runs", why: "Starvation: a higher task never blocks.", fix: "Make every higher task wait (vTaskDelay, queue, semaphore)." },
      { error: "A deadline is missed now and then", why: "Another task at the same or higher priority sometimes runs long.", fix: "Give the deadline task a unique higher priority, and keep high tasks short." },
      { error: "Raising every priority didn't help", why: "Priorities are relative: if everyone is 5, nobody is special.", fix: "Order them by deadline: shortest period highest." },
    ],
  },
  "rtos-queues": {
    examples: [
      {
        title: "A sensor task feeds a logger task",
        code: `${INCLUDES}#include "queue.h"
${UART}
QueueHandle_t readings;

void sensor_task(void *arg)
{
  int t = 20;
  for (;;) { t++; xQueueSend(readings, &t, 0); vTaskDelay(100); }
}

void logger_task(void *arg)
{
  int v;
  for (;;) {
    xQueueReceive(readings, &v, portMAX_DELAY);
    uart_puts("T=");
    char s[3] = { '0' + v / 10, '0' + v % 10, 0 };
    uart_puts(s);
    uart_puts("\\r\\n");
  }
}

int main(void)
{
  uart_init();
  readings = xQueueCreate(8, sizeof(int));
  xTaskCreate(sensor_task, "sensor", 128, NULL, 2, NULL);
  xTaskCreate(logger_task, "logger", 256, NULL, 1, NULL);
  vTaskStartScheduler();
}
`,
        result: "T=21, T=22, T=23 … one line every 100 ms.",
        note: "The sensor never waits for the slow UART: it drops the reading in the queue and goes back to sleep.",
        check: (t) => { t.run(450); return /T=21\r\nT=22\r\nT=23/.test(t.r.mcu.uartOut); },
      },
      {
        title: "A full queue with a timeout",
        code: `${INCLUDES}#include "queue.h"
QueueHandle_t q;
volatile int dropped = 0;

void fast_producer(void *arg)
{
  int n = 0;
  for (;;) {
    n++;
    if (xQueueSend(q, &n, 0) != pdTRUE) dropped++;   // don't wait if full
    vTaskDelay(10);
  }
}

void slow_consumer(void *arg)
{
  int v;
  for (;;) { xQueueReceive(q, &v, portMAX_DELAY); vTaskDelay(50); }
}

int main(void)
{
${LED_INIT}
  q = xQueueCreate(3, sizeof(int));
  xTaskCreate(fast_producer, "fast", 128, NULL, 1, NULL);
  xTaskCreate(slow_consumer, "slow", 128, NULL, 1, NULL);
  vTaskStartScheduler();
}
`,
        result: "dropped keeps growing: 5 items arrive for every 1 taken, and the queue holds only 3.",
        note: "With a timeout of 0, xQueueSend returns pdFALSE straight away when the queue is full. Decide on purpose: wait, drop, or overwrite.",
        check: (t) => { t.run(500); return (t.r.rt!.globals.get("dropped")!.v as number) > 10; },
      },
    ],
    quickRef: [
      ["Call", "Does"],
      ["xQueueCreate(len, sizeof(T))", "a queue of len items"],
      ["xQueueSend(q, &v, ticks)", "copy v to the back (pdTRUE / pdFALSE)"],
      ["xQueueSendToFront(q, &v, ticks)", "urgent item, read next"],
      ["xQueueReceive(q, &v, ticks)", "take the oldest item"],
      ["xQueuePeek(q, &v, ticks)", "look without taking"],
      ["xQueueSendFromISR(q, &v, &woken)", "from an interrupt"],
      ["uxQueueMessagesWaiting(q)", "how many items are in it"],
    ],
    troubleshoot: [
      { error: "The receiver gets garbage", why: "Item size in xQueueCreate doesn't match the variable sent.", fix: "Use sizeof(the exact type) on both sides." },
      { error: "Items get lost", why: "Sending with timeout 0 into a full queue.", fix: "Make the queue longer, wait with a timeout, or make the consumer faster/higher priority." },
      { error: "HardFault on xQueueSend", why: "The queue handle is NULL: created after the scheduler started a task that used it, or creation failed.", fix: "Create queues before vTaskStartScheduler and check the handle." },
    ],
  },
  "rtos-isr-semaphore": {
    examples: [
      {
        title: "A counting semaphore doesn't lose presses",
        code: `${INCLUDES}#include "semphr.h"
SemaphoreHandle_t presses;

void EXTI15_10_IRQHandler(void)
{
  if (EXTI->PR & (1 << 13)) { EXTI->PR = (1 << 13); xSemaphoreGiveFromISR(presses, NULL); }
}

void slow_task(void *arg)
{
  for (;;) {
    xSemaphoreTake(presses, portMAX_DELAY);
    GPIOB->ODR ^= (1 << 14);
    vTaskDelay(300);                      // slow work per press
  }
}

int main(void)
{
${LED_INIT}
${BTN_INIT}
  RCC->APB2ENR |= (1 << 14);
  SYSCFG->EXTICR[3] = (SYSCFG->EXTICR[3] & ~(0xF << 4)) | (0x2 << 4);
  EXTI->RTSR |= (1 << 13); EXTI->IMR |= (1 << 13);
  NVIC_EnableIRQ(EXTI15_10_IRQn);
  presses = xSemaphoreCreateCounting(10, 0);
  xTaskCreate(slow_task, "slow", 128, NULL, 2, NULL);
  vTaskStartScheduler();
}
`,
        result: "Press B1 three times quickly: LD3 toggles three times, 300 ms apart.",
        note: "A counting semaphore counts gives. A binary one would have remembered only one of the quick presses.",
        check: (t) => { t.run(20); for (let i = 0; i < 3; i++) { t.press(); t.run(20); t.release(); t.run(20); } return t.changes("LD3", 1000) === 2 && t.r.rt!.rtos.sems[0].count === 0; },
      },
      {
        title: "The wrong call in an interrupt",
        code: `${INCLUDES}#include "semphr.h"
SemaphoreHandle_t sem;

void EXTI15_10_IRQHandler(void)
{
  if (EXTI->PR & (1 << 13)) { EXTI->PR = (1 << 13); xSemaphoreTake(sem, portMAX_DELAY); }
}

void idle_task(void *arg) { for (;;) vTaskDelay(100); }

int main(void)
{
${BTN_INIT}
  RCC->APB2ENR |= (1 << 14);
  SYSCFG->EXTICR[3] = (SYSCFG->EXTICR[3] & ~(0xF << 4)) | (0x2 << 4);
  EXTI->RTSR |= (1 << 13); EXTI->IMR |= (1 << 13);
  NVIC_EnableIRQ(EXTI15_10_IRQn);
  sem = xSemaphoreCreateBinary();
  xTaskCreate(idle_task, "t", 128, NULL, 1, NULL);
  vTaskStartScheduler();
}
`,
        result: "After a press the simulator stops: \"xSemaphoreTake() can block, so it must not be called in an interrupt handler\".",
        note: "An interrupt can't sleep. On a real board this triggers configASSERT or corrupts the scheduler.",
        check: (t) => { t.run(20); t.press(); t.run(20); return /must not be called in an interrupt/.test(t.r.error ?? ""); },
      },
    ],
    quickRef: [
      ["Call", "Does"],
      ["xSemaphoreCreateBinary()", "starts empty"],
      ["xSemaphoreCreateCounting(max, init)", "counts up to max"],
      ["xSemaphoreGiveFromISR(s, &woken)", "signal from an interrupt"],
      ["portYIELD_FROM_ISR(woken)", "switch to the woken task as the interrupt ends"],
      ["xSemaphoreTake(s, ticks)", "wait for a signal"],
      ["uxSemaphoreGetCount(s)", "how many gives are waiting"],
    ],
    troubleshoot: [
      { error: "configASSERT fails in an interrupt (real board)", why: "A non-FromISR call, or the interrupt's priority is above configMAX_SYSCALL_INTERRUPT_PRIORITY.", fix: "Use FromISR calls, and NVIC_SetPriority to a number ≥ configLIBRARY_MAX_SYSCALL_INTERRUPT_PRIORITY (5 by default)." },
      { error: "Some presses are lost", why: "A binary semaphore holds only one event.", fix: "Use a counting semaphore or a queue." },
      { error: "The task reacts a tick late", why: "portYIELD_FROM_ISR wasn't called.", fix: "Pass &woken and call portYIELD_FROM_ISR(woken) at the end of the handler." },
    ],
  },
  "rtos-mutex": {
    examples: [
      {
        title: "Without the mutex: mixed lines",
        code: `${INCLUDES}
${UART}
void a_task(void *arg) { for (;;) { uart_puts("AAAAAAAAAAAAAAAAAAAA\\r\\n"); vTaskDelay(5); } }
void b_task(void *arg) { for (;;) { uart_puts("BBBBBBBBBBBBBBBBBBBB\\r\\n"); vTaskDelay(5); } }

int main(void)
{
  uart_init();
  xTaskCreate(a_task, "A", 128, NULL, 1, NULL);
  xTaskCreate(b_task, "B", 128, NULL, 1, NULL);
  vTaskStartScheduler();
}
`,
        result: "Lines like AAAAAAAAAABBBBBBBBBBAAAAAAAAAA: the tasks take turns mid-line.",
        note: "That's a race on the UART. Every shared resource needs a lock.",
        check: (t) => { t.run(200); return /A+B+A|B+A+B/.test(t.r.mcu.uartOut); },
      },
      {
        title: "Priority inheritance in action",
        code: `${INCLUDES}#include "semphr.h"
SemaphoreHandle_t m;
volatile int seen = 0;

void low_task(void *arg)
{
  for (;;) {
    xSemaphoreTake(m, portMAX_DELAY);
    for (int i = 0; i < 2000; i++) seen = uxTaskPriorityGet(NULL);   // long job holding the lock
    xSemaphoreGive(m);
    vTaskDelay(100);
  }
}

void high_task(void *arg)
{
  vTaskDelay(1);                          // let low take the mutex first
  for (;;) { xSemaphoreTake(m, portMAX_DELAY); xSemaphoreGive(m); vTaskDelay(100); }
}

int main(void)
{
  m = xSemaphoreCreateMutex();
  xTaskCreate(low_task, "low", 128, NULL, 1, NULL);
  xTaskCreate(high_task, "high", 128, NULL, 3, NULL);
  vTaskStartScheduler();
}
`,
        result: "seen becomes 3: while high waits for the mutex, low runs at priority 3.",
        note: "That's priority inheritance. With a binary semaphore instead of a mutex, low would stay at 1, and any medium-priority task could keep high waiting: priority inversion.",
        check: (t) => { t.run(50); return t.r.rt!.globals.get("seen")!.v === 3; },
      },
    ],
    quickRef: [
      ["Call / rule", "Meaning"],
      ["xSemaphoreCreateMutex()", "a lock with an owner and priority inheritance"],
      ["xSemaphoreTake(m, ticks)", "lock (wait if someone else has it)"],
      ["xSemaphoreGive(m)", "unlock (only the owner)"],
      ["xSemaphoreCreateRecursiveMutex()", "the same task may lock it again"],
      ["taskENTER_CRITICAL() / EXIT", "turn interrupts off for a few instructions"],
      ["same lock order everywhere", "prevents deadlock"],
    ],
    troubleshoot: [
      { error: "Both tasks stop forever", why: "Deadlock: each holds one mutex and waits for the other.", fix: "Take mutexes in the same order everywhere, or use timeouts and back off." },
      { error: "tried to take a mutex it already holds", why: "Nested locking with a normal mutex.", fix: "Restructure, or use a recursive mutex." },
      { error: "A high-priority task is sometimes very late", why: "Priority inversion through a binary semaphore used as a lock.", fix: "Use a mutex, which has priority inheritance." },
      { error: "Only the task that took a mutex may give it back", why: "Giving a mutex from a different task (or an interrupt).", fix: "For signalling between tasks use a semaphore or a queue, not a mutex." },
    ],
  },
};
