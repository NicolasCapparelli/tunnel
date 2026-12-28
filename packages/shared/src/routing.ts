import {
  DEFAULT_SECTION_NAME,
  buildProjectTree,
  type ProjectRecord,
  type QuantaKind,
  type QuantaRouteInput,
  type SectionRecord,
} from "./quanta";
import { validSavePathAlias } from "./index";

export type RoutingSigil = "@" | "/" | "#" | ">" | "&";

export interface RoutingDevice {
  id: string;
  name: string;
  connected?: boolean;
  approvedPaths?: string[];
}

export interface RoutingCatalog {
  projects: readonly ProjectRecord[];
  sections: readonly SectionRecord[];
  devices: readonly RoutingDevice[];
  defaultSectionName?: string;
}

export interface RoutingPill {
  id: string;
  sigil: RoutingSigil;
  /** Visible pill text without sigil (e.g. "Quanta", "/Auth", "Ideas", "dagger/photos", "task"). */
  displayLabel: string;
  /** Literal token string inserted in plain-text editors (e.g. "@Quanta", "@/Auth", "&task"). */
  tokenText: string;
  /** Optional full breadcrumb path for subproject hover/tap tooltips. */
  fullPath?: string;
  isSubproject?: boolean;
  isSingularity?: boolean;
  projectId?: string;
  createProject?: { name: string; parentId: string | null };
  sectionId?: string;
  sectionName?: string;
  deviceId?: string;
  deviceName?: string;
  savePathAlias?: string;
  quantaKind?: QuantaKind;
  pinQuanta?: boolean;
  ttlMs?: number;
}

export interface ActiveTrigger {
  sigil: RoutingSigil;
  query: string;
  start: number;
  end: number;
}

export type AutocompleteOption =
  | {
      kind: "project";
      id: string;
      name: string;
      fullPath: string;
      isSubproject: boolean;
      projectId: string;
      pill: Omit<RoutingPill, "id">;
    }
  | {
      kind: "singularity";
      id: "singularity";
      name: "Singularity";
      fullPath: "Unorganized inbox";
      pill: Omit<RoutingPill, "id">;
    }
  | {
      kind: "create-project";
      id: string;
      name: string;
      parentId: string | null;
      fullPath: string;
      pill: Omit<RoutingPill, "id">;
    }
  | {
      kind: "section";
      id: string;
      name: string;
      projectId?: string;
      projectName?: string;
      isDefault: boolean;
      pill: Omit<RoutingPill, "id">;
    }
  | {
      kind: "create-section";
      id: string;
      name: string;
      projectName?: string;
      pill: Omit<RoutingPill, "id">;
    }
  | {
      kind: "device";
      id: string;
      deviceId: string;
      deviceName: string;
      savePathAlias?: string;
      connected?: boolean;
      pill: Omit<RoutingPill, "id">;
    }
  | {
      kind: "quanta-type";
      id: string;
      name: string;
      description: string;
      quantaKind?: QuantaKind;
      pinQuanta?: boolean;
      ttlMs?: number;
      pill: Omit<RoutingPill, "id">;
    };

export interface ResolvedDeviceRoute {
  deviceId: string;
  deviceName: string;
  savePathAlias?: string;
}

export interface ResolvedQuantaPlan {
  cleanText: string;
  routes: QuantaRouteInput[];
  devices: ResolvedDeviceRoute[];
  inSingularity: boolean;
  kind: QuantaKind;
  pinned: boolean;
  ttlMs: number | null;
  expiresAt: number | null;
}

export interface QuantaTypePreset {
  key: string;
  aliases: string[];
  label: string;
  description: string;
  quantaKind?: QuantaKind;
  pinQuanta?: boolean;
  ttlMs?: number;
}

export const QUANTA_TYPE_PRESETS: readonly QuantaTypePreset[] = [
  {
    key: "task",
    aliases: ["todo", "check", "checkoff"],
    label: "task",
    description: "Check-off task — leaves project when checked",
    quantaKind: "task",
  },
  {
    key: "temp",
    aliases: ["fade", "ephemeral", "disappear", "24h"],
    label: "temp · 24h",
    description: "Disappearing quanta — auto-deletes after 24 hours",
    quantaKind: "ephemeral",
    ttlMs: 24 * 60 * 60 * 1000,
  },
  {
    key: "1h",
    aliases: ["60m", "hour"],
    label: "temp · 1h",
    description: "Disappearing quanta — auto-deletes after 1 hour",
    quantaKind: "ephemeral",
    ttlMs: 60 * 60 * 1000,
  },
  {
    key: "15m",
    aliases: ["quick"],
    label: "temp · 15m",
    description: "Disappearing quanta — auto-deletes after 15 minutes",
    quantaKind: "ephemeral",
    ttlMs: 15 * 60 * 1000,
  },
  {
    key: "7d",
    aliases: ["week"],
    label: "temp · 7d",
    description: "Disappearing quanta — auto-deletes after 7 days",
    quantaKind: "ephemeral",
    ttlMs: 7 * 24 * 60 * 60 * 1000,
  },
  {
    key: "decision",
    aliases: ["dec", "locked-in"],
    label: "decision",
    description: "Highlighted decision callout",
    quantaKind: "decision",
  },
  {
    key: "question",
    aliases: ["q", "ask"],
    label: "question",
    description: "Open question to revisit",
    quantaKind: "question",
  },
  {
    key: "idea",
    aliases: ["spark"],
    label: "idea",
    description: "Spark / concept highlight",
    quantaKind: "idea",
  },
  {
    key: "code",
    aliases: ["snippet", "cmd"],
    label: "code",
    description: "Monospace code or command snippet",
    quantaKind: "snippet",
  },
  {
    key: "link",
    aliases: ["ref", "bookmark"],
    label: "link",
    description: "Bookmark / reference card",
    quantaKind: "link",
  },
  {
    key: "pin",
    aliases: ["starred", "sticky"],
    label: "pin",
    description: "Pin to top of the project or Singularity",
    pinQuanta: true,
  },
];

export function parseEphemeralDurationMs(raw: string): number | null {
  const clean = raw.trim().toLowerCase().replace(/^temp:/, "");
  const m = clean.match(/^(\d{1,4})(m|min|mins|h|hr|hrs|d|day|days)$/);
  if (!m) return null;
  const amount = Number(m[1]);
  if (!Number.isFinite(amount) || amount <= 0) return null;
  const unit = m[2][0];
  if (unit === "m") return Math.min(amount, 10_080) * 60 * 1000;
  if (unit === "h") return Math.min(amount, 720) * 60 * 60 * 1000;
  return Math.min(amount, 90) * 24 * 60 * 60 * 1000;
}

export function formatDurationShort(ms: number): string {
  if (ms <= 0) return "now";
  const mins = Math.ceil(ms / 60_000);
  if (mins < 60) return `${mins}m`;
  const hrs = Math.round(ms / 3_600_000);
  if (hrs < 48) return `${hrs}h`;
  const days = Math.round(ms / 86_400_000);
  return `${days}d`;
}

export function makeQuantaTypePill(options: {
  key: string;
  label: string;
  quantaKind?: QuantaKind;
  pinQuanta?: boolean;
  ttlMs?: number;
}): Omit<RoutingPill, "id"> {
  return {
    sigil: "&",
    displayLabel: options.label,
    tokenText: `&${options.key}`,
    ...(options.quantaKind ? { quantaKind: options.quantaKind } : {}),
    ...(options.pinQuanta ? { pinQuanta: true } : {}),
    ...(options.ttlMs ? { ttlMs: options.ttlMs } : {}),
  };
}

/** Compact pill formatting for projects and subprojects (uses `/` for subprojects). */
export function formatProjectPillDisplay(
  name: string,
  isSubproject: boolean,
): string {
  return isSubproject ? `/${name}` : name;
}

export function makeProjectPill(
  project: ProjectRecord,
  isSubproject: boolean,
  fullPath: string,
): Omit<RoutingPill, "id"> {
  const displayLabel = formatProjectPillDisplay(project.name, isSubproject);
  return {
    sigil: "@",
    displayLabel,
    tokenText: `@${displayLabel}`,
    fullPath,
    isSubproject,
    projectId: project.id,
  };
}

export function makeCreateProjectPill(
  name: string,
  parentId: string | null,
  parentFullPath?: string,
): Omit<RoutingPill, "id"> {
  const isSubproject = Boolean(parentId);
  const displayLabel = formatProjectPillDisplay(name, isSubproject);
  const fullPath = parentFullPath ? `${parentFullPath} / ${name}` : name;
  return {
    sigil: "@",
    displayLabel,
    tokenText: `@${displayLabel}`,
    fullPath,
    isSubproject,
    createProject: { name, parentId },
  };
}

export function makeSingularityPill(): Omit<RoutingPill, "id"> {
  return {
    sigil: "@",
    displayLabel: "Singularity",
    tokenText: "@Singularity",
    fullPath: "Singularity",
    isSingularity: true,
  };
}

export function makeSectionPill(
  name: string,
  sectionId?: string,
): Omit<RoutingPill, "id"> {
  return {
    sigil: "/",
    displayLabel: name,
    tokenText: `/${name}`,
    sectionId,
    sectionName: name,
  };
}

export function makeDevicePill(
  device: RoutingDevice,
  savePathAlias?: string,
): Omit<RoutingPill, "id"> {
  const displayLabel = savePathAlias
    ? `${device.name}/${savePathAlias}`
    : device.name;
  return {
    sigil: ">",
    displayLabel,
    tokenText: `>${displayLabel}`,
    deviceId: device.id,
    deviceName: device.name,
    ...(savePathAlias ? { savePathAlias } : {}),
  };
}

/**
 * Detects an active @, / (or # fallback), >, or & trigger immediately before the cursor.
 * - Escaped sigils (`\@`, `\/`, `\>`, `\&`) are ignored.
 * - Inserting a space immediately after the sigil (`@ `, `/ `, `> `, `& `) dismisses
 *   autocomplete and prevents pill creation.
 */
export function detectActiveTrigger(
  text: string,
  cursor: number,
): ActiveTrigger | null {
  const safeCursor = Math.max(0, Math.min(cursor, text.length));
  const before = text.slice(0, safeCursor);
  // Scan backwards to the start of the current line or the nearest routing sigil preceded by start/whitespace.
  let i = before.length - 1;
  while (i >= 0) {
    const ch = before[i];
    if (ch === "\n" || ch === "\r") return null;
    if (ch === "@" || ch === "/" || ch === "#" || ch === ">" || ch === "&") {
      const prev = i === 0 ? "" : before[i - 1];
      if (prev === "\\") {
        // Explicitly escaped sigil (e.g. `\@user`): do not trigger autocomplete.
        return null;
      }
      if (i === 0 || /\s/.test(prev)) {
        const query = before.slice(i + 1);
        // Immediate space after sigil (e.g. `@ `) cancels pill creation!
        if (/^\s/.test(query)) return null;
        // Stop matching if there are 2+ consecutive spaces or more than 48 chars.
        if (query.length > 48 || /\s{2,}/.test(query)) return null;
        return {
          sigil: ch,
          query,
          start: i,
          end: safeCursor,
        };
      }
      // Mid-token `/` is valid inside `@Parent/Sub` and `>device/path`; keep scanning left.
      if (ch !== "/") return null;
    }
    i--;
  }
  return null;
}

/**
 * Determines which project a `#` section trigger at `cursor` refers to:
 * - Nearest preceding `@Project` pill before the cursor, OR
 * - If none precedes, the sole `@Project` pill in the draft.
 */
export function findContextProjectForSection(
  precedingPills: readonly RoutingPill[],
  allPills: readonly RoutingPill[],
): RoutingPill | null {
  for (let i = precedingPills.length - 1; i >= 0; i--) {
    const p = precedingPills[i];
    if (p.sigil === "@" && !p.isSingularity) return p;
  }
  const projectPills = allPills.filter(
    (p) => p.sigil === "@" && !p.isSingularity,
  );
  return projectPills.length === 1 ? projectPills[0] : null;
}

/** Produces ranked autocomplete options for an active @, #, or > trigger. */
export function getAutocompleteOptions(
  trigger: ActiveTrigger,
  catalog: RoutingCatalog,
  contextProject?: RoutingPill | null,
): AutocompleteOption[] {
  const query = trigger.query.trim();
  const qLower = query.toLowerCase();
  const defaultSec =
    catalog.defaultSectionName?.trim() || DEFAULT_SECTION_NAME;

  if (trigger.sigil === "@") {
    const { flat } = buildProjectTree(catalog.projects);
    const options: AutocompleteOption[] = [];

    for (const node of flat) {
      const nameLower = node.project.name.toLowerCase();
      const pathLower = node.fullPath.toLowerCase();
      if (!qLower || nameLower.includes(qLower) || pathLower.includes(qLower)) {
        options.push({
          kind: "project",
          id: `proj:${node.project.id}`,
          name: node.project.name,
          fullPath: node.fullPath,
          isSubproject: node.isSubproject,
          projectId: node.project.id,
          pill: makeProjectPill(node.project, node.isSubproject, node.fullPath),
        });
      }
    }

    // Sort exact/prefix matches first, then shorter paths, then alphabetical.
    options.sort((a, b) => {
      if (a.kind !== "project" || b.kind !== "project") return 0;
      const aPrefix = a.name.toLowerCase().startsWith(qLower) ? 0 : 1;
      const bPrefix = b.name.toLowerCase().startsWith(qLower) ? 0 : 1;
      if (aPrefix !== bPrefix) return aPrefix - bPrefix;
      return a.fullPath.localeCompare(b.fullPath);
    });

    if (!qLower || "singularity".includes(qLower)) {
      options.push({
        kind: "singularity",
        id: "singularity",
        name: "Singularity",
        fullPath: "Unorganized inbox",
        pill: makeSingularityPill(),
      });
    }

    if (query) {
      // Support @Parent/NewSub on-the-fly subproject creation!
      const slashIdx = query.lastIndexOf("/");
      if (slashIdx > 0 && slashIdx < query.length - 1) {
        const parentQuery = query.slice(0, slashIdx).trim().toLowerCase();
        const childName = query.slice(slashIdx + 1).trim();
        const parentNode = flat.find(
          (n) =>
            n.fullPath.toLowerCase().replace(/\s*\/\s*/g, "/") === parentQuery ||
            n.project.name.toLowerCase() === parentQuery,
        );
        if (parentNode && childName) {
          const exists = flat.some(
            (n) =>
              n.project.parentId === parentNode.project.id &&
              n.project.name.toLowerCase() === childName.toLowerCase(),
          );
          if (!exists) {
            options.push({
              kind: "create-project",
              id: `create:${parentNode.project.id}:${childName}`,
              name: childName,
              parentId: parentNode.project.id,
              fullPath: `${parentNode.fullPath} / ${childName}`,
              pill: makeCreateProjectPill(
                childName,
                parentNode.project.id,
                parentNode.fullPath,
              ),
            });
          }
        }
      } else {
        const exactRootExists =
          qLower === "singularity" ||
          flat.some(
            (n) =>
              !n.isSubproject && n.project.name.toLowerCase() === qLower,
          );
        if (!exactRootExists) {
          options.push({
            kind: "create-project",
            id: `create:root:${query}`,
            name: query,
            parentId: null,
            fullPath: query,
            pill: makeCreateProjectPill(query, null),
          });
        }
      }
    }

    return options;
  }

  if (trigger.sigil === "/" || trigger.sigil === "#") {
    const options: AutocompleteOption[] = [];
    const targetProject = contextProject?.projectId
      ? catalog.projects.find((p) => p.id === contextProject.projectId)
      : undefined;
    const projectName =
      targetProject?.name ?? contextProject?.createProject?.name;
    const projectDefault = targetProject?.defaultSectionName || defaultSec;

    const projectSections = targetProject
      ? catalog.sections
          .filter((s) => s.projectId === targetProject.id)
          .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
      : [];

    const seenNames = new Set<string>();
    for (const sec of projectSections) {
      seenNames.add(sec.name.toLowerCase());
      if (!qLower || sec.name.toLowerCase().includes(qLower)) {
        options.push({
          kind: "section",
          id: `sec:${sec.id}`,
          name: sec.name,
          projectId: targetProject?.id,
          projectName,
          isDefault: sec.name.toLowerCase() === projectDefault.toLowerCase(),
          pill: makeSectionPill(sec.name, sec.id),
        });
      }
    }

    // If targeting a brand-new (on-the-fly) project or no sections loaded yet, still show default section.
    if (
      !seenNames.has(projectDefault.toLowerCase()) &&
      (!qLower || projectDefault.toLowerCase().includes(qLower))
    ) {
      seenNames.add(projectDefault.toLowerCase());
      options.push({
        kind: "section",
        id: `sec:default:${projectDefault}`,
        name: projectDefault,
        projectId: targetProject?.id,
        projectName,
        isDefault: true,
        pill: makeSectionPill(projectDefault),
      });
    }

    if (query && !seenNames.has(qLower)) {
      options.push({
        kind: "create-section",
        id: `create-sec:${query}`,
        name: query,
        projectName,
        pill: makeSectionPill(query),
      });
    }

    return options;
  }

  // Quanta type routing: `&` (&task, &temp, &1h, &24h, &7d, &decision, &question, &idea, &code, &link, &pin, or custom &30m / &2h)
  if (trigger.sigil === "&") {
    const options: AutocompleteOption[] = [];
    let matchedExactDuration = false;

    for (const preset of QUANTA_TYPE_PRESETS) {
      const matches =
        !qLower ||
        preset.key.toLowerCase().includes(qLower) ||
        preset.label.toLowerCase().includes(qLower) ||
        preset.description.toLowerCase().includes(qLower) ||
        preset.aliases.some((a) => a.includes(qLower));
      if (matches) {
        if (preset.key.toLowerCase() === qLower) matchedExactDuration = true;
        options.push({
          kind: "quanta-type",
          id: `type:${preset.key}`,
          name: preset.label,
          description: preset.description,
          quantaKind: preset.quantaKind,
          pinQuanta: preset.pinQuanta,
          ttlMs: preset.ttlMs,
          pill: makeQuantaTypePill({
            key: preset.key,
            label: preset.label,
            quantaKind: preset.quantaKind,
            pinQuanta: preset.pinQuanta,
            ttlMs: preset.ttlMs,
          }),
        });
      }
    }

    if (query && !matchedExactDuration) {
      const customMs = parseEphemeralDurationMs(query);
      if (customMs) {
        const short = formatDurationShort(customMs);
        options.unshift({
          kind: "quanta-type",
          id: `type:custom:${short}`,
          name: `temp · ${short}`,
          description: `Disappearing quanta — auto-deletes after ${short}`,
          quantaKind: "ephemeral",
          ttlMs: customMs,
          pill: makeQuantaTypePill({
            key: short,
            label: `temp · ${short}`,
            quantaKind: "ephemeral",
            ttlMs: customMs,
          }),
        });
      }
    }

    return options;
  }

  // Device routing: `>` (supports >device and >device/approvedPath)
  const options: AutocompleteOption[] = [];
  const slashIdx = query.indexOf("/");
  const deviceQuery = (
    slashIdx >= 0 ? query.slice(0, slashIdx) : query
  )
    .trim()
    .toLowerCase();
  const pathQuery =
    slashIdx >= 0 ? query.slice(slashIdx + 1).trim().toLowerCase() : null;

  for (const device of catalog.devices) {
    const devLower = device.name.toLowerCase();
    if (deviceQuery && !devLower.includes(deviceQuery)) continue;

    if (pathQuery === null) {
      options.push({
        kind: "device",
        id: `dev:${device.id}`,
        deviceId: device.id,
        deviceName: device.name,
        connected: device.connected,
        pill: makeDevicePill(device),
      });
    }

    const approved = (device.approvedPaths ?? []).filter(validSavePathAlias);
    for (const alias of approved) {
      if (pathQuery === null || alias.toLowerCase().includes(pathQuery)) {
        options.push({
          kind: "device",
          id: `dev:${device.id}:${alias}`,
          deviceId: device.id,
          deviceName: device.name,
          savePathAlias: alias,
          connected: device.connected,
          pill: makeDevicePill(device, alias),
        });
      }
    }
  }

  return options;
}

/**
 * Resolves ordered segments (text chunks + RoutingPills) into a clean body string
 * plus concrete project/section routes, Tunnel device targets, and Singularity flag.
 *
 * Also parses any manually typed `@Project`, `#Section`, `>Device(/path)` tokens
 * that weren't clicked in autocomplete, so power users can type fast and hit Send.
 */
export interface DefaultProjectTarget {
  projectId: string;
  sectionId?: string;
  sectionName?: string;
}

export type ComposerSegment =
  | { kind: "text"; text: string }
  | { kind: "pill"; pill: RoutingPill };

export function resolveComposerSegments(
  segments: readonly ComposerSegment[],
  catalog: RoutingCatalog,
  defaultTarget?: DefaultProjectTarget | null,
): ResolvedQuantaPlan {
  const defaultSec =
    catalog.defaultSectionName?.trim() || DEFAULT_SECTION_NAME;
  const { flat } = buildProjectTree(catalog.projects);
  const projectById = new Map(catalog.projects.map((p) => [p.id, p]));

  // Expand text segments to also catch manually typed tokens (e.g. `@Quanta #Tasks >dagger/photos`).
  const expanded: ComposerSegment[] = [];
  for (const seg of segments) {
    if (seg.kind === "pill") {
      expanded.push(seg);
      continue;
    }
    expanded.push(...parseManualTokensInText(seg.text, flat, catalog));
  }

  const orderedPills: RoutingPill[] = [];
  const textParts: string[] = [];
  for (const seg of expanded) {
    if (seg.kind === "pill") {
      orderedPills.push(seg.pill);
    } else {
      textParts.push(seg.text);
    }
  }

  // Clean up spacing left behind where pills were removed, preserving user newlines,
  // and unescape explicitly escaped sigils (`\@`, `\/`, `\>`, `\&`).
  const cleanText = textParts
    .join(" ")
    .replace(/\\([@/#>&])/g, "$1")
    .replace(/[ \t]{2,}/g, " ")
    .replace(/ *\n */g, "\n")
    .trim();

  // Resolve project & section bindings:
  // - Each `/Section` attaches to the preceding `@Project`.
  // - If a `/Section` appears before any `@Project` and there is only ONE `@Project`,
  //   it attaches to that sole `@Project` regardless of position!
  interface ProjectEntry {
    pill: RoutingPill;
    sections: Array<{ sectionId?: string; sectionName: string }>;
  }
  const projectEntries: ProjectEntry[] = [];
  const leadingSections: Array<{ sectionId?: string; sectionName: string }> = [];
  let explicitSingularity = false;
  const deviceTargets: ResolvedDeviceRoute[] = [];
  const seenDevices = new Set<string>();
  let resolvedKind: QuantaKind = "note";
  let resolvedPinned = false;
  let resolvedTtlMs: number | null = null;

  for (const pill of orderedPills) {
    if (pill.sigil === "@") {
      if (pill.isSingularity) {
        explicitSingularity = true;
      } else {
        projectEntries.push({ pill, sections: [] });
      }
    } else if (pill.sigil === "/" || pill.sigil === "#") {
      const secName = pill.sectionName?.trim() || pill.displayLabel.trim();
      if (!secName) continue;
      if (projectEntries.length > 0) {
        projectEntries[projectEntries.length - 1].sections.push({
          sectionId: pill.sectionId,
          sectionName: secName,
        });
      } else {
        leadingSections.push({ sectionId: pill.sectionId, sectionName: secName });
      }
    } else if (pill.sigil === ">" && pill.deviceId && pill.deviceName) {
      const key = `${pill.deviceId}:${pill.savePathAlias ?? ""}`;
      if (!seenDevices.has(key)) {
        seenDevices.add(key);
        deviceTargets.push({
          deviceId: pill.deviceId,
          deviceName: pill.deviceName,
          ...(pill.savePathAlias ? { savePathAlias: pill.savePathAlias } : {}),
        });
      }
    } else if (pill.sigil === "&") {
      if (pill.pinQuanta) resolvedPinned = true;
      if (pill.quantaKind) resolvedKind = pill.quantaKind;
      if (typeof pill.ttlMs === "number" && pill.ttlMs > 0) {
        resolvedTtlMs = pill.ttlMs;
        resolvedKind = "ephemeral";
      }
    }
  }

  // Attach leading `#Section` tokens when there's a sole `@Project`,
  // OR when composing inside an open project (`defaultTarget`) with no explicit `@Project`.
  if (leadingSections.length > 0 && projectEntries.length === 1) {
    projectEntries[0].sections.unshift(...leadingSections);
  }

  const routes: QuantaRouteInput[] = [];
  for (const entry of projectEntries) {
    const project = entry.pill.projectId
      ? projectById.get(entry.pill.projectId)
      : undefined;
    const projectDefault = project?.defaultSectionName || defaultSec;
    const sections =
      entry.sections.length > 0
        ? entry.sections
        : [{ sectionName: projectDefault }];

    for (const sec of sections) {
      routes.push({
        ...(entry.pill.projectId
          ? { projectId: entry.pill.projectId }
          : entry.pill.createProject
            ? { createProject: entry.pill.createProject }
            : {}),
        ...(sec.sectionId ? { sectionId: sec.sectionId } : {}),
        sectionName: sec.sectionName,
      });
    }
  }

  // When inside an open project and the user didn't explicitly target another project,
  // device, or @Singularity, default the Quanta into the open project (respecting any #Section pills!).
  if (
    defaultTarget &&
    routes.length === 0 &&
    deviceTargets.length === 0 &&
    !explicitSingularity
  ) {
    const project = projectById.get(defaultTarget.projectId);
    const fallbackSecName =
      defaultTarget.sectionName ||
      project?.defaultSectionName ||
      defaultSec;
    if (leadingSections.length > 0) {
      for (const sec of leadingSections) {
        routes.push({
          projectId: defaultTarget.projectId,
          ...(sec.sectionId ? { sectionId: sec.sectionId } : {}),
          sectionName: sec.sectionName,
        });
      }
    } else {
      routes.push({
        projectId: defaultTarget.projectId,
        ...(defaultTarget.sectionId ? { sectionId: defaultTarget.sectionId } : {}),
        sectionName: fallbackSecName,
      });
    }
  }

  const inSingularity =
    explicitSingularity || (routes.length === 0 && deviceTargets.length === 0);

  return {
    cleanText,
    routes,
    devices: deviceTargets,
    inSingularity,
    kind: resolvedKind,
    pinned: resolvedPinned,
    ttlMs: resolvedTtlMs,
    expiresAt: resolvedTtlMs ? Date.now() + resolvedTtlMs : null,
  };
}

function parseManualTokensInText(
  text: string,
  flatProjects: ReturnType<typeof buildProjectTree>["flat"],
  catalog: RoutingCatalog,
): ComposerSegment[] {
  const result: ComposerSegment[] = [];
  const regex = /(^|\s)([@/#>&])([^\s@#>&]+)/g;
  let lastIndex = 0;
  let match: RegExpExecArray | null;

  while ((match = regex.exec(text)) !== null) {
    const prefixSpace = match[1];
    const sigil = match[2] as RoutingSigil;
    const rawBody = match[3];
    const tokenStart = match.index + prefixSpace.length;
    const pill = tryResolveManualToken(sigil, rawBody, flatProjects, catalog);
    if (!pill) continue;

    if (tokenStart > lastIndex) {
      result.push({ kind: "text", text: text.slice(lastIndex, tokenStart) });
    }
    result.push({ kind: "pill", pill });
    lastIndex = regex.lastIndex;
  }

  if (lastIndex < text.length) {
    result.push({ kind: "text", text: text.slice(lastIndex) });
  }
  return result;
}

function tryResolveManualToken(
  sigil: RoutingSigil,
  rawBody: string,
  flatProjects: ReturnType<typeof buildProjectTree>["flat"],
  catalog: RoutingCatalog,
): RoutingPill | null {
  const lower = rawBody.toLowerCase();
  if (sigil === "@") {
    if (lower === "singularity") {
      return { id: "manual:singularity", ...makeSingularityPill() };
    }
    const exact = flatProjects.find(
      (n) =>
        n.project.name.toLowerCase() === lower ||
        n.fullPath.toLowerCase().replace(/\s*\/\s*/g, "/") === lower,
    );
    if (exact) {
      return {
        id: `manual:proj:${exact.project.id}`,
        ...makeProjectPill(exact.project, exact.isSubproject, exact.fullPath),
      };
    }
    return null;
  }

  if (sigil === "/" || sigil === "#") {
    if (!/^[a-zA-Z0-9][a-zA-Z0-9_-]{0,47}$/.test(rawBody)) return null;
    // Do NOT attach another project's sectionId; let createQuanta resolve or create
    // strictly inside the targeted project so sections remain project-unique!
    return {
      id: `manual:sec:${rawBody}`,
      ...makeSectionPill(rawBody),
    };
  }

  if (sigil === "&") {
    const preset = QUANTA_TYPE_PRESETS.find(
      (p) => p.key.toLowerCase() === lower || p.aliases.includes(lower),
    );
    if (preset) {
      return {
        id: `manual:type:${preset.key}`,
        ...makeQuantaTypePill({
          key: preset.key,
          label: preset.label,
          quantaKind: preset.quantaKind,
          pinQuanta: preset.pinQuanta,
          ttlMs: preset.ttlMs,
        }),
      };
    }
    const customMs = parseEphemeralDurationMs(rawBody);
    if (customMs) {
      const short = formatDurationShort(customMs);
      return {
        id: `manual:type:${short}`,
        ...makeQuantaTypePill({
          key: short,
          label: `temp · ${short}`,
          quantaKind: "ephemeral",
          ttlMs: customMs,
        }),
      };
    }
    return null;
  }

  if (sigil === ">") {
    const slashIdx = rawBody.indexOf("/");
    const devPart = (slashIdx >= 0 ? rawBody.slice(0, slashIdx) : rawBody).toLowerCase();
    const pathPart = slashIdx >= 0 ? rawBody.slice(slashIdx + 1) : undefined;
    const device = catalog.devices.find(
      (d) => d.name.toLowerCase() === devPart,
    );
    if (!device) return null;
    if (pathPart !== undefined) {
      const approved = (device.approvedPaths ?? []).find(
        (p) => p.toLowerCase() === pathPart.toLowerCase() && validSavePathAlias(p),
      );
      if (!approved) return null;
      return {
        id: `manual:dev:${device.id}:${approved}`,
        ...makeDevicePill(device, approved),
      };
    }
    return {
      id: `manual:dev:${device.id}`,
      ...makeDevicePill(device),
    };
  }

  return null;
}

/**
 * Helper for plain-text editors (like React Native TextInput) that store a string
 * plus an array of positioned RoutingPills inserted from autocomplete.
 */
export interface PositionedPill {
  start: number;
  end: number;
  pill: RoutingPill;
}

export function buildSegmentsFromPositionedPills(
  text: string,
  positioned: readonly PositionedPill[],
): ComposerSegment[] {
  const sorted = [...positioned]
    .filter((p) => p.start >= 0 && p.end <= text.length && p.start < p.end)
    .sort((a, b) => a.start - b.start);
  const segments: ComposerSegment[] = [];
  let cursor = 0;
  for (const item of sorted) {
    if (item.start < cursor) continue;
    if (item.start > cursor) {
      segments.push({ kind: "text", text: text.slice(cursor, item.start) });
    }
    segments.push({ kind: "pill", pill: item.pill });
    cursor = item.end;
  }
  if (cursor < text.length) {
    segments.push({ kind: "text", text: text.slice(cursor) });
  }
  return segments;
}

/**
 * Reconciles positioned pills after a plain-text edit (typing or backspace).
 * Any pill whose literal token text was modified or partially deleted is cleanly dropped.
 */
export function reconcilePositionedPills(
  prevText: string,
  nextText: string,
  prevPills: readonly PositionedPill[],
): PositionedPill[] {
  if (prevPills.length === 0) return [];
  // Compute common prefix and suffix between prevText and nextText.
  let prefix = 0;
  const minLen = Math.min(prevText.length, nextText.length);
  while (prefix < minLen && prevText[prefix] === nextText[prefix]) prefix++;

  let suffix = 0;
  while (
    suffix < minLen - prefix &&
    prevText[prevText.length - 1 - suffix] ===
      nextText[nextText.length - 1 - suffix]
  ) {
    suffix++;
  }

  const prevEditEnd = prevText.length - suffix;
  const delta = nextText.length - prevText.length;

  const kept: PositionedPill[] = [];
  for (const item of prevPills) {
    if (item.end <= prefix) {
      // Strictly before the edit.
      if (nextText.slice(item.start, item.end) === item.pill.tokenText) {
        kept.push(item);
      }
    } else if (item.start >= prevEditEnd) {
      // Strictly after the edit — shift by delta.
      const start = item.start + delta;
      const end = item.end + delta;
      if (
        start >= 0 &&
        end <= nextText.length &&
        nextText.slice(start, end) === item.pill.tokenText
      ) {
        kept.push({ ...item, start, end });
      }
    }
    // Otherwise the edit overlapped the pill; drop it cleanly.
  }
  return kept;
}
