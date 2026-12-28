import { isTauri, invoke } from "@tauri-apps/api/core";
import { listen } from "@tauri-apps/api/event";
import { readText, writeText } from "@tauri-apps/plugin-clipboard-manager";
import type { Pairing, Transfer, Attachment } from "@quanta/shared";

export interface ApprovedPath {
  alias: string;
  path: string;
}

export interface Snapshot {
  deviceName: string;
  peerName: string | null;
  connected: boolean;
  addresses: string[];
  history: Transfer[];
  autoCopy: boolean;
  notifications: boolean;
  startup: boolean;
  approvedPaths: ApprovedPath[];
  error: string | null;
}

export const native = isTauri();

const preview: Snapshot = {
  deviceName: "This Mac",
  peerName: null,
  connected: false,
  addresses: [],
  history: [],
  autoCopy: true,
  notifications: true,
  startup: false,
  approvedPaths: [],
  error: null,
};

export const bridge = {
  snapshot: () =>
    native ? invoke<Snapshot>("snapshot") : Promise.resolve(preview),
  pair: (address: string) =>
    native
      ? invoke<Pairing>("pairing", { address })
      : Promise.reject(new Error("Open Quanta desktop app to pair your phone.")),
  send: (text: string, id: string, attachments: Attachment[] = []) =>
    native
      ? invoke<void>("send_text", { text, id, attachments })
      : Promise.reject(new Error("Tunnel transfer requires the desktop app.")),
  pickAttachments: () =>
    native
      ? invoke<Attachment[]>("pick_attachments")
      : Promise.resolve([] as Attachment[]),
  previewDraft: (uri: string) => invoke<string>("preview_draft", { uri }),
  readDraftBytes: async (uri: string): Promise<Uint8Array> =>
    new Uint8Array(await invoke<number[]>("read_draft_bytes", { uri })),
  copyAttachment: (id: string, index: number) =>
    invoke<void>("copy_attachment", { id, index }),
  previewAttachment: (id: string, index: number, full = false) =>
    invoke<string>("preview_attachment", { id, index, full }),
  saveAttachment: (id: string, index: number) =>
    native
      ? invoke<void>("save_attachment", { id, index })
      : Promise.reject(new Error("Use the desktop app to save files.")),
  saveAllPhotos: (id: string) =>
    native
      ? invoke<void>("save_all_photos", { id })
      : Promise.reject(new Error("Use the desktop app to save files.")),
  rename: (name: string) =>
    native ? invoke<void>("rename_device", { name }) : Promise.resolve(),
  pickApprovedFolder: () =>
    native
      ? invoke<string | null>("pick_approved_folder")
      : Promise.resolve(null),
  setApprovedPaths: (paths: ApprovedPath[]) =>
    native ? invoke<void>("set_approved_paths", { paths }) : Promise.resolve(),
  saveQuantaBlobFile: (name: string, bytes: Uint8Array) =>
    native
      ? invoke<void>("save_quanta_blob_file", {
          name,
          bytes: Array.from(bytes),
        })
      : Promise.resolve(),
  writeQuantaCacheBlob: (blobId: string, bytes: Uint8Array) =>
    native
      ? invoke<void>("write_quanta_cache_blob", {
          blobId,
          bytes: Array.from(bytes),
        })
      : Promise.resolve(),
  readQuantaCacheBlob: async (blobId: string): Promise<Uint8Array | null> => {
    if (!native) return null;
    const raw = await invoke<number[] | null>("read_quanta_cache_blob", {
      blobId,
    });
    return raw ? new Uint8Array(raw) : null;
  },
  getQuantaSecret: () =>
    native
      ? invoke<string | null>("get_quanta_secret")
      : Promise.resolve(localStorage.getItem("quanta-server-auth")),
  setQuantaSecret: (value: string) =>
    native
      ? invoke<void>("set_quanta_secret", { value })
      : Promise.resolve(localStorage.setItem("quanta-server-auth", value)),
  clearQuantaSecret: () =>
    native
      ? invoke<void>("clear_quanta_secret")
      : Promise.resolve(localStorage.removeItem("quanta-server-auth")),
  loadQuantaDb: (accountKey: string) =>
    native
      ? invoke<number[] | null>("load_quanta_db", { accountKey })
      : Promise.resolve(null),
  saveQuantaDb: (accountKey: string, bytes: Uint8Array) =>
    native
      ? invoke<void>("save_quanta_db", {
          accountKey,
          bytes: Array.from(bytes),
        })
      : Promise.resolve(),
  unpair: () => (native ? invoke<void>("unpair") : Promise.resolve()),
  clearHistory: () =>
    native ? invoke<void>("clear_history") : Promise.resolve(),
  preferences: (autoCopy: boolean, notifications: boolean, startup: boolean) =>
    native
      ? invoke<void>("preferences", { autoCopy, notifications, startup })
      : Promise.resolve(),
  setAppIcon: (iconId: string) =>
    native ? invoke<void>("set_app_icon", { iconId }) : Promise.resolve(),
  authenticateBiometric: (reason: string) =>
    native
      ? invoke<boolean>("authenticate_biometric", { reason }).catch(() => false)
      : Promise.resolve(false),
  saveExportFile: (name: string, bytes: Uint8Array) =>
    native
      ? invoke<string | null>("save_export_file", {
          name,
          bytes: Array.from(bytes),
        })
      : Promise.resolve(null),
  pickBackupFile: async (): Promise<Uint8Array | null> => {
    if (!native) return null;
    const raw = await invoke<number[] | null>("pick_backup_file");
    return raw ? new Uint8Array(raw) : null;
  },
  writeApprovedPathFile: (alias: string, name: string, bytes: Uint8Array) =>
    native
      ? invoke<string | null>("write_approved_path_file", {
          alias,
          name,
          bytes: Array.from(bytes),
        })
      : Promise.resolve(null),
  readClipboard: () => (native ? readText() : navigator.clipboard.readText()),
  copy: (text: string) =>
    native ? writeText(text) : navigator.clipboard.writeText(text),
  subscribe: async (
    refresh: () => void,
    history: () => void,
    arrived: () => void = () => {},
    quickCapture: () => void = () => {},
  ) => {
    if (!native) return () => {};
    const stops = await Promise.all([
      listen("tunnel-changed", refresh),
      listen("tunnel-history", history),
      listen("tunnel-arrived", arrived),
      listen("quanta-quick-capture", quickCapture),
    ]);
    return () => stops.forEach((stop) => stop());
  },
};
