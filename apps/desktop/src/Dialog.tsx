import {
  useEffect,
  useRef,
  useState,
  type FormEvent,
  type KeyboardEvent as ReactKeyboardEvent,
  type ReactNode,
} from "react";
import { createPortal } from "react-dom";

// Only the front-most dialog reacts to Escape.
const openDialogs: symbol[] = [];

function useDialogLayer(onClose: () => void) {
  const latest = useRef(onClose);
  latest.current = onClose;
  // Read while rendering: by the time effects run, an autofocused field already has the focus.
  const [before] = useState(() => document.activeElement as HTMLElement | null);
  useEffect(() => {
    const id = Symbol("dialog");
    openDialogs.push(id);
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape" || e.isComposing || openDialogs.at(-1) !== id) return;
      e.preventDefault();
      e.stopPropagation();
      latest.current();
    };
    window.addEventListener("keydown", onKey, true);
    return () => {
      window.removeEventListener("keydown", onKey, true);
      openDialogs.splice(openDialogs.indexOf(id), 1);
      // Leave the focus alone when closing already moved it, e.g. into a new project's composer.
      if (before?.isConnected && document.activeElement === document.body) before.focus();
    };
  }, [before]);
}

export const isDialogOpen = () => openDialogs.length > 0;

function trapTab(e: ReactKeyboardEvent<HTMLElement>) {
  if (e.key !== "Tab") return;
  const items = e.currentTarget.querySelectorAll<HTMLElement>(
    "button:not(:disabled), input:not(:disabled), textarea, select, a[href]",
  );
  if (!items.length) return;
  const first = items[0];
  const last = items[items.length - 1];
  const at = document.activeElement;
  if (e.shiftKey ? at === first || at === e.currentTarget : at === last) {
    e.preventDefault();
    (e.shiftKey ? last : first).focus();
  }
}

interface DialogProps {
  title: ReactNode;
  wide?: boolean;
  /** Text of the main button. Leave out for a dialog that only closes. */
  confirmLabel?: string;
  confirmDisabled?: boolean;
  danger?: boolean;
  closeLabel?: string;
  /** Extra button rendered on the left of the footer (e.g. "Remove lock"). */
  extraAction?: ReactNode;
  /** Return false to keep the dialog (and what was typed) open after a failure. */
  onConfirm?: () => Promise<boolean | void> | boolean | void;
  onClose: () => void;
  children?: ReactNode;
}

/** The one modal used across the app: Escape, click-away, focus and double-submit handled here. */
export function Dialog({
  title,
  wide,
  confirmLabel,
  confirmDisabled,
  danger,
  closeLabel = "Cancel",
  extraAction,
  onConfirm,
  onClose,
  children,
}: DialogProps) {
  const [busy, setBusy] = useState(false);
  const formRef = useRef<HTMLFormElement | null>(null);
  const pressedOutside = useRef(false);
  useDialogLayer(onClose);

  useEffect(() => {
    const form = formRef.current;
    if (form && !form.contains(document.activeElement)) form.focus();
  }, []);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!onConfirm || busy || confirmDisabled) return;
    setBusy(true);
    try {
      if ((await onConfirm()) !== false) onClose();
    } finally {
      setBusy(false);
    }
  };

  return createPortal(
    <div
      className="quanta-modal-scrim"
      // A text selection that ends outside the dialog must not close it.
      onPointerDown={(e) => {
        pressedOutside.current = e.target === e.currentTarget;
      }}
      onClick={(e) => {
        if (e.target === e.currentTarget && pressedOutside.current) onClose();
      }}
    >
      <form
        ref={formRef}
        className={"quanta-modal" + (wide ? " wide" : "")}
        role="dialog"
        aria-modal="true"
        aria-label={typeof title === "string" ? title : undefined}
        tabIndex={-1}
        onSubmit={(e) => void submit(e)}
        onKeyDown={(e) => {
          trapTab(e);
          if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
            e.preventDefault();
            formRef.current?.requestSubmit();
          }
        }}
      >
        <h3>{title}</h3>
        {children}
        <div className="quanta-modal-actions">
          {extraAction && <div className="quanta-modal-extra">{extraAction}</div>}
          <button type="button" className="btn-ghost" onClick={onClose}>
            {closeLabel}
          </button>
          {confirmLabel && (
            <button
              type="submit"
              className={danger ? "btn-danger" : "btn-primary"}
              disabled={busy || confirmDisabled}
            >
              {confirmLabel}
            </button>
          )}
        </div>
      </form>
    </div>,
    document.body,
  );
}

export function PhotoViewer({
  url,
  name,
  onClose,
}: {
  url: string;
  name: string;
  onClose: () => void;
}) {
  useDialogLayer(onClose);
  return createPortal(
    <div
      className="photo-viewer-scrim"
      role="dialog"
      aria-modal="true"
      aria-label={name}
      onClick={onClose}
    >
      <div className="photo-viewer-frame" onClick={(e) => e.stopPropagation()}>
        <img src={url} alt={name} />
        <div className="photo-viewer-caption">{name}</div>
      </div>
    </div>,
    document.body,
  );
}

/** Closes an open menu on Escape or a press anywhere outside it (its trigger toggles it itself). */
export function useMenuDismiss(open: boolean, onClose: () => void) {
  const latest = useRef(onClose);
  latest.current = onClose;
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => {
      if ((e.target as Element | null)?.closest?.("[data-menu]")) return;
      latest.current();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      latest.current();
    };
    window.addEventListener("pointerdown", onDown, true);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("pointerdown", onDown, true);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);
}
