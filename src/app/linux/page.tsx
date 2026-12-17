import { LinuxLessonList } from "@/components/LinuxLessonList";

export const metadata = { title: "Linux · Embedded Dev AI" };

export default function LinuxPage() {
  return (
    <div className="page">
      <h1>Embedded Linux · Basic Linux</h1>
      <p className="lead">Boards like the Raspberry Pi, BeagleBone and STM32MP1 run Linux, and you control them from a terminal. These lessons start with what Linux actually is (the kernel, user space and how a board boots), then teach the terminal from zero, ending with switching an LED and reading a button using nothing but files.</p>
      <p className="small muted">Everything runs in a practice Linux inside your browser, so you can&apos;t break anything. Each lesson explains the ideas first, then gives tasks that tick themselves when you do them.</p>
      <LinuxLessonList />
      <p className="small muted">Coming next in this track: shell scripting, cross-compiling C for ARM, device trees, writing a kernel driver and building your own image.</p>
    </div>
  );
}
