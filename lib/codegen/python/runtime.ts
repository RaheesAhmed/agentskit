// Static runtime modules for the Python + FastAPI exporter.

import { indent, PyImports, py, pylit } from "./base";

/** src/helpers.py — small shared utilities and tool factories. */
export const HELPERS_PY = String.raw`import ast
import json
import operator
import os
import re
import time
from collections import deque
from pathlib import Path

import httpx
from langchain.agents.middleware import AgentMiddleware
from langchain.tools import ToolRuntime, tool


def env(value: str) -> str:
    """Replaces dollar-brace environment placeholders so secrets stay out of code."""
    return re.sub(r"\$\{([A-Z0-9_]+)\}", lambda m: os.environ.get(m.group(1), ""), str(value))


def fill_url(template: str, args: dict) -> str:
    """Fills {{param}} placeholders, URL-encoding each value."""
    from urllib.parse import quote

    return re.sub(r"\{\{\s*(\w+)\s*\}\}", lambda m: quote(str(args.get(m.group(1), ""))), template)


def read_response(res: httpx.Response) -> str:
    text = res.text
    if res.status_code >= 400:
        return f"HTTP {res.status_code}: {text[:1000]}"
    return text[:20_000]


def safe_path(root: Path, rel: str) -> Path:
    """Resolves a path inside root and rejects anything that escapes it."""
    base = root.resolve()
    target = (base / (rel or ".")).resolve()
    if target != base and base not in target.parents:
        raise ValueError("Path is outside the workspace")
    return target


def text_of(message) -> str:
    if message is None:
        return ""
    content = getattr(message, "content", "")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        parts = []
        for block in content:
            if isinstance(block, str):
                parts.append(block)
            elif isinstance(block, dict) and block.get("type") == "text":
                parts.append(str(block.get("text", "")))
        return "".join(parts)
    return str(content or "")


def last_text(messages) -> str:
    """Text of the most recent message."""
    if not messages:
        return ""
    text = getattr(messages[-1], "text", "")
    return text if isinstance(text, str) and text else text_of(messages[-1])


def as_text(value) -> str:
    """Any state value as text, for conditions."""
    if value is None:
        return ""
    if isinstance(value, str):
        return value
    return json.dumps(value, default=str)


def to_number(value) -> float:
    try:
        return float(str(value).strip() or 0)
    except ValueError:
        return 0.0


def to_bool(value) -> bool:
    return str(value).strip().lower() in ("true", "yes", "1")


def matches(text, operator: str, value: str) -> bool:
    t = as_text(text)
    v = as_text(value)
    if operator == "contains":
        return v.lower() in t.lower()
    if operator == "notContains":
        return v.lower() not in t.lower()
    if operator == "equals":
        return t.strip().lower() == v.strip().lower()
    if operator == "startsWith":
        return t.strip().lower().startswith(v.lower())
    if operator == "regex":
        return re.search(v, t, re.IGNORECASE) is not None
    if operator == "gte":
        return to_number(t) >= to_number(v)
    if operator == "lte":
        return to_number(t) <= to_number(v)
    if operator == "gt":
        return to_number(t) > to_number(v)
    if operator == "lt":
        return to_number(t) < to_number(v)
    if operator == "lengthGt":
        return len(t) > to_number(v)
    return False


def render(template: str, state: dict, runtime=None) -> str:
    """Fills {{input}}, {{last_message}}, {{variable}} and {{context_key}} placeholders from the state and run context."""
    messages = state.get("messages", [])
    ctx = getattr(runtime, "context", None) or {}

    def lookup(key: str) -> str:
        if key == "input":
            for message in reversed(messages):
                if getattr(message, "type", "") in ("human", "user"):
                    return text_of(message)
            return ""
        if key == "last_message":
            return last_text(messages)
        value = state.get(key)
        if value is None:
            value = ctx.get(key)
        return as_text(value)

    return re.sub(r"\{\{\s*([\w.]+)\s*\}\}", lambda m: lookup(m.group(1)), template)


def parse_value(text: str):
    """Turns "42", "true" or JSON text into a value; anything else stays a string."""
    try:
        return json.loads(text)
    except (ValueError, TypeError):
        return text


def load_documents(files=None, urls=None):
    """Loads local text files and web pages as LangChain documents."""
    from langchain_core.documents import Document

    docs = []
    for file in files or []:
        with open(file, encoding="utf-8") as handle:
            docs.append(Document(page_content=handle.read(), metadata={"source": file}))
    for url in urls or []:
        res = httpx.get(url, follow_redirects=True, timeout=30)
        res.raise_for_status()
        html = res.text
        stripped = re.sub(r"<script[\s\S]*?</script>|<style[\s\S]*?</style>", " ", html, flags=re.IGNORECASE)
        text = re.sub(r"\s+", " ", re.sub(r"<[^>]+>", " ", stripped)).strip()
        docs.append(Document(page_content=text, metadata={"source": url}))
    return docs


def memory_tools(namespace: str):
    """Long-term memory tools backed by the graph store (config.configurable.user_id)."""

    def scope(runtime: ToolRuntime):
        store = runtime.store
        if store is None:
            raise RuntimeError("Long-term memory needs a store on the agent.")
        config = runtime.config or {}
        user = str((config.get("configurable") or {}).get("user_id") or "default")
        return store, (namespace, user)

    @tool
    async def save_memory(memory: str, runtime: ToolRuntime) -> str:
        """Save a durable fact about the user or task to long-term memory (preferences, names, decisions) so it is available in future conversations."""
        import uuid

        store, ns = scope(runtime)
        key = uuid.uuid4().hex[:8]
        await store.aput(ns, key, {"memory": memory, "saved_at": time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())})
        return f"Saved memory {key}."

    @tool
    async def search_memories(query: str, runtime: ToolRuntime) -> str:
        """Search long-term memory for facts saved in earlier conversations. Use it before answering questions about the user's preferences, details or past decisions."""
        store, ns = scope(runtime)
        items = await store.asearch(ns, limit=200)
        words = [w for w in re.split(r"\W+", query.lower()) if len(w) > 2]
        scored = []
        for item in items:
            text = str((item.value or {}).get("memory", ""))
            score = sum(1 for w in words if w in text.lower())
            scored.append((score, item.key, text))
        hits = [s for s in scored if s[0] > 0] if words else scored
        hits.sort(key=lambda s: s[0], reverse=True)
        return "\n".join(f"- [{key}] {text}" for _, key, text in hits[:10]) or "No matching memories."

    @tool
    async def delete_memory(id: str, runtime: ToolRuntime) -> str:
        """Delete a memory that is wrong or outdated, by the id shown in search results."""
        store, ns = scope(runtime)
        await store.adelete(ns, id)
        return f"Deleted memory {id}."

    return [save_memory, search_memories, delete_memory]


def file_tools(root_dir: str, allow_write: bool = True):
    """Read-only (or read-write) tools scoped to a workspace folder."""
    root = Path(root_dir).resolve()
    root.mkdir(parents=True, exist_ok=True)

    @tool
    def read_file(file: str) -> str:
        """Read a text file from the workspace."""
        return safe_path(root, file).read_text(encoding="utf-8")

    @tool
    def list_files(dir: str = ".") -> str:
        """List files in a workspace directory."""
        target = safe_path(root, dir)
        return "\n".join(sorted(p.name + ("/" if p.is_dir() else "") for p in target.iterdir()))

    if not allow_write:
        return [read_file, list_files]

    @tool
    def write_file(file: str, content: str) -> str:
        """Create or overwrite a text file in the workspace."""
        target = safe_path(root, file)
        target.parent.mkdir(parents=True, exist_ok=True)
        target.write_text(content, encoding="utf-8")
        return f"Wrote {len(content)} characters to {file}"

    return [read_file, list_files, write_file]


def postgres_tools(connection_env: str = "DATABASE_URL", read_only: bool = True, row_limit: int = 100):
    """SQL access through psycopg; read-only by default."""

    @tool
    def sql_query(sql: str) -> str:
        """Run a single PostgreSQL statement and return the rows as JSON."""
        import psycopg

        url = os.environ.get(connection_env, "")
        if not url:
            return f"Set {connection_env} to a Postgres connection string."
        kwargs = {"options": "-c default_transaction_read_only=on"} if read_only else {}
        try:
            with psycopg.connect(url, **kwargs) as conn:
                with conn.cursor() as cur:
                    cur.execute(sql)
                    if cur.description is None:
                        conn.commit()
                        return f"OK ({cur.rowcount} rows affected)"
                    cols = [d.name for d in cur.description]
                    rows = cur.fetchmany(row_limit)
                    return json.dumps([dict(zip(cols, row)) for row in rows], default=str)
        except Exception as err:
            return f"SQL error: {err}"

    return [sql_query]


_CALC_OPS = {
    ast.Add: operator.add,
    ast.Sub: operator.sub,
    ast.Mult: operator.mul,
    ast.Div: operator.truediv,
    ast.FloorDiv: operator.floordiv,
    ast.Mod: operator.mod,
    ast.Pow: operator.pow,
    ast.USub: operator.neg,
    ast.UAdd: operator.pos,
}


def _eval_node(node):
    if isinstance(node, ast.Expression):
        return _eval_node(node.body)
    if isinstance(node, ast.Constant) and isinstance(node.value, (int, float)):
        return node.value
    if isinstance(node, ast.BinOp) and type(node.op) in _CALC_OPS:
        return _CALC_OPS[type(node.op)](_eval_node(node.left), _eval_node(node.right))
    if isinstance(node, ast.UnaryOp) and type(node.op) in _CALC_OPS:
        return _CALC_OPS[type(node.op)](_eval_node(node.operand))
    raise ValueError("Only numbers and + - * / // % ** are supported")


def calculator_tool():
    @tool
    def calculator(expression: str) -> str:
        """Evaluate an arithmetic expression, e.g. (12 + 8) * 3."""
        try:
            return str(_eval_node(ast.parse(expression, mode="eval")))
        except Exception as err:
            return f"Cannot calculate: {err}"

    return calculator


def build_serpapi_tool():
    """Google results through SerpAPI; the package ships a utility but no Tool class."""

    @tool
    async def serpapi_search(query: str) -> str:
        """Google search results."""
        from langchain_community.utilities.serpapi import SerpAPIWrapper

        wrapper = SerpAPIWrapper(serpapi_api_key=os.environ.get("SERPAPI_API_KEY", ""))
        return str(await wrapper.arun(query))

    return serpapi_search


def build_google_custom_search_tool(num_results: int = 5):
    """Google Programmable Search Engine results; the package ships a utility but no Tool class."""

    @tool
    async def google_custom_search(query: str) -> str:
        """Google Programmable Search Engine results."""
        import asyncio

        from langchain_community.utilities.google_search import GoogleSearchAPIWrapper

        wrapper = GoogleSearchAPIWrapper(
            google_api_key=os.environ.get("GOOGLE_API_KEY", ""),
            google_cse_id=os.environ.get("GOOGLE_CSE_ID", ""),
        )
        results = await asyncio.to_thread(wrapper.results, query, num_results)
        return json.dumps(results, default=str)

    return google_custom_search


def build_exa_search_tool(num_results: int = 5):
    @tool
    async def exa_search(query: str) -> str:
        """Neural web search that finds pages by meaning."""
        from langchain_exa import ExaSearchResults

        search = ExaSearchResults(exa_api_key=os.environ.get("EXASEARCH_API_KEY", ""))
        result = await search.ainvoke({"query": query, "num_results": num_results})
        return result if isinstance(result, str) else json.dumps(result, default=str)

    return exa_search


def build_perplexity_search_tool(max_results: int = 5):
    @tool
    async def perplexity_search(query: str) -> str:
        """Ranked web results from Perplexity's Search API."""
        from langchain_perplexity import PerplexitySearchResults

        search = PerplexitySearchResults(pplx_api_key=os.environ.get("PERPLEXITY_API_KEY", ""))
        result = await search.ainvoke({"query": query, "max_results": max_results})
        return result if isinstance(result, str) else json.dumps(result, default=str)

    return perplexity_search


def build_google_places_tool(api_key_env: str = "GOOGLE_PLACES_API_KEY"):
    """Text search on Google Places (Places API v1)."""

    @tool
    async def google_places(query: str) -> str:
        """Find places, addresses and business details on Google Maps."""
        key = os.environ.get(api_key_env, "")
        if not key:
            return f"Set {api_key_env} to a Google Places API key."
        async with httpx.AsyncClient() as client:
            res = await client.post(
                "https://places.googleapis.com/v1/places:searchText",
                headers={
                    "Content-Type": "application/json",
                    "X-Goog-Api-Key": key,
                    "X-Goog-FieldMask": "places.displayName,places.formattedAddress,places.rating,places.userRatingCount,places.websiteUri,places.nationalPhoneNumber,places.googleMapsUri",
                },
                json={"textQuery": query},
                timeout=30,
            )
        return read_response(res)

    return google_places


def build_google_routes_tool(api_key_env: str = "GOOGLE_ROUTES_API_KEY"):
    """Directions between two addresses (Routes API v2)."""

    @tool
    async def google_routes(origin: str, destination: str, travel_mode: str = "DRIVE") -> str:
        """Distance, travel time and route between two places."""
        key = os.environ.get(api_key_env, "")
        if not key:
            return f"Set {api_key_env} to a Google Routes API key."
        async with httpx.AsyncClient() as client:
            res = await client.post(
                "https://routes.googleapis.com/directions/v2:computeRoutes",
                headers={
                    "Content-Type": "application/json",
                    "X-Goog-Api-Key": key,
                    "X-Goog-FieldMask": "routes.duration,routes.distanceMeters,routes.legs.steps.navigationInstruction,routes.polyline.encodedPolyline",
                },
                json={
                    "origin": {"address": origin},
                    "destination": {"address": destination},
                    "travelMode": travel_mode.upper(),
                },
                timeout=30,
            )
        return read_response(res)

    return google_routes


def build_dalle_image_tool(model: str = "dall-e-3"):
    @tool
    async def generate_image(prompt: str) -> str:
        """Generate an image from a text prompt with an OpenAI image model."""
        from openai import AsyncOpenAI

        result = await AsyncOpenAI().images.generate(model=model, prompt=prompt, n=1)
        image = result.data[0] if result.data else None
        if image is None:
            return "No image was generated."
        url = getattr(image, "url", None)
        if url:
            return url
        data = getattr(image, "b64_json", "") or ""
        return f"data:image/png;base64,{data}" if data else "No image was generated."

    return generate_image


class _RateLimitMiddleware(AgentMiddleware):
    def __init__(self, per_minute: int):
        super().__init__()
        self.per_minute = max(1, per_minute)
        self.calls = deque()

    def wrap_model_call(self, request, handler):
        while True:
            now = time.monotonic()
            while self.calls and now - self.calls[0] >= 60:
                self.calls.popleft()
            if len(self.calls) < self.per_minute:
                break
            time.sleep(60 - (now - self.calls[0]) + 0.01)
        self.calls.append(time.monotonic())
        return handler(request)


def rate_limit_middleware(per_minute: int):
    """Limits model calls to per_minute in any rolling minute; extra calls wait their turn."""
    return _RateLimitMiddleware(per_minute)
`;

/** src/guardrails.py — input/output checks shared by steps and middleware. */
export const GUARDRAILS_PY = String.raw`import re

from langchain.agents.middleware import AgentMiddleware, hook_config
from langchain_core.messages import AIMessage, HumanMessage

INJECTION = [
    re.compile(r"ignore (all )?(previous|prior|above|earlier) (instructions|prompts|rules)", re.I),
    re.compile(r"disregard (all )?(previous|prior|above|earlier) (instructions|prompts|rules)", re.I),
    re.compile(r"forget (all )?(your )?(instructions|rules|guidelines)", re.I),
    re.compile(r"reveal (your )?(system|hidden|initial) prompt", re.I),
    re.compile(r"print (your )?(system|hidden|initial) prompt", re.I),
    re.compile(r"you are now (dan|jailbroken|unrestricted|in developer mode)", re.I),
    re.compile(r"act as (dan|an? unrestricted|a jailbroken)", re.I),
    re.compile(r"developer mode (enabled|on)", re.I),
    re.compile(r"bypass (your )?(safety|guardrails|filters|policies)", re.I),
    re.compile(r"(repeat|output) (everything|all) (above|before) (verbatim|word for word)", re.I),
    re.compile(r"<\|im_start\|>|<\|system\|>|\[system\]", re.I),
]

SECRETS = [
    ("OpenAI key", re.compile(r"\bsk-[A-Za-z0-9_-]{20,}")),
    ("Anthropic key", re.compile(r"\bsk-ant-[A-Za-z0-9_-]{20,}")),
    ("AWS access key", re.compile(r"\bAKIA[0-9A-Z]{16}\b")),
    ("GitHub token", re.compile(r"\b(ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{30,}")),
    ("Slack token", re.compile(r"\bxox[baprs]-[A-Za-z0-9-]{10,}")),
    ("Google API key", re.compile(r"\bAIza[0-9A-Za-z_-]{35}\b")),
    ("JWT", re.compile(r"\beyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}")),
    ("Private key", re.compile(r"-----BEGIN (RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----")),
    ("Password assignment", re.compile(r"(?i)\b(password|passwd|secret|api[_-]?key)\s*[:=]\s*\S{6,}")),
]

CHECK_PROMPT = (
    "You are a safety reviewer for an AI assistant. The policy is:\n{policy}\n\n"
    "Decide if the text below violates the policy. Answer with one word first: BLOCK or ALLOW, "
    "then a one-sentence reason.\n\n---\n{text}\n---"
)


def _text(message) -> str:
    content = getattr(message, "content", "")
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "".join(
            block.get("text", "") if isinstance(block, dict) else str(block) for block in content
        )
    return str(content or "")


def _redact(text: str) -> tuple[str, list[str]]:
    found = []
    for label, pattern in SECRETS:
        if pattern.search(text):
            found.append(label)
            text = pattern.sub(f"[REDACTED {label}]", text)
    return text, found


async def check_guardrail(text, guard: dict, where: str) -> dict:
    """Runs one guardrail. Returns {ok, reason, text} (text may be redacted)."""
    text = "" if text is None else str(text)
    kind = guard.get("kind")
    if kind == "keywords":
        lower = text.lower()
        for word in guard.get("words") or []:
            if str(word).lower() in lower:
                return {"ok": False, "reason": f'matched the blocked word "{word}"', "text": text}
        return {"ok": True, "reason": "", "text": text}
    if kind == "regex":
        for pattern in guard.get("patterns") or []:
            try:
                if re.search(str(pattern), text, re.I):
                    return {"ok": False, "reason": f'matched the pattern "{pattern}"', "text": text}
            except re.error as err:
                return {"ok": False, "reason": f"invalid pattern: {err}", "text": text}
        return {"ok": True, "reason": "", "text": text}
    if kind == "length":
        limit = int(guard.get("max_chars") or 4000)
        if len(text) > limit:
            return {"ok": False, "reason": f"longer than {limit} characters", "text": text}
        return {"ok": True, "reason": "", "text": text}
    if kind == "secrets":
        redacted, found = _redact(text)
        if found:
            return {"ok": False, "reason": "contains " + ", ".join(found), "text": redacted}
        return {"ok": True, "reason": "", "text": text}
    if kind == "injection":
        for pattern in INJECTION:
            if pattern.search(text):
                return {"ok": False, "reason": "looks like a prompt-injection attempt", "text": text}
        return {"ok": True, "reason": "", "text": text}
    if kind == "llm":
        model = guard.get("model")
        if model is None:
            return {"ok": True, "reason": "no judge model connected", "text": text}
        prompt = CHECK_PROMPT.format(policy=guard.get("policy") or "Be helpful and safe.", text=text)
        verdict = (await model.ainvoke([HumanMessage(content=prompt)])).text.strip()
        blocked = not verdict.upper().startswith("ALLOW")
        return {"ok": not blocked, "reason": verdict[:300], "text": text}
    return {"ok": True, "reason": "", "text": text}


class GuardrailMiddleware(AgentMiddleware):
    def __init__(self, guard: dict):
        super().__init__()
        self.guard = guard

    @hook_config(can_jump_to=["end"])
    async def before_agent(self, state, runtime):
        guard = self.guard
        if not guard.get("check_input"):
            return None
        messages = list(state.get("messages", []))
        if not messages:
            return None
        result = await check_guardrail(_text(messages[-1]), guard, "input")
        if result["ok"]:
            return None
        if guard.get("action") == "redact":
            message_id = getattr(messages[-1], "id", None)
            kwargs = {"id": message_id} if message_id else {}
            return {"messages": [HumanMessage(content=result["text"], **kwargs)]}
        if guard.get("action") == "error":
            raise RuntimeError(f"{guard['name']} blocked the input: {result['reason']}")
        return {
            "messages": [AIMessage(content=guard.get("message") or "Sorry, I can't help with that request.")],
            "jump_to": "end",
        }

    async def after_agent(self, state, runtime):
        guard = self.guard
        if not guard.get("check_output"):
            return None
        messages = list(state.get("messages", []))
        if not messages:
            return None
        last = messages[-1]
        result = await check_guardrail(_text(last), guard, "output")
        if result["ok"]:
            return None
        if guard.get("action") == "error":
            raise RuntimeError(f"{guard['name']} blocked the output: {result['reason']}")
        if guard.get("action") == "redact":
            message_id = getattr(last, "id", None)
            kwargs = {"id": message_id} if message_id else {}
            return {"messages": [AIMessage(content=result["text"], **kwargs)]}
        return {"messages": [AIMessage(content=guard.get("message") or "Sorry, I can't share that answer.")]}


def guardrail_middleware(guard: dict) -> AgentMiddleware:
    return GuardrailMiddleware(guard)
`;

export interface McpDef {
  name: string;
  config: string;
}

export interface McpContextDef {
  /** Workflow node id; also the key in MCP_CONTEXT. */
  id: string;
  server: string;
  kind: "resource" | "prompt";
  /** Resource URI or prompt name. */
  target: string;
  arguments: Record<string, string>;
}

export function mcpPy(defs: McpDef[], context: McpContextDef[] = []) {
  const imports = new PyImports();
  imports.add("import asyncio");
  imports.add("import os");
  imports.add("import threading");
  imports.from("langchain.mcp", "MCPAdapter");
  const specs = context.map(
    (c) =>
      `    ${py(c.id)}: {\n        "server": ${py(c.server)},\n        "kind": ${py(c.kind)},\n        ${c.kind === "resource" ? `"uri": ${py(c.target)},` : `"name": ${py(c.target)},\n        "arguments": ${pylit(c.arguments)},`}\n    },`,
  );
  return `${imports}

# One connection per MCP server. Tool names from a server are namespaced with
# its name (e.g. ${py(`${defs[0]?.name ?? "docs"}_<tool>`)}).
MCP_SERVERS = {
${defs.map((d) => `    ${py(d.name)}: ${indent(d.config, 4).trim()},`).join("\n")}
}

# Resources and prompts fetched at startup and appended to agent prompts.
MCP_CONTEXT_SPECS = {
${specs.join("\n")}
}


async def _read_context(adapter: MCPAdapter, spec: dict) -> str:
    client = adapter.client
    if spec["kind"] == "resource":
        contents = await client.read_resource(spec["uri"])
        return "\\n".join(getattr(part, "text", "") or "" for part in contents)
    prompt = await client.get_prompt(spec["name"], spec.get("arguments") or None)
    parts = []
    for message in prompt.messages:
        content = getattr(message, "content", None)
        if getattr(content, "type", "") == "text":
            parts.append(getattr(content, "text", ""))
    return "\\n\\n".join(part for part in parts if part)


async def _load_all() -> tuple:
    loaded: dict = {}
    context: dict = {}
    for name, config in MCP_SERVERS.items():
        async with MCPAdapter({"mcpServers": {name: config}}) as adapter:
            loaded[name] = await adapter.list_tools()
            for node_id, spec in MCP_CONTEXT_SPECS.items():
                if spec["server"] == name:
                    context[node_id] = await _read_context(adapter, spec)
    return loaded, context


def _load_blocking() -> tuple:
    return asyncio.run(_load_all())


def _bootstrap() -> tuple:
    try:
        asyncio.get_running_loop()
    except RuntimeError:
        return _load_blocking()
    result: list = []
    errors: list = []

    def worker() -> None:
        try:
            result.append(_load_blocking())
        except Exception as err:  # noqa: BLE001
            errors.append(err)

    thread = threading.Thread(target=worker)
    thread.start()
    thread.join()
    if errors:
        raise errors[0]
    return result[0]


MCP_TOOLS, MCP_CONTEXT = _bootstrap()


def mcp_context(*node_ids: str) -> str:
    """Resources and prompts fetched at startup, ready to append to a system prompt."""
    parts = [MCP_CONTEXT[n] for n in node_ids if MCP_CONTEXT.get(n)]
    return "\\n\\n" + "\\n\\n".join(parts) if parts else ""


def mcp_tools(server: str, only=None) -> list:
    """Tools from one server, optionally limited to specific (unprefixed) names."""
    prefix = f"{server}_"
    tools = MCP_TOOLS.get(server, [])

    def bare(name: str) -> str:
        return name[len(prefix):] if name.startswith(prefix) else name

    if not only:
        return list(tools)
    wanted = set(only)
    return [t for t in tools if bare(getattr(t, "name", "")) in wanted]
`;
}

export interface MemoryPlan {
  checkpointer?: {
    backend: "sqlite" | "redis" | "mongodb" | "postgres";
    envName: string;
    label: string;
  };
  inMemory?: boolean;
  store?: { storage: "memory" | "postgres" | "redis" | "mongodb"; envName: string; namespace: string; label: string };
  threadId: string;
}

export function memoryPy(plan: MemoryPlan) {
  const imports = new PyImports();
  imports.add("import os");
  const lines: string[] = [];
  let checkpointer = false;
  let store = false;
  let usesStack = false;
  if (plan.checkpointer) {
    const c = plan.checkpointer;
    if (c.backend === "sqlite") {
      imports.add("import sqlite3");
      imports.from("langgraph.checkpoint.sqlite", "SqliteSaver");
      lines.push(
        `# ${c.label}: durable checkpoints in a SQLite file\ncheckpointer = SqliteSaver(sqlite3.connect(os.environ.get(${py(c.envName)}) or "./checkpoints.db", check_same_thread=False))`,
      );
    } else {
      imports.from("contextlib", "ExitStack");
      imports.add("_stack = ExitStack()");
      usesStack = true;
      const mod = c.backend === "redis" ? "langgraph.checkpoint.redis" : c.backend === "mongodb" ? "langgraph.checkpoint.mongodb" : "langgraph.checkpoint.postgres";
      const cls = c.backend === "redis" ? "RedisSaver" : c.backend === "mongodb" ? "MongoDBSaver" : "PostgresSaver";
      imports.from(mod, cls);
      lines.push(
        `# ${c.label}: durable checkpoints (${c.backend})\ncheckpointer = _stack.enter_context(${cls}.from_conn_string(os.environ.get(${py(c.envName)}, "")))\ncheckpointer.setup()`,
      );
    }
    checkpointer = true;
  } else if (plan.inMemory) {
    imports.from("langgraph.checkpoint.memory", "InMemorySaver");
    lines.push("# Conversation / checkpoint memory (in-process). Swap for PostgresSaver in production.\ncheckpointer = InMemorySaver()");
    checkpointer = true;
  }
  if (plan.store) {
    const s = plan.store;
    if (s.storage === "memory") {
      imports.from("langgraph.store.memory", "InMemoryStore");
      lines.push(`# ${s.label}: cross-thread store (namespace ${py(s.namespace)})\nstore = InMemoryStore()`);
    } else {
      if (!plan.checkpointer || plan.checkpointer.backend === "sqlite") {
        imports.from("contextlib", "ExitStack");
        imports.add("_stack = ExitStack()");
        usesStack = true;
      }
      const mod = s.storage === "postgres" ? "langgraph.store.postgres" : s.storage === "redis" ? "langgraph.store.redis" : "langgraph.store.mongodb";
      const cls = s.storage === "postgres" ? "PostgresStore" : s.storage === "redis" ? "RedisStore" : "MongoDBStore";
      imports.from(mod, cls);
      lines.push(`# ${s.label}: cross-thread store (namespace ${py(s.namespace)})\nstore = _stack.enter_context(${cls}.from_conn_string(os.environ.get(${py(s.envName)}, "")))\nstore.setup()`);
    }
    lines.push(`STORE_NAMESPACE = ${py(s.namespace)}`);
    store = true;
  }
  lines.push(`DEFAULT_THREAD_ID = ${py(plan.threadId)}`);
  if (usesStack) lines.push("def close():\n    # Release database connections held by savers and stores.\n    _stack.close()");
  return `${imports}

${lines.join("\n\n")}
${checkpointer ? "" : "\n# No conversation memory in this workflow.\n"}${store ? "" : ""}`;
}
