import type { ComponentDef } from "@/lib/workflow/types";
import { NodeIcon } from "./node-icon";
import { cn } from "@/lib/utils";

/** Short, recognisable marks for model providers (no brand artwork). */
const PROVIDER_MARKS: Record<string, string> = {
  openai: "O",
  anthropic: "A",
  google: "G",
  azure_openai: "Az",
  bedrock: "Br",
  "google-vertexai": "Vx",
  "google-genai": "Gg",
  mistralai: "M",
  groq: "Gq",
  deepseek: "Ds",
  xai: "x",
  cerebras: "Cb",
  cohere: "Co",
  perplexity: "Px",
  fireworks: "Fw",
  together: "Tg",
  ollama: "Ol",
};

/** The tile that identifies a component everywhere it appears. */
export function ComponentMark({ def, size = "md", className }: { def: ComponentDef; size?: "xs" | "sm" | "md" | "lg"; className?: string }) {
  const box = size === "xs" ? "size-6 rounded-md" : size === "sm" ? "size-7 rounded-[7px]" : size === "lg" ? "size-9 rounded-[10px]" : "size-8 rounded-lg";
  const provider = def.type.startsWith("model.") ? def.type.slice("model.".length) : undefined;
  const mark = provider ? PROVIDER_MARKS[provider] : undefined;
  return (
    <span
      className={cn(
        "grid shrink-0 place-items-center border border-line bg-subtle",
        box,
        def.category === "agents" ? "text-accent" : mark ? "text-fg" : "text-muted",
        className,
      )}
      aria-hidden
    >
      {mark ? (
        <span className={cn("leading-none font-semibold tracking-[-0.03em]", size === "xs" ? "text-[10.5px]" : size === "sm" ? "text-[12px]" : size === "lg" ? "text-[15px]" : "text-[13px]")}>{mark}</span>
      ) : (
        <NodeIcon name={def.icon} className={size === "lg" ? "size-[18px]" : size === "sm" ? "size-3.5" : size === "xs" ? "size-3" : "size-4"} />
      )}
    </span>
  );
}
