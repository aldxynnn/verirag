import type { Metadata } from "next";
import "@fontsource-variable/inter/index.css";
import { TopBar } from "@/components/TopBar";
import "./globals.css";

export const metadata: Metadata = {
  title: "VeriRAG — Ruang kerja dokumen AI",
  description: "Tanya, rangkum, dan periksa sumber jawaban dalam dokumen Anda.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" suppressHydrationWarning>
      <body className="min-h-dvh bg-canvas text-ink antialiased">
        <TopBar />
        <main>{children}</main>
      </body>
    </html>
  );
}
