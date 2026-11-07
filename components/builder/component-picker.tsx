"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, CornerDownLeft } from "lucide-react";
import { useBuilder, type PickerRequest } from "@/lib/builder/store";
import { CATEGORIES, COMPONENTS } from "@/lib/workflow/registry";
import type { ComponentDef } from "@/lib/workflow/types";
import { NodeIcon } from "../ui/node-icon";
import { cn } from "@/lib/utils";

/**
 * Command-palette style picker, opened from a "+" on a node (or Tab on the
 * canvas). Only offers components that can connect where it was opened.
 */
export function ComponentPicker() {
  const picker = useBuilder((s) => s.picker);
  if (!picker) return null;
  // Keyed so search text and selection reset each time the picker opens.
  return <PickerPanel key={`${picker.x},${picker.y},${picker.mode},${picker.nodeId ?? ""},${picker.handle ?? ""}`} picker={picker} />;
}

function PickerPanel({ picker }: { picker: PickerRequest }) {
  const openPicker = useBuilder((s) => s.openPicker);
  const addNode = useBuilder((s) => s.addNode);
  const connect = useBuilder((s) => s.connect);
  const [q, setQ] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  const options = useMemo(() => {
    const base = COMPONENTS.filter((c) => !c.hidden && c.availability !== "planned");
    let list: ComponentDef[];
    if (picker.mode === "flow") list = base.filter((c) => c.flowIn);
    else if (picker.mode === "slot") list = base.filter((c) => c.provides === picker.kind && (picker.kind !== "agent" || c.type === "agent.sub"));
    else list = base;
    const needle = q.trim().toLowerCase();
    if (needle) list = list.filter((c) => `${c.label} ${c.description} ${c.group ?? ""} ${c.type}`.toLowerCase().includes(needle));
    return list;
  }, [picker, q]);

  useEffect(() => {
    requestAnimationFrame(() => inputRef.current?.focus());
  }, []);

  useEffect(() => {
    listRef.current?.querySelector(`[data-index="${active}"]`)?.scrollIntoView({ block: "nearest" });
  }, [active]);

  const choose = (def: ComponentDef) => {
    const id = addNode(def.type, picker.position, picker.mode === "slot" && picker.nodeId && picker.handle ? { connectTo: { nodeId: picker.nodeId, slot: picker.handle } } : undefined);
    if (id && picker.mode === "flow" && picker.nodeId) {
      connect({ source: picker.nodeId, sourceHandle: picker.handle ?? "out", target: id, targetHandle: "in" });
      // one undo step for add + connect
      useBuilder.setState((s) => ({ past: s.past.slice(0, -1) }));
    }
    openPicker(null);
  };

  const W = 340;
  const H = 400;
  const left = Math.max(8, Math.min(picker.x, window.innerWidth - W - 8));
  const top = Math.max(8, Math.min(picker.y, window.innerHeight - H - 8));
  const title = picker.mode === "flow" ? "Add next step" : picker.mode === "slot" ? `Add ${picker.kind === "agent" ? "a sub-agent" : `a ${picker.kind}`}` : "Add a component";

  // group by category for display while keeping a flat index for keyboard nav
  const groups: { label: string; color: string; items: { def: ComponentDef; index: number }[] }[] = [];
  options.forEach((def, index) => {
    const cat = CATEGORIES.find((c) => c.id === def.category)!;
    const label = picker.mode === "slot" && def.group ? def.group : cat.label;
    let g = groups.find((x) => x.label === label);
    if (!g) groups.push((g = { label, color: cat.color, items: [] }));
    g.items.push({ def, index });
  });

  return createPortal(
    <div className="fixed inset-0 z-[80]" onMouseDown={() => openPicker(null)}>
      <div
        role="dialog"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        style={{ left, top, width: W, maxHeight: H }}
        className="animate-in absolute flex flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-pop"
      >
        <div className="border-b border-line p-2">
          <div className="px-1.5 pt-0.5 pb-1.5 text-[11.5px] font-semibold text-muted">{title}</div>
          <div className="relative">
            <Search className="pointer-events-none absolute top-1/2 left-2.5 size-3.5 -translate-y-1/2 text-faint" />
            <input
              ref={inputRef}
              value={q}
              onChange={(e) => {
                setQ(e.target.value);
                setActive(0);
              }}
              onKeyDown={(e) => {
                if (e.key === "Escape") openPicker(null);
                else if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setActive((a) => Math.min(a + 1, options.length - 1));
                } else if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setActive((a) => Math.max(a - 1, 0));
                } else if (e.key === "Enter" && options[active]) {
                  e.preventDefault();
                  choose(options[active]);
                }
              }}
              placeholder="Search…"
              aria-label="Search components"
              className="h-9 w-full rounded-lg border border-line bg-subtle pr-3 pl-8 text-[13px] placeholder:text-faint focus:border-accent focus:bg-panel focus:outline-none"
            />
          </div>
        </div>
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1.5" role="listbox">
          {!options.length && <p className="px-3 py-8 text-center text-[12.5px] text-muted">Nothing matches “{q}”.</p>}
          {groups.map((g) => (
            <div key={g.label} className="mb-1">
              <div className="px-2 pt-1.5 pb-1 text-[10.5px] font-semibold tracking-wide text-faint uppercase">{g.label}</div>
              {g.items.map(({ def, index }) => (
                <button
                  key={def.type}
                  data-index={index}
                  role="option"
                  aria-selected={active === index}
                  onMouseEnter={() => setActive(index)}
                  onClick={() => choose(def)}
                  className={cn("flex w-full items-center gap-2.5 rounded-lg px-2 py-1.5 text-left", active === index ? "bg-hover" : "")}
                >
                  <span className="grid size-7 shrink-0 place-items-center rounded-md text-white" style={{ background: CATEGORIES.find((c) => c.id === def.category)?.color }}>
                    <NodeIcon name={def.icon} className="size-3.5" />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[13px] font-medium">{def.label}</span>
                    <span className="block truncate text-[11.5px] text-faint">{def.description}</span>
                  </span>
                  {active === index && <CornerDownLeft className="size-3.5 shrink-0 text-faint" />}
                </button>
              ))}
            </div>
          ))}
        </div>
      </div>
    </div>,
    document.body,
  );
}
