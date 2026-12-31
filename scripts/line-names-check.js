// Checks the dividing-line names in audits/line-labels.json against the naming rules (scripts/line-names.js
// nameProblems) and against the lines data.js ships: which name each real line gets, which name sets fit no line
// now (kept in the bank: their line may come back), and each unnamed line's strongest statements, the material
// to name it from.
//   node scripts/line-names-check.js            all sets, then every real line
//   node scripts/line-names-check.js --unnamed  only the unnamed lines, with their statements
//   node scripts/line-names-check.js --proposal <file.json>
//     Checks proposed name sets (one set, or { "smaller": [...] }) as if added to the end of the bank: the rules,
//     and which line each would name on the current lines. A proposal passes when it breaks no rule and names a
//     line that has no name. Add one that passes to `smaller` in audits/line-labels.json; the maintainer reviews
//     every name (plain words a casual test taker understands is the rule no script checks).
// Exits 1 when a set breaks a rule (and, with --proposal, when a proposal names no unnamed line).
const fs = require("fs");
const path = require("path");
const { ROOT, readJson, activeStatements } = require("./lib");
const { fit, nameLines, nameProblems, endOrder } = require("./line-names");
const { STABLE_LINES } = require("../pca.js");

const args = process.argv.slice(2);
const file = readJson(path.join(ROOT, "audits", "line-labels.json"));
const drawnSets = file.lines, bank = file.smaller || [];
const active = new Set(activeStatements().map((s) => s.id));
const { MODEL, QUESTIONS } = require(path.join(ROOT, "data.js"));
const qIndex = Object.fromEntries(QUESTIONS.map((q, j) => [q.id, j]));
const real = Math.min(MODEL.realLines || MODEL.components.length, MODEL.components.length);
const shown = Math.min(STABLE_LINES, real);
const vectors = MODEL.components.map((c) => c.vector);
const label = (s) => `${s.ends[0].name} / ${s.ends[1].name}`;

let proposals = [];
const at = args.indexOf("--proposal");
if (at >= 0) {
  const p = readJson(path.resolve(args[at + 1] || ""));
  proposals = Array.isArray(p) ? p : p.smaller || p.lines || [p];
}

// The names the build gives (build.js): drawn lines from `lines`, smaller ones from what is left of `lines`, then
// the bank, then the proposals.
function names(extra) {
  const used = new Set(), all = [...drawnSets, ...bank, ...extra];
  return [
    ...nameLines(vectors, drawnSets, qIndex, 0, shown, used),
    ...nameLines(vectors, all, qIndex, shown, real, used, (k) => k, true),
  ].map((n) => n && all.findIndex((s) => s.ends[0].name === n.low && s.ends[1].name === n.high));
}
const before = names([]);
const after = names(proposals);
const all = [...drawnSets, ...bank, ...proposals];

let failed = false;
const problems = (set) => nameProblems(set, active, all);
const strongest = (i, n = 6) => {
  const order = endOrder(vectors[i]);
  const w = (j) => vectors[i][j].toFixed(2);
  const end = (ids) => ids.filter((j) => Math.abs(vectors[i][j]) >= 0.05).map((j) => `      ${w(j)}  ${QUESTIONS[j].id}: ${QUESTIONS[j].text}`).join("\n") || "      (nothing loads on this end: name it as the other end's opposite, with no anchors)";
  return `    low end:\n${end(order.slice(0, n))}\n    high end:\n${end(order.slice(-n).reverse())}`;
};

if (proposals.length) {
  for (const [k, set] of proposals.entries()) {
    const idx = drawnSets.length + bank.length + k;
    const p = problems(set);
    const line = after.indexOf(idx);
    const took = line >= 0 && before[line] == null;
    const fits = p.length ? [] : vectors.slice(0, real).map((v, i) => (fit(v, set, qIndex) ? i : -1)).filter((i) => i >= 0);
    const named = (i) => `line ${i + 1}${before[i] != null ? ` (named ${label(all[before[i]])})` : ""}`;
    const none = fits.length ? `names no line: it fits only ${fits.map(named).join(", ")}` : "names no line: its anchors aren't among any line's strongest statements";
    console.log(`${set && set.ends ? label(set) : `proposal ${k + 1}`}: ${p.length ? "breaks the rules" : line < 0 ? none : took ? `names line ${line + 1}` : `names line ${line + 1}, taking it from ${label(all[before[line]])}`}`);
    for (const x of p) console.log(`  - ${x}`);
    if (p.length || line < 0 || !took) failed = true;
  }
  process.exit(failed ? 1 : 0);
}

if (!args.includes("--unnamed")) {
  for (const [list, sets, off] of [["lines (drawn)", drawnSets, 0], ["smaller (bank)", bank, drawnSets.length]]) {
    console.log(`${list}:`);
    for (const [k, set] of sets.entries()) {
      const p = problems(set);
      const line = before.indexOf(off + k);
      console.log(`  ${set && set.ends ? label(set) : `entry ${k + 1}`}: ${line >= 0 ? `line ${line + 1}` : "fits no line now"}${p.length ? " — breaks the rules" : ""}`);
      for (const x of p) console.log(`    - ${x}`);
      if (p.length) failed = true;
    }
  }
  console.log("");
}
const unnamed = before.map((n, i) => (n == null ? i : -1)).filter((i) => i >= 0);
console.log(`${real} real lines, ${real - unnamed.length} named${unnamed.length ? `; unnamed: ${unnamed.map((i) => i + 1).join(", ")}` : ""}.`);
if (!args.includes("--unnamed")) for (let i = 0; i < real; i++) if (before[i] != null) console.log(`  line ${i + 1}: ${label(all[before[i]])}`);
for (const i of unnamed) console.log(`\n  line ${i + 1} (${(MODEL.components[i].share * 100).toFixed(1)}% of the differences), unnamed:\n${strongest(i)}`);
process.exit(failed ? 1 : 0);
