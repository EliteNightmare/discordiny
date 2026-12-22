// Uploaded by the owner into one R2 prefix. All filenames are preserved
// except lucentfireteam.png, whose R2 object is now savathunspire.png.
export const PINNACLE_BANNER_BASE = "https://assets.discordiny.com/banners/pinnacle/";
export const PINNACLE_BANNER_KEYS = [
  "battlegrounds.png", "cos.png", "empirehunt.png", "eow.png",
  "exochallenge.png", "fishbg.png", "greathunt.png", "sieve.png", "savathunspire.png",
  "grandmaster.png", "nightfall.png", "nightmarehunt.png", "sos.png", "strike.png",
] as const;
const keys = new Set<string>(PINNACLE_BANNER_KEYS);
const bySource = new Map([
  ["bgs", "battlegrounds.png"], ["emph", "empirehunt.png"], ["nigh", "nightmarehunt.png"],
  ["seraph", "exochallenge.png"], ["sieve", "sieve.png"], ["lucent", "savathunspire.png"],
  ["cos", "cos.png"], ["sos", "sos.png"], ["eow", "eow.png"],
]);

export function getPinnacleImage(filename: string): string | undefined {
  const normalized = filename.trim().toLowerCase();
  const key = normalized === "lucentfireteam.png" ? "savathunspire.png" : normalized;
  return keys.has(key) ? PINNACLE_BANNER_BASE + key : undefined;
}

export function getPinnacleBanner(source: string | null | undefined): string | undefined {
  const key = bySource.get(source?.trim().toLowerCase() ?? "");
  return key ? getPinnacleImage(key) : undefined;
}
