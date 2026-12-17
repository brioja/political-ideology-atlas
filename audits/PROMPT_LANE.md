# Audit lane

`scripts/lane.js` runs this file in one session per subject. A lane writes audit drafts.

Follow the driver's instructions (subject, report) when it sends them; they take precedence over
this file.

## Which subject

Audit the id the driver gives you, person or set of ideas.

## For each subject

1. Follow `audits/AUDIT_RULES.md` and `audits/PROMPT_IDEAS.md` (set of ideas) or `audits/PROMPT_PEOPLE.md`
   (person) exactly, with `{{id}}`, `{{name}}` and the other fields taken from the next.js output
   or the catalog. Answer the statements the driver's message lists, from the texts it names.
2. The driver adds the date, the rules version and the model fields after the session.
3. Sources go in `scratchpad/sources/<id>/`; helper scripts in `scratchpad/helpers-<id>/`.
4. Read and write the file the driver's message names through set-fields.js and set-answers.js (Tools); the
   driver moves the audit into `audits/` once it validates, and sends back what to fix. A source you can't tie to the subject leaves the audit
   with everything taken from it: its id in the answers' `sources` and its claims in their rationales.
5. Edit no other file. Do not build, test, commit or push.

## Tools

- `node scripts/passages.js <id> <regex> [<regex> ...] [--in <dir | file | s2,s5>]` prints the paragraphs that match
  in the subject's saved sources and downloaded books (or only in the `--in` paths: a corpus folder, a book), with source
  id or file, line and, in a book, the page; a page of output at a time (`--page 2`). Several regexes, each bare or
  `label: regex`, are searched in one call, each under its own heading and paged on its own: search a theme's
  statements together (`<id> "death-penalty: capital punishment|execution" "military-superiority: army|navy" --brief`).
  `--in s2,s5`, `--in <file>` or `--in <folder>` searches only those. `--brief` gives one line per match, five per file
  (`--brief 20` for more); `--files` counts matches per file. `--lines 120-180 <s4 | file>` reads a stretch of
  a text. Use these instead of reading whole texts. `--counts <file>` takes one `label: regex` per line (one per
  statement, say) and prints how often each matches, to choose what to search first; a bare `--counts` does that for
  the regexes given (`--counts-only` is the same; with no regex it lists the texts). `--context N` (lines either side, default 4) and `--chars N` (default 1,200) size a passage; `--from N` starts at line N;
  the regex is case-insensitive.
- `node scripts/check-quotes.js <draft> <file | ->` checks quotes, one per line `s4<TAB>quote`, against the saved
  copies the way validate.js does, and says where a quote that fails stops matching. A saved page not yet among the
  sources is checked by its URL in place of the id (`https://...<TAB>quote`).
- `node scripts/set-fields.js <draft> --show` prints the draft's fields (sources, scope, aliases and the rest) and a line per answer written; `--show --answers=<ids>` (comma-separated statement ids) also prints those answers' rationales.
- `node scripts/set-fields.js <draft> <file | ->` sets the draft's other fields from a JSON object: `scope`,
  `aliases`, `keyFigures`, `keyWorks` and the like replace the draft's (`null` removes one, such as `notIdeasOfWhatSocietyShouldBe`); `sources` entries are merged by id: an
  entry's fields are set on the source with that id (`{"id": "b2", "evidence": "words"}` tags one; `null` removes a field), a new id like `s4` adds one
  (`{"id": "s4", "remove": true}` removes one; Wikipedia and sites built from it, such as Grokipedia, are refused). It checks the result as the driver will and writes nothing if that shows an
  error the draft didn't have; unanswered statements aren't its errors, only their count is shown. Add `--people` for a person's draft.
- `node scripts/wiki.js "<title or URL>"` prints a Wikipedia article as plain text, from the project's cache.
  `--html` gives the rendered HTML, `--links` its "See also" links and the doctrines its infobox lists, `--info
  "<title>|<title>"` canonical titles and infobox types, `--search "<words>"` matching titles.
- `node scripts/wiki.js --redirects "<article>"` lists the redirects to an article with their categories
  (alternative name, subtopic and so on).
- `node scripts/set-answers.js <draft> <file | ->` writes answers into the draft, one per line:
  `id<TAB>value<TAB>s1,s2<TAB>rationale` (value -2..2 or null). It checks each line, as validate.js
  does at the end, and writes nothing if one fails.
  Each statement it writes, null included, leaves the statements file, so that file lists what is left to search.
  The answers it writes are set aside, as the ones from earlier passes are: they leave the draft and keep their
  sources. Writing a statement again (a later source that conflicts, say) replaces its answer. Record over words: a
  line citing both a person's actions and words is refused, an answer from actions replaces one from words, and words
  are refused where the statement is already answered from actions. With `--people` (a person's draft), a source an answer
  cites must be tagged "evidence": "action" or "words" first (set-fields.js). It checks each quote in
  a rationale ("..." or “...”) against the sources the answer cites, as check-quotes.js does, and prints any not found.
  For a set of ideas, an answer quoting a primary text whose full sentence speaks as "I" or "we" needs a second quote in its
  rationale showing the position is the subject's, not only its author's, or it isn't written;
  then it prints the next statements left to search.

An `excluded:` line or a `notIdeasOfWhatSocietyShouldBe` record from validate.js is a result, not an
error. The `DONE.txt` files in `scratchpad/lane-out/` are the driver's: don't write to them.
