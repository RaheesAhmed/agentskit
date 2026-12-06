import type { Project } from "../workflow/types";
import { getComponent, flowOutputs } from "../workflow/registry";
import { toIdent, uid } from "../utils";
import { toAkEdge, toWorkflow, type AkEdge, type AkNode } from "./store";

const IO_KINDS = new Set(["logic.input", "logic.output"]);

export type GroupResult =
  | { ok: true; child: Project; nodes: AkNode[]; edges: AkEdge[]; subgraphId: string; grouped: number }
  | { ok: false; error: string };

/**
 * Packs the selected flow steps into their own saved workflow, then replaces them
 * in the parent with a single Subgraph step. Resource cables can't cross the
 * boundary, so those are reported instead of silently dropping.
 */
export function groupAsSubgraph(opts: { nodes: AkNode[]; edges: AkEdge[]; ids: string[]; parentName: string }): GroupResult {
  const { nodes, edges, ids, parentName } = opts;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const inside = new Set(ids.filter((id) => byId.has(id) && !IO_KINDS.has(byId.get(id)!.data.kind)));
  if (inside.size < 2) return { ok: false, error: "Select at least two steps to group" };

  for (const e of edges) {
    const sIn = inside.has(e.source);
    const tIn = inside.has(e.target);
    if (sIn === tIn) continue;
    const flow = e.sourceHandle !== "provides" && (e.targetHandle ?? "in") === "in";
    if (!flow) {
      const a = byId.get(e.source)?.data.label ?? "?";
      const b = byId.get(e.target)?.data.label ?? "?";
      return { ok: false, error: `“${a}” and “${b}” share a resource cable across the selection — include both or unwire it first` };
    }
  }

  const sel = nodes.filter((n) => inside.has(n.id));
  const first = sel[0];
  const xs = sel.map((n) => n.position.x);
  const ys = sel.map((n) => n.position.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs);
  const midY = Math.round((minY + Math.max(...ys)) / 2);
  const shift = { x: 340 - minX, y: 120 - minY };

  const internal = edges.filter((e) => inside.has(e.source) && inside.has(e.target));
  const incoming = edges.filter((e) => !inside.has(e.source) && inside.has(e.target) && e.sourceHandle !== "provides" && (e.targetHandle ?? "in") === "in");
  const outgoing = edges.filter((e) => inside.has(e.source) && !inside.has(e.target) && e.sourceHandle !== "provides" && (e.targetHandle ?? "in") === "in");

  const entries = new Set(incoming.map((e) => e.target));
  const exits = new Set(outgoing.map((e) => e.source));
  const isFlow = (e: AkEdge) => e.sourceHandle !== "provides" && (e.targetHandle ?? "in") === "in";
  // Without external flow edges, start from flow-capable sources and end at flow sinks.
  if (!entries.size) for (const n of sel) if (!internal.some((e) => isFlow(e) && e.target === n.id) && getComponent(n.data.kind)?.flowIn) entries.add(n.id);
  if (!exits.size) for (const n of sel) if (!internal.some((e) => isFlow(e) && e.source === n.id) && flowOutputs(n.data.kind, n.data.config).length) exits.add(n.id);

  const parentInput = nodes.find((n) => n.data.kind === "logic.input");
  const sample = String(parentInput?.data.config.sample ?? "Hello!");

  const childNodes: AkNode[] = [
    { id: "input", type: "ak", position: { x: 0, y: Math.round(midY + shift.y) }, data: { kind: "logic.input", label: "Input", config: { sample } } },
    ...sel.map((n) => ({
      ...structuredClone(n),
      position: { x: Math.round(n.position.x + shift.x), y: Math.round(n.position.y + shift.y) },
      selected: false,
      dragging: false,
    })),
    { id: "output", type: "ak", position: { x: Math.round(maxX + shift.x + 360), y: Math.round(midY + shift.y) }, data: { kind: "logic.output", label: "Output", config: { format: "text" } } },
  ];
  const childEdges: AkEdge[] = [
    ...internal.map((e) => ({ ...structuredClone(e), id: uid("e") })),
    ...[...entries].map((id) => toAkEdge({ id: uid("e"), source: "input", sourceHandle: "out", target: id, targetHandle: "in" })),
    ...[...exits].map((id) => toAkEdge({ id: uid("e"), source: id, sourceHandle: "out", target: "output", targetHandle: "in" })),
  ];

  const base = toIdent(first.data.label, "subgraph");
  const used = new Set(nodes.map((n) => String(n.data.config?.name ?? "")).filter(Boolean));
  let step = base;
  for (let i = 2; used.has(step); i++) step = `${base}_${i}`;

  const subgraphId = uid("n");
  const now = Date.now();
  const child: Project = {
    id: uid(),
    name: `${first.data.label} subgraph`,
    description: `Grouped from “${parentName}”. Edit it like any workflow.`,
    createdAt: now,
    updatedAt: now,
    workflow: toWorkflow(childNodes, childEdges),
  };

  const parentNodes: AkNode[] = [
    ...nodes.filter((n) => !inside.has(n.id)),
    {
      id: subgraphId,
      type: "ak",
      position: { x: Math.round((minX + maxX) / 2), y: Math.round((minY + Math.max(...ys)) / 2) },
      data: { kind: "graph.subgraph", label: child.name, config: { name: step, projectId: child.id, outputVar: "" } },
      selected: true,
    },
  ];
  const parentEdges: AkEdge[] = [
    ...edges.filter((e) => !inside.has(e.source) && !inside.has(e.target)),
    ...incoming.map((e) => toAkEdge({ id: uid("e"), source: e.source, sourceHandle: e.sourceHandle ?? "out", target: subgraphId, targetHandle: "in" })),
    ...outgoing.map((e) => toAkEdge({ id: uid("e"), source: subgraphId, sourceHandle: "out", target: e.target, targetHandle: "in" })),
  ];

  return { ok: true, child, nodes: parentNodes, edges: parentEdges, subgraphId, grouped: inside.size };
}
