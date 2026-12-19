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

test("cache claims are in the Director header and the obsolete Exploration control is gone",()=>{
  const source=readFileSync(new URL("../src/react-app/pages/Activities.tsx",import.meta.url),"utf8");
  const header=source.slice(source.indexOf('<header className="activities-header director-header">'),source.indexOf("</header>",source.indexOf('<header className="activities-header director-header">')));
  assert.match(header,/\/api\/game\/pinnacle\/claim/);
  assert.match(header,/CACHE_KINDS\.map/);
  assert.doesNotMatch(header,/className="director-weekly-caches"/);
  assert.match(source,/<div className="activities-sidebar">[\s\S]*?className="director-weekly-caches" onClick[\s\S]*?aria-label="Global announcements"/);
  assert.doesNotMatch(source.slice(source.indexOf('<aside\n')),/className="director-pinnacle-caches"/);
  assert.doesNotMatch(source,/SET 24H|saveClaimTimer|explore\/set-max-timer/);
});

test("weekly cache launcher matches the measured daily card height and preserves feed space",()=>{
  const source=readFileSync(new URL("../src/react-app/pages/Activities.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../src/react-app/pages/Activities.css",import.meta.url),"utf8");
  const weekly=readFileSync(new URL("../src/react-app/components/WeeklyCaches.css",import.meta.url),"utf8");
  assert.match(source,/dailyCards\.map\(card => card\.getBoundingClientRect\(\)\.height\)/);
  assert.match(source,/dailyCards\.forEach\(card => observer\.observe\(card\)\)/);
  assert.match(source,/weeklyButton\.style\.setProperty\("--daily-cache-card-height",/);
  assert.match(source,/main\.getBoundingClientRect\(\)\.height - weeklyHeight - sidebarGap/);
  assert.match(css,/height:var\(--daily-cache-card-height,180px\);box-sizing:border-box/);
  assert.match(weekly,/activities-sidebar \.director-weekly-caches:not\(:disabled\)/);
});
