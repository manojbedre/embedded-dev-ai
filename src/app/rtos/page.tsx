import { LessonList } from "@/components/LessonList";

export const metadata = { title: "FreeRTOS · Embedded Dev AI" };

export default function RtosPage() {
  return (
    <div className="page">
      <h1>FreeRTOS track · STM32F767ZI</h1>
      <p className="lead">Tasks, priorities, queues, semaphores from interrupts and mutexes, on a real FreeRTOS scheduler model in the simulator, with a live timeline of which task has the CPU. Do the Beginner track first: these lessons build on its GPIO, EXTI and UART code.</p>
      <LessonList track="rtos" />
    </div>
  );
}
