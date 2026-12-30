// Game flow: list games, join, refresh from ESPN, build replies for the phone app.
// The database (store) and the network (espn) are passed in, so this runs in tests too.
import { parse, usage, playerProps, buildProps, settle, deal, scoreCards } from "./engine.js";

const LEAGUES = { nfl: "nfl", cfb: "college-football" };
const MIN = 60e3, OPEN_AHEAD = 4 * 24 * 60 * MIN;
const iso = (t) => new Date(t).toISOString();
export class Oops extends Error {}
export const nameKey = (n) => n.toLowerCase();
export function cleanName(n) {
  const s = String(n || "").normalize("NFKC").replace(/[\p{C}]/gu, "").replace(/\s+/g, " ").trim();
  if (!s) throw new Oops("Type your name first."); if ([...s].length > 20) throw new Oops("Keep your name to 20 characters.");
  return s;
}
const splitId = (id) => { const m = /^(nfl|cfb)-(\d{4,12})$/.exec(String(id || "")); if (!m) throw new Oops("That game link doesn't look right."); return [LEAGUES[m[1]], m[2]]; };

export function makeService({ store, espn, now = () => Date.now(), rnd = Math.random }) {
  let list = null;

  async function games() {
    if (list && now() - list.t < MIN) return list.v;
    const got = await Promise.allSettled([espn("nfl/scoreboard"), espn("college-football/scoreboard?groups=80&limit=200")]);
    if (got.every((g) => g.status === "rejected")) { if (list) return list.v; throw new Oops("Can't reach the scores feed. Try again in a minute."); }
    const v = [];
    got.forEach((r, i) => { for (const e of r.value?.events || []) {
      const c = e.competitions[0], st = e.status.type, side = (h) => { const t = c.competitors.find((x) => x.homeAway === h); return { abbr: t.team.abbreviation, name: t.team.shortDisplayName || t.team.displayName, logo: t.team.logo || null, score: +t.score || 0 }; };
      const k = Date.parse(e.date), h = side("home"), a = side("away");
      if (h.abbr === "TBD" || a.abbr === "TBD") continue;
      if (st.state === "post" ? now() - k > 12 * 60 * MIN : k - now() > 8 * 24 * 60 * MIN) continue;
      v.push({ id: (i ? "cfb-" : "nfl-") + e.id, league: i ? "College" : "NFL", state: st.state, detail: st.shortDetail, kickoff: iso(k), home: h, away: a, note: c.notes?.[0]?.headline || "", open: st.state === "in" || (st.state === "pre" && k - now() < OPEN_AHEAD) });
    } });
    v.sort((a, b) => a.kickoff.localeCompare(b.kickoff));
    list = { t: now(), v }; return v;
  }

  async function recentGames(league, teamId, before) {
    const get = (t) => espn(`${league}/teams/${teamId}/schedule?seasontype=${t}`).then((d) => d.events || [], () => []);
    const ev = (await Promise.all([get(2), get(3)])).flat().filter((e) => e.competitions[0].status.type.completed && e.date < before);
    ev.sort((a, b) => b.date.localeCompare(a.date));
    const got = await Promise.allSettled(ev.slice(0, 4).map((e) => espn(`${league}/summary?event=${e.id}`)));
    return got.filter((r) => r.status === "fulfilled").map((r) => parse(r.value));
  }
  const outs = (sum) => new Set((sum.injuries || []).flatMap((t) => t.injuries || []).filter((i) => /^(out|doubtful|injured reserve|suspension|suspended|physically unable)/i.test(i.status || "")).map((i) => String(i.athlete?.id || i.athlete?.displayName)));

  async function create(id) {
    const [league, ev] = splitId(id);
    const sum = await espn(`${league}/summary?event=${ev}`), g = parse(sum);
    if (g.state === "post") throw new Oops("That game is already over.");
    if (g.state === "pre" && Date.parse(g.date) - now() > OPEN_AHEAD) throw new Oops("Cards for this game open 4 days before kickoff.");
    const skip = outs(sum), pl = [];
    await Promise.all([g.home, g.away].map(async (t) => { pl.push(...playerProps(usage(await recentGames(league, t.id, g.date), t.id, skip), t.abbr)); }));
    const props = settle(buildProps(league, g.home, g.away, pl), g);
    await store.insertGame({ id, league, event_id: ev, kickoff: iso(Date.parse(g.date)), info: info(g), props, claimed_at: iso(now()), updated_at: iso(now()), final: false });
    return store.getGame(id);
  }
  const info = (g) => ({ state: g.state, period: g.period, clock: g.clock, detail: g.detail, halftime: g.halftime, called: g.called, home: g.home, away: g.away, nPlays: g.nPlays, last: g.lastPlay });

  // Pull fresh plays if nobody else has in the last few seconds.
  async function refresh(row) {
    if (row.final) return row;
    const toKick = Date.parse(row.kickoff) - now();
    const every = row.info.state === "pre" && toKick > 10 * MIN ? 5 * MIN : 15e3;
    if (now() - Date.parse(row.claimed_at) < every) return row;
    if (!(await store.claim(row.id, iso(now() - every), iso(now())))) return row;
    let sum; try { sum = await espn(`${row.league}/summary?event=${row.event_id}`); } catch { return row; }
    const g = parse(sum);
    // Ignore a broken or half-empty reply rather than un-filling squares.
    if (row.info.state !== "pre" && (g.state === "pre" || g.nPlays < row.info.nPlays * 0.9)) return row;
    let props = row.props;
    if (g.state === "pre") props = await swapOuts(row, outs(sum));
    props = settle(props, g);
    const overAt = g.state === "post" ? row.info.overAt || iso(now()) : null;
    // Keep checking for ten minutes after the end in case ESPN corrects something.
    const final = !!overAt && now() - Date.parse(overAt) > 10 * MIN;
    const next = { ...row, info: { ...info(g), overAt }, props, kickoff: iso(Date.parse(g.date)), updated_at: iso(now()), final };
    await store.saveGame(next);
    if (final) for (const c of scoreCards(await store.cards(row.id), props)) await store.setCard(c.id, { score: c.score });
    return next;
  }
  // Before kickoff, replace squares for players who have been ruled out.
  async function swapOuts(row, out) {
    const gone = new Set(row.props.filter((p) => p.who && out.has(p.who)).map((p) => p.id));
    if (!gone.size) return row.props;
    const left = row.props.filter((p) => !gone.has(p.id)), by = new Map(row.props.map((p) => [p.id, p]));
    for (const c of await store.cards(row.id)) {
      if (!c.squares.some((s) => gone.has(s))) continue;
      const sq = [...c.squares];
      sq.forEach((s, i) => { if (!gone.has(s)) return;
        const near = left.filter((p) => !sq.includes(p.id)).sort((a, b) => Math.abs(a.p - by.get(s).p) - Math.abs(b.p - by.get(s).p)).slice(0, 12);
        sq[i] = near[Math.floor(rnd() * near.length)].id; });
      await store.setCard(c.id, { squares: sq });
    }
    return left;
  }

  const load = async (id) => { splitId(id); return store.getGame(id); };
  const ms = (t) => (t ? Date.parse(t) : null);

  function reply(row, cards, key, full) {
    const scored = scoreCards(cards, row.props).sort((a, b) => b.score - a.score || b.hits - a.hits || a.name.localeCompare(b.name));
    const by = new Map(row.props.map((p) => [p.id, p])), me = scored.find((c) => c.key === key);
    const rank = (c) => 1 + scored.filter((o) => o.score > c.score).length;
    const out = { game: row.id, info: row.info, kickoff: row.kickoff, updated: row.updated_at,
      board: scored.map((c) => ({ name: c.name, score: c.score, hits: c.hits, dead: c.dead, rank: rank(c), firsts: c.firsts, pats: c.pats.filter((p) => p.done).map((p) => p.id) })) };
    const who = {}; for (const c of cards) for (const s of c.squares) (who[s] ||= []).push(c.name);
    out.feed = row.props.filter((p) => p.st === "hit" && who[p.id]).sort((a, b) => ms(b.at) - ms(a.at)).slice(0, 12).map((p) => ({ id: p.id, t: p.t, s: p.s, at: ms(p.at), who: who[p.id] }));
    if (me) {
      out.me = { name: me.name, ids: me.squares, sq: me.squares.map((s) => { const p = by.get(s); return p ? [p.st, p.cur] : ["hit", 0]; }), score: me.score, hits: me.hits, dead: me.dead, rank: rank(me), firsts: me.firsts, pats: me.pats.map(({ id, done, dead, left }) => ({ id, done, dead, left })) };
      if (full) out.defs = Object.fromEntries(me.squares.filter((s) => by.has(s)).map((s) => { const p = by.get(s); return [s, { t: p.t, s: p.s, d: p.d, n: p.n, p: p.p }]; }));
    }
    return out;
  }

  async function join(id, rawName) {
    const name = cleanName(rawName), key = nameKey(name);
    let row = (await load(id)) || (await create(id));
    row = await refresh(row);
    let cards = await store.cards(id);
    if (!cards.some((c) => c.key === key)) {
      if (row.info.state === "post") throw new Oops("That game is already over.");
      const squares = deal(row.props, rnd);
      if (!squares) throw new Oops("It's too late to join this one. Not enough props are still undecided.");
      await store.addCard(id, name, key, squares, iso(now()));
      cards = await store.cards(id);
    }
    return reply(row, cards, key, true);
  }
  async function state(id, name, full) {
    let row = await load(id); if (!row) throw new Oops("Nobody has started this game yet.");
    row = await refresh(row);
    return reply(row, await store.cards(id), nameKey(cleanName(name)), full);
  }
  // Build a game's props ahead of time, without dealing anyone a card.
  async function prep(id) {
    const row = (await load(id)) || (await create(id));
    return { game: row.id, props: row.props.length, players: new Set(row.props.filter((p) => p.who).map((p) => p.who)).size, kickoff: row.kickoff };
  }
  async function tick() {
    const rows = await store.active(iso(now() + OPEN_AHEAD));
    const r = await Promise.allSettled(rows.map(refresh));
    return { games: rows.length, failed: r.filter((x) => x.status === "rejected").length };
  }
  return { games, join, state, prep, tick };
}
