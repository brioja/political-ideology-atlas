// Shared helpers for the audit scripts.
const fs = require("fs");
const path = require("path");

const ROOT = path.join(__dirname, "..");
const PROFILES_DIR = path.join(ROOT, "audits", "profiles");

const readJson = (p) => JSON.parse(fs.readFileSync(p, "utf8"));
// Written to a temporary file and renamed over the target, so a script reading it meanwhile (another lane's pending.js)
// sees the old file or the new one, never a half-written one (lane 3 died on an empty audits/ideology-colors.json, 2026-12-05).
function writeAtomic(p, data) { const tmp = `${p}.${process.pid}.tmp`; fs.writeFileSync(tmp, data); fs.renameSync(tmp, p); }
// Command-line front of the tools audit sessions run (Brandon, 2026-11-29: sessions that lost a tool's usage to
// compaction read its source instead). Each tool passes its help text and the options it takes: --help or -h prints
// the help and exits before the tool does anything, and an option not listed stops it with the help, so every option
// a tool reads is listed and tool-help.js can check the help names each one. The help is written for the session
// (no names or dates) and is the only copy: tool-help.js writes the Tools section of audits/PROMPT_LANE.md from it.
// An option ending in "=" takes its value joined (--agents=curl).
// Two addresses of one page, for finding a source's saved copy in scratchpad/sources/<id>/index.json: scheme, "www.",
// query, fragment and a trailing slash aside, and a Wayback capture's address counts as the page's own (get.js files a
// capture under the page's address; the shachtmanism session, 2026-11-29, cited the capture and got "no saved copy").
// The query stays, tracking parameters aside: it names the page on many sites (anabaptism, 2026-12-01: every
// gameo.org/index.php?title=... page was one page, so a quote passed against a source that didn't hold it; so were all
// youtube.com/watch?v=... videos).
const TRACKING = /^(utm_\w+|fbclid|gclid|mc_cid|mc_eid|ref|ref_src|cmpid|source|via|share|s)$/i;
// A YouTube video is its id, however its URL is written (justin-welby, 2026-12-17: a source cited as
// watch?si=...&t=2042&v=<id>&feature=youtu.be had no saved copy, the captions being saved as watch?v=<id>).
const YOUTUBE_ID = /^(?:https?:\/\/)?(?:(?:www|m|music)\.)?(?:youtube\.com\/(?:watch\?(?:[^#]*&)?v=|shorts\/|embed\/|live\/|v\/)|youtu\.be\/)([\w-]{11})(?![\w-])/i;
const youtubeId = (u) => (YOUTUBE_ID.exec(String(u || "").trim().replace(/^https?:\/\/web\.archive\.org\/web\/\d+[a-z_]*\//, "")) || [])[1] || null;
// The captions the youtube tool (yt.js) cached for a video's URL, or null: the text a session read, so the copy of a
// video cited without one being saved in its library (450 video sources in the audits 2026-12-18, 55 of them so).
const youtubeCaptions = (u) => {
  const v = youtubeId(u), f = v && path.join(require("os").homedir(), ".cache", "political-ideology-atlas", "youtube", `${v}.txt`);
  return f && fs.existsSync(f) && fs.statSync(f).size > 0 ? f : null;
};
const pageUrl = (u) => {
  const yt = youtubeId(u);
  if (yt) return `youtube.com/watch?v=${yt}`;
  let x = String(u || "").trim().replace(/ /g, "%20").replace(/^https?:\/\/web\.archive\.org\/web\/\d+[a-z_]*\//, "").replace(/#.*$/, "");
  const q = x.indexOf("?");
  if (q > -1) {
    const kept = x.slice(q + 1).split("&").filter((p) => p && !TRACKING.test(p.split("=")[0]));
    x = x.slice(0, q).replace(/\/+$/, "") + (kept.length ? `?${kept.join("&")}` : "");
  }
  return x.replace(/\/+$/, "").replace(/^https?:\/\/(www\.)?/, "");
};
const sameUrl = (a, b) => pageUrl(a) === pageUrl(b);
// An archive.org item's pages and files are one source: a book cited by its /details/ page also counts with the text saved
// from its /download/ or /stream/ URL (georges-bataille, 2026-12-09: the saved details page was 7 KB of metadata, the
// book's OCR text was saved apart from it, and every quote from it failed).
const archiveItem = (url) => { const m = /^https?:\/\/(?:www\.)?archive\.org\/(?:details|download|stream)\/([^/?#]+)/i.exec(String(url || "")); return m ? m[1].toLowerCase() : null; };

function cli(help, options = []) {
  const args = process.argv.slice(2);
  if (args.includes("--help") || args.includes("-h")) { process.stdout.write(help.replace(/\n?$/, "\n")); process.exit(0); }
  const known = (a) => options.some((o) => o.endsWith("=") ? a.startsWith(o) : a === o);
  const bad = args.filter((a) => /^--[a-z]/.test(a) && !known(a));
  // The options alone, not the whole help (2026-12-02): the help is in the tool's description already, and a page of it
  // after a one-word slip buried what was wrong.
  if (bad.length) { process.stderr.write(`unknown option ${bad.join(", ")}: the options are ${options.map((o) => o.replace(/=$/, "=...")).join(", ")} (--help for what each does)\n`); process.exit(1); }
  return args;
}
// English Wikipedia views are summed over 12 full months ending in an odd-numbered month (Jan, Mar,
// ... Nov), so the period moves every two months, not monthly: a new period refetches views for
// everyone (hours for the people candidates), and a month's shift barely changes anyone's rank.
function viewsPeriod(now = new Date()) {
  let end = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0)); // last full month
  if ((end.getUTCMonth() + 1) % 2 === 0) end = new Date(Date.UTC(end.getUTCFullYear(), end.getUTCMonth(), 0));
  const start = new Date(Date.UTC(end.getUTCFullYear() - 1, end.getUTCMonth() + 1, 1));
  const ymd = (d) => d.toISOString().slice(0, 10).replace(/-/g, "");
  return { start, end, ymd, label: `${start.toISOString().slice(0, 10)} to ${end.toISOString().slice(0, 10)}` };
}
const allStatements = () => readJson(path.join(ROOT, "statements.json")).statements;
// Candidates are answered by audits but not asked in the test until they carry signal on the real
// lines (audits/statements/STANDARD.md test 2, scripts/statement-signal.js).
const isCandidate = (s) => s.status === "candidate";
const activeStatements = () => allStatements().filter((s) => !isCandidate(s));
// What a check works out from large files that seldom change, kept in the cache folder until `stamp` (the files' sizes
// and times, the code that reads them) is another: `validate.js` runs twice for every set_fields call and read a
// 60,000-row catalogue and all the audits each time (2026-12-30). Never needed: a missing or unwritable one is made again.
const DERIVED = path.join(process.env.XDG_CACHE_HOME || path.join(require("os").homedir(), ".cache"), "political-ideology-atlas", "derived");
function derived(name, stamp, make, fresh = false) {
  const file = path.join(DERIVED, `${name}.json`);
  if (!fresh) try { const d = JSON.parse(fs.readFileSync(file, "utf8")); if (d.stamp === stamp) return d.value; } catch {}
  const value = make();
  try { fs.mkdirSync(DERIVED, { recursive: true }); const tmp = `${file}.${process.pid}.tmp`; fs.writeFileSync(tmp, JSON.stringify({ stamp, value })); fs.renameSync(tmp, file); } catch {}
  return value;
}
const fileStamp = (f) => { const s = fs.statSync(f); return `${s.size}:${s.mtimeMs}`; };
const catalog = () => readJson(path.join(ROOT, "audits", "catalog.json")).ideologies;

// Wikipedia and Wikidata requests go through the fetch library (scripts/fetch.js): cached on disk, paced,
// 429s waited out. Re-exported here for the scripts that already take it from lib.
const { cachedJson, cacheFile } = require("./fetch");

// Duplicates, decided by data: one catalog entry per Wikipedia article (after redirects). The owner is
// the entry whose own title is the article ("exact"), else the most viewed; every other entry on that
// article is a duplicate of it and is never audited. No exceptions (Brandon, 2026-11-05).
let dupMap = null;
// What Wikipedia says about each entry's name (scripts/resolve-articles.js), when it has been fetched.
let articles = null;
const wikipediaArticles = () => {
  if (articles === null) { const f = path.join(ROOT, "audits", "wikipedia-articles.json"); articles = fs.existsSync(f) ? readJson(f).entries : {}; }
  return articles;
};
// An entry's whole Wikipedia page (the article the catalog resolved it to) as Wikipedia renders it,
// references and external links included, cached like every other Wikipedia request (Brandon, 2026-11-06).
// articleHtml / articleText read the cache only (null if never fetched); fetchArticle fills it.
const articleTitle = (e) => { const a = wikipediaArticles()[e.id]; return (a && a.title) || decodeURIComponent(String(e.wikipedia || "")).replace(/^https?:\/\/en\.wikipedia\.org\/wiki\//, "").replace(/_/g, " ") || null; };
const articleUrl = (title) => `https://en.wikipedia.org/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", action: "parse", prop: "text", redirects: "1", page: title })}`;
const htmlOf = (json) => (json && json.parse && json.parse.text) || null;
// HTML entities a page's text keeps when only numeric ones are decoded: Latin-1 letters, typographic quotes and dashes,
// Greek (2026-12-01: 3,162 saved copies held "&rsquo;" and "&eacute;", so a quote copied from the page
// as "Locke’s" never matched "Locke&rsquo;s"). &amp; last, so "&amp;rsquo;" stays as written once.
const ENTITY = Object.fromEntries("AElig:c6 Aacute:c1 Acirc:c2 Agrave:c0 Alpha:391 Aring:c5 Atilde:c3 Auml:c4 Beta:392 Ccedil:c7 Chi:3a7 Dagger:2021 Delta:394 ETH:d0 Eacute:c9 Ecirc:ca Egrave:c8 Epsilon:395 Eta:397 Euml:cb Gamma:393 Iacute:cd Icirc:ce Igrave:cc Iota:399 Iuml:cf Kappa:39a Lambda:39b Mu:39c Ntilde:d1 Nu:39d OElig:152 Oacute:d3 Ocirc:d4 Ograve:d2 Omega:3a9 Omicron:39f Oslash:d8 Otilde:d5 Ouml:d6 Phi:3a6 Pi:3a0 Prime:2033 Psi:3a8 Rho:3a1 Scaron:160 Sigma:3a3 THORN:de Tau:3a4 Theta:398 Uacute:da Ucirc:db Ugrave:d9 Upsilon:3a5 Uuml:dc Xi:39e Yacute:dd Yuml:178 Zeta:396 aacute:e1 acirc:e2 acute:b4 aelig:e6 agrave:e0 alpha:3b1 aring:e5 atilde:e3 auml:e4 bdquo:201e beta:3b2 brvbar:a6 bull:2022 ccedil:e7 cedil:b8 cent:a2 chi:3c7 circ:2c6 copy:a9 curren:a4 dagger:2020 deg:b0 delta:3b4 divide:f7 eacute:e9 ecirc:ea egrave:e8 epsilon:3b5 eta:3b7 eth:f0 euml:eb euro:20ac fnof:192 frac12:bd frac14:bc frac34:be gamma:3b3 ge:2265 hellip:2026 iacute:ed icirc:ee iexcl:a1 igrave:ec infin:221e iota:3b9 iquest:bf iuml:ef kappa:3ba lambda:3bb laquo:ab larr:2190 ldquo:201c le:2264 lsaquo:2039 lsquo:2018 macr:af mdash:2014 micro:b5 middot:b7 minus:2212 mu:3bc nbsp:a0 ndash:2013 ne:2260 not:ac ntilde:f1 nu:3bd oacute:f3 ocirc:f4 oelig:153 ograve:f2 oline:203e omega:3c9 omicron:3bf ordf:aa ordm:ba oslash:f8 otilde:f5 ouml:f6 para:b6 permil:2030 phi:3c6 pi:3c0 plusmn:b1 pound:a3 prime:2032 psi:3c8 raquo:bb rarr:2192 rdquo:201d reg:ae rho:3c1 rsaquo:203a rsquo:2019 sbquo:201a scaron:161 sect:a7 shy:ad sigma:3c3 sigmaf:3c2 sup1:b9 sup2:b2 sup3:b3 szlig:df tau:3c4 theta:3b8 thorn:fe tilde:2dc times:d7 trade:2122 uacute:fa ucirc:fb ugrave:f9 uml:a8 upsilon:3c5 uuml:fc xi:3be yacute:fd yen:a5 yuml:ff zeta:3b6".split(" ").map((x) => { const [n, h] = x.split(":"); return [n, String.fromCodePoint(parseInt(h, 16))]; }));
// A number that is no character ("&#2013266080;" on thestar.com.my; sirikit, 2026-12-31: the whole fetch failed) is left out.
const codePoint = (n) => (n <= 0x10FFFF ? String.fromCodePoint(n) : "");
const decodeEntities = (s) => String(s).replace(/&#(\d+);/g, (_, d) => codePoint(+d)).replace(/&#x([0-9a-f]+);/gi, (_, h) => codePoint(parseInt(h, 16)))
  .replace(/&([a-zA-Z]+\d*);/g, (m, n) => ENTITY[n] || ({ quot: '"', apos: "'", lt: "<", gt: ">" })[n] || m).replace(/&amp;/g, "&");
const htmlToText = (html) => decodeEntities(html.replace(/<(script|style)[\s\S]*?<\/\1>/gi, " ").replace(/<[^>]+>/g, " ")).replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ");
const articleHtml = (e) => { const t = articleTitle(e), f = t && cacheFile(articleUrl(t)); return f && fs.existsSync(f) ? htmlOf(JSON.parse(fs.readFileSync(f, "utf8"))) : null; };
const articleText = (e) => { const h = articleHtml(e); return h && htmlToText(h); };
const fetchArticle = async (e) => { const t = articleTitle(e); return t ? htmlOf(await cachedJson(articleUrl(t))) : null; };
// Notability by Wikipedia, decided by data: an article of its own (resolve-articles.js). Entries not yet
// resolved count as notable until the file says otherwise.
// Other names for an entry's article: redirects Wikipedia files as another name for it (resolve-articles.js).
// An audit's "aliases": each entry gives one name or a list of names sharing a reason and quote
// ({ "name": ["Anti-capitalist", "Anticapitalist"], "reason": "SPELLING", ... }; Brandon, 2026-11-27: one quote
// often names several). aliasEntries gives one entry per name; aliasNames the names alone. Older audits may give a
// bare string.
const aliasEntries = (aliases) => (Array.isArray(aliases) ? aliases : []).flatMap((x) =>
  x && typeof x === "object" && Array.isArray(x.name) ? x.name.map((n) => ({ ...x, name: n })) : [x]);
const aliasNames = (aliases) => aliasEntries(aliases).map((x) => (typeof x === "string" ? x : x && x.name)).filter((n) => typeof n === "string" && n.trim());
// Wikipedia and the sites built from it: mirrors and AI rewrites (Brandon, 2026-11-29: "wikipedia or a wikipedia
// derivative like grokipedia"). None is a source; set-fields.js refuses them, cleanup.js removes them. The New World
// Encyclopedia rewrites Wikipedia's articles (Brandon, 2026-12-09: "nothing that can't be traced to primary sources
// should appear on the site").
const WIKIPEDIA_HOSTS = ["wikipedia.org", "grokipedia.com", "wikiwand.com", "wikimili.com", "wiki2.org", "wikizero.com", "wikiless.org",
  "infogalactic.com", "justapedia.org", "everipedia.org", "iq.wiki", "dbpedia.org", "en-academic.com", "encyclopedia.thefreedictionary.com",
  "encyclopedia2.thefreedictionary.com", "newworldencyclopedia.org"];
// A Wayback Machine copy (web.archive.org/web/<time>/<url>) is judged by the page it saved.
const isWikipediaUrl = (u) => { let h; u = String(u).replace(/^https?:\/\/web\.archive\.org\/web\/[^/]*\//i, ""); if (!/^https?:\/\//i.test(u)) u = "https://" + u; try { h = new URL(u).host.toLowerCase().replace(/:\d+$/, ""); } catch { return false; } return WIKIPEDIA_HOSTS.some((d) => h === d || h.endsWith("." + d)); };
const wikipediaOtherNames = (id) => { const a = wikipediaArticles()[id]; return (a && a.otherNames) || []; };
// Its names in other languages: the article's language links and the names its lead tags with a language (resolve-articles.js).
const wikipediaTranslations = (id) => { const a = wikipediaArticles()[id]; return (a && a.translations) || []; };
const notable = (id) => { const a = wikipediaArticles()[id]; return !a || a.notable; };
// An entry on one person's views, by its title ("Political positions of …", "Religious views of …"): that person's
// views, not a set of ideas (notIdeasOfWhatSocietyShouldBe reason PERSON), marked by this rule
// without an audit. The people side audits the person. An ideology named after them (Trumpism) is tied to the
// person but isn't them, and is audited (Brandon, 2026-11-21).
const PERSON_VIEWS = /^(Political|Religious) (positions|views|philosophy) of /;
const personViews = (e) => PERSON_VIEWS.test(e.name);
// A history ("History of …", "Economic history of Mexico") records events: EVENT by its title, marked the same way
// (Brandon, 2026-12-09: "mark histories as EVENT"). "<Group> history" titles aren't matched: "Whig history" is a way of
// writing history, so those are left to the audit's first check.
const HISTORY = /^(\S+ )?history of /i;
// The notIdeasOfWhatSocietyShouldBe reason an entry gets by its title alone, or null.
const notIdeasByTitle = (e) => (PERSON_VIEWS.test(e.name) ? "PERSON" : HISTORY.test(e.name) ? "EVENT" : null);
const articleKey = (e) => {
  const a = wikipediaArticles()[e.id];
  if (a && a.title) return a.title.toLowerCase();
  return decodeURIComponent(String(e.wikipedia || "")).replace(/^https?:\/\/en\.wikipedia\.org\/wiki\//, "").replace(/_/g, " ").toLowerCase();
};
function duplicateOf(id) {
  if (!dupMap) {
    dupMap = new Map();
    const groups = new Map();
    // A redirect to a subtopic or related article is not notable, so it is not a duplicate either.
    for (const e of catalog()) { const k = articleKey(e); if (!k || !notable(e.id)) continue; if (!groups.has(k)) groups.set(k, []); groups.get(k).push(e); }
    for (const g of groups.values()) {
      if (g.length < 2) continue;
      const owner = [...g].sort((a, b) => (b.wikipediaMatch === "exact") - (a.wikipediaMatch === "exact") || (b.views12m || 0) - (a.views12m || 0) || a.id.localeCompare(b.id))[0];
      for (const e of g) if (e !== owner) dupMap.set(e.id, owner.id);
    }
  }
  return dupMap.get(id) || null;
}

// Audits go stale per statement, not all at once: a new statement only needs answering, and a
// removed one is ignored. A rewording that changes the meaning would silently change what was
// answered, so it gets a new id. audits/statements/texts.json records each id's text and test.js
// fails if one changes, so a rewording that keeps the meaning (a reader fix) is a deliberate
// in-place edit: change the text in both files and keep the id and answers (Brandon, 2026-11-09).
const TEXTS = path.join(ROOT, "audits", "statements", "texts.json");
// Statements just dropped from the bank (or renamed to a new id) are in texts.json until drop-answers.js has
// cleared their answers; then it removes them there too, and nothing keeps a retired id (Brandon, 2026-11-19: the
// review history guards current answers against improper nulling; an old statement's history guards nothing).
// retiredRe matches any of those ids as a whole word.
let retiredCache;
const retiredIds = () => {
  if (!retiredCache) { const bank = new Set(allStatements().map((s) => s.id)); retiredCache = Object.keys(readJson(TEXTS)).filter((k) => !bank.has(k)); }
  return retiredCache;
};
const retiredRe = () => (retiredIds().length ? new RegExp(`(?<![\\w-])(${retiredIds().join("|")})(?![\\w-])`, "g") : null);
const unanswered = (answers, statements = allStatements()) => statements.filter((s) => !(answers && answers[s.id])).map((s) => s.id);

const profilePath = (id) => path.join(PROFILES_DIR, `${id}.json`);

// People are audited the same way, with their own catalog and folder.
const PEOPLE_DIR = path.join(ROOT, "audits", "people");
const peopleCatalog = () => readJson(path.join(ROOT, "audits", "people-catalog.json")).people;
const personPath = (id) => path.join(PEOPLE_DIR, `${id}.json`);
// Thumbnails are served from the site itself (img/<kind>/), never hotlinked from Wikimedia, so a visit
// contacts no third party (Brandon, 2026-11-08, after Privacy Badger flagged thumb.wikimedia.org). The file
// name carries a hash of the Commons URL: a new image gets a new name, so browsers never show a stale one.
// scripts/images.js downloads the files; build.js ships the local path when the file exists.
// Every file is WebP, at most 330 px (the site draws them at 220 px or less), which keeps logos' transparency.
const thumbPath = (kind, id, url) => `img/${kind}/${id}-${require("crypto").createHash("sha1").update(url).digest("hex").slice(0, 8)}.webp`;
// The image object build.js ships: the local copy plus the Commons credit, or null when there's no copy yet.
// Until a replacement image's copy has downloaded, the copy of the image it replaced ("previousImage",
// scripts/images.js), so a photo renamed or deleted on Commons never leaves an entry without one.
const shippedImage = (kind, entry) => {
  for (const im of [entry.image, entry.previousImage]) {
    if (!im || !im.url) continue;
    const local = thumbPath(kind, entry.id, im.url);
    if (fs.existsSync(path.join(ROOT, local))) return { url: local, artist: im.artist, license: im.license, source: im.source };
  }
  return null;
};
// Negative controls: apolitical celebrities audited the same way, expected to fail the uncertainty rule.
const CONTROLS_DIR = path.join(ROOT, "audits", "controls");
const controlsCatalog = () => readJson(path.join(ROOT, "audits", "controls-catalog.json")).people;
const controlPath = (id) => path.join(CONTROLS_DIR, `${id}.json`);

// Uncertainty (see pca.js) is judged against one context for ideologies and people alike: the lines of
// the landscape (every complete ideology audit, build.js) and their noise, as data.js ships them
// (PLACEMENT). It is judged from the rounded parts that are written out, so build.js,
// validate.js and test.js get the same verdicts. build.js passes the judge it has just made;
// everyone else gets the last build's.
const r6 = (x) => Math.round(x * 1e6) / 1e6;
const judgeParts = (ctx) => ({
  k: ctx.k,
  noise: r6(ctx.noise),
  components: ctx.model.components.slice(0, ctx.k).map((c, a) => ({ spread: r6(ctx.spread[a]), vector: c.vector.map((x) => Math.round(x * 1e4) / 1e4) })),
  // Each matched line in terms of the components (placementContext in pca.js), in the shipped order.
  lines: ctx.lines.map((row) => row.map(r6)),
});
// `ids`: the statement ids, in the order of the parts' vectors.
const judgeFrom = (parts, ids) => ({ ctx: require(path.join(ROOT, "pca.js")).placementFromParts(parts), ids });
// An ideology audit's answers as the model takes them. "No known position" stays null: matching leaves
// it out, like a person's or a taker's (pca.js).
// A statement the audit hasn't answered yet (promoted after the audit was written) counts as null,
// like a statement it has no known position on (Brandon, 2026-11-05: the audit's next completing pass
// answers it).
const ideologyProfile = (audit, statements = activeStatements()) => statements.map((s) => (audit.answers[s.id] ? audit.answers[s.id].value : null));
// Every ideology audit (missing answers count as null): the landscape the lines come from.
const completeIdeologies = (statements = activeStatements()) => catalog()
  .filter((e) => fs.existsSync(profilePath(e.id)))
  .map((e) => ({ id: e.id, audit: readJson(profilePath(e.id)) }))
  .filter(({ audit }) => !audit.notIdeasOfWhatSocietyShouldBe)
  .map(({ id, audit }) => ({ id, name: audit.name, profile: ideologyProfile(audit, statements) }));
let lastJudge = null;
const shippedJudge = () => {
  if (!lastJudge) {
    const { QUESTIONS, PLACEMENT } = require(path.join(ROOT, "data.js"));
    lastJudge = judgeFrom(PLACEMENT, QUESTIONS.map((q) => q.id));
  }
  return lastJudge;
};
// The uncertainty rule (pca.js), from audit answers.
const judged = (answers, judge) =>
  require(path.join(ROOT, "pca.js")).uncertainty(judge.ctx, judge.ids.map((id) => (answers[id] ? answers[id].value : null)));
// Uncertainty counts every answer with a position (README, "Uncertainty"); "no known position" (null)
// doesn't count. (Ideology audits from before the shared rules had their low-confidence answers, silence
// recorded as 0 and inferences, set to null when confidence was dropped: Brandon, 2026-11-26.)
const RULES = 2;
const personUncertainty = (answers, judge = shippedJudge()) => judged(answers, judge);
// The statements an ideology audit has a stated position on; never null.
const statedPositions = (audit) => new Set(Object.entries(audit.answers)
  .filter(([, a]) => a.value != null).map(([id]) => id));
const ideologyUncertainty = (audit, judge = shippedJudge()) => judged(audit.answers, judge);

// The inputs of the real-line count (build.js, audits/lines.json): pca.js and the answers of the
// ideologies it is counted on (`id` and `profile`, in catalog order).
const linesKey = (ideologies) => require("crypto").createHash("sha1")
  .update(fs.readFileSync(path.join(ROOT, "pca.js"), "utf8"))
  .update(JSON.stringify(ideologies.map((i) => [i.id, i.profile])))
  .digest("hex");
// Ideologies held off the site until re-audited (audits/awaiting-reaudit.json). Their old audits still
// shape the dividing lines, like audits that fail the uncertainty rule.
const awaitingReaudit = () => {
  const f = path.join(ROOT, "audits", "awaiting-reaudit.json");
  return new Set(fs.existsSync(f) ? readJson(f).ids : []);
};

// Statement wording markers (STANDARD.md test 3). Errors almost always mean a defect: a permission
// ("can", "may"), two questions ("rather"), a reason ("so", "because") or a comparison ("as well as",
// "not only") or a joined claim ("and": Brandon, 2026-11-10, "I've not yet seen an 'and' apply cleanly"; a list of
// one claim folds into one general word), or options ("or": Brandon, 2026-11-11, audits can't answer it: agreeing
// needs evidence for one option, disagreeing evidence against every one). Warnings are often fine but worth a look:
// "like", "by"/"through" (a means, or just who acts: "chosen by voters"), "not" (state the positive position and let an
// ideology answer -2: "work should be the centre of people's lives", not "work should not be..."), "if"/"unless"/"when"/"whenever"/"while"/"until"/"provided"/"as long as" (a
// condition is hard to negate: does disagreeing reject the claim or the condition? "while" and "until" added 2026-11-10),
// "cut"/"reduce"/"raise"/"increase"/"expand"/"lower" (a change from today's level, which differs by country and era:
// state the level instead; Brandon, 2026-11-11. "Cut internet access" or "lower-level councils" are fine), and
// "more"/"less"/"fewer" and the comparatives in COMPARATIVES ("higher", "larger", ...; Brandon, 2026-11-12) without a
// later "than", a semicolon and a second sentence (marked in wordingMarks), and
// "instead" ("A instead of B" is "rather than" in other words: hard to negate; Brandon, 2026-11-11), and "my country"
// (fine with "should"; a claim of fact about the reader's country has unstated context; Brandon, 2026-11-11).
// Hedges are errors too: "sometimes"/"at times"/"occasionally"/"in some cases" (almost anyone agrees; a warning from
// 2026-11-12, an error since 2026-11-19, Brandon: Sonnet's quiz retake showed a model misreading "sometimes necessary"),
// and "tend to"/"tends to" (nearly anyone grants a tendency; 2026-11-19), and "never" (2026-11-19, Brandon: Sonnet's
// quiz retake read "never justified" as "rarely justified" and answered 0 or agree on revolution-justified,
// political-violence-never and defensive-wars-only), and "always" and "whatever" (2026-11-19, Brandon: the same misread in
// the check of all of Sonnet's reasons: "exceptions exist" answered 0 or agree on initiating-force-wrong, non-intervention
// and disparate-impact-discrimination). "some" is a warning (2026-11-19): often the
// claim itself ("some moral truths hold across all cultures"), but it can be a hedge that makes agreeing trivial.
// Strong claims are errors too: "main"/"mainly"/"essentially"/"exclusively" and "cannot … without" (marked in
// wordingMarks) (2026-11-27, Brandon: two Haiku quiz runs answered 0 to class-struggle-history, state-class-instrument,
// individual-rights-only and women-equality-needs-economic-change while their reasons rejected the strong claim, so a
// source that holds the weaker claim lands at 0 instead of disagree).
// Comparatives that, with no later "than", mean "than now" ("Taxes on the wealthy should be significantly higher").
const COMPARATIVES = ["more", "less", "fewer", "higher", "larger", "greater", "bigger", "smaller", "stronger", "weaker",
  "tighter", "looser", "stricter", "tougher", "harsher", "wider", "narrower", "broader"];
const WORDING = {
  errors: ["can", "may", "rather", "so", "because", "as well as", "not only", "and", "or",
    "sometimes", "at times", "occasionally", "in some cases", "tend to", "tends to", "never", "always", "whatever",
    "main", "mainly", "essentially", "exclusively"],
  warnings: ["like", "by", "through", "not", "if", "unless", "when", "whenever", "while", "until", "provided", "as long as", "instead", "my country", "some",
    "cut", "cuts", "reduce", "reduced", "raise", "raised", "increase", "increased", "expand", "expanded", "lower", "lowered"],
};
// Why each mark matters, printed by statements-check.js and in review briefs (Brandon, 2026-11-11).
const WORDING_REASONS = {
  can: "a permission or ability is almost always trivially true; state the position",
  may: "a permission is almost always trivially true; state the position",
  rather: "\"A rather than B\" asks two things: a disagree could reject A or prefer a third option",
  so: "a reason joined to the claim: a disagree could reject the claim or the reason",
  because: "a reason joined to the claim: a disagree could reject the claim or the reason",
  "as well as": "joins a second claim",
  "not only": "joins a second claim",
  and: "joins a second claim, or a list where one general word would do",
  ";": "joins a second claim",
  or: "an audit can't answer it: agreeing needs evidence for one option, disagreeing needs evidence against every option; use one general word",
  like: "a comparison or example that adds a claim of its own",
  by: "may tie a means to the position (\"by requiring\"); a passive \"by\" (\"chosen by voters\") is fine",
  through: "may tie a means to the position (\"through lobbying\")",
  not: "a negative statement is harder to answer than its positive form",
  if: "a condition: a disagree could reject the claim or the condition",
  unless: "a condition: a disagree could reject the claim or the condition",
  when: "a condition: a disagree could reject the claim or the condition",
  whenever: "a condition: a disagree could reject the claim or the condition",
  while: "a condition or a second claim",
  until: "a condition on time: a disagree could reject the claim or the condition",
  provided: "a condition: a disagree could reject the claim or the condition",
  "as long as": "a condition: a disagree could reject the claim or the condition",
  "my country": "fine with \"should\" (a stance anyone can take about their own country); a claim of fact about it depends on which country the reader lives in",
  instead: "\"A instead of B\" asks two things, as \"rather than\" does: a disagree could reject A or prefer a third option",
  ...Object.fromEntries(["cut", "cuts", "reduce", "reduced", "raise", "raised", "increase", "increased", "expand", "expanded", "lower", "lowered"]
    .map((w) => [w, "a change from today's level, which differs by country and era; state the level (a literal use is fine)"])),
  ...Object.fromEntries(COMPARATIVES.map((w) => [w, "with no \"than\" it means \"than now\", which differs by country and era; state the level"])),
  ...Object.fromEntries(["sometimes", "at times", "occasionally", "in some cases"]
    .map((w) => [w, "a hedge: almost anyone agrees, and disagreeing means \"never\", which audits misread as preferring something else (revolution-justified, humanitarian-intervention, 2026-11-12); state the general claim"])),
  never: "an absolute: someone who thinks it's rare answers as if agreeing (Sonnet on revolution-justified and political-violence-never, 2026-11-19), and disagreeing means only \"at least once\"; state the general claim",
  always: "an absolute: someone who holds it with exceptions answers as if agreeing (Sonnet on initiating-force-wrong, 2026-11-19), and disagreeing means only \"not in every case\"; state the general claim",
  whatever: "an absolute (\"whatever the reason\"): someone who holds the claim with exceptions answers 0 or agree (Sonnet on non-intervention and disparate-impact-discrimination, 2026-11-19); state the general claim",
  ...Object.fromEntries(["tend to", "tends to"]
    .map((w) => [w, "a hedge: nearly anyone grants a tendency, so agreeing says little; state the claim itself"])),
  ...Object.fromEntries(["main", "mainly", "essentially", "exclusively", "cannot … without"]
    .map((w) => [w, "a strong claim: someone who holds the weaker one (\"a major cause\", \"helps\") answers 0 rather than disagree (Haiku on class-struggle-history and state-class-instrument, 2026-11-27); state the claim without ranking or requiring"])),
  some: "may be a hedge that makes agreeing trivial (\"some X are bad\"); fine where \"some\" is the claim (\"some moral truths hold across all cultures\": disagreeing says none do)",
  "second sentence": "a second sentence usually adds a second claim",
};
const wordingReason = (w) => WORDING_REASONS[w.toLowerCase()] || "";
const wordingRe = (words) => new RegExp(`\\b(${words.join("|")})\\b`, "gi");
function wordingMarks(text) {
  const find = (words, t = text) => [...new Set((t.match(wordingRe(words)) || []).map((w) => w.toLowerCase()))];
  // "even when"/"even if" stress the claim rather than adding a condition, so they aren't marked; "provided" is
  // marked only as a condition ("provided that", or opening a clause), not as a verb ("provided by") (Brandon, 2026-11-09).
  const t = text.replace(/\beven (when|if)\b/gi, "").replace(/\bprovided\b(?! that\b)/gi, (w, at, s) => /(^|[,;:]\s*)$/.test(s.slice(0, at)) ? w : "");
  // "more"/"less"/"fewer" and other comparatives with no "than" after them usually mean "than now", a change from
  // today's level ("should have more power"); with a "than" they are a comparison ("more on rehabilitation than on
  // punishment") and aren't marked (Brandon, 2026-11-11).
  const relative = [...t.matchAll(new RegExp(`\\b(${COMPARATIVES.join("|")})\\b`, "gi"))].filter((m) => !/\bthan\b/i.test(t.slice(m.index))).map((m) => m[1].toLowerCase());
  // A semicolon joins a second claim, as "and" does: an error (Brandon, 2026-11-11). A second sentence usually does too: a warning.
  const semicolon = /;/.test(text) ? [";"] : [];
  // "cannot … without" makes the claim a necessary condition, a strong claim like "main" (Brandon, 2026-11-27).
  const cannotWithout = /\b(cannot|can't|can not)\b.*\bwithout\b/i.test(text) ? ["cannot … without"] : [];
  const sentences = /[.!?]\s+\S/.test(text.trim()) ? ["second sentence"] : [];
  return { errors: [...find(WORDING.errors), ...semicolon, ...cannotWithout], warnings: [...new Set([...find(WORDING.warnings, t), ...relative, ...sentences])] };
}

// How much of a statement an agree or disagree sentence only repeats: the share of content words the two have in
// common (Jaccard over words with stopwords and negations removed, so "should not be X" scores 1 against "should
// be X"). 1 is the statement's own words; a sentence that explains in other words scores low (Brandon, 2026-11-15:
// a quiz taker found "What does this mean?" only restated the statement).
const RESTATE_STOP = new Set(("a an the of to in on for and or by with as at from that which who whom is are was were be been being it its " +
  "their there this these those should would will can may must do does did not no never nor need any all every each own one").split(" "));
// A final -s is dropped (not -ss), so "does not tie" matches "ties" and "benefit" matches "benefits" (Brandon,
// 2026-11-20: sacred-nation's disagree was its agree with "does not" and passed at 0.82).
const restateStem = (w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w);
const restateWords = (t) => new Set((String(t || "").toLowerCase().replace(/\u2019/g, "'").match(/[a-z']+/g) || [])
  .map((w) => w.replace(/'s$/, "")).filter((w) => !RESTATE_STOP.has(w)).map(restateStem));
function restateSimilarity(a, b) {
  const A = restateWords(a), B = restateWords(b);
  const shared = [...A].filter((w) => B.has(w)).length;
  return shared / (new Set([...A, ...B]).size || 1);
}
// At or above these an explanation is reported as restating: an agree that rewords only a word or two, a disagree
// that is the statement with "not" added, and (mirror) a disagree that is the agree with "not" added, so the sheet
// explains the position once and repeats it (Brandon, 2026-11-15: both checks, no exceptions).
const RESTATE_LIMITS = { agree: 0.6, disagree: 0.9, mirror: 0.9 };
// Which explanations restate: "agree" and "disagree" against the statement, "mirror" the disagree against the agree.
function restatedParts(s) {
  const out = [];
  if (s.agree && restateSimilarity(s.text, s.agree) >= RESTATE_LIMITS.agree) out.push(["agree", restateSimilarity(s.text, s.agree)]);
  if (s.disagree && restateSimilarity(s.text, s.disagree) >= RESTATE_LIMITS.disagree) out.push(["disagree", restateSimilarity(s.text, s.disagree)]);
  if (s.agree && s.disagree && restateSimilarity(s.agree, s.disagree) >= RESTATE_LIMITS.mirror) out.push(["mirror", restateSimilarity(s.agree, s.disagree)]);
  return out;
}

// Active statements in the order the quiz asks them. The selector picks by how much an answer would narrow your
// place, which doesn't depend on the answers given, so one simulated respondent gives everyone's order (the
// selector keeps ordering past the quiz's done point). Anything it doesn't reach follows in bank order.
function quizOrder() {
  const pca = require(path.join(ROOT, "pca.js"));
  const data = require(path.join(ROOT, "data.js"));
  const model = pca.modelFromParts(data.IDEOLOGIES, data.MODEL, data.PLACEMENT);
  const Q = data.QUESTIONS.length, answers = Array(Q).fill(null), asked = new Set(), order = [];
  for (let k = 0; k < Q; k++) {
    const r = pca.nextQuestion(model, answers, asked);
    if (!r || r.q == null || asked.has(r.q)) break;
    asked.add(r.q); answers[r.q] = 0; order.push(data.QUESTIONS[r.q].id);
  }
  for (const q of data.QUESTIONS) if (!order.includes(q.id)) order.push(q.id);
  return order;
}

// Every audit's answer to one statement, with the subject's id and kind.
// An id from a name: accents dropped, and letters that don't decompose (ł, Đ, ø, ß...) spelled out first, so
// "Lech Wałęsa" is lech-walesa, not lech-waesa (Brandon, 2026-11-19).
const LETTERS = { ł: "l", Ł: "L", đ: "d", Đ: "D", ð: "d", Ð: "D", ø: "o", Ø: "O", ß: "ss", æ: "ae", Æ: "AE", œ: "oe", Œ: "OE", þ: "th", Þ: "TH", ħ: "h", Ħ: "H", ı: "i", ŀ: "l", Ŀ: "L" };
const slug = (s) => String(s).replace(/[łŁđĐðÐøØßæÆœŒþÞħĦıŀĿ]/g, (c) => LETTERS[c]).normalize("NFD").replace(/[\u0300-\u036f]/g, "")
  .toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "");

function answersTo(id) {
  const out = [];
  for (const [dir, kind] of [["profiles", "ideology"], ["people", "person"]]) {
    const d = path.join(ROOT, "audits", dir);
    for (const f of fs.readdirSync(d).filter((f) => f.endsWith(".json"))) {
      const a = readJson(path.join(d, f));
      const x = a.answers && a.answers[id];
      if (x && x.value !== null && x.value !== undefined) out.push({ who: `${dir}/${f.replace(/\.json$/, "")}`, kind, value: x.value, rationale: x.rationale || "" });
    }
  }
  return out;
}

// Ideology colors (audits/ideology-colors.json): never only neutral shades (grey, black, white); a neutral is fine next
// to a real color. Saturation is HSL saturation; below 0.15 reads as neutral. test.js checks the committed file,
// validate.js a lane's <id>.color.json before it is merged (2026-11-22: Taoism's black-and-white entry failed every build).
const saturation = (hex) => {
  const v = [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const mx = Math.max(...v), mn = Math.min(...v);
  return mx === mn ? 0 : (mx - mn) / (255 - Math.abs(mx + mn - 255));
};
const onlyNeutralColors = (entry) => entry.colors.length > 0 && !entry.colors.some((c) => saturation(c.hex) >= 0.15);
// An audit file's one format (Brandon, 2026-11-26): two-space JSON, with "answers" sorted by statement id and one
// answer per line, so git shows one statement's history with `git log -L '/"<id>":/,+1:<file>'` or
// `git log -G '"<id>":'`, and a diff lists exactly the answers that changed. Git is the answers' history.
function formatAudit(a) {
  const answers = a && a.answers;
  if (!answers || typeof answers !== "object" || Array.isArray(answers)) return JSON.stringify(a, null, 2) + "\n";
  const mark = "\u0000answers\u0000", keys = Object.keys(answers).sort();
  const body = keys.length ? `{\n${keys.map((k) => `    ${JSON.stringify(k)}: ${JSON.stringify(answers[k])}`).join(",\n")}\n  }` : "{}";
  return JSON.stringify({ ...a, answers: mark }, null, 2).replace(JSON.stringify(mark), () => body) + "\n";
}

// The first line of a lane's statements file. An empty list says why (reactionary, 2026-11-30: "0 statements, by theme."
// read as a broken file).
const statementsHeader = (n) => n ? `${n} statements, by theme.` : "No statements left: every statement has been searched for. Finish the audit as the task says.";
// The file names a session's name for a text was meant for, best kind of match only: the same letters and digits
// ("DTIC_ADA302943" for "... DTIC ADA302943 ...", a URL-encoded or accented name), a part of the name, a name longer than
// the library's 70-character cut, a name shortened with "..." in the middle, or most of its words ("mussolini-racism" for
// "mussolinis-racism", a title without its "Vol. I") with every number the same (2026-12-26: 80 lookups in tool-errors.tsv).
// The caller takes a single hit and offers several.
function looseNames(names, x) {
  let s = String(x).replace(/^.*\//, ""); try { s = decodeURIComponent(s); } catch {}
  const strip = (n) => n.replace(/\.(txt|html?|pdf)$/i, "").replace(/\.(html?|pdf)$/i, "").normalize("NFKD").replace(/\p{M}/gu, "").toLowerCase();
  const key = (n) => strip(n).replace(/[^\p{L}\p{N}]+/gu, "");
  const want = key(s), texts = names.filter((n) => /\.txt$/i.test(n)).map((n) => [n, key(n)]);
  if (want.length < 6) return [];
  const pick = (test) => texts.filter(([n, k]) => test(k, n)).map(([n]) => n);
  const pieces = s.split(/\.\.\.|…/).map(key).filter(Boolean);
  const inOrder = (k) => { let at = 0; for (const p of pieces) { const i = k.indexOf(p, at); if (i < 0) return false; at = i + p.length; } return true; };
  for (const test of [(k) => k === want, (k) => k.includes(want), (k) => k.length >= 30 && want.startsWith(k), (k) => pieces.length > 1 && want.length >= 8 && inOrder(k)]) { const hits = pick(test); if (hits.length) return hits; }
  const words = (n) => [...new Set(strip(n).split(/[^\p{L}\p{N}]+/u).filter((w) => (w.length >= 3 || /\d/.test(w)) && !/^(www|com|org|net|htm|html|txt|pdf|the|and)$/.test(w)))];
  const mine = words(s), numbers = mine.filter((w) => /\d/.test(w));
  if (mine.length < 3) return [];
  const scored = texts.map(([n, k]) => { const has = new Set(words(n)); return [n, numbers.every((w) => has.has(w)) ? mine.filter((w) => has.has(w) || (w.length >= 4 && k.includes(w))).length / mine.length : 0]; });
  const top = Math.max(0, ...scored.map(([, v]) => v));
  return top >= 0.75 ? scored.filter(([, v]) => v === top).map(([n]) => n) : [];
}

// JSON a session wrote with something after its end (a stray "}" or a note: set_color, chavismo, multilateralism) or with
// unquoted keys ({name: "white"}, jewish-state) is read as meant; what can't be read is refused with the text around the
// place, as a position alone says little (fat-acceptance-movement, saparmurat-niyazov, 2026-12-26: 18 refusals).
function looseJson(text) {
  const s = String(text).trim();
  let first; try { return JSON.parse(s); } catch (e) { first = e; }
  const whole = (t) => {
    let depth = 0, str = false;
    for (let i = 0; i < t.length; i++) {
      const c = t[i];
      if (str) { if (c === "\\") i++; else if (c === '"') str = false; continue; }
      if (c === '"') str = true; else if (c === "{" || c === "[") depth++; else if (c === "}" || c === "]") { if (--depth === 0) return [t.slice(0, i + 1), t.slice(i + 1)]; }
    }
    return [t, ""];
  };
  // Only brackets, quotes and white space, or words, may follow: another object or key there is content that would be lost.
  const [head, rest] = whole(s);
  if (/^[{[]/.test(s) && rest && !/[{:]/.test(rest)) try { return JSON.parse(head); } catch {}
  if (/^\{\s*[A-Za-z_]\w*\s*:/.test(s) || /[{,]\s*[A-Za-z_]\w*\s*:/.test(s)) {
    const quoted = s.split(/("(?:[^"\\]|\\.)*")/).map((p, i) => (i % 2 ? p : p.replace(/([{,]\s*)([A-Za-z_]\w*)(\s*:)/g, '$1"$2"$3'))).join("");
    for (const t of [quoted, whole(quoted)[0]]) if (t === quoted || !/[{:]/.test(whole(quoted)[1])) try { return JSON.parse(t); } catch {}
  }
  const at = /position (\d+)/.exec(first.message), i = at ? +at[1] : s.length;
  throw new Error(`${first.message}. Near: ${JSON.stringify(s.slice(Math.max(0, i - 60), i + 40)).slice(1, -1).replace(/\\"/g, '"')} (a quotation mark inside a text is written \\")`);
}

// A text's lines. One saved as very long lines (totalitarianism 2026-12-08: Arendt's copy gave one passage, its first
// match) has them cut into pieces of about 1,000 characters ending at a sentence, each a line of its own, so --lines
// reads the passage a hit is labelled with (totalitarianism 2026-12-17: every hit was "s1:1").
// read_text numbers a text the same way (james-callaghan, 2026-12-30: its lines were not the ones passages named).
function textLines(raw) {
  const lines = raw.split("\n");
  if (!lines.some((l) => l.length > 20000)) return lines;
  return lines.flatMap((l) => l.length <= 20000 ? [l] : (l.match(/[^]{1,1000}(?:[.!?]["'”’)]?\s+|$)|[^]{1,1000}/g) || []).map((x) => x.trim()).filter(Boolean).flatMap((x) => [x, ""]));
}

module.exports = { textLines, derived, fileStamp, looseNames, looseJson, decodeEntities, statementsHeader, cli, sameUrl, youtubeId, youtubeCaptions, archiveItem, WIKIPEDIA_HOSTS, isWikipediaUrl, aliasEntries, aliasNames, saturation, onlyNeutralColors, slug, restatedParts, answersTo, quizOrder, restateSimilarity, RESTATE_LIMITS, wikipediaOtherNames, wikipediaTranslations, cachedJson, articleTitle, articleHtml, articleText, fetchArticle, duplicateOf, articleKey, notable, personViews, notIdeasByTitle, WORDING, COMPARATIVES, WORDING_REASONS, wordingReason, wordingRe, wordingMarks, viewsPeriod, awaitingReaudit, linesKey, ROOT, PROFILES_DIR, readJson, writeAtomic, allStatements, activeStatements, isCandidate, TEXTS, retiredIds, retiredRe, unanswered, catalog, profilePath,
  PEOPLE_DIR, peopleCatalog, personPath, thumbPath, shippedImage, CONTROLS_DIR, controlsCatalog, controlPath, personUncertainty, ideologyUncertainty,
  RULES, formatAudit, statedPositions, ideologyProfile, judgeParts, judgeFrom, completeIdeologies };
