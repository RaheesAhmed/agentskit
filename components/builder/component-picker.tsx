"use client";

import { useEffect, useMemo, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Search, CornerDownLeft } from "lucide-react";
import { useBuilder, type PickerRequest } from "@/lib/builder/store";
import { CATEGORIES, COMPONENTS } from "@/lib/workflow/registry";
import type { ComponentDef } from "@/lib/workflow/types";
import { ComponentMark } from "../ui/component-mark";
import { componentSubtitle } from "@/lib/workflow/describe";
import { providerKeyEnv } from "@/lib/workflow/catalog";
import { secretStore } from "@/lib/store/settings";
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

  const W = 380;
  const H = 460;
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

  const placeholder = picker.mode === "slot" ? `Search ${picker.kind === "agent" ? "sub-agents" : `${picker.kind}s`}…` : picker.mode === "flow" ? "Search steps…" : "Search components…";

  return createPortal(
    <div className="fixed inset-0 z-[80]" onMouseDown={() => openPicker(null)}>
      <div
        role="dialog"
        aria-label={title}
        onMouseDown={(e) => e.stopPropagation()}
        style={{ left, top, width: W, maxHeight: H }}
        className="animate-pop absolute flex flex-col overflow-hidden rounded-xl border border-line-strong bg-panel shadow-pop"
      >
        <div className="flex items-center gap-2.5 border-b border-line px-3.5">
          <Search className="size-4 shrink-0 text-faint" />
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
            placeholder={placeholder}
            aria-label={title}
            className="h-12 min-w-0 flex-1 bg-transparent text-[14px] placeholder:text-faint focus:outline-none"
          />
          <Kbd>esc</Kbd>
        </div>
        <div ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1.5" role="listbox" aria-label={title}>
          {!options.length && <p className="px-3 py-10 text-center text-[13px] text-muted">Nothing matches “{q}”. Try a provider, tool or capability.</p>}
          {groups.map((g) => (
            <div key={g.label} className="pb-1">
              <div className="px-2.5 pt-2 pb-1 text-[12px] font-medium text-faint">{g.label}</div>
              {g.items.map(({ def, index }) => {
                const on = active === index;
                const keyName = def.type.startsWith("model.") ? providerKeyEnv(def.type.slice(6), def.defaults) : undefined;
                const keySet = !!keyName && !!secretStore.get(keyName);
                return (
                  <button
                    key={def.type}
                    data-index={index}
                    role="option"
                    aria-selected={on}
                    onMouseMove={() => !on && setActive(index)}
                    onClick={() => choose(def)}
                    className={cn("relative flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors duration-100", on ? "bg-hover" : "")}
                  >
                    <ComponentMark def={def} />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[13.5px] leading-tight font-medium">{def.label}</span>
                      <span className="mt-0.5 block truncate text-[12px] leading-tight text-faint">{componentSubtitle(def)}</span>
                    </span>
                    {keySet && <span className="shrink-0 rounded-full bg-ok/10 px-2 py-0.5 text-[11px] font-medium text-ok">Key set</span>}
                    {def.availability === "export-only" && <span className="shrink-0 text-[11px] text-faint">Export only</span>}
                    <CornerDownLeft className={cn("size-3.5 shrink-0 text-faint transition-opacity duration-100", on ? "opacity-100" : "opacity-0")} />
                  </button>
                );
              })}
            </div>
          ))}
        </div>
        <div className="flex items-center gap-4 border-t border-line px-3.5 py-2 text-[11.5px] text-faint">
          <span className="flex items-center gap-1.5">
            <Kbd>↑</Kbd>
            <Kbd>↓</Kbd> to move
          </span>
          <span className="flex items-center gap-1.5">
            <Kbd>↵</Kbd> to add
          </span>
          <span className="ml-auto">{options.length} result{options.length === 1 ? "" : "s"}</span>
        </div>
      </div>
    </div>,
    document.body,
  );
}

function Kbd({ children }: { children: React.ReactNode }) {
  return <kbd className="grid h-5 min-w-5 place-items-center rounded border border-line bg-subtle px-1 font-sans text-[11px] text-muted">{children}</kbd>;
}
