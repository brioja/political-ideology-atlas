// Saves a copy of each source an audit cites that has none in scratchpad/sources/<id>/, so validate.js can check it
// (Brandon, 2026-11-27: fidelismo's s4 and s5 went to its session as "no saved copy to check"; the session dropped
// them, and the 140 answers kept aside that cited them were nulled, though no one had checked whether they were tied).
// The lane driver runs it before each session, ahead of dropFailing, which then takes out what the check fails.
//   node scripts/save-sources.js <id> [--dir <draft folder>] [--people]
// marxists.org pages come from the local corpus (fetched into it if needed), Gutenberg books from scripts/gutenberg.js,
// A source with "library" (a book from the reference library, ideology-books or Gutenberg, cited by a catalog or
// publisher page) gets that book as its copy (salvador-allende, 2026-12-09: Debray's Conversations with Allende, cited by
// its Verso page, got the shop page as its copy, so the check read quotes against a shop page).
// everything else through scripts/get.js. Wikipedia and YouTube are left alone (Wikipedia citations are dropped anyway).
// Prints one line per source tried; a copy no tool could get stays missing, for the session.
const fs = require("fs"), path = require("path"), os = require("os");
const { execFileSync } = require("child_process");
const lib = require("./lib");
const { sourceText, bookText } = require("./coatrack-check");

const ROOT = path.join(__dirname, "..");
const MARXISTS = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora", "tools", "marxists.js");
const MARXISTS_TEXT = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora", "marxists", "text");
const run = (cmd, args, timeout = 300000) => {
  try { return { ok: true, out: execFileSync(cmd, args, { cwd: ROOT, encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], timeout }) }; }
  catch (e) { return { ok: false, out: String(e.stdout || "") + String(e.stderr || e.message || "") }; }
};

// Adds a local text file to the audit's library as the copy of `url` (agent "local-corpus").
function addLocal(id, url, file) {
  const dir = path.join(ROOT, "scratchpad", "sources", id);
  fs.mkdirSync(dir, { recursive: true });
  const name = url.replace(/^https?:\/\/(www\.)?/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 70) + ".txt";
  fs.copyFileSync(file, path.join(dir, name));
  const idxFile = path.join(dir, "index.json");
  const idx = fs.existsSync(idxFile) ? JSON.parse(fs.readFileSync(idxFile, "utf8")) : [];
  const list = Array.isArray(idx) ? idx : (idx.files = idx.files || []);
  const entry = { file: name, title: path.basename(file), url, downloaded: new Date().toISOString().slice(0, 10), agent: "local-corpus" };
  const i = list.findIndex((x) => x.url === url);
  if (i >= 0) list[i] = entry; else list.push(entry);
  fs.writeFileSync(idxFile, JSON.stringify(idx, null, 1) + "\n");
}

// The corpus text file whose header names `url` (marxists.js writes the title, then the URL, as its first lines).
function marxistsFile(url) {
  const want = url.replace(/^http:/, "https:").replace(/[#?].*$/, "");
  const r = run("grep", ["-rlF", "--include=*.txt", want, MARXISTS_TEXT], 60000);
  return r.ok ? r.out.split("\n").filter(Boolean).find((f) => fs.readFileSync(f, "utf8").split("\n").slice(0, 5).some((l) => l.includes(want))) || null : null;
}

// The corpus text a source's "library" names, or null (a name that is a saved page's file, or no such book).
let bookFiles = null;
function libraryFile(name) {
  if (!name) return null;
  if (!bookFiles) {
    bookFiles = new Map();
    const C = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora");
    const walk = (d) => { try { for (const e of fs.readdirSync(d, { withFileTypes: true })) { const p = path.join(d, e.name); if (e.isDirectory()) walk(p); else if (e.name.endsWith(".txt")) bookFiles.set(e.name.normalize("NFC"), p); } } catch {} };
    for (const d of ["reference", "ideology-books", "people-books", path.join("gutenberg", "text")]) walk(path.join(C, d));
  }
  const n = String(name).normalize("NFC");
  return bookFiles.get(n) || bookFiles.get(n + ".txt") || null;
}

// A source's "library" text goes into the audit's library beside the page it is cited by, when that page's own copy is
// only a catalog or shop page (malcolm-x, mario-vargas-llosa, 2026-12-28: every quote from the books failed; 150 sources
// of 48 audits were saved so). It is a further entry for the same URL, with the book's name in `library`, so several
// books cited by one page keep each its own text (antonio-gramsci's three volumes). A "library" that names a file of the
// subject's own folder, saved under another address, is that file (postliberalism's pabst-article.txt).
// Returns what it did, or null if there was nothing to add.
function addLibrary(id, s) {
  if (!s || !s.library || !/^https?:\/\//.test(s.url || "")) return null;
  const dir = path.join(ROOT, "scratchpad", "sources", id), idxFile = path.join(dir, "index.json");
  let idx = []; try { idx = JSON.parse(fs.readFileSync(idxFile, "utf8")); } catch {}
  const list = Array.isArray(idx) ? idx : (idx.files = idx.files || []);
  const at = list.filter((e) => e && e.file && lib.sameUrl(e.url, s.url));
  if (at.some((e) => e.library === s.library && fs.existsSync(path.join(dir, e.file)))) return null;
  const size = (f) => { try { return fs.statSync(f).size; } catch { return 0; } };
  const book = libraryFile(s.library);
  let file, own = false;
  if (book) {
    if (at.some((e) => !e.library && /\.txt$/i.test(e.file) && size(path.join(dir, e.file)) >= size(book) * 0.8)) return null;
    file = `library-${require("crypto").createHash("sha1").update(path.basename(book)).digest("hex").slice(0, 10)}.txt`;
    fs.mkdirSync(dir, { recursive: true });
    fs.copyFileSync(book, path.join(dir, file));
  } else {
    file = path.basename(String(s.library)); own = true;
    if (!/\.txt$/i.test(file)) file += ".txt";
    if (!size(path.join(dir, file)) || at.some((e) => e.file === file)) return null;
  }
  const entry = { file, title: path.basename(String(s.library)), url: s.url, downloaded: new Date().toISOString().slice(0, 10), agent: "local-corpus", library: s.library };
  const i = list.findIndex((e) => e && e.library === s.library && lib.sameUrl(e.url, s.url));
  if (i >= 0) list[i] = entry; else list.push(entry);
  fs.writeFileSync(idxFile, JSON.stringify(idx, null, 1) + "\n");
  return own ? "its library text, saved under another address, added" : "its book's text added from the book library";
}

// A book cited by its archive.org page (/details/<item>) whose only copy is that page, a description with no text, gets
// the item's text as a further entry for the same item, which the quote check and passages read with it (john-locke,
// marie-antoinette, 2027-01-01: 33 of Locke's 99 answers and the letters' could not be checked against five such pages;
// 119 sources of 75 audits had only the page). A lending or dark item has no open text and is left. Returns what it did, or null.
function addArchiveText(id, s) {
  if (!s || s.library || !/archive\.org\/details\//i.test(s.url || "")) return null;
  const item = lib.archiveItem(s.url), dir = path.join(ROOT, "scratchpad", "sources", id), idxFile = path.join(dir, "index.json");
  if (!item) return null;
  const read = () => { try { const j = JSON.parse(fs.readFileSync(idxFile, "utf8")); return Array.isArray(j) ? j : j.files || []; } catch { return []; } };
  const size = (e) => { try { return fs.statSync(path.join(dir, e.file.replace(/\.html?\.gz$/i, ".txt"))).size; } catch { return 0; } };
  const copies = read().filter((e) => e && e.file && lib.archiveItem(e.url) === item);
  const has = copies.some((e) => size(e) >= 40000 || e.agent === "local-corpus"); // the page alone is 7-10 kB
  if (has || bookText(id, s.url)) return null;
  const name = /\/details\/([^/?#]+)/i.exec(s.url)[1]; // the id as cited: archiveItem lowercases it
  const r = run("node", [__filename, "--archive-text", name], 180000);
  if (!r.ok) return null;
  let t; try { t = JSON.parse(r.out); } catch { return null; }
  if (!t || !t.file) return null;
  addLocal(id, t.url, t.file);
  fs.rmSync(path.dirname(t.file), { recursive: true, force: true });
  return "its text added from archive.org";
}

function saveOne(id, url, library) {
  const book = libraryFile(library);
  if (book) { addLocal(id, url, book); return "saved from the book library"; }
  if (/(^|\.)(wikipedia|wikidata)\.org\//i.test(url) || /youtube\.com|youtu\.be/i.test(url)) return null;
  if (/(^|\/\/|\.)marxists\.org\//i.test(url)) {
    let f = marxistsFile(url);
    if (!f) { run("node", [MARXISTS, "--fetch", url]); f = marxistsFile(url); }
    if (!f) return "not found in the marxists.org corpus";
    addLocal(id, url, f);
    return "saved from the local corpus";
  }
  const g = /gutenberg\.org\/(?:ebooks|cache\/epub|files)\/(\d+)/i.exec(url);
  if (g) {
    const r = run("node", ["scripts/gutenberg.js", g[1]]);
    const f = r.ok && r.out.split("\n").map((l) => l.trim()).find((l) => l && fs.existsSync(l));
    if (!f) return "Gutenberg book not fetched";
    addLocal(id, url, f);
    return "saved from the Gutenberg corpus";
  }
  let r = run("node", ["scripts/get.js", id, url], 600000);
  // A cited page that is short because it is short (penny-wong's s47, 187 words: the motion and who moved it, 2026-12-30).
  const words = r.ok ? 0 : Math.max(0, ...[...r.out.matchAll(/only (\d+) words \(a landing page/g)].map((m) => +m[1]));
  if (words >= 120) r = run("node", ["scripts/get.js", id, url, "--short-ok"], 600000);
  return r.ok ? "saved" : `not saved: ${(r.out.trim().split("\n").pop() || "").slice(0, 160)}`;
}

// Returns [{ source, url, result }] for each cited source that had no saved copy (Wikipedia and YouTube left out).
function saveSources(id, file) {
  const a = JSON.parse(fs.readFileSync(file, "utf8")), out = [];
  for (const s of Array.isArray(a.sources) ? a.sources : []) {
    const added = addLibrary(id, s);
    if (added) { out.push({ source: s.id, url: s.url, result: added }); continue; }
    const text = addArchiveText(id, s);
    if (text) { out.push({ source: s.id, url: s.url, result: text }); continue; }
    if (!s || typeof s.url !== "string" || !/^https?:\/\//.test(s.url) || sourceText(id, s.url) != null) continue;
    const result = saveOne(id, s.url, s.library);
    if (result) out.push({ source: s.id, url: s.url, result });
  }
  return out;
}

module.exports = { saveSources, libraryFile, addLibrary, addArchiveText, addLocal };

// --archive-text <item>: the item's text in a temporary file, as JSON (addArchiveText; the download is asynchronous).
if (require.main === module && process.argv[2] === "--archive-text") {
  require("./ideology-books").fullText(process.argv[3]).then((t) => {
    if (!t || !t.text || t.text.split(/\s+/).length < 500) process.exit(1);
    const file = path.join(fs.mkdtempSync(path.join(os.tmpdir(), "archive-text-")), `${process.argv[3]}.txt`);
    fs.writeFileSync(file, t.text);
    console.log(JSON.stringify({ url: t.url, file }));
  }).catch(() => process.exit(1));
} else if (require.main === module) {
  const args = process.argv.slice(2), id = args.find((x) => !x.startsWith("--") && args[args.indexOf(x) - 1] !== "--dir");
  const dirArg = args.includes("--dir") ? args[args.indexOf("--dir") + 1] : null;
  if (!id) { console.error("usage: node scripts/save-sources.js <id> [--dir <draft folder>] [--people]"); process.exit(1); }
  const file = dirArg ? path.join(dirArg, `${id}.json`) : path.join(args.includes("--people") ? lib.PEOPLE_DIR : lib.PROFILES_DIR, `${id}.json`);
  for (const r of saveSources(id, file)) console.log(`${r.source} ${r.url}: ${r.result}`);
}
