// The audit agents' download tool (Brandon, 2026-11-14): fetch a page or document into the subject's source library,
// trying each allowed download agent in turn and keeping the first good copy.
//   node scripts/get.js <audit id> <url>             save it to scratchpad/sources/<id>/ (plain text + original)
//   node scripts/get.js <audit id> <url> --short-ok  accept a page under 300 words (it really is that short)
//   node scripts/get.js <audit id> <url> --refresh   fetch again even if the library already has this url
//   node scripts/get.js <audit id> <url> --agents=firefox,chrome   try only these agents
//   node scripts/get.js <audit id> <url> --no-wayback  don't fall back to a Wayback Machine capture
//   node scripts/get.js <audit id> <url> --grep "<keyword>" [--context N]   also print the passages with the keyword
// --print was taken out (2026-12-02: 9 uses in 355 sessions; passages or read_text read the saved copy).
// A core.ac.uk paper is first asked of CORE's API (coreApi below). Agents, in order (those not installed are skipped):
//   curl (the project's own User-Agent), wget, wget2, aria2c (each its own), lynx, w3m (text browsers, their
//   own), headless Firefox, headless Chrome (real browsers, their own User-Agents).
// Any refusal (403, 429, a bot check) moves on to the next agent (Brandon, 2026-11-14: "move on for any
// refusals"). What stays out: posing as a browser from a script, reusing cookies, solving a captcha.
// Certificates aren't checked (Brandon, 2026-11-26): a server that leaves out part of its certificate chain (UNAM's
// journal site) failed every agent, and a session then dropped the source with the answers resting on it. The
// requests carry no cookies or logins, so nothing private goes over an unchecked connection. lynx has no switch for it.
// A good copy is a 2xx PDF with text, or a page with at least 300 words of text that isn't a bot check or a
// JavaScript shell. The index.json entry records which agent got it.
// When no agent gets a good copy (a refusal, a 404, a dead page), the latest good Wayback Machine capture is
// saved instead (copies elsewhere are fine to cite, Brandon 2026-11-12); its index.json entry has agent "wayback"
// and the capture's address in `archived`. --no-wayback skips this.
// Wikipedia/Wikidata, YouTube, Gutenberg and marxists.org are refused here: they have their own cached tools (marxists.org
// pages go into the local corpus).
const HELP = `- \`node scripts/get.js <id> <url>\` saves a page or document into the subject's source library
  (\`scratchpad/sources/<id>/\`, plain text and original), trying each download agent in turn, and a Wayback Machine
  capture when none gets a good copy (\`--no-wayback\` skips that). \`--short-ok\` accepts a page under 300 words,
  \`--refresh\` fetches again, \`--agents=curl,wget\` tries only those, \`--grep "<keyword>" [--context N]\` also prints the
  passages with the keyword. An archive.org search
  (\`https://archive.org/advancedsearch.php?q=title:(...)\`) prints the items found, each with its page, and saves nothing.\n`;
"use strict";
const fs = require("fs");
const os = require("os");
const path = require("path");
const zlib = require("zlib");
const { execFileSync, spawn, spawnSync } = require("child_process");
const { USER_AGENT } = require("./fetch");

// upload.wikimedia.org holds Commons files (scanned books, PDFs), primary documents wiki.js doesn't read: get.js
// saves them (john-c-fremont, 2026-12-08: an 1856 campaign biography scan refused).
const OWN_TOOL = [
  [/^(?!upload\.)(?:.*\.)?(wikipedia|wikidata|wikimedia)\.org$/i, 'node scripts/wiki.js "<title or URL>"'],
  [/(^|\.)(youtube\.com|youtu\.be)$/i, 'node scripts/yt.js "<video URL or id>"'],
  [/(^|\.)gutenberg\.org$/i, 'node scripts/gutenberg.js --search "<author or title>"'],
  [/(^|\.)marxists\.org$/i, 'node ~/.cache/political-ideology-atlas/corpora/tools/marxists.js --fetch "<URL>" [keyword] (the local corpus)'],
];
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const has = (cmd) => spawnSync("sh", ["-c", `command -v ${cmd}`]).status === 0;

function toText(html) {
  const t = html.replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, " ").replace(/<\/(p|li|h[1-6]|tr|div|br)\s*>/gi, "\n").replace(/<[^>]+>/g, " ");
  return require("./lib").decodeEntities(t).replace(/\u00a0/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n\n").trim();
}
const words = (t) => t.split(/\s+/).filter(Boolean).length;
// A page's text in its own encoding: one in Latin-1 or windows-1251 read as UTF-8 lost every accented or Cyrillic letter,
// and right quotes failed (artiguism, 2026-12-30). A few bad bytes in a page otherwise in UTF-8 leave it as UTF-8.
function decode(body) {
  // UTF-16, by its byte order mark (bengali-nationalism, 2026-12-30: Bangladesh's laws were saved as NUL-spaced text).
  if (body[0] === 0xFF && body[1] === 0xFE) return new TextDecoder("utf-16le").decode(body);
  if (body[0] === 0xFE && body[1] === 0xFF) return new TextDecoder("utf-16be").decode(body);
  const utf8 = body.toString("utf8"), bad = (utf8.match(/\uFFFD/g) || []).length;
  if (!bad || (utf8.match(/[^\x00-\x7F\uFFFD]/g) || []).length >= bad) return utf8;
  const named = (/<meta[^>]*charset\s*=\s*["']?\s*([\w-]+)/i.exec(utf8.slice(0, 8000)) || [])[1];
  try { if (named && !/^utf-?8$/i.test(named)) return new TextDecoder(named).decode(body); } catch {}
  return new TextDecoder("windows-1252").decode(body);
}

// Challenge and block pages: a copy that is one of these is not the document.
const BOT_CHECK = /captcha|cf-challenge|challenge-platform|just a moment\.\.\.|attention required! \| cloudflare|checking your browser|checking the security of your connection|are you a (robot|human)|verify you are (a )?human|verify that you(['’]| a)re not a robot|datadome|px-captcha|incapsula incident|request unsuccessful|access denied|enable javascript and cookies to continue|<title>\s*(403|forbidden|429|too many requests)/i;

// The text of a scanned PDF, by OCR (kristi-noem, andy-beshear, sarah-palin, 2026-12: signed veto letters and orders were
// saved as empty copies, so no quote from them could be checked). Tesseract has English only here: other Latin-script
// languages come out readable without their accents, which the quote check ignores; other scripts don't, and stay empty.
const OCR_PAGES = 60;
function ocr(file) {
  const dir = fs.mkdtempSync(path.join(require("os").tmpdir(), "ocr-"));
  try {
    execFileSync("pdftoppm", ["-r", "200", "-gray", "-l", String(OCR_PAGES), file, path.join(dir, "p")], { stdio: "ignore", timeout: 60000 });
    const pages = fs.readdirSync(dir).filter((f) => /\.pgm$/.test(f)).sort();
    if (!pages.length) return { text: "" };
    execFileSync("xargs", ["-P", "6", "-I", "{}", "tesseract", "{}", "{}", "-l", "eng"], { input: pages.map((f) => path.join(dir, f)).join("\n"), stdio: ["pipe", "ignore", "ignore"], env: { ...process.env, OMP_THREAD_LIMIT: "1" }, timeout: 90000 });
    const text = pages.map((f) => { try { return fs.readFileSync(path.join(dir, `${f}.txt`), "utf8"); } catch { return ""; } }).join("\n\f");
    // Another script read as English is noise: few of its words are ordinary ones.
    const w = text.match(/\p{L}+/gu) || [], long = w.filter((x) => /^\p{Lu}?\p{Ll}{3,}$/u.test(x));
    return long.length < w.length * 0.35 ? { text: "" } : { text, cut: pages.length === OCR_PAGES };
  } catch { return { text: "" }; } finally { fs.rmSync(dir, { recursive: true, force: true }); }
}

// Judge a downloaded file. Returns { ok, why, kind, text }.
function judge(file, { shortOk, status } = {}) {
  if (status && (status < 200 || status >= 300)) return { ok: false, why: `HTTP ${status}` };
  if (!fs.existsSync(file) || fs.statSync(file).size === 0) return { ok: false, why: "empty" };
  // A PDF may have junk before its header (a form boundary, a byte-order mark: al-islam.org, main.sci.gov.in, 2026-12-17:
  // saved as text, its raw bytes); it is cut off, as pdftotext wants the header near the start.
  const body = fs.readFileSync(file), at = body.subarray(0, 4096).indexOf("%PDF-");
  if (at > 0 && !/<html|<!doctype html/i.test(body.subarray(0, at).toString("latin1"))) fs.writeFileSync(file, body.subarray(at));
  if (at === 0 || (at > 0 && fs.readFileSync(file).subarray(0, 5).toString("latin1") === "%PDF-")) {
    const txt = file + ".txt";
    // Reading order, not -layout: -layout interleaved a two-column page line by line, so right quotes failed
    // (african-socialism, sexism, 2026-12-02).
    try { execFileSync("pdftotext", [file, txt], { stdio: "ignore" }); } catch { return { ok: false, why: "unreadable PDF" }; }
    const text = fs.readFileSync(txt, "utf8"); fs.rmSync(txt);
    if (words(text) >= 50) return { ok: true, kind: "pdf", text, why: "" };
    const read = ocr(file);
    return words(read.text) >= 50 ? { ok: true, kind: "pdf", text: read.text, why: `a scan, read by OCR${read.cut ? ` (its first ${OCR_PAGES} pages)` : ""}: check odd words against the page` } : { ok: true, kind: "pdf", text, why: "a scan (no text layer)" };
  }
  // An epub is a zip of XHTML chapters: their text in the book's reading order (christian-feminism, 2026-12-18: an NYU
  // Press epub was saved as its raw zip, and nothing in it could be searched).
  if (body.subarray(0, 4).toString("latin1") === "PK\x03\x04") {
    const names = run("unzip", ["-Z1", file]).out.split("\n").map((l) => l.trim()).filter(Boolean);
    if (!names.includes("mimetype") && !names.some((n) => /\.opf$/i.test(n))) return { ok: false, why: "a zip archive, not a document" };
    const opfName = names.find((n) => /\.opf$/i.test(n)), opf = opfName ? run("unzip", ["-p", file, opfName]).out : "";
    const base = opfName ? path.posix.dirname(opfName) : ".";
    const items = new Map([...opf.matchAll(/<item\b[^>]*>/gi)].map((m) => [(/\bid="([^"]+)"/.exec(m[0]) || [])[1], (/\bhref="([^"]+)"/.exec(m[0]) || [])[1]]));
    const spine = [...opf.matchAll(/<itemref\b[^>]*\bidref="([^"]+)"/gi)].map((m) => items.get(m[1])).filter(Boolean)
      .map((h) => path.posix.normalize(base === "." ? decodeURIComponent(h) : `${base}/${decodeURIComponent(h)}`));
    const order = spine.length ? spine.filter((n) => names.includes(n)) : names.filter((n) => /\.x?html?$/i.test(n)).sort();
    const text = order.map((n) => toText(run("unzip", ["-p", file, n]).out)).join("\n\n").trim();
    return words(text) < 50 ? { ok: false, why: "an epub with no readable text (DRM or images)" } : { ok: true, kind: "epub", text };
  }
  // Other binary bytes (a zip, an image, a Word file) aren't a text to save.
  if (body.subarray(0, 4096).includes(0)) return { ok: false, why: "a binary file, not text or a PDF" };
  const raw = decode(body);
  const isHtml = /<html|<body|<!doctype html/i.test(raw.slice(0, 4000));
  const text = isHtml ? toText(raw) : raw.trim();
  const n = words(text);
  if (BOT_CHECK.test(raw.slice(0, 20000)) && n < 1500) return { ok: false, why: "bot check or block page" };
  // Factba.se's page when its transcript doesn't load: menus only. Refused, so a refresh keeps the copy with the
  // transcript (karoline-leavitt, 2026-12: three good copies overwritten).
  if (/No transcript segments available/i.test(raw) && n < 1500) return { ok: false, why: "a transcript page without its transcript" };
  // Under 20 words is no text at all, --short-ok or not (taiwan-independence-movement, 2026-11-30: is.muni.cz's
  // JavaScript challenge page was saved as an empty copy).
  if (n < 20) return { ok: false, why: `only ${n} words (a JavaScript challenge or empty page)` };
  if (n < 300 && !shortOk) return { ok: false, why: `only ${n} words (a landing page or JavaScript shell; --short-ok if it really is that short)` };
  return { ok: true, kind: isHtml ? "html" : "text", text };
}

function run(cmd, args, timeoutMs = 90000) {
  const r = spawnSync(cmd, args, { encoding: "utf8", timeout: timeoutMs, maxBuffer: 1 << 28 });
  return { code: r.status, out: r.stdout || "", err: (r.stderr || "") + (r.error ? String(r.error.message) : "") };
}

// Each agent writes the response body to `out` and returns { status? } (status where the agent can tell it).
const AGENTS = [
  { name: "curl", cmd: "curl", get(url, out) {
    const r = run("curl", ["-sSLk", "--compressed", "--max-time", "60", "-A", USER_AGENT, "-o", out, "-w", "%{http_code}", url]);
    return { status: Number(r.out.trim()) || 0, err: r.err };
  } },
  { name: "wget", cmd: "wget", get(url, out) {
    const r = run("wget", ["--server-response", "--no-check-certificate", "--timeout=60", "--tries=1", "-O", out, url]);
    const codes = [...r.err.matchAll(/HTTP\/[\d.]+ (\d{3})/g)];
    return { status: codes.length ? Number(codes.at(-1)[1]) : 0, err: r.code ? r.err.split("\n").slice(-3).join(" ") : "" };
  } },
  { name: "wget2", cmd: "wget2", get(url, out) {
    const r = run("wget2", ["--server-response", "--no-hpkp", "--check-certificate=off", "--timeout=60", "--tries=1", "-O", out, url]);
    const codes = [...(r.err + r.out).matchAll(/(?:HTTP\/[\d.]+ |:status: )(\d{3})/g)];
    // Its certificate warnings (certificates go unchecked) are no reason for a failure: the report leaves them out
    // (--no-hpkp: its pin file, once malformed, hid the reason behind a "could not parse pin line", 2026-12-30.)
    // (2026-12-04..07: 70 reports said "WARNING: The certificate is NOT trusted" where the server had refused).
    return { status: codes.length ? Number(codes.at(-1)[1]) : r.code === 0 ? 200 : 0, err: r.code ? r.err.split("\n").filter((l) => !/^WARNING: The certificate/.test(l.trim())).slice(-3).join(" ") : "" };
  } },
  { name: "aria2c", cmd: "aria2c", get(url, out) {
    const r = run("aria2c", ["-q", "--check-certificate=false", "--allow-overwrite=true", "--auto-file-renaming=false", "--timeout=60", "--max-tries=1",
      "-d", path.dirname(out), "-o", path.basename(out), url]);
    const m = r.err.match(/status=(\d{3})/) || r.out.match(/status=(\d{3})/);
    return { status: r.code === 0 ? 200 : m ? Number(m[1]) : 0, err: r.code ? (r.err || r.out).split("\n").slice(-3).join(" ") : "" };
  } },
  { name: "lynx", cmd: "lynx", get(url, out) {
    // Plain text of the rendered page; no status line, so judged on content alone.
    const r = run("lynx", ["-dump", "-nolist", "-connect_timeout=60", url]);
    fs.writeFileSync(out, r.out);
    return { err: r.code ? r.err : "" };
  } },
  { name: "w3m", cmd: "w3m", get(url, out) {
    const r = run("w3m", ["-dump", "-o", "accept_cookie=0", "-o", "ssl_verify_server=0", url]);
    fs.writeFileSync(out, r.out);
    return { err: r.code ? r.err : "" };
  } },
  { name: "firefox", cmd: "firefox", get: firefox },
  { name: "chrome", cmd: "google-chrome", alt: "chromium", get(url, out, cmd) {
    const profile = fs.mkdtempSync(path.join(os.tmpdir(), "pit-get-chrome-"));
    try {
      const r = run(cmd, ["--headless=new", "--disable-gpu", "--no-first-run", "--ignore-certificate-errors", `--user-data-dir=${profile}`,
        "--virtual-time-budget=15000", "--dump-dom", url], 120000);
      fs.writeFileSync(out, r.out);
      return { err: r.out ? "" : r.err.split("\n").slice(-3).join(" ") };
    } finally { fs.rmSync(profile, { recursive: true, force: true }); }
  } },
];

// Headless Firefox driven over WebDriver BiDi: a fresh profile each time (no cookies carried over). The profile
// lives under ~/snap/firefox/common because the snap build can't read other folders.
async function firefox(url, out, cmd) {
  const base = fs.existsSync(path.join(os.homedir(), "snap", "firefox")) ? path.join(os.homedir(), "snap", "firefox", "common") : os.tmpdir();
  const profile = fs.mkdtempSync(path.join(base, "pit-get-ff-"));
  const downloads = path.join(profile, "downloads");
  fs.mkdirSync(downloads);
  // Files (PDFs) download to the profile instead of opening in the viewer.
  fs.writeFileSync(path.join(profile, "user.js"), [["pdfjs.disabled", true], ["browser.download.folderList", 2],
    ["browser.download.dir", downloads], ["browser.download.useDownloadDir", true], ["browser.download.always_ask_before_handling_new_types", false],
    ["browser.helperApps.neverAsk.saveToDisk", "application/pdf,application/octet-stream"]]
    .map(([k, v]) => `user_pref(${JSON.stringify(k)}, ${JSON.stringify(v)});`).join("\n") + "\n");
  const ff = spawn(cmd, ["--headless", "--no-remote", "--profile", profile, "--remote-debugging-port", "0"], { stdio: ["ignore", "ignore", "pipe"] });
  let log = ""; ff.stderr.on("data", (d) => (log += d));
  let ws;
  try {
    let m;
    for (let i = 0; i < 120 && !(m = log.match(/WebDriver BiDi listening on (ws:\/\/[\d.:]+)/)); i++) await sleep(250);
    if (!m) return { err: "Firefox didn't start: " + log.split("\n").slice(-2).join(" ") };
    ws = new WebSocket(m[1] + "/session");
    const pending = new Map(); let n = 0;
    ws.onmessage = (e) => { const msg = JSON.parse(e.data); if (pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); } };
    await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
    const send = (method, params = {}) => new Promise((res, rej) => {
      const id = ++n; pending.set(id, (msg) => (msg.type === "success" ? res(msg.result) : rej(new Error(msg.message || msg.error))));
      ws.send(JSON.stringify({ id, method, params }));
    });
    const evalJs = async (expression, ctx) => {
      const r = await send("script.evaluate", { expression, target: { context: ctx }, awaitPromise: true });
      if (r.type === "exception") throw new Error(r.exceptionDetails?.text || "script error");
      return r.result.value;
    };
    await send("session.new", { capabilities: { alwaysMatch: { acceptInsecureCerts: true } } });
    const ctx = (await send("browsingContext.getTree")).contexts[0].context;
    let navErr = null;
    let timer;
    await Promise.race([send("browsingContext.navigate", { context: ctx, url, wait: "complete" }),
      new Promise((_, rej) => { timer = setTimeout(() => rej(new Error("timeout")), 60000); })])
      .catch((e) => { navErr = e; }).finally(() => clearTimeout(timer));
    // A download ends the navigation: wait for the file to finish (no .part left).
    const done = () => fs.readdirSync(downloads).filter((f) => !f.endsWith(".part"));
    for (let i = 0; i < 120; i++) {
      const files = fs.readdirSync(downloads);
      if (done().length && !files.some((f) => f.endsWith(".part"))) break;
      if (!files.length && i >= (navErr ? 20 : 4)) break; // a page, or nothing downloading
      await sleep(500);
    }
    if (done().length) { fs.copyFileSync(path.join(downloads, done()[0]), out); return { status: 200 }; }
    if (navErr) throw navErr;
    await sleep(3000); // let scripts fill the page in
    const status = await evalJs("performance.getEntriesByType('navigation')[0]?.responseStatus || 0", ctx);
    fs.writeFileSync(out, await evalJs("document.documentElement.outerHTML", ctx));
    return { status };
  } catch (e) {
    return { err: String(e.message || e) };
  } finally {
    try { ws?.close(); } catch {}
    ff.kill();
    await sleep(500);
    fs.rmSync(profile, { recursive: true, force: true });
  }
}

// The document's own title for the index: the page's <title>, the PDF's Title, or an archive.org item's title. The
// first line of text was the only one before, and gave OCR noise ("Ss: moscow |" for an archive.org djvu text,
// socialism-in-vietnam, 2026-11-29); it is still the fallback.
function docTitle(url, file, verdict) {
  const ok = (t) => (t = String(t || "").replace(/\s+/g, " ").trim()).length > 5 && !/^(untitled|microsoft word|document)\b/i.test(t) ? t : "";
  try {
    const item = /^https?:\/\/archive\.org\/(?:download|details|stream)\/([^/?#]+)/.exec(url);
    if (item) { const t = ok(JSON.parse(execFileSync("curl", ["-sL", "--max-time", "20", `https://archive.org/metadata/${item[1]}/metadata/title`], { encoding: "utf8" })).result); if (t) return t; }
    if (verdict.kind === "html") {
      const m = /<title[^>]*>([^<]{6,300})<\/title>/i.exec(decode(fs.readFileSync(file)));
      if (m) return ok(m[1].replace(/&amp;/g, "&").replace(/&#0?39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&#(\d+);/g, (_, n) => String.fromCodePoint(+n)));
    }
    if (verdict.kind === "pdf" && has("pdfinfo")) { const m = /^Title:\s*(.+)$/m.exec(execFileSync("pdfinfo", [file], { encoding: "utf8", timeout: 20000 })); if (m) return ok(m[1]); }
  } catch {}
  return "";
}

// Save a judged copy into the library: the plain text (what agents search) and the original (HTML gzipped; a PDF
// only if it has no text layer), and an index.json entry.
function save(id, url, file, verdict, extra) {
  const dir = path.join(__dirname, "..", "scratchpad", "sources", id);
  fs.mkdirSync(dir, { recursive: true });
  const idxFile = path.join(dir, "index.json");
  const idx = fs.existsSync(idxFile) ? JSON.parse(fs.readFileSync(idxFile, "utf8")) : [];
  const list = Array.isArray(idx) ? idx : (idx.files = idx.files || []);
  let base = (extra.addedBy === "maintainer" ? "m-" : "") + url.replace(/^https?:\/\/(www\.)?/, "").replace(/[^a-z0-9]+/gi, "-").replace(/^-|-$/g, "").slice(0, 70);
  // A name another URL's copy already has gets a hash of this URL (catholic-social-teaching and illiberal-democracy,
  // 2026-11-30: vatican.va encyclicals and miniszterelnok.hu speeches that shared their first 70 characters
  // overwrote each other).
  const taken = (b) => list.some((x) => x && x.url !== url && (x.file === b + ".txt" || x.original === b + ".html.gz" || x.original === b + ".pdf"));
  if (taken(base)) base += "-" + require("crypto").createHash("sha1").update(url).digest("hex").slice(0, 8);
  const txt = base + ".txt";
  fs.writeFileSync(path.join(dir, txt), verdict.text.trim() + "\n");
  let original = null;
  if (verdict.kind === "pdf" && words(verdict.text) < 50) fs.copyFileSync(file, path.join(dir, (original = base + ".pdf")));
  if (verdict.kind === "html") fs.writeFileSync(path.join(dir, (original = base + ".html.gz")), zlib.gzipSync(fs.readFileSync(file)));
  const title = (docTitle(url, file, verdict) || verdict.text.split("\n").find((l) => l.trim().length > 10) || url).trim().slice(0, 120);
  const entry = { file: txt, ...(original ? { original } : {}), title, url, downloaded: new Date().toISOString().slice(0, 10), ...extra };
  const i = list.findIndex((x) => x.url === url);
  if (i >= 0) list[i] = entry; else list.push(entry);
  fs.writeFileSync(idxFile, JSON.stringify(idx, null, 1) + "\n");
  return { dir: path.relative(path.join(__dirname, ".."), dir), entry };
}

// The newest Wayback captures of `url` that the archive got with a 200, newest first, as raw-copy addresses
// (id_: the page as captured, without the archive's toolbar).
function waybackCaptures(url, n = 3) {
  const q = `https://web.archive.org/cdx/search/cdx?url=${encodeURIComponent(url)}&filter=statuscode:200&fl=timestamp&limit=-${n}&output=json`;
  const r = run("curl", ["-sS", "--max-time", "60", "-A", USER_AGENT, q]);
  let rows; try { rows = JSON.parse(r.out); } catch { return []; }
  return rows.slice(1).map(([ts]) => ts).reverse().map((ts) => ({ ts, raw: `https://web.archive.org/web/${ts}id_/${url}`, archived: `https://web.archive.org/web/${ts}/${url}` }));
}

async function wayback(url, tmp, shortOk, tried) {
  const caps = waybackCaptures(url);
  if (!caps.length) { tried.push({ agent: "wayback", result: "no capture" }); return null; }
  for (const c of caps) {
    await sleep(2000);
    const out = path.join(tmp, "wayback-" + c.ts + ".download");
    const r = run("curl", ["-sSL", "--compressed", "--max-time", "90", "-A", USER_AGENT, "-o", out, "-w", "%{http_code}", c.raw], 120000);
    const v = judge(out, { shortOk, status: Number(r.out.trim()) || 0 });
    tried.push({ agent: `wayback ${c.ts.slice(0, 8)}`, result: v.ok ? "ok" : v.why });
    if (v.ok) return { out, v, c };
  }
  return null;
}

// core.ac.uk refuses every download agent (403 or a bot check: basque-nationalism and a dozen audits before it). Its
// API gives the same paper's full text to the maintainer's key (Brandon, 2026-11-30: a Personal key, about 1,000
// tokens a day, one per paper), kept in ~/.config/political-ideology-atlas/core.key and never published. One request
// per paper; any failure goes on to the agents as before.
const CORE_KEY = path.join(os.homedir(), ".config", "political-ideology-atlas", "core.key");
const coreId = (url) => {
  const u = new URL(url);
  if (!/(^|\.)core\.ac\.uk$/i.test(u.hostname)) return null;
  const m = u.pathname.match(/^\/(?:download(?:\/pdf)?|outputs|display|reader|works)\/(\d+)(?:\.pdf)?\/?$/i);
  return m ? m[1] : null;
};
async function coreApi(url, tmp, shortOk, tried) {
  const id = coreId(url);
  if (!id || !fs.existsSync(CORE_KEY)) return null;
  try {
    const r = await fetch(`https://api.core.ac.uk/v3/outputs/${id}`, { headers: { Authorization: `Bearer ${fs.readFileSync(CORE_KEY, "utf8").trim()}`, "User-Agent": USER_AGENT }, signal: AbortSignal.timeout(90000) });
    if (!r.ok) { tried.push({ agent: "core-api", result: `HTTP ${r.status}` }); return null; }
    const j = await r.json();
    const out = path.join(tmp, "core-api.download");
    fs.writeFileSync(out, String(j.fullText || ""));
    const v = judge(out, { shortOk });
    tried.push({ agent: "core-api", result: v.ok ? "ok" : v.why === "empty" ? "no full text" : v.why });
    return v.ok ? { out, v, title: j.title } : null;
  } catch (e) { tried.push({ agent: "core-api", result: String(e.message || e).slice(0, 160) }); return null; }
}

// An entry whose file is missing (null, or a name with no file behind it) is no saved copy: the page is fetched again
// and the entry replaced (maxim-gorky, eamon-de-valera, 2026-12-11: "already in the library: .../null" and a path
// error; haile-selassie, 2026-12-10: a file name "cs17,21,... .html/.txt" that never existed).
function existing(id, url) {
  const dir = path.join(__dirname, "..", "scratchpad", "sources", id);
  const idxFile = path.join(dir, "index.json");
  if (!fs.existsSync(idxFile)) return null;
  const idx = JSON.parse(fs.readFileSync(idxFile, "utf8"));
  const e = (Array.isArray(idx) ? idx : idx.files || []).find((x) => x && x.url === url);
  return e && typeof e.file === "string" && fs.existsSync(path.join(dir, e.file)) ? e : null;
}

// A Congressional Record granule on govinfo.gov (its app/details page or its content/pkg html) is saved from the
// local Congress corpus when that holds it, else from the content/pkg html: the app/details page is only its title and
// citation (marjorie-taylor-greene, cory-booker, tammy-baldwin, 2026-12-09..11: saved copies without the speech).
const CORPUS_CREC = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora", "congress", "govinfo");
function crecGranule(url) {
  if (!/^https?:\/\/(www\.)?govinfo\.gov\//i.test(url)) return null;
  const m = /\b(CREC-(\d{4})-\d\d-\d\d)\b/.exec(url);
  if (!m) return null;
  const g = /\b(CREC-\d{4}-\d\d-\d\d-pt\d+-[A-Za-z]+\d+(?:-\d+)?)\b/.exec(url);
  const day = m[1], gran = g ? g[1] : null;
  return { day, gran, year: m[2], details: /\/app\/details\//i.test(url), file: gran ? path.join(CORPUS_CREC, m[2], day, gran + ".htm") : null };
}

// Other govinfo.gov app/details pages (hearings, bills, laws) hold only the document's title and dates too: a hearing is
// saved from the local hearings corpus when that holds it, else the document's own text page is fetched (cesar-chavez,
// 2026-12-30: his hearing's copy was the landing page).
function govinfoText(url) {
  const m = /^https?:\/\/(?:www\.)?govinfo\.gov\/app\/details\/((?:CHRG-(\d+)|BILLS-|PLAW-)[\w-]+)/i.exec(url);
  if (!m) return null;
  const file = m[2] ? path.join(path.dirname(path.dirname(CORPUS_CREC)), "hearings", m[2], m[1], `${m[1]}.txt`) : null;
  return { url: `https://www.govinfo.gov/content/pkg/${m[1]}/html/${m[1]}.htm`, file: file && fs.existsSync(file) ? file : null };
}

// A tweet's twitter.com/x.com URL is saved from the local congresstweets corpus when that holds it (its status id
// gives the year), and the dataset's GitHub page is refused: it holds no tweet (don-bacon, 2026-12-11: two sources
// cited github.com/alexlitel/congresstweets and their saved copies had no tweet text).
const CORPUS_TWEETS = path.join(os.homedir(), ".cache", "political-ideology-atlas", "corpora", "congresstweets");
function corpusTweet(url) {
  const m = /^https?:\/\/(?:www\.|mobile\.)?(?:twitter|x)\.com\/[^/]+\/status(?:es)?\/(\d{15,20})/i.exec(url);
  if (!m) return null;
  const year = new Date(Number(BigInt(m[1]) >> 22n) + 1288834974657).getUTCFullYear();
  const file = path.join(CORPUS_TWEETS, `tweets-${year}.jsonl.gz`);
  if (!fs.existsSync(file)) return null;
  const r = require("child_process").spawnSync("sh", ["-c", `zcat "$1" | grep -m1 -F -- "$2"`, "sh", file, `/${m[1]}"`], { encoding: "utf8", maxBuffer: 1 << 24 });
  const line = (r.stdout || "").split("\n")[0];
  if (!line) return null;
  try { const t = JSON.parse(line); return `${t.speaker}, ${t.date} (${t.title})\n${t.url}\n\n${t.text}\n`; } catch { return null; }
}

async function get(id, url, { shortOk = false, refresh = false, addedBy, only = null, noWayback = false } = {}) {
  const host = new URL(url).hostname;
  const own = OWN_TOOL.find(([re]) => re.test(host));
  if (own) throw new Error(`${host} has its own cached tool: ${own[1]}`);
  if (!refresh) { const e = existing(id, url); if (e) return { cached: true, entry: e, dir: `scratchpad/sources/${id}`, tried: [] }; }
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pit-get-"));
  const tried = [];
  let fetchUrl = url; // what the agents fetch; the copy is filed under `url`
  // The University of North Texas web archive answers with a JavaScript frame around the page; its raw form, the time
  // followed by "id_", is the page itself (elaine-chao, 2026-12-30: nine fetches "only 0 words").
  const unt = /^(https?:\/\/webarchive\.library\.unt\.edu\/[^/]+\/\d{4,14})(\/https?:.*)$/i.exec(url);
  if (unt) fetchUrl = `${unt[1]}id_${unt[2]}`;
  try {
    if (/^https?:\/\/(www\.)?github\.com\/alexlitel\/congresstweets\/?$/i.test(url)) throw new Error(`${url} is the dataset's page, not a tweet: cite each tweet by its twitter.com URL, as the congresstweets corpus tool prints it, and fetch_page that URL`);
    const tweet = corpusTweet(url);
    if (tweet) {
      const out = path.join(tmp, "corpus.download");
      fs.writeFileSync(out, tweet);
      tried.push({ agent: "congresstweets-corpus", result: "ok" });
      return { ...save(id, url, out, { ok: true, kind: "text", text: tweet }, { agent: "congresstweets-corpus", ...(addedBy ? { addedBy } : {}) }), tried, note: "" };
    }
    const crec = crecGranule(url);
    if (crec && crec.details && !crec.gran) throw new Error(`${url} is a day's Congressional Record, not a speech: the local corpus has the speeches, searched by member: node ~/.cache/political-ideology-atlas/corpora/tools/crec.js "<member>" [keyword ...]`);
    if (crec && crec.file && fs.existsSync(crec.file)) {
      const out = path.join(tmp, "corpus.download");
      fs.copyFileSync(crec.file, out);
      const v = { ok: true, kind: "html", text: toText(fs.readFileSync(out, "utf8")) };
      tried.push({ agent: "congress-corpus", result: "ok" });
      return { ...save(id, url, out, v, { agent: "congress-corpus", ...(addedBy ? { addedBy } : {}) }), tried, note: "" };
    }
    if (crec && crec.details) { fetchUrl = `https://www.govinfo.gov/content/pkg/${crec.day}/html/${crec.gran}.htm`; shortOk = true; }
    const gov = govinfoText(url);
    if (gov && gov.file) {
      const out = path.join(tmp, "corpus.download");
      fs.copyFileSync(gov.file, out);
      tried.push({ agent: "hearings-corpus", result: "ok" });
      return { ...save(id, url, out, { ok: true, kind: "text", text: fs.readFileSync(out, "utf8") }, { agent: "hearings-corpus", ...(addedBy ? { addedBy } : {}) }), tried, note: "" };
    }
    if (gov) { fetchUrl = gov.url; shortOk = true; }
    if (!only) {
      const c = await coreApi(fetchUrl, tmp, shortOk, tried);
      if (c) return { ...save(id, url, c.out, c.v, { agent: "core-api", ...(addedBy ? { addedBy } : {}) }), tried, note: c.v.why };
    }
    for (const a of AGENTS.filter((x) => !only || only.includes(x.name))) {
      const cmd = has(a.cmd) ? a.cmd : a.alt && has(a.alt) ? a.alt : null;
      if (!cmd) continue;
      if (tried.length) await sleep(2000);
      const out = path.join(tmp, a.name + ".download");
      let r;
      try { r = await a.get(fetchUrl, out, cmd); } catch (e) { r = { err: String(e.message || e) }; }
      const v = r.err && !fs.existsSync(out) ? { ok: false, why: r.err.trim().slice(0, 160) || "failed" } : judge(out, { shortOk, status: r.status });
      tried.push({ agent: a.name, result: v.ok ? "ok" : v.why });
      if (r.status === 404 || r.status === 410) break; // not there: no other agent will find it
      if (v.ok) return { ...save(id, url, out, v, { agent: a.name, ...(addedBy ? { addedBy } : {}) }), tried, note: v.why };
    }
    if (!noWayback && !/^web\.archive\.org$/i.test(host)) {
      const w = await wayback(fetchUrl, tmp, shortOk, tried);
      if (w) return { ...save(id, url, w.out, w.v, { agent: "wayback", archived: w.c.archived, ...(addedBy ? { addedBy } : {}) }), tried, note: w.v.why };
    }
    return { tried };
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }
}

module.exports = { get, judge, save, toText, decode };

if (require.main === module) {
  require("./lib").cli(HELP, ["--no-wayback", "--short-ok", "--refresh", "--agents=", "--grep", "--context"]);
  const args = process.argv.slice(2);
  const [id, rawUrl] = args.filter((a, i) => !a.startsWith("--") && !["--grep", "--context"].includes(args[i - 1]));
  // A space in a URL is sent as %20 (culture-jamming, 2026-12-06: a PDF under "SJO Readings" was refused by curl as
  // malformed).
  const url = rawUrl && /^https?:\/\/\S*\s/.test(rawUrl.trim()) ? rawUrl.trim().replace(/\s/g, "%20") : rawUrl;
  if (url && !/^https?:\/\//.test(url) && /^(file:|\/|~)/.test(url)) {
    console.error(`${url} is a local file, not a web page: open it as a file, or search it with passages.js.`);
    process.exit(1);
  }
  if (!id || !/^[a-z0-9-]+$/.test(id) || !/^https?:\/\//.test(url || "")) {
    console.error("usage: node scripts/get.js <audit id> <url> [--short-ok] [--refresh] [--agents=curl,wget,...]");
    process.exit(1);
  }
  // An archive.org search (advancedsearch.php) isn't a page to save: its matches are printed, with each item's page to
  // fetch (dominion-theology, 2026-12-01: six searches judged landing pages for their short JSON).
  if (/^https?:\/\/(www\.)?archive\.org\/advancedsearch\.php/i.test(url)) {
    const u = new URL(url);
    u.searchParams.set("output", "json");
    if (![...u.searchParams.keys()].some((k) => k.startsWith("fl"))) for (const f of ["identifier", "title", "creator", "year"]) u.searchParams.append("fl[]", f);
    const r = spawnSync("curl", ["-sL", "--max-time", "30", u.toString()], { encoding: "utf8" });
    let docs; try { docs = JSON.parse(r.stdout).response.docs; } catch { console.error(`archive.org search failed: ${(r.stdout || r.stderr || "no reply").slice(0, 200)}`); process.exit(1); }
    const one = (v) => Array.isArray(v) ? v.join("; ") : v || "";
    console.log(docs.length ? docs.map((d) => `https://archive.org/details/${d.identifier}  ${one(d.title).slice(0, 150)}${d.creator ? ` (${one(d.creator)}${d.year ? `, ${d.year}` : ""})` : ""}`).join("\n") + "\n(search results, nothing saved: fetch an item's page to save it)" : "archive.org search: no matches");
    process.exit(0);
  }
  const only = (args.find((a) => a.startsWith("--agents=")) || "").slice(9).split(",").filter(Boolean);
  get(id, url, { shortOk: args.includes("--short-ok"), refresh: args.includes("--refresh"), only: only.length ? only : null, noWayback: args.includes("--no-wayback") }).then((r) => {
    for (const t of r.tried) console.error(`  ${t.agent}: ${t.result}`);
    if (r.cached) console.log(`already in the library: ${r.dir}/${r.entry.file}`);
    else if (r.entry?.archived) console.log(`saved from the Wayback Machine (the original refused or is gone): ${r.dir}/${r.entry.file}; cite it as a Wayback copy, ${r.entry.archived}${r.note ? `; ${r.note}` : ""}`);
    else if (r.entry) console.log(`saved by ${r.entry.agent}: ${r.dir}/${r.entry.file} (${words(fs.readFileSync(path.join(__dirname, "..", r.dir, r.entry.file), "utf8"))} words)${r.note ? `; ${r.note}, original ${r.entry.original}` : ""}`);
    if (r.entry && args.includes("--grep")) {
      // The text copy, not the saved .html.gz (youth-rights, 2026-12-04: a page already in the library was searched as
      // gzip bytes and printed 0 passages).
      const f = path.join(__dirname, "..", r.dir, r.entry.file), txt = f.replace(/\.html?\.gz$/i, ".txt");
      const t = fs.existsSync(txt) ? fs.readFileSync(txt, "utf8") : f.endsWith(".gz") ? decode(require("zlib").gunzipSync(fs.readFileSync(f))) : fs.readFileSync(f, "utf8"), opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined; };
      const kw = opt("--grep"), ctx = +(opt("--context") || 300);
      if (kw) {
        const fold = (x) => x.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase(), ft = fold(t);
        // "a|b" finds either, as passages does (youth-rights, 2026-12-04: an alternation was searched as one literal
        // string and printed 0 passages); a keyword that is no valid regex is searched as it is.
        const kr = kw.normalize("NFD").replace(/[\u0300-\u036f]/g, ""); // not lowercased: \S stays \S
        let re; try { re = new RegExp(kr, "gi"); } catch { re = new RegExp(kr.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"), "gi"); }
        let m, n = 0;
        while ((m = re.exec(ft)) && n < 40) { if (!m[0]) { re.lastIndex++; continue; } const i = m.index; console.log(`  ...${t.slice(Math.max(0, i - ctx), i + m[0].length + ctx).replace(/\s+/g, " ")}...`); n++; }
        console.log(`${n} passage(s) with "${kw}"${n >= 40 ? " (first 40)" : ""}`);
      }
    }
    if (!r.entry) {
      // A Congressional Record or hearing page on govinfo.gov is in the local Congress corpus, with its speakers: a
      // one-minute speech is short enough to be judged a landing page, and the page may be someone else's (ritchie-torres,
      // 2026-12-09: three guessed H2034 granules, Kevin Hern's and others', refused as 251-word pages).
      const g = url.match(/govinfo\.gov\/.*\b((CREC|CHRG)-[\w-]+?)(?:\.htm|\.pdf|\/|$)/i);
      if (g) {
        const idx = path.join(os.homedir(), ".cache/political-ideology-atlas/corpora/congress/govinfo-index.jsonl");
        const hit = fs.existsSync(idx) ? spawnSync("grep", ["-F", `"id":"${g[1]}"`, idx], { encoding: "utf8" }).stdout.split("\n").filter(Boolean)[0] : "";
        let who = ""; try { const j = JSON.parse(hit); who = ` This page is "${j.title}", by ${(j.speakers || []).join(", ") || "no named speaker"}.`; } catch {}
        console.error(`The Congressional Record and hearings are in the local corpus, searched by member:${who} node ~/.cache/political-ideology-atlas/corpora/tools/crec.js "<member>" [keyword ...] (add --source hearings for hearings). If it is the page you need and really is short, fetch it again with --short-ok.`);
        process.exit(1);
      }
      console.error("No agent got a good copy and the Wayback Machine has none. Try another copy of the same text (archive.org, a mirror); otherwise name the page in your report (backlog/blocked-sources.md).");
      process.exit(1);
    }
  }).catch((e) => { console.error(String(e.message || e)); process.exit(1); });
}
