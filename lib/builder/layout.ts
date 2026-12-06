import { getComponent } from "../workflow/registry";
import type { AkEdge, AkNode } from "./store";

const COL_GAP = 120;
const ROW_GAP = 100;
const RES_GAP = 36;
const RES_ROW_GAP = 64;
const FLOW_BOTTOM_GAP = 150;
const RES_MIN_WIDTH = 1400;

/**
 * Auto-arranges a workflow: steps in columns by their longest path from the
 * input, ordered by the average position of their neighbours to keep crossings
 * down, and resources (models, tools, memory…) in a compact grid beneath the
 * step that uses them. Widths come from the real card sizes, and long resource
 * rows wrap, so complex workflows stay readable instead of becoming one strip.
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
    // Prefer React Flow's measured size so rows never overlap real cards.
    const m = n.measured;
    if (m?.width && m?.height) return { w: m.width, h: m.height };
    if (!flowIds.has(n.id)) {
      const slots = def(n)?.slots?.length ?? 0;
      return slots ? { w: slots >= 6 ? 380 : 320, h: 160 } : { w: 210, h: 66 };
    }
    const slots = def(n)?.slots?.length ?? 0;
    const w = n.data.kind === "logic.input" || n.data.kind === "logic.output" ? 220 : slots >= 6 ? 380 : slots === 5 ? 320 : 260;
    return { w, h: 140 };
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

  // Long pipelines wrap into bands that snake, so the canvas keeps a sane
  // shape instead of turning into one endless row.
  const MAX_COLS = 6;
  const BAND_GAP = 220;
  const heights = new Map<number, number>();
  for (const [r, list] of columns) {
    const h = list.reduce((sum, n) => sum + size(n).h, 0) + Math.max(0, list.length - 1) * ROW_GAP;
    heights.set(r, h);
  }
  const bandRanks: number[][] = [];
  for (let i = 0; i < ranks.length; i += MAX_COLS) bandRanks.push(ranks.slice(i, i + MAX_COLS));

  const colOfRank = new Map<number, { band: number; x: number; w: number }>();
  const bandWidth: number[] = [];
  const bandHeight: number[] = [];
  const bandTop: number[] = [];
  let flowWidth = 0;
  for (let b = 0; b < bandRanks.length; b++) {
    const list = b % 2 === 0 ? bandRanks[b] : [...bandRanks[b]].reverse();
    let x = 0;
    let h = 0;
    for (const r of list) {
      const w = Math.max(...columns.get(r)!.map((n) => size(n).w));
      colOfRank.set(r, { band: b, x, w });
      x += w + COL_GAP;
      h = Math.max(h, heights.get(r)!);
    }
    bandWidth[b] = x - COL_GAP;
    bandHeight[b] = h;
    flowWidth = Math.max(flowWidth, bandWidth[b]);
  }
  let bandCursor = 0;
  for (let b = 0; b < bandRanks.length; b++) {
    bandTop[b] = bandCursor;
    bandCursor += bandHeight[b] + BAND_GAP;
  }

  // Place each column top-down, then centre it in its band.
  const pos: Record<string, { x: number; y: number }> = {};
  for (const [r, list] of columns) {
    const c = colOfRank.get(r)!;
    const bx = (flowWidth - bandWidth[c.band]) / 2 + c.x;
    let y = bandTop[c.band] + (bandHeight[c.band] - heights.get(r)!) / 2;
    for (const n of list) {
      const { w, h } = size(n);
      pos[n.id] = { x: bx + (c.w - w) / 2, y };
      y += h + ROW_GAP;
    }
  }

  // Resources: depth below their consumer, rows wrap into a grid.
  const resources = nodes.filter((n) => !isFlow(n));
  if (resources.length) {
    const byId = new Map(nodes.map((n) => [n.id, n]));
    const widthOf = (id: string) => (byId.get(id) ? size(byId.get(id)!).w : 0);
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
      anchor.set(id, consumers.find((c) => flowIds.has(c)) ?? consumers[0]);
      return d;
    };
    resources.forEach((n) => resolve(n.id));

    const flowBottom = Math.max(0, ...Object.entries(pos).filter(([id]) => flowIds.has(id)).map(([id, p]) => p.y + size(byId.get(id)!).h));
    const maxWidth = Math.max(flowWidth + 400, RES_MIN_WIDTH);
    const pitch = 210 + RES_GAP;
    // A row started at `base` needs room for at least two chips, or it shifts left.
    const rowStart = (base: number, w: number) => (base + 2 * pitch <= maxWidth ? Math.max(0, Math.min(base, maxWidth - w)) : 0);
    const lanes = new Map<number, AkNode[]>();
    for (const n of resources) lanes.set(depth.get(n.id) ?? 1, [...(lanes.get(depth.get(n.id) ?? 1) ?? []), n]);

    let laneTop = flowBottom + FLOW_BOTTOM_GAP;
    for (const d of [...lanes.keys()].sort((a, b) => a - b)) {
      const list = lanes.get(d)!.sort((a, b) => (pos[anchor.get(a.id) ?? ""]?.x ?? 0) - (pos[anchor.get(b.id) ?? ""]?.x ?? 0));
      let rowTop = laneTop;
      let cursor = -Infinity;
      let rowH = 0;
      for (const n of list) {
        const { w, h } = size(n);
        const a = anchor.get(n.id);
        const base = a && pos[a] ? pos[a].x + Math.max(0, (widthOf(a) - w) / 2) : 0;
        if (cursor === -Infinity) cursor = rowStart(base, w);
        else if (cursor + w > maxWidth) {
          rowTop += rowH + RES_ROW_GAP;
          rowH = 0;
          cursor = rowStart(base, w);
        }
        pos[n.id] = { x: cursor, y: rowTop };
        cursor += w + RES_GAP;
        rowH = Math.max(rowH, h);
      }
      laneTop = rowTop + rowH + FLOW_BOTTOM_GAP;
    }
  }

  return pos;
}
