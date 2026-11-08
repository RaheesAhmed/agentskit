import type { ComponentDef } from "./types";
import { providerInfo } from "./catalog";

/** One short, useful line about a component for lists and pickers. */
export function componentSubtitle(def: ComponentDef): string {
  if (def.type.startsWith("model.")) {
    const p = providerInfo(def.type.slice("model.".length));
    if (p.value === "custom") return "Any OpenAI-compatible endpoint";
    return p.models.slice(0, 3).join(", ") || p.label;
  }
  // First sentence, without the API name in parentheses.
  const first = def.description.split(/(?<=\.)\s/)[0] ?? def.description;
  return first.replace(/\s*\([^)]*\)\.?$/, "").replace(/\.$/, "");
}
