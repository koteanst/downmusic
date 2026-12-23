import { test } from "node:test";
import assert from "node:assert/strict";
import { buildSync } from "esbuild";
import { resolve } from "node:path";
const bundle = buildSync({ entryPoints: [resolve("src/features/sources/match.ts")], bundle: true, platform: "node", format: "esm", write: false }).outputFiles[0].text;
const { exactMatch, parseRequests, availableModes, uniqueSelection, unambiguousMatches } = await import("data:text/javascript;base64," + Buffer.from(bundle).toString("base64"));
const target = {title:"Мало тебя", artist:"SEREBRO", duration:226};
test("unicode matching and known duration", () => {
  assert.equal(exactMatch(target, {title:"мало тебя", artist:"serebro", duration:225}), true);
  assert.equal(exactMatch(target, {title:"Мало тебя", artist:"SEREBRO", duration:190}), false);
});
test("never substitutes a remix, cover, or different artist", () => {
  for (const row of [{...target,title:"Мало тебя (Remix)"},{...target,artist:"SEREBRO tribute"},{...target,title:"Мало тебя cover"}]) assert.equal(exactMatch(target,row),false);
});
test("parses pasted track lines without assuming a genre", () => {
  assert.deepEqual(parseRequests("IOWA | Маршрутка\nKai Angel | andy warhol\n\n"), [
    {artist:"IOWA",title:"Маршрутка",duration:0},{artist:"Kai Angel",title:"andy warhol",duration:0},
  ]);
});
test("same selected set at eligible concurrency", () => {
  assert.deepEqual(availableModes(1),[1]);
  assert.deepEqual(availableModes(4),[1,4]);
  assert.deepEqual(availableModes(8),[1,4,8]);
  assert.deepEqual(availableModes(0),[]);
});

test("select all deduplicates and never selects ambiguous versions", () => {
  const a={id:"a"},b={id:"b"},c={id:"c"};
  assert.deepEqual(unambiguousMatches([{exact:[a]},{exact:[b,c]},{exact:[]},{exact:[a]},{exact:[b]}]),[a,b]);
  assert.deepEqual(uniqueSelection([a],[a,b,c],2),[a,b]);
  assert.deepEqual(uniqueSelection([a],[b,c],1),[a]);
});
