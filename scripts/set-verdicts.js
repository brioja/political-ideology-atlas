// Writes a check-answers session's verdicts on an audit's answers (scripts/check-answers.js), checked as they go in.
//   node scripts/set-verdicts.js <draft.json> <verdicts-file | ->
// The draft is the copy of the audit the check runs on; the verdicts go beside it in <id>.verdicts.json, and each
// answer given a verdict leaves <id>.answers.txt, the list of answers still to check. The input is a JSON array (or
// one object) of {"id", "verdict": "keep" | "change" | "null", "value", "quotes": [{"source", "quote"}], "note"}:
//   keep    the answer stands: quotes from the sources the answer cites that settle the statement at its value;
//   change  a source settles it at another value: "value" (-2..2), quotes from any of the audit's sources, and the
//           new rationale as "note";
//   null    no passage in the cited sources settles the statement: "note" says why (the rule in
//           audits/AUDIT_RULES.md section 3 the answer breaks, or what the sources say instead).
// Every quote is checked against the source's saved copy, as check-quotes.js does: nothing is written if a quote isn't
// there, so a kept answer always rests on words the source holds. A source whose saved copy is a dataset's landing page
// (Voteview, the Congressional Record) is checked in the corpus records the session looked up (<id>.corpus.txt, written
// by the corpus tool in check mode); such a quote is marked "corpus": true. A verdict written again replaces the earlier one.
const HELP = `- \`node scripts/set-verdicts.js <draft> <file | ->\` records verdicts on the answers being checked, as a JSON array of
  {"id", "verdict", "value", "quotes": [{"source", "quote"}], "note"}. "keep": quotes from the sources the answer
  cites that settle the statement at its value. "change": the value a source settles it at, quotes from any of the
  audit's sources, and the new rationale as "note". "null": "note" says why no passage in the cited sources settles it.
  Each quote is checked against the source's saved copy; nothing is written if one isn't there. Each answer given a
  verdict leaves the answers list; it then prints the next answers left to check.\n`;
const lib = require("./lib");
const fs = require("fs"), path = require("path");

const WORD = { "-2": "strongly disagree", "-1": "disagree", 0: "neither", 1: "agree", 2: "strongly agree" };
const verdictsPath = (draftPath) => draftPath.replace(/\.json$/, ".verdicts.json");
const listPath = (draftPath) => draftPath.replace(/\.json$/, ".answers.txt");
const readVerdicts = (draftPath) => { try { return JSON.parse(fs.readFileSync(verdictsPath(draftPath), "utf8")); } catch { return {}; } };
const known = (a) => a && a.value !== null && a.value !== undefined;

// The answers still to check, by theme: each with its statement, value, cited sources and rationale.
function writeList(draftPath) {
  const draft = JSON.parse(fs.readFileSync(draftPath, "utf8")), done = readVerdicts(draftPath), byTheme = new Map();
  let n = 0;
  for (const s of lib.allStatements()) {
    const a = (draft.answers || {})[s.id];
    if (!known(a) || done[s.id]) continue;
    n++;
    if (!byTheme.has(s.theme)) byTheme.set(s.theme, []);
    byTheme.get(s.theme).push(`${s.id}: ${s.text}\n  answer: ${a.value} (${WORD[a.value]}); cites ${(a.sources || []).join(", ")}\n  rationale: ${a.rationale}`);
  }
  const head = n ? `${n} answers left to check, by theme.` : "No answers left to check: call mark_done and end your turn.";
  fs.writeFileSync(listPath(draftPath), head + "\n" + [...byTheme].map(([t, l]) => `\n## ${t || "Other"}\n${l.join("\n")}`).join("\n") + "\n");
  return n;
}
module.exports = { writeList, readVerdicts, verdictsPath, listPath };

if (require.main === module) {
  lib.cli(HELP, []);
  const [draftPath, input] = process.argv.slice(2);
  if (!draftPath || !input) { console.error("usage: node scripts/set-verdicts.js <draft.json> <verdicts-file | ->"); process.exit(1); }
  const draft = JSON.parse(fs.readFileSync(draftPath, "utf8"));
  let rows;
  try { rows = [].concat(JSON.parse(fs.readFileSync(input === "-" ? 0 : input, "utf8"))); } catch (e) { console.error(`not JSON: ${e.message}`); process.exit(1); }
  const saved = require("./check-quotes").checker(path.basename(draftPath, ".json"), draft);
  const { quoteNorm } = require("./coatrack-check"), corpusFile = draftPath.replace(/\.json$/, ".corpus.txt");
  const corpusText = fs.existsSync(corpusFile) ? ` ${quoteNorm(fs.readFileSync(corpusFile, "utf8"))} ` : "";
  const fromCorpus = new Set();
  const check = (sid, quote) => {
    const why = saved(sid, quote), q = quoteNorm(quote).trim();
    if (why && corpusText && q.length >= 10 && corpusText.includes(` ${q} `)) { fromCorpus.add(quote); return null; }
    return why && corpusText ? `${why} (nor in the corpus records you looked up)` : why;
  };
  const ids = new Set((draft.sources || []).map((s) => s.id)), errors = [], out = {};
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
      else if (a && v === a.value) bad.push(`value ${v} is the answer's own: the verdict is "keep"`);
      if (note.length < 20) bad.push(`a "change" needs "note": the new rationale, what the source states (20 characters or more)`);
      // The note becomes the rationale and the quotes' sources its "sources": a note naming another source fails
      // validate.js ("rationale names ... which the answer doesn't cite"), and lane.js --check then puts the audit back
      // (eugene-mccarthy, 2026-12-08). Same id test as validate.js.
      const cited = new Set(quotes.map((q) => String((q && q.source) || "").trim()));
      const named = [...ids].filter((sid) => /\d/.test(sid) && !cited.has(sid) && new RegExp(`(?<![\\w-])${sid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(note));
      if (named.length) bad.push(`"note" names ${named.join(", ")}, which no quote comes from: the note is the new rationale and cites only the quotes' sources, so take ${named.length > 1 ? "them" : "it"} out of the note or quote ${named.length > 1 ? "them" : "it"}`);
    }
    if (r.verdict === "null" && note.length < 20) bad.push(`a "null" needs "note": why no passage in the cited sources settles the statement (20 characters or more)`);
    if (out[r.id]) bad.push(`"${r.id}" given twice`);
    if (bad.length) { errors.push(`${where}: ${bad.join("; ")}`); continue; }
    out[r.id] = { verdict: r.verdict, ...(r.verdict === "change" ? { value: Number(r.value) } : {}), quotes: quotes.map((q) => ({ source: q.source.trim(), quote: q.quote.trim(), ...(fromCorpus.has(String(q.quote || "").trim()) ? { corpus: true } : {}) })), note };
  }
  if (errors.length) { console.log(`Nothing written; fix these and send them all again:\n${errors.join("\n")}`); process.exit(1); }
  const all = readVerdicts(draftPath), replaced = Object.keys(out).filter((k) => all[k]);
  Object.assign(all, out);
  fs.writeFileSync(verdictsPath(draftPath), JSON.stringify(all, null, 1) + "\n");
  const left = writeList(draftPath);
  console.log(`${Object.keys(out).length} verdict(s) written${replaced.length ? ` (replacing ${replaced.join(", ")})` : ""}; ${left} answer(s) left to check.`);
  if (left) {
    const text = fs.readFileSync(listPath(draftPath), "utf8").split("\n"), m = text.findIndex((l) => l.startsWith("## "));
    const next = text.slice(m).join("\n").split(/\n(?=\S+: )/).slice(0, 10).join("\n");
    console.log(`\nNext:\n${next.trim()}`);
  }
}
