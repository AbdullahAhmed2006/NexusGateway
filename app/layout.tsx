import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import "../src/styles/globals.css";

export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  themeColor: "#0e0f14",
  colorScheme: "dark",
};

export const metadata: Metadata = {
  title: "Nexus Gateway",
  description: "Autonomous multi-model LLM gateway",
};

export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    <html lang="en">
      <body>{children}</body>
    </html>
  );
}
