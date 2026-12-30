import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
import {activityRewardNames} from "../src/shared/activity-reward-preview.ts";
import {rollBetaVanguardRewards,betaEndgameCompletionBudget} from "../src/worker/game/beta-rewards.ts";
import {rollInfiltrationRewards} from "../src/worker/game/infiltration.ts";
import {rollCrawlRewards} from "../src/worker/game/crawl.ts";
import {rollShowdownCompletionRewards} from "../src/worker/game/showdown.ts";
const names=r=>[...Object.keys(r).filter(name=>name!=="Lumia Leaves"),"XP","Weapon"].sort();
test("Director reward symbols match the actual Beta reward engines (including each pinnacle playlist)",()=>{
  for(const type of ["solo_ops","fireteam_ops","arena_ops"])assert.deepEqual([...activityRewardNames(type)].sort(),names(rollBetaVanguardRewards(type).rewards));
  for(const type of ["raid","dungeon"])assert.deepEqual([...activityRewardNames(type)].sort(),names(betaEndgameCompletionBudget(type).rewards));
  assert.deepEqual([...activityRewardNames("infiltration")].sort(),names(rollInfiltrationRewards()));
  assert.deepEqual([...activityRewardNames("crawl")].sort(),names(rollCrawlRewards()));
  for(const type of ["showdown","daily_showdown"])assert.deepEqual([...activityRewardNames(type)].sort(),names(rollShowdownCompletionRewards(1,0).rewards));
  assert.deepEqual(activityRewardNames("unrecognized"),[]);
  const code=readFileSync(new URL("../src/react-app/pages/Activities.tsx",import.meta.url),"utf8");
  for(const type of ["infiltration","crawl","showdown","daily_showdown"])assert.match(code,new RegExp('rewardType="'+type+'"'));
  assert.match(code,/<ActivityRewardIcons type=\{rewardCategory\} featured=\{featured\}\/>/);
});

test("only featured raids include alloys and featured dungeons include shards",()=>{
  assert.ok(!activityRewardNames("raid").includes("Ascendant Alloy"));
  assert.ok(activityRewardNames("raid",true).includes("Ascendant Alloy"));
  assert.ok(!activityRewardNames("raid",true).includes("Synthweave"));
  for(const featured of [false,true])assert.ok(!activityRewardNames("dungeon",featured).includes("Ascendant Alloy"));
  assert.ok(!activityRewardNames("dungeon").includes("Ascendant Shard"));
  assert.ok(activityRewardNames("dungeon",true).includes("Ascendant Shard"));
  assert.equal(betaEndgameCompletionBudget("raid",false,4).rewards["Ascendant Alloy"],undefined);
  assert.equal(betaEndgameCompletionBudget("raid",true,4).rewards["Ascendant Alloy"]*2,120);
  assert.equal(betaEndgameCompletionBudget("dungeon",true,3).rewards["Ascendant Shard"]*2,60);
});
