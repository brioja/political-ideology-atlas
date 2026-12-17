// Writes answers into an audit draft, checked as they go in (Brandon, 2026-11-27: every lane session wrote its own
// script for this, apply2.js, fill.py, patch.js and the like, and fixed its mistakes in later turns).
//   node scripts/set-answers.js <draft.json> <answers-file | ->
// The answers file (or stdin, "-") holds one answer per line, tab-separated:
//   <statement id> <TAB> <value: -2..2, or null> <TAB> <source ids, comma-separated> <TAB> <rationale>
// or a JSON object {"<statement id>": {"value": 1, "sources": ["s3"], "rationale": "..."}}. Blank lines and lines
// starting with # are skipped. Each answer replaces the draft's answer for that statement. Nothing is written if any
// line fails: an unknown statement id, a value outside -2..2, a source id the draft doesn't list, a known answer with
// no source, or a rationale under 20 characters. A null answer needs no source or rationale.
// Also refused: what validate.js would fail the answer for at the end (scripts/answer-checks.js, shared with it; Brandon,
// 2026-12-15): a rationale naming a source the answer doesn't cite, an inference or a lack of evidence, a Wikipedia or
// OnTheIssues citation, a person's null citing an action or 0 setting words against actions.
// Each statement written, null included (searched, nothing found), leaves the lane's statements file beside the draft
// (<id>.statements.txt), so that file always lists what is left to search (Brandon, 2026-11-27: sessions printed the
// draft to see which statements were still open).
// In a lane session (a .settled/<id>.json beside the draft), each answer written goes there with the answers kept
// aside before the session, not into the draft, and the sources it cites join .settled/<id>.sources.json (Brandon,
// 2026-11-28): it leaves the draft and keeps its sources, even if the session removes one later. The session can still write the
// statement again (a second source that conflicts, say), which replaces its answer and prints the one replaced (to merge the two, if it wants); the ids it wrote are listed in
// .settled/<id>.written.json. A statement set aside before the session isn't the session's to write and is refused.
// The driver puts them all back when the session ends (lane.js restoreSettled).
// Record over words, for a person: a line citing both actions and words is refused; one from actions replaces an answer
// from words; one from words is refused where the statement is already answered from actions. With --people, a known
// answer citing a source not yet tagged "action" or "words" is refused, so the check above sees every source
// (ron-johnson, steve-scalise and three more, 2026-12-09: sources untagged from rules-2 audits were cited, then tagging
// them in set-fields.js turned up answers citing both).
// Each quote in a known answer's rationale ("..." or “...”, three words or more) is checked against the saved copies of
// the sources the answer cites, as check-quotes.js does, and one not found is printed (the answers are written anyway);
// and the output ends with the next statements left to search, up to 25 of the first theme's (Brandon, 2026-11-30: sessions ran
// check_quotes before each set_answers and the statements tool after it, a turn each).
const HELP = `- \`node scripts/set-answers.js <draft> <file | ->\` writes answers into the draft, one per line:
  \`id<TAB>value<TAB>s1,s2<TAB>rationale\` (value -2..2 or null). It checks each line, as validate.js
  does at the end, and writes nothing if one fails.
  Each statement it writes, null included, leaves the statements file, so that file lists what is left to search.
  The answers it writes are set aside, as the ones from earlier passes are: they leave the draft and keep their
  sources. Writing a statement again (a later source that conflicts, say) replaces its answer. Record over words: a
  line citing both a person's actions and words is refused, an answer from actions replaces one from words, and words
  are refused where the statement is already answered from actions. With \`--people\` (a person's draft), a source an answer
  cites must be tagged "evidence": "action" or "words" first (set-fields.js). It checks each quote in
  a rationale ("..." or “...”) against the sources the answer cites, as check-quotes.js does, and prints any not found.
  For a set of ideas, an answer quoting a primary text whose full sentence speaks as "I" or "we" needs a second quote in its
  rationale showing the position is the subject's, not only its author's, or it isn't written;
  then it prints the next statements left to search.\n`;
require("./lib").cli(HELP, ["--people"]);
const fs = require("fs");
const lib = require("./lib");
const PEOPLE = process.argv.includes("--people");
const [draftPath, input] = process.argv.slice(2).filter((a) => a !== "--people");
if (!draftPath || !input) { console.error("usage: node scripts/set-answers.js <draft.json> <answers-file | ->"); process.exit(1); }
const draft = JSON.parse(fs.readFileSync(draftPath, "utf8"));
const raw = fs.readFileSync(input === "-" ? 0 : input, "utf8");
const statements = new Set(lib.allStatements().map((s) => s.id));
const sourceIds = new Set((draft.sources || []).map((s) => s.id));

let entries;
if (/^\s*\{/.test(raw)) {
  entries = Object.entries(JSON.parse(raw)).map(([sid, a], i) => ({ where: `"${sid}"`, sid, ...a, line: i + 1 }));
} else {
  entries = raw.split("\n").map((l, i) => [l, i + 1]).filter(([l]) => l.trim() && !l.startsWith("#")).map(([l, n]) => {
    // The sources column may be written as a JSON list ("[]", "[\"s1\", \"s4\"]"): spencer-cox, 2026-12-09, "[]" was refused.
    const [sid, value, sources = "", ...rest] = l.split("\t");
    return { where: `line ${n}`, sid: sid.trim(), value: value === undefined ? undefined : value.trim(), sources: sources.replace(/[[\]"']/g, "").split(",").map((s) => s.trim()).filter(Boolean), rationale: rest.join("\t").trim() };
  });
}

const settledPath = require("path").join(require("path").dirname(draftPath), ".settled", require("path").basename(draftPath));
const settled = fs.existsSync(settledPath) ? JSON.parse(fs.readFileSync(settledPath, "utf8")) : null;
const writtenPath = settledPath.replace(/\.json$/, ".written.json");
const written = new Set(fs.existsSync(writtenPath) ? JSON.parse(fs.readFileSync(writtenPath, "utf8")) : []);
// The nearest id, for a misspelled one (frankfurt-school and black-conservatism, 2026-12-01: "shut-down-tax-happens").
function closest(sid) {
  const d = (a, b) => { let p = [...Array(b.length + 1).keys()]; for (let i = 1; i <= a.length; i++) { const c = [i]; for (let j = 1; j <= b.length; j++) c[j] = Math.min(p[j] + 1, c[j - 1] + 1, p[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)); p = c; } return p[b.length]; };
  let best = null, bd = Infinity;
  for (const k of statements.keys()) { const x = d(String(sid), k); if (x < bd) { bd = x; best = k; } }
  return bd <= Math.max(2, Math.floor(String(sid).length / 5)) ? best : null;
}
const show = (a) => `${a.value === null ? "null" : a.value}\t${(a.sources || []).join(",")}\t${a.rationale || ""}`;
const { answerErrors } = require("./answer-checks");
// The audit as published, for a source dropped from an answer whose rationale was kept word for word.
const publishedPath = (PEOPLE ? lib.personPath : lib.profilePath)(require("path").basename(draftPath, ".json"));
const published = (fs.existsSync(publishedPath) && JSON.parse(fs.readFileSync(publishedPath, "utf8")).answers) || {};
const check = require("./check-quotes").checker(require("path").basename(draftPath, ".json"), draft);
const speak = PEOPLE ? null : require("./speaker-check").speakers(require("path").basename(draftPath, ".json"), draft);
const errors = [], answers = {}, recordOverWords = [], prevOf = {}, skipped = [];
// Each source's "evidence" ("action" or "words"): only a person's sources carry it.
const evidenceOf = new Map((draft.sources || []).map((s) => [s.id, s.evidence]));
for (const e of entries) {
  const value = e.value === "null" || e.value === null || e.value === "" ? null : Number(e.value);
  const sources = (Array.isArray(e.sources) ? e.sources : String(e.sources || "").split(",")).map((s) => String(s).trim())
    // "none" or "-" for a row without a source (eco-socialism, 2026-12-02: 74 null rows refused for "none").
    .filter((s) => s && !/^(none|-|—|n\/a)$/i.test(s));
  const rationale = String(e.rationale || "").trim();
  const bad = [];
  if (!statements.has(e.sid)) { const near = closest(e.sid); bad.push(`no statement "${e.sid}"${near ? `; did you mean "${near}"?` : ""}`); }
  if (e.value === undefined) bad.push("no value (a line needs at least id <TAB> value)");
  else if (value !== null && ![-2, -1, 0, 1, 2].includes(value)) bad.push(`value "${e.value}" is not -2..2 or null`);
  const unknown = sources.filter((s) => !sourceIds.has(s));
  if (unknown.length) bad.push(`source(s) ${unknown.join(", ")} not in the draft's sources (add them there first)`);
  if (value !== null) {
    if (!sources.length) bad.push("a known answer needs at least one source");
    if (rationale.length < 20) bad.push("rationale missing or under 20 characters");
  }
  // Record over words (AUDIT_RULES.md), for a person's sources tagged "action" or "words" (Brandon, 2026-12-09: the
  // tool should keep it, not the validator at the end): a line citing both kinds is refused; an answer from actions
  // replaces one from words; words never replace an answer from actions.
  const untagged = PEOPLE && value !== null && !unknown.length ? sources.filter((s) => !["action", "words"].includes(evidenceOf.get(s))) : [];
  if (untagged.length) bad.push(`source(s) ${untagged.join(", ")} not tagged yet: tag each first with set_fields ({"id": "${untagged[0]}", "evidence": "action"} for what they did, "words" for what they said; a source holding both is listed twice, once per kind, under a new id like s4), then write the answer`);
  if (value !== null && !unknown.length && !untagged.length) {
    const acts = sources.filter((s) => evidenceOf.get(s) === "action"), words = sources.filter((s) => evidenceOf.get(s) === "words");
    const prev = (settled && settled[e.sid]) || (draft.answers || {})[e.sid];
    if (prev && (prev.value !== null || prev.rationale)) prevOf[e.sid] = prev;
    const prevActs = prev && prev.value !== null ? (prev.sources || []).filter((s) => evidenceOf.get(s) === "action") : [];
    if (acts.length && words.length) bad.push(`cites actions (${acts.join(", ")}) and words (${words.join(", ")}): record over words, so write this line again with only the action source(s) (${acts.join(", ")}) in the sources column and a rationale that rests on what they show, not on the words (${words.join(", ")}); a line that still cites a words source is refused again`);
    // Skipped, not refused (byron-donalds, bertrand-russell and 27 more, 2026-12-09/10: one such line sent back a whole
    // batch of good ones, and sessions repeated the call unchanged): the answer from actions stays, the rest is written.
    else if (words.length && prevActs.length) { skipped.push(`${e.sid}: not written. It is already answered from the record (${prevActs.join(", ")}, action) as ${show(prev)}; words never set aside an action, so that answer stays. To change it, write the line again citing action sources only; otherwise leave it`); continue; }
    else if (acts.length && prev && prev.value !== null && (prev.sources || []).some((s) => evidenceOf.get(s) === "words")) recordOverWords.push(e.sid);
  }
  if (!prevOf[e.sid] && !bad.length) { const p0 = (settled && settled[e.sid]) || (draft.answers || {})[e.sid]; if (p0 && (p0.value !== null || p0.rationale)) prevOf[e.sid] = p0; }
  if (answers[e.sid]) bad.push(`"${e.sid}" given twice`);
  // Skipped, not refused (austromarxism, orthodox-marxism and 5 more, 2026-12-15/16: one such line sent back the batch).
  if (settled && settled[e.sid] && !written.has(e.sid)) { skipped.push(`${e.sid}: not written. It isn't in the statements file: its answer is settled from an earlier pass and stays as it is (a source you dropped is taken out of it when it comes back); leave it`); continue; }
  if (!bad.length) bad.push(...answerErrors({ value, rationale, sources }, draft.sources, { people: PEOPLE, old: published[e.sid] }));
  // A quote whose full sentence speaks as "I" or "we" needs a second one showing the position is the subject's
  // (scripts/speaker-check.js). That line is left out and the rest written.
  if (!bad.length && speak && value !== null) {
    const quotes = [...rationale.matchAll(/["“]([^"”]+)["”]/g)].map((m) => m[1].trim()).filter((q) => q.split(/\s+/).length >= 3);
    const why = speak.problem(quotes.flatMap((quote) => sources.filter((s) => !check(s, quote)).map((source) => ({ source, quote }))), value);
    if (why) { skipped.push(`${e.sid}: not written. ${why}. Quotes go in the rationale`); continue; }
  }
  if (bad.length) errors.push(`${e.where}: ${bad.join("; ")}`);
  else answers[e.sid] = { value, rationale, sources };
}
if (errors.length) { console.error(`nothing written; fix these and run again:\n${errors.join("\n")}`); process.exit(1); }
if (!entries.length) { console.error("no answers in the input"); process.exit(1); }
if (!Object.keys(answers).length) { console.log(`nothing written; ${skipped.length} line(s) skipped:\n${skipped.join("\n")}`); process.exit(0); }
const replaced = [], before = settled ? JSON.parse(JSON.stringify(settled)) : {};
if (settled) {
  // Set aside: out of the draft, into .settled, with the sources the answers cite.
  for (const sid of Object.keys(answers)) if (settled[sid]) replaced.push(sid);
  for (const sid of Object.keys(answers)) if (draft.answers) delete draft.answers[sid];
  fs.writeFileSync(settledPath, JSON.stringify({ ...settled, ...answers }, null, 2) + "\n");
  fs.writeFileSync(writtenPath, JSON.stringify([...new Set([...written, ...Object.keys(answers)])], null, 0) + "\n");
  const srcPath = settledPath.replace(/\.json$/, ".sources.json");
  const kept = fs.existsSync(srcPath) ? JSON.parse(fs.readFileSync(srcPath, "utf8")) : [];
  const cited = new Set(Object.values(answers).flatMap((a) => a.sources));
  for (const src of draft.sources || []) if (cited.has(src.id) && !kept.some((k) => k.id === src.id)) kept.push(src);
  fs.writeFileSync(srcPath, JSON.stringify(kept, null, 2) + "\n");
} else draft.answers = { ...(draft.answers || {}), ...answers };
fs.writeFileSync(draftPath, lib.formatAudit(draft));
// Quotes in the rationales, against the cited sources' saved copies: a quote passes if any of them holds it.
const badQuotes = [];
let quotes = 0;
for (const [sid, a] of Object.entries(answers)) {
  if (a.value === null) continue;
  for (const m of a.rationale.matchAll(/["“]([^"”]+)["”]/g)) {
    const q = m[1].trim();
    if (q.split(/\s+/).length < 3) continue;
    quotes++;
    const why = a.sources.map((s) => check(s, q));
    if (why.every(Boolean)) badQuotes.push(`  ${sid}: "${q.length > 80 ? q.slice(0, 80) + "…" : q}" (${a.sources.map((s, i) => `${s}: ${why[i]}`).join("; ")})`);
  }
}
const listFile = draftPath.replace(/\.json$/, ".statements.txt");
let left = "", next = "";
if (listFile !== draftPath && fs.existsSync(listFile)) {
  const lines = fs.readFileSync(listFile, "utf8").split("\n").filter((l) => !(/^[\w-]+: /.test(l) && answers[l.split(":")[0]]));
  // Theme headings with no statement left under them go too.
  const kept = lines.filter((l, i) => !/^## /.test(l) || lines.slice(i + 1).find((x) => /^(## |[\w-]+: )/.test(x))?.startsWith("## ") === false);
  const n = kept.filter((l) => /^[\w-]+: /.test(l)).length;
  kept[0] = require("./lib").statementsHeader(n);
  fs.writeFileSync(listFile, kept.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n");
  left = `; ${n} left to search in ${require("path").basename(listFile)}`;
  // The first theme left, to search next.
  const at = kept.findIndex((l) => /^## /.test(l)), end = kept.findIndex((l, i) => i > at && /^## /.test(l));
  // At most NEXT_MAX of them (african-socialism, 2026-12-02: a theme of 130 statements, about 3,500 tokens, came back
  // after every call); the statements tool lists the rest.
  const theme = kept.slice(at, end > -1 ? end : undefined).filter((l) => l.trim()), NEXT_MAX = 25;
  const more = theme.length - 1 - NEXT_MAX;
  if (at > -1) next = `\n\nNext to search:\n${theme.slice(0, NEXT_MAX + 1).join("\n")}${more > 0 ? `\n(${more} more in this theme: the statements tool)` : ""}${end > -1 ? `\n(the other themes, ${kept.slice(end).filter((l) => /^## /.test(l)).map((l) => l.slice(3).trim()).join(", ")}: the statements tool)` : ""}`;
}
// A replaced answer is printed in full: it is out of the draft, and the session may want to merge it into the new one.
// Each answer written over an earlier one is printed in full with the sources it no longer cites and their tags
// (emmanuel-macron, mohamed-bin-zayed-al-nahyan, 2026-12-09: "replaced" and "set aside" didn't say which answers or
// sources were dropped). An answer from an earlier pass or one the draft held counts, not only one written this pass.
const tag = (id) => evidenceOf.get(id) ? `${id} (${evidenceOf.get(id)})` : id;
const was = Object.entries(prevOf).filter(([sid]) => answers[sid]).map(([sid, old]) => {
  const dropped = (old.sources || []).filter((x) => !answers[sid].sources.includes(x));
  const why = recordOverWords.includes(sid) ? " (record over words: an answer from actions replaces one from words)" : "";
  return `\n${sid} replaced${why}; it was:\n  ${show(old)}\nnow:\n  ${show(answers[sid])}${dropped.length ? `\nno longer cited: ${dropped.map(tag).join(", ")}` : ""}`;
}).join("");
// Counted within this call (intellectual-property, 2026-12-02: "set 120 answer(s) (0 known)" for 120 nulls was unclear).
const nKnown = Object.values(answers).filter((a) => a.value !== null).length;
console.log(`set ${Object.keys(answers).length} answer(s) in this call: ${nKnown} with a value, ${Object.values(answers).length - nKnown} null${settled ? ", set aside with the earlier passes' answers (the driver puts them all back in the audit), so they no longer show in the draft or the statements file; writing one again replaces it" : ""}${left}${was}${/no longer cited/.test(was) ? "\nTo keep a source that is no longer cited, write the statement again citing it too (a line may not mix action and words sources)." : ""}}${skipped.length ? `\n${skipped.length} line(s) skipped, the rest written:\n${skipped.join("\n")}` : ""}${quotes ? (badQuotes.length ? `\n${badQuotes.length} of ${quotes} quote(s) not found in the sources cited (written anyway; fix the quote or its source and write the answer again):\n${badQuotes.join("\n")}` : `\n${quotes} quote(s) found in the sources cited.`) : ""}${next}`);
