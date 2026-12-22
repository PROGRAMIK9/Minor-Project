import { networkFluid } from "../domain/catalog";
import { useStore } from "../state/stores";
import {
  legendBreaks,
  rangeOf,
  VIEW_LABELS,
  VIEW_UNITS,
} from "../scene/look";
import type { ViewMode } from "../scene/look";

const VIEWS = Object.keys(VIEW_LABELS) as ViewMode[];

const fmt = (v: number) =>
  Math.abs(v) >= 100 ? v.toFixed(0) : Math.abs(v) >= 10 ? v.toFixed(1) : v.toFixed(2);

/** Picks what the scene shows: finishes, the water inside, or one solved quantity. */
export function ViewSwitch() {
  const view = useStore((s) => s.view);
  const setView = useStore((s) => s.setView);
  return (
    <label className="view-switch">
      <span className="sr-only">Show</span>
      <select
        value={view}
        aria-label="What the scene shows"
        onChange={(e) => setView(e.target.value as ViewMode)}
      >
        {VIEWS.map((v) => (
          <option key={v} value={v}>
            {v === "material" || v === "water" ? VIEW_LABELS[v] : `Colour by ${VIEW_LABELS[v].toLowerCase()}`}
          </option>
        ))}
      </select>
    </label>
  );
}

/** Legend for a results view, with the solver that produced the numbers. */
export function ResultsLegend() {
  const view = useStore((s) => s.view);
  const components = useStore((s) => s.components);
  const running = useStore((s) => s.running);
  const hydraulics = useStore((s) => s.hydraulics);
  if (view === "material") return null;
  const fluid = networkFluid(components);
  const solver = hydraulics?.solver === "epanet"
    ? `EPANET 2.2 · ${fluid.name}`
    : hydraulics?.solver === "gas"
    ? `Compressible gas solver · ${fluid.name}`
    : hydraulics?.solver === "heuristic"
    ? "Estimate, solver offline"
    : null;
  if (view === "water") {
    return (
      <div className="results-legend" aria-label="Flow view">
        <strong>
          <i className="fluid-swatch" style={{ background: fluid.colour }} /> {fluid.name}
        </strong>
        <p>
          {!running
            ? "Start the simulation to see it move."
            : fluid.phase === "gas"
            ? "Gas is invisible: the faint ribbon moves at the solved speed, and leaks show as haze."
            : "Streaks move at the solved speed, the way it runs."}
        </p>
        {running && hydraulics?.source_flow !== undefined && (
          <p className="mono">
            {hydraulics.source_flow.toFixed(1)} {fluid.phase === "gas" ? "standard " : ""}L/min from the tank
          </p>
        )}
      </div>
    );
  }
  const { min, max } = rangeOf(components, view);
  const breaks = legendBreaks(min, max);
  return (
    <div className="results-legend" aria-label={`${VIEW_LABELS[view]} legend`}>
      <strong>
        {VIEW_LABELS[view]} <small>{VIEW_UNITS[view]}</small>
      </strong>
      {!running && <p>Start the simulation to colour by solved values.</p>}
      <ol>
        {breaks.slice().reverse().map((b) => (
          <li key={b.from}>
            <i style={{ background: b.color }} />
            <span className="mono">{fmt(b.from)} – {fmt(b.to)}</span>
          </li>
        ))}
      </ol>
      {solver && (
        <p className="solver mono">
          {solver}
          {hydraulics?.mass_balance_residual !== undefined &&
            ` · mass balance ±${hydraulics.mass_balance_residual.toExponential(0)} L/min`}
        </p>
      )}
    </div>
  );
}
