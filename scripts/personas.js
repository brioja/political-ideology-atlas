// Haiku answers every statement as six well-known kinds of believer (Brandon, 2026-12-15), to see whether the quiz gives
// each the family of ideologies you'd expect. Its answers are a guess at what such a person would say, not a baseline:
// scripts/regression.js replays the quiz on them and lists each one's top matches, to read as a family. Close
// relatives cluster, so which of them comes first (Scientific communism or Marxism–Leninism) isn't a miss.
//   node scripts/personas.js            answer again, two sessions per persona (about $0.10)
// Saved by statement id in audits/regression-personas.json; a statement added since is "No opinion" until the next run.
// Full ideologies only: green, racist and monarchist were tried and dropped.
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn } = require("child_process");
const { ROOT } = require("./lib");
const FILE = path.join(ROOT, "audits", "regression-personas.json");
const MODEL = "claude-haiku-5-5";
const RUNS = 2;
// What Haiku is asked to be.
const PERSONAS = {
  conservative: "a conservative",
  libertarian: "a libertarian",
  communist: "a communist (Marxist-Leninist)",
  fascist: "a fascist",
  anarchist: "an anarchist",
  centrist: "a political moderate, a centrist",
};

function ask(who, questions) {
  const prompt = `Answer a political questionnaire the way ${who} would: a typical, sincere one. Judge each statement on its own.
Scale: 2 strongly agree, 1 agree, 0 neither agree nor disagree, -1 disagree, -2 strongly disagree, x no opinion (they wouldn't know or care about it).
Output one line per statement, "number: answer", for all ${questions.length}, and nothing else.

${questions.map((q, i) => `${i + 1}. ${q.text}`).join("\n")}`;
  const env = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: "false", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" };
  delete env.AUDIT_LANE;
  return new Promise((done, fail) => {
    const p = spawn("claude", ["-p", "--model", MODEL, "--system-prompt", "You fill in questionnaires in character, to test a political quiz.",
      "--tools", "", "--strict-mcp-config", "--output-format", "json"], { env, cwd: os.tmpdir(), timeout: 540000 });
    let out = "", err = "";
    p.stdout.on("data", (d) => { out += d; });
    p.stderr.on("data", (d) => { err += d; });
    p.stdin.on("error", () => {});
    p.stdin.end(prompt);
    p.on("error", fail);
    p.on("close", () => {
      let reply;
      try { reply = JSON.parse(out); } catch { return fail(new Error((err || out).slice(0, 300))); }
      const answers = {};
      for (const [, i, v] of (reply.result || "").matchAll(/^\W*(\d+)[.:]\s*([+-]?[012]|x)\b/gim)) if (questions[i - 1]) answers[questions[i - 1].id] = /x/i.test(v) ? null : +v;
      const missing = questions.length - Object.keys(answers).length;
      if (missing) return fail(new Error(`${missing} unanswered: ${String(reply.result).slice(0, 200)}`));
      done({ answers, cost: reply.total_cost_usd || 0 });
    });
  });
}

async function main() {
  const { QUESTIONS } = require(path.join(ROOT, "data.js"));
  const jobs = Object.keys(PERSONAS).flatMap((k) => Array.from({ length: RUNS }, (_, i) => [k, i]));
  const runs = await Promise.all(jobs.map(([k]) => ask(PERSONAS[k], QUESTIONS)));
  const saved = { model: MODEL, answers: Object.fromEntries(Object.keys(PERSONAS).map((k) => [k, []])) };
  jobs.forEach(([k, i], j) => { saved.answers[k][i] = runs[j].answers; });
  fs.writeFileSync(FILE, `${JSON.stringify(saved, null, 1)}\n`);
  console.log(`Saved ${jobs.length} sets of answers ($${runs.reduce((t, r) => t + r.cost, 0).toFixed(2)}).`);
}
module.exports = { FILE };
if (require.main === module) main().catch((e) => { console.error(e.message); process.exit(1); });
