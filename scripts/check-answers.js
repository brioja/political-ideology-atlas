// Check-answers run (Brandon, 2026-12-07): a cheap model (Haiku by default) checks the answers an audit already has
// against the sources each cites, one by one, and gives each a verdict: keep (with a quote from a cited source that
// settles it, checked against the saved copy), change (another value, or a corrected rationale, with a quote) or null (no passage settles it).
// It looks only at answered statements, never at open ones, and searches nothing new. Haiku costs about 1/40th of
// Opus, so it pays even if it catches a fraction of the faults.
//   node scripts/check-answers.js <id> [--people] [--model haiku] [--effort high] [--resumes 3] [--only id,id] [--apply]
// --only checks just these answers (scripts/backfill.js: the ones it added); its review is a "check-backfill" entry, so
// the check lanes still owe the audit its full check.
// The session follows audits/PROMPT_CHECK_ANSWERS.md through scripts/audit-tools.js in check mode (AUDIT_MODE=check:
// the answers list, the saved copies of the audit's sources, set_verdicts, and the corpora for landing-page sources; no web). Its work goes in
// scratchpad/check-answers/: <id>.json (the committed audit, copied), <id>.answers.txt (the answers left to check),
// <id>.verdicts.json and check.log. A run carries on from the verdicts already written.
// A session changes nothing in audits/. --apply then writes the verdicts into the committed audit (null and change;
// keep leaves the answer as it is), adds a "check-answers" entry to its reviews, and prints what it changed; it runs
// no session. Validate, build and commit it as for any audit change. scripts/lane.js --check runs this subject after
// subject and does all of that itself.
// Exit: 0 every answer has a verdict, 3 some are left unchecked, 75 a session hit the account's usage limit.
// The session is isolated as lane sessions are (scripts/lane.js ISOLATED, systemPrompt; SESSION.md), with no built-in
// tools at all.
const { spawn } = require("child_process");
const fs = require("fs"), path = require("path");
const lib = require("./lib");
const sv = require("./set-verdicts");
const HELP = `node scripts/check-answers.js <id> [--people] [--model haiku] [--effort high] [--resumes 3] [--only id,id] [--apply]\n`;
const args = lib.cli(HELP, ["--people", "--model", "--effort", "--resumes", "--only", "--apply"]);
const arg = (k, d) => { const i = args.indexOf(k); return i > -1 ? args[i + 1] : d; };
const ID = args.find((a, i) => !a.startsWith("--") && !["--model", "--effort", "--resumes", "--only"].includes(args[i - 1]));
if (!ID) { console.error(HELP); process.exit(1); }
const PEOPLE = args.includes("--people"), MODEL = arg("--model", "haiku"), EFFORT = arg("--effort", "high"), RESUMES = +arg("--resumes", 3);
const ONLY = arg("--only") ? new Set(arg("--only").split(",")) : null;
const ROOT = lib.ROOT, OUT = path.join(ROOT, "scratchpad", "check-answers");
const DRAFT = path.join(OUT, `${ID}.json`), DONE = path.join(OUT, `${ID}.done`), LOG = path.join(OUT, "check.log");
fs.mkdirSync(OUT, { recursive: true });
const log = (m) => { const l = `${new Date().toTimeString().slice(0, 8)} ${ID}: ${m}`; console.log(l); fs.appendFileSync(LOG, l + "\n"); };
const committed = PEOPLE ? lib.personPath(ID) : lib.profilePath(ID);
if (!fs.existsSync(committed)) { console.error(`no audit at ${path.relative(ROOT, committed)}`); process.exit(1); }
const known = (a) => a && a.value !== null && a.value !== undefined;

if (args.includes("--apply")) {
  const a = JSON.parse(fs.readFileSync(committed, "utf8")), v = sv.readVerdicts(DRAFT), lines = [];
  // A verdict is on the answer as it was checked (<id>.json.answers): one whose answer has changed since (a later pass
  // integrated meanwhile) is stale and left out, never written over the new answer.
  let checked = {}; try { checked = JSON.parse(fs.readFileSync(DRAFT + ".answers", "utf8")); } catch {}
  const stale = Object.keys(v).filter((sid) => JSON.stringify(checked[sid]) !== JSON.stringify(a.answers[sid]));
  for (const sid of stale) delete v[sid];
  if (ONLY) for (const sid of Object.keys(v)) if (!ONLY.has(sid)) delete v[sid];
  if (stale.length) console.log(`${stale.length} verdict(s) left out: their answers changed since the check (${stale.join(", ")})`);
  for (const [sid, x] of Object.entries(v)) {
    const ans = a.answers[sid];
    if (!known(ans) || x.verdict === "keep") continue;
    if (x.verdict === "null") a.answers[sid] = { value: null, sources: [], rationale: "" };
    else a.answers[sid] = { value: x.value, sources: [...new Set(x.quotes.map((q) => q.source))], rationale: x.note };
    lines.push(`${sid}: ${ans.value} -> ${x.verdict === "null" ? "null" : x.value} (${x.note})`);
  }
  // The check goes in the audit's reviews, as the nulling sweeps do: which model, when, and what it did.
  // `unchecked`: answers left as audited because no source they cite has a saved copy (set-verdicts.js uncheckable).
  const unchecked = sv.uncheckable(DRAFT).filter((sid) => known(a.answers[sid]) && (!ONLY || ONLY.has(sid)));
  const n = { kept: 0, changed: 0, nulled: 0 };
  for (const x of Object.values(v)) n[{ keep: "kept", change: "changed", null: "nulled" }[x.verdict]]++;
  let model = MODEL; try { model = fs.readFileSync(DRAFT.replace(/\.json$/, ".model"), "utf8").trim() || MODEL; } catch {}
  a.reviews = [...(a.reviews || []), { kind: ONLY ? "check-backfill" : "check-answers", reviewer: `scripts/check-answers.js (${model})`, reviewedAt: new Date().toISOString().slice(0, 10), ...n, ...(unchecked.length ? { unchecked } : {}) }];
  fs.writeFileSync(committed, lib.formatAudit(a));
  console.log(`${path.relative(ROOT, committed)}: ${lines.length} answer(s) changed (validate, build and commit it):\n${lines.join("\n")}`);
  process.exit(0);
}

// The audit as committed; verdicts already written stay, but one on an answer that has since changed goes.
// The session sees the subject, its sources, scope, aliases, key figure and key works (show_draft) and the answers; not
// the driver's fields (which models audited it, when, under which rules, the nulling sweeps) or the earlier auditor's
// own account of it (summary, notes, further reading, missing statements), as a lane session doesn't (SESSION.md).
const audit = JSON.parse(fs.readFileSync(committed, "utf8"));
if (ONLY) audit.answers = Object.fromEntries(Object.entries(audit.answers || {}).filter(([sid]) => ONLY.has(sid)));
const HIDDEN = ["auditor", "passes", "rules", "auditedAt", "reviews", "summary", "notes", "furtherReading", "missingStatements"];
fs.writeFileSync(DRAFT, lib.formatAudit(Object.fromEntries(Object.entries(audit).filter(([k]) => !HIDDEN.includes(k)))));
{
  const v = sv.readVerdicts(DRAFT), old = fs.existsSync(DRAFT + ".answers") ? JSON.parse(fs.readFileSync(DRAFT + ".answers", "utf8")) : {};
  for (const sid of Object.keys(v)) if ((!ONLY || ONLY.has(sid)) && JSON.stringify(old[sid]) !== JSON.stringify(audit.answers[sid])) delete v[sid];
  fs.writeFileSync(sv.verdictsPath(DRAFT), JSON.stringify(v, null, 1) + "\n");
  fs.writeFileSync(DRAFT + ".answers", JSON.stringify(audit.answers));
}
const bank = new Set(lib.allStatements().map((s) => s.id));
const total = Object.entries(audit.answers || {}).filter(([sid, a]) => bank.has(sid) && known(a)).length;
let left = sv.writeList(DRAFT);
if (fs.existsSync(DONE)) fs.unlinkSync(DONE);
const skipped = sv.uncheckable(DRAFT);
log(`${total} answered statement(s), ${left} left to check; model ${MODEL}, ${EFFORT} effort`);
if (skipped.length) log(`not checked, no saved copy of any source they cite: ${skipped.join(", ")}`);

const USAGE_LIMIT = /hit your .*limit|usage limit/i; // as scripts/lane.js
const ISOLATED = { ENABLE_CLAUDEAI_MCP_SERVERS: "false", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_SILENT_TURN_REMINDER: "0", CLAUDE_CODE_DISABLE_1M_CONTEXT: "1", ENABLE_TOOL_SEARCH: "false" };
const SYSTEM = path.join(OUT, "system-prompt.md");
fs.writeFileSync(SYSTEM, fs.readFileSync(path.join(__dirname, "lane-system-prompt.md"), "utf8").replace(/Your working directory is the repository root\. Hooks may refuse a tool call; the refusal says what to use instead\. /, ""));
const CFG = path.join(OUT, `${ID}.mcp.json`);
fs.writeFileSync(CFG, JSON.stringify({ mcpServers: { audit: { command: process.execPath, args: [path.join(__dirname, "audit-tools.js")], env: { AUDIT_ID: ID, AUDIT_DRAFT: DRAFT, AUDIT_PEOPLE: PEOPLE ? "1" : "0", AUDIT_MODE: "check" } } } }, null, 2));

const START = `Follow audits/PROMPT_CHECK_ANSWERS.md. Your subject is \`${ID}\` (${audit.name}); its audit has ${total} answers, ${left} of them still to check, listed by the answers tool. Its sources are listed by show_draft; read_text and passages open their saved copies. Your tools are this session's check tools: the docs give each command as its tool, with the subject and draft filled in for you. If a tool fails or gives a confusing result, or an instruction is unclear, report it with report_issue, then go on with what you have.`;
const RESUME = `Go on checking \`${ID}\`'s answers where you left off, through to calling mark_done.`;

// The session's error, if it failed: claude -p --output-format json puts it in the result on stdout.
function sessionError(out, err, code) {
  try { const o = JSON.parse(out); if (o.is_error) return String(o.result || o.subtype); } catch {}
  return code ? (err || out).trim() : "";
}
const sessionCost = new Map();
function claude(prompt, thread) {
  return new Promise((resolve) => {
    const a = ["-p", prompt, "--model", MODEL, "--effort", EFFORT, "--system-prompt-file", SYSTEM, "--output-format", "json", "--dangerously-skip-permissions", "--tools", "", "--mcp-config", CFG, "--strict-mcp-config", ...(thread ? ["--resume", thread] : [])];
    const env = { ...process.env, ...ISOLATED };
    delete env.AUDIT_LANE;
    const c = spawn("claude", a, { cwd: ROOT, env, stdio: ["ignore", "pipe", "pipe"] });
    let out = "", err = "";
    c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (err += d));
    c.on("close", (code) => {
      let id = thread, cost = 0;
      try {
        const o = JSON.parse(out), u = o.usage || {}, k = (n) => `${Math.round((n || 0) / 1000)}k`;
        // A resumed session's total_cost_usd is the whole session's so far: this turn's cost is the difference
        // (Eugene McCarthy, 2026-12-08: an 11-turn resume logged as $0.37, the first turn's cost again).
        id = o.session_id || id; cost = Math.max(0, (o.total_cost_usd || 0) - (sessionCost.get(id) || 0)); sessionCost.set(id, o.total_cost_usd || 0);
        const model = Object.keys(o.modelUsage || {}).join(", ");
        if (model) fs.writeFileSync(DRAFT.replace(/\.json$/, ".model"), model + "\n");
        log(`session cost $${cost.toFixed(2)} (${model}, ${o.num_turns || "?"} turns, ${Math.round((o.duration_ms || 0) / 60000)} min; tokens in ${k(u.input_tokens)}, cache read ${k(u.cache_read_input_tokens)}, cache write ${k(u.cache_creation_input_tokens)}, out ${k(u.output_tokens)})`);
        if (o.is_error) log(`session error: ${String(o.result || o.subtype).slice(0, 300)}`);
      } catch { log(`claude exited ${code}: ${(err || out).trim().split("\n").slice(-2).join(" / ").slice(0, 300)}`); }
      resolve({ id, cost, error: sessionError(out, err, code) });
    });
  });
}

(async () => {
  let thread = null, cost = 0;
  for (let i = 0; left && i <= RESUMES && !fs.existsSync(DONE); i++) {
    const before = left;
    const r = await claude(thread ? RESUME : START, thread);
    thread = r.id; cost += r.cost;
    // The account's usage limit: exit 75 with the message, so the caller (scripts/lane.js --check) waits for the reset
    // and runs it again; the verdicts written stay.
    if (USAGE_LIMIT.test(r.error)) { log(`usage limit: ${r.error.slice(0, 200)}`); process.exit(75); }
    left = sv.writeList(DRAFT);
    log(`${before - left} verdict(s) this turn, ${left} left`);
    if (!left) break;
  }
  const v = Object.fromEntries(Object.entries(sv.readVerdicts(DRAFT)).filter(([sid]) => !ONLY || ONLY.has(sid))), n = { keep: 0, change: 0, null: 0 };
  for (const x of Object.values(v)) n[x.verdict]++;
  log(`done: ${Object.keys(v).length} of ${total} checked (keep ${n.keep}, change ${n.change}, null ${n.null}); $${cost.toFixed(2)}${left ? `; ${left} left unchecked` : ""}`);
  process.exit(left ? 3 : 0);
})();
