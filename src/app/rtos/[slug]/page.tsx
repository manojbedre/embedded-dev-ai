import { notFound } from "next/navigation";
import { RTOS_LESSONS } from "@/content/rtosLessons";
import { LessonView } from "@/components/LessonView";

export function generateStaticParams() {
  return RTOS_LESSONS.map((l) => ({ slug: l.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const lesson = RTOS_LESSONS.find((l) => l.slug === slug);
  return { title: lesson ? `${lesson.title} · Embedded Dev AI` : "Lesson" };
}

export default async function RtosLessonPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!RTOS_LESSONS.some((l) => l.slug === slug)) notFound();
  return <LessonView slug={slug} />;
}
