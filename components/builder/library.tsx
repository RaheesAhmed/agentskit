"use client";

import { useMemo, useState } from "react";
import { ChevronDown, Search, X } from "lucide-react";
import { CATEGORIES, COMPONENTS } from "@/lib/workflow/registry";
import type { ComponentDef } from "@/lib/workflow/types";
import { NodeIcon } from "../ui/node-icon";
import { cn } from "@/lib/utils";

export const DND_TYPE = "application/x-agentskit-component";

export function ComponentLibrary({ onAdd }: { onAdd: (type: string) => void }) {
  const [q, setQ] = useState("");
  const [collapsed, setCollapsed] = useState<Record<string, boolean>>({});
  const [hover, setHover] = useState<ComponentDef | null>(null);

  const groups = useMemo(() => {
    const needle = q.trim().toLowerCase();
    return CATEGORIES.map((c) => ({
      ...c,
      items: COMPONENTS.filter(
        (d) => d.category === c.id && (!needle || `${d.label} ${d.description} ${d.type} ${c.label}`.toLowerCase().includes(needle)),
      ),
    })).filter((g) => g.items.length);
  }, [q]);

  return (
    <div className="flex h-full flex-col">
      <div className="border-b border-line p-3">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
          <input
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="Search components…"
            aria-label="Search components"
            className="h-8 w-full rounded-lg border border-line bg-subtle pr-7 pl-8 text-[13px] placeholder:text-faint focus:border-accent focus:bg-panel focus:outline-none"
          />
          {q && (
            <button onClick={() => setQ("")} className="absolute top-1/2 right-2 -translate-y-1/2 text-faint hover:text-fg" aria-label="Clear search">
              <X className="size-3.5" />
            </button>
          )}
        </div>
        <p className="mt-2 text-[11px] text-faint">Drag onto the canvas, or click to add.</p>
      </div>
      <div className="flex-1 overflow-y-auto px-2 py-2">
        {groups.length === 0 && <p className="px-3 py-8 text-center text-[12px] text-muted">No components match “{q}”.</p>}
        {groups.map((g) => {
          const open = q ? true : !collapsed[g.id];
          return (
            <div key={g.id} className="mb-1">
              <button
                onClick={() => setCollapsed((c) => ({ ...c, [g.id]: !c[g.id] }))}
                className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-[11px] font-semibold tracking-wide text-muted uppercase hover:text-fg"
                aria-expanded={open}
              >
                <span className="size-2 rounded-full" style={{ background: g.color }} />
                <span className="flex-1 text-left">{g.label}</span>
                <span className="font-normal text-faint normal-case">{g.items.length}</span>
                <ChevronDown className={cn("size-3.5 transition-transform", !open && "-rotate-90")} />
              </button>
              {open && (
                <div className="flex flex-col gap-0.5 pb-2">
                  {g.items.map((d) => (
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
                      title={`${d.description}\n\nWhen to use: ${d.usage}`}
                      className={cn(
                        "group flex cursor-grab items-center gap-2.5 rounded-lg px-2 py-1.5 text-left transition-colors hover:bg-hover active:cursor-grabbing",
                        d.availability === "planned" && "opacity-60",
                      )}
                    >
                      <span className="grid size-7 shrink-0 place-items-center rounded-md border border-line bg-panel" style={{ color: g.color }}>
                        <NodeIcon name={d.icon} className="size-3.5" />
                      </span>
                      <span className="min-w-0 flex-1">
                        <span className="flex items-center gap-1.5 text-[13px] font-medium">
                          <span className="truncate">{d.label}</span>
                          {d.availability === "planned" && <span className="text-[9.5px] font-semibold text-faint uppercase">planned</span>}
                        </span>
                        <span className="block truncate text-[11px] text-faint">{d.description}</span>
                      </span>
                    </button>
                  ))}
                </div>
              )}
            </div>
          );
        })}
      </div>
      {hover && (
        <div className="animate-in border-t border-line bg-subtle p-3">
          <div className="text-[12px] font-semibold">{hover.label}</div>
          <p className="mt-1 text-[11.5px] leading-relaxed text-muted">{hover.description}</p>
          <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
            <span className="font-medium text-fg">When to use: </span>
            {hover.usage}
          </p>
          {hover.availabilityNote && <p className="mt-1.5 text-[11px] text-warn">{hover.availabilityNote}</p>}
        </div>
      )}
    </div>
  );
}
