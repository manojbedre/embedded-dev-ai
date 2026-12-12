import { ProjectList } from "@/components/ProjectList";

export default function AdvancedPage() {
  return (
    <div className="page">
      <h1>Advanced track · STM32F767ZI</h1>
      <p className="lead">
        You know the registers now. Here you configure peripherals in forms, the site generates readable init code,
        and you write only the application logic. Then build, simulate and deploy to your board.
      </p>
      <ProjectList />
    </div>
  );
}
