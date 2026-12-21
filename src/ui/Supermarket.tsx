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
import type { ComponentEntity } from "../domain/types";

/* --------------------------------------------------------------------------
   Barcode: bars derived from the text's character codes, so every SKU and
   project id prints its own pattern.
   -------------------------------------------------------------------------- */
export function Barcode(
  { value, height = 28, className = "" }: {
    value: string;
    height?: number;
    className?: string;
  },
) {
  const bars = useMemo(() => {
    const out: { x: number; w: number }[] = [];
    let x = 0;
    for (const ch of `*${value.toUpperCase()}*`) {
      const code = ch.charCodeAt(0);
      for (let i = 0; i < 4; i++) {
        const w = 1 + ((code >> (i * 2)) & 1) + ((code >> (i + 3)) & 1);
        if (i % 2 === 0) out.push({ x, w });
        x += w + 1;
      }
    }
    return { out, width: x };
  }, [value]);
  return (
    <svg
      className={`barcode ${className}`}
      viewBox={`0 0 ${bars.width} ${height}`}
      preserveAspectRatio="none"
      aria-hidden="true"
    >
      {bars.out.map((b, i) => (
        <rect key={i} x={b.x} y={0} width={b.w} height={height} />
      ))}
    </svg>
  );
}

/** SKU printed on shelf tags: type code + material + size. */
export const skuFor = (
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
   Ticker: the paper's claims, printed like a supermarket LED strip.
   -------------------------------------------------------------------------- */
const TICKER = [
  "Pipes",
  "Elbows",
  "Ball valves",
  "Outlet taps",
  "Pressure tanks",
  "One authoritative state for every visitor",
  "Edits reach 50 peers in 6.3 ms (loopback)",
  "2,000 parts simulated in 18 ms",
  "ESP32 telemetry aisle opening soon",
];

export function Ticker({ className = "" }: { className?: string }) {
  const row = TICKER.map((t) => (
    <span key={t}>
      {t}
      <i aria-hidden="true">✶</i>
    </span>
  ));
  return (
    <div className={`ticker ${className}`} aria-hidden="true">
      <div className="ticker-track">
        <div>{row}</div>
        <div>{row}</div>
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
        <p className="gate-eyebrow">SpatialTwin-IoT · Web3D digital twin</p>
        <h1 id="gate-title" className="gate-title">
          <span>PipeLab</span>
          <span>Supermarket</span>
        </h1>
        <p className="gate-lede">
          Every pipe, elbow, valve, tap and tank on one shelf, in a 3D store you
          share with everyone working on this project. Pick a colour and a name
          so other visitors can see which part you are holding.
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
   Presence: who else is in the store.
   -------------------------------------------------------------------------- */
export function PresenceStack({ onEditSelf }: { onEditSelf: () => void }) {
  const visitor = usePresence((s) => s.visitor);
  const peers = Object.values(usePresence((s) => s.peers));
  const components = useStore((s) => s.components);
  const total = peers.length + (visitor ? 1 : 0);
  return (
    <div className="presence" aria-label={`${total} in the store`}>
      <div className="presence-faces">
        {peers.slice(0, 4).map((p) => {
          const holding = components.find((c) => c.id === p.selected)?.name;
          return (
            <span
              key={p.id}
              className="face"
              style={{ background: p.color, color: inkOn(p.color) }}
              title={holding ? `${p.name} · holding ${holding}` : p.name}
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
        {total} in store
      </span>
    </div>
  );
}

/* --------------------------------------------------------------------------
   Cart receipt: bill of materials + the event log with origins.
   -------------------------------------------------------------------------- */
const clock = (t: number) =>
  new Date(t).toLocaleTimeString([], {
    hour12: false,
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  });

export function Receipt({ onClose }: { onClose: () => void }) {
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
      { name: string; spec: string; psi: number; qty: number; sku: string }
    >();
    for (const c of components) {
      const size = hasVariants(c) ? variantFor(c.diameter).key : "vessel";
      const key = `${c.name}|${c.material}|${size}`;
      const line = map.get(key);
      if (line) line.qty++;
      else {
        map.set(key, {
          name: c.name,
          spec: `${c.material} · ${size}`,
          psi: c.maxPressure,
          qty: 1,
          sku: skuFor(c.type, c.material, c.diameter),
        });
      }
    }
    return [...map.values()].sort((a, b) => b.qty - a.qty);
  }, [components]);
  const weakest = components.reduce<number | null>(
    (min, c) => (c.type === "tank" ? min : min === null ? c.maxPressure : Math.min(min, c.maxPressure)),
    null,
  );
  return (
    <aside className="receipt-wrap" role="dialog" aria-label="Cart receipt">
      <div className="receipt">
        <button className="receipt-close" aria-label="Close receipt" onClick={onClose}>
          <X size={16} />
        </button>
        <header>
          <strong>PipeLab Supermarket</strong>
          <span>Fluid parts · digital twin</span>
          <span>{new Date().toLocaleString()}</span>
          {visitor && <span>Cashier: {visitor.name}</span>}
        </header>
        <hr />
        <ol className="receipt-lines">
          {lines.map((l) => (
            <li key={l.sku + l.name}>
              <span className="qty">{l.qty}×</span>
              <span className="item">
                {l.name}
                <small>{l.sku} · {l.spec}</small>
              </span>
              <span className="psi">{l.psi}<small> psi</small></span>
            </li>
          ))}
          {!lines.length && (
            <li className="empty">Cart is empty. Pick a part from the shelf.</li>
          )}
        </ol>
        <hr />
        <dl className="receipt-totals">
          <div><dt>Parts</dt><dd>{components.length}</dd></div>
          <div><dt>Joints</dt><dd>{connections.length}</dd></div>
          <div><dt>Source pressure</dt><dd>{pressure} psi</dd></div>
          <div><dt>Weakest rating</dt><dd>{weakest ?? "—"} psi</dd></div>
          {leaks.length > 0 && (
            <div className="warn"><dt>Open ports leaking</dt><dd>{leaks.length}</dd></div>
          )}
        </dl>
        <hr />
        <h3>Event log</h3>
        <ol className="receipt-log">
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
        <p className="receipt-note">
          Events carry an origin. Revisions and replay after a reconnect are
          next on the list.
        </p>
        <Barcode value={projectId ?? "offline"} height={34} />
        <span className="receipt-id">{(projectId ?? "offline").toUpperCase()}</span>
      </div>
    </aside>
  );
}

/* --------------------------------------------------------------------------
   Store directory: what is built, demo-only or still on order (paper Table I).
   -------------------------------------------------------------------------- */
type Stock = "In stock" | "Demo" | "Partial" | "Unused" | "On order";
const DIRECTORY: [string, string, Stock][] = [
  ["Component-port graph", "Stable IDs, typed ports", "In stock"],
  ["Event channel", "Four-field envelope, version 1", "In stock"],
  ["Persistence", "PostgreSQL, SQLite fallback", "In stock"],
  ["Visitor presence", "Name + colour origin on presence events", "In stock"],
  ["Client event handling", "Part events applied in place; joints re-fetch", "In stock"],
  ["Simulator", "Least-loss heuristic, no hydraulic solver", "Demo"],
  ["Mesh import", "Stored in one browser only", "Partial"],
  ["Broker fan-out", "Redis runs, nothing calls it", "Unused"],
  ["Revisions and sequence", "Absent from the envelope", "On order"],
  ["Field ownership", "PUT replaces the whole row", "On order"],
  ["Snapshot and replay", "No reconnect logic", "On order"],
  ["Authentication", "None; CORS open to all", "On order"],
  ["ESP32 telemetry route", "Designed, not built", "On order"],
];

const FACTS: [string, string, string][] = [
  ["6.3", "ms", "Median edit-to-peer time with 50 clients when the event payload is applied directly. Re-fetching instead: 132.8 ms."],
  ["18", "ms", "To simulate 2,000 parts. Runtime grows near-linearly."],
  ["~50", "parts", "Largest scene that holds 60 FPS on integrated graphics."],
  ["500/500", "", "Trials that lost an edit made from a stale snapshot. This is why revisions are next."],
];

export function Directory({ onClose }: { onClose: () => void }) {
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
            <span className="eyebrow">Store directory</span>
            <h2 id="directory-title">What is on the shelves</h2>
          </div>
          <button className="icon-button" aria-label="Close" onClick={onClose}>
            <X size={16} />
          </button>
        </header>
        <table className="directory-table">
          <thead>
            <tr><th>Department</th><th>In this build</th><th>Stock</th></tr>
          </thead>
          <tbody>
            {DIRECTORY.map(([dept, now, stock]) => (
              <tr key={dept}>
                <th scope="row">{dept}</th>
                <td>{now}</td>
                <td>
                  <span className={`stock stock-${stock.replace(/\s/g, "").toLowerCase()}`}>
                    {stock}
                  </span>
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
          From <cite>SpatialTwin-IoT: A Bidirectional Web3D Digital-Twin Framework
          for Smart Fluid Systems</cite> (docs/paper). Lab numbers are lower bounds,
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
