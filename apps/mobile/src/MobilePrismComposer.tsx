import { useMemo, useRef, useState } from "react";
import {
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
  CheckSquare,
  ClipboardPaste,
  Code2,
  Flame,
  Folder,
  FolderPlus,
  HelpCircle,
  Lightbulb,
  Link2,
  Monitor,
  Paperclip,
  Pin,
  Plus,
  Scale,
  ScanText,
  Slash,
  Sparkles,
  X,
} from "lucide-react-native";
import type { Attachment } from "@quanta/shared";
import { handleMobileListAutoContinue } from "@quanta/shared/list-editing";
import {
  detectActiveTrigger,
  findContextProjectForSection,
  getAutocompleteOptions,
  resolveComposerSegments,
  type AutocompleteOption,
  type ComposerSegment,
  type DefaultProjectTarget,
  type ResolvedQuantaPlan,
  type RoutingCatalog,
  type RoutingPill,
} from "@quanta/shared/routing";
import { useColors } from "./colors";
import { type } from "./type";

let mobilePillSeq = 1;

export interface MobilePrismComposerProps {
  catalog: RoutingCatalog;
  text: string;
  onChangeText: (next: string) => void;
  pills: RoutingPill[];
  onChangePills: (next: RoutingPill[]) => void;
  attachments: Attachment[];
  busy: boolean;
  defaultTarget?: (DefaultProjectTarget & { projectName: string }) | null;
  compact?: boolean;
  recentTargets?: ReadonlyArray<Omit<RoutingPill, "id">>;
  onTypingPulse?: (dir: 1 | -1) => void;
  onAttach: () => void;
  onOcr: () => void;
  onCamera: () => void;
  onPaste: () => void;
  onRemoveAttachment: (index: number) => void;
  onInspectPill?: (pill: RoutingPill) => void;
  /** Resolves to false when nothing was sent; the draft then stays. */
  onSubmit: (plan: ResolvedQuantaPlan) => Promise<boolean>;
}

export default function MobilePrismComposer({
  catalog,
  text,
  onChangeText,
  pills,
  onChangePills,
  attachments,
  busy,
  defaultTarget = null,
  compact = false,
  recentTargets = [],
  onTypingPulse,
  onAttach,
  onOcr,
  onCamera,
  onPaste,
  onRemoveAttachment,
  onInspectPill,
  onSubmit,
}: MobilePrismComposerProps) {
  const c = useColors();

  const inputRef = useRef<TextInput | null>(null);
  const [cursorEnd, setCursorEnd] = useState(text.length);
  // Set only to move the cursor after a mid-text insertion; the input owns it otherwise.
  const [placeCursor, setPlaceCursor] = useState<number | null>(null);

  const handleTextChange = (nextText: string) => {
    if (busy) return; // The draft being sent is cleared when it lands.
    const autoList = handleMobileListAutoContinue(text, nextText, cursorEnd);
    if (autoList) {
      setCursorEnd(autoList.cursor);
      if (autoList.cursor < autoList.text.length) {
        setPlaceCursor(autoList.cursor);
      }
      onChangeText(autoList.text);
      onTypingPulse?.(1);
      return;
    }
    const delta = nextText.length - text.length;
    // Update cursor synchronously so autocomplete never lags behind onSelectionChange
    setCursorEnd((prev) => Math.max(0, Math.min(nextText.length, prev + delta)));
    onChangeText(nextText);
    if (delta !== 0) {
      onTypingPulse?.(delta < 0 ? -1 : 1);
    }
  };

  const insertDirectPill = (draft: Omit<RoutingPill, "id">) => {
    const pill: RoutingPill = {
      id: `mpill-${mobilePillSeq++}`,
      ...draft,
    };
    onChangePills([...pills, pill]);
    onTypingPulse?.(1);
    inputRef.current?.focus();
  };

  // Combine selected real pills + body text into routing segments
  const segments = useMemo<ComposerSegment[]>(() => {
    const out: ComposerSegment[] = pills.map((pill) => ({ kind: "pill", pill }));
    if (text) out.push({ kind: "text", text });
    return out;
  }, [pills, text]);

  const plan = useMemo(
    () => resolveComposerSegments(segments, catalog, defaultTarget),
    [segments, catalog, defaultTarget],
  );

  const trigger = useMemo(
    () => detectActiveTrigger(text, Math.min(cursorEnd, text.length)),
    [text, cursorEnd],
  );

  const contextProject = useMemo(() => {
    if (trigger?.sigil !== "/" && trigger?.sigil !== "#") return null;
    return (
      findContextProjectForSection(pills, pills) ??
      (defaultTarget
        ? {
            id: "ctx-default",
            sigil: "@" as const,
            displayLabel: defaultTarget.projectName,
            tokenText: `@${defaultTarget.projectName}`,
            projectId: defaultTarget.projectId,
          }
        : null)
    );
  }, [trigger, pills, defaultTarget]);

  const options = useMemo(
    () => (trigger ? getAutocompleteOptions(trigger, catalog, contextProject) : []),
    [trigger, catalog, contextProject],
  );

  const insertOption = (opt: AutocompleteOption) => {
    if (!trigger) return;
    const pill: RoutingPill = {
      id: `mpill-${mobilePillSeq++}`,
      ...opt.pill,
    };

    // Strip the typed @query / /query / &query / >query cleanly out of the text input
    // and promote it into a real rounded pill chip inside the composer!
    const before = text.slice(0, trigger.start);
    const after = text.slice(trigger.end).replace(/^ +/, "");
    const joined =
      before && after && !/\s$/.test(before) ? `${before} ${after}` : `${before}${after}`;
    const nextText = joined.replace(/^ +/, "");
    const cursor = nextText.length - after.length;

    onChangePills([...pills, pill]);
    onChangeText(nextText);
    setCursorEnd(cursor);
    if (after) setPlaceCursor(cursor);
    onTypingPulse?.(1);
    inputRef.current?.focus();
  };

  const removePill = (pillId: string) => {
    onChangePills(pills.filter((p) => p.id !== pillId));
    onTypingPulse?.(-1);
  };

  const hasContent = Boolean(plan.cleanText.trim() || attachments.length > 0);
  const canSend = hasContent && !busy;

  const handleSubmit = async () => {
    if (!canSend || !(await onSubmit(plan))) return;
    onChangePills([]);
    onChangeText("");
    setCursorEnd(0);
  };

  const placeholder = pills.length
    ? "Write your quanta…"
    : defaultTarget
      ? `Add to ${defaultTarget.projectName}${
          defaultTarget.sectionId ? ` /${defaultTarget.sectionName}` : ""
        }…`
      : compact
        ? "Add to Singularity…"
        : "What’s on your mind?";

  const tools = [
    { label: "Attach files", Icon: Paperclip, onPress: onAttach },
    { label: "Scan text", Icon: ScanText, onPress: onOcr },
    { label: "Take photo", Icon: Camera, onPress: onCamera },
    { label: "Paste", Icon: ClipboardPaste, onPress: onPaste },
  ];

  const pillAccent = (pill: RoutingPill) => {
    if (pill.sigil === "&") {
      if (pill.pinQuanta) return "#f0c67a";
      if (pill.quantaKind === "ephemeral") return "#f59e6b";
      if (pill.quantaKind === "decision") return "#9ec5ff";
      if (pill.quantaKind === "question") return "#e5b8f4";
      if (pill.quantaKind === "idea") return "#f0c67a";
      if (pill.quantaKind === "snippet") return "#7bd4ff";
      return c.primary;
    }
    return c.primary;
  };

  const renderPillIcon = (pill: RoutingPill, color: string) => {
    if (pill.sigil === "/" || pill.sigil === "#") return <Slash size={12} color={color} />;
    if (pill.sigil === ">") return <Monitor size={12} color={color} />;
    if (pill.sigil === "&") {
      if (pill.pinQuanta) return <Pin size={12} color={color} />;
      if (pill.quantaKind === "task") return <CheckSquare size={12} color={color} />;
      if (pill.quantaKind === "ephemeral") return <Flame size={12} color={color} />;
      if (pill.quantaKind === "decision") return <Scale size={12} color={color} />;
      if (pill.quantaKind === "question") return <HelpCircle size={12} color={color} />;
      if (pill.quantaKind === "idea") return <Lightbulb size={12} color={color} />;
      if (pill.quantaKind === "snippet") return <Code2 size={12} color={color} />;
      return <Link2 size={12} color={color} />;
    }
    if (pill.isSingularity) return <Sparkles size={12} color={color} />;
    return <Folder size={12} color={color} />;
  };

  return (
    <View style={styles.wrap}>
      {trigger && options.length > 0 && (
        <View
          style={[
            styles.autocomplete,
            { backgroundColor: c.paper, borderColor: c.hairline, boxShadow: c.shadowLift },
          ]}
        >
          <Text style={[styles.acHeader, { color: c.muted }]}>
            {trigger.sigil === "@"
              ? "Projects"
              : trigger.sigil === ">"
                ? "Devices"
                : trigger.sigil === "&"
                  ? "Quanta types"
                  : contextProject
                    ? `Sections in ${contextProject.displayLabel}`
                    : "Sections"}
          </Text>
          <ScrollView
            keyboardShouldPersistTaps="always"
            style={styles.acScroll}
            nestedScrollEnabled
          >
            {options.map((opt) => {
              const detail = optionDetail(opt);
              return (
                <Pressable
                  key={opt.id}
                  accessibilityRole="button"
                  onPress={() => insertOption(opt)}
                  style={({ pressed }) => [
                    styles.acRow,
                    pressed && { backgroundColor: c.inset },
                  ]}
                >
                  {renderOptionIcon(opt, c.muted, c.primary)}
                  <Text style={[styles.acTitle, { color: c.ink }]} numberOfLines={1}>
                    {optionTitle(opt)}
                  </Text>
                  {Boolean(detail) && (
                    <Text style={[styles.acDetail, { color: c.muted }]} numberOfLines={1}>
                      {detail}
                    </Text>
                  )}
                </Pressable>
              );
            })}
          </ScrollView>
        </View>
      )}

      <View
        style={[
          styles.card,
          { backgroundColor: c.paper, borderColor: c.hairline, boxShadow: c.shadowLift },
        ]}
      >
        {pills.length > 0 && (
          <View style={styles.pillWrap}>
            {pills.map((pill) => {
              const accent = pillAccent(pill);
              const isTyped = pill.sigil === "&";
              return (
                <Pressable
                  key={pill.id}
                  onPress={() => onInspectPill?.(pill)}
                  style={[
                    styles.pillChip,
                    { backgroundColor: c.inset },
                    isTyped && {
                      backgroundColor: `${accent}1F`,
                      borderWidth: StyleSheet.hairlineWidth,
                      borderColor: `${accent}55`,
                    },
                  ]}
                >
                  {renderPillIcon(pill, accent)}
                  <Text
                    style={[styles.pillChipText, { color: c.ink }]}
                    numberOfLines={1}
                  >
                    {pill.displayLabel}
                  </Text>
                  <Pressable
                    hitSlop={10}
                    onPress={() => removePill(pill.id)}
                    accessibilityLabel={`Remove ${pill.displayLabel}`}
                  >
                    <X size={13} color={c.muted} />
                  </Pressable>
                </Pressable>
              );
            })}
          </View>
        )}

        <TextInput
          ref={inputRef}
          multiline
          textAlignVertical="top"
          accessibilityLabel="Write a quanta"
          value={text}
          placeholder={placeholder}
          placeholderTextColor={c.muted}
          selection={
            placeCursor === null ? undefined : { start: placeCursor, end: placeCursor }
          }
          onSelectionChange={(e) => {
            setCursorEnd(e.nativeEvent.selection.end);
            setPlaceCursor(null);
          }}
          onChangeText={handleTextChange}
          onKeyPress={(e) => {
            if (
              e.nativeEvent.key === "Backspace" &&
              text.length === 0 &&
              pills.length > 0
            ) {
              removePill(pills[pills.length - 1].id);
            }
          }}
          style={[
            styles.input,
            !compact && !text && !pills.length && styles.inputInvite,
            compact && styles.inputCompact,
            pills.length > 0 && styles.inputWithPills,
            { color: c.ink },
          ]}
        />

        {!compact && pills.length === 0 && recentTargets.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            contentContainerStyle={styles.recentRow}
            style={{ flexGrow: 0 }}
          >
            {recentTargets.slice(0, 4).map((draft, idx) => (
              <Pressable
                key={`${draft.tokenText}-${idx}`}
                accessibilityRole="button"
                accessibilityLabel={`Route to ${draft.displayLabel}`}
                onPress={() => insertDirectPill(draft)}
                style={({ pressed }) => [
                  styles.recentChip,
                  { backgroundColor: c.inset },
                  pressed && { opacity: 0.75 },
                ]}
              >
                {draft.sigil === ">" ? (
                  <Monitor size={11} color={c.primary} />
                ) : (
                  <Folder size={11} color={c.primary} />
                )}
                <Text
                  style={[styles.recentText, { color: c.muted }]}
                  numberOfLines={1}
                >
                  {draft.displayLabel}
                </Text>
              </Pressable>
            ))}
          </ScrollView>
        )}

        {attachments.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="handled"
            contentContainerStyle={styles.attRow}
          >
            {attachments.map((att, idx) => (
              <View
                key={att.uri ?? `${att.name}-${idx}`}
                style={[styles.attChip, { backgroundColor: c.inset }]}
              >
                {att.mimeType.startsWith("image/") && att.uri ? (
                  <Image source={{ uri: att.uri }} style={styles.attThumb} />
                ) : (
                  <Paperclip size={13} color={c.muted} />
                )}
                <Text
                  style={[styles.attName, { color: c.ink }]}
                  numberOfLines={1}
                >
                  {att.name}
                </Text>
                <Pressable
                  hitSlop={10}
                  onPress={() => onRemoveAttachment(idx)}
                  accessibilityLabel={`Remove ${att.name}`}
                >
                  <X size={13} color={c.muted} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}

        <View style={styles.footer}>
          {tools.map(({ label, Icon, onPress }) => (
            <Pressable
              key={label}
              accessibilityRole="button"
              accessibilityLabel={label}
              onPress={onPress}
              style={({ pressed }) => [
                styles.toolBtn,
                pressed && { backgroundColor: c.inset },
              ]}
            >
              <Icon size={23} color={c.muted} strokeWidth={1.7} />
            </Pressable>
          ))}
          <Text style={[styles.hint, { color: c.muted }]} numberOfLines={1}>
            {busy
              ? "Saving…"
              : hasContent && !pills.length && !defaultTarget
                ? "to Singularity"
                : ""}
          </Text>
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Send quanta"
            accessibilityState={{ disabled: !canSend, busy }}
            disabled={!canSend}
            onPress={() => void handleSubmit()}
            style={[
              styles.sendBtn,
              { backgroundColor: canSend ? c.primary : c.inset },
            ]}
          >
            <ArrowUp size={24} color={canSend ? c.onPrimary : c.muted} />
          </Pressable>
        </View>
      </View>
    </View>
  );
}

function renderOptionIcon(opt: AutocompleteOption, muted: string, primary: string) {
  switch (opt.kind) {
    case "project":
      return <Folder size={16} color={muted} />;
    case "singularity":
      return <Sparkles size={16} color={muted} />;
    case "create-project":
      return <FolderPlus size={16} color={muted} />;
    case "section":
      return <Slash size={16} color={muted} />;
    case "create-section":
      return <Plus size={16} color={muted} />;
    case "device":
      return <Monitor size={16} color={muted} />;
    case "quanta-type":
      if (opt.pinQuanta) return <Pin size={16} color="#f0c67a" />;
      if (opt.quantaKind === "task") return <CheckSquare size={16} color={primary} />;
      if (opt.quantaKind === "ephemeral") return <Flame size={16} color="#f59e6b" />;
      if (opt.quantaKind === "decision") return <Scale size={16} color="#9ec5ff" />;
      if (opt.quantaKind === "question") return <HelpCircle size={16} color="#e5b8f4" />;
      if (opt.quantaKind === "idea") return <Lightbulb size={16} color="#f0c67a" />;
      if (opt.quantaKind === "snippet") return <Code2 size={16} color="#7bd4ff" />;
      return <Link2 size={16} color={primary} />;
  }
}

function optionTitle(opt: AutocompleteOption): string {
  if (opt.kind === "create-project") return `Create "${opt.name}"`;
  if (opt.kind === "create-section") return `Create /${opt.name}`;
  if (opt.kind === "device") {
    return opt.savePathAlias ? `${opt.deviceName}/${opt.savePathAlias}` : opt.deviceName;
  }
  return opt.name;
}

/** Only what the name doesn't already say. */
function optionDetail(opt: AutocompleteOption): string {
  if (opt.kind === "device") return opt.connected ? "" : "Relay / offline";
  if (opt.kind === "section") return opt.isDefault ? "default" : "";
  if (opt.kind === "create-section") return "";
  if (opt.kind === "quanta-type") return opt.description;
  return opt.fullPath === opt.name ? "" : opt.fullPath;
}

const styles = StyleSheet.create({
  wrap: { width: "100%", gap: 8 },
  autocomplete: { borderRadius: 18, borderWidth: 1, overflow: "hidden", padding: 6 },
  acHeader: {
    fontSize: 12.5,
    paddingHorizontal: 10,
    paddingTop: 5,
    paddingBottom: 5,
    fontFamily: "DMSans_500Medium",
  },
  acScroll: { maxHeight: 188 },
  acRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 11,
    minHeight: 44,
    paddingHorizontal: 10,
    borderRadius: 12,
  },
  acTitle: { flexShrink: 1, fontSize: 15.5, fontFamily: "DMSans_500Medium" },
  acDetail: {
    flex: 1,
    textAlign: "right",
    fontSize: 12.5,
    fontFamily: "DMSans_400Regular",
  },
  card: { borderRadius: 28, borderWidth: 1 },
  pillWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
    paddingHorizontal: 18,
    paddingTop: 18,
  },
  pillChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "100%",
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderRadius: 999,
  },
  pillChipText: { flexShrink: 1, fontSize: 13.5, fontFamily: "DMSans_500Medium" },
  input: {
    minHeight: 152,
    maxHeight: 264,
    paddingHorizontal: 22,
    paddingTop: 20,
    paddingBottom: 8,
    fontSize: 18,
    lineHeight: 27,
    fontFamily: "DMSans_400Regular",
  },
  /** The empty home composer asks a little louder than what gets written in it. */
  inputInvite: type.prompt,
  inputCompact: { minHeight: 62, maxHeight: 170, paddingTop: 18 },
  inputWithPills: { minHeight: 62, paddingTop: 12 },
  recentRow: {
    paddingHorizontal: 18,
    paddingBottom: 6,
    gap: 6,
  },
  recentChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 10,
    paddingVertical: 5,
    borderRadius: 999,
  },
  recentText: {
    maxWidth: 120,
    fontSize: 12.5,
    fontFamily: "DMSans_500Medium",
  },
  attRow: { paddingHorizontal: 14, paddingVertical: 6, gap: 8 },
  attChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 10,
  },
  attThumb: {
    width: 28,
    height: 28,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: "#f7f4ec",
  },
  attName: { maxWidth: 130, fontSize: 13, fontFamily: "DMSans_500Medium" },
  footer: {
    flexDirection: "row",
    alignItems: "center",
    paddingLeft: 9,
    paddingRight: 10,
    paddingBottom: 10,
  },
  toolBtn: {
    width: 50,
    height: 52,
    borderRadius: 26,
    alignItems: "center",
    justifyContent: "center",
  },
  hint: {
    flex: 1,
    textAlign: "right",
    paddingHorizontal: 10,
    fontSize: 12.5,
    fontFamily: "DMSans_400Regular",
  },
  sendBtn: {
    width: 54,
    height: 54,
    borderRadius: 27,
    alignItems: "center",
    justifyContent: "center",
  },
});
