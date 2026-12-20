import { LessonList } from "@/components/LessonList";

export const metadata = { title: "Debugging · Embedded Dev AI" };

export default function DebugPage() {
  return (
    <div className="page">
      <h1>Debugging track · STM32F767ZI</h1>
      <p className="lead">Breakpoints, stepping, the call stack and every variable, then HardFaults: how to catch a crash and read the fault registers that say why and where it happened. The simulator&apos;s debugger works like STM32CubeIDE and gdb, and every lesson shows the same steps on your real board. Do the Beginner track first.</p>
      <LessonList track="debug" />
    </div>
  );
}
