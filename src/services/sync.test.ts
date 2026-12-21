import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import type { ComponentEntity } from "../domain/types";
import { ConflictError, projectApi, setClientIdentity, writeConflicts } from "./api";

const part = (overrides: Partial<ComponentEntity> = {}): ComponentEntity => ({
  id: "valve-1", type: "valve", name: "Valve", position: [0, 0, 0], rotation: 0,
  material: "PVC", diameter: .25, length: 1, maxPressure: 150, pressureLoss: 1,
  flowResistance: 2, open: true, opening: 1, ports: [], status: "normal",
  pressure: 0, flow: 0, revision: 1, ...overrides,
});
const stored = (revision: number, overrides: Record<string, unknown> = {}) => ({
  id: "valve-1", type: "valve", name: "Valve", position: [0, 0, 0], rotation: 0,
  material: "PVC", diameter: .25, length: 1, max_pressure: 150, pressure_loss: 1,
  flow_resistance: 2, open: true, opening: 1, ports: [], properties: {}, revision,
  origin: { client_id: "b", kind: "web", name: "Gopal" }, ...overrides,
});
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
const ifMatch = (call: unknown[]) =>
  new Headers((call[1] as RequestInit).headers).get("If-Match");

beforeEach(() => writeConflicts.reset());
afterEach(() => vi.unstubAllGlobals());

describe("conditional writes", () => {
  it("sends the revision the edit was made from, and who made it", async () => {
    const fetch = vi.fn().mockResolvedValue(ok(stored(2)));
    vi.stubGlobal("fetch", fetch);
    setClientIdentity("a", "Ånya");
    await projectApi.updateComponent("p", part({ open: false }));
    const headers = new Headers((fetch.mock.calls[0][1] as RequestInit).headers);
    expect(headers.get("If-Match")).toBe('"1"');
    expect(headers.get("X-Client-Id")).toBe("a");
    expect(decodeURIComponent(headers.get("X-Client-Name")!)).toBe("Ånya");
  });

  it("chains its own writes, so a fast drag never conflicts with itself", async () => {
    let revision = 1;
    const fetch = vi.fn().mockImplementation(async () => ok(stored(++revision)));
    vi.stubGlobal("fetch", fetch);
    // Three moves made from the same local copy (revision 1), sent back to back.
    await Promise.all([1, 2, 3].map((x) =>
      projectApi.updateComponent("p", part({ position: [x, 0, 0] }))
    ));
    expect(fetch.mock.calls.map(ifMatch)).toEqual(['"1"', '"2"', '"3"']);
  });

  it("turns a 412 into a conflict carrying both versions", async () => {
    vi.stubGlobal("fetch", vi.fn().mockResolvedValue(new Response(
      JSON.stringify({ detail: { message: "changed", current: stored(2, { open: false }) } }),
      { status: 412 },
    )));
    const error = await projectApi.updateComponent("p", part({ material: "Copper" }))
      .catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ConflictError);
    const conflict = error as ConflictError;
    expect(conflict.current.open).toBe(false);
    expect(conflict.current.origin?.name).toBe("Gopal");
    expect(conflict.mine.material).toBe("Copper");
  });

  it("a failed write does not block the next one", async () => {
    const fetch = vi.fn()
      .mockResolvedValueOnce(new Response("boom", { status: 500 }))
      .mockResolvedValueOnce(ok(stored(2)));
    vi.stubGlobal("fetch", fetch);
    await expect(projectApi.updateComponent("p", part())).rejects.toThrow("500");
    await expect(projectApi.updateComponent("p", part())).resolves.toMatchObject({ revision: 2 });
  });

  it("parts without a revision yet are written unconditionally", async () => {
    const fetch = vi.fn().mockResolvedValue(ok(stored(1)));
    vi.stubGlobal("fetch", fetch);
    await projectApi.updateComponent("p", part({ revision: undefined }));
    expect(ifMatch(fetch.mock.calls[0])).toBeNull();
  });
});
