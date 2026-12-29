import { Component, useEffect } from "react";
import type { ReactNode } from "react";
import { listStoredAssets } from "../services/assetStorage";
import { useStore } from "../state/stores";
import { askToDelete, frameScene } from "./actions";
import { CanvasStage } from "./CanvasStage";
import { Tabs } from "./controls";
import { ConfirmDialog, CustomPartDialog } from "./dialogs";
import { Inspector } from "./Inspector";
import { PartsLibrary } from "./PartsLibrary";
import { SimulationPanel } from "./SimulationPanel";
import { TopBar } from "./TopBar";
import { useAxisSync, useUi } from "./uiStore";

const SHEETS = [
  { value: "parts", label: "Parts" },
  { value: "inspect", label: "Details" },
  { value: "simulate", label: "Simulation" },
] as const;

/** The scene deletes on the Delete key straight away. This runs first and asks. */
function useDeleteConfirmation() {
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Delete" && event.key !== "Backspace") return;
      const target = event.target as HTMLElement;
      if (target.closest?.("input, textarea, select, dialog, [contenteditable]")) return;
      const { selected, components } = useStore.getState();
      const part = components.find((c) => c.id === selected);
      if (!part) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      askToDelete(part);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => window.removeEventListener("keydown", onKeyDown, true);
  }, []);
}

/** Last resort: say what happened instead of leaving a blank page. */
class ErrorScreen extends Component<{ children: ReactNode }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  render() {
    if (!this.state.failed) return this.props.children;
    return (
      <div className="cover" role="alert">
        <div className="cover-card">
          <h1>Something went wrong</h1>
          <p>Your saved project is safe on the server. Reload the page to carry on.</p>
          <button type="button" className="btn primary" onClick={() => location.reload()}>Reload</button>
        </div>
      </div>
    );
  }
}

export default function App() {
  return <ErrorScreen><Editor /></ErrorScreen>;
}

function Editor() {
  const initialize = useStore((s) => s.initialize);
  const sheet = useUi((s) => s.sheet);
  const setSheet = useUi((s) => s.setSheet);
  const notice = useUi((s) => s.notice);

  useEffect(() => {
    void initialize();
    listStoredAssets().then((assets) => useStore.getState().setCustomAssets(assets)).catch(() => {});
    // On a phone, selecting a part should bring up its details.
    return useStore.subscribe((state, previous) => {
      if (state.selected && state.selected !== previous.selected) useUi.getState().setSheet("inspect");
    });
  }, [initialize]);
  // Bring the whole network into view once it has loaded and the canvas has started.
  const projectId = useStore((s) => s.projectId);
  useEffect(() => {
    if (!projectId) return;
    const timer = setTimeout(frameScene, 400);
    return () => clearTimeout(timer);
  }, [projectId]);
  useAxisSync();
  useDeleteConfirmation();

  return (
    <div className="app" data-sheet={sheet}>
      <TopBar />
      <main className="workspace">
        <PartsLibrary />
        <CanvasStage />
        <SimulationPanel />
        <Inspector />
        <Tabs className="sheet-tabs" label="Panels" value={sheet} onChange={setSheet} options={[...SHEETS]} panelId={(s) => `panel-${s}`} />
      </main>
      <div className="toast-area" role="status">{notice && <div className="toast">{notice}</div>}</div>
      <ConfirmDialog />
      <CustomPartDialog />
    </div>
  );
}
