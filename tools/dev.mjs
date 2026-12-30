// Local preview: serves the page with a finished game replaying at high speed. No internet or database needed.
// usage: node tools/dev.mjs <folder> <league_eventid> [speed]   then open http://localhost:8099
import http from "node:http"; import fs from "node:fs"; import { memStore, fakeEspn } from "./replay.mjs";
import { makeService, Oops } from "../supabase/functions/bingo/service.js";
const [, , dir, lg, speed = 60] = process.argv, full = JSON.parse(fs.readFileSync(`${dir}/${lg}.json`)), t0 = Math.min(...full.drives.previous.flatMap((d) => d.plays).map((p) => Date.parse(p.wallclock)).filter(Boolean)) - 6e5;
let down = false; const clock = { t: t0 }, store = memStore(), id = (lg.startsWith("nfl") ? "nfl-" : "cfb-") + lg.split("_")[1], svc = makeService({ store, espn: ((f) => (p) => (down ? Promise.reject(new Error("down")) : f(p)))(fakeEspn(lg + ".json", clock)), now: () => clock.t });
const C = full.header.competitions[0].competitors, side = (h) => { const t = C.find((c) => c.homeAway === h).team; return { abbr: t.abbreviation, name: t.displayName, logo: null, score: 0 }; };
http.createServer(async (q, r) => {
  if (q.url === "/feed") { down = !down; return r.end(String(down)); }
  if (q.url === "/jump") { let b = ""; for await (const c of q) b += c; clock.t = t0 + +b * 6e4; await svc.tick(); return r.end("ok"); }
  if (q.url === "/api") { let b = ""; for await (const c of q) b += c; b = JSON.parse(b); r.setHeader("Content-Type", "application/json");
    try { return r.end(JSON.stringify(b.action === "games" ? { people: await svc.roster(), games: [{ id, league: "NFL", state: "pre", detail: "", kickoff: new Date(t0 + 6e5).toISOString(), home: side("home"), away: side("away"), note: "", open: true }] } : await ({ swap: () => svc.swap(b.game, b.name, b.square), say: () => svc.say(b.game, b.name, b.body), react: () => svc.react(b.game, b.name, b.ref, b.emoji), overall: () => svc.overall(b.scope), who: () => svc.who(b.first, b.last), join: () => svc.join(b.game, b.first, b.last, b.as), view: () => svc.view(b.game, b.who), pushkey: () => svc.pushKey() }[b.action] || (() => svc[b.action](b.game, b.name, b.full)))())); } catch (e) { r.statusCode = 400; return r.end(JSON.stringify({ error: e.message })); } }
  const f = q.url === "/" ? "/index.html" : q.url.split("?")[0]; if (f.includes("..") || !fs.existsSync("." + f)) { r.statusCode = 404; return r.end(); }
  if (/\.(woff2|png)$/.test(f)) return r.end(fs.readFileSync("." + f));
  r.setHeader("Content-Type", f.endsWith(".js") ? "text/javascript" : "text/html"); r.end(fs.readFileSync("." + f, "utf8").replace(/const API = "[^"]+"/, 'const API = "/api"'));
}).listen(8099, () => console.log("http://localhost:8099")); if (+speed) setInterval(() => (clock.t += 1000 * speed), 1000);
