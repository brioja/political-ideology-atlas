// Missing statements (each audit's missingStatements): the round between audits asking for a statement and a
// statement pass. A request is worked on only once two different audits ask for it (AGENTS.md "New statements").
// A round, in a scratchpad folder of its own:
//   1. node scripts/missing-requests.js export <dir>
//      Writes <dir>/open.txt (open requests, numbered, each with any earlier "not the same" verdict), open.json and
//      bank.txt (every statement, candidates included).
//   2. Claude reads open.txt against bank.txt and writes
//      <dir>/covered.json  {"<n>": "<statement id>"}: requests an existing statement already asks (STANDARD.md test 3
//                          "covered": the request's holders and rejecters split on that one statement). Claude's call.
//      <dir>/groups.json   {"<key>": [n, ...]}: requests from different audits that may mean the same thing. Leave out
//                          pairs open.txt shows as judged different, unless a new request joins them.
//   3. node scripts/missing-requests.js prompt <dir>, then Codex, read-only:
//      codex exec -s read-only -C <dir> -o <dir>/codex.json "$(cat <dir>/codex-prompt.txt)"
//   4. Claude reads Codex's "new" groups; those Claude agrees with go into <dir>/new-agreed.json {"<key>": [n, ...]}.
//   5. node scripts/missing-requests.js apply <dir>
//      Marks covered.json as addedAs, gives "group" to the members Codex judged "same" when they come from two audits or
//      more (and to new-agreed.json), and records every group Codex judged otherwise in
//      audits/statements/missing-not-same.json, so later rounds see the verdict instead of asking again.
//   6. node scripts/statements-check.js lists the groups now asked for twice. For each, Claude drafts one statement in
//      the bank's form (id, theme, text, agree, disagree, note, icon; audits/statements/STANDARD.md test 3 and
//      "Explanations") from the requests' own quotes, with nearestExisting, and checks the wording:
//      node scripts/statements-check.js --wording <file with {"proposals":[{"statement":{...}}]}>
//   7. One Codex review of the batch, read-only, given the drafts, nearestExisting and every request with its quotes:
//      approve, revise (exact rewording) or reject each, and flag any request whose value contradicts its quotes.
//      Take a revision only if Claude agrees with it; re-run the wording check on the result.
//   8. Haiku read test: two separate Haiku sessions take the full quiz (statements.json plus the new candidates) and
//      answer the new statements, value and a one-sentence reason (audits/PROMPT_MODEL.md "Taking the quiz"). A
//      statement passes when both reasons read it as written: a reason that rejects a word the statement doesn't
//      say, or adds one, means rewording and testing again.
//   9. Statements Claude, Codex and the read test all pass go into statements.json as "candidate" (no maintainer
//      approval needed) and into audits/statements/texts.json; each request in the group gets addedAs: <id>. A
//      rejected group is closed per request: addedAs: <existing id> when Codex shows an existing statement already
//      asks it, otherwise declined: "<reason>". Value flags go to the maintainer, never fixed silently.
const fs = require("fs");
const path = require("path");
const { PROFILES_DIR, readJson, allStatements, formatAudit } = require("./lib");

const NOT_SAME = path.join(__dirname, "..", "audits", "statements", "missing-not-same.json");
const notSame = () => (fs.existsSync(NOT_SAME) ? readJson(NOT_SAME) : []);
const sig = (from, text) => `${from}\u0000${text}`;
// Earlier verdicts by request: "key (date): reason".
function verdictsByRequest() {
  const by = new Map();
  for (const g of notSame()) for (const m of g.members) {
    if (m.verdict === "same") continue;
    const k = sig(m.from, m.text);
    by.set(k, [...(by.get(k) || []), `${g.key} (${g.date}): ${m.reason}`]);
  }
  return by;
}

function openRequests() {
  return fs.readdirSync(PROFILES_DIR).filter((f) => f.endsWith(".json")).sort().flatMap((f) => {
    const j = readJson(path.join(PROFILES_DIR, f));
    return (j.missingStatements || []).filter((m) => !m.addedAs && !m.declined)
      .map((m) => ({ from: f.slice(0, -5), value: m.value, text: m.text, group: m.group }));
  });
}
const line = (i, r) => `${i} [${r.from} ${r.value > 0 ? "+" : ""}${r.value}] ${r.text}${r.group ? `  {group ${r.group}}` : ""}`;

function exportRound(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const open = openRequests(), earlier = verdictsByRequest();
  fs.writeFileSync(path.join(dir, "open.json"), JSON.stringify(open, null, 1) + "\n");
  fs.writeFileSync(path.join(dir, "open.txt"), open.map((r, i) =>
    line(i, r) + (earlier.get(sig(r.from, r.text)) || []).map((v) => `\n    judged different: ${v}`).join("")).join("\n") + "\n");
  fs.writeFileSync(path.join(dir, "bank.txt"),
    allStatements().map((s) => `${s.id}${s.status === "candidate" ? " (candidate)" : ""}: ${s.text}`).join("\n") + "\n");
  console.log(`${open.length} open requests -> ${dir}/open.txt; bank -> ${dir}/bank.txt`);
}

function prompt(dir) {
  const open = readJson(path.join(dir, "open.json")), groups = readJson(path.join(dir, "groups.json"));
  const earlier = verdictsByRequest();
  const text = `You are reviewing "missing statements": positions that ideology audits say the quiz statement bank lacks. Each line below is one request: index, [audit id, value], text. Value is the audit's answer to its own wording: +2 strongly agree ... -2 strongly disagree.

A statement is worked on only once two DIFFERENT audits ask for it. Requests worded differently count together only when they mean the same thing: one statement could be written that both audits would answer from the same evidence, the same way their values imply (a request at -2 can match an opposite wording at +2). A broader or narrower claim, a different subject (e.g. ethnic minorities vs immigrants), or a shared theme with different claims is NOT the same. Two requests from the same audit never count as two.

Claude proposed the groups below. For each group, judge each member: "same" or "different", with a one-line reason; a group survives only if at least two members from different audits are "same" as each other. Then list any further groups you see in the full list (members from at least two different audits) that Claude missed. Requests marked "judged different" were judged in an earlier round; propose them again only with a request that wasn't there then.

Reply with JSON only, no prose: {"groups":[{"key":"...","members":[{"index":N,"verdict":"same|different","reason":"..."}]}],"new":[{"key":"...","indices":[N,...],"reason":"..."}]}

PROPOSED GROUPS
${Object.entries(groups).map(([k, ns]) => `${k}:\n${ns.map((n) => "  " + line(n, open[n])).join("\n")}`).join("\n")}

ALL OPEN REQUESTS
${open.map((r, i) => line(i, r) + (earlier.get(sig(r.from, r.text)) || []).map((v) => `\n    judged different: ${v}`).join("")).join("\n")}
`;
  fs.writeFileSync(path.join(dir, "codex-prompt.txt"), text);
  console.log(`${dir}/codex-prompt.txt; run:\ncodex exec -s read-only -C ${dir} -o ${dir}/codex.json "$(cat ${dir}/codex-prompt.txt)"`);
}

// Sets field = value on the open request each entry names; requests are found by audit and text, not position.
function mark(entries, field) {
  const byFile = {};
  for (const [r, v] of entries) (byFile[r.from] ||= []).push([r, v]);
  for (const [id, items] of Object.entries(byFile)) {
    const f = path.join(PROFILES_DIR, `${id}.json`), raw = fs.readFileSync(f, "utf8"), j = JSON.parse(raw);
    for (const [r, v] of items) {
      const m = (j.missingStatements || []).find((x) => x.text === r.text && !x.addedAs && !x.declined);
      if (!m) { console.error(`not found: ${id}: ${r.text}`); process.exitCode = 1; continue; }
      m[field] = v;
    }
    fs.writeFileSync(f, formatAudit(j));
  }
}

function apply(dir) {
  const open = readJson(path.join(dir, "open.json"));
  const opt = (f) => (fs.existsSync(path.join(dir, f)) ? readJson(path.join(dir, f)) : null);
  const covered = opt("covered.json") || {}, codex = opt("codex.json"), agreed = opt("new-agreed.json") || {};
  const ids = new Set(allStatements().map((s) => s.id));
  for (const id of Object.values(covered)) if (!ids.has(id)) throw new Error(`covered.json: no statement ${id}`);
  const grouped = [];
  const recorded = notSame(), date = new Date().toISOString().slice(0, 10);
  for (const g of (codex && codex.groups) || []) {
    const same = g.members.filter((m) => m.verdict === "same");
    const kept = new Set(same.map((m) => open[m.index].from)).size >= 2;
    if (kept) grouped.push(...same.map((m) => [open[m.index], g.key]));
    if (!kept || same.length < g.members.length) recorded.push({ key: g.key, date, by: "codex", members: g.members.map((m) =>
      ({ from: open[m.index].from, text: open[m.index].text, verdict: kept ? m.verdict : "different", reason: m.reason })) });
  }
  for (const [k, ns] of Object.entries(agreed)) grouped.push(...ns.map((n) => [open[n], k]));
  mark(Object.entries(covered).map(([n, id]) => [open[n], id]), "addedAs");
  mark(grouped, "group");
  fs.writeFileSync(NOT_SAME, JSON.stringify(recorded, null, 1) + "\n");
  console.log(`${Object.keys(covered).length} marked covered, ${grouped.length} given a group, ${recorded.length} not-same groups on record`);
}

const [cmd, dir] = process.argv.slice(2);
const fns = { export: exportRound, prompt, apply };
if (!fns[cmd] || !dir) { console.error("usage: node scripts/missing-requests.js export|prompt|apply <dir>"); process.exit(2); }
fns[cmd](path.resolve(dir));
