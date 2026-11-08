import { tool } from "langchain";
import type { BaseStore } from "@langchain/langgraph";
import type { ToolRuntime } from "@langchain/core/tools";
import * as z from "zod";

// Long-term memory tools: the agent saves and recalls facts that persist
// across conversations, in the LangGraph store passed to the agent. Memories
// are scoped per user via config.configurable.user_id. The exporter emits the
// same code into the generated project.

function scope(runtime: ToolRuntime, namespace: string) {
  const store = runtime.store as unknown as BaseStore | null;
  if (!store) throw new Error("Long-term memory needs a store on the agent.");
  const user = String((runtime.config?.configurable as { user_id?: string } | undefined)?.user_id ?? "default");
  return { store, ns: [namespace, user] };
}

export function memoryTools(namespace: string) {
  const save = tool(
    async ({ memory }, runtime: ToolRuntime) => {
      const { store, ns } = scope(runtime, namespace);
      const id = crypto.randomUUID().slice(0, 8);
      await store.put(ns, id, { memory, savedAt: new Date().toISOString() });
      return `Saved memory ${id}.`;
    },
    {
      name: "save_memory",
      description: "Save a durable fact about the user or task to long-term memory (preferences, names, decisions) so it is available in future conversations.",
      schema: z.object({ memory: z.string().describe("The fact to remember, as one self-contained sentence") }),
    },
  );
  const search = tool(
    async ({ query }, runtime: ToolRuntime) => {
      const { store, ns } = scope(runtime, namespace);
      const items = await store.search(ns, { limit: 200 });
      const words = query.toLowerCase().split(/\W+/).filter((w) => w.length > 2);
      const scored = items.map((it) => {
        const text = String((it.value as { memory?: string }).memory ?? "");
        return { id: it.key, text, score: words.filter((w) => text.toLowerCase().includes(w)).length };
      });
      const hits = (words.length ? scored.filter((s) => s.score > 0).sort((a, b) => b.score - a.score) : scored).slice(0, 10);
      return hits.length ? hits.map((h) => `- [${h.id}] ${h.text}`).join("\n") : "No matching memories.";
    },
    {
      name: "search_memories",
      description: "Search long-term memory for facts saved in earlier conversations. Use it before answering questions about the user's preferences, details or past decisions.",
      schema: z.object({ query: z.string().describe("What to look for") }),
    },
  );
  const remove = tool(
    async ({ id }, runtime: ToolRuntime) => {
      const { store, ns } = scope(runtime, namespace);
      await store.delete(ns, id);
      return `Deleted memory ${id}.`;
    },
    {
      name: "delete_memory",
      description: "Delete a memory that is wrong or outdated, by the id shown in search results.",
      schema: z.object({ id: z.string() }),
    },
  );
  return [save, search, remove];
}
