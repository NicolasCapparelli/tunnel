import AsyncStorage from "@react-native-async-storage/async-storage";
import * as SecureStore from "expo-secure-store";
import * as Crypto from "expo-crypto";
import * as SQLite from "expo-sqlite";
import * as FS from "expo-file-system/legacy";
import type { EntanglementDb, Row, SqlExecutor, SqlValue } from "@entanglement/core";
import type { Attachment } from "@quanta/shared";
import {
  DEFAULT_QUANTA_SETTINGS,
  attachmentKindFromMime,
  importLegacySingularity,
  makeId,
  mergeLocalQuantaDump,
  openQuantaDb,
  type LegacyEntryRecord,
  type LegacyMigrationResult,
  type LegacyRawQuanta,
  type LegacySpaceRecord,
  type ProjectRecord,
  type QuantaAttachment,
  type QuantaAuthRecord,
  type QuantaBlobClient,
  type QuantaRecord,
  type QuantaRouteRecord,
  type QuantaRuntime,
  type QuantaSettings,
  type SectionRecord,
} from "@quanta/shared/quanta";

const AUTH_KEY = "quanta-server-auth";
const SETTINGS_KEY = "quanta-settings-v1";
const MIGRATION_PREFIX = "quanta-legacy-migration-v2:";
const BLOB_CACHE_DIR = `${FS.documentDirectory}quanta-blobs/`;

export interface MigrationSummary extends LegacyMigrationResult {
  databasesScanned: number;
  foundFiles: string[];
  errors: string[];
  migratedAt: number;
}

export const MOBILE_DEFAULT_SETTINGS: QuantaSettings = {
  ...DEFAULT_QUANTA_SETTINGS,
  drawerSide: "right",
};

let dbLifecycleQueue: Promise<void> = Promise.resolve();

function enqueueDbLifecycle<T>(work: () => Promise<T>): Promise<T> {
  const next = dbLifecycleQueue.catch(() => {}).then(work);
  dbLifecycleQueue = next.then(
    () => {},
    () => {},
  );
  return next;
}

function expoExecutor(database: SQLite.SQLiteDatabase): SqlExecutor {
  let queue: Promise<void> = Promise.resolve();
  let inTransaction = false;

  const serialize = <T,>(work: () => Promise<T>): Promise<T> => {
    const run = queue.catch(() => {}).then(work);
    queue = run.then(
      () => {},
      () => {},
    );
    return run;
  };

  const runSelect = (sql: string, args: readonly SqlValue[] = []) =>
    database.getAllAsync<Row>(
      sql,
      args.map((v) => (typeof v === "bigint" ? Number(v) : v)),
    );

  const runExecute = async (sql: string, args: readonly SqlValue[] = []) => {
    await database.runAsync(
      sql,
      args.map((v) => (typeof v === "bigint" ? Number(v) : v)),
    );
  };

  return {
    select(sql: string, args: readonly SqlValue[] = []) {
      if (inTransaction) return runSelect(sql, args);
      return serialize(() => runSelect(sql, args));
    },
    execute(sql: string, args: readonly SqlValue[] = []) {
      if (inTransaction) return runExecute(sql, args);
      return serialize(() => runExecute(sql, args));
    },
    transaction<T>(body: () => Promise<T>) {
      return serialize(async () => {
        await database.execAsync("BEGIN IMMEDIATE");
        inTransaction = true;
        try {
          const result = await body();
          await database.execAsync("COMMIT");
          return result;
        } catch (error) {
          try {
            await database.execAsync("ROLLBACK");
          } catch {
            /* Ignore secondary rollback error if SQLite already rolled back. */
          }
          throw error;
        } finally {
          inTransaction = false;
        }
      });
    },
    dataVersion() {
      const readVersion = async () => {
        const rows = await database.getAllAsync<{ data_version: number }>(
          "PRAGMA data_version",
        );
        return Number(rows[0]?.data_version ?? 0);
      };
      if (inTransaction) return readVersion();
      return serialize(readVersion);
    },
    close: () => serialize(() => database.closeAsync()),
  };
}

export async function loadMobileSettings(): Promise<QuantaSettings> {
  try {
    const raw = await AsyncStorage.getItem(SETTINGS_KEY);
    if (!raw) return { ...MOBILE_DEFAULT_SETTINGS };
    const parsed = JSON.parse(raw) as Partial<QuantaSettings>;
    const validIcon =
      parsed.appIcon === "quantum" ||
      parsed.appIcon === "faceted" ||
      parsed.appIcon === "refracted" ||
      parsed.appIcon === "core"
        ? parsed.appIcon
        : MOBILE_DEFAULT_SETTINGS.appIcon;
    return {
      drawerSide:
        parsed.drawerSide === "left" || parsed.drawerSide === "right"
          ? parsed.drawerSide
          : MOBILE_DEFAULT_SETTINGS.drawerSide,
      defaultSectionName:
        typeof parsed.defaultSectionName === "string" &&
        parsed.defaultSectionName.trim()
          ? parsed.defaultSectionName.trim()
          : MOBILE_DEFAULT_SETTINGS.defaultSectionName,
      includeSubprojectQuanta: Boolean(parsed.includeSubprojectQuanta),
      appIcon: validIcon,
    };
  } catch {
    return { ...MOBILE_DEFAULT_SETTINGS };
  }
}

export async function saveMobileSettings(settings: QuantaSettings): Promise<void> {
  await AsyncStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
}

export async function loadMobileAuth(): Promise<QuantaAuthRecord | null> {
  try {
    const raw = await SecureStore.getItemAsync(AUTH_KEY);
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

export async function saveMobileAuth(record: QuantaAuthRecord): Promise<void> {
  await SecureStore.setItemAsync(AUTH_KEY, JSON.stringify(record));
}

export async function clearMobileAuth(): Promise<void> {
  await SecureStore.deleteItemAsync(AUTH_KEY);
}

export async function resolveMobileDbName(
  auth: QuantaAuthRecord | null,
): Promise<string> {
  if (!auth) return "quanta-local.sqlite";
  const hash = await Crypto.digestStringAsync(
    Crypto.CryptoDigestAlgorithm.SHA256,
    `${auth.endpoint}:${auth.accountId}`,
  );
  return `quanta-${hash.slice(0, 24)}.sqlite`;
}

export async function loadMigrationSummary(
  targetDbName: string,
): Promise<MigrationSummary | null> {
  try {
    const raw = await AsyncStorage.getItem(MIGRATION_PREFIX + targetDbName);
    return raw ? (JSON.parse(raw) as MigrationSummary) : null;
  } catch {
    return null;
  }
}

export async function openMobileQuantaDb(options: {
  auth: QuantaAuthRecord | null;
  deviceLabel: string;
}): Promise<{ runtime: QuantaRuntime; dbName: string }> {
  return enqueueDbLifecycle(async () => {
    const dbName = await resolveMobileDbName(options.auth);
    const database = await SQLite.openDatabaseAsync(dbName, {
      useNewConnection: true,
    });
    try {
      await database.execAsync("PRAGMA busy_timeout = 5000;");
    } catch {
      /* Ignore pragma error on older SQLite builds. */
    }
    const rawRuntime = await openQuantaDb({
      executor: expoExecutor(database),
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
    const runtime: QuantaRuntime = {
      ...rawRuntime,
      dispose: () => enqueueDbLifecycle(() => rawRuntime.dispose()),
    };
    return { runtime, dbName };
  });
}

function base64ToBytes(b64: string): Uint8Array {
  const bin = atob(b64);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

function bytesToBase64(bytes: Uint8Array): string {
  let bin = "";
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export async function prepareMobileAttachments(
  files: readonly Attachment[],
  blobs: QuantaBlobClient | null,
): Promise<QuantaAttachment[]> {
  if (files.length === 0) return [];
  await FS.makeDirectoryAsync(BLOB_CACHE_DIR, { intermediates: true });
  const result: QuantaAttachment[] = [];

  for (const file of files) {
    if (!file.uri) continue;
    const b64 = await FS.readAsStringAsync(file.uri, {
      encoding: FS.EncodingType.Base64,
    });
    const rawBytes = base64ToBytes(b64);
    const bytes = new Uint8Array(new ArrayBuffer(rawBytes.byteLength));
    bytes.set(rawBytes);
    const digestBuf = await Crypto.digest(
      Crypto.CryptoDigestAlgorithm.SHA256,
      bytes,
    );
    const sha256 = Array.from(new Uint8Array(digestBuf), (b) =>
      b.toString(16).padStart(2, "0"),
    ).join("");
    const blobId = `blob-${sha256.slice(0, 32)}`;
    const cacheUri = `${BLOB_CACHE_DIR}${blobId}`;
    const info = await FS.getInfoAsync(cacheUri);
    if (!info.exists) {
      await FS.copyAsync({ from: file.uri, to: cacheUri });
    }

    if (blobs) {
      try {
        const exists = await blobs.exists(blobId);
        if (!exists) {
          await blobs.upload({
            blobId,
            bytes,
            mimeType: file.mimeType,
            sha256,
          });
        }
      } catch {
        /* Keep cached locally even if offline. */
      }
    }

    result.push({
      id: makeId("att"),
      blobId,
      name: file.name,
      mimeType: file.mimeType,
      size: bytes.byteLength,
      sha256,
      kind: attachmentKindFromMime(file.mimeType),
    });
  }
  return result;
}

export async function resolveMobileBlobUri(
  att: QuantaAttachment,
  blobs: QuantaBlobClient | null,
): Promise<string | null> {
  await FS.makeDirectoryAsync(BLOB_CACHE_DIR, { intermediates: true });
  const cacheUri = `${BLOB_CACHE_DIR}${att.blobId}`;
  const info = await FS.getInfoAsync(cacheUri);
  if (info.exists) return cacheUri;
  if (!blobs) return null;
  try {
    const bytes = await blobs.download(att.blobId);
    await FS.writeAsStringAsync(cacheUri, bytesToBase64(bytes), {
      encoding: FS.EncodingType.Base64,
    });
    return cacheUri;
  } catch {
    return null;
  }
}

export async function readMobileBlobBytes(
  blobId: string,
  blobs: QuantaBlobClient | null,
): Promise<Uint8Array | null> {
  await FS.makeDirectoryAsync(BLOB_CACHE_DIR, { intermediates: true });
  const cacheUri = `${BLOB_CACHE_DIR}${blobId}`;
  const info = await FS.getInfoAsync(cacheUri);
  if (info.exists) {
    const b64 = await FS.readAsStringAsync(cacheUri, {
      encoding: FS.EncodingType.Base64,
    });
    return base64ToBytes(b64);
  }
  if (!blobs) return null;
  try {
    const bytes = await blobs.download(blobId);
    await FS.writeAsStringAsync(cacheUri, bytesToBase64(bytes), {
      encoding: FS.EncodingType.Base64,
    });
    return bytes;
  } catch {
    return null;
  }
}

export async function writeMobileBlobBytes(
  blobId: string,
  bytes: Uint8Array,
): Promise<void> {
  await FS.makeDirectoryAsync(BLOB_CACHE_DIR, { intermediates: true });
  const cacheUri = `${BLOB_CACHE_DIR}${blobId}`;
  await FS.writeAsStringAsync(cacheUri, bytesToBase64(bytes), {
    encoding: FS.EncodingType.Base64,
  });
}

/**
 * Scans every Expo SQLite / Android database location read-only and idempotently imports:
 * 1) Legacy Singularity databases (`tunnel-singularity-*.sqlite` or any SQLite holding `c_singularity_*`)
 * 2) Pre-login local Quanta DB (`quanta-local.sqlite`) when upgrading into a synced server account DB.
 */
export async function migrateLegacyMobileSingularity(
  db: EntanglementDb,
  targetDbName: string,
  defaultSectionName: string,
  force = false,
): Promise<MigrationSummary | null> {
  if (!force) {
    const existing = await loadMigrationSummary(targetDbName);
    if (existing) return existing;
  }

  const errors: string[] = [];
  const candidates: Array<{ name: string; directory?: string }> = [];
  const seenKey = new Set<string>();
  const addCandidate = (name: string, directory?: string) => {
    if (
      !name ||
      name === targetDbName ||
      name.endsWith("-wal") ||
      name.endsWith("-shm") ||
      name.endsWith("-journal")
    ) {
      return;
    }
    const key = `${directory ?? ""}::${name}`;
    if (!seenKey.has(key)) {
      seenKey.add(key);
      candidates.push({ name, directory });
    }
  };

  // 1. Check legacy Cloudflare Singularity SecureStore record for hashed account DB name.
  try {
    const legacyAuthRaw = await SecureStore.getItemAsync("tunnel-singularity-auth");
    if (legacyAuthRaw) {
      const parsed = JSON.parse(legacyAuthRaw) as { accountId?: string };
      if (parsed.accountId) {
        const hash = await Crypto.digestStringAsync(
          Crypto.CryptoDigestAlgorithm.SHA256,
          parsed.accountId,
        );
        addCandidate(`tunnel-singularity-${hash}.sqlite`);
      }
    }
  } catch (e) {
    errors.push(`securestore: ${e instanceof Error ? e.message : String(e)}`);
  }

  // 2. Always check pre-login local Quanta DB when opening a synced server DB.
  if (targetDbName !== "quanta-local.sqlite") {
    addCandidate("quanta-local.sqlite");
  }

  // 3. Scan all candidate SQLite directories on Android/Expo.
  const candidateDirs = new Set<string>();
  const defaultDir =
    typeof SQLite.defaultDatabaseDirectory === "string"
      ? SQLite.defaultDatabaseDirectory.replace(/\/+$/, "")
      : "";
  if (defaultDir) candidateDirs.add(defaultDir);
  if (FS.documentDirectory) {
    const doc = FS.documentDirectory.replace(/^file:\/\//, "").replace(/\/+$/, "");
    candidateDirs.add(`${doc}/SQLite`);
    const appRoot = doc.replace(/\/files$/, "");
    if (appRoot && appRoot !== doc) {
      candidateDirs.add(`${appRoot}/databases`);
    }
  }

  const foundFiles: string[] = [];
  for (const dir of candidateDirs) {
    try {
      const uri = dir.startsWith("file://") ? dir : `file://${dir}`;
      const info = await FS.getInfoAsync(uri);
      if (!info.exists) continue;
      const entries = await FS.readDirectoryAsync(uri);
      for (const entry of entries) {
        if (
          entry.endsWith(".sqlite") ||
          entry.endsWith(".db") ||
          entry.includes("singularity")
        ) {
          if (
            entry.endsWith("-wal") ||
            entry.endsWith("-shm") ||
            entry.endsWith("-journal")
          ) {
            continue;
          }
          foundFiles.push(`${dir}/${entry}`);
          addCandidate(entry, dir);
        }
      }
    } catch (e) {
      errors.push(`scan(${dir}): ${e instanceof Error ? e.message : String(e)}`);
    }
  }

  let projectsImported = 0;
  let quantaImported = 0;
  let skippedExisting = 0;
  let databasesScanned = 0;

  for (const cand of candidates) {
    let legacyDb: SQLite.SQLiteDatabase | null = null;
    try {
      // Only open files that already exist on disk so we never create empty placeholder files.
      const checkDir = cand.directory ?? defaultDir;
      if (checkDir) {
        const fileUri = `file://${checkDir.replace(/\/+$/, "")}/${cand.name}`;
        const fileInfo = await FS.getInfoAsync(fileUri);
        if (!fileInfo.exists) continue;
      }
      legacyDb = await SQLite.openDatabaseAsync(
        cand.name,
        { useNewConnection: true },
        cand.directory,
      );
      const tables = await legacyDb.getAllAsync<{ name: string }>(
        "SELECT name FROM sqlite_master WHERE type='table'",
      );
      const tableSet = new Set(tables.map((t) => t.name));

      const readDocs = async <T,>(table: string): Promise<T[]> => {
        if (!tableSet.has(table)) return [];
        const rows = await legacyDb!.getAllAsync<{ doc: string }>(
          `SELECT doc FROM "${table}"`,
        );
        const docs: T[] = [];
        for (const r of rows) {
          try {
            docs.push(JSON.parse(r.doc) as T);
          } catch {
            /* Skip malformed doc. */
          }
        }
        return docs;
      };

      const hasLegacySingularity =
        tableSet.has("c_singularity_quanta") ||
        tableSet.has("c_singularity_spaces") ||
        tableSet.has("c_singularity_entries");
      const hasLocalQuanta =
        tableSet.has("c_quanta_projects") || tableSet.has("c_quanta_items");

      if (!hasLegacySingularity && !hasLocalQuanta) continue;
      databasesScanned++;

      if (hasLegacySingularity) {
        const raw = await readDocs<LegacyRawQuanta>("c_singularity_quanta");
        const spaces = await readDocs<LegacySpaceRecord>("c_singularity_spaces");
        const entries = await readDocs<LegacyEntryRecord>("c_singularity_entries");
        const res = await importLegacySingularity(
          db,
          { raw, spaces, entries },
          defaultSectionName,
        );
        projectsImported += res.projectsImported;
        quantaImported += res.quantaImported;
        skippedExisting += res.skippedExisting;
      }

      if (hasLocalQuanta && cand.name !== targetDbName) {
        const res = await mergeLocalQuantaDump(db, {
          projects: await readDocs<ProjectRecord>("c_quanta_projects"),
          sections: await readDocs<SectionRecord>("c_quanta_sections"),
          items: await readDocs<QuantaRecord>("c_quanta_items"),
          routes: await readDocs<QuantaRouteRecord>("c_quanta_routes"),
        });
        projectsImported += res.projectsImported;
        quantaImported += res.quantaImported;
        skippedExisting += res.skippedExisting;
      }
    } catch (e) {
      errors.push(`${cand.name}: ${e instanceof Error ? e.message : String(e)}`);
    } finally {
      if (legacyDb) await legacyDb.closeAsync().catch(() => {});
    }
  }

  const summary: MigrationSummary = {
    projectsImported,
    quantaImported,
    skippedExisting,
    databasesScanned,
    foundFiles,
    errors,
    migratedAt: Date.now(),
  };
  console.log("[QuantaMigration]", JSON.stringify(summary));
  await AsyncStorage.setItem(
    MIGRATION_PREFIX + targetDbName,
    JSON.stringify(summary),
  );
  return summary;
}
