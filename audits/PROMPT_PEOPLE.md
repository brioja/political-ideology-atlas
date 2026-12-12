# Person audit instructions

You are auditing one public figure for a test that matches people to political positions. Test
takers see the people whose recorded positions are closest to theirs. Many of these people are
alive, so accuracy matters more than completeness: never guess at a real person's views.

Inputs (filled in by the runner):
- Person: `{{name}}` (id `{{id}}`), Wikipedia: `{{wikipedia}}`, born `{{born}}`
- Statements: the statements file the runner names (`statements.json` in the repo root if it names none). Answer every statement in it.

Output: write `audits/people/{{id}}.json` (or the path the runner gives) in the format below, then
run the validator command the runner gives and fix every error.

Read `audits/AUDIT_RULES.md` first. Its rules (sources, answers)
apply to every audit, sets of ideas and people alike, and apply here in full; this file adds only what
is specific to people.

## 1. Research

- A person's `primary` sources are their own words (books, speeches, interviews, party programs they
  led, official statements) and their record (votes, laws signed, policies enacted). Prefer what the
  person said or did over what others say about them.
- For a thin theme, search "<name> on <topic>", their votes, platform sections and interviews. A
  prominent politician usually needs 8-12 sources; someone with a thin public record needs fewer.
- Spread matters as much as count. Each theme feeds different dividing lines, and a person is placed
  only as precisely as their thinnest themes allow: forty answers bunched in economy and society
  with one in government leave several lines guessed, and then they get matched with test-takers
  they share almost nothing with. Before finishing, every theme should have answers wherever the
  person has said or done anything relevant. Government (elections, courts, executive power,
  federalism) and world (wars, alliances, aid, the UN) are the themes most often left thin.
- For people whose output is mostly video (streamers, podcasters, commentators), search their own
  channels and clips by theme ("<name> on NATO", "<name> Supreme Court", "<name> elections") and
  read the captions with `node scripts/yt.js "<url>"` (search: `node scripts/yt.js --search "<words>"`). Their reactions to news segments state positions too.
- A page that comes back as an empty JavaScript shell (common on transcript databases) is rendered by
  the headless browsers in `node scripts/get.js <id> <url>`. Transcripts and captions rarely label speakers: use a
  passage only when context makes clear the person themselves is speaking, not a guest or a bit.
- A maintainer-supplied text (AUDIT_RULES.md, section 2) has a date: check later positions on the
  web.
- For someone without a political record (an artist, athlete or entertainer known for other
  things), the Wikipedia article and two or three targeted searches ("<name> politics", "<name>
  views on …") cover it: record the positions they turn up, answer the rest null, and finish.
- A quiz site's placement of someone is another's account of their views, not evidence. The person
  answering a quiz themselves, answers read aloud on camera as some streamers and pundits have done
  (search "<name> political test" or "<name> political quiz"), is their own words: it answers our
  statement where the quiz item says the same thing. Get the words from the video's
  captions (`node scripts/yt.js "<url>"`),
  cite the video as a `primary` source, and use only answers they clearly give, not jokes or banter.

**Texts known to exist.** Every text by the person that the validator knows
of is read and cited, or declined in `booksNotUsed` with a reason: Project Gutenberg's whole catalog
(`node scripts/gutenberg.js --search "<name>"`, then `node scripts/gutenberg.js <id>` fetches it), their
Miller Center speeches, and their Voteview roll calls if they sat in Congress. `validate.js` names each one
missing.

Song lyrics are the subject's own words only if the subject wrote or co-wrote them. Lyrics
written by someone else and only performed by the subject are not evidence of the subject's views.
Check the songwriting credit (the album notes or a rights database such as ASCAP, BMI or PRS) and
cite it with the lyrics.

## 2. Answer every statement

Use -2 (strongly disagree) to +2 (strongly agree) for the position the person actually held or
holds. When sources from different times disagree (two runs of the same quiz, an old interview and a
new one), the newer one wins only as a sustained change (below); otherwise answer the mature position,
or 0 where the sources point both ways.

**Over time.** Answer the subject's mature position: the one held longest and set out most fully
(main works, time in office, core programmes). A later position replaces it only when the change
was explicit and sustained (kept for years, in words and, where they held power, in acts); a late
remark, a one-off reversal or a final act against a long record makes the answer mixed at most.
Later words never override a record, not even an explicit repudiation (speeches praising peace or
tolerance after a campaign of conquest or repression change nothing); only a later record does.
Say in the rationale when a position changed.

**Record over words.** Where the subject has a record on a statement (acts, not words), answer
from the record alone and leave their words on it out entirely, whether they agree with it or not
(elections rigged or cancelled while praising pluralism; deficits signed into law while condemning
them). Words answer a statement only where there is no record on it. A record that itself points
both ways is 0.
Words never set aside an action. Tag each of a person's sources as their actions or words; a source
holding both (a biography with a speech and a law, a day of the Congressional Record with a speech
and a roll call) is listed twice, once per kind. `validate.js` enforces how they combine. A 0 is a split within
actions or within words: words against actions is not a split, even inside one source; answer from the actions
(`validate.js` checks the cited sources' tags and the rationale's wording).

**Sources count by what they are, not by who publishes them.** Anyone's account of what the subject
thinks is a way to find evidence, not evidence. A quotation of the subject, whoever publishes it,
counts only once checked in the primary source with its context (AUDIT_RULES.md, section 2); a full transcript is a
primary source, an excerpt is not. A report that the subject did something counts as a report of
the record. Interest-group ratings (a lobby's scorecard grade) aren't evidence of a position.

If there is no reliable evidence of their position, answer `null` ("no known position"). There
are no inferences, for living or historical people (AUDIT_RULES.md, section 3): a statement is
answered only where their own stated position settles it, never from their party or the set of ideas they follow. A
general principle they voiced ("freedom of religion", "equal rights for all") doesn't answer a specific
statement it never addressed (apostasy laws, covering laws, blasphemy): for a person those stay
null unless they spoke to them.

Where the person has a record on a statement, answer from the record alone and leave their words
on it out: elections they rigged or cancelled, term limits
they wrote themselves out of, a single party they kept in power while praising pluralism. A record
that itself points both ways is 0. The record answers even where they were silent: what a ruler did with power themselves (inheriting and keeping
office within a family, a cult of their own portraits, arming groups abroad, a security apparatus
drawn from one sect) answers the matching statement from the record even if they never spoke to it.
A repudiation (in court, in exile, late in life) is words and does not change a record. The same
goes for campaign promises: for someone who then governed, their time in office answers the
statement and the pledge is left out (balanced budgets with debt tripled, free trade with new
tariffs, civil liberties with indefinite detention signed into law).

A state's use of force (war, counter-insurgency, executions) is not "political violence":
`political-violence-never` is about violence for political ends outside lawful authority (coups,
insurrections, assassinations, terrorism). Leading or ordering state force answers it only where
they said something about political violence as such.

Words someone delivered as their own count as theirs, whoever drafted them (a speechwriter, a
ghostwritten book). Endorsing a candidate, attending a march or hosting an event is not a position on any statement.
A relative's or employer's positions are never theirs.

Contested or mixed evidence is still evidence: answer it (0 if it points both ways), never
null. A person's best-known positions and controversies (what their record is
famous or criticised for, e.g. a policy of segregation, a military intervention, a signature law)
must be answered whenever the record exists; check them before finishing. Read the whole statement
list, not just its first part: before finishing, go through every statement still null once and
check it against the evidence you gathered. Before deciding a topic "matches no statement", search
the statement texts for its keywords (`grep -i <word>` in the statements file). For a living person,
"suggests" or "seems to" is not evidence: answer only from what they said or did.

**Source priority.** Every answer must be traceable: a reader can open the cited source and see the
position there. Judging whether a secondhand outlet is reliable or biased is not something to rely
on, so evidence is ranked by kind. Answer from the highest tier that has evidence; where tiers
disagree, the higher tier wins.
1. **Primary record:** laws signed, votes, orders, official acts, court records, cited from the
   document itself.
2. **Own words:** speeches, interview transcripts, books, letters, op-eds, posts, party programmes
   they led, cited from the original. Used only where tiers 1 and 3 have no record on
   the statement (record over words, above).
3. **Secondhand report of the record:** a press, NGO or scholarly report (a secondary source) stating
   that a vote, law, arrest, election result or other act happened. Where it exists, tier 2 is left out:
   a ruler's pro-democracy speeches don't outweigh reported arrests of opponents. A scholarly
   reference work or biography stating their views (AUDIT_RULES.md, section 2) is tier 3 too.
4. **Ancient or attributed accounts:** for figures whose own words and records don't survive, the
   oldest surviving source reporting what they said or did (Plato, Suetonius, the sutras,
   collected sayings, a contemporary biographer), cited as that source, not a modern summary.
5. **Secondhand account of views, and tertiary compilations:** a reporter's paraphrase of what
   someone thinks; and Wikipedia, OnTheIssues and similar compilations, for views and record alike.
   Never evidence on its own: use it only to find tiers 1-4 (follow its citations to the report or
   document and cite that, checking the original as AUDIT_RULES.md, section 2 says). If nothing
   better turns up, the answer is null.

Cosponsoring or voting for a bill shows support for the bill, not for every way a statement could be
read.

## 3. Output format

```json
{
  "id": "{{id}}",
  "name": "{{name}}",
  "living": true,
  "role": "Short description, e.g. 'German chancellor (2005–2021)'",
  "summary": "Two or three neutral sentences on their political outlook, in your own words.",
  "wikipedia": "https://en.wikipedia.org/wiki/…",
  "sources": [
    { "id": "s1", "kind": "primary | scholarly | reference | program", "evidence": "action | words", "title": "…", "author": "…", "url": "https://…", "usedFor": "…" },
    { "id": "s2", "kind": "primary", "evidence": "words", "title": "<their book>", "url": "https://… (a page for the book)", "library": "<file name in the local library>", "usedFor": "…" }
  ],
  "booksNotUsed": [{ "file": "<file name in the local library>", "reason": "Why it isn't used, e.g. a critic's book that only names them." },
    { "gutenberg": ["<id>"], "reason": "…" }, { "urls": ["<Miller Center speech URL>"], "reason": "…" }, { "corpus": "voteview", "reason": "…" }],
  "notFound": [{ "work": "<a source looked for and not found>", "tried": [{ "where": "<place 1>", "how": "<what you searched>" }, { "where": "<place 2>", "how": "…" }] }],
  "answers": {
    "<statement id>": { "value": 1, "rationale": "…", "sources": ["s1"] },
    "<statement id>": { "value": null, "rationale": "", "sources": [] }
  },
  "notes": "Optional: changes of view over time, contested points."
}
```
