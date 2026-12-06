"use client";

import { create } from "zustand";
import { applyEdgeChanges, applyNodeChanges, type Edge, type EdgeChange, type Node, type NodeChange, type Connection } from "@xyflow/react";
import { getComponent, flowOutputs } from "../workflow/registry";
import type { ParamDef, PortKind, StateVar, Workflow, WorkflowEdge, WorkflowNode } from "../workflow/types";
import { uid } from "../utils";
import { logActivity } from "../store/history";
import { getSettings } from "../store/settings";
import type { RunEvent, RunMessage, RunRequest } from "../runtime/events";

export interface AkNodeData extends Record<string, unknown> {
  kind: string;
  label: string;
  config: Record<string, unknown>;
}
export type AkNode = Node<AkNodeData, "ak">;
export type AkEdge = Edge<{ resource?: boolean }>;

export type NodeRunStatus = "running" | "success" | "error" | "skipped" | "waiting";
export interface ToolActivity {
  callId: string;
  name: string;
  args: string;
  source?: string;
  /** writing: the model is still streaming the arguments */
  status: "writing" | "approval" | "running" | "done" | "error";
  output?: string;
}

export interface TokenUsage {
  input: number;
  output: number;
  total: number;
  /** Number of model calls */
  calls: number;
}

/** One row of the live event stream (consecutive deltas are merged). */
export interface StreamEntry {
  seq: number;
  at: number;
  nodeId?: string;
  kind: "token" | "reasoning" | "tool_args" | "tool_start" | "tool_end" | "usage" | "step" | "custom" | "node_start" | "node_end" | "node_error" | "log" | "interrupt" | "done" | "fatal";
  source?: string;
  title: string;
  text: string;
}

const MAX_STREAM = 4000;

export interface NodeRun {
  status: NodeRunStatus;
  /** What the step received (latest message) */
  input?: string;
  output?: string;
  detail?: string;
  durationMs?: number;
  error?: string;
  /** Text streamed so far while the node runs */
  live?: string;
  /** Tool calls made by this node (and its sub-agents) */
  tools?: ToolActivity[];
  /** Model reasoning streamed so far */
  reasoning?: string;
  /** Token usage across this node's model calls */
  usage?: TokenUsage;
  /** Internal step currently running (e.g. model_request, tools) */
  step?: string;
  /** Live text of each sub-agent, by name */
  agents?: Record<string, string>;
  /** Structured result: variables set, messages added, steps it continued to */
  data?: { vars?: Record<string, unknown>; messages?: RunMessage[]; next?: string[] };
}

interface Snapshot {
  nodes: AkNode[];
  edges: AkEdge[];
  stateVars: StateVar[];
  contextVars: ParamDef[];
}

/** Where the component picker was opened from, and what it should connect to. */
export interface PickerRequest {
  /** Screen position to anchor the picker */
  x: number;
  y: number;
  /** "flow": add the next step after `nodeId`'s `handle`; "slot": fill `nodeId`'s resource slot; "free": just add */
  mode: "flow" | "slot" | "free";
  nodeId?: string;
  handle?: string;
  kind?: PortKind;
  /** Canvas position for the new node */
  position: { x: number; y: number };
}

interface BuilderState {
  projectId: string | null;
  projectName: string;
  nodes: AkNode[];
  edges: AkEdge[];
  /** Declared workflow variables */
  stateVars: StateVar[];
  setStateVars: (vars: StateVar[]) => void;
  /** Per-run context keys (LangGraph contextSchema) */
  contextVars: ParamDef[];
  setContextVars: (vars: ParamDef[]) => void;
  past: Snapshot[];
  future: Snapshot[];
  /** bumps on every content change; drives autosave */
  revision: number;
  lastCoalesceKey: string | null;
  lastCoalesceAt: number;
  runs: Record<string, NodeRun>;
  runEvents: RunEvent[];
  /** Live event stream (Event Streaming v3), deltas merged per row */
  stream: StreamEntry[];
  runStartedAt: number;
  activeEdges: string[];
  highlight: string | null;
  picker: PickerRequest | null;
  openPicker: (p: PickerRequest | null) => void;
  /** State saved before each step of the last run, by node id (time travel) */
  checkpoints: Record<string, Extract<RunEvent, { type: "checkpoint" }>>;
  /** A replay the output viewer asked the test panel to start */
  pendingReplay: NonNullable<RunRequest["replay"]> | null;
  requestReplay: (r: NonNullable<RunRequest["replay"]> | null) => void;
  /** Node whose run output is shown in the output viewer */
  outputNode: string | null;
  openOutput: (id: string | null) => void;
  /** Canvas detail level (semantic zoom): 0 chips, 1 focused, 2 full */
  zoomTier: 0 | 1 | 2;
  setZoomTier: (t: 0 | 1 | 2) => void;
  /** Alt held: hovering a step explains it in plain language */
  explain: boolean;
  setExplain: (v: boolean) => void;

  load: (projectId: string, name: string, wf: Workflow) => void;
  setName: (name: string) => void;
  onNodesChange: (changes: NodeChange<AkNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<AkEdge>[]) => void;
  connect: (c: Connection) => void;
  /** Drag an edge's end onto another handle instead of deleting and redrawing it */
  reconnectEdge: (id: string, c: Connection) => void;
  addNode: (type: string, position: { x: number; y: number }, opts?: { connectTo?: { nodeId: string; slot: string } }) => string | null;
  updateConfig: (id: string, patch: Record<string, unknown>) => void;
  updateLabel: (id: string, label: string) => void;
  deleteNodes: (ids: string[]) => void;
  deleteEdge: (id: string) => void;
  duplicateNodes: (ids: string[]) => void;
  setPositions: (positions: Record<string, { x: number; y: number }>) => void;
  checkpoint: (key?: string) => void;
  undo: () => void;
  redo: () => void;
  select: (ids: string[]) => void;
  setHighlight: (id: string | null) => void;
  resetRun: () => void;
  applyRunEvent: (e: RunEvent) => void;
  /** Applies many events in one state update (used for high-frequency token streams). */
  applyRunEvents: (events: RunEvent[]) => void;
}

const MAX_HISTORY = 80;

export function toAkNode(n: WorkflowNode): AkNode {
  return { id: n.id, type: "ak", position: n.position, data: { kind: n.type, label: n.data.label, config: n.data.config } };
}

export function toAkEdge(e: WorkflowEdge): AkEdge {
  const resource = e.sourceHandle === "provides";
  return { id: e.id, source: e.source, sourceHandle: e.sourceHandle, target: e.target, targetHandle: e.targetHandle, type: "ak", className: resource ? "resource" : undefined, data: { resource } };
}

export function toWorkflow(nodes: AkNode[], edges: AkEdge[], state: StateVar[] = [], context: ParamDef[] = []): Workflow {
  return {
    state,
    ...(context.length ? { context } : {}),
    nodes: nodes.map((n) => ({ id: n.id, type: n.data.kind, position: { x: Math.round(n.position.x), y: Math.round(n.position.y) }, data: { label: n.data.label, config: n.data.config } })),
    edges: edges.map((e) => ({ id: e.id, source: e.source, sourceHandle: e.sourceHandle ?? "out", target: e.target, targetHandle: e.targetHandle ?? "in" })),
  };
}

/** The port kind behind a handle, used to validate connections. */
export function handleKind(node: AkNode | undefined, handleId: string | null | undefined, side: "source" | "target"): PortKind | null {
  if (!node) return null;
  const def = getComponent(node.data.kind);
  if (!def) return null;
  if (side === "source") {
    if (handleId === "provides") return def.provides ?? null;
    return flowOutputs(node.data.kind, node.data.config).some((h) => h.id === handleId) ? "flow" : null;
  }
  if (handleId === "in") return def.flowIn ? "flow" : null;
  return def.slots?.find((s) => s.id === handleId)?.kind ?? null;
}

export function isValidConnection(nodes: AkNode[], c: Connection | AkEdge) {
  if (c.source === c.target) return false;
  const s = nodes.find((n) => n.id === c.source);
  const t = nodes.find((n) => n.id === c.target);
  const sk = handleKind(s, c.sourceHandle, "source");
  const tk = handleKind(t, c.targetHandle, "target");
  return !!sk && sk === tk;
}

/**
 * When a connection is dropped on a node body instead of a handle, find the
 * handle on that node that fits. `fromType` is the side the drag started on.
 */
export function findCompatibleConnection(
  nodes: AkNode[],
  edges: AkEdge[],
  from: { nodeId: string; handleId: string | null; type: "source" | "target" },
  toNodeId: string,
): Connection | null {
  if (from.nodeId === toNodeId) return null;
  const fromNode = nodes.find((n) => n.id === from.nodeId);
  const toNode = nodes.find((n) => n.id === toNodeId);
  if (!fromNode || !toNode) return null;
  const toDef = getComponent(toNode.data.kind);
  if (!toDef) return null;
  if (from.type === "source") {
    const kind = handleKind(fromNode, from.handleId, "source");
    if (!kind) return null;
    if (kind === "flow") return toDef.flowIn ? { source: from.nodeId, sourceHandle: from.handleId, target: toNodeId, targetHandle: "in" } : null;
    const slots = (toDef.slots ?? []).filter((s) => s.kind === kind);
    if (!slots.length) return null;
    // Prefer an empty slot, then one that accepts several connections.
    const filled = (id: string) => edges.some((e) => e.target === toNodeId && e.targetHandle === id);
    const slot = slots.find((s) => !filled(s.id)) ?? slots.find((s) => s.multiple) ?? slots[0];
    return { source: from.nodeId, sourceHandle: from.handleId, target: toNodeId, targetHandle: slot.id };
  }
  const kind = handleKind(fromNode, from.handleId, "target");
  if (!kind) return null;
  if (kind === "flow") {
    const out = flowOutputs(toNode.data.kind, toNode.data.config)[0];
    return out ? { source: toNodeId, sourceHandle: out.id, target: from.nodeId, targetHandle: from.handleId } : null;
  }
  return toDef.provides === kind ? { source: toNodeId, sourceHandle: "provides", target: from.nodeId, targetHandle: from.handleId } : null;
}

function projectMeta() {
  const s = useBuilder.getState();
  return { projectId: s.projectId ?? undefined, projectName: s.projectName };
}

export const useBuilder = create<BuilderState>((set, get) => ({
  projectId: null,
  projectName: "",
  nodes: [],
  edges: [],
  stateVars: [],
  setStateVars: (vars) => {
    get().checkpoint("state-vars");
    set((s) => ({ stateVars: vars, revision: s.revision + 1 }));
  },
  contextVars: [],
  setContextVars: (vars) => {
    get().checkpoint("context-vars");
    set((s) => ({ contextVars: vars, revision: s.revision + 1 }));
  },
  past: [],
  future: [],
  revision: 0,
  lastCoalesceKey: null,
  lastCoalesceAt: 0,
  runs: {},
  runEvents: [],
  stream: [],
  runStartedAt: 0,
  activeEdges: [],
  highlight: null,
  picker: null,
  openPicker: (p) => set({ picker: p }),
  outputNode: null,
  openOutput: (id) => set({ outputNode: id }),
  zoomTier: 2,
  setZoomTier: (t) => {
    if (get().zoomTier !== t) set({ zoomTier: t });
  },
  explain: false,
  setExplain: (v) => {
    if (get().explain !== v) set({ explain: v });
  },
  checkpoints: {},
  pendingReplay: null,
  requestReplay: (r) => set({ pendingReplay: r, outputNode: null }),

  load: (projectId, name, wf) =>
    set({
      projectId,
      projectName: name,
      nodes: wf.nodes.map(toAkNode),
      edges: wf.edges.map(toAkEdge),
      stateVars: wf.state ?? [],
      contextVars: wf.context ?? [],
      past: [],
      future: [],
      revision: 0,
      runs: {},
      runEvents: [],
      stream: [],
      activeEdges: [],
      outputNode: null,
      checkpoints: {},
    }),

  setName: (name) => set({ projectName: name }),

  checkpoint: (key) => {
    const { nodes, edges, stateVars, contextVars, past, lastCoalesceKey, lastCoalesceAt } = get();
    const now = Date.now();
    if (key && key === lastCoalesceKey && now - lastCoalesceAt < 1200) {
      set({ lastCoalesceAt: now });
      return;
    }
    set({ past: [...past.slice(-MAX_HISTORY + 1), { nodes, edges, stateVars, contextVars }], future: [], lastCoalesceKey: key ?? null, lastCoalesceAt: now });
  },

  undo: () => {
    const { past, future, nodes, edges, stateVars, contextVars, revision } = get();
    const prev = past.at(-1);
    if (!prev) return;
    set({ past: past.slice(0, -1), future: [{ nodes, edges, stateVars, contextVars }, ...future], nodes: prev.nodes, edges: prev.edges, stateVars: prev.stateVars, contextVars: prev.contextVars, revision: revision + 1, lastCoalesceKey: null });
  },

  redo: () => {
    const { past, future, nodes, edges, stateVars, contextVars, revision } = get();
    const next = future[0];
    if (!next) return;
    set({ past: [...past, { nodes, edges, stateVars, contextVars }], future: future.slice(1), nodes: next.nodes, edges: next.edges, stateVars: next.stateVars, contextVars: next.contextVars, revision: revision + 1, lastCoalesceKey: null });
  },

  onNodesChange: (changes) => {
    const meaningful = changes.some((c) => c.type === "remove" || (c.type === "position" && c.dragging === false));
    const removing = changes.filter((c) => c.type === "remove").map((c) => (c as { id: string }).id);
    if (removing.length) {
      get().deleteNodes(removing);
      changes = changes.filter((c) => c.type !== "remove");
    }
    const dragStart = changes.some((c) => c.type === "position" && c.dragging === true) && !get().nodes.some((n) => n.dragging);
    if (dragStart) get().checkpoint();
    set((s) => ({ nodes: applyNodeChanges(changes, s.nodes), revision: meaningful ? s.revision + 1 : s.revision }));
  },

  onEdgesChange: (changes) => {
    const removing = changes.filter((c) => c.type === "remove");
    if (removing.length) get().checkpoint();
    set((s) => ({ edges: applyEdgeChanges(changes, s.edges), revision: removing.length ? s.revision + 1 : s.revision }));
    if (removing.length) logActivity({ type: "workflow.changed", ...projectMeta(), detail: `Removed ${removing.length} connection${removing.length > 1 ? "s" : ""}`, status: "info" });
  },

  connect: (c) => {
    const { nodes, edges } = get();
    if (!isValidConnection(nodes, c)) return;
    const target = nodes.find((n) => n.id === c.target)!;
    const def = getComponent(target.data.kind);
    const slot = def?.slots?.find((s) => s.id === c.targetHandle);
    const exists = edges.some((e) => e.source === c.source && e.target === c.target && e.sourceHandle === c.sourceHandle && e.targetHandle === c.targetHandle);
    if (exists) return;
    get().checkpoint();
    let next = edges;
    // Single-value slots (e.g. Model) replace the previous connection.
    if (slot && !slot.multiple) next = next.filter((e) => !(e.target === c.target && e.targetHandle === c.targetHandle));
    const edge = toAkEdge({ id: uid("e"), source: c.source!, sourceHandle: c.sourceHandle ?? "out", target: c.target!, targetHandle: c.targetHandle ?? "in" });
    set((s) => ({ edges: [...next, edge], revision: s.revision + 1 }));
    const src = nodes.find((n) => n.id === c.source);
    logActivity({ type: "workflow.changed", ...projectMeta(), detail: `Connected ${src?.data.label} → ${target.data.label}`, status: "info" });
  },

  addNode: (type, position, opts) => {
    const def = getComponent(type);
    if (!def) return null;
    get().checkpoint();
    const settings = getSettings();
    const config = structuredClone(def.defaults);
    if (type === `model.${settings.defaultProvider}`) {
      config.model = settings.defaultModel;
    }
    if (type === "mcp.server" && settings.mcpDefaultUrl) config.url = settings.mcpDefaultUrl;
    // Keep agent / tool names unique on the canvas.
    if (typeof config.name === "string") {
      const names = new Set(get().nodes.map((n) => String(n.data.config.name ?? "")));
      let name = config.name as string;
      let i = 2;
      while (names.has(name)) name = `${config.name}_${i++}`;
      config.name = name;
    }
    const id = uid(type.split(".")[0]);
    const node: AkNode = { id, type: "ak", position, data: { kind: type, label: def.label, config }, selected: true };
    set((s) => ({ nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), node], revision: s.revision + 1 }));
    if (opts?.connectTo) {
      get().connect({ source: id, sourceHandle: "provides", target: opts.connectTo.nodeId, targetHandle: opts.connectTo.slot });
      // merge the connect checkpoint with the add
      set((s) => ({ past: s.past.slice(0, -1) }));
    }
    logActivity({ type: "component.added", ...projectMeta(), detail: `Added ${def.label}`, status: "info" });
    return id;
  },

  updateConfig: (id, patch) => {
    get().checkpoint(`cfg:${id}:${Object.keys(patch).join(",")}`);
    set((s) => ({
      nodes: s.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, config: { ...n.data.config, ...patch } } } : n)),
      revision: s.revision + 1,
    }));
    // Drop edges that point at branches which no longer exist.
    const node = get().nodes.find((n) => n.id === id);
    if (node && getComponent(node.data.kind)?.branchesFrom) {
      const valid = new Set(flowOutputs(node.data.kind, node.data.config).map((h) => h.id));
      set((s) => ({ edges: s.edges.filter((e) => e.source !== id || e.sourceHandle === "provides" || valid.has(e.sourceHandle ?? "")) }));
    }
    logActivity({ type: "project.edited", ...projectMeta(), detail: `Configured ${node?.data.label ?? "a component"}`, status: "info" });
  },

  updateLabel: (id, label) => {
    get().checkpoint(`label:${id}`);
    set((s) => ({ nodes: s.nodes.map((n) => (n.id === id ? { ...n, data: { ...n.data, label } } : n)), revision: s.revision + 1 }));
  },

  deleteNodes: (ids) => {
    if (!ids.length) return;
    const { nodes } = get();
    const removed = nodes.filter((n) => ids.includes(n.id));
    get().checkpoint();
    set((s) => ({
      nodes: s.nodes.filter((n) => !ids.includes(n.id)),
      edges: s.edges.filter((e) => !ids.includes(e.source) && !ids.includes(e.target)),
      revision: s.revision + 1,
    }));
    logActivity({
      type: "component.removed",
      ...projectMeta(),
      detail: removed.length === 1 ? `Removed ${removed[0].data.label}` : `Removed ${removed.length} components`,
      status: "info",
    });
  },

  reconnectEdge: (id, c) => {
    const { nodes, edges } = get();
    if (!isValidConnection(nodes, c)) return;
    const old = edges.find((e) => e.id === id);
    if (!old) return;
    const exists = edges.some(
      (e) => e.id !== id && e.source === c.source && e.target === c.target && e.sourceHandle === (c.sourceHandle ?? "out") && e.targetHandle === (c.targetHandle ?? "in"),
    );
    if (exists) return;
    const target = nodes.find((n) => n.id === c.target)!;
    const def = getComponent(target.data.kind);
    const slot = def?.slots?.find((s) => s.id === c.targetHandle);
    get().checkpoint();
    let next = edges.filter((e) => e.id !== id);
    if (slot && !slot.multiple) next = next.filter((e) => !(e.target === c.target && e.targetHandle === c.targetHandle));
    const edge = toAkEdge({ id, source: c.source!, sourceHandle: c.sourceHandle ?? "out", target: c.target!, targetHandle: c.targetHandle ?? "in" });
    set((s) => ({ edges: [...next, edge], revision: s.revision + 1 }));
    const src = nodes.find((n) => n.id === c.source);
    logActivity({ type: "workflow.changed", ...projectMeta(), detail: `Rewired ${src?.data.label} → ${target.data.label}`, status: "info" });
  },

  deleteEdge: (id) => {
    get().checkpoint();
    set((s) => ({ edges: s.edges.filter((e) => e.id !== id), revision: s.revision + 1 }));
  },

  duplicateNodes: (ids) => {
    const { nodes, edges } = get();
    const src = nodes.filter((n) => ids.includes(n.id));
    if (!src.length) return;
    get().checkpoint();
    const map = new Map<string, string>();
    const taken = new Set(nodes.map((n) => String(n.data.config.name ?? "")));
    const copies: AkNode[] = src.map((n) => {
      const id = uid(n.data.kind.split(".")[0]);
      map.set(n.id, id);
      const config = structuredClone(n.data.config);
      if (typeof config.name === "string" && config.name) {
        let name = `${config.name}_copy`;
        let i = 2;
        while (taken.has(name)) name = `${config.name}_copy${i++}`;
        taken.add(name);
        config.name = name;
      }
      return { ...n, id, selected: true, position: { x: n.position.x + 40, y: n.position.y + 40 }, data: { ...n.data, config } };
    });
    // Copy edges that are internal to the selection.
    const copiedEdges = edges
      .filter((e) => map.has(e.source) && map.has(e.target))
      .map((e) => ({ ...e, id: uid("e"), source: map.get(e.source)!, target: map.get(e.target)!, selected: false }));
    set((s) => ({ nodes: [...s.nodes.map((n) => ({ ...n, selected: false })), ...copies], edges: [...s.edges, ...copiedEdges], revision: s.revision + 1 }));
    logActivity({ type: "component.added", ...projectMeta(), detail: `Duplicated ${src.length === 1 ? src[0].data.label : `${src.length} components`}`, status: "info" });
  },

  setPositions: (positions) => {
    get().checkpoint();
    set((s) => ({ nodes: s.nodes.map((n) => (positions[n.id] ? { ...n, position: positions[n.id] } : n)), revision: s.revision + 1 }));
  },

  select: (ids) => set((s) => ({ nodes: s.nodes.map((n) => ({ ...n, selected: ids.includes(n.id) })), edges: s.edges.map((e) => ({ ...e, selected: false })) })),

  setHighlight: (id) => set({ highlight: id }),

  resetRun: () => set({ runs: {}, runEvents: [], stream: [], runStartedAt: Date.now(), activeEdges: [], outputNode: null, checkpoints: {} }),

  applyRunEvent: (e) => get().applyRunEvents([e]),

  applyRunEvents: (batch) => {
    if (!batch.length) return;
    set((s) => {
      const runs = { ...s.runs };
      let checkpoints = s.checkpoints;
      let activeEdges = s.activeEdges;
      const logged: RunEvent[] = [];
      const touch = (id: string) => (runs[id] = { ...(runs[id] ?? { status: "running" }) });
      let stream = s.stream;
      let copied = false;
      const row = (e: RunEvent, kind: StreamEntry["kind"], title: string, text: string, merge = false) => {
        if (!copied) {
          stream = stream.slice(stream.length >= MAX_STREAM ? stream.length - MAX_STREAM + 1 : 0);
          copied = true;
        }
        const nodeId = "nodeId" in e ? e.nodeId : undefined;
        const source = "source" in e ? e.source : undefined;
        const last = stream[stream.length - 1];
        if (merge && last && last.kind === kind && last.nodeId === nodeId && last.source === source && last.title === title) {
          stream[stream.length - 1] = { ...last, text: last.text + text };
          return;
        }
        stream.push({ seq: (last?.seq ?? 0) + 1, at: Date.now(), nodeId, kind, source, title, text });
      };
      const updateTool = (r: NodeRun, callId: string, patch: (t: ToolActivity) => ToolActivity) => {
        r.tools = (r.tools ?? []).map((t) => (t.callId === callId ? patch(t) : t));
      };
      for (const e of batch) {
        switch (e.type) {
          case "node_start":
            row(e, "node_start", e.label, e.input ? e.input.slice(0, 300) : "");
            runs[e.nodeId] = { status: "running", input: e.input };
            activeEdges = s.edges.filter((ed) => ed.target === e.nodeId && ed.targetHandle === "in" && runs[ed.source]?.status === "success").map((ed) => ed.id);
            break;
          case "node_end": {
            const prev = runs[e.nodeId];
            row(e, "node_end", s.nodes.find((n) => n.id === e.nodeId)?.data.label ?? "step", e.detail ?? (e.output ?? "").slice(0, 300));
            runs[e.nodeId] = { ...prev, status: "success", output: e.output ?? prev?.live, detail: e.detail, durationMs: e.durationMs, step: undefined };
            break;
          }
          case "checkpoint": {
            if (checkpoints === s.checkpoints) checkpoints = { ...s.checkpoints };
            for (const id of e.frontier) checkpoints[id] = e;
            break;
          }
          case "node_data": {
            const r = touch(e.nodeId);
            r.data = { vars: e.vars, messages: e.messages, next: e.next };
            break;
          }
          case "node_skip":
            runs[e.nodeId] = { status: "skipped", detail: e.reason };
            break;
          case "node_error": {
            const prev = runs[e.nodeId];
            row(e, "node_error", s.nodes.find((n) => n.id === e.nodeId)?.data.label ?? "step", e.message);
            runs[e.nodeId] = { ...prev, status: "error", error: e.message, step: undefined };
            break;
          }
          case "interrupt":
            row(e, "interrupt", "interrupt", e.question);
            runs[e.nodeId] = {
              ...runs[e.nodeId],
              status: "waiting",
              detail: e.question,
              // Tool calls the model finished writing now wait for the reviewer.
              tools: runs[e.nodeId]?.tools?.map((t) => (t.status === "writing" ? { ...t, status: "approval" } : t)),
            };
            break;
          case "token": {
            const r = touch(e.nodeId);
            // Sub-agent output is shown under its own name, not as the node's answer.
            if (e.source) r.agents = { ...r.agents, [e.source]: (r.agents?.[e.source] ?? "") + e.text };
            else r.live = (r.live ?? "") + e.text;
            row(e, "token", "text", e.text, true);
            continue; // tokens are not kept in the execution log
          }
          case "reasoning": {
            const r = touch(e.nodeId);
            if (!e.source) r.reasoning = (r.reasoning ?? "") + e.text;
            row(e, "reasoning", "reasoning", e.text, true);
            continue;
          }
          case "tool_args": {
            const r = touch(e.nodeId);
            if (r.tools?.some((t) => t.callId === e.callId)) updateTool(r, e.callId, (t) => (t.status === "writing" ? { ...t, args: t.args + e.delta } : t));
            else r.tools = [...(r.tools ?? []), { callId: e.callId, name: e.name, args: e.delta, source: e.source, status: "writing" }];
            row(e, "tool_args", e.name, e.delta, true);
            continue;
          }
          case "tool_start": {
            const r = touch(e.nodeId);
            if (r.tools?.some((t) => t.callId === e.callId)) updateTool(r, e.callId, (t) => ({ ...t, args: e.args, status: "running" }));
            else r.tools = [...(r.tools ?? []), { callId: e.callId, name: e.name, args: e.args, source: e.source, status: "running" }];
            // A new model turn starts after tools run; keep only the latest text.
            if (!e.source) {
              r.live = "";
              r.reasoning = "";
            }
            row(e, "tool_start", e.name, e.args);
            break;
          }
          case "tool_end": {
            const r = touch(e.nodeId);
            updateTool(r, e.callId, (t) => (t.status === "running" || t.status === "writing" ? { ...t, status: e.error ? "error" : "done", output: e.output } : t));
            row(e, "tool_end", e.name, e.output.slice(0, 500));
            break;
          }
          case "usage": {
            const r = touch(e.nodeId);
            const u = r.usage ?? { input: 0, output: 0, total: 0, calls: 0 };
            r.usage = { input: u.input + e.input, output: u.output + e.output, total: u.total + e.total, calls: u.calls + 1 };
            row(e, "usage", "tokens", `${e.input} in · ${e.output} out · ${e.total} total`);
            continue;
          }
          case "step": {
            const r = touch(e.nodeId);
            if (!e.source) r.step = e.status === "started" ? e.name : undefined;
            row(e, "step", e.name, e.status);
            continue;
          }
          case "custom": {
            row(e, "custom", "custom", typeof e.data === "string" ? e.data : JSON.stringify(e.data));
            break;
          }
          case "log":
            row(e, "log", e.level, e.message);
            break;
          case "done":
          case "fatal":
            row(e, e.type, e.type, e.type === "done" ? e.output.slice(0, 300) : e.message);
            // Calls that were never executed (e.g. rejected) are not left spinning.
            for (const [k, v] of Object.entries(runs)) if (v.tools?.some((t) => t.status === "writing" || t.status === "approval")) runs[k] = { ...v, tools: v.tools.map((t) => (t.status === "writing" || t.status === "approval" ? { ...t, status: "done", output: t.output ?? "Not executed" } : t)) };
            activeEdges = [];
            for (const [k, v] of Object.entries(runs)) if (v.status === "running") runs[k] = { ...v, status: "error", error: "Run stopped" };
            break;
        }
        if (e.type !== "checkpoint") logged.push(e);
      }
      return { runs, checkpoints, stream, runEvents: logged.length ? [...s.runEvents, ...logged] : s.runEvents, activeEdges };
    });
  },
}));
