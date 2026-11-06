"use client";

import { useMemo, useState } from "react";
import { useRouter } from "next/navigation";
import Link from "next/link";
import { Plus, Search, LayoutTemplate } from "lucide-react";
import { PageHeader } from "../app-shell";
import { Button, buttonClass } from "../ui/button";
import { Input, Select } from "../ui/field";
import { ProjectCard, ProjectCardSkeleton } from "../project-card";
import { useProjects, createProject } from "@/lib/store/projects";
import { useHydrated } from "@/lib/store/local";
import { TEMPLATES } from "@/lib/templates";

export function AgentsView() {
  const router = useRouter();
  const hydrated = useHydrated();
  const projects = useProjects();
  const [q, setQ] = useState("");
  const [sort, setSort] = useState("updated");
  const [origin, setOrigin] = useState("all");

  const list = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return projects
      .filter((p) => !needle || p.name.toLowerCase().includes(needle) || p.description.toLowerCase().includes(needle))
      .filter((p) => origin === "all" || (origin === "blank" ? !p.templateId : p.templateId === origin))
      .sort((a, b) => (sort === "name" ? a.name.localeCompare(b.name) : sort === "created" ? b.createdAt - a.createdAt : sort === "size" ? b.workflow.nodes.length - a.workflow.nodes.length : b.updatedAt - a.updatedAt));
  }, [projects, q, sort, origin]);

  return (
    <>
      <PageHeader
        title="My Agents"
        description="All agent projects saved in this browser."
        actions={
          <>
            <Link href="/templates" className={buttonClass("outline")}>
              <LayoutTemplate /> From template
            </Link>
            <Button variant="primary" onClick={() => router.push(`/builder/${createProject().id}`)}>
              <Plus /> New blank agent
            </Button>
          </>
        }
      />
      <div className="mb-6 flex flex-wrap items-center gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search agents…" className="pl-9" aria-label="Search agents" />
        </div>
        <Select value={origin} onChange={(e) => setOrigin(e.target.value)} className="w-auto min-w-[170px]" aria-label="Filter by origin">
          <option value="all">All origins</option>
          <option value="blank">Blank projects</option>
          {TEMPLATES.map((t) => (
            <option key={t.id} value={t.id}>
              {t.name}
            </option>
          ))}
        </Select>
        <Select value={sort} onChange={(e) => setSort(e.target.value)} className="w-auto min-w-[150px]" aria-label="Sort">
          <option value="updated">Last edited</option>
          <option value="created">Newest</option>
          <option value="name">Name</option>
          <option value="size">Most components</option>
        </Select>
      </div>

      {!hydrated ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {[0, 1, 2, 3, 4, 5].map((i) => (
            <ProjectCardSkeleton key={i} />
          ))}
        </div>
      ) : list.length ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {list.map((p) => (
            <ProjectCard key={p.id} project={p} />
          ))}
        </div>
      ) : (
        <div className="rounded-2xl border border-dashed border-line-strong px-6 py-16 text-center">
          <p className="text-[15px] font-semibold">{projects.length ? "No agents match your filters" : "No agents yet"}</p>
          <p className="mt-1 text-[13px] text-muted">{projects.length ? "Try a different search or filter." : "Create one from scratch or start with a template."}</p>
          {!projects.length && (
            <Button variant="primary" className="mt-5" onClick={() => router.push(`/builder/${createProject().id}`)}>
              <Plus /> New agent
            </Button>
          )}
        </div>
      )}
    </>
  );
}
