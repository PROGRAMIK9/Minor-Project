import { describe, expect, it } from "vitest";
import fixture from "../../shared/fixtures/port-world-positions.json";
import { catalog } from "./catalog";
import { isConnectablePort, snapPlacement, worldPort } from "./placement";
import type { ComponentEntity, Connection, Vec3 } from "./types";

const pipe = (id: string, x: number): ComponentEntity => ({
  id,
  type: "pipe",
  name: id,
  position: [x, 0, 0],
  rotation: 0,
  rotation3: [0, 0, 0],
  material: "PVC",
  diameter: .25,
  length: 2,
  maxPressure: 70,
  pressureLoss: 2,
  flowResistance: 1,
  open: true,
  opening: 1,
  ports: catalog[0].ports,
  status: "normal",
  pressure: 0,
  flow: 0,
});

describe("worldPort", () => {
  it.each(fixture.cases)("matches the shared fixture: $name", (c) => {
    const component = { ...pipe("x", 0), position: c.position as Vec3, rotation3: c.rotation3 as Vec3 };
    const w = worldPort(component, { ...catalog[0].ports[0], position: c.port as Vec3 });
    expect(w.x).toBeCloseTo(c.expected[0], 6);
    expect(w.y).toBeCloseTo(c.expected[1], 6);
    expect(w.z).toBeCloseTo(c.expected[2], 6);
  });
});

describe("snapPlacement", () => {
  it("lands a port of the new part exactly on a free port nearby", () => {
    const snap = snapPlacement("pipe", [2.3, 0, .2], 0, [pipe("a", 0)], []);
    expect(snap.connection).toMatchObject({ fromComponent: "a", fromPort: "outlet" });
    expect(snap.target).toEqual([1, 0, 0]);
    const placed = { ...pipe("new", 0), position: snap.position, rotation3: snap.rotation3 };
    const port = catalog[0].ports.find((p) => p.id === snap.connection!.toPort)!;
    const w = worldPort(placed, port);
    expect(w.distanceTo({ x: 1, y: 0, z: 0 } as never)).toBeLessThan(1e-6);
  });

  it("prefers an open port over splicing into a used joint", () => {
    const used: Connection[] = [{ id: "c", fromComponent: "a", fromPort: "outlet", toComponent: "b", toPort: "inlet" }];
    const snap = snapPlacement("pipe", [3.6, 0, 0], 0, [pipe("a", 0), pipe("b", 2)], used);
    expect(snap.splice).toBeUndefined();
    expect(snap.connection).toMatchObject({ fromComponent: "b", fromPort: "outlet" });
  });

  it("keeps the probe position when nothing is within reach", () => {
    const snap = snapPlacement("pipe", [10, 0, 10], 0, [pipe("a", 0)], []);
    expect(snap.position).toEqual([10, 0, 10]);
    expect(snap.connection).toBeUndefined();
  });
});

describe("isConnectablePort", () => {
  it("never lets anything connect to a tap's spout", () => {
    expect(isConnectablePort("tap", "outlet")).toBe(false);
    expect(isConnectablePort("tap", "inlet")).toBe(true);
  });
});
