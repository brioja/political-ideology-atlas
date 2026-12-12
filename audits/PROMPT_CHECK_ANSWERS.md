# Check answers

`scripts/check-answers.js` runs this file in one session per subject. The session checks the answers an audit
already has against the sources each answer cites. It doesn't search for new sources, answer open statements or
edit the audit.

## For each answer

The answers tool lists each answer still to check: the statement, the answer's value (-2 strongly disagree to
+2 strongly agree), the sources it cites and its rationale. The rationale is the earlier auditor's claim about the
sources, not evidence: check it against what the sources say.

1. Find what the cited sources say on the statement: passages, searching the cited sources (`--in s1`), then
   read_text around what it finds. A short source can be read whole. A source whose saved copy is a dataset's
   landing page (roll calls on Voteview, the Congressional Record, the UN debates) holds its records in a local
   corpus: look them up with the corpus tool (the corpora's README.md, read with read_text, says which tool holds
   what). Quotes from what the corpus tool returned check like quotes from a saved copy.
2. Apply `audits/AUDIT_RULES.md` section 3 (Answers) and the subject's prompt (`PROMPT_PEOPLE.md` section 2 or
   `PROMPT_IDEAS.md` sections 3-4): decide what value, if any, the evidence that counts for the subject supports. For
   people, apply Record over words before deciding whether the evidence points both ways. In short:
   - A passage settles a statement when the statement says the same on the same question, says the opposite, or
     could not be true without contradicting what the passage states as the subject's position.
   - A general value (liberty, tolerance, democracy, progress, science) or the subject's overall outlook doesn't
     answer a specific statement.
   - Evidence for one part of the statement isn't evidence for the whole, unless it settles the whole claim (one
     counterexample disproves a claim about "all").
   - A premise or an example used to argue something else isn't a position.
   - ±2 only when the position is central or stated explicitly and forcefully.
   - 0 only in one of two ways, on the question the statement asks: a passage says the subject leans neither way, or
     two passages (from one source or two) lean opposite ways, each agreeing or disagreeing with the statement.
3. Write the verdict with set_verdicts:
   - `keep`: a passage in a cited source settles the statement at the answer's value. Give the passage as a quote
     (the source's exact words: the tool checks them against the saved copy). For a 0 from passages leaning opposite
     ways, quote one passage for each side.
   - `change`: a passage in one of the audit's sources settles it at another value, or at the same value when that
     source isn't one the answer cites. Give the value, the quote, and the new rationale as `note`: one or two plain
     sentences on what the source states. This includes a ±1 or ±2 that should be 0: when another passage in the
     audit's sources leans the other way on the same question, or says the subject leans neither way, change it to 0
     and quote one passage for each side (or the passage saying it leans neither way).
   - `null`: no passage in the cited sources settles it (for a 0: neither a passage saying it leans neither way nor a
     passage for each side). `note` says why: the rule it breaks, or what the sources say
     instead.

Write verdicts as you go, a few answers at a time: verdicts written are kept if your context is summarized. When the
answers tool lists none left, call mark_done and end your turn.
