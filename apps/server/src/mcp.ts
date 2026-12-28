import readline from "node:readline";
import { fileURLToPath } from "node:url";
import path from "node:path";
import type { CaptureRouteSpec, QuantaServerStore } from "./db.js";

const MCP_PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = {
  name: "quanta-mcp",
  version: "0.2.0",
};

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: Record<string, unknown>;
}

export interface JsonRpcResponse {
  jsonrpc: "2.0";
  id: string | number | null;
  result?: unknown;
  error?: {
    code: number;
    message: string;
    data?: unknown;
  };
}

export const MCP_TOOLS = [
  {
    name: "quanta_capture",
    description:
      "Capture a note, task, idea, decision, or ephemeral item into a Quanta project/section or Singularity inbox.",
    inputSchema: {
      type: "object",
      properties: {
        text: {
          type: "string",
          description: "The text content of the quantum to capture.",
        },
        project: {
          type: "string",
          description:
            "Optional target project name or path (e.g. 'Quanta' or '@Quanta' or 'Quanta / Auth').",
        },
        section: {
          type: "string",
          description:
            "Optional target section name inside the project (e.g. 'Ideas' or '/Tasks').",
        },
        routes: {
          type: "array",
          description: "Optional explicit list of project/section targets.",
          items: {
            type: "object",
            properties: {
              projectId: { type: "string" },
              projectName: { type: "string" },
              sectionName: { type: "string" },
            },
          },
        },
        inSingularity: {
          type: "boolean",
          description:
            "Whether to also include the item in Singularity (defaults to true when no project route is given).",
        },
        kind: {
          type: "string",
          enum: [
            "note",
            "task",
            "ephemeral",
            "decision",
            "question",
            "idea",
            "snippet",
            "link",
          ],
          description: "Optional semantic kind of the quantum.",
        },
        pinned: {
          type: "boolean",
          description: "Whether to pin the quantum.",
        },
        expiresInMinutes: {
          type: "number",
          description:
            "Optional expiration window in minutes for a disappearing/ephemeral quantum.",
        },
        sourceDevice: {
          type: "string",
          description: "Optional source device/client label (defaults to 'MCP').",
        },
      },
      required: ["text"],
    },
  },
  {
    name: "quanta_list_projects",
    description:
      "List all Quanta projects, hierarchy paths, sidebar groups, and sections from the live server snapshot.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
  {
    name: "quanta_search",
    description:
      "Search across all Quanta notes, tasks, and projects on the personal server.",
    inputSchema: {
      type: "object",
      properties: {
        query: {
          type: "string",
          description: "Search keywords to match against quanta text, kinds, routes, and projects.",
        },
        limit: {
          type: "number",
          description: "Maximum number of results to return (default 25, max 200).",
        },
      },
      required: ["query"],
    },
  },
  {
    name: "quanta_status",
    description:
      "Get Quanta server head revision, entity counts, pending capture/relay queues, and registered devices.",
    inputSchema: {
      type: "object",
      properties: {},
    },
  },
] as const;

function rpcResult(
  id: string | number | null,
  result: unknown,
): JsonRpcResponse {
  return { jsonrpc: "2.0", id, result };
}

function rpcError(
  id: string | number | null,
  code: number,
  message: string,
  data?: unknown,
): JsonRpcResponse {
  return {
    jsonrpc: "2.0",
    id,
    error: { code, message, ...(data !== undefined ? { data } : {}) },
  };
}

function toolSuccess(payload: unknown) {
  return {
    content: [
      {
        type: "text",
        text: JSON.stringify(payload, null, 2),
      },
    ],
    structuredContent: payload,
  };
}

function toolFailure(message: string) {
  return {
    isError: true,
    content: [{ type: "text", text: message }],
  };
}

function buildProjectSummaryTree(
  projects: Array<Record<string, unknown>>,
  sections: Array<Record<string, unknown>>,
) {
  const byId = new Map<string, Record<string, unknown>>();
  for (const p of projects) byId.set(String(p.id), p);

  const sectionsByProject = new Map<string, Array<Record<string, unknown>>>();
  for (const s of sections) {
    const pid = String(s.projectId ?? "");
    const list = sectionsByProject.get(pid) ?? [];
    list.push({
      id: s.id,
      name: s.name,
      isUniversal: Boolean(s.isUniversal),
      sortOrder: Number(s.sortOrder ?? 0),
    });
    sectionsByProject.set(pid, list);
  }

  const fullPathOf = (p: Record<string, unknown>): string => {
    const parts: string[] = [String(p.name ?? "")];
    const seen = new Set<string>([String(p.id ?? "")]);
    let cur = p;
    while (cur.parentId && typeof cur.parentId === "string" && !seen.has(cur.parentId)) {
      const parent = byId.get(cur.parentId);
      if (!parent) break;
      seen.add(cur.parentId);
      parts.unshift(String(parent.name ?? ""));
      cur = parent;
    }
    return parts.join(" / ");
  };

  return projects.map((p) => ({
    id: p.id,
    name: p.name,
    parentId: p.parentId ?? null,
    groupId: p.groupId ?? null,
    fullPath: fullPathOf(p),
    defaultSectionName: p.defaultSectionName ?? "Ideas",
    locked: Boolean(p.locked),
    sections: sectionsByProject.get(String(p.id)) ?? [],
  }));
}

function handleSingleRequest(
  store: QuantaServerStore,
  accountId: string,
  req: JsonRpcRequest,
  broadcastCapture?: (captureId: string) => void,
): JsonRpcResponse | null {
  if (!req || typeof req !== "object" || typeof req.method !== "string") {
    return rpcError(null, -32600, "Invalid JSON-RPC 2.0 request.");
  }

  const isNotification = req.id === undefined;
  const id = req.id ?? null;

  if (req.method === "notifications/initialized" || req.method.startsWith("notifications/")) {
    return isNotification ? null : rpcResult(id, {});
  }

  if (req.method === "ping") {
    return rpcResult(id, {});
  }

  if (req.method === "initialize") {
    const requestedVersion =
      typeof req.params?.protocolVersion === "string" && req.params.protocolVersion
        ? req.params.protocolVersion
        : MCP_PROTOCOL_VERSION;
    return rpcResult(id, {
      protocolVersion: requestedVersion,
      capabilities: {
        tools: { listChanged: false },
      },
      serverInfo: SERVER_INFO,
    });
  }

  if (req.method === "tools/list") {
    return rpcResult(id, { tools: MCP_TOOLS });
  }

  if (req.method === "tools/call") {
    const toolName = typeof req.params?.name === "string" ? req.params.name : "";
    const args =
      req.params?.arguments && typeof req.params.arguments === "object"
        ? (req.params.arguments as Record<string, unknown>)
        : {};

    try {
      if (toolName === "quanta_capture") {
        const text = typeof args.text === "string" ? args.text.trim() : "";
        if (!text) {
          return rpcResult(id, toolFailure("Missing required 'text' argument."));
        }
        const routes: CaptureRouteSpec[] = [];
        if (Array.isArray(args.routes)) {
          for (const r of args.routes) {
            if (!r || typeof r !== "object") continue;
            const rec = r as Record<string, unknown>;
            routes.push({
              ...(typeof rec.projectId === "string" ? { projectId: rec.projectId } : {}),
              ...(typeof rec.projectName === "string"
                ? { projectName: rec.projectName.replace(/^@/, "").trim() }
                : {}),
              ...(typeof rec.sectionName === "string"
                ? { sectionName: rec.sectionName.replace(/^[/#]/, "").trim() }
                : {}),
            });
          }
        }
        if (typeof args.project === "string" && args.project.trim()) {
          const projectName = args.project.trim().replace(/^@/, "").trim();
          const sectionName =
            typeof args.section === "string" && args.section.trim()
              ? args.section.trim().replace(/^[/#]/, "").trim()
              : undefined;
          if (projectName.toLowerCase() !== "singularity") {
            routes.push({
              projectName,
              ...(sectionName ? { sectionName } : {}),
            });
          }
        }
        const expiresInMinutes =
          typeof args.expiresInMinutes === "number" &&
          Number.isFinite(args.expiresInMinutes) &&
          args.expiresInMinutes > 0
            ? args.expiresInMinutes
            : null;
        const expiresAt = expiresInMinutes
          ? Date.now() + Math.round(expiresInMinutes * 60_000)
          : null;
        const kind =
          typeof args.kind === "string"
            ? args.kind
            : expiresAt
              ? "ephemeral"
              : null;
        const inSingularity =
          typeof args.inSingularity === "boolean"
            ? args.inSingularity
            : routes.length === 0;
        const sourceDevice =
          typeof args.sourceDevice === "string" && args.sourceDevice.trim()
            ? args.sourceDevice.trim()
            : "MCP";

        const captured = store.enqueueCapture(accountId, {
          text,
          routes,
          inSingularity,
          kind,
          pinned: Boolean(args.pinned),
          expiresAt,
          sourceDevice,
        });
        broadcastCapture?.(captured.id);
        return rpcResult(
          id,
          toolSuccess({
            id: captured.id,
            queued: true,
            routes: captured.routes,
            inSingularity: captured.inSingularity,
            kind: captured.kind ?? "note",
            pinned: captured.pinned,
            expiresAt: captured.expiresAt,
          }),
        );
      }

      if (toolName === "quanta_list_projects") {
        const snap = store.getMaterializedSnapshot(accountId);
        return rpcResult(
          id,
          toolSuccess({
            revision: snap.revision,
            sidebarGroups: snap.sidebarGroups,
            projects: buildProjectSummaryTree(snap.projects, snap.sections),
          }),
        );
      }

      if (toolName === "quanta_search") {
        const query =
          typeof args.query === "string"
            ? args.query
            : typeof args.q === "string"
              ? args.q
              : "";
        const limit =
          typeof args.limit === "number" && Number.isFinite(args.limit)
            ? args.limit
            : 25;
        const result = store.searchMaterialized(accountId, query, limit);
        return rpcResult(id, toolSuccess(result));
      }

      if (toolName === "quanta_status") {
        const snap = store.getMaterializedSnapshot(accountId);
        const devices = store.listRelayDevices(accountId);
        const pendingCaptures = store.getCaptureInbox(accountId).length;
        const pendingRelayRow = store.db
          .prepare(
            "SELECT COUNT(*) AS c FROM relay_messages WHERE account_id = ? AND acked_at IS NULL",
          )
          .get(accountId) as { c: number };
        return rpcResult(
          id,
          toolSuccess({
            headRevision: snap.revision,
            stateDigest: snap.stateDigest,
            updatedAt: snap.updatedAt,
            counts: {
              projects: snap.projects.length,
              sidebarGroups: snap.sidebarGroups.length,
              sections: snap.sections.length,
              quanta: snap.quanta.length,
              routes: snap.routes.length,
              pendingCaptures,
              pendingRelayMessages: Number(pendingRelayRow?.c ?? 0),
            },
            devices,
          }),
        );
      }

      return rpcError(id, -32602, `Unknown tool: ${toolName}`);
    } catch (err) {
      return rpcResult(
        id,
        toolFailure(err instanceof Error ? err.message : String(err)),
      );
    }
  }

  return rpcError(id, -32601, `Method not found: ${req.method}`);
}

export function handleMcpRequest(
  store: QuantaServerStore,
  accountId: string,
  body: unknown,
  broadcastCapture?: (captureId: string) => void,
): JsonRpcResponse | JsonRpcResponse[] | null {
  if (Array.isArray(body)) {
    if (body.length === 0) {
      return rpcError(null, -32600, "Empty JSON-RPC batch.");
    }
    const responses = body
      .map((item) =>
        handleSingleRequest(
          store,
          accountId,
          item as JsonRpcRequest,
          broadcastCapture,
        ),
      )
      .filter((r): r is JsonRpcResponse => r !== null);
    return responses.length > 0 ? responses : null;
  }

  return handleSingleRequest(
    store,
    accountId,
    body as JsonRpcRequest,
    broadcastCapture,
  );
}

/** Standalone stdio MCP bridge forwarding JSON-RPC lines to a live Quanta server. */
export async function runStdioMcpProxy(options?: {
  serverUrl?: string;
  token?: string;
}): Promise<void> {
  const serverUrl = (options?.serverUrl ?? process.env.QUANTA_SERVER_URL ?? "")
    .trim()
    .replace(/\/+$/, "");
  const token = (options?.token ?? process.env.QUANTA_TOKEN ?? "").trim();

  if (!serverUrl || !token) {
    process.stderr.write(
      "quanta-mcp stdio requires QUANTA_SERVER_URL and QUANTA_TOKEN environment variables.\n",
    );
    process.exit(1);
  }

  const rl = readline.createInterface({
    input: process.stdin,
    crlfDelay: Infinity,
  });

  for await (const rawLine of rl) {
    const line = rawLine.trim();
    if (!line) continue;
    let parsed: JsonRpcRequest;
    try {
      parsed = JSON.parse(line) as JsonRpcRequest;
    } catch {
      process.stdout.write(
        `${JSON.stringify(rpcError(null, -32700, "Parse error."))}\n`,
      );
      continue;
    }
    try {
      const response = await fetch(`${serverUrl}/mcp`, {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${token}`,
        },
        body: JSON.stringify(parsed),
      });
      if (response.status === 202 || response.status === 204) {
        continue;
      }
      const text = await response.text();
      if (text.trim()) {
        process.stdout.write(`${text.trim()}\n`);
      } else if (parsed.id !== undefined) {
        process.stdout.write(
          `${JSON.stringify(rpcError(parsed.id ?? null, -32603, `Server returned ${response.status}.`))}\n`,
        );
      }
    } catch (err) {
      if (parsed.id !== undefined) {
        process.stdout.write(
          `${JSON.stringify(
            rpcError(
              parsed.id ?? null,
              -32603,
              err instanceof Error ? err.message : "Failed to reach Quanta server.",
            ),
          )}\n`,
        );
      }
    }
  }
}

function isDirectEntry(): boolean {
  const arg = process.argv[1];
  if (!arg) return false;
  try {
    return path.resolve(arg) === path.resolve(fileURLToPath(import.meta.url));
  } catch {
    return false;
  }
}

if (isDirectEntry()) {
  void runStdioMcpProxy();
}
