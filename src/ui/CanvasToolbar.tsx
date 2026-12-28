import {
  BarChart3, Expand, Layers3, Move3D, RotateCcw, RotateCw, Scan, Shrink, SlidersHorizontal,
} from "lucide-react";
import { useStore } from "../state/stores";
import { frameScene, turn } from "./actions";
import { Choices, Popover } from "./controls";
import { useUi } from "./uiStore";

export function CanvasToolbar() {
  const selected = useStore((s) => s.selected);
  const placing = useStore((s) => s.placing);
  const explode = useStore((s) => s.explode);
  const setExplode = useStore((s) => s.setExplode);
  const align = useStore((s) => s.align);
  const empty = useStore((s) => s.components.length === 0);
  const { moveAxis, setMoveAxis, rotateAxis, setRotateAxis, notify } = useUi();
  const exploded = explode > 0;

  return (
    <div className="toolbar" role="toolbar" aria-label="Scene tools">
      <div className="toolbar-scroll">
        <button type="button" className="btn quiet icon" aria-label="Show the whole network" title="Show the whole network" onClick={frameScene}>
          <Scan size={16} />
        </button>
        <button
          type="button"
          className="btn quiet"
          aria-pressed={exploded}
          title="Pull the parts apart to see each one"
          onClick={() => {
            setExplode(exploded ? 0 : 1);
            setTimeout(frameScene, 650); // once the parts have settled
          }}
        >
          {exploded ? <Shrink size={16} aria-hidden="true" /> : <Expand size={16} aria-hidden="true" />}
          {exploded ? "Put together" : "Pull apart"}
        </button>
        {exploded && (
          <input
            className="explode-slider"
            type="range"
            min={0}
            max={100}
            value={Math.round(explode * 100)}
            aria-label="How far apart"
            onChange={(e) => setExplode(Number(e.target.value) / 100)}
          />
        )}
        <button
          type="button"
          className="btn quiet"
          disabled={exploded || empty}
          title="Close the gaps between connected parts"
          onClick={() => {
            align();
            notify("Connected parts lined up");
          }}
        >
          <Layers3 size={16} aria-hidden="true" />Line up
        </button>
        {selected && !placing && !exploded && (
          <div className="tool-set">
            <Move3D size={16} aria-hidden="true" />
            <Choices
              label="Move along"
              value={moveAxis}
              onChange={setMoveAxis}
              options={[
                { value: "free", label: "Any", name: "Any direction" },
                { value: "x", label: "X", name: "X axis" },
                { value: "y", label: "Y", name: "Y axis, up and down" },
                { value: "z", label: "Z", name: "Z axis" },
              ]}
            />
          </div>
        )}
        {(selected || placing) && !exploded && (
          <div className="tool-set">
            <Choices
              label="Rotate around"
              value={rotateAxis}
              onChange={setRotateAxis}
              options={[
                { value: "x", label: "X", name: "X axis" },
                { value: "y", label: "Y", name: "Y axis" },
                { value: "z", label: "Z", name: "Z axis" },
              ]}
            />
            <button type="button" className="btn quiet icon" aria-label="Rotate back a quarter turn" title="Rotate back a quarter turn" onClick={() => turn(-1)}>
              <RotateCcw size={16} />
            </button>
            <button type="button" className="btn quiet icon" aria-label="Rotate a quarter turn" title="Rotate a quarter turn (Q)" onClick={() => turn(1)}>
              <RotateCw size={16} />
            </button>
          </div>
        )}
      </div>
      <ViewSettings />
    </div>
  );
}

const RENDERERS = { webgpu: "WebGPU", webgl2: "WebGL", "2d": "the 2D editor" };

function ViewSettings() {
  const renderer = useStore((s) => s.rendererBackend);
  const quality = useStore((s) => s.quality);
  const resolvedQuality = useStore((s) => s.resolvedQuality);
  const setQuality = useStore((s) => s.setQuality);
  const statsOpen = useUi((s) => s.statsOpen);
  const setStatsOpen = useUi((s) => s.setStatsOpen);
  return (
    <Popover label="View settings" title="View settings" icon={<SlidersHorizontal size={16} />}>
      <h3 className="field-label">Picture quality</h3>
      <Choices
        label="Picture quality"
        className="segmented full"
        value={quality}
        onChange={setQuality}
        options={[
          { value: "auto", label: "Automatic" },
          { value: "high", label: "High" },
          { value: "low", label: "Low" },
        ]}
      />
      <p className="note">
        Using {resolvedQuality} quality{renderer && ` with ${RENDERERS[renderer]}`} now.
        {quality === "auto" && " Automatic lowers it when the view gets slow."}
      </p>
      <button type="button" className="btn wide" aria-pressed={statsOpen} onClick={() => setStatsOpen(!statsOpen)}>
        <BarChart3 size={15} aria-hidden="true" />{statsOpen ? "Hide speed readout" : "Show speed readout"}
      </button>
    </Popover>
  );
}
