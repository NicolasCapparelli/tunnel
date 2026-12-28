import { useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  Animated,
  Dimensions,
  Easing,
  Modal,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
  type GestureResponderEvent,
} from "react-native";
import * as Haptics from "expo-haptics";
import {
  ChevronDown,
  ChevronRight,
  GripVertical,
  ListPlus,
  Lock,
  LockOpen,
  MoreHorizontal,
  Plus,
  Sparkles,
  X,
} from "lucide-react-native";
import { useAuroraTokens, nativeColor } from "@aurora/react-native";
import {
  buildProjectTree,
  type ProjectRecord,
  type ProjectTreeNode,
  type SidebarGroupRecord,
} from "@quanta/shared/quanta";
import {
  buildProjectDropCommand,
  canDropProjectOnTarget,
  resolveSidebarDrop,
  type ResolvedSidebarDrop,
  type SidebarDropRect,
} from "@quanta/shared/sidebar-dnd";

type FlatRow =
  | { kind: "ungrouped-header"; key: string }
  | { kind: "group-header"; key: string; group: SidebarGroupRecord }
  | { kind: "group-empty"; key: string; group: SidebarGroupRecord }
  | { kind: "project"; key: string; node: ProjectTreeNode };

interface MobileProjectDrawerProps {
  visible: boolean;
  side: "left" | "right";
  projects: readonly ProjectRecord[];
  sidebarGroups: readonly SidebarGroupRecord[];
  activeSelection:
    | { kind: "prism" }
    | { kind: "singularity" }
    | { kind: "project"; projectId: string };
  unlockedProjectIds?: ReadonlySet<string>;
  onClose: () => void;
  onSelectSingularity: () => void;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (
    name: string,
    parentId: string | null,
    groupId?: string | null,
  ) => Promise<void>;
  onCreateSection: (
    projectId: string,
    name: string,
    options?: { universal?: boolean },
  ) => Promise<void>;
  onSetProjectLock?: (
    projectId: string,
    options: { locked: boolean; passphrase?: string },
  ) => Promise<void>;
  onRenameProject: (projectId: string, name: string) => Promise<void>;
  onMoveProject: (projectId: string, newParentId: string | null) => Promise<void>;
  onArrangeProject: (options: {
    projectId: string;
    parentId: string | null;
    groupId: string | null;
    beforeProjectId?: string | null;
    afterProjectId?: string | null;
  }) => Promise<void>;
  onDeleteProject: (projectId: string) => Promise<void>;
  onCreateSidebarGroup: (name: string) => Promise<void>;
  onRenameSidebarGroup: (groupId: string, name: string) => Promise<void>;
  onDeleteSidebarGroup: (groupId: string) => Promise<void>;
}

export default function MobileProjectDrawer({
  visible,
  side,
  projects,
  sidebarGroups,
  activeSelection,
  unlockedProjectIds,
  onClose,
  onSelectSingularity,
  onSelectProject,
  onCreateProject,
  onCreateSection,
  onSetProjectLock,
  onRenameProject,
  onMoveProject,
  onArrangeProject,
  onDeleteProject,
  onCreateSidebarGroup,
  onRenameSidebarGroup,
  onDeleteSidebarGroup,
}: MobileProjectDrawerProps) {
  const tokens = useAuroraTokens();
  const c = {
    paper: nativeColor(tokens.surfaceContainer),
    deep: nativeColor(tokens.surfaceContainerLow),
    inset: nativeColor(tokens.surfaceContainerHighest),
    ink: nativeColor(tokens.onSurface),
    muted: nativeColor(tokens.onSurfaceVariant),
    primary: nativeColor(tokens.primary),
    onPrimary: nativeColor(tokens.onPrimary),
    line: nativeColor(tokens.outlineVariant),
    error: nativeColor(tokens.error),
  };

  const { roots, flat } = useMemo(() => buildProjectTree(projects), [projects]);
  const sortedGroups = useMemo(
    () =>
      [...sidebarGroups].sort(
        (a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name),
      ),
    [sidebarGroups],
  );
  const validGroupIds = useMemo(
    () => new Set(sortedGroups.map((g) => g.id)),
    [sortedGroups],
  );

  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(new Set());
  const [createModal, setCreateModal] = useState<{
    kind: "project" | "section" | "group";
    parentId: string | null;
    groupId?: string | null;
    projectId?: string;
    label: string;
  } | null>(null);
  const [nameInput, setNameInput] = useState("");
  const [sectionUniversal, setSectionUniversal] = useState(false);
  const [actionNode, setActionNode] = useState<ProjectTreeNode | null>(null);
  const [actionGroup, setActionGroup] = useState<SidebarGroupRecord | null>(null);
  const [renameTarget, setRenameTarget] = useState<{
    kind: "project" | "group";
    id: string;
  } | null>(null);
  const [moveTarget, setMoveTarget] = useState<ProjectRecord | null>(null);
  const [lockTarget, setLockTarget] = useState<ProjectRecord | null>(null);
  const [lockPass, setLockPass] = useState("");

  // Smooth native-driver slide-in / slide-out drawer animation
  const [mounted, setMounted] = useState(visible);
  const [reduceMotion, setReduceMotion] = useState(false);
  const [sheetWidth, setSheetWidth] = useState(() =>
    Math.min(Math.round(Dimensions.get("window").width * 0.82), 332),
  );
  const progress = useRef(new Animated.Value(visible ? 1 : 0)).current;

  useEffect(() => {
    let active = true;
    void AccessibilityInfo.isReduceMotionEnabled()
      .then((enabled) => {
        if (active) setReduceMotion(Boolean(enabled));
      })
      .catch(() => {});
    const sub = AccessibilityInfo.addEventListener(
      "reduceMotionChanged",
      (enabled) => setReduceMotion(Boolean(enabled)),
    );
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      Animated.timing(progress, {
        toValue: 1,
        duration: reduceMotion ? 0 : 250,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }).start();
    } else if (mounted) {
      Animated.timing(progress, {
        toValue: 0,
        duration: reduceMotion ? 0 : 210,
        easing: Easing.in(Easing.cubic),
        useNativeDriver: true,
      }).start(({ finished }) => {
        if (finished) setMounted(false);
      });
    }
  }, [visible, mounted, reduceMotion, progress]);

  const sheetTranslateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [side === "left" ? -sheetWidth : sheetWidth, 0],
  });

  // Touch drag-and-drop state + synchronous refs for capture-phase responder reliability
  const [draggingNode, setDraggingNode] = useState<ProjectTreeNode | null>(null);
  const [dragPageY, setDragPageY] = useState(0);
  const [dropTarget, setDropTarget] = useState<ResolvedSidebarDrop | null>(null);
  const draggingNodeRef = useRef<ProjectTreeNode | null>(null);
  const dropTargetRef = useRef<ResolvedSidebarDrop | null>(null);

  const scrollViewRef = useRef<View | null>(null);
  const scrollTopPageYRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  const rowLayoutsRef = useRef<Map<string, { y: number; height: number }>>(
    new Map(),
  );

  // Build flat ordered rows for rendering & exact drag hit-testing
  const rows = useMemo<FlatRow[]>(() => {
    const out: FlatRow[] = [{ kind: "ungrouped-header", key: "__ungrouped__" }];
    const pushTree = (node: ProjectTreeNode) => {
      out.push({ kind: "project", key: `p:${node.project.id}`, node });
      if (!collapsed.has(node.project.id)) {
        for (const child of node.children) pushTree(child);
      }
    };

    const ungrouped = roots.filter(
      (n) => !n.project.groupId || !validGroupIds.has(n.project.groupId),
    );
    for (const root of ungrouped) pushTree(root);

    for (const grp of sortedGroups) {
      out.push({ kind: "group-header", key: `g:${grp.id}`, group: grp });
      if (!collapsedGroups.has(grp.id)) {
        const grpRoots = roots.filter((n) => n.project.groupId === grp.id);
        if (grpRoots.length === 0) {
          out.push({ kind: "group-empty", key: `ge:${grp.id}`, group: grp });
        } else {
          for (const root of grpRoots) pushTree(root);
        }
      }
    }
    return out;
  }, [roots, sortedGroups, validGroupIds, collapsed, collapsedGroups]);

  const toggle = (id: string) =>
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const toggleGroup = (id: string) =>
    setCollapsedGroups((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const canDropOn = (dragId: string, targetId: string) =>
    canDropProjectOnTarget(dragId, targetId, projects);

  const resolveDropAtPageY = (
    pageY: number,
    dragNode: ProjectTreeNode,
  ): ResolvedSidebarDrop | null => {
    const contentY = pageY - scrollTopPageYRef.current + scrollOffsetRef.current;
    const rects: SidebarDropRect[] = [];
    for (const row of rows) {
      const rect = rowLayoutsRef.current.get(row.key);
      if (!rect) continue;
      const top = rect.y;
      const bottom = rect.y + rect.height;
      if (row.kind === "ungrouped-header") {
        rects.push({ kind: "ungrouped", top, bottom });
      } else if (row.kind === "group-header" || row.kind === "group-empty") {
        rects.push({
          kind: "group",
          groupId: row.group.id,
          groupName: row.group.name,
          top,
          bottom,
        });
      } else if (row.kind === "project") {
        rects.push({
          kind: "project",
          project: row.node.project,
          top,
          bottom,
        });
      }
    }
    return resolveSidebarDrop({
      pointerY: contentY,
      dragging: { kind: "project", projectId: dragNode.project.id },
      rects,
      allProjects: projects,
    });
  };

  const startDrag = (node: ProjectTreeNode, e: GestureResponderEvent) => {
    const pageY = e.nativeEvent.pageY;
    draggingNodeRef.current = node;
    setDraggingNode(node);
    setDragPageY(pageY);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    scrollViewRef.current?.measureInWindow((_x, y) => {
      scrollTopPageYRef.current = y;
      if (!draggingNodeRef.current) return;
      const next = resolveDropAtPageY(pageY, node);
      dropTargetRef.current = next;
      setDropTarget(next);
    });
  };

  const moveDrag = (e: GestureResponderEvent) => {
    const dragged = draggingNodeRef.current;
    if (!dragged) return;
    const pageY = e.nativeEvent.pageY;
    setDragPageY(pageY);
    const next = resolveDropAtPageY(pageY, dragged);
    dropTargetRef.current = next;
    setDropTarget(next);
  };

  const endDrag = async () => {
    const dragged = draggingNodeRef.current;
    const target = dropTargetRef.current;
    draggingNodeRef.current = null;
    dropTargetRef.current = null;
    setDraggingNode(null);
    setDropTarget(null);
    if (!dragged || !target || target.kind === "reorder-group") return;

    const cmd = buildProjectDropCommand({
      draggedProjectId: dragged.project.id,
      drop: target,
      validGroupIds,
    });
    await onArrangeProject(cmd);
    if (target.kind === "group" && target.groupId) {
      setCollapsedGroups((prev) => {
        const next = new Set(prev);
        next.delete(target.groupId!);
        return next;
      });
    } else if (target.kind === "project" && target.position === "inside") {
      setCollapsed((prev) => {
        const next = new Set(prev);
        next.delete(target.targetProject.id);
        return next;
      });
    }
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  return (
    <Modal
      visible={mounted}
      transparent
      animationType="none"
      statusBarTranslucent
      onRequestClose={onClose}
    >
      <View
        pointerEvents={visible ? "auto" : "none"}
        style={[
          styles.overlay,
          { flexDirection: side === "left" ? "row" : "row-reverse" },
        ]}
      >
        <Animated.View
          style={[
            StyleSheet.absoluteFill,
            styles.backdrop,
            { opacity: progress },
          ]}
        >
          <Pressable
            accessibilityLabel="Close projects drawer"
            style={StyleSheet.absoluteFill}
            onPress={onClose}
          />
        </Animated.View>

        <Animated.View
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 0 && w !== sheetWidth) setSheetWidth(w);
          }}
          style={[
            styles.sheet,
            side === "left" ? styles.sheetLeft : styles.sheetRight,
            {
              backgroundColor: c.deep,
              borderColor: c.line,
              transform: [{ translateX: sheetTranslateX }],
            },
          ]}
          onMoveShouldSetResponderCapture={() => Boolean(draggingNodeRef.current)}
          onStartShouldSetResponder={() => Boolean(draggingNodeRef.current)}
          onMoveShouldSetResponder={() => Boolean(draggingNodeRef.current)}
          onResponderMove={moveDrag}
          onResponderRelease={() => void endDrag()}
          onResponderTerminate={() => {
            draggingNodeRef.current = null;
            dropTargetRef.current = null;
            setDraggingNode(null);
            setDropTarget(null);
          }}
        >
          <View style={[styles.header, { borderBottomColor: c.line }]}>
            <Text style={[styles.title, { color: c.ink }]}>Quanta</Text>
            <Pressable hitSlop={10} onPress={onClose}>
              <X size={20} color={c.muted} />
            </Pressable>
          </View>

          <Pressable
            onPress={() => {
              onSelectSingularity();
              onClose();
            }}
            style={[
              styles.singularityBtn,
              activeSelection.kind === "singularity" && {
                backgroundColor: c.paper,
              },
            ]}
          >
            <Sparkles
              size={16}
              color={
                activeSelection.kind === "singularity" ? c.primary : c.ink
              }
            />
            <Text
              style={[
                styles.rowName,
                {
                  color:
                    activeSelection.kind === "singularity"
                      ? c.primary
                      : c.ink,
                },
              ]}
            >
              Singularity
            </Text>
          </Pressable>

          <View
            ref={scrollViewRef}
            style={{ flex: 1 }}
            onLayout={() => {
              scrollViewRef.current?.measureInWindow((_x, y) => {
                scrollTopPageYRef.current = y;
              });
            }}
          >
            <ScrollView
              style={styles.scroll}
              scrollEnabled={!draggingNode}
              scrollEventThrottle={16}
              onScroll={(e) => {
                scrollOffsetRef.current = e.nativeEvent.contentOffset.y;
              }}
            >
              {rows.map((row) => {
                if (row.kind === "ungrouped-header") {
                  const isActiveDrop =
                    dropTarget?.kind === "group" && dropTarget.groupId === null;
                  return (
                    <View
                      key={row.key}
                      onLayout={(e) =>
                        rowLayoutsRef.current.set(row.key, {
                          y: e.nativeEvent.layout.y,
                          height: e.nativeEvent.layout.height,
                        })
                      }
                      style={[
                        styles.sectionHeader,
                        isActiveDrop && {
                          backgroundColor: c.paper,
                          borderColor: c.primary,
                          borderWidth: 1,
                        },
                      ]}
                    >
                      <Text style={[styles.sectionLabel, { color: c.muted }]}>
                        PROJECTS
                      </Text>
                      <View style={styles.headerActionBtns}>
                        <Pressable
                          accessibilityLabel="New sidebar section"
                          hitSlop={10}
                          onPress={() => {
                            setNameInput("");
                            setCreateModal({
                              kind: "group",
                              parentId: null,
                              label: "New sidebar section",
                            });
                          }}
                        >
                          <ListPlus size={18} color={c.primary} />
                        </Pressable>
                        <Pressable
                          accessibilityLabel="New project"
                          hitSlop={10}
                          onPress={() => {
                            setNameInput("");
                            setCreateModal({
                              kind: "project",
                              parentId: null,
                              groupId: null,
                              label: "New project",
                            });
                          }}
                        >
                          <Plus size={18} color={c.primary} />
                        </Pressable>
                      </View>
                    </View>
                  );
                }

                if (row.kind === "group-header") {
                  const isGrpCollapsed = collapsedGroups.has(row.group.id);
                  const isDropHere =
                    dropTarget?.kind === "group" &&
                    dropTarget.groupId === row.group.id;
                  return (
                    <View
                      key={row.key}
                      onLayout={(e) =>
                        rowLayoutsRef.current.set(row.key, {
                          y: e.nativeEvent.layout.y,
                          height: e.nativeEvent.layout.height,
                        })
                      }
                      style={[
                        styles.groupHeader,
                        isDropHere && {
                          backgroundColor: c.paper,
                          borderColor: c.primary,
                          borderWidth: 1,
                        },
                      ]}
                    >
                      <Pressable
                        style={styles.groupToggle}
                        onPress={() => toggleGroup(row.group.id)}
                      >
                        <Text
                          style={[styles.groupTitle, { color: c.muted }]}
                          numberOfLines={1}
                        >
                          {row.group.name}
                        </Text>
                        {isGrpCollapsed ? (
                          <ChevronRight size={14} color={c.muted} />
                        ) : (
                          <ChevronDown size={14} color={c.muted} />
                        )}
                      </Pressable>
                      <Pressable
                        hitSlop={8}
                        onPress={() => {
                          setNameInput("");
                          setCreateModal({
                            kind: "project",
                            parentId: null,
                            groupId: row.group.id,
                            label: `New project in ${row.group.name}`,
                          });
                        }}
                        style={styles.moreBtn}
                      >
                        <Plus size={15} color={c.muted} />
                      </Pressable>
                      <Pressable
                        hitSlop={8}
                        onPress={() => setActionGroup(row.group)}
                        style={styles.moreBtn}
                      >
                        <MoreHorizontal size={15} color={c.muted} />
                      </Pressable>
                    </View>
                  );
                }

                if (row.kind === "group-empty") {
                  const isDropHere =
                    dropTarget?.kind === "group" &&
                    dropTarget.groupId === row.group.id;
                  return (
                    <View
                      key={row.key}
                      onLayout={(e) =>
                        rowLayoutsRef.current.set(row.key, {
                          y: e.nativeEvent.layout.y,
                          height: e.nativeEvent.layout.height,
                        })
                      }
                      style={[
                        styles.groupEmpty,
                        {
                          borderColor: isDropHere ? c.primary : c.line,
                          backgroundColor: isDropHere ? c.paper : "transparent",
                        },
                      ]}
                    >
                      <Text style={[styles.groupEmptyText, { color: c.muted }]}>
                        Drag a project here
                      </Text>
                    </View>
                  );
                }

                // Project row
                const node = row.node;
                const isCollapsed = collapsed.has(node.project.id);
                const hasKids = node.children.length > 0;
                const isActive =
                  activeSelection.kind === "project" &&
                  activeSelection.projectId === node.project.id;
                const isBeingDragged = draggingNode?.project.id === node.project.id;
                const dropPos =
                  dropTarget?.kind === "project" &&
                  dropTarget.targetProject.id === node.project.id
                    ? dropTarget.position
                    : null;

                return (
                  <View
                    key={row.key}
                    onLayout={(e) =>
                      rowLayoutsRef.current.set(row.key, {
                        y: e.nativeEvent.layout.y,
                        height: e.nativeEvent.layout.height,
                      })
                    }
                    style={[
                      styles.row,
                      node.depth > 0
                        ? {
                            marginLeft: 14 + (node.depth - 1) * 20,
                            paddingLeft: 12,
                            borderLeftWidth: 1,
                            borderLeftColor: c.line,
                            borderTopLeftRadius: 0,
                            borderBottomLeftRadius: 0,
                          }
                        : { paddingLeft: 10 },
                      isActive && { backgroundColor: c.paper },
                      isBeingDragged && { opacity: 0.35 },
                      dropPos === "inside" && {
                        backgroundColor: c.paper,
                        borderColor: c.primary,
                        borderWidth: 1.5,
                      },
                    ]}
                  >
                    {dropPos === "before" && (
                      <View
                        style={[
                          styles.dropBarTop,
                          { backgroundColor: c.primary },
                        ]}
                      />
                    )}
                    {dropPos === "after" && (
                      <View
                        style={[
                          styles.dropBarBottom,
                          { backgroundColor: c.primary },
                        ]}
                      />
                    )}

                    {hasKids && (
                      <Pressable
                        hitSlop={8}
                        onPress={() => toggle(node.project.id)}
                        style={styles.chevronBtn}
                      >
                        {isCollapsed ? (
                          <ChevronRight size={15} color={c.muted} />
                        ) : (
                          <ChevronDown size={15} color={c.muted} />
                        )}
                      </Pressable>
                    )}

                    <Pressable
                      style={styles.rowMain}
                      delayLongPress={240}
                      onLongPress={(e) => startDrag(node, e)}
                      onPress={() => {
                        if (draggingNode) return;
                        onSelectProject(node.project.id);
                        onClose();
                      }}
                    >
                      <Text
                        numberOfLines={1}
                        style={[
                          styles.rowName,
                          { color: isActive ? c.primary : c.ink },
                        ]}
                      >
                        {node.project.name}
                      </Text>
                      {node.project.locked &&
                        (unlockedProjectIds?.has(node.project.id) ? (
                          <LockOpen size={13} color={c.primary} />
                        ) : (
                          <Lock size={13} color={c.muted} />
                        ))}
                    </Pressable>

                    <View
                      style={styles.dragHandle}
                      onStartShouldSetResponder={() => true}
                      onResponderGrant={(e) => startDrag(node, e)}
                      onResponderMove={moveDrag}
                      onResponderRelease={() => void endDrag()}
                    >
                      <GripVertical size={15} color={c.muted} />
                    </View>

                    <Pressable
                      hitSlop={8}
                      onPress={() => setActionNode(node)}
                      style={styles.moreBtn}
                    >
                      <MoreHorizontal size={16} color={c.muted} />
                    </Pressable>
                  </View>
                );
              })}

              {roots.length === 0 && sortedGroups.length === 0 && (
                <Text style={[styles.empty, { color: c.muted }]}>
                  No projects yet. Type @Name in Prism or tap + above.
                </Text>
              )}
            </ScrollView>
          </View>

          {/* Floating drag indicator */}
          {draggingNode && (
            <View
              pointerEvents="none"
              style={[
                styles.dragGhost,
                {
                  top: Math.max(54, dragPageY - 24),
                  backgroundColor: c.paper,
                  borderColor: c.primary,
                },
              ]}
            >
              <Text style={[styles.dragGhostName, { color: c.ink }]} numberOfLines={1}>
                {draggingNode.project.name}
              </Text>
              {dropTarget && (
                <Text style={[styles.dragGhostHint, { color: c.primary }]} numberOfLines={1}>
                  {dropTarget.label}
                </Text>
              )}
            </View>
          )}
        </Animated.View>
      </View>

      {/* Project actions sheet */}
      <Modal
        visible={Boolean(actionNode)}
        transparent
        animationType="fade"
        onRequestClose={() => setActionNode(null)}
      >
        <Pressable style={styles.centerScrim} onPress={() => setActionNode(null)}>
          <View style={[styles.dialog, { backgroundColor: c.paper, borderColor: c.line }]}>
            <Text style={[styles.dialogTitle, { color: c.ink }]}>
              {actionNode?.fullPath}
            </Text>
            <Pressable
              style={styles.dialogItem}
              onPress={() => {
                if (!actionNode) return;
                setNameInput("");
                setCreateModal({
                  kind: "project",
                  parentId: actionNode.project.id,
                  label: `New subproject in ${actionNode.project.name}`,
                });
                setActionNode(null);
              }}
            >
              <Text style={[styles.dialogItemText, { color: c.ink }]}>
                New subproject
              </Text>
            </Pressable>
            <Pressable
              style={styles.dialogItem}
              onPress={() => {
                if (!actionNode) return;
                setNameInput("");
                setSectionUniversal(false);
                setCreateModal({
                  kind: "section",
                  parentId: null,
                  projectId: actionNode.project.id,
                  label: `New /section in ${actionNode.project.name}`,
                });
                setActionNode(null);
              }}
            >
              <Text style={[styles.dialogItemText, { color: c.ink }]}>
                New /section
              </Text>
            </Pressable>
            {onSetProjectLock && (
              <Pressable
                style={styles.dialogItem}
                onPress={() => {
                  if (!actionNode) return;
                  setLockTarget(actionNode.project);
                  setLockPass("");
                  setActionNode(null);
                }}
              >
                <Text style={[styles.dialogItemText, { color: c.ink }]}>
                  {actionNode?.project.locked ? "Lock settings…" : "Lock project…"}
                </Text>
              </Pressable>
            )}
            <Pressable
              style={styles.dialogItem}
              onPress={() => {
                if (!actionNode) return;
                setNameInput(actionNode.project.name);
                setRenameTarget({ kind: "project", id: actionNode.project.id });
                setActionNode(null);
              }}
            >
              <Text style={[styles.dialogItemText, { color: c.ink }]}>
                Rename
              </Text>
            </Pressable>
            <Pressable
              style={styles.dialogItem}
              onPress={() => {
                if (!actionNode) return;
                setMoveTarget(actionNode.project);
                setActionNode(null);
              }}
            >
              <Text style={[styles.dialogItemText, { color: c.ink }]}>
                Move to…
              </Text>
            </Pressable>
            <Pressable
              style={styles.dialogItem}
              onPress={() => {
                const target = actionNode?.project;
                setActionNode(null);
                if (!target) return;
                Alert.alert(
                  `Delete "${target.name}"?`,
                  "This removes the project, its subprojects, and any exclusive quanta across synced devices.",
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Delete",
                      style: "destructive",
                      onPress: () => void onDeleteProject(target.id),
                    },
                  ],
                );
              }}
            >
              <Text style={[styles.dialogItemText, { color: c.error }]}>
                Delete
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* Sidebar Section actions sheet */}
      <Modal
        visible={Boolean(actionGroup)}
        transparent
        animationType="fade"
        onRequestClose={() => setActionGroup(null)}
      >
        <Pressable style={styles.centerScrim} onPress={() => setActionGroup(null)}>
          <View style={[styles.dialog, { backgroundColor: c.paper, borderColor: c.line }]}>
            <Text style={[styles.dialogTitle, { color: c.ink }]}>
              {actionGroup?.name}
            </Text>
            <Pressable
              style={styles.dialogItem}
              onPress={() => {
                if (!actionGroup) return;
                setNameInput("");
                setCreateModal({
                  kind: "project",
                  parentId: null,
                  groupId: actionGroup.id,
                  label: `New project in ${actionGroup.name}`,
                });
                setActionGroup(null);
              }}
            >
              <Text style={[styles.dialogItemText, { color: c.ink }]}>
                New project here
              </Text>
            </Pressable>
            <Pressable
              style={styles.dialogItem}
              onPress={() => {
                if (!actionGroup) return;
                setNameInput(actionGroup.name);
                setRenameTarget({ kind: "group", id: actionGroup.id });
                setActionGroup(null);
              }}
            >
              <Text style={[styles.dialogItemText, { color: c.ink }]}>
                Rename section
              </Text>
            </Pressable>
            <Pressable
              style={styles.dialogItem}
              onPress={() => {
                const grp = actionGroup;
                setActionGroup(null);
                if (!grp) return;
                Alert.alert(
                  `Delete section "${grp.name}"?`,
                  "Projects inside will stay intact and move to your ungrouped list.",
                  [
                    { text: "Cancel", style: "cancel" },
                    {
                      text: "Delete",
                      style: "destructive",
                      onPress: () => void onDeleteSidebarGroup(grp.id),
                    },
                  ],
                );
              }}
            >
              <Text style={[styles.dialogItemText, { color: c.error }]}>
                Delete section
              </Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* Create / Rename modal */}
      <Modal
        visible={Boolean(createModal || renameTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => {
          setCreateModal(null);
          setRenameTarget(null);
        }}
      >
        <Pressable
          style={styles.centerScrim}
          onPress={() => {
            setCreateModal(null);
            setRenameTarget(null);
          }}
        >
          <Pressable
            style={[styles.dialog, { backgroundColor: c.paper, borderColor: c.line }]}
            onPress={() => {}}
          >
            <Text style={[styles.dialogTitle, { color: c.ink }]}>
              {createModal
                ? createModal.label
                : renameTarget?.kind === "group"
                  ? "Rename sidebar section"
                  : "Rename project"}
            </Text>
            <TextInput
              autoFocus
              value={nameInput}
              onChangeText={setNameInput}
              placeholder={
                createModal?.kind === "group"
                  ? "Section name (e.g. Information, Work)"
                  : createModal?.kind === "section"
                    ? "Section name (e.g. games, tasks)"
                    : "Project name"
              }
              placeholderTextColor={c.muted}
              style={[
                styles.input,
                { backgroundColor: c.deep, borderColor: c.line, color: c.ink },
              ]}
            />
            {createModal?.kind === "section" && (
              <View style={styles.switchRow}>
                <Text style={[styles.switchLabel, { color: c.muted }]}>
                  Universal section (all &amp; future projects)
                </Text>
                <Switch
                  value={sectionUniversal}
                  onValueChange={setSectionUniversal}
                  thumbColor={sectionUniversal ? c.primary : c.muted}
                />
              </View>
            )}
            <View style={styles.dialogActions}>
              <Pressable
                onPress={() => {
                  setCreateModal(null);
                  setRenameTarget(null);
                  setSectionUniversal(false);
                }}
                style={styles.dialogBtn}
              >
                <Text style={{ color: c.muted, fontFamily: "DMSans_600SemiBold" }}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  if (!nameInput.trim()) return;
                  if (createModal?.kind === "group") {
                    await onCreateSidebarGroup(nameInput.trim());
                  } else if (createModal?.kind === "section" && createModal.projectId) {
                    await onCreateSection(createModal.projectId, nameInput.trim(), {
                      universal: sectionUniversal,
                    });
                  } else if (createModal) {
                    await onCreateProject(
                      nameInput.trim(),
                      createModal.parentId,
                      createModal.groupId ?? null,
                    );
                  } else if (renameTarget?.kind === "group") {
                    await onRenameSidebarGroup(renameTarget.id, nameInput.trim());
                  } else if (renameTarget) {
                    await onRenameProject(renameTarget.id, nameInput.trim());
                  }
                  setCreateModal(null);
                  setRenameTarget(null);
                  setSectionUniversal(false);
                }}
                style={[styles.dialogBtn, { backgroundColor: c.primary }]}
              >
                <Text style={{ color: c.onPrimary, fontFamily: "DMSans_600SemiBold" }}>
                  Save
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Lock Project Modal */}
      <Modal
        visible={Boolean(lockTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setLockTarget(null)}
      >
        <Pressable style={styles.centerScrim} onPress={() => setLockTarget(null)}>
          <Pressable
            style={[styles.dialog, { backgroundColor: c.paper, borderColor: c.line }]}
            onPress={() => {}}
          >
            <Text style={[styles.dialogTitle, { color: c.ink }]}>
              {lockTarget?.locked
                ? `Lock settings: ${lockTarget.name}`
                : `Lock "${lockTarget?.name}"`}
            </Text>
            <Text style={[styles.switchLabel, { color: c.muted, marginBottom: 4 }]}>
              Quanta can still be sent into locked projects from Prism anytime. Opening requires biometrics or this passphrase.
            </Text>
            <TextInput
              autoFocus
              secureTextEntry
              value={lockPass}
              onChangeText={setLockPass}
              placeholder={
                lockTarget?.locked
                  ? "New passphrase (optional)"
                  : "Set passphrase"
              }
              placeholderTextColor={c.muted}
              style={[
                styles.input,
                { backgroundColor: c.deep, borderColor: c.line, color: c.ink },
              ]}
            />
            <View style={styles.dialogActions}>
              {lockTarget?.locked && (
                <Pressable
                  onPress={async () => {
                    if (!lockTarget || !onSetProjectLock) return;
                    await onSetProjectLock(lockTarget.id, { locked: false });
                    setLockTarget(null);
                  }}
                  style={styles.dialogBtn}
                >
                  <Text style={{ color: c.error, fontFamily: "DMSans_600SemiBold" }}>
                    Remove lock
                  </Text>
                </Pressable>
              )}
              <Pressable onPress={() => setLockTarget(null)} style={styles.dialogBtn}>
                <Text style={{ color: c.muted, fontFamily: "DMSans_600SemiBold" }}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  if (!lockTarget || !onSetProjectLock) return;
                  if (!lockTarget.locked && !lockPass.trim()) return;
                  await onSetProjectLock(lockTarget.id, {
                    locked: true,
                    passphrase: lockPass.trim() || undefined,
                  });
                  setLockTarget(null);
                  setLockPass("");
                }}
                style={[styles.dialogBtn, { backgroundColor: c.primary }]}
              >
                <Text style={{ color: c.onPrimary, fontFamily: "DMSans_600SemiBold" }}>
                  {lockTarget?.locked ? "Update" : "Lock"}
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Move modal */}
      <Modal
        visible={Boolean(moveTarget)}
        transparent
        animationType="fade"
        onRequestClose={() => setMoveTarget(null)}
      >
        <Pressable style={styles.centerScrim} onPress={() => setMoveTarget(null)}>
          <View style={[styles.dialog, { backgroundColor: c.paper, borderColor: c.line }]}>
            <Text style={[styles.dialogTitle, { color: c.ink }]}>
              Move "{moveTarget?.name}" to…
            </Text>
            <ScrollView style={{ maxHeight: 280 }}>
              <Pressable
                style={styles.dialogItem}
                onPress={async () => {
                  if (!moveTarget) return;
                  await onArrangeProject({
                    projectId: moveTarget.id,
                    parentId: null,
                    groupId: null,
                  });
                  setMoveTarget(null);
                }}
              >
                <Text style={[styles.dialogItemText, { color: c.ink }]}>
                  Top level (ungrouped)
                </Text>
              </Pressable>
              {sortedGroups.map((g) => (
                <Pressable
                  key={g.id}
                  style={styles.dialogItem}
                  onPress={async () => {
                    if (!moveTarget) return;
                    await onArrangeProject({
                      projectId: moveTarget.id,
                      parentId: null,
                      groupId: g.id,
                    });
                    setMoveTarget(null);
                  }}
                >
                  <Text style={[styles.dialogItemText, { color: c.primary }]}>
                    Section: {g.name}
                  </Text>
                </Pressable>
              ))}
              {flat
                .filter((n) => moveTarget && canDropOn(moveTarget.id, n.project.id))
                .map((n) => (
                  <Pressable
                    key={n.project.id}
                    style={styles.dialogItem}
                    onPress={async () => {
                      if (!moveTarget) return;
                      await onMoveProject(moveTarget.id, n.project.id);
                      setMoveTarget(null);
                    }}
                  >
                    <Text style={[styles.dialogItemText, { color: c.ink }]}>
                      Inside: {n.fullPath}
                    </Text>
                  </Pressable>
                ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>
    </Modal>
  );
}

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  backdrop: { backgroundColor: "rgba(10, 16, 24, 0.55)" },
  sheet: {
    width: "82%",
    maxWidth: 332,
    paddingTop: 52,
    paddingHorizontal: 14,
    paddingBottom: 24,
    elevation: 16,
    shadowColor: "#000",
    shadowOpacity: 0.28,
    shadowRadius: 16,
    shadowOffset: { width: 0, height: 0 },
  },
  sheetLeft: {
    borderRightWidth: 1,
  },
  sheetRight: {
    borderLeftWidth: 1,
  },
  header: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingBottom: 14,
    marginBottom: 12,
    borderBottomWidth: 1,
  },
  title: { fontSize: 20, fontFamily: "DMSans_700Bold" },
  singularityBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 12,
    paddingVertical: 11,
    borderRadius: 12,
    marginBottom: 10,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 10,
    marginBottom: 4,
  },
  sectionLabel: {
    fontSize: 11,
    letterSpacing: 1.4,
    fontFamily: "DMSans_700Bold",
  },
  headerActionBtns: {
    flexDirection: "row",
    alignItems: "center",
    gap: 14,
  },
  groupHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 12,
    marginBottom: 2,
    paddingLeft: 10,
    paddingRight: 2,
    paddingVertical: 5,
    borderRadius: 9,
  },
  groupToggle: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  groupTitle: {
    fontSize: 13,
    fontFamily: "DMSans_600SemiBold",
  },
  groupEmpty: {
    marginHorizontal: 10,
    marginVertical: 4,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderStyle: "dashed",
  },
  groupEmptyText: {
    fontSize: 12.5,
    fontFamily: "DMSans_400Regular",
  },
  scroll: { flex: 1 },
  empty: { padding: 12, fontSize: 13.5, lineHeight: 20, fontFamily: "DMSans_400Regular" },
  row: {
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    paddingVertical: 8,
    paddingRight: 4,
    borderRadius: 10,
  },
  dropBarTop: {
    position: "absolute",
    left: 10,
    right: 10,
    top: 0,
    height: 2.5,
    borderRadius: 2,
  },
  dropBarBottom: {
    position: "absolute",
    left: 10,
    right: 10,
    bottom: 0,
    height: 2.5,
    borderRadius: 2,
  },
  chevronBtn: {
    width: 14,
    marginRight: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  rowMain: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 6,
  },
  rowName: {
    flex: 1,
    textAlign: "left",
    fontSize: 14.5,
    fontFamily: "DMSans_500Medium",
  },
  dragHandle: {
    paddingHorizontal: 6,
    paddingVertical: 6,
    opacity: 0.55,
  },
  moreBtn: { padding: 6 },
  dragGhost: {
    position: "absolute",
    left: 16,
    right: 16,
    borderRadius: 12,
    borderWidth: 1.5,
    paddingHorizontal: 12,
    paddingVertical: 10,
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    elevation: 8,
  },
  dragGhostName: {
    fontSize: 14,
    fontFamily: "DMSans_700Bold",
    flex: 1,
  },
  dragGhostHint: {
    fontSize: 12,
    fontFamily: "DMSans_600SemiBold",
  },
  centerScrim: {
    flex: 1,
    backgroundColor: "rgba(10, 16, 24, 0.58)",
    justifyContent: "center",
    padding: 24,
  },
  dialog: {
    borderRadius: 18,
    borderWidth: 1,
    padding: 18,
    gap: 10,
  },
  dialogTitle: { fontSize: 16.5, fontFamily: "DMSans_700Bold" },
  dialogItem: { paddingVertical: 11 },
  dialogItemText: { fontSize: 15, fontFamily: "DMSans_500Medium" },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontFamily: "DMSans_400Regular",
  },
  dialogActions: { flexDirection: "row", justifyContent: "flex-end", gap: 10, marginTop: 6 },
  dialogBtn: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 10 },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingVertical: 4,
  },
  switchLabel: {
    flex: 1,
    fontSize: 13,
    lineHeight: 18,
    fontFamily: "DMSans_400Regular",
  },
});
