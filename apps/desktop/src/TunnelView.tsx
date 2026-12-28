import { useEffect, useMemo, useState } from "react";
import {
  ArrowDownLeft,
  ArrowUp,
  ArrowUpRight,
  ClipboardPaste,
  Copy,
  Download,
  FolderDown,
  Maximize2,
  Paperclip,
  RefreshCw,
  Search,
  Trash2,
  X,
} from "lucide-react";
import type { Attachment, Transfer } from "@quanta/shared";
import type { AppIconId } from "@quanta/shared/quanta";
import { getAppIconSrc } from "./app-icons";
import { bridge, type Snapshot } from "./bridge";

interface TunnelViewProps {
  snapshot: Snapshot;
  appIcon?: AppIconId;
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

export default function TunnelView({
  snapshot,
  appIcon,
  onNotify,
  onOpenSettings,
}: TunnelViewProps) {
  const [text, setText] = useState("");
  const [attachments, setAttachments] = useState<(Attachment & { preview?: string })[]>([]);
  const [sending, setSending] = useState(false);
  const [filter, setFilter] = useState<"received" | "sent" | "all">("received");
  const [search, setSearch] = useState("");
  const [previews, setPreviews] = useState<Record<string, string>>({});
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

  useEffect(() => {
    let active = true;
    const missing: Array<{ id: string; index: number; key: string }> = [];
    for (const t of filtered.slice(0, 30)) {
      (t.attachments ?? []).forEach((a, index) => {
        if (a.mimeType.startsWith("image/")) {
          const key = `${t.id}:${index}`;
          if (!previews[key]) missing.push({ id: t.id, index, key });
        }
      });
    }
    if (missing.length === 0) return;
    void (async () => {
      for (const m of missing) {
        try {
          const dataUrl = await bridge.previewAttachment(m.id, m.index, false);
          if (active) {
            setPreviews((prev) => (prev[m.key] ? prev : { ...prev, [m.key]: dataUrl }));
          }
        } catch {
          /* Ignore thumbnail failure. */
        }
      }
    })();
    return () => {
      active = false;
    };
  }, [filtered, previews]);

  const sendNow = async () => {
    if (sending) return;
    if (!text.trim() && attachments.length === 0) return;
    setSending(true);
    try {
      const id = crypto.randomUUID();
      await bridge.send(
        text.trim(),
        id,
        attachments.map(({ preview: _p, ...rest }) => rest),
      );
      setText("");
      setAttachments([]);
      onNotify(`Tunneled to ${snapshot.peerName ?? "Phone"}.`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Tunnel transfer failed.");
    } finally {
      setSending(false);
    }
  };

  // Global Cmd/Ctrl+Enter support matching classic Tunnel desktop UX
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key === "Enter") {
        if (text.trim() || attachments.length > 0) {
          e.preventDefault();
          void sendNow();
        }
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  });

  const retryTransfer = async (t: Transfer) => {
    try {
      await bridge.send(t.text, t.id, t.attachments ?? []);
      onNotify("Transfer delivered.");
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Retry failed.");
    }
  };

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

        <div className="classic-composer-surface">
          {!text && attachments.length === 0 && (
            <TunnelEmptyLogo appIcon={appIcon} />
          )}

          {draftPhotos.length > 0 && (
            <div className="classic-photo-stack">
              {draftPhotos.map(({ a, idx }) => (
                <div key={`${a.name}-${idx}`} className="classic-print">
                  {a.preview ? <img src={a.preview} alt={a.name} /> : <span>{a.name}</span>}
                  <button
                    type="button"
                    className="classic-print-x"
                    onClick={() =>
                      setAttachments((prev) => prev.filter((_, i) => i !== idx))
                    }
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
                    onClick={() =>
                      setAttachments((prev) => prev.filter((_, i) => i !== idx))
                    }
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
            onChange={(e) => setText(e.target.value)}
          />

          <div className="classic-composer-tools">
            <button
              type="button"
              className="prism-tool-btn"
              onClick={async () => {
                try {
                  const picked = await bridge.pickAttachments();
                  const withPrev = await Promise.all(
                    picked.map(async (a) => {
                      if (a.mimeType.startsWith("image/") && a.uri) {
                        try {
                          return { ...a, preview: await bridge.previewDraft(a.uri) };
                        } catch {
                          return a;
                        }
                      }
                      return a;
                    }),
                  );
                  setAttachments((prev) => [...prev, ...withPrev]);
                } catch (e) {
                  onNotify(e instanceof Error ? e.message : "Could not attach files.");
                }
              }}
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
                } catch {
                  /* Ignore */
                }
              }}
            >
              <ClipboardPaste size={16} /> Paste
            </button>
          </div>

          <button
            type="button"
            className="classic-tunnel-send"
            disabled={sending || !snapshot.connected || (!text.trim() && attachments.length === 0)}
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
              onClick={async () => {
                await bridge.clearHistory();
                onNotify("Tunnel history cleared.");
              }}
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
              value={search}
              onChange={(e) => setSearch(e.target.value)}
            />
          </div>
        </div>

        <div className="history-list">
          {filtered.length === 0 ? (
            <div className="feed-empty">No transfers yet.</div>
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
                  <div className="quanta-card-top">
                    <span className="quanta-meta">
                      <span
                        className={
                          "status-dot " +
                          (item.status === "failed" ? "offline" : "online")
                        }
                      />
                      {item.direction === "received" ? (
                        <ArrowDownLeft size={13} />
                      ) : (
                        <ArrowUpRight size={13} />
                      )}
                      {item.peer} ·{" "}
                      {new Date(item.createdAt).toLocaleTimeString([], {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                      {item.savePathAlias ? ` · /${item.savePathAlias}` : ""}
                    </span>
                    <div className="quanta-card-actions">
                      {item.text.length > 220 && (
                        <button
                          type="button"
                          className="card-icon-btn"
                          title="Expand"
                          onClick={() => setExpanded(item)}
                        >
                          <Maximize2 size={14} />
                        </button>
                      )}
                      {item.status === "failed" && item.direction === "sent" && (
                        <button
                          type="button"
                          className="card-icon-btn"
                          title="Retry"
                          onClick={() => void retryTransfer(item)}
                        >
                          <RefreshCw size={14} />
                        </button>
                      )}
                      {item.text && (
                        <button
                          type="button"
                          className="card-icon-btn"
                          title="Copy text"
                          onClick={async () => {
                            await bridge.copy(item.text);
                            onNotify("Copied.");
                          }}
                        >
                          <Copy size={14} />
                        </button>
                      )}
                      {images.length === 1 && (
                        <button
                          type="button"
                          className="card-icon-btn"
                          title="Copy image"
                          onClick={async () => {
                            try {
                              await bridge.copyAttachment(item.id, images[0].index);
                              onNotify("Image copied.");
                            } catch (e) {
                              onNotify(e instanceof Error ? e.message : "Copy failed.");
                            }
                          }}
                        >
                          <Copy size={14} />
                        </button>
                      )}
                      {images.length > 1 && (
                        <button
                          type="button"
                          className="card-icon-btn"
                          title="Save all photos to folder"
                          onClick={async () => {
                            try {
                              await bridge.saveAllPhotos(item.id);
                              onNotify("Photos saved.");
                            } catch (e) {
                              onNotify(e instanceof Error ? e.message : "Save failed.");
                            }
                          }}
                        >
                          <FolderDown size={14} />
                        </button>
                      )}
                    </div>
                  </div>

                  {item.text && (
                    <div className="quanta-card-text">
                      {item.text.length > 220 ? `${item.text.slice(0, 220)}…` : item.text}
                    </div>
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
                              onClick={async () => {
                                try {
                                  const full = await bridge.previewAttachment(
                                    item.id,
                                    index,
                                    true,
                                  );
                                  setViewer({ url: full, name: a.name });
                                } catch {
                                  if (url) setViewer({ url, name: a.name });
                                }
                              }}
                            >
                              {url ? (
                                <img src={url} alt={a.name} />
                              ) : (
                                <span className="print-loading">Loading…</span>
                              )}
                            </button>
                            <button
                              type="button"
                              className="print-save-btn"
                              title="Save image"
                              onClick={() => void bridge.saveAttachment(item.id, index)}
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
                          onClick={() => void bridge.saveAttachment(item.id, index)}
                        >
                          <Paperclip size={13} />
                          <span>{a.name}</span>
                          <Download size={13} />
                        </button>
                      ))}
                    </div>
                  )}
                </article>
              );
            })
          )}
        </div>
      </div>

      {expanded && (
        <div className="quanta-modal-scrim" onClick={() => setExpanded(null)}>
          <div className="quanta-modal wide" onClick={(e) => e.stopPropagation()}>
            <div className="modal-header-row">
              <h3>{expanded.peer}</h3>
              <button type="button" className="card-icon-btn" onClick={() => setExpanded(null)}>
                <X size={16} />
              </button>
            </div>
            <div className="expanded-text">{expanded.text}</div>
            <div className="quanta-modal-actions">
              <button
                type="button"
                className="btn-secondary"
                onClick={async () => {
                  await bridge.copy(expanded.text);
                  onNotify("Copied.");
                }}
              >
                <Copy size={14} /> Copy
              </button>
              <button type="button" className="btn-primary" onClick={() => setExpanded(null)}>
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {viewer && (
        <div className="photo-viewer-scrim" onClick={() => setViewer(null)}>
          <div className="photo-viewer-frame" onClick={(e) => e.stopPropagation()}>
            <img src={viewer.url} alt={viewer.name} />
            <div className="photo-viewer-caption">{viewer.name}</div>
          </div>
        </div>
      )}
    </div>
  );
}
