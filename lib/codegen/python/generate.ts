// Python + FastAPI export orchestrator: turns a workflow into a uv project.

import { WorkflowGraph, cfg } from "../../workflow/graph";
import { flowOutputs } from "../../workflow/registry";
import { migrateWorkflow } from "../../workflow/migrate";
import { voiceConfig } from "../../workflow/voice";
import { workflowContext } from "../../workflow/state";
import type { Project, WorkflowNode } from "../../workflow/types";
import { toIdent } from "../../utils";
import type { GeneratedFile, GeneratedProject, GenerateOptions } from "../generate";
import { Namer } from "./base";
import { GUARDRAILS_PY, HELPERS_PY } from "./runtime";
import { buildGraph } from "./graph";
import { buildAgents } from "./agents";
import { buildKnowledge, buildMcp, buildModels } from "./sections-rag";
import { buildMemory, buildTools } from "./sections-tools";
import { buildServer } from "./server";

export function generatePythonProject(input: Project, opts: GenerateOptions = {}): GeneratedProject {
  const project = { ...input, workflow: migrateWorkflow(input.workflow) };
  const g = new WorkflowGraph(project.workflow);
  const used = g.usedNodes();
  const nodes = project.workflow.nodes.filter((n) => used.has(n.id));
  const flow = g.flowNodes().filter((n) => used.has(n.id));
  const deps = new Map<string, string>([
    ["langchain", ">=1.0.0"],
    ["langgraph", ">=1.0.0"],
    ["python-dotenv", ">=1.0.1"],
  ]);
  const devDeps = new Map<string, string>([
    ["pytest", ">=8.0.0"],
    ["pytest-asyncio", ">=0.24.0"],
  ]);
  const env = new Map<string, string>();
  const warnings: string[] = [];
  const names = new Namer();
  const graphNames = new Namer();
  const variable = (n: WorkflowNode, suffix = "") => {
    const base = cfg<string>(n, "name", "") || n.data.label;
    const word = suffix.replace(/^_/, "");
    const skip = word && toIdent(base).endsWith(word);
    return names.get(n.id + suffix, skip ? base : base + suffix);
  };

  const ctx = {
    project,
    g,
    nodes,
    used,
    flow,
    v: variable,
    gName: (n: WorkflowNode) => graphNames.get(n.id, cfg<string>(n, "name", "") || n.data.label),
    deps,
    devDeps,
    env,
    warnings,
    uploads: opts.uploads ?? {},
    resolveProject: opts.resolveProject,
    depth: opts.depth ?? 0,
    dataFiles: [] as GeneratedFile[],
    dataPathFor: new Map<string, string>(),
    toolVars: new Map<string, string>(),
    mcpContextNodes: new Set<string>(),
    skills: [] as GeneratedFile[],
    needs: { models: false, tools: false, mcp: false, mcpContext: false, memory: false, agents: false },
  };

  const modelsFile = buildModels(ctx);
  const knowledge = buildKnowledge(ctx);
  const mcp = buildMcp(ctx);
  const tools = buildTools(ctx);
  const memory = buildMemory(ctx);
  const agents = buildAgents(ctx, { checkpointer: memory.checkpointer, store: memory.store });
  const singleAgent = agents.singleAgent;
  const graph = buildGraph(ctx, { singleAgent, checkpointer: memory.checkpointer, store: memory.store });
  const inputNode = g.inputs()[0];
  if (singleAgent && ["defaultRetries", "defaultTimeoutMs", "defaultCacheTtl"].some((k) => Number(inputNode?.data.config[k]) > 0)) {
    ctx.warnings.push("Graph defaults apply to multi-step workflows. This workflow is one agent, so the Input defaults are not used.");
  }
  const outputNode = g.outputs()[0];
  const hasBreakpointNodes = !singleAgent && !!memory.checkpointer && flow.some((n) => cfg(n, "pauseBefore", false) || cfg(n, "pauseAfter", false));
  const hasApproval = hasBreakpointNodes || flow.some((n) => n.type === "logic.approval" || n.type === "graph.askHuman") || nodes.some((n) => n.type === "middleware.humanInTheLoop");
  const ctxFields = singleAgent ? [] : workflowContext(project.workflow);
  if (singleAgent && workflowContext(project.workflow).length) warnings.push("Run context only applies to multi-step graphs; this workflow is one agent, so it was skipped.");
  const voice = voiceConfig(project.workflow);
  const serverFiles = buildServer(ctx, {
    checkpointer: memory.checkpointer,
    store: memory.store,
    canResume: hasApproval && memory.checkpointer,
    sample: inputNode ? cfg(inputNode, "sample", "Hello!") : "Hello!",
    recursionLimit: Math.max(1, Number(inputNode?.data.config.recursionLimit) || 50),
    durability: ["exit", "async", "sync"].includes(String(inputNode?.data.config.durability)) ? String(inputNode?.data.config.durability) : "async",
    hasApproval,
    voice,
    singleAgent: !!singleAgent,
    outFormat: outputNode ? cfg(outputNode, "format", "text") : "text",
    flow,
    nodeNames: flow.map((n) => ctx.gName(n)),
  });

  const files: GeneratedFile[] = [
    { path: "src/__init__.py", content: "", language: "python" },
    { path: "src/subgraphs/__init__.py", content: "", language: "python" },
    { path: "src/helpers.py", content: HELPERS_PY, language: "python" },
    { path: "src/guardrails.py", content: GUARDRAILS_PY, language: "python" },
  ];
  if (modelsFile) files.push(modelsFile);
  if (knowledge.file) files.push(knowledge.file);
  if (mcp.file) files.push(mcp.file);
  if (tools.file) files.push(tools.file);
  if (memory.file) files.push(memory.file);
  if (agents.file) files.push(agents.file);
  files.push(graph.file, ...serverFiles);
  files.push(
    ...nodes
      .filter((n) => n.type === "skill.add")
      .map((s) => {
        const slug = toIdent(cfg(s, "name", "skill"), "skill").replace(/_/g, "-");
        return {
          path: `skills/${slug}/SKILL.md`,
          language: "markdown" as const,
          content: `---\nname: ${slug}\ndescription: ${String(cfg(s, "description", "")).replace(/\n/g, " ")}\n---\n\n${cfg(s, "instructions", "")}\n`,
        };
      }),
  );
  files.push(...ctx.skills, ...ctx.dataFiles);

  // Sub-workflows: copy each child's src/ modules under src/subgraphs/<slug>/ and
  // point their absolute "from src." imports at the copied package.
  for (const [slug, child] of graph.subProjects) {
    const sub = generatePythonProject(child, { ...opts, depth: (opts.depth ?? 0) + 1 });
    const skip = new Set(["src/index.py", "src/server.py", "src/voice.py", "src/voice_server.py", "src/time_travel.py", "src/visualize.py"]);
    for (const f of sub.files) {
      if (f.path.startsWith("src/") && !skip.has(f.path) && !f.path.startsWith("tests/")) {
        const content = f.language === "python"
          ? f.content.replace(/from src\./g, `from src.subgraphs.${slug}.`).replace(/from src import /g, `from src.subgraphs.${slug} import `)
          : f.content;
        files.push({ ...f, path: `src/subgraphs/${slug}/${f.path.slice(4)}`, content });
      } else if (f.path.startsWith("data/") || f.path.startsWith("skills/")) {
        files.push(f);
      }
    }
    for (const [name, version] of Object.entries(sub.dependencies)) if (!deps.has(name)) deps.set(name, version);
    for (const e of sub.envVars) if (!env.has(e.name)) env.set(e.name, `${e.description} (${child.name})`);
    warnings.push(...sub.warnings.map((w) => `${child.name}: ${w}`));
  }

  // Root files.
  const deduped = files.filter((f, i) => files.findIndex((x) => x.path === f.path) === i);
  const envVars = [...env].map(([name, description]) => ({ name, description }));
  const dependencyLines = [...deps].sort(([a], [b]) => a.localeCompare(b)).map(([name, version]) => `${name}${version === "latest" ? "" : version}`);
  const packageName = toIdent(project.name, "agent").replace(/_/g, "-");
  const pyproject = `[project]
name = ${JSON.stringify(packageName)}
version = "0.1.0"
description = ${JSON.stringify(project.description || "A LangChain + LangGraph agent exported from AgentsKit")}
requires-python = ">=3.11"
dependencies = [
${dependencyLines.map((d) => `  ${JSON.stringify(d)},`).join("\n")}
]

[dependency-groups]
dev = [
${[...devDeps].sort(([a], [b]) => a.localeCompare(b)).map(([name, version]) => `  ${JSON.stringify(`${name}${version === "latest" ? "" : version}`)},`).join("\n")}
]

[tool.uv]
package = false

[tool.pytest.ini_options]
asyncio_mode = "auto"
asyncio_default_fixture_loop_scope = "function"
pythonpath = ["."]
testpaths = ["tests"]
`;
  deduped.push(
    { path: "pyproject.toml", content: pyproject, language: "text" },
    {
      path: "Dockerfile",
      content: `# Builds with uv from pyproject.toml (no lockfile needed).
FROM ghcr.io/astral-sh/uv:python3.12-bookworm-slim

WORKDIR /app
ENV UV_COMPILE_BYTECODE=1 \\
    UV_LINK_MODE=copy

COPY . .
RUN uv sync --no-dev

EXPOSE 8000
CMD ["uv", "run", "uvicorn", "src.server:app", "--host", "0.0.0.0", "--port", "8000"]
`,
      language: "text",
    },
    { path: ".dockerignore", content: ".venv\n.env\n.git\n__pycache__\n.pytest_cache\ntests\n", language: "text" },
    {
      path: ".env.example",
      content: `# Copy to .env and fill in your keys: cp .env.example .env\n${envVars.map((e) => `${e.name}=\n# ${e.description}`).join("\n\n")}${envVars.length ? "\n" : ""}${ctxFields.length ? `\n# Per-run values your prompts read as {{name}} (JSON)\n# RUN_CONTEXT={"${ctxFields[0].name}":"..."}\n` : ""}`,
      language: "shell",
    },
    { path: ".gitignore", content: ".venv\n__pycache__/\n*.pyc\n.env\n.pytest_cache/\ncheckpoints.db\nruns/\n", language: "text" },
    {
      path: "langgraph.json",
      content: `${JSON.stringify({ dependencies: [], graphs: { agent: "./src/graph.py:graph" }, env: ".env" }, null, 2)}\n`,
      language: "json",
    },
    { path: "GRAPH.md", content: mermaid(g, flow, ctx.gName, project.name), language: "markdown" },
    {
      path: "README.md",
      content: readme(project, envVars, warnings, {
        hasApproval,
        voice: !!voice,
        checkpointer: memory.checkpointer,
        canResume: hasApproval && memory.checkpointer,
        python: "3.11+",
        singleAgent: !!singleAgent,
        files: deduped.map((f) => f.path),
      }),
      language: "markdown",
    },
  );

  return {
    files: deduped,
    dependencies: Object.fromEntries([...deps].sort(([a], [b]) => a.localeCompare(b))),
    devDependencies: Object.fromEntries([...devDeps].sort(([a], [b]) => a.localeCompare(b))),
    envVars,
    warnings: [...new Set(warnings)],
    language: "py",
  };
}

function mermaid(g: WorkflowGraph, flow: WorkflowNode[], gName: (n: WorkflowNode) => string, name: string) {
  const label = (n: WorkflowNode) => JSON.stringify(`${n.data.label} (${n.type})`);
  const lines = ["```mermaid", "graph TD", `  %% ${name.replace(/\n/g, " ")}`];
  for (const n of flow) {
    lines.push(`  ${gName(n)}[${label(n)}]`);
    const outs = flowOutputs(n.type, n.data.config);
    const handles = outs.length > 1 ? outs : [{ id: "out", label: "" }];
    for (const h of handles) {
      for (const t of g.next(n.id, handles.length > 1 ? h.id : undefined)) {
        lines.push(`  ${gName(n)} -->${h.label ? `|${String(h.label).replace(/\|/g, "/")}|` : ""} ${gName(t)}`);
      }
    }
  }
  lines.push("```", "");
  lines.push(
    "Open the diagram in [Mermaid Live](https://mermaid.live) or run `uv run python -m src.visualize` to print the graph LangGraph compiled (it includes the internal tool nodes).",
  );
  return `${lines.join("\n")}\n`;
}

function readme(
  project: Project,
  envVars: { name: string; description: string }[],
  warnings: string[],
  o: { hasApproval: boolean; voice: boolean; checkpointer: boolean; canResume: boolean; python: string; singleAgent: boolean; files: string[] },
) {
  const name = project.name.replace(/\n/g, " ");
  const env = envVars.length
    ? `\n${envVars.map((e) => `- \`${e.name}\` — ${e.description}`).join("\n")}\n`
    : "\nThis workflow doesn't need API keys.\n";
  const endpoints = [
    "| `GET /health` | Liveness probe |",
    "| `POST /v1/invoke` | Runs the agent and returns `{ thread_id, output, structured?, interrupt? }` |",
    "| `POST /v1/stream` | Server-Sent Events: `token`, `reasoning`, `tool_call_delta`, `tool_start`, `tool_end`, `usage`, `structured`, `interrupt`, `done` (sub-agent events carry `subagent`) |",
    "| `POST /v1/events` | The raw LangGraph stream: every mode (values, updates, messages, tools, tasks, checkpoints, custom) with sub-agents; event = mode, data = `{ namespace, data }` |",
    o.checkpointer ? "| `GET /v1/threads/{thread_id}` | Conversation history of a thread |" : "",
    o.canResume ? "| `POST /v1/resume` | Answers an approval and continues |" : "",
  ].filter(Boolean);
  return `# ${name}

${project.description || "A LangChain + LangGraph agent, exported from AgentsKit."}

Runs on Python ${o.python} with [uv](https://docs.astral.sh/uv/) for dependencies and [FastAPI](https://fastapi.tiangolo.com/) for HTTP. The graph is built with [LangGraph](https://docs.langchain.com/oss/python/langgraph/overview); agents use ${o.singleAgent ? "[Deep Agents](https://docs.langchain.com/oss/python/deepagents/overview) or `create_agent`" : "`create_agent` and Deep Agents"}.

## Run it

\`\`\`bash
uv sync                                # create .venv and install dependencies
cp .env.example .env                   # then paste your keys into .env
uv run python -m src.index "Hello!"    # run once from the command line
uv run uvicorn src.server:app --reload --port 8000   # start the HTTP API
\`\`\`

The API is at http://localhost:8000 (interactive docs at /docs).

\`\`\`bash
curl -X POST http://localhost:8000/v1/invoke \\
  -H "Content-Type: application/json" \\
  -d '{"message": "Hello!", "thread_id": "demo"}'
\`\`\`

Set \`API_KEY\` to require \`Authorization: Bearer <API_KEY>\` on \`/v1\` routes.
${o.hasApproval && !o.checkpointer ? "\n> Approvals need checkpoint memory so the run can pause and resume; add Conversation or Persistent Memory to the workflow.\n" : ""}
## Environment
${env}
## HTTP API

| Route | Purpose |
|---|---|
${endpoints.join("\n")}

## Project layout

\`\`\`
src/
  graph.py          LangGraph state, nodes and routing
  agents.py         ${o.singleAgent ? "The agent" : "Agents and sub-agents (create_agent / create_deep_agent)"}
  models.py         Model clients (init_chat_model)
  tools.py          Tools (custom, HTTP, database, files, RAG, MCP)
  knowledge.py      Document loaders, splitters, embeddings and vector store
  memory.py         Checkpointer and long-term store
  mcp.py            MCP servers and their tools
  helpers.py        Shared utilities (env, HTTP, files, memory tools, guardrails)
  guardrails.py     Guardrail checks and middleware
  server.py         FastAPI app
  index.py          Command-line entry point
  visualize.py      Prints the graph as Mermaid
  voice.py          Speech-to-text and text-to-speech (OpenAI)${o.voice ? "\n  voice_server.py   Hold-to-talk web app" : ""}${o.checkpointer ? "\n  time_travel.py    List, replay and fork checkpoints" : ""}
tests/test_graph.py Structural test (no API keys) plus an opt-in end-to-end test
\`\`\`

## Test, visualize and time travel

\`\`\`bash
uv run pytest                  # structural tests, no API keys needed
RUN_E2E=1 uv run pytest        # also calls the real models with the sample input
uv run python -m src.visualize # print the compiled graph as Mermaid
${o.checkpointer ? "uv run python -m src.time_travel                 # list checkpoints\nuv run python -m src.time_travel <checkpoint_id>    # replay from a checkpoint\n" : ""}\`\`\`

**LangGraph Studio.** Add the CLI to the project and start it with uv:

\`\`\`bash
uv add --dev "langgraph-cli[inmem]"
uv run langgraph dev
\`\`\`

Studio opens with the graph, where you can chat, inspect state at every step, and rewind or fork from any checkpoint. \`langgraph.json\` also makes the project deployable to [LangSmith Deployment](https://docs.langchain.com/langsmith/deployment) as is.

## Docker

\`\`\`bash
docker build -t ${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent"} .
docker run --env-file .env -p 8000:8000 ${name.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "agent"}
\`\`\`

The image installs dependencies with \`uv sync --no-dev\` and serves \`src.server:app\`.

## Notes${warnings.length ? "\n" : ""}
${warnings.length ? warnings.map((w) => `- ${w}`).join("\n") : "\nAll steps were translated one to one."}
`;
}
