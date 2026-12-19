// Preserve the exact R2 filenames for both crawl headers and secret artwork.
// The lookup remains available after the local copies have been removed.
export const CRAWL_BANNER_BASE = "https://assets.discordiny.com/banners/crawls/";
export const CRAWL_BANNER_KEYS = ["coil.png", "contest.png", "nether.png"] as const;
const secretKeys = {
  coil: ["coil_special.png", "coil_goblin.png"],
  contest: ["contest_special.png", "contest_1.png", "contest_2.png", "contest_3.png", "contest_4.png"],
  nether: ["nether_special.png", "nether_eye.png"],
} as const;
export const CRAWL_SECRET_KEYS = Object.values(secretKeys).flat();
const allKeys = new Set<string>([...CRAWL_BANNER_KEYS, ...CRAWL_SECRET_KEYS]);
const bannerKeys = new Set<string>(CRAWL_BANNER_KEYS);

export function getCrawlImage(filename: string): string | undefined {
  const key = filename.trim().toLowerCase();
  return allKeys.has(key) ? CRAWL_BANNER_BASE + key : undefined;
}

export function getCrawlBanner(source: string | null | undefined): string | undefined {
  const key = (source?.trim().toLowerCase() ?? "") + ".png";
  return bannerKeys.has(key) ? getCrawlImage(key) : undefined;
}

// Preload only the selected crawl's secret images; its timed interactions
// should not have to wait for the first R2 image request.
export function getCrawlSecretImages(source: string | null | undefined): string[] {
  const key = source?.trim().toLowerCase();
  if (key !== "coil" && key !== "contest" && key !== "nether") return [];
  return secretKeys[key].map(filename => CRAWL_BANNER_BASE + filename);
}
