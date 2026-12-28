import { afterEach, describe, expect, it } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import initSqlJs from "sql.js/dist/sql-asm.js";
import { SqlJsExecutor } from "@entanglement/core";
import { startQuantaServer, type RunningQuantaServer } from "../apps/server/src/server";
import {
  QuantaSyncBackend,
  arrangeProject,
  buildHintsSocketUrl,
  createProject,
  createQuanta,
  createSidebarGroup,
  loginToQuantaServer,
  openQuantaDb,
  quantaItems,
  quantaProjects,
  quantaSidebarGroups,
  verifyQuantaToken,
} from "../packages/shared/src/quanta";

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

describe("Self-hosted Quanta server", () => {
  it("authenticates, syncs two Entanglement clients in realtime, and streams SHA-256 blobs", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "quanta-server-test-"));
    running = await startQuantaServer({
      host: "127.0.0.1",
      port: 0,
      dataDir: tmpDir,
      ownerPassword: "super-secret-passphrase",
      ownerLabel: "Nico Personal",
    });

    // Reject wrong password
    await expect(
      loginToQuantaServer({
        endpoint: running.endpoint,
        password: "wrong",
        deviceLabel: "MacBook",
      }),
    ).rejects.toThrow("Invalid server password");

    // Login & verify bearer token
    const auth = await loginToQuantaServer({
      endpoint: running.endpoint,
      password: "super-secret-passphrase",
      deviceLabel: "MacBook",
    });
    expect(auth.accountId).toBe("owner");
    expect(auth.label).toBe("Nico Personal");

    const verified = await verifyQuantaToken({
      endpoint: running.endpoint,
      token: auth.token,
    });
    expect(verified.accountId).toBe("owner");

    // Open two independent Entanglement clients pointing at our self-hosted server
    const SQL = await initSqlJs();
    const session = { accessToken: async () => auth.token };
    const mac = await openQuantaDb({
      executor: new SqlJsExecutor(new SQL.Database()),
      deviceLabel: "MacBook",
      server: { endpoint: running.endpoint, session, accountId: auth.accountId },
    });
    const android = await openQuantaDb({
      executor: new SqlJsExecutor(new SQL.Database()),
      deviceLabel: "Pixel",
      server: { endpoint: running.endpoint, session, accountId: auth.accountId },
    });

    try {
      const { project } = await createProject(mac.db, { name: "Quanta" });
      const { project: sub } = await createProject(mac.db, { name: "UI" });
      const infoGroup = await createSidebarGroup(mac.db, { name: "Information" });
      await arrangeProject(mac.db, {
        projectId: project.id,
        parentId: null,
        groupId: infoGroup.id,
      });
      await arrangeProject(mac.db, {
        projectId: sub.id,
        parentId: project.id,
        groupId: null,
      });
      await createQuanta(mac.db, {
        text: "Synced through personal Linux server",
        routes: [{ projectId: project.id, sectionName: "Ideas" }],
        sourceDevice: "MacBook",
      });

      await mac.db.sync?.push();
      await android.db.sync?.pull();

      const syncedGroups = await android.db.query(quantaSidebarGroups).get();
      const syncedProjects = await android.db.query(quantaProjects).get();
      const syncedQuanta = await android.db.query(quantaItems).get();
      expect(syncedGroups.map((g) => g.name)).toEqual(["Information"]);
      expect(syncedProjects.find((p) => p.id === project.id)?.groupId).toBe(infoGroup.id);
      expect(syncedProjects.find((p) => p.id === sub.id)?.parentId).toBe(project.id);
      expect(syncedQuanta.map((q) => q.text)).toEqual([
        "Synced through personal Linux server",
      ]);

      // Verify quanta-serve dashboard HTML + overview JSON endpoints
      const dashRes = await fetch(`${running.endpoint}/`);
      expect(dashRes.status).toBe(200);
      const ovRes = await fetch(`${running.endpoint}/api/overview`);
      expect(ovRes.status).toBe(200);
      const ovJson = (await ovRes.json()) as { sync: { headRevision: number } };
      expect(ovJson.sync.headRevision).toBeGreaterThanOrEqual(1);

      // Blob upload / exists / download + SHA-256 verification
      const bytes = new TextEncoder().encode("binary-attachment-payload-12345");
      const sha256 = crypto.createHash("sha256").update(bytes).digest("hex");
      const blobId = "blob-test-0001";

      expect(await mac.blobs!.exists(blobId)).toBe(false);
      await mac.blobs!.upload({
        blobId,
        bytes,
        mimeType: "application/octet-stream",
        sha256,
      });
      expect(await android.blobs!.exists(blobId)).toBe(true);

      const downloaded = await android.blobs!.download(blobId);
      expect(Buffer.from(downloaded).toString("utf8")).toBe(
        "binary-attachment-payload-12345",
      );

      // Reject mismatched SHA-256
      await expect(
        mac.blobs!.upload({
          blobId: "blob-bad-hash-0002",
          bytes,
          mimeType: "application/octet-stream",
          sha256: "0".repeat(64),
        }),
      ).rejects.toThrow("SHA-256 mismatch");
    } finally {
      await mac.dispose();
      await android.dispose();
    }
  });

  it("builds React Native-safe WebSocket hint URLs and times out stalled requests instead of hanging", async () => {
    expect(
      buildHintsSocketUrl("https://quanta.example.ts.net/", "owner", "t+1/2"),
    ).toBe("wss://quanta.example.ts.net/v1/hints?account=owner&ticket=t%2B1%2F2");
    expect(
      buildHintsSocketUrl("http://127.0.0.1:8787", "acct 1", "abc"),
    ).toBe("ws://127.0.0.1:8787/v1/hints?account=acct%201&ticket=abc");

    const stalledFetch: typeof fetch = (_input, init) =>
      new Promise((_resolve, reject) => {
        init?.signal?.addEventListener("abort", () => {
          reject(new Error("aborted"));
        });
      });

    await expect(
      verifyQuantaToken({
        endpoint: "https://quanta.example.ts.net",
        token: "tok",
        request: stalledFetch,
        timeoutMs: 40,
      }),
    ).rejects.toThrow("timed out");

    const backend = new QuantaSyncBackend(
      "https://quanta.example.ts.net",
      { accessToken: async () => "tok" },
      stalledFetch,
      5000,
    );
    const pending = backend.head();
    setTimeout(() => backend.close(), 25);
    await expect(pending).rejects.toThrow();
  });

  it("delivers realtime hints again after every listener left and a new one joined", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "quanta-server-test-"));
    running = await startQuantaServer({
      host: "127.0.0.1",
      port: 0,
      dataDir: tmpDir,
      ownerPassword: "super-secret-passphrase",
      ownerLabel: "Owner",
    });
    const auth = await loginToQuantaServer({
      endpoint: running.endpoint,
      password: "super-secret-passphrase",
      deviceLabel: "Test",
    });
    let tickets = 0;
    const backend = new QuantaSyncBackend(
      running.endpoint,
      { accessToken: async () => auth.token },
      (input, init) => {
        if (String(input).endsWith("/v1/hint-ticket")) tickets++;
        return fetch(input, init);
      },
    );
    try {
      const stop = backend.onHint(() => {});
      await expect.poll(() => tickets).toBe(1);
      stop();
      const stopAgain = backend.onHint(() => {});
      await expect.poll(() => tickets).toBe(2);
      stopAgain();
    } finally {
      backend.close();
    }
  });

  it("answers bad requests without failing and limits password guessing", async () => {
    tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), "quanta-server-test-"));
    running = await startQuantaServer({
      host: "127.0.0.1",
      port: 0,
      dataDir: tmpDir,
      ownerPassword: "super-secret-passphrase",
    });
    const login = (body: string) =>
      fetch(`${running!.endpoint}/v1/auth/login`, { method: "POST", body });
    expect((await login("{not json")).status).toBe(400);
    // Only the sync API may be read from other origins.
    const overview = await fetch(`${running.endpoint}/api/overview`);
    expect(overview.status).toBe(200);
    expect(overview.headers.get("access-control-allow-origin")).toBeNull();
    const health = await fetch(`${running.endpoint}/health`);
    expect(health.headers.get("access-control-allow-origin")).toBe("*");
    for (let i = 0; i < 10; i++)
      expect((await login(JSON.stringify({ password: "wrong" }))).status).toBe(401);
    const right = JSON.stringify({ password: "super-secret-passphrase" });
    expect((await login(right)).status).toBe(429);
  });
});
