// Name rules: display names, tidying, and "did you mean" matches. All names here are invented.
import assert from "node:assert/strict"; import { displays, tidy, closest, keyOf, fullName } from "../supabase/functions/bingo/names.js";
const P = (...n) => n.map((x) => { const [first, ...l] = x.split(" "), last = l.join(" "); return { first, last, key: keyOf(x) }; }), D = (...n) => [...displays(P(...n)).values()].sort();
assert.deepEqual(D("Pat Baker"), ["Pat B"]); assert.deepEqual(D("Pat Baker", "Pat Boone"), ["Pat Ba", "Pat Bo"]);
assert.deepEqual(D("Pat Baker", "Pat Boone", "Pat Stone"), ["Pat Ba", "Pat Bo", "Pat S"]); assert.deepEqual(D("Pat Ba", "Pat Baker", "pat Bakewell"), ["Pat Ba", "Pat Baker", "pat Bakew"].sort());
const L = P("Pat Baker", "Lindsey Baker", "Joe Hollis", "Julie Hollis", "Ryan Tillman", "Ryan Winslow", "Christi Tillman", "Tom Fenn", "Michael Jordan");
assert.equal(new Set(displays(L).values()).size, L.length); assert.ok([...displays(L).values()].every((n) => /^\S+ \S$/.test(n)));
assert.deepEqual(tidy(" pat ", "BAKER"), { first: "Pat", last: "Baker" }); assert.deepEqual(tidy("JJ", "McDonald"), { first: "JJ", last: "McDonald" }); assert.deepEqual(tidy("mary ann", "o’neil-smith"), { first: "Mary Ann", last: "O'Neil-Smith" });
for (const x of [["Pat", ""], ["", "B"], ["Pat", "B"], ["Pat", "B."], ["<b>", "Baker"], ["Pat", "x".repeat(31)]]) assert.ok(tidy(...x).error, x.join());
const c = (f, l) => { const r = closest({ first: f, last: l }, L); return r && fullName(r); };
for (const [f, l, w] of [["Mike", "Jordan", "Michael Jordan"], ["Christy", "Tillman", "Christi Tillman"], ["Thomas", "Fenn", "Tom Fenn"], ["Lindsay", "Baker", "Lindsey Baker"], ["Ryan", "Winslowe", "Ryan Winslow"], ["Joe", "Holils", "Joe Hollis"],
  ["Pat", "Boone", null], ["Ryan", "Baker", null], ["Jack", "Hollis", null], ["Sam", "Jones", null]]) assert.equal(c(f, l), w, f + " " + l);
console.log("names ok");
