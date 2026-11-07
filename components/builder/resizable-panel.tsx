"use client";

import { useCallback, useEffect, useRef, useState, type ReactNode } from "react";
import { cn } from "@/lib/utils";

const KEY = "agentskit:bottom-panel-height";
const MIN = 200;

/** Bottom dock whose height is set by dragging its top edge. Remembered per browser. */
export function ResizableBottom({ children, maximized }: { children: (api: { maximized: boolean }) => ReactNode; maximized: boolean }) {
  const [height, setHeight] = useState(() => {
    if (typeof window === "undefined") return 380;
    try {
      const saved = Number(localStorage.getItem(KEY));
      return saved >= MIN ? saved : Math.round(window.innerHeight * 0.45);
    } catch {
      return Math.round(window.innerHeight * 0.45);
    }
  });
  const [dragging, setDragging] = useState(false);
  const start = useRef<{ y: number; h: number } | null>(null);

  const clamp = useCallback((h: number) => Math.max(MIN, Math.min(h, window.innerHeight - 140)), []);

  useEffect(() => {
    if (!dragging) return;
    const move = (e: PointerEvent) => {
      if (!start.current) return;
      setHeight(clamp(start.current.h + (start.current.y - e.clientY)));
    };
    const up = () => {
      setDragging(false);
      start.current = null;
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    return () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
    };
  }, [dragging, clamp]);

  useEffect(() => {
    try {
      localStorage.setItem(KEY, String(Math.round(height)));
    } catch {}
  }, [height]);

  return (
    <div className={cn("relative shrink-0", dragging && "select-none")} style={{ height: maximized ? "calc(100% - 48px)" : height }}>
      <div
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize panel"
        tabIndex={0}
        onPointerDown={(e) => {
          start.current = { y: e.clientY, h: height };
          setDragging(true);
        }}
        onDoubleClick={() => setHeight(clamp(Math.round(window.innerHeight * 0.45)))}
        onKeyDown={(e) => {
          if (e.key === "ArrowUp") setHeight((h) => clamp(h + 40));
          if (e.key === "ArrowDown") setHeight((h) => clamp(h - 40));
        }}
        className="group absolute inset-x-0 -top-1.5 z-10 flex h-3 cursor-row-resize items-center justify-center"
      >
        <span className={cn("h-1 w-10 rounded-full bg-line-strong transition-colors group-hover:bg-accent", dragging && "bg-accent")} />
      </div>
      {children({ maximized })}
    </div>
  );
}
