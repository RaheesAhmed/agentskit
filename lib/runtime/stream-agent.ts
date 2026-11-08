// Streams a LangChain / LangGraph agent run with Event Streaming v3:
// `agent.streamEvents(input, { version: "v3" })` yields typed protocol events
// for every channel — LLM text and reasoning deltas, tool-call argument
// deltas, tool lifecycle, token usage, node lifecycle and state values.
// https://docs.langchain.com/oss/javascript/langchain/event-streaming

export interface Usage {
  input: number;
  output: number;
  total: number;
}

/** `agent` names the sub-agent that produced the event (undefined for the agent itself). */
export interface StreamHandlers {
  onToken: (text: string, agent?: string) => void;
  onReasoning?: (text: string, agent?: string) => void;
  /** Tool-call arguments as the model writes them */
  onToolArgs?: (call: { id: string; name: string; delta: string }, agent?: string) => void;
  onToolStart: (call: { id: string; name: string; args: string }, agent?: string) => void;
  onToolEnd: (result: { id: string; name: string; output: string; error: boolean }, agent?: string) => void;
  onUsage?: (usage: Usage, agent?: string) => void;
  /** Internal steps of the agent graph (model calls, tools, middleware) */
  onStep?: (step: { name: string; status: "started" | "completed" | "failed" }, agent?: string) => void;
  /** Data a tool or node sent with `config.writer` */
  onCustom?: (data: unknown, agent?: string) => void;
  onStructured?: (value: Record<string, unknown>) => void;
}

export interface StreamableAgent {
  streamEvents: (input: { messages: unknown[] }, config: Record<string, unknown>) => Promise<AsyncIterable<ProtocolEventLike>>;
}

interface ProtocolEventLike {
  method: string;
  params: { namespace: string[]; node?: string; data: unknown };
}

type Data = Record<string, unknown>;

const textOfMessage = (m: unknown): string => {
  if (!m || typeof m !== "object") return typeof m === "string" ? m : "";
  // Tools that return a Command (e.g. DeepAgents' task tool) carry the message in update.messages.
  const update = (m as { update?: { messages?: unknown[] } }).update;
  if (Array.isArray(update?.messages) && update.messages.length) return textOfMessage(update.messages.at(-1));
  const o = m as { text?: unknown; content?: unknown; kwargs?: { content?: unknown } };
  if (typeof o.text === "string") return o.text;
  const content = o.content ?? o.kwargs?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b) => (typeof b === "string" ? b : typeof (b as Data)?.text === "string" ? (b as Data).text : "")).join("");
  return "";
};
const asJson = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? {}));
const INTERNAL = new Set(["model_request", "tools", "root", "__start__"]);

/** Runs the agent, forwarding stream events; resolves with the final answer text. */
export async function streamAgent(agent: StreamableAgent, messages: unknown[], config: Record<string, unknown>, h: StreamHandlers): Promise<string> {
  const stream = await agent.streamEvents({ messages }, { ...config, version: "v3" });

  /** graph_name of each namespace segment, from lifecycle events. */
  const graphNames = new Map<string, string>();
  /** Sub-agents started by a tool (DeepAgents' `task`), keyed by the tool's namespace. */
  const taskAgents = new Map<string, string>();
  /** Sub-agent that owns a namespace: the first named graph below the root agent's own steps. */
  const agentOf = (ns: string[]): string | undefined => {
    if (ns.length > 1 && taskAgents.has(ns[0])) return taskAgents.get(ns[0]);
    for (let i = 1; i < ns.length; i++) {
      const name = graphNames.get(ns.slice(0, i + 1).join("|")) ?? ns[i].split(":")[0];
      if (name && !INTERNAL.has(name) && !name.endsWith("Middleware")) return name;
    }
    return ns.length > 1 ? "sub-agent" : undefined;
  };

  // Per model call (run_id): tool-call blocks by index, and whether text was streamed.
  const calls = new Map<string, Map<number, { id: string; name: string }>>();
  const streamedText = new Set<string>();
  const toolNames = new Map<string, string>();
  const started = new Set<string>();
  let finalText = "";
  let structured: Data | undefined;

  for await (const ev of stream) {
    const { method } = ev;
    const ns = ev.params.namespace ?? [];
    const data = (ev.params.data ?? {}) as Data;
    const who = agentOf(ns);

    if (method === "lifecycle") {
      const name = String(data.graph_name ?? "");
      if (ns.length) graphNames.set(ns.join("|"), name);
      const status = data.event === "started" ? "started" : data.event === "completed" ? "completed" : data.event === "failed" ? "failed" : undefined;
      if (status && ns.length && name !== "root") h.onStep?.({ name, status }, who);
      continue;
    }

    if (method === "messages") {
      const runId = String(data.run_id ?? "");
      const event = data.event;
      if (event === "content-block-start") {
        const block = data.content as Data;
        if (block?.type === "tool_call_chunk" || block?.type === "tool_call") {
          const id = String(block.id ?? `${runId}-${data.index}`);
          const name = String(block.name ?? "tool");
          if (!calls.has(runId)) calls.set(runId, new Map());
          calls.get(runId)!.set(Number(data.index), { id, name });
          toolNames.set(id, name);
          if (typeof block.args === "string" && block.args) h.onToolArgs?.({ id, name, delta: block.args }, who);
        }
      } else if (event === "content-block-delta") {
        const delta = data.delta as Data;
        if (delta?.type === "text-delta" && typeof delta.text === "string" && delta.text) {
          streamedText.add(runId);
          h.onToken(delta.text, who);
        } else if (delta?.type === "reasoning-delta" && typeof delta.reasoning === "string" && delta.reasoning) {
          h.onReasoning?.(delta.reasoning, who);
        } else if (delta?.type === "tool-call-delta" && typeof delta.args === "string") {
          const call = calls.get(runId)?.get(Number(data.index));
          if (call) h.onToolArgs?.({ ...call, delta: delta.args }, who);
        }
      } else if (event === "content-block-finish") {
        const block = data.content as Data;
        if (block?.type === "text" && typeof block.text === "string") {
          // Providers that don't stream tokens still show their answer.
          if (!streamedText.has(runId) && block.text) h.onToken(block.text, who);
          if (!who) finalText = block.text;
        }
        if (block?.type === "tool_call" && block.id) toolNames.set(String(block.id), String(block.name ?? "tool"));
      } else if (event === "message-finish") {
        const u = data.usage as { input_tokens?: number; output_tokens?: number; total_tokens?: number } | undefined;
        if (u) h.onUsage?.({ input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, total: u.total_tokens ?? (u.input_tokens ?? 0) + (u.output_tokens ?? 0) }, who);
        calls.delete(runId);
        streamedText.delete(runId);
      }
      continue;
    }

    if (method === "tools") {
      const id = String(data.tool_call_id ?? "");
      if (data.event === "tool-started") {
        const name = String(data.tool_name ?? toolNames.get(id) ?? "tool");
        toolNames.set(id, name);
        // A DeepAgent delegating to a sub-agent: label the nested events with its name.
        try {
          const input = typeof data.input === "string" ? JSON.parse(data.input) : data.input;
          if (input?.subagent_type && ns.length) taskAgents.set(ns[0], String(input.subagent_type));
        } catch {
          /* not JSON */
        }
        if (!started.has(id)) {
          started.add(id);
          h.onToolStart({ id, name, args: asJson(data.input) }, who);
        }
      } else if (data.event === "tool-finished") {
        const out = data.output as Data | undefined;
        const status = (out as { status?: string; kwargs?: { status?: string } })?.status ?? (out as { kwargs?: { status?: string } })?.kwargs?.status;
        h.onToolEnd({ id, name: toolNames.get(id) ?? "tool", output: textOfMessage(out).slice(0, 20_000), error: status === "error" }, who);
      } else if (data.event === "tool-error") {
        h.onToolEnd({ id, name: toolNames.get(id) ?? "tool", output: String(data.message ?? "Tool failed"), error: true }, who);
      }
      continue;
    }

    if (method === "custom") {
      h.onCustom?.(data, who);
      continue;
    }

    if (method === "values" && ns.length === 0) {
      const sr = data.structuredResponse;
      if (sr && typeof sr === "object" && sr !== structured) {
        structured = sr as Data;
        h.onStructured?.(structured);
      }
    }
  }
  // With a response format, the structured object is the answer.
  return structured ? JSON.stringify(structured, null, 2) : finalText;
}
