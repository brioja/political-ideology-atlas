// Passage search for audits: the paragraphs of a subject's saved texts that match a pattern, with file and line, in
// pages of capped size (Brandon, 2026-11-27: lane sessions read whole sources, 20–40 kB per call carried on every
// later turn, or wrote their own grep, keyword-in-context, page-finding and line-reading helpers, one set per session).
//   node scripts/passages.js <id> <regex> [<regex> ...] [--in <dir | file | s2,s5> ...] [--brief [N]] [--context N] [--chars N]
//                            [--page N] [--files]
//   node scripts/passages.js <id> --counts <patterns-file | -> [--in ...]
//   node scripts/passages.js <id> --lines <a-b> <s4 | file>
// Searches scratchpad/sources/<id>/ and ~/.cache/political-ideology-atlas/corpora/ideology-books/<id>/ (the .txt, .md
// and .jsonl files); --in searches only the paths, files and source ids (s2,s5, or named ids) it names instead (a corpus folder, a
// reference book). A source's saved copy is found through the newest
// draft of <id> (scratchpad/lane-out/*/<id>.json, else the published audit), and labelled with its id ("s4:120" is
// s4's line 120); other files of those folders by their name alone.
// The regex is case-insensitive. --case, --from and --to were taken out (2026-12-02: 5, 0 and 2 uses in 355 sessions),
// so the help the sessions read is shorter; --from N (matches from line N on) is back, as sessions
// still pass it (willy-brandt, peronism, 2026-12-15), and --to N with it (napoleon), named in the help only beside --from as tool-help.js requires.
// Several regexes (each a bare regex or "label: regex", a statement id say) are searched one after another in one call,
// each under its own heading and paged on its own (a share of the page each), so a session searches a theme's statements in one turn rather than one per turn
// (Brandon, 2026-11-30: Hindutva's session made 106 passages calls, most of them alone in a turn).
// A passage is the paragraph holding the match (text between blank lines), cut to --context lines (default 4) either
// side of it when a paragraph runs long (books without paragraph breaks), and to --chars characters (default 1,200)
// around the match, its lines joined and words split by a line-end hyphen rejoined. In a .jsonl file (one record per
// line, such as a speech dump) a passage is a record's "text" around the match, headed by its date, speaker and title.
// In a book whose text keeps its page numbers (a running head with
// the number, a number alone on a line, or PDF page breaks) each passage names the pages it lies between ("p.41-42").
// --brief prints one line per match, about 250 characters, at most N per file (default 5) and the count left over:
// to see where a source speaks of something before reading it.
// --files lists only the match count per file, most first, to choose where to look.
// --counts takes one pattern per line ("label: regex", or a bare regex) and prints, for each, the matching lines or
// records and the files with most, to choose which statements to search first. A bare --counts counts the regexes given.
// --lines prints lines a to b of a source (by id) or file, paragraphs joined, each headed by its first line number,
// up to about 8,000 characters (it says where to go on from).
const HELP = `- \`node scripts/passages.js <id> <regex> [<regex> ...] [--in <dir | file | s2,s5>]\` prints the paragraphs that match
  in the subject's saved sources and downloaded books (or only in the \`--in\` paths: a corpus folder, a book), with source
  id or file, line and, in a book, the page; a page of output at a time (\`--page 2\`). Several regexes, each bare or
  \`label: regex\`, are searched in one call, each under its own heading and paged on its own: search a theme's
  statements together (\`<id> "death-penalty: capital punishment|execution" "military-superiority: army|navy" --brief\`).
  \`--in s2,s5\`, \`--in <file>\` or \`--in <folder>\` searches only those. \`--brief\` gives one line per match, five per file
  (\`--brief 20\` for more); \`--files\` counts matches per file. \`--lines 120-180 <s4 | file>\` reads a stretch of
  a text. Use these instead of reading whole texts. \`--counts <file>\` takes one \`label: regex\` per line (one per
  statement, say) and prints how often each matches, to choose what to search first; a bare \`--counts\` does that for
  the regexes given (\`--counts-only\` is the same; with no regex it lists the texts). \`--context N\` (lines either side, default 4) and \`--chars N\` (default 1,200) size a passage; \`--from N\` starts at line N (\`--to N\` stops there);
  the regex is case-insensitive.\n`;
// --counts-only is --counts on the regexes given (tikkun-olam and others, 2026-12-05..08).
// It never takes a patterns file (steve-scalise, 2026-12-09: "--counts-only x" read "x" as one).
process.argv = process.argv.flatMap((x) => (x === "--counts-only" ? ["--counts", "@args"] : [x]));
// Near-miss options do what they mean (yamato-damashii, fujimorism, ben-shapiro, 2026-12-26..28): --in2 is another --in,
// --list-texts is --files.
process.argv = process.argv.map((a) => /^--in\d$/.test(a) ? "--in" : /^--(list-(texts|files)|texts|list)$/.test(a) ? "--files" : a);
require("./lib").cli(HELP, ["--in", "--page", "--brief", "--files", "--lines", "--counts", "--counts-only", "--context", "--chars", "--from", "--to"]);
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = path.join(__dirname, "..");
const PAGE_BYTES = 8000;
const argv = process.argv.slice(2);
const flag = (k) => { const i = argv.indexOf(k); if (i < 0) return false; argv.splice(i, 1); return true; };
const opt = (k, d) => { const i = argv.indexOf(k); if (i < 0) return d; const v = argv[i + 1]; argv.splice(i, 2); return v; };
const ins = [];
for (let i; (i = argv.indexOf("--in")) > -1;) { ins.push(argv[i + 1]); argv.splice(i, 2); }
const FILES = flag("--files");
let BRIEF = 0;
{ const i = argv.indexOf("--brief"); if (i > -1) { const n = /^\d+$/.test(argv[i + 1] || "") ? +argv[i + 1] : 5; BRIEF = Math.max(1, n); argv.splice(i, /^\d+$/.test(argv[i + 1] || "") ? 2 : 1); } }
const CONTEXT = +opt("--context", 4), PAGE = Math.max(1, +opt("--page", 1)), FROM = +opt("--from", 1) || 1;
// --to N (matches up to line N) is taken as passed, though the help leaves it out (napoleon, 2026-12-17).
const TO = +opt("--to", Infinity) || Infinity;
let CHARS = Math.max(100, +opt("--chars", 1200));
// A bare --counts (last, or before another option) counts the patterns given as arguments (anabaptism 2026-12-01,
// christian-anarchism 2026-12-02: "--counts" after the patterns was refused, though what it asked was plain).
// So does one followed by a "label: regex" (neo-confucianism, antinatalism, heathenry, kibbutz 2026-12-02/03: the
// first label was taken for a patterns file).
// So does one followed by a regex that names no file and has no slash or extension (symone-sanders-townsend,
// 2026-12-09: "--counts 'union|labor union' 'climate|global warming' ..." took the first regex for a file).
const countsRegex = (v) => v !== "-" && v !== "@args" && !/\/|\.\w{1,4}$/.test(v) && !fs.existsSync(v) && !fs.existsSync(path.resolve(ROOT, v));
{ const i = argv.indexOf("--counts"); if (i > -1 && (i === argv.length - 1 || /^--/.test(argv[i + 1]) || /^[\w-]+: /.test(argv[i + 1]) || countsRegex(argv[i + 1]))) argv.splice(i, 1, "--counts", "@args"); }
// So does one followed by a folder or one of the subject's saved texts, which is where to count, not a patterns file
// (james-a-garfield, anti-masonry, mutual-aid, 2026-12-12..14: a crash, or the text's lines read as regexes).
{ const i = argv.indexOf("--counts"), v = argv[i + 1]; if (i > -1 && v !== "@args" && v !== "-") {
  const f = [path.resolve(v.replace(/^~(?=\/|$)/, os.homedir())), path.resolve(ROOT, v)].find((x) => fs.existsSync(x)), own = [path.join(ROOT, "scratchpad", "sources") + path.sep, path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora") + path.sep];
  if (f && (fs.statSync(f).isDirectory() || own.some((d) => f.startsWith(d)))) { argv.splice(i + 1, 1, "@args"); ins.push(path.basename(f) === "index.json" ? path.dirname(f) : f); }
} }
const COUNTS = opt("--counts", null), LINES = opt("--lines", null);
let [id, pattern] = argv;
const USAGE = "usage: node scripts/passages.js <id> <regex> [<regex> ...] [--in <dir | file | s2,s5> ...] [--brief [N]] [--context N] [--chars N] [--page N] [--files]\n       node scripts/passages.js <id> --counts <patterns-file | -> [--in ...]\n       node scripts/passages.js <id> --lines <a-b> <s4 | file>";
if (!id) { console.error(USAGE); process.exit(1); }
// Options with no pattern said only "usage: ..." (2026-12-02: about 15 calls such as "--in s1,s2 --brief 12"): say what is missing.
// With no pattern at all, the texts are listed instead (2026-12-04..08: 147 calls such as "--in s1 --brief" or "--files --in
// <folder>" were refused, sessions wanting to see what a text or folder holds before searching it): each one's name, size
// and opening, then how to go on.
let OVERVIEW = !pattern && !COUNTS && !LINES;
// A space in a regex matches any run of white space, a line break included (consistent-life-ethic 2026-12-04, voluntaryism
// 2026-12-08: "reverence for all life" broke across a line, "Chinese walls" was double-spaced).
const spaced = (p) => { let out = "", cls = false; for (let i = 0; i < p.length; i++) { const c = p[i]; if (c === "\\") { out += c + (p[i + 1] || ""); i++; continue; } if (c === "[") cls = true; else if (c === "]") cls = false; if (c === " " && !cls) { while (p[i + 1] === " ") i++; out += /[*+?{]/.test(p[i + 1] || "") ? "\\s" : "[,;:]?\\s+"; } else out += c; } return out; };
// A space with its own quantifier (" *", " +") quantifies \s, not \s+ (john-lennon, 2026-12-09: "^ *JL:" was "Nothing to
// repeat"). Inline flags ("(?i)mcconnell", mitch-mcconnell 2026-12-09; "a|(?i)b", sheikh-mujibur-rahman 2026-12-12) are dropped: every search ignores case.
const regex = (p) => { try { return new RegExp(spaced(paired(String(p)).replace(/(?<!\\)\(\?[a-z]+\)/g, "")), "i"); } catch (e) { console.error(`bad regex ${p}: ${e.message}`); process.exit(1); } };
// A parenthesis with no partner ("reason ('aql|", "Evans (2008|": khomeinism, responsibility-to-protect, 2026-12) is the character.
const paired = (p) => {
  const open = [], lone = []; let cls = false;
  for (let i = 0; i < p.length; i++) { const c = p[i]; if (c === "\\") i++; else if (cls) cls = c !== "]"; else if (c === "[") cls = true; else if (c === "(") open.push(i); else if (c === ")" && open.pop() === undefined) lone.push(i); }
  return [...lone, ...open].sort((a, b) => b - a).reduce((t, i) => `${t.slice(0, i)}\\${t.slice(i)}`, p);
};
// "label: regex", or a bare regex; "page: ?33" is a bare one, its space quantified (eugene-v-debs, 2026-12-15: "Nothing to repeat").
const labelled = (l) => { const m = /^([\w-]+):\s+(?![?*+{])(.+)$/.exec(l); return m ? { label: m[1], re: regex(m[2]) } : { label: l, re: regex(l) }; };
const home = (p) => p.replace(/^~(?=\/|$)/, os.homedir());

// The draft's sources and their saved copies: source id -> files, file -> source id.
const LIB = path.join(ROOT, "scratchpad", "sources", id);
const draftFile = () => {
  const out = path.join(ROOT, "scratchpad", "lane-out");
  const drafts = (fs.existsSync(out) ? fs.readdirSync(out) : []).map((d) => path.join(out, d, `${id}.json`)).filter((f) => fs.existsSync(f))
    .sort((a, b) => fs.statSync(b).mtimeMs - fs.statSync(a).mtimeMs);
  return drafts[0] || [path.join(ROOT, "audits", "profiles", `${id}.json`), path.join(ROOT, "audits", "people", `${id}.json`)].find((f) => fs.existsSync(f)) || null;
};
const lib = require("./lib"), { sameUrl, archiveItem, youtubeCaptions, textLines } = lib;
const bySid = new Map(), sidOf = new Map();
let draftSources = [], savedIndex = [];
{
  let sources = [], index = [];
  const df = draftFile();
  try { sources = draftSources = (JSON.parse(fs.readFileSync(df, "utf8")).sources || []); } catch {}
  try { const j = JSON.parse(fs.readFileSync(path.join(LIB, "index.json"), "utf8")); index = Array.isArray(j) ? j : j.files || []; } catch {}
  savedIndex = index;
  for (const s of sources) {
    // An archive.org item's pages and files are one source, as in the quote check (joseph-smith, 2026-12-17: a book cited
    // by its /details/ page was searched in that page's menus alone). Its /details/ page is left out once the text is saved.
    const item = archiveItem(s.url), all = index.filter((it) => it && it.file && (sameUrl(it.url, s.url) || (item && archiveItem(it.url) === item)));
    // A source with a "library" book is that book, not the catalog page or the other books cited by it (save-sources.js).
    const book = s.library ? all.filter((it) => it.library === s.library && fs.existsSync(path.join(LIB, it.file))) : [], copies = book.length ? book : all;
    // Unless the /details/ copy is the longer one: it holds the book, and the file a part of it (peter-navarro, 2026-12-31:
    // 75 KB of 570 KB was searched, and the quote check found what passages didn't).
    const size = (it) => { try { return fs.statSync(path.join(LIB, it.file.replace(/\.(html?|pdf)(\.gz)?$/i, "") + (/\.(html?|pdf)(\.gz)?$/i.test(it.file) ? ".txt" : ""))).size; } catch { return 0; } };
    const files = item ? copies.filter((it) => !/\/details\//i.test(it.url)) : [], most = Math.max(0, ...files.map(size));
    const longer = files.length ? copies.filter((it) => /\/details\//i.test(it.url) && size(it) > most) : [], full = longer.length ? longer : files;
    // The copy of the very URL cited comes first: --lines reads that one (arnold-schwarzenegger, 2026-12-31: a Wayback
    // capture was cited, and the live page's "Server Error" was read).
    const exact = (it) => (it.url === s.url ? 0 : 1);
    const fl = [...(full.length ? full : copies)].sort((x, y) => exact(x) - exact(y)).map((it) => path.join(LIB, it.file))
      .flatMap((f) => {
        // A copy saved as a folder (UN General Debate speeches, "ungdc/", mahathir-mohamad 2026-12-11): its text files.
        if (fs.existsSync(f) && fs.statSync(f).isDirectory()) return fs.readdirSync(f).sort().filter((n) => /\.(txt|md)$/i.test(n)).map((n) => path.join(f, n));
        // Data saved as it came (votes.json, hansard_all.json: emily-thornberry's b1 and b2, 2026-12-26..29, were "no saved
        // copy" though the files were there) is read as it is.
        return [/\.(txt|md|muse|jsonl?|csv|xml)$/i.test(f) ? f : f.replace(/\.(html?|pdf)(\.gz)?$/i, "") + ".txt"];
      }).filter((f) => fs.existsSync(f));
    // A downloaded book cited by its archive.org page is that source's text too (scientific-communism, 2026-12-08).
    for (const d of ["ideology-books", "people-books"]) try {
      const dir = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora", d, id);
      const bj = JSON.parse(fs.readFileSync(path.join(dir, "index.json"), "utf8"));
      for (const b of Array.isArray(bj) ? bj : bj.books || []) if (b && b.file && (sameUrl(b.url, s.url) || sameUrl(b.text, s.url))) { const f = path.join(dir, b.file); if (fs.existsSync(f)) fl.push(f); }
    } catch {}
    // The book is the item's text, so its /details/ page is left out as above (halakha, 2026-12-18: hits came from the book
    // under s21, while --lines s21 read the 656-line page and found no such line).
    if (item && !full.length && fl.some((f) => !f.startsWith(LIB + path.sep))) {
      const pages = new Set(copies.filter((it) => /\/details\//i.test(it.url)).map((it) => path.join(LIB, it.file).replace(/\.(html?|pdf)(\.gz)?$/i, "").replace(/\.txt$/i, "") + ".txt"));
      fl.splice(0, fl.length, ...fl.filter((f) => !pages.has(f)));
    }
    // A video with no saved copy is the captions the youtube tool cached for it, as in the quote check.
    if (!fl.length) { const c = youtubeCaptions(s.url); if (c) fl.push(c); }
    // A page saved as both .html.gz and .txt is one text (austromarxism, 2026-12: labelled "s16/s16").
    fl.splice(0, fl.length, ...new Set(fl));
    if (fl.length) bySid.set(s.id, fl);
    // A file several sources share (a book holding the letters and the essay cited apart) is labelled with every id
    // (communization 2026-12-04, jewish-autonomism 2026-12-08: hits came out under the last id alone).
    fl.forEach((f) => sidOf.set(f, [...(sidOf.get(f) || []), s.id]));
  }
}
// The draft's source ids given first, without --in, say where to search (rob-jetten, 2026-12-30: "s9" was searched for as a word).
if (!ins.length) while (/^[a-z]\d+$/.test(argv[1] || "") && draftSources.some((x) => x.id === argv[1])) ins.push(...argv.splice(1, 1));
pattern = argv[1]; OVERVIEW = !pattern && !COUNTS && !LINES;
const BOOKS = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora", "ideology-books", id);
// --in takes a source id (s2, b3, or a named one such as "reform"), a file or a path, or several joined with commas
// (s2,b3,notes.txt).
const ID_RE = /^[a-z]\d+$/;
// A file whose own name holds commas (book titles do) is taken whole.
// A reference-library book is named by its file name too (rosa-luxemburg, antonio-gramsci, 2026-12-15/16: names with
// commas were cut at the first one, as no folder searched held the whole name).
const REFERENCE = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora", "reference", "text");
// So is a long output the server saved to the subject's helper folder (pele, 2026-12: "output-....txt").
const whole = (x) => [home(x), path.join(LIB, x), path.join(BOOKS, x), path.join(REFERENCE, x), path.join(ROOT, "scratchpad", `helpers-${id}`, x),
  // A day of Hansard by the file name its corpus tool prints (randolph-churchill, 2026-12-30).
  ...(/^debates\d{4}-\d\d-\d\d[a-z]?\.xml$/.test(x) ? [path.join(REFERENCE, "..", "..", "hansard", "debates", x)] : [])].find((f) => fs.existsSync(f));
// Parts that only together name a file are joined back (christian-zionism, 2026-12-02: a book named "..., Christian
// Zionism, And Evangelical Literalism (.txt" given with ",s5" after it).
const parts = (x) => {
  // Ids with spaces between them ("s15 s9 s14": blairism, ruhollah-khomeini, 2026-12-15).
  if (/^[a-z]\d+(?:[\s,;]+[a-z]\d+)+$/.test(String(x).trim())) return String(x).trim().split(/[\s,;]+/);
  // So are named ids and saved files' names ("b2 sovereignty", "un2021 un2022": mario-draghi, 2026-12-30).
  const words = String(x).trim().split(/[\s,;]+/);
  if (words.length > 1 && !nearOne(String(x)) && words.every((w) => draftSources.some((d) => d.id === w) || whole(w) || whole(`${w}.txt`))) return words;
  const p = String(x).split(","), out = [];
  for (let i = 0; i < p.length; i++) {
    let j = p.length;
    while (j > i + 1 && !whole(p.slice(i, j).join(","))) j--;
    out.push(p.slice(i, j).join(",")); i = j - 1;
  }
  return out.filter(Boolean);
};
// archive.org's own text name ("<slug>_djvu.txt") and a trailing "*" name the file they begin or hold
// (christian-socialism, islamic-fundamentalism, 2026-12-18).
const stemOf = (s) => path.basename(String(s)).replace(/\*+$/, "").replace(/\.txt$/i, "").replace(/_djvu$/i, "").toLowerCase();
const nearFiles = (s) => {
  const stem = stemOf(s), listing = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
  const holding = [LIB, BOOKS].flatMap((d) => listing(d).filter((n) => /\.txt$/i.test(n) && n.toLowerCase().includes(stem)).map((n) => path.join(d, n)));
  if (holding.length) return holding;
  // Then the name spelled or cut another way, and a whole file name of the reference library (lib.looseNames).
  const own = [LIB, BOOKS].flatMap((d) => lib.looseNames(listing(d), s).map((n) => path.join(d, n)));
  return own.length || !/\.txt$/i.test(s) ? own : lib.looseNames(listing(REFERENCE), s).map((n) => path.join(REFERENCE, n));
};
const near = nearFiles;
// The names to use instead of an s-id the draft doesn't have yet, so no second call is needed to list them (2026-12-30).
const savedNames = () => {
  const names = [LIB, BOOKS].flatMap((d) => { try { return fs.readdirSync(d).filter((n) => /\.txt$/i.test(n)); } catch { return []; } });
  return names.length ? `: ${names.slice(0, 15).join(" | ")}${names.length > 15 ? ` | ... (${names.length - 15} more: --files lists them)` : ""}` : " (none is saved yet: fetch_page saves one)";
};
const unsaved = [], unknownIds = [], noFile = [];
// A draft's source id that isn't letter-and-number ("reform", "agri") is an id too, unless a file has that name
// (chiang-ching-kuo, ron-johnson, 2026-12-09: 25 calls named such ids and got "no such file").
const isId = (s) => ID_RE.test(s) || (draftSources.some((x) => x.id === s) && !whole(s));
// Files listed with "|" between them, as in a regex (christian-socialism, 2026-12-18: "a.txt|b.txt").
// A name with a comma that one file holds is that file, not a list (christian-socialism, 2026-12-18: "Ballou, Adin").
const nearOne = (s) => { const n = near(s); return n.length === 1 && stemOf(s).length >= 6 ? n[0] : null; };
const resolve = (x, skipUnsaved = false) => [...new Set((whole(String(x)) ? [String(x)] : /\|/.test(x) ? String(x).split("|").map((t) => t.trim()).filter(Boolean) : String(x).includes(",") && nearOne(String(x)) ? [nearOne(String(x))] : parts(x)).flatMap((s) => {
  if (/\|/.test(s) && !whole(s)) return resolve(s, skipUnsaved);
  // A saved page's URL is its copy (communism, 2026-12-14: --in "https://openlibrary.org/...").
  if (/^https?:\/\//.test(s)) {
    const f = savedIndex.filter((it) => it && it.file && sameUrl(it.url, s)).map((it) => path.join(LIB, it.file)).map((f) => (/\.(html?|pdf)(\.gz)?$/i.test(f) ? f.replace(/\.(html?|pdf)(\.gz)?$/i, "") + ".txt" : f)).filter((f) => fs.existsSync(f));
    if (f.length) return f;
    console.error(`${s}: no saved copy of this page: save it with fetch_page, then search it`); process.exit(1);
  }
  // The label of a file several sources share ("sport/b14") names that file (ron-johnson, 2026-12-09).
  if (s.includes("/") && !whole(s) && s.split("/").every(isId)) return s.split("/").flatMap((t) => resolve(t, skipUnsaved));
  if (!isId(s)) {
    const f = whole(s);
    if (!f) {
      // A near name (a book is often named by the slug in its brackets): the files holding it, to pick from.
      const stem = stemOf(s), near = nearFiles(s);
      // One match in the subject's own folders is taken from 6 characters (dominion-theology, 2026-12-01: "James Aho").
      // A "*" says the name is cut short, so any length does ("Lee*", 2026-12-30).
      if (near.length === 1 && (stem.length >= 6 || (stem.length >= 3 && /\*$/.test(s)))) return near;
      // A name that begins several saved files (a search API's pages, "hansard-api" for hansard-api-...-01683474.txt and its
      // siblings) is all of them (harriet-harman, 2026-12-11: refused, the session searched them one by one).
      const lead = near.filter((f) => path.basename(f).toLowerCase().startsWith(stem));
      // A short one too, when every file holding it begins with it ("crec", "adl", "hrw", 2026-12-26).
      if (lead.length > 1 && (stem.length >= 6 || (stem.length >= 3 && lead.length === near.length)) && !fs.existsSync(path.join(LIB, s))) return lead;
      // A saved file's name is cut short (about 70 characters): a longer name it begins is that file (james-comer,
      // 2026-12-09: the page's full slug given).
      const cut = [LIB, BOOKS].flatMap((d) => { try { return fs.readdirSync(d).filter((n) => /\.txt$/i.test(n) && n.length >= 40 && stem.startsWith(n.replace(/\.txt$/i, "").toLowerCase())).map((n) => path.join(d, n)); } catch { return []; } });
      if (!near.length && cut.length === 1) return cut;
      // A file named exactly <stem>.txt is taken at any length (chiang-ching-kuo, 2026-12-09: "crs" for crs.txt).
      const exact = near.filter((f) => path.basename(f).toLowerCase() === `${stem}.txt`);
      if (exact.length === 1) return exact;
      // The slug in a book's brackets names it at any length, its closing bracket cut off with a long name included
      // (deism, 2026-12-01: "pts.txt" for "Palmer, Elihu - Principles of nature ... [pts.txt").
      const bySlug = near.filter((f) => new RegExp(`\\[${stem.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(\\]|\\.txt$)`, "i").test(path.basename(f)));
      if (bySlug.length === 1) return bySlug;
      // Among other texts a name that is no file is left out with a note, as an unknown id is.
      const why = `${s}: no such file or folder (not a path, and not in scratchpad/sources/${id}/ or the downloaded books)${near.length ? `; did you mean: ${near.slice(0, 5).map((f) => path.basename(f)).join(" | ")}` : "; --files with no --in lists the texts that match"}`;
      if (skipUnsaved) { noFile.push(why); return []; }
      console.error(why); process.exit(1);
    }
    return [f];
  }
  // A source the draft lists before its copy is saved (degrowth, japanese-nationalism, 2026-12-01) is told so.
  // Among other texts, it is left out with a note and the rest are searched (youth-rights, 2026-12-04: one unsaved id
  // in --in failed the whole call).
  if (!bySid.has(s) && skipUnsaved && draftSources.some((x) => x.id === s)) { unsaved.push(s); return []; }
  // So is an id the draft doesn't have (angela-merkel, eugene-v-debs, leninism and 6 more, 2026-12-15/16: one wrong id
  // among many failed the whole call).
  if (!bySid.has(s) && skipUnsaved && draftSources.length) { unknownIds.push(s); return []; }
  if (!bySid.has(s)) { console.error(draftSources.some((x) => x.id === s) ? `${s} is in the draft but has no saved copy${process.env.AUDIT_MODE === "check" ? ", and this session can't save one: judge the answer by its other sources" : " yet: save its page with fetch_page (a downloaded book with save_book), then search it"}` : draftSources.length ? `${s}: not a source in the draft (it has ${draftSources.map((x) => x.id).join(", ")}); a saved page or downloaded book not yet among them is named by its file name (--files lists them)`
    // 99 calls 2026-12-04..08 named s1, s2 ... before the draft had any source.
    : `${s}: the draft has no sources yet, so no s-ids: name a saved text by its file name${savedNames()}, or add the sources with set_fields first`); process.exit(1); }
  return bySid.get(s);
}))];
// A file is named by its source id, by its name alone if it's in the subject's library or books folder, else by path.
const show = (f) => sidOf.has(f) ? sidOf.get(f).join("/") : [LIB, BOOKS].includes(path.dirname(f)) ? path.basename(f)
  : f.startsWith(ROOT) ? path.relative(ROOT, f) : f.replace(os.homedir(), "~");
// Lines joined, a word split by a line-end hyphen rejoined.
// OCR texts mark the break with "¬" (totalitarianism 2026-12-08: "abol¬ ish"), the line ends sometimes already joined.
const VOTE = /^\d{4}-\d\d-\d\d (?:House|Senate) \d+th #\d/; // the first line of a Voteview record
const flat = (t) => t.replace(/(\p{L})¬\s*(\p{L})/gu, "$1$2").replace(/(\p{L})-[ \t]*\n\s*(\p{Ll})/gu, "$1$2").replace(/(\p{L})-[ \t]*\n\s*(?=\p{Lu})/gu, "$1-").replace(/[ \t]*\n\s*/g, " ").trim();

// The printed page numbers of a book's text, as [line, number] in order: a running head with the number, or a number
// alone on a line, kept only where they run upward in small steps; else PDF page breaks (form feeds).
function pageMarks(lines) {
  const head = /^\s*(?:(\d{1,4})\s+[A-Z][A-Z '\-.,:;]{5,}|[A-Z][A-Z '\-.,:;]{5,}\s+(\d{1,4})|(\d{1,4}))\s*$/;
  const marks = [];
  lines.forEach((l, i) => {
    const m = head.exec(l);
    if (!m) return;
    const n = +(m[1] || m[2] || m[3]), last = marks[marks.length - 1];
    if (!last || (n > last[1] && n - last[1] <= 4)) marks.push([i, n]);
  });
  if (marks.length >= 10 && marks.length * 120 >= lines.length / 4) return marks;
  const ff = [];
  lines.forEach((l, i) => { if (l.includes("\f")) ff.push([i, ff.length + 2]); });
  return ff.length >= 5 ? [[-1, 1], ...ff] : null;
}
const pageAt = (marks, i) => {
  if (!marks) return "";
  let k = -1;
  for (let j = 0; j < marks.length && marks[j][0] <= i; j++) k = j;
  const prev = k >= 0 ? marks[k][1] : null, next = marks[k + 1] ? marks[k + 1][1] : null;
  return prev && next ? ` p.${prev}-${next}` : prev || next ? ` p.${prev || next}` : "";
};

if (LINES) {
  // With one --in, --lines reads it, and a word given before it is ignored (`<id> Confucian --in s8 --lines 120-145`).
  // A range may be written a-b, a,b or a:b (apartheid, 2026-12-02: "160,166"). One number reads from that line on, a page at most (clintonism, 2026-12-01: `--lines 123 s26`).
  const m = /^(\d+)(?:(?:\s*[-,:\u2013]\s*|\s+)(\d+))?$/.exec(LINES), // "4311, 4318": vladimir-lenin, 2026-12-15
    // Words given beside the text ("<regex> --lines a-b <file>"; ethnocentrism, feudalism, thomas-aquinas, nandan-nilekani
    // 2026-12-12..15: "no such file" for the regex) are passed over: the first that names a text is read.
    given = [...(ins.length === 1 ? ins : []), ...argv.slice(1)], target = given.find((x) => isId(x) || (x !== "." && whole(x))) || given[0];
  if (!m || !target) { console.error(USAGE); process.exit(1); }
  // Several texts after --in (thomas-aquinas, barack-obama, 2026-12-11..14: "no such file" for the regex).
  // Now the same lines of each are read (jerry-brown, malcolm-turnbull, anarcho-syndicalism, 2026-12-26).
  const several = ins.length > 1 && !argv.slice(1).some((x) => isId(x) || (x !== "." && whole(x)));
  // A folder with a file's name beside it (mafia-state, 2026-12: "--in <folder> --lines 7555-7590 luke-harding-mafia") is that file.
  const inFolder = (t) => { const d = whole(t); if (!d || !fs.statSync(d).isDirectory()) return null; for (const w of argv.slice(1)) { const n = fs.readdirSync(d).filter((x) => /\.txt$/i.test(x) && x.toLowerCase().includes(stemOf(w))), hit = n.length ? n : lib.looseNames(fs.readdirSync(d), w); if (hit.length === 1) return path.join(d, hit[0]); } return null; };
  for (const f of several ? [...new Set(ins.map((x) => resolve(x)[0]))] : [inFolder(target) || resolve(target)[0]]) {
  if (!fs.existsSync(f)) { console.error(`no file ${f}`); process.exit(1); }
  // "." taken as the pattern lands here as a folder (a session's `<id> "." --in s1 --lines a-b`, 2026-11-29).
  if (!fs.statSync(f).isFile()) { console.error(`--lines reads one source or file, without a pattern: node scripts/passages.js ${argv[0]} --lines ${LINES} <s4 | file>`); process.exit(1); }
  const lines = textLines(fs.readFileSync(f, "utf8")), a = Math.max(1, +m[1]), b = Math.min(lines.length, m[2] ? +m[2] : lines.length);
  // A range past the end was printed as "lines 396-1 of 1" with nothing above it (syrian-nationalism, 2026-12-26).
  if (a > lines.length) { console.log(`${show(f)} has only ${lines.length} line${lines.length > 1 ? "s" : ""}, so there is no line ${a}${lines.length < 40 ? ": this saved copy holds little text; --files lists the subject's other texts" : ""}`); continue; }
  const marks = pageMarks(lines), out = [];
  let size = 0, i = a - 1;
  while (i < b) {
    while (i < b && !lines[i].trim()) i++;
    if (i >= b) break;
    let j = i;
    while (j + 1 < b && lines[j + 1].trim() && !VOTE.test(lines[j + 1])) j++;
    const para = `[${i + 1}${pageAt(marks, i)}] ${flat(lines.slice(i, j + 1).join("\n"))}`;
    if (size && size + para.length > PAGE_BYTES) { out.push(`[stopped at line ${i}; next: --lines ${i + 1}-${b}]`); break; }
    out.push(para); size += para.length; i = j + 1;
  }
  console.log(out.join("\n\n") + `\n[${show(f)}, lines ${a}-${Math.min(i, b)} of ${lines.length}]`);
  }
  process.exit(0);
}

// --in searches only what it names: source ids, files, folders (Brandon, 2026-11-30: three sessions gave a reference
// book or a corpus folder and got the subject's own sources first, the book's passages pushed off the page).
const roots = [...new Set(ins.length ? ins.flatMap((x) => resolve(x, true)) : [LIB, BOOKS])];
const unsavedNote = process.env.AUDIT_MODE === "check" ? `${unsaved.join(", ")} ${unsaved.length > 1 ? "have" : "has"} no saved copy, and this session can't save one: judge the answers by their other sources` : `${unsaved.join(", ")} ${unsaved.length > 1 ? "are" : "is"} in the draft but ${unsaved.length > 1 ? "have" : "has"} no saved copy yet: save ${unsaved.length > 1 ? "their pages" : "its page"} with fetch_page (a downloaded book with save_book), then search ${unsaved.length > 1 ? "them" : "it"}`;
const unknownNote = `${unknownIds.join(", ")}: not ${unknownIds.length > 1 ? "sources" : "a source"} in the draft (it has ${draftSources.map((x) => x.id).join(", ")}); a saved page or downloaded book not yet among them is named by its file name (--files lists them)`;
const skippedNote = [unsaved.length && unsavedNote, unknownIds.length && unknownNote, ...noFile].filter(Boolean).join("; ");
if (skippedNote && !roots.length) { console.error(skippedNote); process.exit(1); }
if (skippedNote) console.log(`(${skippedNote}; the other texts are searched)`);
const named = new Set(roots);
const files = [];
const walk = (p) => {
  if (!fs.existsSync(p)) return;
  const st = fs.statSync(p);
  if (st.isDirectory()) for (const f of fs.readdirSync(p).sort()) walk(path.join(p, f));
  else if (/\.(txt|md|muse|jsonl)$/i.test(p) || named.has(p)) files.push(p);
};
// The corpora all at once are too much to search (christmas-controversies, 2026-12: out of memory), and so are every
// subject's downloaded books (paul-biya, 2026-12-28).
{ const all = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora"); const books = path.join(all, "ideology-books");
  if (roots.some((r) => path.resolve(r) === books)) { console.error(`ideology-books holds every subject's books, too many to search together: name one subject's folder, as --in ${path.join(books, argv[0])}${fs.existsSync(path.join(books, argv[0])) ? "" : " (this subject has none downloaded)"}`); process.exit(1); }
  if (roots.some((r) => path.resolve(r) === all)) { console.error(`the corpora are too large to search together: name one folder, as --in corpora/reference/text (they are ${fs.readdirSync(all, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== "tools").map((e) => e.name).join(", ")})`); process.exit(1); } }
roots.forEach(walk);
if (!files.length) { console.log(`no texts in ${roots.map((r) => r.replace(os.homedir(), "~")).join(", ")}`); process.exit(0); }
if (OVERVIEW) {
  const out = [];
  for (const f of files.slice(0, 40)) {
    const raw = fs.readFileSync(f, "utf8"), lines = textLines(raw).length;
    const open = flat(raw.slice(0, 4000)).slice(0, 250);
    out.push(`${show(f)}\t${lines} lines, ${Math.round(raw.length / 1000)} kB\n  ${open}${open.length < raw.trim().length ? "…" : ""}`);
  }
  if (files.length > 40) out.push(`(${files.length - 40} more texts)`);
  console.log(`No pattern given, so these are the texts${ins.length ? " named" : ""} (${files.length}). Search them with one or more regexes ("label: regex" --in s2 --brief), or read a stretch with --lines a-b <s4 | file>.\n\n${out.join("\n")}`);
  process.exit(0);
}

// Each file as units to search: a text's lines, or a .jsonl file's records.
const norm = (t) => t.replace(/[\d\W_]+/g, " ").trim().toLowerCase();
function units(f) {
  const raw = fs.readFileSync(f, "utf8");
  if (!/\.jsonl$/i.test(f)) {
    return { raw, lines: textLines(raw) };
  }
  const records = [];
  raw.split("\n").forEach((l, i) => {
    if (!l.trim()) return;
    let r; try { r = JSON.parse(l); } catch { return; }
    const text = String(r.text || r.content || r.body || "");
    const date = String(r.date || "");
    if (text) records.push({ line: i + 1, text, head: [date, r.speaker, r.title].filter(Boolean).join(" · ") });
  });
  return { raw, records };
}
// A line matches, or a match starts on it and runs on to the next line (a phrase the text breaks, a word split by a
// line-end hyphen).
const joinNext = (a, b) => /[-¬]\s*$/.test(a) ? a.replace(/[-¬]\s*$/, "") + b.trimStart() : a + " " + b.trimStart();
// A Voteview record (header, "Q:" line, description) is shown whole and alone, its header in front: records follow each
// other without a blank line, and a description read as the next vote's (anthony-weiner, gary-condit and 4 more, 2026-12-31).
const lineHit = (lines, i, re) => re.test(lines[i]) || (i + 1 < lines.length && !VOTE.test(lines[i + 1]) && lines[i].trim() !== "" && lines[i + 1].trim() !== "" && !re.test(lines[i + 1]) && re.test(joinNext(lines[i], lines[i + 1])));
const cutStart = (text, re, chars) => Math.max(0, Math.min(Math.max(0, text.search(re)) - chars / 2, text.length - chars));
const cut = (text, re) => {
  if (text.length <= CHARS) return text;
  const start = cutStart(text, re, CHARS);
  const shown = text.slice(start, start + CHARS);
  // Other terms of the regex that the cut leaves out are named (revisionist-zionism, 2026-12-30: a paragraph cut round
  // "evacuation" hid its "liquidation").
  const all = [...new Set([...text.matchAll(new RegExp(re.source, re.flags.replace(/[gy]/g, "") + "g"))].map((m) => m[0].toLowerCase().trim()).filter((m) => m && m.length <= 60))];
  const hidden = all.filter((m) => !shown.toLowerCase().includes(m));
  return (start ? "…" : "") + shown + (start + CHARS < text.length ? "…" : "") + (hidden.length ? ` [cut from this passage: ${hidden.slice(0, 8).join(", ")}]` : "");
};

if (COUNTS) {
  if (COUNTS !== "-" && COUNTS !== "@args" && !fs.existsSync(COUNTS)) { console.error(`${COUNTS}: no such file. --counts reads its patterns from a file, one per line ("label: regex" or a bare regex).`); process.exit(1); }
  const pats = (COUNTS === "@args" ? argv.slice(1) : fs.readFileSync(COUNTS === "-" ? 0 : COUNTS, "utf8").split("\n")).map((l) => l.trim()).filter((l) => l && !l.startsWith("#"))
    .map(labelled);
  // A bare --counts with no regexes given (autonomism, 2026-12-02: "--counts --in <folder> --brief").
  // --counts-only alone (gianni-agnelli, mark-carney, voltaire, david-lloyd-george, sri-aurobindo 2026-12-09..11): no regex
  // to count, so the texts are listed with their size, as with no pattern at all.
  if (!pats.length && COUNTS === "@args") { require("child_process").spawnSync(process.execPath, [__filename, id, ...ins.flatMap((x) => ["--in", x])], { stdio: "inherit" }); process.exit(0); }
  if (!pats.length) { console.error(`no pattern to count: give the regexes after --counts ("label: regex" ...), or a file of them`); process.exit(1); }
  const loaded = files.map((f) => [f, units(f)]);
  for (const { label, re } of pats) {
    const per = loaded.map(([f, u]) => [f, (u.records ? u.records.map((r) => r.text) : u.lines).filter((t) => re.test(t)).length]).filter(([, n]) => n).sort((a, b) => b[1] - a[1]);
    const total = per.reduce((n, [, k]) => n + k, 0);
    console.log(`${label}\t${total}${per.length ? `\t${per.slice(0, 3).map(([f, n]) => `${path.basename(f).slice(0, 40)} ${n}`).join("; ")}` : ""}`);
  }
  process.exit(0);
}

// Each regex given, bare or "label: regex" (as in --counts).
const searches = argv.slice(1).map(labelled);
const MANY = searches.length > 1;
if (FILES) {
  // A file at a time (a corpus folder can be large), each search's counts kept.
  const counts = searches.map(() => []);
  for (const f of files) {
    const u = units(f);
    searches.forEach(({ re }, k) => { const n = u.records ? u.records.filter((r) => re.test(r.text)).length : u.lines.filter((_, i) => lineHit(u.lines, i, re)).length; if (n) counts[k].push([f, n]); });
  }
  console.log(searches.map(({ label }, k) => {
    const c = counts[k].sort((a, b) => b[1] - a[1]);
    return (MANY ? `## ${label}\n` : "") + (c.length ? c.map(([f, n]) => `${n}\t${show(f)}`).join("\n") : `no match in ${files.length} file(s)`);
  }).join("\n\n"));
  process.exit(0);
}

// One passage per paragraph: later matches in a paragraph already shown are skipped, as are repeats of a passage
// already shown (running page headers) and a text saved twice (sources/ and ideology-books/). A file is read once, and
// each search keeps its own passages and repeats; with several, each comes under its own heading.
const found = searches.map(() => ({ list: [], seen: new Set() })), seenFiles = new Set();
for (const f of files) {
  const u = units(f), key = norm(u.raw.slice(0, 20000));
  if (seenFiles.has(key)) continue;
  seenFiles.add(key);
  const marks = u.records ? null : pageMarks(u.lines);
  searches.forEach(({ re }, k) => {
    const { list, seen } = found[k];
    // Votes differ by their numbers alone, which norm leaves out: their lines are the key.
    const add = (where, text) => { const key = VOTE.test(text) || / \[\d{4}-\d\d-\d\d \w+ \d+th #/.test(where) ? `${where}\n${text}` : norm(text); if (seen.has(key)) return false; seen.add(key); list.push(`${where}\n${text}`); return true; };
    const hits = [];
    if (u.records) {
      for (const r of u.records) if (r.line >= FROM && r.line <= TO && re.test(r.text)) hits.push([`${show(f)}:${r.line}${r.head ? ` (${r.head})` : ""}`, r.text]);
    } else {
      const lines = u.lines;
      let shownTo = -1;
      for (let i = FROM - 1; i < Math.min(lines.length, TO); i++) {
        if (i <= shownTo || !lineHit(lines, i, re)) continue;
        const ctx = BRIEF ? 1 : CONTEXT;
        let a = i, b = i, vote = i;
        while (vote > 0 && i - vote < 2 && !VOTE.test(lines[vote]) && lines[vote - 1].trim()) vote--;
        const isVote = VOTE.test(lines[vote]);
        if (isVote) { a = vote; while (b < lines.length - 1 && lines[b + 1].trim() && b - a < 2 && !VOTE.test(lines[b + 1])) b++; }
        else {
          while (a > 0 && lines[a - 1].trim() && i - a < ctx) a--;
          while (b < lines.length - 1 && lines[b + 1].trim() && b - i < ctx && !VOTE.test(lines[b + 1])) b++;
        }
        const text = flat(lines.slice(a, b + 1).join("\n")), chars = BRIEF ? 250 : CHARS;
        // Later matches are skipped only as far as the cut text reaches (hillary-clinton, 2026-12-27: a long paragraph's
        // further matches were neither shown nor counted).
        shownTo = b;
        if (text.length > chars) {
          const end = cutStart(text, re, chars) + chars;
          for (shownTo = i; shownTo < b && flat(lines.slice(a, shownTo + 2).join("\n")).length <= end;) shownTo++;
        }
        hits.push([`${show(f)}:${i + 1}${pageAt(marks, i)}${isVote && text.length > chars ? ` [${lines[a].trim()}]` : ""}`, text]);
      }
    }
    if (!BRIEF) { hits.forEach(([w, t]) => add(w, cut(t, re))); return; }
    const keep = CHARS;
    CHARS = 250;
    let n = 0, tried = 0;
    for (const [w, t] of hits) {
      if (n >= BRIEF) break;
      tried++;
      if (add(w, cut(t, re))) { list[list.length - 1] = list[list.length - 1].replace("\n", "  "); n++; }
    }
    CHARS = keep;
    if (tried > n) list.push(`  (${show(f)}: ${tried - n} more repeat a passage shown)`);
    if (hits.length > tried) list.push(`  (${show(f)}: ${hits.length - tried} more; --in ${sidOf.has(f) ? sidOf.get(f)[0] : show(f)} --brief ${hits.length}${FROM > 1 ? ` --from ${FROM}` : ""}${TO < Infinity ? ` --to ${TO}` : ""} for all)`);
  });
}
// Pages of about PAGE_BYTES each; with several searches, each search is paged on its own, with its share of about
// 32,000 characters a page (at least 2,000): one call shows every search's first page, under the tool server's cut.
const paged = (list, bytes) => {
  const pages = [[]];
  let size = 0;
  for (const p of list) {
    if (size && size + p.length > bytes) { pages.push([]); size = 0; }
    pages[pages.length - 1].push(p);
    size += p.length + 2;
  }
  return pages;
};
const SEP = BRIEF ? "\n" : "\n\n";
if (MANY) {
  const bytes = Math.max(2000, Math.min(PAGE_BYTES, Math.floor(32000 / searches.length)));
  let more = false;
  console.log(searches.map(({ label }, k) => {
    const list = found[k].list;
    if (!list.length) return `## ${label}\nno match in ${seenFiles.size} file(s)`;
    const pages = paged(list, bytes);
    if (PAGE > pages.length) return `## ${label}\n(all shown on earlier pages)`;
    more = more || PAGE < pages.length;
    const before = pages.slice(0, PAGE).reduce((n, p) => n + p.length, 0);
    return `## ${label}\n${pages[PAGE - 1].join(SEP)}\n[${label}: passages ${before - pages[PAGE - 1].length + 1}-${before} of ${list.length}]`;
  }).join("\n\n"));
  console.log(`\n[${more ? `next: --page ${PAGE + 1} for the searches with more; ` : ""}--files counts matches per file]`);
  process.exit(0);
}
const passages = found[0].list;
if (!passages.length) {
  // A scan that splits words ("racis t regim e"; paul-biya, 2026-12-31: check_quotes found what this didn't): a phrase
  // not found as written is looked for by its letters alone.
  const bare = (t) => t.toLowerCase().replace(/[^\p{L}\p{M}]/gu, "");
  const phrases = ins.length ? [...new Set(String(argv[1] || "").split("|").filter((x) => /^[\p{L}\p{M}\s,'’-]+$/u.test(x)).map(bare).filter((x) => x.length >= 10))] : [];
  const split = [];
  for (const f of phrases.length ? files : []) {
    const u = units(f); if (!u.lines) continue;
    let all = ""; const starts = [];
    for (const l of u.lines) { starts.push(all.length); all += bare(l); }
    for (const x of phrases) for (let at = all.indexOf(x); at >= 0 && split.length < 10; at = all.indexOf(x, at + x.length)) {
      let i = 0, hi = starts.length - 1;
      while (i < hi) { const m = (i + hi + 1) >> 1; if (starts[m] <= at) i = m; else hi = m - 1; }
      split.push(`${show(f)}:${i + 1}\n${flat(u.lines.slice(Math.max(0, i - 2), i + 4).join("\n")).slice(0, CHARS)}`);
    }
  }
  console.log(split.length ? `no match as written, but the same letters with other spacing (this scan splits words):\n\n${split.join("\n\n")}` : `no match in ${files.length} file(s)`);
  process.exit(0);
}
const pages = paged(passages, PAGE_BYTES);
if (PAGE > pages.length) { console.log(`only ${pages.length} page(s)`); process.exit(0); }
console.log(pages[PAGE - 1].join(SEP));
const before = pages.slice(0, PAGE).reduce((n, p) => n + p.length, 0);
console.log(`\n[passages ${before - pages[PAGE - 1].length + 1}-${before} of ${passages.length}${PAGE < pages.length ? `; next: --page ${PAGE + 1}` : ""}; --files counts matches per file]`);
