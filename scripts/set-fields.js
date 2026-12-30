// Sets an audit draft's own fields, checked by validate.js before anything is written (Brandon, 2026-11-27: lane
// sessions wrote their own merge.js, apply_struct.py and the like for this, one per session).
//   node scripts/set-fields.js <draft.json> <patch.json | -> [--people]
//   node scripts/set-fields.js <draft.json> --show
// --show prints the draft's fields and, as a list, its answers (Brandon, 2026-11-29: lane sessions reach their draft only
// through these scripts, .claude/hooks/draft-via-scripts.js).
// The patch is a JSON object. "sources" is a list merged by id: an entry's fields are set on the draft's source with
// that id (null removes a field), so {"id": "b2", "evidence": "words"} tags one; an entry with a new id, which must be
// like s4, is added (sources stay sorted s1, s2, ...); {"id": "s4", "remove": true} removes one no answer cites. Older
// audits named sources b2, program and the like, and their later passes failed on untagged sources the session
// couldn't reach (narendra-modi, james-connolly and 15 more, 2026-12-07/08: "needs an id like s4"). Any other key
// (scope, aliases, keyFigures, keyWorks, summary, ...) replaces the draft's value; "answers" is refused (set-answers.js
// writes those). The patched draft is checked with validate.js, in a copy: if it shows an error the draft didn't have
// already, nothing is written and the new errors are printed. Errors the draft already had are listed after, as a
// reminder, and don't block the write.
const HELP = `- \`node scripts/set-fields.js <draft> --show\` prints the draft's fields (sources, scope, aliases and the rest) and a line per answer written; \`--show --answers=<ids>\` (comma-separated statement ids) also prints those answers' rationales.
- \`node scripts/set-fields.js <draft> <file | ->\` sets the draft's other fields from a JSON object: \`scope\`,
  \`aliases\`, \`keyFigures\`, \`keyWorks\` and the like replace the draft's (\`null\` removes one, such as \`notIdeasOfWhatSocietyShouldBe\`); \`sources\` entries are merged by id: an
  entry's fields are set on the source with that id (\`{"id": "b2", "evidence": "words"}\` tags one; \`null\` removes a field), a new id like \`s4\` adds one, with \`kind\` (primary, scholarly, reference, program ...), \`title\` and \`url\`
  (\`{"id": "s4", "remove": true}\` removes one; Wikipedia and sites built from it, such as Grokipedia, are refused). It checks the result as the driver will and writes nothing if that shows an
  error the draft didn't have; unanswered statements aren't its errors, only their count is shown. Add \`--people\` for a person's draft.\n`;
require("./lib").cli(HELP, ["--show", "--people", "--answers="]);
const fs = require("fs"), path = require("path"), os = require("os");
const { execFileSync } = require("child_process");
const lib = require("./lib");
const { readVerdicts } = require("./set-verdicts");

const args = process.argv.slice(2), PEOPLE = args.includes("--people");
const [draftPath, input] = args.filter((a) => !a.startsWith("--"));
// --show also lists the answers written this pass, one line each (id, value, sources; "*" = written this pass), and
// --answers=<id,id,...> prints those ids' full rationales (mohamed-bin-zayed-al-nahyan, 2026-12-09: show_draft left
// out the answers, so a session couldn't see what it had written). In a lane the answers sit in .settled/<id>.json.
if (draftPath && args.includes("--show")) {
  const { answers, ...fields } = JSON.parse(fs.readFileSync(draftPath, "utf8"));
  const settledFile = path.join(path.dirname(draftPath), ".settled", path.basename(draftPath));
  const settled = fs.existsSync(settledFile) ? JSON.parse(fs.readFileSync(settledFile, "utf8")) : {};
  const writtenFile = settledFile.replace(/\.json$/, ".written.json");
  const written = new Set(fs.existsSync(writtenFile) ? JSON.parse(fs.readFileSync(writtenFile, "utf8")) : []);
  // Only this pass's answers: the earlier passes' are kept aside unseen (SESSION.md), and listing them sent sessions
  // after answers they can't change (carlism, masculism, christian-socialism, 2026-12-18).
  const all = Object.fromEntries(Object.entries(settled).filter(([k]) => written.has(k))); for (const [k, a] of Object.entries(answers || {})) if (a && (a.value !== null || (a.sources || []).length || a.rationale)) all[k] = a;
  // In a check session an answer shows its verdict (2026-12-15/16: 14 sessions saw the answers as they were before their
  // verdicts and took them as not saved). The driver writes them into the audit afterwards.
  const judged = readVerdicts(draftPath), verdicts = Object.entries(judged).filter(([k]) => all[k]);
  for (const [k, v] of verdicts) if (v.verdict !== "keep") all[k] = v.verdict === "null" ? { value: null, sources: [], rationale: "" } : { value: v.value, sources: [...new Set((v.quotes || []).map((q) => q.source))], rationale: v.note };
  const known = Object.entries(all).filter(([, a]) => a && a.value !== null);
  const full = new Set((args.find((a) => a.startsWith("--answers=")) || "").slice(10).split(",").filter(Boolean));
  let out = JSON.stringify(fields, null, 2) + "\n";
  if (known.length) out += `\nanswers written (${known.length} with a value; id, value, sources; * = written this pass; pass ids to show_draft for a rationale):\n` + known.map(([k, a]) => `${written.has(k) ? "*" : " "}${k}\t${a.value}\t${(a.sources || []).join(",")}`).join("\n") + "\n";
  if (verdicts.length) { const of = (w) => verdicts.filter(([, v]) => v.verdict === w).map(([k]) => k); out += `\nverdicts recorded: ${verdicts.length}, shown above as they leave the answers; changed: ${of("change").join(", ") || "none"}; made null: ${of("null").join(", ") || "none"}\n`; }
  for (const k of full) out += `\n${k}: ${all[k] ? `${all[k].value === null ? "null" : all[k].value}\t${(all[k].sources || []).join(",")}\t${all[k].rationale || ""}` : "no answer written this pass"}\n`;
  // Exit once stdout is written, so a piped copy isn't cut short (as validate.js's was, 2026-11-29).
  process.stdout.write(out, () => process.exit(0));
  return;
}
if (!draftPath || !input) { console.error("usage: node scripts/set-fields.js <draft.json> <patch.json | -> [--people]"); process.exit(1); }
const draft = JSON.parse(fs.readFileSync(draftPath, "utf8"));
let patch;
try { patch = require("./lib").looseJson(fs.readFileSync(input === "-" ? 0 : input, "utf8")); } catch (e) { console.error(`patch is not JSON: ${e.message}`); process.exit(1); }
if (!patch || typeof patch !== "object" || Array.isArray(patch)) { console.error("the patch must be a JSON object"); process.exit(1); }
if ("answers" in patch) { console.error('"answers" is set with scripts/set-answers.js; nothing written'); process.exit(1); }

// A missing statement's quotes are {text, source, where}; one written as set_answers takes it (a string, "s4<TAB>quote",
// or {source, quote}) is read the same (citizenship, 2026-12-05: two entries refused as "0 quote(s)").
// Its text given as "statement" is its "text" (refusal-of-work, 2026-12-30).
if (Array.isArray(patch.missingStatements)) patch.missingStatements = patch.missingStatements.map((m) => { if (!m || typeof m !== "object" || m.text !== undefined || typeof m.statement !== "string") return m; const { statement, ...rest } = m; return { text: statement, ...rest }; });
if (Array.isArray(patch.missingStatements)) patch.missingStatements = patch.missingStatements.map((m) => !m || !Array.isArray(m.quotes) ? m : { ...m, quotes: m.quotes.map((q) => {
  const one = Array.isArray(m.sources) && m.sources.length === 1 ? m.sources[0] : undefined;
  if (typeof q === "string") { const t = /^([a-z]\d+)\t(.+)$/s.exec(q); return t ? { text: t[2], source: t[1] } : { text: q, ...(one ? { source: one } : {}) }; }
  if (q && typeof q === "object" && typeof q.text !== "string") { const { quote, q: qq, passage, id, ...rest } = q; const text = quote || qq || passage; return text ? { text, ...rest, source: q.source || id || one } : q; }
  return q;
}) });
// An alias's source and quote given inside "evidence", as a key figure's are, are the alias's own
// (proposals-for-the-united-states-to-withdraw-from-the-united-nations, 2026-12-30: refused five times).
if (Array.isArray(patch.aliases)) patch.aliases = patch.aliases.map((a) => {
  const ev = a && typeof a === "object" && a.source === undefined && a.quote === undefined ? [].concat(a.evidence ?? []) : [];
  if (!ev[0] || typeof ev[0] !== "object") return a;
  const { evidence, ...rest } = a;
  return { ...rest, source: ev[0].source, quote: ev[0].quote };
});
// An alias that is already one of the subject's Wikipedia names counts by itself: left out, whatever its reason, not refused
// for its quote (anti-people-s-republic-of-china-sentiment, 2026-12-30: "anti-PRC", a redirect, given as SUPPORTED).
if (!PEOPLE && Array.isArray(patch.aliases)) {
  const { norm, plainName, translationNames } = require("./coatrack-check"), subject = path.basename(draftPath, ".json");
  const counted = new Set([...lib.wikipediaOtherNames(subject).map(plainName), ...translationNames(subject)].map((n) => norm(n).trim()).filter(Boolean));
  patch.aliases = patch.aliases.filter((a) => {
    const name = typeof a === "string" ? a : a && a.name;
    if (typeof name !== "string" || !counted.has(norm(name).trim())) return true;
    console.log(`alias "${name}" left out: it is one of the subject's Wikipedia names, which count by themselves`);
    return false;
  });
}
// A work not found given as { title, placesTried: ["place: what was done"] } is { work, tried: [{ where, how }] }
// (examples-of-totalitarian-regimes, 2026-12-30).
if (Array.isArray(patch.notFound)) patch.notFound = patch.notFound.map((e) => {
  if (!e || typeof e !== "object" || Array.isArray(e)) return e;
  const { title, placesTried, ...rest } = e, tried = rest.tried ?? placesTried;
  return { ...rest, ...(rest.work ?? title ? { work: rest.work ?? title } : {}), ...(tried !== undefined ? { tried: !Array.isArray(tried) ? tried : tried.map((t) => {
    const m = typeof t === "string" && /^(.+?):\s+(.+)$/s.exec(t);
    return m ? { where: m[1], how: m[2] } : t;
  }) } : {}) };
});
const next = JSON.parse(JSON.stringify(draft)), problems = [];
for (const [k, v] of Object.entries(patch)) {
  // null removes a field (analytical-feminism, 2026-11-29: a refused notIdeasOfWhatSocietyShouldBe record had no way out).
  if (k !== "sources") { if (v === null) delete next[k]; else next[k] = v; continue; }
  if (!Array.isArray(v)) { problems.push('"sources" must be a list'); continue; }
  const list = Array.isArray(next.sources) ? next.sources : [];
  for (const s of v) {
    if (!s || typeof s.id !== "string") { problems.push(`source ${JSON.stringify(s).slice(0, 80)}: needs an "id"`); continue; }
    const i = list.findIndex((x) => x.id === s.id);
    // A new id in a series the draft already has (b15 after b1..b14) is taken too (peter-navarro, john-hickenlooper,
    // ulrich-siegmund 2026-12-08: a later pass went on with the older audit's numbering and was refused).
    const series = (x) => (/^([a-z])\d+$/.exec(x) || [])[1];
    if (i < 0 && !/^s\d+$/.test(s.id) && !(series(s.id) && list.some((x) => series(x.id) === series(s.id)))) { problems.push(`source ${JSON.stringify(s).slice(0, 80)}: no source has id ${s.id}; a new one needs an id like s4`); continue; }
    if (s.remove) {
      const citing = Object.entries(next.answers || {}).filter(([, a]) => a && (a.sources || []).includes(s.id)).map(([sid]) => sid);
      if (citing.length) problems.push(`${s.id}: cited by ${citing.slice(0, 5).join(", ")}${citing.length > 5 ? ", ..." : ""}; not removed`);
      else if (i >= 0) list.splice(i, 1);
      continue;
    }
    // Wikipedia and the sites built from it are never a source (lib.isWikipediaUrl; Brandon, 2026-11-29).
    // A URL copied with its spaces (gustavo-petro s50, patriot-movement s7, 2026-12) is the page with them encoded.
    if (typeof s.url === "string") s.url = s.url.trim().replace(/ /g, "%20");
    if (lib.isWikipediaUrl(s.url)) { problems.push(`${s.id}: ${new URL(s.url).host} is Wikipedia or built from it, never a source: cite the sources it cites`); continue; }
    // A newspaper's report has its kind in the rules (PROMPT_IDEAS.md: journalism is "secondary"; for a person a press
    // report, which they call secondhand, is "scholarly"), so "news" is read as that (john-mccain, robert-mugabe, ziaism ..., 2026-12-30: the whole call refused).
    if (/^(news|press|newspaper|journalism|media)$/i.test(s.kind || "") || (PEOPLE && /^second(ary|-?hand)$/i.test(s.kind || ""))) {
      const kind = PEOPLE ? "scholarly" : "secondary";
      console.log(`${s.id}: kind "${s.kind}" saved as "${kind}"${PEOPLE ? ' (a press report of them; if it is their own text or an interview with them, set "primary")' : ""}`);
      s.kind = kind;
    }
    if (i >= 0) { const m = { ...list[i], ...s }; for (const [f, x] of Object.entries(m)) if (x === null) delete m[f]; list[i] = m; }
    else if (typeof s.url !== "string" || !s.title) {
      // A patch for an id the draft doesn't have is read as a new source and refused for the fields it lacks (virginia-foxx,
      // jane-goodall, 2026-12-09: {"id": "s4", "evidence": "action"} gave "kind must be one of..., missing title").
      problems.push(`${s.id}: the draft has no source ${s.id} (it has ${list.map((x) => x.id).join(", ") || "none"}), so this adds a new one, which needs "kind", "title" and "url" too; to tag an existing source give its own id`);
      continue;
    }
    else list.push(s);
  }
  // Sorted s1, s2, ...; a list with older ids (b2, program) keeps its order, new sources at the end.
  next.sources = list.every((x) => /^s\d+$/.test(x.id)) ? list.sort((a, b) => +a.id.slice(1) - +b.id.slice(1)) : list;
}
if (problems.length) { problems.forEach((p) => console.log(`BAD ${p}`)); console.log("nothing written"); process.exit(1); }

// validate.js on the draft as it is and as patched, each in its own folder (with the draft's color file, if any).
const id = path.basename(draftPath, ".json");
const errorsOf = (audit, inCopy) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "set-fields-"));
  try {
    fs.writeFileSync(path.join(dir, `${id}.json`), lib.formatAudit(audit));
    const color = path.join(path.dirname(draftPath), `${id}.color.json`);
    if (fs.existsSync(color)) fs.copyFileSync(color, path.join(dir, `${id}.color.json`));
    let out;
    try { out = execFileSync("node", [path.join(__dirname, "validate.js"), id, "--dir", dir, ...(PEOPLE ? ["--people"] : [])], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] }); }
    catch (e) { out = String(e.stdout || ""); }
    // Commands in the errors name this copy's folder (validate.js --dir): name the draft's own instead, so the same
    // error matches across the two copies and the command still works after the copy is deleted.
    const rel = (d) => path.relative(lib.ROOT, path.resolve(d));
    const errors = out.split("\n").filter((l) => /^\s+error: /.test(l))
      .map((l) => l.replace(/^\s+error: /, "").split(`--dir ${rel(dir)}`).join(`--dir ${rel(path.dirname(draftPath))}`));
    if (inCopy) inCopy(dir, errors);
    return errors;
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
};
// Unanswered statements are left out: a patch of fields can't change them, and listed as errors they sent a session
// into validate.js to find out why (shachtmanism, 2026-11-29). Only their count is shown.
const NO_ANSWER = /^no answer for '/;
// A source refused as untied isn't in the draft, so tie-source.js can't be run on it later: its search runs here, on
// the patched copy, and is printed with the refusal (ricardian-socialism, 2026-11-29: the error's \`--dir\` named this
// copy, deleted by then, and the session stopped).
const UNTIED = /^sources: source (s\d+) \(\w+\) doesn't name .* it isn't tied to/;
const TIE_CMD = / `node scripts\/tie-source\.js [^`]*` searches the saved pages and local corpora for a tie\./;
let ties = [];
const beforeAll = errorsOf(draft);
const before = new Set(beforeAll.filter((e) => !NO_ANSWER.test(e)));
// An error that only counts what is left ("Project Gutenberg has 74 texts ... not cited or declined", "N Miller Center
// speeches ...") is the draft's own while the count doesn't grow (g-k-chesterton, voltaire, rand-paul, 2026-12-09/10: a
// change that took it from 74 to 73 was refused as a new error).
const COUNTED = [/^Project Gutenberg has (\d+) texts? by them not cited/, /^(\d+) Miller Center speeches? by them not cited/];
const counted = (e) => { for (const [i, re] of COUNTED.entries()) { const m = re.exec(e); if (m) return [i, +m[1]]; } return null; };
// An untied source's error lists the first answers citing it, which a patch can change; the error is the same one.
const same = (e) => e.replace(/; it is cited by .*?: if none of these should rest on it, stop citing it there/g, "");
const beforeSame = new Set([...before].map(same));
const knownError = (e) => { if (beforeSame.has(same(e))) return true; const c = counted(e); return !!c && beforeAll.some((b) => { const d = counted(b); return d && d[0] === c[0] && c[1] <= d[1]; }); };
const afterAll = errorsOf(next, (dir, errors) => {
  const tie = require("./tie-source");
  for (const e of errors) {
    const m = UNTIED.exec(e);
    if (!m || knownError(e)) continue;
    try { ties.push(`What tie-source.js finds for ${m[1]}:\n${tie.report(tie.findTies(id, m[1], { people: PEOPLE, dir }), m[1])}`); }
    catch (err) { ties.push(`tie-source.js failed on ${m[1]}: ${err.message}`); }
  }
});
// The tie command is swapped for the search's result only as a new error is printed: swapped before the comparison, an
// untied source the draft already had looked new and every write was refused (patriot, white-nationalism, kemalism,
// proletarian-internationalism, 2026-12-16).
const after = afterAll.filter((e) => !NO_ANSWER.test(e)), printed = (e) => UNTIED.test(e) ? e.replace(TIE_CMD, " What tie-source.js finds for it is below.") : e;
// In a lane, answers already written are set aside (set-answers.js), so the statements file is what is left to answer.
const listFile = draftPath.replace(/\.json$/, ".statements.txt");
const open = listFile !== draftPath && fs.existsSync(listFile)
  ? fs.readFileSync(listFile, "utf8").split("\n").filter((l) => /^[\w-]+: /.test(l)).length : afterAll.length - after.length;
// A notIdeasOfWhatSocietyShouldBe record stops the checks on everything else; removing it brings their errors back,
// which are the draft's, not the patch's: it's written, and they're listed as errors still to fix.
const unmasked = patch.notIdeasOfWhatSocietyShouldBe === null && draft.notIdeasOfWhatSocietyShouldBe;
// Tagging a person's sources shows where an answer from an earlier pass cites both kinds (audits from before rules 4
// had no tags): the tags are written and those answers listed to write again, from the actions, with set-answers.js,
// which refuses an untagged source (emily-thornberry, 2026-12-09: refused both ways, the session was stuck).
const MIXED = /^[\w-]+: (cites actions \(.*\) and words \(|null cites an action \()/;
const exposed = after.filter((e) => !knownError(e) && MIXED.test(e) && patch.sources);
const added = unmasked ? [] : after.filter((e) => !knownError(e) && !exposed.includes(e)), still = unmasked ? after : after.filter((e) => knownError(e));
if (added.length) {
  added.forEach((e) => console.log(`BAD ${printed(e)}`));
  ties.forEach((t) => console.log(t));
  console.log("nothing written");
  process.exit(1);
}
fs.writeFileSync(draftPath, lib.formatAudit(next));
// A new source's "library" book is its text from now on, not the catalog page it is cited by (save-sources.js addLibrary).
if (Array.isArray(patch.sources)) for (const s of patch.sources) { const r = s && !s.remove && require("./save-sources").addLibrary(id, next.sources.find((x) => x.id === s.id)); if (r) console.log(`${s.id}: ${r}: passages and check_quotes read it under ${s.id}`); }
console.log(`set ${Object.keys(patch).join(", ")}${still.length ? `; errors the draft had before this call (${still.length}; yours only if your task covers them):` : ""}`);
still.slice(0, 20).forEach((e) => console.log(`  ${e}`));
if (exposed.length) { console.log(`With these tags, ${exposed.length} answer(s) cite both actions and words: write each again with set-answers.js from the actions alone (record over words):`); exposed.forEach((e) => console.log(`  ${e}`)); }
if (open) console.log(`${open} statement(s) still to answer with set-answers.js${listFile !== draftPath && fs.existsSync(listFile) ? ` (${path.relative(process.cwd(), listFile)})` : ""}.`);
