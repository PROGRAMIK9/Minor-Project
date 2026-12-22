import { describe, expect, it } from "vitest";
import { catalog } from "./catalog";
import { partsCsv, runLength, toCsv } from "./reports";

const part = (type: string) => ({ type, ports: catalog.find((c) => c.type === type)!.ports }) as Parameters<typeof runLength>[0];

describe("run length", () => {
  it("measures a pipe port to port and an elbow along its arc, as the solver does", () => {
    const pipe = part("pipe");
    const [a, b] = pipe.ports;
    expect(runLength(pipe)).toBeCloseTo(Math.abs(a.position[0] - b.position[0]), 9);
    const elbow = part("curved-pipe");
    const [p, q] = elbow.ports;
    const chord = Math.hypot(p.position[0] - q.position[0], p.position[1] - q.position[1], p.position[2] - q.position[2]);
    expect(runLength(elbow)).toBeCloseTo(chord * Math.PI / (2 * Math.SQRT2), 9);
  });

  it("counts no run for fittings and vessels", () => {
    for (const type of ["valve", "tee", "tank", "cap", "pressure-gauge"]) expect(runLength(part(type))).toBe(0);
  });
});

describe("CSV", () => {
  it("quotes commas, quotes and newlines (RFC 4180)", () => {
    expect(toCsv(["a", "b"], [["x,y", 'say "hi"'], ["line\nbreak", 3]]))
      .toBe('a,b\n"x,y","say ""hi"""\n"line\nbreak",3\n');
  });

  it("writes one row per parts-list line", () => {
    const csv = partsCsv([{ name: "PVC Pipe", code: "PIP-PVC-DN25", spec: "PVC · DN25", psi: 70, qty: 2, length: 4 }]);
    expect(csv.split("\n")[1]).toBe("2,PVC Pipe,PIP-PVC-DN25,PVC · DN25,70,4.000");
  });
});
