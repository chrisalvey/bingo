// Game flow: list games, join, refresh from ESPN, build replies for the phone app.
// The database (store) and the network (espn) are passed in, so this runs in tests too.
import { parse, usage, playerProps, buildProps, settle, deal, scoreCards, liveChance, hopeful, absent, ahead, points, firstsIn, SWAPS, PATTERNS } from "./engine.js";
import { okEndpoint } from "./push.js";
import { keyOf, fullName, tidy, displays, closest } from "./names.js";

const LEAGUES = { nfl: "nfl", cfb: "college-football" };
const MIN = 60e3, OPEN_AHEAD = 4 * 24 * 60 * MIN;
const iso = (t) => new Date(t).toISOString();
const PT = Object.fromEntries(PATTERNS.map((p) => [p.id, p]));
export const EMOJI = ["👏", "🔥", "😂", "💀"];
export class Oops extends Error {}
// Every request after joining identifies the player by full name.
const myKey = (n) => { const k = keyOf(n); if (!k) throw new Oops("Enter your first and last name."); if (!k.includes(" ")) throw new Oops("Refresh the page and enter your first and last name."); return k; };
const splitId = (id) => { const m = /^(nfl|cfb)-(\d{4,12})$/.exec(String(id || "")); if (!m) throw new Oops("That game link doesn't look right."); return [LEAGUES[m[1]], m[2]]; };

export function makeService({ store, espn, push = null, now = () => Date.now(), rnd = Math.random }) {
  let list = null, nextUp = null;
  // Phones identify a player by "#id" from the name list. Older pages still send the full name.
  const byId = async (tag) => { const p = (await store.people()).find((x) => "#" + x.id === tag); if (!p) throw new Oops("That name isn't on the list any more. Choose your name again."); return p; };
  const whoIs = async (n) => (String(n || "").startsWith("#") ? (await byId(n)).key : myKey(n));
  // The name list anyone can see: short names only.
  async function roster() {
    const all = await store.people(), d = displays(all);
    return all.map((p) => ({ id: "#" + p.id, name: d.get(p.key) })).sort((a, b) => a.name.localeCompare(b.name));
  }
  // Cards carry the short display name. Full names only ever go back to the player who typed them.
  const shown = async () => displays(await store.people());
  const cardsOf = async (id) => { const [c, d] = await Promise.all([store.cards(id), shown()]); return c.map((x) => ({ ...x, name: d.get(x.key) || "Player" })); };

  // ESPN's main NFL list is this week only. Add next week and the playoffs, which change slowly.
  async function laterNfl(d) {
    if (nextUp && now() - nextUp.t < 10 * MIN) return nextUp.v;
    const yr = d?.season?.year, type = d?.season?.type, wk = d?.week?.number; if (!yr || !wk || type < 2) return nextUp?.v || [];
    const want = [...(type === 2 && wk < 18 ? [[2, wk + 1]] : []), ...[1, 2, 3, 4, 5].map((n) => [3, n])];
    const got = await Promise.allSettled(want.map(([t, n]) => espn(`nfl/scoreboard?seasontype=${t}&week=${n}&dates=${yr}`)));
    if (got.every((r) => r.status === "rejected")) return nextUp?.v || [];
    // A week that didn't load keeps what we had.
    const v = got.flatMap((r, i) => { const key = want[i].join(); return r.status === "fulfilled" ? (r.value?.events || []).map((e) => ({ ...e, key })) : (nextUp?.v || []).filter((e) => e.key === key); });
    nextUp = { t: now(), v }; return v;
  }
  // Playoff rounds still waiting for teams.
  const ROUNDS = { 1: "Wild Card round", 2: "Divisional round", 3: "Conference championships" };
  const later = () => list?.later || [];
  const noTeam = (t) => !t.abbr || /^(TBD|AFC|NFC)$/.test(t.abbr);

  async function games() {
    if (list && now() - list.t < MIN) return list.v;
    const got = await Promise.allSettled([espn("nfl/scoreboard"), espn("college-football/scoreboard?groups=80&limit=200")]);
    if (got.every((g) => g.status === "rejected")) { if (list) return list.v; throw new Oops("Can't reach the scores feed. Try again in a minute."); }
    const v = [], wait = new Map(), had = new Set(), more = await laterNfl(got[0].value).catch(() => []);
    [...got.map((r, i) => [r.value?.events || [], i]), [more, 0]].forEach(([events, i]) => { for (const e of events) {
      if (had.has(i + e.id)) continue; had.add(i + e.id);
      const c = e.competitions[0], st = e.status.type, side = (h) => { const t = c.competitors.find((x) => x.homeAway === h); return { abbr: t.team.abbreviation, name: t.team.shortDisplayName || t.team.displayName, logo: t.team.logo || null, score: +t.score || 0 }; };
      // With no kickoff time yet, ESPN gives midnight Eastern. Use noon so it lands on the right day everywhere.
      const tbd = st.state === "pre" && c.timeValid === false, k = Date.parse(e.date) + (tbd ? 12 * 60 * MIN : 0), h = side("home"), a = side("away");
      if (noTeam(h) || noTeam(a)) {
        if (!i && e.season?.type === 3 && st.state === "pre") { const n = ROUNDS[e.week?.number] || c.notes?.[0]?.headline || "Playoffs", w = wait.get(n) || { name: n, n: 0, from: iso(k), to: iso(k) }; w.n++; if (iso(k) < w.from) w.from = iso(k); if (iso(k) > w.to) w.to = iso(k); wait.set(n, w); }
        continue;
      }
      if (st.state === "post" ? now() - k > 12 * 60 * MIN : i && k - now() > 8 * 24 * 60 * MIN) continue;
      v.push({ id: (i ? "cfb-" : "nfl-") + e.id, league: i ? "College" : "NFL", state: st.state, detail: st.shortDetail, kickoff: iso(k), home: h, away: a, note: tbd && /^flex/i.test(c.notes?.[0]?.headline || "") ? "" : c.notes?.[0]?.headline || "", ...(tbd ? { tbd: (/\d+\/\d+ or \d+\/\d+/.exec(c.notes?.[0]?.headline || "") || [""])[0], round: !i && e.season?.type === 2 ? `Week ${e.week?.number}` : "" } : {}), open: st.state === "in" || (st.state === "pre" && !tbd && k - now() < OPEN_AHEAD) });
    } });
    v.sort((a, b) => a.kickoff.localeCompare(b.kickoff));
    list = { t: now(), v, later: [...wait.values()].sort((a, b) => a.from.localeCompare(b.from)) }; return v;
  }

  async function recentGames(league, teamId, before) {
    const get = (t) => espn(`${league}/teams/${teamId}/schedule?seasontype=${t}`).then((d) => d.events || [], () => []);
    const ev = (await Promise.all([get(2), get(3)])).flat().filter((e) => e.competitions[0].status.type.completed && e.date < before);
    ev.sort((a, b) => b.date.localeCompare(a.date));
    const got = await Promise.allSettled(ev.slice(0, 4).map((e) => espn(`${league}/summary?event=${e.id}`)));
    return got.filter((r) => r.status === "fulfilled").map((r) => parse(r.value));
  }
  const outs = (sum) => new Set((sum.injuries || []).flatMap((t) => t.injuries || []).filter((i) => /^(out|doubtful|injured reserve|suspension|suspended|physically unable)/i.test(i.status || "")).map((i) => String(i.athlete?.id || i.athlete?.displayName)));

  async function build(league, g, skip) {
    const pl = [];
    await Promise.all([g.home, g.away].map(async (t) => { pl.push(...playerProps(usage(await recentGames(league, t.id, g.date), t.id, skip), t.abbr)); }));
    return buildProps(league, g.home, g.away, pl);
  }
  async function create(id) {
    const [league, ev] = splitId(id);
    const sum = await espn(`${league}/summary?event=${ev}`), g = parse(sum);
    if (g.state === "post") throw new Oops("That game is already over.");
    if (g.state === "pre" && sum.header?.timeValid === false) throw new Oops("Cards open once this game has a kickoff time.");
    if (g.state === "pre" && Date.parse(g.date) - now() > OPEN_AHEAD) throw new Oops("Cards for this game open 4 days before kickoff.");
    const props = settle(await build(league, g, outs(sum)), g);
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
    let props = row.props; const out = new Set([...outs(sum), ...(row.out || [])].map(String));
    if (g.state === "pre") props = await swapOuts(row, out, g);
    props = settle(props, g);
    const overAt = g.state === "post" ? row.info.overAt || iso(now()) : null;
    // Keep checking for ten minutes after the end in case ESPN corrects something.
    const final = !!overAt && now() - Date.parse(overAt) > 10 * MIN;
    const next = { ...row, info: { ...info(g), overAt, quiet: absent(props, g, out) }, props, kickoff: iso(Date.parse(g.date)), updated_at: iso(now()), final };
    await store.saveGame(next);
    if (final) for (const c of scoreCards(await cardsOf(row.id), props)) await store.setCard(c.id, { score: c.score, full_at: c.full ? iso(c.full) : null });
    if (next.info.state !== "pre") await alerts(next).catch((e) => console.error("alerts", e));
    return next;
  }
  /* Phone alerts: new patterns, one square away (big patterns, or a first line), and the final result. */
  function news(row, scored, c) {
    const seen = new Set(c.notified || []), fresh = [], bits = [];
    const done = c.pats.filter((p) => p.done && !seen.has(p.id)), over = row.info.state === "post";
    if (done.length) { fresh.push(...done.map((p) => p.id)); bits.push(`Bingo! ${done.map((p) => p.name).join(" + ")}, ${points(done.reduce((s, p) => s + p.pts, 0), firstsIn(c, done))}`); }
    if (!over) {
      const line = c.pats.some((p) => p.type === "line" && p.done), by = new Map(row.props.map((p) => [p.id, p]));
      const near = c.pats.filter((p) => !p.done && !p.dead && p.left === 1 && !seen.has("~" + p.id) && (p.pts >= 8 || (!line && !seen.has("~line")))).sort((a, b) => b.pts - a.pts);
      if (near.length) {
        fresh.push(...near.map((p) => "~" + p.id)); if (near.some((p) => p.type === "line")) fresh.push("~line");
        const sq = by.get(c.squares[PT[near[0].id].cells.find((i) => by.has(c.squares[i]) && by.get(c.squares[i]).st !== "hit")]);
        if (sq) bits.push(`One square away: ${sq.t} (${sq.s}) for ${near[0].name.toLowerCase()}`);
      }
    } else if (!seen.has("final") && !row.info.called) {
      const rank = 1 + scored.filter((o) => ahead(o, c)).length; fresh.push("final");
      bits.push(scored.length > 1 ? `Final: ${rank === 1 ? "you won" : `you finished #${rank} of ${scored.length}`} with ${c.score} points` : `Final: you scored ${c.score} points`);
    }
    return { fresh, text: bits.join(". ") };
  }
  async function alerts(row) {
    if (!push) return;
    const cards = await cardsOf(row.id), subs = await store.pushes(cards.map((c) => c.person_id));
    if (!subs.length) return;
    const scored = scoreCards(cards, row.props), i = row.info, title = `${i.away.abbr} ${i.away.score}, ${i.home.abbr} ${i.home.score}`;
    await Promise.allSettled(scored.map(async (c) => {
      const mineSubs = subs.filter((s) => s.person_id === c.person_id); if (!mineSubs.length) return;
      const n = news(row, scored, c); if (!n.fresh.length) return;
      await store.setCard(c.id, { notified: [...(c.notified || []), ...n.fresh] });
      if (n.text) await Promise.allSettled(mineSubs.map(async (s) => { try { if ((await push.send(s.sub, { title, body: n.text, game: row.id })) === "gone") await store.dropPush(s.endpoint); } catch (e) { console.error("push failed", String(e)); } }));
    }));
  }
  // Before kickoff, replace squares for players who have been ruled out.
  async function swapOuts(row, out, g) {
    const gone = new Set(row.props.filter((p) => p.who && out.has(p.who)).map((p) => p.id));
    if (!gone.size) return row.props;
    // The next players up get squares too, if they've done enough lately.
    const have = new Set(row.props.map((p) => p.who).filter(Boolean)), more = await build(row.league, g, out).catch(() => []);
    const left = [...row.props.filter((p) => !gone.has(p.id)), ...settle(more.filter((p) => p.who && !have.has(p.who)), g)], by = new Map(row.props.map((p) => [p.id, p]));
    for (const c of await cardsOf(row.id)) {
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

  // Swaps are open from the moment you get a card until the game ends.
  // Squares for someone who isn't playing are never dealt, and trading one away is free.
  const isOut = (row, p) => !!p.who && (row.info.quiet || []).includes(p.who);
  const canSwap = (row, c) => row.info.state !== "post" && (c.swaps || 0) < SWAPS;

  // Everything worth talking about, newest first.
  function events(row, scored) {
    const by = new Map(row.props.map((p) => [p.id, p])), who = {}, out = [];
    for (const c of scored) for (const s of c.squares) (who[s] ||= []).push(c.name);
    for (const p of row.props) if (p.st === "hit" && who[p.id]) out.push({ k: "hit", ref: "h:" + p.id, id: p.id, t: p.t, s: p.s, at: ms(p.at), who: who[p.id] });
    for (const c of scored) {
      const at = {}, lost = {};
      for (const p of c.pats) {
        if (p.done) (at[p.at] ||= []).push(p);
        else if (p.dead && p.left === 1) { const id = c.squares[PT[p.id].cells.find((i) => by.has(c.squares[i]) && by.get(c.squares[i]).st === "dead")]; if (id) (lost[id] ||= []).push(p); }
      }
      for (const [t, ps] of Object.entries(at)) out.push({ k: "bingo", ref: `b:${c.id}:${ps.map((p) => p.id).join("+")}`, t: `Bingo! ${ps.map((p) => p.name).join(" + ")}`, s: points(ps.reduce((n, p) => n + p.pts, 0), firstsIn(c, ps)), at: +t, who: [c.name] });
      for (const [id, ps] of Object.entries(lost)) out.push({ k: "miss", ref: `m:${c.id}:${id}`, t: `${by.get(id).t} missed`, s: `Cost ${ps.map((p) => p.name.toLowerCase()).join(", ")}`, at: ms(by.get(id).at) || 0, who: [c.name] });
    }
    const o = { bingo: 0, miss: 1, hit: 2 };
    return out.sort((a, b) => b.at - a.at || o[a.k] - o[b.k]);
  }

  function recap(row, scored) {
    if (row.info.state !== "post" || row.info.called || !scored.length) return null;
    const by = new Map(row.props.map((p) => [p.id, p])), top = scored[0].score, won = scored.filter((c) => !scored.some((o) => ahead(o, c))), pick = (a, f) => a.reduce((x, y) => (!x || f(y) > f(x) ? y : x), null);
    const flat = scored.flatMap((c) => c.pats.map((p) => ({ ...p, who: c.name, card: c })));
    const best = pick(flat.filter((p) => p.done), (p) => p.pts * 1e14 - p.at), firstB = pick(flat.filter((p) => p.done), (p) => -p.at), miss = pick(flat.filter((p) => !p.done && p.left === 1), (p) => p.pts);
    const rare = pick(scored.flatMap((c) => c.squares.filter((s) => by.get(s)?.st === "hit").map((s) => ({ p: by.get(s), who: c.name }))), (x) => -x.p.p);
    const ms1 = miss && by.get(miss.card.squares[PT[miss.id].cells.find((i) => by.has(miss.card.squares[i]) && by.get(miss.card.squares[i]).st !== "hit")]);
    return { winners: won.map((c) => c.name), score: top, tiebreak: scored.some((c) => c.score === top && !won.includes(c)),
      best: best && { who: best.who, name: best.name, pts: best.pts }, first: firstB && { who: firstB.who, name: firstB.name },
      miss: miss && ms1 && { who: miss.who, name: miss.name, pts: miss.pts, t: ms1.t, s: ms1.s }, rare: rare && { who: rare.who, t: rare.p.t, s: rare.p.s, p: rare.p.p } };
  }

  async function reply(row, cards, key, full) {
    const [msgs, reacts, d] = await Promise.all([store.messages(row.id), store.reactions(row.id), shown()]);
    const scored = scoreCards(cards, row.props).sort((a, b) => b.score - a.score || ahead(b, a) - ahead(a, b) || b.hits - a.hits || a.name.localeCompare(b.name));
    const by = new Map(row.props.map((p) => [p.id, p])), me = scored.find((c) => c.key === key);
    const rank = (c) => 1 + scored.filter((o) => ahead(o, c)).length;
    const out = { game: row.id, info: row.info, kickoff: row.kickoff, updated: row.updated_at, now: iso(now()),
      board: scored.map((c) => ({ name: c.name, score: c.score, hits: c.hits, dead: c.dead, rank: rank(c), firsts: c.firsts, pats: c.pats.filter((p) => p.done).map((p) => p.id) })) };
    let nMiss = 0, nHit = 0;
    out.feed = events(row, scored).filter((e) => (e.k === "miss" ? ++nMiss <= 4 : e.k === "hit" ? ++nHit <= 8 : true)).slice(0, 14).map((e) => {
      const r = {}; for (const x of reacts) if (x.ref === e.ref) { (r[x.emoji] ||= [0, false])[0]++; if (x.key === key) r[x.emoji][1] = true; }
      return { ...e, r };
    });
    out.chat = msgs.map(({ id, key: k, body, at }) => ({ id, name: d.get(k) || "Player", body, at })); out.recap = recap(row, scored);
    if (me) {
      out.me = { name: me.name, ids: me.squares, sq: me.squares.map((s) => { const p = by.get(s); return p ? [p.st, p.cur] : ["hit", 0]; }), score: me.score, hits: me.hits, dead: me.dead, rank: rank(me), firsts: me.firsts, swaps: canSwap(row, me) ? SWAPS - (me.swaps || 0) : 0, out: row.info.state === "in" ? me.squares.filter((s) => by.get(s)?.st === "open" && isOut(row, by.get(s))) : [], pats: me.pats.map(({ id, done, dead, left }) => ({ id, done, dead, left })) };
      if (full) out.defs = Object.fromEntries(me.squares.filter((s) => by.has(s)).map((s) => { const p = by.get(s); return [s, { t: p.t, s: p.s, d: p.d, n: p.n, p: p.p, w: p.w }]; }));
    }
    return out;
  }

  async function join(id, first, last, tag) {
    const who = tag ? await byId(tag) : tidy(first, last); if (who.error) throw new Oops(who.error);
    const key = keyOf(fullName(who));
    let row = (await load(id)) || (await create(id));
    row = await refresh(row);
    let cards = await cardsOf(id);
    if (!cards.some((c) => c.key === key)) {
      if (row.info.state === "post") throw new Oops("That game is already over.");
      const squares = deal(row.props.filter((p) => !isOut(row, p)), rnd, row.info) || deal(row.props, rnd, row.info);
      if (!squares) throw new Oops("It's too late to join this one. Not enough props are still undecided.");
      await store.addCard(id, { first: who.first, last: who.last, name: fullName(who), key }, squares, iso(now()));
      cards = await cardsOf(id);
    }
    const as = tag || "#" + (await store.people()).find((p) => p.key === key).id;
    return { ...(await reply(row, cards, key, true)), as, ...(tag ? {} : { full: fullName(who) }) };
  }
  async function state(id, name, full) {
    let row = await load(id); if (!row) throw new Oops("Nobody has started this game yet.");
    row = await refresh(row);
    return reply(row, await cardsOf(id), await whoIs(name), full);
  }
  /* ---------- things players do ---------- */
  async function mine(id, name) {
    const row = await load(id), key = await whoIs(name); if (!row) throw new Oops("Nobody has started this game yet.");
    const cards = await cardsOf(id), card = cards.find((c) => c.key === key); if (!card) throw new Oops("Get a card for this game first.");
    return { row, cards, card, key };
  }
  const again = async (row, key) => reply(row, await cardsOf(row.id), key, true);
  // Trade an undecided square for a random undecided one with similar pregame odds.
  async function swap(id, name, sq) {
    await refresh((await mine(id, name)).row); // settle first, so a square that just filled or missed can't be swapped
    const { row, card, key } = await mine(id, name);
    if (row.info.state === "post") throw new Oops("The game is over, so swaps are closed.");
    const old = row.props.find((x) => x.id === sq); if (!old || !card.squares.includes(sq)) throw new Oops("That square isn't on your card any more.");
    if (old.st !== "open") throw new Oops("That square is already decided.");
    const free = isOut(row, old); if (!free && !canSwap(row, card)) throw new Oops("You've used all your swaps for this game.");
    const on = new Set(card.squares), grp = {}; for (const p of row.props) if (on.has(p.id) && p.id !== sq) grp[p.grp] = (grp[p.grp] || 0) + 1;
    const all = row.props.filter((p) => p.st === "open" && !isOut(row, p) && !on.has(p.id) && p.grp !== old.grp && (grp[p.grp] || 0) < 2), good = all.filter((p) => hopeful(p, row.info));
    // Skip squares with almost no chance left. In the last minutes that can be all of them, so then offer the likeliest.
    const pool = good.length >= 5 ? good.sort((a, b) => Math.abs(a.p - old.p) - Math.abs(b.p - old.p)).slice(0, 25) : all.sort((a, b) => liveChance(b, row.info) - liveChance(a, row.info)).slice(0, 10);
    if (!pool.length) throw new Oops("There's nothing left to swap in.");
    const fresh = pool[Math.floor(rnd() * pool.length)].id, used = card.swaps || 0;
    if (!(await store.swapCard(card.id, used, { squares: card.squares.map((s) => (s === sq ? fresh : s)), swaps: used + (free ? 0 : 1) }))) throw new Oops("That didn't go through. Try again.");
    return { ...(await again(row, key)), swappedIn: fresh };
  }
  async function say(id, name, raw) {
    const { row, card, key } = await mine(id, name), body = String(raw || "").normalize("NFKC").replace(/[\p{Cc}\p{Cs}\u202a-\u202e\u2066-\u2069]/gu, " ").replace(/\s+/g, " ").trim();
    if (!body) throw new Oops("Type a message first."); if ([...body].length > 140) throw new Oops("Keep it to 140 characters.");
    const last = (await store.messages(id)).findLast((m) => m.key === key); if (last && now() - last.at < 2000) throw new Oops("Slow down a second.");
    await store.say(id, card.person_id, body, iso(now())); return again(row, key);
  }
  async function react(id, name, ref, emoji) {
    const { row, cards, card, key } = await mine(id, name); if (!EMOJI.includes(emoji)) throw new Oops("Unknown reaction.");
    if (!events(row, scoreCards(cards, row.props)).some((e) => e.ref === ref)) throw new Oops("That play was corrected.");
    await store.react(id, card.person_id, ref, emoji); return again(row, key);
  }
  async function overall(scope) {
    const d = new Date(now() - 6 * 60 * MIN); let since; // Central standard time is close enough for week edges
    if (scope === "season") since = Date.UTC(d.getUTCMonth() >= 7 ? d.getUTCFullYear() : d.getUTCFullYear() - 1, 7, 1);
    else since = Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate() - ((d.getUTCDay() + 5) % 7), 6); // football week: Tuesday to Monday
    const rows = (await store.finalScores(iso(since))).map((r) => ({ ...r, full: ms(r.full_at) })); let live = 0;
    for (const g of await store.started(iso(since), iso(now()))) { if (g.info.state === "pre" || g.info.called) continue; if (g.info.state === "in") live++; for (const c of scoreCards(await cardsOf(g.id), g.props)) rows.push({ game: g.id, key: c.key, score: c.score, full: c.full, live: g.info.state === "in" }); }
    const games = {}, P = {}, d2 = await shown(); for (const r of rows) (games[r.game] ||= []).push(r);
    for (const rs of Object.values(games)) { for (const r of rs) {
      const p = (P[r.key] ||= { name: d2.get(r.key) || "Player", score: 0, games: 0, wins: 0, best: 0 }); p.score += r.score; p.games++; p.best = Math.max(p.best, r.score); if (rs.length > 1 && !r.live && !rs.some((o) => ahead(o, r))) p.wins++;
    } }
    const list = Object.values(P).sort((a, b) => b.score - a.score || b.wins - a.wins || a.name.localeCompare(b.name));
    return { scope: scope === "season" ? "season" : "week", live, games: Object.keys(games).length, list: list.map((p) => ({ ...p, rank: 1 + list.filter((o) => o.score > p.score).length })) };
  }
  async function pushOn(id, name, sub) {
    const { row, cards, card } = await mine(id, name);
    if (!okEndpoint(sub?.endpoint) || !/^[\w-]{80,100}$/.test(sub.keys?.p256dh || "") || !/^[\w-]{20,30}$/.test(sub.keys?.auth || "")) throw new Oops("This phone's alerts aren't supported.");
    await store.addPush(card.person_id, { endpoint: sub.endpoint, keys: { p256dh: sub.keys.p256dh, auth: sub.keys.auth } });
    const scored = scoreCards(cards, row.props), c = scored.find((x) => x.id === card.id); // don't replay old news
    if (row.info.state !== "pre") await store.setCard(card.id, { notified: [...new Set([...(card.notified || []), ...news(row, scored, c).fresh])] });
    if (push) await push.send(sub, { title: "Alerts are on", body: "You'll hear about bingos and close calls.", game: id });
    return { ok: true };
  }
  // Lets a phone ask "is that you?" when a name is taken, or nearly matches someone on the list.
  async function who(first, last) {
    const me = tidy(first, last); if (me.error) throw new Oops(me.error);
    const all = await store.people(), key = keyOf(fullName(me)), same = all.find((p) => p.key === key), hit = same || closest(me, all);
    if (!hit) return { match: "none", ...me };
    const played = await store.played(hit.key);
    if (same && !played.games) return { match: "none", first: hit.first, last: hit.last }; // on the list, first time playing
    return { match: same ? "same" : "near", first: hit.first, last: hit.last, ...(same ? played : { games: 0 }) };
  }
  const pushOff = async (endpoint) => { await store.dropPush(String(endpoint || "")); return { ok: true }; };
  const pushKey = async () => ({ key: push ? await push.key() : null });

  // Build a game's props ahead of time, without dealing anyone a card.
  async function prep(id) {
    const row = (await load(id)) || (await create(id));
    return { game: row.id, props: row.props.length, players: new Set(row.props.filter((p) => p.who).map((p) => p.who)).size, kickoff: row.kickoff };
  }
  // Another player's card, looked up by the name shown in the standings.
  async function view(id, shownAs) {
    const row = await load(id); if (!row) throw new Oops("Nobody has started this game yet.");
    const cards = await cardsOf(id), c = cards.find((x) => x.name === shownAs); if (!c) throw new Oops("Can't find that card. Try again in a few seconds.");
    return reply(row, cards, c.key, true);
  }
  async function tick() {
    const rows = await store.active(iso(now() + OPEN_AHEAD));
    const r = await Promise.allSettled(rows.map(refresh));
    return { games: rows.length, failed: r.filter((x) => x.status === "rejected").length };
  }
  return { games, later, roster, join, view, state, prep, tick, swap, say, react, overall, who, pushOn, pushOff, pushKey };
}
