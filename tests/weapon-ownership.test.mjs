import test from "node:test";
import assert from "node:assert/strict";
import { DatabaseSync } from "node:sqlite";
import { readPoolOwnership, OWNED_NAME_SQL } from "../src/worker/game/weapon-ownership.ts";
import { rollVanguardWeapon } from "../src/worker/game/vanguard.ts";
import { rollEndgameWeapon } from "../src/worker/game/endgame.ts";
import { rollShowdownWeapon } from "../src/worker/game/showdown.ts";
import { rollCrawlWeapon } from "../src/worker/game/crawl.ts";
import { rollInfiltrationWeapon } from "../src/worker/game/infiltration.ts";

const indexSql = `CREATE INDEX idx_perf_owned_weapon_pool ON player_weapons(user_id, ${OWNED_NAME_SQL})`;
function fixture() {
  const sqlite = new DatabaseSync(":memory:");
  sqlite.exec("CREATE TABLE player_weapons(user_id INTEGER, weapon_name TEXT, masterwork INTEGER, UNIQUE(user_id, weapon_name));");
  const insert = sqlite.prepare("INSERT INTO player_weapons VALUES (?,?,?)");
  const reads = [];
  const db = { prepare(sql) { return { bind(...args) {
    return { async all() {
      reads.push({sql,args});
      return { results: sqlite.prepare(sql).all(...args) };
    }};
  }}; }};
  return {sqlite, insert, reads, db};
}
const catalog = [
  {name:"Base only",rarity:"legendary",emoji_id:null},
  {name:"Fang of Ir Yût",rarity:"legendary",emoji_id:null},
  {name:"Fatebringer",rarity:"legendary",emoji_id:null},
  {name:"Fatebringer (Timelost)",rarity:"adept",emoji_id:null},
];

test("targeted reads match activity ownership and keep independent synthetic variant/masterwork records", async () => {
  const {sqlite,insert,reads,db} = fixture();
  for (let i=0;i<500;i++) insert.run(1,"Unrelated "+i,0);
  insert.run(1,"BASE ONLY (ADEPT)",77);
  insert.run(1,"\tFANG OF IR YÛT\n",22);
  insert.run(1,"Fatebringer (Timelost)",34);
  insert.run(2,"Base only",5);
  const old = sqlite.prepare("SELECT weapon_name,masterwork FROM player_weapons WHERE user_id = ?").all(1);
  // Correct even before the index is installed.
  const targeted = (await readPoolOwnership(db,1,catalog)).results;
  assert.equal(targeted.length,3);
  assert.deepEqual(new Map(targeted.map(row=>[row.weapon_name,row.masterwork])),new Map([
    ["BASE ONLY (ADEPT)",77],["\tFANG OF IR YÛT\n",22],["Fatebringer (Timelost)",34],
  ]));
  assert.equal(reads.length,1);
  sqlite.exec(indexSql);
  const {sql,args} = reads[0];
  const plan = sqlite.prepare("EXPLAIN QUERY PLAN "+sql).all(...args).map(row=>row.detail).join(" ");
  assert.match(plan,/idx_perf_owned_weapon_pool.*<expr>=\?/);
  const sorted = rows=>rows.map(r=>r.weapon_name).sort();
  assert.deepEqual(sorted((await readPoolOwnership(db,1,catalog)).results),sorted(targeted));

  // With the actual reward engines, identical random values must produce
  // identical normal/adept results using either full inventory or pool rows.
  const rollers = [
    (pool,owned)=>rollVanguardWeapon(pool,owned),
    (pool,owned)=>rollEndgameWeapon(pool,owned),
    (pool,owned)=>rollShowdownWeapon(pool,owned),
    (pool,owned)=>rollCrawlWeapon("test",pool,owned),
    (pool,owned)=>rollInfiltrationWeapon("test",pool,owned),
  ];
  const originalRandom=Math.random;
  function roll(roller,rows,randoms) {
    const queue=[...randoms];
    Math.random=()=>queue.shift()??0;
    return roller(catalog,rows.map(r=>r.weapon_name));
  }
  try {
    for (const roller of rollers) for (const randoms of [[0.9],[0.01,0.5,0],[0.01,0.01,0],[0.01,0.01,0.99]]) {
      assert.deepEqual(roll(roller,targeted,randoms),roll(roller,old,randoms));
    }
  } finally { Math.random=originalRandom; sqlite.close(); }
});

test("Vault ownership includes synthetic Adept, Timelost, Harrowed and handles empty/large pools", async () => {
  const {sqlite,insert,reads,db} = fixture();
  sqlite.exec(indexSql);
  insert.run(1,"Base only (Adept)",5);
  insert.run(1,"Base only (Harrowed)",6);
  insert.run(1,"Base only (Timelost)",7);
  insert.run(1,"Base unrelated",8);
  assert.deepEqual((await readPoolOwnership(db,1,[{name:"Base only"}],"vault")).results.map(r=>r.masterwork).sort(),[5,6,7]);
  const before=reads.length;
  assert.deepEqual(await readPoolOwnership(db,1,[]),{results:[]});
  assert.equal(reads.length,before);
  const large=Array.from({length:130},(_,i)=>({name:"Weapon "+i}));
  for (const item of large) insert.run(1,item.name+" (Adept)",0);
  const owned = await readPoolOwnership(db,1,large);
  assert.equal(owned.results.length,130);
  assert.ok(reads.every(r=>r.args.length<=100));
  assert.equal((await readPoolOwnership(db,1,[{name:"Base only"}],"catalog")).results.length,0);
  sqlite.close();
});
