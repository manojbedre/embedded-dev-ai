import { notFound } from "next/navigation";
import { PROJECTS, projectBySlug } from "@/advanced/projects";
import { ProjectView } from "@/components/ProjectView";

export function generateStaticParams() {
  return PROJECTS.map((p) => ({ slug: p.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const p = projectBySlug(slug);
  return { title: p ? `${p.title} · Embedded Dev AI` : "Project" };
}

export default async function ProjectPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!projectBySlug(slug)) notFound();
  return <ProjectView slug={slug} />;
}
