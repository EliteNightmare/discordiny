// Uploaded endgame banners use the original, case-sensitive PNG filenames,
// but are separated by activity kind in R2. Keep the keys independent of
// the local repository so removing the migrated files cannot break lookups.
export const ENDGAME_BANNER_BASE = "https://assets.discordiny.com/banners/";

export const RAID_BANNER_KEYS = [
  "ce", "dsc", "gos", "kf", "levi", "lw", "ron", "scourge", "se", "udp", "vog", "vow",
] as const;

export const DUNGEON_BANNER_KEYS = [
  "dual", "eq", "goa", "gotd", "poh", "proph", "sd", "sotw", "st", "vh", "wr",
] as const;

const raids = new Set<string>(RAID_BANNER_KEYS);
const dungeons = new Set<string>(DUNGEON_BANNER_KEYS);

export function getEndgameBanner(source: string | null | undefined): string | undefined {
  const key = source?.trim().toLowerCase() ?? "";
  const folder = raids.has(key) ? "raids" : dungeons.has(key) ? "dungeons" : null;
  return folder ? ENDGAME_BANNER_BASE + folder + "/" + key + ".png" : undefined;
}
