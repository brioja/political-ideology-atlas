# Audits

Audit work discussed but not started.

- **Remaining silence.** A one-off script (silence-to-null.js, 10-29; removed 2026-11-08, in git history) turned 56,931 "no doctrine" zeros into "no
  known position"; about 47,000 zeros remain, most of them real splits but roughly a third silence
  written with a "but" clause. Re-audits under `audits/AUDIT_RULES.md` (`"rules": 2`) pick these up.
- **Loosely placed shown ideologies.** After any re-audit wave, deepen the shown ideologies left close
  to the uncertainty rule's 50%, the most viewed first (Democracy, Hindutva, Christian nationalism, the
  Alt-right). Single-cause and national movements usually fail honestly; don't deepen those as a
  campaign.
- **"What it stands for" check** (pilot 2026-10-29: one Sonnet reader over the 50 most-viewed
  ideologies' six listed positions, about 59k tokens; it flagged the old Jewish secularism list
  correctly, so the method works, but flagged 45 of 51, many for one minor point). Leads it found,
  each to confirm before acting:
  - **Coatrack scope, re-audit candidates** (as Jewish secularism was): Stoicism (modern positions
    on ethnicity and religion instead of virtue, nature and reason); Egalitarianism (generic
    democratic positions instead of equal worth or equalising resources).
  - **Inferences shown as stated positions:** older audits mark some deductions from a general value
    `medium`, so they reach "What it stands for" (Technocracy's "schools should teach sex
    education", from "technocrats defer to expertise"). The parked inference review would lower
    these; it does affect what takers see after all.
  - **False alarms seen:** Lebensraum's racial segregation (sourced to Nazi occupation law) and
    other single minor flags. Run the full 628 (about 700k tokens) only with this in mind.
  - **Re-check, same 50 with the fixed wording:** a single run of the reader is noisy (54 of its
    first 112 flags weren't repeated). Flagged both times, so the firmest leads: Stoicism (5),
    Egalitarianism (3), Georgism (3: free-trade positions and an unrelated land-claims answer),
    Lebensraum (2: an "overseas territories" answer stretched from eastward settlement) and
    Technocracy (2: sex education deduced from "deference to experts"). These five are the re-audit
    candidates, as Jewish secularism was.
  - **Whole-catalog check** (2026-10-29, one Sonnet reader over all 628 lists, serially, after the
    wording fixes; full output in `scratchpad/beliefs-check-all/`, ranked in `summary.json`): 120
    ideologies have at least one flagged position on their current list (79 one, 32 two). Re-audit
    candidates, most flagged first:
    - **Coatrack scope or deductions across the list:** Soviet anti-Zionism (6 of 6: general Soviet
      state features), Budapest School (6 of 6: rejections deduced from anti-nationalism), Valencian
      nationalism (4: the Compromís coalition's wider politics), Right-wing antiglobalism (3: the
      wider right), Alter-globalization (3), Technolibertarianism (3), Indigenismo (3), Blaverism (3),
      Slovenian nationalism (3).
    - **Firm from the earlier runs** (flagged on wording since reworded, but the problem is in the
      audit): Stoicism, Egalitarianism, Georgism, Lebensraum, Technocracy.
    - **A possible wrong answer, not just a stretch:** Producerism lists foreign land ownership as
      allowed; the Populists opposed alien land ownership.
    Not checked by a second reader yet (`~/work/codex-beliefs-check.md` is ready for Codex); a single
    reader repeats only about half its flags, so confirm before re-auditing the one- and two-flag
    cases.
  - **Jewish secularism re-audit (8fe2108) has branch coatracks:** about a dozen of its answers rest on
    the American Society for Humanistic Judaism and JFASD alone (same-sex marriage, abortion,
    assisted dying, vouchers), which AUDIT_RULES.md now calls a coatrack unless other branches,
    Israeli secularists above all, are shown to share the position. It is off the site already, so
    this matters only if it is deepened again.
- **Nationalisms not yet re-audited may carry their main party's programme** (2026-10-30). Under rules 3 a
  nationalism's doctrine is its position on the nation; a carrying party's or government's wider programme
  is a coatrack (Valencian nationalism's old answers came from Compromís, Ethiopian nationalism's from Abiy's
  record). Honest re-audits leave most nationalisms short of the bar, so until all are redone, treatment
  differs by whether one has been re-audited. Re-audit them in turn, or decide another scope with Brandon.

- **Pro-Europeanism leans on European values (Brandon, 2026-11-14).** Its "Europeanism" sources (s10 Ostrowski,
  and s6 the Treaty on European Union as tied through it) are about European values, a separate catalog entry
  (`european-values`, not yet audited); the alias rested on Wikidata, and Wikipedia redirects "Europeanism" to
  European values. Pro-Europeanism fails the coatrack check until its next pass answers from its own defining
  sources. That material belongs to the European values audit.

## Source check: gaps it can't see (2026-11-05)

`scripts/coatrack-check.js` (run by validate.js) checks whole sources, not the passage an answer rests on.
Open gaps, to revisit (Brandon: "could be problematic, but it can be revisited"):
- **A named primary text passes for every answer.** Once a defining source names a text by title, any
  passage of it can answer anything, including parts unrelated to the ideology.
- **The right source, the wrong passage.** A source that discusses the ideology can still carry an
  answer from a passage where the author speaks for themselves or describes someone else's view (a
  scholar's own argument, critics' responses), not the ideology's position. Not a coatrack (no other
  ideology is involved). Animal rights' racial-segregation-law and racial-franchise answers (−2, medium) rest on
  Regan's apartheid premise against contractarianism, which AUDIT_RULES section 3 now says is not a
  position ("a premise is not a position", 2026-11-05): null them on the audit's next pass.
- **Self-naming once (2026-11-27, watch).** A primary text that names the ideology once ties itself (it was twice).
  This is a lower count, not a switch to evidence quotes as for key works and key figures. Keep it unless primary
  texts tied by a passing mention start carrying answers that aren't the ideology's. If they do, the fix would be a
  quote from the text itself.
- **A passing mention is enough (defining sources).** A defining source passes if it names the ideology once. A two-mentions
  floor for defining sources would filter this; primary texts got one on 2026-11-05.
- **The saved copy is trusted.** The check reads the agent's saved text, not the live page.
What would decide it: passage-level checking needs each answer to quote its passage (a new required
field, longer audits), so the check can confirm the quote is in the saved text and that its
surroundings discuss the ideology.

## Source check: filtered sources to look at (2026-11-05)

Answers in these audits rest on sources the coatrack check filters (`node scripts/validate.js <id>`
lists them), but the texts look like the ideology's own, missing a key figure, key work or alias
rather than coatracks. Left as they are; look again when the audit gets its next pass, or add
`keyFigures` / `keyWorks` / `aliases` with evidence if a defining source supports them.
- First-wave feminism: Seneca Falls Declaration, Mill's *Subjection of Women*, *History of Woman Suffrage*
- Asian values: Bangkok Declaration (on site; would leave if cleared)
- Dirigisme: Monnet's note to de Gaulle
- Christian Identity: its own sermons
- Greater Serbia: the Načertanije
- Esoteric neo-Nazism: Savitri Devi (Kaplan), Serrano interview
- Soviet anti-Zionism: *Caution: Zionism!*, Kichko's *Judaism Without Embellishment*
- Producerism: Populist platform, Knights of Labor, Weaver, Peffer, Powderly
- Two-nation theory: Iqbal's 1930 address
- Pashtun nationalism: "Pukhtun" Khudai Khidmatgar article, oath, ANP manifesto (on site; would leave if cleared)
- Ottomanism: the 1876 Constitution (on site; would leave if cleared)
- Borderline: Black feminism (Third World Women's Alliance statement), Laicism (2010 Constitutional Council ruling),
  Reactionary feminism, United Armenia, Greater Indonesia, Völkisch nationalism (Chamberlain, Class, Lagarde),
  Trans-exclusionary radical feminism (Women's Declaration, Jeffreys submission)

Cleared as coatracks on 2026-11-05 (answers resting only on those sources set to null): Moderate conservatism (SEP on conservatism, Burke; its "moderate reform" alias was descriptive), Arab nationalism
(Ba'th texts), Majoritarianism (Locke, Dicey), Elitism (Plato), Isolationism and Non-interventionism
(US founding texts), Christian communism (Winstanley), Northwest Territorial Imperative (general reports
on neo-Nazi groups), Ultraconservatism (a general source on conservatism), Postliberalism (Deneen,
Vermeule: its defining source never names them), Irish nationalism (no defining source names it).
- After the 2026-11-05 sourcing pass, still flagged (no source equates the alias, or names the text):
  Esoteric neo-Nazism ("Esoteric Hitlerism" equated only by Wikipedia; Devi, Serrano untied), Hungarian
  irredentism ("Greater Hungary"; Apponyi untied), Ultraconservatism (sources say "ultra-royalist", all 9
  stated answers rest on them), United Armenia (memorandum), Greater Indonesia (Yamin's BPUPK speech),
  Dirigisme (Monnet note), Producerism (Western Sydney thesis was a 403), Moderate conservatism (Kekes's
  book behind Cloudflare; its answers were cleared), Irish republican legitimism (s3 reference).
- **Thin later passes to look at (2026-11-24, to do 11-25).** Re-audits null whatever no defining source ties, often
  without first looking for the scholarship that would tie it. Shown 11-10, off the site now:
  - Monarchism (1 answer, 21 sources): Filmer, Bossuet, James I, Bagehot and Hegel nulled as untied; the
    notes say a second defining source naming Maurras's *Enquête sur la monarchie* restores about a dozen answers.
    It may still not reach every line (Brandon: he'd be surprised if it did).
  - Libertarian socialism (21 answers, 4 non-Wikipedia sources, none a book on it): Prichard et al., *Libertarian
    Socialism: Politics in Black and Red* (Palgrave, 2012) is on archive.org
    (https://archive.org/details/LibertarianSocialism). `books-to-look-for.js --ideologies` didn't list it: it
    only lists books an audit named in notFound, and this one named none. Idea: a book-download step that finds
    books on the ideology itself (scholarly monographs, edited volumes) before the pass, not only ones the
    audit asked for.
  - Also lighter: Republicanism (Federalist No. 51 untied), Neoconservatism (no scholarly literature used).
- **Check answers** (2026-11-28). Nothing re-reads an answer once it passes validate.js. A later pass sets it
  aside (`hideSettled`), and no check compares a rationale with what its source says. So an answer that misreads
  its source stays through every later pass, whichever model runs it. Found in the Haiku pass of Nazism
  (2026-11-28): of the 14 answers written that pass whose rationale admitted a gap ("not stated", "does not name …
  directly"), 11 held up on a stronger passage of the same sources. Three misread the passage:
  - elective-rulers +2 and direct-election-head-of-state +1 took the party's internal elections (Mein Kampf, point
    9) for the state's head of state, where point 10 calls the state's "crowning" "not of basic importance";
  - military-organisation-revolutionary-party +1 took the 1935 speech's comparison of Party and Army recruitment for
    military organisation.

  Haiku's own quiz answers on all three show it understood the statements, so the errors were in reading the
  sources. The feature: a pass (Sonnet or Opus) that reads each known answer's rationale against the cited text and,
  where they don't match, fixes the rationale and the answer from the sources (civilizing-tutelage's value stands on a
  stronger passage; the two head-of-state answers rest on point 10). Unlike the re-check after a rule change
  (decided-against.md), this is about answers misreading their sources under the current rules, which a re-audit
  never revisits. What decides it: how
  often answers misread their sources, measured on a sample across models before building it.

## 0s from qualifiers and re-weighing (parked 2026-12-12; revisit when the next Haiku, 5.6, is out)

Haiku builds 0s from one position and its own limit ("not all matters", "of the right kind", "ordinarily",
nonviolent-only revolution), from a passage on another question, or from a passage the earlier rationale already
weighed. The checks made 5 such 0s on Lebensraum and American imperialism and 6 on Pacifism (1 good, rest doubtful or
wrong); the passes make fewer. Looked at and set aside: smaller check sessions (0s need evidence across sources),
set_verdicts requiring read_text (a process check, worked around with a blank read), hiding the rationale (it's what
is checked), second Haiku readings (token cost), refusing 0s whose quotes sit close together (distance separates good
from bad poorly: scratchpad/split-rules/zero-dist.js over 85 check 0s). Open question first: does one passage
against two make a 0, or is evidence weighed? With that settled, set_verdicts could flag a 0 quoting only passages the
rationale already weighed.

## Misreads: right quote, wrong statement (parked 2026-12-17; revisit when the next Haiku, 5.6, is out)

Haiku quotes a passage correctly and matches it to a statement it doesn't settle. The aim is fewer of them, not none
(AGENTS.md, Audit rules). Zionism's examples: participatory-democracy, decide-locally, ban-extremist-parties,
reduce-immigration. With Haiku 5.5, asking again without the old answer took out none of the labelled answers; the four other
approaches took out 33-67% of the bad ones and 35-71% of the good ones (`count.js`). Asking the check session whose view each quote gives removed
one-person answers on Zionism but none on Indian nationalism, and refusing them got the quotes relabelled; a one-person
rule would also hit ideologies one person defines (Nazism lists no key figure or key work). Untested idea: the audit goes
from statement to text, so where the ideology is silent it finds the nearest sentence and takes that as a position.
With the new Haiku, rerun the labelled Zionism answers (12 bad, 17 good; labels are Claude's) and compare:
scratchpad/blind-read/ (`run.js`, `labels.zionism.json`; check runs in `check-runs/`).
Bad: participatory-democracy, abolish-division-of-labor, divinely-chosen-superior-people,
civilians-legitimate-targets, distribute-by-need, ban-extremist-parties, decide-locally, cultures-equal-different,
expand-nuclear, reduce-immigration, industrial-civilization-disaster, recognize-territorial-claims-from-conquest.
Good: jewish-state-israel, revive-national-language, class-struggle-under-socialism, historical-land-claim,
homeland-spiritual-bond, diaspora-return-right, rights-where-you-live, refugee-return, shared-state-rival-peoples,
national-rebirth, clerical-rule, women-suffrage, preserve-national-culture, public-natural-resources,
population-transfer, workers-nation, national-self-determination.
