import test from "node:test";
import assert from "node:assert/strict";
import {readFileSync} from "node:fs";
const read=path=>readFileSync(new URL("../src/react-app/"+path,import.meta.url),"utf8");
test("one cache pin spans daily and weekly, uses local persistence, and precedes announcements",()=>{
 const page=read("pages/Activities.tsx"),weekly=read("components/WeeklyCaches.tsx"),pin=read("components/PinnedCache.tsx");
 assert.match(page,/useState<CachePin\|null>\(readCachePin\)/);
 assert.match(page,/sameCachePin\(current,pin\)\?null:pin/);
 assert.match(pin,/localStorage\.setItem\(STORAGE_KEY,JSON\.stringify\(pin\)\)/);
 assert.match(page,/<aside ref=\{globalFeedRef\} className="activities-sidebar"[\s\S]*?<PinnedCache[\s\S]*?<section className="global-activity-feed"/);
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
