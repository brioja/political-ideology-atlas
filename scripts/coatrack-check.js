// Coatrack check for ideology audits (audits/AUDIT_RULES.md, "No coatracks"; Brandon, 2026-11-05): the sources
// have to discuss the ideology, so another subject's sources can't answer for it. Run by validate.js. All of the
// check's logic lives here.
//   - A defining source (kind "reference", "scholarly" or "secondary") must contain the ideology's name or one of
//     its `aliases` in its saved text.
//   - A primary source ("primary" or "program") passes if its own text names the ideology, if it is a key work
//     with a quote naming it by title from the sources that discuss the ideology, or if its author is a key figure.
//     Audits under rules 7 and before also tie one by counting its title in those sources (below).
//   - It is a check, not the rules (Brandon, 2026-11-27): it catches sources that are plainly about something else,
//     and leaves whether a source speaks for the ideology to the auditor. Nothing is counted from rules 8: a key
//     figure or key work is tied by its "evidence" quotes.
//   - Wikipedia is never a defining source. An alias must be a name (a coined word counts), not an everyday word.
//   - Aliases are liberal (Brandon, 2026-11-05): any name for the ideology, as long as it is a name
//     (not an everyday word) and no other ideology's name or alias.
// Texts are the copies saved in scratchpad/sources/<id>/ (index.json maps each file to its URL): the
// plain-text extract where there is one, else the gunzipped HTML with its tags stripped. A source
// with no saved copy can't be checked and is reported as unchecked.
"use strict";
const fs = require("fs");
const path = require("path");
const zlib = require("zlib");
const lib = require("./lib");
// A Wikipedia title without its trailing disambiguator ("Radical right (Europe)" -> "Radical right").
const plainName = (t) => String(t).replace(/\s*\([^)]*\)\s*$/, "").trim();

// The rules version from which nothing is counted (validate.js CURRENT_RULES): a primary text's title and a key
// figure's surname tie only through "evidence" quotes.
const COUNTS_UNTIL = 8;
const LIB_DIR = path.join(lib.ROOT, "scratchpad", "sources");
// Entities decoded first, in quote and saved copy alike: a copy saved with "&rsquo;" matches a quote typed "’" (2026-12-01).
// Soft hyphens and zero-width characters are invisible in the text, so they join the letters around them
// ("distri\u00ADbution"; eugene-mccarthy, amenhotep-iii 2026-12-08: check_quotes refused words a PDF split with them).
// Any script's letters count (ahimsa, charvaka 2026-12-05: a name or quote in Devanagari came out empty), and a
// possessive's "'s" is dropped (treatment-of-women-by-the-taliban 2026-12-05: "the Taliban’s treatment of women" didn't
// name "Taliban treatment of women").
const norm = (s) => ` ${lib.decodeEntities(String(s || "")).replace(/[\u00AD\u200B-\u200D\u2060\uFEFF]/g, "").replace(/(\p{L})['’‘´`ʼ′][sS](?!\p{L})/gu, "$1").replace(/ß/g, "ss").normalize("NFKD").replace(/[̀-ͯ]/g, "").toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, " ").trim()} `;
const { sameUrl, archiveItem } = lib;

function readText(file) {
  // A folder copy (UN General Debate speeches saved as "ungdc/", mahathir-mohamad and recep-tayyip-erdogan 2026-12-11):
  // all its text files count as one.
  if (fs.existsSync(file) && fs.statSync(file).isDirectory()) return fs.readdirSync(file).sort().filter((f) => /\.(txt|md)$/i.test(f)).map((f) => fs.readFileSync(path.join(file, f), "utf8")).join("\n");
  // An Anarchist Library .muse file is plain text with markup (nestor-makhno, 2026-12-08: save_book kept two as .muse,
  // and their quotes were "no saved copy").
  if (/\.(txt|md|muse)$/i.test(file)) return fs.readFileSync(file, "utf8");
  // A saved API answer (hansard-api search, emily-thornberry 2026-12-09: quotes were "no saved copy"): its string values,
  // one per line, so a quote matches the text and not its JSON escapes.
  if (/\.json$/i.test(file)) {
    const out = [], walk = (v) => { if (typeof v === "string") out.push(v); else if (v && typeof v === "object") Object.values(v).forEach(walk); };
    try { walk(JSON.parse(fs.readFileSync(file, "utf8"))); } catch { return fs.readFileSync(file, "utf8"); }
    return out.join("\n");
  }
  const base = file.replace(/\.(html?|pdf)(\.gz)?$/i, "");
  if (fs.existsSync(base + ".txt")) return fs.readFileSync(base + ".txt", "utf8");
  let raw;
  if (/\.gz$/i.test(file)) raw = zlib.gunzipSync(fs.readFileSync(file)).toString("utf8");
  else if (/\.html?$/i.test(file)) raw = fs.readFileSync(file, "utf8");
  else return null;
  return raw.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ");
}

// The raw text of each saved copy of `url` in the audit's library, joined, or null if none.
function rawSourceText(id, url) {
  const dir = path.join(LIB_DIR, id);
  const ix = path.join(dir, "index.json");
  let items = [];
  try { const j = JSON.parse(fs.readFileSync(ix, "utf8")); items = Array.isArray(j) ? j : j.files || []; } catch {}
  const item = archiveItem(url);
  const texts = items.filter((it) => it && it.file && (sameUrl(it.url, url) || (item && archiveItem(it.url) === item)))
    .map((it) => { try { return readText(path.join(dir, it.file)); } catch { return null; } }).filter(Boolean);
  // A downloaded book counts with a saved page for the same URL (scientific-communism, 2026-12-08: the saved copies
  // were archive.org landing pages, menus and metadata, and every quote from the books failed).
  const book = bookText(id, url);
  if (texts.length || book) return [...texts, book].filter(Boolean).join(" ");
  // A video with none: the captions the youtube tool cached for it.
  const yt = lib.youtubeCaptions(url);
  return yt ? fs.readFileSync(yt, "utf8") : null;
}
// A downloaded book cited by its archive.org page, as the lane tells sessions to (neurodiversity, 2026-11-30: the
// page had no saved copy, so the session cited the download URL instead): its text in the books folder.
const BOOK_DIRS = ["ideology-books", "people-books"].map((d) => path.join(require("os").homedir(), ".cache", "political-ideology-atlas", "corpora", d));
function bookText(id, url) {
  for (const d of BOOK_DIRS) {
    let j; try { j = JSON.parse(fs.readFileSync(path.join(d, id, "index.json"), "utf8")); } catch { continue; }
    const t = (Array.isArray(j) ? j : j.books || []).filter((b) => b && b.file && (sameUrl(b.url, url) || sameUrl(b.text, url)))
      .map((b) => { try { return fs.readFileSync(path.join(d, id, b.file), "utf8"); } catch { return null; } }).filter(Boolean);
    if (t.length) return t.join(" ");
  }
  return null;
}
// Normalized text of each saved copy of `url` in the audit's library, or null if none.
// While check() runs, each source's texts are read and normalized once, not once per quote or name counted (most of
// pending.js's time over the ideology audits, 2026-12-07); the memo is dropped when check() returns, so nothing is
// kept between audits or goes stale.
let memo = null;
const memoized = (kind, fn) => (id, url) => {
  if (!memo) return fn(id, url);
  const k = `${kind}\0${id}\0${url}`;
  if (!memo.has(k)) memo.set(k, fn(id, url));
  return memo.get(k);
};
const sourceText = memoized("source", (id, url) => {
  const t = rawSourceText(id, url);
  return t == null ? null : norm(t);
});
// What a quote is checked against: the saved copy, and again with words hyphenated across a line break joined
// ("Bour-\ngondische" as "Bourgondische"; greater-netherlands, 2026-11-30: the quote failed though the words were there).
// A hyphen kept at a line break ("Groot-\nNederland") still matches the first copy. Only quotes use it: the joined copy
// would count names twice. An OCR copy may read the hyphen as ¬ or " ("declara\"" then "tion"; economic-system, 2026-12-02).
// The hyphen may also be a soft hyphen or U+2010/2011 (lulism, 2026-12-03: "sen\u2011" then "tido"), and the next line
// may open with an old book's running quotation mark (utilitarianism, 2026-12-04: Bentham's "regu-" then "\"  lation").
// A copy that lost its line breaks keeps the hyphen and a space mid-line (islamic-extremism, 2026-12-03: "defen- sive").
const HYPHEN_BREAK = /(\p{L})[-¬"\u00ad\u2010\u2011][ \t]*\r?\n\s*(?:["\u201c\u201d\u201e][ \t]*)?(\p{Ll})/gu;
// An OCR text keeps its "¬" mid-line once the line ends are joined (totalitarianism 2026-12-08: "abol¬ ish").
const MIDLINE_HYPHEN = /(\p{L})[-¬\u00ad\u2010\u2011][ \t]+(\p{Ll})/gu;
// The same across a page break: up to 12 lines between that are blank or don't start in lowercase (a running head
// "PLATONISM AND MYSTICISM 81", footnotes "1 Plato, Phaedrus"), dropped from the joined copy (christian-mysticism,
// 2026-12-01: "thou-" and "sand years" with the page's head between them).
const PAGE_BREAK = /(\p{L})[-¬"\u00ad\u2010\u2011][ \t]*\r?\n(?:[ \t]*(?:[^\p{Ll}\s][^\n]*)?\r?\n){1,12}?[ \t]*(\p{Ll})/gu;
// The joined copy also drops what sits inside a sentence without being part of it (anti-fascism, christian-anarchism,
// african-socialism, sexism, halakha, 2026-12-02: right quotes failed on these): footnote marks ("Land.[18] Verfechter"),
// page numbers on their own line, the running head after a PDF's page break (a form feed, then lines that are blank
// or don't start in lowercase), and HTML tags left in a saved text ("a <i>milchemet mitzvah</i>").
const FOOTNOTE_MARK = /\[\d{1,3}\]/g;
const NUMBER_LINE = /^[ \t]*\d{1,4}[ \t]*$/gm;
const PAGE_HEAD = /\f(?:[ \t]*(?:[^\p{Ll}\s][^\n]{0,80})?\r?\n){0,6}/gu;
// A tag is bounded: an OCR "<" before a letter is no tag (syndicalism, 2026-12-03: "<r" in Estey's book ran to a ">"
// 153,000 characters on and dropped every quote between from the joined copy).
const TAG = /<\/?[a-z][a-z0-9]*(?:\s[^<>]{0,300})?>/gi;
// A two-column PDF saved in layout mode has both columns on each line, a gutter of spaces between them down the page
// (androgyny, songun, rastafari, 2026-12-03/04: quotes ran into the other column's words). Page by page, the gutter is
// the place most lines have inside a gap of two spaces or more, with text on both sides, and fewest lines cross with
// text; each line is cut there and the left column read before the right one. Each side is split again, for three
// columns (rastafari: the CODESRIA Bulletin). A page with no such place (one column, a few table rows) stays as it is.
function deColumn(t) {
  const split = (lines, depth) => {
    const long = lines.filter((l) => l.trim().length >= 20);
    if (depth > 3 || long.length < 8) return lines;
    const width = lines.reduce((w, l) => Math.max(w, l.length), 0);
    if (width > 400) return lines; // lines that long are paragraphs, not a page laid out in columns
    const cover = new Array(width + 1).fill(0), cross = new Array(width + 1).fill(0);
    for (const l of lines) {
      for (const m of l.matchAll(/ {2,}/g)) {
        if (!m.index || m.index + m[0].length >= l.length) continue; // text on both sides
        for (let c = m.index; c < m.index + m[0].length; c++) cover[c]++;
      }
      for (let c = 1; c < l.length; c++) if (l[c] !== " " && l[c - 1] !== " ") cross[c]++;
    }
    let g = 0, best = -Infinity;
    for (let c = 20; c < width - 10; c++) { const v = cover[c] - 2 * cross[c]; if (v > best) [g, best] = [c, v]; }
    if (!g || cover[g] < Math.max(5, long.length / 4)) return lines;
    const left = [], right = [];
    for (const l of lines) {
      if (l.length <= g || (l[g] === " " && l[g - 1] === " ") || /^\s*$/.test(l.slice(0, g))) { left.push(l.slice(0, g).trimEnd()); right.push(l.slice(g)); }
      else {
        // Text running a little past the gutter: cut at the nearest gap within 12 characters of it.
        const near = [...l.matchAll(/ {2,}/g)].filter((m) => m.index && m.index + m[0].length < l.length && Math.abs(m.index + m[0].length / 2 - g) <= 12)
          .sort((x, y) => Math.abs(x.index + x[0].length / 2 - g) - Math.abs(y.index + y[0].length / 2 - g))[0];
        if (near) { const end = near.index + near[0].length; left.push(l.slice(0, near.index)); right.push(" ".repeat(Math.max(0, end - g)) + l.slice(end)); }
        else { left.push(l); right.push(""); }
      }
    }
    return [...split(left, depth + 1), ...split(right, depth + 1)];
  };
  return t.split("\f").map((page) => split(page.split("\n"), 0).join("\n")).join("\f");
}
// A table drawn with "|" (giorgia-meloni, 2026-12-27: a law from Normattiva, each note running down its own cell beside the
// article's text) is read a column at a time as well: consecutive rows with the same number of cells, up to a rule.
function deTable(t) {
  const out = [], cells = (l) => /^\s*\|.*\|\s*$/.test(l) && /\p{L}|\s/u.test(l.replace(/\|/g, "")) ? l.trim().slice(1, -1).split("|") : null;
  let rows = [];
  const flush = () => { if (rows.length > 1) for (let c = 0; c < rows[0].length; c++) out.push(...rows.map((r) => r[c].trimEnd()).filter((x) => x.trim())); rows = []; };
  for (const l of t.split("\n")) {
    const c = cells(l);
    if (!c || c.length < 2 || (rows.length && rows[0].length !== c.length)) flush();
    if (c && c.length > 1) rows.push(c);
  }
  flush();
  return out.join("\n");
}
// Letter-spaced words ("n o r m a l l y", "a n d"; androgyny, 2026-12-03) are joined in that copy.
const SPACED_LETTERS = /(?<!\p{L})\p{L}(?: \p{L}(?!\p{L}))+(?!\p{L})/gu;
// A quote is normalized without its footnote marks too, so "Christianarchy” [31] or" matches the joined copy.
const quoteNorm = (quote) => norm(String(quote || "").replace(FOOTNOTE_MARK, ""));
// A transcript split by timestamps (gadebate.un.org: a line "00:12" between every few words) reads as one speech
// (emmanuel-macron, 2026-12-09: quotes of more than a few words failed).
const TIMESTAMP = /^[ \t]*\d{1,2}:\d{2}(?::\d{2})?[ \t]*$/gm;
// "Communism  's  only": a space the scan put before the 's (jesuism, 2026-12-31: a right quote failed).
const SPLIT_S = /(\p{L})[ \t]+(['’][sS])(?!\p{L})/gu;
const quoteText = memoized("quote", (id, url) => {
  const t = rawSourceText(id, url);
  if (t == null) return null;
  const table = /^\s*\|.*\|.*\|\s*$/m.test(t) ? deTable(t) : "";
  const joined = (deColumn(t) + (table && `\n${table}`)).replace(SPACED_LETTERS, (m) => m.replace(/ /g, "")).replace(TAG, "").replace(FOOTNOTE_MARK, "").replace(SPLIT_S, "$1$2").replace(TIMESTAMP, "").replace(PAGE_HEAD, "\n").replace(NUMBER_LINE, "")
    .replace(HYPHEN_BREAK, "$1$2").replace(PAGE_BREAK, "$1$2").replace(MIDLINE_HYPHEN, "$1$2");
  return joined === t ? norm(t) : norm(t) + norm(joined);
});

// Is the normalized quote in the text? If not as it stands, with the spaces of both left out: OCR and PDF texts split
// words ("pro moters", "manage ment") or run them together, and the session quotes them as printed (29 quotes refused
// 2026-12-11..15). Only a quote of 20 letters or more, so a short one can't match across words. check-quotes.js uses it too.
let lastText = null, lastBare = "";
function quoteIn(t, q) {
  q = q.trim();
  if (t.includes(q)) return true;
  const bare = q.replace(/ /g, "");
  if (bare.length < 20) return false;
  if (t !== lastText) { lastText = t; lastBare = t.replace(/ /g, ""); }
  return lastBare.includes(bare);
}

// A name matches only as whole words, in its own word forms: an "-ism" also matches as -isms, -ist,
// -ists, -istic, -ian, -ians and -i ("Salafi jihadism": "Salafi jihadi", "Salafi jihadist";
// "Gandhism": "Gandhian"); any name also matches its plural. Never a bare prefix: "Communism" must
// not match "community".
function forms(n) {
  const t = n.trim();
  if (!t) return [];
  const out = [t, `${t}s`];
  // "Strongman": "strongmen" (political-strongman, 2026-12-30: two studies of strongmen "never named" it).
  if (/[a-z]{3}man$/.test(t)) out.push(t.replace(/man$/, "men"));
  const m = t.match(/^(.*?)ism$/);
  if (m && m[1].length >= 3) for (const e of ["isms", "ist", "ists", "istic", "ian", "ians", "i"]) out.push(m[1] + e);
  // Spanish, Italian, Portuguese, French and German names: "zapatismo", "zapatista" (Brandon, 2026-11-26).
  const r = t.match(/^(.*?)(ismo|isme|ismus)$/);
  if (r && r[1].length >= 3) for (const e of { ismo: ["ismos", "ista", "istas", "isti"], isme: ["ismes", "iste", "istes"], ismus: ["ismen", "ist", "isten", "istisch"] }[r[2]]) out.push(r[1] + e);
  // Russian and Ukrainian decline theirs: "рашизм", "рашизму", "рашизмом" (ruscism, 2026-12: the Rada's statement on
  // it was refused as never naming it).
  if (/[а-яіїєґ]{3}изм$/i.test(t)) for (const e of ["а", "у", "ом", "е", "і", "ові"]) out.push(t + e);
  // A German name's adjective is declined: "preußische Tugenden", "den preußischen Tugenden" (prussian-virtues, 2026-12-25).
  const g = t.match(/^(\p{L}{3,}sch)e (.+)$/u);
  if (g) for (const e of ["en", "er", "es", "em"]) out.push(`${g[1]}${e} ${g[2]}`);
  return out.map((f) => ` ${f} `);
}
// Where a text names something: the [start, end) spans of every form of every name.
const spans = (text, names) => names.flatMap(forms).flatMap((f) => { const out = []; let i = -1;
  while ((i = text.indexOf(f, i + 1)) !== -1) out.push([i + 1, i + f.length - 1]); return out; });
// Two sets of names both named in the text, by phrases that don't overlap.
const separately = (text, a, b) => { const sb = spans(text, b);
  return spans(text, a).some(([s, e]) => sb.some(([s2, e2]) => e <= s2 || e2 <= s)); };
const mentions = (text, names) => names.some((n) => forms(n).some((f) => text.includes(f)));
// How many times the text names the ideology (any name or alias, any form).
const count = (text, needles) => needles.reduce((sum, f) => { let k = 0, i = -1; while ((i = text.indexOf(f, i + 1)) !== -1) k++; return sum + k; }, 0);
const mentionCount = (text, names) => count(text, [...new Set(names.flatMap(forms))]);
// A primary text is named by the head of its title (before any comma, colon or bracket), only when
// that head is distinctive: two words or more ("Farewell Address", not "Speech").
// A title given in another language is often followed by its translation in brackets
// ("Aufzeichnungen eines Oekonomen (Notes of an Economist)"): both count.
const titleHeads = (t) => {
  const raw = String(t || "");
  const heads = [raw.split(/[,:;(\u2013\u2014]| - /)[0]];
  const m = raw.match(/^[^(]*\(([^)]+)\)/);
  if (m) heads.push(m[1]);
  // The title without its bracketed subtitle, commas kept (ethnocacerism, 2026-12-03: "Etnonacionalismo, izquierda y
  // globalidad (visión etnocacerista)" quoted as "su libro etnonacionalismo, izquierda y globalidad").
  const unbracketed = raw.split(/\s*[([]/)[0];
  if (unbracketed && unbracketed !== raw) heads.push(unbracketed);
  // Without a leading article too: "Autobiography of a Catholic Anarchist" names "The Autobiography of a Catholic
  // Anarchist", with or without a Wikipedia article (christian-anarchism, eco-socialism, 2026-12-02).
  for (const h of [...heads]) { const bare = h.replace(/^\s*(the|an?)\s+/i, ""); if (bare !== h) heads.push(bare); }
  return heads.map(norm).filter((h) => h.trim().split(" ").length >= 2);
};
// How a rationale names a source: the head of its title (as above), its author (two words or more, without a
// bracket), and an organisation author's initials ("ISO" for "International Socialist Organization"). For the
// validate.js check on a source dropped from an answer whose rationale still names it, and for drop-source.js.
const sourceNames = (s) => {
  const out = new Set(titleHeads(s && s.title));
  const au = String((s && s.author) || "").replace(/\([^)]*\)/g, " ").trim();
  if (norm(au).trim().split(" ").length >= 2) out.add(norm(au));
  const words = au.split(/\s+/).filter((w) => w && !/^(of|the|and|for|in|de|du|la|le|des|und|der)$/i.test(w));
  if (words.length >= 3 && words.every((w) => /^\p{Lu}/u.test(w))) out.add(` ${words.map((w) => w[0]).join("").toLowerCase()} `);
  return [...out];
};
// The names of `dropped` that `rationale` still uses, leaving out those the cited sources carry in their own title or
// author (a kept copy of the same text: "The Treaty of Troyes, 1420" for a dropped "Treaty of Troyes" article).
const namesLeft = (rationale, dropped, cited) => {
  const r = norm(rationale), kept = cited.map((s) => norm(s.title) + norm(s.author)).join(" ");
  return sourceNames(dropped).filter((n) => r.includes(n) && !kept.includes(n)).map((n) => n.trim());
};
// Wikipedia never defines an ideology (audits/AUDIT_RULES.md section 2): it can't be a defining source.
const isWikipedia = (s) => !!s && lib.isWikipediaUrl(s.url);
// An alias is a name, not an everyday word: several words, an acronym of the name, an -ism/-ist/-ian form, the eponym an
// "-ism" is named after ("Fortuyn" for "Fortuynism", "Mao" for "Maoism"), or a spelling variant of the
// name or a translation sharing its first four letters ("communisation" for "communization",
// "laïcité" for "laicism"), or a coined word: four letters or more and not in the English word list
// (Brandon, 2026-11-14: "Neoreaction" for Dark Enlightenment, "Ancap", "Radfem"; "Equality" and
// "Moderate" stay out). Be liberal with aliases: what
// the check exists to catch is a broader ideology's name ("communism" for World communism), and the
// uniqueness check stops that.
let english = null;
const isEnglish = (w) => {
  if (!english) english = new Set(fs.readFileSync(path.join(__dirname, "english-words.txt"), "utf8").split("\n").filter((x) => x && !x.startsWith("#")));
  return english.has(w);
};
const isCoined = (w) => /^[a-z]{4,}$/.test(w) && !isEnglish(w);
const isName = (al, name) => { const w = norm(al).trim().split(" "); if (w.length >= 2) return true;
  if (isCoined(w[0])) return true;
  const flat = norm(name).trim().replace(/ /g, "");
  // An acronym of the name's words ("TERF" for trans-exclusionary radical feminism).
  const initials = norm(name).trim().split(" ").map((x) => x[0]).join("");
  if (w[0].length >= 3 && (w[0] === initials || w[0] === initials + "s")) return true;
  // "-ism" in the languages of Wikipedia's other editions too (chekism, 2026-12-26: "Чекизм", said to count, didn't).
  return /(isms?|ists?|ians?|ismo|isme|ismus|izm|izmus|изм|ізм|ызм)$/.test(w[0]) || (w[0].length >= 3 && flat.startsWith(w[0])) || (w[0].length >= 5 && flat.slice(0, 4) === w[0].slice(0, 4)); };

// Every ideology audit's name and aliases, normalized, for the uniqueness check.
// An alias, key figure or key work is a string (older audits) or carries its evidence:
// { "name" | "first" and "last" | "title": "...", "source": "s3", "quote": "verbatim passage from that source" }.
const entryName = (x) => (typeof x === "string" ? x : x && typeof x === "object"
  ? x.name || x.title || x.organisation || [x.first, x.last].filter(Boolean).join(" ") : "");
// The name a key figure is matched by: their last name ("last": "de Benoist", "bin Laden").
const figureKey = (x) => {
  // A ruler's regnal number isn't a surname: "Frederick" "II" is matched by Frederick (enlightened-absolutism, 2026-12-18:
  // the quote "Frederick the Great, ..." refused for lacking "II").
  if (x && typeof x === "object" && x.last && x.first && /^[IVXL]+\.?$/i.test(x.last.trim())) return norm(x.first);
  if (x && typeof x === "object" && x.last) return norm(x.last);
  const w = entryName(x).trim().split(/\s+/);
  return norm(w[w.length - 1]);
};
const list = (v) => (Array.isArray(v) ? v : []).map(entryName).filter((n) => n && n.trim());

let taken = null;
const ownNames = new Map(); // normalized name -> ideologies whose own name it is
// normalized name -> ideologies whose Wikipedia article it redirects to. A redirect has one target (Brandon,
// 2026-11-06), so it is that ideology's other name, audited or not, and no other ideology's alias ("race realism"
// redirects to Scientific racism, "liberal theology" to Religious liberalism).
const redirectNames = new Map();
// The kinds of source that say what an ideology holds: reference works, scholarship, and other reliable sources on it
// ("secondary": journalism, books from reputable publishers; ideologies only, Brandon 2026-11-23).
const DEFINING = ["reference", "scholarly", "secondary"];
// How often a person's surname appears, as a whole word, in an ideology's defining sources (saved, of a DEFINING kind,
// never Wikipedia). A key figure claim must name them more than the holder's sources do (Brandon, 2026-11-26).
function personMentions(id, sources, sur) {
  const re = new RegExp(`(?<![\\p{L}\\p{N}])${sur.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\p{L}\\p{N}])`, "gu");
  return (sources || []).filter((s) => s && DEFINING.includes(s.kind) && !isWikipedia(s))
    .reduce((n, s) => n + ((sourceText(id, s.url) || "").match(re) || []).length, 0);
}
// How often an ideology's own defining sources (saved, of a DEFINING kind, never Wikipedia) use a
// name, in any of its forms. Decides who owns a contested alias.
const usageCache = new Map();
function usage(id, n) {
  const key = id + "|" + n;
  if (usageCache.has(key)) return usageCache.get(key);
  let a; try { a = JSON.parse(fs.readFileSync(path.join(lib.PROFILES_DIR, id + ".json"), "utf8")); } catch { a = {}; }
  const text = (a.sources || []).filter((s) => DEFINING.includes(s.kind) && !isWikipedia(s))
    .map((s) => sourceText(id, s.url)).filter(Boolean).join(" ");
  const u = count(text, [...new Set(forms(n))]);
  usageCache.set(key, u);
  return u;
}
// Each committed audit's name and aliases, normalized, kept with its file's size and time: only audits that changed
// since are read again.
function auditNames() {
  const stamp = `${lib.fileStamp(__filename)} ${lib.fileStamp(path.join(__dirname, "lib.js"))}`, files = fs.readdirSync(lib.PROFILES_DIR).filter((f) => f.endsWith(".json"));
  const stamps = Object.fromEntries(files.map((f) => [f, lib.fileStamp(path.join(lib.PROFILES_DIR, f))]));
  const all = lib.derived("audit-names", stamp, () => ({})), out = {};
  let changed = files.length !== Object.keys(all).length;
  for (const f of files) {
    if (all[f] && all[f][0] === stamps[f]) { out[f] = all[f]; continue; }
    let a; try { a = JSON.parse(fs.readFileSync(path.join(lib.PROFILES_DIR, f), "utf8")); } catch { continue; }
    changed = true;
    out[f] = [stamps[f], [a.name, ...lib.aliasNames(a.aliases)].filter(Boolean).map((n) => [norm(n), n === a.name])];
  }
  if (changed) lib.derived("audit-names", stamp, () => out, true);
  return out;
}
function namesTaken() {
  if (taken) return taken;
  taken = new Map();
  // Every catalog entry's name is its own, audited or not (names are one to many, Brandon 2026-11-20).
  for (const e of lib.catalog()) { const k = norm(e.name); if (!ownNames.has(k)) ownNames.set(k, new Set()); ownNames.get(k).add(e.id); }
  // A title with a disambiguator ("Unionists (Ireland)") isn't the bare name ("Unionists"), so it isn't counted.
  for (const e of lib.catalog()) for (const t of lib.wikipediaOtherNames(e.id)) {
    if (plainName(t) !== t) continue;
    const k = norm(t); if (!redirectNames.has(k)) redirectNames.set(k, new Set()); redirectNames.get(k).add(e.id);
  }
  for (const [f, [, names]] of Object.entries(auditNames())) {
    const id = f.slice(0, -5);
    for (const [k, own] of names) {
      if (!taken.has(k)) taken.set(k, new Set());
      taken.get(k).add(id);
      if (own) { if (!ownNames.has(k)) ownNames.set(k, new Set()); ownNames.get(k).add(id); }
    }
  }
  return taken;
}

let takenFigures = null, committed = null, reserved = null;
// The committed ideology audits' names, dates, key figures and sources (tests pass their own list).
function profiles() {
  if (committed) return committed;
  committed = new Map();
  for (const f of fs.readdirSync(lib.PROFILES_DIR)) {
    if (!f.endsWith(".json")) continue;
    let a; try { a = JSON.parse(fs.readFileSync(path.join(lib.PROFILES_DIR, f), "utf8")); } catch { continue; }
    committed.set(f.slice(0, -5), { name: a.name, auditedAt: a.auditedAt, keyFigures: a.keyFigures, sources: a.sources });
  }
  return committed;
}
// The person each eponymous catalog ideology is named after, audited or not (audits/namesakes.json). The
// ideology reserves them as its key figure, so no other audit lists them only to lose them later
// (Brandon, 2026-11-21). Tests pass their own.
function namesakes() {
  if (reserved) return reserved;
  try { reserved = JSON.parse(fs.readFileSync(path.join(lib.ROOT, "audits", "namesakes.json"), "utf8")).namesakes || {}; } catch { reserved = {}; }
  return reserved;
}
function setProfilesForTests(map, names = null) { committed = map; reserved = names; takenFigures = null; }
// A person's name with its words in any order ("Mao Zedong", "Zedong Mao").
const personKey = (s) => norm(s).trim().split(" ").sort().join(" ");
// The audits that list each key figure.
function figuresTaken() {
  if (takenFigures) return takenFigures;
  takenFigures = new Map();
  for (const [id, a] of profiles()) for (const au of list(a.keyFigures)) {
    const k = personKey(au); if (!takenFigures.has(k)) takenFigures.set(k, new Set()); takenFigures.get(k).add(id);
  }
  return takenFigures;
}
// Whether key figure `x` is the reserved `person`: the same name in any word order, or the same surname and first
// initial ("Mohandas Gandhi" for "Mahatma Gandhi", "V. I. Lenin" for "Vladimir Lenin"; never Yuri Ivanov for
// Porfiry Ivanov). A numeral or Jr./Sr. is no surname: a regnal name ("Joseph II") counts only whole, never for
// John Paul II, and where both names give Jr. or Sr. they must agree.
const samePerson = (x, person) => {
  if (personKey(entryName(x)) === personKey(person)) return true;
  const a = norm(entryName(x)).trim().split(" "), b = norm(person).trim().split(" ");
  const gen = (w) => (w.length > 1 && /^([ivxl]+|jr|sr)$/.test(w[w.length - 1]) ? w.pop() : null);
  const ga = gen(a), gb = gen(b);
  if ([ga, gb].some((g) => g && /^[ivxl]+$/.test(g)) || (ga && gb && ga !== gb)) return false;
  return a.length >= 2 && b.length >= 2 && a[a.length - 1] === b[b.length - 1] && a[0][0] === b[0][0];
};
// The ideology named after a person, which takes them as a key figure before any other (Brandon,
// 2026-11-21: democratic centralism had listed Lenin first, so Leninism couldn't): one word, the surname
// (a final "e" dropped: de Gaulle, Gaullism) plus "-ism" or "-ianism". Stricter than isEponym, which also
// matches first names and word beginnings (Otto Bauer and Ottomanism, Mill and Millenarianism). A bare name
// ("Marcus Garvey") counts by its last word: eponyms reserved their namesakes that way (Brandon, 2026-11-21).
const namesakeOf = (x, name) => {
  const last = typeof x === "string" ? x.trim().split(/\s+/).pop() : x && typeof x === "object" ? x.last : null;
  if (!last) return false;
  const n = norm(name).trim(), w = norm(last).trim().split(" ").pop();
  return !n.includes(" ") && w.length >= 3 && [w, w.replace(/e$/, "")].some((st) => n === `${st}ism` || n === `${st}ianism`);
};
// Whether key figure `x` is the person ideology `id` is named after: its audits/namesakes.json entry (which also
// covers given names and other forms: Kemalism, "Xi Jinping Thought"), or for an ideology without one, the
// surname rule above.
const isNamesake = (x, id, name) => (namesakes()[id] ? samePerson(x, namesakes()[id]) : namesakeOf(x, name));
// The ideologies audits/namesakes.json reserves key figure `x` for.
const reservedFor = (x) => Object.entries(namesakes()).filter(([, person]) => samePerson(x, person)).map(([o]) => o);
const ideologyName = (o) => (profiles().get(o) || {}).name || (lib.catalog().find((e) => e.id === o) || {}).name;

// Key figure claims (Brandon, 2026-11-26): a pass whose defining sources present the ideology as the thought of a
// person another ideology already lists records them in "keyFigureClaims" instead of dropping them; the lane driver
// moves the claims into audits/key-figure-claims.json (scripts/key-figure-claims.js), and the holder's next pass
// decides. Traditionalist conservatism's sources made Russell Kirk the leading figure of the New Conservatism, but
// paleoconservatism, whose one source counted him only as an influence on it, had listed him first.
const CLAIMS_FILE = path.join(lib.ROOT, "audits", "key-figure-claims.json");
let claimsForTests = null;
function claims() {
  if (claimsForTests) return claimsForTests;
  try { return JSON.parse(fs.readFileSync(CLAIMS_FILE, "utf8")).claims || []; } catch { return []; }
}
function setClaimsForTests(c) { claimsForTests = c; }

// Why an alias is another name for the ideology (Brandon, 2026-11-20): every alias gives one "reason", and each is
// checked here.
//   SUPPORTED    a source says they are the same: the quote names both the alias and the ideology. Acronyms go here,
//                found by looking the acronym up ("TERF" in a dictionary): initials alone can mean several things.
//                Not a name Wikipedia files under another topic (aliasPage below).
//   SPELLING     the same name spelled differently: s/z, case, accents, spacing and hyphens aside, at most two letters
//                differ and the ending is the same ("Austro-Marxism", "communisation"), or the same words reordered
//                ("Jihadi-Salafism", "Romanian national communism" for "National communism in Romania"). Not a name Wikipedia files under another topic (aliasPage below): "modern liberalism"
//                is two letters off "Modern U.S. liberalism" but a disambiguation page. A word form ("Bolshevik", "Gaullist") or another name is a Wikipedia redirect, or SUPPORTED.
//   EPONYM       the person the "-ism" is named after ("Fortuyn" for Fortuynism).
// An entry's "name" may be a list of names with that reason and quote (lib.aliasEntries checks each name alone).
// Wikipedia's redirects to the article are not listed: they are aliases by themselves (resolve-articles.js otherNames,
// read below), so the former REDIRECT reason is refused (Brandon, 2026-11-27: a copy of a list the scripts already
// have, which went stale when Wikipedia changed). Its names in other languages, as Wikipedia gives them (the titles of
// the article's language links, the names its lead tags with a language: resolve-articles.js translations), are too, so
// the former TRANSLATION reason is refused as well (Brandon, 2026-11-29: "move TRANSLATION out of the sandbox like REDIRECT").
const ALIAS_REASONS = ["SUPPORTED", "SPELLING", "EPONYM"];

// Where Wikipedia files a SUPPORTED or SPELLING alias. A name Wikipedia gives to another topic (its own article, a disambiguation
// page, a redirect to another article or to a section of one) would bring that topic's sources in with it ("Committee of
// Union and Progress", "counterculture", "radical left"), so it isn't this ideology's alias (Brandon, 2026-11-21). A
// redirect to the ideology's own article, a section of it included, is fine; a name with no page at all is too.
// validate.js fetches the lookup first (prefetchAliasPages); check() reads it from the cache and skips one not fetched.
const aliasPageUrl = (al) => require("./wiki").apiUrl({ action: "query", titles: al, redirects: "1", prop: "pageprops", ppprop: "disambiguation" });
let aliasPagesForTests = null;
function setAliasPagesForTests(map) { aliasPagesForTests = map; }
const isSupported = (x) => x && typeof x === "object" && (x.reason === "SUPPORTED" || x.reason === undefined);
const isSpellingAlias = (x) => x && typeof x === "object" && x.reason === "SPELLING";
const pageChecked = (x) => isSupported(x) || isSpellingAlias(x);
async function prefetchAliasPages(id, audit) {
  const aliases = lib.aliasEntries(audit && audit.aliases);
  for (const x of aliases) if (pageChecked(x)) await lib.cachedJson(aliasPageUrl(entryName(x)));
  for (const w of Array.isArray(audit && audit.keyWorks) ? audit.keyWorks : []) if (w && isArticleUrl(w.wikipedia)) await lib.cachedJson(workRedirectsUrl(w.wikipedia));
}
// The ideology's names in other languages on Wikipedia (resolve-articles.js translations). Written in a script other
// than the Latin one they can't be matched in a text (norm keeps a-z and digits), so only the others count as names.
let translationNamesForTests = null;
function setTranslationNamesForTests(map) { translationNamesForTests = map; }
function translationNames(id) {
  return translationNamesForTests ? translationNamesForTests[id] || [] : lib.wikipediaTranslations(id).map(plainName);
}
// The ones that count as aliases: in the Latin script (norm keeps a-z and digits). Names are one to many: one that
// another entry's article gives too counts for both ("valencianisme"), unless it is another entry's own name (check()).
const countedTranslations = (id) => [...new Set(translationNames(id).filter((t) => norm(t).trim()))];
// null: not fetched or no page; otherwise { title, fragment, redirected, disambiguation }.
function aliasPage(al) {
  let q;
  if (aliasPagesForTests) q = aliasPagesForTests[al];
  else { const f = require("./fetch").cacheFile(aliasPageUrl(al)); if (!fs.existsSync(f)) return null; q = JSON.parse(fs.readFileSync(f, "utf8")); }
  const page = q && q.query && (q.query.pages || [])[0];
  if (!page || page.missing || page.invalid) return null;
  const redirects = q.query.redirects || [], last = redirects[redirects.length - 1];
  return { title: page.title, fragment: (last && last.tofragment) || "", redirected: !!last, disambiguation: !!(page.pageprops && "disambiguation" in page.pageprops) };
}
function aliasPageProblem(id, al) {
  const p = aliasPage(al), own = lib.articleTitle({ id });
  if (!p || (!p.disambiguation && own && p.title === own)) return null;
  const where = p.disambiguation ? `a disambiguation page ("${p.title}")` : p.redirected ? `a redirect to "${p.title}${p.fragment ? "#" + p.fragment : ""}"` : "its own article";
  return `alias "${al}": Wikipedia files it as ${where}, another topic than "${own}", so it isn't the subject's other name`;
}
const lev = (x, y) => { const d = Array.from({ length: x.length + 1 }, (_, i) => [i]); for (let j = 1; j <= y.length; j++) d[0][j] = j;
  for (let i = 1; i <= x.length; i++) for (let j = 1; j <= y.length; j++) d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (x[i - 1] === y[j - 1] ? 0 : 1));
  return d[x.length][y.length]; };
const isSpelling = (al, name) => {
  const flat = (t) => norm(t).trim().replace(/ /g, "").replace(/z/g, "s");
  const a = flat(al), n = flat(name);
  // A word form isn't a spelling ("Bolshevik" for Bolshevism, "gaullista", "Austromarxismus"): the ending stays the same.
  // Word forms and other names come in as Wikipedia redirects (Brandon, 2026-11-20).
  if (lev(a, n) <= 2 && a.slice(-3) === n.slice(-3)) return true;
  // Reordered: the same letters, and the same word starts ("jihadi salafism" / "salafi jihadism").
  const sorted = (t) => [...t].sort().join(""), starts = (t) => norm(t).trim().split(" ").map((w) => w.slice(0, 4)).sort().join(" ");
  if (sorted(a) === sorted(n) && starts(al) === starts(name)) return true;
  // The same words in another order, "in", "of" and "the" aside, each within two letters and the "-ism" word unchanged
  // ("Romanian national communism" / "National communism in Romania"; Brandon, 2026-11-29: easier for the sessions).
  const words = (t) => norm(t).trim().split(" ").filter((w) => w && !["in", "of", "the"].includes(w)).map((w) => w.replace(/z/g, "s"));
  const wa = words(al), wn = words(name);
  if (wa.length < 2 || wa.length !== wn.length) return false;
  const left = [...wn], ism = (w) => /(ism|isme|ismo|ismus)$/.test(w);
  return wa.every((w) => { const i = left.findIndex((v) => (ism(w) || ism(v) ? v === w : lev(w, v) <= 2)); return i >= 0 && left.splice(i, 1); });
};
// An EPONYM alias is a proper name (its words capitalised, none an "-ism" form: not "Burkean conservatism") that the
// ideology's one-word name is built from ("Strasser" for Strasserism).
const isEponymAlias = (al, name) => {
  const ws = String(al).trim().split(/\s+/);
  if (norm(al).trim().split(" ").some((w) => /(ism|isme|ismo|ismus|ist|ian)$/.test(w))) return false;
  if (!ws.every((w) => w.length < 3 || /^\p{Lu}/u.test(w))) return false;
  const n = norm(al).trim().split(" ");
  return isEponym({ first: n[0], last: n[n.length - 1] }, name);
};
// An eponym: the ideology is named after this person ("Klaus" for Klausism, "Sankara" for Sankarism,
// "Camilo" for Camilism). Their name counts as the ideology's name.
const isEponym = (x, name) => {
  if (!x || typeof x !== "object") return false;
  // Only a name built from the person's name as one word (Klausism, Gandhism, Thatcherism, Sorelianism),
  // never "Monroe Doctrine" or "Marshall Plan": those cover one part of the person's views, so the person's
  // name must not count as the ideology's (Brandon, 2026-11-05).
  if (!/^\S+(ism|ist|ian|ianism)$/i.test(String(name).trim())) return false;
  const n = norm(name).trim().replace(/ /g, "");
  return [x.last, x.first].filter(Boolean).map((w) => norm(w).trim().replace(/ /g, "")).some((w) => w.length >= 3 && n.slice(0, Math.min(5, w.length)) === w.slice(0, Math.min(5, w.length)));
};

// Evidence for an alias, key figure or key work: the cited source is in the audit, its saved copy contains the
// quote, and the quote contains the name (in one of its forms). `strict` audits must give evidence.
function evidence(id, audit, field, x, strict, contains) {
  const label = `${field} "${entryName(x)}"`;
  // A bare name (older audits: a string, or a key figure moved over from "authors" with only a role and article).
  if (typeof x === "string" || (x && typeof x === "object" && x.source === undefined && x.quote === undefined)) return strict ? [`${label} needs evidence: { ${field === "key work" ? "\"title\"" : field === "key figure" ? "\"first\", \"last\"" : "\"name\""}, "source", "quote" }`] : [];
  const src = (audit.sources || []).find((s) => s.id === x.source);
  if (!src) return [`${label}: source "${x.source}" is not in the audit`];
  if (typeof x.quote !== "string" || x.quote.trim().length < 10) return [`${label}: needs a verbatim "quote" from ${x.source}`];
  const q = quoteNorm(x.quote);
  // Say what is missing (pan-turkism, 2026-12-01: "doesn't contain it" left the session guessing).
  // Which quote, when there are several (christian-mysticism, 2026-12-01: one of two quotes named him "Denys").
  const which = x.quote.trim().length > 60 ? `${x.quote.trim().slice(0, 60)}…` : x.quote.trim();
  if (!contains(q)) return [`${label}: its quote "${which}" doesn't contain ${field === "key figure" ? `the surname "${(x && x.last && !(x.first && /^[IVXL]+\.?$/i.test(x.last.trim())) ? x.last : x && x.first) || entryName(x)}"` : field === "key work" ? `the title "${entryName(x)}"` : `the name "${entryName(x)}"`}`];
  const t = quoteText(id, src.url);
  if (t == null) return strict ? [`${label}: ${x.source} has no saved copy to check the quote against`] : [];
  if (!quoteIn(t, q)) return [`${label}: the quote isn't in ${x.source}'s saved copy`];
  return [];
}

// A key figure's, claim's or key work's "evidence": quotes naming them from sources that discuss the ideology. It
// replaced counting the name twice in those sources (Brandon, 2026-11-26). A key figure or key work needs two quotes,
// different passages (one source may give both), and a claim three (Brandon, 2026-11-27: one quote let a "forerunner"
// in as a key figure). Older audits keep one "source" and "quote" until their next pass. Key figures and claims quote
// defining sources; a key work may also quote a primary text that names the ideology itself (`vouches`).
const figureEvidence = (x) => Array.isArray(x && x.evidence) ? x.evidence
  : x && typeof x === "object" && (x.source !== undefined || x.quote !== undefined) ? [{ source: x.source, quote: x.quote }] : [];
// The names a key work's quotes may use: its title, the title's head (before a colon or bracket, two words or more),
// and, when it has a Wikipedia article, the article's title and the redirects to it that aren't to a section, its
// disambiguator dropped (Brandon, 2026-11-27: "Fundamental Law of Hungary" for "The Fundamental Law of Hungary",
// "Hungarian Constitution"). validate.js fetches the redirects first (prefetchAliasPages); not fetched, they're left out.
const workRedirectsUrl = (url) => require("./wiki").apiUrl({ action: "query", redirects: "1", titles: require("./wiki").titleOf(url), prop: "redirects", rdprop: "title|fragment", rdlimit: "max" });
const isArticleUrl = (u) => typeof u === "string" && /^https?:\/\/en\.(m\.)?wikipedia\.org\/wiki\/./.test(u);
let workRedirectsForTests = null;
function setWorkRedirectsForTests(map) { workRedirectsForTests = map; }
function workRedirects(x) {
  const url = x && x.wikipedia;
  if (!isArticleUrl(url)) return [];
  let q;
  if (workRedirectsForTests) q = workRedirectsForTests[url];
  else { const f = require("./fetch").cacheFile(workRedirectsUrl(url)); if (!fs.existsSync(f)) return []; q = JSON.parse(fs.readFileSync(f, "utf8")); }
  const page = q && q.query && (q.query.pages || [])[0];
  if (!page || page.missing || page.invalid) return [];
  return [page.title, ...(page.redirects || []).filter((r) => !r.fragment).map((r) => r.title)].map(plainName);
}
const workNames = (x) => [...new Set([norm(entryName(x)), ...titleHeads(x && x.title), ...workRedirects(x).map(norm)])].filter((n) => n.trim());
// A title of three words or more also matches where a compound is written apart ("A TEXT-BOOK OF MARXIST PHILOSOPHY" for
// "A Textbook of Marxist Philosophy", 2026-12-30).
const joined = (t) => t.replace(/ /g, "");
const namesWork = (x, quote) => workNames(x).some((n) => norm(quote).includes(n) || (n.trim().split(" ").length >= 3 && joined(norm(quote)).includes(joined(n))));
// Or their surname as another source spells it, among the names Wikipedia files for the person (audits/people-aliases.json):
// "Qaddafi" and "Qadhdhafi" for Gaddafi (third-international-theory, 2026-12-23: every defining source spelled it another
// way, so no key figure could be given). A spelling is within three letters and ends the same.
let personNames = null;
const surnameSpellings = (x) => {
  const sur = figureKey(x).trim();
  if (sur.length < 5) return [];
  if (!personNames) { try { personNames = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "audits", "people-aliases.json"), "utf8")).people; } catch { personNames = {}; } }
  const id = norm(entryName(x)).trim().replace(/ +/g, "-");
  const last = (personNames[id] || []).map((n) => norm(n).trim().split(" ").pop());
  return [...new Set(last)].filter((w) => w !== sur && w.length >= 5 && w.slice(-3) === sur.slice(-3) && lev(w, sur) <= 3);
};
// A noble goes by the title's place: "de Caritat, marquis de Condorcet" is named by "Condorcet" (progress, 2026-12-30).
const TITLED = /,\s*(?:marquis|marquess|comte|count|earl|duke|duc|baron|viscount|vicomte|lord|prince)e?\s+(?:de la |de |du |d['’]|of |von )?(.+)$/i;
const titleName = (x) => { const m = TITLED.exec((x && typeof x === "object" && x.last) || ""); return m ? norm(m[1]).trim() : ""; };
const namesFigure = (x, quote) => norm(quote).includes(figureKey(x)) || (titleName(x) && ` ${norm(quote).trim()} `.includes(` ${titleName(x)} `)) || surnameSpellings(x).some((w) => ` ${norm(quote).trim()} `.includes(` ${w} `));
function passages(id, audit, field, x, strict, vouches = () => false) {
  const work = field === "key work", label = `${field} "${entryName(x)}"`, list = Array.isArray(x.evidence) ? x.evidence : [], out = [];
  const from = work ? "defining sources or primary texts that name the subject themselves" : "defining sources";
  const need = field === "key figure claim" ? 3 : 2, have = new Set(list.map((e) => norm(e && e.quote).trim()).filter(Boolean)).size;
  if (have < need) out.push(`${label}: needs ${need === 2 ? "two" : "three"} quotes or more, different passages, in "evidence" ([{ "source", "quote" }, ...]) naming ${work ? "it by its title" : "them"}, from ${from}${have ? ` (has ${have})` : ""}`);
  for (const e of list) {
    const src = (audit.sources || []).find((s) => e && s.id === e.source);
    if (src && !vouches(src) && (!DEFINING.includes(src.kind) || isWikipedia(src))) out.push(`${label}: ${src.id} is ${isWikipedia(src) ? "Wikipedia" : `a ${src.kind} source`}; the evidence comes from ${from}${work ? "" : " (reference, scholarly or secondary, never Wikipedia)"}`);
    const who = work ? { title: x.title } : { first: x.first, last: x.last, name: x.name };
    out.push(...evidence(id, audit, field, { ...who, ...(e || {}) }, strict, (q) => work ? namesWork(x, q) : namesFigure(x, q)));
  }
  return out;
}

// Loose: each quote of a key figure or key work names the ideology (any name, alias or form, anywhere in the quote) as
// well as the person or work, so a sentence that only names them in a source about the ideology doesn't count
// (Brandon, 2026-11-27: "established the Sadiqiyya college" passed for Islamic modernism). Claims are held to more
// (each quote names both apart: untied() in check()).
// The message lists every name that counts (Brandon, 2026-11-29: socialism-in-vietnam left its key work out for want of
// a quote naming "Socialism in Vietnam", with "Vietnamese Socialism", a Wikipedia redirect that counts, in its source).
function ideologyUnnamed(audit, field, x, names, shown = [plainName(audit.name)]) {
  return (x && Array.isArray(x.evidence) ? x.evidence : []).filter((e) => e && typeof e.quote === "string" && e.quote.trim() && !mentions(norm(e.quote), names))
    .map((e) => `${field} "${entryName(x)}": the quote "${e.quote.trim()}" doesn't name the subject by any of its names (${shown.map((n) => `"${n}"`).join(", ")}); each quote names both ${field === "key work" ? "the work" : "the person"} and the subject, so it shows the source tying them`);
}

// `pass`: the audit is a pass's draft (validate.js --dir) or checked as one (--as-current), not a committed audit.
function check(id, full, opts) {
  const outer = memo;
  if (!outer) memo = new Map();
  try { return checkAudit(id, full, opts); } finally { if (!outer) memo = null; }
}
function checkAudit(id, full, { strict = false, pass = false } = {}) {
  const problems = [], unchecked = [], warnings = [];
  const audit = full;
  // Evidence only, no counts: a pass, or an audit written under rules 8 or later.
  const quoted = pass || (audit.rules || 0) >= COUNTS_UNTIL;
  const okName = (n) => typeof n === "string" && n.trim();
  if (audit.aliases !== undefined && (!Array.isArray(audit.aliases) || audit.aliases.some((x) => typeof x === "string" ? !x.trim()
    : !x || typeof x !== "object" || !(Array.isArray(x.name) ? x.name.length && x.name.every(okName) : okName(x.name))))) {
    problems.push('"aliases" must be a list of entries, each with a "name" or a list of names (use [] for none)');
  }
  // Each alias gives its "reason" (ALIAS_REASONS above). A SUPPORTED alias's quote names both the alias and the
  // ideology itself, so the source is seen equating them ("'trans-exclusionary radical feminism', or TERFism")
  // (Brandon, 2026-11-05: traceability). Audits older than the field are held to that for every alias.
  // A name Wikipedia redirects to the article is already connected by the redirect (Brandon, 2026-11-20), so a quote
  // may name the subject by any of those names (a renamed entry's old name among them).
  const ideologyNames = [audit.name, plainName(audit.name), ...lib.wikipediaOtherNames(id).map(plainName), ...translationNames(id)].filter((n) => norm(n).trim());
  for (const x of lib.aliasEntries(audit.aliases)) {
    // Wikidata no longer connects an alias (Brandon, 2026-11-14: a poor source; of the 17 it connected, Wikipedia sent two
    // elsewhere and seven were labeled redirects anyway). Its "wikidata": true marker is refused, so an alias needs a quote.
    if (x && typeof x === "object" && "wikidata" in x) problems.push(`alias "${entryName(x)}": Wikidata no longer connects aliases; give a source and quote`);
    if (!x || typeof x !== "object") { problems.push(...evidence(id, audit, "alias", x, strict, (q) => mentions(q, [norm(entryName(x))]))); continue; }
    const al = entryName(x), reason = x.reason;
    if ("type" in x) problems.push(`alias "${al}": "type" is replaced by "reason" (${ALIAS_REASONS.join(", ")})`);
    if (reason === "REDIRECT") { problems.push(`alias "${al}": take it out; Wikipedia's redirects to the article count as aliases by themselves and aren't listed`); continue; }
    if (reason === "TRANSLATION") { problems.push(`alias "${al}": take it out; Wikipedia's names for the subject in other languages count as aliases by themselves and aren't listed`); continue; }
    if (reason !== undefined && !ALIAS_REASONS.includes(reason)) { problems.push(`alias "${al}": "reason" must be one of ${ALIAS_REASONS.join(", ")}`); continue; }
    if (reason === undefined && strict) problems.push(`alias "${al}" needs a "reason": one of ${ALIAS_REASONS.join(", ")}`);
    problems.push(...evidence(id, audit, "alias", x, strict, (q) => mentions(q, [norm(al)])));
    if (reason === "SPELLING" && !ideologyNames.some((n) => isSpelling(al, n)))
      problems.push(`alias "${al}": not a spelling of "${audit.name}" (more than two letters differ, or other words than its own in another order); give a source saying they are the same (SUPPORTED)`);
    if (reason === "EPONYM" && !isEponymAlias(al, plainName(audit.name))) {
      problems.push(`alias "${al}": "${audit.name}" isn't named after it (EPONYM is for the person an "-ism" is named after)`); }
    // The quote names the alias and the ideology as separate phrases: "Keywords: Brazilian Integralist Action" names only
    // the party, and "the Tea Party movement" never says "Tea Party" is another name, while "the Tea Party movement, or
    // the Tea Party" does (Brandon, 2026-11-20: a supported name has to be supported).
    if ((reason === "SUPPORTED" || reason === undefined) && typeof x.quote === "string" && !separately(norm(x.quote), [norm(al)], ideologyNames.map(norm)))
      problems.push(`alias "${al}": its quote doesn't name the subject and the alias as separate phrases, so it doesn't show the source equating them; the subject may be named ${ideologyNames.length > 1 ? `by any of ${[...new Set(ideologyNames.map(plainName))].map((n) => `"${n}"`).join(", ")} (its Wikipedia names, other languages included)` : `"${plainName(audit.name)}"`}`);
    if (isSupported(x) || isSpellingAlias(x)) { const pr = aliasPageProblem(id, al); if (pr) problems.push(pr); }
  }
  // One key figure at most, counting a claim: the ideology's most influential or primary thinker; others' texts go
  // in "keyWorks" (Brandon, 2026-11-27: each figure's two quotes cost tokens to find). Older audits keep theirs until
  // their next pass.
  const figureCount = (Array.isArray(audit.keyFigures) ? audit.keyFigures.length : 0) + (Array.isArray(audit.keyFigureClaims) ? audit.keyFigureClaims.length : 0);
  if (pass && figureCount > 1) problems.push(`key figures: one at most (has ${figureCount}, counting "keyFigureClaims"): keep the subject's most influential or primary thinker, and list the others' texts in "keyWorks"`);
  for (const x of Array.isArray(audit.keyFigures) ? audit.keyFigures : []) {
    const key = figureKey(x);
    if (x && typeof x === "object" && x.organisation) { problems.push(`key figure "${x.organisation}": an organisation isn't a key figure; list its texts in "keyWorks"`); continue; }
    if (strict && typeof x === "object" && !x.last) problems.push(`key figure "${entryName(x)}" needs "last" (and "first" unless they go by one name: Plato)`);
    // The person audits/namesakes.json names the ideology after needs no quote: that record is the evidence
    // (Brandon, 2026-11-21: Xi Jinping for Xi Jinping Thought).
    if (namesakes()[id] && typeof x === "object" && samePerson(x, namesakes()[id])) continue;
    // A pass gives "evidence"; an older audit's one "source" and "quote" is checked as before, with the surname
    // counted twice in the defining sources below.
    if (quoted || (x && Array.isArray(x.evidence))) problems.push(...passages(id, audit, "key figure", x, strict || quoted));
    else problems.push(...evidence(id, audit, "key figure", x, strict, (q) => q.includes(key)));
  }
  // A pass's key works give "evidence", checked once the texts that vouch are known (below).
  for (const x of Array.isArray(audit.keyWorks) ? audit.keyWorks : []) {
    if (!quoted && !(x && Array.isArray(x.evidence))) problems.push(...evidence(id, audit, "key work", x, strict, (q) => q.includes(norm(entryName(x)))));
  }
  // Eponymous key figures' names count as names of the ideology (as its last name: "Klaus", "Bukharin").
  // The name it is built from, which may be the first (Saddam for Saddamism).
  const eponyms = (Array.isArray(audit.keyFigures) ? audit.keyFigures : []).filter((x) => isEponym(x, audit.name))
    .map((x) => [x.last, x.first].find((w) => w && isEponym({ last: w }, audit.name)));
  const aliases = [...lib.aliasNames(audit.aliases), ...eponyms];
  for (const al of aliases) if (typeof al === "string" && al.trim() && !isName(al, audit.name)) problems.push(`alias "${al}" is an everyday word, not a name (use several words, an -ism/-ist/-ian form, a coined word, or a spelling variant of the name)`);
  // Uniqueness. An ideology's own name is never another's alias. An alias two ideologies claim belongs
  // to the one whose defining sources use it most (the sources decide, Brandon 2026-11-05); the others
  // lose it. A tie leaves it to none of them.
  namesTaken();
  const kept = [];
  for (const al of aliases) {
    if (typeof al !== "string" || !al.trim()) continue;
    const k = norm(al);
    const nameOf = [...(ownNames.get(k) || [])].filter((o) => o !== id);
    if (nameOf.length) { problems.push(`alias "${al}" is the name of ${nameOf.join(", ")}`); continue; }
    const redirectOf = (redirectNames.get(k) || new Set()).has(id) ? [] : [...(redirectNames.get(k) || [])];
    if (redirectOf.length) { problems.push(`alias "${al}" is a Wikipedia redirect to the article of ${redirectOf.join(", ")}, so it is that entry's other name`); continue; }
    const rivals = [...(namesTaken().get(k) || [])].filter((o) => o !== id);
    if (rivals.length) {
      const mine = usage(id, k), best = Math.max(...rivals.map((o) => usage(o, k)));
      if (mine <= best) { problems.push(`alias "${al}" belongs to ${rivals.filter((o) => usage(o, k) === best).join(", ")}, whose defining sources use it ${best} times (yours: ${mine})${mine === best ? "; a tie leaves it to none" : ""}`); continue; }
    }
    kept.push(al);
  }
  // Other names Wikipedia files as redirects to this ideology's article are aliases automatically, one to one
  // (Brandon, 2026-11-06: "Leftism", "Leftist" for left-wing politics). One that is an everyday word, the name of
  // another ideology or an alias another audit claims is simply left out.
  // Its names in other languages too (translationNames), unless another entry's article gives the same name.
  for (const raw of [...lib.wikipediaOtherNames(id), ...countedTranslations(id)]) {
    const al = plainName(raw), k = norm(al);
    if (!al || !k.trim() || k === norm(audit.name) || kept.some((x) => norm(x) === k) || !isName(al, audit.name)) continue;
    if ([...(ownNames.get(k) || [])].some((o) => o !== id) || [...(namesTaken().get(k) || [])].some((o) => o !== id)) continue;
    kept.push(al);
  }
  // The name without Wikipedia's disambiguator ("Jacobin (politics)" is written "Jacobin"), as for other names above.
  const shown = [...new Set([plainName(audit.name), ...kept])];
  const names = [...new Set([audit.name, ...shown])].map(norm);
  // Each evidence quote of a key figure claim names the ideology (its name or an alias) apart from the person, so the
  // source is seen tying them to it (Brandon, 2026-11-26): a claim takes a person from another ideology. Key figures'
  // and key works' quotes name the ideology anywhere (ideologyUnnamed): their quotes come from sources that discuss the ideology, and whether such a source presents them
  // as its own is the auditor's call.
  const untied = (field, x, list) => list.filter((e) => e && typeof e.quote === "string" && e.quote.trim())
    .filter((e) => !separately(norm(e.quote), names, field === "key work" ? [norm(entryName(x))] : [norm(entryName(x)), figureKey(x), ...surnameSpellings(x)]))
    .map((e) => `${field} "${entryName(x)}": the quote "${e.quote.trim()}" doesn't name the subject by any of its names (${shown.map((n) => `"${n}"`).join(", ")}); each quote names both the subject and ${field === "key work" ? "the work" : "the person"}, so it shows the source tying them`);
  const cited = (o, where, acc) => {
    if (Array.isArray(o)) { o.forEach((x, i) => cited(x, `${where}[${i}]`, acc)); return acc; }
    if (o && typeof o === "object") for (const [k, v] of Object.entries(o)) {
      if (k === "sources" || k === "source") for (const sid of [v].flat()) {
        if (typeof sid !== "string") continue;
        (acc[sid] = acc[sid] || new Set()).add(where);
      }
      else cited(v, where ? `${where}.${k}` : k, acc);
    }
    return acc;
  };
  const use = cited({ ...audit, sources: undefined }, "", {});
  // Where a failing source is still cited: if nothing should rest on it, stop citing it (scripts/cleanup.js then drops it).
  const citedBy = (sid) => use[sid] ? `; it is cited by ${[...use[sid]].slice(0, 4).join(", ")}${use[sid].size > 4 ? ` and ${use[sid].size - 4} more` : ""}: if none of these should rest on it, stop citing it there` : "";
  const sources = Array.isArray(audit.sources) ? audit.sources : [];
  // A source may discuss the ideology under another name: an alias the audit doesn't list yet (Brandon, 2026-11-21).
  const ALIAS_HINT = `; if it names the subject another way, list that name in "aliases" with its reason (${ALIAS_REASONS.join(", ")}) and quote, as audits/PROMPT_IDEAS.md says`;
  const defining = [];
  const offTopic = []; // [source id, text] of defining-kind sources that never name the ideology, so don't count
  for (const s of sources.filter((s) => DEFINING.includes(s.kind) && !isWikipedia(s))) {
    const t = sourceText(id, s.url);
    if (t == null) { unchecked.push(s.id); continue; }
    if (mentions(t, names)) defining.push(t);
    else offTopic.push([s.id, t]), problems.push(`source ${s.id} (${s.kind}) never names "${audit.name}"${kept.length ? " or an alias" : ""}: a defining source has to discuss the subject${ALIAS_HINT}${citedBy(s.id)}`);
  }
  // Primary texts. A text that names the ideology passes on its own (once since 2026-11-27; twice before). Any other
  // passes as a key work whose evidence quotes the sources that discuss the ideology (defining sources, and primary
  // texts that passed on their own; never Wikipedia) naming it by title, or as a key figure's text. Counting its title in those sources no longer
  // ties it from rules 8 (Brandon, 2026-11-27): a leftover from before key works, it was a key work without the
  // quotes. Older audits keep the ties it made until their next pass, since key works now need quotes and the counts
  // can't be converted into them.
  // Key figures ("keyFigures"): the ideology's own thinkers, as its defining sources name them. Each
  // must be quoted from the defining sources ("evidence"; older audits: surname counted twice) and belong to no other
  // ideology's "keyFigures". A primary text by one of them is tied to the ideology.
  // Settled, don't reopen (Brandon, 2026-11-21): this ties every text a listed key figure wrote, including works
  // outside the ideology. Across all audits 208 texts are tied only this way; outside ideologies named after
  // a person, 181 of them aren't named by title in the defining sources, so no narrower tie a script can
  // check would separate off-topic texts from their core ones. Whether a text speaks for the ideology
  // is the auditor's call in each pass; no rule for it.
  const figureEntries = (Array.isArray(audit.keyFigures) ? audit.keyFigures : []).filter((x) => entryName(x).trim() && !(x && x.organisation));
  const figuresOk = [];
  for (const x of figureEntries) {
    const au = entryName(x), sur = figureKey(x);
    const others = [...(figuresTaken().get(personKey(au)) || [])].filter((o) => o !== id);
    const reserving = reservedFor(x).filter((o) => o !== id);
    // The ideology named after the key figure lists them whatever others do; another that lists them too is an
    // error at once, committed or not (Brandon, 2026-11-21: remove the duplicates even if it breaks older audits).
    if ((others.length || reserving.length) && !isNamesake(x, id, audit.name)) {
      const owner = reserving[0] || others.find((o) => isNamesake(x, o, ideologyName(o)));
      problems.push(owner
        ? `key figure "${au}" belongs to ${owner}, the entry named after them, which reserves them: take them out of "keyFigures" and tie their texts here another way (by title, in "keyWorks")`
        : `key figure "${au}" is already the key figure of ${others.join(", ")}, and a person is listed by one entry only. If your defining sources present ${audit.name} as their thought or political legacy (not as an influence on it), move them to "keyFigureClaims" with "heldBy": "${others[0]}" and three quotes or more naming them and ${audit.name}, from two defining sources or more (audits/PROMPT_IDEAS.md, "Key figure and key works"); ${others[0]}'s next pass then decides. Otherwise take them out of "keyFigures"`);
      continue;
    }
    // Claimed by another ideology (audits/key-figure-claims.json): this pass decides.
    const against = claims().filter((c) => c.heldBy === id && samePerson(x, entryName(c))).map((c) => c.claimedBy);
    if (against.length) warnings.push(`key figure "${au}" is claimed by ${against.join(", ")} (audits/key-figure-claims.json, with its source and quote): keep them only if your defining sources present ${audit.name} as their thought or political legacy, not as an influence on it; otherwise take them out of "keyFigures"`);
    problems.push(...ideologyUnnamed(audit, "key figure", x, names, shown));
    // Quoted ("evidence", checked above), or in an older audit the surname counted twice.
    if (!quoted && !(x && Array.isArray(x.evidence)) && count(defining.join(" "), [sur]) < 2) {
      // Say why the count fell short, so the fix isn't sought in the wrong place: unsaved sources can't be counted,
      // and sources that name the person but never the ideology don't count.
      const unsaved = [...unchecked];
      const elsewhere = offTopic.filter(([, t]) => count(t, [sur]) >= 1).map(([sid]) => sid);
      const are = (l) => `${l.join(", ")} ${l.length === 1 ? "has" : "have"}`;
      const why = [
        unsaved.length ? `${are(unsaved)} no saved copy, so ${unsaved.length === 1 ? "it" : "they"} couldn't be counted (save and check again)` : "",
        elsewhere.length ? `${elsewhere.join(", ")} ${elsewhere.length === 1 ? "names" : "name"} them but ${elsewhere.length === 1 ? "doesn't" : "don't"} count, never naming the subject` : "",
      ].filter(Boolean).join("; ");
      const anyDefining = defining.length || unsaved.length || offTopic.length;
      problems.push(!anyDefining
        ? `key figure "${au}" can't be checked: the audit has no defining source (reference, scholarly or secondary, never Wikipedia) to name them; add one that presents the subject as their thought`
        : !defining.length && unsaved.length && !elsewhere.length
        ? `key figure "${au}" can't be checked: none of the defining sources has a saved copy (${unsaved.join(", ")}); save them and check again`
        : `key figure "${au}" is named fewer than twice in the defining sources${why ? `: ${why}` : ""}`);
      continue;
    }
    figuresOk.push(sur);
  }
  // "keyFigureClaims": people the defining sources present as the ideology's own whom another ideology lists. A claim
  // takes a person from another ideology, so it needs more than a key figure: "evidence", two quotes or more from
  // defining sources, each naming them, from two different sources, which name them more often than the holder's
// defining sources do (Brandon, 2026-11-26).
  if (audit.keyFigureClaims !== undefined && !Array.isArray(audit.keyFigureClaims)) problems.push(`"keyFigureClaims" must be a list`);
  for (const c of Array.isArray(audit.keyFigureClaims) ? audit.keyFigureClaims : []) {
    const au = entryName(c), label = `key figure claim "${au}"`;
    if (!c || typeof c !== "object" || !c.last || !c.heldBy || !c.role || !Array.isArray(c.evidence)) { problems.push(`${label}: must be { "first", "last", "heldBy", "role", "wikipedia", "evidence": [{ "source", "quote" }, ...] }`); continue; }
    const reserving = reservedFor(c).filter((o) => o !== id);
    if (reserving.length) { problems.push(`${label}: ${reserving[0]} is named after them and keeps them; no claim`); continue; }
    const holders = [...(figuresTaken().get(personKey(au)) || [])].filter((o) => o !== id);
    if (!holders.includes(c.heldBy)) {
      problems.push(holders.length ? `${label}: ${c.heldBy} doesn't list them; ${holders.join(", ")} ${holders.length === 1 ? "does" : "do"}` : `${label}: no other entry lists them, so list them in "keyFigures" instead`);
      continue;
    }
    problems.push(...passages(id, audit, "key figure claim", c, true));
    problems.push(...untied("key figure claim", c, c.evidence));
    // Stronger than the holder's case: quotes from two different sources, so one book can't carry it, and the
    // defining sources name them more often than the holder's do. The holder's next pass still decides.
    const from = new Set(c.evidence.map((e) => e && e.source).filter(Boolean));
    if (from.size < 2) problems.push(`${label}: its quotes come from ${from.size ? "one source" : "no source"}; a claim needs quotes from two different defining sources`);
    const sur = figureKey(c).trim(), mine = personMentions(id, sources, sur), theirs = personMentions(c.heldBy, (profiles().get(c.heldBy) || {}).sources, sur);
    if (mine <= theirs) problems.push(`${label}: your defining sources name them ${mine} times, ${c.heldBy}'s ${theirs}; a claim needs yours to name them more`);
  }
  // A claim this ideology made whose holder has since dropped the person: they are free to list.
  for (const c of claims().filter((c) => c.claimedBy === id)) {
    const held = (figuresTaken().get(personKey(entryName(c))) || new Set()).has(c.heldBy);
    const listed = (Array.isArray(audit.keyFigures) ? audit.keyFigures : []).some((x) => samePerson(x, entryName(c)));
    if (!held && !listed) warnings.push(`key figure claim "${entryName(c)}" (audits/key-figure-claims.json): ${c.heldBy} no longer lists them; list them in "keyFigures" if your defining sources still present ${audit.name} as their thought or political legacy`);
  }
  const primaries = sources.filter((s) => s.kind === "primary" || s.kind === "program");
  const vouching = [...defining];
  const pending = [], vouchers = new Set();
  for (const s of primaries) {
    const t = sourceText(id, s.url);
    if (t != null && !isWikipedia(s) && mentionCount(t, names) >= 1) { vouching.push(t); vouchers.add(s.id); continue; }
    pending.push({ s, t });
  }
  // Key works with "evidence" (a pass's): two passages naming the title and the ideology tie the work they cite ("work").
  const worksOk = new Set();
  for (const x of Array.isArray(audit.keyWorks) ? audit.keyWorks : []) {
    if (!x || typeof x !== "object" || (!quoted && !Array.isArray(x.evidence))) continue;
    const pr = [...passages(id, audit, "key work", x, true, (src) => vouchers.has(src.id)), ...ideologyUnnamed(audit, "key work", x, names, shown)];
    problems.push(...pr);
    if (!pr.length) worksOk.add(x);
  }
  for (const { s, t } of pending) {
    // The titles the sources that discuss the ideology use for the text: its key works ("keyWorks") whose "work" is it
    // ("Hatt-ı Hümayun" for the Rescript of Reform).
    const titles = (Array.isArray(audit.keyWorks) ? audit.keyWorks : []).filter((w) => w && w.work === s.id);
    if (titles.some((w) => worksOk.has(w))) continue;
    // Rules 7 and before (Brandon, 2026-11-27): the text also passed when the sources that discuss the ideology named it
    // twice by the head of its title, or by an older key work's title (one "source" and "quote", no "evidence"). From
    // rules 8 a count ties nothing: a key work with its quotes does.
    if ((audit.rules || 0) < COUNTS_UNTIL) {
      const counted = titles.filter((w) => !pass && !Array.isArray(w.evidence));
      const heads = [...titleHeads(s.title), ...list(counted).map(norm).filter((h) => h.trim().split(" ").length >= 2)];
      const others = vouching.filter((v) => v !== (t || "")).join(" ");
      if (heads.some((h) => count(others, [h]) >= 2)) continue;
    }
    // A key figure's text: its author is one the audit lists in "keyFigures" (see above).
    // Spelled another way (islamic-revival, 2026-12-18: author "Maududi", key figure "Mawdudi"): the same consonants, a word
    // of the author's name, vowels and w/y aside, as transliterations differ there (Maududi, Mawdudi, Maudoodi).
    const skel = (w) => norm(w).replace(/[^a-z]/g, "").replace(/[aeiouwy]/g, "");
    const sameSpelling = (sur) => { const k = skel(sur); return k.length >= 3 && norm(s.author).split(/[\s,.()'’-]+/).some((w) => w.length >= 4 && skel(w) === k && w[0] === norm(sur).trim()[0]); };
    if (figuresOk.length && s.author && figuresOk.some((sur) => norm(s.author).includes(sur) || sameSpelling(sur))) continue;
    // No saved copy: it can't be judged either way. New audits must save every source, and validate.js
    // makes an unchecked source an error for them.
    if (t == null) { unchecked.push(s.id); continue; }
    // The message names all three ways to tie a primary text, each with its evidence (audits/PROMPT_IDEAS.md);
    // Brandon, 2026-11-21.
    problems.push(`source ${s.id} (${s.kind}) doesn't name "${plainName(audit.name)}" and isn't a key work with its quotes or a key figure's text: it isn't tied to the subject. Tie it one of two ways, with evidence, as audits/PROMPT_IDEAS.md says: the title those sources use for it (in "keyWorks", with "work": "${s.id}" and two quotes that name it and the subject), or another name for the subject that the text uses (in "aliases", with its reason: ${ALIAS_REASONS.join(", ")}). Its author's texts are tied only if the defining sources already make them a key figure; key figures come from those sources, never from a text that needs a tie. \`node scripts/tie-source.js ${id} ${s.id}\` searches the saved pages and local corpora for a tie. If none fits, look for scholarship defining the subject that names the text by title (a new defining source can tie it as a key work); only when none does, \`node scripts/drop-source.js ${id} ${s.id}\` takes it out of the answers and lists the rationales to rewrite${citedBy(s.id)}`);
  }
  return { problems, unchecked, warnings };
}

module.exports = { quoteIn, bookText, DEFINING, ideologyUnnamed, workNames, namesWork, namesFigure, setWorkRedirectsForTests, workRedirectsUrl, figureEvidence, claims, setClaimsForTests, CLAIMS_FILE, figuresTaken, personKey, entryName, setProfilesForTests, setAliasPagesForTests, setTranslationNamesForTests, translationNames, countedTranslations, prefetchAliasPages, aliasPage, namesakeOf, isNamesake, samePerson, reservedFor, check, norm, separately, forms, mentions, sourceText, quoteText, quoteNorm, isWikipedia, isName, namesTaken, isSpelling, isEponym, isEponymAlias, ALIAS_REASONS, plainName, sourceNames, namesLeft };
