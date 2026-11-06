"use client";

import Link from "next/link";
import { useMemo, useState } from "react";
import { Search, Trash2, Plus, Pencil, Copy, FlaskConical, Code2, Boxes, GitCommitHorizontal, Minus, Type } from "lucide-react";
import { PageHeader } from "../app-shell";
import { Button } from "../ui/button";
import { Input, Select } from "../ui/field";
import { ConfirmDialog } from "../ui/dialog";
import { ACTIVITY_LABELS, clearHistory, useHistory, type Activity, type ActivityType } from "@/lib/store/history";
import { useProjects } from "@/lib/store/projects";
import { useHydrated } from "@/lib/store/local";
import { cn, formatDateTime, timeAgo } from "@/lib/utils";

const ICONS: Record<ActivityType, typeof Plus> = {
  "project.created": Plus,
  "project.edited": Pencil,
  "project.renamed": Type,
  "project.duplicated": Copy,
  "project.deleted": Trash2,
  "component.added": Boxes,
  "component.removed": Minus,
  "workflow.changed": GitCommitHorizontal,
  "agent.tested": FlaskConical,
  "code.exported": Code2,
};

export function ActivityItem({ activity, compact }: { activity: Activity; compact?: boolean }) {
  const projects = useProjects();
  const exists = activity.projectId && projects.some((p) => p.id === activity.projectId);
  const Icon = ICONS[activity.type] ?? GitCommitHorizontal;
  const tone = activity.status === "error" ? "text-err bg-err/10" : activity.status === "success" ? "text-ok bg-ok/10" : "text-muted bg-subtle";
  return (
    <div className={cn("flex items-start gap-3 rounded-lg px-2.5", compact ? "py-2" : "py-3")}>
      <div className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-lg [&_svg]:size-3.5", tone)}>
        <Icon />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[13px] leading-snug">
          <span className="font-medium">{ACTIVITY_LABELS[activity.type]}</span>
          {activity.projectName && (
            <>
              {" · "}
              {exists ? (
                <Link href={`/builder/${activity.projectId}`} className="font-medium text-accent hover:underline">
                  {activity.projectName}
                </Link>
              ) : (
                <span className="text-muted">{activity.projectName}</span>
              )}
            </>
          )}
        </p>
        <p className="truncate text-[12px] text-muted">{activity.detail}</p>
      </div>
      <time className="shrink-0 text-[11px] text-faint" title={formatDateTime(activity.at)} suppressHydrationWarning>
        {compact ? timeAgo(activity.at) : formatDateTime(activity.at)}
      </time>
    </div>
  );
}

function dayLabel(ts: number) {
  const d = new Date(ts);
  const today = new Date();
  const yesterday = new Date(Date.now() - 86_400_000);
  if (d.toDateString() === today.toDateString()) return "Today";
  if (d.toDateString() === yesterday.toDateString()) return "Yesterday";
  return d.toLocaleDateString(undefined, { weekday: "long", month: "short", day: "numeric" });
}

export function HistoryView() {
  const hydrated = useHydrated();
  const history = useHistory();
  const projects = useProjects();
  const [q, setQ] = useState("");
  const [type, setType] = useState("all");
  const [project, setProject] = useState("all");
  const [confirm, setConfirm] = useState(false);

  const projectNames = useMemo(() => {
    const m = new Map<string, string>();
    for (const h of history) if (h.projectId && h.projectName && !m.has(h.projectId)) m.set(h.projectId, h.projectName);
    for (const p of projects) m.set(p.id, p.name);
    return [...m.entries()];
  }, [history, projects]);

  const filtered = history.filter((h) => {
    if (type !== "all" && !h.type.startsWith(type)) return false;
    if (project !== "all" && h.projectId !== project) return false;
    const needle = q.trim().toLowerCase();
    return !needle || `${h.detail} ${h.projectName} ${ACTIVITY_LABELS[h.type]}`.toLowerCase().includes(needle);
  });

  const groups: { day: string; items: Activity[] }[] = [];
  for (const a of filtered) {
    const day = dayLabel(a.at);
    const g = groups.at(-1);
    if (g?.day === day) g.items.push(a);
    else groups.push({ day, items: [a] });
  }

  return (
    <>
      <PageHeader
        title="History"
        description="A local timeline of everything you've done in AgentsKit."
        actions={
          history.length > 0 && (
            <Button variant="outline" onClick={() => setConfirm(true)}>
              <Trash2 /> Clear history
            </Button>
          )
        }
      />
      <div className="mb-6 flex flex-wrap gap-2">
        <div className="relative min-w-[220px] flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
          <Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search activity…" className="pl-9" aria-label="Search activity" />
        </div>
        <Select value={type} onChange={(e) => setType(e.target.value)} className="w-auto min-w-[160px]" aria-label="Activity type">
          <option value="all">All activity</option>
          <option value="project">Projects</option>
          <option value="component">Components</option>
          <option value="workflow">Workflow changes</option>
          <option value="agent">Test runs</option>
          <option value="code">Exports</option>
        </Select>
        <Select value={project} onChange={(e) => setProject(e.target.value)} className="w-auto min-w-[160px]" aria-label="Project">
          <option value="all">All projects</option>
          {projectNames.map(([id, name]) => (
            <option key={id} value={id}>
              {name}
            </option>
          ))}
        </Select>
      </div>

      {!hydrated ? (
        <div className="h-40 animate-pulse rounded-xl bg-subtle" />
      ) : groups.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong px-6 py-16 text-center">
          <p className="text-[15px] font-semibold">{history.length ? "Nothing matches these filters" : "No activity yet"}</p>
          <p className="mt-1 text-[13px] text-muted">Creating projects, editing workflows, running tests and exporting code all show up here.</p>
        </div>
      ) : (
        <div className="space-y-8">
          {groups.map((g) => (
            <section key={g.day}>
              <h2 className="mb-2 text-[12px] font-semibold tracking-wide text-faint uppercase">{g.day}</h2>
              <div className="relative rounded-xl border border-line bg-panel p-2">
                {g.items.map((a) => (
                  <ActivityItem key={a.id} activity={a} />
                ))}
              </div>
            </section>
          ))}
        </div>
      )}
      <ConfirmDialog open={confirm} onClose={() => setConfirm(false)} onConfirm={clearHistory} title="Clear all history?" description="Your projects are not affected." confirmLabel="Clear history" />
    </>
  );
}
