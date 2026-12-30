// Exercises swaps, chat, reactions, alerts, recap and overall standings on a replayed game.
// usage: node tools/features.mjs <folder> <league_eventid>
import fs from "node:fs"; import assert from "node:assert/strict"; import { memStore, fakeEspn } from "./replay.mjs";
import { makeService } from "../supabase/functions/bingo/service.js"; import { okEndpoint } from "../supabase/functions/bingo/push.js";
const [, , dir, lg] = process.argv, full = JSON.parse(fs.readFileSync(`${dir}/${lg}.json`)), T = full.drives.previous.flatMap((d) => d.plays).map((p) => Date.parse(p.wallclock)).filter(Boolean), kick = Date.parse(full.header.competitions[0].date), end = Math.max(...T);
const clock = { t: kick - 36e5 }, store = memStore(), sent = [], id = (lg.startsWith("nfl") ? "nfl-" : "cfb-") + lg.split("_")[1];
const svc = makeService({ store, espn: fakeEspn(lg + ".json", clock), now: () => clock.t, push: { key: async () => "k", send: async (s, m) => { sent.push(m); return s.endpoint.includes("gone") ? "gone" : "sent"; } } });
const no = (p, re) => assert.rejects(p, (e) => re.test(e.message) || assert.fail(e.message));
for (const n of ["Chris", "Sam", "Pat"]) await svc.join(id, n, "Tester");
let r = await svc.state(id, "Chris Tester", true); const [a, b] = r.me.ids.filter((x) => x !== "FREE");
assert.equal(r.me.swaps, 3); await no(svc.swap(id, "Nobody Tester", b), /Get a card/); await no(svc.swap(id, "Chris Tester", "FREE"), /isn't on/);
r = await svc.swap(id, "Chris Tester", a); assert.ok(!r.me.ids.includes(a)); assert.equal(r.me.swaps, 2); assert.equal(new Set(r.me.ids).size, 25); assert.ok(r.defs[r.swappedIn]); await no(svc.swap(id, "Chris Tester", a), /isn't on your card/);
{ const two = await Promise.allSettled([svc.swap(id, "Pat Tester", (await svc.state(id, "Pat Tester", true)).me.ids[0]), svc.swap(id, "Pat Tester", (await svc.state(id, "Pat Tester", true)).me.ids[1])]); const m = (await svc.state(id, "Pat Tester")).me; assert.equal(3 - m.swaps, two.filter((x) => x.status === "fulfilled").length, "double taps never lose a swap"); }
await svc.say(id, "Sam Tester", "  you're\n going   down <b>  "); await no(svc.say(id, "Sam Tester", "again"), /Slow/); await no(svc.say(id, "Pat Tester", " "), /Type/); await no(svc.say(id, "Pat Tester", "x".repeat(141)), /140/);
r = await svc.state(id, "Pat Tester"); assert.equal(r.chat[0].body, "you're going down <b>");
const keys = { p256dh: "B".repeat(87), auth: "a".repeat(22) }; await svc.pushOn(id, "Chris Tester", { endpoint: "https://fcm.googleapis.com/x", keys }); await svc.pushOn(id, "Sam Tester", { endpoint: "https://web.push.apple.com/gone", keys });
await no(svc.pushOn(id, "Pat Tester", { endpoint: "https://evil.example/x", keys }), /supported/); assert.ok(!okEndpoint("https://fcm.googleapis.com.evil.com/x") && !okEndpoint("http://fcm.googleapis.com/x") && okEndpoint("https://web.push.apple.com/abc"));
sent.length = 0; let reacted = false, late = false, missed = false, swapped, kinds = {};
for (clock.t = kick; clock.t <= end + 15 * 6e4; clock.t += 30e3) {
  await svc.tick();
  if (!reacted && clock.t > kick + 45 * 6e4) { r = await svc.state(id, "Pat Tester"); const ref = r.feed[0].ref; r = await svc.react(id, "Pat Tester", ref, "🔥"); assert.deepEqual(r.feed.find((f) => f.ref === ref).r["🔥"], [1, true]); r = await svc.react(id, "Pat Tester", ref, "🔥"); assert.deepEqual(r.feed.find((f) => f.ref === ref).r, {}); await no(svc.react(id, "Pat Tester", "h:nope", "🔥"), /corrected/); await no(svc.react(id, "Pat Tester", ref, "<b>"), /Unknown/); { // swaps during the game
      const m = await svc.state(id, "Chris Tester", true), of = (s) => m.me.ids.filter((x, i) => x !== "FREE" && m.me.sq[i][0] === s), hit = of("hit")[0], dead = of("dead")[0], [o1, o2, o3] = of("open");
      if (hit) await no(svc.swap(id, "Chris Tester", hit), /already decided/); if (dead) await no(svc.swap(id, "Chris Tester", dead), /already decided/);
      let q = await svc.swap(id, "Chris Tester", o1); assert.equal(q.me.score, m.me.score, "swapping never changes the score"); assert.equal(q.me.sq[q.me.ids.indexOf(q.swappedIn)][0], "open");
      q = await svc.swap(id, "Chris Tester", o2); assert.equal(q.me.swaps, 0); await no(svc.swap(id, "Chris Tester", o3), /all your swaps/); swapped = [!!hit, !!dead]; } reacted = true;
    r = await svc.join(id, "Late", "Tester"); const o = r.me.ids.find((x) => x !== "FREE"); assert.equal(r.me.swaps, 3); assert.equal((await svc.swap(id, "Late Tester", o)).me.swaps, 2); late = true; const w = await svc.overall("week"); assert.equal(w.live, 1); assert.ok(w.list.every((p) => p.wins === 0)); }
  if (!missed && clock.t > kick + 100 * 6e4) { const m = await svc.state(id, "Sam Tester", true), x = m.me.ids.find((_, i) => m.me.sq[i][0] === "dead"); if (x && m.info.state === "in") { await no(svc.swap(id, "Sam Tester", x), /already decided/); missed = true; } }
  for (const f of (await svc.state(id, "Sam Tester")).feed) kinds[f.k] = 1;
}
r = await svc.state(id, "Chris Tester", true); assert.ok(late && r.recap); assert.equal((await svc.state(id, "Sam Tester")).me.swaps, 0, "no swaps after the game"); await no(svc.swap(id, "Sam Tester", (await svc.state(id, "Sam Tester", true)).me.ids[0]), /over/);
const w = await svc.overall("week"), s = await svc.overall("season"); assert.deepEqual(w.list, s.list); assert.equal(w.list.length, 4); assert.equal(w.list.reduce((n, p) => n + p.wins, 0), r.recap.winners.length); assert.equal(w.list[0].score, r.recap.score);
assert.equal(store.S.length, 1, "unsubscribed phone removed"); assert.ok(sent.some((m) => /Final: /.test(m.body)));
const own = sent.map((m) => m.body); assert.equal(new Set(own).size >= own.length - 2, true);
assert.ok(!/tester/i.test(JSON.stringify([await svc.view(id, "Sam T"), await svc.overall("week"), sent]))); await no(svc.view(id, "Sam Tester"), /find/); await no(svc.state(id, "Chris"), /Refresh/);
{ const list = await svc.roster(), sam = list.find((p) => p.name === "Sam T"); assert.ok(!/tester/i.test(JSON.stringify(list)), "list shows short names only"); assert.equal((await svc.state(id, sam.id)).me.name, "Sam T"); await no(svc.state(id, "#nope"), /Choose your name/); await no(svc.join(id, null, null, "#nope"), /Choose your name/);
  const j = await svc.join(id, null, null, sam.id); assert.equal(j.me.name, "Sam T"); assert.ok(!/tester/i.test(JSON.stringify(j)), "choosing a name never reveals the full one"); }
console.log(lg, "ok | filled and missed squares refused", swapped[0], missed, "| kinds", Object.keys(kinds).join(), "| reply bytes", JSON.stringify(await svc.state(id, "Chris Tester")).length);
console.log(" recap", JSON.stringify(r.recap)); console.log(" alerts", sent.length, own.slice(0, 8)); console.log(" overall", JSON.stringify(w.list));
