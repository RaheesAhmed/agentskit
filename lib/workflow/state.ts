// Workflow state variables: the custom fields of the LangGraph state that
// steps read with {{placeholders}} and write via LLM Call / Set Variables /
// Run Tool. Users can declare them, or simply start writing to a name.

import type { KeyValue, ParamDef, StateReducer, StateVar, StateVarType, Workflow } from "./types";
import { toIdent } from "../utils";

/** Names that are part of every workflow's state or the template language. */
export const RESERVED_NAMES = new Set(["messages", "route", "iterations", "input", "last_message"]);

const paramType = (t: ParamDef["type"]): StateVarType => (t === "number" ? "number" : t === "boolean" ? "boolean" : "text");

/** Declared variables plus any that steps write to. Declared definitions win. */
export function workflowVariables(wf: Workflow): StateVar[] {
  const out = new Map<string, StateVar>();
  for (const v of wf.state ?? []) {
    const name = toIdent(v.name, "");
    if (name && !RESERVED_NAMES.has(name)) out.set(name, { ...v, name });
  }
  const imply = (raw: unknown, type: StateVarType, from: string) => {
    const name = toIdent(String(raw ?? ""), "");
    if (!name || RESERVED_NAMES.has(name) || out.has(name)) return;
    out.set(name, { name, type, description: `Written by ${from}` });
  };
  for (const n of wf.nodes) {
    const c = n.data.config;
    if (n.type === "graph.llm") {
      if (c.output === "variable") imply(c.outputVar, "text", n.data.label);
      if (c.output === "extract") for (const p of (c.extract as ParamDef[]) ?? []) imply(p.name, paramType(p.type), n.data.label);
    }
    if (n.type === "graph.runTool" && c.outputVar) imply(c.outputVar, "text", n.data.label);
    if (n.type.startsWith("agent.")) for (const p of (c.structured as ParamDef[]) ?? []) imply(p.name, paramType(p.type), n.data.label);
    if (n.type === "graph.set") for (const a of (c.assignments as KeyValue[]) ?? []) imply(a.key, "text", n.data.label);
  }
  return [...out.values()];
}

/** Declared run-context keys (LangGraph contextSchema), with valid identifiers only. */
export function workflowContext(wf: Workflow): ParamDef[] {
  const seen = new Set<string>();
  const out: ParamDef[] = [];
  for (const p of wf.context ?? []) {
    const name = toIdent(p.name, "");
    if (!name || RESERVED_NAMES.has(name) || seen.has(name)) continue;
    seen.add(name);
    out.push({ name, type: p.type === "number" || p.type === "boolean" ? p.type : "string", description: p.description ?? "" });
  }
  return out;
}

export function defaultFor(type: StateVarType): unknown {
  switch (type) {
    case "number":
      return 0;
    case "boolean":
      return false;
    case "list":
      return [];
    case "json":
      return {};
    default:
      return "";
  }
}

/** Converts rendered template text into the variable's type. */
export function coerce(value: string, type: StateVarType): unknown {
  switch (type) {
    case "number": {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    }
    case "boolean":
      return /^(true|yes|1)$/i.test(value.trim());
    case "list":
      try {
        const v = JSON.parse(value);
        return Array.isArray(v) ? v : [value];
      } catch {
        return [value];
      }
    case "json":
      try {
        return JSON.parse(value);
      } catch {
        return { value };
      }
    default:
      return value;
  }
}

const show = (v: unknown) => (v === undefined || v === null ? "" : typeof v === "string" ? v : JSON.stringify(v));

/** Replaces {{input}}, {{last_message}} and {{variable}} placeholders. */
export function renderTemplate(template: string, ctx: { input: string; last: string; vars: Record<string, unknown> }) {
  return String(template ?? "").replace(/\{\{\s*([\w.]+)\s*\}\}/g, (_, key: string) => {
    if (key === "input") return ctx.input;
    if (key === "last_message") return ctx.last;
    return show(ctx.vars[key]);
  });
}

export const TYPE_LABELS: Record<StateVarType, string> = {
  text: "Text",
  number: "Number",
  boolean: "Yes / No",
  list: "List",
  json: "JSON object",
};

/** Reducers that make sense for each type; "replace" always applies. */
export const REDUCERS_FOR: Record<StateVarType, StateReducer[]> = {
  text: ["replace"],
  boolean: ["replace"],
  list: ["replace", "append"],
  number: ["replace", "sum"],
  json: ["replace", "merge"],
};

export const REDUCER_LABELS: Record<StateReducer, string> = {
  replace: "Replace (last write wins)",
  append: "Append to list",
  sum: "Add up",
  merge: "Merge objects",
};

export const reducerOf = (v: StateVar): StateReducer => (v.reducer && REDUCERS_FOR[v.type].includes(v.reducer) ? v.reducer : "replace");
