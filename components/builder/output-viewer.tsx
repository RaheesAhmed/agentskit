"use client";

import { useEffect, useMemo, useState } from "react";
import { createPortal } from "react-dom";
import { AlertCircle, Braces, Check, ChevronLeft, ChevronRight, Copy, History, Loader2, MinusCircle, Pause, Pencil, Table2, Text, X } from "lucide-react";
import { useBuilder, type NodeRun } from "@/lib/builder/store";
import { getComponent } from "@/lib/workflow/registry";
import { ComponentMark } from "../ui/component-mark";
import { Button } from "../ui/button";
import { cn } from "@/lib/utils";

type View = "json" | "table" | "text";
type Json = null | boolean | number | string | Json[] | { [k: string]: Json };

/** Parses JSON-looking strings so tool arguments and results show as real objects. */
function parseMaybe(text: string | undefined): Json {
  if (text === undefined) return null;
  const t = text.trim();
  if ((t.startsWith("{") && t.endsWith("}")) || (t.startsWith("[") && t.endsWith("]"))) {
    try {
      return JSON.parse(t) as Json;
    } catch {}
  }
  return text;
}

/** The step's input as one item. */
export function runInputItem(run: NodeRun): Record<string, Json> {
  return { message: run.input ?? "" };
}

/** The step's output as one item, like an n8n item: plain JSON fields. */
export function runOutputItem(run: NodeRun): Record<string, Json> {
  const item: Record<string, Json> = {};
  if (run.error) item.error = run.error;
  const text = run.output ?? run.live;
  if (text !== undefined && text !== "") item.output = parseMaybe(text);
  if (run.data?.vars && Object.keys(run.data.vars).length) item.variables = run.data.vars as Json;
  if (run.data?.messages?.length) item.messages = run.data.messages.map((m) => ({ ...m, content: parseMaybe(m.content) }) as unknown as Json);
  if (run.tools?.length)
    item.toolCalls = run.tools.map((t) => ({
      tool: t.name,
      ...(t.source ? { via: t.source } : {}),
      status: t.status,
      args: parseMaybe(t.args),
      result: parseMaybe(t.output),
    }));
  if (run.data?.next?.length) item.next = run.data.next;
  if (run.usage) item.usage = { inputTokens: run.usage.input, outputTokens: run.usage.output, totalTokens: run.usage.total, modelCalls: run.usage.calls };
  if (run.reasoning) item.reasoning = run.reasoning;
  if (run.detail && run.detail !== text) item.detail = run.detail;
  if (run.durationMs !== undefined) item.durationMs = run.durationMs;
  return item;
}

/** Order the steps ran in, for previous/next navigation. */
function useRunOrder() {
  const events = useBuilder((s) => s.runEvents);
  const stream = useBuilder((s) => s.stream);
  const runs = useBuilder((s) => s.runs);
  return useMemo(() => {
    const order: string[] = [];
    for (const e of stream) if (e.kind === "node_start" && e.nodeId && !order.includes(e.nodeId)) order.push(e.nodeId);
    for (const e of events) if ("nodeId" in e && e.nodeId && !order.includes(e.nodeId)) order.push(e.nodeId);
    for (const id of Object.keys(runs)) if (!order.includes(id)) order.push(id);
    return order.filter((id) => runs[id] && runs[id].status !== "skipped");
  }, [events, stream, runs]);
}

export function OutputViewer() {
  const nodeId = useBuilder((s) => s.outputNode);
  const open = useBuilder((s) => s.openOutput);
  const node = useBuilder((s) => s.nodes.find((n) => n.id === nodeId));
  const run = useBuilder((s) => (nodeId ? s.runs[nodeId] : undefined));
  const order = useRunOrder();
  const [view, setView] = useState<View>("json");
  const checkpoint = useBuilder((s) => (nodeId ? s.checkpoints[nodeId] : undefined));
  const [editing, setEditing] = useState<string | null>(null);
  const [editError, setEditError] = useState("");

  useEffect(() => {
    if (!nodeId) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") open(null);
      const i = order.indexOf(nodeId);
      if (e.key === "ArrowLeft" && (e.altKey || e.metaKey) && i > 0) open(order[i - 1]);
      if (e.key === "ArrowRight" && (e.altKey || e.metaKey) && i >= 0 && i < order.length - 1) open(order[i + 1]);
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [nodeId, order, open]);

  if (!nodeId || !node || !run || typeof document === "undefined") return null;
  const def = getComponent(node.data.kind);
  const idx = order.indexOf(nodeId);
  const prev = idx > 0 ? order[idx - 1] : null;
  const next = idx >= 0 && idx < order.length - 1 ? order[idx + 1] : null;
  const isInput = node.data.kind === "logic.input";
  const inputItem = runInputItem(run);
  const outputItem = runOutputItem(run);

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center p-3 md:p-8" role="dialog" aria-modal="true" aria-label={`${node.data.label} output`}>
      <div className="absolute inset-0 bg-black/40 backdrop-blur-[2px]" onClick={() => open(null)} />
      <div className="animate-pop relative flex h-full max-h-[760px] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-pop">
        <header className="flex h-14 shrink-0 items-center gap-3 border-b border-line px-4">
          {def && <ComponentMark def={def} />}
          <div className="min-w-0">
            <div className="truncate text-[14px] font-semibold">{node.data.label}</div>
            <div className="text-[11.5px] text-faint">
              <StatusText run={run} />
              {run.durationMs !== undefined && ` · ${(run.durationMs / 1000).toFixed(2)}s`}
              {run.usage && ` · ${run.usage.total.toLocaleString()} tokens`}
            </div>
          </div>
          <div className="flex-1" />
          {checkpoint && (
            <>
              <Button
                size="sm"
                variant="outline"
                title="Time travel: run the workflow again from this step, with the state it had then"
                onClick={() => useBuilder.getState().requestReplay({ frontier: [nodeId], messages: checkpoint.messages, vars: checkpoint.vars, iterations: checkpoint.iterations })}
              >
                <History /> Replay from here
              </Button>
              <Button
                size="sm"
                variant="ghost"
                title="Fork: change the message or variables this step received, then run again from here"
                onClick={() => {
                  setEditError("");
                  setEditing(JSON.stringify({ message: checkpoint.messages.at(-1)?.content ?? "", variables: checkpoint.vars }, null, 2));
                }}
              >
                <Pencil /> Edit & replay
              </Button>
              <span className="mx-1 h-5 w-px bg-line" />
            </>
          )}
          <Button variant="ghost" size="icon-sm" disabled={!prev} onClick={() => prev && open(prev)} aria-label="Previous step" title="Previous step (Alt+←)">
            <ChevronLeft />
          </Button>
          <span className="text-[11.5px] text-faint tabular-nums">
            {idx + 1}/{order.length}
          </span>
          <Button variant="ghost" size="icon-sm" disabled={!next} onClick={() => next && open(next)} aria-label="Next step" title="Next step (Alt+→)">
            <ChevronRight />
          </Button>
          <Button variant="ghost" size="icon-sm" onClick={() => open(null)} aria-label="Close" title="Close (Esc)">
            <X />
          </Button>
        </header>

        {editing !== null && checkpoint && (
          <div className="border-b border-line bg-subtle/60 p-3">
            <div className="mb-1.5 text-[12px] font-medium">Edit the state this step receives, then replay from here (fork)</div>
            <textarea
              value={editing}
              onChange={(e) => setEditing(e.target.value)}
              rows={8}
              spellCheck={false}
              aria-label="State to replay with"
              className="w-full rounded-lg border border-line bg-panel p-2.5 font-mono text-[12px] focus:border-accent focus:outline-none"
            />
            {editError && <p className="mt-1 text-[12px] text-err">{editError}</p>}
            <div className="mt-2 flex justify-end gap-2">
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>
                Cancel
              </Button>
              <Button
                size="sm"
                variant="primary"
                onClick={() => {
                  try {
                    const parsed = JSON.parse(editing) as { message?: string; variables?: Record<string, unknown> };
                    const messages = [...checkpoint.messages];
                    const last = messages.at(-1);
                    if (typeof parsed.message === "string" && last) messages[messages.length - 1] = { ...last, content: parsed.message };
                    else if (typeof parsed.message === "string") messages.push({ role: "user", content: parsed.message });
                    useBuilder.getState().requestReplay({ frontier: [nodeId], messages, vars: parsed.variables ?? checkpoint.vars, iterations: checkpoint.iterations });
                    setEditing(null);
                  } catch {
                    setEditError("That isn't valid JSON.");
                  }
                }}
              >
                <History /> Replay with these values
              </Button>
            </div>
          </div>
        )}
        <div className={cn("grid min-h-0 flex-1", isInput ? "grid-cols-1" : "grid-cols-1 md:grid-cols-[minmax(0,2fr)_minmax(0,3fr)]")}>
          {!isInput && <Pane title="Input" item={inputItem} text={run.input ?? ""} view={view} setView={setView} className="border-b border-line md:border-r md:border-b-0" />}
          <Pane title="Output" item={outputItem} text={run.error ?? run.output ?? run.live ?? ""} view={view} setView={setView} tone={run.status === "error" ? "err" : undefined} />
        </div>
      </div>
    </div>,
    document.body,
  );
}

function StatusText({ run }: { run: NodeRun }) {
  const map = {
    success: { icon: Check, label: "Succeeded", cls: "text-ok" },
    error: { icon: AlertCircle, label: "Failed", cls: "text-err" },
    running: { icon: Loader2, label: "Running…", cls: "text-accent" },
    waiting: { icon: Pause, label: "Waiting for approval", cls: "text-warn" },
    skipped: { icon: MinusCircle, label: "Skipped", cls: "text-faint" },
  }[run.status];
  return (
    <span className={cn("inline-flex items-center gap-1 font-medium", map.cls)}>
      <map.icon className={cn("size-3", run.status === "running" && "animate-spin")} />
      {map.label}
    </span>
  );
}

function Pane({ title, item, text, view, setView, className, tone }: { title: string; item: Record<string, Json>; text: string; view: View; setView: (v: View) => void; className?: string; tone?: "err" }) {
  const [copied, setCopied] = useState(false);
  const fields = Object.keys(item).length;
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(view === "text" ? text : JSON.stringify(item, null, 2));
      setCopied(true);
      setTimeout(() => setCopied(false), 1200);
    } catch {}
  };
  const views: { id: View; label: string; icon: typeof Braces }[] = [
    { id: "json", label: "JSON", icon: Braces },
    { id: "table", label: "Table", icon: Table2 },
    { id: "text", label: "Text", icon: Text },
  ];
  return (
    <section className={cn("flex min-h-0 flex-col", className)}>
      <div className="flex h-11 shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="text-[12px] font-semibold tracking-wide text-muted uppercase">{title}</span>
        <span className="text-[11.5px] text-faint">
          1 item · {fields} field{fields === 1 ? "" : "s"}
        </span>
        <div className="flex-1" />
        <div className="flex rounded-lg bg-subtle p-0.5" role="tablist">
          {views.map((v) => (
            <button
              key={v.id}
              role="tab"
              aria-selected={view === v.id}
              onClick={() => setView(v.id)}
              className={cn("flex h-6 items-center gap-1 rounded-md px-2 text-[11.5px] font-medium", view === v.id ? "bg-panel text-fg shadow-soft" : "text-muted hover:text-fg")}
            >
              <v.icon className="size-3" />
              {v.label}
            </button>
          ))}
        </div>
        <Button variant="ghost" size="icon-sm" onClick={copy} aria-label={`Copy ${title.toLowerCase()}`} title="Copy">
          {copied ? <Check className="text-ok" /> : <Copy />}
        </Button>
      </div>
      <div className="min-h-0 flex-1 overflow-auto p-3">
        {fields === 0 ? (
          <p className="p-6 text-center text-[12.5px] text-faint">No data</p>
        ) : view === "json" ? (
          <div className="font-mono text-[12px] leading-relaxed">
            <JsonNode value={item} depth={0} />
          </div>
        ) : view === "table" ? (
          <ItemTable item={item} />
        ) : (
          <pre className={cn("font-mono text-[12px] leading-relaxed break-words whitespace-pre-wrap", tone === "err" ? "text-err" : "text-fg")}>{text || "—"}</pre>
        )}
      </div>
    </section>
  );
}

/** Collapsible, colour-coded JSON tree. */
function JsonNode({ value, depth, name, last = true }: { value: Json; depth: number; name?: string; last?: boolean }) {
  const [open, setOpen] = useState(depth < 2);
  const key = name !== undefined && <span className="text-accent">&quot;{name}&quot;</span>;
  const comma = last ? "" : ",";
  if (value === null || typeof value !== "object") {
    return (
      <div className="pl-4">
        {key}
        {key && <span className="text-faint">: </span>}
        <Scalar value={value} />
        <span className="text-faint">{comma}</span>
      </div>
    );
  }
  const isArr = Array.isArray(value);
  const entries: [string | undefined, Json][] = isArr ? value.map((v) => [undefined, v]) : Object.entries(value);
  const [o, c] = isArr ? ["[", "]"] : ["{", "}"];
  return (
    <div className={depth ? "pl-4" : ""}>
      <button className="-ml-4 inline-flex items-center text-left hover:bg-hover" onClick={() => setOpen(!open)} aria-expanded={open}>
        <ChevronRight className={cn("size-3 text-faint transition-transform", open && "rotate-90")} />
        <span className="ml-1">
          {key}
          {key && <span className="text-faint">: </span>}
          <span className="text-faint">{o}</span>
        </span>
        {!open && (
          <span className="text-faint">
            {" "}
            {isArr ? `${entries.length} item${entries.length === 1 ? "" : "s"}` : `${entries.length} field${entries.length === 1 ? "" : "s"}`} {c}
            {comma}
          </span>
        )}
      </button>
      {open && (
        <>
          {entries.map(([k, v], i) => (
            <JsonNode key={k ?? i} name={k} value={v} depth={depth + 1} last={i === entries.length - 1} />
          ))}
          <div className="text-faint">
            {c}
            {comma}
          </div>
        </>
      )}
    </div>
  );
}

function Scalar({ value }: { value: Json }) {
  if (value === null) return <span className="text-faint">null</span>;
  if (typeof value === "string") return <span className="break-words whitespace-pre-wrap text-ok">&quot;{value}&quot;</span>;
  if (typeof value === "number") return <span className="text-warn">{value}</span>;
  if (typeof value === "boolean") return <span className="text-err">{String(value)}</span>;
  return null;
}

/** Fields as rows; arrays of objects (tool calls, messages) become nested tables. */
function ItemTable({ item }: { item: Record<string, Json> }) {
  return (
    <table className="w-full border-collapse text-[12px]">
      <thead>
        <tr className="text-left text-[11px] text-faint">
          <th className="w-[28%] border-b border-line px-2 py-1.5 font-medium">Field</th>
          <th className="border-b border-line px-2 py-1.5 font-medium">Value</th>
        </tr>
      </thead>
      <tbody>
        {Object.entries(item).map(([k, v]) => (
          <tr key={k} className="align-top">
            <td className="border-b border-line px-2 py-1.5 font-mono text-accent">{k}</td>
            <td className="border-b border-line px-2 py-1.5">
              <Cell value={v} />
            </td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Cell({ value }: { value: Json }) {
  if (value === null || typeof value !== "object") return <span className="font-mono break-words whitespace-pre-wrap">{value === null ? <span className="text-faint">null</span> : String(value)}</span>;
  if (Array.isArray(value) && value.length && value.every((x) => x && typeof x === "object" && !Array.isArray(x))) {
    const rows = value as Record<string, Json>[];
    const cols = [...new Set(rows.flatMap((r) => Object.keys(r)))];
    return (
      <div className="overflow-x-auto rounded-md border border-line">
        <table className="w-full border-collapse text-[11.5px]">
          <thead>
            <tr className="bg-subtle text-left text-faint">
              {cols.map((c) => (
                <th key={c} className="px-2 py-1 font-medium">
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r, i) => (
              <tr key={i} className="border-t border-line align-top">
                {cols.map((c) => (
                  <td key={c} className="max-w-[320px] px-2 py-1 font-mono break-words whitespace-pre-wrap">
                    {r[c] === undefined ? "" : typeof r[c] === "object" && r[c] !== null ? JSON.stringify(r[c]) : String(r[c])}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    );
  }
  if (!Array.isArray(value)) return <ItemTable item={value} />;
  return <span className="font-mono break-words whitespace-pre-wrap">{JSON.stringify(value)}</span>;
}
