"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { ArrowRight } from "lucide-react";
import { PageHeader } from "../app-shell";
import { Badge } from "../ui/field";
import { TEMPLATES } from "@/lib/templates";
import { createProject } from "@/lib/store/projects";
import { WorkflowThumbnail } from "../workflow-thumbnail";
import { cn } from "@/lib/utils";

const LEVELS = ["All", "Beginner", "Intermediate", "Advanced"] as const;

export function TemplatesView() {
  const router = useRouter();
  const [level, setLevel] = useState<(typeof LEVELS)[number]>("All");
  const list = TEMPLATES.filter((t) => level === "All" || t.level === level);

  return (
    <>
      <PageHeader title="Templates" description="Real, editable workflows. Loading one creates a new project you can change freely." />
      <div className="mb-6 inline-flex rounded-lg border border-line bg-subtle p-0.5" role="tablist">
        {LEVELS.map((l) => (
          <button
            key={l}
            role="tab"
            aria-selected={level === l}
            onClick={() => setLevel(l)}
            className={cn("rounded-md px-3 py-1 text-[13px] font-medium transition-colors", level === l ? "bg-panel shadow-sm" : "text-muted hover:text-fg")}
          >
            {l}
          </button>
        ))}
      </div>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {list.map((t) => (
          <button
            key={t.id}
            onClick={() => router.push(`/builder/${createProject({ templateId: t.id }).id}`)}
            className="group flex flex-col overflow-hidden rounded-xl border border-line bg-panel text-left transition-shadow hover:shadow-pop"
          >
            <div className="dot-grid h-40 border-b border-line bg-canvas">
              <WorkflowThumbnail workflow={t.workflow} className="h-full w-full" />
            </div>
            <div className="flex flex-1 flex-col p-4">
              <div className="flex items-center gap-2">
                <h3 className="text-[14px] font-semibold group-hover:text-accent">{t.name}</h3>
                <Badge tone={t.level === "Advanced" ? "accent" : "neutral"}>{t.level}</Badge>
              </div>
              <p className="mt-1.5 flex-1 text-[13px] leading-snug text-muted">{t.description}</p>
              <div className="mt-3 flex flex-wrap gap-1.5">
                {t.tags.map((tag) => (
                  <Badge key={tag}>{tag}</Badge>
                ))}
              </div>
              <div className="mt-4 flex items-center justify-between text-[12px] text-faint">
                <span>{t.workflow.nodes.length} components</span>
                <span className="inline-flex items-center gap-1 font-medium text-accent opacity-0 transition-opacity group-hover:opacity-100">
                  Use template <ArrowRight className="size-3.5" />
                </span>
              </div>
            </div>
          </button>
        ))}
      </div>
    </>
  );
}
