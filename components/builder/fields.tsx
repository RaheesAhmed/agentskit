"use client";

import { useEffect, useRef, useState } from "react";
import { Plus, Trash2, Upload, FileText, Loader2, Paperclip } from "lucide-react";
import type { ConfigField, KeyValue, ParamDef, RouteDef, RuleDef, StateVar, UploadRef } from "@/lib/workflow/types";
import { ACCEPT, extractText, formatBytes, saveUpload } from "@/lib/store/files";
import { toast } from "../ui/toast";
import { cn } from "@/lib/utils";
import { OPERATOR_OPTIONS } from "@/lib/workflow/registry";
import { Input, Label, Select, Switch, Textarea } from "../ui/field";
import { Button } from "../ui/button";
import { uid } from "@/lib/utils";
import { useProjects } from "@/lib/store/projects";
import { useBuilder } from "@/lib/builder/store";

type Props = {
  field: ConfigField;
  value: unknown;
  onChange: (v: unknown) => void;
  /** Update several fields at once (e.g. importing a SKILL.md) */
  onPatch?: (patch: Record<string, unknown>) => void;
  id: string;
  /** Workflow variables, for "variable" fields */
  variables?: StateVar[];
};

/** Parses a SKILL.md (YAML frontmatter + body). */
function parseSkill(text: string) {
  const m = text.match(/^---\s*\n([\s\S]*?)\n---\s*\n?([\s\S]*)$/);
  if (!m) return null;
  const meta: Record<string, string> = {};
  for (const line of m[1].split("\n")) {
    const kv = line.match(/^(\w[\w-]*):\s*(.*)$/);
    if (kv) meta[kv[1]] = kv[2].replace(/^["']|["']$/g, "").trim();
  }
  return { name: meta.name, description: meta.description, instructions: m[2].trim() };
}

function LoadFileButton({ onText, accept = ".md,.txt,.markdown,.js,.ts,.json,.yaml,.yml" }: { onText: (text: string, name: string) => void; accept?: string }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" onClick={() => ref.current?.click()} className="mb-1.5 inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline">
        <Paperclip className="size-3" /> Load from file
      </button>
      <input
        ref={ref}
        type="file"
        accept={accept}
        className="hidden"
        onChange={async (e) => {
          const f = e.target.files?.[0];
          e.target.value = "";
          if (!f) return;
          try {
            onText(await extractText(f), f.name);
          } catch (err) {
            toast("Couldn't read file", { tone: "error", description: (err as Error).message });
          }
        }}
      />
    </>
  );
}

export function FieldEditor({ field, value, onChange, onPatch, id, variables = [] }: Props) {
  const label = (
    <Label htmlFor={id}>
      {field.label}
      {field.required && <span className="ml-0.5 text-accent">*</span>}
    </Label>
  );
  const labelRow = field.uploadable ? (
    <div className="flex items-center justify-between">
      {label}
      <LoadFileButton
        accept={field.type === "code" ? ".js,.ts,.mjs,.txt" : ".md,.txt,.markdown"}
        onText={(text, name) => {
          const skill = field.key === "instructions" ? parseSkill(text) : null;
          if (skill && onPatch) {
            onPatch({ ...(skill.name ? { name: skill.name } : {}), ...(skill.description ? { description: skill.description } : {}), instructions: skill.instructions });
            toast("Skill imported", { description: name });
          } else {
            onChange(text);
            toast("File loaded", { description: name });
          }
        }}
      />
    </div>
  ) : (
    label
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
          {labelRow}
          <Textarea id={id} value={String(value ?? "")} placeholder={field.placeholder} onChange={(e) => onChange(e.target.value)} rows={field.key === "systemPrompt" || field.key === "instructions" ? 6 : 3} />
          {help}
        </div>
      );
    case "code":
      return (
        <div>
          {labelRow}
          <Textarea id={id} value={String(value ?? "")} spellCheck={false} onChange={(e) => onChange(e.target.value)} rows={7} className="font-mono text-[12px]" />
          {help}
        </div>
      );
    case "combo":
      return (
        <div>
          {label}
          <Input id={id} list={`${id}-list`} value={String(value ?? "")} placeholder={field.placeholder ?? "Type or pick a model"} onChange={(e) => onChange(e.target.value)} className="font-mono text-[12.5px]" />
          <datalist id={`${id}-list`}>
            {(field.options ?? []).map((o) => (
              <option key={o.value} value={o.value} />
            ))}
          </datalist>
          {help}
        </div>
      );
    case "variable": {
      const v = String(value ?? "");
      const missing = v && !variables.some((x) => x.name === v);
      return (
        <div>
          {label}
          <Select id={id} value={v} onChange={(e) => onChange(e.target.value)}>
            <option value="">The latest message</option>
            {variables.map((x) => (
              <option key={x.name} value={x.name}>
                Variable: {x.name}
              </option>
            ))}
            {missing && <option value={v}>Variable: {v} (missing)</option>}
          </Select>
          {help}
        </div>
      );
    }
    case "project":
      return <ProjectField id={id} label={label} help={help} value={String(value ?? "")} onChange={onChange} />;
    case "files":
      return (
        <div>
          {label}
          <UploadsEditor value={(value as UploadRef[]) ?? []} onChange={onChange} />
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

function UploadsEditor({ value, onChange }: { value: UploadRef[]; onChange: (v: UploadRef[]) => void }) {
  const ref = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState<string[]>([]);
  const [over, setOver] = useState(false);
  const latest = useRef(value);
  useEffect(() => {
    latest.current = value;
  }, [value]);

  const add = async (files: FileList | File[]) => {
    for (const f of Array.from(files)) {
      setBusy((b) => [...b, f.name]);
      try {
        const saved = await saveUpload(f);
        latest.current = [...latest.current, saved];
        onChange(latest.current);
      } catch (err) {
        toast(`Couldn't add ${f.name}`, { tone: "error", description: (err as Error).message });
      } finally {
        setBusy((b) => b.filter((n) => n !== f.name));
      }
    }
  };

  return (
    <div className="space-y-1.5">
      <button
        type="button"
        onClick={() => ref.current?.click()}
        onDragOver={(e) => {
          e.preventDefault();
          setOver(true);
        }}
        onDragLeave={() => setOver(false)}
        onDrop={(e) => {
          e.preventDefault();
          setOver(false);
          if (e.dataTransfer.files.length) add(e.dataTransfer.files);
        }}
        className={cn(
          "flex w-full flex-col items-center gap-1 rounded-lg border border-dashed px-3 py-4 text-center transition-colors",
          over ? "border-accent bg-accent-soft" : "border-line-strong hover:border-accent hover:bg-subtle",
        )}
      >
        <Upload className="size-4 text-muted" />
        <span className="text-[12.5px] font-medium">Drop files or click to upload</span>
        <span className="text-[11px] text-faint">PDF, MD, TXT, CSV, JSON, HTML · up to 25 MB</span>
      </button>
      <input
        ref={ref}
        type="file"
        multiple
        accept={ACCEPT}
        className="hidden"
        onChange={(e) => {
          if (e.target.files?.length) add(e.target.files);
          e.target.value = "";
        }}
      />
      {busy.map((name) => (
        <div key={name} className="flex items-center gap-2 rounded-lg border border-line px-2.5 py-1.5 text-[12px] text-muted">
          <Loader2 className="size-3.5 animate-spin" /> Reading {name}…
        </div>
      ))}
      {value.map((f) => (
        <div key={f.id} className="group flex items-center gap-2 rounded-lg border border-line bg-subtle px-2.5 py-1.5">
          <FileText className="size-3.5 shrink-0 text-muted" />
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px]">{f.name}</span>
            <span className="block text-[10.5px] text-faint">
              {formatBytes(f.size)} · {f.chars.toLocaleString()} characters
            </span>
          </span>
          <button onClick={() => onChange(value.filter((x) => x.id !== f.id))} className="text-faint opacity-0 group-hover:opacity-100 hover:text-err" aria-label={`Remove ${f.name}`}>
            <Trash2 className="size-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}

/** Picks another saved workflow (for sub-workflows). */
function ProjectField({ id, label, help, value, onChange }: { id: string; label: React.ReactNode; help: React.ReactNode; value: string; onChange: (v: unknown) => void }) {
  const projects = useProjects();
  const current = useBuilder((s) => s.projectId);
  const options = projects.filter((p) => p.id !== current);
  return (
    <div>
      {label}
      <Select id={id} value={value} onChange={(e) => onChange(e.target.value)}>
        <option value="">Choose a workflow…</option>
        {options.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
        {value && !options.some((p) => p.id === value) && <option value={value}>Missing workflow</option>}
      </Select>
      {help}
    </div>
  );
}
