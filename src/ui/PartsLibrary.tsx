import { useRef, useState } from "react";
import type { PointerEvent as ReactPointerEvent } from "react";
import { Plus, Search } from "lucide-react";
import { catalog } from "../domain/catalog";
import type { ComponentType, CustomAsset } from "../domain/types";
import { useStore } from "../state/stores";
import { dropPart } from "./actions";
import { PartIcon, PartPicture } from "./PartIcon";
import { useUi } from "./uiStore";

export const DRAG_TYPE = "application/x-pipelab-component";

/** A short list is quicker to look at than to search. */
const SEARCH_FROM = 8;

interface LibraryItem {
  key: string;
  type: ComponentType;
  name: string;
  description: string;
  asset?: CustomAsset;
}

/** The scene places custom parts from the active asset, so it is set just before a drop. */
export function dropLibraryItem(key: string, clientX: number, clientY: number) {
  const store = useStore.getState();
  const asset = store.customAssets.find((a) => a.id === key);
  if (asset) store.selectCustomAsset(asset);
  else if (!catalog.some((c) => c.type === key && key !== "custom")) return;
  dropPart(asset ? "custom" : key, clientX, clientY);
}

export function PartsLibrary() {
  const placing = useStore((s) => s.placing);
  const activeCustom = useStore((s) => s.activeCustom);
  const customAssets = useStore((s) => s.customAssets);
  const setCustomPartOpen = useUi((s) => s.setCustomPartOpen);
  const [filter, setFilter] = useState("");

  const items: LibraryItem[] = [
    ...catalog.filter((c) => c.type !== "custom").map((c) => ({
      key: c.type,
      type: c.type,
      name: c.name,
      description: String(c.properties.description ?? ""),
    })),
    ...customAssets.map((asset) => ({
      key: asset.id,
      type: "custom" as const,
      name: asset.name,
      description: asset.description,
      asset,
    })),
  ];
  const query = filter.trim().toLowerCase();
  const shown = items.length > SEARCH_FROM ? items.filter((item) => item.name.toLowerCase().includes(query)) : items;

  return (
    <aside className="panel library" id="panel-parts" aria-label="Parts library">
      <div className="panel-head">
        <h2>Parts</h2>
      </div>
      {items.length > SEARCH_FROM && <label className="search">
        <Search size={14} aria-hidden="true" />
        <input
          className="input"
          type="search"
          aria-label="Search parts"
          placeholder="Search…"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
        />
      </label>}
      <ul className="part-list">
        {shown.map((item) => (
          <li key={item.key}>
            <PartButton
              item={item}
              active={item.asset ? placing === "custom" && activeCustom?.id === item.key : placing === item.type}
            />
          </li>
        ))}
        <li>
          <button type="button" className="part add" title="Add your own part, with a 3D model if you have one" onClick={() => setCustomPartOpen(true)}>
            <Plus size={18} aria-hidden="true" />
            <span className="part-name">Add your own</span>
          </button>
        </li>
      </ul>
      {!shown.length && <p className="note">No parts match "{filter}".</p>}
    </aside>
  );
}

function PartButton({ item, active }: { item: LibraryItem; active: boolean }) {
  const setPlacing = useStore((s) => s.setPlacing);
  const selectCustomAsset = useStore((s) => s.selectCustomAsset);
  const start = useRef<{ x: number; y: number } | null>(null);
  const dragged = useRef(false);
  const [ghost, setGhost] = useState<{ x: number; y: number } | null>(null);

  // HTML drag and drop has no touch support, so a finger dragging a part up out of the row is handled here.
  // The row itself still scrolls sideways (touch-action: pan-x).
  const onMove = (event: ReactPointerEvent<HTMLButtonElement>) => {
    const from = start.current;
    if (!from) return;
    if (!ghost && from.y - event.clientY < 12) return;
    dragged.current = true;
    setGhost({ x: event.clientX, y: event.clientY });
  };
  const finish = (event: ReactPointerEvent<HTMLButtonElement>, drop: boolean) => {
    start.current = null;
    if (!ghost) return;
    setGhost(null);
    const over = document.elementFromPoint(event.clientX, event.clientY);
    if (drop && over?.closest(".scene")) dropLibraryItem(item.key, event.clientX, event.clientY);
  };

  return (
    <button
      type="button"
      className="part"
      aria-pressed={active}
      title={`${item.description} Drag it into the scene, or click it and then click where it goes.`}
      draggable
      onDragStart={(event) => {
        event.dataTransfer.effectAllowed = "copy";
        event.dataTransfer.setData(DRAG_TYPE, item.key);
      }}
      onPointerDown={(event) => {
        dragged.current = false;
        if (event.pointerType === "mouse") return;
        start.current = { x: event.clientX, y: event.clientY };
        event.currentTarget.setPointerCapture(event.pointerId);
      }}
      onPointerMove={onMove}
      onPointerUp={(event) => finish(event, true)}
      onPointerCancel={(event) => finish(event, false)}
      onClick={() => {
        if (dragged.current) return;
        if (active) setPlacing(null);
        else if (item.asset) selectCustomAsset(item.asset);
        else setPlacing(item.type);
      }}
    >
      <PartPicture type={item.type} name={item.name} />
      <span className="part-name">{item.name}</span>
      {ghost && (
        <span className="drag-ghost" style={{ left: ghost.x, top: ghost.y }} aria-hidden="true">
          <PartIcon type={item.type} size={36} />
        </span>
      )}
    </button>
  );
}
