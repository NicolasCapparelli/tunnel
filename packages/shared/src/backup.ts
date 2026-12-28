import type { EntanglementDb } from "@entanglement/core";
import {
  DEFAULT_QUANTA_SETTINGS,
  buildProjectTree,
  isQuantaExpired,
  quantaItems,
  quantaProjects,
  quantaRoutes,
  quantaSections,
  quantaSidebarGroups,
  type ProjectRecord,
  type QuantaRecord,
  type QuantaRouteRecord,
  type QuantaSettings,
  type SectionRecord,
  type SidebarGroupRecord,
} from "./quanta";
import { defaultTheme, restoreTheme, type ThemePreferences } from "./theme";

// --- Pure-TS UTF-8 & Base64 helpers (zero external deps, WKWebView/Hermes/Node safe) ---

const textEncoder =
  typeof TextEncoder === "function" ? new TextEncoder() : null;
const textDecoder =
  typeof TextDecoder === "function" ? new TextDecoder("utf-8") : null;

function utf8Encode(str: string): Uint8Array {
  if (textEncoder) return textEncoder.encode(str);
  const out: number[] = [];
  for (let i = 0; i < str.length; i++) {
    let code = str.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff && i + 1 < str.length) {
      const next = str.charCodeAt(i + 1);
      if (next >= 0xdc00 && next <= 0xdfff) {
        code = ((code - 0xd800) << 10) + (next - 0xdc00) + 0x10000;
        i++;
      }
    }
    if (code < 0x80) {
      out.push(code);
    } else if (code < 0x800) {
      out.push(0xc0 | (code >> 6), 0x80 | (code & 0x3f));
    } else if (code < 0x10000) {
      out.push(
        0xe0 | (code >> 12),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    } else {
      out.push(
        0xf0 | (code >> 18),
        0x80 | ((code >> 12) & 0x3f),
        0x80 | ((code >> 6) & 0x3f),
        0x80 | (code & 0x3f),
      );
    }
  }
  return new Uint8Array(out);
}

function utf8Decode(bytes: Uint8Array): string {
  if (textDecoder) return textDecoder.decode(bytes);
  let out = "";
  let i = 0;
  while (i < bytes.length) {
    const b0 = bytes[i++];
    if (b0 < 0x80) {
      out += String.fromCharCode(b0);
    } else if ((b0 & 0xe0) === 0xc0 && i < bytes.length) {
      const b1 = bytes[i++];
      out += String.fromCharCode(((b0 & 0x1f) << 6) | (b1 & 0x3f));
    } else if ((b0 & 0xf0) === 0xe0 && i + 1 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      out += String.fromCharCode(
        ((b0 & 0x0f) << 12) | ((b1 & 0x3f) << 6) | (b2 & 0x3f),
      );
    } else if ((b0 & 0xf8) === 0xf0 && i + 2 < bytes.length) {
      const b1 = bytes[i++];
      const b2 = bytes[i++];
      const b3 = bytes[i++];
      let cp =
        ((b0 & 0x07) << 18) |
        ((b1 & 0x3f) << 12) |
        ((b2 & 0x3f) << 6) |
        (b3 & 0x3f);
      cp -= 0x10000;
      out += String.fromCharCode(0xd800 + (cp >> 10), 0xdc00 + (cp & 0x3ff));
    }
  }
  return out;
}

const BASE64_ALPHABET =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/";
const BASE64_LOOKUP = new Uint8Array(128).fill(255);
for (let i = 0; i < BASE64_ALPHABET.length; i++) {
  BASE64_LOOKUP[BASE64_ALPHABET.charCodeAt(i)] = i;
}

export function bytesToBase64(bytes: Uint8Array): string {
  const len = bytes.length;
  if (len === 0) return "";
  const chunks: string[] = [];
  const step = 3 * 4096;
  for (let offset = 0; offset < len; offset += step) {
    const end = Math.min(len, offset + step);
    let part = "";
    for (let i = offset; i < end; i += 3) {
      const b0 = bytes[i];
      const has1 = i + 1 < end;
      const has2 = i + 2 < end;
      const b1 = has1 ? bytes[i + 1] : 0;
      const b2 = has2 ? bytes[i + 2] : 0;
      const triple = (b0 << 16) | (b1 << 8) | b2;
      part +=
        BASE64_ALPHABET[(triple >> 18) & 0x3f] +
        BASE64_ALPHABET[(triple >> 12) & 0x3f] +
        (has1 ? BASE64_ALPHABET[(triple >> 6) & 0x3f] : "=") +
        (has2 ? BASE64_ALPHABET[triple & 0x3f] : "=");
    }
    chunks.push(part);
  }
  return chunks.join("");
}

export function base64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, "");
  if (clean.length === 0) return new Uint8Array(0);
  if (clean.length % 4 !== 0) {
    throw new Error("Invalid base64 data length.");
  }
  const pad = clean.endsWith("==") ? 2 : clean.endsWith("=") ? 1 : 0;
  const outLen = (clean.length / 4) * 3 - pad;
  const out = new Uint8Array(outLen);
  let outIdx = 0;
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = clean.charCodeAt(i);
    const c1 = clean.charCodeAt(i + 1);
    const c2 = clean.charCodeAt(i + 2);
    const c3 = clean.charCodeAt(i + 3);
    const v0 = c0 < 128 ? BASE64_LOOKUP[c0] : 255;
    const v1 = c1 < 128 ? BASE64_LOOKUP[c1] : 255;
    const v2 = c2 === 61 ? 0 : c2 < 128 ? BASE64_LOOKUP[c2] : 255;
    const v3 = c3 === 61 ? 0 : c3 < 128 ? BASE64_LOOKUP[c3] : 255;
    if (v0 === 255 || v1 === 255 || v2 === 255 || v3 === 255) {
      throw new Error("Invalid base64 character.");
    }
    const triple = (v0 << 18) | (v1 << 12) | (v2 << 6) | v3;
    if (outIdx < outLen) out[outIdx++] = (triple >> 16) & 0xff;
    if (outIdx < outLen) out[outIdx++] = (triple >> 8) & 0xff;
    if (outIdx < outLen) out[outIdx++] = triple & 0xff;
  }
  return out;
}

// --- Pure-TS IEEE CRC32 & Store (method 0) ZIP Writer / Reader ---

const CRC32_TABLE = new Uint32Array(256);
for (let i = 0; i < 256; i++) {
  let c = i;
  for (let k = 0; k < 8; k++) {
    c = (c & 1) !== 0 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  CRC32_TABLE[i] = c >>> 0;
}

export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let i = 0; i < bytes.length; i++) {
    crc = CRC32_TABLE[(crc ^ bytes[i]) & 0xff] ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

export interface ZipEntry {
  name: string;
  data: Uint8Array;
  modifiedAt?: Date;
}

const ZIP_LOCAL_HEADER_SIG = 0x04034b50;
const ZIP_CENTRAL_HEADER_SIG = 0x02014b50;
const ZIP_EOCD_SIG = 0x06054b50;
const ZIP_UTF8_FLAG = 0x0800;

function toDosTimeDate(date: Date): { dosTime: number; dosDate: number } {
  const year = Math.max(1980, Math.min(2107, date.getUTCFullYear()));
  const month = date.getUTCMonth() + 1;
  const day = date.getUTCDate();
  const hours = date.getUTCHours();
  const minutes = date.getUTCMinutes();
  const seconds = Math.floor(date.getUTCSeconds() / 2);
  const dosTime = (hours << 11) | (minutes << 5) | seconds;
  const dosDate = ((year - 1980) << 9) | (month << 5) | day;
  return { dosTime, dosDate };
}

/**
 * Pure-TS ZIP archive writer using Store (method 0) with valid IEEE CRC32,
 * UTF-8 filenames, local headers, central directory, and EOCD.
 */
export function createZipArchive(entries: readonly ZipEntry[]): Uint8Array {
  const prepared = entries.map((entry) => {
    const normalizedName = entry.name.replace(/^\/+/, "").replace(/\\/g, "/");
    const nameBytes = utf8Encode(normalizedName);
    const data = entry.data;
    const checksum = crc32(data);
    const { dosTime, dosDate } = toDosTimeDate(entry.modifiedAt ?? new Date());
    return { nameBytes, data, checksum, dosTime, dosDate, localOffset: 0 };
  });

  let localTotal = 0;
  let centralTotal = 0;
  for (const item of prepared) {
    item.localOffset = localTotal;
    localTotal += 30 + item.nameBytes.length + item.data.length;
    centralTotal += 46 + item.nameBytes.length;
  }
  const totalSize = localTotal + centralTotal + 22;
  const out = new Uint8Array(totalSize);
  const view = new DataView(out.buffer, out.byteOffset, out.byteLength);

  let offset = 0;
  for (const item of prepared) {
    view.setUint32(offset, ZIP_LOCAL_HEADER_SIG, true);
    view.setUint16(offset + 4, 20, true); // version needed to extract (2.0)
    view.setUint16(offset + 6, ZIP_UTF8_FLAG, true);
    view.setUint16(offset + 8, 0, true); // compression method: store (0)
    view.setUint16(offset + 10, item.dosTime, true);
    view.setUint16(offset + 12, item.dosDate, true);
    view.setUint32(offset + 14, item.checksum, true);
    view.setUint32(offset + 18, item.data.length, true);
    view.setUint32(offset + 22, item.data.length, true);
    view.setUint16(offset + 26, item.nameBytes.length, true);
    view.setUint16(offset + 28, 0, true); // extra field length
    offset += 30;
    out.set(item.nameBytes, offset);
    offset += item.nameBytes.length;
    out.set(item.data, offset);
    offset += item.data.length;
  }

  const centralStart = offset;
  for (const item of prepared) {
    view.setUint32(offset, ZIP_CENTRAL_HEADER_SIG, true);
    view.setUint16(offset + 4, 20, true); // version made by
    view.setUint16(offset + 6, 20, true); // version needed
    view.setUint16(offset + 8, ZIP_UTF8_FLAG, true);
    view.setUint16(offset + 10, 0, true); // method: store
    view.setUint16(offset + 12, item.dosTime, true);
    view.setUint16(offset + 14, item.dosDate, true);
    view.setUint32(offset + 16, item.checksum, true);
    view.setUint32(offset + 20, item.data.length, true);
    view.setUint32(offset + 24, item.data.length, true);
    view.setUint16(offset + 28, item.nameBytes.length, true);
    view.setUint16(offset + 30, 0, true); // extra length
    view.setUint16(offset + 32, 0, true); // comment length
    view.setUint16(offset + 34, 0, true); // disk number start
    view.setUint16(offset + 36, 0, true); // internal attrs
    view.setUint32(offset + 38, 0, true); // external attrs
    view.setUint32(offset + 42, item.localOffset, true);
    offset += 46;
    out.set(item.nameBytes, offset);
    offset += item.nameBytes.length;
  }

  view.setUint32(offset, ZIP_EOCD_SIG, true);
  view.setUint16(offset + 4, 0, true); // disk number
  view.setUint16(offset + 6, 0, true); // start disk
  view.setUint16(offset + 8, prepared.length, true);
  view.setUint16(offset + 10, prepared.length, true);
  view.setUint32(offset + 12, centralTotal, true);
  view.setUint32(offset + 16, centralStart, true);
  view.setUint16(offset + 20, 0, true); // comment length

  return out;
}

/**
 * Pure-TS ZIP archive reader supporting Store (method 0) archives with CRC32
 * verification and UTF-8 filenames.
 */
export function readZipArchive(bytes: Uint8Array): Map<string, Uint8Array> {
  if (bytes.length < 22) {
    throw new Error("Invalid ZIP archive: file is too small.");
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);

  // Locate End of Central Directory record scanning backwards.
  const minOffset = Math.max(0, bytes.length - 22 - 65535);
  let eocdOffset = -1;
  for (let i = bytes.length - 22; i >= minOffset; i--) {
    if (view.getUint32(i, true) === ZIP_EOCD_SIG) {
      const commentLen = view.getUint16(i + 20, true);
      if (i + 22 + commentLen === bytes.length) {
        eocdOffset = i;
        break;
      }
    }
  }
  if (eocdOffset < 0) {
    throw new Error("Invalid ZIP archive: end of central directory not found.");
  }

  const entryCount = view.getUint16(eocdOffset + 10, true);
  const centralSize = view.getUint32(eocdOffset + 12, true);
  const centralOffset = view.getUint32(eocdOffset + 16, true);
  if (centralOffset + centralSize > bytes.length) {
    throw new Error("Invalid ZIP archive: central directory is truncated.");
  }

  const result = new Map<string, Uint8Array>();
  let cursor = centralOffset;

  for (let i = 0; i < entryCount; i++) {
    if (cursor + 46 > bytes.length) {
      throw new Error("Invalid ZIP archive: truncated central directory entry.");
    }
    if (view.getUint32(cursor, true) !== ZIP_CENTRAL_HEADER_SIG) {
      throw new Error("Invalid ZIP archive: bad central directory signature.");
    }
    const method = view.getUint16(cursor + 10, true);
    if (method !== 0) {
      throw new Error(
        `Unsupported ZIP compression method (${method}); expected store (0).`,
      );
    }
    const expectedCrc = view.getUint32(cursor + 16, true);
    const compressedSize = view.getUint32(cursor + 20, true);
    const uncompressedSize = view.getUint32(cursor + 24, true);
    const nameLen = view.getUint16(cursor + 28, true);
    const extraLen = view.getUint16(cursor + 30, true);
    const commentLen = view.getUint16(cursor + 32, true);
    const localOffset = view.getUint32(cursor + 42, true);

    if (compressedSize !== uncompressedSize) {
      throw new Error("Invalid ZIP archive: store entry size mismatch.");
    }
    if (cursor + 46 + nameLen > bytes.length) {
      throw new Error("Invalid ZIP archive: filename exceeds archive bounds.");
    }
    const name = utf8Decode(bytes.subarray(cursor + 46, cursor + 46 + nameLen));
    cursor += 46 + nameLen + extraLen + commentLen;

    if (localOffset + 30 > bytes.length) {
      throw new Error(`Invalid ZIP archive: local header out of bounds for ${name}.`);
    }
    if (view.getUint32(localOffset, true) !== ZIP_LOCAL_HEADER_SIG) {
      throw new Error(`Invalid ZIP archive: bad local header signature for ${name}.`);
    }
    const localNameLen = view.getUint16(localOffset + 26, true);
    const localExtraLen = view.getUint16(localOffset + 28, true);
    const dataStart = localOffset + 30 + localNameLen + localExtraLen;
    const dataEnd = dataStart + compressedSize;
    if (dataEnd > bytes.length) {
      throw new Error(`Invalid ZIP archive: entry data truncated for ${name}.`);
    }

    const data = bytes.slice(dataStart, dataEnd);
    const actualCrc = crc32(data);
    if (actualCrc !== expectedCrc) {
      throw new Error(`Invalid ZIP archive: CRC32 mismatch for ${name}.`);
    }
    result.set(name, data);
  }

  return result;
}

// --- Full Quanta Backup Types ---

export const DEFAULT_BACKUP_ZIP_THRESHOLD_BYTES = 4 * 1024 * 1024;

export interface QuantaTunnelPrefs {
  deviceName?: string;
  autoCopy?: boolean;
  notifications?: boolean;
  startup?: boolean;
  approvedPaths?: Array<{ alias: string; path: string }>;
}

export interface QuantaBackupBlobEntry {
  blobId: string;
  name: string;
  mimeType: string;
  size: number;
  sha256: string;
  encoding: "inline-base64" | "zip-entry";
  dataBase64?: string;
  zipPath?: string;
}

export interface QuantaBackupCollections {
  projects: ProjectRecord[];
  sidebarGroups: SidebarGroupRecord[];
  sections: SectionRecord[];
  items: QuantaRecord[];
  routes: QuantaRouteRecord[];
}

export interface QuantaFullBackupData {
  format: "quanta-full-backup";
  version: 1;
  exportedAt: number;
  appVersion: string;
  collections: QuantaBackupCollections;
  settings: QuantaSettings;
  theme: ThemePreferences;
  tunnelPrefs: QuantaTunnelPrefs;
  blobsIndex: QuantaBackupBlobEntry[];
}

export interface ExportFullBackupOptions {
  db?: EntanglementDb;
  collections?: Partial<QuantaBackupCollections>;
  settings?: Partial<QuantaSettings>;
  theme?: Partial<ThemePreferences>;
  tunnelPrefs?: QuantaTunnelPrefs;
  appVersion?: string;
  exportedAt?: number;
  readBlob?: (blobId: string) => Promise<Uint8Array | null>;
  zipThresholdBytes?: number;
  forceZip?: boolean;
}

export interface ExportedBackupResult {
  bytes: Uint8Array;
  filename: string;
  mimeType: "application/json" | "application/zip";
  format: "json" | "zip";
  backup: QuantaFullBackupData;
  stats: {
    projects: number;
    sidebarGroups: number;
    sections: number;
    items: number;
    routes: number;
    blobs: number;
    totalBlobBytes: number;
  };
}

export interface ParsedFullBackup {
  backup: QuantaFullBackupData;
  blobs: Map<string, Uint8Array>;
}

export interface ImportFullBackupOptions {
  db: EntanglementDb;
  bytes?: Uint8Array;
  parsed?: ParsedFullBackup;
  mode?: "replace" | "merge";
  writeBlob?: (
    blobId: string,
    bytes: Uint8Array,
    meta: { name: string; mimeType: string; size: number; sha256: string },
  ) => Promise<void>;
}

export interface ImportFullBackupResult {
  settings: QuantaSettings;
  theme: ThemePreferences;
  tunnelPrefs: QuantaTunnelPrefs;
  stats: {
    projects: number;
    sidebarGroups: number;
    sections: number;
    items: number;
    routes: number;
    blobs: number;
  };
}

function sanitizeZipBlobId(blobId: string): string {
  return blobId.replace(/[^a-zA-Z0-9._-]/g, "_");
}

function formatDateStamp(ts: number): string {
  const d = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, "0");
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}-${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}`;
}

function normalizeSettings(raw?: Partial<QuantaSettings> | null): QuantaSettings {
  return {
    drawerSide: raw?.drawerSide === "right" ? "right" : DEFAULT_QUANTA_SETTINGS.drawerSide,
    defaultSectionName:
      typeof raw?.defaultSectionName === "string" && raw.defaultSectionName.trim()
        ? raw.defaultSectionName.trim()
        : DEFAULT_QUANTA_SETTINGS.defaultSectionName,
    includeSubprojectQuanta: Boolean(raw?.includeSubprojectQuanta),
    appIcon:
      raw?.appIcon === "faceted" ||
      raw?.appIcon === "refracted" ||
      raw?.appIcon === "core" ||
      raw?.appIcon === "quantum"
        ? raw.appIcon
        : DEFAULT_QUANTA_SETTINGS.appIcon,
  };
}

function normalizeTunnelPrefs(raw?: QuantaTunnelPrefs | null): QuantaTunnelPrefs {
  if (!raw || typeof raw !== "object") return {};
  return {
    ...(typeof raw.deviceName === "string" ? { deviceName: raw.deviceName } : {}),
    ...(typeof raw.autoCopy === "boolean" ? { autoCopy: raw.autoCopy } : {}),
    ...(typeof raw.notifications === "boolean"
      ? { notifications: raw.notifications }
      : {}),
    ...(typeof raw.startup === "boolean" ? { startup: raw.startup } : {}),
    ...(Array.isArray(raw.approvedPaths)
      ? {
          approvedPaths: raw.approvedPaths
            .filter(
              (p): p is { alias: string; path: string } =>
                !!p &&
                typeof p === "object" &&
                typeof p.alias === "string" &&
                typeof p.path === "string",
            )
            .map((p) => ({ alias: p.alias, path: p.path })),
        }
      : {}),
  };
}

/**
 * Exports all Quanta collections, settings, theme, tunnel preferences, and
 * attachment blobs as either a single `.quanta-backup.json` or multi-file
 * `.quanta-backup.zip` archive.
 */
export async function exportFullQuantaBackup(
  options: ExportFullBackupOptions,
): Promise<ExportedBackupResult> {
  const exportedAt = options.exportedAt ?? Date.now();
  const appVersion = options.appVersion ?? "0.2.0";
  const zipThresholdBytes =
    options.zipThresholdBytes ?? DEFAULT_BACKUP_ZIP_THRESHOLD_BYTES;

  let collections: QuantaBackupCollections;
  if (options.db) {
    const [projects, sidebarGroups, sections, items, routes] = await Promise.all([
      options.db.query(quantaProjects).get(),
      options.db.query(quantaSidebarGroups).get(),
      options.db.query(quantaSections).get(),
      options.db.query(quantaItems).get(),
      options.db.query(quantaRoutes).get(),
    ]);
    collections = { projects, sidebarGroups, sections, items, routes };
  } else {
    collections = {
      projects: [...(options.collections?.projects ?? [])],
      sidebarGroups: [...(options.collections?.sidebarGroups ?? [])],
      sections: [...(options.collections?.sections ?? [])],
      items: [...(options.collections?.items ?? [])],
      routes: [...(options.collections?.routes ?? [])],
    };
  }

  const settings = normalizeSettings(options.settings);
  const theme = restoreTheme(options.theme ?? defaultTheme);
  const tunnelPrefs = normalizeTunnelPrefs(options.tunnelPrefs);

  // Collect unique attachment blobs across all quanta
  const uniqueBlobs = new Map<
    string,
    {
      blobId: string;
      name: string;
      mimeType: string;
      size: number;
      sha256: string;
      bytes: Uint8Array;
    }
  >();
  let totalBlobBytes = 0;

  if (options.readBlob) {
    for (const item of collections.items) {
      for (const att of item.attachments ?? []) {
        if (!att?.blobId || uniqueBlobs.has(att.blobId)) continue;
        const data = await options.readBlob(att.blobId);
        if (!data) continue;
        uniqueBlobs.set(att.blobId, {
          blobId: att.blobId,
          name: att.name,
          mimeType: att.mimeType,
          size: data.byteLength,
          sha256: att.sha256,
          bytes: data,
        });
        totalBlobBytes += data.byteLength;
      }
    }
  }

  const stamp = formatDateStamp(exportedAt);
  const metadataJson = JSON.stringify({
    format: "quanta-full-backup",
    version: 1,
    exportedAt,
    appVersion,
    collections,
    settings,
    theme,
    tunnelPrefs,
  });
  const estimatedInlineSize =
    utf8Encode(metadataJson).byteLength + Math.ceil((totalBlobBytes * 4) / 3) + uniqueBlobs.size * 200;

  const useZip =
    options.forceZip === true || estimatedInlineSize >= zipThresholdBytes;

  const stats = {
    projects: collections.projects.length,
    sidebarGroups: collections.sidebarGroups.length,
    sections: collections.sections.length,
    items: collections.items.length,
    routes: collections.routes.length,
    blobs: uniqueBlobs.size,
    totalBlobBytes,
  };

  if (useZip) {
    const blobsIndex: QuantaBackupBlobEntry[] = [];
    const zipEntries: ZipEntry[] = [];
    const modifiedAt = new Date(exportedAt);

    for (const blob of uniqueBlobs.values()) {
      const zipPath = `blobs/${sanitizeZipBlobId(blob.blobId)}.bin`;
      blobsIndex.push({
        blobId: blob.blobId,
        name: blob.name,
        mimeType: blob.mimeType,
        size: blob.size,
        sha256: blob.sha256,
        encoding: "zip-entry",
        zipPath,
      });
      zipEntries.push({ name: zipPath, data: blob.bytes, modifiedAt });
    }

    const backup: QuantaFullBackupData = {
      format: "quanta-full-backup",
      version: 1,
      exportedAt,
      appVersion,
      collections,
      settings,
      theme,
      tunnelPrefs,
      blobsIndex,
    };

    const manifest = {
      format: backup.format,
      version: backup.version,
      exportedAt: backup.exportedAt,
      appVersion: backup.appVersion,
      blobsIndex,
      counts: stats,
    };

    const orderedEntries: ZipEntry[] = [
      {
        name: "manifest.json",
        data: utf8Encode(JSON.stringify(manifest, null, 2)),
        modifiedAt,
      },
      {
        name: "data/projects.json",
        data: utf8Encode(JSON.stringify(collections.projects, null, 2)),
        modifiedAt,
      },
      {
        name: "data/sidebar_groups.json",
        data: utf8Encode(JSON.stringify(collections.sidebarGroups, null, 2)),
        modifiedAt,
      },
      {
        name: "data/sections.json",
        data: utf8Encode(JSON.stringify(collections.sections, null, 2)),
        modifiedAt,
      },
      {
        name: "data/quanta.json",
        data: utf8Encode(JSON.stringify(collections.items, null, 2)),
        modifiedAt,
      },
      {
        name: "data/routes.json",
        data: utf8Encode(JSON.stringify(collections.routes, null, 2)),
        modifiedAt,
      },
      {
        name: "settings.json",
        data: utf8Encode(
          JSON.stringify({ settings, theme, tunnelPrefs }, null, 2),
        ),
        modifiedAt,
      },
      ...zipEntries,
    ];

    const bytes = createZipArchive(orderedEntries);
    return {
      bytes,
      filename: `quanta-backup-${stamp}.quanta-backup.zip`,
      mimeType: "application/zip",
      format: "zip",
      backup,
      stats,
    };
  }

  const blobsIndex: QuantaBackupBlobEntry[] = [];
  for (const blob of uniqueBlobs.values()) {
    blobsIndex.push({
      blobId: blob.blobId,
      name: blob.name,
      mimeType: blob.mimeType,
      size: blob.size,
      sha256: blob.sha256,
      encoding: "inline-base64",
      dataBase64: bytesToBase64(blob.bytes),
    });
  }

  const backup: QuantaFullBackupData = {
    format: "quanta-full-backup",
    version: 1,
    exportedAt,
    appVersion,
    collections,
    settings,
    theme,
    tunnelPrefs,
    blobsIndex,
  };

  const bytes = utf8Encode(JSON.stringify(backup, null, 2));
  return {
    bytes,
    filename: `quanta-backup-${stamp}.quanta-backup.json`,
    mimeType: "application/json",
    format: "json",
    backup,
    stats,
  };
}

function isZipMagic(bytes: Uint8Array): boolean {
  return (
    bytes.length >= 4 &&
    bytes[0] === 0x50 &&
    bytes[1] === 0x4b &&
    bytes[2] === 0x03 &&
    bytes[3] === 0x04
  );
}

/**
 * Auto-detects `.quanta-backup.zip` vs `.quanta-backup.json`, validates format
 * and version, and extracts both structured backup data and raw binary blobs.
 */
export function parseFullQuantaBackup(bytes: Uint8Array): ParsedFullBackup {
  if (!(bytes instanceof Uint8Array) || bytes.byteLength === 0) {
    throw new Error("Backup file is empty.");
  }

  if (isZipMagic(bytes)) {
    const entries = readZipArchive(bytes);
    const readJsonEntry = <T>(name: string, required = true): T => {
      const raw = entries.get(name);
      if (!raw) {
        if (required) throw new Error(`Backup archive is missing ${name}.`);
        return undefined as T;
      }
      return JSON.parse(utf8Decode(raw)) as T;
    };

    const manifest = readJsonEntry<{
      format?: string;
      version?: number;
      exportedAt?: number;
      appVersion?: string;
      blobsIndex?: QuantaBackupBlobEntry[];
    }>("manifest.json", true);

    if (manifest?.format !== "quanta-full-backup" || manifest?.version !== 1) {
      throw new Error("Unsupported or invalid Quanta backup archive.");
    }

    const projects = readJsonEntry<ProjectRecord[]>("data/projects.json", true);
    const sidebarGroups =
      readJsonEntry<SidebarGroupRecord[]>("data/sidebar_groups.json", false) ?? [];
    const sections = readJsonEntry<SectionRecord[]>("data/sections.json", true);
    const items = readJsonEntry<QuantaRecord[]>("data/quanta.json", true);
    const routes = readJsonEntry<QuantaRouteRecord[]>("data/routes.json", true);
    const settingsBundle =
      readJsonEntry<{
        settings?: Partial<QuantaSettings>;
        theme?: Partial<ThemePreferences>;
        tunnelPrefs?: QuantaTunnelPrefs;
      }>("settings.json", false) ?? {};

    const blobsIndex = Array.isArray(manifest.blobsIndex)
      ? manifest.blobsIndex
      : [];
    const blobs = new Map<string, Uint8Array>();

    for (const entry of blobsIndex) {
      if (!entry?.blobId) continue;
      if (entry.encoding === "inline-base64" && typeof entry.dataBase64 === "string") {
        blobs.set(entry.blobId, base64ToBytes(entry.dataBase64));
      } else {
        const zipPath =
          entry.zipPath ?? `blobs/${sanitizeZipBlobId(entry.blobId)}.bin`;
        const data = entries.get(zipPath);
        if (data) blobs.set(entry.blobId, data);
      }
    }

    const backup: QuantaFullBackupData = {
      format: "quanta-full-backup",
      version: 1,
      exportedAt: Number(manifest.exportedAt ?? Date.now()),
      appVersion: String(manifest.appVersion ?? "0.2.0"),
      collections: {
        projects: Array.isArray(projects) ? projects : [],
        sidebarGroups: Array.isArray(sidebarGroups) ? sidebarGroups : [],
        sections: Array.isArray(sections) ? sections : [],
        items: Array.isArray(items) ? items : [],
        routes: Array.isArray(routes) ? routes : [],
      },
      settings: normalizeSettings(settingsBundle.settings),
      theme: restoreTheme(settingsBundle.theme ?? defaultTheme),
      tunnelPrefs: normalizeTunnelPrefs(settingsBundle.tunnelPrefs),
      blobsIndex,
    };

    return { backup, blobs };
  }

  let parsed: Partial<QuantaFullBackupData>;
  try {
    parsed = JSON.parse(utf8Decode(bytes)) as Partial<QuantaFullBackupData>;
  } catch {
    throw new Error("Invalid Quanta backup file: could not parse JSON.");
  }
  if (
    !parsed ||
    parsed.format !== "quanta-full-backup" ||
    parsed.version !== 1 ||
    !parsed.collections ||
    typeof parsed.collections !== "object"
  ) {
    throw new Error("Unsupported or invalid Quanta backup format.");
  }

  const blobsIndex = Array.isArray(parsed.blobsIndex) ? parsed.blobsIndex : [];
  const blobs = new Map<string, Uint8Array>();
  for (const entry of blobsIndex) {
    if (
      entry?.blobId &&
      entry.encoding === "inline-base64" &&
      typeof entry.dataBase64 === "string"
    ) {
      blobs.set(entry.blobId, base64ToBytes(entry.dataBase64));
    }
  }

  const backup: QuantaFullBackupData = {
    format: "quanta-full-backup",
    version: 1,
    exportedAt: Number(parsed.exportedAt ?? Date.now()),
    appVersion: String(parsed.appVersion ?? "0.2.0"),
    collections: {
      projects: Array.isArray(parsed.collections.projects)
        ? parsed.collections.projects
        : [],
      sidebarGroups: Array.isArray(parsed.collections.sidebarGroups)
        ? parsed.collections.sidebarGroups
        : [],
      sections: Array.isArray(parsed.collections.sections)
        ? parsed.collections.sections
        : [],
      items: Array.isArray(parsed.collections.items)
        ? parsed.collections.items
        : [],
      routes: Array.isArray(parsed.collections.routes)
        ? parsed.collections.routes
        : [],
    },
    settings: normalizeSettings(parsed.settings),
    theme: restoreTheme(parsed.theme ?? defaultTheme),
    tunnelPrefs: normalizeTunnelPrefs(parsed.tunnelPrefs),
    blobsIndex,
  };

  return { backup, blobs };
}

/**
 * Atomically restores all 5 Quanta collections into EntanglementDb and writes
 * binary blobs via `writeBlob`, returning settings/theme/tunnelPrefs for host
 * restoration.
 */
export async function importFullQuantaBackup(
  options: ImportFullBackupOptions,
): Promise<ImportFullBackupResult> {
  const mode = options.mode ?? "replace";
  const parsed =
    options.parsed ??
    (options.bytes ? parseFullQuantaBackup(options.bytes) : null);
  if (!parsed) {
    throw new Error("Provide either backup bytes or parsed backup data.");
  }

  const { backup, blobs } = parsed;
  const blobMetaById = new Map<string, QuantaBackupBlobEntry>();
  for (const entry of backup.blobsIndex) {
    blobMetaById.set(entry.blobId, entry);
  }

  let blobsRestored = 0;
  if (options.writeBlob) {
    for (const [blobId, data] of blobs.entries()) {
      const meta = blobMetaById.get(blobId);
      await options.writeBlob(blobId, data, {
        name: meta?.name ?? `${blobId}.bin`,
        mimeType: meta?.mimeType ?? "application/octet-stream",
        size: data.byteLength,
        sha256: meta?.sha256 ?? "",
      });
      blobsRestored++;
    }
  }

  const stats = {
    projects: 0,
    sidebarGroups: 0,
    sections: 0,
    items: 0,
    routes: 0,
    blobs: blobsRestored,
  };

  await options.db.write(async (tx) => {
    const existingGroupIds = new Set<string>();
    const existingProjectIds = new Set<string>();
    const existingSectionIds = new Set<string>();
    const existingItemIds = new Set<string>();
    const existingRouteIds = new Set<string>();

    if (mode === "replace") {
      // Delete in child-first order to satisfy Entanglement referential integrity.
      for (const r of await tx.query(quantaRoutes).get()) {
        await tx.delete(quantaRoutes, r.id);
      }
      for (const s of await tx.query(quantaSections).get()) {
        await tx.delete(quantaSections, s.id);
      }
      for (const q of await tx.query(quantaItems).get()) {
        await tx.delete(quantaItems, q.id);
      }
      for (const p of await tx.query(quantaProjects).get()) {
        await tx.delete(quantaProjects, p.id);
      }
      for (const g of await tx.query(quantaSidebarGroups).get()) {
        await tx.delete(quantaSidebarGroups, g.id);
      }
    } else {
      for (const g of await tx.query(quantaSidebarGroups).get()) {
        existingGroupIds.add(g.id);
      }
      for (const p of await tx.query(quantaProjects).get()) {
        existingProjectIds.add(p.id);
      }
      for (const s of await tx.query(quantaSections).get()) {
        existingSectionIds.add(s.id);
      }
      for (const q of await tx.query(quantaItems).get()) {
        existingItemIds.add(q.id);
      }
      for (const r of await tx.query(quantaRoutes).get()) {
        existingRouteIds.add(r.id);
      }
    }

    // Insert in parent-first order.
    for (const grp of backup.collections.sidebarGroups) {
      if (mode === "merge" && existingGroupIds.has(grp.id)) continue;
      await tx.put(quantaSidebarGroups, grp);
      existingGroupIds.add(grp.id);
      stats.sidebarGroups++;
    }

    for (const proj of backup.collections.projects) {
      if (mode === "merge" && existingProjectIds.has(proj.id)) continue;
      await tx.put(quantaProjects, proj);
      existingProjectIds.add(proj.id);
      stats.projects++;
    }

    for (const sec of backup.collections.sections) {
      if (!existingProjectIds.has(sec.projectId)) continue;
      if (mode === "merge" && existingSectionIds.has(sec.id)) continue;
      await tx.put(quantaSections, sec);
      existingSectionIds.add(sec.id);
      stats.sections++;
    }

    for (const item of backup.collections.items) {
      if (mode === "merge" && existingItemIds.has(item.id)) continue;
      await tx.put(quantaItems, item);
      existingItemIds.add(item.id);
      stats.items++;
    }

    for (const route of backup.collections.routes) {
      if (
        !existingItemIds.has(route.quantaId) ||
        !existingProjectIds.has(route.projectId) ||
        !existingSectionIds.has(route.sectionId)
      ) {
        continue;
      }
      if (mode === "merge" && existingRouteIds.has(route.id)) continue;
      await tx.put(quantaRoutes, route);
      existingRouteIds.add(route.id);
      stats.routes++;
    }
  });

  return {
    settings: backup.settings,
    theme: backup.theme,
    tunnelPrefs: backup.tunnelPrefs,
    stats,
  };
}

// --- Project Markdown Export ---

export interface ExportProjectMarkdownOptions {
  projectId: string;
  projects: readonly ProjectRecord[];
  sections: readonly SectionRecord[];
  items: readonly QuantaRecord[];
  routes: readonly QuantaRouteRecord[];
  includeSubprojects?: boolean;
  includeAttachments?: boolean;
  readBlob?: (blobId: string) => Promise<Uint8Array | null>;
  now?: number;
}

export interface ExportedProjectMarkdown {
  markdown: string;
  filename: string;
  mimeType: "text/markdown" | "application/zip";
  bytes: Uint8Array;
}

function slugifyFilename(name: string): string {
  const slug = name
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "quanta-project";
}

function sanitizeAttachmentFilename(name: string, fallbackId: string): string {
  const cleaned = name.replace(/[\\/\x00-\x1f:*?"<>|]/g, "_").trim();
  return cleaned || `${fallbackId}.bin`;
}

function formatTimestamp(ms: number): string {
  return new Date(ms).toISOString().replace("T", " ").slice(0, 16) + " UTC";
}

export async function exportProjectAsMarkdown(
  options: ExportProjectMarkdownOptions,
): Promise<ExportedProjectMarkdown> {
  const now = options.now ?? Date.now();
  const { byId } = buildProjectTree(options.projects);
  const rootNode = byId.get(options.projectId);
  if (!rootNode) {
    throw new Error("Project not found.");
  }

  const itemsById = new Map<string, QuantaRecord>();
  for (const item of options.items) {
    if (!isQuantaExpired(item, now)) {
      itemsById.set(item.id, item);
    }
  }

  const collectedAttachments = new Map<
    string,
    { zipPath: string; blobId: string; name: string }
  >();
  const usedAttachmentNames = new Set<string>();

  const reserveAttachmentPath = (blobId: string, rawName: string): string => {
    const existing = collectedAttachments.get(blobId);
    if (existing) return existing.zipPath;
    const base = sanitizeAttachmentFilename(rawName, blobId);
    let candidate = base;
    let suffix = 2;
    while (usedAttachmentNames.has(candidate.toLowerCase())) {
      const dot = base.lastIndexOf(".");
      candidate =
        dot > 0
          ? `${base.slice(0, dot)}-${suffix}${base.slice(dot)}`
          : `${base}-${suffix}`;
      suffix++;
    }
    usedAttachmentNames.add(candidate.toLowerCase());
    const zipPath = `attachments/${candidate}`;
    collectedAttachments.set(blobId, { zipPath, blobId, name: rawName });
    return zipPath;
  };

  const lines: string[] = [];

  const renderProjectNode = (
    node: ReturnType<typeof buildProjectTree>["flat"][number],
    headingLevel: number,
  ) => {
    const h = "#".repeat(Math.min(6, headingLevel));
    lines.push(`${h} ${node.project.name}`);
    lines.push("");

    const metaParts: string[] = [];
    if (node.pathSegments.length > 1) {
      metaParts.push(`Path: ${node.fullPath}`);
    }
    if (node.project.locked) {
      metaParts.push("Locked");
    }
    if (headingLevel === 1) {
      metaParts.push(`Exported: ${formatTimestamp(now)}`);
    }
    if (metaParts.length > 0) {
      lines.push(`> ${metaParts.join(" · ")}`);
      lines.push("");
    }

    const projectSections = options.sections
      .filter((s) => s.projectId === node.project.id)
      .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));

    const projectRoutes = options.routes.filter(
      (r) => r.projectId === node.project.id,
    );

    const secHeading = "#".repeat(Math.min(6, headingLevel + 1));

    for (const sec of projectSections) {
      const routedItems: QuantaRecord[] = [];
      const seen = new Set<string>();
      for (const route of projectRoutes) {
        if (route.sectionId !== sec.id || seen.has(route.quantaId)) continue;
        const item = itemsById.get(route.quantaId);
        if (!item) continue;
        seen.add(route.quantaId);
        routedItems.push(item);
      }
      routedItems.sort((a, b) => {
        const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
        if (pinDiff !== 0) return pinDiff;
        return a.createdAt - b.createdAt;
      });

      lines.push(
        `${secHeading} ${sec.name}${sec.isUniversal ? " *(universal)*" : ""}`,
      );
      lines.push("");

      if (routedItems.length === 0) {
        lines.push("*No quanta in this section.*");
        lines.push("");
        continue;
      }

      for (const item of routedItems) {
        const badges: string[] = [];
        if (item.pinned) badges.push("[Pinned]");
        if (item.kind && item.kind !== "note" && item.kind !== "task") {
          badges.push(`[${item.kind}]`);
        }
        if (item.expiresAt) {
          badges.push(`[expires ${formatTimestamp(item.expiresAt)}]`);
        }
        const timestamp = formatTimestamp(item.createdAt);
        const device = item.sourceDevice ? ` · ${item.sourceDevice}` : "";
        const prefix =
          item.kind === "task"
            ? item.completedAt
              ? "- [x] "
              : "- [ ] "
            : "- ";
        const badgePrefix = badges.length > 0 ? `${badges.join(" ")} ` : "";
        const textLines = item.text.split("\n");
        const firstLine = textLines[0] ?? "";
        lines.push(
          `${prefix}${badgePrefix}${firstLine} _(${timestamp}${device})_`,
        );
        for (let i = 1; i < textLines.length; i++) {
          lines.push(`  ${textLines[i]}`);
        }
        for (const att of item.attachments ?? []) {
          const refPath = reserveAttachmentPath(att.blobId, att.name);
          if (att.kind === "image") {
            lines.push(`  ![${att.name}](${refPath})`);
          } else {
            lines.push(`  [${att.name}](${refPath})`);
          }
        }
      }
      lines.push("");
    }

    if (options.includeSubprojects && node.children.length > 0) {
      for (const child of node.children) {
        renderProjectNode(child, headingLevel + 1);
      }
    }
  };

  renderProjectNode(rootNode, 1);

  const markdown = lines.join("\n").trimEnd() + "\n";
  const slug = slugifyFilename(rootNode.project.name);

  if (options.includeAttachments) {
    const entries: ZipEntry[] = [
      {
        name: `${slug}.md`,
        data: utf8Encode(markdown),
        modifiedAt: new Date(now),
      },
    ];
    if (options.readBlob) {
      for (const att of collectedAttachments.values()) {
        const blobData = await options.readBlob(att.blobId);
        if (blobData) {
          entries.push({
            name: att.zipPath,
            data: blobData,
            modifiedAt: new Date(now),
          });
        }
      }
    }
    return {
      markdown,
      filename: `${slug}.zip`,
      mimeType: "application/zip",
      bytes: createZipArchive(entries),
    };
  }

  return {
    markdown,
    filename: `${slug}.md`,
    mimeType: "text/markdown",
    bytes: utf8Encode(markdown),
  };
}
