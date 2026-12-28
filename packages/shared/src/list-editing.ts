/**
 * Automatic Markdown bullet, numbered, and task list continuation
 * plus indentation/outdentation engine for desktop and React Native editors.
 */

export interface ListEnterResult {
  text: string;
  cursor: number;
}

export interface ListIndentResult {
  text: string;
  cursorStart: number;
  cursorEnd: number;
}

interface ParsedListLine {
  indent: string;
  markerLength: number;
  kind: "unordered" | "ordered" | "task-unordered" | "task-ordered";
  bullet?: string;
  number?: number;
  punct?: string;
  content: string;
  /** The marker portion without leading indent, used when outdenting an empty bullet. */
  markerBody: string;
}

const TASK_UNORDERED_RE = /^([ \t]*)([-*+])([ \t]+)\[([ xX])\]([ \t]+|$)(.*)$/;
const TASK_ORDERED_RE = /^([ \t]*)(\d{1,9})([.)])([ \t]+)\[([ xX])\]([ \t]+|$)(.*)$/;
const UNORDERED_RE = /^([ \t]*)([-*+])([ \t]+)(.*)$/;
const ORDERED_RE = /^([ \t]*)(\d{1,9})([.)])([ \t]+)(.*)$/;

function parseListLine(line: string): ParsedListLine | null {
  let m = TASK_UNORDERED_RE.exec(line);
  if (m) {
    const [, indent, bullet, sp1, , sp2, content] = m;
    const markerBody = `${bullet}${sp1}[ ]${sp2 || " "}`;
    const markerLength = indent.length + bullet.length + sp1.length + 3 + sp2.length;
    return {
      indent,
      markerLength,
      kind: "task-unordered",
      bullet,
      content,
      markerBody,
    };
  }

  m = TASK_ORDERED_RE.exec(line);
  if (m) {
    const [, indent, numStr, punct, sp1, , sp2, content] = m;
    const num = Number(numStr);
    const markerBody = `${num}${punct}${sp1}[ ]${sp2 || " "}`;
    const markerLength =
      indent.length + numStr.length + punct.length + sp1.length + 3 + sp2.length;
    return {
      indent,
      markerLength,
      kind: "task-ordered",
      number: num,
      punct,
      content,
      markerBody,
    };
  }

  m = UNORDERED_RE.exec(line);
  if (m) {
    const [, indent, bullet, sp, content] = m;
    const markerBody = `${bullet}${sp}`;
    return {
      indent,
      markerLength: indent.length + markerBody.length,
      kind: "unordered",
      bullet,
      content,
      markerBody,
    };
  }

  m = ORDERED_RE.exec(line);
  if (m) {
    const [, indent, numStr, punct, sp, content] = m;
    const num = Number(numStr);
    const markerBody = `${num}${punct}${sp}`;
    return {
      indent,
      markerLength: indent.length + markerBody.length,
      kind: "ordered",
      number: num,
      punct,
      content,
      markerBody,
    };
  }

  return null;
}

export function isListLine(line: string): boolean {
  return parseListLine(line) !== null;
}

function outdentWhitespace(indent: string): { next: string; removed: number } {
  if (indent.endsWith("\t")) {
    return { next: indent.slice(0, -1), removed: 1 };
  }
  if (indent.endsWith("  ")) {
    return { next: indent.slice(0, -2), removed: 2 };
  }
  if (indent.startsWith("\t")) {
    return { next: indent.slice(1), removed: 1 };
  }
  if (indent.startsWith("  ")) {
    return { next: indent.slice(2), removed: 2 };
  }
  if (indent.startsWith(" ")) {
    return { next: indent.slice(1), removed: 1 };
  }
  return { next: indent, removed: 0 };
}

function indentLevelWidth(indent: string): number {
  let w = 0;
  for (let i = 0; i < indent.length; i++) {
    w += indent[i] === "\t" ? 2 : 1;
  }
  return w;
}

/**
 * Handles pressing Enter inside a Markdown list line:
 * - If the current list line has content: inserts `\n` + matching indent + next marker
 *   (`- `, `* `, `+ `, `- [ ] `, or incremented `N+1. `).
 * - If the current list line is empty:
 *   - If indented (`indentWidth >= 2`): outdents by 2 spaces (or 1 tab).
 *   - If at root: removes the bullet cleanly to exit the list.
 * - Returns `null` if the cursor is not on a list line.
 */
export function handleListEnter(
  text: string,
  selectionStart: number,
  selectionEnd: number,
): ListEnterResult | null {
  const start = Math.max(0, Math.min(selectionStart, text.length));
  const end = Math.max(start, Math.min(selectionEnd, text.length));

  const prevNewline = text.lastIndexOf("\n", start - 1);
  const lineStart = prevNewline === -1 ? 0 : prevNewline + 1;
  const nextNewline = text.indexOf("\n", end);
  const lineEnd = nextNewline === -1 ? text.length : nextNewline;

  const currentLine = text.slice(lineStart, lineEnd);
  const parsed = parseListLine(currentLine);
  if (!parsed) return null;

  const offsetInLine = start - lineStart;
  // If cursor is before the marker finishes (e.g. inside leading indentation), let normal Enter work.
  if (offsetInLine < parsed.indent.length) return null;

  // Check if the entire list line has no content after the marker
  if (parsed.content.trim().length === 0) {
    if (indentLevelWidth(parsed.indent) >= 2) {
      const { next: outdented } = outdentWhitespace(parsed.indent);
      const replacement = `${outdented}${parsed.markerBody}`;
      const nextText =
        text.slice(0, lineStart) + replacement + text.slice(lineEnd);
      return {
        text: nextText,
        cursor: lineStart + replacement.length,
      };
    }

    // At root level: strip the empty bullet cleanly to exit the list
    const nextText = text.slice(0, lineStart) + text.slice(lineEnd);
    return {
      text: nextText,
      cursor: lineStart,
    };
  }

  // Non-empty list line: continue with the next marker at the same indentation
  let nextMarker: string;
  switch (parsed.kind) {
    case "task-unordered":
      nextMarker = `${parsed.indent}${parsed.bullet} [ ] `;
      break;
    case "task-ordered":
      nextMarker = `${parsed.indent}${(parsed.number ?? 1) + 1}${parsed.punct ?? "."} [ ] `;
      break;
    case "ordered":
      nextMarker = `${parsed.indent}${(parsed.number ?? 1) + 1}${parsed.punct ?? "."} `;
      break;
    case "unordered":
    default:
      nextMarker = `${parsed.indent}${parsed.bullet} `;
      break;
  }

  const insertion = `\n${nextMarker}`;
  const nextText = text.slice(0, start) + insertion + text.slice(end);
  return {
    text: nextText,
    cursor: start + insertion.length,
  };
}

/**
 * Indents or outdents the current line (or all lines covered by the selection) by 2 spaces.
 * Activates when at least one affected line is a Markdown list line.
 * Returns updated text and adjusted selection bounds, or `null` if no change applies.
 */
export function handleListIndent(
  text: string,
  selectionStart: number,
  selectionEnd: number,
  direction: "indent" | "outdent",
): ListIndentResult | null {
  const start = Math.max(0, Math.min(selectionStart, text.length));
  const end = Math.max(start, Math.min(selectionEnd, text.length));

  const firstLineStart =
    text.lastIndexOf("\n", start - 1) === -1
      ? 0
      : text.lastIndexOf("\n", start - 1) + 1;

  // If selection ends right after a newline (and is non-empty), don't include the trailing empty line.
  const effectiveEnd =
    end > start && text[end - 1] === "\n" ? end - 1 : end;
  const afterLastNewline = text.indexOf("\n", effectiveEnd);
  const lastLineEnd = afterLastNewline === -1 ? text.length : afterLastNewline;

  const blockSlice = text.slice(firstLineStart, lastLineEnd);
  const lines = blockSlice.split("\n");

  if (!lines.some((line) => isListLine(line))) {
    return null;
  }

  let changed = false;
  let newCursorStart = start;
  let newCursorEnd = end;
  let origLineOffset = firstLineStart;
  let cumulativeDelta = 0;

  const updatedLines = lines.map((line) => {
    const origLineStart = origLineOffset;
    const origLineEnd = origLineStart + line.length;
    const newLineStart = origLineStart + cumulativeDelta;

    let nextLine = line;
    let delta = 0;

    if (direction === "indent") {
      nextLine = `  ${line}`;
      delta = 2;
      changed = true;
    } else {
      if (line.startsWith("\t")) {
        nextLine = line.slice(1);
        delta = -1;
        changed = true;
      } else if (line.startsWith("  ")) {
        nextLine = line.slice(2);
        delta = -2;
        changed = true;
      } else if (line.startsWith(" ")) {
        nextLine = line.slice(1);
        delta = -1;
        changed = true;
      }
    }

    // Adjust selectionStart if it falls on this line
    if (start >= origLineStart && start <= origLineEnd) {
      newCursorStart = Math.max(newLineStart, start + cumulativeDelta + delta);
    }

    // Adjust selectionEnd if it falls on this line
    if (end >= origLineStart && end <= origLineEnd) {
      newCursorEnd = Math.max(newLineStart, end + cumulativeDelta + delta);
    }

    cumulativeDelta += delta;
    origLineOffset = origLineEnd + 1; // +1 for "\n"
    return nextLine;
  });

  if (!changed) return null;

  // Handle case where original end was on the trailing newline after lastLineEnd
  if (end > lastLineEnd) {
    newCursorEnd = end + cumulativeDelta;
  }
  if (newCursorEnd < newCursorStart) {
    newCursorEnd = newCursorStart;
  }

  const nextText =
    text.slice(0, firstLineStart) +
    updatedLines.join("\n") +
    text.slice(lastLineEnd);

  return {
    text: nextText,
    cursorStart: newCursorStart,
    cursorEnd: newCursorEnd,
  };
}

/**
 * Detects when a single newline was just typed on mobile (where `onKeyPress`
 * is unreliable on Android Gboard IME) and applies `handleListEnter` cleanly.
 */
export function handleMobileListAutoContinue(
  prevText: string,
  nextText: string,
  prevCursor?: number,
): ListEnterResult | null {
  if (nextText === prevText) return null;

  // Fast path when prevCursor accurately pinpoints a single inserted newline
  if (
    prevCursor !== undefined &&
    prevCursor >= 0 &&
    prevCursor <= prevText.length
  ) {
    const withLf = `${prevText.slice(0, prevCursor)}\n${prevText.slice(prevCursor)}`;
    if (nextText === withLf) {
      return handleListEnter(prevText, prevCursor, prevCursor);
    }
    const withCrLf = `${prevText.slice(0, prevCursor)}\r\n${prevText.slice(prevCursor)}`;
    if (nextText === withCrLf) {
      return handleListEnter(prevText, prevCursor, prevCursor);
    }
  }

  // Diff common prefix & suffix to detect single newline insertion (even with selection replacement)
  let prefix = 0;
  const minLen = Math.min(prevText.length, nextText.length);
  while (prefix < minLen && prevText[prefix] === nextText[prefix]) {
    prefix++;
  }

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    prevText[prevText.length - 1 - suffix] ===
      nextText[nextText.length - 1 - suffix]
  ) {
    suffix++;
  }

  const inserted = nextText.slice(prefix, nextText.length - suffix);
  if (inserted !== "\n" && inserted !== "\r\n") {
    return null;
  }

  const replacedStart = prefix;
  const replacedEnd = prevText.length - suffix;
  return handleListEnter(prevText, replacedStart, replacedEnd);
}
