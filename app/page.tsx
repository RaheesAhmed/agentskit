import Link from "next/link";
import {
  ArrowRight, MousePointer2, Plug, FlaskConical, Code2, Network, Server, Sparkles, Bot, ShieldCheck, Download, Layers, Code, Workflow,
} from "lucide-react";
import { Logo } from "@/components/logo";
import { buttonClass } from "@/components/ui/button";
import { HeroPreview } from "@/components/landing/hero-preview";
import { WorkflowThumbnail } from "@/components/workflow-thumbnail";
import { CodeView } from "@/components/builder/code-view";
import { TEMPLATES, getTemplate } from "@/lib/templates";
import { generateProject } from "@/lib/codegen/generate";
import { COMPONENTS } from "@/lib/workflow/registry";
import { PREBUILT_TOOLS, PROVIDERS } from "@/lib/workflow/catalog";

const FEATURES = [
  { icon: MousePointer2, title: "Drag, drop, connect", text: "Pull agents, models, tools and memory from a searchable library. Connect them left-to-right for execution order and bottom-up for resources." },
  { icon: Layers, title: `${COMPONENTS.length} real components`, text: "Agents, sub-agents, DeepAgents, routers, loops, human approval, RAG pipelines, MCP servers, skills and plugins — each with a focused config panel." },
  { icon: FlaskConical, title: "Test with real models", text: "Run the workflow against OpenAI, Anthropic or Gemini and watch it execute node by node, with tool calls, outputs and errors. Nothing is simulated." },
  { icon: Code2, title: "Export TypeScript or JavaScript", text: "Get a strictly-typed TypeScript (or plain JS) project — models, tools, agents and a LangGraph StateGraph that mirrors your canvas — ready for npm start." },
  { icon: ShieldCheck, title: "Validation built in", text: "Missing models, dangling branches, duplicate tool names, approvals without a checkpointer — problems are flagged before you run or export." },
  { icon: Download, title: "Local-first, no sign-up", text: "Start building immediately. Projects and history live in your browser; back them up as JSON whenever you like." },
];

const FEATURE_COLORS = ["var(--cat-agents)", "var(--cat-tools)", "var(--cat-models)", "var(--accent)", "var(--ok)", "var(--cat-mcp)"];

const INTEGRATIONS = [
  { name: "LangChain.js", text: `createAgent, middleware, ${PROVIDERS.length - 1} chat model providers via initChatModel, and ${PREBUILT_TOOLS.length} prebuilt tools.`, icon: Bot },
  { name: "LangGraph.js", text: "StateGraph, conditional edges, checkpointers, stores and interrupts.", icon: Network },
  { name: "Deep Agents", text: "createDeepAgent with planning, a virtual filesystem, sub-agents and skills.", icon: Sparkles },
  { name: "MCP", text: "Connect stdio or Streamable HTTP servers with @langchain/mcp-adapters.", icon: Server },
];

const STEPS = [
  { title: "Start from a template or a blank canvas", text: "No account. Your project is created instantly and autosaved locally." },
  { title: "Compose your workflow", text: "Drop components, connect them, and configure each one in plain forms — no JSON." },
  { title: "Validate and test", text: "Fix highlighted problems, add an API key, and run it for real in the test panel." },
  { title: "Export and ship", text: "Download a runnable Node.js project with dependencies, .env example and README." },
];

export default function Home() {
  const sample = generateProject({ ...getTemplate("customer-support")!, id: "demo", createdAt: 0, updatedAt: 0 } as never);
  const graphFile = sample.files.find((f) => f.path === "src/graph.ts")!;
  const snippet = graphFile.content.slice(graphFile.content.indexOf("export const graph"));

  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-30 border-b border-white/[0.06] bg-bg/75 backdrop-blur-xl">
        <div className="mx-auto flex h-14 max-w-6xl items-center gap-6 px-4 sm:px-6">
          <Link href="/" aria-label="AgentsKit home">
            <Logo />
          </Link>
          <nav className="hidden items-center gap-5 text-[13.5px] text-muted md:flex" aria-label="Sections">
            <a href="#features" className="hover:text-fg">Features</a>
            <a href="#integrations" className="hover:text-fg">Integrations</a>
            <a href="#how" className="hover:text-fg">How it works</a>
            <a href="#export" className="hover:text-fg">Code export</a>
            <Link href="/templates" className="hover:text-fg">Templates</Link>
          </nav>
          <div className="flex-1" />
          <Link href="/dashboard" className={buttonClass("primary", "sm")}>
            Start Building <ArrowRight />
          </Link>
        </div>
      </header>

      <main>
        {/* Hero */}
        <section className="relative overflow-hidden">
          <div className="glow pointer-events-none absolute inset-0" aria-hidden />
          <div className="dot-grid pointer-events-none absolute inset-0 opacity-60 [mask-image:radial-gradient(ellipse_at_top,black_20%,transparent_70%)]" aria-hidden />
          <div className="relative mx-auto max-w-6xl px-4 pt-16 pb-12 sm:px-6 sm:pt-24">
            <div className="mx-auto max-w-4xl text-center">
              <span className="surface inline-flex items-center gap-2 rounded-full px-3.5 py-1.5 text-[12px] font-medium text-muted">
                <span className="relative flex size-1.5"><span className="absolute inset-0 animate-ping rounded-full bg-accent/60" /><span className="relative size-1.5 rounded-full bg-accent" /></span> Visual IDE for LangChain, LangGraph &amp; Deep Agents
              </span>
              <h1 className="mt-6 text-4xl leading-[1.06] font-semibold tracking-[-0.03em] text-balance sm:text-[64px]">
                <span className="text-gradient">Build AI agents on a canvas.</span>
                <br />
                <span className="text-gradient-accent">Ship them as real code.</span>
              </h1>
              <p className="mx-auto mt-6 max-w-2xl text-[16px] leading-relaxed text-pretty text-muted sm:text-lg">
                AgentsKit turns agents, tools, memory, MCP servers and multi-agent logic into blocks you connect visually — then tests them against real models and exports a clean Node.js project.
              </p>
              <div className="mt-8 flex flex-wrap justify-center gap-3">
                <Link href="/dashboard" className={buttonClass("primary", "lg")}>
                  Start Building <ArrowRight />
                </Link>
                <Link href="/templates" className={buttonClass("outline", "lg")}>
                  Explore Templates
                </Link>
              </div>
              <p className="mt-4 text-[12.5px] text-faint">No sign-up. Runs in your browser. Free.</p>
            </div>
            <div className="mt-14">
              <HeroPreview />
            </div>
          </div>
        </section>

        {/* Features */}
        <section id="features" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-20 sm:px-6">
          <div className="max-w-2xl">
            <p className="text-[13px] font-semibold text-accent">Not another chatbot</p>
            <h2 className="text-gradient mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">A development environment for agents</h2>
            <p className="mt-3 text-muted">Everything you&apos;d wire up by hand in LangGraph — represented as structured, validated graph data you can see and edit.</p>
          </div>
          <div className="mt-12 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f, i) => (
              <div key={f.title} className="surface surface-hover rounded-2xl p-6">
                <span className="icon-chip size-10" style={{ color: FEATURE_COLORS[i % FEATURE_COLORS.length] }}>
                  <f.icon className="size-[18px]" />
                </span>
                <h3 className="mt-4 text-[15px] font-semibold">{f.title}</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{f.text}</p>
              </div>
            ))}
          </div>
        </section>

        {/* Integrations */}
        <section id="integrations" className="scroll-mt-20 border-y border-line bg-[color-mix(in_srgb,var(--bg),black_14%)]">
          <div className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
            <div className="grid gap-12 lg:grid-cols-[1fr_1.3fr]">
              <div>
                <p className="text-[13px] font-semibold text-accent">Built on the official SDKs</p>
                <h2 className="text-gradient mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">The LangChain ecosystem, as building blocks</h2>
                <p className="mt-3 leading-relaxed text-muted">
                  Every component maps to a documented API. Integrations that can&apos;t run in a hosted test (local files, databases, stdio MCP) are labelled clearly and still export as working code.
                </p>
                <div className="mt-6 flex flex-wrap gap-2">
                  {PROVIDERS.filter((p) => p.value !== "custom").map((p) => p.label.replace(/ \(.*\)$/, "")).map((p) => (
                    <span key={p} className="rounded-full bg-white/[0.03] px-3 py-1 text-[12px] text-muted ring-1 ring-line">
                      {p}
                    </span>
                  ))}
                </div>
              </div>
              <div className="grid gap-3 sm:grid-cols-2">
                {INTEGRATIONS.map((i) => (
                  <div key={i.name} className="surface surface-hover rounded-2xl p-5">
                    <span className="icon-chip size-10 text-accent">
                      <i.icon className="size-[18px]" />
                    </span>
                    <h3 className="mt-4 font-semibold">{i.name}</h3>
                    <p className="mt-1 text-[13px] leading-relaxed text-muted">{i.text}</p>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </section>

        {/* How it works */}
        <section id="how" className="mx-auto max-w-6xl scroll-mt-20 px-4 py-20 sm:px-6">
          <h2 className="text-gradient text-3xl font-semibold tracking-tight sm:text-4xl">How AgentsKit works</h2>
          <ol className="mt-10 grid gap-6 md:grid-cols-4">
            {STEPS.map((s, i) => (
              <li key={s.title} className="relative">
                <div className="flex items-center gap-3">
                  <span className="icon-chip size-9 rounded-full font-mono text-[13px] font-semibold text-accent">{i + 1}</span>
                  {i < STEPS.length - 1 && <span className="hidden h-px flex-1 bg-line md:block" />}
                </div>
                <h3 className="mt-4 text-[15px] font-semibold">{s.title}</h3>
                <p className="mt-1.5 text-[13.5px] leading-relaxed text-muted">{s.text}</p>
              </li>
            ))}
          </ol>
        </section>

        {/* Export */}
        <section id="export" className="scroll-mt-20 border-y border-line bg-[color-mix(in_srgb,var(--bg),black_14%)]">
          <div className="mx-auto grid max-w-6xl items-center gap-12 px-4 py-20 sm:px-6 lg:grid-cols-[1fr_1.4fr]">
            <div>
              <p className="text-[13px] font-semibold text-accent">Node.js code export</p>
              <h2 className="text-gradient mt-2 text-3xl font-semibold tracking-tight sm:text-4xl">Your canvas, as code you&apos;d write yourself</h2>
              <ul className="mt-6 space-y-3 text-[14px] text-muted">
                {[
                  "Separate files for models, tools, MCP, memory, agents and the graph",
                  "Routing, loops, parallel branches and human approval as LangGraph edges",
                  "package.json with pinned dependencies and a .env.example",
                  "README with setup and run instructions — secrets never embedded",
                ].map((t) => (
                  <li key={t} className="flex gap-2.5">
                    <Workflow className="mt-0.5 size-4 shrink-0 text-accent" /> {t}
                  </li>
                ))}
              </ul>
              <Link href="/templates" className={buttonClass("outline", "md", "mt-8")}>
                Try it with a template <ArrowRight />
              </Link>
            </div>
            <div className="surface overflow-hidden rounded-2xl">
              <div className="flex items-center gap-2 border-b border-line px-4 py-2.5 font-mono text-[12px] text-muted">
                <span className="mr-1 flex gap-1.5" aria-hidden><span className="size-2.5 rounded-full bg-white/10" /><span className="size-2.5 rounded-full bg-white/10" /><span className="size-2.5 rounded-full bg-white/10" /></span>
                <Code2 className="size-3.5" /> src/graph.ts <span className="text-faint">— generated from “Customer Support Agent”</span>
              </div>
              <div className="max-h-[380px] overflow-auto">
                <CodeView code={snippet.trimEnd()} language="typescript" />
              </div>
            </div>
          </div>
        </section>

        {/* Examples */}
        <section className="mx-auto max-w-6xl px-4 py-20 sm:px-6">
          <div className="flex flex-wrap items-end justify-between gap-4">
            <div>
              <h2 className="text-gradient text-3xl font-semibold tracking-tight sm:text-4xl">Example workflows</h2>
              <p className="mt-2 text-muted">Load any of these as an editable project.</p>
            </div>
            <Link href="/templates" className="inline-flex items-center gap-1 text-[14px] font-medium text-accent hover:underline">
              All templates <ArrowRight className="size-4" />
            </Link>
          </div>
          <div className="mt-8 grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            {TEMPLATES.slice(1, 9).filter((_, i) => i < 4).map((t) => (
              <Link key={t.id} href="/templates" className="surface surface-hover group overflow-hidden rounded-2xl">
                <div className="dot-grid h-32 border-b border-line bg-canvas">
                  <WorkflowThumbnail workflow={t.workflow} className="h-full w-full" />
                </div>
                <div className="p-4">
                  <h3 className="text-[14px] font-semibold group-hover:text-accent">{t.name}</h3>
                  <p className="mt-1 line-clamp-2 text-[12.5px] text-muted">{t.description}</p>
                </div>
              </Link>
            ))}
          </div>
        </section>

        {/* CTA */}
        <section className="mx-auto max-w-6xl px-4 pb-20 sm:px-6">
          <div className="surface relative overflow-hidden rounded-3xl px-6 py-16 text-center">
            <div className="glow pointer-events-none absolute inset-0" aria-hidden />
            <div className="dot-grid pointer-events-none absolute inset-0 opacity-50 [mask-image:radial-gradient(ellipse_at_center,black_10%,transparent_70%)]" aria-hidden />
            <span className="icon-chip relative mx-auto size-12 rounded-xl text-accent">
              <Plug className="size-5" />
            </span>
            <h2 className="text-gradient relative mt-5 text-3xl font-semibold tracking-tight sm:text-4xl">Build your first agent in minutes</h2>
            <p className="relative mx-auto mt-3 max-w-lg text-muted">Open the dashboard, pick a template, and export working code — no account required.</p>
            <Link href="/dashboard" className={buttonClass("primary", "lg", "relative mt-8")}>
              Start Building <ArrowRight />
            </Link>
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-[color-mix(in_srgb,var(--bg),black_14%)]">
        <div className="mx-auto grid max-w-6xl gap-8 px-4 py-12 sm:px-6 md:grid-cols-4">
          <div className="md:col-span-2">
            <Logo />
            <p className="mt-3 max-w-sm text-[13px] leading-relaxed text-muted">A visual development environment for AI agents, built on LangChain.js, LangGraph.js, Deep Agents and MCP.</p>
          </div>
          <div>
            <h3 className="text-[12px] font-semibold tracking-wide text-faint uppercase">Product</h3>
            <ul className="mt-3 space-y-2 text-[13px] text-muted">
              <li><Link href="/dashboard" className="hover:text-fg">Dashboard</Link></li>
              <li><Link href="/agents" className="hover:text-fg">My Agents</Link></li>
              <li><Link href="/templates" className="hover:text-fg">Templates</Link></li>
              <li><Link href="/history" className="hover:text-fg">History</Link></li>
              <li><Link href="/settings" className="hover:text-fg">Settings</Link></li>
            </ul>
          </div>
          <div>
            <h3 className="text-[12px] font-semibold tracking-wide text-faint uppercase">Docs</h3>
            <ul className="mt-3 space-y-2 text-[13px] text-muted">
              <li><a href="https://docs.langchain.com/oss/javascript/langchain/overview" className="hover:text-fg" target="_blank" rel="noreferrer">LangChain.js</a></li>
              <li><a href="https://docs.langchain.com/oss/javascript/langgraph/overview" className="hover:text-fg" target="_blank" rel="noreferrer">LangGraph.js</a></li>
              <li><a href="https://docs.langchain.com/oss/javascript/deepagents/overview" className="hover:text-fg" target="_blank" rel="noreferrer">Deep Agents</a></li>
              <li><a href="https://modelcontextprotocol.io" className="hover:text-fg" target="_blank" rel="noreferrer">Model Context Protocol</a></li>
              <li><a href="https://github.com/RaheesAhmed/agentskit" className="inline-flex items-center gap-1 hover:text-fg" target="_blank" rel="noreferrer"><Code className="size-3.5" /> Source</a></li>
            </ul>
          </div>
        </div>
        <div className="border-t border-line">
          <p className="mx-auto max-w-6xl px-4 py-5 text-[12px] text-faint sm:px-6">AgentsKit · Projects are stored locally in your browser.</p>
        </div>
      </footer>
    </div>
  );
}
