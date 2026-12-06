import { WorkflowGraph, cfg } from "./graph";
import { getComponent } from "./registry";
import { prebuiltTool, providerInfo } from "./catalog";
import { RESERVED_NAMES, reducerOf, workflowVariables } from "./state";
import type { KeyValue, ParamDef, Workflow } from "./types";
import { toIdent } from "../utils";

export type Severity = "error" | "warning" | "info";

export interface Issue {
  id: string;
  severity: Severity;
  message: string;
  nodeId?: string;
  fix?: string;
}

export interface ValidationResult {
  ok: boolean;
  issues: Issue[];
  errors: number;
  warnings: number;
}

export function validateWorkflow(wf: Workflow): ValidationResult {
  const g = new WorkflowGraph(wf);
  const issues: Issue[] = [];
  let i = 0;
  const add = (severity: Severity, message: string, nodeId?: string, fix?: string) =>
    issues.push({ id: `${i++}`, severity, message, nodeId, fix });

  const inputs = g.inputs();
  if (inputs.length === 0) add("error", "The workflow has no Input node.", undefined, "Drag an Input from Logic & Flow onto the canvas.");
  if (inputs.length > 1) inputs.slice(1).forEach((n) => add("error", "Only one Input node is allowed.", n.id));
  if (g.outputs().length === 0) add("error", "The workflow has no Output node.", undefined, "Add an Output node and connect the last step to it.");

  const reachable = g.reachable();
  const used = g.usedNodes();

  for (const node of wf.nodes) {
    const def = getComponent(node.type);
    const label = node.data.label;
    if (!def) {
      add("error", `Unknown component type “${node.type}”.`, node.id);
      continue;
    }
    if (def.availability === "planned") {
      add("warning", `${label} is planned and not yet available. It will be skipped in exported code.`, node.id);
    }

    // Flow connectivity
    if (def.flowIn && !reachable.has(node.id)) {
      add("warning", `${label} is not reachable from the Input.`, node.id, "Connect it into the flow or delete it.");
    }
    if (reachable.has(node.id) && node.type !== "logic.output") {
      const outs = g.handlesOf(node);
      if (outs.length && g.next(node.id).length === 0) {
        add("error", `${label} has no outgoing connection.`, node.id, "Connect its right-hand handle to the next step or an Output.");
      }
      if (node.type === "logic.condition" || node.type === "logic.router" || node.type === "logic.ifElse") {
        for (const h of outs) {
          if (g.next(node.id, h.id).length === 0) add("warning", `Branch “${h.label}” of ${label} is not connected — runs taking it will end there.`, node.id);
        }
      }
    }

    if (def.provides && g.consumers(node.id).length === 0) {
      add("info", `${label} isn't connected to anything.`, node.id);
    }

    // Required slots
    for (const slot of def.slots ?? []) {
      if (!slot.required) continue;
      if (g.slot(node.id, slot.id).length === 0) {
        if (node.type === "agent.sub" && slot.id === "model") continue;
        add(used.has(node.id) ? "error" : "warning", `${label} needs something connected to its ${slot.label} slot.`, node.id);
      }
    }
    if (node.type === "agent.sub" && g.slot(node.id, "model").length === 0) {
      const parent = g.consumers(node.id)[0];
      if (parent && parent.type !== "agent.deep" && g.slot(parent.id, "model").length === 0) {
        add("error", `${label} has no model, and its parent has none to inherit.`, node.id);
      } else if (parent && parent.type !== "agent.deep") {
        add("info", `${label} will use its parent's model.`, node.id);
      }
    }

    // Required fields
    for (const f of def.fields) {
      if (!f.required) continue;
      if (f.showIf && !f.showIf.equals.includes(node.data.config[f.showIf.key] as string)) continue;
      const v = node.data.config[f.key];
      if (v === undefined || v === "" || (Array.isArray(v) && v.length === 0)) {
        add("error", `${label}: “${f.label}” is required.`, node.id);
      }
    }

    // Type-specific checks
    if (node.type === "mcp.server") {
      const t = cfg(node, "transport", "http");
      if ((t === "http" || t === "sse") && !/^https?:\/\//.test(cfg(node, "url", ""))) add("error", `${label}: enter a valid http(s) URL.`, node.id);
      if (t === "stdio" && !cfg(node, "command", "")) add("error", `${label}: enter the command that starts the server.`, node.id);
    }
    if (node.type === "skill.directory") {
      const persistent = ["disk", "shell", "store", "composite"];
      const backendOf = (c: (typeof wf.nodes)[number]) => {
        if (c.type === "agent.deep") return cfg(c, "backend", "state");
        if (c.type === "agent.sub") {
          const parent = g.consumers(c.id)[0];
          if (parent?.type === "agent.deep") return cfg(parent, "backend", "state");
        }
        return "state";
      };
      if (g.consumers(node.id).some((c) => !persistent.includes(backendOf(c)))) {
        add("warning", `${label} only works with a DeepAgent that keeps files on disk or in the store.`, node.id);
      }
    }
    if (node.type === "skill.plugin" && cfg(node, "packageName", "") && !/^(@[a-z0-9-~][a-z0-9-._~]*\/)?[a-z0-9-~][a-z0-9-._~]*$/.test(cfg(node, "packageName", ""))) {
      add("error", `${label}: “${cfg(node, "packageName")}” is not a valid npm package name.`, node.id);
    }
    if ((node.type === "rag.loader" || node.type === "rag.pipeline") && used.has(node.id)) {
      const count = ((node.data.config.uploads as unknown[]) ?? []).length + ((node.data.config.urls as string[]) ?? []).filter(Boolean).length + ((node.data.config.files as string[]) ?? []).filter(Boolean).length;
      if (!count) add("warning", `${label} has no documents yet.`, node.id, "Upload files or add web pages in its settings.");
    }
    if (node.type.startsWith("prebuilt.")) {
      const spec = prebuiltTool(node.type.slice("prebuilt.".length));
      if (spec?.provider) {
        for (const agent of g.consumers(node.id)) {
          let model = g.slot(agent.id, "model")[0];
          if (!model && agent.type === "agent.sub") model = g.slot(g.consumers(agent.id)[0]?.id ?? "", "model")[0];
          const p = model?.type.slice("model.".length);
          if (p && p !== spec.provider) add("error", `${label} only works with ${providerInfo(spec.provider).label} models, but ${agent.data.label} uses ${providerInfo(p).label}.`, node.id, `Switch the model, or use a provider-independent search tool like Tavily.`);
        }
      }
    }
    if (node.type === "graph.llm") {
      const tools = g.slot(node.id, "tools").length + g.slot(node.id, "mcp").length;
      if (node.data.config.routeOnTools && !tools) add("warning", `${label} routes on tool calls but has no tools connected.`, node.id, "Connect tools, or turn off “Route on tool calls”.");
      if (tools && !node.data.config.routeOnTools) add("info", `${label} has tools but won't run them. Turn on “Route on tool calls” and add an Execute Tools step.`, node.id);
      if (cfg(node, "output") === "extract" && !((node.data.config.extract as unknown[]) ?? []).length) add("error", `${label}: add at least one field to extract.`, node.id);
      if (cfg(node, "output") === "variable" && !toIdent(cfg<string>(node, "outputVar", ""), "")) add("error", `${label}: name the variable to save the reply to.`, node.id);
      if (cfg(node, "send") !== "conversation" && !cfg<string>(node, "prompt", "").trim()) add("error", `${label}: write the prompt to send.`, node.id);
    }
    if (node.type === "graph.tools" && reachable.has(node.id) && !g.prev(node.id).some((p) => p.type === "graph.llm")) {
      add("warning", `${label} runs tool calls from the previous LLM Call — connect an LLM Call’s “Tool calls” output to it.`, node.id);
    }
    if (node.type === "graph.set" && !((node.data.config.assignments as { key: string }[]) ?? []).some((a) => a.key)) add("warning", `${label} doesn't set anything yet.`, node.id);
    if (["logic.condition", "logic.ifElse", "logic.loop"].includes(node.type)) {
      const subject = toIdent(cfg<string>(node, "subject", ""), "");
      if (subject && !workflowVariables(wf).some((v) => v.name === subject)) add("error", `${label} checks “${subject}”, which isn't a variable in this workflow.`, node.id, "Declare it in the Variables panel or pick another value.");
    }
    if (node.type === "middleware.modelRouter" && used.has(node.id)) {
      const choices = ((node.data.config.choices as { key: string; value: string }[]) ?? []).filter((x) => x?.key && x?.value);
      if (!choices.length) add("error", `${label}: add at least one route.`, node.id, "Each row maps a route name to a model, e.g. fast → openai:gpt-5.4-mini.");
    }
    if (node.type === "agent.sub" && cfg(node, "mode") === "fork") {
      const parent = g.consumers(node.id)[0];
      if (parent && parent.type !== "agent.deep") {
        add("warning", `${label}: fork mode only applies to sub-agents of a DeepAgent — ${parent.data.label} runs it isolated.`, node.id);
      }
      if (g.slot(node.id, "skills").length) {
        add("error", `${label}: a forked sub-agent inherits the parent's skills and cannot declare its own.`, node.id);
      }
    }
    if (node.type === "agent.deep" && cfg(node, "backend") === "composite") {
      const routes = ((node.data.config.routes as { key: string; value: string }[]) ?? []).filter((x) => x?.key && x?.value);
      if (!routes.length) add("error", `${label}: add at least one folder route.`, node.id, "Other paths stay virtual; route folders like /memories/ to the store.");
      for (const route of routes) {
        if (!route.key.endsWith("/")) add("warning", `${label}: route “${route.key}” should end with / to match the whole folder.`, node.id);
        if (!["store", "disk"].includes(route.value)) add("error", `${label}: route “${route.key}” must use store or disk.`, node.id);
      }
    }
    if (node.type === "tool.custom" && cfg(node, "mode") === "code") {
      add("info", `${label} uses custom code. It runs in exported code but not in the in-app test runner.`, node.id);
    }
  }

  // Agents with the same identifier collide in the generated graph.
  const names = new Map<string, string>();
  for (const a of [...g.agents(), ...wf.nodes.filter((n) => n.type === "agent.sub")]) {
    const id = toIdent(cfg(a, "name", a.data.label));
    if (names.has(id)) add("error", `Two agents share the name “${id}”. Names must be unique.`, a.id);
    names.set(id, a.id);
  }

  // Tool names must be unique per agent
  for (const a of [...g.agents(), ...wf.nodes.filter((n) => n.type === "agent.sub")]) {
    const toolNames = g
      .slot(a.id, "tools")
      .map((t) => cfg<string>(t, "name", ""))
      .filter(Boolean);
    const dup = toolNames.find((t, idx) => toolNames.indexOf(t) !== idx);
    if (dup) add("error", `${a.data.label} has two tools named “${dup}”.`, a.id);
  }

  // Human approval needs a checkpointer
  const approvals = wf.nodes.filter((n) => (n.type === "logic.approval" || n.type === "graph.askHuman") && reachable.has(n.id));
  const hasCheckpointer = g
    .memoryNodes()
    .some((m) => ["memory.checkpoint", "memory.conversation", "memory.persistent", "memory.shortTerm"].includes(m.type));
  if (approvals.length && !hasCheckpointer) {
    approvals.forEach((a) =>
      add("error", `${a.data.label} pauses the run, which needs a checkpointer.`, a.id, "Attach Checkpoint Memory to an agent, or to the Input's Checkpointer slot."),
    );
  }

  // Tool approvals pause the run too.
  if (wf.nodes.some((n) => n.type === "middleware.humanInTheLoop" && used.has(n.id)) && !hasCheckpointer) {
    wf.nodes
      .filter((n) => n.type === "middleware.humanInTheLoop")
      .forEach((n) => add("error", `${n.data.label} pauses the agent, which needs memory to resume.`, n.id, "Attach Checkpoint or Conversation memory to an agent."));
  }

  // Cycles without a loop node can run forever.
  if (hasCycleWithoutLoop(g)) add("warning", "The flow contains a cycle without a Loop node. LangGraph's recursion limit will stop it.");

  // Several steps writing the same key without a reducer fails at runtime
  // ("InvalidUpdateError: Expected dict, got ..." in LangGraph).
  const writers = new Map<string, string[]>();
  const write = (raw: unknown, label: string) => {
    const name = toIdent(String(raw ?? ""), "");
    if (!name) return;
    writers.set(name, [...(writers.get(name) ?? []), label]);
  };
  for (const n of wf.nodes.filter((x) => used.has(x.id))) {
    const c = n.data.config;
    if (n.type === "graph.llm" && cfg(n, "output", "") === "variable") write(c.outputVar, n.data.label);
    if (n.type === "graph.llm" && cfg(n, "output", "") === "extract") for (const p of (c.extract as ParamDef[]) ?? []) write(p.name, n.data.label);
    if (n.type === "graph.runTool") write(c.outputVar, n.data.label);
    if (n.type.startsWith("agent.")) for (const p of (c.structured as ParamDef[]) ?? []) write(p.name, n.data.label);
    if (n.type === "graph.set") for (const a of (c.assignments as KeyValue[]) ?? []) write(a.key, n.data.label);
  }
  const vars = workflowVariables(wf);
  for (const [name, labels] of writers) {
    const v = vars.find((x) => x.name === name);
    if (labels.length > 1 && v && reducerOf(v) === "replace") {
      add("warning", `${labels.length} steps write “${name}” (${labels.join(", ")}) without a reducer, so LangGraph fails when they update it in the same step.`, undefined, "Open Variables and give it an Append, Add up or Merge rule, or write it from one step.");
    }
  }

  // Run context (LangGraph contextSchema) names must not collide with state.
  for (const c of wf.context ?? []) {
    const name = toIdent(c.name, "");
    if (!name || RESERVED_NAMES.has(name)) {
      add("warning", `Run context “${c.name || "(empty)"}” isn't a usable name.`, undefined, "Use letters, numbers and underscores; avoid messages, route, iterations, input and last_message.");
    } else if (vars.some((v) => v.name === name)) {
      add("warning", `Run context “${name}” has the same name as a variable, so the variable hides it.`, undefined, "Rename one of them.");
    }
  }
  if ((wf.context ?? []).length && g.agents().length === 1 && wf.nodes.length <= 2) {
    add("warning", "Run context needs a multi-step graph; a single agent doesn't read it yet.");
  }

  if (g.agents().length === 0 && !wf.nodes.some((n) => n.type === "graph.llm") && wf.nodes.length > 0)
    add("warning", "Nothing in this workflow talks to a model yet.", undefined, "Add an AI Agent, or an LLM Call from the LangGraph blocks.");

  const order: Record<Severity, number> = { error: 0, warning: 1, info: 2 };
  issues.sort((a, b) => order[a.severity] - order[b.severity]);
  const errors = issues.filter((x) => x.severity === "error").length;
  const warnings = issues.filter((x) => x.severity === "warning").length;
  return { ok: errors === 0, issues, errors, warnings };
}

function hasCycleWithoutLoop(g: WorkflowGraph) {
  const state = new Map<string, number>();
  let found = false;
  const visit = (id: string, path: string[]) => {
    if (found) return;
    state.set(id, 1);
    for (const nx of g.next(id)) {
      if (state.get(nx.id) === 1) {
        const cycle = path.slice(path.indexOf(nx.id));
        // Loops and LLM ⇄ tools cycles have a built-in way out.
        if (!cycle.some((c) => g.node(c)?.type === "logic.loop" || (g.node(c)?.type === "graph.llm" && !!g.node(c)?.data.config.routeOnTools))) found = true;
      } else if (!state.get(nx.id)) visit(nx.id, [...path, nx.id]);
    }
    state.set(id, 2);
  };
  for (const i of g.inputs()) visit(i.id, [i.id]);
  return found;
}
