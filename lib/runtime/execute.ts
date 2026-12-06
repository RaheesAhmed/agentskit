import "server-only";

// Executes a workflow for real with LangChain.js on the server, streaming
// node-by-node events. Components that can't run safely on a shared server
// (local files, databases, custom code, stdio MCP) are reported as skipped —
// never silently faked.

import {
  createAgent,
  tool,
  type StructuredTool,
  piiMiddleware,
  openAIModerationMiddleware,
  modelCallLimitMiddleware,
  toolCallLimitMiddleware,
  contextEditingMiddleware,
  ClearToolUsesEdit,
  toolRetryMiddleware,
  modelRetryMiddleware,
  modelFallbackMiddleware,
  todoListMiddleware,
  llmToolSelectorMiddleware,
  anthropicPromptCachingMiddleware,
  summarizationMiddleware,
} from "langchain";
import { ChatOpenAI } from "@langchain/openai";
import type { MCPAdapter } from "@langchain/mcp-adapters";
import { streamAgent, type StreamableAgent } from "./stream-agent";
import { rateLimitMiddleware } from "./rate-limit";
import { checkGuardrail, guardrailMiddleware, type GuardrailConfig } from "./guardrails";
import { memoryTools } from "./memory-tools";
import { Command, InMemoryStore, type MemorySaver } from "@langchain/langgraph";
import { restoreSaver, serializeSaver } from "./checkpoint";
import { humanInTheLoopMiddleware } from "langchain";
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
import type { KeyValue, ParamDef, RouteDef, RuleDef, StateReducer, WorkflowNode } from "../workflow/types";
import { validateWorkflow } from "../workflow/validate";
import { toIdent, uid } from "../utils";
import { coerce, defaultFor, reducerOf, renderTemplate, workflowContext, workflowVariables } from "../workflow/state";
import type { AIMessageChunk } from "@langchain/core/messages";
import { LangChainTracer } from "@langchain/core/tracers/tracer_langchain";
import { Client as LangSmithClient } from "langsmith/client";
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
  // Optional LangSmith tracing with the user's own key, for this run only.
  const lsKey = req.tracing ? req.credentials.LANGSMITH_API_KEY?.trim() : "";
  let lsClient: LangSmithClient | undefined;
  if (lsKey) {
    // Check the key first so a bad one is reported instead of failing silently.
    const ok = await fetch("https://api.smith.langchain.com/api/v1/sessions?limit=1", { headers: { "x-api-key": lsKey }, signal: AbortSignal.timeout(5000) })
      .then((r) => r.ok)
      .catch(() => false);
    if (ok) lsClient = new LangSmithClient({ apiKey: lsKey });
    else emit({ type: "log", level: "warn", message: "LangSmith didn't accept that API key, so this run isn't traced. Check the key (EU workspaces aren't supported yet)." });
  }
  if (lsClient) {
    const projectName = String(req.tracing?.project || "agentskit").slice(0, 100);
    ctx.callbacks = [new LangChainTracer({ projectName, client: lsClient as never, tags: ["agentskit", "test-run"] })];
    emit({ type: "log", level: "info", message: `Tracing to LangSmith project “${projectName}”.` });
  }
  try {
    await ctx.run(signal);
  } catch (err) {
    emit({ type: "fatal", message: err instanceof StepError ? err.message : errorMessage(err) });
  } finally {
    await ctx.close();
    if (lsClient) {
      try {
        await lsClient.awaitPendingTraceBatches();
        emit({ type: "log", level: "info", message: "Trace sent to LangSmith — open smith.langchain.com to inspect every step." });
      } catch (err) {
        emit({ type: "log", level: "warn", message: `LangSmith tracing failed: ${errorMessage(err)}` });
      }
    }
  }
}

class RunContext {
  private models = new Map<string, ChatModel>();
  private agents = new Map<string, { invoke: (input: { messages: RunMessage[] }, config?: Record<string, unknown>) => Promise<{ messages: unknown[] }> }>();
  private mcp?: MCPAdapter;
  private mcpTools?: StructuredTool[];
  messages: RunMessage[] = [];
  iterations: Record<string, number> = {};
  /** Workflow state variables */
  vars: Record<string, unknown> = {};
  /** LangGraph reducers declared on the workflow variables */
  private varReducers = new Map<string, StateReducer>();
  /** The node a "pause before" breakpoint was just resumed at (it should now run). */
  private resumeAt?: string;
  /** Conversation each sub-agent with memory has had during this run */
  private subHistory = new Map<string, RunMessage[]>();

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
  /** LangChain callbacks (LangSmith tracer) passed to every model/agent call. */
  callbacks?: unknown[];
  private get lc() {
    return { signal: this.signal, ...(this.callbacks ? { callbacks: this.callbacks as never } : {}) };
  }

  async run(signal: AbortSignal) {
    this.signal = signal;
    const started = Date.now();
    const input = this.g.inputs()[0];
    let frontier: string[];
    /** Deferred steps wait here until nothing else can run (defer: true). */
    let deferredPending: string[] = [];
    this.vars = Object.fromEntries(workflowVariables(this.g.wf).map((v) => [v.name, defaultFor(v.type)]));
    this.varReducers = new Map(workflowVariables(this.g.wf).filter((v) => reducerOf(v) !== "replace").map((v) => [v.name, reducerOf(v)]));
    // Run context (LangGraph runtime context) seeds {{placeholders}} for this run.
    for (const f of workflowContext(this.g.wf)) {
      const raw = this.req.context?.[f.name];
      if (raw === undefined) continue;
      this.vars[f.name] = f.type === "number" ? (Number.isFinite(Number(raw)) ? Number(raw) : 0) : f.type === "boolean" ? /^(true|yes|1)$/i.test(raw) : raw;
    }
    if (this.req.resume) {
      const r = this.req.resume;
      this.messages = r.messages;
      this.iterations = r.iterations;
      this.vars = { ...this.vars, ...(r.vars ?? {}) };
      deferredPending = (r.deferred ?? []).filter((id) => this.g.node(id));
      const node = this.g.node(r.nodeId);
      if (!node) throw new Error("The paused step no longer exists in this workflow.");
      if (r.breakpoint === "before") {
        // Re-run the step the breakpoint paused in front of.
        this.resumeAt = node.id;
        this.emit({ type: "log", level: "info", nodeId: node.id, message: `Breakpoint cleared — continuing before ${node.data.label}.` });
        frontier = [node.id, ...r.frontier];
      } else if (r.breakpoint === "after") {
        this.emit({ type: "log", level: "info", nodeId: node.id, message: `Breakpoint cleared — continuing after ${node.data.label}.` });
        frontier = [...r.frontier];
      } else if (r.agent) {
        // An agent paused on a tool approval: restore its checkpoint and run it again with the decision.
        this.saver = restoreSaver(r.agent.checkpoint);
        this.pendingResume = { nodeId: node.id, decision: r.decision, threadId: r.agent.threadId, count: r.agent.count };
        this.emit({ type: "log", level: "info", nodeId: node.id, message: `Reviewer ${r.decision} the tool call${r.agent.count === 1 ? "" : "s"}.` });
        frontier = [node.id, ...r.frontier];
      } else if (node.type === "graph.askHuman") {
        const answer = String(r.answer ?? "");
        const outVar = toIdent(cfg<string>(node, "outputVar", ""), "");
        this.emit({ type: "node_start", nodeId: node.id, label: node.data.label, at: Date.now() });
        this.emit({ type: "node_end", nodeId: node.id, durationMs: 0, output: answer, detail: "Resumed with Command({ resume })" });
        if (outVar) this.applyVars({ [outVar]: answer });
        else this.messages.push({ role: "user", content: answer });
        this.emit({ type: "node_data", nodeId: node.id, ...(outVar ? { vars: { [outVar]: answer } } : { messages: [{ role: "user", content: answer }] }), next: this.g.next(node.id).map((n) => n.data.label) });
        frontier = [...r.frontier, ...this.g.next(node.id).map((n) => n.id)];
      } else {
        this.emit({ type: "node_start", nodeId: node.id, label: node.data.label, at: Date.now() });
        this.emit({ type: "node_end", nodeId: node.id, durationMs: 0, output: r.decision === "approved" ? "Approved" : "Rejected", detail: "Decision from reviewer" });
        frontier = [...r.frontier, ...this.g.next(node.id, r.decision).map((n) => n.id)];
      }
    } else if (this.req.replay) {
      // Time travel: continue from a saved checkpoint, possibly with edited state.
      const r = this.req.replay;
      this.messages = r.messages;
      this.iterations = r.iterations ?? {};
      this.vars = { ...this.vars, ...(r.vars ?? {}) };
      frontier = r.frontier.filter((id) => this.g.node(id));
      if (!frontier.length) throw new Error("That step no longer exists in this workflow.");
      this.emit({ type: "log", level: "info", message: `Time travel: replaying from ${frontier.map((id) => this.g.node(id)!.data.label).join(", ")}.` });
    } else {
      this.messages = [...(this.req.history ?? []), { role: "user", content: this.req.input }];
      frontier = [input.id];
    }

    const joins = this.joinTargets();
    const arrived = new Map<string, Set<string>>();
    /** LangGraph defer: hold this step until no other step is runnable. */
    const schedule = (nx: string) => {
      const target = this.g.node(nx);
      if (target && cfg<boolean>(target, "defer", false)) {
        if (!deferredPending.includes(nx)) deferredPending.push(nx);
      } else frontier.push(nx);
    };
    let steps = 0;
    while (frontier.length || deferredPending.length) {
      if (!frontier.length) {
        frontier = deferredPending.splice(0);
        if (!this.req.depth) {
          this.emit({ type: "log", level: "info", message: `Deferred steps run now, after everything else: ${frontier.map((id) => this.g.node(id)?.data.label ?? id).join(", ")}.` });
        }
      }
      if (signal.aborted) throw new Error("Run cancelled.");
      const limit = Math.min(MAX_STEPS * 4, Number(input?.data.config.recursionLimit) || MAX_STEPS);
      if (++steps > limit) throw new Error(`Stopped after ${limit} steps (Max steps per run) — the workflow may be looping forever.`);

      const batch = [...new Set(frontier)];
      frontier = [];
      if (!this.req.depth) {
        const clip = (m: RunMessage) => ({ ...m, content: m.content.length > 20_000 ? m.content.slice(0, 20_000) : m.content });
        this.emit({ type: "checkpoint", step: steps, frontier: batch, messages: this.messages.slice(-60).map(clip), vars: { ...this.vars }, iterations: { ...this.iterations } });
      }
      const snapshot = [...this.messages];
      const results = await Promise.all(batch.map((id) => this.step(id, snapshot)));

      // Apply updates in node order (deterministic like LangGraph supersteps).
      for (const r of results) {
        if (r.messages) this.messages.push(...r.messages);
        if (r.vars) this.applyVars(r.vars);
        // Structured output of the step, so it can be inspected as JSON on the canvas.
        if (!r.interrupt && (r.vars || r.messages?.length || r.next.length)) {
          this.emit({
            type: "node_data",
            nodeId: r.nodeId,
            vars: r.vars,
            messages: r.messages?.map((m) => ({ ...m, content: m.content.slice(0, 50_000) })),
            next: r.next.map((n) => this.g.node(n)?.data.label ?? n),
          });
        }
      }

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
              schedule(nx);
            }
          } else schedule(nx);
        }
      }
      if (interrupted?.interrupt) {
        this.emit({
          type: "interrupt",
          nodeId: interrupted.nodeId,
          question: interrupted.interrupt.question,
          content: interrupted.interrupt.content,
          kind: interrupted.interrupt.kind ?? "approval",
          resume: {
            nodeId: interrupted.nodeId,
            messages: this.messages,
            iterations: this.iterations,
            vars: this.vars,
            frontier,
            ...(deferredPending.length ? { deferred: deferredPending } : {}),
            ...(interrupted.interrupt.breakpoint ? { breakpoint: interrupted.interrupt.breakpoint } : {}),
            ...(interrupted.agentPause && this.saver ? { agent: { checkpoint: serializeSaver(this.saver), threadId: interrupted.agentPause.threadId, count: interrupted.agentPause.count } } : {}),
          },
        });
        return;
      }
    }

    const last = [...this.messages].reverse().find((m) => m.role === "assistant" && m.content);
    this.emit({ type: "done", output: last?.content ?? "", messages: this.messages, durationMs: Date.now() - started, vars: Object.keys(this.vars).length ? this.vars : undefined, memory: await this.memorySnapshot() });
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

  /** Writes step outputs into state, combining with the variable's LangGraph reducer. */
  private applyVars(updates: Record<string, unknown>) {
    for (const [key, next] of Object.entries(updates)) {
      const prev = this.vars[key];
      switch (this.varReducers.get(key)) {
        case "append":
          this.vars[key] = [...(Array.isArray(prev) ? prev : []), ...(next == null ? [] : Array.isArray(next) ? next : [next])];
          break;
        case "sum":
          this.vars[key] = (typeof prev === "number" ? prev : Number(prev) || 0) + (typeof next === "number" ? next : Number(next) || 0);
          break;
        case "merge":
          this.vars[key] = next && typeof next === "object" && !Array.isArray(next) ? { ...(prev && typeof prev === "object" ? prev : {}), ...next } : prev;
          break;
        default:
          this.vars[key] = next;
      }
    }
  }

  /** Runs a step with its retry policy and timeout (LangGraph fault tolerance). */
  private async step(id: string, snapshot: RunMessage[]): ReturnType<RunContext["stepOnce"]> {
    const node = this.g.node(id)!;
    const retries = Math.min(10, Number(node.data.config.retryAttempts) || 0);
    const timeoutMs = Number(node.data.config.timeoutMs) || 0;
    /** Static breakpoint (LangGraph interruptAfter): pause once the step has run. */
    const withBreakpoint = async (run: () => ReturnType<RunContext["stepOnce"]>) => {
      const r = await run();
      if (!r.interrupt && cfg<boolean>(node, "pauseAfter", false)) {
        r.interrupt = { question: `${node.data.label}: breakpoint`, content: "Paused after this step. Continue to go on.", kind: "breakpoint", breakpoint: "after" };
      }
      return r;
    };
    for (let attempt = 0; ; attempt++) {
      try {
        if (!timeoutMs) return await withBreakpoint(() => this.stepOnce(id, snapshot));
        let timer: ReturnType<typeof setTimeout> | undefined;
        const timeout = new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new StepError(`${node.data.label} timed out after ${timeoutMs} ms`)), timeoutMs);
        });
        try {
          return await Promise.race([withBreakpoint(() => this.stepOnce(id, snapshot)), timeout]);
        } finally {
          clearTimeout(timer);
        }
      } catch (err) {
        if (attempt >= retries || this.signal?.aborted) {
          if (timeoutMs && err instanceof StepError && /timed out/.test(err.message)) this.emit({ type: "node_error", nodeId: id, message: err.message });
          throw err;
        }
        const wait = 500 * 2 ** attempt;
        this.emit({ type: "log", level: "warn", nodeId: id, message: `${node.data.label} failed — retrying in ${wait} ms (attempt ${attempt + 2} of ${retries + 1}).` });
        await new Promise((r) => setTimeout(r, wait));
      }
    }
  }

  private async stepOnce(
    id: string,
    snapshot: RunMessage[],
  ): Promise<{
    nodeId: string;
    next: string[];
    messages?: RunMessage[];
    vars?: Record<string, unknown>;
    interrupt?: { question: string; content: string; kind?: "approval" | "question" | "breakpoint"; breakpoint?: "before" | "after" };
    agentPause?: { threadId: string; count: number };
  }> {
    const node = this.g.node(id)!;
    const t0 = Date.now();
    const lastText = snapshot.at(-1)?.content ?? "";
    // Static breakpoint (LangGraph interruptBefore): pause before the step runs.
    if (this.resumeAt === id) this.resumeAt = undefined;
    else if (cfg<boolean>(node, "pauseBefore", false)) {
      return { nodeId: id, next: [], interrupt: { question: `${node.data.label}: breakpoint`, content: "Paused before this step. Continue to run it.", kind: "breakpoint", breakpoint: "before" } };
    }
    // What this step receives, so each step can be inspected after the run.
    this.emit({ type: "node_start", nodeId: id, label: node.data.label, at: t0, input: lastText.slice(0, 20_000) });
    const render = (template: string) => renderTemplate(template, { input: this.req.input ?? "", last: lastText, vars: this.vars });
    /** What a condition checks: a variable, or the latest message. */
    const subject = () => {
      const name = toIdent(cfg<string>(node, "subject", ""), "");
      if (name && name in this.vars) {
        const v = this.vars[name];
        return typeof v === "string" ? v : JSON.stringify(v ?? "");
      }
      return lastText;
    };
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
          const text = subject();
          const hit = rules.find((r) => matches(text, r.operator, r.value));
          const route = hit ? hit.id : "else";
          done(undefined, `Route → ${hit ? hit.label : "Else"}`);
          return { nodeId: id, next: follow(route) };
        }
        case "logic.ifElse": {
          const ok = matches(subject(), cfg(node, "operator", "contains"), cfg(node, "value", ""));
          done(undefined, `Condition was ${ok ? "true" : "false"}`);
          return { nodeId: id, next: follow(ok ? "true" : "false") };
        }
        case "logic.guardrail": {
          const guards = this.g.slot(id, "guardrails").filter((m) => m.type.startsWith("guardrail."));
          const where = cfg<string>(node, "where", "input") === "output" ? "output" : "input";
          let text = subject();
          for (const gNode of guards) {
            const gc = await this.guardrailConfig(gNode);
            const r = await checkGuardrail(text, gc, where);
            if (r.ok) continue;
            if (gc.action === "redact" && r.text !== undefined) {
              text = r.text;
              this.emit({ type: "log", level: "warn", nodeId: id, message: `${gNode.data.label}: redacted text that ${r.reason}.` });
              continue;
            }
            if (gc.action === "error") throw new Error(`${gNode.data.label} blocked the ${where}: ${r.reason}`);
            done(undefined, `Blocked by ${gNode.data.label}: ${r.reason}`);
            return { nodeId: id, next: follow("blocked"), messages: [{ role: "assistant", content: gc.message || "Sorry, I can't help with that request." }], vars: { guardrail_reason: r.reason } };
          }
          done(text === subject() ? undefined : text, `Passed ${guards.length} guardrail${guards.length === 1 ? "" : "s"}`);
          return { nodeId: id, next: follow("pass"), ...(text !== subject() ? { messages: [{ role: where === "input" ? "user" : "assistant", content: text }] } : {}) };
        }
        case "logic.loop": {
          const count = (this.iterations[id] ?? 0) + 1;
          this.iterations[id] = count;
          const max = Number(cfg(node, "maxIterations", 3));
          const stop = count >= max || matches(subject(), cfg(node, "operator", "contains"), cfg(node, "value", ""));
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
            this.lc,
          )) as { route: string };
          const route = byName.get(decision.route);
          done(undefined, `Route → ${route?.label ?? decision.route}`);
          return { nodeId: id, next: route ? follow(route.id) : [] };
        }
        case "logic.approval": {
          done(undefined, "Waiting for a reviewer");
          return { nodeId: id, next: [], interrupt: { question: cfg(node, "question", "Approve?"), content: lastText } };
        }
        case "graph.map": {
          const model = await this.modelFor(node);
          const listName = toIdent(cfg<string>(node, "items", ""), "");
          const raw = listName ? this.vars[listName] : lastText;
          const items: unknown[] = Array.isArray(raw) ? raw : String(raw ?? "").split("\n").map((x) => x.trim()).filter(Boolean);
          const outVar = toIdent(cfg<string>(node, "outputVar", "results"), "results");
          const limit = Math.max(1, Number(node.data.config.maxConcurrency) || items.length || 1);
          const template = cfg<string>(node, "prompt", "{{item}}");
          const results: string[] = new Array(items.length).fill("");
          let next = 0;
          let finished = 0;
          const worker = async () => {
            while (next < items.length) {
              const i = next++;
              const item = items[i];
              const prompt = renderTemplate(template, { input: this.req.input ?? "", last: lastText, vars: { ...this.vars, item: typeof item === "string" ? item : JSON.stringify(item) } });
              this.emit({ type: "step", nodeId: id, name: `item ${i + 1}`, status: "started", source: `item ${i + 1}` });
              const res = await model.invoke([{ role: "user", content: prompt }], this.lc);
              results[i] = typeof res.content === "string" ? res.content : (res.content as { text?: string }[]).map((c) => c.text ?? "").join("");
              this.emitUsage(id, res as AIMessageChunk);
              finished++;
              this.emit({ type: "step", nodeId: id, name: `item ${i + 1}`, status: "completed", source: `item ${i + 1}` });
              this.emit({ type: "log", level: "info", nodeId: id, message: `${node.data.label}: ${finished}/${items.length} done` });
            }
          };
          await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
          done(results.map((r, i) => `${i + 1}. ${r}`).join("\n\n"), `${items.length} item${items.length === 1 ? "" : "s"} processed in parallel`);
          return { nodeId: id, next: follow(), vars: { [outVar]: results } };
        }
        case "graph.subgraph": {
          const childId = cfg<string>(node, "projectId", "");
          const child = this.req.subworkflows?.[childId];
          if (!child) throw new Error("Choose a saved workflow for this step (it may have been deleted).");
          if ((this.req.depth ?? 0) >= 3) throw new Error("Sub-workflows can be nested at most 3 levels deep.");
          const source = child.name;
          let output = "";
          let failure = "";
          await executeWorkflow(
            { ...this.req, workflow: child.workflow, input: lastText, history: [], resume: undefined, replay: undefined, tracing: undefined, depth: (this.req.depth ?? 0) + 1 },
            (e) => {
              switch (e.type) {
                case "token":
                case "reasoning":
                case "tool_start":
                case "tool_end":
                case "tool_args":
                case "usage":
                  this.emit({ ...e, nodeId: id, source: e.source ? `${source} → ${e.source}` : source } as RunEvent);
                  break;
                case "node_start":
                  this.emit({ type: "step", nodeId: id, name: e.label, status: "started", source });
                  break;
                case "node_end":
                  this.emit({ type: "step", nodeId: id, name: "step", status: "completed", source });
                  break;
                case "log":
                  this.emit({ ...e, nodeId: id, message: `${source}: ${e.message}` });
                  break;
                case "done":
                  output = e.output;
                  break;
                case "fatal":
                  failure = e.message;
                  break;
                case "missing_credentials":
                  failure = `${source} needs ${e.missing.map((m) => m.name).join(", ")}.`;
                  break;
                case "interrupt":
                  failure = `${source} paused for a person — pauses inside sub-workflows only work in exported code.`;
                  break;
              }
            },
            this.signal ?? new AbortController().signal,
          );
          if (failure) throw new Error(failure);
          const outVar = toIdent(cfg<string>(node, "outputVar", ""), "");
          done(output, `Ran “${source}”`);
          return outVar ? { nodeId: id, next: follow(), vars: { [outVar]: output } } : { nodeId: id, next: follow(), messages: [{ role: "assistant", content: output, name: toIdent(source) }] };
        }
        case "graph.askHuman": {
          done(undefined, "interrupt() — waiting for resume");
          return { nodeId: id, next: [], interrupt: { question: render(cfg(node, "question", "What should I do next?")), content: node.data.config.showContext === false ? "" : lastText, kind: "question" } };
        }
        case "graph.llm": {
          const model = await this.modelFor(node);
          const send = cfg(node, "send", "conversation");
          const output = cfg(node, "output", "messages");
          const route = !!node.data.config.routeOnTools;
          const msgs: RunMessage[] = [];
          if (cfg<string>(node, "instructions", "").trim()) msgs.push({ role: "system", content: render(cfg(node, "instructions", "")) });
          if (send !== "prompt") msgs.push(...snapshot);
          if (send !== "conversation") msgs.push({ role: "user", content: render(cfg(node, "prompt", "")) });

          if (output === "extract") {
            const fields = (cfg<ParamDef[]>(node, "extract", []) ?? []).filter((f) => f.name);
            const result = (await model.withStructuredOutput(zodFor(fields)).invoke(asLc(msgs), this.lc)) as Record<string, unknown>;
            done(JSON.stringify(result, null, 1), `Extracted ${Object.keys(result).length} field(s)`);
            return { nodeId: id, next: follow(), vars: result };
          }

          const tools = await this.toolsFor(node);
          const bound = tools.length && model.bindTools ? model.bindTools(tools) : model;
          let full: AIMessageChunk | undefined;
          const argCalls = new Map<number, { id: string; name: string }>();
          for await (const chunk of await bound.stream(asLc(msgs), this.lc)) {
            full = full ? full.concat(chunk as AIMessageChunk) : (chunk as AIMessageChunk);
            const t = chunk.text;
            if (t) this.emit({ type: "token", nodeId: id, text: t });
            this.emitChunkExtras(id, chunk as AIMessageChunk, argCalls);
          }
          this.emitUsage(id, full);
          const text = full?.text ?? "";
          const calls = (full?.tool_calls ?? []).map((c) => ({ id: c.id ?? uid("call"), name: c.name, args: (c.args ?? {}) as Record<string, unknown> }));
          const reply: RunMessage = { role: "assistant", content: text, ...(calls.length ? { tool_calls: calls } : {}) };
          const outVar = toIdent(cfg<string>(node, "outputVar", ""), "");
          done(text || (calls.length ? `Requested ${calls.map((c) => c.name).join(", ")}` : ""), calls.length ? `${calls.length} tool call${calls.length === 1 ? "" : "s"} requested` : undefined);
          return {
            nodeId: id,
            next: route ? follow(calls.length ? "tools" : "done") : follow(),
            messages: output === "messages" || route ? [reply] : undefined,
            vars: output === "variable" && outVar ? { [outVar]: text } : undefined,
          };
        }
        case "graph.tools": {
          const tools = (await this.toolsFor(node)).filter((t) => typeof (t as { invoke?: unknown }).invoke === "function");
          const request = [...snapshot].reverse().find((m) => m.role === "assistant");
          const calls = request?.tool_calls ?? [];
          const results = await Promise.all(
            calls.map(async (call) => {
              this.emit({ type: "tool_start", nodeId: id, callId: call.id, name: call.name, args: JSON.stringify(call.args).slice(0, 5000) });
              const t = tools.find((x) => x.name === call.name);
              let content: string;
              let error = false;
              try {
                if (!t) throw new Error(`Tool “${call.name}” isn't connected to ${node.data.label}.`);
                const out = await t.invoke(call.args, this.lc);
                content = typeof out === "string" ? out : JSON.stringify(out);
              } catch (err) {
                content = `Error: ${errorMessage(err)}`;
                error = true;
              }
              this.emit({ type: "tool_end", nodeId: id, callId: call.id, name: call.name, output: content.slice(0, 20_000), error });
              return { role: "tool", content, tool_call_id: call.id, name: call.name } as RunMessage;
            }),
          );
          done(undefined, calls.length ? `Ran ${calls.length} tool call${calls.length === 1 ? "" : "s"}` : "No tool calls to run");
          return { nodeId: id, next: follow(), messages: results };
        }
        case "graph.runTool": {
          const t = this.g.slot(id, "tools")[0];
          if (!t) throw new Error("Connect a tool to Run Tool.");
          const built = (await this.buildTool(t, node))?.[0];
          if (!built) throw new Error(`${t.data.label} isn't available in test runs.`);
          const args = Object.fromEntries(
            (cfg<{ key: string; value: string }[]>(node, "args", []) ?? []).filter((a) => a.key).map((a) => [toIdent(a.key), parseValue(render(a.value))]),
          );
          const callId = uid("call");
          this.emit({ type: "tool_start", nodeId: id, callId, name: built.name, args: JSON.stringify(args).slice(0, 5000) });
          const out = await built.invoke(args as never, this.lc);
          const text = typeof out === "string" ? out : JSON.stringify(out);
          this.emit({ type: "tool_end", nodeId: id, callId, name: built.name, output: text.slice(0, 20_000), error: false });
          const outVar = toIdent(cfg<string>(node, "outputVar", ""), "");
          done(text.slice(0, 20_000));
          return outVar ? { nodeId: id, next: follow(), vars: { [outVar]: text } } : { nodeId: id, next: follow(), messages: [{ role: "assistant", content: text }] };
        }
        case "graph.set": {
          const types = new Map(workflowVariables(this.g.wf).map((v) => [v.name, v.type]));
          const update: Record<string, unknown> = {};
          for (const a of cfg<{ key: string; value: string }[]>(node, "assignments", []) ?? []) {
            const name = toIdent(a.key, "");
            if (name) update[name] = coerce(render(a.value), types.get(name) ?? "text");
          }
          done(Object.entries(update).map(([k, v]) => `${k} = ${typeof v === "string" ? v : JSON.stringify(v)}`).join("\n"));
          return { nodeId: id, next: follow(), vars: update };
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
          let synthFull: AIMessageChunk | undefined;
          for await (const chunk of await model.stream(
            asLc([
              { role: "system", content: cfg(node, "synthesisPrompt", "") },
              ...snapshot,
              { role: "user", content: findings.map((f) => `## ${f.name}\n${f.text}`).join("\n\n") },
            ]),
            this.lc,
          )) {
            const t = chunk.text;
            if (t) {
              text += t;
              this.emit({ type: "token", nodeId: id, text: t });
            }
            this.emitChunkExtras(id, chunk as AIMessageChunk, new Map());
            synthFull = synthFull ? synthFull.concat(chunk as AIMessageChunk) : (chunk as AIMessageChunk);
          }
          this.emitUsage(id, synthFull);
          done(text, `${members.length} agents, ${sequential ? "sequential" : "parallel"}`);
          return { nodeId: id, next: follow(), messages: [{ role: "assistant", content: text }] };
        }
        default:
          if (isAgentType(node.type)) {
            let text: string;
            try {
              text = await this.runAgent(node, snapshot, id);
            } catch (err) {
              if (!(err instanceof AgentPause)) throw err;
              const actions = err.actions;
              done(undefined, "Waiting for approval");
              return {
                nodeId: id,
                next: [],
                interrupt: {
                  question: actions.length === 1 ? `Approve the ${actions[0].name} tool call?` : `Approve ${actions.length} tool calls?`,
                  content: actions.map((a) => `${a.name}(${JSON.stringify(a.args ?? {}, null, 2)})`).join("\n\n"),
                },
                agentPause: { threadId: err.threadId, count: actions.length },
              };
            }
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
    const longTerm = this.g.slot(node.id, "memory").find((m) => m.type === "memory.longTerm");
    if (longTerm) out.push(...(memoryTools(cfg(longTerm, "namespace", "memories") || "memories") as unknown as StructuredTool[]));
    return out;
  }

  /** In-memory workspace for File System tools during a test run. */
  private workspace = new Map<string, string>();
  private workspaceNoted = false;

  /** Long-term memory store, seeded from the browser and returned when the run ends. */
  private memoryStore?: InMemoryStore;
  private async memoryStoreFor(node: WorkflowNode) {
    const uses = (n: WorkflowNode) => this.g.slot(n.id, "memory").some((m) => m.type === "memory.longTerm");
    // A DeepAgent's sub-agents run inside it, so they share its store.
    const subs = node.type === "agent.deep" ? this.g.slot(node.id, "agents") : [];
    if (!uses(node) && !subs.some(uses)) return undefined;
    if (!this.memoryStore) {
      this.memoryStore = new InMemoryStore();
      for (const item of (this.req.memory ?? []).slice(0, 2000)) await this.memoryStore.put(item.namespace, item.key, item.value);
    }
    return this.memoryStore;
  }

  /** Every item in the long-term memory store, to keep in the browser. */
  async memorySnapshot() {
    if (!this.memoryStore) return undefined;
    const out: { namespace: string[]; key: string; value: Record<string, unknown> }[] = [];
    for (const ns of await this.memoryStore.listNamespaces({ limit: 1000 })) {
      for (const item of await this.memoryStore.search(ns, { limit: 1000 })) out.push({ namespace: item.namespace, key: item.key, value: item.value });
    }
    return out;
  }

  private async buildTool(t: WorkflowNode, owner: WorkflowNode): Promise<StructuredTool[] | null> {
    const name = toIdent(cfg(t, "name", t.data.label));
    const description = cfg(t, "description", "");
    const ownerId = owner.id;
    switch (t.type) {
      case "tool.files": {
        // Test runs use a private in-memory workspace; exported code uses the real folder.
        const files = this.workspace;
        const clean = (p: string) => p.replace(/^\.?\/+/, "").replace(/\/+$/, "");
        const list: StructuredTool[] = [
          tool(async ({ file }: { file: string }) => files.get(clean(file)) ?? `File not found: ${file}`, {
            name: "read_file",
            description: "Read a text file from the workspace.",
            schema: z.object({ file: z.string().describe("Relative path") }),
          }) as unknown as StructuredTool,
          tool(
            async ({ dir }: { dir?: string }) => {
              const prefix = dir ? `${clean(dir)}/` : "";
              const names = new Set([...files.keys()].filter((f) => f.startsWith(prefix)).map((f) => (f.slice(prefix.length).includes("/") ? f.slice(prefix.length).split("/")[0] + "/" : f.slice(prefix.length))));
              return [...names].join("\n") || "(empty)";
            },
            { name: "list_files", description: "List files in a workspace directory.", schema: z.object({ dir: z.string().optional() }) },
          ) as unknown as StructuredTool,
        ];
        if (t.data.config.allowWrite !== false) {
          list.push(
            tool(
              async ({ file, content }: { file: string; content: string }) => {
                if (files.size >= 200 && !files.has(clean(file))) return "The test workspace is full (200 files).";
                files.set(clean(file), content.slice(0, 200_000));
                return `Wrote ${content.length} characters to ${file}`;
              },
              { name: "write_file", description: "Create or overwrite a text file in the workspace.", schema: z.object({ file: z.string(), content: z.string() }) },
            ) as unknown as StructuredTool,
          );
        }
        if (!this.workspaceNoted) {
          this.workspaceNoted = true;
          this.emit({ type: "log", level: "info", nodeId: ownerId, message: `${t.data.label}: test runs use a private in-memory workspace; exported code reads and writes ${cfg(t, "rootDir", "./workspace")}.` });
        }
        return list;
      }
      case "tool.database": {
        const connEnv = cfg(t, "connectionEnv", "DATABASE_URL");
        const conn = this.req.credentials[connEnv];
        if (!conn) throw new Error(`${t.data.label} needs ${connEnv}.`);
        await assertPublicDatabase(conn);
        const readOnly = t.data.config.readOnly !== false;
        const rowLimit = Number(cfg(t, "rowLimit", 100)) || 100;
        const { Client } = await import("pg");
        return [
          tool(
            async ({ sql }: { sql: string }) => {
              const client = new Client({ connectionString: conn, statement_timeout: 15_000, connectionTimeoutMillis: 10_000 });
              await client.connect();
              try {
                if (readOnly) await client.query("BEGIN READ ONLY");
                const result = await client.query(sql);
                if (readOnly) await client.query("ROLLBACK");
                return JSON.stringify(result.rows.slice(0, rowLimit));
              } catch (err) {
                if (readOnly) await client.query("ROLLBACK").catch(() => {});
                return `SQL error: ${err instanceof Error ? err.message : String(err)}`;
              } finally {
                await client.end().catch(() => {});
              }
            },
            { name, description, schema: z.object({ sql: z.string().describe("A single PostgreSQL statement") }) },
          ) as unknown as StructuredTool,
        ];
      }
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
      case "tool.composio": {
        const apiKey = this.req.credentials.COMPOSIO_API_KEY;
        if (!apiKey) throw new Error(`${t.data.label} needs COMPOSIO_API_KEY.`);
        const kits = (cfg<string[]>(t, "toolkits", []) ?? []).map((k) => k.trim().toLowerCase()).filter(Boolean);
        // Loaded on demand: only workflows with app integrations need it.
        const [{ Composio }, { LangchainProvider }] = await Promise.all([import("@composio/core"), import("@composio/langchain")]);
        const client = new Composio({ apiKey, provider: new LangchainProvider() });
        const session = await client.create(cfg(t, "userId", "default") || "default", kits.length ? { toolkits: kits } : undefined);
        const list = (await session.tools()) as unknown as StructuredTool[];
        this.emit({ type: "log", level: "info", nodeId: ownerId, message: `Composio: ${list.length} tool(s)${kits.length ? ` for ${kits.join(", ")}` : ""}. Apps that aren't connected yet return a sign-in link.` });
        return list;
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
          // Self-hosted search must be reachable from the internet in test runs.
          if (spec.id === "searxng") assertPublicUrl(this.req.credentials.SEARXNG_API_BASE ?? "");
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

  /** Instructions plus context from connected MCP resources and prompts. */
  private async instructionsFor(node: WorkflowNode) {
    let prompt = this.promptFor(node);
    for (const ctx of this.g.slot(node.id, "skills").filter((n) => n.type === "mcp.resource" || n.type === "mcp.prompt")) {
      const server = this.g.slot(ctx.id, "server")[0];
      if (!server) continue;
      await this.mcpToolsFrom(server, ["__init_only__"]);
      const client = await this.mcp?.getClient(this.serverName(server));
      if (!client) throw new Error(`${ctx.data.label}: MCP server ${server.data.label} isn't connected.`);
      let text = "";
      if (ctx.type === "mcp.resource") {
        const res = await client.readResource({ uri: cfg(ctx, "uri", "") });
        text = res.contents.map((c) => ("text" in c ? String(c.text) : "")).join("\n");
      } else {
        const args = Object.fromEntries((cfg<KeyValue[]>(ctx, "arguments", []) ?? []).filter((a) => a.key).map((a) => [a.key, a.value]));
        const res = await client.getPrompt({ name: cfg(ctx, "promptName", ""), arguments: args });
        text = res.messages.map((m) => (m.content.type === "text" ? m.content.text : "")).filter(Boolean).join("\n\n");
      }
      prompt += `\n\n## ${ctx.data.label}\n${text.slice(0, 50_000)}`;
    }
    return prompt;
  }

  private promptFor(node: WorkflowNode) {
    let prompt = cfg(node, "systemPrompt", "");
    for (const s of this.g.slot(node.id, "skills")) {
      if (s.type === "skill.add") prompt += `\n\n## Skill: ${cfg(s, "name", "")}\nUse when: ${cfg(s, "description", "")}\n\n${cfg(s, "instructions", "")}`;
    }
    return prompt;
  }

  /** Settings of one guardrail component, with its judge model when it has one. */
  private async guardrailConfig(n: WorkflowNode): Promise<GuardrailConfig> {
    const c = n.data.config;
    return {
      name: n.data.label,
      kind: n.type.slice("guardrail.".length) as GuardrailConfig["kind"],
      checkInput: c.checkInput !== false,
      checkOutput: !!c.checkOutput,
      action: (c.action as GuardrailConfig["action"]) || "block",
      message: String(c.message ?? ""),
      words: (c.words as string[]) ?? [],
      patterns: (c.patterns as string[]) ?? [],
      maxChars: Number(c.maxChars) || 4000,
      policy: String(c.policy ?? ""),
      model: n.type === "guardrail.llm" && this.g.slot(n.id, "model").length ? ((await this.modelFor(n)) as unknown as BaseChatModel) : undefined,
    };
  }

  /** Middleware instances for an agent, mirroring the exported code. */
  private async middlewareFor(node: WorkflowNode): Promise<unknown[]> {
    const out: unknown[] = [];
    const num = (v: unknown) => (v === "" || v === undefined || v === null ? undefined : Number(v));
    const clean = <T extends Record<string, unknown>>(o: T) => Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined && v !== "")) as T;
    const say = (message: string) => this.emit({ type: "log", level: "info", nodeId: node.id, message });
    const callLimit = Number(node.data.config.toolCallLimit ?? 0);
    if (node.type === "agent.toolCalling" && callLimit > 0) out.push(toolCallLimitMiddleware({ runLimit: callLimit }));
    const st = this.g.slot(node.id, "memory").find((m) => m.type === "memory.shortTerm");
    if (st) {
      const model = this.g.slot(st.id, "model").length ? await this.modelFor(st) : await this.modelFor(node);
      out.push(summarizationMiddleware({ model, trigger: { tokens: Number(cfg(st, "triggerTokens", 4000)) }, keep: { messages: Number(cfg(st, "keepMessages", 20)) } }));
    }
    for (const mw of this.g.slot(node.id, "middleware")) {
      const c = mw.data.config;
      const exit = (c.exitBehavior as "end" | "error" | undefined) || "end";
      if (mw.type.startsWith("guardrail.")) {
        const gc = await this.guardrailConfig(mw);
        out.push(guardrailMiddleware(gc, (where, reason) => this.emit({ type: "log", level: "warn", nodeId: node.id, message: `${mw.data.label} tripped on the ${where}: ${reason}` })));
        continue;
      }
      switch (mw.type) {
        case "middleware.humanInTheLoop": {
          // Approvals pause the run; DeepAgents take them as interruptOn instead.
          if (!this.isFlowAgent(node)) say(`${mw.data.label}: approvals on sub-agents only pause in exported code; this test run executes those tools directly.`);
          else if (node.type !== "agent.deep") out.push(humanInTheLoopMiddleware({ interruptOn: this.approvalsFor(node) }));
          break;
        }
        case "middleware.custom":
          say(`${mw.data.label}: custom code runs in exported code only and was skipped.`);
          break;
        case "middleware.pii":
          out.push(piiMiddleware(String(c.piiType || "email") as never, clean({ strategy: (c.strategy || "redact") as never, applyToInput: !!c.applyToInput, applyToOutput: !!c.applyToOutput, applyToToolResults: !!c.applyToToolResults })));
          break;
        case "middleware.moderation": {
          const apiKey = this.req.credentials.OPENAI_API_KEY;
          if (!apiKey) throw new Error(`${mw.data.label} needs OPENAI_API_KEY.`);
          out.push(openAIModerationMiddleware({ model: new ChatOpenAI({ model: "gpt-5.4-mini", apiKey }), checkInput: !!c.checkInput, checkOutput: !!c.checkOutput, checkToolResults: !!c.checkToolResults, exitBehavior: (c.exitBehavior || "end") as never }));
          break;
        }
        case "middleware.rateLimit":
          out.push(rateLimitMiddleware(Math.max(1, Number(c.perMinute) || 30)));
          break;
        case "middleware.modelCallLimit":
          out.push(modelCallLimitMiddleware(clean({ runLimit: num(c.runLimit), threadLimit: num(c.threadLimit), exitBehavior: exit })));
          break;
        case "middleware.toolCallLimit":
          out.push(toolCallLimitMiddleware(clean({ toolName: (c.toolName as string) || undefined, runLimit: num(c.runLimit), threadLimit: num(c.threadLimit), exitBehavior: exit as never })));
          break;
        case "middleware.contextEditing":
          out.push(contextEditingMiddleware({ edits: [new ClearToolUsesEdit({ trigger: { tokens: num(c.triggerTokens) ?? 100000 }, keep: { messages: num(c.keep) ?? 3 } })] }));
          break;
        case "middleware.toolRetry":
        case "middleware.modelRetry": {
          const opts = clean({ maxRetries: num(c.maxRetries), initialDelayMs: num(c.initialDelayMs), backoffFactor: num(c.backoffFactor) });
          out.push(mw.type === "middleware.toolRetry" ? toolRetryMiddleware(opts) : modelRetryMiddleware(opts));
          break;
        }
        case "middleware.modelFallback": {
          const backups = [];
          for (const m of this.g.slot(mw.id, "models")) {
            const cached = this.models.get(m.id) ?? (await buildModel(m, this.req.credentials));
            this.models.set(m.id, cached);
            backups.push(cached);
          }
          if (backups.length) out.push(modelFallbackMiddleware(...(backups as [ChatModel])));
          break;
        }
        case "middleware.todoList":
          out.push(todoListMiddleware());
          break;
        case "middleware.toolSelector": {
          const always = ((c.alwaysInclude as string[]) ?? []).filter(Boolean);
          const model = this.g.slot(mw.id, "model").length ? await this.modelFor(mw) : undefined;
          out.push(llmToolSelectorMiddleware(clean({ maxTools: num(c.maxTools), alwaysInclude: always.length ? always : undefined, model })));
          break;
        }
        case "middleware.anthropicCache":
          if (this.providerOf(node) === "anthropic") out.push(anthropicPromptCachingMiddleware());
          else say(`${mw.data.label} only applies to Anthropic models and was skipped.`);
          break;
      }
    }
    return out;
  }

  /** Zod schema for an agent's structured output, if it declares one. */
  private responseFormatFor(node: WorkflowNode) {
    const params = ((node.data.config.structured as ParamDef[]) ?? []).filter((p) => p.name);
    return params.length ? zodFor(params) : undefined;
  }

  private async buildAgent(node: WorkflowNode) {
    const cached = this.agents.get(node.id);
    if (cached) return cached;
    const model = await this.modelFor(node);
    const tools = await this.toolsFor(node);
    const name = toIdent(cfg(node, "name", node.data.label));
    const middleware = (await this.middlewareFor(node)) as never[];
    const responseFormat = this.responseFormatFor(node) as never;
    const store = await this.memoryStoreFor(node);
    const approvals = this.isFlowAgent(node) ? this.approvalsFor(node) : {};
    const needsApproval = Object.keys(approvals).length > 0;
    const extra = {
      middleware,
      ...(responseFormat ? { responseFormat } : {}),
      ...(store ? { store } : {}),
      // A checkpointer lets the agent pause for approval and resume from the same point.
      ...(needsApproval ? { checkpointer: this.agentSaver() } : {}),
      ...(needsApproval && node.type === "agent.deep" ? { interruptOn: approvals } : {}),
    };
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
      agent = createAgent({ name, model, tools, systemPrompt: await this.instructionsFor(node), ...extra });
    } else if (node.type === "agent.deep") {
      const subs = this.g.slot(node.id, "agents").filter((s) => s.type === "agent.sub");
      const subagents = [];
      for (const s of subs) {
        subagents.push({
          name: cfg(s, "name", s.data.label),
          description: cfg(s, "description", ""),
          systemPrompt: await this.instructionsFor(s),
          tools: await this.toolsFor(s),
          ...(this.g.slot(s.id, "model").length ? { model: await this.modelFor(s) } : {}),
          middleware: (await this.middlewareFor(s)) as never[],
        });
      }
      const backendKind = cfg(node, "backend", "state");
      if (backendKind !== "state") {
        this.emit({ type: "log", level: "info", nodeId: node.id, message: "Test runs use an in-memory filesystem; the exported agent uses the backend you chose." });
      }
      // Loaded on demand: deepagents pulls in a large dependency tree.
      const { createDeepAgent } = await import("deepagents");
      agent = createDeepAgent({ name, model, tools, systemPrompt: await this.instructionsFor(node), subagents, ...extra });
    } else {
      agent = createAgent({ name, model, tools, systemPrompt: await this.instructionsFor(node), ...extra });
    }
    const wrapped = agent as unknown as { invoke: (input: { messages: RunMessage[] }, config?: Record<string, unknown>) => Promise<{ messages: unknown[] }> };
    this.agents.set(node.id, wrapped);
    return wrapped;
  }

  /** Reasoning and tool-call argument deltas from a raw model chunk. */
  private emitChunkExtras(nodeId: string, chunk: AIMessageChunk, calls: Map<number, { id: string; name: string }>) {
    if (Array.isArray(chunk.content)) {
      for (const block of chunk.content as { type?: string; reasoning?: string; thinking?: string }[]) {
        const text = block?.type === "reasoning" ? block.reasoning : block?.type === "thinking" ? block.thinking : undefined;
        if (text) this.emit({ type: "reasoning", nodeId, text });
      }
    }
    for (const c of chunk.tool_call_chunks ?? []) {
      const index = c.index ?? 0;
      if (c.id || c.name) calls.set(index, { id: c.id ?? `${nodeId}-${index}`, name: c.name ?? calls.get(index)?.name ?? "tool" });
      const call = calls.get(index);
      if (call && c.args) this.emit({ type: "tool_args", nodeId, callId: call.id, name: call.name, delta: c.args });
    }
  }

  private emitUsage(nodeId: string, full?: AIMessageChunk) {
    const u = full?.usage_metadata;
    if (u) this.emit({ type: "usage", nodeId, input: u.input_tokens ?? 0, output: u.output_tokens ?? 0, total: u.total_tokens ?? 0 });
  }

  /** Checkpointer for agents with tool approvals (restored when resuming). */
  private saver?: MemorySaver;
  private pendingResume?: { nodeId: string; decision: "approved" | "rejected"; threadId: string; count: number };
  private agentSaver() {
    if (!this.saver) this.saver = restoreSaver();
    return this.saver;
  }

  /** Agents on the canvas flow (not sub-agents), which can pause the run. */
  private isFlowAgent(node: WorkflowNode) {
    return this.g.wf.edges.some((e) => e.target === node.id && e.targetHandle === "in");
  }

  /** Tools that need approval, from Human Approval middleware on the agent. */
  private approvalsFor(node: WorkflowNode) {
    const out: Record<string, { allowedDecisions: ("approve" | "edit" | "reject")[] }> = {};
    for (const m of this.g.slot(node.id, "middleware").filter((x) => x.type === "middleware.humanInTheLoop")) {
      const decisions: ("approve" | "edit" | "reject")[] = ["approve", ...(m.data.config.allowEdit ? (["edit"] as const) : []), ...(m.data.config.allowReject !== false ? (["reject"] as const) : [])];
      for (const t of ((m.data.config.tools as string[]) ?? []).filter(Boolean)) out[t] = { allowedDecisions: decisions };
    }
    return out;
  }

  async runAgent(node: WorkflowNode, input: RunMessage[], reportTo: string): Promise<string> {
    const agent = await this.buildAgent(node);
    const pausable = this.isFlowAgent(node) && Object.keys(this.approvalsFor(node)).length > 0;
    const resume = this.pendingResume?.nodeId === node.id ? this.pendingResume : undefined;
    if (resume) this.pendingResume = undefined;
    const threadId = resume?.threadId ?? uid("thread");
    let paused: { actionRequests?: { name: string; args?: unknown }[] } | undefined;
    // Sub-agents with memory see their earlier delegations from this run.
    const remembers =
      node.type === "agent.sub" && this.g.slot(node.id, "memory").some((m) => ["memory.conversation", "memory.checkpoint", "memory.persistent", "memory.shortTerm"].includes(m.type));
    const prior = remembers ? (this.subHistory.get(node.id) ?? []) : [];
    const messages = asLc([...prior, ...input]) as unknown as RunMessage[];
    const recursion = node.type === "agent.react" ? Number(cfg(node, "maxIterations", 12)) * 2 + 1 : 50;
    // Sub-agents stream into their parent's node, labelled with their name.
    const own = node.id === reportTo ? undefined : String(cfg(node, "name", node.data.label));
    const src = (inner?: string) => (inner ? (own ? `${own} › ${inner}` : inner) : own);
    const runInput = resume
      ? new Command({
          resume: {
            decisions: Array.from({ length: resume.count }, () =>
              resume.decision === "approved" ? { type: "approve" } : { type: "reject", message: "The reviewer rejected this action. Do not retry it; tell the user instead." },
            ),
          },
        })
      : { messages };
    const runConfig = { recursionLimit: recursion, ...this.lc, ...(pausable ? { configurable: { thread_id: threadId } } : {}) };
    return streamAgent(agent as unknown as StreamableAgent, runInput, runConfig, {
      onInterrupt: (value) => {
        paused = value as typeof paused;
      },
      onToken: (text, a) => this.emit({ type: "token", nodeId: reportTo, text, source: src(a) }),
      onReasoning: (text, a) => this.emit({ type: "reasoning", nodeId: reportTo, text, source: src(a) }),
      onToolArgs: (c, a) => this.emit({ type: "tool_args", nodeId: reportTo, callId: c.id, name: c.name, delta: c.delta, source: src(a) }),
      onToolStart: (c, a) => this.emit({ type: "tool_start", nodeId: reportTo, callId: c.id, name: c.name, args: c.args.slice(0, 5000), source: src(a) }),
      onToolEnd: (r, a) => this.emit({ type: "tool_end", nodeId: reportTo, callId: r.id, name: r.name, output: r.output, error: r.error, source: src(a) }),
      onUsage: (u, a) => this.emit({ type: "usage", nodeId: reportTo, ...u, source: src(a) }),
      onStep: (s, a) => this.emit({ type: "step", nodeId: reportTo, name: s.name, status: s.status, source: src(a) }),
      onCustom: (data, a) => this.emit({ type: "custom", nodeId: reportTo, data, source: src(a) }),
      onStructured: (value) => {
        // Structured fields become workflow variables, like the exported graph.
        this.applyVars(Object.fromEntries(Object.entries(value).map(([k, val]) => [toIdent(k), val])));
        this.emit({ type: "log", level: "info", nodeId: reportTo, message: `Structured output: ${JSON.stringify(value).slice(0, 400)}` });
      },
    }).then((answer) => {
      if (paused) throw new AgentPause((paused.actionRequests ?? []).map((a) => ({ name: a.name, args: a.args })), threadId);
      if (remembers) this.subHistory.set(node.id, [...prior, ...input.filter((m) => m.role === "user"), { role: "assistant", content: answer }]);
      return answer;
    });
  }
}

// ───────────── helpers
class StepError extends Error {}

/** Test runs may only reach databases on public hosts (e.g. Neon, Supabase, RDS with a public endpoint). */
async function assertPublicDatabase(conn: string) {
  let host: string;
  try {
    host = new URL(conn).hostname;
  } catch {
    throw new Error("Invalid database connection string.");
  }
  assertPublicUrl(`https://${host}`);
  if (process.env.AGENTSKIT_ALLOW_LOCAL_URLS === "1") return;
  const { lookup } = await import("node:dns/promises");
  for (const { address } of await lookup(host, { all: true })) assertPublicUrl(`https://${address.includes(":") ? `[${address}]` : address}`);
}

/** An agent stopped to ask a person to approve tool calls. */
class AgentPause extends Error {
  constructor(
    readonly actions: { name: string; args?: unknown }[],
    readonly threadId: string,
  ) {
    super("Waiting for approval");
  }
}

function asLc(msgs: RunMessage[]) {
  return msgs.map((m) =>
    m.role === "tool"
      ? { role: "tool", content: m.content, tool_call_id: m.tool_call_id, name: m.name }
      : m.tool_calls?.length
        ? { role: "assistant", content: m.content, tool_calls: m.tool_calls }
        : { role: m.role, content: m.content },
  ) as unknown as Parameters<ChatModel["invoke"]>[0];
}

function parseValue(text: string): unknown {
  try {
    return JSON.parse(text);
  } catch {
    return text;
  }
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
    case "gte":
      return Number(t) >= Number(v);
    case "lte":
      return Number(t) <= Number(v);
    case "gt":
      return Number(t) > Number(v);
    case "lt":
      return Number(t) < Number(v);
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

