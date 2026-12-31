// Compiles statements.json and the audits into data.js, which the site loads.
//   node scripts/build.js            uses every audit that answers all active statements
//   node scripts/build.js --status   only reports which ideologies are audited, incomplete or missing
//   node scripts/build.js --people   only rewrites people.js against the model in data.js (seconds);
//                                    people never feed back into the ideologies, so nothing else changes
//   node scripts/build.js --resort-lines
//                                    puts the dividing lines back in order of size, once; later builds
//                                    keep that order (see keepLineOrder)
// Candidate statements (status "candidate") are left out of the test until promoted.
const FLAGS = ["--status", "--people", "--resort-lines"];
const unknownFlags = process.argv.slice(2).filter((a) => !FLAGS.includes(a));
if (unknownFlags.length) {
  console.error(`build.js: unknown argument(s) ${unknownFlags.join(" ")}; it takes ${FLAGS.join(", ")} (see the top of scripts/build.js)`);
  process.exit(1);
}
const fs = require("fs");
const path = require("path");
const { ROOT, readJson, activeStatements, unanswered, TEXTS, catalog, profilePath,
  peopleCatalog, personPath, personUncertainty, ideologyUncertainty, ideologyProfile, judgeParts, judgeFrom } = require("./lib");
const { buildModel, modelFromParts, meaningfulAxes, placementContext, answeredNoise, answeredStrengths, matchLines, distanceSpread, varimax, matchPeople, fitScale, distance, locate, lineBars, answeredIndexes, STABLE_LINES, distinctiveness, statementsToDone, quizOrder } = require("../pca.js");

// Summaries and roles are spelled in the English variety the entry's Wikipedia article declares (Brandon,
// 2026-11-06; scripts/english-variety.js, scripts/spelling.js); undeclared ones stay as written.
const VARIETY_FILE = path.join(ROOT, "audits", "english-variety.json");
const variety = fs.existsSync(VARIETY_FILE) ? readJson(VARIETY_FILE).entries : {};
const { fit, nameLines, endOrder } = require("./line-names");
const spelled = (id, text) => require("./spelling").spell(text, variety[id]);
const COLORS_FILE = path.join(ROOT, "audits", "ideology-colors.json");
const traditionalColors = fs.existsSync(COLORS_FILE) ? readJson(COLORS_FILE) : {};
const ICONS_FILE = path.join(ROOT, "audits", "ideology-icons.json");
const flagFor = (id) => {
  const c = traditionalColors[id];
  return c && c.colors && c.colors.length ? { colors: c.colors, note: c.note || "" } : null;
};
const statements = activeStatements();
// Thumbnails the site serves itself (img/): download any an audited entry still lacks before shipping images.
// A failure only warns; test.js then names who is shown without their image.
if (!process.argv.includes("--status")) {
  try { process.stdout.write(require("child_process").execFileSync(process.execPath, [path.join(__dirname, "images.js"), "--thumbs"], { encoding: "utf8" })); }
  catch (err) { console.warn(`Thumbnail download failed: ${err.message.split("\n")[0]}`); }
}
// Rounding for what data.js and people.js ship (defined first: the --people path uses them too).
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const r4 = (x) => Math.round(x * 1e4) / 1e4;
// A list of answers' bars as shipped (lineBars in pca.js): rounded, null for a line its answers don't
// reach (JSON has no Infinity; lineSpread reads null as infinite).
const barsOf = (ctx, profile) => lineBars(ctx, answeredIndexes(profile)).map((b) => (isFinite(b) ? r4(b) : null));
let included, stale, missing, notPlaced, notIdeas, awaiting, duplicates, notNotable;
const awaitingReaudit = require("./lib").awaitingReaudit();

if (process.argv.includes("--people")) {
  const { QUESTIONS } = require(path.join(ROOT, "data.js"));
  if (QUESTIONS.map((q) => q.id).join() !== statements.map((s) => s.id).join()) {
    console.error("The statements changed since data.js was built: run a full build.");
    process.exit(1);
  }
  const shipped = require(path.join(ROOT, "data.js"));
  writePeople(modelFromParts(shipped.IDEOLOGIES, shipped.MODEL, shipped.PLACEMENT), shipped.QUIZ_ORDER, shipped.SHARE_SLOTS);
  process.exit(0);
}

// `judge`: the uncertainty judge (pca.js); without one, every complete audit is included.
function classify(judge = null) {
  included = [];
  stale = [];
  duplicates = [];
  notNotable = [];
  missing = [];
  notPlaced = [];
  notIdeas = [];
  awaiting = [];
  for (const entry of catalog()) {
    if (require("./lib").duplicateOf(entry.id)) { duplicates.push(entry.id); continue; } // another entry owns its article
    if (!require("./lib").notable(entry.id)) { notNotable.push(entry.id); continue; } // no Wikipedia article of its own
    if (require("./lib").notIdeasByTitle(entry)) { notIdeas.push(entry.id); continue; } // one person's views (PERSON) or a history (EVENT), by title
    const p = profilePath(entry.id);
    if (!fs.existsSync(p)) { missing.push(entry.id); continue; }
    const a = readJson(p);
    if (a.notIdeasOfWhatSocietyShouldBe) { notIdeas.push(entry.id); continue; } // the audit's first check said so
    // An active statement promoted after the audit was written counts as null until its next pass.
    if (unanswered(a.answers, statements).length) stale.push(entry.id);
    // Stated positions on only some of the dividing lines: opinions, not a full ideology (the
    // uncertainty rule, pca.js). Left out of the results; it still shapes the lines (see below).
    if (judge && !ideologyUncertainty(a, judge).placed) { notPlaced.push(entry.id); continue; }
    if (judge && awaitingReaudit.has(entry.id)) { awaiting.push(entry.id); continue; }
    included.push({
      id: entry.id,
      name: entry.name,
      summary: spelled(entry.id, a.summary),
      audited: true,
      // Traditional colors (flag, party or symbol), when the ideology has a documented tradition.
      flag: flagFor(entry.id),
      // The Wikipedia article's freely licensed lead image, with its credit, served from img/ (scripts/images.js).
      image: require("./lib").shippedImage("ideologies", entry),
      wikipedia: "wikipedia" in a ? a.wikipedia : entry.wikipediaMatch === "exact" ? entry.wikipedia : null,
      furtherReading: a.furtherReading || [],
      // Its key figure and key works (audits/PROMPT_IDEAS.md). A work links to the copy the audit opened, else its own
      // Wikipedia article, else its author's (Brandon, 2026-11-24: a bare title didn't say what the work was).
      keyFigures: (a.keyFigures || []).map((f) => ({ name: [f.first, f.last].filter(Boolean).join(" "), role: f.role, wikipedia: f.wikipedia })),
      keyWorks: (a.keyWorks || []).map((w) => {
        const s = (a.sources || []).find((x) => x.id === w.work);
        return { title: w.title, author: w.author || (s ? s.author : undefined), url: s ? s.url : w.wikipedia || undefined,
          authorWikipedia: s || w.wikipedia ? undefined : w.authorWikipedia || undefined };
      }),
      aliases: searchNames(entry, a),
      profile: ideologyProfile(a, statements),
    });
  }
}

// One model of the landscape: the dividing lines come from every complete ideology audit, including
// ones that fail the uncertainty rule (a thin record still belongs to the landscape; it just isn't
// shown). Everything uses it: the real-line count, the
// uncertainty of ideologies and people, and placing takers, people and the shown ideologies. Judging
// against the shown set instead made the set depend on itself (each build shifted it).
classify();
// Two entries with the same name (Traditionalism: the Perennialist school and the Spanish doctrine) are told apart
// by their Wikipedia article's qualifier: "Traditionalism (perennialism)", "Traditionalism (Spain)" (Brandon,
// 2026-11-06). Applied to ideologies here and to people below; the ids don't change.
function disambiguate(list) {
  const byName = new Map();
  for (const x of list) byName.set(x.name.toLowerCase(), [...(byName.get(x.name.toLowerCase()) || []), x]);
  for (const group of byName.values()) {
    if (group.length < 2) continue;
    for (const x of group) {
      const q = decodeURIComponent(String(x.wikipedia || "").replace(/^.*\/wiki\//, "")).replace(/_/g, " ").match(/\(([^)]+)\)\s*$/);
      if (q && !x.name.includes("(")) x.name = `${x.name} (${q[1]})`;
    }
  }
}
const complete = included;
// How many lines are real: counted on the bare model (parallel analysis, too slow for a visitor's
// browser) and kept in audits/lines.json under a hash of pca.js and the answers, so a build reuses it
// until one of those changes (test.js fails if it is stale).
const LINES_FILE = path.join(ROOT, "audits", "lines.json");
const linesKey = require("./lib").linesKey(complete);
const cachedLines = fs.existsSync(LINES_FILE) ? readJson(LINES_FILE) : null;
let meaningful = cachedLines && cachedLines.key === linesKey ? cachedLines.realLines : null;
if (meaningful == null) {
  console.log("Counting the real dividing lines (their inputs changed)...");
  meaningful = complete.length >= 3 ? meaningfulAxes(buildModel(complete, { skipExtras: true }), complete) : 0;
}
// Bare: nothing is placed on it here (onLandscape places the shown ones, with the measurements below).
const landscape = complete.length >= 3 ? Object.assign(buildModel(complete, { skipExtras: true }), { realLines: meaningful }) : null;
// The leftover noise per answer, measured on ideologies left out of the lines (answeredNoise: the lines fitted
// ten times over), kept beside the count under the same key.
let measuredNoise = cachedLines && cachedLines.key === linesKey ? cachedLines.noise : null;
if (landscape && measuredNoise == null) {
  console.log("Measuring the answers' noise on ideologies left out of the lines (their inputs changed)...");
  measuredNoise = answeredNoise(landscape, Math.max(2, Math.min(matchLines(landscape), landscape.components.length)));
}
// How strongly each statement's answers really move along the lines (answeredStrengths), kept the same way.
let strengths = cachedLines && cachedLines.key === linesKey ? cachedLines.strengths : null;
if (landscape && strengths == null) {
  console.log("Measuring each statement's strength on the answers given (their inputs changed)...");
  strengths = answeredStrengths(landscape, Math.max(2, Math.min(matchLines(landscape), landscape.components.length))).map((x) => Math.round(x * 1e6) / 1e6);
}
if (!cachedLines || cachedLines.key !== linesKey || cachedLines.noise !== measuredNoise || cachedLines.strengths !== strengths)
  fs.writeFileSync(LINES_FILE, JSON.stringify({ note: "Generated by scripts/build.js: how many dividing lines beat shuffled noise (meaningfulAxes in pca.js) for every complete ideology audit, and the answers' noise measured on ideologies left out of the lines (answeredNoise), and how strongly each statement's answers move along the lines (answeredStrengths, in the statements' order), recomputed only when the key changes; test.js checks them.", key: linesKey, realLines: meaningful, noise: measuredNoise, strengths }, null, 1) + "\n");
// The page needs only the leading components: the real lines (matchLines in pca.js, which partial
// answer sets are also fitted on) and the shown ones, if fewer lines are real than are shown.
const SHIPPED_COMPONENTS = Math.max(STABLE_LINES, meaningful);
// Every line that beats noise is rotated so each is one cluster of statements (rotating only the
// shown ones blends the clusters left out into them); the shown lines (as app.js counts them) are named
// from audits/line-labels.json the way factors are named: by the statements that load most. A name holds
// only while its anchor statements are still among that end's strongest; otherwise the build warns and
// the page names the line's ends by ideologies, as before.
const SHOWN = Math.min(STABLE_LINES, Math.max(2, meaningful));
const ROTATED = Math.max(SHOWN, meaningful);
const rotatedLines = landscape ? keepLineOrder(varimax(landscape, ROTATED), ROTATED) : [];
const lines = rotatedLines.slice(0, SHIPPED_COMPONENTS);
// The rotation sorts lines by variance, and mid-sized lines are close: one re-audit can swap their
// order, or move a line out of the shown ones, while the space they span stays the same. So each line
// keeps the slot of the previous build's line it matches best (the data.js being replaced); lines
// with no counterpart take the slots left, biggest first. A line that matches only loosely is reported.
// --resort-lines skips this once, so the order is by size again (Brandon re-sorted them on 2026-10-31).
function keepLineOrder(rotated, k) {
  const file = path.join(ROOT, "data.js");
  if (!fs.existsSync(file) || process.argv.includes("--resort-lines")) return rotated;
  const prev = require(file);
  if (!prev.MODEL || !prev.QUESTIONS) return rotated;
  const at = Object.fromEntries(prev.QUESTIONS.map((q, j) => [q.id, j]));
  const old = prev.MODEL.components.slice(0, Math.min(k, prev.MODEL.realLines || k))
    .map((c) => statements.map((s) => (at[s.id] === undefined ? 0 : c.vector[at[s.id]])));
  const cos = (a, b) => a.reduce((s, x, j) => s + x * b[j], 0) / Math.sqrt(a.reduce((s, x) => s + x * x, 0) * b.reduce((s, x) => s + x * x, 0));
  const pairs = [];
  rotated.slice(0, k).forEach((c, i) => old.forEach((o, slot) => pairs.push({ i, slot, c: cos(c.vector, o) })));
  pairs.sort((x, y) => Math.abs(y.c) - Math.abs(x.c));
  const bySlot = new Map(), taken = new Set();
  // A named slot first keeps the line that still holds its anchors (the same test that names it below), so a
  // small line that happens to resemble a changed one can't take the slot of a named line that still exists
  // (Brandon, 2026-11-12: Centralism/Decentralism slipped to slot 12 behind the smallest line).
  const sets = readJson(path.join(ROOT, "audits", "line-labels.json")).lines;
  const qi = Object.fromEntries(statements.map((s, j) => [s.id, j]));
  // Only the drawn slots: the smaller lines' names (the `smaller` bank) don't decide which lines are drawn.
  const drawnLabels = (prev.MODEL.labels || []).slice(0, SHOWN);
  drawnLabels.forEach((lab, slot) => {
    if (!lab || slot >= old.length) return;
    const set = sets.find((s) => s.ends.some((e) => e.name === lab.low) && s.ends.some((e) => e.name === lab.high));
    if (!set) return;
    for (let i = 0; i < k; i++) {
      if (taken.has(i)) continue;
      if (fit(rotated[i].vector, set, qi)) {
        const c = pairs.find((p) => p.i === i && p.slot === slot).c;
        bySlot.set(slot, { i, slot, c }); taken.add(i); break;
      }
    }
  });
  // A shown slot whose line has no name takes a line that holds a name no slot holds, biggest first, so a
  // stable named line isn't left among the smaller lines while an unnamed one is drawn (Brandon, 2026-11-30:
  // Globalism / Nationalism sat unnamed at line 9 by size while slot 8 held a line that failed the resampling test).
  const placed = new Set(drawnLabels.filter(Boolean).map((lab) => `${lab.low}|${lab.high}`));
  const unused = sets.filter((s) => !placed.has(`${s.ends[0].name}|${s.ends[1].name}`) && !placed.has(`${s.ends[1].name}|${s.ends[0].name}`));
  for (let slot = 0; slot < Math.min(SHOWN, old.length) && unused.length; slot++) {
    if (bySlot.has(slot)) continue;
    for (let i = 0; i < k && !bySlot.has(slot); i++) {
      if (taken.has(i)) continue;
      const n = unused.findIndex((set) => fit(rotated[i].vector, set, qi));
      if (n < 0) continue;
      unused.splice(n, 1);
      bySlot.set(slot, pairs.find((p) => p.i === i && p.slot === slot)); taken.add(i);
    }
  }
  for (const p of pairs) if (!bySlot.has(p.slot) && !taken.has(p.i)) { bySlot.set(p.slot, p); taken.add(p.i); }
  const free = rotated.slice(0, k).map((_, i) => i).filter((i) => !taken.has(i));
  const order = [];
  for (let slot = 0; slot < k; slot++) {
    const p = bySlot.get(slot);
    if (p) {
      if (Math.abs(p.c) < 0.95) console.log(`Line ${slot + 1} changed since the last build (similarity ${Math.abs(p.c).toFixed(2)}); check its name.`);
      order.push(p.c < 0 ? { ...rotated[p.i], vector: rotated[p.i].vector.map((x) => -x) } : rotated[p.i]);
    } else order.push(rotated[free.shift()]);
  }
  // Only the named lines need stable slots; the lines after them look their names up in the bank, so they're kept in order of
  // size (Brandon, 2026-11-14: the About page's bar chart had lines 9 and up out of order).
  return [...order.slice(0, SHOWN), ...order.slice(SHOWN).sort((a, b) => b.share - a.share), ...rotated.slice(k)];
}
// The drawn lines take names from the file's `lines`; the smaller ones (up to the real lines) look themselves up
// in any drawn name set left unused, then in the `smaller` bank, since they change from build to build
// (scripts/line-names.js).
const labelFile = readJson(path.join(ROOT, "audits", "line-labels.json"));
const qIndex = Object.fromEntries(statements.map((s, j) => [s.id, j]));
const used = new Set();
const vectors = lines.map((c) => c.vector);
const named = [
  ...nameLines(vectors, labelFile.lines, qIndex, 0, SHOWN, used, (k) => `lines ${k}`),
  ...nameLines(vectors, [...labelFile.lines, ...(labelFile.smaller || [])], qIndex, SHOWN, Math.min(lines.length, meaningful), used,
    (k) => (k < labelFile.lines.length ? `lines ${k}` : `smaller ${k - labelFile.lines.length}`), true),
];
const labels = named.map((n, i) => {
  if (n && n.flip) lines[i].vector = lines[i].vector.map((x) => -x);
  if (!n && i < SHOWN) {
    const order = endOrder(lines[i].vector);
    const top = (ids) => ids.slice(0, 3).map((j) => statements[j].id).join(", ");
    console.warn(`Line ${i + 1} matches no name in audits/line-labels.json (strongest statements: ${top(order)} | ${top(order.slice().reverse())}); its ends are named by ideologies.`);
  }
  return n && { low: n.low, high: n.high };
});
const unnamedSmaller = labels.map((n, i) => (n || i < SHOWN ? 0 : i + 1)).filter(Boolean);
if (unnamedSmaller.length) console.log(`Smaller line${unnamedSmaller.length > 1 ? "s" : ""} ${unnamedSmaller.join(", ")} fit no name in the bank: node scripts/line-names-check.js lists their statements.`);
// Every unnamed line, drawn or smaller, is listed in scratchpad/lane-out/unnamed-lines.tsv for the lanes' build
// to name (scripts/name-lines.js; AGENTS.md "After each run"); the file goes away once every line has a name
// (Brandon, 2026-12-19: check that every line is named).
{
  const file = path.join(ROOT, "scratchpad", "lane-out", "unnamed-lines.tsv");
  const rows = labels.map((n, i) => (n ? null : i)).filter((i) => i != null).map((i) => {
    const order = endOrder(lines[i].vector);
    const ids = (js) => js.slice(0, 3).map((j) => statements[j].id).join(", ");
    return `${i + 1}\t${(lines[i].share * 100).toFixed(1)}%\t${ids(order)}\t${ids(order.slice().reverse())}`;
  });
  if (rows.length) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, `# line\tshare\tlow end (strongest)\thigh end (strongest); written ${new Date().toISOString().slice(0, 10)} by scripts/build.js\n${rows.join("\n")}\n`);
  } else fs.rmSync(file, { force: true });
}
// Any set of ideologies placed on the rotated lines, as the page does (modelFromParts), with the
// shipped placement context (below), which every distance measures with.
const onLandscape = (ideos) => modelFromParts(ideos, { mean: landscape.mean, components: rotatedLines, kept: landscape.kept, realLines: meaningful }, shippedPlacement);
// The one placement context (lines and noise), judged on the rotated lines matching uses: it judges
// the uncertainty of ideologies and people (scripts/lib.js) and
// tells a taker how far they're placed, and data.js ships it as PLACEMENT.
const shippedPlacement = landscape && judgeParts(placementContext(landscape, { rotated: rotatedLines, noise: measuredNoise, strengths }));
const judge = shippedPlacement && judgeFrom(shippedPlacement, statements.map((s) => s.id));
classify(judge);

// Indistinguishable: two ideologies closer on the dividing lines than a distance can be off for
// someone who answered every statement (distanceSpread) can't be told apart by any set of answers. The one with
// more Wikipedia views stays in the test; the other is listed on its page as closely related.
const merged = [];
if (included.length >= 3) {
  const resolution = distanceSpread(judge.ctx, statements.map((_, j) => j));
  const at = Object.fromEntries(onLandscape(included).ideologies.map((i) => [i.id, i]));
  const dist = (a, b) => distance(at[a], at[b]);
  const views = Object.fromEntries(catalog().map((e) => [e.id, e.views12m || 0]));
  const kept = new Set();
  for (const ideo of [...included].sort((a, b) => views[b.id] - views[a.id])) {
    const twin = included.find((k) => kept.has(k.id) && dist(k.id, ideo.id) < resolution);
    if (!twin) { kept.add(ideo.id); continue; }
    (twin.related = twin.related || []).push({ id: ideo.id, name: ideo.name, wikipedia: ideo.wikipedia });
    merged.push(`${ideo.id} (with ${twin.id})`);
  }
  included = included.filter((i) => kept.has(i.id));
}
// The shown ideologies on the landscape's lines (after indistinguishable ones are set aside).
const fullModel = included.length >= 3 ? onLandscape(included) : null;

// People: included when they pass the uncertainty rule (pca.js), as ideologies are. A statement added
// after their audit counts as "no known position" until their next completing pass answers it.
// `model`: the shipped dividing lines (modelFromParts), so people are ranked the way the page ranks them.
// `order`, `slots`: the quiz's order and the share-link slots, for the home page's examples (scripts/examples.js).
// `judge`: the uncertainty judge; by default the one data.js ships.
function writePeople(model, order, slots, judge = undefined) {
  const people = [];
  let excludedPeople = 0;
  for (const entry of peopleCatalog()) {
    const p = personPath(entry.id);
    if (!fs.existsSync(p)) continue;
    const a = readJson(p);
    const answers = statements.map((s) => a.answers[s.id] || { value: null });
    if (!personUncertainty(a.answers, judge).placed) { excludedPeople++; continue; }
    people.push({
      id: entry.id, name: entry.name, role: spelled(entry.id, a.role), summary: spelled(entry.id, a.summary), region: entry.region, born: entry.born,
      living: a.living ?? entry.living, wikipedia: a.wikipedia || entry.wikipedia, views12m: entry.views12m || 0,
      image: require("./lib").shippedImage("people", entry),
      profile: answers.map((x) => x.value), // null = no known position
    });
  }
  // AI models that took the quiz themselves (audits/PROMPT_MODEL.md) sit with the people, under the same
  // uncertainty rule. A declined statement counts as no known position.
  let models = 0, excludedModels = 0;
  for (const m of readJson(path.join(ROOT, "audits", "models-catalog.json")).models) {
    const p = path.join(ROOT, "audits", "models", `${m.id}.json`);
    if (m.hidden || !fs.existsSync(p)) continue; // hidden: kept on file, off the site

    const a = readJson(p);
    if (!personUncertainty(a.answers, judge).placed) { excludedModels++; continue; }
    models++;
    people.push({
      id: m.id, name: m.name, kind: "model", role: `AI model by ${m.provider}`, summary: m.summary, region: m.region,
      born: m.released, living: true, takenAt: m.takenAt, wikipedia: null, views12m: 0, image: m.image || null,
      profile: statements.map((s) => (a.answers[s.id] ? a.answers[s.id].value : null)),
    });
  }
  // Uniquely reachable: someone whose own answers would rank another person first (the site ranks by
  // similarity, near-ties going to the more widely read) can't be reached by any set of answers, so
  // they're listed on that person's page instead, as indistinguishable ideologies are. The more widely
  // read of two is checked first and keeps its place.
  const reachable = [], twins = [];
  for (const p of people) Object.assign(p, locate(model, p.profile)); // placed once, not again for every comparison
  for (const p of [...people].sort((x, y) => y.views12m - x.views12m)) {
    const [top] = matchPeople(model, p.profile, [...reachable, p]);
    if (!top || top.id === p.id) { reachable.push(p); continue; }
    const twin = reachable.find((r) => r.id === top.id);
    (twin.related = twin.related || []).push({ id: p.id, name: p.name });
    twins.push(`${p.id} (with ${twin.id})`);
  }
  const kept = new Set(reachable.map((p) => p.id));
  const dropped = people.filter((p) => !kept.has(p.id));
  people.splice(0, people.length, ...people.filter((p) => kept.has(p.id)));
  disambiguate(people);
  peopleAliases(people, model.ideologies);
  // Each person's place on the lines and bars on each, as ideologies ship theirs.
  for (const p of people) {
    const l = locate(model, p.profile);
    p.at = l.at.map(r6);
    p.bars = barsOf(model.placement, p.profile);
  }
  models -= dropped.filter((p) => p.kind === "model").length;
  console.log(`${people.length - models} people included, ${excludedPeople} excluded by the uncertainty rule.`);
  if (twins.length) console.log(`Not uniquely reachable, listed on the closer match's page: ${twins.join(", ")}`);
  // Photos come from the catalog and img/people/ (scripts/images.js looks up and downloads only what's missing), so
  // a person with none usually means it hasn't run since they were added, not that no free photo exists.
  const noPhoto = people.filter((p) => p.kind !== "model" && !p.image).map((p) => p.id);
  if (noPhoto.length) console.warn(`No photo stored for ${noPhoto.join(", ")}: run node scripts/images.js (some have no free photo at all).`);
  if (models || excludedModels) console.log(`${models} AI models included, ${excludedModels} excluded by the uncertainty rule.`);

  if (!process.argv.includes("--status")) {
    const { examples, without } = require("./examples").makeExamples(model, people, order, statements.map((s) => s.id), slots);
    console.log(`${examples.length} home page examples${without.length ? `; none led by ${without.join(", ")}` : ""}.`);
    fs.writeFileSync(path.join(ROOT, "people.js"), `// Generated by scripts/build.js from audits/people and audits/models. Do not edit by hand.
const PEOPLE = ${JSON.stringify(people)};

// The home page's example results (scripts/examples.js): [answers as a share link's code, statements asked].
const EXAMPLES = ${JSON.stringify(examples)};

if (typeof module !== "undefined") module.exports = { PEOPLE, EXAMPLES };
`);
    console.log("Wrote people.js");
  }
}

console.log(`${included.length} audited, ${missing.length} not yet audited (of ${catalog().length}).`);
if (stale.length) console.log(`Behind the bank (missing answers count as null until their next pass): ${stale.length}`);
if (notPlaced.length) console.log(`Excluded by the uncertainty rule (a line their answers don't reach, or too thin a record): ${notPlaced.join(", ")}`);
if (merged.length) console.log(`Indistinguishable, listed on the closer match's page: ${merged.join(", ")}`);
if (awaiting.length) console.log(`Off the site until re-audited: ${awaiting.length}`);
if (notIdeas.length) console.log(`Not ideas of what society should be (notIdeasOfWhatSocietyShouldBe): ${notIdeas.join(", ")}`);
if (duplicates.length) console.log(`Duplicates (another entry owns the Wikipedia article): ${duplicates.length}`);
if (notNotable.length) console.log(`Not notable (no Wikipedia article of its own): ${notNotable.join(", ")}`);
if (process.argv.includes("--status")) process.exit(0);
if (included.length < 3) {
  console.error("Need at least 3 audited ideologies to build; data.js left unchanged.");
  process.exit(1);
}

console.log(`${meaningful} dividing lines stand out from noise.`);

const shippedModel = {
  mean: landscape.mean.map(r6),
  kept: landscape.kept,
  components: lines.map((c) => ({ eigenvalue: r6(c.eigenvalue), share: r6(c.share), vector: c.vector.map(r6) })),
  labels,
  realLines: meaningful,
};
// Each shown ideology's place on the shipped lines (locate in pca.js) and its
// bars (lineBars: how far the place may be off, as drawn), so the page doesn't work them out for every
// ideology at load; people.js ships people's the same way.
modelFromParts(included, shippedModel, shippedPlacement).ideologies.forEach((i, k) => {
  included[k].at = i.at.map(r6);
  included[k].bars = barsOf(judge.ctx, i.profile);
});
// The similarity scale's 0% end (fitScale in pca.js): the furthest apart two clearly placed ideologies are.
shippedModel.span = r6(fitScale(modelFromParts(included, shippedModel, shippedPlacement)));
// The front page's "N statements": how many the quiz asks before Done (statementsToDone in pca.js).
const doneStatements = statementsToDone(modelFromParts(included, shippedModel, shippedPlacement));
console.log(`Statements to Done: ${doneStatements}`);
const quizOrderList = quizOrder(modelFromParts(included, shippedModel, shippedPlacement));

// "What it stands for": an ideology's strongly held stated positions (never an inference, a silence
// or a leaning), the ones furthest from the average ideology's answer first; fewer if it has fewer.
// Shipped as statement indexes so the page and the static pages show the same list.
const BELIEFS = 6;
for (const i of included) {
  const stated = require("./lib").statedPositions(readJson(profilePath(i.id)));
  i.beliefs = statements.map((s, j) => j).filter((j) => stated.has(statements[j].id) && Math.abs(i.profile[j]) === 2)
    .sort((x, y) => distinctiveness(landscape.mean, i.profile, y) - distinctiveness(landscape.mean, i.profile, x) || x - y)
    .slice(0, BELIEFS);
}

// Share links index answers by audits/share-slots.json, which only ever grows (see encodeShare in pca.js).
const SLOTS_FILE = path.join(ROOT, "audits", "share-slots.json");
const shareSlots = readJson(SLOTS_FILE);
const newSlots = statements.map((s) => s.id).filter((id) => !shareSlots.slots.includes(id));
if (newSlots.length) {
  shareSlots.slots.push(...newSlots);
  fs.writeFileSync(SLOTS_FILE, JSON.stringify(shareSlots, null, 1) + "\n");
  console.log(`Added ${newSlots.length} share-link slot(s): ${newSlots.join(", ")}`);
}

writePeople(modelFromParts(included, shippedModel, shippedPlacement), quizOrderList, shareSlots.slots, judge);

disambiguate(included);
// Search finds an ideology by its other names too (Brandon, 2026-11-07: typing "MAGA"). A name two shown
// ideologies claim, or another one's own name, finds neither through this list.
{
  const fold = (x) => String(x).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const owners = new Map();
  for (const i of included) for (const al of i.aliases) owners.set(fold(al), (owners.get(fold(al)) || 0) + 1);
  const names = new Set(included.map((i) => fold(i.name)));
  for (const i of included) i.aliases = i.aliases.filter((al) => owners.get(fold(al)) === 1 && !names.has(fold(al)));
}
// Each shown ideology's icon (scripts/icons.js): the symbol audits/ideology-icons.json names, shipped once per
// symbol in ICONS. One without an icon draws the default one (img/icons/default.svg), and the build names it.
const iconLib = require("./icons");
const iconFor = fs.existsSync(ICONS_FILE) ? readJson(ICONS_FILE).icons : {};
const noIcon = [];
for (const i of included) {
  const sym = iconFor[i.id];
  i.icon = sym && fs.existsSync(path.join(iconLib.DIR, `${sym}.svg`)) ? sym : null;
  if (!i.icon) noIcon.push(i.id);
}
const icons = {};
for (const sym of [...new Set(included.map((i) => i.icon).filter(Boolean))].sort().concat("default")) {
  const file = path.join(iconLib.DIR, `${sym}.svg`);
  icons[sym] = { box: iconLib.iconBox(file), d: iconLib.iconPaths(file) };
}
if (noIcon.length) console.warn(`${noIcon.length} shown ideolog${noIcon.length === 1 ? "y has" : "ies have"} no icon, so the default one is drawn: ${noIcon.join(", ")}. Add one: audits/ideology-icons.json, img/icons/ (scripts/icons.js).`);
const out = `// Generated by scripts/build.js from statements.json and audits/profiles. Do not edit by hand.
const MEANINGFUL_LINES = ${meaningful};
// Statements the quiz asks before Done for a taker who answers every one (statementsToDone in pca.js).
const DONE_STATEMENTS = ${doneStatements};
// The order the quiz asks every statement in for a taker who answers every one (quizOrder in pca.js):
// the home page's example takers (scripts/examples.js) answer in it.
const QUIZ_ORDER = ${JSON.stringify(quizOrderList)};
const QUESTIONS = ${JSON.stringify(statements.map((s) => ({ id: s.id, theme: s.theme, text: s.text, agree: s.agree, disagree: s.disagree, note: s.note, icon: s.icon })), null, 1)};

const SHARE_SLOTS = ${JSON.stringify(shareSlots.slots)};

const IDEOLOGIES = ${JSON.stringify(included)};

// The ideologies' icons by symbol (scripts/icons.js): each fills the square box [x, y, size] of its paths.
const ICONS = ${JSON.stringify(icons)};

// The dividing lines, computed here so the page doesn't have to (see modelFromParts in pca.js).
const MODEL = ${JSON.stringify(shippedModel)};

// How precisely a set of answers places someone (see placementFromParts in pca.js).
const PLACEMENT = ${JSON.stringify(shippedPlacement)};

if (typeof module !== "undefined") module.exports = { QUESTIONS, SHARE_SLOTS, IDEOLOGIES, ICONS, MEANINGFUL_LINES, DONE_STATEMENTS, QUIZ_ORDER, MODEL, PLACEMENT };
`;
fs.writeFileSync(path.join(ROOT, "data.js"), out);
// Record each new statement's text, so a later rewording is caught (see lib.js).
const texts = fs.existsSync(TEXTS) ? readJson(TEXTS) : {};
for (const s of require("./lib").allStatements()) if (!(s.id in texts)) texts[s.id] = s.text;
fs.writeFileSync(TEXTS, JSON.stringify(texts, null, 1) + "\n");
console.log("Wrote data.js");

// A person's other names for search (Brandon, 2026-11-14: "AOC"): the Wikipedia redirects filed as other names for
// them (scripts/people-aliases.js). As for ideologies, a name another shown person or an ideology also has, as its
// name or another name, finds neither through it. A name inside the person's name or inside another of their names
// is left out: search matches parts of names, so it would find nothing more.
function peopleAliases(people, ideologies) {
  const file = path.join(ROOT, "audits", "people-aliases.json");
  const all = fs.existsSync(file) ? readJson(file).people : {};
  const key = (x) => String(x).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  // The page's own search folding (app.js), for what a typed text finds.
  const typed = (s) => String(s).normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase()
    .replace(/đ/g, "d").replace(/ł/g, "l").replace(/ø/g, "o").replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/ß/g, "ss").replace(/ı/g, "i");
  const owners = new Map();
  const claim = (names) => { for (const k of new Set(names.map(key))) owners.set(k, (owners.get(k) || 0) + 1); };
  const candidates = new Map();
  for (const p of people) {
    const seen = new Set([key(p.name)]), names = [];
    for (const r of all[p.id] || []) {
      const n = String(r).replace(/\s*\([^)]*\)\s*$/, "").trim();
      if (n.length < 2 || seen.has(key(n))) continue;
      seen.add(key(n)); names.push(n);
    }
    candidates.set(p.id, names);
    claim([p.name, ...names]);
  }
  for (const i of ideologies) claim([i.name, ...(i.aliases || [])]);
  let missing = 0;
  for (const p of people) {
    if (p.kind !== "model" && !(p.id in all)) missing++;
    const unique = candidates.get(p.id).filter((n) => owners.get(key(n)) === 1);
    const aliases = unique.filter((n) => !typed(p.name).includes(typed(n)) &&
      !unique.some((m) => typed(m) !== typed(n) && typed(m).includes(typed(n))));
    if (aliases.length) p.aliases = aliases;
  }
  if (missing) console.log(`${missing} shown people have no other names looked up: run node scripts/people-aliases.js.`);
}

// An ideology's other names for search: the audit's sourced aliases and the names Wikipedia files as redirects to
// its article (both checked one to one by scripts/coatrack-check.js), minus spelling variants of its own name.
function searchNames(entry, a) {
  const lib = require("./lib");
  const fold = (x) => String(x).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const raw = [...lib.aliasNames(a.aliases), ...lib.wikipediaOtherNames(entry.id)];
  const seen = new Set([fold(entry.name)]), out = [];
  for (const r of raw) {
    const n = String(r).replace(/\s*\([^)]*\)\s*$/, "").replace(/^["'“”]+|["'“”]+$/g, "").trim();
    if (!n || n.length < 2 || seen.has(fold(n))) continue;
    seen.add(fold(n)); out.push(n);
  }
  return out;
}
