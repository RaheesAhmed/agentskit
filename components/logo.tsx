import { cn } from "@/lib/utils";

export function LogoMark({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 32 32" className={cn("size-7", className)} aria-hidden>
      <rect width="32" height="32" rx="8" fill="var(--accent)" />
      <path d="M10 11.5h6.5a3 3 0 0 1 3 3V17a3 3 0 0 0 3 3H23" stroke="white" strokeWidth="2.2" fill="none" strokeLinecap="round" />
      <circle cx="9" cy="11.5" r="2.6" fill="white" />
      <circle cx="23.5" cy="20" r="2.6" fill="white" />
      <circle cx="23.5" cy="11.5" r="1.7" fill="white" fillOpacity="0.55" />
    </svg>
  );
}

export function Logo({ className }: { className?: string }) {
  return (
    <span className={cn("inline-flex items-center gap-2 font-semibold tracking-tight", className)}>
      <LogoMark />
      <span className="text-[15px]">AgentsKit</span>
    </span>
  );
}
