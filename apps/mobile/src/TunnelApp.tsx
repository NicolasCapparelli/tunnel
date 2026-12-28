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
  ToastAndroid,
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
import { useAuroraController, useAuroraVariant } from "@aurora/react-native";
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
  renameSection,
  renameSidebarGroup,
  reorderSidebarGroups,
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
import {
  saveDesktops,
  saveLocal,
  type BootState,
  type QuantaDraft,
} from "./storage";
import { useColors } from "./colors";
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
  uploadMobileBlobs,
  writeMobileBlobBytes,
  type MigrationSummary,
} from "./quanta-mobile";
import MobilePrismComposer, {
  type MobilePrismComposerProps,
} from "./MobilePrismComposer";
import MobileProjectDrawer from "./MobileProjectDrawer";
import MobileQuantaFeed from "./MobileQuantaFeed";
import MobileUniversalSearch from "./MobileUniversalSearch";
import MobileTunnelView from "./MobileTunnelView";
import MobileSettingsView from "./MobileSettingsView";
import Prism3D, { type PrismTypingEvent } from "./Prism3D";
import { DotField, type DotFieldHandle } from "./DuskPrimitives";

type BottomTab = "prism" | "tunnel" | "settings";
type ComposerTarget = { tunnel: true } | { draft: string };
type PrismSurface =
  | { kind: "prism" }
  | { kind: "singularity" }
  | { kind: "project"; projectId: string; sectionId?: string };
const HOME: PrismSurface = { kind: "prism" };

const MOBILE_RECENT_TARGETS_KEY = "quanta-mobile-recent-targets-v1";
const EMPTY_DRAFT: QuantaDraft = { text: "", pills: [], attachments: [] };
const surfaceKey = (surface: PrismSurface) =>
  surface.kind === "project" ? surface.projectId : surface.kind;
const errorText = (e: unknown, fallback: string) =>
  (e instanceof Error && e.message) || fallback;
const count = (n: number, one: string, many: string) =>
  `${n} ${n === 1 ? one : many}`;
/** The pairing details a live connection was opened with; names and folders can change freely. */
const connectionKey = (link: Credentials, deviceName: string) =>
  JSON.stringify([link.endpoint, link.key, link.token, link.deviceId, deviceName]);

export default function TunnelApp({ boot }: { boot: BootState }) {
  const aurora = useAuroraController();
  const insets = useSafeAreaInsets();
  const variant = useAuroraVariant();
  const c = useColors();

  // Always opens to Prism!
  const [tab, setTab] = useState<BottomTab>("prism");
  const [surface, setSurface] = useState<PrismSurface>({ kind: "prism" });
  const [drawerOpen, setDrawerOpen] = useState(false);
  // True until the drawer has slid all the way out; the prism rests meanwhile.
  const [drawerShown, setDrawerShown] = useState(false);
  const [searchOpen, setSearchOpen] = useState(false);
  const [unlockedProjectIds, setUnlockedProjectIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [recentTargetIds, setRecentTargetIds] = useState<string[]>([]);
  const [remoteDevices, setRemoteDevices] = useState<RelayDeviceInfo[]>([]);

  const openDrawer = useCallback(() => {
    Keyboard.dismiss();
    setDrawerShown(true);
    setDrawerOpen(true);
  }, []);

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
  const dotsRef = useRef<DotFieldHandle>(null);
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
  // The home screen only mentions sync when it needs the user.
  const [syncProblem, setSyncProblem] = useState(false);
  const [syncDetail, setSyncDetail] = useState<string | null>(null);
  const [migrationSummary, setMigrationSummary] = useState<MigrationSummary | null>(null);

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [sidebarGroups, setSidebarGroups] = useState<SidebarGroupRecord[]>([]);
  const [sections, setSections] = useState<SectionRecord[]>([]);
  const [quanta, setQuanta] = useState<QuantaRecord[]>([]);
  const [routes, setRoutes] = useState<QuantaRouteRecord[]>([]);

  // Unsent quanta, one per surface, so a thought started in one project can't land in another.
  const [drafts, setDrafts] = useState(boot.quantaDrafts);
  const [submitting, setSubmitting] = useState<string[]>([]);
  const submittingRef = useRef(new Set<string>());
  const patchDraft = useCallback(
    (key: string, patch: (draft: QuantaDraft) => Partial<QuantaDraft>) =>
      setDrafts((prev) => {
        const draft = prev[key] ?? EMPTY_DRAFT;
        return { ...prev, [key]: { ...draft, ...patch(draft) } };
      }),
    [],
  );
  useEffect(() => {
    const timer = setTimeout(() => {
      const kept = Object.entries(drafts).filter(
        ([, d]) => d.text || d.pills.length || d.attachments.length,
      );
      void saveLocal("quanta-drafts", Object.fromEntries(kept)).catch(() => {});
    }, 300);
    return () => clearTimeout(timer);
  }, [drafts]);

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
  useEffect(() => {
    void saveLocal("tunnel-draft", tunnelDraft).catch(() => {});
  }, [tunnelDraft]);
  useEffect(() => {
    void saveLocal("tunnel-attachments", tunnelAttachments).catch(() => {});
  }, [tunnelAttachments]);
  const [shareSettings, setShareSettingsState] = useState<ShareSettings>(() =>
    getShareSettings(),
  );

  // Where a photo or scan goes: the Tunnel composer, or the draft of one surface.
  const [captureModal, setCaptureModal] = useState<{
    mode: "photo" | "ocr";
    target: ComposerTarget;
  } | null>(null);

  const [toast, setToast] = useState("");
  const [toastUndo, setToastUndo] = useState<(() => Promise<void>) | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const connectionsRef = useRef<Map<string, { key: string; conn: Connection }>>(
    new Map(),
  );
  const linksRef = useRef(links);
  linksRef.current = links;
  const seenRef = useRef<Set<string>>(new Set(boot.seen));
  const historyRef = useRef<Transfer[]>(history);
  historyRef.current = history;

  const notify = useCallback((msg: string, undo?: () => Promise<void>) => {
    setToast(msg);
    setToastUndo(() => undo ?? null);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(
      () => {
        setToast("");
        setToastUndo(null);
      },
      undo ? 5000 : Math.min(6000, 1600 + msg.length * 45),
    );
  }, []);
  /** Failures can happen behind an open dialog, where only a system toast is visible. */
  const notifyError = useCallback(
    (e: unknown, fallback: string) => {
      const msg = errorText(e, fallback);
      if (Platform.OS === "android") ToastAndroid.show(msg, ToastAndroid.LONG);
      else notify(msg);
    },
    [notify],
  );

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
        setSurface(HOME);
        setSearchOpen(true);
      } else if (mode === "camera") {
        setSurface(HOME);
        setCaptureModal({ mode: "photo", target: { draft: "prism" } });
      } else if (mode === "ocr") {
        setSurface(HOME);
        setCaptureModal({ mode: "ocr", target: { draft: "prism" } });
      } else {
        setSurface(HOME);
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
    // Together: the first import into a new database uses the default section from settings.
    void Promise.all([loadMobileSettings(), loadMobileAuth().catch(() => null)]).then(
      ([stored, rec]) => {
        setSettings(stored);
        setAuth(rec);
        setAuthLoaded(true);
      },
    );
    void AsyncStorage.getItem(MOBILE_RECENT_TARGETS_KEY)
      .then((raw) => {
        if (!raw) return;
        const arr = JSON.parse(raw);
        if (Array.isArray(arr)) {
          setRecentTargetIds(arr.filter((x): x is string => typeof x === "string"));
        }
      })
      .catch(() => {});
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
              `Brought over ${count(mig.projectsImported, "project", "projects")} and ${mig.quantaImported} quanta.`,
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
      setSyncProblem(Boolean(dbError));
      if (dbError) {
        setSyncStatus("Couldn’t open · tap to retry");
        setSyncDetail(dbError);
      } else {
        setSyncStatus(auth ? "Connecting…" : "Local only");
        setSyncDetail(null);
      }
      return;
    }
    const sync = runtime.db.sync;
    const updateSync = (status = sync?.status) => {
      setSyncProblem(Boolean(status?.problem));
      if (!sync) {
        setSyncStatus("Local only");
        setSyncDetail(null);
        return;
      }
      if (status?.problem?.kind === "offline") {
        setSyncStatus("Offline");
        setSyncDetail(status.problem.message);
      } else if (status?.problem) {
        setSyncStatus("Sync problem");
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

  // Periodically purge expired disappearing (&temp) quanta
  useEffect(() => {
    if (!runtime) return;
    void purgeExpiredQuanta(runtime.db).catch(() => {});
    const id = setInterval(() => {
      void purgeExpiredQuanta(runtime.db).catch(() => {});
    }, 60_000);
    return () => clearInterval(id);
  }, [runtime]);

  // Send files the server doesn't have yet: on open, after adding one, and when back in the app.
  const quantaRef = useRef(quanta);
  quantaRef.current = quanta;
  const uploadPending = useRef(() => {});
  useEffect(() => {
    const blobs = runtime?.blobs;
    if (!blobs) return;
    let cancelled = false;
    let running = false;
    let again = false;
    const run = async () => {
      again = true;
      if (running) return;
      running = true;
      while (again && !cancelled) {
        again = false;
        await uploadMobileBlobs({
          dbName: activeDbName,
          attachments: quantaRef.current.flatMap((q) => q.attachments),
          blobs,
          isCancelled: () => cancelled,
        }).catch(() => {});
      }
      running = false;
    };
    uploadPending.current = () => void run();
    const sub = AppState.addEventListener("change", (state) => {
      if (state === "active") void run();
    });
    return () => {
      cancelled = true;
      uploadPending.current = () => {};
      sub.remove();
    };
  }, [runtime, activeDbName]);
  const blobKey = useMemo(
    () => quanta.flatMap((q) => q.attachments.map((a) => a.blobId)).join(),
    [quanta],
  );
  useEffect(() => {
    if (blobKey) uploadPending.current();
  }, [blobKey, runtime]);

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
    const current = new Map(
      links.map((l) => [l.serverId, connectionKey(l, deviceName)]),
    );
    for (const [id, { key, conn }] of connectionsRef.current) {
      if (current.get(id) === key) continue;
      // Android's background service would keep an unlinked desktop connected without this.
      if (!current.has(id)) conn.stop();
      conn.dispose();
      connectionsRef.current.delete(id);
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
          let stored: Quanta;
          try {
            stored = await storeQuanta(q);
          } catch (e) {
            seenRef.current.delete(q.id); // Not saved, so the next delivery must count.
            throw e;
          }
          const peer =
            linksRef.current.find((l) => l.serverId === link.serverId)?.desktopName ??
            link.desktopName;
          updateHistory((prev) => [
            {
              ...stored,
              serverId: link.serverId,
              peer,
              direction: "received",
              status: "delivered",
            },
            ...prev,
          ]);
          if (boot.autoCopy && stored.text.trim()) {
            void Clipboard.setStringAsync(stored.text).catch(() => {});
          }
          notify(`Received from ${peer}.`);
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
      connectionsRef.current.set(link.serverId, {
        key: connectionKey(link, deviceName),
        conn,
      });
      conn.start();
    }
  }, [links, deviceName, boot.autoCopy, notify, updateHistory]);

  useEffect(() => {
    return () => {
      for (const { conn } of connectionsRef.current.values()) conn.dispose();
      connectionsRef.current.clear();
    };
  }, []);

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
              void Clipboard.setStringAsync(msg.text).catch(() => {});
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
              `Received ${count(ackIds.length, "remote message", "remote messages")}.`,
            );
          }
        }
        const drained = await captureClient.drainCapturesIntoDb(
          runtime.db,
          settings.defaultSectionName,
        );
        if (drained.drained > 0 && alive) {
          notify(`Imported ${count(drained.drained, "remote capture", "remote captures")}.`);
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

  // The latest attachments of every composer, so a file is checked against what is there now.
  const attachedRef = useRef({ drafts, tunnel: tunnelAttachments });
  attachedRef.current = { drafts, tunnel: tunnelAttachments };
  /** Adds files to a composer; ones that don't fit are discarded and the reason is shown. */
  const addAttachments = useCallback(
    (target: ComposerTarget, added: Attachment[]) => {
      const existing =
        "tunnel" in target
          ? attachedRef.current.tunnel
          : (attachedRef.current.drafts[target.draft]?.attachments ?? []);
      try {
        validateAttachments([...existing, ...added]);
      } catch (e) {
        for (const file of added) void discardImportedFile(file).catch(() => {});
        throw e;
      }
      if ("tunnel" in target) setTunnelAttachments((prev) => [...prev, ...added]);
      else patchDraft(target.draft, (d) => ({ attachments: [...d.attachments, ...added] }));
    },
    [patchDraft],
  );
  const addText = useCallback(
    (target: ComposerTarget, add: (prev: string) => string) => {
      if ("tunnel" in target) setTunnelDraft((prev: string) => add(prev));
      else patchDraft(target.draft, (d) => ({ text: add(d.text) }));
    },
    [patchDraft],
  );
  const appendLine = (line: string) => (prev: string) =>
    prev ? `${prev}\n${line}` : line;

  // Android native reviewed-share intake (routes to Tunnel composer)
  useEffect(() => {
    return subscribeReviewShares((q) => {
      setTab("tunnel");
      if (q.text) addText({ tunnel: true }, appendLine(q.text));
      if (q.attachments?.length) {
        try {
          addAttachments({ tunnel: true }, q.attachments);
        } catch (e) {
          notify(errorText(e, "Could not attach the shared files."));
        }
      }
    });
  }, [addAttachments, addText, notify]);

  // Expo Share Intent fallback
  const { hasShareIntent, shareIntent, resetShareIntent } =
    useShareIntentContext();
  useEffect(() => {
    if (!hasShareIntent) return;
    setTab("tunnel");
    if (shareIntent.text) addText({ tunnel: true }, appendLine(shareIntent.text));
    const files = shareIntent.files ?? [];
    resetShareIntent();
    if (!files.length) return;
    void Promise.all(
      files.map((f) =>
        importFile(f.path, f.fileName, f.mimeType, f.size ?? undefined),
      ),
    )
      .then((imported) => addAttachments({ tunnel: true }, imported))
      .catch((e) => notify(errorText(e, "Could not attach the shared files.")));
  }, [hasShareIntent, shareIntent, resetShareIntent, addAttachments, addText, notify]);

  // A project deleted here or on another device takes its open screen with it.
  const activeProject =
    surface.kind === "project"
      ? projects.find((p) => p.id === surface.projectId)
      : undefined;
  const view: PrismSurface =
    surface.kind === "project" && !activeProject ? HOME : surface;

  // Android Hardware Back navigation
  useEffect(() => {
    const sub = BackHandler.addEventListener("hardwareBackPress", () => {
      if (Keyboard.isVisible()) {
        Keyboard.dismiss();
        return true;
      }
      if (searchOpen) {
        setSearchOpen(false);
        return true;
      }
      if (drawerOpen) {
        setDrawerOpen(false);
        return true;
      }
      if (tab === "settings" && settingsBackRef.current?.()) {
        return true;
      }
      if (tab === "prism" && view.kind !== "prism") {
        setSurface(HOME);
        return true;
      }
      if (tab !== "prism") {
        setTab("prism");
        return true;
      }
      return false;
    });
    return () => sub.remove();
  }, [searchOpen, drawerOpen, tab, view.kind]);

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
      const merged = [
        ...newKeys,
        ...prev.filter((k) => !newKeys.includes(k)),
      ].slice(0, 6);
      void AsyncStorage.setItem(
        MOBILE_RECENT_TARGETS_KEY,
        JSON.stringify(merged),
      ).catch(() => {});
      return merged;
    });
  }, []);

  const pickFilesFor = async (target: ComposerTarget) => {
    const imported: Attachment[] = [];
    try {
      const res = await DocumentPicker.getDocumentAsync({
        multiple: true,
        copyToCacheDirectory: true,
      });
      if (res.canceled) return;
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
    } catch (e) {
      for (const file of imported) void discardImportedFile(file).catch(() => {});
      notify(errorText(e, "Could not attach files."));
      return;
    }
    try {
      addAttachments(target, imported);
    } catch (e) {
      notify(errorText(e, "Could not attach files."));
    }
  };

  const pasteFor = async (target: ComposerTarget) => {
    try {
      const clip = await Clipboard.getStringAsync();
      if (clip) addText(target, appendLine(clip));
      else notify("Nothing to paste.");
    } catch (e) {
      notify(errorText(e, "Could not read the clipboard."));
    }
  };

  /** Sends one transfer over LAN and keeps its history entry in step. Throws when it fails. */
  const sendTransfer = async (transfer: Transfer) => {
    const setStatus = (status: Transfer["status"]) =>
      updateHistory((prev) =>
        prev.map((x) => (x.id === transfer.id ? { ...x, status } : x)),
      );
    try {
      const live = connectionsRef.current.get(transfer.serverId ?? "");
      if (!live) throw new Error(`${transfer.peer} is not connected.`);
      await live.conn.send(transfer);
      setStatus("delivered");
    } catch (e) {
      setStatus("failed");
      throw e;
    }
  };

  /** Tries every recipient, so one unreachable desktop doesn't hold back the others. */
  const sendAll = async (transfers: Transfer[]) => {
    updateHistory((prev) => [...transfers, ...prev]);
    const failures: string[] = [];
    let reason: unknown;
    for (const transfer of transfers) {
      try {
        await sendTransfer(transfer);
      } catch (e) {
        failures.push(transfer.peer);
        reason = e;
      }
    }
    return { failures, reason, allFailed: failures.length === transfers.length };
  };

  /** Saves and/or tunnels a draft (LAN-first with remote relay fallback). Resolves to false when nothing was sent, so it stays. */
  const handlePrismSubmit = async (
    key: string,
    plan: ResolvedQuantaPlan,
    implied: boolean,
  ): Promise<boolean> => {
    if (!runtime) {
      notify("Your quanta are still loading. Try again in a moment.");
      return false;
    }
    if (submittingRef.current.has(key)) return false;
    submittingRef.current.add(key);
    setSubmitting([...submittingRef.current]);
    const files = drafts[key]?.attachments ?? [];
    const toQuanta = plan.inSingularity || plan.routes.length > 0;
    const toTunnel = plan.devices.length > 0;
    try {
      const prepared =
        (toQuanta || toTunnel) && files.length > 0
          ? await prepareMobileAttachments(files)
          : [];

      if (toQuanta) {
        await createQuanta(runtime.db, {
          text: plan.cleanText,
          attachments: prepared,
          routes: plan.routes,
          inSingularity: plan.inSingularity,
          sourceDevice: deviceName || "Android",
          defaultSectionName: settings.defaultSectionName,
          kind: plan.kind,
          pinned: plan.pinned,
          expiresAt: plan.expiresAt,
        });
      }

      const places = [
        ...plan.routes.map(
          (route) =>
            projects.find((p) => p.id === route.projectId)?.name ??
            route.createProject?.name ??
            "project",
        ),
        ...(plan.inSingularity ? ["Singularity"] : []),
      ];
      const saved = places.length
        ? `Saved to ${[...new Set(places)].join(", ")}.`
        : "";
      let message = implied ? "" : saved;
      if (toTunnel) {
        const failures: string[] = [];
        let reason: unknown;
        let usedRemoteRelay = false;
        for (const dev of plan.devices) {
          const live = connectionsRef.current.get(dev.deviceId);
          const isLanReady =
            Boolean(live) && statuses[dev.deviceId] === "connected";
          const transfer: Transfer = {
            id: Crypto.randomUUID(),
            text: plan.cleanText,
            createdAt: Date.now(),
            attachments: files,
            ...(dev.savePathAlias ? { savePathAlias: dev.savePathAlias } : {}),
            serverId: dev.deviceId,
            peer: dev.deviceName,
            direction: "sent",
            status: "pending",
          };
          updateHistory((prev) => [transfer, ...prev]);
          try {
            if (isLanReady && live) {
              await live.conn.send(transfer);
              updateHistory((prev) =>
                prev.map((x) =>
                  x.id === transfer.id ? { ...x, status: "delivered" } : x,
                ),
              );
            } else if (relayClient) {
              if (!usedRemoteRelay && prepared.length > 0 && runtime.blobs) {
                await uploadMobileBlobs({
                  dbName: activeDbName,
                  attachments: prepared,
                  blobs: runtime.blobs,
                  isCancelled: () => false,
                }).catch(() => {});
              }
              usedRemoteRelay = true;
              const targetId = dev.deviceId.startsWith("relay:")
                ? dev.deviceId.slice(6)
                : dev.deviceId;
              await relayClient.send({
                id: transfer.id,
                fromDevice: deviceName || "Android",
                targetDeviceId: targetId,
                targetDeviceName: dev.deviceName,
                text: plan.cleanText,
                attachments: prepared,
                savePathAlias: dev.savePathAlias,
              });
              updateHistory((prev) =>
                prev.map((x) =>
                  x.id === transfer.id ? { ...x, status: "delivered" } : x,
                ),
              );
            } else {
              throw new Error(
                `${dev.deviceName} is offline — connect your Quanta server for remote relay.`,
              );
            }
          } catch (e) {
            updateHistory((prev) =>
              prev.map((x) =>
                x.id === transfer.id ? { ...x, status: "failed" } : x,
              ),
            );
            failures.push(dev.deviceName);
            reason = e;
          }
        }
        const allFailed = failures.length === plan.devices.length;
        // Once it is saved, keeping the draft would only invite a duplicate.
        if (allFailed && !toQuanta) throw reason;
        const names = plan.devices
          .map((d) =>
            d.savePathAlias ? `${d.deviceName}/${d.savePathAlias}` : d.deviceName,
          )
          .join(", ");
        message = failures.length
          ? `${saved || "Tunneled."} Not tunneled to ${failures.join(", ")}. Retry it in Tunnel.`
          : saved
            ? `${saved.slice(0, -1)} and tunneled to ${names}.`
            : `Tunneled to ${names}.`;
      } else {
        // Saved to the blob cache; only Tunnel's history still needs the draft's own copies.
        for (const file of files) void discardImportedFile(file).catch(() => {});
      }

      recordRecentTargets(plan);
      patchDraft(key, (d) => ({
        attachments: d.attachments.filter((a) => !files.includes(a)),
      }));
      setLaunchPulse((p) => p + 1);
      dotsRef.current?.sweep();
      void Haptics.notificationAsync(
        Haptics.NotificationFeedbackType.Success,
      ).catch(() => {});
      if (message) notify(message);
      return true;
    } catch (e) {
      notify(errorText(e, "Could not save this quanta."));
      return false;
    } finally {
      submittingRef.current.delete(key);
      setSubmitting([...submittingRef.current]);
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
        notify(errorText(e, "Backup export failed."));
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
        if (res.settings.appIcon)
          void setNativeAppIcon(res.settings.appIcon).catch(() => {});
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
      notify(errorText(e, "Backup restore failed."));
    }
  }, [runtime, aurora, notify]);

  // Send directly from Tunnel sub-feature
  const handleTunnelSend = async () => {
    if (tunnelSending) return;
    setTunnelSending(true);
    try {
      const { failures, reason, allFailed } = await sendAll(
        recipientTransfers(
          {
            id: Crypto.randomUUID(),
            text: tunnelDraft.trim(),
            createdAt: Date.now(),
            attachments: tunnelAttachments,
          },
          links,
          destinations,
          () => Crypto.randomUUID(),
        ),
      );
      if (allFailed) throw reason;
      setTunnelDraft("");
      setTunnelAttachments([]);
      notify(
        failures.length
          ? `Tunneled, but not to ${failures.join(", ")}. Retry it in History.`
          : "Tunneled.",
      );
    } catch (e) {
      notify(errorText(e, "Tunnel transfer failed."));
    } finally {
      setTunnelSending(false);
    }
  };

  /** Runs one change to the quanta database. Resolves to false, having said why, on failure. */
  const change = async (
    work: (db: QuantaRuntime["db"]) => Promise<unknown>,
    done?: string,
  ): Promise<boolean> => {
    if (!runtime) {
      notifyError(null, "Your quanta are still loading. Try again in a moment.");
      return false;
    }
    try {
      await work(runtime.db);
      if (done) notify(done);
      return true;
    } catch (e) {
      notifyError(e, "That didn’t work. Try again.");
      return false;
    }
  };

  const draftKey = surfaceKey(view);
  const draft = drafts[draftKey] ?? EMPTY_DRAFT;
  const target: ComposerTarget = { draft: draftKey };
  const composer: MobilePrismComposerProps = {
    catalog: routingCatalog,
    text: draft.text,
    onChangeText: (text) => patchDraft(draftKey, () => ({ text })),
    pills: draft.pills,
    onChangePills: (pills) => patchDraft(draftKey, () => ({ pills })),
    attachments: draft.attachments,
    busy: submitting.includes(draftKey),
    recentTargets: recentTargetPills,
    onAttach: () => void pickFilesFor(target),
    onOcr: () => setCaptureModal({ mode: "ocr", target }),
    onCamera: () => setCaptureModal({ mode: "photo", target }),
    onPaste: () => void pasteFor(target),
    onRemoveAttachment: (idx) => {
      const file = draft.attachments[idx];
      if (file) void discardImportedFile(file).catch(() => {});
      patchDraft(draftKey, (d) => ({
        attachments: d.attachments.filter((_, i) => i !== idx),
      }));
    },
    onInspectPill: (pill) => {
      if (pill.fullPath) notify(pill.fullPath);
    },
    onSubmit: (plan) =>
      handlePrismSubmit(
        draftKey,
        plan,
        view.kind !== "prism" && draft.pills.length === 0,
      ),
  };

  const resolveBlobUri = useCallback(
    (att: QuantaAttachment) => resolveMobileBlobUri(att, runtime?.blobs ?? null),
    [runtime],
  );

  // Android reports the keyboard's height without the navigation bar beneath it.
  const keyboardInset =
    keyboardPad > 0 && Platform.OS === "android"
      ? keyboardPad + insets.bottom
      : keyboardPad;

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
          paddingBottom: keyboardInset,
        },
      ]}
    >
      <StatusBar style={variant.appearance === "dark" ? "light" : "dark"} />

      {/* Everything lives on the dotted page, which stops hard at the plain status bar. */}
      <View style={styles.page}>
        {/* Under the drawer the page is one finished picture, so sliding never redraws it. */}
        <View
          collapsable={false}
          renderToHardwareTextureAndroid={drawerShown}
          style={styles.page}
        >
          <DotField ref={dotsRef} ink={c.ink} accent={c.primary} />

          {tab === "prism" && view.kind === "prism" && (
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
                accessibilityRole="button"
                accessibilityLabel="Open projects"
                onPress={openDrawer}
                style={({ pressed }) => [
                  styles.drawerBtn,
                  c.raised,
                  pressed && { backgroundColor: c.inset },
                ]}
              >
                {settings.drawerSide === "left" ? (
                  <PanelLeft size={20} color={c.muted} />
                ) : (
                  <PanelRight size={20} color={c.muted} />
                )}
              </Pressable>

              <View
                style={[
                  styles.topRight,
                  {
                    flexDirection:
                      settings.drawerSide === "left" ? "row" : "row-reverse",
                  },
                ]}
              >
                {syncProblem && (
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel={`${syncStatus}. Sync again`}
                    hitSlop={8}
                    onPress={() => {
                      if (syncDetail) notify(syncDetail);
                      void handleSyncNow();
                    }}
                    style={styles.syncNote}
                  >
                    <Text style={[styles.syncText, { color: c.muted }]}>
                      {syncStatus}
                    </Text>
                  </Pressable>
                )}
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel="Universal search"
                  onPress={() => {
                    Keyboard.dismiss();
                    setSearchOpen(true);
                  }}
                  style={({ pressed }) => [
                    styles.drawerBtn,
                    c.raised,
                    pressed && { backgroundColor: c.inset },
                  ]}
                >
                  <Search size={19} color={c.muted} />
                </Pressable>
              </View>
            </View>
          )}

          {/* Main Content */}
          <KeyboardAvoidingView style={styles.body} behavior={undefined}>
            {tab === "prism" && view.kind === "prism" && (
              <View
                style={[
                  styles.prismStage,
                  keyboardHeight > 0 && styles.prismStageTyping,
                ]}
              >
                <View style={styles.prismCenterpiece}>
                  <Prism3D
                    typingEvent={typingEvent}
                    launchPulse={launchPulse}
                    size={keyboardHeight > 0 ? 116 : 220}
                    paused={drawerShown || searchOpen}
                    appIcon={settings.appIcon}
                  />
                </View>
                <View style={styles.prismBottomDock}>
                  <MobilePrismComposer
                    {...composer}
                    onTypingPulse={(dir) =>
                      setTypingEvent((prev) => ({ seq: prev.seq + 1, dir }))
                    }
                  />
                </View>
              </View>
            )}

            {tab === "prism" && view.kind !== "prism" && (
              <MobileQuantaFeed
                key={draftKey}
                project={activeProject}
                initialSectionId={
                  view.kind === "project" ? view.sectionId ?? null : null
                }
                isLocked={Boolean(
                  view.kind === "project" &&
                    activeProject?.locked &&
                    !unlockedProjectIds.has(activeProject.id),
                )}
                canUseBiometric={Platform.OS === "android"}
                allProjects={projects}
                allSections={sections}
                allQuanta={quanta}
                allRoutes={routes}
                includeSubprojects={settings.includeSubprojectQuanta}
                composer={composer}
                onBack={() => setSurface(HOME)}
                onOpenDrawer={openDrawer}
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
                    `Unlock “${activeProject?.name ?? "project"}”`,
                  )
                }
                onNavigateToRoute={(projectId, sectionId) => {
                  setTab("prism");
                  setSurface({ kind: "project", projectId, sectionId });
                }}
                onEditQuanta={(id, text) =>
                  change((db) => editQuanta(db, id, text))
                }
                onDeleteQuanta={(id) =>
                  change((db) => deleteQuanta(db, id), "Deleted.")
                }
                onTogglePin={async (id) => {
                  if (!runtime) return false;
                  try {
                    const pinned = await togglePinQuanta(runtime.db, id);
                    notify(pinned ? "Pinned." : "Unpinned.");
                    return true;
                  } catch (e) {
                    notifyError(e, "Could not update pin.");
                    return false;
                  }
                }}
                onCompleteTask={async (item) => {
                  if (!runtime) return false;
                  try {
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
                    return true;
                  } catch (e) {
                    notifyError(e, "Could not check off task.");
                    return false;
                  }
                }}
                onUpdateRoutes={(id, nextRoutes, inSingularity) =>
                  change(
                    (db) =>
                      updateQuantaRoutes(db, id, {
                        routes: nextRoutes,
                        inSingularity,
                      }),
                    "Moved.",
                  )
                }
                onCreateSection={(projectId, name, opts) =>
                  change(
                    (db) => createSection(db, projectId, name, opts),
                    opts?.universal
                      ? `Added universal /${name}.`
                      : `Added /${name}.`,
                  )
                }
                onRenameSection={(sectionId, name) =>
                  change((db) => renameSection(db, sectionId, name))
                }
                onDeleteSection={(sectionId) =>
                  change((db) => deleteSection(db, sectionId))
                }
                onSetDefaultSection={(projectId, name) =>
                  change((db) => setProjectDefaultSection(db, projectId, name))
                }
                onResolveBlobUri={resolveBlobUri}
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
                    void setNativeDestinations(next).catch(() => {});
                    return next;
                  });
                }}
                draft={tunnelDraft}
                onChangeDraft={setTunnelDraft}
                attachments={tunnelAttachments}
                onAttach={() => void pickFilesFor({ tunnel: true })}
                onOcr={() =>
                  setCaptureModal({ mode: "ocr", target: { tunnel: true } })
                }
                onCamera={() =>
                  setCaptureModal({ mode: "photo", target: { tunnel: true } })
                }
                onPaste={() => void pasteFor({ tunnel: true })}
                onRemoveAttachment={(idx) => {
                  const file = tunnelAttachments[idx];
                  if (file) void discardImportedFile(file).catch(() => {});
                  setTunnelAttachments((prev) =>
                    prev.filter((_, i) => i !== idx),
                  );
                }}
                sending={tunnelSending}
                onSend={handleTunnelSend}
                history={history}
                onRetry={async (t) => {
                  updateHistory((prev) =>
                    prev.map((x) =>
                      x.id === t.id ? { ...x, status: "pending" } : x,
                    ),
                  );
                  try {
                    await sendTransfer(t);
                    notify("Delivered.");
                  } catch (e) {
                    notify(errorText(e, "Retry failed."));
                  }
                }}
                onClearHistory={() => {
                  const prev = historyRef.current;
                  updateHistory(() => []);
                  void releaseFiles(prev, [], [
                    ...tunnelAttachments,
                    ...Object.values(drafts).flatMap((d) => d.attachments),
                  ]).catch(() => {});
                  notify("History cleared.");
                }}
                onOpenSettings={() => setTab("settings")}
                onSheen={() => dotsRef.current?.sweep()}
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
                remoteDevices={remoteDevices}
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
                    if (
                      summary.quantaImported > 0 ||
                      summary.projectsImported > 0
                    ) {
                      void runtime.db.sync?.push().catch(() => {});
                    }
                    notify(
                      summary.quantaImported || summary.projectsImported
                        ? `Brought over ${count(summary.projectsImported, "project", "projects")} and ${summary.quantaImported} quanta.`
                        : "Nothing new to bring over.",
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
                    void setNativeDestinations(nextDests).catch(() => {});
                    notify(`Paired with ${pairing.desktopName}.`);
                  } catch (e) {
                    notify(
                      e instanceof Error ? e.message : "Invalid pairing code.",
                    );
                  }
                }}
                onUnlinkDesktop={(serverId) => {
                  const updated = links.filter((l) => l.serverId !== serverId);
                  setLinks(updated);
                  void saveDesktops(updated);
                  const nextDests = destinationIds(updated, destinations);
                  setDestinations(nextDests);
                  void saveLocal("tunnel-destinations", nextDests);
                  void setNativeDestinations(nextDests).catch(() => {});
                  notify("Desktop unlinked.");
                }}
                onUpdateShareSettings={(next) => {
                  setShareSettingsState(next);
                  void setShareSettings(next).catch((e) =>
                    notify(errorText(e, "Could not save sharing settings.")),
                  );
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
                  backgroundColor: c.paper,
                  borderTopColor: c.hairline,
                  boxShadow: c.shadowUp,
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
                    accessibilityRole="tab"
                    accessibilityState={{ selected: active }}
                    onPress={() => {
                      // Coming back keeps your place; pressing Prism again goes home.
                      if (id === "prism" && tab === "prism") setSurface(HOME);
                      setTab(id);
                    }}
                    style={styles.tabBtn}
                  >
                    <Icon
                      size={21}
                      color={active ? c.ink : c.muted}
                      strokeWidth={active ? 2.1 : 1.8}
                    />
                    <Text
                      style={[
                        styles.tabLabel,
                        { color: active ? c.ink : c.muted },
                      ]}
                    >
                      {label}
                    </Text>
                  </Pressable>
                );
              })}
            </View>
          )}
        </View>

        {/* Obsidian-style Project Drawer with Discord-style Sections & Drag-and-Drop */}
        <MobileProjectDrawer
          visible={drawerOpen}
          side={settings.drawerSide}
          projects={projects}
          sidebarGroups={sidebarGroups}
          activeSelection={view}
          unlockedProjectIds={unlockedProjectIds}
          bottomInset={insets.bottom}
          onClose={() => setDrawerOpen(false)}
          onClosed={() => setDrawerShown(false)}
          onSelectSingularity={() => {
            setTab("prism");
            setSurface({ kind: "singularity" });
          }}
          onSelectProject={(projectId) => {
            setTab("prism");
            setSurface({ kind: "project", projectId });
          }}
          onCreateProject={(name, parentId, groupId) =>
            change(async (db) => {
              const { project } = await createProject(db, {
                name,
                parentId,
                groupId: groupId ?? null,
                defaultSectionName: settings.defaultSectionName,
              });
              setTab("prism");
              setSurface({ kind: "project", projectId: project.id });
            })
          }
          onCreateSection={(projectId, name, opts) =>
            change(
              (db) => createSection(db, projectId, name, opts),
              opts?.universal
                ? `Added universal /${name}.`
                : `Added /${name}.`,
            )
          }
          onSetProjectLock={(projectId, opts) =>
            change(
              async (db) => {
                await setProjectLock(db, projectId, opts);
                if (opts.locked) {
                  setUnlockedProjectIds((prev) => {
                    const next = new Set(prev);
                    next.delete(projectId);
                    return next;
                  });
                }
              },
              opts.locked ? "Project locked." : "Project lock removed.",
            )
          }
          onRenameProject={(projectId, name) =>
            change((db) => renameProject(db, projectId, name))
          }
          onMoveProject={(projectId, newParentId) =>
            change((db) => moveProject(db, projectId, newParentId), "Project moved.")
          }
          onArrangeProject={(opts) => change((db) => arrangeProject(db, opts))}
          onDeleteProject={(projectId) =>
            change((db) => deleteProject(db, projectId), "Project deleted.")
          }
          onCreateSidebarGroup={(name) =>
            change((db) => createSidebarGroup(db, { name }))
          }
          onRenameSidebarGroup={(groupId, name) =>
            change((db) => renameSidebarGroup(db, groupId, name))
          }
          onDeleteSidebarGroup={(groupId) =>
            change((db) => deleteSidebarGroup(db, groupId), "Section deleted.")
          }
          onReorderSidebarGroups={(ids) =>
            change((db) => reorderSidebarGroups(db, ids))
          }
        />
      </View>

      {/* Camera Capture & OCR Crop Modal (shared by Prism & Tunnel!) */}
      {captureModal && (
        <CaptureCamera
          mode={captureModal.mode}
          onClose={() => setCaptureModal(null)}
          onMessage={(msg) => notifyError(null, msg)}
          onCapture={async (uri, crop) => {
            const { target, mode } = captureModal;
            if (mode === "ocr") {
              const recognized = await recognizePhotoText(uri, crop);
              addText(target, (prev) => appendRecognizedText(prev, recognized));
              setCaptureModal(null);
              notify("Text scanned.");
              return;
            }
            const imported = await importFile(
              uri,
              `photo-${Date.now()}.jpg`,
              "image/jpeg",
            );
            addAttachments(target, [imported]);
            setCaptureModal(null);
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
                  ? keyboardInset + 16
                  : Math.max(insets.bottom, 10) + 72,
              backgroundColor: c.deep,
              borderColor: c.line,
            },
          ]}
        >
          <Text style={[styles.toastText, { color: c.ink }]}>{toast}</Text>
          {toastUndo && (
            <Pressable
              accessibilityRole="button"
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
  page: { flex: 1, overflow: "hidden" },
  topBar: {
    paddingHorizontal: 14,
    paddingVertical: 10,
    alignItems: "center",
    justifyContent: "space-between",
  },
  topRight: {
    alignItems: "center",
    gap: 8,
  },
  drawerBtn: {
    width: 44,
    height: 44,
    borderRadius: 22,
    alignItems: "center",
    justifyContent: "center",
  },
  syncNote: { minHeight: 44, justifyContent: "center", paddingHorizontal: 8 },
  syncText: { fontSize: 13, fontFamily: "DMSans_500Medium" },
  body: { flex: 1 },
  prismStage: {
    flex: 1,
    justifyContent: "space-between",
    paddingHorizontal: 14,
    paddingBottom: 24,
  },
  prismStageTyping: { paddingBottom: 12 },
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
    paddingTop: 10,
    borderTopWidth: StyleSheet.hairlineWidth,
  },
  tabBtn: { flex: 1, minHeight: 44, alignItems: "center", gap: 3 },
  tabLabel: { fontSize: 12, fontFamily: "DMSans_500Medium" },
  toast: {
    position: "absolute",
    alignSelf: "center",
    maxWidth: "88%",
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderRadius: 12,
    borderWidth: 1,
  },
  toastText: { fontSize: 13.5, fontFamily: "DMSans_500Medium", flexShrink: 1 },
  undoBtn: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  undoText: { fontSize: 12, fontFamily: "DMSans_700Bold" },
});
