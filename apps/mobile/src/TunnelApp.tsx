import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AppState,
  BackHandler,
  Keyboard,
  KeyboardAvoidingView,
  Linking,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { StatusBar } from "expo-status-bar";
import AsyncStorage from "@react-native-async-storage/async-storage";
import * as Clipboard from "expo-clipboard";
import * as Crypto from "expo-crypto";
import * as DocumentPicker from "expo-document-picker";
import * as FS from "expo-file-system/legacy";
import * as Haptics from "expo-haptics";
import * as Sharing from "expo-sharing";
import { useShareIntentContext } from "expo-share-intent";
import {
  ArrowLeftRight,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  Sparkles,
} from "lucide-react-native";
import {
  useAuroraController,
  useAuroraTokens,
  useAuroraVariant,
  nativeColor,
} from "@aurora/react-native";
import {
  MAX_HISTORY,
  parsePairing,
  validateAttachments,
  type Attachment,
  type ConnectionStatus,
  type Credentials,
  type Quanta,
  type SocketLike,
  type Transfer,
} from "@quanta/shared";
import {
  destinationIds,
  recipientTransfers,
  upsertDesktop,
} from "@quanta/shared/devices";
import {
  DEFAULT_QUANTA_SETTINGS,
  arrangeProject,
  buildProjectTree,
  completeTaskQuanta,
  createProject,
  createQuanta,
  createSection,
  createSidebarGroup,
  deleteProject,
  deleteQuanta,
  deleteSection,
  deleteSidebarGroup,
  editQuanta,
  moveProject,
  purgeExpiredQuanta,
  quantaItems,
  quantaProjects,
  quantaRoutes,
  quantaSections,
  quantaSidebarGroups,
  renameProject,
  renameSidebarGroup,
  restoreTaskQuanta,
  setProjectDefaultSection,
  setProjectLock,
  togglePinQuanta,
  updateQuantaRoutes,
  type ProjectRecord,
  type QuantaAttachment,
  type QuantaAuthRecord,
  type QuantaRecord,
  type QuantaRouteRecord,
  type QuantaRuntime,
  type QuantaSettings,
  type SectionRecord,
  type SidebarGroupRecord,
} from "@quanta/shared/quanta";
import {
  makeDevicePill,
  makeProjectPill,
  type ResolvedQuantaPlan,
  type RoutingCatalog,
  type RoutingPill,
} from "@quanta/shared/routing";
import {
  QuantaCaptureClient,
  QuantaRelayClient,
  type RelayDeviceInfo,
} from "@quanta/shared/relay";
import {
  base64ToBytes,
  bytesToBase64,
  exportFullQuantaBackup,
  importFullQuantaBackup,
  parseFullQuantaBackup,
} from "@quanta/shared/backup";
import { themeSelection, type ThemePreferences } from "@quanta/shared/theme";
import { saveDesktops, saveLocal, type BootState } from "./storage";
import {
  authenticateBiometric,
  createConnection,
  getShareSettings,
  recognizePhotoText,
  setNativeAppIcon,
  setNativeDestinations,
  setShareSettings,
  subscribeReviewShares,
  type Connection,
  type ShareSettings,
} from "./connection";
import {
  discardImportedFile,
  importFile,
  releaseFiles,
  storeQuanta,
} from "./files";
import { appendRecognizedText } from "./camera-draft";
import CaptureCamera from "./CaptureCamera";
import {
  MOBILE_DEFAULT_SETTINGS,
  clearMobileAuth,
  loadMigrationSummary,
  loadMobileAuth,
  loadMobileSettings,
  migrateLegacyMobileSingularity,
  openMobileQuantaDb,
  prepareMobileAttachments,
  readMobileBlobBytes,
  resolveMobileBlobUri,
  saveMobileAuth,
  saveMobileSettings,
  writeMobileBlobBytes,
  type MigrationSummary,
} from "./quanta-mobile";
import MobilePrismComposer from "./MobilePrismComposer";
import MobileProjectDrawer from "./MobileProjectDrawer";
import MobileQuantaFeed from "./MobileQuantaFeed";
import MobileMarkdownContent from "./MobileMarkdownContent";
import MobileUniversalSearch from "./MobileUniversalSearch";
import MobileTunnelView from "./MobileTunnelView";
import MobileSettingsView from "./MobileSettingsView";
import Prism3D, { type PrismTypingEvent } from "./Prism3D";
import { DotField } from "./DuskPrimitives";

type BottomTab = "prism" | "tunnel" | "settings";
type PrismSurface =
  | { kind: "prism" }
  | { kind: "singularity" }
  | { kind: "project"; projectId: string; sectionId?: string };

const MOBILE_RECENT_TARGETS_KEY = "quanta-mobile-recent-targets-v1";

export default function TunnelApp({ boot }: { boot: BootState }) {
  const aurora = useAuroraController();
  const insets = useSafeAreaInsets();
  const variant = useAuroraVariant();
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

  // Always opens to Prism!
  const [tab, setTab] = useState<BottomTab>("prism");
  const [surface, setSurface] = useState<PrismSurface>({ kind: "prism" });
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [unlockedProjectIds, setUnlockedProjectIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [recentTargetIds, setRecentTargetIds] = useState<string[]>([]);
  const [remoteDevices, setRemoteDevices] = useState<RelayDeviceInfo[]>([]);

  // Settings & Theme (mobile defaults drawer to Right, independent from macOS!)
  const [settings, setSettings] = useState<QuantaSettings>(MOBILE_DEFAULT_SETTINGS);
  const [themePrefs, setThemePrefs] = useState<ThemePreferences>(boot.theme);
  const [sendLayout, setSendLayout] = useState<"right" | "left" | "under">(
    boot.sendLayout,
  );
  const [underControl, setUnderControl] = useState<"slider" | "button">(
    boot.underControl,
  );
  const [activeDbName, setActiveDbName] = useState("quanta-local.sqlite");
  const [typingEvent, setTypingEvent] = useState<PrismTypingEvent>({
    seq: 0,
    dir: 1,
  });
  const [launchPulse, setLaunchPulse] = useState(0);
  const [prismSheen, setPrismSheen] = useState(0);
  const [keyboardHeight, setKeyboardHeight] = useState(0);
  const [keyboardPad, setKeyboardPad] = useState(0);
  const keyboardHeightRef = useRef(0);
  const fullShellHeightRef = useRef(0);
  const curShellHeightRef = useRef(0);
  const settingsBackRef = useRef<(() => boolean) | null>(null);

  useEffect(() => {
    const showEvent =
      Platform.OS === "ios" ? "keyboardWillShow" : "keyboardDidShow";
    const hideEvent =
      Platform.OS === "ios" ? "keyboardWillHide" : "keyboardDidHide";

    const subShow = Keyboard.addListener(showEvent, (e) => {
      const kh = e.endCoordinates?.height ?? 0;
      keyboardHeightRef.current = kh;
      setKeyboardHeight(kh);
      requestAnimationFrame(() => {
        const shrunk =
          fullShellHeightRef.current > 0 &&
          fullShellHeightRef.current - curShellHeightRef.current > kh * 0.45;
        setKeyboardPad(Platform.OS === "ios" || !shrunk ? kh : 0);
      });
    });
    const subHide = Keyboard.addListener(hideEvent, () => {
      keyboardHeightRef.current = 0;
      setKeyboardHeight(0);
      setKeyboardPad(0);
    });
    return () => {
      subShow.remove();
      subHide.remove();
    };
  }, []);

  // Quanta local-first Entanglement runtime & personal server auth
  const [auth, setAuth] = useState<QuantaAuthRecord | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [runtime, setRuntime] = useState<QuantaRuntime | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [dbRetrySeq, setDbRetrySeq] = useState(0);
  const [syncStatus, setSyncStatus] = useState("Local only");
  const [syncDetail, setSyncDetail] = useState<string | null>(null);
  const [migrationSummary, setMigrationSummary] = useState<MigrationSummary | null>(null);

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [sidebarGroups, setSidebarGroups] = useState<SidebarGroupRecord[]>([]);
  const [sections, setSections] = useState<SectionRecord[]>([]);
  const [quanta, setQuanta] = useState<QuantaRecord[]>([]);
  const [routes, setRoutes] = useState<QuantaRouteRecord[]>([]);

  // Prism Composer State (lifted so text & selected pills persist across tab switches!)
  const [prismText, setPrismText] = useState("");
  const [prismPills, setPrismPills] = useState<RoutingPill[]>([]);
  const [prismAttachments, setPrismAttachments] = useState<Attachment[]>([]);
  const [prismBusy, setPrismBusy] = useState(false);

  // Tunnel Sub-Feature State (preserves existing pairings & history)
  const [links, setLinks] = useState<Credentials[]>(boot.links);
  const [destinations, setDestinations] = useState<string[]>(boot.destinations);
  const [deviceName, setDeviceName] = useState(boot.deviceName);
  const [statuses, setStatuses] = useState<Record<string, ConnectionStatus>>({});
  const [approvedPathsByServer, setApprovedPathsByServer] = useState<
    Record<string, string[]>
  >(() => {
    const initial: Record<string, string[]> = {};
    for (const l of boot.links) {
      if (l.approvedPaths?.length) initial[l.serverId] = l.approvedPaths;
    }
    return initial;
  });
  const [tunnelDraft, setTunnelDraft] = useState(boot.draft);
  const [tunnelAttachments, setTunnelAttachments] = useState<Attachment[]>(
    boot.attachments,
  );
  const [tunnelSending, setTunnelSending] = useState(false);
  const [history, setHistory] = useState<Transfer[]>(boot.history);
  const [shareSettings, setShareSettingsState] = useState<ShareSettings>(() =>
    getShareSettings(),
  );

  // Camera & OCR target ("prism" or "tunnel")
  const [captureModal, setCaptureModal] = useState<{
    mode: "photo" | "ocr";
    target: "prism" | "tunnel";
  } | null>(null);

  const [toast, setToast] = useState("");
  const [toastUndo, setToastUndo] = useState<(() => Promise<void>) | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectionsRef = useRef<Map<string, Connection>>(new Map());
  const seenRef = useRef<Set<string>>(new Set(boot.seen));
  const historyRef = useRef<Transfer[]>(history);
  historyRef.current = history;

  const notify = useCallback((msg: string, undo?: () => Promise<void>) => {
    setToast(msg);
    setToastUndo(() => undo ?? null);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(() => {
      setToast("");
      setToastUndo(null);
    }, undo ? 5000 : 2100);
  }, []);

  // Handle Android Quick-Capture Home Screen Widget deep-links (`quanta://quick-capture?mode=...`)
  const handleQuickCaptureUrl = useCallback((url: string | null) => {
    if (!url || !url.startsWith("quanta://")) return;
    try {
      const parsed = new URL(url);
      if (parsed.hostname !== "quick-capture") return;
      const mode = parsed.searchParams.get("mode") ?? "prism";
      setDrawerOpen(false);
      setTab("prism");
      if (mode === "singularity") {
        setSurface({ kind: "singularity" });
      } else if (mode === "search") {
        setSurface({ kind: "prism" });
        setSearchOpen(true);
      } else if (mode === "camera") {
        setSurface({ kind: "prism" });
        setCaptureModal({ mode: "photo", target: "prism" });
      } else if (mode === "ocr") {
        setSurface({ kind: "prism" });
        setCaptureModal({ mode: "ocr", target: "prism" });
      } else {
        setSurface({ kind: "prism" });
      }
    } catch {
      /* Ignore malformed widget URI. */
    }
  }, []);

  useEffect(() => {
    void Linking.getInitialURL().then(handleQuickCaptureUrl).catch(() => {});
    const sub = Linking.addEventListener("url", (e) =>
      handleQuickCaptureUrl(e.url),
    );
    return () => sub.remove();
  }, [handleQuickCaptureUrl]);

  // Load settings, recent targets, and auth
  useEffect(() => {
    void loadMobileSettings().then(setSettings);
    void AsyncStorage.getItem(MOBILE_RECENT_TARGETS_KEY)
      .then((raw) => {
        if (!raw) return;
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          setRecentTargetIds(arr.filter((x): x is string => typeof x === "string"));
        }
      })
      .catch(() => {});
    void loadMobileAuth()
      .then((rec) => {
        setAuth(rec);
        setAuthLoaded(true);
      })
      .catch(() => setAuthLoaded(true));
  }, []);

  // Open Quanta Entanglement DB & run per-DB automatic read-only legacy Singularity + local DB migration
  useEffect(() => {
    if (!authLoaded) return;
    let live = true;
    let opened: QuantaRuntime | null = null;
    let autoRetryTimer: ReturnType<typeof setTimeout> | null = null;
    setDbError(null);

    void openMobileQuantaDb({
      auth,
      deviceLabel: deviceName || "Quanta Android",
    })
      .then(async ({ runtime: rt, dbName }) => {
        if (!live) {
          await rt.dispose();
          return;
        }
        opened = rt;
        setDbError(null);
        setActiveDbName(dbName);
        setRuntime(rt);
        const existingMig = await loadMigrationSummary(dbName);
        if (live && existingMig) setMigrationSummary(existingMig);
        const mig = await migrateLegacyMobileSingularity(
          rt.db,
          dbName,
          settings.defaultSectionName,
          false,
        );
        if (live && mig) {
          setMigrationSummary(mig);
          if (mig.quantaImported > 0 || mig.projectsImported > 0) {
            void rt.db.sync?.push().catch(() => {});
            notify(
              `Migrated ${mig.projectsImported} project(s) & ${mig.quantaImported} quanta.`,
            );
          }
        }
      })
      .catch((e) => {
        console.error("[QuantaDb] open failed:", e);
        if (!live) return;
        const msg = e instanceof Error ? e.message : "Database error.";
        setDbError(msg);
        notify(msg);
        if (dbRetrySeq === 0) {
          autoRetryTimer = setTimeout(() => {
            if (live) setDbRetrySeq((n) => n + 1);
          }, 1200);
        }
      });

    return () => {
      live = false;
      if (autoRetryTimer) clearTimeout(autoRetryTimer);
      setRuntime(null);
      if (opened) void opened.dispose().catch(() => {});
    };
  }, [authLoaded, auth?.endpoint, auth?.accountId, auth?.token, dbRetrySeq]);

  // Watch live Quanta collections & sync status
  useEffect(() => {
    if (!runtime) {
      if (dbError) {
        setSyncStatus("DB error · tap to retry");
        setSyncDetail(dbError);
      } else {
        setSyncStatus(auth ? "Connecting…" : "Local only");
        setSyncDetail(null);
      }
      return;
    }
    const sync = runtime.db.sync;
    const updateSync = (status = sync?.status) => {
      if (!sync) {
        setSyncStatus("Local only");
        setSyncDetail(null);
        return;
      }
      if (status?.problem?.kind === "offline") {
        setSyncStatus("Offline · local");
        setSyncDetail(status.problem.message);
      } else if (status?.problem) {
        setSyncStatus(`Sync issue: ${status.problem.kind}`);
        setSyncDetail(status.problem.message);
      } else if (status?.activity === "pushing" || status?.activity === "pulling") {
        setSyncStatus("Syncing…");
        setSyncDetail(null);
      } else {
        setSyncStatus("Up to date");
        setSyncDetail(null);
      }
    };
    updateSync();
    const stopSync = sync?.onStatus(updateSync);
    const watchErr = (e: unknown) =>
      notify(e instanceof Error ? e.message : String(e));

    const s1 = runtime.db
      .query(quantaProjects)
      .orderBy("updatedAt", { descending: true })
      .watch(setProjects, watchErr);
    const sGroups = runtime.db
      .query(quantaSidebarGroups)
      .watch(setSidebarGroups, watchErr);
    const s2 = runtime.db.query(quantaSections).watch(setSections, watchErr);
    const s3 = runtime.db
      .query(quantaItems)
      .orderBy("createdAt", { descending: true })
      .watch(setQuanta, watchErr);
    const s4 = runtime.db.query(quantaRoutes).watch(setRoutes, watchErr);

    const appStateSub = AppState.addEventListener("change", (nextState) => {
      if (nextState === "active") {
        runtime.reconnectHints?.();
        void runtime.db.sync?.resume().catch(() => {});
      }
    });

    return () => {
      appStateSub.remove();
      stopSync?.();
      s1();
      sGroups();
      s2();
      s3();
      s4();
    };
  }, [runtime, auth, dbError, notify]);

  const handleSyncNow = useCallback(async () => {
    if (!runtime) {
      setDbRetrySeq((n) => n + 1);
      notify("Reconnecting local database…");
      return;
    }
    if (!runtime.db.sync) {
      notify("Not connected to a server.");
      return;
    }
    try {
      runtime.reconnectHints?.();
      await runtime.db.sync.sync();
      notify("Synced.");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Sync failed.");
    }
  }, [runtime, notify]);

  // Persist Tunnel history helper
  const updateHistory = useCallback((updater: (prev: Transfer[]) => Transfer[]) => {
    setHistory((prev) => {
      const next = updater(prev).slice(0, MAX_HISTORY);
      void saveLocal("tunnel-history", {
        items: next,
        seen: Array.from(seenRef.current).slice(-2000),
      });
      return next;
    });
  }, []);

  // Manage live multi-desktop Tunnel connections (feeds both Tunnel sub-feature & Prism `>` autocomplete!)
  useEffect(() => {
    const activeIds = new Set(links.map((l) => l.serverId));
    for (const [id, conn] of connectionsRef.current.entries()) {
      if (!activeIds.has(id)) {
        conn.dispose();
        connectionsRef.current.delete(id);
      }
    }

    for (const link of links) {
      if (connectionsRef.current.has(link.serverId)) continue;
      const conn = createConnection({
        credentials: { ...link, deviceName },
        random: (size) => Crypto.getRandomBytes(size),
        socket: (url) => new WebSocket(url) as unknown as SocketLike,
        onStatus: (st) =>
          setStatuses((prev) =>
            prev[link.serverId] === st ? prev : { ...prev, [link.serverId]: st },
          ),
        onPeerName: (name) => {
          setLinks((prev) => {
            const next = prev.map((c) =>
              c.serverId === link.serverId ? { ...c, desktopName: name } : c,
            );
            void saveDesktops(next);
            return next;
          });
        },
        onApprovedPaths: (paths) => {
          setApprovedPathsByServer((prev) => ({
            ...prev,
            [link.serverId]: paths,
          }));
          setLinks((prev) => {
            const next = prev.map((c) =>
              c.serverId === link.serverId ? { ...c, approvedPaths: paths } : c,
            );
            void saveDesktops(next);
            return next;
          });
        },
        onReceive: async (q) => {
          if (seenRef.current.has(q.id)) return;
          seenRef.current.add(q.id);
          const stored = await storeQuanta(q);
          updateHistory((prev) => [
            {
              ...stored,
              serverId: link.serverId,
              peer: link.desktopName,
              direction: "received",
              status: "delivered",
            },
            ...prev,
          ]);
          if (boot.autoCopy && stored.text.trim()) {
            void Clipboard.setStringAsync(stored.text);
          }
          notify(`Received from ${link.desktopName}.`);
        },
        onOutgoing: async (t) => {
          updateHistory((prev) => {
            const exists = prev.some((item) => item.id === t.id);
            return exists
              ? prev.map((item) => (item.id === t.id ? { ...item, ...t } : item))
              : [t, ...prev];
          });
        },
        onError: (msg) => notify(msg),
      });
      connectionsRef.current.set(link.serverId, conn);
      conn.start();
    }
  }, [links, deviceName, boot.autoCopy, notify, updateHistory]);

  useEffect(() => {
    return () => {
      for (const conn of connectionsRef.current.values()) conn.dispose();
      connectionsRef.current.clear();
    };
  }, []);

  // Android native reviewed-share intake (routes to Tunnel composer)
  useEffect(() => {
    return subscribeReviewShares((q) => {
      setTab("tunnel");
      if (q.text)
        setTunnelDraft((prev: string) => (prev ? `${prev}\n${q.text}` : q.text));
      if (q.attachments?.length) {
        setTunnelAttachments((prev) => [...prev, ...q.attachments!]);
      }
    });
  }, []);

  // Expo Share Intent fallback
  const { hasShareIntent, shareIntent, resetShareIntent } =
    useShareIntentContext();
  useEffect(() => {
    if (!hasShareIntent) return;
    setTab("tunnel");
    if (shareIntent.text) {
      setTunnelDraft((prev: string) =>
        prev ? `${prev}\n${shareIntent.text}` : shareIntent.text!,
      );
    }
    resetShareIntent();
  }, [hasShareIntent, shareIntent, resetShareIntent]);

  // Android Hardware Back navigation
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (Keyboard.isVisible()) {
        Keyboard.dismiss();
        return true;
      }
      if (drawerOpen) {
        setDrawerOpen(false);
        return true;
      }
      if (tab === "settings" && settingsBackRef.current?.()) {
        return true;
      }
      if (tab === "prism" && surface.kind !== "prism") {
        setSurface({ kind: "prism" });
        return true;
      }
      if (tab !== "prism") {
        setTab("prism");
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [drawerOpen, tab, surface]);

  // Periodically purge expired disappearing (&temp) quanta
  useEffect(() => {
    if (!runtime) return;
    void purgeExpiredQuanta(runtime.db).catch(() => {});
    const id = setInterval(() => {
      void purgeExpiredQuanta(runtime.db).catch(() => {});
    }, 60_000);
    return () => clearInterval(id);
  }, [runtime]);

  // Remote >Device relay fallback + Capture API inbox drain
  const relayClient = useMemo(() => {
    if (!auth) return null;
    return new QuantaRelayClient(auth.endpoint, {
      accessToken: async () => auth.token,
    });
  }, [auth?.endpoint, auth?.token]);

  const captureClient = useMemo(() => {
    if (!auth) return null;
    return new QuantaCaptureClient(auth.endpoint, {
      accessToken: async () => auth.token,
    });
  }, [auth?.endpoint, auth?.token]);

  useEffect(() => {
    if (!relayClient || !captureClient || !runtime) return;
    let alive = true;
    const syncRemote = async () => {
      try {
        await relayClient.registerDevice({
          deviceId: boot.deviceId,
          deviceName: deviceName || "Android",
          approvedPaths: [],
        });
        const devs = await relayClient.listDevices();
        if (alive) {
          setRemoteDevices(devs.filter((d) => d.deviceId !== boot.deviceId));
        }
        const inbox = await relayClient.pollInbox(
          boot.deviceId,
          deviceName || "Android",
        );
        if (inbox.length > 0 && alive) {
          const ackIds: string[] = [];
          for (const msg of inbox) {
            if (msg.text && boot.autoCopy) {
              void Clipboard.setStringAsync(msg.text);
            }
            updateHistory((prev) => [
              {
                id: msg.id,
                text: msg.text,
                createdAt: msg.createdAt,
                peer: msg.fromDevice,
                direction: "received",
                status: "delivered",
              },
              ...prev,
            ]);
            ackIds.push(msg.id);
          }
          if (ackIds.length > 0) {
            await relayClient.ack(ackIds);
            notify(
              `Received ${ackIds.length} remote Tunnel message${ackIds.length > 1 ? "s" : ""}.`,
            );
          }
        }
        const drained = await captureClient.drainCapturesIntoDb(
          runtime.db,
          settings.defaultSectionName,
        );
        if (drained.drained > 0 && alive) {
          notify(`Imported ${drained.drained} remote capture(s).`);
        }
      } catch {
        /* Server offline; retry on next poll. */
      }
    };
    void syncRemote();
    const timer = setInterval(() => void syncRemote(), 25_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [
    relayClient,
    captureClient,
    runtime,
    boot.deviceId,
    boot.autoCopy,
    deviceName,
    settings.defaultSectionName,
    updateHistory,
    notify,
  ]);

  const routingCatalog = useMemo<RoutingCatalog>(() => {
    const devices: Array<RoutingCatalog["devices"][number]> = links.map((l) => ({
      id: l.serverId,
      name: l.desktopName,
      connected: statuses[l.serverId] === "connected",
      approvedPaths: approvedPathsByServer[l.serverId] ?? l.approvedPaths ?? [],
    }));
    const seenNames = new Set(devices.map((d) => d.name.toLowerCase()));
    for (const rd of remoteDevices) {
      const lower = rd.deviceName.toLowerCase();
      if (seenNames.has(lower)) {
        const existing = devices.find((d) => d.name.toLowerCase() === lower);
        if (existing && rd.approvedPaths.length > 0) {
          existing.approvedPaths = Array.from(
            new Set([...(existing.approvedPaths ?? []), ...rd.approvedPaths]),
          );
        }
        continue;
      }
      seenNames.add(lower);
      devices.push({
        id: `relay:${rd.deviceId}`,
        name: rd.deviceName,
        connected: false,
        approvedPaths: rd.approvedPaths,
      });
    }
    return {
      projects,
      sections,
      devices,
      defaultSectionName: settings.defaultSectionName,
    };
  }, [
    projects,
    sections,
    links,
    statuses,
    approvedPathsByServer,
    remoteDevices,
    settings.defaultSectionName,
  ]);

  const recentTargetPills = useMemo<Array<Omit<RoutingPill, "id">>>(() => {
    const { byId } = buildProjectTree(projects);
    const out: Array<Omit<RoutingPill, "id">> = [];
    for (const key of recentTargetIds) {
      if (key.startsWith("proj:")) {
        const node = byId.get(key.slice(5));
        if (node) {
          out.push(makeProjectPill(node.project, node.isSubproject, node.fullPath));
        }
      } else if (key.startsWith("dev:")) {
        const dev = routingCatalog.devices.find((d) => d.id === key.slice(4));
        if (dev) out.push(makeDevicePill(dev));
      }
      if (out.length >= 4) break;
    }
    return out;
  }, [recentTargetIds, projects, routingCatalog.devices]);

  const recordRecentTargets = useCallback((plan: ResolvedQuantaPlan) => {
    const newKeys: string[] = [];
    for (const r of plan.routes) if (r.projectId) newKeys.push(`proj:${r.projectId}`);
    for (const d of plan.devices) newKeys.push(`dev:${d.deviceId}`);
    if (newKeys.length === 0) return;
    setRecentTargetIds((prev) => {
      const merged = [...newKeys, ...prev.filter((k) => !newKeys.includes(k))].slice(0, 6);
      void AsyncStorage.setItem(MOBILE_RECENT_TARGETS_KEY, JSON.stringify(merged)).catch(
        () => {},
      );
      return merged;
    });
  }, []);

  const singularityCount = useMemo(
    () => quanta.filter((q) => q.inSingularity).length,
    [quanta],
  );
  const projectCounts = useMemo(() => {
    const map = new Map<string, number>();
    for (const r of routes) map.set(r.projectId, (map.get(r.projectId) ?? 0) + 1);
    return map;
  }, [routes]);

  // Shared attachment picker for Prism or Tunnel
  const pickFilesFor = async (target: "prism" | "tunnel") => {
    try {
      const res = await DocumentPicker.getDocumentAsync({
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (res.canceled) return;
      const imported: Attachment[] = [];
      for (const asset of res.assets) {
        imported.push(
          await importFile(
            asset.uri,
            asset.name,
            asset.mimeType ?? "application/octet-stream",
            asset.size,
          ),
        );
      }
      const setter = target === "prism" ? setPrismAttachments : setTunnelAttachments;
      setter((prev) => {
        const next = [...prev, ...imported];
        validateAttachments(next);
        return next;
      });
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not attach files.");
    }
  };

  const pasteFor = async (target: "prism" | "tunnel") => {
    const clip = await Clipboard.getStringAsync();
    if (!clip) return;
    if (target === "prism") {
      setPrismText((prev) => (prev ? `${prev}\n${clip}` : clip));
    } else {
      setTunnelDraft((prev: string) => (prev ? `${prev}\n${clip}` : clip));
    }
  };

  // Submit from Prism (supports multi-@ projects, /sections, &types, multi->devices with LAN + remote relay fallback, and Singularity!)
  const handlePrismSubmit = async (plan: ResolvedQuantaPlan) => {
    if (!runtime) {
      notify("Local database is still starting.");
      return;
    }
    setPrismBusy(true);
    try {
      const needsDbSave = plan.inSingularity || plan.routes.length > 0;
      const needsDevice = plan.devices.length > 0;

      const uploaded =
        (needsDbSave || needsDevice) && prismAttachments.length > 0
          ? await prepareMobileAttachments(prismAttachments, runtime.blobs)
          : [];

      if (needsDbSave) {
        await createQuanta(runtime.db, {
          text: plan.cleanText,
          attachments: uploaded,
          routes: plan.routes,
          inSingularity: plan.inSingularity,
          sourceDevice: deviceName || "Android",
          defaultSectionName: settings.defaultSectionName,
          kind: plan.kind,
          pinned: plan.pinned,
          expiresAt: plan.expiresAt,
        });
      }

      if (needsDevice) {
        for (const dev of plan.devices) {
          const conn = connectionsRef.current.get(dev.deviceId);
          const isLanReady =
            Boolean(conn) && statuses[dev.deviceId] === "connected";
          const q: Quanta = {
            id: Crypto.randomUUID(),
            text: plan.cleanText,
            createdAt: Date.now(),
            attachments: prismAttachments,
            ...(dev.savePathAlias ? { savePathAlias: dev.savePathAlias } : {}),
          };
          const record: Transfer = {
            ...q,
            serverId: dev.deviceId,
            peer: dev.deviceName,
            direction: "sent",
            status: "pending",
          };
          updateHistory((prev) => [record, ...prev]);
          if (isLanReady && conn) {
            await conn.send(q);
            updateHistory((prev) =>
              prev.map((x) =>
                x.id === q.id ? { ...x, status: "delivered" } : x,
              ),
            );
          } else if (relayClient) {
            const targetId = dev.deviceId.startsWith("relay:")
              ? dev.deviceId.slice(6)
              : dev.deviceId;
            await relayClient.send({
              id: q.id,
              fromDevice: deviceName || "Android",
              targetDeviceId: targetId,
              targetDeviceName: dev.deviceName,
              text: plan.cleanText,
              attachments: uploaded,
              savePathAlias: dev.savePathAlias,
            });
            updateHistory((prev) =>
              prev.map((x) =>
                x.id === q.id ? { ...x, status: "delivered" } : x,
              ),
            );
          } else {
            updateHistory((prev) =>
              prev.map((x) =>
                x.id === q.id ? { ...x, status: "failed" } : x,
              ),
            );
            throw new Error(
              `${dev.deviceName} is offline — connect your Quanta server for remote relay.`,
            );
          }
        }
      }

      recordRecentTargets(plan);
      setPrismAttachments([]);
      setLaunchPulse((p) => p + 1);
      setPrismSheen((s) => s + 1);
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success);

      const parts: string[] = [];
      if (plan.routes.length)
        parts.push(`${plan.routes.length} project${plan.routes.length > 1 ? "s" : ""}`);
      if (plan.inSingularity) parts.push("Singularity");
      if (plan.devices.length)
        parts.push(
          plan.devices
            .map((d) =>
              d.savePathAlias ? `${d.deviceName}/${d.savePathAlias}` : d.deviceName,
            )
            .join(", "),
        );
      notify(`Routed to ${parts.join(" + ")}.`);
    } catch (e) {
      notify(e instanceof Error ? e.message : "Could not send Quanta.");
    } finally {
      setPrismBusy(false);
    }
  };

  const handleExportMobileBackup = useCallback(
    async (forceZip = false) => {
      if (!runtime) return;
      try {
        const res = await exportFullQuantaBackup({
          db: runtime.db,
          settings,
          theme: themePrefs,
          tunnelPrefs: { deviceName },
          forceZip,
          readBlob: (blobId) => readMobileBlobBytes(blobId, runtime.blobs),
        });
        const outUri = `${FS.cacheDirectory ?? ""}${res.filename}`;
        await FS.writeAsStringAsync(outUri, bytesToBase64(res.bytes), {
          encoding: FS.EncodingType.Base64,
        });
        if (await Sharing.isAvailableAsync()) {
          await Sharing.shareAsync(outUri, {
            mimeType: res.mimeType,
            dialogTitle: "Export Quanta Full Backup",
          });
        }
        notify(`Backup ready (${res.format.toUpperCase()}, ${res.stats.blobs} blobs).`);
      } catch (e) {
        notify(e instanceof Error ? e.message : "Backup export failed.");
      }
    },
    [runtime, settings, themePrefs, deviceName, notify],
  );

  const handleImportMobileBackup = useCallback(async () => {
    if (!runtime) return;
    try {
      const picked = await DocumentPicker.getDocumentAsync({
        type: ["application/json", "application/zip", "*/*"],
        copyToCacheDirectory: true,
      });
      if (picked.canceled || !picked.assets[0]?.uri) return;
      const b64 = await FS.readAsStringAsync(picked.assets[0].uri, {
        encoding: FS.EncodingType.Base64,
      });
      const parsed = parseFullQuantaBackup(base64ToBytes(b64));
      const res = await importFullQuantaBackup({
        db: runtime.db,
        parsed,
        mode: "replace",
        writeBlob: async (blobId, bytes, meta) => {
          await writeMobileBlobBytes(blobId, bytes);
          if (runtime.blobs) {
            try {
              if (!(await runtime.blobs.exists(blobId))) {
                await runtime.blobs.upload({
                  blobId,
                  bytes,
                  mimeType: meta.mimeType,
                  sha256: meta.sha256,
                });
              }
            } catch {
              /* Local cache holds blob. */
            }
          }
        },
      });
      if (res.settings) {
        setSettings(res.settings);
        void saveMobileSettings(res.settings);
        if (res.settings.appIcon) void setNativeAppIcon(res.settings.appIcon).catch(() => {});
      }
      if (res.theme) {
        setThemePrefs(res.theme);
        void saveLocal("tunnel-theme", res.theme);
        aurora.select(themeSelection(res.theme));
      }
      notify(
        `Restored ${res.stats.projects} projects, ${res.stats.items} quanta, ${res.stats.blobs} blobs.`,
      );
    } catch (e) {
      notify(e instanceof Error ? e.message : "Backup restore failed.");
    }
  }, [runtime, aurora, notify]);

  // Send directly from Tunnel sub-feature
  const handleTunnelSend = async () => {
    if (tunnelSending) return;
    setTunnelSending(true);
    try {
      const base: Quanta = {
        id: Crypto.randomUUID(),
        text: tunnelDraft.trim(),
        createdAt: Date.now(),
        attachments: tunnelAttachments,
      };
      const transfers = recipientTransfers(
        base,
        links,
        destinations,
        () => Crypto.randomUUID(),
      );
      updateHistory((prev) => [...transfers, ...prev]);
      for (const t of transfers) {
        const conn = connectionsRef.current.get(t.serverId!);
        try {
          if (!conn) throw new Error(`${t.peer} is offline.`);
          await conn.send(t);
          updateHistory((prev) =>
            prev.map((x) =>
              x.id === t.id ? { ...x, status: "delivered" } : x,
            ),
          );
        } catch (err) {
          updateHistory((prev) =>
            prev.map((x) => (x.id === t.id ? { ...x, status: "failed" } : x)),
          );
          throw err;
        }
      }
      setTunnelDraft("");
      setTunnelAttachments([]);
      void saveLocal("tunnel-draft", "");
      void saveLocal("tunnel-attachments", []);
      notify("Tunneled.");
    } catch (e) {
      notify(e instanceof Error ? e.message : "Tunnel transfer failed.");
    } finally {
      setTunnelSending(false);
    }
  };

  const activeProject =
    surface.kind === "project"
      ? projects.find((p) => p.id === surface.projectId)
      : undefined;

  const resolveBlobUri = useCallback(
    (att: QuantaAttachment) => resolveMobileBlobUri(att, runtime?.blobs ?? null),
    [runtime],
  );

  return (
    <View
      onLayout={(e) => {
        const h = e.nativeEvent.layout.height;
        curShellHeightRef.current = h;
        const kh = keyboardHeightRef.current;
        if (kh === 0) {
          if (h > fullShellHeightRef.current) fullShellHeightRef.current = h;
        } else if (Platform.OS === "android") {
          const shrunk =
            fullShellHeightRef.current > 0 &&
            fullShellHeightRef.current - h > kh * 0.45;
          setKeyboardPad(shrunk ? 0 : kh);
        }
      }}
      style={[
        styles.shell,
        {
          backgroundColor: c.surface,
          paddingTop: insets.top,
          paddingBottom: keyboardPad,
        },
      ]}
    >
      <StatusBar style={variant.appearance === "dark" ? "light" : "dark"} />

      {/* Top minimal header for Prism / Drawer access */}
      {tab === "prism" && surface.kind === "prism" && (
        <View
          style={[
            styles.topBar,
            {
              flexDirection:
                settings.drawerSide === "left" ? "row" : "row-reverse",
            },
          ]}
        >
          <Pressable
            accessibilityLabel="Open projects drawer"
            onPress={() => setDrawerOpen(true)}
            style={[styles.drawerBtn, { backgroundColor: c.paper }]}
          >
            {settings.drawerSide === "left" ? (
              <PanelLeft size={19} color={c.ink} />
            ) : (
              <PanelRight size={19} color={c.ink} />
            )}
          </Pressable>
          <View style={styles.topCenter}>
            <Text style={[styles.brandLabel, { color: c.ink }]}>Quanta</Text>
          </View>
          <View style={{ flexDirection: "row", alignItems: "center", gap: 8 }}>
            <Pressable
              accessibilityLabel="Universal search"
              onPress={() => setSearchOpen(true)}
              style={[styles.drawerBtn, { backgroundColor: c.paper }]}
            >
              <Search size={18} color={c.ink} />
            </Pressable>
            <Pressable
              accessibilityLabel="Sync status"
              onPress={() => {
                if (syncDetail && runtime) {
                  notify(syncDetail);
                }
                void handleSyncNow();
              }}
              style={[styles.syncPill, { backgroundColor: c.deep }]}
            >
              <Text style={[styles.syncText, { color: c.muted }]}>
                {syncStatus}
              </Text>
            </Pressable>
          </View>
        </View>
      )}

      {/* Main Content */}
      <KeyboardAvoidingView
        style={styles.body}
        behavior={undefined}
      >
        {tab === "prism" && surface.kind === "prism" && (
          <View style={styles.prismStage}>
            <DotField
              trigger={prismSheen}
              ink={c.ink}
              accent={c.primary}
            />
            <View style={styles.prismCenterpiece}>
              <Prism3D
                typingEvent={typingEvent}
                launchPulse={launchPulse}
                size={keyboardHeight > 0 ? 116 : 210}
              />
            </View>
            <View style={styles.prismBottomDock}>
              <MobilePrismComposer
                catalog={routingCatalog}
                text={prismText}
                onChangeText={setPrismText}
                pills={prismPills}
                onChangePills={setPrismPills}
                attachments={prismAttachments}
                busy={prismBusy}
                recentTargets={recentTargetPills}
                onTypingPulse={(dir) =>
                  setTypingEvent((prev) => ({ seq: prev.seq + 1, dir }))
                }
                onAttach={() => void pickFilesFor("prism")}
                onOcr={() => setCaptureModal({ mode: "ocr", target: "prism" })}
                onCamera={() => setCaptureModal({ mode: "photo", target: "prism" })}
                onPaste={() => void pasteFor("prism")}
                onRemoveAttachment={(idx) => {
                  const target = prismAttachments[idx];
                  if (target) void discardImportedFile(target);
                  setPrismAttachments((prev) => prev.filter((_, i) => i !== idx));
                }}
                onInspectPill={(pill) => {
                  if (pill.fullPath) notify(pill.fullPath);
                }}
                onSubmit={handlePrismSubmit}
              />
            </View>
          </View>
        )}

        {tab === "prism" &&
          (surface.kind === "singularity" ||
            (surface.kind === "project" && activeProject)) && (
            <MobileQuantaFeed
              mode={surface.kind === "singularity" ? "singularity" : "project"}
              project={activeProject}
              initialSectionId={
                surface.kind === "project" ? surface.sectionId ?? null : null
              }
              isLocked={Boolean(
                surface.kind === "project" &&
                  activeProject?.locked &&
                  !unlockedProjectIds.has(activeProject.id),
              )}
              canUseBiometric={Platform.OS === "android"}
              allProjects={projects}
              allSections={sections}
              allQuanta={quanta}
              allRoutes={routes}
              includeSubprojects={settings.includeSubprojectQuanta}
              routingCatalog={routingCatalog}
              composerText={prismText}
              onChangeComposerText={setPrismText}
              composerPills={prismPills}
              onChangeComposerPills={setPrismPills}
              composerAttachments={prismAttachments}
              composerBusy={prismBusy}
              onUnlockProject={(projectId) =>
                setUnlockedProjectIds((prev) => new Set(prev).add(projectId))
              }
              onLockProjectNow={(projectId) =>
                setUnlockedProjectIds((prev) => {
                  const next = new Set(prev);
                  next.delete(projectId);
                  return next;
                })
              }
              onBiometricUnlock={async () =>
                authenticateBiometric(
                  `Unlock "${activeProject?.name ?? "project"}"`,
                )
              }
              onNavigateToRoute={(projectId, sectionId) => {
                setTab("prism");
                setSurface({ kind: "project", projectId, sectionId });
              }}
              onAttach={() => void pickFilesFor("prism")}
              onOcr={() => setCaptureModal({ mode: "ocr", target: "prism" })}
              onCamera={() => setCaptureModal({ mode: "photo", target: "prism" })}
              onPaste={() => void pasteFor("prism")}
              onRemoveAttachment={(idx) => {
                const target = prismAttachments[idx];
                if (target) void discardImportedFile(target);
                setPrismAttachments((prev) => prev.filter((_, i) => i !== idx));
              }}
              onSubmitPrism={handlePrismSubmit}
              onBackToPrism={() => setSurface({ kind: "prism" })}
              onEditQuanta={async (id, text) => {
                if (!runtime) return;
                await editQuanta(runtime.db, id, text);
                notify("Updated.");
              }}
              onDeleteQuanta={async (id) => {
                if (!runtime) return;
                await deleteQuanta(runtime.db, id);
                notify("Deleted.");
              }}
              onTogglePin={async (id) => {
                if (!runtime) return;
                const pinned = await togglePinQuanta(runtime.db, id);
                notify(pinned ? "Pinned." : "Unpinned.");
              }}
              onCompleteTask={async (item) => {
                if (!runtime) return;
                const prev = await completeTaskQuanta(runtime.db, item.id);
                notify("Task checked off.", async () => {
                  await restoreTaskQuanta(
                    runtime.db,
                    item.id,
                    prev.previousRoutes,
                    prev.previousInSingularity,
                  );
                  notify("Task restored.");
                });
              }}
              onUpdateRoutes={async (quantaId, nextRoutes, inSingularity) => {
                if (!runtime) return;
                await updateQuantaRoutes(runtime.db, quantaId, {
                  routes: nextRoutes,
                  inSingularity,
                });
                notify("Routes updated.");
              }}
              onCreateSection={async (projectId, name, opts) => {
                if (!runtime) return;
                await createSection(runtime.db, projectId, name, opts);
                notify(
                  opts?.universal
                    ? `Added universal /${name}.`
                    : `Added /${name}.`,
                );
              }}
              onDeleteSection={async (sectionId) => {
                if (!runtime) return;
                try {
                  await deleteSection(runtime.db, sectionId);
                  notify("Section deleted.");
                } catch (e) {
                  notify(e instanceof Error ? e.message : "Cannot delete section.");
                }
              }}
              onSetDefaultSection={async (projectId, name) => {
                if (!runtime) return;
                await setProjectDefaultSection(runtime.db, projectId, name);
                notify(`Default section: /${name}`);
              }}
              onResolveBlobUri={resolveBlobUri}
              renderText={(item) => (
                <MobileMarkdownContent
                  text={item.text}
                  onToggleCheckbox={async (nextText) => {
                    if (!runtime) return;
                    await editQuanta(runtime.db, item.id, nextText);
                  }}
                  onCopyCode={async (code) => {
                    await Clipboard.setStringAsync(code);
                    notify("Code copied.");
                  }}
                />
              )}
              onNotify={notify}
            />
          )}

        {tab === "tunnel" && (
          <MobileTunnelView
            links={links}
            statuses={statuses}
            destinations={destinations}
            sendLayout={sendLayout}
            underControl={underControl}
            appIcon={settings.appIcon}
            onToggleDestination={(serverId) => {
              setDestinations((prev) => {
                const next = prev.includes(serverId)
                  ? prev.filter((id) => id !== serverId)
                  : [...prev, serverId];
                void saveLocal("tunnel-destinations", next);
                void setNativeDestinations(next);
                return next;
              });
            }}
            draft={tunnelDraft}
            onChangeDraft={(val) => {
              setTunnelDraft(val);
              void saveLocal("tunnel-draft", val);
            }}
            attachments={tunnelAttachments}
            onAttach={() => void pickFilesFor("tunnel")}
            onOcr={() => setCaptureModal({ mode: "ocr", target: "tunnel" })}
            onCamera={() => setCaptureModal({ mode: "photo", target: "tunnel" })}
            onPaste={() => void pasteFor("tunnel")}
            onRemoveAttachment={(idx) => {
              const target = tunnelAttachments[idx];
              if (target) void discardImportedFile(target);
              setTunnelAttachments((prev) => prev.filter((_, i) => i !== idx));
            }}
            sending={tunnelSending}
            onSend={handleTunnelSend}
            history={history}
            onRetry={async (t) => {
              const conn = connectionsRef.current.get(t.serverId ?? "");
              if (!conn) {
                notify(`${t.peer} is offline.`);
                return;
              }
              try {
                await conn.send(t);
                updateHistory((prev) =>
                  prev.map((x) =>
                    x.id === t.id ? { ...x, status: "delivered" } : x,
                  ),
                );
                notify("Delivered.");
              } catch (e) {
                notify(e instanceof Error ? e.message : "Retry failed.");
              }
            }}
            onClearHistory={() => {
              const prev = historyRef.current;
              updateHistory(() => []);
              void releaseFiles(prev, [], tunnelAttachments);
              notify("History cleared.");
            }}
            onOpenSettings={() => setTab("settings")}
            onNotify={notify}
          />
        )}

        {tab === "settings" && (
          <MobileSettingsView
            backHandler={settingsBackRef}
            auth={auth}
            syncStatus={syncStatus}
            syncDetail={syncDetail}
            settings={settings}
            themePrefs={themePrefs}
            sendLayout={sendLayout}
            underControl={underControl}
            migrationSummary={migrationSummary}
            deviceName={deviceName}
            links={links}
            statuses={statuses}
            approvedPathsByServer={approvedPathsByServer}
            shareSettings={shareSettings}
            onUpdateSettings={(next) => {
              setSettings(next);
              void saveMobileSettings(next);
            }}
            onUpdateTheme={(next) => {
              setThemePrefs(next);
              void saveLocal("tunnel-theme", next);
            }}
            onUpdateSendLayout={(next) => {
              setSendLayout(next);
              void saveLocal("tunnel-send-layout", next);
            }}
            onUpdateUnderControl={(next) => {
              setUnderControl(next);
              void saveLocal("tunnel-under-control", next);
            }}
            onConnected={async (record) => {
              await saveMobileAuth(record);
              setDbRetrySeq(0);
              setAuth(record);
            }}
            onDisconnect={async () => {
              await clearMobileAuth();
              setDbRetrySeq(0);
              setAuth(null);
              notify("Disconnected from server.");
            }}
            onSyncNow={handleSyncNow}
            onExportBackup={handleExportMobileBackup}
            onImportBackup={handleImportMobileBackup}
            onRunMigration={async () => {
              if (!runtime) return;
              const summary = await migrateLegacyMobileSingularity(
                runtime.db,
                activeDbName,
                settings.defaultSectionName,
                true,
              );
              if (summary) {
                setMigrationSummary(summary);
                if (summary.quantaImported > 0 || summary.projectsImported > 0) {
                  void runtime.db.sync?.push().catch(() => {});
                }
                notify(
                  `Imported ${summary.projectsImported} project(s), ${summary.quantaImported} quanta (scanned ${summary.databasesScanned} DB).`,
                );
              }
            }}
            onRenameDevice={(next) => {
              const trimmed = next.trim();
              if (!trimmed) return;
              setDeviceName(trimmed);
              void saveLocal("tunnel-device-name", trimmed);
              notify("Device name saved.");
            }}
            onPairScanned={async (raw) => {
              try {
                const pairing = parsePairing(raw);
                const nextCred: Credentials = {
                  ...pairing,
                  deviceId: boot.deviceId,
                  deviceName,
                };
                const updated = upsertDesktop(links, nextCred);
                setLinks(updated);
                await saveDesktops(updated);
                const nextDests = destinationIds(updated, [
                  ...destinations,
                  pairing.serverId,
                ]);
                setDestinations(nextDests);
                void saveLocal("tunnel-destinations", nextDests);
                void setNativeDestinations(nextDests);
                notify(`Paired with ${pairing.desktopName}.`);
              } catch (e) {
                notify(e instanceof Error ? e.message : "Invalid pairing code.");
              }
            }}
            onUnlinkDesktop={(serverId) => {
              const updated = links.filter((l) => l.serverId !== serverId);
              setLinks(updated);
              void saveDesktops(updated);
              const nextDests = destinationIds(updated, destinations);
              setDestinations(nextDests);
              void saveLocal("tunnel-destinations", nextDests);
              void setNativeDestinations(nextDests);
              notify("Desktop unlinked.");
            }}
            onUpdateShareSettings={(next) => {
              setShareSettingsState(next);
              void setShareSettings(next);
            }}
            onNotify={notify}
          />
        )}
      </KeyboardAvoidingView>

      {/* Bottom Navigation: [Prism, Tunnel, Settings] (hidden while keyboard is open so composer sits flush above keyboard) */}
      {keyboardHeight === 0 && (
        <View
          style={[
            styles.bottomBar,
            {
              backgroundColor: c.deep,
              borderTopColor: c.line,
              paddingBottom: Math.max(insets.bottom, 10),
            },
          ]}
        >
          {(
            [
              { id: "prism", label: "Prism", Icon: Sparkles },
              { id: "tunnel", label: "Tunnel", Icon: ArrowLeftRight },
              { id: "settings", label: "Settings", Icon: Settings },
            ] as const
          ).map(({ id, label, Icon }) => {
            const active = tab === id;
            return (
              <Pressable
                key={id}
                onPress={() => {
                  setTab(id);
                  if (id === "prism") setSurface({ kind: "prism" });
                }}
                style={styles.tabBtn}
              >
                <Icon
                  size={21}
                  color={active ? c.primary : c.muted}
                  strokeWidth={active ? 2.4 : 1.9}
                />
                <Text
                  style={[
                    styles.tabLabel,
                    {
                      color: active ? c.primary : c.muted,
                      fontFamily: active
                        ? "DMSans_700Bold"
                        : "DMSans_500Medium",
                    },
                  ]}
                >
                  {label}
                </Text>
              </Pressable>
            );
          })}
        </View>
      )}

      {/* Obsidian-style Project Drawer with Discord-style Sections & Drag-and-Drop */}
      <MobileProjectDrawer
        visible={drawerOpen}
        side={settings.drawerSide}
        projects={projects}
        sidebarGroups={sidebarGroups}
        activeSelection={surface}
        unlockedProjectIds={unlockedProjectIds}
        onClose={() => setDrawerOpen(false)}
        onSelectSingularity={() => {
          setTab("prism");
          setSurface({ kind: "singularity" });
        }}
        onSelectProject={(projectId) => {
          setTab("prism");
          setSurface({ kind: "project", projectId });
        }}
        onCreateProject={async (name, parentId, groupId) => {
          if (!runtime) return;
          const { project } = await createProject(runtime.db, {
            name,
            parentId,
            groupId: groupId ?? null,
            defaultSectionName: settings.defaultSectionName,
          });
          setSurface({ kind: "project", projectId: project.id });
          notify(`Created ${project.name}.`);
        }}
        onCreateSection={async (projectId, name, opts) => {
          if (!runtime) return;
          await createSection(runtime.db, projectId, name, opts);
          notify(
            opts?.universal ? `Added universal /${name}.` : `Added /${name}.`,
          );
        }}
        onSetProjectLock={async (projectId, opts) => {
          if (!runtime) return;
          await setProjectLock(runtime.db, projectId, opts);
          if (opts.locked) {
            setUnlockedProjectIds((prev) => {
              const next = new Set(prev);
              next.delete(projectId);
              return next;
            });
            notify("Project locked.");
          } else {
            notify("Project lock removed.");
          }
        }}
        onRenameProject={async (projectId, name) => {
          if (!runtime) return;
          await renameProject(runtime.db, projectId, name);
          notify("Project renamed.");
        }}
        onMoveProject={async (projectId, newParentId) => {
          if (!runtime) return;
          try {
            await moveProject(runtime.db, projectId, newParentId);
            notify("Project moved.");
          } catch (e) {
            notify(e instanceof Error ? e.message : "Cannot move project.");
          }
        }}
        onArrangeProject={async (opts) => {
          if (!runtime) return;
          try {
            await arrangeProject(runtime.db, opts);
          } catch (e) {
            notify(e instanceof Error ? e.message : "Cannot rearrange project.");
          }
        }}
        onDeleteProject={async (projectId) => {
          if (!runtime) return;
          await deleteProject(runtime.db, projectId);
          if (surface.kind === "project" && surface.projectId === projectId) {
            setSurface({ kind: "prism" });
          }
          notify("Project deleted.");
        }}
        onCreateSidebarGroup={async (name) => {
          if (!runtime) return;
          await createSidebarGroup(runtime.db, { name });
          notify(`Created section "${name}".`);
        }}
        onRenameSidebarGroup={async (groupId, name) => {
          if (!runtime) return;
          await renameSidebarGroup(runtime.db, groupId, name);
          notify("Section renamed.");
        }}
        onDeleteSidebarGroup={async (groupId) => {
          if (!runtime) return;
          await deleteSidebarGroup(runtime.db, groupId);
          notify("Section deleted.");
        }}
      />

      {/* Camera Capture & OCR Crop Modal (shared by Prism & Tunnel!) */}
      {captureModal && (
        <CaptureCamera
          mode={captureModal.mode}
          onClose={() => setCaptureModal(null)}
          onMessage={(msg) => notify(msg)}
          onCapture={async (uri, crop) => {
            const { target, mode } = captureModal;
            if (mode === "ocr") {
              const recognized = await recognizePhotoText(uri, crop);
              if (target === "prism") {
                setPrismText((prev) => appendRecognizedText(prev, recognized));
              } else {
                setTunnelDraft((prev: string) =>
                  appendRecognizedText(prev, recognized),
                );
              }
              setCaptureModal(null);
              notify("Text scanned.");
              return;
            }
            const imported = await importFile(
              uri,
              `photo-${Date.now()}.jpg`,
              "image/jpeg",
            );
            const setter =
              target === "prism" ? setPrismAttachments : setTunnelAttachments;
            setter((prev) => [...prev, imported]);
            setCaptureModal(null);
            notify("Photo attached.");
          }}
        />
      )}

      {/* Universal Search Modal */}
      <MobileUniversalSearch
        visible={searchOpen}
        onClose={() => setSearchOpen(false)}
        projects={projects}
        sections={sections}
        quanta={quanta}
        routes={routes}
        unlockedProjectIds={unlockedProjectIds}
        onSelectProject={(projectId, sectionId) => {
          setTab("prism");
          setSurface({ kind: "project", projectId, sectionId });
          setSearchOpen(false);
        }}
        onSelectSingularity={() => {
          setTab("prism");
          setSurface({ kind: "singularity" });
          setSearchOpen(false);
        }}
        onSelectQuanta={(item) => {
          const r = routes.find((rt) => rt.quantaId === item.id);
          setTab("prism");
          if (r) {
            setSurface({
              kind: "project",
              projectId: r.projectId,
              sectionId: r.sectionId,
            });
          } else {
            setSurface({ kind: "singularity" });
          }
          setSearchOpen(false);
        }}
      />

      {/* Toast (with optional Undo button for checked-off tasks) */}
      {Boolean(toast) && (
        <View
          pointerEvents={toastUndo ? "box-none" : "none"}
          style={[
            styles.toast,
            {
              bottom:
                keyboardHeight > 0
                  ? keyboardPad + 16
                  : Math.max(insets.bottom, 10) + 72,
              backgroundColor: c.deep,
              borderColor: c.line,
            },
          ]}
        >
          <Text style={[styles.toastText, { color: c.ink }]}>{toast}</Text>
          {toastUndo && (
            <Pressable
              onPress={() => {
                const fn = toastUndo;
                setToast("");
                setToastUndo(null);
                void fn();
              }}
              style={[styles.undoBtn, { backgroundColor: c.primary }]}
            >
              <Text style={[styles.undoText, { color: c.onPrimary }]}>Undo</Text>
            </Pressable>
          )}
        </View>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  shell: { flex: 1 },
  topBar: {
    paddingHorizontal: 16,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "space-between",
  },
  drawerBtn: {
    width: 40,
    height: 40,
    borderRadius: 12,
    alignItems: "center",
    justifyContent: "center",
  },
  topCenter: { flex: 1, alignItems: "center" },
  brandLabel: { fontSize: 18, fontFamily: "DMSans_700Bold", letterSpacing: -0.4 },
  syncPill: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 999 },
  syncText: { fontSize: 11.5, fontFamily: "DMSans_500Medium" },
  body: { flex: 1 },
  prismStage: {
    flex: 1,
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingBottom: 10,
  },
  prismCenterpiece: {
    flex: 1,
    minHeight: 72,
    flexShrink: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  prismBottomDock: {
    width: "100%",
  },
  bottomBar: {
    flexDirection: "row",
    borderTopWidth: 1,
    paddingTop: 10,
  },
  tabBtn: { flex: 1, alignItems: "center", gap: 4 },
  tabLabel: { fontSize: 11.5 },
  toast: {
    position: "absolute",
    alignSelf: "center",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  toastText: { fontSize: 13.5, fontFamily: "DMSans_500Medium" },
  undoBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  undoText: { fontSize: 12, fontFamily: "DMSans_700Bold" },
});
