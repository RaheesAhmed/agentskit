"use client";

import { BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import { X } from "lucide-react";
import { useBuilder, type AkEdge } from "@/lib/builder/store";
import { useSettings } from "@/lib/store/settings";
import { categoryOf } from "@/lib/workflow/registry";

export function AkEdgeComponent({ id, source, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, data }: EdgeProps<AkEdge>) {
  const { edgeStyle } = useSettings();
  const active = useBuilder((s) => s.activeEdges.includes(id));
  const sourceKind = useBuilder((s) => s.nodes.find((n) => n.id === source)?.data.kind);
  const deleteEdge = useBuilder((s) => s.deleteEdge);
  const resource = data?.resource;

  // Resources (models, tools, memory…) use rounded right-angle routes, which
  // stay tidy when the provider sits below or beside its consumer.
  const [path, lx, ly] =
    resource || edgeStyle !== "bezier"
      ? getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: edgeStyle === "step" && !resource ? 0 : 16, offset: resource ? 18 : 24 })
      : getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition });

  const tint = resource ? (categoryOf(sourceKind ?? "")?.color ?? "var(--faint)") : "var(--faint)";
  const stroke = active || selected ? "var(--accent)" : tint;

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        className={active ? "running" : undefined}
        style={{
          stroke,
          strokeWidth: selected ? 2.5 : resource ? 1.6 : 2,
          strokeOpacity: resource && !selected && !active ? 0.55 : 1,
          strokeDasharray: active ? "6 4" : undefined,
          animation: active ? "dash 0.6s linear infinite" : undefined,
        }}
        interactionWidth={20}
      />
      {selected && (
        <EdgeLabelRenderer>
          <button
            className="nodrag nopan pointer-events-auto absolute grid size-6 place-items-center rounded-full border border-line bg-panel text-muted shadow-soft hover:border-err hover:text-err"
            style={{ transform: `translate(-50%, -50%) translate(${lx}px, ${ly}px)` }}
            onClick={() => deleteEdge(id)}
            aria-label="Delete connection"
            title="Delete connection"
          >
            <X className="size-3.5" />
          </button>
        </EdgeLabelRenderer>
      )}
    </>
  );
}
