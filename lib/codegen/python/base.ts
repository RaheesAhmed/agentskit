// Shared primitives for the Python + FastAPI exporter.

import { cfg } from "../../workflow/graph";
import type { WorkflowGraph } from "../../workflow/graph";
import type { ParamDef, Project, WorkflowNode } from "../../workflow/types";
import { toIdent } from "../../utils";
import type { GeneratedFile } from "../generate";

/** Python string literal (JSON escaping is valid Python). */
export const py = (s: unknown) => JSON.stringify(String(s ?? ""));

/** Python literal for plain data (dicts, lists, booleans, numbers). */
export function pylit(value: unknown, depth = 0): string {
  if (value === null || value === undefined) return "None";
  if (typeof value === "string") return py(value);
  if (typeof value === "number") return Number.isFinite(value) ? String(value) : "0";
  if (typeof value === "boolean") return value ? "True" : "False";
  if (Array.isArray(value)) {
    if (!value.length) return "[]";
    return `[${value.map((x) => pylit(x, depth + 1)).join(", ")}]`;
  }
  const entries = Object.entries(value as Record<string, unknown>).filter(([, v]) => v !== undefined);
  if (!entries.length) return "{}";
  const one = `{${entries.map(([k, v]) => `${py(k)}: ${pylit(v, depth + 1)}`).join(", ")}}`;
  if (one.length < 90) return one;
  const pad = "    ".repeat(depth + 1);
  return `{\n${entries.map(([k, v]) => `${pad}${py(k)}: ${pylit(v, depth + 1)},`).join("\n")}\n${"    ".repeat(depth)}}`;
}

export function indent(code: string, n = 4) {
  const pad = " ".repeat(n);
  return code
    .split("\n")
    .map((l) => (l ? pad + l : l))
    .join("\n");
}

const PY_KEYWORDS = new Set([
  "False", "None", "True", "and", "as", "assert", "async", "await", "break", "class", "continue", "def", "del",
  "elif", "else", "except", "finally", "for", "from", "global", "if", "import", "in", "is", "lambda", "nonlocal",
  "not", "or", "pass", "raise", "return", "try", "while", "with", "yield", "match", "case", "type",
]);

const RESERVED = new Set([
  ...PY_KEYWORDS,
  "state", "config", "runtime", "model", "models", "tools", "agents", "memory", "knowledge", "mcp", "graph",
  "tool", "result", "response", "text", "item", "index", "data", "main", "app", "env", "create_agent",
  "init_chat_model", "BaseModel", "Field", "graph_builder",
]);

/** A valid, non-reserved Python identifier. */
export function pyName(raw: string, fallback = "arg") {
  const id = toIdent(raw, fallback);
  return RESERVED.has(id) ? `${id}_` : id;
}

export class Namer {
  private used = new Set<string>();
  private map = new Map<string, string>();
  get(key: string, base: string) {
    if (this.map.has(key)) return this.map.get(key)!;
    const root = toIdent(base);
    let name = root;
    let i = 2;
    while (this.used.has(name) || RESERVED.has(name)) name = `${root}_${i++}`;
    this.used.add(name);
    this.map.set(key, name);
    return name;
  }
}

/** Collects Python import statements for one generated module. */
export class PyImports {
  private named = new Map<string, Set<string>>();
  private mods = new Map<string, string>();
  private raw = new Set<string>();
  from(module: string, name: string, alias?: string) {
    const set = this.named.get(module) ?? new Set<string>();
    set.add(alias ? `${name} as ${alias}` : name);
    this.named.set(module, set);
    return this;
  }
  importModule(module: string, alias?: string) {
    this.mods.set(module, alias ?? "");
    return this;
  }
  add(line: string) {
    this.raw.add(line);
    return this;
  }
  get size() {
    return this.named.size + this.mods.size + this.raw.size;
  }
  toString() {
    const out: string[] = [];
    for (const [m, a] of [...this.mods].sort(([a], [b]) => a.localeCompare(b))) out.push(a ? `import ${m} as ${a}` : `import ${m}`);
    for (const [m, set] of [...this.named].sort(([a], [b]) => a.localeCompare(b))) out.push(`from ${m} import ${[...set].sort().join(", ")}`);
    for (const line of [...this.raw].sort()) out.push(line);
    return out.join("\n");
  }
}

export function safeFileName(name: string) {
  const base = name.replace(/[^a-zA-Z0-9._-]+/g, "-").replace(/^-+|-+$/g, "") || "document";
  return /\.(txt|md|markdown|csv|json|html?|xml|ya?ml|log)$/i.test(base) ? base : `${base}.txt`;
}

/** Python type for a tool parameter / structured field. */
export const pyType = (t: ParamDef["type"] | undefined) => (t === "number" ? "float" : t === "boolean" ? "bool" : "str");

/** A Pydantic model for structured output, with per-field descriptions. */
export function pydanticClass(name: string, fields: ParamDef[]) {
  const list = (fields ?? []).filter((f) => f.name);
  if (!list.length) return `class ${name}(BaseModel):\n    pass`;
  return `class ${name}(BaseModel):\n${list
    .map((f) => `    ${pyName(f.name, "field")}: ${pyType(f.type)}${f.description ? ` = Field(description=${py(f.description)})` : ""}`)
    .join("\n")}`;
}

export type PyProvider = {
  label: string;
  /** langchain provider string used with init_chat_model */
  id: string;
  package: string;
  env: { name: string; label: string }[];
  models: string[];
};

export const PY_PROVIDERS: Record<string, PyProvider> = {
  openai: { label: "OpenAI", id: "openai", package: "langchain-openai", env: [{ name: "OPENAI_API_KEY", label: "API key" }], models: ["gpt-5.5", "gpt-5.4", "gpt-5.4-mini"] },
  anthropic: { label: "Anthropic", id: "anthropic", package: "langchain-anthropic", env: [{ name: "ANTHROPIC_API_KEY", label: "API key" }], models: ["claude-sonnet-4-5", "claude-opus-4-1"] },
  google: { label: "Google Gemini", id: "google_genai", package: "langchain-google-genai", env: [{ name: "GOOGLE_API_KEY", label: "API key" }], models: ["gemini-2.5-pro", "gemini-2.5-flash"] },
  "google-genai": { label: "Google Gemini", id: "google_genai", package: "langchain-google-genai", env: [{ name: "GOOGLE_API_KEY", label: "API key" }], models: ["gemini-2.5-pro", "gemini-2.5-flash"] },
  "google-vertexai": { label: "Google Vertex AI", id: "google_vertexai", package: "langchain-google-vertexai", env: [{ name: "GOOGLE_APPLICATION_CREDENTIALS", label: "Service account JSON path" }], models: ["gemini-2.5-pro"] },
  azure_openai: { label: "Azure OpenAI", id: "azure_openai", package: "langchain-openai", env: [{ name: "AZURE_OPENAI_API_KEY", label: "API key" }, { name: "AZURE_OPENAI_ENDPOINT", label: "Endpoint URL" }], models: ["gpt-5.5", "gpt-5.4-mini"] },
  bedrock: { label: "Amazon Bedrock", id: "bedrock_converse", package: "langchain-aws", env: [{ name: "AWS_ACCESS_KEY_ID", label: "Access key" }, { name: "AWS_SECRET_ACCESS_KEY", label: "Secret key" }, { name: "AWS_DEFAULT_REGION", label: "Region, e.g. us-east-1" }], models: ["anthropic.claude-sonnet-4-5-20250929-v1:0"] },
  mistralai: { label: "Mistral AI", id: "mistralai", package: "langchain-mistralai", env: [{ name: "MISTRAL_API_KEY", label: "API key" }], models: ["mistral-large-latest"] },
  groq: { label: "Groq", id: "groq", package: "langchain-groq", env: [{ name: "GROQ_API_KEY", label: "API key" }], models: ["openai/gpt-oss-120b", "openai/gpt-oss-20b"] },
  deepseek: { label: "DeepSeek", id: "deepseek", package: "langchain-deepseek", env: [{ name: "DEEPSEEK_API_KEY", label: "API key" }], models: ["deepseek-chat", "deepseek-reasoner"] },
  xai: { label: "xAI", id: "xai", package: "langchain-xai", env: [{ name: "XAI_API_KEY", label: "API key" }], models: ["grok-4"] },
  cerebras: { label: "Cerebras", id: "cerebras", package: "langchain-cerebras", env: [{ name: "CEREBRAS_API_KEY", label: "API key" }], models: ["llama3.1-8b"] },
  cohere: { label: "Cohere", id: "cohere", package: "langchain-cohere", env: [{ name: "COHERE_API_KEY", label: "API key" }], models: ["command-r-plus"] },
  perplexity: { label: "Perplexity", id: "perplexity", package: "langchain-perplexity", env: [{ name: "PERPLEXITY_API_KEY", label: "API key" }], models: ["sonar-pro"] },
  fireworks: { label: "Fireworks", id: "fireworks", package: "langchain-fireworks", env: [{ name: "FIREWORKS_API_KEY", label: "API key" }], models: ["accounts/fireworks/models/llama-v3p3-70b-instruct"] },
  together: { label: "Together AI", id: "together", package: "langchain-together", env: [{ name: "TOGETHER_API_KEY", label: "API key" }], models: ["meta-llama/Llama-3.3-70B-Instruct-Turbo"] },
  openrouter: { label: "OpenRouter", id: "openrouter", package: "langchain-openrouter", env: [{ name: "OPENROUTER_API_KEY", label: "API key" }], models: ["openai/gpt-5.5"] },
  baseten: { label: "Baseten", id: "baseten", package: "langchain-baseten", env: [{ name: "BASETEN_API_KEY", label: "API key" }], models: ["deepseek-ai/DeepSeek-V3"] },
  ollama: { label: "Ollama", id: "ollama", package: "langchain-ollama", env: [], models: ["llama3.2"] },
  custom: { label: "Custom endpoint", id: "openai", package: "langchain-openai", env: [], models: ["gpt-5.5"] },
};

export const pyProvider = (id: string) => PY_PROVIDERS[id] ?? PY_PROVIDERS.openai;

export interface PyCtx {
  project: Project;
  g: WorkflowGraph;
  nodes: WorkflowNode[];
  used: Set<string>;
  flow: WorkflowNode[];
  v: (n: WorkflowNode, suffix?: string) => string;
  gName: (n: WorkflowNode) => string;
  deps: Map<string, string>;
  devDeps: Map<string, string>;
  env: Map<string, string>;
  warnings: string[];
  uploads: Record<string, { name: string; text: string }>;
  resolveProject?: (id: string) => Project | undefined;
  depth: number;
  dataFiles: GeneratedFile[];
  dataPathFor: Map<string, string>;
  /** Tools whose Python variable is emitted by the tool module (function or list). */
  toolVars: Map<string, string>;
  /** MCP resource/prompt nodes that were wired into src/mcp.py. */
  mcpContextNodes: Set<string>;
  skills: GeneratedFile[];
  /** Modules referenced across files; set while generating. */
  needs: { models: boolean; tools: boolean; mcp: boolean; mcpContext: boolean; memory: boolean; agents: boolean };
}

export function addDep(ctx: PyCtx, name: string, version = "latest") {
  if (!ctx.deps.has(name) || ctx.deps.get(name) === "latest") ctx.deps.set(name, version);
}

export function modelOf(ctx: PyCtx, n: WorkflowNode, slot = "model"): string | undefined {
  const m = ctx.g.slot(n.id, slot)[0];
  return m ? `models.${ctx.v(m, "_model")}` : undefined;
}

export function providerOfAgent(ctx: PyCtx, n: WorkflowNode) {
  let m = ctx.g.slot(n.id, "model")[0];
  if (!m && n.type === "agent.sub") {
    const parent = ctx.g.consumers(n.id)[0];
    if (parent) m = ctx.g.slot(parent.id, "model")[0];
  }
  return m?.type.slice("model.".length);
}

/** Settings dict for one guardrail component (single key `model` may be a Python expression). */
export function guardConfigPy(n: WorkflowNode, judge?: string) {
  const c = n.data.config;
  const kind = n.type.slice("guardrail.".length);
  const fields: [string, string][] = [
    ["name", py(n.data.label)],
    ["kind", py(kind)],
    ["check_input", c.checkInput !== false ? "True" : "False"],
    ["check_output", c.checkOutput ? "True" : "False"],
    ["action", py(c.action || "block")],
    ["message", py(c.message ?? "")],
  ];
  if (kind === "keywords") fields.push(["words", pylit(((c.words as string[]) ?? []).filter(Boolean))]);
  if (kind === "regex") fields.push(["patterns", pylit(((c.patterns as string[]) ?? []).filter(Boolean))]);
  if (kind === "length") fields.push(["max_chars", String(Number(c.maxChars) || 4000)]);
  if (kind === "llm") {
    fields.push(["policy", py(c.policy ?? "")]);
    fields.push(["model", judge ?? "None"]);
  }
  return `{\n${fields.map(([k, val]) => `    ${py(k)}: ${val},`).join("\n")}\n}`;
}

export function serverName(n: WorkflowNode) {
  if (n.type === "skill.external") {
    const preset = cfg(n, "preset", "langchain-docs");
    if (preset === "langchain-docs") return "docs";
    if (preset === "langchain-reference") return "reference";
  }
  return toIdent(cfg(n, "serverName", n.data.label), "server");
}

/** Tools that are exported as a list rather than a single tool. */
export const isListTool = (t: WorkflowNode) => ["tool.files", "mcp.tool"].includes(t.type);

export function topoResources(list: WorkflowNode[], g: WorkflowGraph) {
  const ids = new Set(list.map((n) => n.id));
  const out: WorkflowNode[] = [];
  const seen = new Set<string>();
  const visit = (n: WorkflowNode) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    for (const e of g.wf.edges) if (e.target === n.id && e.sourceHandle === "provides" && ids.has(e.source)) visit(g.node(e.source)!);
    out.push(n);
  };
  list.forEach(visit);
  return out;
}
