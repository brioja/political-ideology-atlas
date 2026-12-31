# What counts as an ideology

An ideology is any set of political ideas of what society should be, whatever form it takes: a doctrine, a
movement, a slogan (the Fourteen Words), a label others use for it (woke) or a subculture's worldview
(incel). The four gates below decide which ones the test can place.

The catalog is built generously from data, and the bar for reaching the test is set by evidence,
not by anyone's judgement of which ideologies matter. An entry has to clear four gates in order.

## 1. Notable: in the catalog

An entry is in `audits/catalog.json` only if it meets both:

- **Its own English Wikipedia article.** The entry is named after the article's title and links the
  article itself. A redirect is never an entry: it is only another name of the article it lands on
  (Anarcho-communism → Anarchist communism, Tridemism → Three Principles of the People), counted
  among that entry's aliases, and a name that redirects to a broader or different topic (a parent
  ideology, a section, a person) isn't independently notable (test.js fails on
  an entry whose name or link is a redirect). An article
  about an ideology as held in one place ("Conservatism in Australia") is its own article: it is a set
  of ideas, audited from sources about it. A list ("List of …") isn't an entry; a
  history ("History of democracy", "LGBTQ history") records events: EVENT (section 2).
- **A source names it as an ideology.** Either Wikipedia's
  [List of political ideologies](https://en.wikipedia.org/wiki/List_of_political_ideologies)
  links it and Wikidata classes it as an ideology, political ideology or political philosophy, or
  as a direct subclass of one (Ecofeminism, a social movement under feminism); or one of Wikipedia's
  ideology sidebar templates or navboxes (the categories "Political ideology sidebar templates" and
  "Political ideology navigational boxes") links it, Wikidata classes it the same way, and a
  pre-check of the whole article finds it meets the definition of a political ideology (political
  ideas of what society should be, judged by its content, as in gate 2; `"source":
  "sidebar-template"` in the catalog); or the List links it but Wikidata files it elsewhere, and the same whole-article
  pre-check finds it meets the definition (`"source": "list-precheck"`); or a catalog ideology's
  article links it from its "See also" section or infobox "Ideology" row (or a party, movement or
  organization it links lists it in its own "Ideology" row), and its infobox, if it has one, is a
  movement, ideology, philosophy, religion or school of thought rather than a person, party,
  organization, state, event or work, it is not a disambiguation page, and the same whole-article
  pre-check finds it meets the definition (`"source": "wikipedia-links"`; run by
  `scripts/ideology-precheck.js`, with Haiku, and no form of the word "ideology" in what is sent); or a
  contributor suggests it. The pre-check's verdicts stand as they are, with no hand-picking in either direction.

Entries that land on the same article are one ideology, with no exceptions: the entry whose own
title is the article owns it (else the most viewed), and the others are removed from the catalog
(`scripts/lib.js` duplicateOf; test.js fails while one is left). Names are one to
many: an ideology has many names, and each name belongs to one ideology. A catalog entry's own name is
never another ideology's alias, and no alias is held by two ideologies (test.js).

The article is required because a quiz-taker matched to an ideology needs somewhere to learn more
about it. `scripts/ideology-candidates.js` applies this gate, and 12-month page views set the
audit order.

## 2. An ideology: passes the audit's first check

The audit (`audits/PROMPT_IDEAS.md`) records `notIdeasOfWhatSocietyShouldBe` instead of answers if the entry is:

- **something that has ideas but isn't a set of ideas:** a person, party, organization, state or group of states,
  government body (not a form of government), event, or claim that a hidden group or network secretly holds power or
  carries out a plot (`notIdeasOfWhatSocietyShouldBe.reason` PERSON, PARTY, ORGANIZATION, STATES, GOVERNMENT_BODY,
  EVENT, HIDDEN_POWER_CLAIM). The policies the believers or authors of such a claim want are their own, not part of it. An entry on one person's views ("Political positions of …",
  "Political views of …", "Political philosophy of …", "Religious views of …") is PERSON by its title, checked
  in code (`scripts/lib.js` notIdeasByTitle) without an audit, and a "History of …" or "Economic history of …" entry
  is EVENT the same way: the people side audits that person. An ideology named
  after them (Trumpism) is tied to the person but isn't them, and is audited; or
- **not political ideas of what society should be** (DOES_NOT_INCLUDE_IDEAS): its content holds none, shown by trying: the
  agent looked for answers to the statements in its defining sources and its critics (audits/PROMPT_IDEAS.md, first
  check) and found fewer than two,
  and it passes the code check: the entry's Wikipedia article (the whole page, cached) never says "ideas".
  `scripts/validate.js` rejects the reason otherwise, and the entry is audited in full.
  Notability and duplicates are gate 1, checked in code.

When in doubt, the entry is audited, and gate 3 decides on the evidence.

## 3. Comparable: shown in the test

An audited ideology is shown in the results, and helps define the axes, only if it **takes stated
positions on the questions the other ideologies answer**. That means enough stated answers (not `null`, and not
the marked inferences older audits hold) across the statements to place it on every one of the
test's dividing lines: no line its stated answers don't reach. How precise the place is doesn't decide it:
an uncertain line counts for less in a match. This is the same uncertainty rule people get
(`uncertainty` in `pca.js`; see the README).

An ideology that only speaks to one issue, or whose sources are silent on most statements, stays in the
audits but is left out of the test. Its distinctive positions can still enter the statement bank
through `missingStatements` (see `audits/statements/STANDARD.md`). Once statements that cover it
exist, it may pass.

## 4. Distinguishable: its own place in the results

Two ideologies are **indistinguishable** when they sit closer together on the dividing lines than
the placement uncertainty of someone who answered every statement: no set of answers could say
which of the two a quiz-taker is closer to. The one with more Wikipedia views stays in the test,
and the other is listed on its page ("Holds the same positions as …") with a link to its
Wikipedia article. `scripts/build.js` checks this on every build, so a new statement that
separates them brings both back.

