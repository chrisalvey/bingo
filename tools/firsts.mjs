// The first bonuses shown on screen must add up to the points on the board, for every player, all game long.
// usage: node tools/firsts.mjs <folder> <league_eventid>
import assert from "node:assert/strict"; import fs from "node:fs"; import { memStore, fakeEspn } from "./replay.mjs"; import { makeService } from "../supabase/functions/bingo/service.js"; import { PATTERNS, KINDS, FIRST_BONUS } from "../supabase/functions/bingo/engine.js";
const [, , dir, lg] = process.argv, full = JSON.parse(fs.readFileSync(`${dir}/${lg}.json`)), T = full.drives.previous.flatMap((d) => d.plays).map((p) => Date.parse(p.wallclock)).filter(Boolean), t0 = Math.min(...T), end = Math.max(...T), id = (lg.startsWith("nfl") ? "nfl-" : "cfb-") + lg.split("_")[1];
const clock = { t: t0 - 36e5 }, store = memStore(), svc = makeService({ store, espn: fakeEspn(lg + ".json", clock), now: () => clock.t }), PT = Object.fromEntries(PATTERNS.map((p) => [p.id, p]));
assert.deepEqual(new Set(Object.keys(KINDS)), new Set(PATTERNS.map((p) => p.type)));
for (const [f, l] of [["Ann", "Baker"], ["Sam", "Stone"], ["Pat", "Moss"]]) await svc.join(id, f, l);
let seen = {}, sample = new Set(), checks = 0;
for (clock.t = t0; clock.t <= end + 6e4; clock.t += 12e4) {
  const r = await svc.state(id, "#p0", true), shown = {};
  for (const e of r.feed.filter((e) => e.k === "bingo")) { seen[e.ref] = e; if (e.s.includes("first")) sample.add(e.s); }
  for (const b of r.board) { const ev = Object.values(seen).filter((e) => e.who[0] === b.name && b.pats.length), pts = b.pats.reduce((n, p) => n + PT[p].pts, 0) + b.firsts.length * FIRST_BONUS;
    assert.equal(b.score, b.hits + pts, "score adds up"); 
    const now = r.feed.filter((e) => e.k === "bingo" && e.who[0] === b.name), said = now.reduce((n, e) => n + [...e.s.matchAll(/\+(\d+)/g)].reduce((x, m) => x + +m[1], 0), 0);
    if (r.feed.length < 14) { assert.equal(said, pts, `${b.name}: Just happened says ${said}, earned ${pts}`); checks++; } }
}
console.log(lg, "ok, compared", checks, "| e.g.", [...sample].slice(0, 3).join(" | "));
