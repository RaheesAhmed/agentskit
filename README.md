# AgentsKit

**Design agents visually. Export real LangGraph code.**

AgentsKit is an open source visual builder for LangChain agents. Compose models, tools, memory, MCP servers and multi agent flows on a canvas, test them against real models, then export a complete, typed LangGraph project in TypeScript, JavaScript or Python.

![AgentsKit builder](docs/builder.png)

Every node maps to a documented LangChain or LangGraph API. The export is a runnable project with a server, tests, a Dockerfile, a CLI and checkpoint time travel.

## Why AgentsKit

Many visual builders stop at the demo, leaving you with code that is hard to own, extend or ship. Writing LangGraph by hand gives you full control, but every state channel, interrupt and checkpointer is your responsibility.

AgentsKit gives you both by treating the canvas as a compiler front end:

* **One source of truth.** A single workflow graph in JSON feeds every target.
* **Validation before export.** It catches missing models, dangling branches, duplicate names, unreachable nodes and approvals without a checkpointer.
* **Test what you ship.** Three code generators and a browser runtime follow the same graph semantics.
* **Honest component status.** A component is marked ready only when both generation and execution support it.

## Features

| Area | What you get |
| --- | --- |
| Components | 130 across 11 categories (125 ready, 5 coming soon) |
| Models | 18 chat model providers, plus any OpenAI compatible endpoint |
| Tools | 30 prebuilt tools, custom HTTP and API tools, typed PostgreSQL reads, workspace files, MCP servers and Composio apps |
| Agents | ReAct and tool calling agents, supervisors, Deep Agents, parallel fan out, loops, routers and subgraphs up to three levels |
| Durability | In memory, SQLite and Postgres checkpointers, long term memory, summarisation and context editing |
| Control flow | Conditions, LLM routers, human approval, interrupts, breakpoints and deferred steps |
| Guardrails | Prompt injection shield, blocked topics, safety judge, secret leak shield, PII protection, moderation, rate limits, call limits, retries and fallbacks |
| Testing | Live streaming, trace scrubber, checkpoint replay, approval resume and voice chat |

## Quick Start

Requires Node.js 20.9 or newer.

```bash
git clone https://github.com/RaheesAhmed/agentskit.git
cd agentskit
npm install
npm run dev
```

Open http://localhost:3000. You can open templates, edit graphs and export code without an API key. To test an agent, enter a provider key in the Test panel.

## Architecture

```mermaid
flowchart LR
  A[Canvas<br/>React Flow] -->|edits| B[Builder store<br/>Zustand snapshots and undo]
  B --> C[Workflow IR<br/>nodes, edges, state, context]
  C --> D[Validator<br/>lib/workflow/validate]
  C --> E[Codegen<br/>TypeScript, JavaScript, Python]
  C --> F[Test runtime<br/>lib/runtime/execute]
  E --> G[Exported project<br/>LangGraph app, server, tests, Docker]
  F -->|NDJSON events| B
  B -->|spotlight, trace| A
```

The editor never executes user code. A test run sends the workflow graph to `/api/run`, which rebuilds it with LangChain primitives and streams JSON events line by line: node progress, tokens, reasoning, tool calls, usage, guardrail decisions and checkpoints.

### One graph, three languages

| Capability | TypeScript and JavaScript | Python |
| --- | --- | --- |
| State reducers | `z.object` state with `ReducedValue` | `TypedDict` with `Annotated` |
| Runtime context | `new StateGraph(State, Context)` | `context_schema=Context` |
| Breakpoints | `interruptBefore`, `interruptAfter` | `interrupt_before`, `interrupt_after` |
| Deferred steps | `defer: true` | `defer=True` |
| Custom stream events | `writer()` | `get_stream_writer()` |
| Checkpoints | `MemorySaver`, `SqliteSaver`, `PostgresSaver` | Same classes |
| Subgraphs | Compiled child graph, up to 3 levels | Same |

## Exported Project

```text
src/
  graph.ts          StateGraph, nodes, edges, compile()
  models.ts         Model factories
  tools.ts          Tool definitions and HTTP wrappers
  agents.ts         Agent, supervisor and Deep Agent setup
  mcp.ts            MCP client setup
  knowledge.ts      Loaders, splitters, vector stores, retrievers
  memory.ts         Checkpointers and stores
  server.ts         Hono API for invoke, stream, events, threads and resume
  visualize.ts      Mermaid diagram of the compiled graph
  index.ts          CLI runner
README.md           Setup, deployment and API notes
GRAPH.md            Graph diagram and node reference
langgraph.json      LangGraph CLI descriptor
Dockerfile          Multi stage build
vercel.json         Serverless entry
.env.example        Every key the graph needs
```

The Python export follows the same layout using FastAPI, `uv`, `pyproject.toml` and pytest. Tests check structure without API keys, and live end to end runs can be enabled with an environment flag.

![Python export](docs/export-python.png)

## Security

* **No server side storage.** Projects stay in your browser. There is no account, database or graph upload.
* **Keys are never saved to projects or exports.** Test keys stay in memory, or in session storage if you opt in. Exported code reads environment variables.
* **SSRF protection.** Test runs block private and local network addresses. To use a local model server, set `AGENTSKIT_ALLOW_LOCAL_URLS=1`.
* **Bounded requests.** Run payloads are size capped and voice uploads are limited to 15 MB.
* **Guardrails in your export.** Injection shields, secret leak detection, PII redaction and rate limits are generated into your project.

## Project Structure

| Path | Responsibility |
| --- | --- |
| `lib/workflow/` | Graph types, catalogs, component registry, validator, migrations |
| `lib/codegen/` | TypeScript, JavaScript and Python generators |
| `lib/runtime/` | Test execution, streaming, checkpoints and guardrails |
| `lib/builder/` | Editor store, undo and redo, auto layout, grouping |
| `lib/store/` | Local persistence |
| `components/builder/` | Canvas, library, inspector, test panel, export dialog |
| `app/api/run/` | Streaming test endpoint |
| `app/api/voice/` | Speech to text and text to speech |
| `app/(app)/` | Application routes |

## Contributing

Issues and pull requests are welcome.

### Adding a component

1. Describe it in `lib/workflow/registry.ts`.
2. Add TypeScript and JavaScript generation in `lib/codegen/generate.ts`.
3. Add Python generation in `lib/codegen/python/`.
4. Support it in `lib/runtime/`, or mark it `availability: "planned"`.
5. Add validation rules for any preconditions.

### Before opening a pull request

1. Make sure `npx tsc --noEmit`, `npm run lint` and `npm run build` pass.
2. Explain the reason for any new dependency.
3. If generated output changes, include a sample of the generated file.

## Credits

AgentsKit is built on open source work, and exported projects use these libraries directly:

* [LangChain](https://github.com/langchain-ai/langchain) and LangChain.js
* [LangGraph](https://github.com/langchain-ai/langgraph) and LangGraph.js
* [Deep Agents](https://github.com/langchain-ai/deepagents)
* [LangSmith](https://www.langchain.com/langsmith) for optional tracing
* [React Flow](https://github.com/xyflow/xyflow) for the editor canvas

AgentsKit is an independent project. It is not affiliated with, sponsored by or endorsed by LangChain, Inc.

## License

[MIT](LICENSE)
