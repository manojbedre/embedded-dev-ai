import type { Metadata } from "next";
import Link from "next/link";
import "./globals.css";
import { NotesPad } from "@/components/NotesPad";
import { AccountButton } from "@/components/AccountButton";

export const metadata: Metadata = {
  title: "Embedded Dev AI",
  description: "Learn embedded firmware from HAL to bare metal on a live STM32 simulator.",
};

export default function RootLayout({ children }: { children: React.ReactNode }) {
  return (
    <html lang="en">
      <body>
        <header className="site-head">
          <Link href="/" className="logo">Embedded<span>Dev</span>AI</Link>
          <nav>
            <Link href="/learn/">Beginner</Link>
            <Link href="/advanced/">Advanced</Link>
            <Link href="/pro/">Pro</Link>
            <Link href="/rtos/">RTOS</Link>
            <Link href="/debug/">Debug</Link>
            <Link href="/linux/">Linux</Link>
            <Link href="/playground/">Playground</Link>
            <Link href="/board/">Real board</Link>
            <Link href="/settings/">Settings</Link>
          </nav>
          <AccountButton />
        </header>
        <main>{children}</main>
        <NotesPad />
        <footer className="site-foot small muted">
          Simulator models the STM32F767ZI on a NUCLEO-F767ZI. Register details follow ST&apos;s RM0410 reference manual.
        </footer>
      </body>
    </html>
  );
}
