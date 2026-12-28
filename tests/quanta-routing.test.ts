import { describe, expect, it } from "vitest";
import {
  buildSegmentsFromPositionedPills,
  detectActiveTrigger,
  findContextProjectForSection,
  getAutocompleteOptions,
  makeDevicePill,
  makeProjectPill,
  makeSectionPill,
  makeSingularityPill,
  reconcilePositionedPills,
  resolveComposerSegments,
  type RoutingCatalog,
  type RoutingPill,
} from "../packages/shared/src/routing";
import type { ProjectRecord, SectionRecord } from "../packages/shared/src/quanta";

const projects: ProjectRecord[] = [
  {
    id: "p-quanta",
    name: "Quanta",
    parentId: null,
    defaultSectionName: "Ideas",
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: "p-quanta-auth",
    name: "Auth",
    parentId: "p-quanta",
    defaultSectionName: "Tasks",
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: "p-web",
    name: "Website",
    parentId: null,
    defaultSectionName: "Ideas",
    sortOrder: 1,
    createdAt: 1,
    updatedAt: 1,
  },
  {
    id: "p-web-auth",
    name: "Auth",
    parentId: "p-web",
    defaultSectionName: "Ideas",
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  },
];

const sections: SectionRecord[] = [
  { id: "s-q-ideas", projectId: "p-quanta", name: "Ideas", sortOrder: 0, createdAt: 1, updatedAt: 1 },
  { id: "s-q-bugs", projectId: "p-quanta", name: "Bugs", sortOrder: 1, createdAt: 1, updatedAt: 1 },
  { id: "s-qa-tasks", projectId: "p-quanta-auth", name: "Tasks", sortOrder: 0, createdAt: 1, updatedAt: 1 },
  { id: "s-w-ideas", projectId: "p-web", name: "Ideas", sortOrder: 0, createdAt: 1, updatedAt: 1 },
];

const catalog: RoutingCatalog = {
  projects,
  sections,
  devices: [
    { id: "dev-dagger", name: "dagger", connected: true, approvedPaths: ["photos", "downloads"] },
    { id: "dev-mac", name: "MacBook", connected: false, approvedPaths: ["notes"] },
  ],
};

describe("Prism routing engine", () => {
  it("detects @, / (and # fallback), and > triggers at start or after whitespace, never mid-word or in URLs", () => {
    expect(detectActiveTrigger("@Qu", 3)).toEqual({ sigil: "@", query: "Qu", start: 0, end: 3 });
    expect(detectActiveTrigger("hello /Bug", 10)).toEqual({ sigil: "/", query: "Bug", start: 6, end: 10 });
    expect(detectActiveTrigger("hello #Bug", 10)).toEqual({ sigil: "#", query: "Bug", start: 6, end: 10 });
    expect(detectActiveTrigger("send >dagger/ph", 15)).toEqual({ sigil: ">", query: "dagger/ph", start: 5, end: 15 });
    expect(detectActiveTrigger("email@example.com", 17)).toBeNull();
    expect(detectActiveTrigger("https://example.com/foo", 23)).toBeNull();
    expect(detectActiveTrigger("Great idea!", 11)).toBeNull();
  });

  it("disambiguates same-name subprojects with full tree path and compact pill label", () => {
    const trigger = detectActiveTrigger("@Auth", 5)!;
    const opts = getAutocompleteOptions(trigger, catalog);
    const matches = opts.filter((o) => o.kind === "project");
    expect(matches.map((m) => m.fullPath)).toEqual(["Quanta / Auth", "Website / Auth"]);
    expect(matches[0].pill.displayLabel).toBe("/Auth");
    expect(matches[0].pill.isSubproject).toBe(true);
  });

  it("supports on-the-fly project and subproject creation in @ autocomplete", () => {
    const rootOpts = getAutocompleteOptions(detectActiveTrigger("@NewIdea", 8)!, catalog);
    expect(rootOpts.some((o) => o.kind === "create-project" && o.name === "NewIdea" && o.parentId === null)).toBe(true);

    const subOpts = getAutocompleteOptions(detectActiveTrigger("@Quanta/Sync", 12)!, catalog);
    expect(
      subOpts.some(
        (o) =>
          o.kind === "create-project" &&
          o.name === "Sync" &&
          o.parentId === "p-quanta" &&
          o.fullPath === "Quanta / Sync",
      ),
    ).toBe(true);
  });

  it("suggests contextual project sections and on-the-fly section creation for #", () => {
    const quantaPill: RoutingPill = {
      id: "1",
      ...makeProjectPill(projects[0], false, "Quanta"),
    };
    const ctx = findContextProjectForSection([quantaPill], [quantaPill]);
    expect(ctx?.projectId).toBe("p-quanta");

    const opts = getAutocompleteOptions(detectActiveTrigger("/Res", 4)!, catalog, ctx);
    expect(opts.some((o) => o.kind === "create-section" && o.name === "Res")).toBe(true);

    const allOpts = getAutocompleteOptions(detectActiveTrigger("/", 1)!, catalog, ctx);
    expect(allOpts.filter((o) => o.kind === "section").map((o) => o.name)).toEqual(["Ideas", "Bugs"]);
  });

  it("suggests devices and approved save paths for >", () => {
    const all = getAutocompleteOptions(detectActiveTrigger(">dag", 4)!, catalog);
    expect(all.map((o) => (o.kind === "device" ? o.pill.tokenText : ""))).toEqual([
      ">dagger",
      ">dagger/photos",
      ">dagger/downloads",
    ]);

    const filtered = getAutocompleteOptions(detectActiveTrigger(">dagger/ph", 10)!, catalog);
    expect(filtered.map((o) => (o.kind === "device" ? o.pill.tokenText : ""))).toEqual([
      ">dagger/photos",
    ]);
  });

  it("routes untargeted quanta into Singularity", () => {
    const plan = resolveComposerSegments([{ kind: "text", text: "Just a raw thought" }], catalog);
    expect(plan.cleanText).toBe("Just a raw thought");
    expect(plan.inSingularity).toBe(true);
    expect(plan.routes).toEqual([]);
    expect(plan.devices).toEqual([]);
  });

  it("binds #Section to preceding @Project, or sole @Project regardless of position, and strips pills", () => {
    const pQuanta: RoutingPill = { id: "1", ...makeProjectPill(projects[0], false, "Quanta") };
    const pWeb: RoutingPill = { id: "2", ...makeProjectPill(projects[2], false, "Website") };
    const sBugs: RoutingPill = { id: "3", ...makeSectionPill("Bugs", "s-q-bugs") };
    const sCopy: RoutingPill = { id: "4", ...makeSectionPill("Copy") };

    // Multiple projects with preceding sections
    const multi = resolveComposerSegments(
      [
        { kind: "text", text: "Fix login " },
        { kind: "pill", pill: pQuanta },
        { kind: "text", text: " " },
        { kind: "pill", pill: sBugs },
        { kind: "text", text: " and update hero " },
        { kind: "pill", pill: pWeb },
        { kind: "text", text: " " },
        { kind: "pill", pill: sCopy },
      ],
      catalog,
    );
    expect(multi.cleanText).toBe("Fix login and update hero");
    expect(multi.inSingularity).toBe(false);
    expect(multi.routes).toEqual([
      { projectId: "p-quanta", sectionId: "s-q-bugs", sectionName: "Bugs" },
      { projectId: "p-web", sectionName: "Copy" },
    ]);

    // Section BEFORE sole @Project
    const reversed = resolveComposerSegments(
      [
        { kind: "pill", pill: sBugs },
        { kind: "text", text: " race condition in " },
        { kind: "pill", pill: pQuanta },
      ],
      catalog,
    );
    expect(reversed.cleanText).toBe("race condition in");
    expect(reversed.routes).toEqual([
      { projectId: "p-quanta", sectionId: "s-q-bugs", sectionName: "Bugs" },
    ]);
  });

  it("supports simultaneous multi-project + multi-device/path routing and optional @Singularity", () => {
    const pSub: RoutingPill = { id: "1", ...makeProjectPill(projects[1], true, "Quanta / Auth") };
    const dPhotos: RoutingPill = { id: "2", ...makeDevicePill(catalog.devices[0], "photos") };
    const dMac: RoutingPill = { id: "3", ...makeDevicePill(catalog.devices[1]) };

    const plan = resolveComposerSegments(
      [
        { kind: "text", text: "Whiteboard sketch " },
        { kind: "pill", pill: pSub },
        { kind: "text", text: " " },
        { kind: "pill", pill: dPhotos },
        { kind: "text", text: " " },
        { kind: "pill", pill: dMac },
      ],
      catalog,
    );
    expect(plan.cleanText).toBe("Whiteboard sketch");
    expect(plan.inSingularity).toBe(false);
    // Uses subproject's custom defaultSectionName ("Tasks")
    expect(plan.routes).toEqual([{ projectId: "p-quanta-auth", sectionName: "Tasks" }]);
    expect(plan.devices).toEqual([
      { deviceId: "dev-dagger", deviceName: "dagger", savePathAlias: "photos" },
      { deviceId: "dev-mac", deviceName: "MacBook" },
    ]);

    // Device-only does not duplicate into Singularity unless @Singularity is included
    const devOnly = resolveComposerSegments(
      [{ kind: "text", text: "Quick clip >dagger/photos" }],
      catalog,
    );
    expect(devOnly.cleanText).toBe("Quick clip");
    expect(devOnly.inSingularity).toBe(false);
    expect(devOnly.devices).toEqual([
      { deviceId: "dev-dagger", deviceName: "dagger", savePathAlias: "photos" },
    ]);

    const devAndSing = resolveComposerSegments(
      [
        { kind: "text", text: "Keep too " },
        { kind: "pill", pill: dPhotos },
        { kind: "text", text: " " },
        { kind: "pill", pill: { id: "s", ...makeSingularityPill() } },
      ],
      catalog,
    );
    expect(devAndSing.inSingularity).toBe(true);
    expect(devAndSing.devices).toHaveLength(1);
  });

  it("reconciles positioned pills cleanly on mobile text edits", () => {
    const pill: RoutingPill = { id: "1", ...makeProjectPill(projects[1], true, "Quanta / Auth") };
    const initial = "Check @/Auth soon";
    const positioned = [{ start: 6, end: 12, pill }];

    // Typing before shifts span right
    const shifted = reconcilePositionedPills(initial, "Please Check @/Auth soon", positioned);
    expect(shifted).toHaveLength(1);
    expect(shifted[0].start).toBe(13);
    expect(shifted[0].end).toBe(19);

    // Editing inside pill drops it cleanly
    const dropped = reconcilePositionedPills(initial, "Check @/Aut soon", positioned);
    expect(dropped).toHaveLength(0);

    const segs = buildSegmentsFromPositionedPills(initial, positioned);
    expect(segs).toEqual([
      { kind: "text", text: "Check " },
      { kind: "pill", pill },
      { kind: "text", text: " soon" },
    ]);
  });

  it("defaults untargeted quanta inside an open project to that project and allows #section or @override", () => {
    const inside = resolveComposerSegments(
      [{ kind: "text", text: "In-project note" }],
      catalog,
      { projectId: "p-quanta", sectionId: "s-q-bugs", sectionName: "Bugs" },
    );
    expect(inside.inSingularity).toBe(false);
    expect(inside.routes).toEqual([
      { projectId: "p-quanta", sectionId: "s-q-bugs", sectionName: "Bugs" },
    ]);

    // Explicit #section overrides default section while staying in open project
    const withSec = resolveComposerSegments(
      [{ kind: "text", text: "New thought #Ideas" }],
      catalog,
      { projectId: "p-quanta", sectionId: "s-q-bugs", sectionName: "Bugs" },
    );
    expect(withSec.inSingularity).toBe(false);
    expect(withSec.routes).toEqual([
      { projectId: "p-quanta", sectionName: "Ideas" },
    ]);

    // Explicit @Website routes to Website instead
    const override = resolveComposerSegments(
      [{ kind: "text", text: "Actually for @Website" }],
      catalog,
      { projectId: "p-quanta" },
    );
    expect(override.inSingularity).toBe(false);
    expect(override.routes).toEqual([
      { projectId: "p-web", sectionName: "Ideas" },
    ]);
  });

  it("supports escaping sigils (\\@) and cancels pill creation when a space immediately follows @", () => {
    expect(detectActiveTrigger("Email \\@Quanta", 14)).toBeNull();
    expect(detectActiveTrigger("Mention @ someone", 10)).toBeNull();
    expect(detectActiveTrigger("@ ", 2)).toBeNull();

    const escaped = resolveComposerSegments(
      [{ kind: "text", text: "Ping \\@Quanta about @ something" }],
      catalog,
    );
    expect(escaped.cleanText).toBe("Ping @Quanta about @ something");
    expect(escaped.routes).toEqual([]);
    expect(escaped.inSingularity).toBe(true);
  });

  it("parses & quanta types (&task, &temp, custom durations, &pin, &decision) via autocomplete and manual tokens", () => {
    const trig = detectActiveTrigger("Ship build &ta", 14);
    expect(trig).toEqual({ sigil: "&", query: "ta", start: 11, end: 14 });
    const opts = getAutocompleteOptions(trig!, catalog);
    expect(opts.some((o) => o.kind === "quanta-type" && o.quantaKind === "task")).toBe(true);

    const customTrig = detectActiveTrigger("Temp note &30m", 14);
    const customOpts = getAutocompleteOptions(customTrig!, catalog);
    expect(
      customOpts.some(
        (o) =>
          o.kind === "quanta-type" &&
          o.quantaKind === "ephemeral" &&
          o.ttlMs === 30 * 60 * 1000,
      ),
    ).toBe(true);

    const taskPlan = resolveComposerSegments(
      [{ kind: "text", text: "Buy coffee @Quanta &task &pin" }],
      catalog,
    );
    expect(taskPlan.cleanText).toBe("Buy coffee");
    expect(taskPlan.kind).toBe("task");
    expect(taskPlan.pinned).toBe(true);
    expect(taskPlan.routes).toEqual([{ projectId: "p-quanta", sectionName: "Ideas" }]);

    const tempPlan = resolveComposerSegments(
      [{ kind: "text", text: "Door code 4821 &15m" }],
      catalog,
    );
    expect(tempPlan.cleanText).toBe("Door code 4821");
    expect(tempPlan.kind).toBe("ephemeral");
    expect(tempPlan.ttlMs).toBe(15 * 60 * 1000);
    expect(tempPlan.expiresAt).toBeGreaterThan(Date.now());
  });
});
