import { useState } from "react";
import { ArrowLeft, Link2, Trash2 } from "lucide-react";
import {
  hasVariants, MATERIALS, normalizedDiameter, VARIANTS, variantFor,
} from "../domain/materials";
import type { ComponentEntity, Vec3 } from "../domain/types";
import { useStore } from "../state/stores";
import { askToDelete, canToggle, STATUS_LABEL } from "./actions";
import { Choices, NumberField, Tabs } from "./controls";
import { PartIcon } from "./PartIcon";

type Tab = "setup" | "readings" | "position";
const TABS: { value: Tab; label: string }[] = [
  { value: "setup", label: "Setup" },
  { value: "readings", label: "Readings" },
  { value: "position", label: "Position" },
];
const FLUIDS = ["Fresh water", "Hard water", "Salt water", "Waste water"];
const AXES = ["X", "Y", "Z"] as const;

export function Inspector() {
  const part = useStore((s) => s.components.find((c) => c.id === s.selected));
  return (
    <aside className="panel inspector" id="panel-inspect" aria-label="Part details">
      {part ? <PartDetails key={part.id} part={part} /> : <PartsInNetwork />}
    </aside>
  );
}

/** Shown when nothing is selected. It is also how a keyboard user selects a part. */
function PartsInNetwork() {
  const components = useStore((s) => s.components);
  const setSelected = useStore((s) => s.setSelected);
  return (
    <>
      <div className="panel-head">
        <h2>In this network</h2>
        <span className="count">{components.length}</span>
      </div>
      <p className="note">{components.length ? "Select a part here or in the scene to change it." : "No parts yet. Add one from the library."}</p>
      <ul className="network-list">
        {components.map((c) => (
          <li key={c.id}>
            <button type="button" onClick={() => setSelected(c.id)}>
              <PartIcon type={c.type} size={22} />
              <span>{c.name}</span>
              {canToggle(c) && !c.open && <small>Closed</small>}
              {c.status !== "normal" && <small className={c.status}>{STATUS_LABEL[c.status]}</small>}
            </button>
          </li>
        ))}
      </ul>
    </>
  );
}

function PartDetails({ part }: { part: ComponentEntity }) {
  const [tab, setTab] = useState<Tab>("setup");
  const setSelected = useStore((s) => s.setSelected);
  const toggleValve = useStore((s) => s.toggleValve);
  const connectionMode = useStore((s) => s.connectionMode);
  const setConnectionMode = useStore((s) => s.setConnectionMode);
  const description = useStore((s) => s.customAssets.find((a) => a.id === part.customAssetId)?.description);
  return (
    <>
      <div className="part-head">
        <button type="button" className="btn quiet icon" aria-label="Back to all parts" title="Back to all parts" onClick={() => setSelected(null)}>
          <ArrowLeft size={16} />
        </button>
        <PartIcon type={part.type} />
        <div>
          <h2>{part.name}</h2>
          <p>{part.material}{hasVariants(part) && `, ${variantFor(part.diameter).key}`}</p>
        </div>
        <span className={`status ${part.status}`}>{STATUS_LABEL[part.status]}</span>
      </div>
      {description && <p className="note">{description}</p>}
      {canToggle(part) && (
        <button type="button" className="switch" role="switch" aria-checked={part.open} onClick={() => toggleValve(part.id)}>
          <span>{part.type === "tap" ? "Outlet" : "Valve"} {part.open ? "open" : "closed"}</span>
          <i aria-hidden="true" />
        </button>
      )}
      <Tabs label="Part details" value={tab} onChange={setTab} options={TABS} panelId={(t) => `part-${t}`} />
      <div className="tab-panel" role="tabpanel" id={`part-${tab}`} aria-labelledby={`part-${tab}-tab`}>
        {tab === "setup" ? <Setup part={part} /> : tab === "readings" ? <Readings part={part} /> : <Position part={part} />}
      </div>
      <div className="part-actions">
        <button type="button" className="btn" aria-pressed={connectionMode} onClick={() => setConnectionMode(!connectionMode)}>
          <Link2 size={15} aria-hidden="true" />{connectionMode ? "Click a part to join" : "Connect"}
        </button>
        <button type="button" className="btn danger-quiet" onClick={() => askToDelete(part)}>
          <Trash2 size={15} aria-hidden="true" />Delete
        </button>
      </div>
    </>
  );
}

function Setup({ part }: { part: ComponentEntity }) {
  const setMaterial = useStore((s) => s.setMaterial);
  const setVariant = useStore((s) => s.setVariant);
  const setFluid = useStore((s) => s.setFluid);
  const setAgeDays = useStore((s) => s.setAgeDays);
  return (
    <>
      <h3 className="field-label">Material</h3>
      <Choices
        label="Material"
        className="materials"
        value={part.material}
        onChange={(name) => setMaterial(part.id, name)}
        options={MATERIALS.map((m) => ({
          value: m.name,
          title: `${m.name}, up to ${m.basePressure} PSI at DN25`,
          label: <><i style={{ background: m.color, opacity: m.opacity < 1 ? .65 : 1 }} aria-hidden="true" />{m.name}</>,
        }))}
      />
      {hasVariants(part) && (
        <>
          <h3 className="field-label">Size</h3>
          <Choices
            label="Size"
            className="sizes"
            value={variantFor(part.diameter).key}
            onChange={(key) => setVariant(part.id, key)}
            options={VARIANTS.map((v) => ({
              value: v.key,
              title: v.label,
              label: <><b>{v.key}</b><small>{v.label.split("·")[1]?.trim()}</small></>,
            }))}
          />
        </>
      )}
      <dl className="facts">
        <div><dt>Inner width</dt><dd>{Math.round(normalizedDiameter(part.diameter) * 1000)} <small>mm</small></dd></div>
        <div><dt>Pressure limit</dt><dd>{part.maxPressure} <small>PSI</small></dd></div>
      </dl>
      <div className="form-row">
        <label className="field">
          <span className="field-label">Fluid</span>
          <select className="input" value={part.fluid ?? FLUIDS[0]} onChange={(e) => setFluid(part.id, e.target.value)}>
            {FLUIDS.map((fluid) => <option key={fluid}>{fluid}</option>)}
          </select>
        </label>
        <label className="field">
          <span className="field-label">Age (days)</span>
          <NumberField label="Age in days" min={0} value={part.ageDays ?? 0} onCommit={(days) => setAgeDays(part.id, days)} />
        </label>
      </div>
    </>
  );
}

function Readings({ part }: { part: ComponentEntity }) {
  const running = useStore((s) => s.running);
  const components = useStore((s) => s.components);
  const connections = useStore((s) => s.connections);
  const health = Math.round(part.health ?? 100);
  return (
    <>
      <dl className="facts">
        <div><dt>Pressure</dt><dd>{part.pressure.toFixed(1)} <small>PSI</small></dd></div>
        <div><dt>Flow</dt><dd>{part.flow.toFixed(1)} <small>L/min</small></dd></div>
        <div><dt>Condition</dt><dd>{health} <small>%</small></dd></div>
        <div><dt>Life left</dt><dd>{part.lifeDays ?? "–"} <small>days</small></dd></div>
      </dl>
      {!running && <p className="note">Run the simulation for live values.</p>}
      <h3 className="field-label">Connections</h3>
      <ul className="ports">
        {part.ports.map((port) => {
          const edge = connections.find((c) =>
            (c.fromComponent === part.id && c.fromPort === port.id) || (c.toComponent === part.id && c.toPort === port.id)
          );
          const otherId = edge && (edge.fromComponent === part.id ? edge.toComponent : edge.fromComponent);
          return (
            <li key={port.id} className={edge ? "linked" : ""}>
              <i aria-hidden="true" /><b>{port.id}</b>
              <span>{edge ? components.find((c) => c.id === otherId)?.name ?? "Connected" : "Not connected"}</span>
            </li>
          );
        })}
      </ul>
    </>
  );
}

function Position({ part }: { part: ComponentEntity }) {
  const move = useStore((s) => s.move);
  const setRotation3 = useStore((s) => s.setRotation3);
  const rotation: Vec3 = part.rotation3 ?? [0, part.rotation, 0];
  const withValue = (from: Vec3, index: number, value: number) => {
    const next: Vec3 = [...from];
    next[index] = value;
    return next;
  };
  return (
    <>
      <h3 className="field-label">Position (metres)</h3>
      <div className="axes">
        {AXES.map((axis, i) => (
          <label key={axis}>
            <span className={`axis-${axis.toLowerCase()}`}>{axis}</span>
            <NumberField label={`Position ${axis}`} step={.5} value={Number(part.position[i].toFixed(2))}
              onCommit={(value) => move(part.id, withValue(part.position, i, value))} />
          </label>
        ))}
      </div>
      <h3 className="field-label">Rotation (degrees)</h3>
      <div className="axes">
        {AXES.map((axis, i) => (
          <label key={axis}>
            <span className={`axis-${axis.toLowerCase()}`}>{axis}</span>
            <NumberField label={`Rotation ${axis}`} step={15} value={Math.round(rotation[i] * 180 / Math.PI)}
              onCommit={(value) => setRotation3(part.id, withValue(rotation, i, value * Math.PI / 180))} />
          </label>
        ))}
      </div>
    </>
  );
}
