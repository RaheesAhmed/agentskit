import "server-only";

// Executes a workflow for real with LangChain.js on the server, streaming
// node-by-node events. Components that can't run safely on a shared server
// (local files, databases, custom code, stdio MCP) are reported as skipped —
// never silently faked.

import { createAgent, tool, type StructuredTool } from "langchain";
import type { MCPAdapter } from "@langchain/mcp-adapters";
import { streamAgent, type StreamableAgent } from "./stream-agent";
import { OpenAIEmbeddings } from "@langchain/openai";
import { MemoryVectorStore } from "@langchain/classic/vectorstores/memory";
import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";
import type { Document } from "@langchain/core/documents";
import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import * as z from "zod";
import { WorkflowGraph, cfg } from "../workflow/graph";
import { isAgentType } from "../workflow/registry";
import { prebuiltTool, providerInfo } from "../workflow/catalog";
import { assertPublicUrl, buildModel, evalExpr, loadSources } from "./build";
import type { KeyValue, ParamDef, RouteDef, RuleDef, WorkflowNode } from "../workflow/types";
import { validateWorkflow } from "../workflow/validate";
import { toIdent } from "../utils";
import type { RunEvent, RunMessage, RunRequest } from "./events";
import { runRequirements } from "./requirements";

type Emit = (e: RunEvent) => void;
type ChatModel = BaseChatModel;

const MAX_STEPS = 60;

export async function executeWorkflow(req: RunRequest, emit: Emit, signal: AbortSignal) {
  const wf = req.workflow;
  const g = new WorkflowGraph(wf);
  emit({ type: "start", at: Date.now() });

  const validation = validateWorkflow(wf);
  if (!validation.ok) {
    for (const issue of validation.issues.filter((i) => i.severity === "error")) {
      emit({ type: "log", level: "error", message: issue.message, nodeId: issue.nodeId });
    }
    emit({ type: "fatal", message: `The workflow has ${validation.errors} validation error(s). Fix them before running.` });
    return;
  }

  const reqs = runRequirements(wf);
  const blocking = reqs.unsupported.filter((u) => u.blocking);
  if (blocking.length) {
    for (const b of blocking) emit({ type: "node_skip", nodeId: b.nodeId, reason: b.reason });
    emit({ type: "fatal", message: "This workflow uses components the test runner can't execute. Export the code to run it locally." });
    return;
  }
  const missing = reqs.credentials.filter((c) => !req.credentials[c.name]?.trim());
  if (missing.length) {
    emit({ type: "missing_credentials", missing });
    return;
  }
  for (const u of reqs.unsupported) emit({ type: "node_skip", nodeId: u.nodeId, reason: u.reason });

  const ctx = new RunContext(g, req, emit);
  try {
    await ctx.run(signal);
  } catch (err) {
    emit({ type: "fatal", message: err instanceof StepError ? err.message : errorMessage(err) });
  } finally {
    await ctx.close();
  }
}

class RunContext {
  private models = new Map<string, ChatModel>();
  private agents = new Map<string, { invoke: (input: { messages: RunMessage[] }, config?: Record<string, unknown>) => Promise<{ messages: unknown[] }> }>();
  private mcp?: MCPAdapter;
  private mcpTools?: StructuredTool[];
  messages: RunMessage[] = [];
  iterations: Record<string, number> = {};

  constructor(
    private g: WorkflowGraph,
    private req: RunRequest,
    private emit: Emit,
  ) {}

  async close() {
    if (this.mcp) await this.mcp.close().catch(() => {});
  }

  // ───────────── scheduling
  signal?: AbortSignal;

  async run(signal: AbortSignal) {
    this.signal = signal;
    const started = Date.now();
    const input = this.g.inputs()[0];
    let frontier: string[];
    if (this.req.resume) {
      const r = this.req.resume;
      this.messages = r.messages;
      this.iterations = r.iterations;
      const node = this.g.node(r.nodeId);
      if (!node) throw new Error("The paused step no longer exists in this workflow.");
      this.emit({ type: "node_start", nodeId: node.id, label: node.data.label, at: Date.now() });
      this.emit({ type: "node_end", nodeId: node.id, durationMs: 0, output: r.decision === "approved" ? "Approved" : "Rejected", detail: "Decision from reviewer" });
      frontier = [...r.frontier, ...this.g.next(node.id, r.decision).map((n) => n.id)];
    } else {
      this.messages = [...(this.req.history ?? []), { role: "user", content: this.req.input }];
      frontier = [input.id];
    }

    const joins = this.joinTargets();
    const arrived = new Map<string, Set<string>>();
    let steps = 0;
    while (frontier.length) {
      if (signal.aborted) throw new Error("Run cancelled.");
      if (++steps > MAX_STEPS) throw new Error(`Stopped after ${MAX_STEPS} steps — the workflow may be looping forever.`);

      const batch = [...new Set(frontier)];
      frontier = [];
      const snapshot = [...this.messages];
      const results = await Promise.all(batch.map((id) => this.step(id, snapshot)));

      // Apply message updates in node order (deterministic like LangGraph supersteps).
      for (const r of results) if (r.messages) this.messages.push(...r.messages);

      const interrupted = results.find((r) => r.interrupt);
      for (const r of results) {
        for (const nx of r.next) {
          const sources = joins.get(nx);
          if (sources) {
            const set = arrived.get(nx) ?? new Set();
            set.add(r.nodeId);
            arrived.set(nx, set);
            if ([...sources].every((s) => set.has(s))) {
              arrived.delete(nx);
              frontier.push(nx);
            }
          } else frontier.push(nx);
        }
      }
      if (interrupted?.interrupt) {
        this.emit({
          type: "interrupt",
          nodeId: interrupted.nodeId,
          question: interrupted.interrupt.question,
          content: interrupted.interrupt.content,
          resume: { nodeId: interrupted.nodeId, messages: this.messages, iterations: this.iterations, frontier },
        });
        return;
      }
    }

    const last = [...this.messages].reverse().find((m) => m.role === "assistant");
    this.emit({ type: "done", output: last?.content ?? "", messages: this.messages, durationMs: Date.now() - started });
  }

  /** Nodes that wait for every parallel branch before running (mirrors the exporter). */
  private joinTargets() {
    const wf = this.g.wf;
    const parallels = wf.nodes.filter((n) => n.type === "logic.parallel");
    const result = new Map<string, Set<string>>();
    if (!parallels.length) return result;
    const reach = (start: string) => {
      const seen = new Set<string>();
      const st = [start];
      while (st.length) {
        const x = st.pop()!;
        if (seen.has(x)) continue;
        seen.add(x);
        this.g.next(x).forEach((y) => st.push(y.id));
      }
      return seen;
    };
    for (const n of wf.nodes) {
      const incoming = wf.edges.filter((e) => e.target === n.id && e.targetHandle === "in" && e.sourceHandle === "out");
      if (incoming.length < 2) continue;
      if (parallels.some((p) => { const r = reach(p.id); return incoming.every((e) => r.has(e.source)) && !incoming.some((e) => e.source === p.id); })) {
        result.set(n.id, new Set(incoming.map((e) => e.source)));
      }
    }
    return result;
  }

  private async step(
    id: string,
    snapshot: RunMessage[],
  ): Promise<{ nodeId: string; next: string[]; messages?: RunMessage[]; interrupt?: { question: string; content: string } }> {
    const node = this.g.node(id)!;
    const t0 = Date.now();
    this.emit({ type: "node_start", nodeId: id, label: node.data.label, at: t0 });
    const lastText = snapshot.at(-1)?.content ?? "";
    const done = (output?: string, detail?: string) => this.emit({ type: "node_end", nodeId: id, output, durationMs: Date.now() - t0, detail });
    const follow = (handle?: string) => this.g.next(id, handle).map((n) => n.id);

    try {
      switch (node.type) {
        case "logic.input":
          done(this.req.resume ? undefined : this.req.input);
          return { nodeId: id, next: follow() };
        case "logic.output":
          done(lastText);
          return { nodeId: id, next: [] };
        case "logic.parallel":
          done(undefined, `Fan-out to ${follow().length} branches`);
          return { nodeId: id, next: follow() };
        case "logic.condition": {
          const rules = cfg<RuleDef[]>(node, "rules", []);
          const hit = rules.find((r) => matches(lastText, r.operator, r.value));
          const route = hit ? hit.id : "else";
          done(undefined, `Route → ${hit ? hit.label : "Else"}`);
          return { nodeId: id, next: follow(route) };
        }
        case "logic.ifElse": {
          const ok = matches(lastText, cfg(node, "operator", "contains"), cfg(node, "value", ""));
          done(undefined, `Condition was ${ok ? "true" : "false"}`);
          return { nodeId: id, next: follow(ok ? "true" : "false") };
        }
        case "logic.loop": {
          const count = (this.iterations[id] ?? 0) + 1;
          this.iterations[id] = count;
          const max = Number(cfg(node, "maxIterations", 3));
          const stop = count >= max || matches(lastText, cfg(node, "operator", "contains"), cfg(node, "value", ""));
          done(undefined, `Iteration ${count}/${max} → ${stop ? "Done" : "Continue"}`);
          return { nodeId: id, next: follow(stop ? "done" : "continue") };
        }
        case "logic.router": {
          const routes = cfg<RouteDef[]>(node, "routes", []);
          const byName = new Map(routes.map((r) => [toIdent(r.label || r.id), r]));
          const model = await this.modelFor(node);
          const schema = z.object({ route: z.enum([...byName.keys()] as [string, ...string[]]) });
          const decision = (await model.withStructuredOutput(schema).invoke(
            asLc([
              { role: "system", content: `Classify the conversation into exactly one route:\n${[...byName].map(([k, r]) => `- ${k}: ${r.description}`).join("\n")}` },
              ...snapshot,
            ]),
          )) as { route: string };
          const route = byName.get(decision.route);
          done(undefined, `Route → ${route?.label ?? decision.route}`);
          return { nodeId: id, next: route ? follow(route.id) : [] };
        }
        case "logic.approval": {
          done(undefined, "Waiting for a reviewer");
          return { nodeId: id, next: [], interrupt: { question: cfg(node, "question", "Approve?"), content: lastText } };
        }
        case "agent.multi": {
          const members = this.g.slot(id, "agents").filter((s) => s.type === "agent.sub");
          const sequential = cfg(node, "mode", "parallel") === "sequential";
          const findings: { name: string; text: string }[] = [];
          if (sequential) {
            let msgs = snapshot;
            for (const m of members) {
              const text = await this.runAgent(m, msgs, id);
              findings.push({ name: cfg(m, "name", m.data.label), text });
              msgs = [...msgs, { role: "assistant", content: text, name: toIdent(cfg(m, "name", m.data.label)) }];
            }
          } else {
            const res = await Promise.all(members.map(async (m) => ({ name: cfg(m, "name", m.data.label), text: await this.runAgent(m, snapshot, id) })));
            findings.push(...res);
          }
          const model = await this.modelFor(node);
          // Stream the synthesis token by token.
          let text = "";
          for await (const chunk of await model.stream(
            asLc([
              { role: "system", content: cfg(node, "synthesisPrompt", "") },
              ...snapshot,
              { role: "user", content: findings.map((f) => `## ${f.name}\n${f.text}`).join("\n\n") },
            ]),
            { signal: this.signal },
          )) {
            const t = chunk.text;
            if (t) {
              text += t;
              this.emit({ type: "token", nodeId: id, text: t });
            }
          }
          done(text, `${members.length} agents, ${sequential ? "sequential" : "parallel"}`);
          return { nodeId: id, next: follow(), messages: [{ role: "assistant", content: text }] };
        }
        default:
          if (isAgentType(node.type)) {
            const text = await this.runAgent(node, snapshot, id);
            done(text);
            return { nodeId: id, next: follow(), messages: [{ role: "assistant", content: text, name: toIdent(cfg(node, "name", node.data.label)) }] };
          }
          done(undefined, "No-op");
          return { nodeId: id, next: follow() };
      }
    } catch (err) {
      const message = errorMessage(err);
      this.emit({ type: "node_error", nodeId: id, message });
      throw new StepError(`${node.data.label} failed: ${message}`);
    }
  }

  // ───────────── building blocks
  private async modelFor(node: WorkflowNode, slot = "model"): Promise<ChatModel> {
    let modelNode = this.g.slot(node.id, slot)[0];
    if (!modelNode && node.type === "agent.sub") {
      const parent = this.g.consumers(node.id)[0];
      if (parent) modelNode = this.g.slot(parent.id, "model")[0];
    }
    if (!modelNode) throw new Error(`${node.data.label} has no model connected.`);
    const cached = this.models.get(modelNode.id);
    if (cached) return cached;
    const model = await buildModel(modelNode, this.req.credentials);
    this.models.set(modelNode.id, model);
    return model;
  }

  private providerOf(node: WorkflowNode) {
    let m = this.g.slot(node.id, "model")[0];
    if (!m && node.type === "agent.sub") {
      const parent = this.g.consumers(node.id)[0];
      if (parent) m = this.g.slot(parent.id, "model")[0];
    }
    return m?.type.slice("model.".length);
  }

  private stores = new Map<string, Promise<MemoryVectorStore>>();
  private docs = new Map<string, Promise<Document[]>>();

  /** Documents produced by a loader or splitter node. */
  private documentsOf(node: WorkflowNode): Promise<Document[]> {
    const cached = this.docs.get(node.id);
    if (cached) return cached;
    const p = (async () => {
      if (node.type === "rag.loader") {
        const local = (cfg<string[]>(node, "files", []) ?? []).filter(Boolean);
        if (local.length) this.emit({ type: "log", level: "warn", nodeId: node.id, message: `Local paths (${local.join(", ")}) are only read by exported code.` });
        return loadSources(node, this.req.documents ?? {});
      }
      if (node.type === "rag.splitter") {
        const inputs = (await Promise.all(this.g.slot(node.id, "documents").map((d) => this.documentsOf(d)))).flat();
        return new RecursiveCharacterTextSplitter({ chunkSize: Number(cfg(node, "chunkSize", 1000)), chunkOverlap: Number(cfg(node, "chunkOverlap", 200)) }).splitDocuments(inputs);
      }
      return [];
    })();
    this.docs.set(node.id, p);
    return p;
  }

  private embeddings(model: string) {
    const apiKey = this.req.credentials.OPENAI_API_KEY;
    if (!apiKey) throw new Error("Embeddings need OPENAI_API_KEY.");
    return new OpenAIEmbeddings({ model, apiKey });
  }

  /** Builds (once) the in-memory vector store behind a retriever or pipeline. */
  private storeFor(node: WorkflowNode | undefined): Promise<MemoryVectorStore> {
    if (!node) throw new Error("The retriever has no vector store connected.");
    const cached = this.stores.get(node.id);
    if (cached) return cached;
    const p = (async () => {
      const t0 = Date.now();
      let docs: Document[];
      let store: MemoryVectorStore;
      if (node.type === "rag.pipeline") {
        const raw = await loadSources(node, this.req.documents ?? {});
        docs = await new RecursiveCharacterTextSplitter({ chunkSize: Number(cfg(node, "chunkSize", 1000)), chunkOverlap: Number(cfg(node, "chunkOverlap", 200)) }).splitDocuments(raw);
        store = new MemoryVectorStore(this.embeddings(cfg(node, "embeddingModel", "text-embedding-3-small")));
      } else {
        const emb = this.g.slot(node.id, "embeddings")[0];
        docs = (await Promise.all(this.g.slot(node.id, "documents").map((d) => this.documentsOf(d)))).flat();
        store = new MemoryVectorStore(this.embeddings(emb ? cfg(emb, "model", "text-embedding-3-small") : "text-embedding-3-small"));
      }
      if (!docs.length) this.emit({ type: "log", level: "warn", nodeId: node.id, message: `${node.data.label} has no documents — upload files or add web pages.` });
      else await store.addDocuments(docs);
      this.emit({ type: "log", level: "info", nodeId: node.id, message: `Indexed ${docs.length} chunk(s) in ${((Date.now() - t0) / 1000).toFixed(1)}s.` });
      return store;
    })();
    this.stores.set(node.id, p);
    return p;
  }

  private async toolsFor(node: WorkflowNode): Promise<StructuredTool[]> {
    const out: StructuredTool[] = [];
    for (const t of this.g.slot(node.id, "tools")) {
      const built = await this.buildTool(t, node);
      if (built) out.push(...built);
    }
    for (const s of this.g.slot(node.id, "mcp")) {
      const only = s.type === "mcp.server" ? (cfg<string[]>(s, "toolFilter", []) ?? []) : [];
      out.push(...(await this.mcpToolsFrom(s, only)));
    }
    return out;
  }

  private async buildTool(t: WorkflowNode, owner: WorkflowNode): Promise<StructuredTool[] | null> {
    const name = toIdent(cfg(t, "name", t.data.label));
    const description = cfg(t, "description", "");
    const ownerId = owner.id;
    switch (t.type) {
      case "tool.custom": {
        if (cfg(t, "mode") === "code") return null;
        const template = cfg(t, "template", "");
        return [
          tool(async (args: Record<string, unknown>) => template.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(args[toIdent(k)] ?? "")), {
            name,
            description,
            schema: zodFor(cfg<ParamDef[]>(t, "params", [])),
          }) as unknown as StructuredTool,
        ];
      }
      case "tool.http": {
        const url = cfg(t, "url", "");
        const method = cfg(t, "method", "GET");
        const headers = cfg<KeyValue[]>(t, "headers", []) ?? [];
        const body = cfg(t, "body", "");
        return [
          tool(
            async (args: Record<string, unknown>) => {
              const target = url.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => encodeURIComponent(String(args[toIdent(k)] ?? "")));
              assertPublicUrl(target);
              const h: Record<string, string> = {};
              for (const kv of headers) if (kv.key && !/\$\{/.test(kv.value)) h[kv.key] = kv.value;
              const res = await fetch(target, {
                method,
                headers: h,
                body: ["POST", "PUT", "PATCH"].includes(method) && body ? body.replace(/\{\{\s*(\w+)\s*\}\}/g, (_, k: string) => String(args[toIdent(k)] ?? "")) : undefined,
                signal: AbortSignal.timeout(15_000),
              });
              const text = await res.text();
              return res.ok ? text.slice(0, 20_000) : `HTTP ${res.status}: ${text.slice(0, 1000)}`;
            },
            { name, description, schema: zodFor(cfg<ParamDef[]>(t, "params", [])) },
          ) as unknown as StructuredTool,
        ];
      }
      case "tool.api": {
        const baseUrl = cfg(t, "baseUrl", "");
        const allowWrite = !!t.data.config.allowWrite;
        return [
          tool(
            async ({ method, path, body }: { method: string; path: string; body?: string }) => {
              const target = new URL(path, baseUrl).toString();
              assertPublicUrl(target);
              const res = await fetch(target, { method, body: method === "GET" ? undefined : body, headers: { "Content-Type": "application/json" }, signal: AbortSignal.timeout(15_000) });
              const text = await res.text();
              return res.ok ? text.slice(0, 20_000) : `HTTP ${res.status}: ${text.slice(0, 1000)}`;
            },
            {
              name,
              description: `${description}\n(Test run: requests are sent without the auth header.)`,
              schema: z.object({
                method: z.enum((allowWrite ? ["GET", "POST", "PUT", "PATCH", "DELETE"] : ["GET"]) as [string, ...string[]]),
                path: z.string(),
                body: z.string().optional(),
              }),
            },
          ) as unknown as StructuredTool,
        ];
      }
      case "rag.retriever":
      case "rag.pipeline": {
        const store = await this.storeFor(t.type === "rag.pipeline" ? t : this.g.slot(t.id, "vectorstore")[0]);
        const k = Number(cfg(t, "k", 4));
        return [
          tool(
            async ({ query }: { query: string }) => {
              const docs = await store.similaritySearch(query, k);
              return docs.map((d) => `[${d.metadata.source ?? "doc"}]\n${d.pageContent}`).join("\n\n---\n\n");
            },
            { name, description, schema: z.object({ query: z.string().describe("What to search for") }) },
          ) as unknown as StructuredTool,
        ];
      }
      case "mcp.tool": {
        const server = this.g.slot(t.id, "server")[0];
        if (!server) return null;
        return this.mcpToolsFrom(server, cfg<string[]>(t, "tools", []) ?? []);
      }
      default:
        if (t.type.startsWith("prebuilt.")) {
          const spec = prebuiltTool(t.type.slice("prebuilt.".length));
          if (!spec) return null;
          if (spec.provider) {
            const provider = this.providerOf(owner);
            if (provider !== spec.provider) {
              this.emit({ type: "log", level: "warn", nodeId: ownerId, message: `${t.data.label} only works with ${providerInfo(spec.provider).label} models — left out of ${owner.data.label}.` });
              return null;
            }
          }
          if (!spec.runnable) break;
          return [(await evalExpr(spec.build(t.data.config), this.req.credentials)) as StructuredTool];
        }
        break;
    }
    {
        this.emit({ type: "log", level: "warn", nodeId: ownerId, message: `${t.data.label} isn't available in test runs and was left out of ${owner.data.label}'s tools.` });
        return null;
    }
  }

  private serverName(n: WorkflowNode) {
    if (n.type === "skill.external") {
      const preset = cfg(n, "preset", "langchain-docs");
      if (preset === "langchain-docs") return "docs";
      if (preset === "langchain-reference") return "reference";
    }
    return toIdent(cfg(n, "serverName", n.data.label), "server");
  }

  private async mcpToolsFrom(server: WorkflowNode, only: string[]): Promise<StructuredTool[]> {
    if (!this.mcpTools) {
      const servers: Record<string, { url: string; transport?: "sse"; mode?: "legacy" }> = {};
      for (const s of this.g.wf.nodes.filter((n) => n.type === "mcp.server" || n.type === "skill.external")) {
        if (s.type === "mcp.server" && cfg(s, "transport", "http") === "stdio") continue;
        let url = cfg(s, "url", "");
        if (s.type === "skill.external") {
          const preset = cfg(s, "preset", "langchain-docs");
          url = preset === "langchain-docs" ? "https://docs.langchain.com/mcp" : preset === "langchain-reference" ? "https://reference.langchain.com/mcp" : url;
        }
        if (!url) continue;
        assertPublicUrl(url);
        servers[this.serverName(s)] = cfg(s, "transport", "http") === "sse" ? { url, transport: "sse", mode: "legacy" } : { url };
      }
      if (!Object.keys(servers).length) return [];
      // Loaded on demand so workflows without MCP never pay for it.
      const { MCPAdapter } = await import("@langchain/mcp-adapters");
      this.mcp = new MCPAdapter({ servers: servers as never });
      this.emit({ type: "log", level: "info", message: `Connecting to MCP server(s): ${Object.keys(servers).join(", ")}` });
      this.mcpTools = (await this.mcp.listTools()) as unknown as StructuredTool[];
      this.emit({ type: "log", level: "info", message: `Loaded ${this.mcpTools.length} MCP tool(s).` });
    }
    const prefix = `${this.serverName(server)}_`;
    return this.mcpTools.filter((t) => t.name.startsWith(prefix) && (only.length === 0 || only.includes(t.name.slice(prefix.length))));
  }

  private promptFor(node: WorkflowNode) {
    let prompt = cfg(node, "systemPrompt", "");
    for (const s of this.g.slot(node.id, "skills")) {
      if (s.type === "skill.add") prompt += `\n\n## Skill: ${cfg(s, "name", "")}\nUse when: ${cfg(s, "description", "")}\n\n${cfg(s, "instructions", "")}`;
    }
    return prompt;
  }

  private async buildAgent(node: WorkflowNode) {
    const cached = this.agents.get(node.id);
    if (cached) return cached;
    const model = await this.modelFor(node);
    const tools = await this.toolsFor(node);
    const name = toIdent(cfg(node, "name", node.data.label));
    let agent;
    if (node.type === "agent.supervisor") {
      const subs = this.g.slot(node.id, "agents").filter((s) => s.type === "agent.sub");
      for (const s of subs) {
        const sname = toIdent(cfg(s, "name", s.data.label));
        tools.push(
          tool(
            async ({ task }: { task: string }) => this.runAgent(s, [{ role: "user", content: task }], node.id),
            { name: `ask_${sname}`, description: cfg(s, "description", ""), schema: z.object({ task: z.string().describe("A complete, self-contained instruction") }) },
          ) as unknown as StructuredTool,
        );
      }
      agent = createAgent({ name, model, tools, systemPrompt: this.promptFor(node) });
    } else if (node.type === "agent.deep") {
      const subs = this.g.slot(node.id, "agents").filter((s) => s.type === "agent.sub");
      const subagents = [];
      for (const s of subs) {
        subagents.push({
          name: cfg(s, "name", s.data.label),
          description: cfg(s, "description", ""),
          systemPrompt: this.promptFor(s),
          tools: await this.toolsFor(s),
          ...(this.g.slot(s.id, "model").length ? { model: await this.modelFor(s) } : {}),
        });
      }
      if (cfg(node, "backend") === "disk") {
        this.emit({ type: "log", level: "info", nodeId: node.id, message: "Test runs use the virtual filesystem; skills are added to the instructions." });
      }
      // Loaded on demand: deepagents pulls in a large dependency tree.
      const { createDeepAgent } = await import("deepagents");
      agent = createDeepAgent({ name, model, tools, systemPrompt: this.promptFor(node), subagents });
    } else {
      agent = createAgent({ name, model, tools, systemPrompt: this.promptFor(node) });
    }
    const wrapped = agent as unknown as { invoke: (input: { messages: RunMessage[] }, config?: Record<string, unknown>) => Promise<{ messages: unknown[] }> };
    this.agents.set(node.id, wrapped);
    return wrapped;
  }

  async runAgent(node: WorkflowNode, messages: RunMessage[], reportTo: string): Promise<string> {
    const agent = await this.buildAgent(node);
    const recursion = node.type === "agent.react" ? Number(cfg(node, "maxIterations", 12)) * 2 + 1 : 50;
    // Sub-agents stream into their parent's node, labelled with their name.
    const source = node.id === reportTo ? undefined : String(cfg(node, "name", node.data.label));
    return streamAgent(agent as unknown as StreamableAgent, messages, { recursionLimit: recursion, signal: this.signal }, {
      onToken: (text) => this.emit({ type: "token", nodeId: reportTo, text, source }),
      onToolStart: (c) => this.emit({ type: "tool_start", nodeId: reportTo, callId: c.id, name: c.name, args: c.args.slice(0, 500), source }),
      onToolEnd: (r) => this.emit({ type: "tool_end", nodeId: reportTo, callId: r.id, name: r.name, output: r.output, error: r.error, source }),
    });
  }
}

// ───────────── helpers
class StepError extends Error {}

function asLc(msgs: RunMessage[]) {
  return msgs.map((m) => ({ role: m.role, content: m.content })) as unknown as Parameters<ChatModel["invoke"]>[0];
}

function zodFor(params: ParamDef[]) {
  const shape: Record<string, z.ZodTypeAny> = {};
  for (const p of params ?? []) {
    if (!p.name) continue;
    const base = p.type === "number" ? z.number() : p.type === "boolean" ? z.boolean() : z.string();
    shape[toIdent(p.name)] = p.description ? base.describe(p.description) : base;
  }
  return z.object(shape);
}

export function matches(text: string, operator: string, value: string) {
  const t = String(text ?? "");
  const v = String(value ?? "");
  switch (operator) {
    case "contains":
      return t.toLowerCase().includes(v.toLowerCase());
    case "notContains":
      return !t.toLowerCase().includes(v.toLowerCase());
    case "equals":
      return t.trim().toLowerCase() === v.trim().toLowerCase();
    case "startsWith":
      return t.trim().toLowerCase().startsWith(v.toLowerCase());
    case "regex":
      try {
        return new RegExp(v, "i").test(t);
      } catch {
        return false;
      }
    case "lengthGt":
      return t.length > Number(v);
    default:
      return false;
  }
}


function errorMessage(err: unknown) {
  if (err instanceof Error) {
    const m = err.message.split("\n\nTroubleshooting")[0];
    if (/401|invalid.*api.?key|incorrect api key|authentication/i.test(m)) return `Authentication failed — check your API key. (${m.slice(0, 160)})`;
    return m.slice(0, 600);
  }
  return String(err);
}

