import type { Diagnostic } from "../domain/simulation";
import type { ComponentEntity, Status, Vec3 } from "../domain/types";
import { useStore } from "../state/stores";
import { useUi } from "./uiStore";

export const STATUS_LABEL: Record<Status, string> = {
  normal: "Normal",
  warning: "Near limit",
  failed: "Failed",
  repaired: "Repaired",
};

/** The service names these fields in snake_case, and its result reaches the store unconverted. */
export function readDiagnosis(diagnostic: Diagnostic) {
  const raw = diagnostic as Partial<Diagnostic> & {
    root_cause?: ComponentEntity | null;
    secondary_effects?: ComponentEntity[];
  };
  return {
    rootCause: raw.rootCause ?? raw.root_cause ?? null,
    affected: raw.secondaryEffects ?? raw.secondary_effects ?? [],
  };
}

export const stateLabel = (part: ComponentEntity) => part.burst ? "Burst" : STATUS_LABEL[part.status];

export const canToggle = (part: ComponentEntity) => part.type === "valve" || part.type === "tap";

export const frameScene = () => window.dispatchEvent(new CustomEvent("pipelab:frame-scene"));

/** Drop a part at a screen position. The scene turns that into a position in the network. */
export const dropPart = (type: string, clientX: number, clientY: number) =>
  window.dispatchEvent(new CustomEvent("pipelab:drop-component", { detail: { type, clientX, clientY } }));

export function askToDelete(part: ComponentEntity) {
  useUi.getState().confirm({
    title: `Delete ${part.name}?`,
    body: "The part and its connections are removed for everyone using this project. This can't be undone.",
    action: "Delete part",
    onConfirm: () => {
      useStore.getState().remove(part.id);
      useUi.getState().notify(`${part.name} deleted`);
    },
  });
}

export async function resetProject() {
  await useStore.getState().reset();
  const { apiStatus } = useStore.getState();
  useUi.getState().notify(apiStatus === "error" ? "Couldn't reset the project" : "Starter network restored");
  if (apiStatus !== "error") frameScene();
}

export function askToReset() {
  useUi.getState().confirm({
    title: "Reset the whole project?",
    body: "Every part and connection is replaced with the starter network, for everyone using this project. This can't be undone.",
    action: "Reset project",
    onConfirm: () => void resetProject(),
  });
}

export function askToReplace(part: ComponentEntity) {
  if (part.burst) {
    const { pressure, replace } = useStore.getState();
    const done = () => useUi.getState().notify(`${part.name} replaced`);
    if (part.pressure <= part.maxPressure) return void replace(part.id).then(done);
    // The same part would burst again at once.
    const safe = Math.floor(part.maxPressure * .75 / 5) * 5;
    return useUi.getState().confirm({
      title: `Replace ${part.name}?`,
      body: `A new one would burst again at ${pressure} PSI, so the source pressure is lowered to ${safe} PSI as well. To keep the pressure, pick a stronger material for this part instead.`,
      action: "Replace and lower pressure",
      onConfirm: () => void replace(part.id, safe).then(done),
    });
  }
  useUi.getState().confirm({
    title: `Replace ${part.name}?`,
    body: "The failed part is removed, then you place a new one at the open pipe end.",
    action: "Replace part",
    onConfirm: () => {
      const store = useStore.getState();
      const asset = store.customAssets.find((a) => a.id === part.customAssetId);
      store.remove(part.id);
      if (part.type === "custom" && asset) store.selectCustomAsset(asset);
      else store.setPlacing(part.type);
    },
  });
}

export async function toggleSimulation() {
  const store = useStore.getState();
  if (store.running) {
    store.stopSimulation();
    useUi.getState().notify("Simulation stopped");
    return;
  }
  await store.runSimulation();
  const running = useStore.getState().running;
  if (running) useUi.getState().setSheet("simulate");
  useUi.getState().notify(running ? "Simulation running" : "The simulation couldn't start. Check the connection.", running ? 1800 : 4000);
}

/** Turn the part being placed, or the selected part, by a quarter turn. */
export function turn(direction: 1 | -1) {
  const store = useStore.getState();
  const index = { x: 0, y: 1, z: 2 }[useUi.getState().rotateAxis];
  const part = store.components.find((c) => c.id === store.selected);
  const rotated = (from: Vec3) => {
    const next: Vec3 = [...from];
    next[index] += direction * Math.PI / 2;
    return next;
  };
  if (store.placing) store.setPlacementRotation3(rotated(store.placementRotation3));
  else if (part) store.setRotation3(part.id, rotated(part.rotation3 ?? [0, part.rotation, 0]));
}
