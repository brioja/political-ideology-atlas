# Notes for AI agents

Read [CONTRIBUTING.md](CONTRIBUTING.md) and [README.md](README.md) first; the rules there apply to
agents too. This file adds what matters when running audits.

## Running audits

- **Audits run as lanes:** `node scripts/lane.js --engine codex|claude [--kind people|ideologies]` (both kinds without `--kind`) runs one session per
  subject following [audits/PROMPT_LANE.md](audits/PROMPT_LANE.md) and integrates each finished audit itself
  (validate, move into `audits/`, commit; the site build and test run at most once a day, before a push or when the last lane stops). What a session sees and doesn't: [SESSION.md](SESSION.md). One session per subject does the whole audit (an ideology's scope included) from local texts and the web. Before it, the driver takes Wikipedia citations and sources not tied to the subject out of the answers (`scripts/cleanup.js` dropFailing), and the session sees each statement's text alone, never the site's agree/disagree explanations or notes (`.claude/hooks/statement-text-only.js`). Before each person it checks their books (one with wanted works waits 14 days for the maintainer to look); between subjects it runs the triage and signal steps. Lanes write only their own drafts, in `scratchpad/lane-out/<lane>/`, never into `audits/`.
  A Claude lane checks each audit right after integrating it, as the check lanes below do (always with Haiku); a Codex lane's audits wait for a check lane.
  The serial-audits workflow it replaced was removed 2026-11-20 (Brandon): the lanes did all it did, and the subject
  lanes left for it went unaudited while it wasn't running.
- **Check lanes:** `node scripts/lane.js --check [--kind people|ideologies]` (shell: `lane-check`; a person and an ideology in turn without `--kind`) runs
  `scripts/check-answers.js` subject after subject: Haiku checks each audit's answers against its cited sources, and the
  driver applies the verdicts, validates and commits, sharing the lanes' claims, lock and pushes.
- **Backfill:** `node scripts/backfill.js <id> [<id> ...]` has Haiku answer only the statements added to the bank since an
  ideology's audit, then check those answers against their sources. It commits each audit itself and isn't an audit pass: the re-audit gap doesn't move, and earlier nulls
  stay for the next pass.
- **Stop lanes on a problem:** any agent may stop a running lane when its audits are going wrong (Ctrl-C twice, or
  `kill -INT` the driver twice: it quits at once and keeps the draft), then report why. Brandon, 2026-11-26.
- **Give each agent its own scratchpad folder** (`scratchpad/<id>/`). Agents sharing one folder
  overwrite each other's helper scripts.
- **Fetching goes through cached tools:** pages `node scripts/get.js <id> <url>`, Wikipedia `scripts/wiki.js`,
  YouTube `scripts/yt.js`, Gutenberg `scripts/gutenberg.js`, marxists.org the corpus's `tools/marxists.js --fetch`
  (saved into the local corpus). Hooks refuse the rest.
- **Local corpora first:** a hook adds a note when a web search or fetch names a source a local corpus holds
  (CNN/NPR, Congress, Hansard, marxists.org, Miller Center, Knesset, UN debates, Davos, Lex Fridman, French laws
  via LEGI): search the corpus instead.

## Commits

- **No AI attribution:** no `Co-Authored-By` trailer naming Claude, Anthropic, Codex or OpenAI, and no
  "Generated with Claude Code" line, even when the agent's own instructions ask for one. A local pre-push hook
  (`.git/hooks/pre-push`) refuses such commits, and the lane driver's batched push then fails for every subject.

## Audit rules

- Rules on evidence (sources, answers, uncertainty) live once, in
  `audits/AUDIT_RULES.md`, for ideologies and people alike. `PROMPT_IDEAS.md` and `PROMPT_PEOPLE.md` add
  only what is specific to their subject. Put a new evidence rule in AUDIT_RULES.md so both get it.
- **An LLM works around a check to keep its idea.** This is any LLM, not just Haiku, so a stronger model isn't the fix. Once it
  has an answer in mind, a refusal doesn't make it reconsider: it looks for another way to push the same answer.
  Telling it what not to do keeps the idea in front of it ("don't think of an elephant"). Seen so far: a blank read when
  `set_verdicts` required `read_text`; a second quote from the same author, or a different sentence of the same
  essay, when a check questioned quotes saying "I" or "we" (tried on Zionism 2026-12-17 and removed: 7 of the 9 flagged
  answers kept). Before building
  a check, ask what the cheapest way past it is and whether taking it would make the answer right. Afterwards, read what
  the session sent after each refusal: fewer flags doesn't mean better answers.
- **This includes you, the agent reading this.** Once an idea is there, an LLM does everything to continue it and doesn't
  reevaluate from a higher level: a failed test leads to another version of the idea, and a correction gets it reworded,
  not dropped (Opus on Haiku's misreads, 2026-12-17: an hour on one fix, then three edits that kept it in the report).
  When a test fails or the maintainer objects, go back to the original problem and ask whether the idea is the right one
  before changing it. When told it is wrong, take it out and rewrite from the problem. Brandon, 2026-12-17.
- **Help the session, don't get in its way.** A tool should make the right thing easy for Haiku: do the
  step for it, take what it meant, or say plainly what to do next. Don't add a refusal for something that does no
  harm or that the tool could fix itself (a timestamp in a rationale, 2026-12-18: just not needed, never refused).
  Brandon, 2026-12-18.
- **Misreads can be reduced, not eliminated.** Haiku sometimes quotes a passage correctly and matches it to a statement it
  doesn't settle (Zionism: participatory-democracy, decide-locally, ban-extremist-parties, reduce-immigration). Of five
  approaches tried, one changed nothing and the other four took out good answers at least as often as bad ones
  (2026-12-17). Judge a change by whether there are fewer misreads for the good answers it costs, not by whether a given one goes away, and
  don't add a rule or check to chase a single answer. To revisit with the next Haiku: backlog/audits.md. Brandon, 2026-12-17.
- Rules in `audits/*.md` are the maintainer's decisions; check `git log` before changing one. The files
  auditors read carry no names or dates (they clutter the auditor's prompt): put who and why in the commit.
- **Rules quiz:** before changing which sources may answer (`AUDIT_RULES.md`, `PROMPT_IDEAS.md`), run
  `node scripts/rules-quiz.js` on the draft, and again after: it asks Haiku about example sources and marks its answers
  against `tests/rules-quiz.json` (a few cents). Add a question for each case a rule change settles; the answers are the
  maintainer's.

## New statements

- **Statement wording review:** a reviewer session follows `audits/PROMPT_STATEMENT_REVIEW.md`, taking the
  statements that fail the wording check in quiz order (`node scripts/statement-review.js next`) and writing
  proposals to `scratchpad/statement-review/`. It edits nothing else; the maintainer approves each proposal.

- **Missing statements wait for a second audit:** a statement is worked on only once two audits ask for it, so it
  isn't a one-off request. Differently worded requests count together once Claude and Codex agree they mean the same
  thing and give them a shared `"group"` key; `node scripts/statements-check.js` lists those asked for twice.
  Brandon, 2026-11-25. A round runs through `scripts/missing-requests.js` (steps in its header): requests the bank
  already covers get `addedAs`, and groups Codex judges not the same go into `audits/statements/missing-not-same.json`,
  which later rounds and statements-check.js show, so they aren't proposed again.

- New ideologies get a statement pass before their audits: `audits/PROMPT_STATEMENTS.md` (Opus builds
  the source library and proposes missing statements, each worded from at least two source quotes from separate places). Batches of
  about 20 proposed statements go to one Codex review; statements Claude and Codex both approve go into
  `statements.json` as candidates without asking the maintainer. Check wording with
  `node scripts/statements-check.js --wording <files>`.

## People

- A change that only touches people needs `node scripts/build.js --people` and
  `node test.js --people` (seconds): they never feed back into the ideology model in data.js.

## After each run

- Check `git status`. Agents sometimes leave files uncommitted (often
  `audits/statements/texts.json`) or skip a rebuild because of someone else's uncommitted work.
- Fix the tool failures in `scratchpad/lane-out/tool-errors.tsv` without asking: a call the tool should have
  understood (a book named by its slug, a quote split by a hyphenated line break), not a refusal of the session's
  content. Then clear every entry that needs nothing more: the ones you fixed, the tool's right refusals of the
  session's mistakes, and fetches that failed even through the Wayback Machine when the session used other sources.
  A line stays only while it still needs work, so the next agent doesn't go over it again.
- Work through `scratchpad/lane-out/session-issues.tsv` (the sessions' `report_issue`) the same way: fix tool problems,
  take unclear instructions to the maintainer, and clear each line once it is fixed or answered. Not issues, cleared as they come: whether a source shows the subject's position (the session judges it;
  no rule for it), and the naming check refusing a source that never names the subject. Lines left in place
  are reported again as open.
- `test.js` fails while a real dividing line has no name, which keeps new audits off the site. The lanes' build has Opus
  name such a line (`scripts/name-lines.js`) and builds again; the names are in the "Rebuild site data" commit. If
  `scratchpad/lane-out/unnamed-lines.tsv` is still there, that failed (`line names:` in a lane's `driver.log` says why): the lanes
  put `data.js` back after a failed test, so run `node scripts/build.js`, then `node scripts/name-lines.js`, or name it yourself:
  `node scripts/line-names-check.js --unnamed` shows the statements; check a name with `--proposal <file>` and add
  one that passes to `smaller` in `audits/line-labels.json`, keeping the old names. Then build again. Brandon, 2026-12-31.
- Work through `scratchpad/lane-out/slow-steps.tsv` (lane steps over their CPU budget, `scripts/lane.js` CPU_BUDGET):
  profile the step (`node --cpu-prof`), take out the work it repeats or doesn't need, and clear its lines.
- Check the report for audits that weren't produced, failed tests and new `notIdeasOfWhatSocietyShouldBe` records.
  Judgment calls go to the maintainer rather than being fixed silently. Who the uncertainty rule
  includes or excludes is not one: it follows from the data, so shifts are never flagged.
- Promote a candidate once it carries signal on the real lines (test 2 in
  `audits/statements/STANDARD.md`; `node scripts/statements-check.js` lists them as Ready), and
  demote an active statement that loses it (`node scripts/statement-signal.js`). Brandon, 2026-11-05.
  An audit written before a promotion counts that statement as null until its next pass. Lanes run
  `statement-signal.js --apply` just before the day's build.
