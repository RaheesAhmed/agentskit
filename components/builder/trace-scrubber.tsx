"use client";

import { useEffect, useMemo, useState } from "react";
import { useReactFlow } from "@xyflow/react";
import { ChevronLeft, ChevronRight, Route, X } from "lucide-react";
import { useBuilder } from "@/lib/builder/store";
import { cn } from "@/lib/utils";
import { Button } from "../ui/button";

interface TraceStep {
  nodeId: string;
  label: string;
  status: "ok" | "error" | "running" | "skipped";
  ms?: number;
  text?: string;
}

const STATUS_LABEL: Record<TraceStep["status"], string> = {
  ok: "Succeeded",
  error: "Failed",
  running: "Running",
  skipped: "Skipped",
};

/** A timeline of the last run: scrub it to walk the graph step by step. */
export function TraceScrubber() {
  const events = useBuilder((s) => s.runEvents);
  const nodes = useBuilder((s) => s.nodes);
  const runStartedAt = useBuilder((s) => s.runStartedAt);
  const setHighlight = useBuilder((s) => s.setHighlight);
  const rf = useReactFlow();
  const [picked, setPicked] = useState<number | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const [seenRun, setSeenRun] = useState(runStartedAt);
  // A new run resets the scrubber without an effect round-trip.
  if (seenRun !== runStartedAt) {
    setSeenRun(runStartedAt);
    setPicked(null);
    setDismissed(false);
  }

  const steps = useMemo(() => {
    const out: TraceStep[] = [];
    const open = new Map<string, number[]>();
    const labelOf = (id: string) => nodes.find((n) => n.id === id)?.data.label ?? id;
    for (const e of events) {
      if (e.type === "node_start") {
        out.push({ nodeId: e.nodeId, label: e.label, status: "running" });
        const arr = open.get(e.nodeId) ?? [];
        arr.push(out.length - 1);
        open.set(e.nodeId, arr);
      } else if (e.type === "node_end") {
        const i = open.get(e.nodeId)?.pop();
        if (i !== undefined) Object.assign(out[i], { status: "ok", ms: e.durationMs, text: e.output });
      } else if (e.type === "node_error") {
        const i = open.get(e.nodeId)?.pop();
        if (i !== undefined) Object.assign(out[i], { status: "error", text: e.message });
        else out.push({ nodeId: e.nodeId, label: labelOf(e.nodeId), status: "error", text: e.message });
      } else if (e.type === "node_skip") {
        const i = open.get(e.nodeId)?.pop();
        if (i !== undefined) Object.assign(out[i], { status: "skipped", text: e.reason });
        else out.push({ nodeId: e.nodeId, label: labelOf(e.nodeId), status: "skipped", text: e.reason });
      }
    }
    return out;
  }, [events, nodes]);

  const display = picked !== null ? Math.min(picked, steps.length - 1) : steps.length - 1;
  const step = steps[display];

  useEffect(() => {
    if (!step) return;
    setHighlight(step.nodeId);
    return () => setHighlight(null);
  }, [step, setHighlight]);

  if (!step || dismissed) return null;

  const go = (delta: number) => {
    const next = Math.max(0, Math.min(steps.length - 1, display + delta));
    setPicked(next);
    const n = nodes.find((x) => x.id === steps[next].nodeId);
    if (n) rf.setCenter(n.position.x + 130, n.position.y + 80, { zoom: Math.max(rf.getZoom(), 0.8), duration: 300 });
  };

  return (
    <div className="absolute bottom-3 left-1/2 z-20 w-[min(620px,calc(100%-24px))] -translate-x-1/2 rounded-xl border border-line bg-panel/95 p-2 shadow-pop backdrop-blur">
      <div className="flex items-center gap-1.5">
        <span className="flex shrink-0 items-center gap-1 pl-1 text-[11px] font-semibold text-faint">
          <Route className="size-3.5" /> Trace
        </span>
        <Button variant="ghost" size="icon" className="size-6" onClick={() => go(-1)} disabled={display === 0} aria-label="Previous step">
          <ChevronLeft />
        </Button>
        <Button variant="ghost" size="icon" className="size-6" onClick={() => go(1)} disabled={display === steps.length - 1} aria-label="Next step">
          <ChevronRight />
        </Button>
        <div className="flex min-w-0 flex-1 items-center gap-1 overflow-hidden px-1">
          {steps.map((s, i) => (
            <button
              key={i}
              onClick={() => go(i - display)}
              title={`${i + 1}. ${s.label} — ${STATUS_LABEL[s.status]}`}
              aria-label={`Step ${i + 1}: ${s.label}`}
              className={cn(
                "h-1.5 shrink-0 rounded-full transition-all",
                i === display ? "w-4" : "w-1.5 opacity-60 hover:opacity-100",
                s.status === "ok" ? "bg-ok" : s.status === "error" ? "bg-err" : s.status === "running" ? "animate-pulse bg-warn" : "bg-line-strong",
              )}
            />
          ))}
        </div>
        <span className="shrink-0 text-[11px] tabular-nums text-muted">
          {display + 1}/{steps.length}
        </span>
        <Button variant="ghost" size="icon" className="size-6" onClick={() => setDismissed(true)} aria-label="Hide trace">
          <X />
        </Button>
      </div>
      <div className="mt-1 flex items-center gap-2 px-1 text-[11.5px]">
        <span
          className={cn(
            "shrink-0 font-medium",
            step.status === "ok" ? "text-ok" : step.status === "error" ? "text-err" : step.status === "running" ? "text-warn" : "text-faint",
          )}
        >
          {STATUS_LABEL[step.status]}
        </span>
        <span className="truncate font-medium text-fg">{step.label}</span>
        {step.ms != null && <span className="ml-auto shrink-0 font-mono text-[10.5px] text-faint">{step.ms < 1000 ? `${step.ms} ms` : `${(step.ms / 1000).toFixed(1)} s`}</span>}
      </div>
      {step.text && <p className="mt-0.5 line-clamp-2 px-1 text-[11px] leading-snug text-muted">{step.text}</p>}
    </div>
  );
}
