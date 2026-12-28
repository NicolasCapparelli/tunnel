import { Fragment, useMemo, useState, type ReactNode } from "react";
import { Check, Copy } from "lucide-react";
import {
  parseMarkdown,
  toggleMarkdownCheckbox,
  type MarkdownBlock,
  type MarkdownInline,
} from "@quanta/shared/markdown";
import "./extras.css";

export interface MarkdownContentProps {
  text: string;
  maxLength?: number;
  onToggleCheckbox?: (nextText: string) => void;
  onOpenLink?: (url: string) => void;
  onCopyCode?: (code: string) => void;
  className?: string;
}

function truncateMarkdown(text: string, maxLength?: number): string {
  if (!maxLength || maxLength <= 0 || text.length <= maxLength) return text;
  const sliced = text.slice(0, maxLength).trimEnd();
  return `${sliced}…`;
}

function CodeBlockView({
  language,
  code,
  onCopyCode,
}: {
  language: string;
  code: string;
  onCopyCode?: (code: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async (e: React.MouseEvent) => {
    e.stopPropagation();
    if (onCopyCode) {
      onCopyCode(code);
    } else if (typeof navigator !== "undefined" && navigator.clipboard) {
      try {
        await navigator.clipboard.writeText(code);
      } catch {
        /* Ignore clipboard permission errors. */
      }
    }
    setCopied(true);
    window.setTimeout(() => setCopied(false), 1600);
  };

  return (
    <div className="md-code-block">
      <div className="md-code-header">
        <span className="md-code-lang">{language || "code"}</span>
        <button
          type="button"
          className={`md-code-copy${copied ? " copied" : ""}`}
          onClick={(e) => void handleCopy(e)}
          aria-label="Copy code block"
        >
          {copied ? <Check size={13} /> : <Copy size={13} />}
          <span>{copied ? "Copied" : "Copy"}</span>
        </button>
      </div>
      <pre className="md-code-pre">
        <code>{code}</code>
      </pre>
    </div>
  );
}

export default function MarkdownContent({
  text,
  maxLength,
  onToggleCheckbox,
  onOpenLink,
  onCopyCode,
  className,
}: MarkdownContentProps) {
  const displayText = useMemo(
    () => truncateMarkdown(text, maxLength),
    [text, maxLength],
  );
  const blocks = useMemo(() => parseMarkdown(displayText), [displayText]);

  const renderInlines = (
    inlines: readonly MarkdownInline[],
    keyPrefix: string,
  ): ReactNode =>
    inlines.map((token, idx) => {
      const key = `${keyPrefix}-${idx}`;
      switch (token.type) {
        case "text":
          return <Fragment key={key}>{token.text}</Fragment>;
        case "bold":
          return <strong key={key}>{renderInlines(token.children, key)}</strong>;
        case "italic":
          return <em key={key}>{renderInlines(token.children, key)}</em>;
        case "boldItalic":
          return (
            <strong key={key}>
              <em>{renderInlines(token.children, key)}</em>
            </strong>
          );
        case "strike":
          return <del key={key}>{renderInlines(token.children, key)}</del>;
        case "code":
          return (
            <code key={key} className="md-inline-code">
              {token.code}
            </code>
          );
        case "link":
          return (
            <a
              key={key}
              className="md-link"
              href={token.url}
              target="_blank"
              rel="noopener noreferrer"
              onClick={(e) => {
                e.stopPropagation();
                if (onOpenLink) {
                  e.preventDefault();
                  onOpenLink(token.url);
                }
              }}
            >
              {renderInlines(token.inlines, key)}
            </a>
          );
      }
    });

  const renderBlock = (block: MarkdownBlock, key: string): ReactNode => {
    switch (block.type) {
      case "heading": {
        const cls = `md-h${block.level}`;
        const content = renderInlines(block.inlines, key);
        switch (block.level) {
          case 1:
            return <h1 key={key} className={cls}>{content}</h1>;
          case 2:
            return <h2 key={key} className={cls}>{content}</h2>;
          case 3:
            return <h3 key={key} className={cls}>{content}</h3>;
          case 4:
            return <h4 key={key} className={cls}>{content}</h4>;
          case 5:
            return <h5 key={key} className={cls}>{content}</h5>;
          case 6:
            return <h6 key={key} className={cls}>{content}</h6>;
        }
      }
      case "paragraph":
        return (
          <p key={key} className="md-p">
            {renderInlines(block.inlines, key)}
          </p>
        );
      case "code":
        return (
          <CodeBlockView
            key={key}
            language={block.language}
            code={block.code}
            onCopyCode={onCopyCode}
          />
        );
      case "blockquote":
        return (
          <blockquote key={key} className="md-quote">
            {block.blocks.map((child, idx) =>
              renderBlock(child, `${key}-q-${idx}`),
            )}
          </blockquote>
        );
      case "list": {
        const hasTasks = block.items.some((item) => item.checked !== null);
        const listClass = `md-list${hasTasks ? " md-task-list" : ""}`;
        const items = block.items.map((item, idx) => {
          const itemKey = `${key}-li-${idx}`;
          const isTask = item.checked !== null;
          return (
            <li
              key={itemKey}
              className={isTask ? "md-task-item" : "md-list-item"}
            >
              {isTask ? (
                <div className="md-task-row">
                  <input
                    type="checkbox"
                    className="md-task-checkbox"
                    checked={Boolean(item.checked)}
                    disabled={!onToggleCheckbox}
                    aria-label="Toggle task checkbox"
                    onClick={(e) => e.stopPropagation()}
                    onChange={() => {
                      if (
                        onToggleCheckbox &&
                        typeof item.checkboxIndex === "number"
                      ) {
                        onToggleCheckbox(
                          toggleMarkdownCheckbox(text, item.checkboxIndex),
                        );
                      }
                    }}
                  />
                  <span
                    className={`md-task-text${item.checked ? " checked" : ""}`}
                  >
                    {renderInlines(item.inlines, itemKey)}
                  </span>
                </div>
              ) : (
                <span>{renderInlines(item.inlines, itemKey)}</span>
              )}
              {item.children.map((nested, nIdx) =>
                renderBlock(nested, `${itemKey}-c-${nIdx}`),
              )}
            </li>
          );
        });

        return block.ordered ? (
          <ol key={key} className={listClass} start={block.start}>
            {items}
          </ol>
        ) : (
          <ul key={key} className={listClass}>
            {items}
          </ul>
        );
      }
      case "table":
        return (
          <div key={key} className="md-table-wrap">
            <table className="md-table">
              <thead>
                <tr>
                  {block.headers.map((cell, cIdx) => (
                    <th
                      key={`${key}-th-${cIdx}`}
                      style={
                        block.alignments[cIdx]
                          ? { textAlign: block.alignments[cIdx] ?? undefined }
                          : undefined
                      }
                    >
                      {renderInlines(cell, `${key}-th-${cIdx}`)}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {block.rows.map((row, rIdx) => (
                  <tr key={`${key}-tr-${rIdx}`}>
                    {row.map((cell, cIdx) => (
                      <td
                        key={`${key}-td-${rIdx}-${cIdx}`}
                        style={
                          block.alignments[cIdx]
                            ? { textAlign: block.alignments[cIdx] ?? undefined }
                            : undefined
                        }
                      >
                        {renderInlines(cell, `${key}-td-${rIdx}-${cIdx}`)}
                      </td>
                    ))}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        );
      case "hr":
        return <hr key={key} className="md-hr" />;
    }
  };

  return (
    <div className={className ? `md-root ${className}` : "md-root"}>
      {blocks.map((block, idx) => renderBlock(block, `b-${idx}`))}
    </div>
  );
}
