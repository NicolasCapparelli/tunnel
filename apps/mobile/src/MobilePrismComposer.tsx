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
  Sparkles,
  X,
} from "lucide-react-native";
import { useAuroraTokens, nativeColor } from "@aurora/react-native";
import type { Attachment } from "@quanta/shared";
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

let mobilePillSeq = 1;

interface MobilePrismComposerProps {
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
  onSubmit: (plan: ResolvedQuantaPlan) => Promise<void>;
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
  };

  const inputRef = useRef<TextInput | null>(null);
  const [cursorEnd, setCursorEnd] = useState(text.length);

  const handleTextChange = (nextText: string) => {
    // Auto-continue markdown bullets / numbered / checklist items when Enter is typed on mobile!
    if (
      nextText.length === text.length + 1 &&
      nextText.endsWith("\n") &&
      nextText.slice(0, -1) === text
    ) {
      const lastNl = text.lastIndexOf("\n");
      const currentLine = text.slice(lastNl + 1);
      const taskM = currentLine.match(/^([ \t]*)([-*+])\s+\[([ xX])\]\s*(.*)$/);
      const bulletM = !taskM ? currentLine.match(/^([ \t]*)([-*+])\s+(.*)$/) : null;
      const numM = !taskM && !bulletM ? currentLine.match(/^([ \t]*)(\d+)\.\s+(.*)$/) : null;
      if (taskM || bulletM || numM) {
        const indent = (taskM ?? bulletM ?? numM)![1];
        const body = (taskM ? taskM[4] : (bulletM ?? numM)![3]).trim();
        const beforeLine = lastNl >= 0 ? text.slice(0, lastNl + 1) : "";
        let updated: string;
        if (!body) {
          updated =
            indent.length >= 2
              ? beforeLine + currentLine.slice(2)
              : beforeLine;
        } else if (taskM) {
          updated = `${nextText}${indent}${taskM[2]} [ ] `;
        } else if (bulletM) {
          updated = `${nextText}${indent}${bulletM[2]} `;
        } else {
          updated = `${nextText}${indent}${Number(numM![2]) + 1}. `;
        }
        setCursorEnd(updated.length);
        onChangeText(updated);
        onTypingPulse?.(1);
        return;
      }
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

    // Strip the typed @query / /query / >query cleanly out of the text input
    // and promote it into a real rounded pill chip inside the composer!
    const before = text.slice(0, trigger.start);
    const after = text.slice(trigger.end).replace(/^ +/, "");
    const joined =
      before && after && !/\s$/.test(before) ? `${before} ${after}` : `${before}${after}`;
    const nextText = joined.replace(/^ +/, "");

    onChangePills([...pills, pill]);
    onChangeText(nextText);
    setCursorEnd(nextText.length);
    onTypingPulse?.(1);
    inputRef.current?.focus();
  };

  const removePill = (pillId: string) => {
    onChangePills(pills.filter((p) => p.id !== pillId));
    onTypingPulse?.(-1);
  };

  const hasContent = Boolean(plan.cleanText.trim() || attachments.length > 0);

  const handleSubmit = async () => {
    if (busy || !hasContent) return;
    await onSubmit(plan);
    onChangePills([]);
    onChangeText("");
    setCursorEnd(0);
  };

  return (
    <View style={styles.wrap}>
      {/* Above-input autocomplete menu */}
      {trigger && options.length > 0 && (
        <View
          style={[
            styles.autocomplete,
            { backgroundColor: c.deep, borderColor: c.line },
          ]}
        >
          <Text
            style={[
              styles.acHeader,
              { color: c.muted, borderBottomColor: c.line },
            ]}
          >
            {trigger.sigil === "@"
              ? "PROJECTS & SUBPROJECTS"
              : trigger.sigil === "/" || trigger.sigil === "#"
                ? contextProject
                  ? `SECTIONS IN ${contextProject.displayLabel.toUpperCase()}`
                  : "PROJECT SECTIONS"
                : trigger.sigil === "&"
                  ? "QUANTA TYPES & MODIFIERS"
                  : "PAIRED & REMOTE DEVICES"}
          </Text>
          <ScrollView
            keyboardShouldPersistTaps="always"
            style={styles.acScroll}
            nestedScrollEnabled
          >
            {options.map((opt) => (
              <Pressable
                key={opt.id}
                onPress={() => insertOption(opt)}
                style={({ pressed }) => [
                  styles.acRow,
                  pressed && { backgroundColor: c.paper },
                ]}
              >
                {opt.kind === "project" && (
                  <Folder size={15} color={c.primary} />
                )}
                {opt.kind === "singularity" && (
                  <Sparkles size={15} color={c.primary} />
                )}
                {opt.kind === "create-project" && (
                  <FolderPlus size={15} color={c.primary} />
                )}
                {opt.kind === "section" && (
                  <Text style={[styles.slashGlyph, { color: c.primary }]}>/</Text>
                )}
                {opt.kind === "create-section" && (
                  <Plus size={15} color={c.primary} />
                )}
                {opt.kind === "device" && (
                  <Monitor size={15} color={c.primary} />
                )}
                {opt.kind === "quanta-type" &&
                  (opt.pinQuanta ? (
                    <Pin size={15} color="#f0c67a" />
                  ) : opt.quantaKind === "task" ? (
                    <CheckSquare size={15} color="#6fe0c2" />
                  ) : opt.quantaKind === "ephemeral" ? (
                    <Flame size={15} color="#f59e6b" />
                  ) : opt.quantaKind === "decision" ? (
                    <Scale size={15} color="#9ec5ff" />
                  ) : opt.quantaKind === "question" ? (
                    <HelpCircle size={15} color="#e5b8f4" />
                  ) : opt.quantaKind === "idea" ? (
                    <Lightbulb size={15} color="#f0c67a" />
                  ) : opt.quantaKind === "snippet" ? (
                    <Code2 size={15} color="#7bd4ff" />
                  ) : (
                    <Link2 size={15} color={c.primary} />
                  ))}

                <View style={styles.acTextCol}>
                  <Text
                    style={[styles.acTitle, { color: c.ink }]}
                    numberOfLines={1}
                  >
                    {opt.kind === "create-project"
                      ? `Create "${opt.name}"`
                      : opt.kind === "create-section"
                        ? `Create /${opt.name}`
                        : opt.kind === "device"
                          ? opt.savePathAlias
                            ? `${opt.deviceName}/${opt.savePathAlias}`
                            : opt.deviceName
                          : opt.name}
                  </Text>
                  {(opt.kind === "project" ||
                    opt.kind === "create-project" ||
                    opt.kind === "singularity") && (
                    <Text
                      style={[styles.acPath, { color: c.muted }]}
                      numberOfLines={1}
                    >
                      {opt.fullPath}
                    </Text>
                  )}
                  {opt.kind === "quanta-type" && (
                    <Text
                      style={[styles.acPath, { color: c.muted }]}
                      numberOfLines={1}
                    >
                      {opt.description}
                    </Text>
                  )}
                  {opt.kind === "section" && opt.isDefault && (
                    <Text style={[styles.acPath, { color: c.primary }]}>
                      Default section
                    </Text>
                  )}
                  {opt.kind === "device" && (
                    <Text style={[styles.acPath, { color: c.muted }]}>
                      {opt.connected ? "Connected" : "Remote relay / offline"}
                      {opt.savePathAlias ? ` · /${opt.savePathAlias}` : ""}
                    </Text>
                  )}
                </View>
              </Pressable>
            ))}
          </ScrollView>
        </View>
      )}

      {/* Main Prism multi-input card */}
      <View
        style={[
          styles.card,
          { backgroundColor: c.paper, borderColor: c.line },
        ]}
      >
        {/* Sleek routing & quanta-type pills (clean labels without raw '@' prefix) */}
        {pills.length > 0 && (
          <View style={styles.pillWrap}>
            {pills.map((pill) => {
              const accent =
                pill.sigil === "&"
                  ? pill.pinQuanta
                    ? "#f0c67a"
                    : pill.quantaKind === "ephemeral"
                      ? "#f59e6b"
                      : pill.quantaKind === "decision"
                        ? "#9ec5ff"
                        : pill.quantaKind === "question"
                          ? "#e5b8f4"
                          : pill.quantaKind === "idea"
                            ? "#f0c67a"
                            : c.primary
                  : pill.sigil === ">"
                    ? "#7bd4ff"
                    : c.primary;
              return (
                <Pressable
                  key={pill.id}
                  onPress={() => onInspectPill?.(pill)}
                  style={[
                    styles.pillChip,
                    {
                      backgroundColor: `${accent}1A`,
                      borderColor: `${accent}66`,
                    },
                  ]}
                >
                  <Text style={[styles.pillGlyph, { color: accent }]}>
                    {pill.sigil === "@"
                      ? pill.isSingularity
                        ? "✦"
                        : "◆"
                      : pill.sigil === "/" || pill.sigil === "#"
                        ? "/"
                        : pill.sigil === ">"
                          ? "›"
                          : pill.pinQuanta
                            ? "★"
                            : pill.quantaKind === "task"
                              ? "☑"
                              : pill.quantaKind === "ephemeral"
                                ? "⧗"
                                : "◈"}
                  </Text>
                  <Text style={[styles.pillChipText, { color: c.ink }]}>
                    {pill.displayLabel}
                  </Text>
                  <Pressable
                    hitSlop={8}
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
          value={text}
          placeholder={
            pills.length > 0
              ? "Write your Quanta…"
              : defaultTarget
                ? `Add to ${defaultTarget.projectName}${defaultTarget.sectionName ? ` /${defaultTarget.sectionName}` : ""}…`
                : "Capture a Quanta… @project · /section · &task · >device"
          }
          placeholderTextColor={c.muted}
          onSelectionChange={(e) => setCursorEnd(e.nativeEvent.selection.end)}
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
            compact && styles.inputCompact,
            pills.length > 0 && styles.inputWithPills,
            { color: c.ink },
          ]}
        />

        {/* Recent quick-target chips OR default destination hint when no pills added */}
        {pills.length === 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            keyboardShouldPersistTaps="always"
            contentContainerStyle={styles.defaultHintRow}
            style={{ flexGrow: 0 }}
          >
            <View
              style={[
                styles.defaultHintPill,
                { backgroundColor: c.deep, borderColor: c.line },
              ]}
            >
              <Sparkles size={11} color={defaultTarget ? c.primary : c.muted} />
              <Text
                style={[
                  styles.defaultHintText,
                  { color: defaultTarget ? c.primary : c.muted },
                ]}
              >
                {defaultTarget
                  ? `${defaultTarget.projectName}${defaultTarget.sectionName ? ` /${defaultTarget.sectionName}` : ""}`
                  : "Singularity"}
              </Text>
            </View>
            {!compact &&
              recentTargets.slice(0, 4).map((draft, idx) => (
                <Pressable
                  key={`${draft.tokenText}-${idx}`}
                  onPress={() => insertDirectPill(draft)}
                  style={[
                    styles.recentChip,
                    { backgroundColor: c.deep, borderColor: c.line },
                  ]}
                >
                  <Text style={[styles.recentDot, { color: c.primary }]}>◆</Text>
                  <Text style={[styles.defaultHintText, { color: c.ink }]}>
                    {draft.displayLabel}
                  </Text>
                </Pressable>
              ))}
          </ScrollView>
        )}

        {/* Attachment previews */}
        {attachments.length > 0 && (
          <ScrollView
            horizontal
            showsHorizontalScrollIndicator={false}
            contentContainerStyle={styles.attRow}
          >
            {attachments.map((att, idx) => (
              <View
                key={`${att.name}-${idx}`}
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
                  hitSlop={8}
                  onPress={() => onRemoveAttachment(idx)}
                  accessibilityLabel={`Remove ${att.name}`}
                >
                  <X size={13} color={c.muted} />
                </Pressable>
              </View>
            ))}
          </ScrollView>
        )}

        {/* Action Row: Attach, OCR, Camera, Paste + Send */}
        <View
          style={[
            styles.footer,
            { borderTopColor: c.line, backgroundColor: c.deep },
          ]}
        >
          <View style={styles.toolRow}>
            <Pressable
              accessibilityLabel="Attach files"
              onPress={onAttach}
              style={[styles.toolBtn, { backgroundColor: c.paper }]}
            >
              <Paperclip size={19} color={c.ink} />
            </Pressable>
            <Pressable
              accessibilityLabel="Scan text with OCR"
              onPress={onOcr}
              style={[styles.toolBtn, { backgroundColor: c.paper }]}
            >
              <ScanText size={19} color={c.ink} />
            </Pressable>
            <Pressable
              accessibilityLabel="Take photo"
              onPress={onCamera}
              style={[styles.toolBtn, { backgroundColor: c.paper }]}
            >
              <Camera size={19} color={c.ink} />
            </Pressable>
            <Pressable
              accessibilityLabel="Paste from clipboard"
              onPress={onPaste}
              style={[styles.toolBtn, { backgroundColor: c.paper }]}
            >
              <ClipboardPaste size={19} color={c.ink} />
            </Pressable>
          </View>

          <Pressable
            accessibilityLabel="Send Quanta"
            disabled={busy || !hasContent}
            onPress={() => void handleSubmit()}
            style={[
              styles.sendBtn,
              {
                backgroundColor: c.primary,
                opacity: busy || !hasContent ? 0.45 : 1,
              },
            ]}
          >
            <ArrowUp size={20} color={c.onPrimary} />
            <Text style={[styles.sendLabel, { color: c.onPrimary }]}>
              {busy ? "Saving" : "Send"}
            </Text>
          </Pressable>
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: {
    width: "100%",
    gap: 10,
  },
  autocomplete: {
    borderRadius: 16,
    borderWidth: 1,
    maxHeight: 220,
    overflow: "hidden",
  },
  acHeader: {
    fontSize: 10,
    fontWeight: "700",
    letterSpacing: 1.2,
    paddingHorizontal: 14,
    paddingVertical: 8,
    borderBottomWidth: 1,
    fontFamily: "DMSans_600SemiBold",
  },
  acScroll: {
    maxHeight: 184,
  },
  acRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    paddingHorizontal: 14,
    paddingVertical: 10,
  },
  slashGlyph: {
    fontSize: 16,
    fontFamily: "DMSans_700Bold",
    width: 15,
    textAlign: "center",
  },
  acTextCol: {
    flex: 1,
  },
  acTitle: {
    fontSize: 14.5,
    fontFamily: "DMSans_600SemiBold",
  },
  acPath: {
    fontSize: 12,
    fontFamily: "DMSans_400Regular",
    marginTop: 1,
  },
  card: {
    borderRadius: 22,
    borderWidth: 1,
    overflow: "hidden",
  },
  pillWrap: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 7,
    paddingHorizontal: 14,
    paddingTop: 12,
    paddingBottom: 2,
  },
  pillChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    paddingHorizontal: 11,
    paddingVertical: 5,
    borderRadius: 999,
    borderWidth: 1,
  },
  pillGlyph: {
    fontSize: 11,
    fontFamily: "DMSans_700Bold",
  },
  pillSlash: {
    fontSize: 13,
    fontFamily: "DMSans_700Bold",
  },
  pillChipText: {
    fontSize: 13,
    fontFamily: "DMSans_600SemiBold",
  },
  recentChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  recentDot: {
    fontSize: 8,
  },
  input: {
    minHeight: 92,
    maxHeight: 190,
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
    fontSize: 16,
    lineHeight: 23,
    fontFamily: "DMSans_400Regular",
  },
  inputWithPills: {
    minHeight: 64,
    paddingTop: 8,
  },
  inputCompact: {
    minHeight: 56,
    maxHeight: 126,
    paddingTop: 10,
    fontSize: 15,
  },
  defaultHintRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 14,
    paddingBottom: 10,
  },
  defaultHintPill: {
    flexDirection: "row",
    alignItems: "center",
    gap: 5,
    paddingHorizontal: 9,
    paddingVertical: 4,
    borderRadius: 999,
    borderWidth: 1,
  },
  defaultHintText: {
    fontSize: 12,
    fontFamily: "DMSans_500Medium",
  },
  attRow: {
    paddingHorizontal: 14,
    paddingBottom: 10,
    gap: 8,
  },
  attChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 7,
    paddingHorizontal: 9,
    paddingVertical: 6,
    borderRadius: 10,
  },
  attThumb: {
    width: 26,
    height: 26,
    borderRadius: 5,
    borderWidth: 1.5,
    borderColor: "#f7f4ec",
  },
  attName: {
    maxWidth: 130,
    fontSize: 12.5,
    fontFamily: "DMSans_500Medium",
  },
  footer: {
    padding: 10,
    borderTopWidth: 1,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  toolRow: {
    flexDirection: "row",
    gap: 8,
    flex: 1,
  },
  toolBtn: {
    flex: 1,
    height: 52,
    borderRadius: 14,
    alignItems: "center",
    justifyContent: "center",
  },
  sendBtn: {
    height: 52,
    paddingHorizontal: 16,
    borderRadius: 14,
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
  },
  sendLabel: {
    fontSize: 14.5,
    fontFamily: "DMSans_700Bold",
  },
});
