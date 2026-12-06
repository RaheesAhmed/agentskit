import { PREBUILT_TOOLS, PROVIDERS } from "../workflow/catalog";
// Shared types between the test panel (client) and the run API (server).

import type { Workflow } from "../workflow/types";

export interface RunMessage {
  role: "user" | "assistant" | "system" | "tool";
  content: string;
  name?: string;
  /** Tool calls requested by an assistant message */
  tool_calls?: { id: string; name: string; args: Record<string, unknown> }[];
  /** For role "tool": which call this answers */
  tool_call_id?: string;
}

export interface ResumeState {
  nodeId: string;
  decision: "approved" | "rejected";
  /** The person's typed answer, for Ask a Person steps */
  answer?: string;
  /** A static breakpoint: rerun the node (before) or keep going (after). */
  breakpoint?: "before" | "after";
  messages: RunMessage[];
  iterations: Record<string, number>;
  /** Workflow variables at the moment of pausing */
  vars?: Record<string, unknown>;
  /** Nodes still waiting to run besides the approval node */
  frontier: string[];
  /** Deferred steps (defer: true) that were waiting for the graph to drain */
  deferred?: string[];
  /** An agent paused by tool approvals: its serialized checkpoint, to resume it. */
  agent?: { checkpoint: string; threadId: string; count: number };
}

/** One item of a LangGraph store (long-term memory). */
export interface MemoryItem {
  namespace: string[];
  key: string;
  value: Record<string, unknown>;
}

export interface RunRequest {
  workflow: Workflow;
  input: string;
  /** Prior turns, when the workflow has conversation memory */
  history?: RunMessage[];
  credentials: Record<string, string>;
  /** Run context (LangGraph context): per-run values steps read with {{placeholders}}. */
  context?: Record<string, string>;
  /** Text of uploaded documents referenced by the workflow, keyed by upload id */
  documents?: Record<string, { name: string; text: string }>;
  resume?: ResumeState;
  /** Long-term memory items kept in the browser between test runs. */
  memory?: MemoryItem[];
  /** Send traces to LangSmith (uses credentials.LANGSMITH_API_KEY). */
  tracing?: { project: string };
  /** Other saved workflows used by Sub-workflow steps, keyed by project id. */
  subworkflows?: Record<string, { name: string; workflow: Workflow }>;
  /** How deep this run is nested inside sub-workflows (set by the server). */
  depth?: number;
  /** Time travel: start again from a saved step, with this state. */
  replay?: { frontier: string[]; messages: RunMessage[]; vars?: Record<string, unknown>; iterations?: Record<string, number> };
}

export type RunEvent =
  | { type: "start"; at: number }
  | { type: "node_start"; nodeId: string; label: string; at: number; input?: string }
  | { type: "node_end"; nodeId: string; output?: string; durationMs: number; detail?: string }
  /** Structured result of a step: variables it set, messages it added and the branch it took. */
  | { type: "node_data"; nodeId: string; vars?: Record<string, unknown>; messages?: RunMessage[]; next?: string[] }
  /** State saved before a superstep runs, for time travel (replay / fork from here). */
  | { type: "checkpoint"; step: number; frontier: string[]; messages: RunMessage[]; vars: Record<string, unknown>; iterations: Record<string, number> }
  | { type: "node_skip"; nodeId: string; reason: string }
  | { type: "node_error"; nodeId: string; message: string }
  /** An LLM token, streamed as it is generated. `source` names a sub-agent. */
  | { type: "token"; nodeId: string; text: string; source?: string }
  | { type: "tool_start"; nodeId: string; callId: string; name: string; args: string; source?: string }
  | { type: "tool_end"; nodeId: string; callId: string; name: string; output: string; error: boolean; source?: string }
  /** Model reasoning ("thinking"), streamed as it is generated. */
  | { type: "reasoning"; nodeId: string; text: string; source?: string }
  /** Tool-call arguments, streamed while the model writes them. */
  | { type: "tool_args"; nodeId: string; callId: string; name: string; delta: string; source?: string }
  /** Token usage of one model call. */
  | { type: "usage"; nodeId: string; input: number; output: number; total: number; source?: string }
  /** An internal step of an agent graph (model call, tools, middleware). */
  | { type: "step"; nodeId: string; name: string; status: "started" | "completed" | "failed"; source?: string }
  /** Data a tool or node sent with config.writer (stream mode "custom"). */
  | { type: "custom"; nodeId: string; data: unknown; source?: string }
  | { type: "log"; level: "info" | "warn" | "error"; message: string; nodeId?: string }
  | { type: "interrupt"; nodeId: string; question: string; content: string; kind?: "approval" | "question" | "breakpoint"; resume: Omit<ResumeState, "decision"> }
  | { type: "missing_credentials"; missing: { name: string; reason: string }[] }
  | { type: "done"; output: string; messages: RunMessage[]; durationMs: number; vars?: Record<string, unknown>; memory?: MemoryItem[] }
  | { type: "fatal"; message: string };

/** Help links for credentials the test runner can ask for. */
export function credentialInfo(name: string): { label: string; url?: string } {
  for (const p of PROVIDERS) {
    const e = p.env.find((x) => x.name === name);
    if (e) return { label: e.label, url: p.keyUrl };
  }
  for (const t of PREBUILT_TOOLS) {
    const e = t.env.find((x) => x.name === name);
    if (e) return { label: e.label, url: e.url };
  }
  if (name === "COMPOSIO_API_KEY") return { label: "Composio API key", url: "https://platform.composio.dev" };
  return { label: name };
}
