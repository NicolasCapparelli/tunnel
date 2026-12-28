import { useEffect, useMemo, useRef, useState } from "react";
import {
  ChevronDown,
  ChevronRight,
  FolderPlus,
  Hash,
  ListPlus,
  Lock,
  LockOpen,
  MoreHorizontal,
  Plus,
  Sparkles,
  Trash2,
  Pencil,
  FolderInput,
} from "lucide-react";
import {
  buildProjectTree,
  type ProjectRecord,
  type ProjectTreeNode,
  type SidebarGroupRecord,
} from "@quanta/shared/quanta";
import {
  buildGroupReorderIds,
  buildProjectDropCommand,
  canDropProjectOnTarget,
  resolveSidebarDrop,
  type ResolvedSidebarDrop,
  type SidebarDropRect,
} from "@quanta/shared/sidebar-dnd";

interface ProjectDrawerProps {
  open: boolean;
  side: "left" | "right";
  projects: readonly ProjectRecord[];
  sidebarGroups: readonly SidebarGroupRecord[];
  activeSelection:
    | { kind: "prism" }
    | { kind: "singularity" }
    | { kind: "project"; projectId: string };
  unlockedProjectIds?: ReadonlySet<string>;
  onSelectSingularity: () => void;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (
    name: string,
    parentId: string | null,
    groupId?: string | null,
  ) => Promise<void>;
  onCreateSection: (
    projectId: string,
    name: string,
    options?: { universal?: boolean },
  ) => Promise<void>;
  onSetProjectLock?: (
    projectId: string,
    options: { locked: boolean; passphrase?: string },
  ) => Promise<void>;
  onDropFilesToProject?: (projectId: string, files: File[]) => Promise<void>;
  onRenameProject: (projectId: string, name: string) => Promise<void>;
  onMoveProject: (projectId: string, newParentId: string | null) => Promise<void>;
  onArrangeProject: (options: {
    projectId: string;
    parentId: string | null;
    groupId: string | null;
    beforeProjectId?: string | null;
    afterProjectId?: string | null;
  }) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onCreateSidebarGroup: (name: string) => Promise<void>;
  onRenameSidebarGroup: (groupId: string, name: string) => Promise<void>;
  onDeleteSidebarGroup: (groupId: string) => Promise<void>;
  onReorderSidebarGroups: (orderedIds: string[]) => Promise<void>;
}

type PendingDrag = {
  kind: "project" | "group";
  id: string;
  label: string;
  startX: number;
  startY: number;
  active: boolean;
};

export default function ProjectDrawer({
  open,
  side,
  projects,
  sidebarGroups,
  activeSelection,
  unlockedProjectIds,
  onSelectSingularity,
  onSelectProject,
  onCreateProject,
  onCreateSection,
  onSetProjectLock,
  onDropFilesToProject,
  onRenameProject,
  onMoveProject,
  onArrangeProject,
  onDeleteProject,
  onCreateSidebarGroup,
  onRenameSidebarGroup,
  onDeleteSidebarGroup,
  onReorderSidebarGroups,
}: ProjectDrawerProps) {
  const { roots, flat } = useMemo(() => buildProjectTree(projects), [projects]);
  const projectById = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects],
  );
  const sortedGroups = useMemo(
    () =>
      [...sidebarGroups].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
      ),
    [sidebarGroups],
  );
  const groupById = useMemo(
    () => new Map(sortedGroups.map((g) => [g.id, g])),
    [sortedGroups],
  );
  const validGroupIds = useMemo(
    () => new Set(sortedGroups.map((g) => g.id)),
    [sortedGroups],
  );

  const ungroupedRoots = useMemo(
    () =>
      roots.filter(
        (n) => !n.project.groupId || !validGroupIds.has(n.project.groupId),
      ),
    [roots, validGroupIds],
  );

  const rootsByGroup = useMemo(() => {
    const map = new Map<string, ProjectTreeNode[]>();
    for (const g of sortedGroups) map.set(g.id, []);
    for (const n of roots) {
      const gid = n.project.groupId;
      if (gid && map.has(gid)) map.get(gid)!.push(n);
    }
    return map;
  }, [roots, sortedGroups]);

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [creatingUnder, setCreatingUnder] = useState<{
    kind: "project" | "section" | "group";
    parentId: string | null;
    groupId?: string | null;
    projectId?: string;
    parentLabel: string;
  } | null>(null);
  const [newName, setNewName] = useState("");
  const [newSectionUniversal, setNewSectionUniversal] = useState(false);
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [groupMenuFor, setGroupMenuFor] = useState<string | null>(null);
  const [renaming, setRenaming] = useState<{
    kind: "project" | "group";
    id: string;
    value: string;
  } | null>(null);
  const [moving, setMoving] = useState<ProjectRecord | null>(null);
  const [deleting, setDeleting] = useState<ProjectRecord | null>(null);
  const [deletingGroup, setDeletingGroup] = useState<SidebarGroupRecord | null>(
    null,
  );
  const [lockingProject, setLockingProject] = useState<ProjectRecord | null>(null);
  const [lockPassphrase, setLockPassphrase] = useState("");
  const [fileHoverProjectId, setFileHoverProjectId] = useState<string | null>(null);

  // Pure Pointer-Event drag-and-drop (reliable in Tauri macOS WKWebView & WebView2!)
  const drawerRef = useRef<HTMLElement | null>(null);
  const pendingDragRef = useRef<PendingDrag | null>(null);
  const dropTargetRef = useRef<ResolvedSidebarDrop | null>(null);
  const suppressClickUntilRef = useRef(0);

  const [activeDrag, setActiveDrag] = useState<{
    kind: "project" | "group";
    id: string;
    label: string;
    x: number;
    y: number;
  } | null>(null);
  const [dropTarget, setDropTarget] = useState<ResolvedSidebarDrop | null>(null);

  // Keep fresh references for window pointer listeners
  const latestRef = useRef({
    projects,
    projectById,
    groupById,
    validGroupIds,
    sortedGroups,
    onArrangeProject,
    onReorderSidebarGroups,
  });
  latestRef.current = {
    projects,
    projectById,
    groupById,
    validGroupIds,
    sortedGroups,
    onArrangeProject,
    onReorderSidebarGroups,
  };

  useEffect(() => {
    const collectRects = (): SidebarDropRect[] => {
      const root = drawerRef.current;
      if (!root) return [];
      const nodes = root.querySelectorAll<HTMLElement>("[data-drop-kind]");
      const rects: SidebarDropRect[] = [];
      for (const el of Array.from(nodes)) {
        const box = el.getBoundingClientRect();
        if (box.height <= 0) continue;
        const kind = el.dataset.dropKind;
        if (kind === "ungrouped") {
          rects.push({ kind: "ungrouped", top: box.top, bottom: box.bottom });
        } else if (kind === "group") {
          const gid = el.dataset.dropId ?? "";
          const grp = latestRef.current.groupById.get(gid);
          if (grp) {
            rects.push({
              kind: "group",
              groupId: grp.id,
              groupName: grp.name,
              top: box.top,
              bottom: box.bottom,
            });
          }
        } else if (kind === "project") {
          const pid = el.dataset.dropId ?? "";
          const proj = latestRef.current.projectById.get(pid);
          if (proj) {
            rects.push({
              kind: "project",
              project: proj,
              top: box.top,
              bottom: box.bottom,
            });
          }
        }
      }
      return rects;
    };

    const onPointerMove = (e: PointerEvent) => {
      const pending = pendingDragRef.current;
      if (!pending) return;

      if (!pending.active) {
        const dist = Math.hypot(
          e.clientX - pending.startX,
          e.clientY - pending.startY,
        );
        if (dist < 5) return;
        pending.active = true;
        setMenuFor(null);
        setGroupMenuFor(null);
      }

      e.preventDefault();
      setActiveDrag({
        kind: pending.kind,
        id: pending.id,
        label: pending.label,
        x: e.clientX,
        y: e.clientY,
      });

      const resolved = resolveSidebarDrop({
        pointerY: e.clientY,
        dragging:
          pending.kind === "project"
            ? { kind: "project", projectId: pending.id }
            : { kind: "group", groupId: pending.id },
        rects: collectRects(),
        allProjects: latestRef.current.projects,
      });
      dropTargetRef.current = resolved;
      setDropTarget(resolved);
    };

    const onPointerUp = () => {
      const pending = pendingDragRef.current;
      if (!pending) return;
      const drop = dropTargetRef.current;
      pendingDragRef.current = null;
      dropTargetRef.current = null;
      setActiveDrag(null);
      setDropTarget(null);

      if (!pending.active) return;
      suppressClickUntilRef.current = Date.now() + 40;

      if (!drop) return;

      if (pending.kind === "project" && (drop.kind === "project" || drop.kind === "group")) {
        const cmd = buildProjectDropCommand({
          draggedProjectId: pending.id,
          drop,
          validGroupIds: latestRef.current.validGroupIds,
        });
        void latestRef.current.onArrangeProject(cmd);
        if (drop.kind === "project" && drop.position === "inside") {
          setCollapsed((prev) => {
            const next = new Set(prev);
            next.delete(drop.targetProject.id);
            return next;
          });
        } else if (drop.kind === "group" && drop.groupId) {
          setCollapsedGroups((prev) => {
            const next = new Set(prev);
            next.delete(drop.groupId!);
            return next;
          });
        }
      } else if (pending.kind === "group" && drop.kind === "reorder-group") {
        const nextIds = buildGroupReorderIds({
          draggedGroupId: pending.id,
          targetGroupId: drop.targetGroupId,
          position: drop.position,
          sortedGroups: latestRef.current.sortedGroups,
        });
        if (nextIds) {
          void latestRef.current.onReorderSidebarGroups(nextIds);
        }
      }
    };

    window.addEventListener("pointermove", onPointerMove);
    window.addEventListener("pointerup", onPointerUp);
    window.addEventListener("pointercancel", onPointerUp);
    return () => {
      window.removeEventListener("pointermove", onPointerMove);
      window.removeEventListener("pointerup", onPointerUp);
      window.removeEventListener("pointercancel", onPointerUp);
    };
  }, []);

  useEffect(() => {
    if (!open) {
      setMenuFor(null);
      setGroupMenuFor(null);
    }
  }, [open]);

  const isInteractiveChild = (target: EventTarget | null) => {
    const el = target as HTMLElement | null;
    if (!el) return false;
    return Boolean(
      el.closest(".tree-chevron, .tree-row-actions, .sidebar-group-actions, .tree-context-menu"),
    );
  };

  const toggleCollapse = (id: string) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const toggleGroupCollapse = (id: string) => {
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const renderNode = (node: ProjectTreeNode) => {
    const isCollapsed = collapsed.has(node.project.id);
    const hasKids = node.children.length > 0;
    const isActive =
      activeSelection.kind === "project" &&
      activeSelection.projectId === node.project.id;
    const isDragging =
      activeDrag?.kind === "project" && activeDrag.id === node.project.id;
    const dropPos =
      dropTarget?.kind === "project" &&
      dropTarget.targetProject.id === node.project.id
        ? dropTarget.position
        : null;

    const isFileDropHover = fileHoverProjectId === node.project.id;
    const isLocked = Boolean(node.project.locked);
    const isUnlockedNow = unlockedProjectIds?.has(node.project.id) ?? false;

    return (
      <div key={node.project.id} className="tree-branch">
        <div
          data-drop-kind="project"
          data-drop-id={node.project.id}
          onDragOver={(e) => {
            if (!onDropFilesToProject) return;
            if (e.dataTransfer?.types?.includes("Files")) {
              e.preventDefault();
              e.dataTransfer.dropEffect = "copy";
              setFileHoverProjectId(node.project.id);
            }
          }}
          onDragLeave={() => {
            setFileHoverProjectId((cur) => (cur === node.project.id ? null : cur));
          }}
          onDrop={(e) => {
            if (!onDropFilesToProject) return;
            const files = Array.from(e.dataTransfer?.files ?? []);
            setFileHoverProjectId(null);
            if (files.length > 0) {
              e.preventDefault();
              e.stopPropagation();
              void onDropFilesToProject(node.project.id, files);
            }
          }}
          onPointerDown={(e) => {
            if (e.button !== 0 || isInteractiveChild(e.target)) return;
            pendingDragRef.current = {
              kind: "project",
              id: node.project.id,
              label: node.project.name,
              startX: e.clientX,
              startY: e.clientY,
              active: false,
            };
          }}
          className={
            "tree-row" +
            (isActive ? " active" : "") +
            (isDragging ? " dragging" : "") +
            (dropPos ? ` drop-${dropPos}` : "") +
            (isFileDropHover ? " drop-inside" : "")
          }
        >
          {hasKids && (
            <button
              type="button"
              className="tree-chevron"
              aria-label={isCollapsed ? "Expand subprojects" : "Collapse subprojects"}
              onClick={(e) => {
                e.stopPropagation();
                toggleCollapse(node.project.id);
              }}
            >
              {isCollapsed ? <ChevronRight size={14} /> : <ChevronDown size={14} />}
            </button>
          )}

          <button
            type="button"
            className="tree-label-btn"
            onClick={() => {
              if (Date.now() < suppressClickUntilRef.current) return;
              onSelectProject(node.project.id);
            }}
            title={
              isLocked
                ? `${node.fullPath} (Locked — capture still works anytime)`
                : node.fullPath
            }
          >
            <span className="tree-name">{node.project.name}</span>
            {isLocked && (
              <span
                className="tree-lock-badge"
                title={isUnlockedNow ? "Unlocked for this session" : "Locked project"}
              >
                {isUnlockedNow ? <LockOpen size={12} /> : <Lock size={12} />}
              </span>
            )}
          </button>

          <div className="tree-row-actions">
            <button
              type="button"
              className="tree-icon-btn"
              title="New subproject"
              aria-label={`New subproject under ${node.project.name}`}
              onClick={(e) => {
                e.stopPropagation();
                setCreatingUnder({
                  kind: "project",
                  parentId: node.project.id,
                  parentLabel: node.fullPath,
                });
                setNewName("");
                setMenuFor(null);
              }}
            >
              <Plus size={13} />
            </button>
            <button
              type="button"
              className="tree-icon-btn"
              title="Project options"
              aria-label={`Options for ${node.project.name}`}
              onClick={(e) => {
                e.stopPropagation();
                setGroupMenuFor(null);
                setMenuFor((cur) =>
                  cur === node.project.id ? null : node.project.id,
                );
              }}
            >
              <MoreHorizontal size={13} />
            </button>
          </div>

          {menuFor === node.project.id && (
            <div className="tree-context-menu" onMouseLeave={() => setMenuFor(null)}>
              <button
                type="button"
                onClick={() => {
                  setCreatingUnder({
                    kind: "project",
                    parentId: node.project.id,
                    parentLabel: node.fullPath,
                  });
                  setNewName("");
                  setMenuFor(null);
                }}
              >
                <FolderPlus size={13} /> New subproject
              </button>
              <button
                type="button"
                onClick={() => {
                  setCreatingUnder({
                    kind: "section",
                    parentId: null,
                    projectId: node.project.id,
                    parentLabel: node.project.name,
                  });
                  setNewName("");
                  setNewSectionUniversal(false);
                  setMenuFor(null);
                }}
              >
                <Hash size={13} /> New /section
              </button>
              {onSetProjectLock && (
                <button
                  type="button"
                  onClick={() => {
                    setLockingProject(node.project);
                    setLockPassphrase("");
                    setMenuFor(null);
                  }}
                >
                  {isLocked ? <LockOpen size={13} /> : <Lock size={13} />}
                  {isLocked ? "Lock settings…" : "Lock project…"}
                </button>
              )}
              <button
                type="button"
                onClick={() => {
                  setRenaming({
                    kind: "project",
                    id: node.project.id,
                    value: node.project.name,
                  });
                  setMenuFor(null);
                }}
              >
                <Pencil size={13} /> Rename
              </button>
              <button
                type="button"
                onClick={() => {
                  setMoving(node.project);
                  setMenuFor(null);
                }}
              >
                <FolderInput size={13} /> Move to…
              </button>
              <button
                type="button"
                className="danger"
                onClick={() => {
                  setDeleting(node.project);
                  setMenuFor(null);
                }}
              >
                <Trash2 size={13} /> Delete
              </button>
            </div>
          )}
        </div>

        {hasKids && !isCollapsed && (
          <div className="tree-children">
            {node.children.map((child) => renderNode(child))}
          </div>
        )}
      </div>
    );
  };

  return (
    <aside
      ref={drawerRef}
      className={
        `project-drawer side-${side}` +
        (open ? " open" : " collapsed") +
        (activeDrag ? " is-dragging" : "")
      }
      aria-label="Projects drawer"
      aria-hidden={!open}
    >
      <div className="project-drawer-inner">
        <div className="drawer-section">
        <button
          type="button"
          className={
            "drawer-singularity-btn" +
            (activeSelection.kind === "singularity" ? " active" : "")
          }
          onClick={onSelectSingularity}
        >
          <Sparkles size={15} />
          <span className="tree-name">Singularity</span>
        </button>
      </div>

      {/* Ungrouped header & drop zone to pull projects out of sidebar sections */}
      <div
        data-drop-kind="ungrouped"
        className={
          "drawer-projects-header" +
          (dropTarget?.kind === "group" && dropTarget.groupId === null
            ? " drop-zone-active"
            : "")
        }
      >
        <span>PROJECTS</span>
        <div className="drawer-header-actions">
          <button
            type="button"
            className="tree-icon-btn"
            title="New sidebar section"
            aria-label="New sidebar section"
            onClick={() => {
              setCreatingUnder({
                kind: "group",
                parentId: null,
                parentLabel: "Sidebar",
              });
              setNewName("");
            }}
          >
            <ListPlus size={15} />
          </button>
          <button
            type="button"
            className="tree-icon-btn"
            title="New project"
            aria-label="New project"
            onClick={() => {
              setCreatingUnder({
                kind: "project",
                parentId: null,
                groupId: null,
                parentLabel: "Root",
              });
              setNewName("");
            }}
          >
            <Plus size={15} />
          </button>
        </div>
      </div>

      <div className="drawer-tree-scroll">
        {/* Ungrouped root projects */}
        {ungroupedRoots.map((root) => renderNode(root))}

        {/* Discord-style collapsible sidebar sections */}
        {sortedGroups.map((grp) => {
          const isGrpCollapsed = collapsedGroups.has(grp.id);
          const groupProjects = rootsByGroup.get(grp.id) ?? [];
          const isProjectDropHere =
            dropTarget?.kind === "group" && dropTarget.groupId === grp.id;
          const groupReorderPos =
            dropTarget?.kind === "reorder-group" &&
            dropTarget.targetGroupId === grp.id
              ? dropTarget.position
              : null;
          const isDraggingGroup =
            activeDrag?.kind === "group" && activeDrag.id === grp.id;

          return (
            <div key={grp.id} className="sidebar-group-block">
              <div
                data-drop-kind="group"
                data-drop-id={grp.id}
                onPointerDown={(e) => {
                  if (e.button !== 0 || isInteractiveChild(e.target)) return;
                  pendingDragRef.current = {
                    kind: "group",
                    id: grp.id,
                    label: grp.name,
                    startX: e.clientX,
                    startY: e.clientY,
                    active: false,
                  };
                }}
                className={
                  "sidebar-group-header" +
                  (isDraggingGroup ? " dragging" : "") +
                  (isProjectDropHere ? " drop-zone-active" : "") +
                  (groupReorderPos ? ` drop-${groupReorderPos}` : "")
                }
              >
                <button
                  type="button"
                  className="sidebar-group-toggle"
                  onClick={() => {
                    if (Date.now() < suppressClickUntilRef.current) return;
                    toggleGroupCollapse(grp.id);
                  }}
                >
                  <span className="sidebar-group-name">{grp.name}</span>
                  {isGrpCollapsed ? (
                    <ChevronRight size={13} />
                  ) : (
                    <ChevronDown size={13} />
                  )}
                </button>

                <div className="sidebar-group-actions">
                  <button
                    type="button"
                    className="tree-icon-btn"
                    title={`New project in ${grp.name}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      setCreatingUnder({
                        kind: "project",
                        parentId: null,
                        groupId: grp.id,
                        parentLabel: grp.name,
                      });
                      setNewName("");
                      setGroupMenuFor(null);
                    }}
                  >
                    <Plus size={13} />
                  </button>
                  <button
                    type="button"
                    className="tree-icon-btn"
                    title="Section options"
                    onClick={(e) => {
                      e.stopPropagation();
                      setMenuFor(null);
                      setGroupMenuFor((cur) => (cur === grp.id ? null : grp.id));
                    }}
                  >
                    <MoreHorizontal size={13} />
                  </button>
                </div>

                {groupMenuFor === grp.id && (
                  <div
                    className="tree-context-menu"
                    onMouseLeave={() => setGroupMenuFor(null)}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setCreatingUnder({
                          kind: "project",
                          parentId: null,
                          groupId: grp.id,
                          parentLabel: grp.name,
                        });
                        setNewName("");
                        setGroupMenuFor(null);
                      }}
                    >
                      <FolderPlus size={13} /> New project here
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setRenaming({
                          kind: "group",
                          id: grp.id,
                          value: grp.name,
                        });
                        setGroupMenuFor(null);
                      }}
                    >
                      <Pencil size={13} /> Rename section
                    </button>
                    <button
                      type="button"
                      className="danger"
                      onClick={() => {
                        setDeletingGroup(grp);
                        setGroupMenuFor(null);
                      }}
                    >
                      <Trash2 size={13} /> Delete section
                    </button>
                  </div>
                )}
              </div>

              {!isGrpCollapsed && (
                <div className="sidebar-group-list">
                  {groupProjects.length === 0 ? (
                    <div
                      data-drop-kind="group"
                      data-drop-id={grp.id}
                      className={
                        "sidebar-group-empty" +
                        (isProjectDropHere ? " drop-zone-active" : "")
                      }
                    >
                      Drag projects here
                    </div>
                  ) : (
                    groupProjects.map((node) => renderNode(node))
                  )}
                </div>
              )}
            </div>
          );
        })}

        {roots.length === 0 && sortedGroups.length === 0 && (
          <div className="drawer-empty">
            No projects yet. Type <code>@Name</code> in Prism or click + above.
          </div>
        )}
      </div>
      </div>

      {/* Floating pointer drag ghost */}
      {activeDrag && (
        <div
          className="sidebar-drag-ghost"
          style={{
            left: `${activeDrag.x + 14}px`,
            top: `${activeDrag.y - 16}px`,
          }}
        >
          <strong>{activeDrag.label}</strong>
          {dropTarget && <span className="drag-ghost-action">{dropTarget.label}</span>}
        </div>
      )}

      {creatingUnder && (
        <div className="quanta-modal-scrim" onClick={() => setCreatingUnder(null)}>
          <form
            className="quanta-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!newName.trim()) return;
              if (creatingUnder.kind === "group") {
                await onCreateSidebarGroup(newName.trim());
              } else if (
                creatingUnder.kind === "section" &&
                creatingUnder.projectId
              ) {
                await onCreateSection(creatingUnder.projectId, newName.trim(), {
                  universal: newSectionUniversal,
                });
              } else {
                await onCreateProject(
                  newName.trim(),
                  creatingUnder.parentId,
                  creatingUnder.groupId ?? null,
                );
              }
              setCreatingUnder(null);
              setNewName("");
              setNewSectionUniversal(false);
            }}
          >
            <h3>
              {creatingUnder.kind === "group"
                ? "New sidebar section"
                : creatingUnder.kind === "section"
                  ? `New /section in ${creatingUnder.parentLabel}`
                  : creatingUnder.parentId
                    ? `New subproject in ${creatingUnder.parentLabel}`
                    : creatingUnder.groupId
                      ? `New project in ${creatingUnder.parentLabel}`
                      : "New project"}
            </h3>
            <input
              autoFocus
              className="quanta-input"
              placeholder={
                creatingUnder.kind === "group"
                  ? "Section name (e.g. Work, Games, Information)"
                  : creatingUnder.kind === "section"
                    ? "Section name (e.g. games, tasks)"
                    : "Project name"
              }
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
            />
            {creatingUnder.kind === "section" && (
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
            )}
            <div className="quanta-modal-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setCreatingUnder(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={!newName.trim()}
              >
                Create
              </button>
            </div>
          </form>
        </div>
      )}

      {renaming && (
        <div className="quanta-modal-scrim" onClick={() => setRenaming(null)}>
          <form
            className="quanta-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!renaming.value.trim()) return;
              if (renaming.kind === "group") {
                await onRenameSidebarGroup(renaming.id, renaming.value.trim());
              } else {
                await onRenameProject(renaming.id, renaming.value.trim());
              }
              setRenaming(null);
            }}
          >
            <h3>
              {renaming.kind === "group" ? "Rename sidebar section" : "Rename project"}
            </h3>
            <input
              autoFocus
              className="quanta-input"
              value={renaming.value}
              onChange={(e) =>
                setRenaming({ ...renaming, value: e.target.value })
              }
            />
            <div className="quanta-modal-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setRenaming(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={!renaming.value.trim()}
              >
                Save
              </button>
            </div>
          </form>
        </div>
      )}

      {moving && (
        <div className="quanta-modal-scrim" onClick={() => setMoving(null)}>
          <div className="quanta-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Move &ldquo;{moving.name}&rdquo; to…</h3>
            <div className="move-target-list">
              <button
                type="button"
                className="move-target-item"
                onClick={async () => {
                  await onArrangeProject({
                    projectId: moving.id,
                    parentId: null,
                    groupId: null,
                  });
                  setMoving(null);
                }}
              >
                Top level (ungrouped)
              </button>
              {sortedGroups.map((g) => (
                <button
                  key={g.id}
                  type="button"
                  className="move-target-item"
                  onClick={async () => {
                    await onArrangeProject({
                      projectId: moving.id,
                      parentId: null,
                      groupId: g.id,
                    });
                    setMoving(null);
                  }}
                >
                  Section: {g.name}
                </button>
              ))}
              {flat
                .filter((n) => canDropProjectOnTarget(moving.id, n.project.id, projects))
                .map((n) => (
                  <button
                    key={n.project.id}
                    type="button"
                    className="move-target-item"
                    onClick={async () => {
                      await onMoveProject(moving.id, n.project.id);
                      setMoving(null);
                    }}
                  >
                    Inside: {n.fullPath}
                  </button>
                ))}
            </div>
            <div className="quanta-modal-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setMoving(null)}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {deleting && (
        <div className="quanta-modal-scrim" onClick={() => setDeleting(null)}>
          <div className="quanta-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Delete &ldquo;{deleting.name}&rdquo;?</h3>
            <p className="modal-body-text">
              This removes the project, its subprojects, sections, and any quanta
              exclusive to it across all synced devices.
            </p>
            <div className="quanta-modal-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setDeleting(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={async () => {
                  await onDeleteProject(deleting.id);
                  setDeleting(null);
                }}
              >
                Delete
              </button>
            </div>
          </div>
        </div>
      )}

      {lockingProject && onSetProjectLock && (
        <div
          className="quanta-modal-scrim"
          onClick={() => setLockingProject(null)}
        >
          <form
            className="quanta-modal"
            onClick={(e) => e.stopPropagation()}
            onSubmit={async (e) => {
              e.preventDefault();
              if (!lockPassphrase.trim() && !lockingProject.locked) return;
              await onSetProjectLock(lockingProject.id, {
                locked: true,
                passphrase: lockPassphrase.trim() || undefined,
              });
              setLockingProject(null);
              setLockPassphrase("");
            }}
          >
            <h3>
              {lockingProject.locked
                ? `Lock settings for "${lockingProject.name}"`
                : `Lock "${lockingProject.name}"`}
            </h3>
            <p className="modal-body-text">
              Locked projects still accept new quanta from Prism with zero
              friction, but opening them requires Touch ID / biometrics or this
              passphrase.
            </p>
            <input
              autoFocus
              type="password"
              className="quanta-input"
              placeholder={
                lockingProject.locked
                  ? "New passphrase (optional to update)"
                  : "Set passphrase"
              }
              value={lockPassphrase}
              onChange={(e) => setLockPassphrase(e.target.value)}
            />
            <div className="quanta-modal-actions">
              {lockingProject.locked && (
                <button
                  type="button"
                  className="btn-danger"
                  onClick={async () => {
                    await onSetProjectLock(lockingProject.id, { locked: false });
                    setLockingProject(null);
                    setLockPassphrase("");
                  }}
                >
                  Remove lock
                </button>
              )}
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setLockingProject(null)}
              >
                Cancel
              </button>
              <button
                type="submit"
                className="btn-primary"
                disabled={!lockingProject.locked && !lockPassphrase.trim()}
              >
                {lockingProject.locked ? "Update passphrase" : "Lock project"}
              </button>
            </div>
          </form>
        </div>
      )}

      {deletingGroup && (
        <div
          className="quanta-modal-scrim"
          onClick={() => setDeletingGroup(null)}
        >
          <div className="quanta-modal" onClick={(e) => e.stopPropagation()}>
            <h3>Delete section &ldquo;{deletingGroup.name}&rdquo;?</h3>
            <p className="modal-body-text">
              Projects inside this section will not be deleted — they will move
              to your top-level ungrouped projects list.
            </p>
            <div className="quanta-modal-actions">
              <button
                type="button"
                className="btn-ghost"
                onClick={() => setDeletingGroup(null)}
              >
                Cancel
              </button>
              <button
                type="button"
                className="btn-danger"
                onClick={async () => {
                  await onDeleteSidebarGroup(deletingGroup.id);
                  setDeletingGroup(null);
                }}
              >
                Delete section
              </button>
            </div>
          </div>
        </div>
      )}
    </aside>
  );
}
