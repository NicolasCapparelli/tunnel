import { describe, expect, it } from "vitest";
import {
  formatWhen,
  groupRoutesByQuanta,
  quantaPlaceLabels,
  splitLinks,
} from "../packages/shared/src/feed";
import {
  buildProjectTree,
  type ProjectRecord,
  type QuantaRouteRecord,
  type SectionRecord,
} from "../packages/shared/src/quanta";

const project = (id: string, name: string): ProjectRecord =>
  ({
    id,
    name,
    parentId: null,
    groupId: null,
    defaultSectionName: "Ideas",
    sortOrder: 0,
    createdAt: 1,
    updatedAt: 1,
  }) as ProjectRecord;
const section = (id: string, projectId: string, name: string): SectionRecord => ({
  id,
  projectId,
  name,
  sortOrder: 0,
  createdAt: 1,
  updatedAt: 1,
});
const route = (id: string, projectId: string, sectionId: string): QuantaRouteRecord => ({
  id,
  quantaId: "q1",
  projectId,
  sectionId,
  createdAt: 1,
});

describe("quanta feed helpers", () => {
  it("shows only as much date as the reader needs", () => {
    const now = new Date(2026, 11, 27, 15, 0).getTime();
    const at = (...args: [number, number, number, number, number]) =>
      formatWhen(new Date(...args).getTime(), now, "en-US").replace(/\u202f/g, " ");
    expect(at(2026, 11, 27, 9, 5)).toBe("9:05 AM");
    expect(at(2026, 11, 26, 23, 59)).toBe("Yesterday, 11:59 PM");
    expect(at(2026, 2, 4, 8, 0)).toBe("Mar 4, 8:00 AM");
    expect(at(2025, 2, 4, 8, 0)).toBe("Mar 4, 2025");
  });

  it("leaves out places the open view already names", () => {
    const { byId } = buildProjectTree([project("a", "Alpha"), project("b", "Beta")]);
    const sectionById = new Map(
      [section("a1", "a", "Ideas"), section("a2", "a", "Bugs"), section("b1", "b", "Ideas")].map(
        (s) => [s.id, s],
      ),
    );
    const base = { projectNodes: byId, sectionById };
    const routes = [route("r1", "a", "a1"), route("r2", "a", "a2"), route("r3", "b", "b1")];
    expect(quantaPlaceLabels({ ...base, routes, openProjectId: "a" })).toEqual([
      "/Bugs",
      "@Beta",
    ]);
    expect(
      quantaPlaceLabels({ ...base, routes, openProjectId: "a", sectionFiltered: true }),
    ).toEqual(["@Beta"]);
    expect(quantaPlaceLabels({ ...base, routes })).toEqual([
      "@Alpha",
      "@Alpha /Bugs",
      "@Beta",
    ]);
    expect(groupRoutesByQuanta(routes).get("q1")).toHaveLength(3);
  });

  it("finds links without swallowing the sentence around them", () => {
    const text =
      "See https://a.dev/x?y=1, (or http://en.wikipedia.org/wiki/Prism_(optics)). ftp://no https://";
    const parts = splitLinks(text);
    expect(parts.map((p) => p.text).join("")).toBe(text);
    expect(parts.filter((p) => p.url).map((p) => p.url)).toEqual([
      "https://a.dev/x?y=1",
      "http://en.wikipedia.org/wiki/Prism_(optics)",
    ]);
    expect(splitLinks("plain")).toEqual([{ text: "plain" }]);
    expect(splitLinks("")).toEqual([]);
  });
});
