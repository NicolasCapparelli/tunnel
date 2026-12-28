import { DatabaseSync } from "node:sqlite";
import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";

export interface ServerConfig {
  dataDir: string;
  ownerAccountId?: string;
  ownerLabel?: string;
  ownerPassword?: string;
  ownerToken?: string;
}

export interface AuthenticatedAccount {
  accountId: string;
  label: string;
}

export interface BlobMeta {
  blobId: string;
  size: number;
  mimeType: string;
  sha256: string;
  createdAt: string;
}

export interface RelayDeviceRow {
  deviceId: string;
  deviceName: string;
  approvedPaths: string[];
  lastSeenAt: string;
  online: boolean;
}

export interface RelayMessageRow {
  id: string;
  fromDevice: string;
  targetDeviceId: string;
  targetDeviceName: string;
  text: string;
  attachments: unknown[];
  savePathAlias: string | null;
  createdAt: number;
}

export interface CaptureRouteSpec {
  projectName?: string;
  projectId?: string;
  sectionName?: string;
}

export interface CaptureInboxRow {
  id: string;
  text: string;
  routes: CaptureRouteSpec[];
  inSingularity: boolean;
  kind: string | null;
  pinned: boolean;
  expiresAt: number | null;
  sourceDevice: string | null;
  attachments: unknown[];
  createdAt: number;
}

export interface MaterializedSnapshot {
  revision: number;
  stateDigest: string | null;
  updatedAt: string | null;
  projects: Array<Record<string, unknown>>;
  sidebarGroups: Array<Record<string, unknown>>;
  sections: Array<Record<string, unknown>>;
  quanta: Array<Record<string, unknown>>;
  routes: Array<Record<string, unknown>>;
}

export interface MaterializedSearchResult {
  query: string;
  revision: number;
  projects: Array<Record<string, unknown>>;
  quanta: Array<
    Record<string, unknown> & {
      matchedRoutes: Array<{
        projectId: string;
        projectName: string;
        sectionId: string;
        sectionName: string;
      }>;
    }
  >;
}

const RELAY_ONLINE_WINDOW_MS = 5 * 60_000;
const ACKED_RETENTION_MS = 7 * 24 * 60 * 60_000;

export function sha256Hex(input: string | Buffer): string {
  return crypto.createHash("sha256").update(input).digest("hex");
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString("hex");
  const derived = crypto.scryptSync(password, salt, 32).toString("hex");
  return `scrypt:${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(":");
  if (parts.length !== 3 || parts[0] !== "scrypt") return false;
  const [, salt, expectedHex] = parts;
  const derived = crypto.scryptSync(password, salt, 32);
  const expected = Buffer.from(expectedHex, "hex");
  if (derived.length !== expected.length) return false;
  return crypto.timingSafeEqual(derived, expected);
}

export class QuantaServerStore {
  readonly db: DatabaseSync;
  readonly dataDir: string;
  readonly blobsDir: string;
  readonly ownerAccountId: string;
  bootstrapToken: string | null = null;

  constructor(config: ServerConfig) {
    this.dataDir = path.resolve(config.dataDir);
    this.blobsDir = path.join(this.dataDir, "blobs");
    this.ownerAccountId = config.ownerAccountId ?? "owner";
    fs.mkdirSync(this.dataDir, { recursive: true });
    fs.mkdirSync(this.blobsDir, { recursive: true });

    this.db = new DatabaseSync(path.join(this.dataDir, "quanta.sqlite"));
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA foreign_keys = ON;
      PRAGMA busy_timeout = 5000;

      CREATE TABLE IF NOT EXISTS accounts (
        id TEXT PRIMARY KEY,
        label TEXT NOT NULL,
        password_hash TEXT,
        created_at TEXT NOT NULL
      );

      CREATE TABLE IF NOT EXISTS auth_tokens (
        token_hash TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        device_label TEXT,
        created_at TEXT NOT NULL,
        last_used_at TEXT NOT NULL
      );
      CREATE INDEX IF NOT EXISTS idx_auth_tokens_account ON auth_tokens(account_id);

      CREATE TABLE IF NOT EXISTS sync_head (
        account_id TEXT PRIMARY KEY REFERENCES accounts(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        schema_version INTEGER NOT NULL,
        min_version INTEGER NOT NULL,
        state_digest TEXT NOT NULL,
        updated_at TEXT NOT NULL,
        compacted_through INTEGER NOT NULL DEFAULT 0
      );

      CREATE TABLE IF NOT EXISTS sync_commits (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        commit_id TEXT NOT NULL,
        request_json TEXT NOT NULL,
        committed_at TEXT NOT NULL,
        PRIMARY KEY (account_id, revision),
        UNIQUE (account_id, commit_id)
      );

      CREATE TABLE IF NOT EXISTS sync_checkpoints (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        schema_version INTEGER NOT NULL,
        state_digest TEXT NOT NULL,
        entities_json TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (account_id, revision)
      );

      CREATE TABLE IF NOT EXISTS sync_restore_points (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        revision INTEGER NOT NULL,
        kind TEXT NOT NULL,
        label TEXT,
        pinned INTEGER NOT NULL,
        device_label TEXT,
        created_at TEXT NOT NULL,
        PRIMARY KEY (account_id, revision, kind)
      );

      CREATE TABLE IF NOT EXISTS sync_hint_tickets (
        ticket TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        expires_at INTEGER NOT NULL
      );

      CREATE TABLE IF NOT EXISTS blobs (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        blob_id TEXT NOT NULL,
        size INTEGER NOT NULL,
        mime_type TEXT NOT NULL,
        sha256 TEXT NOT NULL,
        created_at TEXT NOT NULL,
        PRIMARY KEY (account_id, blob_id)
      );

      CREATE TABLE IF NOT EXISTS request_log (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        ts INTEGER NOT NULL,
        method TEXT NOT NULL,
        path TEXT NOT NULL,
        status INTEGER NOT NULL,
        duration_ms INTEGER NOT NULL,
        account_id TEXT
      );
      CREATE INDEX IF NOT EXISTS idx_request_log_ts ON request_log(ts);

      CREATE TABLE IF NOT EXISTS relay_devices (
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        device_id TEXT NOT NULL,
        device_name TEXT NOT NULL,
        approved_paths_json TEXT NOT NULL DEFAULT '[]',
        last_seen_at TEXT NOT NULL,
        PRIMARY KEY (account_id, device_id)
      );

      CREATE TABLE IF NOT EXISTS relay_messages (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        from_device TEXT NOT NULL,
        target_device_id TEXT NOT NULL,
        target_device_name TEXT NOT NULL,
        text TEXT NOT NULL,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        save_path_alias TEXT,
        created_at INTEGER NOT NULL,
        acked_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_relay_messages_inbox
        ON relay_messages(account_id, target_device_id, acked_at, created_at);

      CREATE TABLE IF NOT EXISTS capture_inbox (
        id TEXT PRIMARY KEY,
        account_id TEXT NOT NULL REFERENCES accounts(id) ON DELETE CASCADE,
        text TEXT NOT NULL,
        routes_json TEXT NOT NULL DEFAULT '[]',
        in_singularity INTEGER NOT NULL DEFAULT 1,
        kind TEXT,
        pinned INTEGER NOT NULL DEFAULT 0,
        expires_at INTEGER,
        source_device TEXT,
        attachments_json TEXT NOT NULL DEFAULT '[]',
        created_at INTEGER NOT NULL,
        acked_at INTEGER
      );
      CREATE INDEX IF NOT EXISTS idx_capture_inbox_pending
        ON capture_inbox(account_id, acked_at, created_at);
    `);

    this.bootstrapOwner(config);
  }

  private bootstrapOwner(config: ServerConfig): void {
    const now = new Date().toISOString();
    const label = config.ownerLabel?.trim() || "Personal Quanta";
    const existing = this.db
      .prepare("SELECT id, password_hash FROM accounts WHERE id = ?")
      .get(this.ownerAccountId) as { id: string; password_hash: string | null } | undefined;

    if (!existing) {
      this.db
        .prepare(
          "INSERT INTO accounts(id, label, password_hash, created_at) VALUES(?, ?, ?, ?)",
        )
        .run(
          this.ownerAccountId,
          label,
          config.ownerPassword ? hashPassword(config.ownerPassword) : null,
          now,
        );
    } else if (config.ownerPassword) {
      this.db
        .prepare("UPDATE accounts SET label = ?, password_hash = ? WHERE id = ?")
        .run(label, hashPassword(config.ownerPassword), this.ownerAccountId);
    }

    if (config.ownerToken) {
      this.registerToken(this.ownerAccountId, config.ownerToken, "configured-owner");
    } else if (!config.ownerPassword) {
      const tokenCount = this.db
        .prepare("SELECT COUNT(*) as c FROM auth_tokens WHERE account_id = ?")
        .get(this.ownerAccountId) as { c: number };
      if (Number(tokenCount.c) === 0) {
        const token = crypto.randomBytes(32).toString("hex");
        this.registerToken(this.ownerAccountId, token, "bootstrap");
        this.bootstrapToken = token;
        const tokenFile = path.join(this.dataDir, "bootstrap-token.txt");
        fs.writeFileSync(tokenFile, `${token}\n`, { mode: 0o600 });
      }
    }
  }

  registerToken(accountId: string, rawToken: string, deviceLabel: string | null): void {
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO auth_tokens(token_hash, account_id, device_label, created_at, last_used_at)
         VALUES(?, ?, ?, ?, ?)
         ON CONFLICT(token_hash) DO UPDATE SET last_used_at = excluded.last_used_at`,
      )
      .run(sha256Hex(rawToken), accountId, deviceLabel, now, now);
  }

  authenticateBearer(rawToken: string): AuthenticatedAccount | null {
    const tokenHash = sha256Hex(rawToken);
    const row = this.db
      .prepare(
        `SELECT a.id AS account_id, a.label AS label, t.last_used_at AS last_used_at
         FROM auth_tokens t
         JOIN accounts a ON a.id = t.account_id
         WHERE t.token_hash = ?`,
      )
      .get(tokenHash) as
      | { account_id: string; label: string; last_used_at: string }
      | undefined;
    if (!row) return null;
    // Minute precision is enough, and spares a disk write on every request.
    if (!(Date.now() - Date.parse(row.last_used_at) < 60_000)) {
      this.db
        .prepare("UPDATE auth_tokens SET last_used_at = ? WHERE token_hash = ?")
        .run(new Date().toISOString(), tokenHash);
    }
    return { accountId: row.account_id, label: row.label };
  }

  loginWithPassword(
    password: string,
    deviceLabel: string,
    accountId = this.ownerAccountId,
  ): { token: string; accountId: string; label: string } | null {
    const row = this.db
      .prepare("SELECT id, label, password_hash FROM accounts WHERE id = ?")
      .get(accountId) as
      | { id: string; label: string; password_hash: string | null }
      | undefined;
    if (!row?.password_hash || !verifyPassword(password, row.password_hash)) {
      return null;
    }
    const token = crypto.randomBytes(32).toString("hex");
    this.registerToken(row.id, token, deviceLabel.slice(0, 80) || "device");
    return { token, accountId: row.id, label: row.label };
  }

  blobPath(accountId: string, blobId: string): string {
    const safeAccount = accountId.replace(/[^a-zA-Z0-9._-]/g, "_");
    const dir = path.join(this.blobsDir, safeAccount);
    fs.mkdirSync(dir, { recursive: true });
    return path.join(dir, blobId);
  }

  getBlobMeta(accountId: string, blobId: string): BlobMeta | null {
    const row = this.db
      .prepare(
        "SELECT blob_id, size, mime_type, sha256, created_at FROM blobs WHERE account_id = ? AND blob_id = ?",
      )
      .get(accountId, blobId) as
      | {
          blob_id: string;
          size: number;
          mime_type: string;
          sha256: string;
          created_at: string;
        }
      | undefined;
    if (!row) return null;
    return {
      blobId: row.blob_id,
      size: Number(row.size),
      mimeType: row.mime_type,
      sha256: row.sha256,
      createdAt: row.created_at,
    };
  }

  putBlobMeta(accountId: string, meta: BlobMeta): void {
    this.db
      .prepare(
        `INSERT INTO blobs(account_id, blob_id, size, mime_type, sha256, created_at)
         VALUES(?, ?, ?, ?, ?, ?)
         ON CONFLICT(account_id, blob_id) DO UPDATE SET
           size = excluded.size, mime_type = excluded.mime_type, sha256 = excluded.sha256`,
      )
      .run(
        accountId,
        meta.blobId,
        meta.size,
        meta.mimeType,
        meta.sha256,
        meta.createdAt,
      );
  }

  deleteBlobMeta(accountId: string, blobId: string): void {
    this.db
      .prepare("DELETE FROM blobs WHERE account_id = ? AND blob_id = ?")
      .run(accountId, blobId);
  }

  recordRequest(
    method: string,
    reqPath: string,
    status: number,
    durationMs: number,
    accountId: string | null,
  ): void {
    try {
      this.db
        .prepare(
          "INSERT INTO request_log(ts, method, path, status, duration_ms, account_id) VALUES(?, ?, ?, ?, ?, ?)",
        )
        .run(Date.now(), method, reqPath, status, durationMs, accountId);
      // Periodically trim very old entries beyond 20,000 rows.
      if (Math.random() < 0.02) {
        this.db
          .prepare(
            "DELETE FROM request_log WHERE id NOT IN (SELECT id FROM request_log ORDER BY id DESC LIMIT 20000)",
          )
          .run();
      }
    } catch {
      /* Never break API requests on logging errors. */
    }
  }

  // --- Remote >Device Relay ---

  registerRelayDevice(
    accountId: string,
    input: { deviceId: string; deviceName: string; approvedPaths?: string[] },
  ): RelayDeviceRow {
    const deviceId = input.deviceId.trim().slice(0, 128);
    const deviceName = input.deviceName.trim().slice(0, 80);
    if (!deviceId || !deviceName) {
      throw new Error("deviceId and deviceName are required.");
    }
    const approvedPaths = Array.isArray(input.approvedPaths)
      ? Array.from(
          new Set(
            input.approvedPaths
              .filter((p): p is string => typeof p === "string")
              .map((p) => p.trim())
              .filter((p) => /^[a-zA-Z0-9][a-zA-Z0-9._-]{0,63}$/.test(p) && !p.includes("..")),
          ),
        )
      : [];
    const now = new Date().toISOString();
    this.db
      .prepare(
        `INSERT INTO relay_devices(account_id, device_id, device_name, approved_paths_json, last_seen_at)
         VALUES(?, ?, ?, ?, ?)
         ON CONFLICT(account_id, device_id) DO UPDATE SET
           device_name = excluded.device_name,
           approved_paths_json = excluded.approved_paths_json,
           last_seen_at = excluded.last_seen_at`,
      )
      .run(accountId, deviceId, deviceName, JSON.stringify(approvedPaths), now);
    return {
      deviceId,
      deviceName,
      approvedPaths,
      lastSeenAt: now,
      online: true,
    };
  }

  listRelayDevices(accountId: string): RelayDeviceRow[] {
    const rows = this.db
      .prepare(
        `SELECT device_id, device_name, approved_paths_json, last_seen_at
         FROM relay_devices
         WHERE account_id = ?
         ORDER BY last_seen_at DESC`,
      )
      .all(accountId) as Array<{
      device_id: string;
      device_name: string;
      approved_paths_json: string;
      last_seen_at: string;
    }>;
    const nowMs = Date.now();
    return rows.map((r) => {
      const lastMs = Date.parse(r.last_seen_at);
      let approvedPaths: string[] = [];
      try {
        const parsed = JSON.parse(r.approved_paths_json);
        if (Array.isArray(parsed)) {
          approvedPaths = parsed.filter((v): v is string => typeof v === "string");
        }
      } catch {
        approvedPaths = [];
      }
      return {
        deviceId: r.device_id,
        deviceName: r.device_name,
        approvedPaths,
        lastSeenAt: r.last_seen_at,
        online: Number.isFinite(lastMs) && nowMs - lastMs <= RELAY_ONLINE_WINDOW_MS,
      };
    });
  }

  enqueueRelayMessage(
    accountId: string,
    input: {
      id?: string;
      fromDevice: string;
      targetDeviceId?: string;
      targetDeviceName?: string;
      text?: string;
      attachments?: unknown[];
      savePathAlias?: string | null;
    },
  ): RelayMessageRow {
    const text = typeof input.text === "string" ? input.text : "";
    const attachments = Array.isArray(input.attachments) ? input.attachments : [];
    if (!text.trim() && attachments.length === 0) {
      throw new Error("Relay message must include text or attachments.");
    }
    const fromDevice =
      typeof input.fromDevice === "string" && input.fromDevice.trim()
        ? input.fromDevice.trim().slice(0, 80)
        : "Unknown";
    let targetDeviceId =
      typeof input.targetDeviceId === "string" ? input.targetDeviceId.trim().slice(0, 128) : "";
    let targetDeviceName =
      typeof input.targetDeviceName === "string" ? input.targetDeviceName.trim().slice(0, 80) : "";

    if (!targetDeviceId && !targetDeviceName) {
      throw new Error("targetDeviceId or targetDeviceName is required.");
    }
    if (!targetDeviceId && targetDeviceName) {
      const match = this.db
        .prepare(
          "SELECT device_id, device_name FROM relay_devices WHERE account_id = ? AND LOWER(device_name) = LOWER(?) LIMIT 1",
        )
        .get(accountId, targetDeviceName) as
        | { device_id: string; device_name: string }
        | undefined;
      if (match) {
        targetDeviceId = match.device_id;
        targetDeviceName = match.device_name;
      }
    } else if (targetDeviceId && !targetDeviceName) {
      const match = this.db
        .prepare(
          "SELECT device_name FROM relay_devices WHERE account_id = ? AND device_id = ? LIMIT 1",
        )
        .get(accountId, targetDeviceId) as { device_name: string } | undefined;
      targetDeviceName = match?.device_name ?? targetDeviceId;
    }

    const id =
      typeof input.id === "string" && /^[a-zA-Z0-9._-]{4,128}$/.test(input.id.trim())
        ? input.id.trim()
        : `rly-${crypto.randomBytes(12).toString("hex")}`;
    const savePathAlias =
      typeof input.savePathAlias === "string" && input.savePathAlias.trim()
        ? input.savePathAlias.trim().slice(0, 64)
        : null;
    const createdAt = Date.now();

    this.db
      .prepare(
        `INSERT OR REPLACE INTO relay_messages(
           id, account_id, from_device, target_device_id, target_device_name,
           text, attachments_json, save_path_alias, created_at, acked_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        id,
        accountId,
        fromDevice,
        targetDeviceId,
        targetDeviceName,
        text,
        JSON.stringify(attachments),
        savePathAlias,
        createdAt,
      );

    return {
      id,
      fromDevice,
      targetDeviceId,
      targetDeviceName,
      text,
      attachments,
      savePathAlias,
      createdAt,
    };
  }

  getRelayInbox(
    accountId: string,
    query: { deviceId?: string; deviceName?: string },
  ): RelayMessageRow[] {
    const deviceId = query.deviceId?.trim() ?? "";
    let deviceName = query.deviceName?.trim() ?? "";
    if (!deviceId && !deviceName) {
      throw new Error("deviceId or deviceName query parameter is required.");
    }
    if (deviceId && !deviceName) {
      const reg = this.db
        .prepare(
          "SELECT device_name FROM relay_devices WHERE account_id = ? AND device_id = ?",
        )
        .get(accountId, deviceId) as { device_name: string } | undefined;
      if (reg) deviceName = reg.device_name;
    }

    let rows: Array<{
      id: string;
      from_device: string;
      target_device_id: string;
      target_device_name: string;
      text: string;
      attachments_json: string;
      save_path_alias: string | null;
      created_at: number;
    }>;

    if (deviceId && deviceName) {
      rows = this.db
        .prepare(
          `SELECT id, from_device, target_device_id, target_device_name, text,
                  attachments_json, save_path_alias, created_at
           FROM relay_messages
           WHERE account_id = ? AND acked_at IS NULL
             AND (target_device_id = ? OR LOWER(target_device_name) = LOWER(?))
           ORDER BY created_at ASC`,
        )
        .all(accountId, deviceId, deviceName) as typeof rows;
    } else if (deviceId) {
      rows = this.db
        .prepare(
          `SELECT id, from_device, target_device_id, target_device_name, text,
                  attachments_json, save_path_alias, created_at
           FROM relay_messages
           WHERE account_id = ? AND acked_at IS NULL AND target_device_id = ?
           ORDER BY created_at ASC`,
        )
        .all(accountId, deviceId) as typeof rows;
    } else {
      rows = this.db
        .prepare(
          `SELECT id, from_device, target_device_id, target_device_name, text,
                  attachments_json, save_path_alias, created_at
           FROM relay_messages
           WHERE account_id = ? AND acked_at IS NULL AND LOWER(target_device_name) = LOWER(?)
           ORDER BY created_at ASC`,
        )
        .all(accountId, deviceName) as typeof rows;
    }

    return rows.map((r) => ({
      id: r.id,
      fromDevice: r.from_device,
      targetDeviceId: r.target_device_id,
      targetDeviceName: r.target_device_name,
      text: r.text,
      attachments: safeJsonArray(r.attachments_json),
      savePathAlias: r.save_path_alias ?? null,
      createdAt: Number(r.created_at),
    }));
  }

  ackRelayMessages(accountId: string, ids: readonly string[]): number {
    const cleanIds = ids
      .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      .slice(0, 1000);
    if (cleanIds.length === 0) return 0;
    const now = Date.now();
    const stmt = this.db.prepare(
      "UPDATE relay_messages SET acked_at = ? WHERE account_id = ? AND id = ? AND acked_at IS NULL",
    );
    let acked = 0;
    for (const id of cleanIds) {
      const res = stmt.run(now, accountId, id);
      acked += Number(res.changes ?? 0);
    }
    this.db
      .prepare(
        "DELETE FROM relay_messages WHERE account_id = ? AND acked_at IS NOT NULL AND acked_at < ?",
      )
      .run(accountId, now - ACKED_RETENTION_MS);
    return acked;
  }

  // --- Capture Inbox (External API / MCP) ---

  enqueueCapture(
    accountId: string,
    input: {
      text?: string;
      routes?: CaptureRouteSpec[];
      inSingularity?: boolean;
      kind?: string | null;
      pinned?: boolean;
      expiresAt?: number | null;
      sourceDevice?: string | null;
      attachments?: unknown[];
    },
  ): CaptureInboxRow {
    const text = typeof input.text === "string" ? input.text.trim() : "";
    const attachments = Array.isArray(input.attachments) ? input.attachments : [];
    if (!text && attachments.length === 0) {
      throw new Error("Capture requires non-empty text or attachments.");
    }
    const routes: CaptureRouteSpec[] = Array.isArray(input.routes)
      ? input.routes
          .filter((r): r is CaptureRouteSpec => !!r && typeof r === "object")
          .map((r) => ({
            ...(typeof r.projectId === "string" && r.projectId.trim()
              ? { projectId: r.projectId.trim() }
              : {}),
            ...(typeof r.projectName === "string" && r.projectName.trim()
              ? { projectName: r.projectName.trim() }
              : {}),
            ...(typeof r.sectionName === "string" && r.sectionName.trim()
              ? { sectionName: r.sectionName.trim() }
              : {}),
          }))
          .filter((r) => r.projectId || r.projectName)
      : [];
    const inSingularity =
      typeof input.inSingularity === "boolean"
        ? input.inSingularity
        : routes.length === 0;
    const allowedKinds = new Set([
      "note",
      "task",
      "ephemeral",
      "decision",
      "question",
      "idea",
      "snippet",
      "link",
    ]);
    const kind =
      typeof input.kind === "string" && allowedKinds.has(input.kind)
        ? input.kind
        : null;
    const pinned = Boolean(input.pinned);
    const expiresAt =
      typeof input.expiresAt === "number" && Number.isFinite(input.expiresAt) && input.expiresAt > 0
        ? Math.floor(input.expiresAt)
        : null;
    const sourceDevice =
      typeof input.sourceDevice === "string" && input.sourceDevice.trim()
        ? input.sourceDevice.trim().slice(0, 80)
        : null;
    const id = `cap-${crypto.randomBytes(12).toString("hex")}`;
    const createdAt = Date.now();

    this.db
      .prepare(
        `INSERT INTO capture_inbox(
           id, account_id, text, routes_json, in_singularity, kind,
           pinned, expires_at, source_device, attachments_json, created_at, acked_at
         ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL)`,
      )
      .run(
        id,
        accountId,
        text,
        JSON.stringify(routes),
        inSingularity ? 1 : 0,
        kind,
        pinned ? 1 : 0,
        expiresAt,
        sourceDevice,
        JSON.stringify(attachments),
        createdAt,
      );

    return {
      id,
      text,
      routes,
      inSingularity,
      kind,
      pinned,
      expiresAt,
      sourceDevice,
      attachments,
      createdAt,
    };
  }

  getCaptureInbox(accountId: string): CaptureInboxRow[] {
    const rows = this.db
      .prepare(
        `SELECT id, text, routes_json, in_singularity, kind, pinned,
                expires_at, source_device, attachments_json, created_at
         FROM capture_inbox
         WHERE account_id = ? AND acked_at IS NULL
         ORDER BY created_at ASC`,
      )
      .all(accountId) as Array<{
      id: string;
      text: string;
      routes_json: string;
      in_singularity: number;
      kind: string | null;
      pinned: number;
      expires_at: number | null;
      source_device: string | null;
      attachments_json: string;
      created_at: number;
    }>;

    return rows.map((r) => ({
      id: r.id,
      text: r.text,
      routes: safeJsonArray(r.routes_json) as CaptureRouteSpec[],
      inSingularity: Number(r.in_singularity) === 1,
      kind: r.kind ?? null,
      pinned: Number(r.pinned) === 1,
      expiresAt: r.expires_at == null ? null : Number(r.expires_at),
      sourceDevice: r.source_device ?? null,
      attachments: safeJsonArray(r.attachments_json),
      createdAt: Number(r.created_at),
    }));
  }

  ackCaptures(accountId: string, ids: readonly string[]): number {
    const cleanIds = ids
      .filter((id): id is string => typeof id === "string" && id.trim().length > 0)
      .slice(0, 1000);
    if (cleanIds.length === 0) return 0;
    const now = Date.now();
    const stmt = this.db.prepare(
      "UPDATE capture_inbox SET acked_at = ? WHERE account_id = ? AND id = ? AND acked_at IS NULL",
    );
    let acked = 0;
    for (const id of cleanIds) {
      const res = stmt.run(now, accountId, id);
      acked += Number(res.changes ?? 0);
    }
    this.db
      .prepare(
        "DELETE FROM capture_inbox WHERE account_id = ? AND acked_at IS NOT NULL AND acked_at < ?",
      )
      .run(accountId, now - ACKED_RETENTION_MS);
    return acked;
  }

  // --- Materialized Snapshot & Search from Entanglement Checkpoint + Commits ---

  getMaterializedSnapshot(accountId: string): MaterializedSnapshot {
    const head = this.db
      .prepare(
        "SELECT revision, state_digest, updated_at FROM sync_head WHERE account_id = ?",
      )
      .get(accountId) as
      | { revision: number; state_digest: string; updated_at: string }
      | undefined;

    const collections = new Map<string, Map<string, Record<string, unknown>>>([
      ["quanta_projects", new Map()],
      ["quanta_sidebar_groups", new Map()],
      ["quanta_sections", new Map()],
      ["quanta_items", new Map()],
      ["quanta_routes", new Map()],
    ]);

    const applyEntry = (raw: unknown) => {
      if (!raw || typeof raw !== "object") return;
      const entry = raw as {
        collection?: unknown;
        id?: unknown;
        op?: unknown;
        value?: unknown;
      };
      if (typeof entry.collection !== "string" || typeof entry.id !== "string") {
        return;
      }
      let col = collections.get(entry.collection);
      if (!col) {
        col = new Map();
        collections.set(entry.collection, col);
      }
      const op = typeof entry.op === "string" ? entry.op : entry.value === null ? "delete" : "put";
      if (op === "delete" || entry.value === null) {
        col.delete(entry.id);
        return;
      }
      let doc: unknown = entry.value;
      if (typeof doc === "string") {
        try {
          doc = JSON.parse(doc);
        } catch {
          return;
        }
      }
      if (!doc || typeof doc !== "object") return;
      if (op === "patch") {
        const existing = col.get(entry.id) ?? {};
        col.set(entry.id, { ...existing, ...(doc as Record<string, unknown>) });
      } else {
        col.set(entry.id, doc as Record<string, unknown>);
      }
    };

    const checkpoint = this.db
      .prepare(
        `SELECT revision, entities_json
         FROM sync_checkpoints
         WHERE account_id = ?
         ORDER BY revision DESC LIMIT 1`,
      )
      .get(accountId) as { revision: number; entities_json: string } | undefined;

    let baseRevision = 0;
    if (checkpoint) {
      baseRevision = Number(checkpoint.revision);
      const entities = safeJsonArray(checkpoint.entities_json);
      for (const entity of entities) {
        applyEntry(entity);
      }
    }

    const commits = this.db
      .prepare(
        `SELECT revision, request_json
         FROM sync_commits
         WHERE account_id = ? AND revision > ?
         ORDER BY revision ASC`,
      )
      .all(accountId, baseRevision) as Array<{
      revision: number;
      request_json: string;
    }>;

    let maxRev = baseRevision;
    for (const commit of commits) {
      maxRev = Math.max(maxRev, Number(commit.revision));
      try {
        const parsed = JSON.parse(commit.request_json) as { changes?: unknown[] };
        if (Array.isArray(parsed.changes)) {
          for (const change of parsed.changes) {
            applyEntry(change);
          }
        }
      } catch {
        /* Skip malformed commit JSON. */
      }
    }

    const bySortThenName = (
      a: Record<string, unknown>,
      b: Record<string, unknown>,
    ) =>
      Number(a.sortOrder ?? 0) - Number(b.sortOrder ?? 0) ||
      String(a.name ?? "").localeCompare(String(b.name ?? ""));

    const projects = Array.from(collections.get("quanta_projects")!.values()).sort(
      bySortThenName,
    );
    const sidebarGroups = Array.from(
      collections.get("quanta_sidebar_groups")!.values(),
    ).sort(bySortThenName);
    const sections = Array.from(collections.get("quanta_sections")!.values()).sort(
      bySortThenName,
    );
    const quanta = Array.from(collections.get("quanta_items")!.values()).sort(
      (a, b) => Number(b.createdAt ?? 0) - Number(a.createdAt ?? 0),
    );
    const routes = Array.from(collections.get("quanta_routes")!.values()).sort(
      (a, b) => Number(a.createdAt ?? 0) - Number(b.createdAt ?? 0),
    );

    return {
      revision: Number(head?.revision ?? maxRev),
      stateDigest: head?.state_digest ?? null,
      updatedAt: head?.updated_at ?? null,
      projects,
      sidebarGroups,
      sections,
      quanta,
      routes,
    };
  }

  searchMaterialized(
    accountId: string,
    rawQuery: string,
    limit = 50,
  ): MaterializedSearchResult {
    const snap = this.getMaterializedSnapshot(accountId);
    const query = rawQuery.trim();
    const tokens = query
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    const maxResults = Math.min(200, Math.max(1, Math.floor(limit)));
    const now = Date.now();

    const projectById = new Map<string, Record<string, unknown>>();
    for (const p of snap.projects) projectById.set(String(p.id), p);
    const sectionById = new Map<string, Record<string, unknown>>();
    for (const s of snap.sections) sectionById.set(String(s.id), s);

    const routesByQuanta = new Map<
      string,
      Array<{
        projectId: string;
        projectName: string;
        sectionId: string;
        sectionName: string;
      }>
    >();
    for (const r of snap.routes) {
      const qId = String(r.quantaId ?? "");
      const pId = String(r.projectId ?? "");
      const sId = String(r.sectionId ?? "");
      const list = routesByQuanta.get(qId) ?? [];
      list.push({
        projectId: pId,
        projectName: String(projectById.get(pId)?.name ?? ""),
        sectionId: sId,
        sectionName: String(sectionById.get(sId)?.name ?? ""),
      });
      routesByQuanta.set(qId, list);
    }

    const matchedProjects = snap.projects
      .filter((p) => {
        if (tokens.length === 0) return true;
        const hay = `${String(p.name ?? "")} ${String(p.defaultSectionName ?? "")}`.toLowerCase();
        return tokens.every((t) => hay.includes(t));
      })
      .slice(0, maxResults);

    const matchedQuanta: MaterializedSearchResult["quanta"] = [];
    for (const item of snap.quanta) {
      const expiresAt = Number(item.expiresAt ?? 0);
      if (expiresAt > 0 && expiresAt <= now) continue;
      const itemRoutes = routesByQuanta.get(String(item.id)) ?? [];
      if (tokens.length > 0) {
        const attachmentNames = Array.isArray(item.attachments)
          ? item.attachments
              .map((a) =>
                a && typeof a === "object" ? String((a as { name?: unknown }).name ?? "") : "",
              )
              .join(" ")
          : "";
        const routeNames = itemRoutes
          .map((r) => `${r.projectName} ${r.sectionName}`)
          .join(" ");
        const hay = `${String(item.text ?? "")} ${String(item.kind ?? "")} ${String(item.sourceDevice ?? "")} ${attachmentNames} ${routeNames}`.toLowerCase();
        if (!tokens.every((t) => hay.includes(t))) continue;
      }
      matchedQuanta.push({
        ...item,
        matchedRoutes: itemRoutes,
      });
      if (matchedQuanta.length >= maxResults) break;
    }

    return {
      query,
      revision: snap.revision,
      projects: matchedProjects,
      quanta: matchedQuanta,
    };
  }

  close(): void {
    this.db.close();
  }
}

function safeJsonArray(raw: string | null | undefined): unknown[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}
