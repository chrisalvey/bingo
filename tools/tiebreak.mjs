// Two full cards level on points: the first to fill wins, everywhere a winner is shown.
// usage: node tools/tiebreak.mjs <folder>
import assert from "node:assert/strict"; import { scoreCards, ahead } from "../supabase/functions/bingo/engine.js"; import { makeService } from "../supabase/functions/bingo/service.js"; import { memStore } from "./replay.mjs";
const T = Date.parse("2026-01-01T18:00:00Z"), iso = (m) => new Date(T + m * 6e4).toISOString();
// late: for each player, which squares fill late and when. Everything else fills together at minute 10.
async function run(late) {
  const mk = (id, m) => ({ id, st: "hit", cur: 1, n: 1, p: 0.5, at: iso(m), t: id, s: "x", d: id, kind: "ev", grp: id }), props = [], store = memStore(), now = T + 3 * 36e5;
  const card = (x, l) => [...Array(25)].map((_, i) => { if (i === 12) return "FREE"; props.push(mk(x + i, l[i] || 10)); return x + i; });
  const A = card("a", late[0]), B = card("b", late[1]);
  await store.insertGame({ id: "nfl-1234", league: "nfl", event_id: "1234", kickoff: iso(0), claimed_at: iso(0), updated_at: iso(0), final: true, props, info: { state: "post", home: { abbr: "H", score: 1 }, away: { abbr: "A", score: 0 } } });
  for (const [f, x] of [["Ann", A], ["Bob", B]]) await store.addCard("nfl-1234", { first: f, last: "Test", key: `${f.toLowerCase()} test` }, x, iso(0));
  const sc = scoreCards(store.C, props); for (const c of sc) await store.setCard(c.id, { score: c.score, full_at: c.full ? new Date(c.full).toISOString() : null });
  const svc = makeService({ store, espn: async () => { throw 0; }, now: () => now }), r = await svc.state("nfl-1234", "#p0", true), o = await svc.overall("week");
  return { sc, ranks: r.board.map((b) => `${b.rank} ${b.name}`), scores: r.board.map((b) => b.score), recap: r.recap, wins: Object.fromEntries(o.list.map((p) => [p.name, p.wins])) };
}
const same = await run([{}, {}]); assert.deepEqual(same.ranks, ["1 Ann T", "1 Bob T"]); assert.equal(same.recap.winners.length, 2); assert.equal(same.recap.tiebreak, false); assert.deepEqual(same.wins, { "Ann T": 1, "Bob T": 1 });
// Bob is late on the plus sign (7) and frame (1) but fills his card at 20. Ann is late only on the big X (6), at 30. Two firsts each.
const b = await run([{ 6: 30 }, { 7: 20, 1: 20 }]); assert.equal(b.scores[0], b.scores[1]); assert.deepEqual(b.ranks, ["1 Bob T", "2 Ann T"]); assert.deepEqual(b.recap.winners, ["Bob T"]); assert.equal(b.recap.tiebreak, true); assert.deepEqual(b.wins, { "Bob T": 1, "Ann T": 0 });
// Ordinary ties, without full cards, are still shared.
assert.ok(!ahead({ score: 40, full: null }, { score: 40, full: null }));
console.log("same time:", same.ranks, same.scores, "| first to fill wins:", b.ranks, b.scores);
