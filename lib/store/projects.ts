"use client";

import { createLocalStore } from "./local";
import { logActivity } from "./history";
import { uid } from "../utils";
import type { Project, Workflow } from "../workflow/types";
import { getTemplate } from "../templates";
import { migrateWorkflow } from "../workflow/migrate";

const store = createLocalStore<Project[]>("agentskit:projects", []);

export const useProjects = store.useValue;

export function getProjects() {
  return store.get();
}

export function getProject(id: string) {
  const p = store.get().find((x) => x.id === id);
  if (!p) return undefined;
  const workflow = migrateWorkflow(p.workflow);
  return workflow === p.workflow ? p : { ...p, workflow };
}

export function useProject(id: string) {
  return useProjects().find((p) => p.id === id);
}

function blankWorkflow(): Workflow {
  return {
    nodes: [
      { id: "input", type: "logic.input", position: { x: 0, y: 120 }, data: { label: "Input", config: { sample: "Hello! What can you do?" } } },
      { id: "output", type: "logic.output", position: { x: 640, y: 120 }, data: { label: "Output", config: { format: "text" } } },
    ],
    edges: [],
  };
}

export function createProject(opts: { name?: string; description?: string; templateId?: string } = {}) {
  const tpl = opts.templateId ? getTemplate(opts.templateId) : undefined;
  const now = Date.now();
  const project: Project = {
    id: uid(),
    name: opts.name || tpl?.name || "Untitled agent",
    description: opts.description ?? tpl?.description ?? "",
    createdAt: now,
    updatedAt: now,
    templateId: tpl?.id,
    workflow: tpl ? structuredClone(tpl.workflow) : blankWorkflow(),
  };
  store.update((list) => [project, ...list]);
  logActivity({
    type: "project.created",
    projectId: project.id,
    projectName: project.name,
    detail: tpl ? `Created from template “${tpl.name}”` : "Created a blank agent",
    status: "success",
  });
  return project;
}

export function saveProject(id: string, patch: Partial<Omit<Project, "id" | "createdAt">>) {
  store.update((list) => list.map((p) => (p.id === id ? { ...p, ...patch, updatedAt: Date.now() } : p)));
}

export function renameProject(id: string, name: string) {
  const prev = getProject(id);
  if (!prev || !name.trim() || prev.name === name) return;
  saveProject(id, { name: name.trim() });
  logActivity({ type: "project.renamed", projectId: id, projectName: name, detail: `Renamed from “${prev.name}”`, status: "info" });
}

export function duplicateProject(id: string) {
  const src = getProject(id);
  if (!src) return;
  const now = Date.now();
  const copy: Project = { ...structuredClone(src), id: uid(), name: `${src.name} (copy)`, createdAt: now, updatedAt: now };
  store.update((list) => [copy, ...list]);
  logActivity({ type: "project.duplicated", projectId: copy.id, projectName: copy.name, detail: `Duplicated from “${src.name}”`, status: "success" });
  return copy;
}

export function deleteProject(id: string) {
  const src = getProject(id);
  store.update((list) => list.filter((p) => p.id !== id));
  if (src) logActivity({ type: "project.deleted", projectId: id, projectName: src.name, detail: "Project deleted", status: "error" });
}

export function importProjects(list: Project[]) {
  const existing = new Set(store.get().map((p) => p.id));
  const fresh = list.filter((p) => p && p.id && p.workflow && !existing.has(p.id));
  store.update((cur) => [...fresh, ...cur]);
  return fresh.length;
}

export function clearProjects() {
  store.reset();
}
