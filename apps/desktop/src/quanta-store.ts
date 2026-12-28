import initSqlJs from "sql.js/dist/sql-asm.js";
import type { Database } from "sql.js";
import { SqlJsExecutor, type Row, type SqlExecutor, type SqlValue } from "@entanglement/core";
import {
  DEFAULT_QUANTA_SETTINGS,
  mergeLocalQuantaDump,
  openQuantaDb,
  type LocalQuantaDump,
  type ProjectRecord,
  type QuantaAuthRecord,
  type QuantaRecord,
  type QuantaRouteRecord,
  type QuantaRuntime,
  type QuantaSettings,
  type SectionRecord,
  type SidebarGroupRecord,
} from "@quanta/shared/quanta";
import { bridge } from "./bridge";

const SETTINGS_KEY = "quanta-settings-v1";
const LOCAL_ACCOUNT_KEY = "0".repeat(64);
const MERGED_LOCAL_PREFIX = "quanta-merged-local-v1:";
const UPLOADED_BLOBS_PREFIX = "quanta-uploaded-blobs-v1:";

export function loadQuantaSettings(): QuantaSettings {
  try {
    const raw = JSON.parse(localStorage.getItem(SETTINGS_KEY) ?? "null") as
      | Partial<QuantaSettings>
      | null;
    if (!raw || typeof raw !== "object") {
      return { ...DEFAULT_QUANTA_SETTINGS, drawerSide: "left" };
    }
    const validIcon =
      raw.appIcon === "quantum" ||
      raw.appIcon === "faceted" ||
      raw.appIcon === "refracted" ||
      raw.appIcon === "core"
        ? raw.appIcon
        : DEFAULT_QUANTA_SETTINGS.appIcon;
    return {
      drawerSide: raw.drawerSide === "right" ? "right" : "left",
      defaultSectionName:
        typeof raw.defaultSectionName === "string" && raw.defaultSectionName.trim()
          ? raw.defaultSectionName.trim()
          : DEFAULT_QUANTA_SETTINGS.defaultSectionName,
      includeSubprojectQuanta: Boolean(raw.includeSubprojectQuanta),
      appIcon: validIcon,
    };
  } catch {
    return { ...DEFAULT_QUANTA_SETTINGS, drawerSide: "left" };
  }
}

export function saveQuantaSettings(settings: QuantaSettings): void {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export async function sha256HexBytes(bytes: Uint8Array): Promise<string> {
  const copy = new Uint8Array(bytes.byteLength);
  copy.set(bytes);
  const digest = await crypto.subtle.digest("SHA-256", copy);
  return Array.from(new Uint8Array(digest), (b) =>
    b.toString(16).padStart(2, "0"),
  ).join("");
}

export async function sha256HexText(value: string): Promise<string> {
  return sha256HexBytes(new TextEncoder().encode(value));
}

function readSqlJsDocs<T>(db: Database, table: string): T[] {
  try {
    const check = db.exec(
      `SELECT name FROM sqlite_master WHERE type='table' AND name='${table}'`,
    );
    if (!check.length || !check[0].values.length) return [];
    const res = db.exec(`SELECT doc FROM "${table}"`);
    if (!res.length) return [];
    const out: T[] = [];
    for (const row of res[0].values) {
      if (typeof row[0] === "string") {
        try {
          out.push(JSON.parse(row[0]) as T);
        } catch {
          /* Skip malformed doc. */
        }
      }
    }
    return out;
  } catch {
    return [];
  }
}

function persistedExecutor(
  database: Database,
  accountKey: string,
  onSaveError: (msg: string) => void,
): SqlExecutor {
  const inner = new SqlJsExecutor(database);
  let dirty = false;
  let saving: Promise<void> | null = null;
  let timer: ReturnType<typeof setTimeout> | null = null;
  let closed = false;
  let failures = 0;

  const save = async () => {
    dirty = false;
    try {
      await bridge.saveQuantaDb(accountKey, database.export());
      failures = 0;
    } catch (error) {
      dirty = true;
      // Report the first failure only; the retries back off quietly.
      if (failures++ === 0) {
        onSaveError(
          error instanceof Error ? error.message : "Could not save local database.",
        );
      }
    }
  };

  const flush = async () => {
    if (saving) return saving;
    if (!dirty || closed) return;
    saving = save();
    await saving;
    saving = null;
    if (dirty && !closed) {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => void flush(), Math.min(400 * 2 ** failures, 15_000));
    }
  };

  const scheduleFlush = () => {
    dirty = true;
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => void flush(), 250);
  };

  return {
    select(sql: string, args?: readonly SqlValue[]): Promise<Row[]> {
      return inner.select(sql, args);
    },
    async execute(sql: string, args?: readonly SqlValue[]): Promise<void> {
      await inner.execute(sql, args);
      scheduleFlush();
    },
    async transaction<T>(body: () => Promise<T>): Promise<T> {
      const res = await inner.transaction(body);
      scheduleFlush();
      return res;
    },
    dataVersion(): Promise<number> {
      return inner.dataVersion();
    },
    async close(): Promise<void> {
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      // Wait for a save already in flight, then write anything that changed meanwhile.
      if (saving) await saving;
      closed = true;
      if (timer) clearTimeout(timer);
      if (dirty) await save();
      await inner.close();
    },
  };
}

export async function openDesktopQuanta(options: {
  auth: QuantaAuthRecord | null;
  deviceLabel: string;
  onSaveError: (msg: string) => void;
}): Promise<QuantaRuntime> {
  const SQL = await initSqlJs();
  const accountKey = options.auth
    ? await sha256HexText(`${options.auth.endpoint}:${options.auth.accountId}`)
    : LOCAL_ACCOUNT_KEY;
  const saved = await bridge.loadQuantaDb(accountKey);
  const database = saved ? new SQL.Database(saved) : new SQL.Database();
  const executor = persistedExecutor(database, accountKey, options.onSaveError);

  const runtime = await openQuantaDb({
    executor,
    deviceLabel: options.deviceLabel,
    server: options.auth
      ? {
          endpoint: options.auth.endpoint,
          accountId: options.auth.accountId,
          session: {
            accessToken: async () => options.auth?.token ?? null,
          },
        }
      : null,
  });

  // Automatically merge any items created offline before connecting to the personal server.
  if (options.auth && !localStorage.getItem(MERGED_LOCAL_PREFIX + accountKey)) {
    try {
      const localBytes = await bridge.loadQuantaDb(LOCAL_ACCOUNT_KEY);
      if (localBytes) {
        const localSql = new SQL.Database(localBytes);
        try {
          const dump: LocalQuantaDump = {
            sidebarGroups: readSqlJsDocs<SidebarGroupRecord>(
              localSql,
              "c_quanta_sidebar_groups",
            ),
            projects: readSqlJsDocs<ProjectRecord>(localSql, "c_quanta_projects"),
            sections: readSqlJsDocs<SectionRecord>(localSql, "c_quanta_sections"),
            items: readSqlJsDocs<QuantaRecord>(localSql, "c_quanta_items"),
            routes: readSqlJsDocs<QuantaRouteRecord>(localSql, "c_quanta_routes"),
          };
          await mergeLocalQuantaDump(runtime.db, dump);
        } finally {
          localSql.close();
        }
      }
      localStorage.setItem(MERGED_LOCAL_PREFIX + accountKey, String(Date.now()));
    } catch {
      /* Never block startup if local merge fails. */
    }
  }

  return runtime;
}

export async function loadAuthRecord(): Promise<QuantaAuthRecord | null> {
  try {
    const raw = await bridge.getQuantaSecret();
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<QuantaAuthRecord>;
    if (parsed.endpoint && parsed.token && parsed.accountId) {
      return {
        endpoint: parsed.endpoint,
        token: parsed.token,
        accountId: parsed.accountId,
        label: parsed.label ?? "Personal Quanta",
      };
    }
    return null;
  } catch {
    return null;
  }
}

export async function saveAuthRecord(record: QuantaAuthRecord): Promise<void> {
  await bridge.setQuantaSecret(JSON.stringify(record));
}

export async function clearAuthRecord(): Promise<void> {
  await bridge.clearQuantaSecret();
}

/** Blob ids this computer has already confirmed on the given server account. */
export function loadUploadedBlobs(auth: QuantaAuthRecord): Set<string> {
  try {
    const raw = JSON.parse(
      localStorage.getItem(`${UPLOADED_BLOBS_PREFIX}${auth.endpoint}:${auth.accountId}`) ??
        "[]",
    ) as unknown;
    return new Set(Array.isArray(raw) ? raw.map(String) : []);
  } catch {
    return new Set();
  }
}

export function saveUploadedBlobs(auth: QuantaAuthRecord, ids: ReadonlySet<string>): void {
  try {
    localStorage.setItem(
      `${UPLOADED_BLOBS_PREFIX}${auth.endpoint}:${auth.accountId}`,
      JSON.stringify([...ids]),
    );
  } catch {
    /* Only a cache: a full store means the server is asked again next time. */
  }
}
