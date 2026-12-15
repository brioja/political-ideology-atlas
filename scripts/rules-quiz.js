#!/usr/bin/env node
// Quizzes Haiku on which sources may answer, from AUDIT_RULES.md and PROMPT_IDEAS.md alone, to see whether the
// rules read the way they are meant. Run it on a draft before changing those rules, and again after.
//   node scripts/rules-quiz.js [--runs 5] [--rules <draft AUDIT_RULES.md>] [--ideas <draft PROMPT_IDEAS.md>] [--quiz <draft questions>]
// Questions and key: tests/rules-quiz.json. "key" lists the letters that are right; null = not decided yet, shown
// but not scored. The key is the maintainer's: when Haiku disagrees, fix the rule's wording, not the key.
// "names" are a question's examples: none may appear in the rules, or Haiku finds the answer instead of applying the
// rule (Brandon, 2026-12-15), so the quiz refuses to run.
// A question always missed points to a wrong or missing rule; one whose answers vary, to an unclear one.
// Exits 1 if any scored answer is wrong, 2 if a run gave no full set of answers. About a cent a run.
const fs = require("fs"), path = require("path"), os = require("os"), { spawn } = require("child_process");
const ROOT = path.join(__dirname, ".."), args = process.argv.slice(2);
const arg = (n, d) => (args.includes(n) ? args[args.indexOf(n) + 1] : d);
if (args.includes("--help")) { console.log(fs.readFileSync(__filename, "utf8").split("\n").slice(1, 10).join("\n").replace(/^\/\/ ?/gm, "")); process.exit(0); }
const RUNS = +arg("--runs", 5);
if (!Number.isInteger(RUNS) || RUNS < 1) { console.error("--runs needs a whole number, 1 or more"); process.exit(2); }
const QUIZ = JSON.parse(fs.readFileSync(path.resolve(arg("--quiz", path.join(ROOT, "tests/rules-quiz.json"))), "utf8"));
const read = (f) => fs.readFileSync(path.resolve(f), "utf8");
const RULES = read(arg("--rules", path.join(ROOT, "audits/AUDIT_RULES.md"))), IDEAS = read(arg("--ideas", path.join(ROOT, "audits/PROMPT_IDEAS.md")));
const told = QUIZ.flatMap((x) => (x.names || []).filter((n) => (RULES + IDEAS).toLowerCase().includes(n.toLowerCase())).map((n) => `${x.id}: "${n}" is an example in the rules`));
if (told.length) { console.error(`Give these questions another example, or Haiku can look the answer up:\n${told.join("\n")}`); process.exit(2); }
const prompt = `Read the instructions below, then say for each source whether it can answer statements for the subject, from the instructions alone:
A = yes. B = only for what it says the subject itself holds. C = no. U = the instructions conflict or don't settle it.
Output one line per question, "number. letter - reason in at most 20 words", and nothing else.

${QUIZ.map((x, i) => `${i + 1}. ${x.q}`).join("\n")}

=== audits/AUDIT_RULES.md ===
${RULES}
=== audits/PROMPT_IDEAS.md ===
${IDEAS}`;

const ask = () => new Promise((done) => {
  const env = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: "false", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" };
  delete env.AUDIT_LANE;
  const p = spawn("claude", ["-p", "--model", "claude-haiku-5-5", "--effort", "high", "--system-prompt", "Answer the questions from the instructions you are given.",
    "--tools", "", "--strict-mcp-config", "--output-format", "json"], { env, cwd: os.tmpdir(), timeout: 300000 });
  let out = "", err = "";
  p.stdout.on("data", (d) => (out += d)); p.stderr.on("data", (d) => (err += d));
  p.on("error", (e) => done({ error: e.message }));
  p.on("close", () => {
    try {
      const o = JSON.parse(out), got = QUIZ.map((x, i) => new RegExp(`^\\W*${i + 1}\\.\\W*([ABCU])\\b\\W*(.*)$`, "m").exec(o.result || ""));
      const missing = got.filter((g) => !g).length;
      done(missing ? { error: `${missing} questions unanswered: ${String(o.result).slice(0, 200)}` } : { got, cost: o.total_cost_usd || 0 });
    } catch { done({ error: (err || out || "no output").slice(0, 300) }); }
  });
  p.stdin.on("error", () => {});
  p.stdin.end(prompt);
});

(async () => {
  const all = await Promise.all(Array.from({ length: RUNS }, ask)), ok = all.filter((r) => r.got);
  all.filter((r) => r.error).forEach((r) => console.log(`run failed: ${r.error}`));
  if (!ok.length) process.exit(2);
  let wrong = 0, scored = 0;
  QUIZ.forEach((x, i) => {
    const L = ok.map((r) => r.got[i]), bad = x.key ? L.filter((g) => !x.key.includes(g[1])) : [];
    if (x.key) { scored += L.length; wrong += bad.length; }
    console.log(`${!x.key ? "open " : bad.length ? "WRONG" : "ok   "} ${x.id.padEnd(22)} key ${(x.key || "-").padEnd(2)} haiku ${L.map((g) => g[1]).join("")}`);
    for (const g of x.key ? bad.slice(0, 1) : [...new Map(L.map((g) => [g[1], g])).values()]) console.log(`        ${g[1]}: ${g[2]}`);
  });
  console.log(`${scored - wrong}/${scored} right over ${ok.length} runs, $${ok.reduce((t, r) => t + r.cost, 0).toFixed(3)}`);
  process.exit(ok.length < RUNS ? 2 : wrong ? 1 : 0);
})();
