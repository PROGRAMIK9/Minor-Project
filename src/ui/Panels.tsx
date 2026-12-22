import { useMemo, useState } from "react";
import { X } from "lucide-react";
import { useStore } from "../state/stores";
import {
  initials,
  inkOn,
  usePresence,
  VISITOR_COLORS,
} from "../services/presence";
import { hasVariants, variantFor } from "../domain/materials";
import { networkFluid } from "../domain/catalog";
import { download, partsCsv, runLength } from "../domain/reports";
import type { ComponentEntity } from "../domain/types";

/** Short spec code for a part: type + material + size, e.g. PIP-PVC-DN25. */
export const specCode = (
  type: string,
  material?: string,
  diameter?: number,
) => {
  const t = type === "curved-pipe" ? "ELB" : type.slice(0, 3).toUpperCase();
  const m = (material ?? "").replace(/\s/g, "").slice(0, 3).toUpperCase();
  const size = diameter && type !== "tank" ? variantFor(diameter).key : "";
  return [t, m, size].filter(Boolean).join("-");
};

/* --------------------------------------------------------------------------
   Ticker: the live state of the simulation, as a status strip.
   -------------------------------------------------------------------------- */
export function Ticker({ className = "" }: { className?: string }) {
  const components = useStore((s) => s.components);
  const connections = useStore((s) => s.connections);
  const pressure = useStore((s) => s.pressure);
  const running = useStore((s) => s.running);
  const hydraulics = useStore((s) => s.hydraulics);
  const leaks = useStore((s) => s.leaks);
  const fluid = networkFluid(components);
  const escaping = leaks.filter((l) => l.kind === "leak" || l.kind === "break");
  const items = [
    `${fluid.name} at ${pressure} psi`,
    `${components.length} parts · ${connections.length} joints`,
    running
      ? hydraulics?.solver === "gas"
        ? "Compressible gas solver"
        : hydraulics?.solver === "heuristic" ? "Estimate · solver offline" : "EPANET 2.2 · Darcy-Weisbach"
      : "Simulation stopped",
    ...(running && hydraulics?.source_flow !== undefined
      ? [`${hydraulics.source_flow.toFixed(1)} ${fluid.phase === "gas" ? "std " : ""}L/min from the source`]
      : []),
    running
      ? escaping.length ? `${escaping.length} open port${escaping.length === 1 ? "" : "s"} leaking` : "No leaks"
      : "Press Start to solve",
  ];
  const row = items.map((t, i) => (
    <span key={i}>
      {t}
      <i aria-hidden="true">·</i>
    </span>
  ));
  return (
    <div className={`ticker ${className}`} aria-live="polite">
      <div className="ticker-track">
        <div>{row}</div>
        <div aria-hidden="true">{row}</div>
      </div>
    </div>
  );
}

/* --------------------------------------------------------------------------
   Entrance: choose a colour and a name. That pair is this client's origin.
   -------------------------------------------------------------------------- */
export function Gate({ onClose }: { onClose?: () => void }) {
  const visitor = usePresence((s) => s.visitor);
  const setVisitor = usePresence((s) => s.setVisitor);
  const [name, setName] = useState(visitor?.name ?? "");
  const [color, setColor] = useState(visitor?.color ?? VISITOR_COLORS[0].hex);
  const ready = name.trim().length > 0;
  return (
    <div className="gate" role="dialog" aria-modal="true" aria-labelledby="gate-title">
      <div className="gate-lights" aria-hidden="true">
        {Array.from({ length: 7 }, (_, i) => <i key={i} />)}
      </div>
      <div className="gate-inner">
        <p className="gate-eyebrow">Web3D digital twin of fluid networks</p>
        <h1 id="gate-title" className="gate-title">
          <span>PipeLab</span>
          <span>Simulation</span>
        </h1>
        <p className="gate-lede">
          Build a network of pipes, fittings, valves and taps, fill it with
          water, fuel or gas, and solve its pressures and flows, together with
          everyone working on this project. Pick a colour and a name so others
          can see which part you are editing.
        </p>
        <form
          className="gate-form"
          onSubmit={(e) => {
            e.preventDefault();
            if (!ready) return;
            setVisitor(name, color);
            onClose?.();
          }}
        >
          <fieldset>
            <legend>Select colour</legend>
            <div className="gate-swatches">
              {VISITOR_COLORS.map((c) => (
                <label key={c.hex} title={c.name}>
                  <input
                    type="radio"
                    name="visitor-colour"
                    value={c.hex}
                    checked={color === c.hex}
                    onChange={() => setColor(c.hex)}
                  />
                  <i style={{ background: c.hex }} />
                  <span className="sr-only">{c.name}</span>
                </label>
              ))}
            </div>
          </fieldset>
          <label className="gate-name">
            <span>Your name</span>
            <input
              value={name}
              maxLength={24}
              autoFocus
              placeholder="e.g. Aaryamann"
              onChange={(e) => setName(e.target.value)}
            />
          </label>
          <button
            type="submit"
            className="gate-enter"
            disabled={!ready}
            style={{ background: color, color: inkOn(color) }}
          >
            <span className="gate-badge" aria-hidden="true">
              {initials(name || "?")}
            </span>
            Enter
          </button>
          {visitor && onClose && (
            <button type="button" className="gate-cancel" onClick={onClose}>
              Keep {visitor.name}
            </button>
          )}
        </form>
        <p className="gate-foot">
          Research prototype · Dept. of MCA, RV College of Engineering, Bengaluru
        </p>
      </div>
      <Ticker className="gate-ticker" />
    </div>
  );
}

/* --------------------------------------------------------------------------
   Presence: who else is working on this project.
   -------------------------------------------------------------------------- */
export function PresenceStack({ onEditSelf }: { onEditSelf: () => void }) {
  const visitor = usePresence((s) => s.visitor);
  const peers = Object.values(usePresence((s) => s.peers));
  const components = useStore((s) => s.components);
  const total = peers.length + (visitor ? 1 : 0);
  return (
    <div className="presence" aria-label={`${total} online`}>
      <div className="presence-faces">
        {peers.slice(0, 4).map((p) => {
          const holding = components.find((c) => c.id === p.selected)?.name;
          return (
            <span
              key={p.id}
              className="face"
              style={{ background: p.color, color: inkOn(p.color) }}
              title={[p.name, p.device && `on ${p.device}`, holding && `editing ${holding}`].filter(Boolean).join(" · ")}
            >
              {initials(p.name)}
            </span>
          );
        })}
        {peers.length > 4 && <span className="face more">+{peers.length - 4}</span>}
        {visitor && (
          <button
            className="face self"
            style={{ background: visitor.color, color: inkOn(visitor.color) }}
            title={`You are ${visitor.name}. Change name or colour`}
            onClick={onEditSelf}
          >
            {initials(visitor.name)}
          </button>
        )}
      </div>
      <span className="presence-count">
        {total} online
      </span>
    </div>
  );
}

/* --------------------------------------------------------------------------
   Parts list: bill of materials, totals, and the event log with origins.
   -------------------------------------------------------------------------- */
const clock = (t: number) =>
  new Date(t).toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

export function PartsList({ onClose }: { onClose: () => void }) {
  const components = useStore((s) => s.components);
  const connections = useStore((s) => s.connections);
  const pressure = useStore((s) => s.pressure);
  const projectId = useStore((s) => s.projectId);
  const leaks = useStore((s) => s.leaks);
  const visitor = usePresence((s) => s.visitor);
  const log = usePresence((s) => s.log);
  const lines = useMemo(() => {
    const map = new Map<
      string,
      { name: string; spec: string; psi: number; qty: number; code: string; length: number }
    >();
    for (const c of components) {
      const size = hasVariants(c) ? variantFor(c.diameter).key : "vessel";
      const key = `${c.name}|${c.material}|${size}`;
      const line = map.get(key);
      const run = runLength(c);
      if (line) {
        line.qty++;
        line.length += run;
      } else {
        map.set(key, {
          name: c.name,
          spec: `${c.material} · ${size}`,
          psi: c.maxPressure,
          qty: 1,
          code: specCode(c.type, c.material, c.diameter),
          length: run,
        });
      }
    }
    return [...map.values()].sort((a, b) => b.qty - a.qty);
  }, [components]);
  const fluid = networkFluid(components);
  // A tap discharging is normal operation; only leaks and breaks count.
  const escaping = leaks.filter((l) => l.kind === "leak" || l.kind === "break").length;
  const totalRun = components.reduce((sum, c) => sum + runLength(c), 0);
  const weakest = components.reduce<number | null>(
    (min, c) => (c.type === "tank" ? min : min === null ? c.maxPressure : Math.min(min, c.maxPressure)),
    null,
  );
  return (
    <aside className="partslist-wrap" role="dialog" aria-label="Parts list">
      <div className="partslist">
        <button className="partslist-close" aria-label="Close parts list" onClick={onClose}>
          <X size={16} />
        </button>
        <header>
          <strong>Parts list</strong>
          <span>{fluid.name} network · {new Date().toLocaleString()}</span>
          {visitor && <span>Prepared by {visitor.name}</span>}
        </header>
        <hr />
        <ol className="partslist-lines">
          {lines.map((l) => (
            <li key={l.code + l.name}>
              <span className="qty">{l.qty}×</span>
              <span className="item">
                {l.name}
                <small>
                  {l.code} · {l.spec}
                  {l.length > 0 && ` · ${l.length.toFixed(2)} m`}
                </small>
              </span>
              <span className="psi">{l.psi}<small> psi</small></span>
            </li>
          ))}
          {!lines.length && (
            <li className="empty">No parts yet. Pick one from the parts library.</li>
          )}
        </ol>
        <hr />
        <dl className="partslist-totals">
          <div><dt>Parts</dt><dd>{components.length}</dd></div>
          <div><dt>Joints</dt><dd>{connections.length}</dd></div>
          <div><dt>Pipe run</dt><dd>{totalRun.toFixed(2)} m</dd></div>
          <div><dt>Fluid</dt><dd>{fluid.name}</dd></div>
          <div><dt>Source pressure</dt><dd>{pressure} psi</dd></div>
          <div><dt>Weakest rating</dt><dd>{weakest ?? "—"} psi</dd></div>
          {escaping > 0 && (
            <div className="warn"><dt>Open ports leaking</dt><dd>{escaping}</dd></div>
          )}
        </dl>
        <div className="partslist-actions">
          <button type="button" className="btn ghost" onClick={() => window.print()}>Print</button>
          <button
            type="button"
            className="btn ghost"
            onClick={() => download("parts-list.csv", partsCsv(lines), "text/csv")}
          >
            Download CSV
          </button>
        </div>
        <hr />
        <h3>Event log</h3>
        <ol className="partslist-log">
          {log.slice(0, 12).map((e) => (
            <li key={e.id}>
              <time>{clock(e.at)}</time>
              <span className="origin">
                {e.color && <i style={{ background: e.color }} />}
                {e.origin}
              </span>
              <span>{e.type}</span>
            </li>
          ))}
          {!log.length && (
            <li className="empty">No events yet. Edits and simulations from every visitor appear here.</li>
          )}
        </ol>
        <p className="partslist-note">
          Every event carries its origin and sequence number; a client that
          reconnects replays what it missed.
        </p>
        <span className="partslist-id">Project {(projectId ?? "offline").toUpperCase()}</span>
      </div>
    </aside>
  );
}

/* --------------------------------------------------------------------------
   Build status: what this version does, and what is still partial or planned.
   -------------------------------------------------------------------------- */
type Built = "Built" | "Partial" | "Planned";
const STATUS: [string, string, Built][] = [
  ["Component-port graph", "Stable ids, typed ports, shared catalogue", "Built"],
  ["Event log", "Envelope v2: per-project sequence, origin, replay after a reconnect", "Built"],
  ["Revisions", "Every write names the revision it read; stale writes are refused", "Built"],
  ["Field ownership", "PATCH merges; sensors may write only telemetry fields", "Built"],
  ["Hydraulic solver", "EPANET 2.2 for liquids, compressible solver for fuel gas", "Built"],
  ["Fluids", "Water, petroleum liquids, natural gas and LPG, with material rules", "Built"],
  ["Undo and redo", "Reverses only your own edits; a peer's change raises a conflict", "Built"],
  ["Presence", "Name and colour on every edit and event", "Built"],
  ["Persistence", "PostgreSQL, SQLite fallback", "Built"],
  ["Mesh import", "Stored in this browser only", "Partial"],
  ["Authentication", "One shared token when PIPELAB_TOKEN is set; no user accounts", "Partial"],
  ["Sensor telemetry", "Ownership rules in place; no sensors connected yet", "Partial"],
  ["Fan-out", "In-process hub: one service instance", "Partial"],
  ["XR clients", "Unity 2022.3: phone AR, HoloLens 2, XREAL One Pro", "Planned"],
];

const FACTS: [string, string, string][] = [
  ["6.3", "ms", "Median edit-to-peer time with 50 clients when the event payload is applied directly. Re-fetching instead: 132.8 ms."],
  ["0.23", "%", "Worst error of the solver against Darcy-Weisbach solved by hand, over 81 single pipes."],
  ["~50", "parts", "Largest scene that holds 60 FPS on integrated graphics."],
  ["500/500", "", "Trials that lost an edit made from a stale snapshot before revisions were added."],
];

export function BuildStatus({ onClose }: { onClose: () => void }) {
  return (
    <div className="custom-modal" onClick={onClose}>
      <div
        className="directory"
        role="dialog"
        aria-labelledby="directory-title"
        onClick={(e) => e.stopPropagation()}
      >
        <header className="directory-head">
          <div>
            <span className="eyebrow">Build status</span>
            <h2 id="directory-title">What this version does</h2>
          </div>
          <button className="icon-button" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <table className="directory-table">
          <thead>
            <tr><th>Area</th><th>In this build</th><th>State</th></tr>
          </thead>
          <tbody>
            {STATUS.map(([area, now, state]) => (
              <tr key={area}>
                <th scope="row">{area}</th>
                <td>{now}</td>
                <td>
                  <span className={`state state-${state.toLowerCase()}`}>{state}</span>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        <h3 className="facts-title">Measured on a single laptop, over loopback</h3>
        <div className="facts">
          {FACTS.map(([n, unit, text]) => (
            <div key={text} className="fact-tag">
              <b>{n}<small>{unit}</small></b>
              <p>{text}</p>
            </div>
          ))}
        </div>
        <p className="directory-foot">
          From <cite>PipeLab: A Multi-Client Web3D Digital Twin for Fluid
          Networks</cite> (docs/pipelab). Lab numbers are lower bounds,
          not field results.
        </p>
      </div>
    </div>
  );
}

// ---- Edit conflict ----------------------------------------------------------
// Shown when a save is refused because someone else changed the part first
// (HTTP 412). Nothing is overwritten until the visitor picks a version.
const CONFLICT_FIELDS: { key: keyof ComponentEntity; label: string }[] = [
  { key: "name", label: "Name" },
  { key: "open", label: "Valve" },
  { key: "opening", label: "Opening" },
  { key: "material", label: "Material" },
  { key: "diameter", label: "Size" },
  { key: "fluid", label: "Fluid" },
  { key: "ageDays", label: "Age" },
  { key: "position", label: "Position" },
  { key: "rotation3", label: "Rotation" },
];

const show = (key: keyof ComponentEntity, value: unknown) => {
  if (key === "open") return value ? "open" : "closed";
  if (key === "opening") return `${Math.round(Number(value ?? 1) * 100)}%`;
  if (key === "ageDays") return `${value ?? 0} days`;
  if (Array.isArray(value)) return value.map((n) => Number(n).toFixed(2)).join(", ");
  return String(value ?? "none");
};

const since = (at: number) => {
  const s = Math.max(0, Math.round((Date.now() - at) / 1000));
  return s < 60 ? `${s} s ago` : `${Math.round(s / 60)} min ago`;
};

export function ConflictTag() {
  const conflict = useStore((s) => s.conflict);
  const resolve = useStore((s) => s.resolveConflict);
  if (!conflict) return null;
  const { current, mine, by, at } = conflict;
  const changed = CONFLICT_FIELDS.filter(({ key }) =>
    JSON.stringify(current[key]) !== JSON.stringify(mine[key])
  );
  return (
    <div className="conflict-tag" role="alertdialog" aria-labelledby="conflict-title">
      <p className="conflict-eyebrow">
        Changed by {by} · {since(at)}
      </p>
      <h2 id="conflict-title">
        {current.name} changed while you were editing it
      </h2>
      {changed.length > 0
        ? (
          <table>
            <thead>
              <tr><th /><th>Theirs</th><th>Yours</th></tr>
            </thead>
            <tbody>
              {changed.map(({ key, label }) => (
                <tr key={key}>
                  <th scope="row">{label}</th>
                  <td>{show(key, current[key])}</td>
                  <td>{show(key, mine[key])}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )
        : <p className="conflict-note">Both versions now match.</p>}
      <div className="conflict-actions">
        <button type="button" onClick={() => resolve("theirs")} autoFocus>
          Keep theirs
        </button>
        <button type="button" className="primary" onClick={() => resolve("mine")}>
          Save mine over it
        </button>
      </div>
    </div>
  );
}
