import { useEffect, useRef, useState } from "react";
import type { Attachment } from "@quanta/shared";
import { bridge } from "./bridge";

/** A file waiting in a composer: picked files have a `uri`, pasted or dropped ones their `bytes`. */
export interface DraftAttachment extends Attachment {
  preview?: string;
  bytes?: Uint8Array;
}

export async function pickDraftAttachments(): Promise<DraftAttachment[]> {
  const picked = await bridge.pickAttachments();
  return Promise.all(
    picked.map(async (a) => {
      if (!a.mimeType.startsWith("image/") || !a.uri) return a;
      try {
        return { ...a, preview: await bridge.previewDraft(a.uri) };
      } catch {
        return a;
      }
    }),
  );
}

export async function draftsFromFiles(files: Iterable<File>): Promise<DraftAttachment[]> {
  return Promise.all(
    Array.from(files, async (file) => {
      const mimeType = file.type || "application/octet-stream";
      return {
        name: file.name.replace(/[\\/\x00-\x1f]/g, "_").trim() || "attachment",
        mimeType,
        size: file.size,
        bytes: new Uint8Array(await file.arrayBuffer()),
        ...(mimeType.startsWith("image/") ? { preview: URL.createObjectURL(file) } : {}),
      };
    }),
  );
}

export function releaseDrafts(drafts: readonly DraftAttachment[]) {
  for (const { preview } of drafts) {
    if (preview?.startsWith("blob:")) URL.revokeObjectURL(preview);
  }
}

export async function draftBytes(draft: DraftAttachment): Promise<Uint8Array> {
  if (draft.bytes) return draft.bytes;
  if (!draft.uri) throw new Error(`Could not read ${draft.name}. Attach it again.`);
  return bridge.readDraftBytes(draft.uri);
}

export function bytesToBase64(bytes: Uint8Array): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result).split(",", 2)[1] ?? "");
    reader.onerror = () => reject(new Error("Could not read this file."));
    reader.readAsDataURL(new Blob([bytes as Uint8Array<ArrayBuffer>]));
  });
}

export async function toTunnelAttachment(draft: DraftAttachment): Promise<Attachment> {
  const { preview: _preview, bytes, ...attachment } = draft;
  return bytes ? { ...attachment, data: await bytesToBase64(bytes) } : attachment;
}

/**
 * Transfer id for a draft. Sending the same draft again after an unconfirmed receipt keeps the id,
 * so the phone recognises the retry instead of receiving a duplicate.
 */
export function useSendId() {
  const last = useRef<{ key: string; id: string } | null>(null);
  return {
    idFor(text: string, drafts: readonly DraftAttachment[]) {
      const key = JSON.stringify([text, drafts.map((d) => [d.name, d.size, d.uri])]);
      if (last.current?.key !== key) last.current = { key, id: crypto.randomUUID() };
      return last.current.id;
    },
    reset() {
      last.current = null;
    },
  };
}

const RETRY_DELAYS = [4_000, 20_000, 90_000];

/**
 * Loads thumbnails one at a time, each only once. A failed one (say, a file another device hasn't
 * finished uploading) becomes null and is retried a few times.
 */
export function useLazyImages<T>(
  items: readonly { key: string; source: T }[],
  load: (source: T) => Promise<string | null>,
): Readonly<Record<string, string | null>> {
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const latest = useRef({ items, load });
  latest.current = { items, load };
  const loader = useRef<{ start(): void } | null>(null);

  useEffect(() => {
    let alive = true;
    let running = false;
    const loaded = new Map<string, string>();
    const failures = new Map<string, number>();
    const waiting = new Set<string>();
    const timers = new Set<ReturnType<typeof setTimeout>>();

    const next = () =>
      latest.current.items.find(({ key }) => !loaded.has(key) && !waiting.has(key));
    const start = async () => {
      if (running) return;
      running = true;
      for (let item = next(); alive && item; item = next()) {
        const { key, source } = item;
        const url = await latest.current.load(source).catch(() => null);
        if (!alive) {
          if (url?.startsWith("blob:")) URL.revokeObjectURL(url);
          return;
        }
        if (url) loaded.set(key, url);
        else {
          waiting.add(key);
          const delay = RETRY_DELAYS[failures.get(key) ?? 0];
          failures.set(key, (failures.get(key) ?? 0) + 1);
          if (delay) {
            const timer = setTimeout(() => {
              timers.delete(timer);
              waiting.delete(key);
              void start();
            }, delay);
            timers.add(timer);
          }
        }
        setUrls((prev) => ({ ...prev, [key]: url }));
      }
      running = false;
    };
    loader.current = { start: () => void start() };
    void start();
    return () => {
      alive = false;
      loader.current = null;
      timers.forEach(clearTimeout);
      for (const url of loaded.values()) {
        if (url.startsWith("blob:")) URL.revokeObjectURL(url);
      }
      setUrls({});
    };
  }, []);

  const keys = items.map((i) => i.key).join("\n");
  useEffect(() => loader.current?.start(), [keys]);
  return urls;
}
