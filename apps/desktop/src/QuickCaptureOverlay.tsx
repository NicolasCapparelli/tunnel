import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  Check,
  CornerDownRight,
  ExternalLink,
  Folder,
  FolderPlus,
  Hash,
  Monitor,
  Paperclip,
  Plus,
  Sparkles,
  Tag,
  X,
} from "lucide-react";
import {
  detectActiveTrigger,
  findContextProjectForSection,
  getAutocompleteOptions,
  resolveComposerSegments,
  type AutocompleteOption,
  type ComposerSegment,
  type ResolvedQuantaPlan,
  type RoutingCatalog,
  type RoutingPill,
} from "@quanta/shared/routing";
import { handleListEnter, handleListIndent } from "@quanta/shared/list-editing";
import type { DraftAttachment } from "./PrismComposer";
import "./extras.css";

export interface QuickCaptureOverlayProps {
  open: boolean;
  onClose: () => void;
  catalog: RoutingCatalog;
  attachments: DraftAttachment[];
  busy: boolean;
  onPickAttachments: () => void;
  onPasteImage?: (file: File) => void;
  onRemoveAttachment: (index: number) => void;
  onSubmit: (plan: ResolvedQuantaPlan) => Promise<void>;
  onOpenFullApp?: () => void;
}

let quickPillSeq = 1;

export default function QuickCaptureOverlay({
  open,
  onClose,
  catalog,
  attachments,
  busy,
  onPickAttachments,
  onPasteImage,
  onRemoveAttachment,
  onSubmit,
  onOpenFullApp,
}: QuickCaptureOverlayProps) {
  const [text, setText] = useState("");
  const [cursor, setCursor] = useState(0);
  const [pills, setPills] = useState<RoutingPill[]>([]);
  const [acIndex, setAcIndex] = useState(0);
  const [acDismissedKey, setAcDismissedKey] = useState<string | null>(null);
  const [justCaptured, setJustCaptured] = useState(false);
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setJustCaptured(false);
    setAcDismissedKey(null);
    const frame = requestAnimationFrame(() => textareaRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const rawTrigger = useMemo(
    () => detectActiveTrigger(text, cursor),
    [text, cursor],
  );

  const triggerKey = rawTrigger
    ? `${rawTrigger.sigil}:${rawTrigger.start}:${rawTrigger.query}`
    : null;
  const trigger =
    rawTrigger && triggerKey !== acDismissedKey ? rawTrigger : null;

  const contextProject = useMemo(() => {
    if (trigger?.sigil !== "/" && trigger?.sigil !== "#") {
      return null;
    }
    return findContextProjectForSection(pills, pills);
  }, [trigger, pills]);

  const options = useMemo(
    () => (trigger ? getAutocompleteOptions(trigger, catalog, contextProject) : []),
    [trigger, catalog, contextProject],
  );

  useEffect(() => {
    setAcIndex(0);
  }, [trigger?.sigil, trigger?.query, options.length]);

  const resolvedPlan = useMemo<ResolvedQuantaPlan>(() => {
    const segments: ComposerSegment[] = pills.map((pill) => ({
      kind: "pill",
      pill,
    }));
    if (text) {
      segments.push({ kind: "text", text });
    }
    return resolveComposerSegments(segments, catalog);
  }, [text, pills, catalog]);

  const hasContent = Boolean(
    resolvedPlan.cleanText.trim() || attachments.length > 0,
  );

  const projectNamesById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of catalog.projects) m.set(p.id, p.name);
    return m;
  }, [catalog.projects]);

  const insertOption = (opt: AutocompleteOption) => {
    if (!trigger) return;
    const pill: RoutingPill = {
      id: `qpill-${quickPillSeq++}`,
      ...opt.pill,
    };
    const before = text.slice(0, trigger.start);
    const after = text.slice(trigger.end).replace(/^ +/, "");
    const nextText =
      before && after && !/\s$/.test(before)
        ? `${before} ${after}`
        : `${before}${after}`;
    const nextPos = before.length;
    setPills((prev) => [...prev, pill]);
    setText(nextText);
    setCursor(nextPos);
    setAcDismissedKey(null);
    requestAnimationFrame(() => {
      textareaRef.current?.focus();
      textareaRef.current?.setSelectionRange(nextPos, nextPos);
    });
  };

  const handleSubmit = async () => {
    if (busy || !hasContent) return;
    await onSubmit(resolvedPlan);
    setText("");
    setCursor(0);
    setPills([]);
    setAcDismissedKey(null);
    setJustCaptured(true);
    window.setTimeout(() => {
      setJustCaptured(false);
      onClose();
    }, 420);
  };

  if (!open) return null;

  return (
    <div
      className="quick-capture-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Quanta Quick Capture"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="quick-capture-modal">
        <div className="quick-capture-header">
          <span className="quick-capture-brand">
            <Sparkles size={14} />
            <span>Quick Capture</span>
          </span>
          <div className="quick-capture-header-actions">
            {onOpenFullApp && (
              <button
                type="button"
                className="quick-capture-open-btn"
                onClick={() => {
                  onOpenFullApp();
                  onClose();
                }}
              >
                <ExternalLink size={13} />
                <span>Open App</span>
              </button>
            )}
            <button
              type="button"
              className="quick-capture-close-btn"
              onClick={onClose}
              aria-label="Dismiss quick capture"
            >
              <X size={15} />
            </button>
          </div>
        </div>

        {pills.length > 0 && (
          <div className="quick-capture-pills">
            {pills.map((pill) => (
              <span
                key={pill.id}
                className={`quick-capture-pill${
                  pill.sigil === "&"
                    ? " kind"
                    : pill.sigil === "@" && !pill.isSingularity
                      ? " project"
                      : ""
                }`}
                title={pill.fullPath}
              >
                <span>{pill.tokenText}</span>
                <button
                  type="button"
                  aria-label={`Remove ${pill.tokenText}`}
                  onClick={() =>
                    setPills((prev) => prev.filter((p) => p.id !== pill.id))
                  }
                >
                  <X size={12} />
                </button>
              </span>
            ))}
          </div>
        )}

        <div className="quick-capture-editor-wrap">
          <textarea
            ref={textareaRef}
            className="quick-capture-textarea"
            value={text}
            placeholder="Capture a thought, task, or link… use @project, /section, >device, or &type"
            onChange={(e) => {
              setText(e.target.value);
              setCursor(e.target.selectionStart ?? e.target.value.length);
              setAcDismissedKey(null);
            }}
            onClick={(e) =>
              setCursor(e.currentTarget.selectionStart ?? text.length)
            }
            onKeyUp={(e) =>
              setCursor(e.currentTarget.selectionStart ?? text.length)
            }
            onPaste={(e) => {
              if (!onPasteImage) return;
              const items = Array.from(e.clipboardData?.items ?? []);
              for (const item of items) {
                if (item.type.startsWith("image/")) {
                  const file = item.getAsFile();
                  if (file) {
                    e.preventDefault();
                    onPasteImage(file);
                    return;
                  }
                }
              }
            }}
            onKeyDown={(e) => {
              const el = e.currentTarget;
              const selStart = el.selectionStart ?? 0;
              const selEnd = el.selectionEnd ?? selStart;

              // Autocomplete keyboard navigation
              if (trigger && options.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setAcIndex((i) => (i + 1) % options.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setAcIndex((i) => (i - 1 + options.length) % options.length);
                  return;
                }
                if (e.key === "Enter" || e.key === "Tab") {
                  e.preventDefault();
                  const opt = options[acIndex] ?? options[0];
                  if (opt) insertOption(opt);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  setAcDismissedKey(triggerKey);
                  return;
                }
              }

              if (e.key === "Escape") {
                e.preventDefault();
                onClose();
                return;
              }

              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                void handleSubmit();
                return;
              }

              // Automatic Markdown bullet / task / numbered list continuation
              if (e.key === "Enter" && !e.shiftKey && !e.metaKey && !e.ctrlKey) {
                const res = handleListEnter(text, selStart, selEnd);
                if (res) {
                  e.preventDefault();
                  setText(res.text);
                  setCursor(res.cursor);
                  requestAnimationFrame(() => {
                    el.setSelectionRange(res.cursor, res.cursor);
                  });
                  return;
                }
              }

              // Tab / Shift-Tab list indentation
              if (e.key === "Tab") {
                const res = handleListIndent(
                  text,
                  selStart,
                  selEnd,
                  e.shiftKey ? "outdent" : "indent",
                );
                if (res) {
                  e.preventDefault();
                  setText(res.text);
                  setCursor(res.cursorEnd);
                  requestAnimationFrame(() => {
                    el.setSelectionRange(res.cursorStart, res.cursorEnd);
                  });
                }
              }
            }}
          />

          {trigger && options.length > 0 && (
            <div
              className="quick-capture-ac"
              role="listbox"
              aria-label="Routing suggestions"
            >
              <div className="quick-capture-ac-header">
                {trigger.sigil === "@" && "Projects & subprojects"}
                {(trigger.sigil === "/" || trigger.sigil === "#") &&
                  (contextProject
                    ? `Sections in ${contextProject.displayLabel}`
                    : "Project sections")}
                {trigger.sigil === ">" && "Paired devices"}
                {trigger.sigil === "&" && "Quanta types & modifiers"}
              </div>
              {options.map((opt, idx) => (
                <button
                  key={opt.id}
                  type="button"
                  role="option"
                  aria-selected={idx === acIndex}
                  className={`quick-capture-ac-item${idx === acIndex ? " active" : ""}`}
                  onMouseDown={(e) => {
                    e.preventDefault();
                    insertOption(opt);
                  }}
                  onMouseEnter={() => setAcIndex(idx)}
                >
                  {opt.kind === "project" &&
                    (opt.isSubproject ? (
                      <CornerDownRight size={14} />
                    ) : (
                      <Folder size={14} />
                    ))}
                  {opt.kind === "singularity" && <Sparkles size={14} />}
                  {opt.kind === "create-project" && <FolderPlus size={14} />}
                  {opt.kind === "section" && <Hash size={14} />}
                  {opt.kind === "create-section" && <Plus size={14} />}
                  {opt.kind === "device" && <Monitor size={14} />}
                  {opt.kind === "quanta-type" && <Tag size={14} />}
                  <span>
                    {opt.kind === "create-project"
                      ? `Create "${opt.name}"`
                      : opt.kind === "create-section"
                        ? `Create /${opt.name}`
                        : opt.kind === "device"
                          ? opt.savePathAlias
                            ? `${opt.deviceName}/${opt.savePathAlias}`
                            : opt.deviceName
                          : opt.kind === "quanta-type"
                            ? opt.pill.tokenText
                            : opt.name}
                  </span>
                  {(opt.kind === "project" ||
                    opt.kind === "create-project" ||
                    opt.kind === "singularity") && (
                    <span className="quick-capture-ac-sub">{opt.fullPath}</span>
                  )}
                  {opt.kind === "quanta-type" && (
                    <span className="quick-capture-ac-sub">
                      {opt.description}
                    </span>
                  )}
                </button>
              ))}
            </div>
          )}
        </div>

        {attachments.length > 0 && (
          <div className="quick-capture-attachments">
            {attachments.map((att, idx) => (
              <div key={`${att.name}-${idx}`} className="quick-capture-att-chip">
                {att.preview ? (
                  <img
                    src={att.preview}
                    alt={att.name}
                    className="quick-capture-att-thumb"
                  />
                ) : (
                  <Paperclip size={13} />
                )}
                <span className="quick-capture-att-name">{att.name}</span>
                <button
                  type="button"
                  aria-label={`Remove ${att.name}`}
                  onClick={() => onRemoveAttachment(idx)}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="quick-capture-footer">
          <div className="quick-capture-tools">
            <button
              type="button"
              className="quick-capture-tool-btn"
              onClick={onPickAttachments}
            >
              <Paperclip size={15} />
              <span>Attach</span>
            </button>
            <span className="cmd-palette-kbd">Esc dismiss</span>
          </div>

          <div className="quick-capture-right">
            <span className="quick-capture-dest">
              {resolvedPlan.kind !== "note" ? `&${resolvedPlan.kind} · ` : ""}
              {resolvedPlan.pinned ? "pinned · " : ""}
              {resolvedPlan.routes.length > 0
                ? resolvedPlan.routes
                    .map(
                      (r) =>
                        `@${r.projectId ? projectNamesById.get(r.projectId) ?? "Project" : r.createProject?.name ?? "New"}${r.sectionName ? ` /${r.sectionName}` : ""}`,
                    )
                    .join(", ")
                : resolvedPlan.devices.length > 0
                  ? resolvedPlan.devices.map((d) => `>${d.deviceName}`).join(", ")
                  : "Singularity"}
            </span>
            <button
              type="button"
              className="quick-capture-submit"
              disabled={busy || !hasContent}
              onClick={() => void handleSubmit()}
              title="Capture (⌘↵)"
            >
              <ArrowUp size={15} />
              <span>{busy ? "Saving…" : "Capture ⌘↵"}</span>
            </button>
          </div>
        </div>

        {justCaptured && (
          <div className="quick-capture-toast" role="status" aria-live="polite">
            <Check size={18} />
            <span>Captured to Quanta</span>
          </div>
        )}
      </div>
    </div>
  );
}
