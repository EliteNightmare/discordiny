// The R2 upload preserves these exact relative paths and filenames. This
// manifest has no dependency on the repository copies of the migrated icons.
export const UI_ICON_BASE = "https://assets.discordiny.com/icons/";
export const UI_ICON_KEYS = [
  "currencies/armor-plating.png", "currencies/glimmer.png", "currencies/lumia-leaves.png",
  "currencies/pinnacle-cipher.png", "currencies/spoils-of-conquest.png", "currencies/synthweave.png", "currencies/weapon-token.png",
  "progression/level.png", "progression/power.png", "progression/xp.png",
  "upgrade-materials/ascendant-alloy.png", "upgrade-materials/ascendant-shard.png",
  "upgrade-materials/enhancement-core.png", "upgrade-materials/enhancement-prism.png",
  "general/armor.png", "general/artifact.png", "general/weapon.png",
] as const;

export type UiIconKey = typeof UI_ICON_KEYS[number];
export function getUiIcon(key: UiIconKey): string {
  return UI_ICON_BASE + key;
}

const normalize = (name: string) => name.toLowerCase().replace(/[^a-z0-9]/g, "");
function materialMap(folder: "currencies" | "upgrade-materials") {
  return new Map(
    UI_ICON_KEYS.filter(key => key.startsWith(folder + "/"))
      .map(key => [normalize(key.slice(folder.length + 1, -4)), getUiIcon(key)] as const),
  );
}
const currencyIcons = materialMap("currencies");
const upgradeIcons = materialMap("upgrade-materials");

export function getCurrencyIcon(name: string): string | undefined {
  return currencyIcons.get(normalize(name));
}
export function getUpgradeMaterialIcon(name: string): string | undefined {
  return upgradeIcons.get(normalize(name));
}
export function getMaterialIcon(name: string): string | undefined {
  return getCurrencyIcon(name) ?? getUpgradeMaterialIcon(name);
}
