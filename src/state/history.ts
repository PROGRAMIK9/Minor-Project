/**
 * Undo and redo for a shared model.
 *
 * A history entry records only what one of *my* edits changed: the parts it
 * added, removed or modified, and the joints it made or broke. Undoing
 * reverses those changes and nothing else, so a peer's edits are never undone.
 * If a peer has since changed a field my edit touched, the undo is not applied
 * to that part; it comes back as a conflict for the person to decide.
 */
import type { ComponentEntity, Connection } from "../domain/types";

/** Outputs of the solver and sync bookkeeping: never part of an edit. */
const DERIVED = new Set<keyof ComponentEntity>([
  "status", "statusReasons", "pressure", "flow", "velocity", "headloss",
  "flowDirection", "health", "lifeDays", "revision", "origin",
]);

export interface PartChange {
  id: string;
  before: ComponentEntity | null;
  after: ComponentEntity | null;
}

export interface HistoryEntry {
  label: string;
  at: number;
  parts: PartChange[];
  joined: Connection[];
  broken: Connection[];
}

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);

/** The user-owned fields that differ between two versions of a part. */
export function editedFields(a: ComponentEntity, b: ComponentEntity) {
  const keys = new Set([...Object.keys(a), ...Object.keys(b)]) as Set<keyof ComponentEntity>;
  return [...keys].filter((k) => !DERIVED.has(k) && !same(a[k], b[k]));
}

/** What changed between two snapshots, or null if nothing a person edits did. */
export function diff(
  label: string,
  before: { components: ComponentEntity[]; connections: Connection[] },
  after: { components: ComponentEntity[]; connections: Connection[] },
): HistoryEntry | null {
  const was = new Map(before.components.map((c) => [c.id, c]));
  const now = new Map(after.components.map((c) => [c.id, c]));
  const parts: PartChange[] = [];
  for (const id of new Set([...was.keys(), ...now.keys()])) {
    const b = was.get(id) ?? null, a = now.get(id) ?? null;
    if (b === a) continue;
    if (b && a && !editedFields(b, a).length) continue;
    parts.push({ id, before: b, after: a });
  }
  const hadJoint = new Set(before.connections.map((c) => c.id));
  const hasJoint = new Set(after.connections.map((c) => c.id));
  const joined = after.connections.filter((c) => !hadJoint.has(c.id));
  const broken = before.connections.filter((c) => !hasJoint.has(c.id));
  if (!parts.length && !joined.length && !broken.length) return null;
  return { label, at: Date.now(), parts, joined, broken };
}

/**
 * Fold a new entry into the last one when they are the same continuous
 * gesture: a drag issues many moves of one part, which should undo as one.
 */
export function coalesce(last: HistoryEntry | undefined, next: HistoryEntry, windowMs = 800) {
  if (!last || last.label !== next.label || next.at - last.at > windowMs) return null;
  if (last.joined.length || last.broken.length || next.joined.length || next.broken.length) return null;
  const ids = (e: HistoryEntry) => e.parts.map((p) => p.id).sort().join();
  if (ids(last) !== ids(next)) return null;
  return {
    ...last,
    at: next.at,
    parts: last.parts.map((p) => ({ ...p, after: next.parts.find((n) => n.id === p.id)!.after })),
  };
}

export type Step =
  | { kind: "add"; part: ComponentEntity }
  | { kind: "delete"; id: string }
  | { kind: "update"; part: ComponentEntity }
  | { kind: "conflict"; current: ComponentEntity; mine: ComponentEntity }
  | { kind: "join"; connection: Connection }
  | { kind: "break"; connection: Connection };

/**
 * The writes that take the model from an entry's `from` side back to its
 * `to` side, given what the model holds now. direction "undo" goes
 * after -> before; "redo" goes before -> after.
 */
export function plan(
  entry: HistoryEntry,
  direction: "undo" | "redo",
  current: { components: ComponentEntity[]; connections: Connection[] },
): Step[] {
  const steps: Step[] = [];
  const byId = new Map(current.components.map((c) => [c.id, c]));
  const joints = new Set(current.connections.map((c) => c.id));
  const toBreak = direction === "undo" ? entry.joined : entry.broken;
  const toJoin = direction === "undo" ? entry.broken : entry.joined;
  for (const c of toBreak) if (joints.has(c.id)) steps.push({ kind: "break", connection: c });
  for (const change of entry.parts) {
    const from = direction === "undo" ? change.after : change.before;
    const to = direction === "undo" ? change.before : change.after;
    const now = byId.get(change.id);
    if (!to) {
      if (now) steps.push({ kind: "delete", id: change.id });
    } else if (!from || !now) {
      // Bring back a part my edit removed (or a peer removed since).
      steps.push({ kind: "add", part: { ...to, revision: undefined } });
    } else {
      const fields = editedFields(from, to);
      const peerTouched = fields.some((k) => !same(now[k], from[k]));
      const restored = { ...now } as Record<string, unknown>;
      for (const k of fields) restored[k] = to[k];
      steps.push(
        peerTouched
          ? { kind: "conflict", current: now, mine: restored as unknown as ComponentEntity }
          : { kind: "update", part: restored as unknown as ComponentEntity },
      );
    }
  }
  const present = new Set(
    current.components.map((c) => c.id).concat(
      steps.filter((s): s is Extract<Step, { kind: "add" }> => s.kind === "add").map((s) => s.part.id),
    ),
  );
  for (const c of toJoin) {
    if (!joints.has(c.id) && present.has(c.fromComponent) && present.has(c.toComponent)) {
      steps.push({ kind: "join", connection: c });
    }
  }
  return steps;
}
