"use client";

import { BaseEdge, EdgeLabelRenderer, getBezierPath, getSmoothStepPath, type EdgeProps } from "@xyflow/react";
import { X } from "lucide-react";
import { useBuilder, type AkEdge } from "@/lib/builder/store";
import { useSettings } from "@/lib/store/settings";
import { cn } from "@/lib/utils";

export function AkEdgeComponent({ id, sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, selected, data, markerEnd }: EdgeProps<AkEdge>) {
  const { edgeStyle } = useSettings();
  const active = useBuilder((s) => s.activeEdges.includes(id));
  const deleteEdge = useBuilder((s) => s.deleteEdge);
  const resource = data?.resource;
  const [path, lx, ly] =
    edgeStyle === "bezier" || resource
      ? getBezierPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition })
      : getSmoothStepPath({ sourceX, sourceY, targetX, targetY, sourcePosition, targetPosition, borderRadius: edgeStyle === "step" ? 0 : 14, offset: 24 });

  return (
    <>
      <BaseEdge
        id={id}
        path={path}
        markerEnd={markerEnd}
        className={cn(active && "running")}
        style={{
          stroke: active ? "var(--accent)" : selected ? "var(--accent)" : undefined,
          strokeWidth: selected ? 2.25 : undefined,
          strokeDasharray: resource && !active ? "5 4" : active ? "6 4" : undefined,
          animation: active ? "dash 0.6s linear infinite" : undefined,
        }}
        interactionWidth={18}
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
