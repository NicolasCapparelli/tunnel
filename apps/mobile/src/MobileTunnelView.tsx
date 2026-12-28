import { useMemo, useState } from "react";
import {
  FlatList,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from "react-native";
import {
  ArrowDownLeft,
  ArrowUp,
  ArrowUpRight,
  Camera,
  ClipboardPaste,
  Copy,
  Download,
  Paperclip,
  RefreshCw,
  ScanText,
  Search,
  Share2,
  Trash2,
  X,
} from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import { useAuroraTokens, nativeColor } from "@aurora/react-native";
import type {
  Attachment,
  ConnectionStatus,
  Credentials,
  Transfer,
} from "@quanta/shared";
import type { AppIconId } from "@quanta/shared/quanta";
import { getMobileAppIconSource } from "./app-icons";
import { saveFile, shareFile } from "./files";
import SendRail from "./SendRail";
import { DotField, PhotoStack, PhotoViewer } from "./DuskPrimitives";

interface MobileTunnelViewProps {
  links: readonly Credentials[];
  statuses: Record<string, ConnectionStatus>;
  destinations: readonly string[];
  onToggleDestination: (serverId: string) => void;
  sendLayout: "right" | "left" | "under";
  underControl: "slider" | "button";
  appIcon?: AppIconId;
  draft: string;
  onChangeDraft: (text: string) => void;
  attachments: Attachment[];
  onAttach: () => void;
  onOcr: () => void;
  onCamera: () => void;
  onPaste: () => void;
  onRemoveAttachment: (index: number) => void;
  sending: boolean;
  onSend: () => Promise<void>;
  history: readonly Transfer[];
  onRetry: (t: Transfer) => Promise<void>;
  onClearHistory: () => void;
  onOpenSettings: () => void;
  onNotify: (msg: string) => void;
}

export default function MobileTunnelView({
  links,
  statuses,
  destinations,
  onToggleDestination,
  sendLayout,
  underControl,
  appIcon,
  draft,
  onChangeDraft,
  attachments,
  onAttach,
  onOcr,
  onCamera,
  onPaste,
  onRemoveAttachment,
  sending,
  onSend,
  history,
  onRetry,
  onClearHistory,
  onOpenSettings,
  onNotify,
}: MobileTunnelViewProps) {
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
    error: nativeColor(tokens.error),
  };

  const [subTab, setSubTab] = useState<"compose" | "history">("compose");
  const [filter, setFilter] = useState<"received" | "sent" | "all">("received");
  const [search, setSearch] = useState("");
  const [sheen, setSheen] = useState(0);
  const [viewerPhotos, setViewerPhotos] = useState<Attachment[] | null>(null);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return history.filter((item) => {
      if (filter !== "all" && item.direction !== filter) return false;
      if (!q) return true;
      return (
        item.text.toLowerCase().includes(q) ||
        (item.attachments ?? []).some((a) => a.name.toLowerCase().includes(q))
      );
    });
  }, [history, filter, search]);

  const canSend =
    !sending &&
    destinations.length > 0 &&
    Boolean(draft.trim() || attachments.length > 0);

  const draftPhotos = attachments.filter((a) => a.mimeType.startsWith("image/"));
  const draftFiles = attachments
    .map((a, idx) => ({ a, idx }))
    .filter(({ a }) => !a.mimeType.startsWith("image/"));

  const triggerSend = () => {
    setSheen((s) => s + 1);
    return onSend();
  };

  const composerColumn = (
    <View style={styles.composerCol}>
      <View
        style={[
          styles.composerCard,
          { backgroundColor: c.paper, borderColor: c.line },
        ]}
      >
        {!draft && attachments.length === 0 && (
          <View pointerEvents="none" style={styles.emptyLogoWrap}>
            <Image
              source={getMobileAppIconSource(appIcon)}
              style={styles.emptyLogoImg}
            />
          </View>
        )}

        {draftPhotos.length > 0 && (
          <View style={styles.stackWrap}>
            <PhotoStack
              photos={draftPhotos}
              composer
              large={!draft.trim()}
              onOpen={() => setViewerPhotos(draftPhotos)}
              onRemove={(photo) => {
                const idx = attachments.indexOf(photo);
                if (idx >= 0) onRemoveAttachment(idx);
              }}
            />
          </View>
        )}

        <TextInput
          multiline
          textAlignVertical="top"
          value={draft}
          onChangeText={onChangeDraft}
          placeholder="Ready to stochastically appear somewhere else?"
          placeholderTextColor={c.muted}
          style={[styles.input, { color: c.ink }]}
        />

        {draftFiles.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.attRow}
            style={{ flexGrow: 0 }}
          >
            {draftFiles.map(({ a, idx }) => (
              <View
                key={`${a.name}-${idx}`}
                style={[styles.attChip, { backgroundColor: c.inset }]}
              >
                <Paperclip size={13} color={c.muted} />
                <Text
                  style={[styles.attName, { color: c.ink }]}
                  numberOfLines={1}
                >
                  {a.name}
                </Text>
                <Pressable onPress={() => onRemoveAttachment(idx)} hitSlop={8}>
                  <X size={13} color={c.muted} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}
      </View>

      {/* Four equal 60dp icon buttons: Attach, OCR, Camera, Paste (classic Tunnel row) */}
      <View style={styles.actionRow}>
        <Pressable
          accessibilityLabel="Attach files"
          onPress={onAttach}
          style={[styles.actionBtn, { backgroundColor: c.paper, borderColor: c.line }]}
        >
          <Paperclip size={21} color={c.ink} />
        </Pressable>
        <Pressable
          accessibilityLabel="Scan text with OCR"
          onPress={onOcr}
          style={[styles.actionBtn, { backgroundColor: c.paper, borderColor: c.line }]}
        >
          <ScanText size={21} color={c.ink} />
        </Pressable>
        <Pressable
          accessibilityLabel="Take photo"
          onPress={onCamera}
          style={[styles.actionBtn, { backgroundColor: c.paper, borderColor: c.line }]}
        >
          <Camera size={21} color={c.ink} />
        </Pressable>
        <Pressable
          accessibilityLabel="Paste from clipboard"
          onPress={onPaste}
          style={[styles.actionBtn, { backgroundColor: c.paper, borderColor: c.line }]}
        >
          <ClipboardPaste size={21} color={c.ink} />
        </Pressable>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      <DotField
        trigger={sheen}
        ink={c.ink}
        accent={c.primary}
      />

      {/* Tunnel / History switcher */}
      <View style={[styles.subSwitch, { backgroundColor: c.deep }]}>
        {(["compose", "history"] as const).map((k) => (
          <Pressable
            key={k}
            onPress={() => setSubTab(k)}
            style={[
              styles.subBtn,
              subTab === k && { backgroundColor: c.paper },
            ]}
          >
            <Text
              style={[
                styles.subText,
                { color: subTab === k ? c.primary : c.muted },
              ]}
            >
              {k === "compose" ? "Tunnel" : `History (${history.length})`}
            </Text>
          </Pressable>
        ))}
      </View>

      {subTab === "compose" ? (
        <View style={styles.composeWrap}>
          {/* Linked Desktop Chips + trailing Linked pill */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsRow}
            style={{ flexGrow: 0 }}
          >
            {links.map((link) => {
              const selected = destinations.includes(link.serverId);
              const online = statuses[link.serverId] === "connected";
              return (
                <Pressable
                  key={link.serverId}
                  onPress={() => onToggleDestination(link.serverId)}
                  style={[
                    styles.destChip,
                    {
                      backgroundColor: selected ? c.paper : c.deep,
                      borderColor: selected ? c.primary : c.line,
                    },
                  ]}
                >
                  <View
                    style={[
                      styles.dot,
                      { backgroundColor: online ? c.primary : c.line },
                    ]}
                  />
                  <Text
                    style={[
                      styles.destText,
                      { color: selected ? c.ink : c.muted },
                    ]}
                  >
                    {link.desktopName}
                  </Text>
                </Pressable>
              );
            })}
            <Pressable
              onPress={onOpenSettings}
              style={[
                styles.destChip,
                { backgroundColor: c.deep, borderColor: c.line },
              ]}
            >
              <Text style={[styles.destText, { color: c.primary }]}>
                {links.length ? "Linked" : "Pair desktop"}
              </Text>
            </Pressable>
          </ScrollView>

          {sendLayout === "under" ? (
            <View style={{ flex: 1, gap: 10 }}>
              {composerColumn}
              {underControl === "button" ? (
                <Pressable
                  disabled={!canSend}
                  onPress={() => void triggerSend()}
                  style={[
                    styles.underBtn,
                    { backgroundColor: c.primary, opacity: canSend ? 1 : 0.45 },
                  ]}
                >
                  <ArrowUp size={20} color={c.onPrimary} />
                  <Text style={[styles.underBtnText, { color: c.onPrimary }]}>
                    {sending ? "Tunneling…" : "Tunnel"}
                  </Text>
                </Pressable>
              ) : (
                <SendRail
                  horizontal
                  ready={canSend}
                  busy={sending}
                  onSend={() => void triggerSend()}
                  onUse={() => setSheen((s) => s + 1)}
                  c={{
                    primary: c.primary,
                    onPrimary: c.onPrimary,
                    line: c.line,
                    paper: c.paper,
                    muted: c.muted,
                  }}
                />
              )}
            </View>
          ) : (
            <View
              style={[
                styles.railStage,
                {
                  flexDirection: sendLayout === "left" ? "row-reverse" : "row",
                },
              ]}
            >
              {composerColumn}
              <SendRail
                ready={canSend}
                busy={sending}
                onSend={() => void triggerSend()}
                onUse={() => setSheen((s) => s + 1)}
                c={{
                  primary: c.primary,
                  onPrimary: c.onPrimary,
                  line: c.line,
                  paper: c.paper,
                  muted: c.muted,
                }}
              />
            </View>
          )}
        </View>
      ) : (
        <View style={styles.historyWrap}>
          <View style={styles.filterRow}>
            <View style={[styles.subSwitch, { backgroundColor: c.deep, flex: 1 }]}>
              {(["received", "sent", "all"] as const).map((tab) => (
                <Pressable
                  key={tab}
                  onPress={() => setFilter(tab)}
                  style={[
                    styles.subBtn,
                    filter === tab && { backgroundColor: c.paper },
                  ]}
                >
                  <Text
                    style={[
                      styles.subText,
                      { color: filter === tab ? c.primary : c.muted },
                    ]}
                  >
                    {tab[0].toUpperCase() + tab.slice(1)}
                  </Text>
                </Pressable>
              ))}
            </View>
            {history.length > 0 && (
              <Pressable onPress={onClearHistory} style={{ padding: 8 }}>
                <Trash2 size={18} color={c.muted} />
              </Pressable>
            )}
          </View>

          <View
            style={[
              styles.searchRow,
              { backgroundColor: c.deep, borderColor: c.line },
            ]}
          >
            <Search size={15} color={c.muted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              placeholder="Search Tunnel history…"
              placeholderTextColor={c.muted}
              style={[styles.searchInput, { color: c.ink }]}
            />
          </View>

          <FlatList
            data={filtered}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            ListEmptyComponent={
              <Text style={[styles.empty, { color: c.muted }]}>
                No Tunnel transfers yet.
              </Text>
            }
            renderItem={({ item }) => {
              const photos = (item.attachments ?? []).filter((a) =>
                a.mimeType.startsWith("image/"),
              );
              const files = (item.attachments ?? []).filter(
                (a) => !a.mimeType.startsWith("image/"),
              );

              return (
                <View
                  style={[
                    styles.historyCard,
                    { backgroundColor: c.paper, borderColor: c.line },
                  ]}
                >
                  <View style={styles.cardTop}>
                    <View style={styles.metaRow}>
                      {item.direction === "received" ? (
                        <ArrowDownLeft size={14} color={c.primary} />
                      ) : (
                        <ArrowUpRight size={14} color={c.muted} />
                      )}
                      <Text style={[styles.meta, { color: c.muted }]}>
                        {item.peer} ·{" "}
                        {new Date(item.createdAt).toLocaleTimeString([], {
                          hour: "numeric",
                          minute: "2-digit",
                        })}
                        {item.savePathAlias ? ` · /${item.savePathAlias}` : ""}
                        {item.status === "failed" ? " · Failed" : ""}
                      </Text>
                    </View>
                    <View style={styles.iconActions}>
                      {item.direction === "sent" && item.status === "failed" && (
                        <Pressable onPress={() => void onRetry(item)} hitSlop={8}>
                          <RefreshCw size={16} color={c.primary} />
                        </Pressable>
                      )}
                      {Boolean(item.text) && (
                        <Pressable
                          onPress={async () => {
                            await Clipboard.setStringAsync(item.text);
                            onNotify("Copied.");
                          }}
                          hitSlop={8}
                        >
                          <Copy size={16} color={c.muted} />
                        </Pressable>
                      )}
                    </View>
                  </View>

                  {Boolean(item.text) && (
                    <Text selectable style={[styles.bodyText, { color: c.ink }]}>
                      {item.text}
                    </Text>
                  )}

                  {photos.length > 0 && (
                    <View style={{ paddingVertical: 4 }}>
                      <PhotoStack
                        photos={photos}
                        onOpen={() => setViewerPhotos(photos)}
                      />
                    </View>
                  )}

                  {files.length > 0 && (
                    <View style={styles.attList}>
                      {files.map((att, idx) => (
                        <View
                          key={`${item.id}-${idx}`}
                          style={[styles.fileRow, { backgroundColor: c.inset }]}
                        >
                          <Paperclip size={14} color={c.muted} />
                          <Text
                            style={[styles.fileName, { color: c.ink }]}
                            numberOfLines={1}
                          >
                            {att.name}
                          </Text>
                          <Pressable
                            hitSlop={8}
                            onPress={async () => {
                              try {
                                await saveFile(att);
                                onNotify(`Saved ${att.name}.`);
                              } catch (e) {
                                onNotify(
                                  e instanceof Error ? e.message : "Save failed.",
                                );
                              }
                            }}
                          >
                            <Download size={16} color={c.primary} />
                          </Pressable>
                          <Pressable
                            hitSlop={8}
                            onPress={() =>
                              void shareFile(att).catch((e) =>
                                onNotify(
                                  e instanceof Error ? e.message : "Share failed.",
                                ),
                              )
                            }
                          >
                            <Share2 size={16} color={c.muted} />
                          </Pressable>
                        </View>
                      ))}
                    </View>
                  )}
                </View>
              );
            }}
          />
        </View>
      )}

      {viewerPhotos && (
        <PhotoViewer
          photos={viewerPhotos}
          onClose={() => setViewerPhotos(null)}
          onMessage={onNotify}
        />
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  container: { flex: 1, paddingHorizontal: 14, gap: 10, paddingBottom: 10 },
  subSwitch: { flexDirection: "row", padding: 4, borderRadius: 12 },
  subBtn: { flex: 1, paddingVertical: 8, borderRadius: 9, alignItems: "center" },
  subText: { fontSize: 13.5, fontFamily: "DMSans_600SemiBold" },
  composeWrap: { flex: 1, gap: 10 },
  chipsRow: { gap: 8, paddingVertical: 2 },
  destChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 999,
    borderWidth: 1,
  },
  dot: { width: 8, height: 8, borderRadius: 4 },
  destText: { fontSize: 13.5, fontFamily: "DMSans_600SemiBold" },
  railStage: { flex: 1, gap: 10 },
  composerCol: { flex: 1, gap: 10 },
  composerCard: {
    flex: 1,
    position: "relative",
    borderRadius: 22,
    borderWidth: 1,
    overflow: "hidden",
    padding: 14,
  },
  emptyLogoWrap: {
    position: "absolute",
    top: 0,
    left: 0,
    right: 0,
    bottom: 0,
    alignItems: "center",
    justifyContent: "center",
  },
  emptyLogoImg: {
    width: 104,
    height: 104,
    borderRadius: 24,
    opacity: 0.24,
  },
  stackWrap: { alignItems: "center", paddingBottom: 10 },
  input: {
    flex: 1,
    fontSize: 16,
    lineHeight: 24,
    fontFamily: "DMSans_400Regular",
  },
  attRow: { paddingTop: 8, gap: 8 },
  attChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 10,
  },
  attName: { maxWidth: 130, fontSize: 12.5, fontFamily: "DMSans_500Medium" },
  actionRow: { flexDirection: "row", gap: 8 },
  actionBtn: {
    flex: 1,
    height: 60,
    borderRadius: 16,
    borderWidth: 1,
    alignItems: "center",
    justifyContent: "center",
  },
  underBtn: {
    height: 54,
    borderRadius: 16,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "center",
    gap: 8,
  },
  underBtnText: { fontSize: 15.5, fontFamily: "DMSans_700Bold" },
  historyWrap: { flex: 1, gap: 10 },
  filterRow: { flexDirection: "row", alignItems: "center", gap: 8 },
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
  empty: { textAlign: "center", paddingTop: 40, fontSize: 14.5, fontFamily: "DMSans_400Regular" },
  historyCard: { borderRadius: 16, borderWidth: 1, padding: 14, gap: 9 },
  cardTop: { flexDirection: "row", justifyContent: "space-between", alignItems: "center" },
  metaRow: { flexDirection: "row", alignItems: "center", gap: 6, flex: 1 },
  meta: { fontSize: 12, fontFamily: "DMSans_400Regular" },
  iconActions: { flexDirection: "row", gap: 12 },
  bodyText: { fontSize: 15, lineHeight: 22, fontFamily: "DMSans_400Regular" },
  attList: { gap: 6 },
  fileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 9,
    borderRadius: 10,
  },
  fileName: { flex: 1, fontSize: 13, fontFamily: "DMSans_500Medium" },
});
