// Python export — models, knowledge (RAG) and MCP servers.

import { cfg } from "../../workflow/graph";
import type { KeyValue, UploadRef, WorkflowNode } from "../../workflow/types";
import type { GeneratedFile } from "../generate";
import {
  addDep,
  guardConfigPy,
  indent,
  pylit,
  py,
  pyProvider,
  pyName,
  safeFileName,
  type PyCtx,
} from "./base";
import { mcpPy, type McpContextDef } from "./runtime";

export function buildModels(ctx: PyCtx): GeneratedFile | undefined {
  const models = ctx.nodes.filter((n) => n.type.startsWith("model."));
  if (!models.length) return;
  const imports = [
    "import os",
    "from langchain.chat_models import init_chat_model",
  ];
  const lines: string[] = [];
  let cache = false;
  for (const m of models) {
    const providerId = m.type.slice("model.".length);
    const info = pyProvider(providerId);
    addDep(ctx, info.package);
    const name = cfg<string>(m, "model", info.models[0] ?? "");
    const args: string[] = [];
    const temp = m.data.config.temperature;
    if (temp !== "" && temp !== undefined) args.push(`temperature=${Number(temp)}`);
    if (m.data.config.maxTokens) args.push(`max_tokens=${Number(m.data.config.maxTokens)}`);
    const retries = m.data.config.maxRetries;
    if (retries !== "" && retries !== undefined) args.push(`max_retries=${Number(retries)}`);
    if (m.data.config.timeout) args.push(`timeout=${Number(m.data.config.timeout)}`);
    if (m.data.config.maxConcurrency) {
      ctx.warnings.push(`${m.data.label}: max concurrency only applies to batch model calls and was not exported.`);
    }
    if (m.data.config.cache) cache = true;
    const varName = ctx.v(m, "_model");
    if (providerId === "custom") {
      const keyEnv = cfg<string>(m, "apiKeyEnv", "");
      if (keyEnv) ctx.env.set(keyEnv, `API key for ${m.data.label} (${cfg(m, "baseUrl", "custom endpoint")})`);
      imports.push("from langchain_openai import ChatOpenAI");
      const custom = [`model=${py(name || info.models[0])}`, `base_url=${py(cfg(m, "baseUrl", ""))}`];
      if (keyEnv) custom.push(`api_key=os.environ[${py(keyEnv)}]`);
      for (const a of args) {
        const key = a.split("=")[0];
        if (["temperature", "max_tokens", "max_retries", "timeout"].includes(key)) custom.push(a);
      }
      lines.push(`# ${m.data.label}\n${varName} = ChatOpenAI(${custom.join(", ")})`);
      continue;
    }
    for (const e of info.env) ctx.env.set(e.name, `${info.label} — ${e.label}`);
    if (providerId === "ollama" && m.data.config.baseUrl) args.push(`base_url=${py(cfg(m, "baseUrl", ""))}`);
    const id = `${info.id}:${name}`;
    lines.push(`# ${m.data.label}\n${varName} = init_chat_model(${py(id)}${args.length ? `, ${args.join(", ")}` : ""})`);
  }
  if (cache) {
    imports.push("from langchain_core.caches import InMemoryCache", "from langchain_core.globals import set_llm_cache");
    lines.unshift("# Identical prompts return the stored answer (in-memory; swap for a shared cache in production).\nset_llm_cache(InMemoryCache())");
  }
  return {
    path: "src/models.py",
    language: "python",
    content: `${[...new Set(imports)].join("\n")}\n\n# Credentials are read from environment variables by each provider package.\n${lines.join("\n\n")}\n`,
  };
}

function dataFilesFor(ctx: PyCtx) {
  const ragNodes = ctx.nodes.filter((n) => n.type.startsWith("rag."));
  const sourcesOf = (n: WorkflowNode) => {
    const files = (cfg<UploadRef[]>(n, "uploads", []) ?? []).map((u) => {
      const content = ctx.uploads[u.id];
      let p = ctx.dataPathFor.get(u.id);
      if (!p) {
        let fname = safeFileName(u.name);
        while (ctx.dataFiles.some((f) => f.path === `data/${fname}`)) fname = `${ctx.dataFiles.length}-${fname}`;
        p = `data/${fname}`;
        ctx.dataPathFor.set(u.id, p);
        if (content) ctx.dataFiles.push({ path: p, content: content.text, language: "text" });
        else ctx.warnings.push(`${u.name} couldn't be read from this browser's storage, so add it to ${p} yourself.`);
      }
      return `./${p}`;
    });
    return {
      files: [...files, ...(cfg<string[]>(n, "files", []) ?? []).filter(Boolean)],
      urls: (cfg<string[]>(n, "urls", []) ?? []).filter(Boolean),
    };
  };
  return { ragNodes, sourcesOf };
}

export function buildKnowledge(ctx: PyCtx): { file?: GeneratedFile; ragNodes: WorkflowNode[] } {
  const { ragNodes, sourcesOf } = dataFilesFor(ctx);
  if (!ragNodes.length) return { ragNodes };
  const imports = new Set<string>(["from src.helpers import load_documents"]);
  const lines: string[] = [];
  const docsExpr = (n: WorkflowNode) => ctx.g.slot(n.id, "documents").map((d) => `*${ctx.v(d, "_docs")}`);
  for (const n of (await_topological(ragNodes, ctx))) {
    if (n.type === "rag.loader") {
      const s = sourcesOf(n);
      lines.push(`# ${n.data.label}\n${ctx.v(n, "_docs")} = load_documents(files=${pylit(s.files)}, urls=${pylit(s.urls)})`);
    } else if (n.type === "rag.splitter") {
      addDep(ctx, "langchain-text-splitters");
      imports.add("from langchain_text_splitters import RecursiveCharacterTextSplitter");
      lines.push(
        `# ${n.data.label}\n${ctx.v(n, "_docs")} = RecursiveCharacterTextSplitter(chunk_size=${Number(cfg(n, "chunkSize", 1000))}, chunk_overlap=${Number(cfg(n, "chunkOverlap", 200))}).split_documents([${docsExpr(n).join(", ")}])`,
      );
    } else if (n.type === "rag.embeddings") {
      addDep(ctx, "langchain-openai");
      ctx.env.set("OPENAI_API_KEY", "OpenAI API key (embeddings)");
      imports.add("from langchain_openai import OpenAIEmbeddings");
      lines.push(`# ${n.data.label}\n${ctx.v(n, "_embeddings")} = OpenAIEmbeddings(model=${py(cfg(n, "model", "text-embedding-3-small"))})`);
    } else if (n.type === "rag.vectorstore") {
      imports.add("from langchain_core.vectorstores import InMemoryVectorStore");
      const emb = ctx.g.slot(n.id, "embeddings")[0];
      if (!emb) ctx.warnings.push(`${n.data.label} has no Embeddings connected.`);
      const store = ctx.v(n, "_store");
      lines.push(
        `# ${n.data.label}\n${store} = InMemoryVectorStore(${emb ? ctx.v(emb, "_embeddings") : "None  # connect Embeddings"})\n${store}.add_documents([${docsExpr(n).join(", ")}])`,
      );
    } else if (n.type === "rag.pipeline") {
      addDep(ctx, "langchain-openai");
      addDep(ctx, "langchain-text-splitters");
      ctx.env.set("OPENAI_API_KEY", "OpenAI API key (embeddings)");
      imports.add("from langchain_openai import OpenAIEmbeddings");
      imports.add("from langchain_core.vectorstores import InMemoryVectorStore");
      imports.add("from langchain_text_splitters import RecursiveCharacterTextSplitter");
      const s = sourcesOf(n);
      const raw = ctx.v(n, "_raw");
      const chunks = ctx.v(n, "_chunks");
      const store = ctx.v(n, "_store");
      lines.push(
        `# ${n.data.label}: load → split → embed → index\n${raw} = load_documents(files=${pylit(s.files)}, urls=${pylit(s.urls)})\n${chunks} = RecursiveCharacterTextSplitter(chunk_size=${Number(cfg(n, "chunkSize", 1000))}, chunk_overlap=${Number(cfg(n, "chunkOverlap", 200))}).split_documents(${raw})\n${store} = InMemoryVectorStore(OpenAIEmbeddings(model=${py(cfg(n, "embeddingModel", "text-embedding-3-small"))}))\n${store}.add_documents(${chunks})`,
      );
    }
  }
  return {
    ragNodes,
    file: { path: "src/knowledge.py", language: "python", content: `${[...imports].join("\n")}\n\n${lines.join("\n\n")}\n` },
  };
}

/** rag slots flow upstream, but iterate in dependency order for readable output. */
function await_topological(list: WorkflowNode[], ctx: PyCtx): WorkflowNode[] {
  const ids = new Set(list.map((n) => n.id));
  const out: WorkflowNode[] = [];
  const seen = new Set<string>();
  const visit = (n: WorkflowNode) => {
    if (seen.has(n.id)) return;
    seen.add(n.id);
    for (const e of ctx.g.wf.edges) if (e.target === n.id && e.sourceHandle === "provides" && ids.has(e.source)) visit(ctx.g.node(e.source)!);
    out.push(n);
  };
  list.forEach(visit);
  return out;
}

export function buildMcp(ctx: PyCtx): { file?: GeneratedFile; servers: WorkflowNode[] } {
  const servers = ctx.nodes.filter((n) => n.type === "mcp.server" || n.type === "skill.external");
  if (!servers.length) return { servers };
  addDep(ctx, "langchain[mcp]", ">=1.4.0");
  let usesEnv = false;
  const defs = servers.map((s) => {
    const name = serverNameOf(ctx, s);
    if (s.type === "skill.external") {
      const preset = cfg(s, "preset", "langchain-docs");
      const url =
        preset === "langchain-docs" ? "https://docs.langchain.com/mcp" : preset === "langchain-reference" ? "https://reference.langchain.com/mcp" : cfg(s, "url", "");
      const tokenEnv = cfg<string>(s, "tokenEnv", "");
      if (tokenEnv) ctx.env.set(tokenEnv, `Token for ${s.data.label}`);
      const config = tokenEnv
        ? `{"url": ${py(url)}, "headers": {"Authorization": env(${py(`Bearer \${${tokenEnv}}`)})}}`
        : `{"url": ${py(url)}}`;
      if (tokenEnv) usesEnv = true;
      return { name, config };
    }
    const transport = cfg(s, "transport", "http");
    if (transport === "stdio") {
      return {
        name,
        config: `{"command": ${py(cfg(s, "command", "npx"))}, "args": ${pylit(cfg(s, "args", []))}}`,
      };
    }
    const headers = (cfg<{ key: string; value: string }[]>(s, "headers", []) ?? []).filter((h) => h.key);
    headers.forEach((h) => [...String(h.value).matchAll(/\$\{([A-Z0-9_]+)\}/g)].forEach((m) => ctx.env.set(m[1], `Used in ${s.data.label} headers`)));
    const parts = [`"url": ${py(cfg(s, "url", ""))}`];
    if (transport === "sse") parts.push(`"transport": "sse"`, `"mode": "legacy"`);
    if (headers.length) {
      usesEnv = true;
      parts.push(`"headers": {${headers.map((h) => `${py(h.key)}: env(${py(h.value)})`).join(", ")}}`);
    }
    return { name, config: `{${parts.join(", ")}}` };
  });
  const contextNodes = ctx.nodes.filter((n) => n.type === "mcp.resource" || n.type === "mcp.prompt");
  const contextDefs: McpContextDef[] = [];
  for (const n of contextNodes) {
    const serverNode = ctx.g.slot(n.id, "server")[0];
    if (!serverNode) {
      ctx.warnings.push(`${n.data.label}: connect an MCP server to load it into prompts.`);
      continue;
    }
    const kind = n.type === "mcp.resource" ? "resource" : "prompt";
    const target = String(kind === "resource" ? cfg(n, "uri", "") : cfg(n, "promptName", ""));
    if (!target) {
      ctx.warnings.push(`${n.data.label}: add the ${kind === "resource" ? "resource URI" : "prompt name"}.`);
      continue;
    }
    const args = Object.fromEntries(
      (cfg<KeyValue[]>(n, "arguments", []) ?? []).filter((a) => a.key).map((a) => [a.key, String(a.value ?? "")]),
    );
    contextDefs.push({ id: n.id, server: serverNameOf(ctx, serverNode), kind, target, arguments: args });
    ctx.mcpContextNodes.add(n.id);
  }
  let content = mcpPy(defs, contextDefs);
  if (usesEnv) {
    content = content.replace("from langchain.mcp import MCPAdapter", "from langchain.mcp import MCPAdapter\n\nfrom src.helpers import env");
  }
  return { servers, file: { path: "src/mcp.py", language: "python", content } };
}

export function serverNameOf(ctx: PyCtx, n: WorkflowNode) {
  if (n.type === "skill.external") {
    const preset = cfg(n, "preset", "langchain-docs");
    if (preset === "langchain-docs") return "docs";
    if (preset === "langchain-reference") return "reference";
  }
  return pyName(cfg(n, "serverName", n.data.label), "server");
}

export function guardConfigCode(ctx: PyCtx, n: WorkflowNode, judge?: string) {
  void ctx;
  return guardConfigPy(n, judge);
}

export { indent };
