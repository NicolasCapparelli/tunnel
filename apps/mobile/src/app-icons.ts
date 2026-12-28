import type { ImageSourcePropType } from "react-native";
import type { AppIconId } from "@quanta/shared/quanta";

// Static requires so Metro bundles all 4 selectable app icon PNGs
const quantumIcon = require("../assets/icons/quantum.png") as ImageSourcePropType;
const facetedIcon = require("../assets/icons/faceted.png") as ImageSourcePropType;
const refractedIcon = require("../assets/icons/refracted.png") as ImageSourcePropType;
const coreIcon = require("../assets/icons/core.png") as ImageSourcePropType;

export const MOBILE_APP_ICON_OPTIONS: Array<{
  id: AppIconId;
  label: string;
  source: ImageSourcePropType;
}> = [
  { id: "quantum", label: "Quantum", source: quantumIcon },
  { id: "faceted", label: "Faceted Prism", source: facetedIcon },
  { id: "refracted", label: "Refracted Beam", source: refractedIcon },
  { id: "core", label: "Prism Core", source: coreIcon },
];

export function getMobileAppIconSource(
  id?: AppIconId | null,
): ImageSourcePropType {
  return (
    MOBILE_APP_ICON_OPTIONS.find((opt) => opt.id === id)?.source ?? quantumIcon
  );
}
