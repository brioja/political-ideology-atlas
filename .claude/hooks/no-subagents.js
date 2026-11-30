// PreToolUse guard for audit sessions (Brandon, 2026-11-29: "block sub agents, entirely"): a session does the whole
// audit itself, on its own model. scripts/lane.js gives a Claude session only the audit tool server and WebSearch; this hook refuses the way left,
// a Bash command that starts the claude or codex CLI. Gated on AUDIT_LANE=1; no env var, no effect.
if (process.env.AUDIT_LANE !== "1") process.exit(0);
const HEREDOC = /<<-?\s*(['"]?)(\w+)\1([^\n]*)\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/g;
// claude or codex as a command word: at the start, after a separator, or after env/exec/nohup/timeout-like wrappers.
const CLI = /(?:^|[;&|(`]|\$\(|\b(?:env|exec|nohup|timeout\s+\S+|xargs|sudo)\s)\s*(?:[~\w./-]*\/)?(?:claude|codex)(?=\s|$|[;&|)])/m;
let input = "";
process.stdin.on("data", (d) => (input += d)).on("end", () => {
  let j; try { j = JSON.parse(input); } catch { return; }
  if (j.tool_name !== "Bash") return;
  const c = String((j.tool_input || {}).command || "").replace(HEREDOC, (_, q, w, after) => after);
  if (!CLI.test(c)) return;
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: "PreToolUse", permissionDecision: "deny",
    permissionDecisionReason: "The audit is yours to do yourself: no other agents or model runs. Search and write the answers with the tools in audits/PROMPT_LANE.md, Tools." } }));
});
