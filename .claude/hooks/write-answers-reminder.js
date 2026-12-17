// PostToolUse note for audit sessions (Brandon, 2026-11-29): Haiku sessions researched first and wrote their answers
// late, so compaction and the usage limit lost what they had found (53 of 172 sessions on 2026-11-28/29 wrote
// nothing). The task message says to write each answer as soon as a source states it; this hook counts a session's
// tool calls since its last set-answers.js run and, every REMIND_EVERY calls without one, adds a note to the tool
// result. scripts/lane.js runs its Claude sessions with AUDIT_LANE=1; no env var, no effect. Codex doesn't read
// these hooks. The count lives in scratchpad/lane-out/.write-reminder/<session id>, so it survives a resume.
if (process.env.AUDIT_LANE !== "1") process.exit(0);
const fs = require("fs"), path = require("path");
// The naturism session (2026-11-29) reached compaction at its 28th call: the note comes a little before that.
const REMIND_EVERY = 20;
// Running the script counts as a write; reading its source (sed, cat) doesn't.
const WRITES = /\bnode\s+(?:\S*\/)?scripts\/set-answers\.js\s/;
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  let j; try { j = JSON.parse(input); } catch { return; }
  if (!j.session_id || !/^[\w-]+$/.test(j.session_id)) return;
  const dir = path.join(process.env.CLAUDE_PROJECT_DIR || path.join(__dirname, "..", ".."), "scratchpad", "lane-out", ".write-reminder");
  const file = path.join(dir, j.session_id);
  // Only a session that runs commands is told of the script (hermann-hesse, red-tory, 2026-12-15/16: a web search as the
  // 20th call named the script to a session that has set_answers and no shell).
  const server = j.tool_name !== "Bash";
  const wrote = j.tool_name === "mcp__audit__set_answers" || (j.tool_name === "Bash" && WRITES.test(String((j.tool_input || {}).command || "")));
  let n = 0; try { n = +fs.readFileSync(file, "utf8") || 0; } catch {}
  n = wrote ? 0 : n + 1;
  try { fs.mkdirSync(dir, { recursive: true }); fs.writeFileSync(file, String(n)); } catch {}
  if (n === 0 || n % REMIND_EVERY) return;
  const draft = process.env.AUDIT_DRAFT ? path.relative(process.env.CLAUDE_PROJECT_DIR || process.cwd(), process.env.AUDIT_DRAFT) : "<draft>";
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PostToolUse",
    additionalContext: `${n} tool calls since your last ${server ? "set_answers" : "set-answers.js"} write: write the answers your sources have stated so far (${server ? "set_answers" : `\`node scripts/set-answers.js ${draft} <file | ->\``}, one per line \`id<TAB>value<TAB>s1,s2<TAB>rationale\`), then go on searching.` } }));
});
