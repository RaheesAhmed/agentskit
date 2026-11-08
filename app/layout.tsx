import type { Metadata } from "next";
import { Instrument_Sans, Geist_Mono } from "next/font/google";
import "@xyflow/react/dist/style.css";
import "./globals.css";
import { Toaster } from "@/components/ui/toast";

// One typeface for the whole product; its narrow widths give headings presence.
const sans = Instrument_Sans({
  variable: "--font-sans-family",
  subsets: ["latin"],
  axes: ["wdth"],
});

const geistMono = Geist_Mono({
  variable: "--font-geist-mono",
  subsets: ["latin"],
});

export const metadata: Metadata = {
  title: {
    default: "AgentsKit — Visual AI Agent Builder",
    template: "%s · AgentsKit",
  },
  description:
    "Design AI agents and multi-agent systems on a visual canvas, test them, and export clean Node.js code built on LangChain, LangGraph, DeepAgents and MCP.",
};

export const viewport = { themeColor: "#1b1a18", colorScheme: "dark" };

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${sans.variable} ${geistMono.variable} h-full antialiased`} data-theme="dark">
      <body className="min-h-full bg-bg text-fg">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
