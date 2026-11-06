"use client";

import { Plus, Trash2 } from "lucide-react";
import type { ConfigField, KeyValue, ParamDef, RouteDef, RuleDef } from "@/lib/workflow/types";
import { OPERATOR_OPTIONS } from "@/lib/workflow/registry";
import { Input, Label, Select, Switch, Textarea } from "../ui/field";
import { Button } from "../ui/button";
import { uid } from "@/lib/utils";

type Props = { field: ConfigField; value: unknown; onChange: (v: unknown) => void; id: string };

export function FieldEditor({ field, value, onChange, id }: Props) {
  const label = (
    <Label htmlFor={id}>
      {field.label}
      {field.required && <span className="ml-0.5 text-accent">*</span>}
    </Label>
  );
  const help = field.help && <p className="mt-1.5 text-[11.5px] leading-snug text-faint">{field.help}</p>;

  switch (field.type) {
    case "text":
      return (
        <div>
          {label}
          <Input id={id} value={String(value ?? "")} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} />
          {help}
        </div>
      );
    case "textarea":
      return (
        <div>
          {label}
          <Textarea id={id} value={String(value ?? "")} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} rows={field.key === "systemPrompt" || field.key === "instructions" ? 6 : 3} />
          {help}
        </div>
      );
    case "code":
      return (
        <div>
          {label}
          <Textarea id={id} value={String(value ?? "")} spellCheck={false} onChange={(e) => onChange(e.target.value)} rows={7} className="font-mono text-[12px]" />
          {help}
        </div>
      );
    case "number":
      return (
        <div>
          {label}
          <Input
            id={id}
            type="number"
            value={value === undefined || value === null ? "" : String(value)}
            min={field.min}
            max={field.max}
            step={field.step}
            placeholder={field.placeholder}
            onChange={(e) => onChange(e.target.value === "" ? "" : Number(e.target.value))}
          />
          {help}
        </div>
      );
    case "slider": {
      const unset = value === "" || value === undefined || value === null;
      return (
        <div>
          <div className="flex items-center justify-between">
            {label}
            <span className="mb-1.5 flex items-center gap-2 font-mono text-[12px] text-muted tabular-nums">
              {unset ? "provider default" : Number(value).toFixed(1)}
              {!unset && (
                <button onClick={() => onChange("")} className="font-sans text-[11px] text-accent hover:underline">
                  reset
                </button>
              )}
            </span>
          </div>
          <input id={id} type="range" min={field.min} max={field.max} step={field.step} value={unset ? 1 : Number(value)} onChange={(e) => onChange(Number(e.target.value))} className={unset ? "w-full opacity-50 accent-[var(--accent)]" : "w-full accent-[var(--accent)]"} />
          {help}
        </div>
      );
    }
    case "select": {
      const opts = field.options ?? [];
      const known = opts.some((o) => o.value === value);
      return (
        <div>
          {label}
          <Select id={id} value={String(value ?? "")} onChange={(e) => onChange(e.target.value)}>
            {!known && value ? <option value={String(value)}>{String(value)}</option> : null}
            {opts.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
          {help}
        </div>
      );
    }
    case "toggle":
      return (
        <div className="flex items-center justify-between gap-3">
          <div>
            <Label htmlFor={id} className="mb-0 text-fg">
              {field.label}
            </Label>
            {help}
          </div>
          <Switch id={id} checked={!!value} onChange={onChange} label={field.label} />
        </div>
      );
    case "list":
      return (
        <div>
          {label}
          <ListEditor id={id} value={(value as string[]) ?? []} onChange={onChange} placeholder={field.placeholder} />
          {help}
        </div>
      );
    case "keyvalue":
      return (
        <div>
          {label}
          <KeyValueEditor value={(value as KeyValue[]) ?? []} onChange={onChange} />
          {help}
        </div>
      );
    case "params":
      return (
        <div>
          {label}
          <ParamsEditor value={(value as ParamDef[]) ?? []} onChange={onChange} />
          {help}
        </div>
      );
    case "rules":
      return (
        <div>
          {label}
          <RulesEditor value={(value as RuleDef[]) ?? []} onChange={onChange} />
          <p className="mt-1.5 text-[11.5px] text-faint">Each rule adds an output on the node. Unmatched messages leave through Else.</p>
        </div>
      );
    case "routes":
      return (
        <div>
          {label}
          <RoutesEditor value={(value as RouteDef[]) ?? []} onChange={onChange} />
          <p className="mt-1.5 text-[11.5px] text-faint">Each route adds an output. The description tells the model when to choose it.</p>
        </div>
      );
  }
}

function Row({ children, onRemove }: { children: React.ReactNode; onRemove: () => void }) {
  return (
    <div className="flex items-start gap-1.5">
      <div className="min-w-0 flex-1">{children}</div>
      <Button variant="ghost" size="icon-sm" className="mt-0.5" onClick={onRemove} aria-label="Remove">
        <Trash2 />
      </Button>
    </div>
  );
}

function AddButton({ onClick, children }: { onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} className="mt-1.5 inline-flex items-center gap-1 text-[12px] font-medium text-accent hover:underline">
      <Plus className="size-3.5" /> {children}
    </button>
  );
}

function ListEditor({ value, onChange, placeholder, id }: { value: string[]; onChange: (v: string[]) => void; placeholder?: string; id: string }) {
  return (
    <div className="space-y-1.5">
      {value.map((v, i) => (
        <Row key={i} onRemove={() => onChange(value.filter((_, j) => j !== i))}>
          <Input id={i === 0 ? id : undefined} value={v} placeholder={placeholder} onChange={(e) => onChange(value.map((x, j) => (j === i ? e.target.value : x)))} className="h-8 text-[13px]" />
        </Row>
      ))}
      <AddButton onClick={() => onChange([...value, ""])}>Add item</AddButton>
    </div>
  );
}

function KeyValueEditor({ value, onChange }: { value: KeyValue[]; onChange: (v: KeyValue[]) => void }) {
  return (
    <div className="space-y-1.5">
      {value.map((kv, i) => (
        <Row key={i} onRemove={() => onChange(value.filter((_, j) => j !== i))}>
          <div className="grid grid-cols-2 gap-1.5">
            <Input value={kv.key} placeholder="Name" onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, key: e.target.value } : x)))} className="h-8 text-[13px]" />
            <Input value={kv.value} placeholder="Value or ${ENV}" onChange={(e) => onChange(value.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} className="h-8 font-mono text-[12px]" />
          </div>
        </Row>
      ))}
      <AddButton onClick={() => onChange([...value, { key: "", value: "" }])}>Add</AddButton>
    </div>
  );
}

function ParamsEditor({ value, onChange }: { value: ParamDef[]; onChange: (v: ParamDef[]) => void }) {
  const set = (i: number, patch: Partial<ParamDef>) => onChange(value.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="space-y-2">
      {value.map((p, i) => (
        <div key={i} className="rounded-lg border border-line bg-subtle p-2">
          <Row onRemove={() => onChange(value.filter((_, j) => j !== i))}>
            <div className="grid grid-cols-[1fr_96px] gap-1.5">
              <Input value={p.name} placeholder="name" onChange={(e) => set(i, { name: e.target.value })} className="h-8 font-mono text-[12px]" />
              <Select value={p.type} onChange={(e) => set(i, { type: e.target.value as ParamDef["type"] })} className="h-8 text-[12px]">
                <option value="string">string</option>
                <option value="number">number</option>
                <option value="boolean">boolean</option>
              </Select>
            </div>
            <Input value={p.description} placeholder="Description for the model" onChange={(e) => set(i, { description: e.target.value })} className="mt-1.5 h-8 text-[12px]" />
          </Row>
        </div>
      ))}
      <AddButton onClick={() => onChange([...value, { name: "", type: "string", description: "" }])}>Add parameter</AddButton>
    </div>
  );
}

function RulesEditor({ value, onChange }: { value: RuleDef[]; onChange: (v: RuleDef[]) => void }) {
  const set = (i: number, patch: Partial<RuleDef>) => onChange(value.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="space-y-2">
      {value.map((r, i) => (
        <div key={r.id} className="rounded-lg border border-line bg-subtle p-2">
          <Row onRemove={() => onChange(value.filter((_, j) => j !== i))}>
            <Input value={r.label} placeholder="Branch name" onChange={(e) => set(i, { label: e.target.value })} className="h-8 text-[12px] font-medium" />
            <div className="mt-1.5 grid grid-cols-[130px_1fr] gap-1.5">
              <Select value={r.operator} onChange={(e) => set(i, { operator: e.target.value })} className="h-8 text-[12px]">
                {OPERATOR_OPTIONS.map((o) => (
                  <option key={o.value} value={o.value}>
                    {o.label}
                  </option>
                ))}
              </Select>
              <Input value={r.value} placeholder="value" onChange={(e) => set(i, { value: e.target.value })} className="h-8 text-[12px]" />
            </div>
          </Row>
        </div>
      ))}
      <AddButton onClick={() => onChange([...value, { id: uid("r"), label: `branch ${value.length + 1}`, operator: "contains", value: "" }])}>Add rule</AddButton>
    </div>
  );
}

function RoutesEditor({ value, onChange }: { value: RouteDef[]; onChange: (v: RouteDef[]) => void }) {
  const set = (i: number, patch: Partial<RouteDef>) => onChange(value.map((x, j) => (j === i ? { ...x, ...patch } : x)));
  return (
    <div className="space-y-2">
      {value.map((r, i) => (
        <div key={r.id} className="rounded-lg border border-line bg-subtle p-2">
          <Row onRemove={() => onChange(value.filter((_, j) => j !== i))}>
            <Input value={r.label} placeholder="Route name" onChange={(e) => set(i, { label: e.target.value })} className="h-8 text-[12px] font-medium" />
            <Input value={r.description} placeholder="When should this route be chosen?" onChange={(e) => set(i, { description: e.target.value })} className="mt-1.5 h-8 text-[12px]" />
          </Row>
        </div>
      ))}
      <AddButton onClick={() => onChange([...value, { id: uid("route").replace("route_", "route"), label: `route ${value.length + 1}`, description: "" }])}>Add route</AddButton>
    </div>
  );
}
