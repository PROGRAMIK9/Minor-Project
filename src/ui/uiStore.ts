import { useEffect } from "react";
import { create } from "zustand";

export type Axis = "x" | "y" | "z";
export type MoveAxis = "free" | Axis;
/** Which panel the phone layout shows. All panels are visible on wide screens. */
export type Sheet = "parts" | "inspect" | "simulate";

export interface Confirmation {
  title: string;
  body: string;
  action: string;
  onConfirm: () => void;
}

interface UiStore {
  sheet: Sheet;
  setSheet: (sheet: Sheet) => void;
  moveAxis: MoveAxis;
  setMoveAxis: (axis: MoveAxis) => void;
  rotateAxis: Axis;
  setRotateAxis: (axis: Axis) => void;
  notice: string;
  notify: (message: string, ms?: number) => void;
  confirmation: Confirmation | null;
  confirm: (confirmation: Confirmation | null) => void;
  customPartOpen: boolean;
  setCustomPartOpen: (open: boolean) => void;
  statsOpen: boolean;
  setStatsOpen: (open: boolean) => void;
}

let noticeTimer: ReturnType<typeof setTimeout> | undefined;

/** State that belongs to the editor's interface, not to the shared project. */
export const useUi = create<UiStore>((set) => ({
  sheet: "parts",
  setSheet: (sheet) => set({ sheet }),
  moveAxis: "free",
  // The scene reads both axes from <body>, and also writes moveAxis from the X/Y/Z keys.
  setMoveAxis: (moveAxis) => {
    document.body.dataset.moveAxis = moveAxis;
    set({ moveAxis });
  },
  rotateAxis: "y",
  setRotateAxis: (rotateAxis) => {
    document.body.dataset.rotateAxis = rotateAxis;
    set({ rotateAxis });
  },
  notice: "",
  notify: (notice, ms = 2600) => {
    clearTimeout(noticeTimer);
    set({ notice });
    noticeTimer = setTimeout(() => set({ notice: "" }), ms);
  },
  confirmation: null,
  confirm: (confirmation) => set({ confirmation }),
  customPartOpen: false,
  setCustomPartOpen: (customPartOpen) => set({ customPartOpen }),
  statsOpen: localStorage.getItem("pipelab.stats") === "1",
  setStatsOpen: (statsOpen) => {
    localStorage.setItem("pipelab.stats", statsOpen ? "1" : "0");
    set({ statsOpen });
  },
}));

/** Keep the toolbar in step with axis changes made from the keyboard in the scene. */
export function useAxisSync() {
  useEffect(() => {
    document.body.dataset.rotateAxis = useUi.getState().rotateAxis;
    const read = () => {
      const axis = document.body.dataset.moveAxis;
      if (axis === "x" || axis === "y" || axis === "z" || axis === "free") {
        if (axis !== useUi.getState().moveAxis) useUi.setState({ moveAxis: axis });
      }
    };
    read();
    const observer = new MutationObserver(read);
    observer.observe(document.body, { attributes: true, attributeFilter: ["data-move-axis"] });
    return () => observer.disconnect();
  }, []);
}
