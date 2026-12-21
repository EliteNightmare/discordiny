import test from "node:test";
import assert from "node:assert/strict";
import { contestPosition,scrambleContestSlider,swapContestPieces } from "../src/react-app/lib/contestPuzzle.ts";
import { readFileSync } from "node:fs";
test("wide Contest board maps all four positions and rejects outside releases",()=>{
  const rect={left:35,top:15,width:512,height:288};
  assert.deepEqual([[36,16],[300,16],[36,160],[300,160]].map(([x,y])=>contestPosition(rect,x,y)),[0,1,2,3]);
  assert.equal(contestPosition(rect,547,100),null);
  assert.equal(contestPosition(rect,34,100),null);
});
test("shuffle never starts in solved order, and swapping retains all IDs for server validation",()=>{
  const pieces=[1,2,3,4].map(id=>({id}));
  const shuffled=scrambleContestSlider(pieces,()=>.9999);
  assert.deepEqual(shuffled.map(p=>p.id),[2,1,3,4]);
  assert.deepEqual(swapContestPieces(shuffled,0,1).map(p=>p.id),[1,2,3,4]);
  assert.deepEqual(swapContestPieces(shuffled,0,4),shuffled);
  assert.deepEqual(pieces.map(p=>p.id),[1,2,3,4]);
});
test("Contest uses un-cropped artwork and supports accessible select-and-swap",()=>{
  const css=readFileSync(new URL("../src/react-app/components/ActivityRunModal.css",import.meta.url),"utf8");
  const source=readFileSync(new URL("../src/react-app/components/ActivityRunModal.tsx",import.meta.url),"utf8");
  assert.match(css,/\.activity-run-contest-slide-board\s*\{[^}]*aspect-ratio:16\/9/);
  assert.match(css,/\.activity-run-contest-slide-tile img\s*\{[^}]*object-fit:contain/);
  assert.match(source,/onPointerUp=\{end\}/);
  assert.match(source,/aria-pressed=\{selected===index\}/);
  assert.match(source,/resolveCrawlSecret\(contestPieces.map\(piece => piece.id\)\)/);
});
