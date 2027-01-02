// Books on an ideology, downloaded before its pass (Brandon, 2026-11-25: re-audits nulled what no defining source tied
// without looking for the scholarship that would tie it; Libertarian socialism never opened Prichard et al.,
// Libertarian Socialism: Politics in Black and Red, which is on archive.org). books-to-look-for.js --ideologies lists
// only books an audit named in notFound; this finds books on the ideology itself, whether or not an audit asked.
// Where the wanted books come from:
//   - the ideology's Wikipedia article: book citations in its Further reading / Bibliography / Works cited / Sources
//     sections and the items of a "Notable works" list (Wikipedia is for leads only: the book is the source);
//   - the committed audit's key works and its key figures' own books;
//   - archive.org books whose title names the ideology (its name or a Wikipedia redirect to it of two words or more).
// Each wanted book is looked up on archive.org (title words + author surname). A copy whose full text is open is
// downloaded (its OCR text, _djvu.txt) into corpora/ideology-books/<id>/; a lending-only copy, or none, goes into the
// books-wanted list for the maintainer (~/work/ideology-books-wanted.md). Every request is cached, so a rerun is quick.
// Found by title only: whether a book is scholarship defining the subject is the auditor's call (AUDIT_RULES.md).
// scripts/lane.js runs it at the start of every ideology and hands the session the downloaded books.
//   node scripts/ideology-books.js <id> [<id> ...] [--refresh]   before the pass (skipped when already looked up)
"use strict";
const fs = require("fs"), os = require("os"), path = require("path");
const lib = require("./lib");
const { cachedJson, politeFetch } = require("./fetch");
const { fold: foldName } = require("./prefetch-books");

const CORPORA = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora");
const DIR = path.join(CORPORA, "ideology-books");
const WANTED = path.join(os.homedir(), "work", "ideology-books-wanted.md");
const MIN_WORDS = 20000;        // shorter texts are articles, pamphlets or failed OCR, not books
const TITLE_HITS = 8;           // archive.org books named after the ideology, most downloaded first
const SECTIONS = /^(Further_reading|Bibliography|Works_cited|Sources|Notable_works|Selected_bibliography|Literature)/i;
const fold = (s) => foldName(s).replace(/[^a-z0-9]+/g, " ").trim();
const STOP = new Set("a an the of and or in on to for from by with its at as de la le les des du et el los las y".split(" "));
const words = (s) => fold(s).split(" ").filter((w) => w && !STOP.has(w));
const decode = (s) => s.replace(/<[^>]+>/g, "").replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
  .replace(/&nbsp;/g, " ").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
// At most 150 characters and 240 bytes: a file name holds 255 bytes, and a Persian or Russian letter takes two (atheism,
// 2027-01-01: one long Persian title ended the whole lookup).
const safe = (s) => {
  let t = s.replace(/[\/\\:*?"<>|]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 150);
  while (Buffer.byteLength(t) > 240) t = [...t].slice(0, -1).join("");
  return t;
};

// ---- wanted books ----
// A Wikipedia citation: "Surname, Given (1970). Title. ..." or a chapter "...". In ... (eds.). Book Title.
function parseCitation(t) {
  const m = /^(.*?)\s*\((?:c\.\s*)?(\d{3,4})[^)]*\)\s*(?:\[[^\]]*\]\s*)?\.?\s*(.*)$/.exec(t);
  if (!m) return null;
  let [, who, year, rest] = m, title;
  rest = rest.replace(/^[^."“]*\((?:eds?|trans)\.\)\.\s*/, "");   // "Otero, Carlos P. (ed.). Language and Politics"
  const chapter = /^["“](.*?)["”]\.?\s*(?:In\s+.*?\(eds?\.\)\.\s*)?(.*)$/.exec(rest);
  if (chapter) title = (chapter[2] || "").split(/\.\s/)[0];   // the book a chapter is in
  else title = rest.split(/\.\s|\.$/)[0];
  title = title.replace(/^In\s+/, "").trim();
  const author = who.replace(/\(eds?\.\)|,?\s*eds?\.$/g, "").split(";")[0].trim();
  if (!title || title.length < 4 || /^\(?pdf\)?$/i.test(title)) return null;   // "(PDF)": a link's format, not a title
  return { author, surname: author.split(",")[0].trim(), year, title };
}
async function wikipediaBooks(id) {
  const html = await lib.fetchArticle({ id });
  if (!html) return [];
  const out = [];
  let section = "", inList = false, last = "";
  // "———" stands for the author of the entry above, whatever kind of citation that was. Read as a name, it left the
  // book without an author to check: Masalha's "The Zionist Bible" came in as the Protocols of the Elders of Zion
  // (Zionism, 2026-12-17).
  const DASHES = /^[\s\u2010-\u2015\u2E3A\u2E3B-]{2,}/;
  const sameAuthor = (t) => {
    if (DASHES.test(t)) return last ? t.replace(DASHES, () => `${last} `) : "";
    const who = /^([^(]*?)\s*\((?:c\.\s*)?\d{3,4}/.exec(t);
    if (who && who[1]) last = who[1];
    return t;
  };
  // Walk the article's headings, book citations and (inside "Notable works") list items, in order.
  for (const m of html.matchAll(/<h[2-4][^>]*id="([^"]+)"|<cite[^>]*class="citation book[^"]*"[^>]*>([\s\S]*?)<\/cite>|<li>([\s\S]*?)<\/li>|<cite[^>]*>([\s\S]*?)<\/cite>/g)) {
    if (m[1]) { section = m[1]; inList = /^Notable_works/i.test(section); continue; }
    if (!SECTIONS.test(section)) continue;
    // A list item holding a citation template is that citation; a bare one counts only in "Notable works".
    const cite = m[3] && /<cite[^>]*class="citation book[^"]*"[^>]*>([\s\S]*?)<\/cite>/.exec(m[3]);
    const other = m[4] || (m[3] && !cite && (/<cite[^>]*>([\s\S]*?)<\/cite>/.exec(m[3]) || [])[1]);
    if (other) sameAuthor(decode(other));   // an article: not looked up, but the next entry's dashes may mean its author
    const text = sameAuthor(decode(m[2] || (cite ? cite[1] : inList ? m[3] : "") || ""));
    const c = text && parseCitation(text);
    if (c) out.push({ ...c, from: `Wikipedia, ${section.replace(/_/g, " ")}` });
  }
  return out;
}
// The audit's key works (each with its source's author) and its key figures' own books (their Wikipedia
// bibliography, as books-to-look-for.js reads it; the first FIGURE_BOOKS listed), from the committed audit.
const FIGURE_BOOKS = 8;
async function fromAudit(file) {
  let a;
  try { a = lib.readJson(file); } catch { return []; }
  const src = new Map((a.sources || []).map((s) => [s.id, s]));
  const out = (a.keyWorks || []).map((k) => {
    // A key work names its author itself; "work" (the source holding its text) is optional.
    const s = src.get(k.work) || {}, author = k.author || s.author || "";
    return { title: k.title, author, surname: author.split(" ").pop() || "", year: "", from: `audit key work${s.title ? ` (${s.title})` : ""}` };
  });
  const { bibliography } = require("./books-to-look-for");
  for (const f of a.keyFigures || []) {
    const name = [f.first, f.last].filter(Boolean).join(" ") || f.name || "";
    if (!f.wikipedia || !name) continue;
    let html;
    try { html = await lib.fetchArticle({ id: `figure-${name}`, wikipedia: f.wikipedia }); } catch (e) { console.error(`${name}: article not fetched (${e.message})`); continue; }
    if (!html) continue;
    const surname = fold(f.last || name.split(" ").pop()).split(" ").pop();
    for (const b of bibliography(html, surname).books.slice(0, FIGURE_BOOKS))
      out.push({ title: b.title, author: name, surname, year: b.year ? String(b.year) : "", from: `key figure ${name}, Wikipedia bibliography` });
  }
  return out;
}

// ---- archive.org ----
const FIELDS = ["identifier", "title", "creator", "date", "downloads", "access-restricted-item", "collection", "language"];
// Requests archive.org refused or dropped (not its 404s). A lookup with one isn't finished: the book isn't listed as
// missing, and the next run looks again (2027-01-01: a refused search counted as "not on archive.org" for good).
let unanswered = 0;
async function iaSearch(q, rows = 25) {
  const u = "https://archive.org/advancedsearch.php?" + new URLSearchParams({ q, rows: String(rows), output: "json", "sort[]": "downloads desc" })
    + "&" + FIELDS.map((f) => `fl[]=${f}`).join("&");
  try { return (await cachedJson(u)).response.docs || []; } catch (e) { unanswered++; console.error(`archive.org search failed: ${e.message}`); return []; }
}
const PERIODICAL = /\b(vol|volume|no|issue|bulletin|newsletter|journal|magazine|review|standard|pamph?|pamphlet)\b\.?\s*#?\d|#\s*\d|\b(18|19|20)\d\d\s+\d{2,4}\b/i;
const isPeriodical = (d) => PERIODICAL.test(d.title || "") || [].concat(d.collection || []).some((c) => /periodical|serial|magazine|newspaper|pulp/i.test(c));
const quote = (s) => `"${s.replace(/"/g, "")}"`;
// The archive.org copies of one wanted book: titles holding the wanted title's first significant words, by the author.
async function lookUp(book) {
  const tw = words(book.title).slice(0, 6);
  if (tw.length < 1 || (tw.length < 2 && !book.surname)) return [];
  const q = `title:(${tw.join(" AND ")}) AND mediatype:texts${book.surname ? ` AND creator:(${quote(book.surname)})` : ""}`;
  const match = (docs) => docs.filter((d) => !isPeriodical(d) && tw.every((w) => words([].concat(d.title)[0] || "").includes(w)));
  const hits = match(await iaSearch(q, 10));
  // Many scans carry no creator: a title of three significant words or more is also looked up on its own when no open
  // copy came up by the author (a lending copy with a creator hid an open user upload without one, Goodway 2026-11-25).
  const open = (docs) => docs.some((d) => !d["access-restricted-item"]);
  const loose = open(hits) || tw.length < 3 ? [] : match(await iaSearch(`title:(${tw.join(" AND ")}) AND mediatype:texts`, 10));
  // A copy credited to someone else is not the book (2026-11-25: Paul Guérin's Le pouvoir temporel had come in as de
  // Maistre's Étude sur la souveraineté); one with no creator is taken only if the surname is in its opening pages.
  const sn = book.surname ? fold(book.surname) : "", by = (d) => ` ${fold([].concat(d.creator || "").join(" "))} `;
  return [...hits, ...loose.filter((d) => !hits.some((h) => h.identifier === d.identifier))]
    .filter((d) => !sn || !d.creator || by(d).includes(` ${sn} `))
    .map((d) => ({ ...d, checkAuthor: !!sn && !d.creator }));
}
async function titleHits(name) {
  const docs = await iaSearch(`title:(${quote(name)}) AND mediatype:texts`, 40);
  const n = fold(name);
  return docs.filter((d) => !isPeriodical(d) && ` ${fold([].concat(d.title)[0] || "")} `.includes(` ${n} `));
}
// The OCR text of an open item: its largest _djvu.txt file, or null.
async function fullText(identifier) {
  const meta = await cachedJson(`https://archive.org/metadata/${identifier}`).catch((e) => { if (!/^HTTP 40[34]/.test(e.message)) unanswered++; return null; });
  if (!meta || meta.is_dark || meta.metadata?.["access-restricted-item"] === "true") return null;
  const texts = (meta.files || []).filter((x) => /_djvu\.txt$/.test(x.name)).sort((a, b) => (+b.size || 0) - (+a.size || 0)), f = texts[0];
  if (!f) return null;
  const url = `https://archive.org/download/${identifier}/${encodeURIComponent(f.name).replace(/%2F/g, "/")}`;
  const r = await politeFetch(url);
  if (!r.ok) { if (r.status >= 500 || r.status === 429) unanswered++; return null; }
  return { url, text: await r.text(), part: texts.length > 1 ? path.basename(f.name).replace(/_djvu\.txt$/, "") : null };
}

// ---- one ideology ----
// Looked up once: a run finds index.json and returns it. --refresh starts over. An index with no "retrieved" date
// lists books put there by hand (the maintainer's downloads, each with a link to cite it by) before any lookup, or
// those a stopped lookup had found: the lookup still runs, and keeps them.
async function run(id, { refresh = false } = {}) {
  const out = path.join(DIR, id), indexFile = path.join(out, "index.json");
  const prior = fs.existsSync(indexFile) ? lib.readJson(indexFile) : null;
  const old = !refresh && prior && prior.retrieved ? prior : null;
  if (old) return old;
  const entry = lib.catalog().find((e) => e.id === id);
  if (!entry) throw new Error(`${id}: not in the ideology catalog`);
  const byHand = prior && !prior.retrieved ? (prior.books || []).filter((b) => fs.existsSync(path.join(out, b.file))) : [];
  const index = { id, retrieved: null, books: byHand, lending: [], missing: [], looked: [] };
  const failedBefore = unanswered, seen = new Set(index.looked), added = { books: 0, lending: 0, missing: 0 };
  const key = (title) => words(title).slice(0, 5).join(" ");
  fs.mkdirSync(out, { recursive: true });
  // Saved after every book, with no "retrieved" date until the lookup ends: lane.js stops it after 30 minutes, and an
  // index written only at the end left the session without the books already downloaded (Zionism, Liberalism and 66
  // more, found 2026-12-17). A later run keeps these and finishes the lookup.
  const save = () => fs.writeFileSync(indexFile, JSON.stringify(index, null, 1) + "\n");
  const take = async (doc, book) => {
    let title = [].concat(doc.title)[0] || book.title, author = [].concat(doc.creator || book.author || "")[0];
    const year = String(doc.date || book.year || "").slice(0, 4);
    if (doc["access-restricted-item"]) return false;
    if (index.books.some((b) => b.url.endsWith(`/${doc.identifier}`))) return true;
    const t = await fullText(doc.identifier);
    const n = t ? t.text.split(/\s+/).length : 0;
    if (!t || n < MIN_WORDS) return false;
    // The text must be the book its title says: most of the title's words in it, its author's name (a translation
    // under its English title, as Kautsky's Ethik) or the ideology's (an uploader's title, as "Hindutva 1923 original
    // book by Vinayak Damodar Savarkar"), and a book found by the ideology's name must name it (2026-12-05..07:
    // Richardson's Dictionary of Christian Theology was a German natural-history bibliography, "Immanentize the
    // Eschaton" a fan fiction, a "Critical Review of Black Consciousness" an ERIC report on girls' schooling). Only a
    // text in Latin script is held to this: words folded to a-z can't be found in a Tamil or Urdu book.
    const letters = t.text.slice(0, 200000).match(/\p{L}/gu) || [];
    if (letters.filter((c) => /[a-z]/i.test(c)).length > letters.length * 0.8) {
      const body = ` ${fold(t.text)} `, has = (w) => body.includes(` ${w} `);
      const tw = [...new Set(words(title).filter((w) => w.length >= 4))];
      const sn = fold(author.includes(",") ? author.split(",")[0] : author.split(/\s+/).pop() || "");
      if (tw.length && tw.filter((w) => body.includes(` ${w}`)).length < tw.length / 2 && !(sn && has(sn)) && !has(fold(entry.name))) return false;
      if (book.name && !has(fold(book.name))) return false;
    }
    if (doc.checkAuthor && book.surname && !` ${fold(t.text.slice(0, 30000))} `.includes(` ${fold(book.surname)} `)) return false;
    // Wikipedia articles printed as a book (PediaPress and the like: "Text and image sources, contributors, and
    // licenses"; 2026-11-25, archive.org/details/LibertarianSocialism) are Wikipedia, not a book on the subject.
    if (/Text and image sources, contributors, and licen[cs]es|upload\.wikimedia\.org\/wikipedia\/commons/i.test(t.text.slice(-200000))) return false;
    // An item can hold several books: the text is one of them, so it is named by its own file, and has the item's author
    // only if the text names them near its start (religious-tolerance, 2026-12-30: Gaddis's book saved as one by William
    // Penn and John Locke).
    if (t.part) {
      const sn = fold(author.includes(",") ? author.split(",")[0] : author.split(/\s+/).pop() || "");
      title = `${title}: ${t.part}`;
      if (sn && !` ${fold(t.text.slice(0, 30000))} `.includes(` ${sn} `)) author = "";
    }
    // The same scan uploaded twice under other identifiers: same length to within 1%.
    if (index.books.some((b) => Math.abs(b.words - n) <= n / 100)) return true;
    const file = safe(`${author ? `${author.replace(/,\s*\d.*$/, "")} - ` : ""}${title}${year ? ` (${year})` : ""} [${doc.identifier}]`) + ".txt";
    fs.writeFileSync(path.join(out, file), t.text);
    index.books.push({ file, title, author, year, words: n, url: `https://archive.org/details/${doc.identifier}`, text: t.url, from: book.from });
    added.books++;
    save();
    return true;
  };
  const wanted = [...await wikipediaBooks(id), ...await fromAudit(lib.profilePath(id))];
  for (const book of wanted) {
    const k = key(book.title);
    if (!k || seen.has(k)) continue;
    seen.add(k);
    const before = unanswered, docs = await lookUp(book);
    let got = false;
    for (const d of docs.filter((d) => !d["access-restricted-item"]).slice(0, 3)) if ((got = await take(d, book))) break;
    if (got || unanswered > before) continue;
    const lend = docs.find((d) => d["access-restricted-item"]);
    (lend ? index.lending : index.missing).push({ ...book, ...(lend ? { url: `https://archive.org/details/${lend.identifier}` } : {}) });
    added[lend ? "lending" : "missing"]++;
  }
  if (!old) {
    const names = [entry.name, ...lib.wikipediaOtherNames(id)].filter((n, i, a) => words(n).length >= (i ? 2 : 1) && a.findIndex((x) => fold(x) === fold(n)) === i);
    for (const name of names) {
      let n = 0;
      for (const d of await titleHits(name)) {
        if (n >= TITLE_HITS) break;
        const k = key([].concat(d.title)[0] || "");
        if (seen.has(k)) continue;
        seen.add(k);
        if (await take(d, { title: d.title, name, from: `archive.org title search "${name}"` })) n++;
      }
    }
  }
  index.looked = [...seen];
  if (unanswered === failedBefore) index.retrieved = new Date().toISOString().slice(0, 10);
  save();
  return { ...index, added };
}

// The maintainer's list: lending-only copies and books not found, per ideology (rewritten from every index.json).
function writeWanted() {
  const lines = ["# Ideology books wanted", "", "Written by scripts/ideology-books.js. Books on ideologies about to be audited that archive.org has only as",
    "lending copies, or not at all. Downloads go to ~/Documents/ideology reference/ as usual.", ""];
  for (const id of fs.existsSync(DIR) ? fs.readdirSync(DIR).sort() : []) {
    const f = path.join(DIR, id, "index.json");
    if (!fs.existsSync(f)) continue;
    const ix = lib.readJson(f);
    if (!ix.lending.length && !ix.missing.length) continue;
    lines.push(`## ${id} (${ix.retrieved})`, "");
    for (const b of ix.lending) lines.push(`- [lending] ${b.author ? `${b.author}, ` : ""}*${b.title}*${b.year ? ` (${b.year})` : ""}: ${b.url} (${b.from})`);
    for (const b of ix.missing) lines.push(`- ${b.author ? `${b.author}, ` : ""}*${b.title}*${b.year ? ` (${b.year})` : ""} (${b.from})`);
    lines.push("");
  }
  fs.writeFileSync(WANTED, lines.join("\n"));
}

module.exports = { run, DIR, fullText };
if (require.main === module) (async () => {
  const ids = process.argv.slice(2).filter((a) => !a.startsWith("--"));
  if (!ids.length) { console.error("usage: node scripts/ideology-books.js <id> [<id> ...] [--refresh]"); process.exit(1); }
  for (const id of ids) {
    const ix = await run(id, { refresh: process.argv.includes("--refresh") });
    const a = ix.added ? ` (this run: +${ix.added.books}, +${ix.added.lending}, +${ix.added.missing})` : " (already looked up)";
    console.log(`${id}: ${ix.books.length} book(s) downloaded, ${ix.lending.length} lending-only, ${ix.missing.length} not on archive.org${a}`);
  }
  writeWanted();
})().catch((e) => { console.error(e.message); process.exit(1); });
