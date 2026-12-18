/** One completion event per run, with additional weapon drops as DROP events.
 * Keep completion statistics correct even when a run awards several weapons.
 */
type WeaponDrop = { dropped: boolean; name: string | null; adept: boolean };
type FeedRow = { result: "CLEAR" | "WIPE" | "DROP"; name: string | null; adept: number };

export function activityFeedRows(weapons: readonly WeaponDrop[], result: "CLEAR" | "WIPE" = "CLEAR"): FeedRow[] {
  const drops = weapons.filter(weapon => weapon.dropped && !!weapon.name);
  if (!drops.length) return [{result, name:null, adept:0}];
  return drops.map((weapon,index) => ({
    result:index===0?result:"DROP",
    name:weapon.name,
    adept:weapon.adept?1:0,
  }));
}
