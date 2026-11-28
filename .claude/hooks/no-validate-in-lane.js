// PreToolUse guard for audit sessions (Brandon, 2026-11-28): the lane's task message says "don't run validate.js
// (the driver validates the file and sends back what to fix)", and Sonnet sessions ran it anyway, three of six on
// 2026-11-27. scripts/lane.js runs its Claude sessions with AUDIT_LANE=1; this hook then refuses a Bash command
// that runs validate.js itself. Scripts that call it internally (set-fields.js and the like) and reading its source
// are unaffected. No env var, no effect. Codex doesn't read these hooks.
if (process.env.AUDIT_LANE !== "1") process.exit(0);
const RUNS_VALIDATE = /\bnode\b[^;&|\n]*?(?:[\s"'\/=]|^)validate\.js\b|\bnode\b[^;&|\n]*?\bscripts\/validate\b|require\(\s*["'][^"']*\/validate(\.js)?["']\s*\)/;
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  let j; try { j = JSON.parse(input); } catch { return; }
  if (j.tool_name !== "Bash" || !RUNS_VALIDATE.test(String((j.tool_input || {}).command || ""))) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny",
    permissionDecisionReason: "Don't run validate.js: the driver validates the file once you create the .done file and sends back what to fix." } }));
});
