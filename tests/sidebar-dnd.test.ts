import { afterEach, beforeEach, describe, expect, it } from "vitest";
import initSqlJs from "sql.js/dist/sql-asm.js";
import { EntanglementDb, SqlJsExecutor } from "@entanglement/core";
import {
  arrangeProject,
  createProject,
  createSidebarGroup,
  quantaProjects,
  quantaSchema,
  quantaSidebarGroups,
  reorderSidebarGroups,
} from "../packages/shared/src/quanta";
import {
  buildGroupReorderIds,
  buildProjectDropCommand,
  resolveSidebarDrop,
  type SidebarDropRect,
} from "../packages/shared/src/sidebar-dnd";

let db: EntanglementDb;

beforeEach(async () => {
  const SQL = await initSqlJs();
  db = await EntanglementDb.open({
    executor: new SqlJsExecutor(new SQL.Database()),
    schema: quantaSchema,
  });
});

afterEach(async () => {
  await db.close();
});

describe("Sidebar drag-and-drop hit testing + SQLite execution", () => {
  it("drops a project onto a brand-new empty section, nests inside another project, reorders above/below, and pulls out to ungrouped", async () => {
    const { project: alpha } = await createProject(db, { name: "Alpha" });
    const { project: beta } = await createProject(db, { name: "Beta" });
    const info = await createSidebarGroup(db, { name: "Information" });
    const work = await createSidebarGroup(db, { name: "Work" });

    const validGroupIds = new Set([info.id, work.id]);
    let all = await db.query(quantaProjects).get();

    const rects: SidebarDropRect[] = [
      { kind: "ungrouped", top: 60, bottom: 90 },
      { kind: "project", project: alpha, top: 92, bottom: 126 },
      { kind: "project", project: beta, top: 128, bottom: 162 },
      { kind: "group", groupId: info.id, groupName: info.name, top: 170, bottom: 200 },
      { kind: "group", groupId: info.id, groupName: info.name, top: 202, bottom: 236 }, // empty drop box
      { kind: "group", groupId: work.id, groupName: work.name, top: 244, bottom: 274 },
    ];

    // 1. Drop Alpha onto the brand-new empty Information section's drop box
    const dropIntoNewSec = resolveSidebarDrop({
      pointerY: 220,
      dragging: { kind: "project", projectId: alpha.id },
      rects,
      allProjects: all,
    });
    expect(dropIntoNewSec).toEqual({
      kind: "group",
      groupId: info.id,
      label: "Move into Information",
    });
    await arrangeProject(
      db,
      buildProjectDropCommand({
        draggedProjectId: alpha.id,
        drop: dropIntoNewSec as Extract<NonNullable<typeof dropIntoNewSec>, { kind: "group" }>,
        validGroupIds,
      }),
    );

    const alphaAfterSec = (await db.get(quantaProjects, alpha.id))!;
    expect(alphaAfterSec.groupId).toBe(info.id);
    expect(alphaAfterSec.parentId).toBeNull();

    // 2. Drop Beta onto the MIDDLE of Alpha -> nests Beta inside Alpha!
    all = await db.query(quantaProjects).get();
    const rects2: SidebarDropRect[] = [
      { kind: "ungrouped", top: 60, bottom: 90 },
      { kind: "project", project: beta, top: 92, bottom: 126 },
      { kind: "group", groupId: info.id, groupName: info.name, top: 140, bottom: 170 },
      { kind: "project", project: alphaAfterSec, top: 172, bottom: 206 },
    ];
    const dropInsideAlpha = resolveSidebarDrop({
      pointerY: 189, // exact middle of [172, 206]
      dragging: { kind: "project", projectId: beta.id },
      rects: rects2,
      allProjects: all,
    });
    expect(dropInsideAlpha?.kind).toBe("project");
    expect(dropInsideAlpha && dropInsideAlpha.kind === "project" && dropInsideAlpha.position).toBe("inside");
    await arrangeProject(
      db,
      buildProjectDropCommand({
        draggedProjectId: beta.id,
        drop: dropInsideAlpha as Extract<NonNullable<typeof dropInsideAlpha>, { kind: "project" }>,
        validGroupIds,
      }),
    );

    const betaNested = (await db.get(quantaProjects, beta.id))!;
    expect(betaNested.parentId).toBe(alpha.id);
    expect(betaNested.groupId).toBeNull();

    // 3. Cannot drop Alpha onto its own child Beta
    all = await db.query(quantaProjects).get();
    const illegalDrop = resolveSidebarDrop({
      pointerY: 225,
      dragging: { kind: "project", projectId: alpha.id },
      rects: [{ kind: "project", project: betaNested, top: 210, bottom: 244 }],
      allProjects: all,
    });
    expect(illegalDrop).toBeNull();

    // 4. Drag Beta out of Alpha directly ABOVE Alpha inside Information!
    const dropAboveAlpha = resolveSidebarDrop({
      pointerY: 175, // top 26% of [172, 206]
      dragging: { kind: "project", projectId: beta.id },
      rects: rects2,
      allProjects: all,
    });
    expect(dropAboveAlpha && dropAboveAlpha.kind === "project" && dropAboveAlpha.position).toBe("before");
    await arrangeProject(
      db,
      buildProjectDropCommand({
        draggedProjectId: beta.id,
        drop: dropAboveAlpha as Extract<NonNullable<typeof dropAboveAlpha>, { kind: "project" }>,
        validGroupIds,
      }),
    );

    all = await db.query(quantaProjects).get();
    const inInfo = all
      .filter((p) => !p.parentId && p.groupId === info.id)
      .sort((a, b) => a.sortOrder - b.sortOrder);
    expect(inInfo.map((p) => p.name)).toEqual(["Beta", "Alpha"]);

    // 5. Drag Beta onto ungrouped PROJECTS header -> pulls out of Information!
    const dropOut = resolveSidebarDrop({
      pointerY: 75,
      dragging: { kind: "project", projectId: beta.id },
      rects: rects2,
      allProjects: all,
    });
    expect(dropOut).toEqual({
      kind: "group",
      groupId: null,
      label: "Move to Ungrouped",
    });
    await arrangeProject(
      db,
      buildProjectDropCommand({
        draggedProjectId: beta.id,
        drop: dropOut as Extract<NonNullable<typeof dropOut>, { kind: "group" }>,
        validGroupIds,
      }),
    );
    expect((await db.get(quantaProjects, beta.id))?.groupId).toBeNull();

    // 6. Drag Work section above Information section -> reorders sections
    const reorderDrop = resolveSidebarDrop({
      pointerY: 176, // top half of [170, 200]
      dragging: { kind: "group", groupId: work.id },
      rects,
      allProjects: all,
    });
    expect(reorderDrop?.kind).toBe("reorder-group");
    const nextIds = buildGroupReorderIds({
      draggedGroupId: work.id,
      targetGroupId: info.id,
      position: "before",
      sortedGroups: [info, work],
    });
    expect(nextIds).toEqual([work.id, info.id]);
    await reorderSidebarGroups(db, nextIds!);
    const reordered = (await db.query(quantaSidebarGroups).get()).sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );
    expect(reordered.map((g) => g.name)).toEqual(["Work", "Information"]);
  });

  it("drops a dragged section between whole sections, never inside one", async () => {
    const { project } = await createProject(db, { name: "Alpha" });
    const group = (id: string, top: number, bottom: number): SidebarDropRect => ({
      kind: "group",
      groupId: id,
      groupName: id.toUpperCase(),
      top,
      bottom,
    });
    const rects: SidebarDropRect[] = [
      { kind: "ungrouped", top: 0, bottom: 30 },
      { kind: "project", project, top: 30, bottom: 70 },
      group("a", 70, 100),
      { kind: "project", project, top: 100, bottom: 200 },
      group("b", 200, 230),
      group("b", 230, 260), // its empty drop box
      group("c", 260, 290),
    ];
    const drop = (groupId: string, pointerY: number) => {
      const found = resolveSidebarDrop({
        pointerY,
        dragging: { kind: "group", groupId },
        rects,
        allProjects: [project],
      });
      return found?.kind === "reorder-group"
        ? `${found.position} ${found.targetGroupId}`
        : found;
    };
    // Over the projects of A: the upper half lands above it, the lower half below it.
    expect(drop("c", 110)).toBe("before a");
    expect(drop("c", 180)).toBe("before b");
    // Anywhere above the first section or past the last one still counts.
    expect(drop("c", 5)).toBe("before a");
    expect(drop("a", 400)).toBe("after c");
    // Where it already is.
    expect(drop("a", 150)).toBeNull();
    expect(drop("b", 180)).toBeNull();
  });
});
