import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowUp,
  CheckSquare,
  ClipboardPaste,
  Code2,
  CornerDownRight,
  Flame,
  Folder,
  FolderPlus,
  HelpCircle,
  Lightbulb,
  Link2,
  Monitor,
  Paperclip,
  Pin,
  Plus,
  Scale,
  Slash,
  Sparkles,
  X,
} from "lucide-react";
import {
  detectActiveTrigger,
  findContextProjectForSection,
  getAutocompleteOptions,
  resolveComposerSegments,
  type ActiveTrigger,
  type AutocompleteOption,
  type ComposerSegment,
  type DefaultProjectTarget,
  type ResolvedQuantaPlan,
  type RoutingCatalog,
  type RoutingPill,
} from "@quanta/shared/routing";

import type { DraftAttachment } from "./attachments";
import { bridge } from "./bridge";

export type { DraftAttachment } from "./attachments";

export interface PrismComposerProps {
  catalog: RoutingCatalog;
  attachments: DraftAttachment[];
  busy: boolean;
  defaultTarget?: (DefaultProjectTarget & { projectName: string }) | null;
  compact?: boolean;
  /** The surface's draft. Read once: remount with a new key to load another one. */
  initialSegments?: readonly ComposerSegment[];
  recentTargets?: ReadonlyArray<Omit<RoutingPill, "id">>;
  onDraftChange?: (segments: ComposerSegment[]) => void;
  onTypingPulse?: (dir: 1 | -1) => void;
  onPickAttachments: () => void;
  onAddFiles: (files: File[]) => void;
  onRemoveAttachment: (index: number) => void;
  onArrowUpEmpty?: () => void;
  /** `implied` is true when the quanta simply goes where the composer already points. */
  onSubmit: (plan: ResolvedQuantaPlan, implied: boolean) => Promise<void>;
  onNotify: (message: string) => void;
}

let pillSeq = 1;

function extractSegmentsFromEditor(
  root: HTMLElement,
  pillMap: Map<string, RoutingPill>,
  partial = false,
): ComposerSegment[] {
  const segments: ComposerSegment[] = [];
  const pushText = (t: string) => {
    if (!t) return;
    const last = segments[segments.length - 1];
    if (last && last.kind === "text") last.text += t;
    else segments.push({ kind: "text", text: t });
  };

  const walk = (node: Node) => {
    if (node.nodeType === Node.TEXT_NODE) {
      pushText((node.textContent ?? "").replace(/\u00a0/g, " "));
      return;
    }
    if (node.nodeType !== Node.ELEMENT_NODE) return;
    const el = node as HTMLElement;
    const pillId = el.dataset.pillId;
    if (pillId) {
      const pill = pillMap.get(pillId);
      if (pill) segments.push({ kind: "pill", pill });
      return;
    }
    if (el.tagName === "BR") {
      // A break that ends its line only holds the line open; counting it would double blank lines.
      if (partial || el.nextSibling) pushText("\n");
      return;
    }
    const isBlock =
      el !== root &&
      (el.tagName === "DIV" || el.tagName === "P") &&
      segments.length > 0;
    if (isBlock) pushText("\n");
    for (const child of Array.from(el.childNodes)) walk(child);
  };

  walk(root);
  return segments;
}

function getTextAndPillsBeforeCaret(
  root: HTMLElement,
  pillMap: Map<string, RoutingPill>,
): { textBefore: string; pillsBefore: RoutingPill[] } | null {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return null;
  const range = sel.getRangeAt(0);
  if (!root.contains(range.endContainer)) return null;

  const pre = document.createRange();
  pre.selectNodeContents(root);
  pre.setEnd(range.endContainer, range.endOffset);

  const frag = pre.cloneContents();
  const wrapper = document.createElement("div");
  wrapper.appendChild(frag);
  const segs = extractSegmentsFromEditor(wrapper, pillMap, true);
  const pillsBefore: RoutingPill[] = [];
  let textBefore = "";
  for (const s of segs) {
    if (s.kind === "pill") {
      pillsBefore.push(s.pill);
      textBefore += " ";
    } else {
      textBefore += s.text;
    }
  }
  return { textBefore, pillsBefore };
}

function focusEnd(root: HTMLElement) {
  root.focus();
  const range = document.createRange();
  range.selectNodeContents(root);
  range.collapse(false);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

const same = (a?: string, b?: string) => (a ?? "").toLowerCase() === (b ?? "").toLowerCase();

export default function PrismComposer({
  catalog,
  attachments,
  busy,
  defaultTarget = null,
  compact = false,
  initialSegments,
  recentTargets = [],
  onDraftChange,
  onTypingPulse,
  onPickAttachments,
  onAddFiles,
  onRemoveAttachment,
  onArrowUpEmpty,
  onSubmit,
  onNotify,
}: PrismComposerProps) {
  const editorRef = useRef<HTMLDivElement | null>(null);
  const pillMapRef = useRef<Map<string, RoutingPill>>(new Map());
  const prevContentLenRef = useRef(0);
  const [segments, setSegments] = useState<ComposerSegment[]>(
    () => (initialSegments ? [...initialSegments] : []),
  );
  const [trigger, setTrigger] = useState<ActiveTrigger | null>(null);
  const [contextProject, setContextProject] = useState<RoutingPill | null>(null);
  const [selectedIndex, setSelectedIndex] = useState(0);
  const [dropping, setDropping] = useState(false);
  const hydratedRef = useRef(false);
  // Escape hides suggestions for the token being typed, not just until the next key.
  const dismissedRef = useRef<string | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  const plan = useMemo(
    () => resolveComposerSegments(segments, catalog, defaultTarget),
    [segments, catalog, defaultTarget],
  );

  const options = useMemo(() => {
    if (!trigger) return [];
    return getAutocompleteOptions(trigger, catalog, contextProject);
  }, [trigger, catalog, contextProject]);

  useEffect(() => {
    setSelectedIndex(0);
  }, [trigger?.sigil, trigger?.query, options.length]);

  useEffect(() => {
    listRef.current?.children[selectedIndex]?.scrollIntoView({ block: "nearest" });
  }, [selectedIndex]);

  const syncFromDom = (emitSpin = false) => {
    const root = editorRef.current;
    if (!root) return;
    const nextSegments = extractSegmentsFromEditor(root, pillMapRef.current);
    setSegments(nextSegments);
    onDraftChange?.(nextSegments);

    if (emitSpin) {
      const nextLen = nextSegments.reduce(
        (acc, s) => acc + (s.kind === "text" ? s.text.length : s.pill.tokenText.length),
        0,
      );
      if (nextLen !== prevContentLenRef.current) {
        onTypingPulse?.(nextLen < prevContentLenRef.current ? -1 : 1);
        prevContentLenRef.current = nextLen;
      }
    }

    const caret = getTextAndPillsBeforeCaret(root, pillMapRef.current);
    if (!caret) {
      setTrigger(null);
      return;
    }
    let active = detectActiveTrigger(caret.textBefore, caret.textBefore.length);
    if (!active || dismissedRef.current !== `${active.sigil}${active.start}`) {
      dismissedRef.current = null;
    } else {
      active = null;
    }
    setTrigger(active);
    if (active?.sigil === "/" || active?.sigil === "#") {
      const allPills = nextSegments
        .filter((s): s is { kind: "pill"; pill: RoutingPill } => s.kind === "pill")
        .map((s) => s.pill);
      const found = findContextProjectForSection(caret.pillsBefore, allPills);
      setContextProject(
        found ??
          (defaultTarget
            ? {
                id: "ctx-default",
                sigil: "@",
                displayLabel: defaultTarget.projectName,
                tokenText: `@${defaultTarget.projectName}`,
                projectId: defaultTarget.projectId,
              }
            : null),
      );
    } else {
      setContextProject(null);
    }
  };

  const createPillElement = (pill: RoutingPill): HTMLSpanElement => {
    const span = document.createElement("span");
    span.contentEditable = "false";
    span.dataset.pillId = pill.id;
    const typeVariant =
      pill.sigil === "&"
        ? pill.pinQuanta
          ? "type-pin"
          : `type-${pill.quantaKind ?? "note"}`
        : pill.sigil === "@"
          ? pill.isSingularity
            ? "singularity"
            : "project"
          : pill.sigil === "/" || pill.sigil === "#"
            ? "section"
            : "device";
    span.className = `prism-pill prism-pill-${typeVariant}`;
    if (pill.fullPath && pill.isSubproject) {
      span.title = pill.fullPath;
      span.dataset.tooltip = pill.fullPath;
    }

    const badgeSpan = document.createElement("span");
    badgeSpan.className = "prism-pill-glyph";
    badgeSpan.setAttribute("aria-hidden", "true");
    if (pill.sigil === "@") {
      badgeSpan.textContent = pill.isSingularity ? "✦" : "◆";
    } else if (pill.sigil === "/" || pill.sigil === "#") {
      badgeSpan.textContent = "/";
    } else if (pill.sigil === ">") {
      badgeSpan.textContent = "›";
    } else {
      badgeSpan.textContent = pill.pinQuanta
        ? "★"
        : pill.quantaKind === "task"
          ? "☑"
          : pill.quantaKind === "ephemeral"
            ? "⧗"
            : "◈";
    }
    span.appendChild(badgeSpan);

    // Clean pill label without raw '@' / '&' sigil prefix
    const textSpan = document.createElement("span");
    textSpan.className = "prism-pill-label";
    textSpan.textContent = pill.displayLabel;
    span.appendChild(textSpan);

    const removeBtn = document.createElement("button");
    removeBtn.type = "button";
    removeBtn.className = "prism-pill-remove";
    removeBtn.setAttribute("aria-label", `Remove ${pill.displayLabel}`);
    removeBtn.textContent = "×";
    removeBtn.addEventListener("mousedown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      span.remove();
      pillMapRef.current.delete(pill.id);
      syncFromDom(true);
      editorRef.current?.focus();
    });
    span.appendChild(removeBtn);
    return span;
  };

  const insertDirectPill = (pillDraft: Omit<RoutingPill, "id">) => {
    const root = editorRef.current;
    if (!root) return;
    const pill: RoutingPill = {
      id: `pill-${pillSeq++}`,
      ...pillDraft,
    };
    pillMapRef.current.set(pill.id, pill);
    const pillEl = createPillElement(pill);
    const space = document.createTextNode(" ");
    root.appendChild(pillEl);
    root.appendChild(space);
    const sel = window.getSelection();
    if (sel) {
      const r = document.createRange();
      r.setStart(space, 1);
      r.collapse(true);
      sel.removeAllRanges();
      sel.addRange(r);
    }
    syncFromDom(true);
    root.focus();
  };

  // Restore persisted draft (text + inline pills) when remounting after visiting another tab
  useEffect(() => {
    if (hydratedRef.current) return;
    hydratedRef.current = true;
    const root = editorRef.current;
    if (!root) return;
    if (!initialSegments || initialSegments.length === 0) {
      focusEnd(root);
      return;
    }
    root.innerHTML = "";
    pillMapRef.current.clear();
    let totalLen = 0;
    for (const seg of initialSegments) {
      if (seg.kind === "pill") {
        pillMapRef.current.set(seg.pill.id, seg.pill);
        root.appendChild(createPillElement(seg.pill));
        totalLen += seg.pill.tokenText.length;
      } else if (seg.text) {
        root.appendChild(document.createTextNode(seg.text));
        totalLen += seg.text.length;
      }
    }
    prevContentLenRef.current = totalLen;
    setSegments([...initialSegments]);
    focusEnd(root);
  }, []);

  // The editor is locked while a quanta is being saved; hand the caret back if that failed.
  const wasBusy = useRef(busy);
  useEffect(() => {
    if (wasBusy.current && !busy && editorRef.current) focusEnd(editorRef.current);
    wasBusy.current = busy;
  }, [busy]);

  const insertOption = (option: AutocompleteOption) => {
    const root = editorRef.current;
    const sel = window.getSelection();
    if (!root || !sel || sel.rangeCount === 0 || !trigger) return;

    const pill: RoutingPill = {
      id: `pill-${pillSeq++}`,
      ...option.pill,
    };
    pillMapRef.current.set(pill.id, pill);

    const range = sel.getRangeAt(0);
    const deleteLen = trigger.end - trigger.start;
    if (
      range.endContainer.nodeType === Node.TEXT_NODE &&
      range.endOffset >= deleteLen
    ) {
      range.setStart(range.endContainer, range.endOffset - deleteLen);
      range.deleteContents();
    } else {
      // Fallback: walk backwards in text nodes if selection crossed a boundary.
      const textNode = range.endContainer;
      if (textNode.nodeType === Node.TEXT_NODE) {
        const val = textNode.textContent ?? "";
        const idx = val.lastIndexOf(trigger.sigil, range.endOffset);
        if (idx >= 0) {
          range.setStart(textNode, idx);
          range.deleteContents();
        }
      }
    }

    const pillEl = createPillElement(pill);
    const trailingSpace = document.createTextNode(" ");
    range.insertNode(trailingSpace);
    range.insertNode(pillEl);

    const nextRange = document.createRange();
    nextRange.setStart(trailingSpace, 1);
    nextRange.collapse(true);
    sel.removeAllRanges();
    sel.addRange(nextRange);

    const nextSegments = extractSegmentsFromEditor(root, pillMapRef.current);
    setSegments(nextSegments);
    onDraftChange?.(nextSegments);
    prevContentLenRef.current = nextSegments.reduce(
      (acc, s) => acc + (s.kind === "text" ? s.text.length : s.pill.tokenText.length),
      0,
    );
    onTypingPulse?.(1);
    setTrigger(null);
    setContextProject(null);
    root.focus();
  };

  const hasDraft = Boolean(plan.cleanText.trim() || attachments.length > 0);
  const onlyRoute =
    plan.routes.length === 1 && !plan.inSingularity && plan.devices.length === 0
      ? plan.routes[0]
      : null;
  const implied = defaultTarget
    ? onlyRoute?.projectId === defaultTarget.projectId &&
      (!onlyRoute.sectionName || same(onlyRoute.sectionName, defaultTarget.sectionName))
    : compact && plan.inSingularity && !plan.routes.length && !plan.devices.length;

  const handleSubmit = () => {
    if (busy || !hasDraft) return;
    setTrigger(null);
    void onSubmit(plan, implied);
  };

  const insertPlain = (text: string) => {
    const root = editorRef.current;
    if (!root || !text) return;
    const sel = window.getSelection();
    if (!sel?.rangeCount || !root.contains(sel.anchorNode)) focusEnd(root);
    document.execCommand("insertText", false, text.replace(/\r\n?/g, "\n"));
    syncFromDom(true);
  };

  const isEmpty =
    segments.length === 0 ||
    (segments.length === 1 && segments[0].kind === "text" && !segments[0].text.trim());

  const projectNamesById = useMemo(() => {
    const m = new Map<string, string>();
    for (const p of catalog.projects) m.set(p.id, p.name);
    return m;
  }, [catalog.projects]);

  const modifiers = [
    ...(plan.kind !== "note"
      ? [
          plan.kind === "ephemeral" && plan.ttlMs
            ? `temp ${Math.max(1, Math.round(plan.ttlMs / 60_000))}m`
            : plan.kind,
        ]
      : []),
    ...(plan.pinned ? ["pinned"] : []),
  ];

  const destinations = [
    ...plan.routes.map(
      (r) =>
        (r.projectId
          ? projectNamesById.get(r.projectId) ?? "Project"
          : r.createProject?.name ?? "Project") + (r.sectionName ? ` /${r.sectionName}` : ""),
    ),
    ...plan.devices.map(
      (d) => `>${d.deviceName}${d.savePathAlias ? `/${d.savePathAlias}` : ""}`,
    ),
    ...(plan.inSingularity ? ["Singularity"] : []),
  ];

  const summaryText = [
    modifiers.length ? modifiers.join(" · ") : "",
    !implied && destinations.length ? `to ${destinations.join(", ")}` : "",
  ]
    .filter(Boolean)
    .join(" · ");

  return (
    <div
      className={
        "prism-composer-wrap" + (compact ? " compact" : "") + (dropping ? " dropping" : "")
      }
      onDragOver={(e) => {
        if (!e.dataTransfer.types.includes("Files")) return;
        e.preventDefault();
        e.dataTransfer.dropEffect = "copy";
        setDropping(true);
      }}
      onDragLeave={(e) => {
        if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
      }}
      onDrop={(e) => {
        e.preventDefault();
        setDropping(false);
        const files = Array.from(e.dataTransfer.files);
        if (files.length) onAddFiles(files);
        else insertPlain(e.dataTransfer.getData("text/plain"));
      }}
    >
      {trigger && options.length > 0 && (
        <div className="prism-autocomplete" role="listbox" aria-label="Routing suggestions">
          <div className="prism-autocomplete-header">
            {trigger.sigil === "@" && "Projects & subprojects"}
            {(trigger.sigil === "/" || trigger.sigil === "#") &&
              (contextProject
                ? `Sections in ${contextProject.displayLabel}`
                : "Project sections")}
            {trigger.sigil === ">" && "Paired & remote devices"}
            {trigger.sigil === "&" && "Quanta types & modifiers"}
          </div>
          <div className="prism-autocomplete-list" ref={listRef}>
            {options.map((opt, idx) => (
              <button
                key={opt.id}
                type="button"
                role="option"
                aria-selected={idx === selectedIndex}
                className={"prism-ac-item" + (idx === selectedIndex ? " active" : "")}
                onMouseDown={(e) => {
                  e.preventDefault();
                  insertOption(opt);
                }}
                onMouseEnter={() => setSelectedIndex(idx)}
              >
                <span className="prism-ac-icon">
                  {opt.kind === "project" &&
                    (opt.isSubproject ? (
                      <CornerDownRight size={14} />
                    ) : (
                      <Folder size={14} />
                    ))}
                  {opt.kind === "singularity" && <Sparkles size={14} />}
                  {opt.kind === "create-project" && <FolderPlus size={14} />}
                  {opt.kind === "section" && <Slash size={13} />}
                  {opt.kind === "create-section" && <Plus size={14} />}
                  {opt.kind === "device" && <Monitor size={14} />}
                  {opt.kind === "quanta-type" &&
                    (opt.pinQuanta ? (
                      <Pin size={14} />
                    ) : opt.quantaKind === "task" ? (
                      <CheckSquare size={14} />
                    ) : opt.quantaKind === "ephemeral" ? (
                      <Flame size={14} />
                    ) : opt.quantaKind === "decision" ? (
                      <Scale size={14} />
                    ) : opt.quantaKind === "question" ? (
                      <HelpCircle size={14} />
                    ) : opt.quantaKind === "idea" ? (
                      <Lightbulb size={14} />
                    ) : opt.quantaKind === "snippet" ? (
                      <Code2 size={14} />
                    ) : (
                      <Link2 size={14} />
                    ))}
                </span>
                <span className="prism-ac-body">
                  <span className="prism-ac-name">
                    {opt.kind === "create-project"
                      ? `Create "${opt.name}"`
                      : opt.kind === "create-section"
                        ? `Create /${opt.name}`
                        : opt.kind === "device"
                          ? opt.savePathAlias
                            ? `${opt.deviceName}/${opt.savePathAlias}`
                            : opt.deviceName
                          : opt.name}
                  </span>
                  {(opt.kind === "project" ||
                    opt.kind === "create-project" ||
                    opt.kind === "singularity") &&
                    opt.fullPath !== opt.name && (
                      <span className="prism-ac-path">{opt.fullPath}</span>
                    )}
                  {opt.kind === "quanta-type" && (
                    <span className="prism-ac-path">{opt.description}</span>
                  )}
                  {opt.kind === "section" && opt.isDefault && (
                    <span className="prism-ac-badge">default</span>
                  )}
                  {opt.kind === "device" && (
                    <span className="prism-ac-path">
                      {opt.connected ? "Connected" : "Remote relay / offline"}
                      {opt.savePathAlias ? ` · auto-saves to /${opt.savePathAlias}` : ""}
                    </span>
                  )}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="prism-card">
        <div className="prism-editor-area">
          {isEmpty && (
            <div className="prism-placeholder" aria-hidden="true">
              {defaultTarget
                ? `Add to ${defaultTarget.projectName}${
                    defaultTarget.sectionId ? ` /${defaultTarget.sectionName}` : ""
                  }…`
                : compact
                  ? "Add to Singularity…"
                  : "What’s on your mind?"}
            </div>
          )}
          <div
            ref={editorRef}
            className="prism-editor"
            contentEditable={!busy}
            suppressContentEditableWarning
            role="textbox"
            aria-multiline="true"
            aria-label="Prism Quanta composer"
            onInput={() => syncFromDom(true)}
            onClick={() => syncFromDom(false)}
            onKeyUp={(e) => {
              if (["ArrowLeft", "ArrowRight", "Home", "End"].includes(e.key)) {
                syncFromDom(false);
              }
            }}
            onDragStart={(e) => e.preventDefault()}
            onKeyDown={(e) => {
              if (e.nativeEvent.isComposing) return;
              if ((e.metaKey || e.ctrlKey) && ["b", "i", "u"].includes(e.key.toLowerCase())) {
                e.preventDefault(); // Quanta use Markdown rather than rich HTML.
                return;
              }
              if (e.key === "Backspace" && prevContentLenRef.current === 0) {
                onTypingPulse?.(-1);
              }
              if (trigger && options.length > 0) {
                if (e.key === "ArrowDown") {
                  e.preventDefault();
                  setSelectedIndex((i) => (i + 1) % options.length);
                  return;
                }
                if (e.key === "ArrowUp") {
                  e.preventDefault();
                  setSelectedIndex(
                    (i) => (i - 1 + options.length) % options.length,
                  );
                  return;
                }
                if ((e.key === "Enter" && !e.metaKey && !e.ctrlKey) || e.key === "Tab") {
                  e.preventDefault();
                  insertOption(options[selectedIndex] ?? options[0]);
                  return;
                }
                if (e.key === "Escape") {
                  e.preventDefault();
                  dismissedRef.current = `${trigger.sigil}${trigger.start}`;
                  setTrigger(null);
                  return;
                }
              }
              if (
                e.key === "ArrowUp" &&
                isEmpty &&
                attachments.length === 0 &&
                onArrowUpEmpty
              ) {
                e.preventDefault();
                onArrowUpEmpty();
                return;
              }
              if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
                e.preventDefault();
                handleSubmit();
                return;
              }
              // Auto-continue markdown bullet / numbered / task lists on Enter, indent/outdent on Tab
              if (
                !e.metaKey &&
                !e.ctrlKey &&
                !e.altKey &&
                (e.key === "Enter" || e.key === "Tab") &&
                editorRef.current
              ) {
                const caret = getTextAndPillsBeforeCaret(
                  editorRef.current,
                  pillMapRef.current,
                );
                if (caret) {
                  const lineStart = caret.textBefore.lastIndexOf("\n") + 1;
                  const currentLine = caret.textBefore.slice(lineStart);
                  if (e.key === "Enter" && !e.shiftKey) {
                    const taskM = currentLine.match(/^([ \t]*)([-*+])\s+\[([ xX])\]\s*(.*)$/);
                    const bulletM = !taskM ? currentLine.match(/^([ \t]*)([-*+])\s+(.*)$/) : null;
                    const numM =
                      !taskM && !bulletM ? currentLine.match(/^([ \t]*)(\d+)\.\s+(.*)$/) : null;
                    if (taskM || bulletM || numM) {
                      const indent = (taskM ?? bulletM ?? numM)![1];
                      const body = (taskM ? taskM[4] : (bulletM ?? numM)![3]).trim();
                      e.preventDefault();
                      if (!body) {
                        const sel = window.getSelection();
                        if (sel && sel.rangeCount > 0) {
                          const r = sel.getRangeAt(0);
                          if (r.endContainer.nodeType === Node.TEXT_NODE) {
                            const tn = r.endContainer;
                            const val = tn.textContent ?? "";
                            const ls = val.lastIndexOf("\n", Math.max(0, r.endOffset - 1)) + 1;
                            if (indent.length >= 2) {
                              const nextLine = currentLine.slice(2);
                              r.setStart(tn, ls);
                              r.deleteContents();
                              document.execCommand("insertText", false, nextLine);
                            } else {
                              r.setStart(tn, ls);
                              r.deleteContents();
                            }
                            syncFromDom(true);
                          }
                        }
                        return;
                      }
                      const nextPrefix = taskM
                        ? `\n${indent}${taskM[2]} [ ] `
                        : bulletM
                          ? `\n${indent}${bulletM[2]} `
                          : `\n${indent}${Number(numM![2]) + 1}. `;
                      document.execCommand("insertText", false, nextPrefix);
                      syncFromDom(true);
                      return;
                    }
                  } else if (e.key === "Tab") {
                    const isListLine = /^([ \t]*)(([-*+])|(\d+\.))\s+/.test(currentLine);
                    if (isListLine) {
                      e.preventDefault();
                      const sel = window.getSelection();
                      if (sel && sel.rangeCount > 0) {
                        const r = sel.getRangeAt(0);
                        if (r.endContainer.nodeType === Node.TEXT_NODE) {
                          const tn = r.endContainer;
                          const val = tn.textContent ?? "";
                          const ls = val.lastIndexOf("\n", Math.max(0, r.endOffset - 1)) + 1;
                          if (e.shiftKey) {
                            const strip = val.slice(ls).startsWith("  ")
                              ? 2
                              : val.slice(ls).startsWith("\t") || val.slice(ls).startsWith(" ")
                                ? 1
                                : 0;
                            if (strip > 0) {
                              const nextPos = Math.max(ls, r.endOffset - strip);
                              tn.textContent = val.slice(0, ls) + val.slice(ls + strip);
                              const nr = document.createRange();
                              nr.setStart(tn, nextPos);
                              nr.collapse(true);
                              sel.removeAllRanges();
                              sel.addRange(nr);
                              syncFromDom(true);
                            }
                          } else {
                            const nextPos = r.endOffset + 2;
                            tn.textContent = val.slice(0, ls) + "  " + val.slice(ls);
                            const nr = document.createRange();
                            nr.setStart(tn, nextPos);
                            nr.collapse(true);
                            sel.removeAllRanges();
                            sel.addRange(nr);
                            syncFromDom(true);
                          }
                        }
                      }
                      return;
                    }
                  }
                }
              }
            }}
            onPaste={(e) => {
              e.preventDefault();
              const plain = e.clipboardData.getData("text/plain");
              const files = Array.from(e.clipboardData.files);
              // Office apps add a picture of the copied text; the text is what's wanted then.
              if (files.length && !(plain && e.clipboardData.types.includes("text/html"))) {
                onAddFiles(files);
              } else {
                insertPlain(plain);
              }
            }}
          />
        </div>

        {/* Recent quick-target chips when composer has no routing pills yet */}
        {!compact &&
          recentTargets.length > 0 &&
          segments.every((s) => s.kind !== "pill") && (
            <div className="prism-quick-targets" aria-label="Recent targets">
              <span className="prism-quick-label">Recent</span>
              {recentTargets.slice(0, 4).map((pill, idx) => (
                <button
                  key={`${pill.tokenText}-${idx}`}
                  type="button"
                  className="prism-quick-chip"
                  onClick={() => insertDirectPill(pill)}
                  title={pill.fullPath ?? pill.displayLabel}
                >
                  <span className="prism-quick-dot" />
                  <span>{pill.displayLabel}</span>
                </button>
              ))}
            </div>
          )}

        {attachments.length > 0 && (
          <div className="prism-attachments">
            {attachments.map((att, idx) => (
              <div key={`${att.name}-${idx}`} className="prism-att-chip">
                {att.preview ? (
                  <img src={att.preview} alt={att.name} className="prism-att-thumb" />
                ) : (
                  <Paperclip size={13} />
                )}
                <span className="prism-att-name">{att.name}</span>
                <button
                  type="button"
                  className="prism-att-remove"
                  aria-label={`Remove ${att.name}`}
                  onClick={() => onRemoveAttachment(idx)}
                >
                  <X size={13} />
                </button>
              </div>
            ))}
          </div>
        )}

        <div className="prism-footer">
          <div className="prism-actions-left">
            <button
              type="button"
              className="prism-tool-btn"
              onClick={onPickAttachments}
              title="Attach files or images"
              aria-label="Attach files or images"
            >
              <Paperclip size={17} />
            </button>
            <button
              type="button"
              className="prism-tool-btn"
              onMouseDown={(e) => e.preventDefault()}
              onClick={async () => {
                try {
                  if (navigator.clipboard?.read) {
                    const clipItems = await navigator.clipboard.read();
                    const files: File[] = [];
                    for (const item of clipItems) {
                      const imgType = item.types.find((t) => t.startsWith("image/"));
                      if (imgType) {
                        const blob = await item.getType(imgType);
                        const ext = imgType.split("/")[1]?.replace("jpeg", "jpg") || "png";
                        files.push(
                          new File([blob], `clipboard-${Date.now()}.${ext}`, {
                            type: imgType,
                          }),
                        );
                      }
                    }
                    if (files.length > 0) {
                      onAddFiles(files);
                      return;
                    }
                  }
                } catch {
                  /* Fall back to text clipboard read below. */
                }
                try {
                  const text = await bridge.readClipboard();
                  if (text) insertPlain(text);
                  else onNotify("There’s no text on the clipboard.");
                } catch {
                  onNotify("There’s no text on the clipboard. Press ⌘V to paste an image.");
                }
              }}
              title="Paste from clipboard"
              aria-label="Paste from clipboard"
            >
              <ClipboardPaste size={17} />
            </button>
          </div>

          <div className="prism-actions-right">
            {hasDraft && summaryText && (
              <span className="prism-route-summary" title={summaryText}>
                {summaryText}
              </span>
            )}
            <button
              type="button"
              className="prism-submit-btn"
              disabled={busy || !hasDraft}
              onClick={handleSubmit}
              title="Send (⌘↵)"
            >
              <ArrowUp size={18} />
              <span>{busy ? "Saving…" : "Send"}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
