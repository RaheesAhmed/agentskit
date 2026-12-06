"use client";

import { useCallback, useEffect, useMemo, useRef, useState, useSyncExternalStore } from "react";
import { Activity, Database, Maximize2, Minimize2, Play, Square, KeyRound, Check, X, Loader2, AlertCircle, MinusCircle, Pause, Wrench, ExternalLink, RotateCcw, MessageSquare, Info, ChevronDown, Braces } from "lucide-react";
import { useBuilder, toWorkflow, type StreamEntry, type ToolActivity } from "@/lib/builder/store";
import { runRequirements } from "@/lib/runtime/requirements";
import { credentialInfo, type MemoryItem, type RunEvent, type RunMessage, type ResumeState, type RunRequest } from "@/lib/runtime/events";
import { getProject } from "@/lib/store/projects";
import type { Workflow } from "@/lib/workflow/types";
import { getUploads, uploadIdsIn } from "@/lib/store/files";
import { validateWorkflow, type ValidationResult } from "@/lib/workflow/validate";
import { secretStore } from "@/lib/store/settings";
import { logActivity } from "@/lib/store/history";
import { Button } from "../ui/button";
import { Input, Textarea, Badge } from "../ui/field";
import { IssueList } from "./inspector";
import { cn } from "@/lib/utils";
import { voiceConfig } from "@/lib/workflow/voice";
import { MicButton, SpeakerButton, useSpeech, useVoiceInput } from "./voice";

type Tab = "test" | "events" | "logs" | "problems";

export function BottomPanel({
  tab,
  setTab,
  onClose,
  maximized,
  onToggleMaximize,
  validation,
  onFocusNode,
  projectId,
  projectName,
}: {
  tab: Tab;
  setTab: (t: Tab) => void;
  onClose: () => void;
  maximized: boolean;
  onToggleMaximize: () => void;
  validation: ValidationResult;
  onFocusNode: (id: string) => void;
  projectId: string;
  projectName: string;
}) {
  const events = useBuilder((s) => s.runEvents);
  const streamCount = useBuilder((s) => s.stream.length);
  const tabs: { id: Tab; label: string; badge?: React.ReactNode }[] = [
    { id: "test", label: "Test" },
    { id: "events", label: "Events", badge: streamCount ? <span className="text-faint">{streamCount}</span> : null },
    { id: "logs", label: "Execution logs", badge: events.length ? <span className="text-faint">{events.length}</span> : null },
    {
      id: "problems",
      label: "Problems",
      badge: validation.errors ? <Badge tone="err">{validation.errors}</Badge> : validation.warnings ? <Badge tone="warn">{validation.warnings}</Badge> : null,
    },
  ];
  return (
    <div className="flex h-full flex-col border-t border-line bg-panel">
      <div className="flex h-10 shrink-0 items-center gap-1 border-b border-line px-2" role="tablist">
        {tabs.map((t) => (
          <button
            key={t.id}
            role="tab"
            aria-selected={tab === t.id}
            onClick={() => setTab(t.id)}
            className={cn("flex h-7 items-center gap-1.5 rounded-md px-2.5 text-[12.5px] font-medium", tab === t.id ? "bg-hover text-fg" : "text-muted hover:text-fg")}
          >
            {t.label} {t.badge}
          </button>
        ))}
        <div className="flex-1" />
        <Button variant="ghost" size="icon-sm" onClick={onToggleMaximize} aria-label={maximized ? "Restore panel" : "Maximize panel"} title={maximized ? "Restore" : "Maximize"}>
          {maximized ? <Minimize2 /> : <Maximize2 />}
        </Button>
        <Button variant="ghost" size="icon-sm" onClick={onClose} aria-label="Close panel" title="Close">
          <ChevronDown />
        </Button>
      </div>
      <div className="min-h-0 flex-1">
        {tab === "test" && <TestTab projectId={projectId} projectName={projectName} onFocusNode={onFocusNode} />}
        {tab === "events" && <EventsTab onFocusNode={onFocusNode} />}
        {tab === "logs" && <LogsTab events={events} onFocusNode={onFocusNode} />}
        {tab === "problems" && (
          <div className="h-full overflow-y-auto p-3">
            <IssueList validation={validation} onFocusNode={onFocusNode} />
          </div>
        )}
      </div>
    </div>
  );
}

function TestTab({ projectId, projectName, onFocusNode }: { projectId: string; projectName: string; onFocusNode: (id: string) => void }) {
  const nodes = useBuilder((s) => s.nodes);
  const edges = useBuilder((s) => s.edges);
  const runs = useBuilder((s) => s.runs);
  const events = useBuilder((s) => s.runEvents);
  const applyRunEvent = useBuilder((s) => s.applyRunEvent);
  const applyRunEvents = useBuilder((s) => s.applyRunEvents);
  const resetRun = useBuilder((s) => s.resetRun);
  const stateVars = useBuilder((s) => s.stateVars);
  const contextVars = useBuilder((s) => s.contextVars);
  const workflow = useMemo(() => toWorkflow(nodes, edges, stateVars, contextVars), [nodes, edges, stateVars, contextVars]);
  const reqs = useMemo(() => runRequirements(workflow), [workflow]);
  const sample = String(nodes.find((n) => n.data.kind === "logic.input")?.data.config.sample ?? "");
  const [input, setInput] = useState(sample);
  const [running, setRunning] = useState(false);
  const [history, setHistory] = useState<RunMessage[]>([]);
  const [remember, setRemember] = useState(false);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  const [contextValues, setContextValues] = useState<Record<string, string>>(() => {
    try {
      return JSON.parse(localStorage.getItem(`agentskit:context:${projectId}`) ?? "{}") as Record<string, string>;
    } catch {
      return {};
    }
  });
  const contextFields = workflow.context ?? [];
  // Long-term memory (LangGraph store) is kept in this browser per project.
  const memoryKey = `agentskit:memory:${projectId}`;
  const usesLongTerm = workflow.nodes.some((n) => n.type === "memory.longTerm");
  const [memory, setMemoryState] = useState<MemoryItem[]>(() => {
    try {
      return JSON.parse(localStorage.getItem(memoryKey) ?? "[]") as MemoryItem[];
    } catch {
      return [];
    }
  });
  const setMemory = (items: MemoryItem[]) => {
    setMemoryState(items);
    try {
      localStorage.setItem(memoryKey, JSON.stringify(items));
    } catch {}
  };
  const [tracing, setTracingState] = useState(() => {
    try {
      return localStorage.getItem("agentskit:tracing") === "1";
    } catch {
      return false;
    }
  });
  const setTracing = (on: boolean) => {
    setTracingState(on);
    try {
      localStorage.setItem("agentskit:tracing", on ? "1" : "0");
    } catch {}
  };
  const abortRef = useRef<AbortController | null>(null);
  useSyncExternalStore(secretStore.subscribe, secretStore.version, () => 0);

  const missing = reqs.credentials.filter((c) => !secretStore.get(c.name));
  const lastEvent = events.at(-1);
  const interrupt = [...events].reverse().find((e): e is Extract<RunEvent, { type: "interrupt" }> => e.type === "interrupt");
  const pendingInterrupt = interrupt && lastEvent?.type === "interrupt" ? interrupt : null;
  const done = [...events].reverse().find((e): e is Extract<RunEvent, { type: "done" }> => e.type === "done");
  const fatal = [...events].reverse().find((e): e is Extract<RunEvent, { type: "fatal" }> => e.type === "fatal");
  const needsCreds = [...events].reverse().find((e): e is Extract<RunEvent, { type: "missing_credentials" }> => e.type === "missing_credentials");

  useEffect(() => () => abortRef.current?.abort(), []);

  // Time travel: the output viewer asks for a replay from a saved step.
  const pendingReplay = useBuilder((s) => s.pendingReplay);
  useEffect(() => {
    if (!pendingReplay || running) return;
    useBuilder.getState().requestReplay(null);
    void runRef.current(undefined, undefined, pendingReplay);
  }, [pendingReplay, running]);

  const voice = useMemo(() => voiceConfig(workflow), [workflow]);
  const [voiceError, setVoiceError] = useState("");
  const speech = useSpeech(voice);
  const runRef = useRef<(resume?: ResumeState, text?: string, replay?: RunRequest["replay"]) => void>(() => {});
  const mic = useVoiceInput(
    voice,
    useCallback((text: string) => {
      setInput(text);
      runRef.current(undefined, text);
    }, []),
    useCallback((message: string) => setVoiceError(message), []),
  );

  const saveContext = (patch: Record<string, string>) => {
    setContextValues((prev) => {
      const next = { ...prev, ...patch };
      localStorage.setItem(`agentskit:context:${projectId}`, JSON.stringify(next));
      return next;
    });
  };

  const run = async (resume?: ResumeState, text = input, replay?: RunRequest["replay"]) => {
    setVoiceError("");
    speech.stop();
    const v = validateWorkflow(workflow);
    if (!v.ok && !resume) {
      resetRun();
      applyRunEvent({ type: "fatal", message: `Fix ${v.errors} validation error${v.errors === 1 ? "" : "s"} before running (see Problems).` });
      return;
    }
    if (!resume && !replay) resetRun();
    setRunning(true);
    const ctrl = new AbortController();
    abortRef.current = ctrl;
    let outcome: "success" | "error" | "info" = "info";
    let detail = "Test run stopped";
    let answer = "";
    try {
      const stored = await getUploads(uploadIdsIn(workflow.nodes));
      const documents = Object.fromEntries(Object.entries(stored).map(([id, f]) => [id, { name: f.name, text: f.text }]));
      const res = await fetch("/api/run", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ workflow, input: text, history: reqs.hasMemory ? history : [], credentials: secretStore.all(), documents, resume, ...(Object.keys(contextValues).length ? { context: contextValues } : {}), ...(replay ? { replay } : {}), ...subworkflowsFor(workflow, projectId), ...(usesLongTerm ? { memory } : {}), ...(tracing && secretStore.get("LANGSMITH_API_KEY") ? { tracing: { project: projectName } } : {}) }),
        signal: ctrl.signal,
      });
      if (!res.ok || !res.body) throw new Error((await res.text()) || `Request failed (${res.status})`);
      const reader = res.body.getReader();
      const decoder = new TextDecoder();
      let buf = "";
      // Tokens can arrive hundreds of times a second: apply them once per frame.
      let queue: RunEvent[] = [];
      let frame = 0;
      const flush = () => {
        frame = 0;
        const batch = queue;
        queue = [];
        applyRunEvents(batch);
      };
      const enqueue = (ev: RunEvent) => {
        queue.push(ev);
        if (!frame) frame = requestAnimationFrame(flush);
      };
      for (;;) {
        const { value, done: finished } = await reader.read();
        if (finished) break;
        buf += decoder.decode(value, { stream: true });
        let nl;
        while ((nl = buf.indexOf("\n")) >= 0) {
          const line = buf.slice(0, nl).trim();
          buf = buf.slice(nl + 1);
          if (!line) continue;
          const ev = JSON.parse(line) as RunEvent;
          enqueue(ev);
          if (ev.type === "done") {
            outcome = "success";
            detail = `Test run completed in ${(ev.durationMs / 1000).toFixed(1)}s`;
            answer = ev.output;
            if (ev.memory) setMemory(ev.memory);
            if (reqs.hasMemory) setHistory(ev.messages);
          } else if (ev.type === "fatal") {
            outcome = "error";
            detail = `Test run failed: ${ev.message}`;
          } else if (ev.type === "interrupt") {
            detail = "Test run paused for human approval";
          } else if (ev.type === "missing_credentials") {
            outcome = "error";
            detail = "Test run blocked: missing API keys";
          }
        }
      }
      if (frame) cancelAnimationFrame(frame);
      flush();
      // Voice conversations answer out loud.
      if (voice && answer) void speech.speak(answer).then((err) => err && setVoiceError(err));
    } catch (err) {
      if ((err as Error).name === "AbortError") {
        applyRunEvent({ type: "fatal", message: "Run cancelled." });
      } else {
        outcome = "error";
        detail = `Test run failed: ${(err as Error).message}`;
        applyRunEvent({ type: "fatal", message: (err as Error).message });
      }
    } finally {
      setRunning(false);
      abortRef.current = null;
      logActivity({ type: "agent.tested", projectId, projectName, detail, status: outcome });
    }
  };

  runRef.current = run;

  const saveKeys = () => {
    for (const [k, v] of Object.entries(drafts)) if (v.trim()) secretStore.set(k, v.trim(), remember);
    setDrafts({});
  };

  const totalUsage = useMemo(() => {
    const all = Object.values(runs).flatMap((r) => (r.usage ? [r.usage] : []));
    if (!all.length) return null;
    return all.reduce((a, u) => ({ input: a.input + u.input, output: a.output + u.output, total: a.total + u.total, calls: a.calls + u.calls }), { input: 0, output: 0, total: 0, calls: 0 });
  }, [runs]);

  const ordered = useMemo(() => {
    const seen: string[] = [];
    for (const e of events) if ((e.type === "node_start" || e.type === "node_skip") && !seen.includes(e.nodeId)) seen.push(e.nodeId);
    return seen;
  }, [events]);

  return (
    <div className="grid h-full min-h-0 md:grid-cols-[minmax(280px,380px)_1fr]">
      {/* Left: input + configuration */}
      <div className="min-h-0 overflow-y-auto border-b border-line p-3 md:border-r md:border-b-0">
        <label htmlFor="test-input" className="mb-1.5 flex items-center justify-between text-[12px] font-medium text-muted">
          Input message
          {reqs.hasMemory && history.length > 0 && (
            <button onClick={() => setHistory([])} className="inline-flex items-center gap-1 text-[11.5px] text-faint hover:text-fg">
              <RotateCcw className="size-3" /> New conversation ({Math.floor(history.length / 2)} turns)
            </button>
          )}
        </label>
        <Textarea
          id="test-input"
          value={input}
          onChange={(e) => setInput(e.target.value)}
          rows={3}
          placeholder="Ask your agent something…"
          onKeyDown={(e) => {
            if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && !running) run();
          }}
        />
        <div className="mt-2 flex items-center gap-2">
          {running ? (
            <Button variant="outline" onClick={() => abortRef.current?.abort()}>
              <Square /> Stop
            </Button>
          ) : (
            <>
              <Button variant="primary" onClick={() => run()} disabled={!input.trim() || missing.length > 0 || mic.state !== "idle"}>
                <Play /> Run
              </Button>
              {voice && <MicButton state={mic.state} level={mic.level} onStart={mic.start} onStop={mic.stop} disabled={missing.length > 0} />}
            </>
          )}
          {!voice && <span className="text-[11.5px] text-faint">⌘/Ctrl + Enter</span>}
        </div>
        {voice && !voiceError && mic.state === "idle" && <p className="mt-2 text-[11.5px] text-faint">Voice is on: press Speak, talk, then Stop &amp; send. The answer is read aloud.</p>}
        {voiceError && (
          <p className="mt-2 flex items-start gap-1.5 text-[11.5px] text-err">
            <AlertCircle className="mt-px size-3.5 shrink-0" /> {voiceError}
          </p>
        )}
        {contextFields.length > 0 && (
          <div className="mt-4 rounded-xl border border-line p-3">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold">
              <Braces className="size-3.5 text-muted" /> Run context
            </div>
            <div className="mt-2.5 grid gap-2 sm:grid-cols-2">
              {contextFields.map((f) => (
                <label key={f.name} className="block">
                  <span className="mb-1 block font-mono text-[11.5px] text-muted" title={f.description}>
                    {f.name}
                  </span>
                  <Input
                    value={contextValues[f.name] ?? ""}
                    onChange={(e) => saveContext({ [f.name]: e.target.value })}
                    placeholder={f.type === "number" ? "0" : f.type === "boolean" ? "true / false" : "e.g. user-123"}
                    aria-label={`Run context ${f.name}`}
                    className="h-8 text-[12.5px]"
                  />
                </label>
              ))}
            </div>
            <p className="mt-2 text-[11.5px] text-faint">Passed as LangGraph runtime context — kept in this browser, not in the graph state.</p>
          </div>
        )}
        {reqs.hasMemory && <p className="mt-2 flex items-center gap-1.5 text-[11.5px] text-muted"><MessageSquare className="size-3.5" /> Memory is attached — follow-up runs continue the conversation.</p>}
        {usesLongTerm && <LongTermMemory items={memory} onClear={() => setMemory([])} />}

        {reqs.credentials.length > 0 && (
          <div className="mt-4 rounded-xl border border-line p-3">
            <div className="flex items-center gap-2 text-[12.5px] font-semibold">
              <KeyRound className="size-3.5 text-muted" /> Credentials for this run
            </div>
            <div className="mt-2.5 space-y-2.5">
              {reqs.credentials.map((c) => {
                const info = credentialInfo(c.name);
                const set = !!secretStore.get(c.name);
                return (
                  <div key={c.name}>
                    <div className="mb-1 flex items-center justify-between text-[11.5px]">
                      <span className="font-mono">{c.name}</span>
                      {set ? (
                        <span className="inline-flex items-center gap-1 text-ok">
                          <Check className="size-3" /> set
                          <button onClick={() => secretStore.set(c.name, "", remember)} className="ml-1 text-faint hover:text-err" aria-label={`Forget ${c.name}`}>
                            <X className="size-3" />
                          </button>
                        </span>
                      ) : info.url ? (
                        <a href={info.url} target="_blank" rel="noreferrer" className="inline-flex items-center gap-0.5 text-accent hover:underline">
                          Get a key <ExternalLink className="size-3" />
                        </a>
                      ) : null}
                    </div>
                    {!set && (
                      <Input
                        type="password"
                        autoComplete="off"
                        placeholder={`${info.label} — used by ${c.reason}`}
                        value={drafts[c.name] ?? ""}
                        onChange={(e) => setDrafts((d) => ({ ...d, [c.name]: e.target.value }))}
                        onKeyDown={(e) => e.key === "Enter" && saveKeys()}
                        className="h-8 text-[12.5px]"
                      />
                    )}
                  </div>
                );
              })}
            </div>
            {missing.length > 0 && (
              <>
                <label className="mt-3 flex items-center gap-2 text-[11.5px] text-muted">
                  <input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} className="accent-[var(--accent)]" />
                  Remember for this tab (session storage)
                </label>
                <Button size="sm" variant="secondary" className="mt-2 w-full" onClick={saveKeys} disabled={!Object.values(drafts).some((v) => v.trim())}>
                  Use keys
                </Button>
              </>
            )}
            <p className="mt-2.5 text-[11px] leading-snug text-faint">Keys are kept in memory, sent only with your test requests, and never saved to projects or exported code.</p>
          </div>
        )}

        <TracingCard enabled={tracing} onToggle={setTracing} remember={remember} />

        {reqs.unsupported.length > 0 && (
          <div className="mt-4 rounded-xl border border-line bg-subtle p-3">
            <div className="flex items-center gap-1.5 text-[12px] font-semibold">
              <Info className="size-3.5 text-muted" /> Not executed in test runs
            </div>
            <ul className="mt-2 space-y-1.5">
              {reqs.unsupported.map((u) => (
                <li key={u.nodeId} className="text-[11.5px] leading-snug text-muted">
                  <button onClick={() => onFocusNode(u.nodeId)} className="font-medium text-fg hover:text-accent">
                    {u.label}
                  </button>{" "}
                  — {u.reason}
                </li>
              ))}
            </ul>
          </div>
        )}
      </div>

      {/* Right: execution */}
      <div className="min-h-0 overflow-y-auto p-3">
        {!events.length && !running ? (
          <div className="flex h-full flex-col items-center justify-center text-center">
            <Play className="size-6 text-faint" />
            <p className="mt-2 text-[13px] font-medium">Run your workflow for real</p>
            <p className="mt-1 max-w-sm text-[12px] text-muted">
              {missing.length ? `Add ${missing.map((m) => m.name).join(", ")} on the left to enable runs.` : "Each step streams in here as it executes, with tool calls, outputs and errors."}
            </p>
          </div>
        ) : (
          <div className="space-y-3">
            <div className="space-y-1">
              {ordered.map((id) => {
                const n = nodes.find((x) => x.id === id);
                const r = runs[id];
                if (!n || !r) return null;
                const calls = r.tools ?? [];
                const body = r.error ? null : r.status === "running" || r.status === "error" ? r.live : r.output;
                const Icon = { running: Loader2, success: Check, error: AlertCircle, skipped: MinusCircle, waiting: Pause }[r.status];
                return (
                  <div key={id} className="rounded-lg border border-line">
                    <button onClick={() => onFocusNode(id)} className="flex w-full items-center gap-2 px-3 py-2 text-left">
                      <Icon
                        className={cn(
                          "size-4 shrink-0",
                          r.status === "running" && "animate-spin text-accent",
                          r.status === "success" && "text-ok",
                          r.status === "error" && "text-err",
                          r.status === "skipped" && "text-faint",
                          r.status === "waiting" && "text-warn",
                        )}
                      />
                      <span className="text-[12.5px] font-medium">{n.data.label}</span>
                      <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted">{r.status === "running" && r.step ? stepLabel(r.step) : r.detail}</span>
                      {r.usage && (
                        <span className="font-mono text-[11px] text-faint" title={`${r.usage.input} input · ${r.usage.output} output tokens across ${r.usage.calls} model call${r.usage.calls === 1 ? "" : "s"}`}>
                          {formatTokens(r.usage.total)} tok
                        </span>
                      )}
                      {r.durationMs !== undefined && <span className="font-mono text-[11px] text-faint">{(r.durationMs / 1000).toFixed(2)}s</span>}
                    </button>
                    {r.reasoning && <Reasoning text={r.reasoning} live={r.status === "running" && !body} />}
                    {calls.length > 0 && (
                      <div className="space-y-1.5 border-t border-line px-3 py-2">
                        {calls.map((c) => (
                          <ToolCallRow key={c.callId} call={c} />
                        ))}
                      </div>
                    )}
                    {r.agents &&
                      Object.entries(r.agents).map(([agent, text]) => (
                        <div key={agent} className="border-t border-line px-3 py-2">
                          <div className="mb-1 text-[11px] font-medium text-faint">{agent}</div>
                          <div className="max-h-40 overflow-y-auto text-[12px] leading-relaxed whitespace-pre-wrap text-muted">{text.length > 3000 ? `…${text.slice(-3000)}` : text}</div>
                        </div>
                      ))}
                    {body && n.data.kind !== "logic.output" && n.data.kind !== "logic.input" && (
                      <div className="border-t border-line px-3 py-2 text-[12.5px] leading-relaxed whitespace-pre-wrap text-fg">
                        {body.length > 4000 ? `…${body.slice(-4000)}` : body}
                        {r.status === "running" && <span className="ml-0.5 inline-block h-3.5 w-1.5 translate-y-0.5 animate-pulse rounded-sm bg-accent" aria-hidden />}
                      </div>
                    )}
                    {r.status === "running" && !body && !r.reasoning && !calls.some((c) => c.status === "running" || c.status === "writing") && isAgentKind(n.data.kind) && (
                      <div className="flex items-center gap-2 border-t border-line px-3 py-2 text-[12px] text-muted">
                        <Loader2 className="size-3.5 animate-spin" /> {r.step ? stepLabel(r.step) : "Waiting for the model…"}
                      </div>
                    )}
                    {r.error && <div className="border-t border-line px-3 py-2 text-[12px] leading-relaxed whitespace-pre-wrap text-err">{r.error.slice(0, 1500)}</div>}
                  </div>
                );
              })}
            </div>

            {needsCreds && (
              <div className="rounded-lg border border-warn/40 bg-warn/5 p-3 text-[12.5px]">
                <p className="font-medium text-warn">Missing credentials — nothing was executed.</p>
                <ul className="mt-1 list-disc pl-5 text-muted">
                  {needsCreds.missing.map((m) => (
                    <li key={m.name}>
                      <code className="font-mono">{m.name}</code> for {m.reason}
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {pendingInterrupt && !running && (
              <div className="rounded-xl border border-warn/40 bg-warn/5 p-3">
                <div className="flex items-center gap-2 text-[13px] font-semibold">
                  <Pause className="size-4 text-warn" /> {pendingInterrupt.question}
                </div>
                {pendingInterrupt.content && <div className="mt-2 max-h-48 overflow-y-auto rounded-lg bg-panel p-2.5 text-[12.5px] whitespace-pre-wrap text-muted">{pendingInterrupt.content}</div>}
                {pendingInterrupt.kind === "breakpoint" ? (
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="primary" onClick={() => run({ ...pendingInterrupt.resume, decision: "approved" })}>
                      <Play /> Continue
                    </Button>
                  </div>
                ) : pendingInterrupt.kind === "question" ? (
                  <form
                    className="mt-3 flex gap-2"
                    onSubmit={(e) => {
                      e.preventDefault();
                      const answer = String(new FormData(e.currentTarget).get("answer") ?? "").trim();
                      if (answer) run({ ...pendingInterrupt.resume, decision: "approved", answer });
                    }}
                  >
                    <Input name="answer" autoFocus placeholder="Resume value…" aria-label="Resume value" className="flex-1" />
                    <Button size="sm" variant="primary" type="submit" className="h-9">
                      Resume
                    </Button>
                  </form>
                ) : (
                  <div className="mt-3 flex gap-2">
                    <Button size="sm" variant="primary" onClick={() => run({ ...pendingInterrupt.resume, decision: "approved" })}>
                      <Check /> Approve
                    </Button>
                    <Button size="sm" variant="outline" onClick={() => run({ ...pendingInterrupt.resume, decision: "rejected" })}>
                      <X /> Reject
                    </Button>
                  </div>
                )}
              </div>
            )}

            {fatal && !running && (
              <div className="flex gap-2 rounded-lg border border-err/30 bg-err/5 p-3 text-[12.5px] text-err">
                <AlertCircle className="mt-0.5 size-4 shrink-0" />
                <span>{fatal.message}</span>
              </div>
            )}

            {done && !running && (
              <div className="rounded-xl border border-ok/30 bg-ok/5 p-3">
                <div className="flex items-center justify-between text-[12px] font-semibold text-ok">
                  <span className="inline-flex items-center gap-1.5">
                    <Check className="size-4" /> Completed
                  </span>
                  <span className="flex items-center gap-2">
                    {totalUsage && (
                      <span className="font-mono text-[11px] font-normal text-faint" title={`${totalUsage.input} input · ${totalUsage.output} output tokens · ${totalUsage.calls} model calls`}>
                        {formatTokens(totalUsage.total)} tokens · {totalUsage.calls} call{totalUsage.calls === 1 ? "" : "s"}
                      </span>
                    )}
                    {voice && done.output && <SpeakerButton status={speech.status} onPlay={() => void speech.speak(done.output).then((err) => err && setVoiceError(err))} onStop={speech.stop} />}
                    <span className="font-mono text-[11px] font-normal text-faint">{(done.durationMs / 1000).toFixed(2)}s</span>
                  </span>
                </div>
                <div className="mt-2 text-[13px] leading-relaxed whitespace-pre-wrap">{done.output || <span className="text-muted">(no text output)</span>}</div>
                {done.vars && (
                  <div className="mt-3 border-t border-ok/20 pt-2.5">
                    <div className="text-[12px] font-medium text-muted">Variables</div>
                    <dl className="mt-1.5 grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-[12px]">
                      {Object.entries(done.vars).map(([k, v]) => (
                        <div key={k} className="contents">
                          <dt className="font-mono text-muted">{k}</dt>
                          <dd className="min-w-0 truncate font-mono" title={typeof v === "string" ? v : JSON.stringify(v)}>
                            {typeof v === "string" ? v || "—" : JSON.stringify(v)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  </div>
                )}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

function LogsTab({ events, onFocusNode }: { events: RunEvent[]; onFocusNode: (id: string) => void }) {
  const nodes = useBuilder((s) => s.nodes);
  const start = events.find((e) => e.type === "start");
  const t0 = start && start.type === "start" ? start.at : 0;
  if (!events.length) return <p className="p-6 text-center text-[12.5px] text-muted">Run a test to see execution logs.</p>;
  const label = (id?: string) => nodes.find((n) => n.id === id)?.data.label ?? id;
  return (
    <div className="h-full overflow-y-auto p-2 font-mono text-[11.5px]">
      {events.map((e, i) => {
        let text = "";
        let tone = "text-muted";
        let nodeId: string | undefined;
        switch (e.type) {
          case "start":
            text = "run started";
            break;
          case "node_start":
            text = `▶ ${e.label}`;
            nodeId = e.nodeId;
            tone = "text-fg";
            break;
          case "node_end":
            text = `✓ ${label(e.nodeId)} (${e.durationMs}ms)${e.detail ? ` — ${e.detail}` : ""}${e.output ? ` → ${e.output.slice(0, 160).replace(/\s+/g, " ")}` : ""}`;
            nodeId = e.nodeId;
            tone = "text-ok";
            break;
          case "node_skip":
            text = `– ${label(e.nodeId)} skipped: ${e.reason}`;
            nodeId = e.nodeId;
            break;
          case "node_error":
            text = `✗ ${label(e.nodeId)}: ${e.message}`;
            nodeId = e.nodeId;
            tone = "text-err";
            break;
          case "tool_start":
            text = `  ↳ ${e.source ? `${e.source} → ` : ""}${e.name}(${e.args})`;
            nodeId = e.nodeId;
            break;
          case "tool_end":
            text = `  ↲ ${e.name}${e.error ? " failed" : ""}: ${e.output.slice(0, 160).replace(/\s+/g, " ")}`;
            nodeId = e.nodeId;
            tone = e.error ? "text-err" : "text-muted";
            break;
          case "token":
            break;
          case "log":
            text = `${e.level.toUpperCase()} ${e.message}`;
            nodeId = e.nodeId;
            tone = e.level === "error" ? "text-err" : e.level === "warn" ? "text-warn" : "text-muted";
            break;
          case "interrupt":
            text = `⏸ paused at ${label(e.nodeId)}: ${e.question}`;
            tone = "text-warn";
            break;
          case "missing_credentials":
            text = `missing credentials: ${e.missing.map((m) => m.name).join(", ")}`;
            tone = "text-warn";
            break;
          case "done":
            text = `run completed in ${e.durationMs}ms`;
            tone = "text-ok";
            break;
          case "fatal":
            text = `run failed: ${e.message}`;
            tone = "text-err";
            break;
        }
        const at = "at" in e && typeof e.at === "number" && t0 ? `+${((e.at - t0) / 1000).toFixed(2)}s` : "";
        return (
          <button key={i} onClick={() => nodeId && onFocusNode(nodeId)} className={cn("flex w-full gap-3 rounded px-2 py-0.5 text-left hover:bg-hover", tone)}>
            <span className="w-14 shrink-0 text-faint">{at}</span>
            <span className="break-all whitespace-pre-wrap">{text}</span>
          </button>
        );
      })}
    </div>
  );
}

const isAgentKind = (kind: string) => kind.startsWith("agent.") || kind === "logic.router";

function ToolCallRow({ call }: { call: ToolActivity }) {
  const [open, setOpen] = useState(false);
  let args = call.args;
  if (call.status !== "writing") {
    try {
      args = JSON.stringify(JSON.parse(call.args));
    } catch {}
  }
  return (
    <div className="rounded-md bg-subtle px-2 py-1.5 text-[11.5px]">
      <button onClick={() => setOpen((o) => !o)} className="flex w-full items-center gap-1.5 text-left">
        {call.status === "approval" ? (
          <Pause className="size-3 shrink-0 text-warn" />
        ) : call.status === "running" || call.status === "writing" ? (
          <Loader2 className="size-3 shrink-0 animate-spin text-accent" />
        ) : call.status === "error" ? (
          <AlertCircle className="size-3 shrink-0 text-err" />
        ) : (
          <Wrench className="size-3 shrink-0 text-ok" />
        )}
        <span className="font-medium">
          {call.source && <span className="text-muted">{call.source} → </span>}
          {call.name}
        </span>
        <span className="min-w-0 flex-1 truncate font-mono text-faint">{args}</span>
        <span className="shrink-0 text-faint">{call.status === "writing" ? "writing arguments…" : call.status === "approval" ? "needs approval" : call.status === "running" ? "running…" : open ? "hide" : "result"}</span>
      </button>
      {open && call.output !== undefined && (
        <pre className="mt-1.5 max-h-48 overflow-auto rounded bg-panel p-2 font-mono text-[11px] leading-snug whitespace-pre-wrap text-muted">{call.output || "(empty)"}</pre>
      )}
    </div>
  );
}

/** Optional LangSmith tracing for test runs, with the user's own key. */
function TracingCard({ enabled, onToggle, remember }: { enabled: boolean; onToggle: (on: boolean) => void; remember: boolean }) {
  const [draft, setDraft] = useState("");
  const hasKey = !!secretStore.get("LANGSMITH_API_KEY");
  return (
    <div className="mt-4 rounded-xl border border-line p-3">
      <label className="flex cursor-pointer items-center justify-between gap-3">
        <span className="flex items-center gap-1.5 text-[12px] font-semibold">
          <Activity className="size-3.5 text-muted" /> LangSmith tracing
        </span>
        <input type="checkbox" role="switch" checked={enabled} onChange={(e) => onToggle(e.target.checked)} className="accent-[var(--accent)]" />
      </label>
      <p className="mt-1 text-[11px] leading-snug text-faint">See every model call, tool call, token count and latency for each run in LangSmith.</p>
      {enabled && (
        <div className="mt-2.5">
          {hasKey ? (
            <div className="flex items-center justify-between text-[11.5px]">
              <span className="font-mono">LANGSMITH_API_KEY</span>
              <span className="inline-flex items-center gap-1 text-ok">
                <Check className="size-3" /> set
                <button onClick={() => secretStore.set("LANGSMITH_API_KEY", "", remember)} className="ml-1 text-faint hover:text-err" aria-label="Forget LangSmith key">
                  <X className="size-3" />
                </button>
              </span>
            </div>
          ) : (
            <div className="flex gap-1.5">
              <Input
                type="password"
                autoComplete="off"
                placeholder="LangSmith API key (lsv2_…)"
                value={draft}
                onChange={(e) => setDraft(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && draft.trim()) {
                    secretStore.set("LANGSMITH_API_KEY", draft.trim(), remember);
                    setDraft("");
                  }
                }}
                className="h-8 text-[12.5px]"
              />
              <Button
                size="sm"
                variant="secondary"
                disabled={!draft.trim()}
                onClick={() => {
                  secretStore.set("LANGSMITH_API_KEY", draft.trim(), remember);
                  setDraft("");
                }}
              >
                Use
              </Button>
            </div>
          )}
          {!hasKey && (
            <a href="https://smith.langchain.com/settings" target="_blank" rel="noreferrer" className="mt-1.5 inline-flex items-center gap-0.5 text-[11px] text-accent hover:underline">
              Get a LangSmith key <ExternalLink className="size-3" />
            </a>
          )}
        </div>
      )}
    </div>
  );
}

const STEP_LABELS: Record<string, string> = { model_request: "Calling the model…", tools: "Running tools…" };
function stepLabel(step: string) {
  return STEP_LABELS[step] ?? `${step.replace(/[._]/g, " ")}…`;
}

function formatTokens(n: number) {
  return n >= 10_000 ? `${(n / 1000).toFixed(0)}k` : n >= 1000 ? `${(n / 1000).toFixed(1)}k` : String(n);
}

/** Model reasoning ("thinking"), streamed live and collapsible afterwards. */
function Reasoning({ text, live }: { text: string; live: boolean }) {
  const [open, setOpen] = useState(true);
  return (
    <div className="border-t border-line px-3 py-2">
      <button onClick={() => setOpen((o) => !o)} className="flex items-center gap-1.5 text-[11px] font-medium text-faint hover:text-fg">
        <ChevronDown className={cn("size-3 transition-transform", !open && "-rotate-90")} />
        {live ? "Thinking…" : "Reasoning"}
      </button>
      {open && (
        <div className="mt-1 max-h-40 overflow-y-auto border-l-2 border-line pl-2.5 text-[12px] leading-relaxed whitespace-pre-wrap text-muted italic">
          {text.length > 4000 ? `…${text.slice(-4000)}` : text}
        </div>
      )}
    </div>
  );
}

const KIND_FILTERS = [
  { id: "all", label: "All" },
  { id: "messages", label: "Tokens", kinds: ["token", "reasoning"] },
  { id: "tools", label: "Tools", kinds: ["tool_args", "tool_start", "tool_end"] },
  { id: "steps", label: "Steps", kinds: ["node_start", "node_end", "node_error", "step", "interrupt", "done", "fatal"] },
  { id: "usage", label: "Usage", kinds: ["usage"] },
] as const;

const KIND_LABEL: Record<StreamEntry["kind"], string> = {
  token: "text-delta",
  reasoning: "reasoning-delta",
  tool_args: "tool-call-delta",
  tool_start: "tool-started",
  tool_end: "tool-finished",
  usage: "usage",
  step: "lifecycle",
  custom: "custom",
  node_start: "node-started",
  node_end: "node-finished",
  node_error: "node-error",
  log: "log",
  interrupt: "interrupt",
  done: "done",
  fatal: "error",
};

/** The live event stream of a run (LangChain Event Streaming v3), with deltas merged. */
function EventsTab({ onFocusNode }: { onFocusNode: (id: string) => void }) {
  const stream = useBuilder((s) => s.stream);
  const startedAt = useBuilder((s) => s.runStartedAt);
  const nodes = useBuilder((s) => s.nodes);
  const [filter, setFilter] = useState<(typeof KIND_FILTERS)[number]["id"]>("all");
  const [follow, setFollow] = useState(true);
  const scroller = useRef<HTMLDivElement>(null);
  const active = KIND_FILTERS.find((f) => f.id === filter)!;
  const rows = "kinds" in active ? stream.filter((e) => (active.kinds as readonly string[]).includes(e.kind)) : stream;
  const label = (id?: string) => nodes.find((n) => n.id === id)?.data.label;

  useEffect(() => {
    if (follow && scroller.current) scroller.current.scrollTop = scroller.current.scrollHeight;
  }, [rows.length, stream, follow]);

  return (
    <div className="flex h-full flex-col">
      <div className="flex items-center gap-1 border-b border-line px-3 py-1.5">
        {KIND_FILTERS.map((f) => (
          <button
            key={f.id}
            onClick={() => setFilter(f.id)}
            className={cn("rounded-md px-2 py-0.5 text-[12px]", filter === f.id ? "bg-hover text-fg" : "text-muted hover:text-fg")}
          >
            {f.label}
          </button>
        ))}
        <div className="flex-1" />
        <label className="flex items-center gap-1.5 text-[11.5px] text-muted">
          <input type="checkbox" checked={follow} onChange={(e) => setFollow(e.target.checked)} className="accent-[var(--accent)]" /> Follow
        </label>
      </div>
      <div
        ref={scroller}
        className="min-h-0 flex-1 overflow-y-auto font-mono text-[11.5px]"
        onWheel={(e) => {
          if (e.deltaY < 0) setFollow(false);
        }}
      >
        {rows.length === 0 ? (
          <p className="p-6 text-center font-sans text-[12.5px] text-muted">Run the workflow to watch every event stream in: text and reasoning deltas, tool calls as they are written, tool results, token usage and each step.</p>
        ) : (
          <table className="w-full border-collapse">
            <tbody>
              {rows.map((e) => (
                <tr key={e.seq} className="border-b border-line/60 align-top hover:bg-subtle/60">
                  <td className="w-16 py-1 pr-2 pl-3 text-right whitespace-nowrap text-faint">+{((e.at - startedAt) / 1000).toFixed(2)}s</td>
                  <td className="w-32 py-1 pr-2 whitespace-nowrap">
                    <span className={cn(e.kind === "fatal" || e.kind === "node_error" ? "text-err" : e.kind === "token" ? "text-fg" : "text-muted")}>{KIND_LABEL[e.kind]}</span>
                  </td>
                  <td className="w-44 max-w-44 truncate py-1 pr-2 whitespace-nowrap">
                    {e.nodeId ? (
                      <button onClick={() => onFocusNode(e.nodeId!)} className="text-muted hover:text-fg">
                        {label(e.nodeId) ?? e.nodeId}
                      </button>
                    ) : null}
                    {e.source && <span className="text-faint"> › {e.source}</span>}
                  </td>
                  <td className="py-1 pr-3 break-words whitespace-pre-wrap text-fg/90">
                    {["tool_args", "tool_start", "tool_end", "step", "log"].includes(e.kind) && <span className="text-muted">{e.title} </span>}
                    <span className={cn(e.kind === "reasoning" && "text-muted italic")}>{e.text.length > 2000 ? `${e.text.slice(0, 2000)}…` : e.text}</span>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
    </div>
  );
}

/** What the agent has saved to long-term memory across test runs. */
function LongTermMemory({ items, onClear }: { items: MemoryItem[]; onClear: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <div className="mt-2 text-[11.5px] text-muted">
      <div className="flex items-center gap-1.5">
        <Database className="size-3.5" /> Long-term memory: {items.length} saved
        {items.length > 0 && (
          <>
            <button onClick={() => setOpen((o) => !o)} className="ml-1 text-faint hover:text-fg">
              {open ? "hide" : "view"}
            </button>
            <button onClick={onClear} className="text-faint hover:text-err">
              clear
            </button>
          </>
        )}
      </div>
      {open && (
        <ul className="mt-1.5 max-h-40 space-y-1 overflow-y-auto rounded-lg border border-line bg-bg p-2">
          {items.map((m) => (
            <li key={`${m.namespace.join("/")}/${m.key}`} className="leading-snug">
              <span className="font-mono text-faint">{m.key}</span> {String((m.value as { memory?: unknown }).memory ?? JSON.stringify(m.value))}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

/** Saved workflows that Sub-workflow steps run (and the ones they run, up to 3 levels). */
function subworkflowsFor(workflow: Workflow, selfId: string): { subworkflows?: RunRequest["subworkflows"] } {
  const out: NonNullable<RunRequest["subworkflows"]> = {};
  const visit = (wf: Workflow, depth: number) => {
    if (depth > 3) return;
    for (const n of wf.nodes) {
      if (n.type !== "graph.subgraph") continue;
      const id = String(n.data.config.projectId ?? "");
      if (!id || id === selfId || out[id]) continue;
      const p = getProject(id);
      if (!p) continue;
      out[id] = { name: p.name, workflow: p.workflow };
      visit(p.workflow, depth + 1);
    }
  };
  visit(workflow, 1);
  return Object.keys(out).length ? { subworkflows: out } : {};
}
