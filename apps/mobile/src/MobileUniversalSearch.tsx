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
import type {
  ProjectRecord,
  QuantaRecord,
  QuantaRouteRecord,
  SectionRecord,
} from "@quanta/shared/quanta";
import { runUniversalSearch } from "@quanta/shared/search";
import { useColors } from "./colors";
import { type } from "./type";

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
  const c = useColors();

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
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <SafeAreaView
        style={[styles.safe, { backgroundColor: c.surface }]}
        edges={["top", "bottom"]}
      >
        {/* Top search bar */}
        <View style={styles.header}>
          <View style={[styles.searchBox, c.raised]}>
            <Search size={17} color={c.muted} />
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
            style={[styles.cancelBtn, c.raised]}
            accessibilityRole="button"
            accessibilityLabel="Close search"
          >
            <Text style={[styles.cancelText, { color: c.ink }]}>Done</Text>
          </Pressable>
        </View>

        {/* Filter chips */}
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          style={styles.chipsScroll}
          contentContainerStyle={[styles.chipsContent, { backgroundColor: c.inset }]}
        >
          {CHIPS.map((item) => {
            const active = chip === item.id;
            return (
              <Pressable
                key={item.id}
                onPress={() => setChip(item.id)}
                style={[
                  styles.chip,
                  active && { backgroundColor: c.paper, boxShadow: c.shadowTap },
                ]}
              >
                {item.id === "projects" && (
                  <Folder size={13} color={active ? c.ink : c.muted} />
                )}
                {item.id === "tasks" && (
                  <CheckSquare size={13} color={active ? c.ink : c.muted} />
                )}
                {item.id === "pinned" && (
                  <Pin size={13} color={active ? c.ink : c.muted} />
                )}
                {item.id === "images" && (
                  <ImageIcon size={13} color={active ? c.ink : c.muted} />
                )}
                {item.id === "files" && (
                  <File size={13} color={active ? c.ink : c.muted} />
                )}
                <Text
                  style={[
                    styles.chipText,
                    { color: active ? c.ink : c.muted },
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
              <Text style={[type.heading, { color: c.ink }]}>
                Nothing matches yet
              </Text>
              <Text style={[type.empty, { color: c.muted }]}>
                Try free text or filters like has:image, has:task, is:pinned, or in:@Project.
              </Text>
            </View>
          ) : (
            <>
              {(showSingularityJump || visibleProjects.length > 0) && (
                <View style={styles.section}>
                  <Text style={[styles.sectionLabel, { color: c.muted }]}>
                    Projects
                  </Text>
                  {showSingularityJump && (
                    <Pressable
                      onPress={() => {
                        onSelectSingularity();
                        onClose();
                      }}
                      style={[
                        styles.row,
                        {
                          backgroundColor: c.paper,
                          borderColor: c.hairline,
                          boxShadow: c.shadowTap,
                        },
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
                        {
                          backgroundColor: c.paper,
                          borderColor: c.hairline,
                          boxShadow: c.shadowTap,
                        },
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
                    Sections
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
                        {
                          backgroundColor: c.paper,
                          borderColor: c.hairline,
                          boxShadow: c.shadowTap,
                        },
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
                    Quanta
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
                        {
                          backgroundColor: c.paper,
                          borderColor: c.hairline,
                          boxShadow: c.shadowTap,
                        },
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
                              ? `${item.projectName}${item.sectionName ? ` /${item.sectionName}` : ""}`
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
    paddingTop: 10,
    paddingBottom: 8,
  },
  searchBox: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 14,
    height: 46,
    borderRadius: 23,
  },
  input: {
    flex: 1,
    fontSize: 15.5,
    fontFamily: "DMSans_400Regular",
    paddingVertical: 0,
  },
  cancelBtn: {
    height: 46,
    paddingHorizontal: 16,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  cancelText: {
    fontSize: 14.5,
    fontFamily: "DMSans_600SemiBold",
  },
  chipsScroll: {
    flexGrow: 0,
    alignSelf: "flex-start",
    maxWidth: "100%",
    marginHorizontal: 14,
    marginBottom: 4,
    borderRadius: 16,
  },
  chipsContent: {
    flexDirection: "row",
    alignItems: "center",
    gap: 2,
    padding: 4,
    borderRadius: 16,
  },
  chip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
  },
  chipText: {
    fontSize: 13.5,
    fontFamily: "DMSans_500Medium",
  },
  results: {
    flex: 1,
  },
  resultsContent: {
    padding: 14,
    gap: 18,
  },
  section: {
    gap: 8,
  },
  sectionLabel: {
    fontSize: 13,
    fontFamily: "DMSans_500Medium",
    marginLeft: 6,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    borderRadius: 18,
    borderWidth: 1,
  },
  iconBox: {
    width: 34,
    height: 34,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  rowBody: {
    flex: 1,
    gap: 2,
  },
  rowTitle: {
    fontSize: 15.5,
    fontFamily: "DMSans_500Medium",
  },
  rowSub: {
    fontSize: 12.5,
    fontFamily: "DMSans_400Regular",
  },
  metaRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    flexWrap: "wrap",
  },
  metaBadge: {
    fontSize: 11,
    fontFamily: "DMSans_600SemiBold",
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
    paddingVertical: 56,
    paddingHorizontal: 28,
    alignItems: "center",
    gap: 8,
  },
});
