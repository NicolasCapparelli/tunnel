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
import {
  restoreTheme,
  themeSelection,
  type ThemePreferences,
} from "@quanta/shared/theme";
import { getAppIconSrc } from "./app-icons";
import { bridge, native, type Snapshot } from "./bridge";
import {
  clearAuthRecord,
  loadAuthRecord,
  loadQuantaSettings,
  openDesktopQuanta,
  saveAuthRecord,
  saveQuantaSettings,
  sha256HexBytes,
} from "./quanta-store";
import PrismComposer, { type DraftAttachment } from "./PrismComposer";
import Prism3D, { type PrismTypingEvent } from "./Prism3D";
import ProjectDrawer from "./ProjectDrawer";
import QuantaFeedView from "./QuantaFeedView";
import MarkdownContent from "./MarkdownContent";
import CommandPalette, { type CommandPaletteCommandId } from "./CommandPalette";
import QuickCaptureOverlay from "./QuickCaptureOverlay";
import TunnelView from "./TunnelView";
import SettingsView from "./SettingsView";
import { MotionLayer } from "./Motion";

type NavTab = "prism" | "tunnel" | "settings";
type PrismSurface =
  | { kind: "prism" }
  | { kind: "singularity" }
  | { kind: "project"; projectId: string; sectionId?: string };

const RECENT_TARGETS_KEY = "quanta-recent-targets-v1";
const DEVICE_ID_KEY = "quanta-relay-device-id";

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

export default function App() {
  const aurora = useAuroraController();
  const [tab, setTab] = useState<NavTab>("prism");
  const [surface, setSurface] = useState<PrismSurface>({ kind: "prism" });
  const [drawerOpen, setDrawerOpen] = useState(true);
  const [commandPaletteOpen, setCommandPaletteOpen] = useState(false);
  const [quickCaptureOpen, setQuickCaptureOpen] = useState(false);
  const [unlockedProjectIds, setUnlockedProjectIds] = useState<Set<string>>(
    () => new Set(),
  );
  const [recentTargetIds, setRecentTargetIds] = useState<string[]>(
    loadRecentTargetIds,
  );
  const [remoteDevices, setRemoteDevices] = useState<RelayDeviceInfo[]>([]);
  const desktopDeviceId = useMemo(getOrCreateDesktopDeviceId, []);
  const [settings, setSettings] = useState<QuantaSettings>(() =>
    loadQuantaSettings(),
  );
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

  const [draftAttachments, setDraftAttachments] = useState<DraftAttachment[]>([]);
  const [prismDraftSegments, setPrismDraftSegments] = useState<ComposerSegment[]>([]);
  const [submitting, setSubmitting] = useState(false);
  const [toast, setToast] = useState("");
  const [toastUndo, setToastUndo] = useState<(() => Promise<void>) | null>(null);
  const toastTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [arrivedPulse, setArrivedPulse] = useState(false);
  const [unseenTunnel, setUnseenTunnel] = useState(false);
  const [typingEvent, setTypingEvent] = useState<PrismTypingEvent>({
    seq: 0,
    dir: 1,
  });
  const [launchPulse, setLaunchPulse] = useState(0);
  const tabRef = useRef<NavTab>(tab);
  tabRef.current = tab;

  // Clear Tunnel unread dot as soon as the user views the Tunnel tab
  useEffect(() => {
    if (tab === "tunnel") setUnseenTunnel(false);
  }, [tab]);

  const notify = useCallback(
    (msg: string, undoAction?: () => Promise<void>) => {
      setToast(msg);
      setToastUndo(() => undoAction ?? null);
      if (toastTimer.current) clearTimeout(toastTimer.current);
      toastTimer.current = setTimeout(() => {
        setToast("");
        setToastUndo(null);
      }, undoAction ? 5000 : 2200);
    },
    [],
  );

  // Global desktop keyboard shortcuts: ⌘K, ⌘\, ⌘1/2/3, Esc
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const mod = e.metaKey || e.ctrlKey;
      if (mod && e.key.toLowerCase() === "k") {
        e.preventDefault();
        setCommandPaletteOpen((o) => !o);
        return;
      }
      if (mod && (e.key === "\\" || e.key === "[")) {
        e.preventDefault();
        setDrawerOpen((o) => !o);
        return;
      }
      if (mod && e.shiftKey && e.key.toLowerCase() === "n") {
        e.preventDefault();
        setQuickCaptureOpen((o) => !o);
        return;
      }
      if (mod && !e.shiftKey && !e.altKey) {
        if (e.key === "1") {
          e.preventDefault();
          setTab("prism");
          return;
        }
        if (e.key === "2") {
          e.preventDefault();
          setTab("tunnel");
          return;
        }
        if (e.key === "3") {
          e.preventDefault();
          setTab("settings");
          return;
        }
      }
      if (e.key === "Escape") {
        if (commandPaletteOpen) {
          setCommandPaletteOpen(false);
        } else if (quickCaptureOpen) {
          setQuickCaptureOpen(false);
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [commandPaletteOpen, quickCaptureOpen]);

  // Refresh Tunnel native snapshot & subscribe to Tauri events
  const refreshSnapshot = useCallback(() => {
    void bridge
      .snapshot()
      .then(setSnapshot)
      .catch(() => {});
  }, []);

  useEffect(() => {
    refreshSnapshot();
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
        stop = fn;
      });
    return () => stop?.();
  }, [refreshSnapshot]);

  // Sync saved desktop app icon to native window & tray on startup
  useEffect(() => {
    void bridge.setAppIcon(settings.appIcon ?? "quantum");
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
          const msg =
            err instanceof Error
              ? err.message
              : "Could not open local Quanta database.";
          setDbError(msg);
          notify(msg);
        }
      });

    return () => {
      live = false;
      setRuntime(null);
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
      notify(e instanceof Error ? e.message : String(e));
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
          deviceId: desktopDeviceId,
          deviceName: snapshot.deviceName || "This Mac",
          approvedPaths: snapshot.approvedPaths.map((p) => p.alias),
        });
        const devs = await relayClient.listDevices();
        if (alive) {
          setRemoteDevices(
            devs.filter((d) => d.deviceId !== desktopDeviceId),
          );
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
        const drained = await captureClient.drainCapturesIntoDb(
          runtime.db,
          settings.defaultSectionName,
        );
        if (drained.drained > 0 && alive) {
          notify(
            `Imported ${drained.drained} remote capture${drained.drained > 1 ? "s" : ""}.`,
          );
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
        // Merge remote approvedPaths onto LAN device entry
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

  const singularityCount = useMemo(
    () => quanta.filter((q) => q.inSingularity).length,
    [quanta],
  );

  const projectCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const r of routes) {
      counts.set(r.projectId, (counts.get(r.projectId) ?? 0) + 1);
    }
    return counts;
  }, [routes]);

  const handleUpdateSettings = (next: QuantaSettings) => {
    setSettings(next);
    saveQuantaSettings(next);
  };

  const handleUpdateTheme = (next: ThemePreferences) => {
    setThemePrefs(next);
    localStorage.setItem("tunnel-theme", JSON.stringify(next));
  };

  const handlePickPrismAttachments = async () => {
    try {
      const picked = await bridge.pickAttachments();
      const withPrev = await Promise.all(
        picked.map(async (a) => {
          if (a.mimeType.startsWith("image/") && a.uri) {
            try {
              return { ...a, preview: await bridge.previewDraft(a.uri) };
            } catch {
              return a;
            }
          }
          return a;
        }),
      );
      setDraftAttachments((prev) => [...prev, ...withPrev]);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not attach files.");
    }
  };

  const handleDropFiles = useCallback(
    async (files: File[]) => {
      const next: DraftAttachment[] = [];
      for (const file of files) {
        try {
          const buf = await file.arrayBuffer();
          const rawBytes = new Uint8Array(buf);
          const mimeType = file.type || "application/octet-stream";
          let preview: string | undefined;
          if (mimeType.startsWith("image/")) {
            preview = await new Promise<string | undefined>((resolve) => {
              const reader = new FileReader();
              reader.onload = () =>
                resolve(typeof reader.result === "string" ? reader.result : undefined);
              reader.onerror = () => resolve(undefined);
              reader.readAsDataURL(file);
            });
          }
          next.push({
            name: file.name || `pasted-${Date.now()}.png`,
            mimeType,
            size: rawBytes.byteLength,
            rawBytes,
            preview,
          });
        } catch {
          /* Skip unreadable file. */
        }
      }
      if (next.length > 0) {
        setDraftAttachments((prev) => [...prev, ...next]);
        notify(
          `Attached ${next.length} file${next.length > 1 ? "s" : ""} to Prism.`,
        );
      }
    },
    [notify],
  );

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
          if (runtime.blobs) {
            try {
              if (!(await runtime.blobs.exists(blobId))) {
                await runtime.blobs.upload({ blobId, bytes, mimeType, sha256 });
              }
            } catch {
              /* Local cache keeps blob. */
            }
          }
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
        notify(
          `Saved ${savedAttachments.length} file${savedAttachments.length > 1 ? "s" : ""} into ${proj.name}.`,
        );
      } catch (err) {
        notify(err instanceof Error ? err.message : "Could not save dropped files.");
      }
    },
    [runtime, projects, snapshot.deviceName, settings.defaultSectionName, notify],
  );

  const handlePrismSubmit = async (plan: ResolvedQuantaPlan) => {
    if (!runtime) {
      notify("Database is still loading.");
      return;
    }
    setSubmitting(true);
    try {
      const needsDbSave = plan.inSingularity || plan.routes.length > 0;
      const needsDevice = plan.devices.length > 0;

      // Prepare & cache/upload attachment blobs when saving to DB or remote relaying
      const savedAttachments: QuantaAttachment[] = [];
      if ((needsDbSave || needsDevice) && draftAttachments.length > 0) {
        for (const att of draftAttachments) {
          const bytes = att.rawBytes
            ? att.rawBytes
            : att.uri
              ? await bridge.readDraftBytes(att.uri)
              : null;
          if (!bytes) continue;
          const sha256 = await sha256HexBytes(bytes);
          const blobId = `blob-${sha256.slice(0, 32)}`;
          await bridge.writeQuantaCacheBlob(blobId, bytes);
          if (runtime.blobs) {
            try {
              const exists = await runtime.blobs.exists(blobId);
              if (!exists) {
                await runtime.blobs.upload({
                  blobId,
                  bytes,
                  mimeType: att.mimeType,
                  sha256,
                });
              }
            } catch {
              /* Local cache retains blob; sync error does not lose capture. */
            }
          }
          savedAttachments.push({
            id: makeId("att"),
            blobId,
            name: att.name,
            mimeType: att.mimeType,
            size: bytes.byteLength,
            sha256,
            kind: attachmentKindFromMime(att.mimeType),
          });
        }
      }

      if (needsDbSave) {
        await createQuanta(runtime.db, {
          text: plan.cleanText,
          attachments: savedAttachments,
          routes: plan.routes,
          inSingularity: plan.inSingularity,
          sourceDevice: snapshot.deviceName || "Mac",
          defaultSectionName: settings.defaultSectionName,
          kind: plan.kind,
          pinned: plan.pinned,
          expiresAt: plan.expiresAt,
        });
      }

      let relayedCount = 0;
      let lanCount = 0;
      if (needsDevice) {
        for (const dev of plan.devices) {
          const isLanTarget =
            dev.deviceId === "paired-phone" &&
            snapshot.connected &&
            draftAttachments.every((a) => Boolean(a.uri));
          if (isLanTarget) {
            await bridge.send(
              plan.cleanText,
              crypto.randomUUID(),
              draftAttachments.map(({ preview: _p, rawBytes: _r, ...rest }) => rest),
            );
            lanCount++;
          } else if (relayClient) {
            const targetId = dev.deviceId.startsWith("relay:")
              ? dev.deviceId.slice(6)
              : dev.deviceId;
            await relayClient.send({
              fromDevice: snapshot.deviceName || "Mac",
              targetDeviceId: targetId,
              targetDeviceName: dev.deviceName,
              text: plan.cleanText,
              attachments: savedAttachments,
              savePathAlias: dev.savePathAlias,
            });
            relayedCount++;
          } else {
            throw new Error(
              `${dev.deviceName} is offline — connect your Quanta server for remote relay.`,
            );
          }
        }
      }

      recordRecentTargets(plan);
      setDraftAttachments([]);
      setPrismDraftSegments([]);
      setLaunchPulse((p) => p + 1);
      const summaryParts: string[] = [];
      if (plan.routes.length > 0) summaryParts.push(`${plan.routes.length} project${plan.routes.length > 1 ? "s" : ""}`);
      if (plan.inSingularity) summaryParts.push("Singularity");
      if (lanCount > 0) summaryParts.push("Tunnel");
      if (relayedCount > 0) summaryParts.push("Remote relay");
      notify(`Routed to ${summaryParts.join(" + ")}.`);
    } catch (err) {
      notify(err instanceof Error ? err.message : "Could not save Quanta.");
    } finally {
      setSubmitting(false);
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
          const savedPath = await bridge.saveExportFile(
            result.filename,
            result.bytes,
          );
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
        notify(err instanceof Error ? err.message : "Backup export failed.");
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
        writeBlob: async (blobId, blobBytes, meta) => {
          await bridge.writeQuantaCacheBlob(blobId, blobBytes);
          if (runtime.blobs) {
            try {
              if (!(await runtime.blobs.exists(blobId))) {
                await runtime.blobs.upload({
                  blobId,
                  bytes: blobBytes,
                  mimeType: meta.mimeType,
                  sha256: meta.sha256,
                });
              }
            } catch {
              /* Local cache stores blob. */
            }
          }
        },
      });
      if (res.settings) {
        handleUpdateSettings(res.settings);
        if (res.settings.appIcon) void bridge.setAppIcon(res.settings.appIcon);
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
      notify(err instanceof Error ? err.message : "Backup restore failed.");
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
        notify(err instanceof Error ? err.message : "Markdown export failed.");
      }
    },
    [projects, sections, quanta, routes, settings.includeSubprojectQuanta, notify],
  );

  const loadBlobUrl = useCallback(
    async (att: QuantaAttachment): Promise<string | null> => {
      try {
        let bytes = await bridge.readQuantaCacheBlob(att.blobId);
        if (!bytes && runtime?.blobs) {
          bytes = await runtime.blobs.download(att.blobId);
          await bridge.writeQuantaCacheBlob(att.blobId, bytes);
        }
        if (!bytes) return null;
        const copy = new Uint8Array(bytes.byteLength);
        copy.set(bytes);
        const blob = new Blob([copy], { type: att.mimeType });
        return URL.createObjectURL(blob);
      } catch {
        return null;
      }
    },
    [runtime],
  );

  const downloadBlob = useCallback(
    async (att: QuantaAttachment) => {
      try {
        let bytes = await bridge.readQuantaCacheBlob(att.blobId);
        if (!bytes && runtime?.blobs) {
          bytes = await runtime.blobs.download(att.blobId);
          await bridge.writeQuantaCacheBlob(att.blobId, bytes);
        }
        if (!bytes) {
          notify("Attachment is not synced locally yet.");
          return;
        }
        await bridge.saveQuantaBlobFile(att.name, bytes);
        notify(`Saved ${att.name}.`);
      } catch (err) {
        notify(err instanceof Error ? err.message : "Could not save attachment.");
      }
    },
    [runtime, notify],
  );

  const activeProject =
    surface.kind === "project"
      ? projects.find((p) => p.id === surface.projectId)
      : undefined;

  // If the currently open project was deleted, fall back to Prism
  useEffect(() => {
    if (surface.kind === "project" && !activeProject && projects.length > 0) {
      setSurface({ kind: "prism" });
    }
  }, [surface, activeProject, projects.length]);

  const drawerEl = (
    <ProjectDrawer
      open={drawerOpen && tab === "prism"}
      side={settings.drawerSide}
      projects={projects}
      sidebarGroups={sidebarGroups}
      activeSelection={surface}
      unlockedProjectIds={unlockedProjectIds}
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
          opts?.universal
            ? `Added universal section /${name}.`
            : `Added /${name}.`,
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
      onDropFilesToProject={handleDropFilesToProject}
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
        } catch (err) {
          notify(err instanceof Error ? err.message : "Could not move project.");
        }
      }}
      onArrangeProject={async (opts) => {
        if (!runtime) return;
        try {
          await arrangeProject(runtime.db, opts);
        } catch (err) {
          notify(err instanceof Error ? err.message : "Could not rearrange project.");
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
      onReorderSidebarGroups={async (orderedIds) => {
        if (!runtime) return;
        await reorderSidebarGroups(runtime.db, orderedIds);
      }}
    />
  );

  return (
    <div className={"quanta-shell" + (arrivedPulse ? " arrived-pulse" : "")}>
      <header className="quanta-topbar">
        <div className="topbar-left">
          {settings.drawerSide === "left" && tab === "prism" && (
            <button
              type="button"
              className="topbar-icon-btn"
              title="Toggle projects drawer"
              onClick={() => setDrawerOpen((o) => !o)}
            >
              <PanelLeft size={18} />
            </button>
          )}
          <button
            type="button"
            className="brand-home-btn"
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
              setTab("prism");
              setSurface({ kind: "prism" });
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
            onClick={() => setCommandPaletteOpen(true)}
          >
            <Search size={13} />
            <kbd>⌘K</kbd>
          </button>
          <span className="sync-pill" title="Quanta sync status">
            {syncStatus}
          </span>
          {settings.drawerSide === "right" && tab === "prism" && (
            <button
              type="button"
              className="topbar-icon-btn"
              title="Toggle projects drawer"
              onClick={() => setDrawerOpen((o) => !o)}
            >
              <PanelRight size={18} />
            </button>
          )}
        </div>
      </header>

      <div className="quanta-body">
        {settings.drawerSide === "left" && drawerEl}

        <main className="quanta-main">
          {tab === "prism" && surface.kind === "prism" && (
            <div className="prism-stage">
              <div className="prism-centerpiece">
                <Prism3D
                  typingEvent={typingEvent}
                  launchPulse={launchPulse}
                  themeKey={`${themePrefs.themeId}-${themePrefs.appearance}`}
                  size={212}
                />
              </div>
              <PrismComposer
                catalog={routingCatalog}
                attachments={draftAttachments}
                busy={submitting}
                initialSegments={prismDraftSegments}
                recentTargets={recentTargetPills}
                onDraftChange={setPrismDraftSegments}
                onTypingPulse={(dir) =>
                  setTypingEvent((prev) => ({ seq: prev.seq + 1, dir }))
                }
                onPickAttachments={() => void handlePickPrismAttachments()}
                onDropFiles={(files) => void handleDropFiles(files)}
                onPaste={() => {}}
                onRemoveAttachment={(idx) =>
                  setDraftAttachments((prev) => prev.filter((_, i) => i !== idx))
                }
                onSubmit={handlePrismSubmit}
              />
              <div className="prism-shortcuts-row">
                <span><code>@</code> project</span>
                <span><code>/</code> section ({settings.defaultSectionName})</span>
                <span><code>&amp;</code> type (task/temp)</span>
                <span><code>&gt;</code> device</span>
                <span><code>⌘K</code> search</span>
                <span><code>⌘↵</code> send</span>
              </div>
            </div>
          )}

          {tab === "prism" &&
            (surface.kind === "singularity" ||
              (surface.kind === "project" && activeProject)) && (
              <QuantaFeedView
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
                routingCatalog={routingCatalog}
                draftAttachments={draftAttachments}
                submitting={submitting}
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
                onNavigateToRoute={(projectId, sectionId) => {
                  setTab("prism");
                  setSurface({ kind: "project", projectId, sectionId });
                }}
                onPickAttachments={() => void handlePickPrismAttachments()}
                onDropFiles={(files) => void handleDropFiles(files)}
                onRemoveAttachment={(idx) =>
                  setDraftAttachments((prev) => prev.filter((_, i) => i !== idx))
                }
                onSubmitPrism={handlePrismSubmit}
                onEditQuanta={async (id, text) => {
                  if (!runtime) return;
                  await editQuanta(runtime.db, id, text);
                  notify("Quanta updated.");
                }}
                onDeleteQuanta={async (id) => {
                  if (!runtime) return;
                  await deleteQuanta(runtime.db, id);
                  notify("Quanta deleted.");
                }}
                onTogglePin={async (id) => {
                  if (!runtime) return;
                  const pinned = await togglePinQuanta(runtime.db, id);
                  notify(pinned ? "Pinned to top." : "Unpinned.");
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
                  notify("Quanta routes updated.");
                }}
                onSendViaTunnel={async (item) => {
                  try {
                    await bridge.send(item.text, crypto.randomUUID(), []);
                    notify(`Tunneled to ${snapshot.peerName ?? "Phone"}.`);
                  } catch (err) {
                    notify(err instanceof Error ? err.message : "Tunnel failed.");
                  }
                }}
                onCopyText={async (text) => {
                  await bridge.copy(text);
                  notify("Copied.");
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
                onRenameSection={async (sectionId, name) => {
                  if (!runtime) return;
                  await renameSection(runtime.db, sectionId, name);
                  notify("Section renamed.");
                }}
                onDeleteSection={async (sectionId) => {
                  if (!runtime) return;
                  try {
                    await deleteSection(runtime.db, sectionId);
                    notify("Section removed.");
                  } catch (err) {
                    notify(err instanceof Error ? err.message : "Cannot remove section.");
                  }
                }}
                onSetDefaultSection={async (projectId, sectionName) => {
                  if (!runtime) return;
                  await setProjectDefaultSection(runtime.db, projectId, sectionName);
                  notify(`Default section set to /${sectionName}.`);
                }}
                onLoadBlobUrl={loadBlobUrl}
                onDownloadBlob={downloadBlob}
                onExportMarkdown={handleExportProjectMarkdown}
                renderText={(item, truncated) => (
                  <MarkdownContent
                    text={item.text}
                    maxLength={truncated ? 420 : undefined}
                    onToggleCheckbox={async (nextText) => {
                      if (!runtime) return;
                      await editQuanta(runtime.db, item.id, nextText);
                    }}
                    onCopyCode={async (code) => {
                      await bridge.copy(code);
                      notify("Code copied.");
                    }}
                  />
                )}
                onBackToPrism={() => setSurface({ kind: "prism" })}
              />
            )}

          {tab === "tunnel" && (
            <TunnelView
              snapshot={snapshot}
              appIcon={settings.appIcon}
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
                if (!runtime?.db.sync) return;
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
          setTab("prism");
          setSurface({ kind: "project", projectId, sectionId });
          setCommandPaletteOpen(false);
        }}
        onSelectSingularity={() => {
          setTab("prism");
          setSurface({ kind: "singularity" });
          setCommandPaletteOpen(false);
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
          setCommandPaletteOpen(false);
        }}
        onRunCommand={(cmd: CommandPaletteCommandId | string) => {
          setCommandPaletteOpen(false);
          if (cmd === "capture-prism") {
            setTab("prism");
            setSurface({ kind: "prism" });
          } else if (cmd === "open-singularity") {
            setTab("prism");
            setSurface({ kind: "singularity" });
          } else if (cmd === "open-tunnel") {
            setTab("tunnel");
          } else if (cmd === "open-settings") {
            setTab("settings");
          } else if (cmd === "toggle-drawer") {
            setDrawerOpen((o) => !o);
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
        attachments={draftAttachments}
        busy={submitting}
        onPickAttachments={() => void handlePickPrismAttachments()}
        onPasteImage={(file) => void handleDropFiles([file])}
        onRemoveAttachment={(idx) =>
          setDraftAttachments((prev) => prev.filter((_, i) => i !== idx))
        }
        onSubmit={handlePrismSubmit}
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
