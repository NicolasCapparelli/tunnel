import { afterEach, beforeEach, expect, it } from "vitest";
import initSqlJs from "sql.js/dist/sql-asm.js";
import { EntanglementDb, Schema, SqlJsExecutor } from "@entanglement/core";
import {
  rawQuanta,
  singularitySpaces,
  singularityEntries,
  editSingularity,
  deleteSingularity,
  singularityEntryText,
} from "../packages/shared/src/singularity";
let db: EntanglementDb;
beforeEach(async () => {
  const SQL = await initSqlJs();
  db = await EntanglementDb.open({
    executor: new SqlJsExecutor(new SQL.Database()),
    schema: new Schema({
      version: 1,
      collections: [rawQuanta, singularitySpaces, singularityEntries],
    }),
  });
  await db.write(async (tx) => {
    await tx.put(rawQuanta, {
      id: "raw",
      text: "Original",
      createdAt: 1,
      sourceDevice: "android",
    });
    for (const id of ["space", "other"])
      await tx.put(singularitySpaces, {
        id,
        name: id,
        description: "Keep description",
        createdAt: 1,
        updatedAt: 1,
      });
    for (const id of ["a", "b", "c"])
      await tx.put(singularityEntries, {
        id,
        spaceId: id === "c" ? "other" : "space",
        title: "Old title",
        body: "Old body",
        createdAt: 1,
        updatedAt: 1,
      });
  });
});
afterEach(async () => {
  await db.close();
});
it("edits each kind without changing identity, creation time, membership or space description", async () => {
  await editSingularity(db, { kind: "raw", id: "raw" }, "Updated raw");
  expect(await db.get(rawQuanta, "raw")).toEqual({
    id: "raw",
    text: "Updated raw",
    createdAt: 1,
    sourceDevice: "android",
  });
  const text = "A".repeat(120) + "\nComplete body λ";
  await editSingularity(db, { kind: "entry", id: "a" }, text);
  const entry = (await db.get(singularityEntries, "a"))!;
  expect(singularityEntryText(entry)).toBe(text);
  expect(entry).toMatchObject({ id: "a", spaceId: "space", createdAt: 1 });
  expect((await db.get(singularitySpaces, "space"))!.updatedAt).toBeGreaterThan(
    1,
  );
  await editSingularity(db, { kind: "space", id: "space" }, "Renamed");
  expect(await db.get(singularitySpaces, "space")).toMatchObject({
    name: "Renamed",
    description: "Keep description",
    createdAt: 1,
  });
});
it("deletes a space and only its current children in one commit", async () => {
  const changes: unknown[] = [];
  const stop = db.onChange((change) => changes.push(change));
  await deleteSingularity(db, { kind: "space", id: "space" });
  stop();
  expect(changes).toHaveLength(1);
  expect(await db.get(singularitySpaces, "space")).toBeNull();
  expect(await db.get(singularityEntries, "a")).toBeNull();
  expect(await db.get(singularityEntries, "b")).toBeNull();
  expect(await db.get(singularityEntries, "c")).not.toBeNull();
  expect(await db.get(singularitySpaces, "other")).not.toBeNull();
  expect(await db.get(rawQuanta, "raw")).not.toBeNull();
});
it("deletes individual quanta and entries and refuses empty edits or resurrection", async () => {
  await expect(
    editSingularity(db, { kind: "entry", id: "a" }, "  "),
  ).rejects.toThrow();
  await deleteSingularity(db, { kind: "entry", id: "a" });
  expect(await db.get(singularityEntries, "a")).toBeNull();
  expect(await db.get(singularityEntries, "b")).not.toBeNull();
  await expect(
    editSingularity(db, { kind: "entry", id: "a" }, "Recreate"),
  ).rejects.toThrow("deleted");
  await deleteSingularity(db, { kind: "raw", id: "raw" });
  await expect(
    editSingularity(db, { kind: "raw", id: "raw" }, "Recreate"),
  ).rejects.toThrow("deleted");
  expect(await db.get(rawQuanta, "raw")).toBeNull();
});
