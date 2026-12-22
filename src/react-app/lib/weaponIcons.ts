import type { SyntheticEvent } from "react";
import { createWeaponIconIndex } from "./weapon-icon-paths";
import { WEAPON_ICON_KEYS } from "./weapon-icon-manifest";

// Exact R2 keys come from the retained manifest, not from local image discovery.
// Remaining local images are optional one-time fallbacks; Retired Elivagar artwork stays local for historical drops.
const icons = createWeaponIconIndex(import.meta.glob("../assets/icons/weapons/**/*.{png,jpg,jpeg,webp}", {
  eager: true, import: "default", query: "?url",
}) as Record<string, string>, WEAPON_ICON_KEYS);

export const findWeaponIcon = icons.find;
export const getWeaponImage = icons.findByName;

export function fallbackWeaponIconOnError(event: SyntheticEvent<HTMLImageElement>) {
  const image = event.currentTarget;
  const local = icons.localFallback(image.getAttribute("src") ?? "");
  // Only retry a remote weapon icon once. A missing local asset won't loop.
  if (local) image.src = local;
}
