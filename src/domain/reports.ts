import type { ComponentEntity } from "./types";

/**
 * Length of pipe a part adds to the run, in metres (one scene unit is one
 * metre), measured as the solver measures it (backend/app/hydraulics/model.py):
 * port to port for straight parts, the quarter arc through both ports for an
 * elbow. Only pipes and elbows count as run; fittings and vessels add none.
 */
export function runLength(c: Pick<ComponentEntity, "type" | "ports">): number {
  if ((c.type !== "pipe" && c.type !== "curved-pipe") || c.ports.length < 2) return 0;
  const [a, b] = c.ports;
  const chord = Math.hypot(
    a.position[0] - b.position[0],
    a.position[1] - b.position[1],
    a.position[2] - b.position[2],
  );
  return c.type === "curved-pipe" ? chord * Math.PI / (2 * Math.SQRT2) : chord;
}

/** One CSV field, quoted when it holds a comma, quote or newline (RFC 4180). */
const field = (v: unknown) => {
  const s = v === undefined || v === null ? "" : String(v);
  return /[",\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};

export const toCsv = (header: string[], rows: unknown[][]) =>
  [header, ...rows].map((row) => row.map(field).join(",")).join("\n") + "\n";

export type PartsLine = { name: string; code: string; spec: string; psi: number; qty: number; length: number };

export const partsCsv = (lines: PartsLine[]) =>
  toCsv(
    ["quantity", "part", "code", "material_size", "rating_psi", "run_m"],
    lines.map((l) => [l.qty, l.name, l.code, l.spec, l.psi, l.length ? l.length.toFixed(3) : ""]),
  );

/** Solved values per part, as the results table shows them. */
export const resultsCsv = (components: ComponentEntity[], gas: boolean) =>
  toCsv(
    ["id", "part", "type", "material", "pressure_psi", gas ? "flow_std_lpm" : "flow_lpm", "velocity_m_s",
      "headloss_psi", "status", "reasons"],
    components.map((c) => [
      c.id, c.name, c.type, c.material, c.pressure.toFixed(3), c.flow.toFixed(3),
      (c.velocity ?? 0).toFixed(3), (c.headloss ?? 0).toFixed(4), c.status,
      (c.statusReasons ?? []).map((r) => r.text).join("; "),
    ]),
  );

/** Save text as a file in the browser. */
export function download(name: string, text: string | Blob, type = "text/plain") {
  const blob = text instanceof Blob ? text : new Blob([text], { type });
  const url = URL.createObjectURL(blob);
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}
