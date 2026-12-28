import { useMemo } from "react";
import { nativeColor, useAuroraTokens, useAuroraVariant } from "@aurora/react-native";

/** A `#rrggbb` colour, see-through. */
const fade = (hex: string, alpha: number) =>
  `${hex.slice(0, 7)}${Math.round(alpha * 255)
    .toString(16)
    .padStart(2, "0")}`;

/**
 * The Aurora tokens the screens use, by role. In light mode `paper` and `deep` are the same
 * colour, so anything that must show on a raised panel (pressed, selected) uses `inset`.
 */
export function useColors() {
  const tokens = useAuroraTokens();
  const dark = useAuroraVariant().appearance === "dark";
  return useMemo(() => {
    const line = nativeColor(tokens.outlineVariant);
    const ink = nativeColor(tokens.onSurface);
    // Shadows carry a little of the theme's ink in light mode, never plain grey.
    const shadow = (alpha: number) => (dark ? fade("#0a121c", alpha * 3.4) : fade(ink, alpha));
    const paper = nativeColor(tokens.surfaceContainer);
    const hairline = fade(line, 0.5);
    const surface = nativeColor(tokens.surface);
    return {
      surface,
      paper,
      deep: nativeColor(tokens.surfaceContainerLow),
      inset: nativeColor(tokens.surfaceContainerHighest),
      ink,
      muted: nativeColor(tokens.onSurfaceVariant),
      primary: nativeColor(tokens.primary),
      onPrimary: nativeColor(tokens.onPrimary),
      line,
      /** Edges of raised panels: there to be felt more than seen. */
      hairline,
      error: nativeColor(tokens.error),
      /** Under a small control that sits on a track. */
      shadowTap: `0px 1px 3px ${shadow(0.1)}`,
      /** A control lying on the dotted page: always an object of its own, never a flat patch. */
      raised: {
        backgroundColor: paper,
        borderColor: hairline,
        borderWidth: 1,
        boxShadow: `0px 1px 2px ${shadow(0.07)}, 0px 3px 9px ${shadow(0.08)}`,
      },
      /** Behind words on the dotted page: the dots fade out around them, with no edge to see. */
      clearing: { backgroundColor: surface, boxShadow: `0px 0px 9px 6px ${surface}` },
      /** Under a raised panel. */
      shadowLift: `0px 1px 2px ${shadow(0.05)}, 0px 10px 28px ${shadow(0.09)}`,
      /** Above the bottom navigation. */
      shadowUp: `0px -1px 3px ${shadow(0.04)}, 0px -10px 28px ${shadow(0.09)}`,
    };
  }, [tokens, dark]);
}

export type Colors = ReturnType<typeof useColors>;
