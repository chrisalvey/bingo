// Checks how squares for players who aren't playing are handled, before and during a game.
// usage: node tools/absent.mjs <folder> <league_eventid>
import assert from "node:assert/strict"; import fs from "node:fs"; import { memStore, fakeEspn } from "./replay.mjs"; import { makeService } from "../supabase/functions/bingo/service.js";
const [, , dir, lg] = process.argv, full = JSON.parse(fs.readFileSync(`${dir}/${lg}.json`)), T = full.drives.previous.flatMap((d) => d.plays).map((p) => Date.parse(p.wallclock)).filter(Boolean), t0 = Math.min(...T), end = Math.max(...T), id = (lg.startsWith("nfl") ? "nfl-" : "cfb-") + lg.split("_")[1];
let hide = new Set(); const clock = { t: t0 - 36e5 }, feed = fakeEspn(lg + ".json", clock);
// A hidden player never takes the field: a backup gets his stats.
const espn = async (p) => { const d = await feed(p); if (p.endsWith("event=" + lg.split("_")[1])) for (const t of d.boxscore.players || []) for (const s of t.statistics) for (const a of s.athletes) if (hide.has(String(a.athlete.id))) a.athlete = { ...a.athlete, id: "9" + a.athlete.id, displayName: "Backup Player" }; return d; };
const store = memStore(), svc = makeService({ store, espn, now: () => clock.t }), row = () => store.G.get(id), N = 40, names = [...Array(N)].map((_, i) => ["Player" + String.fromCharCode(65 + (i % 26)), "Test" + String.fromCharCode(65 + Math.floor(i / 26))]);
for (const [f, l] of names) await svc.join(id, f, l);
const on = (w) => store.C.filter((c) => c.squares.some((s) => row().props.find((p) => p.id === s)?.who === w)).length, qbs = [...new Set(row().props.filter((p) => p.stat === "cmp").map((p) => p.who))], rb = row().props.find((p) => p.stat === "car").who;
assert.ok(qbs.length, "needs a quarterback"); const [q1, q2] = qbs;
// 1. Named as out before kickoff: gone from the game and from every card, nobody loses a swap.
const before = structuredClone(store.C); assert.ok(on(q1) > 0); row().out = [q1]; clock.t += 6 * 6e4; await svc.tick();
assert.equal(row().props.filter((p) => p.who === q1).length, 0); assert.equal(on(q1), 0); assert.ok(store.C.every((c) => c.swaps === 0 && new Set(c.squares).size === 25));
for (const c of store.C) { const o = before.find((x) => x.id === c.id); c.squares.forEach((s, i) => { if (s !== o.squares[i]) assert.ok(o.squares[i].startsWith(`p.${q1}.`), "only his squares change"); }); }
assert.ok(row().props.every((p) => p.p > 0 && p.st === "open"), "added squares have odds");
// 2. Not named, but never shows up: free swaps once the game is well along.
const target = q2 || rb; hide = new Set([target]); let first = null, wrong = new Set(), done = 0, dealt = 0;
for (clock.t = t0; clock.t <= end; clock.t += 6e4) { await svc.tick(); const i = row().info; if (i.state !== "in") continue;
  for (const w of i.quiet) if (w !== target) wrong.add(w);
  if (!first && i.quiet.includes(target)) { first = `Q${i.period} ${i.clock}`;
    const left = store.C.filter((c) => c.squares.some((s) => { const p = row().props.find((x) => x.id === s); return p?.who === target && p.st === "open"; }));
    for (const c of left) { const tag = "#" + store.P.find((p) => p.key === c.key).id; let r = await svc.state(id, tag, true); assert.ok(r.me.out.length); store.C.find((x) => x.id === c.id).swaps = 3; // all swaps used
      const n = r.me.out.length; for (const s of [...r.me.out]) { r = await svc.swap(id, tag, s); done++; assert.ok(!r.swappedIn.startsWith(`p.${target}.`)); assert.equal(store.C.find((x) => x.id === c.id).swaps, 3); }
      assert.equal(r.me.out.length, 0, `${n} swapped`); const other = r.me.ids.find((s, k) => s !== "FREE" && r.me.sq[k][0] === "open"); if (other) await assert.rejects(svc.swap(id, tag, other), /used all your swaps/); }
    for (let k = 0; k < 30; k++) { const r = await svc.join(id, "Late" + "abcdefghijklmnopqrstuvwxyzabcd"[k] + "abcdefghijklmnopqrstuvwxyzabcd"[29 - k], "Comer"); if (r.me.ids.some((s) => s.startsWith(`p.${target}.`))) dealt++; } } }
assert.ok(first, "never noticed he was missing"); assert.equal(dealt, 0, "dealt to a late joiner");
console.log(lg, "noticed at", first, "| free swaps", done, "| late cards with him", dealt, "| others flagged at some point", wrong.size, "| never in the box", [...wrong].filter((w) => !JSON.stringify(full.boxscore.players).includes(`"id":"${w}"`)).length);
