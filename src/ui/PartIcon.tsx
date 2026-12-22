import type { ComponentType } from "../domain/types";

/**
 * One line-drawn pictogram per part, on a 24-unit grid with a single stroke
 * weight, so the library and the inspector read as one set. Pipes are drawn
 * as two walls, the way a section drawing shows them.
 */
const paths: Record<ComponentType, JSX.Element> = {
  pipe: (
    <>
      <path d="M3 9h18M3 15h18" />
      <path d="M3 7.5v9M21 7.5v9" />
    </>
  ),
  "curved-pipe": (
    <>
      <path d="M4 21v-7a10 10 0 0 1 10-10h7" />
      <path d="M10 21v-7a4 4 0 0 1 4-4h7" />
    </>
  ),
  valve: (
    <>
      <path d="M2 10h5M2 14h5M17 10h5M17 14h5" />
      <path d="M7 8l10 8V8L7 16z" />
      <path d="M12 12V4M8.5 4h7" />
    </>
  ),
  tap: (
    <>
      <path d="M2 10h8M2 14h6" />
      <path d="M10 8v6a4 4 0 0 0 4 4h0" />
      <path d="M10 8h8v4h-4v6" />
      <path d="M14 5v3M11 5h6" />
      <path d="M14 21v1" />
    </>
  ),
  tank: (
    <>
      <rect x="5" y="3" width="11" height="18" rx="2.5" />
      <path d="M5 8h11" />
      <path d="M16 15h6M16 18h6" />
    </>
  ),
  tee: (
    <>
      <path d="M2 8h20M2 13h7M15 13h7" />
      <path d="M9 13v9M15 13v9" />
    </>
  ),
  "check-valve": (
    <>
      <path d="M2 10h4M2 14h4M18 10h4M18 14h4" />
      <rect x="6" y="7" width="12" height="10" rx="2" />
      <path d="M10 9.5l4 2.5-4 2.5z" />
    </>
  ),
  "flow-meter": (
    <>
      <path d="M2 14h4M2 18h4M18 14h4M18 18h4" />
      <rect x="6" y="11" width="12" height="10" rx="2" />
      <rect x="8.5" y="3" width="7" height="5" rx="1" />
      <path d="M12 8v3M9 16c1-1.5 2-1.5 3 0s2 1.5 3 0" />
    </>
  ),
  "pressure-gauge": (
    <>
      <circle cx="12" cy="9" r="6.5" />
      <path d="M12 9l3-3" />
      <path d="M10 15.5V20M14 15.5V20M8 20h8" />
    </>
  ),
  cap: (
    <>
      <path d="M3 9h10M3 15h10" />
      <path d="M13 6.5h4a3 3 0 0 1 3 3v5a3 3 0 0 1-3 3h-4z" />
    </>
  ),
  custom: (
    <>
      <path d="M12 3l8 4.5v9L12 21l-8-4.5v-9z" />
      <path d="M4 7.5l8 4.5 8-4.5M12 12v9" />
    </>
  ),
};

export default function PartIcon({ type, size = 28 }: { type: ComponentType; size?: number }) {
  return (
    <svg
      className="part-icon"
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={1.6}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden="true"
    >
      {paths[type] ?? paths.custom}
    </svg>
  );
}
