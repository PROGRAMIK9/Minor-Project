import { CircleHelp, Droplets, Pause, Play, RotateCcw } from "lucide-react";
import { useStore } from "../state/stores";
import { askToReset, toggleSimulation } from "./actions";
import { Popover } from "./controls";

const HELP: [string, string][] = [
  ["Drag empty space", "Turn the view"],
  ["Scroll or pinch", "Zoom. While placing: nearer or farther"],
  ["Right-drag", "Slide the view"],
  ["Click a part", "Select it. Drag to move it"],
  ["Drag near an open end", "Snaps into place and connects"],
  ["Arrow keys, W, S", "Nudge the selected part"],
  ["X, Y, Z", "Move along one axis only"],
  ["Q or E", "Rotate a quarter turn"],
  ["Delete", "Delete the selected part"],
  ["Esc", "Cancel placing"],
];

function SyncState() {
  const apiStatus = useStore((s) => s.apiStatus);
  const projectId = useStore((s) => s.projectId);
  const [tone, label, title] = apiStatus === "connected"
    ? ["good", "Live", "Changes are saved and shared as you make them"]
    : apiStatus === "connecting"
    ? ["wait", "Connecting", "Loading the project"]
    : ["bad", projectId ? "Reconnecting" : "Offline", "Changes may not be saved"];
  return (
    <span className={`chip sync ${tone}`} role="status" title={title}>
      <i aria-hidden="true" />{label}
    </span>
  );
}

export function TopBar() {
  const projectName = useStore((s) => s.projectName);
  const projectId = useStore((s) => s.projectId);
  const offline = useStore((s) => s.apiStatus === "error");
  const running = useStore((s) => s.running);
  const empty = useStore((s) => s.components.length === 0);
  return (
    <header className="topbar">
      <div className="brand">
        <span className="brand-mark"><Droplets size={18} aria-hidden="true" /></span>
        <strong>PipeLab</strong>
      </div>
      <h1 className="project-name" title={projectName}>{projectName || (offline ? "No project open" : "Loading project")}</h1>
      <SyncState />
      <div className="topbar-actions">
        <Popover label="Controls and shortcuts" title="Controls" icon={<CircleHelp size={18} />}>
          <dl className="help">
            {HELP.map(([key, action]) => (
              <div key={key}><dt>{key}</dt><dd>{action}</dd></div>
            ))}
          </dl>
        </Popover>
        <button type="button" className="btn quiet reset" disabled={!projectId} onClick={askToReset} aria-label="Reset project">
          <RotateCcw size={16} aria-hidden="true" /><span>Reset</span>
        </button>
        <button
          type="button"
          className={`btn simulate ${running ? "stop" : "primary"}`}
          disabled={!projectId || (empty && !running)}
          aria-label={running ? "Stop simulation" : "Run simulation"}
          onClick={() => void toggleSimulation()}
        >
          {running
            ? <Pause size={15} fill="currentColor" aria-hidden="true" />
            : <Play size={15} fill="currentColor" aria-hidden="true" />}
          {running ? "Stop" : "Simulate"}
        </button>
      </div>
    </header>
  );
}
