// Who speaks in a quote from a primary text, for ideology audits (Brandon, 2026-12-17: Zionism's answers on monarchy and
// democracy rested on Herzl's "I am a staunch supporter of monarchial institutions", and its 0 on removing other ethnic
// groups on Jabotinsky's own oath; the coatrack check passes a text as a whole, so it never saw the passage).
// The quote's full sentence is read from the saved copy, so a clipped quote can't hide its speaker. It is flagged when
// it speaks as "I", or, outside key works (a manifesto's "we" is the subject's), as "me" or "we". Not "my" and "our": they
// mark no opinion (the Ottoman Rescript's "my Empire", "our conduct").
// Not flagged: a key figure's own texts, defining sources, a sentence that names the subject itself, and a text or
// sentence that can't be found (a corpus record). People's audits aren't checked: their own words are the evidence.
// A flag is a question for the session, never a verdict. set-answers.js and set-verdicts.js take the answer when
// it also quotes a passage that shows the position is the subject's (backs() below), and otherwise refuse that answer.
"use strict";
const lib = require("./lib");
const cc = require("./coatrack-check");
const PRIMARY = ["primary", "program"];
const END = /[.!?]["'”’)\]]*\s+$/, ABBREV = /(?:\b(?:Dr|Mr|Mrs|Ms|St|Prof|Rev|Hon|Gen|Col|No|vol|pp?|cf|vs|etc|viz|[A-Z])|\b[ei]\.[ge])\.\s+$/;
const MAX = 600;
// "I" as a numeral: "Part I", "Charles I", "I." and "I)" as list marks.
const NUMERAL = /\b(?:Part|Chapter|Article|Title|Section|Book|Act|War|Vol(?:ume)?\.?|Act|No\.?|Charles|William|Wilhelm|Francis|Franz|Nicholas|Napoleon|Leo|Elizabeth|James|Alexander|Frederick|Pius|Paul|Peter) I\b/g;
const I = /(?<![\p{L}\p{N}.&-])I(?![\p{L}\p{N}.)&-])/u, ME = /(?<![\p{L}-])me(?![\p{L}-])/u;
const WE = /(?<![\p{L}-])we(?![\p{L}-])/iu;
const ENGLISH = /\b(?:the|of|and|that|is|to|an|are|have|has|with|for|not|was|shall|will)\b/i;

// The sentence of the raw text `t` that holds the quote, or null. A blank line ends a sentence unless the next line goes on in
// lowercase (an OCR copy's page break).
function sentence(t, quote) {
  const words = String(quote).replace(/\[\d{1,3}\]/g, "").match(/[\p{L}\p{N}\p{M}]+/gu) || [];
  if (words.length < 2) return null;
  const m = new RegExp(`(?<![\\p{L}\\p{N}])${words.join("[^\\p{L}\\p{N}]+")}(?![\\p{L}\\p{N}])`, "iu").exec(t);
  if (!m) return null;
  const para = (i) => /^\r?\n[ \t]*\r?\n\s*(?!\s*\p{Ll})/u.test(t.slice(i, i + 40));
  let s = m.index, e = m.index + m[0].length;
  while (s > 0 && m.index - s < MAX) {
    const before = t.slice(Math.max(0, s - 12), s);
    if ((END.test(before) && !ABBREV.test(before)) || para(s)) break;
    s--;
  }
  while (e < t.length && e - m.index - m[0].length < MAX) {
    if (para(e)) break;
    if (/[.!?]/.test(t[e]) && !ABBREV.test(t.slice(Math.max(0, e - 10), e + 1) + " ") && /^["'”’)\]]*(?:\s|\[|$)/.test(t.slice(e + 1, e + 6))) { e++; break; }
    e++;
  }
  return t.slice(s, e).replace(/\s+/g, " ").trim();
}

// speakers(id, audit): flag(sourceId, quote) -> null or { who: "I" | "we", sentence, keyWork }, and backs(sourceId, quote).
function speakers(id, audit) {
  const byId = new Map((audit.sources || []).map((s) => [s.id, s])), texts = new Map();
  const keyWorks = new Set((Array.isArray(audit.keyWorks) ? audit.keyWorks : []).map((k) => k && k.work).filter(Boolean));
  const figures = (Array.isArray(audit.keyFigures) ? audit.keyFigures : []).map((f) => cc.norm((f && f.last) || "")).filter((x) => x.trim());
  const names = [audit.name, cc.plainName(audit.name || ""), ...lib.wikipediaOtherNames(id).map(cc.plainName), ...cc.translationNames(id),
    ...lib.aliasEntries(audit.aliases).flatMap((x) => typeof x === "string" ? [x] : [].concat((x && x.name) || []))].map(cc.norm).filter((n) => n.trim());
  const textOf = (url) => { if (!texts.has(url)) texts.set(url, cc.quoteRaw(id, url)); return texts.get(url); };
  const find = (sid, quote) => { const src = byId.get(sid); if (!src) return null;
    for (const t of textOf(src.url) || []) { const s = sentence(t, quote); if (s) return s; } return null; };
  const named = (text) => cc.mentions(cc.norm(text), names);
  function flag(sid, quote) {
    const src = byId.get(sid);
    if (!src || !PRIMARY.includes(src.kind) || figures.some((f) => cc.norm(src.author).includes(f))) return null;
    const s = find(sid, quote);
    if (!s || named(s)) return null;
    const bare = s.replace(NUMERAL, " "), keyWork = keyWorks.has(sid);
    if (!ENGLISH.test(bare)) return null;
    if (I.test(bare) || !keyWork && ME.test(bare)) return { who: "I", sentence: s, keyWork };
    if (!keyWork && WE.test(bare)) return { who: "we", sentence: s, keyWork };
    return null;
  }
  // A quote that shows a position is the subject's: from a defining source, from a key work not speaking as "I", or
  // from any text in a sentence that names the subject.
  function backs(sid, quote) {
    const src = byId.get(sid);
    if (!src || flag(sid, quote)) return false;
    return cc.DEFINING.includes(src.kind) || keyWorks.has(sid) || figures.some((f) => cc.norm(src.author).includes(f)) || named(find(sid, quote) || quote);
  }
  // The question an answer's quotes ([{ source, quote }]) raise, or null. A 0 sets two sides against each other and each has to
  // speak for the subject (AUDIT_RULES.md, "0 is a documented middle"), so it takes backing quotes from two sources: one would
  // only back the side the flagged quote is set against (Zionism: Masalha on transfer "backed" Jabotinsky's oath). Where one
  // source documents both sides, the flagged quote isn't needed and can go.
  function problem(quotes, value) {
    const flags = quotes.map((q) => ({ ...q, f: flag(q.source, q.quote) })).filter((x) => x.f);
    const backing = new Set(quotes.filter((q) => backs(q.source, q.quote)).map((q) => q.source));
    if (!flags.length || backing.size >= (Number(value) === 0 ? 2 : 1)) return null;
    return flags.map((x) => `${x.source} speaks as "${x.f.who}" here. The full sentence: "${x.f.sentence}"`).join("; ")
      + `. Does the text present this as the subject's position, or only as its author's? If the subject's, also quote the passage that shows it (${flags.some((x) => x.f.keyWork) ? "one not speaking as \"I\"" : "one naming the subject, or from a defining source"}${Number(value) === 0 ? "; a 0 needs one for each side, from two sources" : ""}). If only the author's, it doesn't answer: rest the answer on other evidence, or it has none`;
  }
  return { flag, backs, problem };
}
module.exports = { sentence, speakers };
