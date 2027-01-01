// Writes a check-answers session's verdicts on an audit's answers (scripts/check-answers.js), checked as they go in.
//   node scripts/set-verdicts.js <draft.json> <verdicts-file | ->
// The draft is the copy of the audit the check runs on; the verdicts go beside it in <id>.verdicts.json, and each
// answer given a verdict leaves <id>.answers.txt, the list of answers still to check. The input is a JSON array (or
// one object) of {"id", "verdict": "keep" | "change" | "null", "value", "quotes": [{"source", "quote"}], "note"}:
//   keep    the answer stands: quotes from the sources the answer cites that settle the statement at its value;
//   change  a source settles it at another value, or at the same value where the answer doesn't cite that source or its
//           rationale isn't what the source states:
//           "value" (-2..2), quotes from any of the audit's sources, and the new rationale as "note"; the answer it
//           makes is validated as the audit would be, and refused if validate.js finds a new error in it;
//   null    no passage in the cited sources settles the statement: "note" says why (the rule in
//           audits/AUDIT_RULES.md section 3 the answer breaks, or what the sources say instead).
// Every quote is checked against the source's saved copy, as check-quotes.js does: a verdict with a quote that isn't
// there is refused, so a kept answer always rests on words the source holds. The batch's other verdicts are written and
// only the refused ones are to send again (2026-12-17: one bad line sent back batches of up to 20 good ones, 320 times).
// A source whose saved copy is a dataset's landing page
// (Voteview, the Congressional Record) is checked in the corpus records the session looked up (<id>.corpus.txt, written
// by the corpus tool in check mode); such a quote is marked "corpus": true. A verdict written again replaces the earlier one.
const HELP = `- \`node scripts/set-verdicts.js <draft> <file | ->\` records verdicts on the answers being checked, as a JSON array of
  {"id", "verdict", "value", "quotes": [{"source", "quote"}], "note"}. "keep": quotes from the sources the answer
  cites that settle the statement at its value. "change": the value a source settles it at (the same value if the
  source isn't one the answer cites, or if the rationale is wrong), quotes from any of the audit's sources, and the new rationale as "note"; the quotes' sources become the answer's sources. "null": no "value"; "note" says in 20 characters or more why no passage in the cited sources settles it (the note goes in the commit's log, and the answer becomes null with an empty rationale, as the audit rules want).
  A "change" note names no source id but the quotes' own, and states only the evidence (no "inferred", no "no evidence").
  For a person, its quotes come from actions or from words, not both: actions win (record over words).
  Each quote is checked against the source's saved copy. A verdict that fails a check is refused and listed; the others
  in the call are written, so send only the refused ones again. Each answer given a
  verdict leaves the answers list; it then prints the next answers left to check.\n`;
const lib = require("./lib");
const fs = require("fs"), path = require("path");

const WORD = { "-2": "strongly disagree", "-1": "disagree", 0: "neither", 1: "agree", 2: "strongly agree" };
const verdictsPath = (draftPath) => draftPath.replace(/\.json$/, ".verdicts.json");
const listPath = (draftPath) => draftPath.replace(/\.json$/, ".answers.txt");
const readVerdicts = (draftPath) => { try { return JSON.parse(fs.readFileSync(verdictsPath(draftPath), "utf8")); } catch { return {}; } };
const known = (a) => a && a.value !== null && a.value !== undefined;

// The answers still to check, by theme: each with its statement, value, cited sources and rationale.
// The answers a check can't judge: every source they cite has no saved copy, the driver has just tried to save each
// (scripts/save-sources.js), and none is a page a local corpus answers for. They stay as they were audited and are named
// in the review; before, one such answer kept the other verdicts from ever being applied (penny-wong, enver-hoxha,
// 2026-12-27..30: 72 verdicts, five sessions).
const CORPUS_PAGES = /voteview|congress\.gov|govinfo|parliament\.uk|theyworkforyou|legifrance|europarl|howtheyvote|marxists\.org|dataverse|doi\.org\/10\.7910|mediasum|millercenter|presidency\.ucsb|knesset|aph\.gov\.au|youtube\.com|youtu\.be|lexfridman|transcripts\.cnn|npr\.org/i;
function uncheckable(draftPath) {
  const draft = JSON.parse(fs.readFileSync(draftPath, "utf8")), done = readVerdicts(draftPath), id = path.basename(draftPath, ".json");
  const { sourceText } = require("./coatrack-check"), none = new Map((draft.sources || []).map((x) => [x.id,
    !x.library && !CORPUS_PAGES.test(x.url || "") && sourceText(id, x.url) == null]));
  return Object.entries(draft.answers || {}).filter(([sid, a]) => known(a) && !done[sid] && (a.sources || []).length && a.sources.every((x) => none.get(x))).map(([sid]) => sid);
}
// validate.js errors about answers, as answer id -> messages ("a, b: message" is one for each).
function errorsByAnswer(errors) {
  const out = new Map();
  for (const e of errors) {
    const m = /^((?:[a-z0-9-]+, )*[a-z0-9-]+): ([^]*)$/.exec(e);
    if (m) for (const sid of m[1].split(", ")) out.set(sid, [...(out.get(sid) || []), m[2].trim()]);
  }
  return out;
}
function writeList(draftPath) {
  const draft = JSON.parse(fs.readFileSync(draftPath, "utf8")), done = readVerdicts(draftPath), byTheme = new Map(), skip = new Set(uncheckable(draftPath));
  let n = 0;
  for (const s of lib.allStatements()) {
    const a = (draft.answers || {})[s.id];
    if (!known(a) || done[s.id] || skip.has(s.id)) continue;
    n++;
    if (!byTheme.has(s.theme)) byTheme.set(s.theme, []);
    byTheme.get(s.theme).push(`${s.id}: ${s.text}\n  answer: ${a.value} (${WORD[a.value]}); cites ${(a.sources || []).join(", ")}\n  rationale: ${a.rationale}`);
  }
  const head = n ? `${n} answers left to check, by theme.` : "No answers left to check: call mark_done and end your turn.";
  fs.writeFileSync(listPath(draftPath), head + "\n" + [...byTheme].map(([t, l]) => `\n## ${t || "Other"}\n${l.join("\n")}`).join("\n") + "\n");
  return n;
}
module.exports = { errorsByAnswer, writeList, uncheckable, readVerdicts, verdictsPath, listPath };

if (require.main === module) {
  lib.cli(HELP, []);
  const [draftPath, input] = process.argv.slice(2);
  if (!draftPath || !input) { console.error("usage: node scripts/set-verdicts.js <draft.json> <verdicts-file | ->"); process.exit(1); }
  const draft = JSON.parse(fs.readFileSync(draftPath, "utf8"));
  let rows;
  try { rows = [].concat(lib.looseJson(fs.readFileSync(input === "-" ? 0 : input, "utf8"))); } catch (e) { console.error(`not JSON: ${e.message}`); process.exit(1); }
  const check = require("./check-quotes").checker(path.basename(draftPath, ".json"), draft, draftPath.replace(/\.json$/, ".corpus.txt"));
  const fromCorpus = check.fromCorpus;
  const ids = new Set((draft.sources || []).map((s) => s.id)), errors = [], out = {};
  const times = new Map(); for (const r of rows) if (r && r.id) times.set(r.id, (times.get(r.id) || 0) + 1);
  for (const [i, r] of rows.entries()) {
    const where = `${(r && r.id) || `item ${i + 1}`}`, bad = [], a = r && (draft.answers || {})[r.id];
    if (!r || typeof r !== "object") { errors.push(`${where}: not an object`); continue; }
    if (!known(a)) bad.push(`"${r.id}" is not an answered statement of this audit`);
    if (!["keep", "change", "null"].includes(r.verdict)) bad.push(`verdict "${r.verdict}" is not keep, change or null`);
    const quotes = Array.isArray(r.quotes) ? r.quotes : [];
    const note = String(r.note || "").trim();
    if (r.verdict === "keep" || r.verdict === "change") {
      if (!quotes.length) bad.push(`a "${r.verdict}" needs quotes: [{"source", "quote"}] from the source that settles the statement`);
      for (const q of quotes) {
        // A cited source's address, or a chapter's page at it with only a query added, is that source (manchester-liberalism,
        // 2026-12-25/26: hrstMS.html?chapter_num=11 for s9, the book at hrstMS.html).
        if (q && /^https?:\/\//.test(String(q.source || "").trim())) {
          const u = q.source.trim(), at = (x) => x.url && (lib.sameUrl(x.url, u) || (/\.html?$/i.test(x.url) && u.startsWith(`${x.url}?`)));
          const cited = (draft.sources || []).filter(at).sort((x, y) => (a?.sources || []).includes(y.id) - (a?.sources || []).includes(x.id))[0];
          if (cited) q.source = cited.id;
        }
        // One text under two ids (kanhaiya-kumar, 2027-01-01: s1 and speech): a kept answer's quote goes under the id it
        // cites. Only ids of one kind: a source holding both actions and words is listed once per kind (ion-antonescu,
        // 2027-01-01: a words quote was moved to the actions id).
        if (r.verdict === "keep" && q && a && !(a.sources || []).includes(String(q.source || "").trim())) {
          const all = draft.sources || [], s = all.find((x) => x.id === String(q.source || "").trim());
          const twin = s && s.url && all.find((x) => x !== s && x.url && (a.sources || []).includes(x.id) && lib.sameUrl(x.url, s.url) && x.library === s.library && x.evidence === s.evidence && x.kind === s.kind);
          if (twin) q.source = twin.id;
        }
        const sid = String((q && q.source) || "").trim();
        if (r.verdict === "keep" && a && !(a.sources || []).includes(sid)) { bad.push(`${sid || "a quote with no source"}: a kept answer rests on the sources it cites (${(a.sources || []).join(", ")}); a quote from another source is a "change"`); continue; }
        if (!ids.has(sid)) { bad.push(`${sid || "a quote with no source"}: not one of the audit's sources (${[...ids].join(", ")})`); continue; }
        const why = check(sid, String((q && q.quote) || "").trim());
        if (why) bad.push(`quote from ${sid} "${String(q.quote || "").slice(0, 60)}": ${why}`);
      }
    }
    if (r.verdict === "change") {
      const v = Number(r.value);
      if (r.value === undefined || r.value === null || ![-2, -1, 0, 1, 2].includes(v)) bad.push(`a "change" needs "value": -2..2 (to remove the answer, the verdict is "null")`);
      // The same value is a change of sources (akbar-hashemi-rafsanjani, 2026-12-08: no-land-for-peace was settled at
      // its +1 by an uncited speech) or of a wrong rationale (abraham-lincoln, orthodox-marxism, 2026-12-16: "keep" left
      // it in place). One that changes neither is a "keep".
      else if (a && v === a.value && note === String(a.rationale || "").trim() && quotes.every((q) => (a.sources || []).includes(String((q && q.source) || "").trim()))) bad.push(`value ${v}, the rationale and the sources are the answer's own: the verdict is "keep", or "note" is the corrected rationale`);
      if (note.length < 20) bad.push(`a "change" needs "note": the new rationale, what the source states (20 characters or more)`);
      // The note becomes the rationale and the quotes' sources its "sources": a note naming another source fails
      // validate.js ("rationale names ... which the answer doesn't cite"), and lane.js --check then puts the audit back
      // (eugene-mccarthy, 2026-12-08). Same id test as validate.js.
      const cited = new Set(quotes.map((q) => String((q && q.source) || "").trim()));
      const named = [...ids].filter((sid) => /\d/.test(sid) && !cited.has(sid) && new RegExp(`(?<![\\w-])${sid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(note));
      if (named.length) bad.push(`"note" names ${named.join(", ")}, which no quote comes from: the note is the new rationale and cites only the quotes' sources, so take ${named.length > 1 ? "them" : "it"} out of the note or quote ${named.length > 1 ? "them" : "it"}`);
    }
    if (r.verdict === "null" && note.length < 20) bad.push(`a "null" needs "note": why no passage in the cited sources settles the statement (20 characters or more)`);
    if (times.get(r.id) > 1) bad.push(`"${r.id}" given ${times.get(r.id)} times: send one verdict for it`);
    if (bad.length) { errors.push(`${where}: ${bad.join("; ")}`); continue; }
    out[r.id] = { verdict: r.verdict, ...(r.verdict === "change" ? { value: Number(r.value) } : {}), quotes: quotes.map((q) => ({ source: q.source.trim(), quote: q.quote.trim(), ...(fromCorpus.has(String(q.quote || "").trim()) ? { corpus: true } : {}) })), note };
  }
  // A change becomes an answer as lane.js --check writes it (sources: the quotes' sources, rationale: the note), and the
  // driver puts the whole audit back when that adds a validate.js error: try it now, so the session fixes it here
  // (akbar-hashemi-rafsanjani, 2026-12-08: a change citing an action and words failed "record over words").
  const changes = Object.entries(out).filter(([, x]) => x.verdict === "change");
  if (changes.length) {
    const id = path.basename(draftPath, ".json");
    const people = process.env.AUDIT_PEOPLE ? process.env.AUDIT_PEOPLE === "1" : fs.existsSync(lib.personPath(id));
    const committed = people ? lib.personPath(id) : lib.profilePath(id);
    if (fs.existsSync(committed)) {
      const { spawnSync } = require("child_process"), os = require("os");
      const errs = (extra) => new Set((spawnSync(process.execPath, [path.join(__dirname, "validate.js"), ...(people ? ["--people"] : []), ...extra, id], { encoding: "utf8" }).stdout || "")
        .split("\n").filter((l) => l.startsWith("     error: ")).map((l) => l.slice(12)));
      const audit = JSON.parse(fs.readFileSync(committed, "utf8"));
      for (const [sid, x] of changes) audit.answers[sid] = { value: x.value, sources: [...new Set(x.quotes.map((q) => q.source))], rationale: x.note };
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), "set-verdicts-"));
      try {
        fs.writeFileSync(path.join(dir, `${id}.json`), lib.formatAudit(audit));
        // One message may name several answers ("a, b: the rationale says ..."), so it is read answer by answer: matched
        // whole, erdoganism's went through and its 122 verdicts were put back eight times (2026-12).
        const had = errorsByAnswer(errs([])), added = errorsByAnswer(errs(["--dir", dir]));
        const bad = changes.map(([sid]) => [sid, (added.get(sid) || []).filter((e) => !(had.get(sid) || []).includes(e))]).filter(([, e]) => e.length);
        for (const [sid, e] of bad) { delete out[sid]; errors.push(`${sid}: would fail the audit's validation: ${e.join("; ")}`); }
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    }
  }
  const refused = errors.length ? `${errors.length} verdict(s) refused; fix and send only these again:\n${errors.join("\n")}` : "";
  if (!Object.keys(out).length) { console.log(refused ? `Nothing written. ${refused}` : "Nothing written: no verdicts in the input"); process.exit(1); }
  const all = readVerdicts(draftPath), replaced = Object.keys(out).filter((k) => all[k]);
  Object.assign(all, out);
  fs.writeFileSync(verdictsPath(draftPath), JSON.stringify(all, null, 1) + "\n");
  const left = writeList(draftPath);
  // A keep's note was dropped without a word (2026-12-28).
  const keptNotes = Object.entries(out).filter(([, x]) => x.verdict === "keep" && x.note).map(([k]) => k);
  console.log(`${Object.keys(out).length} verdict(s) written${replaced.length ? ` (replacing ${replaced.join(", ")})` : ""}; ${left} answer(s) left to check.${keptNotes.length ? `\nA "keep" leaves the answer as it is, its rationale too: the note on ${keptNotes.join(", ")} isn't applied. If the rationale is wrong, send "change" at the same value with the new rationale as "note".` : ""}${refused ? `\n\n${refused}` : ""}`);
  if (left) {
    const text = fs.readFileSync(listPath(draftPath), "utf8").split("\n"), m = text.findIndex((l) => l.startsWith("## "));
    const next = text.slice(m).join("\n").split(/\n(?=\S+: )/).slice(0, 11).join("\n");
    console.log(`\nNext:\n${next.trim()}`);
  }
}
