import type { ComponentType } from "../domain/types";

const SHAPES: Record<ComponentType, JSX.Element> = {
  pipe: <><path d="M6 13h20v6H6z" /><path d="M3 11h3v10H3zM26 11h3v10h-3z" /></>,
  "curved-pipe": <><path d="M6 8h7a11 11 0 0 1 11 11v7h-6v-7a5 5 0 0 0-5-5H6z" /><path d="M3 6h3v10H3zM16 26h10v3H16z" /></>,
  valve: <><circle cx="16" cy="19" r="6" /><path d="M3 15h7v8H3zM22 15h7v8h-7zM16 13V7M10 7h12" /></>,
  tap: <><path d="M4 13h13a7 7 0 0 1 7 7v3h-6v-3a1 1 0 0 0-1-1H4z" /><path d="M12 13V8M7 8h10" /><path d="M21 26v2" /></>,
  tank: <><rect x="8" y="5" width="16" height="22" rx="5" /><path d="M8 17c3-2 5 2 8 0s5 2 8 0" /></>,
  custom: <><path d="M16 4l11 6v12l-11 6-11-6V10z" /><path d="M5 10l11 6 11-6M16 16v12" /></>,
};

export function PartIcon({ type, size = 28 }: { type: ComponentType; size?: number }) {
  return (
    <svg
      className={`part-icon ${type}`}
      width={size}
      height={size}
      viewBox="0 0 32 32"
      fill="none"
      stroke="currentColor"
      strokeWidth="1.8"
      strokeLinejoin="round"
      strokeLinecap="round"
      aria-hidden="true"
    >
      {SHAPES[type]}
    </svg>
  );
}

const PICTURES = new Set<string>(["pipe", "curved-pipe", "valve", "tap", "tank"]);

/** Picture of a part, rendered from the same Blender model the scene uses (blender/thumbnails.py). */
export function PartPicture({ type, name }: { type: ComponentType; name: string }) {
  const file = PICTURES.has(type) ? type : /gauge|meter/i.test(name) ? "custom" : null;
  return (
    <span className="part-picture">
      {file
        ? <img src={`${import.meta.env.BASE_URL}parts/${file}.webp`} width={96} height={72} alt="" draggable={false} />
        : <PartIcon type={type} size={34} />}
    </span>
  );
}
