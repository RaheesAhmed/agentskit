import type { Workflow } from "./types";

/** Upgrades workflows saved by earlier versions of AgentsKit. */
export function migrateWorkflow(wf: Workflow): Workflow {
  let changed = false;
  const nodes = wf.nodes.map((n) => {
    if (n.type === "tool.webSearch") {
      changed = true;
      return { ...n, type: "prebuilt.tavily_search" };
    }
    if (n.type.startsWith("model.") && n.data.config.customModel) {
      changed = true;
      const { customModel, ...rest } = n.data.config;
      return { ...n, data: { ...n.data, config: { ...rest, model: customModel } } };
    }
    if ((n.type === "rag.loader" || n.type === "rag.pipeline") && !Array.isArray(n.data.config.uploads)) {
      changed = true;
      return { ...n, data: { ...n.data, config: { ...n.data.config, uploads: [] } } };
    }
    return n;
  });
  return changed ? { ...wf, nodes } : wf;
}
