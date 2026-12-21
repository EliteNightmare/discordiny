import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GLOBAL_FEED_REFRESH_MS, subscribeGlobalFeedRefresh, fetchGlobalActivityFeed } from "../src/react-app/lib/globalFeedRequest.ts";

import {mergeMaterialNotices,expireMaterialNotice,materialNoticePhase,MATERIAL_IDLE_MS,MATERIAL_FADE_MS} from "../src/react-app/lib/lootMaterialFeed.ts";

test("global feed refreshes every visible minute and on return or paid loot, with cleanup", () => {
  const priorWindow=globalThis.window, priorDocument=globalThis.document, priorNow=Date.now;
  const doc=new EventTarget(), win=new EventTarget();
  doc.visibilityState="visible";
  let callback, interval, cleared=false, now=0, refreshes=0;
  win.setInterval=(cb,ms)=>{callback=cb;interval=ms;return 7;};
  win.clearInterval=id=>{assert.equal(id,7);cleared=true;};
  globalThis.window=win;globalThis.document=doc;Date.now=()=>now;
  let stop;
  try {
    stop=subscribeGlobalFeedRefresh(()=>refreshes++);
    assert.equal(refreshes,1);
    assert.equal(interval,GLOBAL_FEED_REFRESH_MS);
    assert.equal(interval,60_000);
    now+=interval; callback(); assert.equal(refreshes,2);
    doc.visibilityState="hidden";
    now+=interval;callback();assert.equal(refreshes,2);
    doc.visibilityState="visible";doc.dispatchEvent(new Event("visibilitychange"));
    assert.equal(refreshes,3);
    win.dispatchEvent(new Event("focus"));assert.equal(refreshes,3);
    win.dispatchEvent(new Event("discordiny-tracker-loot"));assert.equal(refreshes,4);
    stop();stop=null;assert.equal(cleared,true);
    now+=interval; win.dispatchEvent(new Event("focus"));doc.dispatchEvent(new Event("visibilitychange"));assert.equal(refreshes,4);
  } finally { stop?.(); globalThis.window=priorWindow;globalThis.document=priorDocument;Date.now=priorNow; }
});

test("global feed requests bypass the browser cache and coalesce concurrent readers", async () => {
  const original=globalThis.fetch;
  let calls=0;
  globalThis.fetch=async (url,options)=>{
    assert.equal(url,"/api/game/activity/feed");
    assert.equal(options.cache,"no-store");
    calls++;
    return Response.json({authenticated:true,events:[]});
  };
  try {
    const responses=await Promise.all([fetchGlobalActivityFeed(),fetchGlobalActivityFeed()]);
    assert.equal(calls,1);
    for(const response of responses)assert.deepEqual(await response.json(),{authenticated:true,events:[]});
  } finally {globalThis.fetch=original;}
});

test("cache claims and weekly launcher are in the cache overlay, not the Director grid",()=>{
  const source=readFileSync(new URL("../src/react-app/pages/Activities.tsx",import.meta.url),"utf8");
  const drawer=source.slice(source.indexOf('<DirectorDrawer kind="caches"'),source.indexOf("</DirectorDrawer>",source.indexOf('<DirectorDrawer kind="caches"')));
  assert.match(drawer,/\/api\/game\/pinnacle\/claim/);
  assert.match(drawer,/CACHE_KINDS\.map/);
  assert.match(drawer,/className="director-pinnacle-caches"[\s\S]*?<button type="button" className="director-weekly-caches" onClick/);
  assert.doesNotMatch(source.slice(source.indexOf('<div className="activities-layout">')),/className="director-weekly-caches"/);
  assert.doesNotMatch(source,/SET 24H|saveClaimTimer|explore\/set-max-timer/);
});

test("Director restores a wide main grid and overlays mounted slots and caches",()=>{
  const source=readFileSync(new URL("../src/react-app/pages/Activities.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../src/react-app/pages/Activities.css",import.meta.url),"utf8");
  const header=source.slice(source.indexOf('<header className="activities-header director-header">'),source.indexOf("</header>",source.indexOf('<header className="activities-header director-header">')));
  assert.match(header,/\{dailyShowdownCard\}/);
  assert.match(source,/timer=\{"ROTATES IN "\+rotationTimer\(data.rotation.dailyShowdown\)\}/);
  assert.equal((source.match(/label="DAILY SHOWDOWN"/g)??[]).length,1);
  assert.match(source,/<DirectorDrawer kind="endgame"[\s\S]*?endgameSlots\.map[\s\S]*?<EndgameSlotRunner[\s\S]*?<\/DirectorDrawer>\}\s*<div className="activities-layout">/);
  assert.match(source,/<DirectorDrawer kind="caches"[\s\S]*?director-weekly-caches[\s\S]*?<\/DirectorDrawer>/);
  assert.match(source,/aria-expanded=\{open\} aria-controls=\{kind==="endgame"\?"director-endgame-drawer":"director-cache-drawer"\}/);
  assert.match(source,/inert=\{!open\} aria-hidden=\{!open\}>\{children\}/);
  assert.match(source,/className="director-empty-slot"[\s\S]*?directorySlot.current=index/);
  assert.match(source,/openEndgameActivity\(activity,slot\?\?undefined\)/);
  assert.doesNotMatch(source,/className="director-directory-button"/);
  assert.match(css,/\.director-drawer\{position:fixed/);
  assert.match(css,/\.director-drawer--left\{left:0;transform:translateX\(-100%\);width:min\(310px/);
  assert.match(css,/\.director-drawer--caches\{width:min\(460px/);
  assert.match(css,/\.director-drawer-rail--endgame\{left:min\(310px/);
  assert.match(css,/\.director-drawer-rail--caches\{left:min\(460px/);
  assert.doesNotMatch(source,/<DirectorDrawer side="right"/);
  assert.match(css,/grid-template-columns:minmax\(0,1fr\) var\(--director-sidebar-width\)/);
  assert.doesNotMatch(css,/--director-rail-width/);
  assert.match(css,/\.director-header \.director-daily-showdown\{grid-column:2/);
  assert.match(css,/\.director-active-grid\{display:grid;grid-template-columns:minmax\(0,1fr\);align-items:stretch;gap:8px\}/);
  assert.match(css,/--endgame-slot-height:clamp\(142px,calc\(25dvh - 45px\),184px\)/);
  assert.match(css,/\.director-drawer-toggle\{width:42px;height:clamp/);
  assert.match(source,/getUiIcon\("currencies\/spoils-of-conquest.png"\)/);
  assert.match(source,/\/api\/game\/cache\/icon\?kind=pinnacle/);
  assert.match(source,/setDirectorDrawer\(current=>current===kind\?null:kind\)/);
  assert.match(source,/className=\{`director-drawer-chevron\$\{open\?" points-left":""\}\x60\}/);
  assert.match(css,/\.director-drawer-chevron.points-left\{transform:translateX\(2px\) rotate\(-135deg\)\}/);
  assert.match(source,/<\/aside>\s*<\/div>\s*\{data.pinnacleCaches&&<TrackerHealthNotice/);
  assert.match(css,/activities-sidebar\{align-self:stretch;contain:size;min-height:0\}/);
});

test("endgame slots advance only on a server-confirmed encounter boundary",()=>{
  const runner=readFileSync(new URL("../src/react-app/components/EndgameSlotRunner.tsx",import.meta.url),"utf8");
  const worker=readFileSync(new URL("../src/worker/game/endgame-live.ts",import.meta.url),"utf8");
  assert.match(worker,/Math.floor\(elapsed\/plan.interval\)/);
  assert.match(worker,/if\(resolvedCount<result.encounters.length\)/);
  assert.match(runner,/if\(left>0\)\{timer=window.setTimeout\(tick,250\);return;\}/);
  assert.match(runner,/post\("advance",state.startedAt\)/);
  assert.match(runner,/setResolved\(state.resolvedEncounters/);
  assert.doesNotMatch(runner,/setVisible|duration-left/);
});

test("loot distinguishes the game and preserves activity names, and only crawls require confirmation",()=>{
  const loot=readFileSync(new URL("../src/react-app/components/ActivityLootOverlay.tsx",import.meta.url),"utf8");
  const tracker=readFileSync(new URL("../src/react-app/components/TrackerLootNotifications.tsx",import.meta.url),"utf8");
  const modal=readFileSync(new URL("../src/react-app/components/ActivityRunModal.tsx",import.meta.url),"utf8");
  const weekly=readFileSync(new URL("../src/react-app/components/WeeklyCaches.tsx",import.meta.url),"utf8");
  assert.match(tracker,/origin:"destiny2"/);
  assert.match(loot,/mergeMaterialNotices\(items,\{id:e.id,\.\.\.e.loot\},now\)/);
  assert.match(loot,/CountingAmount amount=\{notice.amount\}\/> \{notice.name\}/);
  assert.match(loot,/fadingRevision===revision\?" is-fading"/);
  assert.match(tracker,/for\(const loot of materialQueue\)showActivityLoot\(loot,presented\)/);
  assert.match(tracker,/let remaining=materialQueue.length\+queue.length/);
  assert.match(modal,/if\(!isCrawl&&!inlineStarted.current\)/);
  assert.match(modal,/phase === "ready" && isCrawl/);
  assert.doesNotMatch(weekly,/a.difficulties.join|DESTINY_LINK_LABELS/);
});

test("material counters merge every activity and game by material, preserving the latest source and gold pulse",()=>{
  let feed=mergeMaterialNotices([],{id:1,source:"The Inverted Spire",materials:{Glimmer:15279,"Armor Plating":917,"Enhancement Core":24}},0);
  const original=feed[0].id;
  feed=mergeMaterialNotices(feed,{id:2,source:"Creation",materials:{Glimmer:18968,"Enhancement Core":58}},1000);
  assert.equal(feed.length,3);
  assert.equal(feed[0].id,original);
  assert.equal(feed[0].amount,34247);
  assert.equal(feed[0].latestSource,"Creation");
  assert.equal(feed[0].mixedSources,true);
  assert.equal(feed[0].goldRevision,null);
  assert.equal(feed.find(n=>n.name==="Enhancement Core").amount,82);
  assert.equal(feed.find(n=>n.name==="Armor Plating").updatedAt,0);
  feed=mergeMaterialNotices(feed,{id:3,source:"Prophecy",origin:"destiny2",materials:{Glimmer:5000}},2000);
  assert.equal(feed[0].id,original);
  assert.equal(feed[0].amount,39247);
  assert.equal(feed[0].goldRevision,3);
  feed=mergeMaterialNotices(feed,{id:4,source:"Prophecy",origin:"discordiny",materials:{Glimmer:1000}},2500);
  assert.equal(feed[0].goldRevision,3,"website loot does not trigger a new gold pulse");
  feed=mergeMaterialNotices(feed,{id:5,source:"The Sieve",origin:"destiny2",materials:{Glimmer:250}},3000);
  assert.equal(feed[0].goldRevision,5,"another D2 drop retriggers the shine on the same row");
  assert.equal(feed[0].amount,40497);
});

test("each material waits five idle seconds; new loot revives a fading counter and invalidates its old expiry",()=>{
  assert.equal(MATERIAL_IDLE_MS,5000);
  assert.equal(MATERIAL_FADE_MS,650);
  let feed=mergeMaterialNotices([],{id:1,materials:{Glimmer:500,"Enhancement Core":3}},0);
  feed=mergeMaterialNotices(feed,{id:2,materials:{Glimmer:400}},2000);
  const old=feed[0],core=feed[1];
  assert.equal(materialNoticePhase(core,4999),"visible");
  assert.equal(materialNoticePhase(core,5000),"fading");
  assert.equal(materialNoticePhase(old,5000),"visible");
  assert.equal(materialNoticePhase(old,7000),"fading");
  feed=mergeMaterialNotices(feed,{id:3,origin:"destiny2",materials:{Glimmer:200}},7300);
  assert.equal(feed.length,1,"untouched materials expire independently");
  assert.equal(feed[0].id,old.id,"drop during fade revives the same animated row");
  assert.equal(feed[0].amount,1100);
  assert.equal(materialNoticePhase(feed[0],7300),"visible");
  assert.equal(materialNoticePhase(feed[0],12300),"fading");
  assert.equal(expireMaterialNotice(feed,old.id,old.revision).length,1,"stale timer cannot remove the revived row");
  assert.equal(materialNoticePhase(feed[0],12950),"expired");
  const fresh=mergeMaterialNotices(feed,{id:4,materials:{Glimmer:50,XP:0,Invalid:-1,Nan:NaN}},12950);
  assert.equal(fresh.length,1);
  assert.notEqual(fresh[0].id,old.id,"a fully expired counter starts fresh");
  assert.equal(fresh[0].amount,50);
  assert.equal(fresh[0].goldRevision,null);
  assert.deepEqual(expireMaterialNotice(fresh,fresh[0].id,fresh[0].revision),[]);
});

test("completed endgame slots show one compact result with the actual failed encounter",()=>{
  const runner=readFileSync(new URL("../src/react-app/components/EndgameSlotRunner.tsx",import.meta.url),"utf8");
  assert.match(runner,/result\?\.encounters\.find\(encounter=>!encounter.cleared\)/);
  assert.match(runner,/result.fullClear\?"ACTIVITY CLEARED":failedEncounter\?`Wiped at \$\{failedEncounter.name\}`/);
  assert.match(runner,/endgame-slot-result" role="status"/);
  assert.doesNotMatch(runner,/endgame-slot-history|result\.encounters\.slice\(0,visible\)/);
});
