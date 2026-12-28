import { useEffect, useMemo, useRef, useState } from "react";
import {
  Alert,
  FlatList,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  ArrowDown,
  ArrowLeft,
  Check,
  Fingerprint,
  ListChecks,
  ListTree,
  Lock,
  Pencil,
  Pin,
  Plus,
  Search,
  Star,
  Trash2,
  X,
} from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import {
  buildProjectTree,
  collectDescendantProjectIds,
  isQuantaExpired,
  verifyProjectPassphrase,
  type ProjectRecord,
  type ProjectTreeNode,
  type QuantaAttachment,
  type QuantaRecord,
  type QuantaRouteRecord,
  type SectionRecord,
} from "@quanta/shared/quanta";
import type { Attachment } from "@quanta/shared";
import { groupRoutesByQuanta, quantaPlaceLabels } from "@quanta/shared/feed";
import { useColors } from "./colors";
import { type } from "./type";
import {
  Dialog,
  DialogActions,
  DialogScroll,
  MenuDialog,
  dialogStyles,
  type Change,
  type MenuAction,
} from "./Dialog";
import { PhotoViewer } from "./DuskPrimitives";
import MobilePrismComposer, {
  type MobilePrismComposerProps,
} from "./MobilePrismComposer";
import {
  MobileQuantaCard,
  type QuantaCardActions,
  type RouteChip,
} from "./MobileQuantaCard";
import { shareQuantaFile } from "./quanta-mobile";

type RouteTarget = { projectId: string; sectionId: string };

interface MobileQuantaFeedProps {
  /** Without a project this is Singularity, the unsorted inbox. */
  project?: ProjectRecord;
  initialSectionId?: string | null;
  isLocked?: boolean;
  canUseBiometric?: boolean;
  allProjects: readonly ProjectRecord[];
  allSections: readonly SectionRecord[];
  allQuanta: readonly QuantaRecord[];
  allRoutes: readonly QuantaRouteRecord[];
  includeSubprojects: boolean;
  composer: MobilePrismComposerProps;
  onBack: () => void;
  onOpenDrawer: () => void;
  onUnlockProject?: (projectId: string) => void;
  onLockProjectNow?: (projectId: string) => void;
  onBiometricUnlock?: (projectId: string) => Promise<boolean>;
  onNavigateToRoute?: (projectId: string, sectionId?: string) => void;
  onEditQuanta: (id: string, text: string) => Change;
  onDeleteQuanta: (id: string) => Change;
  onTogglePin?: (id: string) => Change;
  onCompleteTask?: (item: QuantaRecord) => Change;
  onUpdateRoutes: (
    quantaId: string,
    routes: RouteTarget[],
    inSingularity: boolean,
  ) => Change;
  onCreateSection: (
    projectId: string,
    name: string,
    options?: { universal?: boolean },
  ) => Change;
  onRenameSection: (sectionId: string, name: string) => Change;
  onDeleteSection: (sectionId: string) => Change;
  onSetDefaultSection: (projectId: string, sectionName: string) => Change;
  onResolveBlobUri: (att: QuantaAttachment) => Promise<string | null>;
  onNotify: (msg: string) => void;
}

const ALL = "__all__";
const NO_PHOTOS: Attachment[] = [];
const sameName = (a: string, b: string) => a.toLowerCase() === b.toLowerCase();
const inOrder = (a: SectionRecord, b: SectionRecord) =>
  a.sortOrder - b.sortOrder || a.name.localeCompare(b.name);

function mobileDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatMobileDay(ts: number): string {
  const now = new Date();
  const target = new Date(ts);
  const startToday = new Date(
    now.getFullYear(),
    now.getMonth(),
    now.getDate(),
  ).getTime();
  const startTarget = new Date(
    target.getFullYear(),
    target.getMonth(),
    target.getDate(),
  ).getTime();
  const diff = Math.round((startToday - startTarget) / 86_400_000);
  if (diff === 0) return "Today";
  if (diff === 1) return "Yesterday";
  return target.toLocaleDateString(undefined, {
    weekday: "short",
    month: "short",
    day: "numeric",
  });
}

/** The feed of one surface. Mount it with a key per project: its filters start fresh each time. */
export default function MobileQuantaFeed({
  project,
  initialSectionId = null,
  isLocked = false,
  canUseBiometric = false,
  allProjects,
  allSections,
  allQuanta,
  allRoutes,
  includeSubprojects,
  composer,
  onBack,
  onOpenDrawer,
  onUnlockProject,
  onLockProjectNow,
  onBiometricUnlock,
  onNavigateToRoute,
  onEditQuanta,
  onDeleteQuanta,
  onTogglePin,
  onCompleteTask,
  onUpdateRoutes,
  onCreateSection,
  onRenameSection,
  onDeleteSection,
  onSetDefaultSection,
  onResolveBlobUri,
  onNotify,
}: MobileQuantaFeedProps) {
  const c = useColors();
  const [searching, setSearching] = useState(false);
  const [search, setSearch] = useState("");
  const [pickedSection, setPickedSection] = useState(initialSectionId ?? ALL);
  const [menuItem, setMenuItem] = useState<QuantaRecord | null>(null);
  const [editing, setEditing] = useState<QuantaRecord | null>(null);
  const [moving, setMoving] = useState<QuantaRecord | null>(null);
  const [managing, setManaging] = useState(false);
  const [photos, setPhotos] = useState(NO_PHOTOS);
  const [away, setAway] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [triageMode, setTriageMode] = useState(false);
  const [triageSelected, setTriageSelected] = useState<Set<string>>(
    () => new Set(),
  );
  const [triageMoveOpen, setTriageMoveOpen] = useState(false);
  const [unlockPass, setUnlockPass] = useState("");
  const [unlockErr, setUnlockErr] = useState("");
  const listRef = useRef<FlatList<QuantaRecord>>(null);

  useEffect(() => {
    if (initialSectionId) setPickedSection(initialSectionId);
  }, [initialSectionId]);

  useEffect(() => {
    if (!allQuanta.some((q) => Boolean(q.expiresAt))) return;
    const id = setInterval(() => setNowTick(Date.now()), 15_000);
    return () => clearInterval(id);
  }, [allQuanta]);

  const { byId: projectNodes, flat: flatProjects } = useMemo(
    () => buildProjectTree(allProjects),
    [allProjects],
  );
  const sectionById = useMemo(
    () => new Map(allSections.map((s) => [s.id, s])),
    [allSections],
  );
  const projectSections = useMemo(
    () =>
      project ? allSections.filter((s) => s.projectId === project.id).sort(inOrder) : [],
    [project, allSections],
  );
  const routesByQuanta = useMemo(() => groupRoutesByQuanta(allRoutes), [allRoutes]);
  // A section deleted elsewhere must not leave its (now empty) filter behind.
  const activeSection = projectSections.find((s) => s.id === pickedSection) ?? null;

  const query = search.trim().toLowerCase();
  const visible = useMemo(() => {
    let items: QuantaRecord[];
    if (project) {
      const projectIds = new Set(
        includeSubprojects
          ? collectDescendantProjectIds(project.id, allProjects)
          : [project.id],
      );
      const inSection = (sectionId: string) => {
        if (!activeSection || sectionId === activeSection.id) return true;
        const name = sectionById.get(sectionId)?.name;
        return name !== undefined && sameName(name, activeSection.name);
      };
      items = allQuanta.filter((q) =>
        routesByQuanta
          .get(q.id)
          ?.some((r) => projectIds.has(r.projectId) && inSection(r.sectionId)),
      );
    } else {
      items = allQuanta.filter((q) => q.inSingularity);
    }
    if (query) {
      items = items.filter(
        (q) =>
          q.text.toLowerCase().includes(query) ||
          q.attachments.some((a) => a.name.toLowerCase().includes(query)),
      );
    }
    items = items.filter((q) => !isQuantaExpired(q, nowTick) && !q.completedAt);
    // Newest first: the inverted list puts it right above the composer.
    return items.sort((a, b) => b.createdAt - a.createdAt);
  }, [
    project,
    allProjects,
    allQuanta,
    routesByQuanta,
    includeSubprojects,
    activeSection,
    query,
    sectionById,
    nowTick,
  ]);
  const latestId = query ? undefined : visible[0]?.id;
  const pinnedItems = useMemo(
    () => visible.filter((q) => Boolean(q.pinned)),
    [visible],
  );

  const defaultTarget = useMemo(
    () =>
      project
        ? {
            projectId: project.id,
            projectName: project.name,
            sectionName: activeSection?.name ?? project.defaultSectionName,
            ...(activeSection ? { sectionId: activeSection.id } : {}),
          }
        : null,
    [project, activeSection],
  );

  const openPhotos = async (all: readonly QuantaAttachment[], index: number) => {
    // The viewer starts at the first photo, so begin with the one that was tapped.
    const ordered = [...all.slice(index), ...all.slice(0, index)];
    const uris = await Promise.all(ordered.map(onResolveBlobUri));
    setPhotos(
      ordered.flatMap(({ name, mimeType, size }, i) => {
        const uri = uris[i];
        return uri ? [{ name, mimeType, size, uri }] : [];
      }),
    );
  };
  const openFile = async (file: QuantaAttachment) => {
    try {
      const uri = await onResolveBlobUri(file);
      if (uri) await shareQuantaFile(file, uri);
      else onNotify(`${file.name} hasn’t synced to this phone yet.`);
    } catch (e) {
      onNotify(e instanceof Error ? e.message : "Could not open this file.");
    }
  };
  const toggleTriageSelect = (id: string) =>
    setTriageSelected((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  // Stable, so typing doesn't re-render every card.
  const handlers = useRef({
    openPhotos,
    openFile,
    onEditQuanta,
    onCompleteTask,
    onNavigateToRoute,
    onNotify,
    toggleTriageSelect,
  });
  handlers.current = {
    openPhotos,
    openFile,
    onEditQuanta,
    onCompleteTask,
    onNavigateToRoute,
    onNotify,
    toggleTriageSelect,
  };
  const actions = useMemo<QuantaCardActions>(
    () => ({
      onMenu: setMenuItem,
      onPhotos: (all, index) => void handlers.current.openPhotos(all, index),
      onFile: (file) => void handlers.current.openFile(file),
      resolveUri: onResolveBlobUri,
      onToggleCheckbox: (item, nextText) =>
        void handlers.current.onEditQuanta(item.id, nextText),
      onCopyCode: (code) =>
        void Clipboard.setStringAsync(code)
          .then(() => handlers.current.onNotify("Code copied."))
          .catch(() => {}),
      onCompleteTask: (item) => void handlers.current.onCompleteTask?.(item),
      onNavigateToRoute: (projectId, sectionId) =>
        handlers.current.onNavigateToRoute?.(projectId, sectionId),
      onToggleTriageSelect: (id) => handlers.current.toggleTriageSelect(id),
    }),
    [onResolveBlobUri],
  );

  const toLatest = () => {
    setAway(false);
    listRef.current?.scrollToOffset({ offset: 0, animated: true });
  };
  const closeSearch = () => {
    setSearch("");
    setSearching(false);
  };

  const node = project ? projectNodes.get(project.id) : undefined;
  const parents = node?.pathSegments.slice(0, -1) ?? [];

  // Locked project gate screen
  if (project && isLocked) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to Prism"
            onPress={onBack}
            style={[styles.iconButton, c.raised]}
          >
            <ArrowLeft size={20} color={c.muted} />
          </Pressable>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${project.name}. Switch project`}
            onPress={onOpenDrawer}
            style={styles.titleButton}
          >
            {parents.length > 0 && (
              <Text style={[styles.parents, c.clearing, { color: c.muted }]} numberOfLines={1}>
                {parents.join(" / ")}
              </Text>
            )}
            <Text style={[type.heading, styles.title, c.clearing, { color: c.ink }]} numberOfLines={1}>
              {project.name}
            </Text>
          </Pressable>
        </View>
        <View style={styles.lockGateWrap}>
          <View
            style={[
              styles.lockCard,
              {
                backgroundColor: c.paper,
                borderColor: c.hairline,
                boxShadow: c.shadowLift,
              },
            ]}
          >
            <Lock size={26} color={c.primary} />
            <Text style={[type.heading, { color: c.ink, textAlign: "center" }]}>
              {project.name} is locked
            </Text>
            <Text style={[styles.lockCopy, { color: c.muted }]}>
              You can still send quanta into this project from Prism anytime.
              Authenticate to view its feed.
            </Text>
            {canUseBiometric && onBiometricUnlock && (
              <Pressable
                accessibilityRole="button"
                style={[styles.lockPrimaryBtn, { backgroundColor: c.primary }]}
                onPress={async () => {
                  const ok = await onBiometricUnlock(project.id);
                  if (ok) onUnlockProject?.(project.id);
                  else setUnlockErr("Biometric unlock cancelled.");
                }}
              >
                <Fingerprint size={17} color={c.onPrimary} />
                <Text style={[styles.lockBtnText, { color: c.onPrimary }]}>
                  Unlock with biometrics
                </Text>
              </Pressable>
            )}
            <TextInput
              secureTextEntry
              accessibilityLabel="Project passphrase"
              value={unlockPass}
              onChangeText={(t) => {
                setUnlockPass(t);
                setUnlockErr("");
              }}
              placeholder="Passphrase"
              placeholderTextColor={c.muted}
              returnKeyType="done"
              onSubmitEditing={() => {
                if (
                  !project.lockPassphraseHash ||
                  verifyProjectPassphrase(unlockPass, project.lockPassphraseHash)
                ) {
                  setUnlockPass("");
                  setUnlockErr("");
                  onUnlockProject?.(project.id);
                } else {
                  setUnlockErr("Incorrect passphrase.");
                }
              }}
              style={[
                styles.nameInput,
                { width: "100%", flex: undefined, backgroundColor: c.inset, color: c.ink },
              ]}
            />
            {Boolean(unlockErr) && (
              <Text style={[styles.lockErr, { color: c.error }]}>{unlockErr}</Text>
            )}
            <Pressable
              accessibilityRole="button"
              style={[styles.lockPrimaryBtn, { backgroundColor: c.primary }]}
              onPress={() => {
                if (
                  !project.lockPassphraseHash ||
                  verifyProjectPassphrase(unlockPass, project.lockPassphraseHash)
                ) {
                  setUnlockPass("");
                  setUnlockErr("");
                  onUnlockProject?.(project.id);
                } else {
                  setUnlockErr("Incorrect passphrase.");
                }
              }}
            >
              <Text style={[styles.lockBtnText, { color: c.onPrimary }]}>
                Unlock
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  const menuActions: MenuAction[] = menuItem
    ? [
        { label: "Edit", onPress: () => setEditing(menuItem) },
        ...(onTogglePin
          ? [
              {
                label: menuItem.pinned ? "Unpin" : "Pin to top",
                onPress: () => void onTogglePin(menuItem.id),
              },
            ]
          : []),
        ...(menuItem.kind === "task" && onCompleteTask
          ? [
              {
                label: "Check off task",
                onPress: () => void onCompleteTask(menuItem),
              },
            ]
          : []),
        { label: "Move…", onPress: () => setMoving(menuItem) },
        ...(menuItem.text
          ? [
              {
                label: "Copy text",
                onPress: () =>
                  void Clipboard.setStringAsync(menuItem.text)
                    .then(() => onNotify("Copied."))
                    .catch(() => onNotify("Could not copy.")),
              },
            ]
          : []),
        {
          label: "Delete",
          danger: true,
          onPress: () =>
            Alert.alert(
              "Delete this quanta?",
              "It disappears from every project and all your synced devices.",
              [
                { text: "Cancel", style: "cancel" },
                {
                  text: "Delete",
                  style: "destructive",
                  onPress: () => void onDeleteQuanta(menuItem.id),
                },
              ],
            ),
        },
      ]
    : [];

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to Prism"
          onPress={onBack}
          style={[styles.iconButton, c.raised]}
        >
          <ArrowLeft size={20} color={c.muted} />
        </Pressable>
        {searching ? (
          <>
            <TextInput
              autoFocus
              accessibilityLabel="Search quanta"
              value={search}
              onChangeText={setSearch}
              placeholder={`Search ${project?.name ?? "Singularity"}…`}
              placeholderTextColor={c.muted}
              returnKeyType="search"
              style={[styles.searchInput, { color: c.ink }]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Close search"
              onPress={closeSearch}
              style={[styles.iconButton, c.raised]}
            >
              <X size={19} color={c.muted} />
            </Pressable>
          </>
        ) : (
          <>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`${project?.name ?? "Singularity"}. Switch project`}
              onPress={onOpenDrawer}
              style={styles.titleButton}
            >
              {parents.length > 0 && (
                <Text style={[styles.parents, c.clearing, { color: c.muted }]} numberOfLines={1}>
                  {parents.join(" / ")}
                </Text>
              )}
              <Text style={[type.heading, styles.title, c.clearing, { color: c.ink }]} numberOfLines={1}>
                {project?.name ?? "Singularity"}
              </Text>
            </Pressable>
            {!project && visible.length > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={triageMode ? "Finish triage" : "Batch triage"}
                onPress={() => {
                  setTriageMode((m) => !m);
                  setTriageSelected(new Set());
                }}
                style={[
                  styles.iconButton,
                  c.raised,
                  triageMode && { backgroundColor: c.primary, borderColor: c.primary },
                ]}
              >
                <ListChecks size={18} color={triageMode ? c.onPrimary : c.muted} />
              </Pressable>
            )}
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Search quanta"
              onPress={() => setSearching(true)}
              style={[styles.iconButton, c.raised]}
            >
              <Search size={18} color={c.muted} />
            </Pressable>
            {project && project.locked && onLockProjectNow && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={`Lock ${project.name}`}
                onPress={() => onLockProjectNow(project.id)}
                style={[styles.iconButton, c.raised]}
              >
                <Lock size={17} color={c.muted} />
              </Pressable>
            )}
            {project && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Organize sections"
                onPress={() => setManaging(true)}
                style={[styles.iconButton, c.raised]}
              >
                <ListTree size={18} color={c.muted} />
              </Pressable>
            )}
          </>
        )}
      </View>

      {!project && triageMode && (
        <View
          style={[
            styles.triageBar,
            { backgroundColor: c.paper, borderColor: c.hairline, boxShadow: c.shadowTap },
          ]}
        >
          <Text style={[styles.tabText, { color: c.ink, flex: 1 }]}>
            {triageSelected.size} selected
          </Text>
          <Pressable
            disabled={triageSelected.size === 0}
            onPress={() => setTriageMoveOpen(true)}
            style={[
              styles.triageBtn,
              { backgroundColor: triageSelected.size ? c.primary : c.inset },
            ]}
          >
            <Text
              style={[
                styles.triageBtnText,
                { color: triageSelected.size ? c.onPrimary : c.muted },
              ]}
            >
              Move
            </Text>
          </Pressable>
          <Pressable
            disabled={triageSelected.size === 0}
            onPress={() =>
              Alert.alert(
                `Delete ${triageSelected.size} selected?`,
                "They disappear across all your synced devices.",
                [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Delete",
                    style: "destructive",
                    onPress: () => {
                      const ids = [...triageSelected];
                      setTriageSelected(new Set());
                      void (async () => {
                        for (const id of ids) await onDeleteQuanta(id);
                      })();
                    },
                  },
                ],
              )
            }
            style={[
              styles.triageBtn,
              {
                borderWidth: 1,
                borderColor: triageSelected.size ? c.error : c.hairline,
              },
            ]}
          >
            <Text
              style={[
                styles.triageBtnText,
                { color: triageSelected.size ? c.error : c.muted },
              ]}
            >
              Delete
            </Text>
          </Pressable>
        </View>
      )}

      {projectSections.length > 1 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          contentContainerStyle={[styles.tabs, { backgroundColor: c.inset }]}
          style={styles.tabsBar}
        >
          {[{ id: ALL, name: "All" }, ...projectSections].map((sec) => {
            const active = (activeSection?.id ?? ALL) === sec.id;
            return (
              <Pressable
                key={sec.id}
                accessibilityRole="tab"
                accessibilityState={{ selected: active }}
                hitSlop={{ top: 6, bottom: 6 }}
                onPress={() => {
                  setPickedSection(sec.id);
                  listRef.current?.scrollToOffset({ offset: 0, animated: false });
                }}
                style={[
                  styles.tab,
                  active && { backgroundColor: c.paper, boxShadow: c.shadowTap },
                ]}
              >
                <Text style={[styles.tabText, { color: active ? c.ink : c.muted }]}>
                  {sec.name}
                </Text>
              </Pressable>
            );
          })}
        </ScrollView>
      )}

      {pinnedItems.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.pinnedRow}
          style={{ flexGrow: 0 }}
        >
          {pinnedItems.map((pq) => (
            <View
              key={pq.id}
              style={[styles.pinnedChip, c.raised]}
            >
              <Pin size={11} color="#f0c67a" />
              <Text
                style={[styles.tabText, { color: c.ink, maxWidth: 180 }]}
                numberOfLines={1}
              >
                {pq.text
                  ? pq.text.split("\n")[0]
                  : `${pq.attachments.length} attachment(s)`}
              </Text>
            </View>
          ))}
        </ScrollView>
      )}

      <View style={styles.body}>
        {visible.length === 0 ? (
          <View style={styles.emptyWrap}>
            <Text style={[styles.empty, c.clearing, { color: c.muted }]}>
              {query
                ? "Nothing matches your search."
                : !project
                  ? "Quanta you send without a project settle here."
                  : activeSection
                    ? `Nothing in ${activeSection.name} yet.`
                    : "A clear page.\nYour first quanta starts below."}
            </Text>
          </View>
        ) : (
          <FlatList
            ref={listRef}
            data={visible}
            inverted
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.list}
            keyboardShouldPersistTaps="handled"
            showsVerticalScrollIndicator={false}
            scrollEventThrottle={64}
            onScroll={(e) => setAway(e.nativeEvent.contentOffset.y > 480)}
            maintainVisibleContentPosition={{
              minIndexForVisible: 0,
              autoscrollToTopThreshold: 120,
            }}
            renderItem={({ item, index }) => {
              const itemRoutes = routesByQuanta.get(item.id) ?? [];
              const olderItem =
                index + 1 < visible.length ? visible[index + 1] : null;
              const showDayDivider =
                !olderItem ||
                mobileDayKey(olderItem.createdAt) !== mobileDayKey(item.createdAt);

              const routeChips: RouteChip[] | undefined =
                onNavigateToRoute && itemRoutes.length > 0
                  ? itemRoutes
                      .filter(
                        (r) =>
                          !project ||
                          r.projectId !== project.id ||
                          (!activeSection && projectSections.length > 1),
                      )
                      .map((r) => {
                        const pNode = projectNodes.get(r.projectId);
                        const sec = sectionById.get(r.sectionId);
                        const label =
                          project && r.projectId === project.id
                            ? sec
                              ? `/${sec.name}`
                              : project.name
                            : `${pNode?.isSubproject ? `/${pNode.project.name}` : (pNode?.project.name ?? "Project")}${sec ? ` /${sec.name}` : ""}`;
                        return {
                          id: r.id,
                          projectId: r.projectId,
                          sectionId: r.sectionId,
                          label,
                        };
                      })
                  : undefined;

              return (
                <View>
                  {showDayDivider && (
                    <View style={styles.dayDividerRow}>
                      <Text
                        style={[
                          styles.dayDividerLabel,
                          c.clearing,
                          { color: c.muted },
                        ]}
                      >
                        {formatMobileDay(item.createdAt)}
                      </Text>
                    </View>
                  )}
                  <MobileQuantaCard
                    item={item}
                    latest={item.id === latestId}
                    nowTick={item.expiresAt ? nowTick : undefined}
                    triageMode={!project && triageMode}
                    triageSelected={triageSelected.has(item.id)}
                    routeChips={routeChips}
                    places={quantaPlaceLabels({
                      routes: itemRoutes,
                      projectNodes,
                      sectionById,
                      openProjectId: project?.id,
                      sectionFiltered: Boolean(activeSection),
                    }).join("  ")}
                    actions={actions}
                  />
                </View>
              );
            }}
          />
        )}
        {away && visible.length > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Jump to the latest quanta"
            hitSlop={8}
            onPress={toLatest}
            style={[
              styles.jump,
              { backgroundColor: c.paper, borderColor: c.hairline, boxShadow: c.shadowLift },
            ]}
          >
            <ArrowDown size={14} color={c.ink} />
            <Text style={[styles.tabText, { color: c.ink }]}>Latest</Text>
          </Pressable>
        )}
      </View>

      <View style={styles.dock}>
        <MobilePrismComposer
          {...composer}
          compact
          defaultTarget={defaultTarget}
          onSubmit={async (plan) => {
            const sent = await composer.onSubmit(plan);
            if (sent) toLatest();
            return sent;
          }}
        />
      </View>

      {menuItem && <MenuDialog actions={menuActions} onClose={() => setMenuItem(null)} />}
      {editing && (
        <EditDialog
          item={editing}
          onSave={(text) => onEditQuanta(editing.id, text)}
          onClose={() => setEditing(null)}
        />
      )}
      {moving && (
        <MoveDialog
          item={moving}
          routes={routesByQuanta.get(moving.id) ?? []}
          projects={flatProjects}
          sections={allSections}
          onMove={(routes, inSingularity) =>
            onUpdateRoutes(moving.id, routes, inSingularity)
          }
          onClose={() => setMoving(null)}
        />
      )}
      {triageMoveOpen && (
        <Dialog
          title={`Move ${triageSelected.size} selected to`}
          onClose={() => setTriageMoveOpen(false)}
        >
          <DialogScroll>
            {flatProjects.map((n) => (
              <Pressable
                key={n.project.id}
                accessibilityRole="button"
                onPress={() => {
                  const sec =
                    allSections.find(
                      (s) =>
                        s.projectId === n.project.id &&
                        sameName(s.name, n.project.defaultSectionName),
                    ) ?? allSections.find((s) => s.projectId === n.project.id);
                  if (!sec) return;
                  const ids = [...triageSelected];
                  setTriageSelected(new Set());
                  setTriageMoveOpen(false);
                  void (async () => {
                    for (const id of ids) {
                      await onUpdateRoutes(
                        id,
                        [{ projectId: n.project.id, sectionId: sec.id }],
                        false,
                      );
                    }
                  })();
                }}
                style={({ pressed }) => [
                  dialogStyles.row,
                  pressed && { backgroundColor: c.inset },
                ]}
              >
                <Text style={[dialogStyles.rowText, { color: c.ink }]} numberOfLines={1}>
                  {n.fullPath}
                </Text>
              </Pressable>
            ))}
          </DialogScroll>
        </Dialog>
      )}
      {managing && project && (
        <SectionsDialog
          project={project}
          sections={projectSections}
          onCreate={(name, universal) =>
            onCreateSection(project.id, name, { universal })
          }
          onRename={onRenameSection}
          onDelete={onDeleteSection}
          onSetDefault={(name) => onSetDefaultSection(project.id, name)}
          onClose={() => setManaging(false)}
        />
      )}
      <PhotoViewer
        photos={photos}
        onClose={() => setPhotos(NO_PHOTOS)}
        onMessage={onNotify}
      />
    </View>
  );
}

function EditDialog({
  item,
  onSave,
  onClose,
}: {
  item: QuantaRecord;
  onSave: (text: string) => Change;
  onClose: () => void;
}) {
  const c = useColors();
  const [text, setText] = useState(item.text);
  return (
    <Dialog title="Edit quanta" onClose={onClose}>
      <TextInput
        autoFocus
        multiline
        textAlignVertical="top"
        accessibilityLabel="Quanta text"
        value={text}
        onChangeText={setText}
        style={[styles.editInput, { backgroundColor: c.inset, color: c.ink }]}
      />
      <DialogActions
        label="Save"
        disabled={!text.trim() && item.attachments.length === 0}
        onConfirm={() => onSave(text)}
        onClose={onClose}
      />
    </Dialog>
  );
}

function MoveDialog({
  item,
  routes,
  projects,
  sections,
  onMove,
  onClose,
}: {
  item: QuantaRecord;
  routes: readonly QuantaRouteRecord[];
  projects: readonly ProjectTreeNode[];
  sections: readonly SectionRecord[];
  onMove: (routes: RouteTarget[], inSingularity: boolean) => Change;
  onClose: () => void;
}) {
  const c = useColors();
  const [targets, setTargets] = useState<RouteTarget[]>(() =>
    routes.map(({ projectId, sectionId }) => ({ projectId, sectionId })),
  );
  const [keepInSingularity, setKeepInSingularity] = useState(item.inSingularity);
  // A quanta always lives somewhere: without a project that is Singularity.
  const inSingularity = keepInSingularity || targets.length === 0;

  const place = (projectId: string, sectionId: string) =>
    setTargets((prev) => [
      ...prev.filter((t) => t.projectId !== projectId),
      { projectId, sectionId },
    ]);

  return (
    <Dialog title="Move quanta to" onClose={onClose}>
      <DialogScroll>
        <Choice
          label="Singularity"
          checked={inSingularity}
          onPress={() => setKeepInSingularity(!inSingularity)}
        />
        {projects.map((node) => {
          const { id, defaultSectionName } = node.project;
          const chosen = targets.filter((t) => t.projectId === id);
          const own = sections.filter((s) => s.projectId === id).sort(inOrder);
          const preset = own.find((s) => sameName(s.name, defaultSectionName)) ?? own[0];
          if (!preset) return null;
          return (
            <View key={id}>
              <Choice
                label={node.project.name}
                indent={node.depth}
                checked={chosen.length > 0}
                onPress={() => {
                  if (chosen.length)
                    setTargets((prev) => prev.filter((t) => t.projectId !== id));
                  else place(id, preset.id);
                }}
              />
              {chosen.length > 0 && own.length > 1 && (
                <View style={[styles.sectionChoices, { marginLeft: 30 + node.depth * 16 }]}>
                  {own.map((sec) => {
                    const active = chosen.some((t) => t.sectionId === sec.id);
                    return (
                      <Pressable
                        key={sec.id}
                        accessibilityRole="radio"
                        accessibilityState={{ checked: active }}
                        hitSlop={4}
                        onPress={() => place(id, sec.id)}
                        style={[styles.tab, active && { backgroundColor: c.inset }]}
                      >
                        <Text
                          style={[styles.tabText, { color: active ? c.ink : c.muted }]}
                        >
                          /{sec.name}
                        </Text>
                      </Pressable>
                    );
                  })}
                </View>
              )}
            </View>
          );
        })}
      </DialogScroll>
      <DialogActions
        label="Move"
        onConfirm={() => onMove(targets, inSingularity)}
        onClose={onClose}
      />
    </Dialog>
  );
}

function Choice({
  label,
  checked,
  indent = 0,
  onPress,
}: {
  label: string;
  checked: boolean;
  indent?: number;
  onPress: () => void;
}) {
  const c = useColors();
  return (
    <Pressable
      accessibilityRole="checkbox"
      accessibilityState={{ checked }}
      onPress={onPress}
      style={({ pressed }) => [
        dialogStyles.row,
        { paddingLeft: 10 + indent * 16 },
        pressed && { backgroundColor: c.inset },
      ]}
    >
      <Text
        style={[dialogStyles.rowText, { color: checked ? c.ink : c.muted }]}
        numberOfLines={1}
      >
        {label}
      </Text>
      {checked && <Check size={17} color={c.primary} />}
    </Pressable>
  );
}

function SectionsDialog({
  project,
  sections,
  onCreate,
  onRename,
  onDelete,
  onSetDefault,
  onClose,
}: {
  project: ProjectRecord;
  sections: readonly SectionRecord[];
  onCreate: (name: string, universal: boolean) => Change;
  onRename: (sectionId: string, name: string) => Change;
  onDelete: (sectionId: string) => Change;
  onSetDefault: (name: string) => Change;
  onClose: () => void;
}) {
  const c = useColors();
  const [newName, setNewName] = useState("");
  const [universal, setUniversal] = useState(false);
  const [renaming, setRenaming] = useState<{ id: string; name: string } | null>(null);

  const add = async () => {
    const name = newName.trim();
    if (name && (await onCreate(name, universal))) {
      setNewName("");
      setUniversal(false);
    }
  };
  const rename = async () => {
    if (renaming?.name.trim() && (await onRename(renaming.id, renaming.name.trim())))
      setRenaming(null);
  };
  const confirmDelete = (sec: SectionRecord) => {
    const rest = sections.filter((s) => s.id !== sec.id);
    const fallback =
      rest.find((s) => sameName(s.name, project.defaultSectionName)) ?? rest[0];
    Alert.alert(`Delete /${sec.name}?`, `Its quanta move to /${fallback?.name}.`, [
      { text: "Cancel", style: "cancel" },
      { text: "Delete", style: "destructive", onPress: () => void onDelete(sec.id) },
    ]);
  };
  const field = [styles.nameInput, { backgroundColor: c.inset, color: c.ink }];

  return (
    <Dialog title={`Sections in ${project.name}`} onClose={onClose}>
      <DialogScroll>
        {sections.map((sec) => {
          if (renaming?.id === sec.id) {
            return (
              <View key={sec.id} style={styles.nameRow}>
                <TextInput
                  autoFocus
                  accessibilityLabel="Section name"
                  value={renaming.name}
                  onChangeText={(name) => setRenaming({ ...renaming, name })}
                  returnKeyType="done"
                  submitBehavior="submit"
                  onSubmitEditing={() => void rename()}
                  style={field}
                />
                <IconAction label="Save name" onPress={() => void rename()}>
                  <Check size={18} color={c.ink} />
                </IconAction>
              </View>
            );
          }
          const isDefault = sameName(sec.name, project.defaultSectionName);
          return (
            <View key={sec.id} style={[dialogStyles.row, styles.sectionRow]}>
              <Text style={[dialogStyles.rowText, { color: c.ink }]} numberOfLines={1}>
                {sec.name}
                {isDefault && <Text style={{ color: c.muted }}>{"  default"}</Text>}
              </Text>
              {!isDefault && (
                <IconAction
                  label={`Make ${sec.name} the default section`}
                  onPress={() => void onSetDefault(sec.name)}
                >
                  <Star size={16} color={c.muted} />
                </IconAction>
              )}
              <IconAction
                label={`Rename ${sec.name}`}
                onPress={() => setRenaming({ id: sec.id, name: sec.name })}
              >
                <Pencil size={16} color={c.muted} />
              </IconAction>
              {sections.length > 1 && (
                <IconAction label={`Delete ${sec.name}`} onPress={() => confirmDelete(sec)}>
                  <Trash2 size={16} color={c.muted} />
                </IconAction>
              )}
            </View>
          );
        })}
      </DialogScroll>
      <View style={styles.nameRow}>
        <TextInput
          accessibilityLabel="New section name"
          value={newName}
          onChangeText={setNewName}
          placeholder="New section"
          placeholderTextColor={c.muted}
          returnKeyType="done"
          submitBehavior="submit"
          onSubmitEditing={() => void add()}
          style={field}
        />
        <IconAction label="Add section" onPress={() => void add()}>
          <Plus size={19} color={newName.trim() ? c.ink : c.muted} />
        </IconAction>
      </View>
      <View style={styles.universalRow}>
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
    </Dialog>
  );
}

function IconAction({
  label,
  onPress,
  children,
}: {
  label: string;
  onPress: () => void;
  children: React.ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={onPress}
      style={styles.iconAction}
    >
      {children}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1 },
  header: { flexDirection: "row", alignItems: "center", gap: 8, paddingHorizontal: 14, minHeight: 64 },
  iconButton: { width: 44, height: 44, borderRadius: 22, alignItems: "center", justifyContent: "center" },
  titleButton: { flex: 1, minHeight: 52, justifyContent: "center" },
  title: { alignSelf: "flex-start", paddingHorizontal: 4 },
  parents: { alignSelf: "flex-start", paddingHorizontal: 4, fontSize: 12.5, lineHeight: 15, fontFamily: "DMSans_400Regular" },
  searchInput: {
    flex: 1,
    height: 44,
    paddingVertical: 0,
    fontSize: 16,
    fontFamily: "DMSans_400Regular",
  },
  tabsBar: { flexGrow: 0, alignSelf: "flex-start", maxWidth: "100%", marginHorizontal: 14, marginBottom: 6, borderRadius: 16 },
  tabs: { gap: 2, padding: 4, borderRadius: 16 },
  tab: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 12 },
  tabText: { fontSize: 13.5, fontFamily: "DMSans_500Medium" },
  triageBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginHorizontal: 14,
    marginBottom: 8,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 18,
    borderWidth: 1,
  },
  triageBtn: {
    paddingHorizontal: 14,
    paddingVertical: 7,
    borderRadius: 999,
  },
  triageBtnText: {
    fontSize: 13,
    fontFamily: "DMSans_600SemiBold",
  },
  pinnedRow: { paddingHorizontal: 14, paddingBottom: 6, gap: 8 },
  pinnedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  body: { flex: 1 },
  list: { paddingHorizontal: 14, paddingVertical: 14, gap: 12 },
  dayDividerRow: {
    alignItems: "center",
    paddingTop: 6,
    paddingBottom: 10,
  },
  dayDividerLabel: {
    fontSize: 12,
    fontFamily: "DMSans_500Medium",
    paddingHorizontal: 8,
  },
  emptyWrap: { flex: 1, justifyContent: "center", paddingHorizontal: 40 },
  empty: {
    ...type.empty,
  },
  jump: {
    position: "absolute",
    bottom: 10,
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 14,
    paddingVertical: 9,
    borderRadius: 999,
    borderWidth: 1,
  },
  dock: { paddingHorizontal: 14, paddingBottom: 12 },
  editInput: {
    minHeight: 130,
    maxHeight: 300,
    borderRadius: 12,
    padding: 14,
    fontSize: 16,
    lineHeight: 24,
    fontFamily: "DMSans_400Regular",
  },
  sectionChoices: { flexDirection: "row", flexWrap: "wrap", gap: 2, paddingBottom: 6 },
  sectionRow: { paddingRight: 0, gap: 0 },
  iconAction: { width: 42, height: 44, alignItems: "center", justifyContent: "center" },
  nameRow: { flexDirection: "row", alignItems: "center", gap: 4, paddingVertical: 4 },
  nameInput: {
    flex: 1,
    height: 44,
    borderRadius: 12,
    paddingHorizontal: 14,
    paddingVertical: 0,
    fontSize: 15.5,
    fontFamily: "DMSans_400Regular",
  },
  universalRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
    paddingHorizontal: 4,
    paddingTop: 6,
  },
  lockGateWrap: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 22,
  },
  lockCard: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 26,
    borderWidth: 1,
    padding: 24,
    alignItems: "center",
    gap: 12,
  },
  lockCopy: {
    fontSize: 14,
    lineHeight: 21,
    textAlign: "center",
    fontFamily: "DMSans_400Regular",
  },
  lockPrimaryBtn: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 13,
    borderRadius: 999,
  },
  lockBtnText: {
    fontSize: 14.5,
    fontFamily: "DMSans_600SemiBold",
  },
  lockErr: {
    fontSize: 13,
    fontFamily: "DMSans_500Medium",
  },
});
