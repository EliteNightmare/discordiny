// A PGCR checklist needs one verified example per activity/mode, not every match.
// The legacy table is retained for historical evidence, but ongoing scans aggregate
// samples here and commit their counts together with the verified scan cursor.
export type GlobalDetection = {
  instance: string;
  reference_hash: string;
  director_hash: string;
  mode: number;
  count: number;
  tier?: number | null;
};

export type GlobalActivityVariant = GlobalDetection & {tier:number|null};
export const pgcrDifficulty = (value:unknown):number|null => typeof value==="number"&&Number.isInteger(value)&&value>=0&&value<=2147483647?value:null;

const ready = new WeakSet<D1Database>();
const reportCache = new WeakMap<D1Database, { expires: number; reports: GlobalDetection[] }>();

async function migrate(db: D1Database) {
  const exists = () => db.prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='d2_global_detections'").first();
  if (await exists()) return;
  try {
    // D1 batches are atomic. CREATE TABLE deliberately has no IF NOT EXISTS:
    // another isolate winning the migration must not repeat the expensive backfill.
    await db.batch([
      db.prepare("CREATE TABLE IF NOT EXISTS d2_global_scan (id INTEGER PRIMARY KEY, activated TEXT NOT NULL, cursor TEXT NOT NULL, last_scan TEXT, error TEXT, processed INTEGER DEFAULT 0)"),
      db.prepare("CREATE TABLE IF NOT EXISTS d2_global_pgcr (instance TEXT PRIMARY KEY, reference_hash TEXT, director_hash TEXT, mode INTEGER, period TEXT)"),
      db.prepare("CREATE TABLE IF NOT EXISTS d2_global_categories (hash TEXT PRIMARY KEY, category TEXT NOT NULL, name TEXT NOT NULL, mode_ids TEXT NOT NULL, assigned_at TEXT NOT NULL)"),
      db.prepare("CREATE TABLE d2_global_detections (reference_hash TEXT NOT NULL, director_hash TEXT NOT NULL, mode INTEGER NOT NULL, instance TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(reference_hash,director_hash,mode)) WITHOUT ROWID"),
      db.prepare("INSERT INTO d2_global_detections(reference_hash,director_hash,mode,instance,count) SELECT COALESCE(reference_hash,''),COALESCE(director_hash,''),COALESCE(mode,0),MIN(instance),COUNT(*) FROM d2_global_pgcr GROUP BY COALESCE(reference_hash,''),COALESCE(director_hash,''),COALESCE(mode,0)"),
      db.prepare("CREATE INDEX d2_global_detections_director ON d2_global_detections(director_hash,mode)"),
      // Preserve detections from an older scanner invocation still in flight
      // when this Worker is deployed. The new scanner never appends raw rows.
      db.prepare(`CREATE TRIGGER d2_global_pgcr_legacy_insert AFTER INSERT ON d2_global_pgcr BEGIN
        INSERT INTO d2_global_detections(reference_hash,director_hash,mode,instance,count)
        VALUES(COALESCE(NEW.reference_hash,''),COALESCE(NEW.director_hash,''),COALESCE(NEW.mode,0),NEW.instance,1)
        ON CONFLICT(reference_hash,director_hash,mode) DO UPDATE SET
          instance=MIN(d2_global_detections.instance,excluded.instance),count=d2_global_detections.count+1;
      END`),
    ]);
  } catch (error) {
    // The entire migration rolls back on failure, so an existing table here
    // means another concurrent migration completed successfully.
    if (!(await exists())) throw error;
  }
}

export async function globalChecklistTables(db: D1Database) {
  if (ready.has(db)) return;
  await migrate(db);
  // New evidence is split by the actual PGCR tier. Historical aggregate rows
  // remain untouched; their unclassified balance is derived on read.
  await db.prepare(`CREATE TABLE IF NOT EXISTS d2_global_difficulty_variants (
    reference_hash TEXT NOT NULL, director_hash TEXT NOT NULL, mode INTEGER NOT NULL, tier INTEGER NOT NULL,
    instance TEXT NOT NULL, count INTEGER NOT NULL, PRIMARY KEY(reference_hash,director_hash,mode,tier)
  ) WITHOUT ROWID`).run();
  ready.add(db);
}

export async function readGlobalDetections(db: D1Database): Promise<GlobalDetection[]> {
  await globalChecklistTables(db);
  const cached = reportCache.get(db);
  if (cached && cached.expires > Date.now()) return cached.reports;
  // Only fully resolved global evidence is cached, never user sessions,
  // category assignments, or pending I/O from a different Worker request.
  const result = await db.prepare("SELECT instance,reference_hash,director_hash,mode,count FROM d2_global_detections").all<GlobalDetection>();
  reportCache.set(db, { expires: Date.now() + 60_000, reports: result.results });
  return result.results;
}

// A PGCR signature is the complete hash pair and mode plus its actual difficulty.
// An older report with no recorded tier remains unknown, never guessed from a
// display name or from another report that happened to share a hash.
export async function readGlobalVariants(db:D1Database):Promise<GlobalActivityVariant[]> {
  await globalChecklistTables(db);
  const result=await db.prepare(`WITH known AS (
    SELECT reference_hash,director_hash,mode,SUM(count) AS count FROM d2_global_difficulty_variants GROUP BY reference_hash,director_hash,mode
  )
  SELECT instance,reference_hash,director_hash,mode,tier,count FROM d2_global_difficulty_variants
  UNION ALL
  SELECT d.instance,d.reference_hash,d.director_hash,d.mode,NULL AS tier,d.count-COALESCE(k.count,0) AS count
  FROM d2_global_detections d LEFT JOIN known k USING(reference_hash,director_hash,mode)
  WHERE d.count>COALESCE(k.count,0)`).all<GlobalActivityVariant>();
  return result.results;
}

export async function findGlobalDetection(db: D1Database, hash: string) {
  // Both probes use a leading index column, rather than a full PGCR-table OR scan.
  return await db.prepare("SELECT mode FROM d2_global_detections WHERE reference_hash=? LIMIT 1").bind(hash).first<{mode:number}>()
    ?? await db.prepare("SELECT mode FROM d2_global_detections WHERE director_hash=? LIMIT 1").bind(hash).first<{mode:number}>();
}

export async function commitGlobalScan(db: D1Database, previousCursor: string, cursor: string, reports: GlobalDetection[], error: string | null) {
  const processed = reports.reduce((sum, report) => sum + report.count, 0);
  const writes = reports.map(report => db.prepare(`INSERT INTO d2_global_detections(reference_hash,director_hash,mode,instance,count)
    SELECT ?,?,?,?,? WHERE EXISTS(SELECT 1 FROM d2_global_scan WHERE id=1 AND cursor=?)
    ON CONFLICT(reference_hash,director_hash,mode) DO UPDATE SET
      instance=MIN(d2_global_detections.instance,excluded.instance),count=d2_global_detections.count+excluded.count`)
    .bind(report.reference_hash,report.director_hash,report.mode,report.instance,report.count,previousCursor));
  for(const report of reports){
    const tier=pgcrDifficulty(report.tier);
    if(tier===null)continue;
    writes.push(db.prepare(`INSERT INTO d2_global_difficulty_variants(reference_hash,director_hash,mode,tier,instance,count)
      SELECT ?,?,?,?,?,? WHERE EXISTS(SELECT 1 FROM d2_global_scan WHERE id=1 AND cursor=?)
      ON CONFLICT(reference_hash,director_hash,mode,tier) DO UPDATE SET
        instance=MIN(d2_global_difficulty_variants.instance,excluded.instance),count=d2_global_difficulty_variants.count+excluded.count`)
      .bind(report.reference_hash,report.director_hash,report.mode,tier,report.instance,report.count,previousCursor));
  }
  // Concurrent cron invocations may have sampled the same range. Only the one
  // that still owns the original cursor can record counts or advance progress.
  writes.push(db.prepare("UPDATE d2_global_scan SET cursor=?,last_scan=?,error=?,processed=processed+? WHERE id=1 AND cursor=?")
    .bind(cursor,new Date().toISOString(),error,processed,previousCursor));
  await db.batch(writes);
  reportCache.delete(db);
}
