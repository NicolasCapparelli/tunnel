import { useEffect, useMemo, useRef, useState } from "react";
import {
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import {
  CheckSquare,
  CornerDownRight,
  File,
  Folder,
  Hash,
  Image as ImageIcon,
  Lock,
  Paperclip,
  Pin,
  Search,
  Sparkles,
  X,
} from "lucide-react-native";
import { useAuroraTokens, nativeColor } from "@aurora/react-native";
import type {
  ProjectRecord,
  QuantaRecord,
  QuantaRouteRecord,
  SectionRecord,
} from "@quanta/shared/quanta";
import { runUniversalSearch } from "@quanta/shared/search";

export interface MobileUniversalSearchProps {
  visible: boolean;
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
}

type FilterChipId = "all" | "projects" | "tasks" | "pinned" | "images" | "files";

const CHIPS: ReadonlyArray<{ id: FilterChipId; label: string }> = [
  { id: "all", label: "All" },
  { id: "projects", label: "Projects" },
  { id: "tasks", label: "Tasks" },
  { id: "pinned", label: "Pinned" },
  { id: "images", label: "Images" },
  { id: "files", label: "Files" },
];

export default function MobileUniversalSearch({
  visible,
  onClose,
  projects,
  sections,
  quanta,
  routes,
  unlockedProjectIds,
  onSelectProject,
  onSelectSingularity,
  onSelectQuanta,
}: MobileUniversalSearchProps) {
  const tokens = useAuroraTokens();
  const c = {
    surface: nativeColor(tokens.surface),
    paper: nativeColor(tokens.surfaceContainer),
    deep: nativeColor(tokens.surfaceContainerLow),
    inset: nativeColor(tokens.surfaceContainerHighest),
    ink: nativeColor(tokens.onSurface),
    muted: nativeColor(tokens.onSurfaceVariant),
    primary: nativeColor(tokens.primary),
    onPrimary: nativeColor(tokens.onPrimary),
    line: nativeColor(tokens.outlineVariant),
  };

  const [query, setQuery] = useState("");
  const [chip, setChip] = useState<FilterChipId>("all");
  const inputRef = useRef<TextInput | null>(null);

  useEffect(() => {
    if (!visible) return;
    setQuery("");
    setChip("all");
    const timer = setTimeout(() => inputRef.current?.focus(), 80);
    return () => clearTimeout(timer);
  }, [visible]);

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

  const results = useMemo(
    () =>
      runUniversalSearch({
        query: effectiveQuery,
        projects,
        sections,
        quanta,
        routes,
        unlockedProjectIds,
        limitPerGroup: 25,
      }),
    [effectiveQuery, projects, sections, quanta, routes, unlockedProjectIds],
  );

  const showSingularityJump =
    (chip === "all" || chip === "projects") &&
    (!query.trim() || "singularity".includes(query.trim().toLowerCase()));

  const visibleProjects = results.projects;
  const visibleSections = results.sections;
  const visibleQuanta = chip === "projects" ? [] : results.quanta;

  const totalCount =
    (showSingularityJump ? 1 : 0) +
    visibleProjects.length +
    visibleSections.length +
    visibleQuanta.length;

  return (
    <Modal
      visible={visible}
      animationType="slide"
      presentationStyle="fullScreen"
      onRequestClose={onClose}
    >
      <SafeAreaView
        style={[styles.safe, { backgroundColor: c.surface }]}
        edges={["top", "bottom"]}
      >
        {/* Top search bar */}
        <View
          style={[
            styles.header,
            { backgroundColor: c.deep, borderBottomColor: c.line },
          ]}
        >
          <View
            style={[
              styles.searchBox,
              { backgroundColor: c.inset, borderColor: c.line },
            ]}
          >
            <Search size={17} color={c.primary} />
            <TextInput
              ref={inputRef}
              style={[styles.input, { color: c.ink }]}
              value={query}
              onChangeText={setQuery}
              placeholder="Search projects, quanta, has:task…"
              placeholderTextColor={c.muted}
              autoFocus
              returnKeyType="search"
              autoCorrect={false}
            />
            {query.length > 0 && (
              <Pressable
                onPress={() => setQuery("")}
                hitSlop={8}
                accessibilityLabel="Clear search"
              >
                <X size={16} color={c.muted} />
              </Pressable>
            )}
          </View>
          <Pressable
            onPress={onClose}
            style={styles.cancelBtn}
            accessibilityRole="button"
            accessibilityLabel="Close search"
          >
            <Text style={[styles.cancelText, { color: c.primary }]}>Done</Text>
          </Pressable>
        </View>

        {/* Filter chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={[styles.chipsScroll, { borderBottomColor: c.line }]}
          contentContainerStyle={styles.chipsContent}
        >
          {CHIPS.map((item) => {
            const active = chip === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => setChip(item.id)}
                style={[
                  styles.chip,
                  {
                    backgroundColor: active ? c.primary : c.inset,
                    borderColor: active ? c.primary : c.line,
                  },
                ]}
              >
                {item.id === "projects" && (
                  <Folder size={13} color={active ? c.onPrimary : c.muted} />
                )}
                {item.id === "tasks" && (
                  <CheckSquare size={13} color={active ? c.onPrimary : c.muted} />
                )}
                {item.id === "pinned" && (
                  <Pin size={13} color={active ? c.onPrimary : c.muted} />
                )}
                {item.id === "images" && (
                  <ImageIcon size={13} color={active ? c.onPrimary : c.muted} />
                )}
                {item.id === "files" && (
                  <File size={13} color={active ? c.onPrimary : c.muted} />
                )}
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? c.onPrimary : c.ink },
                  ]}
                >
                  {item.label}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>

        {/* Results */}
        <ScrollView
          style={styles.results}
          contentContainerStyle={styles.resultsContent}
          keyboardShouldPersistTaps="handled"
        >
          {totalCount === 0 ? (
            <View style={styles.empty}>
              <Text style={[styles.emptyTitle, { color: c.ink }]}>
                No results found
              </Text>
              <Text style={[styles.emptyHint, { color: c.muted }]}>
                Try free text or operators like has:image, has:task, is:pinned, or in:@Project.
              </Text>
            </View>
          ) : (
            <>
              {(showSingularityJump || visibleProjects.length > 0) && (
                <View style={styles.section}>
                  <Text style={[styles.sectionLabel, { color: c.muted }]}>
                    PROJECTS
                  </Text>
                  {showSingularityJump && (
                    <Pressable
                      onPress={() => {
                        onSelectSingularity();
                        onClose();
                      }}
                      style={[
                        styles.row,
                        { backgroundColor: c.paper, borderColor: c.line },
                      ]}
                    >
                      <View
                        style={[styles.iconBox, { backgroundColor: c.inset }]}
                      >
                        <Sparkles size={16} color={c.primary} />
                      </View>
                      <View style={styles.rowBody}>
                        <Text style={[styles.rowTitle, { color: c.ink }]}>
                          Singularity
                        </Text>
                        <Text style={[styles.rowSub, { color: c.muted }]}>
                          Unorganized inbox
                        </Text>
                      </View>
                    </Pressable>
                  )}

                  {visibleProjects.map((item) => (
                    <Pressable
                      key={item.id}
                      onPress={() => {
                        onSelectProject(item.project.id);
                        onClose();
                      }}
                      style={[
                        styles.row,
                        { backgroundColor: c.paper, borderColor: c.line },
                      ]}
                    >
                      <View
                        style={[styles.iconBox, { backgroundColor: c.inset }]}
                      >
                        {item.locked ? (
                          <Lock size={16} color={c.primary} />
                        ) : item.isSubproject ? (
                          <CornerDownRight size={16} color={c.primary} />
                        ) : (
                          <Folder size={16} color={c.primary} />
                        )}
                      </View>
                      <View style={styles.rowBody}>
                        <Text
                          numberOfLines={1}
                          style={[styles.rowTitle, { color: c.ink }]}
                        >
                          {item.project.name}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[styles.rowSub, { color: c.muted }]}
                        >
                          {item.fullPath}
                          {item.locked ? " · Locked" : ""}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}

              {visibleSections.length > 0 && (
                <View style={styles.section}>
                  <Text style={[styles.sectionLabel, { color: c.muted }]}>
                    SECTIONS
                  </Text>
                  {visibleSections.map((item) => (
                    <Pressable
                      key={item.id}
                      onPress={() => {
                        onSelectProject(item.project.id, item.section.id);
                        onClose();
                      }}
                      style={[
                        styles.row,
                        { backgroundColor: c.paper, borderColor: c.line },
                      ]}
                    >
                      <View
                        style={[styles.iconBox, { backgroundColor: c.inset }]}
                      >
                        <Hash size={16} color={c.primary} />
                      </View>
                      <View style={styles.rowBody}>
                        <Text
                          numberOfLines={1}
                          style={[styles.rowTitle, { color: c.ink }]}
                        >
                          /{item.section.name}
                        </Text>
                        <Text
                          numberOfLines={1}
                          style={[styles.rowSub, { color: c.muted }]}
                        >
                          in {item.projectFullPath}
                        </Text>
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}

              {visibleQuanta.length > 0 && (
                <View style={styles.section}>
                  <Text style={[styles.sectionLabel, { color: c.muted }]}>
                    QUANTA
                  </Text>
                  {visibleQuanta.map((item) => (
                    <Pressable
                      key={item.id}
                      onPress={() => {
                        onSelectQuanta(
                          item.quanta,
                          item.projectId,
                          item.sectionId,
                        );
                        onClose();
                      }}
                      style={[
                        styles.row,
                        { backgroundColor: c.paper, borderColor: c.line },
                      ]}
                    >
                      <View
                        style={[styles.iconBox, { backgroundColor: c.inset }]}
                      >
                        {item.quanta.pinned ? (
                          <Pin size={15} color={c.primary} />
                        ) : item.quanta.kind === "task" ? (
                          <CheckSquare size={15} color={c.primary} />
                        ) : (
                          <Sparkles size={15} color={c.primary} />
                        )}
                      </View>
                      <View style={styles.rowBody}>
                        <Text
                          numberOfLines={2}
                          style={[styles.rowTitle, { color: c.ink }]}
                        >
                          {item.snippet}
                        </Text>
                        <View style={styles.metaRow}>
                          <Text
                            numberOfLines={1}
                            style={[styles.rowSub, { color: c.muted }]}
                          >
                            {item.projectName
                              ? `@${item.projectName}${item.sectionName ? ` /${item.sectionName}` : ""}`
                              : "Singularity"}
                          </Text>
                          {item.quanta.kind && item.quanta.kind !== "note" && (
                            <Text
                              style={[
                                styles.metaBadge,
                                { backgroundColor: c.inset, color: c.primary },
                              ]}
                            >
                              &amp;{item.quanta.kind}
                            </Text>
                          )}
                          {item.quanta.attachments.length > 0 && (
                            <View style={styles.attMeta}>
                              <Paperclip size={11} color={c.muted} />
                              <Text style={[styles.rowSub, { color: c.muted }]}>
                                {item.quanta.attachments.length}
                              </Text>
                            </View>
                          )}
                        </View>
                      </View>
                    </Pressable>
                  ))}
                </View>
              )}
            </>
          )}
        </ScrollView>
      </SafeAreaView>
    </Modal>
  );
}

const styles = StyleSheet.create({
  safe: {
    flex: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
    borderBottomWidth: 1,
  },
  searchBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    height: 42,
    borderRadius: 12,
    borderWidth: 1,
  },
  input: {
    flex: 1,
    fontSize: 15,
    paddingVertical: 0,
  },
  cancelBtn: {
    paddingHorizontal: 4,
    paddingVertical: 8,
  },
  cancelText: {
    fontSize: 15,
    fontWeight: "600",
  },
  chipsScroll: {
    flexGrow: 0,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  chipsContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  chipText: {
    fontSize: 13,
    fontWeight: "600",
  },
  results: {
    flex: 1,
  },
  resultsContent: {
    padding: 14,
    gap: 16,
  },
  section: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 11,
    fontWeight: "700",
    letterSpacing: 0.7,
    marginLeft: 4,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    padding: 11,
    borderRadius: 13,
    borderWidth: 1,
  },
  iconBox: {
    width: 34,
    height: 34,
    borderRadius: 10,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: {
    flex: 1,
    gap: 3,
  },
  rowTitle: {
    fontSize: 14.5,
    fontWeight: "600",
  },
  rowSub: {
    fontSize: 12.5,
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  metaBadge: {
    fontSize: 11,
    fontWeight: "600",
    paddingHorizontal: 6,
    paddingVertical: 1,
    borderRadius: 6,
    overflow: "hidden",
  },
  attMeta: {
    flexDirection: "row",
    alignItems: "center",
    gap: 3,
  },
  empty: {
    paddingVertical: 48,
    paddingHorizontal: 24,
    alignItems: "center",
    gap: 8,
  },
  emptyTitle: {
    fontSize: 16,
    fontWeight: "600",
  },
  emptyHint: {
    fontSize: 13.5,
    textAlign: "center",
    lineHeight: 20,
  },
});
