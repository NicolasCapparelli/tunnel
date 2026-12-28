import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from "react";
import {
  ArrowDown,
  Check,
  CheckSquare,
  FileDown,
  Fingerprint,
  Globe,
  ListTree,
  Lock,
  Pencil,
  Pin,
  Plus,
  Search,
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
  type ProjectTreeNode,
  type QuantaAttachment,
  type QuantaRecord,
  type QuantaRouteRecord,
  type SectionRecord,
} from "@quanta/shared/quanta";
import { groupRoutesByQuanta } from "@quanta/shared/feed";
import { useLazyImages } from "./attachments";
import { bridge } from "./bridge";
import { Dialog, PhotoViewer, isDialogOpen } from "./Dialog";
import MarkdownContent from "./MarkdownContent";
import PrismComposer, { type PrismComposerProps } from "./PrismComposer";
import { QuantaCard, type QuantaActions, type QuantaRouteChip } from "./QuantaCard";

type RouteTarget = { projectId: string; sectionId: string };
/** Changes resolve to false when they failed, so their dialog stays open. */
type Change = Promise<boolean>;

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
  composerKey: string;
  composer: PrismComposerProps;
  onOpenProject: (projectId: string, sectionId?: string) => void;
  onUnlockProject?: (projectId: string) => void;
  onLockProjectNow?: (projectId: string) => void;
  onBiometricUnlock?: (projectId: string) => Promise<boolean>;
  onEditQuanta: (id: string, text: string) => Change;
  onDeleteQuanta: (id: string) => Change;
  onTogglePin?: (id: string) => Change;
  onCompleteTask?: (item: QuantaRecord) => Change;
  onUpdateRoutes: (quantaId: string, routes: RouteTarget[], inSingularity: boolean) => Change;
  onSendViaTunnel: (item: QuantaRecord) => void;
  onCopyText: (text: string) => void;
  onCreateSection: (
    projectId: string,
    name: string,
    options?: { universal?: boolean },
  ) => Change;
  onRenameSection: (sectionId: string, name: string) => Change;
  onDeleteSection: (sectionId: string) => Change;
  onSetDefaultSection: (projectId: string, sectionName: string) => Change;
  onLoadBlobUrl: (attachment: QuantaAttachment) => Promise<string | null>;
  onDownloadBlob: (attachment: QuantaAttachment) => void;
  onExportMarkdown?: (project: ProjectRecord) => void;
  onBackToPrism?: () => void;
}

const ALL = "__all__";
const PAGE = 100;
const NO_CHIPS: readonly QuantaRouteChip[] = [];
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const inOrder = (a: SectionRecord, b: SectionRecord) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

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

/** The feed of one surface. Mount it with a key per project: its filters start fresh each time. */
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
  composerKey,
  composer,
  onOpenProject,
  onUnlockProject,
  onLockProjectNow,
  onBiometricUnlock,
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
  onBackToPrism,
}: QuantaFeedViewProps) {
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState("");
  const [pickedSection, setPickedSection] = useState(initialSectionId ?? ALL);
  const [limit, setLimit] = useState(PAGE);
  const [editing, setEditing] = useState<{ item: QuantaRecord; text: string } | null>(null);
  const [moving, setMoving] = useState<QuantaRecord | null>(null);
  const [deleting, setDeleting] = useState<QuantaRecord | null>(null);
  const [expanded, setExpanded] = useState<QuantaRecord | null>(null);
  const [managing, setManaging] = useState(false);
  const [viewer, setViewer] = useState<{ url: string; name: string } | null>(null);
  const [away, setAway] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  // Singularity Batch Triage state
  const [triageMode, setTriageMode] = useState(false);
  const [triageSelected, setTriageSelected] = useState<Set<string>>(() => new Set());
  const [triageProjectId, setTriageProjectId] = useState("");
  const [triageSectionId, setTriageSectionId] = useState("");

  // Locked project unlock state
  const [unlockInput, setUnlockInput] = useState("");
  const [unlockError, setUnlockError] = useState("");
  const [biometricBusy, setBiometricBusy] = useState(false);

  const scrollRef = useRef<HTMLDivElement | null>(null);
  const streamRef = useRef<HTMLDivElement | null>(null);
  const searchRef = useRef<HTMLInputElement | null>(null);
  // While pinned, the newest quanta stays in view as content arrives or images load.
  const pinned = useRef(true);
  const heightBefore = useRef<number | null>(null);

  useEffect(() => {
    if (initialSectionId) setPickedSection(initialSectionId);
  }, [initialSectionId]);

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
  const sectionById = useMemo(
    () => new Map(allSections.map((s) => [s.id, s])),
    [allSections],
  );
  const projectSections = useMemo(
    () =>
      project ? allSections.filter((s) => s.projectId === project.id).sort(inOrder) : [],
    [project, allSections],
  );
  const routesByQuanta = useMemo(() => groupRoutesByQuanta(allRoutes), [allRoutes]);

  // A section deleted elsewhere must not leave its (now empty) filter behind.
  const activeSection = projectSections.find((s) => s.id === pickedSection) ?? null;
  const activeSectionId = activeSection?.id ?? ALL;

  const matching = useMemo(() => {
    let items: QuantaRecord[];
    if (mode === "singularity") {
      items = allQuanta.filter((q) => q.inSingularity);
    } else if (project) {
      const projectIds = new Set(
        includeSubprojects
          ? collectDescendantProjectIds(project.id, allProjects)
          : [project.id],
      );
      const inSection = (sectionId: string) => {
        if (!activeSection || sectionId === activeSection.id) return true;
        const name = sectionById.get(sectionId)?.name;
        return name !== undefined && sameName(name, activeSection.name);
      };
      items = allQuanta.filter((q) =>
        routesByQuanta
          .get(q.id)
          ?.some((r) => projectIds.has(r.projectId) && inSection(r.sectionId)),
      );
    } else {
      items = [];
    }
    const query = search.trim().toLowerCase();
    if (query) {
      items = items.filter(
        (q) =>
          q.text.toLowerCase().includes(query) ||
          q.attachments.some((a) => a.name.toLowerCase().includes(query)),
      );
    }
    // Hide expired disappearing quanta and completed tasks
    items = items.filter((q) => !isQuantaExpired(q, nowTick) && !q.completedAt);
    // Like a chat: oldest on top, the latest right above the composer.
    return items.sort((a, b) => a.createdAt - b.createdAt);
  }, [
    mode,
    project,
    allProjects,
    allQuanta,
    routesByQuanta,
    includeSubprojects,
    activeSection,
    search,
    sectionById,
    nowTick,
  ]);
  const visible = useMemo(() => matching.slice(-limit), [matching, limit]);
  const latestId = matching.at(-1)?.id;
  const pinnedQuanta = useMemo(
    () => matching.filter((q) => Boolean(q.pinned)),
    [matching],
  );

  const imageItems = useMemo(
    () =>
      [...visible]
        .reverse()
        .flatMap((q) => q.attachments)
        .filter((a) => a.kind === "image")
        .map((source) => ({ key: source.blobId, source })),
    [visible],
  );
  const images = useLazyImages(imageItems, onLoadBlobUrl);

  const toLatest = () => {
    const el = scrollRef.current;
    if (!el) return;
    pinned.current = true;
    el.scrollTop = el.scrollHeight;
    setAway(false);
  };

  useLayoutEffect(toLatest, [activeSectionId, search, isLocked]);
  useLayoutEffect(() => {
    if (pinned.current) toLatest();
  }, [latestId]);
  // Showing earlier quanta keeps the ones on screen where they are.
  useLayoutEffect(() => {
    const el = scrollRef.current;
    if (el && heightBefore.current !== null) {
      el.scrollTop += el.scrollHeight - heightBefore.current;
      heightBefore.current = null;
    }
  }, [limit]);
  const isEmpty = matching.length === 0;
  useEffect(() => {
    if (!scrollRef.current) return;
    const observer = new ResizeObserver(() => {
      if (pinned.current) toLatest();
    });
    observer.observe(scrollRef.current);
    if (streamRef.current) observer.observe(streamRef.current);
    return () => observer.disconnect();
  }, [isEmpty, isLocked]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (!(e.metaKey || e.ctrlKey) || e.key.toLowerCase() !== "f" || e.shiftKey || e.altKey)
        return;
      if (isDialogOpen()) return;
      e.preventDefault();
      setSearching(true);
      searchRef.current?.select();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const closeSearch = () => {
    setSearch("");
    setSearching(false);
  };

  // Stable, so typing or an arriving quanta doesn't re-render every card.
  const latest = useRef({
    onCopyText,
    onSendViaTunnel,
    onDownloadBlob,
    onTogglePin,
    onCompleteTask,
    onEditQuanta,
    onOpenProject,
  });
  latest.current = {
    onCopyText,
    onSendViaTunnel,
    onDownloadBlob,
    onTogglePin,
    onCompleteTask,
    onEditQuanta,
    onOpenProject,
  };
  const actions = useMemo<QuantaActions>(
    () => ({
      onEdit: (item) => setEditing({ item, text: item.text }),
      onMove: setMoving,
      onDelete: setDeleting,
      onView: setViewer,
      onCopy: (item) => latest.current.onCopyText(item.text),
      onCopyCode: (code) => latest.current.onCopyText(code),
      onTunnel: (item) => latest.current.onSendViaTunnel(item),
      onDownload: (att) => latest.current.onDownloadBlob(att),
      onTogglePin: latest.current.onTogglePin
        ? (item) => void latest.current.onTogglePin?.(item.id)
        : undefined,
      onCompleteTask: latest.current.onCompleteTask
        ? (item) => void latest.current.onCompleteTask?.(item)
        : undefined,
      onToggleCheckbox: (item, nextText) => void latest.current.onEditQuanta(item.id, nextText),
      onNavigateToRoute: (projectId, sectionId) =>
        latest.current.onOpenProject(projectId, sectionId),
    }),
    [],
  );

  const toggleTriage = useCallback((id: string) => {
    setTriageSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }, []);

  const routeChipsByQuanta = useMemo(() => {
    const map = new Map<string, QuantaRouteChip[]>();
    for (const item of visible) {
      const itemRoutes = routesByQuanta.get(item.id) ?? [];
      const chips: QuantaRouteChip[] = [];
      for (const r of itemRoutes) {
        const node = projectNodes.get(r.projectId);
        const sec = sectionById.get(r.sectionId);
        // Hide redundant single chip pointing only at the exact already-open project + filtered section
        if (
          project &&
          itemRoutes.length === 1 &&
          r.projectId === project.id &&
          (activeSection || (sec && sameName(sec.name, project.defaultSectionName)))
        ) {
          continue;
        }
        const projLabel =
          project && r.projectId === project.id
            ? ""
            : node?.isSubproject
              ? `/${node.project.name}`
              : node?.project.name ?? "Project";
        const secLabel = sec ? `/${sec.name}` : "";
        const label = [projLabel, secLabel].filter(Boolean).join(" ") || (node?.project.name ?? "Project");
        chips.push({
          id: r.id,
          projectId: r.projectId,
          sectionId: r.sectionId,
          label,
          title: `Open ${node?.fullPath ?? "Project"}${sec ? ` /${sec.name}` : ""}`,
        });
      }
      map.set(item.id, chips);
    }
    return map;
  }, [visible, routesByQuanta, projectNodes, sectionById, project, activeSection]);

  const defaultTarget = useMemo(
    () =>
      project
        ? {
            projectId: project.id,
            projectName: project.name,
            sectionName: activeSection?.name ?? project.defaultSectionName,
            ...(activeSection ? { sectionId: activeSection.id } : {}),
          }
        : null,
    [project, activeSection],
  );

  const ancestors: ProjectTreeNode[] = [];
  for (
    let parent = project?.parentId ? projectNodes.get(project.parentId) : undefined;
    parent && !ancestors.includes(parent);
    parent = parent.project.parentId ? projectNodes.get(parent.project.parentId) : undefined
  ) {
    ancestors.unshift(parent);
  }

  // Locked project gate screen — quanta can still be captured into it from Prism!
  if (mode === "project" && project && isLocked) {
    return (
      <div className="feed-view">
        <header className="feed-header">
          <h1 className="feed-title">
            {ancestors.map(({ project: p }) => (
              <span key={p.id} className="feed-title-parent">
                <button type="button" onClick={() => onOpenProject(p.id)}>
                  {p.name}
                </button>
                <span aria-hidden="true">/</span>
              </span>
            ))}
            <span className="feed-title-name">{project.name}</span>
          </h1>
          {onBackToPrism && (
            <div className="feed-header-actions">
              <button type="button" className="btn-ghost btn-xs" onClick={onBackToPrism}>
                Capture in Prism
              </button>
            </div>
          )}
        </header>
        <div className="locked-gate-wrap">
          <div className="locked-gate-card">
            <div className="locked-gate-icon">
              <Lock size={24} />
            </div>
            <h2>{project.name} is locked</h2>
            <p className="locked-gate-copy">
              You can still send quanta into <strong>{project.name}</strong> from Prism anytime.
              Authenticate to view its contents.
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
      <header className="feed-header">
        <h1 className="feed-title">
          {ancestors.map(({ project: p }) => (
            <span key={p.id} className="feed-title-parent">
              <button type="button" onClick={() => onOpenProject(p.id)}>
                {p.name}
              </button>
              <span aria-hidden="true">/</span>
            </span>
          ))}
          <span className="feed-title-name">{project?.name ?? "Singularity"}</span>
        </h1>

        {projectSections.length > 1 && (
          <div className="sections-bar" role="group" aria-label="Filter by section">
            {[{ id: ALL, name: "All" }, ...projectSections].map((sec) => (
              <button
                key={sec.id}
                type="button"
                aria-pressed={activeSectionId === sec.id}
                className={"section-tab" + (activeSectionId === sec.id ? " active" : "")}
                onClick={() => setPickedSection(sec.id)}
              >
                {sec.name}
              </button>
            ))}
          </div>
        )}

        <div className="feed-header-actions">
          {mode === "project" && includeSubprojects && (
            <span className="feed-note" title="Change this in Settings, Prism & Projects">
              with subprojects
            </span>
          )}
          {searching ? (
            <div className="search-box">
              <Search size={14} />
              <input
                ref={searchRef}
                autoFocus
                type="text"
                aria-label="Search quanta"
                placeholder="Search…"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Escape") closeSearch();
                }}
                onBlur={() => {
                  if (!search.trim()) closeSearch();
                }}
              />
              <button
                type="button"
                className="card-icon-btn"
                aria-label="Close search"
                onClick={closeSearch}
              >
                <X size={14} />
              </button>
            </div>
          ) : (
            <button
              type="button"
              className="topbar-icon-btn"
              title="Search (⌘F)"
              aria-label="Search quanta"
              onClick={() => setSearching(true)}
            >
              <Search size={16} />
            </button>
          )}
          {mode === "singularity" && matching.length > 0 && (
            <button
              type="button"
              className={"topbar-icon-btn" + (triageMode ? " active-toggle" : "")}
              title={triageMode ? "Done triaging" : "Batch triage"}
              aria-label={triageMode ? "Done triaging" : "Batch triage"}
              aria-pressed={triageMode}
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
              <CheckSquare size={16} />
            </button>
          )}
          {project && onExportMarkdown && (
            <button
              type="button"
              className="topbar-icon-btn"
              title="Export project as Markdown"
              aria-label="Export project as Markdown"
              onClick={() => onExportMarkdown(project)}
            >
              <FileDown size={16} />
            </button>
          )}
          {project?.locked && onLockProjectNow && (
            <button
              type="button"
              className="topbar-icon-btn"
              title="Re-lock project"
              aria-label="Re-lock project"
              onClick={() => onLockProjectNow(project.id)}
            >
              <Lock size={16} />
            </button>
          )}
          {project && (
            <button
              type="button"
              className="topbar-icon-btn"
              title="Sections"
              aria-label="Organize sections"
              onClick={() => setManaging(true)}
            >
              <ListTree size={16} />
            </button>
          )}
        </div>
      </header>

      {/* Singularity Batch Triage Toolbar */}
      {mode === "singularity" && triageMode && (
        <div className="triage-bar-wrap">
          <div className="triage-bar">
            <span className="triage-count">{triageSelected.size} selected</span>
            <button
              type="button"
              className="btn-ghost btn-xs"
              onClick={() =>
                setTriageSelected(
                  triageSelected.size === visible.length
                    ? new Set()
                    : new Set(visible.map((q) => q.id)),
                )
              }
            >
              {triageSelected.size === visible.length ? "None" : "Select all"}
            </button>
            <select
              className="quanta-input triage-select"
              aria-label="Target project"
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
                aria-label="Target section"
                value={triageSectionId}
                onChange={(e) => setTriageSectionId(e.target.value)}
              >
                {allSections
                  .filter((s) => s.projectId === triageProjectId)
                  .sort(inOrder)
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
        </div>
      )}

      {/* Pinned quanta strip */}
      {pinnedQuanta.length > 0 && (
        <div className="pinned-strip-wrap">
          <div className="pinned-strip" aria-label="Pinned quanta">
            <div className="pinned-strip-label">
              <Pin size={12} />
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
        </div>
      )}

      <div className="feed-body">
        <div
          className="feed-scroll"
          ref={scrollRef}
          onScroll={(e) => {
            const el = e.currentTarget;
            const gap = el.scrollHeight - el.scrollTop - el.clientHeight;
            pinned.current = gap < 48;
            setAway(gap > 240);
          }}
        >
          {isEmpty ? (
            <p className="feed-empty">
              {search.trim()
                ? "Nothing matches your search."
                : mode === "singularity"
                  ? "Quanta you send without a project settle here."
                  : activeSection
                    ? `Nothing in ${activeSection.name} yet.`
                    : "A clear page. Your first quanta starts below."}
            </p>
          ) : (
            <div className="quanta-chat-stream" ref={streamRef}>
              {matching.length > visible.length && (
                <button
                  type="button"
                  className="quiet-link show-earlier"
                  onClick={() => {
                    heightBefore.current = scrollRef.current?.scrollHeight ?? null;
                    pinned.current = false;
                    setLimit((n) => n + PAGE);
                  }}
                >
                  Show earlier
                </button>
              )}
              {visible.map((item, idx) => {
                const prevItem = idx > 0 ? visible[idx - 1] : null;
                const showDayDivider =
                  !prevItem || dayKey(prevItem.createdAt) !== dayKey(item.createdAt);
                const remainingMs =
                  item.expiresAt && item.expiresAt > nowTick
                    ? item.expiresAt - nowTick
                    : null;

                return (
                  <div key={item.id} className="quanta-stream-entry">
                    {showDayDivider && (
                      <div className="chat-day-divider" role="separator">
                        <span>{formatDayDivider(item.createdAt)}</span>
                      </div>
                    )}
                    <QuantaCard
                      item={item}
                      routeChips={routeChipsByQuanta.get(item.id) ?? NO_CHIPS}
                      latest={item.id === latestId && !search.trim()}
                      canTunnel={canTunnel}
                      images={images}
                      remainingMs={remainingMs}
                      triageMode={triageMode}
                      triageSelected={triageSelected.has(item.id)}
                      onToggleTriage={toggleTriage}
                      actions={actions}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
        {away && (
          <button type="button" className="jump-latest" onClick={toLatest}>
            <ArrowDown size={14} /> Latest
          </button>
        )}
      </div>

      <div className="project-composer-dock">
        <PrismComposer
          key={composerKey}
          {...composer}
          compact
          defaultTarget={defaultTarget}
          onArrowUpEmpty={() => {
            const last = visible.at(-1);
            if (last) setEditing({ item: last, text: last.text });
          }}
          onSubmit={(plan, implied) => {
            pinned.current = true;
            return composer.onSubmit(plan, implied);
          }}
        />
      </div>

      {editing && (
        <Dialog
          title="Edit quanta"
          wide
          confirmLabel="Save"
          confirmDisabled={!editing.text.trim() && editing.item.attachments.length === 0}
          onConfirm={() => onEditQuanta(editing.item.id, editing.text)}
          onClose={() => setEditing(null)}
        >
          <textarea
            autoFocus
            rows={8}
            aria-label="Quanta text"
            className="quanta-textarea"
            value={editing.text}
            onFocus={(e) => e.target.setSelectionRange(e.target.value.length, e.target.value.length)}
            onChange={(e) => setEditing({ ...editing, text: e.target.value })}
          />
        </Dialog>
      )}

      {expanded && (
        <Dialog
          title="Pinned quanta"
          wide
          confirmLabel={expanded.text ? "Copy" : undefined}
          closeLabel="Close"
          onConfirm={expanded.text ? () => onCopyText(expanded.text) : undefined}
          onClose={() => setExpanded(null)}
        >
          <div className="expanded-text">
            <MarkdownContent
              text={expanded.text}
              onToggleCheckbox={(nextText) => {
                setExpanded({ ...expanded, text: nextText });
                void onEditQuanta(expanded.id, nextText);
              }}
              onOpenLink={(url) => void bridge.openLink(url).catch(() => {})}
              onCopyCode={onCopyText}
            />
          </div>
        </Dialog>
      )}

      {moving && (
        <MoveDialog
          item={moving}
          routes={routesByQuanta.get(moving.id) ?? []}
          projects={flatProjects}
          sections={allSections}
          onMove={(routes, inSingularity) => onUpdateRoutes(moving.id, routes, inSingularity)}
          onClose={() => setMoving(null)}
        />
      )}

      {deleting && (
        <Dialog
          title="Delete this quanta?"
          confirmLabel="Delete"
          danger
          onConfirm={() => onDeleteQuanta(deleting.id)}
          onClose={() => setDeleting(null)}
        >
          <p className="modal-copy">
            It disappears from every project and all your synced devices.
          </p>
        </Dialog>
      )}

      {managing && project && (
        <SectionsDialog
          project={project}
          sections={projectSections}
          onCreate={(name, options) => onCreateSection(project.id, name, options)}
          onRename={onRenameSection}
          onDelete={onDeleteSection}
          onSetDefault={(name) => onSetDefaultSection(project.id, name)}
          onClose={() => setManaging(false)}
        />
      )}

      {viewer && <PhotoViewer {...viewer} onClose={() => setViewer(null)} />}
    </div>
  );
}

function MoveDialog({
  item,
  routes,
  projects,
  sections,
  onMove,
  onClose,
}: {
  item: QuantaRecord;
  routes: readonly QuantaRouteRecord[];
  projects: readonly ProjectTreeNode[];
  sections: readonly SectionRecord[];
  onMove: (routes: RouteTarget[], inSingularity: boolean) => Change;
  onClose: () => void;
}) {
  const sectionsOf = (projectId: string) =>
    sections.filter((s) => s.projectId === projectId).sort(inOrder);
  const targetFor = (node: ProjectTreeNode): RouteTarget => {
    const own = sectionsOf(node.project.id);
    const preset =
      own.find((s) => sameName(s.name, node.project.defaultSectionName)) ?? own[0];
    return { projectId: node.project.id, sectionId: preset?.id ?? "" };
  };
  const [targets, setTargets] = useState<RouteTarget[]>(() =>
    routes.map(({ projectId, sectionId }) => ({ projectId, sectionId })),
  );
  const [inSingularity, setInSingularity] = useState(item.inSingularity);
  const set = (index: number, target: RouteTarget) =>
    setTargets((prev) => prev.map((t, i) => (i === index ? target : t)));

  return (
    <Dialog
      title="Move quanta"
      confirmLabel="Move"
      confirmDisabled={targets.some((t) => !sections.some((s) => s.id === t.sectionId))}
      onConfirm={() => onMove(targets, inSingularity || targets.length === 0)}
      onClose={onClose}
    >
      {targets.map((target, index) => (
        <div key={index} className="move-row">
          <select
            className="quanta-input"
            aria-label="Project"
            value={target.projectId}
            onChange={(e) => {
              const node = projects.find((n) => n.project.id === e.target.value);
              if (node) set(index, targetFor(node));
            }}
          >
            {projects.map((n) => (
              <option key={n.project.id} value={n.project.id}>
                {n.fullPath}
              </option>
            ))}
          </select>
          <select
            className="quanta-input"
            aria-label="Section"
            value={target.sectionId}
            onChange={(e) => set(index, { ...target, sectionId: e.target.value })}
          >
            {sectionsOf(target.projectId).map((s) => (
              <option key={s.id} value={s.id}>
                /{s.name}
              </option>
            ))}
          </select>
          <button
            type="button"
            className="card-icon-btn"
            aria-label="Remove this place"
            onClick={() => setTargets((prev) => prev.filter((_, i) => i !== index))}
          >
            <X size={14} />
          </button>
        </div>
      ))}
      {projects.length > 0 && (
        <button
          type="button"
          className="btn-ghost add-row"
          onClick={() => {
            const free =
              projects.find((n) => !targets.some((t) => t.projectId === n.project.id)) ??
              projects[0];
            setTargets((prev) => [...prev, targetFor(free)]);
          }}
        >
          <Plus size={14} /> {targets.length ? "Add another project" : "Choose a project"}
        </button>
      )}
      <label className="check-row">
        <input
          type="checkbox"
          checked={inSingularity || targets.length === 0}
          disabled={targets.length === 0}
          onChange={(e) => setInSingularity(e.target.checked)}
        />
        {targets.length === 0 ? "Stays in Singularity" : "Keep in Singularity too"}
      </label>
    </Dialog>
  );
}

function SectionsDialog({
  project,
  sections,
  onCreate,
  onRename,
  onDelete,
  onSetDefault,
  onClose,
}: {
  project: ProjectRecord;
  sections: readonly SectionRecord[];
  onCreate: (name: string, options?: { universal?: boolean }) => Change;
  onRename: (sectionId: string, name: string) => Change;
  onDelete: (sectionId: string) => Change;
  onSetDefault: (name: string) => Change;
  onClose: () => void;
}) {
  const [newName, setNewName] = useState("");
  const [newUniversal, setNewUniversal] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);
  const [confirming, setConfirming] = useState<string | null>(null);

  const add = async () => {
    const name = newName.trim();
    if (name && (await onCreate(name, { universal: newUniversal }))) {
      setNewName("");
      setNewUniversal(false);
    }
  };
  const rename = async () => {
    if (renaming?.name.trim() && (await onRename(renaming.id, renaming.name))) setRenaming(null);
  };
  const fallbackFor = (id: string) => {
    const rest = sections.filter((s) => s.id !== id);
    return (rest.find((s) => sameName(s.name, project.defaultSectionName)) ?? rest[0])?.name;
  };

  return (
    <Dialog title={`Sections in ${project.name}`} closeLabel="Done" onClose={onClose}>
      <div className="manage-sections-list">
        {sections.map((sec) => {
          const isDefault = sameName(sec.name, project.defaultSectionName);
          if (renaming?.id === sec.id) {
            return (
              <div key={sec.id} className="manage-section-row">
                <input
                  autoFocus
                  className="quanta-input"
                  aria-label="Section name"
                  value={renaming.name}
                  onChange={(e) => setRenaming({ ...renaming, name: e.target.value })}
                  onKeyDown={(e) => {
                    if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
                    e.preventDefault();
                    void rename();
                  }}
                />
                <button
                  type="button"
                  className="card-icon-btn"
                  aria-label="Save name"
                  disabled={!renaming.name.trim()}
                  onClick={() => void rename()}
                >
                  <Check size={14} />
                </button>
              </div>
            );
          }
          if (confirming === sec.id) {
            return (
              <div key={sec.id} className="manage-section-row">
                <span className="modal-copy">
                  Delete /{sec.name}? Its quanta move to /{fallbackFor(sec.id)}.
                </span>
                <div className="manage-sec-actions">
                  <button type="button" className="btn-ghost" onClick={() => setConfirming(null)}>
                    Keep
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={() => {
                      setConfirming(null);
                      void onDelete(sec.id);
                    }}
                  >
                    Delete
                  </button>
                </div>
              </div>
            );
          }
          return (
            <div key={sec.id} className="manage-section-row">
              <span className="manage-sec-name">
                {sec.name}
                {isDefault && <span className="muted-note">default</span>}
                {sec.isUniversal && (
                  <span className="prism-ac-badge universal" title="Universal section">
                    <Globe size={10} /> universal
                  </span>
                )}
              </span>
              <div className="manage-sec-actions">
                {!isDefault && (
                  <button
                    type="button"
                    className="card-icon-btn"
                    title="Make default"
                    aria-label={`Make ${sec.name} the default section`}
                    onClick={() => void onSetDefault(sec.name)}
                  >
                    <Star size={14} />
                  </button>
                )}
                <button
                  type="button"
                  className="card-icon-btn"
                  title="Rename"
                  aria-label={`Rename ${sec.name}`}
                  onClick={() => setRenaming({ id: sec.id, name: sec.name })}
                >
                  <Pencil size={14} />
                </button>
                {sections.length > 1 && (
                  <button
                    type="button"
                    className="card-icon-btn danger"
                    title="Delete"
                    aria-label={`Delete ${sec.name}`}
                    onClick={() => setConfirming(sec.id)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>
      <div className="inline-add">
        <input
          className="quanta-input"
          aria-label="New section name"
          placeholder="New section"
          value={newName}
          onChange={(e) => setNewName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            void add();
          }}
        />
        <button
          type="button"
          className="btn-secondary"
          disabled={!newName.trim()}
          onClick={() => void add()}
        >
          Add
        </button>
      </div>
      <label className="check-row">
        <input
          type="checkbox"
          checked={newUniversal}
          onChange={(e) => setNewUniversal(e.target.checked)}
        />
        <span>Universal section (add to all &amp; future projects)</span>
      </label>
    </Dialog>
  );
}
