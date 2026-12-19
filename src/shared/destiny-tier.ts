// Confirmed by the Discordiny owner against actual Destiny 2 PGCRs.
// These are PGCR tier indices, not the legacy DestinyActivityDifficultyTier enum.
export const PGCR_TIER_DIFFICULTIES = ["Standard","Advanced","Expert","Master","Grandmaster","Ultimate"] as const;
export type PgcrTierDifficulty = typeof PGCR_TIER_DIFFICULTIES[number];

export function difficultyForTier(tier:unknown):PgcrTierDifficulty|null {
  return typeof tier==="number"&&Number.isInteger(tier)&&tier>=6&&tier<=11
    ?PGCR_TIER_DIFFICULTIES[tier-6]:null;
}

export function normalizedDifficultyLabel(value:string){
  return value.trim().toLowerCase().replace(/\s+(?:difficulty|mode)$/,"");
}

// Preserve saved legacy Normal rewards for tier 6. If a separate Standard
// rule exists, the matching code prefers that explicit label.
export function difficultyMatchesTier(label:string,tier:unknown){
  const mapped=difficultyForTier(tier);
  if(!mapped)return false;
  const normalized=normalizedDifficultyLabel(label);
  return normalized===mapped.toLowerCase()||(tier===6&&normalized==="normal");
}
