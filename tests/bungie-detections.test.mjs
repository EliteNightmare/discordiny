// Run with Node 24+: node --test tests/bungie-detections.test.mjs
import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { globalChecklistTables, readGlobalDetections, findGlobalDetection, commitGlobalScan, readGlobalVariants, pgcrDifficulty } from "../src/worker/bungie-detections.ts";

// Real SQLite plus a minimal adapter for D1's prepared statements and atomic batches.
function database() {
  const sql = new DatabaseSync(":memory:");
  const statements = [];
  const db = {
    prepare(query) {
      statements.push(query);
      const statement = {
        values: [],
        query,
        bind(...values) { this.values = values; return this; },
        all() { return Promise.resolve({results: sql.prepare(query).all(...this.values).map(row => ({...row}))}); },
        first() { return this.all().then(result => result.results[0] ?? null); },
        run() { return Promise.resolve(sql.prepare(query).run(...this.values)); },
      };
      return statement;
    },
    async batch(batch) {
      sql.exec("BEGIN");
      try {
        const results = [];
        for (const statement of batch) results.push(await statement.run());
        sql.exec("COMMIT");
        return results;
      } catch (error) {
        sql.exec("ROLLBACK");
        throw error;
      }
    },
  };
  return {sql, db, statements};
}
function legacy(sql) {
  sql.exec(`
    CREATE TABLE d2_global_scan (id INTEGER PRIMARY KEY, activated TEXT NOT NULL, cursor TEXT NOT NULL, last_scan TEXT, error TEXT, processed INTEGER DEFAULT 0);
    CREATE TABLE d2_global_pgcr (instance TEXT PRIMARY KEY, reference_hash TEXT, director_hash TEXT, mode INTEGER, period TEXT);
    CREATE INDEX d2_global_pgcr_hashes ON d2_global_pgcr(reference_hash,director_hash,mode);
    CREATE TABLE d2_global_categories (hash TEXT PRIMARY KEY, category TEXT NOT NULL, name TEXT NOT NULL, mode_ids TEXT NOT NULL, assigned_at TEXT NOT NULL);
    INSERT INTO d2_global_scan VALUES(1,'2026-12-01','120',NULL,NULL,3);
    INSERT INTO d2_global_pgcr VALUES('100','1000','2000',10,'2026-12-01'),('110','1000','2000',10,'2026-12-01'),('120','1000','3000',12,'2026-12-01');
    INSERT INTO d2_global_categories VALUES('2000','Lost Sectors','Example activity','10','2026-12-01');
  `);
}

test("migrates historical detections once, preserves evidence and manual categories", async () => {
  const {db,sql,statements} = database();
  legacy(sql);
  await globalChecklistTables(db);
  assert.deepEqual(await readGlobalDetections(db), [
    {instance:"100",reference_hash:"1000",director_hash:"2000",mode:10,count:2},
    {instance:"120",reference_hash:"1000",director_hash:"3000",mode:12,count:1},
  ]);
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_global_pgcr").get().n,3);
  assert.equal(sql.prepare("SELECT category FROM d2_global_categories WHERE hash='2000'").get().category,"Lost Sectors");
  assert.equal(sql.prepare("SELECT cursor FROM d2_global_scan WHERE id=1").get().cursor,"120");
  await globalChecklistTables(db);
  await readGlobalDetections(db);
  assert.equal(statements.filter(query => query.includes("FROM d2_global_pgcr GROUP BY")).length,1);
  assert.equal(statements.filter(query => query.startsWith("SELECT instance,reference_hash")).length,1);
  // A fresh Worker isolate must not repeat migration.
  const secondBinding = {...db};
  await globalChecklistTables(secondBinding);
  assert.equal(statements.filter(query => query.includes("FROM d2_global_pgcr GROUP BY")).length,1);
});

test("commits aggregate counts and cursor atomically, rejects stale cron writes", async () => {
  const {db,sql} = database();
  legacy(sql);
  await globalChecklistTables(db);
  const reports = [
    {instance:"130",reference_hash:"1000",director_hash:"2000",mode:10,count:8},
    {instance:"140",reference_hash:"4000",director_hash:"5000",mode:84,count:2},
  ];
  await readGlobalDetections(db);
  await commitGlobalScan(db,"120","150",reports,null);
  await commitGlobalScan(db,"120","160",reports,null);
  const detections = await readGlobalDetections(db);
  assert.equal(detections.length,3);
  assert.equal(detections.find(report => report.director_hash==="2000").count,10);
  assert.equal(detections.find(report => report.director_hash==="5000").count,2);
  assert.equal(sql.prepare("SELECT processed FROM d2_global_scan WHERE id=1").get().processed,13);
  assert.equal(sql.prepare("SELECT cursor FROM d2_global_scan WHERE id=1").get().cursor,"150");
  assert.equal(sql.prepare("SELECT COUNT(*) AS n FROM d2_global_pgcr").get().n,3);
});

test("both hash lookups use indexes and missing activities remain unverified", async () => {
  const {db,sql,statements} = database();
  legacy(sql);
  await globalChecklistTables(db);
  assert.deepEqual(await findGlobalDetection(db,"1000"),{mode:10});
  assert.deepEqual(await findGlobalDetection(db,"3000"),{mode:12});
  assert.equal(await findGlobalDetection(db,"9999"),null);
  for (const query of new Set(statements.filter(query => query.startsWith("SELECT mode FROM")))) {
    const plan = sql.prepare("EXPLAIN QUERY PLAN "+query).all("1000").map(row => row.detail).join(" ");
    assert.match(plan,/SEARCH.*(?:PRIMARY KEY|INDEX)/);
    assert.doesNotMatch(plan,/SCAN/);
  }
  // Old in-flight scanner inserts are covered, and duplicate legacy inserts
  // do not increment counts a second time.
  sql.exec("INSERT OR IGNORE INTO d2_global_pgcr VALUES('190','6000','7000',5,'2026-12-01')");
  sql.exec("INSERT OR IGNORE INTO d2_global_pgcr VALUES('190','6000','7000',5,'2026-12-01')");
  assert.deepEqual(await findGlobalDetection(db,"7000"),{mode:5});
  assert.equal(sql.prepare("SELECT count FROM d2_global_detections WHERE director_hash='7000'").get().count,1);
});

test("initializes a fresh database without needing any pre-existing tables", async () => {
  const {db} = database();
  await globalChecklistTables(db);
  assert.deepEqual(await readGlobalDetections(db),[]);
});

test("difficulty evidence preserves complete hash pairs and never counts a report twice",async()=>{
  const {db,sql}=database();
  legacy(sql);
  await globalChecklistTables(db);
  const initial=await readGlobalVariants(db);
  assert.equal(initial.length,2);
  assert.ok(initial.every(v=>v.tier===null));
  const reports=[
    {instance:"130",reference_hash:"1000",director_hash:"2000",mode:10,tier:1,count:3},
    {instance:"140",reference_hash:"1000",director_hash:"2000",mode:10,tier:3,count:2},
    {instance:"150",reference_hash:"1000",director_hash:"3000",mode:12,tier:3,count:1},
    {instance:"160",reference_hash:"1000",director_hash:"2000",mode:10,tier:null,count:1},
  ];
  await commitGlobalScan(db,"120","160",reports,null);
  await commitGlobalScan(db,"120","170",reports,null);
  const variants=await readGlobalVariants(db);
  const count=(director,tier)=>variants.find(v=>v.director_hash===director&&v.tier===tier)?.count;
  assert.equal(count("2000",null),3);
  assert.equal(count("2000",1),3);
  assert.equal(count("2000",3),2);
  assert.equal(count("3000",null),1);
  assert.equal(count("3000",3),1);
  assert.equal(variants.reduce((sum,v)=>sum+v.count,0),10);
  assert.equal((await readGlobalDetections(db)).reduce((sum,v)=>sum+v.count,0),10);
  assert.equal(sql.prepare("SELECT processed FROM d2_global_scan WHERE id=1").get().processed,10);
  assert.equal(pgcrDifficulty(0),0);
  for(const value of [null,undefined,"3",-1,3.5,NaN])assert.equal(pgcrDifficulty(value),null);
  // A legacy scanner running during deployment contributes unknown-tier evidence.
  sql.exec("INSERT INTO d2_global_pgcr VALUES('190','1000','2000',10,'2026-12-01')");
  assert.equal((await readGlobalVariants(db)).find(v=>v.director_hash==="2000"&&v.tier===null).count,4);
});
