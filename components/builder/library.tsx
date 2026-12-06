"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { Search, X, ChevronRight } from "lucide-react";
import { COMPONENTS } from "@/lib/workflow/registry";
import { RECIPES } from "@/lib/builder/recipes";
import type { CategoryId, ComponentDef } from "@/lib/workflow/types";
import { ComponentMark } from "../ui/component-mark";
import { cn } from "@/lib/utils";

export const DND_TYPE = "application/x-agentskit-component";

/** Sections, named as in the LangChain / LangGraph docs. */
const SECTIONS: { id: string; label: string; categories: CategoryId[]; open?: boolean }[] = [
  { id: "agents", label: "Agents", categories: ["agents"], open: true },
  { id: "models", label: "Chat Models", categories: ["models"] },
  { id: "tools", label: "Tools", categories: ["tools"] },
  { id: "mcp", label: "MCP", categories: ["mcp"] },
  { id: "rag", label: "Retrieval", categories: ["rag"] },
  { id: "memory", label: "Memory", categories: ["memory"] },
  { id: "graph", label: "LangGraph", categories: ["graph"] },
  { id: "logic", label: "Control Flow", categories: ["logic"] },
  { id: "guardrails", label: "Guardrails", categories: ["guardrails"] },
  { id: "middleware", label: "Middleware", categories: ["middleware"] },
  { id: "skills", label: "Skills", categories: ["skills"] },
];

const VISIBLE = COMPONENTS.filter((c) => !c.hidden);
const OPEN_KEY = "agentskit:library:sections";
const defaults = () => Object.fromEntries(SECTIONS.map((s) => [s.id, !!s.open]));

/** The component library: one searchable list of every component, grouped by section. */
export function ComponentLibrary({ onAdd, onRecipe, open, onOpenChange }: { onAdd: (type: string) => void; onRecipe?: (id: string) => void; open: boolean; onOpenChange: (open: boolean) => void }) {
  const [q, setQ] = useState("");
  const [expanded, setExpanded] = useState<Record<string, boolean>>(defaults);
  const [hover, setHover] = useState<ComponentDef | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    // Restore which sections were open, after hydration so server and client match.
    let stored: Record<string, boolean> | null = null;
    try {
      stored = JSON.parse(localStorage.getItem(OPEN_KEY) ?? "null");
    } catch {}
    if (stored) queueMicrotask(() => setExpanded({ ...defaults(), ...stored }));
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
      const label = d.label.toLowerCase();
      const hay = `${label} ${d.description} ${d.type} ${d.group ?? ""}`.toLowerCase();
      if (!words.every((w) => hay.includes(w))) return null;
      return { d, score: label.startsWith(needle) ? 3 : label.includes(needle) ? 2 : 1 };
    })
      .filter((x): x is { d: ComponentDef; score: number } => !!x)
      .sort((a, b) => b.score - a.score)
      .map((x) => x.d);
  }, [needle]);

  if (!open) return null;
  return (
    <div className="animate-in flex h-full w-[272px] flex-col border-r border-line bg-panel max-lg:absolute max-lg:inset-y-0 max-lg:left-0 max-lg:z-30 max-lg:shadow-pop">
      <div className="flex h-12 shrink-0 items-center justify-between px-3">
        <span className="text-[13px] font-semibold">Components</span>
        <button onClick={() => onOpenChange(false)} className="grid size-7 place-items-center rounded-md text-faint hover:bg-hover hover:text-fg" aria-label="Close components" title="Close">
          <X className="size-4" />
        </button>
      </div>
      <div className="px-3 pb-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
          <input
            ref={searchRef}
            value={q}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === "Escape") setQ("");
              if (e.key === "Enter" && results[0]) onAdd(results[0].type);
            }}
            placeholder="Search components"
            aria-label="Search components"
            className="h-8 w-full rounded-lg border border-line bg-subtle pr-10 pl-8 text-[12.5px] placeholder:text-faint focus:border-accent focus:bg-panel focus:outline-none"
          />
          {q ? (
            <button onClick={() => setQ("")} className="absolute top-1/2 right-2 -translate-y-1/2 text-faint hover:text-fg" aria-label="Clear search">
              <X className="size-3.5" />
            </button>
          ) : (
            <kbd className="pointer-events-none absolute top-1/2 right-2 -translate-y-1/2 text-[10.5px] text-faint">⌘K</kbd>
          )}
        </div>
      </div>

      {!needle && onRecipe && (
        <div className="border-t border-line px-1.5 py-1.5">
          <div className="px-2 pb-1 text-[10.5px] font-medium text-faint">Recipes</div>
          <div className="grid grid-cols-2 gap-1">
            {RECIPES.map((r) => (
              <button
                key={r.id}
                onClick={() => onRecipe(r.id)}
                title={r.description}
                className="press truncate rounded-md border border-line bg-subtle/50 px-2 py-1 text-left text-[11.5px] text-muted transition-colors hover:border-accent hover:bg-panel hover:text-fg"
              >
                {r.name}
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="min-h-0 flex-1 overflow-y-auto border-t border-line px-1.5 py-1.5" onMouseLeave={() => setHover(null)}>
        {needle ? (
          <>
            {results.length === 0 && <p className="px-3 py-10 text-center text-[12px] text-muted">No components match “{q}”.</p>}
            {results.map((d) => (
              <Item key={d.type} d={d} onAdd={onAdd} onHover={setHover} />
            ))}
          </>
        ) : (
          SECTIONS.map((s) => {
            const list = VISIBLE.filter((d) => s.categories.includes(d.category));
            if (!list.length) return null;
            const isOpen = !!expanded[s.id];
            const groups = new Map<string, ComponentDef[]>();
            for (const d of list) groups.set(d.group ?? "", [...(groups.get(d.group ?? "") ?? []), d]);
            return (
              <section key={s.id}>
                <button onClick={() => toggle(s.id)} aria-expanded={isOpen} className="flex h-8 w-full items-center gap-1.5 rounded-md px-2 text-left text-[12.5px] font-medium text-fg hover:bg-hover">
                  <ChevronRight className={cn("size-3.5 shrink-0 text-faint transition-transform", isOpen && "rotate-90")} />
                  <span className="flex-1">{s.label}</span>
                  <span className="text-[11px] text-faint tabular-nums">{list.length}</span>
                </button>
                {isOpen && (
                  <div className="pb-1.5">
                    {[...groups.entries()].map(([group, items]) => (
                      <div key={group || "_"}>
                        {group && groups.size > 1 && <div className="px-2.5 pt-2 pb-1 text-[10.5px] font-medium text-faint">{group}</div>}
                        {items.map((d) => (
                          <Item key={d.type} d={d} onAdd={onAdd} onHover={setHover} />
                        ))}
                      </div>
                    ))}
                  </div>
                )}
              </section>
            );
          })
        )}
      </div>

      <div className="h-[84px] shrink-0 border-t border-line px-3 py-2.5">
        {hover ? (
          <>
            <div className="truncate text-[12px] font-medium">{hover.label}</div>
            <p className="mt-0.5 line-clamp-3 text-[11.5px] leading-snug text-muted">{hover.description}</p>
          </>
        ) : (
          <p className="text-[11.5px] leading-snug text-faint">Drag a component onto the canvas, or click to add it. Hover to see what it does.</p>
        )}
      </div>
    </div>
  );
}

function Item({ d, onAdd, onHover }: { d: ComponentDef; onAdd: (type: string) => void; onHover: (d: ComponentDef) => void }) {
  return (
    <button
      draggable
      onDragStart={(e) => {
        e.dataTransfer.setData(DND_TYPE, d.type);
        e.dataTransfer.effectAllowed = "move";
      }}
      onClick={() => onAdd(d.type)}
      onMouseEnter={() => onHover(d)}
      onFocus={() => onHover(d)}
      className={cn("press group flex h-8 w-full cursor-grab items-center gap-2 rounded-md px-2 text-left hover:bg-hover active:cursor-grabbing", d.availability === "planned" && "opacity-55")}
    >
      <ComponentMark def={d} size="xs" />
      <span className="min-w-0 flex-1 truncate text-[12.5px] text-muted group-hover:text-fg">{d.label}</span>
      {d.availability !== "ready" && (
        <span className="shrink-0 text-[10px] text-faint" title={d.availabilityNote}>
          {d.availability === "planned" ? "soon" : "export"}
        </span>
      )}
    </button>
  );
}
