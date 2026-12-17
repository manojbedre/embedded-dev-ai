import { notFound } from "next/navigation";
import { LINUX_LESSONS, linuxLessonBySlug } from "@/linux/lessons";
import { LinuxLessonView } from "@/components/LinuxLessonView";

export function generateStaticParams() {
  return LINUX_LESSONS.map((l) => ({ slug: l.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const lesson = linuxLessonBySlug(slug);
  return { title: lesson ? `${lesson.title} · Linux · Embedded Dev AI` : "Linux lesson" };
}

export default async function LinuxLessonPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!linuxLessonBySlug(slug)) notFound();
  return <LinuxLessonView slug={slug} />;
}
