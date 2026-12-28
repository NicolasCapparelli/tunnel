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
 * - Dragging a sidebar section header above/below another section header to reorder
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

  for (const r of rects) {
    if (pointerY < r.top || pointerY > r.bottom) continue;
    const height = Math.max(1, r.bottom - r.top);
    const rel = (pointerY - r.top) / height;

    if (dragging.kind === "group") {
      if (r.kind === "group" && r.groupId !== dragging.groupId) {
        const position = rel < 0.5 ? "before" : "after";
        return {
          kind: "reorder-group",
          targetGroupId: r.groupId,
          position,
          label:
            position === "before"
              ? `Move section above ${r.groupName}`
              : `Move section below ${r.groupName}`,
        };
      }
      continue;
    }

    // Dragging a project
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
