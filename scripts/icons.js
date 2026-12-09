// Ideology icons: img/icons/<symbol>.svg, one symbol per ideology in audits/ideology-icons.json (several
// ideologies can share one; each draws it in its own color). The share card draws them, and scripts/build.js
// ships them in data.js.
//
// An icon file holds only <path fill="currentColor" fill-rule="evenodd" d="..."/> elements: one colour, no
// strokes, text or transforms. Each path is filled on its own, so shapes that overlap go in separate paths and
// subpaths inside one path are holes. Bold enough to read at 40 px. No hate symbols: the Nazi and
// white-supremacist family uses the plain eagle, fascist movements the fasces.
//
//   node scripts/icons.js    checks every icon and sets its viewBox to the square around what it draws
//                            (centred), which is the box the card fits it into. Run it after adding or
//                            changing an icon; it needs google-chrome (or chromium) to measure the shapes.
const fs = require("fs"), os = require("os"), path = require("path"), { execFileSync } = require("child_process");
const ROOT = path.join(__dirname, "..");
const DIR = path.join(ROOT, "img", "icons");

// The path data of an icon file, after checking it holds nothing else.
function iconPaths(file) {
  const src = fs.readFileSync(file, "utf8");
  const body = src.replace(/^\s*<svg\b[^>]*>/, "").replace(/<\/svg>\s*$/, "");
  // Paths with no attributes but these; the rewrite gives each fill="currentColor" fill-rule="evenodd".
  const ok = /<path(?:\s+(?:fill="currentColor"|fill-rule="(?:evenodd|nonzero)"|d="[^"]+"))+\s*\/>/g;
  const rest = body.replace(ok, "").trim();
  if (rest) throw new Error(`${path.basename(file)}: only <path fill="currentColor" fill-rule="evenodd" d="..."/> elements allowed, found: ${rest.slice(0, 80)}`);
  const d = [...body.matchAll(/\sd="([^"]+)"/g)].map((m) => m[1]);
  if (!d.length) throw new Error(`${path.basename(file)}: no paths`);
  return d;
}
// The viewBox an icon file declares, as [x, y, size].
function iconBox(file) {
  const m = fs.readFileSync(file, "utf8").match(/viewBox="([-\d.]+) ([-\d.]+) ([-\d.]+) ([-\d.]+)"/);
  if (!m || m[3] !== m[4]) throw new Error(`${path.basename(file)}: needs a square viewBox (run node scripts/icons.js)`);
  return [+m[1], +m[2], +m[3]];
}
const svgFile = (box, d) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="${[...box, box[2]].join(" ")}">` +
  d.map((x) => `<path fill="currentColor" fill-rule="evenodd" d="${x}"/>`).join("") + "</svg>\n";

module.exports = { DIR, iconPaths, iconBox };

if (require.main === module) {
  const files = fs.readdirSync(DIR).filter((f) => f.endsWith(".svg")).sort();
  const icons = Object.fromEntries(files.map((f) => [f, iconPaths(path.join(DIR, f))]));
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "pit-icons-"));
  const page = path.join(tmp, "measure.html");
  fs.writeFileSync(page, `<html><body><script>
const icons = ${JSON.stringify(icons)}, res = {};
const ns = "http://www.w3.org/2000/svg", svg = document.createElementNS(ns, "svg"); document.body.append(svg);
for (const [f, ds] of Object.entries(icons)) {
  const g = document.createElementNS(ns, "g"); svg.append(g);
  for (const d of ds) { const p = document.createElementNS(ns, "path"); p.setAttribute("d", d); g.append(p); }
  const b = g.getBBox(), m = Math.max(b.width, b.height);
  res[f] = [b.x - (m - b.width) / 2, b.y - (m - b.height) / 2, m].map((v) => Math.round(v * 100) / 100);
}
document.body.textContent = JSON.stringify(res);
</script></body></html>`);
  let dom;
  for (const cmd of ["google-chrome", "chromium"]) {
    try { dom = execFileSync(cmd, ["--headless=new", "--disable-gpu", `--user-data-dir=${tmp}/profile`, "--dump-dom", `file://${page}`], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"], timeout: 60000 }); break; }
    catch { /* try the next browser */ }
  }
  fs.rmSync(tmp, { recursive: true, force: true });
  if (!dom) throw new Error("google-chrome or chromium is needed to measure the icons");
  const boxes = JSON.parse(dom.match(/<body>(.*)<\/body>/s)[1]);
  let changed = 0;
  for (const f of files) {
    const out = svgFile(boxes[f], icons[f]);
    if (fs.readFileSync(path.join(DIR, f), "utf8") !== out) fs.writeFileSync(path.join(DIR, f), out), changed++;
  }
  console.log(`${files.length} icons checked, ${changed} rewritten.`);
}
