"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import {
  ArrowRight, ArrowUp, Check, CircleAlert, CircleCheck, Code2, FlaskConical, LayoutTemplate, Plus, Sparkles, Boxes, Clock, XCircle, Bot,
} from "lucide-react";
import { Button, buttonClass } from "../ui/button";
import { useProjects, createProject, saveProject } from "@/lib/store/projects";
import { useHistory, type Activity } from "@/lib/store/history";
import { useHydrated } from "@/lib/store/local";
import { useSettings } from "@/lib/store/settings";
import { TEMPLATES } from "@/lib/templates";
import { getComponent } from "@/lib/workflow/registry";
import { validateWorkflow } from "@/lib/workflow/validate";
import type { Project, Workflow } from "@/lib/workflow/types";
import { WorkflowThumbnail } from "../workflow-thumbnail";
import { cn, timeAgo } from "@/lib/utils";

const IDEAS = [
  { label: "Billing support agent", prompt: "A support agent that answers billing questions and looks up orders" },
  { label: "Web research assistant", prompt: "A research assistant that searches the web and cites its sources" },
  { label: "Docs Q&A bot", prompt: "An agent that answers questions about our product documentation" },
  { label: "Meeting notes summarizer", prompt: "An agent that turns meeting transcripts into concise notes with action items" },
];

/** Input → AI Agent (with your instructions and default model) → Output */
function workflowFromPrompt(prompt: string, provider: string, model: string): Workflow {
  const cfg = (type: string, extra: Record<string, unknown> = {}) => ({ ...structuredClone(getComponent(type)?.defaults ?? {}), ...extra });
  const modelType = getComponent(`model.${provider}`) ? `model.${provider}` : "model.openai";
  return {
    nodes: [
      { id: "input", type: "logic.input", position: { x: 0, y: 120 }, data: { label: "Input", config: cfg("logic.input") } },
      {
        id: "agent",
        type: "agent.basic",
        position: { x: 360, y: 100 },
        data: { label: "AI Agent", config: cfg("agent.basic", { name: "assistant", systemPrompt: `You are an AI agent built for this purpose:\n${prompt.trim()}\n\nBe accurate and concise. Ask a clarifying question when the request is ambiguous.` }) },
      },
      { id: "output", type: "logic.output", position: { x: 760, y: 120 }, data: { label: "Output", config: cfg("logic.output") } },
      { id: "model", type: modelType, position: { x: 360, y: 420 }, data: { label: getComponent(modelType)!.label, config: cfg(modelType, { model }) } },
    ],
    edges: [
      { id: "e1", source: "input", sourceHandle: "out", target: "agent", targetHandle: "in" },
      { id: "e2", source: "agent", sourceHandle: "out", target: "output", targetHandle: "in" },
      { id: "e3", source: "model", sourceHandle: "provides", target: "agent", targetHandle: "model" },
    ],
  };
}

function nameFrom(prompt: string) {
  const words = prompt.replace(/^(an?|the)\s+/i, "").split(/\s+/).slice(0, 5).join(" ");
  return words.charAt(0).toUpperCase() + words.slice(1).replace(/[.,;:!?]+$/, "");
}

function lastRun(history: Activity[], projectId: string) {
  return history.find((h) => h.type === "agent.tested" && h.projectId === projectId);
}

export function DashboardView() {
  const router = useRouter();
  const hydrated = useHydrated();
  const projects = useProjects();
  const history = useHistory();
  const settings = useSettings();
  const [prompt, setPrompt] = useState("");

  const recent = useMemo(() => [...projects].sort((a, b) => b.updatedAt - a.updatedAt), [projects]);
  const runs = history.filter((h) => h.type === "agent.tested").slice(0, 5);
  const hour = hydrated ? new Date().getHours() : 12;
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  const steps = [
    { label: "Create an agent", done: projects.length > 0 || history.some((h) => h.type === "project.created") },
    { label: "Connect a model and a tool", done: projects.some((p) => p.workflow.nodes.some((n) => n.type.startsWith("model.")) && p.workflow.nodes.some((n) => getComponent(n.type)?.provides === "tool" || n.type.startsWith("mcp."))) },
    { label: "Run a test with a real model", done: history.some((h) => h.type === "agent.tested" && h.status === "success") },
    { label: "Export the code", done: history.some((h) => h.type === "code.exported") },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  const build = () => {
    const text = prompt.trim();
    if (!text) return;
    const p = createProject({ name: nameFrom(text), description: text });
    saveProject(p.id, { workflow: workflowFromPrompt(text, settings.defaultProvider, settings.defaultModel) });
    router.push(`/builder/${p.id}`);
  };
  const create = (templateId?: string) => router.push(`/builder/${createProject({ templateId }).id}`);

  return (
    <div className="space-y-10">
      {/* Prompt-to-agent */}
      <section className="relative overflow-hidden rounded-3xl border border-line bg-panel px-6 py-8 shadow-soft sm:px-10 sm:py-10">
        <div className="dot-grid pointer-events-none absolute inset-0 opacity-60 [mask-image:linear-gradient(to_bottom,black,transparent)]" aria-hidden />
        <div className="relative mx-auto max-w-2xl text-center">
          <p className="text-[13px] font-medium text-muted" suppressHydrationWarning>
            {greeting}
          </p>
          <h1 className="mt-1 text-[28px] leading-tight font-semibold tracking-tight sm:text-[32px]">What do you want to build?</h1>
          <form
            className="mt-6"
            onSubmit={(e) => {
              e.preventDefault();
              build();
            }}
          >
            <div className="flex items-end gap-2 rounded-2xl border border-line-strong bg-bg p-2 text-left shadow-soft transition-shadow focus-within:border-accent focus-within:ring-4 focus-within:ring-accent/10">
              <textarea
                value={prompt}
                onChange={(e) => setPrompt(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && !e.shiftKey) {
                    e.preventDefault();
                    build();
                  }
                }}
                rows={2}
                placeholder="Describe your agent — what it does, who it helps…"
                aria-label="Describe your agent"
                className="max-h-40 min-h-[52px] flex-1 resize-none bg-transparent px-2 py-1.5 text-[15px] leading-relaxed outline-none placeholder:text-faint"
              />
              <Button type="submit" variant="primary" size="icon" disabled={!prompt.trim()} aria-label="Create agent" className="rounded-xl">
                <ArrowUp />
              </Button>
            </div>
          </form>
          <div className="mt-4 flex flex-wrap justify-center gap-2">
            {IDEAS.map((idea) => (
              <button key={idea.label} onClick={() => setPrompt(idea.prompt)} className="rounded-full border border-line bg-panel px-3 py-1 text-[12.5px] text-muted transition-colors hover:border-line-strong hover:text-fg">
                {idea.label}
              </button>
            ))}
          </div>
          <p className="mt-4 text-[12px] text-faint">
            Creates an agent with your instructions and your default model ({settings.defaultModel}). Or{" "}
            <button onClick={() => create()} className="font-medium text-accent hover:underline">
              start from a blank canvas
            </button>
            .
          </p>
        </div>
      </section>

      {!hydrated ? (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="h-64 animate-pulse rounded-2xl bg-subtle lg:col-span-2" />
          <div className="h-64 animate-pulse rounded-2xl bg-subtle" />
        </div>
      ) : (
        <div className="grid gap-6 lg:grid-cols-3">
          <div className="space-y-6 lg:col-span-2">
            {recent[0] ? <ContinueCard project={recent[0]} run={lastRun(history, recent[0].id)} /> : <FirstAgentCard onTemplate={create} />}
            {recent.length > 1 && <AgentList projects={recent.slice(1, 6)} history={history} total={projects.length} />}
          </div>

          <aside className="space-y-6">
            {doneCount < steps.length && (
              <section className="rounded-2xl border border-line bg-panel p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-[14px] font-semibold">Getting started</h2>
                  <span className="text-[12px] text-muted tabular-nums">
                    {doneCount}/{steps.length}
                  </span>
                </div>
                <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-subtle">
                  <div className="h-full rounded-full bg-accent transition-all" style={{ width: `${(doneCount / steps.length) * 100}%` }} />
                </div>
                <ul className="mt-4 space-y-2.5">
                  {steps.map((s) => (
                    <li key={s.label} className="flex items-center gap-2.5 text-[13px]">
                      <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border", s.done ? "border-ok bg-ok text-white" : "border-line-strong")}>{s.done && <Check className="size-3" />}</span>
                      <span className={s.done ? "text-muted line-through" : ""}>{s.label}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="rounded-2xl border border-line bg-panel p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-[14px] font-semibold">Recent test runs</h2>
                <Link href="/history" className="text-[12px] text-muted hover:text-fg">
                  History
                </Link>
              </div>
              {runs.length ? (
                <ul className="mt-3 space-y-1">
                  {runs.map((r) => (
                    <li key={r.id}>
                      <Link href={r.projectId ? `/builder/${r.projectId}` : "/history"} className="flex items-start gap-2.5 rounded-lg px-1.5 py-1.5 hover:bg-hover">
                        {r.status === "success" ? <CircleCheck className="mt-0.5 size-4 shrink-0 text-ok" /> : r.status === "error" ? <XCircle className="mt-0.5 size-4 shrink-0 text-err" /> : <Clock className="mt-0.5 size-4 shrink-0 text-faint" />}
                        <span className="min-w-0 flex-1">
                          <span className="block truncate text-[13px] font-medium">{r.projectName}</span>
                          <span className="block truncate text-[11.5px] text-muted">{r.detail}</span>
                        </span>
                        <span className="shrink-0 text-[11px] text-faint" suppressHydrationWarning>
                          {timeAgo(r.at)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="mt-3 text-[12.5px] leading-relaxed text-muted">No runs yet. Open an agent and press Test to run it against a real model — every step streams live.</p>
              )}
            </section>
          </aside>
        </div>
      )}

      <section>
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">Start from a template</h2>
          <Link href="/templates" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
            All templates <ArrowRight className="size-3.5" />
          </Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {TEMPLATES.slice(0, 4).map((t) => (
            <button key={t.id} onClick={() => create(t.id)} className="group overflow-hidden rounded-xl border border-line bg-panel text-left transition-shadow hover:shadow-pop">
              <div className="dot-grid h-24 border-b border-line bg-canvas">
                <WorkflowThumbnail workflow={t.workflow} className="h-full w-full" />
              </div>
              <div className="p-3">
                <div className="truncate text-[13px] font-semibold group-hover:text-accent">{t.name}</div>
                <div className="mt-0.5 line-clamp-2 text-[12px] text-muted">{t.description}</div>
              </div>
            </button>
          ))}
        </div>
      </section>
    </div>
  );
}

function Health({ project }: { project: Project }) {
  const v = useMemo(() => validateWorkflow(project.workflow), [project.workflow]);
  return v.ok ? (
    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-ok">
      <CircleCheck className="size-3.5" /> Ready to run
    </span>
  ) : (
    <span className="inline-flex items-center gap-1 text-[12px] font-medium text-err">
      <CircleAlert className="size-3.5" /> {v.errors} issue{v.errors === 1 ? "" : "s"} to fix
    </span>
  );
}

function ContinueCard({ project, run }: { project: Project; run?: Activity }) {
  const models = project.workflow.nodes.filter((n) => n.type.startsWith("model.")).map((n) => String(n.data.config.model ?? n.data.label));
  const agents = project.workflow.nodes.filter((n) => n.type.startsWith("agent.")).length;
  return (
    <section className="overflow-hidden rounded-2xl border border-line bg-panel">
      <div className="grid sm:grid-cols-[1.1fr_1fr]">
        <Link href={`/builder/${project.id}`} className="dot-grid block min-h-44 border-b border-line bg-canvas sm:border-r sm:border-b-0" aria-label={`Open ${project.name}`}>
          <WorkflowThumbnail workflow={project.workflow} className="h-full w-full" />
        </Link>
        <div className="flex flex-col p-5">
          <p className="text-[11.5px] font-semibold tracking-wide text-faint uppercase">Continue editing</p>
          <h2 className="mt-1.5 text-[17px] leading-snug font-semibold">{project.name}</h2>
          <p className="mt-1 line-clamp-2 text-[13px] text-muted">{project.description || "No description yet."}</p>
          <dl className="mt-4 space-y-1.5 text-[12.5px]">
            <div className="flex items-center gap-2">
              <dt className="sr-only">Health</dt>
              <dd>
                <Health project={project} />
              </dd>
            </div>
            <div className="flex items-center gap-2 text-muted">
              <Boxes className="size-3.5" /> {project.workflow.nodes.length} components · {agents} agent{agents === 1 ? "" : "s"}
              {models.length > 0 && <span className="truncate">· {models[0]}</span>}
            </div>
            <div className="flex items-center gap-2 text-muted" suppressHydrationWarning>
              <FlaskConical className="size-3.5" />
              {run ? `Last test ${run.status === "success" ? "passed" : run.status === "error" ? "failed" : "stopped"} ${timeAgo(run.at)}` : "Not tested yet"}
            </div>
          </dl>
          <div className="mt-auto flex gap-2 pt-5">
            <Link href={`/builder/${project.id}`} className={buttonClass("primary", "md")}>
              Open builder <ArrowRight />
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function AgentList({ projects, history, total }: { projects: Project[]; history: Activity[]; total: number }) {
  return (
    <section className="rounded-2xl border border-line bg-panel">
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <h2 className="text-[14px] font-semibold">Your agents</h2>
        <Link href="/agents" className="inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-fg">
          All {total} <ArrowRight className="size-3.5" />
        </Link>
      </div>
      <ul className="divide-y divide-line">
        {projects.map((p) => {
          const run = lastRun(history, p.id);
          return (
            <li key={p.id}>
              <Link href={`/builder/${p.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-hover/50">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-subtle text-[var(--cat-agents)]">
                  <Bot className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium">{p.name}</span>
                  <span className="block truncate text-[12px] text-muted" suppressHydrationWarning>
                    {p.workflow.nodes.length} components · edited {timeAgo(p.updatedAt)}
                  </span>
                </span>
                <span className="hidden sm:block">
                  <Health project={p} />
                </span>
                {run && (
                  <span title={run.detail} className="shrink-0">
                    {run.status === "success" ? <CircleCheck className="size-4 text-ok" /> : <XCircle className="size-4 text-err" />}
                  </span>
                )}
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}

function FirstAgentCard({ onTemplate }: { onTemplate: (id?: string) => void }) {
  return (
    <section className="rounded-2xl border border-dashed border-line-strong bg-panel p-8 text-center">
      <div className="mx-auto grid size-12 place-items-center rounded-xl bg-accent-soft text-accent">
        <Sparkles className="size-5" />
      </div>
      <h2 className="mt-4 text-[16px] font-semibold">Your first agent is one sentence away</h2>
      <p className="mx-auto mt-1 max-w-md text-[13px] text-muted">Describe it above, or pick a ready-made workflow — everything stays editable and exports to TypeScript.</p>
      <div className="mt-5 flex flex-wrap justify-center gap-2">
        <Button variant="outline" onClick={() => onTemplate("simple-assistant")}>
          <Bot /> Simple assistant
        </Button>
        <Button variant="outline" onClick={() => onTemplate("research-agent")}>
          <Code2 /> Research agent
        </Button>
        <Link href="/templates" className={buttonClass("ghost")}>
          <LayoutTemplate /> All templates
        </Link>
        <Button variant="ghost" onClick={() => onTemplate()}>
          <Plus /> Blank
        </Button>
      </div>
    </section>
  );
}
