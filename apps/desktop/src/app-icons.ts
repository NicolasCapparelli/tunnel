import type { AppIconId } from "@quanta/shared/quanta";
import quantumIcon from "./assets/icons/quantum.png";
import facetedIcon from "./assets/icons/faceted.png";
import refractedIcon from "./assets/icons/refracted.png";
import coreIcon from "./assets/icons/core.png";

export const APP_ICON_OPTIONS: Array<{
  id: AppIconId;
  label: string;
  src: string;
}> = [
  { id: "quantum", label: "Quantum", src: quantumIcon },
  { id: "faceted", label: "Faceted Prism", src: facetedIcon },
  { id: "refracted", label: "Refracted Beam", src: refractedIcon },
  { id: "core", label: "Prism Core", src: coreIcon },
];

export function getAppIconSrc(id?: AppIconId | null): string {
  return (
    APP_ICON_OPTIONS.find((opt) => opt.id === id)?.src ?? quantumIcon
  );
}
