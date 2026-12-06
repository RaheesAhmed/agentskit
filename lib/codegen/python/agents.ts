// Python export — agents, middleware and sub-agents.

import { cfg } from "../../workflow/graph";
import { isAgentType } from "../../workflow/registry";
import type { ParamDef, WorkflowNode } from "../../workflow/types";
import type { GeneratedFile } from "../generate";
import {
  addDep,
  guardConfigPy,
  indent,
  modelOf,
  pydanticClass,
  py,
  pyName,
  pylit,
  PyImports,
  type PyCtx,
} from "./base";
import { toolRefsPy } from "./sections-tools";

export interface AgentsResult {
  file?: GeneratedFile;
  agentNodes: WorkflowNode[];
  subAgentNodes: WorkflowNode[];
  subNeedsInstance: WorkflowNode[];
  singleAgent?: WorkflowNode;
}

export function buildAgents(ctx: PyCtx, memory: { checkpointer: boolean; store: boolean }): AgentsResult {
  const imports = new PyImports();
  const lines: string[] = [];
  const schemas: string[] = [];
  const subAgentNodes = ctx.nodes.filter((n) => n.type === "agent.sub");
  const agentNodes = ctx.nodes.filter((n) => isAgentType(n.type));
  const noteModels = () => (ctx.needs.models = true);
  const noteRefs = (refs: string[]) => {
    if (refs.some((r) => r.includes("tools."))) ctx.needs.tools = true;
    if (refs.some((r) => r.includes("mcp."))) ctx.needs.mcp = true;
    if (refs.some((r) => r.includes("memory_tools("))) {
      ctx.needs.memory = true;
      imports.from("src.helpers", "memory_tools");
    }
  };
  const usesStore = (n: WorkflowNode) => ctx.g.slot(n.id, "memory").some((m) => m.type === "memory.longTerm");
  const subParentModel = (s: WorkflowNode) => modelOf(ctx, s) ?? (ctx.g.consumers(s.id)[0] ? modelOf(ctx, ctx.g.consumers(s.id)[0]) : undefined);
  const subNeedsInstance = subAgentNodes.filter((s) => ctx.g.consumers(s.id).some((c) => c.type !== "agent.deep"));
  const subRemembers = (s: WorkflowNode) =>
    ctx.g.slot(s.id, "memory").some((m) => ["memory.conversation", "memory.checkpoint", "memory.persistent", "memory.shortTerm"].includes(m.type));
  let missingWarned = false;
  const modelOrWarn = (n: WorkflowNode, expr?: string) => {
    if (expr) return expr;
    if (!missingWarned) {
      ctx.warnings.push("Some agents have no model connected; a placeholder OpenAI model was used — connect one on the canvas.");
      missingWarned = true;
    }
    return `"openai:gpt-5.5"`;
  };

  const promptOf = (n: WorkflowNode, o: { inlineSkills: boolean }) => {
    const base = String(cfg(n, "systemPrompt", "") ?? "");
    const extras: string[] = [];
    const context: string[] = [];
    for (const s of ctx.g.slot(n.id, "skills")) {
      if (s.type === "skill.add" && o.inlineSkills) {
        extras.push(`\n\n## Skill: ${cfg(s, "name", "")}\nUse when: ${cfg(s, "description", "")}\n\n${cfg(s, "instructions", "")}`);
      } else if ((s.type === "mcp.resource" || s.type === "mcp.prompt") && ctx.mcpContextNodes.has(s.id)) {
        ctx.needs.mcpContext = true;
        context.push(py(s.id));
      }
    }
    const literal = py(base + extras.join(""));
    return context.length ? `${literal} + mcp.mcp_context(\n        ${context.join(",\n        ")},\n    )` : literal;
  };

  const guardJudge = (mw: WorkflowNode) => {
    const judge = mw.type === "guardrail.llm" ? modelOf(ctx, mw) : undefined;
    if (judge) noteModels();
    return judge;
  };

  const middlewareExpr = (mw: WorkflowNode, owner: WorkflowNode): string | null => {
    const c = mw.data.config;
    const n = (v: unknown) => (v === "" || v === undefined || v === null ? undefined : Number(v));
    if (mw.type.startsWith("guardrail.")) {
      imports.from("src.guardrails", "guardrail_middleware");
      return `guardrail_middleware(${guardConfigPy(mw, guardJudge(mw))})`;
    }
    switch (mw.type) {
      case "middleware.humanInTheLoop": {
        if (owner.type === "agent.deep") return null;
        imports.from("langchain.agents.middleware", "HumanInTheLoopMiddleware");
        const decisions = ["approve", c.allowEdit ? "edit" : "", c.allowReject !== false ? "reject" : ""].filter(Boolean);
        const tools = ((c.tools as string[]) ?? []).filter(Boolean);
        return `HumanInTheLoopMiddleware(interrupt_on={${tools.map((t) => `${py(t)}: {"allowed_decisions": ${pylit(decisions)}}`).join(", ")}})`;
      }
      case "middleware.pii": {
        imports.from("langchain.agents.middleware", "PIIMiddleware");
        const opts = [
          `strategy=${py(c.strategy || "redact")}`,
          `apply_to_input=${!!c.applyToInput}`,
          `apply_to_output=${!!c.applyToOutput}`,
          `apply_to_tool_results=${!!c.applyToToolResults}`,
        ];
        return `PIIMiddleware(${py(c.piiType || "email")}, ${opts.join(", ")})`;
      }
      case "middleware.moderation":
        ctx.env.set("OPENAI_API_KEY", "OpenAI API key (moderation)");
        addDep(ctx, "langchain-openai");
        imports.from("langchain_openai.middleware", "OpenAIModerationMiddleware");
        return `OpenAIModerationMiddleware(model="gpt-5.4-mini", check_input=${!!c.checkInput}, check_output=${!!c.checkOutput}, check_tool_results=${!!c.checkToolResults}, exit_behavior=${py(c.exitBehavior || "end")})`;
      case "middleware.rateLimit":
        imports.from("src.helpers", "rate_limit_middleware");
        return `rate_limit_middleware(${Math.max(1, Number(c.perMinute) || 30)})`;
      case "middleware.modelCallLimit": {
        imports.from("langchain.agents.middleware", "ModelCallLimitMiddleware");
        const opts = [
          n(c.runLimit) !== undefined ? `run_limit=${n(c.runLimit)}` : "",
          n(c.threadLimit) !== undefined ? `thread_limit=${n(c.threadLimit)}` : "",
          `exit_behavior=${py(c.exitBehavior || "end")}`,
        ].filter(Boolean);
        return `ModelCallLimitMiddleware(${opts.join(", ")})`;
      }
      case "middleware.toolCallLimit": {
        imports.from("langchain.agents.middleware", "ToolCallLimitMiddleware");
        const opts = [
          c.toolName ? `tool_name=${py(c.toolName)}` : "",
          n(c.runLimit) !== undefined ? `run_limit=${n(c.runLimit)}` : "",
          n(c.threadLimit) !== undefined ? `thread_limit=${n(c.threadLimit)}` : "",
          `exit_behavior=${py(c.exitBehavior || "end")}`,
        ].filter(Boolean);
        return `ToolCallLimitMiddleware(${opts.join(", ")})`;
      }
      case "middleware.contextEditing":
        imports.from("langchain.agents.middleware", "ContextEditingMiddleware");
        imports.from("langchain.agents.middleware", "ClearToolUsesEdit");
        return `ContextEditingMiddleware(edits=[ClearToolUsesEdit(trigger=("tokens", ${n(c.triggerTokens) ?? 100000}), keep=("messages", ${n(c.keep) ?? 3}))])`;
      case "middleware.toolRetry":
      case "middleware.modelRetry": {
        const cls = mw.type === "middleware.toolRetry" ? "ToolRetryMiddleware" : "ModelRetryMiddleware";
        imports.from("langchain.agents.middleware", cls);
        const opts = [
          n(c.maxRetries) !== undefined ? `max_retries=${n(c.maxRetries)}` : "",
          n(c.initialDelayMs) !== undefined ? `initial_delay=${(Number(n(c.initialDelayMs)) / 1000).toFixed(3)}` : "",
          n(c.backoffFactor) !== undefined ? `backoff_factor=${n(c.backoffFactor)}` : "",
        ].filter(Boolean);
        return `${cls}(${opts.join(", ")})`;
      }
      case "middleware.modelFallback": {
        imports.from("langchain.agents.middleware", "ModelFallbackMiddleware");
        const backups = ctx.g.slot(mw.id, "models").map((m) => `models.${ctx.v(m, "_model")}`);
        if (backups.length) noteModels();
        return `ModelFallbackMiddleware(${backups.join(", ")})`;
      }
      case "middleware.todoList":
        imports.from("langchain.agents.middleware", "TodoListMiddleware");
        return "TodoListMiddleware()";
      case "middleware.toolSelector": {
        imports.from("langchain.agents.middleware", "LLMToolSelectorMiddleware");
        const picker = modelOf(ctx, mw);
        if (picker) noteModels();
        const opts = [
          n(c.maxTools) !== undefined ? `max_tools=${n(c.maxTools)}` : "",
          ((c.alwaysInclude as string[]) ?? []).filter(Boolean).length ? `always_include=${pylit(((c.alwaysInclude as string[]) ?? []).filter(Boolean))}` : "",
          picker ? `model=${picker}` : "",
        ].filter(Boolean);
        return `LLMToolSelectorMiddleware(${opts.join(", ")})`;
      }
      case "middleware.anthropicCache":
        addDep(ctx, "langchain-anthropic");
        imports.from("langchain_anthropic.middleware", "AnthropicPromptCachingMiddleware");
        return "AnthropicPromptCachingMiddleware()";
      case "middleware.bedrockCache":
        ctx.warnings.push(`${mw.data.label}: Bedrock prompt caching is available in JavaScript exports only.`);
        return null;
      case "middleware.toolError": {
        imports.from("langchain.agents.middleware", "ToolErrorMiddleware");
        const tools = ((c.tools as string[]) ?? []).filter(Boolean);
        const handler = `lambda exc, request: f"\`{request.tool_call['name']}\` failed with {type(exc).__name__}. Fix the input and retry."`;
        return `ToolErrorMiddleware(on_error=${handler}${tools.length ? `, tools=${pylit(tools)}` : ""})`;
      }
      case "middleware.modelRefusal":
        imports.from("langchain.agents.middleware", "ModelRefusalMiddleware");
        return "ModelRefusalMiddleware()";
      case "middleware.summarization": {
        imports.from("langchain.agents.middleware", "SummarizationMiddleware");
        const model = modelOf(ctx, mw) ?? modelOf(ctx, owner);
        if (!model) ctx.warnings.push(`${mw.data.label}: connect a model for writing summaries.`);
        noteModels();
        return `SummarizationMiddleware(model=${model ?? '"openai:gpt-5.4-mini"'}, trigger=("tokens", ${n(c.triggerTokens) ?? 4000}), keep=("messages", ${n(c.keepMessages) ?? 20}))`;
      }
      case "middleware.providerToolSearch": {
        imports.from("langchain.agents.middleware", "ProviderToolSearchMiddleware");
        const tools = ((c.tools as string[]) ?? []).filter(Boolean);
        return `ProviderToolSearchMiddleware(${tools.length ? `searchable_tools=${pylit(tools)}` : ""})`;
      }
      case "middleware.toolEmulator": {
        imports.from("langchain.agents.middleware", "LLMToolEmulator");
        const model = modelOf(ctx, mw);
        if (model) noteModels();
        const tools = ((c.tools as string[]) ?? []).filter(Boolean);
        const opts = [tools.length ? `tools=${pylit(tools)}` : "", model ? `model=${model}` : ""].filter(Boolean);
        return `LLMToolEmulator(${opts.join(", ")})`;
      }
      case "middleware.filesystem": {
        addDep(ctx, "deepagents", ">=0.7.45");
        imports.from("deepagents.middleware.filesystem", "FilesystemMiddleware");
        if (cfg(mw, "backend", "state") === "disk") {
          imports.from("deepagents.backends", "FilesystemBackend");
          return `FilesystemMiddleware(backend=FilesystemBackend(root_dir=${py(cfg(mw, "rootDir", "./workspace"))}, virtual_mode=True))`;
        }
        return "FilesystemMiddleware()";
      }
      case "middleware.fileSearch": {
        imports.from("langchain.agents.middleware", "FilesystemFileSearchMiddleware");
        const opts = [`root_path=${py(cfg(mw, "rootPath", "./workspace"))}`, `use_ripgrep=${c.useRipgrep ? "True" : "False"}`];
        if (n(c.maxFileSizeMb) !== undefined) opts.push(`max_file_size_mb=${n(c.maxFileSizeMb)}`);
        return `FilesystemFileSearchMiddleware(${opts.join(", ")})`;
      }
      case "middleware.shell": {
        imports.from("langchain.agents.middleware", "ShellToolMiddleware");
        imports.from("langchain.agents.middleware", "HostExecutionPolicy");
        ctx.warnings.push(`${mw.data.label}: the shell runs commands on the machine that runs the agent. Only use it in a container or VM you trust.`);
        const opts = [
          cfg(mw, "workspaceRoot") ? `workspace_root=${py(cfg(mw, "workspaceRoot"))}` : "",
          ((c.startupCommands as string[]) ?? []).filter(Boolean).length ? `startup_commands=${pylit(((c.startupCommands as string[]) ?? []).filter(Boolean))}` : "",
          "execution_policy=HostExecutionPolicy()",
        ].filter(Boolean);
        return `ShellToolMiddleware(${opts.join(", ")})`;
      }
      case "middleware.rubric": {
        addDep(ctx, "deepagents", ">=0.7.45");
        imports.from("deepagents", "RubricMiddleware");
        const grader = modelOf(ctx, mw);
        if (!grader) ctx.warnings.push(`${mw.data.label}: connect a model to grade the answers.`);
        noteModels();
        return `RubricMiddleware(model=${grader ?? '"openai:gpt-5.4-mini"'}, max_iterations=${n(c.maxIterations) ?? 3})`;
      }
      case "middleware.modelRouter": {
        addDep(ctx, "langchain-typesafe", ">=0.1.0");
        ctx.env.set("TYPESAFE_API_KEY", "TypeSafe API key (model router)");
        imports.from("langchain.agents.middleware", "ModelChoice");
        imports.from("langchain.agents.middleware", "ModelRouterMiddleware");
        imports.from("langchain_typesafe", "TypeSafeClassifier");
        const choices = ((c.choices as { key: string; value: string }[]) ?? []).filter((x) => x.key && x.value);
        const entries = choices.map((x) => `${py(x.key)}: ModelChoice(model=${py(x.value)}, criteria=${py(`Tasks that suit the ${x.key} route.`)})`);
        return `ModelRouterMiddleware(classifier=TypeSafeClassifier(), choices={${entries.join(", ")}}, instructions=${py(cfg(mw, "instructions", ""))})`;
      }
      case "middleware.autoMode": {
        addDep(ctx, "langchain-typesafe", ">=0.1.0");
        ctx.env.set("TYPESAFE_API_KEY", "TypeSafe API key (risky tool guard)");
        imports.from("langchain.agents.middleware", "AutoModeMiddleware");
        imports.from("langchain_typesafe", "TypeSafeClassifier");
        const tools = ((c.tools as string[]) ?? []).filter(Boolean);
        const opts = [`tools=${pylit(tools)}`, "classifier=TypeSafeClassifier()"];
        if (cfg(mw, "instructions")) opts.push(`instructions=${py(cfg(mw, "instructions"))}`);
        return `AutoModeMiddleware(${opts.join(", ")})`;
      }
      case "middleware.custom":
        ctx.warnings.push(`${mw.data.label}: custom middleware is JavaScript; add the Python equivalent by hand.`);
        lines.push(`# ${mw.data.label}: custom middleware was not translated from JavaScript.`);
        return null;
    }
    return null;
  };

  const middlewareFor = (n: WorkflowNode) => {
    const list: string[] = [];
    if (n.type === "agent.toolCalling" && n.data.config.toolCallLimit) {
      imports.from("langchain.agents.middleware", "ToolCallLimitMiddleware");
      list.push(`ToolCallLimitMiddleware(run_limit=${Number(n.data.config.toolCallLimit)})`);
    }
    const st = ctx.g.slot(n.id, "memory").find((m) => m.type === "memory.shortTerm");
    if (st) {
      imports.from("langchain.agents.middleware", "SummarizationMiddleware");
      const summarizer = modelOf(ctx, st) ?? modelOf(ctx, n) ?? (n.type === "agent.sub" ? subParentModel(n) : undefined);
      list.push(
        `SummarizationMiddleware(model=${summarizer ?? '"openai:gpt-5.5"'}, trigger=("tokens", ${Number(cfg(st, "triggerTokens", 4000))}), keep=("messages", ${Number(cfg(st, "keepMessages", 20))}))`,
      );
      noteModels();
    }
    for (const mw of ctx.g.slot(n.id, "middleware")) {
      const expr = middlewareExpr(mw, n);
      if (expr) list.push(expr);
    }
    return list;
  };

  const deepInterruptOn = (n: WorkflowNode) => {
    const entries: string[] = [];
    for (const m of ctx.g.slot(n.id, "middleware").filter((x) => x.type === "middleware.humanInTheLoop")) {
      const decisions = ["approve", m.data.config.allowEdit ? "edit" : "", m.data.config.allowReject !== false ? "reject" : ""].filter(Boolean);
      for (const t of ((m.data.config.tools as string[]) ?? []).filter(Boolean)) entries.push(`${py(t)}: {"allowed_decisions": ${pylit(decisions)}}`);
    }
    return entries.length ? `interrupt_on={${entries.join(", ")}}` : "";
  };

  const singleAgent = (() => {
    const flow = ctx.flow.filter((n) => ctx.used.has(n.id));
    const middle = flow.filter((n) => n.type !== "logic.input" && n.type !== "logic.output");
    if (middle.length !== 1 || flow.filter((n) => n.type === "logic.input").length !== 1) return undefined;
    const a = middle[0];
    return isAgentType(a.type) && a.type !== "agent.multi" && a.type !== "agent.sub" ? a : undefined;
  })();

  const persistence = (a: WorkflowNode) => {
    const opts: string[] = [];
    if (singleAgent?.id !== a.id) return opts;
    if (memory.checkpointer) opts.push("checkpointer=memory.checkpointer");
    if (memory.store && !usesStore(a)) opts.push("store=memory.store");
    if (opts.length) ctx.needs.memory = true;
    return opts;
  };

  // Sub-agent instances (also used by supervisors and multi-agent steps).
  for (const s of subNeedsInstance) {
    imports.from("langchain.agents", "create_agent");
    const refs = toolRefsPy(ctx, s);
    noteRefs(refs);
    noteModels();
    const mw = middlewareFor(s);
    const extra: string[] = [];
    if (subRemembers(s)) {
      imports.from("langgraph.checkpoint.memory", "InMemorySaver");
      extra.push("    # Remembers earlier delegations within the same conversation thread.\n    checkpointer=InMemorySaver(),");
    }
    if (usesStore(s) && memory.store) {
      ctx.needs.memory = true;
      extra.push("    store=memory.store,");
    }
    lines.push(
      `# Sub-agent: ${s.data.label}\n${ctx.v(s, "_agent")} = create_agent(\n    model=${subParentModel(s) ?? '"openai:gpt-5.5"'},\n    tools=[${refs.join(", ")}],\n    system_prompt=${promptOf(s, { inlineSkills: true })},${mw.length ? `\n    middleware=[\n        ${mw.map((m) => indent(m, 8).trim()).join(",\n        ")},\n    ],` : ""}${extra.length ? `\n${extra.join("\n")}` : ""}\n)`,
    );
  }

  const subConfig = (s: WorkflowNode) =>
    subRemembers(s)
      ? `, {"configurable": {"thread_id": f"{config.get('configurable', {}).get('thread_id', 'default')}:${pyName(cfg(s, "name", s.data.label)).replace(/_/g, "-")}"}}`
      : "";

  /** Skill folders connected to an agent or sub-agent, as backend paths. */
  const skillPathsOf = (n: WorkflowNode) => {
    const paths: string[] = [];
    const skillNodes = ctx.g.slot(n.id, "skills");
    if (skillNodes.some((s) => s.type === "skill.add")) paths.push("/skills/");
    skillNodes.filter((s) => s.type === "skill.directory").forEach((s) => paths.push(String(cfg(s, "path", "/skills/"))));
    return paths;
  };

  /** Stores created for composite routes, reused as the agent's store. */
  const compositeStores = new Map<string, string>();

  let deepUsed = false;
  for (const a of agentNodes) {    const model = modelOf(ctx, a);
    if (model) noteModels();
    if (a.type === "agent.multi") continue;
    const refs = toolRefsPy(ctx, a);
    noteRefs(refs);
    const varName = ctx.v(a, "_agent");
    if (a.type === "agent.deep") {
      addDep(ctx, "deepagents", ">=0.7.45");
      deepUsed = true;
      const backendKind = cfg(a, "backend", "state");
      const onDisk = backendKind === "disk" || backendKind === "shell";
      const subs = ctx.g.slot(a.id, "agents").filter((s) => s.type === "agent.sub");
      const persists = onDisk || backendKind === "store" || backendKind === "composite";
      const skillPaths = persists ? skillPathsOf(a) : [];
      const subSpecs = subs.map((s) => {
        const srefs = toolRefsPy(ctx, s);
        noteRefs(srefs);
        const m = modelOf(ctx, s);
        const smw = middlewareFor(s);
        const fork = cfg(s, "mode") === "fork";
        const spaths = fork ? [] : skillPathsOf(s);
        const sstruct = (cfg<ParamDef[]>(s, "structured", []) ?? []).filter((f) => f.name);
        let sresp = "";
        if (sstruct.length) {
          const schema = ctx.v(s, "_output");
          imports.from("pydantic", "BaseModel");
          imports.from("pydantic", "Field");
          schemas.push(pydanticClass(schema, sstruct));
          sresp = `\n            "response_format": ${schema},`;
        }
        return `{\n            "name": ${py(cfg(s, "name", s.data.label))},\n            "description": ${py(cfg(s, "description", ""))},\n            "system_prompt": ${promptOf(s, { inlineSkills: !spaths.length })},\n            "tools": [${srefs.join(", ")}],${m ? `\n            "model": ${m},` : ""}${fork ? `\n            "mode": "fork",` : ""}${spaths.length ? `\n            "skills": ${pylit(spaths)},` : ""}${smw.length ? `\n            "middleware": [\n                ${smw.map((x) => indent(x, 16).trim()).join(",\n                ")},\n            ],` : ""}${sresp}\n        }`;
      });
      let backend = "";
      const rootDir = py(cfg(a, "rootDir", "./workspace"));
      if (backendKind === "disk") {
        imports.from("deepagents.backends", "FilesystemBackend");
        backend = `FilesystemBackend(root_dir=${rootDir}, virtual_mode=True)`;
      } else if (backendKind === "shell") {
        imports.from("deepagents.backends", "LocalShellBackend");
        ctx.warnings.push(`${a.data.label} uses a local shell backend: it can run commands on the machine that runs the agent. Only run it somewhere you trust.`);
        backend = `LocalShellBackend(root_dir=${rootDir}, virtual_mode=True)`;
      } else if (backendKind === "store") {
        imports.from("deepagents.backends", "StoreBackend");
        if (memory.store) {
          ctx.needs.memory = true;
          backend = "StoreBackend(namespace=lambda rt: (\"filesystem\",), store=memory.store)";
        } else {
          imports.from("langgraph.store.memory", "InMemoryStore");
          lines.push(`# Persistent file store for ${a.data.label} (swap for a database-backed store in production)\n${ctx.v(a, "_store")} = InMemoryStore()`);
          backend = `StoreBackend(namespace=lambda rt: ("filesystem",), store=${ctx.v(a, "_store")})`;
        }
      } else if (backendKind === "composite") {
        imports.from("deepagents.backends", "CompositeBackend");
        imports.from("deepagents.backends", "StateBackend");
        const routes = (cfg<{ key: string; value: string }[]>(a, "routes", []) ?? []).filter((x) => x?.key && x?.value);
        let storeVar = "";
        const storeRef = () => {
          if (storeVar) return storeVar;
          if (memory.store) {
            ctx.needs.memory = true;
            storeVar = "memory.store";
          } else {
            imports.from("langgraph.store.memory", "InMemoryStore");
            lines.push(`# Persistent file store for ${a.data.label} (swap for a database-backed store in production)\n${ctx.v(a, "_store")} = InMemoryStore()`);
            storeVar = ctx.v(a, "_store");
            compositeStores.set(a.id, storeVar);
          }
          return storeVar;
        };
        const entries = routes.map((x) => {
          const prefix = x.key.endsWith("/") ? x.key : `${x.key}/`;
          if (x.value === "store") {
            imports.from("deepagents.backends", "StoreBackend");
            return `${py(prefix)}: StoreBackend(namespace=lambda rt: ("filesystem",), store=${storeRef()})`;
          }
          imports.from("deepagents.backends", "FilesystemBackend");
          ctx.warnings.push(`${a.data.label}: files under ${prefix} are written to disk (${cfg(a, "rootDir", "./workspace")}).`);
          return `${py(prefix)}: FilesystemBackend(root_dir=${rootDir}, virtual_mode=True)`;
        });
        backend = `CompositeBackend(default=StateBackend(), routes={${entries.join(", ")}})`;
      }
      const memoryFiles = (cfg<string[]>(a, "memoryFiles", []) ?? []).filter(Boolean);
      const protectedPaths = (cfg<string[]>(a, "protectedPaths", []) ?? []).filter(Boolean);
      const mw = middlewareFor(a);
      const structured = (cfg<ParamDef[]>(a, "structured", []) ?? []).filter((f) => f.name);
      let responseFormat = "";
      if (structured.length) {
        const schema = `${varName}_output`;
        imports.from("pydantic", "BaseModel");
        imports.from("pydantic", "Field");
        schemas.push(pydanticClass(schema, structured));
        responseFormat = `response_format=${schema}`;
      }
      const deepStore =
        memory.store && (usesStore(a) || ctx.g.slot(a.id, "agents").some(usesStore)) ? "store=memory.store," : "";
      if (deepStore) ctx.needs.memory = true;
      imports.from("deepagents", "create_deep_agent");
      const opts = [
        `model=${modelOrWarn(a, model)}`,
        `system_prompt=${promptOf(a, { inlineSkills: !skillPaths.length })}`,
        `tools=[${refs.join(", ")}]`,
        subSpecs.length ? `subagents=[\n        ${subSpecs.join(",\n        ")},\n    ]` : "",
        backend ? `backend=${backend}` : "",
        !memory.store && compositeStores.get(a.id) ? `store=${compositeStores.get(a.id)}` : "",
        deepStore,
        skillPaths.length ? `skills=${pylit(skillPaths)}` : "",
        memoryFiles.length ? `memory=${pylit(memoryFiles)}` : "",
        protectedPaths.length ? `permissions=[{"operations": ["write"], "paths": ${pylit(protectedPaths)}, "mode": "deny"}]` : "",
        mw.length ? `middleware=[\n        ${mw.map((m) => indent(m, 8).trim()).join(",\n        ")},\n    ]` : "",
        deepInterruptOn(a),
        responseFormat,
        ...persistence(a),
      ].filter(Boolean);
      lines.push(`# ${a.data.label}: planning, files, sub-agents${skillPaths.length ? ", skills" : ""}${memoryFiles.length ? ", memory" : ""}\n${varName} = create_deep_agent(\n    ${opts.join(",\n    ")},\n)`);
      continue;
    }

    imports.from("langchain.agents", "create_agent");
    const mw = middlewareFor(a);
    let toolList = refs;
    if (a.type === "agent.supervisor") {
      imports.from("langchain.tools", "tool");
      const subs = ctx.g.slot(a.id, "agents").filter((s) => s.type === "agent.sub");
      const delegates = subs.map((s) => {
        const dv = ctx.v(s, "_ask");
        if (subRemembers(s)) imports.from("langchain_core.runnables", "RunnableConfig");
        imports.from("src.helpers", "last_text");
        lines.push(
          `# Delegation tool: lets ${a.data.label} hand work to ${s.data.label}\n@tool\nasync def ${dv}(task: str${subRemembers(s) ? ", config: RunnableConfig" : ""}) -> str:\n    ${py(cfg(s, "description", ""))}\n    result = await ${ctx.v(s, "_agent")}.ainvoke({"messages": [{"role": "user", "content": task}]}${subConfig(s)})\n    return last_text(result["messages"][-1:])`,
        );
        return dv;
      });
      toolList = [...refs, ...delegates];
    }
    const structured = (cfg<ParamDef[]>(a, "structured", []) ?? []).filter((f) => f.name);
    let responseFormat = "";
    if (structured.length) {
      const schema = `${varName}_output`;
      imports.from("pydantic", "BaseModel");
      imports.from("pydantic", "Field");
      schemas.push(pydanticClass(schema, structured));
      responseFormat = `response_format=${schema}`;
    }
    if (usesStore(a) && memory.store) ctx.needs.memory = true;
    const opts = [
      `model=${modelOrWarn(a, model)}`,
      `tools=[${toolList.join(", ")}]`,
      `system_prompt=${promptOf(a, { inlineSkills: true })}`,
      mw.length ? `middleware=[\n        ${mw.map((m) => indent(m, 8).trim()).join(",\n        ")},\n    ]` : "",
      usesStore(a) && memory.store ? "store=memory.store" : "",
      responseFormat,
      ...persistence(a),
    ].filter(Boolean);
    lines.push(`# ${a.data.label}${a.type === "agent.supervisor" ? ": delegates to sub-agents exposed as tools" : ""}\n${varName} = create_agent(\n    ${opts.join(",\n    ")},\n)`);
  }

  if (ctx.needs.models) imports.add("from src import models");
  if (ctx.needs.tools) imports.add("from src import tools");
  if (ctx.needs.mcp || ctx.needs.mcpContext) imports.add("from src import mcp");
  if (ctx.needs.memory) imports.add("from src import memory");
  void deepUsed;
  if (!lines.length) return { agentNodes, subAgentNodes, subNeedsInstance, singleAgent };
  const header = schemas.length ? `${imports}\n\n${schemas.join("\n\n")}\n\n${lines.join("\n\n")}\n` : `${imports}\n\n${lines.join("\n\n")}\n`;
  return { file: { path: "src/agents.py", language: "python", content: header }, agentNodes, subAgentNodes, subNeedsInstance, singleAgent };
}
