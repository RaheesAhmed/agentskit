// Streams a LangChain / LangGraph agent run with every event a developer
// needs: LLM text and reasoning tokens, tool-call arguments as the model
// writes them, tool lifecycle, token usage, internal steps and sub-agents.
//
// Uses `agent.stream()` with stream modes messages + updates + tools + custom
// + tasks and `subgraphs: true` (https://docs.langchain.com/oss/javascript/langgraph/streaming).
// Unlike `streamEvents(..., { version: "v3" })`, this keeps the messages stored
// in state in the standard format, which strict providers (e.g. Groq) require.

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
  /** The agent paused for human approval (humanInTheLoopMiddleware / interruptOn) */
  onInterrupt?: (value: unknown) => void;
}

export interface StreamableAgent {
  stream: (input: unknown, config: Record<string, unknown>) => Promise<AsyncIterable<unknown>>;
}

type Data = Record<string, unknown>;
type MsgLike = {
  id?: string;
  type?: string;
  _getType?: () => string;
  text?: string;
  content?: unknown;
  tool_calls?: { id?: string; name: string; args: unknown }[];
  tool_call_chunks?: { id?: string; name?: string; args?: string; index?: number }[];
  usage_metadata?: { input_tokens?: number; output_tokens?: number; total_tokens?: number };
  additional_kwargs?: Data;
  kwargs?: Data;
  status?: string;
  update?: { messages?: unknown[] };
};

const typeOf = (m: MsgLike) => (typeof m._getType === "function" ? m._getType() : m.type) ?? "";
const textOf = (m: unknown): string => {
  if (!m || typeof m !== "object") return typeof m === "string" ? m : "";
  const o = m as MsgLike;
  // Tools that return a Command (e.g. DeepAgents' task tool) carry the message in update.messages.
  if (Array.isArray(o.update?.messages) && o.update.messages.length) return textOf(o.update.messages.at(-1));
  if (typeof o.text === "string") return o.text;
  const content = o.content ?? o.kwargs?.content;
  if (typeof content === "string") return content;
  if (Array.isArray(content)) return content.map((b) => (typeof b === "string" ? b : (b as Data)?.type === "text" && typeof (b as Data).text === "string" ? (b as Data).text : "")).join("");
  return "";
};
/** Reasoning text in a chunk: content blocks (OpenAI, Anthropic) or reasoning_content (Groq, DeepSeek, OpenRouter). */
const reasoningOf = (m: MsgLike) => {
  let out = "";
  if (Array.isArray(m.content)) {
    for (const b of m.content as Data[]) {
      if (b?.type === "reasoning" && typeof b.reasoning === "string") out += b.reasoning;
      else if (b?.type === "thinking" && typeof b.thinking === "string") out += b.thinking;
    }
  }
  const ak = m.additional_kwargs ?? {};
  if (typeof ak.reasoning_content === "string") out += ak.reasoning_content;
  else if (typeof ak.reasoning === "string") out += ak.reasoning;
  return out;
};
const asJson = (v: unknown) => (typeof v === "string" ? v : JSON.stringify(v ?? {}));

/**
 * Runs the agent, forwarding stream events; resolves with the final answer text.
 * `input` is `{ messages }`, or a `Command` when resuming after an approval.
 */
export async function streamAgent(agent: StreamableAgent, input: unknown, config: Record<string, unknown>, h: StreamHandlers): Promise<string> {
  const stream = await agent.stream(input, { ...config, streamMode: ["messages", "updates", "tools", "custom", "tasks"], subgraphs: true });

  /** Sub-agents started by DeepAgents' `task` tool, keyed by that tool task's namespace segment. */
  const taskAgents = new Map<string, string>();
  const agentOf = (ns: string[]): string | undefined => (ns.length ? (taskAgents.get(ns[0]) ?? ns[0].split(":")[0]) : undefined);

  // Tool calls being written, per message id and chunk index.
  const writing = new Map<string, { id: string; name: string }>();
  const toolNames = new Map<string, string>();
  const streamed = new Set<string>();
  let finalText = "";
  let structured: Data | undefined;

  for await (const chunk of stream) {
    if (!Array.isArray(chunk) || chunk.length !== 3) continue;
    const [ns, mode, payload] = chunk as [string[], string, unknown];
    const who = agentOf(ns);

    if (mode === "messages") {
      const [m] = payload as [MsgLike, Data];
      const t = typeOf(m);
      if (t !== "ai" && t !== "AIMessageChunk") continue;
      const key = m.id ?? "msg";
      const text = textOf(m);
      if (text) {
        streamed.add(key);
        h.onToken(text, who);
      }
      const reasoning = reasoningOf(m);
      if (reasoning) h.onReasoning?.(reasoning, who);
      for (const c of m.tool_call_chunks ?? []) {
        const slot = `${key}:${c.index ?? 0}`;
        if (c.id || c.name) {
          const call = { id: c.id ?? writing.get(slot)?.id ?? slot, name: c.name ?? writing.get(slot)?.name ?? "tool" };
          writing.set(slot, call);
          toolNames.set(call.id, call.name);
        }
        const call = writing.get(slot);
        if (call && c.args) h.onToolArgs?.({ ...call, delta: c.args }, who);
      }
      const u = m.usage_metadata;
      if (u && (u.input_tokens || u.output_tokens)) h.onUsage?.({ input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, total: u.total_tokens ?? (u.input_tokens ?? 0) + (u.output_tokens ?? 0) }, who);
      continue;
    }

    if (mode === "tasks") {
      const p = payload as { id?: string; name?: string; input?: Data; result?: unknown; error?: unknown };
      const name = String(p.name ?? "");
      // DeepAgents delegate with the `task` tool: label the nested run with the sub-agent's name.
      const call = (p.input?.lg_tool_call ?? undefined) as { name?: string; args?: { subagent_type?: string } } | undefined;
      if (call?.name === "task" && call.args?.subagent_type && p.id) taskAgents.set(`${name}:${p.id}`, call.args.subagent_type);
      if (!name || name.startsWith("__")) continue;
      if ("input" in p) h.onStep?.({ name, status: "started" }, who);
      else h.onStep?.({ name, status: p.error ? "failed" : "completed" }, who);
      continue;
    }

    if (mode === "tools") {
      const p = payload as { event?: string; toolCallId?: string; name?: string; input?: unknown; output?: unknown; error?: unknown };
      const id = String(p.toolCallId ?? "");
      const name = String(p.name ?? toolNames.get(id) ?? "tool");
      if (p.event === "on_tool_start") h.onToolStart({ id, name, args: asJson(p.input) }, who);
      else if (p.event === "on_tool_end") {
        const out = p.output as MsgLike | undefined;
        const status = out?.status ?? (out?.kwargs as { status?: string } | undefined)?.status;
        h.onToolEnd({ id, name, output: textOf(out).slice(0, 20_000), error: status === "error" }, who);
      } else if (p.event === "on_tool_error") {
        const err = p.error as { message?: string } | undefined;
        h.onToolEnd({ id, name, output: String(err?.message ?? err ?? "Tool failed"), error: true }, who);
      }
      continue;
    }

    if (mode === "custom") {
      h.onCustom?.(payload, who);
      continue;
    }

    if (mode === "updates" && ns.length === 0) {
      for (const [key, update] of Object.entries((payload ?? {}) as Data)) {
        if (key === "__interrupt__") {
          const first = (update as { value?: unknown }[])[0];
          if (first) h.onInterrupt?.(first.value);
          continue;
        }
        const u = update as { messages?: MsgLike[]; structuredResponse?: unknown } | null;
        if (u?.structuredResponse && typeof u.structuredResponse === "object") {
          structured = u.structuredResponse as Data;
          h.onStructured?.(structured);
        }
        for (const m of Array.isArray(u?.messages) ? u.messages : []) {
          if (typeOf(m) !== "ai" && typeOf(m) !== "AIMessageChunk") continue;
          const text = textOf(m);
          // Providers that don't stream tokens still show their answer.
          if (text && !streamed.has(m.id ?? "msg")) h.onToken(text);
          if (!m.tool_calls?.length) finalText = text;
        }
      }
    }
  }
  // With a response format, the structured object is the answer.
  return structured ? JSON.stringify(structured, null, 2) : finalText;
}
