// Prints, as JSON, the catalog entries that still need an audit: missing or failing validation.
// Used by the audit workflow; also handy on its own.
//   node scripts/pending.js [--limit N] [--people] [--by-views [--reverse] | --triage]
//   --triage (people) orders by estimated chance of passing the audit (audits/people-triage.json, scripts/triage.js)
//   --by-views orders by Wikipedia page views (most viewed first), for auditing in order of prominence
//   --reverse with --by-views lists least viewed first, so a second lane can work from the other end
//   --new-only lists only entries with no audit yet, without validating existing audits (minutes for every audit):
//   next.js takes a new audit before any failing one, so it asks for these first
const fs = require("fs");
const lib = require("./lib");
const { readJson } = lib;
const PEOPLE = process.argv.includes("--people");
const catalog = PEOPLE ? lib.peopleCatalog : lib.catalog;
const profilePath = PEOPLE ? lib.personPath : lib.profilePath;

const limitArg = process.argv.indexOf("--limit");
const limit = limitArg > -1 ? Number(process.argv[limitArg + 1]) : Infinity;

// Validated in this process, not one validate.js run per audit: the uncertainty judge takes seconds
// to compute and is cached per process. validate.js reads --people from this command line too.
const { validate, nextPassFrom } = require("./validate");
const today = new Date().toISOString().slice(0, 10);
// People whose books are being fetched wait (scripts/waiting-for-books.js).
const waiting = PEOPLE ? require("./waiting-for-books").held("people") : new Set();
const listed = catalog().filter((entry) => {
  if (waiting.has(entry.id)) return false;
  if (!PEOPLE && lib.duplicateOf(entry.id)) return false; // another entry owns its Wikipedia article
  if (!PEOPLE && !lib.notable(entry.id)) return false; // no Wikipedia article of its own
  if (!PEOPLE && lib.personViews(entry)) return false; // one person's views: notIdeasOfWhatSocietyShouldBe (PERSON), by title
  return true;
});
if (process.argv.includes("--by-views")) listed.sort((a, b) => (b.views12m || 0) - (a.views12m || 0));
if (process.argv.includes("--reverse")) listed.reverse();
if (process.argv.includes("--triage")) {
  const scores = readJson(require("path").join(lib.ROOT, "audits", "people-triage.json")).scores;
  // People added to the catalog since the last fit have no score yet: after the scored ones, by views.
  listed.sort((a, b) => (scores[b.id] ?? -1) - (scores[a.id] ?? -1) || (b.views12m || 0) - (a.views12m || 0));
}
// Sorted first and validated in that order, stopping at --limit: the order doesn't depend on validation, and
// validating every audit to keep 15 took most of a people lane's start (Brandon, 2026-12-07).
const isPending = (entry) => {
  if (!fs.existsSync(profilePath(entry.id))) return true;
  if (process.argv.includes("--new-only")) return false;
  // Valid, or excluded (finished), or failing only the coatrack check (fixed in the audit, not by redoing it): not pending.
  const { errors, coatrack = [] } = validate(entry.id);
  if (errors.length === coatrack.length) return false;
  // A later pass waits at least half the project's age after the previous one (validate.js): not pending until then.
  return nextPassFrom(readJson(profilePath(entry.id))) <= today;
};
const pending = [];
for (const entry of listed) { if (pending.length >= limit) break; if (isPending(entry)) pending.push(entry); }
console.log(JSON.stringify(pending.slice(0, limit).map(({ id, name, wikipedia, wikipediaMatch, born, living, scopeNote }) =>
  ({ id, name, wikipedia, wikipediaMatch, born, living, scopeNote }))));
