import { useEffect, useRef, useState } from "react";
import { CloudOff, Droplets, LoaderCircle, RefreshCw, TriangleAlert } from "lucide-react";
import { catalog } from "../domain/catalog";
import NetworkScene from "../scene/NetworkScene";
import { useStore } from "../state/stores";
import { resetProject } from "./actions";
import { CanvasToolbar } from "./CanvasToolbar";
import { DRAG_TYPE, dropLibraryItem } from "./PartsLibrary";
import { useUi } from "./uiStore";

export function CanvasStage() {
  const scene = useRef<HTMLDivElement>(null);
  const [dropTarget, setDropTarget] = useState(false);
  const placing = useStore((s) => s.placing);

  const placeInCentre = () => {
    const rect = scene.current?.getBoundingClientRect();
    const { placing: type, activeCustom } = useStore.getState();
    if (!rect || !type) return;
    const key = type === "custom" ? activeCustom?.id : type;
    if (key) dropLibraryItem(key, rect.left + rect.width / 2, rect.top + rect.height / 2);
  };

  return (
    <section className="stage" aria-label="Pipe network">
      <div
        ref={scene}
        className={`scene ${dropTarget ? "drop-target" : ""} ${placing ? "placing" : ""}`}
        onDragOver={(event) => {
          if (!event.dataTransfer.types.includes(DRAG_TYPE)) return;
          event.preventDefault();
          event.dataTransfer.dropEffect = "copy";
          setDropTarget(true);
        }}
        onDragLeave={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget as Node | null)) setDropTarget(false);
        }}
        onDrop={(event) => {
          event.preventDefault();
          setDropTarget(false);
          const key = event.dataTransfer.getData(DRAG_TYPE);
          if (key) dropLibraryItem(key, event.clientX, event.clientY);
        }}
      >
        <NetworkScene />
      </div>
      <CanvasToolbar />
      <div className="stage-notes">
        <ConnectionNotice />
        <SceneHints onPlace={placeInCentre} />
      </div>
      <Speed />
      <ProjectState />
    </section>
  );
}

/** Says what the next click does while placing or connecting. */
function SceneHints({ onPlace }: { onPlace: () => void }) {
  const placing = useStore((s) => s.placing);
  const activeCustom = useStore((s) => s.activeCustom);
  const setPlacing = useStore((s) => s.setPlacing);
  const connectionMode = useStore((s) => s.connectionMode);
  const setConnectionMode = useStore((s) => s.setConnectionMode);
  if (placing) {
    const name = placing === "custom" ? activeCustom?.name : catalog.find((c) => c.type === placing)?.name;
    return (
      <div className="banner" role="status">
        <span><strong>Placing {name}.</strong> Click an open pipe end or an empty spot.</span>
        <button type="button" className="btn small" onClick={onPlace}>Place in centre</button>
        <button type="button" className="btn small" onClick={() => setPlacing(null)}>Cancel</button>
      </div>
    );
  }
  if (connectionMode) {
    return (
      <div className="banner" role="status">
        <span><strong>Connecting.</strong> Click the part to join.</span>
        <button type="button" className="btn small" onClick={() => setConnectionMode(false)}>Cancel</button>
      </div>
    );
  }
  return null;
}

/** Trouble after the project has loaded. Before that, ProjectState covers the scene instead. */
function ConnectionNotice() {
  const projectId = useStore((s) => s.projectId);
  const apiStatus = useStore((s) => s.apiStatus);
  const apiError = useStore((s) => s.apiError);
  const initialize = useStore((s) => s.initialize);
  if (!projectId || apiStatus !== "error") return null;
  const lostLive = apiError?.startsWith("Live updates");
  return (
    <div className="banner bad" role="alert">
      <TriangleAlert size={16} aria-hidden="true" />
      <span title={apiError ?? undefined}>
        {lostLive
          ? <><strong>Connection lost.</strong> Trying to reconnect. New changes may not be saved.</>
          : <><strong>Your last change wasn't saved.</strong> Reload to see the saved version.</>}
      </span>
      <button type="button" className="btn small" onClick={() => void initialize()}>
        <RefreshCw size={14} aria-hidden="true" />Reload
      </button>
    </div>
  );
}

function Speed() {
  const open = useUi((s) => s.statsOpen);
  const perf = useStore((s) => s.perf);
  if (!open) return null;
  return (
    <p className="speed" aria-label="Speed readout">
      <b>{perf.fps}</b> fps, {perf.calls} draws, {(perf.triangles / 1000).toFixed(1)}k triangles, {perf.dpr}x
    </p>
  );
}

/** Loading, offline and empty states. */
function ProjectState() {
  const projectId = useStore((s) => s.projectId);
  const apiStatus = useStore((s) => s.apiStatus);
  const initialize = useStore((s) => s.initialize);
  const empty = useStore((s) => s.components.length === 0);
  const placing = useStore((s) => s.placing);
  const [localOnly, setLocalOnly] = useState(false);
  const [busy, setBusy] = useState(false);
  const offline = !projectId && apiStatus === "error";

  useEffect(() => {
    // Not while working offline: loading the project would replace that work.
    if (!offline || localOnly) return;
    const timer = setInterval(() => void initialize(), 5000);
    return () => clearInterval(timer);
  }, [offline, localOnly, initialize]);

  if (!projectId && apiStatus === "connecting") {
    return (
      <div className="cover" role="status">
        <div className="cover-card">
          <LoaderCircle className="spin" size={26} aria-hidden="true" />
          <h2>Loading your project</h2>
        </div>
      </div>
    );
  }
  if (offline && !localOnly) {
    return (
      <div className="cover" role="alert">
        <div className="cover-card">
          <CloudOff size={26} aria-hidden="true" />
          <h2>Can't reach the PipeLab server</h2>
          <p>Check that the server is running. This page keeps trying every few seconds.</p>
          <div className="cover-actions">
            <button type="button" className="btn primary" disabled={busy} onClick={async () => {
              setBusy(true);
              await initialize();
              setBusy(false);
            }}>
              <RefreshCw size={15} aria-hidden="true" />{busy ? "Trying…" : "Try now"}
            </button>
            <button type="button" className="btn" onClick={() => setLocalOnly(true)}>Look around offline</button>
          </div>
        </div>
      </div>
    );
  }
  if (offline) {
    return (
      <div className="banner bad pinned" role="status">
        <CloudOff size={16} aria-hidden="true" />
        <span><strong>Offline.</strong> Changes here are not saved, and connecting replaces them.</span>
        <button type="button" className="btn small" onClick={() => void initialize()}>Connect</button>
      </div>
    );
  }
  if (empty && !placing) {
    return (
      <div className="cover through">
        <div className="cover-card">
          <Droplets size={26} aria-hidden="true" />
          <h2>This network is empty</h2>
          <p>Drag a part in from the library, or begin with a small working network.</p>
          <div className="cover-actions">
            <button type="button" className="btn primary" disabled={busy} onClick={async () => {
              setBusy(true);
              await resetProject();
              setBusy(false);
            }}>
              {busy ? "Loading…" : "Use the starter network"}
            </button>
          </div>
        </div>
      </div>
    );
  }
  return null;
}
