import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { getDestinationBanner,DESTINATION_BANNER_KEYS } from "../src/react-app/lib/destinationBanners.ts";

test("all ten destinations use their exact PNG object names from R2",()=>{
 const names=["Cosmodrome","EDZ","Nessus","Dreaming City","Moon","Europa","Throne World","Neomuna","Pale Heart","Plaguelands"];
 assert.equal(names.length,DESTINATION_BANNER_KEYS.length);
 names.forEach((name,i)=>assert.equal(getDestinationBanner(name),"https://assets.discordiny.com/banners/destinations/"+DESTINATION_BANNER_KEYS[i]+".png"));
 assert.equal(getDestinationBanner("dreaming_city"),"https://assets.discordiny.com/banners/destinations/dreaming_city.png");
 assert.equal(getDestinationBanner("not-a-destination"),"https://assets.discordiny.com/banners/destinations/cosmodrome.png");
});
test("homepage backgrounds and travel views no longer require public/destinations",()=>{
 for(const file of ["Home.tsx","Profile.tsx","Activities.tsx","Home.css"]){
  const source=readFileSync(new URL("../src/react-app/pages/"+file,import.meta.url),"utf8");
  assert.doesNotMatch(source,/(?:['"`]|url\()\/destinations\//,file);
  if(file.endsWith(".tsx"))assert.match(source,/destinationBanners/);
 }
 const css=readFileSync(new URL("../src/react-app/pages/Home.css",import.meta.url),"utf8");
 assert.match(css,/https:\/\/assets\.discordiny\.com\/banners\/destinations\/europa\.png/);
 assert.match(css,/https:\/\/assets\.discordiny\.com\/banners\/destinations\/dreaming_city\.png/);
});

test("exploration destination artwork preserves intrinsic aspect ratio",()=>{
 const css=readFileSync(new URL("../src/react-app/pages/Activities.css",import.meta.url),"utf8");
 assert.match(css,/\.exploration-rewards-banner\s*\{\s*background-size: cover;/);
 assert.doesNotMatch(css,/background-size:\s*112% 112%/);
});
