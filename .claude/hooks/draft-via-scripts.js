// PreToolUse guard for audit sessions (Brandon, 2026-11-29): a session reads and writes its draft only through the
// scripts made for it. The naturism session (2026-11-29) wrote its answers into the draft with its own patch scripts,
// past set-answers.js, so they went in unchecked (one under a wrong id) and the write reminder never saw them.
// scripts/lane.js runs its Claude sessions with AUDIT_LANE=1 and AUDIT_DRAFT=<the draft's path>; this hook then
// refuses any tool call naming the draft or the answers set aside (.settled/), except as the draft argument of
// set-answers.js, set-fields.js (--show prints the draft's fields) or check-quotes.js. No env vars, no effect.
// Codex doesn't read these hooks.
if (process.env.AUDIT_LANE !== "1" || !process.env.AUDIT_DRAFT) process.exit(0);
const path = require("path");
const draft = process.env.AUDIT_DRAFT;
const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
const laneDir = path.basename(path.dirname(draft));
// The draft's file name, the answers set aside, or a glob over the lane's folder.
const HIDDEN = new RegExp(`(?<![\\w.-])${esc(path.basename(draft))}(?![\\w.-])|\\.settled\\b|lane-out/${esc(laneDir)}/[^\\s'"]*\\*`);
const SCRIPT = /\bnode\s+(?:\S*\/)?scripts\/(?:set-answers|set-fields|check-quotes)\.js\s+(?:"[^"]*"|'[^']*'|\S+)/g;
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  let j; try { j = JSON.parse(input); } catch { return; }
  const t = j.tool_input || {};
  const target = j.tool_name === "Bash" ? String(t.command || "").replace(SCRIPT, "")
    : [t.file_path, t.notebook_path, t.path, t.pattern, t.glob].filter(Boolean).join(" ");
  const inLaneDir = ["Grep", "Glob"].includes(j.tool_name) && t.path && path.resolve(t.path) === path.dirname(path.resolve(draft));
  if (!target || !(HIDDEN.test(target) || inLaneDir)) return;
  const rel = path.relative(process.env.CLAUDE_PROJECT_DIR || process.cwd(), draft);
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny",
    permissionDecisionReason: `The draft is read and written through its scripts, with its path written out: ` +
      `\`node scripts/set-fields.js ${rel} --show\` prints its fields, set-fields.js sets them, set-answers.js writes ` +
      `answers (audits/PROMPT_LANE.md, Tools).` } }));
});
