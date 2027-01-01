#!/usr/bin/env node
// The audit tool server (Brandon, 2026-11-29: "I guess audit tool server it is, then"): an MCP server over stdio that
// gives a lane session its audit tools and nothing else, in place of Bash, Read, Write, Edit, Grep and Glob plus the
// hooks that tried to fence those in (no-code-reading, draft-via-scripts, statement-text-only, no-validate-in-lane,
// no-subagents, no-direct-fetch, no-hook-bypass, no-browser-agent). scripts/lane.js starts it per subject with
// for every Claude session and binds it there:
//   AUDIT_ID      the subject's id
//   AUDIT_DRAFT   the draft's path (scratchpad/lane-out/<lane>/<id>.json)
//   AUDIT_PEOPLE  "1" for a person's audit
// Each tool runs the project's script with the subject and draft filled in; its description is that script's --help
// (lib.cli), the only copy of its usage. Files are read only from the subject's texts, the corpora and the docs a
// session is pointed to (READ_ROOTS). An output over MAX_OUT characters is saved to the subject's helper folder and
// the session reads the rest with read_text. Every call that fails is logged in scratchpad/lane-out/tool-errors.tsv,
// and report_issue lets the session report what the server can't see (a tool it lacks, a confusing result, an unclear
// instruction) in scratchpad/lane-out/session-issues.tsv (Brandon, 2026-11-29), so tools and docs are fixed from both.
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const { spawn, spawnSync } = require("child_process");

const ROOT = path.join(__dirname, "..");
const ID = process.env.AUDIT_ID || "";
const DRAFT = process.env.AUDIT_DRAFT ? path.resolve(ROOT, process.env.AUDIT_DRAFT) : "";
const PEOPLE = process.env.AUDIT_PEOPLE === "1";
if (!/^[a-z0-9-]+$/.test(ID) || !DRAFT) { console.error("audit-tools.js: AUDIT_ID and AUDIT_DRAFT are required"); process.exit(1); }
const OUTDIR = path.dirname(DRAFT);
const CORPORA = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora");
const HELPERS = path.join(ROOT, "scratchpad", `helpers-${ID}`);
const NOTES = path.join(HELPERS, "notes.md");
const STATEMENTS = path.join(OUTDIR, `${ID}.statements.txt`);
const MAX_OUT = 40000;

// What read_text may open: a directory (every file under it, corpus tools excepted) or one file. The docs are those the
// task message points to and the files they point to in turn (the pilots asked for each of these).
// AUDIT_MODE=check is a check-answers session (scripts/check-answers.js): it checks the answers an audit has against
// the sources they cite, so it reads the subject's saved sources, the corpora and its own docs, and has only the tools
// for that (CHECK_TOOLS): no web, no writing answers. The corpora are there for sources whose saved copy is a dataset's
// landing page (Voteview, the Congressional Record, the UN debates): the answers rest on the records the corpus tools
// return (Eugene McCarthy, 2026-12-08: 26 of 63 answers nulled on landing pages). Each corpus tool output is kept in
// <id>.corpus.txt beside the draft, and set-verdicts.js checks a quote there when the source's saved copy lacks it.
const CHECK = process.env.AUDIT_MODE === "check";
const ANSWERS_LIST = DRAFT.replace(/\.json$/, ".answers.txt");
const RECORDS = DRAFT.replace(/\.json$/, ".corpus.txt");
const DOCS = CHECK ? ["PROMPT_CHECK_ANSWERS.md", "AUDIT_RULES.md", PEOPLE ? "PROMPT_PEOPLE.md" : "PROMPT_IDEAS.md"]
  : ["PROMPT_LANE.md", "AUDIT_RULES.md", ...(PEOPLE ? ["PROMPT_PEOPLE.md"] : ["PROMPT_IDEAS.md", "namesakes.json", "statements/STANDARD.md", "PROMPT_STATEMENTS.md"])];
const READ_ROOTS = CHECK ? [path.join(ROOT, "scratchpad", "sources", ID), HELPERS, CORPORA, ...DOCS.map((f) => path.join(ROOT, "audits", f)), ANSWERS_LIST, RECORDS]
  : [path.join(ROOT, "scratchpad", "sources", ID), HELPERS, CORPORA, ...DOCS.map((f) => path.join(ROOT, "audits", f)), STATEMENTS];
const DENY = [path.join(CORPORA, "tools")];
const under = (p, root) => p === root || p.startsWith(root + path.sep);
// "reference/..." is the maintainer's reference library, which lives in the corpora (the pilots looked for it in the
// repository).
// A file whose name is written in another Unicode form than the session's (deliberative-democracy, 2026-12-03: a book
// named "Jürgen ... Jürgen" with one ü composed and one decomposed, which no name the session typed matched).
const sameName = (abs) => {
  if (fs.existsSync(abs)) return abs;
  const want = path.basename(abs).normalize("NFC");
  try { const n = fs.readdirSync(path.dirname(abs)).find((x) => x.normalize("NFC") === want); return n ? path.join(path.dirname(abs), n) : abs; } catch { return abs; }
};
// The marxists tool lists texts from its text/ folder, a page's .htm name kept (philistinism, 2026-12-05:
// "marxists/lenin/works/1906/oct/29b.txt" and ".../lenin/by-title.htm" were "no such file").
const marxistsText = (abs) => {
  const m = path.join(CORPORA, "marxists") + path.sep;
  if (!abs.startsWith(m) || fs.existsSync(abs)) return abs;
  const rest = abs.slice(m.length).replace(/^text\//, "");
  return [path.join(m, "text", rest), path.join(m, "text", rest.replace(/\.html?$/i, ".txt"))].find((f) => fs.existsSync(f)) || abs;
};
// A path with the wrong folders before a part that names the place (too many "../", "~/.cache/.../scratchpad/sources/<id>",
// "corpora/reference/ideology-books/<id>", a marxists.org path without its text/ folder: lgbtq-movements, multilateralism,
// withering-away-of-the-state, mark-carney and others, 2026-12-26) is that place, if the path given isn't there and
// neither is its folder. What may be read is still checked on the result.
const elsewhere = (abs, p) => {
  if (fs.existsSync(abs)) return abs;
  const s = String(p).trim(), mx = path.join(CORPORA, "marxists", "text"), at = (re, root) => { const m = re.exec(s); return m ? [path.join(root, m[1])] : []; };
  const places = [
    ...at(/^.*(scratchpad\/(?:sources|helpers-[\w-]+)(?:\/.*)?)$/, ROOT),
    ...at(/^.*(?:\/|^)((?:ideology|people)-books\/.+)$/, CORPORA),
    ...at(/^(?:.*\/)?(_site\/.+)$/, mx), ...at(/^(?:.*\/)?marxists\/(?:text\/)?reference\/archive\/(.+)$/, mx),
    ...at(/^.*political-ideology-atlas\/corpora\/(.+)$/, CORPORA), ...at(/^.*political-ideology-atlas\/(?!corpora)(.+)$/, CORPORA), ...at(/^(?:\.\.?\/)+corpora\/(.+)$/, CORPORA), ...at(/^corpora[ :]+(\S+)$/, CORPORA),
  ].flatMap((f) => [f, f.replace(/\.html?$/i, ".txt"), `${f}.md`]).filter((f) => under(f, ROOT) || under(f, CORPORA));
  return places.find((f) => fs.existsSync(f)) || (!fs.existsSync(path.dirname(abs)) && places.find((f) => fs.existsSync(path.dirname(f)))) || abs;
};
const resolve = (p) => sameName(elsewhere(marxistsText(resolveRaw(p)), p));
const resolveRaw = (p) => {
  const abs = path.resolve(ROOT, String(p).replace(/^~(?=\/|$)/, os.homedir()));
  const rel = path.relative(ROOT, abs);
  if (rel === "reference" || rel.startsWith("reference" + path.sep)) return path.join(CORPORA, rel);
  // "corpora/ideology-books/..." names the corpora's copy (republicanism, 2026-12-01).
  if (rel.startsWith("corpora" + path.sep) && !fs.existsSync(abs)) return path.join(CORPORA, rel.slice("corpora".length + 1));
  // "scratchpad/sources/<file>" without the subject's folder names its own saved copy (anabaptism, 2026-12-01).
  if (path.dirname(rel) === path.join("scratchpad", "sources") && !fs.existsSync(abs) && fs.existsSync(path.join(ROOT, "scratchpad", "sources", ID, path.basename(rel)))) return path.join(ROOT, "scratchpad", "sources", ID, path.basename(rel));
  // "text/mao/...", as the marxists tool lists its texts, alone or after the subject's sources folder (socialism, maoism,
  // detournement, 2026-12-12..14).
  const mx = /^(?:scratchpad\/sources\/[\w-]+\/)?(text\/.+)$/.exec(rel);
  if (mx && !fs.existsSync(abs)) { const f = marxistsText(path.join(CORPORA, "marxists", mx[1])); if (fs.existsSync(f)) return f; }
  // A marxists text named without its "text/" or the .txt after .pdf ("chernenko/sovietdemocracychernenko.pdf";
  // konstantin-chernenko, 2026-12-30).
  if (!rel.startsWith("..") && rel.includes(path.sep) && !fs.existsSync(abs)) { const f = [rel, `${rel}.txt`].map((r) => path.join(CORPORA, "marxists", "text", r)).find((x) => fs.existsSync(x) && fs.statSync(x).isFile()); if (f) return f; }
  // A path written from the corpora's root ("ideology-books/<id>/<file>") names the corpora's copy.
  return !rel.startsWith("..") && !fs.existsSync(abs) && fs.existsSync(path.join(CORPORA, rel)) ? path.join(CORPORA, rel) : abs;
};
function readable(p) {
  const abs = resolve(p);
  let real = abs; try { real = fs.realpathSync(abs); } catch {}
  return READ_ROOTS.some((r) => under(real, r) || under(abs, r)) && !DENY.some((d) => under(real, d)) ? abs : null;
}
// A path among a script's arguments has to be one read_text may open: the scripts read what they are given.
function checkArgs(args, tool) {
  for (const [i, a] of args.entries()) {
    // A corpus tool's "/regex/", or a list of them ("/a/; /b/"), is no path (michael-heseltine, bill-clinton, keir-starmer,
    // jd-vance, 2026-12-11..14). One that names something on the disk is still checked as a path.
    // So is one with plain words after it ("/regex/; word": alexandria-ocasio-cortez, 2026-12).
    if (tool === "corpus" && /^\/.+\/[a-z]*\s*(;.*)?$/s.test(String(a)) && !fs.existsSync(String(a))) continue;
    const v = String(a).replace(/^--\w[\w-]*=/, "");
    if (/^https?:\/\//.test(v)) continue;
    // After --in, a comma list of source ids (s2, b3) and file names: each part is checked on its own.
    if (/^--in$/.test(args[i - 1] || "") && v.includes(",") && !fs.existsSync(resolve(v))) {
      const bad = v.split(",").filter((x) => x && !/^[a-z]\d+$/.test(x) && /[\/~]/.test(x) && !readable(x));
      if (bad.length) return `${bad.map((x) => `"${x}"`).join(", ")} in "${a}" isn't one of your texts: paths can name your saved sources (scratchpad/sources/${ID}/), the corpora (${CORPORA}) and your helper folder (scratchpad/helpers-${ID}/).`;
      continue;
    }
    if (/^[a-z]\d+$/.test(v)) continue; // a source id (--in s2)
    // A bare name after --in (no slash) is resolved by passages inside the subject's own sources and books only, near
    // names included (dominion-theology, 2026-12-01: --in "James Aho" for its downloaded Aho book).
    if (/^--in$/.test(args[i - 1] || "") && !/[\/~]/.test(v)) continue;
    // Nor is a label of ids joined by "/" ("sport/b14", passages' name for a file two sources share; ron-johnson
    // 2026-12-09) that names no path.
    if (/^--in$/.test(args[i - 1] || "") && /^[\w-]+(\/[\w-]+)+$/.test(v) && !fs.existsSync(resolve(v))) continue;
    // A path: after --in or --counts, written as one (/, ~, ./, ../), or with a slash and naming something that exists.
    // A bare "." is a regex (the pilot's passages ". --lines 60-110").
    // After a bare --counts (an option or a "label: regex" next), the next arg is no patterns file (passages.js).
    const isPath = /^--in$/.test(args[i - 1] || "") || (args[i - 1] === "--counts" && !/^--|^[\w-]+: /.test(v) && (/\/|\.\w{1,4}$/.test(v) || fs.existsSync(resolve(v)))) || /^(\/|~|\.\.?\/)/.test(v) || (v.includes("/") && fs.existsSync(path.resolve(ROOT, v)));
    if (isPath && !readable(v)) return `"${a}" isn't one of your texts: paths can name your saved sources (scratchpad/sources/${ID}/), the corpora (${CORPORA}) and your helper folder (scratchpad/helpers-${ID}/).`;
  }
  return "";
}

// An existing text an arg names: a path that resolves, or a saved source's or book's file name.
const isText = (x) => /^[a-z]\d+$/.test(x) || !!ownFile(x) || (/[\/~]/.test(x) && fs.existsSync(resolve(x)));
// A comma list of texts whose file names may hold commas ("Low, James E. - Religious Zionism ... .txt"; israeli-settlement,
// mutualism-economic-theory, british-fascism 2026-12-02/03 were cut at the name's comma): the longest run of parts that
// names a text is one text; a part that starts no such run stands alone.
function splitList(x) {
  const parts = x.split(","), out = [];
  for (let i = 0; i < parts.length;) {
    let j = parts.length;
    while (j > i + 1 && !isText(parts.slice(i, j).join(",").trim())) j--;
    const one = parts.slice(i, j).join(",").trim();
    if (one) out.push(one);
    i = j;
  }
  return out;
}

// A file that isn't there: the folder's files, so a mistyped name can be corrected (the pilots guessed names).
function missing(p, abs) {
  const dir = path.dirname(abs);
  let names = []; try { names = fs.readdirSync(dir).filter((n) => !n.endsWith(".gz")); } catch {}
  // The subject's own folder before anything is saved in it (95 reads, 2026-12-11..15, were shown the other subjects' folders).
  const own = OWN.find((d) => (abs === d || under(abs, d)) && !fs.existsSync(d));
  if (own) return `${p}: ${own === OWN[0] ? "no page has been saved for this subject yet (fetch_page saves one)" : "no books are downloaded for this subject"}`;
  return `${p}: no such file${names.length ? `. ${path.relative(ROOT, dir).startsWith("..") ? dir : path.relative(ROOT, dir)}/ holds: ${names.slice(0, 40).join(" | ")}${names.length > 40 ? ` | ... (${names.length} in all: read_text on the folder lists them)` : ""}` : ""}`;
}
// A bare file name after --in or --lines is looked up among the subject's saved sources and downloaded books.
const OWN = [path.join(ROOT, "scratchpad", "sources", ID), path.join(CORPORA, "ideology-books", ID), path.join(CORPORA, "people-books", ID)];
// A Project Gutenberg text of the local corpus ("739 Author - Title.txt") named by its number, or by a name or path that
// starts with it, however the rest is cut or spelled (samuel-taylor-coleridge, george-sand and others, 2026-12-11..15).
// A number alone counts only where a text is asked for (`bare`): elsewhere it is a page count or a year.
let gutenbergNames;
const gutenbergFile = (x, bare) => {
  const base = path.basename(String(x)), m = (bare ? /^(?:pg)?(\d{2,6})(?:-0)?(?:\.txt)?$/ : /^$/).exec(base) || /^(\d{2,6}) \p{L}.*( - |\.txt$)/u.exec(base);
  if (!m) return undefined;
  const dir = path.join(CORPORA, "gutenberg", "text");
  if (!gutenbergNames) { try { gutenbergNames = fs.readdirSync(dir); } catch { gutenbergNames = []; } }
  const hits = gutenbergNames.filter((n) => n.startsWith(`${m[1]} `) && /\.txt$/i.test(n));
  return hits.length === 1 ? path.join(dir, hits[0]) : undefined;
};
// A name that isn't a file there but is part of exactly one file's name (a book named by the slug in its brackets) is
// that file.
const ownFile = (x) => {
  x = String(x);
  // A path into one of those folders whose file isn't there is looked up by its file name (kurdish-nationalism,
  // nouvelle-droite 2026-11-30: a book's path written with its bracket slug but not its full name).
  // So is one written from the corpora's root with a book's bracket slug for its name, or with "scratchpad/" before it
  // ("ideology-books/realpolitik/grundstzede.txt", "scratchpad/ideology-books/...": realpolitik, human-rights
  // 2026-12-02), and one inside the subject's sources folder written from there ("fib/<file>": brazilian-integralism).
  if (x.includes("/")) {
    const abs = resolve(x);
    if (fs.existsSync(abs)) return undefined;
    const inCorpora = path.join(CORPORA, x.replace(/^(?:\.\/)?(?:scratchpad\/|corpora\/)+/, "")), inOwn = sameName(path.join(OWN[0], x));
    if (!x.startsWith("/") && fs.existsSync(inOwn) && under(inOwn, OWN[0])) return inOwn;
    const dir = [abs, inCorpora].find((c) => OWN.includes(path.dirname(c)) || (path.dirname(c) === path.join(CORPORA, "reference", "text") && /\.txt$/i.test(c)));
    // A book written as a folder and its slug ("<author - title>/<slug>.txt" for "<author - title> [<slug>.txt";
    // national-syndicalism, 2026-12-30).
    const book = !dir && [abs, inCorpora].find((c) => OWN.includes(path.dirname(path.dirname(c))) && !fs.existsSync(path.dirname(c)));
    return (dir && ownFile(path.basename(dir))) || (book && bySlug(OWN, path.basename(book))) || gutenbergFile(x);
  }
  if (fs.existsSync(path.resolve(ROOT, x))) return undefined;
  // A saved source named without its .txt (athenian-democracy, 2026-11-30: "sep-ancient-political").
  const exact = OWN.flatMap((d) => [path.join(d, x), path.join(d, `${x}.txt`)]).map(sameName).find((f) => fs.existsSync(f) && fs.statSync(f).isFile());
  if (exact) return exact;
  // A reference-library book by its whole file name (rosa-luxemburg, antonio-gramsci, 2026-12-15/16: cut at its commas).
  if (/\.txt$/i.test(x) && fs.existsSync(path.join(CORPORA, "reference", "text", x))) return path.join(CORPORA, "reference", "text", x);
  const gb = gutenbergFile(x);
  if (gb) return gb;
  const slug = bySlug(OWN, x);
  // Only a file name (a Wikipedia title is no file), or the long start of one (ordoliberalism, 2026-12-01: a book's
  // name cut off before its years).
  // An archive id holding a number ("DTIC_ADA302943", "ERIC_ED192567") is one too, however its file name spaces it.
  if (slug || ((x.length < 12 || (!/\.txt$/i.test(x) && x.length < 30)) && !/^(?=[^\s|\\]{8,}$)[A-Za-z][\w.-]*\d{4}[\w.-]*$/.test(x))) return slug;
  const stem = x.replace(/\.txt$/i, "").normalize("NFC").toLowerCase();
  const near = OWN.flatMap((d) => { try { return fs.readdirSync(d).filter((n) => /\.txt$/i.test(n) && n.normalize("NFC").toLowerCase().includes(stem)).map((n) => path.join(d, n)); } catch { return []; } });
  if (near.length) return near.length === 1 ? near[0] : undefined;
  // Then the name spelled or cut another way; a whole file name also among the reference library's (lib.looseNames).
  const loose = (dirs) => dirs.flatMap((d) => { try { return require("./lib").looseNames(fs.readdirSync(d), x).map((n) => path.join(d, n)); } catch { return []; } });
  // A name with spaces and no .txt may be a search's words, not a file.
  if (!/\.txt$/i.test(x) && /[\s|\\()?*]/.test(x)) return undefined;
  const own = loose(OWN), hits = own.length || !/\.txt$/i.test(x) ? own : loose([path.join(CORPORA, "reference", "text")]);
  return hits.length === 1 ? hits[0] : undefined;
};
// A book named by the archive id in its file name's brackets, alone ("knowles-dudley-political-philosophy") or inside
// a name built from its URL ("archive-org-stream-jacksonianera182006524mbp-jacksonianera182006524mbp.txt"): the
// political-philosophy and jacksonian-democracy sessions named books so (2026-11-30). Only an id of 8 or more
// characters that picks out one book.
function bySlug(dirs, x) {
  const name = String(x).replace(/\.txt$/i, "").toLowerCase();
  if (name.length < 8) return undefined;
  const hits = dirs.flatMap((d) => { try { return fs.readdirSync(d).map((n) => [n, path.join(d, n)]); } catch { return []; } })
    // The bracket may have lost its "]" to the file name's length limit (nouvelle-droite, 2026-11-30).
    .map(([n, f]) => { const m = /\[([^\]]{8,})\]?\.txt$/i.exec(n); return [m ? m[1].toLowerCase() : "", f]; })
    // Only a name with no space, "|" or "\\" can be built from a URL (national-liberalism, 2026-12-03: the regex
    // "national[- ]liberal|nationalliberal|..." held the slug "nationall" and became that book's path).
    .filter(([slug]) => slug && (name === slug || (!/[\s|\\]/.test(name) && name.includes(slug))));
  // Several slugs inside the name (kurdish-nationalism: "DTIC_ADA327350" and a cut-off "DTIC_ADA"): the longest, if
  // only one book has it.
  const top = Math.max(0, ...hits.map(([slug]) => slug.length)), best = hits.filter(([slug]) => slug.length === top);
  return best.length === 1 ? best[0][1] : undefined;
}
function unreadable(p) {
  const abs = resolve(p);
  if (abs === DRAFT) return "Your draft is read with show_draft, and the statements left to answer with statements.";
  if (under(abs, path.join(ROOT, "scratchpad", "lane-out"))) return "Your draft is read with show_draft and your statements with statements; nothing else here is part of your audit.";
  if (under(abs, path.join(ROOT, "audits", "profiles")) || under(abs, path.join(ROOT, "audits", "people"))) return "Published audits aren't part of this audit: work from the sources.";
  return `"${p}" isn't one of the files you can read: ${readList()}.`;
}
const readList = () => CHECK ? `the saved copies of the audit's sources (by source id, as s4, or in scratchpad/sources/${ID}/), your helper folder (scratchpad/helpers-${ID}/) and ${DOCS.map((f) => "audits/" + f).join(", ")}`
  : `your saved sources (scratchpad/sources/${ID}/), the corpora, downloaded books and the reference library (${CORPORA}/), your helper folder (scratchpad/helpers-${ID}/) and ${DOCS.map((f) => "audits/" + f).join(", ")}`;

// The docs and the scripts' messages give commands as the session would type them in a shell; a tool-server session
// has the tools instead, so they are rewritten into tool names, with the subject and draft (filled in) left out.
const TOOL_OF = { "set-verdicts": "set_verdicts", passages: "passages", "check-quotes": "check_quotes", "set-fields": "set_fields", "set-answers": "set_answers", get: "fetch_page", wiki: "wikipedia", yt: "youtube", gutenberg: "gutenberg", "tie-source": "tie_source", "drop-source": "drop_source", "add-source": "save_book" };
function toolNames(text) {
  return String(text)
    .replace(/The `DONE\.txt` files in `scratchpad\/lane-out\/` are the driver's: don't write to them\.\s*/g, "")
    .replace(/\(`grep -i <word>` in the statements file\)/g, "(in what the statements tool lists)")
    .replace(/(?:node )?(?:\S*\/)?corpora\/tools\/(\w+)\.js/g, "corpus $1")
    .replace(/(?:node )?(?:scripts\/)?(set-fields)\.js <draft> --show/g, "show_draft")
    .replace(/(?:node )?(?:scripts\/)?([\w-]+)\.js(?: (?:<id>|<draft>|\{\{id\}\}|<ID>))?/g, (m, n) => (TOOL_OF[n] ? TOOL_OF[n] : m))
    .replace(new RegExp(`\\b(${Object.values(TOOL_OF).join("|")}) ${ID.replace(/-/g, "\\-")}\\b`, "g"), "$1");
}

const clean = (v) => String(v ?? "").replace(/[\t\n\r]+/g, " ").trim();
function log(file, fields) {
  try { fs.appendFileSync(path.join(ROOT, "scratchpad", "lane-out", file), [new Date().toISOString(), ID, ...fields.map(clean)].join("\t") + "\n"); } catch {}
}
let outN = 0;
function cap(text) {
  if (text.length <= MAX_OUT) return text;
  fs.mkdirSync(HELPERS, { recursive: true });
  const file = path.join(HELPERS, `output-${Date.now()}-${++outN}.txt`);
  fs.writeFileSync(file, text);
  const shown = text.slice(0, MAX_OUT), lines = shown.split("\n").length;
  return `${shown}\n\n[output cut at ${MAX_OUT} characters; the whole of it is in ${path.relative(ROOT, file)}: read_text it from line ${lines}]`;
}

function run(cmd, args, input) {
  return new Promise((res) => {
    const c = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, AUDIT_LANE: "1" }, stdio: ["pipe", "pipe", "pipe"] });
    let out = "", err = "";
    const t = setTimeout(() => c.kill("SIGTERM"), 15 * 60000);
    c.stdout.on("data", (d) => (out += d)); c.stderr.on("data", (d) => (err += d));
    c.on("close", (code) => { clearTimeout(t); res({ code, text: (out + (err ? (out ? "\n" : "") + err : "")).trim() || `(no output; exit ${code})` }); });
    c.stdin.end(input || "");
  });
}
// set_fields and set_answers (and the statements tool that reads what they leave) run one at a time: a session's parallel
// calls each read and rewrote the statements file and the draft, and the later write brought answered statements back
// (zendaya, mohamed-bin-zayed-al-nahyan, 2026-12-09: "611 still to answer" and answered statements still listed).
let chain = Promise.resolve();
const serial = (fn) => (a) => { const r = chain.then(() => fn(a)); chain = r.catch(() => {}); return r; };
const node = (script, args, input) => run(process.execPath, [path.join(__dirname, script), ...args], input).then((r) => ({ ...r, text: toolNames(r.text) }));
const help = (file) => { const r = spawnSync(process.execPath, [file, "--help"], { cwd: ROOT, encoding: "utf8", timeout: 20000 }); return ((r.stdout || "") + (r.stderr || "")).trim(); };
const ARGS = { type: "array", items: { type: "string" }, description: "The arguments after the subject id or draft path in the usage above." };
const bound = (what) => `The subject (\`${ID}\`) and its draft are filled in: pass ${what}.\n\n`;
const peopleFlag = PEOPLE ? ["--people"] : [];
const draftDir = ["--dir", path.relative(ROOT, OUTDIR)];
// The draft's folder is the server's to give: a --dir the session passes (the help's example, or a helper folder; a
// racism session's ended in a crash) is dropped, before the paths are checked.
const noDir = (args) => args.filter((a, i) => a !== "--dir" && args[i - 1] !== "--dir" && !/^--dir=/.test(String(a)));

const TOOL_NAMES_HINT = (t) => ["passages", "fetch_page", "wikipedia", "gutenberg", "youtube"].includes(t) ? `; ${t} is a tool of its own, called directly` : "";
const CORPUS_TOOLS = ["aushansard", "congresstweets", "crec", "euspeech", "hansard", "howtheyvote", "jsonlsearch", "knesset", "legi", "lexfridman", "marxists", "mediasum", "miller", "parlamint", "sots", "trumptweets", "ungdc", "unsc", "voteview", "wef"]
  .filter((t) => fs.existsSync(path.join(CORPORA, "tools", `${t}.js`)));

// One read_text read: a line range of a file, a source's saved copy (by id), or a directory's listing.
// A long range read through passages stops partway: what to read next is said in read_text's own terms (wage-slavery,
// gore-vidal, erik-prince, 2026-12-31: "next: --lines 96-100" isn't an argument it takes).
async function readOne(input) {
  const r = await readRange(input);
  return r && r.text ? { ...r, text: r.text.replace(/\[stopped at line (\d+); next: --lines (\d+)-(\d+)\]/g, "[stopped at line $1, as one read holds about this much; next: from $2 to $3]") } : r;
}
async function readRange({ path: p, from, to }) {
  // Line numbers sent as text ("1050, ", pinochetism 2026-12-04: the range came out as the whole file) are read as
  // numbers; one that isn't a number is refused.
  const num = (v) => (v === undefined || v === null || v === "" ? undefined : /^\s*\d+\s*(?:,\s*\d*\s*)?$/.test(String(v)) ? parseInt(v, 10) : NaN); // "1, 1" is its first number
  // Both ends in one ("from": [12, 16]; adolf-hitler, 2026-12-15).
  if (Array.isArray(from) && from.length === 2 && (to === undefined || to === null)) [from, to] = from;
  [from, to] = [num(from), num(to)];
  if (Number.isNaN(from) || Number.isNaN(to)) return { error: "from and to are line numbers (from 1)" };
  // A source id (s4, b2) reads its saved copy, as passages --lines does.
  // So does a path to it in the saved sources, as sessions guess it (scratchpad/sources/<id>/s7.txt; eurocommunism,
  // palestinian-nationalism, northwest-territorial-imperative, 2026-11-30 and 12-01).
  // Written from the root too (syndicalism, distributism, natural-law 2026-12-03/04: /home/.../scratchpad/sources/<id>/s16.txt).
  if (p && p.startsWith(ROOT + "/")) p = p.slice(ROOT.length + 1);
  // And without the subject's folder, or with the id twice ("scratchpad/sources/s1", ".../conservatism/s1/s1": 2026-12-16).
  p = (p || "").replace(/^((?:\.\/)?scratchpad\/sources\/(?:[a-z0-9-]+\/)?)([a-z]\d+)\/\2$/, "$1$2").replace(/^(?:\.\/)?scratchpad\/sources\/([a-z]\d+(?:\.txt)?)$/, "$1");
  { const m = /^(?:(?:\.\/)?scratchpad\/sources\/([a-z0-9-]+)\/)?([a-z]\d+)(?:\.txt)?$/.exec(p || ""); if (m && (!m[1] || m[1] === ID) && m[0] !== m[2]) p = m[2]; }
  // The sources folder alone is the subject's own, and "<id>:s7" its s7 (workers-self-management, 2026-12).
  if (/^(?:\.\/)?scratchpad\/sources\/?$/.test(p)) p = `scratchpad/sources/${ID}`;
  if (p.startsWith(`${ID}:`)) p = p.slice(ID.length + 1);
  // A file several sources share, by the label passages prints for it ("s1/b4"; mahatma-gandhi, 2026-12-17).
  if (/^[a-z]\d+(?:\/[a-z]\d+)*$/.test(p || "")) { const a = Math.max(1, from || 1); return node("passages.js", [ID, "--lines", `${a}-${to || a + 299}`, "--in", p]); }
  let looked = null;
  // A source's id comes before a file of that name: an older pass's leu.txt was another page (jurgen-habermas, 2027-01-01).
  const isSource = (x) => { try { return (JSON.parse(fs.readFileSync(DRAFT, "utf8")).sources || []).some((s) => s.id === x); } catch { return false; } };
  // A source whose id is a word ("land", "cong2", "us"), alone or after the subject's name ("federal-europe/s6",
  // "sources/third-way/s6.txt", "scratchpad/sources/henry-ford/mf"), is read as passages reads it (vladimir-lenin,
  // adolf-hitler, winston-churchill and others, 2026-12-11..15).
  { const m = /^(?:(?:\.\/)?(?:scratchpad\/)?(?:sources\/)?([a-z0-9-]+)\/)?([\w-]+)(?:\.txt)?$/.exec(p || "");
    if (m && (!m[1] || m[1] === ID) && !fs.existsSync(resolve(p)) && (isSource(m[2]) || !ownFile(p))) { const a = Math.max(1, from || 1), r = await node("passages.js", [ID, "--lines", `${a}-${to || a + 299}`, "--in", m[2]]); if (!r.code) return r; looked = r; } }
  // Word ids joined by "/", as passages labels a file they share ("country-life/country-life-record", 2026-12-26).
  if (/^[\w-]+(?:\/[\w-]+)+$/.test(p) && !fs.existsSync(resolve(p))) { const a = Math.max(1, from || 1), r = await node("passages.js", [ID, "--lines", `${a}-${to || a + 299}`, "--in", p]); if (!r.code) return r; }
  // A bare file name or book id is looked up among the subject's saved sources and downloaded books, as --in does.
  const own = ownFile(p || "") || gutenbergFile(p || "", true);
  let abs = readable(p || "") || (own && readable(own));
  if (abs && own && !fs.existsSync(abs)) abs = readable(own) || abs;
  if (!abs) return looked || { error: unreadable(p || "") };
  // A .txt name that is part of exactly one file name in its folder (a book's bracket slug, a URL-encoded name) is
  // that file.
  if (!fs.existsSync(abs) && /\.txt$/i.test(abs)) {
    const stem = (() => { try { return decodeURIComponent(path.basename(abs)); } catch { return path.basename(abs); } })().replace(/\.txt$/i, "").toLowerCase();
    let near = []; try { near = fs.readdirSync(path.dirname(abs)).filter((n) => /\.txt$/i.test(n) && n.toLowerCase().includes(stem)); } catch {}
    if (near.length === 1 && stem.length >= 12) abs = path.join(path.dirname(abs), near[0]);
  }
  if (!fs.existsSync(abs)) abs = bySlug([path.dirname(abs)], path.basename(abs)) || ownFile(path.basename(abs)) || abs;
  // A book's name with its author written another way ("Rocker, Rudolf - ... [rudolf-rocker-anarchosyndicalism].txt",
  // syndicalism 2026-12-03) is found by its bracket slug; a name shortened with "..." or "…" (united-ireland, lulism)
  // by its start and end, if one file in the folder has both.
  if (!fs.existsSync(abs)) { const m = /\[([^\]]{8,})\]?\.txt$/i.exec(path.basename(abs)); if (m) abs = bySlug([path.dirname(abs)], m[1]) || abs; }
  if (!fs.existsSync(abs) && /\.\.\.|…/.test(path.basename(abs))) {
    const [head, ...rest] = path.basename(abs).split(/\s*(?:\.\.\.|…)\s*/), tail = rest.pop() || "";
    let near = []; try { near = fs.readdirSync(path.dirname(abs)).filter((n) => head.length + tail.length >= 8 && n.startsWith(head.trim()) && n.endsWith(tail.trim())); } catch {}
    // Its end may be past the library's 70-character cut (radical-politics, 2026-12-30): then its start alone, if long enough.
    if (!near.length && head.trim().length >= 16) try { near = fs.readdirSync(path.dirname(abs)).filter((n) => /\.txt$/i.test(n) && n.length >= 60 && n.startsWith(head.trim())); } catch {}
    if (near.length === 1) abs = path.join(path.dirname(abs), near[0]);
  }
  // A saved page's name written out from its URL, longer than the library's 70-character cut or with its dots kept
  // (cypriot-nationalism, cambridge-org, charvaka and others, 2026-12-04..08: "...-2023-pdf.txt" for "...-2023-.txt"):
  // the one saved .txt whose name, letters and digits alone, starts the one given or is started by it.
  if (!fs.existsSync(abs) && /\.txt$/i.test(abs)) {
    const key = (n) => n.replace(/\.txt$/i, "").toLowerCase().replace(/[^a-z0-9]+/g, "");
    const want = key(path.basename(abs));
    let near = []; try { near = fs.readdirSync(path.dirname(abs)).filter((n) => /\.txt$/i.test(n) && key(n).length >= 30 && want.length >= 30 && (want.startsWith(key(n)) || key(n).startsWith(want))); } catch {}
    if (near.length === 1) abs = path.join(path.dirname(abs), near[0]);
  }
  // The name spelled or cut another way, or with a "*" that one file fits (fr-euronews-*.txt), among its folder's files.
  if (!fs.existsSync(abs) && !OWN.includes(abs)) {
    let names = []; try { names = fs.readdirSync(path.dirname(abs)); } catch {}
    const base = path.basename(abs), glob = base.includes("*") && new RegExp(`^${base.split("*").map((s) => s.replace(/[.+?^${}()|[\]\\]/g, "\\$&")).join(".*")}$`, "i");
    const hits = glob ? names.filter((n) => glob.test(n)) : require("./lib").looseNames(names, base);
    if (hits.length === 1) abs = path.join(path.dirname(abs), hits[0]);
    else if (hits.length > 1) return { error: `${p}: no such file. Did you mean: ${hits.slice(0, 8).join(" | ")}` };
  }
  // Notes not written yet are no failure (ecofeminism, 2026-12-01).
  if (!fs.existsSync(abs) && abs === NOTES) return { text: "(no notes yet: the notes tool writes them)" };
  if (OWN.includes(abs) && !fs.existsSync(abs)) return { text: missing(p, abs) };
  if (!fs.existsSync(abs)) return { error: missing(p, abs) };
  if (fs.statSync(abs).isDirectory()) {
    // A long folder is listed a range at a time, as a file is read (disability-rights-movement, erik-prince, 2026-12-30).
    const names = fs.readdirSync(abs, { withFileTypes: true }).map((e) => e.name + (e.isDirectory() ? "/" : "")).sort();
    if (!from && !to) return { text: names.join("\n") || "(empty)" };
    const a = Math.max(1, from || 1), b = Math.min(names.length, to || a + 299);
    if (a > names.length) return { text: `${p} has only ${names.length} entries` };
    return { text: `${p}, entries ${a}-${b} of ${names.length}\n${names.slice(a - 1, b).join("\n")}` };
  }
  let buf = fs.readFileSync(abs);
  if (abs.endsWith(".gz")) buf = require("zlib").gunzipSync(buf);
  let body = buf.toString("utf8");
  if (DOCS.some((f) => abs === path.join(ROOT, "audits", f))) body = toolNames(body);
  // The Tools section repeats the tools' own descriptions (2026-12-02: 196 of 207 sessions read it, about 4,000
  // characters seen twice).
  if (abs === path.join(ROOT, "audits", "PROMPT_LANE.md")) body = body.replace(/(## Tools\n\n)((?:[-\s] .*\n|  .*\n)+)/, "$1Each tool's description gives its usage.\n");
  const lines = /\.txt(\.gz)?$/i.test(abs) ? require("./lib").textLines(body) : body.split("\n"), a = Math.max(1, from || 1), b = Math.min(lines.length, to || a + 299);
  if (a > lines.length) return { text: `${path.basename(abs)} has only ${lines.length} line${lines.length === 1 ? "" : "s"}, so there is no line ${a}` };
  // Its real name, when the one given was only near it, so a wrong guess shows.
  const name = path.basename(abs) === path.basename(p) || p.length < 6 ? p : `${p} (read as ${path.basename(abs)})`;
  return { text: `${name}, lines ${a}-${b} of ${lines.length}\n` + lines.slice(a - 1, b).map((l, i) => `${a + i}\t${l}`).join("\n") };
}
// tie_source and drop_source take a source's id; a saved file's name or a URL (anarcho-syndicalism, multinational-state,
// andrej-babis, fire-eaters, 2026-12) is the source citing that page, or is told it isn't one yet.
function sourceIds(args) {
  let sources = [], idx = [];
  try { sources = JSON.parse(fs.readFileSync(DRAFT, "utf8")).sources || []; } catch {}
  try { const j = JSON.parse(fs.readFileSync(path.join(OWN[0], "index.json"), "utf8")); idx = Array.isArray(j) ? j : j.files || []; } catch {}
  const out = [];
  for (const a of args || []) {
    const x = String(a), base = path.basename(x).replace(/\.txt$/i, "");
    if (/^-/.test(x) || sources.some((s) => s.id === x) || !/[\/.]|-.*-/.test(x)) { out.push(x); continue; }
    const f = /^https?:/.test(x) ? null : ownFile(path.basename(x)), entry = f && idx.find((e) => e && e.file === path.basename(f)), url = /^https?:/.test(x) ? x : entry && entry.url;
    const s = sources.find((y) => y.id === base) || (url && sources.find((y) => y.url && require("./lib").sameUrl(y.url, url)));
    if (!s) return { error: `${x} is no source in the draft${url ? `: add its page (${url}) with set_fields first` : ""}; pass a source id${sources.length ? ` (${sources.map((y) => y.id).join(", ")})` : ""}` };
    out.push(s.id);
  }
  return out;
}
const TOOLS = {
  // In parts of whole themes under MAX_OUT (2026-11-30: the whole list, about 56,000 characters, was over Claude Code's
  // own limit, which saved it to a file the session couldn't open and showed a 2 KB preview).
  statements: {
    description: "Prints the statements file: each open statement's id and text, by theme. A statement you write with set_answers leaves it. A long list comes in parts: pass `part` for the next one. To see the text of statements you have already answered (to re-check an answer against its wording), pass their `ids`.",
    schema: { part: { type: "integer", description: "which part, from 1 (default 1)" }, ids: { type: "array", items: { type: "string" }, description: "statement ids whose text to print, answered or not" } },
    call: serial(({ part, ids }) => {
      // The text alone, as the statements file gives it (labor-zionism, 2026-12-01: an answered statement's wording
      // could no longer be seen to re-check the answer).
      if (Array.isArray(ids) && ids.length) {
        const bank = new Map(JSON.parse(fs.readFileSync(path.join(ROOT, "statements.json"), "utf8")).statements.map((x) => [x.id, x.text]));
        return { text: ids.map((i) => bank.has(i) ? `${i}: ${bank.get(i)}` : `${i}: no such statement`).join("\n") };
      }
      if (!fs.existsSync(STATEMENTS)) return { text: "(no statements file: every statement is answered)" };
      const parts = [];
      for (const chunk of fs.readFileSync(STATEMENTS, "utf8").split(/(?=^## )/m)) {
        if (parts.length && (!/^## /m.test(parts[parts.length - 1]) || parts[parts.length - 1].length + chunk.length <= MAX_OUT)) parts[parts.length - 1] += chunk;
        else parts.push(chunk);
      }
      if (parts.length === 1) return { text: parts[0] };
      // Each part names what every part holds, and a part past the end says so (modernism, 2026-12-01: after its
      // context was compacted, the session asked for parts 3 and 4, got part 2 again each time, and reported the
      // themes of part 1 missing).
      const themes = parts.map((t, i) => `part ${i + 1}: ${(t.match(/^## .*/gm) || []).map((h) => h.slice(3).trim()).join(", ")}`).join("; ");
      const want = part || 1;
      if (want < 1 || want > parts.length) return { text: `There are ${parts.length} parts (${themes}); part ${want} doesn't exist.` };
      return { text: `${parts[want - 1].trimEnd()}\n\n[part ${want} of ${parts.length} (${themes})]` };
    }),
  },
  // Several reads in one call (`reads`), each under its own heading (Brandon, 2026-11-30: read_text calls came one per
  // turn, half of them on the file the turn before had read, or around passages a search had just found).
  read_text: {
    description: `Reads a text file a line range at a time (default 300 lines), or lists a directory. It opens ${readList()}. Use passages to find where to read. To read several ranges or files in one call (around several passages a search found, say), pass \`reads\`, a list of {path, from, to}, instead of path.`,
    schema: { path: { type: "string" }, from: { type: "integer", description: "first line, from 1" }, to: { type: "integer", description: "last line" },
      reads: { type: "array", items: { type: "object", properties: { path: { type: "string" }, from: { type: "integer" }, to: { type: "integer" } }, required: ["path"] }, description: "several reads in one call, each {path, from, to}" } },
    call: async ({ path: p, from, to, reads }) => {
      if (Array.isArray(reads) && reads.length) {
        const out = await Promise.all(reads.map(async (r) => { const x = await readOne(r || {}); return `== ${(r || {}).path}${r && r.from ? ` from ${r.from}` : ""} ==\n${x.error ? `error: ${x.error}` : x.text}`; }));
        return { text: out.join("\n\n") };
      }
      if (!p) return { error: "read_text needs path (with from and to), or reads: a list of {path, from, to}" };
      return readOne({ path: p, from, to });
    },
  },
  notes: {
    description: `Your own notes for this subject (scratchpad/helpers-${ID}/notes.md), kept across compaction and restarts: "read", "append" text, or "replace" the whole of it.`,
    schema: { action: { type: "string", enum: ["read", "append", "replace"] }, text: { type: "string" } }, required: ["action"],
    call: ({ action, text }) => {
      fs.mkdirSync(HELPERS, { recursive: true });
      if (action === "read") return { text: fs.existsSync(NOTES) ? fs.readFileSync(NOTES, "utf8") : "(no notes yet)" };
      if (action === "append") fs.appendFileSync(NOTES, (text || "") + "\n"); else fs.writeFileSync(NOTES, text || "");
      return { text: "saved" };
    },
  },
  passages: { help: "passages.js", description: bound("the regex and options as args"), schema: { args: ARGS }, required: ["args"], call: ({ args }) => node("passages.js", [ID, ...args]) },
  check_quotes: { help: "check-quotes.js", description: bound("the quote lines as `quotes`"), schema: { quotes: { type: "string", description: "one per line: s4<TAB>quote (or a saved page's URL<TAB>quote)" } }, required: ["quotes"], call: ({ quotes }) => node("check-quotes.js", [DRAFT, "-"], quotes) },
  // Also lists the answers written (id, value, sources), and the rationales of the `ids` asked for (mohamed-bin-zayed-al-nahyan, 2026-12-09).
  show_draft: { description: "Prints the draft's fields (sources, scope, aliases and the rest) and one line per answer you have written this pass (id, value, sources). Pass `ids` to print those answers' rationales too.", schema: { ids: { type: "array", items: { type: "string" }, description: "statement ids whose written answer to print in full" } }, call: ({ ids } = {}) => node("set-fields.js", [DRAFT, "--show", ...(Array.isArray(ids) && ids.length ? [`--answers=${ids.join(",").replace(/[^\w,-]/g, "")}`] : []), ...peopleFlag]) },
  set_fields: { help: "set-fields.js", description: bound("the JSON object as `json` (for --show, use show_draft)"), schema: { json: { type: "string" } }, required: ["json"], call: serial(({ json }) => node("set-fields.js", [DRAFT, "-", ...peopleFlag], json)) },
  set_answers: { help: "set-answers.js", description: bound("the answer lines as `rows`"), schema: { rows: { type: "string", description: "one per line: id<TAB>value<TAB>s1,s2<TAB>rationale" } }, required: ["rows"], call: serial(({ rows }) => node("set-answers.js", [DRAFT, "-", ...peopleFlag], rows)) },
  fetch_page: { help: "get.js", description: bound("the url and options as args"), schema: { args: ARGS }, required: ["args"], call: ({ args }) => {
    // A marxists.org page goes to the marxists corpus, which has its own cached fetch (titoism, marxism and others,
    // 2026-12-03/04: refused and retried with --refresh); --grep becomes its keyword.
    // "--agents curl" is "--agents=curl" (amitabh-bachchan), and an English Wikipedia page the wikipedia tool's.
    args = args.reduce((out, a) => { if (out[out.length - 1] === "--agents") out[out.length - 1] = `--agents=${a}`; else out.push(a); return out; }, []);
    const wp = args.find((a) => /^https?:\/\/en\.(m\.)?wikipedia\.org\/wiki\//i.test(String(a)));
    if (wp && TOOLS.wikipedia) return TOOLS.wikipedia.call({ args: [wp.replace(/^(https?:\/\/en\.)m\./i, "$1")] });
    const url = args.find((a) => /^https?:\/\/([\w-]+\.)?marxists\.org\//i.test(String(a))), g = args.indexOf("--grep");
    // The text it saves becomes the saved copy of the page's URL too, as save_book would make it (classical-marxism,
    // 2026-12-18: set_fields refused the cited page as having no saved copy until save_book was run).
    if (url && CORPUS_TOOLS.includes("marxists")) return run(process.execPath, [path.join(CORPORA, "tools", "marxists.js"), "--fetch", url, ...(g >= 0 && args[g + 1] ? [args[g + 1]] : [])]).then(async (r) => {
      const t = /(?:^|\s)(text\/\S+?\.txt)\b/.exec(r.text || ""), abs = t && path.join(CORPORA, "marxists", t[1]);
      let idx = []; try { const j = JSON.parse(fs.readFileSync(path.join(ROOT, "scratchpad", "sources", ID, "index.json"), "utf8")); idx = Array.isArray(j) ? j : j.files || []; } catch {}
      const have = idx.some((e) => e && e.url && require("./lib").sameUrl(e.url, url));
      const added = abs && fs.existsSync(abs) && !have ? await node("add-source.js", [ID, url, abs]) : null;
      const note = have ? `\n(saved already as the copy of ${url}: cite it by that URL)` : added && added.code === 0 ? `\n(saved as the copy of ${url}: cite it by that URL)` : added ? `\n(not saved as the copy of ${url}: ${String(added.text).slice(0, 300)})` : "";
      return { ...r, text: toolNames(r.text) + note };
    });
    // A YouTube page runs the youtube tool, which saves the captions as the copy of the video's URL; a Project Gutenberg
    // page its book's text through the gutenberg tool (clavicular-influencer, matt-walsh-political-commentator,
    // 2026-12-10/11: fetch_page refused YouTube URLs and the quotes had no saved copy).
    const yt = args.find((a) => /^https?:\/\/([\w-]+\.)?(youtube\.com|youtu\.be)\//i.test(String(a)));
    if (yt && TOOLS.youtube) return TOOLS.youtube.call({ args: [yt] });
    const gb = args.find((a) => /^https?:\/\/([\w-]+\.)?gutenberg\.org\//i.test(String(a)));
    if (gb) {
      const n = /(?:ebooks|files|cache\/epub)\/(\d+)/i.exec(gb);
      // Its search page is the gutenberg tool's search (patriotism, gift-economy, 2026-12-12).
      const q = !n && /\/ebooks\/search/i.test(gb) && (() => { try { return new URL(gb).searchParams.get("query"); } catch { return null; } })();
      if (q) return TOOLS.gutenberg.call({ args: ["--search", q] });
      if (!n) return { error: `${gb} names no Project Gutenberg book: find it with the gutenberg tool, args ["--search", "<author or title words>"], then args ["<book id>"]` };
      return TOOLS.gutenberg.call({ args: [n[1], ...args.filter((a) => a !== gb && !/^--(short-ok|refresh|no-wayback|agents=.*)$/.test(a))] }); // fetch_page's own options (washington-irving, maimonides, 2026-12-11..14)
    }
    return node("get.js", [ID, ...args]);
  } },
  // Titles joined with "|" and no option are a lookup of several titles (greater-finland, 2026-11-30): --info.
  wikipedia: { help: "wiki.js", description: "Pass the title or URL and options as args.\n\n", schema: { args: ARGS }, required: ["args"], call: ({ args }) => {
    // An option inside the title's string ("Hosea Ballou --info", 2026-12-05) is taken out of it.
    args = args.flatMap((a) => { const m = /^(.*\S)\s+(--[a-z][\w-]*)$/.exec(a); return m && !/^(-|https?:)/.test(a) ? [m[2], m[1]] : [a]; });
    return node("wiki.js", args.length === 1 && /\|/.test(args[0]) && !/^(-|https?:)/.test(args[0]) ? ["--info", args[0]] : args);
  } },
  gutenberg: { help: "gutenberg.js", description: "Pass the arguments in the usage above as args.\n\n", schema: { args: ARGS }, required: ["args"], call: ({ args }) => node("gutenberg.js", args) },
  // Described here rather than by their --help (2026-12-02): that names --dir and --people, which the server adds, and
  // drop-source's --null-all, the driver's cleanup (sessions passed --dir 20 times and --null-all 21). Keep these in
  // step with the scripts' help.
  tie_source: { description: "Looks for a way to tie a source to the subject (the \"isn't tied to the subject\" error): where its saved copy names the subject, passages in the saved pages and local corpora that name it near a name of the subject, and how often the defining sources name it by title. It lists what it finds, with quotes; whether one really ties the source is yours to judge. Pass the source id as args.", schema: { args: ARGS }, required: ["args"], call: ({ args }) => { const s = sourceIds(args); return s.error ? s : node("tie-source.js", [ID, ...s, ...draftDir, ...peopleFlag]); } },
  drop_source: { description: "Takes a source that can't be tied to the subject out of the answers. It runs tie_source first and stops if that finds anything; add --none-fit once you've read what it found and none of it ties the source. An answer with other sources keeps its value and rationale; one the source alone supported is nulled. It lists every rationale that still names the source, to rewrite from the sources the answer cites. Pass the source id (and --none-fit) as args.", schema: { args: ARGS }, required: ["args"],
    call: ({ args }) => args.includes("--null-all") ? { error: "--null-all is the driver's cleanup, not this tool's: pass the source id, and --none-fit once you've read what tie_source found" } : ((s) => s.error ? s : node("drop-source.js", [ID, ...s, ...draftDir, ...peopleFlag]))(sourceIds(args)) },
  corpus: {
    description: `Searches a local corpus with its lookup tool (the corpora's README.md, read with read_text, says what each holds): ${CORPUS_TOOLS.join(", ")}. Pass args ["--help"] for a tool's usage.`,
    schema: { tool: { type: "string", enum: CORPUS_TOOLS }, args: { type: "array", items: { type: "string" } } }, required: ["tool", "args"],
    // A cached web tool named as a corpus (16 calls with "gutenberg", 2026-12-05..08) runs as that tool.
    // A corpus named by its folder (james-a-garfield "millercenter"; "hearings" and "reference", 2026-12-11..14, have texts but no tool).
    call: async ({ tool, args = [] }) => {
      // Tools and the README named as a corpus run as what they are (2026-12-26).
      if (tool === "passages") return callTool("passages", { args });
      if (/^readme(\.md)?$/i.test(tool)) return readOne({ path: path.join(CORPORA, "README.md") });
      if (tool === "un") return { error: "the UN texts are in two corpora: ungdc (General Debate speeches) and unsc (Security Council)" };
      // voteview takes a name and a keyword: a person's audit giving one word means that person (tulsi-gabbard, 2026-12).
      if (tool === "voteview" && PEOPLE && args.length && !/^--/.test(args[0]) && (args.length === 1 || /^--/.test(args[1]))) args = [ID, ...args];
      const r = await TOOLS.corpus.search({ tool, args });
      // Nobody of that name in the records is an answer, not a failure.
      return r.code === 2 && /^no (speaker|member) matches/.test(r.text) ? { ...r, code: 0 } : r;
    },
    search: ({ tool, args }) => tool === "--help" ? { text: `corpus runs ${CORPUS_TOOLS.join(", ")}: pass one as tool, with args ["--help"] for its usage` } : tool === "millercenter" ? TOOLS.corpus.search({ tool: "miller", args }) : CORPUS_TOOLS.includes(tool) ? run(process.execPath, [path.join(CORPORA, "tools", `${tool}.js`), ...args]).then((r) => ({ ...r, text: toolNames(r.text) }))
      : ["gutenberg", "wikipedia"].includes(tool) && TOOLS[tool] ? TOOLS[tool].call({ args: args || [] })
      : { error: `no corpus tool "${tool}": corpus runs ${CORPUS_TOOLS.join(", ")}${TOOL_NAMES_HINT(tool)}${/^\w+$/.test(tool || "") && fs.existsSync(path.join(CORPORA, tool)) ? `; search the texts in ${tool} with passages, --in corpora/${tool}` : ""}` },
  },
  // A downloaded book or reference-library text has no saved copy to check quotes against (christian-identity and
  // pan-africanism, 2026-11-30: Barkun's book could not be quoted, so it was dropped). add-source.js saves it as the
  // copy of the catalog page it is cited by (audits/AUDIT_RULES.md: a text the maintainer supplied).
  save_book: {
    description: "Saves a downloaded book, reference-library, marxists.org or Project Gutenberg text (a file passages and read_text open) as the saved copy of the page you cite it by: its archive.org page, or a publisher or library catalog page for it that you opened. Quotes from the book then check against its text. Pass `file` (its path or file name) and `url`.",
    schema: { file: { type: "string" }, url: { type: "string" } }, required: ["file", "url"],
    call: ({ file, url }) => {
      const UNGDC = path.join(CORPORA, "ungdc", "TXT");
      // The marxists corpus names its texts from its own folder ("saved: text/tito/1945/05/09.txt"; marxism, titoism
      // 2026-12-03/04 passed that path and were refused).
      const inMarxists = /^text\//.test(file || "") && path.join(CORPORA, "marxists", file);
      // A reference-library book named by its file name alone (mike-pence, kurt-vonnegut, bertrand-russell,
      // ludwig-wittgenstein 2026-12-10/11: "isn't a downloaded book" for a file in reference/text/).
      const inRef = file && !/[\/~]/.test(file) && [path.join(CORPORA, "reference", "text", file), path.join(CORPORA, "reference", file)].map(sameName).find((f) => fs.existsSync(f));
      // A Project Gutenberg text by its number (religion-of-humanity, 2026-12-30: "53799"), and a book whose bracket slug
      // was cut to a few letters ("social.txt" for "... [social.txt": female-education, 2026-12-30).
      const oneIn = (d, test) => { try { const n = fs.readdirSync(d).filter(test); return n.length === 1 ? path.join(d, n[0]) : undefined; } catch { return undefined; } };
      // Or by its whole archive.org id ("SPMGR.txt" for "... [SPMGR].txt": peace-movement, 2026-12-30).
      const slug = file && path.basename(file).toLowerCase().replace(/\.txt$/, "");
      const cutSlug = slug && OWN.slice(1).map((d) => oneIn(d, (n) => [`[${slug}.txt`, `[${slug}].txt`].some((e) => n.toLowerCase().endsWith(e)))).find(Boolean);
      const found = (inMarxists && fs.existsSync(inMarxists) && inMarxists) || ownFile(file) || inRef || readable(file || "");
      const abs = found && fs.existsSync(found) ? found : gutenbergFile(file || "", true) || cutSlug || found;
      // Any downloaded book, whichever subject's folder it landed in (german-nationalism, 2026-12-01: Kohn's
      // Nationalism, downloaded for nationalism), and a marxists.org text from the local corpus, cited by its
      // marxists.org page (christian-communism, 2026-12-01: fetch_page sends marxists.org to the corpus), and a Project
      // Gutenberg text by its gutenberg.org page (futurism, 2026-12-01: Marinetti's Democrazia futurista).
      const books = [path.join(CORPORA, "ideology-books"), path.join(CORPORA, "people-books"), path.join(CORPORA, "reference"), path.join(CORPORA, "marxists", "text"), path.join(CORPORA, "gutenberg", "text"), UNGDC];
      // A file in the subject's own sources folder that no page's entry names is a leftover of earlier work: the
      // page's own copy, or the downloaded book, is what to use (new-thought, western-marxism 2026-12-01).
      const mine = path.join(ROOT, "scratchpad", "sources", ID);
      if (abs && fs.existsSync(abs) && under(abs, mine)) {
        let idx = []; try { const j = JSON.parse(fs.readFileSync(path.join(mine, "index.json"), "utf8")); idx = Array.isArray(j) ? j : j.files || []; } catch {}
        const entry = idx.find((e) => e && e.file === path.basename(abs)), atUrl = /^https?:\/\//.test(url || "") && idx.find((e) => e && e.url && require("./lib").sameUrl(e.url, url));
        if (atUrl) return { text: `${url} is saved already (${atUrl.file}): cite it by that URL; nothing to do` };
        if (entry) return { text: `"${file}" is the saved copy of ${entry.url} already: cite it by that URL` };
        const words = path.basename(abs).toLowerCase().replace(/\.txt$/, "").split(/[^a-z0-9]+/).filter((w) => w.length >= 4 && w !== "book");
        const near = OWN.slice(1).flatMap((d) => { try { return fs.readdirSync(d).filter((n) => /\.txt$/i.test(n) && words.some((w) => n.toLowerCase().includes(w))).map((n) => path.join(d, n)); } catch { return []; } });
        return { error: `"${file}" is a leftover from earlier work, not the saved copy of any page${near.length ? `; the downloaded book${near.length > 1 ? "s" : ""}: ${near.slice(0, 5).map((f) => path.basename(f)).join(" | ")}` : ""}. Pass a downloaded book or reference-library text as \`file\`.` };
      }
      if (abs && !fs.existsSync(abs)) return { error: `"${file}": no such file. Pass a downloaded book or reference-library text that is there (read_text on its folder lists them).` };
      if (!abs || !fs.existsSync(abs) || !fs.statSync(abs).isFile() || !books.some((d) => under(abs, d))) return { error: `"${file}" isn't a downloaded book or reference-library text: name a file in ${books.map((d) => d.replace(os.homedir(), "~") + "/").join(" or ")}` };
      if (!/^https?:\/\//.test(url || "")) return { error: "url: the page you cite the book by (its archive.org page, or a publisher or library catalog page you opened)" };
      // Every General Debate speech is cited by the dataset's one page (fidel-castro, nawaz-sharif, shimon-peres, 2026-12):
      // a further speech goes after what is saved for it, or it would replace the first and that one's quotes.
      if (under(abs, UNGDC)) {
        let idx = []; try { const j = JSON.parse(fs.readFileSync(path.join(mine, "index.json"), "utf8")); idx = Array.isArray(j) ? j : j.files || []; } catch {}
        const had = idx.find((e) => e && e.url && require("./lib").sameUrl(e.url, url)), copy = had && path.join(mine, had.file || "");
        const speech = fs.readFileSync(abs, "utf8").replace(/^\uFEFF/, "").trim(), before = copy && fs.existsSync(copy) && fs.statSync(copy).isFile() ? fs.readFileSync(copy, "utf8").trim() : "";
        if (before.includes(speech)) return { text: `that speech is in the saved copy of ${had.url} already: cite it by that URL` };
        fs.mkdirSync(HELPERS, { recursive: true });
        const all = path.join(HELPERS, "ungdc-speeches.txt");
        fs.writeFileSync(all, `${before ? before + "\n\n" : ""}== ${path.basename(abs)}\n\n${speech}\n`);
        return node("add-source.js", [ID, had ? had.url : url, all]);
      }
      // A second book cited by the page a first is saved for (one catalog page for a publisher's books:
      // paramahansa-yogananda, 2026-12-30) goes after it, or it would replace the first and that one's quotes.
      {
        let idx = []; try { const j = JSON.parse(fs.readFileSync(path.join(mine, "index.json"), "utf8")); idx = Array.isArray(j) ? j : j.files || []; } catch {}
        const had = idx.find((e) => e && e.addedBy === "maintainer" && e.url && require("./lib").sameUrl(e.url, url)), copy = had && path.join(mine, had.file || "");
        const before = copy && fs.existsSync(copy) && fs.statSync(copy).isFile() ? fs.readFileSync(copy, "utf8").trim() : "", book = fs.readFileSync(abs, "utf8").trim();
        if (before && before.includes(book)) return { text: `that book is in the saved copy of ${had.url} already: cite it by that URL` };
        if (before) {
          fs.mkdirSync(HELPERS, { recursive: true });
          const all = path.join(HELPERS, "books-of-one-page.txt");
          fs.writeFileSync(all, `${before}\n\n== ${path.basename(abs)}\n\n${book}\n`);
          return node("add-source.js", [ID, had.url, all]);
        }
      }
      // A marxists.org text is a whole document however short (mao-zedong, 254 words).
      return node("add-source.js", [ID, url, abs, ...(under(abs, path.join(CORPORA, "marxists", "text")) ? ["--short-ok"] : [])]);
    },
  },
  mark_done: {
    description: "Marks your audit finished, once you have searched for every statement the statements tool lists. A statement you searched and found nothing for needs no null answer: whatever is still listed is left null. The driver then validates the draft and sends back what to fix.",
    schema: {}, call: () => { fs.writeFileSync(path.join(OUTDIR, `${ID}.done`), ""); return { text: "marked done: end your turn" }; },
  },
  report_issue: {
    description: "Tell the maintainer about a problem in your work: a tool you need and don't have, a tool that fails or gives a wrong or confusing result, or an instruction that is unclear or contradicts another. Say what happened and what you needed. Then go on with what you have.",
    schema: { kind: { type: "string", enum: ["missing tool", "tool problem", "unclear instruction", "other"] }, what: { type: "string", description: "what happened, or what the tool would do" }, why: { type: "string", description: "what you were trying to do" } }, required: ["kind", "what", "why"],
    call: ({ kind, what, why }) => {
      log("session-issues.tsv", [kind, what, why]);
      return { text: "noted for the maintainer" };
    },
  },
};
// A check-answers session's tools: the answers to check, the cited sources' texts, and its verdicts.
const CHECK_TOOLS = ["answers", "read_text", "notes", "passages", "corpus", "check_quotes", "show_draft", "set_verdicts", "mark_done", "report_issue"];
TOOLS.answers = {
  description: "Prints the answers left to check, by theme: each statement's id and text, the answer's value, the sources it cites and its rationale. An answer you give a verdict with set_verdicts leaves the list. A long list comes in parts: pass `part` for the next one. Pass `ids` to print those statements' text and their answer as the draft has it now, checked or not.",
  schema: { part: { type: "integer", description: "which part, from 1 (default 1)" }, ids: { type: "array", items: { type: "string" }, description: "statement ids to print, checked or not" } },
  call: ({ part, ids }) => {
    // A statement's text once its answer has left the list (totalitarianism, 2026-12-17: re-reading verdicts already
    // written against the statement's wording, the session found no way to see it).
    if (Array.isArray(ids) && ids.length) {
      const text = new Map(require("./lib").allStatements().map((s) => [s.id, s.text]));
      let answers = {}; try { answers = JSON.parse(fs.readFileSync(DRAFT, "utf8")).answers || {}; } catch {}
      // With its verdict, as show_draft gives it: a changed answer shown with its old sources read as not saved (2026-12-28).
      const judged = require("./set-verdicts").readVerdicts(DRAFT);
      return { text: ids.map((i) => {
        const v = judged[i], a = v && v.verdict === "change" ? { value: v.value, sources: [...new Set((v.quotes || []).map((q) => q.source))], rationale: v.note } : answers[i];
        if (!text.has(i)) return `${i}: no such statement`;
        return `${i}: ${text.get(i)}\n  ${v ? `your verdict: ${v.verdict}${v.verdict === "null" ? ` (${v.note})` : ""}; ` : ""}${a ? `value ${a.value}; sources ${(a.sources || []).join(", ") || "none"}\n  ${a.rationale || ""}` : "no answer in the draft"}`;
      }).join("\n\n") };
    }
    if (!fs.existsSync(ANSWERS_LIST)) return { text: "(no answers list)" };
    // The list's header line is a chunk of its own: it goes with the first theme, never alone (ayn-rand, 2026-12-08: its
    // first theme was too long to join it, and part 1 was the header with no answers under it).
    const parts = [];
    for (const chunk of fs.readFileSync(ANSWERS_LIST, "utf8").split(/(?=^## )/m)) {
      if (parts.length && (!/^## /m.test(parts[parts.length - 1]) || parts[parts.length - 1].length + chunk.length <= MAX_OUT / 2)) parts[parts.length - 1] += chunk;
      else parts.push(chunk);
    }
    const want = part || 1;
    // Asked for a part 2 it didn't have, it gave part 1 again without a word (jb-pritzker, 2026-12-30).
    if (parts.length === 1) return { text: want === 1 ? parts[0] : `The answers left all fit in part 1; there is no part ${want}.` };
    if (want < 1 || want > parts.length) return { text: `There are ${parts.length} parts; part ${want} doesn't exist.` };
    return { text: `${parts[want - 1].trimEnd()}\n\n[part ${want} of ${parts.length}]` };
  },
};
TOOLS.set_verdicts = {
  help: "set-verdicts.js", description: bound("the verdicts as `verdicts`, a JSON array"),
  schema: { verdicts: { type: "array", items: { type: "object", properties: { id: { type: "string" }, verdict: { type: "string", enum: ["keep", "change", "null"] }, value: { type: ["integer", "null"], description: "only for \"change\"" }, quotes: { type: "array", items: { type: "object", properties: { source: { type: "string" }, quote: { type: "string" } }, required: ["source", "quote"] } }, note: { type: "string" } }, required: ["id", "verdict"] } } },
  required: ["verdicts"],
  call: ({ verdicts }) => node("set-verdicts.js", [DRAFT, "-"], JSON.stringify(verdicts)),
};
// YouTube captions are for people audits (speeches, interviews): no ideology session used them in 207 (2026-12-02).
if (PEOPLE) TOOLS.youtube = { help: "yt.js", description: "Pass the arguments in the usage above as args.\n\n", schema: { args: ARGS }, required: ["args"], call: ({ args }) => node("yt.js", args) };
// Only for an ideology with no color yet; the driver's first message says so and gives the format.
let hasColor = true; try { hasColor = !!JSON.parse(fs.readFileSync(path.join(ROOT, "audits", "ideology-colors.json"), "utf8"))[ID]; } catch {}
if (!PEOPLE && !hasColor) TOOLS.set_color = {
  // The format and rule are in the description too: sessions past a context reset had lost the task message and didn't
  // call it (larouche-movement, fourth-reich, mixed-economy, agenda-47 and 3 more, 2026-12-05..08), and grey guesses
  // failed validate.js with a rule in CONTRIBUTING.md they can't open (supersessionism, anti-white-racism, secession).
  description: 'Writes the subject\'s color entry, a JSON object: {"colors": [{"name": "green", "hex": "#2E8B57"}], "basis": "flag | party | symbol | known | inherited | guess", "source": "<url, if any>", "note": "<what the color comes from; a guess starts \\"guess: \\">", "verified": false}. Use a color the subject\'s sources, flags or symbols carry; where none is documented, a best guess grounded in its imagery (basis "guess"). Grey, black or white alone is refused: add a real color.',
  schema: { json: { type: "string" } }, required: ["json"],
  // An entry with no color is refused (settler-colonialism, 2026-12-04: one without "colors" was saved as a placeholder).
  call: ({ json }) => {
    let c; try { c = require("./lib").looseJson(json); } catch (e) { return { error: `not JSON: ${e.message}` }; }
    const FORMAT = '{"colors": [{"name": "green", "hex": "#2E8B57"}], "basis": "flag | party | symbol | known | inherited | guess", "source": "<url>", "note": "<what the color comes from>", "verified": false}';
    // Other shapes sessions send are read the same way (182 refusals, 2026-12-04..09): a top-level "color"/"hex" (a hex
    // or a list of them), "colors" as bare hex strings, basis/note/source/verified inside the color item, an "id" key.
    // The name is optional: nothing shows it, and validate.js checks only the hex.
    if (!c || typeof c !== "object" || Array.isArray(c)) return { error: `the color entry must be a JSON object: ${FORMAT}` };
    if (c[ID] && typeof c[ID] === "object") c = c[ID];
    const asItem = (x) => typeof x === "string" ? { hex: x } : x && typeof x === "object" ? { ...x, hex: x.hex || x.color } : x;
    let colors = Array.isArray(c.colors) ? c.colors : c.colors ? [c.colors] : [].concat(c.color || c.hex || []);
    colors = colors.map(asItem);
    for (const k of ["basis", "source", "note", "verified"]) if (c[k] === undefined) { const v = colors.find((x) => x && x[k] !== undefined); if (v) c[k] = v[k]; }
    colors = colors.map((x) => x && { ...(x.name ? { name: x.name } : c.name ? { name: c.name } : {}), hex: x.hex });
    const missing = [];
    if (!colors.length || !colors.every((x) => x && /^#[0-9a-f]{6}$/i.test(x.hex || ""))) missing.push("colors (each a #rrggbb hex)");
    if (!c.basis) missing.push("basis");
    if (!c.note) missing.push("note");
    if (missing.length) return { error: `the color entry needs ${missing.join(", ")}: ${FORMAT}` };
    if (require("./lib").onlyNeutralColors({ colors })) return { error: `the colors are only grey, black or white: give a real color, from the subject's flags, symbols or sources, or a best guess grounded in its imagery with basis "guess" and a note starting "guess: "` };
    const entry = { colors, basis: c.basis, ...(c.source ? { source: c.source } : {}), note: c.note, ...(c.verified !== undefined ? { verified: c.verified } : {}) };
    fs.writeFileSync(path.join(OUTDIR, `${ID}.color.json`), JSON.stringify(entry, null, 2) + "\n"); return { text: `saved: ${JSON.stringify(entry)}` };
  },
};

// The whole text of each UN speech a lookup showed a passage of (or listed, when it gave no keyword): the lookup prints
// about 300 characters around the word, and a quote reaching past them was refused though the speech holds it
// (cyril-ramaphosa, nawaz-sharif, 2026-12-30). A speech only listed beside others' passages isn't added.
function unSpeeches(text) {
  const rows = text.split("\n"), listed = rows.map((l, i) => [/(\/\S.*\/ungdc\/TXT\/.+\.txt)\s*$/.exec(l), /^ {4}\d{4}: \.\.\./.test(rows[i + 1] || "")]).filter(([m]) => m);
  const shown = listed.some(([, p]) => p) ? listed.filter(([, p]) => p) : listed;
  return shown.slice(0, 40).map(([m]) => { try { return `\n== ${path.basename(m[1])}\n${fs.readFileSync(m[1], "utf8")}\n`; } catch { return ""; } }).join("");
}
if (CHECK) {
  for (const k of Object.keys(TOOLS)) if (!CHECK_TOOLS.includes(k)) delete TOOLS[k];
  const corpus = TOOLS.corpus.call;
  TOOLS.corpus = { ...TOOLS.corpus, call: async (input) => {
    const r = await corpus(input);
    // Hansard's too, each matching speech whole (james-callaghan, 2026-12-30: true quotes past the "…" were refused).
    let whole = input.tool === "ungdc" && r && r.text ? unSpeeches(r.text) : "";
    if (input.tool === "hansard" && r && !r.error && /^== /m.test(r.text)) {
      const args = (input.args || []).map(String), at = args.indexOf("--context");
      if (at >= 0) args.splice(at, 2);
      const full = await corpus({ tool: "hansard", args: [...args, "--context", "1000000"] });
      if (full && full.text && !full.error) whole = full.text;
    }
    if (r && r.text && !r.error) fs.appendFileSync(RECORDS, `\n=== corpus ${input.tool} ${(input.args || []).join(" ")}\n${r.text}\n${whole}`);
    return r;
  } };
  // A dataset's landing page has none of its records, so a search of it finds nothing while check_quotes takes a quote
  // from the records looked up (elizabeth-warren, gamal-abdel-nasser, 2026-12-30): say where they are.
  const search = TOOLS.passages.call;
  TOOLS.passages = { ...TOOLS.passages, call: async (input) => {
    const r = await search(input), records = RECORDS;
    if (r && r.text && !r.error && /^no match in /m.test(r.text) && fs.existsSync(records) && !(input.args || []).some((a) => String(a).includes(".corpus.txt")))
      r.text += `\n(This searched saved copies. The records the corpus tool gave you in this session are in ${path.relative(process.cwd(), path.resolve(records))}: --in that file searches them, and check_quotes reads them too.)`;
    return r;
  } };
  TOOLS.mark_done = { description: "Marks the check finished, once every answer has a verdict (the answers tool lists none left). Then end your turn.", schema: {},
    call: () => { const left = fs.existsSync(ANSWERS_LIST) && /^(\d+) answers left/.exec(fs.readFileSync(ANSWERS_LIST, "utf8")); if (left) return { error: `${left[1]} answers still have no verdict: the answers tool lists them` }; fs.writeFileSync(path.join(OUTDIR, `${ID}.done`), ""); return { text: "marked done: end your turn" }; } };
} else delete TOOLS.answers, delete TOOLS.set_verdicts;

const toolList = () => Object.entries(TOOLS).map(([name, t]) => ({
  name,
  description: t.help ? t.description + toolNames(help(path.join(__dirname, t.help))) : t.description,
  inputSchema: { type: "object", properties: t.schema, required: t.required || [] },
}));

// --sandbox: print the docs a session may open and its tool list as JSON, and exit (test.js checks what reaches a session).
if (process.argv.includes("--sandbox")) { console.log(JSON.stringify({ docs: DOCS, tools: toolList() })); process.exit(0); }

const usageOf = {};
async function callTool(name, input) {
  const t = TOOLS[name];
  if (!t) return { error: `no tool "${name}"` };
  // args sent as one string (wikipedia "--redirects \"Economics of fascism\"", corpus "--list archive/engels", 2026-12-26):
  // a JSON list, or the words of a command line, quoted ones whole; a web tool's words are one title or URL.
  if (t.schema && t.schema.args && typeof (input || {}).args === "string") {
    const s = input.args.trim(), unquote = (w) => w.replace(/^(["'])([^]*)\1$/, "$2"), split = (x) => (x.match(/"[^"]*"|'[^']*'|\S+/g) || []).map(unquote);
    let args; try { const j = JSON.parse(s); if (Array.isArray(j)) args = j.map(String); } catch {}
    if (!args && ["wikipedia", "gutenberg"].includes(name)) { const m = /^((?:--[\w-]+(?:\s+|$))*)([^]*)$/.exec(s); args = [...split(m[1]), unquote(m[2])].filter(Boolean); }
    input = { ...input, args: args || split(s) };
  }
  // A parameter the tool doesn't take is refused, not ignored (syrian-nationalism, 2026-12-04: passages got its --in in
  // a stray "args2" and searched every text).
  // On a tool that takes only "args", a stray key is folded in where its meaning is plain, and refused otherwise
  // (252 refusals open in tool-errors.tsv on 2026-12-08, mostly Haiku check sessions): a placeholder ("args_note": "x",
  // "args_extra": []) is dropped; an option the tool's usage names ("--brief": "8", "--in": "s1,s3", "brief": "true"; with
// the placeholder "x", the option alone: jean-jacques-dessalines, 2026-12-09, "--counts-only": "x" read x as a patterns file)
  // and an "args2"-style list of options (["--brief"]) go on the end of args.
  if (t.schema && Object.keys(t.schema).join() === "args" && Array.isArray((input || {}).args) && Object.keys(input).length > 1) {
    const usage = t.help ? (usageOf[name] ??= help(path.join(__dirname, t.help))) : "", more = [];
    let left = false;
    for (const [k, v] of Object.entries(input)) {
      if (k === "args") continue;
      let val = typeof v === "string" ? v.trim() : v;
      // "args2" as text: a JSON list ('["--brief", "5"]'), "null", or options as typed ("--brief 12") (elizabeth-i,
      // andrew-cuomo, viktor-orban, aleister-crowley, audre-lorde 2026-12-09..11); an empty "reads" on a tool without it
      // is no more than a placeholder (marjorie-taylor-greene).
      if (/^args/.test(k) && typeof val === "string") {
        if (/^\[.*\]$/s.test(val)) { try { val = JSON.parse(val); } catch {} }
        else if (val === "null") val = null;
        else if (/^--?[a-z]/.test(val)) val = val.split(/\s+/);
        // Named for the option it holds the value of ("args_in": "s5,b2", "args_brief": "12"; joe-kent, 2026-12).
        else { const m = /^args_(in|brief|context|chars|page|lines)$/.exec(k); if (m && val !== "x" && (m[1] === "in" ? /^([a-z]\d+|[\w.-]+\.(txt|md))(\s*,\s*([a-z]\d+|[\w.-]+\.(txt|md)))*$/i : /^\d+(-\d+)?$/).test(val)) { more.push(`--${m[1]}`, val); continue; } }
      }
      if (k === "reads" && (val === "[]" || val === "null" || val === "" || val === null || (Array.isArray(val) && !val.length))) continue;
      // A stray word in an "args_note"-style key is a note ("grep", "1": national-bolshevism, ahl-i-hadith, 2026-12-13/14), and
      // "--in": "x" names no text.
      if (/^args_/.test(k) && typeof val === "string" && /^\w{1,12}$/.test(val)) continue;
      if (/^-*in$/.test(k) && val === "x") continue;
      if (/^_*(note|comment)s?$/.test(k)) continue;
      const opt = `--${k.replace(/^-+/, "")}`, known = new RegExp(`${opt}(?![\\w-])`).test(usage);
      if (/^args/.test(k) && (val === "" || val === "x" || val === "[]" || (Array.isArray(val) && !val.length) || val === null)) continue;
      if (/^args/.test(k) && [].concat(val).every((x) => typeof x === "string" && /^--?[a-z][\w-]*$/.test(x.trim()))) { more.push(...[].concat(val).map((x) => x.trim())); continue; }
      // Options with their values (["--brief", "5"], ["--in", "s2,s5"]: green-liberalism, russification 2026-12-12..14): a value
      // is a number after an option, or whatever follows --in.
      if (/^args/.test(k) && Array.isArray(val) && val.length && /^--?[a-z]/.test(String(val[0])) && val.every((x, j) => /^--?[a-z][\w-]*$/.test(String(x).trim()) || /^\d+(-\d+)?$/.test(String(x).trim()) || val[j - 1] === "--in")) { more.push(...val.map((x) => String(x).trim())); continue; }
      if (known && (typeof val === "string" || typeof val === "number" || typeof val === "boolean")) {
        const flagOnly = val === true || val === "" || val === "true" || val === "x" || String(val) === opt || /^</.test(String(val));
        if (val !== false && val !== "false") more.push(opt, ...(flagOnly ? [] : [String(val)]));
        continue;
      }
      left = true;
    }
    if (!left) input = { args: [...input.args, ...more] };
  }
  const extra = Object.keys(input || {}).filter((k) => !(k in (t.schema || {})));
  if (extra.length) return { error: `${name} takes ${Object.keys(t.schema || {}).join(", ") || "no parameters"}, not ${extra.join(", ")}` };
  // The --help usages start with <id> or <draft>, which the server fills in: one passed anyway is dropped (the pilot
  // session passed the id to fetch_page, and get.js refused the call).
  // A first arg equal to the id with nothing after it, or only options, is the search itself (passages "reactionary").
  const a = input.args;
  // A corpus tool's first arg is a person's name, the id included (voteview "ron-paul" "estate", 2026-12-15: dropped).
  if (name !== "corpus" && Array.isArray(a) && a.length > 1 && !String(a[1]).startsWith("-") && (a[0] === ID || path.resolve(ROOT, String(a[0])) === DRAFT)) input = { ...input, args: a.slice(1) };
  // "--in a,b" goes on as "--in a --in b": a part may resolve to a book whose file name holds commas
  // (political-philosophy, 2026-11-30: "knowles-dudley-political-philosophy" became "Knowles, Dudley - ...").
  // A source id written as a path in the saved sources ("scratchpad/sources/<id>/s5", esoteric-neo-nazism 2026-11-30)
  // is the source id.
  // An option and its value in one string ("--brief 12", greater-finland 2026-11-30) are two args.
  if (Array.isArray(input.args)) input = { ...input, args: input.args.flatMap((x) => { const m = typeof x === "string" && /^(--[a-z][\w-]*) +(\S.*)$/.exec(x); return m ? [m[1], m[2]] : [x]; }) };
  // So are several, or an option after a text's name ("--in s4 --brief 12", --in "b3 --brief 4": radical-right,
  // nicolas-maduro, 2026-12-13/14); and "--counts /dev/null" is a bare --counts (idi-amin, sortition and others).
  if (name === "passages" && Array.isArray(input.args)) {
    const tail = (x) => { const m = /^(.*\S) +(--(?:in|brief|context|chars|page|files|counts|lines)\b(?: +[^\s-]\S*)?)$/.exec(x); return m ? [...tail(m[1]), ...m[2].split(/ +/)] : [x]; };
    input = { ...input, args: input.args.flatMap((x, i, all) => typeof x === "string" && /^--/.test(String(all[i - 1])) ? tail(x) : [x]).filter((x, i, all) => !(all[i - 1] === "--counts" && /^\/dev\/(null|stdin)$/.test(x))) };
  }
  // "--in <subject id>" names the subject's own texts, which passages searches with no --in (identitarian-movement,
  // pan-arabism 2026-11-30).
  if (Array.isArray(input.args)) input = { ...input, args: input.args.filter((x, i, all) => !(x === "--in" && all[i + 1] === ID) && !(all[i - 1] === "--in" && x === ID)) };
  // After --in, the start of exactly one saved source's or book's file name is that file (united-armenia
  // "journals-ysu-am", pan-arabism "encyclopedia-com", 2026-11-30).
  if (Array.isArray(input.args)) input = { ...input, args: input.args.map((x, i, all) => {
    if (all[i - 1] !== "--in" || typeof x !== "string" || x.length < 10 || /[,/]/.test(x) || /^[a-z]\d+$/.test(x) || ownFile(x) || fs.existsSync(resolve(x))) return x;
    const hits = OWN.flatMap((d) => { try { return fs.readdirSync(d).filter((n) => /\.txt$/i.test(n) && n.toLowerCase().startsWith(x.toLowerCase())).map((n) => path.join(d, n)); } catch { return []; } });
    return hits.length === 1 ? hits[0] : x;
  }) };
  // The sources folder alone is the subject's own too (robert-maxwell, 2026-12).
  if (Array.isArray(input.args)) input = { ...input, args: input.args.map((x, i, all) => all[i - 1] === "--in" && /^(?:\.\/)?scratchpad\/sources\/?$/.test(x) ? `scratchpad/sources/${ID}` : x) };
  const SID_PATH = new RegExp(`^(?:\\./)?scratchpad/sources/${ID}/([a-z]\\d+)$`);
  if (Array.isArray(input.args)) input = { ...input, args: input.args.map((x, i, all) => (typeof x === "string" && SID_PATH.test(x) ? x.match(SID_PATH)[1] : typeof x === "string" && all[i - 1] === "--in" && x.includes(",") ? x.split(",").map((y) => y.trim().replace(SID_PATH, "$1")).join(",") : x)) };
  if (Array.isArray(input.args)) input = { ...input, args: input.args.flatMap((x, i, all) => all[i - 1] === "--in" && String(x).includes(",") && !fs.existsSync(resolve(String(x))) && !ownFile(x) ? splitList(String(x)).flatMap((y, j) => (j ? ["--in", y] : [y])) : [x]) };
  // A text's file name given as the search, with no --in, is the text to look at (korean-confucianism, 2026-12).
  if (name === "passages" && Array.isArray(input.args) && !input.args.includes("--in") && !input.args.includes("--lines") && /\.txt$/i.test(String(input.args[0])) && ownFile(input.args[0])) input = { ...input, args: [...input.args.slice(1), "--in", ownFile(input.args[0])] };
  // Several texts after one --in ("--in a.txt b.txt"): each gets its own --in, or the second is read as a regex
  // (idealism, alt-right, prosperity-theology, ubuntu-philosophy and others, 2026-12-02/03: "bad regex <path>").
  if (name === "passages" && Array.isArray(input.args)) input = { ...input, args: input.args.reduce((out, x) => {
    const prev = out[out.length - 1], inList = out.length >= 2 && (out[out.length - 2] === "--in");
    if (inList && prev !== undefined && typeof x === "string" && !x.startsWith("--") && isText(x)) out.push("--in");
    out.push(x); return out;
  }, []) };
  // A bare source id ("s14") stays an id: its saved copy (s14.txt) would otherwise make it a path, which tie_source and
  // drop_source don't take (pragmatism, 2026-12-03: "has no source .../s14.txt").
  // A Wikipedia, YouTube or Gutenberg title or a URL names no local text (accelerationism, international-jewish-conspiracy
  // 2026-12-02: "Anti-Oedipus" became the downloaded book's path, and wikipedia found no such article).
  const WEB = ["wikipedia", "youtube", "gutenberg", "fetch_page", "tie_source", "drop_source"].includes(name);
  // A passages regex is never a file, though a word like "revolutionary" is a book's bracket slug (intercommunalism,
  // 2026-12-04: every search became "bad regex <the book's path>"): only what follows --in, --counts or --lines a-b is.
  const textAt = (all, i) => name !== "passages" || ["--in", "--counts"].includes(all[i - 1]) || (all[i - 2] === "--lines" && i >= 2);
  if (Array.isArray(input.args)) input = { ...input, args: noDir(input.args).map((x, i, all) => WEB || /^[a-z]\d+$/.test(String(x)) || !textAt(all, i) ? x : (ownFile(x) || fs.existsSync(resolve(String(x))) ? [String(x)] : String(x).split(",")).map((y) => { if (!y) return y; const r = resolve(y); return r !== path.resolve(ROOT, y) && (!/^~/.test(y) || (!fs.existsSync(path.resolve(y.replace(/^~(?=\/|$)/, os.homedir()))) && fs.existsSync(r))) ? r : ownFile(y) || (name === "passages" && all[i - 1] !== "--counts" && gutenbergFile(y, true)) || y; }).join(",")) };
  const args = [...(input.args || [])];
  const bad = WEB ? "" : checkArgs(args, name);
  if (bad) return { error: bad };
  try { return await t.call(input || {}); } catch (e) { return { error: e.message }; }
}

// MCP over stdio: one JSON-RPC message per line.
const send = (m) => process.stdout.write(JSON.stringify(m) + "\n");
let buf = "";
process.stdin.on("data", (d) => {
  buf += d;
  let i;
  while ((i = buf.indexOf("\n")) >= 0) {
    const line = buf.slice(0, i).trim(); buf = buf.slice(i + 1);
    if (line) handle(line);
  }
});
async function handle(line) {
  let m; try { m = JSON.parse(line); } catch { return; }
  const reply = (result) => send({ jsonrpc: "2.0", id: m.id, result });
  if (m.id === undefined) return; // notifications
  if (m.method === "initialize") return reply({ protocolVersion: m.params?.protocolVersion || "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "audit", version: "1" } });
  if (m.method === "tools/list") return reply({ tools: toolList() });
  if (m.method === "tools/call") {
    const r = await callTool(m.params?.name, m.params?.arguments || {});
    // The statements tool pages itself by theme (above), so a part never ends mid-theme.
    const text = r.error || (m.params?.name === "statements" ? String(r.text ?? "") : cap(String(r.text ?? ""))), failed = !!r.error || (r.code !== undefined && r.code !== 0);
    // drop_source's exit 2 is its search for a tie, shown before anything is dropped: by design, not a failure. A long
    // message keeps its end too, where the error usually is (christian-mysticism, 2026-12-01: the log kept only a list
    // of names searched).
    const short = (t) => t.length <= 800 ? t : `${t.slice(0, 300)} … ${t.slice(-500)}`;
    // A quote check that found wrong quotes did its job (2026-12-17: 585 of 1,014 logged lines).
    const checked = m.params?.name === "check_quotes" && /^(OK|BAD) /.test(text);
    if (failed && !checked && !(m.params?.name === "drop_source" && r.code === 2)) log("tool-errors.tsv", [m.params?.name, JSON.stringify(m.params?.arguments || {}).slice(0, 500), short(text)]);
    // Nor is it an error to the session: shown as one, right quotes in the same reply were taken as refused (2026-12-26..29).
    return reply({ content: [{ type: "text", text }], isError: failed && !checked });
  }
  if (m.method === "ping") return reply({});
  send({ jsonrpc: "2.0", id: m.id, error: { code: -32601, message: `unknown method ${m.method}` } });
}
