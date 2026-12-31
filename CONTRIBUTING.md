# Contributing

Thanks for helping make Political Ideology Atlas more accurate. Every ideology and person in the
test is backed by a public audit, a JSON file listing their answer to each statement, the reasoning
and the sources. Corrections to those audits are the most valuable
contributions.

## Inclusion standard

The test follows a Wikipedia-style standard: anything notable and documented in reliable sources is
included and described neutrally, however controversial. Nothing is left out because it is
objectionable, and nothing is added on someone's say-so. The only reasons to leave something out are
missing evidence (a statement with no known position, an ideology with no documented color
tradition) or the published rules (such as the uncertainty rule), never a judgment about who or what
deserves to appear.

## Challenge an answer

If you think an ideology or person is placed wrong on a statement:

1. Find their audit: `audits/profiles/<id>.json` for ideologies, `audits/people/<id>.json` for people.
2. Either **open an issue** quoting the statement, the current answer, what you think it should be,
   and a source that shows it; or **edit the file** yourself:
   - change `value` (-2 to +2, or `null` for a person with no known position) and `rationale`;
   - add your source to `sources` and cite its `id` in the answer;
   - cite a page you actually read. Primary sources (the ideology's founding texts, or the person's
     own words, votes and actions) beat commentary about them.
3. Run `node scripts/validate.js <id>` (add `--people` for a person) and fix any errors.
4. Open a pull request saying what you changed and why.

Please keep to the audit rules in `audits/AUDIT_RULES.md`, which apply to every audit, and the
subject-specific instructions in `audits/PROMPT_IDEAS.md` (ideologies) and `audits/PROMPT_PEOPLE.md`
(people). In particular, never infer a living person's view from their party or ideology. Leave it
`null` instead.

Write rationales and summaries in your own words. Don't paste Wikipedia prose: it is CC BY-SA,
while this project's data is CC BY. Short quotes from a cited source are fine.

Audit files don't all share one JSON indentation. If you edit them by script, keep each file's own
indentation so the diff shows only what changed.

## Suggest an ideology or person

- **Ideology:** check it meets `audits/IDEAS_STANDARD.md` (it needs its own Wikipedia article),
  add an entry to `audits/catalog.json`, then write its audit following `audits/PROMPT_IDEAS.md`.
- **Person:** the people catalog is everyone above a Wikipedia page-views cutoff
  (`scripts/candidate-filter.js`, the only filter); whose views get checked comes from Wikidata
  labels (`scripts/candidate-triage.js`), which are triage, not a filter. If someone above the
  cutoff is missing, open an issue. Audits follow `audits/PROMPT_PEOPLE.md`; `node scripts/people-report.js` reports the
  roster's balance of gender, region and era.

A person only appears in the test if their record places them on the test's dividing lines
precisely enough to tell neighbouring ideologies apart. That's not a judgement about who is
"political enough"; it's computed from the data (see the README). If a person you add is excluded,
that usually means their public record covers too few kinds of issues for a meaningful match.

## Change the statements

Statements live in `statements.json` and follow `audits/statements/STANDARD.md`: a statement
must be a real, sourced position that ideologies disagree on. To propose one, open an issue with
the wording and a source for an ideology's stance. New statements start as candidates and existing
audits only need to answer them. A rewording that only makes a
statement clearer, keeping the claim the audits answered, keeps its id and answers (update its text in
`audits/statements/texts.json` too). A rewording that changes the meaning needs a new id, because the
audits answered the old claim (`node scripts/drop-answers.js` then removes the old id's answers). The `agree`, `disagree` and `note` explanations can be edited freely.

## Before opening a pull request

```
node scripts/validate.js            # ideology audits
node scripts/validate.js --people   # person audits
node scripts/build.js               # rebuild data.js and people.js
node test.js                        # math checks, plus the uncertainty controls
```

`test.js` checks that apolitical celebrities (`audits/controls/`, outside the people catalog's criteria, audited with the same rules) are
still excluded. If your change makes one of them pass, something has gone wrong.

## Code and design

The site is plain HTML, CSS and JavaScript with no build step. Open `index.html` in a browser or run
`python3 -m http.server`. Please keep it accessible: every color has a shape and a text label
alongside it (WCAG 2.2 SC 1.4.1), and colors meet 3:1 contrast in light and dark mode.

- **Quiz copy:** labels say what an answer means to the person ("It depends", "Don't know or don't
  care"), never how scoring treats it ("not counted"). Mechanics belong on the How it works page.
- **Quiz screen:** keep it to the statement and the answer buttons. Explanations stay behind the
  "What does this mean?" link. Add helper text only when real users hit a problem.
- **Ideology colors** (`audits/ideology-colors.json`): sourced traditions where they exist. Where
  none is documented, a best guess grounded in the ideology's imagery beats a grey card, marked
  `"basis": "guess"` with a note starting "guess: ". Entries filled from general knowledge rather
  than a looked-up source carry `"verified": false` so they can be revisited.
- **Dividing-line names:** every real line needs a name, or `test.js` fails. If `node scripts/build.js` warns that a line's
  name no longer holds, re-anchor or rename it in `audits/line-labels.json`. The smaller lines (past the drawn ones) change from build
  to build, so they look themselves up in a bank of names (`smaller` in the same file); `node
  scripts/line-names-check.js` lists the lines no name fits, with their strongest statements, and checks a
  proposed name against the naming rules (`--proposal <file>`); `node scripts/name-lines.js` has Opus name them, as the lanes' build does. Renaming a smaller line adds a set; old sets stay in the
  bank, so their name comes back if their line does.
