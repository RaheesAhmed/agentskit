"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import {
  Bot, Workflow as WorkflowIcon, SlidersHorizontal, Cpu, Database, Wrench, Library, GitBranch, Puzzle, Search, X, ChevronDown, ShieldCheck, Sparkles, GripVertical, type LucideIcon,
} from "lucide-react";
import { COMPONENTS } from "@/lib/workflow/registry";
import type { CategoryId, ComponentDef } from "@/lib/workflow/types";
import { ComponentMark } from "../ui/component-mark";
import { cn } from "@/lib/utils";

export const DND_TYPE = "application/x-agentskit-component";

/** Sections in the order people build: agent → model → tools → knowledge → safety → flow. */
const SECTIONS: { id: string; label: string; hint: string; icon: LucideIcon; categories: CategoryId[]; open?: boolean }[] = [
  { id: "agents", label: "AI agents", hint: "The brain: reads the message, thinks and acts", icon: Bot, categories: ["agents"], open: true },
  { id: "models", label: "AI models", hint: "Which AI the agent uses — plug into Model", icon: Cpu, categories: ["models"] },
  { id: "tools", label: "Tools & apps", hint: "Things the agent can do: search, email, APIs, MCP", icon: Wrench, categories: ["tools", "mcp"] },
  { id: "knowledge", label: "Knowledge", hint: "Answer from your documents and websites", icon: Library, categories: ["rag"] },
  { id: "memory", label: "Memory", hint: "Remember the conversation and the user", icon: Database, categories: ["memory"] },
  { id: "guardrails", label: "Guardrails & safety", hint: "Block unsafe input, leaks and off-policy answers", icon: ShieldCheck, categories: ["guardrails"], open: true },
  { id: "logic", label: "Logic & flow", hint: "Branches, loops, approvals and parallel steps", icon: GitBranch, categories: ["logic"] },
  { id: "behavior", label: "Behavior controls", hint: "Limits, retries, fallbacks, approvals for tools", icon: SlidersHorizontal, categories: ["middleware"] },
  { id: "graph", label: "Build your own (LangGraph)", hint: "Custom agents from building blocks", icon: WorkflowIcon, categories: ["graph"] },
  { id: "skills", label: "Skills & plugins", hint: "Reusable know-how and packages", icon: Puzzle, categories: ["skills"] },
];

/** A few starting points for people who have never built an agent. */
const STARTERS = ["agent.basic", "prebuilt.tavily_search", "rag.pipeline", "guardrail.injection"];

const VISIBLE = COMPONENTS.filter((c) => !c.hidden);
const OPEN_KEY = "agentskit:library:open";

function loadOpen(): Record<string, boolean> {
  try {
    return JSON.parse(localStorage.getItem(OPEN_KEY) ?? "null") ?? Object.fromEntries(SECTIONS.map((s) => [s.id, !!s.open]));
  } catch {
    return Object.fromEntries(SECTIONS.map((s) => [s.id, !!s.open]));
  }
}

/** The step library: one searchable panel with every component, grouped in plain language. */
export function ComponentLibrary({ onAdd, open, onOpenChange }: { onAdd: (type: string) => void; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [q, setQ] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>(() => Object.fromEntries(SECTIONS.map((s) => [s.id, !!s.open])));
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Restore which sections were open (after hydration, so server and client match).
    const stored = loadOpen();
    queueMicrotask(() => setExpanded(stored));
  }, []);
  const toggle = (id: string) =>
    setExpanded((prev) => {
      const next = { ...prev, [id]: !prev[id] };
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      } catch {}
      return next;
    });

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        onOpenChange(true);
        requestAnimationFrame(() => searchRef.current?.focus());
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onOpenChange]);

  const needle = q.trim().toLowerCase();
  const results = useMemo(() => {
    if (!needle) return [];
    const words = needle.split(/\s+/);
    return VISIBLE.map((d) => {
      const hay = `${d.label} ${d.description} ${d.usage} ${d.type} ${d.group ?? ""}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return null;
      return { d, score: d.label.toLowerCase().startsWith(needle) ? 3 : d.label.toLowerCase().includes(needle) ? 2 : 1 };
    })
      .filter((x): x is { d: ComponentDef; score: number } => !!x)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.d);
  }, [needle]);

  const starters = STARTERS.map((t) => VISIBLE.find((d) => d.type === t)).filter((d): d is ComponentDef => !!d);

  if (!open) return null;
  return (
    <div className="animate-in flex h-full w-[300px] flex-col border-r border-line bg-panel max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:z-30 max-lg:shadow-pop">
      <div className="space-y-2.5 border-b border-line px-3 pt-3 pb-3">
        <div className="flex items-center justify-between">
          <div>
            <div className="text-[14px] font-semibold tracking-tight">Add steps</div>
            <div className="text-[11.5px] text-faint">Drag onto the canvas, or click to add</div>
          </div>
          <button onClick={() => onOpenChange(false)} className="grid size-7 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg" aria-label="Close step library" title="Close">
            <X className="size-4" />
          </button>
        </div>
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-faint" />
          <input
            ref={searchRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQ("");
              if (e.key === "Enter" && results[0]) onAdd(results[0].type);
            }}
            placeholder="Search — e.g. email, PDF, Slack, safety"
            aria-label="Search steps"
            className="h-10 w-full rounded-xl border border-line bg-subtle pr-14 pl-9 text-[13px] placeholder:text-faint focus:border-accent focus:bg-panel focus:outline-none"
          />
          {q ? (
            <button onClick={() => setQ("")} className="absolute top-1/2 right-2.5 -translate-y-1/2 text-faint hover:text-fg" aria-label="Clear search">
              <X className="size-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 rounded-md border border-line px-1.5 text-[10.5px] text-faint">⌘K</kbd>
          )}
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto px-2 py-2">
        {needle ? (
          <>
            <div className="px-2 pt-1 pb-2 text-[11.5px] text-faint">
              {results.length} result{results.length === 1 ? "" : "s"}
              {results.length > 0 && " · Enter adds the first"}
            </div>
            {results.length === 0 && <p className="px-3 py-10 text-center text-[12.5px] text-muted">Nothing matches “{q}”. Try a simpler word like “search” or “email”.</p>}
            {results.map((d) => (
              <Item key={d.type} d={d} onAdd={onAdd} />
            ))}
          </>
        ) : (
          <>
            <div className="mb-2 rounded-xl border border-line bg-subtle/60 p-2">
              <div className="flex items-center gap-1.5 px-1 pb-1.5 text-[11.5px] font-medium text-muted">
                <Sparkles className="size-3.5 text-accent" /> Popular starting points
              </div>
              <div className="grid grid-cols-2 gap-1.5">
                {starters.map((d) => (
                  <button
                    key={d.type}
                    draggable
                    onDragStart={(e) => {
                      e.dataTransfer.setData(DND_TYPE, d.type);
                      e.dataTransfer.effectAllowed = "move";
                    }}
                    onClick={() => onAdd(d.type)}
                    title={d.description}
                    className="press flex cursor-grab flex-col items-start gap-1.5 rounded-lg border border-line bg-panel p-2 text-left transition-colors hover:border-line-strong hover:bg-hover active:cursor-grabbing"
                  >
                    <ComponentMark def={d} size="sm" />
                    <span className="line-clamp-1 text-[12px] font-medium">{d.label}</span>
                  </button>
                ))}
              </div>
            </div>
            {SECTIONS.map((s) => {
              const list = VISIBLE.filter((d) => s.categories.includes(d.category));
              if (!list.length) return null;
              const isOpen = !!expanded[s.id];
              const groups = new Map<string, ComponentDef[]>();
              for (const d of list) groups.set(d.group ?? "", [...(groups.get(d.group ?? "") ?? []), d]);
              return (
                <section key={s.id} className="mb-0.5">
                  <button onClick={() => toggle(s.id)} aria-expanded={isOpen} className="group flex w-full items-center gap-2.5 rounded-lg px-2 py-2 text-left hover:bg-hover">
                    <span className={cn("grid size-7 shrink-0 place-items-center rounded-lg border border-line transition-colors", isOpen ? "bg-accent-soft text-accent" : "bg-subtle text-muted")}>
                      <s.icon className="size-3.5" />
                    </span>
                    <span className="min-w-0 flex-1">
                      <span className="flex items-center gap-1.5 text-[13px] font-semibold">
                        {s.label} <span className="text-[11px] font-normal text-faint">{list.length}</span>
                      </span>
                      <span className="block truncate text-[11.5px] text-faint">{s.hint}</span>
                    </span>
                    <ChevronDown className={cn("size-4 shrink-0 text-faint transition-transform", isOpen && "rotate-180")} />
                  </button>
                  {isOpen && (
                    <div className="animate-in pb-2 pl-2">
                      {[...groups.entries()].map(([group, items]) => (
                        <div key={group || "_"}>
                          {group && groups.size > 1 && <div className="px-2 pt-2 pb-1 text-[10.5px] font-semibold tracking-wider text-faint uppercase">{group}</div>}
                          {items.map((d) => (
                            <Item key={d.type} d={d} onAdd={onAdd} />
                          ))}
                        </div>
                      ))}
                    </div>
                  )}
                </section>
              );
            })}
          </>
        )}
      </div>
    </div>
  );
}

function Item({ d, onAdd }: { d: ComponentDef; onAdd: (type: string) => void }) {
  return (
    <button
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DND_TYPE, d.type);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => onAdd(d.type)}
      title={`${d.description}\n\n${d.usage}`}
      className={cn("press group flex w-full cursor-grab items-center gap-2.5 rounded-lg px-2 py-1.5 text-left hover:bg-hover active:cursor-grabbing", d.availability === "planned" && "opacity-55")}
    >
      <ComponentMark def={d} size="sm" />
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-1.5">
          <span className="truncate text-[12.5px] font-medium">{d.label}</span>
          {d.availability !== "ready" && (
            <span className="shrink-0 rounded px-1 text-[10px] font-medium text-faint ring-1 ring-line" title={d.availabilityNote}>
              {d.availability === "planned" ? "soon" : "export"}
            </span>
          )}
        </span>
        <span className="block truncate text-[11px] text-faint">{d.description}</span>
      </span>
      <GripVertical className="size-3.5 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" />
    </button>
  );
}
