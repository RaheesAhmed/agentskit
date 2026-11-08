"use client";

import Link from "next/link";
import { useMemo } from "react";
import { useRouter } from "next/navigation";
import {
  Activity as ActivityIcon, ArrowRight, Check, Cpu, CircleAlert, CircleCheck, Code2, FlaskConical, LayoutTemplate, Plus, Sparkles, Boxes, Clock, XCircle, Bot, type LucideIcon,
} from "lucide-react";
import { Button, buttonClass } from "../ui/button";
import { useProjects, createProject } from "@/lib/store/projects";
import { useHistory, type Activity } from "@/lib/store/history";
import { useHydrated } from "@/lib/store/local";
import { TEMPLATES } from "@/lib/templates";
import { getComponent } from "@/lib/workflow/registry";
import { validateWorkflow } from "@/lib/workflow/validate";
import type { Project } from "@/lib/workflow/types";
import { WorkflowThumbnail } from "../workflow-thumbnail";
import { agentKind } from "../project-card";
import { PageHeader } from "../app-shell";
import { cn, timeAgo } from "@/lib/utils";

function lastRun(history: Activity[], projectId: string) {
  return history.find((h) => h.type === "agent.tested" && h.projectId === projectId);
}

export function DashboardView() {
  const router = useRouter();
  const hydrated = useHydrated();
  const projects = useProjects();
  const history = useHistory();

  const recent = useMemo(() => [...projects].sort((a, b) => b.updatedAt - a.updatedAt), [projects]);
  const allRuns = history.filter((h) => h.type === "agent.tested");
  const runs = allRuns.slice(0, 5);
  const passed = allRuns.filter((r) => r.status === "success").length;
  const ready = useMemo(() => projects.filter((p) => validateWorkflow(p.workflow).ok).length, [projects]);
  const hour = hydrated ? new Date().getHours() : 12;
  const greeting = hour < 12 ? "Good morning" : hour < 18 ? "Good afternoon" : "Good evening";

  const steps = [
    { label: "Create an agent", done: projects.length > 0 || history.some((h) => h.type === "project.created") },
    { label: "Connect a model and a tool", done: projects.some((p) => p.workflow.nodes.some((n) => n.type.startsWith("model.")) && p.workflow.nodes.some((n) => getComponent(n.type)?.provides === "tool" || n.type.startsWith("mcp."))) },
    { label: "Run a test with a real model", done: history.some((h) => h.type === "agent.tested" && h.status === "success") },
    { label: "Export the code", done: history.some((h) => h.type === "code.exported") },
  ];
  const doneCount = steps.filter((s) => s.done).length;

  const create = (templateId?: string) => router.push(`/builder/${createProject({ templateId }).id}`);

  return (
    <div className="space-y-10">
      <PageHeader
        title="Dashboard"
        description={<span suppressHydrationWarning>{greeting}. Here&apos;s what&apos;s happening with your agents.</span>}
        actions={
          <>
            <Link href="/templates" className={buttonClass("outline")}>
              <LayoutTemplate /> Templates
            </Link>
            <Button variant="primary" onClick={() => create()}>
              <Plus /> New agent
            </Button>
          </>
        }
      />

      {hydrated && projects.length > 0 && (
        <section className="-mt-2 grid grid-cols-2 gap-px overflow-hidden rounded-xl border border-line bg-line lg:grid-cols-4">
          <Stat icon={Bot} label="Agents" value={projects.length} />
          <Stat icon={CircleCheck} label="Ready to run" value={ready} />
          <Stat icon={FlaskConical} label="Test runs" value={allRuns.length} />
          <Stat icon={ActivityIcon} label="Pass rate" value={allRuns.length ? `${Math.round((passed / allRuns.length) * 100)}%` : "—"} />
        </section>
      )}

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
              <section className="surface rounded-xl p-5">
                <div className="flex items-center justify-between">
                  <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Getting started</h2>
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
                      <span className={cn("grid size-5 shrink-0 place-items-center rounded-full border", s.done ? "border-line-strong bg-hover text-fg" : "border-line-strong")}>{s.done && <Check className="size-3" />}</span>
                      <span className={s.done ? "text-muted line-through" : ""}>{s.label}</span>
                    </li>
                  ))}
                </ul>
              </section>
            )}

            <section className="surface rounded-xl p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Recent test runs</h2>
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
          <h2 className="t-section">Start from a template</h2>
          <Link href="/templates" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
            All templates <ArrowRight className="size-3.5" />
          </Link>
        </div>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          {TEMPLATES.slice(0, 4).map((t) => (
            <button key={t.id} onClick={() => create(t.id)} className="surface surface-hover group overflow-hidden rounded-xl text-left">
              <div className="dot-grid h-24 border-b border-line bg-canvas">
                <WorkflowThumbnail workflow={t.workflow} className="h-full w-full" />
              </div>
              <div className="p-3">
                <div className="truncate text-[13px] font-semibold">{t.name}</div>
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
  return (
    <section className="overflow-hidden surface rounded-xl">
      <div className="grid sm:grid-cols-[1.1fr_1fr]">
        <Link href={`/builder/${project.id}`} className="dot-grid block min-h-44 border-b border-line bg-canvas sm:border-r sm:border-b-0" aria-label={`Open ${project.name}`}>
          <WorkflowThumbnail workflow={project.workflow} className="h-full w-full" />
        </Link>
        <div className="flex flex-col p-5">
          <p className="text-[12px] font-medium text-faint">Continue editing</p>
          <h2 className="t-section mt-1.5">{project.name}</h2>
          <p className="mt-0.5 text-[12px] text-faint">{agentKind(project)}</p>
          <p className="mt-1 line-clamp-2 text-[13px] text-muted">{project.description || "No description yet."}</p>
          <dl className="mt-4 space-y-1.5 text-[12.5px]">
            <div className="flex items-center gap-2">
              <dt className="sr-only">Health</dt>
              <dd>
                <Health project={project} />
              </dd>
            </div>
            <div className="flex items-center gap-2 text-muted">
              <Boxes className="size-3.5" /> {project.workflow.nodes.length} components
            </div>
            {models.length > 0 && (
              <div className="flex items-center gap-2 text-muted">
                <Cpu className="size-3.5" /> <span className="truncate">{models.join(", ")}</span>
              </div>
            )}
            <div className="flex items-center gap-2 text-muted" suppressHydrationWarning>
              <FlaskConical className="size-3.5" />
              {run ? `Last test ${run.status === "success" ? "passed" : run.status === "error" ? "failed" : "stopped"} ${timeAgo(run.at)}` : "Not tested yet"}
            </div>
          </dl>
          <div className="mt-auto flex gap-2 pt-5">
            <Link href={`/builder/${project.id}`} className={buttonClass("primary", "md")}>
              Open builder
            </Link>
          </div>
        </div>
      </div>
    </section>
  );
}

function AgentList({ projects, history, total }: { projects: Project[]; history: Activity[]; total: number }) {
  return (
    <section className="surface rounded-xl">
      <div className="flex items-center justify-between px-5 pt-4 pb-2">
        <h2 className="text-[15px] font-semibold tracking-[-0.01em]">Your agents</h2>
        <Link href="/agents" className="inline-flex items-center gap-1 text-[12.5px] text-muted hover:text-fg">
          All {total} <ArrowRight className="size-3.5" />
        </Link>
      </div>
      <ul className="divide-y divide-line">
        {projects.map((p) => {
          const run = lastRun(history, p.id);
          return (
            <li key={p.id}>
              <Link href={`/builder/${p.id}`} className="flex items-center gap-3 px-5 py-3 hover:bg-subtle">
                <span className="icon-chip size-9 shrink-0">
                  <Bot className="size-4" />
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[13.5px] font-medium">{p.name}</span>
                  <span className="block truncate text-[12px] text-muted" suppressHydrationWarning>
                    {agentKind(p)}, edited {timeAgo(p.updatedAt)}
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
    <section className="surface rounded-xl p-10 text-center">
      <div className="icon-chip mx-auto size-11">
        <Sparkles className="size-5" />
      </div>
      <h2 className="mt-4 text-[16px] font-semibold">Build your first agent</h2>
      <p className="mx-auto mt-1 max-w-md text-[13px] text-muted">Start from a blank canvas or a ready-made workflow — everything stays editable and exports to TypeScript.</p>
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

function Stat({ icon: Icon, label, value }: { icon: LucideIcon; label: string; value: number | string }) {
  return (
    <div className="bg-panel px-5 py-4">
      <div className="flex items-center gap-1.5 text-[12px] text-muted">
        <Icon className="size-3.5" strokeWidth={1.75} /> {label}
      </div>
      <div className="font-display mt-2 text-[28px] leading-none tabular-nums">{value}</div>
    </div>
  );
}
