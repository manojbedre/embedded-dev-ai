import { LessonList } from "@/components/LessonList";

export default function LearnPage() {
  return (
    <div className="page">
      <h1>Beginner track · STM32F767ZI</h1>
      <p className="lead">Five lessons from your first register write to interrupts and UART. Each one ends with live checks on the board.</p>
      <LessonList />
    </div>
  );
}
