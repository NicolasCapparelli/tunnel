import { afterEach, beforeEach, describe, expect, it } from "vitest";
import initSqlJs from "sql.js/dist/sql-asm.js";
import { EntanglementDb, SqlJsExecutor } from "@entanglement/core";
import {
  arrangeProject,
  buildProjectTree,
  collectDescendantProjectIds,
  completeTaskQuanta,
  createProject,
  createQuanta,
  createSection,
  createSidebarGroup,
  deleteProject,
  deleteQuanta,
  deleteSection,
  deleteSidebarGroup,
  editQuanta,
  hashProjectPassphrase,
  importLegacySingularity,
  isQuantaExpired,
  mergeLocalQuantaDump,
  moveProject,
  purgeExpiredQuanta,
  quantaItems,
  quantaProjects,
  quantaRoutes,
  quantaSchema,
  quantaSections,
  quantaSidebarGroups,
  renameProject,
  renameSection,
  renameSidebarGroup,
  reorderSidebarGroups,
  restoreTaskQuanta,
  setProjectDefaultSection,
  setProjectLock,
  togglePinQuanta,
  updateQuantaRoutes,
  uploadPendingBlobs,
  verifyProjectPassphrase,
  type QuantaAttachment,
} from "../packages/shared/src/quanta";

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

describe("Quanta SQLite Entanglement model", () => {
  it("creates nested projects with default Ideas section and prevents cycles on move", async () => {
    const { project: root } = await createProject(db, { name: "Quanta" });
    const { project: sub } = await createProject(db, { name: "Mobile", parentId: root.id });
    const { project: leaf } = await createProject(db, { name: "Auth", parentId: sub.id });

    const all = await db.query(quantaProjects).get();
    const tree = buildProjectTree(all);
    expect(tree.byId.get(leaf.id)?.fullPath).toBe("Quanta / Mobile / Auth");
    expect(collectDescendantProjectIds(root.id, all)).toEqual([root.id, sub.id, leaf.id]);

    await expect(moveProject(db, root.id, leaf.id)).rejects.toThrow("inside itself");
    await renameProject(db, leaf.id, "OAuth");
    expect((await db.get(quantaProjects, leaf.id))?.name).toBe("OAuth");

    const sections = await db
      .query(quantaSections)
      .where("projectId", { isEqualTo: root.id })
      .get();
    expect(sections.map((s) => s.name)).toEqual(["Ideas"]);
  });

  it("creates multi-routed quanta, on-the-fly projects/sections, edits, and deletes cleanly", async () => {
    const { project: p1 } = await createProject(db, { name: "Quanta" });
    const q = await createQuanta(db, {
      text: "Unify auth flow",
      routes: [
        { projectId: p1.id, sectionName: "Architecture" },
        { createProject: { name: "Server", parentId: null }, sectionName: "Ideas" },
      ],
    });
    expect(q.inSingularity).toBe(false);

    const projects = await db.query(quantaProjects).get();
    const serverProj = projects.find((p) => p.name === "Server");
    expect(serverProj).toBeTruthy();

    const routes = await db.query(quantaRoutes).where("quantaId", { isEqualTo: q.id }).get();
    expect(routes).toHaveLength(2);

    await editQuanta(db, q.id, "Unify token auth flow");
    expect((await db.get(quantaItems, q.id))?.text).toBe("Unify token auth flow");

    // Deleting one project keeps the multi-routed quanta alive in the other project!
    await deleteProject(db, serverProj!.id);
    expect(await db.get(quantaItems, q.id)).toBeTruthy();
    expect(await db.query(quantaRoutes).where("quantaId", { isEqualTo: q.id }).get()).toHaveLength(1);

    // Deleting the last remaining project deletes exclusive quanta.
    await deleteProject(db, p1.id);
    expect(await db.get(quantaItems, q.id)).toBeNull();
  });

  it("manages sections safely without losing quanta on section delete", async () => {
    const { project, defaultSection } = await createProject(db, { name: "Quanta" });
    const bugs = await createSection(db, project.id, "Bugs");
    const q = await createQuanta(db, {
      text: "Fix drawer flicker",
      routes: [{ projectId: project.id, sectionId: bugs.id }],
    });

    await renameSection(db, bugs.id, "Issues");
    expect((await db.get(quantaSections, bugs.id))?.name).toBe("Issues");

    await setProjectDefaultSection(db, project.id, "Issues");
    expect((await db.get(quantaProjects, project.id))?.defaultSectionName).toBe("Issues");

    // Deleting current default section reassigns routes & default to sibling
    await deleteSection(db, bugs.id);
    const remainingRoutes = await db.query(quantaRoutes).where("quantaId", { isEqualTo: q.id }).get();
    expect(remainingRoutes[0].sectionId).toBe(defaultSection.id);
    expect((await db.get(quantaProjects, project.id))?.defaultSectionName).toBe("Ideas");

    // Cannot delete the final remaining section
    await expect(deleteSection(db, defaultSection.id)).rejects.toThrow("at least one section");

    // Moving routes to empty puts quanta back in Singularity
    await updateQuantaRoutes(db, q.id, { routes: [], inSingularity: true });
    expect((await db.get(quantaItems, q.id))?.inSingularity).toBe(true);

    await deleteQuanta(db, q.id);
    expect(await db.get(quantaItems, q.id)).toBeNull();
  });

  it("idempotently migrates legacy mobile Singularity data", async () => {
    const dump = {
      raw: [{ id: "raw-1", text: "Random thought", createdAt: 100, sourceDevice: "Pixel" }],
      spaces: [{ id: "sp-1", name: "Game Dev", createdAt: 50, updatedAt: 90 }],
      entries: [
        {
          id: "ent-1",
          spaceId: "sp-1",
          title: "Shader idea",
          body: "Shader idea\nUse signed distance fields",
          createdAt: 120,
          updatedAt: 120,
        },
        {
          id: "ent-2",
          spaceId: "sp-1",
          title: "Legacy title",
          body: "Separate body",
          createdAt: 130,
          updatedAt: 130,
        },
      ],
    };

    const first = await importLegacySingularity(db, dump);
    expect(first).toEqual({ projectsImported: 1, quantaImported: 3, skippedExisting: 0 });

    const second = await importLegacySingularity(db, dump);
    expect(second).toEqual({ projectsImported: 0, quantaImported: 0, skippedExisting: 4 });

    const rawItem = await db.get(quantaItems, "raw-1");
    expect(rawItem?.inSingularity).toBe(true);

    const ent1 = await db.get(quantaItems, "ent-1");
    expect(ent1?.text).toBe("Shader idea\nUse signed distance fields");
    expect(ent1?.inSingularity).toBe(false);

    const ent2 = await db.get(quantaItems, "ent-2");
    expect(ent2?.text).toBe("Legacy title\nSeparate body");
  });

  it("manages sidebar sections and drag-and-drop project arrangement", async () => {
    const g1 = await createSidebarGroup(db, { name: "Work" });
    const g2 = await createSidebarGroup(db, { name: "Personal" });
    await renameSidebarGroup(db, g1.id, "Information");
    await reorderSidebarGroups(db, [g2.id, g1.id]);

    const groups = (await db.query(quantaSidebarGroups).get()).sort(
      (a, b) => a.sortOrder - b.sortOrder,
    );
    expect(groups.map((g) => g.name)).toEqual(["Personal", "Information"]);

    const { project: a } = await createProject(db, { name: "Alpha" });
    const { project: b } = await createProject(db, { name: "Beta" });
    const { project: c } = await createProject(db, {
      name: "Gamma",
      groupId: g1.id,
    });

    await arrangeProject(db, {
      projectId: b.id,
      parentId: null,
      groupId: null,
      beforeProjectId: a.id,
    });
    let all = await db.query(quantaProjects).get();
    const ungrouped = all
      .filter((p) => !p.parentId && !p.groupId)
      .sort((x, y) => x.sortOrder - y.sortOrder);
    expect(ungrouped.map((p) => p.name)).toEqual(["Beta", "Alpha"]);

    await arrangeProject(db, {
      projectId: a.id,
      parentId: null,
      groupId: g1.id,
      beforeProjectId: c.id,
    });
    all = await db.query(quantaProjects).get();
    const inG1 = all
      .filter((p) => !p.parentId && p.groupId === g1.id)
      .sort((x, y) => x.sortOrder - y.sortOrder);
    expect(inG1.map((p) => p.name)).toEqual(["Alpha", "Gamma"]);

    await arrangeProject(db, {
      projectId: c.id,
      parentId: a.id,
      groupId: null,
    });
    expect((await db.get(quantaProjects, c.id))?.parentId).toBe(a.id);
    expect((await db.get(quantaProjects, c.id))?.groupId).toBeNull();

    await expect(
      arrangeProject(db, { projectId: a.id, parentId: c.id, groupId: null }),
    ).rejects.toThrow("inside itself");

    await deleteSidebarGroup(db, g1.id);
    expect(await db.get(quantaSidebarGroups, g1.id)).toBeNull();
    expect((await db.get(quantaProjects, a.id))?.groupId).toBeNull();
  });

  it("keeps project sections unique by default and propagates universal sections across existing & future projects", async () => {
    const { project: muon } = await createProject(db, { name: "muon-games" });
    const { project: other } = await createProject(db, { name: "Quanta" });

    // Project-unique section: ONLY on muon-games
    await createSection(db, muon.id, "games");
    const muonSecs = await db
      .query(quantaSections)
      .where("projectId", { isEqualTo: muon.id })
      .get();
    const otherSecs = await db
      .query(quantaSections)
      .where("projectId", { isEqualTo: other.id })
      .get();
    expect(muonSecs.some((s) => s.name === "games")).toBe(true);
    expect(otherSecs.some((s) => s.name === "games")).toBe(false);

    // Universal section: propagates to all existing projects AND future projects
    await createSection(db, muon.id, "Roadmap", { universal: true });
    const otherAfter = await db
      .query(quantaSections)
      .where("projectId", { isEqualTo: other.id })
      .get();
    expect(otherAfter.some((s) => s.name === "Roadmap" && s.isUniversal)).toBe(true);

    const { project: brandNew } = await createProject(db, { name: "BrandNew" });
    const brandNewSecs = await db
      .query(quantaSections)
      .where("projectId", { isEqualTo: brandNew.id })
      .get();
    expect(brandNewSecs.some((s) => s.name === "Roadmap" && s.isUniversal)).toBe(true);
    expect(brandNewSecs.some((s) => s.name === "games")).toBe(false);
  });

  it("supports locked project passphrases, pinning, check-off tasks with undo, and disappearing quanta purge", async () => {
    const { project: secret } = await createProject(db, { name: "Vault" });

    const hash = hashProjectPassphrase("quantum-42");
    expect(verifyProjectPassphrase("quantum-42", hash)).toBe(true);
    expect(verifyProjectPassphrase("wrong", hash)).toBe(false);

    await setProjectLock(db, secret.id, { locked: true, passphrase: "secret-pass" });
    const lockedRec = await db.get(quantaProjects, secret.id);
    expect(lockedRec?.locked).toBe(true);
    expect(verifyProjectPassphrase("secret-pass", lockedRec?.lockPassphraseHash)).toBe(true);

    // Sending quanta into a locked project still works seamlessly
    const task = await createQuanta(db, {
      text: "Rotate keys",
      routes: [{ projectId: secret.id }],
      kind: "task",
      pinned: true,
    });
    expect(task.kind).toBe("task");
    expect(task.pinned).toBe(true);

    const unpinned = await togglePinQuanta(db, task.id);
    expect(unpinned).toBe(false);

    // Check off task -> leaves project; undo restores it
    const prev = await completeTaskQuanta(db, task.id);
    expect(prev.previousRoutes).toHaveLength(1);
    const routesAfterCheck = await db
      .query(quantaRoutes)
      .where("quantaId", { isEqualTo: task.id })
      .get();
    expect(routesAfterCheck).toHaveLength(0);
    expect((await db.get(quantaItems, task.id))?.completedAt).toBeTruthy();

    await restoreTaskQuanta(db, task.id, prev.previousRoutes, prev.previousInSingularity);
    const routesRestored = await db
      .query(quantaRoutes)
      .where("quantaId", { isEqualTo: task.id })
      .get();
    expect(routesRestored).toHaveLength(1);
    expect((await db.get(quantaItems, task.id))?.completedAt).toBeNull();

    // Disappearing quanta auto-purge
    const expired = await createQuanta(db, {
      text: "Temp OTP 9912",
      kind: "ephemeral",
      expiresAt: Date.now() - 1000,
    });
    expect(isQuantaExpired(expired)).toBe(true);
    const purged = await purgeExpiredQuanta(db);
    expect(purged).toBe(1);
    expect(await db.get(quantaItems, expired.id)).toBeNull();
  });

  it("moves a project out of its sidebar section when nesting, after its new siblings", async () => {
    const group = await createSidebarGroup(db, { name: "Work" });
    const { project: root } = await createProject(db, { name: "Root" });
    const { project: first } = await createProject(db, { name: "First", parentId: root.id });
    const { project: moved } = await createProject(db, { name: "Moved", groupId: group.id });
    await moveProject(db, moved.id, root.id);
    const after = (await db.get(quantaProjects, moved.id))!;
    expect(after.parentId).toBe(root.id);
    expect(after.groupId).toBeNull();
    expect(after.sortOrder).toBeGreaterThan(first.sortOrder);
  });

  it("carries sidebar sections over when merging a local database", async () => {
    const at = { sortOrder: 0, createdAt: 1, updatedAt: 1 };
    const project = { parentId: null, defaultSectionName: "Ideas", ...at };
    await mergeLocalQuantaDump(db, {
      sidebarGroups: [{ id: "grp-1", name: "Work", ...at }],
      projects: [
        { id: "p-1", name: "Grouped", groupId: "grp-1", ...project },
        { id: "p-2", name: "Dangling", groupId: "grp-gone", ...project },
      ],
      sections: [],
      items: [],
      routes: [],
    });
    expect((await db.get(quantaSidebarGroups, "grp-1"))?.name).toBe("Work");
    expect((await db.get(quantaProjects, "p-1"))?.groupId).toBe("grp-1");
    expect((await db.get(quantaProjects, "p-2"))?.groupId).toBeNull();
  });
});

describe("uploadPendingBlobs", () => {
  const att = (blobId: string): QuantaAttachment => ({
    id: `att-${blobId}`,
    blobId,
    name: `${blobId}.txt`,
    mimeType: "text/plain",
    size: 1,
    sha256: "0".repeat(64),
    kind: "file",
  });

  it("uploads only what the server is missing and remembers it", async () => {
    const uploaded: string[] = [];
    const onServer = new Set(["known"]);
    const checks: string[] = [];
    const run = () =>
      uploadPendingBlobs({
        attachments: [att("known"), att("remote"), att("elsewhere"), att("mine"), att("mine")],
        onServer,
        readLocal: async (a) => (a.blobId === "mine" ? new Uint8Array([1]) : null),
        blobs: {
          exists: async (id) => (checks.push(id), id === "remote"),
          upload: async ({ blobId }) => void uploaded.push(blobId),
        },
      });
    expect(await run()).toBe(true);
    expect(uploaded).toEqual(["mine"]);
    expect([...onServer].sort()).toEqual(["known", "mine", "remote"]);
    expect(checks).toEqual(["remote", "elsewhere", "mine"]);
    expect(await run()).toBe(false);
  });

  it("stops while offline and keeps going past one rejected file", async () => {
    const onServer = new Set<string>();
    let calls = 0;
    const readLocal = async () => new Uint8Array([1]);
    await uploadPendingBlobs({
      attachments: [att("a"), att("b")],
      onServer,
      readLocal,
      blobs: {
        exists: async () => {
          calls++;
          throw new Error("offline");
        },
        upload: async () => {},
      },
    });
    expect(calls).toBe(1);
    await uploadPendingBlobs({
      attachments: [att("bad"), att("good")],
      onServer,
      readLocal,
      blobs: {
        exists: async () => false,
        upload: async ({ blobId }) => {
          if (blobId === "bad") throw new Error("rejected");
        },
      },
    });
    expect([...onServer]).toEqual(["good"]);
  });
});
