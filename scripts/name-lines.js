// Names the dividing lines no name in the bank fits, after a build: test.js fails while a real line has no name, and
// the site then keeps its last build. The lanes' build runs this when it leaves a line unnamed (scripts/lane.js
// buildAndCommit), inside the integrate lock and at most once per build, so only one runs at a time and at most once a
// day (Brandon, 2026-12-31).
//   node scripts/name-lines.js [--dry]    --dry prints the names and leaves audits/line-labels.json alone
// Opus gets each unnamed line's strongest statements, the naming rules and the names in use, and has no tools: it only
// answers with names. Each answer goes through line-names-check.js --proposal, and what that refuses goes back to it, up
// to ROUNDS times. Names that pass are added to `smaller` in audits/line-labels.json; build again to use them. It runs at
// idle priority, like the maintainer's claude-idle alias. Exits 0 when every line has a name, 1 when one still doesn't.
const { spawnSync } = require("child_process");
const fs = require("fs"), path = require("path");
const { ROOT, readJson, writeAtomic } = require("./lib");
const { END_CHARS, MAX_WORDS, TOP } = require("./line-names");
const DRY = process.argv.includes("--dry"), ROUNDS = 3, MINUTES = 5;
const LABELS = path.join(ROOT, "audits", "line-labels.json");
const PROPOSAL = path.join(ROOT, "scratchpad", "lane-out", "line-names-proposal.json");
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 26, ...opts });
const check = (...a) => run("node", ["scripts/line-names-check.js", ...a]);
const unnamedNow = (out) => (/; unnamed: ([\d, ]+)\./.exec(out) || [])[1];

const lines = check("--unnamed");
if (lines.status) { console.error(lines.stderr || lines.stdout); process.exit(1); }
if (!unnamedNow(lines.stdout)) { console.log("every line has a name"); process.exit(0); }
const count = unnamedNow(lines.stdout).split(",").length;
const file = readJson(LABELS);
const inUse = [...file.lines, ...(file.smaller || [])].map((s) => `${s.ends[0].name} / ${s.ends[1].name}`);

const PROMPT = `A political test finds the dividing lines that separate ideologies, and shows each line with a short name at each end, such as "Protectionism / Free trade". These have no name yet. A negative weight pulls toward the low end, a positive one toward the high end; the largest weights say most about the line.

${lines.stdout.trim()}

Name both ends of each. A name:
- says what the strongest statements at that end have in common, led by the very strongest, so someone placed there wouldn't be misled;
- is in plain words a casual test taker understands, neutral, and one its supporters would accept;
- is at most ${MAX_WORDS} words and ${END_CHARS} characters, in sentence case, one name and not a list.
"anchors" are the statement ids at that end the name rests on: 2 or 3 of those listed above, the strongest that fit the name.

Pairs already used for other lines, not to be repeated: ${inUse.join("; ")}.

Answer with only this JSON, one entry per unnamed line, the low end first:
{"smaller":[{"ends":[{"name":"...","anchors":["...","..."]},{"name":"...","anchors":["...","..."]}]}]}`;

const env = { ...process.env, ENABLE_CLAUDEAI_MCP_SERVERS: "false", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1" };
function ask(prompt, thread) {
  const r = run("systemd-run", ["--user", "--scope", "--quiet", "-p", "CPUWeight=idle", "-p", "IOWeight=1", "nice", "-n", "19",
    "claude", "-p", prompt, "--model", "opus", "--tools", "", "--strict-mcp-config", "--output-format", "json", ...(thread ? ["--resume", thread] : [])],
  { env, timeout: MINUTES * 60000 });
  if (r.status !== 0) throw new Error(`claude: ${r.error ? r.error.message : (r.stderr || r.stdout).trim().slice(-300)}`);
  const out = JSON.parse(r.stdout);
  if (out.is_error) throw new Error(`claude: ${String(out.result).slice(0, 300)}`);
  return out;
}

try {
  let thread, prompt = PROMPT, cost = 0;
  for (let round = 1; round <= ROUNDS; round++) {
    const out = ask(prompt, thread);
    thread = out.session_id; cost += out.total_cost_usd || 0;
    let sets = null, why = "";
    try { sets = JSON.parse(out.result.slice(out.result.indexOf("{"), out.result.lastIndexOf("}") + 1)).smaller; } catch {}
    if (!Array.isArray(sets) || sets.length !== count) why = `The answer must be the JSON alone, with ${count} entr${count > 1 ? "ies" : "y"} in "smaller".`;
    else {
      sets = sets.map((s) => ({ ends: (s.ends || []).map((e) => ({ name: e.name, anchors: e.anchors })) }));
      fs.writeFileSync(PROPOSAL, JSON.stringify({ smaller: sets }, null, 2));
      const c = check("--proposal", PROPOSAL);
      fs.unlinkSync(PROPOSAL);
      if (c.status) why = (c.stdout + c.stderr).trim();
    }
    if (!why) {
      if (!DRY) { file.smaller = [...(file.smaller || []), ...sets]; writeAtomic(LABELS, JSON.stringify(file, null, 1) + "\n"); }
      console.log(`named ${sets.map((s) => `${s.ends[0].name} / ${s.ends[1].name}`).join("; ")} ($${cost.toFixed(2)}, ${round} round${round > 1 ? "s" : ""})`);
      process.exit(0);
    }
    console.error(`round ${round}: ${why}`);
    prompt = `The check refused that:\n${why}\n\nAn end's anchors must be among its ${TOP} strongest statements. Answer again with only the JSON, all ${count} of them.`;
  }
  console.error(`no names passed the check in ${ROUNDS} rounds`);
} catch (e) { console.error(e.message); }
process.exit(1);
