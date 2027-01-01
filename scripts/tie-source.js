#!/usr/bin/env node
// For auditors: look for a way to tie a source to the subject before dropping it (validate.js's "isn't tied to the
// ideology" error). Brandon, 2026-11-23: drop-source.js runs this first, so a source isn't dropped while a tie is there
// to be found.
//   node scripts/tie-source.js <id> <source id> [--people] [--dir <folder>]
// Searches, by every name of the subject (its name, its aliases, Wikipedia's other names for it, in English and other
// languages, and an eponymous key
// figure's surname, each in its word forms: "Trotskyism|Trotskyist|Trotskyite|Bolshevik-Leninism|Trotsky ..."):
//   1. the source's own saved copy: where it names the subject (naming it ties it; a name not yet listed may be an alias);
//   2. every page saved for this audit (scratchpad/sources/<id>/) and the local text corpora (maintainer reference
//      books, Marxists Internet Archive, Gutenberg): passages that name the source (its title or author) near a name
//      of the subject. Such a passage, cited as a source, can tie the text by title ("keyWorks");
//   3. the defining sources: how often they name the source by title, in any of its forms (each part of the title,
//      with or without "the", and a document's year forms: "Constitution of Year I (1793)" is also "Constitution of
//      1793" and "1793 Constitution"). A mention, quoted, ties it by title ("keyWorks", with "work": the source id); a
//      defining source is about the ideology already, so it needn't name the ideology near the title.
// It lists what it finds, with quotes; whether a passage really ties the text is the auditor's call. It never suggests
// making the author a key figure: key figures come from the defining sources at the start, not from a text that needs
// a tie (Brandon, 2026-11-25).
"use strict";
const fs = require("fs");
const path = require("path");
const cp = require("child_process");
const os = require("os");
const lib = require("./lib");
const ct = require("./coatrack-check");

const CORPORA = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora");
const CORPUS_DIRS = ["reference/text", "marxists/text", "gutenberg/raw/books"].map((d) => path.join(CORPORA, d)).filter((d) => fs.existsSync(d));
const NEAR = 400, MAX_PER_PLACE = 8;

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
// Names come without accents and apostrophes, and the text has them: each letter matches its accented forms, and an
// apostrophe may part two words (union-of-the-far-right, 2026-12-31: "Union de l’extrême droite" was "never named").
const ACCENTED = new Map();
for (const [from, to] of [[0xC0, 0x24F], [0x400, 0x4FF], [0x1E00, 0x1EFF]]) for (let c = from; c <= to; c++) {
  const ch = String.fromCodePoint(c).toLowerCase(), base = ch.normalize("NFD")[0];
  if (base !== ch) ACCENTED.set(base, new Set([...(ACCENTED.get(base) || []), ch]));
}
const letters = (w) => [...w].map((c) => (ACCENTED.has(c) ? `[${c}${[...ACCENTED.get(c)].join("")}]` : esc(c))).join("");
// A name as a pattern on raw text: whole words, any spacing or hyphen between its words, in its word forms.
const pattern = (names) => {
  const alts = [...new Set(names.flatMap((n) => ct.forms(n).map((f) => f.trim())))].filter(Boolean)
    .sort((x, y) => y.length - x.length).map((f) => f.split(/\s+/).map(letters).join("[\\s\\-‐-―'’]+"));
  return alts.length ? new RegExp(`(?<![\\p{L}\\p{N}])(?:${alts.join("|")})(?![\\p{L}\\p{N}])`, "giu") : null;
};
const snippet = (t, i, j) => t.slice(Math.max(0, i - 160), Math.min(t.length, j + 160)).replace(/\s+/g, " ").trim();

function subjectNames(id, a) {
  const plain = (n) => ct.norm(n).trim();
  const names = [a.name, ct.plainName(a.name), ...lib.aliasNames(a.aliases)];
  for (const raw of lib.wikipediaOtherNames ? lib.wikipediaOtherNames(id) : []) names.push(ct.plainName(raw));
  names.push(...ct.countedTranslations(id)); // its names in other languages (Brandon, 2026-11-29)
  const eponyms = (Array.isArray(a.keyFigures) ? a.keyFigures : []).filter((x) => x && x.last && ct.isEponym(x, a.name)).map((x) => plain(x.last));
  return { names: [...new Set([...names, ...eponyms].filter((n) => n && plain(n)).map(plain))], eponyms };
}

function findTies(id, sid, { people = false, dir = null } = {}) {
  const file = dir ? path.resolve(dir, `${id}.json`) : (people ? lib.personPath : lib.profilePath)(id);
  const a = JSON.parse(fs.readFileSync(file, "utf8"));
  const src = (a.sources || []).find((s) => s.id === sid);
  if (!src) throw new Error(`${id} has no source ${sid}: give the id of one of its sources (${(a.sources || []).map((s) => s.id).join(", ") || "none yet"}); a saved file becomes one by adding it to the sources first`);
  // An eponym's surname counts in the source's own copy, as in the coatrack check; elsewhere it mostly names the person
  // (every page of the Trotsky Internet Archive says "Leon Trotsky"), so passages need a name of the ideology itself.
  const { names, eponyms } = subjectNames(id, a), selfRe = pattern(names);
  const subjectRe = pattern(names.filter((n) => !eponyms.includes(n)));
  // The source's names: title heads and author, written out (initials only in this audit's own pages: in a whole
  // corpus "ISO" is mostly something else).
  const srcNames = ct.sourceNames(src).map((n) => n.trim());
  const longNames = srcNames.filter((n) => n.includes(" "));
  const out = { names, srcNames, self: [], passages: [] };

  // 1. The source's own copy.
  const libDir = path.join(lib.ROOT, "scratchpad", "sources", id);
  let index = [];
  try { const j = JSON.parse(fs.readFileSync(path.join(libDir, "index.json"), "utf8")); index = Array.isArray(j) ? j : j.files || []; } catch {}
  const sameUrl = lib.sameUrl;
  const read = (f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } };
  for (const it of index.filter((it) => it && it.file && sameUrl(it.url, src.url))) {
    const t = read(path.join(libDir, it.file));
    for (const m of t.matchAll(selfRe)) out.self.push({ where: path.join("scratchpad/sources", id, it.file), name: m[0], quote: snippet(t, m.index, m.index + m[0].length) });
  }

  // A downloaded book or library text isn't in the subject's own folder: read where the other checks read it
  // (criticism-of-democracy's Spitz, 2026-12-23: "never names the subject", 21 times in its text).
  if (!index.some((it) => it && it.file && sameUrl(it.url, src.url))) {
    const t = ct.sourceText(id, src.url) || "";
    for (const m of t.matchAll(selfRe)) out.self.push({ where: "its saved copy", name: m[0], quote: snippet(t, m.index, m.index + m[0].length) });
  }

  // 2. Passages naming the source near a name of the subject.
  const nearHits = (t, srcRe) => {
    const hits = [];
    for (const m of t.matchAll(srcRe)) {
      const lo = Math.max(0, m.index - NEAR), hi = Math.min(t.length, m.index + m[0].length + NEAR);
      if (!subjectRe) break;
      subjectRe.lastIndex = 0;
      const window = t.slice(lo, hi), s = subjectRe.exec(window);
      if (s) hits.push({ quote: snippet(t, Math.min(m.index, lo + s.index), Math.max(m.index + m[0].length, lo + s.index + s[0].length)), source: m[0], subject: s[0] });
      if (hits.length >= 2) break;
    }
    return hits;
  };
  const ownRe = pattern(srcNames), longRe = pattern(longNames);
  for (const it of index.filter((it) => it && it.file && !sameUrl(it.url, src.url))) {
    const t = read(path.join(libDir, it.file));
    for (const h of ownRe ? nearHits(t, ownRe) : []) out.passages.push({ where: path.join("scratchpad/sources", id, it.file), url: it.url, ...h });
  }
  if (longRe && CORPUS_DIRS.length) {
    // grep finds the files that name the source at all; the window check runs only on those.
    const files = new Set();
    for (const n of longNames) {
      const r = cp.spawnSync("grep", ["-rliF", "--include=*.txt", n, ...CORPUS_DIRS], { encoding: "utf8", maxBuffer: 1 << 26 });
      for (const f of (r.stdout || "").split("\n").filter(Boolean).slice(0, 3000)) files.add(f);
    }
    let found = 0;
    for (const f of files) {
      const hits = nearHits(read(f), longRe);
      for (const h of hits) out.passages.push({ where: path.relative(os.homedir(), f).replace(/^/, "~/"), ...h });
      if ((found += hits.length) >= 40) break;
    }
  }

  // 3. The source's title, in its forms, in the defining sources.
  const defining = (a.sources || []).filter((s) => ct.DEFINING.includes(s.kind) && !ct.isWikipedia(s))
    .map((s) => ({ id: s.id, text: ct.sourceText(id, s.url) })).filter((s) => s.text);
  out.titles = titleForms(src.title).map((form) => {
    const k = ` ${form} `, per = defining.map((s) => [s.id, s.text.split(k).length - 1]).filter(([, n]) => n);
    const first = defining.find((s) => s.text.includes(k));
    const i = first ? first.text.indexOf(k) : -1;
    return { form, total: per.reduce((x, [, n]) => x + n, 0), per, quote: first ? `${first.id}: ...${first.text.slice(Math.max(0, i - 120), i + k.length + 120).trim()}...` : null };
  }).filter((t) => t.total);
  out.definingChecked = defining.map((s) => s.id);
  return out;
}

// The forms a defining source may name a text by (normalized, two words or more): each part of its title split at
// commas, colons, dashes and brackets, without a leading "the", and a document's year forms ("Constitution of 1793",
// "1793 Constitution") from a year anywhere in the title.
const DOC = /\b(constitution|declaration|manifesto|programme|program|platform|charter|law|act|decree|bill of rights|address|testament|statute|statutes|resolution|resolutions|theses|treaty|proclamation|appeal|letter|speech)\b/g;
function titleForms(title) {
  const raw = String(title || "");
  const parts = [raw, ...raw.split(/[,:;()\u2013\u2014\[\]]| - /)].map((x) => ct.norm(x).trim()).filter(Boolean);
  const forms = new Set();
  for (const p of parts) { forms.add(p); forms.add(p.replace(/^(the|a|an) /, "")); }
  const years = raw.match(/\b1[0-9]{3}\b|\b20[0-9]{2}\b/g) || [];
  const docs = new Set((ct.norm(raw).match(DOC) || []));
  for (const y of years) for (const d of docs) { forms.add(`${d} of ${y}`); forms.add(`${y} ${d}`); }
  return [...forms].filter((f) => f.split(" ").length >= 2);
}

// What a run found that could tie the source, for drop-source.js: its own copy naming the subject, a passage, or a
// title the defining sources name.
const candidates = (r) => r.self.length + r.passages.length + r.titles.filter((t) => t.total >= 1).length;

function report(r, sid) {
  const lines = [`Names searched for the subject: ${r.names.join(" | ")}`, `Names of ${sid}: ${r.srcNames.join(" | ")}`];
  lines.push(r.self.length ? `\n${sid}'s own copy names the subject ${r.self.length} time(s) (that ties it; a name not yet in "aliases" may belong there, with its reason and quote):`
    : `\n${sid}'s own copy never names the subject.`);
  for (const h of r.self.slice(0, MAX_PER_PLACE)) lines.push(`  "${h.name}" (${h.where}): ...${h.quote}...`);
  const own = r.passages.filter((p) => p.where.startsWith("scratchpad/")), corp = r.passages.filter((p) => !p.where.startsWith("scratchpad/"));
  lines.push(own.length ? `\nPages saved for this audit that name ${sid} near the subject (cite one as a defining source and add the tie with its quote, as audits/PROMPT_IDEAS.md says):` : `\nNo page saved for this audit names ${sid} near the subject.`);
  for (const p of own.slice(0, MAX_PER_PLACE)) lines.push(`  ${p.where} (${p.url}): ...${p.quote}...`);
  lines.push(corp.length ? `\nLocal corpora passages that name ${sid} near the subject (read the passage: a tie only if it is about this text):` : `\nNo local corpus passage names ${sid} near the subject.`);
  for (const p of corp.slice(0, MAX_PER_PLACE)) lines.push(`  ${p.where}: ...${p.quote}...`);
  if (!r.definingChecked.length) lines.push(`\nNo defining source has a saved copy, so titles couldn't be counted there.`);
  else if (!r.titles.length) lines.push(`\nThe defining sources (${r.definingChecked.join(", ")}) never name ${sid} by any form of its title.`);
  else {
    lines.push(`\nThe defining sources name ${sid} by title (two mentions tie it: list that form in "keyWorks" with "work": "${sid}" and a quote naming it from each, in "evidence"):`);
    for (const t of r.titles.sort((x, y) => y.total - x.total).slice(0, MAX_PER_PLACE)) lines.push(`  "${t.form}": ${t.total} (${t.per.map(([i, n]) => `${i} ${n}`).join(", ")}) ${t.quote}`);
  }
  return lines.join("\n");
}

module.exports = { findTies, candidates, report };

const HELP = `- \`node scripts/tie-source.js <id> <source id> [--dir <folder>] [--people]\` looks for a way to tie a source to the
  subject (validate.js's "isn't tied to the subject" error): where its saved copy names the subject, passages in the
  saved pages and local corpora that name it near a name of the subject, and how often the defining sources name it by
  title. It lists what it finds, with quotes; whether one really ties the source is yours to judge. \`--dir\` reads the
  audit from that folder (a lane's drafts: \`--dir scratchpad/lane-out/<lane>\`), \`--people\` a person's audit.\n`;

if (require.main === module) {
  const args = lib.cli(HELP, ["--dir", "--people"]);
  const opt = (k) => { const i = args.indexOf(k); return i > -1 ? args.splice(i, 2)[1] : null; };
  const dir = opt("--dir"), people = args.includes("--people");
  const [id, sid] = args.filter((x) => x !== "--people");
  if (!id || !sid) { process.stderr.write(HELP); process.exit(1); }
  try { console.log(report(findTies(id, sid, { people, dir }), sid)); }
  catch (e) { console.error(e.message); process.exit(1); }
}
