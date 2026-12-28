import { useEffect, useId, useRef, useState } from "react";
import type { FormEvent, ReactNode } from "react";
import { MATERIALS } from "../domain/materials";
import type { CustomAsset } from "../domain/types";
import { useStore } from "../state/stores";
import { useUi } from "./uiStore";

/** Native modal dialog: the browser traps focus, handles Escape and restores focus afterwards. */
function Modal({ title, onClose, children, alert }: {
  title: string;
  onClose: () => void;
  children: ReactNode;
  alert?: boolean;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  useEffect(() => {
    const dialog = ref.current;
    if (dialog && !dialog.open) dialog.showModal();
    return () => dialog?.close();
  }, []);
  return (
    <dialog
      ref={ref}
      className="modal"
      role={alert ? "alertdialog" : undefined}
      aria-labelledby={titleId}
      onCancel={(e) => {
        e.preventDefault();
        onClose();
      }}
      // The scene listens for single-letter shortcuts on window.
      onKeyDown={(e) => e.stopPropagation()}
      onPointerDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="modal-body">
        <h2 id={titleId}>{title}</h2>
        {children}
      </div>
    </dialog>
  );
}

export function ConfirmDialog() {
  const confirmation = useUi((s) => s.confirmation);
  const confirm = useUi((s) => s.confirm);
  if (!confirmation) return null;
  return (
    <Modal alert title={confirmation.title} onClose={() => confirm(null)}>
      <p>{confirmation.body}</p>
      <div className="modal-actions">
        <button type="button" className="btn" autoFocus onClick={() => confirm(null)}>Cancel</button>
        <button
          type="button"
          className="btn danger"
          onClick={() => {
            confirm(null);
            confirmation.onConfirm();
          }}
        >
          {confirmation.action}
        </button>
      </div>
    </Modal>
  );
}

async function readModel(file: File): Promise<Pick<CustomAsset, "format" | "fileName" | "dataUrl">> {
  const format = file.name.split(".").pop()?.toLowerCase();
  if (format !== "glb" && format !== "obj" && format !== "fbx") {
    throw new Error("Choose a GLB, OBJ or FBX file.");
  }
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result));
    reader.onerror = () => reject(new Error("That file couldn't be read. Try choosing it again."));
    reader.readAsDataURL(file);
  });
  return { format, dataUrl, fileName: file.name };
}

export function CustomPartDialog() {
  const open = useUi((s) => s.customPartOpen);
  return open ? <CustomPartForm /> : null;
}

function CustomPartForm() {
  const setOpen = useUi((s) => s.setCustomPartOpen);
  const [file, setFile] = useState<File | null>(null);
  const [error, setError] = useState("");
  const [saving, setSaving] = useState(false);

  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    const name = String(form.get("name")).trim();
    if (!name) {
      setError("Give the part a name.");
      return;
    }
    setSaving(true);
    setError("");
    try {
      const model = file ? await readModel(file) : {};
      await useStore.getState().addCustomAsset({
        name,
        material: String(form.get("material")),
        maxPressure: Math.max(1, Number(form.get("pressure")) || 100),
        ageDays: Math.max(0, Number(form.get("age")) || 0),
        description: String(form.get("description")).trim() || "Your own part",
        ...model,
      });
      const created = useStore.getState().customAssets.slice(-1)[0];
      if (created) useStore.getState().selectCustomAsset(created);
      setOpen(false);
      useUi.getState().notify("Part saved. Click in the scene to place it.", 3500);
    } catch (reason) {
      setError(reason instanceof Error && reason.name === "Error"
        ? reason.message
        : "This browser couldn't store the part. It may be out of space.");
      setSaving(false);
    }
  };

  return (
    <Modal title="Create your own part" onClose={() => setOpen(false)}>
      <form className="form" onSubmit={save} noValidate>
        <label>
          Name
          <input className="input" name="name" autoFocus autoComplete="off" />
        </label>
        <label>
          Description (optional)
          <textarea className="input" name="description" rows={2} placeholder="What does this part do?" />
        </label>
        <label>
          3D model (optional)
          <input
            className="input file"
            type="file"
            accept=".glb,.obj,.fbx"
            onChange={(e) => setFile(e.currentTarget.files?.[0] ?? null)}
          />
          <small>GLB, OBJ or FBX. Without a file, the part is shown as a plain box.</small>
        </label>
        <div className="form-row">
          <label>
            Pressure limit (PSI)
            <input className="input" name="pressure" type="number" min="1" defaultValue={100} />
          </label>
          <label>
            Age (days)
            <input className="input" name="age" type="number" min="0" defaultValue={0} />
          </label>
        </div>
        <label>
          Material
          <select className="input" name="material" defaultValue="Steel">
            {MATERIALS.map((m) => <option key={m.name}>{m.name}</option>)}
          </select>
        </label>
        <p className="note">Custom parts are stored in this browser only. Other people see a plain box.</p>
        {error && <p className="form-error" role="alert">{error}</p>}
        <div className="modal-actions">
          <button type="button" className="btn" onClick={() => setOpen(false)}>Cancel</button>
          <button type="submit" className="btn primary" disabled={saving}>{saving ? "Saving…" : "Save part"}</button>
        </div>
      </form>
    </Modal>
  );
}
