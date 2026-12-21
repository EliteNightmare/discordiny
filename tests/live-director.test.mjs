import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { GLOBAL_FEED_REFRESH_MS, subscribeGlobalFeedRefresh, fetchGlobalActivityFeed } from "../src/react-app/lib/globalFeedRequest.ts";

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
  const drawer=source.slice(source.indexOf('<DirectorDrawer side="right"'),source.indexOf("</DirectorDrawer>",source.indexOf('<DirectorDrawer side="right"')));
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
  assert.match(source,/<DirectorDrawer side="left"[\s\S]*?endgameSlots\.map[\s\S]*?<EndgameSlotRunner[\s\S]*?<\/DirectorDrawer>\}\s*<div className="activities-layout">/);
  assert.match(source,/<DirectorDrawer side="right"[\s\S]*?director-weekly-caches[\s\S]*?<\/DirectorDrawer>/);
  assert.match(source,/aria-expanded=\{open\} aria-controls=\{id\}/);
  assert.match(source,/inert=\{!open\} aria-hidden=\{!open\}>\{children\}/);
  assert.match(source,/className="director-empty-slot"[\s\S]*?directorySlot.current=index/);
  assert.match(source,/openEndgameActivity\(activity,slot\?\?undefined\)/);
  assert.doesNotMatch(source,/className="director-directory-button"/);
  assert.match(css,/\.director-drawer\{position:fixed/);
  assert.match(css,/\.director-drawer--left\{left:0;transform:translateX\(-100%\);width:min\(310px/);
  assert.match(css,/\.director-drawer--right\{right:0;transform:translateX\(100%\)\}/);
  assert.match(css,/grid-template-columns:minmax\(0,1fr\) var\(--director-sidebar-width\)/);
  assert.doesNotMatch(css,/--director-rail-width/);
  assert.match(css,/\.director-header \.director-daily-showdown\{grid-column:2/);
  assert.match(css,/\.director-active-grid\{display:grid;grid-template-columns:minmax\(0,1fr\);align-items:stretch;gap:8px\}/);
  assert.match(css,/--endgame-slot-height:clamp\(142px,calc\(25dvh - 45px\),184px\)/);
  assert.match(css,/\.director-drawer-toggle\{position:absolute;top:50%;transform:translateY\(-50%\);width:38px;height:clamp/);
  assert.match(source,/const pointsLeft=\(side==="left"\)===open/);
  assert.match(source,/className=\{`director-drawer-chevron\$\{pointsLeft\?" points-left":""\}\x60\}/);
  assert.match(css,/\.director-drawer-chevron.points-left\{transform:translateX\(2px\) rotate\(-135deg\)\}/);
  assert.match(source,/<\/aside>\s*<\/div>\s*\{data.pinnacleCaches&&<TrackerHealthNotice/);
  assert.match(source,/Math\.floor\(main\.getBoundingClientRect\(\)\.height\)/);
});

test("endgame rewards and cache progress wait for the authoritative finish time",()=>{
  const runner=readFileSync(new URL("../src/react-app/components/EndgameSlotRunner.tsx",import.meta.url),"utf8");
  const worker=readFileSync(new URL("../src/worker/index.ts",import.meta.url),"utf8");
  assert.match(worker,/activity.encounters.length \* encounterSeconds/);
  assert.match(worker,/nowSeconds - startedAt < runDurationSeconds/);
  assert.match(runner,/if\(left>0\)\{timer=window.setTimeout\(tick,500\);return;\}/);
  assert.match(runner,/finishRequest.current=post\("finish"\)/);
  assert.doesNotMatch(runner,/post\("start"\)\.then\(\(\)=>post\("finish"\)\)/);
});

test("loot distinguishes the game and preserves activity names, and only crawls require confirmation",()=>{
  const loot=readFileSync(new URL("../src/react-app/components/ActivityLootOverlay.tsx",import.meta.url),"utf8");
  const tracker=readFileSync(new URL("../src/react-app/components/TrackerLootNotifications.tsx",import.meta.url),"utf8");
  const modal=readFileSync(new URL("../src/react-app/components/ActivityRunModal.tsx",import.meta.url),"utf8");
  const weekly=readFileSync(new URL("../src/react-app/components/WeeklyCaches.tsx",import.meta.url),"utf8");
  assert.match(tracker,/origin:"destiny2"/);
  assert.match(loot,/item.loot.source!==e.loot.source/);
  assert.match(loot,/CountingAmount amount=\{amount\}\/> \{name\} from/);
  assert.match(modal,/if\(!isCrawl&&!inlineStarted.current\)/);
  assert.match(modal,/phase === "ready" && isCrawl/);
  assert.doesNotMatch(weekly,/a.difficulties.join|DESTINY_LINK_LABELS/);
});
