import type { Metadata } from "next";
import "@fontsource-variable/inter/index.css";
import { TopBar } from "@/components/TopBar";
import "./globals.css";

export const metadata: Metadata = {
  title: "VeriRAG — Grounded Hybrid RAG & LLM Evaluation Workbench",
  description:
    "Grounded hybrid retrieval (pgvector HNSW + PostgreSQL FTS RRF), strict Pydantic v2 structured extraction, per-request trace inspection, and reproducible LLM evaluation.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="en" suppressHydrationWarning>
      <body className="min-h-dvh bg-canvas text-ink antialiased">
        <TopBar />
        <main>{children}</main>
      </body>
    </html>
  );
}
