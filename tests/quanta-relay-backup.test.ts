import { afterEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import initSqlJs from "sql.js/dist/sql-asm.js";
import { WebSocket } from "ws";
import { SqlJsExecutor } from "@entanglement/core";
import {
  startQuantaServer,
  type RunningQuantaServer,
} from "../apps/server/src/server";
import {
  arrangeProject,
  buildHintsSocketUrl,
  createProject,
  createQuanta,
  createSection,
  createSidebarGroup,
  loginToQuantaServer,
  openQuantaDb,
  quantaItems,
  quantaProjects,
  quantaRoutes,
  quantaSections,
  quantaSidebarGroups,
  setProjectLock,
  verifyProjectPassphrase,
  type QuantaAttachment,
} from "../packages/shared/src/quanta";
import {
  QuantaCaptureClient,
  QuantaRelayClient,
} from "../packages/shared/src/relay";
import {
  createZipArchive,
  exportFullQuantaBackup,
  exportProjectAsMarkdown,
  importFullQuantaBackup,
  parseFullQuantaBackup,
  readZipArchive,
} from "../packages/shared/src/backup";

let running: RunningQuantaServer | null = null;
let tmpDir = "";

afterEach(async () => {
  if (running) {
    await running.close();
    running = null;
  }
  if (tmpDir && fs.existsSync(tmpDir)) {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});

async function connectHintsSocket(
  endpoint: string,
  token: string,
): Promise<{
  ws: WebSocket;
  nextMessage: (predicate?: (msg: Record<string, unknown>) => boolean) => Promise<Record<string, unknown>>;
}> {
  const ticketRes = await fetch(`${endpoint}/v1/hint-ticket`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${token}`,
      "Content-Type": "application/json",
    },
    body: "{}",
  });
  expect(ticketRes.status).toBe(200);
  const { data } = (await ticketRes.json()) as {
    data: { ticket: string; account: string };
  };
  const wsUrl = buildHintsSocketUrl(endpoint, data.account, data.ticket);
  const ws = new WebSocket(wsUrl);
  const queue: Array<Record<string, unknown>> = [];
  const waiters: Array<{
    predicate?: (msg: Record<string, unknown>) => boolean;
    resolve: (msg: Record<string, unknown>) => void;
  }> = [];

  await new Promise<void>((resolve, reject) => {
    ws.once("open", () => resolve());
    ws.once("error", reject);
  });

  ws.on("message", (raw) => {
    const parsed = JSON.parse(String(raw)) as Record<string, unknown>;
    const idx = waiters.findIndex(
      (w) => !w.predicate || w.predicate(parsed),
    );
    if (idx >= 0) {
      const [waiter] = waiters.splice(idx, 1);
      waiter.resolve(parsed);
    } else {
      queue.push(parsed);
    }
  });

  const nextMessage = (
    predicate?: (msg: Record<string, unknown>) => boolean,
  ) =>
    new Promise<Record<string, unknown>>((resolve, reject) => {
      const idx = queue.findIndex((m) => !predicate || predicate(m));
      if (idx >= 0) {
        resolve(queue.splice(idx, 1)[0]);
        return;
      }
      const timer = setTimeout(
        () => reject(new Error("Timed out waiting for WS hint frame.")),
        5000,
      );
      waiters.push({
        predicate,
        resolve: (msg) => {
          clearTimeout(timer);
          resolve(msg);
        },
      });
    });

  return { ws, nextMessage };
}

describe("Quanta Remote >Device Relay (Item 3)", () => {
  it("registers devices, sends relay envelopes, broadcasts WS relay hint, polls inbox, and acks", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "quanta-relay-test-"));
    running = await startQuantaServer({
      host: "127.0.0.1",
      port: 0,
      dataDir: tmpDir,
      ownerPassword: "relay-password",
    });
    const auth = await loginToQuantaServer({
      endpoint: running.endpoint,
      password: "relay-password",
      deviceLabel: "MacBook",
    });
    const session = { accessToken: async () => auth.token };
    const relay = new QuantaRelayClient(running.endpoint, session);

    const desktop = await relay.registerDevice({
      deviceId: "dev-win-1",
      deviceName: "dagger",
      approvedPaths: ["photos", "inbox"],
    });
    expect(desktop.deviceId).toBe("dev-win-1");
    expect(desktop.approvedPaths).toEqual(["photos", "inbox"]);
    expect(desktop.online).toBe(true);

    await relay.registerDevice({
      deviceId: "dev-android-1",
      deviceName: "Pixel",
    });

    const devices = await relay.listDevices();
    expect(devices.map((d) => d.deviceName).sort()).toEqual(["Pixel", "dagger"]);
    expect(devices.every((d) => typeof d.lastSeenAt === "string")).toBe(true);

    const { ws, nextMessage } = await connectHintsSocket(
      running.endpoint,
      auth.token,
    );
    try {
      const hintPromise = nextMessage((m) => m.type === "relay");

      const sent = await relay.send({
        fromDevice: "Pixel",
        targetDeviceId: "dev-win-1",
        targetDeviceName: "dagger",
        text: "Remote photo drop over Tailscale",
        savePathAlias: "photos",
        attachments: [
          {
            id: "att-1",
            blobId: "blob-photo-0001",
            name: "sunset.jpg",
            mimeType: "image/jpeg",
            size: 1024,
            sha256: "a".repeat(64),
            kind: "image",
          },
        ],
      });
      expect(sent.id).toBeTruthy();
      expect(sent.savePathAlias).toBe("photos");

      const hint = await hintPromise;
      expect(hint).toEqual({
        type: "relay",
        targetDeviceId: "dev-win-1",
        messageId: sent.id,
      });

      const inbox = await relay.pollInbox("dev-win-1");
      expect(inbox).toHaveLength(1);
      expect(inbox[0].text).toBe("Remote photo drop over Tailscale");
      expect(inbox[0].attachments).toHaveLength(1);
      expect(inbox[0].savePathAlias).toBe("photos");

      // Also verify name-matched polling works
      const sentByName = await relay.send({
        fromDevice: "Pixel",
        targetDeviceId: "",
        targetDeviceName: "dagger",
        text: "Addressed by name",
      });
      const inboxAfterName = await relay.pollInbox("dev-win-1");
      expect(inboxAfterName.map((m) => m.id)).toEqual([sent.id, sentByName.id]);

      const acked = await relay.ack([sent.id, sentByName.id]);
      expect(acked.acked).toBe(2);

      const emptyInbox = await relay.pollInbox("dev-win-1");
      expect(emptyInbox).toEqual([]);
    } finally {
      ws.close();
    }
  });
});

describe("Personal-Server Capture API, Materialized Snapshot, & MCP (Item 4a)", () => {
  it("captures via REST & MCP, emits WS capture hints, drains into EntanglementDb, and serves snapshot/projects/search", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "quanta-mcp-test-"));
    running = await startQuantaServer({
      host: "127.0.0.1",
      port: 0,
      dataDir: tmpDir,
      ownerPassword: "mcp-password",
    });
    const auth = await loginToQuantaServer({
      endpoint: running.endpoint,
      password: "mcp-password",
      deviceLabel: "MacBook",
    });
    const session = { accessToken: async () => auth.token };
    const captureClient = new QuantaCaptureClient(running.endpoint, session);

    const SQL = await initSqlJs();
    const mac = await openQuantaDb({
      executor: new SqlJsExecutor(new SQL.Database()),
      deviceLabel: "MacBook",
      server: { endpoint: running.endpoint, session, accountId: auth.accountId },
    });

    const { ws, nextMessage } = await connectHintsSocket(
      running.endpoint,
      auth.token,
    );

    try {
      // Seed initial project & quanta and push to server so snapshot/search has live data
      const { project: quantaProj } = await createProject(mac.db, {
        name: "Quanta",
      });
      await createSection(mac.db, quantaProj.id, "Tasks");
      await createQuanta(mac.db, {
        text: "Initial architecture design for Entanglement sync",
        routes: [{ projectId: quantaProj.id, sectionName: "Ideas" }],
        kind: "decision",
        pinned: true,
        sourceDevice: "MacBook",
      });
      await mac.db.sync?.push();

      // Verify /v1/snapshot, /v1/projects, /v1/search
      const snapRes = await fetch(`${running.endpoint}/v1/snapshot`, {
        headers: { Authorization: `Bearer ${auth.token}` },
      });
      expect(snapRes.status).toBe(200);
      const snapBody = (await snapRes.json()) as {
        data: {
          revision: number;
          projects: Array<{ id: string; name: string }>;
          sections: Array<{ name: string }>;
          quanta: Array<{ text: string; kind?: string; pinned?: boolean }>;
        };
      };
      expect(snapBody.data.revision).toBeGreaterThanOrEqual(1);
      expect(snapBody.data.projects.map((p) => p.name)).toEqual(["Quanta"]);
      expect(snapBody.data.quanta[0].text).toContain("Entanglement sync");

      const projRes = await fetch(`${running.endpoint}/v1/projects`, {
        headers: { Authorization: `Bearer ${auth.token}` },
      });
      expect(projRes.status).toBe(200);
      const projBody = (await projRes.json()) as {
        data: { projects: Array<{ name: string; sections: Array<{ name: string }> }> };
      };
      expect(projBody.data.projects[0].sections.map((s) => s.name).sort()).toEqual([
        "Ideas",
        "Tasks",
      ]);

      const searchRes = await fetch(
        `${running.endpoint}/v1/search?q=Entanglement`,
        { headers: { Authorization: `Bearer ${auth.token}` } },
      );
      expect(searchRes.status).toBe(200);
      const searchBody = (await searchRes.json()) as {
        data: { quanta: Array<{ text: string; matchedRoutes: Array<{ projectName: string }> }> };
      };
      expect(searchBody.data.quanta).toHaveLength(1);
      expect(searchBody.data.quanta[0].matchedRoutes[0].projectName).toBe("Quanta");

      // Test POST /v1/capture + WS capture hint
      const captureHintPromise = nextMessage((m) => m.type === "capture");
      const capResult = await captureClient.capture({
        text: "Ship MCP server for Quanta",
        routes: [{ projectName: "Quanta", sectionName: "Tasks" }],
        kind: "task",
        pinned: true,
        sourceDevice: "CLI",
      });
      expect(capResult.queued).toBe(true);
      expect(capResult.id).toBeTruthy();

      const capHint = await captureHintPromise;
      expect(capHint).toEqual({
        type: "capture",
        captureId: capResult.id,
      });

      // Test POST /mcp JSON-RPC 2.0: initialize, tools/list, quanta_capture, quanta_list_projects, quanta_search, quanta_status
      const mcpCall = async (payload: unknown) => {
        const res = await fetch(`${running!.endpoint}/mcp`, {
          method: "POST",
          headers: {
            Authorization: `Bearer ${auth.token}`,
            "Content-Type": "application/json",
          },
          body: JSON.stringify(payload),
        });
        expect(res.status).toBe(200);
        return (await res.json()) as {
          jsonrpc: string;
          id: number;
          result?: Record<string, unknown>;
          error?: { code: number; message: string };
        };
      };

      const initResp = await mcpCall({
        jsonrpc: "2.0",
        id: 1,
        method: "initialize",
        params: { protocolVersion: "2024-11-05" },
      });
      expect(initResp.result?.serverInfo).toEqual({
        name: "quanta-mcp",
        version: "0.2.0",
      });

      const listToolsResp = await mcpCall({
        jsonrpc: "2.0",
        id: 2,
        method: "tools/list",
      });
      const tools = listToolsResp.result?.tools as Array<{ name: string }>;
      expect(tools.map((t) => t.name)).toEqual([
        "quanta_capture",
        "quanta_list_projects",
        "quanta_search",
        "quanta_status",
      ]);

      const mcpHintPromise = nextMessage((m) => m.type === "capture");
      const mcpCaptureResp = await mcpCall({
        jsonrpc: "2.0",
        id: 3,
        method: "tools/call",
        params: {
          name: "quanta_capture",
          arguments: {
            text: "Temporary scratchpad code 482910",
            project: "@Quanta",
            section: "/Ideas",
            expiresInMinutes: 60,
          },
        },
      });
      const mcpCaptureStructured = mcpCaptureResp.result?.structuredContent as {
        id: string;
        queued: boolean;
        kind: string;
      };
      expect(mcpCaptureStructured.queued).toBe(true);
      expect(mcpCaptureStructured.kind).toBe("ephemeral");
      const mcpHint = await mcpHintPromise;
      expect(mcpHint.captureId).toBe(mcpCaptureStructured.id);

      const listProjResp = await mcpCall({
        jsonrpc: "2.0",
        id: 4,
        method: "tools/call",
        params: { name: "quanta_list_projects", arguments: {} },
      });
      const listedProjects = (
        listProjResp.result?.structuredContent as {
          projects: Array<{ name: string }>;
        }
      ).projects;
      expect(listedProjects.map((p) => p.name)).toEqual(["Quanta"]);

      const searchMcpResp = await mcpCall({
        jsonrpc: "2.0",
        id: 5,
        method: "tools/call",
        params: { name: "quanta_search", arguments: { query: "Entanglement" } },
      });
      expect(
        (searchMcpResp.result?.structuredContent as { quanta: unknown[] }).quanta,
      ).toHaveLength(1);

      const statusResp = await mcpCall({
        jsonrpc: "2.0",
        id: 6,
        method: "tools/call",
        params: { name: "quanta_status", arguments: {} },
      });
      const statusData = statusResp.result?.structuredContent as {
        headRevision: number;
        counts: { projects: number; pendingCaptures: number };
      };
      expect(statusData.headRevision).toBeGreaterThanOrEqual(1);
      expect(statusData.counts.projects).toBe(1);
      expect(statusData.counts.pendingCaptures).toBe(2);

      // Drain both queued captures cleanly into EntanglementDb & verify sync integrity!
      const drained = await captureClient.drainCapturesIntoDb(mac.db);
      expect(drained.drained).toBe(2);
      expect(drained.createdIds).toContain(capResult.id);
      expect(drained.createdIds).toContain(mcpCaptureStructured.id);

      // Inbox is now empty
      expect(await captureClient.pollCaptures()).toEqual([]);

      // Push drained commits to server and confirm stateDigest/snapshot now includes all 3 quanta
      await mac.db.sync?.push();
      const postSnapRes = await fetch(`${running.endpoint}/v1/snapshot`, {
        headers: { Authorization: `Bearer ${auth.token}` },
      });
      const postSnap = (await postSnapRes.json()) as {
        data: { quanta: Array<{ id: string; text: string; kind?: string }> };
      };
      expect(postSnap.data.quanta).toHaveLength(3);
      expect(
        postSnap.data.quanta.find((q) => q.id === capResult.id)?.kind,
      ).toBe("task");
      expect(
        postSnap.data.quanta.find((q) => q.id === mcpCaptureStructured.id)?.kind,
      ).toBe("ephemeral");
    } finally {
      ws.close();
      await mac.dispose();
    }
  });
});

describe("Full Quanta Backup/Restore & Project Markdown Export (Item 4b)", () => {
  it("round-trips ZIP archive writer/reader cleanly with UTF-8 names and binary data", () => {
    const bin = new Uint8Array(65_537);
    for (let i = 0; i < bin.length; i++) bin[i] = (i * 31) & 0xff;
    const archive = createZipArchive([
      { name: "notes/héllo-世界.txt", data: new TextEncoder().encode("UTF-8 content ✨") },
      { name: "blobs/data.bin", data: bin },
    ]);
    const extracted = readZipArchive(archive);
    expect(new TextDecoder().decode(extracted.get("notes/héllo-世界.txt"))).toBe(
      "UTF-8 content ✨",
    );
    expect(extracted.get("blobs/data.bin")).toEqual(bin);
  });

  it("round-trips full backup & restore in BOTH JSON and ZIP modes with 100% DB fidelity", async () => {
    const SQL = await initSqlJs();
    const source = await openQuantaDb({
      executor: new SqlJsExecutor(new SQL.Database()),
      deviceLabel: "MacBook",
    });

    const blobStore = new Map<string, Uint8Array>();
    const imgBytes = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 1, 2, 3, 4, 255, 0, 128]);
    const imgSha = crypto.createHash("sha256").update(imgBytes).digest("hex");
    blobStore.set("blob-img-01", imgBytes);

    const attachment: QuantaAttachment = {
      id: "att-img-01",
      blobId: "blob-img-01",
      name: "diagram.png",
      mimeType: "image/png",
      size: imgBytes.byteLength,
      sha256: imgSha,
      kind: "image",
    };

    try {
      const grp = await createSidebarGroup(source.db, { name: "Work" });
      const { project: rootProj } = await createProject(source.db, {
        name: "Quanta",
        groupId: grp.id,
      });
      const { project: subProj } = await createProject(source.db, {
        name: "Security",
        parentId: rootProj.id,
      });
      await setProjectLock(source.db, subProj.id, {
        locked: true,
        passphrase: "vault-passphrase-99",
      });
      await createSection(source.db, rootProj.id, "Universal Logs", {
        universal: true,
      });
      await arrangeProject(source.db, {
        projectId: rootProj.id,
        parentId: null,
        groupId: grp.id,
      });

      const expiresAt = Date.now() + 3600_000;
      await createQuanta(source.db, {
        text: "Design full offline backup archive",
        routes: [{ projectId: rootProj.id, sectionName: "Ideas" }],
        attachments: [attachment],
        kind: "task",
        pinned: true,
        sourceDevice: "MacBook",
      });
      await createQuanta(source.db, {
        text: "Ephemeral one-time recovery token",
        routes: [{ projectId: subProj.id, sectionName: "Universal Logs" }],
        kind: "ephemeral",
        expiresAt,
        sourceDevice: "Pixel",
      });
      await createQuanta(source.db, {
        text: "Unrouted singularity thought",
        inSingularity: true,
        kind: "idea",
      });

      const originalSettings = {
        drawerSide: "right" as const,
        defaultSectionName: "Notes",
        includeSubprojectQuanta: true,
        appIcon: "faceted" as const,
      };
      const originalTheme = {
        themeId: "tide",
        appearance: "dark" as const,
      };
      const originalTunnelPrefs = {
        deviceName: "MacBook-Pro",
        autoCopy: true,
        notifications: false,
        startup: true,
        approvedPaths: [{ alias: "photos", path: "/Users/nico/Pictures" }],
      };

      const snapshotCollections = async (db: typeof source.db) => ({
        projects: (await db.query(quantaProjects).get()).sort((a, b) =>
          a.id.localeCompare(b.id),
        ),
        sidebarGroups: (await db.query(quantaSidebarGroups).get()).sort((a, b) =>
          a.id.localeCompare(b.id),
        ),
        sections: (await db.query(quantaSections).get()).sort((a, b) =>
          a.id.localeCompare(b.id),
        ),
        items: (await db.query(quantaItems).get()).sort((a, b) =>
          a.id.localeCompare(b.id),
        ),
        routes: (await db.query(quantaRoutes).get()).sort((a, b) =>
          a.id.localeCompare(b.id),
        ),
      });

      const expected = await snapshotCollections(source.db);

      // 1) JSON mode (small payload, default threshold)
      const jsonExport = await exportFullQuantaBackup({
        db: source.db,
        settings: originalSettings,
        theme: originalTheme,
        tunnelPrefs: originalTunnelPrefs,
        readBlob: async (id) => blobStore.get(id) ?? null,
      });
      expect(jsonExport.format).toBe("json");
      expect(jsonExport.mimeType).toBe("application/json");
      expect(jsonExport.filename.endsWith(".quanta-backup.json")).toBe(true);

      const targetJson = await openQuantaDb({
        executor: new SqlJsExecutor(new SQL.Database()),
        deviceLabel: "Restore-JSON",
      });
      try {
        const restoredBlobs = new Map<string, Uint8Array>();
        const res = await importFullQuantaBackup({
          db: targetJson.db,
          bytes: jsonExport.bytes,
          writeBlob: async (id, data) => {
            restoredBlobs.set(id, data);
          },
        });
        expect(res.settings).toEqual(originalSettings);
        expect(res.theme).toEqual(originalTheme);
        expect(res.tunnelPrefs).toEqual(originalTunnelPrefs);
        expect(restoredBlobs.get("blob-img-01")).toEqual(imgBytes);
        expect(await snapshotCollections(targetJson.db)).toEqual(expected);

        // Verify locked project passphrase hash survived intact
        const restoredSub = (await targetJson.db.query(quantaProjects).get()).find(
          (p) => p.id === subProj.id,
        );
        expect(restoredSub?.locked).toBe(true);
        expect(
          verifyProjectPassphrase(
            "vault-passphrase-99",
            restoredSub?.lockPassphraseHash,
          ),
        ).toBe(true);
      } finally {
        await targetJson.dispose();
      }

      // 2) ZIP mode (forceZip: true)
      const zipExport = await exportFullQuantaBackup({
        db: source.db,
        settings: originalSettings,
        theme: originalTheme,
        tunnelPrefs: originalTunnelPrefs,
        readBlob: async (id) => blobStore.get(id) ?? null,
        forceZip: true,
      });
      expect(zipExport.format).toBe("zip");
      expect(zipExport.mimeType).toBe("application/zip");
      expect(zipExport.filename.endsWith(".quanta-backup.zip")).toBe(true);

      // Verify ZIP internal structure matches spec
      const zipEntries = readZipArchive(zipExport.bytes);
      expect(zipEntries.has("manifest.json")).toBe(true);
      expect(zipEntries.has("data/projects.json")).toBe(true);
      expect(zipEntries.has("data/sidebar_groups.json")).toBe(true);
      expect(zipEntries.has("data/sections.json")).toBe(true);
      expect(zipEntries.has("data/quanta.json")).toBe(true);
      expect(zipEntries.has("data/routes.json")).toBe(true);
      expect(zipEntries.has("settings.json")).toBe(true);
      expect(zipEntries.get("blobs/blob-img-01.bin")).toEqual(imgBytes);

      const parsedZip = parseFullQuantaBackup(zipExport.bytes);
      expect(parsedZip.blobs.get("blob-img-01")).toEqual(imgBytes);

      const targetZip = await openQuantaDb({
        executor: new SqlJsExecutor(new SQL.Database()),
        deviceLabel: "Restore-ZIP",
      });
      try {
        // Seed something first to verify "replace" mode replaces cleanly
        await createProject(targetZip.db, { name: "Stale Project" });
        const restoredBlobs = new Map<string, Uint8Array>();
        const res = await importFullQuantaBackup({
          db: targetZip.db,
          bytes: zipExport.bytes,
          mode: "replace",
          writeBlob: async (id, data) => {
            restoredBlobs.set(id, data);
          },
        });
        expect(res.settings).toEqual(originalSettings);
        expect(res.theme).toEqual(originalTheme);
        expect(res.tunnelPrefs).toEqual(originalTunnelPrefs);
        expect(res.stats.blobs).toBe(1);
        expect(restoredBlobs.get("blob-img-01")).toEqual(imgBytes);
        expect(await snapshotCollections(targetZip.db)).toEqual(expected);
      } finally {
        await targetZip.dispose();
      }

      // 3) Project Markdown Export (plain .md + .zip bundle with attachments)
      const mdPlain = await exportProjectAsMarkdown({
        projectId: rootProj.id,
        projects: expected.projects,
        sections: expected.sections,
        items: expected.items,
        routes: expected.routes,
        includeSubprojects: true,
      });
      expect(mdPlain.filename).toBe("quanta.md");
      expect(mdPlain.mimeType).toBe("text/markdown");
      expect(mdPlain.markdown).toContain("# Quanta");
      expect(mdPlain.markdown).toContain("## Ideas");
      expect(mdPlain.markdown).toContain("## Universal Logs *(universal)*");
      expect(mdPlain.markdown).toContain("- [ ] [Pinned] Design full offline backup archive");
      expect(mdPlain.markdown).toContain("![diagram.png](attachments/diagram.png)");
      expect(mdPlain.markdown).toContain("## Security");
      expect(mdPlain.markdown).toContain("Path: Quanta / Security");
      expect(mdPlain.markdown).toContain("[ephemeral]");

      const mdZip = await exportProjectAsMarkdown({
        projectId: rootProj.id,
        projects: expected.projects,
        sections: expected.sections,
        items: expected.items,
        routes: expected.routes,
        includeSubprojects: true,
        includeAttachments: true,
        readBlob: async (id) => blobStore.get(id) ?? null,
      });
      expect(mdZip.filename).toBe("quanta.zip");
      expect(mdZip.mimeType).toBe("application/zip");
      const mdZipEntries = readZipArchive(mdZip.bytes);
      expect(new TextDecoder().decode(mdZipEntries.get("quanta.md"))).toBe(
        mdPlain.markdown,
      );
      expect(mdZipEntries.get("attachments/diagram.png")).toEqual(imgBytes);
    } finally {
      await source.dispose();
    }
  });
});
