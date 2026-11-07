import { getComponent } from "./workflow/registry";
import type { Workflow, WorkflowEdge, WorkflowNode } from "./workflow/types";

export interface Template {
  id: string;
  name: string;
  description: string;
  tags: string[];
  level: "Beginner" | "Intermediate" | "Advanced";
  workflow: Workflow;
}

function n(id: string, type: string, x: number, y: number, config: Record<string, unknown> = {}, label?: string): WorkflowNode {
  const def = getComponent(type);
  return {
    id,
    type,
    position: { x, y },
    data: { label: label ?? def?.label ?? type, config: { ...structuredClone(def?.defaults ?? {}), ...config } },
  };
}

/** Flow edge: source handle → target "in" */
function f(source: string, target: string, sourceHandle = "out"): WorkflowEdge {
  return { id: `e_${source}_${sourceHandle}_${target}`, source, sourceHandle, target, targetHandle: "in" };
}

/** Resource edge: provider's top handle → consumer slot */
function r(source: string, target: string, slot: string): WorkflowEdge {
  return { id: `r_${source}_${target}_${slot}`, source, sourceHandle: "provides", target, targetHandle: slot };
}

export const TEMPLATES: Template[] = [
  {
    id: "custom-langgraph-agent",
    name: "Custom LangGraph Agent",
    description: "Build the agent loop yourself: an LLM Call that can use tools, an Execute Tools step, and a loop back — exactly like the LangGraph quickstart.",
    tags: ["LangGraph", "Tools", "Custom"],
    level: "Intermediate",
    workflow: {
      nodes: [
        n("input", "logic.input", 0, 120, { sample: "What is 17% of 2,340, and who invented the percentage sign?" }),
        n("llm", "graph.llm", 340, 80, { name: "call_model", instructions: "You are a helpful assistant. Use tools when they help, then answer clearly.", routeOnTools: true }, "Think"),
        n("tools", "graph.tools", 340, 420, { name: "run_tools" }, "Use Tools"),
        n("output", "logic.output", 760, 120),
        n("model", "model.openai", 0, 420, { model: "gpt-5.4-mini" }),
        n("calc", "prebuilt.calculator", 700, 420),
        n("wiki", "prebuilt.wikipedia", 700, 640),
      ],
      edges: [
        f("input", "llm"),
        f("llm", "tools", "tools"),
        f("tools", "llm"),
        f("llm", "output", "done"),
        r("model", "llm", "model"),
        r("calc", "llm", "tools"),
        r("wiki", "llm", "tools"),
        r("calc", "tools", "tools"),
        r("wiki", "tools", "tools"),
      ],
      state: [],
    },
  },
  {
    id: "extract-and-route",
    name: "Extract & Route",
    description: "Pull structured fields out of a message into variables, branch on them, and write a reply that uses them.",
    tags: ["LangGraph", "Variables", "Routing"],
    level: "Intermediate",
    workflow: {
      nodes: [
        n("input", "logic.input", 0, 140, { sample: "Our checkout page has been down for an hour and we're losing sales!" }),
        n("extract", "graph.llm", 320, 120, {
          name: "classify",
          instructions: "Read the customer's message and fill in the fields.",
          output: "extract",
          extract: [
            { name: "topic", type: "string", description: "Short topic, 2-4 words" },
            { name: "urgency", type: "number", description: "1 (low) to 5 (critical)" },
          ],
        }, "Classify"),
        n("urgent", "logic.ifElse", 660, 140, { subject: "urgency", operator: "gte", value: "4" }, "Is it urgent?"),
        n("escalate", "graph.llm", 980, 0, { name: "escalate", instructions: "Write a short, calm reply confirming the issue about {{topic}} is being escalated to the on-call team right now.", send: "conversation" }, "Escalate"),
        n("reply", "graph.llm", 980, 280, { name: "reply", instructions: "Write a friendly reply about {{topic}} and offer help.", send: "conversation" }, "Normal reply"),
        n("output", "logic.output", 1320, 140),
        n("model", "model.openai", 640, 520, { model: "gpt-5.4-mini" }),
      ],
      edges: [
        f("input", "extract"),
        f("extract", "urgent"),
        f("urgent", "escalate", "true"),
        f("urgent", "reply", "false"),
        f("escalate", "output"),
        f("reply", "output"),
        r("model", "extract", "model"),
        r("model", "escalate", "model"),
        r("model", "reply", "model"),
      ],
      state: [{ name: "urgency", type: "number", description: "1 (low) to 5 (critical)" }],
    },
  },
  {
    id: "simple-assistant",
    name: "Simple AI Assistant",
    description: "A single agent with a model and conversation memory. The best place to start.",
    tags: ["Agent", "Memory"],
    level: "Beginner",
    workflow: {
      nodes: [
        n("input", "logic.input", 0, 80, { sample: "Give me three tips for writing clear emails." }),
        n("assistant", "agent.basic", 340, 40, { name: "assistant" }, "Assistant"),
        n("output", "logic.output", 760, 80),
        n("model", "model.openai", 200, 420, { model: "gpt-5.4-mini" }),
        n("memory", "memory.conversation", 500, 420),
      ],
      edges: [f("input", "assistant"), f("assistant", "output"), r("model", "assistant", "model"), r("memory", "assistant", "memory")],
    },
  },
  {
    id: "customer-support",
    name: "Customer Support Agent",
    description: "An LLM router sends billing and technical questions to specialised agents with their own tools.",
    tags: ["Router", "Tools", "Memory"],
    level: "Intermediate",
    workflow: {
      nodes: [
        n("input", "logic.input", 0, 160, { sample: "I was charged twice for order 42, can I get a refund?" }),
        n("router", "logic.router", 320, 140, {}, "Intent Router"),
        n("billing", "agent.toolCalling", 700, -20, {
          name: "billing_agent",
          systemPrompt: "You handle billing questions: charges, invoices and refunds. Look up the order before answering. Be empathetic and precise.",
        }, "Billing Agent"),
        n("technical", "agent.basic", 700, 300, {
          name: "technical_agent",
          systemPrompt: "You are a technical support engineer. Diagnose the problem step by step and give actionable fixes.",
        }, "Technical Agent"),
        n("output", "logic.output", 1100, 150),
        n("model", "model.openai", 380, 600, { model: "gpt-5.4-mini" }),
        n("lookup", "tool.http", 680, 600, {
          name: "lookup_order",
          description: "Look up an order by id (demo data from JSONPlaceholder).",
          url: "https://jsonplaceholder.typicode.com/todos/{{id}}",
        }, "Order Lookup"),
        n("memory", "memory.conversation", 980, 600),
      ],
      edges: [
        f("input", "router"),
        f("router", "billing", "billing"),
        f("router", "technical", "technical"),
        f("billing", "output"),
        f("technical", "output"),
        r("model", "router", "model"),
        r("model", "billing", "model"),
        r("model", "technical", "model"),
        r("lookup", "billing", "tools"),
        r("memory", "billing", "memory"),
        r("memory", "technical", "memory"),
      ],
    },
  },
  {
    id: "research-agent",
    name: "Research Agent",
    description: "A ReAct agent that searches the web, reasons over results and writes a sourced answer.",
    tags: ["ReAct", "Web Search"],
    level: "Beginner",
    workflow: {
      nodes: [
        n("input", "logic.input", 0, 80, { sample: "What are the latest developments in solid-state batteries?" }),
        n("researcher", "agent.react", 340, 40, {
          name: "researcher",
          systemPrompt: "You are a research analyst. Search the web, compare sources, and answer with a short summary followed by cited sources (URLs).",
        }, "Researcher"),
        n("output", "logic.output", 760, 80),
        n("model", "model.anthropic", 180, 440, { model: "claude-sonnet-5" }),
        n("search", "prebuilt.tavily_search", 480, 440),
      ],
      edges: [f("input", "researcher"), f("researcher", "output"), r("model", "researcher", "model"), r("search", "researcher", "tools")],
    },
  },
  {
    id: "rag-document",
    name: "RAG Document Agent",
    description: "Answers questions from your own documents: load, split, embed, store and retrieve.",
    tags: ["RAG", "Embeddings"],
    level: "Intermediate",
    workflow: {
      nodes: [
        n("input", "logic.input", 0, 60, { sample: "What is our refund policy for annual plans?" }),
        n("agent", "agent.basic", 340, 20, {
          name: "docs_agent",
          systemPrompt: "Answer using only the knowledge base. Always search it first. If the answer isn't there, say you don't know.",
        }, "Docs Agent"),
        n("output", "logic.output", 760, 60),
        n("model", "model.openai", 60, 440, { model: "gpt-5.4-mini" }),
        n("retriever", "rag.retriever", 420, 440),
        n("store", "rag.vectorstore", 420, 740),
        n("splitter", "rag.splitter", 120, 1000),
        n("loader", "rag.loader", -200, 1000),
        n("embeddings", "rag.embeddings", 720, 1000),
      ],
      edges: [
        f("input", "agent"),
        f("agent", "output"),
        r("model", "agent", "model"),
        r("retriever", "agent", "tools"),
        r("store", "retriever", "vectorstore"),
        r("splitter", "store", "documents"),
        r("embeddings", "store", "embeddings"),
        r("loader", "splitter", "documents"),
      ],
    },
  },
  {
    id: "multi-agent-research",
    name: "Multi-Agent Research System",
    description: "Three specialists research in parallel; a synthesiser merges their findings into one report.",
    tags: ["Multi-Agent", "Parallel"],
    level: "Advanced",
    workflow: {
      nodes: [
        n("input", "logic.input", 0, 80, { sample: "Should a 20-person startup adopt a four-day work week?" }),
        n("team", "agent.multi", 340, 40, { name: "research_team", mode: "parallel" }, "Research Team"),
        n("output", "logic.output", 800, 80),
        n("model", "model.openai", 0, 460, { model: "gpt-5.5" }),
        n("economist", "agent.sub", 300, 460, { name: "economist", description: "Analyses costs, productivity and financial impact.", systemPrompt: "You are an economist. Focus on numbers and evidence." }, "Economist"),
        n("hr", "agent.sub", 600, 460, { name: "people_expert", description: "Analyses wellbeing, hiring and retention effects.", systemPrompt: "You are an HR and organisational psychology expert." }, "People Expert"),
        n("skeptic", "agent.sub", 900, 460, { name: "skeptic", description: "Finds risks, counter-evidence and failure cases.", systemPrompt: "You are a critical reviewer. Look for weaknesses and risks." }, "Skeptic"),
        n("submodel", "model.openai", 600, 820, { model: "gpt-5.4-mini" }, "Specialist Model"),
      ],
      edges: [
        f("input", "team"),
        f("team", "output"),
        r("model", "team", "model"),
        r("economist", "team", "agents"),
        r("hr", "team", "agents"),
        r("skeptic", "team", "agents"),
        r("submodel", "economist", "model"),
        r("submodel", "hr", "model"),
        r("submodel", "skeptic", "model"),
      ],
    },
  },
  {
    id: "supervisor-workflow",
    name: "Supervisor & Sub-Agents",
    description: "A supervisor delegates to a researcher and a writer, then a human approves the draft.",
    tags: ["Supervisor", "Human-in-the-loop"],
    level: "Advanced",
    workflow: {
      nodes: [
        n("input", "logic.input", 0, 120, { sample: "Write a short blog post about the history of the bicycle." }),
        n("supervisor", "agent.supervisor", 320, 80, {}, "Supervisor"),
        n("approval", "logic.approval", 740, 100, { question: "Publish this draft?" }),
        n("output", "logic.output", 1100, 20, {}, "Published"),
        n("rejected", "logic.output", 1100, 260, {}, "Rejected"),
        n("model", "model.anthropic", -40, 500, { model: "claude-sonnet-5" }),
        n("researcher", "agent.sub", 280, 500, { name: "researcher", description: "Finds facts and sources on a topic.", systemPrompt: "You research topics thoroughly and list key facts with sources." }, "Researcher"),
        n("writer", "agent.sub", 580, 500, { name: "writer", description: "Turns notes into polished prose.", systemPrompt: "You are a skilled writer. Write clear, engaging prose from the notes you are given." }, "Writer"),
        n("search", "prebuilt.tavily_search", 280, 860),
        n("checkpoint", "memory.checkpoint", 880, 500),
      ],
      edges: [
        f("input", "supervisor"),
        f("supervisor", "approval"),
        f("approval", "output", "approved"),
        f("approval", "rejected", "rejected"),
        r("model", "supervisor", "model"),
        r("model", "researcher", "model"),
        r("model", "writer", "model"),
        r("researcher", "supervisor", "agents"),
        r("writer", "supervisor", "agents"),
        r("search", "researcher", "tools"),
        r("checkpoint", "supervisor", "memory"),
      ],
    },
  },
  {
    id: "mcp-assistant",
    name: "MCP-Powered Assistant",
    description: "An assistant that uses tools from a remote MCP server — here, the public LangChain docs server.",
    tags: ["MCP", "Tools"],
    level: "Beginner",
    workflow: {
      nodes: [
        n("input", "logic.input", 0, 80, { sample: "How do I add short-term memory to a LangChain agent?" }),
        n("agent", "agent.basic", 340, 40, {
          name: "docs_assistant",
          systemPrompt: "You answer questions about LangChain using the documentation tools. Quote the relevant docs and include links.",
        }, "Docs Assistant"),
        n("output", "logic.output", 760, 80),
        n("model", "model.anthropic", 160, 440, { model: "claude-sonnet-5" }),
        n("mcp", "mcp.server", 480, 440, { serverName: "docs", transport: "http", url: "https://docs.langchain.com/mcp" }, "LangChain Docs MCP"),
      ],
      edges: [f("input", "agent"), f("agent", "output"), r("model", "agent", "model"), r("mcp", "agent", "mcp")],
    },
  },
  {
    id: "deepagent-research",
    name: "DeepAgent Research Workflow",
    description: "A Deep Agent plans with todos, delegates to a researcher and critic, and follows a report-writing skill.",
    tags: ["DeepAgents", "Skills", "Sub-agents"],
    level: "Advanced",
    workflow: {
      nodes: [
        n("input", "logic.input", 0, 80, { sample: "Write a briefing on the state of open-source LLMs in 2026." }),
        n("deep", "agent.deep", 340, 40, { name: "deep_researcher", backend: "disk", rootDir: "." }, "Deep Researcher"),
        n("output", "logic.output", 800, 80),
        n("model", "model.anthropic", -60, 460, { model: "claude-sonnet-5" }),
        n("researcher", "agent.sub", 260, 460, { name: "research-agent", description: "Used to research more in-depth questions. Give it one focused topic at a time.", systemPrompt: "You are a great researcher. Return concise findings with sources." }, "Research Sub-agent"),
        n("critic", "agent.sub", 560, 460, { name: "critique-agent", description: "Critiques a draft report and lists concrete improvements.", systemPrompt: "You are a demanding editor. Point out gaps, weak claims and unclear writing." }, "Critic Sub-agent"),
        n("skill", "skill.add", 860, 460),
        n("search", "prebuilt.tavily_search", 260, 820),
      ],
      edges: [
        f("input", "deep"),
        f("deep", "output"),
        r("model", "deep", "model"),
        r("researcher", "deep", "agents"),
        r("critic", "deep", "agents"),
        r("skill", "deep", "skills"),
        r("search", "researcher", "tools"),
        r("search", "deep", "tools"),
      ],
    },
  },
];

export function getTemplate(id: string) {
  return TEMPLATES.find((t) => t.id === id);
}
