// Uploaded destination banners preserve the exact public/destinations filenames.
export const DESTINATION_BANNER_BASE = "https://assets.discordiny.com/banners/destinations/";
export const DESTINATION_BANNER_KEYS = [
  "cosmodrome", "edz", "nessus", "dreaming_city", "moon", "europa",
  "throne_world", "neomuna", "pale_heart", "plaguelands",
] as const;
const known = new Set<string>(DESTINATION_BANNER_KEYS);

export function getDestinationBanner(name: string): string {
  const key = name.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "");
  return DESTINATION_BANNER_BASE + (known.has(key) ? key : "cosmodrome") + ".png";
}
