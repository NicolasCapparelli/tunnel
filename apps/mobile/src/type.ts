import type { TextStyle } from "react-native";

const sans = (weight: "400Regular" | "600SemiBold"): TextStyle => ({
  fontFamily: `DMSans_${weight}`,
  includeFontPadding: false,
});

/** The larger sizes of DM Sans, the app's one typeface. */
export const type = {
  /** A top-level page. */
  page: { ...sans("600SemiBold"), fontSize: 32, lineHeight: 39, letterSpacing: -0.9 },
  /** A page one level down. */
  title: { ...sans("600SemiBold"), fontSize: 25, lineHeight: 31, letterSpacing: -0.6 },
  /** Names a panel, a list or the open project. */
  heading: { ...sans("600SemiBold"), fontSize: 20, lineHeight: 26, letterSpacing: -0.35 },
  /** An empty writing surface asking for something. */
  prompt: { ...sans("400Regular"), fontSize: 21, lineHeight: 29, letterSpacing: -0.3 },
  /** Nothing to show yet. */
  empty: { ...sans("400Regular"), fontSize: 16.5, lineHeight: 25, textAlign: "center" },
} satisfies Record<string, TextStyle>;
