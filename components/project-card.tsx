"use client";

import Link from "next/link";
import { useState } from "react";
import { Copy, MoreHorizontal, Pencil, Trash2, ExternalLink, Boxes, Cpu } from "lucide-react";
import type { Project } from "@/lib/workflow/types";
import { deleteProject, duplicateProject, renameProject } from "@/lib/store/projects";
import { cn, timeAgo } from "@/lib/utils";
import { Menu } from "./ui/menu";
import { Button } from "./ui/button";
import { ConfirmDialog, Dialog } from "./ui/dialog";
import { Input } from "./ui/field";
import { toast } from "./ui/toast";
import { WorkflowThumbnail } from "./workflow-thumbnail";
import { useRouter } from "next/navigation";
import { useSettings } from "@/lib/store/settings";

export function ProjectCard({ project }: { project: Project }) {
  const router = useRouter();
  const [renaming, setRenaming] = useState(false);
  const [confirm, setConfirm] = useState(false);
  const [name, setName] = useState(project.name);
  const components = project.workflow.nodes.length;
  const { confirmDelete } = useSettings();

  const kind = agentKind(project);
  const model = project.workflow.nodes.find((n) => n.type.startsWith("model."));
  const modelName = model ? String(model.data.config.model || model.data.label) : null;

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-xl border border-line bg-panel transition-colors hover:border-line-strong focus-within:border-line-strong">
      {/* The whole card opens the builder; the menu sits above this link. */}
      <Link href={`/builder/${project.id}`} className="absolute inset-0 z-0 rounded-xl focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-accent" aria-label={`Open ${project.name}`} />
      <div className="dot-grid pointer-events-none h-28 border-b border-line bg-canvas">
        <WorkflowThumbnail workflow={project.workflow} className="h-full w-full" />
      </div>
      <div className="pointer-events-none flex flex-1 flex-col px-4 pt-3.5 pb-4">
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <h3 className="truncate text-[15px] leading-snug font-semibold tracking-[-0.01em]">{project.name}</h3>
            <p className="mt-0.5 text-[12px] text-faint">{kind}</p>
          </div>
          <div className="pointer-events-auto relative z-10 -mt-1 -mr-1.5 opacity-0 transition-opacity group-focus-within:opacity-100 group-hover:opacity-100 max-md:opacity-100">
            <Menu
              trigger={(p) => (
                <Button variant="ghost" size="icon-sm" aria-label={`Actions for ${project.name}`} {...p}>
                  <MoreHorizontal />
                </Button>
              )}
              items={[
                { label: "Open", icon: <ExternalLink />, onSelect: () => router.push(`/builder/${project.id}`) },
                { label: "Rename", icon: <Pencil />, onSelect: () => (setName(project.name), setRenaming(true)) },
                {
                  label: "Duplicate",
                  icon: <Copy />,
                  onSelect: () => {
                    duplicateProject(project.id);
                    toast("Agent duplicated");
                  },
                },
                "sep",
                {
                  label: "Delete",
                  icon: <Trash2 />,
                  danger: true,
                  onSelect: () => {
                    if (confirmDelete) return setConfirm(true);
                    deleteProject(project.id);
                    toast("Agent deleted", { tone: "info" });
                  },
                },
              ]}
            />
          </div>
        </div>
        <p className={cn("mt-2.5 line-clamp-2 min-h-[2.6em] text-[13px] leading-snug", project.description ? "text-muted" : "text-faint")}>{project.description || "No description yet"}</p>
        <div className="mt-3.5 flex items-center gap-4 text-[12px] text-faint">
          <span className="inline-flex items-center gap-1.5">
            <Boxes className="size-3.5" /> {components}
          </span>
          {modelName && (
            <span className="inline-flex min-w-0 items-center gap-1.5">
              <Cpu className="size-3.5 shrink-0" /> <span className="truncate">{modelName}</span>
            </span>
          )}
          <span className="ml-auto shrink-0" suppressHydrationWarning>
            {timeAgo(project.updatedAt)}
          </span>
        </div>
      </div>

      <Dialog
        open={renaming}
        onClose={() => setRenaming(false)}
        title="Rename agent"
        footer={
          <>
            <Button variant="ghost" onClick={() => setRenaming(false)}>
              Cancel
            </Button>
            <Button
              variant="primary"
              onClick={() => {
                renameProject(project.id, name);
                setRenaming(false);
              }}
            >
              Save
            </Button>
          </>
        }
      >
        <form
          onSubmit={(e) => {
            e.preventDefault();
            renameProject(project.id, name);
            setRenaming(false);
          }}
        >
          <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Agent name" />
        </form>
      </Dialog>
      <ConfirmDialog
        open={confirm}
        onClose={() => setConfirm(false)}
        onConfirm={() => {
          deleteProject(project.id);
          toast("Project deleted", { tone: "info" });
        }}
        title={`Delete “${project.name}”?`}
        description="This removes the agent from this browser. It can't be undone."
      />
    </div>
  );
}

/** What kind of agent a project builds, in plain words. */
export function agentKind(p: Project) {
  const types = p.workflow.nodes.map((n) => n.type);
  if (types.includes("agent.deep")) return "Deep agent";
  if (types.some((t) => t.startsWith("graph."))) return "Custom LangGraph agent";
  const agents = types.filter((t) => t.startsWith("agent.") && t !== "agent.sub").length;
  if (agents > 1 || types.includes("agent.multi") || types.includes("agent.supervisor")) return "Multi-agent workflow";
  if (agents === 1) return "Agent";
  return "Empty canvas";
}

export function ProjectCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <div className="h-28 animate-pulse bg-subtle" />
      <div className="space-y-2 p-4">
        <div className="h-4 w-1/2 animate-pulse rounded bg-subtle" />
        <div className="h-3 w-3/4 animate-pulse rounded bg-subtle" />
      </div>
    </div>
  );
}
