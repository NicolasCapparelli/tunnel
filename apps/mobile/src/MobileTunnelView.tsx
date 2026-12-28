import { useMemo, useState } from "react";
import {
  Alert,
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
  ArrowUp,
  Camera,
  Check,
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
import type {
  Attachment,
  ConnectionStatus,
  Credentials,
  Transfer,
} from "@quanta/shared";
import { formatWhen } from "@quanta/shared/feed";
import type { AppIconId } from "@quanta/shared/quanta";
import { getMobileAppIconSource } from "./app-icons";
import { useColors } from "./colors";
import { type } from "./type";
import { saveFile, shareFile } from "./files";
import { Segmented } from "./Segmented";
import SendRail from "./SendRail";
import { PhotoStack, PhotoViewer } from "./DuskPrimitives";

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
  /** Sweeps light across the dotted page. */
  onSheen: () => void;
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
  onSheen,
  onNotify,
}: MobileTunnelViewProps) {
  const c = useColors();

  const [subTab, setSubTab] = useState<"compose" | "history">("compose");
  const [filter, setFilter] = useState<"received" | "sent" | "all">("received");
  const [search, setSearch] = useState("");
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

  const confirmClear = () =>
    Alert.alert(
      "Clear Tunnel history?",
      "This removes every sent and received item from this phone. Files you saved stay where they are.",
      [
        { text: "Cancel", style: "cancel" },
        { text: "Clear", style: "destructive", onPress: onClearHistory },
      ],
    );

  const triggerSend = () => {
    onSheen();
    return onSend();
  };

  const press = ({ pressed }: { pressed: boolean }) => [
    styles.actionBtn,
    pressed && { backgroundColor: c.inset },
  ];

  const composerColumn = (
    <View style={styles.composerCol}>
      <View
        style={[
          styles.composerCard,
          { backgroundColor: c.paper, borderColor: c.hairline, boxShadow: c.shadowLift },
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
          accessibilityLabel="Text to tunnel"
          placeholder="Ready to stochastically appear somewhere else?"
          placeholderTextColor={c.muted}
          style={[styles.input, !draft && type.prompt, { color: c.ink }]}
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
                <Pressable
                  accessibilityRole="button"
                  accessibilityLabel={`Remove ${a.name}`}
                  onPress={() => onRemoveAttachment(idx)}
                  hitSlop={12}
                >
                  <X size={13} color={c.muted} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}
      </View>

      {/* Attach, OCR, Camera, Paste: the classic Tunnel row */}
      <View
        style={[
          styles.actionRow,
          { backgroundColor: c.paper, borderColor: c.hairline, boxShadow: c.shadowLift },
        ]}
      >
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Attach files"
          onPress={onAttach}
          style={press}
        >
          <Paperclip size={25} strokeWidth={1.7} color={c.muted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Scan text with the camera"
          onPress={onOcr}
          style={press}
        >
          <ScanText size={25} strokeWidth={1.7} color={c.muted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Take a photo"
          onPress={onCamera}
          style={press}
        >
          <Camera size={25} strokeWidth={1.7} color={c.muted} />
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Paste from clipboard"
          onPress={onPaste}
          style={press}
        >
          <ClipboardPaste size={25} strokeWidth={1.7} color={c.muted} />
        </Pressable>
      </View>
    </View>
  );

  return (
    <View style={styles.container}>
      {/* Tunnel / History switcher */}
      <Segmented
        label="Tunnel or history"
        value={subTab}
        onChange={setSubTab}
        options={[
          { id: "compose", name: "Tunnel" },
          { id: "history", name: history.length ? `History (${history.length})` : "History" },
        ]}
      />

      {subTab === "compose" ? (
        <View style={styles.composeWrap}>
          {/* Linked Desktop Chips + trailing Linked pill */}
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.chipsRow}
            style={styles.chips}
          >
            {links.map((link) => {
              const selected = destinations.includes(link.serverId);
              const online = statuses[link.serverId] === "connected";
              return (
                <Pressable
                  key={link.serverId}
                  accessibilityRole="checkbox"
                  accessibilityState={{ checked: selected }}
                  accessibilityLabel={`Send to ${link.desktopName}, ${online ? "connected" : "offline"}`}
                  onPress={() => onToggleDestination(link.serverId)}
                  style={[styles.destChip, c.raised]}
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
                  {selected && <Check size={15} strokeWidth={2.4} color={c.ink} />}
                </Pressable>
              );
            })}
            <Pressable
              onPress={onOpenSettings}
              accessibilityRole="button"
              style={[styles.destChip, c.raised]}
            >
              <Text style={[styles.destText, { color: links.length ? c.muted : c.primary }]}>
                {links.length ? "Manage" : "Pair a desktop"}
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
                  accessibilityRole="button"
                  accessibilityState={{ disabled: !canSend }}
                  style={[
                    styles.underBtn,
                    { backgroundColor: canSend ? c.primary : c.inset },
                  ]}
                >
                  <ArrowUp size={20} color={canSend ? c.onPrimary : c.muted} />
                  <Text
                    style={[
                      styles.underBtnText,
                      { color: canSend ? c.onPrimary : c.muted },
                    ]}
                  >
                    {sending ? "Tunneling…" : "Tunnel"}
                  </Text>
                </Pressable>
              ) : (
                <SendRail
                  horizontal
                  ready={canSend}
                  busy={sending}
                  onSend={() => void triggerSend()}
                  c={c}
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
                c={c}
              />
            </View>
          )}
        </View>
      ) : (
        <View style={styles.historyWrap}>
          <View style={styles.filterRow}>
            <Segmented
              label="Show"
              style={{ flex: 1 }}
              value={filter}
              onChange={setFilter}
              options={[
                { id: "received", name: "Received" },
                { id: "sent", name: "Sent" },
                { id: "all", name: "All" },
              ]}
            />
            {history.length > 0 && (
              <Pressable
                accessibilityRole="button"
                accessibilityLabel="Clear Tunnel history"
                onPress={confirmClear}
                style={styles.iconBtn}
              >
                <Trash2 size={18} color={c.muted} />
              </Pressable>
            )}
          </View>

          <View
            style={[styles.searchRow, c.raised]}
          >
            <Search size={15} color={c.muted} />
            <TextInput
              value={search}
              onChangeText={setSearch}
              accessibilityLabel="Search Tunnel history"
              placeholder="Search history…"
              placeholderTextColor={c.muted}
              style={[styles.searchInput, { color: c.ink }]}
            />
          </View>

          <FlatList
            data={filtered}
            keyExtractor={(item) => item.id}
            contentContainerStyle={styles.listContent}
            keyboardShouldPersistTaps="handled"
            ListEmptyComponent={
              <Text style={[styles.empty, c.clearing, { color: c.muted }]}>
                {search.trim()
                  ? "Nothing matches your search."
                  : filter === "received"
                    ? "Nothing received yet."
                    : filter === "sent"
                      ? "Nothing sent yet."
                      : "Nothing here yet."}
              </Text>
            }
            renderItem={({ item, index }) => {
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
                    { backgroundColor: c.paper, borderColor: c.hairline },
                    { boxShadow: index === 0 && !search.trim() ? c.shadowLift : c.shadowTap },
                  ]}
                >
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
                        <View key={`${item.id}-${idx}`} style={styles.fileRow}>
                          <Paperclip size={14} color={c.muted} />
                          <Text
                            style={[styles.fileName, { color: c.ink }]}
                            numberOfLines={1}
                          >
                            {att.name}
                          </Text>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Save ${att.name}`}
                            style={styles.iconBtn}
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
                            <Download size={16} color={c.muted} />
                          </Pressable>
                          <Pressable
                            accessibilityRole="button"
                            accessibilityLabel={`Share ${att.name}`}
                            style={styles.iconBtn}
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

                  <View style={styles.cardFoot}>
                    <Text style={[styles.meta, { color: c.muted }]} numberOfLines={1}>
                      {item.direction === "received" ? "From" : "To"} {item.peer}
                      {item.savePathAlias ? ` /${item.savePathAlias}` : ""}
                      {"   "}
                      {formatWhen(item.createdAt)}
                      {item.status === "pending" ? "   Sending…" : ""}
                      {item.status === "failed" && (
                        <Text style={{ color: c.error }}>{"   Not delivered"}</Text>
                      )}
                    </Text>
                    {item.direction === "sent" && item.status === "failed" && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Send again"
                        onPress={() => void onRetry(item)}
                        style={styles.iconBtn}
                      >
                        <RefreshCw size={16} color={c.ink} />
                      </Pressable>
                    )}
                    {Boolean(item.text) && (
                      <Pressable
                        accessibilityRole="button"
                        accessibilityLabel="Copy text"
                        onPress={() =>
                          void Clipboard.setStringAsync(item.text)
                            .then(() => onNotify("Copied."))
                            .catch(() => onNotify("Could not copy."))
                        }
                        style={styles.iconBtn}
                      >
                        <Copy size={16} color={c.muted} />
                      </Pressable>
                    )}
                  </View>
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
  container: { flex: 1, paddingHorizontal: 14, paddingTop: 12, gap: 10, paddingBottom: 12 },
  composeWrap: { flex: 1, gap: 10 },
  // Reaches the screen edges, so no shadow is cut off.
  chips: { flexGrow: 0, marginHorizontal: -14, marginVertical: -8 },
  chipsRow: { gap: 8, paddingHorizontal: 14, paddingVertical: 10 },
  destChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 14,
    minHeight: 40,
    borderRadius: 999,
  },
  dot: { width: 7, height: 7, borderRadius: 4 },
  destText: { fontSize: 13.5, fontFamily: "DMSans_600SemiBold" },
  railStage: { flex: 1, gap: 10 },
  composerCol: { flex: 1, gap: 10 },
  composerCard: {
    flex: 1,
    position: "relative",
    borderRadius: 28,
    borderWidth: 1,
    padding: 20,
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
    borderRadius: 25,
  },
  stackWrap: { alignItems: "center", paddingBottom: 10 },
  input: {
    flex: 1,
    padding: 0,
    fontSize: 18,
    lineHeight: 27,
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
  actionRow: {
    flexDirection: "row",
    justifyContent: "space-around",
    alignItems: "center",
    height: 60,
    borderRadius: 30,
    borderWidth: 1,
  },
  actionBtn: {
    width: 58,
    height: 46,
    borderRadius: 23,
    alignItems: "center",
    justifyContent: "center",
  },
  underBtn: {
    height: 60,
    borderRadius: 30,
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
    paddingHorizontal: 16,
    borderRadius: 24,
    height: 48,
  },
  searchInput: { flex: 1, fontSize: 15.5, fontFamily: "DMSans_400Regular" },
  listContent: { gap: 12, paddingTop: 4, paddingBottom: 24 },
  empty: { ...type.empty, alignSelf: "center", paddingHorizontal: 8, marginTop: 96 },
  historyCard: {
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 15,
    paddingBottom: 5,
  },
  cardFoot: { flexDirection: "row", alignItems: "center", minHeight: 40, marginRight: -10 },
  meta: { flex: 1, fontSize: 12.5, fontFamily: "DMSans_400Regular" },
  iconBtn: { width: 40, height: 40, alignItems: "center", justifyContent: "center" },
  bodyText: { fontSize: 16, lineHeight: 24, fontFamily: "DMSans_400Regular" },
  attList: { marginRight: -10 },
  fileRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  fileName: { flex: 1, fontSize: 14.5, fontFamily: "DMSans_500Medium" },
});
