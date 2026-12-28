import {
  AuthRequiredError,
  BackendError,
  Collection,
  Emitter,
  EntanglementDb,
  FatalBackendError,
  HistoryUnavailableError,
  MergePolicy,
  Ref,
  Schema,
  StateDigest,
  TransientBackendError,
  changeFromJson,
  changeToJson,
  commitRequestToJson,
  type AccountSource,
  type Checkpoint,
  type Commit,
  type CommitRequest,
  type Head,
  type Json,
  type RestorePoint,
  type RestorePointKey,
  type SqlExecutor,
  type SubmitResult,
  type SyncBackend,
  type Unsubscribe,
} from "@entanglement/core";
import { pbkdf2 } from "@noble/hashes/pbkdf2";
import { sha256 } from "@noble/hashes/sha2";
import { bytesToHex, utf8ToBytes } from "@noble/ciphers/utils.js";
import { MAX_ATTACHMENT_BYTES } from "./index";

export const DEFAULT_SECTION_NAME = "Ideas";

export interface QuantaAttachment {
  id: string;
  blobId: string;
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  kind: "image" | "file" | "audio";
}

export type QuantaKind =
  | "note"
  | "task"
  | "ephemeral"
  | "decision"
  | "question"
  | "idea"
  | "snippet"
  | "link";

export interface ProjectRecord {
  id: string;
  name: string;
  parentId: string | null;
  groupId?: string | null;
  defaultSectionName: string;
  sortOrder: number;
  locked?: boolean;
  lockPassphraseHash?: string | null;
  createdAt: number;
  updatedAt: number;
}

export interface SidebarGroupRecord {
  id: string;
  name: string;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface SectionRecord {
  id: string;
  projectId: string;
  name: string;
  isUniversal?: boolean;
  sortOrder: number;
  createdAt: number;
  updatedAt: number;
}

export interface QuantaRecord {
  id: string;
  text: string;
  attachments: QuantaAttachment[];
  inSingularity: boolean;
  sourceDevice: string | null;
  kind?: QuantaKind;
  pinned?: boolean;
  completedAt?: number | null;
  expiresAt?: number | null;
  createdAt: number;
  updatedAt: number;
}

export interface QuantaRouteRecord {
  id: string;
  quantaId: string;
  projectId: string;
  sectionId: string;
  createdAt: number;
}

export interface QuantaSession {
  accessToken(): Promise<string | null>;
}

export interface QuantaAuthRecord {
  endpoint: string;
  token: string;
  accountId: string;
  label: string;
}

export type AppIconId = "quantum" | "faceted" | "refracted" | "core";

export interface QuantaSettings {
  drawerSide: "left" | "right";
  defaultSectionName: string;
  includeSubprojectQuanta: boolean;
  appIcon?: AppIconId;
}

export const DEFAULT_QUANTA_SETTINGS: QuantaSettings = {
  drawerSide: "left",
  defaultSectionName: DEFAULT_SECTION_NAME,
  includeSubprojectQuanta: false,
  appIcon: "quantum",
};

const encode = <T>(value: T): Json => JSON.parse(JSON.stringify(value)) as Json;

export const quantaProjects = new Collection<ProjectRecord>("quanta_projects", {
  decode: (json) => json as unknown as ProjectRecord,
  encode,
  idOf: (value) => value.id,
  fields: [
    "id",
    "name",
    "parentId",
    "groupId",
    "defaultSectionName",
    "sortOrder",
    "locked",
    "lockPassphraseHash",
    "createdAt",
    "updatedAt",
  ],
  indexes: ["parentId", "name", "updatedAt"],
  merge: MergePolicy.fieldwise(),
});

export const quantaSidebarGroups = new Collection<SidebarGroupRecord>(
  "quanta_sidebar_groups",
  {
    decode: (json) => json as unknown as SidebarGroupRecord,
    encode,
    idOf: (value) => value.id,
    fields: ["id", "name", "sortOrder", "createdAt", "updatedAt"],
    indexes: ["sortOrder", "name"],
    merge: MergePolicy.fieldwise(),
  },
);

export const quantaSections = new Collection<SectionRecord>("quanta_sections", {
  decode: (json) => json as unknown as SectionRecord,
  encode,
  idOf: (value) => value.id,
  fields: [
    "id",
    "projectId",
    "name",
    "isUniversal",
    "sortOrder",
    "createdAt",
    "updatedAt",
  ],
  indexes: ["projectId", "name"],
  refs: (doc) => [new Ref(quantaProjects.name, String(doc.projectId))],
  merge: MergePolicy.fieldwise(),
});

export const quantaItems = new Collection<QuantaRecord>("quanta_items", {
  decode: (json) => json as unknown as QuantaRecord,
  encode,
  idOf: (value) => value.id,
  fields: [
    "id",
    "text",
    "attachments",
    "inSingularity",
    "sourceDevice",
    "kind",
    "pinned",
    "completedAt",
    "expiresAt",
    "createdAt",
    "updatedAt",
  ],
  indexes: ["createdAt", "updatedAt", "inSingularity"],
  merge: MergePolicy.fieldwise(),
});

export const quantaRoutes = new Collection<QuantaRouteRecord>("quanta_routes", {
  decode: (json) => json as unknown as QuantaRouteRecord,
  encode,
  idOf: (value) => value.id,
  fields: ["id", "quantaId", "projectId", "sectionId", "createdAt"],
  indexes: ["quantaId", "projectId", "sectionId"],
  refs: (doc) => [
    new Ref(quantaItems.name, String(doc.quantaId)),
    new Ref(quantaProjects.name, String(doc.projectId)),
    new Ref(quantaSections.name, String(doc.sectionId)),
  ],
  merge: MergePolicy.wholeDocument,
});

export const quantaSchema = new Schema({
  version: 1,
  collections: [
    quantaProjects,
    quantaSidebarGroups,
    quantaSections,
    quantaItems,
    quantaRoutes,
  ],
});

export function normalizeServerEndpoint(raw: string): string {
  const trimmed = raw.trim().replace(/\/+$/, "");
  if (!/^https?:\/\/[^/\s]+/i.test(trimmed)) {
    throw new Error("Server URL must start with http:// or https://.");
  }
  return trimmed;
}

/** Entanglement AccountSource for self-hosted Quanta server accounts. */
export class QuantaAccountSource implements AccountSource {
  private readonly changes = new Emitter<string | null>();
  private account: string | null;

  constructor(account: string | null = null) {
    this.account = account;
  }

  setAccount(account: string | null): void {
    if (account === this.account) return;
    this.account = account;
    this.changes.emit(account);
  }

  currentAccount(): string | null {
    return this.account;
  }

  onAccountChange(listener: (account: string | null) => void): Unsubscribe {
    return this.changes.on(listener);
  }
}

const DEFAULT_API_TIMEOUT_MS = 15_000;
const DEFAULT_BLOB_TIMEOUT_MS = 120_000;
const DEFAULT_WS_OPEN_TIMEOUT_MS = 15_000;

export function buildHintsSocketUrl(
  endpoint: string,
  account: string,
  ticket: string,
): string {
  const normalized = normalizeServerEndpoint(endpoint);
  const wsBase = normalized
    .replace(/^https:/i, "wss:")
    .replace(/^http:/i, "ws:");
  return `${wsBase}/v1/hints?account=${encodeURIComponent(account)}&ticket=${encodeURIComponent(ticket)}`;
}

async function fetchWithTimeout(
  request: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
  activeControllers?: Set<AbortController>,
): Promise<Response> {
  const controller =
    typeof AbortController === "function" ? new AbortController() : null;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  if (controller) {
    activeControllers?.add(controller);
    timer = setTimeout(() => {
      timedOut = true;
      controller.abort();
    }, timeoutMs);
  }

  try {
    return await request(url, {
      ...init,
      ...(controller ? { signal: controller.signal } : {}),
    });
  } catch (error) {
    if (timedOut) {
      throw new Error(
        "Request timed out. Check your server and Tailscale/network connection.",
      );
    }
    throw error;
  } finally {
    if (timer) clearTimeout(timer);
    if (controller) activeControllers?.delete(controller);
  }
}

/** Entanglement SyncBackend over a self-hosted Quanta server (HTTP/HTTPS + WS hints). */
export class QuantaSyncBackend implements SyncBackend {
  private readonly endpoint: string;
  private readonly session: QuantaSession;
  private readonly request: typeof fetch;
  private readonly timeoutMs: number;
  private readonly hints = new Emitter<void>();
  private readonly activeControllers = new Set<AbortController>();
  private socket: WebSocket | null = null;
  private hintRun = 0;
  private running = false;
  private disposed = false;

  constructor(
    endpoint: string,
    session: QuantaSession,
    request: typeof fetch = (input, init) => globalThis.fetch(input, init),
    timeoutMs = DEFAULT_API_TIMEOUT_MS,
  ) {
    this.endpoint = normalizeServerEndpoint(endpoint);
    this.session = session;
    this.request = request;
    this.timeoutMs = timeoutMs;
  }

  close(): void {
    this.disposed = true;
    this.hintRun++;
    for (const controller of this.activeControllers) {
      try {
        controller.abort();
      } catch {
        /* Ignore abort errors. */
      }
    }
    this.activeControllers.clear();
    try {
      this.socket?.close();
    } catch {
      /* Ignore close errors. */
    }
    this.socket = null;
  }

  reconnectHints(): void {
    if (this.disposed || this.hints.listenerCount === 0) return;
    this.hintRun++;
    try {
      this.socket?.close();
    } catch {
      /* Ignore close errors. */
    }
    this.socket = null;
    this.running = false;
    void this.followHints();
  }

  async head(): Promise<Head | null> {
    const value = await this.call<Record<string, unknown> | null>(
      "GET",
      "/v1/head",
    );
    if (!value || Number(value.revision) === 0) return null;
    return {
      revision: Number(value.revision),
      schemaVersion: Number(value.schemaVersion),
      minVersion: Number(value.minVersion),
      stateDigest: StateDigest.parse(String(value.stateDigest)),
      updatedAt: new Date(String(value.updatedAt)),
    };
  }

  async commits({
    after,
    upTo,
    limit = 200,
  }: {
    after: number;
    upTo: number;
    limit?: number;
  }): Promise<Commit[]> {
    const values = await this.call<
      Array<{
        revision: number;
        committedAt: string;
        request: Record<string, unknown> & {
          stateDigest: string;
          changes: unknown[];
        };
      }>
    >("GET", `/v1/commits?after=${after}&upTo=${upTo}&limit=${limit}`);
    return values.map((row) => ({
      revision: Number(row.revision),
      committedAt: new Date(String(row.committedAt)),
      request: {
        ...(row.request as unknown as CommitRequest),
        stateDigest: StateDigest.parse(String(row.request.stateDigest)),
        changes: (row.request.changes as Json[]).map((change) =>
          changeFromJson(change),
        ),
      },
    }));
  }

  submit(request: CommitRequest): Promise<SubmitResult> {
    return this.call("POST", "/v1/submit", commitRequestToJson(request));
  }

  async checkpoint({
    atOrBefore,
  }: {
    atOrBefore: number;
  }): Promise<Checkpoint | null> {
    const row = await this.call<{
      revision: number;
      schemaVersion: number;
      stateDigest: string;
      entities: Json[];
      createdAt: string;
    } | null>("GET", `/v1/checkpoint?atOrBefore=${atOrBefore}`);
    if (!row) return null;
    return {
      revision: Number(row.revision),
      schemaVersion: Number(row.schemaVersion),
      stateDigest: StateDigest.parse(String(row.stateDigest)),
      entities: row.entities.map((entity) => changeFromJson(entity)),
      createdAt: new Date(String(row.createdAt)),
    };
  }

  putCheckpoint(checkpoint: Checkpoint): Promise<void> {
    return this.call("POST", "/v1/checkpoint", {
      ...checkpoint,
      stateDigest: checkpoint.stateDigest.hex,
      entities: checkpoint.entities.map(changeToJson),
    });
  }

  async restorePoints(): Promise<RestorePoint[]> {
    const rows = await this.call<
      Array<{
        revision: number;
        kind: RestorePoint["kind"];
        label: string | null;
        pinned: boolean;
        deviceLabel: string | null;
        createdAt: string;
      }>
    >("GET", "/v1/restore-points");
    return rows.map((row) => ({
      revision: Number(row.revision),
      kind: row.kind,
      label: row.label == null ? null : String(row.label),
      pinned: row.pinned === true,
      deviceLabel: row.deviceLabel == null ? null : String(row.deviceLabel),
      createdAt: new Date(String(row.createdAt)),
    }));
  }

  putRestorePoint(point: RestorePoint): Promise<void> {
    return this.call("POST", "/v1/restore-points", point);
  }

  deleteRestorePoints(keys: readonly RestorePointKey[]): Promise<void> {
    return keys.length
      ? this.call("DELETE", "/v1/restore-points", keys)
      : Promise.resolve();
  }

  compact({ anchor }: { anchor: number }): Promise<void> {
    return this.call("POST", "/v1/compact", { anchor });
  }

  onHint(listener: () => void): Unsubscribe {
    const stop = this.hints.on(listener);
    if (!this.running && !this.disposed) void this.followHints();
    return () => {
      stop();
      if (this.hints.listenerCount === 0) {
        this.hintRun++;
        // The cancelled loop no longer owns this flag, so a later subscriber can start a new one.
        this.running = false;
        try {
          this.socket?.close();
        } catch {
          /* Ignore close errors. */
        }
        this.socket = null;
      }
    };
  }

  private async followHints(): Promise<void> {
    this.running = true;
    const run = ++this.hintRun;
    let backoffMs = 1500;
    const pause = async () => {
      if (this.disposed || run !== this.hintRun || this.hints.listenerCount === 0) return;
      await new Promise((resolve) => setTimeout(resolve, backoffMs));
      backoffMs = Math.min(backoffMs * 2, 12_000);
    };
    try {
      while (!this.disposed && this.hints.listenerCount > 0 && run === this.hintRun) {
        try {
          const token = await this.session.accessToken();
          if (!token) throw new AuthRequiredError("Connect to your Quanta server.");
          const { ticket, account } = await this.call<{
            ticket: string;
            account: string;
          }>("POST", "/v1/hint-ticket", {});
          if (this.disposed || run !== this.hintRun) break;
          const socketUrl = buildHintsSocketUrl(this.endpoint, account, ticket);
          let openedAt = 0;
          await new Promise<void>((resolve, reject) => {
            let settled = false;
            const finish = (err?: Error) => {
              if (settled) return;
              settled = true;
              if (openTimer) clearTimeout(openTimer);
              if (err) reject(err);
              else resolve();
            };
            const socket = new WebSocket(socketUrl);
            this.socket = socket;
            const openTimer = setTimeout(() => {
              try {
                socket.close();
              } catch {
                /* Ignore close errors. */
              }
              finish(new TransientBackendError("Realtime connection timed out."));
            }, DEFAULT_WS_OPEN_TIMEOUT_MS);
            socket.onopen = () => {
              clearTimeout(openTimer);
              openedAt = Date.now();
            };
            socket.onmessage = (event) => {
              try {
                const message = JSON.parse(String(event.data)) as {
                  type?: string;
                };
                if (message.type === "head") this.hints.emit(undefined);
              } catch {
                /* Ignore malformed hint frames. */
              }
            };
            socket.onclose = () => finish();
            socket.onerror = () => {
              try {
                socket.close();
              } catch {
                /* Ignore close errors. */
              }
              finish(new TransientBackendError("Realtime connection failed."));
            };
          });
          // Only a connection that lasted earns a fast reconnect; a server that accepts and
          // immediately closes must not put the client in a tight loop.
          if (openedAt && Date.now() - openedAt > 10_000) backoffMs = 1500;
          await pause();
        } catch {
          await pause();
        }
        if (this.socket && run === this.hintRun) this.socket = null;
      }
    } finally {
      if (run === this.hintRun) this.running = false;
    }
  }

  private async call<T>(
    method: string,
    path: string,
    body?: unknown,
  ): Promise<T> {
    try {
      const token = await this.session.accessToken();
      if (!token) throw new AuthRequiredError("Connect to your Quanta server.");
      const normalizedPath = path.startsWith("/") ? path : `/${path}`;
      const response = await fetchWithTimeout(
        this.request,
        `${this.endpoint}${normalizedPath}`,
        {
          method,
          headers: {
            Authorization: `Bearer ${token}`,
            ...(body === undefined
              ? {}
              : { "Content-Type": "application/json" }),
          },
          body: body === undefined ? undefined : JSON.stringify(body),
        },
        this.timeoutMs,
        this.activeControllers,
      );
      if (response.status === 401 || response.status === 403) {
        throw new AuthRequiredError("Quanta server authentication failed.");
      }
      if (response.status === 410) {
        throw new HistoryUnavailableError("Commit history was compacted.");
      }
      if (response.status >= 500 || response.status === 429) {
        throw new TransientBackendError(
          `Quanta server returned ${response.status}.`,
        );
      }
      if (!response.ok) {
        const detail = (await response.json().catch(() => ({}))) as {
          error?: string;
        };
        throw new FatalBackendError(
          String(detail.error ?? `Quanta server returned ${response.status}.`),
          String(response.status),
        );
      }
      const result = (await response.json()) as { data: T };
      return result.data;
    } catch (error) {
      if (error instanceof BackendError) throw error;
      throw new TransientBackendError(
        error instanceof Error ? error.message : String(error),
      );
    }
  }
}

export async function loginToQuantaServer(options: {
  endpoint: string;
  password: string;
  deviceLabel: string;
  request?: typeof fetch;
  timeoutMs?: number;
}): Promise<QuantaAuthRecord> {
  const endpoint = normalizeServerEndpoint(options.endpoint);
  const req = options.request ?? ((input, init) => globalThis.fetch(input, init));
  const response = await fetchWithTimeout(
    req,
    `${endpoint}/v1/auth/login`,
    {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        password: options.password,
        deviceLabel: options.deviceLabel,
      }),
    },
    options.timeoutMs ?? DEFAULT_API_TIMEOUT_MS,
  );
  const payload = (await response.json().catch(() => ({}))) as {
    data?: { token: string; accountId: string; label: string };
    error?: string;
  };
  if (!response.ok || !payload.data?.token) {
    throw new Error(payload.error ?? `Sign-in failed (${response.status}).`);
  }
  return {
    endpoint,
    token: payload.data.token,
    accountId: payload.data.accountId,
    label: payload.data.label,
  };
}

export async function verifyQuantaToken(options: {
  endpoint: string;
  token: string;
  request?: typeof fetch;
  timeoutMs?: number;
}): Promise<QuantaAuthRecord> {
  const endpoint = normalizeServerEndpoint(options.endpoint);
  const req = options.request ?? ((input, init) => globalThis.fetch(input, init));
  const response = await fetchWithTimeout(
    req,
    `${endpoint}/v1/account`,
    {
      method: "GET",
      headers: { Authorization: `Bearer ${options.token}` },
    },
    options.timeoutMs ?? DEFAULT_API_TIMEOUT_MS,
  );
  const payload = (await response.json().catch(() => ({}))) as {
    data?: { accountId: string; label: string };
    error?: string;
  };
  if (!response.ok || !payload.data?.accountId) {
    throw new Error(
      payload.error ?? `Server verification failed (${response.status}).`,
    );
  }
  return {
    endpoint,
    token: options.token,
    accountId: payload.data.accountId,
    label: payload.data.label,
  };
}

export class QuantaBlobClient {
  private readonly endpoint: string;
  private readonly session: QuantaSession;
  private readonly request: typeof fetch;

  constructor(
    endpoint: string,
    session: QuantaSession,
    request: typeof fetch = (input, init) => globalThis.fetch(input, init),
  ) {
    this.endpoint = normalizeServerEndpoint(endpoint);
    this.session = session;
    this.request = request;
  }

  async exists(blobId: string): Promise<boolean> {
    const token = await this.session.accessToken();
    if (!token) return false;
    const response = await fetchWithTimeout(
      this.request,
      `${this.endpoint}/v1/blobs/${encodeURIComponent(blobId)}`,
      {
        method: "HEAD",
        headers: { Authorization: `Bearer ${token}` },
      },
      DEFAULT_API_TIMEOUT_MS,
    );
    return response.ok;
  }

  async upload(options: {
    blobId: string;
    bytes: Uint8Array;
    mimeType: string;
    sha256: string;
  }): Promise<void> {
    if (options.bytes.byteLength > MAX_ATTACHMENT_BYTES) {
      throw new Error("Keep attachments under 250 MB.");
    }
    const token = await this.session.accessToken();
    if (!token) throw new Error("Connect to your Quanta server to sync files.");
    const body = new Uint8Array(options.bytes.byteLength);
    body.set(options.bytes);
    const response = await fetchWithTimeout(
      this.request,
      `${this.endpoint}/v1/blobs/${encodeURIComponent(options.blobId)}`,
      {
        method: "PUT",
        headers: {
          Authorization: `Bearer ${token}`,
          "Content-Type": options.mimeType || "application/octet-stream",
          "X-Quanta-Sha256": options.sha256,
        },
        body,
      },
      DEFAULT_BLOB_TIMEOUT_MS,
    );
    if (!response.ok) {
      const detail = (await response.json().catch(() => ({}))) as {
        error?: string;
      };
      throw new Error(detail.error ?? `Blob upload failed (${response.status}).`);
    }
  }

  async download(blobId: string): Promise<Uint8Array> {
    const token = await this.session.accessToken();
    if (!token) throw new Error("Connect to your Quanta server to fetch files.");
    const response = await fetchWithTimeout(
      this.request,
      `${this.endpoint}/v1/blobs/${encodeURIComponent(blobId)}`,
      {
        method: "GET",
        headers: { Authorization: `Bearer ${token}` },
      },
      DEFAULT_BLOB_TIMEOUT_MS,
    );
    if (!response.ok) {
      throw new Error(`Blob download failed (${response.status}).`);
    }
    return new Uint8Array(await response.arrayBuffer());
  }
}

/**
 * Uploads attachments that were captured while the server was unreachable (or before signing in),
 * so other devices can open them. `onServer` remembers confirmed blobs and is updated in place.
 * Returns true when it changed. Stops quietly if the server can't be reached.
 */
export async function uploadPendingBlobs(options: {
  attachments: readonly QuantaAttachment[];
  blobs: Pick<QuantaBlobClient, "exists" | "upload">;
  onServer: Set<string>;
  readLocal: (attachment: QuantaAttachment) => Promise<Uint8Array | null>;
  isCancelled?: () => boolean;
}): Promise<boolean> {
  const { blobs, onServer, readLocal } = options;
  const checked = new Set<string>();
  let changed = false;
  for (const attachment of options.attachments) {
    const { blobId } = attachment;
    if (options.isCancelled?.()) break;
    if (onServer.has(blobId) || checked.has(blobId)) continue;
    checked.add(blobId);
    let present: boolean;
    try {
      present = await blobs.exists(blobId);
    } catch {
      break;
    }
    if (!present) {
      try {
        const bytes = await readLocal(attachment);
        if (!bytes) continue;
        await blobs.upload({
          blobId,
          bytes,
          mimeType: attachment.mimeType,
          sha256: attachment.sha256,
        });
      } catch {
        // One unreadable or rejected file must not block the others.
        continue;
      }
    }
    onServer.add(blobId);
    changed = true;
  }
  return changed;
}

export interface QuantaRuntime {
  db: EntanglementDb;
  account: QuantaAccountSource;
  blobs: QuantaBlobClient | null;
  reconnectHints?(): void;
  dispose(): Promise<void>;
}

/** Opens the local-first Quanta database; attaches realtime sync when server config is provided. */
export async function openQuantaDb(options: {
  executor: SqlExecutor;
  deviceLabel: string;
  server?: {
    endpoint: string;
    session: QuantaSession;
    accountId: string;
    request?: typeof fetch;
  } | null;
}): Promise<QuantaRuntime> {
  const account = new QuantaAccountSource(options.server?.accountId ?? "local");
  const backend = options.server
    ? new QuantaSyncBackend(
        options.server.endpoint,
        options.server.session,
        options.server.request,
      )
    : undefined;
  const db = await EntanglementDb.open({
    executor: options.executor,
    schema: quantaSchema,
    ...(backend ? { backend, accounts: account } : {}),
    options: backend
      ? {
          defaultMode: "realtime",
          realtime: {
            conflictPolicy: "preferRemote",
            debounceMs: 500,
            hintDelayMs: 100,
            pollMs: 45_000,
          },
          deviceLabel: options.deviceLabel,
        }
      : { deviceLabel: options.deviceLabel },
  });
  const blobs = options.server
    ? new QuantaBlobClient(
        options.server.endpoint,
        options.server.session,
        options.server.request,
      )
    : null;
  return {
    db,
    account,
    blobs,
    reconnectHints: backend ? () => backend.reconnectHints() : undefined,
    dispose: async () => {
      backend?.close();
      await db.close();
    },
  };
}

export interface ProjectTreeNode {
  project: ProjectRecord;
  depth: number;
  pathSegments: string[];
  fullPath: string;
  isSubproject: boolean;
  children: ProjectTreeNode[];
}

export function buildProjectTree(
  projects: readonly ProjectRecord[],
): {
  roots: ProjectTreeNode[];
  byId: Map<string, ProjectTreeNode>;
  flat: ProjectTreeNode[];
} {
  const map = new Map<string, ProjectRecord>();
  for (const project of projects) map.set(project.id, project);

  const childrenMap = new Map<string | null, ProjectRecord[]>();
  const sortProjects = (a: ProjectRecord, b: ProjectRecord) =>
    a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

  for (const project of projects) {
    const validParent =
      project.parentId && map.has(project.parentId) && project.parentId !== project.id
        ? project.parentId
        : null;
    const list = childrenMap.get(validParent) ?? [];
    list.push(project);
    childrenMap.set(validParent, list);
  }
  for (const list of childrenMap.values()) list.sort(sortProjects);

  const byId = new Map<string, ProjectTreeNode>();
  const flat: ProjectTreeNode[] = [];
  const visited = new Set<string>();

  function buildNode(
    project: ProjectRecord,
    ancestors: string[],
  ): ProjectTreeNode {
    visited.add(project.id);
    const pathSegments = [...ancestors, project.name];
    const node: ProjectTreeNode = {
      project,
      depth: ancestors.length,
      pathSegments,
      fullPath: pathSegments.join(" / "),
      isSubproject: ancestors.length > 0,
      children: [],
    };
    byId.set(project.id, node);
    flat.push(node);
    const kids = childrenMap.get(project.id) ?? [];
    for (const child of kids) {
      if (!visited.has(child.id)) {
        node.children.push(buildNode(child, pathSegments));
      }
    }
    return node;
  }

  const roots: ProjectTreeNode[] = [];
  for (const root of childrenMap.get(null) ?? []) {
    if (!visited.has(root.id)) roots.push(buildNode(root, []));
  }
  // Recover any cyclic orphan nodes cleanly as roots.
  for (const project of [...projects].sort(sortProjects)) {
    if (!visited.has(project.id)) roots.push(buildNode(project, []));
  }
  return { roots, byId, flat };
}

export function collectDescendantProjectIds(
  projectId: string,
  projects: readonly ProjectRecord[],
): string[] {
  const { byId } = buildProjectTree(projects);
  const node = byId.get(projectId);
  if (!node) return [projectId];
  const ids: string[] = [];
  const walk = (current: ProjectTreeNode) => {
    ids.push(current.project.id);
    for (const child of current.children) walk(child);
  };
  walk(node);
  return ids;
}

export function makeId(prefix = "q"): string {
  const bytes = new Uint8Array(12);
  crypto.getRandomValues(bytes);
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${prefix}-${hex}`;
}

export function attachmentKindFromMime(
  mimeType: string,
): "image" | "file" | "audio" {
  if (mimeType.startsWith("image/")) return "image";
  if (mimeType.startsWith("audio/")) return "audio";
  return "file";
}

export async function createProject(
  db: EntanglementDb,
  options: {
    id?: string;
    name: string;
    parentId?: string | null;
    groupId?: string | null;
    defaultSectionName?: string;
    now?: number;
  },
): Promise<{ project: ProjectRecord; defaultSection: SectionRecord }> {
  const name = options.name.trim();
  if (!name) throw new Error("Enter a project name.");
  const defaultSectionName =
    options.defaultSectionName?.trim() || DEFAULT_SECTION_NAME;
  const now = options.now ?? Date.now();
  const projectId = options.id ?? makeId("proj");
  const sectionId = makeId("sec");

  let createdProject!: ProjectRecord;
  let createdSection!: SectionRecord;

  await db.write(async (tx) => {
    const existing = await tx.query(quantaProjects).get();
    const parentId =
      options.parentId && existing.some((p) => p.id === options.parentId)
        ? options.parentId
        : null;
    let groupId: string | null = null;
    if (!parentId && options.groupId) {
      const grp = await tx.get(quantaSidebarGroups, options.groupId);
      if (grp) groupId = grp.id;
    }
    const siblings = existing.filter(
      (p) =>
        (p.parentId ?? null) === parentId &&
        (parentId ? true : (p.groupId ?? null) === groupId),
    );
    const maxSort = siblings.reduce((m, p) => Math.max(m, p.sortOrder), -1);
    createdProject = {
      id: projectId,
      name,
      parentId,
      groupId,
      defaultSectionName,
      sortOrder: maxSort + 1,
      createdAt: now,
      updatedAt: now,
    };
    createdSection = {
      id: sectionId,
      projectId,
      name: defaultSectionName,
      sortOrder: 0,
      createdAt: now,
      updatedAt: now,
    };
    await tx.put(quantaProjects, createdProject);
    await tx.put(quantaSections, createdSection);

    // Seed any existing universal sections onto the new project
    const allSections = await tx.query(quantaSections).get();
    const universalNames = new Map<string, string>();
    for (const sec of allSections) {
      if (sec.isUniversal) {
        const key = sec.name.trim().toLowerCase();
        if (key && key !== defaultSectionName.toLowerCase() && !universalNames.has(key)) {
          universalNames.set(key, sec.name.trim());
        }
      }
    }
    let sortIdx = 1;
    for (const uName of universalNames.values()) {
      await tx.put(quantaSections, {
        id: makeId("sec"),
        projectId,
        name: uName,
        isUniversal: true,
        sortOrder: sortIdx++,
        createdAt: now,
        updatedAt: now,
      });
    }
  });

  return { project: createdProject, defaultSection: createdSection };
}

export async function createSidebarGroup(
  db: EntanglementDb,
  options: { name: string; now?: number },
): Promise<SidebarGroupRecord> {
  const name = options.name.trim();
  if (!name) throw new Error("Enter a section name.");
  const now = options.now ?? Date.now();
  let created!: SidebarGroupRecord;
  await db.write(async (tx) => {
    const existing = await tx.query(quantaSidebarGroups).get();
    const maxSort = existing.reduce((m, g) => Math.max(m, g.sortOrder), -1);
    created = {
      id: makeId("grp"),
      name,
      sortOrder: maxSort + 1,
      createdAt: now,
      updatedAt: now,
    };
    await tx.put(quantaSidebarGroups, created);
  });
  return created;
}

export async function renameSidebarGroup(
  db: EntanglementDb,
  groupId: string,
  name: string,
): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Enter a section name.");
  await db.write(async (tx) => {
    const existing = await tx.get(quantaSidebarGroups, groupId);
    if (!existing) throw new Error("Sidebar section no longer exists.");
    await tx.patch(quantaSidebarGroups, groupId, {
      name: trimmed,
      updatedAt: Date.now(),
    });
  });
}

export async function deleteSidebarGroup(
  db: EntanglementDb,
  groupId: string,
): Promise<void> {
  await db.write(async (tx) => {
    const existing = await tx.get(quantaSidebarGroups, groupId);
    if (!existing) return;
    const allProjects = await tx.query(quantaProjects).get();
    const now = Date.now();
    for (const p of allProjects) {
      if ((p.groupId ?? null) === groupId) {
        await tx.patch(quantaProjects, p.id, { groupId: null, updatedAt: now });
      }
    }
    await tx.delete(quantaSidebarGroups, groupId);
  });
}

export async function reorderSidebarGroups(
  db: EntanglementDb,
  orderedGroupIds: readonly string[],
): Promise<void> {
  await db.write(async (tx) => {
    const existing = await tx.query(quantaSidebarGroups).get();
    const byId = new Map(existing.map((g) => [g.id, g]));
    const now = Date.now();
    let idx = 0;
    const seen = new Set<string>();
    for (const id of orderedGroupIds) {
      const grp = byId.get(id);
      if (!grp || seen.has(id)) continue;
      seen.add(id);
      if (grp.sortOrder !== idx) {
        await tx.patch(quantaSidebarGroups, id, { sortOrder: idx, updatedAt: now });
      }
      idx++;
    }
    for (const grp of existing.sort((a, b) => a.sortOrder - b.sortOrder)) {
      if (seen.has(grp.id)) continue;
      if (grp.sortOrder !== idx) {
        await tx.patch(quantaSidebarGroups, grp.id, { sortOrder: idx, updatedAt: now });
      }
      idx++;
    }
  });
}

/**
 * Atomically rearranges a project: reorder above/below a sibling, nest inside another
 * project, or move into/out of a sidebar section, normalizing sibling sortOrder.
 */
export async function arrangeProject(
  db: EntanglementDb,
  options: {
    projectId: string;
    parentId: string | null;
    groupId: string | null;
    beforeProjectId?: string | null;
    afterProjectId?: string | null;
  },
): Promise<void> {
  await db.write(async (tx) => {
    const all = await tx.query(quantaProjects).get();
    const dragged = all.find((p) => p.id === options.projectId);
    if (!dragged) throw new Error("Project no longer exists.");

    const nextParentId = options.parentId ?? null;
    if (nextParentId) {
      const descendants = collectDescendantProjectIds(options.projectId, all);
      if (descendants.includes(nextParentId)) {
        throw new Error("Cannot move a project inside itself.");
      }
      if (!all.some((p) => p.id === nextParentId)) {
        throw new Error("Target parent project not found.");
      }
    }

    let nextGroupId: string | null = null;
    if (!nextParentId && options.groupId) {
      const grp = await tx.get(quantaSidebarGroups, options.groupId);
      if (grp) nextGroupId = grp.id;
    }

    const sortSiblings = (a: ProjectRecord, b: ProjectRecord) =>
      a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

    const siblings = all
      .filter(
        (p) =>
          p.id !== options.projectId &&
          (p.parentId ?? null) === nextParentId &&
          (nextParentId ? true : (p.groupId ?? null) === nextGroupId),
      )
      .sort(sortSiblings);

    let insertAt = siblings.length;
    if (options.beforeProjectId) {
      const idx = siblings.findIndex((p) => p.id === options.beforeProjectId);
      if (idx >= 0) insertAt = idx;
    } else if (options.afterProjectId) {
      const idx = siblings.findIndex((p) => p.id === options.afterProjectId);
      if (idx >= 0) insertAt = idx + 1;
    }

    const ordered = [
      ...siblings.slice(0, insertAt),
      dragged,
      ...siblings.slice(insertAt),
    ];

    const now = Date.now();
    for (let i = 0; i < ordered.length; i++) {
      const p = ordered[i];
      if (p.id === dragged.id) {
        await tx.patch(quantaProjects, p.id, {
          parentId: nextParentId,
          groupId: nextGroupId,
          sortOrder: i,
          updatedAt: now,
        });
      } else if (p.sortOrder !== i) {
        await tx.patch(quantaProjects, p.id, {
          sortOrder: i,
          updatedAt: now,
        });
      }
    }
  });
}

export async function renameProject(
  db: EntanglementDb,
  projectId: string,
  name: string,
): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Enter a project name.");
  await db.write(async (tx) => {
    const existing = await tx.get(quantaProjects, projectId);
    if (!existing) throw new Error("Project no longer exists.");
    await tx.patch(quantaProjects, projectId, {
      name: trimmed,
      updatedAt: Date.now(),
    });
  });
}

/** Moves a project under another project (or to the top level), after its new siblings. */
export async function moveProject(
  db: EntanglementDb,
  projectId: string,
  newParentId: string | null,
): Promise<void> {
  await arrangeProject(db, { projectId, parentId: newParentId, groupId: null });
}

export async function setProjectDefaultSection(
  db: EntanglementDb,
  projectId: string,
  sectionName: string,
): Promise<void> {
  const trimmed = sectionName.trim();
  if (!trimmed) throw new Error("Enter a section name.");
  await db.write(async (tx) => {
    const project = await tx.get(quantaProjects, projectId);
    if (!project) throw new Error("Project no longer exists.");
    const sections = await tx
      .query(quantaSections)
      .where("projectId", { isEqualTo: projectId })
      .get();
    if (
      !sections.some((s) => s.name.toLowerCase() === trimmed.toLowerCase())
    ) {
      const now = Date.now();
      await tx.put(quantaSections, {
        id: makeId("sec"),
        projectId,
        name: trimmed,
        sortOrder: sections.length,
        createdAt: now,
        updatedAt: now,
      });
    }
    await tx.patch(quantaProjects, projectId, {
      defaultSectionName: trimmed,
      updatedAt: Date.now(),
    });
  });
}

/** Deletes a project, its subprojects, sections, routes, and any exclusive quanta. */
export async function deleteProject(
  db: EntanglementDb,
  projectId: string,
): Promise<void> {
  await db.write(async (tx) => {
    const allProjects = await tx.query(quantaProjects).get();
    const subtreeIds = new Set(collectDescendantProjectIds(projectId, allProjects));
    const affectedQuantaIds = new Set<string>();

    for (const id of subtreeIds) {
      const routes = await tx
        .query(quantaRoutes)
        .where("projectId", { isEqualTo: id })
        .get();
      for (const route of routes) {
        affectedQuantaIds.add(route.quantaId);
        await tx.delete(quantaRoutes, route.id);
      }
      const sections = await tx
        .query(quantaSections)
        .where("projectId", { isEqualTo: id })
        .get();
      for (const section of sections) {
        await tx.delete(quantaSections, section.id);
      }
      await tx.delete(quantaProjects, id);
    }

    for (const quantaId of affectedQuantaIds) {
      const remaining = await tx
        .query(quantaRoutes)
        .where("quantaId", { isEqualTo: quantaId })
        .get();
      const item = await tx.get(quantaItems, quantaId);
      if (item && !item.inSingularity && remaining.length === 0) {
        await tx.delete(quantaItems, quantaId);
      }
    }
  });
}

export async function createSection(
  db: EntanglementDb,
  projectId: string,
  name: string,
  options?: { universal?: boolean },
): Promise<SectionRecord> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Enter a section name.");
  const universal = Boolean(options?.universal);
  let created!: SectionRecord;
  await db.write(async (tx) => {
    const project = await tx.get(quantaProjects, projectId);
    if (!project) throw new Error("Project no longer exists.");
    const existing = await tx
      .query(quantaSections)
      .where("projectId", { isEqualTo: projectId })
      .get();
    const match = existing.find(
      (s) => s.name.toLowerCase() === trimmed.toLowerCase(),
    );
    const now = Date.now();
    if (match) {
      created = match;
      if (universal && !match.isUniversal) {
        await tx.patch(quantaSections, match.id, {
          isUniversal: true,
          updatedAt: now,
        });
        created = { ...match, isUniversal: true, updatedAt: now };
      }
    } else {
      created = {
        id: makeId("sec"),
        projectId,
        name: trimmed,
        ...(universal ? { isUniversal: true } : {}),
        sortOrder: existing.length,
        createdAt: now,
        updatedAt: now,
      };
      await tx.put(quantaSections, created);
      await tx.patch(quantaProjects, projectId, { updatedAt: now });
    }

    if (universal) {
      const allProjects = await tx.query(quantaProjects).get();
      const allSections = await tx.query(quantaSections).get();
      for (const p of allProjects) {
        if (p.id === projectId) continue;
        const pSecs = allSections.filter((s) => s.projectId === p.id);
        const existingMatch = pSecs.find(
          (s) => s.name.toLowerCase() === trimmed.toLowerCase(),
        );
        if (existingMatch) {
          if (!existingMatch.isUniversal) {
            await tx.patch(quantaSections, existingMatch.id, {
              isUniversal: true,
              updatedAt: now,
            });
          }
        } else {
          await tx.put(quantaSections, {
            id: makeId("sec"),
            projectId: p.id,
            name: trimmed,
            isUniversal: true,
            sortOrder: pSecs.length,
            createdAt: now,
            updatedAt: now,
          });
        }
      }
    }
  });
  return created;
}

/** Salted PBKDF2-SHA256 passphrase hashing for Locked Projects (synced across devices). */
export function hashProjectPassphrase(passphrase: string): string {
  const clean = passphrase.trim();
  if (!clean) throw new Error("Enter a passphrase.");
  const salt = new Uint8Array(16);
  crypto.getRandomValues(salt);
  const saltHex = bytesToHex(salt);
  const derived = pbkdf2(sha256, utf8ToBytes(clean), salt, {
    c: 10_000,
    dkLen: 32,
  });
  return `v1:${saltHex}:${bytesToHex(derived)}`;
}

export function verifyProjectPassphrase(
  passphrase: string,
  storedHash: string | null | undefined,
): boolean {
  if (!storedHash || !storedHash.startsWith("v1:")) return false;
  const parts = storedHash.split(":");
  if (parts.length !== 3) return false;
  const [, saltHex, expectedHex] = parts;
  if (!saltHex || !expectedHex || saltHex.length % 2 !== 0) return false;
  const salt = new Uint8Array(saltHex.length / 2);
  for (let i = 0; i < salt.length; i++) {
    salt[i] = parseInt(saltHex.slice(i * 2, i * 2 + 2), 16);
  }
  const derived = pbkdf2(sha256, utf8ToBytes(passphrase.trim()), salt, {
    c: 10_000,
    dkLen: 32,
  });
  const actualHex = bytesToHex(derived);
  if (actualHex.length !== expectedHex.length) return false;
  let diff = 0;
  for (let i = 0; i < actualHex.length; i++) {
    diff |= actualHex.charCodeAt(i) ^ expectedHex.charCodeAt(i);
  }
  return diff === 0;
}

export async function setProjectLock(
  db: EntanglementDb,
  projectId: string,
  options: { locked: boolean; passphrase?: string; passphraseHash?: string | null },
): Promise<void> {
  await db.write(async (tx) => {
    const existing = await tx.get(quantaProjects, projectId);
    if (!existing) throw new Error("Project no longer exists.");
    if (options.locked) {
      const hash =
        options.passphraseHash !== undefined
          ? options.passphraseHash
          : options.passphrase
            ? hashProjectPassphrase(options.passphrase)
            : existing.lockPassphraseHash ?? null;
      await tx.patch(quantaProjects, projectId, {
        locked: true,
        lockPassphraseHash: hash,
        updatedAt: Date.now(),
      });
    } else {
      await tx.patch(quantaProjects, projectId, {
        locked: false,
        lockPassphraseHash: null,
        updatedAt: Date.now(),
      });
    }
  });
}

export async function renameSection(
  db: EntanglementDb,
  sectionId: string,
  name: string,
): Promise<void> {
  const trimmed = name.trim();
  if (!trimmed) throw new Error("Enter a section name.");
  await db.write(async (tx) => {
    const section = await tx.get(quantaSections, sectionId);
    if (!section) throw new Error("Section no longer exists.");
    const project = await tx.get(quantaProjects, section.projectId);
    const now = Date.now();
    await tx.patch(quantaSections, sectionId, { name: trimmed, updatedAt: now });
    if (
      project &&
      project.defaultSectionName.toLowerCase() === section.name.toLowerCase()
    ) {
      await tx.patch(quantaProjects, project.id, {
        defaultSectionName: trimmed,
        updatedAt: now,
      });
    }
  });
}

export async function deleteSection(
  db: EntanglementDb,
  sectionId: string,
): Promise<void> {
  await db.write(async (tx) => {
    const section = await tx.get(quantaSections, sectionId);
    if (!section) return;
    const project = await tx.get(quantaProjects, section.projectId);
    const siblings = (
      await tx
        .query(quantaSections)
        .where("projectId", { isEqualTo: section.projectId })
        .get()
    ).filter((s) => s.id !== sectionId);
    if (siblings.length === 0) {
      throw new Error("A project must keep at least one section.");
    }
    const fallback =
      siblings.find(
        (s) =>
          project &&
          s.name.toLowerCase() === project.defaultSectionName.toLowerCase(),
      ) ?? siblings[0];
    const routes = await tx
      .query(quantaRoutes)
      .where("sectionId", { isEqualTo: sectionId })
      .get();
    for (const route of routes) {
      await tx.patch(quantaRoutes, route.id, { sectionId: fallback.id });
    }
    await tx.delete(quantaSections, sectionId);
    if (
      project &&
      project.defaultSectionName.toLowerCase() === section.name.toLowerCase()
    ) {
      await tx.patch(quantaProjects, project.id, {
        defaultSectionName: fallback.name,
        updatedAt: Date.now(),
      });
    }
  });
}

export interface QuantaRouteInput {
  projectId?: string;
  createProject?: { name: string; parentId: string | null };
  sectionId?: string;
  sectionName?: string;
}

export async function createQuanta(
  db: EntanglementDb,
  options: {
    id?: string;
    text: string;
    attachments?: QuantaAttachment[];
    routes?: QuantaRouteInput[];
    inSingularity?: boolean;
    sourceDevice?: string | null;
    defaultSectionName?: string;
    kind?: QuantaKind;
    pinned?: boolean;
    expiresAt?: number | null;
    now?: number;
  },
): Promise<QuantaRecord> {
  const text = options.text.trim();
  const attachments = options.attachments ?? [];
  if (!text && attachments.length === 0) {
    throw new Error("Add text or an attachment first.");
  }
  const now = options.now ?? Date.now();
  const quantaId = options.id ?? makeId("q");
  const routeInputs = options.routes ?? [];
  const inSingularity =
    options.inSingularity ?? routeInputs.length === 0;
  const fallbackSectionName =
    options.defaultSectionName?.trim() || DEFAULT_SECTION_NAME;

  let record!: QuantaRecord;

  await db.write(async (tx) => {
    const allProjects = await tx.query(quantaProjects).get();
    const projectMap = new Map(allProjects.map((p) => [p.id, p]));
    const sectionsCache = new Map<string, SectionRecord[]>();

    const getSections = async (projectId: string) => {
      let cached = sectionsCache.get(projectId);
      if (!cached) {
        cached = await tx
          .query(quantaSections)
          .where("projectId", { isEqualTo: projectId })
          .get();
        sectionsCache.set(projectId, cached);
      }
      return cached;
    };

    const resolvedRoutes: Array<{ projectId: string; sectionId: string }> = [];
    const seenPairs = new Set<string>();
    const createdByKey = new Map<string, ProjectRecord>();

    for (const route of routeInputs) {
      let project: ProjectRecord | undefined;
      if (route.projectId) {
        project = projectMap.get(route.projectId);
      } else if (route.createProject) {
        const key = `${route.createProject.parentId ?? ""}:${route.createProject.name.trim().toLowerCase()}`;
        project =
          createdByKey.get(key) ??
          allProjects.find(
            (p) =>
              (p.parentId ?? null) === (route.createProject!.parentId ?? null) &&
              p.name.toLowerCase() === route.createProject!.name.trim().toLowerCase(),
          );
        if (!project) {
          const newProjId = makeId("proj");
          project = {
            id: newProjId,
            name: route.createProject.name.trim(),
            parentId:
              route.createProject.parentId &&
              projectMap.has(route.createProject.parentId)
                ? route.createProject.parentId
                : null,
            defaultSectionName: fallbackSectionName,
            sortOrder: allProjects.length,
            createdAt: now,
            updatedAt: now,
          };
          await tx.put(quantaProjects, project);
          projectMap.set(project.id, project);
          allProjects.push(project);
          createdByKey.set(key, project);
          const defaultSec: SectionRecord = {
            id: makeId("sec"),
            projectId: project.id,
            name: project.defaultSectionName,
            sortOrder: 0,
            createdAt: now,
            updatedAt: now,
          };
          await tx.put(quantaSections, defaultSec);
          sectionsCache.set(project.id, [defaultSec]);
        }
      }
      if (!project) continue;

      const sections = await getSections(project.id);
      let section: SectionRecord | undefined;
      if (route.sectionId) {
        section = sections.find((s) => s.id === route.sectionId);
      }
      const targetSectionName =
        route.sectionName?.trim() ||
        project.defaultSectionName ||
        fallbackSectionName;
      if (!section) {
        section = sections.find(
          (s) => s.name.toLowerCase() === targetSectionName.toLowerCase(),
        );
      }
      if (!section) {
        section = {
          id: makeId("sec"),
          projectId: project.id,
          name: targetSectionName,
          sortOrder: sections.length,
          createdAt: now,
          updatedAt: now,
        };
        await tx.put(quantaSections, section);
        sections.push(section);
      }

      const pairKey = `${project.id}:${section.id}`;
      if (!seenPairs.has(pairKey)) {
        seenPairs.add(pairKey);
        resolvedRoutes.push({ projectId: project.id, sectionId: section.id });
      }
    }

    record = {
      id: quantaId,
      text,
      attachments,
      inSingularity: inSingularity || resolvedRoutes.length === 0,
      sourceDevice: options.sourceDevice ?? null,
      ...(options.kind && options.kind !== "note" ? { kind: options.kind } : {}),
      ...(options.pinned ? { pinned: true } : {}),
      ...(options.expiresAt ? { expiresAt: options.expiresAt } : {}),
      createdAt: now,
      updatedAt: now,
    };
    await tx.put(quantaItems, record);

    for (const pair of resolvedRoutes) {
      await tx.put(quantaRoutes, {
        id: makeId("rt"),
        quantaId,
        projectId: pair.projectId,
        sectionId: pair.sectionId,
        createdAt: now,
      });
      await tx.patch(quantaProjects, pair.projectId, { updatedAt: now });
    }
  });

  return record;
}

export async function editQuanta(
  db: EntanglementDb,
  quantaId: string,
  text: string,
): Promise<void> {
  const value = text.trim();
  await db.write(async (tx) => {
    const existing = await tx.get(quantaItems, quantaId);
    if (!existing) throw new Error("This quanta was deleted.");
    if (!value && existing.attachments.length === 0) {
      throw new Error("Enter some text first.");
    }
    await tx.patch(quantaItems, quantaId, {
      text: value,
      updatedAt: Date.now(),
    });
  });
}

export async function updateQuantaRoutes(
  db: EntanglementDb,
  quantaId: string,
  options: {
    routes: Array<{ projectId: string; sectionId: string }>;
    inSingularity: boolean;
  },
): Promise<void> {
  await db.write(async (tx) => {
    const item = await tx.get(quantaItems, quantaId);
    if (!item) throw new Error("This quanta was deleted.");
    const existing = await tx
      .query(quantaRoutes)
      .where("quantaId", { isEqualTo: quantaId })
      .get();
    for (const r of existing) await tx.delete(quantaRoutes, r.id);
    const now = Date.now();
    const seen = new Set<string>();
    for (const target of options.routes) {
      const key = `${target.projectId}:${target.sectionId}`;
      if (seen.has(key)) continue;
      seen.add(key);
      await tx.put(quantaRoutes, {
        id: makeId("rt"),
        quantaId,
        projectId: target.projectId,
        sectionId: target.sectionId,
        createdAt: now,
      });
      if (await tx.get(quantaProjects, target.projectId)) {
        await tx.patch(quantaProjects, target.projectId, { updatedAt: now });
      }
    }
    await tx.patch(quantaItems, quantaId, {
      inSingularity: options.inSingularity || seen.size === 0,
      updatedAt: now,
    });
  });
}

export async function deleteQuanta(
  db: EntanglementDb,
  quantaId: string,
): Promise<void> {
  await db.write(async (tx) => {
    const routes = await tx
      .query(quantaRoutes)
      .where("quantaId", { isEqualTo: quantaId })
      .get();
    for (const r of routes) await tx.delete(quantaRoutes, r.id);
    await tx.delete(quantaItems, quantaId);
  });
}

export async function togglePinQuanta(
  db: EntanglementDb,
  quantaId: string,
  pinned?: boolean,
): Promise<boolean> {
  let nextPinned = false;
  await db.write(async (tx) => {
    const existing = await tx.get(quantaItems, quantaId);
    if (!existing) throw new Error("This quanta was deleted.");
    nextPinned = pinned ?? !Boolean(existing.pinned);
    await tx.patch(quantaItems, quantaId, {
      pinned: nextPinned,
      updatedAt: Date.now(),
    });
  });
  return nextPinned;
}

/**
 * Checks off a `&task` (or any) quantum: marks `completedAt` and removes it from
 * its active project routes and Singularity so it cleanly leaves the project.
 * Returns previous routes/inSingularity so the UI can offer instant Undo.
 */
export async function completeTaskQuanta(
  db: EntanglementDb,
  quantaId: string,
): Promise<{
  previousRoutes: Array<{ projectId: string; sectionId: string }>;
  previousInSingularity: boolean;
}> {
  let previousRoutes: Array<{ projectId: string; sectionId: string }> = [];
  let previousInSingularity = false;
  await db.write(async (tx) => {
    const existing = await tx.get(quantaItems, quantaId);
    if (!existing) throw new Error("This quanta was deleted.");
    previousInSingularity = existing.inSingularity;
    const routes = await tx
      .query(quantaRoutes)
      .where("quantaId", { isEqualTo: quantaId })
      .get();
    previousRoutes = routes.map((r) => ({
      projectId: r.projectId,
      sectionId: r.sectionId,
    }));
    for (const r of routes) await tx.delete(quantaRoutes, r.id);
    await tx.patch(quantaItems, quantaId, {
      inSingularity: false,
      pinned: false,
      completedAt: Date.now(),
      updatedAt: Date.now(),
    });
  });
  return { previousRoutes, previousInSingularity };
}

export async function restoreTaskQuanta(
  db: EntanglementDb,
  quantaId: string,
  previousRoutes: ReadonlyArray<{ projectId: string; sectionId: string }>,
  previousInSingularity: boolean,
): Promise<void> {
  await db.write(async (tx) => {
    const existing = await tx.get(quantaItems, quantaId);
    if (!existing) return;
    const now = Date.now();
    for (const r of previousRoutes) {
      await tx.put(quantaRoutes, {
        id: makeId("rt"),
        quantaId,
        projectId: r.projectId,
        sectionId: r.sectionId,
        createdAt: now,
      });
    }
    await tx.patch(quantaItems, quantaId, {
      inSingularity: previousInSingularity,
      completedAt: null,
      updatedAt: now,
    });
  });
}

export function isQuantaExpired(
  item: Pick<QuantaRecord, "expiresAt">,
  now = Date.now(),
): boolean {
  return typeof item.expiresAt === "number" && item.expiresAt > 0 && item.expiresAt <= now;
}

/** Deletes all expired disappearing quanta and their routes. Returns count deleted. */
export async function purgeExpiredQuanta(
  db: EntanglementDb,
  now = Date.now(),
): Promise<number> {
  let purged = 0;
  await db.write(async (tx) => {
    const all = await tx.query(quantaItems).get();
    for (const item of all) {
      if (isQuantaExpired(item, now)) {
        const routes = await tx
          .query(quantaRoutes)
          .where("quantaId", { isEqualTo: item.id })
          .get();
        for (const r of routes) await tx.delete(quantaRoutes, r.id);
        await tx.delete(quantaItems, item.id);
        purged++;
      }
    }
  });
  return purged;
}

// --- Legacy Singularity Migration ---

export interface LegacyRawQuanta {
  id: string;
  text: string;
  createdAt: number;
  sourceDevice: string | null;
}

export interface LegacySpaceRecord {
  id: string;
  name: string;
  description?: string;
  createdAt: number;
  updatedAt: number;
}

export interface LegacyEntryRecord {
  id: string;
  spaceId: string;
  title: string;
  body: string;
  createdAt: number;
  updatedAt: number;
}

export interface LegacySingularityDump {
  raw: LegacyRawQuanta[];
  spaces: LegacySpaceRecord[];
  entries: LegacyEntryRecord[];
}

export interface LegacyMigrationResult {
  projectsImported: number;
  quantaImported: number;
  skippedExisting: number;
}

export function legacyEntryText(entry: Pick<LegacyEntryRecord, "title" | "body">): string {
  if (!entry.body) return entry.title;
  return entry.body.startsWith(entry.title)
    ? entry.body
    : `${entry.title}\n${entry.body}`;
}

/** Idempotently imports legacy Singularity SQLite records into the Quanta Entanglement DB. */
export async function importLegacySingularity(
  db: EntanglementDb,
  dump: LegacySingularityDump,
  defaultSectionName = DEFAULT_SECTION_NAME,
): Promise<LegacyMigrationResult> {
  let projectsImported = 0;
  let quantaImported = 0;
  let skippedExisting = 0;

  await db.write(async (tx) => {
    const existingProjects = await tx.query(quantaProjects).get();
    const projectIds = new Set(existingProjects.map((p) => p.id));
    const existingQuanta = await tx.query(quantaItems).get();
    const quantaIds = new Set(existingQuanta.map((q) => q.id));
    const sectionByProject = new Map<string, SectionRecord>();

    for (const sec of await tx.query(quantaSections).get()) {
      if (!sectionByProject.has(sec.projectId)) {
        sectionByProject.set(sec.projectId, sec);
      }
    }

    for (const space of dump.spaces) {
      if (projectIds.has(space.id)) {
        skippedExisting++;
        continue;
      }
      const project: ProjectRecord = {
        id: space.id,
        name: space.name.trim() || "Untitled Project",
        parentId: null,
        defaultSectionName,
        sortOrder: projectIds.size,
        createdAt: space.createdAt || Date.now(),
        updatedAt: space.updatedAt || space.createdAt || Date.now(),
      };
      const section: SectionRecord = {
        id: `legacy-sec-${space.id}`,
        projectId: space.id,
        name: defaultSectionName,
        sortOrder: 0,
        createdAt: project.createdAt,
        updatedAt: project.updatedAt,
      };
      await tx.put(quantaProjects, project);
      await tx.put(quantaSections, section);
      projectIds.add(space.id);
      sectionByProject.set(space.id, section);
      projectsImported++;
    }

    for (const raw of dump.raw) {
      if (quantaIds.has(raw.id)) {
        skippedExisting++;
        continue;
      }
      const text = raw.text.trim();
      if (!text) continue;
      await tx.put(quantaItems, {
        id: raw.id,
        text,
        attachments: [],
        inSingularity: true,
        sourceDevice: raw.sourceDevice ?? null,
        createdAt: raw.createdAt || Date.now(),
        updatedAt: raw.createdAt || Date.now(),
      });
      quantaIds.add(raw.id);
      quantaImported++;
    }

    for (const entry of dump.entries) {
      if (quantaIds.has(entry.id)) {
        skippedExisting++;
        continue;
      }
      const text = legacyEntryText(entry).trim();
      if (!text) continue;
      const section = sectionByProject.get(entry.spaceId);
      const hasProject = projectIds.has(entry.spaceId) && !!section;
      await tx.put(quantaItems, {
        id: entry.id,
        text,
        attachments: [],
        inSingularity: !hasProject,
        sourceDevice: null,
        createdAt: entry.createdAt || Date.now(),
        updatedAt: entry.updatedAt || entry.createdAt || Date.now(),
      });
      if (hasProject && section) {
        await tx.put(quantaRoutes, {
          id: `legacy-rt-${entry.id}`,
          quantaId: entry.id,
          projectId: entry.spaceId,
          sectionId: section.id,
          createdAt: entry.createdAt || Date.now(),
        });
      }
      quantaIds.add(entry.id);
      quantaImported++;
    }
  });

  return { projectsImported, quantaImported, skippedExisting };
}

export interface LocalQuantaDump {
  sidebarGroups?: SidebarGroupRecord[];
  projects: ProjectRecord[];
  sections: SectionRecord[];
  items: QuantaRecord[];
  routes: QuantaRouteRecord[];
}

/** Idempotently merges a pre-login local Quanta DB into the active synced account DB. */
export async function mergeLocalQuantaDump(
  db: EntanglementDb,
  dump: LocalQuantaDump,
): Promise<LegacyMigrationResult> {
  let projectsImported = 0;
  let quantaImported = 0;
  let skippedExisting = 0;
  if (
    (dump.sidebarGroups?.length ?? 0) === 0 &&
    dump.projects.length === 0 &&
    dump.sections.length === 0 &&
    dump.items.length === 0 &&
    dump.routes.length === 0
  ) {
    return { projectsImported, quantaImported, skippedExisting };
  }

  await db.write(async (tx) => {
    const knownGroups = new Set((await tx.query(quantaSidebarGroups).get()).map((g) => g.id));
    for (const group of dump.sidebarGroups ?? []) {
      if (knownGroups.has(group.id)) continue;
      await tx.put(quantaSidebarGroups, group);
      knownGroups.add(group.id);
    }
    const existingProjects = new Set((await tx.query(quantaProjects).get()).map((p) => p.id));
    const existingSections = new Set((await tx.query(quantaSections).get()).map((s) => s.id));
    const existingItems = new Set((await tx.query(quantaItems).get()).map((q) => q.id));
    const existingRoutes = new Set((await tx.query(quantaRoutes).get()).map((r) => r.id));

    for (const project of dump.projects) {
      if (existingProjects.has(project.id)) {
        skippedExisting++;
        continue;
      }
      await tx.put(quantaProjects, {
        ...project,
        groupId:
          project.groupId && knownGroups.has(project.groupId) ? project.groupId : null,
      });
      existingProjects.add(project.id);
      projectsImported++;
    }
    for (const section of dump.sections) {
      if (existingSections.has(section.id) || !existingProjects.has(section.projectId)) {
        continue;
      }
      await tx.put(quantaSections, section);
      existingSections.add(section.id);
    }
    for (const item of dump.items) {
      if (existingItems.has(item.id)) {
        skippedExisting++;
        continue;
      }
      await tx.put(quantaItems, item);
      existingItems.add(item.id);
      quantaImported++;
    }
    for (const route of dump.routes) {
      if (
        existingRoutes.has(route.id) ||
        !existingItems.has(route.quantaId) ||
        !existingProjects.has(route.projectId) ||
        !existingSections.has(route.sectionId)
      ) {
        continue;
      }
      await tx.put(quantaRoutes, route);
      existingRoutes.add(route.id);
    }
  });

  return { projectsImported, quantaImported, skippedExisting };
}
