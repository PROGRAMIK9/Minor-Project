import { useEffect, useRef, useState } from "react";
import type { MouseEvent as ReactMouseEvent } from "react";
import { useStore } from "../state/stores";
import type { ComponentEntity, ComponentType } from "../domain/types";

/** Top-down editor for browsers without any 3D graphics. */
export default function StaticNetwork() {
  const components = useStore((s) => s.components);
  const connections = useStore((s) => s.connections);
  const selected = useStore((s) => s.selected);
  const setSelected = useStore((s) => s.setSelected);
  const placing = useStore((s) => s.placing);
  const place = useStore((s) => s.place);
  const [rotation, setRotation] = useState(0);
  const svgRef = useRef<SVGSVGElement | null>(null);
  const scale = 74;
  const xs = components.map((c) => c.position[0]);
  const zs = components.map((c) => c.position[2]);
  const minX = Math.min(-5, ...xs) - 1, maxX = Math.max(5, ...xs) + 1;
  const minZ = Math.min(-3, ...zs) - 1, maxZ = Math.max(3, ...zs) + 1;
  const width = (maxX - minX) * scale, height = (maxZ - minZ) * scale;
  const point = (x: number, z: number) => ({
    x: (x - minX) * scale,
    y: (z - minZ) * scale,
  });
  const glyph: Record<ComponentEntity["type"], string> = {
    tank: "TANK",
    pipe: "PIPE",
    "curved-pipe": "ELBOW",
    valve: "VALVE",
    tap: "TAP",
    custom: "CUSTOM",
  };
  const colors: Record<ComponentEntity["type"], string> = {
    tank: "#c3d0dc",
    pipe: "#dbe6f0",
    "curved-pipe": "#dbe6f0",
    valve: "#dcae61",
    tap: "#65c9d4",
    custom: "#d3bdf5",
  };
  const centerX = point(0, 0).x, centerY = point(0, 0).y;
  useEffect(() => {
    const handleDrop = (event: Event) => {
      const detail = (event as CustomEvent<{
        type: ComponentType;
        clientX: number;
        clientY: number;
      }>).detail;
      const rect = svgRef.current?.getBoundingClientRect();
      if (!detail || !rect || rect.width === 0 || rect.height === 0) return;
      const x = Math.round((detail.clientX - rect.left) / rect.width * width / scale + minX);
      const z = Math.round((detail.clientY - rect.top) / rect.height * height / scale + minZ);
      place(detail.type, [x, .2, z], rotation);
    };
    window.addEventListener("pipelab:drop-component", handleDrop);
    return () => window.removeEventListener("pipelab:drop-component", handleDrop);
  }, [height, minX, minZ, place, rotation, scale, width]);
  const doPlace = (event: ReactMouseEvent<SVGSVGElement>) => {
    if (!placing) {
      setSelected(null);
      return;
    }
    const rect = event.currentTarget.getBoundingClientRect();
    const x = Math.round(
      (event.clientX - rect.left) / rect.width * width / scale + minX,
    );
    const z = Math.round(
      (event.clientY - rect.top) / rect.height * height / scale + minZ,
    );
    place(placing, [x, .2, z], rotation);
  };
  return (
    <div
      className="fallback-scene"
      aria-label="2D plumbing network editor"
      onClick={(event) => {
        if (event.target === event.currentTarget) setSelected(null);
      }}
    >
      <div className="fallback-scene-note">
        <span className="fallback-badge">2D EDITOR</span>{" "}
        3D graphics are unavailable. Network editing remains active.
      </div>
      <div className="fallback-controls">
        <button onClick={() => setRotation((r) => r + Math.PI / 2)}>
          ↻ Rotate
        </button>
        <span>Click a component to inspect · click empty space to place</span>
      </div>
      <div className="fallback-scroll">
        <svg
          ref={svgRef}
          viewBox={`0 0 ${width} ${height}`}
          onClick={doPlace}
          role="img"
          aria-label="Plumbing network components and connections"
        >
          <defs>
            <pattern
              id="fallback-grid"
              width={scale / 2}
              height={scale / 2}
              patternUnits="userSpaceOnUse"
            >
              <path
                d={`M ${scale / 2} 0 L 0 0 0 ${scale / 2}`}
                fill="none"
                stroke="#3b6791"
                strokeWidth="1"
              />
            </pattern>
          </defs>
          <rect width={width} height={height} fill="url(#fallback-grid)" />
          <line
            x1={centerX}
            y1="0"
            x2={centerX}
            y2={height}
            stroke="#ff8f7a55"
            strokeWidth="1"
          />
          <line
            x1="0"
            y1={centerY}
            x2={width}
            y2={centerY}
            stroke="#7fe0f055"
            strokeWidth="1"
          />
          {connections.map((c) => {
            const a = components.find((v) => v.id === c.fromComponent),
              b = components.find((v) => v.id === c.toComponent);
            if (!a || !b) return null;
            const p1 = point(a.position[0], a.position[2]),
              p2 = point(b.position[0], b.position[2]);
            return (
              <g key={c.id}>
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="#0d2942"
                  strokeWidth="19"
                  strokeLinecap="round"
                />
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="#b9cbdc"
                  strokeWidth="10"
                  strokeLinecap="round"
                />
                <line
                  x1={p1.x}
                  y1={p1.y}
                  x2={p2.x}
                  y2={p2.y}
                  stroke="#ffffff"
                  strokeWidth="2"
                  strokeLinecap="round"
                />
              </g>
            );
          })}
          {components.map((c) => {
            const p = point(c.position[0], c.position[2]);
            const color = c.status === "failed"
              ? "#ff5262"
              : c.status === "warning"
              ? "#ffbd4a"
              : colors[c.type];
            const isSelected = selected === c.id;
            return (
              <g
                key={c.id}
                transform={`translate(${p.x} ${p.y}) rotate(${
                  c.rotation * 180 / Math.PI
                })`}
                onClick={(e) => {
                  e.stopPropagation();
                  setSelected(c.id);
                }}
                style={{ cursor: "pointer" }}
              >
                <circle
                  r={isSelected ? 27 : 23}
                  fill={isSelected ? "#ffc62933" : "#0d2942"}
                  stroke={isSelected ? "#ffc629" : color}
                  strokeWidth={isSelected ? 3 : 2}
                />
                <circle r="15" fill={color} opacity=".2" stroke={color} />
                <text
                  y="4"
                  textAnchor="middle"
                  fill={color}
                  fontSize="9"
                  fontFamily="Barlow"
                  fontWeight="bold"
                >
                  {glyph[c.type]}
                </text>
                {c.status === "failed" && (
                  <circle cx="18" cy="-18" r="6" fill="#ff5262" />
                )}
                <text
                  y="38"
                  textAnchor="middle"
                  fill="#ffffff"
                  fontSize="10"
                  fontFamily="Barlow"
                >
                  {c.name}
                </text>
                <text
                  y="51"
                  textAnchor="middle"
                  fill="#c3d8ec"
                  fontSize="8"
                  fontFamily="Barlow"
                >
                  {c.pressure.toFixed(0)} PSI
                </text>
              </g>
            );
          })}
        </svg>
      </div>
    </div>
  );
}
