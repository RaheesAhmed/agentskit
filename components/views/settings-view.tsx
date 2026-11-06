"use client";

import { useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { Download, Upload, Trash2, KeyRound, ShieldCheck } from "lucide-react";
import { PageHeader } from "../app-shell";
import { Button } from "../ui/button";
import { Input, Label, Select, Switch } from "../ui/field";
import { ConfirmDialog } from "../ui/dialog";
import { toast } from "../ui/toast";
import { ThemeToggle } from "../theme-toggle";
import { resetSettings, secretStore, updateSettings, useSettings } from "@/lib/store/settings";
import { clearProjects, getProjects, importProjects, useProjects } from "@/lib/store/projects";
import { clearHistory, getHistory, replaceHistory, useHistory } from "@/lib/store/history";
import { providerInfo } from "@/lib/workflow/registry";
import { PROVIDERS, PREBUILT_TOOLS } from "@/lib/workflow/catalog";
import { downloadBlob } from "@/lib/utils";
import { allUploads, clearUploads, putUploads, type StoredFile } from "@/lib/store/files";
import { useHydrated } from "@/lib/store/local";

function Section({ title, description, children }: { title: string; description: string; children: ReactNode }) {
  return (
    <section className="grid gap-6 border-b border-line py-8 first:pt-0 last:border-0 md:grid-cols-3">
      <div>
        <h2 className="text-[14px] font-semibold">{title}</h2>
        <p className="mt-1 text-[13px] leading-relaxed text-muted">{description}</p>
      </div>
      <div className="space-y-4 md:col-span-2">{children}</div>
    </section>
  );
}

function Row({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <div className="flex items-center justify-between gap-4 rounded-xl border border-line bg-panel px-4 py-3">
      <div>
        <div className="text-[13px] font-medium">{label}</div>
        {hint && <div className="text-[12px] text-muted">{hint}</div>}
      </div>
      {children}
    </div>
  );
}

export function SettingsView() {
  const s = useSettings();
  const hydrated = useHydrated();
  const projects = useProjects();
  const history = useHistory();
  const fileRef = useRef<HTMLInputElement>(null);
  const [confirm, setConfirm] = useState<null | "projects" | "all">(null);
  useSyncExternalStore(secretStore.subscribe, secretStore.version, () => 0);
  const secretsCount = hydrated ? Object.keys(secretStore.all()).length : 0;

  const exportData = async () => {
    const files = await allUploads().catch(() => [] as StoredFile[]);
    const data = { app: "agentskit", version: 2, exportedAt: new Date().toISOString(), projects: getProjects(), history: getHistory(), files };
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `agentskit-backup-${new Date().toISOString().slice(0, 10)}.json`);
    toast("Backup downloaded");
  };

  const importData = async (file: File) => {
    try {
      const data = JSON.parse(await file.text());
      const list = Array.isArray(data) ? data : data.projects;
      if (!Array.isArray(list)) throw new Error("No projects found in this file.");
      const added = importProjects(list);
      if (Array.isArray(data.files)) await putUploads(data.files as StoredFile[]);
      if (Array.isArray(data.history)) {
        const ids = new Set(getHistory().map((h) => h.id));
        replaceHistory([...getHistory(), ...data.history.filter((h: { id: string }) => !ids.has(h.id))].sort((a, b) => b.at - a.at));
      }
      toast(`Imported ${added} project${added === 1 ? "" : "s"}`, { description: added < list.length ? "Projects that already exist were skipped." : undefined });
    } catch (err) {
      toast("Import failed", { tone: "error", description: err instanceof Error ? err.message : String(err) });
    }
  };

  return (
    <>
      <PageHeader title="Settings" description="Preferences for this browser. Nothing here is sent to a server." />

      <Section title="Appearance" description="Choose a theme or follow your system setting.">
        <Row label="Theme">
          <ThemeToggle />
        </Row>
      </Section>

      <Section title="Editor" description="How the visual builder behaves.">
        <Row label="Snap to grid" hint="Align nodes to a 20px grid while dragging.">
          <Switch checked={s.snapToGrid} onChange={(v) => updateSettings({ snapToGrid: v })} label="Snap to grid" />
        </Row>
        <Row label="Show mini-map" hint="Overview of large workflows in the corner.">
          <Switch checked={s.showMinimap} onChange={(v) => updateSettings({ showMinimap: v })} label="Show mini-map" />
        </Row>
        <Row label="Autosave" hint="Save changes automatically as you edit.">
          <Switch checked={s.autosave} onChange={(v) => updateSettings({ autosave: v })} label="Autosave" />
        </Row>
        <Row label="Confirm before deleting projects">
          <Switch checked={s.confirmDelete} onChange={(v) => updateSettings({ confirmDelete: v })} label="Confirm delete" />
        </Row>
        <Row label="Connection style">
          <Select value={s.edgeStyle} onChange={(e) => updateSettings({ edgeStyle: e.target.value as typeof s.edgeStyle })} className="w-36" aria-label="Connection style">
            <option value="smooth">Smooth step</option>
            <option value="bezier">Curved</option>
            <option value="step">Right angles</option>
          </Select>
        </Row>
      </Section>

      <Section title="Default model" description="Used when you drop a new model component on the canvas.">
        <div className="grid gap-4 rounded-xl border border-line bg-panel p-4 sm:grid-cols-2">
          <div>
            <Label htmlFor="dp">Provider</Label>
            <Select
              id="dp"
              value={s.defaultProvider}
              onChange={(e) => updateSettings({ defaultProvider: e.target.value, defaultModel: providerInfo(e.target.value).models[0] })}
            >
              {PROVIDERS.map((p) => (
                <option key={p.value} value={p.value}>
                  {p.label}
                </option>
              ))}
            </Select>
          </div>
          <div>
            <Label htmlFor="dm">Model</Label>
            <Select id="dm" value={s.defaultModel} onChange={(e) => updateSettings({ defaultModel: e.target.value })}>
              {providerInfo(s.defaultProvider).models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </Select>
          </div>
        </div>
        <p className="text-[12px] text-muted">Temperature is left at the provider default — some newer models reject custom values.</p>
      </Section>

      <Section title="Integrations" description="API keys are only needed for test runs. Exported code reads them from environment variables.">
        <div className="rounded-xl border border-line bg-panel p-4">
          <div className="flex items-start gap-3">
            <ShieldCheck className="mt-0.5 size-4 shrink-0 text-ok" />
            <p className="text-[13px] leading-relaxed text-muted">
              Keys you enter in the Test panel stay in memory for this tab (or session storage if you opt in). They are never written to local storage, never included in exported code, and are sent only with your own test-run requests.
            </p>
          </div>
          <div className="mt-4 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <div className="flex items-center gap-2 text-[13px]">
              <KeyRound className="size-4 text-muted" />
              {secretsCount ? `${secretsCount} key${secretsCount === 1 ? "" : "s"} active in this tab` : "No keys active"}
              <span className="text-faint">· {PROVIDERS.length} model providers · {PREBUILT_TOOLS.length} prebuilt tools</span>
            </div>
            <Button variant="outline" size="sm" disabled={!secretsCount} onClick={() => (secretStore.clear(), toast("Keys cleared from this tab"))}>
              Forget keys
            </Button>
          </div>
        </div>
        <Row label="Web search (Tavily)" hint="Show Tavily setup hints in the Test panel.">
          <Switch checked={s.tavilyEnabled} onChange={(v) => updateSettings({ tavilyEnabled: v })} label="Tavily" />
        </Row>
        <div className="rounded-xl border border-line bg-panel p-4">
          <Label htmlFor="mcpurl">Default MCP server URL</Label>
          <Input id="mcpurl" value={s.mcpDefaultUrl} onChange={(e) => updateSettings({ mcpDefaultUrl: e.target.value })} placeholder="https://example.com/mcp" />
          <p className="mt-1.5 text-[12px] text-muted">Pre-filled when you add a new MCP Server component.</p>
        </div>
      </Section>

      <Section title="Local data" description="Everything is stored in this browser's local storage.">
        <Row label="Stored data" hint={hydrated ? `${projects.length} projects · ${history.length} activity entries` : "…"}>
          <div className="flex gap-2">
            <Button variant="outline" size="sm" onClick={() => fileRef.current?.click()}>
              <Upload /> Import
            </Button>
            <Button variant="outline" size="sm" onClick={exportData}>
              <Download /> Export
            </Button>
          </div>
        </Row>
        <input
          ref={fileRef}
          type="file"
          accept="application/json"
          className="hidden"
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) importData(f);
            e.target.value = "";
          }}
        />
        <div className="rounded-xl border border-err/30 bg-err/5 p-4">
          <div className="text-[13px] font-medium text-err">Danger zone</div>
          <div className="mt-3 flex flex-wrap gap-2">
            <Button variant="outline" size="sm" onClick={() => setConfirm("projects")}>
              <Trash2 /> Delete all projects
            </Button>
            <Button variant="outline" size="sm" onClick={() => setConfirm("all")}>
              Reset everything
            </Button>
          </div>
        </div>
      </Section>

      <ConfirmDialog
        open={confirm !== null}
        onClose={() => setConfirm(null)}
        title={confirm === "all" ? "Reset AgentsKit?" : "Delete all projects?"}
        description={confirm === "all" ? "Deletes all projects, history and settings in this browser." : `Deletes ${projects.length} projects from this browser. Export a backup first if you might need them.`}
        confirmLabel={confirm === "all" ? "Reset everything" : "Delete all"}
        onConfirm={() => {
          clearProjects();
          if (confirm === "all") {
            clearHistory();
            resetSettings();
            secretStore.clear();
            clearUploads().catch(() => {});
          }
          toast(confirm === "all" ? "AgentsKit was reset" : "All projects deleted", { tone: "info" });
        }}
      />
    </>
  );
}
