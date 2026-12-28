import { useEffect, useState } from "react";
import { QRCodeSVG } from "qrcode.react";
import {
  ArrowLeft,
  ChevronRight,
  Database,
  Download,
  FolderOpen,
  Globe,
  Link2,
  Palette,
  Plus,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Trash2,
  Upload,
} from "lucide-react";
import { useAuroraController } from "@aurora/react";
import {
  themes,
  themeSelection,
  type ThemePreferences,
} from "@quanta/shared/theme";
import {
  loginToQuantaServer,
  verifyQuantaToken,
  type QuantaAuthRecord,
  type QuantaSettings,
} from "@quanta/shared/quanta";
import type { RelayDeviceInfo } from "@quanta/shared/relay";
import type { Pairing } from "@quanta/shared";
import { APP_ICON_OPTIONS } from "./app-icons";
import { bridge, errorText, type ApprovedPath, type Snapshot } from "./bridge";
import { Dialog } from "./Dialog";

type SettingsPage =
  | "landing"
  | "server"
  | "prism"
  | "tunnel"
  | "appearance"
  | "data";

interface SettingsViewProps {
  snapshot: Snapshot;
  auth: QuantaAuthRecord | null;
  syncStatus: string;
  settings: QuantaSettings;
  themePrefs: ThemePreferences;
  projectsCount: number;
  quantaCount: number;
  universalSections?: readonly string[];
  relayEnabled?: boolean;
  remoteDevices?: readonly RelayDeviceInfo[];
  onToggleRelay?: (enabled: boolean) => void;
  onUpdateSettings: (next: QuantaSettings) => void;
  onUpdateTheme: (next: ThemePreferences) => void;
  onConnected: (auth: QuantaAuthRecord) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onExportBackup?: (forceZip?: boolean) => Promise<void>;
  onImportBackup?: () => Promise<void>;
  onNotify: (msg: string) => void;
}

const plural = (n: number, noun: string) => `${n} ${noun}${n === 1 ? "" : "s"}`;

export default function SettingsView({
  snapshot,
  auth,
  syncStatus,
  settings,
  themePrefs,
  projectsCount,
  quantaCount,
  universalSections = [],
  relayEnabled = true,
  remoteDevices = [],
  onToggleRelay,
  onUpdateSettings,
  onUpdateTheme,
  onConnected,
  onDisconnect,
  onSyncNow,
  onExportBackup,
  onImportBackup,
  onNotify,
}: SettingsViewProps) {
  const aurora = useAuroraController();
  const [page, setPage] = useState<SettingsPage>("landing");
  const [serverUrl, setServerUrl] = useState(
    auth?.endpoint ?? "https://quanta-serve.tailac18c5.ts.net",
  );
  const [authMode, setAuthMode] = useState<"token" | "password">("token");
  const [credential, setCredential] = useState("");
  const [connecting, setConnecting] = useState(false);

  const [deviceName, setDeviceName] = useState(snapshot.deviceName);
  const [selectedAddr, setSelectedAddr] = useState(snapshot.addresses[0] ?? "");
  const [pairing, setPairing] = useState<Pairing | null>(null);

  const [confirming, setConfirming] = useState<"disconnect" | "unlink" | null>(null);
  const [syncing, setSyncing] = useState(false);
  const [sectionName, setSectionName] = useState(settings.defaultSectionName);

  // An expired code can't be used any more, so don't leave it on screen.
  useEffect(() => {
    if (!pairing) return;
    const timer = setTimeout(() => setPairing(null), Math.max(0, pairing.expires - Date.now()));
    return () => clearTimeout(timer);
  }, [pairing]);

  /** Runs an action, saying why when it fails. */
  const attempt = async (work: () => Promise<unknown>, fallback: string, done?: string) => {
    try {
      await work();
      if (done) onNotify(done);
      return true;
    } catch (err) {
      onNotify(errorText(err, fallback));
      return false;
    }
  };
  const syncNow = async () => {
    setSyncing(true);
    await attempt(onSyncNow, "Could not sync.");
    setSyncing(false);
  };
  const setPreference = (
    change: Partial<Record<"autoCopy" | "notifications" | "startup", boolean>>,
  ) => {
    const next = { ...snapshot, ...change };
    void attempt(
      () => bridge.preferences(next.autoCopy, next.notifications, next.startup),
      "Could not save this preference.",
    );
  };

  const [newAlias, setNewAlias] = useState("");
  const [newFolder, setNewFolder] = useState("");

  const handleServerConnect = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!serverUrl.trim() || !credential.trim()) return;
    setConnecting(true);
    try {
      const record =
        authMode === "password"
          ? await loginToQuantaServer({
              endpoint: serverUrl,
              password: credential,
              deviceLabel: snapshot.deviceName || "Quanta Mac",
            })
          : await verifyQuantaToken({
              endpoint: serverUrl,
              token: credential.trim(),
            });
      await onConnected(record);
      setCredential("");
      onNotify(`Connected to ${record.endpoint}`);
    } catch (err) {
      onNotify(errorText(err, "Could not connect to server."));
    } finally {
      setConnecting(false);
    }
  };

  const addApprovedPath = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newAlias.trim() || !newFolder.trim()) return;
    const alias = newAlias.trim().replace(/^\/+/, "");
    if (snapshot.approvedPaths.some((p) => p.alias.toLowerCase() === alias.toLowerCase())) {
      onNotify(`/${alias} is already in use.`);
      return;
    }
    const next: ApprovedPath[] = [
      ...snapshot.approvedPaths,
      { alias, path: newFolder.trim() },
    ];
    if (
      await attempt(
        () => bridge.setApprovedPaths(next),
        "Could not save approved path.",
        `Approved path >${snapshot.deviceName}/${alias} saved.`,
      )
    ) {
      setNewAlias("");
      setNewFolder("");
    }
  };

  const removeApprovedPath = (alias: string) =>
    attempt(
      () => bridge.setApprovedPaths(snapshot.approvedPaths.filter((p) => p.alias !== alias)),
      "Could not remove path.",
      `Removed approved path /${alias}.`,
    );

  const currentThemeName =
    themes.find((t) => t.id === themePrefs.themeId)?.name ?? "Mineral";

  if (page === "landing") {
    const sections: Array<{
      id: Exclude<SettingsPage, "landing">;
      title: string;
      subtitle: string;
      Icon: typeof Server;
    }> = [
      {
        id: "server",
        title: "Personal Server & Sync",
        subtitle: auth
          ? `${auth.endpoint.replace(/^https?:\/\//, "")} · ${syncStatus}`
          : "Not connected · local-only mode",
        Icon: Server,
      },
      {
        id: "prism",
        title: "Prism & Projects",
        subtitle: `Drawer on ${settings.drawerSide} (this Mac) · Default /${settings.defaultSectionName}`,
        Icon: SlidersHorizontal,
      },
      {
        id: "tunnel",
        title: "Tunnel & Linked Devices",
        subtitle: snapshot.peerName
          ? `${snapshot.peerName} (${snapshot.connected ? "connected" : "offline"}) · ${plural(snapshot.approvedPaths.length, "approved path")}`
          : `Unpaired · ${plural(snapshot.approvedPaths.length, "approved path")}`,
        Icon: Link2,
      },
      {
        id: "appearance",
        title: "Appearance",
        subtitle: `${currentThemeName} · ${themePrefs.appearance[0].toUpperCase() + themePrefs.appearance.slice(1)}`,
        Icon: Palette,
      },
      {
        id: "data",
        title: "Data & Storage",
        subtitle: `${plural(projectsCount, "project")} · ${quantaCount} quanta on this computer`,
        Icon: Database,
      },
    ];

    return (
      <div className="settings-view">
        <div className="settings-container">
          <h1>Settings</h1>
          <div className="settings-list-card">
            {sections.map(({ id, title, subtitle, Icon }) => (
              <button
                key={id}
                type="button"
                className="settings-landing-row"
                onClick={() => setPage(id)}
              >
                <span className="settings-landing-icon">
                  <Icon size={18} />
                </span>
                <span className="settings-landing-body">
                  <strong>{title}</strong>
                  <span>{subtitle}</span>
                </span>
                <ChevronRight size={17} className="settings-chevron" />
              </button>
            ))}
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="settings-view">
      <div className="settings-container">
        <div className="settings-sub-header">
          <button
            type="button"
            className="btn-secondary"
            onClick={() => setPage("landing")}
          >
            <ArrowLeft size={15} /> Settings
          </button>
          <h1>
            {page === "server" && "Personal Server & Sync"}
            {page === "prism" && "Prism & Projects"}
            {page === "tunnel" && "Tunnel & Linked Devices"}
            {page === "appearance" && "Appearance"}
            {page === "data" && "Data & Storage"}
          </h1>
        </div>

        {page === "server" && (
          <section className="settings-card">
            <div className="settings-card-header">
              <Server size={17} />
              <h2>Quanta Server</h2>
              <span className="sync-badge">{syncStatus}</span>
            </div>

            {auth ? (
              <div className="settings-connected">
                <div className="settings-row-info">
                  <strong>{auth.label}</strong>
                  <span>{auth.endpoint}</span>
                </div>
                <div className="settings-inline-actions">
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={syncing}
                    onClick={() => void syncNow()}
                  >
                    <RefreshCw size={14} /> Sync now
                  </button>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={() => setConfirming("disconnect")}
                  >
                    Disconnect
                  </button>
                </div>
              </div>
            ) : (
              <form className="settings-form" onSubmit={handleServerConnect}>
                <p className="settings-hint">
                  Connect to your self-hosted Quanta server behind Guardian.
                  Pre-login local quanta merge automatically on sign-in.
                </p>
                <label className="field-label">Server URL</label>
                <input
                  className="quanta-input"
                  placeholder="https://quanta-serve.tailac18c5.ts.net"
                  value={serverUrl}
                  onChange={(e) => setServerUrl(e.target.value)}
                />
                <div className="segmented-control small">
                  <button
                    type="button"
                    className={authMode === "token" ? "active" : ""}
                    onClick={() => setAuthMode("token")}
                  >
                    Bearer Token
                  </button>
                  <button
                    type="button"
                    className={authMode === "password" ? "active" : ""}
                    onClick={() => setAuthMode("password")}
                  >
                    Password
                  </button>
                </div>
                <input
                  type="password"
                  className="quanta-input"
                  placeholder={
                    authMode === "password"
                      ? "Server owner password"
                      : "Bootstrap / bearer token"
                  }
                  value={credential}
                  onChange={(e) => setCredential(e.target.value)}
                />
                <div>
                  <button
                    type="submit"
                    className="btn-primary"
                    disabled={connecting || !serverUrl.trim() || !credential.trim()}
                  >
                    {connecting ? "Connecting…" : "Connect Server"}
                  </button>
                </div>
              </form>
            )}
          </section>
        )}

        {page === "prism" && (
          <>
            <section className="settings-card">
              <div className="settings-row">
                <div>
                  <strong>Project drawer side (this device)</strong>
                  <p className="settings-hint">
                    Stored per device so macOS and Android can dock to opposite sides.
                  </p>
                </div>
                <div className="segmented-control small">
                  {(["left", "right"] as const).map((side) => (
                    <button
                      key={side}
                      type="button"
                      className={settings.drawerSide === side ? "active" : ""}
                      onClick={() => onUpdateSettings({ ...settings, drawerSide: side })}
                    >
                      {side === "left" ? "Left" : "Right"}
                    </button>
                  ))}
                </div>
              </div>

              <div className="settings-row">
                <div>
                  <strong>Default project section</strong>
                  <p className="settings-hint">
                    Section used when routing with @Project without a /Section.
                  </p>
                </div>
                <input
                  className="quanta-input compact"
                  aria-label="Default project section"
                  value={sectionName}
                  onChange={(e) => setSectionName(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === "Enter") e.currentTarget.blur();
                  }}
                  onBlur={() => {
                    const name =
                      sectionName.trim().replace(/^\/+/, "") || settings.defaultSectionName;
                    setSectionName(name);
                    if (name !== settings.defaultSectionName) {
                      onUpdateSettings({ ...settings, defaultSectionName: name });
                    }
                  }}
                />
              </div>

              <label className="settings-toggle-row">
                <div>
                  <strong>Include subproject quanta in parent views</strong>
                  <p className="settings-hint">
                    Off by default: parent projects only show their own quanta.
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={settings.includeSubprojectQuanta}
                  onChange={(e) =>
                    onUpdateSettings({
                      ...settings,
                      includeSubprojectQuanta: e.target.checked,
                    })
                  }
                />
              </label>
            </section>

            <section className="settings-card">
              <div className="settings-card-header">
                <Globe size={16} />
                <h2>Universal Sections</h2>
              </div>
              <p className="settings-hint">
                Universal sections appear across every existing and future project. Create one
                from any project’s Sections menu and check “Universal section”.
              </p>
              {universalSections.length > 0 ? (
                <div className="universal-sections-chips">
                  {universalSections.map((name) => (
                    <span key={name} className="prism-ac-badge universal">
                      /{name}
                    </span>
                  ))}
                </div>
              ) : (
                <p className="settings-hint">No universal sections yet.</p>
              )}
            </section>
          </>
        )}

        {page === "tunnel" && (
          <>
            <section className="settings-card">
              <h2>Remote &gt;Device Relay</h2>
              <label className="settings-toggle-row">
                <div>
                  <strong>Relay &gt;Device sends through your personal server</strong>
                  <p className="settings-hint">
                    {auth
                      ? relayEnabled
                        ? remoteDevices.length > 0
                          ? `Active · ${plural(remoteDevices.length, "remote device")} reachable (${remoteDevices.map((d) => d.deviceName).join(", ")})`
                          : "Active · waiting for other devices to register"
                        : "Paused · only local Wi-Fi Tunnel transfers are active"
                      : "Connect your Quanta server to deliver >Device sends when off local Wi-Fi."}
                  </p>
                </div>
                <input
                  type="checkbox"
                  checked={relayEnabled}
                  disabled={!auth || !onToggleRelay}
                  onChange={(e) => onToggleRelay?.(e.target.checked)}
                />
              </label>
            </section>

            <section className="settings-card">
              <h2>Approved Save Paths (&gt;{snapshot.deviceName}/alias)</h2>
              <p className="settings-hint">
                Allow paired devices to route files straight into specific approved folders (e.g.{" "}
                <code>&gt;{snapshot.deviceName}/photos</code>). Received items still copy to clipboard.
              </p>

              <div className="approved-paths-list">
                {snapshot.approvedPaths.map((p) => (
                  <div key={p.alias} className="approved-path-row">
                    <div>
                      <strong>/{p.alias}</strong>
                      <span>{p.path}</span>
                    </div>
                    <button
                      type="button"
                      className="card-icon-btn danger"
                      aria-label={`Remove ${p.alias}`}
                      onClick={() => void removeApprovedPath(p.alias)}
                    >
                      <Trash2 size={14} />
                    </button>
                  </div>
                ))}
              </div>

              <form className="approved-path-form" onSubmit={addApprovedPath}>
                <input
                  className="quanta-input compact"
                  placeholder="Alias (e.g. photos)"
                  value={newAlias}
                  onChange={(e) => setNewAlias(e.target.value)}
                />
                <button
                  type="button"
                  className="btn-secondary"
                  onClick={() =>
                    void attempt(async () => {
                      const picked = await bridge.pickApprovedFolder();
                      if (picked) setNewFolder(picked);
                    }, "Could not choose a folder.")
                  }
                >
                  <FolderOpen size={14} /> {newFolder ? newFolder : "Choose folder…"}
                </button>
                <button
                  type="submit"
                  className="btn-primary"
                  disabled={!newAlias.trim() || !newFolder.trim()}
                >
                  <Plus size={14} /> Add
                </button>
              </form>
            </section>

            <section className="settings-card">
              <h2>Linked Device &amp; Local Preferences</h2>
              <div className="settings-row">
                <input
                  className="quanta-input"
                  value={deviceName}
                  onChange={(e) => setDeviceName(e.target.value)}
                  placeholder="Desktop name"
                />
                <button
                  type="button"
                  className="btn-secondary"
                  disabled={!deviceName.trim() || deviceName.trim() === snapshot.deviceName}
                  onClick={() =>
                    void attempt(
                      () => bridge.rename(deviceName.trim()),
                      "Rename failed.",
                      "Device name saved.",
                    )
                  }
                >
                  Save Name
                </button>
              </div>

              {snapshot.peerName ? (
                <div className="settings-row">
                  <div>
                    <strong>{snapshot.peerName}</strong>
                    <p className="settings-hint">
                      {snapshot.connected ? "Connected on local Wi-Fi" : "Paired · offline"}
                    </p>
                  </div>
                  <button
                    type="button"
                    className="btn-danger"
                    onClick={() => setConfirming("unlink")}
                  >
                    Unlink
                  </button>
                </div>
              ) : (
                <div className="pairing-box">
                  <div className="settings-row">
                    <select
                      className="quanta-input"
                      value={selectedAddr || snapshot.addresses[0] || ""}
                      onChange={(e) => setSelectedAddr(e.target.value)}
                    >
                      {snapshot.addresses.map((addr) => (
                        <option key={addr} value={addr}>
                          {addr}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      className="btn-primary"
                      disabled={!snapshot.addresses.length}
                      onClick={() =>
                        void attempt(
                          async () =>
                            setPairing(
                              await bridge.pair(selectedAddr || snapshot.addresses[0]),
                            ),
                          "Could not create QR.",
                        )
                      }
                    >
                      Generate Pairing QR
                    </button>
                  </div>
                  {pairing && (
                    <div className="qr-frame">
                      <QRCodeSVG value={JSON.stringify(pairing)} size={184} />
                      <p className="settings-hint">
                        Scan from Quanta on Android (Settings → Tunnel → Pair desktop).
                      </p>
                    </div>
                  )}
                </div>
              )}

              <label className="settings-toggle-row">
                <span>Auto-copy received Tunnel text &amp; single images</span>
                <input
                  type="checkbox"
                  checked={snapshot.autoCopy}
                  onChange={(e) => setPreference({ autoCopy: e.target.checked })}
                />
              </label>
              <label className="settings-toggle-row">
                <span>Receipt notifications</span>
                <input
                  type="checkbox"
                  checked={snapshot.notifications}
                  onChange={(e) => setPreference({ notifications: e.target.checked })}
                />
              </label>
              <label className="settings-toggle-row">
                <span>Launch at login</span>
                <input
                  type="checkbox"
                  checked={snapshot.startup}
                  onChange={(e) => setPreference({ startup: e.target.checked })}
                />
              </label>
            </section>
          </>
        )}

        {page === "appearance" && (
          <section className="settings-card">
            <div className="settings-row">
              <strong>Theme</strong>
              <div className="segmented-control small">
                {themes.map((t) => (
                  <button
                    key={t.id}
                    type="button"
                    className={themePrefs.themeId === t.id ? "active" : ""}
                    onClick={() => {
                      const next = { ...themePrefs, themeId: t.id };
                      onUpdateTheme(next);
                      aurora.select(themeSelection(next));
                    }}
                  >
                    {t.name}
                  </button>
                ))}
              </div>
            </div>
            <div className="settings-row">
              <strong>Mode</strong>
              <div className="segmented-control small">
                {(["light", "dark", "system"] as const).map((appearance) => (
                  <button
                    key={appearance}
                    type="button"
                    className={themePrefs.appearance === appearance ? "active" : ""}
                    onClick={() => {
                      const next = { ...themePrefs, appearance };
                      onUpdateTheme(next);
                      aurora.select(themeSelection(next));
                    }}
                  >
                    {appearance[0].toUpperCase() + appearance.slice(1)}
                  </button>
                ))}
              </div>
            </div>

            <div className="settings-icon-section">
              <div className="settings-row-info">
                <strong>App icon</strong>
                <span>Choose which Quanta icon appears in the app, window, and menu bar</span>
              </div>
              <div className="icon-picker-grid">
                {APP_ICON_OPTIONS.map((opt) => {
                  const selected = (settings.appIcon ?? "quantum") === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      className={"icon-picker-card" + (selected ? " active" : "")}
                      onClick={() => {
                        onUpdateSettings({ ...settings, appIcon: opt.id });
                        void attempt(
                          () => bridge.setAppIcon(opt.id),
                          "Could not change the app icon.",
                          `App icon set to ${opt.label}.`,
                        );
                      }}
                    >
                      <img src={opt.src} alt={opt.label} className="icon-picker-img" />
                      <span>{opt.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>
          </section>
        )}

        {page === "data" && (
          <>
            <section className="settings-card">
              <h2>Local Entanglement Store</h2>
              <p className="settings-hint">
                {plural(projectsCount, "project")} and {quantaCount} quanta stored in local SQLite.
                Any items captured before connecting to your server automatically merge into your
                account database.
              </p>
              {auth && (
                <div>
                  <button
                    type="button"
                    className="btn-secondary"
                    disabled={syncing}
                    onClick={() => void syncNow()}
                  >
                    <RefreshCw size={14} /> Force push &amp; pull sync
                  </button>
                </div>
              )}
            </section>

            <section className="settings-card">
              <h2>Full App Backup &amp; Restore</h2>
              <p className="settings-hint">
                Exports every project, sidebar section, section, quantum, route, lock hash,
                binary attachment blob, theme, app icon, and Tunnel preference into a portable
                JSON (or multi-file ZIP when large). Importing into a fresh Quanta instance
                restores the entire app state.
              </p>
              <div className="settings-inline-actions wrap">
                {onExportBackup && (
                  <>
                    <button
                      type="button"
                      className="btn-primary"
                      onClick={() => void onExportBackup(false)}
                    >
                      <Download size={14} /> Export Full Backup
                    </button>
                    <button
                      type="button"
                      className="btn-secondary"
                      onClick={() => void onExportBackup(true)}
                    >
                      <Download size={14} /> Export ZIP Bundle
                    </button>
                  </>
                )}
                {onImportBackup && (
                  <button
                    type="button"
                    className="btn-secondary"
                    onClick={() => void onImportBackup()}
                  >
                    <Upload size={14} /> Import / Restore Backup
                  </button>
                )}
              </div>
            </section>

            {auth && (
              <section className="settings-card">
                <h2>Capture API &amp; MCP Server</h2>
                <p className="settings-hint">
                  Send quanta from Shortcuts, curl, or AI agents with your Bearer token:
                </p>
                <div className="settings-api-list">
                  <div>
                    Capture: <code>POST {auth.endpoint}/v1/capture</code>
                  </div>
                  <div>
                    MCP HTTP: <code>POST {auth.endpoint}/mcp</code>
                  </div>
                  <div>
                    Projects: <code>GET {auth.endpoint}/v1/projects</code>
                  </div>
                  <div>
                    Search: <code>GET {auth.endpoint}/v1/search?q=...</code>
                  </div>
                </div>
              </section>
            )}
          </>
        )}
      </div>

      {confirming === "disconnect" && (
        <Dialog
          title="Disconnect from your server?"
          confirmLabel="Disconnect"
          danger
          onConfirm={() => attempt(onDisconnect, "Could not disconnect.")}
          onClose={() => setConfirming(null)}
        >
          <p className="modal-copy">
            Syncing stops on this computer until you sign in again.
          </p>
        </Dialog>
      )}
      {confirming === "unlink" && (
        <Dialog
          title={`Unlink ${snapshot.peerName ?? "this phone"}?`}
          confirmLabel="Unlink"
          danger
          onConfirm={() =>
            attempt(
              async () => {
                await bridge.unpair();
                setPairing(null);
              },
              "Could not unlink.",
              "Phone unlinked.",
            )
          }
          onClose={() => setConfirming(null)}
        >
          <p className="modal-copy">You’ll need to scan a new code to use Tunnel again.</p>
        </Dialog>
      )}
    </div>
  );
}
