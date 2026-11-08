"use client";

import { create } from "zustand";
import { applyEdgeChanges, applyNodeChanges, type Edge, type EdgeChange, type Node, type NodeChange, type Connection } from "@xyflow/react";
import { getComponent, flowOutputs } from "../workflow/registry";
import type { PortKind, StateVar, Workflow, WorkflowEdge, WorkflowNode } from "../workflow/types";
import { uid } from "../utils";
import { logActivity } from "../store/history";
import { getSettings } from "../store/settings";
import type { RunEvent } from "../runtime/events";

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
  status: "running" | "done" | "error";
  output?: string;
}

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
}

interface Snapshot {
  nodes: AkNode[];
  edges: AkEdge[];
  stateVars: StateVar[];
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
  past: Snapshot[];
  future: Snapshot[];
  /** bumps on every content change; drives autosave */
  revision: number;
  lastCoalesceKey: string | null;
  lastCoalesceAt: number;
  runs: Record<string, NodeRun>;
  runEvents: RunEvent[];
  activeEdges: string[];
  highlight: string | null;
  picker: PickerRequest | null;
  openPicker: (p: PickerRequest | null) => void;

  load: (projectId: string, name: string, wf: Workflow) => void;
  setName: (name: string) => void;
  onNodesChange: (changes: NodeChange<AkNode>[]) => void;
  onEdgesChange: (changes: EdgeChange<AkEdge>[]) => void;
  connect: (c: Connection) => void;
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

export function toWorkflow(nodes: AkNode[], edges: AkEdge[], state: StateVar[] = []): Workflow {
  return {
    state,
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
  past: [],
  future: [],
  revision: 0,
  lastCoalesceKey: null,
  lastCoalesceAt: 0,
  runs: {},
  runEvents: [],
  activeEdges: [],
  highlight: null,
  picker: null,
  openPicker: (p) => set({ picker: p }),

  load: (projectId, name, wf) =>
    set({
      projectId,
      projectName: name,
      nodes: wf.nodes.map(toAkNode),
      edges: wf.edges.map(toAkEdge),
      stateVars: wf.state ?? [],
      past: [],
      future: [],
      revision: 0,
      runs: {},
      runEvents: [],
      activeEdges: [],
    }),

  setName: (name) => set({ projectName: name }),

  checkpoint: (key) => {
    const { nodes, edges, stateVars, past, lastCoalesceKey, lastCoalesceAt } = get();
    const now = Date.now();
    if (key && key === lastCoalesceKey && now - lastCoalesceAt < 1200) {
      set({ lastCoalesceAt: now });
      return;
    }
    set({ past: [...past.slice(-MAX_HISTORY + 1), { nodes, edges, stateVars }], future: [], lastCoalesceKey: key ?? null, lastCoalesceAt: now });
  },

  undo: () => {
    const { past, future, nodes, edges, stateVars, revision } = get();
    const prev = past.at(-1);
    if (!prev) return;
    set({ past: past.slice(0, -1), future: [{ nodes, edges, stateVars }, ...future], nodes: prev.nodes, edges: prev.edges, stateVars: prev.stateVars, revision: revision + 1, lastCoalesceKey: null });
  },

  redo: () => {
    const { past, future, nodes, edges, stateVars, revision } = get();
    const next = future[0];
    if (!next) return;
    set({ past: [...past, { nodes, edges, stateVars }], future: future.slice(1), nodes: next.nodes, edges: next.edges, stateVars: next.stateVars, revision: revision + 1, lastCoalesceKey: null });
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

  resetRun: () => set({ runs: {}, runEvents: [], activeEdges: [] }),

  applyRunEvent: (e) => get().applyRunEvents([e]),

  applyRunEvents: (batch) => {
    if (!batch.length) return;
    set((s) => {
      const runs = { ...s.runs };
      let activeEdges = s.activeEdges;
      const logged: RunEvent[] = [];
      const touch = (id: string) => (runs[id] = { ...(runs[id] ?? { status: "running" }) });
      for (const e of batch) {
        switch (e.type) {
          case "node_start":
            runs[e.nodeId] = { status: "running", input: e.input };
            activeEdges = s.edges.filter((ed) => ed.target === e.nodeId && ed.targetHandle === "in" && runs[ed.source]?.status === "success").map((ed) => ed.id);
            break;
          case "node_end": {
            const prev = runs[e.nodeId];
            runs[e.nodeId] = { status: "success", input: prev?.input, output: e.output ?? prev?.live, detail: e.detail, durationMs: e.durationMs, tools: prev?.tools };
            break;
          }
          case "node_skip":
            runs[e.nodeId] = { status: "skipped", detail: e.reason };
            break;
          case "node_error": {
            const prev = runs[e.nodeId];
            runs[e.nodeId] = { status: "error", input: prev?.input, error: e.message, live: prev?.live, tools: prev?.tools };
            break;
          }
          case "interrupt":
            runs[e.nodeId] = { status: "waiting", detail: e.question };
            break;
          case "token": {
            const r = touch(e.nodeId);
            // Sub-agent output is shown with its tool call, not as the node's answer.
            if (!e.source) r.live = (r.live ?? "") + e.text;
            continue; // tokens are not kept in the log
          }
          case "tool_start": {
            const r = touch(e.nodeId);
            r.tools = [...(r.tools ?? []), { callId: e.callId, name: e.name, args: e.args, source: e.source, status: "running" }];
            // A new model turn starts after tools run; keep only the latest text.
            if (!e.source) r.live = "";
            break;
          }
          case "tool_end": {
            const r = touch(e.nodeId);
            r.tools = (r.tools ?? []).map((t) => (t.callId === e.callId && t.status === "running" ? { ...t, status: e.error ? "error" : "done", output: e.output } : t));
            break;
          }
          case "done":
          case "fatal":
            activeEdges = [];
            for (const [k, v] of Object.entries(runs)) if (v.status === "running") runs[k] = { ...v, status: "error", error: "Run stopped" };
            break;
        }
        logged.push(e);
      }
      return { runs, runEvents: logged.length ? [...s.runEvents, ...logged] : s.runEvents, activeEdges };
    });
  },
}));
