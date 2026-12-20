import { notFound } from "next/navigation";
import { DEBUG_LESSONS } from "@/content/debugLessons";
import { LessonView } from "@/components/LessonView";

export function generateStaticParams() {
  return DEBUG_LESSONS.map((l) => ({ slug: l.slug }));
}

export async function generateMetadata({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  const lesson = DEBUG_LESSONS.find((l) => l.slug === slug);
  return { title: lesson ? `${lesson.title} · Embedded Dev AI` : "Lesson" };
}

export default async function DebugLessonPage({ params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params;
  if (!DEBUG_LESSONS.some((l) => l.slug === slug)) notFound();
  return <LessonView slug={slug} />;
}
