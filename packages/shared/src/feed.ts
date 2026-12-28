import type { ProjectTreeNode, QuantaRouteRecord, SectionRecord } from "./quanta";

/**
 * Compact timestamp for a quanta: only as much date as is needed to place it.
 * Today shows the time alone, so recent items carry the least extra text.
 */
export function formatWhen(timestamp: number, now = Date.now(), locale?: string): string {
  const date = new Date(timestamp);
  const today = new Date(now);
  const time = date.toLocaleTimeString(locale, { hour: "numeric", minute: "2-digit" });
  if (date.toDateString() === today.toDateString()) return time;
  const yesterday = new Date(today.getFullYear(), today.getMonth(), today.getDate() - 1);
  if (date.toDateString() === yesterday.toDateString()) return `Yesterday, ${time}`;
  const sameYear = date.getFullYear() === today.getFullYear();
  const day = date.toLocaleDateString(locale, {
    month: "short",
    day: "numeric",
    ...(sameYear ? {} : { year: "numeric" }),
  });
  return sameYear ? `${day}, ${time}` : day;
}

export function groupRoutesByQuanta(
  routes: readonly QuantaRouteRecord[],
): Map<string, QuantaRouteRecord[]> {
  const map = new Map<string, QuantaRouteRecord[]>();
  for (const route of routes) {
    const list = map.get(route.quantaId);
    if (list) list.push(route);
    else map.set(route.quantaId, [route]);
  }
  return map;
}

/**
 * Where a quanta lives, leaving out whatever the open view already says: the open project itself,
 * its default section, and the section being filtered on.
 */
export function quantaPlaceLabels(options: {
  routes: readonly QuantaRouteRecord[];
  projectNodes: ReadonlyMap<string, ProjectTreeNode>;
  sectionById: ReadonlyMap<string, SectionRecord>;
  openProjectId?: string | null;
  sectionFiltered?: boolean;
}): string[] {
  const labels: string[] = [];
  for (const route of options.routes) {
    const node = options.projectNodes.get(route.projectId);
    if (!node) continue;
    const section = options.sectionById.get(route.sectionId)?.name;
    const isDefault =
      !section ||
      section.toLowerCase() === node.project.defaultSectionName.toLowerCase();
    if (route.projectId === options.openProjectId) {
      if (!isDefault && !options.sectionFiltered) labels.push(`/${section}`);
      continue;
    }
    labels.push(`@${node.project.name}${isDefault ? "" : ` /${section}`}`);
  }
  return [...new Set(labels)];
}

export interface TextPart {
  text: string;
  url?: string;
}

/** Splits text into plain runs and http(s) links; joining the parts gives back the exact text. */
export function splitLinks(text: string): TextPart[] {
  const parts: TextPart[] = [];
  let last = 0;
  for (const match of text.matchAll(/https?:\/\/[^\s<>"]+/gi)) {
    let url = match[0];
    // Punctuation that ends the sentence isn't part of the link; a closing bracket is only
    // when the link itself opened it.
    for (;;) {
      const end = url[url.length - 1];
      if (/[.,;:!?'*_]/.test(end)) url = url.slice(0, -1);
      else if (end === ")" && url.split(")").length > url.split("(").length)
        url = url.slice(0, -1);
      else if (end === "]" && url.split("]").length > url.split("[").length)
        url = url.slice(0, -1);
      else break;
    }
    if (!/^https?:\/\/[^/]/i.test(url)) continue;
    if (match.index > last) parts.push({ text: text.slice(last, match.index) });
    parts.push({ text: url, url });
    last = match.index + url.length;
  }
  if (last < text.length) parts.push({ text: text.slice(last) });
  return parts;
}
