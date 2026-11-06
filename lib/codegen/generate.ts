// Turns a workflow graph into a runnable Node.js (ESM) project that uses the
// official LangChain.js, LangGraph.js, DeepAgents and MCP adapter APIs.

import { WorkflowGraph, cfg } from "../workflow/graph";
import { getComponent, providerInfo, flowOutputs, isAgentType } from "../workflow/registry";
import type { KeyValue, ParamDef, Project, RouteDef, RuleDef, WorkflowNode } from "../workflow/types";
import { toCamel, toIdent } from "../utils";

export interface GeneratedFile {
  path: string;
  content: string;
  language: "javascript" | "json" | "markdown" | "shell";
}

export interface GeneratedProject {
  files: GeneratedFile[];
  dependencies: Record<string, string>;
  envVars: { name: string; description: string }[];
  warnings: string[];
}

const VERSIONS: Record<string, string> = {
  langchain: "^1.6.2",
  "@langchain/core": "^1.3.5",
  "@langchain/langgraph": "^1.7.1",
  "@langchain/openai": "^1.8.1",
  "@langchain/anthropic": "^1.6.0",
  "@langchain/google": "^0.2.12",
  "@langchain/groq": "^1.3.1",
  "@langchain/mistralai": "^1.2.0",
  "@langchain/ollama": "^1.3.0",
  "@langchain/tavily": "^1.2.0",
  "@langchain/mcp-adapters": "^2.0.2",
  "@langchain/langgraph-checkpoint-postgres": "^1.1.2",
  "@langchain/textsplitters": "^1.0.2",
  "@langchain/classic": "^1.0.58",
  deepagents: "^1.16.3",
  zod: "^4.6.7",
  pg: "^8.23.1",
  dotenv: "^18.0.9",
};

// ─────────────────────────── string helpers
const str = (s: unknown) => JSON.stringify(String(s ?? ""));
function tpl(s: string) {
  return "`" + String(s ?? "").replace(/\\/g, "\\\\").replace(/`/g, "\\`").replace(/\$\{/g, "\\${") + "`";
}
function indent(code: string, n = 2) {
  const pad = " ".repeat(n);
  return code
    .split("\n")
    .map((l) => (l ? pad + l : l))
    .join("\n");
}
function zodFor(params: ParamDef[]) {
  if (!params?.length) return "z.object({})";
  const fields = params
    .filter((p) => p.name)
    .map((p) => {
      const base = p.type === "number" ? "z.number()" : p.type === "boolean" ? "z.boolean()" : "z.string()";
      return `  ${toIdent(p.name)}: ${base}${p.description ? `.describe(${str(p.description)})` : ""},`;
    });
  return `z.object({\n${fields.join("\n")}\n})`;
}
/** Converts "Hello {{name}}" into a JS template literal reading args.name */
function argTemplate(s: string) {
  const escaped = tpl(s).slice(1, -1);
  return "`" + escaped.replace(/\{\{\s*([a-zA-Z0-9_]+)\s*\}\}/g, (_, k: string) => "${args." + toIdent(k) + "}") + "`";
}
function headerObject(headers: KeyValue[]) {
  const rows = (headers ?? []).filter((h) => h.key);
  if (!rows.length) return "{}";
  return `{\n${rows.map((h) => `  ${str(h.key)}: env(${str(h.value)}),`).join("\n")}\n}`;
}

class Namer {
  private used = new Set<string>();
  private map = new Map<string, string>();
  constructor(private style: "camel" | "snake") {}
  get(key: string, base: string) {
    if (this.map.has(key)) return this.map.get(key)!;
    const root = this.style === "camel" ? toCamel(base) : toIdent(base);
    let name = root;
    let i = 2;
    while (this.used.has(name) || RESERVED.has(name)) name = `${root}${this.style === "camel" ? "" : "_"}${i++}`;
    this.used.add(name);
    this.map.set(key, name);
    return name;
  }
}
const RESERVED = new Set(["tool", "z", "env", "graph", "model", "agent", "State", "START", "END", "default", "function", "class", "new", "delete", "import", "export", "return"]);

// ─────────────────────────── generator
export function generateProject(project: Project): GeneratedProject {
  const g = new WorkflowGraph(project.workflow);
  const used = g.usedNodes();
  const nodes = project.workflow.nodes.filter((n) => used.has(n.id));
  const deps = new Set<string>(["langchain", "@langchain/core", "@langchain/langgraph", "zod", "dotenv"]);
  const env = new Map<string, string>();
  const warnings: string[] = [];
  const vars = new Namer("camel");
  const graphNames = new Namer("snake");
  const v = (n: WorkflowNode, suffix = "") => {
    const base = cfg<string>(n, "name", "") || n.data.label;
    const word = suffix.replace(/^_/, "");
    const skip = word && toIdent(base).endsWith(word);
    return vars.get(n.id + suffix, skip ? base : base + suffix);
  };

  const byType = (prefix: string) => nodes.filter((n) => n.type.startsWith(prefix));
  const helpersUsed = new Set<string>();

  // ── models.js
  const models = byType("model.");
  const modelLines: string[] = [];
  for (const m of models) {
    const provider = m.type.split(".")[1];
    const info = providerInfo(provider);
    deps.add(info.pkg);
    if (info.env) env.set(info.env, `${info.label} API key`);
    const name = cfg<string>(m, "customModel", "") || cfg<string>(m, "model", info.models[0]);
    const opts: string[] = [];
    const temp = m.data.config.temperature;
    if (temp !== "" && temp !== undefined) opts.push(`temperature: ${Number(temp)}`);
    const maxTokens = m.data.config.maxTokens;
    if (maxTokens) opts.push(`maxTokens: ${Number(maxTokens)}`);
    const retries = m.data.config.maxRetries;
    if (retries !== "" && retries !== undefined && Number(retries) !== 6) opts.push(`maxRetries: ${Number(retries)}`);
    if (m.data.config.timeout) opts.push(`timeout: ${Number(m.data.config.timeout)}`);
    if (provider === "ollama" && m.data.config.baseUrl) opts.push(`baseUrl: ${str(m.data.config.baseUrl)}`);
    modelLines.push(
      `// ${m.data.label}\nexport const ${v(m, "_model")} = await initChatModel(${str(`${provider}:${name}`)}${opts.length ? `, {\n${opts.map((o) => `  ${o},`).join("\n")}\n}` : ""});`,
    );
  }
  const modelsJs = `import { initChatModel } from "langchain";

// Credentials are read from environment variables by each provider package.
${modelLines.join("\n\n") || "// No models in this workflow."}
`;

  const modelOf = (n: WorkflowNode, slot = "model"): string | undefined => {
    const m = g.slot(n.id, slot)[0];
    return m ? `models.${v(m, "_model")}` : undefined;
  };

  // ── knowledge.js (RAG)
  const ragNodes = nodes.filter((n) => n.type.startsWith("rag."));
  const kLines: string[] = [];
  const kImports = new Set<string>();
  const docsExpr = (n: WorkflowNode): string[] => g.slot(n.id, "documents").map((d) => `...${v(d, "_docs")}`);
  if (ragNodes.length) {
    kImports.add(`import { loadDocuments } from "./lib/helpers.js";`);
    helpersUsed.add("loadDocuments");
  }
  // Order: loaders → splitters (topological on documents) → embeddings → stores → pipelines
  const ordered = topoResources(ragNodes, g);
  for (const n of ordered) {
    if (n.type === "rag.loader") {
      kLines.push(
        `// ${n.data.label}\nexport const ${v(n, "_docs")} = await loadDocuments({\n  files: ${JSON.stringify(cfg(n, "files", []))},\n  urls: ${JSON.stringify(cfg(n, "urls", []))},\n});`,
      );
    } else if (n.type === "rag.splitter") {
      deps.add("@langchain/textsplitters");
      kImports.add(`import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";`);
      kLines.push(
        `// ${n.data.label}\nexport const ${v(n, "_docs")} = await new RecursiveCharacterTextSplitter({\n  chunkSize: ${Number(cfg(n, "chunkSize", 1000))},\n  chunkOverlap: ${Number(cfg(n, "chunkOverlap", 200))},\n}).splitDocuments([${docsExpr(n).join(", ")}]);`,
      );
    } else if (n.type === "rag.embeddings") {
      deps.add("@langchain/openai");
      env.set("OPENAI_API_KEY", "OpenAI API key (embeddings)");
      kImports.add(`import { OpenAIEmbeddings } from "@langchain/openai";`);
      kLines.push(`// ${n.data.label}\nexport const ${v(n, "_embeddings")} = new OpenAIEmbeddings({ model: ${str(cfg(n, "model", "text-embedding-3-small"))} });`);
    } else if (n.type === "rag.vectorstore") {
      deps.add("@langchain/classic");
      kImports.add(`import { MemoryVectorStore } from "@langchain/classic/vectorstores/memory";`);
      const emb = g.slot(n.id, "embeddings")[0];
      kLines.push(
        `// ${n.data.label}\nexport const ${v(n, "_store")} = new MemoryVectorStore(${emb ? v(emb, "_embeddings") : "undefined /* connect Embeddings */"});\nawait ${v(n, "_store")}.addDocuments([${docsExpr(n).join(", ")}]);`,
      );
    } else if (n.type === "rag.pipeline") {
      deps.add("@langchain/openai").add("@langchain/classic").add("@langchain/textsplitters");
      env.set("OPENAI_API_KEY", "OpenAI API key (embeddings)");
      kImports.add(`import { OpenAIEmbeddings } from "@langchain/openai";`);
      kImports.add(`import { MemoryVectorStore } from "@langchain/classic/vectorstores/memory";`);
      kImports.add(`import { RecursiveCharacterTextSplitter } from "@langchain/textsplitters";`);
      kLines.push(
        `// ${n.data.label}: load → split → embed → index
const ${v(n, "_raw")} = await loadDocuments({
  files: ${JSON.stringify(cfg(n, "files", []))},
  urls: ${JSON.stringify(cfg(n, "urls", []))},
});
const ${v(n, "_chunks")} = await new RecursiveCharacterTextSplitter({
  chunkSize: ${Number(cfg(n, "chunkSize", 1000))},
  chunkOverlap: ${Number(cfg(n, "chunkOverlap", 200))},
}).splitDocuments(${v(n, "_raw")});
export const ${v(n, "_store")} = new MemoryVectorStore(new OpenAIEmbeddings({ model: ${str(cfg(n, "embeddingModel", "text-embedding-3-small"))} }));
await ${v(n, "_store")}.addDocuments(${v(n, "_chunks")});`,
      );
    }
  }
  const knowledgeJs = ragNodes.length ? `${[...kImports].join("\n")}\n\n${kLines.join("\n\n")}\n` : "";

  // ── mcp.js
  const mcpServers = nodes.filter((n) => n.type === "mcp.server" || n.type === "skill.external");
  const serverName = (n: WorkflowNode) => {
    if (n.type === "skill.external") {
      const preset = cfg(n, "preset", "langchain-docs");
      if (preset === "langchain-docs") return "docs";
      if (preset === "langchain-reference") return "reference";
    }
    return toIdent(cfg(n, "serverName", n.data.label), "server");
  };
  const mcpContextNodes = nodes.filter((n) => n.type === "mcp.resource" || n.type === "mcp.prompt");
  let mcpJs = "";
  if (mcpServers.length) {
    deps.add("@langchain/mcp-adapters");
    const defs = mcpServers.map((s) => {
      const name = serverName(s);
      if (s.type === "skill.external") {
        const preset = cfg(s, "preset", "langchain-docs");
        const url = preset === "langchain-docs" ? "https://docs.langchain.com/mcp" : preset === "langchain-reference" ? "https://reference.langchain.com/mcp" : cfg(s, "url", "");
        const tokenEnv = cfg<string>(s, "tokenEnv", "");
        if (tokenEnv) env.set(tokenEnv, `Token for ${s.data.label}`);
        return `    ${name}: {\n      url: ${str(url)},${tokenEnv ? `\n      headers: { Authorization: \`Bearer \${process.env.${tokenEnv}}\` },` : ""}\n    },`;
      }
      const t = cfg(s, "transport", "http");
      if (t === "stdio") {
        return `    ${name}: {\n      command: ${str(cfg(s, "command", "npx"))},\n      args: ${JSON.stringify(cfg(s, "args", []))},\n    },`;
      }
      const headers = (cfg<KeyValue[]>(s, "headers", []) ?? []).filter((h) => h.key);
      headers.forEach((h) => [...String(h.value).matchAll(/\$\{([A-Z0-9_]+)\}/g)].forEach((m) => env.set(m[1], `Used in ${s.data.label} headers`)));
      return `    ${name}: {\n      url: ${str(cfg(s, "url", ""))},${t === "sse" ? `\n      transport: "sse",\n      mode: "legacy",` : ""}${headers.length ? `\n      headers: ${indent(headerObject(headers), 6).trim()},` : ""}\n    },`;
    });
    if (mcpServers.some((s) => (cfg<KeyValue[]>(s, "headers", []) ?? []).some((h) => h.key))) helpersUsed.add("env");

    const ctxLines = mcpContextNodes.map((n) => {
      const server = g.slot(n.id, "server")[0];
      const sname = server ? serverName(server) : "missing_server";
      if (n.type === "mcp.resource") {
        return `  // ${n.data.label}\n  ${str(n.id)}: await readResourceText(${str(sname)}, ${str(cfg(n, "uri", ""))}),`;
      }
      const args = Object.fromEntries((cfg<KeyValue[]>(n, "arguments", []) ?? []).filter((a) => a.key).map((a) => [a.key, a.value]));
      return `  // ${n.data.label}\n  ${str(n.id)}: await getPromptText(${str(sname)}, ${str(cfg(n, "promptName", ""))}, ${JSON.stringify(args)}),`;
    });

    mcpJs = `import { MCPAdapter } from "@langchain/mcp-adapters";
${helpersUsed.has("env") ? `import { env } from "./lib/helpers.js";\n` : ""}
// One adapter manages every MCP server in the workflow.
// Tool names are prefixed with the server name, e.g. ${serverName(mcpServers[0])}_<tool>.
export const mcp = new MCPAdapter({
  servers: {
${defs.join("\n")}
  },
});

const allMcpTools = await mcp.listTools();

/** Tools from one server, optionally limited to specific (unprefixed) names. */
export function mcpTools(server, only = []) {
  const prefix = \`\${server}_\`;
  return allMcpTools.filter(
    (t) => t.name.startsWith(prefix) && (only.length === 0 || only.includes(t.name.slice(prefix.length))),
  );
}
${
  mcpContextNodes.length
    ? `
async function readResourceText(server, uri) {
  const client = await mcp.getClient(server);
  if (!client) throw new Error(\`MCP server "\${server}" is not connected\`);
  const res = await client.readResource({ uri });
  return res.contents.map((c) => c.text ?? "").join("\\n");
}

async function getPromptText(server, name, args) {
  const client = await mcp.getClient(server);
  if (!client) throw new Error(\`MCP server "\${server}" is not connected\`);
  const res = await client.getPrompt({ name, arguments: args });
  return res.messages
    .map((m) => (m.content?.type === "text" ? m.content.text : ""))
    .filter(Boolean)
    .join("\\n\\n");
}

/** Context fetched from MCP resources and prompts at startup. */
export const mcpContext = {
${ctxLines.join("\n")}
};
`
    : ""
}`;
  }

  // ── tools.js
  const toolNodes = nodes.filter((n) => getComponent(n.type)?.provides === "tool");
  const tImports = new Set<string>([`import { tool } from "langchain";`, `import * as z from "zod";`]);
  const tLines: string[] = [];
  const pluginImports: string[] = [];
  for (const t of toolNodes) {
    const name = v(t, "_tool");
    const tname = toIdent(cfg(t, "name", t.data.label));
    switch (t.type) {
      case "tool.custom": {
        const mode = cfg(t, "mode", "template");
        const body =
          mode === "code"
            ? `async (args) => {\n${indent(cfg<string>(t, "code", "return null;"), 4)}\n  }`
            : `async (args) => ${argTemplate(cfg(t, "template", ""))}`;
        tLines.push(
          `// ${t.data.label}\nexport const ${name} = tool(\n  ${body},\n  {\n    name: ${str(tname)},\n    description: ${str(cfg(t, "description", ""))},\n    schema: ${indent(zodFor(cfg<ParamDef[]>(t, "params", [])), 4).trim()},\n  },\n);`,
        );
        break;
      }
      case "tool.http": {
        helpersUsed.add("fillUrl").add("readResponse");
        if ((cfg<KeyValue[]>(t, "headers", []) ?? []).some((h) => h.key)) helpersUsed.add("env");
        const method = cfg(t, "method", "GET");
        const hasBody = ["POST", "PUT", "PATCH"].includes(method) && cfg(t, "body", "");
        tLines.push(
          `// ${t.data.label}\nexport const ${name} = tool(\n  async (args) => {\n    const res = await fetch(fillUrl(${str(cfg(t, "url", ""))}, args), {\n      method: ${str(method)},\n      headers: ${indent(headerObject(cfg<KeyValue[]>(t, "headers", [])), 6).trim()},${hasBody ? `\n      body: ${argTemplate(cfg(t, "body", ""))},` : ""}\n    });\n    return readResponse(res);\n  },\n  {\n    name: ${str(tname)},\n    description: ${str(cfg(t, "description", ""))},\n    schema: ${indent(zodFor(cfg<ParamDef[]>(t, "params", [])), 4).trim()},\n  },\n);`,
        );
        (cfg<KeyValue[]>(t, "headers", []) ?? []).forEach((h) =>
          [...String(h.value).matchAll(/\$\{([A-Z0-9_]+)\}/g)].forEach((m) => env.set(m[1], `Used by ${t.data.label}`)),
        );
        break;
      }
      case "tool.api": {
        helpersUsed.add("readResponse");
        const authEnv = cfg<string>(t, "authEnv", "");
        if (authEnv) env.set(authEnv, `Credential for ${t.data.label}`);
        const allowWrite = !!t.data.config.allowWrite;
        const prefix = cfg<string>(t, "authPrefix", "");
        tLines.push(
          `// ${t.data.label}\nexport const ${name} = tool(\n  async ({ method, path, body }) => {\n    const headers = { "Content-Type": "application/json" };${authEnv ? `\n    if (process.env.${authEnv}) headers[${str(cfg(t, "authHeader", "Authorization"))}] = ${prefix ? `\`${prefix} \${process.env.${authEnv}}\`` : `process.env.${authEnv}`};` : ""}\n    const res = await fetch(new URL(path, ${str(cfg(t, "baseUrl", ""))}), {\n      method,\n      headers,\n      body: method === "GET" ? undefined : body,\n    });\n    return readResponse(res);\n  },\n  {\n    name: ${str(tname)},\n    description: ${str(cfg(t, "description", ""))},\n    schema: z.object({\n      method: z.enum(${JSON.stringify(allowWrite ? ["GET", "POST", "PUT", "PATCH", "DELETE"] : ["GET"])}),\n      path: z.string().describe("Path relative to the base URL, including any query string"),\n      body: z.string().optional().describe("JSON request body"),\n    }),\n  },\n);`,
        );
        break;
      }
      case "tool.webSearch": {
        deps.add("@langchain/tavily");
        env.set("TAVILY_API_KEY", "Tavily API key for web search");
        tImports.add(`import { TavilySearch } from "@langchain/tavily";`);
        const opts = [`maxResults: ${Number(cfg(t, "maxResults", 5))}`, `topic: ${str(cfg(t, "topic", "general"))}`];
        if (t.data.config.includeAnswer) opts.push("includeAnswer: true");
        tLines.push(`// ${t.data.label}\nexport const ${name} = new TavilySearch({ ${opts.join(", ")} });`);
        break;
      }
      case "tool.database": {
        deps.add("pg");
        const connEnv = cfg<string>(t, "connectionEnv", "DATABASE_URL");
        env.set(connEnv, "Postgres connection string");
        tImports.add(`import pg from "pg";`);
        const readOnly = t.data.config.readOnly !== false;
        tLines.push(
          `// ${t.data.label}\nconst ${name}Pool = new pg.Pool({ connectionString: process.env.${connEnv} });\nexport const ${name} = tool(\n  async ({ sql }) => {\n    const client = await ${name}Pool.connect();\n    try {${readOnly ? `\n      // Read-only: the transaction rejects any write.\n      await client.query("BEGIN READ ONLY");` : ""}\n      const result = await client.query(sql);${readOnly ? `\n      await client.query("ROLLBACK");` : ""}\n      return JSON.stringify(result.rows.slice(0, ${Number(cfg(t, "rowLimit", 100))}));\n    } catch (err) {${readOnly ? `\n      await client.query("ROLLBACK").catch(() => {});` : ""}\n      return \`SQL error: \${err.message}\`;\n    } finally {\n      client.release();\n    }\n  },\n  {\n    name: ${str(tname)},\n    description: ${str(cfg(t, "description", ""))},\n    schema: z.object({ sql: z.string().describe("A single PostgreSQL statement") }),\n  },\n);`,
        );
        break;
      }
      case "tool.files": {
        helpersUsed.add("safePath");
        tImports.add(`import { readFile, writeFile, readdir, mkdir } from "node:fs/promises";`);
        tImports.add(`import path from "node:path";`);
        const root = str(cfg(t, "rootDir", "./workspace"));
        const allowWrite = t.data.config.allowWrite !== false;
        tLines.push(
          `// ${t.data.label} — every path is resolved inside ${cfg(t, "rootDir", "./workspace")}
const ${name}Root = path.resolve(${root});
await mkdir(${name}Root, { recursive: true });
export const ${name} = [
  tool(async ({ file }) => readFile(safePath(${name}Root, file), "utf8"), {
    name: "read_file",
    description: "Read a text file from the workspace.",
    schema: z.object({ file: z.string().describe("Relative path") }),
  }),
  tool(async ({ dir = "." }) => (await readdir(safePath(${name}Root, dir), { withFileTypes: true })).map((d) => (d.isDirectory() ? d.name + "/" : d.name)).join("\\n"), {
    name: "list_files",
    description: "List files in a workspace directory.",
    schema: z.object({ dir: z.string().optional() }),
  }),${
    allowWrite
      ? `
  tool(
    async ({ file, content }) => {
      const target = safePath(${name}Root, file);
      await mkdir(path.dirname(target), { recursive: true });
      await writeFile(target, content, "utf8");
      return \`Wrote \${content.length} characters to \${file}\`;
    },
    {
      name: "write_file",
      description: "Create or overwrite a text file in the workspace.",
      schema: z.object({ file: z.string(), content: z.string() }),
    },
  ),`
      : ""
  }
];`,
        );
        break;
      }
      case "rag.retriever":
      case "rag.pipeline": {
        const store = t.type === "rag.pipeline" ? t : g.slot(t.id, "vectorstore")[0];
        if (!store) {
          warnings.push(`${t.data.label} has no vector store and was skipped.`);
          continue;
        }
        tImports.add(`import * as knowledge from "./knowledge.js";`);
        tLines.push(
          `// ${t.data.label}\nexport const ${name} = tool(\n  async ({ query }) => {\n    const docs = await knowledge.${v(store, "_store")}.similaritySearch(query, ${Number(cfg(t, "k", 4))});\n    return docs.map((d) => \`[\${d.metadata.source ?? "doc"}]\\n\${d.pageContent}\`).join("\\n\\n---\\n\\n");\n  },\n  {\n    name: ${str(tname)},\n    description: ${str(cfg(t, "description", ""))},\n    schema: z.object({ query: z.string().describe("What to search for") }),\n  },\n);`,
        );
        break;
      }
      case "mcp.tool": {
        const server = g.slot(t.id, "server")[0];
        if (!server) {
          warnings.push(`${t.data.label} has no MCP server and was skipped.`);
          continue;
        }
        tImports.add(`import { mcpTools } from "./mcp.js";`);
        tLines.push(`// ${t.data.label}\nexport const ${name} = mcpTools(${str(serverName(server))}, ${JSON.stringify(cfg(t, "tools", []))});`);
        break;
      }
      case "skill.plugin": {
        const pkg = cfg<string>(t, "packageName", "");
        if (!pkg) {
          warnings.push(`${t.data.label} has no package name and was skipped.`);
          continue;
        }
        const ver = cfg<string>(t, "version", "latest");
        VERSIONS[pkg] = ver === "latest" ? "latest" : ver;
        deps.add(pkg);
        const ns = vars.get(`${t.id}_ns`, `${pkg}_plugin`);
        pluginImports.push(`import * as ${ns} from ${str(pkg)};`);
        tLines.push(`// ${t.data.label} (from ${pkg})\nexport const ${name} = [${ns}[${str(cfg(t, "exportName", "default"))}]].flat();`);
        break;
      }
      case "tool.python":
        warnings.push(`${t.data.label}: Python Execution is planned and was not exported.`);
        tLines.push(`// ${t.data.label}: Python Execution is not available yet and was intentionally left out.`);
        continue;
    }
  }
  for (const p of pluginImports) tImports.add(p);
  const toolsHelpers = [...helpersUsed].filter((h) => ["fillUrl", "env", "readResponse", "safePath"].includes(h));
  if (toolsHelpers.length) tImports.add(`import { ${toolsHelpers.join(", ")} } from "./lib/helpers.js";`);
  const toolsJs = toolNodes.length ? `${[...tImports].join("\n")}\n\n${tLines.join("\n\n")}\n` : "";

  const isArrayTool = (t: WorkflowNode) => ["tool.files", "mcp.tool", "skill.plugin"].includes(t.type);
  const toolRefs = (n: WorkflowNode) => {
    const refs: string[] = [];
    for (const t of g.slot(n.id, "tools")) {
      if (t.type === "tool.python") continue;
      refs.push(isArrayTool(t) ? `...tools.${v(t, "_tool")}` : `tools.${v(t, "_tool")}`);
    }
    for (const s of g.slot(n.id, "mcp")) {
      const only = s.type === "mcp.server" ? (cfg<string[]>(s, "toolFilter", []) ?? []) : [];
      refs.push(`...mcpTools(${str(serverName(s))}${only.length ? `, ${JSON.stringify(only)}` : ""})`);
    }
    return refs;
  };

  // ── memory.js
  const memNodes = nodes.filter((n) => n.type.startsWith("memory."));
  const memImports = new Set<string>();
  const memLines: string[] = [];
  let checkpointer: string | undefined;
  let store: string | undefined;
  const persistent = memNodes.find((n) => n.type === "memory.persistent");
  if (persistent) {
    deps.add("@langchain/langgraph-checkpoint-postgres");
    const e = cfg<string>(persistent, "connectionEnv", "DATABASE_URL");
    env.set(e, "Postgres connection string for checkpoints");
    memImports.add(`import { PostgresSaver } from "@langchain/langgraph-checkpoint-postgres";`);
    memLines.push(`// ${persistent.data.label}: durable checkpoints in Postgres\nexport const checkpointer = PostgresSaver.fromConnString(process.env.${e});\nawait checkpointer.setup();`);
    checkpointer = "memory.checkpointer";
  } else if (memNodes.some((n) => ["memory.conversation", "memory.checkpoint", "memory.shortTerm"].includes(n.type))) {
    memImports.add(`import { MemorySaver } from "@langchain/langgraph";`);
    memLines.push(`// Conversation / checkpoint memory (in-process). Swap for PostgresSaver in production.\nexport const checkpointer = new MemorySaver();`);
    checkpointer = "memory.checkpointer";
  }
  const longTerm = memNodes.find((n) => n.type === "memory.longTerm");
  if (longTerm) {
    memImports.add(`import { InMemoryStore } from "@langchain/langgraph";`);
    memLines.push(`// ${longTerm.data.label}: cross-thread store (namespace "${cfg(longTerm, "namespace", "memories")}")\nexport const store = new InMemoryStore();\nexport const STORE_NAMESPACE = ${str(cfg(longTerm, "namespace", "memories"))};`);
    store = "memory.store";
  }
  const conv = memNodes.find((n) => n.type === "memory.conversation");
  memLines.push(`export const DEFAULT_THREAD_ID = ${str(conv ? cfg(conv, "threadId", "default") : "default")};`);
  const memoryJs = `${[...memImports].join("\n")}\n\n${memLines.join("\n\n")}\n`;

  // ── agents.js
  const aImports = new Set<string>();
  const aLines: string[] = [];
  const subAgentNodes = nodes.filter((n) => n.type === "agent.sub");
  const agentNodes = nodes.filter((n) => isAgentType(n.type));
  const needs = { tools: false, mcp: false, models: false, memory: false, mcpContext: false, z: false, tool: false };

  const promptOf = (n: WorkflowNode, opts: { inlineSkills: boolean }) => {
    const base = cfg<string>(n, "systemPrompt", "");
    const extras: string[] = [];
    for (const s of g.slot(n.id, "skills")) {
      if (s.type === "skill.add" && opts.inlineSkills) {
        extras.push(`\n\n## Skill: ${cfg(s, "name", "")}\nUse when: ${cfg(s, "description", "")}\n\n${cfg(s, "instructions", "")}`);
      } else if (s.type === "mcp.resource" || s.type === "mcp.prompt") {
        needs.mcpContext = true;
        extras.push(`\${"\\n\\n"}\${mcpContext[${str(s.id)}]}`);
      }
    }
    const literal = tpl(base + extras.filter((e) => !e.startsWith("${")).join(""));
    const dyn = extras.filter((e) => e.startsWith("${"));
    return dyn.length ? literal.slice(0, -1) + dyn.join("") + "`" : literal;
  };

  const middlewareFor = (n: WorkflowNode) => {
    const mw: string[] = [];
    if (n.type === "agent.toolCalling" && n.data.config.toolCallLimit) {
      aImports.add("toolCallLimitMiddleware");
      mw.push(`toolCallLimitMiddleware({ runLimit: ${Number(n.data.config.toolCallLimit)} })`);
    }
    const st = g.slot(n.id, "memory").find((m) => m.type === "memory.shortTerm");
    if (st) {
      aImports.add("summarizationMiddleware");
      const summarizer = modelOf(st) ?? modelOf(n);
      mw.push(
        `summarizationMiddleware({\n  model: ${summarizer},\n  trigger: { tokens: ${Number(cfg(st, "triggerTokens", 4000))} },\n  keep: { messages: ${Number(cfg(st, "keepMessages", 20))} },\n})`,
      );
    }
    return mw;
  };

  const usesStore = (n: WorkflowNode) => g.slot(n.id, "memory").some((m) => m.type === "memory.longTerm");

  // Sub-agents (as createAgent instances; DeepAgents use the SubAgent spec instead)
  const subParentModel = (s: WorkflowNode) => {
    const own = modelOf(s);
    if (own) return own;
    const parent = g.consumers(s.id)[0];
    return parent ? modelOf(parent) : undefined;
  };
  const subNeedsInstance = subAgentNodes.filter((s) => g.consumers(s.id).some((c) => c.type !== "agent.deep"));
  for (const s of subNeedsInstance) {
    aImports.add("createAgent");
    const refs = toolRefs(s);
    if (refs.some((r) => r.includes("tools."))) needs.tools = true;
    if (refs.some((r) => r.includes("mcpTools"))) needs.mcp = true;
    needs.models = true;
    aLines.push(
      `// Sub-agent: ${s.data.label}\nexport const ${v(s, "_agent")} = createAgent({\n  name: ${str(toIdent(cfg(s, "name", s.data.label)))},\n  model: ${subParentModel(s) ?? "undefined /* connect a model */"},\n  tools: [${refs.join(", ")}],\n  systemPrompt: ${promptOf(s, { inlineSkills: true })},\n});`,
    );
  }

  for (const a of agentNodes) {
    const model = modelOf(a);
    if (model) needs.models = true;
    const refs = toolRefs(a);
    if (refs.some((r) => r.includes("tools."))) needs.tools = true;
    if (refs.some((r) => r.includes("mcpTools"))) needs.mcp = true;
    const name = toIdent(cfg(a, "name", a.data.label));
    const varName = v(a, "_agent");

    if (a.type === "agent.supervisor") {
      aImports.add("createAgent").add("tool");
      needs.z = true;
      const subs = g.slot(a.id, "agents").filter((s) => s.type === "agent.sub");
      const delegateTools = subs.map((s) => {
        const sname = toIdent(cfg(s, "name", s.data.label));
        return `tool(\n    async ({ task }) => {\n      const result = await ${v(s, "_agent")}.invoke({ messages: [{ role: "user", content: task }] });\n      return result.messages.at(-1)?.text ?? "";\n    },\n    {\n      name: ${str(`ask_${sname}`)},\n      description: ${str(cfg(s, "description", ""))},\n      schema: z.object({ task: z.string().describe("A complete, self-contained instruction for this specialist") }),\n    },\n  )`;
      });
      const mw = middlewareFor(a);
      aLines.push(
        `// ${a.data.label}: delegates to sub-agents exposed as tools\nexport const ${varName} = createAgent({\n  name: ${str(name)},\n  model: ${model ?? "undefined /* connect a model */"},\n  tools: [\n    ${[...refs, ...delegateTools].join(",\n    ")}\n  ],\n  systemPrompt: ${promptOf(a, { inlineSkills: true })},${mw.length ? `\n  middleware: [${mw.map((m) => indent(m, 4).trim()).join(", ")}],` : ""}${usesStore(a) && store ? `\n  store: ${store},` : ""}\n});`,
      );
      if (usesStore(a)) needs.memory = true;
    } else if (a.type === "agent.multi") {
      // implemented as a graph node; members are sub-agent instances
      continue;
    } else if (a.type === "agent.deep") {
      deps.add("deepagents");
      const disk = cfg(a, "backend", "state") === "disk";
      const subs = g.slot(a.id, "agents").filter((s) => s.type === "agent.sub");
      const skillNodes = g.slot(a.id, "skills");
      const skillPaths: string[] = [];
      if (disk) {
        if (skillNodes.some((s) => s.type === "skill.add")) skillPaths.push("/skills/");
        skillNodes.filter((s) => s.type === "skill.directory").forEach((s) => skillPaths.push(cfg(s, "path", "/skills/")));
      }
      const subSpecs = subs.map((s) => {
        const srefs = toolRefs(s);
        if (srefs.some((r) => r.includes("tools."))) needs.tools = true;
        if (srefs.some((r) => r.includes("mcpTools"))) needs.mcp = true;
        const m = modelOf(s);
        return `{\n      name: ${str(cfg(s, "name", s.data.label))},\n      description: ${str(cfg(s, "description", ""))},\n      systemPrompt: ${indent(promptOf(s, { inlineSkills: true }), 6).trim()},\n      tools: [${srefs.join(", ")}],${m ? `\n      model: ${m},` : ""}\n    }`;
      });
      const importsDeep = ["createDeepAgent"];
      if (disk) importsDeep.push("FilesystemBackend");
      aLines.unshift(`import { ${importsDeep.join(", ")} } from "deepagents";`);
      aLines.push(
        `// ${a.data.label}: planning, virtual filesystem, sub-agents${skillPaths.length ? " and skills" : ""}\nexport const ${varName} = createDeepAgent({\n  name: ${str(name)},\n  model: ${model ?? "undefined /* connect a model */"},\n  systemPrompt: ${promptOf(a, { inlineSkills: !disk })},\n  tools: [${refs.join(", ")}],${subSpecs.length ? `\n  subagents: [\n    ${subSpecs.join(",\n    ")},\n  ],` : ""}${disk ? `\n  backend: new FilesystemBackend({ rootDir: ${str(cfg(a, "rootDir", "./workspace"))}, virtualMode: true }),` : ""}${skillPaths.length ? `\n  skills: ${JSON.stringify(skillPaths)},` : ""}\n});`,
      );
    } else {
      aImports.add("createAgent");
      const mw = middlewareFor(a);
      aLines.push(
        `// ${a.data.label}\nexport const ${varName} = createAgent({\n  name: ${str(name)},\n  model: ${model ?? "undefined /* connect a model */"},\n  tools: [${refs.join(", ")}],\n  systemPrompt: ${promptOf(a, { inlineSkills: true })},${mw.length ? `\n  middleware: [\n    ${mw.map((m) => indent(m, 4).trim()).join(",\n    ")},\n  ],` : ""}${usesStore(a) && store ? `\n  store: ${store},` : ""}\n});`,
      );
      if (usesStore(a)) needs.memory = true;
    }
  }

  const agentsHeader: string[] = [];
  const lcImports = [...aImports].filter((i) => ["createAgent", "tool", "toolCallLimitMiddleware", "summarizationMiddleware"].includes(i));
  if (lcImports.length) agentsHeader.push(`import { ${lcImports.join(", ")} } from "langchain";`);
  if (needs.z) agentsHeader.push(`import * as z from "zod";`);
  if (needs.models) agentsHeader.push(`import * as models from "./models.js";`);
  if (needs.tools) agentsHeader.push(`import * as tools from "./tools.js";`);
  if (needs.mcp || needs.mcpContext) agentsHeader.push(`import { ${[needs.mcp && "mcpTools", needs.mcpContext && "mcpContext"].filter(Boolean).join(", ")} } from "./mcp.js";`);
  if (needs.memory) agentsHeader.push(`import * as memory from "./memory.js";`);
  const deepImport = aLines.filter((l) => l.startsWith("import "));
  const agentBody = aLines.filter((l) => !l.startsWith("import "));
  const agentsJs = `${[...agentsHeader, ...deepImport].join("\n")}\n\n${agentBody.join("\n\n")}\n`;

  // ── graph.js
  const flow = g.flowNodes().filter((n) => used.has(n.id));
  const gName = (n: WorkflowNode) => graphNames.get(n.id, n.type === "logic.input" ? "input" : n.type === "logic.output" ? n.data.label || "output" : cfg<string>(n, "name", "") || n.data.label);
  flow.forEach(gName);
  const gImports = new Set(["StateGraph", "StateSchema", "MessagesValue", "ReducedValue", "START", "END"]);
  const nodeFns: string[] = [];
  const builder: string[] = [];
  let usesLastText = false;
  let usesMatches = false;
  let usesModels = false;

  for (const n of flow) {
    const id = gName(n);
    const fn = `${toCamel(id)}Node`;
    switch (n.type) {
      case "logic.input":
      case "logic.output":
      case "logic.parallel":
        nodeFns.push(`// ${n.data.label}\nconst ${fn} = async () => ({});`);
        break;
      case "agent.multi": {
        usesModels = true;
        const members = g.slot(n.id, "agents").filter((s) => s.type === "agent.sub");
        const list = members.map((m) => `{ name: ${str(cfg(m, "name", m.data.label))}, agent: agents.${v(m, "_agent")} }`);
        const sequential = cfg(n, "mode", "parallel") === "sequential";
        nodeFns.push(
          `// ${n.data.label}: runs every member, then synthesises\nconst ${toCamel(id)}Members = [\n  ${list.join(",\n  ")}\n];\nconst ${fn} = async (state) => {\n${
            sequential
              ? `  const findings = [];\n  let messages = state.messages;\n  for (const { name, agent } of ${toCamel(id)}Members) {\n    const result = await agent.invoke({ messages });\n    const answer = result.messages.at(-1);\n    findings.push({ name, text: answer?.text ?? "" });\n    messages = [...messages, answer];\n  }`
              : `  const findings = await Promise.all(\n    ${toCamel(id)}Members.map(async ({ name, agent }) => {\n      const result = await agent.invoke({ messages: state.messages });\n      return { name, text: result.messages.at(-1)?.text ?? "" };\n    }),\n  );`
          }\n  const summary = await ${modelOf(n) ?? "undefined"}.invoke([\n    { role: "system", content: ${tpl(cfg(n, "synthesisPrompt", ""))} },\n    ...state.messages,\n    { role: "user", content: findings.map((f) => \`## \${f.name}\\n\${f.text}\`).join("\\n\\n") },\n  ]);\n  return { messages: [summary] };\n};`,
        );
        break;
      }
      case "logic.condition": {
        usesLastText = usesMatches = true;
        const rules = cfg<RuleDef[]>(n, "rules", []);
        nodeFns.push(
          `// ${n.data.label}: first matching rule wins\nconst ${toCamel(id)}Rules = ${JSON.stringify(rules.map((r) => ({ route: r.id, operator: r.operator, value: r.value })), null, 2)};\nconst ${fn} = async (state) => {\n  const text = lastText(state);\n  const hit = ${toCamel(id)}Rules.find((r) => matches(text, r.operator, r.value));\n  return { route: hit ? hit.route : "else" };\n};`,
        );
        break;
      }
      case "logic.ifElse":
        usesLastText = usesMatches = true;
        nodeFns.push(
          `// ${n.data.label}\nconst ${fn} = async (state) => ({\n  route: matches(lastText(state), ${str(cfg(n, "operator", "contains"))}, ${str(cfg(n, "value", ""))}) ? "true" : "false",\n});`,
        );
        break;
      case "logic.router": {
        usesModels = true;
        const routes = cfg<RouteDef[]>(n, "routes", []);
        const routeNames = Object.fromEntries(routes.map((r) => [toIdent(r.label || r.id), r.id]));
        nodeFns.push(
          `// ${n.data.label}: the model classifies the latest message
const ${toCamel(id)}Routes = ${JSON.stringify(routeNames)};
const ${toCamel(id)}Schema = z.object({
  route: z.enum(${JSON.stringify(Object.keys(routeNames))}),
});
const ${fn} = async (state) => {
  const decision = await ${modelOf(n) ?? "undefined"}.withStructuredOutput(${toCamel(id)}Schema).invoke([
    {
      role: "system",
      content: ${tpl(`Classify the conversation into exactly one route:\n${routes.map((r) => `- ${toIdent(r.label || r.id)}: ${r.description}`).join("\n")}`)},
    },
    ...state.messages,
  ]);
  return { route: ${toCamel(id)}Routes[decision.route] };
};`,
        );
        break;
      }
      case "logic.loop":
        usesLastText = usesMatches = true;
        nodeFns.push(
          `// ${n.data.label}: stops after ${cfg<number>(n, "maxIterations", 3)} passes or when the condition matches\nconst ${fn} = async (state) => {\n  const count = (state.iterations[${str(id)}] ?? 0) + 1;\n  const stop = count >= ${Number(cfg(n, "maxIterations", 3))} || matches(lastText(state), ${str(cfg(n, "operator", "contains"))}, ${str(cfg(n, "value", ""))});\n  return { iterations: { [${str(id)}]: count }, route: stop ? "done" : "continue" };\n};`,
        );
        break;
      case "logic.approval":
        usesLastText = true;
        gImports.add("interrupt");
        nodeFns.push(
          `// ${n.data.label}: pauses until resumed with new Command({ resume: true | false })\nconst ${fn} = async (state) => {\n  const decision = interrupt({ question: ${str(cfg(n, "question", "Approve?"))}, content: lastText(state) });\n  const approved = decision === true || decision?.approved === true || /^(y|yes|approve|approved)$/i.test(String(decision).trim());\n  return { route: approved ? "approved" : "rejected" };\n};`,
        );
        break;
      default:
        if (isAgentType(n.type)) {
          const all = cfg(n, "outputMode", "last") === "all";
          const recursion = n.type === "agent.react" ? Number(cfg(n, "maxIterations", 0)) : 0;
          nodeFns.push(
            `// ${n.data.label}\nconst ${fn} = async (state) => {\n  const result = await agents.${v(n, "_agent")}.invoke({ messages: state.messages }${recursion ? `, { recursionLimit: ${recursion * 2 + 1} }` : ""});\n  return { messages: ${all ? "result.messages.slice(state.messages.length)" : "[result.messages.at(-1)]"} };\n};`,
          );
        }
    }
    builder.push(`  .addNode(${str(id)}, ${fn})`);
  }

  // Edges
  const input = g.inputs()[0];
  if (input && used.has(input.id)) builder.push(`  .addEdge(START, ${str(gName(input))})`);
  const parallels = flow.filter((n) => n.type === "logic.parallel");
  const reachableFrom = (startId: string) => {
    const seen = new Set<string>();
    const st = [startId];
    while (st.length) {
      const x = st.pop()!;
      if (seen.has(x)) continue;
      seen.add(x);
      g.next(x).forEach((y) => st.push(y.id));
    }
    return seen;
  };
  const joinedTargets = new Set<string>();
  for (const target of flow) {
    const incoming = project.workflow.edges.filter((e) => e.target === target.id && e.targetHandle === "in" && e.sourceHandle === "out" && used.has(e.source));
    if (incoming.length < 2) continue;
    const fromParallel = parallels.some((p) => {
      const reach = reachableFrom(p.id);
      return incoming.every((e) => reach.has(e.source)) && !incoming.some((e) => e.source === p.id);
    });
    if (fromParallel) {
      joinedTargets.add(target.id);
      builder.push(`  // join: waits for every parallel branch\n  .addEdge([${incoming.map((e) => str(gName(g.node(e.source)!))).join(", ")}], ${str(gName(target))})`);
    }
  }
  for (const n of flow) {
    const outs = flowOutputs(n.type, n.data.config);
    const branching = outs.length > 1 || !!getComponent(n.type)?.branchesFrom;
    if (n.type === "logic.output") {
      builder.push(`  .addEdge(${str(gName(n))}, END)`);
      continue;
    }
    if (branching) {
      const mapping = outs.map((h) => {
        const targets = g.next(n.id, h.id).map((t) => gName(t));
        return `${JSON.stringify(h.id)}: ${targets.length ? JSON.stringify(targets) : "[END]"}`;
      });
      const all = [...new Set(outs.flatMap((h) => g.next(n.id, h.id).map((t) => gName(t))))];
      builder.push(
        `  .addConditionalEdges(\n    ${str(gName(n))},\n    (state) => ({ ${mapping.join(", ")} })[state.route] ?? [END],\n    [${[...all.map((a) => str(a)), "END"].join(", ")}],\n  )`,
      );
    } else {
      for (const t of g.next(n.id)) {
        if (joinedTargets.has(t.id)) continue;
        builder.push(`  .addEdge(${str(gName(n))}, ${str(gName(t))})`);
      }
    }
  }

  const compileOpts = [checkpointer && `checkpointer: ${checkpointer}`, store && `store: ${store}`].filter(Boolean);
  const helperImports = [usesLastText && "lastText", usesMatches && "matches"].filter(Boolean) as string[];
  if (usesLastText) helpersUsed.add("lastText");
  if (usesMatches) helpersUsed.add("matches");
  const graphJs = `import {\n  ${[...gImports].join(",\n  ")},\n} from "@langchain/langgraph";\nimport * as z from "zod";\n${agentNodes.length || subNeedsInstance.length ? `import * as agents from "./agents.js";\n` : ""}${usesModels ? `import * as models from "./models.js";\n` : ""}${compileOpts.length ? `import * as memory from "./memory.js";\n` : ""}${helperImports.length ? `import { ${helperImports.join(", ")} } from "./lib/helpers.js";\n` : ""}
// Shared state for every node in the workflow.
const State = new StateSchema({
  messages: MessagesValue,
  // Set by routing nodes (routers, if/else, loops, approvals).
  route: new ReducedValue(z.string().default(""), { reducer: (_prev, next) => next }),
  // Loop counters keyed by loop node.
  iterations: new ReducedValue(z.record(z.string(), z.number()).default(() => ({})), {
    reducer: (prev, next) => ({ ...prev, ...next }),
  }),
});
${nodeFns.join("\n\n")}

export const graph = new StateGraph(State)
${builder.join("\n")}
  .compile(${compileOpts.length ? `{ ${compileOpts.join(", ")} }` : ""});
`;

  // ── index.js
  const sample = input ? cfg(input, "sample", "Hello!") : "Hello!";
  const outFormat = g.outputs()[0] ? cfg(g.outputs()[0], "format", "text") : "text";
  const hasApproval = flow.some((n) => n.type === "logic.approval");
  const indexJs = `import "dotenv/config";
import { randomUUID } from "node:crypto";
${hasApproval ? `import readline from "node:readline/promises";\nimport { Command } from "@langchain/langgraph";\n` : ""}import { graph } from "./graph.js";
${checkpointer ? `import { DEFAULT_THREAD_ID } from "./memory.js";\n` : ""}${mcpServers.length ? `import { mcp } from "./mcp.js";\n` : ""}
const input = process.argv.slice(2).join(" ") || ${str(sample)};
const config = { configurable: { thread_id: ${checkpointer ? "process.env.THREAD_ID ?? DEFAULT_THREAD_ID" : "randomUUID()"} } };

async function main() {
  let result = await graph.invoke({ messages: [{ role: "user", content: input }] }, config);
${
  hasApproval
    ? `
  // Human approval: answer each interrupt in the terminal.
  const rl = readline.createInterface({ input: process.stdin, output: process.stdout });
  while (result.__interrupt__?.length) {
    const { question, content } = result.__interrupt__[0].value;
    console.log(\`\\n\${content}\\n\`);
    const answer = await rl.question(\`\${question} (yes/no) \`);
    result = await graph.invoke(new Command({ resume: answer }), config);
  }
  rl.close();
`
    : ""
}
${outFormat === "messages" ? `  for (const m of result.messages) console.log(\`[\${m.type}] \${m.text}\`);` : `  console.log(result.messages.at(-1)?.text ?? "");`}
}

${
  mcpServers.length || nodes.some((n) => n.type === "tool.database")
    ? `try {\n  await main();\n} finally {\n${mcpServers.length ? "  await mcp.close();\n" : ""}${nodes.some((n) => n.type === "tool.database") ? "  // pg pools keep the process alive; exit explicitly.\n  process.exit(0);\n" : ""}}`
    : "await main();"
}
`;

  // ── helpers.js
  const helperFns: Record<string, string> = {
    env: `/** Replaces \${VAR} with process.env.VAR so secrets stay out of code. */
export function env(value) {
  return String(value).replace(/\\$\\{([A-Z0-9_]+)\\}/g, (_, k) => process.env[k] ?? "");
}`,
    fillUrl: `/** Fills {{param}} placeholders, URL-encoding each value. */
export function fillUrl(template, args) {
  return template.replace(/\\{\\{\\s*(\\w+)\\s*\\}\\}/g, (_, k) => encodeURIComponent(args[k] ?? ""));
}`,
    readResponse: `export async function readResponse(res) {
  const text = await res.text();
  if (!res.ok) return \`HTTP \${res.status}: \${text.slice(0, 1000)}\`;
  return text.slice(0, 20_000);
}`,
    safePath: `import path from "node:path";
/** Resolves a path inside root and rejects anything that escapes it. */
export function safePath(root, rel) {
  const target = path.resolve(root, rel);
  if (target !== root && !target.startsWith(root + path.sep)) throw new Error("Path is outside the workspace");
  return target;
}`,
    lastText: `/** Text of the most recent message in the state. */
export function lastText(state) {
  return state.messages.at(-1)?.text ?? "";
}`,
    matches: `export function matches(text, operator, value) {
  const t = String(text ?? "");
  const v = String(value ?? "");
  switch (operator) {
    case "contains": return t.toLowerCase().includes(v.toLowerCase());
    case "notContains": return !t.toLowerCase().includes(v.toLowerCase());
    case "equals": return t.trim().toLowerCase() === v.trim().toLowerCase();
    case "startsWith": return t.trim().toLowerCase().startsWith(v.toLowerCase());
    case "regex": return new RegExp(v, "i").test(t);
    case "lengthGt": return t.length > Number(v);
    default: return false;
  }
}`,
    loadDocuments: `import { readFile } from "node:fs/promises";
import { Document } from "@langchain/core/documents";
/** Loads local text files and web pages as LangChain Documents. */
export async function loadDocuments({ files = [], urls = [] }) {
  const docs = [];
  for (const file of files) {
    docs.push(new Document({ pageContent: await readFile(file, "utf8"), metadata: { source: file } }));
  }
  for (const url of urls) {
    const res = await fetch(url);
    if (!res.ok) throw new Error(\`Failed to fetch \${url}: \${res.status}\`);
    const html = await res.text();
    const text = html.replace(/<script[\\s\\S]*?<\\/script>|<style[\\s\\S]*?<\\/style>/gi, "").replace(/<[^>]+>/g, " ").replace(/\\s+/g, " ").trim();
    docs.push(new Document({ pageContent: text, metadata: { source: url } }));
  }
  return docs;
}`,
  };
  const helperList = [...helpersUsed].filter((h) => helperFns[h]);
  const helperImportLines = new Set<string>();
  const helperBodies = helperList.map((h) => {
    const lines = helperFns[h].split("\n");
    const body: string[] = [];
    for (const l of lines) {
      if (l.startsWith("import ")) helperImportLines.add(l);
      else body.push(l);
    }
    return body.join("\n");
  });
  const helpersJs = helperList.length ? `${[...helperImportLines].join("\n")}${helperImportLines.size ? "\n\n" : ""}${helperBodies.join("\n\n")}\n` : "";

  // ── skills
  const skillFiles: GeneratedFile[] = nodes
    .filter((n) => n.type === "skill.add")
    .map((s) => ({
      path: `skills/${toIdent(cfg(s, "name", "skill")).replace(/_/g, "-")}/SKILL.md`,
      language: "markdown" as const,
      content: `---\nname: ${toIdent(cfg(s, "name", "skill")).replace(/_/g, "-")}\ndescription: ${String(cfg(s, "description", "")).replace(/\n/g, " ")}\n---\n\n${cfg(s, "instructions", "")}\n`,
    }));

  // ── package.json / env / README
  const dependencies = Object.fromEntries([...deps].sort().map((d) => [d, VERSIONS[d] ?? "latest"]));
  const pkgName = toIdent(project.name, "agent").replace(/_/g, "-");
  const packageJson = JSON.stringify(
    {
      name: pkgName,
      version: "0.1.0",
      private: true,
      type: "module",
      description: project.description || `${project.name} — exported from AgentsKit`,
      scripts: { start: "node src/index.js" },
      engines: { node: ">=20" },
      dependencies,
    },
    null,
    2,
  );
  const envVars = [...env.entries()].map(([name, description]) => ({ name, description }));
  const envExample = `# Copy to .env and fill in. Never commit real keys.\n${envVars.map((e) => `# ${e.description}\n${e.name}=`).join("\n")}\n${checkpointer ? "\n# Optional: continue a specific conversation thread\n# THREAD_ID=default\n" : ""}`;

  const files: GeneratedFile[] = [
    { path: "src/index.js", content: indexJs, language: "javascript" },
    { path: "src/graph.js", content: graphJs, language: "javascript" },
  ];
  if (agentNodes.length || subNeedsInstance.length) files.push({ path: "src/agents.js", content: agentsJs, language: "javascript" });
  if (models.length) files.push({ path: "src/models.js", content: modelsJs, language: "javascript" });
  if (toolsJs) files.push({ path: "src/tools.js", content: toolsJs, language: "javascript" });
  if (mcpJs) files.push({ path: "src/mcp.js", content: mcpJs, language: "javascript" });
  if (knowledgeJs) files.push({ path: "src/knowledge.js", content: knowledgeJs, language: "javascript" });
  if (memNodes.length) files.push({ path: "src/memory.js", content: memoryJs, language: "javascript" });
  if (helpersJs) files.push({ path: "src/lib/helpers.js", content: helpersJs, language: "javascript" });
  files.push(...skillFiles);
  files.push({ path: "package.json", content: packageJson + "\n", language: "json" });
  files.push({ path: ".env.example", content: envExample, language: "shell" });
  files.push({ path: "README.md", content: readme(project, envVars, files, warnings, { hasApproval, ragFiles: ragNodes.flatMap((r) => cfg<string[]>(r, "files", []) ?? []) }), language: "markdown" });

  return { files, dependencies, envVars, warnings };
}

function topoResources(list: WorkflowNode[], g: WorkflowGraph) {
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

function readme(
  project: Project,
  envVars: { name: string; description: string }[],
  files: GeneratedFile[],
  warnings: string[],
  extra: { hasApproval: boolean; ragFiles: string[] },
) {
  return `# ${project.name}

${project.description || "An AI agent workflow exported from AgentsKit."}

Built with [LangChain.js](https://docs.langchain.com/oss/javascript/langchain/overview), [LangGraph.js](https://docs.langchain.com/oss/javascript/langgraph/overview)${files.some((f) => f.content.includes("deepagents")) ? ", [Deep Agents](https://docs.langchain.com/oss/javascript/deepagents/overview)" : ""}${files.some((f) => f.path === "src/mcp.js") ? " and the [MCP adapters](https://docs.langchain.com/oss/javascript/langchain/mcp)" : ""}.

## Setup

Requires Node.js 20 or newer.

\`\`\`bash
npm install
cp .env.example .env   # then fill in your keys
\`\`\`
${envVars.length ? `\n### Environment variables\n\n| Variable | Purpose |\n| --- | --- |\n${envVars.map((e) => `| \`${e.name}\` | ${e.description} |`).join("\n")}\n` : ""}${extra.ragFiles.length ? `\n### Knowledge files\n\nThe RAG components read these files at startup — create them before running:\n\n${extra.ragFiles.map((f) => `- \`${f}\``).join("\n")}\n` : ""}
## Run

\`\`\`bash
npm start -- "your question here"
\`\`\`
${extra.hasApproval ? "\nThe workflow pauses at the Human Approval step and asks for a yes/no answer in the terminal.\n" : ""}
## Project structure

| File | What it contains |
| --- | --- |
${files
  .filter((f) => f.path.startsWith("src/") || f.path.startsWith("skills/"))
  .map((f) => `| \`${f.path}\` | ${FILE_DESCRIPTIONS[f.path] ?? (f.path.startsWith("skills/") ? "Agent skill (Agent Skills spec)" : "")} |`)
  .join("\n")}

The graph in \`src/graph.js\` mirrors the canvas: every Input, agent, logic and Output node becomes a LangGraph node, and each connection becomes an edge.
${warnings.length ? `\n## Notes\n\n${warnings.map((w) => `- ${w}`).join("\n")}\n` : ""}`;
}

const FILE_DESCRIPTIONS: Record<string, string> = {
  "src/index.js": "Command-line entry point",
  "src/graph.js": "LangGraph StateGraph — nodes, edges and routing",
  "src/agents.js": "Agent definitions (createAgent / createDeepAgent)",
  "src/models.js": "Chat model configuration",
  "src/tools.js": "Tool definitions",
  "src/mcp.js": "MCP server connections",
  "src/knowledge.js": "Document loading, splitting and vector stores",
  "src/memory.js": "Checkpointers and stores",
  "src/lib/helpers.js": "Small shared helpers",
};
