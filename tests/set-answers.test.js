// set-answers.js refuses an answer validate.js would fail at the end (scripts/answer-checks.js; Brandon, 2026-12-15).
//   node tests/set-answers.test.js        (also run by test.js)
"use strict";
const assert = require("assert"), fs = require("fs"), os = require("os"), path = require("path");
const { spawnSync } = require("child_process");
const lib = require("../scripts/lib");
const [A] = lib.activeStatements().map((s) => s.id);
const dir = fs.mkdtempSync(path.join(os.tmpdir(), "set-answers-")), draft = path.join(dir, "no-such-subject.json");
const SOURCES = [
  { id: "s1", kind: "primary", evidence: "action", title: "Roll call", url: "https://example.org/a" },
  { id: "s2", kind: "primary", evidence: "words", title: "Interview", url: "https://example.org/b" },
  { id: "s3", kind: "reference", evidence: "words", title: "Wikipedia", url: "https://en.wikipedia.org/wiki/Example" },
  { id: "s4", kind: "reference", evidence: "words", title: "OnTheIssues", url: "https://www.ontheissues.org/x.htm" },
];
let n = 0;
function run(row, people, re) {
  const before = JSON.stringify({ id: "no-such-subject", sources: SOURCES, answers: {} });
  fs.writeFileSync(draft, before);
  const r = spawnSync("node", [path.join(__dirname, "../scripts/set-answers.js"), draft, "-", ...(people ? ["--people"] : [])], { input: `${A}\t${row}\n`, encoding: "utf8" });
  if (re) { assert(r.status === 1 && re.test(r.stderr), `${row}: expected a refusal matching ${re}, got ${r.status}:\n${r.stderr}${r.stdout}`); assert.strictEqual(fs.readFileSync(draft, "utf8"), before, `${row}: refused, so nothing is written`); }
  else { assert.strictEqual(r.status, 0, `${row}: expected it written, got:\n${r.stderr}`); assert(JSON.parse(fs.readFileSync(draft, "utf8")).answers[A], `${row}: written`); }
  n++;
}
try {
  for (const people of [false, true]) {
    run("1\ts2\tStates in the interview that this is right.", people);
    run("null\t\t", people);
    run("1\ts2\tStates it in the interview, as s1 also shows.", people, /rationale names s1/);
    run("1\ts2\tInferred from the aims set out in the interview.", people, /mentions inference/);
    run("1\ts2\tThere is no record of a position on this one.", people, /no evidence of this position/);
    run("1\ts3\tThe article gives this as the position held.", people, /a Wikipedia article/);
    run("1\ts4\tThe page lists this as the position held.", people, /OnTheIssues is only/);
  }
  run("null\ts1\t", true, /null cites an action \(s1\)/);
  run("0\ts1\tSaid it was wrong but signed it into law anyway.", true, /sets words/);
  run("0\ts2\tThe interview said one thing and the law enacted another.", false);
} finally { fs.rmSync(dir, { recursive: true, force: true }); }
console.log(`set-answers checks: ${n} cases pass.`);
