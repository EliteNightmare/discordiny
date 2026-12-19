type PoolEntry = { name: string };
type OwnedWeaponRow = { weapon_name: string; masterwork: number };
type PoolMode = "activity" | "vault" | "catalog";

// Match String.trim() for legacy ownership names (including non-space whitespace).
// Keep this expression identical to the optional D1 index in docs/read-efficiency.md.
export const OWNED_NAME_SQL = "lower(trim(weapon_name, char(9,10,11,12,13,32,160,5760,8192,8193,8194,8195,8196,8197,8198,8199,8200,8201,8202,8232,8233,8239,8287,12288,65279)))";

// SQLite lower() is ASCII-only. Include both Unicode cases of catalogue
// characters such as û/Û in Ir Yût; ASCII casing is handled by SQLite itself.
export function sqliteNameKeys(name: string): string[] {
  let keys = [""];
  for (const char of name.trim().toLowerCase()) {
    const upper = char.toUpperCase();
    const options = char.charCodeAt(0) > 127 && upper !== char && upper.toLowerCase() === char
      ? [char, upper] : [char];
    keys = keys.flatMap(prefix => options.map(option => prefix + option));
  }
  return keys;
}

function poolKeys(pool: readonly PoolEntry[], mode: PoolMode): string[] {
  const keys = new Set<string>();
  const add = (name: string) => {
    for (const key of sqliteNameKeys(name)) if (key) keys.add(key);
  };

  for (const { name } of pool) {
    add(name);
    if (mode === "activity") {
      // The reward engines can synthesize Adepts from base-only catalogue rows.
      const base = name.replace(/\s*\(Adept\)\s*$/i, "").trim();
      add(base);
      add(base + " (Adept)");
    } else if (mode === "vault") {
      const base = name.replace(/\s*\((Adept|Timelost|Harrowed)\)\s*$/i, "").trim();
      add(base);
      for (const suffix of ["Adept", "Timelost", "Harrowed"]) add(base + " (" + suffix + ")");
    }
  }
  return [...keys];
}

/** No player inventory is cached. Read only names relevant to the cached pool. */
export async function readPoolOwnership(
  db: D1Database, userId: number, pool: readonly PoolEntry[], mode: PoolMode = "activity",
): Promise<{ results: OwnedWeaponRow[] }> {
  const names = poolKeys(pool, mode);
  const results: OwnedWeaponRow[] = [];
  // D1 permits at most 100 SQL parameters. Leave room for user_id.
  for (let i = 0; i < names.length; i += 90) {
    const chunk = names.slice(i, i + 90);
    const rows = await db.prepare(
      `SELECT weapon_name, masterwork FROM player_weapons
       WHERE user_id = ? AND ${OWNED_NAME_SQL} IN (${chunk.map(() => "?").join(",")})`,
    ).bind(userId, ...chunk).all<OwnedWeaponRow>();
    results.push(...rows.results);
  }
  return { results };
}
