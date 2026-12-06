import { getComponent } from "../workflow/registry";
import { uid } from "../utils";
import { toAkEdge, type AkEdge, type AkNode } from "./store";

interface RecipeNode {
  id: string;
  type: string;
  x: number;
  y: number;
  label?: string;
  config?: Record<string, unknown>;
}

interface RecipeEdge {
  source: string;
  target: string;
  /** Resource slot on the target. Omit for a flow connection. */
  slot?: string;
  /** Flow output handle ("true"/route id). Defaults to "out". */
  handle?: string;
}

export interface Recipe {
  id: string;
  name: string;
  hint: string;
  description: string;
  nodes: RecipeNode[];
  edges: RecipeEdge[];
}

export const RECIPES: Recipe[] = [
  {
    id: "react-research",
    name: "ReAct agent",
    hint: "Reason, search, answer",
    description: "A reasoning agent with a model, a calculator and Wikipedia wired in.",
    nodes: [
      { id: "agent", type: "agent.react", x: 0, y: 0, config: { name: "researcher", systemPrompt: "Break the question into steps, gather facts, then answer with sources.", maxIterations: 8 } },
      { id: "model", type: "model.groq", x: 0, y: 300 },
      { id: "calc", type: "prebuilt.calculator", x: 300, y: 260 },
      { id: "wiki", type: "prebuilt.wikipedia", x: 520, y: 260 },
    ],
    edges: [
      { source: "model", target: "agent", slot: "model" },
      { source: "calc", target: "agent", slot: "tools" },
      { source: "wiki", target: "agent", slot: "tools" },
    ],
  },
  {
    id: "classify-branch",
    name: "Classify & branch",
    hint: "Extract fields, then route",
    description: "Pulls a topic and an urgency score from the message, then branches on the score. Add an `urgency` number variable.",
    nodes: [
      {
        id: "classify",
        type: "graph.llm",
        x: 0,
        y: 0,
        config: {
          name: "classify",
          instructions: "Read the customer's message and fill in the fields.",
          output: "extract",
          extract: [
            { name: "topic", type: "string", description: "Short topic, 2-4 words" },
            { name: "urgency", type: "number", description: "1 (low) to 5 (critical)" },
          ],
        },
      },
      { id: "urgent", type: "logic.ifElse", x: 340, y: 20, config: { subject: "urgency", operator: "gte", value: "4" } },
      { id: "escalate", type: "graph.llm", x: 680, y: -100, label: "Escalate", config: { name: "escalate", instructions: "Write a short, calm reply confirming the issue about {{topic}} is being escalated to the on-call team right now.", send: "conversation" } },
      { id: "reply", type: "graph.llm", x: 680, y: 140, label: "Normal reply", config: { name: "reply", instructions: "Write a friendly reply about {{topic}} and offer help.", send: "conversation" } },
      { id: "model", type: "model.groq", x: 340, y: 320 },
    ],
    edges: [
      { source: "classify", target: "urgent" },
      { source: "urgent", target: "escalate", handle: "true" },
      { source: "urgent", target: "reply", handle: "false" },
      { source: "model", target: "classify", slot: "model" },
      { source: "model", target: "escalate", slot: "model" },
      { source: "model", target: "reply", slot: "model" },
    ],
  },
  {
    id: "rag-base",
    name: "RAG base",
    hint: "Load, split, embed, retrieve",
    description: "The indexing chain for a knowledge base. Plug the Retriever's top handle into an agent's Tools slot.",
    nodes: [
      { id: "retriever", type: "rag.retriever", x: 340, y: 0 },
      { id: "loader", type: "rag.loader", x: 0, y: 320 },
      { id: "splitter", type: "rag.splitter", x: 0, y: 560 },
      { id: "store", type: "rag.vectorstore", x: 340, y: 560 },
      { id: "embeddings", type: "rag.embeddings", x: 660, y: 560 },
    ],
    edges: [
      { source: "loader", target: "splitter", slot: "documents" },
      { source: "splitter", target: "store", slot: "documents" },
      { source: "embeddings", target: "store", slot: "embeddings" },
      { source: "store", target: "retriever", slot: "vectorstore" },
    ],
  },
  {
    id: "supervisor-crew",
    name: "Supervisor crew",
    hint: "One boss, two specialists",
    description: "A supervisor that delegates to a writer and a checker. Add tools to each specialist as needed.",
    nodes: [
      { id: "sup", type: "agent.supervisor", x: 0, y: 0, config: { name: "supervisor" } },
      { id: "model", type: "model.groq", x: 0, y: 280 },
      { id: "writer", type: "agent.sub", x: 300, y: 380, label: "Writer", config: { name: "writer", description: "Drafts polished copy on request.", systemPrompt: "You are a precise writer. Return finished copy, no commentary." } },
      { id: "checker", type: "agent.sub", x: 620, y: 380, label: "Fact checker", config: { name: "fact_checker", description: "Verifies claims and numbers before anything ships.", systemPrompt: "Check every claim in the draft. Flag what is wrong and fix it." } },
    ],
    edges: [
      { source: "model", target: "sup", slot: "model" },
      { source: "writer", target: "sup", slot: "agents" },
      { source: "checker", target: "sup", slot: "agents" },
    ],
  },
];

/** Materialises a recipe into canvas nodes and edges at the given flow position. */
export function instantiateRecipe(recipe: Recipe, at: { x: number; y: number }): { nodes: AkNode[]; edges: AkEdge[] } {
  const map = new Map<string, string>();
  const nodes: AkNode[] = recipe.nodes.map((r) => {
    const id = uid("n");
    map.set(r.id, id);
    const def = getComponent(r.type);
    return {
      id,
      type: "ak",
      position: { x: at.x + r.x, y: at.y + r.y },
      data: { kind: r.type, label: r.label ?? def?.label ?? r.type, config: { ...structuredClone(def?.defaults ?? {}), ...(r.config ?? {}) } },
    };
  });
  const edges = recipe.edges.map((e) =>
    toAkEdge({
      id: uid("e"),
      source: map.get(e.source)!,
      sourceHandle: e.slot ? "provides" : (e.handle ?? "out"),
      target: map.get(e.target)!,
      targetHandle: e.slot ?? "in",
    }),
  );
  return { nodes, edges };
}
