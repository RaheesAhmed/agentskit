import { forwardRef, type ButtonHTMLAttributes } from "react";
import { cn } from "@/lib/utils";

type Variant = "primary" | "secondary" | "ghost" | "danger" | "outline";
type Size = "sm" | "md" | "lg" | "icon" | "icon-sm";

// Raised, top-lit buttons: a soft gradient, an inner highlight and a hairline ring.
const variants: Record<Variant, string> = {
  primary:
    "text-accent-fg bg-[linear-gradient(180deg,color-mix(in_srgb,var(--accent),white_10%),var(--accent))] shadow-[inset_0_1px_0_rgb(255_255_255/0.22),0_0_0_1px_color-mix(in_srgb,var(--accent),black_25%),0_2px_8px_color-mix(in_srgb,var(--accent)_28%,transparent)] hover:brightness-[1.07] active:brightness-95",
  secondary:
    "text-fg bg-[linear-gradient(180deg,var(--hover),var(--subtle))] shadow-[inset_0_1px_0_rgb(255_255_255/0.05),0_0_0_1px_var(--line),0_1px_2px_rgb(0_0_0/0.25)] hover:bg-[linear-gradient(180deg,var(--line),var(--hover))]",
  outline:
    "text-fg bg-white/[0.025] shadow-[inset_0_1px_0_rgb(255_255_255/0.04),0_0_0_1px_var(--line-strong)] hover:bg-white/[0.06]",
  ghost: "text-muted hover:text-fg hover:bg-hover",
  danger: "bg-err text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.18)] hover:brightness-110",
};

const sizes: Record<Size, string> = {
  sm: "h-8 px-3 text-[13px] gap-1.5 rounded-lg",
  md: "h-9 px-3.5 text-sm gap-2 rounded-[10px]",
  lg: "h-11 px-5 text-[15px] gap-2 rounded-xl",
  icon: "h-9 w-9 rounded-lg",
  "icon-sm": "h-7 w-7 rounded-md",
};

export interface ButtonProps extends ButtonHTMLAttributes<HTMLButtonElement> {
  variant?: Variant;
  size?: Size;
}

export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { className, variant = "secondary", size = "md", type = "button", ...props },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={cn(
        "inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-[background,color,filter,box-shadow] disabled:pointer-events-none disabled:opacity-50 [&_svg]:size-4 [&_svg]:shrink-0",
        variants[variant],
        sizes[size],
        className,
      )}
      {...props}
    />
  );
});

export function buttonClass(variant: Variant = "secondary", size: Size = "md", className?: string) {
  return cn(
    "inline-flex shrink-0 items-center justify-center font-medium whitespace-nowrap transition-[background,color,filter,box-shadow] [&_svg]:size-4 [&_svg]:shrink-0",
    variants[variant],
    sizes[size],
    className,
  );
}
