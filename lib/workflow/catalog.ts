// Single source of truth for chat-model providers and prebuilt LangChain tools.
// Every entry was verified against the installed packages (export names,
// constructor parameters and environment variables).
//
// Tools are described with a tiny expression IR so the same definition drives
// both the code exporter (which prints it) and the test runner (which builds it).

import type { ConfigField } from "./types";

// ───────────────────────────── providers

export interface ProviderSpec {
  /** initChatModel provider key */
  value: string;
  label: string;
  pkg: string;
  /** Exported chat model class (used by the test runner) */
  className: string;
  /** Environment variables the provider package reads. First one is the API key. */
  env: { name: string; label: string; secret: boolean }[];
  models: string[];
  /** Runs in the hosted test runner */
  runnable: boolean;
  keyUrl?: string;
  note?: string;
}

export const PROVIDERS: ProviderSpec[] = [
  { value: "openai", label: "OpenAI", pkg: "@langchain/openai", className: "ChatOpenAI", env: [{ name: "OPENAI_API_KEY", label: "OpenAI API key", secret: true }], models: ["gpt-5.5", "gpt-5.4-mini", "gpt-5", "gpt-4.1", "o4-mini"], runnable: true, keyUrl: "https://platform.openai.com/api-keys" },
  { value: "anthropic", label: "Anthropic", pkg: "@langchain/anthropic", className: "ChatAnthropic", env: [{ name: "ANTHROPIC_API_KEY", label: "Anthropic API key", secret: true }], models: ["claude-sonnet-5", "claude-sonnet-4-6", "claude-haiku-4-5-20251001"], runnable: true, keyUrl: "https://console.anthropic.com/settings/keys" },
  { value: "google", label: "Google Gemini", pkg: "@langchain/google", className: "ChatGoogle", env: [{ name: "GOOGLE_API_KEY", label: "Google AI API key", secret: true }], models: ["gemini-3.6-flash", "gemini-3.7-flash", "gemini-2.5-flash", "gemini-2.5-pro"], runnable: true, keyUrl: "https://aistudio.google.com/apikey" },
  { value: "azure_openai", label: "Azure OpenAI", pkg: "@langchain/openai", className: "AzureChatOpenAI", env: [
      { name: "AZURE_OPENAI_API_KEY", label: "Azure OpenAI key", secret: true },
      { name: "AZURE_OPENAI_API_INSTANCE_NAME", label: "Instance name", secret: false },
      { name: "AZURE_OPENAI_API_DEPLOYMENT_NAME", label: "Deployment name", secret: false },
      { name: "AZURE_OPENAI_API_VERSION", label: "API version", secret: false },
    ], models: ["gpt-5.5", "gpt-4.1"], runnable: true, note: "Model name is your Azure deployment." },
  { value: "bedrock", label: "AWS Bedrock", pkg: "@langchain/aws", className: "ChatBedrockConverse", env: [
      { name: "BEDROCK_AWS_ACCESS_KEY_ID", label: "AWS access key id", secret: true },
      { name: "BEDROCK_AWS_SECRET_ACCESS_KEY", label: "AWS secret access key", secret: true },
      { name: "AWS_DEFAULT_REGION", label: "AWS region", secret: false },
    ], models: ["anthropic.claude-sonnet-4-5-20250929-v1:0", "amazon.nova-pro-v1:0", "meta.llama3-3-70b-instruct-v1:0"], runnable: true },
  { value: "google-vertexai", label: "Google Vertex AI", pkg: "@langchain/google-vertexai", className: "ChatVertexAI", env: [{ name: "GOOGLE_APPLICATION_CREDENTIALS", label: "Service account JSON (a file path in exported code; paste the file's contents for test runs)", secret: true }], models: ["gemini-2.5-flash", "gemini-2.5-pro"], runnable: true, note: "Authenticates with Google Cloud service-account credentials." },
  { value: "google-genai", label: "Google GenAI (legacy)", pkg: "@langchain/google-genai", className: "ChatGoogleGenerativeAI", env: [{ name: "GOOGLE_API_KEY", label: "Google AI API key", secret: true }], models: ["gemini-2.5-flash", "gemini-2.5-pro"], runnable: true, note: "Prefer the Google Gemini provider for new projects." },
  { value: "mistralai", label: "Mistral AI", pkg: "@langchain/mistralai", className: "ChatMistralAI", env: [{ name: "MISTRAL_API_KEY", label: "Mistral API key", secret: true }], models: ["mistral-large-latest", "mistral-medium-latest", "mistral-small-latest", "codestral-latest"], runnable: true, keyUrl: "https://console.mistral.ai/api-keys" },
  { value: "groq", label: "Groq", pkg: "@langchain/groq", className: "ChatGroq", env: [{ name: "GROQ_API_KEY", label: "Groq API key", secret: true }], models: ["llama-3.3-70b-versatile", "openai/gpt-oss-120b", "openai/gpt-oss-20b"], runnable: true, keyUrl: "https://console.groq.com/keys" },
  { value: "deepseek", label: "DeepSeek", pkg: "@langchain/deepseek", className: "ChatDeepSeek", env: [{ name: "DEEPSEEK_API_KEY", label: "DeepSeek API key", secret: true }], models: ["deepseek-chat", "deepseek-reasoner"], runnable: true, keyUrl: "https://platform.deepseek.com/api_keys" },
  { value: "xai", label: "xAI Grok", pkg: "@langchain/xai", className: "ChatXAI", env: [{ name: "XAI_API_KEY", label: "xAI API key", secret: true }], models: ["grok-4", "grok-3-mini"], runnable: true, keyUrl: "https://console.x.ai" },
  { value: "cerebras", label: "Cerebras", pkg: "@langchain/cerebras", className: "ChatCerebras", env: [{ name: "CEREBRAS_API_KEY", label: "Cerebras API key", secret: true }], models: ["gpt-oss-120b", "llama-3.3-70b"], runnable: true, keyUrl: "https://cloud.cerebras.ai" },
  { value: "cohere", label: "Cohere", pkg: "@langchain/cohere", className: "ChatCohere", env: [{ name: "COHERE_API_KEY", label: "Cohere API key", secret: true }], models: ["command-a-03-2025", "command-r-plus"], runnable: true, keyUrl: "https://dashboard.cohere.com/api-keys" },
  { value: "perplexity", label: "Perplexity", pkg: "@langchain/perplexity", className: "ChatPerplexity", env: [{ name: "PERPLEXITY_API_KEY", label: "Perplexity API key", secret: true }], models: ["sonar", "sonar-pro", "sonar-reasoning"], runnable: true, keyUrl: "https://www.perplexity.ai/settings/api" },
  { value: "fireworks", label: "Fireworks AI", pkg: "@langchain/fireworks", className: "ChatFireworks", env: [{ name: "FIREWORKS_API_KEY", label: "Fireworks API key", secret: true }], models: ["accounts/fireworks/models/glm-5p2", "accounts/fireworks/models/llama-v3p3-70b-instruct"], runnable: true },
  { value: "together", label: "Together AI", pkg: "@langchain/together-ai", className: "ChatTogetherAI", env: [{ name: "TOGETHER_AI_API_KEY", label: "Together AI API key", secret: true }], models: ["meta-llama/Llama-3.3-70B-Instruct-Turbo", "deepseek-ai/DeepSeek-V3"], runnable: true },
  { value: "ollama", label: "Ollama (local)", pkg: "@langchain/ollama", className: "ChatOllama", env: [], models: ["llama3.2", "qwen3", "gpt-oss"], runnable: true, note: "Point Base URL at your Ollama server. Test runs need it reachable from the internet (Ollama Cloud works)." },
  { value: "custom", label: "Custom (OpenAI-compatible)", pkg: "@langchain/openai", className: "ChatOpenAI", env: [], models: [], runnable: true, note: "Any endpoint that speaks the OpenAI Chat Completions API — OpenRouter, vLLM, LM Studio, LiteLLM, your own gateway." },
];

export function providerInfo(id: string): ProviderSpec {
  return PROVIDERS.find((p) => p.value === id) ?? PROVIDERS[0];
}

/** The env var holding the provider's API key, honouring custom providers. */
export function providerKeyEnv(provider: string, config: Record<string, unknown>) {
  if (provider === "custom") return String(config.apiKeyEnv || "CUSTOM_LLM_API_KEY");
  return providerInfo(provider).env.find((e) => e.secret)?.name;
}

// ───────────────────────────── expression IR

export interface Ref {
  from: string;
  name: string;
  /** Local identifier in generated code */
  alias: string;
  isDefault?: boolean;
}

export type Expr =
  | string
  | number
  | boolean
  | null
  | Expr[]
  | { $env: string }
  | { $new: Ref; args: Expr[] }
  | { $call: Ref; member?: string; args: Expr[] }
  | { [key: string]: Expr };

const isObj = (e: Expr): e is { [k: string]: Expr } => typeof e === "object" && e !== null && !Array.isArray(e);

export function refsIn(e: Expr, out: Ref[] = []): Ref[] {
  if (Array.isArray(e)) e.forEach((x) => refsIn(x, out));
  else if (isObj(e)) {
    if ("$new" in e) {
      out.push(e.$new as unknown as Ref);
      (e.args as Expr[]).forEach((x) => refsIn(x, out));
    } else if ("$call" in e) {
      out.push(e.$call as unknown as Ref);
      (e.args as Expr[]).forEach((x) => refsIn(x, out));
    } else Object.values(e).forEach((x) => refsIn(x, out));
  }
  return out;
}

export function envsIn(e: Expr, out: string[] = []): string[] {
  if (Array.isArray(e)) e.forEach((x) => envsIn(x, out));
  else if (isObj(e)) {
    if ("$env" in e) out.push(e.$env as string);
    else Object.values(e).forEach((x) => envsIn(x as Expr, out));
  }
  return out;
}

/** Prints an expression as JS/TS source. */
export function printExpr(e: Expr, ts: boolean, depth = 0): string {
  const pad = "  ".repeat(depth + 1);
  const end = "  ".repeat(depth);
  if (e === null) return "null";
  if (typeof e === "string") return JSON.stringify(e);
  if (typeof e === "number" || typeof e === "boolean") return String(e);
  if (Array.isArray(e)) return `[${e.map((x) => printExpr(x, ts, depth)).join(", ")}]`;
  if ("$env" in e) return `process.env.${e.$env}${ts ? "!" : ""}`;
  if ("$new" in e) return `new ${(e.$new as unknown as Ref).alias}(${(e.args as Expr[]).map((x) => printExpr(x, ts, depth)).join(", ")})`;
  if ("$call" in e) {
    const r = e.$call as unknown as Ref;
    return `${r.alias}${e.member ? `.${e.member}` : ""}(${(e.args as Expr[]).map((x) => printExpr(x, ts, depth)).join(", ")})`;
  }
  const entries = Object.entries(e);
  if (!entries.length) return "{}";
  const ident = (k: string) => (/^[A-Za-z_$][\w$]*$/.test(k) ? k : JSON.stringify(k));
  const inline = entries.map(([k, v]) => `${ident(k)}: ${printExpr(v as Expr, ts, depth + 1)}`);
  const oneLine = `{ ${inline.join(", ")} }`;
  if (oneLine.length < 70) return oneLine;
  return `{\n${inline.map((l) => pad + l + ",").join("\n")}\n${end}}`;
}

// ───────────────────────────── prebuilt tools

export type ToolGroup = "search" | "web" | "knowledge" | "maps" | "media" | "provider";

export const TOOL_GROUPS: { id: ToolGroup; label: string }[] = [
  { id: "provider", label: "Model built-in" },
  { id: "search", label: "Web search" },
  { id: "web", label: "Web data" },
  { id: "knowledge", label: "Knowledge & math" },
  { id: "maps", label: "Maps & places" },
  { id: "media", label: "Media" },
];

export interface PrebuiltTool {
  id: string;
  label: string;
  description: string;
  icon: string;
  group: ToolGroup;
  pkg: string[];
  env: { name: string; label: string; url?: string }[];
  fields: ConfigField[];
  defaults: Record<string, unknown>;
  runnable: boolean;
  /** Built-in tools only work with this model provider. */
  provider?: "openai" | "anthropic" | "google";
  build: (c: Record<string, unknown>) => Expr;
}

const num = (v: unknown, d: number) => (v === "" || v === undefined || v === null || Number.isNaN(Number(v)) ? d : Number(v));
const list = (v: unknown) => ((v as string[]) ?? []).map((s) => String(s).trim()).filter(Boolean);
const r = (from: string, name: string, alias = name, isDefault = false): Ref => ({ from, name, alias, isDefault });
const maxResults = (): ConfigField => ({ key: "maxResults", label: "Max results", type: "number", min: 1, max: 20 });

const TAVILY_ENV = [{ name: "TAVILY_API_KEY", label: "Tavily API key", url: "https://app.tavily.com" }];

export const PREBUILT_TOOLS: PrebuiltTool[] = [
  // ── Model built-in (server-side) tools
  {
    id: "openai_web_search", label: "OpenAI Web Search", group: "provider", provider: "openai", icon: "Globe",
    description: "OpenAI's built-in web search, executed by OpenAI. No extra API key.",
    pkg: ["@langchain/openai"], env: [], runnable: true,
    fields: [{ key: "allowedDomains", label: "Only these domains", type: "list", advanced: true }],
    defaults: { allowedDomains: [] },
    build: (c) => ({ $call: r("@langchain/openai", "tools", "openaiTools"), member: "webSearch", args: list(c.allowedDomains).length ? [{ filters: { allowedDomains: list(c.allowedDomains) } }] : [] }),
  },
  {
    id: "openai_code_interpreter", label: "OpenAI Code Interpreter", group: "provider", provider: "openai", icon: "Terminal",
    description: "Lets OpenAI models write and run Python in an OpenAI-hosted sandbox.",
    pkg: ["@langchain/openai"], env: [], runnable: true, fields: [], defaults: {},
    build: () => ({ $call: r("@langchain/openai", "tools", "openaiTools"), member: "codeInterpreter", args: [] }),
  },
  {
    id: "openai_image_generation", label: "OpenAI Image Generation", group: "provider", provider: "openai", icon: "Image",
    description: "Built-in image generation for OpenAI models.",
    pkg: ["@langchain/openai"], env: [], runnable: true, fields: [], defaults: {},
    build: () => ({ $call: r("@langchain/openai", "tools", "openaiTools"), member: "imageGeneration", args: [] }),
  },
  {
    id: "anthropic_web_search", label: "Claude Web Search", group: "provider", provider: "anthropic", icon: "Globe",
    description: "Anthropic's server-side web search for Claude models.",
    pkg: ["@langchain/anthropic"], env: [], runnable: true,
    fields: [
      { key: "maxUses", label: "Max searches per request", type: "number", min: 1, max: 20 },
      { key: "allowedDomains", label: "Only these domains", type: "list", advanced: true },
    ],
    defaults: { maxUses: 5, allowedDomains: [] },
    build: (c) => ({ $call: r("@langchain/anthropic", "tools", "anthropicTools"), member: "webSearch_20250305", args: [{ maxUses: num(c.maxUses, 5), ...(list(c.allowedDomains).length ? { allowedDomains: list(c.allowedDomains) } : {}) }] }),
  },
  {
    id: "anthropic_web_fetch", label: "Claude Web Fetch", group: "provider", provider: "anthropic", icon: "Download",
    description: "Lets Claude fetch and read full web pages and PDFs.",
    pkg: ["@langchain/anthropic"], env: [], runnable: true,
    fields: [{ key: "maxUses", label: "Max fetches per request", type: "number", min: 1, max: 20 }],
    defaults: { maxUses: 5 },
    build: (c) => ({ $call: r("@langchain/anthropic", "tools", "anthropicTools"), member: "webFetch_20250910", args: [{ maxUses: num(c.maxUses, 5) }] }),
  },
  {
    id: "anthropic_code_execution", label: "Claude Code Execution", group: "provider", provider: "anthropic", icon: "Terminal",
    description: "Anthropic-hosted sandbox where Claude can run code.",
    pkg: ["@langchain/anthropic"], env: [], runnable: true, fields: [], defaults: {},
    build: () => ({ $call: r("@langchain/anthropic", "tools", "anthropicTools"), member: "codeExecution_20250825", args: [] }),
  },
  {
    id: "gemini_google_search", label: "Gemini Google Search", group: "provider", provider: "google", icon: "Search",
    description: "Grounds Gemini answers with live Google Search results.",
    pkg: [], env: [], runnable: true, fields: [], defaults: {},
    build: () => ({ googleSearch: {} }),
  },
  {
    id: "gemini_code_execution", label: "Gemini Code Execution", group: "provider", provider: "google", icon: "Terminal",
    description: "Lets Gemini write and run Python to solve problems.",
    pkg: [], env: [], runnable: true, fields: [], defaults: {},
    build: () => ({ codeExecution: {} }),
  },
  {
    id: "gemini_url_context", label: "Gemini URL Context", group: "provider", provider: "google", icon: "Link",
    description: "Lets Gemini read the content of URLs mentioned in the conversation.",
    pkg: [], env: [], runnable: true, fields: [], defaults: {},
    build: () => ({ urlContext: {} }),
  },

  // ── Web search
  {
    id: "tavily_search", label: "Tavily Search", group: "search", icon: "Search",
    description: "Search engine built for agents. Returns clean content snippets.",
    pkg: ["@langchain/tavily"], env: TAVILY_ENV, runnable: true,
    fields: [maxResults(), { key: "topic", label: "Topic", type: "select", options: ["general", "news", "finance"].map((v) => ({ value: v, label: v })) }, { key: "includeAnswer", label: "Include short answer", type: "toggle", advanced: true }],
    defaults: { maxResults: 5, topic: "general", includeAnswer: false },
    build: (c) => ({ $new: r("@langchain/tavily", "TavilySearch"), args: [{ maxResults: num(c.maxResults, 5), topic: String(c.topic || "general"), ...(c.includeAnswer ? { includeAnswer: true } : {}), tavilyApiKey: { $env: "TAVILY_API_KEY" } }] }),
  },
  {
    id: "exa_search", label: "Exa Search", group: "search", icon: "Search",
    description: "Neural web search that finds pages by meaning, with optional contents.",
    pkg: ["@langchain/exa", "exa-js"], env: [{ name: "EXASEARCH_API_KEY", label: "Exa API key", url: "https://dashboard.exa.ai" }], runnable: true,
    fields: [maxResults()], defaults: { maxResults: 5 },
    build: (c) => ({ $new: r("@langchain/exa", "ExaSearchResults"), args: [{ client: { $new: r("exa-js", "default", "Exa", true), args: [{ $env: "EXASEARCH_API_KEY" }] }, searchArgs: { numResults: num(c.maxResults, 5) } }] }),
  },
  {
    id: "perplexity_search", label: "Perplexity Search", group: "search", icon: "Search",
    description: "Ranked web results from Perplexity's Search API.",
    pkg: ["@langchain/perplexity"], env: [{ name: "PERPLEXITY_API_KEY", label: "Perplexity API key", url: "https://www.perplexity.ai/settings/api" }], runnable: true,
    fields: [maxResults()], defaults: { maxResults: 5 },
    build: (c) => ({ $new: r("@langchain/perplexity", "PerplexitySearchResults"), args: [{ maxResults: num(c.maxResults, 5), apiKey: { $env: "PERPLEXITY_API_KEY" } }] }),
  },
  {
    id: "brave_search", label: "Brave Search", group: "search", icon: "Search",
    description: "Private, independent web index from Brave.",
    pkg: ["@langchain/community"], env: [{ name: "BRAVE_SEARCH_API_KEY", label: "Brave Search API key", url: "https://brave.com/search/api/" }], runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/community/tools/brave_search", "BraveSearch"), args: [{ apiKey: { $env: "BRAVE_SEARCH_API_KEY" } }] }),
  },
  {
    id: "duckduckgo", label: "DuckDuckGo Search", group: "search", icon: "Search",
    description: "Free web search with no API key (rate-limited).",
    pkg: ["@langchain/community", "duck-duck-scrape"], env: [], runnable: true,
    fields: [maxResults()], defaults: { maxResults: 5 },
    build: (c) => ({ $new: r("@langchain/community/tools/duckduckgo_search", "DuckDuckGoSearch"), args: [{ maxResults: num(c.maxResults, 5) }] }),
  },
  {
    id: "serpapi", label: "SerpAPI (Google)", group: "search", icon: "Search",
    description: "Google results via SerpAPI.",
    pkg: ["@langchain/community"], env: [{ name: "SERPAPI_API_KEY", label: "SerpAPI key", url: "https://serpapi.com/manage-api-key" }], runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/community/tools/serpapi", "SerpAPI"), args: [{ $env: "SERPAPI_API_KEY" }] }),
  },
  {
    id: "serper", label: "Serper (Google)", group: "search", icon: "Search",
    description: "Fast, low-cost Google Search API.",
    pkg: ["@langchain/community"], env: [{ name: "SERPER_API_KEY", label: "Serper API key", url: "https://serper.dev" }], runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/community/tools/serper", "Serper"), args: [{ $env: "SERPER_API_KEY" }] }),
  },
  {
    id: "searchapi", label: "SearchApi", group: "search", icon: "Search",
    description: "Real-time results from Google and other engines via SearchApi.io.",
    pkg: ["@langchain/community"], env: [{ name: "SEARCHAPI_API_KEY", label: "SearchApi key", url: "https://www.searchapi.io" }], runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/community/tools/searchapi", "SearchApi"), args: [{ $env: "SEARCHAPI_API_KEY" }] }),
  },
  {
    id: "google_custom_search", label: "Google Custom Search", group: "search", icon: "Search",
    description: "Google Programmable Search Engine results.",
    pkg: ["@langchain/community"], env: [{ name: "GOOGLE_API_KEY", label: "Google API key" }, { name: "GOOGLE_CSE_ID", label: "Search engine ID" }], runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/community/tools/google_custom_search", "GoogleCustomSearch"), args: [{ apiKey: { $env: "GOOGLE_API_KEY" }, googleCSEId: { $env: "GOOGLE_CSE_ID" } }] }),
  },
  {
    id: "searxng", label: "SearXNG", group: "search", icon: "Search",
    description: "Self-hosted metasearch. Point SEARXNG_API_BASE at your SearXNG instance (test runs need it reachable from the internet).",
    pkg: ["@langchain/community"], env: [{ name: "SEARXNG_API_BASE", label: "SearXNG base URL" }], runnable: true,
    fields: [{ key: "numResults", label: "Results", type: "number", min: 1, max: 20 }], defaults: { numResults: 5 },
    build: (c) => ({ $new: r("@langchain/community/tools/searxng_search", "SearxngSearch"), args: [{ apiBase: { $env: "SEARXNG_API_BASE" }, params: { numResults: num(c.numResults, 5), format: "json" } }] }),
  },
  {
    id: "dataforseo", label: "DataForSEO", group: "search", icon: "Search",
    description: "SERP data from DataForSEO.",
    pkg: ["@langchain/community"], env: [{ name: "DATAFORSEO_LOGIN", label: "DataForSEO login" }, { name: "DATAFORSEO_PASSWORD", label: "DataForSEO password" }], runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/community/tools/dataforseo_api_search", "DataForSeoAPISearch"), args: [{ apiLogin: { $env: "DATAFORSEO_LOGIN" }, apiPassword: { $env: "DATAFORSEO_PASSWORD" } }] }),
  },

  // ── Web data
  {
    id: "tavily_extract", label: "Tavily Extract", group: "web", icon: "FileText",
    description: "Extracts clean content from a list of URLs.",
    pkg: ["@langchain/tavily"], env: TAVILY_ENV, runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/tavily", "TavilyExtract"), args: [{ tavilyApiKey: { $env: "TAVILY_API_KEY" } }] }),
  },
  {
    id: "tavily_crawl", label: "Tavily Crawl", group: "web", icon: "Network",
    description: "Crawls a website and returns content from many pages.",
    pkg: ["@langchain/tavily"], env: TAVILY_ENV, runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/tavily", "TavilyCrawl"), args: [{ tavilyApiKey: { $env: "TAVILY_API_KEY" } }] }),
  },
  {
    id: "tavily_map", label: "Tavily Map", group: "web", icon: "Workflow",
    description: "Maps a website's structure and returns its URLs.",
    pkg: ["@langchain/tavily"], env: TAVILY_ENV, runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/tavily", "TavilyMap"), args: [{ tavilyApiKey: { $env: "TAVILY_API_KEY" } }] }),
  },

  // ── Knowledge & math
  {
    id: "wikipedia", label: "Wikipedia", group: "knowledge", icon: "BookOpen",
    description: "Looks up Wikipedia articles. Free, no key.",
    pkg: ["@langchain/community"], env: [], runnable: true,
    fields: [
      { key: "topKResults", label: "Articles", type: "number", min: 1, max: 5 },
      { key: "maxDocContentLength", label: "Max characters", type: "number", min: 500, advanced: true },
    ],
    defaults: { topKResults: 3, maxDocContentLength: 4000 },
    build: (c) => ({ $new: r("@langchain/community/tools/wikipedia_query_run", "WikipediaQueryRun"), args: [{ topKResults: num(c.topKResults, 3), maxDocContentLength: num(c.maxDocContentLength, 4000) }] }),
  },
  {
    id: "stackexchange", label: "Stack Exchange", group: "knowledge", icon: "MessagesSquare",
    description: "Searches Stack Overflow answers. Free, no key.",
    pkg: ["@langchain/community"], env: [], runnable: true,
    fields: [{ key: "maxResult", label: "Results", type: "number", min: 1, max: 10 }], defaults: { maxResult: 3 },
    build: (c) => ({ $new: r("@langchain/community/tools/stackexchange", "StackExchangeAPI"), args: [{ maxResult: num(c.maxResult, 3) }] }),
  },
  {
    id: "wolframalpha", label: "Wolfram Alpha", group: "knowledge", icon: "Sigma",
    description: "Computational knowledge: math, science, units and data.",
    pkg: ["@langchain/community"], env: [{ name: "WOLFRAM_ALPHA_APPID", label: "Wolfram Alpha App ID", url: "https://developer.wolframalpha.com" }], runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/community/tools/wolframalpha", "WolframAlphaTool"), args: [{ appid: { $env: "WOLFRAM_ALPHA_APPID" } }] }),
  },
  {
    id: "calculator", label: "Calculator", group: "knowledge", icon: "Calculator",
    description: "Evaluates math expressions exactly.",
    pkg: ["@langchain/community"], env: [], runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/community/tools/calculator", "Calculator"), args: [] }),
  },

  // ── Maps
  {
    id: "google_places", label: "Google Places", group: "maps", icon: "MapPin",
    description: "Finds places, addresses and business details.",
    pkg: ["@langchain/community"], env: [{ name: "GOOGLE_PLACES_API_KEY", label: "Google Places API key" }], runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/community/tools/google_places", "GooglePlacesAPI"), args: [{ apiKey: { $env: "GOOGLE_PLACES_API_KEY" } }] }),
  },
  {
    id: "google_routes", label: "Google Routes", group: "maps", icon: "Route",
    description: "Directions, travel times and routes between places.",
    pkg: ["@langchain/community"], env: [{ name: "GOOGLE_ROUTES_API_KEY", label: "Google Routes API key" }], runnable: true, fields: [], defaults: {},
    build: () => ({ $new: r("@langchain/community/tools/google_routes", "GoogleRoutesAPI"), args: [{ apiKey: { $env: "GOOGLE_ROUTES_API_KEY" } }] }),
  },

  // ── Media
  {
    id: "dalle", label: "DALL·E Images", group: "media", icon: "Image",
    description: "Generates images from text with OpenAI's image models.",
    pkg: ["@langchain/openai"], env: [{ name: "OPENAI_API_KEY", label: "OpenAI API key" }], runnable: true,
    fields: [{ key: "model", label: "Model", type: "select", options: ["dall-e-3", "gpt-image-1"].map((v) => ({ value: v, label: v })) }],
    defaults: { model: "dall-e-3" },
    build: (c) => ({ $new: r("@langchain/openai", "DallEAPIWrapper"), args: [{ model: String(c.model || "dall-e-3"), apiKey: { $env: "OPENAI_API_KEY" } }] }),
  },
];

export function prebuiltTool(id: string) {
  return PREBUILT_TOOLS.find((t) => t.id === id);
}

export const PACKAGE_VERSIONS: Record<string, string> = {
  "@composio/core": "^0.28.0",
  "@composio/langchain": "^0.11.2",
  langchain: "^1.6.2",
  "@langchain/core": "^1.3.5",
  "@langchain/langgraph": "^1.7.1",
  "@langchain/langgraph-checkpoint": "^1.2.2",
  "@langchain/openai": "^1.8.1",
  "@langchain/anthropic": "^1.6.0",
  "@langchain/google": "^0.2.12",
  "@langchain/google-vertexai": "^2.3.5",
  "@langchain/google-genai": "^2.3.5",
  "@langchain/aws": "^1.5.2",
  "@langchain/groq": "^1.3.1",
  "@langchain/mistralai": "^1.2.0",
  "@langchain/deepseek": "^1.1.22",
  "@langchain/xai": "^1.5.3",
  "@langchain/cerebras": "^1.0.4",
  "@langchain/cohere": "^1.1.0",
  "@langchain/perplexity": "^0.3.0",
  "@langchain/fireworks": "^0.2.22",
  "@langchain/together-ai": "^0.2.22",
  "@langchain/ollama": "^1.3.0",
  "@langchain/tavily": "^1.2.0",
  "@langchain/exa": "^1.0.2",
  "exa-js": "^2.28.0",
  "@langchain/community": "^1.1.29",
  "duck-duck-scrape": "^2.2.7",
  "@langchain/mcp-adapters": "^2.0.2",
  "@langchain/langgraph-checkpoint-postgres": "^1.1.3",
  "@langchain/langgraph-checkpoint-sqlite": "^1.1.0",
  "@langchain/langgraph-checkpoint-redis": "^1.1.1",
  "@langchain/langgraph-checkpoint-mongodb": "^1.5.1",
  mongodb: "^7.9.0",
  vitest: "^5.1.0",
  vite: "^8.3.0",
  "@langchain/textsplitters": "^1.0.2",
  "@langchain/classic": "^1.0.58",
  "pdf-parse": "^2.4.5",
  deepagents: "^1.16.3",
  zod: "^4.6.7",
  pg: "^8.23.1",
  dotenv: "^16.6.1",
  typescript: "^5.9.3",
  tsx: "^4.23.15",
  hono: "^4.13.17",
  "@hono/node-server": "^2.1.6",
  "@types/node": "^22.20.5",
  "@types/pg": "^8.23.1",
};

/** npm package that a module specifier belongs to. */
export function packageOf(spec: string) {
  const parts = spec.split("/");
  return spec.startsWith("@") ? parts.slice(0, 2).join("/") : parts[0];
}
