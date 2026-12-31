// Notability by Wikipedia, decided by data (Brandon, 2026-11-05). For every catalog entry, starts from
// the entry's own article link (catalog `wikipedia`, never its display name: title-cased and generic
// names misread) and records in audits/wikipedia-articles.json:
//   title          the article the link lands on (after a redirect), or null
//   redirect       the link itself now redirects; the redirect page's categories say what kind
//   nameRedirectsTo the article the entry's name redirects to, when the name is a redirect
//   disambiguation the article is a disambiguation page
//   notable        has an article of its own: the link is the article, or a redirect that Wikipedia
//                  files as another name for it (alternative name, spelling, capitalisation,
//                  abbreviation, other language...). A missing page, a disambiguation page, or a
//                  redirect to a section, subtopic or related topic is not.
// An entry stands on its article's own title: a redirect is only ever another name in the article's otherNames
// (Brandon, 2026-11-20: "redirects should only exist as aliases"), so test.js fails on an entry whose link or name
// is a redirect.
// scripts/lib.js reads the file: non-notable entries are never queued, built or audited, and
// duplicates are decided on the resolved titles. Run after the catalog changes:
//   node scripts/resolve-articles.js
// Answers are cached, so a redirect made or retargeted on Wikipedia since then shows only once the cached redirect
// list of the article it points to is fetched again (then run a full build: audits/lines.json depends on the file):
//   node scripts/resolve-articles.js --refresh "Seven Mountain Mandate" "Defensive democracy"
"use strict";
const fs = require("fs");
const path = require("path");
const lib = require("./lib");

const OUT = path.join(lib.ROOT, "audits", "wikipedia-articles.json");
// A sidebar or navbox in the lead (a series box: "Part of a series on Nazism") lists other topics, their names tagged
// with a language too: none is the article's own name (nazi-eugenics, 2026-12-05: Sturmabteilung, Kristallnacht and
// Mein Kampf were given as its German names). Each such table or div is cut, nested ones with it. So is a picture with
// its caption (italian-fascism-and-racism, 2026-12-30: the newspaper on the picture, "Corriere della Sera", was given
// as a name, so any source naming the paper would have been tied).
function leadWithoutSidebars(lead) {
  const open = /<(?:(figure)\b[^>]*>|(table|div)\b[^>]*\bclass="[^"]*\b(?:sidebar|navbox|vertical-navbox|infobox-caption|thumbcaption)\b[^"]*"[^>]*>)/gi;
  let out = "", at = 0, m;
  while ((m = open.exec(lead))) {
    if (m.index < at) continue;
    const tag = (m[1] || m[2]).toLowerCase(), re = new RegExp(`<(/?)${tag}\\b[^>]*>`, "gi");
    re.lastIndex = m.index; let depth = 0, end = lead.length, t;
    while ((t = re.exec(lead))) { depth += t[1] ? -1 : 1; if (!depth) { end = re.lastIndex; break; } }
    out += lead.slice(at, m.index); at = end; open.lastIndex = end;
  }
  return out + lead.slice(at);
}
// Cached; lib.cachedJson waits out a 429 itself.
const apiUrl = (params) => `https://en.wikipedia.org/w/api.php?${new URLSearchParams({ format: "json", formatversion: "2", ...params })}`;
const REFRESH = process.argv.includes("--refresh") ? process.argv.slice(process.argv.indexOf("--refresh") + 1) : [];
const get = (params) => {
  if (params.prop === "redirects" && params.titles.split("|").some((t) => REFRESH.includes(t))) {
    const f = require("./fetch").cacheFile(apiUrl(params));
    if (fs.existsSync(f)) fs.unlinkSync(f);
  }
  return lib.cachedJson(apiUrl(params));
};
// Redirect categories that make a redirect another name for its target.
const SAME = /Redirects from (alternative|other|alternate|modification|short|long|plural|ambiguous term|abbreviation|acronym|initialism|alternative spelling|alternative name|alternative language|non-English|other language|other capitalisation|miscapitalisation|American|British|incorrect hyphenation|hyphenation|diacritic|ASCII|title without diacritics|unnecessary disambiguation|synonym)/i;
const OTHER = /Redirects (from subtopic|to related topic|to section|to anchor|to list|from member|from related word|with possibilities|from former name|from historic name)/i;
// A related word is another name for the article's subject all the same (Brandon, 2026-11-21: "Narodism" for the
// Narodniks, "Saffron fascism" for Hindutva), so it counts among otherNames; it still doesn't make a catalog entry notable.
const NOT_A_NAME = /Redirects (from subtopic|to related topic|to section|to anchor|to list|from member|with possibilities|from former name|from historic name)/i;

const linkTitle = (url) => decodeURIComponent(String(url || "").replace(/^https?:\/\/en\.wikipedia\.org\/wiki\//, "")).replace(/_/g, " ");

// Resolves titles in batches of 50: title -> { from, title, redirect, fragment, disambiguation, missing }.
async function resolve(titles) {
  const info = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    const r = await get({ action: "query", titles: batch.join("|"), redirects: "1", prop: "pageprops", ppprop: "disambiguation" });
    const norm = new Map((r.query.normalized || []).map((x) => [x.from, x.to]));
    const redir = new Map((r.query.redirects || []).map((x) => [x.from, x]));
    const pages = new Map((r.query.pages || []).map((p) => [p.title, p]));
    for (const n of batch) {
      const t0 = norm.get(n) || n, rd = redir.get(t0), target = rd ? rd.to : t0, p = pages.get(target) || {};
      info.set(n, { from: t0, title: p.missing || p.invalid ? null : target, redirect: !!rd, fragment: rd && rd.tofragment || null,
        disambiguation: !!(p.pageprops && "disambiguation" in p.pageprops), missing: !!p.missing || p.invalid === true });
    }
  }
  return info;
}

async function main() {
  const entries = lib.catalog();
  const links = await resolve([...new Set(entries.map((e) => linkTitle(e.wikipedia)).filter(Boolean))]);
  const names = await resolve([...new Set(entries.map((e) => e.name))]);
  const info = new Map(); // id -> resolved info
  for (const e of entries) info.set(e.id, links.get(linkTitle(e.wikipedia)) || { title: null, missing: true });
  // Categories of the redirect pages themselves (what kind of redirect each is).
  const redirects = [...new Set([...info.values()].filter((x) => x.redirect).map((x) => x.from))];
  const cats = new Map();
  for (let i = 0; i < redirects.length; i += 50) {
    const batch = redirects.slice(i, i + 50);
    let cont = {};
    do {
      const r = await get({ action: "query", titles: batch.join("|"), prop: "categories", cllimit: "max", ...cont });
      for (const p of r.query.pages || []) cats.set(p.title, [...(cats.get(p.title) || []), ...(p.categories || []).map((c) => c.title.replace(/^Category:/, ""))]);
      cont = r.continue || {};
    } while (cont.clcontinue);
  }
  const out = {};
  for (const e of entries) {
    const x = info.get(e.id) || {};
    const c = x.redirect ? cats.get(x.from) || [] : [];
    let notable = true, reason = "own article";
    if (x.missing || !x.title) { notable = false; reason = "no Wikipedia page"; }
    else if (x.disambiguation) { notable = false; reason = "disambiguation page"; }
    else if (x.redirect) {
      if (x.fragment) { notable = false; reason = `redirect to a section (${x.title}#${x.fragment})`; }
      else if (c.some((k) => OTHER.test(k))) { notable = false; reason = `redirect to a related topic (${x.title}; ${c.find((k) => OTHER.test(k))})`; }
      else if (c.some((k) => SAME.test(k))) { reason = `another name for ${x.title}`; }
      else { reason = `redirect to ${x.title} (uncategorised: counted as another name)`; }
    }
    const nm = names.get(e.name);
    out[e.id] = { name: e.name, title: x.title || null, redirect: !!x.redirect, ...(nm && nm.redirect ? { nameRedirectsTo: nm.title } : {}), disambiguation: !!x.disambiguation, notable, reason, ...(c.length ? { redirectCategories: c } : {}) };
  }
  // Other names (Brandon, 2026-11-06): every redirect to a notable entry's article that Wikipedia files as another
  // name for it (alternative name, adjective, short or long form, spelling...; not a redirect to a section). A redirect
  // has one target, so these connect one to one; coatrack-check.js counts them as aliases.
  const titles = [...new Set(Object.values(out).filter((x) => x.notable && x.title).map((x) => x.title))];
  const redirectsTo = new Map(); // article title -> redirect titles (no section fragment)
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    let cont = {};
    do {
      const r = await get({ action: "query", titles: batch.join("|"), prop: "redirects", rdprop: "title|fragment", rdnamespace: "0", rdlimit: "max", ...cont });
      for (const p of r.query.pages || []) for (const rd of p.redirects || []) if (!rd.fragment) {
        if (!redirectsTo.has(p.title)) redirectsTo.set(p.title, []);
        redirectsTo.get(p.title).push(rd.title);
      }
      cont = r.continue || {};
    } while (cont.rdcontinue);
  }
  const allRedirects = [...new Set([...redirectsTo.values()].flat())];
  const rcats = new Map();
  for (let i = 0; i < allRedirects.length; i += 50) {
    const batch = allRedirects.slice(i, i + 50);
    let cont = {};
    do {
      const r = await get({ action: "query", titles: batch.join("|"), prop: "categories", cllimit: "max", ...cont });
      for (const p of r.query.pages || []) rcats.set(p.title, [...(rcats.get(p.title) || []), ...(p.categories || []).map((c) => c.title.replace(/^Category:/, ""))]);
      cont = r.continue || {};
    } while (cont.clcontinue);
  }
  // Every redirect to the article is another name for it unless Wikipedia files it as a section, subtopic, related
  // topic or former name (Brandon, 2026-11-20: "redirects should only exist as aliases in another ideology"; most
  // redirects carry no category at all, "No-party democracy" among them).
  // Names are one to many (Brandon, 2026-11-20): a redirect that reads as another entry's own name ("Anti-nazism" ->
  // Anti-fascism, while Anti-Nazism has its own article; Wikipedia titles differ by case, the site's names don't) is
  // that entry's name, never this one's. Only an entry named after its own article counts: an entry named after a
  // redirect (which test.js fails) doesn't take the name from the article the redirect lands on.
  const fold = (t) => String(t).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
  const entryNames = new Set(entries.filter((e) => !(names.get(e.name) || {}).redirect).map((e) => fold(e.name)));
  for (const x of Object.values(out)) {
    if (!x.notable || !x.title) continue;
    const names = (redirectsTo.get(x.title) || []).filter((t) => !(rcats.get(t) || []).some((k) => NOT_A_NAME.test(k))
      && (fold(t) === fold(x.name) || !entryNames.has(fold(t.replace(/\s*\([^)]*\)\s*$/, "")))));
    if (names.length) x.otherNames = names;
  }
  // Names in other languages (Brandon, 2026-11-29: TRANSLATION aliases out of the audit, as REDIRECT ones went on
  // 11-27): the titles of the article's language links, and the names its lead (the infobox included) tags with a
  // language, romanizations among them (lang="zh-Latn"), read from the cached page when there is one. Like otherNames,
  // coatrack-check.js counts them as aliases and the lane's first message gives them; one that reads as another entry's
  // name is that entry's.
  const langLinks = new Map();
  for (let i = 0; i < titles.length; i += 50) {
    const batch = titles.slice(i, i + 50);
    let cont = {};
    do {
      const r = await get({ action: "query", titles: batch.join("|"), prop: "langlinks", lllimit: "max", ...cont });
      for (const p of r.query.pages || []) for (const l of p.langlinks || []) {
        if (!langLinks.has(p.title)) langLinks.set(p.title, []);
        langLinks.get(p.title).push(l.title);
      }
      cont = r.continue || {};
    } while (cont.llcontinue);
  }
  for (const [id, x] of Object.entries(out)) {
    if (!x.notable || !x.title) continue;
    const html = lib.articleHtml({ id }), lead = html ? leadWithoutSidebars(html.split(/<h2|<div class="mw-heading mw-heading2/)[0]) : "";
    const tagged = [...lead.matchAll(/<(i|span|b|bdi)\b[^>]*\blang="([^"]+)"[^>]*>([\s\S]*?)<\/\1>/g)]
      .filter((m) => !/fonipa/.test(m[2]) && !/^en\b/.test(m[2])).map((m) => require("./wiki").htmlToText(m[3]).replace(/\s+/g, " ").trim());
    const english = new Set([x.title, x.name, ...(x.otherNames || [])].map(fold)), seen = new Set();
    // A footnote mark is no part of a name ("[1]", a "[" the tag cut off); a language link to a section ("#") is no
    // name for the article, nor is one without a letter. Nor is the "or" joining two tagged names (taiwan-independence-
    // movement, 2026-11-30: "臺灣獨立運動 or" folded to "or", which tied the DPP platform 29 times).
    const names = [...(langLinks.get(x.title) || []), ...tagged].map((n) => n.replace(/\s*\[[^\]]*\]?\s*$/, "").replace(/^(?:or|and)\s+|\s+(?:or|and)$/gi, "").trim()).filter((n) => {
      const k = fold(n);
      if (!n || /#/.test(n) || !/\p{L}/u.test(n) || seen.has(n) || english.has(k) || (k && entryNames.has(k))) return false;
      seen.add(n); return true;
    });
    if (names.length) x.translations = names;
  }
  fs.writeFileSync(OUT, JSON.stringify({ note: "Generated by scripts/resolve-articles.js from the English Wikipedia API: the article each catalog entry's name lands on and whether it is the entry's own (notability), the redirects to it that Wikipedia doesn't file as another topic (otherNames), and its names in other languages (translations): aliases in coatrack-check.js. Read by scripts/lib.js.", fetched: new Date().toISOString().slice(0, 10), entries: out }, null, 1) + "\n");
  const n = Object.values(out);
  console.log(`${n.length} entries: ${n.filter((x) => x.notable).length} notable, ${n.filter((x) => !x.notable).length} not.`);
  for (const [id, x] of Object.entries(out)) if (!x.notable) console.log(`  ${id}: ${x.reason}`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
