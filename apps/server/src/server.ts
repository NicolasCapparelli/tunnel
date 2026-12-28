import http, { type IncomingMessage, type ServerResponse } from "node:http";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { pipeline } from "node:stream";
import { fileURLToPath } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import {
  QuantaServerStore,
  type CaptureRouteSpec,
  type ServerConfig,
} from "./db.js";
import { handleMcpRequest } from "./mcp.js";

const UI_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../ui");
const UI_FILES: Record<string, { file: string; mime: string }> = {
  "/": { file: "index.html", mime: "text/html; charset=utf-8" },
  "/index.html": { file: "index.html", mime: "text/html; charset=utf-8" },
  "/style.css": { file: "style.css", mime: "text/css; charset=utf-8" },
  "/app.js": { file: "app.js", mime: "application/javascript; charset=utf-8" },
  "/icon.svg": { file: "icon.svg", mime: "image/svg+xml" },
};

const MAX_BLOB_BYTES = 250 * 1024 * 1024;
const MAX_JSON_BYTES = 2_500_000;
/** Proxies drop idle sockets, and a phone that lost its network never says goodbye. */
const HINT_PING_MS = 30_000;
const LOGIN_WINDOW_MS = 60_000;
const MAX_LOGIN_FAILURES = 10;
const BLOB_ID_RE = /^[a-zA-Z0-9._-]{8,128}$/;
const RESTORE_KINDS = new Set([
  "commit",
  "daily",
  "manual",
  "beforeRestore",
  "beforeOverwrite",
]);

interface CommitRequest {
  commitId: string;
  parent: number;
  schemaVersion: number;
  compatibleSince: number;
  deviceId: string;
  deviceLabel: string | null;
  clientTime: number | null;
  message: string | null;
  stateDigest: string;
  changes: unknown[];
}

interface CheckpointInput {
  revision: number;
  schemaVersion: number;
  stateDigest: string;
  entities: unknown[];
}

interface RestorePointInput {
  revision: number;
  kind: string;
  label: string | null;
  pinned: boolean;
  deviceLabel: string | null;
}

export interface RunningQuantaServer {
  httpServer: http.Server;
  store: QuantaServerStore;
  port: number;
  endpoint: string;
  close(): Promise<void>;
}

export async function startQuantaServer(
  config: ServerConfig & { host?: string; port?: number },
): Promise<RunningQuantaServer> {
  const store = new QuantaServerStore(config);
  const socketsByAccount = new Map<string, Set<WebSocket>>();
  const startedAt = Date.now();
  let loginFailures: number[] = [];

  const countActiveSockets = () => {
    let n = 0;
    for (const set of socketsByAccount.values()) n += set.size;
    return n;
  };

  const broadcastEvent = (
    accountId: string,
    payload: Record<string, unknown>,
  ) => {
    const peers = socketsByAccount.get(accountId);
    if (!peers) return;
    const frame = JSON.stringify(payload);
    for (const socket of peers) {
      if (socket.readyState === 1) {
        try {
          socket.send(frame);
        } catch {
          /* Closed socket. */
        }
      }
    }
  };

  const broadcastHead = (accountId: string, revision: number) => {
    broadcastEvent(accountId, { type: "head", revision });
  };

  const broadcastRelay = (
    accountId: string,
    targetDeviceId: string,
    messageId: string,
  ) => {
    broadcastEvent(accountId, { type: "relay", targetDeviceId, messageId });
  };

  const broadcastCapture = (accountId: string, captureId: string) => {
    broadcastEvent(accountId, { type: "capture", captureId });
  };

  const httpServer = http.createServer(async (req, res) => {
    const reqStart = Date.now();
    let loggedAccount: string | null = null;
    const url = parseUrl(req.url);
    if (!url) {
      sendJson(res, 400, { error: "Invalid request address." });
      return;
    }
    const pathname = url.pathname;
    if (pathname.startsWith("/v1/") || pathname === "/mcp") {
      res.once("finish", () => {
        store.recordRequest(
          req.method ?? "GET",
          pathname,
          res.statusCode,
          Date.now() - reqStart,
          loggedAccount,
        );
      });
    }

    // The dashboard's own data stays unreadable to other websites.
    if (!pathname.startsWith("/api/")) setCors(res);
    if (req.method === "OPTIONS") {
      res.writeHead(204);
      res.end();
      return;
    }

    try {
      if (req.method === "GET" && pathname === "/health") {
        sendJson(res, 200, { ok: true, service: "quanta-server" });
        return;
      }

      // Admin Dashboard static files & read-only telemetry API (Guardian-protected)
      if (req.method === "GET" && UI_FILES[pathname]) {
        const entry = UI_FILES[pathname];
        const full = path.join(UI_DIR, entry.file);
        if (fs.existsSync(full)) {
          res.writeHead(200, {
            "Content-Type": entry.mime,
            "Cache-Control": "no-store",
            "Content-Security-Policy": "default-src 'self'; style-src 'self' 'unsafe-inline'",
          });
          res.end(fs.readFileSync(full));
          return;
        }
      }

      if (req.method === "GET" && pathname === "/api/overview") {
        const hours = Math.min(720, Math.max(1, parseNonNegInt(url.searchParams.get("hours"), 24)));
        const since = Date.now() - hours * 3600_000;
        const rows = store.db
          .prepare("SELECT ts, status, duration_ms FROM request_log WHERE ts >= ? ORDER BY ts ASC")
          .all(since) as Array<{ ts: number; status: number; duration_ms: number }>;
        const durations = rows.map((r) => Number(r.duration_ms)).sort((a, b) => a - b);
        const pct = (p: number) =>
          durations.length ? durations[Math.min(durations.length - 1, Math.floor(durations.length * p))] : 0;
        const bucketCount = 24;
        const bucketMs = (hours * 3600_000) / bucketCount;
        const buckets = Array.from({ length: bucketCount }, () => ({ total: 0, errors: 0 }));
        for (const r of rows) {
          const idx = Math.min(bucketCount - 1, Math.max(0, Math.floor((Number(r.ts) - since) / bucketMs)));
          buckets[idx].total++;
          if (Number(r.status) >= 400) buckets[idx].errors++;
        }
        const accountsCount = Number(
          (store.db.prepare("SELECT COUNT(*) as c FROM accounts").get() as { c: number }).c,
        );
        const head = store.db
          .prepare("SELECT revision, state_digest, updated_at FROM sync_head ORDER BY revision DESC LIMIT 1")
          .get() as { revision: number; state_digest: string; updated_at: string } | undefined;
        const commitsCount = Number(
          (store.db.prepare("SELECT COUNT(*) as c FROM sync_commits").get() as { c: number }).c,
        );
        const checkpointsCount = Number(
          (store.db.prepare("SELECT COUNT(*) as c FROM sync_checkpoints").get() as { c: number }).c,
        );
        const blobAgg = store.db
          .prepare("SELECT COUNT(*) as c, COALESCE(SUM(size), 0) as total FROM blobs")
          .get() as { c: number; total: number };
        sendJson(res, 200, {
          uptimeSeconds: Math.floor((Date.now() - startedAt) / 1000),
          activeWebSockets: countActiveSockets(),
          accountsCount,
          dataDir: store.dataDir,
          requests: {
            total: rows.length,
            errors: rows.filter((r) => Number(r.status) >= 400).length,
            p50Ms: pct(0.5),
            p95Ms: pct(0.95),
            maxMs: durations.length ? durations[durations.length - 1] : 0,
          },
          buckets,
          sync: {
            headRevision: Number(head?.revision ?? 0),
            stateDigest: head?.state_digest ?? null,
            updatedAt: head?.updated_at ?? null,
            commitsCount,
            checkpointsCount,
          },
          blobs: {
            count: Number(blobAgg.c),
            totalBytes: Number(blobAgg.total),
          },
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/activity") {
        const limit = Math.min(200, Math.max(1, parseNonNegInt(url.searchParams.get("limit"), 80)));
        const rows = store.db
          .prepare("SELECT ts, method, path, status, duration_ms, account_id FROM request_log ORDER BY id DESC LIMIT ?")
          .all(limit) as Array<Record<string, unknown>>;
        sendJson(res, 200, {
          items: rows.map((r) => ({
            ts: Number(r.ts),
            method: String(r.method),
            path: String(r.path),
            status: Number(r.status),
            durationMs: Number(r.duration_ms),
            accountId: r.account_id ? String(r.account_id) : null,
          })),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/commits") {
        const limit = Math.min(200, Math.max(1, parseNonNegInt(url.searchParams.get("limit"), 60)));
        const rows = store.db
          .prepare("SELECT account_id, revision, request_json, committed_at FROM sync_commits ORDER BY committed_at DESC, revision DESC LIMIT ?")
          .all(limit) as Array<{ account_id: string; revision: number; request_json: string; committed_at: string }>;
        sendJson(res, 200, {
          items: rows.map((r) => {
            const parsed = JSON.parse(r.request_json) as { deviceLabel?: string; changes?: unknown[]; stateDigest?: string };
            return {
              accountId: r.account_id,
              revision: Number(r.revision),
              deviceLabel: parsed.deviceLabel ?? null,
              changeCount: Array.isArray(parsed.changes) ? parsed.changes.length : 0,
              stateDigest: parsed.stateDigest ?? "",
              committedAt: r.committed_at,
            };
          }),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/blobs") {
        const rows = store.db
          .prepare("SELECT account_id, blob_id, size, mime_type, sha256, created_at FROM blobs ORDER BY created_at DESC LIMIT 200")
          .all() as Array<Record<string, unknown>>;
        sendJson(res, 200, {
          items: rows.map((r) => ({
            accountId: String(r.account_id),
            blobId: String(r.blob_id),
            size: Number(r.size),
            mimeType: String(r.mime_type),
            sha256: String(r.sha256),
            createdAt: String(r.created_at),
          })),
        });
        return;
      }

      if (req.method === "GET" && pathname === "/api/tokens") {
        const rows = store.db
          .prepare(
            `SELECT t.account_id, a.label, t.device_label, t.created_at, t.last_used_at
             FROM auth_tokens t JOIN accounts a ON a.id = t.account_id
             ORDER BY t.last_used_at DESC`,
          )
          .all() as Array<Record<string, unknown>>;
        sendJson(res, 200, {
          items: rows.map((r) => ({
            accountId: String(r.account_id),
            label: String(r.label),
            deviceLabel: r.device_label ? String(r.device_label) : null,
            createdAt: String(r.created_at),
            lastUsedAt: String(r.last_used_at),
          })),
        });
        return;
      }

      if (req.method === "POST" && pathname === "/v1/auth/login") {
        const now = Date.now();
        loginFailures = loginFailures.filter((at) => now - at < LOGIN_WINDOW_MS);
        if (loginFailures.length >= MAX_LOGIN_FAILURES) {
          throw new HttpError(
            429,
            "Too many failed sign-ins. Try again in a minute.",
          );
        }
        const body = (await readJsonBody(req)) as {
          password?: string;
          deviceLabel?: string;
          accountId?: string;
        };
        if (typeof body?.password !== "string" || !body.password) {
          sendJson(res, 400, { error: "Password is required." });
          return;
        }
        const result = store.loginWithPassword(
          body.password,
          typeof body.deviceLabel === "string" ? body.deviceLabel : "Quanta",
          typeof body.accountId === "string" ? body.accountId : undefined,
        );
        if (!result) {
          loginFailures.push(now);
          sendJson(res, 401, { error: "Invalid server password." });
          return;
        }
        sendJson(res, 200, { data: result });
        return;
      }

      const authHeader = req.headers.authorization ?? "";
      const token = authHeader.startsWith("Bearer ")
        ? authHeader.slice(7).trim()
        : "";
      const account = token ? store.authenticateBearer(token) : null;
      if (!account) {
        sendJson(res, 401, { error: "Unauthorized. Sign in to your Quanta server." });
        return;
      }
      loggedAccount = account.accountId;

      if (req.method === "GET" && pathname === "/v1/account") {
        sendJson(res, 200, { data: account });
        return;
      }

      // --- Entanglement Realtime Sync Routes ---
      if (req.method === "GET" && pathname === "/v1/head") {
        const row = store.db
          .prepare("SELECT * FROM sync_head WHERE account_id = ?")
          .get(account.accountId) as Record<string, unknown> | undefined;
        sendJson(res, 200, {
          data: row
            ? {
                revision: Number(row.revision),
                schemaVersion: Number(row.schema_version),
                minVersion: Number(row.min_version),
                stateDigest: String(row.state_digest),
                updatedAt: String(row.updated_at),
              }
            : null,
        });
        return;
      }

      if (req.method === "GET" && pathname === "/v1/commits") {
        const after = parseNonNegInt(url.searchParams.get("after"), 0);
        const upTo = parseNonNegInt(url.searchParams.get("upTo"), 0);
        const limit = Math.min(
          500,
          Math.max(1, parseNonNegInt(url.searchParams.get("limit"), 200)),
        );
        const head = store.db
          .prepare("SELECT compacted_through FROM sync_head WHERE account_id = ?")
          .get(account.accountId) as { compacted_through: number } | undefined;
        const compacted = Number(head?.compacted_through ?? 0);
        if (after < compacted) {
          sendJson(res, 410, { error: "Commit history was compacted." });
          return;
        }
        const rows = store.db
          .prepare(
            `SELECT revision, request_json, committed_at
             FROM sync_commits
             WHERE account_id = ? AND revision > ? AND revision <= ?
             ORDER BY revision ASC LIMIT ?`,
          )
          .all(account.accountId, after, upTo, limit) as Array<{
          revision: number;
          request_json: string;
          committed_at: string;
        }>;
        const values = rows.map((r) => ({
          revision: Number(r.revision),
          request: JSON.parse(String(r.request_json)),
          committedAt: String(r.committed_at),
        }));
        if (
          (upTo > after && values.length === 0) ||
          (values.length > 0 && values[0].revision !== after + 1)
        ) {
          sendJson(res, 410, { error: "Commit history has a gap." });
          return;
        }
        sendJson(res, 200, { data: values });
        return;
      }

      if (req.method === "POST" && pathname === "/v1/submit") {
        const value = (await readJsonBody(req)) as CommitRequest;
        if (!validCommit(value)) {
          sendJson(res, 400, { error: "Invalid commit." });
          return;
        }
        const serialized = JSON.stringify(value);
        if (value.changes.length > 10_000 || serialized.length > 2_000_000) {
          sendJson(res, 200, {
            data: { kind: "rejected", reason: "quotaExceeded" },
          });
          return;
        }

        const duplicate = store.db
          .prepare(
            "SELECT revision FROM sync_commits WHERE account_id = ? AND commit_id = ?",
          )
          .get(account.accountId, value.commitId) as
          | { revision: number }
          | undefined;
        if (duplicate) {
          sendJson(res, 200, {
            data: { kind: "accepted", revision: Number(duplicate.revision) },
          });
          return;
        }

        const head = store.db
          .prepare("SELECT * FROM sync_head WHERE account_id = ?")
          .get(account.accountId) as
          | { revision: number; min_version: number }
          | undefined;
        const revision = Number(head?.revision ?? 0);
        const minVersion = Number(head?.min_version ?? value.compatibleSince);
        if (value.schemaVersion < minVersion) {
          sendJson(res, 200, {
            data: { kind: "rejected", reason: "schemaTooOld" },
          });
          return;
        }
        if (value.parent !== revision) {
          sendJson(res, 200, {
            data: { kind: "conflict", headRevision: revision },
          });
          return;
        }

        const next = revision + 1;
        const now = new Date().toISOString();
        const nextMinVersion =
          revision === 0
            ? value.compatibleSince
            : Math.max(minVersion, value.compatibleSince);

        store.db.exec("BEGIN IMMEDIATE");
        try {
          store.db
            .prepare(
              `INSERT INTO sync_commits(account_id, revision, commit_id, request_json, committed_at)
               VALUES(?, ?, ?, ?, ?)`,
            )
            .run(account.accountId, next, value.commitId, serialized, now);
          store.db
            .prepare(
              `INSERT INTO sync_head(account_id, revision, schema_version, min_version, state_digest, updated_at, compacted_through)
               VALUES(?, ?, ?, ?, ?, ?, 0)
               ON CONFLICT(account_id) DO UPDATE SET
                 revision = excluded.revision,
                 schema_version = excluded.schema_version,
                 min_version = excluded.min_version,
                 state_digest = excluded.state_digest,
                 updated_at = excluded.updated_at`,
            )
            .run(
              account.accountId,
              next,
              value.schemaVersion,
              nextMinVersion,
              value.stateDigest,
              now,
            );
          store.db.exec("COMMIT");
        } catch (err) {
          store.db.exec("ROLLBACK");
          throw err;
        }

        broadcastHead(account.accountId, next);
        sendJson(res, 200, { data: { kind: "accepted", revision: next } });
        return;
      }

      if (req.method === "GET" && pathname === "/v1/checkpoint") {
        const revision = parseNonNegInt(url.searchParams.get("atOrBefore"), 0);
        const row = store.db
          .prepare(
            `SELECT * FROM sync_checkpoints
             WHERE account_id = ? AND revision <= ?
             ORDER BY revision DESC LIMIT 1`,
          )
          .get(account.accountId, revision) as
          | Record<string, unknown>
          | undefined;
        sendJson(res, 200, {
          data: row
            ? {
                revision: Number(row.revision),
                schemaVersion: Number(row.schema_version),
                stateDigest: String(row.state_digest),
                entities: JSON.parse(String(row.entities_json)),
                createdAt: String(row.created_at),
              }
            : null,
        });
        return;
      }

      if (req.method === "POST" && pathname === "/v1/checkpoint") {
        const value = (await readJsonBody(req)) as CheckpointInput;
        const head = store.db
          .prepare("SELECT revision FROM sync_head WHERE account_id = ?")
          .get(account.accountId) as { revision: number } | undefined;
        if (!validCheckpoint(value) || value.revision > Number(head?.revision ?? 0)) {
          sendJson(res, 400, { error: "Invalid checkpoint." });
          return;
        }
        if (value.revision > 0) {
          const committed = store.db
            .prepare(
              "SELECT request_json FROM sync_commits WHERE account_id = ? AND revision = ?",
            )
            .get(account.accountId, value.revision) as
            | { request_json: string }
            | undefined;
          if (
            !committed ||
            JSON.parse(committed.request_json).stateDigest !== value.stateDigest
          ) {
            sendJson(res, 409, {
              error: "Checkpoint does not match its commit.",
            });
            return;
          }
        }
        const existing = store.db
          .prepare(
            "SELECT state_digest FROM sync_checkpoints WHERE account_id = ? AND revision = ?",
          )
          .get(account.accountId, value.revision) as
          | { state_digest: string }
          | undefined;
        if (existing && existing.state_digest !== value.stateDigest) {
          sendJson(res, 409, { error: "Checkpoint digest mismatch." });
          return;
        }
        store.db
          .prepare(
            `INSERT OR IGNORE INTO sync_checkpoints(account_id, revision, schema_version, state_digest, entities_json, created_at)
             VALUES(?, ?, ?, ?, ?, ?)`,
          )
          .run(
            account.accountId,
            value.revision,
            value.schemaVersion,
            value.stateDigest,
            JSON.stringify(value.entities),
            new Date().toISOString(),
          );
        sendJson(res, 200, { data: null });
        return;
      }

      if (req.method === "GET" && pathname === "/v1/restore-points") {
        const rows = store.db
          .prepare(
            "SELECT * FROM sync_restore_points WHERE account_id = ? ORDER BY revision DESC",
          )
          .all(account.accountId) as Array<Record<string, unknown>>;
        sendJson(res, 200, {
          data: rows.map((r) => ({
            revision: Number(r.revision),
            kind: String(r.kind),
            label: r.label ?? null,
            pinned: Number(r.pinned) === 1,
            deviceLabel: r.device_label ?? null,
            createdAt: String(r.created_at),
          })),
        });
        return;
      }

      if (req.method === "POST" && pathname === "/v1/restore-points") {
        const point = (await readJsonBody(req)) as RestorePointInput;
        const head = store.db
          .prepare("SELECT revision FROM sync_head WHERE account_id = ?")
          .get(account.accountId) as { revision: number } | undefined;
        if (
          !Number.isInteger(point?.revision) ||
          point.revision < 0 ||
          point.revision > Number(head?.revision ?? 0) ||
          !RESTORE_KINDS.has(point.kind)
        ) {
          sendJson(res, 400, { error: "Invalid restore point." });
          return;
        }
        store.db
          .prepare(
            `INSERT INTO sync_restore_points(account_id, revision, kind, label, pinned, device_label, created_at)
             VALUES(?, ?, ?, ?, ?, ?, ?)
             ON CONFLICT(account_id, revision, kind) DO UPDATE SET
               label = excluded.label, pinned = excluded.pinned, device_label = excluded.device_label`,
          )
          .run(
            account.accountId,
            point.revision,
            point.kind,
            point.label ?? null,
            point.pinned ? 1 : 0,
            point.deviceLabel ?? null,
            new Date().toISOString(),
          );
        sendJson(res, 200, { data: null });
        return;
      }

      if (req.method === "DELETE" && pathname === "/v1/restore-points") {
        const keys = (await readJsonBody(req)) as Array<{
          revision: number;
          kind: string;
        }>;
        if (!Array.isArray(keys) || keys.length > 1000) {
          sendJson(res, 400, { error: "Invalid restore point keys." });
          return;
        }
        const del = store.db.prepare(
          "DELETE FROM sync_restore_points WHERE account_id = ? AND revision = ? AND kind = ?",
        );
        for (const key of keys) {
          if (Number.isInteger(key.revision) && RESTORE_KINDS.has(key.kind)) {
            del.run(account.accountId, key.revision, key.kind);
          }
        }
        sendJson(res, 200, { data: null });
        return;
      }

      if (req.method === "POST" && pathname === "/v1/compact") {
        const { anchor } = (await readJsonBody(req)) as { anchor: number };
        if (!Number.isInteger(anchor) || anchor < 0) {
          sendJson(res, 400, { error: "Invalid compaction anchor." });
          return;
        }
        const cp = store.db
          .prepare(
            "SELECT revision FROM sync_checkpoints WHERE account_id = ? AND revision = ?",
          )
          .get(account.accountId, anchor);
        if (!cp) {
          sendJson(res, 409, {
            error: "A checkpoint is required at the anchor.",
          });
          return;
        }
        const pinned = store.db
          .prepare(
            "SELECT 1 FROM sync_restore_points WHERE account_id = ? AND revision < ? AND pinned = 1 LIMIT 1",
          )
          .get(account.accountId, anchor);
        if (pinned) {
          sendJson(res, 409, {
            error: "A pinned restore point is older than the anchor.",
          });
          return;
        }
        store.db.exec("BEGIN IMMEDIATE");
        try {
          store.db
            .prepare(
              "DELETE FROM sync_commits WHERE account_id = ? AND revision <= ?",
            )
            .run(account.accountId, anchor);
          store.db
            .prepare(
              "DELETE FROM sync_checkpoints WHERE account_id = ? AND revision < ?",
            )
            .run(account.accountId, anchor);
          store.db
            .prepare(
              "DELETE FROM sync_restore_points WHERE account_id = ? AND revision < ? AND pinned = 0",
            )
            .run(account.accountId, anchor);
          store.db
            .prepare(
              "UPDATE sync_head SET compacted_through = ? WHERE account_id = ?",
            )
            .run(anchor, account.accountId);
          store.db.exec("COMMIT");
        } catch (err) {
          store.db.exec("ROLLBACK");
          throw err;
        }
        sendJson(res, 200, { data: null });
        return;
      }

      if (req.method === "POST" && pathname === "/v1/hint-ticket") {
        const ticket = crypto.randomBytes(24).toString("hex");
        const expiresAt = Date.now() + 60_000;
        store.db
          .prepare("DELETE FROM sync_hint_tickets WHERE expires_at < ?")
          .run(Date.now());
        store.db
          .prepare(
            "INSERT INTO sync_hint_tickets(ticket, account_id, expires_at) VALUES(?, ?, ?)",
          )
          .run(ticket, account.accountId, expiresAt);
        sendJson(res, 200, {
          data: { ticket, account: account.accountId, expiresAt },
        });
        return;
      }

      // --- Attachment Blob Storage Routes ---
      if (pathname.startsWith("/v1/blobs/")) {
        const blobId = decodeURIComponent(pathname.slice("/v1/blobs/".length));
        if (!BLOB_ID_RE.test(blobId) || blobId.includes("..")) {
          sendJson(res, 400, { error: "Invalid blob identifier." });
          return;
        }
        const filePath = store.blobPath(account.accountId, blobId);

        if (req.method === "HEAD") {
          const meta = store.getBlobMeta(account.accountId, blobId);
          if (!meta || !fs.existsSync(filePath)) {
            res.writeHead(404);
            res.end();
            return;
          }
          res.writeHead(200, {
            "Content-Length": String(meta.size),
            "Content-Type": meta.mimeType,
            "X-Quanta-Sha256": meta.sha256,
          });
          res.end();
          return;
        }

        if (req.method === "PUT") {
          if (Number(req.headers["content-length"]) > MAX_BLOB_BYTES) {
            throw new HttpError(413, "Blob exceeds 250 MB limit.");
          }
          const mimeType = String(
            req.headers["content-type"] ?? "application/octet-stream",
          ).slice(0, 127);
          const expectedSha =
            typeof req.headers["x-quanta-sha256"] === "string"
              ? req.headers["x-quanta-sha256"].trim().toLowerCase()
              : null;
          const tmpPath = `${filePath}.${crypto.randomBytes(6).toString("hex")}.tmp`;
          const hash = crypto.createHash("sha256");
          const out = fs.createWriteStream(tmpPath, { flags: "wx" });
          let size = 0;
          try {
            await new Promise<void>((resolve, reject) => {
              let settled = false;
              const fail = (err: Error) => {
                if (settled) return;
                settled = true;
                out.destroy();
                req.destroy();
                reject(err);
              };
              req.on("data", (chunk: Buffer) => {
                size += chunk.length;
                if (size > MAX_BLOB_BYTES) {
                  fail(new HttpError(413, "Blob exceeds 250 MB limit."));
                  return;
                }
                hash.update(chunk);
                if (!out.write(chunk)) {
                  req.pause();
                  out.once("drain", () => req.resume());
                }
              });
              req.on("end", () => {
                out.end(() => {
                  if (!settled) {
                    settled = true;
                    resolve();
                  }
                });
              });
              req.on("error", (err) => fail(err));
              out.on("error", (err) => fail(err));
            });

            const actualSha = hash.digest("hex");
            if (expectedSha && expectedSha !== actualSha) {
              throw new HttpError(400, "Blob SHA-256 mismatch.");
            }
            fs.renameSync(tmpPath, filePath);
            const meta = {
              blobId,
              size,
              mimeType,
              sha256: actualSha,
              createdAt: new Date().toISOString(),
            };
            store.putBlobMeta(account.accountId, meta);
            sendJson(res, 200, { data: meta });
          } catch (err) {
            try {
              if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
            } catch {
              /* Ignore cleanup error. */
            }
            throw err;
          }
          return;
        }

        if (req.method === "GET") {
          const meta = store.getBlobMeta(account.accountId, blobId);
          if (!meta || !fs.existsSync(filePath)) {
            sendJson(res, 404, { error: "Blob not found." });
            return;
          }
          res.writeHead(200, {
            "Content-Type": meta.mimeType,
            "Content-Length": String(meta.size),
            "X-Quanta-Sha256": meta.sha256,
            "Cache-Control": "private, max-age=31536000, immutable",
          });
          // Closes the file when the client leaves early, and the response when reading fails.
          pipeline(fs.createReadStream(filePath), res, () => {});
          return;
        }

        if (req.method === "DELETE") {
          store.deleteBlobMeta(account.accountId, blobId);
          if (fs.existsSync(filePath)) fs.unlinkSync(filePath);
          sendJson(res, 200, { data: null });
          return;
        }
      }

      // --- Remote >Device Relay Routes ---
      if (req.method === "POST" && pathname === "/v1/relay/devices/register") {
        const body = (await readJsonBody(req)) as {
          deviceId?: string;
          deviceName?: string;
          approvedPaths?: string[];
        };
        if (
          typeof body?.deviceId !== "string" ||
          !body.deviceId.trim() ||
          typeof body?.deviceName !== "string" ||
          !body.deviceName.trim()
        ) {
          sendJson(res, 400, { error: "deviceId and deviceName are required." });
          return;
        }
        const device = store.registerRelayDevice(account.accountId, {
          deviceId: body.deviceId,
          deviceName: body.deviceName,
          approvedPaths: Array.isArray(body.approvedPaths)
            ? body.approvedPaths
            : undefined,
        });
        sendJson(res, 200, { data: device });
        return;
      }

      if (req.method === "GET" && pathname === "/v1/relay/devices") {
        const devices = store.listRelayDevices(account.accountId);
        sendJson(res, 200, { data: devices });
        return;
      }

      if (req.method === "POST" && pathname === "/v1/relay/send") {
        const body = (await readJsonBody(req)) as {
          id?: string;
          fromDevice?: string;
          targetDeviceId?: string;
          targetDeviceName?: string;
          text?: string;
          attachments?: unknown[];
          savePathAlias?: string | null;
        };
        const msg = store.enqueueRelayMessage(account.accountId, {
          id: body?.id,
          fromDevice: body?.fromDevice ?? "Unknown",
          targetDeviceId: body?.targetDeviceId,
          targetDeviceName: body?.targetDeviceName,
          text: body?.text,
          attachments: body?.attachments,
          savePathAlias: body?.savePathAlias ?? null,
        });
        broadcastRelay(account.accountId, msg.targetDeviceId, msg.id);
        sendJson(res, 201, { data: msg });
        return;
      }

      if (req.method === "GET" && pathname === "/v1/relay/inbox") {
        const deviceId = url.searchParams.get("deviceId") ?? undefined;
        const deviceName = url.searchParams.get("deviceName") ?? undefined;
        if (!deviceId?.trim() && !deviceName?.trim()) {
          sendJson(res, 400, {
            error: "deviceId or deviceName query parameter is required.",
          });
          return;
        }
        const messages = store.getRelayInbox(account.accountId, {
          deviceId,
          deviceName,
        });
        sendJson(res, 200, { data: messages });
        return;
      }

      if (req.method === "POST" && pathname === "/v1/relay/ack") {
        const body = (await readJsonBody(req)) as { ids?: string[] };
        if (!Array.isArray(body?.ids)) {
          sendJson(res, 400, { error: "ids array is required." });
          return;
        }
        const acked = store.ackRelayMessages(account.accountId, body.ids);
        sendJson(res, 200, { data: { acked } });
        return;
      }

      // --- Personal-Server Capture API & Materialized Views ---
      if (req.method === "POST" && pathname === "/v1/capture") {
        const body = (await readJsonBody(req)) as {
          text?: string;
          routes?: CaptureRouteSpec[];
          inSingularity?: boolean;
          kind?: string;
          pinned?: boolean;
          expiresAt?: number | null;
          sourceDevice?: string;
          attachments?: unknown[];
        };
        const captured = store.enqueueCapture(account.accountId, {
          text: body?.text,
          routes: body?.routes,
          inSingularity: body?.inSingularity,
          kind: body?.kind ?? null,
          pinned: body?.pinned,
          expiresAt: body?.expiresAt ?? null,
          sourceDevice: body?.sourceDevice ?? null,
          attachments: body?.attachments,
        });
        broadcastCapture(account.accountId, captured.id);
        sendJson(res, 201, { id: captured.id, queued: true });
        return;
      }

      if (req.method === "GET" && pathname === "/v1/capture/inbox") {
        const items = store.getCaptureInbox(account.accountId);
        sendJson(res, 200, { data: items });
        return;
      }

      if (req.method === "POST" && pathname === "/v1/capture/ack") {
        const body = (await readJsonBody(req)) as { ids?: string[] };
        if (!Array.isArray(body?.ids)) {
          sendJson(res, 400, { error: "ids array is required." });
          return;
        }
        const acked = store.ackCaptures(account.accountId, body.ids);
        sendJson(res, 200, { data: { acked } });
        return;
      }

      if (req.method === "GET" && pathname === "/v1/snapshot") {
        const snapshot = store.getMaterializedSnapshot(account.accountId);
        sendJson(res, 200, { data: snapshot });
        return;
      }

      if (req.method === "GET" && pathname === "/v1/projects") {
        const snapshot = store.getMaterializedSnapshot(account.accountId);
        const sectionsByProject = new Map<string, Array<Record<string, unknown>>>();
        for (const s of snapshot.sections) {
          const pid = String(s.projectId ?? "");
          const list = sectionsByProject.get(pid) ?? [];
          list.push(s);
          sectionsByProject.set(pid, list);
        }
        sendJson(res, 200, {
          data: {
            revision: snapshot.revision,
            sidebarGroups: snapshot.sidebarGroups,
            projects: snapshot.projects.map((p) => ({
              ...p,
              sections: sectionsByProject.get(String(p.id)) ?? [],
            })),
            sections: snapshot.sections,
          },
        });
        return;
      }

      if (req.method === "GET" && pathname === "/v1/search") {
        const q = url.searchParams.get("q") ?? "";
        const limit = Math.min(
          200,
          Math.max(1, parseNonNegInt(url.searchParams.get("limit"), 50)),
        );
        const result = store.searchMaterialized(account.accountId, q, limit);
        sendJson(res, 200, { data: result });
        return;
      }

      // --- Streamable JSON-RPC 2.0 MCP Endpoint ---
      if (req.method === "POST" && pathname === "/mcp") {
        const body = await readJsonBody(req);
        const response = handleMcpRequest(
          store,
          account.accountId,
          body,
          (captureId) => broadcastCapture(account.accountId, captureId),
        );
        if (response === null) {
          res.writeHead(202);
          res.end();
          return;
        }
        sendJson(res, 200, response);
        return;
      }

      sendJson(res, 404, { error: "Not found." });
    } catch (error) {
      if (error instanceof HttpError) {
        sendJson(res, error.status, { error: error.message });
        return;
      }
      // Bad JSON or percent-encoding is the caller's mistake; anything else is ours.
      if (error instanceof SyntaxError || error instanceof URIError) {
        sendJson(res, 400, { error: "The request could not be read." });
        return;
      }
      console.error(`${req.method} ${pathname} failed:`, error);
      sendJson(res, 500, { error: "The server could not finish this request." });
    }
  });

  // WebSocket server for Entanglement realtime hints (/v1/hints)
  const wss = new WebSocketServer({ noServer: true });
  const answered = new WeakSet<WebSocket>();
  const pingTimer = setInterval(() => {
    for (const ws of wss.clients) {
      if (!answered.delete(ws)) ws.terminate();
      else ws.ping();
    }
  }, HINT_PING_MS);
  pingTimer.unref();

  httpServer.on("upgrade", (req, socket, head) => {
    socket.on("error", () => socket.destroy());
    const url = parseUrl(req.url);
    if (url?.pathname !== "/v1/hints") {
      socket.write("HTTP/1.1 404 Not Found\r\n\r\n");
      socket.destroy();
      return;
    }
    const account = url.searchParams.get("account");
    const ticket = url.searchParams.get("ticket");
    if (!account || !ticket) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    const row = store.db
      .prepare(
        "SELECT expires_at FROM sync_hint_tickets WHERE ticket = ? AND account_id = ?",
      )
      .get(ticket, account) as { expires_at: number } | undefined;
    if (!row || Number(row.expires_at) < Date.now()) {
      socket.write("HTTP/1.1 401 Unauthorized\r\n\r\n");
      socket.destroy();
      return;
    }
    store.db
      .prepare("DELETE FROM sync_hint_tickets WHERE ticket = ?")
      .run(ticket);

    wss.handleUpgrade(req, socket, head, (ws) => {
      let set = socketsByAccount.get(account);
      if (!set) {
        set = new Set();
        socketsByAccount.set(account, set);
      }
      set.add(ws);
      answered.add(ws);
      ws.on("pong", () => answered.add(ws));
      ws.on("error", () => ws.terminate());
      ws.on("close", () => {
        set?.delete(ws);
        if (set?.size === 0) socketsByAccount.delete(account);
      });
    });
  });

  const host = config.host ?? "0.0.0.0";
  const port = config.port ?? 8787;
  await new Promise<void>((resolve, reject) => {
    httpServer.once("error", reject);
    httpServer.listen(port, host, () => resolve());
  });
  const addr = httpServer.address();
  const actualPort = typeof addr === "object" && addr ? addr.port : port;

  return {
    httpServer,
    store,
    port: actualPort,
    endpoint: `http://127.0.0.1:${actualPort}`,
    async close() {
      clearInterval(pingTimer);
      for (const peers of socketsByAccount.values()) {
        for (const ws of peers) ws.terminate();
      }
      socketsByAccount.clear();
      await new Promise<void>((resolve) => wss.close(() => resolve()));
      await new Promise<void>((resolve) => httpServer.close(() => resolve()));
      store.close();
    },
  };
}

function parseUrl(raw: string | undefined): URL | null {
  try {
    return new URL(raw ?? "/", "http://localhost");
  } catch {
    return null;
  }
}

class HttpError extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

function setCors(res: ServerResponse): void {
  res.setHeader("Access-Control-Allow-Origin", "*");
  res.setHeader(
    "Access-Control-Allow-Methods",
    "GET,POST,PUT,DELETE,HEAD,OPTIONS",
  );
  res.setHeader(
    "Access-Control-Allow-Headers",
    "Authorization,Content-Type,X-Quanta-Sha256",
  );
  res.setHeader("Access-Control-Max-Age", "86400");
}

function sendJson(res: ServerResponse, status: number, payload: unknown): void {
  if (res.headersSent) return;
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "Content-Type": "application/json; charset=utf-8",
    "Cache-Control": "no-store",
  });
  res.end(body);
}

async function readJsonBody(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > MAX_JSON_BYTES) {
      throw new HttpError(413, "Request payload too large.");
    }
    chunks.push(buf);
  }
  if (chunks.length === 0) return {};
  return JSON.parse(Buffer.concat(chunks).toString("utf8"));
}

function parseNonNegInt(value: string | null, fallback: number): number {
  const n = Number(value);
  return Number.isSafeInteger(n) && n >= 0 ? n : fallback;
}

function validCommit(v: CommitRequest): boolean {
  return (
    !!v &&
    typeof v.commitId === "string" &&
    v.commitId.length <= 128 &&
    Number.isInteger(v.parent) &&
    v.parent >= 0 &&
    Number.isInteger(v.schemaVersion) &&
    Number.isInteger(v.compatibleSince) &&
    typeof v.deviceId === "string" &&
    /^[a-f0-9]{64}$/i.test(v.stateDigest) &&
    Array.isArray(v.changes)
  );
}

function validCheckpoint(v: CheckpointInput): boolean {
  return (
    !!v &&
    Number.isInteger(v.revision) &&
    v.revision >= 0 &&
    Number.isInteger(v.schemaVersion) &&
    /^[a-f0-9]{64}$/i.test(v.stateDigest) &&
    Array.isArray(v.entities)
  );
}
