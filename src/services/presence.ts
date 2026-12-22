import { create } from "zustand";
import { projectApi, setClientIdentity } from "./api";
import type { ApiEvent } from "./api";

/**
 * Visitor identity and presence.
 *
 * Every client picks a name and colour when they join. That pair is the
 * client's *origin* (PipeLab paper, Sec. III): it is attached to presence
 * events so each view can show who else is in the project and what they hold.
 * Presence rides the existing v1 WebSocket envelope; the service already
 * relays client events to every subscriber, so no backend change is needed.
 */

export interface Visitor {
  id: string;
  name: string;
  color: string;
}

export interface Peer extends Visitor {
  selected: string | null;
  seenAt: number;
  /** Set by the Unity client: "HoloLens 2", "XREAL One Pro", "Phone". Absent for browsers. */
  device?: string;
}

export interface TwinEvent {
  id: number;
  type: string;
  at: number;
  origin: string;
  color?: string;
}

export const VISITOR_COLORS = [
  { name: "Signal yellow", hex: "#FFD21F" },
  { name: "Ultramarine", hex: "#1D3BFF" },
  { name: "Alarm red", hex: "#E8322A" },
  { name: "Flow green", hex: "#14A05A" },
  { name: "Bubblegum", hex: "#FF7AC6" },
  { name: "Ink black", hex: "#0E1012" },
];

const STORAGE_KEY = "pipelab.visitor";
const HEARTBEAT_MS = 12_000;
const EXPIRE_MS = 40_000;
const LOG_LIMIT = 40;

const readVisitor = (): Visitor | null => {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Visitor;
    return v.id && v.name && v.color ? v : null;
  } catch {
    return null;
  }
};

const newId = () =>
  (crypto.randomUUID?.() ?? Math.random().toString(36).slice(2)).slice(0, 8);

export const initials = (name: string) =>
  name.trim().split(/\s+/).slice(0, 2).map((w) => w[0] ?? "").join("")
    .toUpperCase() || "?";

/** Text colour that stays readable on a visitor colour. */
export const inkOn = (hex: string) => {
  const n = parseInt(hex.slice(1), 16);
  const lum = (0.299 * (n >> 16) + 0.587 * ((n >> 8) & 255) + 0.114 * (n & 255)) /
    255;
  return lum > 0.6 ? "#0E1012" : "#FFFFFF";
};

type PresenceState = {
  visitor: Visitor | null;
  peers: Record<string, Peer>;
  log: TwinEvent[];
  projectId: string | null;
  selected: string | null;
  setVisitor: (name: string, color: string) => void;
  join: (projectId: string) => void;
  announce: (selected?: string | null) => void;
  leave: () => void;
  receive: (event: ApiEvent) => void;
  record: (type: string, origin: string, color?: string) => void;
  prune: () => void;
};

let seq = 0;

/**
 * No sign-in: each browser gets an anonymous identity on first visit. The sync
 * protocol needs it to tell its own edits from others' (X-Client-Id); nobody is
 * asked for a name.
 */
const ensureVisitor = (): Visitor => {
  const existing = readVisitor();
  if (existing) return existing;
  const visitor = { id: newId(), name: "Web editor", color: "#1D3BFF" };
  try {
    localStorage.setItem(STORAGE_KEY, JSON.stringify(visitor));
  } catch {
    /* private mode: an id for this session only */
  }
  return visitor;
};

export const usePresence = create<PresenceState>((set, get) => ({
  visitor: ensureVisitor(),
  peers: {},
  log: [],
  projectId: null,
  selected: null,
  setVisitor: (name, color) => {
    const current = get().visitor;
    const visitor = { id: current?.id ?? newId(), name: name.trim(), color };
    localStorage.setItem(STORAGE_KEY, JSON.stringify(visitor));
    set({ visitor });
    get().announce();
  },
  join: (projectId) => {
    set({ projectId });
    get().announce();
  },
  announce: (selected) => {
    const { visitor, projectId } = get();
    if (selected !== undefined) set({ selected });
    if (!visitor || !projectId) return;
    projectApi.send(projectId, "presence", {
      ...visitor,
      selected: get().selected,
    });
  },
  leave: () => {
    const { visitor, projectId } = get();
    if (visitor && projectId) {
      projectApi.send(projectId, "presence_leave", { id: visitor.id });
    }
  },
  receive: (event) => {
    const payload = event.payload as unknown as Partial<Peer> | undefined;
    const me = get().visitor?.id;
    if (!payload?.id || payload.id === me) return;
    const peers = { ...get().peers };
    const known = peers[payload.id];
    if (event.type === "presence_leave") {
      if (known?.device) get().record(`${known.device} disconnected`, known.name, known.color);
      delete peers[payload.id];
      set({ peers });
      return;
    }
    if (!payload.name || !payload.color) return;
    peers[payload.id] = {
      id: payload.id,
      name: String(payload.name).slice(0, 24),
      color: String(payload.color),
      selected: payload.selected ?? null,
      seenAt: Date.now(),
      ...(payload.device ? { device: String(payload.device).slice(0, 24) } : {}),
    };
    set({ peers });
    if (!known) {
      const peer = peers[payload.id];
      // Only devices are worth a line in the log; another browser tab is not news.
      if (peer.device) get().record(`${peer.device} connected`, peer.name, peer.color);
      // Answer so the newcomer learns about us without waiting a heartbeat.
      get().announce();
    }
  },
  record: (type, origin, color) =>
    set({
      log: [{ id: ++seq, type, at: Date.now(), origin, color }, ...get().log]
        .slice(0, LOG_LIMIT),
    }),
  prune: () => {
    const now = Date.now();
    const peers = Object.fromEntries(
      Object.entries(get().peers).filter(([, p]) => now - p.seenAt < EXPIRE_MS),
    );
    if (Object.keys(peers).length !== Object.keys(get().peers).length) {
      set({ peers });
    }
  },
}));

// Every write carries who made it. Before the visitor enters a name, writes are
// still attributed to a stable per-tab id rather than to nobody.
const tabId = `tab-${newId()}`;
const syncIdentity = (visitor: Visitor | null) =>
  setClientIdentity(visitor?.id ?? tabId, visitor?.name ?? "");
syncIdentity(usePresence.getState().visitor);
usePresence.subscribe((state, previous) => {
  if (state.visitor !== previous.visitor) syncIdentity(state.visitor);
});

/** Heartbeat + expiry loop. Returns a cleanup function. */
export function startPresenceLoop() {
  const beat = setInterval(() => usePresence.getState().announce(), HEARTBEAT_MS);
  const sweep = setInterval(() => usePresence.getState().prune(), 5_000);
  const bye = () => usePresence.getState().leave();
  window.addEventListener("beforeunload", bye);
  return () => {
    clearInterval(beat);
    clearInterval(sweep);
    window.removeEventListener("beforeunload", bye);
  };
}
