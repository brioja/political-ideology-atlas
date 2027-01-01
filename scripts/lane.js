// Audit lane driver: runs Codex or Claude (Haiku) headless, one subject per session, and integrates each finished
// audit itself, so tokens go to research only (Brandon, 2026-11-18: the Codex driver got through a lot with few tokens;
// the same for Sonnet). Several lanes can run at once in this checkout, e.g. one per engine or per kind.
//   node scripts/lane.js --engine codex|claude [--kind people|ideologies|both] [--lane <name>] [--until HH:MM] [--resumes 6] [--dry]
//                        [--model sonnet|opus|<codex model>] [--effort high] [--subjects id --compare <git rev>]
//                        [--subjects id,id --gap-exception "<why> (<maintainer>, <date>)"]
//                        [--then-check]
//   node scripts/lane.js --check [--kind people|ideologies|both] [--lane <name>] [--until HH:MM] [--model haiku] [--subjects id,id]
// Without --kind a lane takes both kinds (Brandon, 2026-12-09): an audit lane the subject next.js picks with no kind
// given (the kind with fewer live on the site first), a check lane a person and an ideology in turn.
// --subjects audits only these, in this order, then stops (a test of a change); --gap-exception marks each pass it
// integrates as exempt from the re-audit gap (validate.js), for a maintainer-approved early pass.
// --compare <rev> reruns a pass side by side (Brandon, 2026-11-27: Haiku against a Sonnet pass, for cost per answer):
// each subject is seeded from its audit as committed at <rev> (the commit before the pass compared against), so the
// re-audit gap counts from that audit's passes, and the finished draft is never integrated: it stays as
// <id>.compare.json in the lane folder. Move the subject's saved sources aside first, so the session starts with what
// the compared pass had.
// --check runs scripts/check-answers.js instead of audits (Brandon, 2026-12-08, after the Ecomodernism pilot of 12-07): a
// cheap model (Haiku) checks each audit's answers against the sources it cites, and the driver applies the verdicts
// (null, change; keep leaves the answer), validates, and commits, with the lanes' claims, lock and batched pushes. It
// takes audits under the current rules with answers whose last pass has no check-answers review since, most answers first (those are the ones the
// site shows, so they are cleaned first; Brandon, 2026-12-08), then newest pass, and passes over subjects recorded as not
// ideas of what society should be. Without --kind it checks both kinds, a person and an ideology in turn, each kind in
// that order, and the other kind only once one is out (Brandon, 2026-12-09). See "check lane" below.
// --then-check (Claude lanes) checks each audit in the same lane right after integrating it, as a check lane would, so no
// backlog of unchecked audits builds up (Brandon, 2027-01-01). One left unchecked (--until reached, answers without a
// verdict) is due for the check lanes as usual.
// --lane defaults to the tmux window number when the driver runs in tmux (one tmux, one lane per window), else to
// <engine>-<kind> (Brandon, 2026-11-19 and 11-25); --until stops new subjects and resumes after that local time (default: run until
// the queue is empty or the driver is stopped; a stop mid-subject keeps the draft, which the next start carries on).
// Graceful stop: Ctrl-C or Ctrl-D in the driver's terminal, or `touch scratchpad/lane-out/<lane>/STOP` (or
// scratchpad/lane-out/STOP for all lanes), ends the run after the current subject (waiting out a usage limit if the
// session hits one), with the final signal step and push;
// the file needs no cleanup. A second Ctrl-C quits at once, stopping the session; its draft is kept for the next start.
// Children run in their own process groups, so the terminal's Ctrl-C reaches only the driver.
//
// Per subject:
//  1. Pick: the lane's own unfinished drafts first, then `next.js --lane`, passing over subjects other lanes have
//     claimed (scratchpad/lane-out/*/<id>.claim, checked and written under .claim.lock) and any audit with uncommitted changes. Greta Thunberg and Annie Besant were audited twice before this.
//  2. Audit, in one session (Brandon, 2026-11-27; sessions end their turns at natural report points, so the loop
//     lives here).
//     - A later pass starts from a draft the driver seeds from the committed audit, without Wikipedia citations
//       (seedLaterPass): answers resting on them alone are nulled and open.
//     - Before the session (prepare): cited sources with no saved copy are saved (scripts/save-sources.js); sources validate.js can't tie to the subject (coatracks included) and Wikipedia
//       leave the answers (scripts/cleanup.js dropFailing), answers validate.js fails are nulled (nullFailing), and the
//       answers left are kept aside in .settled/<id>.json; the draft holds the open statements only, listed in
//       <id>.statements.txt with each statement's id and text alone.
//     - One session (START, resumed with RESUME) does an ideology's scope, sources, aliases, key figure and key works
//       (audits/PROMPT_IDEAS.md sections 1 and 2) and answers the open statements from local texts and the web, until it
//       creates <id>.done, which the driver turns into the subject's DONE.txt line. The answers kept aside go back,
//       and validate.js errors go back to the same session to fix (FIX).
//  3. Integrate (under a lock shared by all lanes): validate (errors go back to the
//     session to fix), drop sources the audit never uses (scripts/cleanup.js), move the draft into audits/, merge an ideology's color, commit with no attribution
//     line. Pushes go out at most every PUSH_MINUTES across all lanes, and when the last running driver stops. Site
//     data is rebuilt (build, test, commit) before a push, or at that last stop, at most every BUILD_HOURS.
// Before each person not yet started: their books (prefetch-books.js --id; a person with wanted works is held 14 days).
// Between subjects: for people, triage.js every TRIAGE_EVERY people; for ideologies, statement-signal.js --apply with the day's build (dailyBuild; Brandon, 2026-11-20: it takes
// about 9 minutes inside the integrate lock, so running it every 5 ideologies slowed both lanes by about a fifth; since
// 2026-11-23 it takes about half a minute, refits in parallel).
// Log: scratchpad/lane-out/<lane>/driver.log, one line per step; integrated subjects in INTEGRATED.txt.
// What a session sees and doesn't is listed in SESSION.md: change it with any change to what a session gets.
const { spawn, spawnSync, execFileSync } = require("child_process");
const fs = require("fs"), path = require("path");
const ROOT = path.join(__dirname, "..");
const arg = (k, d) => { const i = process.argv.indexOf(k); return i > -1 ? process.argv[i + 1] : d; };
// The window of the pane the driver runs in ($TMUX_PANE), not whichever window is active.
const tmuxWindow = () => {
  if (!process.env.TMUX || !process.env.TMUX_PANE) return null;
  const r = spawnSync("tmux", ["display-message", "-p", "-t", process.env.TMUX_PANE, "#I"], { encoding: "utf8" });
  return r.status === 0 && /^\d+$/.test(r.stdout.trim()) ? r.stdout.trim() : null;
};
// The model a pass ran on, recorded as its auditor by the driver (Brandon, 2026-11-26). Claude runs the latest Haiku
// (the "haiku" alias; Brandon, 2026-11-28, for its cost per answer), and each session's output names the model it
// resolved to, kept here; Codex runs the model its config sets, read here and passed explicitly. --model picks another:
// a Claude alias (sonnet, opus) or a Codex model name.
const CLAUDE_MODEL = arg("--model", "haiku");
// Both engines run at high effort unless --effort names another level. Codex took the maintainer's global
// model_reasoning_effort ("low"): its Tom Homan session grepped the statement list for a few topics and was done in 3.5
// minutes with 8 answers of 601 (Brandon, 2026-11-28), as Claude's medium-effort sessions did before.
const EFFORT = arg("--effort", "high");
const CHECK = process.argv.includes("--check"), THEN_CHECK = process.argv.includes("--then-check");
let MODEL = arg("--engine") === "codex"
  ? arg("--model") || ((() => { try { return /^model\s*=\s*"([^"]+)"/m.exec(fs.readFileSync(path.join(require("os").homedir(), ".codex", "config.toml"), "utf8"))[1]; } catch { return null; } })())
  : null;
const ENGINE = arg("--engine", CHECK ? "claude" : undefined), KIND = arg("--kind", "both"), LANE = arg("--lane") || tmuxWindow() || `${CHECK ? "check" : ENGINE}-${KIND}`, RESUMES = +arg("--resumes", 6);
const UNTIL = arg("--until"), DRY = process.argv.includes("--dry");
const SUBJECTS = arg("--subjects") ? arg("--subjects").split(",").filter(Boolean) : null, GAP_EXCEPTION = arg("--gap-exception");
const COMPARE = arg("--compare");
// Every argument is checked, and --help prints this file's header (Brandon, 2026-11-27: a mistyped "--ideology" fell
// back to the default kind and started a people lane).
const HELP = () => { const l = fs.readFileSync(__filename, "utf8").split("\n"); return l.slice(0, l.findIndex((x) => x.startsWith("// Per subject:"))).map((x) => x.replace(/^\/\/ ?/, "")).join("\n"); };
{
  const VALUED = ["--engine", "--kind", "--lane", "--until", "--resumes", "--subjects", "--gap-exception", "--model", "--effort", "--compare", "--messages"], a = process.argv.slice(2), bad = [];
  for (let i = 0; i < a.length; i++) {
    if (VALUED.includes(a[i])) { if (a[i + 1] === undefined || a[i + 1].startsWith("--")) bad.push(`${a[i]} needs a value`); else i++; }
    else if (!["--dry", "--check", "--then-check", "--help", "-h"].includes(a[i])) bad.push(`unknown argument "${a[i]}"`);
  }
  if (a.includes("--help") || a.includes("-h")) { console.log(HELP()); process.exit(0); }
  if (bad.length) { console.error(`${bad.join("\n")}\n\n${HELP()}`); process.exit(1); }
}
if (GAP_EXCEPTION && GAP_EXCEPTION.trim().length < 10) { console.error("--gap-exception: say why, and who approved it"); process.exit(1); }
if (CHECK && (ENGINE !== "claude" || COMPARE || GAP_EXCEPTION)) { console.error("--check runs Claude only, without --compare or --gap-exception"); process.exit(1); }
if (THEN_CHECK && (CHECK || COMPARE || ENGINE !== "claude")) { console.error("--then-check is for Claude audit lanes, without --check or --compare"); process.exit(1); }
if (!["codex", "claude"].includes(ENGINE) || !["people", "ideologies", "both"].includes(KIND) || (UNTIL && !/^\d\d:\d\d$/.test(UNTIL))) {
  console.error(HELP());
  process.exit(1);
}
// A lane on both kinds sets PEOPLE to the kind of the subject in hand (nextSubject, checkLoop).
let PEOPLE = KIND === "people";
const PUSH_MINUTES = 60, BUILD_HOURS = 24, TRIAGE_EVERY = 5, FIX_ROUNDS = 3;
const deadline = UNTIL ? (() => { const d = new Date(); d.setHours(+UNTIL.slice(0, 2), +UNTIL.slice(3), 0, 0); return d.getTime(); })() : Infinity;
const timeLeft = () => Date.now() < deadline;
// Graceful stop: touch scratchpad/lane-out/<lane>/STOP (this lane) or scratchpad/lane-out/STOP (every lane). The
// driver finishes its current subject, runs the end-of-run steps and pushes. Only files touched after it started count.
const STARTED = Date.now();
let stopping = false, child = null;
const stopRequested = () => stopping || [path.join(OUT, "STOP"), path.join(LANES, "STOP")].some((f) => { try { return fs.statSync(f).mtimeMs >= STARTED; } catch { return false; } });
const LANES = path.join(ROOT, "scratchpad", "lane-out"), OUT = path.join(LANES, LANE);
const DONE = path.join(OUT, "DONE.txt"), LOG = path.join(OUT, "driver.log"), LOCK = path.join(LANES, ".integrate.lock"), CLAIM_LOCK = path.join(LANES, ".claim.lock");
// --messages (below) only prints: no lane folder, no log.
const SHOW_MESSAGES = !!arg("--messages");
if (!SHOW_MESSAGES) fs.mkdirSync(OUT, { recursive: true });
const log = (m) => { if (SHOW_MESSAGES) return; const l = `${new Date().toTimeString().slice(0, 8)} ${m}`; console.log(l); fs.appendFileSync(LOG, l + "\n"); };
// Each step between and around sessions is checked against a CPU budget (user + system time, this driver's and its
// waited-for children's, from /proc/self/stat; waiting on the network or a lock costs none). A step over its budget is
// doing work it doesn't need (2026-12-07: pending.js re-validated every people audit to list 15, a minute of CPU at
// each people lane's start): it is logged as "slow:" and listed in scratchpad/lane-out/slow-steps.tsv, and the run
// goes on. Fix the step, then clear its line. Brandon, 2026-12-07.
const CPU_BUDGET = { pick: 20, books: 30, triage: 120, prepare: 60, validate: 30, integrate: 60, rebuild: 400, signal: 300 };
const TICK = (() => { try { return +execFileSync("getconf", ["CLK_TCK"]).toString().trim() || 100; } catch { return 100; } })();
const cpuSeconds = () => { const f = fs.readFileSync("/proc/self/stat", "utf8").split(") ")[1].split(" "); return (+f[11] + +f[12] + +f[13] + +f[14]) / TICK; };
function timed(step, fn) {
  const cpu0 = cpuSeconds(), wall0 = Date.now();
  try { return fn(); } finally {
    const cpu = cpuSeconds() - cpu0, wall = (Date.now() - wall0) / 1000;
    if (cpu > CPU_BUDGET[step]) {
      log(`slow: ${step} used ${cpu.toFixed(0)} s of CPU, over its ${CPU_BUDGET[step]} s budget (${wall.toFixed(0)} s wall)`);
      fs.appendFileSync(path.join(LANES, "slow-steps.tsv"), `${new Date().toISOString()}\t${LANE}\t${step}\t${cpu.toFixed(1)}\t${CPU_BUDGET[step]}\t${wall.toFixed(0)}\n`);
    }
  }
}
// An error nothing caught goes into the log too: printed only to the terminal, it was lost with the tmux pane, and a
// dead lane's log just stopped (lane 10, 2026-12-05). A failed child's stderr is in the message (execFileSync).
const logCrash = (e) => {
  try { log(`crashed: ${(e && e.stack) || e}${e && e.stderr && !String(e.message).includes(String(e.stderr).trim()) ? `\n${e.stderr}` : ""}`); } catch {}
  console.error(e);
  process.exit(1);
};
process.on("uncaughtException", logCrash);
process.on("unhandledRejection", logCrash);
const requestStop = (how) => { if (stopping) return; stopping = true; log(`stop requested (${how}): finishing the current subject; Ctrl-C again to quit now`); };
process.on("SIGINT", () => {
  if (!stopping) return requestStop("Ctrl-C");
  log("quit now; the current draft is kept for the next start");
  if (child) try { process.kill(-child.pid, "SIGTERM"); } catch {}
  process.exit(130);
});
if (process.stdin.isTTY) process.stdin.on("data", () => {}).on("end", () => requestStop("Ctrl-D"));
// A DONE line's subject is the last word before the first "|": agents copy INTEGRATED.txt's "<date> <line>" format and
// prefix the date (2026-11-19: undetected, every resume found its line and quit, and finished audits were dropped).
const lineId = (l) => l.split("|")[0].trim().split(/\s+/).pop();
const doneIds = () => new Set((fs.existsSync(DONE) ? fs.readFileSync(DONE, "utf8") : "").split("\n").map(lineId).filter(Boolean));
const run = (cmd, args, opts = {}) => spawnSync(cmd, args, { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28, detached: true, ...opts });
// Sessions run async, so a Ctrl-C is handled at once rather than when the session ends.
const runAsync = (cmd, args, env = {}) => new Promise((resolve) => {
  let out = "", err = "";
  const c = child = spawn(cmd, args, { cwd: ROOT, detached: true, stdio: ["ignore", "pipe", "pipe"], env: { ...process.env, ...env } });
  c.stdout.setEncoding("utf8").on("data", (d) => { out += d; });
  c.stderr.setEncoding("utf8").on("data", (d) => { err += d; });
  c.on("error", (e) => { child = null; resolve({ status: 1, stdout: out, stderr: String(e) }); });
  c.on("close", (code) => { child = null; resolve({ status: code === null ? 1 : code, stdout: out, stderr: err }); });
});
const git = (...a) => run("git", a);
// Commits only these paths (git commit -- paths), so a file someone else staged can neither ride along nor fail the
// commit. Returns "" when committed or nothing changed, else why it failed (a hook's message). 2026-11-24: a people
// audit citing reference books whose filenames tripped the commit-msg hook stayed staged, and every later commit of
// both lanes failed with it, unchecked, for two hours (31 audits logged as integrated, none committed).
// Another git process's .git/index.lock (the maintainer committing in this checkout) is waited out for up to two
// minutes (2026-11-25: alt-lite's commit hit one and was left uncommitted).
function commit(message, paths) {
  const locked = (r) => r.status && /index\.lock/.test(r.stderr + r.stdout);
  const retry = (...a) => { let r; for (let i = 0; i < 24 && locked(r = git(...a)); i++) execFileSync("sleep", ["5"], { detached: true }); return r; };
  const add = retry("add", "--", ...paths);
  if (add.status) return `commit failed: ${(add.stderr || add.stdout).trim().split("\n").slice(0, 3).join(" / ")}`;
  if (!git("diff", "--cached", "--quiet", "HEAD", "--", ...paths).status) return "";
  const r = retry("commit", "-q", "-m", message, "--", ...paths);
  return r.status ? `commit failed: ${(r.stderr || r.stdout).trim().split("\n").slice(0, 3).join(" / ")}` : "";
}
const draft = (id) => path.join(OUT, `${id}.json`);
// validate.js's re-audit gap error (scripts/validate.js "passes").
const GAP_ERROR = /"passes": a later pass comes at least \d+ days/;

// ---- picking ----
const tried = new Set(); // subjects this run already gave up on (not done after every resume)
const integrated = new Set(); // subjects this run integrated (--subjects)
function nextSubject() {
  const done = doneIds(), lib = require("./lib");
  const people = new Set(lib.peopleCatalog().map((p) => p.id));
  if (SUBJECTS) {
    for (const id of SUBJECTS) {
      if (tried.has(id) || integrated.has(id)) continue;
      if (KIND === "both") PEOPLE = people.has(id);
      // The queue (pending.js) waits out the re-audit gap; --subjects did not, and three passes ran that weren't due
      // (Brandon, 2026-11-26). A subject not yet due needs --gap-exception; a draft already started is carried on.
      const committed = PEOPLE ? lib.personPath(id) : lib.profilePath(id), today = new Date().toISOString().slice(0, 10);
      if (!GAP_EXCEPTION && !COMPARE && !fs.existsSync(draft(id)) && fs.existsSync(committed)) {
        const due = require("./validate").nextPassFrom(JSON.parse(fs.readFileSync(committed, "utf8")));
        if (due > today) { log(`${id}: not due for a later pass until ${due} (the re-audit gap); skipped. --gap-exception "<why> (<maintainer>, <date>)" runs it early`); tried.add(id); continue; }
      }
      return id;
    }
    return null;
  }
  for (const f of fs.readdirSync(OUT)) {
    const id = f.endsWith(".claim") ? f.slice(0, -6) : null;
    if (!id || tried.has(id) || (KIND !== "both" && PEOPLE !== people.has(id)) || (done.has(id) && !fs.existsSync(draft(id)))) continue;
    if (KIND === "both") PEOPLE = people.has(id);
    // A claim with no draft on an audit not yet due is a check lane's, left for its next start: taking it seeded a pass
    // the gap then refused, and the draft kept every lane off the subject (totalitarianism, kim-il-sung,
    // kaysone-phomvihane-thought, 2026-12-12 to 12-16).
    const committed = PEOPLE ? lib.personPath(id) : lib.profilePath(id);
    if (!GAP_EXCEPTION && !fs.existsSync(draft(id)) && fs.existsSync(committed)
      && require("./validate").nextPassFrom(JSON.parse(fs.readFileSync(committed, "utf8"))) > new Date().toISOString().slice(0, 10)) continue;
    return id; // a done claim is still to integrate
  }
  const next = (skip) => {
    const a = [path.join(__dirname, "next.js"), ...(KIND === "both" ? [] : [`--${KIND}`]), "--lane", ...(skip.length ? ["--skip", skip.join(",")] : [])];
    const j = JSON.parse(execFileSync("node", a, { cwd: ROOT, maxBuffer: 1 << 26, detached: true }).toString() || "null");
    if (j && KIND === "both") PEOPLE = j.kind === "person";
    return j && j.id;
  };
  const dirty = git("status", "--porcelain", "--", "audits/people", "audits/profiles").stdout
    .split("\n").map((l) => (l.slice(3).match(/([^/]+)\.json$/) || [])[1]).filter(Boolean);
  // next.js --lane passes over every lane's drafts and claims, but a people pick took about a minute then, and lanes
  // picking inside that window all chose the same subject (2026-11-24: Futurism taken by 5 lanes, Laozi by 3, Eva
  // Perón by 2 and committed twice). So the claim is checked and written under a lock, and a subject another lane
  // claimed meanwhile is skipped and the pick run again.
  const skip = [...dirty];
  for (;;) {
    const id = next(skip);
    if (!id) return null;
    const taken = locked(() => {
      const other = fs.readdirSync(LANES, { withFileTypes: true }).some((d) => d.isDirectory() && d.name !== LANE
        && [".claim", ".json"].some((x) => fs.existsSync(path.join(LANES, d.name, id + x))));
      if (!other && !DRY) fs.writeFileSync(path.join(OUT, `${id}.claim`), `${new Date().toISOString()}\n`);
      return other;
    }, CLAIM_LOCK);
    if (!taken) return id;
    log(`${id}: claimed by another lane during the pick; picking again`);
    skip.push(id);
  }
}

// ---- sessions ----
// The color request goes only to a subject with no entry yet, and carries the entry's format and the rule
// (CONTRIBUTING.md, "Ideology colors"), so the session needn't open audits/ideology-colors.json, 1,271 entries
// (Brandon, 2026-11-29: "let the session see only things it needs").
const COLOR_FORMAT = '{"colors": [{"name": "green", "hex": "#2E8B57"}], "basis": "flag | party | symbol | known | inherited | guess", "source": "<url>", "note": "<what the color comes from>", "verified": false}';
const COLOR_RULE = `Use the color tradition a source documents (its flag, a party's color, its symbol); where none is documented, a best guess grounded in its imagery, with "basis": "guess" and a note starting "guess: ". Add "verified": false when it comes from general knowledge rather than a source you looked up. The format: ${COLOR_FORMAT}`;
const hasColor = (id) => { try { return !!JSON.parse(fs.readFileSync(path.join(ROOT, "audits", "ideology-colors.json"), "utf8"))[id]; } catch { return true; } };
const COLOR = (id) => PEOPLE || hasColor(id) ? "" : ` The subject has no color on the site yet: ${TOOL_SERVER ? "give it one with set_color" : `write one to scratchpad/lane-out/${LANE}/${id}.color.json`}, unless you record it as not ideas of what society should be. ${COLOR_RULE}`;
// A later pass starts from a draft the driver seeds from the committed audit, without its Wikipedia citations
// (scripts/cleanup.js dropWikipedia; Brandon, 2026-11-26), notes, scope or reasons for its nulls; prepare() below then
// takes out what fails today's rules and keeps the remaining answers from the session.
// The subject's committed audit: the working copy, or with --compare the one at that revision (null if none).
function committedAudit(id) {
  const file = PEOPLE ? require("./lib").personPath(id) : require("./lib").profilePath(id);
  if (!COMPARE) return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, "utf8")) : null;
  const r = require("child_process").spawnSync("git", ["show", `${COMPARE}:${path.relative(ROOT, file)}`], { cwd: ROOT, encoding: "utf8", maxBuffer: 1 << 28 });
  return r.status === 0 ? JSON.parse(r.stdout) : null;
}
const earlierFile = (id) => path.join(OUT, ".settled", `${id}.missing-statements.json`);
// The earlier passes' missing statements, kept aside by seedLaterPass, go back into the draft ahead of this pass's own;
// one this pass asked for again with the same text is kept once.
function earlierRequests(id) {
  if (!fs.existsSync(earlierFile(id))) return;
  const a = JSON.parse(fs.readFileSync(draft(id), "utf8")), earlier = JSON.parse(fs.readFileSync(earlierFile(id), "utf8"));
  const norm = (m) => String((m && m.text) || "").trim().toLowerCase(), own = Array.isArray(a.missingStatements) ? a.missingStatements : [];
  // Their sources are the earlier audit's ids: each is matched to this pass's source with the same URL, and one the
  // pass no longer has is dropped; a request left with none goes (bundism, 2026-12-01: it was put back citing s2, which
  // this pass had dropped, and the integrated audit failed validate.js).
  const urlOf = new Map(((committedAudit(id) || {}).sources || []).map((x) => [x.id, x.url]));
  const now = a.sources || [], lost = [];
  const kept = earlier.map((m) => ({ ...m, sources: [...new Set((m.sources || []).map((sid) => {
    const u = urlOf.get(sid), same = u && now.find((x) => require("./lib").sameUrl(x.url, u));
    return same ? same.id : !u && now.some((x) => x.id === sid) ? sid : null;
  }).filter(Boolean))] })).filter((m) => m.sources.length || (lost.push(m.text), false));
  if (lost.length) log(`${id}: ${lost.length} earlier missing statement(s) dropped, their sources gone from this pass: ${lost.map((t) => `"${String(t).slice(0, 60)}"`).join("; ")}`);
  const seen = new Set(kept.map(norm));
  a.missingStatements = [...kept, ...own.filter((m) => !seen.has(norm(m)))];
  fs.writeFileSync(draft(id), require("./lib").formatAudit(a));
}
function seedLaterPass(id) {
  if (fs.existsSync(draft(id))) return;
  const a = committedAudit(id);
  if (!a) return;
  const w = require("./cleanup").dropWikipedia(a);
  // The pass's own fields are the driver's, not the session's (Brandon, 2026-11-26: the first seeded pass, of
  // Anarcha-feminism, was carried on as earlier work and kept its old date, no "rules" and no "passes"): today's
  // rules, so every check judges the draft by them; today's date; the earlier passes listed (an audit with one pass
  // lists it from its "auditor" and "auditedAt"). Today's entry goes in with exceptGap, naming the engine until a
  // session has run and the model after; the model joins "auditor" once known. The session sees neither field (hidePass).
  const today = new Date().toISOString().slice(0, 10);
  if (!Array.isArray(a.passes) || !a.passes.length) a.passes = [{ auditor: [].concat(a.auditor || [])[0], auditedAt: a.auditedAt }];
  a.rules = require("./validate").CURRENT_RULES;
  a.auditedAt = today;
  // The earlier pass's notes go (Brandon, 2026-11-26): Political moderate's session read "a positional and
  // methodological label, so most substantive policy answers are low-confidence" from them first, took it as settled
  // and searched nothing. Each pass writes its own. So does the scope (Brandon, 2026-11-26): its rerun carried the
  // October scope's "many answers are low-confidence" into the new one, and the sessions took it as leave to search
  // nothing; each pass writes it afresh from the defining sources.
  delete a.notes;
  delete a.scope;
  // So do the summary and further reading (Brandon, 2026-11-28): the same kind of text as the scope, the earlier
  // model's account of what the subject holds. The earlier missing statements stay requests (statements-check.js
  // counts them), so the driver keeps them aside and adds them back when it integrates the pass (earlierRequests).
  delete a.summary;
  delete a.furtherReading;
  if (Array.isArray(a.missingStatements) && a.missingStatements.length) {
    fs.mkdirSync(path.dirname(earlierFile(id)), { recursive: true });
    fs.writeFileSync(earlierFile(id), JSON.stringify(a.missingStatements, null, 2) + "\n");
  }
  delete a.missingStatements;
  // A null carries no reason (Brandon, 2026-11-26; validate.js): one written before that rule goes here.
  for (const [sid, ans] of Object.entries(a.answers || {})) if (!ans || ans.value === null || ans.value === undefined) a.answers[sid] = { value: null, sources: [], rationale: "" };
  fs.writeFileSync(draft(id), require("./lib").formatAudit(a));
  log(`${id}: later pass; ${w.nulled} answer(s) citing Wikipedia nulled${w.requests ? `, ${w.requests} missing statement(s) dropped` : ""}`);
}
// An eponymous ideology (audits/namesakes.json: Leninism, Stalinism, Trumpism) is handed the maintainer's reference
// books by its namesake and about them (biographies, named "<title> (about <Person>, by <author>).txt"): a biography
// counts for the ideology as scholarship defining it, though never as the person's own book (Brandon, 2026-11-21).
function namesakeBooks(id) {
  if (PEOPLE) return "";
  let person;
  try { person = JSON.parse(fs.readFileSync(path.join(ROOT, "audits", "namesakes.json"), "utf8")).namesakes[id]; } catch { return ""; }
  if (!person) return "";
  const { nameMatcher, CORPORA } = require("./prefetch-books");
  const dir = path.join(CORPORA, "reference", "text");
  if (!fs.existsSync(dir)) return "";
  const entry = require("./lib").peopleCatalog().find((p) => p.name === person) || { name: person };
  const by = nameMatcher(entry), about = nameMatcher({ name: person, wikipedia: entry.wikipedia });
  const files = fs.readdirSync(dir).filter((f) => by(f.split(" - ")[0]) || (/\(about [^)]*\bby\b/i.test(f) && about(f.replace(/^.*\(about ([^,)]*).*$/, "$1 - x"))));
  if (!files.length) return "";
  log(`${id}: ${files.length} reference book(s) by or about ${person}`);
  return `\n\nThe maintainer's reference library (~/.cache/political-ideology-atlas/corpora/reference/text/) holds these books by or about ${person}, whom \`${id}\` is named after. Search each for the statements' topics: the namesake's own books are primary sources, and books about them (biographies) are scholarship defining the subject (audits/AUDIT_RULES.md on supplied texts):\n${files.map((f) => `- ${f}`).join("\n")}`;
}
// Books on the ideology (scripts/ideology-books.js, Brandon 2026-11-25): before the pass, the books its Wikipedia
// article lists (further reading, bibliography, notable works), the committed audit's key works and key figure's own
// books, and archive.org books named after it, wherever archive.org has the full text open. Re-audits had nulled what no defining source tied without opening
// the scholarship that would tie it (Libertarian socialism, Monarchism).
function fetchBooks(id) {
  if (PEOPLE) return null;
  const r = run("node", ["scripts/ideology-books.js", id], { timeout: 30 * 60000 });
  let ix = null;
  try { ix = JSON.parse(fs.readFileSync(path.join(require("./ideology-books").DIR, id, "index.json"), "utf8")); } catch {}
  log(`${id}: books: ${r.error ? `stopped (${r.error.code}): ${ix ? ix.books.length : 0} downloaded so far` : r.status ? `failed: ${failure(r.stdout + r.stderr)}` : ix ? `${ix.books.length} downloaded, ${ix.lending.length} lending-only, ${ix.missing.length} not on archive.org` : r.stdout.trim().split("\n").pop()}`);
  return ix;
}
const BOOKS_NOTE = (dir) => `They were found by title, not read: open each, and whether it is the subject's own text or scholarship defining it (audits/AUDIT_RULES.md) is your call, as for any source. Search each for the statements' topics (${TOOL_SERVER ? `passages with --in ${dir}/` : `\`grep -i -n\` in ${dir}/`}, in the book's language), cite it by the url given (its archive.org page, or another page for the book), and name the chapter or page in each rationale that rests on it. Books listed under its "lending" and "missing" in index.json are leads you may look for elsewhere.`;
function bookList(books, id, intro) {
  if (!books || !books.length) return "";
  const dir = `~/.cache/political-ideology-atlas/corpora/ideology-books/${id}`;
  return `\n\n${intro} (full text, local, in ${dir}/):\n${books.map((b) => `- ${b.file} (${b.url}; ${b.from})`).join("\n")}\n${BOOKS_NOTE(dir)}`;
}
const booksAtStart = (id) => bookList(startBooks.get(id), id, `Books on \`${id}\` are downloaded`);
const startBooks = new Map();
// An ideology's other names (the Wikipedia redirects to its article) go in the first message, so the session searches
// under them from the start instead of finding them late (Brandon, 2026-11-23). The coatrack check already accepts
// them as aliases. Plain other names (Brandon, 2026-11-26: the Wikipedia mechanics were clutter). Its names in other
// languages that the check counts too (coatrack-check.js countedTranslations; Brandon, 2026-11-29).
function otherNames(id) {
  if (PEOPLE) return "";
  const names = [...new Set([...require("./lib").wikipediaOtherNames(id), ...require("./coatrack-check").countedTranslations(id)])];
  if (!names.length) return "";
  return ` Other names for it: ${names.map((n) => `"${n}"`).join(", ")}; search under them too. They count as aliases already: don't list them in "aliases".`;
}
// Lane sessions run with AUDIT_LANE=1: .claude/hooks/statement-text-only.js then refuses statements.json, so a session
// sees each statement's text alone (writeStatements), never the site's agree/disagree explanations and notes.
// AUDIT_DRAFT, the draft's path, lets .claude/hooks/draft-via-scripts.js refuse any tool call naming the draft except
// as the draft argument of set-answers.js, set-fields.js and check-quotes.js.
const LANE_ENV = { AUDIT_LANE: "1" };
const doneMark = (id) => path.join(OUT, `${id}.done`);
// The session working on a subject ("<engine> <session id>"), kept until the subject is integrated or left for review.
const sessionFile = (id) => path.join(OUT, `${id}.session`);
const savedThread = (id) => { try { const [e, t] = fs.readFileSync(sessionFile(id), "utf8").trim().split(/\s+/); return e === ENGINE && t ? t : null; } catch { return null; } };
// Encapsulation: a session is told what bears on its own work (the statements to answer, the file, where to search,
// how it ends, and how its own context behaves, such as compaction) and nothing outside it: never what another
// session did or will do, or that other answers exist (Brandon, 2026-11-29; 2026-11-26: "earlier phases have been
// searched" let sessions quit before the end, and "if it has been worked on already, carry on from it" had them repair
// answers instead of researching). Neither what a session can't search nor the special tools for particular sites are
// listed (Brandon, 2026-11-26: clutter that confuses the task): get.js and no-direct-fetch.js print the tool to use
// when a session reaches for such a site.
const SEARCH = (id) => `local texts (the local corpora, ~/.cache/political-ideology-atlas/corpora/, listed in its README.md; the maintainer's reference library, in its reference/ folder; the books downloaded on the subject, scratchpad/sources/${id}/${PEOPLE ? "" : ` and ~/.cache/political-ideology-atlas/corpora/ideology-books/${id}/`}) and the web (${TOOL_SERVER ? "WebSearch, fetch_page, wikipedia and youtube" : `web searches, \`node scripts/get.js ${id} <url>\`, scripts/wiki.js and scripts/yt.js`}).`;
// The statements a session answers are listed in <id>.statements.txt, and its file holds only their answers
// (prepare): the answers that pass today's rules are kept aside, so there is nothing to carry on from (Brandon,
// 2026-11-26). Each statement is searched for, and the end condition names that (Brandon, 2026-11-26: with "When the
// audit is done" the sessions answered what the main texts state outright and stopped).
// Each answer is written as soon as a source states it (Brandon, 2026-11-29: with "one by one", Haiku sessions
// researched first and wrote late, so compaction and the usage limit lost what they had found; 53 of 172 wrote nothing).
const statementsFile = (id) => path.join(OUT, `${id}.statements.txt`);
// A Claude session (the tool server) reaches its draft, statements and done mark only through tools, so the messages name
// those instead of paths.
const DRAFT_REF = (id) => TOOL_SERVER ? "your draft" : `scratchpad/lane-out/${LANE}/${id}.json`;
const ANSWER_RULE = (id) => `Answer the statements ${TOOL_SERVER ? "the statements tool lists" : `listed in scratchpad/lane-out/${LANE}/${id}.statements.txt`}, in ${DRAFT_REF(id)}, from ${SEARCH(id)}${PEOPLE ? " A listed statement that already has an answer rests on the person's words alone: their record (acts) on that statement outweighs it (record over words, audits/AUDIT_RULES.md); look for one, and with no record leave the answer as it is." : ""} Number new sources on from the existing ones.${PEOPLE ? "" : " If a text gives another name for the subject that \"aliases\" lacks, add it with its reason and evidence (audits/PROMPT_IDEAS.md, Aliases)."} Write each answer with ${TOOL_SERVER ? "set_answers" : "set-answers.js"} as soon as a source states the subject's position, then go on searching. This keeps ${TOOL_SERVER ? "the statements list" : "the statements file"} short and saves your answers if the context is compacted. A statement you searched and found nothing for needs no null answer: whatever is still listed when you finish is left null. When you have searched for every statement, ${TOOL_SERVER ? "call mark_done and end your turn (the driver validates the draft and sends back what to fix)" : `create the empty file scratchpad/lane-out/${LANE}/${id}.done and end your turn; don't run validate.js (the driver validates the file and sends back what to fix)`}.`;
// An ideology's session first does what PROMPT_IDEAS.md section 2 settles (scope, sources, aliases, key figure, key works),
// then the answers, in the same session (Brandon, 2026-11-27).
const SCOPE = (id) => PEOPLE ? "" : `First do audits/PROMPT_IDEAS.md sections 1 and 2: find the defining sources and write the scope, sources, aliases, key figure and key works into ${DRAFT_REF(id)} (completing what it already has).${otherNames(id)} Then: `;
const START = (id) => `Follow audits/PROMPT_LANE.md. Your subject is \`${id}\`. ${SCOPE(id)}${ANSWER_RULE(id)}${COLOR(id)}${namesakeBooks(id)}${booksAtStart(id)}${prepNote(id)}${TOOL_SERVER ? TOOLS_NOTE : ""}`;
// A Claude session gets only the audit tool server (scripts/audit-tools.js, bound to its subject and draft) and
// WebSearch, in place of Bash, Read, Write, Edit, Grep and Glob (Brandon, 2026-11-29: "I guess audit tool server it is,
// then"; the default for Claude since that evening's pilots). The server gives the docs' commands as its tools. What
// goes wrong the session reports with report_issue (scratchpad/lane-out/session-issues.tsv); the server logs failed
// calls itself (tool-errors.tsv). Codex sessions keep the shell, and their messages name paths and commands.
const TOOL_SERVER = ENGINE === "claude";
const TOOLS_NOTE = "\n\nYour tools are this session's audit tools and WebSearch; the docs give each command as its tool, with the subject and draft filled in for you. If you need a tool you don't have, a tool fails or gives a confusing result, or an instruction is unclear, report it with report_issue, then go on with what you have.";
const RESUME = (id) => `Go on with \`${id}\` where you left off, through to ${TOOL_SERVER ? "calling mark_done" : `creating scratchpad/lane-out/${LANE}/${id}.done`}.`;
// A saved copy of each cited source that has none (scripts/save-sources.js), so the check below can run on it rather
// than the session getting "no saved copy to check" (Brandon, 2026-11-27: fidelismo).
function saveSources(id, when) {
  try {
    for (const r of require("./save-sources").saveSources(id, draft(id))) log(`${id}:${when} ${r.source} had no saved copy: ${r.result}`);
  } catch (e) { log(`${id}:${when} saving sources failed: ${e.message.split("\n")[0]}`); }
}
// The sources validate.js fails, out of the answers (scripts/cleanup.js dropFailing): logged, and returned as a note
// for the next session.
function dropFailing(id, when, keepUnused = false) {
  try {
    const f = require("./cleanup").dropFailing(OUT, id, PEOPLE, keepUnused), w = f.wikipedia.nulled + f.wikipedia.requests;
    if (f.untied.length) log(`${id}:${when} untied source(s) ${f.untied.join(", ")} taken out of the answers`);
    if (f.wikipedia.nulled) log(`${id}:${when} ${f.wikipedia.nulled} answer(s) citing Wikipedia nulled`);
    if (f.wikipedia.sources) log(`${id}:${when} ${f.wikipedia.sources} Wikipedia source(s) removed${f.wikipedia.entries ? `, with ${f.wikipedia.entries} alias, key figure or key work reference(s) to them` : ""}`);
  } catch (e) { log(`${id}:${when} dropping failing sources failed: ${e.message.split("\n")[0]}`); }
}
// Answers validate.js fails under today's rules are nulled, to be answered afresh (scripts/cleanup.js nullFailing).
function nullFailing(id, when) {
  try {
    const n = require("./cleanup").nullFailing(OUT, id, PEOPLE), w = n.wikipedia || {};
    if (w.sources) log(`${id}:${when} ${w.sources} Wikipedia source(s) removed${w.nulled ? `, ${w.nulled} answer(s) citing them nulled` : ""}${w.entries ? `, ${w.entries} alias, key figure or key work reference(s) to them dropped` : ""}`);
    if (n.wikiNames) log(`${id}:${when} ${n.wikiNames} alias(es) listed for Wikipedia's own names (REDIRECT, TRANSLATION) removed`);
    if (n.length) log(`${id}:${when} nulled ${n.length} failing answer(s):\n${[...new Set(n.map((s) => n.reasons[s]))].map((r) => `  ${r}`).join("\n")}`);
  } catch (e) { log(`${id}:${when} nulling failing answers failed: ${e.message.split("\n")[0]}`); }
}
// The answers a session doesn't work on are kept aside in OUT/.settled/<id>.json while it runs (Brandon, 2026-11-26:
// feed only the unanswered statements). restoreSettled puts them back (they win over the draft's) before anything
// validates, merges or drops unused sources: cleanup.js would otherwise drop the sources only they cite.
// The sources the settled answers cite are kept aside with them (.settled/<id>.sources.json) and put back if the session
// removed one (Brandon, 2026-11-28): the session may remove a source from the draft (set-fields.js), but the settled
// answers citing it keep it; otherwise they would be nulled. A source the session gave another URL under the same id is logged.
const settledFile = (id) => path.join(OUT, ".settled", `${id}.json`);
const settledSourcesFile = (id) => path.join(OUT, ".settled", `${id}.sources.json`);
// What the session wrote this pass, kept across restarts (Brandon, 2026-11-29): set-answers.js lists the statements it
// writes in .settled/<id>.written.json, which restoreSettled clears. A restart (usage limit, driver stopped) then put
// the session's nulls (searched, nothing found) back in the statements file, and refused its own earlier answers as
// "settled from an earlier pass": the christian-libertarianism session resumed with 277 statements left in its
// context and 443 in the file. .settled/<id>.wrote.json keeps the ids it wrote ("written") and those it wrote as null
// ("nulls") until the pass ends (integrated, or left invalid). An answer it wrote that prepare's checks null reopens.
const wroteFile = (id) => path.join(OUT, ".settled", `${id}.wrote.json`);
const readWrote = (id) => { try { const w = JSON.parse(fs.readFileSync(wroteFile(id), "utf8")); return { written: new Set(w.written || []), nulls: new Set(w.nulls || []) }; } catch { return { written: new Set(), nulls: new Set() }; } };
const dropWrote = (id) => { if (fs.existsSync(wroteFile(id))) fs.unlinkSync(wroteFile(id)); };
// The driver's fields are kept aside in .settled/<id>.pass.json while a session runs, and the driver puts them back
// after (Brandon, 2026-11-28): the model fields, "auditor" and "passes" (the session doesn't see which models did
// earlier passes, or its own; the driver records them); "rules" and "auditedAt"; and "reviews", the record of the
// nulling sweeps run on the audit (a count of answers nulled could read as leave to null). Whatever the session wrote
// under those keys gives way to them. validate.js accepts a --dir draft that carries none of them.
const passFile = (id) => path.join(OUT, ".settled", `${id}.pass.json`);
const DRIVER_FIELDS = ["auditor", "passes", "rules", "auditedAt", "reviews"];
function hidePass(id) {
  if (!fs.existsSync(draft(id)) || fs.existsSync(passFile(id))) return;
  const a = JSON.parse(fs.readFileSync(draft(id), "utf8")), kept = {};
  for (const k of DRIVER_FIELDS) if (k in a) { kept[k] = a[k]; delete a[k]; }
  kept.order = Object.keys(JSON.parse(fs.readFileSync(draft(id), "utf8"))); // to put them back where they were
  fs.mkdirSync(path.dirname(passFile(id)), { recursive: true });
  fs.writeFileSync(passFile(id), JSON.stringify(kept, null, 2) + "\n");
  fs.writeFileSync(draft(id), require("./lib").formatAudit(a));
}
function restorePass(id) {
  if (!fs.existsSync(passFile(id))) return;
  if (fs.existsSync(draft(id))) {
    const a = JSON.parse(fs.readFileSync(draft(id), "utf8")), kept = JSON.parse(fs.readFileSync(passFile(id), "utf8"));
    const wrote = DRIVER_FIELDS.filter((k) => k in a);
    if (wrote.length) log(`${id}: the session wrote ${wrote.map((k) => `"${k}"`).join(" and ")}; replaced by the driver's`);
    for (const k of DRIVER_FIELDS) { if (k in kept) a[k] = kept[k]; else delete a[k]; }
    const order = [...(kept.order || []).filter((k) => k in a), ...Object.keys(a).filter((k) => !(kept.order || []).includes(k))];
    fs.writeFileSync(draft(id), require("./lib").formatAudit(Object.fromEntries(order.map((k) => [k, a[k]]))));
  }
  fs.unlinkSync(passFile(id));
}
function restoreSettled(id) {
  restorePass(id);
  if (!fs.existsSync(settledFile(id))) return;
  if (fs.existsSync(draft(id))) {
    const a = JSON.parse(fs.readFileSync(draft(id), "utf8"));
    const settled = JSON.parse(fs.readFileSync(settledFile(id), "utf8"));
    const writtenNow = path.join(OUT, ".settled", `${id}.written.json`);
    if (fs.existsSync(writtenNow)) {
      const w = readWrote(id);
      for (const sid of JSON.parse(fs.readFileSync(writtenNow, "utf8"))) {
        w.written.add(sid);
        if (settled[sid] && settled[sid].value === null) w.nulls.add(sid); else w.nulls.delete(sid);
      }
      fs.writeFileSync(wroteFile(id), JSON.stringify({ written: [...w.written], nulls: [...w.nulls] }) + "\n");
    }
    a.answers = { ...(a.answers || {}), ...settled };
    if (fs.existsSync(settledSourcesFile(id))) {
      const list = Array.isArray(a.sources) ? a.sources : [], back = [];
      // Only the sources the settled answers still cite: an answer written again may have dropped one.
      const cited = new Set(Object.values(settled).flatMap((x) => (x && x.sources) || []));
      for (const s of JSON.parse(fs.readFileSync(settledSourcesFile(id), "utf8")).filter((s) => cited.has(s.id))) {
        const now = list.find((x) => x.id === s.id);
        if (!now) { list.push(s); back.push(s.id); }
        else if (now.url !== s.url) log(`${id}: ${s.id}, cited by settled answers, now points to ${now.url} (was ${s.url})`);
      }
      a.sources = list.sort((x, y) => +x.id.slice(1) - +y.id.slice(1));
      if (back.length) log(`${id}: source(s) ${back.join(", ")} removed in the session but cited by settled answers: put back`);
    }
    fs.writeFileSync(draft(id), require("./lib").formatAudit(a));
  }
  fs.unlinkSync(settledFile(id));
  if (fs.existsSync(settledSourcesFile(id))) fs.unlinkSync(settledSourcesFile(id));
  const written = path.join(OUT, ".settled", `${id}.written.json`);
  if (fs.existsSync(written)) fs.unlinkSync(written);
}
// The open statements: no answer yet, and for a person an answer that cites no action source (words only): a record
// found replaces their words (audits/AUDIT_RULES.md, "Record over words").
const known = (ans) => ans && ans.value !== null && ans.value !== undefined;
function openStatements(a) {
  const actions = new Set((a.sources || []).filter((s) => s.evidence === "action").map((s) => s.id)), answers = a.answers || {};
  return require("./lib").allStatements().map((s) => s.id)
    .filter((sid) => !known(answers[sid]) || (PEOPLE && !(answers[sid].sources || []).some((x) => actions.has(x))));
}
// Keeps every answer but the open ones aside, gives each open statement an empty entry, and lists them in
// <id>.statements.txt. Returns their ids.
function hideSettled(id) {
  restoreSettled(id);
  const a = JSON.parse(fs.readFileSync(draft(id), "utf8")), wrote = readWrote(id);
  // A null the session wrote this pass stays answered (searched, nothing found); one a check made stays open.
  const ids = openStatements(a).filter((sid) => !(wrote.nulls.has(sid) && !known((a.answers || {})[sid]))), open = new Set(ids);
  const settled = {}, answers = {};
  for (const [sid, ans] of Object.entries(a.answers || {})) (open.has(sid) ? answers : settled)[sid] = ans;
  for (const sid of ids) if (!answers[sid]) answers[sid] = { value: null, sources: [], rationale: "" };
  a.answers = answers;
  fs.mkdirSync(path.dirname(settledFile(id)), { recursive: true });
  fs.writeFileSync(settledFile(id), JSON.stringify(settled, null, 2) + "\n");
  // set-answers.js lets the session write again what it wrote earlier this pass, before a restart too.
  if (wrote.written.size) fs.writeFileSync(path.join(OUT, ".settled", `${id}.written.json`), JSON.stringify([...wrote.written]) + "\n");
  const cited = new Set(Object.values(settled).flatMap((x) => (x && x.sources) || []));
  fs.writeFileSync(settledSourcesFile(id), JSON.stringify((a.sources || []).filter((s) => cited.has(s.id)), null, 2) + "\n");
  fs.writeFileSync(draft(id), require("./lib").formatAudit(a));
  hidePass(id);
  writeStatements(id, ids);
  return ids;
}
// Only each statement's id and text (Brandon, 2026-11-26): the site's agree/disagree explanations and notes don't
// affect audits and confused Sonnet; statement-text-only.js keeps the session off statements.json. The model quiz stopped pointing at them during the Sonnet self-checks
// (855497488, 2026-11-19), the same retake that made "never", hedges and "always" wording errors.
function writeStatements(id, ids) {
  const set = new Set(ids);
  // Plain text, one "id: text" line per statement under its theme (Brandon, 2026-11-27): every session wrote a script to
  // turn the JSON into such a list and printed it, often twice, about 7k tokens carried on every later turn.
  const byTheme = new Map();
  for (const s of require("./lib").allStatements().filter((s) => set.has(s.id))) {
    if (!byTheme.has(s.theme)) byTheme.set(s.theme, []);
    byTheme.get(s.theme).push(`${s.id}: ${s.text}`);
  }
  fs.writeFileSync(statementsFile(id), require("./lib").statementsHeader(set.size) + "\n" + [...byTheme].map(([t, l]) => `\n## ${t || "Other"}\n${l.join("\n")}`).join("\n") + "\n");
  const old = statementsFile(id).replace(/\.txt$/, ".json");
  if (fs.existsSync(old)) fs.unlinkSync(old);
}
// Before the session: failing sources and answers out, the rest kept aside. What validate.js still reports that no
// script fixes goes in the first message (prepNote), as problems in the file to fix. Returns the re-audit gap's error
// lines, if any: a pass the gap doesn't allow has no fix a session can make.
const prepNotes = new Map();
const prepare = (id, when) => timed("prepare", () => prepareDraft(id, when));
function prepareDraft(id, when) {
  restoreSettled(id);
  // A first audit starts from a draft with the catalog's id, name and article: the
  // session got no statements file and no draft, and said it couldn't start (neil-kinnock, 2026-11-26).
  if (!fs.existsSync(draft(id))) {
    const lib = require("./lib"), entry = (PEOPLE ? lib.peopleCatalog() : lib.catalog()).find((x) => x.id === id) || {};
    fs.mkdirSync(path.dirname(draft(id)), { recursive: true });
    // The pass's own fields are the driver's, as for a later pass (seedLaterPass); "auditor" gets the model once a
    // session has run.
    fs.writeFileSync(draft(id), lib.formatAudit({ id, name: entry.name || id, auditedAt: new Date().toISOString().slice(0, 10),
      auditor: MODEL || ENGINE, rules: require("./validate").CURRENT_RULES, wikipedia: entry.wikipedia || null, sources: [], answers: {} }));
  }
  saveSources(id, when);
  dropFailing(id, when, true);
  nullFailing(id, when);
  const all = otherErrors(id).split("\n").filter(Boolean), gap = all.filter((l) => GAP_ERROR.test(l));
  if (gap.length) return gap.join("\n");
  const lines = all.map((l) => `- ${l.replace(/^error:\s*/, "")}`);
  const ids = hideSettled(id);
  prepNotes.set(id, lines.length ? `\n\nvalidate.js reports these problems in ${DRAFT_REF(id)}; fix each:\n${asTools(id, lines.join("\n"))}` : "");
  log(`${id}:${when} ${ids.length} statement(s) to answer${lines.length ? `, ${lines.length} other problem(s) for the session to fix` : ""}`);
  return "";
}
function prepNote(id) {
  const note = prepNotes.get(id) || "";
  prepNotes.delete(id);
  return note;
}
// Validator errors but for statements without an answer (the session answers those).
const otherErrors = (id) => errorsIn(["--dir", path.relative(ROOT, OUT)], id).split("\n").filter((l) => l.trim() && !/no answer for '|statements? ha(s|ve) no answer yet/.test(l)).join("\n");
// No validate.js command in it: a hook refuses that in a session, and monarchism-in-brazil's three fix rounds
// (2026-11-29) were spent asking to run it.
// validate.js names its commands as shell lines; a tool-server session has the tools (techno-populism, 2026-12-04:
// "node scripts/tie-source.js ... --dir ..." isn't there to run).
const asTools = (id, t) => TOOL_SERVER ? t.replace(/`node scripts\/(tie|drop)-source\.js ([^`]*)`/g, (_, k, rest) => `\`${k}_source ${rest.split(/\s+/).filter((x, i, a) => x !== id && x !== "--dir" && a[i - 1] !== "--dir").join(" ")}\``) : t;
const FIX = (id, errors) => `validate.js reports these errors in ${DRAFT_REF(id)}:\n${asTools(id, errors)}\nFix them with ${TOOL_SERVER ? "your tools" : "the tools in audits/PROMPT_LANE.md, Tools,"} and reply; the driver validates ${TOOL_SERVER ? "the draft" : "the file"} again.`;

// Why a child process failed, for the log: an uncaught error's message and where it was thrown, not the last lines of
// its stack trace (2026-11-22: six audits logged "tests failed: } /  / Node.js v24.14.0" for a test.js assertion);
// otherwise the output's last non-empty lines.
function failure(out, n = 3) {
  const lines = (out || "").split("\n").map((l) => l.trimEnd());
  const i = lines.findIndex((l) => /^([A-Z]\w*)?Error\b[^:]*: /.test(l));
  if (i > -1) {
    const at = lines.slice(i + 1).map((l) => /^\s+at .*?\(?([^\s()]+):(\d+):\d+\)?$/.exec(l)).find(Boolean);
    return lines[i] + (at ? ` (${path.relative(ROOT, at[1])}:${at[2]})` : "");
  }
  return lines.filter((l) => l.trim() && !/^Node\.js v\d/.test(l)).slice(-n).join(" / ");
}
// Runs one turn (new session, or resume of `thread`); returns the session id.
// Sessions are compartmentalized (Brandon, 2026-11-26): no memories and no AGENTS.md, only the driver's message and the
// files it points to. The maintainer's memory index and AGENTS.md (how to run lanes, costs, pilots) reached every
// session through the automatic context. Hooks still apply. Codex keeps its global ~/.codex/AGENTS.md.
// Nor do they inherit the maintainer's effort level (~/.claude/settings.json, "medium"), and Claude Code's "The user
// hasn't heard from you in a while" reminder is off: no one waits on a lane. Sessions at medium effort, nudged after
// about five tool calls, answered the statements a main text states outright and stopped (Brandon, 2026-11-26).
// The 1M context is off: a session that let its context grow toward 1M re-read all of it from cache every turn
// (Brandon, 2026-11-30: "otherwise it's a lot of cache hits").
const ISOLATED = { ENABLE_CLAUDEAI_MCP_SERVERS: "false", CLAUDE_CODE_DISABLE_AUTO_MEMORY: "1", CLAUDE_CODE_DISABLE_CLAUDE_MDS: "1", CLAUDE_CODE_SILENT_TURN_REMINDER: "0", CLAUDE_CODE_DISABLE_1M_CONTEXT: "1" };
// Claude sessions get scripts/lane-system-prompt.md in place of Claude Code's default system prompt, which is written for
// an interactive coding assistant: "When you have enough information to act, act", confirm before acting, searches as
// "quick and cheap" or "several times the cost". At high effort without the reminder, web sessions still stopped after a
// few searches (Brandon, 2026-11-26).
const SYSTEM_PROMPT = path.join(__dirname, "lane-system-prompt.md");
// A Claude session (the tool server) has no working directory or hooks to be told about: its copy drops that sentence.
function systemPrompt() {
  if (!TOOL_SERVER) return SYSTEM_PROMPT;
  const file = path.join(OUT, "system-prompt.md");
  fs.writeFileSync(file, fs.readFileSync(SYSTEM_PROMPT, "utf8").replace(/Your working directory is the repository root\. Hooks may refuse a tool call; the refusal says what to use instead\. /, ""));
  return file;
}
// A session that hits the account's usage limit ("You've hit your 5-hour limit · resets 2pm (America/New_York)") is
// resumed once the limit resets, in the same session and with the same message; the wait doesn't count as one of the
// RESUMES. Before, every resume failed at once on the limit and the subject was left for a restart by hand, which
// began a new session (Brandon, 2026-11-28). The reset time is read as local time, plus a minute; with none to read,
// the driver tries again every 15 minutes. A graceful stop (Ctrl-C, Ctrl-D, STOP) doesn't end the wait: it finishes the
// current subject, so the driver waits for the reset and resumes (Brandon, 2026-11-28: a STOP sent to end the run after
// the current subjects ended every lane's wait instead). --until or a second Ctrl-C ends it: the draft and the session
// are kept, and the next start resumes that session (<id>.session).
const USAGE_LIMIT = /hit your .*limit|usage limit/i;
let limitHalt = false; // --until ended a usage-limit wait: leave the subject for the next start
function limitReset(msg) {
  const m = /resets\s+(?:at\s+)?(\d{1,2})(?::(\d{2}))?\s*([ap]m)/i.exec(msg);
  if (!m) return Date.now() + 15 * 60000;
  const d = new Date();
  d.setHours((+m[1] % 12) + (/p/i.test(m[3]) ? 12 : 0), +(m[2] || 0), 0, 0);
  if (d.getTime() < Date.now() - 5 * 60000) d.setDate(d.getDate() + 1);
  return Math.max(d.getTime() + 60000, Date.now() + 60000);
}
async function session(prompt, thread, env = {}) {
  for (;;) {
    const { id, error } = await sessionOnce(prompt, thread, env);
    if (!error || !USAGE_LIMIT.test(error)) return id;
    const until = limitReset(error);
    log(`usage limit: waiting until ${new Date(until).toTimeString().slice(0, 5)}, then ${id ? `resuming session ${id}` : "starting the session again"}`);
    while (Date.now() < until) {
      if (!timeLeft()) { limitHalt = true; log("--until reached during the usage-limit wait; draft and session kept for the next start"); return id; }
      await new Promise((res) => setTimeout(res, Math.min(30000, until - Date.now())));
    }
    thread = id;
  }
}
// The tools an audit uses, and no others (Brandon, 2026-11-29: "block sub agents, entirely"). Lane sessions had launched
// Sonnet agents (the Agent hooks' "add model sonnet" refusal steered them), and the audit recorded only the lane's model;
// they also had the claude.ai connectors (Slack, Gmail, Docs: --strict-mcp-config and ENABLE_CLAUDEAI_MCP_SERVERS keep
// them out) and tools that reach the maintainer (push notifications, scheduled runs). Tool search is off: the audit
// tools are all loaded at the start.
async function sessionOnce(prompt, thread, env = {}) {
  let r, id = thread;
  env = { ...ISOLATED, ...env };
  if (ENGINE === "codex") {
    const common = ["--json", "--skip-git-repo-check", "--dangerously-bypass-approvals-and-sandbox", "-c", "project_doc_max_bytes=0", "-c", "features.memories=false", "-c", `model_reasoning_effort="${EFFORT}"`, ...(MODEL ? ["-m", MODEL] : [])];
    r = await runAsync("codex", thread ? ["exec", "resume", ...common, thread, prompt] : ["exec", ...common, "-C", ROOT, prompt], env);
    for (const line of (r.stdout || "").split("\n")) { try { const e = JSON.parse(line); if (e.type === "thread.started") id = e.thread_id; } catch {} }
  } else {
    const subject = path.basename(env.AUDIT_DRAFT, ".json"), cfg = path.join(OUT, `${subject}.mcp.json`);
    fs.writeFileSync(cfg, JSON.stringify({ mcpServers: { audit: { command: process.execPath, args: [path.join(__dirname, "audit-tools.js")], env: { AUDIT_ID: subject, AUDIT_DRAFT: env.AUDIT_DRAFT, AUDIT_PEOPLE: PEOPLE ? "1" : "0" } } } }, null, 2));
    env = { ...env, ENABLE_TOOL_SEARCH: "false" };
    r = await runAsync("claude", ["-p", prompt, "--model", CLAUDE_MODEL, "--effort", EFFORT, "--system-prompt-file", systemPrompt(), "--output-format", "json", "--dangerously-skip-permissions", "--tools", "WebSearch", "--mcp-config", cfg, "--strict-mcp-config", ...(thread ? ["--resume", thread] : [])], env);
    try {
      const out = JSON.parse(r.stdout);
      id = out.session_id || id;
      MODEL = Object.keys(out.modelUsage || {}).find((m) => m.includes(CLAUDE_MODEL)) || MODEL;
      // What the session cost, to compare models by cost per answer (Brandon, 2026-11-27).
      const u = out.usage || {}, k = (n) => `${Math.round((n || 0) / 1000)}k`;
      if (out.total_cost_usd != null) log(`session cost $${out.total_cost_usd.toFixed(2)} (${MODEL || CLAUDE_MODEL}, ${out.num_turns || "?"} turns, ${Math.round((out.duration_ms || 0) / 60000)} min; tokens in ${k(u.input_tokens)}, cache read ${k(u.cache_read_input_tokens)}, cache write ${k(u.cache_creation_input_tokens)}, out ${k(u.output_tokens)})`);
    } catch {}
  }
  const error = r.status ? failure(r.stderr, 1) || stdoutError(r.stdout) : "";
  if (r.status) log(`${ENGINE} exited ${r.status}: ${error}`);
  return { id, error };
}
// The error a session reported on stdout: `claude -p --output-format json` puts it in the result there, and stderr
// stays empty, so failures were logged as a bare "claude exited 1:" (2026-11-24); codex --json emits error events.
function stdoutError(out) {
  const errs = [];
  for (const l of (out || "").split("\n")) {
    try {
      const e = JSON.parse(l);
      if (e.is_error || e.subtype?.startsWith("error")) errs.push(e.result || (e.errors || []).join("; ") || e.subtype);
      else if (e.type === "error" || e.type === "turn.failed") errs.push(e.message || e.error?.message || JSON.stringify(e).slice(0, 300));
    } catch {}
  }
  return String(errs.pop() || failure(out, 1)).replace(/\s+/g, " ").slice(0, 300);
}

// A later pass's entry in "passes" (Brandon, 2026-11-26): a session that dates the draft today but doesn't list the pass
// (the phased run of 2026-11-26 left it out, so the re-audit gap counted from the pass before) gets it from the driver.
// The pass's date and the earlier passes are the driver's too: a fix session met the gap error by taking out today's
// entry and dating the draft back to the previous pass (Economic liberalism, 2026-11-26), so the earlier passes are
// put back from the committed audit and a draft dated on or before the last of them is dated today.
// Then --gap-exception: the newest entry gets the maintainer's exception (validate.js), unless it has one.
function exceptGap(id) {
  restorePass(id);
  if (!fs.existsSync(draft(id))) return;
  try {
    const a = JSON.parse(fs.readFileSync(draft(id), "utf8")), today = new Date().toISOString().slice(0, 10);
    let changed = false;
    const c = committedAudit(id);
    if (c) {
      const earlier = Array.isArray(c.passes) && c.passes.length ? c.passes : [{ auditor: [].concat(c.auditor || [])[0], auditedAt: c.auditedAt }];
      if (!Array.isArray(a.passes)) a.passes = [];
      const missing = earlier.filter((p) => p && p.auditedAt && !a.passes.some((q) => q && q.auditedAt === p.auditedAt));
      if (missing.length) { a.passes.unshift(...missing); changed = true; log(`${id}: driver put back the earlier pass(es) ${missing.map((p) => p.auditedAt).join(", ")} in "passes"`); }
      const prev = earlier.map((p) => p && p.auditedAt).filter(Boolean).sort().pop() || "";
      if (!a.auditedAt || a.auditedAt <= prev) { log(`${id}: draft dated ${a.auditedAt || "(none)"}, not after the last pass (${prev}); driver dated it ${today}`); a.auditedAt = today; changed = true; }
    }
    // A first audit's draft names the engine until a session has run (prepare); then the model.
    if (a.auditor === undefined) { a.auditor = MODEL || ENGINE; changed = true; }
    if (MODEL && a.auditor === ENGINE) { a.auditor = MODEL; changed = true; }
    // Today's pass entry is the driver's. Before the first session a Claude lane doesn't know the model yet, so the
    // entry names the engine, and the model replaces it once a session has run. It never takes the earlier pass's
    // auditor (Brandon, 2026-11-28: a Haiku pass of Nazism was recorded as claude-sonnet-5-5, the auditor before it).
    const passes = Array.isArray(a.passes) ? a.passes : null;
    if (passes && a.auditedAt === today) {
      let entry = passes.find((p) => p && p.auditedAt === today);
      if (!entry) { entry = { auditor: MODEL || ENGINE, auditedAt: today }; passes.push(entry); changed = true; }
      if (MODEL && entry.auditor !== MODEL) { entry.auditor = MODEL; changed = true; }
      const auditors = [].concat(a.auditor || []);
      if (MODEL && !auditors.includes(MODEL)) { auditors.push(MODEL); a.auditor = auditors.length === 1 ? auditors[0] : auditors; changed = true; }
    }
    const last = passes && [...passes].sort((x, y) => String(x.auditedAt).localeCompare(String(y.auditedAt))).pop();
    if (GAP_EXCEPTION && last && !last.gapException && last.auditedAt === today) {
      last.gapException = GAP_EXCEPTION; changed = true;
      log(`${id}: gap exception added to the ${last.auditedAt} pass`);
    }
    if (changed) fs.writeFileSync(draft(id), require("./lib").formatAudit(a));
  } catch (e) { log(`${id}: pass entry not checked (${e.message})`); }
}

// ---- integration ----
// A lock is a directory holding an `owner` file with the driver's pid. It is broken only when that driver is gone (a
// driver killed inside it, or quit by a second Ctrl-C), not by age: an age check let waiting lanes delete each other's
// fresh locks, so two lanes integrated at once, one's tests saw the other's audit (lines.json stale) and its release
// crashed on the lock the other had removed (2026-11-28, lane 85). A lock without an owner file (an agent's manual
// `mkdir`) still counts as left behind after 30 minutes. Breaking goes through a second lock (<lock>.break) and
// re-checks inside it, so two waiters can't both judge the same dead lock and one remove the other's new one.
const ownerOf = (lock) => { try { return +fs.readFileSync(path.join(lock, "owner"), "utf8").trim() || 0; } catch { return null; } };
// Any program may own a lock, not only a lane: a build run by hand lost its lock to a lane that didn't know its name. A
// pid used again by a later process doesn't count: the owner started before it wrote the file.
const ownerAlive = (lock, pid) => {
  try {
    const stat = fs.readFileSync(`/proc/${pid}/stat`, "utf8"), f = stat.slice(stat.lastIndexOf(")") + 2).split(" ");
    const boot = +/^btime (\d+)/m.exec(fs.readFileSync("/proc/stat", "utf8"))[1];
    return f[0] !== "Z" && (boot + f[19] / 100) * 1000 <= fs.statSync(path.join(lock, "owner")).mtimeMs + 2000;
  } catch { return false; }
};
function leftBehind(lock) {
  const owner = ownerOf(lock);
  if (owner) return !ownerAlive(lock, owner);
  try { return Date.now() - fs.statSync(lock).mtimeMs > 30 * 60000; } catch { return false; }
}
function breakIfLeft(lock) {
  const brk = `${lock}.break`;
  try { fs.mkdirSync(brk); } catch {
    // The break step takes milliseconds: one older than a minute is from a driver killed during it.
    try { if (Date.now() - fs.statSync(brk).mtimeMs > 60000) fs.rmdirSync(brk); } catch {}
    return;
  }
  try {
    if (!leftBehind(lock)) return;
    const owner = ownerOf(lock);
    fs.rmSync(lock, { recursive: true, force: true });
    log(`lock ${path.basename(lock)}: removed, left behind by ${owner ? `driver ${owner}, no longer running` : "someone 30+ minutes ago"}`);
  } finally { try { fs.rmdirSync(brk); } catch {} }
}
function locked(fn, lock = LOCK) {
  for (;;) {
    try { fs.mkdirSync(lock); break; } catch {
      if (leftBehind(lock)) { breakIfLeft(lock); continue; }
      execFileSync("sleep", ["0.5"], { detached: true });
    }
  }
  fs.writeFileSync(path.join(lock, "owner"), `${process.pid}\n`);
  try { return fn(); } finally {
    // Released only while it is still this driver's; a missing or taken lock is logged, not thrown over the result.
    const owner = ownerOf(lock);
    if (owner === process.pid) fs.rmSync(lock, { recursive: true, force: true });
    else log(`lock ${path.basename(lock)}: not released; ${owner == null ? "it was already gone" : `driver ${owner} holds it`}`);
  }
}
// Validator errors, or "" when there are none: exit 0 (valid) or 2 (valid, excluded from the site
// as not ideas of what society should be).
function errorsIn(dirArgs, id) {
  const r = timed("validate", () => run("node", ["scripts/validate.js", ...(PEOPLE ? ["--people"] : []), ...dirArgs, id]));
  if (r.status === 0 || r.status === 2) return "";
  const out = r.stdout + r.stderr;
  return out.split("\n").filter((l) => /^\s*error:/.test(l)).join("\n") || out.trim();
}
// About one Pages deploy in seven fails (deploy-pages can't find the artifact it was just given, 2026-11-21..23), and
// each failure emails Brandon, so pushes are rare: every PUSH_MINUTES at most, timed across lanes by .last-push's
// mtime, and one when the last running driver stops. Brandon, 2026-11-23.
// Unpushed = any local commit not on origin/main, whichever lane made it.
// Whether a push is due is checked before taking the integrate lock, so a lane with nothing to push doesn't queue for it
// (Brandon, 2026-11-28: with dozens of lanes, a start waited up to an hour for the lock only to find nothing due). A
// stopping driver pushes at once only when no other driver is running; the others push on the interval or when they stop.
const LAST_PUSH = path.join(LANES, ".last-push");
const sinceLastPush = () => { try { return Date.now() - fs.statSync(LAST_PUSH).mtimeMs; } catch { return Infinity; } };
const unpushed = () => git("rev-list", "--count", "origin/main..HEAD").stdout.trim() !== "0";
const pushDue = (force) => unpushed() && (force || sinceLastPush() >= PUSH_MINUTES * 60000);
const maybePush = () => { if (pushDue(false)) locked(() => push(false)); };
// A driver on its way out has listed its pid in .leaving (finish()) and no longer counts as running.
const LEAVING = path.join(LANES, ".leaving");
const leaving = () => { try { return fs.readFileSync(LEAVING, "utf8").split("\n").filter(Boolean); } catch { return []; } };
const otherDrivers = () => fs.readdirSync("/proc").some((p) => {
  if (!/^\d+$/.test(p) || +p === process.pid || leaving().includes(p)) return false;
  try { const a = fs.readFileSync(`/proc/${p}/cmdline`, "utf8").split("\0"); return /(^|\/)node$/.test(a[0]) && /(^|\/)scripts\/lane\.js$/.test(a[1] || "") && !a.includes("--dry"); } catch { return false; }
});
// Site data isn't rebuilt after every audit (Brandon, 2026-11-28: build and test took about 100 seconds inside the lock
// per audit, which capped all lanes together at about 36 audits an hour; data.js running behind the audits is fine), nor
// before every push (2026-12-30: a build grows with the audits and had reached several minutes an hour; once a day is enough, Brandon): at most
// every BUILD_HOURS across lanes, the last driver's stop included. Timed from the last try, not the last success
// (.last-build-try): a build whose tests failed was thrown away and run again at each push, 50 times over one slow
// pick. A kind is rebuilt when its inputs changed since its last build (.last-build-*).
const BUILD_TRY = path.join(LANES, ".last-build-try");
const buildDue = () => { try { return Date.now() - fs.statSync(BUILD_TRY).mtimeMs >= BUILD_HOURS * 3600000; } catch { return true; } };
const BUILT = (kind) => path.join(LANES, `.last-build-${kind}`);
const INPUTS = { ideologies: ["audits/profiles", "audits/ideology-colors.json", "audits/key-figure-claims.json", "statements.json"], people: ["audits/people"] };
const changedSince = (kind) => {
  let base = ""; try { base = fs.readFileSync(BUILT(kind), "utf8").trim(); } catch {}
  if (!base || git("cat-file", "-e", `${base}^{commit}`).status) base = git("log", "-1", "--format=%H", "--", kind === "people" ? "people.js" : "data.js").stdout.trim();
  return !base || git("rev-list", "--count", `${base}..HEAD`, "--", ...INPUTS[kind]).stdout.trim() !== "0";
};
// The day's one build. The signal step builds with the statements it changed, so it runs first and the plain rebuild
// only when it built nothing. It used to run apart from this, on its own daily limit when the last lane stopped, which
// could make a second build in a day (Brandon, 2026-12-31). After a signal build that failed, the next one is plain, so
// a statement change that fails the tests can't keep new audits off the site.
function dailyBuild() {
  if (!buildDue()) return;
  if (fs.existsSync(SIGNAL_FAILED)) fs.rmSync(SIGNAL_FAILED); else signalStep();
  if (buildDue()) rebuild();
}
function rebuild() { timed("rebuild", rebuildData); }
function rebuildData() {
  const full = changedSince("ideologies"), people = changedSince("people");
  if (!full && !people) return;
  const why = buildAndCommit(full ? "Rebuild site data" : "Rebuild people data", [], !full, people);
  if (why) log(`build before push: ${why}; audits pushed, generated files left for the next build`);
}
function push(force) {
  if (!pushDue(force)) return;
  dailyBuild();
  git("fetch", "-q", "origin");
  // --autostash: someone else's uncommitted edits in this checkout (the integrator recording books, 2026-11-20) are
  // set aside for the rebase and put back, instead of failing every push. If putting them back conflicts, git keeps
  // them in the stash list and leaves the tree clean; the log says so.
  const rb = git("rebase", "-q", "--autostash", "origin/main");
  if (rb.status) { git("rebase", "--abort"); log(`push: rebase failed, left for the next push: ${rb.stderr.trim().split("\n").pop()}`); return; }
  if (/autostash resulted in conflicts/i.test(rb.stderr + rb.stdout)) log("push: uncommitted edits in the checkout conflicted with the rebase; they are in `git stash list`");
  const p = git("push", "-q", "origin", "HEAD:main");
  if (p.status) { log(`push failed: ${p.stderr.trim().split("\n").pop()}`); return; }
  fs.writeFileSync(LAST_PUSH, `${new Date().toISOString()}\n`); log("pushed");
}
const LINE_LABELS = path.join(ROOT, "audits", "line-labels.json");
const GENERATED = ["data.js", "people.js", "img", "audits/lines.json", "audits/statements/texts.json", "audits/share-slots.json", "audits/people-catalog.json", "audits/catalog.json"];
// people: only people.js; images: also fetch thumbnails first (scripts/images.js, both kinds), as people lanes always have.
function buildAndCommit(message, extra = [], people = PEOPLE, images = PEOPLE) {
  fs.writeFileSync(BUILD_TRY, `${new Date().toISOString()}\n`);
  const build = [...(images ? [["scripts/images.js"]] : []), people ? ["scripts/build.js", "--people"] : ["scripts/build.js"]];
  for (const b of build) { const r = run("node", b); if (r.status) return `build failed: ${failure(r.stderr || r.stdout)}`; }
  // A line the bank has no name for would fail test.js: Opus names it (scripts/name-lines.js) and the site is built again
  // with the name, on the same audits, so the lines are the same ones (Brandon, 2026-12-31).
  const labelsBefore = fs.readFileSync(LINE_LABELS);
  if (!people && fs.existsSync(path.join(LANES, "unnamed-lines.tsv"))) {
    const n = run("node", ["scripts/name-lines.js"]);
    log(`line names: ${n.status ? `failed: ${failure(n.stderr || n.stdout)}` : n.stdout.trim()}`);
    if (!n.status) {
      const r = run("node", ["scripts/build.js"]);
      if (r.status) { fs.writeFileSync(LINE_LABELS, labelsBefore); return `build failed: ${failure(r.stderr || r.stdout)}`; }
      extra = [...extra, "audits/line-labels.json"];
      message += `\n\nDividing lines: ${n.stdout.trim().replace(/ \(\$.*$/, "")}.`;
    }
  }
  const t = run("node", ["test.js", ...(people ? ["--people"] : [])]);
  if (t.status) { if (extra.includes("audits/line-labels.json")) fs.writeFileSync(LINE_LABELS, labelsBefore); git("checkout", "--", ...GENERATED.filter((f) => fs.existsSync(path.join(ROOT, f)))); return `tests failed: ${failure(t.stdout + t.stderr)}`; }
  const why = commit(message, [...extra, ...GENERATED.filter((f) => fs.existsSync(path.join(ROOT, f)))]);
  // A full build rewrites people.js too.
  if (!why) { const head = git("rev-parse", "HEAD").stdout.trim(); for (const k of people ? ["people"] : ["ideologies", "people"]) fs.writeFileSync(BUILT(k), `${head}\n`); }
  return why;
}
// Whether the site shows the integrated audit (the uncertainty rule), for the log only: sessions aren't told, they go as
// far as the record allows (Brandon, 2026-11-24). A child process, so it reads the data.js on disk, which is
// rebuilt only before a push and may not include this audit yet.
function placement(id) {
  const code = `const lib = require("./scripts/lib"), id = ${JSON.stringify(id)};
    const a = lib.readJson(${PEOPLE} ? lib.personPath(id) : lib.profilePath(id));
    const u = a.notIdeasOfWhatSocietyShouldBe ? null : ${PEOPLE} ? lib.personUncertainty(a.answers || {}) : lib.ideologyUncertainty(a);
    console.log(!u ? "not ideas of what society should be" : u.placed ? "passes the uncertainty rule (shown)" : "fails the uncertainty rule (not shown)");`;
  const r = run("node", ["-e", code]);
  return r.status ? "placement unknown" : r.stdout.trim();
}
// Answers with a value in the integrated audit, for the log.
function knownAnswers(id) {
  try {
    const lib = require("./lib"), a = lib.readJson(PEOPLE ? lib.personPath(id) : lib.profilePath(id));
    return Object.values(a.answers || {}).filter((v) => v && v.value !== null && v.value !== undefined).length;
  } catch { return "?"; }
}
function integrate(id) {
  return locked(() => timed("integrate", () => {
    const target = path.join(ROOT, "audits", PEOPLE ? "people" : "profiles", `${id}.json`);
    const name = JSON.parse(fs.readFileSync(draft(id), "utf8")).name || id;
    const claimsFile = require("./coatrack-check").CLAIMS_FILE;
    earlierRequests(id);
    const before = new Map([target, path.join(ROOT, "audits", "ideology-colors.json"), claimsFile].map((f) => [f, fs.existsSync(f) ? fs.readFileSync(f) : null]));
    // Fixes that need no judgment and sources the audit never uses go by script, not by a fix round (scripts/cleanup.js).
    try {
      const { tidied, dropped, kept } = require("./cleanup").clean(OUT, id, PEOPLE);
      if (tidied) log(`${id}: cleanup: ${tidied}`);
      if (dropped.length || kept.length) log(`${id}: cleanup dropped ${dropped.length} unused source(s)${dropped.length ? `: ${dropped.join(", ")}` : ""}${kept.length ? `; kept ${kept.join(", ")} (dropping adds a validate.js error)` : ""}`);
    } catch (e) { log(`${id}: cleanup failed, draft integrated as it is: ${e.message.split("\n")[0]}`); }
    // Key figure claims go from the draft into audits/key-figure-claims.json, and the claims this audit settles leave it
    // (scripts/key-figure-claims.js; Brandon, 2026-11-26).
    const audit = JSON.parse(fs.readFileSync(draft(id), "utf8"));
    const files = [target];
    let claimNotes = [];
    if (!PEOPLE) {
      try {
        const k = require("./key-figure-claims").integrate(id, audit);
        claimNotes = k.notes;
        if (k.changed) files.push(claimsFile);
        if (k.notes.length) log(`${id}: key figure claims: ${k.notes.join("; ")}`);
      } catch (e) { log(`${id}: key figure claims failed, left in the audit: ${e.message.split("\n")[0]}`); }
    }
    // Written in the audits' one format (lib.formatAudit): answers sorted, one per line, for git history.
    require("./lib").writeAtomic(target, require("./lib").formatAudit(audit));
    const colorFile = path.join(OUT, `${id}.color.json`);
    // A subject recorded as not ideas of what society should be needs no color (Brandon, 2026-12-06).
    if (!PEOPLE && fs.existsSync(colorFile) && audit.notIdeasOfWhatSocietyShouldBe === undefined) {
      const colorsPath = path.join(ROOT, "audits", "ideology-colors.json"), colors = JSON.parse(fs.readFileSync(colorsPath, "utf8"));
      if (!colors[id]) { const c = JSON.parse(fs.readFileSync(colorFile, "utf8")); colors[id] = c[id] || c; require("./lib").writeAtomic(colorsPath, JSON.stringify(colors, null, 2) + "\n"); files.push(colorsPath); }
    }
    const failed = commit(`Audit ${name}${claimNotes.length ? `\n\nKey figure claims: ${claimNotes.join("; ")}.` : ""}`, files);
    // A failed audit commit is undone in audits/ and the draft, claim and DONE line kept, so the next start integrates
    // it again: the picker passes over audits with uncommitted changes, so one left in audits/ was never committed.
    if (failed) {
      // Written back from memory: git may still be locked out. The unstage is best effort.
      for (const f of files) { const b = before.get(f); if (b) require("./lib").writeAtomic(f, b); else fs.unlinkSync(f); }
      git("reset", "-q", "--", ...files.map((f) => path.relative(ROOT, f)));
      log(`${id}: ${failed}; draft kept, integrated again at the next start`);
      return null;
    }
    for (const f of [draft(id), colorFile, path.join(OUT, `${id}.claim`), doneMark(id), earlierFile(id), sessionFile(id), wroteFile(id)]) if (fs.existsSync(f)) fs.unlinkSync(f);
    return name;
  }));
}

// ---- between subjects ----
// A person's books, checked as they come up (scripts/prefetch-books.js --id; Brandon, 2026-12-19): their Gutenberg
// books are downloaded, and when works of theirs are wanted that nobody has looked for, the person is held for 14 days
// (waiting-for-books.js hold) so the maintainer can look, and the lane moves on. A person is held once: after the
// hold the audit runs with what is on disk. Until then the lane checked the next 15 people every 5, and two people
// lanes checked the same 15 at once, about 40 minutes each. Returns true when the person is now held.
function personBooks(id) {
  const r = timed("books", () => run("node", ["scripts/prefetch-books.js", "--id", id]));
  let out = null;
  try { out = JSON.parse((r.stdout || "").trim().split("\n").pop()); } catch {}
  if (r.status || !out) { log(`${id}: books: ${r.status ? `failed: ${failure(r.stdout + r.stderr)}` : "no result"}; auditing anyway`); return false; }
  const added = out.gutenbergAdded ? `${out.gutenbergAdded} Gutenberg book(s) downloaded; ` : "";
  if (!out.hold) { log(`${id}: books: ${added}${out.wanted} wanted work(s)${out.wanted ? ", looked for or held before" : ""}`); return false; }
  const failed = locked(() => {
    const h = run("node", ["scripts/waiting-for-books.js", "hold", id]);
    if (h.status) return `hold failed: ${failure(h.stdout + h.stderr)}`;
    return commit(`Books wanted: ${id} held 14 days for ${out.wanted} work(s) of their own`, ["audits/waiting-for-books.json", "audits/reaudit-queue.json"]);
  });
  if (failed) { log(`${id}: books: ${failed}; auditing anyway`); return false; }
  log(`${id}: books: ${added}held 14 days for ${out.wanted} wanted work(s) (~/work/books-wanted.md); next subject`);
  return true;
}
// Triage refits at most once a day (scripts/triage.js), so it is asked at the start and every TRIAGE_EVERY people.
function refitTriage() {
  locked(() => {
    const t = timed("triage", () => run("node", ["scripts/triage.js"]));
    log(`triage: ${t.status ? `failed: ${failure(t.stdout + t.stderr)}` : (t.stdout || t.stderr).trim().split("\n").pop()}`);
    const failed = commit("Triage: refit on the latest people audits", ["audits/people-triage.json"]);
    if (failed) log(`triage: ${failed}`);
  });
}
// The end of a driver's run. The last driver to stop runs the day's build, if still due, and the push for all of them;
// one that stops while others run leaves these to them (2026-12-30: three lanes stopping together each ran the signal
// step's build and tests, then a build before the push). Decided inside the lock, and a driver leaving lists its pid
// there, so of two stopping together the second still counts itself last.
function finish() {
  locked(() => {
    if (otherDrivers()) { push(false); fs.appendFileSync(LEAVING, `${process.pid}\n`); return; }
    fs.rmSync(LEAVING, { force: true });
    PEOPLE = false;
    // At most once a day here too: stopping and restarting the lanes built three times in one morning (2026-12-30,
    // Brandon: only the minimum of builds). What is left waits for the next run's build.
    dailyBuild(); // also when every audit is already pushed: pushes between builds leave the site data behind
    push(true);
  });
}
// A pid listed by an earlier run (its last driver was killed, or the machine restarted) may be this driver's now.
function startRun() { if (leaving().includes(String(process.pid))) locked(() => fs.rmSync(LEAVING, { force: true })); }
// Skipped when no ideology audit or statement changed since the last signal step: it would only re-run on the same
// audits and flip borderline statements back and forth (Brandon, 2026-11-28: two signal commits in a row, 3d151586c on
// fc156f9f9; 2026-11-25: seven in 20 minutes). .last-signal holds the commit it last ran on.
const SIGNAL_SUBJECT = "Statements: promote/demote by signal on the real lines", LAST_SIGNAL = path.join(LANES, ".last-signal"), SIGNAL_FAILED = path.join(LANES, ".signal-build-failed");
function signalStep() {
  let base = ""; try { base = fs.readFileSync(LAST_SIGNAL, "utf8").trim(); } catch {}
  if (!base || git("cat-file", "-e", `${base}^{commit}`).status) base = git("log", "-1", "--format=%H", `--grep=^${SIGNAL_SUBJECT}`).stdout.trim();
  if (base && git("rev-list", "--count", `${base}..HEAD`, "--", "audits/profiles", "statements.json").stdout.trim() === "0") { log("signal: skipped; no ideology audit since the last signal step"); return; }
  const r = timed("signal", () => run("node", ["scripts/statement-signal.js", "--apply"]));
  const tail = (r.stdout || "").trim().split("\n").filter((l) => /^(Promoted|Demoted)/.test(l));
  log(`signal: ${r.status ? `failed: ${failure(r.stdout + r.stderr)}` : tail.join("; ") || (r.stderr || "").trim().split("\n").pop()}`);
  if (git("diff", "--quiet", "--", "statements.json").status) {
    const why = buildAndCommit(`${SIGNAL_SUBJECT}\n\n${tail.join("\n")}`, ["statements.json"], false, changedSince("people"));
    if (why) { git("checkout", "--", "statements.json"); fs.writeFileSync(SIGNAL_FAILED, ""); log(`signal: ${why}; statements.json restored`); return; }
  }
  if (!r.status) fs.writeFileSync(LAST_SIGNAL, `${git("rev-parse", "HEAD").stdout.trim()}\n`);
}

// ---- check lane (--check) ----
// One subject at a time: scripts/check-answers.js runs the sessions (its files in scratchpad/check-answers/), then
// --apply writes the verdicts into the committed audit under the integrate lock. The result is cleaned as an
// integrated audit is (scripts/cleanup.js: sources no answer uses any more go) in scratchpad/check-answers/stage/, and
// committed only when validate.js reports no error the audit didn't already have; otherwise the audit is put back and
// the verdicts stay for review. Applied verdicts move to scratchpad/check-answers/applied/<id>.<date>.verdicts.json.
// The claim (<id>.claim in this lane's folder) keeps audit lanes off the subject while it is checked.
const CHECK_DIR = path.join(ROOT, "scratchpad", "check-answers"), STAGE = path.join(CHECK_DIR, "stage");
const auditPath = (id) => { const lib = require("./lib"); return PEOPLE ? lib.personPath(id) : lib.profilePath(id); };
const lastPass = (a) => [a.auditedAt, ...(Array.isArray(a.passes) ? a.passes.map((p) => p && p.auditedAt) : [])].filter(Boolean).sort().pop() || "";
const lastCheck = (a) => (Array.isArray(a.reviews) ? a.reviews : []).filter((r) => r && r.kind === "check-answers").map((r) => r.reviewedAt).sort().pop() || "";
function checkDue(id) {
  let a; try { a = JSON.parse(fs.readFileSync(auditPath(id), "utf8")); } catch { return null; }
  if (a.notIdeasOfWhatSocietyShouldBe !== undefined || !Object.values(a.answers || {}).some(known)) return null;
  // Only audits under the current rules: from rules 8 their sources were saved and coatrack-checked before the session,
  // so the check has copies to read (Brandon, 2026-12-08, after Ayn Rand's rules-7 audit gave no verdict at all). An
  // older audit is checked after its next pass.
  if ((a.rules || 0) < require("./validate").CURRENT_RULES) return null;
  const pass = lastPass(a);
  return lastCheck(a) >= pass ? null : pass;
}
const answeredCount = (id) => { try { return Object.values(JSON.parse(fs.readFileSync(auditPath(id), "utf8")).answers || {}).filter(known).length; } catch { return 0; } };
// One queue per kind, filled when first needed; PEOPLE says which.
const CHECK_KINDS = KIND === "both" ? ["people", "ideologies"] : [KIND], checkQueues = {};
let checkQueue = null;
function nextCheckQueue() {
  const kind = PEOPLE ? "people" : "ideologies";
  if (checkQueues[kind]) { checkQueue = checkQueues[kind]; return; }
  const dir = path.dirname(auditPath("x"));
  checkQueue = checkQueues[kind] = fs.readdirSync(dir).filter((f) => f.endsWith(".json")).map((f) => f.slice(0, -5))
    .map((id) => [id, checkDue(id)]).filter(([, d]) => d).map(([id, d]) => [id, d, answeredCount(id)])
    .sort((x, y) => y[2] - x[2] || y[1].localeCompare(x[1]) || x[0].localeCompare(y[0])).map(([id]) => id);
}
function nextCheck() {
  if (SUBJECTS) {
    const id = SUBJECTS.find((x) => !tried.has(x) && !integrated.has(x)) || null;
    // A subject's kind is the folder its audit is in (people first, as a lone --kind would have it).
    if (id && KIND === "both") PEOPLE = fs.existsSync(require("./lib").personPath(id));
    return id;
  }
  // This lane's own claims first: a check a stopped run left, carried on from its verdicts.
  for (const f of fs.readdirSync(OUT)) {
    const id = f.endsWith(".claim") ? f.slice(0, -6) : null;
    if (!id || tried.has(id) || !fs.existsSync(auditPath(id))) continue;
    // A claim on an audit no longer due (checked meanwhile, or under older rules) goes rather than being run again.
    if (!checkDue(id)) { fs.rmSync(path.join(OUT, f), { force: true }); continue; }
    return id;
  }
  nextCheckQueue();
  const dirty = new Set(git("status", "--porcelain", "--", "audits/people", "audits/profiles").stdout
    .split("\n").map((l) => (l.slice(3).match(/([^/]+)\.json$/) || [])[1]).filter(Boolean));
  // Passed over while any lane (audit or check) has a draft or claim on it, as next.js --lane does. Every lane's claims
  // are read once and the whole queue tried against them under one lock: with a lock per subject tried, 60 lanes
  // started together, all wanting the same subjects, queued for it again and again.
  return locked(() => {
    const taken = new Set(fs.readdirSync(LANES, { withFileTypes: true }).filter((d) => d.isDirectory() && d.name !== LANE)
      .flatMap((d) => { try { return fs.readdirSync(path.join(LANES, d.name)); } catch { return []; } })
      .map((f) => (/^(.+)\.(?:claim|json)$/.exec(f) || [])[1]).filter(Boolean));
    while (checkQueue.length) {
      const id = checkQueue.shift();
      if (tried.has(id) || dirty.has(id) || taken.has(id) || !checkDue(id)) continue;
      fs.writeFileSync(path.join(OUT, `${id}.claim`), `${new Date().toISOString()}\n`);
      return id;
    }
    return null;
  }, CLAIM_LOCK);
}
// Runs the check; true when every answer has a verdict. A usage limit is waited out as in session().
async function runCheck(id) {
  for (;;) {
    const r = await runAsync("node", [path.join(__dirname, "check-answers.js"), id, ...(PEOPLE ? ["--people"] : []), "--model", CLAUDE_MODEL, "--effort", EFFORT]);
    const out = (r.stdout || "").trim().split("\n");
    for (const l of out.filter((l) => /session cost|session error|: done: /.test(l))) log(l.replace(/^\d\d:\d\d:\d\d /, ""));
    if (r.status === 0) return true;
    if (r.status !== 75) { log(`${id}: check-answers exited ${r.status}${r.status === 3 ? " (answers left unchecked)" : `: ${failure(r.stderr || r.stdout)}`}; left for the next start`); return false; }
    const until = limitReset(out.find((l) => /usage limit/.test(l)) || "");
    log(`usage limit: waiting until ${new Date(until).toTimeString().slice(0, 5)}, then checking ${id} again (its verdicts stay)`);
    while (Date.now() < until) {
      if (!timeLeft()) { log("--until reached during the usage-limit wait; verdicts kept for the next start"); return false; }
      await new Promise((res) => setTimeout(res, Math.min(30000, until - Date.now())));
    }
  }
}
const validationErrors = (dirArgs, id) => new Set(errorsIn(dirArgs, id).split("\n").filter(Boolean));
// An error as the same one before and after a check: without what changes in its text though the fault doesn't, the
// "--dir" a staged copy's commands name and the answers listed as citing a source (taiwan-independence-movement,
// 2026-12-15: two sources it already failed for counted as new errors, and its verdicts were refused).
const sameError = (e) => e.replace(/ --dir [^`\s]+(?=`)/g, "").replace(/; it is cited by .*?: if none of these should rest on it, stop citing it there/g, "");
function applyCheck(id) {
  return locked(() => timed("integrate", () => {
    const target = auditPath(id), before = fs.readFileSync(target), rel = path.relative(ROOT, target);
    const restore = (why) => { require("./lib").writeAtomic(target, before); git("reset", "-q", "--", rel); log(`${id}: ${why}; audit put back, verdicts kept in scratchpad/check-answers/ for review`); return null; };
    const had = new Set([...validationErrors([], id)].map(sameError));
    const r = run("node", [path.join(__dirname, "check-answers.js"), id, ...(PEOPLE ? ["--people"] : []), "--apply"]);
    if (r.status) return restore(`--apply failed: ${failure(r.stderr || r.stdout)}`);
    const stale = (r.stdout.match(/^\d+ verdict\(s\) left out.*$/m) || [])[0];
    if (stale) log(`${id}: ${stale}`);
    fs.mkdirSync(STAGE, { recursive: true });
    fs.copyFileSync(target, path.join(STAGE, `${id}.json`));
    try {
      const { dropped } = require("./cleanup").clean(STAGE, id, PEOPLE);
      if (dropped.length) log(`${id}: cleanup dropped ${dropped.length} source(s) no answer uses any more: ${dropped.join(", ")}`);
    } catch (e) { log(`${id}: cleanup failed, applied as it is: ${e.message.split("\n")[0]}`); }
    const added = [...validationErrors(["--dir", path.relative(ROOT, STAGE)], id)].filter((e) => !had.has(sameError(e)));
    if (added.length) {
      fs.unlinkSync(path.join(STAGE, `${id}.json`));
      // The verdicts the errors name go, so the next check gives them anew; kept, they failed the same way at every start
      // (erdoganism, 2026-12: eight times).
      const file = path.join(CHECK_DIR, `${id}.verdicts.json`);
      try {
        const v = JSON.parse(fs.readFileSync(file, "utf8")), bad = [...require("./set-verdicts").errorsByAnswer(added.map((e) => e.trim().replace(/^error: /, ""))).keys()].filter((sid) => v[sid] && v[sid].verdict === "change");
        for (const sid of bad) delete v[sid];
        if (bad.length) { fs.writeFileSync(file, JSON.stringify(v, null, 1) + "\n"); log(`${id}: verdict(s) to give again: ${bad.join(", ")}`); }
      } catch {}
      return restore(`the verdicts add validate.js errors:\n${added.join("\n")}`);
    }
    fs.renameSync(path.join(STAGE, `${id}.json`), target);
    const a = JSON.parse(fs.readFileSync(target, "utf8")), n = [...(a.reviews || [])].reverse().find((x) => x && x.kind === "check-answers") || {};
    const model = (/\((.+)\)$/.exec(n.reviewer || "") || [])[1] || CLAUDE_MODEL;
    const counts = `${n.nulled || 0} nulled, ${n.changed || 0} changed, ${n.kept || 0} kept`;
    const failed = commit(`Check answers: ${a.name || id} (${model}): ${counts}\n\nscripts/lane.js --check. ${r.stdout.trim().split("\n").slice(1).join("\n")}`.trim(), [target]);
    if (failed) return restore(failed);
    // The check's files go; its verdicts are kept beside the others applied.
    fs.mkdirSync(path.join(CHECK_DIR, "applied"), { recursive: true });
    const base = path.join(CHECK_DIR, id);
    try { fs.renameSync(`${base}.verdicts.json`, path.join(CHECK_DIR, "applied", `${id}.${new Date().toISOString().slice(0, 10)}.verdicts.json`)); } catch {}
    for (const x of [".json", ".json.answers", ".answers.txt", ".corpus.txt", ".done", ".mcp.json", ".model"]) try { fs.unlinkSync(base + x); } catch {}
    try { fs.unlinkSync(path.join(OUT, `${id}.claim`)); } catch {}
    return `${a.name || id}: ${counts}`;
  }));
}
// --then-check: the audit just integrated, checked in this lane. Its claim went with the audit, so it is claimed again;
// unfinished, the claim goes, and any check lane carries on from the verdicts given.
async function checkInPlace(id) {
  if (!timeLeft() || !checkDue(id)) return;
  const claim = path.join(OUT, `${id}.claim`);
  const taken = locked(() => {
    const other = fs.readdirSync(LANES, { withFileTypes: true }).some((d) => d.isDirectory() && d.name !== LANE && fs.existsSync(path.join(LANES, d.name, `${id}.claim`)));
    if (!other) fs.writeFileSync(claim, `${new Date().toISOString()}\n`);
    return other;
  }, CLAIM_LOCK);
  if (taken) { log(`${id}: already being checked by another lane`); return; }
  log(`check ${id} (in place)`);
  timed("prepare", () => { for (const r of require("./save-sources").saveSources(id, auditPath(id))) log(`${id}: ${r.source} had no saved copy: ${r.result}`); });
  const done = (await runCheck(id)) && applyCheck(id);
  if (done) log(`checked ${id} (${done}), ${placement(id)}`);
  else fs.rmSync(claim, { force: true });
}
// The next subject, a kind in turn when the lane checks both: the kind after the last one's first, the other if it has none.
let lastKind = -1;
function nextCheckAnyKind() {
  if (SUBJECTS) return nextCheck();
  for (let i = 1; i <= CHECK_KINDS.length; i++) {
    const k = (lastKind + i) % CHECK_KINDS.length;
    PEOPLE = CHECK_KINDS[k] === "people";
    const id = nextCheck();
    if (id) { lastKind = k; return id; }
  }
  return null;
}
async function checkLoop() {
  let count = 0;
  startRun();
  log(`check lane ${LANE} (claude, ${CLAUDE_MODEL}, ${EFFORT} effort, ${KIND}) started${UNTIL ? `, until ${UNTIL}` : ""}`);
  maybePush();
  while (timeLeft()) {
    await settle();
    if (stopRequested()) { log("stopping before the next subject"); break; }
    const id = timed("pick", nextCheckAnyKind);
    if (!id) { log("queue empty"); break; }
    log(`check ${id}${KIND === "both" ? ` (${PEOPLE ? "person" : "ideology"})` : ""}`);
    // Saved copies of cited sources that have none, as before an audit session (ayn-rand, 2026-12-08: audited before
    // save-sources.js existed, none of its 68 sources had a copy, and the check gave no verdict at all).
    timed("prepare", () => { for (const r of require("./save-sources").saveSources(id, auditPath(id))) log(`${id}: ${r.source} had no saved copy: ${r.result}`); });
    if (!(await runCheck(id))) { tried.add(id); continue; }
    const done = applyCheck(id);
    if (!done) { tried.add(id); continue; }
    integrated.add(id);
    log(`done ${id} (${done}), ${placement(id)}`);
    count++;
    maybePush();
  }
  finish();
  log("driver finished");
  process.exit(0);
}

// ---- main loop ----
const settle = () => new Promise((r) => setTimeout(r, 100));
// --dry: print the subject this lane would take and exit.
// With --check: the number due and the first ten, with their last pass.
if (DRY && CHECK) {
  for (const k of CHECK_KINDS) { PEOPLE = k === "people"; nextCheckQueue(); console.log(`${k}: ${checkQueue.length} due\n${checkQueue.slice(0, 10).map((id) => `${checkDue(id)} ${id}`).join("\n")}`); }
  process.exit(0);
}
if (DRY) { console.log(nextSubject()); process.exit(0); }
// --messages <id>: print what the driver would send a session on that subject (its first message, the resume and a fix
// round, the system prompt a Claude session gets) and exit, changing nothing. test.js reads it to check what reaches a
// session's sandbox.
if (SHOW_MESSAGES) {
  const id = arg("--messages");
  if (KIND === "both") PEOPLE = require("./lib").peopleCatalog().some((p) => p.id === id);
  console.log([START(id), RESUME(id), FIX(id, "- <errors>"), ENGINE === "claude" ? fs.readFileSync(SYSTEM_PROMPT, "utf8") : ""].join("\n\n----\n\n"));
  process.exit(0);
}
if (CHECK) checkLoop();
else (async () => {
let count = 0, people = 0;
startRun();
log(`lane ${LANE} (${ENGINE}, ${ENGINE === "claude" ? CLAUDE_MODEL : MODEL || "codex default"}, ${EFFORT} effort, ${KIND}) started${UNTIL ? `, until ${UNTIL}` : ""}`);
maybePush();
if (KIND !== "ideologies") refitTriage();
while (timeLeft()) {
  // The steps between subjects are synchronous, so a Ctrl-C waits in the event loop until something awaits: yield
  // before each stop check, or the stop shows only once the next subject has started (2026-11-20, naomi-klein).
  await settle();
  if (stopRequested()) { log("stopping before the next subject"); break; }
  const id = timed("pick", nextSubject);
  if (!id) { log("queue empty"); break; }
  await settle();
  if (stopRequested()) { log("stopping before the next subject"); break; }
  fs.writeFileSync(path.join(OUT, `${id}.claim`), `${new Date().toISOString()}\n`);
  // A person not yet started is checked for books first; one held for them waits (personBooks). Subjects named with
  // --subjects and drafts already started go ahead.
  if (PEOPLE && !SUBJECTS && !COMPARE && !fs.existsSync(draft(id)) && !doneIds().has(id) && personBooks(id)) {
    try { fs.unlinkSync(path.join(OUT, `${id}.claim`)); } catch {}
    tried.add(id); continue;
  }
  log(`start ${id}${KIND === "both" ? ` (${PEOPLE ? "person" : "ideology"})` : ""}`);
  // A session a stopped run left (<id>.session) is resumed rather than replaced by a new one.
  let thread = savedThread(id);
  limitHalt = false;
  const turn = async (prompt) => { thread = await session(prompt, thread, { ...LANE_ENV, AUDIT_DRAFT: draft(id) }); if (thread) fs.writeFileSync(sessionFile(id), `${ENGINE} ${thread}\n`); };
  const dropSession = () => { if (fs.existsSync(sessionFile(id))) fs.unlinkSync(sessionFile(id)); };
  const done = () => doneIds().has(id);
  if (!done()) {
    seedLaterPass(id);
    if (!PEOPLE) startBooks.set(id, (fetchBooks(id) || {}).books || []);
    exceptGap(id); // the gap check runs in prepare, so the maintainer's exception goes in first
    const gap = prepare(id, "");
    if (gap) { restoreSettled(id); log(`${id}: the re-audit gap doesn't allow this pass yet; stopped, draft kept:\n${gap}`); tried.add(id); continue; }
    // The session marks its work done with <id>.done; the driver turns it into the subject's DONE.txt line.
    const marked = () => fs.existsSync(doneMark(id));
    // What the session has written: its draft, the statements left and the answers set aside.
    const written = () => [draft(id), statementsFile(id), wroteFile(id)].map((f) => { try { return fs.readFileSync(f, "utf8"); } catch { return ""; } }).join("\0");
    let resumed = false, before = written();
    if (!marked()) {
      if (thread) { log(`${id}: resuming the earlier session ${thread}`); resumed = true; await turn(RESUME(id)); }
      else await turn(START(id));
    }
    // A resumed session that writes nothing is stuck: bright-green-environmentalism's waited for a choice from a user
    // and repeated it to every resume without a tool call, and ricardian-socialism's (2026-11-29) re-checked the draft
    // and reported itself blocked, resume after resume. The driver drops that session and starts a new one, once; the
    // draft keeps its work.
    let fresh = false;
    for (let n = 1; !marked() && n <= RESUMES && timeLeft() && !limitHalt; n++) {
      if (!thread) { log(`${id}: no session id; starting a new session`); await turn(START(id)); continue; }
      const stuck = resumed && !limitHalt && written() === before;
      if (stuck && !fresh) { log(`${id}: the resumed session wrote nothing; starting a new session (the draft keeps its work)`); dropSession(); thread = null; fresh = true; await turn(START(id)); resumed = false; continue; }
      log(`resume ${id} (${n})`);
      before = written(); resumed = true;
      await turn(RESUME(id));
    }
    restoreSettled(id);
    if (marked()) { fs.appendFileSync(DONE, `${id}\n`); fs.unlinkSync(doneMark(id)); }
  }
  restoreSettled(id);
  if (!done() || !fs.existsSync(draft(id))) { log(`${id}: not done; left for the next start`); tried.add(id); continue; }
  if (fs.existsSync(statementsFile(id))) fs.unlinkSync(statementsFile(id));
  exceptGap(id);
  nullFailing(id, " after the session,");
  let errors = errorsIn(["--dir", path.relative(ROOT, OUT)], id), rounds = 0;
  if (GAP_ERROR.test(errors)) { log(`${id}: the re-audit gap doesn't allow this pass yet; no fix rounds, draft left for review`); fs.renameSync(draft(id), path.join(OUT, `${id}.invalid.json`)); dropSession(); dropWrote(id); continue; }
  for (let n = 1; errors && n <= FIX_ROUNDS && !limitHalt; n++) { log(`${id}: validator errors, fix round ${n}`); hidePass(id); await turn(FIX(id, errors)); exceptGap(id); errors = errorsIn(["--dir", path.relative(ROOT, OUT)], id); rounds = n; }
  if (errors && limitHalt) { log(`${id}: fix rounds cut short by the stop; left for the next start`); tried.add(id); continue; }
  // What the fix rounds couldn't support is removed and the rest published (scripts/cleanup.js stripFailing); a draft
  // only goes for review when that still leaves it invalid.
  if (errors) {
    try {
      const s = require("./cleanup").stripFailing(OUT, id, PEOPLE);
      if (s.entries.length || s.untied.length || s.nulled) log(`${id}: still invalid after ${FIX_ROUNDS} rounds; removed what no source supports: ${[...s.entries, ...(s.untied.length ? [`untied source(s) ${[...new Set(s.untied)].join(", ")}`] : []), ...(s.nulled ? [`${s.nulled} answer(s) nulled`] : [])].join("; ")}`);
    } catch (e) { log(`${id}: removing what failed failed: ${e.message.split("\n")[0]}`); }
    errors = errorsIn(["--dir", path.relative(ROOT, OUT)], id);
  }
  if (errors) { log(`${id}: still invalid after ${FIX_ROUNDS} rounds; draft left for review`); fs.renameSync(draft(id), path.join(OUT, `${id}.invalid.json`)); dropSession(); dropWrote(id); continue; }
  // The DONE line is only the session's "finished" mark: the driver counts the answers and the placement itself.
  const lines = fs.readFileSync(DONE, "utf8").split("\n"), line = lines.find((l) => lineId(l) === id);
  if (COMPARE) {
    fs.renameSync(draft(id), path.join(OUT, `${id}.compare.json`));
    dropSession();
    fs.writeFileSync(DONE, lines.filter((l) => l !== line).join("\n"));
    log(`${id}: compare run, not integrated: ${id}.compare.json${rounds ? ` [${rounds} fix round${rounds > 1 ? "s" : ""}]` : ""}`);
    tried.add(id); continue;
  }
  const name = integrate(id);
  if (!name) { tried.add(id); continue; }
  fs.writeFileSync(DONE, lines.filter((l) => l !== line).join("\n"));
  const result = `${knownAnswers(id)} known answers, ${placement(id)}`;
  fs.appendFileSync(path.join(OUT, "INTEGRATED.txt"), `${new Date().toISOString().slice(0, 10)} ${id} | ${result}\n`);
  integrated.add(id);
  log(`done ${id} (${name}): ${result}${rounds ? ` [${rounds} fix round${rounds > 1 ? "s" : ""}]` : ""}`);
  count++;
  if (THEN_CHECK) await checkInPlace(id);
  if (PEOPLE) people++;
  if (PEOPLE && people % TRIAGE_EVERY === 0) refitTriage();
  maybePush();
}
finish();
log("driver finished");
process.exit(0);
})();
