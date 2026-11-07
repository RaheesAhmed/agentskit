import { categoryOf } from "@/lib/workflow/registry";
import type { Workflow } from "@/lib/workflow/types";

/** Lightweight SVG preview of a workflow — no React Flow instance needed. */
export function WorkflowThumbnail({ workflow, className }: { workflow: Workflow; className?: string }) {
  const W = 240;
  const H = 120;
  const nodes = workflow.nodes;
  if (!nodes.length) return <div className={className} />;
  const NW = 220;
  const NH = 90;
  const xs = nodes.map((n) => n.position.x);
  const ys = nodes.map((n) => n.position.y);
  const minX = Math.min(...xs);
  const minY = Math.min(...ys);
  const maxX = Math.max(...xs) + NW;
  const maxY = Math.max(...ys) + NH;
  const scale = Math.min((W - 24) / (maxX - minX || 1), (H - 24) / (maxY - minY || 1), 0.35);
  const ox = (W - (maxX - minX) * scale) / 2;
  const oy = (H - (maxY - minY) * scale) / 2;
  const pos = new Map(nodes.map((n) => [n.id, { x: ox + (n.position.x - minX) * scale, y: oy + (n.position.y - minY) * scale }]));
  const w = NW * scale;
  const h = NH * scale;
  return (
    <svg viewBox={`0 0 ${W} ${H}`} className={className} aria-hidden>
      {workflow.edges.map((e) => {
        const a = pos.get(e.source);
        const b = pos.get(e.target);
        if (!a || !b) return null;
        const resource = e.sourceHandle === "provides";
        const x1 = resource ? a.x + w / 2 : a.x + w;
        const y1 = resource ? a.y : a.y + h / 2;
        const x2 = resource ? b.x + w / 2 : b.x;
        const y2 = resource ? b.y + h : b.y + h / 2;
        // Same visual language as the canvas: right-angle routes, resources tinted by type.
        const midY = (y1 + y2) / 2;
        const midX = (x1 + x2) / 2;
        const d = resource ? `M${x1},${y1} V${midY} H${x2} V${y2}` : `M${x1},${y1} H${midX} V${y2} H${x2}`;
        const src = workflow.nodes.find((n) => n.id === e.source);
        const stroke = resource ? (categoryOf(src?.type ?? "")?.color ?? "var(--line-strong)") : "var(--line-strong)";
        return <path key={e.id} d={d} fill="none" stroke={stroke} strokeOpacity={resource ? 0.55 : 1} strokeWidth={1} strokeLinejoin="round" />;
      })}
      {nodes.map((n) => {
        const p = pos.get(n.id)!;
        const color = categoryOf(n.type)?.color ?? "var(--muted)";
        return (
          <g key={n.id}>
            <rect x={p.x} y={p.y} width={w} height={h} rx={3} fill="var(--panel)" stroke="var(--line-strong)" strokeWidth={0.75} />
            <rect x={p.x} y={p.y} width={Math.max(2, w * 0.06)} height={h} rx={1.5} fill={color} />
          </g>
        );
      })}
    </svg>
  );
}
