// Football Bingo rules engine. Pure functions only: no network, no database.
// Used by the edge function (index.ts) and by tools/*.mjs for testing.
import { RATES } from "./rates.js";

const num = (v) => { const n = parseFloat(String(v ?? "").replace(/,/g, "")); return isNaN(n) ? 0 : n; };

/* ---------- 1. Read ESPN's summary into something simple ---------- */

export function parse(sum) {
  const comp = sum.header.competitions[0], st = comp.status || {}, ty = st.type || {};
  const side = (h) => {
    const c = comp.competitors.find((x) => x.homeAway === h) || {};
    return { id: String(c.id), abbr: c.team?.abbreviation || "TBD", name: c.team?.displayName || c.team?.location || "TBD",
      color: c.team?.color || null, logo: c.team?.logos?.[0]?.href || null, score: num(c.score) };
  };
  const home = side("home"), away = side("away");
  // During live games the open drive is in "current" and may be repeated in "previous".
  const seen = new Map(), drives = new Map();
  for (const d of [...(sum.drives?.previous || []), ...(sum.drives?.current ? [sum.drives.current] : [])]) {
    drives.set(String(d.id), d);
    for (const p of d.plays || []) seen.set(String(p.id), p);
  }
  const plays = [...seen.values()];
  const lastP = plays[plays.length - 1];
  const state = ty.state || "pre";
  const period = num(st.period) || (state === "pre" ? 0 : lastP?.period?.number || 0);
  const g = {
    state, period, clock: st.displayClock || lastP?.clock?.displayValue || "", detail: ty.shortDetail || "",
    halftime: ty.name === "STATUS_HALFTIME", endPeriod: ty.name === "STATUS_END_PERIOD",
    called: state === "post" && ty.completed === false, date: comp.date, home, away, nPlays: plays.length,
  };
  g.events = tag(plays, drives, home, away);
  g.players = box(sum); g.teams = teamBox(sum);
  g.lastPlay = lastP ? { text: lastP.text || "", at: lastP.wallclock || null } : null;
  g.asOf = lastP?.wallclock || null;
  return g;
}

function tag(plays, drives, home, away) {
  const ev = [], other = (id) => (id === home.id ? away.id : home.id);
  let h = 0, a = 0, lead = 0;
  for (const p of plays) {
    const type = p.type?.text || "", q = p.period?.number || 0, at = p.wallclock || null;
    const add = (k, team, y = 0) => ev.push({ k, team, y, q, at });
    // Text before "REVERSED." describes a ruling that was overturned.
    const text = (p.text || "").split(/REVERSED\.?/).pop();
    const off = String(p.start?.team?.id || ""), y = num(p.statYardage);
    if (/PENALTY/i.test(text) && !/declined/i.test(text)) {
      add("flag");
      if (/pass interference/i.test(text) && !/offensive pass interference/i.test(text)) add("dpi");
      if (/false start/i.test(text)) add("falsestart");
      if (/holding/i.test(text)) add("holding");
    }
    const nh = num(p.homeScore), na = num(p.awayScore), dh = nh - h, da = na - a;
    if (!/no play/i.test(text)) {
      const td = /touchdown/i.test(type);
      if (/^(Rush|Rushing Touchdown)$/.test(type)) add("rush", off, y);
      if (/^(Pass Reception|Passing Touchdown)$/.test(type)) add("catch", off, y);
      if (type === "Passing Touchdown") add("passtd", off, y);
      if (type === "Rushing Touchdown") add("rushtd", off, y);
      if (/(Return|Punt|Goal) Touchdown/.test(type)) add("rettd");
      if (/\bsacked\b/i.test(text)) add("sack", other(off));
      if (/interception/i.test(type)) { add("int", other(off)); add("takeaway", other(off)); }
      else if (p.isTurnover || type === "Fumble Recovery (Opponent)") { add("fumble", other(off)); add("takeaway", other(off)); }
      if (type === "Field Goal Good") add("fg", off, y);
      if (type === "Field Goal Missed" || type === "Blocked Field Goal") add("fgmiss", off, y);
      if (/^Blocked/.test(type)) add("block");
      if (type === "Safety") add("safety");
      if (/\bpunts? \d+/i.test(text)) add("punt", off);
      if (type === "Kickoff" && y >= 1) add("kickret", other(off), y);
      if (p.start?.down === 4 && (/^(Rush|Pass Reception|Pass Incompletion|Sack)$/.test(type) || /^(Rushing|Passing) Touchdown$/.test(type))) {
        add("go4", off);
        if (td || (y >= num(p.start.distance) && y > 0)) add("conv4", off);
      }
      if (dh === 8 || da === 8) add("twopt", dh === 8 ? home.id : away.id);
    }
    if ((dh > 0 || da > 0) && dh >= 0 && da >= 0) {
      const team = dh > 0 ? home.id : away.id;
      add("score", team, dh + da);
      if (dh + da >= 6) { add("td", team); }
      const [m, s] = String(p.clock?.displayValue || "9:99").split(":").map(Number);
      if (q === 2 && m * 60 + (s || 0) <= 120) add("late2", team);
      if (nh === na) add("tie");
      const L = Math.sign(nh - na);
      if (L && lead && L !== lead) add("leadchange", team);
      if (L) lead = L;
      ev.push({ k: "pts", h: nh, a: na, q, at });
    }
    h = nh; a = na;
  }
  for (const d of drives.values()) {
    if (!d.result) continue; // drive still going
    const team = String(d.team?.id || ""), lp = d.plays?.[d.plays.length - 1];
    const q = d.end?.period?.number || lp?.period?.number || 0, at = lp?.wallclock || null;
    const add = (k, y) => ev.push({ k, team, y, q, at });
    if (d.result === "PUNT" && num(d.offensivePlays) <= 3) add("threeout", 0);
    if (d.result === "TD") add("tddrive", num(d.yards));
    if (d.result === "DOWNS") add("downs", 0);
    add("drive", num(d.offensivePlays));
  }
  return ev;
}

const PK = { // our stat -> [ESPN category, ESPN key]
  passYds: ["passing", "passingYards"], passTD: ["passing", "passingTouchdowns"], cmp: ["passing", "completions/passingAttempts"],
  rushYds: ["rushing", "rushingYards"], car: ["rushing", "rushingAttempts"], rushLong: ["rushing", "longRushing"], rushTD: ["rushing", "rushingTouchdowns"],
  recYds: ["receiving", "receivingYards"], rec: ["receiving", "receptions"], recLong: ["receiving", "longReception"], recTD: ["receiving", "receivingTouchdowns"],
};
function box(sum) {
  const out = {};
  for (const t of sum.boxscore?.players || []) for (const s of t.statistics || [])
    for (const [k, [cat, key]] of Object.entries(PK)) {
      if (s.name !== cat) continue;
      const i = (s.keys || []).indexOf(key); if (i < 0) continue;
      for (const a of s.athletes || []) {
        if (!a.athlete?.id || !a.stats?.length) continue;
        const o = (out[a.athlete.id] ||= { id: String(a.athlete.id), name: a.athlete.displayName, team: String(t.team.id) });
        o[k] = num(a.stats[i]);
        if (k === "cmp") o.att = num(String(a.stats[i]).split("/")[1]);
      }
    }
  for (const o of Object.values(out)) o.td = (o.rushTD || 0) + (o.recTD || 0);
  return out;
}
function teamBox(sum) {
  const out = {};
  for (const t of sum.boxscore?.teams || []) {
    const s = Object.fromEntries((t.statistics || []).map((x) => [x.name, x.displayValue]));
    out[String(t.team.id)] = { first: num(s.firstDowns), yards: num(s.totalYards), rush: num(s.rushingYards), pass: num(s.netPassingYards), third: num(s.thirdDownEff) };
  }
  return out;
}

/* ---------- 2. Build the list of possible props for one game ---------- */

const WIN = { q1: [1, 1], q2: [2, 2], q3: [3, 3], q4: [4, 4], h1: [1, 2], h2: [3, 9], any: [1, 9] };
const WN = { q1: "Q1", q2: "Q2", q3: "Q3", q4: "Q4", h1: "1st half", h2: "2nd half", any: "Any time" };
const WD = { q1: "in the 1st quarter", q2: "in the 2nd quarter", q3: "in the 3rd quarter", q4: "in the 4th quarter", h1: "before halftime", h2: "after halftime", any: "at any time" };

export function generic(home, away) {
  const out = [];
  const ev = (k, w, n, title, desc, o = {}) => out.push({
    id: [k, o.side || "", o.y || "", w, n].join("."), kind: "ev", k, w, n, y: o.y || 0, team: o.side ? (o.side === "H" ? home : away).id : null,
    t: title, s: (o.side ? (o.side === "H" ? home : away).abbr + " · " : "") + WN[w], d: `${o.side ? (o.side === "H" ? home : away).name + ": " : ""}${desc} ${WD[w]}`,
    grp: o.grp || k + (o.side || "") + (o.y || ""),
  });
  const Q = ["q1", "q2", "q3", "q4"];
  for (const w of Q) {
    ev("td", w, 1, "Touchdown", "Any touchdown"); ev("fg", w, 1, "Field goal", "A made field goal");
    ev("sack", w, 1, "Sack", "Any sack"); ev("takeaway", w, 1, "Turnover", "An interception or lost fumble");
    ev("punt", w, 2, "2 punts", "Two punts"); ev("flag", w, 3, "3 flags", "Three accepted penalties");
    ev("threeout", w, 1, "3 and out", "A drive of three plays or fewer ending in a punt");
    ev("catch", w, 1, "25+ yd catch", "A catch of 25 yards or more", { y: 25 });
    ev("rush", w, 1, "15+ yd run", "A run of 15 yards or more", { y: 15 });
    ev("go4", w, 1, "4th down try", "A team goes for it on 4th down"); ev("score", w, 2, "2 scores", "Two scoring plays");
  }
  for (const w of ["h1", "h2"]) {
    ev("sack", w, 2, "2 sacks", "Two sacks, either team"); ev("fg", w, 2, "2 field goals", "Two made field goals");
    ev("td", w, 3, "3 TDs", "Three touchdowns"); ev("falsestart", w, 1, "False start", "A false start penalty");
    ev("holding", w, 1, "Holding call", "An accepted holding penalty"); ev("int", w, 1, "Interception", "An interception");
    ev("passtd", w, 1, "Passing TD", "A passing touchdown"); ev("rushtd", w, 1, "Rushing TD", "A rushing touchdown");
    ev("leadchange", w, 1, "Lead change", "The lead switches teams"); ev("conv4", w, 1, "4th down made", "A 4th down is converted");
    ev("dpi", w, 1, "Pass interference", "Defensive pass interference"); ev("drive", w, 1, "10 play drive", "A drive of 10 plays or more", { y: 10 });
    for (const side of ["H", "A"]) { ev("td", w, 1, "Touchdown", "A touchdown", { side }); ev("fg", w, 1, "Field goal", "A made field goal", { side }); ev("sack", w, 1, "Gets a sack", "Their defense gets a sack", { side }); }
  }
  ev("late2", "h1", 1, "Late score", "A score in the last two minutes of the 2nd quarter, so");
  for (const [n, t] of [[2, "2 sacks"], [3, "3 sacks"], [5, "5 sacks"], [7, "7 sacks"]]) ev("sack", "any", n, t, `${n} sacks combined`);
  for (const n of [1, 2, 3]) ev("takeaway", "any", n, n === 1 ? "A turnover" : n + " turnovers", `${n} combined interceptions or lost fumbles`);
  for (const n of [3, 5, 7]) ev("td", "any", n, n + " TDs", `${n} combined touchdowns`);
  for (const n of [2, 4, 5]) ev("fg", "any", n, n + " field goals", `${n} combined made field goals`);
  for (const y of [25, 30, 40, 50]) ev("catch", "any", 1, `${y}+ yd catch`, `A catch of ${y} yards or more`, { y, grp: "longcatch" });
  for (const y of [15, 20, 30, 40]) ev("rush", "any", 1, `${y}+ yd run`, `A run of ${y} yards or more`, { y, grp: "longrun" });
  for (const y of [45, 50]) ev("fg", "any", 1, `${y}+ yd FG`, `A made field goal of ${y} yards or more`, { y, grp: "longfg" });
  for (const n of [3, 5, 8, 10]) ev("punt", "any", n, n + " punts", `${n} combined punts`);
  for (const n of [5, 8, 12, 16]) ev("flag", "any", n, n + " flags", `${n} combined accepted penalties`);
  for (const n of [2, 4, 6]) ev("go4", "any", n, `${n} 4th down tries`, `Teams go for it on 4th down ${n} times`);
  ev("fumble", "any", 1, "Lost fumble", "A fumble lost to the other team"); ev("fgmiss", "any", 1, "Missed FG", "A missed or blocked field goal");
  ev("dpi", "any", 1, "Pass interference", "Defensive pass interference"); ev("twopt", "any", 1, "2 pt conversion", "A made two-point conversion");
  ev("rettd", "any", 1, "Return TD", "A defensive or special teams touchdown"); ev("downs", "any", 1, "Stopped on downs", "A turnover on downs");
  ev("tie", "any", 1, "Tied up", "The score is tied after someone has scored,"); ev("leadchange", "any", 2, "2 lead changes", "The lead switches teams twice");
  ev("kickret", "any", 1, "35+ yd return", "A kickoff return of 35 yards or more", { y: 35 }); ev("tddrive", "any", 1, "80 yd TD drive", "A touchdown drive of 80 yards or more", { y: 80 });
  ev("falsestart", "any", 1, "False start", "A false start penalty"); ev("holding", "any", 1, "Holding call", "An accepted holding penalty");
  ev("int", "any", 1, "Interception", "An interception by either team"); ev("passtd", "any", 1, "Passing TD", "A passing touchdown");
  ev("passtd", "any", 3, "3 passing TDs", "Three passing touchdowns"); ev("rushtd", "any", 1, "Rushing TD", "A rushing touchdown"); ev("rushtd", "any", 2, "2 rushing TDs", "Two rushing touchdowns");
  ev("threeout", "any", 2, "2 three and outs", "Two drives of three plays or fewer end in punts"); ev("threeout", "any", 4, "4 three and outs", "Four drives of three plays or fewer end in punts");
  ev("drive", "any", 2, "2 long drives", "Two drives of 10 plays or more", { y: 10 }); ev("conv4", "any", 1, "4th down made", "A 4th down is converted"); ev("go4", "any", 1, "4th down try", "A team goes for it on 4th down");
  for (const side of ["H", "A"]) {
    for (const n of [1, 2, 3, 4]) ev("td", "any", n, n === 1 ? "Touchdown" : n + " TDs", n === 1 ? "A touchdown" : `${n} touchdowns`, { side });
    for (const n of [1, 2, 3]) ev("fg", "any", n, n === 1 ? "Field goal" : n + " field goals", `${n} made field goal${n > 1 ? "s" : ""}`, { side });
    for (const n of [1, 2, 3, 4]) ev("sack", "any", n, n === 1 ? "Gets a sack" : n + " sacks", `Their defense gets ${n === 1 ? "a sack" : n + " sacks"}`, { side });
    ev("int", "any", 1, "Interception", "Their defense gets an interception", { side });
    ev("takeaway", "any", 1, "Takeaway", "Their defense gets an interception or fumble", { side });
    ev("conv4", "any", 1, "4th down made", "They convert a 4th down", { side });
  }
  const sc = (id, title, sub, desc, o) => out.push({ id, kind: "pts", t: title, s: sub, d: desc, n: 1, grp: o.grp || id, w: "any", ...o });
  for (const n of [20, 30, 40, 50, 60]) sc("tot." + n, `${n} total pts`, "Combined", `The teams combine for ${n} points at any time`, { m: "tot", n, grp: "tot" });
  sc("toth.17", "17 total pts", "1st half", "The teams combine for 17 points before halftime", { m: "tot", n: 17, w: "h1" });
  sc("toth.24", "24 total pts", "1st half", "The teams combine for 24 points before halftime", { m: "tot", n: 24, w: "h1" });
  for (const n of [7, 10, 14, 21]) sc("lead." + n, `${n}+ pt lead`, "Either team", `Either team leads by ${n} or more at any time`, { m: "lead", n, grp: "lead" });
  sc("both.q1", "Both score", "Q1", "Both teams score in the 1st quarter", { m: "both", w: "q1" });
  sc("both.h1", "Both score", "1st half", "Both teams score before halftime", { m: "both", w: "h1" });
  for (const [side, t] of [["H", home], ["A", away]]) {
    for (const n of [10, 17, 24, 31]) sc(`pts.${side}.${n}`, `${n} points`, t.abbr, `${t.name} reach ${n} points`, { m: "team", side, n, grp: "pts" + side });
    sc(`pts.${side}.h10`, "10 points", t.abbr + " · 1st half", `${t.name} reach 10 points before halftime`, { m: "team", side, n: 10, w: "h1", grp: "pts" + side });
    const tb = (stat, ns, title, desc) => ns.forEach((n) => out.push({ id: `tb.${side}.${stat}.${n}`, kind: "team", team: t.id, stat, n, w: "any", grp: "tb" + side + stat, t: `${n} ${title}`, s: t.abbr, d: `${t.name} reach ${n} ${desc}` }));
    tb("first", [12, 15, 20, 24], "first downs", "first downs"); tb("yards", [200, 250, 325, 400], "total yds", "total yards");
    tb("rush", [50, 75, 125, 175], "rush yds", "team rushing yards"); tb("pass", [100, 150, 225, 275], "pass yds", "net passing yards");
    tb("third", [2, 3, 5, 7], "third downs", "third down conversions");
  }
  return out;
}

// Average each player over recent games. `recent` is newest first: [{players}] from parse().
export function usage(recent, teamId, skip = new Set()) {
  const P = {};
  recent.forEach((g, i) => { for (const p of Object.values(g.players)) {
    if (p.team !== teamId || skip.has(p.id) || skip.has(p.name)) continue;
    const o = (P[p.id] ||= { id: p.id, name: p.name, team: teamId, g: 0, last: false, sum: {} });
    o.g++; if (i === 0) o.last = true;
    for (const k of Object.keys(PK)) o.sum[k] = (o.sum[k] || 0) + (p[k] || 0);
    o.sum.td = (o.sum.td || 0) + p.td;
  } });
  // Played last week, or in most of the recent games (may have been resting).
  return Object.values(P).filter((o) => o.last || o.g >= Math.max(2, recent.length - 1))
    .map((o) => ({ ...o, avg: Object.fromEntries(Object.entries(o.sum).map(([k, v]) => [k, v / o.g])) }));
}

const short = (name) => { const w = name.split(" "); const suf = /^(jr\.?|sr\.?|i{2,3}|iv|v)$/i; while (w.length > 2 && suf.test(w[w.length - 1])) w.pop(); return w.length > 1 ? w.slice(1).join(" ") : name; };

export function playerProps(list, abbr) {
  const out = [], top = (k, n, min) => [...list].filter((p) => p.avg[k] >= min).sort((a, b) => b.avg[k] - a.avg[k]).slice(0, n);
  const last = {}; for (const p of list) last[short(p.name)] = (last[short(p.name)] || 0) + 1;
  const label = (p) => (last[short(p.name)] > 1 ? p.name[0] + ". " : "") + short(p.name);
  const add = (p, stat, n, title, sub, desc, key, w = "any") => out.push({ id: `p.${p.id}.${stat}.${n}.${w}`, kind: "pl", pid: p.id, stat, n, w, rk: key,
    grp: `p${p.id}${stat}`, who: p.id, t: `${label(p)} ${title}`, s: abbr + (w === "h1" ? " · 1st half" : sub ? " · " + sub : ""), d: `${p.name} (${abbr}): ${desc} ${WD[w]}` });
  const ladder = (p, stat, step, min, unit, long) => {
    const done = new Set();
    for (const r of [0.2, 0.45, 0.75, 1.15]) {
      const n = Math.max(r === 0.2 && step > 1 ? step : min, Math.round((p.avg[stat] * r) / step) * step);
      if (done.has(n)) continue; done.add(n);
      add(p, stat, n, n === 1 ? "catch" : `${n}+ ${unit}`, "", n === 1 ? "a catch" : `${n}+ ${long}`, `${stat}.${r}`);
    }
    const n = Math.max(min, Math.round((p.avg[stat] * 0.4) / step) * step);
    add(p, stat, n, n === 1 ? "catch" : `${n}+ ${unit}`, "", n === 1 ? "a catch" : `${n}+ ${long}`, `${stat}.h`, "h1");
  };
  for (const p of top("passYds", 1, 80)) {
    ladder(p, "passYds", 25, 50, "pass yds", "passing yards"); ladder(p, "cmp", 1, 5, "completions", "completions");
    for (const n of [1, 2, 3]) add(p, "passTD", n, n > 1 ? n + " TD passes" : "TD pass", "", `${n} touchdown pass${n > 1 ? "es" : ""}`, "passTD." + n);
    if (p.avg.rushYds >= 15) ladder(p, "rushYds", 5, 5, "rush yds", "rushing yards");
  }
  const qb = new Set(top("passYds", 1, 80).map((p) => p.id));
  const td = (p) => add(p, "td", 1, "TD", "", "scores a rushing or receiving touchdown", p.avg.td >= 0.5 ? "td.hi" : "td.lo");
  for (const p of top("rushYds", 2, 20)) { if (qb.has(p.id)) continue;
    ladder(p, "rushYds", 5, 10, "rush yds", "rushing yards"); ladder(p, "car", 1, 3, "carries", "carries"); td(p);
    add(p, "rushLong", 10, "10+ yd run", "", "a run of 10 yards or more", p.avg.rushYds >= 50 ? "rl10.hi" : "rl10.lo"); }
  for (const p of top("recYds", 4, 18)) { ladder(p, "recYds", 5, 10, "rec yds", "receiving yards"); ladder(p, "rec", 1, 1, "catches", "catches"); td(p);
    add(p, "recLong", 20, "20+ yd catch", "", "a catch of 20 yards or more", p.avg.recYds >= 50 ? "cl20.hi" : "cl20.lo"); }
  return out.filter((p, i) => out.findIndex((q) => q.id === p.id) === i);
}

const rk = (p) => p.rk || p.id.replace(/\b[HA]\b/, "X");
export const rateKey = rk;
export function buildProps(league, home, away, players) {
  const R = RATES[league] || {};
  return [...generic(home, away), ...players].map((p) => ({ ...p, p: R[rk(p)] ?? 0.5 })).filter((p) => p.p >= 0.12 && p.p <= 0.985)
    .map((p) => ({ ...p, st: "open", cur: 0, at: null }));
}

/* ---------- 3. Settle props ---------- */

export function over(g, w) { // has this time window closed?
  if (g.state === "post") return true;
  const end = WIN[w][1];
  return g.period > end || (g.period === end && (g.endPeriod || (g.halftime && end === 2)));
}
const started = (g, w) => g.state !== "pre" && g.period >= WIN[w][0];

export function settle(props, g) {
  return props.map((p) => {
    const r = settleOne(p, g);
    if (r.st === "dead") return { ...r, at: (p.st === "dead" && p.at) || g.asOf }; // remember when it died
    return r.st === "hit" && !r.at ? { ...r, at: g.asOf } : r;
  });
}
function settleOne(p, g) {
  {
    const [lo, hi] = WIN[p.w]; let cur = 0, at = null;
    if (p.kind === "ev") {
      for (const e of g.events) if (e.k === p.k && e.q >= lo && e.q <= hi && (!p.team || e.team === p.team) && (!p.y || e.y >= p.y)) { cur++; if (cur === p.n) at = e.at; }
    } else if (p.kind === "pts") {
      const sides = new Set();
      for (const e of g.events) {
        if (e.q < lo || e.q > hi) continue;
        if (p.m === "both") { if (e.k !== "score") continue; sides.add(e.team); if (sides.size === 2 && !at) at = e.at; cur = sides.size === 2 ? 1 : 0; continue; }
        if (e.k !== "pts") continue;
        const v = p.m === "tot" ? e.h + e.a : p.m === "lead" ? Math.abs(e.h - e.a) : p.side === "H" ? e.h : e.a;
        cur = Math.max(cur, v); if (v >= p.n && !at) at = e.at;
      }
    } else {
      // Box-score totals have no history, so a first-half total freezes once the half is over.
      if (p.w !== "any" && over(g, p.w)) return p.st === "hit" ? p : { ...p, st: g.state === "pre" ? "open" : lateCheck(p, g) };
      cur = p.kind === "team" ? g.teams[p.team]?.[p.stat] || 0 : g.players[p.pid]?.[p.stat] || 0;
      if (cur >= p.n) at = p.st === "hit" ? p.at : g.asOf;
    }
    if (g.state === "pre") return { ...p, cur: 0, st: "open", at: null };
    if (cur >= p.n) return { ...p, cur, st: "hit", at: at || p.at || g.asOf };
    return { ...p, cur, at: null, st: over(g, p.w) ? "dead" : "open" };
  }
}
// At the exact moment of halftime the box score is still a first-half total.
const lateCheck = (p, g) => (g.halftime && (g.players[p.pid]?.[p.stat] || 0) >= p.n ? "hit" : "dead");

// Fills on a single play or not at all. A longest run of 4 yards is no closer to a 10 yard one.
export const oneShot = (p) => p.n === 1 || /\d\+ yd (run|catch)$/.test(p.t);

// Rough chance that an open square still fills, from its pregame odds, its progress and the time left.
// Checked against real games: a square needing twice its normal pace fills far less often than its odds say.
export function liveChance(p, i) {
  if (i.state === "pre") return p.p;
  const [lo, hi] = WIN[p.w], end = Math.min(hi, 4), tot = (end - lo + 1) * 15, [m, s] = String(i.clock || "0:00").split(":").map(Number);
  const left = i.period < lo ? tot : i.period > 4 ? (hi > 4 ? m || 0 : 0) : Math.min(tot, (end - i.period) * 15 + (m || 0) + (s || 0) / 60);
  if (left <= 0) return 0;
  if (oneShot(p)) return 1 - (1 - p.p) ** (left / tot);
  const pace = (p.n - (p.cur || 0)) / p.n / (left / tot), q = Math.min(0.98, Math.max(0.02, p.p));
  return 1 / (1 + Math.exp(-(Math.log(q / (1 - q)) - 2.5 * Math.log(Math.max(0.1, pace)))));
}
// Worth handing out: at least a 1 in 5 chance, or not much worse than when the game began.
export const hopeful = (p, i) => liveChance(p, i) >= Math.min(0.2, p.p * 0.6);

// Players who look like they aren't playing: named as out, or still missing from the box score well into the game.
// From 193 past games: a QB with no throw after 8 team passes came in later 1 time in 30, a runner with nothing
// after 35 team plays about 1 in 13, a receiver with nothing after 45 about 1 in 5.
export function absent(props, g, named = new Set()) {
  if (g.state === "pre") return [];
  const team = {}, stat = {}, side = { [g.home.abbr]: g.home.id, [g.away.abbr]: g.away.id };
  for (const p of Object.values(g.players)) { const t = (team[p.team] ||= { att: 0, plays: 0 }); t.att += p.att || 0; t.plays += (p.att || 0) + (p.car || 0); }
  for (const p of props) if (p.who) (stat[p.who] ||= { team: side[p.s.split(" ")[0]], has: new Set() }).has.add(p.stat);
  return Object.entries(stat).filter(([id, { team: t, has }]) => {
    if (g.players[id]) return false;
    if (named.has(id)) return true;
    const n = team[t] || { att: 0, plays: 0 };
    return has.has("cmp") ? n.att >= 8 : n.plays >= (has.has("car") ? 35 : 45);
  }).map(([id]) => id);
}

/* ---------- 4. Deal a card ---------- */

export const TIERS = { easy: [0.8, 1], mid: [0.55, 0.8], hard: [0, 0.55] };
export const MIX = { easy: 13, mid: 8, hard: 3 };
function shuffle(a, rnd) { for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a; }

// Pass the live game info for late joiners, so squares with almost no chance left are used only to fill gaps.
export function deal(props, rnd = Math.random, info = { state: "pre" }) {
  const open = shuffle(props.filter((p) => p.st === "open"), rnd);
  if (open.length < 24) return null;
  const pick = [], used = new Set(), grp = {}, who = {}; let players = 0;
  const take = (p, strict) => {
    if (used.has(p.id)) return false;
    if (strict) {
      if ((grp[p.grp] || 0) >= 2) return false;               // at most two rungs of one ladder
      if (p.who && ((who[p.who] || 0) >= 3 || players >= 12)) return false;
    }
    used.add(p.id); grp[p.grp] = (grp[p.grp] || 0) + 1;
    if (p.who) { who[p.who] = (who[p.who] || 0) + 1; players++; }
    pick.push(p); return true;
  };
  for (const [tier, n] of Object.entries(MIX)) {
    const [lo, hi] = TIERS[tier]; let c = 0;
    const pool = open.filter((p) => p.p >= lo && p.p < hi && hopeful(p, info));
    // Alternate player and game props so every card has both.
    const a = pool.filter((p) => p.who), b = pool.filter((p) => !p.who);
    while (c < n && (a.length || b.length)) { const src = (c % 2 && a.length) || !b.length ? a : b; if (take(src.pop(), true)) c++; }
  }
  for (const strict of [true, false]) for (const p of [...open].sort((x, y) => liveChance(y, info) - liveChance(x, info))) { if (pick.length >= 24) break; take(p, strict); }
  const ids = shuffle(pick.slice(0, 24).map((p) => p.id), rnd);
  ids.splice(12, 0, "FREE");
  return ids;
}

/* ---------- 5. Score cards ---------- */

const R5 = [0, 1, 2, 3, 4], ix = (r, c) => r * 5 + c;
const D1 = R5.map((i) => ix(i, i)), D2 = R5.map((i) => ix(i, 4 - i)), uniq = (a) => [...new Set(a)];
export const PATTERNS = [
  ...R5.map((r) => ({ type: "line", id: "row" + r, name: `Row ${r + 1}`, pts: 5, cells: R5.map((c) => ix(r, c)) })),
  ...R5.map((c) => ({ type: "line", id: "col" + c, name: `Column ${c + 1}`, pts: 5, cells: R5.map((r) => ix(r, c)) })),
  { type: "diag", id: "d1", name: "Diagonal", pts: 8, cells: D1 }, { type: "diag", id: "d2", name: "Diagonal", pts: 8, cells: D2 },
  { type: "corners", id: "corners", name: "Four corners", pts: 10, cells: [0, 4, 20, 24] },
  { type: "plus", id: "plus", name: "Plus sign", pts: 25, cells: uniq([...R5.map((i) => ix(2, i)), ...R5.map((i) => ix(i, 2))]) },
  { type: "x", id: "x", name: "Big X", pts: 25, cells: uniq([...D1, ...D2]) },
  { type: "frame", id: "frame", name: "Outer frame", pts: 50, cells: R5.flatMap((r) => R5.map((c) => [r, c])).filter(([r, c]) => r % 4 === 0 || c % 4 === 0).map(([r, c]) => ix(r, c)) },
  { type: "full", id: "full", name: "Full card", pts: 100, cells: Array.from({ length: 25 }, (_, i) => i) },
];
export const FIRST_BONUS = 3;
export const KINDS = { line: "line", diag: "diagonal", corners: "four corners", plus: "plus sign", x: "big X", frame: "outer frame", full: "full card" };
const listed = (a) => (a.length < 3 ? a.join(" and ") : a.slice(0, -1).join(", ") + " and " + a[a.length - 1]);
// "+5, and +3 for the first line"
export const points = (pts, firsts) => `+${pts}${firsts.length ? `, and +${firsts.length * FIRST_BONUS} for the first ${listed(firsts.map((t) => KINDS[t]))}` : ""}`;
// Which first bonuses a player earned with these patterns.
export const firstsIn = (c, ps) => (c.firsts || []).filter((t) => ps.some((p) => p.type === t && p.at === Math.min(...c.pats.filter((q) => q.done && q.type === t).map((q) => q.at))));
// Swaps each player gets per game.
export const SWAPS = 3;

// Is a ahead of b? Level on points with two full cards, whoever filled theirs first is ahead.
export const ahead = (a, b) => a.score > b.score || (a.score === b.score && !!a.full && !!b.full && a.full < b.full);

// cards: [{key, name, squares:[id], joined_at}] -> same order, with score and patterns.
export function scoreCards(cards, props) {
  const by = new Map(props.map((p) => [p.id, p])), first = {};
  const out = cards.map((c) => {
    const sq = c.squares.map((id) => (id === "FREE" ? { st: "hit", at: c.joined_at } : by.get(id) || { st: "dead" }));
    const pats = PATTERNS.map((pt) => {
      const hit = pt.cells.filter((i) => sq[i].st === "hit").length, dead = pt.cells.some((i) => sq[i].st === "dead");
      const done = hit === pt.cells.length;
      const at = done ? Math.max(...pt.cells.map((i) => Date.parse(sq[i].at) || 0), Date.parse(c.joined_at) || 0) : null;
      if (done && (first[pt.type] === undefined || at < first[pt.type])) first[pt.type] = at;
      return { id: pt.id, type: pt.type, name: pt.name, pts: pt.pts, done, dead: !done && dead, left: pt.cells.length - hit, at };
    });
    return { ...c, hits: sq.filter((s) => s.st === "hit").length - 1, dead: sq.filter((s) => s.st === "dead").length, pats };
  });
  for (const c of out) {
    c.firsts = [...new Set(c.pats.filter((p) => p.done && p.at === first[p.type]).map((p) => p.type))];
    c.score = c.hits + c.pats.filter((p) => p.done).reduce((s, p) => s + p.pts, 0) + c.firsts.length * FIRST_BONUS;
    c.full = c.pats.find((p) => p.id === "full").at; // when the whole card was filled, or null
  }
  return out;
}
