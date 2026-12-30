// Books before a person's audit (Brandon, 2026-11-06): audits that read a person's own books pass more often (about
// +12 points at the same triage score). A people lane runs it with --id as each person comes up (lane.js; until
// 2026-12-19 it looked 15 people ahead every 5, and two lanes checked the same people at once). For each person:
//   - public-domain books on Project Gutenberg (official catalog, matched by surname and birth year) are added to
//     the local Gutenberg corpus through its mirror route (corpora/gutenberg/fetch.sh) and converted;
//   - what is already local is listed (Gutenberg, Marxists Internet Archive section, maintainer reference library);
//   - their works that are NOT local (Wikidata: works with the person as author, scholarly articles left out, most
//     linked first) go into a "books wanted" document for the maintainer to look for.
// With --id it prints {id, gutenbergAdded, wanted, hold} as JSON: hold is true when the person has wanted works and was
// neither looked for (books-sought.json) nor held before, and lane.js then holds them for 14 days (waiting-for-books.js
// hold) so the maintainer can look. Without --id it checks the next N pending people and holds nobody.
//   node scripts/prefetch-books.js [--id <person id> | --next N [--skip id,id]] [--doc ~/work/books-wanted.md]
"use strict";
const fs = require("fs");
const path = require("path");
const os = require("os");
const { execFileSync } = require("child_process");
const lib = require("./lib");

const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
const N = Number(arg("--next", 10));
const ID = arg("--id", null);
const SKIP = new Set((arg("--skip", "") || "").split(",").filter(Boolean));
const DOC = arg("--doc", path.join(os.homedir(), "work", "books-wanted.md"));
const STATE = DOC.replace(/\.md$/, ".json");
const WORKS_DAYS = 30; // a person's works list from Wikidata is looked up again after this many days
const CORPORA = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora");
const GUT = path.join(CORPORA, "gutenberg");
// Letters NFD doesn't split into base + accent ("Søren", "Wałęsa") are mapped by hand, so a file named "Soren
// Kierkegaard" matches the catalog's "Søren Kierkegaard" (2026-11-20: his downloads went unmatched and his hold ended).
const LETTERS = { ø: "o", ł: "l", đ: "d", ð: "d", þ: "th", æ: "ae", œ: "oe", ß: "ss", ı: "i" };
const fold = (s) => String(s || "").toLowerCase().replace(/[øłđðþæœßı]/g, (c) => LETTERS[c]).normalize("NFKD").replace(/[̀-ͯ]/g, "");

function readCsv(file) {
  // RFC 4180 rows (quoted fields may hold newlines).
  const t = fs.readFileSync(file, "utf8"), rows = []; let row = [], f = "", q = false;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"') q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; }
    else if (c !== "\r") f += c;
  }
  if (f || row.length) { row.push(f); rows.push(row); }
  const [head, ...rest] = rows;
  return rest.map((r) => Object.fromEntries(head.map((h, j) => [h, r[j] || ""])));
}

// A Gutenberg author entry ("Rizal, José, 1861-1896") is this person when its surname is one of the person's name
// words, its given names agree with the person's other name words and its birth year is the person's. Translators,
// editors and other roles ("[Translator]") don't count.
// Given names (Brandon, 2026-11-21: William James had 95 of Henry James's books, Ida B. Wells 65 of Carolyn Wells's):
// an entry's given names, in full where it adds them ("Wells, H. G. (Herbert George)"), must share one with the person,
// as an initial where either side gives only that, a common short form (Bill for William) or a spelling a letter or two
// apart ("Gorky, Maksim", "Kropotkin, Petr"). A one-word name on either side ("Aristotle", "Plato") needs none. Titles
// aren't names, so royals entered under a title alone ("Alice, Grand Duchess ...") go unmatched.
// Dates before 1500 are approximate, and Gutenberg's differ from the catalog's by a few years (Aristotle 385 BCE
// there, -383 here; Confucius 552 BCE, -550): for them up to 4 years apart counts (Brandon, 2026-11-21). Later birth
// years are exact: a namesake born three years apart is someone else (the American novelist Winston Churchill, 1871).
const NOT_GIVEN = new Set(["the", "of", "and", "graf", "kniaz", "freiherr", "sir", "saint", "st", "lord", "lady", "dame", "baron",
  "baroness", "earl", "count", "countess", "mrs", "mr", "dr", "rev", "jr", "sr", "prince", "princess", "king", "queen", "emperor",
  "empress", "tsar", "pope", "duke", "duchess", "grand", "consort"]);
function editDistance(a, b) {
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    for (let j = 1; j <= b.length; j++) cur[j] = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    prev = cur;
  }
  return prev[b.length];
}
const sameGiven = (g, o) => (g.length === 1 || o.length === 1 ? g[0] === o[0]
  : g === o || NICKNAMES.some((n) => n.includes(g) && n.includes(o)) || (Math.min(g.length, o.length) >= 4 && g[0] === o[0] && editDistance(g, o) <= 2));
const FOLDED_AUTHORS = new WeakMap();
function gutenbergBooks(catalog, person) {
  const words = new Set(fold(person.name).split(/[\s.]+/).filter(Boolean));
  // 2026-12-11 (triage used 200 s of CPU, 140 of them here): a row whose folded authors hold none of the person's name
  // words can't match (the surname must be one of them), so it skips the per-author work. Folded once per catalog.
  const foldedAuthors = (FOLDED_AUTHORS.get(catalog) || FOLDED_AUTHORS.set(catalog, new Map()).get(catalog));
  const wordList = [...words];
  return catalog.filter((r) => r.Language === "en" && r.Type === "Text" && wordList.some((w) => {
    let fa = foldedAuthors.get(r); if (fa === undefined) foldedAuthors.set(r, fa = fold(r.Authors));
    return fa.includes(w);
  }) && r.Authors.split(/;\s*/).some((a) => {
    if (/\[/.test(a)) return false;
    const m = a.match(/^([^,]+),.*?(-?\d{1,4})\??\s*(BCE|BC)?-/) || a.match(/^([^,]+?),?\s+(-?\d{1,4})\??\s*(BCE|BC)?-/);
    if (!m || person.born == null) return false;
    const born = (m[3] ? -1 : 1) * Number(m[2]), apart = Math.abs(born - person.born);
    const regnal = fold(m[1]).trim().match(/^([a-z-]+) ([ivxl]+)$/), surname = regnal ? regnal[1] : fold(m[1]).trim();
    if (!words.has(surname) || apart > 4 || (apart > 1 && person.born >= 1500)) return false;
    // A ruler entered by regnal name ("Napoleon I, Emperor of the French") is a person named by that name alone
    // ("Napoleon"), with its numeral ("Henry VIII", "Charles I of England") or with an epithet ("Catherine the Great"),
    // never a namesake who shares a given name and a birth year (William Jennings Bryan, 1860; William II, 1859).
    if (regnal) {
      const all = fold(person.name).split(/[\s.]+/).filter(Boolean), own = all.filter((x) => !NOT_GIVEN.has(x));
      return own[0] === regnal[1] && (own.length === 1 || own.includes(regnal[2]) || all[all.indexOf(regnal[1]) + 1] === "the");
    }
    const rest = a.slice(m[1].length).replace(/\d.*$/, ""), full = rest.match(/\(([^)]*)\)/);
    const given = fold(full ? full[1] : rest).split(/[^a-z]+/).filter((x) => x && !NOT_GIVEN.has(x));
    const others = [...words].filter((x) => x !== surname).flatMap((x) => x.split("-")).filter((x) => !NOT_GIVEN.has(x));
    const named = others.filter((x) => !ROMAN.test(x));
    // A ruler's numeral ("Jahangir I") matches an entry under a ruler's title ("Jahangir, Emperor of Hindustan").
    if (others.length && !named.length) return /\b(king|queen|emperor|empress|tsar|czar|sultan|shah|pope)\b/.test(fold(rest));
    return !given.length || !others.length || given.some((g) => named.some((o) => sameGiven(g, o)));
  }));
}

async function wantedWorks(qid) {
  const { sparql } = require("./sparql");
  const rows = await sparql(`PREFIX wd: <http://www.wikidata.org/entity/> PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX wikibase: <http://wikiba.se/ontology#> PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#> PREFIX schema: <http://schema.org/>
SELECT ?w ?label (MIN(YEAR(?d)) AS ?year) (MAX(?links) AS ?n) WHERE { ?w wdt:P50 wd:${qid} . ?w rdfs:label ?label . FILTER(LANG(?label) = "en")
FILTER NOT EXISTS { ?w wdt:P31 wd:Q13442814 } OPTIONAL { ?w wdt:P577 ?d } OPTIONAL { ?w wikibase:sitelinks ?links } }
GROUP BY ?w ?label ORDER BY DESC(?n) LIMIT 25`);
  // Wikisource subpages ("Utopia (1901)/Chapter 4") and repeated labels are dropped.
  const seen = new Set();
  return rows.map((b) => ({ title: b.label.value, year: b.year ? Number(b.year.value) : null, links: b.n ? Number(b.n.value) : 0 }))
    .filter((w) => !w.title.includes("/") && !seen.has(fold(w.title)) && seen.add(fold(w.title)));
}

// Adding Gutenberg books goes one process at a time: two lanes appending to selection.tsv and running fetch.sh at once
// would clash. A lock older than 45 minutes is from a process killed inside it.
function withGutenbergLock(fn) {
  const lock = path.join(GUT, ".add.lock");
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch {
      try { if (Date.now() - fs.statSync(lock).mtimeMs > 45 * 60000) fs.rmSync(lock, { recursive: true, force: true }); } catch {}
      execFileSync("sleep", ["5"]);
    }
  }
  try { return fn(); } finally { fs.rmSync(lock, { recursive: true, force: true }); }
}
const readState = () => { try { return JSON.parse(fs.readFileSync(STATE, "utf8")); } catch { return {}; } };

async function main() {
  const ids = ID ? [ID] : JSON.parse(execFileSync("node", [path.join(__dirname, "pending.js"), "--people", "--triage", "--limit", String(N + SKIP.size)]).toString())
    .filter((p) => !SKIP.has(p.id)).slice(0, N).map((p) => p.id);
  const people = new Map(lib.peopleCatalog().map((p) => [p.id, p]));
  if (ID && !people.has(ID)) throw new Error(`${ID}: not in the people catalog`);
  const scores = lib.readJson(path.join(lib.ROOT, "audits", "people-triage.json")).scores;
  const catalog = readCsv(path.join(GUT, "raw", "pg_catalog.csv"));
  const selected = new Set(fs.readFileSync(path.join(GUT, "selection.tsv"), "utf8").split("\n").map((l) => l.split("\t")[0]));
  const refFiles = fs.readdirSync(path.join(CORPORA, "reference", "text"));
  const before = readState(), today = new Date().toISOString().slice(0, 10);
  const added = [], checked = {};
  for (const id of ids) {
    const p = people.get(id);
    const books = gutenbergBooks(catalog, p);
    for (const r of books) if (!selected.has(r["Text#"])) { added.push([r["Text#"], r.Authors.replace(/\s+/g, " "), r.Title.replace(/\s+/g, " ").slice(0, 100)]); selected.add(r["Text#"]); }
    const surname = fold(p.name.split(/\s+/).pop());
    const marxists = fs.existsSync(path.join(CORPORA, "marxists", "text", surname)) ? `marxists/text/${surname}` : null;
    const reference = refFiles.filter(nameMatcher(p));
    // A works list is reused for WORKS_DAYS instead of asking Wikidata again (2026-12-19: rounds over the next 15
    // people re-asked for the ones the last round had, and 15 lookups took 40 minutes).
    const prev = before[id], fresh = !!(prev && prev.worksChecked && Date.now() - Date.parse(prev.worksChecked) < WORKS_DAYS * 864e5);
    let works = fresh ? prev.works || [] : [], worksChecked = fresh ? prev.worksChecked : null;
    if (!fresh) {
      try { works = p.wikidata ? await wantedWorks(p.wikidata) : []; worksChecked = today; }
      catch (e) { console.warn(`${id}: Wikidata works lookup failed (${e.message})`); }
    }
    const local = (t) => books.some((b) => fold(b.Title).includes(fold(t).slice(0, 25))) || reference.some((f) => fold(f).includes(fold(t).slice(0, 25)));
    checked[id] = { name: p.name, triage: scores[id], checked: today,
      gutenberg: books.map((b) => b.Title.replace(/\s+/g, " ").slice(0, 80)), marxists, reference,
      works, worksChecked, wanted: works.filter((w) => !local(w.title)) };
  }
  if (added.length) withGutenbergLock(() => {
    // Another process may have added some of them while this one looked.
    const now = new Set(fs.readFileSync(path.join(GUT, "selection.tsv"), "utf8").split("\n").map((l) => l.split("\t")[0]));
    const fresh = added.filter((r) => !now.has(r[0]));
    if (!fresh.length) return;
    fs.appendFileSync(path.join(GUT, "selection.tsv"), fresh.map((r) => r.join("\t")).join("\n") + "\n");
    execFileSync(path.join(GUT, "fetch.sh"), { stdio: "ignore", timeout: 30 * 60 * 1000 });
    execFileSync("node", [path.join(CORPORA, "tools", "gutenberg.js"), "--build"], { stdio: "ignore" });
  });
  // --id: hold the person for their wanted books (lane.js does the hold), unless they were looked for or held before:
  // after the hold, the audit runs with whatever is on disk (Brandon, 2026-12-19).
  const sought = require("./waiting-for-books").sought();
  let hold = false;
  if (ID) {
    const c = checked[ID], heldOn = before[ID] && before[ID].heldOn;
    if (heldOn) c.heldOn = heldOn;
    else if (c.wanted.length && !sought[ID]) { hold = true; c.heldOn = today; }
  }
  // Read again just before writing: another lane's check may have written it meanwhile.
  const state = { ...readState(), ...checked };
  // People audited since they were listed leave the document. Only since: one with an older audit, due for a later
  // pass, stays (2026-12-19: every re-audit was dropped as soon as it was checked, so its books never got listed).
  const auditedAt = (id) => { try { return lib.readJson(lib.personPath(id)).auditedAt || ""; } catch { return ""; } };
  for (const id of Object.keys(state)) if (fs.existsSync(lib.personPath(id)) && auditedAt(id) >= state[id].checked) delete state[id];
  const tmp = `${STATE}.${process.pid}`;
  fs.writeFileSync(tmp, JSON.stringify(state, null, 1)); fs.renameSync(tmp, STATE);
  const order = Object.entries(state).sort((a, b) => (b[1].triage || 0) - (a[1].triage || 0));
  const md = ["# Books wanted for people audits", "",
    "Written by `scripts/prefetch-books.js` as each person comes up in a people lane (political_ideology_test). People are in triage order (most likely to pass first).",
    "Public-domain books on Gutenberg are fetched automatically; the books below are the person's own works that are not in the local corpora.",
    "A person with wanted works is held out of the queue for 14 days (`waiting-for-books.js`; `add` or `sought` ends the hold), then audited with what is on disk.",
    "Put any you find in `~/Documents/ideology reference/<Name>/`. A person leaves this list once audited.", ""];
  for (const [id, s] of order) {
    md.push(`## ${s.name} (triage ${s.triage})${s.heldOn ? `, held ${s.heldOn}` : ""}`);
    const have = [s.gutenberg.length ? `${s.gutenberg.length} on Gutenberg (local)` : null, s.marxists ? "Marxists Internet Archive section (local)" : null,
      s.reference.length ? `${s.reference.length} in the reference library` : null].filter(Boolean);
    md.push(`- Local: ${have.length ? have.join("; ") : "nothing"}`);
    // People whose books the maintainer already looked for (audits/books-sought.json) aren't asked about again.
    const asked = sought[id];
    if (asked) md.push(`- Wanted: already looked for (${asked.join(", ")})`);
    else if (s.wanted.length) { md.push("- Wanted:"); for (const w of s.wanted) md.push(`  - ${w.title}${w.year ? ` (${w.year})` : ""}`); }
    else md.push("- Wanted: no other works listed on Wikidata");
    md.push("");
  }
  fs.mkdirSync(path.dirname(DOC), { recursive: true });
  const tmpDoc = `${DOC}.${process.pid}`;
  fs.writeFileSync(tmpDoc, md.join("\n")); fs.renameSync(tmpDoc, DOC);
  if (ID) console.log(JSON.stringify({ id: ID, gutenbergAdded: added.length, wanted: checked[ID].wanted.length, hold }));
  else console.log(`${ids.length} people checked; ${added.length} Gutenberg books added to the local corpus; ${order.reduce((n, [, s]) => n + s.wanted.length, 0)} wanted works listed in ${DOC}.`);
}
// Own books already on disk for a person (Brandon: download first, then check locally), counting full-length
// books only (Brandon, 2026-11-06: papers, speeches and articles would make the triage look easier to pass):
// a text of about 20,000 words or more (BOOK_BYTES of plain text). Sources: Gutenberg books in the local
// corpus, the maintainer's reference library (its index has word counts), and a local Marxists Internet
// Archive section, where a book is split into chapter files, so a work's folder counts once it adds up to book
// length. Used by triage.js.
const BOOK_WORDS = 20000, BOOK_BYTES = BOOK_WORDS * 6;
function marxistsBooks(dir) {
  if (!fs.existsSync(dir)) return 0;
  // A work split into chapters has a folder of its own (works/1917/staterev/ch01.txt...); year folders and the
  // author's index folders hold separate short pieces, so only a single file of book length counts there.
  const byWork = new Map(); let single = 0;
  const walk = (d) => { for (const f of fs.readdirSync(d, { withFileTypes: true })) {
    const p = path.join(d, f.name);
    if (f.isDirectory()) { walk(p); continue; }
    if (!f.name.endsWith(".txt")) continue;
    const size = fs.statSync(p).size, folder = path.basename(d);
    if (d === dir || /^\d{4}(-\d{2,4})?$/.test(folder) || /^(works|subject|letters|quotes|index|jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec|xx)$/i.test(folder)) { if (size >= BOOK_BYTES) single++; }
    else byWork.set(d, (byWork.get(d) || 0) + size);
  } };
  walk(dir);
  return single + [...byWork.values()].filter((b) => b >= BOOK_BYTES).length;
}
// Whether a reference-library file name names this person (Brandon, 2026-11-19: a bare surname matched Naomi
// Klein's books for Ezra Klein and "Butler, J" for Smedley Butler, while "King, Martin Luther, Jr." missed MLK).
// Each of the person's names (catalog name and Wikipedia title, so "Aurobindo Ghosh" and "Sri Aurobindo" both
// count) matches when the file holds the whole name, or the surname with one of the given names next to it, in
// either order ("King, Martin Luther" and "Martin Luther King"; at most two words between): a given name counts
// written out, as a common short form (Bill for William) or as an initial ("Butler, J"). So Gandhi's books need
// "Mahatma"/"M." beside "Gandhi", and Indira's never count for Sonia. "Jr."/"Sr." are never the surname, and a
// file naming a generation must name the person's (Obama Sr. doesn't get his son's books, nor MLK III his father's);
// a particle starts a compound surname ("Fernández de Kirchner": "Fernández" counts as a surname as well); an
// epithet or numeral ("Peter the Great", "Alexander II of Russia") leaves a single name, which only counts whole.
const NICKNAMES = [["william", "bill", "billy", "will"], ["robert", "bob", "bobby", "rob"], ["james", "jim", "jimmy"],
  ["joseph", "joe"], ["richard", "dick", "rick"], ["edward", "ed", "ted", "ned"], ["theodore", "ted", "teddy"],
  ["thomas", "tom"], ["michael", "mike"], ["christopher", "chris"], ["alexander", "aleksandr", "alexandr", "alex"],
  ["albert", "al"], ["alfred", "al"], ["ronald", "ron"], ["donald", "don"], ["nicholas", "nick"],
  ["frederick", "fred", "friedrich"], ["john", "jack"], ["henry", "hank", "harry"], ["elizabeth", "liz", "beth"],
  ["samuel", "sam"], ["benjamin", "ben"], ["daniel", "dan"], ["david", "dave"], ["stephen", "steven", "steve"],
  ["anthony", "tony"], ["andrew", "andy"], ["patrick", "pat"], ["charles", "chuck", "charlie"],
  ["margaret", "maggie", "peggy"], ["katherine", "catherine", "kate"], ["gerald", "jerry"], ["lawrence", "larry"],
  ["walter", "walt"], ["kenneth", "ken"], ["vladimir", "vlad"]];
const SUFFIXES = new Set(["jr", "sr"]), PARTICLES = new Set(["de", "del", "la", "le", "van", "von", "der", "den", "da", "di", "du", "bin", "ibn", "al", "el"]);
const ROMAN = /^[ivxl]+$/, GENERATIONS = new Set(["jr", "sr", "ii", "iii", "iv"]);
// "Can't" and "Mohammed's" leave no stray "t" or "s" to pass for an initial.
const words = (s) => fold(s).replace(/['’](s|t|d|ll|re|ve|m)\b/g, "").split(/[^a-z0-9]+/).filter(Boolean);
// A file name's words, split once per process: each held person is matched against every reference book, and splitting
// the same names again for each took most of a pick (0.7 s of CPU, twice per pick; 2026-12-30).
const fileWords = new Map();
function nameMatcher(person) {
  const title = decodeURIComponent(String(person.wikipedia || "").replace(/^.*\/wiki\//, "")).replace(/_/g, " ").replace(/\s*\([^)]*\)$/, "");
  // Text after a comma is a title or a suffix, not the name ("Stephen, King of England", "Henry Louis Gates, Jr.").
  const raws = [...new Map([person.name, title].filter(Boolean).map((n) => [words(n).join(" "), n])).values()];
  const forms = raws.map((raw) => {
    const all = words(raw), full = all.join(" ");
    const gen = all.find((x, i) => i > 1 && GENERATIONS.has(x)) || null;
    // "Peter the Great", "Alexander II of Russia", "Elizabeth I": the epithet and the numeral are not names.
    let w = words(raw.split(",")[0]).filter((x) => !SUFFIXES.has(x));
    const cut = w.findIndex((x, i) => i > 0 && (x === "the" || x === "of"));
    if (cut > 0) w = w.slice(0, cut);
    while (w.length > 1 && ROMAN.test(w[w.length - 1])) w.pop();
    if (w.length < 2) return { full, gen, surnames: new Set(), given: new Set(), initials: new Set() };
    const p = w.findIndex((x, i) => i > 0 && PARTICLES.has(x));
    const surnames = new Set([w[w.length - 1], ...(p > 1 ? [w[p - 1]] : [])]);
    const given = new Set(w.slice(0, p > 1 ? p - 1 : w.length - 1).filter((x) => !PARTICLES.has(x) && x.length > 1));
    for (const g of [...given]) for (const group of NICKNAMES) if (group.includes(g)) group.forEach((n) => given.add(n));
    // "A" is the article far more often than an initial ("A Young People's History").
    return { full, gen, surnames, given, initials: new Set([...given].map((g) => g[0]).filter((c) => c !== "a")) };
  });
  // Books about the person are named "<title> (about <Person>, by <author>).txt": not their own, so not counted
  // (2026-11-20: biographies of Kierkegaard and Fanon, Corey Robin's book on Clarence Thomas).
  return (file) => {
    if (/\(about [^)]*\bby\b/i.test(file)) return false;
    let split = fileWords.get(file);
    if (!split) { const w = words(file); fileWords.set(file, split = { fw: w, joined: ` ${w.join(" ")} ` }); }
    const { fw, joined } = split;
    return forms.some((f) => joined.includes(` ${f.full} `) || (f.given.size > 0 && fw.some((x, i) => {
      if (!f.surnames.has(x)) return false;
      const near = fw.slice(Math.max(0, i - 3), i + 4);
      // Jr. and Sr. are different people: a file's generation must be the person's, and Sr./III need theirs written.
      const fileGen = near.find((y) => GENERATIONS.has(y)) || null;
      if (fileGen ? fileGen !== f.gen : f.gen && f.gen !== "jr") return false;
      return near.some((y) => !f.surnames.has(y) && (f.given.has(y) || (y.length === 1 && f.initials.has(y))));
    })));
  };
}

// The Gutenberg match runs the whole catalog against the person, and next.js asks for it on every pick
// (waiting-for-books.js held(), when the download queue can't be read): the matched Text# are kept per person in a cache
// that only a new catalog clears (2026-12-05: picks took 15 minutes with 50 lanes running). Which of them have a long
// enough text on disk is counted afresh each time: keyed on the text folder too, every download before triage threw the
// whole cache away and the step refitted 3,000 people (2026-12-11: 140 s of CPU).
const GUT_CACHE = path.join(CORPORA, ".gutenberg-book-ids.json");
function availableBooks(people) {
  const stamp = (f) => { try { const st = fs.statSync(f); return `${st.size}:${st.mtimeMs}`; } catch { return "none"; } };
  const key = stamp(path.join(GUT, "raw", "pg_catalog.csv"));
  let cache = {};
  try { const c = JSON.parse(fs.readFileSync(GUT_CACHE, "utf8")); if (c.key === key) cache = c.ids; } catch {}
  const before = Object.keys(cache).length;
  let catalog, gutText;
  const gutCount = (p, name) => {
    const k = JSON.stringify([p.id, name, p.born]);
    if (!(k in cache)) {
      catalog ||= readCsv(path.join(GUT, "raw", "pg_catalog.csv"));
      cache[k] = gutenbergBooks(catalog, { ...p, name }).map((b) => b["Text#"]);
    }
    gutText ||= new Map(fs.readdirSync(path.join(GUT, "text")).map((f) => [f.split(" ")[0], path.join(GUT, "text", f)]));
    return cache[k].filter((id) => gutText.has(id) && fs.statSync(gutText.get(id)).size >= BOOK_BYTES).length;
  };
  const refBooks = fs.readFileSync(path.join(CORPORA, "reference", "index.tsv"), "utf8").split("\n")
    .map((l) => l.split("\t")).filter(([w, f]) => f && Number(w) >= BOOK_WORDS).map(([, f]) => f);
  const out = {};
  for (const p of people) {
    const title = decodeURIComponent(String(p.wikipedia || "").replace(/^.*\/wiki\//, "")).replace(/_/g, " ").replace(/\s*\([^)]*\)$/, "");
    const names = [...new Set([p.name, title].filter(Boolean).map(fold))];
    const surnames = [...new Set(names.map((n) => words(n).filter((x) => !SUFFIXES.has(x)).pop()))];
    const named = nameMatcher(p);
    out[p.id] = gutCount(p, names.join(" "))
      + refBooks.filter(named).length
      + Math.max(0, ...surnames.map((sn) => marxistsBooks(path.join(CORPORA, "marxists", "text", sn))));
  }
  if (Object.keys(cache).length !== before) try { const tmp = `${GUT_CACHE}.${process.pid}`; fs.writeFileSync(tmp, JSON.stringify({ key, ids: cache })); fs.renameSync(tmp, GUT_CACHE); } catch {}
  return out;
}
module.exports = { availableBooks, nameMatcher, fold, gutenbergBooks, readCsv, GUT, CORPORA };
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
