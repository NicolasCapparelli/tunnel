import { Fragment, useEffect, useMemo, useRef, useState } from "react";
import {
  CheckSquare,
  Command,
  CornerDownRight,
  Download,
  File,
  Folder,
  FolderPlus,
  Hash,
  Image,
  Lock,
  Monitor,
  PanelLeft,
  Paperclip,
  Pin,
  Search,
  Settings,
  Sparkles,
  X,
  Zap,
} from "lucide-react";
import type {
  ProjectRecord,
  QuantaRecord,
  QuantaRouteRecord,
  SectionRecord,
} from "@quanta/shared/quanta";
import {
  runUniversalSearch,
  type SearchCommandDefinition,
  type UniversalSearchResult,
} from "@quanta/shared/search";
import "./extras.css";

export type CommandPaletteCommandId =
  | "capture-prism"
  | "open-singularity"
  | "open-tunnel"
  | "open-settings"
  | "toggle-drawer"
  | "export-backup"
  | "new-project";

export interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  projects: readonly ProjectRecord[];
  sections: readonly SectionRecord[];
  quanta: readonly QuantaRecord[];
  routes: readonly QuantaRouteRecord[];
  unlockedProjectIds?: ReadonlySet<string> | readonly string[];
  onSelectProject: (projectId: string, sectionId?: string) => void;
  onSelectSingularity: () => void;
  onSelectQuanta: (
    quanta: QuantaRecord,
    projectId?: string | null,
    sectionId?: string | null,
  ) => void;
  onRunCommand: (commandId: CommandPaletteCommandId | string) => void;
}

type FilterChipId = "all" | "projects" | "tasks" | "pinned" | "images" | "files";

const FILTER_CHIPS: ReadonlyArray<{ id: FilterChipId; label: string }> = [
  { id: "all", label: "All" },
  { id: "projects", label: "Projects" },
  { id: "tasks", label: "Tasks" },
  { id: "pinned", label: "Pinned" },
  { id: "images", label: "Images" },
  { id: "files", label: "Files" },
];

const BUILTIN_COMMANDS: readonly SearchCommandDefinition[] = [
  {
    id: "capture-prism",
    label: "Capture in Prism",
    description: "Jump to the Prism quick-capture composer",
    keywords: ["new", "note", "write", "prism", "capture"],
  },
  {
    id: "open-singularity",
    label: "Open Singularity",
    description: "View unorganized inbox quanta",
    keywords: ["inbox", "singularity", "unorganized"],
  },
  {
    id: "open-tunnel",
    label: "Open Tunnel",
    description: "Send files and text directly to paired devices",
    keywords: ["device", "transfer", "lan", "send", "tunnel"],
  },
  {
    id: "open-settings",
    label: "Open Settings",
    description: "Sync server, appearance, and preferences",
    keywords: ["preferences", "theme", "sync", "settings"],
  },
  {
    id: "toggle-drawer",
    label: "Toggle Drawer",
    description: "Show or hide the project sidebar",
    keywords: ["sidebar", "projects", "panel", "drawer"],
  },
  {
    id: "export-backup",
    label: "Export Backup",
    description: "Download a portable backup of your Quanta workspace",
    keywords: ["archive", "json", "save", "backup", "export"],
  },
  {
    id: "new-project",
    label: "New Project",
    description: "Create a new project in the sidebar",
    keywords: ["create", "folder", "project"],
  },
];

function escapeRegExp(str: string): string {
  return str.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

function HighlightedText({
  text,
  terms,
}: {
  text: string;
  terms: readonly string[];
}) {
  if (!terms.length || !text) return <>{text}</>;
  const pattern = terms
    .filter((t) => t.length > 0)
    .map(escapeRegExp)
    .join("|");
  if (!pattern) return <>{text}</>;

  const re = new RegExp(`(${pattern})`, "ig");
  const parts = text.split(re);
  return (
    <>
      {parts.map((part, idx) =>
        idx % 2 === 1 ? (
          <mark key={idx} className="cmd-palette-highlight">
            {part}
          </mark>
        ) : (
          <Fragment key={idx}>{part}</Fragment>
        ),
      )}
    </>
  );
}

function commandIcon(id: string) {
  switch (id) {
    case "capture-prism":
      return <Zap size={15} />;
    case "open-singularity":
      return <Sparkles size={15} />;
    case "open-tunnel":
      return <Monitor size={15} />;
    case "open-settings":
      return <Settings size={15} />;
    case "toggle-drawer":
      return <PanelLeft size={15} />;
    case "export-backup":
      return <Download size={15} />;
    case "new-project":
      return <FolderPlus size={15} />;
    default:
      return <Command size={15} />;
  }
}

export default function CommandPalette({
  open,
  onClose,
  projects,
  sections,
  quanta,
  routes,
  unlockedProjectIds,
  onSelectProject,
  onSelectSingularity,
  onSelectQuanta,
  onRunCommand,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [chip, setChip] = useState<FilterChipId>("all");
  const [activeIndex, setActiveIndex] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setChip("all");
    setActiveIndex(0);
    const frame = requestAnimationFrame(() => inputRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [open]);

  const effectiveQuery = useMemo(() => {
    const trimmed = query.trim();
    switch (chip) {
      case "tasks":
        return `has:task ${trimmed}`.trim();
      case "pinned":
        return `is:pinned ${trimmed}`.trim();
      case "images":
        return `has:image ${trimmed}`.trim();
      case "files":
        return `has:file ${trimmed}`.trim();
      default:
        return trimmed;
    }
  }, [query, chip]);

  const searchRes = useMemo(
    () =>
      runUniversalSearch({
        query: effectiveQuery,
        projects,
        sections,
        quanta,
        routes,
        commands: BUILTIN_COMMANDS,
        unlockedProjectIds,
        limitPerGroup: 18,
      }),
    [effectiveQuery, projects, sections, quanta, routes, unlockedProjectIds],
  );

  const groups = useMemo(() => {
    const out: Array<{ label: string; items: UniversalSearchResult[] }> = [];
    if (chip === "projects") {
      if (searchRes.projects.length > 0) {
        out.push({ label: "Projects", items: searchRes.projects });
      }
      if (searchRes.sections.length > 0) {
        out.push({ label: "Sections", items: searchRes.sections });
      }
      return out;
    }

    if (searchRes.projects.length > 0) {
      out.push({ label: "Projects", items: searchRes.projects });
    }
    if (searchRes.sections.length > 0) {
      out.push({ label: "Sections", items: searchRes.sections });
    }
    if (searchRes.quanta.length > 0) {
      out.push({ label: "Quanta", items: searchRes.quanta });
    }
    if (searchRes.commands.length > 0) {
      out.push({ label: "Commands", items: searchRes.commands });
    }
    return out;
  }, [chip, searchRes]);

  const flatItems = useMemo(
    () => groups.flatMap((g) => g.items),
    [groups],
  );

  useEffect(() => {
    setActiveIndex(0);
  }, [effectiveQuery, chip, flatItems.length]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    const activeEl = listRef.current.querySelector<HTMLElement>(
      `[data-palette-idx="${activeIndex}"]`,
    );
    activeEl?.scrollIntoView({ block: "nearest" });
  }, [activeIndex, open]);

  const activateItem = (item: UniversalSearchResult) => {
    switch (item.kind) {
      case "project":
        onSelectProject(item.project.id);
        onClose();
        break;
      case "section":
        onSelectProject(item.project.id, item.section.id);
        onClose();
        break;
      case "quanta":
        onSelectQuanta(item.quanta, item.projectId, item.sectionId);
        onClose();
        break;
      case "command":
        if (item.command.id === "open-singularity") {
          onSelectSingularity();
        } else {
          onRunCommand(item.command.id);
        }
        onClose();
        break;
    }
  };

  if (!open) return null;

  let runningIdx = 0;

  return (
    <div
      className="cmd-palette-backdrop"
      role="dialog"
      aria-modal="true"
      aria-label="Universal Search and Command Palette"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        className="cmd-palette-modal"
        onKeyDown={(e) => {
          if (e.key === "Escape") {
            e.preventDefault();
            onClose();
          } else if (e.key === "ArrowDown") {
            e.preventDefault();
            if (flatItems.length > 0) {
              setActiveIndex((i) => (i + 1) % flatItems.length);
            }
          } else if (e.key === "ArrowUp") {
            e.preventDefault();
            if (flatItems.length > 0) {
              setActiveIndex(
                (i) => (i - 1 + flatItems.length) % flatItems.length,
              );
            }
          } else if (e.key === "Enter") {
            e.preventDefault();
            const item = flatItems[activeIndex];
            if (item) activateItem(item);
          }
        }}
      >
        <div className="cmd-palette-input-row">
          <Search size={17} className="cmd-palette-search-icon" />
          <input
            ref={inputRef}
            type="text"
            className="cmd-palette-input"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Search projects, quanta, commands… (try has:task, is:pinned, in:@Project)"
            aria-label="Search projects, quanta, and commands"
          />
          {query && (
            <button
              type="button"
              className="cmd-palette-clear"
              onClick={() => {
                setQuery("");
                inputRef.current?.focus();
              }}
              aria-label="Clear search"
            >
              <X size={14} />
            </button>
          )}
          <span className="cmd-palette-kbd">Esc</span>
        </div>

        <div className="cmd-palette-chips" role="tablist" aria-label="Search filters">
          {FILTER_CHIPS.map((c) => (
            <button
              key={c.id}
              type="button"
              role="tab"
              aria-selected={chip === c.id}
              className={`cmd-palette-chip${chip === c.id ? " active" : ""}`}
              onClick={() => {
                setChip(c.id);
                inputRef.current?.focus();
              }}
            >
              {c.id === "projects" && <Folder size={12} />}
              {c.id === "tasks" && <CheckSquare size={12} />}
              {c.id === "pinned" && <Pin size={12} />}
              {c.id === "images" && <Image size={12} />}
              {c.id === "files" && <File size={12} />}
              <span>{c.label}</span>
            </button>
          ))}
        </div>

        <div ref={listRef} className="cmd-palette-list" role="listbox">
          {flatItems.length === 0 ? (
            <div className="cmd-palette-empty">
              No matching results for "{query || chip}".
            </div>
          ) : (
            groups.map((group) => (
              <div key={group.label}>
                <div className="cmd-palette-group-label">{group.label}</div>
                {group.items.map((item) => {
                  const idx = runningIdx++;
                  const isActive = idx === activeIndex;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      data-palette-idx={idx}
                      className={`cmd-palette-item${isActive ? " active" : ""}`}
                      onMouseEnter={() => setActiveIndex(idx)}
                      onClick={() => activateItem(item)}
                    >
                      <span className="cmd-palette-item-icon">
                        {item.kind === "project" &&
                          (item.locked ? (
                            <Lock size={15} />
                          ) : item.isSubproject ? (
                            <CornerDownRight size={15} />
                          ) : (
                            <Folder size={15} />
                          ))}
                        {item.kind === "section" && <Hash size={15} />}
                        {item.kind === "quanta" &&
                          (item.quanta.pinned ? (
                            <Pin size={15} />
                          ) : item.quanta.kind === "task" ? (
                            <CheckSquare size={15} />
                          ) : (
                            <Sparkles size={15} />
                          ))}
                        {item.kind === "command" && commandIcon(item.command.id)}
                      </span>

                      <span className="cmd-palette-item-body">
                        <span className="cmd-palette-item-title">
                          {item.kind === "project" && (
                            <HighlightedText
                              text={item.project.name}
                              terms={searchRes.parsed.terms}
                            />
                          )}
                          {item.kind === "section" && (
                            <HighlightedText
                              text={`/${item.section.name}`}
                              terms={searchRes.parsed.terms}
                            />
                          )}
                          {item.kind === "quanta" && (
                            <HighlightedText
                              text={item.snippet}
                              terms={searchRes.parsed.terms}
                            />
                          )}
                          {item.kind === "command" && (
                            <HighlightedText
                              text={item.command.label}
                              terms={searchRes.parsed.terms}
                            />
                          )}
                        </span>

                        <span className="cmd-palette-item-sub">
                          {item.kind === "project" && (
                            <>
                              <span>{item.fullPath}</span>
                              {item.locked && (
                                <span className="cmd-palette-badge">
                                  <Lock size={10} /> Locked
                                </span>
                              )}
                            </>
                          )}
                          {item.kind === "section" && (
                            <span>in {item.projectFullPath}</span>
                          )}
                          {item.kind === "quanta" && (
                            <>
                              <span>
                                {item.projectName
                                  ? `@${item.projectName}${item.sectionName ? ` /${item.sectionName}` : ""}`
                                  : "Singularity"}
                              </span>
                              {item.quanta.kind && item.quanta.kind !== "note" && (
                                <span className="cmd-palette-badge">
                                  &amp;{item.quanta.kind}
                                </span>
                              )}
                              {item.quanta.attachments.length > 0 && (
                                <span className="cmd-palette-badge">
                                  <Paperclip size={10} />
                                  {item.quanta.attachments.length}
                                </span>
                              )}
                              {item.quanta.sourceDevice && (
                                <span>from {item.quanta.sourceDevice}</span>
                              )}
                            </>
                          )}
                          {item.kind === "command" && item.command.description && (
                            <span>{item.command.description}</span>
                          )}
                        </span>
                      </span>
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        <div className="cmd-palette-footer">
          <div className="cmd-palette-hints">
            <span>↑↓ navigate</span>
            <span>↵ select</span>
            <span>Operators: has:image · has:task · is:pinned · in:@Project · type:decision</span>
          </div>
          <span>{flatItems.length} results</span>
        </div>
      </div>
    </div>
  );
}
