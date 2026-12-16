# What an audit session sees

An audit session is one headless Claude or Codex run that `scripts/lane.js` starts for one subject. It is
encapsulated: it is told what bears on its own work, including how its own context behaves, and nothing outside it.
This file lists what reaches it and what is kept from it. The reasons and their dates are in the code
comments named here. When you change what a session gets, change this file in the same commit.

Check here (or in the draft itself) before saying what a session saw. Don't reason it out from the published audit:
a later pass's draft is not a copy of it.

## What it sees

- **The driver's first message** (`START`):
  - follow `audits/PROMPT_LANE.md`;
  - for an ideology, first do `audits/PROMPT_IDEAS.md` sections 1 and 2 (scope, sources, aliases, key figure,
    key works);
  - then answer the statements in `<id>.statements.txt`, from the local texts and the web (`SEARCH`), writing each
    answer with set-answers.js as soon as a source states it (`ANSWER_RULE`).
- **Added to the first message when they apply:**
  - the ideology's other names, Wikipedia's redirects and its names in other languages, to search under, which
    count as aliases already (`otherNames`);
  - books downloaded on it (`fetchBooks`, `booksAtStart`);
  - the namesake's reference books (`namesakeBooks`);
  - a request for its color (`COLOR`);
  - the validate.js problems no script fixed (`prepNote`).
- **Later messages:**
  - `RESUME` ("go on where you left off"), also to the same session after a usage-limit wait or a driver restart
    (`<id>.session`), and the message a usage limit cut off, sent again in that session. A resumed session that
    writes nothing (draft, statements file and answers unchanged) is dropped once for a new one, which gets the
    first message (`written`);
  - `FIX`, with the validate.js errors left once the session marks the draft done. What still fails after the last
    fix round the driver removes itself, unseen by the session (`cleanup.js stripFailing`).
- **Its draft**, `scratchpad/lane-out/<lane>/<id>.json`, only through scripts: `set-fields.js --show` prints its
  fields, set-fields.js sets them and set-answers.js writes answers (for Claude, the tools show_draft, set_fields and
  set_answers; it has no other way to the file). It holds:
  - the audit's sources, aliases, key figure and key works;
  - an empty entry for each open statement, and no other answers.
- **`<id>.statements.txt`**: each open statement's id and text, by theme (`writeStatements`). The `statements` tool
  also prints the text alone of statements named by id, answered ones included, to re-check an answer's wording.
- **The files its messages point to**: `audits/PROMPT_LANE.md`, `audits/AUDIT_RULES.md`,
  `audits/PROMPT_IDEAS.md` or `audits/PROMPT_PEOPLE.md`.
- **Each tool's `--help`** (`lib.cli`): the tool's usage, the only copy of it. The Tools section of PROMPT_LANE.md is
  written from it (`scripts/tool-help.js`, checked by test.js).
- **For Claude only:**
  - `scripts/lane-system-prompt.md`, in place of Claude Code's own system prompt;
  - the hooks in `.claude/hooks/` that still apply to its tools: notes on WebSearch (a local corpus to search) and a
    reminder to write answers after 20 tool calls without a set_answers write (`write-answers-reminder.js`, which
    gives the tool's usage).

## What it doesn't see

- **Answers that pass today's rules.** They are kept aside in `.settled/<id>.json` while the session runs and put
  back afterwards (`hideSettled`, `restoreSettled`). The session neither reads nor rechecks them; only validate.js
  does. A fault validate.js has no check for passes through every later pass unchanged.
- **Its own answers, once written.** `set-answers.js` puts each answer the session writes with those kept aside, so
  it leaves the draft; writing the statement again replaces it, until the pass ends, driver restarts included
  (`.settled/<id>.wrote.json`). A null it wrote stays answered across a restart; an answer it wrote that a check
  nulls before the restart comes back open. The sources the kept-aside answers cite are
  kept aside too (`.settled/<id>.sources.json`): the session can remove one from the draft, and the driver puts it
  back for the kept-aside answers that cite it.
- **The driver's fields.** `auditor` and `passes` (which models audited the subject, itself included), `rules`,
  `auditedAt` and `reviews` (the nulling sweeps run on the audit) are kept aside in `.settled/<id>.pass.json` while
  it runs, fix rounds included, and put back by the driver, which records the session's model (`hidePass`,
  `restorePass`, `exceptGap`). validate.js accepts a lane draft without them, checking it as today's pass under
  today's rules.
- **From the published audit, in a later pass** (`seedLaterPass`):
  - its scope, notes, summary, further reading and the reasons for its nulls, which are deleted;
  - its missing statements, kept aside in `.settled/<id>.missing-statements.json` and added back ahead of the
    session's own when the driver integrates the pass (`earlierRequests`);
  - answers citing Wikipedia, which are nulled, and the Wikipedia sources themselves (`cleanup.js dropWikipedia`).
- **Answers that fail a check before the session** (`prepare`). Each is nulled, so it reaches the session as an open
  statement:
  - an answer citing a source validate.js can't tie to the subject, whatever else it cites (`cleanup.js dropFailing`,
    `drop-source.js --null-all`);
  - an answer validate.js fails for any other reason (`cleanup.js nullFailing`), for example a rationale naming a
    source the answer doesn't cite.
- **Wikipedia sources it adds.** After the session, before validate.js, they are removed with the answers citing them
  (`cleanup.js nullFailing`, `dropWikipedia`), so a fix round never hears of them. So are aliases it lists with
  the reason REDIRECT or TRANSLATION, Wikipedia's own names, which count already (`dropListedWikipediaNames`).
- **The site's agree/disagree explanations and notes for each statement.**
  Claude's read_text can't reach `statements.json` or `data.js` (not in what it reads, below); for Codex,
  `.claude/hooks/statement-text-only.js` would refuse them, but Codex doesn't read hooks. The wording of its missing statements isn't checked in the audit: Opus and Codex settle
  it in the statement pass.
- **The maintainer's context** (`ISOLATED`, `session`):
  - memory, `AGENTS.md` and `CLAUDE.md` (Codex keeps its global `~/.codex/AGENTS.md`);
  - Claude Code's default system prompt, and the "hasn't heard from you" reminder;
  - the maintainer's effort level (sessions run at high).
  - the 1M context window (Claude: `CLAUDE_CODE_DISABLE_1M_CONTEXT`).
- **Anything about other sessions:** what they did or will do, or that other answers exist.
- **The tools' code** (Claude only): read_text reads only the files under "It reads" below, not `scripts/`,
  `.claude/` or the corpus tools; each tool's description is its `--help`.
- **Tools beyond the audit's** (Claude only): the driver runs it with only the audit tool server and WebSearch (below),
  with no other MCP servers or claude.ai connectors (`--strict-mcp-config`, `ENABLE_CLAUDEAI_MCP_SERVERS`): no shell
  and no subagents, so it does the whole audit itself, on its own model.
- **What it can't search, and the tools particular sites need.** `get.js` and the fetch hook print the tool to use
  when a session reaches for such a site.

## Its tools (Claude)

A Claude session has `scripts/audit-tools.js`, an MCP server bound to the subject and its draft, and WebSearch, in
place of the shell and file tools (`sessionOnce`). Then:

- **Its tools** are the audit scripts by name (passages, set_answers, set_fields, show_draft, check_quotes, fetch_page,
  wikipedia, youtube, gutenberg, tie_source, drop_source, corpus), `statements`, `read_text`, `notes`, `mark_done`,
  `report_issue` and, for an ideology with no color, `set_color`. Each script tool's description is its `--help`.
- **It reads** only its saved sources, its helper folder, the corpora (the reference library included, which
  `reference/` names) and the docs in `DOCS`. The docs, the help texts and the scripts' output give commands as tool
  names (`toolNames`).
- **Its messages** name the draft, the statements tool and `mark_done` instead of paths (`DRAFT_REF`, `TOOLS_NOTE`),
  and its system prompt drops the working-directory and hooks sentence (`systemPrompt`).
- **What goes wrong** is logged: failed calls in `scratchpad/lane-out/tool-errors.tsv`, and what the session reports
  with report_issue in `scratchpad/lane-out/session-issues.tsv`.
- **Claude Code still adds** a line naming the Agent SDK, the account's email address in a reminder and an
  environment block; `--system-prompt-file` doesn't remove them.

## Check-answers sessions

`scripts/check-answers.js` runs a different session: it checks an audit's answered statements against the sources
each cites (`audits/PROMPT_CHECK_ANSWERS.md`). It is isolated as an audit session is (`ISOLATED`, the system prompt),
with no built-in tools at all, not even WebSearch, and `scripts/audit-tools.js` in check mode (`AUDIT_MODE=check`):

- **It sees** the answers left to check (statement text, value, cited sources, rationale; the `answers` tool), the
  audit's sources (show_draft) and their saved copies, the local corpora (read_text, passages, and the corpus tool,
  for sources whose saved copy is a dataset's landing page), its helper folder, and `PROMPT_CHECK_ANSWERS.md`,
  `AUDIT_RULES.md` and `PROMPT_IDEAS.md` or `PROMPT_PEOPLE.md`.
- **It writes** only verdicts (set_verdicts, `scripts/set-verdicts.js`): keep, change or null, each keep or change
  with a quote checked against the saved copy, or against the corpus records it looked up (`<id>.corpus.txt`).
- **It doesn't see** open statements, the web, the site's explanations, the driver's fields (`auditor`,
  `passes`, `rules`, `auditedAt`, `reviews`) or the earlier auditor's summary, notes, further reading and missing
  statements (`HIDDEN`).

## Backfill sessions

`scripts/backfill.js` runs an audit session (the lanes' tools, WebSearch and isolation) on one ideology for the
statements added to the bank since its audit:

- **It sees** what a later pass's session sees, but the statements tool lists only the statements the audit was never
  asked. Its message says the scope, aliases, key figures and key works are settled.
- **It doesn't see** the nulls from earlier passes, the driver's fields, or the earlier auditor's summary, notes,
  further reading and missing statements (`HIDDEN`).
- **What is kept** of its draft is the new answers and the new sources they cite; other changes to the draft are dropped.
- **A check session follows** (`scripts/check-answers.js --only`): as above, but it sees only the answers the backfill added.
