// Whether the matching gives the right results, for trying a change to it: run it before and after, and compare.
//   node scripts/regression.js
// Two checks (Brandon, 2026-12-17), each taking the quiz as the site asks it (the next-question selector until Done):
//  1. Adherents: someone who answers exactly as a shown ideology does should get that ideology first. Every shown
//     ideology is run. One whose answers run out before Done is counted apart: it has then given every answer the
//     ideology has, so it matches it almost by construction.
//  2. Haiku's personas (scripts/personas.js): each one's top matches are listed, to read as a family. Which member
//     comes first isn't a miss, and the answers are guesses, so nothing is scored.
// Nothing is compared with an earlier run: a match that moved isn't by itself better or worse.
const fs = require("fs");
const path = require("path");
const { ROOT, readJson, activeStatements } = require("./lib");
const { FILE: PERSONA_ANSWERS } = require("./personas");
const { QUESTIONS, IDEOLOGIES, MODEL, PLACEMENT } = require(path.join(ROOT, "data.js"));
const { modelFromParts, fitTo, nextQuestion, placementProgress } = require(path.join(ROOT, "pca.js"));
if (activeStatements().map((s) => s.id).join() !== QUESTIONS.map((q) => q.id).join()) {
  console.error("The statements changed since data.js was built: run a full build first.");
  process.exit(1);
}
// The shipped lines, as the page places everyone on them.
const shipped = modelFromParts(IDEOLOGIES, MODEL, PLACEMENT);

// The shown ideologies by fit (pca.js), closest first, or null when the answers don't give a place.
function rank(answers) {
  const d = fitTo(shipped, answers, shipped.ideologies);
  return d && shipped.ideologies.map((i, k) => ({ id: i.id, name: i.name, d: d[k] })).sort((a, b) => a.d - b.d || (a.id < b.id ? -1 : 1));
}

// The quiz answered from `view` (null = "No opinion"), until Done or until the answers run out. A "No opinion"
// doesn't change what the selector asks next, so those statements are passed over from the start.
function takeQuiz(view) {
  const answers = view.map(() => null), asked = new Set(view.flatMap((x, j) => (x == null ? [j] : [])));
  for (;;) {
    const next = nextQuestion(shipped, answers, asked);
    if (!next) return { answers, done: false };
    asked.add(next.q);
    answers[next.q] = view[next.q];
    if (placementProgress(shipped, answers) >= 1) return { answers, done: true };
  }
}

const runs = IDEOLOGIES.map((i) => {
  const { answers, done } = takeQuiz(i.profile), top = rank(answers);
  return { name: i.name, done, place: top ? top.findIndex((x) => x.id === i.id) + 1 : Infinity, first: top && top[0].name };
});
console.log("Adherents (own ideology first):");
for (const [label, rs] of [["reached Done", runs.filter((r) => r.done)], ["ran out of answers before Done", runs.filter((r) => !r.done)]]) {
  const within = (k) => rs.filter((r) => r.place <= k).length;
  console.log(`  ${label}: ${within(1)}/${rs.length} first, ${within(3)}/${rs.length} in the top 3`);
  for (const r of rs.filter((x) => x.place > 1)) console.log(`    ${r.name}: #${r.place}, behind ${r.first}`);
}

if (fs.existsSync(PERSONA_ANSWERS)) {
  console.log("\nHaiku's personas (top 6, to read as a family):");
  for (const [who, sets] of Object.entries(readJson(PERSONA_ANSWERS).answers)) sets.forEach((given, i) => {
    const { answers, done } = takeQuiz(QUESTIONS.map((q) => given[q.id] ?? null)), top = rank(answers);
    console.log(`  ${who} ${i + 1}${done ? "" : " (ran out before Done)"}: ${top ? top.slice(0, 6).map((x) => x.name).join(", ") : "no place"}`);
  });
}
