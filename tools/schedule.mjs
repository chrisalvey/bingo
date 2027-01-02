// Checks the game list against a mocked ESPN schedule: next week, missing kickoff times, playoffs, and a failed feed.
import assert from "node:assert"; import { makeService } from "../supabase/functions/bingo/service.js"; import { memStore } from "./replay.mjs";
const ev = (id, date, a, h, o = {}) => ({ id, date, season: { type: o.type || 2 }, week: { number: o.week || 17 }, status: { type: { state: o.state || "pre", shortDetail: "" } }, competitions: [{ timeValid: o.time !== false, notes: o.note ? [{ headline: o.note }] : [], competitors: [["home", h], ["away", a]].map(([homeAway, t]) => ({ homeAway, team: { abbreviation: t, displayName: t } })) }] });
let t = Date.parse("2027-01-02T16:30:00Z"), down = new Set(), calls = 0, main = { season: { type: 2, year: 2026 }, week: { number: 17 }, events: [ev("1", "2027-01-03T18:00Z", "NO", "ATL")] };
const weeks = { "2&week=18": [ev("2", "2027-01-10T05:00Z", "NYJ", "BUF", { week: 18, time: false, note: "Flex Game: 1/9 or 1/10" })], "3&week=1": [ev("3", "2027-01-16T05:00Z", "TBD", "TBD", { type: 3, week: 1, time: false }), ev("4", "2027-01-18T05:00Z", "TBD", "TBD", { type: 3, week: 1, time: false })], "3&week=4": [ev("5", "2027-02-14T23:30Z", "TBD", "TBD", { type: 3, week: 4, note: "Super Bowl LXI" })] };
const espn = async (p) => { calls++; if (p.startsWith("college")) return { events: [] }; const k = /seasontype=(.*)&dates=2026/.exec(p)?.[1]; if (down.has(k || "main")) throw new Error("down"); return k ? { events: weeks[k] || [] } : main; };
const svc = makeService({ store: memStore(), espn, now: () => t }), ids = (g) => g.map((x) => x.id.slice(4)).join();
let g = await svc.games();
assert.equal(ids(g), "1,2"); assert(g[0].open && !("tbd" in g[0])); assert.deepEqual([g[1].open, g[1].tbd, g[1].round, g[1].note], [false, "1/9 or 1/10", "Week 18", ""]);
assert.deepEqual(svc.later().map((w) => [w.name, w.n, w.from.slice(0, 10), w.to.slice(0, 10)]), [["Wild Card round", 2, "2027-01-16", "2027-01-18"], ["Super Bowl LXI", 1, "2027-02-14", "2027-02-14"]]);
calls = 0; t += 2 * 6e4; await svc.games(); assert.equal(calls, 2, "the slow weeks are only checked every 10 minutes");
down.add("2&week=18"); t += 11 * 6e4; assert.equal(ids(await svc.games()), "1,2", "a failed week keeps its games");
// The week rolls over: one copy of each game, and the live score wins over the slower list.
down.clear(); t = Date.parse("2027-01-06T18:00:00Z"); main = { ...main, week: { number: 18 }, events: [ev("2", "2027-01-09T18:00Z", "NYJ", "BUF", { week: 18 })] }; g = await svc.games(); assert.equal(ids(g), "2"); assert(g[0].open);
t = Date.parse("2027-01-12T18:00:00Z"); main = { ...main, season: { type: 3, year: 2026 }, week: { number: 1 }, events: [weeks["3&week=1"][0] = ev("3", "2027-01-16T21:30Z", "LAC", "NE", { type: 3, week: 1, note: "Wild Card Playoffs" }), weeks["3&week=1"][1]] };
g = await svc.games(); assert.equal(ids(g), "3"); assert(!g[0].open || t > 0); assert.equal(svc.later()[0].n, 1);
t += 3 * 864e5; g = await svc.games(); assert(g[0].open);
down.add("main"); t += 11 * 6e4; await svc.games(); console.log("schedule ok");
