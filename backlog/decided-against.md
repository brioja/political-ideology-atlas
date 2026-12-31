# Decided against

Ideas that were considered and ruled out, so they aren't proposed again. Reopening one needs an
explicit decision from the maintainer.

- **Scoring silence** in matching, as "Neither", as an average answer or as an expected distance.
  Silence is never scored unless the maintainer reopens it for an explicit reason (2026-10-29).
- **A confidence level on answers** (high/medium/low; dropped 2026-11-26): it changed no result once
  inferences were gone, and old audits' low answers were silence or inferences, now null.
- **Tuned weights** in matching (distance or confidence weights; reverted 2026-10-28) and
  **adjusting a bar to include or exclude one person or ideology.**
- **Grouping place twins** (Quebec / Catalan nationalism) on the page: no source defines a group
  containing both, so the grouping would be a category of our own. **Ideology families** (retired
  2026-11-08 for the same reason: every ideology is answered from its own defining sources), and
  **breaking near-ties by Wikipedia views**.
- **Fixing mild takers** (2026-10-29), e.g. by amplifying answers by direction (reading a ±1 as a
  firmer position on its side). A taker who answers mildly lands on a softer ideology on the same
  sides; correcting it would override their answers. A mild answer is often a lean the taker could
  flip: the maintainer's own runs gave "Major industries like energy, rail and utilities should be
  publicly owned" +1 on 2026-10-31 and -1 the next day. Taken at face value the flip moves the result
  a little, as the doubt warrants; amplified, a coin-flip would swing it.
- **Naming the smaller dividing lines that don't hold up when the ideologies are resampled** (lines past
  STABLE_LINES in pca.js): each resample gives a different line there, so a name would describe noise.
- **Rewording the 17 statements whose text bundles two claims** (found 2026-10-29: `unions-good`,
  `cut-welfare`, `abolish-money-wages`, `democracy-best`, `political-elite-corrupt`,
  `equal-moral-worth`, `head-commands-forces`, `end-foreign-alliances`, `abolish-rental-housing`,
  `sex-ed-in-schools`, `encourage-eccentricity`, `central-bank-independence`,
  `economic-self-sufficiency`, `labor-aristocracy`, `democratic-peace`, `religion-illusion`,
  `left-right-obsolete`). Rewording a text means a new statement that every audit answers again; not
  worth it for these.
- **Ordering "What it stands for" by how *defining* a position is** (2026-10-29). It stays ordered by
  how unusual each strongly held stated position is among all ideologies: that can be checked against
  the data, while "defining" is interpretive. So a broad label like Liberalism or Trumpism may lead
  with positions that set its camp apart rather than its best-known slogans; that is expected.
- **Ranking people by how certain their placement is** (2026-10-29). Proposed after a thin record
  (Jared Kushner, 49 positions) was a taker's top match while sharing no views with them. Matching
  people on all real dividing lines instead of the 8 drawn ones moved him from #1 to #4 on that link;
  a thin record lower in the top five isn't a problem, and more people in the catalog push it down.

## Statement counts or "% likely your closest" as the match number (2026-10-30)

- Same-side counts on shared statements ("41 of 52"): statements are sparse for ideologies, people and
  takers alike.
- The chance each ideology is the closest (plausibility weights): that is uncertainty, not likeness;
  uncertainty, if shown, is a range around the % match (see results.md).
- Uncertainty from simulated answers to unasked statements: scores silence.

## Statement-based matching (frozen 2026-10-30)

Matching two records by the statements both answered (average gap over the overlap, per-ideology
spreads) is gone for good: ideologies, people and takers are all sparse, so overlaps are small and
vary, and a sparse record wins on a handful of shared statements. All matching (results, people,
Compare, the next-question selector, "Done") is distance on the 14 real lines. test.js
fails if a statement-matching function, audits/spreads.json or a shipped statement spread returns.
Display lists of shared statements ("why they matched") stay: they explain, they don't rank.

## An absolute uncertainty allowance (2026-10-31)

Allowing every line the same absolute uncertainty (half the average line's spread) instead of 50% of
its own spread would show 604 ideologies and 413 people (controls still fail), but lines 10-14 are
small enough to pass with nothing answered. Brandon: those lines are 1% of the weight but still
meaningful, and records silent on them are how loose matches like Jared Kushner came in. Every
line keeps its own 50%.

## Like-with-like matching (2026-10-31)

At Done, takers whose ideology sits near the edge of the lines are pulled about 10% toward the centre
(the posterior plays safe on lines they answered little), and find their own ideology first 68% of the
time against 89% for central ones. Proposed fix: compare the taker with each ideology as it would be
placed from the taker's answered statements, so both carry the same pull (edge +4 points, top 3 +3-4
in two simulated runs). Brandon: it changes what takers are compared with ("changing question takers'
answers"); matching compares the taker with each ideology's real place. Narrowing the bars by asking
more isn't a practical alternative either: line 13 is still 5% unknown with every statement answered.

## Background artwork on the home page and share card (2026-11-01)

A faint uncolored outline of the globe mark was tried behind the home page hero and the share card
(top right, then bottom right). Brandon: no on the home page; on the card it made the text harder to
read. The home page stays plain. The card later got soft color glows instead (no shapes, so nothing
echoes the dividing lines) and darker grey text; sorting the colors darkest-first (black at the top) was tried and dropped. Grey bars and lines were rejected for clashing
with the line tracks, and a separate white panel for the lines for taking their space.

## Showing all 14 lines on the page (2026-11-01)

Lines 9-14 would need names. End names by movement (e.g. "Social conservatism ↔ Intersectionality")
cast one side as opposing the other's values (Brandon: "saying feminism opposes traditional family is an
issue"); topic names overlap too much with lines 1-8. The page keeps the 8 drawn lines; matching and
inclusion still use all 14. A shared true-width scale across lines was also weighed: each line stays
stretched to its own extremes, since band width relative to the line is what the uncertainty rule measures.
Later the same day lines 9-14 were added unnamed ("Line 9"...) in a collapsed "6 smaller dividing lines"
section on the results, Compare, ideology and person pages, each with its statements per end; not on the share card.
On 2026-11-25 lines 9-11 got names after all (they come back the same in at least 80% of bootstrap
resamples; 12 and up don't), still undrawn and in the same collapsed section.
The same day they were drawn like 1-8 everywhere except the share images (results, Compare, ideology and
person pages, map axes, About chart); the share card and og image keep 8 rows, as 11 wouldn't fit.
On 2026-11-29 line 11 went back to the unnamed lines (10 named and drawn): it wasn't stable after all. Its
military-alliances end drifted out of its strongest statements within days, and the name that fit what was
left (Popular sovereignty / Third Position) was too hard to understand (Brandon).
Since 2026-12-19 every smaller line is named from a bank, and since 2026-12-31 a line without a name fails `test.js`; the
results and About pages say these names can change.

- **Rewording the active bank's "rather than" statements into priority form** (2026-11-04): 62
  active statements use "X rather than Y"; turning them into "X should matter more than Y" would
  need new ids and re-answering in every audit, for little gain to quiz takers (Brandon). New
  statements avoid "rather than" (wording check); existing ones stay.

- **A statement on police or military strength** (2026-11-11): "The police and military need more
  funding and authority" was split, then both halves dropped (Brandon). The answers measured "more
  than now", which depends on each country's status quo, and a level ("a strong police force", "a strong
  military") doesn't say what it means. The military half also matched military-superiority (0.89);
  police powers are measured by surveillance-ok, emergency-suspend-protections and abolish-police-prisons.
- **Wikidata as a source for names or facts the site shows** (2026-11-14), aliases included, alone or as a check
  on Wikipedia. It is often wrong: its aliases miss common names ("AOC" for Alexandria Ocasio-Cortez, "JFK")
  and carry misspellings ("Alexandra Ocasio-Cortez"). Wikidata no longer connects aliases at all: people's
  other names come from Wikipedia redirects filed as other names (`scripts/people-aliases.js`), and an
  ideology's aliases need a source quote (669f810bf). Wikidata labels stay as catalog triage only, and
  photo lookups (`scripts/images.js`) still find the Commons file through it.

## Re-checking old audits after a rule change (2026-11-18)

After the record-over-words and mature-position rules (2026-11-02), a scan of existing audits for answers the
new rules would change was parked, then dropped: re-audits already follow the current rules and take audits
written under the oldest rules first, so old answers are brought up to date without a separate scan.

## Corpus presence as a people-triage feature (2026-11-24)

Counting each person's speeches, interviews and addresses in the local corpora (Congressional Record, Hansard,
ParlaMint, UN debates, Miller Center, MediaSum, ...) as a triage feature was tried and dropped: cross-validated AUC
0.720 with it, 0.719 without. Before the audit, people with any corpus presence passed 42% against 33%, but within
bands of the existing triage score the gap mostly vanished: views, languages and offices held already carry it.

**A validate.js check on programme sources** (2026-11-25), failing an answer that rests only on an organisation's
`program` source unless it is a key work, or unless a tie quote names the ideology. The rule stands (an
organisation's account of the ideology counts, its platform doesn't: AUDIT_RULES.md, "No coatracks"), but
a script can't tell an account from a platform. The key-works version would have failed charters and
self-descriptions (Liberal International's manifestos for liberalism, the Ba'th Party's theoretical
principles, the National Secular Society on secularism, the Iranian and Soviet constitutions) along with
real platforms (the Libertarian Party's for libertarianism, the CPI (Maoist) programme for
Marxism–Leninism–Maoism). A tie quote can't check that a passage presents tenets, and only 29 rules-7
audits had answers resting on programmes alone, too few to back-test on.

## Making the web phase search more (2026-11-26)

Political moderate's web phase ran 2 web searches for 593 open statements and stopped; the result (8 answers) was
accepted, since the fixes of that day got it searching the web at all and the label records little. Ruled out:
- **Counting a phase's searches** and sending it back below a minimum: sessions work around post checks.
- **Handing the web phase its statements in themed batches:** piloted on a branch (one-question-audits), it didn't
  work well either.
- **A stronger model for the web phase:** Sonnet stays, so answers and statements read as plainly as test takers need.

## Audit phases (removed 2026-11-27)

From 2026-11-23 an audit ran as a scope phase, then a local-texts-only phase, then a fresh web-only session for what
was still open (scripts/phases.js, hooks local-only.js and web-only.js). They were added while audits kept ending
short; once that cause was found, the phases were removed and one session does the whole audit (Brandon). Kept from
them: dropping Wikipedia citations and untied sources before the session, and sessions seeing statement text only.

## Made-up takers in the tests (removed 2026-12-16)

Takers with invented answers are out of `test.js` and `scripts/regression.js` (Brandon): people generated from an
ideology's place with the model guessing their answers, mild adherents (a third of the answers turned into "Neither"),
random mostly-neutral takers, and secular-only takers with random "Neither"s. The generated ones were circular: where
an ideology's place is wrong, its takers are generated from the wrong place, match it, and count as a success. The
regression script keeps only adherents, whose every answer comes from an audit (mixes of two ideologies, the saved
result links and the baseline went on 2026-12-17: they showed what moved, not what was right). Haiku answering as six kinds of believer (scripts/personas.js) stays: that is meant as a guess, not a
baseline (Brandon).
Own-ideology-first figures elsewhere in backlog/ dated before this come from generated takers.
