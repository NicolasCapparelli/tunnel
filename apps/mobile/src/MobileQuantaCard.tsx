import { memo, useEffect, useState } from "react";
import {
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import {
  CheckCircle2,
  CheckSquare,
  Circle,
  Code2,
  Flame,
  HelpCircle,
  Lightbulb,
  Link2,
  MoreHorizontal,
  Paperclip,
  Pin,
  Scale,
} from "lucide-react-native";
import type { QuantaAttachment, QuantaKind, QuantaRecord } from "@quanta/shared/quanta";
import { formatWhen } from "@quanta/shared/feed";
import { formatDurationShort } from "@quanta/shared/routing";
import { useColors } from "./colors";
import MobileMarkdownContent from "./MobileMarkdownContent";

const LONG_TEXT = 700;

export interface RouteChip {
  id: string;
  projectId: string;
  sectionId: string;
  label: string;
}

export interface QuantaCardActions {
  onMenu: (item: QuantaRecord) => void;
  onPhotos: (photos: readonly QuantaAttachment[], index: number) => void;
  onFile: (file: QuantaAttachment) => void;
  resolveUri: (att: QuantaAttachment) => Promise<string | null>;
  onToggleCheckbox?: (item: QuantaRecord, nextText: string) => void;
  onCopyCode?: (code: string) => void;
  onCompleteTask?: (item: QuantaRecord) => void;
  onNavigateToRoute?: (projectId: string, sectionId: string) => void;
  onToggleTriageSelect?: (id: string) => void;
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

/** One quanta: its text first, everything about it small and quiet underneath. */
export const MobileQuantaCard = memo(function MobileQuantaCard({
  item,
  places,
  routeChips,
  latest,
  nowTick,
  triageMode = false,
  triageSelected = false,
  actions,
}: {
  item: QuantaRecord;
  /** Already joined, so an unchanged card can skip rendering. */
  places: string;
  routeChips?: readonly RouteChip[];
  latest: boolean;
  nowTick?: number;
  triageMode?: boolean;
  triageSelected?: boolean;
  actions: QuantaCardActions;
}) {
  const c = useColors();
  const [showAll, setShowAll] = useState(false);
  const photos = item.attachments.filter((a) => a.kind === "image");
  const files = item.attachments.filter((a) => a.kind !== "image");
  const isLong = item.text.length > LONG_TEXT;
  const displayText =
    isLong && !showAll ? `${item.text.slice(0, LONG_TEXT).trimEnd()}…` : item.text;

  const badge = kindBadgeInfo(item.kind);
  const remainingMs =
    item.expiresAt && nowTick && item.expiresAt > nowTick
      ? item.expiresAt - nowTick
      : item.expiresAt && item.expiresAt > Date.now()
        ? item.expiresAt - Date.now()
        : null;

  const showTopStrip =
    triageMode || item.kind === "task" || Boolean(item.pinned) || Boolean(badge);

  return (
    <View
      style={[
        styles.card,
        {
          backgroundColor: c.paper,
          borderColor: triageSelected
            ? c.primary
            : badge
              ? `${badge.color}55`
              : c.hairline,
          // Every quanta is a card; the latest stands a little higher.
          boxShadow: latest ? c.shadowLift : c.shadowTap,
        },
      ]}
    >
      {showTopStrip && (
        <View style={styles.topStrip}>
          {triageMode && actions.onToggleTriageSelect && (
            <Pressable
              hitSlop={10}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: triageSelected }}
              accessibilityLabel="Select quanta for triage"
              onPress={() => actions.onToggleTriageSelect?.(item.id)}
            >
              {triageSelected ? (
                <CheckCircle2 size={18} color={c.primary} />
              ) : (
                <Circle size={18} color={c.muted} />
              )}
            </Pressable>
          )}
          {item.kind === "task" && actions.onCompleteTask && (
            <Pressable
              hitSlop={10}
              accessibilityRole="button"
              accessibilityLabel="Check off task"
              onPress={() => actions.onCompleteTask?.(item)}
            >
              <Circle size={18} color={c.primary} />
            </Pressable>
          )}
          {item.pinned && (
            <View style={[styles.kindPill, { backgroundColor: "#f0c67a22" }]}>
              <Pin size={10} color="#f0c67a" />
            </View>
          )}
          {badge && (
            <View
              style={[styles.kindPill, { backgroundColor: `${badge.color}22` }]}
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
      )}

      {Boolean(item.text) && (
        <MobileMarkdownContent
          text={displayText}
          sourceText={item.text}
          latest={latest}
          onToggleCheckbox={
            actions.onToggleCheckbox
              ? (nextText) => actions.onToggleCheckbox?.(item, nextText)
              : undefined
          }
          onCopyCode={actions.onCopyCode}
        />
      )}
      {isLong && (
        <Pressable
          accessibilityRole="button"
          hitSlop={10}
          onPress={() => setShowAll((v) => !v)}
          style={styles.showAll}
        >
          <Text style={[styles.meta, { color: c.muted }]}>
            {showAll ? "Show less" : "Show all"}
          </Text>
        </Pressable>
      )}

      {photos.length > 0 && (
        <ScrollView
          horizontal
          showsHorizontalScrollIndicator={false}
          contentContainerStyle={styles.photos}
        >
          {photos.map((photo, index) => (
            <Photo
              key={photo.id}
              photo={photo}
              resolveUri={actions.resolveUri}
              onOpen={() => actions.onPhotos(photos, index)}
            />
          ))}
        </ScrollView>
      )}

      {files.map((file) => (
        <Pressable
          key={file.id}
          accessibilityRole="button"
          accessibilityLabel={`Share ${file.name}`}
          onPress={() => actions.onFile(file)}
          style={styles.file}
        >
          <Paperclip size={14} color={c.muted} />
          <Text style={[styles.fileName, { color: c.ink }]} numberOfLines={1}>
            {file.name}
          </Text>
        </Pressable>
      ))}

      {routeChips && routeChips.length > 0 && actions.onNavigateToRoute && (
        <View style={styles.routesWrap}>
          {routeChips.map((chip) => (
            <Pressable
              key={chip.id}
              accessibilityRole="button"
              accessibilityLabel={`Open ${chip.label}`}
              onPress={() =>
                actions.onNavigateToRoute?.(chip.projectId, chip.sectionId)
              }
              style={({ pressed }) => [
                styles.routeChip,
                { backgroundColor: c.inset },
                pressed && { opacity: 0.7 },
              ]}
            >
              <Text style={[styles.routeChipText, { color: c.primary }]}>
                {chip.label}
              </Text>
            </Pressable>
          ))}
        </View>
      )}

      <View style={styles.footer}>
        <Text style={[styles.meta, { color: c.muted }]} numberOfLines={1}>
          {formatWhen(item.createdAt)}
          {places && !(routeChips && routeChips.length > 0) ? `   ${places}` : ""}
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Quanta options"
          hitSlop={8}
          onPress={() => actions.onMenu(item)}
          style={styles.more}
        >
          <MoreHorizontal size={17} color={c.muted} />
        </Pressable>
      </View>
    </View>
  );
});

function Photo({
  photo,
  resolveUri,
  onOpen,
}: {
  photo: QuantaAttachment;
  resolveUri: QuantaCardActions["resolveUri"];
  onOpen: () => void;
}) {
  const [uri, setUri] = useState<string | null | undefined>(undefined);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    let live = true;
    void resolveUri(photo).then((found) => {
      if (live) setUri(found);
    });
    return () => {
      live = false;
    };
  }, [photo.blobId, resolveUri, attempt]);
  return (
    <Pressable
      accessibilityRole="imagebutton"
      accessibilityLabel={uri ? `Open ${photo.name}` : `Load ${photo.name} again`}
      onPress={() => {
        if (uri) onOpen();
        else if (uri === null) {
          setUri(undefined);
          setAttempt((n) => n + 1);
        }
      }}
      style={styles.print}
    >
      {uri ? (
        <Image source={{ uri }} style={styles.printImage} />
      ) : (
        <Text style={styles.printNote}>
          {uri === null ? "Not synced yet.\nTap to try again" : "Loading…"}
        </Text>
      )}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  card: {
    borderRadius: 22,
    borderWidth: 1,
    paddingHorizontal: 18,
    paddingTop: 13,
    paddingBottom: 4,
  },
  topStrip: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 6,
    marginBottom: 6,
  },
  kindPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    paddingVertical: 2.5,
    borderRadius: 999,
  },
  kindPillText: {
    fontSize: 11,
    fontFamily: "DMSans_600SemiBold",
  },
  showAll: { alignSelf: "flex-start", paddingTop: 8 },
  photos: { gap: 10, paddingVertical: 8 },
  print: {
    width: 138,
    height: 138,
    padding: 5,
    borderRadius: 6,
    backgroundColor: "#f7f4ec",
    alignItems: "center",
    justifyContent: "center",
  },
  printImage: { width: "100%", height: "100%", borderRadius: 3 },
  printNote: {
    color: "#5f5a50",
    fontSize: 12,
    lineHeight: 17,
    textAlign: "center",
    fontFamily: "DMSans_400Regular",
  },
  file: { flexDirection: "row", alignItems: "center", gap: 8, minHeight: 40 },
  fileName: { flexShrink: 1, fontSize: 14.5, fontFamily: "DMSans_500Medium" },
  routesWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 6,
    paddingTop: 8,
  },
  routeChip: {
    paddingHorizontal: 9,
    paddingVertical: 3.5,
    borderRadius: 999,
  },
  routeChipText: {
    fontSize: 12,
    fontFamily: "DMSans_500Medium",
  },
  footer: { flexDirection: "row", alignItems: "center", minHeight: 34 },
  meta: { flexShrink: 1, fontSize: 12.5, fontFamily: "DMSans_400Regular" },
  more: { marginLeft: "auto", padding: 7, marginRight: -7 },
});
