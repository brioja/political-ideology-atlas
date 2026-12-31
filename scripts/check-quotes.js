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
const { quoteNorm, quoteText, quoteIn } = require("./coatrack-check");

// Returns check(sid, quote): null if the quote is in that source's saved copy, else why not. With corpusFile (a check
// session's <id>.corpus.txt, the records its corpus tool returned) a quote not in the saved copy is also looked for
// there, for sources saved only as a dataset's landing page (Voteview, the Congressional Record); quotes found so go in
// check.fromCorpus. check_quotes and set_verdicts both pass it, so they agree (eugene-mccarthy, 2026-12-08).
function checker(id, draft, corpusFile) {
  const texts = new Map();
  const textOf = (url) => { if (!texts.has(url)) texts.set(url, quoteText(id, url)); return texts.get(url); };
  const corpusText = corpusFile && fs.existsSync(corpusFile) ? quoteNorm(fs.readFileSync(corpusFile, "utf8")) : "";
  const fromCorpus = new Set();
  // A saved copy's file name or path in place of an id is the page it is the copy of (2026-12-11..15).
  const urlOfFile = (sid) => {
    if (!/\.txt$/i.test(sid)) return sid;
    const lib = path.join(__dirname, "..", "scratchpad", "sources", id);
    try { const j = JSON.parse(fs.readFileSync(path.join(lib, "index.json"), "utf8")); return (Array.isArray(j) ? j : j.files || []).find((e) => e && e.url && e.file === path.basename(sid))?.url || sid; } catch { return sid; }
  };
  // Other saved texts of the same source, for one whose own page is only a landing page or a table of contents:
  // - <id>.txt, a text saved before copies were indexed, for a source with a word for an id (xi-jinping's gc, enver-hoxha's
  //   as: 5 right quotes refused 2026-12-19..25; george-w-bush's tax01, 2026-12-30). Never s1 or b2: each pass numbers those anew.
  // - pages at the source's own address with only a query added, a book's chapters (manchester-liberalism's
  //   hrstMS.html?chapter_num=23: 6 right quotes refused 2026-12-25).
  const moreTexts = new Map();
  const moreOf = (sid, url) => {
    if (moreTexts.has(url)) return moreTexts.get(url);
    const dir = path.join(__dirname, "..", "scratchpad", "sources", id);
    let index = [];
    try { const j = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8")); index = Array.isArray(j) ? j : j.files || []; } catch {}
    const out = [], own = path.join(dir, `${sid}.txt`);
    if (/^[a-z][a-z-]+\d*$/i.test(sid) && !index.some((e) => e && e.file === `${sid}.txt`) && fs.existsSync(own)) out.push(quoteNorm(fs.readFileSync(own, "utf8")));
    if (/\.html?$/i.test(url || "")) for (const e of index) if (e && String(e.url).startsWith(`${url}?`)) { const t = textOf(e.url); if (t) out.push(t); }
    moreTexts.set(url, out);
    return out;
  };
  const check = (sid, quote) => {
    sid = urlOfFile(sid);
    // Several ids ("s7,b11", as an answer's sources column) or a shared file's label ("s4/b24", as passages prints it):
    // the quote is found if any of them holds it (david-pocock, 2026-12-09).
    if (!/^https?:\/\//.test(sid) && /[,\/]/.test(sid)) {
      const ids = sid.split(/[,\/]/).map((x) => x.trim()).filter(Boolean), whys = ids.map((x) => check(x, quote));
      return whys.some((w) => !w) ? null : ids.map((x, k) => `${x}: ${whys[k]}`).join("; ");
    }
    const why = savedCheck(sid, quote);
    if (!why || !corpusFile || /^not a source|^quote missing/.test(why)) return why;
    if (corpusText && quoteIn(corpusText, quoteNorm(quote))) { fromCorpus.add(quote); return null; }
    // A dataset's page never holds the speech: say what does (anthony-albanese, silvio-berlusconi, 2026-12-30).
    const url = /^https?:\/\//.test(sid) ? sid : ((draft.sources || []).find((s) => s.id === sid) || {}).url || "";
    const dataset = /dataverse|10\.7910\/DVN|10\.5281\/zenodo|zenodo\.org\/records?\/\d+\/?$/i.test(url);
    return `${why}${corpusText ? " (nor in the corpus records you looked up)" : ""}${dataset ? "; this source is a dataset, saved only as its landing page: look the speech up with the corpus tool (speaker, a word of the quote, its date), then check the quote again" : ""}`;
  };
  check.fromCorpus = fromCorpus;
  const savedCheck = (sid, quote) => {
    // A saved page's URL in place of an id checks it before it joins the sources (futurism, ismailism, republicanism,
    // ecofeminism 2026-12-01: sessions checked quotes under the id they meant to give a source, before adding it).
    const src = /^https?:\/\//.test(sid) ? { url: sid } : (draft.sources || []).find((s) => s.id === sid);
    if (!src) return `not a source in the draft (it has ${(draft.sources || []).map((s) => s.id).join(", ") || "none"}): add the source with set_fields first, or give the saved page's URL in place of the id`;
    if (quote.length < 10) return "quote missing or under 10 characters";
    const t = textOf(src.url);
    const q = quoteNorm(quote).trim();
    if (t != null && quoteIn(t, q)) return null;
    if (moreOf(sid, src.url).some((x) => quoteIn(x, q))) return null;
    if (t == null) return `no saved copy of ${src.url}`;
    // A hyphen at a line break that the PDF's text dropped leaves the halves joined ("interest-\ngroup" saved as
    // "interestgroup"; liberal-democracy 2026-12-08): the quote's hyphenated words are tried joined too.
    // Each hyphen may be joined or not ("Madisonian-style" kept, "interest-group" joined in one sentence).
    if (/\w-\w/.test(quote) && new RegExp(` ${quote.split(/(?<=\w)-(?=\w)/).map((p) => quoteNorm(p).trim()).join(" ?")} `).test(t)) return null;
    const words = q.split(" ");
    let n = 0;
    while (n < words.length && t.includes(` ${words.slice(0, n + 1).join(" ")}`)) n++;
    // What the copy has there instead, so an OCR slip or a dropped word is seen without another call (nick-fuentes,
    // 2026-12-27: quotes were cut down to a line, as the break couldn't be seen).
    const at = n >= 3 && n < words.length ? t.indexOf(` ${words.slice(0, n).join(" ")}`) : -1, start = at < 0 ? 0 : at + 1 + words.slice(0, n).join(" ").length;
    const goesOn = at < 0 ? "" : t.slice(start, start + 90).replace(/\s\S*$/, "").trim();
    return `not in the saved copy; its first ${n} of ${words.length} words are${n < words.length ? `, then "${words.slice(n, n + 6).join(" ")}" doesn't follow${goesOn ? `: the copy goes on "${goesOn}"` : ""}` : ""}`;
  };
  return check;
}
module.exports = { checker };

if (require.main === module) {
  require("./lib").cli(HELP, []);
  const [draftPath, input] = process.argv.slice(2);
  if (!draftPath || !input) { console.error("usage: node scripts/check-quotes.js <draft.json> <quotes-file | ->"); process.exit(1); }
  const check = checker(path.basename(draftPath, ".json"), JSON.parse(fs.readFileSync(draftPath, "utf8")), draftPath.replace(/\.json$/, ".corpus.txt"));
  let bad = 0;
  // set_verdicts' form ([{"source", "quote"}]) is read too, and a line with a space or colon in place of the tab, when it
  // begins with one of the draft's ids (joe-biden, 2026-12-16: every line refused, ids and all).
  const text = fs.readFileSync(input === "-" ? 0 : input, "utf8"), ids = new Set((JSON.parse(fs.readFileSync(draftPath, "utf8")).sources || []).map((s) => s.id));
  let lines = text.split("\n");
  if (/^\s*[[{]/.test(text)) try { lines = [JSON.parse(text)].flat().flatMap((x) => x.quotes || [x]).map((q) => typeof q === "string" ? q : `${q.source || q.id}\t${String(q.quote || q.text || "").replace(/\s+/g, " ")}`); } catch {}
  // A list of strings that isn't quite JSON (a tab inside the strings) is read one string a line, and a line's own mark
  // before the id (">", "-", "*") is dropped (malcolm-x, 2026-12-27: right quotes were "not a source in the draft").
  if (/^\s*\[\s*"/.test(text) && lines.join("\n") === text) lines = text.trim().replace(/^\[\s*"|"\s*\]$/g, "").split(/"\s*,\s*"/);
  lines.forEach((l, i) => {
    if (!l.trim() || l.startsWith("#")) return;
    const marked = /^\s*(?:[>*\-•]\s*|["'`])([A-Za-z][\w-]*)(?=\\?t|[\s:])/.exec(l);
    if (marked && ids.has(marked[1])) l = l.slice(l.indexOf(marked[1]));
    if (!l.includes("\t")) { const m = /^\s*(?:\\t)?([A-Za-z][\w-]*)(?:\\t|\s*:\s*|\s+)(.+)$/.exec(l); if (m && ids.has(m[1])) l = `${m[1]}\t${m[2]}`; }
    const [sid, ...rest] = l.split("\t"), where = `line ${i + 1} ${sid.trim()}`;
    // A quote copied out of JSON has its letters as escapes (artiguism, 2026-12-30: "pol\\u00edtica").
    const quote = rest.join("\t").trim().replace(/\\u([0-9a-fA-F]{4})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
    const why = check(sid.trim(), quote);
    if (why) { bad++; console.log(`BAD ${where}: ${why}`); } else console.log(`OK  ${where}`);
  });
  process.exit(bad ? 1 : 0);
}
