// Validates ideology audits.
//   node scripts/validate.js             all audits present in audits/profiles
//   node scripts/validate.js <id> [...]  specific audits
//   add --links to also check that every source URL responds
//   add --people to validate person audits (audits/people) instead of ideologies
//   add --controls to validate the negative-control audits (audits/controls)
//   add --dir <folder> to read the audits from that folder instead (a lane's drafts, audits/PROMPT_LANE.md)
//   add --as-current to check an audit as if it were written under today's rules (every rules-gated and strict
//   check, statements it has no answer for in one line): what its next pass has to fix. scripts/lane.js puts this in
//   a later pass's first prompt (Brandon, 2026-11-21: "run validate at the start of an audit").
const fs = require("fs");
const lib = require("./lib");
const { readJson, allStatements, isCandidate } = lib;
const CONTROLS = process.argv.includes("--controls");
const PEOPLE = CONTROLS || process.argv.includes("--people");
const AS_CURRENT = process.argv.includes("--as-current");
const PROFILES_DIR = CONTROLS ? lib.CONTROLS_DIR : PEOPLE ? lib.PEOPLE_DIR : lib.PROFILES_DIR;
const catalog = CONTROLS ? lib.controlsCatalog : PEOPLE ? lib.peopleCatalog : lib.catalog;
// The catalog parsed once per process and looked up by id, re-read only when its file changes: parsing it on every
// validate() call was most of pending.js's time over all the people audits (2026-12-07).
const CATALOG_FILE = require("path").join(lib.ROOT, "audits", CONTROLS ? "controls-catalog.json" : PEOPLE ? "people-catalog.json" : "catalog.json");
let catalogMemo = null;
function catalogEntry(id) {
  const st = fs.statSync(CATALOG_FILE), key = `${st.mtimeMs} ${st.size}`;
  if (!catalogMemo || catalogMemo.key !== key) catalogMemo = { key, byId: new Map(catalog().map((c) => [c.id, c])) };
  return catalogMemo.byId.get(id);
}
const DIR = process.argv.includes("--dir") ? process.argv[process.argv.indexOf("--dir") + 1] : null;
const profilePath = DIR ? (id) => require("path").resolve(DIR, `${id}.json`) : CONTROLS ? lib.controlPath : PEOPLE ? lib.personPath : lib.profilePath;

// "secondary" (journalism, books from reputable publishers on an ideology) is for ideologies only: people rank
// secondhand reports by tier instead (PROMPT_PEOPLE.md, "Source priority"; Brandon, 2026-11-23).
const KINDS = PEOPLE ? ["primary", "scholarly", "reference", "program"] : ["primary", "scholarly", "reference", "program", "secondary"];
const EVIDENCE = ["action", "words"]; // rules 4: what a source records of the subject (AUDIT_RULES.md, "Record over words")
// Why an entry isn't audited (the first check, audits/PROMPT_IDEAS.md). The first six are things that HAVE ideas
// but aren't a set of ideas (Brandon, 2026-11-05); the last is content that holds no political ideas.
const NOT_IDEAS_REASONS = ["PERSON", "PARTY", "ORGANIZATION", "STATES", "GOVERNMENT_BODY", "EVENT", "DOES_NOT_INCLUDE_IDEAS"];
// The rules version new audits and later passes write ("rules" in audits/AUDIT_RULES.md, PROMPT_IDEAS.md, PROMPT_PEOPLE.md).
const CURRENT_RULES = 8;
// Minimum gap between audit passes: half the project's age (days since PROJECT_START, the first commit) on the date
// of the later pass, so it grows by a day every two days. REAUDIT_FROM: the date the rule applies from.
const PROJECT_START = "2026-10-14", REAUDIT_FROM = "2026-11-08";
const days = (a, b) => (Date.parse(b) - Date.parse(a)) / 864e5;
const reauditGap = (date) => Math.ceil(days(PROJECT_START, date) / 2);
// The earliest date a later pass on this audit may carry ("" when there is no earlier pass).
const isWikipediaUrl = require("./lib").isWikipediaUrl; // Wikipedia and its derivatives (grokipedia.com, wikiwand.com, ...)
// The date of an audit's latest pass ("auditedAt" holds the same date).
const lastPassDate = (a) => (Array.isArray(a.passes) && a.passes.length ? a.passes.map((p) => p.auditedAt) : [a.auditedAt]).filter(Boolean).sort().pop() || "";
const nextPassFrom = (a) => { const d = lastPassDate(a); // gap >= (next - start) / 2  <=>  next >= d + (d - start): the earliest next pass waits as long as the project was old at d.
  return d ? new Date(Date.parse(d) + Math.max(0, days(PROJECT_START, d)) * 864e5).toISOString().slice(0, 10) : ""; };
const BANNED_HOSTS = ["12axes", "8values", "politicalcompass", "idrlabs", "polcompball", "sapplyvalues"];

let grandfatheredIds = null;
function grandfathered() {
  if (!grandfatheredIds) {
    try {
      grandfatheredIds = new Set(require("child_process").execSync("git ls-tree --name-only 480478e1 audits/profiles/", { cwd: lib.ROOT })
        .toString().split("\n").filter(Boolean).map((f) => f.replace(/^.*\//, "").replace(/\.json$/, "")));
    } catch { grandfatheredIds = new Set(); }
    // A renamed audit keeps its old id's standing (audits/id-renames.json: new id -> old id).
    const renames = lib.readJson(require("path").join(lib.ROOT, "audits", "id-renames.json")).renames;
    for (const [now, was] of Object.entries(renames)) if (grandfatheredIds.has(was)) grandfatheredIds.add(now);
  }
  return grandfatheredIds;
}

// The committed copy of an audit, to check a pass's edits against it. Read only when the audit can differ from it: a
// draft checked from elsewhere, or a file with uncommitted changes (one git call each per run).
let modified, committedForTests = null;
function committedVersion(id, readFrom) {
  if (committedForTests) return committedForTests(id);
  const path = require("path"), cp = require("child_process");
  const canonical = path.join(PROFILES_DIR, `${id}.json`), rel = path.relative(lib.ROOT, canonical);
  const git = (args) => { try { return cp.execFileSync("git", args, { cwd: lib.ROOT, stdio: ["ignore", "pipe", "ignore"], maxBuffer: 1 << 28 }).toString(); } catch { return ""; } };
  if (!modified) modified = new Set(git(["diff", "--name-only", "HEAD", "--", "audits/"]).split("\n").filter(Boolean));
  if (path.resolve(readFrom) === canonical && !modified.has(rel)) return null;
  const text = git(["show", `HEAD:${rel}`]);
  try { return text ? JSON.parse(text) : null; } catch { return null; }
}

// A person's own books in the local corpora (Brandon, 2026-11-07: audits missed books already on disk): files in
// the maintainer reference library whose name holds the person's full name, and Gutenberg books (selection.tsv)
// whose catalog author is the person (surname, plus birth year or first name). Local to this machine: where the
// corpora aren't present the check is skipped.
let libraryForTests = null, libraryCache;
const fold = (x) => String(x || "").normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
// Either order: "Hannah Arendt - …" or a library's "Arendt, Hannah - …".
const words = (x) => ` ${fold(x).replace(/[^a-z0-9]+/g, " ").trim()} `;
function personBooks(name, born) {
  let lib0 = libraryForTests;
  if (!lib0) {
    if (libraryCache === undefined) {
      const root = require("path").join(require("os").homedir(), ".cache", "political-ideology-atlas", "corpora");
      try {
        const reference = fs.readdirSync(require("path").join(root, "reference", "text"));
        const texts = fs.readdirSync(require("path").join(root, "gutenberg", "text"));
        const byId = new Map(texts.map((f) => [f.split(" ")[0], f]));
        const gutenberg = fs.readFileSync(require("path").join(root, "gutenberg", "selection.tsv"), "utf8").split("\n").filter(Boolean)
          .map((l) => l.split("\t")).filter((r) => byId.has(r[0])).map((r) => ({ file: byId.get(r[0]), authors: r[1] || "" }));
        libraryCache = { reference, gutenberg };
        // Folded once per process, not per person (2026-12-07).
        libraryCache.referenceWords = reference.map((f) => ({ f, w: words(f) }));
        libraryCache.gutenbergFolded = gutenberg.map((b) => ({ file: b.file, a: fold(b.authors) }));
      } catch { libraryCache = null; }
    }
    lib0 = libraryCache;
  }
  if (!lib0) return null;
  const parts = fold(name).split(/\s+/).filter(Boolean), full = parts.join(" "), surname = parts[parts.length - 1], first = parts[0];
  const forms = [words(full), words(`${surname} ${parts.slice(0, -1).join(" ")}`)];
  const refWords = lib0.referenceWords || lib0.reference.map((f) => ({ f, w: words(f) }));
  const gutFolded = lib0.gutenbergFolded || lib0.gutenberg.map((b) => ({ file: b.file, a: fold(b.authors) }));
  const ref = refWords.filter(({ w }) => forms.some((n) => w.includes(n))).map(({ f }) => f);
  const gut = gutFolded.filter(({ a }) => a.startsWith(`${surname},`) && (born ? a.includes(String(born)) : a.includes(first))).map((b) => b.file);
  return [...ref, ...gut];
}

// Rules 6 (Brandon, 2026-11-12: audits stopped at "not in the local corpora"): texts by the person that are known
// to exist, each cited or declined. Project Gutenberg's whole catalog (English texts whose catalog author is the
// person: surname, plus birth year or first name; scripts/gutenberg.js fetches any of them), their Miller Center
// speeches, and whether Voteview has them as a member of Congress. Local to this machine: skipped where the corpora
// aren't present.
let textsForTests = null, textsCache;
function personTexts(name, born) {
  if (textsForTests) return textsForTests;
  const path = require("path"), root = path.join(require("os").homedir(), ".cache", "political-ideology-atlas", "corpora");
  if (textsCache === undefined) {
    try {
      const t = fs.readFileSync(path.join(root, "gutenberg", "raw", "pg_catalog.csv"), "utf8"), rows = []; let row = [], f = "", q = false;
      for (let i = 0; i < t.length; i++) {
        const c = t[i];
        if (q) { if (c === '"') { if (t[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
        else if (c === '"') q = true; else if (c === ",") { row.push(f); f = ""; }
        else if (c === "\n") { row.push(f); rows.push(row); row = []; f = ""; } else if (c !== "\r") f += c;
      }
      const [head, ...rest] = rows, col = (k) => head.indexOf(k);
      const gutenberg = rest.filter((r) => r[col("Language")] === "en" && r[col("Type")] === "Text")
        .map((r) => ({ id: r[col("Text#")], title: r[col("Title")].replace(/\s+/g, " "), authors: r[col("Authors")] }));
      const miller = fs.readFileSync(path.join(root, "millercenter", "speeches.jsonl"), "utf8").split("\n").filter(Boolean)
        .map((l) => { const j = JSON.parse(l); return { speaker: j.speaker, url: j.url, title: j.title }; });
      const members = fs.readFileSync(path.join(root, "voteview", "HSall_members.csv"), "utf8");
      // Folded and indexed once per process, not per person (2026-12-07): Gutenberg authors by the surname before each
      // author's comma, Miller Center speakers folded, Voteview rows by the surname before the bioname's comma.
      const bySurname = new Map();
      for (const b of gutenberg) for (let x of fold(b.authors).split(";")) {
        x = x.trim(); const k = x.split(",")[0];
        if (!bySurname.has(k)) bySurname.set(k, []);
        bySurname.get(k).push({ b, x });
      }
      const memberRows = new Map();
      for (const l of members.split("\n")) { const m = l.match(/^[^"]*"([^",]*),/); if (m) { const k = m[1].toUpperCase(); memberRows.set(k, (memberRows.get(k) || "") + l + "\n"); } }
      textsCache = { gutenberg, miller: miller.map((m) => ({ ...m, folded: fold(m.speaker) })), bySurname, memberRows };
    } catch { textsCache = null; }
  }
  if (!textsCache) return null;
  const parts = fold(name).split(/\s+/).filter(Boolean), surname = parts[parts.length - 1], first = parts[0];
  const hits = new Set((textsCache.bySurname.get(surname) || []).filter(({ x }) => born ? x.includes(String(born)) : x.includes(first)).map(({ b }) => b));
  const gutenberg = textsCache.gutenberg.filter((b) => hits.has(b));
  const miller = textsCache.miller.filter((m) => m.folded === parts.join(" ")).map(({ folded, ...m }) => m);
  const rows = textsCache.memberRows.get(surname.toUpperCase()) || "";
  const voteview = born ? rows.includes(`"${surname.toUpperCase()}, ${first[0].toUpperCase()}${first.slice(1)}`) &&
    new RegExp(`"${surname.toUpperCase()}, [^"]*",[A-Z0-9]*,${born}\\.0,`, "i").test(rows) : false;
  return { gutenberg, miller, voteview };
}

// Rules 6: a source the audit reports it could not get. Notes that say a work was unavailable name it in "notFound",
// with at least two attempts in different places (Brandon, 2026-11-12: one look is not a search). "was not read" says
// what the session left unread, not that a work was out of reach (taiwan-independence-movement, 2026-11-30).
const UNFOUND = /\b(?:not (?:available|accessible|online|found|located|obtainable|digiti[sz]ed|in the local corpora)|unavailable|(?:could|was|were) not (?:be )?(?:found|obtained|accessed|located)|could not (?:be )?read|no (?:online|digital|accessible|full)[- ](?:copy|text|edition|transcript))\b/i;
const STOP = new Set(["the", "and", "his", "her", "their", "from", "with", "that", "this", "were", "which", "into", "over", "about", "speeches", "speech", "text", "texts", "local", "corpora"]);

// The ideology's color entry: the committed one in audits/ideology-colors.json, or, with --dir and none committed, the
// lane's <id>.color.json that scripts/lane.js merges in. Checked here so the session fixes it before integration.
function colorErrors(id) {
  const committed = readJson(require("path").join(lib.ROOT, "audits", "ideology-colors.json"))[id];
  const draftFile = DIR && require("path").resolve(DIR, `${id}.color.json`);
  let entry = committed, where = "audits/ideology-colors.json";
  if (!committed && draftFile && fs.existsSync(draftFile)) {
    where = `${id}.color.json`;
    try { const c = readJson(draftFile); entry = c[id] || c; } catch (e) { return [`${where}: invalid JSON: ${e.message}`]; }
  }
  if (!entry) return [];
  if (!Array.isArray(entry.colors) || entry.colors.some((c) => !/^#[0-9a-f]{6}$/i.test((c && c.hex) || "")))
    return [`${where}: "colors" must be a list of { "name", "hex": "#rrggbb" }`];
  if (lib.onlyNeutralColors(entry)) return [`${where}: colors are only grey, black or white; add a real color`];
  return [];
}

// The key figure and key works (audits/PROMPT_IDEAS.md section 2), checked in a full validation.
function keyFigureChecks(a, id, sources, errors, warnings) {
  // The person most associated with the ideology, shown as "Key figure" ("Key figures" on an older audit that lists several).
  // The key figure and key works (audits/PROMPT_IDEAS.md): their names and evidence are checked by coatrack-check.js; here,
  // what the ideology page shows. A pass gives each figure a role and Wikipedia article; figures moved over from the
  // old "authors" list (2026-11-21) get theirs at their next pass.
  const WIKI = /^https:\/\/en\.wikipedia\.org\/wiki\/\S+$/;
  if (!PEOPLE) for (const key of ["keyFigures", "keyWorks"]) if (a[key] !== undefined && !Array.isArray(a[key])) errors.push(`"${key}" must be a list`);
  if (!PEOPLE && Array.isArray(a.keyFigures)) for (const [i, f] of a.keyFigures.entries()) {
    if (!f || typeof f !== "object") { errors.push(`keyFigures[${i}]: must be { "first", "last", "role", "wikipedia", "evidence": [{ "source", "quote" }, ...] }`); continue; }
    if (f.wikipedia !== undefined && !WIKI.test(f.wikipedia)) errors.push(`keyFigures[${i}]: wikipedia must be an en.wikipedia.org article URL`);
    if (AS_CURRENT || DIR) { if (!f.role) errors.push(`keyFigures[${i}]: needs a one-line "role"`); if (!f.wikipedia) errors.push(`keyFigures[${i}]: needs its "wikipedia" article`); }
    // One entry per person (the page lists each entry); one quote is evidence enough.
    const who = (x) => [x.first, x.last].map((t) => String(t || "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim()).join("|");
    const j = a.keyFigures.findIndex((x) => x && typeof x === "object" && who(x) === who(f));
    if (j < i) errors.push(`keyFigures[${i}]: ${f.first} ${f.last} is already keyFigures[${j}]; list each person once`);
  }
  if (!PEOPLE && Array.isArray(a.keyWorks)) for (const [i, w] of a.keyWorks.entries()) {
    if (!w || typeof w !== "object" || !w.title) { errors.push(`keyWorks[${i}]: must be { "title", "author", "wikipedia", "evidence": [{ "source", "quote" }, ...] } (and "authorWikipedia" if the author has an article, "work" if you cite it)`); continue; }
    const src = w.work === undefined ? null : sources.find((s) => s.id === w.work);
    if (w.work !== undefined && !src) errors.push(`keyWorks[${i}]: unknown source '${w.work}' in "work"`);
    else if (src && src.kind !== "primary" && src.kind !== "program") errors.push(`keyWorks[${i}]: "work" must be the work itself, a primary or program source (${w.work} is ${src.kind})`);
    for (const k of ["wikipedia", "authorWikipedia"]) if (w[k] != null && !WIKI.test(w[k])) errors.push(`keyWorks[${i}]: ${k} must be an en.wikipedia.org article URL`);
    // A cited copy gives the page its link and author; without one, a pass gives the work both (audits/PROMPT_IDEAS.md).
    if ((AS_CURRENT || DIR) && !src) { if (!w.author) errors.push(`keyWorks[${i}]: needs its "author"`); if (w.wikipedia === undefined) errors.push(`keyWorks[${i}]: needs "wikipedia", the work's own article, or null if it has none`); }
  }
}

// Returns { errors, warnings, excluded, coatrack, sources }. "excluded" is not an error: a notIdeasOfWhatSocietyShouldBe
// record, finished and left off the site. Whether an audit is placed on every dividing line (the uncertainty rule) is
// not checked here: the build decides that, and the auditor goes as far as the record allows either way (Brandon,
// 2026-11-24: "we don't need to pass it to the agent, it should be going as far as it can").
// "coatrack" lists the errors (also in "errors") from the coatrack check: fixed in the audit, not by redoing it.
function validate(id) {
  const errors = [];
  const warnings = [];
  const excluded = [];
  const coatrackErrors = [];
  const p = profilePath(id);
  if (!fs.existsSync(p)) return { errors: [`missing ${p}`], warnings, excluded, coatrack: coatrackErrors };
  let a;
  try { a = readJson(p); } catch (e) { return { errors: [`invalid JSON: ${e.message}`], warnings, excluded, coatrack: coatrackErrors }; }
  if (AS_CURRENT) a = { ...a, rules: CURRENT_RULES };
  // A lane draft (--dir) carries no "rules" or "auditedAt" while its session runs: they are the driver's, kept aside
  // with the model fields (scripts/lane.js hidePass; Brandon, 2026-11-28). It is checked as today's pass under today's rules.
  if (DIR && a.rules === undefined && a.auditedAt === undefined) a = { ...a, rules: CURRENT_RULES, auditedAt: new Date().toISOString().slice(0, 10) };

  const entry = catalogEntry(id);
  if (!entry) errors.push(`id '${id}' is not in audits/catalog.json`);

  // The first check (audits/PROMPT_IDEAS.md): an entry that isn't an ideology the test can place gets a
  // short record instead of an audit. It's finished, and excluded like an uncertainty failure.
  if (!PEOPLE && a.notIdeasOfWhatSocietyShouldBe !== undefined) {
    // { "reason": one of NOT_IDEAS_REASONS, "explanation": "..." }.
    const n = a.notIdeasOfWhatSocietyShouldBe;
    if (!n || !NOT_IDEAS_REASONS.includes(n.reason)) errors.push(`"notIdeasOfWhatSocietyShouldBe.reason" must be one of ${NOT_IDEAS_REASONS.join(", ")}`);
    else if (typeof n.explanation !== "string" || n.explanation.trim().length < 20) errors.push('"notIdeasOfWhatSocietyShouldBe.explanation" needs at least a sentence');
    const src = Array.isArray(a.sources) ? a.sources : [];
    if (!src.length || src.some((x) => !/^https?:\/\/\S+$/.test(x.url || ""))) errors.push('"notIdeasOfWhatSocietyShouldBe" needs at least one source with an http(s) url');
    // An article that talks about the entry's "ideas" holds ideas (Brandon, 2026-11-06): no DOES_NOT_INCLUDE_IDEAS
    // then; audit it. Reads the cached page (validate.js main fetches it first).
    if (n && n.reason === "DOES_NOT_INCLUDE_IDEAS" && entry) {
      const text = lib.articleText(entry);
      const hits = text ? (text.match(/\bideas\b/gi) || []).length : 0;
      if (hits) errors.push(`DOES_NOT_INCLUDE_IDEAS not allowed: its Wikipedia article (${lib.articleTitle(entry)}) says "ideas" ${hits} time${hits > 1 ? "s" : ""}; audit it in full`);
    }
    // A valid record is finished and excluded, not an error: it goes in "excluded", which the lane never hands a session to fix.
    return { errors, warnings, excluded: errors.length ? [] : [`not ideas of what society should be: ${n.reason}: ${n.explanation}`], coatrack: [] };
  }
  if (a.id !== id) errors.push(`"id" is '${a.id}', expected '${id}'`);
  if (!PEOPLE) errors.push(...colorErrors(id));
  // An old audit passes the checks of the rules it was written under, not the current ones (a pass at "rules" 3
  // predates the coatrack rule and the source-tie check): say so first, so a pass isn't read as meeting today's rules.
  if ((a.rules || 0) < CURRENT_RULES) {
    warnings.push(`old audit: written under ${a.rules ? `rules ${a.rules}` : "no rules version"} (current ${CURRENT_RULES}), so later rules aren't checked here`);
  }
  for (const f of PEOPLE ? ["name", "auditedAt", "summary", "role"] : ["name", "auditedAt", "summary", "scope"]) {
    if (typeof a[f] !== "string" || !a[f].trim()) errors.push(`"${f}" must be a non-empty string`);
  }
  // A merged audit (two models researched independently) lists every model id.
  const isId = (s) => typeof s === "string" && !!s.trim();
  // A lane draft (--dir) carries neither while its session runs: the driver keeps them aside and puts them back after
  // (scripts/lane.js hidePass; Brandon, 2026-11-28), and validates the draft with them before it's integrated.
  const passFieldsAside = DIR && a.auditor === undefined && a.passes === undefined;
  if (!passFieldsAside && !(isId(a.auditor) || (Array.isArray(a.auditor) && a.auditor.length && a.auditor.every(isId)))) {
    errors.push('"auditor" must be a model id or a non-empty list of model ids');
  }
  // A merged audit also lists each independent pass, so a model that already audited someone isn't
  // sent to audit them again (one model can appear twice, e.g. a redo of a search-starved pass).
  if (!passFieldsAside && (Array.isArray(a.auditor) || a.passes !== undefined)) {
    const passes = Array.isArray(a.passes) ? a.passes : [];
    if (!passes.length || passes.some((p) => !isId(p.auditor) || !/^\d{4}-\d{2}-\d{2}$/.test(p.auditedAt || ""))) {
      errors.push('"passes" must list every audit pass as { "auditor": model id, "auditedAt": "YYYY-MM-DD" }');
    } else {
      for (const m of [].concat(a.auditor)) if (!passes.some((p) => p.auditor === m)) errors.push(`"passes" has no pass by ${m}`);
      // A later pass comes at least half the project's age after the previous one (Brandon, 2026-11-07: the same audits
      // were re-audited several times within days; fixed 14 days, then half the project's age the same day).
      // Passes from REAUDIT_FROM on; earlier ones stand as they are.
      // The gap paces normal runs; it doesn't block development: a pass the maintainer merges early carries
      // "gapException": "<why> (<maintainer>, <date>)" and is exempt (Brandon, 2026-11-08, the Democratic socialism test).
      const sorted = [...passes].sort((x, y) => x.auditedAt.localeCompare(y.auditedAt));
      const dates = sorted.map((p) => p.auditedAt), last = dates[dates.length - 1], prev = dates[dates.length - 2];
      const excepted = typeof sorted[sorted.length - 1].gapException === "string" && sorted[sorted.length - 1].gapException.trim().length >= 10;
      if (prev && !excepted && last >= REAUDIT_FROM && days(prev, last) < days(PROJECT_START, last) / 2) {
        errors.push(`"passes": a later pass comes at least ${reauditGap(last)} days (half the project's age) after the previous one (${prev}); this one is dated ${last}`);
      }
    }
  }

  if (a.wikipedia !== null && !/^https:\/\/en\.wikipedia\.org\/wiki\/\S+$/.test(a.wikipedia || "")) {
    errors.push('"wikipedia" must be an en.wikipedia.org article URL or null');
  }
  const reading = Array.isArray(a.furtherReading) ? a.furtherReading : [];
  if (!PEOPLE && (reading.length < 2 || reading.length > 4)) errors.push(`"furtherReading" needs 2 to 4 items, has ${reading.length}`);
  for (const r of reading) {
    if (!r.title || !/^https?:\/\/\S+$/.test(r.url || "")) errors.push(`furtherReading item needs a title and an http(s) url`);
  }

  const sources = Array.isArray(a.sources) ? a.sources : [];
  // The coatrack check: the sources have to discuss the ideology (scripts/coatrack-check.js). Strict for audits that list
  // "aliases" (required from 2026-11-06); a warning for older audits.
  if (!PEOPLE) {
    // Audits committed before the check (480478e1) only get warnings (adding aliases to one later
    // doesn't change that); every audit written after it, or with a pass dated 2026-11-06 on, is held to it.
    // The latest pass decides: a later pass is written under today's checks.
    const recentPass = lastPassDate(a) >= "2026-11-06";
    const strict = AS_CURRENT || recentPass || !grandfathered().has(id);
    if (a.aliases === undefined && strict) errors.push('"aliases" is required: other names the defining sources use for the subject ([] for none)');
    // Evidence for aliases, the key figure and key works is required from 2026-11-06 on (older audits get it at their next pass).
    const coatrack = require("./coatrack-check").check(id, a, { strict: AS_CURRENT || recentPass, pass: AS_CURRENT || !!DIR });
    const { problems, unchecked } = coatrack;
    // A lane draft's commands name its folder: without --dir, tie-source.js and drop-source.js read (and drop-source.js
    // writes) the published audit (Brandon, 2026-11-29).
    const withDir = (pr) => DIR ? pr.replace(/`(node scripts\/(?:tie|drop)-source\.js [^`]*)`/g, (_, c) => `\`${c} --dir ${require("path").relative(lib.ROOT, require("path").resolve(DIR))}\``) : pr;
    const found = problems.map((pr) => `sources: ${withDir(pr)}`);
    if (unchecked.length) found.push(`sources: ${unchecked.join(", ")} have no saved copy in scratchpad/sources/${id}/ to check (save every source you cite)`);
    (strict ? coatrackErrors : warnings).push(...found);
    if (strict) errors.push(...found);
    for (const pr of coatrack.warnings) warnings.push(`sources: ${pr}`);
  }
  const sourceIds = new Set();
  const sourceById = new Map(sources.map((s) => [s.id, s]));
  for (const s of sources) {
    if (sourceIds.has(s.id)) errors.push(`duplicate source id ${s.id}`);
    sourceIds.add(s.id);
    // A person's source tagged "secondary" (tupac-shakur, kanye-west, 2026-12-09: refused without a reason): say what to use.
    if (PEOPLE && s.kind === "secondary") errors.push(`source ${s.id}: kind "secondary" is for ideologies only; for a person use "scholarly" (a press, NGO or scholarly report, or a biography, of what they did or said), "primary" (their own text or an official record), "reference" or "program", and tag "evidence": "action" or "words" for what it records (the tier is ranked from that, PROMPT_PEOPLE.md "Source priority")`);
    else if (!KINDS.includes(s.kind)) errors.push(`source ${s.id}: kind must be one of ${KINDS.join(", ")}`);
    if (!/^https?:\/\/\S+$/.test(s.url || "")) errors.push(`source ${s.id}: url must be an http(s) URL`);
    else if (BANNED_HOSTS.some((h) => new URL(s.url).host.includes(h))) errors.push(`source ${s.id}: political-quiz sites are not allowed`);
    if (!s.title) errors.push(`source ${s.id}: missing title`);
  }
  // An audit with no defining source is no error (Brandon, 2026-11-29: "remove the check that prevents an audit from going
  // to the site just because it can't find sources"): it publishes with the answers its sources support, if any.
  // Wikipedia is no source at all (Brandon, 2026-11-29), and a listed one is no error here: scripts/cleanup.js removes it
  // (dropWikipedia) before and after a lane session and when an audit is integrated.

  const answers = a.answers || {};
  const statements = allStatements();
  const active = statements.filter((s) => !isCandidate(s));
  // Answers only to statements in the bank: a dropped or renamed statement's answers are removed
  // (scripts/drop-answers.js, Brandon, 2026-11-18; in a draft scripts/cleanup.js, 2026-11-26, so they are no error
  // here), and nothing else in the audit names it any more (2026-11-19).
  const inBank = new Set(statements.map((s) => s.id));
  const retiredRe = lib.retiredRe();
  const inBankOnly = { ...a, answers: Object.fromEntries(Object.entries(answers).filter(([k]) => inBank.has(k))) };
  const named = retiredRe ? [...new Set(JSON.stringify(inBankOnly).match(retiredRe) || [])] : [];
  if (named.length) errors.push(`names statements no longer in the bank: ${named.join(", ")}; a dropped statement leaves no trace in an audit, so remove each mention (a list item, or the clause about it)`);
  const unansweredIds = [];
  for (const st of statements) {
    const ans = answers[st.id];
    // Every statement in the bank gets an answer, candidate or active: promotion only decides what the
    // matching uses, never whether an audit is complete (Brandon, 2026-11-18).
    if (!ans) { if (AS_CURRENT) unansweredIds.push(st.id); else errors.push(`no answer for '${st.id}'`); continue; }
    // Answers carry no confidence (Brandon, 2026-11-26: it changed no result): scripts/cleanup.js removes one.
    // A null carries no reason (Brandon, 2026-11-26): silence is not a position, and a reason for one ("the sources
    // record no position") is a claim about silence that the next pass read as settled. Political moderate's 598 did.
    // Not an error: scripts/cleanup.js empties them before an audit is integrated.
    if (ans.value === null) continue;
    if (![-2, -1, 0, 1, 2].includes(ans.value)) errors.push(`${st.id}: value must be an integer from -2 to 2 or null`);
    if (!ans.rationale || ans.rationale.trim().length < 20) errors.push(`${st.id}: rationale missing or too short`);
    if (!Array.isArray(ans.sources) || ans.sources.length === 0) errors.push(`${st.id}: cite at least one source`);
    else for (const sid of ans.sources) if (!sourceIds.has(sid)) errors.push(`${st.id}: unknown source '${sid}'`);
    // A rationale that names a source the answer doesn't cite rested on it unchecked (Brandon, 2026-11-27: four
    // socialist-oriented-market-economy answers named a Wikipedia article only in their rationales, so the Wikipedia
    // check, which reads "sources", passed them for six weeks). Ids with a digit only: people audits use words such as
    // "family" as ids. An error in a draft, so scripts/cleanup.js nullFailing nulls the answer before a lane session; a
    // warning on published audits until their next pass.
    if (Array.isArray(ans.sources)) {
      const named = [...sourceIds].filter((sid) => /\d/.test(sid) && !ans.sources.includes(sid) && new RegExp(`(?<![\\w-])${sid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(ans.rationale || ""));
      if (named.length) (AS_CURRENT || DIR ? errors : warnings).push(`${st.id}: rationale names ${named.join(", ")}, which the answer doesn't cite: add ${named.length > 1 ? "them" : "it"} to "sources" if the answer rests on ${named.length > 1 ? "them" : "it"}, or take ${named.length > 1 ? "them" : "it"} out of the rationale`);
    }
    // Wikipedia is a tertiary source (audits/AUDIT_RULES.md section 2; Brandon, 2026-11-25): it finds evidence, it
    // isn't evidence, so no answer cites it; cite the source it cites. An error from rules 7 on, a warning before.
    if (Array.isArray(ans.sources)) for (const sid of ans.sources) {
      const src = sourceById.get(sid);
      if (src && isWikipediaUrl(src.url)) (AS_CURRENT || (a.rules || 0) >= 7 ? errors : warnings).push(`${st.id}: cites ${sid}, a Wikipedia article: Wikipedia is a tertiary source, so cite the source it cites for this, or answer null`);
    }
  }
  if (unansweredIds.length) errors.push(`${unansweredIds.length} statements have no answer yet (added since this audit); an audit answers every statement`);
  // Rules 3 has no inferences, so a rationale has no reason to mention one, not even to deny it: it states the evidence
  // (Brandon, 2026-11-08, after "rather than an inference" read as a confession).
  const INFERENCE = /\b(inferred|inferring|by inference|an inference|inferences?)\b/i;
  const mentionsInference = [];
  for (const st of statements) {
    const ans = answers[st.id];
    if (!ans?.rationale) continue;
    if (a.rules >= 3 && ans.value !== null && INFERENCE.test(ans.rationale)) mentionsInference.push(st.id);
  }
  if (mentionsInference.length) errors.push(`${mentionsInference.join(", ")}: rationale mentions inference; rules 3 has none: state the evidence that settles the statement, and don't say whether it is an inference (or answer null if there is none)`);
  // Every answer needs evidence (no inferences, for every subject since rules 3; Brandon 2026-11-08, after the check
  // had covered living people only): an answer whose rationale says it is inferred, or that nothing records the
  // position, is "no known position" instead.
  const NO_EVIDENCE = /\b(inferred|by inference|no record of|no source (states|says|addresses)|no known (statement|position))\b/i;
  {
    const guessed = statements.filter((st) => answers[st.id] && answers[st.id].value !== null && NO_EVIDENCE.test(answers[st.id].rationale || "")).map((st) => st.id);
    if (guessed.length) errors.push(`${guessed.join(", ")}: the rationale says there's no evidence of this position, so answer null (no known position)`);
  }
  // Audits under the shared rules (audits/AUDIT_RULES.md, "rules": 2): an inference is marked, so
  // the uncertainty rule can leave it out, and Wikipedia alone is no evidence.
  if (a.rules >= lib.RULES) {
    const INFERRED = /\b(inferred|by inference|an inference)\b/i;
    const unmarked = statements.filter((st) => answers[st.id] && answers[st.id].value !== null
      && INFERRED.test(answers[st.id].rationale || "") && !/\bnot (contested|speculative)\b/i.test(answers[st.id].rationale)
      && !/^Inferred:/.test(answers[st.id].rationale)).map((st) => st.id);
    if (unmarked.length) errors.push(`${unmarked.join(", ")}: an inferred answer's rationale begins "Inferred:"`);
    // Wikipedia, OnTheIssues and similar compilations are only a way to find evidence (AUDIT_RULES.md).
    const onlyFrom = (pattern) => {
      const ids = new Set(sources.filter((s) => pattern.test(s.url || "")).map((s) => s.id));
      return statements.filter((st) => answers[st.id] && answers[st.id].value !== null && !/^Inferred:/.test(answers[st.id].rationale || "")
        && (answers[st.id].sources || []).length && answers[st.id].sources.every((sid) => ids.has(sid))).map((st) => st.id);
    };
    const wikiOnly = onlyFrom(/wikipedia\.org/i);
    if (wikiOnly.length) errors.push(`${wikiOnly.join(", ")}: Wikipedia is only a way to find evidence; cite the source it cites`);
    const compiledOnly = onlyFrom(/ontheissues\.org|wikipedia\.org/i).filter((id) => !wikiOnly.includes(id));
    if (compiledOnly.length) errors.push(`${compiledOnly.join(", ")}: OnTheIssues is only a way to find evidence; cite the source it cites`);
  }
  // Rules 3 has no inferences: every answer is stated or null (audits/AUDIT_RULES.md, section 3).
  if (a.rules >= 3) {
    const inferred = statements.filter((st) => answers[st.id] && /^Inferred:/.test(answers[st.id].rationale || "")).map((st) => st.id);
    if (inferred.length) errors.push(`${inferred.join(", ")}: rules 3 has no inferences; answer from a stated position that settles the statement, or null`);
  }
  // Rules 4 (Brandon, 2026-11-07). AUDIT_RULES.md states only the principle ("Record over words": where the
  // subject has a record on a statement it answers alone, and words never set aside an action); the mechanics
  // live here, and each error message says how to fix it.
  // - Every source of a person has "evidence": "action" when it records what the subject did (votes, laws, orders, acts,
  //   policies, or a report that they happened), "words" when it records what they said or wrote (speeches,
  //   interviews, books, posts, programmes, a summary of their views). A source holding both (a day of the
  //   Congressional Record with a speech and a roll call) is listed twice, once per kind.
  // - An answer (not null) never cites both kinds: the actions answer alone.
  // - A null cites nothing ("sources": []): it is no known position, and a source next to it would read as evidence
  //   of silence (Brandon, 2026-11-18), and no reason (above). scripts/cleanup.js empties a null's sources (2026-11-26);
  //   one citing an action is an error here, since the action usually answers the statement.
  // - An answer has no "reviewHistory": git keeps every version (Brandon, 2026-11-26: nothing in an audit read it,
  //   and the audits format answers one per line so `git log` finds a statement's versions). scripts/cleanup.js removes it.
  // Only people have a record: an ideology doesn't act, so its sources all count as words (Brandon, 2026-11-23).
  const ev = new Map(sources.map((s) => [s.id, PEOPLE ? s.evidence : "words"]));
  const kinds = (ids, k) => (Array.isArray(ids) ? ids : []).filter((sid) => ev.get(sid) === k);
  if (a.rules >= 4) {
    if (PEOPLE) for (const s of sources) if (!EVIDENCE.includes(s.evidence)) errors.push(`source ${s.id}: "evidence" must be one of ${EVIDENCE.join(", ")}`);
    for (const st of statements) {
      const x = answers[st.id];
      if (!x) continue;
      const cited = Array.isArray(x.sources) ? x.sources : [];
      if (x.value !== null) {
        const action = kinds(cited, "action"), words = kinds(cited, "words");
        if (action.length && words.length) errors.push(`${st.id}: cites actions (${action.join(", ")}) and words (${words.join(", ")}); record over words: answer from the actions alone and drop the words`);
        continue;
      }
      const action = kinds(cited, "action");
      if (action.length) errors.push(`${st.id}: null cites an action (${action.join(", ")}): an action on the statement answers it, so answer from it (or don't cite it here if it is about another question)`);
    }
  }
  const nullings = (Array.isArray(a.reviews) ? a.reviews : []).filter((r) => r && r.kind === "nulling");
  for (const r of nullings) if (!isId(r.reviewer) || !/^\d{4}-\d{2}-\d{2}$/.test(r.reviewedAt || "") || !(Number.isInteger(r.nulled) && r.nulled > 0)) {
    errors.push('a "nulling" review is { "kind": "nulling", "reviewer": who nulled, "reviewedAt": "YYYY-MM-DD", "nulled": how many answers }');
  }
  // A source dropped from an answer takes its claims with it: a pass that drops one and keeps the rationale word for
  // word, still naming it, left the claims in (trotskyism, 2026-11-23: the ISO programme, untied, dropped from 59
  // answers whose rationales still gave its position). Checked against the committed answer.
  const before = committedVersion(id, p);
  if (before && before.answers) {
    const byId = new Map(sources.map((s) => [s.id, s]));
    for (const st of statements) {
      const x = answers[st.id], old = before.answers[st.id];
      if (!x || !old || x.value === null || old.value === null || old.rationale !== x.rationale || !Array.isArray(old.sources)) continue;
      const cited = (x.sources || []).map((sid) => byId.get(sid)).filter(Boolean);
      for (const sid of old.sources.filter((sid) => !(x.sources || []).includes(sid) && byId.has(sid))) {
        const left = require("./coatrack-check").namesLeft(x.rationale, byId.get(sid), cited);
        if (left.length) errors.push(`${st.id}: source ${sid} was dropped but the rationale still names it ("${left.join('", "')}"), word for word as before: rewrite it from the sources it cites, without ${sid}'s claims, and change the value if it rested on them`);
      }
    }
  }
  const declinedForm = (d) => d && typeof d === "object" && typeof d.library === "string" && d.file === undefined ? { ...d, file: d.library } : d;
  // Rules 5, people: every one of the person's own books in the local library is read and cited (a source with
  // "library": its file name) or declined in "booksNotUsed": [{ "file", "reason" }] (e.g. a critic's book that
  // only names them). Each error names the book.
  if (PEOPLE && a.rules >= 5) {
    const entry0 = catalogEntry(id) || {};
    const books = personBooks(a.name || entry0.name, entry0.born);
    if (books) {
      const cited = new Set(sources.map((s) => s.library).filter(Boolean));
      // "library" is read as "file" ({"library": "<file>", "reason"}: arnold-schwarzenegger, kurt-vonnegut, 2026-12-09/10).
      const declined = Array.isArray(a.booksNotUsed) ? a.booksNotUsed.map(declinedForm) : [];
      for (const [i, d] of declined.entries()) {
        const why = !d || typeof d !== "object" ? `is ${typeof a.booksNotUsed[i] === "string" ? "a bare string" : "not an object"}` : !(typeof d.file === "string" || d.gutenberg !== undefined || Array.isArray(d.urls) || typeof d.corpus === "string") ? `has none of the keys "file", "gutenberg", "urls", "corpus" (it has ${Object.keys(d).filter((k) => k !== "reason").join(", ") || "none"})` : typeof d.reason !== "string" || d.reason.trim().length < 20 ? 'has no "reason" of 20 characters or more' : null;
        if (why) errors.push(`"booksNotUsed"[${i}] ${why}: entries are { "file": the library file name (or "gutenberg": id or [ids], "urls": [...], "corpus": "voteview"), "reason": why it is not used (a sentence of 20 characters or more) }`);
      }
      // A Gutenberg file ("19942 Voltaire - Candide.txt") is also declined by its id: {"gutenberg": 19942, "reason"}
      // (jean-jacques-rousseau, kurt-vonnegut, 2026-12-10: the id form cleared the Gutenberg error, not this one).
      const gid = (f) => (/^(\d+) /.exec(f) || [])[1];
      const declinedById = (f) => gid(f) && declined.some((d) => d && d.gutenberg !== undefined && [].concat(d.gutenberg).flatMap((x) => String(x).split(/[\s,;]+/)).includes(gid(f)));
      for (const f of books) if (!cited.has(f) && !declined.some((d) => d && d.file === f) && !declinedById(f)) {
        errors.push(`book in the local library not used: "${f}": read it and cite it (a source with "library": "${f}"), or list it in "booksNotUsed" with the reason`);
      }
    }
  }
  // Rules 6, people: every text known to exist by them (personTexts) is cited or declined in "booksNotUsed", which
  // also takes { "gutenberg": id or [ids] }, { "urls": [Miller Center speech URLs] } or { "corpus": "voteview" }.
  if (PEOPLE && a.rules >= 6) {
    const entry0 = catalogEntry(id) || {};
    const known = personTexts(a.name || entry0.name, entry0.born);
    if (known) {
      const declined = Array.isArray(a.booksNotUsed) ? a.booksNotUsed.map(declinedForm).filter((d) => d && typeof d.reason === "string" && d.reason.trim().length >= 20) : [];
      // Ids may come as numbers, strings or one string "1, 2" (rousseau, 2026-12-10: gutenberg entries not counted).
      const has = (d, k, v) => [].concat(d[k] === undefined ? [] : d[k]).flatMap((x) => String(x).split(/[\s,;]+/)).includes(String(v));
      const gutCited = (gid) => sources.some((s) => (s.library && String(s.library).startsWith(`${gid} `)) || new RegExp(`gutenberg\\.org/(?:ebooks|files|cache/epub)/${gid}(?:\\D|$)`).test(s.url || ""))
        || declined.some((d) => has(d, "gutenberg", gid) || (typeof d.file === "string" && d.file.startsWith(`${gid} `)));
      const missingG = known.gutenberg.filter((b) => !gutCited(b.id));
      if (missingG.length) errors.push(`Project Gutenberg has ${missingG.length} text${missingG.length > 1 ? "s" : ""} by them not cited or declined: ${missingG.slice(0, 12).map((b) => `${b.id} "${b.title.slice(0, 60)}"`).join(", ")}${missingG.length > 12 ? ", …" : ""}. Fetch with node scripts/gutenberg.js <id>, read, and cite it (a source with "library": its file), or decline it in "booksNotUsed" as { "gutenberg": <id or [ids]>, "reason" }`);
      const norm = (u) => String(u || "").replace(/\/+$/, "");
      const urls = new Set(sources.map((s) => norm(s.url)));
      const missingM = known.miller.filter((m) => !urls.has(norm(m.url)) && !declined.some((d) => [].concat(d.urls || []).map(norm).includes(norm(m.url))));
      if (missingM.length) errors.push(`${missingM.length} Miller Center speech${missingM.length > 1 ? "es" : ""} by them not cited or declined: ${missingM.slice(0, 8).map((m) => m.title).join("; ")}${missingM.length > 8 ? "; …" : ""}. Read them (node tools/miller.js in the corpora) and cite each one used, or decline the rest in "booksNotUsed" as { "urls": [...], "reason" }`);
      if (known.voteview && !sources.some((s) => /voteview/i.test(`${s.url || ""} ${s.title || ""}`)) && !declined.some((d) => d.corpus === "voteview"))
        errors.push('Voteview lists them as a member of Congress: search their roll calls (node tools/voteview.js in the corpora) and cite them, or decline in "booksNotUsed" as { "corpus": "voteview", "reason" }');
    }
  }
  // Rules 6, every audit: a work the notes call unavailable is listed in "notFound" as
  // { "work", "tried": [{ "where", "how" }, ...] } with at least two attempts in different places.
  if (a.rules >= 6) {
    const nf = a.notFound === undefined ? [] : a.notFound;
    if (!Array.isArray(nf)) errors.push('"notFound" must be a list of { "work", "tried": [{ "where", "how" }] }');
    else {
      for (const [i, e] of nf.entries()) {
        const tried = e && Array.isArray(e.tried) ? e.tried.filter((t) => t && typeof t.where === "string" && t.where.trim() && typeof t.how === "string" && t.how.trim().length >= 10) : [];
        const places = new Set(tried.map((t) => t.where.trim().toLowerCase()));
        if (!e || typeof e !== "object") errors.push(`notFound[${i}] is ${typeof e === "string" ? "text" : "not an object"}: write { "work": "<the work looked for>", "tried": [{ "where": "<place>", "how": "<what was done there, 10+ characters>" }, ...] } (at least two places)`);
        else if (typeof e.work !== "string" || e.work.trim().length < 5) errors.push(`notFound[${i}]: "work" names the work looked for: write { "work": "<the work looked for>", "tried": [{ "where": "<place>", "how": "<what was done there, 10+ characters>" }, ...] } (at least two places)`);
        else if (!Array.isArray(e.tried)) errors.push(`notFound[${i}] ("${e.work.slice(0, 60)}"): "tried" must be a list of { "where": "<place>", "how": "<what was done there, 10+ characters>" }, at least two in different places${typeof e.tried === "string" ? " (it is text now)" : ""}`);
        else if (places.size < 2) errors.push(`notFound[${i}] ("${e.work.slice(0, 60)}"): ${places.size} place tried; try a second place before calling it unavailable ("tried": at least two { "where", "how" } in different places)`);
      }
      const words = (x) => (String(x).toLowerCase().match(/[a-z0-9]{4,}/g) || []).filter((w) => !STOP.has(w));
      const covered = (sentence) => nf.some((e) => e && words(e.work).some((w) => sentence.toLowerCase().includes(w)));
      const sentences = String(a.notes || "").split(/(?<=[.;])\s+/).filter((x) => UNFOUND.test(x) && !covered(x));
      for (const x of sentences) errors.push(`notes call a source unavailable: "${x.trim().slice(0, 160)}". List the work in "notFound" with at least two places tried, or find it`);
    }
  }
  // Rules 7 (Brandon, 2026-11-12): a 0 is a split within actions or within words. Source tags can't see a split
  // inside one source (a biography recording both a speech and a law), so the rationale is read too: a 0 that
  // names both something said and something done is words against actions, which the actions decide.
  if (PEOPLE && a.rules >= 7) {
    const SAID = /\b(said|says|saying|wrote|writes|written|argued|argues|arguing|stated|speech|speeches|praised|critici[sz]ed|denounced|interview|told|essay|pamphlet|called for|calls for|urged|urges|insisted|warned|rhetoric|manifesto|the green book)\b/i;
    const DONE = /\b(voted|votes|signed(?! (?:an? |the )?(?:open )?(?:letter|petition|statement|pledge))|enacted|decreed|decree|vetoed|veto|ordered|nationali[sz]ed|abolished|banned|imprisoned|executed|implemented|appointed|deported|expelled|invaded|annexed|legislated|cosponsored|sponsored|passed (?:a|the) (?:law|bill|act))\b/i;
    for (const [sid, x] of Object.entries(inBankOnly.answers)) {
      if (!x || x.value !== 0) continue;
      const w = (x.rationale || "").match(SAID), d = (x.rationale || "").match(DONE);
      if (w && d) errors.push(`${sid}: a 0 whose rationale sets words ("${w[0]}") against actions ("${d[0]}"); record over words: that is no split, answer from the actions. (If "${w[0]}" only names what a source says, reword the rationale.)`);
    }
  }
  keyFigureChecks(a, id, sources, errors, warnings);
  // Defining positions no statement captures (audits/statements/STANDARD.md).
  if (!PEOPLE && a.missingStatements === undefined) warnings.push('no "missingStatements" (list defining positions the statements miss, or [] if none)');
  else if (!PEOPLE && !Array.isArray(a.missingStatements)) errors.push('"missingStatements" must be a list');
  else if (!PEOPLE) for (const [i, m] of a.missingStatements.entries()) {
    if (typeof m.text !== "string" || m.text.trim().length < 10) errors.push(`missingStatements[${i}]: text missing or too short`);
    if (![-2, -1, 1, 2].includes(m.value)) errors.push(`missingStatements[${i}]: value must be -2, -1, 1 or 2`);
    if (typeof m.rationale !== "string" || m.rationale.trim().length < 20) errors.push(`missingStatements[${i}]: rationale missing or too short`);
    if (!Array.isArray(m.sources) || !m.sources.length) errors.push(`missingStatements[${i}]: needs at least one source`);
    else for (const sid of m.sources) if (!sourceIds.has(sid)) errors.push(`missingStatements[${i}]: unknown source '${sid}'`);
    // Rule of two (audits/PROMPT_IDEAS.md section 6): at least two verbatim passages from separate places.
    // Entries written before the rule have no "quotes" field: a warning, so old audits still validate.
    const quotes = Array.isArray(m.quotes) ? m.quotes.filter((q) => q && typeof q.text === "string" && q.text.trim()).length : null;
    if (!m.addedAs && !m.declined) {
      if (quotes === null) warnings.push(`missingStatements[${i}]: no "quotes" (rule of two: at least two verbatim passages from separate places)`);
      else if (quotes < 2) errors.push(`missingStatements[${i}]: ${quotes} quote(s); the rule of two needs at least two from separate places, or drop the entry`);
    }
  }

  // Not errors, but signs of a lazy audit worth a look.
  const vals = active.map((s) => answers[s.id]).filter(Boolean);
  const zeros = vals.filter((x) => x.value === 0).length;
  if (zeros > active.length * 0.3) warnings.push(`${zeros} neutral answers (over 30%)`);
  return { errors, warnings, excluded, coatrack: coatrackErrors, sources: [...sources, ...reading.map((r, i) => ({ id: `reading${i + 1}`, url: r.url })),
    ...(a.wikipedia ? [{ id: "wikipedia", url: a.wikipedia }] : [])] };
}

async function checkLinks(sources) {
  const bad = [];
  await Promise.all(sources.map(async (s) => {
    try {
      const res = await fetch(s.url, { method: "GET", redirect: "follow", signal: AbortSignal.timeout(20000),
        headers: { "user-agent": "Mozilla/5.0 (political-ideology-atlas audit link check)" } });
      if (res.status >= 400 && res.status !== 403 && res.status !== 429) bad.push(`${s.id} ${res.status} ${s.url}`);
    } catch (e) {
      bad.push(`${s.id} unreachable (${e.cause?.code || e.name}) ${s.url}`);
    }
  }));
  return bad;
}

async function main() {
  const args = process.argv.slice(2);
  const links = args.includes("--links");
  let ids = args.filter((x, i) => !x.startsWith("--") && args[i - 1] !== "--dir");
  const dir = DIR || PROFILES_DIR;
  if (ids.length === 0) ids = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5)) : [];

  const fetchFailed = new Map(), aliasFetchFailed = new Map();
  // Fetch (once, then cached) the whole Wikipedia page the DOES_NOT_INCLUDE_IDEAS check reads.
  if (!PEOPLE) for (const id of ids) {
    let a; try { a = readJson(profilePath(id)); } catch { continue; }
    const entry = a && a.notIdeasOfWhatSocietyShouldBe && a.notIdeasOfWhatSocietyShouldBe.reason === "DOES_NOT_INCLUDE_IDEAS" && catalogEntry(id);
    if (entry) try { await lib.fetchArticle(entry); } catch (e) { fetchFailed.set(id, e.message); }
    // and where Wikipedia files each SUPPORTED and SPELLING alias (coatrack-check.js).
    try { await require("./coatrack-check").prefetchAliasPages(id, a); } catch (e) { aliasFetchFailed.set(id, e.message); }
  }
  let failed = 0, excluded = 0;
  for (const id of ids.sort()) {
    const { errors, warnings, excluded: out, sources = [] } = validate(id);
    if (fetchFailed.has(id)) errors.unshift(`DOES_NOT_INCLUDE_IDEAS unchecked: its Wikipedia page could not be fetched (${fetchFailed.get(id)}); validate again later`);
    if (aliasFetchFailed.has(id)) errors.unshift(`alias lookup unchecked: Wikipedia could not be reached (${aliasFetchFailed.get(id)}); validate again later`);
    if (links && errors.length === 0) for (const b of await checkLinks(sources)) errors.push(`dead link: ${b}`);
    if (errors.length) failed++;
    else if (out.length) excluded++;
    const status = errors.length ? "FAIL" : out.length ? "EXCL" : warnings.length ? "WARN" : "ok";
    console.log(`${status.padEnd(4)} ${id}`);
    for (const e of errors) console.log(`     error: ${e}`);
    for (const x of out) console.log(`     excluded: ${x}`);
    for (const w of warnings) console.log(`     warning: ${w}`);
  }
  console.log(`\n${ids.length - failed}/${ids.length} audits valid${excluded ? ` (${excluded} excluded from the site)` : ""}.`);
  // Exit 1 when any audit has errors; 2 when none has but some are excluded (not ideas of what society should be); 0 otherwise.
  // Exit once stdout is written: process.exit() at once cut a piped report short (set-fields.js read the shachtmanism
  // draft's last 108 "no answer" errors as new and refused a patch, 2026-11-29).
  const code = failed ? 1 : excluded ? 2 : 0;
  process.stdout.write("", () => process.exit(code));
}

if (require.main === module) main();
// Tests (tests/validate-rules.test.js) stand in for the committed copy of an audit.
const setCommittedForTests = (fn) => { committedForTests = fn; };
const setLibraryForTests = (l) => { libraryForTests = l; };
const setTextsForTests = (t) => { textsForTests = t; };
module.exports = { validate, CURRENT_RULES, setCommittedForTests, setLibraryForTests, setTextsForTests, nextPassFrom, reauditGap, PROJECT_START };
