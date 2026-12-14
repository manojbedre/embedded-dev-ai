"use client";
import "./globals.css";
import { CrashReport } from "@/components/CrashReport";

export default function GlobalError({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  return (
    <html lang="en">
      <body>
        <CrashReport error={error} reset={reset} />
      </body>
    </html>
  );
}
