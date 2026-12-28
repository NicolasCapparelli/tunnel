import {
  collectDescendantProjectIds,
  type ProjectRecord,
  type SidebarGroupRecord,
} from "./quanta";

export type SidebarDropRect =
  | {
      kind: "ungrouped";
      top: number;
      bottom: number;
    }
  | {
      kind: "group";
      groupId: string;
      groupName: string;
      top: number;
      bottom: number;
    }
  | {
      kind: "project";
      project: ProjectRecord;
      top: number;
      bottom: number;
    };

export type ResolvedSidebarDrop =
  | {
      kind: "project";
      targetProject: ProjectRecord;
      position: "before" | "inside" | "after";
      label: string;
    }
  | {
      kind: "group";
      groupId: string | null;
      label: string;
    }
  | {
      kind: "reorder-group";
      targetGroupId: string;
      position: "before" | "after";
      label: string;
    };

export interface ArrangeProjectCommand {
  projectId: string;
  parentId: string | null;
  groupId: string | null;
  beforeProjectId?: string | null;
  afterProjectId?: string | null;
}

export function canDropProjectOnTarget(
  draggedProjectId: string,
  targetProjectId: string,
  allProjects: readonly ProjectRecord[],
): boolean {
  if (draggedProjectId === targetProjectId) return false;
  const descendants = collectDescendantProjectIds(draggedProjectId, allProjects);
  return !descendants.includes(targetProjectId);
}

/**
 * Pure geometric hit-test for sidebar drag-and-drop (shared by Desktop Pointer Events
 * and Mobile Touch Responder). Supports:
 * - Dropping a project above (top 26%), inside (middle 48%), or below (bottom 26%) another project
 * - Dropping a project onto any sidebar section header or empty section drop box
 * - Dropping a project onto the ungrouped PROJECTS area to pull it out of a section
 * - Dragging a whole sidebar section between the others (`rects` must be in list order)
 */
export function resolveSidebarDrop(options: {
  pointerY: number;
  dragging:
    | { kind: "project"; projectId: string }
    | { kind: "group"; groupId: string };
  rects: readonly SidebarDropRect[];
  allProjects: readonly ProjectRecord[];
}): ResolvedSidebarDrop | null {
  const { pointerY, dragging, rects, allProjects } = options;
  if (dragging.kind === "group") return resolveGroupDrop(pointerY, dragging.groupId, rects);

  for (const r of rects) {
    if (pointerY < r.top || pointerY > r.bottom) continue;
    const height = Math.max(1, r.bottom - r.top);
    const rel = (pointerY - r.top) / height;

    if (r.kind === "ungrouped") {
      return {
        kind: "group",
        groupId: null,
        label: "Move to Ungrouped",
      };
    }
    if (r.kind === "group") {
      return {
        kind: "group",
        groupId: r.groupId,
        label: `Move into ${r.groupName}`,
      };
    }
    if (r.kind === "project") {
      if (!canDropProjectOnTarget(dragging.projectId, r.project.id, allProjects)) {
        return null;
      }
      if (rel < 0.26) {
        return {
          kind: "project",
          targetProject: r.project,
          position: "before",
          label: `Above ${r.project.name}`,
        };
      }
      if (rel > 0.74) {
        return {
          kind: "project",
          targetProject: r.project,
          position: "after",
          label: `Below ${r.project.name}`,
        };
      }
      return {
        kind: "project",
        targetProject: r.project,
        position: "inside",
        label: `Nest inside ${r.project.name}`,
      };
    }
  }
  return null;
}

/**
 * A section takes its projects along, so it lands between whole sections: the pointer counts
 * against the middle of each one, header and projects together. Null where nothing would move.
 */
function resolveGroupDrop(
  pointerY: number,
  draggedGroupId: string,
  rects: readonly SidebarDropRect[],
): ResolvedSidebarDrop | null {
  const spans: { id: string; name: string; top: number; bottom: number }[] = [];
  for (const r of rects) {
    const current = spans.at(-1);
    if (r.kind === "group" && r.groupId !== current?.id) {
      spans.push({ id: r.groupId, name: r.groupName, top: r.top, bottom: r.bottom });
    } else if (current && r.kind !== "ungrouped") {
      current.bottom = r.bottom;
    }
  }
  const from = spans.findIndex((s) => s.id === draggedGroupId);
  const slot = spans.filter((s) => (s.top + s.bottom) / 2 < pointerY).length;
  if (from < 0 || slot === from || slot === from + 1) return null;

  const position = slot < spans.length ? "before" : "after";
  const target = spans[Math.min(slot, spans.length - 1)];
  return {
    kind: "reorder-group",
    targetGroupId: target.id,
    position,
    label: `${position === "before" ? "Above" : "Below"} ${target.name}`,
  };
}

/** Converts a resolved drop target into the exact `arrangeProject` parameters. */
export function buildProjectDropCommand(options: {
  draggedProjectId: string;
  drop: Extract<ResolvedSidebarDrop, { kind: "project" | "group" }>;
  validGroupIds: ReadonlySet<string>;
}): ArrangeProjectCommand {
  const { draggedProjectId, drop, validGroupIds } = options;

  if (drop.kind === "group") {
    return {
      projectId: draggedProjectId,
      parentId: null,
      groupId: drop.groupId,
    };
  }

  if (drop.position === "inside") {
    return {
      projectId: draggedProjectId,
      parentId: drop.targetProject.id,
      groupId: null,
    };
  }

  const targetParent = drop.targetProject.parentId ?? null;
  const targetGroup = targetParent
    ? null
    : drop.targetProject.groupId && validGroupIds.has(drop.targetProject.groupId)
      ? drop.targetProject.groupId
      : null;

  return {
    projectId: draggedProjectId,
    parentId: targetParent,
    groupId: targetGroup,
    ...(drop.position === "before"
      ? { beforeProjectId: drop.targetProject.id }
      : { afterProjectId: drop.targetProject.id }),
  };
}

/** Reorders sidebar group IDs given a dragged group and a resolved reorder target. */
export function buildGroupReorderIds(options: {
  draggedGroupId: string;
  targetGroupId: string;
  position: "before" | "after";
  sortedGroups: readonly SidebarGroupRecord[];
}): string[] | null {
  const ids = options.sortedGroups
    .map((g) => g.id)
    .filter((id) => id !== options.draggedGroupId);
  const idx = ids.indexOf(options.targetGroupId);
  if (idx < 0) return null;
  const insertAt = options.position === "before" ? idx : idx + 1;
  ids.splice(insertAt, 0, options.draggedGroupId);
  return ids;
}
