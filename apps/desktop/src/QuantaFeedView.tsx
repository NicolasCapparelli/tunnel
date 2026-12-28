import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  ArrowDown,
  Check,
  CheckCircle2,
  CheckSquare,
  Circle,
  Code2,
  Copy,
  Download,
  FileDown,
  Fingerprint,
  Flame,
  FolderInput,
  Globe,
  HelpCircle,
  Lightbulb,
  Link2,
  Lock,
  Maximize2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Plus,
  Scale,
  Search,
  Send,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react";
import {
  buildProjectTree,
  collectDescendantProjectIds,
  isQuantaExpired,
  verifyProjectPassphrase,
  type ProjectRecord,
  type QuantaAttachment,
  type QuantaKind,
  type QuantaRecord,
  type QuantaRouteRecord,
  type SectionRecord,
} from "@quanta/shared/quanta";
import {
  formatDurationShort,
  type ResolvedQuantaPlan,
  type RoutingCatalog,
} from "@quanta/shared/routing";
import PrismComposer, { type DraftAttachment } from "./PrismComposer";

function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatDayDivider(ts: number): string {
  const now = new Date();
  const target = new Date(ts);
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  const startOfTarget = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate(),
  ).getTime();
  const diffDays = Math.round((startOfToday - startOfTarget) / 86_400_000);
  if (diffDays === 0) return "Today";
  if (diffDays === 1) return "Yesterday";
  return target.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
    ...(target.getFullYear() !== now.getFullYear() ? { year: "numeric" } : {}),
  });
}

function kindMeta(kind?: QuantaKind): { label: string; cls: string } | null {
  switch (kind) {
    case "task":
      return { label: "Task", cls: "kind-task" };
    case "ephemeral":
      return { label: "Disappearing", cls: "kind-ephemeral" };
    case "decision":
      return { label: "Decision", cls: "kind-decision" };
    case "question":
      return { label: "Question", cls: "kind-question" };
    case "idea":
      return { label: "Idea", cls: "kind-idea" };
    case "snippet":
      return { label: "Code", cls: "kind-snippet" };
    case "link":
      return { label: "Link", cls: "kind-link" };
    default:
      return null;
  }
}

interface QuantaFeedViewProps {
  mode: "singularity" | "project";
  project?: ProjectRecord;
  initialSectionId?: string | null;
  isLocked?: boolean;
  canUseBiometric?: boolean;
  allProjects: readonly ProjectRecord[];
  allSections: readonly SectionRecord[];
  allQuanta: readonly QuantaRecord[];
  allRoutes: readonly QuantaRouteRecord[];
  includeSubprojects: boolean;
  canTunnel: boolean;
  routingCatalog: RoutingCatalog;
  draftAttachments: DraftAttachment[];
  submitting: boolean;
  onUnlockProject?: (projectId: string) => void;
  onLockProjectNow?: (projectId: string) => void;
  onBiometricUnlock?: (projectId: string) => Promise<boolean>;
  onNavigateToRoute?: (projectId: string, sectionId?: string) => void;
  onPickAttachments: () => void;
  onDropFiles?: (files: File[]) => void;
  onRemoveAttachment: (index: number) => void;
  onSubmitPrism: (plan: ResolvedQuantaPlan) => Promise<void>;
  onEditQuanta: (id: string, text: string) => Promise<void>;
  onDeleteQuanta: (id: string) => Promise<void>;
  onTogglePin?: (id: string) => Promise<void>;
  onCompleteTask?: (item: QuantaRecord) => Promise<void>;
  onUpdateRoutes: (
    quantaId: string,
    routes: Array<{ projectId: string; sectionId: string }>,
    inSingularity: boolean,
  ) => Promise<void>;
  onSendViaTunnel: (item: QuantaRecord) => void;
  onCopyText: (text: string) => void;
  onCreateSection: (
    projectId: string,
    name: string,
    options?: { universal?: boolean },
  ) => Promise<void>;
  onRenameSection: (sectionId: string, name: string) => Promise<void>;
  onDeleteSection: (sectionId: string) => Promise<void>;
  onSetDefaultSection: (projectId: string, sectionName: string) => Promise<void>;
  onLoadBlobUrl: (attachment: QuantaAttachment) => Promise<string | null>;
  onDownloadBlob: (attachment: QuantaAttachment) => Promise<void>;
  onExportMarkdown?: (project: ProjectRecord) => Promise<void>;
  renderText?: (item: QuantaRecord, truncated: boolean) => ReactNode;
  onBackToPrism: () => void;
}

export default function QuantaFeedView({
  mode,
  project,
  initialSectionId = null,
  isLocked = false,
  canUseBiometric = false,
  allProjects,
  allSections,
  allQuanta,
  allRoutes,
  includeSubprojects,
  canTunnel,
  routingCatalog,
  draftAttachments,
  submitting,
  onUnlockProject,
  onLockProjectNow,
  onBiometricUnlock,
  onNavigateToRoute,
  onPickAttachments,
  onDropFiles,
  onRemoveAttachment,
  onSubmitPrism,
  onEditQuanta,
  onDeleteQuanta,
  onTogglePin,
  onCompleteTask,
  onUpdateRoutes,
  onSendViaTunnel,
  onCopyText,
  onCreateSection,
  onRenameSection,
  onDeleteSection,
  onSetDefaultSection,
  onLoadBlobUrl,
  onDownloadBlob,
  onExportMarkdown,
  renderText,
  onBackToPrism,
}: QuantaFeedViewProps) {
  const [search, setSearch] = useState("");
  const [activeSectionId, setActiveSectionId] = useState<string>(
    initialSectionId ?? "__all__",
  );
  const [menuId, setMenuId] = useState<string | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [rerouting, setRerouting] = useState<QuantaRecord | null>(null);
  const [rerouteTargets, setRerouteTargets] = useState<
    Array<{ projectId: string; sectionId: string }>
  >([]);
  const [rerouteSingularity, setRerouteSingularity] = useState(false);
  const [reroutePickProjectId, setReroutePickProjectId] = useState("");
  const [reroutePickSectionId, setReroutePickSectionId] = useState("");
  const [deleting, setDeleting] = useState<QuantaRecord | null>(null);
  const [expanded, setExpanded] = useState<QuantaRecord | null>(null);
  const [newSectionModal, setNewSectionModal] = useState(false);
  const [newSectionName, setNewSectionName] = useState("");
  const [newSectionUniversal, setNewSectionUniversal] = useState(false);
  const [manageSections, setManageSections] = useState(false);
  const [renamingSec, setRenamingSec] = useState<{ id: string; name: string } | null>(null);
  const [blobUrls, setBlobUrls] = useState<Record<string, string>>({});
  const [viewerImage, setViewerImage] = useState<{ url: string; name: string } | null>(null);
  const [showJumpLatest, setShowJumpLatest] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Singularity Triage mode state
  const [triageMode, setTriageMode] = useState(false);
  const [triageSelected, setTriageSelected] = useState<Set<string>>(new Set());
  const [triageProjectId, setTriageProjectId] = useState("");
  const [triageSectionId, setTriageSectionId] = useState("");

  // Locked project unlock state
  const [unlockInput, setUnlockInput] = useState("");
  const [unlockError, setUnlockError] = useState("");
  const [biometricBusy, setBiometricBusy] = useState(false);

  const feedScrollRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    setActiveSectionId(initialSectionId ?? "__all__");
    setSearch("");
    setTriageMode(false);
    setTriageSelected(new Set());
    setUnlockInput("");
    setUnlockError("");
  }, [mode, project?.id, initialSectionId]);

  // Refresh countdowns / auto-hide expired disappearing quanta every 15s
  useEffect(() => {
    const hasEphemeral = allQuanta.some((q) => Boolean(q.expiresAt));
    if (!hasEphemeral) return;
    const timer = setInterval(() => setNowTick(Date.now()), 15_000);
    return () => clearInterval(timer);
  }, [allQuanta]);

  const { byId: projectNodes, flat: flatProjects } = useMemo(
    () => buildProjectTree(allProjects),
    [allProjects],
  );

  const projectSections = useMemo(() => {
    if (mode !== "project" || !project) return [];
    return allSections
      .filter((s) => s.projectId === project.id)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  }, [mode, project, allSections]);

  const sectionById = useMemo(
    () => new Map(allSections.map((s) => [s.id, s])),
    [allSections],
  );

  const visibleQuanta = useMemo(() => {
    const qLower = search.trim().toLowerCase();
    const quantaById = new Map(allQuanta.map((q) => [q.id, q]));
    let items: QuantaRecord[] = [];

    if (mode === "singularity") {
      items = allQuanta.filter((q) => q.inSingularity);
    } else if (project) {
      const targetProjectIds = new Set(
        includeSubprojects
          ? collectDescendantProjectIds(project.id, allProjects)
          : [project.id],
      );
      const matchingIds = new Set<string>();
      for (const r of allRoutes) {
        if (!targetProjectIds.has(r.projectId)) continue;
        if (activeSectionId !== "__all__") {
          const activeSec = sectionById.get(activeSectionId);
          const routeSec = sectionById.get(r.sectionId);
          if (
            r.sectionId !== activeSectionId &&
            (!activeSec ||
              !routeSec ||
              routeSec.name.toLowerCase() !== activeSec.name.toLowerCase())
          ) {
            continue;
          }
        }
        matchingIds.add(r.quantaId);
      }
      items = Array.from(matchingIds)
        .map((id) => quantaById.get(id))
        .filter((x): x is QuantaRecord => Boolean(x));
    }

    if (qLower) {
      items = items.filter(
        (q) =>
          q.text.toLowerCase().includes(qLower) ||
          q.attachments.some((a) => a.name.toLowerCase().includes(qLower)),
      );
    }
    // Hide expired disappearing quanta and completed tasks
    items = items.filter(
      (q) => !isQuantaExpired(q, nowTick) && !q.completedAt,
    );
    // Chat-style chronological order: oldest at top, latest right above the composer input
    return items.sort((a, b) => a.createdAt - b.createdAt);
  }, [
    mode,
    project,
    allProjects,
    allQuanta,
    allRoutes,
    includeSubprojects,
    activeSectionId,
    search,
    sectionById,
    nowTick,
  ]);

  const pinnedQuanta = useMemo(
    () => visibleQuanta.filter((q) => Boolean(q.pinned)),
    [visibleQuanta],
  );

  // Lazily hydrate image attachment thumbnails for visible quanta
  useEffect(() => {
    let active = true;
    const toLoad: QuantaAttachment[] = [];
    for (const q of visibleQuanta) {
      for (const att of q.attachments) {
        if (att.kind === "image" && !blobUrls[att.blobId]) {
          toLoad.push(att);
        }
      }
    }
    if (toLoad.length === 0) return;
    void (async () => {
      for (const att of toLoad.slice(0, 24)) {
        const url = await onLoadBlobUrl(att);
        if (active && url) {
          setBlobUrls((prev) =>
            prev[att.blobId] ? prev : { ...prev, [att.blobId]: url },
          );
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [visibleQuanta, blobUrls, onLoadBlobUrl]);

  const latestQuantaId =
    visibleQuanta.length > 0 ? visibleQuanta[visibleQuanta.length - 1].id : null;

  // Keep chat feed scrolled to the latest quanta right above the input
  const scrollToLatest = (smooth = false) => {
    const el = feedScrollRef.current;
    if (!el) return;
    el.scrollTo({
      top: el.scrollHeight,
      behavior: smooth ? "smooth" : "auto",
    });
    setShowJumpLatest(false);
  };

  useEffect(() => {
    const el = feedScrollRef.current;
    if (!el) return;
    requestAnimationFrame(() => {
      el.scrollTop = el.scrollHeight;
      setShowJumpLatest(false);
    });
  }, [mode, project?.id, activeSectionId, latestQuantaId, isLocked]);

  const routesForQuanta = (quantaId: string) =>
    allRoutes.filter((r) => r.quantaId === quantaId);

  const openReroute = (item: QuantaRecord) => {
    const existing = routesForQuanta(item.id);
    setRerouting(item);
    setRerouteTargets(
      existing.map((r) => ({ projectId: r.projectId, sectionId: r.sectionId })),
    );
    setRerouteSingularity(item.inSingularity);
    const firstProj = flatProjects[0]?.project.id ?? "";
    const firstSec = allSections.find((s) => s.projectId === firstProj)?.id ?? "";
    setReroutePickProjectId(firstProj);
    setReroutePickSectionId(firstSec);
    setMenuId(null);
  };

  const breadcrumb =
    mode === "project" && project
      ? projectNodes.get(project.id)?.fullPath ?? project.name
      : "Singularity";

  // Locked project gate screen — quanta can still be captured into it from Prism!
  if (mode === "project" && project && isLocked) {
    return (
      <div className="feed-view">
        <div className="feed-header">
          <div className="feed-title-row">
            <div>
              <div className="feed-eyebrow">LOCKED PROJECT</div>
              <h1 className="feed-title">
                <Lock size={19} />
                <span>{breadcrumb}</span>
              </h1>
            </div>
            <div className="feed-header-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={onBackToPrism}
              >
                Capture in Prism
              </button>
            </div>
          </div>
        </div>
        <div className="locked-gate-wrap">
          <div className="locked-gate-card">
            <div className="locked-gate-icon">
              <Lock size={26} />
            </div>
            <h2>{project.name} is locked</h2>
            <p className="locked-gate-copy">
              You can still send quanta into <strong>{project.name}</strong> from
              Prism anytime. Authenticate to view its contents.
            </p>
            {canUseBiometric && onBiometricUnlock && (
              <button
                type="button"
                className="btn-primary locked-bio-btn"
                disabled={biometricBusy}
                onClick={async () => {
                  setBiometricBusy(true);
                  setUnlockError("");
                  try {
                    const ok = await onBiometricUnlock(project.id);
                    if (ok) onUnlockProject?.(project.id);
                    else setUnlockError("Biometric verification cancelled or failed.");
                  } finally {
                    setBiometricBusy(false);
                  }
                }}
              >
                <Fingerprint size={16} />
                <span>{biometricBusy ? "Checking…" : "Unlock with Touch ID"}</span>
              </button>
            )}
            <form
              className="locked-pass-form"
              onSubmit={(e) => {
                e.preventDefault();
                if (
                  !project.lockPassphraseHash ||
                  verifyProjectPassphrase(unlockInput, project.lockPassphraseHash)
                ) {
                  setUnlockError("");
                  setUnlockInput("");
                  onUnlockProject?.(project.id);
                } else {
                  setUnlockError("Incorrect passphrase.");
                }
              }}
            >
              <input
                type="password"
                autoFocus
                className="quanta-input"
                placeholder="Enter project passphrase"
                value={unlockInput}
                onChange={(e) => {
                  setUnlockInput(e.target.value);
                  setUnlockError("");
                }}
              />
              {unlockError && <div className="locked-error">{unlockError}</div>}
              <button type="submit" className="btn-primary">
                Unlock
              </button>
            </form>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="feed-view">
      <div className="feed-header">
        <div className="feed-title-row">
          <div>
            <div className="feed-eyebrow">
              {mode === "singularity" ? "UNORGANIZED INBOX" : "PROJECT"}
            </div>
            <h1 className="feed-title">
              {mode === "singularity" && <Sparkles size={20} />}
              <span>{breadcrumb}</span>
            </h1>
          </div>
          <div className="feed-header-actions">
            {mode === "singularity" && visibleQuanta.length > 0 && (
              <button
                type="button"
                className={"btn-secondary" + (triageMode ? " active-toggle" : "")}
                onClick={() => {
                  setTriageMode((m) => !m);
                  setTriageSelected(new Set());
                  const firstProj = flatProjects[0]?.project.id ?? "";
                  const firstSec =
                    allSections.find((s) => s.projectId === firstProj)?.id ?? "";
                  setTriageProjectId(firstProj);
                  setTriageSectionId(firstSec);
                }}
              >
                <CheckSquare size={14} />
                <span>{triageMode ? "Done triaging" : "Triage"}</span>
              </button>
            )}
            {mode === "project" && project && onExportMarkdown && (
              <button
                type="button"
                className="btn-secondary"
                title="Export project as Markdown"
                onClick={() => void onExportMarkdown(project)}
              >
                <FileDown size={14} />
                <span>Export MD</span>
              </button>
            )}
            {mode === "project" && project?.locked && onLockProjectNow && (
              <button
                type="button"
                className="btn-secondary"
                title="Re-lock project now"
                onClick={() => onLockProjectNow(project.id)}
              >
                <Lock size={14} />
                <span>Lock</span>
              </button>
            )}
            <button
              type="button"
              className="btn-secondary"
              onClick={onBackToPrism}
            >
              Capture in Prism
            </button>
          </div>
        </div>

        {/* Singularity Batch Triage Toolbar */}
        {mode === "singularity" && triageMode && (
          <div className="triage-bar">
            <span className="triage-count">
              {triageSelected.size} selected
            </span>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() =>
                setTriageSelected(
                  triageSelected.size === visibleQuanta.length
                    ? new Set()
                    : new Set(visibleQuanta.map((q) => q.id)),
                )
              }
            >
              {triageSelected.size === visibleQuanta.length ? "None" : "Select all"}
            </button>
            <select
              className="quanta-input triage-select"
              value={triageProjectId}
              onChange={(e) => {
                const pid = e.target.value;
                setTriageProjectId(pid);
                const firstSec = allSections.find((s) => s.projectId === pid)?.id ?? "";
                setTriageSectionId(firstSec);
              }}
            >
              {flatProjects.map((n) => (
                <option key={n.project.id} value={n.project.id}>
                  {n.fullPath}
                </option>
              ))}
            </select>
            {triageProjectId && (
              <select
                className="quanta-input triage-select"
                value={triageSectionId}
                onChange={(e) => setTriageSectionId(e.target.value)}
              >
                {allSections
                  .filter((s) => s.projectId === triageProjectId)
                  .map((s) => (
                    <option key={s.id} value={s.id}>
                      /{s.name}
                    </option>
                  ))}
              </select>
            )}
            <button
              type="button"
              className="btn-primary btn-xs"
              disabled={triageSelected.size === 0 || !triageProjectId || !triageSectionId}
              onClick={async () => {
                for (const id of triageSelected) {
                  await onUpdateRoutes(
                    id,
                    [{ projectId: triageProjectId, sectionId: triageSectionId }],
                    false,
                  );
                }
                setTriageSelected(new Set());
              }}
            >
              Move selected
            </button>
            <button
              type="button"
              className="btn-danger btn-xs"
              disabled={triageSelected.size === 0}
              onClick={async () => {
                for (const id of triageSelected) {
                  await onDeleteQuanta(id);
                }
                setTriageSelected(new Set());
              }}
            >
              Delete
            </button>
          </div>
        )}

        {mode === "project" && project && (
          <div className="sections-bar" role="tablist" aria-label="Project sections">
            <button
              type="button"
              role="tab"
              aria-selected={activeSectionId === "__all__"}
              className={
                "section-chip" + (activeSectionId === "__all__" ? " active" : "")
              }
              onClick={() => setActiveSectionId("__all__")}
            >
              All
            </button>
            {projectSections.map((sec) => {
              const isDef =
                sec.name.toLowerCase() ===
                project.defaultSectionName.toLowerCase();
              return (
                <button
                  key={sec.id}
                  type="button"
                  role="tab"
                  aria-selected={activeSectionId === sec.id}
                  className={
                    "section-chip" + (activeSectionId === sec.id ? " active" : "")
                  }
                  onClick={() => setActiveSectionId(sec.id)}
                >
                  <span className="section-slash">/</span>
                  <span>{sec.name}</span>
                  {isDef && <span className="section-default-dot" title="Default section" />}
                </button>
              );
            })}
            <button
              type="button"
              className="section-chip add"
              onClick={() => {
                setNewSectionName("");
                setNewSectionUniversal(false);
                setNewSectionModal(true);
              }}
              title="Add section"
            >
              <Plus size={13} /> New section
            </button>
            <button
              type="button"
              className="section-chip ghost"
              onClick={() => setManageSections(true)}
            >
              Organize
            </button>
          </div>
        )}

        <div className="feed-search-row">
          <div className="search-box">
            <Search size={15} />
            <input
              type="search"
              placeholder={
                mode === "singularity"
                  ? "Search Singularity…"
                  : `Search ${project?.name ?? "project"}…`
              }
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
          {mode === "project" && includeSubprojects && (
            <span className="feed-rollup-pill">Including subprojects</span>
          )}
        </div>
      </div>

      {/* Pinned quanta strip */}
      {pinnedQuanta.length > 0 && (
        <div className="pinned-strip" aria-label="Pinned quanta">
          <div className="pinned-strip-label">
            <Pin size={13} />
            <span>Pinned ({pinnedQuanta.length})</span>
          </div>
          <div className="pinned-strip-list">
            {pinnedQuanta.map((pq) => (
              <button
                key={pq.id}
                type="button"
                className="pinned-chip"
                onClick={() => setExpanded(pq)}
                title={pq.text}
              >
                <span>
                  {pq.text
                    ? pq.text.split("\n")[0].slice(0, 60)
                    : `${pq.attachments.length} attachment(s)`}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      <div className="feed-scroll-container">
      <div
        className="feed-scroll"
        ref={feedScrollRef}
        onScroll={(e) => {
          const el = e.currentTarget;
          const distFromBottom = el.scrollHeight - el.scrollTop - el.clientHeight;
          setShowJumpLatest(distFromBottom > 180);
        }}
      >
        {visibleQuanta.length === 0 ? (
          <div className="feed-empty">
            <p>
              {search.trim()
                ? "No quanta match your search."
                : mode === "singularity"
                  ? "Singularity is clear. Capture something below or in Prism without an @ tag to drop it here."
                  : `No quanta in ${project?.name ?? "this project"} yet. Type below or route with @${project?.name ?? "Project"} in Prism.`}
            </p>
          </div>
        ) : (
          <div className="quanta-chat-stream">
            {visibleQuanta.map((item, idx) => {
              const prevItem = idx > 0 ? visibleQuanta[idx - 1] : null;
              const showDayDivider =
                !prevItem || dayKey(prevItem.createdAt) !== dayKey(item.createdAt);
              const routes = routesForQuanta(item.id);
              const images = item.attachments.filter((a) => a.kind === "image");
              const files = item.attachments.filter((a) => a.kind !== "image");
              const isLong = item.text.length > 420;
              const kMeta = kindMeta(item.kind);
              const remainingMs =
                item.expiresAt && item.expiresAt > nowTick
                  ? item.expiresAt - nowTick
                  : null;
              const isSelectedTriage = triageSelected.has(item.id);

              return (
                <div key={item.id} className="quanta-stream-entry">
                  {showDayDivider && (
                    <div className="chat-day-divider" role="separator">
                      <span>{formatDayDivider(item.createdAt)}</span>
                    </div>
                  )}
                  <article
                    className={
                      "quanta-card quanta-chat-msg" +
                      (kMeta ? ` ${kMeta.cls}` : "") +
                      (item.pinned ? " is-pinned" : "") +
                      (isSelectedTriage ? " triage-selected" : "")
                    }
                  >
                    <div className="quanta-card-top">
                      <div className="quanta-card-meta-left">
                        {triageMode && (
                          <input
                            type="checkbox"
                            className="triage-checkbox"
                            checked={isSelectedTriage}
                            aria-label="Select quanta for triage"
                            onChange={() => {
                              setTriageSelected((prev) => {
                                const next = new Set(prev);
                                if (next.has(item.id)) next.delete(item.id);
                                else next.add(item.id);
                                return next;
                              });
                            }}
                          />
                        )}
                        {item.kind === "task" && onCompleteTask && (
                          <button
                            type="button"
                            className="task-checkoff-btn"
                            title="Check off task (removes from project)"
                            aria-label="Check off task"
                            onClick={() => void onCompleteTask(item)}
                          >
                            <Circle size={16} className="task-circle-idle" />
                            <CheckCircle2 size={16} className="task-circle-hover" />
                          </button>
                        )}
                        <span className="quanta-meta">
                          {new Date(item.createdAt).toLocaleTimeString(undefined, {
                            hour: "numeric",
                            minute: "2-digit",
                          })}
                          {item.sourceDevice ? ` · ${item.sourceDevice}` : ""}
                        </span>
                        {item.pinned && (
                          <span className="quanta-kind-badge kind-pin">
                            <Pin size={10} /> Pinned
                          </span>
                        )}
                        {kMeta && (
                          <span className={`quanta-kind-badge ${kMeta.cls}`}>
                            {item.kind === "task" && <CheckSquare size={10} />}
                            {item.kind === "ephemeral" && <Flame size={10} />}
                            {item.kind === "decision" && <Scale size={10} />}
                            {item.kind === "question" && <HelpCircle size={10} />}
                            {item.kind === "idea" && <Lightbulb size={10} />}
                            {item.kind === "snippet" && <Code2 size={10} />}
                            {item.kind === "link" && <Link2 size={10} />}
                            <span>
                              {item.kind === "ephemeral" && remainingMs
                                ? `Fades in ${formatDurationShort(remainingMs)}`
                                : kMeta.label}
                            </span>
                          </span>
                        )}
                      </div>
                      <div className="quanta-card-actions">
                        {isLong && (
                          <button
                            type="button"
                            className="card-icon-btn"
                            title="Expand"
                            onClick={() => setExpanded(item)}
                          >
                            <Maximize2 size={14} />
                          </button>
                        )}
                        <button
                          type="button"
                          className="card-icon-btn"
                          aria-label="Quanta options"
                          onClick={() =>
                            setMenuId((cur) => (cur === item.id ? null : item.id))
                          }
                        >
                          <MoreHorizontal size={15} />
                        </button>
                        {menuId === item.id && (
                          <div
                            className="card-menu"
                            onMouseLeave={() => setMenuId(null)}
                          >
                            <button
                              type="button"
                              onClick={() => {
                                setEditing({ id: item.id, text: item.text });
                                setMenuId(null);
                              }}
                            >
                              <Pencil size={13} /> Edit
                            </button>
                            {onTogglePin && (
                              <button
                                type="button"
                                onClick={() => {
                                  void onTogglePin(item.id);
                                  setMenuId(null);
                                }}
                              >
                                {item.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                                {item.pinned ? "Unpin" : "Pin to top"}
                              </button>
                            )}
                            {item.kind === "task" && onCompleteTask && (
                              <button
                                type="button"
                                onClick={() => {
                                  void onCompleteTask(item);
                                  setMenuId(null);
                                }}
                              >
                                <CheckCircle2 size={13} /> Check off
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => openReroute(item)}
                            >
                              <FolderInput size={13} /> Move / Re-route
                            </button>
                            {item.text && (
                              <button
                                type="button"
                                onClick={() => {
                                  onCopyText(item.text);
                                  setMenuId(null);
                                }}
                              >
                                <Copy size={13} /> Copy text
                              </button>
                            )}
                            {canTunnel && (
                              <button
                                type="button"
                                onClick={() => {
                                  onSendViaTunnel(item);
                                  setMenuId(null);
                                }}
                              >
                                <Send size={13} /> Send via Tunnel
                              </button>
                            )}
                            <button
                              type="button"
                              className="danger"
                              onClick={() => {
                                setDeleting(item);
                                setMenuId(null);
                              }}
                            >
                              <Trash2 size={13} /> Delete
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {item.text && (
                      <div
                        className={
                          "quanta-card-text" +
                          (item.kind === "snippet" ? " is-snippet" : "")
                        }
                      >
                        {renderText
                          ? renderText(item, isLong)
                          : isLong
                            ? `${item.text.slice(0, 420)}…`
                            : item.text}
                      </div>
                    )}

                    {images.length > 0 && (
                      <div className="quanta-photo-row">
                        {images.map((img) => {
                          const url = blobUrls[img.blobId];
                          return (
                            <button
                              key={img.id}
                              type="button"
                              className="quanta-print"
                              onClick={() =>
                                url && setViewerImage({ url, name: img.name })
                              }
                            >
                              {url ? (
                                <img src={url} alt={img.name} />
                              ) : (
                                <span className="print-loading">Loading…</span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    )}

                    {files.length > 0 && (
                      <div className="quanta-file-list">
                        {files.map((f) => (
                          <button
                            key={f.id}
                            type="button"
                            className="quanta-file-pill"
                            onClick={() => void onDownloadBlob(f)}
                          >
                            <Paperclip size={13} />
                            <span>{f.name}</span>
                            <Download size={13} />
                          </button>
                        ))}
                      </div>
                    )}

                    {routes.length > 0 && (
                      <div className="quanta-route-chips">
                        {routes.map((r) => {
                          const pNode = projectNodes.get(r.projectId);
                          const sec = sectionById.get(r.sectionId);
                          return (
                            <button
                              key={r.id}
                              type="button"
                              className="quanta-route-chip clickable"
                              title={`Open ${pNode?.fullPath ?? "Project"}${sec ? ` /${sec.name}` : ""}`}
                              onClick={() =>
                                onNavigateToRoute?.(r.projectId, r.sectionId)
                              }
                            >
                              <span className="route-chip-dot" />
                              <span>
                                {pNode?.isSubproject
                                  ? `/${pNode.project.name}`
                                  : pNode?.project.name ?? "Project"}
                                {sec ? ` /${sec.name}` : ""}
                              </span>
                            </button>
                          );
                        })}
                      </div>
                    )}
                  </article>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showJumpLatest && (
        <button
          type="button"
          className="jump-latest-btn"
          onClick={() => scrollToLatest(true)}
        >
          <ArrowDown size={14} />
          <span>Jump to latest</span>
        </button>
      )}
      </div>

      {/* Pinned Bottom Chat Prism Composer (defaults to open project + section, or Singularity!) */}
      <div className="project-composer-dock">
        <PrismComposer
          compact
          catalog={routingCatalog}
          attachments={draftAttachments}
          busy={submitting}
          defaultTarget={
            mode === "project" && project
              ? {
                  projectId: project.id,
                  projectName: project.name,
                  ...(activeSectionId !== "__all__" &&
                  sectionById.get(activeSectionId)
                    ? {
                        sectionId: activeSectionId,
                        sectionName: sectionById.get(activeSectionId)!.name,
                      }
                    : { sectionName: project.defaultSectionName }),
                }
              : null
          }
          onPickAttachments={onPickAttachments}
          onDropFiles={onDropFiles}
          onPaste={() => {}}
          onRemoveAttachment={onRemoveAttachment}
          onArrowUpEmpty={() => {
            const last = visibleQuanta[visibleQuanta.length - 1];
            if (last) setEditing({ id: last.id, text: last.text });
          }}
          onSubmit={onSubmitPrism}
        />
      </div>

      {/* Edit Quanta Modal */}
      {editing && (
        <div className="quanta-modal-scrim" onClick={() => setEditing(null)}>
          <form
            className="quanta-modal wide"
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              await onEditQuanta(editing.id, editing.text);
              setEditing(null);
            }}
          >
            <h3>Edit Quanta</h3>
            <textarea
              autoFocus
              rows={6}
              className="quanta-textarea"
              value={editing.text}
              onChange={(e) => setEditing({ ...editing, text: e.target.value })}
            />
            <div className="quanta-modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button type="submit" className="btn-primary">
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Multi-Target Move / Re-route Quanta Modal */}
      {rerouting && (
        <div className="quanta-modal-scrim" onClick={() => setRerouting(null)}>
          <div className="quanta-modal wide" onClick={(e) => e.stopPropagation()}>
            <h3>Move / Re-route Quanta</h3>
            <p className="modal-copy">
              Assign this quantum to one or more projects &amp; sections, and/or
              keep it in Singularity.
            </p>

            <label className="modal-check-row">
              <input
                type="checkbox"
                checked={rerouteSingularity}
                onChange={(e) => setRerouteSingularity(e.target.checked)}
              />
              <span>Include in Singularity inbox</span>
            </label>

            <div className="reroute-active-list">
              {rerouteTargets.length === 0 ? (
                <div className="reroute-empty">
                  No project routes yet — add one below.
                </div>
              ) : (
                rerouteTargets.map((rt, idx) => {
                  const pNode = projectNodes.get(rt.projectId);
                  const sec = sectionById.get(rt.sectionId);
                  return (
                    <span
                      key={`${rt.projectId}:${rt.sectionId}:${idx}`}
                      className="prism-pill prism-pill-project"
                    >
                      <span className="prism-pill-glyph">◆</span>
                      <span className="prism-pill-label">
                        {pNode?.fullPath ?? "Project"}
                        {sec ? ` /${sec.name}` : ""}
                      </span>
                      <button
                        type="button"
                        className="prism-pill-remove"
                        aria-label="Remove route"
                        onClick={() =>
                          setRerouteTargets((prev) =>
                            prev.filter((_, i) => i !== idx),
                          )
                        }
                      >
                        ×
                      </button>
                    </span>
                  );
                })
              )}
            </div>

            {flatProjects.length > 0 && (
              <div className="reroute-add-row">
                <select
                  className="quanta-input"
                  value={reroutePickProjectId}
                  onChange={(e) => {
                    const pid = e.target.value;
                    setReroutePickProjectId(pid);
                    const secs = allSections.filter((s) => s.projectId === pid);
                    setReroutePickSectionId(secs[0]?.id ?? "");
                  }}
                >
                  {flatProjects.map((n) => (
                    <option key={n.project.id} value={n.project.id}>
                      {n.fullPath}
                    </option>
                  ))}
                </select>
                <select
                  className="quanta-input"
                  value={reroutePickSectionId}
                  onChange={(e) => setReroutePickSectionId(e.target.value)}
                >
                  {allSections
                    .filter((s) => s.projectId === reroutePickProjectId)
                    .map((s) => (
                      <option key={s.id} value={s.id}>
                        /{s.name}
                      </option>
                    ))}
                </select>
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!reroutePickProjectId || !reroutePickSectionId}
                  onClick={() => {
                    if (!reroutePickProjectId || !reroutePickSectionId) return;
                    const key = `${reroutePickProjectId}:${reroutePickSectionId}`;
                    setRerouteTargets((prev) =>
                      prev.some((r) => `${r.projectId}:${r.sectionId}` === key)
                        ? prev
                        : [
                            ...prev,
                            {
                              projectId: reroutePickProjectId,
                              sectionId: reroutePickSectionId,
                            },
                          ],
                    );
                  }}
                >
                  <Plus size={14} /> Add
                </button>
              </div>
            )}

            <div className="quanta-modal-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setRerouting(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-primary"
                onClick={async () => {
                  await onUpdateRoutes(
                    rerouting.id,
                    rerouteTargets,
                    rerouteSingularity || rerouteTargets.length === 0,
                  );
                  setRerouting(null);
                }}
              >
                Save routes
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Quanta Confirm */}
      {deleting && (
        <div className="quanta-modal-scrim" onClick={() => setDeleting(null)}>
          <div className="quanta-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Delete Quanta?</h3>
            <p className="modal-copy">
              This removes the quanta across all projects and synced devices.
            </p>
            <div className="quanta-modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setDeleting(null)}>
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={async () => {
                  await onDeleteQuanta(deleting.id);
                  setDeleting(null);
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Expanded Quanta Dialog */}
      {expanded && (
        <div className="quanta-modal-scrim" onClick={() => setExpanded(null)}>
          <div className="quanta-modal wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header-row">
              <h3>Quanta</h3>
              <button type="button" className="card-icon-btn" onClick={() => setExpanded(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="expanded-text">{expanded.text}</div>
            <div className="quanta-modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={() => onCopyText(expanded.text)}
              >
                <Copy size={14} /> Copy
              </button>
              <button type="button" className="btn-primary" onClick={() => setExpanded(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* New Section Modal */}
      {newSectionModal && project && (
        <div className="quanta-modal-scrim" onClick={() => setNewSectionModal(false)}>
          <form
            className="quanta-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newSectionName.trim()) return;
              await onCreateSection(project.id, newSectionName.trim(), {
                universal: newSectionUniversal,
              });
              setNewSectionModal(false);
              setNewSectionUniversal(false);
            }}
          >
            <h3>New section in {project.name}</h3>
            <input
              autoFocus
              className="quanta-input"
              placeholder="e.g. games, tasks, bugs"
              value={newSectionName}
              onChange={(e) => setNewSectionName(e.target.value)}
            />
            <label className="modal-check-row">
              <input
                type="checkbox"
                checked={newSectionUniversal}
                onChange={(e) => setNewSectionUniversal(e.target.checked)}
              />
              <span>
                Universal section (add to all projects &amp; future projects)
              </span>
            </label>
            <div className="quanta-modal-actions">
              <button type="button" className="btn-ghost" onClick={() => setNewSectionModal(false)}>
                Cancel
              </button>
              <button type="submit" className="btn-primary" disabled={!newSectionName.trim()}>
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Organize Sections Modal */}
      {manageSections && project && (
        <div className="quanta-modal-scrim" onClick={() => setManageSections(false)}>
          <div className="quanta-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Sections in {project.name}</h3>
            <div className="manage-sections-list">
              {projectSections.map((sec) => {
                const isDef =
                  sec.name.toLowerCase() ===
                  project.defaultSectionName.toLowerCase();
                return (
                  <div key={sec.id} className="manage-section-row">
                    {renamingSec?.id === sec.id ? (
                      <form
                        className="inline-rename-form"
                        onSubmit={async (e) => {
                          e.preventDefault();
                          await onRenameSection(sec.id, renamingSec.name);
                          setRenamingSec(null);
                        }}
                      >
                        <input
                          autoFocus
                          className="quanta-input"
                          value={renamingSec.name}
                          onChange={(e) =>
                            setRenamingSec({ ...renamingSec, name: e.target.value })
                          }
                        />
                        <button type="submit" className="card-icon-btn">
                          <Check size={14} />
                        </button>
                      </form>
                    ) : (
                      <>
                        <span className="manage-sec-name">
                          /{sec.name}
                          {isDef && <span className="prism-ac-badge">default</span>}
                          {sec.isUniversal && (
                            <span className="prism-ac-badge universal" title="Universal section">
                              <Globe size={10} /> universal
                            </span>
                          )}
                        </span>
                        <div className="manage-sec-actions">
                          {!isDef && (
                            <button
                              type="button"
                              className="card-icon-btn"
                              title="Set as default section"
                              onClick={() => void onSetDefaultSection(project.id, sec.name)}
                            >
                              <Star size={14} />
                            </button>
                          )}
                          <button
                            type="button"
                            className="card-icon-btn"
                            title="Rename"
                            onClick={() => setRenamingSec({ id: sec.id, name: sec.name })}
                          >
                            <Pencil size={14} />
                          </button>
                          {projectSections.length > 1 && (
                            <button
                              type="button"
                              className="card-icon-btn danger"
                              title="Delete section (moves items to default)"
                              onClick={() => void onDeleteSection(sec.id)}
                            >
                              <Trash2 size={14} />
                            </button>
                          )}
                        </div>
                      </>
                    )}
                  </div>
                );
              })}
            </div>
            <div className="quanta-modal-actions">
              <button
                type="button"
                className="btn-primary"
                onClick={() => setManageSections(false)}
              >
                Done
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Photo Viewer */}
      {viewerImage && (
        <div className="photo-viewer-scrim" onClick={() => setViewerImage(null)}>
          <div className="photo-viewer-frame" onClick={(e) => e.stopPropagation()}>
            <img src={viewerImage.url} alt={viewerImage.name} />
            <div className="photo-viewer-caption">{viewerImage.name}</div>
          </div>
        </div>
      )}
    </div>
  );
}
