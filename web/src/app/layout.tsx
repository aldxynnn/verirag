import type { Metadata } from "next";
import "@fontsource-variable/inter/index.css";
import { PrivatePages } from "@/components/PrivatePages";
import { TopBar } from "@/components/TopBar";
import "./globals.css";

export const metadata: Metadata = {
  title: "VeriRAG — AI Document Auditor",
  description: "Periksa konflik, perubahan versi, dan klaim dengan bukti dari dokumen Anda.",
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="id" suppressHydrationWarning>
      <body className="min-h-dvh bg-canvas text-ink antialiased">
        <PrivatePages>
          <TopBar />
          <main>{children}</main>
        </PrivatePages>
      </body>
    </html>
  );
}
