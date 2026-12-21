import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { CRAWL_BANNER_KEYS, CRAWL_SECRET_KEYS, getCrawlBanner, getCrawlImage, getCrawlSecretImages } from "../src/react-app/lib/crawlBanners.ts";

test("all 12 migrated crawl images use exact PNG names in the shared R2 folder",()=>{
  const keys=["coil.png","contest.png","nether.png","coil_goblin.png","coil_special.png","contest_1.png","contest_2.png","contest_3.png","contest_4.png","contest_special.png","nether_eye.png","nether_special.png"];
  assert.deepEqual([...CRAWL_BANNER_KEYS,...CRAWL_SECRET_KEYS].sort(),keys.sort());
  for(const key of keys)assert.equal(getCrawlImage(key),"https://assets.discordiny.com/banners/crawls/"+key);
  for(const source of ["coil","contest","nether"])assert.equal(getCrawlBanner(source),"https://assets.discordiny.com/banners/crawls/"+source+".png");
  for(const source of ["raid","goa","coil_goblin","unknown",null,undefined])assert.equal(getCrawlBanner(source),undefined);
  assert.equal(getCrawlImage("../coil.png"),undefined);
  assert.equal(getCrawlImage("unknown.png"),undefined);
});

test("crawl secret preload is limited to the selected activity's artwork",()=>{
  for(const [source,count] of [["coil",2],["contest",5],["nether",2]]){
    const assets=getCrawlSecretImages(source);
    assert.equal(assets.length,count);
    assert.ok(assets.every(url=>url.includes("/banners/crawls/"+source+"_")));
  }
  assert.deepEqual(getCrawlSecretImages(""),[]);
  assert.deepEqual(getCrawlSecretImages("goa"),[]);
});

test("Director and Vault banners and the crawl secret modal use the R2 mapping",()=>{
  for(const file of ["pages/Activities.tsx","pages/VaultCategory.tsx","pages/WeaponVault.tsx"]){
    const code=readFileSync(new URL("../src/react-app/"+file,import.meta.url),"utf8");
    assert.match(code,/getCrawlBanner\(/);
    assert.doesNotMatch(code,/assets\/general\/crawls/);
    assert.doesNotMatch(code,/\.\.\/assets\/general\//);
  }
  const modal=readFileSync(new URL("../src/react-app/components/ActivityRunModal.tsx",import.meta.url),"utf8");
  assert.doesNotMatch(modal,/assets\/general\/crawls|const crawlImages/);
  assert.match(modal,/getCrawlSecretImages\(crawlSource\)/);
  assert.match(modal,/getCrawlImage\("nether_eye\.png"\)/);
  assert.match(modal,/getCrawlImage\("coil_goblin\.png"\)/);
  for(const key of CRAWL_SECRET_KEYS)assert.ok(modal.includes('"'+key+'"'),key);
});

test("Nether eyes use a transparent full-modal overlay with no extra framed field",()=>{
  const modal=readFileSync(new URL("../src/react-app/components/ActivityRunModal.tsx",import.meta.url),"utf8");
  const css=readFileSync(new URL("../src/react-app/components/ActivityRunModal.css",import.meta.url),"utf8");
  const overlay=css.match(/\.activity-run-inline-nether\s*\{([^}]+)\}/)?.[1];
  assert.ok(overlay);
  assert.match(overlay,/position:\s*absolute/);
  assert.match(overlay,/inset:\s*0/);
  assert.match(overlay,/pointer-events:\s*none/);
  assert.match(overlay,/border:\s*0/);
  assert.match(overlay,/background:\s*transparent/);
  assert.doesNotMatch(overlay,/(?:min-)?height\s*:/);
  assert.doesNotMatch(modal+css,/activity-run-nether-field/);
  assert.match(modal,/<div className="activity-run-inline-nether">\s*\{result.secret.challenge.eyes/);
  assert.match(modal,/pointerEvents:\s*"auto"/);
  assert.match(modal,/void resolveCrawlSecret\(next.slice\(0, 5\)\)/);
});
