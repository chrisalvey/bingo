// Names: people sign in with first and last, and others only ever see "Chris A".
export const keyOf = (s) => String(s || "").normalize("NFKC").replace(/[’‘`]/g, "'").replace(/\s+/g, " ").trim().toLowerCase();
export const fullName = (p) => `${p.first} ${p.last}`;

// Returns { first, last } tidied up, or { error }.
export function tidy(first, last) {
  const one = (s) => {
    s = String(s || "").normalize("NFKC").replace(/[’‘`]/g, "'").replace(/\s+/g, " ").replace(/[ .]+$/, "").trim();
    // Fix "chris" and "SMITH", but leave "McDonald" and "JJ" alone.
    if (s === s.toLowerCase() || (s === s.toUpperCase() && s.length > 2)) s = s.toLowerCase().replace(/(^|[ '-])(\p{L})/gu, (m, a, b) => a + b.toUpperCase());
    return s;
  };
  const f = one(first), l = one(last), ok = (s) => /^\p{L}[\p{L}\p{M}'. -]*$/u.test(s) && [...s].length <= 30;
  if (!f || !l) return { error: "Enter your first and last name." };
  if (!ok(f) || !ok(l)) return { error: "Use letters only, up to 30 for each name." };
  if ([...l].length < 2) return { error: "Enter your full last name, not just an initial. Other players will only see the first letter." };
  return { first: f, last: l };
}

// Shortest version that nobody else shares: Chris A, or Chris Al and Chris Ad when both play.
export function displays(people) {
  const groups = {}, out = new Map(); for (const p of people) (groups[keyOf(p.first)] ||= []).push(p);
  for (const g of Object.values(groups)) for (const p of g) {
    const L = [...p.last], cut = (q, n) => keyOf([...q.last].slice(0, n).join("")); let n = 1;
    while (n < L.length && g.some((o) => o !== p && cut(o, n) === cut(p, n))) n++;
    out.set(p.key, `${p.first} ${L.slice(0, n).join("").replace(/[ '-]+$/, "")}`);
  }
  return out;
}

const NICK = [["mike", "michael", "mick"], ["joe", "joseph", "joey"], ["tom", "thomas", "tommy"], ["randy", "randall"], ["bob", "robert", "rob", "bobby"], ["bill", "william", "will", "billy"], ["jim", "james", "jimmy"], ["dave", "david"], ["steve", "steven", "stephen"], ["dan", "daniel", "danny"], ["kate", "katie", "katherine", "kathy"], ["liz", "elizabeth", "beth"], ["jen", "jenny", "jennifer"], ["tony", "anthony"], ["rick", "richard", "rich", "dick"], ["ed", "edward", "eddie"], ["jeff", "jeffrey"], ["greg", "gregory"], ["ken", "kenneth", "kenny"], ["jon", "john", "johnny", "jonathan"], ["judy", "judith"], ["chris", "christopher", "christi", "christine", "christina"]];
function dist(a, b) {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) { const next = [i]; for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); row = next; }
  return row[b.length];
}
// Someone already on the list who is probably the same person: a typo or a nickname.
export function closest(me, people) {
  const f = keyOf(me.first), l = keyOf(me.last); let best = null;
  for (const p of people) {
    const pf = keyOf(p.first), pl = keyOf(p.last), df = dist(f, pf), dl = dist(l, pl);
    const nick = NICK.some((n) => n.includes(f) && n.includes(pf)) || (Math.min(f.length, pf.length) >= 3 && (f.startsWith(pf) || pf.startsWith(f)));
    const close = (n) => (n.length <= 4 ? 1 : 2);
    if (!((dl <= 1 && nick) || (df + dl <= 2 && df <= close(f) && dl <= close(l) && f[0] === pf[0]))) continue;
    if (!best || df + dl < best.d) best = { p, d: df + dl };
  }
  return best?.p || null;
}
