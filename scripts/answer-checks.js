// The checks on one answer alone, shared by validate.js (the whole audit, at the end) and set-answers.js (each answer as
// it is written), so a session hears of a mistake on the line it just wrote and not in a fix round after it is done
// (Brandon, 2026-12-15). A new check that needs only the answer and its sources goes here, and both run it.
const lib = require("./lib");
// Rules 3 has no inferences, so a rationale has no reason to mention one, not even to deny it: it states the evidence
// (Brandon, 2026-11-08, after "rather than an inference" read as a confession).
const INFERENCE = /\b(inferred|inferring|by inference|an inference|inferences?)\b/i;
// A source's own words don't count (zionism, 2026-12-17: refused for quoting Sampter's "inferences").
const mentionsInference = (t) => INFERENCE.test(String(t || "").replace(/"[^"]*"|\u201c[^\u201d]*\u201d/g, " "));
// An answer whose rationale says nothing records the position is "no known position" instead (Brandon, 2026-11-08).
const NO_EVIDENCE = /\b(inferred|by inference|no record of|no source (states|says|addresses)|no known (statement|position))\b/i;
// Compilations that are only a way to find evidence (AUDIT_RULES.md).
const COMPILED = /ontheissues\.org|wikipedia\.org/i;
// Rules 7 (Brandon, 2026-11-12): a person's 0 whose rationale names both something said and something done.
const SAID = /\b(said|says|saying|wrote|writes|written|argued|argues|arguing|stated|speech|speeches|praised|critici[sz]ed|denounced|interview|told|essay|pamphlet|called for|calls for|urged|urges|insisted|warned|rhetoric|manifesto|the green book)\b/i;
const DONE = /\b(voted|votes|signed(?! (?:an? |the )?(?:open )?(?:letter|petition|statement|pledge))|enacted|decreed|decree|vetoed|veto|ordered|nationali[sz]ed|abolished|banned|imprisoned|executed|implemented|appointed|deported|expelled|invaded|annexed|legislated|cosponsored|sponsored|passed (?:a|the) (?:law|bill|act))\b/i;

const list = (x) => (Array.isArray(x) ? x : []);
// Each returns the message, without the statement's id, or null.
// Ids with a digit only: people audits use words such as "family" as ids.
function namesUncited(x, sourceIds) {
  const named = [...sourceIds].filter((sid) => /\d/.test(sid) && !list(x.sources).includes(sid) && new RegExp(`(?<![\\w-])${sid.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}(?![\\w-])`).test(x.rationale || ""));
  const them = named.length > 1 ? "them" : "it";
  return named.length ? `rationale names ${named.join(", ")}, which the answer doesn't cite: add ${them} to "sources" if the answer rests on ${them}, or take ${them} out of the rationale` : null;
}
const citesWikipedia = (sid, src) => src && lib.isWikipediaUrl(src.url)
  ? `cites ${sid}, a Wikipedia article: Wikipedia is a tertiary source, so cite the source it cites for this, or answer null` : null;
function nullCitesAction(x, evidenceOf) {
  const action = list(x.sources).filter((sid) => evidenceOf.get(sid) === "action");
  return action.length ? `null cites an action (${action.join(", ")}): an action on the statement answers it, so answer from it (or don't cite it here if it is about another question)` : null;
}
function zeroWordsVsActions(x) {
  const w = (x.rationale || "").match(SAID), d = (x.rationale || "").match(DONE);
  return w && d ? `a 0 whose rationale sets words ("${w[0]}") against actions ("${d[0]}"); record over words: that is no split, answer from the actions. (If "${w[0]}" only names what a source says, reword the rationale.)` : null;
}
// `old` is the committed answer: a source dropped from it takes its claims with it.
function droppedStillNamed(x, old, byId) {
  if (!x || !old || x.value === null || old.value === null || old.rationale !== x.rationale || !Array.isArray(old.sources)) return [];
  const cited = list(x.sources).map((sid) => byId.get(sid)).filter(Boolean), out = [];
  for (const sid of old.sources.filter((s) => !list(x.sources).includes(s) && byId.has(s))) {
    const left = require("./coatrack-check").namesLeft(x.rationale, byId.get(sid), cited);
    if (left.length) out.push(`source ${sid} was dropped but the rationale still names it ("${left.join('", "')}"), word for word as before: rewrite it from the sources it cites, without ${sid}'s claims, and change the value if it rested on them`);
  }
  return out;
}

// Everything above for one answer under today's rules, for set-answers.js: the messages, [] when it passes.
function answerErrors(x, sources, { people = false, old = null } = {}) {
  const byId = new Map(list(sources).map((s) => [s.id, s]));
  if (x.value === null) return people ? [nullCitesAction(x, new Map(list(sources).map((s) => [s.id, s.evidence])))].filter(Boolean) : [];
  const out = [namesUncited(x, byId.keys()), ...list(x.sources).map((sid) => citesWikipedia(sid, byId.get(sid)))];
  if (list(x.sources).length && !out.some(Boolean) && x.sources.every((sid) => COMPILED.test((byId.get(sid) || {}).url || ""))) out.push("OnTheIssues is only a way to find evidence; cite the source it cites");
  if (mentionsInference(x.rationale)) out.push("rationale mentions inference; rules 3 has none: state the evidence that settles the statement, and don't say whether it is an inference (or answer null if there is none)");
  else if (NO_EVIDENCE.test(x.rationale || "")) out.push("the rationale says there's no evidence of this position, so answer null (no known position)");
  if (people && x.value === 0) out.push(zeroWordsVsActions(x));
  const retired = lib.retiredRe(), named = retired ? [...new Set((x.rationale || "").match(retired) || [])] : [];
  if (named.length) out.push(`names statements no longer in the bank: ${named.join(", ")}; take the mention out of the rationale`);
  out.push(...droppedStillNamed(x, old, byId));
  return out.filter(Boolean);
}
module.exports = { mentionsInference, NO_EVIDENCE, COMPILED, namesUncited, citesWikipedia, nullCitesAction, zeroWordsVsActions, droppedStillNamed, answerErrors };
