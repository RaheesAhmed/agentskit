"use client";

import { memo, useRef, useState } from "react";
import { Handle, Position, useConnection, type NodeProps } from "@xyflow/react";
import { Check, Loader2, AlertCircle, Pause, MinusCircle, Plus, Braces, Copy, Trash2 } from "lucide-react";
import { getComponent, categoryOf, flowOutputs, providerInfo } from "@/lib/workflow/registry";
import { useBuilder, findCompatibleConnection, type AkNode } from "@/lib/builder/store";
import { ComponentMark } from "../ui/component-mark";
import { cn } from "@/lib/utils";

function summary(kind: string, c: Record<string, unknown>): string | null {
  const s = (v: unknown) => String(v ?? "");
  if (kind.startsWith("model.")) {
    const provider = kind.split(".")[1];
    return `${s(c.customModel) || s(c.model) || providerInfo(provider).models[0]}${c.temperature === "" || c.temperature === undefined ? "" : ` · temp ${c.temperature}`}`;
  }
  if (kind.startsWith("agent.") && kind !== "agent.multi") return s(c.systemPrompt) || null;
  switch (kind) {
    case "agent.multi":
      return `${c.mode === "sequential" ? "Sequential" : "Parallel"} team → synthesis`;
    case "logic.input":
      return s(c.sample) || null;
    case "logic.output":
      return c.format === "messages" ? "Full message history" : "Final text";
    case "tool.custom":
    case "tool.database":
    case "rag.retriever":
    case "rag.pipeline":
      return `${s(c.name)}()`;
    case "tool.http":
      return `${s(c.method)} ${s(c.url).replace(/^https?:\/\//, "")}`;
    case "tool.api":
      return s(c.baseUrl).replace(/^https?:\/\//, "");
    case "tool.webSearch":
      return `Tavily · ${c.maxResults} results · ${c.topic}`;
    case "tool.files":
      return `${s(c.rootDir)}${c.allowWrite ? " · read/write" : " · read-only"}`;
    case "mcp.server":
      return c.transport === "stdio" ? `$ ${s(c.command)} ${(c.args as string[] | undefined)?.join(" ") ?? ""}` : s(c.url).replace(/^https?:\/\//, "");
    case "mcp.tool":
      return ((c.tools as string[]) ?? []).join(", ") || "No tools selected";
    case "mcp.resource":
      return s(c.uri) || "No URI";
    case "mcp.prompt":
      return s(c.promptName) || "No prompt";
    case "memory.conversation":
      return `thread: ${s(c.threadId)}`;
    case "memory.shortTerm":
      return `Summarise > ${c.triggerTokens} tokens`;
    case "memory.longTerm":
      return `namespace: ${s(c.namespace)}`;
    case "memory.persistent":
      return `Postgres · $${s(c.connectionEnv)}`;
    case "rag.loader":
      return `${((c.files as string[]) ?? []).length} files · ${((c.urls as string[]) ?? []).length} URLs`;
    case "rag.splitter":
      return `${c.chunkSize} chars / ${c.chunkOverlap} overlap`;
    case "rag.embeddings":
      return s(c.model);
    case "logic.ifElse":
      return `if ${s(c.subject) || "message"} ${s(c.operator)} “${s(c.value)}”`;
    case "logic.loop":
      return `max ${c.maxIterations} · stop when ${s(c.subject) || "message"} ${s(c.operator)} “${s(c.value)}”`;
    case "logic.condition":
      return c.subject ? `Checks ${s(c.subject)}` : "Checks the latest message";
    case "graph.llm": {
      const out =
        c.output === "extract"
          ? `Extract → ${((c.extract as { name: string }[]) ?? []).map((f) => f.name).filter(Boolean).join(", ") || "…"}`
          : c.output === "variable"
            ? `Reply → ${s(c.outputVar) || "…"}`
            : "Reply → conversation";
      return `${out}${c.routeOnTools ? " · routes on tool calls" : ""}`;
    }
    case "graph.tools":
      return "Runs the tool calls the model requested";
    case "graph.runTool":
      return `Result → ${s(c.outputVar) || "conversation"}`;
    case "graph.set":
      return ((c.assignments as { key: string; value: string }[]) ?? []).filter((a) => a.key).map((a) => `${a.key} = ${a.value}`).join(" · ") || "Nothing set yet";
    case "graph.code":
      return s(c.code).split("\n").find((l) => l.trim() && !l.trim().startsWith("//")) ?? null;
    case "logic.approval":
      return s(c.question);
    case "skill.add":
      return s(c.name);
    case "skill.directory":
      return s(c.path);
    case "skill.plugin":
      return s(c.packageName) ? `${s(c.packageName)} → ${s(c.exportName)}` : "Not configured";
    case "skill.external":
      return c.preset === "custom" ? s(c.url) : c.preset === "langchain-docs" ? "LangChain Docs" : "LangChain Reference";
  }
  return null;
}

const STATUS = {
  running: { icon: Loader2, cls: "text-accent animate-spin", ring: "ring-2 ring-accent/60" },
  success: { icon: Check, cls: "text-ok", ring: "ring-2 ring-ok/50" },
  error: { icon: AlertCircle, cls: "text-err", ring: "ring-2 ring-err/60" },
  waiting: { icon: Pause, cls: "text-warn", ring: "ring-2 ring-warn/60" },
  skipped: { icon: MinusCircle, cls: "text-faint", ring: "opacity-60" },
};

function AkNodeView({ id, data, selected }: NodeProps<AkNode>) {
  const def = getComponent(data.kind);
  const cat = categoryOf(data.kind);
  const run = useBuilder((s) => s.runs[id]);
  const highlight = useBuilder((s) => s.highlight === id);
  // Semantic zoom: 0 chips (far), 1 focused (no summaries), 2 full.
  const tier = useBuilder((s) => s.zoomTier);
  const far = tier === 0;
  const mid = tier <= 1;
  // Hover peek: details without clicking, after a short dwell (instant in explain mode).
  const explain = useBuilder((s) => s.explain);
  const [peek, setPeek] = useState(false);
  const [hover, setHover] = useState(false);
  const peekTimer = useRef<number | null>(null);
  const hoverIn = () => {
    setHover(true);
    if (peekTimer.current) window.clearTimeout(peekTimer.current);
    if (useBuilder.getState().explain) {
      setPeek(true);
      return;
    }
    peekTimer.current = window.setTimeout(() => setPeek(true), 280);
  };
  const hoverOut = () => {
    setHover(false);
    if (peekTimer.current) window.clearTimeout(peekTimer.current);
    peekTimer.current = null;
    setPeek(false);
  };
  const showPeek = peek || (explain && hover);
  // While a connection is being dragged, work out whether it could land here.
  const dragFrom = useConnection((c) => (c.inProgress && c.fromHandle ? `${c.fromHandle.nodeId}|${c.fromHandle.id ?? ""}|${c.fromHandle.type}` : ""));
  let drop: { targetHandle: string | null; sourceHandle: string | null } | null = null;
  let dropDimmed = false;
  if (dragFrom) {
    const [nodeId, handleId, type] = dragFrom.split("|");
    if (nodeId !== id) {
      const { nodes, edges } = useBuilder.getState();
      const c = findCompatibleConnection(nodes, edges, { nodeId, handleId: handleId || null, type: type as "source" | "target" }, id);
      if (c) drop = { targetHandle: c.target === id ? c.targetHandle : null, sourceHandle: c.source === id ? c.sourceHandle : null };
      else dropDimmed = true;
    }
  }
  // Which handles already have connections (as a stable string for memoisation).
  const wired = useBuilder((s) =>
    s.edges
      .filter((e) => e.source === id || e.target === id)
      .map((e) => (e.source === id ? `o:${e.sourceHandle}` : `i:${e.targetHandle}`))
      .sort()
      .join(","),
  );
  const isWired = (key: string) => wired.split(",").includes(key);

  /** Opens the component picker anchored to the clicked "+" button. */
  const quickAdd = (e: React.MouseEvent, mode: "flow" | "slot", handle: string, kind?: string, index = 0) => {
    e.stopPropagation();
    const self = useBuilder.getState().nodes.find((n) => n.id === id);
    if (!self) return;
    const r = (e.currentTarget as HTMLElement).getBoundingClientRect();
    const position =
      mode === "flow"
        ? { x: self.position.x + 360, y: self.position.y + index * 170 }
        : { x: self.position.x - 140 + index * 150, y: self.position.y + 260 };
    useBuilder.getState().openPicker({ x: r.right + 8, y: r.top - 12, mode, nodeId: id, handle, kind: kind as never, position });
  };

  if (!def || !cat) return <div className="rounded-lg border border-err bg-panel p-3 text-xs text-err">Unknown component: {data.kind}</div>;
  const outs = flowOutputs(data.kind, data.config);
  const slots = def.slots ?? [];
  const text = summary(data.kind, data.config);
  const st = run ? STATUS[run.status] : null;
  const color = cat.color;
  // Models, tools, memory, middleware…: a compact chip; their setting is the subtitle.
  const compact = !!def.provides && slots.length === 0 && !def.flowIn && outs.length === 0;
  const io = data.kind === "logic.input" || data.kind === "logic.output";

  return (
    <div
      className={cn(
        "group relative rounded-[14px] border bg-panel shadow-soft transition-[box-shadow,border-color]",
        selected ? "border-accent shadow-pop" : "border-line hover:border-line-strong",
        highlight && "ring-2 ring-warn",
        st?.ring,
        drop && "ring-2 ring-accent/40 hover:ring-4 hover:ring-accent/70",
        far
          ? compact
            ? "w-[166px]"
            : io
              ? "w-[176px]"
              : slots.length >= 6
                ? "w-[280px]"
                : slots.length >= 5
                  ? "w-[250px]"
                  : "w-[200px]"
          : compact
            ? "w-[210px]"
            : io
              ? "w-[220px]"
              : slots.length >= 6
                ? "w-[380px]"
                : slots.length === 5
                  ? "w-[320px]"
                  : "w-[260px]",
        dropDimmed && "opacity-40",
        explain && "cursor-help",
      )}
      style={{ ["--node-color" as string]: color }}
      onMouseEnter={hoverIn}
      onMouseLeave={hoverOut}
    >
      {def.provides && (
        <Handle
          type="source"
          position={Position.Top}
          id="provides"
         
          style={{ background: color, borderColor: "var(--panel)" }}
          title={`Connect to a ${def.provides} slot`}
        />
      )}
      {def.flowIn && <Handle type="target" position={Position.Left} id="in" title="Input" />}

      <div className={cn("flex gap-2.5", compact || far ? "items-center p-2.5" : "items-start p-3 pb-2.5", far && "gap-2 p-2")}>
        <ComponentMark def={def} size={far ? "sm" : "md"} />
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className={cn("truncate leading-tight font-semibold", far ? "text-[12px]" : "text-[13px]")}>{data.label}</span>
            {def.availability !== "ready" && !far && (
              <span className="shrink-0 rounded px-1.5 text-[10.5px] font-medium text-faint ring-1 ring-line" title={def.availabilityNote}>
                {def.availability === "planned" ? "planned" : "export"}
              </span>
            )}
          </div>
          {!far && (
            <div className="mt-0.5 truncate text-[11px] text-faint" title={compact ? (text ?? undefined) : undefined}>
              {compact && text ? text : data.label === def.label ? cat.label : def.label}
            </div>
          )}
        </div>
        {st && <st.icon className={cn("mt-0.5 shrink-0", far ? "size-3.5" : "size-4", st.cls)} />}
      </div>

      {run && !far && (run.status === "success" || run.status === "error" || run.status === "waiting") && (
        <button
          className={cn(
            "nodrag nopan animate-pop absolute -top-3 right-3 z-10 flex h-6 items-center gap-1 rounded-full border bg-panel px-2 text-[10.5px] font-semibold transition-colors",
            // A ring in the canvas colour cuts a small curved gap in the node border around the badge.
            "shadow-[0_0_0_4px_var(--canvas)]",
            run.status === "error" ? "border-err/50 text-err hover:bg-err/10" : run.status === "waiting" ? "border-warn/50 text-warn hover:bg-warn/10" : "border-ok/50 text-ok hover:bg-ok/10",
          )}
          onClick={(e) => {
            e.stopPropagation();
            useBuilder.getState().openOutput(id);
          }}
          title="View this step's input and output"
          aria-label={`View output of ${data.label}`}
        >
          {run.status === "error" ? <AlertCircle className="size-3" /> : run.status === "waiting" ? <Pause className="size-3" /> : <Check className="size-3" />}
          {run.status === "error" ? "Error" : run.status === "waiting" ? "Paused" : run.tools?.length ? `${run.tools.length} tool call${run.tools.length === 1 ? "" : "s"}` : "1 item"}
          <Braces className="size-3 opacity-70" />
        </button>
      )}

      {drop && (
        <div className="pointer-events-none absolute -top-7 left-1/2 -translate-x-1/2 rounded-md bg-accent px-2 py-0.5 text-[10.5px] font-semibold whitespace-nowrap text-white shadow">
          Drop to connect
          {drop.targetHandle && drop.targetHandle !== "in" ? ` → ${slots.find((x) => x.id === drop!.targetHandle)?.label ?? drop.targetHandle}` : ""}
        </div>
      )}
      {text && !compact && !mid && <p className={cn("mx-3 mb-2.5 text-[11.5px] leading-snug text-muted", io ? "line-clamp-1" : "line-clamp-2")}>{text}</p>}

      {run && data.kind !== "logic.input" && (run.error || (!compact && !mid && (run.output || run.detail || run.live || run.tools?.length))) && (
        <div
          className={cn(
            "mx-3 mb-2.5 rounded-md px-2 py-1.5 font-mono text-[10.5px] leading-snug",
            run.status === "error" ? "bg-err/10 text-err" : "bg-subtle text-muted",
          )}
        >
          {/* Clamp an inner block, so the box's padding never shows part of the next line. */}
          <div className={cn("break-words", io ? "line-clamp-2" : "line-clamp-3")}>
          {run.error ??
            (run.status === "running"
              ? (() => {
                  const active = run.tools?.find((t) => t.status === "running");
                  if (active) return `⚙ ${active.source ? `${active.source} → ` : ""}${active.name}…`;
                  return run.live ? `…${run.live.slice(-140)}` : run.detail;
                })()
              : (run.detail ?? run.output))}
          {!!run.tools?.length && run.status !== "running" && <span className="ml-1 text-faint">· {run.tools.length} tool call{run.tools.length === 1 ? "" : "s"}</span>}
          {run.durationMs !== undefined && run.status === "success" && <span className="ml-1 text-faint">· {(run.durationMs / 1000).toFixed(1)}s</span>}
          </div>
        </div>
      )}

      {outs.length > 1 && (
        <div className="flex flex-col gap-1 border-t border-line py-2 pr-3">
          {outs.map((h) => (
            <div key={h.id} className="relative flex h-5 items-center justify-end text-[11px] font-medium text-muted">
              {h.label}
              <Handle type="source" position={Position.Right} id={h.id} className="!-right-[12px]" style={{ top: "50%" }} />
              {!far && !isWired(`o:${h.id}`) && <FlowPlus offset={12} onClick={(e) => quickAdd(e, "flow", h.id, undefined, outs.findIndex((o) => o.id === h.id))} />}
            </div>
          ))}
        </div>
      )}
      {outs.length === 1 && <Handle type="source" position={Position.Right} id={outs[0].id} title="Next step" />}
      {outs.length === 1 && !far && !isWired(`o:${outs[0].id}`) && (
        <div className="absolute top-1/2 right-0 -translate-y-1/2">
          <FlowPlus offset={0} onClick={(e) => quickAdd(e, "flow", outs[0].id)} />
        </div>
      )}

      {slots.length > 0 && (
        <div className={cn("relative flex border-t border-line", far && "opacity-70")}>
          {slots.map((slot) => (
            <div
              key={slot.id}
              className={cn(
                "relative flex-1 text-center font-medium text-faint transition-colors",
                far ? "pt-0.5 pb-1.5 text-[9px]" : "pt-1.5 pb-2.5 text-[10px]",
                drop?.targetHandle === slot.id && "bg-accent-soft text-accent",
              )}
              title={`${slot.label}${slot.required ? " (required)" : ""}${slot.multiple ? " — accepts several" : ""}`}>
              <span className={cn(far && "sr-only")}>{slot.label}</span>
              {slot.required && !far && <span className="text-accent">*</span>}
              <Handle type="target" position={Position.Bottom} id={slot.id} className="slot-handle" style={{ left: "50%" }} />
              {!far && (!isWired(`i:${slot.id}`) || slot.multiple) && (
                <div className={cn("absolute top-full left-1/2 flex -translate-x-1/2 flex-col items-center", isWired(`i:${slot.id}`) && "opacity-0 transition-opacity group-hover:opacity-100")}>
                  <span className="h-3 w-px bg-line-strong" />
                  <button
                    className="nodrag nopan grid size-[22px] place-items-center rounded-md border border-line-strong bg-panel text-muted shadow-soft transition-colors hover:border-accent hover:bg-accent hover:text-white"
                    onClick={(e) => quickAdd(e, "slot", slot.id, slot.kind, slots.indexOf(slot))}
                    aria-label={`Add ${slot.label}`}
                    title={`Add ${(slot.label ?? slot.kind).toLowerCase()}`}
                  >
                    <Plus className="size-3.5" />
                  </button>
                </div>
              )}
            </div>
          ))}
        </div>
      )}

      {!io && (
        <div className="nodrag nopan absolute -top-3.5 left-2 z-10 flex items-center gap-1 opacity-0 transition-opacity duration-150 group-hover:opacity-100" onMouseEnter={hoverIn} onMouseLeave={hoverOut}>
          <GhostButton label="Duplicate step" onClick={() => useBuilder.getState().duplicateNodes([id])}>
            <Copy className="size-3" />
          </GhostButton>
          <GhostButton label="Delete step" danger onClick={() => useBuilder.getState().deleteNodes([id])}>
            <Trash2 className="size-3" />
          </GhostButton>
        </div>
      )}

      {showPeek && (
        <div className={cn("pointer-events-none absolute top-0 z-50 w-[252px] rounded-xl border border-line bg-panel p-3 shadow-pop", far ? "left-full ml-3" : "left-full ml-4")}>
          {explain && hover ? (
            <>
              <div className="flex items-baseline gap-1.5">
                <span className="truncate text-[11.5px] font-semibold">{data.label}</span>
                <span className="shrink-0 text-[10.5px] font-medium text-faint">· {cat.label}</span>
              </div>
              <p className="mt-1 text-[11px] leading-snug text-muted">{def.usage ?? def.description}</p>
              <p className="mt-1.5 text-[10.5px] leading-snug text-faint">
                {def.flowIn ? "Takes the incoming flow" : "Starts the flow"}
                {outs.length ? ` · ${outs.length} next-step port${outs.length === 1 ? "" : "s"}` : ""}
                {def.provides ? ` · supplies a ${def.provides}` : ""}
                {slots.length ? ` · ${slots.length} setting slot${slots.length === 1 ? "" : "s"}` : ""}
              </p>
              {run && (
                <p className={cn("mt-1.5 line-clamp-2 text-[11px] leading-snug", run.status === "error" ? "text-err" : "text-faint")}>
                  Last run: {run.status === "running" ? "running…" : (run.error ?? run.output ?? run.detail ?? run.status)}
                </p>
              )}
            </>
          ) : (
            <>
              <div className="flex items-baseline gap-1.5">
                <span className="truncate text-[11.5px] font-semibold">{data.label}</span>
                <span className="shrink-0 text-[10.5px] font-medium text-faint">· {def.label}</span>
              </div>
              <p className="mt-1 line-clamp-3 text-[11px] leading-snug text-muted">{def.usage ?? def.description}</p>
              {text && <p className="mt-1.5 line-clamp-2 rounded-md bg-subtle px-2 py-1 font-mono text-[10.5px] leading-snug text-muted">{text}</p>}
              {run && (
                <p className={cn("mt-1.5 line-clamp-2 text-[11px] leading-snug", run.status === "error" ? "text-err" : "text-faint")}>
                  {run.status === "running" ? (run.live ? `…${run.live.slice(-120)}` : "Running…") : (run.error ?? run.output ?? run.detail ?? run.status)}
                </p>
              )}
            </>
          )}
        </div>
      )}
    </div>
  );
}

function GhostButton({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      className={cn(
        "grid size-6 place-items-center rounded-full border bg-panel text-muted shadow-[0_0_0_4px_var(--canvas)] transition-colors",
        danger ? "border-err/40 hover:border-err hover:bg-err/10 hover:text-err" : "border-line hover:border-accent hover:bg-accent hover:text-white",
      )}
      onClick={(e) => {
        e.stopPropagation();
        onClick();
      }}
      aria-label={label}
      title={label}
    >
      {children}
    </button>
  );
}

function FlowPlus({ onClick, offset }: { onClick: (e: React.MouseEvent) => void; offset: number }) {
  return (
    <div className="absolute top-1/2 flex -translate-y-1/2 items-center" style={{ left: `calc(100% + ${offset + 6}px)` }}>
      <span className="h-px w-4 bg-line-strong" />
      <button
        className="nodrag nopan grid size-[22px] place-items-center rounded-md border border-line-strong bg-panel text-muted shadow-soft transition-colors hover:border-accent hover:bg-accent hover:text-white"
        onClick={onClick}
        aria-label="Add next step"
        title="Add next step"
      >
        <Plus className="size-3.5" />
      </button>
    </div>
  );
}

export const AkNodeComponent = memo(AkNodeView);
