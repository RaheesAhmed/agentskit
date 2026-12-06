# AgentsKit

A visual builder for LangChain agents. Compose models, tools, memory, MCP servers and multi-agent flows on a canvas, test them against real models, and export a runnable TypeScript, JavaScript or Python project.

![AgentsKit builder](docs/builder.png)

Projects are stored in your browser. No account and no server-side storage.

## Capabilities

- **Agents**: createAgent, ReAct, tool calling, supervisor, multi-agent and sub-agent patterns, plus Deep Agents with files, shell access and skills.
- **Models**: 17 chat model providers through `initChatModel` / `init_chat_model`, plus any OpenAI-compatible endpoint.
- **Tools and apps**: 29 prebuilt tools, custom HTTP and API tools, typed PostgreSQL reads, workspace file access, MCP servers and 500+ apps through Composio.
- **Knowledge and memory**: document uploads with retrieval (PDF, Markdown, CSV, JSON, HTML), checkpointers on Postgres, SQLite, Redis or MongoDB, long-term stores, summarisation and context editing.
- **Control flow**: conditions, LLM routers, loops, human approval and ask-a-person interrupts, Send fan-out, subgraphs and time travel over checkpoints.
- **Guardrails and middleware**: prompt injection shield, blocked topics, LLM safety judge, secret leak shield, PII protection, moderation, rate limits, tool and model call limits, retries and fallbacks.
- **Testing**: run a workflow inside the builder with live token, tool call and graph event streams, inspect every step, approve tool calls and resume from the checkpoint.
- **Validation**: missing models, dangling branches, duplicate names, approvals without a checkpointer and unreachable nodes are flagged before export.

## Code export

| Target | Stack | Ships with |
| --- | --- | --- |
| TypeScript | LangChain.js, LangGraph.js | Strict `tsconfig`, tsx runner, Hono API server, Vitest, Dockerfile, Vercel entry |
| JavaScript | LangChain.js, LangGraph.js | The same project as ES modules |
| Python | LangChain, LangGraph, FastAPI, uv | FastAPI server, pytest, `pyproject.toml`, uv Dockerfile, `langgraph.json` |

Every export is split into focused modules (models, tools, MCP, knowledge, memory, agents, graph), with `.env.example`, a README, a Mermaid diagram and a time-travel CLI. The Python server exposes `/v1/invoke`, `/v1/stream`, `/v1/events`, `/v1/threads/{id}` and `/v1/resume`.

![Python export](docs/export-python.png)

## Quick start

```bash
npm install
npm run dev
```

Requires Node.js 20.9 or newer. Open http://localhost:3000.

## Architecture

| Path | Responsibility |
| --- | --- |
| `lib/workflow/` | Graph model, provider and tool catalog, component registry, validation |
| `lib/codegen/` | Code generation for TypeScript, JavaScript and Python, plus syntax highlighting |
| `lib/runtime/` | Server-side workflow execution for test runs |
| `lib/builder/` | Editor state, undo/redo, auto-layout |
| `lib/store/` | Local persistence for projects, history and settings |
| `components/builder/` | Canvas, library, inspector, test panel, export dialog |
| `app/` | Routes: `/`, `/dashboard`, `/agents`, `/templates`, `/history`, `/settings`, `/builder/[id]`, `/api/run` |

API keys entered for test runs stay in memory (or session storage if you opt in) and are never saved to projects or exported code.

## Self-hosting

Test runs block private and local network addresses. To test against local models (Ollama, LM Studio, vLLM) through the Custom provider, set `AGENTSKIT_ALLOW_LOCAL_URLS=1`.

## Credits

AgentsKit is built on open source work from the LangChain team. Exported projects use these libraries directly, and the component and tool names follow their documentation so generated code matches the upstream APIs.

- [LangChain](https://github.com/langchain-ai/langchain) and LangChain.js (MIT): models, tools, middleware and agent construction
- [LangGraph](https://github.com/langchain-ai/langgraph) and LangGraph.js (MIT): graph runtime, persistence, interrupts and streaming
- [Deep Agents](https://github.com/langchain-ai/deepagents) (MIT): planning, filesystem backends and subagents
- [LangSmith](https://www.langchain.com/langsmith): optional tracing for exported projects

The editor canvas uses [React Flow](https://github.com/xyflow/xyflow) (MIT).

AgentsKit is an independent project. It is not affiliated with, sponsored by or endorsed by LangChain, Inc.
