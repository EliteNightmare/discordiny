import test from "node:test";
import assert from "node:assert/strict";
import {sourceWeaponCatalog,allWeaponCatalog} from "../src/worker/game/weapon-catalog.ts";

test("source and full catalog caches are isolated by host and lookup mode, with database fallback", async()=>{
  const cache=new Map(),reads=[];
  globalThis.caches={default:{
    async match(request){return cache.get(request.url)?.clone();},
    async put(request,response){cache.set(request.url,response.clone());}
  }};
  const context=host=>({req:{url:`https://${host}/api/game/weapons`},executionCtx:{waitUntil(){}},env:{DB:{
    prepare(sql){let source=null;return {bind(value){source=value;return this;},async all(){reads.push([host,sql,source]);return {results:[{name:source??"All",source,rarity:"legendary",emoji_id:null,activity_type:null}]};}};}
  }}});
  const beta=context("beta.discordiny.com"),main=context("discordiny.com");
  assert.deepEqual(await sourceWeaponCatalog(beta,"bgs"),await sourceWeaponCatalog(beta,"bgs"));
  assert.equal(reads.length,1);
  await sourceWeaponCatalog(beta,"nf");await sourceWeaponCatalog(beta,"bgs","lower");
  await sourceWeaponCatalog(main,"bgs");
  await allWeaponCatalog(beta,"name");await allWeaponCatalog(beta,"name");
  assert.equal(reads.length,5);
  cache.clear();await sourceWeaponCatalog(beta,"bgs");assert.equal(reads.length,6);
  globalThis.caches.default.match=async()=>{throw Error("cache down");};
  await sourceWeaponCatalog(beta,"gm");assert.equal(reads.length,7);
});
