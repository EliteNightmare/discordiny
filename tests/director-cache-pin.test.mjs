import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=path=>readFileSync(new URL("../src/react-app/"+path,import.meta.url),"utf8");
test("one cache pin spans daily and weekly, uses local persistence, and precedes announcements",()=>{
 const page=read("pages/Activities.tsx"),weekly=read("components/WeeklyCaches.tsx"),pin=read("components/PinnedCache.tsx");
 assert.match(page,/useState<CachePin\|null>\(readCachePin\)/);
 assert.match(page,/sameCachePin\(current,pin\)\?null:pin/);
 assert.match(pin,/localStorage\.setItem\(STORAGE_KEY,JSON\.stringify\(pin\)\)/);
 const header=page.slice(page.indexOf('<header className="activities-header director-header">'),page.indexOf('</header>',page.indexOf('<header className="activities-header director-header">')));
 assert.match(header,/<PinnedCache/);
 const sidebar=page.slice(page.indexOf('<aside className="activities-sidebar"'),page.indexOf('</aside>',page.indexOf('<aside className="activities-sidebar"')));
 assert.match(sidebar,/<section className="global-activity-feed"/);
 assert.doesNotMatch(sidebar,/<PinnedCache/);
 assert.match(page,/status\?pin="\+weeklyPinKind/);
 assert.match(page,/if\(!weeklyPinKind\|\|weeklyOpen\|\|!data\?\.pinnacleCaches\)return/);
 assert.match(weekly,/<CachePinButton active=\{pinnedKind===cache.kind\}/);
 assert.match(page,/onUnpin=\{\(\)=>setCachePin\(null\)\}/);
 assert.match(pin,/pinnedDailyProgress/);
});
test("mobile director uses three square operation cards and two side-by-side featured groups",()=>{
 const css=read("pages/Activities.css"),page=read("pages/Activities.tsx");
 const mobile=css.slice(css.lastIndexOf("@media(max-width:700px)"));
 assert.match(mobile,/director-operation-columns \.activities-grid\{grid-template-columns:repeat\(3,minmax\(0,1fr\)\)/);
 assert.match(mobile,/activities-endgame-directory\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(mobile,/activities-endgame-group>\.activities-grid\{grid-template-columns:repeat\(2,minmax\(0,1fr\)\)/);
 assert.match(mobile,/aspect-ratio:1;min-height:0/);
 for(const label of ["Solo","Fireteam","Arena","Infil","Showdown","Crawl"])assert.ok(page.includes('mobileLabel="'+label+'"'));
 assert.match(mobile,/exploration-activity-row\{grid-template-columns:minmax\(0,1fr\) minmax\(75px,\.37fr\)/);
});


test("pin sits in an independent header cell and the desktop feed stretches to the endgame buttons",()=>{
 const css=read("pages/Activities.css");
 assert.match(css,/director-header>\.director-pinned-cache\{grid-column:3;justify-self:end;align-self:end;width:var\(--director-sidebar-width\)/);
 assert.match(css,/activities-sidebar\{align-self:stretch;contain:size;min-height:0\}/);
 assert.match(css,/activities-main>\.activities-endgame-directory,[\s\S]*?activities-main>\.activities-destination-section\{margin-bottom:0\}/);
 assert.match(css,/global-activity-feed \.global-activity-feed-inner \.global-activity-feed-events\{flex:1 1 auto;min-height:0;max-height:none;overflow-y:auto/);
 assert.match(css,/director-header>\.director-pinned-cache\{grid-column:1\/-1;width:min\(100%,520px\);justify-self:center\}/);
});
