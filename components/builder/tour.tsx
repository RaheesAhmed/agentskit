"use client";

import { useEffect, useState } from "react";
import { ArrowRight, Compass, X } from "lucide-react";
import { Button } from "../ui/button";
import { cn } from "@/lib/utils";

interface TourStep {
  selector?: string;
  title: string;
  body: string;
}

const STEPS: TourStep[] = [
  { title: "This is your agent canvas", body: "Build an agent by dragging steps from the left and wiring them left to right. Nothing here needs code." },
  {
    selector: '[aria-label="Component library"]',
    title: "Pick a building block",
    body: "Every LangChain and LangGraph piece lives in the library: models, tools, memory, routers. Drag one onto the canvas or press Tab.",
  },
  {
    selector: '[data-tour="canvas"]',
    title: "Wire the flow",
    body: "Drag from a step's right port to the next step's left port. Hold Alt over a step for a plain-language explanation, and select several steps then ⌘G to fold them into a reusable subgraph.",
  },
  {
    selector: '[aria-label="Configuration"]',
    title: "Fine-tune anything",
    body: "Click a step to configure it here: models, prompts, retries, breakpoints. Advanced fields stay hidden until you need them.",
  },
  {
    selector: '[data-tour="test"]',
    title: "Run it for real",
    body: "Test executes your workflow with live models and shows a step-by-step trace. Replay, time-travel, and export working TypeScript or Python whenever you are ready.",
  },
  { title: "That's the loop", body: "Add, wire, configure, run. Press ? at any time to see every shortcut." },
];

const CARD_W = 320;
const CARD_H = 216;

/** First-run walkthrough that spotlights the real UI, one area at a time. */
export function Tour({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [i, setI] = useState(0);
  const [rect, setRect] = useState<DOMRect | null>(null);
  const [wasOpen, setWasOpen] = useState(open);
  if (open !== wasOpen) {
    setWasOpen(open);
    if (open) setI(0);
  }
  const step = STEPS[i];

  useEffect(() => {
    if (!open) return;
    let raf = 0;
    const measure = () => {
      const el = step.selector ? document.querySelector(step.selector) : null;
      setRect(el ? el.getBoundingClientRect() : null);
    };
    const schedule = () => {
      cancelAnimationFrame(raf);
      raf = requestAnimationFrame(measure);
    };
    schedule();
    const late = window.setTimeout(schedule, 120);
    window.addEventListener("resize", schedule);
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") onClose();
      else if (e.key === "ArrowRight" || e.key === "Enter") setI((v) => Math.min(STEPS.length - 1, v + 1));
      else if (e.key === "ArrowLeft") setI((v) => Math.max(0, v - 1));
    };
    window.addEventListener("keydown", onKey);
    return () => {
      cancelAnimationFrame(raf);
      window.clearTimeout(late);
      window.removeEventListener("resize", schedule);
      window.removeEventListener("keydown", onKey);
    };
  }, [open, i, step.selector, onClose]);

  if (!open) return null;

  const last = i === STEPS.length - 1;
  const pad = 6;
  let style: React.CSSProperties;
  if (!rect) {
    style = { left: "50%", top: "50%", transform: "translate(-50%, -50%)" };
  } else {
    const w = Math.min(CARD_W, window.innerWidth - 32);
    let left: number;
    if (window.innerWidth - rect.right > w + 28) left = rect.right + 16;
    else if (rect.left > w + 28) left = rect.left - w - 16;
    else left = Math.max(12, Math.min(window.innerWidth - w - 12, rect.left));
    const top = Math.max(12, Math.min(window.innerHeight - CARD_H - 12, rect.top + rect.height / 2 - CARD_H / 2));
    style = { left, top };
  }

  return (
    <>
      <div className="fixed inset-0 z-[70]" onClick={() => setI((v) => Math.min(STEPS.length - 1, v + 1))} aria-hidden />
      {rect && (
        <div
          className="pointer-events-none fixed z-[71] rounded-xl ring-2 ring-accent transition-all duration-200"
          style={{
            left: rect.left - pad,
            top: rect.top - pad,
            width: rect.width + pad * 2,
            height: rect.height + pad * 2,
            boxShadow: "0 0 0 9999px rgba(8, 10, 14, 0.55)",
          }}
        />
      )}
      <div className="fixed z-[72] w-[min(320px,calc(100vw-24px))] animate-pop rounded-xl border border-line bg-panel p-4 shadow-pop" style={style} role="dialog" aria-label="Builder tour">
        <div className="flex items-center justify-between">
          <span className="flex items-center gap-1.5 text-[11px] font-semibold text-accent">
            <Compass className="size-3.5" /> Tour · {i + 1}/{STEPS.length}
          </span>
          <button onClick={onClose} className="grid size-6 place-items-center rounded-md text-faint transition-colors hover:bg-hover hover:text-fg" aria-label="Close tour">
            <X className="size-3.5" />
          </button>
        </div>
        <h3 className="mt-2 text-[14px] font-semibold">{step.title}</h3>
        <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{step.body}</p>
        <div className="mt-3 flex items-center gap-1">
          {STEPS.map((_, d) => (
            <span key={d} className={cn("h-1 rounded-full transition-all", d === i ? "w-4 bg-accent" : "w-1.5 bg-line-strong")} />
          ))}
          <div className="flex-1" />
          {i > 0 && (
            <Button variant="ghost" size="sm" onClick={() => setI(i - 1)}>
              Back
            </Button>
          )}
          {!last && (
            <Button variant="ghost" size="sm" onClick={onClose}>
              Skip
            </Button>
          )}
          <Button variant="primary" size="sm" onClick={() => (last ? onClose() : setI(i + 1))}>
            {last ? "Start building" : "Next"} {!last && <ArrowRight />}
          </Button>
        </div>
      </div>
    </>
  );
}
