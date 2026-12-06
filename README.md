# AgentsKit — Visual AI Agent Builder

Design AI agents and multi-agent systems on a visual canvas, test them against real models, and export clean code — **TypeScript**, **JavaScript** or **Python + FastAPI** — built on **LangChain**, **LangGraph**, **Deep Agents** and **MCP**.

No sign-up — projects and history are stored locally in your browser.

## Features

- **Visual builder** (`/builder/:id`) — drag-and-drop canvas with typed connection points, undo/redo, copy/paste, multi-select, auto-arrange, mini-map, zoom/fit, autosave and keyboard shortcuts.
- **100+ components**: agents (createAgent, ReAct, tool-calling, supervisor, multi-agent, sub-agent, DeepAgent), **17 chat model providers** (every `initChatModel` provider plus any OpenAI-compatible endpoint), **29 prebuilt LangChain tools** (Tavily, Exa, Perplexity, Brave, DuckDuckGo, SerpAPI, Wikipedia, Wolfram Alpha, Google Places, DALL·E, and OpenAI/Claude/Gemini built-in tools), **500+ apps via Composio** (Gmail, Slack, GitHub, Notion, Calendar…), memory, MCP, RAG with document uploads, logic and skills/plugins.
- **Beginner-friendly builder** — one searchable step library grouped in plain language (AI agents, models, tools & apps, knowledge, memory, guardrails, logic), popular starting points, a one-click "Start with an AI agent" that wires Input → Agent → Output, and a Getting started checklist.
- **Guardrails** — Prompt Injection Shield, Blocked Topics, AI Safety Judge (LLM-as-judge with your policy), Secret Leak Shield, Custom Pattern and Length Limit. Plug them into any agent's Middleware slot (checks input and/or output) or use a **Guardrail Check** step with Pass / Blocked branches. Same code runs in test runs and in the export.
- **LangGraph capabilities** — checkpointers on Postgres, SQLite, Redis or MongoDB; stores on Postgres, Redis or MongoDB; durability modes and recursion limit; per-step retry policy, timeout and node cache (fault tolerance); **Ask a Person** interrupts that collect typed answers; **For Each** fan-out with the Send API (map-reduce); **Sub-workflows** that run another saved workflow as a subgraph; and **time travel** — replay any step of a test run, or edit its state and fork.
- **Step output inspector** — after a run, every step shows a badge; click it for its input and output as JSON, a table or text, with copy and step-by-step navigation.
- **Middleware on every agent** — human approval for tools, PII protection, moderation, model/tool call limits, retries, model fallback, context editing, LLM tool selection, to-do planning, Anthropic prompt caching and custom hooks.
- **Structured output** — agents return typed fields that become workflow variables; DeepAgents get state, store, disk or shell backends, memory files and protected paths.
- **Voice agents** — turn on voice on the Input step to talk to your agent in the test panel and hear it answer (speech-to-text → workflow → text-to-speech). The export includes a push-to-talk voice server.
- **Observe & deploy** — optional LangSmith tracing for test runs; exports include `langgraph.json` for LangGraph Studio and LangSmith Deployment, plus LangSmith tracing settings.
- **Three ways to build** — ready-made agents (LangChain `createAgent`), **custom LangGraph agents** from building blocks (LLM Call with tool routing, Execute Tools / `ToolNode`, Run Tool, Set Variables, Custom Code, routers and loops over typed workflow variables), and long-running **Deep Agents** with sub-agents and skills.
- **Connections that just work** — drop a connection anywhere on a node and it snaps to the matching handle; valid targets light up while you drag.
- **Document uploads** — PDF, Markdown, text, CSV, JSON and HTML are parsed in the browser, stored in IndexedDB, used by test runs and bundled into the export.
- **Validation** — missing models, dangling branches, duplicate names, approvals without a checkpointer, unreachable nodes.
- **Real test runs with live streaming** — the `/api/run` route executes the workflow with LangChain on the server and streams every LangGraph stream mode: LLM text and reasoning tokens, tool-call arguments as the model writes them, tool results, token usage and every internal step, shown live and in an Events tab. Click any step afterwards to inspect its input, output and tool calls. Tool approvals pause the run and resume from the agent's checkpoint; long-term memory persists across test runs in your browser. Only components that execute arbitrary code (Custom Code, custom middleware, Python), npm plugins and local skill folders are limited to exported code.
- **Production controls** — per-model retries, timeouts, max parallel requests and response caching; a requests-per-minute Rate Limit middleware; model/tool call limits, fallbacks and retries.
- **Ready to deploy** — the Node export includes a Hono API server, Dockerfile, `vercel.json` + `api/` entry for Vercel, Vitest tests, a Mermaid diagram (`GRAPH.md`, `npm run graph`) and a time-travel CLI (`npm run history`). The Python export ships a FastAPI server (`/v1/invoke`, SSE streaming, threads, resume), a uv-managed project (`pyproject.toml`, `uv sync`), a uv Dockerfile, pytest tests and the same `langgraph.json` for LangGraph Studio.
- **Code export** — pick **TypeScript**, **JavaScript** or **Python**: models, tools, MCP, knowledge, memory, agents and a LangGraph graph, with `.env.example` and README, downloadable as a zip.
- **Templates, history and settings** — 18 editable templates (Groq by default), including eight end-to-end showcases that together use every component: Travel Concierge, Content Studio, Secure Support Desk, Investment Committee, LangChain Docs Expert, Deep Research Analyst, Incident Analyst and Release Manager; a local activity timeline, theme/editor preferences, and JSON backup/restore.

## Development

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Architecture

| Path | Responsibility |
| --- | --- |
| `lib/workflow/` | Graph data model, provider & tool catalog, component registry, validation |
| `lib/codegen/` | Code generation (TypeScript, JavaScript and Python/FastAPI) and syntax highlighting |
| `lib/runtime/` | Server-side workflow execution (test runner) |
| `lib/builder/` | Editor state (Zustand), undo/redo, auto-layout |
| `lib/store/` | Local persistence for projects, history and settings |
| `components/builder/` | Canvas nodes/edges, library, inspector, test panel, export dialog |
| `app/` | Routes: `/`, `/dashboard`, `/agents`, `/templates`, `/history`, `/settings`, `/builder/[id]`, `/api/run` |

API keys entered for test runs stay in memory (or session storage if you opt in) and are never saved to projects or exported code.

### Self-hosting

Test runs block private and local network addresses. If you run AgentsKit yourself and want to test against local models (Ollama, LM Studio, vLLM) via the Custom provider, set `AGENTSKIT_ALLOW_LOCAL_URLS=1`.
