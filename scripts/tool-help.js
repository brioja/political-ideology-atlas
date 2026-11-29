// The tools audit sessions run explain themselves through --help (Brandon, 2026-11-29: sessions that lost a tool's
// usage to compaction read its source instead). Each tool's help text (lib.cli) is the only copy of its usage; this
// script writes the Tools section of audits/PROMPT_LANE.md from it and checks that it holds:
//   node scripts/tool-help.js           check (test.js runs this); exits 1 with what is wrong
//   node scripts/tool-help.js --write   rewrite the Tools section of audits/PROMPT_LANE.md from the tools' --help
// Checks: every `node scripts/<x>.js` a session is told about is a tool here (or the driver's own, NOT_TOOLS); each tool
// calls lib.cli, answers --help with exit 0, lists every option it reads, and its help names each one; the Tools
// section matches the help of the tools listed in it.
const fs = require("fs"), path = require("path");
const { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
const PROMPT = path.join(ROOT, "audits", "PROMPT_LANE.md");
// In the order the Tools section lists them.
const IN_TOOLS = ["passages", "check-quotes", "set-fields", "wiki", "set-answers"];
// Named in other session-facing files (AUDIT_RULES.md, the hooks' notes).
const OTHER = ["get", "yt", "gutenberg"];
const TOOLS = [...IN_TOOLS, ...OTHER];
// Named to sessions, but not theirs to learn from --help: validate.js and lane.js are the driver's (a lane refuses
// validate.js, .claude/hooks/no-validate-in-lane.js); statements-check.js is the maintainer's, and the one use a session
// has for it, --wording, is given in full in audits/PROMPT_IDEOLOGIES.md section 6.
const NOT_TOOLS = ["validate", "lane", "statements-check"];
// What a session reads: the prompts, its system prompt, the driver's messages and the hooks' notes.
const SESSION_FILES = ["audits/PROMPT_LANE.md", "audits/AUDIT_RULES.md", "audits/PROMPT_IDEOLOGIES.md", "audits/PROMPT_PEOPLE.md",
  "scripts/lane-system-prompt.md", "scripts/lane.js", ...fs.readdirSync(path.join(ROOT, ".claude", "hooks")).map((f) => `.claude/hooks/${f}`)];

const help = (t) => execFileSync("node", [path.join(__dirname, `${t}.js`), "--help"], { encoding: "utf8", timeout: 20000 });
const section = () => IN_TOOLS.map((t) => help(t).trimEnd()).join("\n");
const TOOLS_RE = /(## Tools\n\n)((?:[-\s] .*\n|  .*\n)+)/;

function problems() {
  const out = [];
  const named = new Set();
  for (const f of SESSION_FILES) {
    const p = path.join(ROOT, f);
    if (fs.existsSync(p)) for (const m of fs.readFileSync(p, "utf8").matchAll(/node scripts\/([\w-]+)\.js/g)) named.add(m[1]);
  }
  for (const t of named) if (!TOOLS.includes(t) && !NOT_TOOLS.includes(t)) out.push(`scripts/${t}.js is named to sessions but isn't a tool in scripts/tool-help.js (give it lib.cli help and list it there)`);
  for (const t of TOOLS) {
    const src = fs.readFileSync(path.join(__dirname, `${t}.js`), "utf8");
    const call = src.match(/\bcli\(HELP, \[([^\]]*)\]\)/);
    if (!call) { out.push(`scripts/${t}.js doesn't call lib.cli(HELP, [options])`); continue; }
    const options = [...call[1].matchAll(/"(--[\w-]+=?)"/g)].map((m) => m[1]);
    let text;
    try { text = help(t); } catch (e) { out.push(`scripts/${t}.js --help failed: ${String(e.message).split("\n")[0]}`); continue; }
    if (!text.trim()) out.push(`scripts/${t}.js --help prints nothing`);
    for (const o of options) if (!new RegExp(`${o.replace(/=$/, "")}(?![\\w-])`).test(text)) out.push(`scripts/${t}.js: its help doesn't name ${o}`);
    // Options the tool reads itself: argv lookups, comparisons and the like.
    const read = new Set([...src.matchAll(/(?:includes|indexOf|flag|opt|startsWith|===)\(?\s*"(--[\w-]+=?)"/g)].map((m) => m[1]));
    for (const o of read) if (!options.includes(o)) out.push(`scripts/${t}.js reads ${o} but doesn't list it for lib.cli`);
  }
  const m = fs.readFileSync(PROMPT, "utf8").match(TOOLS_RE);
  if (!m) out.push("audits/PROMPT_LANE.md has no Tools section of bullets");
  else if (m[2].trimEnd() !== section()) out.push("audits/PROMPT_LANE.md's Tools section differs from the tools' --help: run node scripts/tool-help.js --write");
  return out;
}

if (require.main === module) {
  if (process.argv.includes("--write")) {
    const s = fs.readFileSync(PROMPT, "utf8");
    if (!TOOLS_RE.test(s)) { console.error("audits/PROMPT_LANE.md has no Tools section of bullets"); process.exit(1); }
    fs.writeFileSync(PROMPT, s.replace(TOOLS_RE, (_, h) => `${h}${section()}\n`));
    console.log("wrote the Tools section of audits/PROMPT_LANE.md");
  }
  const p = problems();
  for (const x of p) console.error(x);
  process.exit(p.length ? 1 : 0);
}
module.exports = { problems };
