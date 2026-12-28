import { useEffect, useId, useRef, useState } from "react";
import type { KeyboardEvent, ReactNode } from "react";
import { X } from "lucide-react";

/** Arrow keys move between options. They are kept from the scene, which uses them to nudge parts. */
function moveFocus(event: KeyboardEvent<HTMLElement>, selector: string) {
  const step = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1 }[event.key];
  if (!step) return;
  event.preventDefault();
  event.stopPropagation();
  const items = [...event.currentTarget.querySelectorAll<HTMLButtonElement>(selector)];
  const index = items.indexOf(document.activeElement as HTMLButtonElement);
  const next = items[(index + step + items.length) % items.length];
  next?.focus();
  next?.click();
}

export interface Choice<T extends string> {
  value: T;
  label: ReactNode;
  /** Spoken name, when the label is a symbol or a letter. */
  name?: string;
  title?: string;
}

/** One choice out of a few, with radio-group keyboard behaviour. */
export function Choices<T extends string>({ label, value, options, onChange, className = "segmented" }: {
  label: string;
  value: T;
  options: Choice<T>[];
  onChange: (value: T) => void;
  className?: string;
}) {
  const known = options.some((o) => o.value === value);
  return (
    <div className={className} role="radiogroup" aria-label={label} onKeyDown={(e) => moveFocus(e, "[role=radio]")}>
      {options.map((option, i) => (
        <button
          key={option.value}
          type="button"
          role="radio"
          aria-checked={option.value === value}
          aria-label={option.name}
          title={option.title}
          tabIndex={option.value === value || (!known && i === 0) ? 0 : -1}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

export function Tabs<T extends string>({ label, value, options, onChange, panelId, className = "tabs" }: {
  label: string;
  value: T;
  options: { value: T; label: ReactNode }[];
  onChange: (value: T) => void;
  panelId: (value: T) => string;
  className?: string;
}) {
  return (
    <div className={className} role="tablist" aria-label={label} onKeyDown={(e) => moveFocus(e, "[role=tab]")}>
      {options.map((option) => (
        <button
          key={option.value}
          type="button"
          role="tab"
          id={`${panelId(option.value)}-tab`}
          aria-selected={option.value === value}
          aria-controls={panelId(option.value)}
          tabIndex={option.value === value ? 0 : -1}
          onClick={() => onChange(option.value)}
        >
          {option.label}
        </button>
      ))}
    </div>
  );
}

/**
 * Number entry that saves on Enter, on leaving the field, or on a spinner step, so half-typed
 * values never reach the shared project.
 */
export function NumberField({ label, value, onCommit, step = 1, min, max, id }: {
  label: string;
  value: number;
  onCommit: (value: number) => void;
  step?: number;
  min?: number;
  max?: number;
  id?: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const cancelled = useRef(false);
  const commit = (text: string | null) => {
    setDraft(null);
    if (text === null || text.trim() === "" || cancelled.current) return;
    const parsed = Number(text);
    if (!Number.isFinite(parsed)) return;
    const next = Math.min(max ?? Infinity, Math.max(min ?? -Infinity, parsed));
    if (next !== value) onCommit(next);
  };
  return (
    <input
      id={id}
      className="input"
      type="number"
      inputMode="decimal"
      aria-label={label}
      step={step}
      min={min}
      max={max}
      value={draft ?? String(value)}
      onFocus={() => { cancelled.current = false; }}
      onChange={(e) => {
        // Typing carries an inputType; the spinner and the arrow keys do not.
        if ((e.nativeEvent as InputEvent).inputType) setDraft(e.target.value);
        else commit(e.target.value);
      }}
      onKeyDown={(e) => {
        if (e.key === "Enter") commit(draft);
        if (e.key === "Escape" && draft !== null) {
          e.stopPropagation();
          setDraft(null);
        }
      }}
      onBlur={() => commit(draft)}
    />
  );
}

/** Button with a small dialog attached. Closes on Escape, on an outside click, and gives focus back. */
export function Popover({ label, icon, title, children }: {
  label: string;
  icon: ReactNode;
  title: string;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    anchor.current?.querySelector<HTMLElement>("[role=dialog]")?.focus();
    const outside = (event: PointerEvent) => {
      if (!anchor.current?.contains(event.target as Node)) setOpen(false);
    };
    window.addEventListener("pointerdown", outside, true);
    return () => window.removeEventListener("pointerdown", outside, true);
  }, [open]);
  const close = () => {
    setOpen(false);
    trigger.current?.focus();
  };
  return (
    <div
      className="popover-anchor"
      ref={anchor}
      onKeyDown={(e) => {
        if (open && e.key === "Escape") {
          e.stopPropagation();
          close();
        }
      }}
    >
      <button
        ref={trigger}
        type="button"
        className="btn quiet icon"
        aria-label={label}
        title={label}
        aria-expanded={open}
        aria-controls={open ? id : undefined}
        onClick={() => setOpen(!open)}
      >
        {icon}
      </button>
      {open && (
        <div className="popover" id={id} role="dialog" aria-label={title} tabIndex={-1}>
          <div className="popover-head">
            <h2>{title}</h2>
            <button type="button" className="btn quiet icon" aria-label="Close" onClick={close}>
              <X size={16} />
            </button>
          </div>
          {children}
        </div>
      )}
    </div>
  );
}
