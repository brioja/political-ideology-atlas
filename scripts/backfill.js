// Backfill (Brandon, 2026-12-16: "backfill some missing statements since haiku is cheap"): a cheap model (Haiku by
// default) answers the statements added to the bank since an ideology's audit, which the audit was never asked. Nulls
// (asked, nothing found) stay for the next full pass, and existing answers, scope and fields aren't touched.
//   node scripts/backfill.js <id> [<id> ...] [--model haiku] [--effort high] [--resumes 2] [--dry]
//   node scripts/backfill.js <id> --check <statement>[,<statement> ...]
// It is not an audit pass: it adds a "backfill" entry to the audit's reviews, so the re-audit gap doesn't move.
// Per subject, one session with the lanes' audit tools and WebSearch (scripts/audit-tools.js; isolated as in
// scripts/lane.js) works on a draft in scratchpad/lane-out/backfill/, whose claim keeps the lanes off the subject.
// Then, under the lanes' integrate lock, the new answers and the new sources they cite are merged into the audit as it
// is committed by then; an answer that adds a validate.js error is nulled; and the audit is committed. Statements the
// session finished searching without an answer become null; if it didn't finish, they stay unasked.
// Then a second session checks the new answers against their sources (scripts/check-answers.js --only) and its verdicts
// are applied and committed: in the pilot (anti-patriotism, 2026-12-16) the answering session read positions into passages
// about something else. --check <statement,statement> runs only this step on one subject.
// The lanes' next push rebuilds the site and carries the commits. --dry lists each subject's statements and stops.
const { spawnSync } = require("child_process");
const fs = require("fs"), path = require("path");
const lib = require("./lib");
const HELP = "node scripts/backfill.js <id> [<id> ...] [--model haiku] [--effort high] [--resumes 2] [--dry]\n";
const VALUED = ["--model", "--effort", "--resumes", "--check"];
const args = lib.cli(HELP, [...VALUED, "--dry"]);
const arg = (k, d) => { const i = args.indexOf(k); return i > -1 ? args[i + 1] : d; };
const IDS = args.filter((a, i) => !a.startsWith("--") && !VALUED.includes(args[i - 1]));
if (!IDS.length) { console.error(HELP); process.exit(1); }
const MODEL = arg("--model", "haiku"), EFFORT = arg("--effort", "high"), RESUMES = +arg("--resumes", 2);
const ROOT = lib.ROOT, LANES = path.join(ROOT, "scratchpad", "lane-out"), OUT = path.join(LANES, "backfill");
const SETTLED = path.join(OUT, ".settled"), STAGE = path.join(OUT, "stage");
for (const d of [SETTLED, STAGE]) fs.mkdirSync(d, { recursive: true });
const log = (m) => { const l = `${new Date().toTimeString().slice(0, 8)} ${m}`; console.log(l); fs.appendFileSync(path.join(OUT, "backfill.log"), l + "\n"); };
const run = (cmd, a, o = {}) => spawnSync(cmd, a, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, ...o });
const git = (...a) => run("git", a);
const read = (f) => JSON.parse(fs.readFileSync(f, "utf8"));
const known = (a) => a && a.value !== null && a.value !== undefined;
const HIDDEN = ["auditor", "passes", "rules", "auditedAt", "reviews", "summary", "notes", "furtherReading", "missingStatements"]; // as check-answers.js
const ISOLATED = { ENABLE_CLAUDEAI_MCP_SERVERS: "false", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_SILENT_TURN_REMINDER: "0", CLAUDE_CODE_DISABLE_1M_CONTEXT: "1", ENABLE_TOOL_SEARCH: "false" }; // as lane.js
const SYSTEM = path.join(OUT, "system-prompt.md");
fs.writeFileSync(SYSTEM, fs.readFileSync(path.join(__dirname, "lane-system-prompt.md"), "utf8").replace(/Your working directory is the repository root\. Hooks may refuse a tool call; the refusal says what to use instead\. /, ""));

function locked(fn, lock) {
  // No owner file: lane.js takes an owner that isn't a lane driver for a dead one and breaks the lock.
  for (;;) { try { fs.mkdirSync(lock); break; } catch (e) { if (e.code !== "EEXIST") throw e; spawnSync("sleep", ["2"]); } }
  try { return fn(); } finally { try { fs.rmdirSync(lock); } catch {} }
}
const claimed = (id) => fs.readdirSync(LANES, { withFileTypes: true }).some((d) => d.isDirectory() && d.name !== "backfill"
  && [".claim", ".json"].some((x) => fs.existsSync(path.join(LANES, d.name, id + x))));

// validate.js's errors on an audit, judged as a lane draft; without the command paths that differ per folder.
function errors(id, audit) {
  fs.writeFileSync(path.join(STAGE, `${id}.json`), lib.formatAudit(audit));
  const r = run("node", ["scripts/validate.js", "--dir", path.relative(ROOT, STAGE), id]);
  fs.unlinkSync(path.join(STAGE, `${id}.json`));
  const out = (r.stdout || "") + (r.stderr || ""), list = out.split("\n").filter((l) => /^\s*error:/.test(l)).map((l) => l.trim().replace(/^error:\s*/, ""));
  if (r.status && r.status !== 2 && !list.length) throw new Error(`validate.js: ${out.trim().slice(-300)}`);
  return list.map((l) => l.replace(/; it is cited by .*?: if none of these should rest on it, stop citing it there/g, ""));
}

function session(id, prompt, thread) {
  const r = run("claude", ["-p", prompt, "--model", MODEL, "--effort", EFFORT, "--system-prompt-file", SYSTEM, "--output-format", "json", "--dangerously-skip-permissions", "--tools", "WebSearch", "--mcp-config", path.join(OUT, `${id}.mcp.json`), "--strict-mcp-config", ...(thread ? ["--resume", thread] : [])], { env: { ...process.env, ...ISOLATED } });
  try {
    const o = JSON.parse(r.stdout), model = Object.keys(o.modelUsage || {}).find((m) => m.includes(MODEL)) || MODEL;
    log(`${id}: session cost $${(o.total_cost_usd || 0).toFixed(2)} so far (${model}, ${o.num_turns} turns, ${Math.round((o.duration_ms || 0) / 60000)} min)`);
    return { thread: o.session_id || thread, model, error: o.is_error ? String(o.result || o.subtype) : "" };
  } catch { return { thread, model: MODEL, error: (r.stderr || r.stdout || `exit ${r.status}`).trim().slice(-300) }; }
}

function merge(id, name, ids, finished, model) {
  const target = lib.profilePath(id), rel = path.relative(ROOT, target);
  if (git("status", "--porcelain", "--", rel).stdout.trim()) return log(`${id}: the audit has uncommitted changes; nothing merged, draft kept`);
  const a = read(target), draft = read(path.join(OUT, `${id}.json`)), wrote = read(path.join(SETTLED, `${id}.json`));
  const had = new Set(errors(id, a)), mine = new Map((a.sources || []).map((s) => [s.id, s]));
  const fromSession = new Map((draft.sources || []).map((s) => [s.id, s]));
  // The sources set-answers.js set aside are the ones its answers cite, as they were when it wrote them.
  const aside = path.join(SETTLED, `${id}.sources.json`);
  if (fs.existsSync(aside)) for (const s of read(aside)) if (!fromSession.has(s.id)) fromSession.set(s.id, s);
  const open = ids.filter((sid) => !(a.answers || {})[sid]), added = {};
  for (const sid of open) {
    const x = wrote[sid];
    if (!known(x)) { if (finished || x) added[sid] = { value: null, sources: [], rationale: "" }; continue; }
    // A source id has to mean the same source in the audit as in the draft.
    const bad = x.sources.filter((s) => !fromSession.has(s) || (mine.has(s) && mine.get(s).url !== fromSession.get(s).url));
    if (bad.length) { log(`${id}: ${sid} left out: source(s) ${bad.join(", ")} differ from the audit's`); continue; }
    added[sid] = x;
  }
  const build = () => {
    const cited = new Set(Object.values(added).flatMap((x) => x.sources));
    return { ...a, answers: { ...a.answers, ...added }, sources: [...(a.sources || []), ...[...fromSession.values()].filter((s) => cited.has(s.id) && !mine.has(s.id))] };
  };
  const fresh = () => errors(id, build()).filter((e) => !had.has(e));
  let bad = fresh();
  if (bad.length) {
    const failing = Object.keys(added).filter((sid) => known(added[sid]) && (bad.some((e) => e.startsWith(`${sid}:`) || e.includes(`'${sid}'`))
      || added[sid].sources.some((s) => !mine.has(s) && bad.some((e) => new RegExp(`\\b${s}\\b`).test(e)))));
    for (const sid of failing) added[sid] = { value: null, sources: [], rationale: "" };
    log(`${id}: nulled ${failing.length} answer(s) validate.js refuses (${failing.join(", ")}):\n  ${bad.join("\n  ")}`);
    bad = fresh();
    if (bad.length) return log(`${id}: still adds errors; nothing merged, draft kept:\n  ${bad.join("\n  ")}`);
  }
  const got = Object.entries(added).filter(([, x]) => known(x)), nulls = Object.keys(added).length - got.length;
  if (!Object.keys(added).length) return log(`${id}: nothing to merge`);
  const out = build();
  out.reviews = [...(a.reviews || []), { kind: "backfill", reviewer: `scripts/backfill.js (${model})`, reviewedAt: new Date().toISOString().slice(0, 10), answered: got.length, nulls }];
  const before = fs.readFileSync(target);
  lib.writeAtomic(target, lib.formatAudit(out));
  const lines = got.map(([sid, x]) => `${sid}: ${x.value} (${x.sources.join(", ")}) ${x.rationale}`).join("\n");
  git("add", "--", rel);
  const c = git("commit", "-q", "-m", `Backfill answers: ${name} (${model}): ${got.length} answered, ${nulls} null\n\n${lines}`.trim(), "--", rel);
  if (c.status) { lib.writeAtomic(target, before); git("reset", "-q", "--", rel); return log(`${id}: commit failed, audit put back, draft kept: ${(c.stderr || c.stdout).trim().slice(0, 300)}`); }
  log(`done ${id} (${name}): ${got.length} answered, ${nulls} null${finished ? "" : "; the session didn't finish, the rest stay unasked"}\n${lines}`);
  return got.map(([sid]) => sid);
}

// The check of the new answers. Verdicts that add a validate.js error are not applied. Returns false on a usage limit.
function checkNew(id, name, sids) {
  if (!sids.length) return true;
  const a = ["scripts/check-answers.js", id, "--only", sids.join(","), "--model", MODEL, "--effort", EFFORT];
  const r = run("node", a);
  for (const l of (r.stdout || "").split("\n").filter((l) => /session cost|session error|: done: /.test(l))) log(l.replace(/^\d\d:\d\d:\d\d /, ""));
  if (r.status) { log(`${id}: the new answers are NOT checked (check-answers exited ${r.status}); run: node scripts/backfill.js ${id} --check ${sids.join(",")}`); return r.status !== 75; }
  locked(() => {
    const target = lib.profilePath(id), rel = path.relative(ROOT, target), before = fs.readFileSync(target);
    if (git("status", "--porcelain", "--", rel).stdout.trim()) return log(`${id}: the audit has uncommitted changes; check not applied`);
    const had = new Set(errors(id, read(target))), ap = run("node", [...a, "--apply"]);
    const undo = (why) => { lib.writeAtomic(target, before); git("reset", "-q", "--", rel); log(`${id}: check not applied: ${why}`); };
    if (ap.status) return undo((ap.stderr || ap.stdout).trim().slice(-300));
    const now = read(target);
    const bad = errors(id, now).filter((e) => !had.has(e));
    if (bad.length) return undo(bad.join("; "));
    const n = now.reviews[now.reviews.length - 1], counts = `${n.nulled} nulled, ${n.changed} changed, ${n.kept} kept`;
    git("add", "--", rel);
    const c = git("commit", "-q", "-m", `Check backfilled answers: ${name}: ${counts}\n\n${ap.stdout.trim().split("\n").slice(1).join("\n")}`.trim(), "--", rel);
    if (c.status) return undo((c.stderr || c.stdout).trim().slice(0, 300));
    log(`checked ${id}: ${counts}\n${ap.stdout.trim().split("\n").slice(1).join("\n")}`);
    const vf = path.join(ROOT, "scratchpad", "check-answers", `${id}.verdicts.json`), v = read(vf);
    for (const sid of sids) delete v[sid];
    fs.writeFileSync(vf, JSON.stringify(v, null, 1) + "\n");
  }, path.join(LANES, ".integrate.lock"));
  return true;
}

const CHECK = arg("--check") ? arg("--check").split(",") : null;
if (CHECK && IDS.length !== 1) { console.error("--check takes one subject"); process.exit(1); }
const bank = lib.allStatements();
for (const id of IDS) {
  const file = lib.profilePath(id);
  if (!fs.existsSync(file)) { log(`${id}: no ideology audit; skipped`); continue; }
  const audit = read(file), ids = lib.unanswered(audit.answers, bank);
  if (audit.notIdeasOfWhatSocietyShouldBe !== undefined || (!ids.length && !CHECK)) { log(`${id}: nothing to backfill`); continue; }
  if (args.includes("--dry")) { console.log(`${id}: ${ids.length}: ${ids.join(", ")}`); continue; }
  const p = (x) => path.join(OUT, id + x), claim = p(".claim");
  const free = locked(() => { if (claimed(id)) return false; fs.writeFileSync(claim, `${new Date().toISOString()}\n`); return true; }, path.join(LANES, ".claim.lock"));
  if (!free) { log(`${id}: a lane has it; skipped`); continue; }
  try {
    if (CHECK) { if (!checkNew(id, audit.name, CHECK)) process.exitCode = 75; continue; }
    for (const r of require("./save-sources").saveSources(id, file)) log(`${id}: ${r.source} had no saved copy: ${r.result}`);
    const draft = Object.fromEntries(Object.entries(audit).filter(([k]) => !HIDDEN.includes(k)));
    draft.answers = Object.fromEntries(ids.map((s) => [s, { value: null, sources: [], rationale: "" }]));
    fs.writeFileSync(p(".json"), lib.formatAudit(draft));
    fs.writeFileSync(path.join(SETTLED, `${id}.json`), JSON.stringify(audit.answers, null, 2) + "\n");
    for (const x of [".written.json", ".sources.json"]) fs.rmSync(path.join(SETTLED, id + x), { force: true });
    fs.rmSync(p(".done"), { force: true });
    // Id and text alone, by theme, as lane.js writeStatements.
    const themes = new Map();
    for (const s of bank.filter((s) => ids.includes(s.id))) themes.set(s.theme, [...(themes.get(s.theme) || []), `${s.id}: ${s.text}`]);
    fs.writeFileSync(p(".statements.txt"), lib.statementsHeader(ids.length) + "\n" + [...themes].map(([t, l]) => `\n## ${t || "Other"}\n${l.join("\n")}`).join("\n") + "\n");
    fs.writeFileSync(p(".mcp.json"), JSON.stringify({ mcpServers: { audit: { command: process.execPath, args: [path.join(__dirname, "audit-tools.js")], env: { AUDIT_ID: id, AUDIT_DRAFT: p(".json"), AUDIT_PEOPLE: "0" } } } }, null, 2));
    log(`start ${id}: ${ids.length} statement(s) never asked`);
    const START = `Follow audits/PROMPT_LANE.md. Your subject is \`${id}\` (${audit.name}). Its audit is done except for ${ids.length} statement(s) added since, which the statements tool lists. Its scope, aliases, key figures and key works are settled: read them with show_draft and leave them as they are. Answer the listed statements by audits/AUDIT_RULES.md and audits/PROMPT_IDEAS.md (Answers), from the subject's saved sources first (passages searches them all), then the local corpora and the web. Number new sources on from the existing ones. Write each answer with set_answers as soon as a source states the subject's position, quoting the words that state it in the rationale, then go on searching. A statement no source settles needs no answer: whatever is still listed when you finish is left null. When you have searched for every statement, call mark_done and end your turn.\n\nYour tools are this session's audit tools and WebSearch; the docs give each command as its tool, with the subject and draft filled in for you. If a tool fails or gives a confusing result, or an instruction is unclear, report it with report_issue, then go on with what you have.`;
    let r = session(id, START), n = 0;
    while (!fs.existsSync(p(".done")) && !r.error && n++ < RESUMES) r = session(id, `Go on with \`${id}\` where you left off, through to calling mark_done.`, r.thread);
    if (r.error) log(`${id}: session error: ${r.error}`);
    const merged = locked(() => merge(id, audit.name, ids, fs.existsSync(p(".done")), r.model), path.join(LANES, ".integrate.lock"));
    // The draft goes once merged; one kept for review is renamed, so lanes don't pass over the subject for it.
    if (merged) for (const x of [".json", ".statements.txt", ".mcp.json", ".done"]) fs.rmSync(p(x), { force: true });
    else fs.renameSync(p(".json"), p(".review.json"));
    if (/hit your .*limit|usage limit/i.test(r.error)) { log("usage limit: stopped; run the rest again after it resets"); process.exitCode = 75; break; }
    if (merged && !checkNew(id, audit.name, merged)) { log("usage limit: stopped; run the rest again after it resets"); process.exitCode = 75; break; }
  } finally { fs.rmSync(claim, { force: true }); }
}
