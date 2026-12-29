import { memo, useMemo, useRef, useState, useEffect } from "react";
import { Minus, Plus, Wrench } from "lucide-react";
import { depthFromSource, sealedConnections } from "../domain/placement";
import type { ComponentEntity } from "../domain/types";
import { useStore } from "../state/stores";
import { askToReplace, readDiagnosis, stateLabel } from "./actions";
import { NumberField } from "./controls";
import { useUi } from "./uiStore";

const MAX_PRESSURE = 200;
const STEP = 5;
/** The server warns above this share of a part's limit (backend/app/simulation.py). */
const WARN_AT = .82;

export function SimulationPanel() {
  const components = useStore((s) => s.components);
  const connections = useStore((s) => s.connections);
  // From the source outwards, so the bars read in the order the water travels.
  const { line, loose } = useMemo(() => {
    const depth = depthFromSource(components, sealedConnections(components, connections));
    const line = components.filter((c) => depth.has(c.id))
      .sort((a, b) => depth.get(a.id)! - depth.get(b.id)!);
    return { line, loose: components.filter((c) => !depth.has(c.id)) };
  }, [components, connections]);
  const weakest = line.reduce<ComponentEntity | null>((low, c) => !low || c.maxPressure < low.maxPressure ? c : low, null);
  return (
    <section className="panel simulation" id="panel-simulate" aria-label="Simulation">
      <Pressure weakest={weakest} />
      <Loads line={line} loose={loose} />
    </section>
  );
}

// ---- Source pressure ------------------------------------------------------------------------------

/** Dial position of a pressure: three quarters of a turn, zero at the lower left. */
const angle = (psi: number) => -135 + Math.min(1, Math.max(0, psi / MAX_PRESSURE)) * 270;
const at = (psi: number, radius: number) => {
  const a = angle(psi) * Math.PI / 180;
  return `${(60 + radius * Math.sin(a)).toFixed(2)} ${(60 - radius * Math.cos(a)).toFixed(2)}`;
};
const arc = (from: number, to: number, radius: number) =>
  `M${at(from, radius)}A${radius} ${radius} 0 ${angle(to) - angle(from) > 180 ? 1 : 0} 1 ${at(to, radius)}`;

/** The pressure as an arc. The thin red line starts at the weakest part's limit. */
const Dial = memo(function Dial({ value, limit }: { value: number; limit: number | null }) {
  return (
    <svg className={`dial ${limit !== null && value > limit ? "over" : ""}`} viewBox="0 0 120 120" width="120" height="120" aria-hidden="true">
      <defs>
        <linearGradient id="dial-water" x1="0" y1="1" x2="1" y2="0">
          <stop offset="0" stopColor="#2f6df6" /><stop offset="1" stopColor="#5cc4ff" />
        </linearGradient>
      </defs>
      <path className="dial-track" d={arc(0, MAX_PRESSURE, 47)} />
      {value > 0 && (
        <path className="dial-value" d={arc(0, MAX_PRESSURE, 47)} pathLength={MAX_PRESSURE} strokeDasharray={`${value} ${MAX_PRESSURE * 2}`} />
      )}
      {limit !== null && limit < MAX_PRESSURE && <path className="dial-danger" d={arc(limit, MAX_PRESSURE, 57)} />}
      <text className="dial-number" x="60" y="68">{value}</text>
      <text className="dial-unit" x="60" y="83">PSI</text>
      <text x="27" y="109">0</text>
      <text x="93" y="109">{MAX_PRESSURE}</text>
    </svg>
  );
});

function Pressure({ weakest }: { weakest: ComponentEntity | null }) {
  const pressure = useStore((s) => s.pressure);
  const setPressure = useStore((s) => s.setPressure);
  // The slider moves freely and saves once it pauses, instead of on every tick.
  const [draft, setDraft] = useState<number | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout>>();
  const shown = draft ?? pressure;

  const save = (value: number) => {
    clearTimeout(timer.current);
    if (value !== useStore.getState().pressure) setPressure(value);
    setDraft(null);
  };
  const change = (value: number, delay = 250) => {
    const next = Math.min(MAX_PRESSURE, Math.max(0, value));
    setDraft(next);
    clearTimeout(timer.current);
    timer.current = setTimeout(() => save(next), delay);
  };
  useEffect(() => () => clearTimeout(timer.current), []);

  return (
    <div className="pressure">
      <Dial value={shown} limit={weakest?.maxPressure ?? null} />
      <div className="pressure-controls">
        <h2>Source pressure</h2>
        <input
          type="range"
          aria-label="Source pressure"
          aria-valuetext={`${shown} PSI`}
          min={0}
          max={MAX_PRESSURE}
          step={STEP}
          value={shown}
          style={{ "--fill": `${shown / MAX_PRESSURE * 100}%` } as React.CSSProperties}
          onChange={(e) => change(Number(e.target.value))}
        />
        <div className="pressure-row">
          <button type="button" className="btn icon" aria-label={`Lower pressure by ${STEP}`} disabled={shown <= 0} onClick={() => change(shown - STEP)}>
            <Minus size={16} />
          </button>
          <NumberField label="Source pressure in PSI" min={0} max={MAX_PRESSURE} step={STEP} value={shown} onCommit={save} />
          <button type="button" className="btn icon" aria-label={`Raise pressure by ${STEP}`} disabled={shown >= MAX_PRESSURE} onClick={() => change(shown + STEP)}>
            <Plus size={16} />
          </button>
        </div>
        {weakest && <p className="note">Weakest part holds {weakest.maxPressure} PSI</p>}
      </div>
    </div>
  );
}

// ---- Load on each part ----------------------------------------------------------------------------

function useVerdict(line: ComponentEntity[]) {
  const running = useStore((s) => s.running);
  const diagnostic = useStore((s) => s.diagnostic);
  const leaks = useStore((s) => s.leaks);
  const components = useStore((s) => s.components);
  const connections = useStore((s) => s.connections);
  const open = useMemo(
    () => connections.length - sealedConnections(components, connections).length,
    [components, connections],
  );
  // The diagnosis can name a part that was deleted since.
  const { rootCause, affected } = readDiagnosis(diagnostic);
  const cause = rootCause ? components.find((c) => c.id === rootCause.id) : undefined;
  const others = affected.filter((c) => c.id !== cause?.id);
  const escaping = leaks.filter((l) => l.kind !== "outlet").length;
  const near = running ? line.filter((c) => c.status === "warning") : [];
  const results = `${diagnostic.message} ${diagnostic.recommendation}`;

  if (cause) return { tone: "bad", title: `${cause.name} ${cause.burst ? "burst" : "failed"}`, text: results, cause, others };
  if (rootCause && !cause) return { tone: "bad", title: "A failed part was removed", text: "Fit a new one to close the gap.", others };
  if (!components.length) return { tone: "", title: "Nothing to simulate", text: "Add parts to the network first.", others };
  if (!running) return { tone: "", title: "Not running", text: "Press Simulate to see how hard each part is working.", others };
  // An open joint at the source leaks nothing, so no other case would mention it.
  if (open) {
    return {
      tone: "wait",
      title: open === 1 ? "1 joint is open" : `${open} joints are open`,
      text: "Water stops there. Use Line up to join the parts; corners get an elbow.",
      others,
    };
  }
  if (escaping) return { tone: "wait", title: `Water escaping in ${escaping} ${escaping === 1 ? "place" : "places"}`, text: results, others };
  if (near.length) {
    return {
      tone: "wait",
      title: near.length === 1 ? `${near[0].name} is near its limit` : `${near.length} parts are near their limit`,
      text: "Still holding. Lower the pressure or pick a stronger material or size.",
      others,
    };
  }
  return { tone: "good", title: "Every part is within its limit", text: results, others };
}

function Loads({ line, loose }: { line: ComponentEntity[]; loose: ComponentEntity[] }) {
  const running = useStore((s) => s.running);
  const selected = useStore((s) => s.selected);
  const setSelected = useStore((s) => s.setSelected);
  const setSheet = useUi((s) => s.setSheet);
  const verdict = useVerdict(line);
  return (
    <div className={`loads ${verdict.tone}`}>
      <div className="verdict">
        <div role="status">
          <h2>{verdict.title}</h2>
          <p title={verdict.text}>
            {verdict.text}
            {verdict.others.length > 0 && ` ${verdict.cause?.burst ? "No water reaches" : "Also affected"}: ${verdict.others.map((c) => c.name).join(", ")}.`}
          </p>
        </div>
        {verdict.cause && (
          <div className="verdict-actions">
            <button type="button" className="btn small" onClick={() => {
              setSelected(verdict.cause!.id);
              setSheet("inspect");
            }}>
              Show part
            </button>
            <button type="button" className="btn small primary" onClick={() => askToReplace(verdict.cause!)}>
              <Wrench size={14} aria-hidden="true" />Replace
            </button>
          </div>
        )}
      </div>
      {line.length + loose.length > 0 && (
        <div className="load-chart">
          <div className="load-scale" aria-hidden="true">
            <span style={{ bottom: "100%" }}>Limit</span>
            <span style={{ bottom: `${WARN_AT * 100}%` }}>{WARN_AT * 100}%</span>
          </div>
          <ul className="load-list" aria-label="Pressure in each part compared with its limit">
            {line.map((c) => <LoadBar key={c.id} part={c} running={running} selected={selected === c.id} onSelect={setSelected} />)}
            {loose.map((c) => <LoadBar key={c.id} part={c} running={running} loose selected={selected === c.id} onSelect={setSelected} />)}
          </ul>
        </div>
      )}
    </div>
  );
}

const LoadBar = memo(function LoadBar({ part, running, selected, loose = false, onSelect }: {
  part: ComponentEntity;
  running: boolean;
  selected: boolean;
  loose?: boolean;
  onSelect: (id: string) => void;
}) {
  const live = running && !loose;
  const load = live ? part.pressure / Math.max(1, part.maxPressure) : 0;
  const reading = loose
    ? "Not connected"
    : live
    ? `${Math.round(part.pressure)} of ${part.maxPressure}`
    : `Max ${part.maxPressure}`;
  const state = live && part.status !== "normal" ? `, ${stateLabel(part)}` : "";
  return (
    <li>
      <button
        type="button"
        className={`load-bar ${live ? part.status : ""} ${loose ? "loose" : ""}`}
        aria-pressed={selected}
        aria-label={`${part.name}: ${reading}${loose ? "" : " PSI"}${state}`}
        title={`${part.name}: ${reading}${loose ? "" : " PSI"}${live ? ` (${Math.round(load * 100)}% of its limit)` : ""}${state}`}
        onClick={() => onSelect(part.id)}
      >
        <span className="load-track"><i style={{ transform: `scaleY(${Math.min(1, load)})` }} /></span>
        <b>{reading}</b>
        <span className="load-name">{part.name}</span>
      </button>
    </li>
  );
});
