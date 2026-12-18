// The repository's icon paths are also the exact, case-sensitive R2 keys.
// Keep local URLs until the upload has been verified; never generate keys
// from lowercased display names.
const R2_ORIGIN = "https://assets.discordiny.com/";
const PREFIX = "/icons/weapons/";
const LOCAL_ONLY = new Set(["elivagar"]);
const encodeSegment = (part: string) => encodeURIComponent(part).replace(/[!'()*]/g, c => "%" + c.charCodeAt(0).toString(16).toUpperCase());
const normalize = (value: string) => value.trim().toLowerCase().replace(/['’]/g, "'").replace(/\s+/g, " ");
const looseName = (value: string) => value.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");

export function createWeaponIconIndex(localImages: Record<string, string>) {
  const bySource = new Map<string, string>();
  const byName = new Map<string, string>();
  const fallback = new Map<string, string>();

  for (const [path, local] of Object.entries(localImages)) {
    const normalizedPath = path.replace(/\\/g, "/");
    const start = normalizedPath.indexOf(PREFIX);
    if (start < 0 || !/\.png$/i.test(normalizedPath)) continue;
    const relative = normalizedPath.slice(start + PREFIX.length);
    const parts = relative.split("/");
    const folder = parts[0].toLowerCase();
    const filename = parts[parts.length - 1].replace(/\.png$/i, "");
    const url = LOCAL_ONLY.has(folder)
      ? local
      : R2_ORIGIN + "icons/weapons/" + parts.map(encodeSegment).join("/");
    if (url !== local) fallback.set(url, local);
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
