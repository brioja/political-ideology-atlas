// speaker-check.js: a primary text's "I" or "we" needs a second quote showing the position is the subject's (Brandon, 2026-12-17).
//   node tests/speaker-check.test.js        (also run by test.js)
"use strict";
const assert = require("assert"), fs = require("fs"), path = require("path");
const { spawnSync } = require("child_process");
const lib = require("../scripts/lib"), { sentence, speakers } = require("../scripts/speaker-check");
const ID = "no-such-subject-speaker-test", dir = path.join(lib.ROOT, "scratchpad", "sources", ID);
const TEXTS = {
  k: "The state will be neutral.\n\nI am a staunch supporter of kings, because these\nallow of a continuous policy. We shall elect no one. All land is held by my Empire. Examplism wants a king.",
  p: "It is good enough for me, provided we become the majority. Dr. Smith and I agree on tariffs. We all demand an iron wall. We Examplists demand free bread. Part I covers the trade unions here.",
  r: "The movement broadly backed an iron wall against its rivals. Others in it opposed any wall at all.",
};
const audit = { name: "Examplism", aliases: [], keyFigures: [], keyWorks: [{ title: "K", work: "k" }],
  sources: [["k", "primary"], ["p", "primary"], ["r", "scholarly"]].map(([id, kind]) => ({ id, kind, author: "A. Writer", title: id, url: `https://example.org/speaker-${id}` })) };
try {
  fs.mkdirSync(dir, { recursive: true });
  for (const [k, t] of Object.entries(TEXTS)) fs.writeFileSync(path.join(dir, `${k}.txt`), t);
  fs.writeFileSync(path.join(dir, "index.json"), JSON.stringify(Object.keys(TEXTS).map((k) => ({ file: `${k}.txt`, url: `https://example.org/speaker-${k}` }))));
  const s = speakers(ID, audit), who = (sid, q) => (s.flag(sid, q) || {}).who;
  assert.strictEqual(sentence(TEXTS.k, "allow of a continuous policy"), "I am a staunch supporter of kings, because these allow of a continuous policy.");
  assert.strictEqual(sentence(TEXTS.p, "agree on tariffs"), "Dr. Smith and I agree on tariffs.");
  assert.strictEqual(who("k", "allow of a continuous policy"), "I", "a clipped quote is read in its full sentence, key work or not");
  assert.strictEqual(who("k", "We shall elect no one"), undefined, "a key work's we is the subject's");
  assert.strictEqual(who("k", "held by my Empire"), undefined, "my marks no opinion");
  assert.strictEqual(who("p", "It is good enough for me"), "I");
  assert.strictEqual(who("p", "demand an iron wall"), "we");
  assert.strictEqual(who("p", "demand free bread"), undefined, "a sentence naming the subject");
  assert.strictEqual(who("p", "covers the trade unions here"), undefined, "a numeral");
  assert.strictEqual(who("r", "backed an iron wall"), undefined, "a defining source");
  assert.strictEqual(who("p", "words that are not there"), undefined);
  assert.strictEqual((speakers(ID, { ...audit, keyFigures: [{ first: "A.", last: "Writer" }] }).flag("p", "demand an iron wall")), null, "a key figure's text");
  const wall = { source: "p", quote: "We all demand an iron wall" }, back = { source: "r", quote: "broadly backed an iron wall" }, other = { source: "r", quote: "opposed any wall at all" };
  assert.match(s.problem([wall], 1), /speaks as "we".*We all demand an iron wall\./);
  assert.strictEqual(s.problem([wall, back], 1), null, "a second quote takes the flag away");
  assert.match(s.problem([wall, other], 0), /one for each side/);
  assert.match(s.problem([wall, back, other], 0), /from two sources/, "one source can't back both sides of a flagged 0");
  assert.strictEqual(s.problem([wall, { source: "k", quote: "Examplism wants a king" }, other], 0), null);
  assert.strictEqual(s.problem([back, other], 0), null, "nothing flagged");
  assert.strictEqual(s.problem([back], 1), null);
  // Both tools refuse it, and take it once backed.
  const [A] = lib.activeStatements().map((x) => x.id), draft = path.join(dir, `${ID}.json`);
  const run = (tool, input) => spawnSync("node", [path.join(__dirname, "../scripts", tool), draft, "-"], { input, encoding: "utf8" }).stdout;
  const write = (answers) => fs.writeFileSync(draft, JSON.stringify({ id: ID, ...audit, answers }));
  write({});
  assert.match(run("set-answers.js", `${A}\t1\tp\tThe text says "We all demand an iron wall".\n`), /not written.*speaks as "we"/);
  assert.match(run("set-answers.js", `${A}\t1\tp,r\tThe text says "We all demand an iron wall"; it was "broadly backed an iron wall against its rivals".\n`), /set 1 answer/);
  write({ [A]: { value: 1, sources: ["p", "r"], rationale: "x" } });
  const keep = (quotes) => run("set-verdicts.js", JSON.stringify([{ id: A, verdict: "keep", quotes }]));
  assert.match(keep([wall]), /Nothing written.*speaks as "we"/s);
  assert.match(keep([wall, back]), /1 verdict\(s\) written/);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log("speaker-check: all cases pass.");
