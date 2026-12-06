// Python export — tools and memory.

import { cfg } from "../../workflow/graph";
import { prebuiltTool } from "../../workflow/catalog";
import { getComponent } from "../../workflow/registry";
import type { KeyValue, ParamDef, WorkflowNode } from "../../workflow/types";
import type { GeneratedFile } from "../generate";
import {
  addDep,
  isListTool,
  providerOfAgent,
  py,
  pyName,
  pyProvider,
  pyType,
  pylit,
  type PyCtx,
} from "./base";
import { serverNameOf } from "./sections-rag";
import { memoryPy, type MemoryPlan } from "./runtime";

/** Python expression for a built-in tool, or undefined when Python has no equivalent. */
function pyPrebuilt(ctx: PyCtx, id: string, c: Record<string, unknown>): string | undefined {
  const list = (v: unknown) => ((v as string[]) ?? []).map((s) => String(s).trim()).filter(Boolean);
  switch (id) {
    case "openai_web_search": {
      const domains = list(c.allowedDomains);
      return domains.length
        ? `{"type": "web_search", "filters": {"allowed_domains": ${pylit(domains)}}}`
        : `{"type": "web_search"}`;
    }
    case "openai_code_interpreter":
      return `{"type": "code_interpreter"}`;
    case "openai_image_generation":
      return `{"type": "image_generation"}`;
    case "anthropic_web_search": {
      const domains = list(c.allowedDomains);
      const max = Number(c.maxUses) || 5;
      return `{"type": "web_search_20250305", "name": "web_search", "max_uses": ${max}${domains.length ? `, "allowed_domains": ${pylit(domains)}` : ""}}`;
    }
    case "anthropic_web_fetch":
      return `{"type": "web_fetch_20250910", "name": "web_fetch", "max_uses": ${Number(c.maxUses) || 5}}`;
    case "anthropic_code_execution":
      return `{"type": "code_execution_20250825", "name": "code_execution"}`;
    case "gemini_google_search":
      return `{"google_search": {}}`;
    case "gemini_code_execution":
      return `{"code_execution": {}}`;
    case "gemini_url_context":
      return `{"url_context": {}}`;
    case "tavily_search": {
      addDep(ctx, "langchain-tavily");
      ctx.env.set("TAVILY_API_KEY", "Tavily API key — https://app.tavily.com");
      const extras = [`max_results=${Number(c.maxResults) || 5}`, `topic=${py(c.topic || "general")}`];
      if (c.includeAnswer) extras.push("include_answer=True");
      return `TavilySearch(${extras.join(", ")})`;
    }
    case "tavily_extract":
    case "tavily_crawl":
    case "tavily_map": {
      addDep(ctx, "langchain-tavily");
      ctx.env.set("TAVILY_API_KEY", "Tavily API key — https://app.tavily.com");
      return id === "tavily_extract" ? "TavilyExtract()" : id === "tavily_crawl" ? "TavilyCrawl()" : "TavilyMap()";
    }
    case "calculator":
      return "calculator_tool()";
    case "duckduckgo":
      addDep(ctx, "langchain-community");
      addDep(ctx, "duckduckgo-search");
      if (Number(c.maxResults) && Number(c.maxResults) !== 5) {
        ctx.warnings.push("DuckDuckGo Search in Python doesn't take a result count; the default was used.");
      }
      return "DuckDuckGoSearchRun()";
    case "wikipedia":
      addDep(ctx, "langchain-community");
      return `WikipediaQueryRun(api_wrapper=WikipediaAPIWrapper(top_k_results=${Number(c.topKResults) || 3}, doc_content_chars_max=${Number(c.maxDocContentLength) || 4000}))`;
    case "exa_search":
      addDep(ctx, "langchain-exa");
      ctx.env.set("EXASEARCH_API_KEY", "Exa API key — https://dashboard.exa.ai");
      return `build_exa_search_tool(${Number(c.maxResults) || 5})`;
    case "perplexity_search":
      addDep(ctx, "langchain-perplexity");
      ctx.env.set("PERPLEXITY_API_KEY", "Perplexity API key — https://www.perplexity.ai/settings/api");
      return `build_perplexity_search_tool(${Number(c.maxResults) || 5})`;
    case "brave_search":
      addDep(ctx, "langchain-community");
      ctx.env.set("BRAVE_SEARCH_API_KEY", "Brave Search API key — https://brave.com/search/api/");
      return `BraveSearch.from_api_key(os.environ.get("BRAVE_SEARCH_API_KEY", ""), search_kwargs={"max_results": 5})`;
    case "serpapi":
      addDep(ctx, "langchain-community");
      addDep(ctx, "google-search-results");
      ctx.env.set("SERPAPI_API_KEY", "SerpAPI key — https://serpapi.com/manage-api-key");
      return "build_serpapi_tool()";
    case "serper":
      addDep(ctx, "langchain-community");
      ctx.env.set("SERPER_API_KEY", "Serper API key — https://serper.dev");
      return `GoogleSerperRun(api_wrapper=GoogleSerperAPIWrapper(serper_api_key=os.environ.get("SERPER_API_KEY", ""), k=5))`;
    case "searchapi":
      addDep(ctx, "langchain-community");
      ctx.env.set("SEARCHAPI_API_KEY", "SearchApi key — https://www.searchapi.io");
      return `SearchAPIRun(api_wrapper=SearchApiAPIWrapper(searchapi_api_key=os.environ.get("SEARCHAPI_API_KEY", "")))`;
    case "google_custom_search":
      addDep(ctx, "langchain-community");
      addDep(ctx, "google-api-python-client");
      ctx.env.set("GOOGLE_API_KEY", "Google API key");
      ctx.env.set("GOOGLE_CSE_ID", "Google Programmable Search engine ID");
      return "build_google_custom_search_tool(5)";
    case "searxng":
      addDep(ctx, "langchain-community");
      ctx.env.set("SEARXNG_API_BASE", "SearXNG base URL, e.g. https://searx.example.com");
      return `SearxSearchResults(wrapper=SearxSearchWrapper(searx_host=os.environ.get("SEARXNG_API_BASE", "")), num_results=${Number(c.numResults) || 5})`;
    case "dataforseo":
      addDep(ctx, "langchain-community");
      ctx.env.set("DATAFORSEO_LOGIN", "DataForSEO login");
      ctx.env.set("DATAFORSEO_PASSWORD", "DataForSEO password");
      return `DataForSeoAPISearchRun(api_wrapper=DataForSeoAPIWrapper(api_login=os.environ.get("DATAFORSEO_LOGIN", ""), api_password=os.environ.get("DATAFORSEO_PASSWORD", "")))`;
    case "stackexchange":
      addDep(ctx, "langchain-community");
      return `StackExchangeTool(api_wrapper=StackExchangeAPIWrapper(max_results=${Number(c.maxResult) || 3}))`;
    case "wolframalpha":
      addDep(ctx, "langchain-community");
      addDep(ctx, "wolframalpha");
      ctx.env.set("WOLFRAM_ALPHA_APPID", "Wolfram Alpha App ID — https://developer.wolframalpha.com");
      return `WolframAlphaQueryRun(api_wrapper=WolframAlphaAPIWrapper(wolfram_alpha_appid=os.environ.get("WOLFRAM_ALPHA_APPID", "")))`;
    case "google_places":
      ctx.env.set("GOOGLE_PLACES_API_KEY", "Google Places API key");
      return "build_google_places_tool()";
    case "google_routes":
      ctx.env.set("GOOGLE_ROUTES_API_KEY", "Google Routes API key");
      return "build_google_routes_tool()";
    case "dalle":
      addDep(ctx, "openai");
      ctx.env.set("OPENAI_API_KEY", "OpenAI API key");
      return `build_dalle_image_tool(${py(c.model || "dall-e-3")})`;
    default:
      return undefined;
  }
}

const PREBUILT_IMPORTS: Record<string, string[]> = {
  tavily_search: ["from langchain_tavily import TavilySearch"],
  tavily_extract: ["from langchain_tavily import TavilyExtract"],
  tavily_crawl: ["from langchain_tavily import TavilyCrawl"],
  tavily_map: ["from langchain_tavily import TavilyMap"],
  duckduckgo: ["from langchain_community.tools import DuckDuckGoSearchRun"],
  wikipedia: ["from langchain_community.tools import WikipediaQueryRun", "from langchain_community.utilities import WikipediaAPIWrapper"],
  calculator: ["from src.helpers import calculator_tool"],
  exa_search: ["from src.helpers import build_exa_search_tool"],
  perplexity_search: ["from src.helpers import build_perplexity_search_tool"],
  brave_search: ["from langchain_community.tools import BraveSearch"],
  serpapi: ["from src.helpers import build_serpapi_tool"],
  serper: ["from langchain_community.tools import GoogleSerperRun", "from langchain_community.utilities import GoogleSerperAPIWrapper"],
  searchapi: ["from langchain_community.tools import SearchAPIRun", "from langchain_community.utilities import SearchApiAPIWrapper"],
  google_custom_search: ["from src.helpers import build_google_custom_search_tool"],
  searxng: ["from langchain_community.tools import SearxSearchResults", "from langchain_community.utilities import SearxSearchWrapper"],
  dataforseo: ["from langchain_community.tools.dataforseo_api_search import DataForSeoAPISearchRun", "from langchain_community.utilities.dataforseo_api_search import DataForSeoAPIWrapper"],
  stackexchange: ["from langchain_community.tools import StackExchangeTool", "from langchain_community.utilities import StackExchangeAPIWrapper"],
  wolframalpha: ["from langchain_community.tools import WolframAlphaQueryRun", "from langchain_community.utilities import WolframAlphaAPIWrapper"],
  google_places: ["from src.helpers import build_google_places_tool"],
  google_routes: ["from src.helpers import build_google_routes_tool"],
  dalle: ["from src.helpers import build_dalle_image_tool"],
};

export function toolVar(ctx: PyCtx, t: WorkflowNode) {
  return ctx.toolVars.get(t.id) ?? ctx.v(t, isListTool(t) ? "_tools" : "_tool");
}

export function toolSupported(t: WorkflowNode) {
  if (t.type === "tool.python" || t.type === "tool.composio" || t.type === "skill.plugin") return false;
  if (t.type.startsWith("prebuilt.")) {
    return [
      "openai_web_search",
      "openai_code_interpreter",
      "openai_image_generation",
      "anthropic_web_search",
      "anthropic_web_fetch",
      "anthropic_code_execution",
      "gemini_google_search",
      "gemini_code_execution",
      "gemini_url_context",
      "tavily_search",
      "tavily_extract",
      "tavily_crawl",
      "tavily_map",
      "calculator",
      "duckduckgo",
      "wikipedia",
      "exa_search",
      "perplexity_search",
      "brave_search",
      "serpapi",
      "serper",
      "searchapi",
      "google_custom_search",
      "searxng",
      "dataforseo",
      "stackexchange",
      "wolframalpha",
      "google_places",
      "google_routes",
      "dalle",
    ].includes(t.type.slice("prebuilt.".length));
  }
  return true;
}

/** Python f-string for a tool template, e.g. "Hi {{name}}" -> f"Hi {name}". */
function fstring(template: string) {
  const segments = String(template).split(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g);
  let body = "";
  segments.forEach((segment, i) => {
    if (i % 2 === 1) body += `{${pyName(segment)}}`;
    else body += segment.replace(/\\/g, "\\\\").replace(/"/g, '\\"').replace(/\n/g, "\\n").replace(/\{/g, "{{").replace(/\}/g, "}}");
  });
  return `f"${body}"`;
}

function signature(params: ParamDef[]) {
  return (params ?? [])
    .filter((p) => p.name)
    .map((p) => `${pyName(p.name)}: ${pyType(p.type)}`)
    .join(", ");
}

function argsObject(params: ParamDef[]) {
  return `{${(params ?? [])
    .filter((p) => p.name)
    .map((p) => `${py(p.name)}: ${pyName(p.name)}`)
    .join(", ")}}`;
}

export function buildTools(ctx: PyCtx): { file?: GeneratedFile; toolNodes: WorkflowNode[] } {
  const tools = ctx.nodes.filter((n) => getComponent(n.type)?.provides === "tool");
  const imports = new Set<string>(["import httpx", "import os", "from langchain.tools import tool"]);
  const lines: string[] = [];
  const usedFunctions = new Set<string>();
  const fn = (raw: string) => {
    let name = pyName(raw, "run_tool");
    let i = 2;
    while (usedFunctions.has(name)) name = `${pyName(raw, "run_tool")}_${i++}`;
    usedFunctions.add(name);
    return name;
  };

  for (const t of tools) {
    if (t.type === "tool.python") {
      ctx.warnings.push(`${t.data.label}: Python Execution is planned and was not exported again — this project already is Python.`);
      lines.push(`# ${t.data.label}: Python Execution is not available yet and was intentionally left out.`);
      continue;
    }
    if (t.type === "tool.composio") {
      ctx.warnings.push(`${t.data.label}: Composio isn't exported to Python; rebuild it as an HTTP tool or call Composio's Python SDK yourself.`);
      lines.push(`# ${t.data.label}: Composio's Python SDK was not generated.`);
      continue;
    }
    if (t.type === "skill.plugin") {
      ctx.warnings.push(`${t.data.label}: npm plugins have no Python equivalent and were skipped.`);
      lines.push(`# ${t.data.label}: npm plugin ${py(cfg(t, "packageName", ""))} has no Python equivalent.`);
      continue;
    }
    const varName = toolVar(ctx, t);
    const tname = String(cfg(t, "name", t.data.label));
    if (t.type.startsWith("prebuilt.")) {
      const id = t.type.slice("prebuilt.".length);
      const spec = prebuiltTool(id);
      const expr = pyPrebuilt(ctx, id, t.data.config);
      if (!expr) {
        ctx.warnings.push(`${t.data.label} isn't available in the Python export yet; add it as a Custom Tool.`);
        continue;
      }
      (PREBUILT_IMPORTS[id] ?? []).forEach((l) => imports.add(l));
      const note = spec?.provider ? ` — runs on ${pyProvider(spec.provider).label}'s servers` : "";
      lines.push(`# ${t.data.label}${note}\n${varName} = ${expr}`);
      continue;
    }
    switch (t.type) {
      case "tool.custom": {
        const params = cfg<ParamDef[]>(t, "params", []) ?? [];
        const name = fn(tname);
        ctx.toolVars.set(t.id, name);
        const sig = signature(params);
        const argc = argsObject(params);
        if (cfg(t, "mode", "template") === "code") {
          ctx.warnings.push(
            `${t.data.label}: its JavaScript body was not translated. The Python tool is a stub — port the logic by hand.`,
          );
          lines.push(
            `@tool\ndef ${name}(${sig}) -> str:\n    ${py(cfg(t, "description", ""))}\n    raise NotImplementedError("Port this tool from JavaScript.")`,
          );
        } else {
          lines.push(
            `@tool\nasync def ${name}(${sig}) -> str:\n    ${py(cfg(t, "description", ""))}\n    return ${fstring(cfg(t, "template", ""))}`,
          );
        }
        void argc;
        break;
      }
      case "tool.http": {
        const params = cfg<ParamDef[]>(t, "params", []) ?? [];
        const name = fn(tname);
        ctx.toolVars.set(t.id, name);
        const headers = (cfg<KeyValue[]>(t, "headers", []) ?? []).filter((h) => h.key);
        headers.forEach((h) => [...String(h.value).matchAll(/\$\{([A-Z0-9_]+)\}/g)].forEach((m) => ctx.env.set(m[1], `Used by ${t.data.label}`)));
        const method = cfg(t, "method", "GET");
        const hasBody = ["POST", "PUT", "PATCH"].includes(method) && cfg(t, "body", "");
        const head = headers.length ? `{${headers.map((h) => `${py(h.key)}: env(${py(h.value)})`).join(", ")}}` : "{}";
        if (headers.length) imports.add("from src.helpers import env");
        imports.add("from src.helpers import fill_url, read_response");
        lines.push(
          `@tool\nasync def ${name}(${signature(params)}) -> str:\n    ${py(cfg(t, "description", ""))}\n    async with httpx.AsyncClient() as client:\n        res = await client.request(${py(method)}, fill_url(${py(cfg(t, "url", ""))}, ${argsObject(params)}), headers=${head}${hasBody ? `, content=${fstring(cfg(t, "body", ""))}` : ""})\n    return read_response(res)`,
        );
        break;
      }
      case "tool.api": {
        const name = fn(tname);
        ctx.toolVars.set(t.id, name);
        imports.add("from typing import Literal");
        imports.add("from urllib.parse import urljoin");
        imports.add("from src.helpers import read_response");
        const authEnv = cfg<string>(t, "authEnv", "");
        if (authEnv) ctx.env.set(authEnv, `Credential for ${t.data.label}`);
        const allowWrite = !!t.data.config.allowWrite;
        const prefix = cfg<string>(t, "authPrefix", "");
        const methods = allowWrite ? ["GET", "POST", "PUT", "PATCH", "DELETE"] : ["GET"];
        const auth = authEnv
          ? `\n    if os.environ.get(${py(authEnv)}):\n        headers[${py(cfg(t, "authHeader", "Authorization"))}] = ${prefix ? `${py(prefix + " ")} + os.environ[${py(authEnv)}]` : `os.environ[${py(authEnv)}]`}`
          : "";
        lines.push(
          `@tool\nasync def ${name}(method: Literal[${methods.map(py).join(", ")}], path: str, body: str = "") -> str:\n    ${py(cfg(t, "description", ""))}\n    headers = {"Content-Type": "application/json"}${auth}\n    async with httpx.AsyncClient() as client:\n        res = await client.request(method, urljoin(${py(cfg(t, "baseUrl", ""))}, path), headers=headers, content=body if method != "GET" and body else None)\n    return read_response(res)`,
        );
        break;
      }
      case "tool.database": {
        addDep(ctx, "psycopg[binary]", "latest");
        const connEnv = cfg<string>(t, "connectionEnv", "DATABASE_URL");
        ctx.env.set(connEnv, "Postgres connection string");
        imports.add("from src.helpers import postgres_tools");
        const readOnly = t.data.config.readOnly !== false;
        lines.push(
          `# ${t.data.label} — read-only by default; ${Number(cfg(t, "rowLimit", 100))} rows per query\n${varName} = postgres_tools(${py(connEnv)}, read_only=${readOnly ? "True" : "False"}, row_limit=${Number(cfg(t, "rowLimit", 100))})`,
        );
        break;
      }
      case "tool.files": {
        imports.add("from src.helpers import file_tools");
        const allowWrite = t.data.config.allowWrite !== false;
        lines.push(
          `# ${t.data.label} — every path is resolved inside ${cfg(t, "rootDir", "./workspace")}\n${varName} = file_tools(${py(cfg(t, "rootDir", "./workspace"))}, allow_write=${allowWrite ? "True" : "False"})`,
        );
        break;
      }
      case "rag.retriever":
      case "rag.pipeline": {
        const store = t.type === "rag.pipeline" ? t : ctx.g.slot(t.id, "vectorstore")[0];
        if (!store) {
          ctx.warnings.push(`${t.data.label} has no vector store and was skipped.`);
          continue;
        }
        imports.add("from src import knowledge");
        const name = fn(tname);
        ctx.toolVars.set(t.id, name);
        lines.push(
          `@tool\ndef ${name}(query: str) -> str:\n    ${py(cfg(t, "description", ""))}\n    docs = knowledge.${ctx.v(store, "_store")}.similarity_search(query, k=${Number(cfg(t, "k", 4))})\n    return "\\n\\n---\\n\\n".join(f"[{d.metadata.get('source', 'doc')}]\\n{d.page_content}" for d in docs)`,
        );
        break;
      }
      case "mcp.tool": {
        const server = ctx.g.slot(t.id, "server")[0];
        if (!server) {
          ctx.warnings.push(`${t.data.label} has no MCP server and was skipped.`);
          continue;
        }
        imports.add("from src.mcp import mcp_tools");
        const only = (cfg<string[]>(t, "tools", []) ?? []).filter(Boolean);
        lines.push(
          `# ${t.data.label}\n${varName} = mcp_tools(${py(serverNameOf(ctx, server))}${only.length ? `, ${pylit(only)}` : ""})`,
        );
        break;
      }
    }
  }
  if (!lines.length) return { toolNodes: tools };
  return {
    toolNodes: tools,
    file: { path: "src/tools.py", language: "python", content: `${[...imports].sort().join("\n")}\n\n${lines.join("\n\n")}\n` },
  };
}

export function toolRefsPy(ctx: PyCtx, n: WorkflowNode): string[] {
  const refs: string[] = [];
  const prov = providerOfAgent(ctx, n);
  for (const t of ctx.g.slot(n.id, "tools")) {
    if (!toolSupported(t)) {
      continue;
    }
    if (t.type.startsWith("prebuilt.")) {
      const spec = prebuiltTool(t.type.slice("prebuilt.".length));
      const pyProviderId = spec?.provider === "google" ? "google_genai" : spec?.provider;
      const agentProvider = prov === "google" ? "google_genai" : prov === "bedrock" ? "bedrock_converse" : prov;
      if (spec?.provider && agentProvider && pyProviderId !== agentProvider) {
        ctx.warnings.push(`${t.data.label} only works with ${pyProvider(spec.provider).label} models, so it was not attached to ${n.data.label}.`);
        continue;
      }
    }
    ctx.needs.tools = true;
    refs.push(isListTool(t) ? `*tools.${toolVar(ctx, t)}` : `tools.${toolVar(ctx, t)}`);
  }
  for (const s of ctx.g.slot(n.id, "mcp")) {
    const only = s.type === "mcp.server" ? (cfg<string[]>(s, "toolFilter", []) ?? []) : [];
    ctx.needs.mcp = true;
    refs.push(`*mcp.mcp_tools(${py(serverNameOf(ctx, s))}${only.length ? `, ${pylit(only)}` : ""})`);
  }
  if (ctx.g.slot(n.id, "memory").some((m) => m.type === "memory.longTerm")) {
    ctx.needs.memory = true;
    refs.push("*memory_tools(memory.STORE_NAMESPACE)");
  }
  return refs;
}

export function buildMemory(ctx: PyCtx): {
  file?: GeneratedFile;
  memoryNodes: WorkflowNode[];
  checkpointer: boolean;
  store: boolean;
} {
  const memoryNodes = ctx.nodes.filter((n) => n.type.startsWith("memory."));
  if (!memoryNodes.length) return { memoryNodes, checkpointer: false, store: false };
  const plan: MemoryPlan = { threadId: "default" };
  const persistent = memoryNodes.find((n) => n.type === "memory.persistent");
  if (persistent) {
    const backend = cfg<string>(persistent, "backend", "postgres");
    const envName = cfg<string>(persistent, "connectionEnv", "DATABASE_URL") || "DATABASE_URL";
    const kind = backend === "sqlite" ? "sqlite" : backend === "redis" ? "redis" : backend === "mongodb" ? "mongodb" : "postgres";
    if (kind === "sqlite") ctx.env.set(envName, "SQLite file for checkpoints, e.g. ./checkpoints.db");
    else if (kind === "redis") ctx.env.set(envName, "Redis URL for checkpoints, e.g. redis://localhost:6379");
    else if (kind === "mongodb") ctx.env.set(envName, "MongoDB connection string for checkpoints");
    else ctx.env.set(envName, "Postgres connection string for checkpoints");
    plan.checkpointer = { backend: kind, envName, label: persistent.data.label };
    addDep(ctx, kind === "sqlite" ? "langgraph-checkpoint-sqlite" : kind === "redis" ? "langgraph-checkpoint-redis" : kind === "mongodb" ? "langgraph-checkpoint-mongodb" : "langgraph-checkpoint-postgres");
  } else if (memoryNodes.some((n) => ["memory.conversation", "memory.checkpoint", "memory.shortTerm"].includes(n.type))) {
    // Conversation/checkpoint memory: in-process by default, or a real database from the node's Storage choice.
    const memNode = memoryNodes.find((n) => n.type === "memory.conversation" || n.type === "memory.checkpoint");
    const backend = memNode ? cfg<string>(memNode, "backend", "memory") : "memory";
    if (memNode && (backend === "sqlite" || backend === "postgres")) {
      const envName = cfg<string>(memNode, "connectionEnv", "DATABASE_URL") || "DATABASE_URL";
      ctx.env.set(envName, backend === "sqlite" ? "SQLite file for checkpoints, e.g. ./checkpoints.db" : "Postgres connection string for checkpoints");
      plan.checkpointer = { backend, envName, label: memNode.data.label };
      addDep(ctx, backend === "sqlite" ? "langgraph-checkpoint-sqlite" : "langgraph-checkpoint-postgres");
    } else {
      plan.inMemory = true;
    }
  }
  const longTerm = memoryNodes.find((n) => n.type === "memory.longTerm");
  if (longTerm) {
    const storage = cfg<string>(longTerm, "storage", "memory");
    const envName = cfg<string>(longTerm, "connectionEnv", "DATABASE_URL") || "DATABASE_URL";
    const kind = storage === "postgres" ? "postgres" : storage === "redis" ? "redis" : storage === "mongodb" ? "mongodb" : "memory";
    if (kind === "postgres") ctx.env.set(envName, "Postgres connection string for long-term memory");
    if (kind === "redis") ctx.env.set(envName, "Redis URL for long-term memory");
    if (kind === "mongodb") ctx.env.set(envName, "MongoDB connection string for long-term memory");
    if (kind !== "memory") {
      addDep(ctx, kind === "postgres" ? "langgraph-checkpoint-postgres" : kind === "redis" ? "langgraph-checkpoint-redis" : "langgraph-checkpoint-mongodb");
    }
    plan.store = { storage: kind, envName, namespace: cfg(longTerm, "namespace", "memories"), label: longTerm.data.label };
  }
  const conv = memoryNodes.find((n) => n.type === "memory.conversation");
  if (conv) plan.threadId = cfg(conv, "threadId", "default");
  return {
    memoryNodes,
    checkpointer: !!plan.checkpointer || !!plan.inMemory,
    store: !!plan.store,
    file: { path: "src/memory.py", language: "python", content: memoryPy(plan) },
  };
}
