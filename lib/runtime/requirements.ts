import { WorkflowGraph, cfg } from "../workflow/graph";
import { getComponent } from "../workflow/registry";
import { prebuiltTool, providerInfo, providerKeyEnv } from "../workflow/catalog";
import type { Workflow } from "../workflow/types";
import { voiceConfig } from "../workflow/voice";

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
  const need = (name: string, reason: string) => {
    if (!creds.has(name)) creds.set(name, reason);
  };

  for (const n of wf.nodes) {
    if (!used.has(n.id)) continue;
    const def = getComponent(n.type);
    if (!def) continue;

    if (n.type.startsWith("model.")) {
      const provider = n.type.slice("model.".length);
      const info = providerInfo(provider);
      if (!info.runnable) {
        unsupported.push({ nodeId: n.id, label: n.data.label, reason: `${info.label} models only run in exported code.`, blocking: true });
        continue;
      }
      const key = providerKeyEnv(provider, n.data.config);
      if (key) need(key, `${n.data.label} model`);
      // Azure, Bedrock and Vertex also need their endpoint / region settings.
      if (provider !== "custom") for (const e of info.env) if (e.name !== "AZURE_OPENAI_API_VERSION") need(e.name, `${n.data.label} model`);
      continue;
    }
    if (n.type.startsWith("prebuilt.")) {
      const spec = prebuiltTool(n.type.slice("prebuilt.".length));
      if (!spec) continue;
      if (!spec.runnable) {
        unsupported.push({ nodeId: n.id, label: n.data.label, reason: `${spec.label} only runs in exported code. It is left out of the test run.`, blocking: false });
        continue;
      }
      for (const e of spec.env) need(e.name, spec.label);
      continue;
    }
    if (n.type === "rag.embeddings" || n.type === "rag.pipeline") need("OPENAI_API_KEY", `${n.data.label} (embeddings)`);
    if (n.type === "graph.code") {
      unsupported.push({ nodeId: n.id, label: n.data.label, reason: "Custom Code steps never run on AgentsKit servers. Export the project to run this workflow.", blocking: true });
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
    if (n.type === "tool.database") need(cfg(n, "connectionEnv", "DATABASE_URL") || "DATABASE_URL", `${n.data.label} (Postgres connection string)`);
    if (n.type === "tool.composio") need("COMPOSIO_API_KEY", n.data.label);
    if (n.type === "middleware.moderation") need("OPENAI_API_KEY", `${n.data.label} (moderation)`);
    if (def.availability === "export-only" || def.availability === "planned") {
      unsupported.push({
        nodeId: n.id,
        label: n.data.label,
        reason: def.availabilityNote ?? `${def.label} runs only in exported code. It is left out of the test run.`,
        blocking: false,
      });
    }
  }
  if (voiceConfig(wf)) need("OPENAI_API_KEY", "Voice (speech-to-text and text-to-speech)");
  const hasMemory = g.memoryNodes().some((m) => ["memory.conversation", "memory.shortTerm", "memory.persistent", "memory.checkpoint"].includes(m.type));
  return {
    credentials: [...creds.entries()].map(([name, reason]) => ({ name, reason })),
    unsupported,
    hasMemory,
  };
}
