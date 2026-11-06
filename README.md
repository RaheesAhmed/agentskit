# AgentsKit — Visual AI Agent Builder

Design AI agents and multi-agent systems on a visual canvas, test them against real models, and export clean Node.js code built on **LangChain.js**, **LangGraph.js**, **Deep Agents** and **MCP**.

No sign-up — projects and history are stored locally in your browser.

## Features

- **Visual builder** (`/builder/:id`) — drag-and-drop canvas with typed connection points, undo/redo, copy/paste, multi-select, auto-arrange, mini-map, zoom/fit, autosave and keyboard shortcuts.
- **47 components** across agents (createAgent, ReAct, tool-calling, supervisor, multi-agent, sub-agent, DeepAgent), models (OpenAI, Anthropic, Gemini, Groq, Mistral, Ollama), memory, tools, MCP, RAG, logic (routers, if/else, loops, parallel, human approval) and skills/plugins.
- **Validation** — missing models, dangling branches, duplicate names, approvals without a checkpointer, unreachable nodes.
- **Real test runs** — the `/api/run` route executes the workflow with LangChain on the server and streams node-by-node events, tool calls and errors. Components that can't run on a shared server (local files, databases, custom code, stdio MCP) are reported as skipped, never faked.
- **Code export** — a modular ES-module project (`models.js`, `tools.js`, `mcp.js`, `memory.js`, `agents.js`, `graph.js`, `index.js`) with `package.json`, `.env.example` and README, downloadable as a zip.
- **Templates, history and settings** — 8 editable templates, a local activity timeline, theme/editor preferences, and JSON backup/restore.

## Development

```bash
npm install
npm run dev
```

Open http://localhost:3000.

## Architecture

| Path | Responsibility |
| --- | --- |
| `lib/workflow/` | Graph data model, component registry, config schemas, validation |
| `lib/codegen/` | Node.js code generation and syntax highlighting |
| `lib/runtime/` | Server-side workflow execution (test runner) |
| `lib/builder/` | Editor state (Zustand), undo/redo, auto-layout |
| `lib/store/` | Local persistence for projects, history and settings |
| `components/builder/` | Canvas nodes/edges, library, inspector, test panel, export dialog |
| `app/` | Routes: `/`, `/dashboard`, `/agents`, `/templates`, `/history`, `/settings`, `/builder/[id]`, `/api/run` |

API keys entered for test runs stay in memory (or session storage if you opt in) and are never saved to projects or exported code.
