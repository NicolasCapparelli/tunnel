import {
  buildProjectTree,
  isQuantaExpired,
  type ProjectRecord,
  type QuantaKind,
  type QuantaRecord,
  type QuantaRouteRecord,
  type SectionRecord,
} from "./quanta";
import { countMarkdownCheckboxes } from "./markdown";

export type SearchHasFilter = "image" | "file" | "audio" | "task";

export interface ParsedSearchQuery {
  raw: string;
  terms: string[];
  has: SearchHasFilter[];
  isPinned: boolean;
  inProject: string | null;
  fromDevice: string | null;
  types: QuantaKind[];
  hasOperators: boolean;
}

export interface SearchCommandDefinition {
  id: string;
  label: string;
  description?: string;
  shortcut?: string;
  keywords?: readonly string[];
}

export interface ProjectSearchResult {
  kind: "project";
  id: string;
  project: ProjectRecord;
  fullPath: string;
  isSubproject: boolean;
  locked: boolean;
  score: number;
}

export interface SectionSearchResult {
  kind: "section";
  id: string;
  section: SectionRecord;
  project: ProjectRecord;
  projectFullPath: string;
  locked: boolean;
  score: number;
}

export interface QuantaSearchResult {
  kind: "quanta";
  id: string;
  quanta: QuantaRecord;
  projectId: string | null;
  projectName: string | null;
  sectionId: string | null;
  sectionName: string | null;
  snippet: string;
  matchedAttachmentName?: string;
  score: number;
}

export interface CommandSearchResult {
  kind: "command";
  id: string;
  command: SearchCommandDefinition;
  score: number;
}

export type UniversalSearchResult =
  | ProjectSearchResult
  | SectionSearchResult
  | QuantaSearchResult
  | CommandSearchResult;

export interface UniversalSearchOptions {
  query: string;
  projects: readonly ProjectRecord[];
  sections: readonly SectionRecord[];
  quanta: readonly QuantaRecord[];
  routes: readonly QuantaRouteRecord[];
  commands?: readonly SearchCommandDefinition[];
  unlockedProjectIds?: ReadonlySet<string> | readonly string[];
  includeExpired?: boolean;
  includeCompleted?: boolean;
  limitPerGroup?: number;
  now?: number;
}

export interface UniversalSearchResponse {
  parsed: ParsedSearchQuery;
  projects: ProjectSearchResult[];
  sections: SectionSearchResult[];
  quanta: QuantaSearchResult[];
  commands: CommandSearchResult[];
}

const VALID_KINDS = new Set<QuantaKind>([
  "note",
  "task",
  "ephemeral",
  "decision",
  "question",
  "idea",
  "snippet",
  "link",
]);

function normalizeHasFilter(val: string): SearchHasFilter | null {
  const lower = val.toLowerCase();
  if (lower === "image" || lower === "images" || lower === "img") return "image";
  if (lower === "file" || lower === "files" || lower === "attachment") return "file";
  if (lower === "audio" || lower === "voice") return "audio";
  if (lower === "task" || lower === "tasks" || lower === "checkbox" || lower === "todo") {
    return "task";
  }
  return null;
}

/**
 * Tokenizes a raw search string while preserving quoted values such as
 * `in:@"My Project"` or `"exact phrase"`.
 */
function tokenizeSearch(raw: string): string[] {
  const tokens: string[] = [];
  let i = 0;
  while (i < raw.length) {
    while (i < raw.length && /\s/.test(raw[i])) i++;
    if (i >= raw.length) break;

    let token = "";
    let inQuotes = false;
    while (i < raw.length) {
      const ch = raw[i];
      if (ch === '"') {
        inQuotes = !inQuotes;
        i++;
        continue;
      }
      if (!inQuotes && /\s/.test(ch)) break;
      token += ch;
      i++;
    }
    if (token) tokens.push(token);
  }
  return tokens;
}

/**
 * Parses a Quanta universal search query with operators:
 * `has:image|file|audio|task`, `is:pinned`, `in:@ProjectName`,
 * `from:DeviceName`, `type:task|ephemeral|decision|question|idea|snippet|link`.
 */
export function parseSearchQuery(raw: string): ParsedSearchQuery {
  const tokens = tokenizeSearch(raw.trim());
  const terms: string[] = [];
  const hasSet = new Set<SearchHasFilter>();
  const typeSet = new Set<QuantaKind>();
  let isPinned = false;
  let inProject: string | null = null;
  let fromDevice: string | null = null;
  let hasOperators = false;

  for (const token of tokens) {
    const colonIdx = token.indexOf(":");
    if (colonIdx > 0) {
      const key = token.slice(0, colonIdx).toLowerCase();
      const value = token.slice(colonIdx + 1).trim();

      if (key === "has" && value) {
        const mapped = normalizeHasFilter(value);
        if (mapped) {
          hasSet.add(mapped);
          hasOperators = true;
          continue;
        }
      } else if (key === "is" && value) {
        if (value.toLowerCase() === "pinned" || value.toLowerCase() === "pin") {
          isPinned = true;
          hasOperators = true;
          continue;
        }
      } else if (key === "in" && value) {
        const cleaned = value.replace(/^@+/, "").trim();
        if (cleaned) {
          inProject = cleaned;
          hasOperators = true;
          continue;
        }
      } else if (key === "from" && value) {
        fromDevice = value;
        hasOperators = true;
        continue;
      } else if (key === "type" && value) {
        const kind = value.toLowerCase() as QuantaKind;
        if (VALID_KINDS.has(kind)) {
          typeSet.add(kind);
          hasOperators = true;
          continue;
        }
      }
    }

    terms.push(token);
  }

  return {
    raw,
    terms,
    has: Array.from(hasSet),
    isPinned,
    inProject,
    fromDevice,
    types: Array.from(typeSet),
    hasOperators,
  };
}

function scoreFieldMatch(field: string, terms: readonly string[]): number {
  if (terms.length === 0) return 10;
  const lower = field.toLowerCase();
  let score = 0;

  for (const term of terms) {
    const t = term.toLowerCase();
    const idx = lower.indexOf(t);
    if (idx === -1) return 0;

    if (lower === t) score += 120;
    else if (idx === 0) score += 80;
    else if (/[\s/_\-@.]/.test(lower[idx - 1])) score += 55;
    else score += 30;
  }

  return score;
}

function buildSnippet(text: string, terms: readonly string[], maxLen = 140): string {
  const flat = text.replace(/\s+/g, " ").trim();
  if (!flat) return "";
  if (flat.length <= maxLen) return flat;

  let firstIdx = -1;
  const lower = flat.toLowerCase();
  for (const term of terms) {
    const idx = lower.indexOf(term.toLowerCase());
    if (idx !== -1 && (firstIdx === -1 || idx < firstIdx)) {
      firstIdx = idx;
    }
  }

  if (firstIdx <= 36) {
    return `${flat.slice(0, maxLen - 1).trimEnd()}…`;
  }

  const windowStart = Math.max(0, firstIdx - 36);
  const slice = flat.slice(windowStart, windowStart + maxLen - 2).trim();
  const suffix = windowStart + maxLen - 2 < flat.length ? "…" : "";
  return `…${slice}${suffix}`;
}

function computeLockedProjectIds(
  projects: readonly ProjectRecord[],
  unlocked: ReadonlySet<string>,
): Set<string> {
  const byId = new Map(projects.map((p) => [p.id, p]));
  const lockedIds = new Set<string>();

  for (const project of projects) {
    let cursor: ProjectRecord | undefined = project;
    const seen = new Set<string>();
    while (cursor && !seen.has(cursor.id)) {
      seen.add(cursor.id);
      if (cursor.locked && !unlocked.has(cursor.id)) {
        lockedIds.add(project.id);
        break;
      }
      cursor = cursor.parentId ? byId.get(cursor.parentId) : undefined;
    }
  }

  return lockedIds;
}

/**
 * Runs a ranked universal search across projects, sections, quanta, and commands.
 * Strictly enforces locked-project privacy: any quanta routed to a locked project
 * not present in `unlockedProjectIds` is excluded so private text is never leaked.
 */
export function runUniversalSearch(
  options: UniversalSearchOptions,
): UniversalSearchResponse {
  const parsed = parseSearchQuery(options.query);
  const now = options.now ?? Date.now();
  const limit = options.limitPerGroup ?? 25;
  const unlockedSet =
    options.unlockedProjectIds instanceof Set
      ? options.unlockedProjectIds
      : new Set(options.unlockedProjectIds ?? []);

  const { byId: projectTreeById, flat: flatProjects } = buildProjectTree(
    options.projects,
  );
  const lockedProjectIds = computeLockedProjectIds(options.projects, unlockedSet);
  const sectionById = new Map(options.sections.map((s) => [s.id, s]));

  // Map quantaId -> its routes
  const routesByQuanta = new Map<string, QuantaRouteRecord[]>();
  for (const route of options.routes) {
    const list = routesByQuanta.get(route.quantaId);
    if (list) list.push(route);
    else routesByQuanta.set(route.quantaId, [route]);
  }

  const quantaOnlyOperators =
    parsed.has.length > 0 ||
    parsed.isPinned ||
    parsed.fromDevice !== null ||
    parsed.types.length > 0;

  // 1. Projects
  const projects: ProjectSearchResult[] = [];
  if (!quantaOnlyOperators) {
    for (const node of flatProjects) {
      if (parsed.inProject) {
        const needle = parsed.inProject.toLowerCase();
        if (
          !node.project.name.toLowerCase().includes(needle) &&
          !node.fullPath.toLowerCase().includes(needle)
        ) {
          continue;
        }
      }
      const nameScore = scoreFieldMatch(node.project.name, parsed.terms);
      const pathScore = scoreFieldMatch(node.fullPath, parsed.terms);
      const best = Math.max(nameScore + 15, pathScore);
      if (parsed.terms.length > 0 && nameScore === 0 && pathScore === 0) {
        continue;
      }
      projects.push({
        kind: "project",
        id: `project:${node.project.id}`,
        project: node.project,
        fullPath: node.fullPath,
        isSubproject: node.isSubproject,
        locked: lockedProjectIds.has(node.project.id),
        score: parsed.terms.length === 0 ? 10 : best,
      });
    }
    projects.sort(
      (a, b) =>
        b.score - a.score ||
        b.project.updatedAt - a.project.updatedAt ||
        a.fullPath.localeCompare(b.fullPath),
    );
  }

  // 2. Sections
  const sections: SectionSearchResult[] = [];
  if (!quantaOnlyOperators) {
    for (const section of options.sections) {
      const node = projectTreeById.get(section.projectId);
      if (!node) continue;
      const isLocked = lockedProjectIds.has(node.project.id);
      if (isLocked) continue;

      if (parsed.inProject) {
        const needle = parsed.inProject.toLowerCase();
        if (
          !node.project.name.toLowerCase().includes(needle) &&
          !node.fullPath.toLowerCase().includes(needle)
        ) {
          continue;
        }
      }

      const combined = `${node.fullPath} / ${section.name}`;
      const secScore = scoreFieldMatch(section.name, parsed.terms);
      const combScore = scoreFieldMatch(combined, parsed.terms);
      if (parsed.terms.length > 0 && secScore === 0 && combScore === 0) {
        continue;
      }

      sections.push({
        kind: "section",
        id: `section:${section.id}`,
        section,
        project: node.project,
        projectFullPath: node.fullPath,
        locked: false,
        score: parsed.terms.length === 0 ? 8 : Math.max(secScore + 10, combScore),
      });
    }
    sections.sort(
      (a, b) =>
        b.score - a.score ||
        a.section.name.localeCompare(b.section.name),
    );
  }

  // 3. Quanta
  const quantaResults: QuantaSearchResult[] = [];
  for (const item of options.quanta) {
    if (!options.includeExpired && isQuantaExpired(item, now)) continue;
    if (!options.includeCompleted && item.completedAt) continue;

    const itemRoutes = routesByQuanta.get(item.id) ?? [];

    // Privacy gate: never expose quanta belonging to any locked project that is not unlocked.
    const touchesLockedProject = itemRoutes.some((r) =>
      lockedProjectIds.has(r.projectId),
    );
    if (touchesLockedProject) continue;

    // Operator: is:pinned
    if (parsed.isPinned && !item.pinned) continue;

    // Operator: type:...
    if (parsed.types.length > 0) {
      const itemKind: QuantaKind = item.kind ?? "note";
      if (!parsed.types.includes(itemKind)) continue;
    }

    // Operator: from:DeviceName
    if (parsed.fromDevice) {
      const dev = (item.sourceDevice ?? "").toLowerCase();
      if (!dev.includes(parsed.fromDevice.toLowerCase())) continue;
    }

    // Operator: has:image | has:file | has:audio | has:task
    let hasMismatch = false;
    for (const filter of parsed.has) {
      if (filter === "task") {
        const isTaskKind = item.kind === "task";
        const hasCheckboxes = countMarkdownCheckboxes(item.text).total > 0;
        if (!isTaskKind && !hasCheckboxes) {
          hasMismatch = true;
          break;
        }
      } else {
        if (!item.attachments.some((att) => att.kind === filter)) {
          hasMismatch = true;
          break;
        }
      }
    }
    if (hasMismatch) continue;

    // Operator: in:@ProjectName (or in:Singularity)
    let matchedRoute: QuantaRouteRecord | null = itemRoutes[0] ?? null;
    if (parsed.inProject) {
      const needle = parsed.inProject.toLowerCase();
      if (needle === "singularity") {
        if (!item.inSingularity) continue;
        matchedRoute = null;
      } else {
        const found = itemRoutes.find((r) => {
          const node = projectTreeById.get(r.projectId);
          if (!node) return false;
          return (
            node.project.name.toLowerCase().includes(needle) ||
            node.fullPath.toLowerCase().includes(needle)
          );
        });
        if (!found) continue;
        matchedRoute = found;
      }
    }

    // Free-text matching across quanta text, attachment filenames, and route project/section names
    const primaryNode = matchedRoute
      ? projectTreeById.get(matchedRoute.projectId) ?? null
      : null;
    const primarySection = matchedRoute
      ? sectionById.get(matchedRoute.sectionId) ?? null
      : null;

    let score = 0;
    let matchedAttachmentName: string | undefined;

    if (parsed.terms.length === 0) {
      score = 20;
    } else {
      const textScore = scoreFieldMatch(item.text, parsed.terms);
      let attScore = 0;
      for (const att of item.attachments) {
        const s = scoreFieldMatch(att.name, parsed.terms);
        if (s > attScore) {
          attScore = s;
          matchedAttachmentName = att.name;
        }
      }

      // Also allow matching combined text + filenames + project/section path
      const routeNames = itemRoutes
        .map((r) => {
          const n = projectTreeById.get(r.projectId);
          const s = sectionById.get(r.sectionId);
          return `${n?.fullPath ?? ""} ${s?.name ?? ""}`;
        })
        .join(" ");
      const combinedPool = `${item.text} ${item.attachments.map((a) => a.name).join(" ")} ${routeNames}`;
      const combinedScore = scoreFieldMatch(combinedPool, parsed.terms);

      score = Math.max(textScore + 20, attScore + 15, combinedScore);
      if (textScore === 0 && attScore === 0 && combinedScore === 0) {
        continue;
      }
    }

    if (item.pinned) score += 15;

    const snippet =
      buildSnippet(item.text, parsed.terms) ||
      (matchedAttachmentName
        ? `Attachment: ${matchedAttachmentName}`
        : item.attachments[0]
          ? `Attachment: ${item.attachments[0].name}`
          : "(Empty quanta)");

    quantaResults.push({
      kind: "quanta",
      id: `quanta:${item.id}`,
      quanta: item,
      projectId: primaryNode?.project.id ?? null,
      projectName: primaryNode?.fullPath ?? null,
      sectionId: primarySection?.id ?? null,
      sectionName: primarySection?.name ?? null,
      snippet,
      ...(matchedAttachmentName ? { matchedAttachmentName } : {}),
      score,
    });
  }

  quantaResults.sort(
    (a, b) =>
      b.score - a.score ||
      b.quanta.updatedAt - a.quanta.updatedAt ||
      b.quanta.createdAt - a.quanta.createdAt,
  );

  // 4. Commands
  const commands: CommandSearchResult[] = [];
  if (!quantaOnlyOperators && !parsed.inProject && options.commands) {
    for (const cmd of options.commands) {
      const labelScore = scoreFieldMatch(cmd.label, parsed.terms);
      const descScore = cmd.description
        ? scoreFieldMatch(cmd.description, parsed.terms)
        : 0;
      const kwScore = cmd.keywords?.length
        ? scoreFieldMatch(cmd.keywords.join(" "), parsed.terms)
        : 0;
      const best = Math.max(labelScore + 20, kwScore + 5, descScore);
      if (parsed.terms.length > 0 && labelScore === 0 && descScore === 0 && kwScore === 0) {
        continue;
      }
      commands.push({
        kind: "command",
        id: `command:${cmd.id}`,
        command: cmd,
        score: parsed.terms.length === 0 ? 10 : best,
      });
    }
    commands.sort(
      (a, b) =>
        b.score - a.score || a.command.label.localeCompare(b.command.label),
    );
  }

  return {
    parsed,
    projects: projects.slice(0, limit),
    sections: sections.slice(0, limit),
    quanta: quantaResults.slice(0, limit),
    commands: commands.slice(0, limit),
  };
}
