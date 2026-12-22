import { ResultsLegend, ViewSwitch } from "./ResultsView";
import { useEffect, useMemo, useState } from "react";
import type { ReactNode } from "react";
import {
  Activity,
  AlertTriangle,
  BarChart3,
  BookOpen,
  Box,
  ChevronDown,
  CircleHelp,
  Expand,
  Gauge,
  Glasses,
  Grid2X2,
  Layers3,
  Link2,
  MonitorSmartphone,
  MousePointer2,
  Move3D,
  Palette,
  Pause,
  Play,
  Plus,
  RotateCcw,
  RotateCw,
  Ruler,
  Scan,
  ListChecks,
  Shrink,
  SlidersHorizontal,
  Trash2,
  Wrench,
  Redo2,
  Undo2,
  X,
  Zap,
} from "lucide-react";
import NetworkScene from "../scene/NetworkScene";
import DeviceDialog from "./DeviceDialog";
import { catalog, FLUID_GROUPS, fluidFor, fluids, networkFluid } from "../domain/catalog";
import {
  hasVariants,
  MATERIALS,
  normalizedDiameter,
  VARIANTS,
  variantFor,
} from "../domain/materials";
import { useStore } from "../state/stores";
import type { Quality } from "../state/stores";
import type { ComponentType } from "../domain/types";
import { listStoredAssets } from "../services/assetStorage";
import { startPresenceLoop, usePresence } from "../services/presence";
import {
  BuildStatus,
  Gate,
  PresenceStack,
  ConflictTag,
  PartsList,
  specCode,
  Ticker,
} from "./Panels";

const icons: Record<ComponentType, string> = {
  pipe: "━",
  "curved-pipe": "╰",
  valve: "◉",
  tap: "⌁",
  tank: "▤",
  tee: "┳",
  "check-valve": "▷",
  "flow-meter": "◎",
  "pressure-gauge": "◔",
  cap: "▮",
  custom: "◇",
};

type Workflow = "build" | "simulate" | "diagnose" | "repair";
type InspectorTab = "configure" | "status" | "transform";

/** A labelled group of toolbar controls. */
function ToolGroup(
  { label, children }: { label: string; children: ReactNode },
) {
  return (
    <div className="tool-group" role="group" aria-label={label}>
      <span className="tool-group-label">{label}</span>
      <div className="tool-group-body">{children}</div>
    </div>
  );
}

const HELP: [string, string][] = [
  ["Drag empty space", "Orbit camera"],
  ["Scroll", "Zoom (while placing: nearer / farther)"],
  ["Right-drag", "Pan"],
  ["Click a part", "Select · drag to move"],
  ["Q / E", "Rotate 90° on the chosen axis"],
  ["X / Y / Z", "Lock movement to an axis"],
  ["Arrow keys · W / S", "Nudge selection"],
  ["Delete", "Remove selection"],
  ["Ctrl+D", "Duplicate selection"],
  ["Ctrl+C / Ctrl+V", "Copy and paste a part"],
  ["Ctrl+Z", "Undo my last edit"],
  ["Ctrl+Shift+Z", "Redo"],
  ["Esc", "Cancel placement"],
];

export default function App() {
  const components = useStore((s) => s.components),
    connections = useStore((s) => s.connections),
    selectedId = useStore((s) => s.selected),
    setSelected = useStore((s) => s.setSelected),
    placing = useStore((s) => s.placing),
    setPlacing = useStore((s) => s.setPlacing),
    pressure = useStore((s) => s.pressure),
    setPressure = useStore((s) => s.setPressure),
    run = useStore((s) => s.runSimulation),
    stop = useStore((s) => s.stopSimulation),
    running = useStore((s) => s.running),
    reset = useStore((s) => s.reset),
    diagnostic = useStore((s) => s.diagnostic),
    remove = useStore((s) => s.remove),
    move = useStore((s) => s.move),
    setRotation3 = useStore((s) => s.setRotation3),
    setMaterial = useStore((s) => s.setMaterial),
    setVariant = useStore((s) => s.setVariant),
    explode = useStore((s) => s.explode),
    setExplode = useStore((s) => s.setExplode),
    quality = useStore((s) => s.quality),
    resolvedQuality = useStore((s) => s.resolvedQuality),
    setQuality = useStore((s) => s.setQuality),
    perf = useStore((s) => s.perf),
    setFluid = useStore((s) => s.setFluid),
    setAgeDays = useStore((s) => s.setAgeDays),
    align = useStore((s) => s.align),
    customAssets = useStore((s) => s.customAssets),
    activeCustom = useStore((s) => s.activeCustom),
    addCustomAsset = useStore((s) => s.addCustomAsset),
    selectCustomAsset = useStore((s) => s.selectCustomAsset),
    setConnectionMode = useStore((s) => s.setConnectionMode),
    connectionMode = useStore((s) => s.connectionMode),
    toggleValve = useStore((s) => s.toggleValve),
    initialize = useStore((s) => s.initialize),
    apiStatus = useStore((s) => s.apiStatus),
    apiError = useStore((s) => s.apiError);
  const [tab, setTab] = useState<Workflow>("build");
  const [inspectorTab, setInspectorTab] = useState<InspectorTab>("configure");
  const [filter, setFilter] = useState("");
  const [notice, setNotice] = useState("");
  const [helpOpen, setHelpOpen] = useState(false);
  const [viewMenuOpen, setViewMenuOpen] = useState(false);
  const [statsOpen, setStatsOpen] = useState(
    () => localStorage.getItem("pipelab.stats") === "1",
  );
  const [moveAxis, setMoveAxis] = useState<"free" | "x" | "y" | "z">("free");
  const [rotateAxis, setRotateAxis] = useState<"x" | "y" | "z">("y");
  const [customOpen, setCustomOpen] = useState(false);
  const [customName, setCustomName] = useState("");
  const [customDescription, setCustomDescription] = useState("");
  const [customMaterial, setCustomMaterial] = useState("Steel");
  const [customPressure, setCustomPressure] = useState(100);
  const [customAgeDays, setCustomAgeDays] = useState(0);
  const [customFile, setCustomFile] = useState<File | null>(null);
  const visitor = usePresence((s) => s.visitor);
  const [gateOpen, setGateOpen] = useState(false);
  const [receiptOpen, setReceiptOpen] = useState(false);
  const [directoryOpen, setDirectoryOpen] = useState(false);
  const [deviceOpen, setDeviceOpen] = useState(false);
  const projectId = useStore((s) => s.projectId);
  const selected = components.find((c) => c.id === selectedId);
  const exploded = explode > 0;

  const flash = (message: string, ms = 1600) => {
    setNotice(message);
    setTimeout(() => setNotice(""), ms);
  };
  const turn = (direction: number) => {
    const index = rotateAxis === "x" ? 0 : rotateAxis === "y" ? 1 : 2;
    if (placing) {
      const r: [number, number, number] = [
        ...useStore.getState().placementRotation3,
      ];
      r[index] += direction * Math.PI / 2;
      useStore.getState().setPlacementRotation3(r);
    } else if (selected) {
      const r: [number, number, number] = selected.rotation3
        ? [...selected.rotation3]
        : [0, selected.rotation, 0];
      r[index] += direction * Math.PI / 2;
      setRotation3(selected.id, r);
    }
  };
  const frameScene = () =>
    window.dispatchEvent(new CustomEvent("pipelab:frame-scene"));
  const toggleExplode = () => {
    setExplode(exploded ? 0 : 1);
    // Re-frame once the explode animation has settled.
    setTimeout(frameScene, 650);
  };
  const groups = useMemo(
    () =>
      catalog.filter((c) =>
        c.type !== "custom" &&
        c.name.toLowerCase().includes(filter.toLowerCase())
      ),
    [filter],
  );
  useEffect(() => {
    void initialize();
    void listStoredAssets().then((assets) =>
      useStore.getState().setCustomAssets(assets)
    ).catch(() => {});
  }, [initialize]);
  useEffect(() => startPresenceLoop(), []);
  const capOpenPorts = useStore((s) => s.capOpenPorts);
  const undo = useStore((s) => s.undo);
  const redo = useStore((s) => s.redo);
  const undoLabel = useStore((s) => s.past[s.past.length - 1]?.label);
  const redoLabel = useStore((s) => s.future[s.future.length - 1]?.label);
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("input, textarea, select, [contenteditable]")) return;
      if (!(e.ctrlKey || e.metaKey)) return;
      const key = e.key.toLowerCase();
      const store = useStore.getState();
      if (key === "d" && store.selected) {
        e.preventDefault();
        store.duplicate(store.selected);
      } else if (key === "c" && store.selected && !window.getSelection()?.toString()) {
        store.copy(store.selected);
      } else if (key === "v" && store.clipboard) {
        e.preventDefault();
        store.paste();
      } else if (key === "z" && !e.shiftKey) {
        e.preventDefault();
        undo();
      } else if ((key === "z" && e.shiftKey) || key === "y") {
        e.preventDefault();
        redo();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [undo, redo]);
  useEffect(() => {
    usePresence.getState().announce(selectedId);
  }, [selectedId]);
  useEffect(() => {
    localStorage.setItem("pipelab.stats", statsOpen ? "1" : "0");
  }, [statsOpen]);
  useEffect(() => {
    document.body.dataset.rotateAxis = rotateAxis;
  }, [rotateAxis]);
  const readModel = async (file: File) => {
    const format = file.name.split(".").pop()?.toLowerCase();
    if (format !== "glb" && format !== "obj" && format !== "fbx") {
      throw new Error("Choose a GLB, OBJ, or FBX model file.");
    }
    const dataUrl = await new Promise<string>((resolve, reject) => {
      const reader = new FileReader();
      reader.onload = () => typeof reader.result === "string"
        ? resolve(reader.result)
        : reject(new Error("Could not read model file"));
      reader.onerror = () =>
        reject(reader.error ?? new Error("Could not read model file"));
      reader.readAsDataURL(file);
    });
    return { format, dataUrl, fileName: file.name };
  };
  const launchSimulation = async () => {
    if (running) {
      stop();
      flash("Simulation stopped");
      return;
    }
    await run();
    if (useStore.getState().running) {
      setTab("diagnose");
      flash("Simulation started");
    } else {
      flash("Simulation could not reach the API", 2200);
    }
  };
  const repair = () => {
    if (!diagnostic.rootCause) return;
    remove(diagnostic.rootCause.id);
    setPlacing(diagnostic.rootCause.type);
    setTab("repair");
  };
  const status = apiStatus === "connected"
    ? { label: "Synced", tone: "ok" }
    : apiStatus === "connecting"
    ? { label: "Connecting…", tone: "pending" }
    : { label: "Offline · local only", tone: "error" };
  const canTransform = Boolean(selected || placing) && !exploded;
  const placingName = placing === "custom"
    ? activeCustom?.name
    : catalog.find((c) => c.type === placing)?.name;

  return (
    <main className="app-shell">
      <Ticker />
      <header className="topbar">
        <div className="brand">
          <strong>PipeLab</strong>
          <small>Simulation</small>
        </div>
        <button className="project-name" title="Project">
          Untitled system <ChevronDown size={14} />
        </button>
        <div className="top-actions">
          <PresenceStack onEditSelf={() => setGateOpen(true)} />
          <button
            className="btn ghost device-btn"
            onClick={() => setDeviceOpen(true)}
            title="Join this project from a phone, HoloLens 2 or XREAL One Pro"
          >
            <Glasses size={15} /> <span>On device</span>
          </button>
          <button
            className="btn ghost status-btn"
            onClick={() => setDirectoryOpen(true)}
            title="What this version does, and what is still planned"
          >
            <BookOpen size={15} /> <span>Status</span>
          </button>
          <button
            className={`btn list-btn ${receiptOpen ? "active" : ""}`}
            onClick={() => setReceiptOpen(!receiptOpen)}
            aria-expanded={receiptOpen}
            title="Parts list and event log"
          >
            <ListChecks size={15} /> <span>Parts list</span>
            <b>{components.length}</b>
          </button>
          <span
            className={`sync-chip ${status.tone}`}
            title={apiError ?? "Project state is saved to the API"}
          >
            <i /> {status.label}
          </span>
          <div className="popover-anchor">
            <button
              className={`icon-button ${helpOpen ? "active" : ""}`}
              title="Controls"
              aria-expanded={helpOpen}
              onClick={() => setHelpOpen(!helpOpen)}
            >
              <CircleHelp size={18} />
            </button>
            {helpOpen && (
              <div className="popover help-popover" role="dialog">
                <div className="popover-head">
                  <strong>Controls</strong>
                  <button
                    className="icon-button"
                    aria-label="Close"
                    onClick={() => setHelpOpen(false)}
                  >
                    <X size={14} />
                  </button>
                </div>
                <dl>
                  {HELP.map(([key, action]) => (
                    <div key={key}>
                      <dt>{key}</dt>
                      <dd>{action}</dd>
                    </div>
                  ))}
                </dl>
              </div>
            )}
          </div>
        </div>
      </header>

      <div className="workspace">
        <aside className="tool-rail panel">
          <span className="eyebrow">Steps</span>
          <nav className="mode-tabs">
            {([
              ["build", Grid2X2, "Build"],
              ["simulate", Activity, "Simulate"],
              ["diagnose", AlertTriangle, "Diagnose"],
              ["repair", Wrench, "Repair"],
            ] as const).map(([id, Icon, label], step) => (
              <button
                key={id}
                className={tab === id ? "active" : ""}
                onClick={() => setTab(id)}
              >
                <span className="step-no" aria-hidden="true">{step + 1}</span>
                <Icon size={16} /> {label}
                {id === "diagnose" && diagnostic.rootCause && (
                  <i className="tab-alert" />
                )}
              </button>
            ))}
          </nav>
          <div className="card rail-pressure">
            <label>
              <Gauge size={15} /> Source pressure <b>{pressure}<small> psi</small></b>
            </label>
            <input
              aria-label="Source pressure PSI"
              type="range"
              min="0"
              max="200"
              step="5"
              value={pressure}
              onChange={(e) => setPressure(Number(e.target.value))}
            />
            <div className="stepper-row">
              <button onClick={() => setPressure(Math.max(0, pressure - 5))}>
                −
              </button>
              <input
                aria-label="Source pressure value"
                type="number"
                min="0"
                max="200"
                value={pressure}
                onChange={(e) => setPressure(Number(e.target.value))}
              />
              <button onClick={() => setPressure(Math.min(200, pressure + 5))}>
                +
              </button>
            </div>
          </div>
          <div className="rail-actions">
            <button
              className="btn"
              title="Restore the original starter components"
              onClick={reset}
            >
              <RotateCcw size={14} /> Reset scene
            </button>
            <button className="btn primary" onClick={launchSimulation}>
              {running
                ? <Pause size={14} fill="currentColor" />
                : <Play size={14} fill="currentColor" />}
              {running ? "Stop simulation" : "Run simulation"}
            </button>
          </div>
        </aside>

        <section className="viewport">
          <div className="viewport-toolbar">
            <ToolGroup label="Edit">
              <button
                className={`btn ghost ${!selected && !placing ? "active" : ""}`}
                title="Select (clear selection)"
                onClick={() => {
                  setSelected(null);
                  setPlacing(null);
                }}
              >
                <MousePointer2 size={14} /> Select
              </button>
              <button
                className="btn ghost icon-only"
                aria-label={undoLabel ? `Undo ${undoLabel.toLowerCase()}` : "Nothing to undo"}
                title={undoLabel ? `Undo ${undoLabel.toLowerCase()} (Ctrl+Z)` : "Nothing to undo"}
                disabled={!undoLabel}
                onClick={undo}
              >
                <Undo2 size={14} />
              </button>
              <button
                className="btn ghost icon-only"
                aria-label={redoLabel ? `Redo ${redoLabel.toLowerCase()}` : "Nothing to redo"}
                title={redoLabel ? `Redo ${redoLabel.toLowerCase()} (Ctrl+Shift+Z)` : "Nothing to redo"}
                disabled={!redoLabel}
                onClick={redo}
              >
                <Redo2 size={14} />
              </button>
              {selected && !exploded && (
                <div className="segmented" title="Lock drag movement to an axis">
                  <Move3D size={13} />
                  {(["free", "x", "y", "z"] as const).map((axis) => (
                    <button
                      key={axis}
                      className={`axis-${axis} ${moveAxis === axis ? "active" : ""}`}
                      onClick={() => {
                        setMoveAxis(axis);
                        document.body.dataset.moveAxis = axis;
                      }}
                    >
                      {axis === "free" ? "Free" : axis.toUpperCase()}
                    </button>
                  ))}
                </div>
              )}
              {canTransform && (
                <div className="segmented" title="Rotate by 90° around an axis">
                  <RotateCw size={13} />
                  {(["x", "y", "z"] as const).map((axis) => (
                    <button
                      key={axis}
                      className={`axis-${axis} ${rotateAxis === axis ? "active" : ""}`}
                      aria-label={`Rotate around ${axis.toUpperCase()} axis`}
                      onClick={() => setRotateAxis(axis)}
                    >
                      {axis.toUpperCase()}
                    </button>
                  ))}
                  <button aria-label="Rotate −90°" onClick={() => turn(-1)}>
                    <RotateCcw size={13} />
                  </button>
                  <button aria-label="Rotate +90°" onClick={() => turn(1)}>
                    <RotateCw size={13} />
                  </button>
                </div>
              )}
            </ToolGroup>
            <ToolGroup label="View">
              <ViewSwitch />
              <button
                className={`btn ghost ${exploded ? "active" : ""}`}
                title="Exploded view: pull the assembly apart"
                onClick={toggleExplode}
              >
                {exploded ? <Shrink size={14} /> : <Expand size={14} />}
                {exploded ? "Assemble" : "Explode"}
              </button>
              {exploded && (
                <input
                  className="explode-slider"
                  type="range"
                  min={0}
                  max={100}
                  value={Math.round(explode * 100)}
                  aria-label="Exploded view amount"
                  onChange={(e) => setExplode(Number(e.target.value) / 100)}
                />
              )}
              <button
                className="btn ghost icon-only"
                title="Frame all components"
                onClick={frameScene}
              >
                <Scan size={14} />
              </button>
              <div className="popover-anchor">
                <button
                  className={`btn ghost icon-only ${viewMenuOpen ? "active" : ""}`}
                  title="Render settings"
                  aria-expanded={viewMenuOpen}
                  onClick={() => setViewMenuOpen(!viewMenuOpen)}
                >
                  <SlidersHorizontal size={14} />
                </button>
                {viewMenuOpen && (
                  <div className="popover view-popover" role="dialog">
                    <div className="popover-head">
                      <strong>Render settings</strong>
                      <button
                        className="icon-button"
                        aria-label="Close"
                        onClick={() => setViewMenuOpen(false)}
                      >
                        <X size={14} />
                      </button>
                    </div>
                    <label className="field-label">
                      <MonitorSmartphone size={12} /> Quality
                    </label>
                    <div className="segmented full" role="radiogroup" aria-label="Render quality">
                      {([
                        ["auto", "Auto"],
                        ["high", "High"],
                        ["low", "Low-end"],
                      ] as const).map(([id, label]) => (
                        <button
                          key={id}
                          role="radio"
                          aria-checked={quality === id}
                          className={quality === id ? "active" : ""}
                          onClick={() => setQuality(id as Quality)}
                        >
                          {label}
                        </button>
                      ))}
                    </div>
                    <p className="hint">
                      Running on the <b>{resolvedQuality}</b> profile.
                      {quality === "auto" &&
                        " Auto starts low on weak devices and steps resolution with the frame rate."}
                    </p>
                    <button
                      className={`btn toggle ${statsOpen ? "on" : ""}`}
                      onClick={() => setStatsOpen(!statsOpen)}
                    >
                      <BarChart3 size={14} />
                      {statsOpen ? "Hide render stats" : "Show render stats"}
                    </button>
                  </div>
                )}
              </div>
            </ToolGroup>
            <ToolGroup label="Assembly">
              <button
                className="btn ghost"
                title="Snap each connected pair together"
                disabled={exploded}
                onClick={() => {
                  align();
                  flash("Connected ports aligned");
                }}
              >
                <Layers3 size={14} /> Align
              </button>
              <button
                className="btn ghost"
                title="Fit an end cap on every open port, so none can leak"
                disabled={exploded}
                onClick={() => {
                  const n = capOpenPorts();
                  flash(n ? `Capped ${n} open port${n === 1 ? "" : "s"}` : "No open ports to cap");
                }}
              >
                ▮ Cap open ports
              </button>
            </ToolGroup>
          </div>

          <div className="scene-wrap">
            <NetworkScene />
            <div className="scene-overlay top-left">
              {exploded && <span className="chip">Exploded view</span>}
              {connectionMode && (
                <span className="chip accent">
                  Connect mode · click the part to join
                </span>
              )}
              {statsOpen && (
                <span className="chip mono" aria-label="Render performance">
                  <b>{perf.fps}</b> fps · {perf.calls} draws ·{" "}
                  {(perf.triangles / 1000).toFixed(1)}k tris · dpr {perf.dpr}
                </span>
              )}
            </div>
            {placing && (
              <div className="placement-tip">
                <strong>Placing {placingName}</strong>
                <span><kbd>Mouse</kbd> move</span>
                <span><kbd>Scroll</kbd> nearer / farther</span>
                <span><kbd>Click</kbd> place</span>
                <span><kbd>Q</kbd>/<kbd>E</kbd> rotate</span>
                <span><kbd>Esc</kbd> cancel</span>
              </div>
            )}
            {apiError && <div className="api-error">{apiError}</div>}
            <ResultsLegend />
            <ConflictTag />
          </div>

          <footer className="status-strip">
            <span className={components.length > 50 ? "over" : ""}>
              {components.length} parts
              {components.length > 50 &&
                " · above ~50 parts the frame rate can drop below 60 FPS"}
            </span>
            <span>{connections.length} connections</span>
            <span className={running ? "live" : ""}>
              <i className="dot" /> {running ? "Simulating" : "Idle"}
            </span>
            <span>Render · {resolvedQuality}</span>
            <span className="status-hint">
              Drag to orbit · scroll to zoom · right-drag to pan
            </span>
          </footer>
        </section>

        <aside className="properties panel">
          {selected
            ? (
              <>
                <div className="inspector-head">
                  <div className={`object-preview ${selected.type}`}>
                    {icons[selected.type]}
                  </div>
                  <div className="inspector-title">
                    <h2>{selected.name}</h2>
                    <span className="meta">
                      {selected.material} ·{" "}
                      {hasVariants(selected)
                        ? variantFor(selected.diameter).key
                        : "Vessel"} · {selected.id.slice(0, 6).toUpperCase()}
                    </span>
                  </div>
                  <span className={`state-chip ${selected.status}`}>
                    {selected.status}
                  </span>
                </div>
                <div className="product-label">
                  <div className="product-sku">
                    <span>{specCode(selected.type, selected.material, selected.diameter)}</span>
                  </div>
                  <div className="spec-card">
                    <small>Rated</small>
                    <b>{selected.maxPressure}</b>
                    <small>psi</small>
                  </div>
                </div>
                {selected.customAssetId &&
                  customAssets.find((asset) =>
                    asset.id === selected.customAssetId
                  )?.description && (
                  <p className="inspector-description">
                    {customAssets.find((asset) =>
                      asset.id === selected.customAssetId
                    )?.description}
                  </p>
                )}
                <div className="tabs" role="tablist">
                  {([
                    ["configure", Palette, "Configure"],
                    ["status", Activity, "Status"],
                    ["transform", Ruler, "Transform"],
                  ] as const).map(([id, Icon, label]) => (
                    <button
                      key={id}
                      role="tab"
                      aria-selected={inspectorTab === id}
                      className={inspectorTab === id ? "active" : ""}
                      onClick={() => setInspectorTab(id)}
                    >
                      <Icon size={13} /> {label}
                    </button>
                  ))}
                </div>

                {inspectorTab === "configure" && (
                  <div className="tab-panel">
                    <p className="owner-note">
                      <span className="owner user">You own</span>
                      Material, size, fluid and setpoints. Live readings never
                      overwrite these.
                    </p>
                    <section className="field">
                      <label className="field-label">Material</label>
                      <div
                        className="material-swatches"
                        role="radiogroup"
                        aria-label="Material"
                      >
                        {MATERIALS.map((m) => (
                          <button
                            key={m.name}
                            role="radio"
                            aria-checked={selected.material === m.name}
                            className={selected.material === m.name
                              ? "active"
                              : ""}
                            title={`${m.name} · ${m.basePressure} PSI at DN25`}
                            onClick={() => setMaterial(selected.id, m.name)}
                          >
                            <i
                              style={{
                                background:
                                  `radial-gradient(circle at 35% 30%, #fff ${
                                    m.roughness < .2 ? "0%" : "-40%"
                                  }, ${m.color} 55%, #0006 130%)`,
                                opacity: m.opacity < 1 ? .65 : 1,
                              }}
                            />
                            <span>{m.name}</span>
                          </button>
                        ))}
                      </div>
                    </section>
                    {hasVariants(selected) && (
                      <section className="field">
                        <label className="field-label">Size</label>
                        <div className="size-chips" role="radiogroup" aria-label="Size variant">
                          {VARIANTS.map((v) => (
                            <button
                              key={v.key}
                              role="radio"
                              aria-checked={variantFor(selected.diameter).key === v.key}
                              className={variantFor(selected.diameter).key === v.key
                                ? "active"
                                : ""}
                              title={v.label}
                              onClick={() => setVariant(selected.id, v.key)}
                            >
                              <b>{v.key}</b>
                              <small>{v.label.split("·")[1]?.trim()}</small>
                            </button>
                          ))}
                        </div>
                      </section>
                    )}
                    <div className="readouts">
                      <div>
                        <span>Bore</span>
                        <b>
                          {Math.round(normalizedDiameter(selected.diameter) * 1000)}
                          <small> mm</small>
                        </b>
                      </div>
                      <div>
                        <span>Rated pressure</span>
                        <b>
                          {selected.maxPressure}
                          <small> PSI</small>
                        </b>
                      </div>
                    </div>
                    {(selected.type === "valve" || selected.type === "tap") && (
                      <button
                        className={`btn toggle ${selected.open ? "on" : "off"}`}
                        onClick={() => toggleValve(selected.id)}
                      >
                        <Zap size={14} />
                        {selected.type === "tap"
                          ? (selected.open ? "Outlet open · flowing" : "Outlet closed")
                          : (selected.open ? "Valve open" : "Valve closed")}
                      </button>
                    )}
                    <div className="field-pair">
                      <section className="field">
                        <label className="field-label" htmlFor="fluid">
                          {selected.type === "tank" ? "Fluid in the network" : "Carries"}
                        </label>
                        {selected.type === "tank"
                          ? (
                            <select
                              id="fluid"
                              className="input"
                              value={fluidFor(selected.fluid).name}
                              onChange={(e) => setFluid(selected.id, e.target.value)}
                            >
                              {FLUID_GROUPS.map((group) => (
                                <optgroup key={group} label={group}>
                                  {fluids.filter((f) => f.group === group).map((f) => (
                                    <option key={f.name} value={f.name}>{f.name}</option>
                                  ))}
                                </optgroup>
                              ))}
                            </select>
                          )
                          : (
                            <output id="fluid" className="input readonly" title="Set on the source tank">
                              {networkFluid(components).name}
                              <small> · set at the tank</small>
                            </output>
                          )}
                      </section>
                      <section className="field">
                        <label className="field-label" htmlFor="age">
                          Service age · days
                        </label>
                        <input
                          id="age"
                          className="input"
                          type="number"
                          min="0"
                          value={selected.ageDays ?? 0}
                          onChange={(e) =>
                            setAgeDays(selected.id, Number(e.target.value))}
                        />
                      </section>
                    </div>
                  </div>
                )}

                {inspectorTab === "status" && (
                  <div className="tab-panel">
                    <p className="owner-note">
                      <span className="owner sensor">Sensor fields</span>
                      Simulated for now. A flow sensor will own these
                      once the telemetry tier is built.
                    </p>
                    <div className="metrics">
                      <div>
                        <span>Pressure</span>
                        <b>
                          {selected.pressure.toFixed(1)}
                          <small> PSI</small>
                        </b>
                      </div>
                      <div>
                        <span>Flow</span>
                        <b>
                          {selected.flow.toFixed(1)}
                          <small> L/min</small>
                        </b>
                      </div>
                      <div>
                        <span>Health</span>
                        <b>
                          {Math.round(selected.health ?? 100)}
                          <small> %</small>
                        </b>
                      </div>
                      <div>
                        <span>Service life</span>
                        <b>
                          {selected.lifeDays === undefined
                            ? "—"
                            : selected.lifeDays}
                          <small> days</small>
                        </b>
                      </div>
                    </div>
                    {!running && (
                      <p className="hint">
                        Run the simulation to update live values.
                      </p>
                    )}
                    {running && (selected.statusReasons?.length ?? 0) > 0 && (
                      <ul className="status-reasons" aria-label="Why this status">
                        {selected.statusReasons!.map((r) => (
                          <li key={r.kind + r.text} className={r.level}>
                            <b>{r.level === "failed" ? "Fails" : "Warning"}</b> {r.text}
                          </li>
                        ))}
                      </ul>
                    )}
                    <label className="field-label">
                      Ports · {selected.ports.length}
                    </label>
                    <ul className="port-list">
                      {selected.ports.map((p) => {
                        const linked = connections.some((edge) =>
                          (edge.fromComponent === selected.id &&
                            edge.fromPort === p.id) ||
                          (edge.toComponent === selected.id &&
                            edge.toPort === p.id)
                        );
                        return (
                          <li key={p.id}>
                            <i className={linked ? "linked" : ""} />
                            <b>{p.id}</b>
                            <span>{linked ? "connected" : "open"}</span>
                          </li>
                        );
                      })}
                    </ul>
                  </div>
                )}

                {inspectorTab === "transform" && (
                  <div className="tab-panel">
                    <label className="field-label">Position · m</label>
                    <div className="xyz-controls">
                      {(["X", "Y", "Z"] as const).map((axis, i) => (
                        <label key={axis}>
                          <span className={`axis axis-${axis.toLowerCase()}`}>
                            {axis}
                          </span>
                          <input
                            aria-label={`Position ${axis}`}
                            type="number"
                            step="0.5"
                            value={Number(selected.position[i].toFixed(2))}
                            onChange={(e) => {
                              const p: [number, number, number] = [
                                ...selected.position,
                              ];
                              p[i] = Number(e.target.value);
                              move(selected.id, p);
                            }}
                          />
                        </label>
                      ))}
                    </div>
                    <label className="field-label">Rotation · °</label>
                    <div className="xyz-controls">
                      {(["X", "Y", "Z"] as const).map((axis, i) => (
                        <label key={axis}>
                          <span className={`axis axis-${axis.toLowerCase()}`}>
                            {axis}
                          </span>
                          <input
                            aria-label={`Rotation ${axis}`}
                            type="number"
                            step="15"
                            value={Math.round(
                              (selected.rotation3?.[i] ??
                                (i === 1 ? selected.rotation : 0)) *
                                180 / Math.PI,
                            )}
                            onChange={(e) => {
                              const r: [number, number, number] =
                                selected.rotation3
                                  ? [...selected.rotation3]
                                  : [0, selected.rotation, 0];
                              r[i] = Number(e.target.value) * Math.PI / 180;
                              setRotation3(selected.id, r);
                            }}
                          />
                        </label>
                      ))}
                    </div>
                    <button
                      className={`btn ${connectionMode ? "active" : ""}`}
                      onClick={() => setConnectionMode(!connectionMode)}
                    >
                      <Link2 size={14} />
                      {connectionMode
                        ? "Click another part to connect"
                        : "Connect to another part"}
                    </button>
                    <button
                      className="btn danger"
                      onClick={() => remove(selected.id)}
                    >
                      <Trash2 size={14} /> Delete part
                    </button>
                  </div>
                )}
              </>
            )
            : (
              <div className="empty-inspector">
                <div className="empty-icon">
                  <MousePointer2 size={20} />
                </div>
                <strong>Select a part to configure it</strong>
                <p>
                  Click any part in the scene to change its material, size and
                  position — or pick a part from the library below to add one.
                </p>
              </div>
            )}
        </aside>
      </div>

      <section className="inventory-dock">
        <div className="dock-heading">
          <span className="eyebrow">Parts library</span>
          <strong>
            Parts{" "}
            <small>
              {catalog.filter((item) => item.type !== "custom").length +
                customAssets.length}
            </small>
          </strong>
          <input
            className="input dock-search"
            aria-label="Search parts"
            placeholder="Filter parts"
            value={filter}
            onChange={(e) => setFilter(e.target.value)}
          />
          <button
            className="btn primary"
            onClick={() => {
              setCustomName("");
              setCustomDescription("");
              setCustomAgeDays(0);
              setCustomFile(null);
              setCustomOpen(true);
            }}
          >
            <Plus size={14} /> New object
          </button>
        </div>
        <div className="inventory-slots">
          {groups.map((c, i) => (
            <button
              key={c.type}
              className={`hotbar-slot ${placing === c.type ? "active" : ""}`}
              onClick={() => setPlacing(c.type)}
              title={`${c.name} — ${String(c.properties.description ?? "")}`}
            >
              <b>{i + 1}</b>
              <span className={`slot-model ${c.type}`}>{icons[c.type]}</span>
              <span className="part-chip">
                <small>{c.name}</small>
                <em>
                  {String(c.properties.maxPressure ?? "")}
                  <i>psi</i>
                </em>
              </span>
            </button>
          ))}
          {customAssets.filter((asset) =>
            asset.name.toLowerCase().includes(filter.toLowerCase())
          ).map((asset, i) => (
            <button
              key={asset.id}
              className={`hotbar-slot ${
                placing === "custom" && activeCustom?.id === asset.id
                  ? "active"
                  : ""
              }`}
              onClick={() => selectCustomAsset(asset)}
              title={`${asset.name} — ${asset.description}`}
            >
              <b>{groups.length + i + 1}</b>
              <span className="slot-model">
                <Box size={19} />
              </span>
              <span className="part-chip">
                <small>{asset.name}</small>
                <em>
                  {asset.maxPressure}
                  <i>psi</i>
                </em>
              </span>
            </button>
          ))}
          <span className="dock-hint">
            Pick a part, point at an open pipe end and click. It snaps on.
          </span>
        </div>
      </section>

      {tab !== "build" && (
        <section className="bottom-drawer">
          <div className="drawer-head">
            <div>
              <span className="eyebrow">
                {tab === "diagnose"
                  ? "System analysis"
                  : tab === "repair"
                  ? "Repair workflow"
                  : "Simulation"}
              </span>
              <h2>
                {tab === "diagnose"
                  ? "Diagnostics"
                  : tab === "repair"
                  ? "Component repair"
                  : "Pressure simulation"}
              </h2>
            </div>
            <button
              className="icon-button"
              aria-label="Close"
              onClick={() => setTab("build")}
            >
              <X size={16} />
            </button>
          </div>
          {tab === "diagnose"
            ? (
              <div
                className={`diagnostic-card ${
                  diagnostic.rootCause ? "failed" : "stable"
                }`}
              >
                <div className="diagnostic-icon">
                  {diagnostic.rootCause
                    ? <AlertTriangle size={18} />
                    : <Activity size={18} />}
                </div>
                <div className="diagnostic-copy">
                  <strong>
                    {diagnostic.rootCause
                      ? "Root cause · " + diagnostic.rootCause.name
                      : "System stable"}
                  </strong>
                  <p>{diagnostic.message}</p>
                  <small>{diagnostic.recommendation}</small>
                </div>
                {diagnostic.rootCause && (
                  <button className="btn warn" onClick={repair}>
                    <Wrench size={14} /> Replace component
                  </button>
                )}
              </div>
            )
            : tab === "repair"
            ? (
              <div className="drawer-message">
                <Wrench size={16} />
                <span>
                  {placing
                    ? `Replacement selected: ${placingName}. Point at the open pipe end and click to place it.`
                    : "Select a failed component in diagnostics to start a repair."}
                </span>
              </div>
            )
            : (
              <div className="drawer-message">
                <Activity size={16} />
                <span>
                  Deterministic network simulation · {components.length}{" "}
                  parts · {connections.length} connections. Set the source
                  pressure on the left and press Run.
                </span>
              </div>
            )}
        </section>
      )}

      {customOpen && (
        <div className="custom-modal">
          <form
            className="custom-dialog"
            onSubmit={async (e) => {
              e.preventDefault();
              if (!customName.trim()) {
                setNotice("Give your object a name first.");
                return;
              }
              try {
                const model = customFile
                  ? await readModel(customFile)
                  : undefined;
                const asset = {
                  name: customName.trim(),
                  material: customMaterial,
                  maxPressure: customPressure,
                  ageDays: customAgeDays,
                  description: customDescription.trim() ||
                    "User-defined inline object",
                  ...(customFile && model
                    ? {
                      fileName: model.fileName,
                      format: model.format as "glb" | "obj" | "fbx",
                      dataUrl: model.dataUrl,
                    }
                    : {}),
                };
                await addCustomAsset(asset);
                const savedAssets = useStore.getState().customAssets;
                const created = savedAssets[savedAssets.length - 1];
                if (created) selectCustomAsset(created);
                setCustomOpen(false);
                flash("Object saved — click the scene to place it", 2600);
              } catch (error) {
                setNotice(
                  error instanceof Error
                    ? error.message
                    : "Could not save this object in the browser asset library.",
                );
              }
            }}
          >
            <div>
              <span className="eyebrow">Custom object</span>
              <h2>Create a placeable object</h2>
            </div>
            <label>
              Name
              <input
                className="input"
                value={customName}
                onChange={(e) => setCustomName(e.target.value)}
                autoFocus
              />
            </label>
            <label>
              Description
              <textarea
                className="input"
                value={customDescription}
                onChange={(e) => setCustomDescription(e.target.value)}
                placeholder="What does this part do?"
                rows={3}
              />
            </label>
            <label>
              3D model (optional)
              <input
                type="file"
                accept=".glb,.obj,.fbx,model/gltf-binary,application/octet-stream,text/plain"
                onChange={(e) =>
                  setCustomFile(e.currentTarget.files?.[0] ?? null)}
              />
              <small className="hint">
                GLB, OBJ or FBX. Leave empty to use a simple placeholder shape.
              </small>
            </label>
            <div className="field-pair">
              <label>
                Service age · days
                <input
                  className="input"
                  type="number"
                  min="0"
                  value={customAgeDays}
                  onChange={(e) => setCustomAgeDays(Number(e.target.value))}
                />
              </label>
              <label>
                Pressure rating · PSI
                <input
                  className="input"
                  type="number"
                  min="1"
                  value={customPressure}
                  onChange={(e) => setCustomPressure(Number(e.target.value))}
                />
              </label>
            </div>
            <label>
              Material
              <select
                className="input"
                value={customMaterial}
                onChange={(e) => setCustomMaterial(e.target.value)}
              >
                {MATERIALS.map((m) => <option key={m.name}>{m.name}</option>)}
              </select>
            </label>
            <div className="modal-actions">
              <button
                type="button"
                className="btn"
                onClick={() => setCustomOpen(false)}
              >
                Cancel
              </button>
              <button type="submit" className="btn primary">
                Save object
              </button>
            </div>
          </form>
        </div>
      )}
      {notice && <div className="toast">{notice}</div>}
      {receiptOpen && <PartsList onClose={() => setReceiptOpen(false)} />}
      {directoryOpen && <BuildStatus onClose={() => setDirectoryOpen(false)} />}
      {deviceOpen && <DeviceDialog projectId={projectId} onClose={() => setDeviceOpen(false)} />}
      {(!visitor || gateOpen) && (
        <Gate onClose={visitor ? () => setGateOpen(false) : undefined} />
      )}
    </main>
  );
}
