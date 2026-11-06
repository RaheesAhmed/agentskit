import { getComponent } from "../workflow/registry";
import type { AkEdge, AkNode } from "./store";

const COL = 360;
const ROW = 230;
const NODE_W = 270;
const RES_GAP = 290;

/**
 * Auto-arranges a workflow: flow nodes in columns by their longest path from
 * the input, resources (models, tools, memory…) in rows beneath the node they
 * feed.
 */
export function autoLayout(nodes: AkNode[], edges: AkEdge[]): Record<string, { x: number; y: number }> {
  const isFlow = (n: AkNode) => {
    const d = getComponent(n.data.kind);
    return !!(d && (d.flowIn || d.flowOut || d.branchesFrom));
  };
  const flow = nodes.filter(isFlow);
  const flowIds = new Set(flow.map((n) => n.id));
  const flowEdges = edges.filter((e) => e.sourceHandle !== "provides" && flowIds.has(e.source) && flowIds.has(e.target));

  // Longest-path ranking, ignoring back edges (loops).
  const rank = new Map<string, number>();
  const starts = flow.filter((n) => n.data.kind === "logic.input" || !flowEdges.some((e) => e.target === n.id));
  const visit = (id: string, r: number, stack: Set<string>) => {
    if (stack.has(id)) return;
    if ((rank.get(id) ?? -1) >= r) return;
    rank.set(id, r);
    stack.add(id);
    for (const e of flowEdges) if (e.source === id) visit(e.target, r + 1, stack);
    stack.delete(id);
  };
  starts.forEach((s) => visit(s.id, 0, new Set()));
  flow.forEach((n) => !rank.has(n.id) && rank.set(n.id, 0));

  // Outputs go in the last column.
  const maxRank = Math.max(0, ...rank.values());
  flow.filter((n) => n.data.kind === "logic.output").forEach((n) => rank.set(n.id, Math.max(rank.get(n.id)!, maxRank)));

  const columns = new Map<number, AkNode[]>();
  for (const n of flow) {
    const r = rank.get(n.id)!;
    columns.set(r, [...(columns.get(r) ?? []), n]);
  }
  const pos: Record<string, { x: number; y: number }> = {};
  for (const [r, list] of columns) {
    list.sort((a, b) => a.position.y - b.position.y);
    const total = (list.length - 1) * ROW;
    list.forEach((n, i) => (pos[n.id] = { x: r * COL, y: i * ROW - total / 2 }));
  }

  // Resources: place under their first consumer, one row per depth.
  const resources = nodes.filter((n) => !isFlow(n));
  const depth = new Map<string, number>();
  const anchor = new Map<string, string>();
  const resolve = (id: string, seen = new Set<string>()): number => {
    if (flowIds.has(id)) return 0;
    if (depth.has(id)) return depth.get(id)!;
    if (seen.has(id)) return 1;
    seen.add(id);
    const consumers = edges.filter((e) => e.source === id && e.sourceHandle === "provides").map((e) => e.target);
    if (!consumers.length) {
      depth.set(id, 1);
      return 1;
    }
    const d = Math.min(...consumers.map((c) => resolve(c, seen))) + 1;
    depth.set(id, d);
    anchor.set(id, consumers[0]);
    return d;
  };
  resources.forEach((n) => resolve(n.id));

  const maxFlowY = Math.max(0, ...Object.values(pos).map((p) => p.y));
  const rows = new Map<number, AkNode[]>();
  for (const n of resources) {
    const d = depth.get(n.id) ?? 1;
    rows.set(d, [...(rows.get(d) ?? []), n]);
  }
  for (const d of [...rows.keys()].sort((a, b) => a - b)) {
    const list = rows.get(d)!;
    const y = maxFlowY + 120 + d * (ROW + 40);
    // Group by anchor, centre each group under it.
    const groups = new Map<string, AkNode[]>();
    for (const n of list) {
      const a = anchor.get(n.id) ?? "_";
      groups.set(a, [...(groups.get(a) ?? []), n]);
    }
    const placed: { id: string; x: number }[] = [];
    for (const [a, group] of groups) {
      const ax = pos[a]?.x ?? 0;
      group.forEach((n, i) => placed.push({ id: n.id, x: ax + (i - (group.length - 1) / 2) * RES_GAP }));
    }
    placed.sort((p, q) => p.x - q.x);
    for (let i = 1; i < placed.length; i++) {
      if (placed[i].x - placed[i - 1].x < RES_GAP) placed[i].x = placed[i - 1].x + RES_GAP;
    }
    placed.forEach((p) => (pos[p.id] = { x: p.x, y }));
  }
  void NODE_W;
  return pos;
}
