// YouTube captions and search for agents, cached and paced (Brandon, 2026-11-06). YouTube answers bursts with
// 429s and captchas, so every network call goes through here: captions and search results are cached on disk
// (~/.cache/political-ideology-atlas/youtube/), calls are at least 20 s apart across all processes, and after a
// 429 or a captcha nothing is sent for an hour, doubled for each refusal in a row (up to a day). A project hook blocks
// direct yt-dlp and WebFetch to YouTube.
// A video with no English captions is transcribed here with Whisper (scripts/install-whisper.sh; Brandon, 2026-12-18),
// from the Internet Archive's copy (archive.org, item youtube-<id>) if there is one, else from the audio on YouTube.
// While YouTube is blocked, or refuses the video, the archive.org copy is the only way.
//   node scripts/yt.js "<video URL or id>"            the English captions, or a Whisper transcript, as plain text
//   node scripts/yt.js --search "<words>" [N]         up to N (default 15) results: id, title, channel, duration
const HELP = `- \`node scripts/yt.js "<video URL or id>"\` prints a YouTube video's English captions as plain text (speakers aren't
  labelled), cached and paced; a video without captions is transcribed from its audio (Whisper), which takes minutes.
- \`node scripts/yt.js --search "<words>" [N]\` lists up to N (default 15) videos: id, title, channel, length.\n`;
require("./lib").cli(HELP, ["--search"]);
"use strict";
const fs = require("fs");
const path = require("path");
const { execFileSync } = require("child_process");

const DIR = path.join(require("os").homedir(), ".cache", "political-ideology-atlas", "youtube");
const LAST = path.join(DIR, ".last-request"), BLOCKED = path.join(DIR, ".blocked-until");
// Refusals in a row (since the last request that worked) double the pause: 1 h, 2 h, 4 h ... up to a day (Brandon,
// 2026-12-18: refused again after three videos, the morning after a block). Each refusal is logged with yt-dlp's own
// words and the step refused, so a block can be looked into.
const STRIKES = path.join(DIR, ".refusals-in-a-row"), REFUSALS_LOG = path.join(DIR, "refusals.log");
const GAP_MS = 20000, BLOCK_MS = 60 * 60 * 1000, MAX_BLOCK_MS = 24 * BLOCK_MS;
fs.mkdirSync(DIR, { recursive: true });
const step = (name, f) => { try { return f(); } catch (e) { e.step = name; throw e; } };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function politely(run) {
  if (fs.existsSync(BLOCKED) && Date.now() < Number(fs.readFileSync(BLOCKED, "utf8"))) {
    const min = Math.ceil((Number(fs.readFileSync(BLOCKED, "utf8")) - Date.now()) / 60000);
    throw new Error(`YouTube blocked us recently; no requests for another ${min} min. Use other sources meanwhile.`);
  }
  const last = fs.existsSync(LAST) ? Number(fs.readFileSync(LAST, "utf8")) : 0;
  if (Date.now() - last < GAP_MS) await sleep(GAP_MS - (Date.now() - last));
  fs.writeFileSync(LAST, String(Date.now()));
  try { const out = run(); fs.rmSync(STRIKES, { force: true }); return out; }
  catch (e) {
    const msg = String(e.stderr || e.message);
    if (/429|Too Many Requests|captcha|Sign in to confirm/i.test(msg)) {
      const strikes = (Number(fs.existsSync(STRIKES) ? fs.readFileSync(STRIKES, "utf8") : 0) || 0) + 1;
      const ms = Math.min(MAX_BLOCK_MS, BLOCK_MS * 2 ** (strikes - 1)), hours = ms / BLOCK_MS;
      fs.writeFileSync(STRIKES, String(strikes));
      fs.writeFileSync(BLOCKED, String(Date.now() + ms));
      const said = msg.split("\n").filter((l) => /error|warning|429|captcha|sign in/i.test(l)).slice(-3).join(" | ").slice(0, 600);
      fs.appendFileSync(REFUSALS_LOG, `${new Date().toISOString()}\t${(e.step || "request")}\trefusal ${strikes} in a row, ${hours} h pause\t${said}\n`);
      throw new Error(`YouTube refused (rate limit or captcha): stopping YouTube requests for ${hours === 1 ? "an hour" : `${hours} hours`}. Use other sources.`);
    }
    throw new Error(msg.split("\n").filter(Boolean).slice(-2).join(" "));
  }
}

const videoId = (s) => (String(s).match(/(?:v=|youtu\.be\/|shorts\/|embed\/)([\w-]{11})/) || [, /^[\w-]{11}$/.test(s) ? s : null])[1];
const vttToText = (vtt) => {
  const lines = [];
  for (const l of vtt.split("\n")) {
    const t = l.replace(/<[^>]+>/g, "").trim();
    if (!t || /^WEBVTT|^Kind:|^Language:|-->|^\d+$/.test(t)) continue;
    if (lines[lines.length - 1] !== t) lines.push(t);
  }
  return lines.join("\n");
};

// Run for a subject (AUDIT_ID, set by the audit tool server), the captions are saved as the subject's saved copy of the
// video's URL (scratchpad/sources/<id>/index.json, as get.js saves a page), so check_quotes and set_answers find them
// (clavicular-influencer, matt-walsh-political-commentator, michael-knowles-political-commentator, destiny-streamer,
// 2026-12-10/11: "no saved copy" for YouTube sources). The URL as the session gave it is filed too (youtu.be forms).
function saveCopy(vid, urls, text) {
  const subject = process.env.AUDIT_ID;
  if (!subject || !/^[a-z0-9-]+$/.test(subject)) return;
  try {
    const { save } = require("./get");
    const tmp = path.join(DIR, `.save-${process.pid}.txt`);
    fs.writeFileSync(tmp, text);
    const done = new Set();
    for (const u of urls) {
      if (done.has(u)) continue; done.add(u);
      try { // an up-to-date copy is left as it is
        const ix = JSON.parse(fs.readFileSync(path.join(__dirname, "..", "scratchpad", "sources", subject, "index.json"), "utf8"));
        const e = (Array.isArray(ix) ? ix : ix.files || []).find((x) => x && x.url === u && typeof x.file === "string" && x.agent === "youtube");
        if (e && fs.existsSync(path.join(__dirname, "..", "scratchpad", "sources", subject, e.file))) continue;
      } catch {}
      save(subject, u, tmp, { ok: true, kind: "text", text }, { agent: "youtube", title: `YouTube transcript: ${vid}` });
    }
    fs.rmSync(tmp, { force: true });
  } catch (e) { console.error(`(captions not saved as a copy: ${e.message})`); }
}
// Whisper: the media file's audio as text, one segment a line. One transcription at a time on the card (a lock file).
const WHISPER_HOME = process.env.WHISPER_HOME || path.join(require("os").homedir(), ".local", "opt", "whisper.cpp");
function whisper(media, work) {
  const bin = path.join(WHISPER_HOME, "build", "bin", "whisper-cli");
  const model = path.join(WHISPER_HOME, "models", `ggml-${process.env.WHISPER_MODEL || "large-v3-turbo"}.bin`);
  if (!fs.existsSync(bin) || !fs.existsSync(model)) throw new Error("no captions, and Whisper isn't set up here (bash scripts/install-whisper.sh)");
  const wav = path.join(work, "audio.wav");
  execFileSync("ffmpeg", ["-nostdin", "-loglevel", "error", "-y", "-i", media, "-vn", "-ac", "1", "-ar", "16000", "-c:a", "pcm_s16le", wav], { stdio: ["ignore", "ignore", "pipe"] });
  console.error(`(no captions: transcribing ${Math.round(fs.statSync(wav).size / 32000 / 60)} min of audio with Whisper)`);
  const r = require("child_process").spawnSync("flock", [path.join(DIR, ".whisper.lock"), bin, "-m", model, "-f", wav, "-l", "auto", "-nt", "-otxt", "-of", path.join(work, "out")],
    { stdio: ["ignore", "ignore", "pipe"], encoding: "utf8", maxBuffer: 1 << 26 });
  if (r.status !== 0) throw new Error(`Whisper failed: ${String(r.stderr || r.error).trim().split("\n").slice(-2).join(" ")}`);
  const lang = (String(r.stderr).match(/auto-detected language: (\w+)/) || [])[1];
  const text = fs.readFileSync(path.join(work, "out.txt"), "utf8").split("\n").map((l) => l.trim()).filter(Boolean).join("\n");
  return { text, lang };
}
// The archive.org copy of a video, downloaded into work/, or null when the archive has none.
function archiveCopy(id, work) {
  let j;
  try { j = JSON.parse(execFileSync("curl", ["-sS", "--max-time", "60", `https://archive.org/metadata/youtube-${id}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] })); }
  catch { return null; }
  // Most mirrored podcast copies are open to archive.org staff only (49 of 56 checked, 2026-12-18): skipped.
  if ((j.metadata || {})["access-restricted-item"] === "true") return null;
  const f = (j.files || []).filter((x) => /\.(webm|mp4|mkv|m4a|opus|ogg|mp3|flv)$/i.test(x.name) && x.source === "original").sort((a, b) => a.size - b.size)[0];
  if (!f) return null;
  console.error(`(no captions to be had from YouTube: downloading the archive.org copy, ${Math.round(f.size / 1e6)} MB)`);
  const out = path.join(work, f.name.replace(/[^\w.-]/g, "_"));
  execFileSync("curl", ["-sSfL", "--retry", "3", "-o", out, `https://archive.org/download/youtube-${id}/${encodeURIComponent(f.name)}`], { stdio: ["ignore", "ignore", "pipe"] });
  return out;
}
// The Lex Fridman corpus's transcript of a video id, or null.
function lexTranscript(vid) {
  const f = path.join(DIR, "..", "corpora", "lexfridman", "episodes.jsonl.gz");
  if (!fs.existsSync(f)) return null;
  const all = require("zlib").gunzipSync(fs.readFileSync(f)).toString("utf8");
  const i = all.indexOf(`"id": "${vid}"`);
  if (i < 0) return null;
  const line = all.slice(all.lastIndexOf("\n", i) + 1, all.indexOf("\n", i) < 0 ? undefined : all.indexOf("\n", i));
  try { const o = JSON.parse(line); return o.id === vid ? o.segments.map((x) => x[1].trim()).join("\n") : null; } catch { return null; }
}

async function main() {
  const [a, b, c] = process.argv.slice(2);
  if (a === "--search") {
    if (!b) throw new Error("usage: node scripts/yt.js --search \"<words>\" [N]");
    const n = Number(c) || 15, key = path.join(DIR, `search-${require("crypto").createHash("sha1").update(`${b}\n${n}`).digest("hex")}.json`);
    if (!fs.existsSync(key)) {
      const out = await politely(() => execFileSync("yt-dlp", ["--flat-playlist", "-J", `ytsearch${n}:${b}`], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"], maxBuffer: 64 << 20 }));
      fs.writeFileSync(key, out);
    }
    for (const e of JSON.parse(fs.readFileSync(key, "utf8")).entries || [])
      console.log(`${e.id}\t${e.title}\t${e.channel || e.uploader || ""}\t${e.duration ? Math.round(e.duration / 60) + " min" : ""}`);
    return;
  }
  const id = videoId(a || "");
  if (!id) throw new Error("usage: node scripts/yt.js \"<video URL or id>\" | --search \"<words>\" [N]");
  const watch = `https://www.youtube.com/watch?v=${id}`;
  // A Lex Fridman Podcast episode is in the local corpus (Whisper transcript, no speaker labels): read from there, no
  // request to YouTube (destiny-streamer, 2026-12-10: the transcript was reachable only through the lexfridman tool,
  // and YouTube was blocked).
  const lex = lexTranscript(id);
  let t, what = "Captions (automatic captions have no speaker labels):";
  if (lex) { t = lex; what = "Transcript from the local Lex Fridman corpus (Whisper, no speaker labels):"; }
  else {
    const txt = path.join(DIR, `${id}.txt`), srcFile = path.join(DIR, `${id}.source`);
    // An empty file marks a video with no English captions; it is transcribed now that Whisper is here.
    if (!fs.existsSync(txt) || !fs.statSync(txt).size) {
      // Several English tracks are asked for, and a refusal of a later one used to discard the one already saved
      // (27 videos by 2026-12-17): a saved track is used, with no new request.
      const saved = () => fs.readdirSync(DIR).filter((f) => f.startsWith(id + ".") && f.endsWith(".vtt")).sort((x, y) => /en-orig/.test(y) - /en-orig/.test(x))[0];
      const work = fs.mkdtempSync(path.join(DIR, ".work-")), info = path.join(work, "info.json");
      try {
        let youtubeErr = null, noCaptions = false;
        if (!saved()) {
          // One track is downloaded, the one used (Brandon, 2026-12-18: asking for every English track cost two or three
          // subtitle requests a video, and YouTube's refusals came at that volume): the video's info first, then that
          // track alone from the saved info, so the page isn't requested again.
          try {
            await politely(() => {
              fs.writeFileSync(info, step("video info", () => execFileSync("yt-dlp", ["-J", "--skip-download", "--ignore-no-formats-error", watch], { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 })));
              const j = JSON.parse(fs.readFileSync(info, "utf8"));
              const lang = ["en-orig", "en", "en-US", "en-GB"].find((l) => (j.subtitles || {})[l] || (j.automatic_captions || {})[l]);
              if (lang) step(`caption track ${lang}`, () => execFileSync("yt-dlp", ["--load-info-json", info, "--skip-download", "--ignore-no-formats-error", "--write-subs", "--write-auto-subs", "--sub-langs", lang,
                "--sub-format", "vtt", "-o", path.join(DIR, `${id}.%(ext)s`)], { stdio: ["ignore", "pipe", "pipe"] }));
              else noCaptions = true;
            });
          } catch (e) { youtubeErr = e; }
        }
        const vtt = saved();
        if (vtt) {
          fs.writeFileSync(txt, vttToText(fs.readFileSync(path.join(DIR, vtt), "utf8")));
          fs.writeFileSync(srcFile, "captions");
        } else {
          // No captions: Whisper, from the archive.org copy, else (YouTube answered, the video has no captions) its audio.
          let media = archiveCopy(id, work), from = "the archive.org copy";
          if (!media && !youtubeErr && noCaptions) {
            await politely(() => step("audio", () => execFileSync("yt-dlp", ["--load-info-json", info, "-q", "--no-progress", "-f", "bestaudio/best", "-o", path.join(work, "yt-audio.%(ext)s")],
              { stdio: ["ignore", "pipe", "pipe"], maxBuffer: 1 << 26 })));
            media = path.join(work, fs.readdirSync(work).find((f) => f.startsWith("yt-audio.")));
            from = "its audio on YouTube";
          }
          if (!media) throw youtubeErr || new Error(`no captions for ${id}, and no copy at archive.org`);
          const { text, lang } = whisper(media, work);
          if (!text) throw new Error(`Whisper found no speech in ${id}`);
          fs.writeFileSync(txt, text);
          fs.writeFileSync(srcFile, `whisper\t${from}\t${lang || ""}`);
        }
      } finally { fs.rmSync(work, { recursive: true, force: true }); }
    }
    t = fs.readFileSync(txt, "utf8");
    const [kind, from, lang] = (fs.existsSync(srcFile) ? fs.readFileSync(srcFile, "utf8") : "captions").split("\t");
    if (kind === "whisper") what = `Transcript made here with Whisper from ${from}${lang && lang !== "en" ? ` (language: ${lang})` : ""} (no speaker labels; names may be misheard):`;
  }
  saveCopy(id, [watch, ...(/^https?:/.test(a) ? [a] : [])], t);
  console.log(`URL: ${watch}\n${what}\n\n${t}`);
}
main().catch((e) => { console.error(e.message); process.exit(1); });
