"use client";

import { memo } from "react";
import { Handle, Position, type NodeProps } from "@xyflow/react";
import { Check, Loader2, AlertCircle, Pause, MinusCircle } from "lucide-react";
import { getComponent, categoryOf, flowOutputs, providerInfo } from "@/lib/workflow/registry";
import { useBuilder, type AkNode } from "@/lib/builder/store";
import { NodeIcon } from "../ui/node-icon";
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
      return `if message ${s(c.operator)} “${s(c.value)}”`;
    case "logic.loop":
      return `max ${c.maxIterations} · stop when ${s(c.operator)} “${s(c.value)}”`;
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
  if (!def || !cat) return <div className="rounded-lg border border-err bg-panel p-3 text-xs text-err">Unknown component: {data.kind}</div>;
  const outs = flowOutputs(data.kind, data.config);
  const slots = def.slots ?? [];
  const text = summary(data.kind, data.config);
  const st = run ? STATUS[run.status] : null;
  const color = cat.color;

  return (
    <div
      className={cn(
        "group relative w-[260px] rounded-[14px] border bg-panel shadow-soft transition-[box-shadow,border-color]",
        selected ? "border-accent shadow-pop" : "border-line hover:border-line-strong",
        highlight && "ring-2 ring-warn",
        st?.ring,
      )}
      style={{ ["--node-color" as string]: color }}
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

      <div className="flex items-start gap-2.5 p-3 pb-2.5">
        <div className="grid size-8 shrink-0 place-items-center rounded-[9px] text-white" style={{ background: color }}>
          <NodeIcon name={def.icon} className="size-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            <span className="truncate text-[13px] leading-tight font-semibold">{data.label}</span>
            {def.availability !== "ready" && (
              <span className="shrink-0 rounded px-1 text-[9.5px] font-semibold tracking-wide text-faint uppercase ring-1 ring-line" title={def.availabilityNote}>
                {def.availability === "planned" ? "planned" : "export"}
              </span>
            )}
          </div>
          <div className="mt-0.5 text-[11px] font-medium" style={{ color }}>
            {data.label === def.label ? cat.label : def.label}
          </div>
        </div>
        {st && <st.icon className={cn("mt-0.5 size-4 shrink-0", st.cls)} />}
      </div>

      {text && <p className="mx-3 mb-2.5 line-clamp-2 text-[11.5px] leading-snug text-muted">{text}</p>}

      {run && (run.output || run.error || run.detail) && (
        <div
          className={cn(
            "mx-3 mb-2.5 line-clamp-3 rounded-md px-2 py-1.5 font-mono text-[10.5px] leading-snug",
            run.status === "error" ? "bg-err/10 text-err" : "bg-subtle text-muted",
          )}
        >
          {run.error ?? run.detail ?? run.output}
          {run.durationMs !== undefined && run.status === "success" && <span className="ml-1 text-faint">· {(run.durationMs / 1000).toFixed(1)}s</span>}
        </div>
      )}

      {outs.length > 1 && (
        <div className="flex flex-col gap-1 border-t border-line py-2 pr-3">
          {outs.map((h) => (
            <div key={h.id} className="relative flex h-5 items-center justify-end text-[11px] font-medium text-muted">
              {h.label}
              <Handle type="source" position={Position.Right} id={h.id} className="!-right-[12px]" style={{ top: "50%" }} />
            </div>
          ))}
        </div>
      )}
      {outs.length === 1 && <Handle type="source" position={Position.Right} id={outs[0].id} title="Next step" />}

      {slots.length > 0 && (
        <div className="relative flex border-t border-line">
          {slots.map((slot) => (
            <div key={slot.id} className="relative flex-1 pt-1.5 pb-2 text-center text-[10px] font-medium text-faint" title={`${slot.label}${slot.required ? " (required)" : ""}${slot.multiple ? " — accepts several" : ""}`}>
              {slot.label}
              {slot.required && <span className="text-accent">*</span>}
              <Handle type="target" position={Position.Bottom} id={slot.id} style={{ left: "50%" }} />
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export const AkNodeComponent = memo(AkNodeView);
