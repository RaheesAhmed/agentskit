// Streams a LangChain agent run: LLM tokens as they're generated, plus tool
// calls and results as each agent step completes.
// Uses agent.stream(..., { streamMode: ["messages", "updates"] }) as documented
// in https://docs.langchain.com/oss/javascript/langchain/streaming

export interface StreamHandlers {
  onToken: (text: string) => void;
  onToolStart: (call: { id: string; name: string; args: string }) => void;
  onToolEnd: (result: { id: string; name: string; output: string; error: boolean }) => void;
  /** The agent's structured response (when it has a response format). */
  onStructured?: (value: Record<string, unknown>) => void;
}

type MsgLike = {
  type?: string;
  _getType?: () => string;
  text?: string;
  content?: unknown;
  tool_calls?: { id?: string; name: string; args: unknown }[];
  tool_call_id?: string;
  name?: string;
  status?: string;
};

export interface StreamableAgent {
  stream: (input: { messages: unknown[] }, config: Record<string, unknown>) => Promise<AsyncIterable<unknown>>;
}

const typeOf = (m: MsgLike) => (typeof m._getType === "function" ? m._getType() : m.type) ?? "";
const textOf = (m: MsgLike) => (typeof m.text === "string" ? m.text : typeof m.content === "string" ? m.content : "");

/** Runs the agent, forwarding stream events; resolves with the final answer text. */
export async function streamAgent(agent: StreamableAgent, messages: unknown[], config: Record<string, unknown>, h: StreamHandlers): Promise<string> {
  const stream = await agent.stream({ messages }, { ...config, streamMode: ["messages", "updates"] });
  const started = new Map<string, string>();
  let finalText = "";
  let streamedSinceStep = "";
  let structuredOut: Record<string, unknown> | undefined;

  for await (const chunk of stream) {
    if (!Array.isArray(chunk) || chunk.length !== 2) continue;
    const [mode, payload] = chunk as [string, unknown];

    if (mode === "messages") {
      const [msg] = payload as [MsgLike, unknown];
      const t = typeOf(msg);
      if (t === "ai" || t === "AIMessageChunk") {
        const text = textOf(msg);
        if (text) {
          streamedSinceStep += text;
          h.onToken(text);
        }
      }
      continue;
    }

    if (mode === "updates") {
      for (const update of Object.values((payload ?? {}) as Record<string, unknown>)) {
        const structured = (update as { structuredResponse?: unknown })?.structuredResponse;
        if (structured && typeof structured === "object") {
          structuredOut = structured as Record<string, unknown>;
          h.onStructured?.(structuredOut);
        }
        const list = (update as { messages?: unknown })?.messages;
        const msgs: MsgLike[] = Array.isArray(list) ? list : [];
        for (const m of msgs) {
          const t = typeOf(m);
          if (t === "ai") {
            for (const call of m.tool_calls ?? []) {
              const id = call.id ?? `${call.name}-${started.size}`;
              if (started.has(id)) continue;
              started.set(id, call.name);
              h.onToolStart({ id, name: call.name, args: JSON.stringify(call.args ?? {}) });
            }
            const text = textOf(m);
            if (!m.tool_calls?.length) finalText = text;
            // Providers that don't stream tokens still show their answer.
            if (text && !streamedSinceStep) h.onToken(text);
            streamedSinceStep = "";
          } else if (t === "tool") {
            const id = m.tool_call_id ?? "";
            h.onToolEnd({ id, name: started.get(id) ?? m.name ?? "tool", output: textOf(m).slice(0, 20_000), error: m.status === "error" });
          }
        }
      }
    }
  }
  // With a response format, the structured object is the answer.
  return structuredOut ? JSON.stringify(structuredOut, null, 2) : finalText;
}
