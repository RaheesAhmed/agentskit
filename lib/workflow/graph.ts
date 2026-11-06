import { getComponent, flowOutputs, isAgentType } from "./registry";
import type { Workflow, WorkflowNode } from "./types";

export class WorkflowGraph {
  readonly byId: Map<string, WorkflowNode>;
  constructor(readonly wf: Workflow) {
    this.byId = new Map(wf.nodes.map((n) => [n.id, n]));
  }

  node(id: string) {
    return this.byId.get(id);
  }

  /** Nodes connected into a resource slot of `nodeId`. */
  slot(nodeId: string, slot: string): WorkflowNode[] {
    return this.wf.edges
      .filter((e) => e.target === nodeId && e.targetHandle === slot)
      .map((e) => this.byId.get(e.source))
      .filter((n): n is WorkflowNode => !!n);
  }

  /** Nodes that consume this node's resource output. */
  consumers(nodeId: string): WorkflowNode[] {
    return this.wf.edges
      .filter((e) => e.source === nodeId && e.sourceHandle === "provides")
      .map((e) => this.byId.get(e.target))
      .filter((n): n is WorkflowNode => !!n);
  }

  /** Flow successors from a given output handle (or all flow handles). */
  next(nodeId: string, handle?: string): WorkflowNode[] {
    return this.wf.edges
      .filter((e) => e.source === nodeId && e.sourceHandle !== "provides" && (handle ? e.sourceHandle === handle : true))
      .map((e) => this.byId.get(e.target))
      .filter((n): n is WorkflowNode => !!n);
  }

  prev(nodeId: string): WorkflowNode[] {
    return this.wf.edges
      .filter((e) => e.target === nodeId && e.targetHandle === "in")
      .map((e) => this.byId.get(e.source))
      .filter((n): n is WorkflowNode => !!n);
  }

  /** All nodes that participate in execution flow (have flow ports). */
  flowNodes() {
    return this.wf.nodes.filter((n) => {
      const def = getComponent(n.type);
      return def && (def.flowIn || def.flowOut || def.branchesFrom);
    });
  }

  inputs() {
    return this.wf.nodes.filter((n) => n.type === "logic.input");
  }

  outputs() {
    return this.wf.nodes.filter((n) => n.type === "logic.output");
  }

  agents() {
    return this.wf.nodes.filter((n) => isAgentType(n.type));
  }

  handlesOf(node: WorkflowNode) {
    return flowOutputs(node.type, node.data.config);
  }

  /** Flow nodes reachable from the input(s). */
  reachable(): Set<string> {
    const seen = new Set<string>();
    const stack = this.inputs().map((n) => n.id);
    while (stack.length) {
      const id = stack.pop()!;
      if (seen.has(id)) continue;
      seen.add(id);
      for (const nx of this.next(id)) stack.push(nx.id);
    }
    return seen;
  }

  /** Every node (including resources) linked to the flow via resource edges. */
  usedNodes(): Set<string> {
    const used = this.reachable();
    let changed = true;
    while (changed) {
      changed = false;
      for (const e of this.wf.edges) {
        if (e.sourceHandle === "provides" && used.has(e.target) && !used.has(e.source)) {
          used.add(e.source);
          changed = true;
        }
      }
    }
    return used;
  }

  /** Memory nodes attached anywhere in the graph. */
  memoryNodes() {
    return this.wf.nodes.filter((n) => n.type.startsWith("memory.") && this.consumers(n.id).length > 0);
  }
}

export function cfg<T = string>(node: WorkflowNode, key: string, fallback?: NoInfer<T>): T {
  const v = node.data.config[key];
  return (v === undefined || v === null || v === "" ? fallback : v) as T;
}
