import type { EntanglementDb } from "@entanglement/core";
import {
  DEFAULT_SECTION_NAME,
  buildProjectTree,
  createQuanta,
  normalizeServerEndpoint,
  quantaItems,
  quantaProjects,
  type QuantaAttachment,
  type QuantaKind,
  type QuantaRouteInput,
  type QuantaSession,
} from "./quanta";

const DEFAULT_RELAY_TIMEOUT_MS = 15_000;

export interface RelayDeviceInfo {
  deviceId: string;
  deviceName: string;
  approvedPaths: string[];
  lastSeenAt: string;
  online?: boolean;
}

export interface RelayEnvelope {
  id: string;
  fromDevice: string;
  targetDeviceId: string;
  targetDeviceName: string;
  text: string;
  attachments: QuantaAttachment[];
  savePathAlias?: string | null;
  createdAt: number;
}

export interface RelaySendInput {
  id?: string;
  fromDevice: string;
  targetDeviceId: string;
  targetDeviceName: string;
  text: string;
  attachments?: QuantaAttachment[];
  savePathAlias?: string | null;
}

export interface CaptureRouteSpec {
  projectName?: string;
  projectId?: string;
  sectionName?: string;
}

export interface CaptureInboxItem {
  id: string;
  text: string;
  routes: CaptureRouteSpec[];
  inSingularity: boolean;
  kind?: QuantaKind | null;
  pinned?: boolean;
  expiresAt?: number | null;
  sourceDevice?: string | null;
  attachments: QuantaAttachment[];
  createdAt: number;
}

export interface CaptureInput {
  text: string;
  routes?: CaptureRouteSpec[];
  inSingularity?: boolean;
  kind?: QuantaKind;
  pinned?: boolean;
  expiresAt?: number | null;
  sourceDevice?: string | null;
  attachments?: QuantaAttachment[];
}

export interface DrainCapturesResult {
  drained: number;
  createdIds: string[];
}

async function fetchWithTimeout(
  request: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller =
    typeof AbortController === "function" ? new AbortController() : null;
  let timedOut = false;
  let timer: ReturnType<typeof setTimeout> | null = null;

  if (controller) {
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
  }
}

async function authedJsonCall<T>(options: {
  endpoint: string;
  session: QuantaSession;
  request: typeof fetch;
  timeoutMs: number;
  method: string;
  path: string;
  body?: unknown;
}): Promise<T> {
  const token = await options.session.accessToken();
  if (!token) {
    throw new Error("Connect to your Quanta server first.");
  }
  const normalizedPath = options.path.startsWith("/")
    ? options.path
    : `/${options.path}`;
  const response = await fetchWithTimeout(
    options.request,
    `${options.endpoint}${normalizedPath}`,
    {
      method: options.method,
      headers: {
        Authorization: `Bearer ${token}`,
        ...(options.body === undefined
          ? {}
          : { "Content-Type": "application/json" }),
      },
      body:
        options.body === undefined ? undefined : JSON.stringify(options.body),
    },
    options.timeoutMs,
  );
  const payload = (await response.json().catch(() => ({}))) as {
    data?: T;
    error?: string;
  };
  if (!response.ok) {
    throw new Error(
      payload.error ?? `Quanta server returned ${response.status}.`,
    );
  }
  return (payload.data !== undefined ? payload.data : payload) as T;
}

/** Remote `>Device` relay client backed by the personal Quanta server. */
export class QuantaRelayClient {
  private readonly endpoint: string;
  private readonly session: QuantaSession;
  private readonly request: typeof fetch;
  private readonly timeoutMs: number;

  constructor(
    endpoint: string,
    session: QuantaSession,
    request: typeof fetch = (input, init) => globalThis.fetch(input, init),
    timeoutMs = DEFAULT_RELAY_TIMEOUT_MS,
  ) {
    this.endpoint = normalizeServerEndpoint(endpoint);
    this.session = session;
    this.request = request;
    this.timeoutMs = timeoutMs;
  }

  registerDevice(input: {
    deviceId: string;
    deviceName: string;
    approvedPaths?: string[];
  }): Promise<RelayDeviceInfo> {
    return authedJsonCall<RelayDeviceInfo>({
      endpoint: this.endpoint,
      session: this.session,
      request: this.request,
      timeoutMs: this.timeoutMs,
      method: "POST",
      path: "/v1/relay/devices/register",
      body: {
        deviceId: input.deviceId,
        deviceName: input.deviceName,
        approvedPaths: input.approvedPaths ?? [],
      },
    });
  }

  listDevices(): Promise<RelayDeviceInfo[]> {
    return authedJsonCall<RelayDeviceInfo[]>({
      endpoint: this.endpoint,
      session: this.session,
      request: this.request,
      timeoutMs: this.timeoutMs,
      method: "GET",
      path: "/v1/relay/devices",
    });
  }

  send(input: RelaySendInput): Promise<RelayEnvelope> {
    return authedJsonCall<RelayEnvelope>({
      endpoint: this.endpoint,
      session: this.session,
      request: this.request,
      timeoutMs: this.timeoutMs,
      method: "POST",
      path: "/v1/relay/send",
      body: {
        ...(input.id ? { id: input.id } : {}),
        fromDevice: input.fromDevice,
        targetDeviceId: input.targetDeviceId,
        targetDeviceName: input.targetDeviceName,
        text: input.text,
        attachments: input.attachments ?? [],
        ...(input.savePathAlias !== undefined
          ? { savePathAlias: input.savePathAlias }
          : {}),
      },
    });
  }

  pollInbox(deviceId: string, deviceName?: string): Promise<RelayEnvelope[]> {
    const params = new URLSearchParams();
    if (deviceId) params.set("deviceId", deviceId);
    if (deviceName) params.set("deviceName", deviceName);
    return authedJsonCall<RelayEnvelope[]>({
      endpoint: this.endpoint,
      session: this.session,
      request: this.request,
      timeoutMs: this.timeoutMs,
      method: "GET",
      path: `/v1/relay/inbox?${params.toString()}`,
    });
  }

  ack(ids: readonly string[]): Promise<{ acked: number }> {
    if (ids.length === 0) return Promise.resolve({ acked: 0 });
    return authedJsonCall<{ acked: number }>({
      endpoint: this.endpoint,
      session: this.session,
      request: this.request,
      timeoutMs: this.timeoutMs,
      method: "POST",
      path: "/v1/relay/ack",
      body: { ids: [...ids] },
    });
  }
}

/** Capture API client and Entanglement inbox drainer. */
export class QuantaCaptureClient {
  private readonly endpoint: string;
  private readonly session: QuantaSession;
  private readonly request: typeof fetch;
  private readonly timeoutMs: number;

  constructor(
    endpoint: string,
    session: QuantaSession,
    request: typeof fetch = (input, init) => globalThis.fetch(input, init),
    timeoutMs = DEFAULT_RELAY_TIMEOUT_MS,
  ) {
    this.endpoint = normalizeServerEndpoint(endpoint);
    this.session = session;
    this.request = request;
    this.timeoutMs = timeoutMs;
  }

  capture(input: CaptureInput): Promise<{ id: string; queued: boolean }> {
    return authedJsonCall<{ id: string; queued: boolean }>({
      endpoint: this.endpoint,
      session: this.session,
      request: this.request,
      timeoutMs: this.timeoutMs,
      method: "POST",
      path: "/v1/capture",
      body: {
        text: input.text,
        ...(input.routes ? { routes: input.routes } : {}),
        ...(input.inSingularity !== undefined
          ? { inSingularity: input.inSingularity }
          : {}),
        ...(input.kind ? { kind: input.kind } : {}),
        ...(input.pinned !== undefined ? { pinned: input.pinned } : {}),
        ...(input.expiresAt !== undefined
          ? { expiresAt: input.expiresAt }
          : {}),
        ...(input.sourceDevice !== undefined
          ? { sourceDevice: input.sourceDevice }
          : {}),
        ...(input.attachments ? { attachments: input.attachments } : {}),
      },
    });
  }

  pollCaptures(): Promise<CaptureInboxItem[]> {
    return authedJsonCall<CaptureInboxItem[]>({
      endpoint: this.endpoint,
      session: this.session,
      request: this.request,
      timeoutMs: this.timeoutMs,
      method: "GET",
      path: "/v1/capture/inbox",
    });
  }

  ackCaptures(ids: readonly string[]): Promise<{ acked: number }> {
    if (ids.length === 0) return Promise.resolve({ acked: 0 });
    return authedJsonCall<{ acked: number }>({
      endpoint: this.endpoint,
      session: this.session,
      request: this.request,
      timeoutMs: this.timeoutMs,
      method: "POST",
      path: "/v1/capture/ack",
      body: { ids: [...ids] },
    });
  }

  /**
   * Drains queued server captures into the local EntanglementDb cleanly,
   * preserving Entanglement stateDigest integrity, then acknowledges them.
   */
  async drainCapturesIntoDb(
    db: EntanglementDb,
    defaultSectionName = DEFAULT_SECTION_NAME,
  ): Promise<DrainCapturesResult> {
    const items = await this.pollCaptures();
    if (items.length === 0) {
      return { drained: 0, createdIds: [] };
    }

    const createdIds: string[] = [];
    const ackIds: string[] = [];

    for (const item of items) {
      const existing = await db.get(quantaItems, item.id);
      if (existing) {
        ackIds.push(item.id);
        continue;
      }

      const allProjects = await db.query(quantaProjects).get();
      const { flat } = buildProjectTree(allProjects);
      const resolvedRoutes: QuantaRouteInput[] = [];

      for (const route of item.routes ?? []) {
        const sectionName = route.sectionName?.trim() || undefined;
        if (route.projectId) {
          const found = allProjects.find((p) => p.id === route.projectId);
          if (found) {
            resolvedRoutes.push({
              projectId: found.id,
              ...(sectionName ? { sectionName } : {}),
            });
            continue;
          }
        }
        const rawName = route.projectName?.trim().replace(/^@/, "").trim();
        if (!rawName) continue;
        const normalizedQuery = rawName.toLowerCase().replace(/\s*\/\s*/g, "/");
        const matched = flat.find(
          (n) =>
            n.fullPath.toLowerCase().replace(/\s*\/\s*/g, "/") ===
              normalizedQuery ||
            n.project.name.toLowerCase() === normalizedQuery,
        );
        if (matched) {
          resolvedRoutes.push({
            projectId: matched.project.id,
            ...(sectionName ? { sectionName } : {}),
          });
          continue;
        }
        // Support on-the-fly subproject creation (`Parent / Child` or `Parent/Child`)
        const slashIdx = rawName.lastIndexOf("/");
        if (slashIdx > 0 && slashIdx < rawName.length - 1) {
          const parentQuery = rawName
            .slice(0, slashIdx)
            .trim()
            .toLowerCase()
            .replace(/\s*\/\s*/g, "/");
          const childName = rawName.slice(slashIdx + 1).trim();
          const parentNode = flat.find(
            (n) =>
              n.fullPath.toLowerCase().replace(/\s*\/\s*/g, "/") ===
                parentQuery || n.project.name.toLowerCase() === parentQuery,
          );
          if (parentNode && childName) {
            resolvedRoutes.push({
              createProject: { name: childName, parentId: parentNode.project.id },
              ...(sectionName ? { sectionName } : {}),
            });
            continue;
          }
        }
        resolvedRoutes.push({
          createProject: { name: rawName, parentId: null },
          ...(sectionName ? { sectionName } : {}),
        });
      }

      const record = await createQuanta(db, {
        id: item.id,
        text: item.text,
        attachments: item.attachments ?? [],
        routes: resolvedRoutes,
        inSingularity: item.inSingularity,
        sourceDevice: item.sourceDevice ?? "Capture API",
        defaultSectionName,
        kind: item.kind ?? undefined,
        pinned: Boolean(item.pinned),
        expiresAt: item.expiresAt ?? null,
        now: item.createdAt || Date.now(),
      });
      createdIds.push(record.id);
      ackIds.push(item.id);
    }

    if (ackIds.length > 0) {
      await this.ackCaptures(ackIds);
    }

    return {
      drained: createdIds.length,
      createdIds,
    };
  }
}
