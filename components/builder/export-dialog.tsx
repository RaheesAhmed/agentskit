"use client";

import { getProject } from "@/lib/store/projects";
import { useEffect, useMemo, useState } from "react";
import { zipSync, strToU8 } from "fflate";
import { X, Copy, Download, Check, FileCode2, FileJson, FileText, FolderArchive, Terminal, AlertTriangle, Package, KeyRound } from "lucide-react";
import { generateProject, type ExportLanguage, type GeneratedFile } from "@/lib/codegen/generate";
import { getUploads, uploadIdsIn } from "@/lib/store/files";
import type { Project } from "@/lib/workflow/types";
import { validateWorkflow } from "@/lib/workflow/validate";
import { logActivity } from "@/lib/store/history";
import { downloadBlob, cn, toIdent } from "@/lib/utils";
import { Button } from "../ui/button";
import { CodeView } from "./code-view";
import { toast } from "../ui/toast";

function FileIcon({ f }: { f: GeneratedFile }) {
  if (f.language === "json") return <FileJson className="size-3.5" />;
  if (f.language === "markdown") return <FileText className="size-3.5" />;
  if (f.language === "shell") return <Terminal className="size-3.5" />;
  if (f.language === "text") return <FileText className="size-3.5" />;
  return <FileCode2 className="size-3.5" />;
}

export function ExportDialog({ project, onClose }: { project: Project; onClose: () => void }) {
  const [language, setLanguage] = useState<ExportLanguage>(() => {
    try {
      const saved = localStorage.getItem("agentskit:export-language");
      return saved === "js" || saved === "py" || saved === "ts" ? saved : "ts";
    } catch {
      return "ts";
    }
  });
  const [uploads, setUploads] = useState<Record<string, { name: string; text: string }> | null>(null);
  useEffect(() => {
    getUploads(uploadIdsIn(project.workflow.nodes))
      .then((files) => setUploads(Object.fromEntries(Object.entries(files).map(([id, f]) => [id, { name: f.name, text: f.text }]))))
      .catch(() => setUploads({}));
  }, [project]);
  const gen = useMemo(() => generateProject(project, { language, uploads: uploads ?? {}, resolveProject: getProject }), [project, language, uploads]);
  const chooseLanguage = (l: ExportLanguage) => {
    setLanguage(l);
    setActive("setup");
    try {
      localStorage.setItem("agentskit:export-language", l);
    } catch {}
  };
  const validation = useMemo(() => validateWorkflow(project.workflow), [project]);
  const [active, setActive] = useState<string>("setup");
  const [copied, setCopied] = useState(false);
  const file = gen.files.find((f) => f.path === active);
  const folder = toIdent(project.name, "agent").replace(/_/g, "-");
  const languageLabel = language === "ts" ? "TypeScript" : language === "js" ? "JavaScript" : "Python";

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && onClose();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [onClose]);

  const copy = async (text: string) => {
    await navigator.clipboard.writeText(text);
    setCopied(true);
    setTimeout(() => setCopied(false), 1400);
  };

  const record = (what: string) =>
    logActivity({ type: "code.exported", projectId: project.id, projectName: project.name, detail: what, status: "success" });

  const downloadZip = () => {
    const entries: Record<string, Uint8Array> = {};
    for (const f of gen.files) entries[`${folder}/${f.path}`] = strToU8(f.content);
    const zipped = zipSync(entries, { level: 6 });
    downloadBlob(new Blob([zipped as BlobPart], { type: "application/zip" }), `${folder}.zip`);
    record(`Downloaded ${languageLabel} project (${gen.files.length} files)`);
    toast("Project bundle downloaded", { description: `${folder}.zip` });
  };

  const downloadFile = (f: GeneratedFile) => {
    downloadBlob(new Blob([f.content], { type: "text/plain" }), f.path.split("/").pop()!);
    record(`Downloaded ${f.path}`);
  };

  const tree = groupFiles(gen.files);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-2 sm:p-6" role="dialog" aria-modal="true" aria-label="Export code">
      <div className="absolute inset-0 bg-black/50 backdrop-blur-[2px]" onClick={onClose} />
      <div className="animate-in relative flex h-full max-h-[860px] w-full max-w-6xl flex-col overflow-hidden rounded-2xl border border-line bg-panel shadow-pop">
        <header className="flex items-center gap-3 border-b border-line px-5 py-3.5">
          <div className="min-w-0 flex-1">
            <h2 className="text-[15px] font-semibold">Export code</h2>
            <p className="text-[12.5px] text-muted">
              {language === "py"
                ? `LangChain + LangGraph (Python) · FastAPI · uv project · ${gen.files.length} files`
                : `LangChain.js + LangGraph.js project · ${gen.files.length} files · ${language === "ts" ? "TypeScript (tsx)" : "JavaScript ES modules"}`}
            </p>
          </div>
          <div className="inline-flex rounded-lg border border-line bg-subtle p-0.5" role="radiogroup" aria-label="Language">
            {(["ts", "js", "py"] as const).map((l) => (
              <button
                key={l}
                role="radio"
                aria-checked={language === l}
                onClick={() => chooseLanguage(l)}
                className={cn("rounded-md px-2.5 py-1 text-[12.5px] font-medium", language === l ? "bg-panel text-fg shadow-sm" : "text-muted hover:text-fg")}
              >
                {l === "ts" ? "TypeScript" : l === "js" ? "JavaScript" : "Python"}
              </button>
            ))}
          </div>
          <Button variant="primary" onClick={downloadZip} disabled={uploads === null}>
            <FolderArchive /> Download project (.zip)
          </Button>
          <Button variant="ghost" size="icon" onClick={onClose} aria-label="Close">
            <X />
          </Button>
        </header>

        {!validation.ok && (
          <div className="flex items-center gap-2 border-b border-line bg-err/5 px-5 py-2 text-[12.5px] text-err">
            <AlertTriangle className="size-4 shrink-0" />
            The workflow has {validation.errors} validation error{validation.errors === 1 ? "" : "s"}. The code below reflects the canvas as-is and may not run until they&apos;re fixed.
          </div>
        )}

        <div className="flex min-h-0 flex-1 flex-col md:flex-row">
          <nav className="shrink-0 overflow-y-auto border-b border-line p-2 md:w-60 md:border-r md:border-b-0" aria-label="Files">
            <button
              onClick={() => setActive("setup")}
              className={cn("flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-[13px] font-medium", active === "setup" ? "bg-hover text-fg" : "text-muted hover:bg-hover/60")}
            >
              <Package className="size-3.5" /> Setup & run
            </button>
            <div className="mt-3 mb-1 px-2.5 font-mono text-[11px] text-faint">{folder}/</div>
            {tree.map(([dir, files]) => (
              <div key={dir}>
                {dir && <div className="mt-1 px-2.5 py-1 font-mono text-[11.5px] text-faint">{dir}/</div>}
                {files.map((f) => (
                  <button
                    key={f.path}
                    onClick={() => setActive(f.path)}
                    className={cn(
                      "flex w-full items-center gap-2 rounded-lg py-1.5 pr-2 text-left font-mono text-[12px]",
                      dir ? "pl-5" : "pl-2.5",
                      active === f.path ? "bg-hover text-fg" : "text-muted hover:bg-hover/60",
                    )}
                  >
                    <FileIcon f={f} />
                    <span className="truncate">{f.path.split("/").pop()}</span>
                  </button>
                ))}
              </div>
            ))}
          </nav>

          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {file ? (
              <>
                <div className="flex items-center gap-2 border-b border-line px-4 py-2">
                  <span className="flex-1 truncate font-mono text-[12px] text-muted">{file.path}</span>
                  <Button size="sm" variant="ghost" onClick={() => (copy(file.content), record(`Copied ${file.path}`))}>
                    {copied ? <Check className="text-ok" /> : <Copy />} {copied ? "Copied" : "Copy"}
                  </Button>
                  <Button size="sm" variant="ghost" onClick={() => downloadFile(file)}>
                    <Download /> Download
                  </Button>
                </div>
                <div className="min-h-0 flex-1 overflow-auto bg-subtle/40">
                  <CodeView code={file.content} language={file.language} />
                </div>
              </>
            ) : (
              <SetupPane gen={gen} folder={folder} language={language} onCopy={copy} onOpen={setActive} />
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

function SetupPane({
  gen,
  folder,
  language,
  onCopy,
  onOpen,
}: {
  gen: ReturnType<typeof generateProject>;
  folder: string;
  language: ExportLanguage;
  onCopy: (t: string) => void;
  onOpen: (p: string) => void;
}) {
  const isPy = language === "py";
  const spec = ([k, v]: [string, string]) => (v === "latest" ? k : isPy ? `"${k}${v}"` : `${k}@${v}`);
  const install = isPy
    ? `uv add ${Object.entries(gen.dependencies).map(spec).join(" ")}`
    : `npm install ${Object.entries(gen.dependencies).map(spec).join(" ")}`;
  const installDev = isPy
    ? `uv add --dev ${Object.entries(gen.devDependencies).map(spec).join(" ")}`
    : `npm install -D ${Object.entries(gen.devDependencies).map(spec).join(" ")}`;
  const steps = isPy
    ? [
        { title: "Download and unzip the project", code: `unzip ${folder}.zip && cd ${folder}` },
        { title: "Create the environment and install dependencies", code: "uv sync" },
        { title: "Add your keys", code: "cp .env.example .env" },
        { title: "Run the agent", code: 'uv run python -m src.index "your question here"' },
        { title: "Start the HTTP API", code: "uv run uvicorn src.server:app --reload --port 8000" },
      ]
    : [
        { title: "Download and unzip the project", code: `unzip ${folder}.zip && cd ${folder}` },
        { title: "Install dependencies", code: "npm install" },
        { title: "Add your keys", code: "cp .env.example .env" },
        { title: "Run the agent", code: 'npm start -- "your question here"' },
      ];
  return (
    <div className="overflow-y-auto p-6">
      <div className="mx-auto max-w-2xl space-y-8">
        <section>
          <h3 className="text-[14px] font-semibold">Run it locally</h3>
          <p className="mt-1 text-[13px] text-muted">
            {isPy
              ? "Requires Python 3.11+ and uv (docs.astral.sh/uv) — uv creates the virtual environment and installs the packages. FastAPI serves the agent over HTTP, and the generated graph mirrors your canvas: each flow node is a LangGraph node and each connection an edge."
              : `Requires Node.js 20+. ${gen.language === "ts" ? "Strict TypeScript, run directly with tsx — type-check any time with npm run typecheck." : "Plain JavaScript ES modules."} The generated graph mirrors your canvas: each flow node is a LangGraph node and each connection an edge.`}
          </p>
          <ol className="mt-4 space-y-3">
            {steps.map((s, i) => (
              <li key={s.title} className="flex gap-3">
                <span className="grid size-6 shrink-0 place-items-center rounded-full bg-accent-soft text-[12px] font-semibold text-accent">{i + 1}</span>
                <div className="min-w-0 flex-1">
                  <div className="text-[13px] font-medium">{s.title}</div>
                  <CopyLine text={s.code} onCopy={onCopy} />
                </div>
              </li>
            ))}
          </ol>
        </section>

        <section>
          <h3 className="flex items-center gap-2 text-[14px] font-semibold">
            <KeyRound className="size-4 text-muted" /> Environment variables
          </h3>
          {gen.envVars.length ? (
            <div className="mt-3 overflow-hidden rounded-xl border border-line">
              {gen.envVars.map((e) => (
                <div key={e.name} className="flex items-center justify-between gap-4 border-b border-line px-4 py-2.5 last:border-0">
                  <code className="font-mono text-[12.5px]">{e.name}</code>
                  <span className="text-right text-[12.5px] text-muted">{e.description}</span>
                </div>
              ))}
            </div>
          ) : (
            <p className="mt-2 text-[13px] text-muted">None required.</p>
          )}
          <p className="mt-2 text-[12px] text-faint">Secrets are read from the environment — never embedded in the generated code.</p>
          <button onClick={() => onOpen(".env.example")} className="mt-1 text-[12.5px] font-medium text-accent hover:underline">
            View .env.example
          </button>
        </section>

        <section>
          <h3 className="flex items-center gap-2 text-[14px] font-semibold">
            <Package className="size-4 text-muted" /> Dependencies
          </h3>
          <div className="mt-3 flex flex-wrap gap-1.5">
            {Object.entries(gen.dependencies).map(([k, v]) => (
              <span key={k} className="rounded-md border border-line bg-subtle px-2 py-1 font-mono text-[11.5px]">
                {k}
                <span className="text-faint">{isPy ? ` ${v}` : `@${v}`}</span>
              </span>
            ))}
          </div>
          <p className="mt-3 text-[12px] text-muted">Adding to an existing project instead?</p>
          <CopyLine text={install} onCopy={onCopy} />
          {Object.keys(gen.devDependencies).length > 0 && <CopyLine text={installDev} onCopy={onCopy} />}
          {isPy && <p className="mt-2 text-[12px] text-faint">Dev dependencies (pytest, pytest-asyncio) are only needed for tests; uv sync installs them by default.</p>}
        </section>

        {gen.warnings.length > 0 && (
          <section className="rounded-xl border border-warn/30 bg-warn/5 p-4">
            <h3 className="flex items-center gap-2 text-[13px] font-semibold text-warn">
              <AlertTriangle className="size-4" /> Notes
            </h3>
            <ul className="mt-2 list-disc space-y-1 pl-5 text-[12.5px] text-muted">
              {gen.warnings.map((w) => (
                <li key={w}>{w}</li>
              ))}
            </ul>
          </section>
        )}
      </div>
    </div>
  );
}

function CopyLine({ text, onCopy }: { text: string; onCopy: (t: string) => void }) {
  return (
    <div className="group mt-1.5 flex items-center gap-2 rounded-lg border border-line bg-subtle px-3 py-2">
      <code className="min-w-0 flex-1 overflow-x-auto font-mono text-[12px] whitespace-nowrap">
        <span className="text-faint select-none">$ </span>
        {text}
      </code>
      <button onClick={() => onCopy(text)} className="text-faint hover:text-fg" aria-label="Copy command">
        <Copy className="size-3.5" />
      </button>
    </div>
  );
}

function groupFiles(files: GeneratedFile[]): [string, GeneratedFile[]][] {
  const map = new Map<string, GeneratedFile[]>();
  for (const f of files) {
    const dir = f.path.includes("/") ? f.path.slice(0, f.path.lastIndexOf("/")) : "";
    map.set(dir, [...(map.get(dir) ?? []), f]);
  }
  return [...map.entries()].sort(([a], [b]) => (a === "" ? 1 : b === "" ? -1 : a.localeCompare(b)));
}
