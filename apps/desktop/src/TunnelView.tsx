import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUp,
  ArrowUpRight,
  ClipboardPaste,
  Copy,
  Download,
  FolderDown,
  Images,
  Paperclip,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { validateAttachments, type Transfer } from "@quanta/shared";
import { formatWhen } from "@quanta/shared/feed";
import type { AppIconId } from "@quanta/shared/quanta";
import { getAppIconSrc } from "./app-icons";
import {
  draftsFromFiles,
  pickDraftAttachments,
  releaseDrafts,
  toTunnelAttachment,
  useLazyImages,
  useSendId,
  type DraftAttachment,
} from "./attachments";
import { bridge, errorText, type Snapshot } from "./bridge";
import { Dialog, PhotoViewer, isDialogOpen } from "./Dialog";
import LinkedText from "./LinkedText";

interface TunnelViewProps {
  snapshot: Snapshot;
  appIcon?: AppIconId;
  onCopyText: (text: string) => void;
  onNotify: (msg: string) => void;
  onOpenSettings: () => void;
}

function TunnelEmptyLogo({ appIcon }: { appIcon?: AppIconId }) {
  return (
    <div className="classic-empty-mark" aria-hidden="true">
      <img src={getAppIconSrc(appIcon)} alt="" width={112} height={112} />
    </div>
  );
}

// Kept while other tabs are open, so looking something up doesn't lose what you were sending.
let unsent: { text: string; attachments: DraftAttachment[] } = { text: "", attachments: [] };

export default function TunnelView({
  snapshot,
  appIcon,
  onCopyText,
  onNotify,
  onOpenSettings,
}: TunnelViewProps) {
  const [text, setText] = useState(unsent.text);
  const [attachments, setAttachments] = useState(unsent.attachments);
  useEffect(() => {
    unsent = { text, attachments };
  }, [text, attachments]);
  const sendId = useSendId();
  const [sending, setSending] = useState(false);
  const [filter, setFilter] = useState<"received" | "sent" | "all">("received");
  const [search, setSearch] = useState("");
  const [clearing, setClearing] = useState(false);
  const [dropping, setDropping] = useState(false);
  const [viewer, setViewer] = useState<{ url: string; name: string } | null>(null);
  const [expanded, setExpanded] = useState<Transfer | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return snapshot.history.filter((item) => {
      if (filter !== "all" && item.direction !== filter) return false;
      if (!q) return true;
      return (
        item.text.toLowerCase().includes(q) ||
        (item.attachments ?? []).some((a) => a.name.toLowerCase().includes(q))
      );
    });
  }, [snapshot.history, filter, search]);

  const thumbs = useMemo(
    () =>
      filtered.slice(0, 30).flatMap((t) =>
        (t.attachments ?? []).flatMap((a, index) =>
          a.mimeType.startsWith("image/")
            ? [{ key: `${t.id}:${index}`, source: { id: t.id, index } }]
            : [],
        ),
      ),
    [filtered],
  );
  const previews = useLazyImages(
    thumbs,
    useCallback(({ id, index }) => bridge.previewAttachment(id, index, false), []),
  );

  /** Runs an action, saying why when it fails. */
  const attempt = async (work: () => Promise<unknown>, fallback: string, done?: string) => {
    try {
      await work();
      if (done) onNotify(done);
      return true;
    } catch (e) {
      onNotify(errorText(e, fallback));
      return false;
    }
  };

  const addDrafts = (load: () => Promise<DraftAttachment[]>) =>
    attempt(async () => {
      const added = await load();
      try {
        validateAttachments(
          [...attachments, ...added].map((a) => ({ ...a, uri: a.uri ?? a.name })),
        );
      } catch (e) {
        releaseDrafts(added);
        throw e;
      }
      setAttachments((prev) => [...prev, ...added]);
    }, "Could not attach files.");

  const removeDraft = (index: number) => {
    releaseDrafts(attachments.slice(index, index + 1));
    setAttachments((prev) => prev.filter((_, i) => i !== index));
  };

  const canSend =
    snapshot.connected && !sending && Boolean(text.trim() || attachments.length > 0);

  const sendNow = async () => {
    if (!canSend) return;
    setSending(true);
    await attempt(
      async () => {
        await bridge.send(
          text.trim(),
          sendId.idFor(text.trim(), attachments),
          await Promise.all(attachments.map(toTunnelAttachment)),
        );
        sendId.reset();
        releaseDrafts(attachments);
        unsent = { text: "", attachments: [] };
        setText("");
        setAttachments([]);
      },
      "Tunnel transfer failed.",
      `Tunneled to ${snapshot.peerName ?? "your phone"}.`,
    );
    setSending(false);
  };

  // Global Cmd/Ctrl+Enter support matching classic Tunnel desktop UX
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        if (canSend && !isDialogOpen()) {
          e.preventDefault();
          void sendNow();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const saveOne = (id: string, index: number) =>
    void attempt(() => bridge.saveAttachment(id, index), "Could not save this file.");

  const draftPhotos = attachments
    .map((a, idx) => ({ a, idx }))
    .filter(({ a }) => a.mimeType.startsWith("image/"));
  const draftFiles = attachments
    .map((a, idx) => ({ a, idx }))
    .filter(({ a }) => !a.mimeType.startsWith("image/"));

  return (
    <div className="classic-tunnel-grid">
      {/* Left column: Classic Dusk Tunnel Composer */}
      <div className="classic-tunnel-col">
        <div className="classic-to-line">
          <span className="muted">To</span>
          <span className={"status-dot " + (snapshot.connected ? "online" : "offline")} />
          <strong>{snapshot.peerName ?? "No phone linked"}</strong>
          {!snapshot.peerName && (
            <button type="button" className="btn-link" onClick={onOpenSettings}>
              Pair phone
            </button>
          )}
        </div>

        <div
          className={"classic-composer-surface" + (dropping ? " dropping" : "")}
          onDragOver={(e) => {
            if (!e.dataTransfer.types.includes("Files")) return;
            e.preventDefault();
            setDropping(true);
          }}
          onDragLeave={(e) => {
            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) setDropping(false);
          }}
          onDrop={(e) => {
            setDropping(false);
            const files = Array.from(e.dataTransfer.files);
            if (!files.length) return;
            e.preventDefault();
            void addDrafts(() => draftsFromFiles(files));
          }}
        >
          {!text && attachments.length === 0 && <TunnelEmptyLogo appIcon={appIcon} />}

          {draftPhotos.length > 0 && (
            <div className="classic-photo-stack">
              {draftPhotos.map(({ a, idx }) => (
                <div key={`${a.name}-${idx}`} className="classic-print">
                  {a.preview ? <img src={a.preview} alt={a.name} /> : <span>{a.name}</span>}
                  <button
                    type="button"
                    className="classic-print-x"
                    aria-label={`Remove ${a.name}`}
                    onClick={() => removeDraft(idx)}
                  >
                    <X size={12} />
                  </button>
                </div>
              ))}
            </div>
          )}

          {draftFiles.length > 0 && (
            <div className="prism-attachments">
              {draftFiles.map(({ a, idx }) => (
                <div key={`${a.name}-${idx}`} className="prism-att-chip">
                  <Paperclip size={13} />
                  <span className="prism-att-name">{a.name}</span>
                  <button
                    type="button"
                    className="prism-att-remove"
                    aria-label={`Remove ${a.name}`}
                    onClick={() => removeDraft(idx)}
                  >
                    <X size={13} />
                  </button>
                </div>
              ))}
            </div>
          )}

          <textarea
            className="classic-tunnel-textarea"
            placeholder="Ready to stochastically appear somewhere else?"
            value={text}
            aria-label="Text to tunnel"
            autoFocus
            onChange={(e) => setText(e.target.value)}
            onPaste={(e) => {
              const files = Array.from(e.clipboardData.files);
              // Office apps add a picture of the copied text; the text is what's wanted then.
              if (!files.length || e.clipboardData.types.includes("text/html")) return;
              e.preventDefault();
              void addDrafts(() => draftsFromFiles(files));
            }}
          />

          <div className="classic-composer-tools">
            <button
              type="button"
              className="prism-tool-btn"
              onClick={() => void addDrafts(pickDraftAttachments)}
            >
              <Paperclip size={16} /> Attach
            </button>
            <button
              type="button"
              className="prism-tool-btn"
              onClick={async () => {
                try {
                  const clip = await bridge.readClipboard();
                  if (clip) setText((prev) => (prev ? `${prev}\n${clip}` : clip));
                  else onNotify("There’s no text on the clipboard.");
                } catch {
                  onNotify("There’s no text on the clipboard. Press ⌘V to paste an image.");
                }
              }}
            >
              <ClipboardPaste size={16} /> Paste
            </button>
          </div>

          <button
            type="button"
            className="classic-tunnel-send"
            disabled={!canSend}
            title={snapshot.connected ? undefined : "Your phone isn’t connected"}
            onClick={() => void sendNow()}
          >
            <ArrowUp size={18} />
            <span>{sending ? "Tunneling…" : "Tunnel"}</span>
            <kbd>⌘↵</kbd>
          </button>
        </div>
      </div>

      {/* Right column: Classic Recent Transfers with equal 50/50 filter & search */}
      <div className="classic-tunnel-col">
        <div className="classic-recent-head">
          <h2>Recent</h2>
          {snapshot.history.length > 0 && (
            <button
              type="button"
              className="card-icon-btn"
              title="Clear history"
              aria-label="Clear history"
              onClick={() => setClearing(true)}
            >
              <Trash2 size={15} />
            </button>
          )}
        </div>

        <div className="classic-recent-controls">
          <div className="segmented-control equal">
            {(["received", "sent", "all"] as const).map((tab) => (
              <button
                key={tab}
                type="button"
                aria-pressed={filter === tab}
                className={filter === tab ? "active" : ""}
                onClick={() => setFilter(tab)}
              >
                {tab[0].toUpperCase() + tab.slice(1)}
              </button>
            ))}
          </div>
          <div className="search-box equal">
            <Search size={14} />
            <input
              type="search"
              placeholder="Search…"
              aria-label="Search transfers"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="history-list">
          {filtered.length === 0 ? (
            <p className="feed-empty">
              {search.trim()
                ? "Nothing matches your search."
                : filter === "all"
                  ? "No transfers yet."
                  : `Nothing ${filter} yet.`}
            </p>
          ) : (
            filtered.map((item) => {
              const images = (item.attachments ?? [])
                .map((a, index) => ({ a, index }))
                .filter(({ a }) => a.mimeType.startsWith("image/"));
              const files = (item.attachments ?? [])
                .map((a, index) => ({ a, index }))
                .filter(({ a }) => !a.mimeType.startsWith("image/"));

              return (
                <article key={item.id} className="quanta-card">
                  {item.text && (
                    <div className="quanta-card-text">
                      <LinkedText
                        text={item.text.length > 220 ? `${item.text.slice(0, 220)}…` : item.text}
                      />
                    </div>
                  )}
                  {item.text.length > 220 && (
                    <button type="button" className="quiet-link" onClick={() => setExpanded(item)}>
                      Show all
                    </button>
                  )}

                  {images.length > 0 && (
                    <div className="quanta-photo-row">
                      {images.map(({ a, index }) => {
                        const key = `${item.id}:${index}`;
                        const url = previews[key];
                        return (
                          <div key={key} className="quanta-print-wrap">
                            <button
                              type="button"
                              className="quanta-print"
                              aria-label={`Open ${a.name}`}
                              onClick={async () => {
                                const full = await bridge
                                  .previewAttachment(item.id, index, true)
                                  .catch(() => url);
                                if (full) setViewer({ url: full, name: a.name });
                                else onNotify(`${a.name} is no longer available.`);
                              }}
                            >
                              {url ? (
                                <img src={url} alt={a.name} />
                              ) : (
                                <span className="print-loading">
                                  {url === null ? "Unavailable" : "Loading…"}
                                </span>
                              )}
                            </button>
                            <button
                              type="button"
                              className="print-save-btn"
                              title="Save image"
                              aria-label={`Save ${a.name}`}
                              onClick={() => saveOne(item.id, index)}
                            >
                              <Download size={12} />
                            </button>
                          </div>
                        );
                      })}
                    </div>
                  )}

                  {files.length > 0 && (
                    <div className="quanta-file-list">
                      {files.map(({ a, index }) => (
                        <button
                          key={`${item.id}:f:${index}`}
                          type="button"
                          className="quanta-file-pill"
                          title={`Save ${a.name}`}
                          onClick={() => saveOne(item.id, index)}
                        >
                          <Paperclip size={13} />
                          <span>{a.name}</span>
                          <Download size={13} />
                        </button>
                      ))}
                    </div>
                  )}

                  <div className="quanta-meta">
                    {item.direction === "received" ? (
                      <ArrowDownLeft size={12} aria-label="Received from" />
                    ) : (
                      <ArrowUpRight size={12} aria-label="Sent to" />
                    )}
                    <span>{item.peer}</span>
                    <time title={new Date(item.createdAt).toLocaleString()}>
                      {formatWhen(item.createdAt)}
                    </time>
                    {item.savePathAlias && <span>/{item.savePathAlias}</span>}
                    {item.status === "failed" && (
                      <span className="failed-note">
                        Not delivered
                        {item.direction === "sent" && (
                          <button
                            type="button"
                            className="quiet-link"
                            disabled={!snapshot.connected}
                            onClick={() =>
                              void attempt(
                                () => bridge.send(item.text, item.id, item.attachments ?? []),
                                "Retry failed.",
                                "Transfer delivered.",
                              )
                            }
                          >
                            <RefreshCw size={12} /> Retry
                          </button>
                        )}
                      </span>
                    )}
                  </div>

                  <div className="quanta-card-actions">
                    {item.text && (
                      <button
                        type="button"
                        className="card-icon-btn"
                        title="Copy text"
                        aria-label="Copy text"
                        onClick={() => onCopyText(item.text)}
                      >
                        <Copy size={14} />
                      </button>
                    )}
                    {images.length === 1 && (
                      <button
                        type="button"
                        className="card-icon-btn"
                        title="Copy image"
                        aria-label="Copy image"
                        onClick={() =>
                          void attempt(
                            () => bridge.copyAttachment(item.id, images[0].index),
                            "Could not copy this image.",
                            "Image copied.",
                          )
                        }
                      >
                        <Images size={14} />
                      </button>
                    )}
                    {images.length > 1 && (
                      <button
                        type="button"
                        className="card-icon-btn"
                        title="Save all photos to a folder"
                        aria-label="Save all photos to a folder"
                        onClick={() =>
                          void attempt(
                            () => bridge.saveAllPhotos(item.id),
                            "Could not save these photos.",
                          )
                        }
                      >
                        <FolderDown size={14} />
                      </button>
                    )}
                  </div>
                </article>
              );
            })
          )}
        </div>
      </div>

      {expanded && (
        <Dialog
          title={`${expanded.direction === "received" ? "From" : "To"} ${expanded.peer}`}
          wide
          confirmLabel="Copy"
          closeLabel="Close"
          onConfirm={() => onCopyText(expanded.text)}
          onClose={() => setExpanded(null)}
        >
          <div className="expanded-text">
            <LinkedText text={expanded.text} />
          </div>
        </Dialog>
      )}

      {clearing && (
        <Dialog
          title="Clear Tunnel history?"
          confirmLabel="Clear"
          danger
          onConfirm={() =>
            attempt(bridge.clearHistory, "Could not clear the history.", "Tunnel history cleared.")
          }
          onClose={() => setClearing(false)}
        >
          <p className="modal-copy">
            Removes every transfer listed here from this computer. Your quanta aren’t affected.
          </p>
        </Dialog>
      )}

      {viewer && <PhotoViewer {...viewer} onClose={() => setViewer(null)} />}
    </div>
  );
}
