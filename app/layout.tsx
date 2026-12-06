import type { Metadata } from "next";
import { Poppins, Geist_Mono } from "next/font/google";
import "@xyflow/react/dist/style.css";
import "./globals.css";
import { Toaster } from "@/components/ui/toast";

// Poppins for the whole product.
const sans = Poppins({
  variable: "--font-sans-family",
  subsets: ["latin"],
  weight: ["300", "400", "500", "600", "700"],
  display: "swap",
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
    "Design AI agents and multi-agent systems on a visual canvas, test them, and export clean TypeScript, JavaScript or Python code built on LangChain, LangGraph, DeepAgents and MCP.",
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
