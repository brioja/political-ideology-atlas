// Regression set for matching changes: fixed takers who answer only as audits do (and real result links kept outside
// the repo), each one's top 5 recorded as a baseline, so a change shows whose results it moves.
//   node scripts/regression.js                      compare today's matching with the baseline
//   node scripts/regression.js --save               record today's results as the baseline
// Real links: one "label<TAB>link" per line in ~/work/regression-links.txt (not in the repo, since they
// hold people's answers); their baseline is kept next to that file.
// The takers are drawn once, from a fixed seed over the ideologies shown, and the ideologies
// drawn are saved with the baseline, so a change that alters the shown set is still compared on the
// same takers (an ideology no longer shown drops its takers).
// Each taker takes the quiz: the statements come from the next-question selector until Done, and one
// who never gets there is counted but not matched, since the site wouldn't call their result settled.
// Only an adherent, who answers exactly as the ideology does, is expected to get that ideology. A mixed taker
// answers as either of two, so another may fit better: it only shows whose results a change moves.
// These answers come from audits and real links, none is invented (backlog/decided-against.md). Haiku's personas
// (scripts/personas.js) are guesses: where their expected ideologies rank is reported, outside the baseline.
const fs = require("fs");
const path = require("path");
const os = require("os");
const { ROOT, readJson, profilePath, activeStatements } = require("./lib");
const { PERSONAS, FILE: PERSONA_ANSWERS } = require("./personas");
const { QUESTIONS, IDEOLOGIES, MODEL, PLACEMENT } = require(path.join(ROOT, "data.js"));
const { decodeShare, modelFromParts, locate, fitTo, matchPeople, nextQuestion, placementProgress } = require(path.join(ROOT, "pca.js"));
// The shipped lines, as the page places everyone on them.
const shipped = modelFromParts(IDEOLOGIES, MODEL, PLACEMENT);

const arg = (name) => { const i = process.argv.indexOf(name); return i < 0 ? null : process.argv[i + 1]; };
const BASELINE = path.join(ROOT, "audits", "regression-baseline.json");
const LINKS = path.join(os.homedir(), "work", "regression-links.txt");
const REAL_BASELINE = path.join(os.homedir(), "work", "regression-baseline-real.json");
const n = QUESTIONS.length;
if (activeStatements().map((s) => s.id).join() !== QUESTIONS.map((q) => q.id).join()) {
  console.error("The statements changed since data.js was built: run a full build first.");
  process.exit(1);
}

// Ranks by fit (pca.js's fit measure, as match() does): distance on the real lines, each ideology
// located from its profile. Positions are worked out once per set of profiles.
const positions = new WeakMap();
function rank(ideos, answers) {
  if (!positions.has(ideos)) positions.set(ideos, ideos.map((i) => locate(shipped, i.profile)));
  const d = fitTo(shipped, answers, positions.get(ideos)) || ideos.map(() => 0);
  return ideos.map((i, k) => ({ id: i.id, d: d[k] })).sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1));
}

// Each step draws from its own seed, so reusing the saved sample doesn't shift the later draws.
let seed = 20261029;
const reseed = (k) => { seed = 20261029 + k; };
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const pick = (arr, k) => { const a = arr.slice(); for (let i = a.length - 1; i > 0; i--) { const j = Math.floor(rand() * (i + 1)); [a[i], a[j]] = [a[j], a[i]]; } return a.slice(0, k); };
// An ideology's positions, null where it has none: the shipped ones it is matched on, or its audit's if it isn't shown.
const shippedProfile = Object.fromEntries(IDEOLOGIES.map((i) => [i.id, i.profile]));
const firm = (id) => {
  if (shippedProfile[id]) return shippedProfile[id];
  const a = readJson(profilePath(id)).answers;
  return QUESTIONS.map((q) => (a[q.id] ? a[q.id].value : null));
};
// A taker's own chance (0 to 1) for a statement: fixed by the two names, so the order the quiz asks in and the
// other statements in the bank don't change what they answer.
const chance = (label, j, what = "") => {
  let h = 2166136261;
  for (const ch of `${label}|${QUESTIONS[j].id}|${what}`) h = Math.imul(h ^ ch.charCodeAt(0), 16777619);
  h = Math.imul(h ^ (h >>> 16), 2246822507); h = Math.imul(h ^ (h >>> 13), 3266489909);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
};
// The quiz, answered by view(j) (null = "No opinion") until Done. Null if the statements run out first.
function takeQuiz(view) {
  const answers = Array(n).fill(null), asked = new Set();
  for (;;) {
    const next = nextQuestion(shipped, answers, asked);
    if (!next) return null;
    asked.add(next.q);
    answers[next.q] = view(next.q);
    if (answers[next.q] != null && placementProgress(shipped, answers) >= 1) return answers;
  }
}

// The cases. An adherent answers as its ideology does; a mixed taker holds two ideologies' positions, either
// one's where both have one. Both have "No opinion" where the audits are silent.
const shownIds = new Set(IDEOLOGIES.map((i) => i.id));
function cases(drawn) {
  const out = [];
  reseed(1);
  const sample = drawn ? drawn.sample.filter((id) => shownIds.has(id)) : pick(IDEOLOGIES.map((i) => i.id).sort(), 40);
  reseed(2);
  const pairs = drawn ? drawn.pairs.filter((p) => p.every((id) => shownIds.has(id))) : null;
  const add = (suite, label, expect, view) => out.push({ suite, label, expect, answers: takeQuiz(view) });
  for (const id of sample) {
    const f = firm(id);
    add("adherent", `adherent of ${id}`, [id], (j) => f[j]);
  }
  reseed(3);
  const usedPairs = pairs || Array.from({ length: 20 }, () => pick(IDEOLOGIES.map((i) => i.id).sort(), 2));
  for (const [a, b] of usedPairs) {
    const fa = firm(a), fb = firm(b), label = `mixed ${a} + ${b}`;
    add("mixed", label, null, (j) => (fa[j] == null ? fb[j] : fb[j] == null || chance(label, j) < 0.5 ? fa[j] : fb[j]));
  }
  if (fs.existsSync(LINKS)) {
    for (const line of fs.readFileSync(LINKS, "utf8").split("\n")) {
      const [label, link] = line.split("\t");
      if (!link) continue;
      const r = new URL(link.trim(), "https://x/").searchParams.get("r");
      const answers = decodeShare(r, QUESTIONS.map((q) => q.id), readJson(path.join(ROOT, "audits", "share-slots.json")).slots);
      if (answers) out.push({ suite: "real", label: label.trim(), expect: null, answers });
      else console.warn(`Couldn't read the link for ${label}`);
    }
  }
  out.drawn = { sample, pairs: usedPairs };
  return out;
}

const ideos = IDEOLOGIES;
const savedBase = fs.existsSync(BASELINE) ? readJson(BASELINE) : null;
const name = Object.fromEntries(IDEOLOGIES.map((i) => [i.id, i.name]));
const drawnCases = cases(process.argv.includes("--save") ? null : savedBase && savedBase.drawn);
// People: each taker's closest people, as the results page ranks them (matchPeople on the shipped lines).
const { PEOPLE } = require(path.join(ROOT, "people.js"));
const people = PEOPLE.map((x) => ({ ...x, profile: x.profile.slice(0, n) }));
const personName = Object.fromEntries(PEOPLE.map((x) => [x.id, x.name]));
const unfinished = drawnCases.filter((c) => !c.answers);
const results = drawnCases.filter((c) => c.answers).map((c) => ({ ...c, top: rank(ideos, c.answers).slice(0, 5).map((r) => r.id),
  people: matchPeople(shipped, c.answers, people).slice(0, 5).map((x) => x.id) }));

// --rank <id>: where that ideology ranks for each suite's takers (median), to see a change below the top.
if (arg("--rank")) {
  const near = results.filter((r) => r.suite === "adherent").map((r) => [r.label, rank(ideos, r.answers).findIndex((x) => x.id === arg("--rank")) + 1]).filter(([, k]) => k <= 5);
  if (near.length) console.log(`  ${arg("--rank")} in the top 5 for: ${near.map(([l, k]) => `${l} (#${k})`).join(", ")}`);
  const id = arg("--rank");
  for (const s of [...new Set(results.map((r) => r.suite))]) {
    const ranks = results.filter((r) => r.suite === s).map((r) => rank(ideos, r.answers).findIndex((x) => x.id === id) + 1).sort((a, b) => a - b);
    console.log(`  ${id} in ${s}: median rank ${ranks[Math.floor(ranks.length / 2)]}, best ${ranks[0]}`);
  }
}

const suites = [...new Set(drawnCases.map((r) => r.suite))];
for (const s of suites) {
  const rs = results.filter((r) => r.suite === s);
  const scored = rs.filter((r) => r.expect);
  const top1 = scored.filter((r) => r.expect.includes(r.top[0])).length;
  const top3 = scored.filter((r) => r.top.slice(0, 3).some((id) => r.expect.includes(id))).length;
  const short = unfinished.filter((c) => c.suite === s).length;
  console.log(`  ${s.padEnd(9)} ${rs.length} takers${short ? ` (${short} more ran out of statements before Done)` : ""}${scored.length ? `: own ideology first ${top1}/${scored.length}, in top 3 ${top3}/${scored.length}` : ""}`);
}

// Haiku's personas: the top match at Done and where the ideologies you'd expect rank.
if (fs.existsSync(PERSONA_ANSWERS)) {
  console.log("\nHaiku's guesses (not a baseline):");
  for (const [k, runs] of Object.entries(readJson(PERSONA_ANSWERS).answers)) runs.forEach((given, i) => {
    const answers = takeQuiz((j) => given[QUESTIONS[j].id] ?? null);
    if (!answers) return console.log(`  ${k} ${i + 1}: ran out of statements before Done`);
    const order = rank(ideos, answers).map((x) => x.id);
    const places = PERSONAS[k].expect.map((id) => `${name[id] || id} ${order.includes(id) ? `#${order.indexOf(id) + 1}` : "not shown"}`);
    console.log(`  ${k} ${i + 1}: ${order.slice(0, 3).map((id) => name[id]).join(", ")} | ${places.join(", ")}`);
  });
}

// --out <file>: write each taker's top 5 for the saved takers, to compare two versions taker by taker.
if (arg("--out")) fs.writeFileSync(arg("--out"), JSON.stringify(Object.fromEntries(results.map((r) => [r.label, { top: r.top, people: r.people, expect: r.expect || null }]))));
if (arg("--answers")) fs.writeFileSync(arg("--answers"), JSON.stringify(Object.fromEntries(results.map((r) => [r.label, r.answers]))));
const save = (file, rs, drawn) => fs.writeFileSync(file, JSON.stringify({ ...(drawn ? { drawn } : {}),
  tops: Object.fromEntries(rs.map((r) => [r.label, r.top])), people: Object.fromEntries(rs.map((r) => [r.label, r.people])) }, null, 1) + "\n");
if (process.argv.includes("--save")) {
  save(BASELINE, results.filter((r) => r.suite !== "real"), drawnCases.drawn);
  if (results.some((r) => r.suite === "real")) save(REAL_BASELINE, results.filter((r) => r.suite === "real"));
  console.log(`Baseline saved (${results.length} takers).`);
  process.exit(0);
}
const base = { ...(savedBase ? savedBase.tops : {}), ...(fs.existsSync(REAL_BASELINE) ? readJson(REAL_BASELINE).tops : {}) };
const moved = results.filter((r) => base[r.label] && base[r.label][0] !== r.top[0]);
const missing = results.filter((r) => !base[r.label]).length;
if (missing) console.log(`${missing} takers have no baseline (run with --save).`);
console.log(`\nTop match changed for ${moved.length} of ${results.length - missing} takers:`);
for (const r of moved) {
  const was = base[r.label][0], now = r.top[0];
  const verdict = r.expect ? (r.expect.includes(now) ? "better" : r.expect.includes(was) ? "WORSE" : "other") : "";
  console.log(`  ${r.label}: ${name[was] || was} -> ${name[now] || now}${verdict ? ` (${verdict})` : ""}`);
}
// The closest person, shown first on the results page.
const realBase = fs.existsSync(REAL_BASELINE) ? readJson(REAL_BASELINE) : {};
const basePeople = { ...(savedBase && savedBase.people) || {}, ...realBase.people || {} };
const movedPeople = results.filter((r) => basePeople[r.label] && basePeople[r.label][0] !== r.people[0]);
console.log(`\nClosest person changed for ${movedPeople.length} of ${results.filter((r) => basePeople[r.label]).length} takers${movedPeople.length > 12 ? " (real takers, then 12 others)" : ""}:`);
for (const r of [...movedPeople.filter((x) => x.suite === "real"), ...movedPeople.filter((x) => x.suite !== "real").slice(0, 12)]) {
  console.log(`  ${r.label}: ${personName[basePeople[r.label][0]] || basePeople[r.label][0]} -> ${personName[r.people[0]]}${r.suite === "real" ? `  [top 5 now: ${r.people.map((id) => personName[id]).join(", ")}]` : ""}`);
}
