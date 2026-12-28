import { memo, useEffect, useMemo, useRef, useState } from "react";
import {
  AccessibilityInfo,
  Alert,
  Animated,
  Dimensions,
  Easing,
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
  ListPlus,
  Lock,
  LockOpen,
  MoreHorizontal,
  Plus,
  Sparkles,
} from "lucide-react-native";
import AsyncStorage from "@react-native-async-storage/async-storage";
import {
  buildProjectTree,
  collectDescendantProjectIds,
  type ProjectRecord,
  type ProjectTreeNode,
  type SidebarGroupRecord,
} from "@quanta/shared/quanta";
import {
  buildGroupReorderIds,
  buildProjectDropCommand,
  canDropProjectOnTarget,
  resolveSidebarDrop,
  type ResolvedSidebarDrop,
  type SidebarDropRect,
} from "@quanta/shared/sidebar-dnd";
import { useColors } from "./colors";
import { type } from "./type";
import {
  Dialog,
  DialogActions,
  DialogScroll,
  MenuDialog,
  NameDialog,
  dialogStyles,
  useSubmit,
  type Change,
  type MenuAction,
} from "./Dialog";
import { saveLocal } from "./storage";

const COLLAPSED_KEY = "quanta-drawer-collapsed";
const toggled = (set: ReadonlySet<string>, id: string) => {
  const next = new Set(set);
  if (!next.delete(id)) next.add(id);
  return next;
};
const without = (set: ReadonlySet<string>, id: string) => {
  const next = new Set(set);
  next.delete(id);
  return next;
};

type FlatRow =
  | { kind: "ungrouped-header"; key: string }
  | { kind: "group-header"; key: string; group: SidebarGroupRecord }
  | { kind: "group-empty"; key: string; group: SidebarGroupRecord }
  | { kind: "project"; key: string; node: ProjectTreeNode };

type Dragging =
  | { kind: "project"; id: string; name: string; node: ProjectTreeNode }
  | { kind: "group"; id: string; name: string; group: SidebarGroupRecord };

const SLIDE_IN = Easing.bezier(0.2, 0, 0, 1);
const SLIDE_OUT = Easing.bezier(0.4, 0, 0.6, 1);
/** Near an edge of the list, a drag scrolls it. */
const EDGE = 52;

interface MobileProjectDrawerProps {
  visible: boolean;
  /** The system navigation bar, which the drawer runs behind. */
  bottomInset: number;
  side: "left" | "right";
  projects: readonly ProjectRecord[];
  sidebarGroups: readonly SidebarGroupRecord[];
  activeSelection:
    | { kind: "prism" }
    | { kind: "singularity" }
    | { kind: "project"; projectId: string };
  unlockedProjectIds?: ReadonlySet<string>;
  onClose: () => void;
  /** The drawer has finished sliding out. */
  onClosed: () => void;
  onSelectSingularity: () => void;
  onSelectProject: (projectId: string) => void;
  onCreateProject: (
    name: string,
    parentId: string | null,
    groupId?: string | null,
  ) => Change;
  onCreateSection: (
    projectId: string,
    name: string,
    options?: { universal?: boolean },
  ) => Change;
  onSetProjectLock?: (
    projectId: string,
    options: { locked: boolean; passphrase?: string },
  ) => Change;
  onRenameProject: (projectId: string, name: string) => Change;
  onMoveProject: (projectId: string, newParentId: string | null) => Change;
  onArrangeProject: (options: {
    projectId: string;
    parentId: string | null;
    groupId: string | null;
    beforeProjectId?: string | null;
    afterProjectId?: string | null;
  }) => Change;
  onDeleteProject: (projectId: string) => Change;
  onCreateSidebarGroup: (name: string) => Change;
  onRenameSidebarGroup: (groupId: string, name: string) => Change;
  onDeleteSidebarGroup: (groupId: string) => Change;
  onReorderSidebarGroups: (orderedIds: string[]) => Change;
}

/**
 * The project drawer. It stays mounted off-screen, so opening it only moves it: nothing is
 * built while it slides. While closed it re-renders only for what it lists.
 */
const MobileProjectDrawer = memo(
  ProjectDrawer,
  (prev, next) =>
    !prev.visible &&
    !next.visible &&
    prev.projects === next.projects &&
    prev.sidebarGroups === next.sidebarGroups &&
    prev.side === next.side &&
    prev.bottomInset === next.bottomInset &&
    prev.unlockedProjectIds === next.unlockedProjectIds,
);
export default MobileProjectDrawer;

function ProjectDrawer({
  visible,
  bottomInset,
  side,
  projects,
  sidebarGroups,
  activeSelection,
  unlockedProjectIds,
  onClose,
  onClosed,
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
  onReorderSidebarGroups,
}: MobileProjectDrawerProps) {
  const c = useColors();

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

  // Project and sidebar-section ids that are folded shut, kept between launches.
  const [collapsed, setCollapsed] = useState<ReadonlySet<string>>(new Set());
  const collapsedLoaded = useRef(false);
  useEffect(() => {
    void AsyncStorage.getItem(COLLAPSED_KEY)
      .then((raw) => {
        const ids: unknown = JSON.parse(raw ?? "[]");
        if (Array.isArray(ids)) setCollapsed((prev) => new Set([...prev, ...ids]));
      })
      .catch(() => {})
      .finally(() => {
        collapsedLoaded.current = true;
      });
  }, []);
  useEffect(() => {
    if (collapsedLoaded.current)
      void saveLocal(COLLAPSED_KEY, [...collapsed]).catch(() => {});
  }, [collapsed]);

  const [menu, setMenu] = useState<{ title: string; actions: MenuAction[] } | null>(null);
  const [naming, setNaming] = useState<{
    title: string;
    label: string;
    placeholder: string;
    initial?: string;
    onSubmit: (name: string) => Change;
  } | null>(null);
  const [creatingSectionFor, setCreatingSectionFor] = useState<ProjectRecord | null>(
    null,
  );
  const [lockTarget, setLockTarget] = useState<ProjectRecord | null>(null);
  const [moveTarget, setMoveTarget] = useState<ProjectRecord | null>(null);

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
    const sub = AccessibilityInfo.addEventListener("reduceMotionChanged", (enabled) =>
      setReduceMotion(Boolean(enabled)),
    );
    return () => {
      active = false;
      sub.remove();
    };
  }, []);

  const wasVisible = useRef(visible);
  const closedRef = useRef(onClosed);
  closedRef.current = onClosed;
  const slideTo = (open: boolean) =>
    Animated.timing(progress, {
      toValue: open ? 1 : 0,
      duration: reduceMotion ? 0 : open ? 320 : 240,
      easing: open ? SLIDE_IN : SLIDE_OUT,
      useNativeDriver: true,
    }).start(({ finished }) => {
      if (finished && !open) closedRef.current();
    });
  useEffect(() => {
    if (visible === wasVisible.current) return;
    wasVisible.current = visible;
    // Two frames let the page behind settle first, so its work never lands mid-slide.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => slideTo(visible));
    });
    return () => cancelAnimationFrame(frame);
  }, [visible]);

  const closedX = (side === "left" ? -1 : 1) * (sheetWidth + 24); // Clear of its own shadow.
  const sheetTranslateX = progress.interpolate({
    inputRange: [0, 1],
    outputRange: [closedX, 0],
  });

  // Drag-and-drop, and swiping the drawer shut. Refs, because the responder can't wait for state.
  const [dragging, setDragging] = useState<Dragging | null>(null);
  const [dropTarget, setDropTarget] = useState<ResolvedSidebarDrop | null>(null);
  const draggingRef = useRef<Dragging | null>(null);
  const dropTargetRef = useRef<ResolvedSidebarDrop | null>(null);
  /** The finger has moved since the long press, so the sheet now owns the touch. */
  const sheetHasDragRef = useRef(false);
  const touchRef = useRef({ startX: 0, startY: 0, x: 0, y: 0, at: 0, speed: 0 });
  const swipingRef = useRef(false);
  const ghostY = useRef(new Animated.Value(0)).current;
  const autoScroll = useRef<ReturnType<typeof setInterval> | null>(null);
  const scrollRef = useRef<ScrollView | null>(null);

  const scrollViewRef = useRef<View | null>(null);
  const scrollTopPageYRef = useRef(0);
  const viewportHeightRef = useRef(0);
  const contentHeightRef = useRef(0);
  const scrollOffsetRef = useRef(0);
  const rowLayoutsRef = useRef<Map<string, { y: number; height: number }>>(new Map());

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
      if (!collapsed.has(grp.id)) {
        const grpRoots = roots.filter((n) => n.project.groupId === grp.id);
        if (grpRoots.length === 0) {
          out.push({ kind: "group-empty", key: `ge:${grp.id}`, group: grp });
        } else {
          for (const root of grpRoots) pushTree(root);
        }
      }
    }
    return out;
  }, [roots, sortedGroups, validGroupIds, collapsed]);

  const toggle = (id: string) => setCollapsed((prev) => toggled(prev, id));

  const dropRects = (): SidebarDropRect[] =>
    rows.flatMap((row): SidebarDropRect[] => {
      const rect = rowLayoutsRef.current.get(row.key);
      if (!rect) return [];
      const span = { top: rect.y, bottom: rect.y + rect.height };
      if (row.kind === "ungrouped-header") return [{ kind: "ungrouped", ...span }];
      if (row.kind === "project")
        return [{ kind: "project", project: row.node.project, ...span }];
      return [
        { kind: "group", groupId: row.group.id, groupName: row.group.name, ...span },
      ];
    });

  const updateDrop = () => {
    const dragged = draggingRef.current;
    if (!dragged) return;
    const next = resolveSidebarDrop({
      pointerY: touchRef.current.y - scrollTopPageYRef.current + scrollOffsetRef.current,
      dragging:
        dragged.kind === "project"
          ? { kind: "project", projectId: dragged.id }
          : { kind: "group", groupId: dragged.id },
      rects: dropRects(),
      allProjects: projects,
    });
    if (dropKey(next) === dropKey(dropTargetRef.current)) return;
    dropTargetRef.current = next;
    setDropTarget(next);
    if (next) void Haptics.selectionAsync().catch(() => {});
  };

  const placeGhost = () =>
    ghostY.setValue(touchRef.current.y - scrollTopPageYRef.current - 26);

  const startDrag = (item: Dragging, e: GestureResponderEvent) => {
    const { pageX, pageY } = e.nativeEvent;
    touchRef.current = {
      ...touchRef.current,
      startX: pageX,
      startY: pageY,
      x: pageX,
      y: pageY,
    };
    draggingRef.current = item;
    sheetHasDragRef.current = false;
    setDragging(item);
    void Haptics.impactAsync(Haptics.ImpactFeedbackStyle.Medium);
    scrollViewRef.current?.measureInWindow((_x, y) => {
      scrollTopPageYRef.current = y;
      placeGhost();
    });
  };

  /**
   * Whether the sheet takes the touch from the row under it. A finger never holds perfectly
   * still, so a long press only becomes a drag past a few points.
   */
  const takesTouch = (e: GestureResponderEvent) => {
    const { pageX, pageY } = e.nativeEvent;
    const { startX, startY } = touchRef.current;
    if (draggingRef.current) return Math.abs(pageY - startY) > 8;
    const outward = (pageX - startX) * (side === "left" ? -1 : 1);
    return outward > 14 && outward > Math.abs(pageY - startY) * 2;
  };

  const moveTouch = (e: GestureResponderEvent) => {
    const { pageX, pageY } = e.nativeEvent;
    const touch = touchRef.current;
    const now = Date.now();
    if (swipingRef.current) {
      const direction = side === "left" ? -1 : 1;
      const step = ((pageX - touch.x) * direction) / Math.max(1, now - touch.at);
      touchRef.current = { ...touch, x: pageX, y: pageY, at: now, speed: step };
      const outward = Math.max(0, (pageX - touch.startX) * direction);
      progress.setValue(Math.max(0, 1 - outward / sheetWidth));
      return;
    }
    if (!draggingRef.current) return;
    touchRef.current = { ...touch, x: pageX, y: pageY, at: now };
    placeGhost();
    updateDrop();
    const within = pageY - scrollTopPageYRef.current;
    const pull = within < EDGE ? -1 : within > viewportHeightRef.current - EDGE ? 1 : 0;
    if (!pull) stopAutoScroll();
    else if (!autoScroll.current)
      autoScroll.current = setInterval(() => {
        const max = Math.max(0, contentHeightRef.current - viewportHeightRef.current);
        const y = touchRef.current.y - scrollTopPageYRef.current;
        const way = y < EDGE ? -7 : 7;
        const next = Math.max(0, Math.min(max, scrollOffsetRef.current + way));
        if (next === scrollOffsetRef.current) return;
        scrollOffsetRef.current = next;
        scrollRef.current?.scrollTo({ y: next, animated: false });
        updateDrop();
      }, 16);
  };

  const stopAutoScroll = () => {
    if (autoScroll.current) clearInterval(autoScroll.current);
    autoScroll.current = null;
  };
  useEffect(() => stopAutoScroll, []);

  const clearDrag = () => {
    stopAutoScroll();
    draggingRef.current = null;
    dropTargetRef.current = null;
    setDragging(null);
    setDropTarget(null);
  };

  const releaseTouch = () => {
    if (swipingRef.current) {
      swipingRef.current = false;
      const { startX, x, speed } = touchRef.current;
      const outward = (x - startX) * (side === "left" ? -1 : 1);
      if (speed > 0.5 || (outward > sheetWidth * 0.35 && speed > -0.2)) onClose();
      else slideTo(true);
      return;
    }
    void endDrag();
  };

  const endDrag = async () => {
    const dragged = draggingRef.current;
    const target = dropTargetRef.current;
    clearDrag();
    if (!dragged || !target) return;

    if (dragged.kind === "group") {
      if (target.kind !== "reorder-group") return;
      if (await moveGroup(dragged.id, target.targetGroupId, target.position))
        void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
      return;
    }
    if (target.kind === "reorder-group") return;

    const moved = await onArrangeProject(
      buildProjectDropCommand({
        draggedProjectId: dragged.id,
        drop: target,
        validGroupIds,
      }),
    );
    if (!moved) return;
    // Open whatever it landed in, so the project stays in sight.
    const opened =
      target.kind === "group"
        ? target.groupId
        : target.position === "inside"
          ? target.targetProject.id
          : null;
    if (opened) setCollapsed((prev) => without(prev, opened));
    void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);
  };

  const moveGroup = (
    draggedGroupId: string,
    targetGroupId: string,
    position: "before" | "after",
  ): Change => {
    const ids = buildGroupReorderIds({
      draggedGroupId,
      targetGroupId,
      position,
      sortedGroups,
    });
    return ids ? onReorderSidebarGroups(ids) : Promise.resolve(false);
  };

  /** Where the line goes while a section is dragged: always between two whole sections. */
  const sectionLineY = () => {
    if (dropTarget?.kind !== "reorder-group") return null;
    if (dropTarget.position === "after") {
      const last = rowLayoutsRef.current.get(rows[rows.length - 1].key);
      return last ? last.y + last.height + 4 : null;
    }
    const header = rowLayoutsRef.current.get(`g:${dropTarget.targetGroupId}`);
    return header ? header.y - 7 : null;
  };
  const lineY = sectionLineY();

  const nameProject = (
    title: string,
    parentId: string | null,
    groupId: string | null = null,
  ) =>
    setNaming({
      title,
      label: "Create",
      placeholder: "Project name",
      onSubmit: async (name) => {
        const created = await onCreateProject(name, parentId, groupId);
        if (created) onClose(); // The new project opens behind the drawer.
        return created;
      },
    });

  const openProjectMenu = ({ project, fullPath }: ProjectTreeNode) =>
    setMenu({
      title: fullPath,
      actions: [
        {
          label: "New subproject",
          onPress: () => nameProject(`New project inside ${project.name}`, project.id),
        },
        {
          label: "New section",
          onPress: () => setCreatingSectionFor(project),
        },
        ...(onSetProjectLock
          ? [
              {
                label: project.locked ? "Lock settings…" : "Lock project…",
                onPress: () => setLockTarget(project),
              },
            ]
          : []),
        {
          label: "Rename",
          onPress: () =>
            setNaming({
              title: "Rename project",
              label: "Rename",
              placeholder: "Project name",
              initial: project.name,
              onSubmit: (name) => onRenameProject(project.id, name),
            }),
        },
        { label: "Move…", onPress: () => setMoveTarget(project) },
        {
          label: "Delete",
          danger: true,
          onPress: () =>
            Alert.alert(
              `Delete “${project.name}”?`,
              "This also deletes its subprojects and any quanta that live only there, on all your synced devices.",
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Delete",
                  style: "destructive",
                  onPress: () => void onDeleteProject(project.id),
                },
              ],
            ),
        },
      ],
    });

  const openGroupMenu = (group: SidebarGroupRecord) => {
    const index = sortedGroups.findIndex((g) => g.id === group.id);
    const above = sortedGroups[index - 1];
    const below = sortedGroups[index + 1];
    setMenu({
      title: group.name,
      actions: [
        {
          label: "New project here",
          onPress: () => nameProject(`New project in ${group.name}`, null, group.id),
        },
        {
          label: "Rename section",
          onPress: () =>
            setNaming({
              title: "Rename sidebar section",
              label: "Rename",
              placeholder: "Section name",
              initial: group.name,
              onSubmit: (name) => onRenameSidebarGroup(group.id, name),
            }),
        },
        ...(above
          ? [
              {
                label: "Move up",
                onPress: () => void moveGroup(group.id, above.id, "before"),
              },
            ]
          : []),
        ...(below
          ? [
              {
                label: "Move down",
                onPress: () => void moveGroup(group.id, below.id, "after"),
              },
            ]
          : []),
        {
          label: "Delete section",
          danger: true,
          onPress: () =>
            Alert.alert(
              `Delete section “${group.name}”?`,
              "Its projects are kept and move to the top of the list.",
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Delete",
                  style: "destructive",
                  onPress: () => void onDeleteSidebarGroup(group.id),
                },
              ],
            ),
        },
      ],
    });
  };

  /** Held without moving: there is no drag to finish, so offer the menu. */
  const finishHold = (openMenu: () => void) => {
    if (!draggingRef.current || sheetHasDragRef.current) return;
    clearDrag();
    openMenu();
  };

  const isLiftedGroup = (groupId: string) =>
    dragging?.kind === "group" && dragging.id === groupId;
  const liftedIds = useMemo(() => {
    if (!dragging) return null;
    if (dragging.kind === "project")
      return new Set(collectDescendantProjectIds(dragging.id, projects));
    return new Set(
      projects
        .filter((p) => !p.parentId && p.groupId === dragging.id)
        .flatMap((p) => collectDescendantProjectIds(p.id, projects)),
    );
  }, [dragging, projects]);
  /** Everything that travels with the drag fades where it was. */
  const isLifted = (project: ProjectRecord) => Boolean(liftedIds?.has(project.id));

  const moveChoice = (key: string, label: string, change: () => Change) => (
    <Pressable
      key={key}
      accessibilityRole="button"
      onPress={() => {
        setMoveTarget(null);
        void change();
      }}
      style={({ pressed }) => [dialogStyles.row, pressed && { backgroundColor: c.inset }]}
    >
      <Text style={[dialogStyles.rowText, { color: c.ink }]} numberOfLines={1}>
        {label}
      </Text>
    </Pressable>
  );

  return (
    <View
      pointerEvents={visible ? "auto" : "none"}
      importantForAccessibility={visible ? "yes" : "no-hide-descendants"}
      accessibilityViewIsModal={visible}
      style={[StyleSheet.absoluteFill, styles.overlay]}
    >
      <View
        style={[
          styles.overlay,
          { flexDirection: side === "left" ? "row" : "row-reverse" },
        ]}
      >
        <Animated.View
          style={[StyleSheet.absoluteFill, styles.backdrop, { opacity: progress }]}
        >
          <Pressable
            accessibilityLabel="Close projects drawer"
            style={StyleSheet.absoluteFill}
            onPress={onClose}
          />
        </Animated.View>

        <Animated.View
          renderToHardwareTextureAndroid
          shouldRasterizeIOS
          onLayout={(e) => {
            const w = Math.round(e.nativeEvent.layout.width);
            if (w > 0 && w !== sheetWidth) setSheetWidth(w);
          }}
          style={[
            styles.sheet,
            side === "left" ? styles.sheetLeft : styles.sheetRight,
            {
              backgroundColor: c.deep,
              borderColor: c.hairline,
              transform: [{ translateX: sheetTranslateX }],
            },
          ]}
          onTouchStart={(e) => {
            const { pageX, pageY } = e.nativeEvent;
            touchRef.current = {
              startX: pageX,
              startY: pageY,
              x: pageX,
              y: pageY,
              at: Date.now(),
              speed: 0,
            };
          }}
          onMoveShouldSetResponderCapture={takesTouch}
          onResponderGrant={() => {
            if (draggingRef.current) sheetHasDragRef.current = true;
            else swipingRef.current = true;
          }}
          onResponderMove={moveTouch}
          onResponderRelease={releaseTouch}
          onResponderTerminate={() => {
            if (swipingRef.current) slideTo(true);
            swipingRef.current = false;
            clearDrag();
          }}
        >
          <Pressable
            accessibilityRole="button"
            accessibilityState={{ selected: activeSelection.kind === "singularity" }}
            onPress={() => {
              onSelectSingularity();
              onClose();
            }}
            style={[
              styles.singularityBtn,
              activeSelection.kind === "singularity" && { backgroundColor: c.inset },
            ]}
          >
            <Sparkles size={18} color={c.muted} strokeWidth={1.7} />
            <Text style={[styles.rowName, { color: c.ink }]}>Singularity</Text>
          </Pressable>

          <View
            ref={scrollViewRef}
            style={{ flex: 1 }}
            onLayout={(e) => {
              viewportHeightRef.current = e.nativeEvent.layout.height;
              scrollViewRef.current?.measureInWindow((_x, y) => {
                scrollTopPageYRef.current = y;
              });
            }}
          >
            <ScrollView
              ref={scrollRef}
              style={styles.scroll}
              contentContainerStyle={{ paddingBottom: bottomInset + 24 }}
              showsVerticalScrollIndicator={false}
              onContentSizeChange={(_w, h) => {
                contentHeightRef.current = h;
              }}
              scrollEnabled={!dragging}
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
                          backgroundColor: c.inset,
                          borderColor: c.primary,
                        },
                      ]}
                    >
                      <Text style={[type.heading, { color: c.ink }]}>Projects</Text>
                      <View style={styles.headerActionBtns}>
                        <Pressable
                          accessibilityLabel="New sidebar section"
                          hitSlop={10}
                          onPress={() =>
                            setNaming({
                              title: "New sidebar section",
                              label: "Create",
                              placeholder: "Section name, such as Work",
                              onSubmit: onCreateSidebarGroup,
                            })
                          }
                        >
                          <ListPlus size={21} color={c.muted} strokeWidth={1.7} />
                        </Pressable>
                        <Pressable
                          accessibilityLabel="New project"
                          hitSlop={10}
                          onPress={() => nameProject("New project", null)}
                        >
                          <Plus size={22} color={c.muted} strokeWidth={1.7} />
                        </Pressable>
                      </View>
                    </View>
                  );
                }

                if (row.kind === "group-header") {
                  const isGrpCollapsed = collapsed.has(row.group.id);
                  const isDropHere =
                    dropTarget?.kind === "group" && dropTarget.groupId === row.group.id;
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
                        isLiftedGroup(row.group.id) && styles.lifted,
                        isDropHere && {
                          backgroundColor: c.inset,
                          borderColor: c.primary,
                        },
                      ]}
                    >
                      <Pressable
                        accessibilityRole="button"
                        accessibilityState={{ expanded: !isGrpCollapsed }}
                        style={styles.groupToggle}
                        delayLongPress={240}
                        onLongPress={(e) =>
                          startDrag(
                            {
                              kind: "group",
                              id: row.group.id,
                              name: row.group.name,
                              group: row.group,
                            },
                            e,
                          )
                        }
                        onPressOut={() => finishHold(() => openGroupMenu(row.group))}
                        onPress={() => toggle(row.group.id)}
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
                        accessibilityRole="button"
                        accessibilityLabel={`${row.group.name} options`}
                        onPress={() => openGroupMenu(row.group)}
                        style={styles.moreBtn}
                      >
                        <MoreHorizontal size={16} color={c.muted} />
                      </Pressable>
                    </View>
                  );
                }

                if (row.kind === "group-empty") {
                  const isDropHere =
                    dropTarget?.kind === "group" && dropTarget.groupId === row.group.id;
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
                        isLiftedGroup(row.group.id) && styles.lifted,
                        {
                          borderColor: isDropHere
                            ? c.primary
                            : dragging?.kind === "project"
                              ? c.line
                              : "transparent",
                          backgroundColor: isDropHere ? c.inset : "transparent",
                        },
                      ]}
                    >
                      <Text style={[styles.groupEmptyText, { color: c.muted }]}>
                        {dragging?.kind === "project" ? "Drop it here" : "Nothing in here yet"}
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
                const isBeingDragged = isLifted(node.project);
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
                        : { paddingLeft: 12 },
                      isActive && { backgroundColor: c.inset },
                      isBeingDragged && styles.lifted,
                      dropPos === "inside" && {
                        backgroundColor: c.inset,
                        borderColor: c.primary,
                        borderWidth: 1.5,
                      },
                    ]}
                  >
                    {dropPos === "before" && (
                      <View style={[styles.dropBarTop, { backgroundColor: c.primary }]} />
                    )}
                    {dropPos === "after" && (
                      <View
                        style={[styles.dropBarBottom, { backgroundColor: c.primary }]}
                      />
                    )}

                    <Pressable
                      accessibilityRole="button"
                      accessibilityState={{ selected: isActive }}
                      style={styles.rowMain}
                      delayLongPress={240}
                      onLongPress={(e) =>
                        startDrag(
                          {
                            kind: "project",
                            id: node.project.id,
                            name: node.project.name,
                            node,
                          },
                          e,
                        )
                      }
                      onPressOut={() => finishHold(() => openProjectMenu(node))}
                      onPress={() => {
                        if (dragging) return;
                        onSelectProject(node.project.id);
                        onClose();
                      }}
                    >
                      <Text numberOfLines={1} style={[styles.rowName, { color: c.ink }]}>
                        {node.project.name}
                      </Text>
                      {node.project.locked &&
                        (unlockedProjectIds?.has(node.project.id) ? (
                          <LockOpen size={13} color={c.primary} />
                        ) : (
                          <Lock size={13} color={c.muted} />
                        ))}
                    </Pressable>

                    {hasKids && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel={`${isCollapsed ? "Show" : "Hide"} projects inside ${node.project.name}`}
                        hitSlop={8}
                        onPress={() => toggle(node.project.id)}
                        style={styles.chevronBtn}
                      >
                        {isCollapsed ? (
                          <ChevronRight size={16} color={c.muted} />
                        ) : (
                          <ChevronDown size={16} color={c.muted} />
                        )}
                      </Pressable>
                    )}

                    <Pressable
                      accessibilityRole="button"
                      accessibilityLabel={`${node.project.name} options`}
                      onPress={() => openProjectMenu(node)}
                      style={styles.moreBtn}
                    >
                      <MoreHorizontal size={16} color={c.muted} />
                    </Pressable>
                  </View>
                );
              })}

              {lineY !== null && (
                <View
                  pointerEvents="none"
                  style={[styles.sectionLine, { top: lineY, backgroundColor: c.primary }]}
                />
              )}

              {roots.length === 0 && sortedGroups.length === 0 && (
                <Text style={[styles.empty, { color: c.muted }]}>
                  No projects yet. Tap + above, or type @Name in Prism.
                </Text>
              )}
            </ScrollView>

            {/* What is being dragged, under the finger */}
            {dragging && (
              <Animated.View
                pointerEvents="none"
                style={[
                  styles.dragGhost,
                  {
                    backgroundColor: c.paper,
                    borderColor: c.hairline,
                    boxShadow: c.shadowLift,
                    transform: [{ translateY: ghostY }],
                  },
                ]}
              >
                <Text style={[styles.dragGhostName, { color: c.ink }]} numberOfLines={1}>
                  {dragging.name}
                </Text>
                {dropTarget && (
                  <Text
                    style={[styles.dragGhostHint, { color: c.muted }]}
                    numberOfLines={1}
                  >
                    {dropTarget.label}
                  </Text>
                )}
              </Animated.View>
            )}
          </View>
        </Animated.View>
      </View>

      {menu && <MenuDialog {...menu} onClose={() => setMenu(null)} />}
      {naming && <NameDialog {...naming} onClose={() => setNaming(null)} />}
      {creatingSectionFor && (
        <SectionCreateDialog
          project={creatingSectionFor}
          onSubmit={(name, universal) =>
            onCreateSection(creatingSectionFor.id, name, { universal })
          }
          onClose={() => setCreatingSectionFor(null)}
        />
      )}
      {lockTarget && onSetProjectLock && (
        <LockDialog
          project={lockTarget}
          onSave={(options) => onSetProjectLock(lockTarget.id, options)}
          onClose={() => setLockTarget(null)}
        />
      )}
      {moveTarget && (
        <Dialog
          title={`Move “${moveTarget.name}” to`}
          onClose={() => setMoveTarget(null)}
        >
          <DialogScroll>
            {moveChoice("top", "Top of the list", () =>
              onArrangeProject({
                projectId: moveTarget.id,
                parentId: null,
                groupId: null,
              }),
            )}
            {sortedGroups.map((g) =>
              moveChoice(g.id, `${g.name} section`, () =>
                onArrangeProject({
                  projectId: moveTarget.id,
                  parentId: null,
                  groupId: g.id,
                }),
              ),
            )}
            {flat
              .filter((n) =>
                canDropProjectOnTarget(moveTarget.id, n.project.id, projects),
              )
              .map((n) =>
                moveChoice(n.project.id, `Inside ${n.fullPath}`, () =>
                  onMoveProject(moveTarget.id, n.project.id),
                ),
              )}
          </DialogScroll>
        </Dialog>
      )}
    </View>
  );
}

function SectionCreateDialog({
  project,
  onSubmit,
  onClose,
}: {
  project: ProjectRecord;
  onSubmit: (name: string, universal: boolean) => Change;
  onClose: () => void;
}) {
  const c = useColors();
  const [name, setName] = useState("");
  const [universal, setUniversal] = useState(false);
  const trimmed = name.trim();
  const submit = () =>
    trimmed ? onSubmit(trimmed, universal) : Promise.resolve(false);
  const { run } = useSubmit(submit, onClose);
  return (
    <Dialog title={`New section in ${project.name}`} onClose={onClose}>
      <TextInput
        autoFocus
        accessibilityLabel="Section name"
        value={name}
        onChangeText={setName}
        placeholder="Section name, such as Tasks"
        placeholderTextColor={c.muted}
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={run}
        style={[styles.dialogInput, { backgroundColor: c.inset, color: c.ink }]}
      />
      <View style={styles.switchRow}>
        <Text style={[dialogStyles.note, { color: c.muted, flex: 1 }]}>
          Universal section (all &amp; future projects)
        </Text>
        <Switch
          trackColor={{ false: c.inset, true: c.primary }}
          thumbColor={universal ? c.paper : c.muted}
          value={universal}
          onValueChange={setUniversal}
        />
      </View>
      <DialogActions
        label="Create"
        disabled={!trimmed}
        onConfirm={submit}
        onClose={onClose}
      />
    </Dialog>
  );
}

function LockDialog({
  project,
  onSave,
  onClose,
}: {
  project: ProjectRecord;
  onSave: (options: { locked: boolean; passphrase?: string }) => Change;
  onClose: () => void;
}) {
  const c = useColors();
  const [pass, setPass] = useState("");
  const trimmed = pass.trim();
  const submit = () =>
    !project.locked && !trimmed
      ? Promise.resolve(false)
      : onSave({ locked: true, passphrase: trimmed || undefined });
  const { run } = useSubmit(submit, onClose);
  return (
    <Dialog
      title={project.locked ? `Lock settings: ${project.name}` : `Lock “${project.name}”`}
      onClose={onClose}
    >
      <Text style={[dialogStyles.note, { color: c.muted, paddingHorizontal: 4, marginBottom: 10 }]}>
        Quanta can still be sent into locked projects from Prism anytime. Opening requires biometrics or this passphrase.
      </Text>
      <TextInput
        autoFocus
        secureTextEntry
        accessibilityLabel="Passphrase"
        value={pass}
        onChangeText={setPass}
        placeholder={project.locked ? "New passphrase (optional)" : "Set passphrase"}
        placeholderTextColor={c.muted}
        returnKeyType="done"
        submitBehavior="submit"
        onSubmitEditing={run}
        style={[styles.dialogInput, { backgroundColor: c.inset, color: c.ink }]}
      />
      {project.locked && (
        <Pressable
          accessibilityRole="button"
          onPress={() => {
            void onSave({ locked: false }).then((ok) => {
              if (ok) onClose();
            });
          }}
          style={styles.removeLockBtn}
        >
          <Text style={[styles.removeLockText, { color: c.error }]}>
            Remove lock
          </Text>
        </Pressable>
      )}
      <DialogActions
        label={project.locked ? "Update" : "Lock"}
        disabled={!project.locked && !trimmed}
        onConfirm={submit}
        onClose={onClose}
      />
    </Dialog>
  );
}

const dropKey = (drop: ResolvedSidebarDrop | null) =>
  drop
    ? JSON.stringify([
        drop.kind,
        drop.kind === "project"
          ? drop.targetProject.id
          : drop.kind === "group"
            ? drop.groupId
            : drop.targetGroupId,
        drop.kind === "group" ? null : drop.position,
      ])
    : "";

const styles = StyleSheet.create({
  overlay: { flex: 1 },
  backdrop: { backgroundColor: "rgba(10, 16, 24, 0.42)" },
  sheet: {
    width: "82%",
    maxWidth: 332,
    paddingTop: 14,
    paddingHorizontal: 14,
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
  singularityBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 12,
    minHeight: 50,
    borderRadius: 14,
    marginBottom: 12,
  },
  sectionHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 12,
    paddingVertical: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "transparent",
    marginBottom: 6,
  },
  headerActionBtns: {
    flexDirection: "row",
    alignItems: "center",
    gap: 20,
  },
  groupHeader: {
    flexDirection: "row",
    alignItems: "center",
    marginTop: 18,
    marginBottom: 2,
    paddingLeft: 12,
    paddingRight: 2,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: "transparent",
  },
  groupToggle: {
    flex: 1,
    minHeight: 40,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
  },
  groupTitle: {
    flexShrink: 1,
    fontSize: 13.5,
    fontFamily: "DMSans_500Medium",
  },
  groupEmpty: {
    marginVertical: 2,
    paddingHorizontal: 12,
    paddingVertical: 9,
    borderRadius: 9,
    borderWidth: 1,
    borderStyle: "dashed",
  },
  groupEmptyText: {
    fontSize: 14,
    fontFamily: "DMSans_400Regular",
  },
  scroll: { flex: 1 },
  empty: {
    paddingHorizontal: 12,
    paddingVertical: 6,
    fontSize: 15,
    lineHeight: 23,
    fontFamily: "DMSans_400Regular",
  },
  row: {
    position: "relative",
    flexDirection: "row",
    alignItems: "center",
    minHeight: 46,
    borderRadius: 14,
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
    width: 32,
    height: 46,
    alignItems: "center",
    justifyContent: "center",
  },
  rowMain: {
    flex: 1,
    minHeight: 46,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "flex-start",
    gap: 6,
  },
  rowName: {
    flex: 1,
    textAlign: "left",
    fontSize: 16.5,
    fontFamily: "DMSans_500Medium",
  },
  moreBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  lifted: { opacity: 0.35 },
  sectionLine: {
    position: "absolute",
    left: 6,
    right: 6,
    height: 2.5,
    borderRadius: 2,
  },
  dragGhost: {
    position: "absolute",
    top: 0,
    left: 2,
    right: 2,
    borderRadius: 14,
    borderWidth: 1,
    paddingHorizontal: 16,
    paddingVertical: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
  },
  dragGhostName: {
    fontSize: 16,
    fontFamily: "DMSans_500Medium",
    flexShrink: 0,
    maxWidth: "55%",
  },
  dragGhostHint: {
    flex: 1,
    textAlign: "right",
    fontSize: 13,
    fontFamily: "DMSans_400Regular",
  },
  dialogInput: {
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 16,
    fontFamily: "DMSans_400Regular",
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    marginTop: 10,
    paddingHorizontal: 4,
  },
  removeLockBtn: {
    alignSelf: "flex-start",
    paddingHorizontal: 6,
    paddingTop: 10,
  },
  removeLockText: {
    fontSize: 14,
    fontFamily: "DMSans_600SemiBold",
  },
});
