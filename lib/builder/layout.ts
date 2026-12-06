import { getComponent } from "../workflow/registry";
import type { AkEdge, AkNode } from "./store";

const COL = 460;
const ROW_GAP = 90;
const RES_GAP_X = 280;
const RES_GAP_Y = 110;
const FLOW_BOTTOM_GAP = 170;

/**
 * Auto-arranges a workflow: steps in columns by their longest path from the
 * input, ordered by the average position of their neighbours to keep crossings
 * down, and resources (models, tools, memory…) in lanes beneath the step that
 * uses them.
 */
export function autoLayout(nodes: AkNode[], edges: AkEdge[]): Record<string, { x: number; y: number }> {
  const def = (n: AkNode) => getComponent(n.data.kind);
  const isFlow = (n: AkNode) => {
    const d = def(n);
    return !!(d && (d.flowIn || d.flowOut || d.branchesFrom));
  };
  const flow = nodes.filter(isFlow);
  const flowIds = new Set(flow.map((n) => n.id));
  const flowEdges = edges.filter((e) => e.sourceHandle !== "provides" && flowIds.has(e.source) && flowIds.has(e.target));
  const size = (n: AkNode) => {
    if (!flowIds.has(n.id)) return { w: 220, h: 88 };
    const slots = def(n)?.slots?.length ?? 0;
    const w = slots >= 6 ? 380 : slots === 5 ? 320 : 260;
    return { w, h: 140 + Math.max(0, Math.ceil((slots - 3) / 3)) * 30 };
  };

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

  const maxRank = Math.max(0, ...rank.values());
  flow.filter((n) => n.data.kind === "logic.output").forEach((n) => rank.set(n.id, Math.max(rank.get(n.id)!, maxRank)));

  const columns = new Map<number, AkNode[]>();
  for (const n of flow) columns.set(rank.get(n.id)!, [...(columns.get(rank.get(n.id)!) ?? []), n]);

  const preds = new Map<string, string[]>();
  const succs = new Map<string, string[]>();
  for (const e of flowEdges) {
    preds.set(e.target, [...(preds.get(e.target) ?? []), e.source]);
    succs.set(e.source, [...(succs.get(e.source) ?? []), e.target]);
  }

  // Order rows in each column by neighbour positions (barycentre passes).
  const centre = new Map<string, number>();
  for (const [, list] of columns) {
    list.sort((a, b) => a.position.y - b.position.y);
    list.forEach((n, i) => centre.set(n.id, i));
  }
  const ranks = [...columns.keys()].sort((a, b) => a - b);
  for (let pass = 0; pass < 3; pass++) {
    const order = pass % 2 === 0 ? ranks : [...ranks].reverse();
    for (const r of order) {
      const list = columns.get(r)!;
      const ref = pass % 2 === 0 ? preds : succs;
      list.sort((a, b) => {
        const avg = (n: AkNode) => {
          const ns = ref.get(n.id) ?? [];
          const values = ns.map((id) => centre.get(id)).filter((x): x is number => x !== undefined);
          return values.length ? values.reduce((x, y) => x + y, 0) / values.length : centre.get(n.id) ?? 0;
        };
        return avg(a) - avg(b);
      });
      list.forEach((n, i) => centre.set(n.id, i));
    }
  }

  // Place each column top-down, then centre it on the tallest column.
  const pos: Record<string, { x: number; y: number }> = {};
  let tallest = 0;
  const heights = new Map<number, number>();
  for (const [r, list] of columns) {
    const h = list.reduce((sum, n) => sum + size(n).h, 0) + Math.max(0, list.length - 1) * ROW_GAP;
    heights.set(r, h);
    tallest = Math.max(tallest, h);
  }
  for (const [r, list] of columns) {
    let y = (tallest - heights.get(r)!) / 2;
    for (const n of list) {
      pos[n.id] = { x: r * COL, y };
      y += size(n).h + ROW_GAP;
    }
  }

  // Resources: depth below their consumer, one lane per depth.
  const resources = nodes.filter((n) => !isFlow(n));
  if (resources.length) {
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
      const flowConsumer = consumers.find((c) => flowIds.has(c));
      if (flowConsumer) anchor.set(id, flowConsumer);
      return d;
    };
    resources.forEach((n) => resolve(n.id));

    const flowBottom = Math.max(0, ...Object.entries(pos).filter(([id]) => flowIds.has(id)).map(([id, p]) => p.y + size(nodes.find((n) => n.id === id)!).h));
    const lanes = new Map<number, AkNode[]>();
    for (const n of resources) lanes.set(depth.get(n.id) ?? 1, [...(lanes.get(depth.get(n.id) ?? 1) ?? []), n]);

    let laneTop = flowBottom + FLOW_BOTTOM_GAP;
    for (const d of [...lanes.keys()].sort((a, b) => a - b)) {
      const list = lanes.get(d)!.sort((a, b) => (pos[anchor.get(a.id) ?? ""]?.x ?? 0) - (pos[anchor.get(b.id) ?? ""]?.x ?? 0));
      let cursor = -Infinity;
      let maxH = 0;
      for (const n of list) {
        const { w, h } = size(n);
        const a = anchor.get(n.id);
        const desired = a && pos[a] ? pos[a].x + Math.max(0, (size(nodes.find((x) => x.id === a)!).w - w) / 2) : cursor === -Infinity ? 0 : cursor;
        const x = Math.max(desired, cursor === -Infinity ? -Infinity : cursor);
        pos[n.id] = { x: Number.isFinite(x) ? x : 0, y: laneTop };
        cursor = pos[n.id].x + w + RES_GAP_X;
        maxH = Math.max(maxH, h);
      }
      laneTop += maxH + RES_GAP_Y;
    }
  }

  return pos;
}
