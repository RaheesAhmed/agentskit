"use client";

import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { cn } from "@/lib/utils";

export interface MenuItem {
  label: string;
  icon?: ReactNode;
  onSelect: () => void;
  danger?: boolean;
  shortcut?: string;
  disabled?: boolean;
  hint?: string;
}

/**
 * Dropdown menu rendered in a portal so it is never clipped by scrolling or
 * overflow-hidden containers. Flips above the trigger near the viewport edge.
 */
export function Menu({
  trigger,
  items,
  align = "end",
  className,
}: {
  trigger: (props: { onClick: (e: React.MouseEvent) => void; "aria-expanded": boolean; "aria-haspopup": "menu" }) => ReactNode;
  items: (MenuItem | "sep")[];
  align?: "start" | "end";
  className?: string;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number; maxHeight: number } | null>(null);
  const triggerEl = useRef<HTMLDivElement>(null);
  const menuEl = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(-1);

  const place = useCallback(() => {
    const t = triggerEl.current?.getBoundingClientRect();
    const m = menuEl.current;
    if (!t || !m) return;
    const width = m.offsetWidth;
    const height = m.scrollHeight;
    const gap = 6;
    const below = window.innerHeight - t.bottom - gap - 8;
    const above = t.top - gap - 8;
    const flip = height > below && above > below;
    const maxHeight = Math.max(160, Math.min(420, flip ? above : below));
    let left = align === "end" ? t.right - width : t.left;
    left = Math.max(8, Math.min(left, window.innerWidth - width - 8));
    const top = flip ? t.top - gap - Math.min(height, maxHeight) : t.bottom + gap;
    setPos({ top, left, maxHeight });
  }, [align]);

  useLayoutEffect(() => {
    if (open) place();
  }, [open, place]);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node;
      if (!menuEl.current?.contains(target) && !triggerEl.current?.contains(target)) setOpen(false);
    };
    const onScroll = () => place();
    window.addEventListener("mousedown", onDown);
    window.addEventListener("resize", onScroll);
    window.addEventListener("scroll", onScroll, true);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("resize", onScroll);
      window.removeEventListener("scroll", onScroll, true);
    };
  }, [open, place]);

  const selectable = items.map((it, i) => (it !== "sep" && !it.disabled ? i : -1)).filter((i) => i >= 0);
  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === "Escape") {
      setOpen(false);
      triggerEl.current?.focus();
    } else if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      e.preventDefault();
      const idx = selectable.indexOf(active);
      const next = e.key === "ArrowDown" ? selectable[(idx + 1) % selectable.length] : selectable[(idx - 1 + selectable.length) % selectable.length];
      setActive(next ?? -1);
    } else if (e.key === "Enter" && active >= 0) {
      e.preventDefault();
      const it = items[active];
      if (it !== "sep") {
        setOpen(false);
        it.onSelect();
      }
    }
  };

  return (
    <div ref={triggerEl} className={cn("relative inline-flex", className)}>
      {trigger({
        onClick: (e) => {
          e.stopPropagation();
          setActive(-1);
          setOpen((o) => !o);
        },
        "aria-expanded": open,
        "aria-haspopup": "menu",
      })}
      {open &&
        createPortal(
          <div
            ref={menuEl}
            role="menu"
            tabIndex={-1}
            onKeyDown={onKeyDown}
            autoFocus
            style={{ top: pos?.top ?? -9999, left: pos?.left ?? -9999, maxHeight: pos?.maxHeight }}
            className="animate-pop fixed z-[90] min-w-[208px] overflow-y-auto rounded-xl border border-line bg-panel p-1 shadow-pop outline-none"
          >
            {items.map((it, i) =>
              it === "sep" ? (
                <div key={`s${i}`} className="my-1 h-px bg-line" />
              ) : (
                <button
                  key={it.label}
                  role="menuitem"
                  disabled={it.disabled}
                  onMouseEnter={() => setActive(i)}
                  onClick={(e) => {
                    e.stopPropagation();
                    setOpen(false);
                    it.onSelect();
                  }}
                  className={cn(
                    "flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-left text-[13px] transition-colors disabled:opacity-40 [&_svg]:size-4",
                    it.danger ? "text-err" : "text-fg",
                    active === i && (it.danger ? "bg-err/10" : "bg-hover"),
                  )}
                >
                  {it.icon && <span className={it.danger ? "" : "text-muted"}>{it.icon}</span>}
                  <span className="min-w-0 flex-1">
                    <span className="block truncate">{it.label}</span>
                    {it.hint && <span className="block truncate text-[11px] text-faint">{it.hint}</span>}
                  </span>
                  {it.shortcut && <span className="text-[11px] text-faint">{it.shortcut}</span>}
                </button>
              ),
            )}
          </div>,
          document.body,
        )}
    </div>
  );
}
