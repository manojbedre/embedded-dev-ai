import { LessonList } from "@/components/LessonList";

export default function LearnPage() {
  return (
    <div className="page">
      <h1>Beginner track · STM32F767ZI</h1>
      <p className="lead">Ten lessons from your first register write to interrupts, UART, timers, PWM, the ADC, I2C and SPI. Each one ends with live checks on the board.</p>
      <LessonList />
    </div>
  );
}
