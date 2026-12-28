import { useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import {
  Alert,
  FlatList,
  Image,
  Modal,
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
  CheckCircle2,
  CheckSquare,
  Circle,
  Code2,
  Fingerprint,
  Flame,
  HelpCircle,
  Lightbulb,
  Link2,
  Lock,
  MoreHorizontal,
  Paperclip,
  Pin,
  Plus,
  Scale,
  Search,
  Sparkles,
  Star,
  Trash2,
  X,
} from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import * as Sharing from "expo-sharing";
import { useAuroraTokens, nativeColor } from "@aurora/react-native";
import {
  buildProjectTree,
  collectDescendantProjectIds,
  isQuantaExpired,
  verifyProjectPassphrase,
  type ProjectRecord,
  type QuantaAttachment,
  type QuantaKind,
  type QuantaRecord,
  type QuantaRouteRecord,
  type SectionRecord,
} from "@quanta/shared/quanta";
import type { Attachment } from "@quanta/shared";
import {
  formatDurationShort,
  type ResolvedQuantaPlan,
  type RoutingCatalog,
  type RoutingPill,
} from "@quanta/shared/routing";
import MobilePrismComposer from "./MobilePrismComposer";

function mobileDayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${d.getMonth()}-${d.getDate()}`;
}

function formatMobileDay(ts: number): string {
  const now = new Date();
  const target = new Date(ts);
  const startToday = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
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

function kindBadgeInfo(kind?: QuantaKind): { label: string; color: string } | null {
  switch (kind) {
    case "task":
      return { label: "Task", color: "#6fe0c2" };
    case "ephemeral":
      return { label: "Disappearing", color: "#f59e6b" };
    case "decision":
      return { label: "Decision", color: "#9ec5ff" };
    case "question":
      return { label: "Question", color: "#e5b8f4" };
    case "idea":
      return { label: "Idea", color: "#f0c67a" };
    case "snippet":
      return { label: "Code", color: "#7bd4ff" };
    case "link":
      return { label: "Link", color: "#6fe0c2" };
    default:
      return null;
  }
}

interface MobileQuantaFeedProps {
  mode: "singularity" | "project";
  project?: ProjectRecord;
  initialSectionId?: string | null;
  isLocked?: boolean;
  canUseBiometric?: boolean;
  allProjects: readonly ProjectRecord[];
  allSections: readonly SectionRecord[];
  allQuanta: readonly QuantaRecord[];
  allRoutes: readonly QuantaRouteRecord[];
  includeSubprojects: boolean;
  routingCatalog: RoutingCatalog;
  composerText: string;
  onChangeComposerText: (text: string) => void;
  composerPills: RoutingPill[];
  onChangeComposerPills: (pills: RoutingPill[]) => void;
  composerAttachments: Attachment[];
  composerBusy: boolean;
  onUnlockProject?: (projectId: string) => void;
  onLockProjectNow?: (projectId: string) => void;
  onBiometricUnlock?: (projectId: string) => Promise<boolean>;
  onNavigateToRoute?: (projectId: string, sectionId?: string) => void;
  onAttach: () => void;
  onOcr: () => void;
  onCamera: () => void;
  onPaste: () => void;
  onRemoveAttachment: (index: number) => void;
  onSubmitPrism: (plan: ResolvedQuantaPlan) => Promise<void>;
  onBackToPrism: () => void;
  onEditQuanta: (id: string, text: string) => Promise<void>;
  onDeleteQuanta: (id: string) => Promise<void>;
  onTogglePin?: (id: string) => Promise<void>;
  onCompleteTask?: (item: QuantaRecord) => Promise<void>;
  onUpdateRoutes: (
    quantaId: string,
    routes: Array<{ projectId: string; sectionId: string }>,
    inSingularity: boolean,
  ) => Promise<void>;
  onCreateSection: (
    projectId: string,
    name: string,
    options?: { universal?: boolean },
  ) => Promise<void>;
  onDeleteSection: (sectionId: string) => Promise<void>;
  onSetDefaultSection: (projectId: string, sectionName: string) => Promise<void>;
  onResolveBlobUri: (att: QuantaAttachment) => Promise<string | null>;
  renderText?: (item: QuantaRecord) => ReactNode;
  onNotify: (msg: string) => void;
}

export default function MobileQuantaFeed({
  mode,
  project,
  initialSectionId = null,
  isLocked = false,
  canUseBiometric = false,
  allProjects,
  allSections,
  allQuanta,
  allRoutes,
  includeSubprojects,
  routingCatalog,
  composerText,
  onChangeComposerText,
  composerPills,
  onChangeComposerPills,
  composerAttachments,
  composerBusy,
  onUnlockProject,
  onLockProjectNow,
  onBiometricUnlock,
  onNavigateToRoute,
  onAttach,
  onOcr,
  onCamera,
  onPaste,
  onRemoveAttachment,
  onSubmitPrism,
  onBackToPrism,
  onEditQuanta,
  onDeleteQuanta,
  onTogglePin,
  onCompleteTask,
  onUpdateRoutes,
  onCreateSection,
  onDeleteSection,
  onSetDefaultSection,
  onResolveBlobUri,
  renderText,
  onNotify,
}: MobileQuantaFeedProps) {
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

  const [search, setSearch] = useState("");
  const [activeSectionId, setActiveSectionId] = useState(
    initialSectionId ?? "__all__",
  );
  const [menuItem, setMenuItem] = useState<QuantaRecord | null>(null);
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [moving, setMoving] = useState<QuantaRecord | null>(null);
  const [moveTargets, setMoveTargets] = useState<
    Array<{ projectId: string; sectionId: string }>
  >([]);
  const [moveSingularity, setMoveSingularity] = useState(false);
  const [newSectionOpen, setNewSectionOpen] = useState(false);
  const [newSectionName, setNewSectionName] = useState("");
  const [newSectionUniversal, setNewSectionUniversal] = useState(false);
  const [manageSectionsOpen, setManageSectionsOpen] = useState(false);
  const [blobUris, setBlobUris] = useState<Record<string, string>>({});
  const [viewerUri, setViewerUri] = useState<string | null>(null);
  const [showJumpLatest, setShowJumpLatest] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());
  const [triageMode, setTriageMode] = useState(false);
  const [triageSelected, setTriageSelected] = useState<Set<string>>(new Set());
  const [triagePickModal, setTriagePickModal] = useState(false);
  const [unlockPass, setUnlockPass] = useState("");
  const [unlockErr, setUnlockErr] = useState("");
  const listRef = useRef<FlatList<QuantaRecord> | null>(null);

  useEffect(() => {
    setActiveSectionId(initialSectionId ?? "__all__");
    setSearch("");
    setTriageMode(false);
    setTriageSelected(new Set());
    setUnlockPass("");
    setUnlockErr("");
  }, [mode, project?.id, initialSectionId]);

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
      mode === "project" && project
        ? allSections
            .filter((s) => s.projectId === project.id)
            .sort((a, b) => a.sortOrder - b.sortOrder || a.name.localeCompare(b.name))
        : [],
    [mode, project, allSections],
  );

  const visible = useMemo(() => {
    const qLower = search.trim().toLowerCase();
    const byId = new Map(allQuanta.map((q) => [q.id, q]));
    let items: QuantaRecord[] = [];
    if (mode === "singularity") {
      items = allQuanta.filter((q) => q.inSingularity);
    } else if (project) {
      const targetIds = new Set(
        includeSubprojects
          ? collectDescendantProjectIds(project.id, allProjects)
          : [project.id],
      );
      const ids = new Set<string>();
      for (const r of allRoutes) {
        if (!targetIds.has(r.projectId)) continue;
        if (activeSectionId !== "__all__") {
          const activeSec = sectionById.get(activeSectionId);
          const routeSec = sectionById.get(r.sectionId);
          if (
            r.sectionId !== activeSectionId &&
            (!activeSec ||
              !routeSec ||
              routeSec.name.toLowerCase() !== activeSec.name.toLowerCase())
          ) {
            continue;
          }
        }
        ids.add(r.quantaId);
      }
      items = Array.from(ids)
        .map((id) => byId.get(id))
        .filter((x): x is QuantaRecord => Boolean(x));
    }
    if (qLower) {
      items = items.filter(
        (q) =>
          q.text.toLowerCase().includes(qLower) ||
          q.attachments.some((a) => a.name.toLowerCase().includes(qLower)),
      );
    }
    items = items.filter(
      (q) => !isQuantaExpired(q, nowTick) && !q.completedAt,
    );
    return items.sort((a, b) => b.createdAt - a.createdAt);
  }, [
    mode,
    project,
    allProjects,
    allQuanta,
    allRoutes,
    includeSubprojects,
    activeSectionId,
    search,
    sectionById,
    nowTick,
  ]);

  const pinnedItems = useMemo(
    () => visible.filter((q) => Boolean(q.pinned)),
    [visible],
  );

  useEffect(() => {
    let live = true;
    const toLoad = visible
      .flatMap((q) => q.attachments)
      .filter((a) => a.kind === "image" && !blobUris[a.blobId])
      .slice(0, 16);
    if (toLoad.length === 0) return;
    void (async () => {
      for (const att of toLoad) {
        const uri = await onResolveBlobUri(att);
        if (live && uri) {
          setBlobUris((prev) =>
            prev[att.blobId] ? prev : { ...prev, [att.blobId]: uri },
          );
        }
      }
    })();
    return () => {
      live = false;
    };
  }, [visible, blobUris, onResolveBlobUri]);

  const title =
    mode === "project" && project
      ? projectNodes.get(project.id)?.fullPath ?? project.name
      : "Singularity";

  // Locked project gate screen on Android
  if (mode === "project" && project && isLocked) {
    return (
      <View style={styles.container}>
        <View style={styles.header}>
          <Pressable onPress={onBackToPrism} style={styles.backBtn} hitSlop={8}>
            <ArrowLeft size={20} color={c.ink} />
          </Pressable>
          <View style={styles.titleCol}>
            <Text style={[styles.eyebrow, { color: c.muted }]}>LOCKED PROJECT</Text>
            <View style={styles.titleRow}>
              <Lock size={15} color={c.primary} />
              <Text style={[styles.title, { color: c.ink }]} numberOfLines={1}>
                {title}
              </Text>
            </View>
          </View>
        </View>
        <View style={styles.lockGateWrap}>
          <View style={[styles.lockCard, { backgroundColor: c.paper, borderColor: c.line }]}>
            <Lock size={28} color={c.primary} />
            <Text style={[styles.lockTitle, { color: c.ink }]}>
              {project.name} is locked
            </Text>
            <Text style={[styles.lockCopy, { color: c.muted }]}>
              You can still send quanta into this project from Prism anytime.
              Authenticate to view its feed.
            </Text>
            {canUseBiometric && onBiometricUnlock && (
              <Pressable
                style={[styles.lockBioBtn, { backgroundColor: c.primary }]}
                onPress={async () => {
                  const ok = await onBiometricUnlock(project.id);
                  if (ok) onUnlockProject?.(project.id);
                  else setUnlockErr("Biometric unlock cancelled.");
                }}
              >
                <Fingerprint size={17} color={c.onPrimary} />
                <Text style={{ color: c.onPrimary, fontFamily: "DMSans_700Bold" }}>
                  Unlock with Biometrics
                </Text>
              </Pressable>
            )}
            <TextInput
              secureTextEntry
              value={unlockPass}
              onChangeText={(t) => {
                setUnlockPass(t);
                setUnlockErr("");
              }}
              placeholder="Enter passphrase"
              placeholderTextColor={c.muted}
              style={[
                styles.singleInput,
                {
                  width: "100%",
                  backgroundColor: c.deep,
                  borderColor: c.line,
                  color: c.ink,
                },
              ]}
            />
            {Boolean(unlockErr) && (
              <Text style={{ color: c.error, fontSize: 12.5 }}>{unlockErr}</Text>
            )}
            <Pressable
              style={[styles.dialogBtn, { backgroundColor: c.primary, width: "100%", alignItems: "center" }]}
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
              <Text style={{ color: c.onPrimary, fontFamily: "DMSans_700Bold" }}>
                Unlock
              </Text>
            </Pressable>
          </View>
        </View>
      </View>
    );
  }

  return (
    <View style={styles.container}>
      <View style={styles.header}>
        <Pressable onPress={onBackToPrism} style={styles.backBtn} hitSlop={8}>
          <ArrowLeft size={20} color={c.ink} />
        </Pressable>
        <View style={styles.titleCol}>
          <Text style={[styles.eyebrow, { color: c.muted }]}>
            {mode === "singularity" ? "UNORGANIZED INBOX" : "PROJECT"}
          </Text>
          <View style={styles.titleRow}>
            {mode === "singularity" && <Sparkles size={16} color={c.primary} />}
            <Text style={[styles.title, { color: c.ink }]} numberOfLines={1}>
              {title}
            </Text>
          </View>
        </View>
        {mode === "singularity" && visible.length > 0 && (
          <Pressable
            onPress={() => {
              setTriageMode((m) => !m);
              setTriageSelected(new Set());
            }}
            style={[
              styles.headerChip,
              {
                backgroundColor: triageMode ? c.primary : c.deep,
                borderColor: c.line,
              },
            ]}
          >
            <Text
              style={{
                fontSize: 12,
                fontFamily: "DMSans_600SemiBold",
                color: triageMode ? c.onPrimary : c.ink,
              }}
            >
              {triageMode ? "Done" : "Triage"}
            </Text>
          </Pressable>
        )}
        {mode === "project" && project?.locked && onLockProjectNow && (
          <Pressable
            onPress={() => onLockProjectNow(project.id)}
            style={[styles.headerChip, { backgroundColor: c.deep, borderColor: c.line }]}
          >
            <Lock size={13} color={c.ink} />
          </Pressable>
        )}
      </View>

      {mode === "singularity" && triageMode && (
        <View style={[styles.triageBar, { backgroundColor: c.deep, borderColor: c.line }]}>
          <Text style={[styles.meta, { color: c.ink, flex: 1 }]}>
            {triageSelected.size} selected
          </Text>
          <Pressable
            disabled={triageSelected.size === 0}
            onPress={() => setTriagePickModal(true)}
            style={[
              styles.headerChip,
              { backgroundColor: c.primary, opacity: triageSelected.size === 0 ? 0.4 : 1 },
            ]}
          >
            <Text style={{ fontSize: 12, color: c.onPrimary, fontFamily: "DMSans_700Bold" }}>
              Move
            </Text>
          </Pressable>
          <Pressable
            disabled={triageSelected.size === 0}
            onPress={async () => {
              for (const id of triageSelected) await onDeleteQuanta(id);
              setTriageSelected(new Set());
            }}
            style={[
              styles.headerChip,
              { backgroundColor: c.paper, borderColor: c.error, opacity: triageSelected.size === 0 ? 0.4 : 1 },
            ]}
          >
            <Text style={{ fontSize: 12, color: c.error, fontFamily: "DMSans_700Bold" }}>
              Delete
            </Text>
          </Pressable>
        </View>
      )}

      {/* In-project sections bar (only shown after opening a project!) */}
      {mode === "project" && project && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.sectionsBar}
          style={{ flexGrow: 0 }}
        >
          <Pressable
            onPress={() => setActiveSectionId("__all__")}
            style={[
              styles.secChip,
              {
                backgroundColor:
                  activeSectionId === "__all__" ? c.primary : c.deep,
              },
            ]}
          >
            <Text
              style={[
                styles.secText,
                {
                  color:
                    activeSectionId === "__all__" ? c.onPrimary : c.muted,
                },
              ]}
            >
              All
            </Text>
          </Pressable>
          {projectSections.map((sec) => {
            const active = activeSectionId === sec.id;
            return (
              <Pressable
                key={sec.id}
                onPress={() => setActiveSectionId(sec.id)}
                style={[
                  styles.secChip,
                  { backgroundColor: active ? c.primary : c.deep },
                ]}
              >
                <Text
                  style={[
                    styles.secText,
                    { color: active ? c.onPrimary : c.muted },
                  ]}
                >
                  /{sec.name}
                </Text>
              </Pressable>
            );
          })}
          <Pressable
            onPress={() => {
              setNewSectionName("");
              setNewSectionUniversal(false);
              setNewSectionOpen(true);
            }}
            style={[styles.secChip, { backgroundColor: c.deep, borderWidth: 1, borderColor: c.line }]}
          >
            <Plus size={13} color={c.primary} />
            <Text style={[styles.secText, { color: c.primary }]}>New</Text>
          </Pressable>
          <Pressable
            onPress={() => setManageSectionsOpen(true)}
            style={[styles.secChip, { backgroundColor: c.deep }]}
          >
            <Text style={[styles.secText, { color: c.muted }]}>Organize</Text>
          </Pressable>
        </ScrollView>
      )}

      <View style={[styles.searchRow, { backgroundColor: c.deep, borderColor: c.line }]}>
        <Search size={15} color={c.muted} />
        <TextInput
          value={search}
          onChangeText={setSearch}
          placeholder={`Search ${mode === "singularity" ? "Singularity" : project?.name ?? "project"}…`}
          placeholderTextColor={c.muted}
          style={[styles.searchInput, { color: c.ink }]}
        />
      </View>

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
              style={[
                styles.pinnedChip,
                { backgroundColor: c.deep, borderColor: c.primary },
              ]}
            >
              <Pin size={11} color="#f0c67a" />
              <Text
                style={[styles.secText, { color: c.ink, maxWidth: 180 }]}
                numberOfLines={1}
              >
                {pq.text ? pq.text.split("\n")[0] : `${pq.attachments.length} attachment(s)`}
              </Text>
            </View>
          ))}
        </ScrollView>
      )}

      <View style={{ flex: 1 }}>
      <FlatList
        ref={listRef}
        data={visible}
        inverted={visible.length > 0}
        keyExtractor={(item) => item.id}
        contentContainerStyle={
          visible.length > 0 ? styles.chatListContent : styles.listContent
        }
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={32}
        onScroll={(e) => {
          setShowJumpLatest(e.nativeEvent.contentOffset.y > 220);
        }}
        ListEmptyComponent={
          <Text style={[styles.empty, { color: c.muted }]}>
            {search.trim()
              ? "No quanta match your search."
              : mode === "singularity"
                ? "Singularity is empty."
                : `No quanta in ${project?.name ?? "this project"} yet.`}
          </Text>
        }
        renderItem={({ item, index }) => {
          const images = item.attachments.filter((a) => a.kind === "image");
          const files = item.attachments.filter((a) => a.kind !== "image");
          const itemRoutes = allRoutes.filter((r) => r.quantaId === item.id);
          // In inverted FlatList, index + 1 is the chronologically older item shown ABOVE this one
          const olderItem = index + 1 < visible.length ? visible[index + 1] : null;
          const showDayDivider =
            !olderItem ||
            mobileDayKey(olderItem.createdAt) !== mobileDayKey(item.createdAt);
          const badge = kindBadgeInfo(item.kind);
          const remainingMs =
            item.expiresAt && item.expiresAt > nowTick
              ? item.expiresAt - nowTick
              : null;
          const isTriageSelected = triageSelected.has(item.id);

          return (
            <View>
              {showDayDivider && (
                <View style={styles.dayDividerRow}>
                  <View style={[styles.dayDividerLine, { backgroundColor: c.line }]} />
                  <Text style={[styles.dayDividerLabel, { color: c.muted }]}>
                    {formatMobileDay(item.createdAt)}
                  </Text>
                  <View style={[styles.dayDividerLine, { backgroundColor: c.line }]} />
                </View>
              )}
              <View
                style={[
                  styles.card,
                  {
                    backgroundColor: c.paper,
                    borderColor: isTriageSelected
                      ? c.primary
                      : badge
                        ? `${badge.color}55`
                        : c.line,
                  },
                ]}
              >
                <View style={styles.cardTop}>
                  <View style={styles.cardMetaLeft}>
                    {triageMode && (
                      <Pressable
                        hitSlop={8}
                        onPress={() =>
                          setTriageSelected((prev) => {
                            const next = new Set(prev);
                            if (next.has(item.id)) next.delete(item.id);
                            else next.add(item.id);
                            return next;
                          })
                        }
                      >
                        {isTriageSelected ? (
                          <CheckCircle2 size={18} color={c.primary} />
                        ) : (
                          <Circle size={18} color={c.muted} />
                        )}
                      </Pressable>
                    )}
                    {item.kind === "task" && onCompleteTask && (
                      <Pressable
                        hitSlop={8}
                        accessibilityLabel="Check off task"
                        onPress={() => void onCompleteTask(item)}
                      >
                        <Circle size={18} color={c.primary} />
                      </Pressable>
                    )}
                    <Text style={[styles.meta, { color: c.muted }]}>
                      {new Date(item.createdAt).toLocaleTimeString(undefined, {
                        hour: "numeric",
                        minute: "2-digit",
                      })}
                      {item.sourceDevice ? ` · ${item.sourceDevice}` : ""}
                    </Text>
                    {item.pinned && (
                      <View style={[styles.kindPill, { backgroundColor: "#f0c67a22" }]}>
                        <Pin size={10} color="#f0c67a" />
                      </View>
                    )}
                    {badge && (
                      <View
                        style={[
                          styles.kindPill,
                          { backgroundColor: `${badge.color}22` },
                        ]}
                      >
                        {item.kind === "task" && <CheckSquare size={10} color={badge.color} />}
                        {item.kind === "ephemeral" && <Flame size={10} color={badge.color} />}
                        {item.kind === "decision" && <Scale size={10} color={badge.color} />}
                        {item.kind === "question" && <HelpCircle size={10} color={badge.color} />}
                        {item.kind === "idea" && <Lightbulb size={10} color={badge.color} />}
                        {item.kind === "snippet" && <Code2 size={10} color={badge.color} />}
                        {item.kind === "link" && <Link2 size={10} color={badge.color} />}
                        <Text style={[styles.kindPillText, { color: badge.color }]}>
                          {item.kind === "ephemeral" && remainingMs
                            ? formatDurationShort(remainingMs)
                            : badge.label}
                        </Text>
                      </View>
                    )}
                  </View>
                  <Pressable hitSlop={8} onPress={() => setMenuItem(item)}>
                    <MoreHorizontal size={18} color={c.muted} />
                  </Pressable>
                </View>

                {Boolean(item.text) &&
                  (renderText ? (
                    renderText(item)
                  ) : (
                    <Text selectable style={[styles.cardText, { color: c.ink }]}>
                      {item.text}
                    </Text>
                  ))}

              {images.length > 0 && (
                <ScrollView
                  horizontal
                  showsHorizontalScrollIndicator={false}
                  contentContainerStyle={styles.photoRow}
                >
                  {images.map((img) => {
                    const uri = blobUris[img.blobId];
                    return (
                      <Pressable
                        key={img.id}
                        style={styles.print}
                        onPress={() => uri && setViewerUri(uri)}
                      >
                        {uri ? (
                          <Image source={{ uri }} style={styles.printImg} />
                        ) : (
                          <Text style={{ fontSize: 11, color: "#344640" }}>
                            Loading…
                          </Text>
                        )}
                      </Pressable>
                    );
                  })}
                </ScrollView>
              )}

              {files.length > 0 && (
                <View style={styles.filesWrap}>
                  {files.map((f) => (
                    <Pressable
                      key={f.id}
                      style={[styles.fileChip, { backgroundColor: c.inset }]}
                      onPress={async () => {
                        const uri = await onResolveBlobUri(f);
                        if (uri && (await Sharing.isAvailableAsync())) {
                          await Sharing.shareAsync(uri, {
                            mimeType: f.mimeType,
                            dialogTitle: f.name,
                          });
                        } else {
                          onNotify("Attachment not synced locally yet.");
                        }
                      }}
                    >
                      <Paperclip size={13} color={c.muted} />
                      <Text style={[styles.fileName, { color: c.ink }]} numberOfLines={1}>
                        {f.name}
                      </Text>
                    </Pressable>
                  ))}
                </View>
              )}

                {itemRoutes.length > 0 && (
                  <View style={styles.routesWrap}>
                    {itemRoutes.map((r) => {
                      const pNode = projectNodes.get(r.projectId);
                      const sec = sectionById.get(r.sectionId);
                      return (
                        <Pressable
                          key={r.id}
                          onPress={() =>
                            onNavigateToRoute?.(r.projectId, r.sectionId)
                          }
                          style={[styles.routeTag, { backgroundColor: c.inset }]}
                        >
                          <Text style={[styles.routeTagText, { color: c.primary }]}>
                            {pNode?.isSubproject
                              ? `/${pNode.project.name}`
                              : pNode?.project.name ?? "Project"}
                            {sec ? ` /${sec.name}` : ""}
                          </Text>
                        </Pressable>
                      );
                    })}
                  </View>
                )}
              </View>
            </View>
          );
        }}
      />
      {showJumpLatest && (
        <Pressable
          onPress={() => {
            listRef.current?.scrollToOffset({ offset: 0, animated: true });
            setShowJumpLatest(false);
          }}
          style={[
            styles.jumpBtn,
            { backgroundColor: c.paper, borderColor: c.primary },
          ]}
        >
          <ArrowDown size={14} color={c.primary} />
          <Text style={[styles.secText, { color: c.ink }]}>Latest</Text>
        </Pressable>
      )}
      </View>

      {/* Pinned bottom chat Prism composer (defaults to open project + section, or Singularity) */}
      <View style={{ paddingBottom: 8 }}>
        <MobilePrismComposer
          compact
          catalog={routingCatalog}
          text={composerText}
          onChangeText={onChangeComposerText}
          pills={composerPills}
          onChangePills={onChangeComposerPills}
          attachments={composerAttachments}
          busy={composerBusy}
          defaultTarget={
            mode === "project" && project
              ? {
                  projectId: project.id,
                  projectName: project.name,
                  ...(activeSectionId !== "__all__" &&
                  sectionById.get(activeSectionId)
                    ? {
                        sectionId: activeSectionId,
                        sectionName: sectionById.get(activeSectionId)!.name,
                      }
                    : { sectionName: project.defaultSectionName }),
                }
              : null
          }
          onAttach={onAttach}
          onOcr={onOcr}
          onCamera={onCamera}
          onPaste={onPaste}
          onRemoveAttachment={onRemoveAttachment}
          onInspectPill={(pill) => {
            if (pill.fullPath) onNotify(pill.fullPath);
          }}
          onSubmit={onSubmitPrism}
        />
      </View>

      {/* Item Action Menu */}
      <Modal
        visible={Boolean(menuItem)}
        transparent
        animationType="fade"
        onRequestClose={() => setMenuItem(null)}
      >
        <Pressable style={styles.centerScrim} onPress={() => setMenuItem(null)}>
          <View style={[styles.dialog, { backgroundColor: c.paper, borderColor: c.line }]}>
            <Pressable
              style={styles.dialogItem}
              onPress={() => {
                if (!menuItem) return;
                setEditing({ id: menuItem.id, text: menuItem.text });
                setMenuItem(null);
              }}
            >
              <Text style={[styles.dialogText, { color: c.ink }]}>Edit</Text>
            </Pressable>
            {onTogglePin && (
              <Pressable
                style={styles.dialogItem}
                onPress={() => {
                  if (!menuItem) return;
                  void onTogglePin(menuItem.id);
                  setMenuItem(null);
                }}
              >
                <Text style={[styles.dialogText, { color: c.ink }]}>
                  {menuItem?.pinned ? "Unpin" : "Pin to top"}
                </Text>
              </Pressable>
            )}
            {menuItem?.kind === "task" && onCompleteTask && (
              <Pressable
                style={styles.dialogItem}
                onPress={() => {
                  if (!menuItem) return;
                  void onCompleteTask(menuItem);
                  setMenuItem(null);
                }}
              >
                <Text style={[styles.dialogText, { color: c.primary }]}>
                  Check off task
                </Text>
              </Pressable>
            )}
            <Pressable
              style={styles.dialogItem}
              onPress={() => {
                if (!menuItem) return;
                const existing = allRoutes.filter((r) => r.quantaId === menuItem.id);
                setMoveTargets(
                  existing.map((r) => ({
                    projectId: r.projectId,
                    sectionId: r.sectionId,
                  })),
                );
                setMoveSingularity(menuItem.inSingularity);
                setMoving(menuItem);
                setMenuItem(null);
              }}
            >
              <Text style={[styles.dialogText, { color: c.ink }]}>
                Move / Re-route
              </Text>
            </Pressable>
            {Boolean(menuItem?.text) && (
              <Pressable
                style={styles.dialogItem}
                onPress={async () => {
                  if (!menuItem) return;
                  await Clipboard.setStringAsync(menuItem.text);
                  onNotify("Copied.");
                  setMenuItem(null);
                }}
              >
                <Text style={[styles.dialogText, { color: c.ink }]}>Copy text</Text>
              </Pressable>
            )}
            <Pressable
              style={styles.dialogItem}
              onPress={() => {
                const target = menuItem;
                setMenuItem(null);
                if (!target) return;
                Alert.alert("Delete Quanta?", "Deletes across all synced devices.", [
                  { text: "Cancel", style: "cancel" },
                  {
                    text: "Delete",
                    style: "destructive",
                    onPress: () => void onDeleteQuanta(target.id),
                  },
                ]);
              }}
            >
              <Text style={[styles.dialogText, { color: c.error }]}>Delete</Text>
            </Pressable>
          </View>
        </Pressable>
      </Modal>

      {/* Edit Modal */}
      <Modal
        visible={Boolean(editing)}
        transparent
        animationType="fade"
        onRequestClose={() => setEditing(null)}
      >
        <Pressable style={styles.centerScrim} onPress={() => setEditing(null)}>
          <Pressable
            style={[styles.dialog, { backgroundColor: c.paper, borderColor: c.line }]}
            onPress={() => {}}
          >
            <Text style={[styles.dialogTitle, { color: c.ink }]}>Edit Quanta</Text>
            <TextInput
              autoFocus
              multiline
              value={editing?.text ?? ""}
              onChangeText={(val) => editing && setEditing({ ...editing, text: val })}
              style={[
                styles.editInput,
                { backgroundColor: c.deep, borderColor: c.line, color: c.ink },
              ]}
            />
            <View style={styles.dialogActions}>
              <Pressable onPress={() => setEditing(null)} style={styles.dialogBtn}>
                <Text style={{ color: c.muted, fontFamily: "DMSans_600SemiBold" }}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  if (!editing) return;
                  await onEditQuanta(editing.id, editing.text);
                  setEditing(null);
                }}
                style={[styles.dialogBtn, { backgroundColor: c.primary }]}
              >
                <Text style={{ color: c.onPrimary, fontFamily: "DMSans_600SemiBold" }}>Save</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Multi-Target Move / Re-route Modal */}
      <Modal
        visible={Boolean(moving)}
        transparent
        animationType="fade"
        onRequestClose={() => setMoving(null)}
      >
        <Pressable style={styles.centerScrim} onPress={() => setMoving(null)}>
          <Pressable
            style={[styles.dialog, { backgroundColor: c.paper, borderColor: c.line }]}
            onPress={() => {}}
          >
            <Text style={[styles.dialogTitle, { color: c.ink }]}>
              Move / Re-route Quanta
            </Text>
            <View style={styles.switchRow}>
              <Text style={[styles.dialogText, { color: c.ink }]}>
                Include in Singularity
              </Text>
              <Switch
                value={moveSingularity}
                onValueChange={setMoveSingularity}
                thumbColor={moveSingularity ? c.primary : c.muted}
              />
            </View>
            <ScrollView style={{ maxHeight: 240 }}>
              {flatProjects.map((n) => {
                const sec =
                  allSections.find(
                    (s) =>
                      s.projectId === n.project.id &&
                      s.name.toLowerCase() ===
                        n.project.defaultSectionName.toLowerCase(),
                  ) ?? allSections.find((s) => s.projectId === n.project.id);
                const checked = moveTargets.some(
                  (t) => t.projectId === n.project.id,
                );
                return (
                  <Pressable
                    key={n.project.id}
                    style={[styles.dialogItem, { flexDirection: "row", alignItems: "center", gap: 10 }]}
                    onPress={() => {
                      if (!sec) return;
                      setMoveTargets((prev) =>
                        checked
                          ? prev.filter((t) => t.projectId !== n.project.id)
                          : [...prev, { projectId: n.project.id, sectionId: sec.id }],
                      );
                    }}
                  >
                    {checked ? (
                      <CheckCircle2 size={18} color={c.primary} />
                    ) : (
                      <Circle size={18} color={c.muted} />
                    )}
                    <Text style={[styles.dialogText, { color: c.ink, flex: 1 }]}>
                      {n.fullPath}
                    </Text>
                  </Pressable>
                );
              })}
            </ScrollView>
            <View style={styles.dialogActions}>
              <Pressable onPress={() => setMoving(null)} style={styles.dialogBtn}>
                <Text style={{ color: c.muted, fontFamily: "DMSans_600SemiBold" }}>
                  Cancel
                </Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  if (!moving) return;
                  await onUpdateRoutes(
                    moving.id,
                    moveTargets,
                    moveSingularity || moveTargets.length === 0,
                  );
                  setMoving(null);
                }}
                style={[styles.dialogBtn, { backgroundColor: c.primary }]}
              >
                <Text style={{ color: c.onPrimary, fontFamily: "DMSans_700Bold" }}>
                  Save
                </Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Singularity Batch Triage Destination Picker */}
      <Modal
        visible={triagePickModal}
        transparent
        animationType="fade"
        onRequestClose={() => setTriagePickModal(false)}
      >
        <Pressable style={styles.centerScrim} onPress={() => setTriagePickModal(false)}>
          <View style={[styles.dialog, { backgroundColor: c.paper, borderColor: c.line }]}>
            <Text style={[styles.dialogTitle, { color: c.ink }]}>
              Move {triageSelected.size} selected to…
            </Text>
            <ScrollView style={{ maxHeight: 280 }}>
              {flatProjects.map((n) => (
                <Pressable
                  key={n.project.id}
                  style={styles.dialogItem}
                  onPress={async () => {
                    const sec =
                      allSections.find(
                        (s) =>
                          s.projectId === n.project.id &&
                          s.name.toLowerCase() ===
                            n.project.defaultSectionName.toLowerCase(),
                      ) ?? allSections.find((s) => s.projectId === n.project.id);
                    if (!sec) return;
                    for (const id of triageSelected) {
                      await onUpdateRoutes(
                        id,
                        [{ projectId: n.project.id, sectionId: sec.id }],
                        false,
                      );
                    }
                    setTriageSelected(new Set());
                    setTriagePickModal(false);
                  }}
                >
                  <Text style={[styles.dialogText, { color: c.ink }]}>
                    {n.fullPath}
                  </Text>
                </Pressable>
              ))}
            </ScrollView>
          </View>
        </Pressable>
      </Modal>

      {/* New Section Modal */}
      <Modal
        visible={newSectionOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setNewSectionOpen(false)}
      >
        <Pressable style={styles.centerScrim} onPress={() => setNewSectionOpen(false)}>
          <Pressable
            style={[styles.dialog, { backgroundColor: c.paper, borderColor: c.line }]}
            onPress={() => {}}
          >
            <Text style={[styles.dialogTitle, { color: c.ink }]}>New Section</Text>
            <TextInput
              autoFocus
              value={newSectionName}
              onChangeText={setNewSectionName}
              placeholder="e.g. games, tasks, bugs"
              placeholderTextColor={c.muted}
              style={[
                styles.singleInput,
                { backgroundColor: c.deep, borderColor: c.line, color: c.ink },
              ]}
            />
            <View style={styles.switchRow}>
              <Text style={[styles.meta, { color: c.muted, flex: 1 }]}>
                Universal section (all &amp; future projects)
              </Text>
              <Switch
                value={newSectionUniversal}
                onValueChange={setNewSectionUniversal}
                thumbColor={newSectionUniversal ? c.primary : c.muted}
              />
            </View>
            <View style={styles.dialogActions}>
              <Pressable onPress={() => setNewSectionOpen(false)} style={styles.dialogBtn}>
                <Text style={{ color: c.muted, fontFamily: "DMSans_600SemiBold" }}>Cancel</Text>
              </Pressable>
              <Pressable
                onPress={async () => {
                  if (!project || !newSectionName.trim()) return;
                  await onCreateSection(project.id, newSectionName.trim(), {
                    universal: newSectionUniversal,
                  });
                  setNewSectionOpen(false);
                  setNewSectionUniversal(false);
                }}
                style={[styles.dialogBtn, { backgroundColor: c.primary }]}
              >
                <Text style={{ color: c.onPrimary, fontFamily: "DMSans_600SemiBold" }}>Create</Text>
              </Pressable>
            </View>
          </Pressable>
        </Pressable>
      </Modal>

      {/* Organize Sections Modal */}
      <Modal
        visible={manageSectionsOpen}
        transparent
        animationType="fade"
        onRequestClose={() => setManageSectionsOpen(false)}
      >
        <Pressable style={styles.centerScrim} onPress={() => setManageSectionsOpen(false)}>
          <View style={[styles.dialog, { backgroundColor: c.paper, borderColor: c.line }]}>
            <Text style={[styles.dialogTitle, { color: c.ink }]}>
              Sections in {project?.name}
            </Text>
            {projectSections.map((sec) => {
              const isDef =
                project &&
                sec.name.toLowerCase() === project.defaultSectionName.toLowerCase();
              return (
                <View key={sec.id} style={styles.manageSecRow}>
                  <Text style={[styles.dialogText, { color: c.ink, flex: 1 }]}>
                    /{sec.name} {isDef ? "(default)" : ""}
                  </Text>
                  {!isDef && project && (
                    <Pressable
                      hitSlop={8}
                      onPress={() => void onSetDefaultSection(project.id, sec.name)}
                      style={{ padding: 6 }}
                    >
                      <Star size={16} color={c.primary} />
                    </Pressable>
                  )}
                  {projectSections.length > 1 && (
                    <Pressable
                      hitSlop={8}
                      onPress={() => void onDeleteSection(sec.id)}
                      style={{ padding: 6 }}
                    >
                      <Trash2 size={16} color={c.error} />
                    </Pressable>
                  )}
                </View>
              );
            })}
          </View>
        </Pressable>
      </Modal>

      {/* Fullscreen Photo Viewer */}
      <Modal
        visible={Boolean(viewerUri)}
        transparent
        animationType="fade"
        onRequestClose={() => setViewerUri(null)}
      >
        <Pressable style={styles.viewerScrim} onPress={() => setViewerUri(null)}>
          {viewerUri && (
            <Image
              source={{ uri: viewerUri }}
              style={styles.viewerImg}
              resizeMode="contain"
            />
          )}
        </Pressable>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 16, gap: 10 },
  header: { flexDirection: "row", alignItems: "center", gap: 10, paddingTop: 4 },
  backBtn: { padding: 6 },
  titleCol: { flex: 1 },
  eyebrow: { fontSize: 10, letterSpacing: 1.5, fontFamily: "DMSans_700Bold" },
  titleRow: { flexDirection: "row", alignItems: "center", gap: 6, marginTop: 2 },
  title: { fontSize: 19, fontFamily: "DMSans_700Bold", flex: 1 },
  sectionsBar: { gap: 8, paddingVertical: 4 },
  secChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
  },
  secText: { fontSize: 13, fontFamily: "DMSans_600SemiBold" },
  searchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    borderRadius: 12,
    borderWidth: 1,
    height: 42,
  },
  searchInput: { flex: 1, fontSize: 14, fontFamily: "DMSans_400Regular" },
  listContent: { gap: 10, paddingBottom: 24 },
  chatListContent: { gap: 10, paddingTop: 10, paddingBottom: 16 },
  empty: { textAlign: "center", paddingTop: 40, fontSize: 14.5, fontFamily: "DMSans_400Regular" },
  card: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 9 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  meta: { fontSize: 12, fontFamily: "DMSans_400Regular" },
  cardText: { fontSize: 15, lineHeight: 22, fontFamily: "DMSans_400Regular" },
  photoRow: { gap: 8 },
  print: {
    width: 96,
    height: 96,
    padding: 4,
    borderRadius: 10,
    backgroundColor: "#f7f4ec",
    alignItems: "center",
    justifyContent: "center",
  },
  printImg: { width: "100%", height: "100%", borderRadius: 6 },
  filesWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  fileChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 9,
  },
  fileName: { maxWidth: 180, fontSize: 12.5, fontFamily: "DMSans_500Medium" },
  routesWrap: { flexDirection: "row", flexWrap: "wrap", gap: 6 },
  routeTag: { paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8 },
  routeTagText: { fontSize: 11.5, fontFamily: "DMSans_600SemiBold" },
  centerScrim: {
    flex: 1,
    backgroundColor: "rgba(10, 16, 24, 0.58)",
    justifyContent: "center",
    padding: 24,
  },
  dialog: { borderRadius: 18, borderWidth: 1, padding: 18, gap: 10 },
  dialogTitle: { fontSize: 16.5, fontFamily: "DMSans_700Bold" },
  dialogItem: { paddingVertical: 11 },
  dialogText: { fontSize: 15, fontFamily: "DMSans_500Medium" },
  editInput: {
    minHeight: 110,
    borderWidth: 1,
    borderRadius: 12,
    padding: 12,
    textAlignVertical: "top",
    fontSize: 15,
    fontFamily: "DMSans_400Regular",
  },
  singleInput: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 15,
    fontFamily: "DMSans_400Regular",
  },
  dialogActions: { flexDirection: "row", justifyContent: "flex-end", gap: 10 },
  dialogBtn: { paddingHorizontal: 16, paddingVertical: 9, borderRadius: 10 },
  manageSecRow: { flexDirection: "row", alignItems: "center", paddingVertical: 6 },
  viewerScrim: {
    flex: 1,
    backgroundColor: "rgba(10, 16, 24, 0.9)",
    justifyContent: "center",
    alignItems: "center",
    padding: 16,
  },
  viewerImg: { width: "100%", height: "85%" },
  headerChip: {
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  triageBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 1,
  },
  pinnedRow: { gap: 8, paddingVertical: 2 },
  pinnedChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 999,
    borderWidth: 1,
  },
  dayDividerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginVertical: 8,
  },
  dayDividerLine: { flex: 1, height: 1, opacity: 0.6 },
  dayDividerLabel: { fontSize: 11, fontFamily: "DMSans_600SemiBold" },
  cardMetaLeft: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
    flex: 1,
  },
  kindPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 7,
    paddingVertical: 2,
    borderRadius: 999,
  },
  kindPillText: { fontSize: 10.5, fontFamily: "DMSans_700Bold" },
  jumpBtn: {
    position: "absolute",
    right: 12,
    bottom: 12,
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 999,
    borderWidth: 1,
    elevation: 4,
  },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  lockGateWrap: {
    flex: 1,
    justifyContent: "center",
    alignItems: "center",
    paddingHorizontal: 12,
  },
  lockCard: {
    width: "100%",
    maxWidth: 360,
    borderRadius: 20,
    borderWidth: 1,
    padding: 22,
    alignItems: "center",
    gap: 12,
  },
  lockTitle: { fontSize: 18, fontFamily: "DMSans_700Bold" },
  lockCopy: {
    fontSize: 13.5,
    lineHeight: 20,
    textAlign: "center",
    fontFamily: "DMSans_400Regular",
  },
  lockBioBtn: {
    width: "100%",
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 11,
    borderRadius: 12,
  },
});
