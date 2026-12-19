// The repository's icon paths are also the exact, case-sensitive R2 keys.
// The manifest is independent of the optional bundled fallback files; never
// generate case-sensitive object keys from lowercased display names.
const R2_ORIGIN = "https://assets.discordiny.com/";
const PREFIX = "/icons/weapons/";
const LOCAL_ONLY = new Set(["elivagar"]);
const encodeSegment = (part: string) => encodeURIComponent(part).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const normalize = (value: string) => value.trim().toLowerCase().replace(/['’]/g, "'").replace(/\s+/g, " ");
const looseName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

const IMAGE_EXTENSION=/\.(?:png|jpe?g|webp)$/i;

export function createWeaponIconIndex(localImages: Record<string, string>, remoteKeys: readonly string[] = []) {
  const bySource = new Map<string, string>();
  const byName = new Map<string, string>();
  const fallback = new Map<string, string>();

  // Prefer manifest ordering for consistent by-name lookup whether or not
  // local files still exist. Exact known R2 paths survive repository cleanup.
  const entries = new Map<string, string | undefined>();
  for (const key of remoteKeys) {
    if (!key || !IMAGE_EXTENSION.test(key) || key.split("/").some(part => !part || part === "." || part === "..") || key.includes("\\")) continue;
    if (LOCAL_ONLY.has(key.split("/")[0].toLowerCase())) continue;
    entries.set(key, undefined);
  }
  for (const [path, local] of Object.entries(localImages)) {
    const normalizedPath = path.replace(/\\/g, "/");
    const start = normalizedPath.indexOf(PREFIX);
    if (start < 0 || !IMAGE_EXTENSION.test(normalizedPath)) continue;
    entries.set(normalizedPath.slice(start + PREFIX.length), local);
  }

  for (const [relative, local] of entries) {
    const parts = relative.split("/");
    const folder = parts[0].toLowerCase();
    const filename = parts[parts.length - 1].replace(IMAGE_EXTENSION, "");
    if (LOCAL_ONLY.has(folder) && !local) continue;
    const url = LOCAL_ONLY.has(folder)
      ? local!
      : R2_ORIGIN + "icons/weapons/" + parts.map(encodeSegment).join("/");
    if (local && url !== local) fallback.set(url, local);
    const sourceKey = folder + "/" + normalize(filename);
    if (!bySource.has(sourceKey)) bySource.set(sourceKey, url);
    const nameKey = looseName(filename);
    if (!byName.has(nameKey)) byName.set(nameKey, url);
  }

  return {
    // Vault requests include the source and must never cross loot pools.
    find(source: string, name: string) {
      return bySource.get(source.toLowerCase() + "/" + normalize(name));
    },
    // The global feed and loot overlay only contain the weapon's display name.
    // Prefer the exact variant, falling back only when the Adept art is absent.
    findByName(name: string) {
      return byName.get(looseName(name)) ??
        byName.get(looseName(name.replace(/\s*\(Adept\)\s*$/i, "")));
    },
    localFallback(url: string) {
      return fallback.get(url);
    },
  };
}
