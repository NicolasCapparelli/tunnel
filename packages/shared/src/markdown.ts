/**
 * Zero-dependency, XSS-safe Markdown AST parser and checkbox toggle engine
 * shared across Quanta desktop and mobile renderers.
 */

export type MarkdownInline =
  | { type: "text"; text: string }
  | { type: "bold"; children: MarkdownInline[] }
  | { type: "italic"; children: MarkdownInline[] }
  | { type: "boldItalic"; children: MarkdownInline[] }
  | { type: "strike"; children: MarkdownInline[] }
  | { type: "code"; code: string }
  | { type: "link"; label: string; url: string; inlines: MarkdownInline[] };

export type TableAlign = "left" | "center" | "right" | null;

export interface MarkdownListItem {
  inlines: MarkdownInline[];
  checked: boolean | null;
  checkboxIndex?: number;
  children: MarkdownBlock[];
}

export type MarkdownBlock =
  | { type: "heading"; level: 1 | 2 | 3 | 4 | 5 | 6; inlines: MarkdownInline[] }
  | { type: "paragraph"; inlines: MarkdownInline[] }
  | { type: "code"; language: string; code: string }
  | { type: "blockquote"; blocks: MarkdownBlock[] }
  | { type: "list"; ordered: boolean; start: number; items: MarkdownListItem[] }
  | {
      type: "table";
      headers: MarkdownInline[][];
      alignments: TableAlign[];
      rows: MarkdownInline[][][];
    }
  | { type: "hr" };

const SAFE_URL_PROTOCOLS = new Set(["http:", "https:", "mailto:", "quanta:"]);

/**
 * Validates and normalizes a URL for Markdown links.
 * Rejects javascript:, data:, vbscript:, file:, and any non-allowlisted scheme.
 */
export function sanitizeMarkdownUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed) return null;
  // Strip control characters / embedded whitespace that browsers might ignore in scheme parsing.
  const cleaned = trimmed.replace(/[\u0000-\u001f\u007f]+/g, "");
  if (!cleaned) return null;

  const schemeMatch = /^([a-zA-Z][a-zA-Z0-9+.-]*):/.exec(cleaned);
  if (!schemeMatch) return null;

  const protocol = `${schemeMatch[1].toLowerCase()}:`;
  if (!SAFE_URL_PROTOCOLS.has(protocol)) return null;

  if (protocol === "http:" || protocol === "https:") {
    if (!/^https?:\/\/[^\s<>]+$/i.test(cleaned)) return null;
  }
  return cleaned;
}

interface ParseState {
  nextCheckboxIndex: number;
}

function indentWidth(ws: string): number {
  let width = 0;
  for (let i = 0; i < ws.length; i++) {
    width += ws[i] === "\t" ? 2 : 1;
  }
  return width;
}

const FENCE_OPEN_RE = /^([ \t]{0,3})(`{3,}|~{3,})([^\r\n]*)$/;
const HEADING_RE = /^[ \t]{0,3}(#{1,6})(?:[ \t]+(.*?))?[ \t]*#*$/;
const HR_RE = /^[ \t]{0,3}(?:(\*[ \t]*){3,}|(-[ \t]*){3,}|(_[ \t]*){3,})$/;
const BLOCKQUOTE_RE = /^[ \t]{0,3}>[ \t]?(.*)$/;
const LIST_ITEM_RE = /^([ \t]*)([-*+]|(\d{1,9})[.)])(?:[ \t]+(.*)|[ \t]*)$/;
const TASK_PREFIX_RE = /^\[([ xX])\](?:[ \t]+(.*)|[ \t]*)$/;

function isFenceClose(line: string, fenceChar: string, fenceLen: number): boolean {
  const m = /^[ \t]{0,3}(`{3,}|~{3,})[ \t]*$/.exec(line);
  if (!m) return false;
  return m[1][0] === fenceChar && m[1].length >= fenceLen;
}

function splitTableRow(line: string): string[] {
  let trimmed = line.trim();
  if (trimmed.startsWith("|")) trimmed = trimmed.slice(1);
  if (trimmed.endsWith("|") && !trimmed.endsWith("\\|")) {
    trimmed = trimmed.slice(0, -1);
  }
  const cells: string[] = [];
  let current = "";
  for (let i = 0; i < trimmed.length; i++) {
    if (trimmed[i] === "\\" && i + 1 < trimmed.length && trimmed[i + 1] === "|") {
      current += "|";
      i++;
    } else if (trimmed[i] === "|") {
      cells.push(current.trim());
      current = "";
    } else {
      current += trimmed[i];
    }
  }
  cells.push(current.trim());
  return cells;
}

function parseTableSeparator(line: string): TableAlign[] | null {
  if (!line.includes("|")) return null;
  const cells = splitTableRow(line);
  if (cells.length === 0) return null;
  const alignments: TableAlign[] = [];
  for (const cell of cells) {
    if (!/^:?-{3,}:?$/.test(cell)) return null;
    const left = cell.startsWith(":");
    const right = cell.endsWith(":");
    if (left && right) alignments.push("center");
    else if (right) alignments.push("right");
    else if (left) alignments.push("left");
    else alignments.push(null);
  }
  return alignments;
}

function isTableStart(lines: string[], index: number): TableAlign[] | null {
  if (index + 1 >= lines.length) return null;
  const headerLine = lines[index];
  const sepLine = lines[index + 1];
  if (!headerLine.includes("|")) return null;
  const alignments = parseTableSeparator(sepLine);
  if (!alignments) return null;
  const headerCells = splitTableRow(headerLine);
  if (headerCells.length === 0 || headerCells.length !== alignments.length) {
    return null;
  }
  return alignments;
}

function isBlockBoundary(lines: string[], index: number): boolean {
  const line = lines[index];
  if (line.trim() === "") return true;
  if (FENCE_OPEN_RE.test(line)) return true;
  if (HEADING_RE.test(line)) return true;
  if (HR_RE.test(line)) return true;
  if (BLOCKQUOTE_RE.test(line)) return true;
  if (LIST_ITEM_RE.test(line)) return true;
  if (isTableStart(lines, index) !== null) return true;
  return false;
}

function parseListBlock(
  lines: string[],
  startIndex: number,
  baseIndent: number,
  ordered: boolean,
  state: ParseState,
): { block: Extract<MarkdownBlock, { type: "list" }>; nextIndex: number } {
  const items: MarkdownListItem[] = [];
  let i = startIndex;
  let startNum = 1;
  let capturedStart = false;

  while (i < lines.length) {
    const line = lines[i];
    if (line.trim() === "") {
      // Peek past blank lines to see if the same list continues
      let look = i + 1;
      while (look < lines.length && lines[look].trim() === "") look++;
      if (look >= lines.length) break;
      const nextMatch = LIST_ITEM_RE.exec(lines[look]);
      if (!nextMatch) break;
      const nextIndent = indentWidth(nextMatch[1]);
      const nextOrdered = Boolean(nextMatch[3]);
      if (nextIndent === baseIndent && nextOrdered === ordered) {
        i = look;
        continue;
      }
      break;
    }

    const match = LIST_ITEM_RE.exec(line);
    if (!match) break;

    const itemIndent = indentWidth(match[1]);
    const itemOrdered = Boolean(match[3]);

    if (itemIndent < baseIndent) break;
    if (itemIndent > baseIndent) {
      // Stray deeper list item when there's a previous item: attach to previous item
      if (items.length === 0) break;
      const nested = parseListBlock(lines, i, itemIndent, itemOrdered, state);
      items[items.length - 1].children.push(nested.block);
      i = nested.nextIndex;
      continue;
    }
    if (itemOrdered !== ordered) break;

    if (!capturedStart) {
      startNum = itemOrdered ? Math.max(1, Number(match[3]) || 1) : 1;
      capturedStart = true;
    }

    let rawContent = match[4] ?? "";
    let checked: boolean | null = null;
    let checkboxIndex: number | undefined;

    const taskMatch = TASK_PREFIX_RE.exec(rawContent);
    if (taskMatch) {
      checked = taskMatch[1].toLowerCase() === "x";
      checkboxIndex = state.nextCheckboxIndex++;
      rawContent = taskMatch[2] ?? "";
    }

    i++;
    const continuationLines: string[] = [rawContent];
    const children: MarkdownBlock[] = [];

    while (i < lines.length) {
      const nextLine = lines[i];
      if (nextLine.trim() === "") {
        // Check if a nested list follows the blank line
        let look = i + 1;
        while (look < lines.length && lines[look].trim() === "") look++;
        if (look < lines.length) {
          const lookMatch = LIST_ITEM_RE.exec(lines[look]);
          if (lookMatch && indentWidth(lookMatch[1]) > baseIndent) {
            i = look;
            continue;
          }
        }
        break;
      }

      const childListMatch = LIST_ITEM_RE.exec(nextLine);
      if (childListMatch) {
        const childIndent = indentWidth(childListMatch[1]);
        if (childIndent > baseIndent) {
          const nested = parseListBlock(
            lines,
            i,
            childIndent,
            Boolean(childListMatch[3]),
            state,
          );
          children.push(nested.block);
          i = nested.nextIndex;
          continue;
        }
        // Same or shallower list item terminates this item
        break;
      }

      // Check for indented continuation text belonging to this list item
      const leadingWs = /^([ \t]*)/.exec(nextLine)?.[1] ?? "";
      if (
        indentWidth(leadingWs) >= baseIndent + 2 &&
        !FENCE_OPEN_RE.test(nextLine.trim()) &&
        !HR_RE.test(nextLine)
      ) {
        continuationLines.push(nextLine.trim());
        i++;
        continue;
      }

      break;
    }

    const itemText = continuationLines
      .filter((part, idx) => idx === 0 || part.length > 0)
      .join("\n")
      .trim();

    items.push({
      inlines: parseInlineMarkdown(itemText),
      checked,
      ...(checkboxIndex !== undefined ? { checkboxIndex } : {}),
      children,
    });
  }

  return {
    block: {
      type: "list",
      ordered,
      start: startNum,
      items,
    },
    nextIndex: i,
  };
}

function parseBlocks(lines: string[], state: ParseState): MarkdownBlock[] {
  const blocks: MarkdownBlock[] = [];
  let i = 0;

  while (i < lines.length) {
    const line = lines[i];

    // Skip blank lines
    if (line.trim() === "") {
      i++;
      continue;
    }

    // Fenced code block
    const fenceMatch = FENCE_OPEN_RE.exec(line);
    if (fenceMatch) {
      const fence = fenceMatch[2];
      const fenceChar = fence[0];
      const fenceLen = fence.length;
      const language = fenceMatch[3].trim().split(/\s+/)[0] ?? "";
      const codeLines: string[] = [];
      i++;
      while (i < lines.length && !isFenceClose(lines[i], fenceChar, fenceLen)) {
        codeLines.push(lines[i]);
        i++;
      }
      if (i < lines.length) i++; // consume closing fence
      blocks.push({
        type: "code",
        language,
        code: codeLines.join("\n"),
      });
      continue;
    }

    // Table (check before HR because separator uses ---)
    const tableAligns = isTableStart(lines, i);
    if (tableAligns) {
      const headers = splitTableRow(lines[i]).map((cell) =>
        parseInlineMarkdown(cell),
      );
      i += 2; // consume header + separator
      const rows: MarkdownInline[][][] = [];
      while (i < lines.length) {
        const rowLine = lines[i];
        if (rowLine.trim() === "" || !rowLine.includes("|")) break;
        if (FENCE_OPEN_RE.test(rowLine) || HEADING_RE.test(rowLine)) break;
        const rawCells = splitTableRow(rowLine);
        const normalized: MarkdownInline[][] = [];
        for (let col = 0; col < headers.length; col++) {
          normalized.push(parseInlineMarkdown(rawCells[col] ?? ""));
        }
        rows.push(normalized);
        i++;
      }
      blocks.push({
        type: "table",
        headers,
        alignments: tableAligns,
        rows,
      });
      continue;
    }

    // Horizontal rule
    if (HR_RE.test(line)) {
      blocks.push({ type: "hr" });
      i++;
      continue;
    }

    // ATX Heading (H1-H6)
    const headingMatch = HEADING_RE.exec(line);
    if (headingMatch) {
      const level = Math.min(6, Math.max(1, headingMatch[1].length)) as
        | 1
        | 2
        | 3
        | 4
        | 5
        | 6;
      const content = (headingMatch[2] ?? "").replace(/[ \t]+#+[ \t]*$/, "").trim();
      blocks.push({
        type: "heading",
        level,
        inlines: parseInlineMarkdown(content),
      });
      i++;
      continue;
    }

    // Blockquote (supports nested blocks including lists & nested quotes)
    if (BLOCKQUOTE_RE.test(line)) {
      const quoteLines: string[] = [];
      while (i < lines.length) {
        const qm = BLOCKQUOTE_RE.exec(lines[i]);
        if (!qm) break;
        quoteLines.push(qm[1]);
        i++;
      }
      blocks.push({
        type: "blockquote",
        blocks: parseBlocks(quoteLines, state),
      });
      continue;
    }

    // List (ordered, unordered, task items, nested levels)
    const listMatch = LIST_ITEM_RE.exec(line);
    if (listMatch) {
      const baseIndent = indentWidth(listMatch[1]);
      const ordered = Boolean(listMatch[3]);
      const parsed = parseListBlock(lines, i, baseIndent, ordered, state);
      blocks.push(parsed.block);
      i = parsed.nextIndex;
      continue;
    }

    // Paragraph (coalesces consecutive non-boundary lines)
    const paraLines: string[] = [line];
    i++;
    while (i < lines.length && !isBlockBoundary(lines, i)) {
      paraLines.push(lines[i]);
      i++;
    }
    blocks.push({
      type: "paragraph",
      inlines: parseInlineMarkdown(paraLines.join("\n")),
    });
  }

  return blocks;
}

/**
 * Parses Markdown source into a safe AST of MarkdownBlock nodes.
 */
export function parseMarkdown(input: string): MarkdownBlock[] {
  if (!input) return [];
  const normalized = input.replace(/\r\n?/g, "\n");
  const lines = normalized.split("\n");
  return parseBlocks(lines, { nextCheckboxIndex: 0 });
}

function pushTextToken(tokens: MarkdownInline[], text: string): void {
  if (!text) return;
  const last = tokens[tokens.length - 1];
  if (last && last.type === "text") {
    last.text += text;
  } else {
    tokens.push({ type: "text", text });
  }
}

function isWordChar(ch: string | undefined): boolean {
  return Boolean(ch && /[a-zA-Z0-9]/.test(ch));
}

function findMatchingDelimiter(
  text: string,
  from: number,
  delimiter: string,
  requireWordBoundary = false,
): number {
  let idx = from;
  while (idx < text.length) {
    if (text[idx] === "\\") {
      idx += 2;
      continue;
    }
    if (text.startsWith(delimiter, idx)) {
      const before = text[idx - 1];
      const after = text[idx + delimiter.length];
      // Closing delimiter must not be preceded by whitespace and for `_` must not be followed by a word char.
      if (
        before &&
        !/\s/.test(before) &&
        (!requireWordBoundary || !isWordChar(after))
      ) {
        return idx;
      }
    }
    idx++;
  }
  return -1;
}

function trimAutoLinkUrl(raw: string): { url: string; trailing: string } {
  let end = raw.length;
  while (end > 0) {
    const ch = raw[end - 1];
    if (/[.,;:!?]/.test(ch)) {
      end--;
      continue;
    }
    if (ch === ")") {
      const slice = raw.slice(0, end);
      const opens = (slice.match(/\(/g) ?? []).length;
      const closes = (slice.match(/\)/g) ?? []).length;
      if (closes > opens) {
        end--;
        continue;
      }
    }
    if (ch === "]") {
      const slice = raw.slice(0, end);
      const opens = (slice.match(/\[/g) ?? []).length;
      const closes = (slice.match(/\]/g) ?? []).length;
      if (closes > opens) {
        end--;
        continue;
      }
    }
    break;
  }
  return {
    url: raw.slice(0, end),
    trailing: raw.slice(end),
  };
}

/**
 * Parses inline Markdown syntax into XSS-safe MarkdownInline tokens.
 * Supports bold, italic, boldItalic, strikethrough, inline code,
 * markdown links `[label](url)`, and bare auto-linked `http(s)://` URLs.
 */
export function parseInlineMarkdown(text: string): MarkdownInline[] {
  if (!text) return [];
  const tokens: MarkdownInline[] = [];
  let i = 0;

  while (i < text.length) {
    const ch = text[i];

    // Backslash escape for punctuation
    if (ch === "\\" && i + 1 < text.length && /[\\`*_{}[\]()#+\-.!~|>]/.test(text[i + 1])) {
      pushTextToken(tokens, text[i + 1]);
      i += 2;
      continue;
    }

    // Inline code span: `...` or ``...``
    if (ch === "`") {
      let tickLen = 1;
      while (text[i + tickLen] === "`") tickLen++;
      const delim = "`".repeat(tickLen);
      const closeIdx = text.indexOf(delim, i + tickLen);
      if (closeIdx !== -1) {
        let code = text.slice(i + tickLen, closeIdx);
        if (code.length >= 2 && code.startsWith(" ") && code.endsWith(" ") && code.trim().length > 0) {
          code = code.slice(1, -1);
        }
        tokens.push({ type: "code", code });
        i = closeIdx + tickLen;
        continue;
      }
      pushTextToken(tokens, delim);
      i += tickLen;
      continue;
    }

    // Markdown link: [label](url)
    if (ch === "[") {
      // Find matching closing ] allowing nested brackets or inline code
      let depth = 1;
      let closeBracket = -1;
      for (let j = i + 1; j < text.length; j++) {
        if (text[j] === "\\") {
          j++;
          continue;
        }
        if (text[j] === "[") depth++;
        else if (text[j] === "]") {
          depth--;
          if (depth === 0) {
            closeBracket = j;
            break;
          }
        }
      }
      if (closeBracket !== -1 && text[closeBracket + 1] === "(") {
        // Find matching closing ) allowing balanced parens inside URL
        let parenDepth = 1;
        let closeParen = -1;
        for (let j = closeBracket + 2; j < text.length; j++) {
          if (text[j] === "\\") {
            j++;
            continue;
          }
          if (text[j] === "(") parenDepth++;
          else if (text[j] === ")") {
            parenDepth--;
            if (parenDepth === 0) {
              closeParen = j;
              break;
            }
          }
        }
        if (closeParen !== -1) {
          const rawLabel = text.slice(i + 1, closeBracket);
          const rawUrl = text.slice(closeBracket + 2, closeParen).trim();
          // Strip optional title part: url "title"
          const urlPart = rawUrl.split(/\s+/)[0] ?? "";
          const safeUrl = sanitizeMarkdownUrl(urlPart);
          if (safeUrl) {
            tokens.push({
              type: "link",
              label: rawLabel || safeUrl,
              url: safeUrl,
              inlines: parseInlineMarkdown(rawLabel || safeUrl),
            });
          } else {
            // Unsafe URL scheme (e.g. javascript:) — degrade to harmless plain text.
            pushTextToken(tokens, rawLabel);
          }
          i = closeParen + 1;
          continue;
        }
      }
    }

    // Bare auto-linked http:// or https:// URL
    if (
      (ch === "h" || ch === "H") &&
      (i === 0 || /[\s([{"']/.test(text[i - 1])) &&
      /^https?:\/\/[^\s<>]+/i.test(text.slice(i))
    ) {
      const m = /^https?:\/\/[^\s<>]+/i.exec(text.slice(i));
      if (m) {
        const { url, trailing } = trimAutoLinkUrl(m[0]);
        const safeUrl = sanitizeMarkdownUrl(url);
        if (safeUrl) {
          tokens.push({
            type: "link",
            label: safeUrl,
            url: safeUrl,
            inlines: [{ type: "text", text: safeUrl }],
          });
          if (trailing) pushTextToken(tokens, trailing);
          i += m[0].length;
          continue;
        }
      }
    }

    // Bold + Italic: ***...*** or ___...___
    if (text.startsWith("***", i) || text.startsWith("___", i)) {
      const delim = text.slice(i, i + 3);
      const isUnderscore = delim[0] === "_";
      const prevChar = i > 0 ? text[i - 1] : undefined;
      const nextChar = text[i + 3];
      if (
        nextChar &&
        !/\s/.test(nextChar) &&
        (!isUnderscore || !isWordChar(prevChar))
      ) {
        const closeIdx = findMatchingDelimiter(text, i + 3, delim, isUnderscore);
        if (closeIdx !== -1 && closeIdx > i + 3) {
          tokens.push({
            type: "boldItalic",
            children: parseInlineMarkdown(text.slice(i + 3, closeIdx)),
          });
          i = closeIdx + 3;
          continue;
        }
      }
    }

    // Bold: **...** or __...__
    if (text.startsWith("**", i) || text.startsWith("__", i)) {
      const delim = text.slice(i, i + 2);
      const isUnderscore = delim[0] === "_";
      const prevChar = i > 0 ? text[i - 1] : undefined;
      const nextChar = text[i + 2];
      if (
        nextChar &&
        !/\s/.test(nextChar) &&
        (!isUnderscore || !isWordChar(prevChar))
      ) {
        const closeIdx = findMatchingDelimiter(text, i + 2, delim, isUnderscore);
        if (closeIdx !== -1 && closeIdx > i + 2) {
          tokens.push({
            type: "bold",
            children: parseInlineMarkdown(text.slice(i + 2, closeIdx)),
          });
          i = closeIdx + 2;
          continue;
        }
      }
    }

    // Strikethrough: ~~...~~
    if (text.startsWith("~~", i)) {
      const nextChar = text[i + 2];
      if (nextChar && !/\s/.test(nextChar)) {
        const closeIdx = findMatchingDelimiter(text, i + 2, "~~", false);
        if (closeIdx !== -1 && closeIdx > i + 2) {
          tokens.push({
            type: "strike",
            children: parseInlineMarkdown(text.slice(i + 2, closeIdx)),
          });
          i = closeIdx + 2;
          continue;
        }
      }
    }

    // Italic: *...* or _..._
    if (ch === "*" || ch === "_") {
      const isUnderscore = ch === "_";
      const prevChar = i > 0 ? text[i - 1] : undefined;
      const nextChar = text[i + 1];
      if (
        nextChar &&
        nextChar !== ch &&
        !/\s/.test(nextChar) &&
        (!isUnderscore || !isWordChar(prevChar))
      ) {
        const closeIdx = findMatchingDelimiter(text, i + 1, ch, isUnderscore);
        if (closeIdx !== -1 && closeIdx > i + 1) {
          tokens.push({
            type: "italic",
            children: parseInlineMarkdown(text.slice(i + 1, closeIdx)),
          });
          i = closeIdx + 1;
          continue;
        }
      }
    }

    pushTextToken(tokens, ch);
    i++;
  }

  return tokens;
}

const CHECKBOX_LINE_RE =
  /^((?:[ \t]{0,3}>[ \t]?)*[ \t]*(?:[-*+]|\d{1,9}[.)])[ \t]+\[)([ xX])(\](?:[ \t].*|[ \t]*))$/;

/**
 * Toggles the exact 0-based Nth Markdown task list checkbox (`- [ ]`, `* [x]`, `+ [ ]`, `1. [ ]`)
 * in the raw Markdown string without modifying any other characters or line endings.
 * Skips checkboxes inside fenced code blocks to match `parseMarkdown` indexing.
 */
export function toggleMarkdownCheckbox(
  source: string,
  checkboxIndex: number,
): string {
  if (checkboxIndex < 0 || !source) return source;

  // Split preserving exact line endings (\r\n, \r, \n)
  const parts = source.split(/(\r\n|\n|\r)/);
  let seen = 0;
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (let idx = 0; idx < parts.length; idx += 2) {
    const line = parts[idx];
    const strippedQuote = line.replace(/^(?:[ \t]{0,3}>[ \t]?)+/, "");

    if (!inFence) {
      const open = FENCE_OPEN_RE.exec(strippedQuote);
      if (open) {
        inFence = true;
        fenceChar = open[2][0];
        fenceLen = open[2].length;
        continue;
      }
    } else {
      if (isFenceClose(strippedQuote, fenceChar, fenceLen)) {
        inFence = false;
      }
      continue;
    }

    const m = CHECKBOX_LINE_RE.exec(line);
    if (!m) continue;

    if (seen === checkboxIndex) {
      const nextMark = m[2].toLowerCase() === "x" ? " " : "x";
      parts[idx] = `${m[1]}${nextMark}${m[3]}`;
      return parts.join("");
    }
    seen++;
  }

  return source;
}

/**
 * Counts task checkboxes in Markdown source (ignoring fenced code blocks).
 */
export function countMarkdownCheckboxes(source: string): {
  total: number;
  checked: number;
} {
  if (!source) return { total: 0, checked: 0 };
  const lines = source.replace(/\r\n?/g, "\n").split("\n");
  let total = 0;
  let checked = 0;
  let inFence = false;
  let fenceChar = "";
  let fenceLen = 0;

  for (const line of lines) {
    const strippedQuote = line.replace(/^(?:[ \t]{0,3}>[ \t]?)+/, "");
    if (!inFence) {
      const open = FENCE_OPEN_RE.exec(strippedQuote);
      if (open) {
        inFence = true;
        fenceChar = open[2][0];
        fenceLen = open[2].length;
        continue;
      }
    } else {
      if (isFenceClose(strippedQuote, fenceChar, fenceLen)) {
        inFence = false;
      }
      continue;
    }

    const m = CHECKBOX_LINE_RE.exec(line);
    if (m) {
      total++;
      if (m[2].toLowerCase() === "x") checked++;
    }
  }
  return { total, checked };
}
