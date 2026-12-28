import { memo, useState } from "react";
import {
  CheckCircle2,
  CheckSquare,
  Circle,
  Code2,
  Copy,
  Download,
  Flame,
  FolderInput,
  HelpCircle,
  Lightbulb,
  Link2,
  MoreHorizontal,
  Paperclip,
  Pencil,
  Pin,
  PinOff,
  Scale,
  Send,
  Trash2,
} from "lucide-react";
import type { QuantaAttachment, QuantaKind, QuantaRecord } from "@quanta/shared/quanta";
import { formatWhen } from "@quanta/shared/feed";
import { formatDurationShort } from "@quanta/shared/routing";
import { bridge } from "./bridge";
import { useMenuDismiss } from "./Dialog";
import MarkdownContent from "./MarkdownContent";

const LONG_TEXT = 700;

function kindMeta(kind?: QuantaKind): { label: string; cls: string } | null {
  switch (kind) {
    case "task":
      return { label: "Task", cls: "kind-task" };
    case "ephemeral":
      return { label: "Disappearing", cls: "kind-ephemeral" };
    case "decision":
      return { label: "Decision", cls: "kind-decision" };
    case "question":
      return { label: "Question", cls: "kind-question" };
    case "idea":
      return { label: "Idea", cls: "kind-idea" };
    case "snippet":
      return { label: "Code", cls: "kind-snippet" };
    case "link":
      return { label: "Link", cls: "kind-link" };
    default:
      return null;
  }
}

export interface QuantaRouteChip {
  id: string;
  projectId: string;
  sectionId: string;
  label: string;
  title: string;
}

export interface QuantaActions {
  onEdit: (item: QuantaRecord) => void;
  onMove: (item: QuantaRecord) => void;
  onDelete: (item: QuantaRecord) => void;
  onCopy: (item: QuantaRecord) => void;
  onCopyCode: (code: string) => void;
  onTunnel: (item: QuantaRecord) => void;
  onView: (image: { url: string; name: string }) => void;
  onDownload: (attachment: QuantaAttachment) => void;
  onTogglePin?: (item: QuantaRecord) => void;
  onCompleteTask?: (item: QuantaRecord) => void;
  onToggleCheckbox: (item: QuantaRecord, nextText: string) => void;
  onNavigateToRoute?: (projectId: string, sectionId?: string) => void;
}

/** One quanta: its text first, everything about it small underneath, its actions on hover. */
export const QuantaCard = memo(function QuantaCard({
  item,
  routeChips,
  latest,
  canTunnel,
  images,
  remainingMs,
  triageMode = false,
  triageSelected = false,
  onToggleTriage,
  actions,
}: {
  item: QuantaRecord;
  routeChips: readonly QuantaRouteChip[];
  latest: boolean;
  canTunnel: boolean;
  images: Readonly<Record<string, string | null>>;
  remainingMs: number | null;
  triageMode?: boolean;
  triageSelected?: boolean;
  onToggleTriage?: (id: string) => void;
  actions: QuantaActions;
}) {
  const [menu, setMenu] = useState<"up" | "down" | null>(null);
  const [showAll, setShowAll] = useState(false);
  useMenuDismiss(menu !== null, () => setMenu(null));

  const photos = item.attachments.filter((a) => a.kind === "image");
  const files = item.attachments.filter((a) => a.kind !== "image");
  const isLong = item.text.length > LONG_TEXT;
  const kMeta = kindMeta(item.kind);
  const pick = (action: (item: QuantaRecord) => void) => () => {
    setMenu(null);
    action(item);
  };

  return (
    <article
      className={
        "quanta-card quanta-chat-msg" +
        (latest ? " latest" : "") +
        (kMeta ? ` ${kMeta.cls}` : "") +
        (item.pinned ? " is-pinned" : "") +
        (triageSelected ? " triage-selected" : "")
      }
    >
      <div className="quanta-card-lead">
        {triageMode && onToggleTriage && (
          <input
            type="checkbox"
            className="triage-checkbox"
            checked={triageSelected}
            aria-label="Select quanta for triage"
            onChange={() => onToggleTriage(item.id)}
          />
        )}
        {item.kind === "task" && actions.onCompleteTask && (
          <button
            type="button"
            className="task-checkoff-btn"
            title="Check off task"
            aria-label="Check off task"
            onClick={() => actions.onCompleteTask?.(item)}
          >
            <Circle size={17} className="task-circle-idle" />
            <CheckCircle2 size={17} className="task-circle-hover" />
          </button>
        )}
        <div className="quanta-card-content">
          {item.text && (
            <div
              className={
                "quanta-card-text" + (item.kind === "snippet" ? " is-snippet" : "")
              }
            >
              <MarkdownContent
                text={item.text}
                maxLength={isLong && !showAll ? LONG_TEXT : undefined}
                onToggleCheckbox={(nextText) => actions.onToggleCheckbox(item, nextText)}
                onOpenLink={(url) => void bridge.openLink(url).catch(() => {})}
                onCopyCode={actions.onCopyCode}
              />
            </div>
          )}
          {isLong && (
            <button type="button" className="quiet-link" onClick={() => setShowAll((v) => !v)}>
              {showAll ? "Show less" : "Show all"}
            </button>
          )}
        </div>
      </div>

      {photos.length > 0 && (
        <div className="quanta-photo-row">
          {photos.map((img) => {
            const url = images[img.blobId];
            return (
              <button
                key={img.id}
                type="button"
                className="quanta-print"
                aria-label={`Open ${img.name}`}
                disabled={!url}
                onClick={() => url && actions.onView({ url, name: img.name })}
              >
                {url ? (
                  <img src={url} alt={img.name} />
                ) : (
                  <span className="print-loading">
                    {url === null ? "Not synced yet" : "Loading…"}
                  </span>
                )}
              </button>
            );
          })}
        </div>
      )}

      {files.length > 0 && (
        <div className="quanta-file-list">
          {files.map((f) => (
            <button
              key={f.id}
              type="button"
              className="quanta-file-pill"
              title={`Save ${f.name}`}
              onClick={() => actions.onDownload(f)}
            >
              <Paperclip size={13} />
              <span>{f.name}</span>
              <Download size={13} />
            </button>
          ))}
        </div>
      )}

      <div className="quanta-meta">
        <time
          dateTime={new Date(item.createdAt).toISOString()}
          title={
            new Date(item.createdAt).toLocaleString() +
            (item.sourceDevice ? ` · from ${item.sourceDevice}` : "")
          }
        >
          {formatWhen(item.createdAt)}
        </time>

        {item.pinned && (
          <span className="quanta-kind-badge kind-pin">
            <Pin size={10} /> Pinned
          </span>
        )}

        {kMeta && (
          <span className={`quanta-kind-badge ${kMeta.cls}`}>
            {item.kind === "task" && <CheckSquare size={10} />}
            {item.kind === "ephemeral" && <Flame size={10} />}
            {item.kind === "decision" && <Scale size={10} />}
            {item.kind === "question" && <HelpCircle size={10} />}
            {item.kind === "idea" && <Lightbulb size={10} />}
            {item.kind === "snippet" && <Code2 size={10} />}
            {item.kind === "link" && <Link2 size={10} />}
            <span>
              {item.kind === "ephemeral" && remainingMs
                ? `Fades in ${formatDurationShort(remainingMs)}`
                : kMeta.label}
            </span>
          </span>
        )}

        {routeChips.length > 0 && (
          <span className="quanta-route-chips">
            {routeChips.map((chip) => (
              <button
                key={chip.id}
                type="button"
                className="quanta-route-chip clickable"
                title={chip.title}
                onClick={() => actions.onNavigateToRoute?.(chip.projectId, chip.sectionId)}
              >
                <span className="route-chip-dot" />
                <span>{chip.label}</span>
              </button>
            ))}
          </span>
        )}
      </div>

      <div
        className={"quanta-card-actions" + (menu ? " open" : "")}
        data-menu={menu ? "" : undefined}
      >
        {item.text && (
          <button
            type="button"
            className="card-icon-btn"
            title="Copy text"
            aria-label="Copy text"
            onClick={() => actions.onCopy(item)}
          >
            <Copy size={14} />
          </button>
        )}
        <button
          type="button"
          className="card-icon-btn"
          title="More"
          aria-label="Quanta options"
          aria-haspopup="menu"
          aria-expanded={menu !== null}
          onClick={(e) => {
            const button = e.currentTarget.getBoundingClientRect();
            const scroller = e.currentTarget.closest(".feed-scroll")?.getBoundingClientRect();
            const below = (scroller?.bottom ?? window.innerHeight) - button.bottom;
            const above = button.top - (scroller?.top ?? 0);
            setMenu((cur) => (cur ? null : below < 230 && above > below ? "up" : "down"));
          }}
        >
          <MoreHorizontal size={15} />
        </button>
        {menu && (
          <div className={`card-menu ${menu}`} role="menu">
            <button type="button" role="menuitem" onClick={pick(actions.onEdit)}>
              <Pencil size={13} /> Edit
            </button>
            {actions.onTogglePin && (
              <button type="button" role="menuitem" onClick={pick(actions.onTogglePin)}>
                {item.pinned ? <PinOff size={13} /> : <Pin size={13} />}
                {item.pinned ? "Unpin" : "Pin to top"}
              </button>
            )}
            {item.kind === "task" && actions.onCompleteTask && (
              <button type="button" role="menuitem" onClick={pick(actions.onCompleteTask)}>
                <CheckCircle2 size={13} /> Check off
              </button>
            )}
            <button type="button" role="menuitem" onClick={pick(actions.onMove)}>
              <FolderInput size={13} /> Move…
            </button>
            {canTunnel && (
              <button type="button" role="menuitem" onClick={pick(actions.onTunnel)}>
                <Send size={13} /> Send via Tunnel
              </button>
            )}
            <button
              type="button"
              role="menuitem"
              className="danger"
              onClick={pick(actions.onDelete)}
            >
              <Trash2 size={13} /> Delete
            </button>
          </div>
        )}
      </div>
    </article>
  );
});
