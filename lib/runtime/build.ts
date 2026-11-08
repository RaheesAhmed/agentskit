import "server-only";
import { InMemoryCache } from "@langchain/core/caches";

// Builds real LangChain objects for the test runner from the same catalog the
// code exporter uses. Every module is imported through a static map so the
// deployment bundler can trace and include it.

import type { BaseChatModel } from "@langchain/core/language_models/chat_models";
import { Document } from "@langchain/core/documents";
import type { Expr, Ref } from "../workflow/catalog";
import { providerInfo, providerKeyEnv } from "../workflow/catalog";
import { cfg } from "../workflow/graph";
import type { WorkflowNode } from "../workflow/types";

type Mod = Record<string, unknown>;
const MODULES: Record<string, () => Promise<Mod>> = {
  "@langchain/openai": () => import("@langchain/openai"),
  "@langchain/aws": () => import("@langchain/aws"),
  "@langchain/google-genai": () => import("@langchain/google-genai"),
  "@langchain/google-vertexai": () => import("@langchain/google-vertexai"),
  "@langchain/fireworks": () => import("@langchain/fireworks"),
  "@langchain/together-ai": () => import("@langchain/together-ai"),
  "@langchain/ollama": () => import("@langchain/ollama"),
  "@langchain/anthropic": () => import("@langchain/anthropic"),
  "@langchain/google": () => import("@langchain/google"),
  "@langchain/mistralai": () => import("@langchain/mistralai"),
  "@langchain/groq": () => import("@langchain/groq"),
  "@langchain/deepseek": () => import("@langchain/deepseek"),
  "@langchain/xai": () => import("@langchain/xai"),
  "@langchain/cerebras": () => import("@langchain/cerebras"),
  "@langchain/cohere": () => import("@langchain/cohere"),
  "@langchain/perplexity": () => import("@langchain/perplexity"),
  "@langchain/tavily": () => import("@langchain/tavily"),
  "@langchain/exa": () => import("@langchain/exa"),
  "exa-js": () => import("exa-js"),
  "@langchain/community/tools/brave_search": () => import("@langchain/community/tools/brave_search"),
  "@langchain/community/tools/duckduckgo_search": () => import("@langchain/community/tools/duckduckgo_search"),
  "@langchain/community/tools/serpapi": () => import("@langchain/community/tools/serpapi"),
  "@langchain/community/tools/serper": () => import("@langchain/community/tools/serper"),
  "@langchain/community/tools/searchapi": () => import("@langchain/community/tools/searchapi"),
  "@langchain/community/tools/google_custom_search": () => import("@langchain/community/tools/google_custom_search"),
  "@langchain/community/tools/dataforseo_api_search": () => import("@langchain/community/tools/dataforseo_api_search"),
  "@langchain/community/tools/wikipedia_query_run": () => import("@langchain/community/tools/wikipedia_query_run"),
  "@langchain/community/tools/stackexchange": () => import("@langchain/community/tools/stackexchange"),
  "@langchain/community/tools/wolframalpha": () => import("@langchain/community/tools/wolframalpha"),
  "@langchain/community/tools/calculator": () => import("@langchain/community/tools/calculator"),
  "@langchain/community/tools/google_places": () => import("@langchain/community/tools/google_places"),
  "@langchain/community/tools/google_routes": () => import("@langchain/community/tools/google_routes"),
};

async function resolveRef(r: Ref): Promise<unknown> {
  const load = MODULES[r.from];
  if (!load) throw new Error(`${r.from} isn't available in the test runner.`);
  const mod = await load();
  return r.isDefault ? ((mod.default as Mod | undefined)?.default ?? mod.default) : mod[r.name];
}

/** Evaluates a catalog expression with real credentials. */
export async function evalExpr(e: Expr, creds: Record<string, string>): Promise<unknown> {
  if (e === null || typeof e !== "object") return e;
  if (Array.isArray(e)) return Promise.all(e.map((x) => evalExpr(x, creds)));
  if ("$env" in e) {
    const v = creds[e.$env as string];
    if (!v) throw new Error(`Missing ${e.$env}.`);
    return v;
  }
  if ("$new" in e) {
    const Ctor = (await resolveRef(e.$new as unknown as Ref)) as new (...a: unknown[]) => unknown;
    return new Ctor(...((await evalExpr(e.args as Expr, creds)) as unknown[]));
  }
  if ("$call" in e) {
    const target = (await resolveRef(e.$call as unknown as Ref)) as Record<string, (...a: unknown[]) => unknown>;
    const fn = e.member ? target[e.member as string] : (target as unknown as (...a: unknown[]) => unknown);
    return (fn as (...a: unknown[]) => unknown)(...((await evalExpr(e.args as Expr, creds)) as unknown[]));
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(e)) out[k] = await evalExpr(v as Expr, creds);
  return out;
}

/** Shared in-memory response cache for models with "Cache identical requests". */
const responseCache = new InMemoryCache();

/** Instantiates the chat model class for a model node. */
export async function buildModel(node: WorkflowNode, creds: Record<string, string>): Promise<BaseChatModel> {
  const provider = node.type.slice("model.".length);
  const info = providerInfo(provider);
  if (!info.runnable) throw new Error(`${info.label} isn't available in the test runner — export the code to use it.`);
  const mod = await MODULES[info.pkg]();
  const Ctor = mod[info.className] as new (o: Record<string, unknown>) => BaseChatModel;
  const keyEnv = providerKeyEnv(provider, node.data.config);
  const c = node.data.config;
  const opts: Record<string, unknown> = { model: cfg<string>(node, "model", info.models[0] ?? ""), maxRetries: c.maxRetries === "" || c.maxRetries === undefined ? 2 : Math.min(Number(c.maxRetries), 6) };
  if (c.timeout) opts.timeout = Number(c.timeout);
  if (c.maxConcurrency) opts.maxConcurrency = Number(c.maxConcurrency);
  if (c.cache) opts.cache = responseCache;
  if (keyEnv) opts.apiKey = creds[keyEnv];
  if (provider === "custom") {
    const baseURL = cfg<string>(node, "baseUrl", "");
    assertPublicUrl(baseURL);
    opts.configuration = { baseURL };
  }
  // Providers that authenticate with more than one value.
  if (provider === "azure_openai") {
    delete opts.apiKey;
    Object.assign(opts, {
      azureOpenAIApiKey: creds.AZURE_OPENAI_API_KEY,
      azureOpenAIApiInstanceName: creds.AZURE_OPENAI_API_INSTANCE_NAME,
      azureOpenAIApiDeploymentName: creds.AZURE_OPENAI_API_DEPLOYMENT_NAME || opts.model,
      azureOpenAIApiVersion: creds.AZURE_OPENAI_API_VERSION || "2024-10-21",
    });
  }
  if (provider === "bedrock") {
    delete opts.apiKey;
    opts.region = creds.AWS_DEFAULT_REGION || "us-east-1";
    opts.credentials = { accessKeyId: creds.BEDROCK_AWS_ACCESS_KEY_ID, secretAccessKey: creds.BEDROCK_AWS_SECRET_ACCESS_KEY };
  }
  if (provider === "google-vertexai") {
    delete opts.apiKey;
    let credentials: Record<string, string>;
    try {
      credentials = JSON.parse(creds.GOOGLE_APPLICATION_CREDENTIALS ?? "");
    } catch {
      throw new Error("For test runs, paste the contents of your service-account JSON file as GOOGLE_APPLICATION_CREDENTIALS.");
    }
    opts.authOptions = { credentials, projectId: credentials.project_id };
  }
  if (provider === "ollama") {
    const baseUrl = cfg<string>(node, "baseUrl", "") || "http://localhost:11434";
    assertPublicUrl(baseUrl);
    opts.baseUrl = baseUrl;
  }
  const temp = node.data.config.temperature;
  if (temp !== "" && temp !== undefined) opts.temperature = Number(temp);
  if (node.data.config.maxTokens) opts.maxTokens = Number(node.data.config.maxTokens);
  return new Ctor(opts);
}

/** Loads uploaded documents and web pages for a loader / pipeline node. */
export async function loadSources(node: WorkflowNode, documents: Record<string, { name: string; text: string }>): Promise<Document[]> {
  const docs: Document[] = [];
  for (const u of (node.data.config.uploads as { id: string; name: string }[] | undefined) ?? []) {
    const d = documents[u.id];
    if (!d) throw new Error(`${u.name} wasn't sent with the run. Re-upload it in ${node.data.label}.`);
    docs.push(new Document({ pageContent: d.text, metadata: { source: u.name } }));
  }
  for (const url of ((node.data.config.urls as string[] | undefined) ?? []).filter(Boolean)) {
    assertPublicUrl(url);
    const res = await fetch(url, { signal: AbortSignal.timeout(15_000) });
    if (!res.ok) throw new Error(`Failed to fetch ${url}: HTTP ${res.status}`);
    const html = await res.text();
    const text = html.replace(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\s+/g, " ").trim();
    docs.push(new Document({ pageContent: text, metadata: { source: url } }));
  }
  return docs;
}

/** Blocks requests to private networks from the shared test runner. */
export function assertPublicUrl(raw: string) {
  let u: URL;
  try {
    u = new URL(raw);
  } catch {
    throw new Error(`Invalid URL: ${raw}`);
  }
  if (!["http:", "https:"].includes(u.protocol)) throw new Error("Only http(s) URLs are allowed.");
  // Self-hosters can opt in to local endpoints (Ollama, LM Studio, vLLM…).
  if (process.env.AGENTSKIT_ALLOW_LOCAL_URLS === "1") return;
  const host = u.hostname.toLowerCase().replace(/^\[|\]$/g, "");
  const privateHost =
    host === "localhost" ||
    host.endsWith(".localhost") ||
    host.endsWith(".internal") ||
    host.endsWith(".local") ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[01])\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^0\./.test(host) ||
    host === "::1" ||
    /^f[cd][0-9a-f]{2}:/.test(host) ||
    /^fe80:/.test(host);
  if (privateHost) throw new Error("Requests to private or local addresses are blocked in test runs. Export the code to call local services.");
}
