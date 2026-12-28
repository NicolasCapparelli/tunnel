import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeftRight,
  PanelLeft,
  PanelRight,
  Search,
  Settings,
  Sparkles,
} from "lucide-react";
import { useAuroraController } from "@aurora/react";
import {
  arrangeProject,
  attachmentKindFromMime,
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
  makeId,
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
  uploadPendingBlobs,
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
  type ComposerSegment,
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
  exportFullQuantaBackup,
  exportProjectAsMarkdown,
  importFullQuantaBackup,
  parseFullQuantaBackup,
} from "@quanta/shared/backup";
import { validateAttachments } from "@quanta/shared";
import {
  restoreTheme,
  themeSelection,
  type ThemePreferences,
} from "@quanta/shared/theme";
import { getAppIconSrc } from "./app-icons";
import {
  bytesToBase64,
  draftBytes,
  draftsFromFiles,
  pickDraftAttachments,
  releaseDrafts,
  toTunnelAttachment,
  useSendId,
  type DraftAttachment,
} from "./attachments";
import { bridge, errorText, native, type Snapshot } from "./bridge";
import {
  clearAuthRecord,
  loadAuthRecord,
  loadQuantaSettings,
  loadUploadedBlobs,
  openDesktopQuanta,
  saveAuthRecord,
  saveQuantaSettings,
  saveUploadedBlobs,
  sha256HexBytes,
} from "./quanta-store";
import PrismComposer, { type PrismComposerProps } from "./PrismComposer";
import Prism3D, { type PrismTypingEvent } from "./Prism3D";
import ProjectDrawer from "./ProjectDrawer";
import QuantaFeedView from "./QuantaFeedView";
import CommandPalette, { type CommandPaletteCommandId } from "./CommandPalette";
import QuickCaptureOverlay from "./QuickCaptureOverlay";
import TunnelView from "./TunnelView";
import SettingsView from "./SettingsView";
import { MotionLayer } from "./Motion";
import { isDialogOpen } from "./Dialog";

type NavTab = "prism" | "tunnel" | "settings";
type PrismSurface =
  | { kind: "prism" }
  | { kind: "singularity" }
  | { kind: "project"; projectId: string; sectionId?: string };

const DRAWER_KEY = "quanta-drawer-open";
const RECENT_TARGETS_KEY = "quanta-recent-targets-v1";
const DEVICE_ID_KEY = "quanta-relay-device-id";
const RELAY_ENABLED_KEY = "quanta-relay-enabled-v1";
// Below this width the drawer lies over the page, so picking something also closes it.
const isNarrow = () => window.matchMedia("(max-width: 760px)").matches;
const NO_DRAFTS: DraftAttachment[] = [];

function getOrCreateDesktopDeviceId(): string {
  try {
    const existing = localStorage.getItem(DEVICE_ID_KEY);
    if (existing) return existing;
    const created = `mac-${makeId("dev")}`;
    localStorage.setItem(DEVICE_ID_KEY, created);
    return created;
  } catch {
    return "mac-desktop";
  }
}

function loadRecentTargetIds(): string[] {
  try {
    const raw = JSON.parse(localStorage.getItem(RECENT_TARGETS_KEY) ?? "[]");
    return Array.isArray(raw) ? raw.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}

function BrandMark({ iconId }: { iconId?: QuantaSettings["appIcon"] }) {
  return (
    <span className="brand-mark" aria-hidden="true">
      <img
        src={getAppIconSrc(iconId)}
        alt=""
        width={26}
        height={26}
        style={{ display: "block", width: 26, height: 26, objectFit: "cover" }}
      />
    </span>
  );
}

/** Keeps the per-key prism animation to itself, so typing doesn't re-render the whole app. */
function PrismStage({
  launches,
  themeKey,
  appIcon,
  defaultSection,
  composerKey,
  composer,
  recentTargets,
}: {
  launches: number;
  themeKey: string;
  appIcon?: QuantaSettings["appIcon"];
  defaultSection: string;
  composerKey: string;
  composer: PrismComposerProps;
  recentTargets: ReadonlyArray<Omit<RoutingPill, "id">>;
}) {
  const [typingEvent, setTypingEvent] = useState<PrismTypingEvent>({ seq: 0, dir: 1 });
  return (
    <div className="prism-stage">
      <div className="prism-centerpiece">
        <Prism3D
          typingEvent={typingEvent}
          launchPulse={launches}
          themeKey={themeKey}
          size={212}
          appIcon={appIcon}
        />
      </div>
      <PrismComposer
        key={composerKey}
        {...composer}
        recentTargets={recentTargets}
        onTypingPulse={(dir) => setTypingEvent((prev) => ({ seq: prev.seq + 1, dir }))}
      />
      <div className="prism-shortcuts-row">
        <span><code>@</code> project</span>
        <span><code>/</code> section ({defaultSection})</span>
        <span><code>&amp;</code> type</span>
        <span><code>&gt;</code> device</span>
        <span><code>⌘K</code> search</span>
        <span><code>⌘↵</code> send</span>
      </div>
    </div>
  );
}

export default function App() {
  const aurora = useAuroraController();
  const [tab, setTab] = useState<NavTab>("prism");
  const [surface, setSurface] = useState<PrismSurface>({ kind: "prism" });
  const [drawerOpen, setDrawerOpen] = useState(
    () => localStorage.getItem(DRAWER_KEY) !== "0" && !isNarrow(),
  );
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [unlockedProjectIds, setUnlockedProjectIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [recentTargetIds, setRecentTargetIds] = useState<string[]>(loadRecentTargetIds);
  const [relayEnabled, setRelayEnabled] = useState(
    () => localStorage.getItem(RELAY_ENABLED_KEY) !== "0",
  );
  const [remoteDevices, setRemoteDevices] = useState<RelayDeviceInfo[]>([]);
  const desktopDeviceId = useMemo(getOrCreateDesktopDeviceId, []);

  const [settings, setSettings] = useState<QuantaSettings>(() => loadQuantaSettings());
  const [themePrefs, setThemePrefs] = useState<ThemePreferences>(() => {
    try {
      return restoreTheme(
        JSON.parse(localStorage.getItem("tunnel-theme") ?? "null"),
      );
    } catch {
      return restoreTheme(null);
    }
  });

  const [snapshot, setSnapshot] = useState<Snapshot>({
    deviceName: "This Mac",
    peerName: null,
    connected: false,
    addresses: [],
    history: [],
    autoCopy: true,
    notifications: true,
    startup: false,
    approvedPaths: [],
    error: null,
  });

  const [auth, setAuth] = useState<QuantaAuthRecord | null>(null);
  const [authLoaded, setAuthLoaded] = useState(false);
  const [runtime, setRuntime] = useState<QuantaRuntime | null>(null);
  const [dbError, setDbError] = useState<string | null>(null);
  const [syncStatus, setSyncStatus] = useState("Local only");

  const [projects, setProjects] = useState<ProjectRecord[]>([]);
  const [sidebarGroups, setSidebarGroups] = useState<SidebarGroupRecord[]>([]);
  const [sections, setSections] = useState<SectionRecord[]>([]);
  const [quanta, setQuanta] = useState<QuantaRecord[]>([]);
  const [routes, setRoutes] = useState<QuantaRouteRecord[]>([]);

  // Prism, Singularity, quick-capture and every project keep their own draft while you move around.
  const draftSegments = useRef(new Map<string, ComposerSegment[]>());
  const [draftFiles, setDraftFiles] = useState<Record<string, DraftAttachment[]>>({});
  const [sentCount, setSentCount] = useState<Record<string, number>>({});
  const [submitting, setSubmitting] = useState<readonly string[]>([]);
  const sendId = useSendId();
  const [toast, setToast] = useState("");
  const [toastUndo, setToastUndo] = useState<(() => Promise<void>) | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [arrivedPulse, setArrivedPulse] = useState(false);
  const [unseenTunnel, setUnseenTunnel] = useState(false);
  const tabRef = useRef<NavTab>(tab);
  tabRef.current = tab;

  // Clear Tunnel unread dot as soon as the user views the Tunnel tab
  useEffect(() => {
    if (tab === "tunnel") setUnseenTunnel(false);
  }, [tab]);

  const notify = useCallback((msg: string, undoAction?: () => Promise<void>) => {
    setToast(msg);
    setToastUndo(() => undoAction ?? null);
    if (toastTimer.current) clearTimeout(toastTimer.current);
    toastTimer.current = setTimeout(
      () => {
        setToast("");
        setToastUndo(null);
      },
      undoAction ? 5500 : Math.min(7000, 1600 + msg.length * 45),
    );
  }, []);

  // Refresh Tunnel native snapshot & subscribe to Tauri events
  const refreshSnapshot = useCallback(() => {
    void bridge
      .snapshot()
      .then(setSnapshot)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshSnapshot();
    let live = true;
    let stop: (() => void) | undefined;
    void bridge
      .subscribe(
        refreshSnapshot,
        () => {
          setUnseenTunnel(false);
          setTab("tunnel");
        },
        () => {
          setArrivedPulse(true);
          if (tabRef.current !== "tunnel") setUnseenTunnel(true);
          setTimeout(() => setArrivedPulse(false), 1800);
        },
        () => {
          setQuickCaptureOpen(true);
        },
      )
      .then((fn) => {
        if (live) stop = fn;
        else fn();
      })
      .catch(() => {});
    return () => {
      live = false;
      stop?.();
    };
  }, [refreshSnapshot]);

  // Sync saved desktop app icon to native window & tray on startup
  useEffect(() => {
    void bridge.setAppIcon(settings.appIcon ?? "quantum").catch(() => {});
  }, [settings.appIcon]);

  // Load saved server auth from native Keychain
  useEffect(() => {
    void loadAuthRecord()
      .then((rec) => {
        setAuth(rec);
        setAuthLoaded(true);
      })
      .catch(() => setAuthLoaded(true));
  }, []);

  // Open local-first Quanta Entanglement DB (attaching personal server realtime sync when configured)
  useEffect(() => {
    if (!authLoaded) return;
    let live = true;
    let opened: QuantaRuntime | null = null;

    setDbError(null);
    void openDesktopQuanta({
      auth,
      deviceLabel: snapshot.deviceName || "Quanta Mac",
      onSaveError: (msg) => notify(msg),
    })
      .then((rt) => {
        if (!live) {
          void rt.dispose();
          return;
        }
        opened = rt;
        setDbError(null);
        setRuntime(rt);
      })
      .catch((err) => {
        if (live) {
          const msg = errorText(err, "Could not open local Quanta database.");
          setDbError(msg);
          notify(msg);
        }
      });

    return () => {
      live = false;
      setRuntime(null);
      // Nothing of one account may linger while another one opens.
      setProjects([]);
      setSidebarGroups([]);
      setSections([]);
      setQuanta([]);
      setRoutes([]);
      if (opened) void opened.dispose();
    };
  }, [authLoaded, auth?.endpoint, auth?.accountId, auth?.token]);

  // Watch live Entanglement collections + sync status
  useEffect(() => {
    if (!runtime) {
      setSyncStatus(dbError ? "DB error" : auth ? "Connecting…" : "Local only");
      return;
    }
    const sync = runtime.db.sync;
    const updateSync = (status = sync?.status) => {
      if (!sync) {
        setSyncStatus("Local only");
        return;
      }
      if (status?.problem?.kind === "offline") setSyncStatus("Offline · saved locally");
      else if (status?.problem) setSyncStatus(`Sync issue: ${status.problem.kind}`);
      else if (status?.activity === "pushing" || status?.activity === "pulling")
        setSyncStatus("Syncing…");
      else setSyncStatus("Up to date");
    };
    updateSync();
    const stopSync = sync?.onStatus(updateSync);

    const watchErr = (e: unknown) =>
      notify(errorText(e, "Could not read the local database."));
    const stopProjects = runtime.db
      .query(quantaProjects)
      .orderBy("updatedAt", { descending: true })
      .watch(setProjects, watchErr);
    const stopGroups = runtime.db
      .query(quantaSidebarGroups)
      .watch(setSidebarGroups, watchErr);
    const stopSections = runtime.db
      .query(quantaSections)
      .watch(setSections, watchErr);
    const stopQuanta = runtime.db
      .query(quantaItems)
      .orderBy("createdAt", { descending: true })
      .watch(setQuanta, watchErr);
    const stopRoutes = runtime.db
      .query(quantaRoutes)
      .watch(setRoutes, watchErr);

    return () => {
      stopSync?.();
      stopProjects();
      stopGroups();
      stopSections();
      stopQuanta();
      stopRoutes();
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

  // Personal-server Remote Relay (>Device fallback) & Capture API inbox drain
  const relayClient = useMemo(() => {
    if (!auth || !relayEnabled) return null;
    return new QuantaRelayClient(auth.endpoint, {
      accessToken: async () => auth.token,
    });
  }, [auth?.endpoint, auth?.token, relayEnabled]);

  const captureClient = useMemo(() => {
    if (!auth) return null;
    return new QuantaCaptureClient(auth.endpoint, {
      accessToken: async () => auth.token,
    });
  }, [auth?.endpoint, auth?.token]);

  useEffect(() => {
    if (!auth || !runtime) {
      setRemoteDevices([]);
      return;
    }
    let alive = true;
    const syncRemote = async () => {
      try {
        if (relayClient) {
          await relayClient.registerDevice({
            deviceId: desktopDeviceId,
            deviceName: snapshot.deviceName || "This Mac",
            approvedPaths: snapshot.approvedPaths.map((p) => p.alias),
          });
          const devs = await relayClient.listDevices();
          if (alive) {
            setRemoteDevices(devs.filter((d) => d.deviceId !== desktopDeviceId));
          }
          const inbox = await relayClient.pollInbox(
            desktopDeviceId,
            snapshot.deviceName || "This Mac",
          );
          if (inbox.length > 0 && alive) {
            const ackIds: string[] = [];
            for (const msg of inbox) {
              if (msg.text && snapshot.autoCopy) {
                await bridge.copy(msg.text).catch(() => {});
              }
              if (msg.attachments.length > 0 && runtime.blobs) {
                for (const att of msg.attachments) {
                  try {
                    const bytes = await runtime.blobs.download(att.blobId);
                    await bridge.writeQuantaCacheBlob(att.blobId, bytes);
                    if (msg.savePathAlias) {
                      await bridge.writeApprovedPathFile(
                        msg.savePathAlias,
                        att.name,
                        bytes,
                      );
                    }
                  } catch {
                    /* Best-effort attachment download. */
                  }
                }
              }
              ackIds.push(msg.id);
            }
            if (ackIds.length > 0) {
              await relayClient.ack(ackIds);
              setArrivedPulse(true);
              setTimeout(() => setArrivedPulse(false), 1800);
              notify(
                `Received ${ackIds.length} remote Tunnel message${ackIds.length > 1 ? "s" : ""} via server.`,
              );
            }
          }
        } else {
          setRemoteDevices([]);
        }
        if (captureClient) {
          const drained = await captureClient.drainCapturesIntoDb(
            runtime.db,
            settings.defaultSectionName,
          );
          if (drained.drained > 0 && alive) {
            notify(
              `Imported ${drained.drained} remote capture${drained.drained > 1 ? "s" : ""}.`,
            );
          }
        }
      } catch {
        /* Server offline; retry on next poll. */
      }
    };
    void syncRemote();
    const timer = setInterval(() => void syncRemote(), 20_000);
    return () => {
      alive = false;
      clearInterval(timer);
    };
  }, [
    auth,
    relayClient,
    captureClient,
    runtime,
    desktopDeviceId,
    snapshot.deviceName,
    snapshot.approvedPaths,
    snapshot.autoCopy,
    settings.defaultSectionName,
    notify,
  ]);

  const routingCatalog = useMemo<RoutingCatalog>(() => {
    const devices: Array<RoutingCatalog["devices"][number]> = [];
    const seenNames = new Set<string>();
    if (snapshot.peerName) {
      seenNames.add(snapshot.peerName.toLowerCase());
      devices.push({
        id: "paired-phone",
        name: snapshot.peerName,
        connected: snapshot.connected,
        approvedPaths: [],
      });
    }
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
    snapshot.peerName,
    snapshot.connected,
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
    for (const r of plan.routes) {
      if (r.projectId) newKeys.push(`proj:${r.projectId}`);
    }
    for (const d of plan.devices) {
      newKeys.push(`dev:${d.deviceId}`);
    }
    if (newKeys.length === 0) return;
    setRecentTargetIds((prev) => {
      const merged = [...newKeys, ...prev.filter((k) => !newKeys.includes(k))].slice(0, 6);
      try {
        localStorage.setItem(RECENT_TARGETS_KEY, JSON.stringify(merged));
      } catch {
        /* Ignore storage errors. */
      }
      return merged;
    });
  }, []);

  const universalSections = useMemo(() => {
    const seen = new Map<string, string>();
    for (const s of sections) {
      if (s.isUniversal) {
        const key = s.name.toLowerCase();
        if (!seen.has(key)) seen.set(key, s.name);
      }
    }
    return [...seen.values()].sort((a, b) => a.localeCompare(b));
  }, [sections]);

  // Upload attachments the server doesn't have yet: just captured, captured offline, or before sign-in.
  const quantaRef = useRef(quanta);
  quantaRef.current = quanta;
  const uploadPending = useRef<() => void>(() => {});
  useEffect(() => {
    const blobs = runtime?.blobs;
    if (!blobs || !auth) return;
    const onServer = loadUploadedBlobs(auth);
    let cancelled = false;
    let running = false;
    let again = false;
    const run = async () => {
      again = true;
      if (running) return;
      running = true;
      while (again && !cancelled) {
        again = false;
        const changed = await uploadPendingBlobs({
          attachments: quantaRef.current.flatMap((q) => q.attachments),
          blobs,
          onServer,
          readLocal: (att) => bridge.readQuantaCacheBlob(att.blobId),
          isCancelled: () => cancelled,
        });
        if (changed) saveUploadedBlobs(auth, onServer);
      }
      running = false;
    };
    const start = () => void run();
    uploadPending.current = start;
    window.addEventListener("online", start);
    window.addEventListener("focus", start);
    start();
    return () => {
      cancelled = true;
      uploadPending.current = () => {};
      window.removeEventListener("online", start);
      window.removeEventListener("focus", start);
    };
  }, [runtime, auth]);
  const blobKey = useMemo(
    () => quanta.flatMap((q) => q.attachments.map((a) => a.blobId)).join(),
    [quanta],
  );
  useEffect(() => uploadPending.current(), [blobKey]);

  const handleUpdateSettings = (next: QuantaSettings) => {
    setSettings(next);
    saveQuantaSettings(next);
  };

  const handleUpdateTheme = (next: ThemePreferences) => {
    setThemePrefs(next);
    localStorage.setItem("tunnel-theme", JSON.stringify(next));
  };

  const handleToggleRelay = (enabled: boolean) => {
    setRelayEnabled(enabled);
    localStorage.setItem(RELAY_ENABLED_KEY, enabled ? "1" : "0");
    notify(enabled ? "Remote >Device relay enabled." : "Remote >Device relay paused.");
  };

  const toggleDrawer = useCallback(() => {
    setDrawerOpen((open) => {
      localStorage.setItem(DRAWER_KEY, open ? "0" : "1");
      return !open;
    });
  }, []);

  // Global desktop keyboard shortcuts: ⌘K, ⌘\, ⌘⇧N, ⌘1/2/3, ⌘,, Esc
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (e.key === "Escape") {
        if (commandPaletteOpen) {
          e.preventDefault();
          setCommandPaletteOpen(false);
          return;
        }
        if (quickCaptureOpen) {
          e.preventDefault();
          setQuickCaptureOpen(false);
          return;
        }
      }
      if (!mod || e.altKey || isDialogOpen()) return;
      if (e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setQuickCaptureOpen((o) => !o);
        return;
      }
      if (e.shiftKey) return;
      if (e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((o) => !o);
      } else if ((e.key === "\\" || e.key === "[") && tabRef.current === "prism") {
        e.preventDefault();
        toggleDrawer();
      } else if (e.key === ",") {
        e.preventDefault();
        setTab("settings");
      } else if (e.key === "1") {
        e.preventDefault();
        setTab("prism");
      } else if (e.key === "2") {
        e.preventDefault();
        setTab("tunnel");
      } else if (e.key === "3") {
        e.preventDefault();
        setTab("settings");
      }
    };
    // A file dropped beside the composer would otherwise replace the app with that file.
    const ignoreFiles = (e: DragEvent) => {
      if (e.dataTransfer?.types.includes("Files")) e.preventDefault();
    };
    window.addEventListener("keydown", onKey);
    window.addEventListener("dragover", ignoreFiles);
    window.addEventListener("drop", ignoreFiles);
    return () => {
      window.removeEventListener("keydown", onKey);
      window.removeEventListener("dragover", ignoreFiles);
      window.removeEventListener("drop", ignoreFiles);
    };
  }, [toggleDrawer, commandPaletteOpen, quickCaptureOpen]);

  /** Runs a change to the local database; on failure says why and returns false. */
  const change = async (
    work: (db: QuantaRuntime["db"]) => Promise<unknown>,
    done?: string,
  ): Promise<boolean> => {
    if (!runtime) {
      notify("Your quanta are still loading. Try again in a moment.");
      return false;
    }
    try {
      await work(runtime.db);
      if (done) notify(done);
      return true;
    } catch (err) {
      notify(errorText(err, "That change could not be saved."));
      return false;
    }
  };

  const addDrafts = async (key: string, load: () => Promise<DraftAttachment[]>) => {
    try {
      const added = await load();
      if (!added.length) return;
      const next = [...(draftFiles[key] ?? []), ...added];
      try {
        validateAttachments(next.map((a) => ({ ...a, uri: a.uri ?? a.name })));
      } catch (err) {
        releaseDrafts(added);
        throw err;
      }
      setDraftFiles((prev) => ({ ...prev, [key]: [...(prev[key] ?? []), ...added] }));
    } catch (err) {
      notify(errorText(err, "Could not attach files."));
    }
  };

  const handleDropFilesToProject = useCallback(
    async (projectId: string, files: File[]) => {
      if (!runtime || files.length === 0) return;
      const proj = projects.find((p) => p.id === projectId);
      if (!proj) return;
      try {
        const savedAttachments: QuantaAttachment[] = [];
        for (const file of files) {
          const bytes = new Uint8Array(await file.arrayBuffer());
          const mimeType = file.type || "application/octet-stream";
          const sha256 = await sha256HexBytes(bytes);
          const blobId = `blob-${sha256.slice(0, 32)}`;
          await bridge.writeQuantaCacheBlob(blobId, bytes);
          savedAttachments.push({
            id: makeId("att"),
            blobId,
            name: file.name || `file-${Date.now()}`,
            mimeType,
            size: bytes.byteLength,
            sha256,
            kind: attachmentKindFromMime(mimeType),
          });
        }
        await createQuanta(runtime.db, {
          text: "",
          attachments: savedAttachments,
          routes: [{ projectId: proj.id, sectionName: proj.defaultSectionName }],
          inSingularity: false,
          sourceDevice: snapshot.deviceName || "Mac",
          defaultSectionName: settings.defaultSectionName,
        });
        uploadPending.current();
        notify(
          `Saved ${savedAttachments.length} file${savedAttachments.length > 1 ? "s" : ""} into ${proj.name}.`,
        );
      } catch (err) {
        notify(errorText(err, "Could not save dropped files."));
      }
    },
    [runtime, projects, snapshot.deviceName, settings.defaultSectionName, notify],
  );

  const handleSubmit = async (key: string, plan: ResolvedQuantaPlan, implied: boolean) => {
    if (!runtime) {
      notify("Your quanta are still loading. Try again in a moment.");
      return;
    }
    if (submitting.includes(key)) return;
    const files = draftFiles[key] ?? [];
    const toQuanta = plan.inSingularity || plan.routes.length > 0;
    const toDevice = plan.devices.length > 0;
    setSubmitting((prev) => [...prev, key]);
    try {
      const preparedAttachments: QuantaAttachment[] = [];
      const preparedBytes = new Map<string, Uint8Array>();
      if ((toQuanta || toDevice) && files.length > 0) {
        for (const file of files) {
          const bytes = await draftBytes(file);
          const sha256 = await sha256HexBytes(bytes);
          const blobId = `blob-${sha256.slice(0, 32)}`;
          // Saved here first; background uploader syncs to server when online.
          await bridge.writeQuantaCacheBlob(blobId, bytes);
          preparedBytes.set(blobId, bytes);
          preparedAttachments.push({
            id: makeId("att"),
            blobId,
            name: file.name,
            mimeType: file.mimeType,
            size: bytes.byteLength,
            sha256,
            kind: attachmentKindFromMime(file.mimeType),
          });
        }
      }

      if (toQuanta) {
        await createQuanta(runtime.db, {
          text: plan.cleanText,
          attachments: preparedAttachments,
          routes: plan.routes,
          inSingularity: plan.inSingularity,
          sourceDevice: snapshot.deviceName || "Mac",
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
      const saved = places.length ? `Saved to ${[...new Set(places)].join(", ")}.` : "";
      let message = implied ? "" : saved;

      if (toDevice) {
        let lanCount = 0;
        let relayCount = 0;
        try {
          for (const dev of plan.devices) {
            const isLanTarget = dev.deviceId === "paired-phone" && snapshot.connected;
            if (isLanTarget) {
              await bridge.send(
                plan.cleanText,
                sendId.idFor(plan.cleanText, files),
                await Promise.all(files.map(toTunnelAttachment)),
              );
              sendId.reset();
              lanCount++;
            } else if (relayClient) {
              // Ensure remote relay attachments exist on the server before queuing message.
              if (runtime.blobs && preparedAttachments.length > 0) {
                for (const att of preparedAttachments) {
                  const bytes = preparedBytes.get(att.blobId);
                  if (!bytes) continue;
                  try {
                    if (!(await runtime.blobs.exists(att.blobId))) {
                      await runtime.blobs.upload({
                        blobId: att.blobId,
                        bytes,
                        mimeType: att.mimeType,
                        sha256: att.sha256,
                      });
                    }
                  } catch {
                    /* Best-effort upload for relay. */
                  }
                }
              }
              const targetId = dev.deviceId.startsWith("relay:")
                ? dev.deviceId.slice(6)
                : dev.deviceId;
              await relayClient.send({
                fromDevice: snapshot.deviceName || "Mac",
                targetDeviceId: targetId,
                targetDeviceName: dev.deviceName,
                text: plan.cleanText,
                attachments: preparedAttachments,
                savePathAlias: dev.savePathAlias,
              });
              relayCount++;
            } else {
              throw new Error(
                `${dev.deviceName} is offline — connect your Quanta server for remote relay.`,
              );
            }
          }
          const deliveryParts: string[] = [];
          if (lanCount > 0) deliveryParts.push(`tunneled to ${snapshot.peerName ?? "your phone"}`);
          if (relayCount > 0) deliveryParts.push("relayed via server");
          const delivered = deliveryParts.join(" and ");
          message = saved
            ? `${saved.slice(0, -1)} and ${delivered}.`
            : `${delivered[0].toUpperCase() + delivered.slice(1)}.`;
        } catch (err) {
          if (!toQuanta) throw err;
          // Already saved: keeping the draft would only invite a duplicate.
          message = `${saved} Not delivered: ${errorText(err, "the transfer failed.")}`;
        }
      }

      recordRecentTargets(plan);
      releaseDrafts(files);
      draftSegments.current.delete(key);
      setDraftFiles((prev) => ({ ...prev, [key]: [] }));
      setSentCount((prev) => ({ ...prev, [key]: (prev[key] ?? 0) + 1 }));
      if (message) notify(message);
    } catch (err) {
      notify(errorText(err, "Could not save this quanta."));
    } finally {
      setSubmitting((prev) => prev.filter((k) => k !== key));
    }
  };

  // A sent draft remounts its composer empty; the count is part of its key.
  const composerKey = (key: string) => `${key}:${sentCount[key] ?? 0}`;
  const composerFor = (key: string): PrismComposerProps => ({
    catalog: routingCatalog,
    attachments: draftFiles[key] ?? NO_DRAFTS,
    busy: submitting.includes(key),
    initialSegments: draftSegments.current.get(key),
    onDraftChange: (segments) => {
      draftSegments.current.set(key, segments);
    },
    onPickAttachments: () => void addDrafts(key, pickDraftAttachments),
    onAddFiles: (files) => void addDrafts(key, () => draftsFromFiles(files)),
    onRemoveAttachment: (idx) => {
      releaseDrafts((draftFiles[key] ?? []).slice(idx, idx + 1));
      setDraftFiles((prev) => ({
        ...prev,
        [key]: (prev[key] ?? []).filter((_, i) => i !== idx),
      }));
    },
    onSubmit: (plan, implied) => handleSubmit(key, plan, implied),
    onNotify: notify,
  });

  const readBlob = useCallback(
    async (att: QuantaAttachment): Promise<Uint8Array | null> => {
      const cached = await bridge.readQuantaCacheBlob(att.blobId);
      if (cached || !runtime?.blobs) return cached;
      const bytes = await runtime.blobs.download(att.blobId);
      // A full disk must not stop the file from being shown.
      await bridge.writeQuantaCacheBlob(att.blobId, bytes).catch(() => {});
      return bytes;
    },
    [runtime],
  );

  const loadBlobUrl = useCallback(
    async (att: QuantaAttachment): Promise<string | null> => {
      const bytes = await readBlob(att);
      return bytes
        ? URL.createObjectURL(
            new Blob([bytes as Uint8Array<ArrayBuffer>], { type: att.mimeType }),
          )
        : null;
    },
    [readBlob],
  );

  const downloadBlob = async (att: QuantaAttachment) => {
    try {
      const bytes = await readBlob(att);
      if (!bytes) notify(`${att.name} hasn’t synced to this computer yet.`);
      else if (await bridge.saveQuantaBlobFile(att.name, bytes)) notify(`Saved ${att.name}.`);
    } catch (err) {
      notify(errorText(err, "Could not save attachment."));
    }
  };

  const copyText = async (text: string) => {
    try {
      await bridge.copy(text);
      notify("Copied.");
    } catch (err) {
      notify(errorText(err, "Could not copy."));
    }
  };

  const tunnelQuanta = async (item: QuantaRecord) => {
    try {
      const attachments = await Promise.all(
        item.attachments.map(async (att) => {
          const bytes = await readBlob(att);
          if (!bytes) throw new Error(`${att.name} hasn’t synced to this computer yet.`);
          return {
            name: att.name,
            mimeType: att.mimeType,
            size: bytes.byteLength,
            data: await bytesToBase64(bytes),
          };
        }),
      );
      await bridge.send(item.text, crypto.randomUUID(), attachments);
      notify(`Tunneled to ${snapshot.peerName ?? "your phone"}.`);
    } catch (err) {
      notify(errorText(err, "Tunnel failed."));
    }
  };

  const handleExportFullBackup = useCallback(
    async (forceZip = false) => {
      if (!runtime) return;
      try {
        const result = await exportFullQuantaBackup({
          db: runtime.db,
          settings,
          theme: themePrefs,
          tunnelPrefs: {
            deviceName: snapshot.deviceName,
            autoCopy: snapshot.autoCopy,
            notifications: snapshot.notifications,
            startup: snapshot.startup,
            approvedPaths: snapshot.approvedPaths,
          },
          forceZip,
          readBlob: async (blobId) => {
            const cached = await bridge.readQuantaCacheBlob(blobId);
            if (cached) return cached;
            if (runtime.blobs) {
              try {
                return await runtime.blobs.download(blobId);
              } catch {
                return null;
              }
            }
            return null;
          },
        });
        if (native) {
          const savedPath = await bridge.saveExportFile(result.filename, result.bytes);
          if (savedPath) {
            notify(
              `Backup saved (${result.format.toUpperCase()}, ${result.stats.blobs} blob(s)).`,
            );
          }
        } else {
          const copy = new Uint8Array(result.bytes.byteLength);
          copy.set(result.bytes);
          const blob = new Blob([copy], { type: result.mimeType });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = result.filename;
          a.click();
          URL.revokeObjectURL(url);
          notify(`Downloaded ${result.filename}.`);
        }
      } catch (err) {
        notify(errorText(err, "Backup export failed."));
      }
    },
    [runtime, settings, themePrefs, snapshot, notify],
  );

  const handleImportFullBackup = useCallback(async () => {
    if (!runtime) return;
    try {
      const bytes = await bridge.pickBackupFile();
      if (!bytes) return;
      const parsed = parseFullQuantaBackup(bytes);
      const res = await importFullQuantaBackup({
        db: runtime.db,
        parsed,
        mode: "replace",
        writeBlob: async (blobId, blobBytes) => {
          await bridge.writeQuantaCacheBlob(blobId, blobBytes);
        },
      });
      uploadPending.current();
      if (res.settings) {
        handleUpdateSettings(res.settings);
        if (res.settings.appIcon) void bridge.setAppIcon(res.settings.appIcon).catch(() => {});
      }
      if (res.theme) {
        handleUpdateTheme(res.theme);
        aurora.select(themeSelection(res.theme));
      }
      if (res.tunnelPrefs) {
        if (res.tunnelPrefs.deviceName) {
          await bridge.rename(res.tunnelPrefs.deviceName).catch(() => {});
        }
        if (res.tunnelPrefs.approvedPaths) {
          await bridge.setApprovedPaths(res.tunnelPrefs.approvedPaths).catch(() => {});
        }
      }
      notify(
        `Restored ${res.stats.projects} projects, ${res.stats.items} quanta, ${res.stats.blobs} blobs.`,
      );
    } catch (err) {
      notify(errorText(err, "Backup restore failed."));
    }
  }, [runtime, aurora, notify]);

  const handleExportProjectMarkdown = useCallback(
    async (proj: ProjectRecord) => {
      try {
        const res = await exportProjectAsMarkdown({
          projectId: proj.id,
          projects,
          sections,
          items: quanta,
          routes,
          includeSubprojects: settings.includeSubprojectQuanta,
        });
        if (native) {
          const saved = await bridge.saveExportFile(res.filename, res.bytes);
          if (saved) notify(`Exported ${res.filename}.`);
        } else {
          const copy = new Uint8Array(res.bytes.byteLength);
          copy.set(res.bytes);
          const blob = new Blob([copy], { type: res.mimeType });
          const url = URL.createObjectURL(blob);
          const a = document.createElement("a");
          a.href = url;
          a.download = res.filename;
          a.click();
          URL.revokeObjectURL(url);
          notify(`Exported ${res.filename}.`);
        }
      } catch (err) {
        notify(errorText(err, "Markdown export failed."));
      }
    },
    [projects, sections, quanta, routes, settings.includeSubprojectQuanta, notify],
  );

  const activeProject =
    surface.kind === "project"
      ? projects.find((p) => p.id === surface.projectId)
      : undefined;

  // Fall back to Prism when the open project is deleted, here or on another device. A project that
  // was only just created may not have arrived in the list yet, so it has to have been seen once.
  const seenProject = useRef<string | null>(null);
  useEffect(() => {
    if (surface.kind !== "project") return;
    if (activeProject) seenProject.current = activeProject.id;
    else if (runtime && seenProject.current === surface.projectId) setSurface({ kind: "prism" });
  }, [surface, activeProject, runtime]);

  const open = (next: PrismSurface) => {
    setTab("prism");
    setSurface(next);
    if (isNarrow()) setDrawerOpen(false);
  };
  const surfaceKey = surface.kind === "project" ? surface.projectId : surface.kind;

  const drawerEl = (
    <ProjectDrawer
      open={drawerOpen && tab === "prism"}
      side={settings.drawerSide}
      projects={projects}
      sidebarGroups={sidebarGroups}
      activeSelection={surface}
      unlockedProjectIds={unlockedProjectIds}
      onSelectSingularity={() => open({ kind: "singularity" })}
      onSelectProject={(projectId) => open({ kind: "project", projectId })}
      onCreateProject={(name, parentId, groupId) =>
        change(async (db) => {
          const { project } = await createProject(db, {
            name,
            parentId,
            groupId: groupId ?? null,
            defaultSectionName: settings.defaultSectionName,
          });
          open({ kind: "project", projectId: project.id });
        })
      }
      onCreateSection={(projectId, name, opts) =>
        change(
          (db) => createSection(db, projectId, name, opts),
          opts?.universal ? `Added universal /${name}.` : `Added /${name}.`,
        )
      }
      onSetProjectLock={(projectId, opts) =>
        change(async (db) => {
          await setProjectLock(db, projectId, opts);
          if (opts.locked) {
            setUnlockedProjectIds((prev) => {
              const next = new Set(prev);
              next.delete(projectId);
              return next;
            });
          }
        }, opts.locked ? "Project locked." : "Project lock removed.")
      }
      onDropFilesToProject={handleDropFilesToProject}
      onExportMarkdown={(proj) => void handleExportProjectMarkdown(proj)}
      onRenameProject={(projectId, name) =>
        change((db) => renameProject(db, projectId, name))
      }
      onMoveProject={(projectId, newParentId) =>
        change((db) => moveProject(db, projectId, newParentId))
      }
      onArrangeProject={(opts) => change((db) => arrangeProject(db, opts))}
      onDeleteProject={(projectId) =>
        change((db) => deleteProject(db, projectId), "Project deleted.")
      }
      onCreateSidebarGroup={(name) => change((db) => createSidebarGroup(db, { name }))}
      onRenameSidebarGroup={(groupId, name) =>
        change((db) => renameSidebarGroup(db, groupId, name))
      }
      onDeleteSidebarGroup={(groupId) =>
        change((db) => deleteSidebarGroup(db, groupId), "Section deleted.")
      }
      onReorderSidebarGroups={(orderedIds) =>
        change((db) => reorderSidebarGroups(db, orderedIds))
      }
    />
  );

  const drawerToggle = (
    <button
      type="button"
      className="topbar-icon-btn"
      title="Toggle projects drawer"
      aria-label="Toggle projects drawer"
      aria-expanded={drawerOpen}
      aria-keyshortcuts="Meta+\\"
      onClick={toggleDrawer}
    >
      {settings.drawerSide === "left" ? <PanelLeft size={18} /> : <PanelRight size={18} />}
    </button>
  );
  const syncProblem = /^(Offline|Sync issue|DB error)/.test(syncStatus);

  return (
    <div className={"quanta-shell" + (arrivedPulse ? " arrived-pulse" : "")}>
      <header className="quanta-topbar">
        <div className="topbar-left">
          {settings.drawerSide === "left" && tab === "prism" && drawerToggle}
          <button
            type="button"
            className="brand-home-btn"
            title="New quanta"
            onClick={() => {
              setTab("prism");
              setSurface({ kind: "prism" });
            }}
          >
            <BrandMark iconId={settings.appIcon} />
            <span className="brand-title">Quanta</span>
          </button>
        </div>

        <nav className="topbar-nav" aria-label="Primary navigation">
          <button
            type="button"
            className={"nav-pill" + (tab === "prism" ? " active" : "")}
            onClick={() => {
              // Coming back from another tab returns to where you were; a second click goes home.
              if (tab === "prism") setSurface({ kind: "prism" });
              else setTab("prism");
            }}
          >
            <Sparkles size={15} />
            <span>Prism</span>
          </button>
          <button
            type="button"
            className={"nav-pill" + (tab === "tunnel" ? " active" : "")}
            onClick={() => {
              setUnseenTunnel(false);
              setTab("tunnel");
            }}
          >
            <ArrowLeftRight size={15} />
            <span>Tunnel</span>
            {unseenTunnel && <span className="nav-dot online" />}
          </button>
          <button
            type="button"
            className={"nav-pill" + (tab === "settings" ? " active" : "")}
            onClick={() => setTab("settings")}
          >
            <Settings size={15} />
            <span>Settings</span>
          </button>
        </nav>

        <div className="topbar-right">
          <button
            type="button"
            className="topbar-search-btn"
            title="Universal search & commands (⌘K)"
            aria-label="Universal search and commands"
            onClick={() => setCommandPaletteOpen(true)}
          >
            <Search size={13} />
            <kbd>⌘K</kbd>
          </button>
          <span
            className={
              "sync-indicator" +
              (syncProblem ? " problem" : "") +
              (syncStatus === "Up to date" || syncStatus === "Syncing…" ? " online" : "")
            }
            title={`Sync: ${syncStatus}`}
            role="status"
          >
            <span className="sync-dot" aria-hidden="true" />
            <span className={syncProblem ? undefined : "visually-hidden"}>{syncStatus}</span>
          </span>
          {settings.drawerSide === "right" && tab === "prism" && drawerToggle}
        </div>
      </header>

      <div className="quanta-body">
        {settings.drawerSide === "left" && drawerEl}
        {drawerOpen && tab === "prism" && (
          <div className="drawer-scrim" onClick={() => setDrawerOpen(false)} />
        )}

        <main className="quanta-main">
          {tab === "prism" && surface.kind === "prism" && (
            <PrismStage
              launches={sentCount.prism ?? 0}
              themeKey={`${themePrefs.themeId}-${themePrefs.appearance}`}
              appIcon={settings.appIcon}
              defaultSection={settings.defaultSectionName}
              composerKey={composerKey("prism")}
              composer={composerFor("prism")}
              recentTargets={recentTargetPills}
            />
          )}

          {tab === "prism" &&
            (surface.kind === "singularity" ||
              (surface.kind === "project" && activeProject)) && (
              <QuantaFeedView
                key={surfaceKey}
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
                canUseBiometric={native}
                allProjects={projects}
                allSections={sections}
                allQuanta={quanta}
                allRoutes={routes}
                includeSubprojects={settings.includeSubprojectQuanta}
                canTunnel={snapshot.connected}
                composerKey={composerKey(surfaceKey)}
                composer={composerFor(surfaceKey)}
                onOpenProject={(projectId, sectionId) =>
                  open({ kind: "project", projectId, sectionId })
                }
                onUnlockProject={(projectId) => {
                  setUnlockedProjectIds((prev) => new Set(prev).add(projectId));
                }}
                onLockProjectNow={(projectId) => {
                  setUnlockedProjectIds((prev) => {
                    const next = new Set(prev);
                    next.delete(projectId);
                    return next;
                  });
                }}
                onBiometricUnlock={async () =>
                  bridge.authenticateBiometric(
                    `Unlock "${activeProject?.name ?? "project"}" in Quanta`,
                  )
                }
                onEditQuanta={(id, text) => change((db) => editQuanta(db, id, text))}
                onDeleteQuanta={(id) => change((db) => deleteQuanta(db, id), "Quanta deleted.")}
                onTogglePin={(id) =>
                  change(async (db) => {
                    const pinned = await togglePinQuanta(db, id);
                    notify(pinned ? "Pinned to top." : "Unpinned.");
                  })
                }
                onCompleteTask={(item) =>
                  change(async (db) => {
                    const prev = await completeTaskQuanta(db, item.id);
                    notify("Task checked off.", async () => {
                      await restoreTaskQuanta(
                        db,
                        item.id,
                        prev.previousRoutes,
                        prev.previousInSingularity,
                      );
                      notify("Task restored.");
                    });
                  })
                }
                onUpdateRoutes={(quantaId, nextRoutes, inSingularity) =>
                  change(
                    (db) =>
                      updateQuantaRoutes(db, quantaId, { routes: nextRoutes, inSingularity }),
                    "Quanta moved.",
                  )
                }
                onSendViaTunnel={(item) => void tunnelQuanta(item)}
                onCopyText={(text) => void copyText(text)}
                onCreateSection={(projectId, name, opts) =>
                  change(
                    (db) => createSection(db, projectId, name, opts),
                    opts?.universal ? `Added universal /${name}.` : `Added /${name}.`,
                  )
                }
                onRenameSection={(sectionId, name) =>
                  change((db) => renameSection(db, sectionId, name))
                }
                onDeleteSection={(sectionId) =>
                  change((db) => deleteSection(db, sectionId), "Section removed.")
                }
                onSetDefaultSection={(projectId, sectionName) =>
                  change((db) => setProjectDefaultSection(db, projectId, sectionName))
                }
                onLoadBlobUrl={loadBlobUrl}
                onDownloadBlob={(att) => void downloadBlob(att)}
                onExportMarkdown={(proj) => void handleExportProjectMarkdown(proj)}
                onBackToPrism={() => setSurface({ kind: "prism" })}
              />
            )}

          {tab === "tunnel" && (
            <TunnelView
              snapshot={snapshot}
              appIcon={settings.appIcon}
              onCopyText={(text) => void copyText(text)}
              onNotify={notify}
              onOpenSettings={() => setTab("settings")}
            />
          )}

          {tab === "settings" && (
            <SettingsView
              snapshot={snapshot}
              auth={auth}
              syncStatus={syncStatus}
              settings={settings}
              themePrefs={themePrefs}
              projectsCount={projects.length}
              quantaCount={quanta.length}
              universalSections={universalSections}
              relayEnabled={relayEnabled}
              remoteDevices={remoteDevices}
              onToggleRelay={handleToggleRelay}
              onUpdateSettings={handleUpdateSettings}
              onUpdateTheme={handleUpdateTheme}
              onConnected={async (record) => {
                await saveAuthRecord(record);
                setAuth(record);
              }}
              onDisconnect={async () => {
                await clearAuthRecord();
                setAuth(null);
                notify("Disconnected from server (local data kept).");
              }}
              onSyncNow={async () => {
                if (!runtime?.db.sync) {
                  notify("Not connected to a server yet.");
                  return;
                }
                await runtime.db.sync.push();
                await runtime.db.sync.pull();
                notify("Synced.");
              }}
              onExportBackup={handleExportFullBackup}
              onImportBackup={handleImportFullBackup}
              onNotify={notify}
            />
          )}
        </main>

        {settings.drawerSide === "right" && drawerEl}
      </div>

      {/* Global Command Palette & Universal Search (⌘K) */}
      <CommandPalette
        open={commandPaletteOpen}
        onClose={() => setCommandPaletteOpen(false)}
        projects={projects}
        sections={sections}
        quanta={quanta}
        routes={routes}
        unlockedProjectIds={unlockedProjectIds}
        onSelectProject={(projectId, sectionId) => {
          open({ kind: "project", projectId, sectionId });
          setCommandPaletteOpen(false);
        }}
        onSelectSingularity={() => {
          open({ kind: "singularity" });
          setCommandPaletteOpen(false);
        }}
        onSelectQuanta={(item) => {
          const r = routes.find((rt) => rt.quantaId === item.id);
          if (r) {
            open({
              kind: "project",
              projectId: r.projectId,
              sectionId: r.sectionId,
            });
          } else {
            open({ kind: "singularity" });
          }
          setCommandPaletteOpen(false);
        }}
        onRunCommand={(cmd: CommandPaletteCommandId | string) => {
          setCommandPaletteOpen(false);
          if (cmd === "capture-prism") {
            open({ kind: "prism" });
          } else if (cmd === "open-singularity") {
            open({ kind: "singularity" });
          } else if (cmd === "open-tunnel") {
            setTab("tunnel");
          } else if (cmd === "open-settings") {
            setTab("settings");
          } else if (cmd === "toggle-drawer") {
            toggleDrawer();
          } else if (cmd === "export-backup") {
            void handleExportFullBackup(false);
          } else if (cmd === "new-project") {
            setTab("prism");
            setDrawerOpen(true);
            setQuickCaptureOpen(true);
          }
        }}
      />

      {/* Global Quick-Capture Floating Overlay */}
      <QuickCaptureOverlay
        open={quickCaptureOpen}
        onClose={() => setQuickCaptureOpen(false)}
        catalog={routingCatalog}
        attachments={draftFiles.quick ?? NO_DRAFTS}
        busy={submitting.includes("quick")}
        onPickAttachments={() => void addDrafts("quick", pickDraftAttachments)}
        onPasteImage={(file) => void addDrafts("quick", () => draftsFromFiles([file]))}
        onRemoveAttachment={(idx) => {
          releaseDrafts((draftFiles.quick ?? []).slice(idx, idx + 1));
          setDraftFiles((prev) => ({
            ...prev,
            quick: (prev.quick ?? []).filter((_, i) => i !== idx),
          }));
        }}
        onSubmit={(plan) => handleSubmit("quick", plan, false)}
        onOpenFullApp={() => {
          setQuickCaptureOpen(false);
          setTab("prism");
          setSurface({ kind: "prism" });
        }}
      />

      <MotionLayer visible={Boolean(toast)}>
        <div className="quanta-toast" role="status">
          <span>{toast}</span>
          {toastUndo && (
            <button
              type="button"
              className="toast-undo-btn"
              onClick={() => {
                const fn = toastUndo;
                setToast("");
                setToastUndo(null);
                void fn();
              }}
            >
              Undo
            </button>
          )}
        </div>
      </MotionLayer>
    </div>
  );
}
