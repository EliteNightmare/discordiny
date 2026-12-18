import type { SyntheticEvent } from "react";
import { createWeaponIconIndex } from "./weapon-icon-paths";

// One shared, build-time catalogue of exact filenames and local fallbacks.
const icons = createWeaponIconIndex(import.meta.glob("../assets/icons/weapons/**/*.png", {
  eager: true, import: "default", query: "?url",
}) as Record<string, string>);

export const findWeaponIcon = icons.find;
export const getWeaponImage = icons.findByName;

export function fallbackWeaponIconOnError(event: SyntheticEvent<HTMLImageElement>) {
  const image = event.currentTarget;
  const local = icons.localFallback(image.getAttribute("src") ?? "");
  // Only retry a remote weapon icon once. A missing local asset won't loop.
  if (local) image.src = local;
}
