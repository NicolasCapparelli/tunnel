import { useEffect, useState, type RefObject } from "react";
import {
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
import { CameraView, useCameraPermissions } from "expo-camera";
import {
  ArrowLeft,
  ChevronRight,
  Database,
  Link2,
  Palette,
  QrCode,
  RefreshCw,
  Server,
  SlidersHorizontal,
  Trash2,
} from "lucide-react-native";
import {
  useAuroraController,
  useAuroraTokens,
  nativeColor,
} from "@aurora/react-native";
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
import {
  parsePairing,
  type ConnectionStatus,
  type Credentials,
} from "@quanta/shared";
import { setNativeAppIcon, type ShareSettings } from "./connection";
import { MOBILE_APP_ICON_OPTIONS } from "./app-icons";
import type { MigrationSummary } from "./quanta-mobile";

type MobileSettingsPage =
  | "landing"
  | "server"
  | "prism"
  | "tunnel"
  | "appearance"
  | "data";

interface MobileSettingsViewProps {
  backHandler?: RefObject<(() => boolean) | null>;
  auth: QuantaAuthRecord | null;
  syncStatus: string;
  syncDetail?: string | null;
  settings: QuantaSettings;
  themePrefs: ThemePreferences;
  sendLayout: "right" | "left" | "under";
  underControl: "slider" | "button";
  migrationSummary: MigrationSummary | null;
  deviceName: string;
  links: readonly Credentials[];
  statuses: Record<string, ConnectionStatus>;
  approvedPathsByServer: Record<string, string[]>;
  shareSettings: ShareSettings;
  onUpdateSettings: (next: QuantaSettings) => void;
  onUpdateTheme: (next: ThemePreferences) => void;
  onUpdateSendLayout: (next: "right" | "left" | "under") => void;
  onUpdateUnderControl: (next: "slider" | "button") => void;
  onConnected: (record: QuantaAuthRecord) => Promise<void>;
  onDisconnect: () => Promise<void>;
  onSyncNow: () => Promise<void>;
  onRunMigration: () => Promise<void>;
  onExportBackup?: (forceZip?: boolean) => Promise<void>;
  onImportBackup?: () => Promise<void>;
  onRenameDevice: (name: string) => void;
  onPairScanned: (raw: string) => Promise<void>;
  onUnlinkDesktop: (serverId: string) => void;
  onUpdateShareSettings: (next: ShareSettings) => void;
  onNotify: (msg: string) => void;
}

export default function MobileSettingsView({
  backHandler,
  auth,
  syncStatus,
  syncDetail,
  settings,
  themePrefs,
  sendLayout,
  underControl,
  migrationSummary,
  deviceName,
  links,
  statuses,
  approvedPathsByServer,
  shareSettings,
  onUpdateSettings,
  onUpdateTheme,
  onUpdateSendLayout,
  onUpdateUnderControl,
  onConnected,
  onDisconnect,
  onSyncNow,
  onRunMigration,
  onExportBackup,
  onImportBackup,
  onRenameDevice,
  onPairScanned,
  onUnlinkDesktop,
  onUpdateShareSettings,
  onNotify,
}: MobileSettingsViewProps) {
  const aurora = useAuroraController();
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

  const [page, setPage] = useState<MobileSettingsPage>("landing");
  const [serverUrl, setServerUrl] = useState(
    auth?.endpoint ?? "https://quanta-serve.tailac18c5.ts.net",
  );
  const [authMode, setAuthMode] = useState<"token" | "password">("token");
  const [credential, setCredential] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState(deviceName);
  const [scanning, setScanning] = useState(false);
  const [scannedOnce, setScannedOnce] = useState(false);
  const [permission, requestPermission] = useCameraPermissions();

  useEffect(() => {
    if (!backHandler) return;
    backHandler.current = () => {
      if (scanning) {
        setScanning(false);
        return true;
      }
      if (page !== "landing") {
        setPage("landing");
        return true;
      }
      return false;
    };
    return () => {
      backHandler.current = null;
    };
  }, [backHandler, page, scanning]);

  const connectServer = async () => {
    if (!serverUrl.trim() || !credential.trim() || connecting) return;
    setConnecting(true);
    setConnectError(null);
    try {
      const record =
        authMode === "password"
          ? await loginToQuantaServer({
              endpoint: serverUrl,
              password: credential,
              deviceLabel: deviceName || "Quanta Android",
            })
          : await verifyQuantaToken({
              endpoint: serverUrl,
              token: credential.trim(),
            });
      await onConnected(record);
      setCredential("");
      onNotify(`Connected to ${record.endpoint}`);
    } catch (e) {
      const msg =
        e instanceof Error ? e.message : "Could not connect to server.";
      setConnectError(msg);
      onNotify(msg);
    } finally {
      setConnecting(false);
    }
  };

  const openQrScanner = async () => {
    const res = permission?.granted ? permission : await requestPermission();
    if (!res.granted) {
      onNotify("Camera permission is needed to scan a pairing QR.");
      return;
    }
    setScannedOnce(false);
    setScanning(true);
  };

  const currentThemeName =
    themes.find((t) => t.id === themePrefs.themeId)?.name ?? "Mineral";

  if (page === "landing") {
    const rows: Array<{
      id: Exclude<MobileSettingsPage, "landing">;
      title: string;
      subtitle: string;
      Icon: typeof Server;
    }> = [
      {
        id: "server",
        title: "Personal Server & Sync",
        subtitle: auth
          ? `${auth.endpoint.replace(/^https?:\/\//, "")} · ${syncStatus}`
          : "Not connected · local only",
        Icon: Server,
      },
      {
        id: "prism",
        title: "Prism & Projects",
        subtitle: `Drawer on ${settings.drawerSide} (this phone) · Default #${settings.defaultSectionName}`,
        Icon: SlidersHorizontal,
      },
      {
        id: "tunnel",
        title: "Tunnel & Linked Desktops",
        subtitle: `${links.length} desktop(s) linked · Rail ${sendLayout}`,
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
        title: "Data & Migration",
        subtitle: migrationSummary
          ? `Imported ${migrationSummary.projectsImported} project(s), ${migrationSummary.quantaImported} quanta`
          : "Legacy Singularity SQLite migrator",
        Icon: Database,
      },
    ];

    return (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <Text style={[styles.heading, { color: c.ink }]}>Settings</Text>
        <View
          style={[
            styles.listCard,
            { backgroundColor: c.paper, borderColor: c.line },
          ]}
        >
          {rows.map(({ id, title, subtitle, Icon }, idx) => (
            <Pressable
              key={id}
              onPress={() => setPage(id)}
              style={({ pressed }) => [
                styles.landingRow,
                idx < rows.length - 1 && {
                  borderBottomWidth: 1,
                  borderBottomColor: c.line,
                },
                pressed && { backgroundColor: c.deep },
              ]}
            >
              <View style={[styles.landingIcon, { backgroundColor: c.inset }]}>
                <Icon size={18} color={c.primary} />
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.landingTitle, { color: c.ink }]}>
                  {title}
                </Text>
                <Text
                  style={[styles.muted, { color: c.muted }]}
                  numberOfLines={1}
                >
                  {subtitle}
                </Text>
              </View>
              <ChevronRight size={18} color={c.muted} />
            </Pressable>
          ))}
        </View>
      </ScrollView>
    );
  }

  return (
    <ScrollView
      style={styles.scroll}
      contentContainerStyle={styles.content}
      keyboardShouldPersistTaps="handled"
    >
      <View style={styles.subHeader}>
        <Pressable
          onPress={() => setPage("landing")}
          style={[styles.backPill, { backgroundColor: c.paper, borderColor: c.line }]}
        >
          <ArrowLeft size={16} color={c.ink} />
          <Text style={[styles.backText, { color: c.ink }]}>Settings</Text>
        </Pressable>
      </View>
      <Text style={[styles.subHeading, { color: c.ink }]}>
        {page === "server" && "Personal Server & Sync"}
        {page === "prism" && "Prism & Projects"}
        {page === "tunnel" && "Tunnel & Linked Desktops"}
        {page === "appearance" && "Appearance"}
        {page === "data" && "Data & Migration"}
      </Text>

      {page === "server" && (
        <View style={[styles.card, { backgroundColor: c.paper, borderColor: c.line }]}>
          <View style={styles.cardHeader}>
            <Server size={16} color={c.primary} />
            <Text style={[styles.cardTitle, { color: c.ink }]}>Quanta Server</Text>
            <View style={[styles.badge, { backgroundColor: c.inset }]}>
              <Text style={[styles.badgeText, { color: c.primary }]}>{syncStatus}</Text>
            </View>
          </View>

          {auth ? (
            <View style={styles.stack}>
              <Text style={[styles.bold, { color: c.ink }]}>{auth.label}</Text>
              <Text style={[styles.muted, { color: c.muted }]}>{auth.endpoint}</Text>
              {Boolean(syncDetail) && (
                <Text style={[styles.muted, { color: c.error }]}>
                  {syncDetail}
                </Text>
              )}
              <View style={styles.rowGap}>
                <Pressable
                  onPress={() => void onSyncNow()}
                  style={[styles.btnSecondary, { backgroundColor: c.deep, borderColor: c.line }]}
                >
                  <RefreshCw size={14} color={c.ink} />
                  <Text style={[styles.btnText, { color: c.ink }]}>Sync now</Text>
                </Pressable>
                <Pressable
                  onPress={() => void onDisconnect()}
                  style={[styles.btnDanger, { backgroundColor: c.deep }]}
                >
                  <Text style={[styles.btnText, { color: c.error }]}>Disconnect</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.stack}>
              <Text style={[styles.muted, { color: c.muted }]}>
                Connect to your self-hosted Quanta server behind Guardian.
              </Text>
              {Boolean(connectError) && (
                <Text style={[styles.muted, { color: c.error }]}>
                  {connectError}
                </Text>
              )}
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                value={serverUrl}
                onChangeText={setServerUrl}
                placeholder="https://quanta-serve.tailac18c5.ts.net"
                placeholderTextColor={c.muted}
                style={[styles.input, { backgroundColor: c.deep, borderColor: c.line, color: c.ink }]}
              />
              <View style={[styles.seg, { backgroundColor: c.deep }]}>
                {(["token", "password"] as const).map((m) => (
                  <Pressable
                    key={m}
                    onPress={() => setAuthMode(m)}
                    style={[styles.segBtn, authMode === m && { backgroundColor: c.paper }]}
                  >
                    <Text style={[styles.segText, { color: authMode === m ? c.primary : c.muted }]}>
                      {m === "password" ? "Password" : "Bearer Token"}
                    </Text>
                  </Pressable>
                ))}
              </View>
              <TextInput
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                value={credential}
                onChangeText={setCredential}
                placeholder={authMode === "password" ? "Server owner password" : "Bearer token"}
                placeholderTextColor={c.muted}
                style={[styles.input, { backgroundColor: c.deep, borderColor: c.line, color: c.ink }]}
              />
              <Pressable
                disabled={connecting || !serverUrl.trim() || !credential.trim()}
                onPress={() => void connectServer()}
                style={[
                  styles.btnPrimary,
                  {
                    backgroundColor: c.primary,
                    opacity: connecting || !serverUrl.trim() || !credential.trim() ? 0.5 : 1,
                  },
                ]}
              >
                <Text style={[styles.btnText, { color: c.onPrimary }]}>
                  {connecting ? "Connecting…" : "Connect Server"}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {page === "prism" && (
        <View style={[styles.card, { backgroundColor: c.paper, borderColor: c.line }]}>
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[styles.label, { color: c.ink }]}>
                Project drawer side (this phone)
              </Text>
              <Text style={[styles.muted, { color: c.muted }]}>
                Stored per device; independent from macOS.
              </Text>
            </View>
            <View style={[styles.seg, { backgroundColor: c.deep, width: 136 }]}>
              {(["left", "right"] as const).map((side) => (
                <Pressable
                  key={side}
                  onPress={() => onUpdateSettings({ ...settings, drawerSide: side })}
                  style={[styles.segBtn, settings.drawerSide === side && { backgroundColor: c.paper }]}
                >
                  <Text
                    style={[
                      styles.segText,
                      { color: settings.drawerSide === side ? c.primary : c.muted },
                    ]}
                  >
                    {side === "left" ? "Left" : "Right"}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          <View style={styles.stack}>
            <Text style={[styles.label, { color: c.ink }]}>Default project section</Text>
            <TextInput
              value={settings.defaultSectionName}
              onChangeText={(val) =>
                onUpdateSettings({ ...settings, defaultSectionName: val })
              }
              placeholder="Ideas"
              placeholderTextColor={c.muted}
              style={[styles.input, { backgroundColor: c.deep, borderColor: c.line, color: c.ink }]}
            />
          </View>

          <View style={styles.rowBetween}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[styles.label, { color: c.ink }]}>Include subproject quanta</Text>
              <Text style={[styles.muted, { color: c.muted }]}>
                Show subproject items when viewing a parent project.
              </Text>
            </View>
            <Switch
              value={settings.includeSubprojectQuanta}
              onValueChange={(v) =>
                onUpdateSettings({ ...settings, includeSubprojectQuanta: v })
              }
            />
          </View>
        </View>
      )}

      {page === "tunnel" && (
        <View style={[styles.card, { backgroundColor: c.paper, borderColor: c.line }]}>
          <View style={styles.rowGap}>
            <TextInput
              value={nameInput}
              onChangeText={setNameInput}
              placeholder="Phone name"
              placeholderTextColor={c.muted}
              style={[
                styles.input,
                { flex: 1, backgroundColor: c.deep, borderColor: c.line, color: c.ink },
              ]}
            />
            <Pressable
              onPress={() => onRenameDevice(nameInput)}
              style={[styles.btnSecondary, { backgroundColor: c.deep, borderColor: c.line }]}
            >
              <Text style={[styles.btnText, { color: c.ink }]}>Save</Text>
            </Pressable>
          </View>

          {links.map((link) => {
            const paths = approvedPathsByServer[link.serverId] ?? link.approvedPaths ?? [];
            return (
              <View
                key={link.serverId}
                style={[styles.deviceRow, { backgroundColor: c.deep }]}
              >
                <View style={{ flex: 1 }}>
                  <Text style={[styles.bold, { color: c.ink }]}>
                    {link.desktopName} · {statuses[link.serverId] ?? "offline"}
                  </Text>
                  {paths.length > 0 && (
                    <Text style={[styles.muted, { color: c.primary }]}>
                      Approved paths: {paths.map((p) => `/${p}`).join(", ")}
                    </Text>
                  )}
                </View>
                <Pressable hitSlop={8} onPress={() => onUnlinkDesktop(link.serverId)}>
                  <Trash2 size={16} color={c.error} />
                </Pressable>
              </View>
            );
          })}

          <Pressable
            onPress={() => void openQrScanner()}
            style={[styles.btnPrimary, { backgroundColor: c.primary }]}
          >
            <QrCode size={16} color={c.onPrimary} />
            <Text style={[styles.btnText, { color: c.onPrimary }]}>Pair a desktop</Text>
          </Pressable>

          <View style={styles.stack}>
            <Text style={[styles.label, { color: c.ink }]}>Send rail layout</Text>
            <View style={[styles.seg, { backgroundColor: c.deep }]}>
              {(["right", "left", "under"] as const).map((layout) => (
                <Pressable
                  key={layout}
                  onPress={() => onUpdateSendLayout(layout)}
                  style={[styles.segBtn, sendLayout === layout && { backgroundColor: c.paper }]}
                >
                  <Text
                    style={[
                      styles.segText,
                      { color: sendLayout === layout ? c.primary : c.muted },
                    ]}
                  >
                    {layout[0].toUpperCase() + layout.slice(1)}
                  </Text>
                </Pressable>
              ))}
            </View>
          </View>

          {sendLayout === "under" && (
            <View style={styles.rowBetween}>
              <Text style={[styles.label, { color: c.ink }]}>Under control</Text>
              <View style={[styles.seg, { backgroundColor: c.deep, width: 160 }]}>
                {(["slider", "button"] as const).map((ctrl) => (
                  <Pressable
                    key={ctrl}
                    onPress={() => onUpdateUnderControl(ctrl)}
                    style={[styles.segBtn, underControl === ctrl && { backgroundColor: c.paper }]}
                  >
                    <Text
                      style={[
                        styles.segText,
                        { color: underControl === ctrl ? c.primary : c.muted },
                      ]}
                    >
                      {ctrl[0].toUpperCase() + ctrl.slice(1)}
                    </Text>
                  </Pressable>
                ))}
              </View>
            </View>
          )}

          {(["text", "image", "file"] as const).map((kind) => (
            <View key={kind} style={styles.rowBetween}>
              <Text style={[styles.label, { color: c.ink }]}>
                Share {kind} straight away
              </Text>
              <Switch
                value={shareSettings[kind]}
                onValueChange={(val) =>
                  onUpdateShareSettings({ ...shareSettings, [kind]: val })
                }
              />
            </View>
          ))}
        </View>
      )}

      {page === "appearance" && (
        <View style={[styles.card, { backgroundColor: c.paper, borderColor: c.line }]}>
          <Text style={[styles.label, { color: c.ink }]}>Theme</Text>
          <View style={[styles.seg, { backgroundColor: c.deep }]}>
            {themes.map((t) => (
              <Pressable
                key={t.id}
                onPress={() => {
                  const next = { ...themePrefs, themeId: t.id };
                  onUpdateTheme(next);
                  aurora.select(themeSelection(next));
                }}
                style={[styles.segBtn, themePrefs.themeId === t.id && { backgroundColor: c.paper }]}
              >
                <Text
                  style={[
                    styles.segText,
                    { color: themePrefs.themeId === t.id ? c.primary : c.muted },
                  ]}
                >
                  {t.name}
                </Text>
              </Pressable>
            ))}
          </View>
          <Text style={[styles.label, { color: c.ink }]}>Mode</Text>
          <View style={[styles.seg, { backgroundColor: c.deep }]}>
            {(["light", "dark", "system"] as const).map((appearance) => (
              <Pressable
                key={appearance}
                onPress={() => {
                  const next = { ...themePrefs, appearance };
                  onUpdateTheme(next);
                  aurora.select(themeSelection(next));
                }}
                style={[
                  styles.segBtn,
                  themePrefs.appearance === appearance && { backgroundColor: c.paper },
                ]}
              >
                <Text
                  style={[
                    styles.segText,
                    { color: themePrefs.appearance === appearance ? c.primary : c.muted },
                  ]}
                >
                  {appearance[0].toUpperCase() + appearance.slice(1)}
                </Text>
              </Pressable>
            ))}
          </View>

          <Text style={[styles.label, { color: c.ink, marginTop: 8 }]}>
            App icon
          </Text>
          <Text style={[styles.muted, { color: c.muted }]}>
            Updates your launcher icon and in-app logo
          </Text>
          <View style={styles.iconGrid}>
            {MOBILE_APP_ICON_OPTIONS.map((opt) => {
              const selected = (settings.appIcon ?? "quantum") === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  onPress={async () => {
                    onUpdateSettings({ ...settings, appIcon: opt.id });
                    try {
                      await setNativeAppIcon(opt.id);
                    } catch {
                      /* Fallback: in-app icon still updates immediately */
                    }
                    onNotify(`App icon set to ${opt.label}.`);
                  }}
                  style={[
                    styles.iconCard,
                    {
                      backgroundColor: c.deep,
                      borderColor: selected ? c.primary : c.line,
                    },
                  ]}
                >
                  <Image source={opt.source} style={styles.iconPreview} />
                  <Text
                    style={[
                      styles.iconLabel,
                      { color: selected ? c.primary : c.muted },
                    ]}
                    numberOfLines={1}
                  >
                    {opt.label}
                  </Text>
                </Pressable>
              );
            })}
          </View>
        </View>
      )}

      {page === "data" && (
        <>
          <View style={[styles.card, { backgroundColor: c.paper, borderColor: c.line }]}>
            <Text style={[styles.cardTitle, { color: c.ink }]}>
              Full App Backup &amp; Restore
            </Text>
            <Text style={[styles.muted, { color: c.muted }]}>
              Exports every project, sidebar section, section, quantum, route, lock hash,
              binary attachment, theme, icon, and preference. Importing restores the entire app state.
            </Text>
            {onExportBackup && (
              <View style={styles.rowGap}>
                <Pressable
                  onPress={() => void onExportBackup(false)}
                  style={[styles.btnPrimary, { flex: 1, backgroundColor: c.primary }]}
                >
                  <Text style={[styles.btnText, { color: c.onPrimary }]}>
                    Export Backup
                  </Text>
                </Pressable>
                <Pressable
                  onPress={() => void onExportBackup(true)}
                  style={[styles.btnSecondary, { backgroundColor: c.deep, borderColor: c.line }]}
                >
                  <Text style={[styles.btnText, { color: c.ink }]}>ZIP</Text>
                </Pressable>
              </View>
            )}
            {onImportBackup && (
              <Pressable
                onPress={() => void onImportBackup()}
                style={[styles.btnSecondary, { backgroundColor: c.deep, borderColor: c.line }]}
              >
                <Text style={[styles.btnText, { color: c.ink }]}>
                  Import / Restore Backup
                </Text>
              </Pressable>
            )}
          </View>

          <View style={[styles.card, { backgroundColor: c.paper, borderColor: c.line }]}>
            <Text style={[styles.cardTitle, { color: c.ink }]}>
              Legacy Singularity &amp; Local Migration
            </Text>
            <Text style={[styles.muted, { color: c.muted }]}>
              {migrationSummary
                ? `Imported ${migrationSummary.projectsImported} project(s), ${migrationSummary.quantaImported} quanta, skipped ${migrationSummary.skippedExisting} existing (scanned ${migrationSummary.databasesScanned} DBs).`
                : "Scans old tunnel-singularity SQLite files and local pre-login DBs read-only."}
            </Text>
            {migrationSummary?.foundFiles && migrationSummary.foundFiles.length > 0 && (
              <Text style={[styles.muted, { color: c.muted, fontSize: 11.5 }]}>
                Found DB files: {migrationSummary.foundFiles.join(", ")}
              </Text>
            )}
            {migrationSummary?.errors && migrationSummary.errors.length > 0 && (
              <Text style={[styles.muted, { color: c.error, fontSize: 11.5 }]}>
                Notes: {migrationSummary.errors.join(" | ")}
              </Text>
            )}
            <Pressable
              onPress={() => void onRunMigration()}
              style={[styles.btnSecondary, { backgroundColor: c.deep, borderColor: c.line }]}
            >
              <Text style={[styles.btnText, { color: c.ink }]}>
                Re-scan &amp; import legacy Singularity data
              </Text>
            </Pressable>
          </View>
        </>
      )}

      {/* QR Pairing Scanner Modal */}
      <Modal
        visible={scanning}
        animationType="slide"
        onRequestClose={() => setScanning(false)}
      >
        <View style={{ flex: 1, backgroundColor: "#000" }}>
          <CameraView
            style={{ flex: 1 }}
            barcodeScannerSettings={{ barcodeTypes: ["qr"] }}
            onBarcodeScanned={({ data }) => {
              if (scannedOnce) return;
              try {
                parsePairing(data);
              } catch {
                return;
              }
              setScannedOnce(true);
              setScanning(false);
              void onPairScanned(data);
            }}
          />
          <Pressable
            onPress={() => setScanning(false)}
            style={styles.scannerClose}
          >
            <Text style={{ color: "#fff", fontFamily: "DMSans_700Bold", fontSize: 15 }}>
              Cancel
            </Text>
          </Pressable>
        </View>
      </Modal>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  scroll: { flex: 1 },
  content: { padding: 16, gap: 14, paddingBottom: 36 },
  heading: { fontSize: 24, fontFamily: "DMSans_700Bold" },
  subHeader: { flexDirection: "row", alignItems: "center" },
  backPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 12,
    paddingVertical: 7,
    borderRadius: 10,
    borderWidth: 1,
  },
  backText: { fontSize: 13.5, fontFamily: "DMSans_600SemiBold" },
  subHeading: { fontSize: 21, fontFamily: "DMSans_700Bold" },
  listCard: { borderRadius: 18, borderWidth: 1, overflow: "hidden" },
  landingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingHorizontal: 14,
    paddingVertical: 15,
  },
  landingIcon: {
    width: 38,
    height: 38,
    borderRadius: 11,
    alignItems: "center",
    justifyContent: "center",
  },
  landingTitle: { fontSize: 15, fontFamily: "DMSans_600SemiBold" },
  card: { borderRadius: 18, borderWidth: 1, padding: 16, gap: 12 },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  cardTitle: { fontSize: 16, fontFamily: "DMSans_700Bold", flex: 1 },
  badge: { paddingHorizontal: 10, paddingVertical: 4, borderRadius: 999 },
  badgeText: { fontSize: 12, fontFamily: "DMSans_600SemiBold" },
  stack: { gap: 10 },
  rowGap: { flexDirection: "row", gap: 10, alignItems: "center" },
  rowBetween: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  label: { fontSize: 14.5, fontFamily: "DMSans_500Medium" },
  bold: { fontSize: 14.5, fontFamily: "DMSans_600SemiBold" },
  muted: { fontSize: 13, fontFamily: "DMSans_400Regular", lineHeight: 18 },
  input: {
    borderWidth: 1,
    borderRadius: 12,
    paddingHorizontal: 12,
    paddingVertical: 10,
    fontSize: 14.5,
    fontFamily: "DMSans_400Regular",
  },
  seg: { flexDirection: "row", padding: 3, borderRadius: 11 },
  segBtn: { flex: 1, paddingVertical: 7, borderRadius: 8, alignItems: "center" },
  segText: { fontSize: 13, fontFamily: "DMSans_600SemiBold" },
  iconGrid: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 10,
    marginTop: 4,
  },
  iconCard: {
    width: "47.5%",
    borderRadius: 14,
    borderWidth: 1.5,
    paddingVertical: 12,
    paddingHorizontal: 8,
    alignItems: "center",
    gap: 8,
  },
  iconPreview: {
    width: 56,
    height: 56,
    borderRadius: 14,
  },
  iconLabel: {
    fontSize: 12.5,
    fontFamily: "DMSans_600SemiBold",
  },
  btnPrimary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
    paddingVertical: 11,
    paddingHorizontal: 16,
    borderRadius: 12,
  },
  btnSecondary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
    borderWidth: 1,
  },
  btnDanger: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 10,
    paddingHorizontal: 14,
    borderRadius: 12,
  },
  btnText: { fontSize: 14, fontFamily: "DMSans_600SemiBold" },
  deviceRow: {
    flexDirection: "row",
    alignItems: "center",
    padding: 11,
    borderRadius: 12,
    gap: 10,
  },
  scannerClose: {
    position: "absolute",
    bottom: 44,
    alignSelf: "center",
    backgroundColor: "rgba(16, 46, 40, 0.85)",
    paddingHorizontal: 24,
    paddingVertical: 12,
    borderRadius: 999,
  },
});
