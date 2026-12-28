import { Fragment, useMemo, useState, type ReactNode } from "react";
import {
  Linking,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  View,
} from "react-native";
import { Check, CheckSquare, Copy, Square } from "lucide-react-native";
import * as Clipboard from "expo-clipboard";
import {
  parseMarkdown,
  toggleMarkdownCheckbox,
  type MarkdownBlock,
  type MarkdownInline,
} from "@quanta/shared/markdown";
import { useColors, type Colors } from "./colors";

export interface MobileMarkdownContentProps {
  text: string;
  /** Latest quanta card uses slightly larger, calmer body text. */
  latest?: boolean;
  /** Full un-truncated source text, used so checkbox toggles never slice off text. */
  sourceText?: string;
  onToggleCheckbox?: (nextText: string) => void;
  onCopyCode?: (code: string) => void;
}

const MONO_FONT = Platform.select({
  ios: "Menlo",
  android: "monospace",
  default: "monospace",
});

function MobileCodeBlock({
  language,
  code,
  c,
  onCopyCode,
}: {
  language: string;
  code: string;
  c: Colors;
  onCopyCode?: (code: string) => void;
}) {
  const [copied, setCopied] = useState(false);

  const handleCopy = async () => {
    if (onCopyCode) {
      onCopyCode(code);
    } else {
      try {
        await Clipboard.setStringAsync(code);
      } catch {
        /* Ignore clipboard errors. */
      }
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 1600);
  };

  return (
    <View
      style={[
        styles.codeBlock,
        { backgroundColor: c.inset, borderColor: c.hairline },
      ]}
    >
      <View
        style={[
          styles.codeHeader,
          { backgroundColor: c.deep, borderBottomColor: c.hairline },
        ]}
      >
        <Text style={[styles.codeLang, { color: c.muted }]}>
          {(language || "code").toUpperCase()}
        </Text>
        <Pressable
          onPress={() => void handleCopy()}
          hitSlop={8}
          style={styles.codeCopyBtn}
          accessibilityRole="button"
          accessibilityLabel="Copy code"
        >
          {copied ? (
            <Check size={13} color={c.primary} />
          ) : (
            <Copy size={13} color={c.muted} />
          )}
          <Text
            style={[
              styles.codeCopyLabel,
              { color: copied ? c.primary : c.muted },
            ]}
          >
            {copied ? "Copied" : "Copy"}
          </Text>
        </Pressable>
      </View>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Text selectable style={[styles.codeText, { color: c.ink }]}>
          {code}
        </Text>
      </ScrollView>
    </View>
  );
}

export default function MobileMarkdownContent({
  text,
  latest = false,
  sourceText,
  onToggleCheckbox,
  onCopyCode,
}: MobileMarkdownContentProps) {
  const c = useColors();
  const blocks = useMemo(() => parseMarkdown(text), [text]);
  const fullSource = sourceText ?? text;

  const openSafeLink = (url: string) => {
    void Linking.openURL(url).catch(() => {
      /* Ignore unopenable URLs. */
    });
  };

  const renderInlines = (
    inlines: readonly MarkdownInline[],
    keyPrefix: string,
  ): ReactNode =>
    inlines.map((token, idx) => {
      const key = `${keyPrefix}-${idx}`;
      switch (token.type) {
        case "text":
          return <Fragment key={key}>{token.text}</Fragment>;
        case "bold":
          return (
            <Text key={key} style={styles.bold}>
              {renderInlines(token.children, key)}
            </Text>
          );
        case "italic":
          return (
            <Text key={key} style={styles.italic}>
              {renderInlines(token.children, key)}
            </Text>
          );
        case "boldItalic":
          return (
            <Text key={key} style={[styles.bold, styles.italic]}>
              {renderInlines(token.children, key)}
            </Text>
          );
        case "strike":
          return (
            <Text key={key} style={[styles.strike, { color: c.muted }]}>
              {renderInlines(token.children, key)}
            </Text>
          );
        case "code":
          return (
            <Text
              key={key}
              style={[
                styles.inlineCode,
                { backgroundColor: c.inset, color: c.ink },
              ]}
            >
              {` ${token.code} `}
            </Text>
          );
        case "link":
          return (
            <Text
              key={key}
              style={[styles.link, { color: c.ink }]}
              onPress={() => openSafeLink(token.url)}
              accessibilityRole="link"
            >
              {renderInlines(token.inlines, key)}
            </Text>
          );
      }
    });

  const renderBlock = (
    block: MarkdownBlock,
    key: string,
    listDepth = 0,
  ): ReactNode => {
    switch (block.type) {
      case "heading": {
        const headingStyle =
          block.level === 1
            ? styles.h1
            : block.level === 2
              ? styles.h2
              : block.level === 3
                ? styles.h3
                : styles.h4;
        return (
          <Text
            key={key}
            selectable
            style={[
              headingStyle,
              { color: block.level >= 4 ? c.muted : c.ink },
              block.level === 1 && { borderBottomColor: c.hairline },
            ]}
          >
            {renderInlines(block.inlines, key)}
          </Text>
        );
      }
      case "paragraph":
        return (
          <Text
            key={key}
            selectable
            style={[
              styles.paragraph,
              latest && styles.paragraphLatest,
              { color: c.ink },
            ]}
          >
            {renderInlines(block.inlines, key)}
          </Text>
        );
      case "code":
        return (
          <MobileCodeBlock
            key={key}
            language={block.language}
            code={block.code}
            c={c}
            onCopyCode={onCopyCode}
          />
        );
      case "blockquote":
        return (
          <View
            key={key}
            style={[
              styles.blockquote,
              { borderLeftColor: c.primary, backgroundColor: c.inset },
            ]}
          >
            {block.blocks.map((child, idx) =>
              renderBlock(child, `${key}-q-${idx}`, listDepth),
            )}
          </View>
        );
      case "list": {
        const bullets = ["•", "◦", "▪"];
        const bulletChar = bullets[listDepth % bullets.length];
        return (
          <View
            key={key}
            style={[
              styles.listWrap,
              listDepth > 0 && { marginLeft: 16, marginTop: 3 },
            ]}
          >
            {block.items.map((item, idx) => {
              const itemKey = `${key}-li-${idx}`;
              const isTask = item.checked !== null;
              return (
                <View key={itemKey} style={styles.listItemWrap}>
                  <View style={styles.listItemRow}>
                    {isTask ? (
                      <Pressable
                        onPress={() => {
                          if (
                            onToggleCheckbox &&
                            typeof item.checkboxIndex === "number"
                          ) {
                            onToggleCheckbox(
                              toggleMarkdownCheckbox(
                                fullSource,
                                item.checkboxIndex,
                              ),
                            );
                          }
                        }}
                        disabled={!onToggleCheckbox}
                        hitSlop={8}
                        style={styles.checkboxBtn}
                        accessibilityRole="checkbox"
                        accessibilityState={{ checked: Boolean(item.checked) }}
                      >
                        {item.checked ? (
                          <CheckSquare size={18} color={c.primary} />
                        ) : (
                          <Square size={18} color={c.muted} />
                        )}
                      </Pressable>
                    ) : (
                      <Text
                        style={[
                          styles.listBullet,
                          latest && styles.listTextLatest,
                          { color: c.muted },
                        ]}
                      >
                        {block.ordered ? `${block.start + idx}.` : bulletChar}
                      </Text>
                    )}

                    <Text
                      selectable
                      style={[
                        styles.listText,
                        latest && styles.listTextLatest,
                        { color: isTask && item.checked ? c.muted : c.ink },
                        isTask && item.checked && styles.strike,
                      ]}
                    >
                      {renderInlines(item.inlines, itemKey)}
                    </Text>
                  </View>

                  {item.children.map((nested, nIdx) =>
                    renderBlock(nested, `${itemKey}-c-${nIdx}`, listDepth + 1),
                  )}
                </View>
              );
            })}
          </View>
        );
      }
      case "table":
        return (
          <ScrollView
            key={key}
            horizontal
            showsHorizontalScrollIndicator={false}
            style={[styles.tableWrap, { borderColor: c.hairline }]}
          >
            <View>
              <View
                style={[
                  styles.tableRow,
                  { backgroundColor: c.inset, borderBottomColor: c.hairline },
                ]}
              >
                {block.headers.map((cell, cIdx) => (
                  <View
                    key={`${key}-th-${cIdx}`}
                    style={[
                      styles.tableCell,
                      cIdx < block.headers.length - 1 && {
                        borderRightWidth: StyleSheet.hairlineWidth,
                        borderRightColor: c.hairline,
                      },
                    ]}
                  >
                    <Text
                      style={[
                        styles.tableHeaderText,
                        { color: c.ink },
                        block.alignments[cIdx]
                          ? { textAlign: block.alignments[cIdx] ?? "left" }
                          : null,
                      ]}
                    >
                      {renderInlines(cell, `${key}-th-${cIdx}`)}
                    </Text>
                  </View>
                ))}
              </View>
              {block.rows.map((row, rIdx) => (
                <View
                  key={`${key}-tr-${rIdx}`}
                  style={[
                    styles.tableRow,
                    rIdx < block.rows.length - 1 && {
                      borderBottomColor: c.hairline,
                    },
                  ]}
                >
                  {row.map((cell, cIdx) => (
                    <View
                      key={`${key}-td-${rIdx}-${cIdx}`}
                      style={[
                        styles.tableCell,
                        cIdx < row.length - 1 && {
                          borderRightWidth: StyleSheet.hairlineWidth,
                          borderRightColor: c.hairline,
                        },
                      ]}
                    >
                      <Text
                        style={[
                          styles.tableCellText,
                          { color: c.ink },
                          block.alignments[cIdx]
                            ? { textAlign: block.alignments[cIdx] ?? "left" }
                            : null,
                        ]}
                      >
                        {renderInlines(cell, `${key}-td-${rIdx}-${cIdx}`)}
                      </Text>
                    </View>
                  ))}
                </View>
              ))}
            </View>
          </ScrollView>
        );
      case "hr":
        return <View key={key} style={[styles.hr, { backgroundColor: c.line }]} />;
    }
  };

  return (
    <View style={styles.root}>
      {blocks.map((block, idx) => renderBlock(block, `mb-${idx}`))}
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    gap: 6,
  },
  h1: {
    fontSize: 20,
    fontFamily: "DMSans_700Bold",
    lineHeight: 27,
    marginTop: 4,
    paddingBottom: 4,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  h2: {
    fontSize: 18,
    fontFamily: "DMSans_700Bold",
    lineHeight: 25,
    marginTop: 4,
  },
  h3: {
    fontSize: 16.5,
    fontFamily: "DMSans_600SemiBold",
    lineHeight: 23,
    marginTop: 2,
  },
  h4: {
    fontSize: 15,
    fontFamily: "DMSans_600SemiBold",
    lineHeight: 21,
  },
  paragraph: {
    fontSize: 16.5,
    lineHeight: 25,
    fontFamily: "DMSans_400Regular",
  },
  paragraphLatest: {
    fontSize: 19,
    lineHeight: 29,
  },
  bold: {
    fontFamily: "DMSans_700Bold",
  },
  italic: {
    fontStyle: "italic",
  },
  strike: {
    textDecorationLine: "line-through",
  },
  inlineCode: {
    fontFamily: MONO_FONT,
    fontSize: 13.5,
    borderRadius: 5,
  },
  link: {
    textDecorationLine: "underline",
  },
  codeBlock: {
    borderRadius: 14,
    borderWidth: 1,
    overflow: "hidden",
    marginVertical: 4,
  },
  codeHeader: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    paddingHorizontal: 11,
    paddingVertical: 6,
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  codeLang: {
    fontFamily: MONO_FONT,
    fontSize: 11,
    fontWeight: "600",
    letterSpacing: 0.5,
  },
  codeCopyBtn: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 6,
    paddingVertical: 2,
  },
  codeCopyLabel: {
    fontSize: 12,
    fontFamily: "DMSans_500Medium",
  },
  codeText: {
    fontFamily: MONO_FONT,
    fontSize: 13,
    lineHeight: 19.5,
    padding: 12,
  },
  blockquote: {
    borderLeftWidth: 3,
    borderTopRightRadius: 10,
    borderBottomRightRadius: 10,
    paddingVertical: 6,
    paddingHorizontal: 11,
    gap: 4,
    marginVertical: 2,
  },
  listWrap: {
    gap: 5,
  },
  listItemWrap: {
    gap: 2,
  },
  listItemRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 8,
  },
  listBullet: {
    minWidth: 16,
    fontSize: 16.5,
    lineHeight: 25,
    fontFamily: "DMSans_600SemiBold",
  },
  checkboxBtn: {
    paddingTop: 4,
  },
  listText: {
    flex: 1,
    fontSize: 16.5,
    lineHeight: 25,
    fontFamily: "DMSans_400Regular",
  },
  listTextLatest: {
    fontSize: 19,
    lineHeight: 29,
  },
  tableWrap: {
    borderWidth: 1,
    borderRadius: 12,
    marginVertical: 4,
  },
  tableRow: {
    flexDirection: "row",
    borderBottomWidth: StyleSheet.hairlineWidth,
  },
  tableCell: {
    minWidth: 96,
    maxWidth: 220,
    paddingHorizontal: 10,
    paddingVertical: 7,
  },
  tableHeaderText: {
    fontSize: 13.5,
    fontFamily: "DMSans_700Bold",
  },
  tableCellText: {
    fontSize: 13.5,
    lineHeight: 19,
    fontFamily: "DMSans_400Regular",
  },
  hr: {
    height: 1,
    marginVertical: 8,
  },
});
