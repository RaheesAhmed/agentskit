"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ReactFlow,
  ReactFlowProvider,
  Background,
  BackgroundVariant,
  MiniMap,
  useReactFlow,
  useViewport,
  type NodeTypes,
  type EdgeTypes,
} from "@xyflow/react";
import {
  ArrowLeft, Plus, Undo2, Redo2, ZoomIn, ZoomOut, Maximize, Workflow, ShieldCheck, Play, Code2, MoreHorizontal, PanelLeft, PanelRight,
  Copy, Download, Trash2, Keyboard, Check, Loader2, CircleAlert, LayoutTemplate, Layers, Compass,
} from "lucide-react";
import { useBuilder, toWorkflow, isValidConnection, findCompatibleConnection, type AkNode, type AkEdge } from "@/lib/builder/store";
import { autoLayout } from "@/lib/builder/layout";
import { RECIPES, instantiateRecipe } from "@/lib/builder/recipes";
import { getProject, saveProject, duplicateProject, deleteProject, renameProject, importProjects } from "@/lib/store/projects";
import { groupAsSubgraph } from "@/lib/builder/group";
import { useSettings } from "@/lib/store/settings";
import { useHydrated } from "@/lib/store/local";
import { validateWorkflow } from "@/lib/workflow/validate";
import { categoryOf } from "@/lib/workflow/registry";
import type { Project } from "@/lib/workflow/types";
import { downloadBlob, cn, toIdent } from "@/lib/utils";
import { AkNodeComponent } from "./ak-node";
import { AkEdgeComponent } from "./ak-edge";
import { ComponentLibrary, DND_TYPE } from "./library";
import { Inspector } from "./inspector";
import { BottomPanel } from "./test-panel";
import { ResizableBottom } from "./resizable-panel";
import { ComponentPicker } from "./component-picker";
import { TraceScrubber } from "./trace-scrubber";
import { Tour } from "./tour";
import { ExportDialog } from "./export-dialog";
import { OutputViewer } from "./output-viewer";
import { Button, buttonClass } from "../ui/button";
import { Menu } from "../ui/menu";
import { ConfirmDialog, Dialog } from "../ui/dialog";
import { Kbd } from "../ui/field";
import { toast } from "../ui/toast";
import { LogoMark } from "../logo";

const nodeTypes: NodeTypes = { ak: AkNodeComponent };
const edgeTypes: EdgeTypes = { ak: AkEdgeComponent };

export function Builder({ id }: { id: string }) {
  const hydrated = useHydrated();
  const project = hydrated ? getProject(id) : undefined;
  if (!hydrated) return <BuilderSkeleton />;
  if (!project) return <NotFound />;
  return (
    <ReactFlowProvider>
      <BuilderInner project={project} />
    </ReactFlowProvider>
  );
}

function BuilderSkeleton() {
  return (
    <div className="flex h-screen flex-col">
      <div className="h-12 border-b border-line bg-panel" />
      <div className="dot-grid flex flex-1 items-center justify-center bg-canvas">
        <Loader2 className="size-5 animate-spin text-faint" />
      </div>
    </div>
  );
}

function NotFound() {
  return (
    <div className="dot-grid flex h-screen flex-col items-center justify-center bg-canvas px-6 text-center">
      <LogoMark className="size-10" />
      <h1 className="mt-4 text-lg font-semibold">Project not found</h1>
      <p className="mt-1 max-w-sm text-[13px] text-muted">This project isn&apos;t saved in this browser. Projects live in local storage, so they don&apos;t sync between devices.</p>
      <div className="mt-5 flex gap-2">
        <Link href="/dashboard" className={buttonClass("primary")}>
          Go to dashboard
        </Link>
        <Link href="/templates" className={buttonClass("outline")}>
          <LayoutTemplate /> Templates
        </Link>
      </div>
    </div>
  );
}

function isTyping(el: EventTarget | null) {
  const t = el as HTMLElement | null;
  return !!t && (t.tagName === "INPUT" || t.tagName === "TEXTAREA" || t.tagName === "SELECT" || t.isContentEditable);
}

function BuilderInner({ project }: { project: Project }) {
  const router = useRouter();
  const settings = useSettings();
  const rf = useReactFlow<AkNode, AkEdge>();
  const { zoom } = useViewport();
  const wrapper = useRef<HTMLDivElement>(null);

  // Semantic zoom: the canvas melts into chips when zoomed out, and detail returns as you zoom in.
  const setZoomTier = useBuilder((s) => s.setZoomTier);
  useEffect(() => {
    setZoomTier(zoom < 0.6 ? 0 : zoom < 0.82 ? 1 : 2);
  }, [zoom, setZoomTier]);

  // Explain mode: hold Alt and hovering any step explains it in plain language.
  const explain = useBuilder((s) => s.explain);
  const setExplain = useBuilder((s) => s.setExplain);
  useEffect(() => {
    const down = (e: KeyboardEvent) => e.key === "Alt" && setExplain(true);
    const up = (e: KeyboardEvent) => e.key === "Alt" && setExplain(false);
    const reset = () => setExplain(false);
    window.addEventListener("keydown", down);
    window.addEventListener("keyup", up);
    window.addEventListener("blur", reset);
    return () => {
      window.removeEventListener("keydown", down);
      window.removeEventListener("keyup", up);
      window.removeEventListener("blur", reset);
    };
  }, [setExplain]);

  const load = useBuilder((s) => s.load);
  const nodes = useBuilder((s) => s.nodes);
  const edges = useBuilder((s) => s.edges);
  const name = useBuilder((s) => s.projectName);
  const revision = useBuilder((s) => s.revision);
  const canUndo = useBuilder((s) => s.past.length > 0);
  const canRedo = useBuilder((s) => s.future.length > 0);
  const { onNodesChange, onEdgesChange, connect, reconnectEdge, addNode, undo, redo, deleteNodes, duplicateNodes, setPositions, select, setName, setHighlight } = useBuilder.getState();

  const [description, setDescription] = useState(project.description);
  const [saved, setSaved] = useState<"saved" | "saving" | "unsaved">("saved");
  const [showLibrary, setShowLibrary] = useState(true);
  const [showInspector, setShowInspector] = useState(true);
  const [bottom, setBottom] = useState<null | "test" | "events" | "logs" | "problems">(null);
  // A replay (time travel) runs in the Test tab, so show it.
  const pendingReplay = useBuilder((s) => s.pendingReplay);
  if (pendingReplay && bottom !== "test") setBottom("test");
  const [panelMax, setPanelMax] = useState(false);
  const [exporting, setExporting] = useState<Project | null>(null);
  const [confirmDelete, setConfirmDelete] = useState(false);
  const [shortcuts, setShortcuts] = useState(false);
  // First visit gets the walkthrough; the menu can bring it back.
  const [tour, setTour] = useState(() => {
    try {
      return !localStorage.getItem("agentskit:tour:v1");
    } catch {
      return false;
    }
  });
  useEffect(() => {
    if (!tour) return;
    try {
      localStorage.setItem("agentskit:tour:v1", "1");
    } catch {}
  }, [tour]);
  const clipboard = useRef<{ nodes: AkNode[]; edges: AkEdge[] } | null>(null);
  const loadedFor = useRef<string | null>(null);

  // Load the project into the editor store once.
  useEffect(() => {
    if (loadedFor.current === project.id) return;
    loadedFor.current = project.id;
    load(project.id, project.name, project.workflow);
    const narrow = window.innerWidth < 1024;
    setShowLibrary(!narrow);
    setShowInspector(!narrow);
    requestAnimationFrame(() => rf.fitView({ padding: 0.2, maxZoom: 1 }));
  }, [project, load, rf]);

  const stateVars = useBuilder((s) => s.stateVars);
  const contextVars = useBuilder((s) => s.contextVars);
  const workflow = useMemo(() => toWorkflow(nodes, edges, stateVars, contextVars), [nodes, edges, stateVars, contextVars]);
  const validation = useMemo(() => validateWorkflow(workflow), [workflow]);

  // Autosave
  const save = useCallback(() => {
    const s = useBuilder.getState();
    saveProject(project.id, { name: s.projectName || "Untitled agent", description, workflow: toWorkflow(s.nodes, s.edges, s.stateVars, s.contextVars) });
    setSaved("saved");
  }, [project.id, description]);

  const first = useRef(true);
  useEffect(() => {
    if (first.current) {
      first.current = false;
      return;
    }
    setSaved("unsaved");
    if (!settings.autosave) return;
    const t = setTimeout(() => {
      setSaved("saving");
      save();
    }, 500);
    return () => clearTimeout(t);
  }, [revision, name, description, settings.autosave, save]);

  // Warn about unsaved changes when autosave is off.
  useEffect(() => {
    if (saved === "saved") return;
    const handler = (e: BeforeUnloadEvent) => {
      save();
      if (!settings.autosave) e.preventDefault();
    };
    window.addEventListener("beforeunload", handler);
    return () => window.removeEventListener("beforeunload", handler);
  }, [saved, save, settings.autosave]);

  /** Centre of the viewport, nudged to the nearest spot no other node occupies. */
  const centerPosition = useCallback(() => {
    const rect = wrapper.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    const c = rf.screenToFlowPosition({ x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 });
    const start = { x: Math.round((c.x - 130) / 20) * 20, y: Math.round((c.y - 60) / 20) * 20 };
    const taken = useBuilder.getState().nodes;
    const free = (p: { x: number; y: number }) => !taken.some((n) => Math.abs(n.position.x - p.x) < 280 && Math.abs(n.position.y - p.y) < 170);
    for (let ring = 0; ring < 8; ring++) {
      for (let dx = -ring; dx <= ring; dx++) {
        for (let dy = -ring; dy <= ring; dy++) {
          if (Math.max(Math.abs(dx), Math.abs(dy)) !== ring) continue;
          const p = { x: start.x + dx * 300, y: start.y + dy * 190 };
          if (free(p)) return p;
        }
      }
    }
    return start;
  }, [rf]);

  /** Opens the component picker at a screen point; new nodes go to free space nearby. */
  const openPickerAt = useCallback(
    (x: number, y: number) => {
      useBuilder.getState().openPicker({ x, y, mode: "free", position: centerPosition() });
    },
    [centerPosition],
  );

  /** Drops a pre-wired recipe fragment near the viewport centre. */
  const addRecipe = useCallback(
    (recipeId: string) => {
      const recipe = RECIPES.find((r) => r.id === recipeId);
      if (!recipe) return;
      const { nodes: rn, edges: re } = instantiateRecipe(recipe, centerPosition());
      const s = useBuilder.getState();
      s.checkpoint("recipe");
      useBuilder.setState((st) => ({ nodes: [...st.nodes, ...rn], edges: [...st.edges, ...re], revision: st.revision + 1 }));
      useBuilder.getState().select(rn.map((n) => n.id));
      toast(`Added “${recipe.name}”`, { description: recipe.hint });
    },
    [centerPosition],
  );

  const focusNode = useCallback(
    (nodeId: string) => {
      const n = useBuilder.getState().nodes.find((x) => x.id === nodeId);
      if (!n) return;
      select([nodeId]);
      setShowInspector(true);
      rf.setCenter(n.position.x + 130, n.position.y + 60, { zoom: Math.max(rf.getZoom(), 0.9), duration: 350 });
      setHighlight(nodeId);
      setTimeout(() => setHighlight(null), 1200);
    },
    [rf, select, setHighlight],
  );

  const arrange = useCallback(() => {
    const s = useBuilder.getState();
    setPositions(autoLayout(s.nodes, s.edges));
    requestAnimationFrame(() => rf.fitView({ padding: 0.2, duration: 400, maxZoom: 1 }));
  }, [rf, setPositions]);

  const groupSelection = useCallback(() => {
    const s = useBuilder.getState();
    const res = groupAsSubgraph({ nodes: s.nodes, edges: s.edges, ids: s.nodes.filter((n) => n.selected).map((n) => n.id), parentName: s.projectName });
    if (!res.ok) {
      toast(res.error, { tone: "error" });
      return;
    }
    s.checkpoint("group");
    importProjects([res.child]);
    useBuilder.setState((st) => ({ nodes: res.nodes, edges: res.edges, revision: st.revision + 1 }));
    toast(`Grouped ${res.grouped} steps into a subgraph`, { description: "Saved as its own workflow. Open it from Projects to edit." });
  }, []);

  const openExport = useCallback(() => {
    save();
    const s = useBuilder.getState();
    setExporting({ ...project, name: s.projectName, description, workflow: toWorkflow(s.nodes, s.edges, s.stateVars, s.contextVars) });
  }, [project, description, save]);

  const runValidate = useCallback(() => {
    setBottom("problems");
    if (validation.ok) toast("Workflow is valid", { description: validation.warnings ? `${validation.warnings} warning(s) to review.` : "No problems found." });
    else toast(`${validation.errors} problem${validation.errors === 1 ? "" : "s"} to fix`, { tone: "error" });
  }, [validation]);

  // Keyboard shortcuts
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (isTyping(e.target)) return;
      const mod = e.metaKey || e.ctrlKey;
      const s = useBuilder.getState();
      // The output viewer handles its own keys.
      if (s.outputNode) return;
      const sel = s.nodes.filter((n) => n.selected).map((n) => n.id);
      if ((e.key === "Delete" || e.key === "Backspace") && !mod) {
        const selEdges = s.edges.filter((ed) => ed.selected).map((ed) => ed.id);
        if (sel.length) deleteNodes(sel);
        else if (selEdges.length) onEdgesChange(selEdges.map((id) => ({ type: "remove", id })));
        e.preventDefault();
      } else if (mod && e.key.toLowerCase() === "z") {
        e.preventDefault();
        if (e.shiftKey) redo();
        else undo();
      } else if (mod && e.key.toLowerCase() === "y") {
        e.preventDefault();
        redo();
      } else if (mod && e.key.toLowerCase() === "d") {
        e.preventDefault();
        if (sel.length) duplicateNodes(sel);
      } else if (mod && e.key.toLowerCase() === "g") {
        e.preventDefault();
        groupSelection();
      } else if (mod && e.key.toLowerCase() === "s") {
        e.preventDefault();
        save();
        toast("Saved");
      } else if (mod && e.key.toLowerCase() === "a") {
        e.preventDefault();
        select(s.nodes.map((n) => n.id));
      } else if (mod && e.key.toLowerCase() === "c" && sel.length) {
        clipboard.current = { nodes: s.nodes.filter((n) => n.selected), edges: s.edges.filter((ed) => sel.includes(ed.source) && sel.includes(ed.target)) };
      } else if (mod && e.key.toLowerCase() === "v" && clipboard.current) {
        e.preventDefault();
        const ids = clipboard.current.nodes.map((n) => n.id).filter((nid) => s.nodes.some((n) => n.id === nid));
        if (ids.length) duplicateNodes(ids);
      } else if (e.key === "Escape") {
        select([]);
      } else if (!mod && e.key.toLowerCase() === "f") {
        rf.fitView({ padding: 0.2, duration: 300, maxZoom: 1 });
      } else if (e.key === "Tab" && !mod) {
        e.preventDefault();
        const rect = wrapper.current?.getBoundingClientRect();
        if (rect) openPickerAt(rect.left + rect.width / 2 - 170, rect.top + 80);
      } else if (e.key === "?") {
        setShortcuts(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [deleteNodes, duplicateNodes, onEdgesChange, redo, undo, rf, save, select, openPickerAt, groupSelection]);

  const onDrop = useCallback(
    (e: React.DragEvent) => {
      e.preventDefault();
      const type = e.dataTransfer.getData(DND_TYPE);
      if (!type) return;
      const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
      addNode(type, { x: p.x - 130, y: p.y - 30 });
      setShowInspector(true);
    },
    [rf, addNode],
  );

  const onAddFromLibrary = useCallback(
    (type: string) => {
      addNode(type, centerPosition());
      setShowInspector(true);
      if (window.innerWidth < 1024) setShowLibrary(false);
    },
    [addNode, centerPosition],
  );

  const commitName = () => {
    const s = useBuilder.getState();
    if (s.projectName.trim() && s.projectName !== project.name) renameProject(project.id, s.projectName.trim());
  };

  const downloadJson = () => {
    const s = useBuilder.getState();
    const data = { ...project, name: s.projectName, description, workflow: toWorkflow(s.nodes, s.edges, s.stateVars, s.contextVars) };
    downloadBlob(new Blob([JSON.stringify(data, null, 2)], { type: "application/json" }), `${toIdent(s.projectName, "agent")}.agentskit.json`);
  };

  return (
    <div className="flex h-dvh flex-col overflow-hidden bg-bg">
      {/* ───────── Toolbar */}
      <header className="flex h-12 shrink-0 items-center gap-1 border-b border-line bg-panel px-2">
        <Link href="/dashboard" className={buttonClass("ghost", "icon")} aria-label="Back to dashboard" title="Back to dashboard">
          <ArrowLeft />
        </Link>
        <Button variant="ghost" size="icon" onClick={() => setShowLibrary((v) => !v)} aria-label="Toggle component library" title="Component library" className={cn(showLibrary && "text-fg")}>
          <PanelLeft />
        </Button>
        <div className="mx-1 h-5 w-px bg-line" />
        <input
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={commitName}
          onKeyDown={(e) => e.key === "Enter" && (e.target as HTMLInputElement).blur()}
          aria-label="Project name"
          className="h-8 w-[min(260px,32vw)] min-w-0 rounded-md bg-transparent px-2 text-[14px] font-semibold hover:bg-hover focus:bg-subtle focus:outline-none"
        />
        <span className="hidden items-center gap-1 text-[12px] text-faint sm:inline-flex" aria-live="polite">
          {saved === "saved" ? <Check className="size-3.5 text-ok" /> : saved === "saving" ? <Loader2 className="size-3.5 animate-spin" /> : <CircleAlert className="size-3.5 text-warn" />}
          {saved === "saved" ? "Saved" : saved === "saving" ? "Saving…" : settings.autosave ? "Unsaved" : "Unsaved — ⌘S"}
        </span>

        <div className="flex-1" />

        <div className="hidden items-center md:flex">
          <Button variant="ghost" size="icon" onClick={undo} disabled={!canUndo} aria-label="Undo" title="Undo (⌘Z)">
            <Undo2 />
          </Button>
          <Button variant="ghost" size="icon" onClick={redo} disabled={!canRedo} aria-label="Redo" title="Redo (⌘⇧Z)">
            <Redo2 />
          </Button>
          <div className="mx-1 h-5 w-px bg-line" />
        </div>

        <Button variant="ghost" size="sm" onClick={runValidate} title="Validate workflow" className="relative">
          <ShieldCheck className={validation.ok ? "text-ok" : "text-err"} />
          <span className="hidden lg:inline">Validate</span>
          {!validation.ok && <span className="rounded-full bg-err px-1.5 text-[10px] font-semibold text-white">{validation.errors}</span>}
        </Button>
        <Button variant="outline" size="sm" onClick={() => setBottom((b) => (b === "test" ? null : "test"))} title="Test agent" data-tour="test">
          <Play /> <span className="hidden sm:inline">Test</span>
        </Button>
        <Button variant="primary" size="sm" onClick={openExport} title="Export code">
          <Code2 /> <span className="hidden sm:inline">Export</span>
        </Button>
        <Menu
          trigger={(p) => (
            <Button variant="ghost" size="icon" aria-label="More actions" {...p}>
              <MoreHorizontal />
            </Button>
          )}
          items={[
            { label: "Undo", icon: <Undo2 />, onSelect: undo, disabled: !canUndo, shortcut: "⌘Z" },
            { label: "Redo", icon: <Redo2 />, onSelect: redo, disabled: !canRedo, shortcut: "⌘⇧Z" },
            { label: "Auto-arrange", icon: <Workflow />, onSelect: arrange },
            "sep",
            {
              label: "Duplicate project",
              icon: <Copy />,
              onSelect: () => {
                save();
                const copy = duplicateProject(project.id);
                if (copy) router.push(`/builder/${copy.id}`);
              },
            },
            { label: "Download workflow JSON", icon: <Download />, onSelect: downloadJson },
            { label: "Keyboard shortcuts", icon: <Keyboard />, onSelect: () => setShortcuts(true), shortcut: "?" },
            { label: "Take the tour", icon: <Compass />, onSelect: () => setTour(true) },
            "sep",
            { label: "Delete project", icon: <Trash2 />, danger: true, onSelect: () => setConfirmDelete(true) },
          ]}
        />
        <Button variant="ghost" size="icon" onClick={() => setShowInspector((v) => !v)} aria-label="Toggle configuration panel" title="Configuration panel" className={cn(showInspector && "text-fg")}>
          <PanelRight />
        </Button>
      </header>

      {/* ───────── Workspace */}
      <div className="relative flex min-h-0 flex-1">
        <aside className="relative z-20 flex h-full shrink-0" aria-label="Component library">
          <ComponentLibrary onAdd={onAddFromLibrary} onRecipe={addRecipe} open={showLibrary} onOpenChange={setShowLibrary} />
        </aside>

        <div className="flex min-w-0 flex-1 flex-col">
          <div ref={wrapper} data-tour="canvas" className="relative min-h-0 flex-1" onDragOver={(e) => (e.preventDefault(), (e.dataTransfer.dropEffect = "move"))} onDrop={onDrop}>
            <ReactFlow<AkNode, AkEdge>
              nodes={nodes}
              edges={edges}
              nodeTypes={nodeTypes}
              edgeTypes={edgeTypes}
              onNodesChange={onNodesChange}
              onEdgesChange={onEdgesChange}
              onConnect={connect}
              onReconnect={(oldEdge, c) => reconnectEdge(oldEdge.id, c)}
              edgesReconnectable
              isValidConnection={(c) => isValidConnection(useBuilder.getState().nodes, c)}
              snapToGrid={settings.snapToGrid}
              snapGrid={[20, 20]}
              deleteKeyCode={null}
              selectionKeyCode="Shift"
              multiSelectionKeyCode={["Meta", "Control"]}
              minZoom={0.15}
              maxZoom={2}
              defaultEdgeOptions={{ type: "ak", reconnectable: true }}
              connectionRadius={40}
              onConnectEnd={(event, state) => {
                if (state.isValid || !state.fromHandle) return;
                const point = "changedTouches" in event ? event.changedTouches[0] : event;
                const el = document.elementFromPoint(point.clientX, point.clientY)?.closest(".react-flow__node");
                const toId = el?.getAttribute("data-id");
                if (!toId) return;
                const { nodes: ns, edges: es } = useBuilder.getState();
                const c = findCompatibleConnection(ns, es, { nodeId: state.fromHandle.nodeId, handleId: state.fromHandle.id ?? null, type: state.fromHandle.type }, toId);
                if (c) connect(c);
                else toast("These can't be connected", { tone: "info", description: "Flow handles connect left → right; resources plug into a matching bottom slot." });
              }}
              proOptions={{ hideAttribution: true }}
              onPaneClick={() => window.innerWidth < 1024 && setShowLibrary(false)}
              zoomOnDoubleClick={false}
              onDoubleClick={(e) => {
                if (!(e.target as HTMLElement).classList.contains("react-flow__pane")) return;
                const p = rf.screenToFlowPosition({ x: e.clientX, y: e.clientY });
                useBuilder.getState().openPicker({ x: e.clientX, y: e.clientY, mode: "free", position: { x: p.x - 130, y: p.y - 40 } });
              }}
            >
              <Background variant={BackgroundVariant.Dots} gap={22} size={1.4} color="var(--grid)" />
              {settings.showMinimap && (
                <MiniMap
                  pannable
                  zoomable
                  position="bottom-right"
                  className="!hidden md:!block"
                  nodeColor={(n) => categoryOf((n as AkNode).data.kind)?.color ?? "var(--muted)"}
                  nodeStrokeWidth={0}
                  nodeBorderRadius={6}
                  maskColor="color-mix(in srgb, var(--bg) 65%, transparent)"
                  style={{ width: 168, height: 112 }}
                />
              )}
            </ReactFlow>
            <CanvasControls zoom={zoom} onArrange={arrange} onAdd={(x, y) => openPickerAt(x, y)} />
            <TraceScrubber />
            {explain && (
              <div className="pointer-events-none absolute left-1/2 top-14 z-10 -translate-x-1/2 rounded-full border border-line bg-panel/95 px-3 py-1 text-[11px] font-medium text-muted shadow-soft backdrop-blur">
                Explain mode · hover a step
              </div>
            )}
            {nodes.filter((n) => n.selected && n.data.kind !== "logic.input" && n.data.kind !== "logic.output").length >= 2 && (
              <div className="absolute left-1/2 top-3 z-20 -translate-x-1/2 rounded-xl border border-line bg-panel/95 p-1 shadow-pop backdrop-blur">
                <Button variant="outline" size="sm" onClick={groupSelection} title="Group selection as subgraph (⌘G)">
                  <Layers /> Group as subgraph
                </Button>
              </div>
            )}
          </div>
          {bottom && (
            <ResizableBottom maximized={panelMax}>
              {() => (
              <BottomPanel
                tab={bottom}
                setTab={setBottom}
                onClose={() => setBottom(null)}
                maximized={panelMax}
                onToggleMaximize={() => setPanelMax((m) => !m)}
                validation={validation}
                onFocusNode={focusNode}
                projectId={project.id}
                projectName={name}
              />
              )}
            </ResizableBottom>
          )}
        </div>

        {showInspector && (
          <aside className="absolute inset-y-0 right-0 z-20 w-[340px] max-w-[92vw] overflow-y-auto border-l border-line bg-panel shadow-pop lg:static lg:shadow-none" aria-label="Configuration">
            <Inspector description={description} onDescription={setDescription} validation={validation} onFocusNode={focusNode} />
          </aside>
        )}
      </div>

      <ComponentPicker />
      <OutputViewer />
      <Tour open={tour} onClose={() => setTour(false)} />
      {exporting && <ExportDialog project={exporting} onClose={() => setExporting(null)} />}
      <ConfirmDialog
        open={confirmDelete}
        onClose={() => setConfirmDelete(false)}
        onConfirm={() => {
          deleteProject(project.id);
          router.push("/dashboard");
        }}
        title={`Delete “${name}”?`}
        description="This removes the project from this browser. It can't be undone."
      />
      <Dialog open={shortcuts} onClose={() => setShortcuts(false)} title="Keyboard shortcuts" footer={<Button onClick={() => setShortcuts(false)}>Close</Button>}>
        <div className="grid grid-cols-2 gap-x-6 gap-y-2 text-[13px]">
          {[
            ["Undo / Redo", "⌘Z / ⌘⇧Z"],
            ["Delete selection", "⌫"],
            ["Duplicate", "⌘D"],
            ["Copy / Paste", "⌘C / ⌘V"],
            ["Group as subgraph", "⌘G"],
            ["Explain a step", "Alt + hover"],
            ["Select all", "⌘A"],
            ["Box select", "Shift + drag"],
            ["Multi-select", "⌘ + click"],
            ["Fit canvas", "F"],
            ["Save", "⌘S"],
            ["Run test", "⌘↵ in input"],
          ].map(([a, b]) => (
            <div key={a} className="flex items-center justify-between gap-3">
              <span className="text-muted">{a}</span>
              <Kbd>{b}</Kbd>
            </div>
          ))}
        </div>
      </Dialog>
    </div>
  );
}

function CanvasControls({ zoom, onArrange, onAdd }: { zoom: number; onArrange: () => void; onAdd: (x: number, y: number) => void }) {
  const rf = useReactFlow();
  const btn = "grid size-8 place-items-center rounded-lg text-muted transition-colors hover:bg-hover hover:text-fg [&_svg]:size-4";
  return (
    <div className="absolute bottom-4 left-4 z-10 flex items-center gap-0.5 rounded-xl border border-line bg-panel/95 p-1 shadow-pop backdrop-blur">
      <button
        className="mr-1 flex h-8 items-center gap-1.5 rounded-lg bg-accent px-2.5 text-[12.5px] font-medium text-white hover:brightness-110 [&_svg]:size-4"
        onClick={(e) => {
          const r = e.currentTarget.getBoundingClientRect();
          onAdd(r.left, r.top - 410);
        }}
        title="Add component (Tab)"
      >
        <Plus /> Add
      </button>
      <button className={btn} onClick={() => rf.zoomOut({ duration: 200 })} aria-label="Zoom out" title="Zoom out">
        <ZoomOut />
      </button>
      <button onClick={() => rf.zoomTo(1, { duration: 200 })} className="h-8 w-11 rounded-lg text-center font-mono text-[11.5px] text-muted hover:bg-hover hover:text-fg" title="Reset to 100%">
        {Math.round(zoom * 100)}%
      </button>
      <button className={btn} onClick={() => rf.zoomIn({ duration: 200 })} aria-label="Zoom in" title="Zoom in">
        <ZoomIn />
      </button>
      <span className="mx-0.5 h-5 w-px bg-line" />
      <button className={btn} onClick={() => rf.fitView({ padding: 0.2, duration: 300, maxZoom: 1 })} aria-label="Fit canvas" title="Fit canvas (F)">
        <Maximize />
      </button>
      <button className={btn} onClick={onArrange} aria-label="Auto-arrange" title="Auto-arrange">
        <Workflow />
      </button>
    </div>
  );
}
