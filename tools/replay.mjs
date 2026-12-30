// Replays a finished game play by play through the real service with an in-memory database.
// usage: node tools/replay.mjs <folder> [league_eventid]
import fs from "node:fs"; import path from "node:path"; import assert from "node:assert/strict";
import { makeService } from "../supabase/functions/bingo/service.js";
import { parse } from "../supabase/functions/bingo/engine.js";
const dir = process.argv[2], files = fs.readdirSync(dir).filter((f) => /^(nfl|college-football)_/.test(f));
const read = (f) => JSON.parse(fs.readFileSync(path.join(dir, f)));
export function memStore() {
  const G = new Map(), C = [], M = [], R = [], S = [], P = []; const cp = (x) => (x ? structuredClone(x) : null);
  return { G, C, S, P, people: async () => P.map(cp), played: async (k) => { const c = C.filter((x) => x.key === k), i = c.length && G.get(c.at(-1).game).info; return { games: c.length, recent: i ? `${i.away.abbr} at ${i.home.abbr}` : null }; }, swapCard: async (id, used, p) => { const c = C.find((x) => x.id === id); if (c.swaps !== used) return false; Object.assign(c, p); return true; },
    messages: async (i) => M.filter((m) => m.g === i).slice(-30).map(cp), say: async (g, p, body, at) => { M.push({ id: M.length, g, key: p, body, at: Date.parse(at) }); },
    reactions: async (i) => R.filter((r) => r.g === i).map(cp), react: async (g, p, ref, emoji) => { const k = R.findIndex((r) => r.g === g && r.key === p && r.ref === ref && r.emoji === emoji); k < 0 ? R.push({ g, key: p, ref, emoji }) : R.splice(k, 1); },
    finalScores: async () => C.filter((c) => G.get(c.game).final && c.score != null).map((c) => ({ game: c.game, key: c.key, score: c.score, full_at: c.full_at })), started: async () => [...G.values()].filter((g) => !g.final).map(cp),
    pushes: async (ids) => S.filter((s) => ids.includes(s.person_id)).map(cp), addPush: async (person_id, sub) => { S.push({ endpoint: sub.endpoint, person_id, sub }); }, dropPush: async (e) => { const i = S.findIndex((s) => s.endpoint === e); if (i >= 0) S.splice(i, 1); },
    getGame: async (i) => cp(G.get(i)), insertGame: async (g) => { if (!G.has(g.id)) G.set(g.id, { out: [], ...cp(g) }); }, saveGame: async (g) => { G.set(g.id, { ...cp(g), claimed_at: G.get(g.id).claimed_at }); },
    claim: async (i, before, at) => { const g = G.get(i); if (g.claimed_at > before) return false; g.claimed_at = at; return true; }, active: async () => [...G.values()].filter((g) => !g.final).map(cp),
    cards: async (i) => C.filter((c) => c.game === i).map(cp), setCard: async (id, p) => Object.assign(C.find((c) => c.id === id), p),
    addCard: async (game, { first, last, key }, squares, at) => { if (!P.some((p) => p.key === key)) P.push({ id: "p" + P.length, first, last, key }); if (!C.some((c) => c.game === game && c.key === key)) C.push({ id: C.length + 1, game, key, person_id: key, swaps: 0, notified: [], squares, joined_at: at }); } };
}
// Cut a finished summary down to what ESPN would have shown at time t.
export function at(full, t) {
  const s = structuredClone(full);
  // Some finished games carry mis-stamped plays: never let time run backwards.
  let mx = 0; for (const p of full.drives.previous.flatMap((d) => d.plays)) { mx = Math.max(mx, Date.parse(p.wallclock) || 0); p.wallclock = new Date(mx).toISOString(); }
  const all = full.drives.previous.flatMap((d) => d.plays), seen = all.filter((p) => Date.parse(p.wallclock) <= t), last = seen[seen.length - 1], done = seen.length === all.length;
  s.drives = { previous: [] };
  for (const d of full.drives.previous) { const pl = d.plays.filter((p) => Date.parse(p.wallclock) <= t); if (!pl.length) continue; if (pl.length === d.plays.length) s.drives.previous.push({ ...d }); else { if (s.drives.current) s.drives.previous.push(s.drives.current); s.drives.current = { ...d, plays: pl, result: undefined }; } }
  const c = s.header.competitions[0]; for (const x of c.competitors) x.score = String(last ? (x.homeAway === "home" ? last.homeScore : last.awayScore) : 0);
  if (!done) c.status = !last ? { type: { state: "pre", completed: false, name: "STATUS_SCHEDULED" } } : { period: last.period.number, displayClock: last.clock.displayValue, type: { state: "in", completed: false, name: last.type.text === "End of Half" ? "STATUS_HALFTIME" : last.type.text === "End Period" ? "STATUS_END_PERIOD" : "STATUS_IN_PROGRESS" } };
  // Approximate live box score: scale totals by share of the game played.
  const f = done ? 1 : seen.length / all.length;
  for (const tm of s.boxscore.players || []) for (const st of tm.statistics) for (const a of st.athletes) a.stats = a.stats.map((v) => (/^-?\d+$/.test(v) ? String(Math.floor(v * f)) : /^\d+\/\d+$/.test(v) ? v.split("/").map((n) => Math.floor(n * f)).join("/") : v));
  for (const tm of s.boxscore.teams || []) for (const x of tm.statistics || []) if (/^\d+$/.test(x.displayValue)) x.displayValue = String(Math.floor(x.displayValue * f));
  return s;
}
export function fakeEspn(target, clock) {
  const lg = target.split("_")[0], ev = target.split("_")[1].replace(".json", ""), full = read(target);
  return async (p) => { let m;
    if ((m = /teams\/(\d+)\/schedule\?seasontype=(\d)/.exec(p))) return { events: m[2] === "3" ? [] : files.filter((f) => f.startsWith(lg)).map((f) => [f, read(f)]).filter(([, d]) => d.header.competitions[0].competitors.some((c) => String(c.id) === m[1])).map(([f, d]) => ({ id: f.split("_")[1].replace(".json", ""), date: d.header.competitions[0].date, competitions: [{ status: { type: { completed: true } } }] })) };
    if ((m = /summary\?event=(\d+)/.exec(p))) return m[1] === ev ? at(full, clock.t) : read(`${lg}_${m[1]}.json`);
    if (p.includes("scoreboard")) return { events: [] }; throw new Error(p); };
}
if (process.argv[1].endsWith("replay.mjs")) for (const lg of process.argv[3] ? [process.argv[3] + ".json"] : ["nfl", "college-football"].map((l) => files.filter((f) => f.startsWith(l + "_")).pop())) {
  const full = read(lg), g = parse(full), T = full.drives.previous.flatMap((d) => d.plays).map((p) => Date.parse(p.wallclock)).filter(Boolean), start = Math.min(...T), end = Math.max(...T);
  const clock = { t: start - 3 * 36e5 }, store = memStore(), svc = makeService({ store, espn: fakeEspn(lg, clock), now: () => clock.t });
  const id = (lg.startsWith("nfl") ? "nfl-" : "cfb-") + lg.split("_")[1].replace(".json", "");
  for (const n of ["Chris", "Sam", "Pat", "Alex"]) await svc.join(id, n, "Tester");
  await svc.join(id, "  chris ", "tester"); assert.equal(store.C.length, 4, "same name must reopen the same card");
  let flips = 0, prev = {};
  for (clock.t = start; clock.t <= end + 15 * 6e4; clock.t += 20e3) {
    await svc.tick();
    for (const p of store.G.get(id).props) { if (prev[p.id] === "hit" && p.st !== "hit") { flips++; console.log("   un-hit:", p.id, p.st); } if (prev[p.id] === "dead" && p.st !== "dead") console.log("   revived:", p.id); prev[p.id] = p.st; }
    if (clock.t - start > 80 * 6e4 && !store.C.some((c) => c.key === "late tester")) { const r = await svc.join(id, "Late", "Tester"); assert.equal(r.me.hits, 0, "late joiner starts at zero"); }
  }
  const row = store.G.get(id); assert.ok(row.final, "game finalised"); assert.ok(row.props.every((p) => p.st !== "open"), "everything settled");
  const r = await svc.state(id, "Chris Tester", true);
  console.log(lg, g.away.abbr, g.away.score, g.home.abbr, g.home.score, "un-hits", flips, "\n ", r.board.map((b) => `${b.rank}. ${b.name} ${b.score} (${b.hits} sq, ${b.pats.join(" ") || "-"}; first ${b.firsts.join(" ") || "-"})`).join("\n  "));
  assert.deepEqual(new Set(r.me.ids).size, 25); console.log("  ", Object.values(r.defs).map((d, i) => `${d.t} [${d.s}]`).join(" | ")); console.log("   state reply bytes", JSON.stringify(await svc.state(id, "Chris Tester")).length);
}
