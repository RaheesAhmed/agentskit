"use client";

import { Monitor, Moon, Sun } from "lucide-react";
import { updateSettings, useSettings, type ThemePref } from "@/lib/store/settings";
import { useHydrated } from "@/lib/store/local";
import { cn } from "@/lib/utils";

const OPTIONS: { value: ThemePref; icon: typeof Sun; label: string }[] = [
  { value: "light", icon: Sun, label: "Light" },
  { value: "dark", icon: Moon, label: "Dark" },
  { value: "system", icon: Monitor, label: "System" },
];

export function ThemeToggle({ className }: { className?: string }) {
  const { theme } = useSettings();
  const hydrated = useHydrated();
  return (
    <div className={cn("inline-flex rounded-lg border border-line bg-subtle p-0.5", className)} role="radiogroup" aria-label="Theme">
      {OPTIONS.map((o) => (
        <button
          key={o.value}
          role="radio"
          aria-checked={hydrated && theme === o.value}
          aria-label={o.label}
          title={o.label}
          onClick={() => updateSettings({ theme: o.value })}
          className={cn("grid h-6 w-7 place-items-center rounded-md transition-colors [&_svg]:size-3.5", hydrated && theme === o.value ? "bg-panel text-fg shadow-sm" : "text-faint hover:text-fg")}
        >
          <o.icon />
        </button>
      ))}
    </div>
  );
}
