// Core workflow representation — independent from the UI so it can be
// validated, executed, persisted and exported on its own.

export type PortKind =
  | "flow"
  | "model"
  | "tool"
  | "memory"
  | "agent"
  | "skill"
  | "mcp"
  | "documents"
  | "embeddings"
  | "vectorstore"
  | "middleware";

export type CategoryId =
  | "agents"
  | "graph"
  | "models"
  | "memory"
  | "tools"
  | "mcp"
  | "rag"
  | "logic"
  | "skills"
  | "middleware"
  | "guardrails";

export type FieldType =
  | "text"
  | "textarea"
  | "number"
  | "slider"
  | "select"
  | "toggle"
  | "list"
  | "keyvalue"
  | "params"
  | "rules"
  | "routes"
  | "code"
  | "combo"
  | "files"
  | "variable"
  | "project";

export interface FieldOption {
  value: string;
  label: string;
}

export interface ConfigField {
  key: string;
  label: string;
  type: FieldType;
  help?: string;
  placeholder?: string;
  options?: FieldOption[];
  min?: number;
  max?: number;
  step?: number;
  advanced?: boolean;
  /** Only show the field when another field equals one of these values. */
  showIf?: { key: string; equals: (string | boolean)[] };
  required?: boolean;
  /** Textareas: offer “load from file” */
  uploadable?: boolean;
}

export interface PortDef {
  id: string;
  kind: PortKind;
  label?: string;
  /** Accepts more than one connection (inputs) */
  multiple?: boolean;
  required?: boolean;
}

export type Availability = "ready" | "export-only" | "planned";

export interface ComponentDef {
  type: string;
  category: CategoryId;
  /** Sub-heading inside the category in the library */
  group?: string;
  /** Not offered in the library (kept for older projects) */
  hidden?: boolean;
  label: string;
  description: string;
  /** When to use it — shown in the library tooltip. */
  usage: string;
  icon: string;
  /** Flow input on the left */
  flowIn?: boolean;
  /** Static flow outputs on the right. Use `branches` for dynamic ones. */
  flowOut?: PortDef[];
  /** Field key that defines dynamic branch outputs (rules / routes) */
  branchesFrom?: string;
  /** Resource slots rendered on the bottom edge */
  slots?: PortDef[];
  /** Resource output rendered on the top edge */
  provides?: PortKind;
  fields: ConfigField[];
  defaults: Record<string, unknown>;
  availability: Availability;
  availabilityNote?: string;
  /** npm packages needed in exported code */
  packages?: string[];
}

export interface WorkflowNode {
  id: string;
  type: string;
  position: { x: number; y: number };
  data: {
    label: string;
    config: Record<string, unknown>;
  };
}

export interface WorkflowEdge {
  id: string;
  source: string;
  sourceHandle: string;
  target: string;
  targetHandle: string;
}

export type StateVarType = "text" | "number" | "boolean" | "list" | "json";

/** How updates from several steps combine (LangGraph state reducer). */
export type StateReducer = "replace" | "append" | "sum" | "merge";

/** A custom field in the LangGraph state, readable/writable by any step. */
export interface StateVar {
  name: string;
  type: StateVarType;
  description?: string;
  /** LangGraph reducer; "replace" (the default) means the last write wins. */
  reducer?: StateReducer;
}

export interface Workflow {
  nodes: WorkflowNode[];
  edges: WorkflowEdge[];
  /** Custom state variables (in addition to the conversation messages) */
  state?: StateVar[];
  /** Values supplied per run (LangGraph runtime context) — user ID, tenant, flags… */
  context?: ParamDef[];
}

export interface Project {
  id: string;
  name: string;
  description: string;
  createdAt: number;
  updatedAt: number;
  templateId?: string;
  workflow: Workflow;
  viewport?: { x: number; y: number; zoom: number };
}

export type ParamDef = { name: string; type: "string" | "number" | "boolean"; description: string };
export type RuleDef = { id: string; label: string; operator: string; value: string };
export type RouteDef = { id: string; label: string; description: string };
export type KeyValue = { key: string; value: string };

/** Metadata for a document uploaded into the browser (content lives in IndexedDB). */
export interface UploadRef {
  id: string;
  name: string;
  size: number;
  type: string;
  chars: number;
}
