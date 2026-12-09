// Prints the single most-viewed item (person or ideology) still needing an audit, as JSON with a
// "kind" field, so audits can run one at a time in order of Wikipedia popularity. A later pass has a "reason".
//   node scripts/next.js [--ideologies | --people] [--by-views]   (--ideologies / --people: only that kind, so lanes
//   can split the kinds; default: the kind with fewer live on the site, most viewed first; --skip id,id,...: pass
//   over those, e.g. people waiting for books; --lane: also pass over every id with a draft or claim in scratchpad/lane-out/*/, so a
//   lane takes one subject at a time and calls next.js again for the next). A later pass due comes before any new audit (see below).
const { execFileSync } = require("child_process");
const path = require("path");
const skipArg = process.argv.indexOf("--skip");
const SKIP = new Set(skipArg > -1 ? process.argv[skipArg + 1].split(",") : []);
const pending = (args, limit = SKIP.size + 1) => JSON.parse(execFileSync("node", [path.join(__dirname, "pending.js"), "--limit", String(limit), ...args], { maxBuffer: 64 * 1024 * 1024 }).toString()).filter((e) => !SKIP.has(e.id));
// The new-audit turn takes the first pending entry with no audit file yet. pending.js also lists existing audits
// that fail validation once their gap has passed; those are later passes, so they come only when nothing new is
// left (Brandon, 2026-11-10: the first alternating run drew ten old failing audits and no one new).
const firstNew = (list, kind) => {
  const lib = require("./lib"), file = kind === "person" ? lib.personPath : lib.profilePath;
  return list.find((e) => !require("fs").existsSync(file(e.id))) || list[0];
};
// People in triage order (most likely to pass first, scripts/triage.js; Brandon 2026-11-06), ideologies by views.
const TRIAGE = require("fs").existsSync(path.join(__dirname, "..", "audits", "people-triage.json"));
const { readJson, catalog, peopleCatalog } = require("./lib");
const views = (list, id) => (list.find((x) => x.id === id) || {}).views12m || 0;
const IDEOLOGIES_ONLY = process.argv.includes("--ideologies");
const PEOPLE_ONLY = process.argv.includes("--people");
// People whose books are being fetched wait for later passes too (scripts/waiting-for-books.js; pending.js holds new ones).
// Held for books: people while their own books download, ideologies while books their notFound lists download (waiting-for-books.js).
for (const id of require("./waiting-for-books").held(IDEOLOGIES_ONLY ? "ideologies" : PEOPLE_ONLY ? "people" : undefined)) SKIP.add(id);
// Drafts already written by a lane (audits/PROMPT_LANE.md) are taken until the lane driver moves them into audits/.
if (process.argv.includes("--lane")) {
  const fs = require("fs"), out = path.join(__dirname, "..", "scratchpad", "lane-out");
  // The lanes' lock directories (.claim.lock, .integrate.lock) come and go while this runs: one gone between the listing
  // and its read threw ENOENT, and the picking driver died with it (lane 10, 2026-12-05).
  const list = (d) => { try { return fs.readdirSync(d, { withFileTypes: true }); } catch (e) { if (e.code === "ENOENT") return []; throw e; } };
  for (const lane of list(out).filter((d) => d.isDirectory()))
    for (const f of list(path.join(out, lane.name)))
      if (/\.(json|claim)$/.test(f.name)) SKIP.add(f.name.replace(/\..*$/, "")); // drafts, claims (scripts/lane.js), x.invalid.json
}

// What a later pass needs from an audit (rules, exclusion, last pass, earliest next pass), cached per file by mtime and
// size: parsing every audit took most of a pick (about 0.3 s for the people alone, 2026-12-06), and 50 lanes pick at
// once. The cache is keyed on validate.js too, whose nextPassFrom and CURRENT_RULES decide what is due.
const SUMMARY_CACHE = path.join(require("os").homedir(), ".cache", "political-ideology-atlas", "corpora", ".audit-pass-summary.json");
let summaries = null, summariesChanged = false;
function summary(file) {
  const fs = require("fs");
  if (!summaries) {
    const key = String(fs.statSync(path.join(__dirname, "validate.js")).mtimeMs);
    try { const c = JSON.parse(fs.readFileSync(SUMMARY_CACHE, "utf8")); summaries = c.key === key ? c.files : {}; } catch { summaries = {}; }
    summaries = { key, files: summaries };
  }
  let st; try { st = fs.statSync(file); } catch (e) { if (e.code === "ENOENT") return null; throw e; }
  const name = path.relative(path.join(__dirname, ".."), file), hit = summaries.files[name];
  if (hit && hit.mtime === st.mtimeMs && hit.size === st.size) return hit;
  const { nextPassFrom } = require("./validate"), a = readJson(file);
  const last = (Array.isArray(a.passes) && a.passes.length ? a.passes.map((p) => p.auditedAt) : [a.auditedAt]).filter(Boolean).sort().pop() || "";
  const excluded = a.notIdeasOfWhatSocietyShouldBe;
  summariesChanged = true;
  return (summaries.files[name] = { mtime: st.mtimeMs, size: st.size, rules: a.rules || 0, excluded: excluded ? excluded.reason || "" : null, last, next: nextPassFrom(a) });
}
function saveSummaries() {
  if (!summariesChanged) return;
  const fs = require("fs");
  try { const tmp = `${SUMMARY_CACHE}.${process.pid}`; fs.writeFileSync(tmp, JSON.stringify(summaries)); fs.renameSync(tmp, SUMMARY_CACHE); } catch {}
}

// Later passes (Brandon, 2026-11-12): the re-audit queue first, then older-rules audits, oldest rules first. Search-traffic
// pages and their closest matches no longer go first: the old audits had more problems.
// Audits queued because they applied a rule since found misapplied (audits/reaudit-queue.json), in the
// order listed. One is due once the re-audit gap allows and done once it has a pass dated on or after its group's queuedAt (Brandon, 2026-11-08).
function reauditQueue() {
  const fs = require("fs"), lib = require("./lib");
  const file = path.join(__dirname, "..", "audits", "reaudit-queue.json");
  if (!fs.existsSync(file)) return null;
  const today = new Date().toISOString().slice(0, 10);
  // People are queued too (Brandon, 2026-11-14: "it should automatically pop people off of the re-audit queue"): an id
  // is a person if it has a people audit, an ideology if it has a profile; --people / --ideologies take only that kind.
  for (const g of readJson(file).groups) for (const id of g.ids) {
    if (SKIP.has(id)) continue;
    const kind = fs.existsSync(lib.profilePath(id)) ? "ideology" : fs.existsSync(lib.personPath(id)) ? "person" : null;
    if (!kind || (kind === "person" ? IDEOLOGIES_ONLY : PEOPLE_ONLY)) continue;
    const a = summary(kind === "person" ? lib.personPath(id) : lib.profilePath(id));
    if (!a || a.last >= g.queuedAt || a.next > today) continue;
    const entry = (kind === "person" ? peopleCatalog() : catalog()).find((x) => x.id === id);
    if (!entry) continue;
    const { name, wikipedia, wikipediaMatch, born, living, scopeNote } = entry;
    return { kind, id, name, wikipedia, wikipediaMatch, born, living, scopeNote, views12m: entry.views12m || 0, reason: `queued later pass: ${g.reason}` };
  }
  return null;
}
// Then any audit under an older rules version whose re-audit gap has passed: oldest rules first, then most viewed.
function olderRules() {
  const fs = require("fs"), lib = require("./lib");
  const { CURRENT_RULES } = require("./validate");
  const today = new Date().toISOString().slice(0, 10);
  const due = [];
  for (const kind of ["person", "ideology"]) {
    if (kind === "person" ? IDEOLOGIES_ONLY : PEOPLE_ONLY) continue;
    for (const entry of kind === "person" ? peopleCatalog() : catalog()) {
      if (SKIP.has(entry.id) || (kind === "ideology" && (lib.duplicateOf(entry.id) || !lib.notable(entry.id) || lib.notIdeasByTitle(entry)))) continue;
      const f = kind === "person" ? lib.personPath(entry.id) : lib.profilePath(entry.id);
      const a = summary(f);
      if (!a) continue;
      // An entry excluded as something other than a set of ideas (an organization, party, person, state, government
      // body or event) stays one under any rules version: no later pass. Without this its record, which carries no
      // "rules", sorted first as rules 0 (Brandon, 2026-11-27: Muslim Brotherhood was re-audited and its ORGANIZATION
      // record dropped).
      if (a.excluded !== null && a.excluded !== "DOES_NOT_INCLUDE_IDEAS") continue;
      if (a.rules >= CURRENT_RULES || a.next > today) continue;
      due.push({ kind, entry, rules: a.rules });
    }
  }
  due.sort((a, b) => a.rules - b.rules || (b.entry.views12m || 0) - (a.entry.views12m || 0));
  if (!due.length) return null;
  const { kind, entry, rules } = due[0];
  const { id, name, wikipedia, wikipediaMatch, born, living, scopeNote } = entry;
  return { kind, id, name, wikipedia, wikipediaMatch, born, living, scopeNote, views12m: entry.views12m || 0,
    reason: `audit under rules v${rules}, later pass to current rules` };
}
// Later passes first: a new audit only when no later pass is due (Brandon, 2026-11-27: every audit before rules 8 lacks
// its fixes, and an old audit on the site can mislead while a subject with none can't; replaces taking turns with new
// audits, 2026-11-10).
const priority = reauditQueue() || olderRules();
saveSummaries();
if (priority) { console.log(JSON.stringify(priority)); process.exit(0); }

// --new-only first: validating every existing audit takes minutes, and only matters once nothing new is left.
const pendingFirst = (args, kind) => { const n = pending([...args, "--new-only"]); return n[0] || firstNew(pending(args, Infinity), kind); };
const person = IDEOLOGIES_ONLY ? null : pendingFirst(["--people", TRIAGE ? "--triage" : "--by-views"], "person");
const ideology = PEOPLE_ONLY ? null : pendingFirst(["--by-views"], "ideology");
const p = person && { kind: "person", ...person, views12m: views(peopleCatalog(), person.id) };
const i = ideology && { kind: "ideology", ...ideology, views12m: views(catalog(), ideology.id) };
// Default (Brandon, 2026-11-05): the most-viewed pending entry of whichever kind has fewer live on the
// site (data.js IDEOLOGIES vs people.js PEOPLE without AI models), so the two grow together; if that kind
// has nothing pending, the other. --by-views: the most viewed of either kind, as before.
let pick;
if (process.argv.includes("--by-views")) pick = [p, i].filter(Boolean).sort((a, b) => b.views12m - a.views12m)[0];
else {
  const live = { ideology: require(path.join(__dirname, "..", "data.js")).IDEOLOGIES.length,
    person: require(path.join(__dirname, "..", "people.js")).PEOPLE.filter((x) => x.kind !== "model").length };
  const order = live.person < live.ideology ? [p, i] : [i, p];
  pick = order.find(Boolean);
}
console.log(JSON.stringify(pick || null));
