// PreToolUse guard for audit sessions (Brandon, 2026-11-29): a session learns its tools from their --help, not from
// their source. The shachtmanism session (2026-11-29) read scripts/*.js to get past three unclear messages, and the
// messages were what needed fixing; reading code costs a Haiku session its context and leads it into the internals.
// scripts/lane.js runs its Claude sessions with AUDIT_LANE=1; this hook then refuses a Read, Grep, Glob or Bash call
// that names the project's scripts/ or .claude/, the corpus tools (corpora/tools/), or a file in them by name.
// Running a tool (`node scripts/<tool>.js ...`, `node .../corpora/tools/<tool>.js ...`) is what it's for and passes, and so do
// heredoc bodies (answer text may say "Node.js"). Code the session writes itself, elsewhere, isn't refused.
// No env var, no effect. Codex doesn't read these hooks.
if (process.env.AUDIT_LANE !== "1") process.exit(0);
const fs = require("fs"), path = require("path"), os = require("os");
const ROOT = process.env.CLAUDE_PROJECT_DIR || path.join(__dirname, "..", "..");
const CORPUS_TOOLS = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora", "tools");
const DIRS = [path.join(ROOT, "scripts"), path.join(ROOT, ".claude"), CORPUS_TOOLS];
const list = (d) => { try { return fs.readdirSync(d); } catch { return []; } };
const SCRIPTS = new Set(list(path.join(ROOT, "scripts")).filter((f) => f.endsWith(".js")));
const TOOLS = new Set(list(CORPUS_TOOLS).filter((f) => f.endsWith(".js")));
const NAMES = new Set([...SCRIPTS, ...TOOLS, ...list(path.join(ROOT, ".claude", "hooks"))].filter((f) => /\.(js|mjs|cjs|py|sh|ts)$/.test(f)));
// A tool run, with its arguments up to the next pipe, ; or &.
const RUN = /\bnode\s+[^\s;&|]*?(?:scripts|tools)\/[\w.-]+\.js\b(?:[ \t]+(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s;&|<>]+))*/g;
const HEREDOC = /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g;
const DIR_NAMED = /(?:^|[^\w.-])(?:scripts|\.claude|tools)\/|(?:^|[\s"'=])(?:\.\/)?(?:scripts|\.claude)(?=[\s"';|&)]|$)/;
// Claude Code saves a long tool output to ~/.claude/projects/<session>/tool-results/ and tells the session to read it there:
// that is the session's own output, not code, so it passes (Brandon, 2026-11-29: "a session should be able to read the
// full output"; DIR_NAMED's .claude/ had refused it).
const OWN_OUTPUT = /(?:(?:\/home\/[^\/\s"']+|~|\$HOME|\$\{HOME\})\/)?\.claude\/projects\/[^\s"';|&)]*?\/tool-results\/[^\s"';|&)]*/g;
const inDirs = (p) => { const r = path.resolve(ROOT, p.replace(/^~(?=\/)/, os.homedir())); return DIRS.some((d) => r === d || r.startsWith(d + path.sep)); };
const named = (s) => (s.match(/[\w.-]+\.(?:js|mjs|cjs|py|sh|ts)\b/g) || []).find((n) => NAMES.has(n));

let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  let j; try { j = JSON.parse(input); } catch { return; }
  const t = j.tool_input || {};
  let hit = null;
  if (j.tool_name === "Bash") {
    const rest = String(t.command || "").replace(HEREDOC, (_, q, w, after) => after).replace(RUN, "").replace(OWN_OUTPUT, "");
    hit = DIR_NAMED.test(rest) ? (named(rest) || true) : named(rest);
  } else if (["Read", "Grep", "Glob"].includes(j.tool_name)) {
    // Grep's "pattern" is the text searched for, not a path.
    const paths = [t.file_path, t.path, t.glob, j.tool_name === "Glob" ? t.pattern : null].filter(Boolean).map(String).map((p) => p.replace(OWN_OUTPUT, "")).filter(Boolean);
    hit = paths.some(inDirs) || paths.some((p) => DIR_NAMED.test(p)) ? (named(paths.join(" ")) || true) : named(paths.join(" "));
  }
  if (!hit) return;
  // Named only for a script that has --help (lib.cli); a library like lib.js gets the general line.
  const hasHelp = (n) => { try { return /\bcli\(HELP/.test(fs.readFileSync(path.join(ROOT, "scripts", n), "utf8")); } catch { return false; } };
  const tool = typeof hit === "string" && SCRIPTS.has(hit) && hasHelp(hit) ? `\`node scripts/${hit} --help\``
    : typeof hit === "string" && TOOLS.has(hit) ? `\`node ~/.cache/political-ideology-atlas/corpora/tools/${hit} --help\``
    : "`node scripts/<tool>.js --help` (the corpus tools: `node ~/.cache/political-ideology-atlas/corpora/tools/<tool>.js --help`)";
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny",
    permissionDecisionReason: `The tools' code isn't part of the audit: each one explains itself. Run ${tool} ` +
      `for what it does and takes; audits/PROMPT_LANE.md, Tools, lists them.` +
      (j.tool_name === "Bash" ? " Nothing in this command ran: send the rest of it again without the part naming the code." : "") } }));
});
