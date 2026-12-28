import { useEffect, useRef, useState, type RefObject } from "react";
import {
  Alert,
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
import { useAuroraController } from "@aurora/react-native";
import { themes, themeSelection, type ThemePreferences } from "@quanta/shared/theme";
import {
  loginToQuantaServer,
  verifyQuantaToken,
  type QuantaAuthRecord,
  type QuantaSettings,
} from "@quanta/shared/quanta";
import type { RelayDeviceInfo } from "@quanta/shared/relay";
import { parsePairing, type ConnectionStatus, type Credentials } from "@quanta/shared";
import { setNativeAppIcon, type ShareSettings } from "./connection";
import { MOBILE_APP_ICON_OPTIONS } from "./app-icons";
import type { MigrationSummary } from "./quanta-mobile";
import { useColors } from "./colors";
import { type } from "./type";
import { Segmented } from "./Segmented";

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
  remoteDevices?: readonly RelayDeviceInfo[];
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
  remoteDevices = [],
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
  const c = useColors();

  const [page, setPage] = useState<MobileSettingsPage>("landing");
  const [serverUrl, setServerUrl] = useState(
    auth?.endpoint ?? "https://quanta-serve.tailac18c5.ts.net",
  );
  const [authMode, setAuthMode] = useState<"token" | "password">("token");
  const [credential, setCredential] = useState("");
  const [connecting, setConnecting] = useState(false);
  const [migrating, setMigrating] = useState(false);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [nameInput, setNameInput] = useState(deviceName);
  const [scanning, setScanning] = useState(false);
  // The camera reports the same code many times a second; state would update too late.
  const scannedRef = useRef(false);
  const [sectionInput, setSectionInput] = useState(settings.defaultSectionName);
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
      const msg = e instanceof Error ? e.message : "Could not connect to server.";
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
    scannedRef.current = false;
    setScanning(true);
  };

  const updateTheme = (next: ThemePreferences) => {
    onUpdateTheme(next);
    aurora.select(themeSelection(next));
  };
  const confirmDisconnect = () =>
    Alert.alert(
      "Disconnect from this server?",
      "This phone stops syncing until you connect again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Disconnect",
          style: "destructive",
          onPress: () =>
            void onDisconnect().catch(() => onNotify("Could not disconnect.")),
        },
      ],
    );
  const confirmUnlink = (link: Credentials) =>
    Alert.alert(
      `Unlink ${link.desktopName}?`,
      "You’ll need to scan a new code to use Tunnel with it again.",
      [
        { text: "Cancel", style: "cancel" },
        {
          text: "Unlink",
          style: "destructive",
          onPress: () => onUnlinkDesktop(link.serverId),
        },
      ],
    );
  const saveSectionName = () => {
    const name = sectionInput.trim();
    if (!name) setSectionInput(settings.defaultSectionName);
    else if (name !== settings.defaultSectionName)
      onUpdateSettings({ ...settings, defaultSectionName: name });
  };
  const trimmedName = nameInput.trim();
  const canSaveName = Boolean(trimmedName) && trimmedName !== deviceName;
  const canConnect = !connecting && Boolean(serverUrl.trim() && credential.trim());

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
        title: "Server & Sync",
        subtitle: auth
          ? `${auth.endpoint.replace(/^https?:\/\//, "")} · ${syncStatus}`
          : "Not connected. Quanta stay on this phone",
        Icon: Server,
      },
      {
        id: "prism",
        title: "Prism & Projects",
        subtitle: `Drawer on the ${settings.drawerSide} · New quanta in /${settings.defaultSectionName}`,
        Icon: SlidersHorizontal,
      },
      {
        id: "tunnel",
        title: "Tunnel & Linked Desktops",
        subtitle: links.length
          ? links.map((l) => l.desktopName).join(", ")
          : remoteDevices.length
            ? `${remoteDevices.length} remote relay device(s)`
            : "No desktop linked yet",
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
        title: "Backup & Older Data",
        subtitle: migrationSummary?.quantaImported
          ? `Backup / restore · Brought over ${migrationSummary.quantaImported} quanta`
          : "Full JSON/ZIP backup, restore, and legacy migration",
        Icon: Database,
      },
    ];

    return (
      <ScrollView style={styles.scroll} contentContainerStyle={styles.content}>
        <Text style={[styles.heading, c.clearing, { color: c.ink }]}>
          Settings
        </Text>
        <View
          style={[
            styles.listCard,
            {
              backgroundColor: c.paper,
              borderColor: c.hairline,
              boxShadow: c.shadowLift,
            },
          ]}
        >
          {rows.map(({ id, title, subtitle, Icon }, idx) => (
            <Pressable
              key={id}
              accessibilityRole="button"
              onPress={() => setPage(id)}
              style={({ pressed }) => [
                styles.landingRow,
                pressed && { backgroundColor: c.inset },
              ]}
            >
              <Icon size={21} color={c.muted} strokeWidth={1.6} />
              <View
                style={[
                  styles.landingBody,
                  idx < rows.length - 1 && {
                    borderBottomWidth: StyleSheet.hairlineWidth,
                    borderBottomColor: c.line,
                  },
                ]}
              >
                <View style={{ flex: 1, gap: 2 }}>
                  <Text style={[styles.landingTitle, { color: c.ink }]}>{title}</Text>
                  <Text style={[styles.muted, { color: c.muted }]} numberOfLines={1}>
                    {subtitle}
                  </Text>
                </View>
                <ChevronRight size={17} color={c.muted} strokeWidth={1.6} />
              </View>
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
          accessibilityRole="button"
          hitSlop={6}
          onPress={() => setPage("landing")}
          style={[styles.backPill, c.raised]}
        >
          <ArrowLeft size={17} color={c.muted} />
          <Text style={[styles.backText, { color: c.muted }]}>Settings</Text>
        </Pressable>
      </View>
      <Text style={[styles.subHeading, c.clearing, { color: c.ink }]}>
        {page === "server" && "Server & Sync"}
        {page === "prism" && "Prism & Projects"}
        {page === "tunnel" && "Tunnel & Linked Desktops"}
        {page === "appearance" && "Appearance"}
        {page === "data" && "Backup & Older Data"}
      </Text>

      {page === "server" && (
        <View
          style={[
            styles.card,
            {
              backgroundColor: c.paper,
              borderColor: c.hairline,
              boxShadow: c.shadowLift,
            },
          ]}
        >
          <View style={styles.cardHeader}>
            <Text style={[styles.cardTitle, { color: c.ink }]}>
              {auth ? auth.label : "Quanta server"}
            </Text>
            {auth && <Text style={[styles.muted, { color: c.muted }]}>{syncStatus}</Text>}
          </View>

          {auth ? (
            <View style={styles.stack}>
              <Text style={[styles.muted, { color: c.muted }]}>{auth.endpoint}</Text>
              {Boolean(syncDetail) && (
                <Text style={[styles.muted, { color: c.error }]}>{syncDetail}</Text>
              )}
              <Text style={[styles.muted, { color: c.muted }]}>
                Capture API &amp; remote &gt;Device relay are active on this server.
                {remoteDevices.length > 0
                  ? ` ${remoteDevices.length} remote device(s) online.`
                  : ""}
              </Text>
              <View style={styles.rowGap}>
                <Pressable
                  onPress={() => void onSyncNow()}
                  style={[styles.btnSecondary, { borderColor: c.line }]}
                >
                  <RefreshCw size={14} color={c.ink} />
                  <Text style={[styles.btnText, { color: c.ink }]}>Sync now</Text>
                </Pressable>
                <Pressable
                  accessibilityRole="button"
                  onPress={confirmDisconnect}
                  style={styles.btnDanger}
                >
                  <Text style={[styles.btnText, { color: c.error }]}>Disconnect</Text>
                </Pressable>
              </View>
            </View>
          ) : (
            <View style={styles.stack}>
              <Text style={[styles.muted, { color: c.muted }]}>
                Connect to your own Quanta server to keep this phone and your other
                devices in sync, enable remote &gt;Device relay, and drain Capture API items.
              </Text>
              {Boolean(connectError) && (
                <Text style={[styles.muted, { color: c.error }]}>{connectError}</Text>
              )}
              <TextInput
                autoCapitalize="none"
                autoCorrect={false}
                value={serverUrl}
                onChangeText={setServerUrl}
                accessibilityLabel="Server address"
                keyboardType="url"
                placeholder="https://quanta-serve.tailac18c5.ts.net"
                placeholderTextColor={c.muted}
                style={[styles.input, { backgroundColor: c.inset, color: c.ink }]}
              />
              <Segmented
                label="Sign in with"
                value={authMode}
                onChange={(next) => {
                  setAuthMode(next);
                  setCredential("");
                  setConnectError(null);
                }}
                options={[
                  { id: "token", name: "Access token" },
                  { id: "password", name: "Password" },
                ]}
              />
              <TextInput
                secureTextEntry
                autoCapitalize="none"
                autoCorrect={false}
                value={credential}
                onChangeText={setCredential}
                accessibilityLabel={
                  authMode === "password" ? "Server password" : "Access token"
                }
                returnKeyType="go"
                onSubmitEditing={() => void connectServer()}
                placeholder={authMode === "password" ? "Server password" : "Access token"}
                placeholderTextColor={c.muted}
                style={[styles.input, { backgroundColor: c.inset, color: c.ink }]}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityState={{ disabled: !canConnect }}
                disabled={!canConnect}
                onPress={() => void connectServer()}
                style={[
                  styles.btnPrimary,
                  canConnect
                    ? { backgroundColor: c.primary, borderColor: c.primary }
                    : { borderColor: c.line },
                ]}
              >
                <Text
                  style={[styles.btnText, { color: canConnect ? c.onPrimary : c.muted }]}
                >
                  {connecting ? "Connecting…" : "Connect"}
                </Text>
              </Pressable>
            </View>
          )}
        </View>
      )}

      {page === "prism" && (
        <View
          style={[
            styles.card,
            {
              backgroundColor: c.paper,
              borderColor: c.hairline,
              boxShadow: c.shadowLift,
            },
          ]}
        >
          <View style={styles.rowBetween}>
            <View style={{ flex: 1, paddingRight: 10 }}>
              <Text style={[styles.label, { color: c.ink }]}>Project drawer</Text>
              <Text style={[styles.muted, { color: c.muted }]}>
                Which side it opens from on this phone.
              </Text>
            </View>
            <Segmented
              label="Project drawer side"
              style={{ width: 150 }}
              value={settings.drawerSide}
              onChange={(drawerSide) => onUpdateSettings({ ...settings, drawerSide })}
              options={[
                { id: "left", name: "Left" },
                { id: "right", name: "Right" },
              ]}
            />
          </View>

          <View style={styles.stack}>
            <Text style={[styles.label, { color: c.ink }]}>Section for new projects</Text>
            <TextInput
              accessibilityLabel="Section for new projects"
              value={sectionInput}
              onChangeText={setSectionInput}
              onEndEditing={saveSectionName}
              returnKeyType="done"
              placeholder="Ideas"
              placeholderTextColor={c.muted}
              style={[styles.input, { backgroundColor: c.inset, color: c.ink }]}
            />
          </View>

          <View style={styles.rowBetween}>
            <View style={{ flex: 1, paddingRight: 12 }}>
              <Text style={[styles.label, { color: c.ink }]}>
                Include subproject quanta
              </Text>
              <Text style={[styles.muted, { color: c.muted }]}>
                Show quanta from subprojects when you open their parent.
              </Text>
            </View>
            <Switch
              trackColor={{ false: c.inset, true: c.primary }}
              accessibilityLabel="Include subproject quanta"
              thumbColor={settings.includeSubprojectQuanta ? c.paper : c.muted}
              value={settings.includeSubprojectQuanta}
              onValueChange={(v) =>
                onUpdateSettings({ ...settings, includeSubprojectQuanta: v })
              }
            />
          </View>
        </View>
      )}

      {page === "tunnel" && (
        <View
          style={[
            styles.card,
            {
              backgroundColor: c.paper,
              borderColor: c.hairline,
              boxShadow: c.shadowLift,
            },
          ]}
        >
          <View style={styles.rowGap}>
            <TextInput
              value={nameInput}
              onChangeText={setNameInput}
              accessibilityLabel="Phone name"
              placeholder="Phone name"
              placeholderTextColor={c.muted}
              style={[styles.input, { flex: 1, backgroundColor: c.inset, color: c.ink }]}
            />
            <Pressable
              accessibilityRole="button"
              accessibilityState={{ disabled: !canSaveName }}
              disabled={!canSaveName}
              onPress={() => onRenameDevice(nameInput)}
              style={[styles.btnSecondary, { borderColor: c.line }]}
            >
              <Text style={[styles.btnText, { color: canSaveName ? c.ink : c.muted }]}>
                Save
              </Text>
            </Pressable>
          </View>

          {links.map((link) => {
            const paths =
              approvedPathsByServer[link.serverId] ?? link.approvedPaths ?? [];
            return (
              <View key={link.serverId} style={styles.deviceRow}>
                <View style={{ flex: 1 }}>
                  <Text style={[styles.bold, { color: c.ink }]}>{link.desktopName}</Text>
                  <Text style={[styles.muted, { color: c.muted }]}>
                    {statuses[link.serverId] === "connected"
                      ? "Connected"
                      : auth
                        ? "Offline · Remote relay available"
                        : "Not connected"}
                    {paths.length > 0
                      ? ` · Saves to ${paths.map((p) => `/${p}`).join(", ")}`
                      : ""}
                  </Text>
                </View>
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Unlink ${link.desktopName}`}
                  hitSlop={12}
                  onPress={() => confirmUnlink(link)}
                >
                  <Trash2 size={17} color={c.muted} />
                </Pressable>
              </View>
            );
          })}

          {remoteDevices.length > 0 && (
            <View style={styles.stack}>
              <Text style={[styles.label, { color: c.ink }]}>
                Remote &gt;Device relay
              </Text>
              <Text style={[styles.muted, { color: c.muted }]}>
                Reachable via your server when off LAN:{" "}
                {remoteDevices.map((d) => d.deviceName).join(", ")}
              </Text>
            </View>
          )}

          <Pressable
            onPress={() => void openQrScanner()}
            style={[
              styles.btnPrimary,
              { backgroundColor: c.primary, borderColor: c.primary },
            ]}
          >
            <QrCode size={16} color={c.onPrimary} />
            <Text style={[styles.btnText, { color: c.onPrimary }]}>Pair a desktop</Text>
          </Pressable>

          <View style={styles.stack}>
            <Text style={[styles.label, { color: c.ink }]}>Send control</Text>
            <Segmented
              label="Send control position"
              value={sendLayout}
              onChange={onUpdateSendLayout}
              options={[
                { id: "right", name: "Right" },
                { id: "left", name: "Left" },
                { id: "under", name: "Under" },
              ]}
            />
          </View>

          {sendLayout === "under" && (
            <View style={styles.rowBetween}>
              <Text style={[styles.label, { color: c.ink }]}>Send with</Text>
              <Segmented
                label="Send with"
                style={{ width: 170 }}
                value={underControl}
                onChange={onUpdateUnderControl}
                options={[
                  { id: "slider", name: "Slider" },
                  { id: "button", name: "Button" },
                ]}
              />
            </View>
          )}

          <View>
            <Text style={[styles.label, { color: c.ink }]}>
              Send shares straight away
            </Text>
            <Text style={[styles.muted, { color: c.muted }]}>
              Things you share to Quanta from other apps go out without a review first.
            </Text>
          </View>
          {(
            [
              ["text", "Text"],
              ["image", "Images"],
              ["file", "Files"],
            ] as const
          ).map(([kind, name]) => (
            <View key={kind} style={styles.rowBetween}>
              <Text style={[styles.label, { color: c.ink }]}>{name}</Text>
              <Switch
                trackColor={{ false: c.inset, true: c.primary }}
                accessibilityLabel={`Send shared ${name.toLowerCase()} straight away`}
                thumbColor={shareSettings[kind] ? c.paper : c.muted}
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
        <View
          style={[
            styles.card,
            {
              backgroundColor: c.paper,
              borderColor: c.hairline,
              boxShadow: c.shadowLift,
            },
          ]}
        >
          <Text style={[styles.label, { color: c.ink }]}>Theme</Text>
          <Segmented
            label="Theme"
            value={themePrefs.themeId}
            onChange={(themeId) => updateTheme({ ...themePrefs, themeId })}
            options={themes}
          />
          <Text style={[styles.label, { color: c.ink }]}>Mode</Text>
          <Segmented
            label="Mode"
            value={themePrefs.appearance}
            onChange={(appearance) => updateTheme({ ...themePrefs, appearance })}
            options={[
              { id: "light", name: "Light" },
              { id: "dark", name: "Dark" },
              { id: "system", name: "System" },
            ]}
          />

          <Text style={[styles.label, { color: c.ink, marginTop: 8 }]}>App icon</Text>
          <Text style={[styles.muted, { color: c.muted }]}>
            Changes the icon on your home screen and the logo in the app.
          </Text>
          <View style={styles.iconGrid}>
            {MOBILE_APP_ICON_OPTIONS.map((opt) => {
              const selected = (settings.appIcon ?? "quantum") === opt.id;
              return (
                <Pressable
                  key={opt.id}
                  accessibilityRole="radio"
                  accessibilityState={{ checked: selected }}
                  accessibilityLabel={`${opt.label} icon`}
                  onPress={async () => {
                    onUpdateSettings({ ...settings, appIcon: opt.id });
                    try {
                      await setNativeAppIcon(opt.id);
                      onNotify(`App icon set to ${opt.label}.`);
                    } catch {
                      onNotify(
                        "The logo changed here, but the home screen icon could not.",
                      );
                    }
                  }}
                  style={[
                    styles.iconCard,
                    { borderColor: selected ? c.primary : "transparent" },
                  ]}
                >
                  <Image source={opt.source} style={styles.iconPreview} />
                  <Text
                    style={[styles.iconLabel, { color: selected ? c.ink : c.muted }]}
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
          {(onExportBackup || onImportBackup) && (
            <View
              style={[
                styles.card,
                {
                  backgroundColor: c.paper,
                  borderColor: c.hairline,
                  boxShadow: c.shadowLift,
                },
              ]}
            >
              <Text style={[styles.cardTitle, { color: c.ink }]}>
                Full backup &amp; restore
              </Text>
              <Text style={[styles.muted, { color: c.muted }]}>
                Exports every project, sidebar section, section, quanta, route, lock hash,
                binary attachment, theme, icon, and preference. Importing restores the entire app state.
              </Text>
              {onExportBackup && (
                <View style={styles.rowGap}>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void onExportBackup(false)}
                    style={[
                      styles.btnPrimary,
                      { flex: 1, backgroundColor: c.primary, borderColor: c.primary },
                    ]}
                  >
                    <Text style={[styles.btnText, { color: c.onPrimary }]}>
                      Export backup
                    </Text>
                  </Pressable>
                  <Pressable
                    accessibilityRole="button"
                    onPress={() => void onExportBackup(true)}
                    style={[styles.btnSecondary, { borderColor: c.line }]}
                  >
                    <Text style={[styles.btnText, { color: c.ink }]}>ZIP</Text>
                  </Pressable>
                </View>
              )}
              {onImportBackup && (
                <Pressable
                  accessibilityRole="button"
                  onPress={() => void onImportBackup()}
                  style={[styles.btnSecondary, { borderColor: c.line }]}
                >
                  <Text style={[styles.btnText, { color: c.ink }]}>
                    Import / restore backup
                  </Text>
                </Pressable>
              )}
            </View>
          )}

          <View
            style={[
              styles.card,
              {
                backgroundColor: c.paper,
                borderColor: c.hairline,
                boxShadow: c.shadowLift,
              },
            ]}
          >
            <Text style={[styles.cardTitle, { color: c.ink }]}>
              Quanta from the older app
            </Text>
            <Text style={[styles.muted, { color: c.muted }]}>
              {migrationSummary?.quantaImported || migrationSummary?.projectsImported
                ? `Brought over ${migrationSummary.quantaImported} quanta and ${migrationSummary.projectsImported} projects. ${migrationSummary.skippedExisting} were already here.`
                : "Looks for quanta saved by the older app, or before you connected to a server, and copies them in. The originals aren’t changed."}
            </Text>
            {migrationSummary?.errors && migrationSummary.errors.length > 0 && (
              <Text style={[styles.muted, { color: c.error, fontSize: 11.5 }]}>
                Some data could not be read: {migrationSummary.errors.join("; ")}
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              disabled={migrating}
              onPress={async () => {
                setMigrating(true);
                try {
                  await onRunMigration();
                } catch (e) {
                  onNotify(
                    e instanceof Error ? e.message : "Could not read the older data.",
                  );
                } finally {
                  setMigrating(false);
                }
              }}
              style={[styles.btnSecondary, { borderColor: c.line }]}
            >
              <Text style={[styles.btnText, { color: c.ink }]}>
                {migrating ? "Looking…" : "Look again"}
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
              if (scannedRef.current) return;
              try {
                parsePairing(data);
              } catch {
                return;
              }
              scannedRef.current = true;
              setScanning(false);
              void onPairScanned(data);
            }}
          />
          <Pressable
            accessibilityRole="button"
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
  content: { paddingHorizontal: 18, paddingTop: 18, paddingBottom: 44, gap: 16 },
  heading: { ...type.page, alignSelf: "flex-start", paddingHorizontal: 4 },
  subHeader: { flexDirection: "row", alignItems: "center" },
  backPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingLeft: 11,
    paddingRight: 15,
    minHeight: 40,
    borderRadius: 20,
  },
  backText: { fontSize: 13.5, fontFamily: "DMSans_600SemiBold" },
  subHeading: {
    ...type.title,
    alignSelf: "flex-start",
    paddingHorizontal: 4,
    marginTop: -2,
  },
  listCard: { borderRadius: 24, borderWidth: 1, overflow: "hidden" },
  landingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 16,
    paddingLeft: 20,
  },
  landingBody: {
    flex: 1,
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    paddingRight: 16,
    paddingVertical: 17,
  },
  landingTitle: { fontSize: 16.5, fontFamily: "DMSans_500Medium" },
  card: { borderRadius: 24, borderWidth: 1, padding: 20, gap: 18 },
  cardHeader: { flexDirection: "row", alignItems: "center", gap: 8 },
  cardTitle: { fontSize: 16.5, fontFamily: "DMSans_600SemiBold", flex: 1 },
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
  muted: { fontSize: 13.5, fontFamily: "DMSans_400Regular", lineHeight: 19 },
  input: {
    borderRadius: 14,
    paddingHorizontal: 14,
    paddingVertical: 12,
    fontSize: 15,
    fontFamily: "DMSans_400Regular",
  },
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
    paddingVertical: 13,
    paddingHorizontal: 16,
    borderRadius: 999,
    borderWidth: 1,
  },
  btnSecondary: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 999,
    borderWidth: 1,
  },
  btnDanger: {
    alignItems: "center",
    justifyContent: "center",
    paddingVertical: 13,
    paddingHorizontal: 14,
    borderRadius: 14,
  },
  btnText: { fontSize: 14, fontFamily: "DMSans_600SemiBold" },
  deviceRow: {
    flexDirection: "row",
    alignItems: "center",
    minHeight: 48,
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
