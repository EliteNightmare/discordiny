import test from "node:test";
import assert from "node:assert/strict";
import {DatabaseSync} from "node:sqlite";
import {readFileSync} from "node:fs";
import {EXPLORE_MAX_SECONDS,EXPLORATION_TOKEN_INTERVAL_SECONDS,explorationWeaponTokens} from "../src/shared/exploration-rewards.ts";
import {commitExplorationClaim} from "../src/worker/game/exploration-claims.ts";

const hour=3600,user=7;
function database(){
  const sqlite=new DatabaseSync(":memory:");
  sqlite.exec(`
    CREATE TABLE player_cooldowns(user_id INTEGER,activity TEXT,timestamp INTEGER,PRIMARY KEY(user_id,activity));
    CREATE TABLE player_currencies(user_id INTEGER,currency_name TEXT,amount INTEGER,PRIMARY KEY(user_id,currency_name));
    CREATE TABLE player_upgrade_materials(user_id INTEGER,material_name TEXT,amount INTEGER,PRIMARY KEY(user_id,material_name));
    CREATE TABLE player_profiles(user_id INTEGER PRIMARY KEY,exp INTEGER,updated_at TEXT);
    CREATE TABLE player_weapons(user_id INTEGER,weapon_name TEXT,masterwork INTEGER,PRIMARY KEY(user_id,weapon_name));
    CREATE TABLE global_activity_feed(user_id INTEGER,activity_name TEXT,activity_type TEXT,result TEXT,weapon_name TEXT,weapon_adept INTEGER);
    INSERT INTO player_profiles VALUES(7,0,NULL),(8,0,NULL);
    INSERT INTO player_cooldowns VALUES(7,'explore',0),(8,'explore',0);
  `);
  const db={
    prepare(sql){let args=[];return{
      bind(...v){args=v;return this;},
      run(){return{meta:{changes:Number(sqlite.prepare(sql).run(...args).changes)}};}
    };},
    async batch(writes){sqlite.exec("BEGIN");try{const results=writes.map(w=>w.run());sqlite.exec("COMMIT");return results;}catch(e){sqlite.exec("ROLLBACK");throw e;}},
  };
  return {db,sqlite};
}
const claim=(lastClaim,nowSeconds,overrides={})=>({
  user,lastClaim,nowSeconds,zone:"EDZ",currencies:{Glimmer:10},upgrades:{"Enhancement Core":2},xp:5,weapons:[],tokenRewardsEnabled:true,...overrides,
});
const tokens=(sqlite,u=user)=>sqlite.prepare("SELECT amount FROM player_currencies WHERE user_id=? AND currency_name='Weapon Token'").get(u)?.amount??0;
const time=(sqlite,u=user)=>sqlite.prepare("SELECT timestamp FROM player_cooldowns WHERE user_id=? AND activity='explore'").get(u).timestamp;

test("Exploration Weapon Tokens are deterministic full four-hour intervals with a six-token cap",()=>{
  assert.equal(EXPLORATION_TOKEN_INTERVAL_SECONDS,4*hour);
  assert.equal(EXPLORE_MAX_SECONDS,24*hour);
  for(const [seconds,expected] of [[-1,0],[0,0],[4*hour-1,0],[4*hour,1],[7*hour,1],[8*hour-1,1],[8*hour,2],[23*hour,5],[24*hour,6],[100*hour,6],[NaN,0],[Infinity,0]])assert.equal(explorationWeaponTokens(seconds),expected);
});
test("Claim resets elapsed time; partial blocks never carry over and tokens are added to the existing currency balance",async()=>{
  const {db,sqlite}=database();
  sqlite.prepare("INSERT INTO player_currencies VALUES(?,?,?)").run(user,"Weapon Token",9);
  let now=4*hour-1;
  assert.equal(await commitExplorationClaim(db,claim(0,now)),true);
  assert.equal(tokens(sqlite),9);
  assert.equal(time(sqlite),now);
  // One second later is not the former four-hour mark: the clock has reset.
  assert.equal(await commitExplorationClaim(db,claim(now,now+1)),false);
  assert.equal(tokens(sqlite),9);
  let next=now+4*hour;
  assert.equal(await commitExplorationClaim(db,claim(now,next)),true);
  assert.equal(tokens(sqlite),10);
  now=next;next=now+7*hour+59*60;
  assert.equal(await commitExplorationClaim(db,claim(now,next)),true);
  assert.equal(tokens(sqlite),11);
  now=next;next=now+30*hour;
  assert.equal(await commitExplorationClaim(db,claim(now,next)),true);
  assert.equal(tokens(sqlite),17);
  assert.equal(time(sqlite),next);
  assert.equal(await commitExplorationClaim(db,claim(0,next,{user:8,tokenRewardsEnabled:false})),true);
  assert.equal(tokens(sqlite,8),0);
  sqlite.close();
});
test("Concurrent exploration claims cannot duplicate tokens or other rewards, and failed grants preserve the timer",async()=>{
  const {db,sqlite}=database();
  const first=claim(0,8*hour,{weapons:[{name:"Example",adept:false}]});
  const result=await Promise.all([commitExplorationClaim(db,first),commitExplorationClaim(db,first)]);
  assert.equal(result.filter(Boolean).length,1);
  assert.equal(tokens(sqlite),2);
  assert.equal(time(sqlite),8*hour);
  assert.equal(sqlite.prepare("SELECT amount FROM player_currencies WHERE user_id=? AND currency_name='Glimmer'").get(user).amount,10);
  assert.equal(sqlite.prepare("SELECT exp FROM player_profiles WHERE user_id=?").get(user).exp,5);
  assert.equal(sqlite.prepare("SELECT COUNT(*) AS n FROM global_activity_feed").get().n,1);
  sqlite.exec("DROP TABLE player_upgrade_materials");
  await assert.rejects(commitExplorationClaim(db,claim(8*hour,12*hour)));
  assert.equal(time(sqlite),8*hour);
  assert.equal(tokens(sqlite),2);
  assert.equal(sqlite.prepare("SELECT amount FROM player_currencies WHERE user_id=? AND currency_name='Glimmer'").get(user).amount,10);
  sqlite.close();
});
test("Exploration timer preview and claim use the same token thresholds; Vault cards spell out the price",()=>{
  const read=p=>readFileSync(new URL("../"+p,import.meta.url),"utf8");
  const worker=read("src/worker/index.ts");
  assert.match(worker,/const weaponTokens=tokenRewardsEnabled\?explorationWeaponTokens\(elapsedSeconds\):0/);
  assert.match(worker,/if\(weaponTokens>0\)rewards\[WEAPON_TOKEN\]=weaponTokens/);
  assert.match(worker,/await commitExplorationClaim\(c.env.DB/);
  assert.match(read("src/react-app/components/ExplorationTokenReward.tsx"),/explorationWeaponTokens\(elapsedSeconds\)/);
  assert.match(read("src/react-app/pages/Home.tsx"),/<ExplorationTokenReward elapsedSeconds=\{elapsed\}/);
  assert.match(read("src/react-app/pages/Activities.tsx"),/<ExplorationTokenReward elapsedSeconds=\{exploreElapsed\}/);
  assert.match(read("src/react-app/pages/WeaponVault.tsx"),/\{weapon.tokenCost\} Tokens/);
});

test("each paid exploration claim writes a unique bundle key shared by all its weapon records",async()=>{
  const {db,sqlite}=database();
  const weapons=[{name:"A",adept:false},{name:"B (Adept)",adept:true}];
  assert.ok(await commitExplorationClaim(db,claim(0,8*hour,{weapons})));
  assert.ok(await commitExplorationClaim(db,claim(8*hour,16*hour,{zone:"Moon",weapons:[{name:"C",adept:false}]})));
  const rows=sqlite.prepare("SELECT activity_type,activity_name,result,weapon_name FROM global_activity_feed ORDER BY rowid").all();
  assert.match(rows[0].activity_type,/^exploration_claim:/);
  assert.equal(rows[0].activity_type,rows[1].activity_type);
  assert.notEqual(rows[1].activity_type,rows[2].activity_type);
  assert.deepEqual(rows.map(row=>[row.activity_name,row.result,row.weapon_name]),[["Exploration: EDZ","DROP","A"],["Exploration: EDZ","DROP","B (Adept)"],["Exploration: Moon","DROP","C"]]);
  sqlite.close();
});
