"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { ArrowRight, Plus, LayoutTemplate, FlaskConical, Code2, FolderKanban, Boxes } from "lucide-react";
import { PageHeader } from "../app-shell";
import { Button, buttonClass } from "../ui/button";
import { ProjectCard, ProjectCardSkeleton } from "../project-card";
import { useProjects, createProject } from "@/lib/store/projects";
import { useHistory } from "@/lib/store/history";
import { useHydrated } from "@/lib/store/local";
import { TEMPLATES } from "@/lib/templates";
import { ActivityItem } from "./history-view";
import { WorkflowThumbnail } from "../workflow-thumbnail";

export function DashboardView() {
  const router = useRouter();
  const hydrated = useHydrated();
  const projects = useProjects();
  const history = useHistory();
  const recent = [...projects].sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 3);
  const tests = history.filter((h) => h.type === "agent.tested").length;
  const exports = history.filter((h) => h.type === "code.exported").length;
  const components = projects.reduce((n, p) => n + p.workflow.nodes.length, 0);

  const create = (templateId?: string) => {
    const p = createProject({ templateId });
    router.push(`/builder/${p.id}`);
  };

  const stats = [
    { label: "Projects", value: projects.length, icon: FolderKanban },
    { label: "Components", value: components, icon: Boxes },
    { label: "Test runs", value: tests, icon: FlaskConical },
    { label: "Code exports", value: exports, icon: Code2 },
  ];

  return (
    <>
      <PageHeader
        title="Welcome to AgentsKit"
        description="Design agents visually, test them, and export production-ready Node.js code."
        actions={
          <>
            <Link href="/templates" className={buttonClass("outline")}>
              <LayoutTemplate /> Browse templates
            </Link>
            <Button variant="primary" onClick={() => create()}>
              <Plus /> Create new agent
            </Button>
          </>
        }
      />

      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {stats.map((s) => (
          <div key={s.label} className="rounded-xl border border-line bg-panel p-4">
            <div className="flex items-center gap-2 text-[12px] font-medium text-muted">
              <s.icon className="size-3.5" /> {s.label}
            </div>
            <div className="mt-2 text-2xl font-semibold tabular-nums">{hydrated ? s.value : "–"}</div>
          </div>
        ))}
      </div>

      <section className="mt-10">
        <div className="mb-4 flex items-center justify-between">
          <h2 className="text-[15px] font-semibold">Recently edited</h2>
          <Link href="/agents" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
            All agents <ArrowRight className="size-3.5" />
          </Link>
        </div>
        {!hydrated ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <ProjectCardSkeleton key={i} />
            ))}
          </div>
        ) : recent.length ? (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {recent.map((p) => (
              <ProjectCard key={p.id} project={p} />
            ))}
          </div>
        ) : (
          <div className="dot-grid flex flex-col items-center rounded-2xl border border-dashed border-line-strong bg-canvas px-6 py-14 text-center">
            <div className="grid size-12 place-items-center rounded-xl bg-accent-soft text-accent">
              <Plus className="size-5" />
            </div>
            <h3 className="mt-4 text-[15px] font-semibold">Build your first agent</h3>
            <p className="mt-1 max-w-sm text-[13px] text-muted">Start from a blank canvas or load a template — no account needed. Everything is saved in your browser.</p>
            <div className="mt-5 flex gap-2">
              <Button variant="primary" onClick={() => create()}>
                Start blank
              </Button>
              <Button variant="outline" onClick={() => create("simple-assistant")}>
                Use “Simple AI Assistant”
              </Button>
            </div>
          </div>
        )}
      </section>

      <div className="mt-10 grid gap-8 lg:grid-cols-5">
        <section className="lg:col-span-3">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">Start from a template</h2>
            <Link href="/templates" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
              All templates <ArrowRight className="size-3.5" />
            </Link>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            {TEMPLATES.slice(0, 4).map((t) => (
              <button
                key={t.id}
                onClick={() => create(t.id)}
                className="group flex items-center gap-3 rounded-xl border border-line bg-panel p-3 text-left transition-colors hover:border-line-strong hover:bg-subtle"
              >
                <div className="dot-grid h-14 w-20 shrink-0 overflow-hidden rounded-lg border border-line bg-canvas">
                  <WorkflowThumbnail workflow={t.workflow} className="h-full w-full" />
                </div>
                <div className="min-w-0">
                  <div className="truncate text-[13px] font-semibold group-hover:text-accent">{t.name}</div>
                  <div className="line-clamp-2 text-[12px] text-muted">{t.description}</div>
                </div>
              </button>
            ))}
          </div>
        </section>
        <section className="lg:col-span-2">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-[15px] font-semibold">Recent activity</h2>
            <Link href="/history" className="inline-flex items-center gap-1 text-[13px] text-muted hover:text-fg">
              History <ArrowRight className="size-3.5" />
            </Link>
          </div>
          <div className="rounded-xl border border-line bg-panel p-2">
            {hydrated && history.length ? (
              history.slice(0, 6).map((a) => <ActivityItem key={a.id} activity={a} compact />)
            ) : (
              <p className="px-3 py-8 text-center text-[13px] text-muted">{hydrated ? "Activity will appear here as you build." : "Loading…"}</p>
            )}
          </div>
        </section>
      </div>
    </>
  );
}
