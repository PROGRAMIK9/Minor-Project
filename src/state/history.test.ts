import { describe, expect, it } from "vitest";
import type { ComponentEntity, Connection } from "../domain/types";
import { coalesce, diff, plan } from "./history";

const part = (id: string, extra: Partial<ComponentEntity> = {}): ComponentEntity => ({
  id, type: "pipe", name: id, position: [0, 0, 0], rotation: 0, material: "PVC", diameter: .025,
  length: 2, maxPressure: 70, pressureLoss: 2, flowResistance: 1, open: true, opening: 1,
  ports: [], status: "normal", pressure: 0, flow: 0, revision: 1, ...extra,
});
const joint = (id: string, a: string, b: string): Connection =>
  ({ id, fromComponent: a, fromPort: "outlet", toComponent: b, toPort: "inlet" });

describe("history", () => {
  it("ignores solver outputs and revisions", () => {
    const a = part("p");
    expect(diff("x", { components: [a], connections: [] },
      { components: [{ ...a, pressure: 40, flow: 3, revision: 2 }], connections: [] })).toBeNull();
  });

  it("undoes only the fields my edit changed, on top of a peer's other edit", () => {
    const before = part("v", { type: "valve" });
    const after = { ...before, material: "Copper" };
    const entry = diff("material", { components: [before], connections: [] }, { components: [after], connections: [] })!;
    // A peer then closed the valve: a different field.
    const now = { ...after, open: false, revision: 3 };
    const [step] = plan(entry, "undo", { components: [now], connections: [] });
    expect(step.kind).toBe("update");
    expect(step.kind === "update" && step.part).toMatchObject({ material: "PVC", open: false, revision: 3 });
  });

  it("raises a conflict instead of overwriting a peer who changed the same field", () => {
    const before = part("p");
    const after = { ...before, position: [1, 0, 0] as [number, number, number] };
    const entry = diff("move", { components: [before], connections: [] }, { components: [after], connections: [] })!;
    const now = { ...after, position: [5, 0, 0] as [number, number, number], origin: { name: "Aaryamann" } };
    const [step] = plan(entry, "undo", { components: [now], connections: [] });
    expect(step.kind).toBe("conflict");
  });

  it("brings back a removed part and its joints, and redo removes them again", () => {
    const a = part("a"), b = part("b");
    const j = joint("j", "a", "b");
    const entry = diff("remove", { components: [a, b], connections: [j] }, { components: [a], connections: [] })!;
    const undo = plan(entry, "undo", { components: [a], connections: [] });
    expect(undo.map((s) => s.kind)).toEqual(["add", "join"]);
    const redo = plan(entry, "redo", { components: [a, b], connections: [j] });
    expect(redo.map((s) => s.kind)).toEqual(["break", "delete"]);
  });

  it("folds a drag into one entry", () => {
    const p0 = part("p");
    const p1 = { ...p0, position: [1, 0, 0] as [number, number, number] };
    const p2 = { ...p0, position: [2, 0, 0] as [number, number, number] };
    const first = diff("move", { components: [p0], connections: [] }, { components: [p1], connections: [] })!;
    const second = diff("move", { components: [p1], connections: [] }, { components: [p2], connections: [] })!;
    const merged = coalesce(first, second)!;
    expect(merged.parts[0].before?.position).toEqual([0, 0, 0]);
    expect(merged.parts[0].after?.position).toEqual([2, 0, 0]);
  });
});
