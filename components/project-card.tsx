"use client";

import Link from "next/link";
import { useState } from "react";
import { Copy, MoreHorizontal, Pencil, Trash2, ExternalLink, Boxes } from "lucide-react";
import type { Project } from "@/lib/workflow/types";
import { deleteProject, duplicateProject, renameProject } from "@/lib/store/projects";
import { timeAgo } from "@/lib/utils";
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

  return (
    <div className="group relative flex flex-col overflow-hidden rounded-xl border border-line bg-panel transition-shadow hover:shadow-pop">
      <Link href={`/builder/${project.id}`} className="dot-grid block h-32 border-b border-line bg-canvas" aria-label={`Open ${project.name}`}>
        <WorkflowThumbnail workflow={project.workflow} className="h-full w-full" />
      </Link>
      <div className="flex flex-1 flex-col p-4">
        <div className="flex items-start justify-between gap-2">
          <Link href={`/builder/${project.id}`} className="min-w-0">
            <h3 className="truncate text-[14px] font-semibold hover:text-accent">{project.name}</h3>
          </Link>
          <Menu
            trigger={(p) => (
              <Button variant="ghost" size="icon-sm" aria-label="Project actions" {...p}>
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
                  toast("Project duplicated");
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
                  toast("Project deleted", { tone: "info" });
                },
              },
            ]}
          />
        </div>
        <p className="mt-1 line-clamp-2 min-h-[2.5em] text-[13px] leading-snug text-muted">{project.description || "No description"}</p>
        <div className="mt-3 flex items-center gap-3 text-[12px] text-faint">
          <span className="inline-flex items-center gap-1">
            <Boxes className="size-3.5" /> {components} component{components === 1 ? "" : "s"}
          </span>
          <span>·</span>
          <span suppressHydrationWarning>Edited {timeAgo(project.updatedAt)}</span>
        </div>
      </div>

      <Dialog
        open={renaming}
        onClose={() => setRenaming(false)}
        title="Rename project"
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
          <Input value={name} onChange={(e) => setName(e.target.value)} aria-label="Project name" />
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
        description="This removes the project from this browser. It can't be undone."
      />
    </div>
  );
}

export function ProjectCardSkeleton() {
  return (
    <div className="overflow-hidden rounded-xl border border-line bg-panel">
      <div className="h-32 animate-pulse bg-subtle" />
      <div className="space-y-2 p-4">
        <div className="h-4 w-1/2 animate-pulse rounded bg-subtle" />
        <div className="h-3 w-3/4 animate-pulse rounded bg-subtle" />
      </div>
    </div>
  );
}
