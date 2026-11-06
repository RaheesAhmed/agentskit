import type { Metadata } from "next";
import { AgentsView } from "@/components/views/agents-view";

export const metadata: Metadata = { title: "My Agents" };

export default function Page() {
  return <AgentsView />;
}
