// Shared types between the test panel (client) and the run API (server).

import type { Workflow } from "../workflow/types";

export interface RunMessage {
  role: "user" | "assistant" | "system";
  content: string;
  name?: string;
}

export interface ResumeState {
  nodeId: string;
  decision: "approved" | "rejected";
  messages: RunMessage[];
  iterations: Record<string, number>;
  /** Nodes still waiting to run besides the approval node */
  frontier: string[];
}

export interface RunRequest {
  workflow: Workflow;
  input: string;
  /** Prior turns, when the workflow has conversation memory */
  history?: RunMessage[];
  credentials: Record<string, string>;
  resume?: ResumeState;
}

export type RunEvent =
  | { type: "start"; at: number }
  | { type: "node_start"; nodeId: string; label: string; at: number }
  | { type: "node_end"; nodeId: string; output?: string; durationMs: number; detail?: string }
  | { type: "node_skip"; nodeId: string; reason: string }
  | { type: "node_error"; nodeId: string; message: string }
  | { type: "tool_call"; nodeId: string; name: string; args: string; result?: string }
  | { type: "log"; level: "info" | "warn" | "error"; message: string; nodeId?: string }
  | { type: "interrupt"; nodeId: string; question: string; content: string; resume: Omit<ResumeState, "decision"> }
  | { type: "missing_credentials"; missing: { name: string; reason: string }[] }
  | { type: "done"; output: string; messages: RunMessage[]; durationMs: number }
  | { type: "fatal"; message: string };

export const RUNNABLE_PROVIDERS = ["openai", "anthropic", "google"];

export const CREDENTIALS: Record<string, { label: string; help: string; url: string }> = {
  OPENAI_API_KEY: { label: "OpenAI API key", help: "Used for OpenAI models.", url: "https://platform.openai.com/api-keys" },
  ANTHROPIC_API_KEY: { label: "Anthropic API key", help: "Used for Claude models.", url: "https://console.anthropic.com/settings/keys" },
  GOOGLE_API_KEY: { label: "Google AI API key", help: "Used for Gemini models.", url: "https://aistudio.google.com/apikey" },
  TAVILY_API_KEY: { label: "Tavily API key", help: "Used by Web Search.", url: "https://app.tavily.com" },
};
