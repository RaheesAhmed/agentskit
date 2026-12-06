// Python export — LangGraph StateGraph, nodes and routing.

import { cfg } from "../../workflow/graph";
import { flowOutputs, getComponent, isAgentType } from "../../workflow/registry";
import { prebuiltTool } from "../../workflow/catalog";
import { reducerOf, workflowContext, workflowVariables } from "../../workflow/state";
import type { KeyValue, ParamDef, Project, RouteDef, RuleDef, StateVar, WorkflowNode } from "../../workflow/types";
import type { GeneratedFile } from "../generate";
import {
  addDep,
  guardConfigPy,
  indent,
  isListTool,
  modelOf,
  pydanticClass,
  py,
  pyName,
  pylit,
  PyImports,
  type PyCtx,
} from "./base";
import { toolRefsPy, toolVar } from "./sections-tools";

export interface GraphOptions {
  singleAgent?: WorkflowNode;
  checkpointer: boolean;
  store: boolean;
}

export interface GraphResult {
  file: GeneratedFile;
  flow: WorkflowNode[];
  subProjects: Map<string, Project>;
  usesNodeCache: boolean;
  guardNodes: WorkflowNode[];
}

export function buildGraph(ctx: PyCtx, opts: GraphOptions): GraphResult {
  const imports = new PyImports();
  const flow = ctx.flow.filter((n) => ctx.used.has(n.id));
  const nodeFns: string[] = [];
  const builder: string[] = [];
  const helpers = new Set<string>();
  const subProjects = new Map<string, Project>();
  const guardNodes = flow.filter((n) => n.type === "logic.guardrail");
  let usesModels = false;
  let usesNodeCache = false;
  let usesJson = false;
  const mapNodes: { id: string; outVar: string; listExpr: string }[] = [];
  const variables = workflowVariables(ctx.project.workflow);
  const varNames = new Set(variables.map((x) => x.name));
  // Run context (context_schema): per-run values steps read as {{placeholders}}.
  const ctxFields = opts.singleAgent ? [] : workflowContext(ctx.project.workflow);
  const useCtx = ctxFields.length > 0;
  if (useCtx) imports.from("langgraph.runtime", "Runtime");
  const SIGP = useCtx ? "state: State, runtime: Runtime[Context]" : "state: State";
  const guardSlots = new Set(guardNodes.flatMap((n) => ctx.g.slot(n.id, "guardrails").map((x) => x.id)));

  const fnName = (n: WorkflowNode) => `${ctx.gName(n)}_node`;
  const renderExpr = (template: string) => {
    helpers.add("render");
    return `render(${py(template)}, state${useCtx ? ", runtime" : ""})`;
  };
  const modelExpr = (n: WorkflowNode) => {
    const model = modelOf(ctx, n);
    if (model) {
      usesModels = true;
      return model;
    }
    imports.from("langchain.chat_models", "init_chat_model");
    addDep(ctx, "langchain-openai", ">=1.0.0");
    return `init_chat_model(${py("openai:gpt-5.5")})`;
  };
  const subjectExpr = (n: WorkflowNode) => {
    const name = pyName(String(cfg(n, "subject", "")), "");
    if (name && varNames.has(name)) {
      helpers.add("as_text");
      return `as_text(state.get(${py(name)}, ""))`;
    }
    helpers.add("last_text");
    return `last_text(state.get("messages", []))`;
  };
  const coerce = (expr: string, type: StateVar["type"]) => {
    if (type === "number") {
      helpers.add("to_number");
      return `to_number(${expr})`;
    }
    if (type === "boolean") {
      helpers.add("to_bool");
      return `to_bool(${expr})`;
    }
    if (type === "list" || type === "json") {
      helpers.add("parse_value");
      return `parse_value(${expr})`;
    }
    return expr;
  };
  const typeOfVar = (name: string) => variables.find((x) => x.name === name)?.type ?? "text";
  const stateVarType = (v: StateVar) => {
    const base =
      v.type === "number" ? "float" : v.type === "boolean" ? "bool" : v.type === "list" ? "list[Any]" : v.type === "json" ? "dict[str, Any]" : "str";
    const r = reducerOf(v);
    if (r === "append" && v.type === "list") return `Annotated[${base}, _collect]`;
    if (r === "sum" && v.type === "number") return `Annotated[${base}, _add]`;
    if (r === "merge" && v.type === "json") return `Annotated[${base}, _merge_dicts]`;
    return base;
  };
  const guardCode = (n: WorkflowNode) => {
    const guards = ctx.g.slot(n.id, "guardrails").filter((x) => x.type.startsWith("guardrail."));
    const judges = guards.map((x) => (x.type === "guardrail.llm" ? modelOf(ctx, x) : undefined));
    if (judges.some(Boolean)) usesModels = true;
    return `[\n${guards.map((x, i) => `    ${indent(guardConfigPy(x, judges[i]), 4).trim()},`).join("\n")}\n]`;
  };

  for (const n of flow) {
    const id = ctx.gName(n);
    const fn = fnName(n);
    switch (n.type) {
      case "logic.input":
      case "logic.output":
      case "logic.parallel":
        nodeFns.push(`# ${n.data.label}\nasync def ${fn}(state: State) -> dict:\n    return {}`);
        break;
      case "agent.multi": {
        const summaryModel = modelExpr(n);
        helpers.add("last_text");
        const members = ctx.g.slot(n.id, "agents").filter((s) => s.type === "agent.sub");
        const list = members.map((m) => `(${py(cfg(m, "name", m.data.label))}, agents.${ctx.v(m, "_agent")}, ${subRemembers(ctx, m) ? py(":" + pyName(cfg(m, "name", m.data.label)).replace(/_/g, "-")) : "None"})`);
        const sequential = cfg(n, "mode", "parallel") === "sequential";
        const threadFor = `    def thread_for(suffix):\n        if not suffix:\n            return None\n        return {"configurable": {"thread_id": f"{config.get('configurable', {}).get('thread_id', 'default')}{suffix}"}}\n`;
        const body = sequential
          ? `    findings = []\n    messages = list(state.get("messages", []))\n    for name, agent, suffix in ${id}_members:\n        result = await agent.ainvoke({"messages": messages}, thread_for(suffix))\n        answer = result["messages"][-1]\n        findings.append((name, last_text([answer])))\n        messages.append(answer)`
          : `    async def run(name, agent, suffix):\n        result = await agent.ainvoke({"messages": state.get("messages", [])}, thread_for(suffix))\n        return name, last_text(result["messages"][-1:])\n\n    findings = await asyncio.gather(*(run(name, agent, suffix) for name, agent, suffix in ${id}_members))`;
        nodeFns.push(
          `# ${n.data.label}: runs every member, then synthesises\n${id}_members = [\n    ${list.join(",\n    ")},\n]\n\n\nasync def ${fn}(state: State, config) -> dict:\n${threadFor}${body}\n    summary = await ${summaryModel}.ainvoke(\n        [\n            {"role": "system", "content": ${py(cfg(n, "synthesisPrompt", ""))}},\n            *state.get("messages", []),\n            {"role": "user", "content": "\\n\\n".join(f"## {name}\\n{text}" for name, text in findings)},\n        ]\n    )\n    return {"messages": [summary]}`,
        );
        break;
      }
      case "logic.condition": {
        helpers.add("matches");
        const rules = cfg<RuleDef[]>(n, "rules", []);
        nodeFns.push(
          `# ${n.data.label}: first matching rule wins\n${id}_rules = ${pylit(rules.map((r) => ({ route: r.id, operator: r.operator, value: r.value })))}\n\n\nasync def ${fn}(state: State) -> dict:\n    text = ${subjectExpr(n)}\n    hit = next((r for r in ${id}_rules if matches(text, r["operator"], r["value"])), None)\n    return {"route": hit["route"] if hit else "else"}`,
        );
        break;
      }
      case "logic.ifElse":
        helpers.add("matches");
        nodeFns.push(
          `# ${n.data.label}\nasync def ${fn}(state: State) -> dict:\n    route = "true" if matches(${subjectExpr(n)}, ${py(cfg(n, "operator", "contains"))}, ${py(cfg(n, "value", ""))}) else "false"\n    return {"route": route}`,
        );
        break;
      case "logic.router": {
        const routerModel = modelExpr(n);
        imports.from("pydantic", "BaseModel");
        imports.from("typing", "Literal");
        const routes = cfg<RouteDef[]>(n, "routes", []);
        const names = routes.map((r) => pyName(r.label || r.id, "route"));
        const routeNames = Object.fromEntries(names.map((name, i) => [name, routes[i].id]));
        const schema = `${id}_route`;
        nodeFns.push(
          `# ${n.data.label}: the model classifies the latest message\n${id}_routes = ${pylit(routeNames)}\n\n\nclass ${schema}(BaseModel):\n    route: Literal[${names.map(py).join(", ")}]${names.length ? "" : "  # add routes"}\n\n\nasync def ${fn}(state: State) -> dict:\n    decision = await ${routerModel}.with_structured_output(${schema}).ainvoke(\n        [\n            {"role": "system", "content": ${py(`Classify the conversation into exactly one route:\n${routes.map((r) => `- ${pyName(r.label || r.id)}: ${r.description}`).join("\n")}`)}},\n            *state.get("messages", []),\n        ]\n    )\n    return {"route": ${id}_routes[decision.route]}`,
        );
        break;
      }
      case "graph.askHuman": {
        imports.from("langgraph.types", "interrupt");
        helpers.add("last_text");
        const outVar = pyName(String(cfg(n, "outputVar", "")), "");
        if (!outVar) imports.from("langchain_core.messages", "HumanMessage");
        nodeFns.push(
          `# ${n.data.label}: pauses and asks a person; continue with Command(resume="their answer")\nasync def ${fn}(${SIGP}) -> dict:\n    answer = interrupt({"kind": "question", "question": ${renderExpr(cfg(n, "question", "What should I do next?"))}, "content": ${n.data.config.showContext === false ? '""' : 'last_text(state.get("messages", []))'}})\n    return {${outVar ? `${py(outVar)}: str(answer)` : '"messages": [HumanMessage(str(answer))]'}}`,
        );
        break;
      }
      case "graph.map": {
        const mapModel = modelExpr(n);
        usesJson = true;
        imports.from("langgraph.types", "Send");
        helpers.add("render");
        helpers.add("last_text");
        const listVar = pyName(String(cfg(n, "items", "")), "");
        const outVar = pyName(String(cfg(n, "outputVar", "results")), "results");
        const limit = Number(n.data.config.maxConcurrency) || 0;
        mapNodes.push({ id, outVar, listExpr: listVar && varNames.has(listVar) ? `state.get(${py(listVar)})` : 'last_text(state.get("messages", []))' });
        const invoke = `await ${mapModel}.ainvoke([{"role": "user", "content": render(${py(cfg(n, "prompt", "{{item}}"))}, values)}])`;
        nodeFns.push(
          `# ${n.data.label}: fans out one task per item with Send, then collects the results (map-reduce)${limit ? `\n# at most ${limit} items run at once` : ""}\nasync def ${fn}(state: State) -> dict:\n    return {${py(`${id}_results`)}: None}${limit ? `\n\n\n${id}_limit = asyncio.Semaphore(${limit})` : ""}\n\n\nasync def ${id}_item(state: dict) -> dict:\n    item = state.get("item")\n    text = item if isinstance(item, str) else json.dumps(item, default=str)\n    values = {**state, "item": text}\n${limit ? `    async with ${id}_limit:\n        response = ${invoke}` : `    response = ${invoke}`}\n    return {${py(`${id}_results`)}: [{"index": state.get("index", 0), "text": last_text([response])}]}\n\n\nasync def ${id}_collect(state: State) -> dict:\n    rows = sorted(state.get(${py(`${id}_results`)}) or [], key=lambda r: r["index"])\n    return {${py(outVar)}: [r["text"] for r in rows]}\n\n\ndef ${id}_send(state: State):\n    raw = ${mapNodes[mapNodes.length - 1].listExpr}\n    if isinstance(raw, str):\n        items = [x.strip() for x in raw.split("\\n") if x.strip()]\n    else:\n        items = list(raw or [])\n    return [Send(${py(`${id}_item`)}, {**state, "item": item, "index": i}) for i, item in enumerate(items)]`,
        );
        break;
      }
      case "graph.subgraph": {
        const childId = cfg<string>(n, "projectId", "");
        const child = childId ? ctx.resolveProject?.(childId) : undefined;
        const outVar = pyName(String(cfg(n, "outputVar", "")), "");
        if (!child || ctx.depth >= 3) {
          ctx.warnings.push(child ? `${n.data.label}: sub-workflows nest at most 3 levels deep.` : `${n.data.label}: choose a saved workflow to run.`);
          nodeFns.push(`# ${n.data.label}: no workflow chosen\nasync def ${fn}(state: State) -> dict:\n    return {}`);
          break;
        }
        const slug = pyName(child.name, "sub_workflow");
        subProjects.set(slug, child);
        imports.from(`src.subgraphs.${slug}.graph`, "graph", `${slug}_graph`);
        imports.from("langchain_core.runnables", "RunnableConfig");
        helpers.add("last_text");
        nodeFns.push(
          `# ${n.data.label}: runs the “${child.name.replace(/[\n*/]/g, " ")}” workflow as a subgraph (its own state, shares the conversation and thread)\nasync def ${fn}(state: State, config: RunnableConfig) -> dict:\n    result = await ${slug}_graph.ainvoke({"messages": state.get("messages", [])}, config)\n    answer = result["messages"][-1]\n    return {${outVar ? `${py(outVar)}: last_text([answer])` : '"messages": [answer]'}}`,
        );
        break;
      }
      case "logic.guardrail": {
        imports.from("src.guardrails", "check_guardrail");
        imports.from("langchain_core.messages", "AIMessage");
        const where = cfg(n, "where", "input") === "output" ? "output" : "input";
        nodeFns.push(
          `# ${n.data.label}: routes to "pass" or "blocked"\n${id}_guards = ${guardCode(n)}\n\n\nasync def ${fn}(state: State) -> dict:\n    text = ${subjectExpr(n)}\n    for guard in ${id}_guards:\n        result = await check_guardrail(text, guard, ${py(where)})\n        if result["ok"] or guard["action"] == "redact":\n            continue\n        if guard["action"] == "error":\n            raise RuntimeError(f"{guard['name']} blocked the ${where}: {result['reason']}")\n        return {"route": "blocked", "messages": [AIMessage(content=guard["message"] or "Sorry, I can't help with that request.")]}\n    return {"route": "pass"}`,
        );
        break;
      }
      case "logic.loop":
        helpers.add("matches");
        nodeFns.push(
          `# ${n.data.label}: stops after ${cfg<number>(n, "maxIterations", 3)} passes or when the condition matches\nasync def ${fn}(state: State) -> dict:\n    counts = dict(state.get("iterations") or {})\n    count = counts.get(${py(id)}, 0) + 1\n    stop = count >= ${Number(cfg(n, "maxIterations", 3))} or matches(${subjectExpr(n)}, ${py(cfg(n, "operator", "contains"))}, ${py(cfg(n, "value", ""))})\n    return {"iterations": {${py(id)}: count}, "route": "done" if stop else "continue"}`,
        );
        break;
      case "logic.approval":
        imports.from("langgraph.types", "interrupt");
        helpers.add("last_text");
        nodeFns.push(
          `# ${n.data.label}: pauses until resumed with Command(resume="yes")\nasync def ${fn}(state: State) -> dict:\n    decision = interrupt({"question": ${py(cfg(n, "question", "Approve?"))}, "content": last_text(state.get("messages", []))})\n    approved = decision is True or str(decision).strip().lower() in ("y", "yes", "approve", "approved", "true")\n    return {"route": "approved" if approved else "rejected"}`,
        );
        break;
      case "graph.llm": {
        const model = modelExpr(n);
        const send = cfg(n, "send", "conversation");
        const output = cfg(n, "output", "messages");
        const route = !!n.data.config.routeOnTools;
        const refs = toolRefsPy(ctx, n);
        const parts: string[] = [];
        if (String(cfg(n, "instructions", "")).trim()) parts.push(`{"role": "system", "content": ${renderExpr(cfg(n, "instructions", ""))}}`);
        if (send !== "prompt") parts.push(`*state.get("messages", [])`);
        if (send !== "conversation") parts.push(`{"role": "user", "content": ${renderExpr(cfg(n, "prompt", ""))}}`);
        const call = `[\n        ${parts.join(",\n        ")},\n    ]`;
        const prefix = refs.length ? `# ${n.data.label}: the model can call these tools\n${id}_model = ${model}.bind_tools([${refs.join(", ")}])\n\n\n` : "";
        if (output === "extract") {
          imports.from("pydantic", "BaseModel");
          imports.from("pydantic", "Field");
          const fields = (cfg<ParamDef[]>(n, "extract", []) ?? []).filter((f) => f.name);
          const schema = `${id}_fields`;
          nodeFns.push(
            `# ${n.data.label}: asks the model for structured fields and stores each as a variable\n${pydanticClass(schema, fields)}\n\n\nasync def ${fn}(${SIGP}) -> dict:\n    result = await ${model}.with_structured_output(${schema}).ainvoke(\n    ${call}\n    )\n    return result.model_dump()`,
          );
        } else {
          const outVar = pyName(String(cfg(n, "outputVar", "")), "");
          const ret: string[] = [];
          if (output === "messages" || route) ret.push('"messages": [response]');
          if (output === "variable" && outVar) ret.push(`${py(outVar)}: last_text([response])`);
          if (route) ret.push('"route": "tools" if response.tool_calls else "done"');
          if (output === "variable" || route) helpers.add("last_text");
          nodeFns.push(
            `${prefix}# ${n.data.label}\nasync def ${fn}(${SIGP}) -> dict:\n    response = await ${refs.length ? `${id}_model` : model}.ainvoke(\n    ${call}\n    )\n    return {${ret.join(", ")}}`,
          );
        }
        break;
      }
      case "graph.tools": {
        imports.from("langgraph.prebuilt", "ToolNode");
        const refs = toolRefsPy(ctx, n).filter((ref) => {
          const t = ctx.g.slot(n.id, "tools").find((x) => ref.includes(`tools.${toolVar(ctx, x)}`));
          const spec = t?.type.startsWith("prebuilt.") ? prebuiltTool(t.type.slice("prebuilt.".length)) : undefined;
          if (spec?.provider) {
            ctx.warnings.push(`${spec.label} runs on the model provider's servers, so ${n.data.label} can't execute it — connect it to the LLM Call only.`);
            return false;
          }
          return true;
        });
        nodeFns.push(`# ${n.data.label}: runs the tool calls from the last AI message (LangGraph ToolNode)\n${id}_tool_node = ToolNode([${refs.join(", ")}])`);
        break;
      }
      case "graph.runTool": {
        const t = ctx.g.slot(n.id, "tools")[0];
        const outVar = pyName(String(cfg(n, "outputVar", "")), "");
        const args = (cfg<KeyValue[]>(n, "args", []) ?? []).filter((a) => a.key);
        const spec = t?.type.startsWith("prebuilt.") ? prebuiltTool(t.type.slice("prebuilt.".length)) : undefined;
        if (!t || (spec?.provider && !t.type.startsWith("prebuilt.")) || (spec?.provider && !t.type.endsWith("_search"))) {
          // Provider tools are dictionaries without .ainvoke; only Tavily-style tools can run directly.
        }
        if (!t) {
          ctx.warnings.push(`${n.data.label}: connect a tool to the Run Tool step.`);
          nodeFns.push(`# ${n.data.label}: no tool connected\nasync def ${fn}(state: State) -> dict:\n    return {}`);
        } else if (spec?.provider) {
          ctx.warnings.push(`${n.data.label}: ${spec.label} is executed by the model provider and can't be run directly.`);
          nodeFns.push(`# ${n.data.label}: ${spec.label} can only be used inside an LLM Call\nasync def ${fn}(state: State) -> dict:\n    return {}`);
        } else {
          usesJson = true;
          helpers.add("parse_value");
          helpers.add("render");
          if (!outVar) imports.from("langchain_core.messages", "AIMessage");
          ctx.needs.tools = true;
          const ref = `tools.${toolVar(ctx, t)}${isListTool(t) ? "[0]" : ""}`;
          nodeFns.push(
            `# ${n.data.label}: calls ${t.data.label} directly\nasync def ${fn}(${SIGP}) -> dict:\n    result = await ${ref}.ainvoke({\n${args.map((a) => `        ${py(a.key)}: parse_value(render(${py(a.value)}, state)),`).join("\n")}\n    })\n    text = result if isinstance(result, str) else json.dumps(result, default=str)\n    return {${outVar ? `${py(outVar)}: text` : '"messages": [AIMessage(text)]'}}`,
          );
        }
        break;
      }
      case "graph.set": {
        const rows = (cfg<KeyValue[]>(n, "assignments", []) ?? []).filter((a) => pyName(a.key, ""));
        nodeFns.push(
          `# ${n.data.label}\nasync def ${fn}(${SIGP}) -> dict:\n    return {\n${rows.map((a) => `        ${py(pyName(a.key))}: ${coerce(renderExpr(a.value), typeOfVar(pyName(a.key)))},`).join("\n")}\n    }`,
        );
        break;
      }
      case "graph.code": {
        const pyBody = String(cfg(n, "codePython", "") || "").trim();
        if (pyBody) {
          imports.from("langchain_core.messages", "AIMessage");
          if (/\bCommand\b/.test(pyBody)) imports.from("langgraph.types", "Command");
          // writer({...}) streams a custom event to clients (stream mode "custom").
          const prelude = /\bwriter\b/.test(pyBody) && !/get_stream_writer/.test(pyBody) ? "    writer = get_stream_writer()\n" : "";
          if (/\bwriter\b/.test(pyBody) || /get_stream_writer/.test(pyBody)) imports.from("langgraph.config", "get_stream_writer");
          nodeFns.push(`# ${n.data.label}: custom code\nasync def ${fn}(state: State) -> dict:\n${prelude}${indent(pyBody, 4)}`);
        } else {
          ctx.warnings.push(`${n.data.label}: add the Python body (or the step is a pass-through in Python exports).`);
          nodeFns.push(`# ${n.data.label}: no Python body — pass-through\nasync def ${fn}(state: State) -> dict:\n    return {}`);
        }
        break;
      }
      default:
        if (isAgentType(n.type)) {
          helpers.add("last_text");
          const all = cfg(n, "outputMode", "last") === "all";
          const recursion = n.type === "agent.react" ? Number(cfg(n, "maxIterations", 0)) : 0;
          const structured = (cfg<ParamDef[]>(n, "structured", []) ?? []).some((f) => f.name);
          const ret = all
            ? `"messages": result["messages"][len(state.get("messages", [])):]`
            : `"messages": result["messages"][-1:]`;
          const merged = structured ? `, **(result["structured_response"].model_dump() if hasattr(result.get("structured_response"), "model_dump") else result.get("structured_response") or {})` : "";
          nodeFns.push(
            `# ${n.data.label}\nasync def ${fn}(state: State) -> dict:\n    result = await agents.${ctx.v(n, "_agent")}.ainvoke({"messages": state.get("messages", [])}${recursion ? `, {"recursion_limit": ${recursion * 2 + 1}}` : ""})\n    return {${ret}${merged}}`,
          );
        }
    }

    const options: string[] = [];
    const retries = Number(n.data.config.retryAttempts) || 0;
    const timeoutMs = Number(n.data.config.timeoutMs) || 0;
    const ttl = Number(n.data.config.cacheTtl) || 0;
    if (retries > 0) {
      imports.from("langgraph.types", "RetryPolicy");
      options.push(`retry_policy=RetryPolicy(max_attempts=${retries + 1})`);
    }
    if (timeoutMs > 0) options.push(`timeout=${(timeoutMs / 1000).toFixed(3)}`);
    if (ttl > 0) {
      imports.from("langgraph.types", "CachePolicy");
      usesNodeCache = true;
      options.push(`cache_policy=CachePolicy(ttl=${ttl})`);
    }
    // LangGraph runs deferred nodes once nothing else is pending.
    if (cfg<boolean>(n, "defer", false)) options.push("defer=True");
    if (n.type === "graph.tools") {
      builder.push(`builder.add_node(${py(id)}, ${id}_tool_node${options.length ? `, ${options.join(", ")}` : ""})`);
    } else {
      builder.push(`builder.add_node(${py(id)}, ${fn}${options.length ? `, ${options.join(", ")}` : ""})`);
    }
    if (n.type === "graph.map") {
      builder.push(
        `builder.add_node(${py(`${id}_item`)}, ${id}_item)`,
        `builder.add_node(${py(`${id}_collect`)}, ${id}_collect)`,
        `builder.add_conditional_edges(${py(id)}, ${id}_send, [${py(`${id}_item`)}])`,
        `builder.add_edge(${py(`${id}_item`)}, ${py(`${id}_collect`)})`,
      );
    }
  }

  const exitName = (n: WorkflowNode) => (n.type === "graph.map" ? `${ctx.gName(n)}_collect` : ctx.gName(n));
  const inputNode = ctx.g.inputs()[0];
  if (inputNode && ctx.used.has(inputNode.id)) builder.push(`builder.add_edge(START, ${py(ctx.gName(inputNode))})`);

  // Graph-wide defaults from the Input node; per-node policies override them.
  const defaults: string[] = [];
  const dRetries = Number(inputNode?.data.config.defaultRetries) || 0;
  const dTimeout = Number(inputNode?.data.config.defaultTimeoutMs) || 0;
  const dTtl = Number(inputNode?.data.config.defaultCacheTtl) || 0;
  if (dRetries > 0) {
    imports.from("langgraph.types", "RetryPolicy");
    defaults.push(`retry_policy=RetryPolicy(max_attempts=${dRetries + 1})`);
  }
  if (dTimeout > 0) defaults.push(`timeout=${(dTimeout / 1000).toFixed(3)}`);
  if (dTtl > 0) {
    imports.from("langgraph.types", "CachePolicy");
    usesNodeCache = true;
    defaults.push(`cache_policy=CachePolicy(ttl=${dTtl})`);
  }
  const defaultsLine = defaults.length ? `builder.set_node_defaults(${defaults.join(", ")})\n` : "";
  const parallels = flow.filter((n) => n.type === "logic.parallel");
  const reachableFrom = (startId: string) => {
    const seen = new Set<string>();
    const stack = [startId];
    while (stack.length) {
      const x = stack.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      ctx.g.next(x).forEach((y) => stack.push(y.id));
    }
    return seen;
  };
  const joinedTargets = new Set<string>();
  for (const target of flow) {
    const incoming = ctx.project.workflow.edges.filter((e) => e.target === target.id && e.targetHandle === "in" && e.sourceHandle === "out" && ctx.used.has(e.source));
    if (incoming.length < 2) continue;
    const fromParallel = parallels.some((p) => {
      const reach = reachableFrom(p.id);
      return incoming.every((e) => reach.has(e.source)) && !incoming.some((e) => e.source === p.id);
    });
    if (fromParallel) {
      joinedTargets.add(target.id);
      builder.push(`# join: waits for every parallel branch\nbuilder.add_edge([${incoming.map((e) => py(exitName(ctx.g.node(e.source)!))).join(", ")}], ${py(ctx.gName(target))})`);
    }
  }
  for (const n of flow) {
    const outs = flowOutputs(n.type, n.data.config);
    const branching = outs.length > 1 || !!getComponent(n.type)?.branchesFrom;
    if (n.type === "logic.output") {
      builder.push(`builder.add_edge(${py(ctx.gName(n))}, END)`);
      continue;
    }
    if (branching) {
      const mapping = outs.map((h) => {
        const targets = ctx.g.next(n.id, h.id).map((t) => ctx.gName(t));
        return `${py(h.id)}: ${pylit(targets.length ? targets : ["__END__"])}`;
      });
      const mapName = `${ctx.gName(n)}_branches`;
      nodeFns.push(
        `# Where each branch of ${n.data.label} leads\n${mapName} = {${mapping.join(", ")}}\n\n\ndef ${ctx.gName(n)}_route(state: State):\n    return [END if t == "__END__" else t for t in ${mapName}.get(state.get("route", ""), [END])]`,
      );
      builder.push(`builder.add_conditional_edges(${py(ctx.gName(n))}, ${ctx.gName(n)}_route)`);
    } else {
      for (const t of ctx.g.next(n.id)) {
        if (joinedTargets.has(t.id)) continue;
        builder.push(`builder.add_edge(${py(exitName(n))}, ${py(ctx.gName(t))})`);
      }
    }
  }

  if (usesNodeCache) {
    const sqlite = inputNode && cfg(inputNode, "cacheBackend", "memory") === "sqlite";
    if (sqlite) {
      imports.from("langgraph.cache.sqlite", "SqliteCache");
      addDep(ctx, "langgraph-checkpoint-sqlite", ">=3.1.0");
    } else {
      imports.from("langgraph.cache.memory", "InMemoryCache");
    }
  }
  const breakBefore = flow.filter((n) => cfg<boolean>(n, "pauseBefore", false)).map((n) => ctx.gName(n));
  const breakAfter = flow.filter((n) => cfg<boolean>(n, "pauseAfter", false)).map((n) => ctx.gName(n));
  const hasBreakpoints = breakBefore.length + breakAfter.length > 0;
  if (hasBreakpoints && opts.singleAgent) {
    ctx.warnings.push("Breakpoints pause a multi-step graph between nodes; this workflow is one agent, so they were skipped.");
  } else if (hasBreakpoints && !opts.checkpointer) {
    ctx.warnings.push("Breakpoints need Conversation or Persistent memory so a paused run can resume; they were skipped.");
  }
  const compile = [
    opts.checkpointer ? "checkpointer=memory.checkpointer" : "",
    opts.store ? "store=memory.store" : "",
    usesNodeCache ? (inputNode && cfg(inputNode, "cacheBackend", "memory") === "sqlite" ? `cache=SqliteCache(path=".langgraph-cache.sqlite")` : "cache=InMemoryCache()") : "",
    hasBreakpoints && !opts.singleAgent && opts.checkpointer && breakBefore.length > 0 ? `interrupt_before=${pylit(breakBefore)}` : "",
    hasBreakpoints && !opts.singleAgent && opts.checkpointer && breakAfter.length > 0 ? `interrupt_after=${pylit(breakAfter)}` : "",
  ].filter(Boolean);
  if (compile.some((c) => c.includes("memory."))) ctx.needs.memory = true;
  if (usesModels) ctx.needs.models = true;
  if (ctx.needs.tools) imports.add("from src import tools");
  if (ctx.needs.mcp) imports.add("from src import mcp");
  if (ctx.needs.memory) imports.add("from src import memory");
  if (usesModels) imports.add("from src import models");
  if (ctx.nodes.some((n) => isAgentType(n.type))) imports.add("from src import agents");
  if (guardSlots.size) imports.from("src.guardrails", "check_guardrail");

  imports.add("import asyncio");
  if (usesJson) imports.add("import json");
  imports.from("typing", "Annotated");
  imports.from("typing", "Any");
  imports.from("typing", "TypedDict");
  imports.from("langchain_core.messages", "AnyMessage");
  imports.from("langgraph.graph", "END");
  imports.from("langgraph.graph", "START");
  imports.from("langgraph.graph", "StateGraph");
  imports.from("langgraph.graph.message", "add_messages");
  for (const h of helpers) imports.from("src.helpers", h);

  const stateLines = [
    "    messages: Annotated[list[AnyMessage], add_messages]",
    "    route: str",
    "    iterations: Annotated[dict[str, int], _merge_dicts]",
    ...mapNodes.map((m) => `    ${m.id}_results: Annotated[list[dict], _collect]`),
    ...variables.map((v) => `${v.description ? `    # ${v.description}\n` : ""}    ${pyName(v.name)}: ${stateVarType(v)}`),
  ];
  const body = `def _merge_dicts(prev, new):\n    return {**(prev or {}), **(new if isinstance(new, dict) else {})}\n\n\ndef _collect(prev, new):\n    if new is None:\n        return list(prev or [])\n    return [*(prev or []), *(new if isinstance(new, list) else [new])]\n\n\ndef _add(prev, new):\n    try:\n        return (prev or 0) + float(new or 0)\n    except (TypeError, ValueError):\n        return prev or 0\n\n\nclass State(TypedDict, total=False):\n${stateLines.join("\n")}${useCtx ? `\n\n\nclass Context(TypedDict, total=False):\n${ctxFields.map((c) => `    ${c.name}: ${c.type === "number" ? "float" : c.type === "boolean" ? "bool" : "str"}`).join("\n")}` : ""}\n\n\n${nodeFns.join("\n\n")}\n\n\nbuilder = StateGraph(State${useCtx ? ", context_schema=Context" : ""})\n${builder.join("\n")}\n\n\n${defaultsLine}graph = builder.compile(${compile.length ? compile.join(", ") : ""})\n`;

  if (opts.singleAgent) {
    const a = opts.singleAgent;
    return {
      flow,
      subProjects,
      usesNodeCache,
      guardNodes,
      file: {
        path: "src/graph.py",
        language: "python",
        content: `from src.agents import ${ctx.v(a, "_agent")}\n\n# ${a.data.label} is the whole app: ${a.type === "agent.deep" ? "create_deep_agent" : "create_agent"} already returns a\n# compiled LangGraph graph (invoke, stream, threads, interrupts), so it is\n# exported as is — no extra StateGraph around it.\ngraph = ${ctx.v(a, "_agent")}\n`,
      },
    };
  }
  return {
    flow,
    subProjects,
    usesNodeCache,
    guardNodes,
    file: { path: "src/graph.py", language: "python", content: `${imports}\n\n\n${body}` },
  };
}

function subRemembers(ctx: PyCtx, s: WorkflowNode) {
  return ctx.g.slot(s.id, "memory").some((m) => ["memory.conversation", "memory.checkpoint", "memory.persistent", "memory.shortTerm"].includes(m.type));
}
