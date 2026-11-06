"use client";

import { createLocalStore } from "./local";
import { uid } from "../utils";

export type ActivityType =
  | "project.created"
  | "project.edited"
  | "project.renamed"
  | "project.duplicated"
  | "project.deleted"
  | "component.added"
  | "component.removed"
  | "workflow.changed"
  | "agent.tested"
  | "code.exported";

export interface Activity {
  id: string;
  type: ActivityType;
  at: number;
  projectId?: string;
  projectName?: string;
  detail: string;
  status?: "success" | "error" | "info";
}

const MAX = 500;
const historyStore = createLocalStore<Activity[]>("agentskit:history", []);

export const useHistory = historyStore.useValue;

export function logActivity(a: Omit<Activity, "id" | "at">) {
  historyStore.update((list) => {
    // Collapse bursts of "edited" events for the same project into one entry.
    const last = list[0];
    if (
      last &&
      (a.type === "project.edited" || a.type === "workflow.changed") &&
      last.type === a.type &&
      last.projectId === a.projectId &&
      Date.now() - last.at < 60_000
    ) {
      return [{ ...last, at: Date.now(), detail: a.detail }, ...list.slice(1)];
    }
    return [{ ...a, id: uid(), at: Date.now() }, ...list].slice(0, MAX);
  });
}

export function clearHistory() {
  historyStore.reset();
}

export function getHistory() {
  return historyStore.get();
}

export function replaceHistory(list: Activity[]) {
  historyStore.set(list);
}

export const ACTIVITY_LABELS: Record<ActivityType, string> = {
  "project.created": "Created",
  "project.edited": "Edited",
  "project.renamed": "Renamed",
  "project.duplicated": "Duplicated",
  "project.deleted": "Deleted",
  "component.added": "Component added",
  "component.removed": "Component removed",
  "workflow.changed": "Workflow changed",
  "agent.tested": "Test run",
  "code.exported": "Code exported",
};
