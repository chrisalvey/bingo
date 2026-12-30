// Deals cards against finished games and reports how often each pattern lands.
// usage: node tools/simulate.mjs <folder> [cards per game]
import fs from "node:fs"; import path from "node:path";
import { parse, usage, playerProps, buildProps, settle, deal, scoreCards } from "../supabase/functions/bingo/engine.js";
const dir = process.argv[2], N = +(process.argv[3] || 100), T0 = "2020-01-01T00:00:00Z";
for (const lg of ["nfl", "college-football"]) {
  const games = fs.readdirSync(dir).filter((f) => f.startsWith(lg + "_")).map((f) => parse(JSON.parse(fs.readFileSync(path.join(dir, f))))).sort((a, b) => a.date.localeCompare(b.date));
  const S = {}, scores = []; let n = 0, gm = 0, pool = 0; const tiers = {}, open = {};
  games.forEach((g, i) => {
    const pl = [];
    for (const t of [g.home, g.away]) { const prev = games.slice(0, i).filter((x) => x.home.id === t.id || x.away.id === t.id).slice(-4).reverse(); if (prev.length < 2) return; pl.push(...playerProps(usage(prev, t.id), t.abbr)); }
    const props = buildProps(lg, g.home, g.away, pl); gm++; pool += props.length;
    for (const p of props) { const t = p.p >= 0.8 ? "easy" : p.p >= 0.55 ? "mid" : "hard"; tiers[t] = (tiers[t] || 0) + 1; }
    // First-half player totals are unknown in a finished box score: draw them at their estimated rate.
    const done = settle(props, g).map((p) => (p.kind === "pl" && p.w === "h1" ? { ...p, st: Math.random() < p.p ? "hit" : "dead", at: g.asOf } : p));
    // How many props are still undecided at the start of each quarter (for late joiners)?
    for (const q of [2, 3, 4]) { const part = { ...g, state: "in", period: q, events: g.events.filter((e) => e.q < q), players: {}, teams: {} }; const o = settle(props, part).filter((p) => p.st === "open"); (open[q] ||= []).push(o.length); }
    const res = scoreCards(Array.from({ length: N }, (_, k) => ({ key: k, squares: deal(props), joined_at: T0 })), done);
    for (const c of res) { n++; scores.push(c.score); S.hits = (S.hits || 0) + c.hits; const seen = new Set();
      for (const p of c.pats) if (p.done) { seen.add(p.type); S["n_" + p.type] = (S["n_" + p.type] || 0) + 1; } for (const t of seen) S["any_" + t] = (S["any_" + t] || 0) + 1; }
  });
  scores.sort((a, b) => a - b); const pc = (x) => scores[Math.floor(x * (scores.length - 1))];
  console.log(lg, gm, "games", n, "cards; pool", Math.round(pool / gm), "tiers", Object.fromEntries(Object.entries(tiers).map(([k, v]) => [k, Math.round(v / gm)])));
  console.log(" ", Object.fromEntries(Object.entries(S).map(([k, v]) => [k, +(v / n).toFixed(4)])));
  console.log("  score p10/p50/p90/max", pc(0.1), pc(0.5), pc(0.9), pc(1), " fewest open props at start of Q2/Q3/Q4:", [2, 3, 4].map((q) => Math.min(...open[q])));
}
