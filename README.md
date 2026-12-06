# AgentsKit

**The canvas compiles to LangGraph.** AgentsKit is an open-source visual builder for LangChain agents: compose models, tools, memory, MCP servers and multi-agent flows on a canvas, test them against real models, then export a complete, typed LangGraph project in TypeScript, JavaScript or Python.

![AgentsKit builder](docs/builder.png)

Every node maps to a documented LangChain or LangGraph API. The export is not a sketch: it is a runnable project with a server, tests, a Dockerfile, a CLI and a time-travel interface over checkpoints.

## Why this exists

Most visual builders stop at the demo. The canvas works, but the exported code is a thin sketch you cannot own, extend or ship.

Hand-written LangGraph is the opposite: production-grade, but every state channel, interrupt and checkpointer is your responsibility.

AgentsKit treats the canvas as a compiler front end:

- One workflow IR (a JSON graph) feeds every target.
- A validator catches missing models, dangling branches, duplicate names, approvals without a checkpointer and unreachable nodes before export.
- Three code generators emit the same graph semantics, and a browser runtime executes that IR so you test what you will ship.
- A component is only marked ready when both generation and execution support it.

## What is inside

- **130 components across 11 categories** (125 ready, 5 marked soon).
- **18 chat model providers** through `initChatModel` / `init_chat_model`, plus any OpenAI-compatible endpoint.
- **30 prebuilt tools**, custom HTTP and API tools, typed PostgreSQL reads, workspace file access, MCP servers and Composio apps.
- **Composition**: ReAct and tool-calling agents, supervisors with sub-agents, Deep Agents with files and shell, Send fan-out, loops, routers, and subgraphs nested up to three levels.
- **Durable execution**: in-process, SQLite and Postgres checkpointers, long-term memory stores, summarisation and context editing.
- **Control flow**: conditions, LLM routers, human approval, ask-a-person interrupts, per-step breakpoints and deferred steps.
- **Guardrails and middleware**: prompt injection shield, blocked topics, LLM safety judge, secret leak shield, PII protection, moderation, rate limits, tool and model call limits, retries and fallbacks.
- **Testing**: live token, tool call, reasoning and custom event streams, a step-through trace scrubber, checkpoint replay, approval resume, and voice input with spoken replies.

## Architecture

```mermaid
flowchart LR
  A[Canvas<br/>React Flow] -->|edits| B[Builder store<br/>Zustand snapshots + undo]
  B --> C[Workflow IR<br/>nodes, edges, state, context]
  C --> D[Validator<br/>lib/workflow/validate]
  C --> E[Codegen<br/>TypeScript, JavaScript, Python]
  C --> F[Test runtime<br/>lib/runtime/execute]
  E --> G[Exported project<br/>LangGraph app, server, tests, Docker]
  F -->|NDJSON events| B
  B -->|spotlight, trace| A
```

The editor never executes user code. Test runs post the IR to `/api/run`, which rebuilds the graph with LangChain primitives and streams newline-delimited JSON events: node progress, tokens, reasoning, tool calls, usage, guardrail decisions and checkpoints. The canvas consumes that stream from the same store that drives undo, the inspector and the trace scrubber.

### Graph semantics, three targets

The generators share intent, not text. This table is the contract:

| Capability | TypeScript / JavaScript | Python |
| --- | --- | --- |
| State channels with reducers | `z.object` state, `ReducedValue` with reducer functions | `TypedDict` channels typed with `Annotated` and reducer helpers |
| Runtime context | `new StateGraph(State, Context)`, nodes read `config.context` | `context_schema=Context`, nodes take `Runtime[Context]` |
| Breakpoints | `interruptBefore` / `interruptAfter` | `interrupt_before` / `interrupt_after` |
| Deferred steps | `defer: true` | `defer=True` |
| Custom stream events | `writer()` with stream mode `custom` | `get_stream_writer()` |
| Checkpoints | `MemorySaver`, `SqliteSaver`, `PostgresSaver` with `setup()` | the same classes and calls |
| Subgraphs | compiled child graph invoked with parent state, 3 levels deep | the same |

### What an export contains

```text
src/
  graph.ts          StateGraph, nodes, edges, compile()
  models.ts         initChatModel factories
  tools.ts          tool() definitions and HTTP wrappers
  agents.ts         createAgent / supervisor / deep agent construction
  mcp.ts            MCP client setup
  knowledge.ts      loaders, splitters, vector stores, retrievers
  memory.ts         checkpointers and stores
  server.ts         Hono API: /v1/invoke, /v1/stream, /v1/events, /v1/threads/:id, /v1/resume
  visualize.ts      Mermaid rendering of the compiled graph
  index.ts          CLI runner with RUN_CONTEXT support
README.md           setup, deployment and API notes
GRAPH.md            Mermaid diagram and node reference
langgraph.json      LangGraph CLI descriptor
Dockerfile          multi-stage build
vercel.json         serverless entry
.env.example        every key the graph needs
```

The Python export mirrors this layout with FastAPI, `uv`, `pyproject.toml` and pytest. Both test scaffolds run structurally without API keys, and opt into live end-to-end runs with an environment flag.

![Python export](docs/export-python.png)

## Security model

- **No server-side storage.** Projects live in the browser. There is no account, database or upload of your graphs.
- **Keys never persist.** API keys typed for a test run exist in memory for that process, or in session storage if you explicitly opt in. They are never written to projects, local storage history or exported code. Export uses environment variables.
- **SSRF guard on test runs.** Outbound HTTP from the runtime blocks private and link-local addresses. Local model servers are reachable only when you set `AGENTSKIT_ALLOW_LOCAL_URLS=1`.
- **Bounded requests.** Run payloads are size-capped, and voice uploads are capped at 15 MB.
- **Guardrails are first-class components.** Injection shields, secret leak detection, PII redaction and rate limits are generated into the exported project, not just shown in the builder.

## Quick start

```bash
npm install
npm run dev
```

Node.js 20.9 or newer. Open http://localhost:3000. No key is needed to open templates, edit graphs or export code. Testing needs a provider key, entered in the Test panel.

## Repository map

| Path | Responsibility |
| --- | --- |
| `lib/workflow/` | Graph types, state helpers, provider and tool catalog, component registry, validator, migrations |
| `lib/codegen/` | TypeScript and JavaScript generation; `lib/codegen/python/` holds the Python generators (graph, agents, tools, RAG, server) |
| `lib/runtime/` | Test execution: graph build, agent streaming, checkpoints, guardrails, rate limits, requirements |
| `lib/builder/` | Editor store, undo/redo, auto-layout, grouping, recipes |
| `lib/store/` | Local persistence for projects, files, history and settings |
| `components/builder/` | Canvas, library, inspector, test panel, trace scrubber, tour, export dialog |
| `app/api/run/` | Streaming test endpoint that executes the IR |
| `app/api/voice/` | Speech-to-text and text-to-speech for the tester |
| `app/(app)/` | Routes: dashboard, agents, templates, history, settings, builder |

## Adding a component

The registry is the single source of truth. A new component is ready only when every consumer knows about it:

1. Describe it in `lib/workflow/registry.ts`: category, icon, ports, fields, defaults, availability.
2. Teach the TypeScript and JavaScript generator to emit it in `lib/codegen/generate.ts`.
3. Teach the Python generator in `lib/codegen/python/`.
4. Support it in the test runtime (`lib/runtime/build.ts` and friends), or mark it `availability: "planned"`.
5. Add validation rules if it has preconditions, for example approvals require a checkpointer.

## Contributing

Issues and pull requests are welcome. Before opening a PR:

- `npx tsc --noEmit` and `npm run lint` must be clean.
- `npm run build` must succeed.
- New dependencies need a reason in the PR description.
- Exported code is the product. If a generator change alters output, include a sample of the generated file in the PR.

## License

MIT. See [LICENSE](LICENSE).

## Credits

AgentsKit is built on open source work from the LangChain team. Exported projects use these libraries directly, and component and tool names follow their documentation so generated code matches the upstream APIs.

- [LangChain](https://github.com/langchain-ai/langchain) and LangChain.js (MIT): models, tools, middleware and agent construction
- [LangGraph](https://github.com/langchain-ai/langgraph) and LangGraph.js (MIT): graph runtime, persistence, interrupts and streaming
- [Deep Agents](https://github.com/langchain-ai/deepagents) (MIT): planning, filesystem backends and subagents
- [LangSmith](https://www.langchain.com/langsmith): optional tracing for exported projects

The editor canvas uses [React Flow](https://github.com/xyflow/xyflow) (MIT).

AgentsKit is an independent project. It is not affiliated with, sponsored by or endorsed by LangChain, Inc.
