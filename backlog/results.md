# Results page

## Showing uncertainty with the match (parked 2026-10-30)

At "Done" (precision 1, line matching) the top few ideologies sit within the taker's placement
uncertainty, so the leader can swap and every kind of taker lands at 79-92% match. Showing the
uncertainty would tell takers how settled their result is; the page shows a plain % match for now.

Preferred direction when revisited: from how much the result moved during the test, because it
also captures a taker whose answers vary. Open choices:
- what is tracked: the top ideology's own %, the top % whoever leads, or every listed ideology's %;
- the window: whole test, since "Done", the last 14 answers (one per real line), or the last half;
- where it shows: results heading, beside the quiz progress, or on each bar;
- whether it replaces or sits beside "Your top match has settled", which measures nearly the same.

Other ways of computing it: d ± s on the lines (s = placement uncertainty), or resampling the
taker's answers. Display options: a range ("87% (78-96%)"), ±, a band on each bar, the ideologies
within range named. What would decide it: a replay of real results (none are
kept: the saved ones predated the rewording and were deleted 2026-12-17) showing the ranges each option gives.

## Error bars instead of a dot (idea, 2026-10-31)

Show the taker's place on each dividing line as a range, not a point: `lineBars` in pca.js gives
each line's ±1 SD already. A line with nothing answered shows as wide as
the ideologies' whole spread there and narrows as statements on it are answered. First as a
debugging view; whether takers see it is open.

## Far-edge distance (parked 2026-10-31, Brandon wants to understand it better first)

Measure each line between the furthest points of the two records' ranges (|Δ| + sd_a + sd_b) instead
of between their centres, so a line a record leaves unknown counts against it without any inclusion
rule. It doesn't score silence: null leaves the range wide, a middle answer narrows it. Measured at
±1 SD on every complete audit with no rule (scratchpad tool far-edge.js): it barely separates thin
records (mean distance to the others 33.6 for the thinnest vs 32.1 for well-placed ones), because the
middle of a line plus one SD is about where a typical known ideology sits. A record failing the 50%
rule was in the top 5 for 44 of 140 simulated adherents after 77 statements, and first for 45 of 114
regression takers. A wider edge (2 SD, the line's ends) would separate them more, but how wide is a
chosen number, the same choice as the 50% inclusion cut-off in another form.

## A stricter "Done" (measured 2026-10-31, kept as is)

"Done" is every line at most 35% of its own spread unknown. A fixed band width instead, measured on 143
simulated believers (every 4th shown ideology, ~20% of answers nudged, "No opinion" where the audit has
none), with today's selector:

| Done when | median statements | own ideology first | top 3 |
|---|---|---|---|
| 35% of own spread (now) | 64 | 110/143 | 130/143 |
| every band at most ±2 | 59 | 87/143 | 108/143 |
| every band at most ±1.5 | 94 | 126-128/143 | 136-138/143 |
| every band at most ±1.25 | 119 | 130-135/143 | 136-142/143 |
| every band at most ±1 | 196 | 120/143 | 123/143 |

±1.5 is the knee, but the gain is measured only on idealised one-ideology takers, while it costs every
real taker ~30 statements; kept at 35% until real takers say results feel unsettled. A selector that
narrows the worst line instead of separating likely matches looked far less accurate (45/143 vs 110/143),
but the comparison is unfair: the simulated takers are copies of ideology audits and answer "No opinion"
wherever their audit is blank, so 45% of the narrowing selector's questions were wasted (26% for today's
selector, which only scores statements ideologies have positions on and so effectively knows which ones a
simulated taker can answer). Counting answered statements only: 109 vs 123/143. Undecided: comparing
selectors fairly needs takers who answer every statement (real ones).


Resolved 2026-10-31 with model-generated takers (each at an ideology's place, answering every statement
as the model predicts there plus its noise; scratchpad tools, test.js section 3 uses the same takers). At
equal length both selectors place takers about equally well (0.34 SD per line after 49 statements either
way); narrowing the worst line does better on the worst line (0.85 vs 0.94 SD). What differed was the
mismatch: the old selector aimed at telling likely matches apart while "Done" measured placement, so it
reached Done slowly. Shipped: one Done rule (doneGaps in pca.js) that the selector aims at too, measured as
band width, every band at most ±1. Brandon first picked ±1.25 (fewer statements for the same accuracy),
then ±1. Results at Done:

| rule (placement selector unless noted) | statements | own ideology first |
| --- | --- | --- |
| old selector, 35% share (before) | 46 | 89/143 |
| band ±1.5 | 25 | 68/143 |
| band ±1.25 | 35 | 91/143 |
| **band ±1 (shipped)** | 60 | 111/143 |
| share 25% / 15% | 32 / 65 | 63 / 100 of 143 |

Band rules find the ideology more often than share rules at the same length; they leave lines 10-14 a
little looser (0.43-0.51 SD off vs 0.35-0.42). The selector depends only on which statements are answered,
so the quiz is effectively a fixed sequence: it changes with an ideology audit or a "No opinion" (Brandon:
fine). The bar is drawn on a log scale of the worst band's gap (a straight scale read half full after two
statements).

## Two-stage progress bar (idea, 2026-10-31)

Brandon: the bar could fill up twice, once per accuracy level, e.g. "Short quiz done" at a looser band,
then "Long quiz 10%" toward Done (±1.25 took 35 statements, own ideology first 91/143; ±1 took 60 at
111). Not started.


## A 20% overall average (measured 2026-11-01, kept at 25%; superseded the same day)

Superseded: the rule moved to error bars the same day (below), which measure what this section
measured in the units distances use.

The uncertainty rule's overall check allows 25% unknown on average over the 14 lines (error bars on
average no wider than half a line's spread). At 20%, 23 of 559 shown ideologies and 72 of 338 shown
people would leave (list kept outside the repo, `~/work/average-20-percent.md`); Black feminism (24%)
would be among them. Too drastic for now: revisit only if takers complain about matching. Control
case for any change here: Jared Kushner must not be Brandon's top match. He once was, though they
disagree on lines 10-14 (a thin record there pulled him close). How similar the two stay doesn't
matter; Kushner coming out first again on Brandon's result links would mean a change went the wrong
way. Kushner leaving the site isn't the control either.

## Uncertainty rule moved to error bars (2026-11-01)

(The limits here are the ones of that day. Today's: `MAX_MEAN_BAR` and `DONE` in pca.js.)

Brandon: the share-of-spread rule (each line at most 50% unknown, 25% on average, line 13 allowed 60%)
let ideologies in that were placed poorly on the big lines. Bars now come from the known positions
alone (no baseline: a line nothing reaches has an infinite bar), in line units, the units distances use;
shown when no bar exceeds ±4 and they average at most ±2 (`MAX_BAR`, `MAX_MEAN_BAR` in pca.js). The
quiz's Done, the next-question selector, the progress bar and the drawn bars use the same
bars, at half the limits: Done when no bar exceeds ±2 and they average at most ±1 (simulated takers:
48 statements, own ideology first 107/134; every bar ±1 took 80 statements for 111). Per line, 50%
unknown had allowed about ±6 on lines 1-2 but under ±2 on lines 12-14. Measured on
the audits at the time: 559 -> 536 ideologies (+6 that failed only on line 14, -29), 338 -> 268 people
(+2, -72, about half of them US politicians close to the line whose Congress records are not yet
searched; Joe Rogan and Alex Jones among them). Line 13's allowance was removed with it. A Joe Rogan
Experience transcript mirror was tried to fill his line 11 (secession) and deleted: his silence there is
real.

## Dividing line 6 renamed Statism / Anarchism (2026-12-15)

Was "Centralism / Decentralism", which Brandon had kept on 2026-11-11 while statements were changing. The check
lanes' corrected answers pushed its anchors out of the strongest statements and the page fell back to "Saddamism ↔
Anarchist communism". The line now divides having a state (conscription, patriotic education, state-directed
investment) from abolishing it (state-harmful is by far its strongest statement). The old name stays last in
`audits/line-labels.json`, so the build returns to it if the new anchors stop holding and the old ones hold again.
Earlier candidates, from when the line read as institutions against populism: "Institutions / Populism", "Rule of
law / Popular will".

## Closest across eras or places (idea, 2026-11-14)

Beside "People who think like you": the closest historical figure next to the closest living one, or the closest
person in each region (people already carry `born`/`living` and `region`). Offered with "Your opposites" (shipped 2026-11-14,
removed 2026-12-16) and "What sets you apart" (shipped 2026-11-14); not picked yet.

## Which pair of lines covers the most (tabled 2026-11-15)

A quiz taker wanted to know which two lines cover the most and the fewest of how ideologies differ without trying
every Across/Up pair (the map caption gives only the chosen pair's share), and found the About page chart showed
little: its bars are numbered 1, 2, 3… with no names or percentages. The lines are sorted by size, so lines 1-2
always cover the most. Options offered: each line's % in the Across/Up dropdowns; the % on each About chart bar
with the drawn lines named; both. Decide on a second report or when the results page is next reworked.

## Compare page follow-ups (Compare shipped 2026-10-22)

`#/compare/<a>/<b>` compares any two of an ideology, a person and your own answers. Left out of v1: each side's
rationale next to a statement, and a shareable "You" side (it reads only answers saved in the browser). Decide
if a quiz taker asks for either.

## Matching can't tell one religion's theocracy from another's (open, 2026-12-17)

Discord feedback (2026-12-17): a taker with a Christian tag, 95 answers, got Salafi jihadism 86%, ahead of
Absolutism (European history) 85%, Integralismo Lusitano 84% and Traditionalism (perennialism) 82%: a 1-point
lead among theocratic neighbours. Their card had them at the far theocracy end, near monarchism, with jihadism
mid on monarchy.

Findings (data.js as of b1693dfb0):
- Salafi jihadism's nearest ideologies on the real lines are Integralismo Lusitano, Khomeinism, Carlism,
  Traditionalism (perennialism), Blood and soil, Victorian morality, Falangism, Halakha. Statements separating
  it (both answered, 2+ notches apart): Kinism 2, Halakha 3, Carlism 4, Christian fascism 6, Integralismo
  Lusitano 9, none of them about religion except `unreligious-rulers-fought` (Halakha).
- The religion-specific statements exist but the other religions' audits leave them null (sources don't
  discuss them, and null is never scored): `defensive-jihad-duty` is answered by 29 of 532 ideologies, none of
  Carlism, Kinism, Integralismo Lusitano, Christian fascism, Christian democracy, Catholic social teaching;
  `islam-incompatible` (candidate) by 0. What the Christian traditionalists share with jihadism are the general
  ones (`laws-from-scripture`, `scripture-inerrant`, `religions-one-truth`), which put them on the same side.
- The persona regression (scripts/regression.js) reproduces it for Islam, so it can be checked without
  the taker's answers: the "islamist" persona's top 6 are Religious democracy, National conservatism, Islamic
  republic, Patria Grande, East Turkestan, Katarism in one run, and Hindu nationalism, Brazilian
  integralism, Integralismo Lusitano, Orbanism, Carlism, Traditionalism (Spain) in the other, with no Islamic
  ideology at all. "fascist" gets Islamic fundamentalism. The "christian" persona is fine (Christian
  democracy, Catholic social teaching), which fits mainstream Christian ideologies having many neighbours of
  their own; the theocratic Christian ones are where the blur is.
- Matching uses line distance only, so a statement asking the taker's religion directly would only change a
  match if the other religions' audits answered it too and it carried signal on the real lines; one answered
  only by Muslim ideologies would behave like `defensive-jihad-duty`.
