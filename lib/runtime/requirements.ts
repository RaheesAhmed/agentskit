import { WorkflowGraph, cfg } from "../workflow/graph";
import { getComponent, providerInfo } from "../workflow/registry";
import type { Workflow } from "../workflow/types";
import { RUNNABLE_PROVIDERS } from "./events";

export interface RunRequirements {
  credentials: { name: string; reason: string }[];
  /** Nodes the hosted test runner can't execute, and why. */
  unsupported: { nodeId: string; label: string; reason: string; blocking: boolean }[];
  hasMemory: boolean;
}

/** What the in-app test runner needs before it can execute this workflow. */
export function runRequirements(wf: Workflow): RunRequirements {
  const g = new WorkflowGraph(wf);
  const used = g.usedNodes();
  const creds = new Map<string, string>();
  const unsupported: RunRequirements["unsupported"] = [];

  for (const n of wf.nodes) {
    if (!used.has(n.id)) continue;
    const def = getComponent(n.type);
    if (!def) continue;
    if (n.type.startsWith("model.")) {
      const provider = n.type.split(".")[1];
      if (RUNNABLE_PROVIDERS.includes(provider)) {
        const info = providerInfo(provider);
        creds.set(info.env, `${n.data.label} model`);
      } else {
        unsupported.push({ nodeId: n.id, label: n.data.label, reason: `${def.label} models only run in exported code.`, blocking: true });
      }
      continue;
    }
    if (n.type === "tool.webSearch") {
      creds.set("TAVILY_API_KEY", `${n.data.label}`);
      continue;
    }
    if (n.type === "tool.custom" && cfg(n, "mode") === "code") {
      unsupported.push({ nodeId: n.id, label: n.data.label, reason: "Custom code isn't executed on AgentsKit servers. The tool is left out of the test run.", blocking: false });
      continue;
    }
    if (n.type === "mcp.server" && cfg(n, "transport", "http") === "stdio") {
      unsupported.push({ nodeId: n.id, label: n.data.label, reason: "stdio MCP servers need a local process. Left out of the test run.", blocking: false });
      continue;
    }
    if (n.type === "memory.shortTerm") {
      unsupported.push({ nodeId: n.id, label: n.data.label, reason: "Summarisation isn't applied in test runs; full history is kept instead.", blocking: false });
      continue;
    }
    if (def.availability === "export-only" || def.availability === "planned") {
      unsupported.push({
        nodeId: n.id,
        label: n.data.label,
        reason: def.availabilityNote ?? `${def.label} runs only in exported code. It is left out of the test run.`,
        blocking: false,
      });
    }
  }
  const hasMemory = g.memoryNodes().some((m) => ["memory.conversation", "memory.shortTerm", "memory.persistent", "memory.checkpoint"].includes(m.type));
  return {
    credentials: [...creds.entries()].map(([name, reason]) => ({ name, reason })),
    unsupported,
    hasMemory,
  };
}
