// Checks quotes against a draft's saved sources the way validate.js does (Brandon, 2026-11-27: lane sessions wrote
// their own vq.py and quotes.py for this, which could pass a quote validate.js then failed).
//   node scripts/check-quotes.js <draft.json> <quotes-file | ->
// One quote per line: <source id> <TAB> <quote>. Blank lines and lines starting with # are skipped. A quote passes if
// its words, case, accents and punctuation aside, appear in that order in the source's saved copy
// (scratchpad/sources/<id>/, coatrack-check.js quoteText: words hyphenated across a line break match joined too). Prints OK or BAD per line; for a quote not found, how many
// of its first words were found, so the break is easy to see. Exits 1 if any line is BAD.
const HELP = `- \`node scripts/check-quotes.js <draft> <file | ->\` checks quotes, one per line \`s4<TAB>quote\`, against the saved
  copies the way validate.js does, and says where a quote that fails stops matching. A saved page not yet among the
  sources is checked by its URL in place of the id (\`https://...<TAB>quote\`).\n`;
// checker(id, draft) is the same check for set-answers.js, which runs it on the quotes in each rationale it writes.
const fs = require("fs"), path = require("path");
const { quoteNorm, quoteText } = require("./coatrack-check");

// Returns check(sid, quote): null if the quote is in that source's saved copy, else why not.
function checker(id, draft) {
  const texts = new Map();
  const textOf = (url) => { if (!texts.has(url)) texts.set(url, quoteText(id, url)); return texts.get(url); };
  return (sid, quote) => {
    // A saved page's URL in place of an id checks it before it joins the sources (futurism, ismailism, republicanism,
    // ecofeminism 2026-12-01: sessions checked quotes under the id they meant to give a source, before adding it).
    const src = /^https?:\/\//.test(sid) ? { url: sid } : (draft.sources || []).find((s) => s.id === sid);
    if (!src) return `not a source in the draft (it has ${(draft.sources || []).map((s) => s.id).join(", ") || "none"}): add the source with set_fields first, or give the saved page's URL in place of the id`;
    if (quote.length < 10) return "quote missing or under 10 characters";
    const t = textOf(src.url);
    if (t == null) return `no saved copy of ${src.url}`;
    const q = quoteNorm(quote).trim();
    if (t.includes(q)) return null;
    const words = q.split(" ");
    let n = 0;
    while (n < words.length && t.includes(` ${words.slice(0, n + 1).join(" ")}`)) n++;
    return `not in the saved copy; its first ${n} of ${words.length} words are${n < words.length ? `, then "${words.slice(n, n + 6).join(" ")}" doesn't follow` : ""}`;
  };
}
module.exports = { checker };

if (require.main === module) {
  require("./lib").cli(HELP, []);
  const [draftPath, input] = process.argv.slice(2);
  if (!draftPath || !input) { console.error("usage: node scripts/check-quotes.js <draft.json> <quotes-file | ->"); process.exit(1); }
  const check = checker(path.basename(draftPath, ".json"), JSON.parse(fs.readFileSync(draftPath, "utf8")));
  let bad = 0;
  fs.readFileSync(input === "-" ? 0 : input, "utf8").split("\n").forEach((l, i) => {
    if (!l.trim() || l.startsWith("#")) return;
    const [sid, ...rest] = l.split("\t"), where = `line ${i + 1} ${sid.trim()}`;
    const why = check(sid.trim(), rest.join("\t").trim());
    if (why) { bad++; console.log(`BAD ${where}: ${why}`); } else console.log(`OK  ${where}`);
  });
  process.exit(bad ? 1 : 0);
}
