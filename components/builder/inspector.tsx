"use client";

import { useState } from "react";
import { ChevronRight, Copy, Trash2, Plus, Info, AlertTriangle, AlertCircle, CheckCircle2, ArrowUpRight, Check, Braces } from "lucide-react";
import { useBuilder, type AkNode, type NodeRun, type ToolActivity } from "@/lib/builder/store";
import { getComponent, categoryOf, COMPONENTS } from "@/lib/workflow/registry";
import type { ComponentDef, PortDef } from "@/lib/workflow/types";
import { FieldEditor } from "./fields";
import { toWorkflow } from "@/lib/builder/store";
import { workflowVariables, TYPE_LABELS, RESERVED_NAMES, REDUCERS_FOR, REDUCER_LABELS, reducerOf } from "@/lib/workflow/state";
import type { ParamDef, StateReducer, StateVar, StateVarType } from "@/lib/workflow/types";
import { Select } from "../ui/field";
import { Variable } from "lucide-react";
import { NodeIcon } from "../ui/node-icon";
import { ComponentMark } from "../ui/component-mark";
import { Button } from "../ui/button";
import { Badge, Input, Label, Textarea } from "../ui/field";
import { Menu } from "../ui/menu";
import { cn, toIdent } from "@/lib/utils";
import type { ValidationResult } from "@/lib/workflow/validate";

export function Inspector({
  description,
  onDescription,
  validation,
  onFocusNode,
}: {
  description: string;
  onDescription: (d: string) => void;
  validation: ValidationResult;
  onFocusNode: (id: string) => void;
}) {
  const nodes = useBuilder((s) => s.nodes);
  const selected = nodes.filter((n) => n.selected);

  if (selected.length === 1) return <NodeInspector key={selected[0].id} node={selected[0]} validation={validation} onFocusNode={onFocusNode} />;
  if (selected.length > 1) return <MultiInspector nodes={selected} />;
  return <WorkflowInspector description={description} onDescription={onDescription} validation={validation} onFocusNode={onFocusNode} />;
}

function WorkflowInspector({ description, onDescription, validation, onFocusNode }: { description: string; onDescription: (d: string) => void; validation: ValidationResult; onFocusNode: (id: string) => void }) {
  const nodes = useBuilder((s) => s.nodes);
  const edges = useBuilder((s) => s.edges);
  const name = useBuilder((s) => s.projectName);
  const setName = useBuilder((s) => s.setName);
  const agents = nodes.filter((n) => n.data.kind.startsWith("agent.") || n.data.kind === "graph.llm").length;
  const tools = nodes.filter((n) => getComponent(n.data.kind)?.provides === "tool" || n.data.kind.startsWith("mcp.")).length;

  return (
    <div className="space-y-6 p-4">
      <div>
        <div className="text-[12px] font-medium text-faint">Workflow</div>
        <div className="mt-3 space-y-3">
          <div>
            <Label htmlFor="wf-name">Name</Label>
            <Input id="wf-name" value={name} onChange={(e) => setName(e.target.value)} />
          </div>
          <div>
            <Label htmlFor="wf-desc">Description</Label>
            <Textarea id="wf-desc" value={description} onChange={(e) => onDescription(e.target.value)} rows={3} placeholder="What does this agent do?" />
          </div>
        </div>
      </div>
      <GettingStarted />
      <div>
        <div className="mb-2 flex items-center justify-between">
          <span className="text-[12px] font-medium text-faint">Health</span>
          {validation.ok ? <Badge tone="ok">Ready</Badge> : <Badge tone="err">{validation.errors} error{validation.errors === 1 ? "" : "s"}</Badge>}
        </div>
        <IssueList validation={validation} onFocusNode={onFocusNode} limit={6} />
      </div>
      <VariablesPanel />
      <div className="grid grid-cols-3 gap-2">
        {[
          ["Steps", nodes.length],
          ["Connections", edges.length],
          ["AI steps", agents],
        ].map(([l, v]) => (
          <div key={l} className="rounded-lg border border-line bg-subtle p-2.5">
            <div className="text-lg font-semibold tabular-nums">{v}</div>
            <div className="text-[11px] text-muted">{l}</div>
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-line bg-subtle p-3 text-[12px] leading-relaxed text-muted">
        <p className="font-medium text-fg">How connections work</p>
        <p className="mt-1">
          <span className="font-medium text-fg">Left → right</span> handles set the order steps run in. <span className="font-medium text-fg">Bottom slots</span> plug things into the step above — a model, {tools ? `your ${tools} tools` : "tools"}, memory, guardrails and skills.
        </p>
      </div>
    </div>
  );
}

/** A checklist that walks first-time builders from an empty canvas to exported code. */
function GettingStarted() {
  const nodes = useBuilder((s) => s.nodes);
  const edges = useBuilder((s) => s.edges);
  const ranOk = useBuilder((s) => s.runEvents.some((e) => e.type === "done"));
  const isAgent = (k: string) => k.startsWith("agent.") || k === "graph.llm";
  const agentIds = nodes.filter((n) => isAgent(n.data.kind)).map((n) => n.id);
  const input = nodes.find((n) => n.data.kind === "logic.input");
  const output = nodes.find((n) => n.data.kind === "logic.output");
  const wired = !!input && !!output && edges.some((e) => e.source === input.id) && edges.some((e) => e.target === output.id);
  const modelled = agentIds.length > 0 && agentIds.every((id) => edges.some((e) => e.target === id && e.targetHandle === "model"));
  const guarded = nodes.some((n) => n.data.kind.startsWith("guardrail.") || n.data.kind === "middleware.pii" || n.data.kind === "middleware.moderation");
  const steps = [
    { done: agentIds.length > 0, label: "Add an agent", hint: "From Agents in the components panel" },
    { done: wired, label: "Connect Input → Agent → Output", hint: "Drag from a node's right handle to the next node" },
    { done: modelled, label: "Attach a chat model", hint: "Use + under the agent's Model slot" },
    { done: guarded, label: "Add a guardrail", hint: "Optional — Guardrails into the Middleware slot", optional: true },
    { done: ranOk, label: "Run a test", hint: "Press Test and send a message" },
  ];
  const count = steps.filter((s) => s.done).length;
  if (count === steps.length) return null;
  return (
    <div className="rounded-xl border border-line bg-subtle/60 p-3">
      <div className="flex items-center justify-between">
        <span className="text-[12.5px] font-semibold">Getting started</span>
        <span className="text-[11px] text-faint tabular-nums">
          {count}/{steps.length}
        </span>
      </div>
      <div className="mt-2 h-1 overflow-hidden rounded-full bg-line">
        <div className="h-full rounded-full bg-accent transition-[width] duration-500" style={{ width: `${(count / steps.length) * 100}%` }} />
      </div>
      <ol className="mt-3 space-y-2">
        {steps.map((s, i) => (
          <li key={s.label} className="flex gap-2.5">
            <span className={cn("mt-px grid size-[18px] shrink-0 place-items-center rounded-full border text-[10px] font-semibold", s.done ? "border-ok bg-ok text-white" : "border-line-strong text-faint")}>
              {s.done ? <Check className="size-3" strokeWidth={3} /> : i + 1}
            </span>
            <span className="min-w-0">
              <span className={cn("block text-[12.5px] font-medium", s.done && "text-muted line-through decoration-line-strong")}>{s.label}</span>
              {!s.done && <span className="block text-[11.5px] text-faint">{s.hint}</span>}
            </span>
          </li>
        ))}
      </ol>
    </div>
  );
}

export function IssueList({ validation, onFocusNode, limit }: { validation: ValidationResult; onFocusNode: (id: string) => void; limit?: number }) {
  const list = limit ? validation.issues.slice(0, limit) : validation.issues;
  if (!validation.issues.length)
    return (
      <div className="flex items-center gap-2 rounded-lg border border-line px-3 py-2.5 text-[12.5px] text-muted">
        <CheckCircle2 className="size-4 text-ok" /> No problems found.
      </div>
    );
  return (
    <div className="space-y-1">
      {list.map((i) => {
        const Icon = i.severity === "error" ? AlertCircle : i.severity === "warning" ? AlertTriangle : Info;
        return (
          <button
            key={i.id}
            onClick={() => i.nodeId && onFocusNode(i.nodeId)}
            disabled={!i.nodeId}
            className="flex w-full items-start gap-2 rounded-lg px-2 py-1.5 text-left text-[12.5px] transition-colors enabled:hover:bg-hover"
          >
            <Icon className={cn("mt-0.5 size-3.5 shrink-0", i.severity === "error" ? "text-err" : i.severity === "warning" ? "text-warn" : "text-faint")} />
            <span className="min-w-0 flex-1">
              <span className="text-fg">{i.message}</span>
              {i.fix && <span className="block text-[11.5px] text-muted">{i.fix}</span>}
            </span>
          </button>
        );
      })}
      {limit && validation.issues.length > limit && <p className="px-2 text-[11.5px] text-faint">+{validation.issues.length - limit} more in Problems</p>}
    </div>
  );
}

function MultiInspector({ nodes }: { nodes: AkNode[] }) {
  const duplicate = useBuilder((s) => s.duplicateNodes);
  const del = useBuilder((s) => s.deleteNodes);
  return (
    <div className="p-4">
      <div className="text-[12px] font-medium text-faint">Selection</div>
      <p className="mt-2 text-[15px] font-semibold">{nodes.length} components</p>
      <ul className="mt-3 space-y-1">
        {nodes.map((n) => {
          const def = getComponent(n.data.kind);
          return (
            <li key={n.id} className="flex items-center gap-2 text-[13px]">
              <span className="size-2 rounded-full" style={{ background: categoryOf(n.data.kind)?.color }} />
              {n.data.label}
              <span className="text-faint">· {def?.label}</span>
            </li>
          );
        })}
      </ul>
      <div className="mt-5 flex gap-2">
        <Button size="sm" variant="outline" onClick={() => duplicate(nodes.map((n) => n.id))}>
          <Copy /> Duplicate
        </Button>
        <Button size="sm" variant="outline" className="text-err" onClick={() => del(nodes.map((n) => n.id))}>
          <Trash2 /> Delete
        </Button>
      </div>
    </div>
  );
}

function NodeInspector({ node, validation, onFocusNode }: { node: AkNode; validation: ValidationResult; onFocusNode: (id: string) => void }) {
  const def = getComponent(node.data.kind)!;
  const cat = categoryOf(node.data.kind)!;
  const updateConfig = useBuilder((s) => s.updateConfig);
  const updateLabel = useBuilder((s) => s.updateLabel);
  const duplicate = useBuilder((s) => s.duplicateNodes);
  const del = useBuilder((s) => s.deleteNodes);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const cfg = node.data.config;
  const nodesAll = useBuilder((s) => s.nodes);
  const edgesAll = useBuilder((s) => s.edges);
  const stateVars = useBuilder((s) => s.stateVars);
  const contextVars = useBuilder((s) => s.contextVars);
  const variables = workflowVariables(toWorkflow(nodesAll, edgesAll, stateVars, contextVars));
  const usesTemplates = node.data.kind.startsWith("graph.") && node.data.kind !== "graph.tools" && node.data.kind !== "graph.code";

  const visible = def.fields.filter((f) => !f.showIf || f.showIf.equals.includes(cfg[f.showIf.key] as string));
  const basic = visible.filter((f) => !f.advanced);
  const advanced = visible.filter((f) => f.advanced);
  const issues = validation.issues.filter((i) => i.nodeId === node.id);
  const run = useBuilder((s) => s.runs[node.id]);
  const allRuns = useBuilder((s) => s.runs);
  // Tool components: show the calls agents made to this tool.
  const toolName = def.provides === "tool" ? String(cfg.name ?? "") : "";
  const toolCalls = toolName
    ? Object.values(allRuns).flatMap((r) => (r.tools ?? []).filter((t) => t.name === toolName || t.name.endsWith(`_${toolName}`)))
    : [];
  const hasOutput = !!run || toolCalls.length > 0;
  const [tab, setTab] = useState<"configure" | "output">(hasOutput ? "output" : "configure");
  const view = hasOutput ? tab : "configure";

  return (
    <div className="pb-8">
      <div className="border-b border-line p-4">
        <div className="flex items-start gap-3">
          <ComponentMark def={def} size="lg" />
          <div className="min-w-0 flex-1">
            <input
              value={node.data.label}
              onChange={(e) => updateLabel(node.id, e.target.value)}
              aria-label="Component label"
              className="-mx-1 w-full rounded-md bg-transparent px-1 text-[15px] font-semibold hover:bg-hover focus:bg-subtle focus:outline-none"
            />
            <div className="text-[12px] text-faint">
              {cat.label} · {def.label}
            </div>
          </div>
        </div>
        <p className="mt-3 text-[12.5px] leading-relaxed text-muted">{def.description}</p>
        {def.availability !== "ready" && (
          <div className={cn("mt-3 flex gap-2 rounded-lg px-3 py-2 text-[12px] leading-snug", def.availability === "planned" ? "bg-warn/10 text-warn" : "bg-subtle text-muted")}>
            <Info className="mt-0.5 size-3.5 shrink-0" />
            <span>{def.availabilityNote ?? "Runs in exported code. Not available in the in-app test runner."}</span>
          </div>
        )}
        {def.availability === "ready" && def.availabilityNote && <p className="mt-2 text-[11.5px] text-faint">{def.availabilityNote}</p>}
        {issues.length > 0 && (
          <div className="mt-3">
            <IssueList validation={{ ...validation, issues }} onFocusNode={onFocusNode} />
          </div>
        )}
      </div>

      {hasOutput && (
        <div className="flex gap-1 border-b border-line px-4 py-2" role="tablist">
          {(["output", "configure"] as const).map((t) => (
            <button
              key={t}
              role="tab"
              aria-selected={view === t}
              onClick={() => setTab(t)}
              className={cn("rounded-md px-2.5 py-1 text-[12.5px] font-medium capitalize transition-colors", view === t ? "bg-hover text-fg" : "text-muted hover:text-fg")}
            >
              {t === "output" ? "Run output" : "Configure"}
            </button>
          ))}
        </div>
      )}
      {view === "output" ? (
        <RunOutput run={run} toolCalls={toolCalls} nodeId={node.id} />
      ) : (
      <>
      {def.slots && def.slots.length > 0 && <Connections node={node} slots={def.slots} onFocusNode={onFocusNode} />}

      {usesTemplates && <PlaceholderHint variables={variables} />}
      {basic.length > 0 && (
        <div className="space-y-4 border-b border-line p-4">
          {basic.map((f) => (
            <FieldEditor key={f.key} id={`${node.id}-${f.key}`} field={f} value={cfg[f.key]} onChange={(v) => updateConfig(node.id, { [f.key]: v })} onPatch={(patch) => updateConfig(node.id, patch)} variables={variables} />
          ))}
        </div>
      )}
      {advanced.length > 0 && (
        <div className="border-b border-line">
          <button onClick={() => setShowAdvanced((v) => !v)} className="flex w-full items-center gap-1.5 px-4 py-3 text-[12px] font-semibold text-muted hover:text-fg" aria-expanded={showAdvanced}>
            <ChevronRight className={cn("size-3.5 transition-transform", showAdvanced && "rotate-90")} /> Advanced settings
            <span className="font-normal text-faint">({advanced.length})</span>
          </button>
          {showAdvanced && (
            <div className="space-y-4 px-4 pb-4">
              {advanced.map((f) => (
                <FieldEditor key={f.key} id={`${node.id}-${f.key}`} field={f} value={cfg[f.key]} onChange={(v) => updateConfig(node.id, { [f.key]: v })} onPatch={(patch) => updateConfig(node.id, patch)} variables={variables} />
              ))}
            </div>
          )}
        </div>
      )}
      {def.fields.length === 0 && <p className="border-b border-line p-4 text-[12.5px] text-muted">This component has no settings.</p>}

      <div className="border-b border-line p-4">
        <div className="mb-1 text-[12px] font-medium text-faint">When to use</div>
        <p className="text-[12.5px] leading-relaxed text-muted">{def.usage}</p>
      </div>

      </>
      )}

      <div className="flex gap-2 p-4">
        <Button size="sm" variant="outline" onClick={() => duplicate([node.id])}>
          <Copy /> Duplicate
        </Button>
        <Button size="sm" variant="outline" className="text-err hover:text-err" onClick={() => del([node.id])}>
          <Trash2 /> Delete
        </Button>
      </div>
    </div>
  );
}

/** What a step received and produced in the last test run, including tool calls. */
function RunOutput({ run, toolCalls, nodeId }: { run?: NodeRun; toolCalls: ToolActivity[]; nodeId?: string }) {
  const tools = run?.tools?.length ? run.tools : toolCalls;
  const status = run?.status;
  return (
    <div className="space-y-4 border-b border-line p-4">
      {run && (
        <div className="flex items-center justify-between text-[12px]">
          <span className={cn("inline-flex items-center gap-1.5 font-medium", status === "error" ? "text-err" : status === "success" ? "text-ok" : "text-muted")}>
            {status === "error" ? <AlertCircle className="size-3.5" /> : <CheckCircle2 className="size-3.5" />}
            {status === "success" ? "Completed" : status === "running" ? "Running…" : status === "waiting" ? "Waiting for approval" : status === "skipped" ? "Skipped" : "Failed"}
          </span>
          <span className="flex items-center gap-2">
            {run.durationMs !== undefined && <span className="font-mono text-faint">{(run.durationMs / 1000).toFixed(2)}s</span>}
            {run.status !== "running" && run.status !== "skipped" && nodeId && (
              <button className="rounded-md px-1.5 py-0.5 font-medium text-accent hover:bg-accent-soft" onClick={() => useBuilder.getState().openOutput(nodeId)}>
                View JSON
              </button>
            )}
          </span>
        </div>
      )}
      {run?.detail && <p className="text-[12px] text-muted">{run.detail}</p>}
      {run?.error && <Block label="Error" text={run.error} tone="err" />}
      {run?.input !== undefined && run.input !== "" && <Block label="Input" text={run.input} />}
      {(run?.output || run?.live) && <Block label="Output" text={run.output ?? run.live ?? ""} />}
      {tools.length > 0 && (
        <div>
          <div className="mb-1.5 text-[12px] font-medium text-faint">Tool calls ({tools.length})</div>
          <div className="space-y-2">
            {tools.map((t, i) => (
              <details key={`${t.callId}-${i}`} className="group rounded-lg border border-line bg-bg" open={tools.length <= 2}>
                <summary className="flex cursor-pointer list-none items-center gap-2 px-3 py-2 text-[12.5px]">
                  <ChevronRight className="size-3.5 text-faint transition-transform group-open:rotate-90" />
                  <span className="font-mono">{t.name}</span>
                  {t.source && <span className="text-[11px] text-faint">via {t.source}</span>}
                  <span className={cn("ml-auto text-[11px]", t.status === "error" ? "text-err" : t.status === "approval" ? "text-warn" : "text-faint")}>
                    {t.status === "running" ? "running" : t.status === "writing" ? "writing" : t.status === "approval" ? "needs approval" : t.status === "error" ? "error" : "done"}
                  </span>
                </summary>
                <div className="space-y-2 border-t border-line px-3 py-2.5">
                  <Block label="Arguments" text={pretty(t.args)} mono />
                  {t.output !== undefined && <Block label="Result" text={pretty(t.output)} mono />}
                </div>
              </details>
            ))}
          </div>
        </div>
      )}
      {!run && !tools.length && <p className="text-[12.5px] text-muted">Run the workflow to see what this step does.</p>}
    </div>
  );
}

const pretty = (text: string) => {
  try {
    return JSON.stringify(JSON.parse(text), null, 2);
  } catch {
    return text;
  }
};

function Block({ label, text, mono, tone }: { label: string; text: string; mono?: boolean; tone?: "err" }) {
  const [copied, setCopied] = useState(false);
  return (
    <div>
      <div className="mb-1 flex items-center justify-between">
        <span className="text-[12px] font-medium text-faint">{label}</span>
        <button
          onClick={() => {
            void navigator.clipboard.writeText(text);
            setCopied(true);
            setTimeout(() => setCopied(false), 1200);
          }}
          className="text-[11px] text-faint hover:text-fg"
        >
          {copied ? "Copied" : "Copy"}
        </button>
      </div>
      <pre className={cn("max-h-72 overflow-auto rounded-lg border border-line bg-bg p-2.5 text-[12px] leading-relaxed break-words whitespace-pre-wrap", mono ? "font-mono text-[11.5px]" : "font-sans", tone === "err" ? "text-err" : "text-fg")}>{text || "—"}</pre>
    </div>
  );
}

/** Lists what's attached to each slot, with one-click "add & connect". */
function Connections({ node, slots, onFocusNode }: { node: AkNode; slots: PortDef[]; onFocusNode: (id: string) => void }) {
  const nodes = useBuilder((s) => s.nodes);
  const edges = useBuilder((s) => s.edges);
  const addNode = useBuilder((s) => s.addNode);
  const deleteEdge = useBuilder((s) => s.deleteEdge);

  return (
    <div className="space-y-3 border-b border-line p-4">
      <div className="text-[12px] font-medium text-faint">Connected resources</div>
      {slots.map((slot) => {
        const attached = edges
          .filter((e) => e.target === node.id && e.targetHandle === slot.id)
          .map((e) => ({ edge: e, node: nodes.find((n) => n.id === e.source) }))
          .filter((x): x is { edge: typeof x.edge; node: AkNode } => !!x.node);
        const options = COMPONENTS.filter((d) => d.provides === slot.kind && (slot.kind !== "agent" || d.type === "agent.sub"));
        const canAdd = slot.multiple || attached.length === 0;
        return (
          <div key={slot.id}>
            <div className="mb-1 flex items-center justify-between">
              <span className="text-[12px] font-medium">
                {slot.label}
                {slot.required && <span className="ml-0.5 text-accent">*</span>}
              </span>
              <AddMenu
                options={options}
                label={canAdd ? "Add" : "Replace"}
                onPick={(type) => {
                  const offset = attached.length;
                  addNode(type, { x: node.position.x + (offset - 0.5) * 280 + slots.indexOf(slot) * 40, y: node.position.y + 300 }, { connectTo: { nodeId: node.id, slot: slot.id } });
                }}
              />
            </div>
            {attached.length === 0 ? (
              <p className={cn("rounded-lg border border-dashed px-2.5 py-1.5 text-[12px]", slot.required ? "border-err/40 text-err/80" : "border-line text-faint")}>
                {slot.required ? "Required — " : ""}Drag from a {slot.kind} node&apos;s top handle, or use Add.
              </p>
            ) : (
              <div className="space-y-1">
                {attached.map(({ edge, node: src }) => {
                  const d = getComponent(src.data.kind);
                  return (
                    <div key={edge.id} className="group flex items-center gap-2 rounded-lg border border-line bg-subtle px-2 py-1.5">
                      <span className="grid size-5 place-items-center rounded" style={{ color: categoryOf(src.data.kind)?.color }}>
                        <NodeIcon name={d?.icon ?? ""} className="size-3.5" />
                      </span>
                      <button onClick={() => onFocusNode(src.id)} className="min-w-0 flex-1 truncate text-left text-[12.5px] hover:text-accent">
                        {src.data.label}
                        {src.data.kind.startsWith("model.") && <span className="ml-1 text-faint">{String(src.data.config.customModel || src.data.config.model)}</span>}
                      </button>
                      <button onClick={() => onFocusNode(src.id)} className="text-faint opacity-0 group-hover:opacity-100 hover:text-fg" aria-label={`Configure ${src.data.label}`}>
                        <ArrowUpRight className="size-3.5" />
                      </button>
                      <button onClick={() => deleteEdge(edge.id)} className="text-faint opacity-0 group-hover:opacity-100 hover:text-err" aria-label="Disconnect">
                        <Trash2 className="size-3.5" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

function AddMenu({ options, onPick, label }: { options: ComponentDef[]; onPick: (type: string) => void; label: string }) {
  return (
    <Menu
      trigger={(p) => (
        <button {...p} className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-accent hover:bg-accent-soft">
          <Plus className="size-3" /> {label}
        </button>
      )}
      items={options.map((o) => ({
        label: o.label,
        icon: <NodeIcon name={o.icon} />,
        onSelect: () => onPick(o.type),
        disabled: o.availability === "planned",
      }))}
    />
  );
}

/** Shows which {{placeholders}} can be used in this step's text fields. */
function PlaceholderHint({ variables }: { variables: StateVar[] }) {
  const [copied, setCopied] = useState<string | null>(null);
  const items = ["input", "last_message", ...variables.map((v) => v.name)];
  return (
    <div className="border-b border-line px-4 py-3">
      <div className="text-[11.5px] font-medium text-muted">Insert values into text with placeholders — click to copy:</div>
      <div className="mt-2 flex flex-wrap gap-1.5">
        {items.map((k) => (
          <button
            key={k}
            onClick={() => {
              navigator.clipboard?.writeText(`{{${k}}}`).catch(() => {});
              setCopied(k);
              setTimeout(() => setCopied(null), 1000);
            }}
            title={k === "input" ? "The user's message" : k === "last_message" ? "The most recent message in the conversation" : variables.find((v) => v.name === k)?.description ?? "Workflow variable"}
            className="rounded-md border border-line bg-subtle px-1.5 py-0.5 font-mono text-[11px] text-muted hover:border-accent hover:text-accent"
          >
            {copied === k ? "copied" : `{{${k}}}`}
          </button>
        ))}
      </div>
    </div>
  );
}

/** Declare workflow variables; variables written by steps appear automatically. */
function VariablesPanel() {
  const nodes = useBuilder((s) => s.nodes);
  const edges = useBuilder((s) => s.edges);
  const stateVars = useBuilder((s) => s.stateVars);
  const setStateVars = useBuilder((s) => s.setStateVars);
  const all = workflowVariables(toWorkflow(nodes, edges, stateVars));
  const declared = new Set(stateVars.map((v) => toIdent(v.name, "")));
  const implied = all.filter((v) => !declared.has(v.name));
  const update = (i: number, patch: Partial<StateVar>) => setStateVars(stateVars.map((v, j) => (j === i ? { ...v, ...patch } : v)));

  return (
    <div>
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[12px] font-medium text-faint">
          <Variable className="size-3.5" /> Variables
        </span>
        <button
          onClick={() => {
            let name = "variable";
            let i = 2;
            const taken = new Set(all.map((v) => v.name));
            while (taken.has(name)) name = `variable_${i++}`;
            setStateVars([...stateVars, { name, type: "text", description: "" }]);
          }}
          className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-accent hover:bg-accent-soft"
        >
          <Plus className="size-3" /> Add
        </button>
      </div>
      {all.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-3 py-2.5 text-[12px] leading-relaxed text-muted">
          Variables hold data between steps — like a topic, a score or a summary. Steps that save to a variable create it automatically.
        </p>
      ) : (
        <div className="space-y-1.5">
          {stateVars.map((v, i) => {
            const clash = RESERVED_NAMES.has(toIdent(v.name, ""));
            return (
              <div key={i} className="rounded-lg border border-line bg-subtle p-2">
                <div className="flex items-center gap-1.5">
                  <Input
                    value={v.name}
                    onChange={(e) => update(i, { name: e.target.value.replace(/[^a-zA-Z0-9_]/g, "_") })}
                    aria-label="Variable name"
                    className={cn("h-7 flex-1 font-mono text-[12px]", clash && "border-err")}
                  />
                  <Select
                    value={v.type}
                    onChange={(e) => {
                      const type = e.target.value as StateVarType;
                      update(i, { type, reducer: REDUCERS_FOR[type].includes(reducerOf(v)) ? v.reducer : "replace" });
                    }}
                    aria-label="Type"
                    className="h-7 w-28 text-[12px]"
                  >
                    {Object.entries(TYPE_LABELS).map(([k, l]) => (
                      <option key={k} value={k}>
                        {l}
                      </option>
                    ))}
                  </Select>
                  <button onClick={() => setStateVars(stateVars.filter((_, j) => j !== i))} className="text-faint hover:text-err" aria-label={`Remove ${v.name}`}>
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
                <Input value={v.description ?? ""} onChange={(e) => update(i, { description: e.target.value })} placeholder="What it holds (optional)" aria-label="Description" className="mt-1.5 h-7 text-[12px]" />
                {REDUCERS_FOR[v.type].length > 1 && (
                  <div className="mt-1.5 flex items-center gap-1.5">
                    <Select value={reducerOf(v)} onChange={(e) => update(i, { reducer: e.target.value as StateReducer })} aria-label="Combine updates" className="h-7 flex-1 text-[12px]">
                      {REDUCERS_FOR[v.type].map((r) => (
                        <option key={r} value={r}>
                          {REDUCER_LABELS[r]}
                        </option>
                      ))}
                    </Select>
                  </div>
                )}
                {v.reducer && v.reducer !== "replace" && <p className="mt-1 text-[11px] text-faint">When several steps write “{v.name}”, LangGraph combines them with this rule.</p>}
                {clash && <p className="mt-1 text-[11px] text-err">“{v.name}” is reserved — pick another name.</p>}
              </div>
            );
          })}
          {implied.map((v) => (
            <div key={v.name} className="flex items-center gap-2 rounded-lg border border-dashed border-line px-2 py-1.5 text-[12px]">
              <span className="font-mono">{v.name}</span>
              <span className="text-faint">· {TYPE_LABELS[v.type]}</span>
              <span className="ml-auto truncate text-[11px] text-faint">{v.description}</span>
            </div>
          ))}
        </div>
      )}
      <RunContextPanel />
    </div>
  );
}

/** Values supplied per run (LangGraph runtime context) instead of being saved in state. */
function RunContextPanel() {
  const contextVars = useBuilder((s) => s.contextVars);
  const setContextVars = useBuilder((s) => s.setContextVars);
  const stateVars = useBuilder((s) => s.stateVars);
  const update = (i: number, patch: Partial<ParamDef>) => setContextVars(contextVars.map((v, j) => (j === i ? { ...v, ...patch } : v)));
  const variableNames = new Set(workflowVariables(toWorkflow([], [], stateVars, contextVars)).map((v) => v.name));

  return (
    <div className="mt-5 border-t border-line pt-4">
      <div className="mb-2 flex items-center justify-between">
        <span className="flex items-center gap-1.5 text-[12px] font-medium text-faint" title="LangGraph runtime context: passed when the graph runs, never written to state.">
          <Braces className="size-3.5" /> Run context
        </span>
        <button
          onClick={() => {
            let name = "user_id";
            let i = 2;
            const taken = new Set([...contextVars.map((v) => v.name), ...variableNames]);
            while (taken.has(name)) name = `user_id_${i++}`;
            setContextVars([...contextVars, { name, type: "string", description: "" }]);
          }}
          className="inline-flex items-center gap-0.5 rounded-md px-1.5 py-0.5 text-[11.5px] font-medium text-accent hover:bg-accent-soft"
        >
          <Plus className="size-3" /> Add
        </button>
      </div>
      {contextVars.length === 0 ? (
        <p className="rounded-lg border border-dashed border-line px-3 py-2.5 text-[12px] leading-relaxed text-muted">
          Values supplied per run instead of typed by the user — user ID, tenant, feature flags. Steps read them with {"{{user_id}}"} placeholders; the Test panel asks for them each run.
        </p>
      ) : (
        <div className="space-y-1.5">
          {contextVars.map((v, i) => {
            const clash = variableNames.has(toIdent(v.name, ""));
            return (
              <div key={i} className="rounded-lg border border-line bg-subtle p-2">
                <div className="flex items-center gap-1.5">
                  <Input
                    value={v.name}
                    onChange={(e) => update(i, { name: e.target.value.replace(/[^a-zA-Z0-9_]/g, "_") })}
                    aria-label="Context name"
                    className={cn("h-7 flex-1 font-mono text-[12px]", clash && "border-err")}
                  />
                  <Select value={v.type} onChange={(e) => update(i, { type: e.target.value as ParamDef["type"] })} aria-label="Context type" className="h-7 w-24 text-[12px]">
                    <option value="string">Text</option>
                    <option value="number">Number</option>
                    <option value="boolean">Yes / No</option>
                  </Select>
                  <button onClick={() => setContextVars(contextVars.filter((_, j) => j !== i))} className="text-faint hover:text-err" aria-label={`Remove ${v.name}`}>
                    <Trash2 className="size-3.5" />
                  </button>
                </div>
                <Input value={v.description ?? ""} onChange={(e) => update(i, { description: e.target.value })} placeholder="What it means (optional)" aria-label="Context description" className="mt-1.5 h-7 text-[12px]" />
                {clash && <p className="mt-1 text-[11px] text-err">A variable already has this name — pick another.</p>}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
