// Sanity checks: node test.js
//   node test.js --people   skips the ideology simulation, for builds that only changed people.js
const assert = require("assert");
const { QUESTIONS, IDEOLOGIES, MEANINGFUL_LINES, DONE_STATEMENTS, QUIZ_ORDER, MODEL, PLACEMENT } = require("./data.js");
const PEOPLE_ONLY = process.argv.includes("--people");
const { symmetricEigen, buildModel, modelFromParts, match, matchPeople, topMatch, place, locate, fitTo, fitScale, placementProgress, nextQuestion, quizOrder, meaningfulAxes, describeAxis } = require("./pca.js");

// 1. Eigensolver: A v = lambda v, and eigenvectors are orthonormal.
const A = [[4, 1, 2], [1, 3, 0], [2, 0, 5]];
const eig = symmetricEigen(A);
for (const { value, vector } of eig) {
  const Av = A.map((row) => row.reduce((s, x, j) => s + x * vector[j], 0));
  Av.forEach((x, i) => assert(Math.abs(x - value * vector[i]) < 1e-9, "A v != lambda v"));
}
for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) {
  const d = eig[i].vector.reduce((s, x, k) => s + x * eig[j].vector[k], 0);
  assert(Math.abs(d - (i === j ? 1 : 0)) < 1e-9, "eigenvectors not orthonormal");
}

// 1b. Statements keep their wording: audits answered the recorded text. A new meaning needs a new
// id; a reader fix that keeps the meaning updates texts.json too (see scripts/lib.js).
const { allStatements, TEXTS, readJson } = require("./scripts/lib");
const texts = require("fs").existsSync(TEXTS) ? readJson(TEXTS) : {};
for (const s of allStatements()) {
  assert(!(s.id in texts) || texts[s.id] === s.text, `statement '${s.id}' was reworded; a new meaning needs a new id, a reader fix that keeps the meaning updates audits/statements/texts.json too`);
}

// 1b. The tools audit sessions run explain themselves through --help, and audits/PROMPT_LANE.md's Tools section is
// written from that help (scripts/tool-help.js; Brandon, 2026-11-29).
{
  const p = require("./scripts/tool-help").problems();
  assert(!p.length, p.join("\n"));
}

// 1b. One catalog entry per Wikipedia article (scripts/lib.js duplicateOf): an entry whose article another entry
// owns is removed from the catalog, not kept as a duplicate (Brandon, 2026-11-20: nine were left over from the
// hand-built list, and their names were aliases by catalog accident).
{
  const lib = require("./scripts/lib");
  const dups = lib.catalog().filter((e) => lib.duplicateOf(e.id)).map((e) => `${e.id} (article owned by ${lib.duplicateOf(e.id)})`);
  assert(!dups.length, `catalog entries whose Wikipedia article another entry owns (remove them): ${dups.join(", ")}`);
  // An entry stands on its article's own title; a redirect is only ever another name of the article it lands on
  // (Brandon, 2026-11-20). Rename the entry to the article's title, or remove it if the article is another subject's.
  const W = lib.readJson(require("path").join(lib.ROOT, "audits", "wikipedia-articles.json")).entries;
  const onRedirect = lib.catalog().filter((e) => W[e.id] && (W[e.id].redirect || W[e.id].nameRedirectsTo || e.wikipediaMatch !== "exact"))
    .map((e) => `${e.id} ("${e.name}" -> ${W[e.id].nameRedirectsTo || W[e.id].title})`);
  assert(!onRedirect.length, `catalog entries standing on a Wikipedia redirect (scripts/resolve-articles.js): ${onRedirect.join(", ")}`);
  // Names are one to many (Brandon, 2026-11-20): an ideology has any number of names (its own and its aliases), and
  // every name belongs to one ideology. Catalog names are unique, and on the site no name or alias is held by two
  // ideologies.
  const fold = (x) => String(x).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const holders = (pairs) => { const m = new Map(); for (const [n, id] of pairs) m.set(fold(n), new Set([...(m.get(fold(n)) || []), id])); return [...m].filter(([, s]) => s.size > 1).map(([n, s]) => `"${n}" (${[...s].join(", ")})`); };
  const unresolved = lib.catalog().filter((e) => !W[e.id]).map((e) => e.id);
  assert(!unresolved.length, `catalog entries not yet checked against Wikipedia (run node scripts/resolve-articles.js): ${unresolved.join(", ")}`);
  // Every entry's names: its own, the redirects to its article (resolve-articles.js) and its audit's aliases.
  const aliasesOf = (e) => { const p = lib.profilePath(e.id); return require("fs").existsSync(p) ? lib.aliasNames(lib.readJson(p).aliases) : []; };
  const notTitle = lib.catalog().filter((e) => W[e.id].title && e.name !== W[e.id].title).map((e) => `${e.id} ("${e.name}", article "${W[e.id].title}")`);
  assert(!notTitle.length, `catalog entries not named after their article's title: ${notTitle.join(", ")}`);
  const sharedNames = holders(lib.catalog().map((e) => [e.name, e.id]));
  assert(!sharedNames.length, `catalog names held by more than one entry (name each after its article's full title): ${sharedNames.join(", ")}`);
  // Only entries named after their own article hold names: an entry named after a redirect gets its article's
  // redirects too, and must not claim its own name from the real owner.
  const otherNames = new Map(lib.catalog().filter((e) => W[e.id].title === e.name).flatMap((e) => [...lib.wikipediaOtherNames(e.id), ...aliasesOf(e)].map((n) => [fold(n), e.id])));
  const nameIsAlias = lib.catalog().filter((e) => otherNames.has(fold(e.name)) && otherNames.get(fold(e.name)) !== e.id)
    .map((e) => `${e.id} ("${e.name}" is an alias of ${otherNames.get(fold(e.name))})`);
  assert(!nameIsAlias.length, `catalog entries named after another ideology's alias (it is that ideology's other name, not an entry): ${nameIsAlias.join(", ")}`);
  const sharedAliases = holders(IDEOLOGIES.flatMap((i) => [[i.name, i.id], ...(i.aliases || []).map((a) => [a, i.id])]));
  assert(!sharedAliases.length, `names or aliases held by more than one published ideology: ${sharedAliases.join(", ")}`);
  const nnAudits = lib.catalog().filter((e) => !lib.notable(e.id) && require("fs").existsSync(lib.profilePath(e.id))
    && !lib.readJson(lib.profilePath(e.id)).notIdeasOfWhatSocietyShouldBe).map((e) => e.id);
  assert(!nnAudits.length, `audits exist for entries with no Wikipedia article of their own: ${nnAudits.join(", ")}`);
  const pvAudits = lib.catalog().filter((e) => lib.notIdeasByTitle(e) && require("fs").existsSync(lib.profilePath(e.id))).map((e) => e.id);
  assert(!pvAudits.length, `audits exist for entries that are not sets of ideas by their title (PERSON or EVENT, scripts/lib.js notIdeasByTitle): ${pvAudits.join(", ")}`);
}
// 1c. An audit that misses an active statement (promoted after it was written) is kept, with that
// answer counted as null (scripts/lib.js ideologyProfile; Brandon, 2026-11-05).

// 2. Model: shares sum to 1, and each ideology's own answers match itself first.
const model = buildModel(IDEOLOGIES, { realLines: MEANINGFUL_LINES });
// The model the page matches with: the shipped lines and placement context (app.js).
const shipped = modelFromParts(IDEOLOGIES, MODEL, PLACEMENT);
if (!PEOPLE_ONLY) {
  // One landscape (build.js): the real-line count is counted on every complete audit and committed in
  // audits/lines.json, current and the one data.js ships; and uncertainty is judged one way everywhere
  // (scripts/lib.js), so the shown set is exactly the audits the shipped judge passes, less
  // indistinguishable ones (listed as related on the one kept).
  const lib = require("./scripts/lib");
  const complete = lib.completeIdeologies(lib.activeStatements());
  const lines = readJson(require("path").join(__dirname, "audits", "lines.json"));
  assert.strictEqual(lines.key, lib.linesKey(complete), "audits/lines.json is stale: run a full build");
  assert.strictEqual(lines.realLines, MEANINGFUL_LINES, "data.js's MEANINGFUL_LINES differs from audits/lines.json: run a full build");
  assert(Math.abs(lines.noise - PLACEMENT.noise) < 1e-6, "data.js's PLACEMENT.noise differs from the noise in audits/lines.json: run a full build");
  const shown = new Set(IDEOLOGIES.map((i) => i.id));
  const related = new Set(IDEOLOGIES.flatMap((i) => (i.related || []).map((r) => r.id)));
  const awaiting = lib.awaitingReaudit();
  const misjudged = complete.filter(({ id }) => lib.ideologyUncertainty(readJson(lib.profilePath(id))).placed && !awaiting.has(id)
    ? !shown.has(id) && !related.has(id) : shown.has(id)).map(({ id }) => id);
  assert(!misjudged.length, `the shown ideologies don't match the uncertainty judge (run a full build): ${misjudged.join(", ")}`);
}
// Every dividing line the page draws should have a name from audits/line-labels.json. A line whose anchor statements are no
// longer among its strongest loses its name (build.js warns); it is renamed deliberately. Until then it is a warning, not a
// failure (Brandon, 2026-11-29: "don't let this block a push to the site"): a failing test.js kept the lanes' audits off
// the site.
{
  const { MODEL } = require("./data.js");
  const { STABLE_LINES, matchLines, modelFromParts } = require("./pca.js");
  const real = matchLines(modelFromParts([], MODEL));
  const drawn = Math.min(STABLE_LINES, MODEL.components.length, Math.max(2, real));
  const unnamed = Array.from({ length: drawn }, (_, i) => i).filter((i) => !(MODEL.labels || [])[i]).map((i) => i + 1);
  if (unnamed.length) console.warn(`warning: dividing line${unnamed.length > 1 ? "s" : ""} ${unnamed.join(", ")} ha${unnamed.length > 1 ? "ve" : "s"} no name: add or update its anchors in audits/line-labels.json`);
}
// "What it stands for" comes from strongly held stated positions only: no inference, silence or leaning.
{
  const lib = require("./scripts/lib");
  const bad = [];
  for (const i of IDEOLOGIES) {
    const stated = lib.statedPositions(lib.readJson(lib.profilePath(i.id)));
    if (!i.beliefs || !i.beliefs.length || i.beliefs.some((q) => !stated.has(QUESTIONS[q].id) || Math.abs(i.profile[q]) !== 2)) bad.push(i.id);
  }
  assert(!bad.length, `"What it stands for" is missing or not from stated positions (run a full build): ${bad.slice(0, 5).join(", ")}`);
}
// Silence is never scored: fit is distance on the real lines, placed from the answered statements only
// (posterior in pca.js), so a statement with no known position (null) is neither "Neither" nor
// disagreement (a decision; see audits/AUDIT_RULES.md). With nothing answered there is no basis: no
// position, no ranking. And the model reads an ideology's null as null.
{
  const lib = require("./scripts/lib");
  const none = Array(QUESTIONS.length).fill(null);
  assert.strictEqual(place(shipped, none), null, "place() gives a position to no answers");
  assert.strictEqual(fitTo(shipped, none, shipped.ideologies), null, "fitTo() measures no answers");
  assert(match(shipped, none).ranked.every((r) => r.distance === 0 && r.similarity === 0), "match() ranks no answers");
  assert.strictEqual(matchPeople(shipped, none, [{ id: "x", profile: IDEOLOGIES[0].profile }]).length, 0, "matchPeople() ranks no answers");
  const silent = IDEOLOGIES.find((i) => i.profile.includes(null));
  assert(silent, "no ideology in data.js has a 'no known position' answer: is null being turned into a value?");
  const asNeither = place(shipped, silent.profile.map((x) => x ?? 0));
  assert(place(shipped, silent.profile).some((x, k) => Math.abs(x - asNeither[k]) > 1e-9), `${silent.id}: its silences are placed as "Neither"`);
  const audit = lib.readJson(lib.profilePath(silent.id));
  assert(lib.activeStatements().every((s, j) => ((audit.answers[s.id] ? audit.answers[s.id].value : null) === null) === (silent.profile[j] === null)), `${silent.id}: data.js doesn't keep its 'no known position' answers as null`);
}
// The similarity scale (fitScale, the widest distance between two shown ideologies) ships with the
// model (build.js), so the page doesn't compare every pair; it must be current.
if (!PEOPLE_ONLY) {
  const fresh = modelFromParts(IDEOLOGIES, { ...MODEL, span: undefined }, PLACEMENT);
  assert(Math.abs(fitScale(fresh) - MODEL.span) < 1e-5, "data.js's similarity scale (MODEL.span) is stale: run a full build");
}
const shareSum = model.components.reduce((s, c) => s + c.share, 0);
assert(Math.abs(shareSum - 1) < 1e-9, "variance shares do not sum to 1");
// (Ties are fine: two variants can legitimately share every answer.)
const twins = [];
// Each ideology's full profile ranks itself first (distance 0, 100%).
for (const ideo of IDEOLOGIES) {
  const { ranked } = match(shipped, ideo.profile);
  const self = ranked.find((r) => r.id === ideo.id);
  assert(ranked[0].distance < 1e-5 && self.distance < 1e-5, `${ideo.name} matched ${ranked[0].name} instead of itself`);
  assert(Math.abs(self.similarity - 1) < 1e-5, `${ideo.name} isn't a 100% match for itself`);
  const tied = ranked.filter((r) => r.distance < 1e-5 && r.id !== ideo.id).map((r) => r.name);
  if (tied.length) twins.push(`${ideo.name} = ${tied.join(", ")}`);
  else assert.strictEqual(topMatch(shipped, ideo.profile), ideo.id, `topMatch() disagrees with match() for ${ideo.name}`);
}
// Frozen (Brandon, 2026-10-30): matching is distance on the 14 real lines only. Statement-by-statement
// matching (averaging gaps over the statements two records share) is sparse for ideologies, people and
// takers alike and must not come back, under any name: pca.js exports no such function, the build
// ships no per-ideology statement spread, and match() ranks by line distance alone.
{
  const pca = require("./pca.js");
  for (const name of ["fit", "miss", "gap", "spreadOn", "matchOnStatements", "fullSpread", "lineSpan"]) {
    assert(!(name in pca), `pca.js exports ${name}: statement-based matching is frozen out (backlog/decided-against.md)`);
  }
  assert(!require("fs").existsSync(require("path").join(__dirname, "audits", "spreads.json")), "audits/spreads.json is back: statement-based matching is frozen out");
  assert(!("fullSpread" in MODEL) && !IDEOLOGIES.some((i) => "spread" in i), "data.js ships a statement spread: statement-based matching is frozen out");
  // Two takers who share no statement still get a line distance (statement overlap plays no part):
  // one answers the even statements, the other the odd ones, each enough to be placed.
  const n = QUESTIONS.length, a = Array.from({ length: n }, (_, j) => (j % 2 ? null : 2)), b = Array.from({ length: n }, (_, j) => (j % 2 ? -2 : null));
  assert(fitTo(shipped, a, [locate(shipped, b)]) != null, "match needs shared statements: statement-based matching is back");
}
// The uncertainty rule (Brandon, 2026-10-31): a record is placed only when every real line is mostly
// known. Precision on one line never makes up for another left unknown; which statements are answered
// decides it, never the answers, so a "Neither" (0) narrows a line like any answer while silence
// (null) leaves it as unknown as before; and a line a record says nothing about adds nothing to a
// distance.
{
  const pca = require("./pca.js");
  const ctx = shipped.placement, n = QUESTIONS.length, k = ctx.k;
  const lineOf = Array.from({ length: n }, (_, j) => {
    let best = 0;
    for (let i = 1; i < k; i++) if (Math.abs(shipped.components[i].vector[j]) > Math.abs(shipped.components[best].vector[j])) best = i;
    return best;
  });
  // Each line answered alone: never placed. At least one line's own statements must pin that line
  // (which one varies with the build), so the check is about the other lines, not a vague answer set.
  const alone = Array.from({ length: k }, (_, L) => pca.uncertainty(ctx, Array.from({ length: n }, (_, j) => (lineOf[j] === L ? 2 : null))));
  assert(alone.some((u, L) => u.bars[L] <= u.maxBar), "no line's own statements pin that line");
  assert(alone.every((u) => !u.placed), "answering one line's statements alone passes the uncertainty rule");
  assert(pca.lineBars(ctx, []).every((b) => b === Infinity), "a line with nothing answered has a finite error bar");
  const j = lineOf.indexOf(1), none = Array(n).fill(null);
  const stats = (x) => pca.lineStats(ctx, pca.answeredIndexes(none.map((_, q) => (q === j ? x : null))));
  assert(stats(0)[1].variance < stats(null)[1].variance, "a 'Neither' answer doesn't narrow its line");
  assert.deepStrictEqual(stats(0), stats(2), "line precision depends on the answer, not only on which statements are answered");
  assert.deepStrictEqual(stats(null), pca.lineStats(ctx, []), "silence narrows a line");
  const at = Array(k).fill(0), far = at.map((_, i) => (i === k - 1 ? 9 : 0)), sure = at.map((_, i) => (i === k - 1 ? 0 : 1));
  assert.strictEqual(pca.distance({ at, reliability: sure }, { at: far, reliability: at.map(() => 1) }), 0, "a line a record says nothing about adds to the distance");
}
// Each shown ideology ships its place on the lines and its reliability on each (build.js), so the page
// doesn't work them out. (Rounded, so an ideology sits within 1e-5 of itself, not exactly on it.)
{
  const pca = require("./pca.js");
  const fresh = modelFromParts(IDEOLOGIES.map(({ at, reliability, ...i }) => i), MODEL, PLACEMENT).ideologies;
  const stale = IDEOLOGIES.filter((i, n) => !i.at || !i.reliability
    || fresh[n].at.some((x, k) => Math.abs(x - i.at[k]) > 1e-5)
    || fresh[n].reliability.some((x, k) => Math.abs(x - i.reliability[k]) > 1e-4)
    || !i.bars || pca.lineBars(shipped.placement, pca.answeredIndexes(i.profile)).some((b, k) => Math.abs(b - (i.bars[k] ?? Infinity)) > 1e-4)).map((i) => i.id);
  assert(!stale.length, `data.js's ideology places, reliabilities or bars are stale (run a full build): ${stale.slice(0, 5).join(", ")}`);
}
// The quiz's progress (placementProgress) only grows as answers come in.
{
  const own = IDEOLOGIES[0].profile;
  const half = own.map((x, j) => (j % 2 ? null : x));
  assert(placementProgress(shipped, own) >= placementProgress(shipped, half), "more answers lower the quiz's progress");
}
if (twins.length) console.log(`Same place on the dividing lines (need distinguishing statements):\n  ${[...new Set(twins)].join("\n  ")}`);

// 3. Quiz run: simulated takers answer until the quiz says Done (placementProgress), as on the page,
// with the page's next-question selector. Each taker sits where an ideology is placed (every 4th) and
// answers every statement as the model predicts there, plus the model's own noise, rounded to -2..2
// (copying audits instead would answer "No opinion" wherever an audit is blank, which favours one
// selector over another). Measured 2026-10-31: done after 60 statements, own ideology first for 111 of 143;
// with the bars (2026-11-01), Done at widest ±2 and average ±1: 48 statements, 107 of 134.
let seed = 11;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
const gauss = () => Math.sqrt(-2 * Math.log(rand() || 1e-9)) * Math.cos(2 * Math.PI * rand());
const solve = (A, b) => { // Gaussian elimination with partial pivoting: A x = b
  const n = b.length, a = A.map((r, i) => [...r, b[i]]);
  for (let col = 0; col < n; col++) {
    let p = col; for (let r = col + 1; r < n; r++) if (Math.abs(a[r][col]) > Math.abs(a[p][col])) p = r;
    [a[col], a[p]] = [a[p], a[col]];
    for (let r = col + 1; r < n; r++) { const f = a[r][col] / a[col][col]; for (let q = col; q <= n; q++) a[r][q] -= f * a[col][q]; }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) { let s = a[r][n]; for (let q = r + 1; q < n; q++) s -= a[r][q] * x[q]; x[r] = s / a[r][r]; }
  return x;
};
let hits = 0, top3 = 0, totalAsked = 0, takers = 0;
if (!PEOPLE_ONLY) {
  const ctx = shipped.placement, comps = ctx.model.components.slice(0, ctx.k);
  for (const ideo of shipped.ideologies.filter((_, i) => i % 4 === 0)) {
    const z = solve(ctx.lines, ideo.at);
    const truth = QUESTIONS.map((_, j) => Math.max(-2, Math.min(2, Math.round(shipped.mean[j] + comps.reduce((s, c, a) => s + z[a] * c.vector[j], 0) + Math.sqrt(ctx.noise) * gauss()))));
    const answers = Array(QUESTIONS.length).fill(null), asked = new Set();
    for (;;) {
      const next = nextQuestion(shipped, answers, asked);
      if (!next) break;
      asked.add(next.q);
      answers[next.q] = truth[next.q];
      if (placementProgress(shipped, answers) >= 1) break;
    }
    // Every taker here answers every statement, so each reaches Done after the front page's number.
    assert.strictEqual(asked.size, DONE_STATEMENTS, `a taker who answers everything reached Done after ${asked.size} statements, but data.js's DONE_STATEMENTS (the front page's count) is ${DONE_STATEMENTS}: run a full build`);
    takers++; totalAsked += asked.size;
    const { ranked } = match(shipped, answers);
    const own = ranked.find((r) => r.id === ideo.id).distance;
    if (own === ranked[0].distance) hits++;
    if (own <= ranked[Math.min(2, ranked.length - 1)].distance) top3++;
  }
  console.log(`Quiz run: at Done, ${hits}/${takers} simulated takers had their ideology first and ${top3} in their top 3, ` +
    `averaging ${(totalAsked / takers).toFixed(1)} of ${QUESTIONS.length} statements.`);
  if (top3 < takers * 0.75) console.log("WARNING: under 75% of simulated takers had their ideology in their top 3 at Done.");
  // The home page's example taker answers in the order shipped for takers who answer every statement.
  assert.deepStrictEqual(QUIZ_ORDER, quizOrder(shipped), "data.js's QUIZ_ORDER (the home page example's order) is not the quiz's current order for a taker who answers every statement: run a full build");
}

// 4. Uncertainty controls: apolitical celebrities, audited with the same instructions as everyone
// else, must not pass; report how the audited people fare.
const fs = require("fs");
const lib = require("./scripts/lib.js");
const judged = (dir, list) => list.filter((p) => fs.existsSync(require("path").join(dir, `${p.id}.json`)))
  .map((p) => ({ p, r: lib.personUncertainty(lib.readJson(require("path").join(dir, `${p.id}.json`)).answers) }));
const controls = judged(lib.CONTROLS_DIR, lib.controlsCatalog());
for (const { p, r } of controls) {
  const bar = (b) => (isFinite(b) ? `±${b.toFixed(1)}` : "infinite");
  const line = `${p.name}: ${r.known} positions, widest error bar ${bar(r.worst)} (at most ±${r.maxBar}), average ${bar(r.mean)} (at most ±${r.maxMean})`;
  if (p.borderline) console.log(`Borderline control ${line} -> ${r.placed ? "included" : "excluded"}`);
  else assert(!r.placed, `control passed the uncertainty rule: ${line}`);
}
const people = judged(lib.PEOPLE_DIR, lib.peopleCatalog());
// people.js holds exactly the people placed on every line, less those listed on a closer match's page.
{
  const { PEOPLE } = require("./people.js");
  const listed = new Set(PEOPLE.flatMap((p) => [p.id, ...(p.related || []).map((r) => r.id)]));
  const misjudged = people.filter(({ p, r }) => r.placed !== listed.has(p.id)).map(({ p }) => p.id);
  assert(!misjudged.length, `people.js doesn't match the uncertainty judge (run node scripts/build.js --people): ${misjudged.join(", ")}`);
}
// Each person ships their place on the lines and reliability on each, as ideologies do.
{
  const pca = require("./pca.js");
  const { PEOPLE } = require("./people.js");
  const stale = PEOPLE.filter((p) => {
    const l = pca.locate(shipped, p.profile.slice(0, QUESTIONS.length));
    return !p.at || !p.reliability || l.at.some((x, k) => Math.abs(x - p.at[k]) > 1e-5)
      || l.reliability.some((x, k) => Math.abs(x - p.reliability[k]) > 1e-4)
      || !p.bars || pca.lineBars(shipped.placement, pca.answeredIndexes(p.profile.slice(0, QUESTIONS.length))).some((b, k) => Math.abs(b - (p.bars[k] ?? Infinity)) > 1e-4);
  }).map((p) => p.id);
  assert(!stale.length, `people.js's places, reliabilities or bars are stale (run node scripts/build.js --people): ${stale.slice(0, 5).join(", ")}`);
}
console.log(`Uncertainty: ${people.filter((x) => x.r.placed).length}/${people.length} audited people are placed on every line; ` +
  `${controls.filter((x) => !x.p.borderline && !x.r.placed).length}/${controls.filter((x) => !x.p.borderline).length} controls correctly excluded.`);

// 4b. Ideology colors: never only neutral shades (lib.onlyNeutralColors).
const colorFile = lib.readJson(require("path").join(__dirname, "audits", "ideology-colors.json"));
// Not-ideas records need no color (Brandon, 2026-12-06), so theirs isn't checked.
const notIdea = (id) => { try { return lib.readJson(lib.profilePath(id)).notIdeasOfWhatSocietyShouldBe !== undefined; } catch { return false; } };
const dull = Object.entries(colorFile).filter(([id, v]) => lib.onlyNeutralColors(v) && !notIdea(id)).map(([id]) => id);
assert(!dull.length, `ideology colors are only grey, black or white (add a real color): ${dull.join(", ")}`);

// 4c. Audit files are in their one format (lib.formatAudit: answers sorted, one per line), so git history of one
// statement's answer is one line. Fix: node -e 'const lib=require("./scripts/lib"),fs=require("fs");for(const f of process.argv.slice(1))fs.writeFileSync(f,lib.formatAudit(JSON.parse(fs.readFileSync(f,"utf8"))))' <files>
{
  const fs = require("fs"), path = require("path");
  const unformatted = [lib.PROFILES_DIR, lib.PEOPLE_DIR, lib.CONTROLS_DIR].flatMap((d) => fs.readdirSync(d).filter((f) => f.endsWith(".json"))
    .map((f) => path.join(d, f)).filter((f) => { const t = fs.readFileSync(f, "utf8"); return t !== lib.formatAudit(JSON.parse(t)); }));
  assert(!unformatted.length, `audits not in lib.formatAudit's format (answers sorted, one per line): ${unformatted.slice(0, 5).map((f) => path.relative(__dirname, f)).join(", ")}${unformatted.length > 5 ? ` and ${unformatted.length - 5} more` : ""}`);
}

// 5. people.js (people and AI models) lines up with the statements.
const { PEOPLE } = require("./people.js");
for (const p of PEOPLE) assert.strictEqual(p.profile.length, QUESTIONS.length, `${p.name}: profile doesn't match the statements; rebuild people.js`);
console.log(`people.js: ${PEOPLE.length} entries (${PEOPLE.filter((p) => p.kind === "model").length} AI models).`);

// The home page's examples (scripts/examples.js) each have a different historical person as the closest match.
{
  const { EXAMPLES } = require("./people.js"), { SHARE_SLOTS } = require("./data.js"), { decodeShare, matchPeople } = require("./pca.js");
  const ids = QUESTIONS.map((q) => q.id), past = PEOPLE.filter((p) => !p.living);
  const leaders = EXAMPLES.map(([code]) => matchPeople(shipped, decodeShare(code, ids, SHARE_SLOTS), past)[0].id);
  assert(leaders.length >= past.length / 2, `only ${leaders.length} home page examples for ${past.length} historical people`);
  assert.strictEqual(new Set(leaders).size, leaders.length, "two home page examples have the same closest person");
}
// 6. Share links: every statement has a slot, and links decode after statements are added.
{
  const { encodeShare, decodeShare } = require("./pca.js");
  const { SHARE_SLOTS } = require("./data.js");
  const fileSlots = lib.readJson(require("path").join(__dirname, "audits", "share-slots.json")).slots;
  assert.deepStrictEqual(SHARE_SLOTS, fileSlots, "data.js share slots differ from audits/share-slots.json; run a full build");
  const named = fileSlots.filter((id) => id !== null); // a retired statement's slot is null (scripts/drop-answers.js)
  assert.strictEqual(new Set(named).size, named.length, "audits/share-slots.json has a duplicate");
  const ids = QUESTIONS.map((q) => q.id);
  const noSlot = ids.filter((id) => !fileSlots.includes(id));
  assert(!noSlot.length, `statements without a share slot (run a full build): ${noSlot.join(", ")}`);
  const given = ids.map((_, j) => (j % 7 === 3 ? null : (j % 5) - 2));
  assert.deepStrictEqual(decodeShare(encodeShare(given, ids, fileSlots), ids, fileSlots), given, "share link round-trip");
  // A link made before the newest statement was added still decodes, with that one unanswered.
  const newest = ids.indexOf(fileSlots[fileSlots.length - 1]);
  const before = ids.filter((_, j) => j !== newest);
  const old = encodeShare(given.filter((_, j) => j !== newest), before, fileSlots.slice(0, -1));
  assert.deepStrictEqual(decodeShare(old, ids, fileSlots), given.map((a, j) => (j === newest ? null : a)), "older share link");
  // "2." links from before v1.0: one character per v1.0 statement.
  const v2 = "2." + fileSlots.slice(0, 490).map((_, k) => (k === 0 ? "4" : "-")).join("");
  assert.strictEqual(decodeShare(v2, ids, fileSlots)[ids.indexOf(fileSlots[0])], 2, "v2 share link");
  assert.strictEqual(decodeShare("2.4", ids, fileSlots), null, "a short v2 link is rejected");
  // "3." links (one character per slot) still open, and give the same answers as the "4." link made from them.
  const v3 = "3." + fileSlots.map((id) => { const a = given[ids.indexOf(id)]; return a == null ? "-" : "01234"[a + 2]; }).join("").replace(/-+$/, "");
  assert.deepStrictEqual(decodeShare(v3, ids, fileSlots), given, "v3 share link");
  assert.deepStrictEqual(decodeShare(encodeShare(decodeShare(v3, ids, fileSlots), ids, fileSlots), ids, fileSlots), given, "v3 -> v4 round-trip");
  // "4." links are gap-packed: a sparse result is short, long skips are exact, nothing answered is "4.".
  const sparse = ids.map(() => null);
  // Slots of demoted statements stay in share-slots.json (append-only) but have no question: pick the nearest active
  // slot at or before each position, so a demotion (e.g. of the newest statement) doesn't break the test.
  const activeAt = (k) => { while (k > 0 && !ids.includes(fileSlots[k])) k--; return k; };
  for (const [k, a] of [[0, -2], [11, 2], [12, 0], [200, 1], [fileSlots.length - 1, -1]]) sparse[ids.indexOf(fileSlots[activeAt(k)])] = a;
  const s4 = encodeShare(sparse, ids, fileSlots);
  // Short = one character per answer plus the skips: a gap of g slots needs at most floor(g / 96) + 3 skip
  // characters (skips of 96, 48, 24, 12). The gap to the last slot grows as slots are appended, so no fixed length.
  const answered = fileSlots.map((id, k) => (sparse[ids.indexOf(id)] != null ? k : -1)).filter((k) => k >= 0);
  const maxLength = 2 + answered.reduce((n, k, j) => n + 1 + Math.floor((k - (j ? answered[j - 1] + 1 : 0)) / 96) + 3, 0);
  assert(/^4\.[A-Za-z0-9_-]+$/.test(s4) && s4.length <= maxLength, `sparse v4 link is short and URL-safe: ${s4} (at most ${maxLength})`);
  assert.deepStrictEqual(decodeShare(s4, ids, fileSlots), sparse, "sparse v4 round-trip (gaps of 0, 10, 0, 187, and to the last slot)");
  assert.strictEqual(encodeShare(ids.map(() => null), ids, fileSlots), "4.", "an empty result");
  assert(encodeShare(given, ids, fileSlots).length <= fileSlots.length + 2, "a v4 link is never longer than one character per slot");
  // 2026-12-11: was the fixed "4.______A" (answer at slot 576), which became valid once a promotion appended slots
  // past 576 (lane 1's signal step failed on it); skip past however many slots there are now.
  assert.strictEqual(decodeShare(`4.${"_".repeat(Math.ceil(fileSlots.length / 96))}A`, ids, fileSlots), null, "a v4 link past the last slot is rejected");
  assert.strictEqual(decodeShare("4.a=b", ids, fileSlots), null, "a v4 link with other characters is rejected");
}

// 6b. Search aliases (build.js searchNames): each other name finds exactly one shown ideology, and is never
// another ideology's own name, so typing it can't send someone to the wrong entry.
{
  const fold = (x) => String(x).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const names = new Set(IDEOLOGIES.map((i) => fold(i.name))), seen = new Map();
  for (const i of IDEOLOGIES) for (const al of i.aliases || []) {
    assert(!names.has(fold(al)), `alias "${al}" of ${i.id} is another ideology's name`);
    assert(!seen.has(fold(al)), `alias "${al}" belongs to both ${seen.get(fold(al))} and ${i.id}`);
    seen.set(fold(al), i.id);
  }
}

// 6b2. People's other names (build.js peopleAliases): each finds exactly one shown person, and is never another
// person's or an ideology's name or other name.
{
  const fold = (x) => String(x).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const taken = new Map();
  for (const x of [...PEOPLE, ...IDEOLOGIES]) taken.set(fold(x.name), (taken.get(fold(x.name)) || 0) + 1);
  for (const i of IDEOLOGIES) for (const al of i.aliases || []) taken.set(fold(al), (taken.get(fold(al)) || 0) + 1);
  for (const p of PEOPLE) for (const al of p.aliases || []) {
    assert(!taken.has(fold(al)), `other name "${al}" of ${p.id} is also another entry's name or other name`);
    taken.set(fold(al), 1);
  }
}

// 6c. People thumbnails: every shown person has had their photo looked up (scripts/images.js). A lookup that found
// no free photo stores "image": null; no "image" field at all means the lookup never ran since they were added.
{
  const people = lib.readJson(require("path").join(__dirname, "audits", "people-catalog.json")).people;
  const byId = new Map(people.map((p) => [p.id, p]));
  const never = PEOPLE.filter((p) => p.kind !== "model" && byId.has(p.id) && byId.get(p.id).wikipedia && !("image" in byId.get(p.id))).map((p) => p.id);
  assert(!never.length, `shown people whose photo was never looked up (run node scripts/images.js, then a people build): ${never.join(", ")}`);
}

// 6d. Thumbnails are served from the site (img/), never hotlinked: a visit contacts no third party (Brandon,
// 2026-11-08, Privacy Badger). Every shipped image is a local file, and every shown entry whose catalog has an
// image ships it (a missing file means scripts/images.js hasn't run since the entry was added).
{
  const fs = require("fs"), path = require("path"), lib = require("./scripts/lib");
  const shown = [["people", PEOPLE.filter((p) => p.kind !== "model"), lib.peopleCatalog()], ["ideologies", IDEOLOGIES, lib.catalog()]];
  for (const [kind, list, cat] of shown) {
    const byId = new Map(cat.map((e) => [e.id, e]));
    const remote = list.filter((x) => x.image && !/^img\/[a-z]+\/[^/]+\.webp$/.test(x.image.url)).map((x) => x.id);
    assert(!remote.length, `${kind} with an image not served from img/: ${remote.join(", ")}`);
    const absent = list.filter((x) => x.image && !fs.existsSync(path.join(__dirname, x.image.url))).map((x) => x.id);
    assert(!absent.length, `${kind} whose image file is missing: ${absent.join(", ")}`);
    const notSaved = list.filter((x) => !x.image && byId.get(x.id)?.image?.url).map((x) => x.id);
    assert(!notSaved.length, `${kind} shown without their image (run node scripts/images.js, then build): ${notSaved.join(", ")}`);
  }
}

// Report what the data found.
let cum = 0;
console.log(`${model.components.length} axes carry variance; ${MEANINGFUL_LINES ?? meaningfulAxes(model, IDEOLOGIES)} beat shuffled noise (parallel analysis).\n`);
model.components.slice(0, 6).forEach((c, i) => {
  cum += c.share;
  const ax = describeAxis(model, i, QUESTIONS, 2);
  console.log(`Axis ${i + 1}: ${(c.share * 100).toFixed(1)}% (cum ${(cum * 100).toFixed(1)}%)  ${ax.lowEnd.join(", ")}  <->  ${ax.highEnd.join(", ")}`);
  console.log(`   + ${ax.positive.map((p) => p.text).join(" / ")}`);
  console.log(`   - ${ax.negative.map((p) => p.text).join(" / ")}`);
});
// Audit rules: every rule validate.js and coatrack-check.js enforce has a fixture test (tests/; ~2 s, so it runs in
// --people mode too). Each runs in its own process: validate.js reads --people from the command line.
for (const t of ["validate-rules.test.js", "validate-ideology-rules.test.js", "evidence-quotes.test.js", "set-answers.test.js"]) {
  console.log(require("child_process").execFileSync("node", [require("path").join(__dirname, "tests", t)], { encoding: "utf8" }).trim());
}
// A lane's pick (next.js) takes under a second of CPU: it orders the catalog by views. It took 15 minutes when it validated
// every existing audit and matched the Gutenberg catalog on each pick, and 50 lanes all drew the same subject
// (2026-12-05). CPU time (user + system, with pending.js, which next.js runs and waits for), not wall time: wall time
// swings with how many lanes are running, so a pick growing slower would hide in it. The first run may fill the
// Gutenberg count cache for people (prefetch-books.js; new texts clear it) and next.js's audit summary cache: it gets
// 5 s, the second run 1 s. Each is killed after 10 s of wall time.
for (const kind of ["--ideologies", "--people"]) {
  const run = () => {
    const r = require("child_process").spawnSync("bash", ["-c", 'node "$0" "$1" --lane >/dev/null || exit 1; times', require("path").join(__dirname, "scripts", "next.js"), kind],
      { encoding: "utf8", timeout: 10000, killSignal: "SIGKILL" });
    assert(!r.error && r.status === 0, `next.js ${kind} --lane failed or ran past 10 s: ${r.error ? r.error.message : r.stderr}`);
    const secs = r.stdout.trim().split("\n").pop().match(/(\d+)m([\d.]+)s/g).map((t) => { const [, m, sec] = t.match(/(\d+)m([\d.]+)s/); return 60 * m + +sec; });
    return Math.round(1000 * (secs[0] + secs[1]));
  };
  const cold = run();
  assert(cold < 5000, `next.js ${kind} --lane took ${cold} ms of CPU on its first run (caches filling); the limit is 5 s`);
  const ms = run();
  assert(ms < 1000, `next.js ${kind} --lane took ${ms} ms of CPU; a pick should take under a second`);
}
// Every wording mark carries the reason statements-check.js and review briefs print (Brandon, 2026-11-11).
{
  const { WORDING, WORDING_REASONS } = require("./scripts/lib");
  for (const w of [...WORDING.errors, ...WORDING.warnings, ";", "more", "less", "fewer", "second sentence"]) assert.ok(WORDING_REASONS[w], `wording mark "${w}" has no reason in WORDING_REASONS (scripts/lib.js)`);
}
// What reaches an audit session's sandbox never says "ideology" in any form (Brandon, 2026-12-09: the word confuses
// the models, which judged entries by the label instead of the definition, "a set of political ideas of what society
// should be"; scripts/ideology-precheck.js already keeps it out of the pre-check). Checked: the driver's messages
// (lane.js --messages), the system prompt, each lane's docs (their names and text) and tool list (audit-tools.js
// --sandbox), and what the hooks a Claude session's tools pass through can print (their code, less comments and regex literals). Not checked: the subject's own names, source texts,
// statement texts (one-party-rule's "the right ideology" uses the everyday sense; the leak was the project's own
// meaning of the word, not the word in a position, Brandon, 2026-12-09) and the repo's and cache's paths (~/.cache/political-ideology-atlas/, its ideology-books corpus).
{
  const path = require("path"), { execFileSync } = require("child_process"), lib = require("./scripts/lib");
  const WORD = /ideolog/i, PATHS = /[~\w./-]*political[-_]ideology[-_](atlas|test)[\w./-]*|\bideology-books\b/g;
  const person = lib.peopleCatalog()[0].id, idea = "leninism";
  const names = [idea, ...lib.wikipediaOtherNames(idea), ...require("./scripts/coatrack-check").countedTranslations(idea), (lib.catalog().find((e) => e.id === idea) || {}).name].filter(Boolean).sort((a, b) => b.length - a.length);
  const hits = [];
  const scan = (where, text) => {
    let t = text.replace(PATHS, "");
    for (const n of names) t = t.split(n).join("");
    t.split("\n").forEach((l, i) => { if (WORD.test(l)) hits.push(`${where}:${i + 1}: ${l.trim().slice(0, 140)}`); });
  };
  const run = (args, env) => execFileSync("node", args, { cwd: __dirname, encoding: "utf8", env: { ...process.env, ...env }, maxBuffer: 1 << 26 });
  for (const [kind, id] of [["ideologies", idea], ["people", person]]) for (const engine of ["claude", "codex"])
    scan(`lane.js --messages (${engine} ${kind})`, run(["scripts/lane.js", "--engine", engine, "--kind", kind, "--lane", "sandbox-test", "--messages", id]));
  const docs = new Set();
  for (const [id, env] of [[idea, {}], [person, { AUDIT_PEOPLE: "1" }], [idea, { AUDIT_MODE: "check" }], [person, { AUDIT_PEOPLE: "1", AUDIT_MODE: "check" }]]) {
    const box = JSON.parse(run(["scripts/audit-tools.js", "--sandbox"], { AUDIT_ID: id, AUDIT_DRAFT: `scratchpad/sandbox-test/${id}.json`, AUDIT_PEOPLE: "", AUDIT_MODE: "", ...env }));
    for (const t of box.tools) scan(`tool ${t.name}${env.AUDIT_MODE ? " (check)" : ""}`, `${t.name}\n${t.description}\n${JSON.stringify(t.inputSchema)}`);
    for (const d of box.docs) docs.add(d);
  }
  for (const d of docs) { scan("doc name", d); scan(`audits/${d}`, fs.readFileSync(path.join(__dirname, "audits", d), "utf8")); }
  for (const f of fs.readdirSync(path.join(__dirname, ".claude", "hooks")).filter((f) => f.endsWith(".js")))
    scan(`.claude/hooks/${f}`, fs.readFileSync(path.join(__dirname, ".claude", "hooks", f), "utf8").split("\n").map((l) => (/^\s*\/\//.test(l) ? "" : l.replace(/(?<=[=(,:|]\s*)\/(?:\\.|\[[^\]\n]*\]|[^/\n\\[])+\/[a-z]*/g, ""))).join("\n"));
  assert(!hits.length, `what reaches an audit session says "ideology" (${hits.length}); say what it means, "a set of ideas", "the subject":\n${hits.join("\n")}`);
}
// Agent prompts state only the behavior wanted: a sentence excusing a failed check, saying what no later step will do,
// or forbidding a shortcut past a check plants that idea and agents follow it (Brandon, 2026-11-19: lanes read "failing the uncertainty rule is an
// acceptable outcome" and stopped researching).
{
  const path = require("path");
  const files = [...fs.readdirSync(path.join(__dirname, "audits")).filter((f) => /^(PROMPT.*|AUDIT_RULES)\.md$/.test(f)).map((f) => path.join("audits", f)),
    "scripts/lane.js"];
  const EXCUSES = [/(fail\w*|failing) (the |it )?(uncertainty|validat)[^.]{0,40}(acceptable|correct|honest|fine|expected|ok\b)/i,
    /(acceptable|correct|honest) (outcome|result)/i, /except (for )?the uncertainty/i, /uncertainty rule aside/i,
    /no later (pass|step|run)[^.]{0,20}(fill|cover|fix)/i, /later pass(es)? (will )?(fill|cover)/i, /stop early/i, /search is wasted/i,
    // a prohibition of a shortcut to passing a check names the shortcut: state what the answer or list follows instead
    /\bpad(ding|ded)?\b/i, /(raise|strengthen|add|inflate)[^.]{0,40} to pass\b/i, /(slip|get|sneak) past/i, /avoid a hard call/i];
  const hits = [];
  for (const f of files) fs.readFileSync(path.join(__dirname, f), "utf8").split("\n").forEach((line, i) => {
    for (const re of EXCUSES) if (re.test(line)) hits.push(`${f}:${i + 1}: ${line.trim().slice(0, 100)}`);
  });
  assert(!hits.length, `agent prompts excuse or name a shortcut past a check, or say what no later step does; state only the behavior wanted:\n${hits.join("\n")}`);
}

console.log("\nAll checks passed.");
