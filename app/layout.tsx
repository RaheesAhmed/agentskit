import type { Metadata } from "next";
import { Geist, Geist_Mono } from "next/font/google";
import "@xyflow/react/dist/style.css";
import "./globals.css";
import { Toaster } from "@/components/ui/toast";

const geistSans = Geist({
  variable: "--font-geist-sans",
  subsets: ["latin"],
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

// Runs before first paint so the saved theme never flashes.
const themeScript = `(function(){try{var s=JSON.parse(localStorage.getItem("agentskit:settings")||"{}");var t=s.theme||"system";var d=t==="dark"||(t==="system"&&matchMedia("(prefers-color-scheme: dark)").matches);document.documentElement.dataset.theme=d?"dark":"light";}catch(e){}})();`;

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    <html lang="en" className={`${geistSans.variable} ${geistMono.variable} h-full antialiased`} suppressHydrationWarning>
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeScript }} />
      </head>
      <body className="min-h-full bg-bg text-fg">
        {children}
        <Toaster />
      </body>
    </html>
  );
}
