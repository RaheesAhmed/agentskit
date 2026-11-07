"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Bot, Workflow as WorkflowIcon, SlidersHorizontal, Cpu, Database, Wrench, Server, Library, GitBranch, Puzzle, Search, X, ChevronsLeft, type LucideIcon } from "lucide-react";
import { CATEGORIES, COMPONENTS } from "@/lib/workflow/registry";
import type { CategoryId, ComponentDef } from "@/lib/workflow/types";
import { NodeIcon } from "../ui/node-icon";
import { cn } from "@/lib/utils";

export const DND_TYPE = "application/x-agentskit-component";

const CATEGORY_ICONS: Record<CategoryId, LucideIcon> = {
  agents: Bot,
  graph: WorkflowIcon,
  middleware: SlidersHorizontal,
  models: Cpu,
  memory: Database,
  tools: Wrench,
  mcp: Server,
  rag: Library,
  logic: GitBranch,
  skills: Puzzle,
};

const VISIBLE = COMPONENTS.filter((c) => !c.hidden);

/**
 * Component library: a slim icon rail (always visible) plus a panel that
 * shows one category at a time, or search results across all of them.
 */
export function ComponentLibrary({ onAdd, open, onOpenChange }: { onAdd: (type: string) => void; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [category, setCategory] = useState<CategoryId>("agents");
  const [q, setQ] = useState("");
  const [hover, setHover] = useState<ComponentDef | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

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
  const items = useMemo(() => {
    if (needle) return VISIBLE.filter((d) => `${d.label} ${d.description} ${d.type} ${d.group ?? ""}`.toLowerCase().includes(needle));
    return VISIBLE.filter((d) => d.category === category);
  }, [needle, category]);

  const groups = useMemo(() => {
    const map = new Map<string, ComponentDef[]>();
    for (const d of items) {
      const key = needle ? (CATEGORIES.find((c) => c.id === d.category)?.label ?? "") : (d.group ?? "");
      map.set(key, [...(map.get(key) ?? []), d]);
    }
    return [...map.entries()];
  }, [items, needle]);

  const cat = CATEGORIES.find((c) => c.id === category)!;

  return (
    <div className="flex h-full">
      {/* Rail */}
      <nav className="flex w-14 shrink-0 flex-col items-center gap-1 border-r border-line bg-panel py-2" aria-label="Component categories">
        <RailButton
          label="Search components (⌘K)"
          active={open && !!needle}
          onClick={() => {
            onOpenChange(true);
            requestAnimationFrame(() => searchRef.current?.focus());
          }}
        >
          <Search />
        </RailButton>
        <div className="my-1 h-px w-6 bg-line" />
        {CATEGORIES.map((c) => {
          const Icon = CATEGORY_ICONS[c.id];
          const active = open && !needle && category === c.id;
          return (
            <RailButton
              key={c.id}
              label={c.label}
              active={active}
              color={c.color}
              onClick={() => {
                setQ("");
                if (active) onOpenChange(false);
                else {
                  setCategory(c.id);
                  onOpenChange(true);
                }
              }}
            >
              <Icon />
            </RailButton>
          );
        })}
      </nav>

      {/* Panel */}
      {open && (
        <div className="animate-in flex w-[248px] flex-col border-r border-line bg-panel max-lg:absolute max-lg:inset-y-0 max-lg:left-14 max-lg:shadow-pop">
          <div className="border-b border-line p-2.5">
            <div className="flex items-center justify-between px-1 pb-2">
              <span className="text-[13px] font-semibold">{needle ? "Search" : cat.label}</span>
              <button onClick={() => onOpenChange(false)} className="text-faint hover:text-fg" aria-label="Collapse library" title="Collapse">
                <ChevronsLeft className="size-4" />
              </button>
            </div>
            <div className="relative">
              <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
              <input
                ref={searchRef}
                value={q}
                onChange={(e) => setQ(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") setQ("");
                  if (e.key === "Enter" && items[0]) onAdd(items[0].type);
                }}
                placeholder={`Search ${VISIBLE.length} components…`}
                aria-label="Search components"
                className="h-8 w-full rounded-lg border border-line bg-subtle pr-7 pl-8 text-[13px] placeholder:text-faint focus:border-accent focus:bg-panel focus:outline-none"
              />
              {q && (
                <button onClick={() => setQ("")} className="absolute top-1/2 right-2 -translate-y-1/2 text-faint hover:text-fg" aria-label="Clear search">
                  <X className="size-3.5" />
                </button>
              )}
            </div>
            {!needle && <p className="mt-2 px-1 text-[11.5px] leading-snug text-faint">{cat.description}. Drag onto the canvas or click to add.</p>}
          </div>

          <div className="flex-1 overflow-y-auto p-1.5">
            {items.length === 0 && <p className="px-3 py-8 text-center text-[12px] text-muted">No components match “{q}”.</p>}
            {groups.map(([group, list]) => (
              <div key={group || "_"} className="mb-1.5">
                {group && <div className="px-2 pt-2 pb-1 text-[10.5px] font-semibold tracking-wide text-faint uppercase">{group}</div>}
                {list.map((d) => {
                  const color = CATEGORIES.find((c) => c.id === d.category)?.color;
                  return (
                    <button
                      key={d.type}
                      draggable
                      onDragStart={(e) => {
                        e.dataTransfer.setData(DND_TYPE, d.type);
                        e.dataTransfer.effectAllowed = "move";
                      }}
                      onClick={() => onAdd(d.type)}
                      onMouseEnter={() => setHover(d)}
                      onMouseLeave={() => setHover((h) => (h === d ? null : h))}
                      onFocus={() => setHover(d)}
                      onBlur={() => setHover(null)}
                      className={cn(
                        "flex w-full cursor-grab items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover active:cursor-grabbing",
                        d.availability === "planned" && "opacity-55",
                      )}
                    >
                      <span className="grid size-7 shrink-0 place-items-center rounded-md border border-line bg-subtle" style={{ color }}>
                        <NodeIcon name={d.icon} className="size-3.5" />
                      </span>
                      <span className="min-w-0 flex-1 truncate text-[12.5px] font-medium">{d.label}</span>
                      {d.availability !== "ready" && (
                        <span className="shrink-0 rounded px-1 text-[9px] font-semibold tracking-wide text-faint uppercase ring-1 ring-line">{d.availability === "planned" ? "soon" : "export"}</span>
                      )}
                    </button>
                  );
                })}
              </div>
            ))}
          </div>

          <div className="min-h-[96px] border-t border-line bg-subtle p-3">
            {hover ? (
              <div className="animate-in">
                <div className="text-[12px] font-semibold">{hover.label}</div>
                <p className="mt-1 line-clamp-3 text-[11.5px] leading-relaxed text-muted">{hover.description}</p>
                <p className="mt-1 line-clamp-2 text-[11px] leading-relaxed text-faint">{hover.usage}</p>
              </div>
            ) : (
              <p className="text-[11.5px] leading-relaxed text-faint">Hover a component to see what it does. Tip: press ⌘K to search, Enter to add the first result.</p>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

function RailButton({ children, label, active, onClick, color }: { children: React.ReactNode; label: string; active: boolean; onClick: () => void; color?: string }) {
  return (
    <button
      onClick={onClick}
      aria-label={label}
      aria-pressed={active}
      className={cn(
        "group relative grid size-10 place-items-center rounded-xl transition-colors [&_svg]:size-[18px]",
        active ? "bg-hover text-fg" : "text-muted hover:bg-hover/70 hover:text-fg",
      )}
      style={active && color ? { color } : undefined}
    >
      {active && <span className="absolute top-2 bottom-2 -left-2 w-[3px] rounded-r bg-current" />}
      {children}
      <span className="pointer-events-none absolute left-full z-50 ml-2 rounded-md bg-fg px-2 py-1 text-[11.5px] font-medium whitespace-nowrap text-bg opacity-0 shadow-pop transition-opacity group-hover:opacity-100">
        {label}
      </span>
    </button>
  );
}
