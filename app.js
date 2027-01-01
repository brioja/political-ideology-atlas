// UI: intro map, one-statement-at-a-time quiz, results.
// Search ignores accents and case, so "bao dai" finds "Bảo Đại" and "erdogan" finds "Erdoğan".
const fold = (s) => String(s).normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase()
  .replace(/đ/g, "d").replace(/ł/g, "l").replace(/ø/g, "o").replace(/æ/g, "ae").replace(/œ/g, "oe").replace(/ß/g, "ss").replace(/ı/g, "i");
// Search engines land on static pages at /ideologies/<id>/ and /people/<id>/ (scripts/pages.js).
// The app runs on "#/" routes from the site root, so it moves the address there before anything reads it.
{
  const at = /^\/(ideologies|people)\/([^/]+)\/?$/.exec(location.pathname);
  if (at) history.replaceState(null, "", `/${location.search}${location.hash || `#/${at[1]}/${at[2]}`}`);
}
const model = typeof MODEL !== "undefined" ? modelFromParts(IDEOLOGIES, MODEL, typeof PLACEMENT !== "undefined" ? PLACEMENT : null) : buildModel(IDEOLOGIES);
// The progress bar weighs its stretches by the quiz's length (placementProgress): the build worked it out.
if (typeof DONE_STATEMENTS !== "undefined") seedStatementsToDone(model, DONE_STATEMENTS);
// Once the answers place you on every dividing line (no bar wider than ±4, ±2.5 on average: DONE; placementProgress
// in pca.js, which the next-question selector aims at too), the quiz says you're done, whether or not
// your top match has stopped moving: someone between two ideologies may never settle and would
// otherwise answer every statement.
// Measured from which statements you answered, not counted, so it holds as statements are added.
const CHOICES = [
  { label: "Strongly disagree", value: -2 },
  { label: "Disagree", value: -1 },
  { label: "Neither agree nor disagree", value: 0 },
  { label: "Agree", value: 1 },
  { label: "Strongly agree", value: 2 },
];
const SITE_NAME = "Political Ideology Atlas";
const STORAGE_KEY = "ideology-atlas-progress";
const $ = (id) => document.getElementById(id);
const SVG_NS = "http://www.w3.org/2000/svg";

// `order` lists statements in the order they were asked (chosen one at a time: nextQuestion in pca.js).
// `answers` is indexed by statement: a value, or null when skipped or not asked yet.
let order = [];
let answers = [];
let position = 0;
// Statements opened from a link (#/test/<id>) and not answered yet: unlike one that was shown and
// skipped, they don't show "No opinion" as chosen or count as answered.
let opened = new Set();

// Saved by statement id, so progress survives statements being added. Older saves (v: 2) are
// indexed by statement as of v1.0, which are the first share slots.
function save() {
  const ids = QUESTIONS.map((q) => q.id);
  const given = Object.fromEntries(answers.flatMap((a, j) => (a == null ? [] : [[ids[j], a]])));
  try { localStorage.setItem(STORAGE_KEY, JSON.stringify({ v: 3, order: order.map((j) => ids[j]), answers: given, position, opened: [...opened].map((j) => ids[j]) })); } catch {}
}
function load() {
  try {
    let s = JSON.parse(localStorage.getItem(STORAGE_KEY));
    if (s && s.v === 2 && s.answers.length === V2_SLOTS) {
      const given = {};
      s.answers.forEach((a, k) => { if (a != null) given[SHARE_SLOTS[k]] = a; });
      s = { v: 3, order: s.order.map((k) => SHARE_SLOTS[k]), answers: given, position: s.position };
    }
    if (!s || s.v !== 3) return null;
    const at = new Map(QUESTIONS.map((q, j) => [q.id, j]));
    const kept = s.order.map((id) => at.get(id));
    return {
      order: kept.filter((j) => j != null),
      answers: QUESTIONS.map((q) => s.answers[q.id] ?? null),
      position: kept.slice(0, s.position).filter((j) => j != null).length,
      opened: new Set((s.opened || []).map((id) => at.get(id)).filter((j) => j != null)),
    };
  } catch {}
  return null;
}
function clearSaved() {
  try { localStorage.removeItem(STORAGE_KEY); } catch {}
}
// Whether a result is offered before Done: every line's bar is narrow enough to draw (drawable in pca.js), or no
// statements are left and the answers place you at all. Once merely placed (about 27 answers) the top match still jumps
// with nearly every answer (2027-01-01). A shared link needs only a place.
const resultReady = (given, finished = false) =>
  isPlaced(model, given) && (finished || lineSpread(model, given).every((_, i, bars) => drawable(bars, i)));
// The answers saved in this browser, once they're ready for a result.
function savedResult() {
  const s = load();
  return s && resultReady(s.answers, s.position >= s.order.length) ? s.answers : null;
}

// People placed on the same lines (people.js, loaded only where people are included).
const PEOPLE_LIST = typeof PEOPLE === "undefined" ? [] : PEOPLE;
const REAL_LINES = matchLines(model);
// Those of `list` (ideologies or people) placed precisely enough to draw on every line in `lines` (drawable in pca.js):
// the maps and line strips only.
const drawnOn = (list, ...lines) => list.filter((r) => lines.every((i) => drawable(r.bars, i)));
// The share images have room for fewer: the card fits about 8 rows of line ends.
const CARD_LINES = Math.min(8, REAL_LINES);

// Where a score falls along dividing line i, 0-1 from end to end, the same on every page and card. The middle of the
// drawn line is the line's own middle (0: the average answer to every statement), and both ends are the same distance
// from it: as far as the inner edge of any drawn ideology's range gets. Set by the furthest place instead, one uncertain
// ideology stretched its end and moved the middle off centre (Brandon, 2027-01-01). Whoever is past an end is an arrow
// there, since a mark at the edge would look like an exact place.
const lineEnds = [];
function scaleOf(i) {
  const end = (lineEnds[i] = lineEnds[i] || Math.max(...drawnOn(model.ideologies, i).map((d) => Math.abs(d.scores[i]) - d.bars[i])));
  return (v) => (v + end) / (2 * end);
}
// The ideologies drawn as dots on line i: those placed well enough, and not past an end.
const lineDots = (i) => drawnOn(model.ideologies, i).filter((d) => !pastEnd(i, d.scores[i]));
// Which end a range (or a place, without `sd`) is wholly past: -1, 1, or 0 for on the line.
function pastEnd(i, x, sd = 0) {
  const scale = scaleOf(i);
  return scale(x + (sd || 0)) <= 0 ? -1 : scale(x - (sd || 0)) >= 1 ? 1 : 0;
}

// A place on a drawn line, as the range it is likely in (one standard deviation either side,
// lineSpread in pca.js): one mark everywhere, wider where less is known. A precise place is a short
// pill (at least MIN_BAND wide) so it stays visible.
const MIN_BAND = 18;
// A small band in a key, matching the strips' marks.
const bandSwatch = (color) => `<svg width="22" height="12" viewBox="0 0 22 12" aria-hidden="true" style="vertical-align:-1px"><rect x="1" y="2" width="20" height="8" rx="4" fill="${color}" fill-opacity="0.6" stroke="${color}" stroke-width="1"></rect><line x1="1" x2="1" y1="0" y2="12" stroke="${color}" stroke-width="2"></line><line x1="21" x2="21" y1="0" y2="12" stroke="${color}" stroke-width="2"></line></svg>`;
// That range as drawn between the track's ends (lo, hi): its two ends, and whether each was cut off there.
function rangeEnds(pos, x, sd, lo, hi) {
  const from = pos(x - (sd || 0)), to = pos(x + (sd || 0));
  let x1 = Math.max(lo, from), x2 = Math.min(hi, to);
  if (x2 - x1 < MIN_BAND) { x1 = Math.max(lo, Math.min(hi - MIN_BAND, (x1 + x2 - MIN_BAND) / 2)); x2 = x1 + MIN_BAND; }
  return { x1, x2, cut1: from < lo, cut2: to > hi };
}
// A range on a page's strip: rounded with a cap where it ends, flat and open where the track cuts it off.
const stripPos = (i) => (v) => 6 + scaleOf(i)(v) * 588;
// The strip itself, with a tick at its middle.
const TRACK = `<line x1="6" x2="594" y1="17" y2="17" stroke="var(--line)" stroke-width="2"></line><line x1="300" x2="300" y1="4" y2="30" stroke="var(--muted)" stroke-width="1.5" opacity="0.6"></line>`;
function rangeBand(i, x, sd, color = "var(--accent)") {
  const { x1, x2, cut1, cut2 } = rangeEnds(stripPos(i), x, sd, 6, 594);
  const f = (v) => v.toFixed(1), a = cut1 ? 0 : 8, b = cut2 ? 0 : 8;
  const cap = (at) => `<line x1="${f(at)}" x2="${f(at)}" y1="5" y2="29" stroke="${color}" stroke-width="2.5" vector-effect="non-scaling-stroke"></line>`;
  return `<g><title>Likely somewhere in this range; it narrows as more positions are known</title>
    <path d="M${f(x1 + a)} 9 H${f(x2 - b)} a${b} 8 0 0 1 0 16 H${f(x1 + a)} a${a} 8 0 0 1 0 -16 Z" fill="${color}" fill-opacity="0.6" stroke="${color}" stroke-width="1.5" vector-effect="non-scaling-stroke"></path>
    ${cut1 ? "" : cap(x1)}${cut2 ? "" : cap(x2)}</g>`;
}
// The ranges on a strip ({ x, sd, color, who }), and a line of text for each one past an end.
function rangeMarks(i, ranges) {
  const L = lineInfo(i), sides = ranges.map((r) => pastEnd(i, r.x, r.sd));
  const both = sides.length === 2 && sides[0] && sides[0] === sides[1]; // two arrows at one end: one above the other
  const marks = ranges.map((r, n) => {
    if (!sides[n]) return rangeBand(i, r.x, r.sd, r.color);
    const tip = sides[n] < 0 ? 2 : 598, back = tip - sides[n] * (both ? 11 : 16), cy = both ? 9 + n * 16 : 17, h = both ? 6 : 10;
    return `<path d="M${back} ${cy - h} L${tip} ${cy} L${back} ${cy + h}" fill="none" stroke="${r.color || "var(--accent)"}" stroke-width="4" stroke-linecap="round" stroke-linejoin="round"></path>`;
  });
  const notes = ranges.map((r, n) => (sides[n]
    ? `<p class="muted small"><span aria-hidden="true">${sides[n] < 0 ? "←" : "→"}</span> ${esc(r.who)} is past the ${esc(sides[n] < 0 ? L.low : L.high)} end of this line.</p>` : ""));
  return { marks: marks.reverse().join(""), notes: notes.join("") }; // the first range drawn on top
}

// A range on the line in words, for screen readers; one past an end has its own text (rangeMarks).
function rangeText(i, x, sd, whose) {
  if (pastEnd(i, x, sd)) return "";
  const L = lineInfo(i), from = scaleOf(i)(x - (sd || 0)), to = scaleOf(i)(x + (sd || 0));
  const a = from < 0 ? `past the ${esc(L.low)} end` : pct(from), b = to > 1 ? `past the ${esc(L.high)} end` : pct(to);
  return `<p class="visually-hidden">${whose} likely range: ${a} to ${b}, measured from ${esc(L.low)} to ${esc(L.high)}.</p>`;
}

// How much of the differences between ideologies line i covers, relative to the biggest line (0-1):
// shown as a bar, with the exact share only as a tooltip.
const maxShare = () => Math.max(...model.components.slice(0, REAL_LINES).map((c) => c.share));
const lineWeight = (i) => model.components[i].share / maxShare();
const weightBar = (i) => `<span class="bar line-weight" role="img" title="${pct(model.components[i].share)} of the differences between ideologies" aria-label="${pct(model.components[i].share)} of the differences between ideologies"><span style="width:${pct(lineWeight(i))}"></span></span>`;

// Dividing line i and the names of its two ends.
function lineInfo(i) {
  // A rotated line named in audits/line-labels.json (see build.js) is named by its theme.
  const named = model.labels && model.labels[i];
  if (named) return { name: `${named.low} ↔ ${named.high}`, low: named.low, high: named.high, lowId: null, highId: null };
  // A line no name in the bank fits is titled by its number; test.js keeps such a build off the site.
  return { name: `Line ${i + 1}`, low: "Left end", high: "Right end", lowId: null, highId: null, unnamed: true };
}
// Three of the line's cluster statements per end. A rotated line often loads on one end only, so
// an end short of its own is topped up with the other end's spare ones, in their disagree wording.
// Each statement links to its page in the test, except on someone else's shared result (`linked` false).
function lineSides(L, cluster, linked = true) {
  const low = cluster.filter((p) => p.w < 0), high = cluster.filter((p) => p.w > 0);
  const item = (p, text) => statementLink(QUESTIONS[p.q], text, linked ? [] : null);
  const end = (name, own, other) => {
    const items = own.slice(0, 3).map((p) => item(p, QUESTIONS[p.q].text))
      .concat(other.slice(3, 3 + 3 - Math.min(own.length, 3)).map((p) => item(p, QUESTIONS[p.q].disagree)));
    return `<div><p class="pull-head">${esc(name)}</p><ul class="plain">${items.map((t) => `<li>${t}</li>`).join("")}</ul></div>`;
  };
  return `<div class="sides">${end(L.low, low, high)}${end(L.high, high, low)}</div>`;
}
// The line's name with each end linked to that ideology's page.
const endTitle = (name, id) => (id ? `<a href="${ideologyHref(id)}">${esc(name)}</a>` : esc(name));
const lineTitle = (L) => (L.unnamed ? esc(L.name) : `${endTitle(L.low, L.lowId)} ↔ ${endTitle(L.high, L.highId)}`);

// ---------- Markers ----------
// Ideologies are told apart by where they sit on the dividing lines and by name, not by color. An
// earlier version colored them by hand-assigned categories (Left, Right, Third Position...), which
// the data-derived lines made redundant, so every marker is now the same neutral circle.
const POINT = "var(--muted)";
const styleOf = () => ({ shape: "circle" });
const colorOf = () => POINT;
// The one map marker, for ideologies and people alike, so every map draws them the same way: a filled
// circle, larger for your top match, faded when other dots carry the labels.
const mapMarker = (x, y, { hot = false, faded = false } = {}) =>
  el("path", { d: shapePath(styleOf().shape, x, y, hot ? 6.5 : 4.5), fill: colorOf(), opacity: faded ? 0.4 : 1 });

// SVG path data for a marker of radius r centered on (x, y). Path2D accepts the same data,
// so the share image draws identical shapes.
function shapePath(shape, x, y, r) {
  const pts = (list) => "M" + list.map(([a, b]) => `${(x + a * r).toFixed(1)},${(y + b * r).toFixed(1)}`).join("L") + "Z";
  switch (shape) {
    case "square": return pts([[-0.85, -0.85], [0.85, -0.85], [0.85, 0.85], [-0.85, 0.85]]);
    case "diamond": return pts([[0, -1.2], [1.2, 0], [0, 1.2], [-1.2, 0]]);
    case "triangle": return pts([[0, -1.25], [1.15, 0.85], [-1.15, 0.85]]);
    case "triangle-down": return pts([[0, 1.25], [1.15, -0.85], [-1.15, -0.85]]);
    case "plus": { const a = 0.38, b = 1.15; return pts([[-a, -b], [a, -b], [a, -a], [b, -a], [b, a], [a, a], [a, b], [-a, b], [-a, a], [-b, a], [-b, -a], [-a, -a]]); }
    case "cross": { const t = 0.3, s = 1.05; return pts([[-s, -s + t], [-s + t, -s], [0, -t], [s - t, -s], [s, -s + t], [t, 0], [s, s - t], [s - t, s], [0, t], [-s + t, s], [-s, s - t], [-t, 0]]); }
    case "star": return pts(Array.from({ length: 10 }, (_, i) => {
      const ang = -Math.PI / 2 + (i * Math.PI) / 5, rr = i % 2 ? 0.55 : 1.3;
      return [Math.cos(ang) * rr, Math.sin(ang) * rr];
    }));
    default: return `M${x - r},${y}a${r},${r} 0 1,0 ${2 * r},0a${r},${r} 0 1,0 ${-2 * r},0`;
  }
}

// An ideology's traditional colors as a style for a .tinted box: they wash the background corner
// to corner, as on the share card, and the first one tints the border. Without colors, the accent.
function flagTint(ideo) {
  const c = ideo.flag && ideo.flag.colors.length ? ideo.flag.colors.map((x) => esc(x.hex)) : [];
  if (!c.length) return "--fam: var(--accent)";
  const stops = (c.length === 1 ? [c[0], c[0]] : c).map((col) => `color-mix(in srgb, ${col} 16%, var(--surface))`);
  return `--fam: ${c[0]}; --wash: linear-gradient(135deg, ${stops.join(", ")})`;
}

// A tiny map beside a name: where the ideology sits on the first two dividing lines (across and up,
// as on the big map), scaled to the furthest drawn ideology on each. Every ideology gets its dot, however
// uncertain its place (unlike the big map: Brandon, 2026-12-16); one past the scale sits at the edge.
const GLYPH_LIM = [0, 1].map((k) => Math.max(...drawnOn(model.ideologies, k).map((i) => Math.abs(i.scores[k] || 0))) || 1);
function posGlyph(ideo, size = 18) {
  const at = (k) => 5 * Math.max(-1, Math.min(1, (ideo.scores[k] || 0) / GLYPH_LIM[k])), x = 8 + at(0), y = 8 - at(1);
  return `<svg class="swatch-mark" width="${size}" height="${size}" viewBox="0 0 16 16" aria-hidden="true"><rect x="0.75" y="0.75" width="14.5" height="14.5" rx="3" fill="none" stroke="var(--line)" stroke-width="1.5"></rect><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="2.6" fill="var(--ink)"></circle></svg>`;
}

// An ideology's own icon and color, as on the share cards, on the cards' light background in dark mode too.
function ideologyIcon(ideo) {
  const icon = ICONS[ideo.icon] || ICONS.default, [x, y, s] = icon.box;
  return `<span class="ideo-icon" style="background:${CARD.bg}"><svg width="20" height="20" viewBox="${x} ${y} ${s} ${s}" fill="${cardColor(ideo)}" fill-rule="evenodd" aria-hidden="true">${icon.d.map((d) => `<path d="${d}"></path>`).join("")}</svg></span>`;
}

const pct = (x) => `${Math.round(x * 100)}%`;

// ---------- Map ----------

function el(tag, attrs, text) {
  const node = document.createElementNS(SVG_NS, tag);
  for (const [k, v] of Object.entries(attrs)) node.setAttribute(k, v);
  if (text != null) node.textContent = text;
  return node;
}

// Draws ideologies or people (`show`), and optionally you, on two dividing lines. People sit on the
// same lines as ideologies (their `at`, placed at build time) and are drawn as rings. Every dot can be
// tapped or clicked: it gets a label on the map and `onPick(item, kind)` is called, kind "ideology" or
// "person". Tapping it again, tapping empty space or pressing Escape clears it and calls `onUnpick()`.
// Returns `pick(id)` so other parts of the page can select a dot too; `svg.unpick()` clears the selection.
// `labels` names the ideologies labelled on the map, `peopleLabels` the people (by id).
function drawMap(svg, xi, yi, { you = null, highlight = null, labels = null, peopleLabels = null, spread = 0, show = "ideologies", onPick = null, onUnpick = null } = {}) {
  svg.replaceChildren();
  const W = 640, H = 520, pad = 46;
  const dots = [
    ...(show === "ideologies" ? drawnOn(model.ideologies, xi, yi).map((i) => ({ kind: "ideology", key: i.id, item: i, name: i.name, s: i.scores })) : []),
    ...(show === "people" ? drawnOn(PEOPLE_LIST, xi, yi).map((p) => ({ kind: "person", key: `p:${p.id}`, item: p, name: p.name, s: p.at })) : []),
  ];
  const points = dots.map((d) => [d.s[xi], d.s[yi]]);
  if (you) points.push([you[xi], you[yi]]);
  const lim = Math.max(...points.flat().map(Math.abs)) * 1.1;
  const sx = (v) => W / 2 + (v / lim) * (W / 2 - pad);
  const sy = (v) => H / 2 - (v / lim) * (H / 2 - pad);

  svg.append(
    el("line", { x1: pad, x2: W - pad, y1: H / 2, y2: H / 2, stroke: "var(--line)" }),
    el("line", { y1: pad, y2: H - pad, x1: W / 2, x2: W / 2, stroke: "var(--line)" })
  );
  const ex = lineInfo(xi), ey = lineInfo(yi);
  svg.append(
    el("text", { class: "end-label", x: 10, y: H - 10 }, `← ${ex.low}`),
    el("text", { class: "end-label", x: W - 10, y: H - 10, "text-anchor": "end" }, `${ex.high} →`),
    el("text", { class: "end-label", x: W / 2 + 6, y: pad - 16 }, `↑ ${ey.high}`),
    el("text", { class: "end-label", x: W / 2 + 6, y: H - pad + 16 }, `↓ ${ey.low}`)
  );

  // Greedy label placement: try right, left, then nudged up/down until a label clears the others.
  const placed = [];
  if (you) placed.push({ x0: sx(you[xi]) - 16, x1: sx(you[xi]) + 16, y0: sy(you[yi]) - 26, y1: sy(you[yi]) + 10 });
  const hits = (b) => b.x0 < 4 || b.x1 > W - 4 || placed.some((p) => b.x0 < p.x1 && b.x1 > p.x0 && b.y0 < p.y1 && b.y1 > p.y0);
  // `spread`: name that many of the shown dots (ideologies or people, the same rule for both), picked at random,
  // each at least SPREAD from the others on the map, so the names spread out and don't overlap (Brandon: random
  // rather than most-viewed people, which favoured whoever is in the news). Replaces `labels`/`peopleLabels`.
  let spreadKeys = null;
  if (spread) {
    const SPREAD = 70, chosen = [];
    // Start with two outliers, so the map's edges get names (a quiz taker's suggestion, 2026-11-15): one of the
    // 5 farthest from the centre, then one of the 5 farthest in a different direction (over 90 degrees away);
    // the rest in random order.
    const far = [...dots].sort((a, b) => Math.hypot(b.s[xi], b.s[yi]) - Math.hypot(a.s[xi], a.s[yi]));
    const anyOf = (list) => list[Math.floor(Math.random() * Math.min(5, list.length))];
    const angle = (d) => Math.atan2(d.s[yi], d.s[xi]);
    const first = anyOf(far);
    const turn = (d) => Math.abs(Math.atan2(Math.sin(angle(d) - angle(first)), Math.cos(angle(d) - angle(first))));
    const second = anyOf(far.filter((d) => turn(d) > Math.PI / 2));
    const seeds = [first, second].filter(Boolean);
    for (const d of [...seeds, ...dots.filter((d) => !seeds.includes(d)).sort(() => Math.random() - 0.5)]) {
      const x = sx(d.s[xi]), y = sy(d.s[yi]);
      if (chosen.every((c) => Math.hypot(c.x - x, c.y - y) >= SPREAD)) chosen.push({ x, y, key: d.key });
      if (chosen.length >= spread) break;
    }
    spreadKeys = new Set(chosen.map((c) => c.key));
  }
  // Which dots carry a name on the map: the given ideologies (all of them when no set is given and only
  // ideologies are shown) and the given people.
  const labelled = (d) => spreadKeys ? spreadKeys.has(d.key) : (d.kind === "ideology" ? (labels ? labels.has(d.name) : show === "ideologies") : !!peopleLabels && peopleLabels.has(d.item.id));
  const faded = (d) => spreadKeys ? !spreadKeys.has(d.key) : (d.kind === "ideology" ? !!labels && !labels.has(d.name) : !!peopleLabels && !peopleLabels.has(d.item.id));
  // Unlabeled dots first, so labeled ones are drawn on top.
  const ordered = [...dots].sort((a, b) => labelled(a) - labelled(b));
  for (const d of ordered) {
    const x = sx(d.s[xi]), y = sy(d.s[yi]);
    const hot = d.kind === "ideology" && d.name === highlight;
    const g = el("g", { class: "dot", "data-id": d.key });
    g.append(mapMarker(x, y, { hot, faded: faded(d) }));
    // Your top match: same marker, larger, with a dark ring (not a different color).
    if (hot) g.append(el("circle", { cx: x, cy: y, r: 11, fill: "none", stroke: "var(--ink)", "stroke-width": 2 }));
    svg.append(g);
    if (!labelled(d)) continue;
    const ideo = d; // the label code below reads .name
    const w = ideo.name.length * 6.4;
    let spot = null;
    for (const dy of [0, -12, 12, -24, 24]) {
      for (const right of x < W - w - 20 ? [true, false] : [false, true]) {
        const lx = right ? x + 8 : x - 8;
        const box = { x0: right ? lx : lx - w, x1: right ? lx + w : lx, y0: y + dy - 6, y1: y + dy + 6 };
        if (!hits(box)) { spot = { lx, ly: y + dy + 4, right, box }; break; }
      }
      if (spot) break;
    }
    if (!spot) { const right = x < W - w - 20; spot = { lx: right ? x + 8 : x - 8, ly: y + 4, right, box: null }; }
    if (spot.box) placed.push(spot.box);
    g.append(el("text", { class: "lbl", x: spot.lx, y: spot.ly, "text-anchor": spot.right ? "start" : "end",
      style: hot ? "font-weight: 700" : "" }, ideo.name));
  }
  if (you) {
    const x = sx(you[xi]), y = sy(you[yi]);
    svg.append(
      el("circle", { cx: x, cy: y, r: 9, fill: "var(--surface)", stroke: "var(--ink)", "stroke-width": 3 }),
      el("circle", { cx: x, cy: y, r: 3.5, fill: "var(--ink)" }),
      el("text", { class: "you-lbl", x: x, y: y - 14, "text-anchor": "middle" }, "You")
    );
  }

  // The picked dot gets a ring and a label with a backing box so it reads over other labels.
  const pickLayer = el("g", { "pointer-events": "none" });
  svg.append(pickLayer);
  let picked = null;
  const unpick = () => {
    picked = null;
    pickLayer.replaceChildren();
    if (onUnpick) onUnpick();
  };
  const pick = (id) => {
    const ideo = dots.find((d) => d.key === id);
    if (!ideo) return;
    if (id === picked) return unpick();
    picked = id;
    const x = sx(ideo.s[xi]), y = sy(ideo.s[yi]);
    pickLayer.replaceChildren();
    const ring = el("circle", { cx: x, cy: y, r: 12, fill: "none", stroke: "var(--ink)", "stroke-width": 1.5, "stroke-dasharray": "3 2" });
    const label = el("text", { class: "pick-lbl", x, y: y - 16, "text-anchor": "middle" }, ideo.name);
    const box = el("rect", { rx: 4, fill: "var(--surface)", stroke: "var(--ink)" });
    pickLayer.append(ring, box, label);
    const b = label.getBBox();
    const shift = Math.min(0, W - 6 - (b.x + b.width)) + Math.max(0, 6 - b.x);
    label.setAttribute("x", x + shift);
    if (b.y < 4) label.setAttribute("y", y + 26);
    const nb = label.getBBox();
    for (const [k, v] of Object.entries({ x: nb.x - 6, y: nb.y - 3, width: nb.width + 12, height: nb.height + 6 })) box.setAttribute(k, v);
    if (onPick) onPick(ideo.item, ideo.kind);
  };
  svg.setAttribute("viewBox", `0 0 ${W} ${H}`);
  // A click or hover goes to the nearest dot within reach, even under a label or another dot; a label
  // with no dot in reach stands for its own.
  const tip = el("title", {});
  svg.prepend(tip);
  const dotAt = (e) => {
    const m = svg.getScreenCTM();
    const p = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse());
    let best = null, reach = Math.max(13, 16 / m.a); // at least 16 screen pixels, for fingers on small screens
    for (const d of dots) {
      const dist = Math.hypot(sx(d.s[xi]) - p.x, sy(d.s[yi]) - p.y);
      if (dist < reach) { best = d.key; reach = dist; }
    }
    const label = e.target.closest(".dot");
    return best || (label && label.dataset.id);
  };
  let near = null;
  const hover = (key) => {
    if (key === near) return;
    near = key;
    for (const g of svg.querySelectorAll(".dot")) g.classList.toggle("near", g.dataset.id === key);
    tip.textContent = key ? dots.find((d) => d.key === key).name : "";
    svg.style.cursor = key ? "pointer" : "";
  };
  svg.onpointermove = (e) => { if (e.pointerType === "mouse") hover(dotAt(e)); };
  svg.onpointerleave = () => hover(null);
  svg.onclick = (e) => {
    const key = dotAt(e);
    if (key) pick(key); else unpick();
  };
  svg.unpick = unpick;
  return pick;
}

// ---------- Quiz ----------

// Draws the flat map with "Across" and "Up" pickers over the real dividing lines.
// `figure` holds the svg, the two selects and a .map-note caption; `opts` go to drawMap.
// A select.show switches between ideologies and people (only where PEOPLE is loaded); without one the map
// shows `opts.show` ("ideologies" or "people"). Never both at once: overlaid they're too crowded (Brandon).
function mountMap(figure, opts, { extraNote = "" } = {}) {
  const svg = figure.querySelector("svg"), note = figure.querySelector(".map-note");
  const xs = figure.querySelector("select.across"), ys = figure.querySelector("select.up");
  const shows = figure.querySelector("select.show");
  if (shows) {
    if (PEOPLE_LIST.length) {
      shows.innerHTML = [["ideologies", "Ideologies"], ["people", "People"]].map(([v, t]) => `<option value="${v}">${t}</option>`).join("");
      shows.value = opts.show || "ideologies";
    } else {
      shows.hidden = true;
      const label = figure.querySelector(`label[for="${shows.id}"]`);
      if (label) label.hidden = true;
    }
  }
  const options = Array.from({ length: REAL_LINES }, (_, i) => `<option value="${i}">${esc(lineInfo(i).name)}</option>`).join("");
  xs.innerHTML = options;
  ys.innerHTML = options;
  xs.value = "0";
  ys.value = "1";
  let lastX = 0, lastY = 1;
  const draw = (e) => {
    // The same line on both axes would only draw a diagonal, so swap instead.
    if (xs.value === ys.value) {
      if (e && e.target === xs) ys.value = String(lastX); else xs.value = String(lastY);
    }
    const x = Number(xs.value), y = Number(ys.value);
    lastX = x; lastY = y;
    const show = shows && PEOPLE_LIST.length ? shows.value : opts.show || "ideologies";
    if (svg.unpick) svg.unpick();
    drawMap(svg, x, y, { ...opts, show });
    const share = model.components[x].share + model.components[y].share;
    note.textContent = `Together these two lines cover about ${pct(share)} of how ideologies differ. ` +
      `Tap a dot to see which ${show === "people" ? "person" : "ideology"} it is. ${extraNote}`;
  };
  xs.onchange = ys.onchange = draw;
  if (shows) shows.onchange = draw;
  draw();
}


// ---------- Pages ----------

// The header's call-to-action: "Start" on most pages; on the test page it's hidden until the result
// settles, then becomes "See results" so it's reachable at the top on small screens.
function setHeaderAction(mode) {
  const btn = document.querySelector(".header-start");
  btn.hidden = mode === "none";
  // "early": enough answers to stop (quiet outline); "results": the result has settled (solid).
  btn.classList.toggle("primary", mode !== "early");
  if (mode === "more") {
    btn.innerHTML = `<span aria-hidden="true">←</span> Answer more`;
    btn.setAttribute("href", "#/test");
    btn.title = "Keep answering to sharpen your result";
    btn.onclick = null;
    return;
  }
  if (mode === "take") {
    btn.innerHTML = `Take the test <span aria-hidden="true">→</span>`;
    btn.setAttribute("href", "#/test");
    btn.title = "";
    btn.onclick = (e) => { e.preventDefault(); history.replaceState(null, "", `${location.pathname}#/test`); order = []; lastAnswers = null; route(); };
    return;
  }
  if (mode === "results" || mode === "early") {
    // The words carry the meaning; the style only reinforces it.
    btn.innerHTML = mode === "early" ? `Results so far <span aria-hidden="true">→</span>` : `See your result <span aria-hidden="true">→</span>`;
    btn.title = mode === "early" ? "Your top match could still change if you keep answering" : "The questions have narrowed it down";
    btn.setAttribute("href", "#/results");
    btn.onclick = (e) => { e.preventDefault(); finishQuiz(); };
  } else {
    btn.innerHTML = `${begun() ? "Continue" : "Start"} <span aria-hidden="true">→</span>`;
    btn.title = "";
    btn.setAttribute("href", "#/test");
    btn.onclick = null;
  }
}

const PAGES = ["home", "test", "results", "ideologies", "ideology", "people", "person", "compare", "about"];
const PAGE_TITLES = { home: "Political Ideology Test", test: "Test", results: "Results", ideologies: "Ideologies", people: "People", compare: "Compare", about: "About" };
const NAV_FOR = { ideology: "ideologies", person: "people" };

function show(page, { scroll = true, title = null } = {}) {
  for (const p of PAGES) $(`page-${p}`).hidden = p !== page;
  if (page === "home") drawExample();
  for (const a of document.querySelectorAll(".site-nav a")) {
    if (a.dataset.page === (NAV_FOR[page] || page)) a.setAttribute("aria-current", "page");
    else a.removeAttribute("aria-current");
  }
  if (page !== "test") setHeaderAction("start");
  document.body.classList.toggle("in-test", page === "test"); // phones hide the menu mid-test (see CSS)
  const t = title || PAGE_TITLES[page];
  document.title = t ? `${t} · ${SITE_NAME}` : SITE_NAME;
  closeMenu();
  if (scroll) window.scrollTo(0, 0);
}
const go = (hash) => { if (location.hash === hash) route(); else location.hash = hash; };

function renderQuestion() {
  const q = order[position];
  const asked = new Set(order);
  $("counter").textContent = `Statement ${position + 1}`;
  // The bar and the text show one figure: how precisely the answers place you on every dividing line,
  // (placementProgress in pca.js).
  const progress = placementProgress(model, answers);
  const done = progress >= 1;
  const early = isPlaced(model, answers); // a result exists once no line's bar is infinite
  $("bar").style.width = pct(progress);
  const status = $("certainty");
  status.classList.toggle("ready", done);
  if (done) {
    status.innerHTML = `✓ Done, you're placed on every dividing line · <a href="#/results" id="ready-link">See your result →</a>`;
    $("ready-link").onclick = (e) => { e.preventDefault(); finishQuiz(); };
  } else status.textContent = early ? `Placing you on every dividing line · ${pct(progress)}` : "Most telling statements first";
  $("statement").textContent = QUESTIONS[q].text;
  // Opened from a comparison: the compared sides' answers are marked beside yours.
  if (comparing && comparing.q !== q) comparing = null;
  const sides = comparing ? comparing.keys.map(compareSide).filter((x) => x && x.profile[q] != null) : [];
  for (const b of $("likert").querySelectorAll("button")) {
    const names = sides.filter((x) => b.dataset.value === String(x.profile[q])).map((x) => x.name);
    b.classList.toggle("theirs", names.length > 0);
    b.querySelector(".their-tag").textContent = names.join(" · ");
  }
  $("back").disabled = position === 0;
  setHeaderAction(done ? "results" : resultReady(answers) ? "early" : "none");
  // "No opinion" shows as chosen when this statement was already shown and skipped.
  const buttons = [...SHOWN_CHOICES.map((c, i) => [$(`choice-${i}`), answers[q] === c.value]),
    [$("choice-none"), answers[q] === null && !opened.has(q) && position < order.length - 1]];
  for (const [b, chosen] of buttons) {
    b.classList.toggle("chosen", chosen);
    b.setAttribute("aria-pressed", String(chosen));
  }
  const Q = QUESTIONS[q];
  $("explain").hidden = !Q.agree;
  $("explain-btn").hidden = !Q.agree;
  if ($("explain-sheet").open) $("explain-sheet").close();
  $("ex-agree").textContent = Q.agree || "";
  $("ex-disagree").textContent = Q.disagree || "";
  $("ex-note").textContent = Q.note || "";
}

function answer(value, click) {
  // Touch browsers keep focus (and :hover) on the tapped button; drop it so the next statement starts clean.
  // A keyboard press (a click with no pointer: detail 0) keeps it, so the next answer doesn't start from the top of the page.
  if (click && click.detail > 0 && document.activeElement && document.activeElement.blur) document.activeElement.blur();
  answers[order[position]] = value;
  opened.delete(order[position]);
  position++;
  if (position === order.length) {
    const next = nextQuestion(model, answers, new Set(order));
    if (!next) { save(); finishQuiz(); return; }
    order.push(next.q);
  }
  save();
  renderQuestion();
}

// Opening the test goes on from the first statement still waiting for an answer, not from one reached with Back or from a
// link. The waiting one may have left the test since (a saved order only keeps the statements still in it): ask the next.
function toWaiting() {
  const linked = order.findIndex((q) => opened.has(q));
  if (linked >= 0) { position = linked; return; }
  // The last one is waiting unless it was answered, or skipped (then the saved position is past it).
  if (answers[order.at(-1)] !== null || position >= order.length) {
    const next = nextQuestion(model, answers, new Set(order));
    if (next) order.push(next.q);
  }
  position = order.length - 1;
}

// Whether any statement was answered (or skipped) in this browser.
const begun = () => { const s = load(); return !!s && (s.position > 0 || s.answers.some((a) => a !== null)); };

function startQuiz(saved) {
  if (saved) ({ order, answers, position, opened } = saved);
  else {
    opened = new Set();
    answers = Array(QUESTIONS.length).fill(null);
    order = [nextQuestion(model, answers, new Set()).q];
    position = 0;
  }
  toWaiting();
  show("test");
  renderQuestion();
}

// A statement link (#/test/<id>, from "What it stands for") asks that statement now, keeping any
// answers so far; afterwards the test carries on as usual. The last statement in `order` is the one
// still waiting for an answer (unless the test ran out), so the linked one goes just before it.
function askStatement(id) {
  const q = QUESTIONS.findIndex((s) => s.id === id);
  if (order.length === 0) {
    const saved = load();
    if (saved) ({ order, answers, position, opened } = saved);
    else { answers = Array(QUESTIONS.length).fill(null); position = 0; opened = new Set(); }
  }
  if (q < 0) return;
  const at = order.indexOf(q);
  if (at >= 0) position = at;
  else {
    position = position < order.length ? order.length - 1 : order.length;
    order.splice(position, 0, q);
    opened.add(q);
  }
  save();
}

// A statement opened from a comparison (#/test/<statement id>/<compare key>[/<compare key>]): { q, keys }.
let comparing = null;

// Results are a page of their own: finishing stores the answers and navigates there.
let lastAnswers = null;
function finishQuiz() {
  lastAnswers = answers.map((a) => (a === undefined ? null : a));
  go("#/results");
}

// Options are listed top to bottom from "Strongly agree"; number keys follow the on-screen order.
const SHOWN_CHOICES = [...CHOICES].reverse();
for (const [i, c] of SHOWN_CHOICES.entries()) {
  const b = document.createElement("button");
  b.id = `choice-${i}`;
  b.dataset.value = c.value;
  b.innerHTML = `<span class="dot" aria-hidden="true"></span><span>${c.label}</span><span class="their-tag"></span><span class="key" aria-hidden="true">${i + 1}</span>`;
  b.addEventListener("click", (e) => answer(c.value, e));
  $("likert").append(b);
}
// "No opinion": off the agree–disagree scale (the statement isn't counted), so it comes last, but
// styled like the other options so it reads as a real choice rather than an escape hatch.
{
  const b = document.createElement("button");
  b.id = "choice-none";
  b.className = "no-opinion";
  b.innerHTML = `<span class="dot" aria-hidden="true"></span><span>No opinion</span><span class="their-tag"></span><span class="key" aria-hidden="true">6</span>`;
  b.addEventListener("click", (e) => answer(null, e));
  $("likert").append(b);
}
$("back").addEventListener("click", () => { if (position > 0) { position--; save(); renderQuestion(); } });


// On phones the agree/disagree explanation opens as a bottom sheet instead of taking up the page.
$("explain-btn").addEventListener("click", () => {
  const Q = QUESTIONS[order[position]];
  $("sheet-statement").textContent = Q.text;
  $("sheet-agree").textContent = Q.agree || "";
  $("sheet-disagree").textContent = Q.disagree || "";
  $("sheet-note").textContent = Q.note || "";
  $("explain-sheet").showModal();
});
$("sheet-close").addEventListener("click", () => $("explain-sheet").close());
$("explain-sheet").addEventListener("click", (e) => { if (e.target === $("explain-sheet")) $("explain-sheet").close(); });

// Start over: a second tap within a few seconds confirms, so progress isn't wiped by accident.
let restartTimer = 0;
$("restart").addEventListener("click", () => {
  const btn = $("restart");
  if (!btn.classList.contains("confirming")) {
    btn.classList.add("confirming");
    btn.textContent = "Tap again to start over";
    restartTimer = setTimeout(() => { btn.classList.remove("confirming"); btn.textContent = "Start over"; }, 4000);
    return;
  }
  clearTimeout(restartTimer);
  btn.classList.remove("confirming");
  btn.textContent = "Start over";
  clearSaved();
  lastAnswers = null;
  startQuiz(null);
});
document.addEventListener("keydown", (e) => {
  if ($("page-test").hidden || e.repeat || document.querySelector("dialog[open]") || e.metaKey || e.ctrlKey || e.altKey) return;
  const n = Number(e.key);
  if (n >= 1 && n <= 5) answer(SHOWN_CHOICES[n - 1].value);
  else if (n === 6) answer(null);
  else if (e.key === "Backspace") $("back").click();
});
// A held Enter would press the focused answer again on every statement.
$("likert").addEventListener("keydown", (e) => { if (e.repeat && e.key === "Enter") e.preventDefault(); });

// ---------- Results ----------

// ---------- Share links ----------
// A result link carries only the answers, by slot (see encodeShare in pca.js). They follow the "#", which browsers
// never send, so opening a link doesn't give the answers to the web host.

const encodeAnswers = (given) => encodeShare(given, QUESTIONS.map((q) => q.id), SHARE_SLOTS);
const decodeAnswers = (s) => decodeShare(s, QUESTIONS.map((q) => q.id), SHARE_SLOTS);
function shareUrl(given) {
  return `${location.origin}${location.pathname}#/shared/${encodeAnswers(given)}`;
}

const REPO = "https://github.com/brioja/political-ideology-atlas";

// Audit text is data, never markup.
const esc = (s) => String(s ?? "").replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]);
const word = (v) => CHOICES.find((c) => c.value === v).label;

// "What it stands for": the build picks it (scripts/build.js): strongly held stated positions only,
// the ones furthest from the average ideology's answer first.
const keyBeliefs = (ideo, n = 4) => (ideo.beliefs || []).slice(0, n).map((q) => ({ q, p: ideo.profile[q] }));

// A position in plain words: the stance itself (from the statement's agree/disagree explanation)
// rather than "disagree" with a negatively worded statement. The tag carries only the strength.
function stance(q, v) {
  if (v == null) return { tag: "No known position", cls: "none", text: `No known position on: ${q.text}` };
  if (v === 0) return { tag: "Mixed", cls: "mixed", text: `Mixed on: ${q.text}` };
  const plain = v > 0 ? q.agree : q.disagree;
  return {
    tag: Math.abs(v) === 2 ? "Strongly" : "Leans",
    cls: Math.abs(v) === 2 ? "strong" : "lean",
    text: plain || `${v > 0 ? "Agrees" : "Disagrees"}: ${q.text}`,
  };
}

function beliefList(ideo, n = 4) {
  return `<ul class="beliefs">${keyBeliefs(ideo, n).map((b) => {
    const s = stance(QUESTIONS[b.q], b.p);
    return `<li>${topicIcon(QUESTIONS[b.q])}<a class="belief-link" href="#/test/${encodeURIComponent(QUESTIONS[b.q].id)}/${encodeURIComponent(`i:${ideo.id}`)}" title="Where do you stand on this?">${esc(s.text)}</a></li>`;
  }).join("")}</ul>`;
}

// The list under its heading; nothing for an ideology with no strongly held stated position.
const beliefSection = (ideo, n, tag) => ideo.beliefs.length ? `<${tag}>What it stands for</${tag}>${beliefList(ideo, n)}` : "";

// A position's text, linked to its statement in the test when `key` names the side compared with you
// (or, as a list, both sides of a comparison that doesn't include you).
const statementLink = (q, text, key) => key
  ? `<a class="belief-link" href="#/test/${[q.id, ...[].concat(key)].map(encodeURIComponent).join("/")}" title="See the answers on this statement">${esc(text)}</a>`
  : esc(text);

// "You: … / Feudalism: …" for a statement where two answers differ. Each side is its own positive
// statement; the name reads like a speaker's, so a long one wraps with the text.
// The strength ("strongly", "leans") follows the name, since the plain text reads the same either way.
// With `key` (the other side's compare key, or both sides' keys), each position links to the statement in the test, where
// the other side's answer is marked beside yours.
function versus(q, mine, theirs, me, them, key = null) {
  const side = (who, v) => {
    const s = stance(q, v);
    const how = s.cls === "strong" || s.cls === "lean" ? `, ${s.tag.toLowerCase()}` : "";
    return `<span><span class="who">${esc(who)}${how}:</span> ${statementLink(q, s.text, key)}</span>`;
  };
  return `<li class="versus">${topicIcon(q)}<div class="stack-tight">${side(me, mine)}
    ${side(them, theirs)}</div></li>`;
}

// The card shown under a map when a dot is picked.
function pickCard(container, ideo, { similarity = null, onClose = null } = {}) {
  container.hidden = false;
  container.innerHTML = `
    <div class="pick-head"><h3>${posGlyph(ideo, 18)}${esc(ideo.name)}</h3>
      ${similarity != null ? `<span class="mono small">${pct(similarity)} match</span>` : ""}
      ${onClose ? `<button type="button" class="pick-close" aria-label="Close">×</button>` : ""}</div>
    ${aboutIdeology(ideo)}
    ${beliefSection(ideo, 3, "h4")}
    <p><a class="more-link" href="${ideologyHref(ideo.id)}">Open the full page for ${esc(ideo.name)} →</a></p>`;
  if (onClose) container.querySelector(".pick-close").onclick = onClose;
}

// The card for a tapped person on a map: who they are, their match if given, and a link to their page.
function personPickCard(container, p, { similarity = null, onClose = null } = {}) {
  container.hidden = false;
  container.innerHTML = `
    <div class="pick-head"><h3>${avatar(p, 28)} ${esc(p.name)}</h3>
      ${similarity != null ? `<span class="mono small">${pct(similarity)} match</span>` : ""}
      ${onClose ? `<button type="button" class="pick-close" aria-label="Close">×</button>` : ""}</div>
    ${p.role ? `<p class="muted small">${esc(p.role)}</p>` : ""}
    ${p.summary ? `<p>${esc(p.summary)}</p>` : ""}
    <p><a class="more-link" href="${personHref(p.id)}">Open the full page for ${esc(p.name)} →</a></p>`;
  if (onClose) container.querySelector(".pick-close").onclick = onClose;
}

function readMore(ideo) {
  const links = [];
  if (ideo.wikipedia) links.push(`<a href="${esc(ideo.wikipedia)}" target="_blank" rel="noopener">Wikipedia</a>`);
  for (const r of ideo.furtherReading || []) {
    if (r.url !== ideo.wikipedia) links.push(`<a href="${esc(r.url)}" target="_blank" rel="noopener">${esc(r.title)}</a>`);
  }
  if (ideo.audited) links.push(`<a href="${REPO}/blob/main/audits/profiles/${esc(ideo.id)}.json" target="_blank" rel="noopener">How this profile was researched</a>`);
  return links.length ? `<p class="read-more small"><span class="muted">Read more:</span> ${links.join('<span class="muted"> · </span>')}</p>` : "";
}

// `links: false` leaves the reading links to the caller (the results page puts them with the ideology's profile, lower down).
function aboutIdeology(ideo, { links = true } = {}) {
  return (ideo.summary ? `<p>${esc(ideo.summary)}</p>` : "") + relatedLine(ideo) + (links ? readMore(ideo) : "");
}

// Ideologies whose positions can't be told apart from this one (scripts/build.js).
function relatedLine(ideo) {
  if (!ideo.related || !ideo.related.length) return "";
  const names = ideo.related.map((r) => r.wikipedia
    ? `<a href="${esc(r.wikipedia)}" target="_blank" rel="noopener">${esc(r.name)}</a>` : esc(r.name));
  return `<p class="small muted">Holds the same positions as ${names.join(", ")}.</p>`;
}

// The description with the Wikipedia article's lead image beside it (when it has a free one), for
// the places that show one ideology in full: the results' top match and the ideology page.
function aboutWithImage(ideo, opts) {
  const im = ideo.image;
  if (!im) return aboutIdeology(ideo, opts);
  return `<div class="with-figure"><figure class="ideo-figure">
      <img src="${esc(im.url)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer">
      <figcaption class="credit">Image: ${esc(im.artist)}, <a href="${esc(im.source)}" target="_blank" rel="noopener">${esc(im.license)}</a>, via Wikimedia Commons</figcaption>
    </figure>${aboutIdeology(ideo, opts)}</div>`;
}

// Pass `shared` (decoded answers) to show someone else's result from a link.
// The share of ideologies on the same side of a statement as an answer (agree or disagree).
const sideShares = new Map();
function sideShare(q, a) {
  const key = `${q}:${Math.sign(a)}`;
  if (!sideShares.has(key)) sideShares.set(key, model.ideologies.filter((i) => Math.sign(i.profile[q]) === Math.sign(a)).length / model.ideologies.length);
  return sideShares.get(key);
}

// How many of `list` (ideologies or people) hold answer a to statement q at least as strongly, as a share of those that
// take a side on it, so "strongly agree" is compared with "strongly agree" alone and "agree" with both. `side`: the
// share on the same side at any strength. Null when none take a side. No minimum of them (Brandon, 2026-12-31): few
// answers rest on a handful, and a quarter of the list, tried first, hid about two thirds of the least shared ones.
// Both counts are shown beside the share.
function shareHolding(list, q, a) {
  let on = 0, same = 0, taking = 0;
  for (const x of list) {
    const v = x.profile[q];
    if (!v) continue;
    taking++;
    if (Math.sign(v) !== Math.sign(a)) continue;
    same++;
    if (Math.abs(v) >= Math.abs(a)) on++;
  }
  return taking ? { on, taking, share: on / taking, side: same / taking } : null;
}

function showResults(shared = null) {
  const given = shared || lastAnswers;
  // No result until the answers give every line a finite bar (isPlaced): your own go back to the test;
  // a shared link that short says so.
  if (!isPlaced(model, given)) {
    if (!shared) { lastAnswers = null; go("#/test"); return; }
    $("results").innerHTML = `<section><h1>Not enough answers yet</h1><p>These answers don't place anyone on every dividing line yet, so there is no result to show. <a href="#/test">Take the test →</a></p></section>`;
    setHeaderAction("take");
    return;
  }
  const { you, ranked } = match(model, given);
  const top = ranked[0];
  // More questions are left when the quiz stopped early (it settled, or you chose to see results):
  // "Answer more questions" goes back to the next one, and the result sharpens as you answer. Once the
  // quiz has said you're done the page stops inviting it (more answers barely change anything), though
  // the header's "Answer more" stays for anyone who wants to.
  const progress = order.length ? { order, position, opened } : load();
  // "No opinion" counts as an answer: every statement shown except the last one, if it's still
  // waiting, and any opened from a link and left unanswered. Share links can't tell a skip from a statement never asked, so shared results count only
  // the answers with a side.
  const pending = progress && progress.position < progress.order.length && given[progress.order.at(-1)] === null;
  const answered = !shared && progress
    ? progress.order.filter((j, k) => !progress.opened.has(j) && !(pending && k === progress.order.length - 1)).length
    : given.filter((a) => a !== null).length;
  const done = placementProgress(model, given) >= 1;
  const moreLeft = !shared && !!progress && progress.position < progress.order.length;
  const canContinue = moreLeft && !done;
  // A shared link holds every answer, so its owner (on another device, or after clearing the browser)
  // can pick the test up from it.
  const canResume = !!shared && !!nextQuestion(model, shared, new Set(shared.flatMap((a, j) => (a === null ? [] : [j]))));
  const R = $("results");
  const You = shared ? "They" : "You";
  const you_ = shared ? "they" : "you";
  const your = shared ? "their" : "your";

  const answeredDiffs = (ideo) => given
    .map((a, q) => (a === null || ideo.profile[q] == null ? null : { q, a, t: ideo.profile[q], gap: Math.abs(a - ideo.profile[q]) }))
    .filter(Boolean);
  const diffs = answeredDiffs(top);
  // Shared positions most ideologies also hold (state healthcare, secular government) say little about
  // why this one matched, so the ones fewest ideologies share come first; strength breaks ties.
  // Twice as many agreements as disagreements are listed: each disagreement takes two lines (yours and
  // theirs), so equal counts made the disagreements look twice as many. The headings give the totals.
  // Agreeing means taking the same side (agree or disagree, at any strength) and parting ways the
  // opposite side; "mixed" on either side is neither. Requiring the exact strength to agree, while any
  // two-notch gap counted as parting ways, made agreements look rarer than they are.
  const agreeAll = diffs.filter((d) => d.a !== 0 && Math.sign(d.a) === Math.sign(d.t));
  const agree = agreeAll.slice()
    .sort((x, y) => sideShare(x.q, x.a) - sideShare(y.q, y.a) || x.gap - y.gap || Math.abs(y.a) - Math.abs(x.a)).slice(0, 8);
  // Biggest gaps first; among equal gaps, the ideology's more distinctive positions.
  const apartOrder = (x, y) => y.gap - x.gap || sideShare(x.q, x.t) - sideShare(y.q, y.t);
  const disagreeAll = diffs.filter((d) => d.a * d.t < 0);
  const disagree = disagreeAll.slice().sort(apartOrder).slice(0, 4);
  const statements = (n) => `${n} statement${n === 1 ? "" : "s"}`;
  const showing = (listed, all) => (listed.length < all.length ? `<p class="muted small">Showing ${listed.length} of ${all.length}.</p>` : "");
  // Ideologies showing the same percentage as the top one: to the reader they are a tie, so the page
  // says the result sits between them rather than implying one clear winner.
  const tied = ranked.filter((r) => pct(r.similarity) === pct(top.similarity));
  const listNames = (rs) => rs.map((r) => `<strong>${esc(r.name)}</strong>`).join(", ").replace(/, ([^,]*)$/, " and $1");
  const topPeople = typeof PEOPLE !== "undefined" && PEOPLE.length
    ? matchPeople(model, given, PEOPLE.map((p) => ({ ...p, profile: p.profile.slice(0, QUESTIONS.length) }))).slice(0, 1) : [];

  // Your own results link each position to the test; someone else's shared result doesn't.
  const linkKey = (ideo) => (shared ? null : `i:${ideo.id}`);
  const others = ranked.slice(1, 7).map((r) => {
    const apart = answeredDiffs(r).filter((d) => d.gap >= 2).sort(apartOrder).slice(0, 2);
    return `
      <li><details>
        <summary><span class="match-name">${ideologyIcon(r)}${esc(r.name)}</span><span class="bar"><span style="width:${pct(r.similarity)}"></span></span><span class="mono">${pct(r.similarity)}</span></summary>
        <div class="match-body">
          ${aboutIdeology(r)}
          ${beliefSection(r, 4, "h4")}
          <p><a class="more-link" href="${ideologyHref(r.id)}">Full page for ${esc(r.name)} →</a></p>
          ${apart.length ? `<h4>Where ${you_} differ most</h4><ul class="iconed">${apart.map((d) =>
            versus(QUESTIONS[d.q], d.a, d.t, You, r.name, linkKey(r))).join("")}</ul>` : ""}
        </div>
      </details></li>`;
  }).join("");

  // What sets you apart (Brandon, 2026-11-14): the same answers and figures as the detailed share card, so each one on
  // the card can be found and opened here (2026-12-31).
  // The rest that few of both share are under "Show more".
  const apart = detailedApart({ given }, Infinity), CARD_ROWS = detailedApart({ given }).length;
  // Roles are written out because the phone layout restyles the table as a grid, and Safari then drops them.
  const apartTable = (rows) => `
      <table class="apart" role="table">
        <thead role="rowgroup"><tr role="row"><th scope="col" role="columnheader"><span class="visually-hidden">Answer</span></th><th scope="col" role="columnheader">Ideologies</th><th scope="col" role="columnheader">People</th></tr></thead>
        <tbody role="rowgroup">${rows.map((d) => `<tr role="row"><td role="cell"><span class="apart-answer">${topicIcon(QUESTIONS[d.q])}<span>${isStrong(d.a) ? `<strong>${STRONGLY}</strong>` : ""}${statementLink(QUESTIONS[d.q], stance(QUESTIONS[d.q], d.a).text, shared ? null : [])}</span></span></td>${[d.ideologies, d.people].map((s, k) => `<td role="cell"><span class="apart-label" aria-hidden="true">${k ? "People" : "Ideologies"}</span>${pct(s.share)}<span class="apart-count">${s.on} of ${s.taking}</span></td>`).join("")}</tr>`).join("")}</tbody>
      </table>`;
  const apartSection = apart.length ? `
    <section>
      <h2>What sets ${shared ? "them" : "you"} apart</h2>
      <p class="muted small">${shared ? "Their" : "Your"} least common answers, and how many of the Atlas's ideologies and people agree at least as strongly, out of those that take a side.</p>
      ${apartTable(apart.slice(0, CARD_ROWS))}
      ${apart.length > CARD_ROWS ? `<details class="apart-more"><summary>Show ${apart.length - CARD_ROWS} more</summary>${apartTable(apart.slice(CARD_ROWS))}</details>` : ""}
    </section>` : "";

  // Opposites (Brandon, 2026-11-14): the ideology and the person furthest away on the dividing lines, each with
  // the statements where the answers are furthest apart.
  const opposite = ranked[ranked.length - 1];
  const oppositePerson = typeof PEOPLE !== "undefined" && PEOPLE.length
    ? matchPeople(model, given, PEOPLE.map((p) => ({ ...p, profile: p.profile.slice(0, QUESTIONS.length) }))).at(-1) : null;
  const oppositeItem = (name, glyph, sim, diffsOf, href, key) => {
    const apart = diffsOf.filter((d) => d.gap >= 2).sort(apartOrder).slice(0, 3);
    return `
      <li><details>
        <summary><span class="match-name">${glyph}${esc(name)}</span><span class="bar"><span style="width:${pct(sim)}"></span></span><span class="mono">${pct(sim)}</span></summary>
        <div class="match-body">
          ${apart.length ? `<h4>Where ${you_} differ most</h4><ul class="iconed">${apart.map((d) =>
            versus(QUESTIONS[d.q], d.a, d.t, You, name, key)).join("")}</ul>` : ""}
          <p><a class="more-link" href="${href}">Full page for ${esc(name)} →</a></p>
        </div>
      </details></li>`;
  };
  const oppositesSection = `
    <section>
      <h2>${shared ? "Their" : "Your"} opposites</h2>
      <p class="muted small">The ideology and the figure furthest from ${shared ? "this person" : "you"}.</p>
      <ul class="matches">
        ${oppositeItem(opposite.name, ideologyIcon(opposite), opposite.similarity, answeredDiffs(opposite), ideologyHref(opposite.id), linkKey(opposite))}
        ${oppositePerson ? oppositeItem(oppositePerson.name, avatar(oppositePerson), oppositePerson.similarity, answeredDiffs(oppositePerson), personHref(oppositePerson.id), shared ? null : `p:${oppositePerson.id}`) : ""}
      </ul>
    </section>`;

  R.innerHTML = `
    ${shared ? `<div class="shared-banner"><span>You're viewing someone's shared result.</span><button class="primary" id="own-test">Take the test yourself</button></div>` : ""}
    <div class="verdict tinted" style="${flagTint(top)}">
      <span class="eyebrow">${shared ? "Their" : "Your"} closest ideology${done ? "" : " so far"} · ${pct(top.similarity)} match · based on ${answered} answers</span>
      <h1 class="name">${esc(top.name)}</h1>
      ${tied.length > 1 ? `<p>${shared ? "They are" : "You're"} equally close to ${tied.length} ideologies: ${listNames(tied.slice(0, 5))}${tied.length > 5 ? ` and ${tied.length - 5} more` : ""}. ${shared ? "Their" : "Your"} views sit between them; ${esc(top.name)} is listed first only by a hair.${canContinue ? ` <a href="#/test">Answer more questions</a> to tell them apart.` : ""}</p>` : ""}
      <p class="muted small">Match percentages measure how close ${your} views are on the dividing lines, not how many answers ${you_} share. Even quite different views can get a high match, so look at where ${you_} agree and differ below.</p>
      <div class="row verdict-actions">
        <a class="more-link" href="${ideologyHref(top.id)}">Explore ${esc(top.name)} in detail →</a>
      </div>
      ${aboutWithImage(top, { links: false })}
    </div>
    ${topPeople.length ? `<a class="hero-person" href="${personHref(topPeople[0].id)}">
        ${avatar(topPeople[0], 88)}
        <span class="stack-tight">
          <span class="eyebrow">Closest public figure</span>
          <span class="hero-person-name">${esc(topPeople[0].name)}</span>
          ${topPeople[0].role ? `<span class="muted small">${esc(topPeople[0].role)}</span>` : ""}
        </span>
        <span class="hero-person-pct">${pct(topPeople[0].similarity)}<span class="muted small"> match</span></span>
      </a>` : ""}
    ${shared ? "" : `<div class="keep-result">
      <p><strong>Keep your result.</strong> It's saved in this browser only. Copy your link to come back to it from anywhere. Anyone with the link can see all your answers.</p>
      <div class="row"><button class="primary" id="copy-link-top">Copy your link</button><a class="btn" href="#share" id="to-share">Share your result <span aria-hidden="true">↓</span></a><span class="muted" id="keep-status" role="status"></span></div>
    </div>`}

    <section>
      <h2>Why ${you_} matched</h2>
      ${agreeAll.length || disagreeAll.length ? `<div class="diffs">
        ${agreeAll.length ? `<div class="stack"><h3>${disagreeAll.length ? `${You} agree on ${statements(agreeAll.length)}`
          : `${You} agree on ${agreeAll.length > 1 ? "all " : ""}${statements(agreeAll.length)} where ${shared ? "" : "you "}both take a side`}</h3>${showing(agree, agreeAll)}<ul class="iconed">${agree.map((d) => `<li>${topicIcon(QUESTIONS[d.q])}<span>${statementLink(QUESTIONS[d.q], stance(QUESTIONS[d.q], d.a).text, linkKey(top))}</span></li>`).join("")}</ul></div>` : ""}
        ${disagreeAll.length ? `<div class="stack"><h3>${You} part ways on ${statements(disagreeAll.length)}</h3>${showing(disagree, disagreeAll)}<ul class="iconed">${disagree.map((d) => versus(QUESTIONS[d.q], d.a, d.t, You, top.name, linkKey(top))).join("")}</ul></div>` : ""}
      </div>` : `<p>${You} and ${esc(top.name)} haven't taken a side on any of the same statements.</p>`}
      ${shared ? "" : `<div class="row"><a class="btn" href="${compareHref("me", `i:${top.id}`)}">Full comparison with ${esc(top.name)}</a><a class="btn" href="#/compare">Compare with anyone</a></div>`}
    </section>

    ${apartSection}

    <section>
      <h2>Where ${you_} stand</h2>
      <p>The Atlas finds dividing lines by looking at how the ideologies answer. The ${REAL_LINES} below account for about ${pct(model.components.slice(0, REAL_LINES).reduce((sum, c) => sum + c.share, 0))} of how ideologies differ.</p>
      <p class="axis-key muted small"><span><svg width="10" height="10" viewBox="0 0 10 10" aria-hidden="true"><circle cx="5" cy="5" r="4" fill="${POINT}" opacity="0.6"></circle></svg> an ideology</span><span>${bandSwatch("var(--accent)")} ${your} likely range</span><span><span class="bar line-weight" aria-hidden="true"><span style="width:60%"></span></span> how much the line divides ideologies</span></p>
      <div id="axes"></div>
    </section>

    <section>
      <h2>Other close matches</h2>
      <p class="muted small">Tap one to see what it stands for and where ${you_} differ.</p>
      <ul class="matches">${others}</ul>
    </section>

    ${typeof PEOPLE !== "undefined" && PEOPLE.length ? `
    <section>
      <h2>People who think like ${shared ? "them" : "you"}</h2>
      <ul class="matches">${matchPeople(model, given, PEOPLE).slice(0, 5).map((p) => `
        <li><details>
          <summary><span class="match-name">${avatar(p)}${esc(p.name)}</span><span class="bar"><span style="width:${pct(p.similarity)}"></span></span><span class="mono">${pct(p.similarity)}</span></summary>
          <div class="match-body">${personBody(p)}<p class="muted small">${sharedAnswersLine(given, p.profile, you_)}</p>
            <p><a class="more-link" href="${personHref(p.id)}">Full page for ${esc(p.name)} →</a></p></div>
        </details></li>`).join("")}
      </ul>
    </section>` : ""}

    ${oppositesSection}

    ${top.beliefs.length ? `<section>
      <h2>What ${top.name} stands for</h2>
      ${beliefList(top)}
    </section>` : ""}

    ${keyFiguresAndWorks(top)}
    ${readMore(top)}

    <section>
      <h2>The map</h2>
      <figure>
        <div class="row map-pickers">
          <span class="map-picker"><label for="result-across">Across</label><select id="result-across" class="across"></select></span>
          <span class="map-picker"><label for="result-up">Up</label><select id="result-up" class="up"></select></span>
          <span class="map-picker"><label for="result-show">Show</label><select id="result-show" class="show"></select></span>
        </div>
        <svg id="result-map" class="chart" viewBox="0 0 640 520" role="img" aria-label="Map of the ideologies on two dividing lines"></svg>
        <figcaption class="map-note"></figcaption>
      </figure>
      <div class="pick" id="result-pick" hidden></div>
    </section>

    <section id="share">
      <h2 tabindex="-1">${shared ? "Share this result" : "Share your result"}</h2>
      <p>Anyone with the link can open this result and see every answer. The link contains only ${your} answers.</p>
      <div class="share-link">
        <input id="share-url" readonly aria-label="Link to ${your} result">
        <button class="primary" id="copy-link">Copy link</button>
        <button id="native-share" hidden>Share…</button>
      </div>
      <span class="muted" id="share-status" role="status"></span>
      <fieldset class="card-kind">
        <legend class="visually-hidden">Image</legend>
        <label><input type="radio" name="card-kind" value="detailed" checked><span>Detailed card</span></label>
        <label><input type="radio" name="card-kind" value="short"><span>Short card</span></label>
      </fieldset>
      <p class="card-note" id="card-note">${CARD_ROWS ? `Shows ${CARD_ROWS} of ${your} answers. To share none of them, use the` : "For a simpler image, use the"} <button class="link" id="to-short">short card</button>.</p>
      <figure class="card-figure">
        <a id="card-open" target="_blank"><canvas id="card" class="card-preview" width="1080" height="1350" aria-label="Shareable image of ${your} result"></canvas></a>
        <figcaption class="card-actions">
          <span class="card-status"><span class="muted small">Tap the card to see it full size.</span> <span id="card-status" role="status"></span></span>
          <button id="save-image">Save image</button>
          <button id="share-image" hidden>Share image…</button>
        </figcaption>
      </figure>
      <p class="support-line">Enjoyed it? The test is free, ad-free and doesn't track you. <a href="https://ko-fi.com/sibshops" target="_blank" rel="noopener">Support it on Ko-fi ♥</a></p>
    </section>

    <p class="muted small"><a href="#/about">Read about the method and sources</a></p>

    <div class="row">${canContinue ? `<a class="btn primary" href="#/test">Answer more questions</a>` : ""}<button class="${shared || canContinue ? "" : "primary"}" id="retake">${shared ? "Take the test yourself" : "Take it again"}</button>${canResume ? `<button id="continue-shared">Continue from these answers</button>` : ""}</div>
  `;

  const axesBox = $("axes");
  const youSpread = lineSpread(model, given);
  const resultAxis = (i) => {
    const ax = describeAxis(model, i, QUESTIONS);
    const L = lineInfo(i);
    const pos = stripPos(i);
    const { marks, notes } = rangeMarks(i, [{ x: you[i], sd: youSpread[i], who: shared ? "Their range" : "Your range" }]);
    return `<div class="axis">
      <div class="axis-head"><h3>${lineTitle(L)}</h3>${weightBar(i)}</div>
      <svg viewBox="0 0 600 34" style="width:100%;height:auto;display:block" aria-hidden="true">
        ${TRACK}
        ${lineDots(i).map((d) => `<path d="${shapePath(styleOf(d).shape, pos(d.scores[i]), 17, 4)}" fill="${colorOf(d)}" opacity="0.45"><title>${esc(d.name)}</title></path>`).join("")}
        ${marks}
      </svg>
      ${notes}${rangeText(i, you[i], youSpread[i], shared ? "Their" : "Your")}
      <details><summary>What divides the two sides?${L.unnamed ? "" : `<span class="visually-hidden"> ${esc(L.low)} and ${esc(L.high)}</span>`}</summary>
        ${lineSides(L, ax.cluster, !shared)}
      </details>
    </div>`;
  };
  axesBox.innerHTML = Array.from({ length: REAL_LINES }, (_, i) => resultAxis(i)).join("");

  const near = new Set(ranked.slice(0, 8).map((r) => r.name));
  const simById = new Map(ranked.map((r) => [r.id, r.similarity]));
  // People closest to you are named when people are shown; a tapped person shows their match.
  const peopleRanked = PEOPLE_LIST.length ? matchPeople(model, given, PEOPLE_LIST) : [];
  const personSim = new Map(peopleRanked.map((p) => [p.id, p.similarity]));
  mountMap($("result-map").closest("figure"), { you, highlight: top.name, labels: model.ideologies.length > 25 ? near : null,
    peopleLabels: new Set(peopleRanked.slice(0, 6).map((p) => p.id)),
    onPick: (item, kind) => (kind === "person"
      ? personPickCard($("result-pick"), item, { similarity: personSim.get(item.id), onClose: () => $("result-map").unpick() })
      : pickCard($("result-pick"), item, { similarity: simById.get(item.id), onClose: () => $("result-map").unpick() })),
    onUnpick: () => { $("result-pick").hidden = true; } },
    { extraNote: `Nearby dots have similar positions on these two lines.` });

  const fresh = () => {
    if (shared) history.replaceState(null, "", `${location.pathname}#/test`);
    else clearSaved();
    order = [];
    lastAnswers = null;
    go("#/test");
  };
  $("retake").addEventListener("click", fresh);
  if (shared) $("own-test").addEventListener("click", fresh);
  if (canResume) $("continue-shared").addEventListener("click", () => {
    if (load() && !confirm("This replaces the answers saved in this browser. Continue?")) return;
    answers = shared.slice();
    order = answers.flatMap((a, j) => (a === null ? [] : [j]));
    position = order.length;
    opened = new Set();
    order.push(nextQuestion(model, answers, new Set(order)).q);
    save();
    lastAnswers = null;
    history.replaceState(null, "", `${location.pathname}#/test`);
    route();
  });
  setUpSharing(given, ranked, you, shared, answered);
  setHeaderAction(shared ? "take" : moreLeft ? "more" : "none");
}

// About page: one row per real dividing line with its name, a bar scaled to the biggest line and its share.
// HTML rather than a chart, so the names and numbers stay readable on a phone.
function listLineSizes(box) {
  const max = maxShare();
  // One decimal under 10%, so the small lines don't all read "1%".
  const share = (x) => (x < 0.1 ? `${(x * 100).toFixed(1)}%` : pct(x));
  box.innerHTML = `<ol class="line-sizes">${model.components.slice(0, REAL_LINES).map((c, i) => `<li><span class="ls-name">${i + 1}. ${esc(lineInfo(i).name)}</span>` +
    `<span class="bar" aria-hidden="true"><span style="width:${pct(c.share / max)}"></span></span>` +
    `<span class="ls-pct">${share(c.share)}</span></li>`).join("")}</ol>`;
  // What the percentages mean, in plain words; the total says why they don't add up to 100%.
  const total = model.components.slice(0, REAL_LINES).reduce((t, c) => t + c.share, 0);
  $("line-sizes-note").textContent = `Each percentage shows how much of the disagreement between ideologies that line explains. ` +
    `Together these lines explain about ${pct(total)}.`;
}

// ---------- Sharing ----------

// Shared results get it too, so a link from before a scoring change can be turned into a fresh image.
let cardUrls = []; // the pictures behind the current results page's cards, let go when the next one is drawn
function setUpSharing(given, ranked, you, shared, answered) {
  cardUrls.forEach((u) => URL.revokeObjectURL(u)); cardUrls = [];
  const url = shareUrl(given);
  const status = $("share-status");
  $("share-url").value = url;
  // The button under the verdict jumps to the Share section (the hash is the router's, so scroll instead).
  if (!shared) $("to-share").addEventListener("click", (e) => {
    e.preventDefault();
    $("share").scrollIntoView({ behavior: matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth" });
    $("share").querySelector("h2").focus({ preventScroll: true });
  });
  // The phone's share sheet, where the browser has one.
  if (navigator.share) {
    const btn = $("native-share");
    btn.hidden = false;
    btn.addEventListener("click", () => navigator.share({ title: `${shared ? "Closest" : "My closest"} political ideology: ${ranked[0].name}`, url }).catch(() => {}));
  }

  if (!shared) $("copy-link-top").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url);
      $("keep-status").textContent = "Link copied. Bookmark it or save it somewhere.";
    } catch {
      $("share").scrollIntoView(); // not the hash: that is the router's, and an unknown one opens the front page
      $("share-url").select();
      status.textContent = "Press Ctrl+C (or ⌘C) to copy the selected link.";
    }
  });
  $("copy-link").addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(url);
      status.textContent = "Link copied.";
    } catch {
      $("share-url").select();
      status.textContent = "Press Ctrl+C (or ⌘C) to copy the selected link.";
    }
  });

  // Two images: the detailed card, which shows the few answers that set the taker apart, and the short one, readable in a
  // feed and without any answers. The detailed one comes first, since people liked it more but didn't find it; its note
  // says it shows answers and links to the short one (Brandon, 2027-01-01).
  const canvas = $("card"), shareBtn = $("share-image"), saveBtn = $("save-image"), open = $("card-open"), cardStatus = $("card-status");
  const cardResult = { ranked, you, spread: lineSpread(model, given), people: cardPeople(given), answered };
  const slug = ranked[0].name.toLowerCase().replace(/[^a-z]+/g, "-");
  const KINDS = {
    short: { file: `political-ideology-${slug}.png`,
      draw: (c) => drawShareCard(c, cardResult), alt: () => shareCardAlt(cardResult) },
    detailed: { file: `political-ideology-${slug}-detailed.png`,
      draw: (c) => drawDetailedCard(c, detailedResult()), alt: () => detailedCardAlt(detailedResult()) },
  };
  let details = null;
  const detailedResult = () => (details = details || { ...cardResult, given,
    oppositePerson: PEOPLE_LIST.length ? matchPeople(model, given, PEOPLE_LIST).at(-1) : null });
  // Each kind is drawn once, on its own canvas, then copied to the one on the page, so switching quickly can't mix them.
  // Text fields saying where the image came from (the site, not the answers); most platforms strip them on upload.
  const made = {};
  const make = (kind) => (made[kind] = made[kind] || (async () => {
    const c = document.createElement("canvas");
    await KINDS[kind].draw(c);
    const blob = await pngWithText(c, {
      Title: `${ranked[0].name}: closest political ideology`,
      Description: `Political Ideology Atlas result. Take the test at ${location.origin}`,
      URL: location.origin,
    }, KINDS[kind].alt());
    const url = canvas.isConnected ? URL.createObjectURL(blob) : null; // null: the page has moved on
    if (url) cardUrls.push(url);
    return { canvas: c, blob, url, files: [new File([blob], KINDS[kind].file, { type: "image/png" })] };
  })());
  let kind = "detailed", ready = null;
  const show = async (k) => {
    kind = k; ready = null; shareBtn.disabled = saveBtn.disabled = true;
    open.style.visibility = "hidden"; // the other card never shows under this one's tab and note
    $("card-note").hidden = k !== "detailed";
    open.removeAttribute("href");
    const m = await make(k);
    if (kind !== k || !canvas.isConnected) return; // another tab, or the page now shows another result
    canvas.width = m.canvas.width; canvas.height = m.canvas.height;
    canvas.getContext("2d").drawImage(m.canvas, 0, 0);
    canvas.setAttribute("role", "img"); canvas.setAttribute("aria-label", KINDS[k].alt());
    open.href = m.url;
    // The file is made ahead: Safari only opens the share sheet straight from the tap.
    ready = m; shareBtn.disabled = saveBtn.disabled = false;
    open.style.visibility = "";
    shareBtn.hidden = !(navigator.canShare && navigator.canShare({ files: m.files }));
  };
  document.querySelectorAll('input[name="card-kind"]').forEach((r) => r.addEventListener("change", () => { cardStatus.textContent = ""; show(r.value); }));
  $("to-short").addEventListener("click", () => {
    const tab = document.querySelector('input[name="card-kind"][value="short"]');
    tab.click();
    tab.focus({ preventScroll: true }); // the link is hidden with its note
  });
  show("detailed");
  // The phone's share sheet with the image and a line of text the app pre-fills (the site, not the answers).
  const text = `${shared ? "" : "I got "}${ranked[0].name} on ${location.origin}`; // the scheme makes chat apps link it
  shareBtn.addEventListener("click", () => { if (ready) navigator.share({ files: ready.files, text }).catch(() => {}); });
  saveBtn.addEventListener("click", async () => {
    const k = kind, a = document.createElement("a"), { url } = await make(k);
    if (!url) return;
    a.href = url;
    a.download = KINDS[k].file;
    a.click();
    cardStatus.textContent = "Image saved.";
  });
}

// The canvas as a PNG with iTXt chunks (UTF-8 text: names like Marxism–Leninism) inserted after the IHDR chunk.
// Alt text goes in XMP's IPTC accessibility field, the one standard place an image file carries it.
async function pngWithText(canvas, fields, alt) {
  if (alt) fields = { ...fields, "XML:com.adobe.xmp": `<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#">`
    + `<rdf:Description rdf:about="" xmlns:Iptc4xmpCore="http://iptc.org/std/Iptc4xmpCore/1.0/xmlns/"><Iptc4xmpCore:AltTextAccessibility>`
    + `<rdf:Alt><rdf:li xml:lang="x-default">${esc(alt)}</rdf:li></rdf:Alt></Iptc4xmpCore:AltTextAccessibility></rdf:Description></rdf:RDF></x:xmpmeta>` };
  const png = new Uint8Array(await (await new Promise((done) => canvas.toBlob(done, "image/png"))).arrayBuffer());
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    for (let k = 0; k < 8; k++) n = n & 1 ? 0xedb88320 ^ (n >>> 1) : n >>> 1;
    return n >>> 0;
  });
  const chunks = Object.entries(fields).map(([key, value]) => {
    const data = new TextEncoder().encode(`${key}\0\0\0\0\0${value}`); // uncompressed, no language or translated keyword
    const chunk = new Uint8Array(12 + data.length);
    const view = new DataView(chunk.buffer);
    view.setUint32(0, data.length);
    chunk.set([105, 84, 88, 116], 4); // "iTXt"
    chunk.set(data, 8);
    let crc = 0xffffffff;
    for (const b of chunk.subarray(4, 8 + data.length)) crc = crcTable[(crc ^ b) & 0xff] ^ (crc >>> 8);
    view.setUint32(8 + data.length, (crc ^ 0xffffffff) >>> 0);
    return chunk;
  });
  const ihdrEnd = 8 + 25; // signature, then IHDR (4 length + 4 type + 13 data + 4 CRC)
  return new Blob([png.subarray(0, ihdrEnd), ...chunks, png.subarray(ihdrEnd)], { type: "image/png" });
}

// The card uses a fixed light palette: it's an image that gets posted elsewhere, not page UI.
const CARD = { bg: "#eef1f4", surface: "#ffffff", ink: "#17202b", muted: "#3f4a57", line: "#d3d9e1", accent: "#1f6f78", accent2: "#8a3b6b", point: "#5b6776" };
// Fills an ideology's icon (ICONS in data.js, scripts/icons.js) into the square of side `size` at (x, y); one
// without an icon gets the default one.
function drawIcon(ctx, ideo, x, y, size, color) {
  const icon = ICONS[ideo.icon] || ICONS.default, [bx, by, bs] = icon.box;
  ctx.save(); ctx.translate(x, y); ctx.scale(size / bs, size / bs); ctx.translate(-bx, -by);
  ctx.fillStyle = color;
  for (const d of icon.d) ctx.fill(new Path2D(d), "evenodd");
  ctx.restore();
}

// An ideology's traditional color for marks on the card: its first color that stands out against the
// light background (3:1, the usual minimum for graphics), else its darkest one darkened until it does.
// Ideologies without colors keep the neutral point color.
function cardColor(ideo) {
  const colors = ideo && ideo.flag ? ideo.flag.colors.map((c) => c.hex) : [];
  if (!colors.length) return CARD.point;
  const rgb = (hex) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
  const lum = (c) => c.map((v) => { v /= 255; return v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4; })
    .reduce((s, v, i) => s + v * [0.2126, 0.7152, 0.0722][i], 0);
  const limit = (lum(rgb(CARD.bg)) + 0.05) / 3 - 0.05;
  // Prefer real colors over neutral shades (grey, black, white) when an ideology has both.
  const sat = (c) => { const mx = Math.max(...c), mn = Math.min(...c); return mx === mn ? 0 : (mx - mn) / (255 - Math.abs(mx + mn - 255)); };
  const vivid = colors.filter((h) => sat(rgb(h)) >= 0.15);
  const pool = vivid.length ? vivid : colors;
  let c = rgb(pool.find((h) => lum(rgb(h)) <= limit) || pool.reduce((a, b) => (lum(rgb(b)) < lum(rgb(a)) ? b : a)));
  while (lum(c) > limit) c = c.map((v) => Math.round(v * 0.9));
  return `rgb(${c.join(", ")})`;
}
// The globe mark's three meridians (brand colors, as in the header logo).
const LOGO = { left: "#C2185B", center: "#A67C00", right: "#1565C0" };
const CARD_FONTS = { display: '"Bricolage Grotesque", "Segoe UI", sans-serif', body: '"Source Serif 4", Georgia, serif', mono: '"IBM Plex Mono", monospace' };

// The site's globe mark (as in the header), drawn at (x, y) top-left with the given size.
function drawGlobe(ctx, x, y, size) {
  ctx.save();
  ctx.translate(x, y); ctx.scale(size / 28, size / 28);
  ctx.lineCap = "butt";
  const line = (d, color, width, alpha = 1) => {
    ctx.globalAlpha = alpha; ctx.strokeStyle = color; ctx.lineWidth = width; ctx.stroke(new Path2D(d)); ctx.globalAlpha = 1;
  };
  ctx.save();
  ctx.clip(new Path2D("M25.5 14A11.5 11.5 0 1 1 2.5 14A11.5 11.5 0 1 1 25.5 14")); // keep the meridians' ends inside the outline
  line("M2.5 14H25.5", CARD.muted, 1.2, 0.6);
  line("M14 2.5A6.5 11.5 0 0 0 14 25.5", LOGO.left, 2.2);
  line("M14 2.5V25.5", LOGO.center, 2.2);
  line("M14 2.5A6.5 11.5 0 0 1 14 25.5", LOGO.right, 2.2);
  ctx.restore();
  line("M25.5 14A11.5 11.5 0 1 1 2.5 14A11.5 11.5 0 1 1 25.5 14", CARD.ink, 2); // outline last
  ctx.restore();
}

function fitText(ctx, text, maxWidth, size, weight, family) {
  do ctx.font = `${weight} ${size}px ${family}`;
  while (ctx.measureText(text).width > maxWidth && --size > 24);
}

function wrapText(ctx, text, x, y, maxWidth, lineHeight) {
  let line = "";
  for (const word of text.split(" ")) {
    if (line && ctx.measureText(`${line} ${word}`).width > maxWidth) {
      ctx.fillText(line, x, y);
      line = word;
      y += lineHeight;
    } else line = line ? `${line} ${word}` : word;
  }
  ctx.fillText(line, x, y);
  return y + lineHeight;
}

// Portrait share image (1080x1350, the 4:5 size phones and social feeds show uncropped): the ideology
// name, the closest person as the hero, other matches and people, and where you stand.
// The landscape drawCard() remains for the generic link preview (og.png).
function loadPhoto(p) {
  return new Promise((resolve) => {
    if (!p || !p.image) return resolve(null);
    const img = new Image();
    img.onload = () => { img.logo = !!p.image.logo; resolve(img); };
    img.onerror = () => resolve(null);
    img.src = p.image.url;
  });
}

// Draws `img` to fill the box (cropping, biased toward the top where faces usually are).
// A photo fills its frame (cropped); a logo sits whole and centred on white.
function drawPhoto(ctx, img, x, y, w, h) {
  if (!img.logo) return drawCover(ctx, img, x, y, w, h);
  ctx.fillStyle = "#ffffff"; ctx.fillRect(x, y, w, h);
  const s = Math.min(w, h) * 0.62 / Math.max(img.width, img.height);
  ctx.drawImage(img, x + (w - img.width * s) / 2, y + (h - img.height * s) / 2, img.width * s, img.height * s);
}
function drawCover(ctx, img, x, y, w, h) {
  const scale = Math.max(w / img.width, h / img.height);
  const sw = w / scale, sh = h / scale;
  ctx.drawImage(img, (img.width - sw) / 2, Math.max(0, (img.height - sh) * 0.2), sw, sh, x, y, w, h);
}

function wrapLines(ctx, text, maxWidth, maxLines) {
  const words = String(text).split(/\s+/);
  const lines = [];
  let line = "";
  for (const w of words) {
    const next = line ? `${line} ${w}` : w;
    if (ctx.measureText(next).width > maxWidth && line) { lines.push(line); line = w; } else line = next;
  }
  if (line) lines.push(line);
  if (lines.length > maxLines) {
    lines.length = maxLines;
    let last = lines[maxLines - 1];
    // Cut between words; within one only when it is wider than the line by itself.
    while (ctx.measureText(`${last}…`).width > maxWidth && last.length > 1) last = last.includes(" ") ? last.slice(0, last.lastIndexOf(" ")) : last.slice(0, -1);
    last = last.replace(/(?<=\S)\s*\([^)]*$/, ""); // not ending inside a parenthesis
    lines[maxLines - 1] = `${last.replace(/[\s,;(–-]+$/, "").replace(/ (and|of|the|for|to|in|from)$/, "")}…`;
  }
  return lines;
}

// Like wrapLines, but also breaking after dashes: a name like "Marxism–Leninism–Maoism" has no spaces.
function breakLines(ctx, text, maxW, maxLines) {
  const parts = String(text).match(/[^\s–-]+[–-]?\s*/g) || [String(text)];
  const lines = [];
  let line = "";
  for (const part of parts) {
    if (line && ctx.measureText((line + part).trimEnd()).width > maxW) { lines.push(line.trimEnd()); line = part; } else line += part;
  }
  lines.push(line.trimEnd());
  if (lines.length > maxLines) {
    lines.length = maxLines;
    let last = lines[maxLines - 1];
    while (ctx.measureText(`${last}…`).width > maxW && last.length > 1) last = last.slice(0, -1);
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return lines;
}
// A name on one line or two, whichever sets it larger (one when equal), its font left set for drawing. `sizes` is the
// largest size for one line and for two; each shrinks until the whole name fits.
function nameFit(ctx, name, width, sizes, weight, family) {
  const fit = (n) => {
    for (let size = sizes[n - 1]; ; size--) {
      ctx.font = `${weight} ${size}px ${family}`;
      const lines = breakLines(ctx, name, width, n);
      if (size <= 16 || (lines.join("").replace(/\s/g, "") === name.replace(/\s/g, "") && lines.every((l) => ctx.measureText(l).width <= width))) return { size, lines };
    }
  };
  const one = fit(1), best = one.size === sizes[0] ? one : [one, fit(2)].reduce((a, b) => (b.size > a.size ? b : a));
  ctx.font = `${weight} ${best.size}px ${family}`;
  return best;
}

// A person's name in at most two lines, as large as fits (from `size` down), its font left set for drawing.
function nameLines2(ctx, name, width, size) {
  for (;; size--) {
    ctx.font = `700 ${size}px ${CARD_FONTS.display}`;
    const lines = wrapLines(ctx, name, width, Infinity);
    if (size <= 24 || (lines.length <= 2 && lines.every((l) => ctx.measureText(l).width <= width))) return wrapLines(ctx, name, width, 2);
  }
}
// A person's role in at most `room` px of height: smaller type (down to 20px) before any of it is cut, then without
// its last parts after a semicolon, as large as those fit, then cut between words.
function roleLines(ctx, role, width, room, size) {
  const fit = (text, cut) => {
    for (let s = size; ; s--) {
      ctx.font = `400 ${s}px ${CARD_FONTS.body}`;
      const lh = Math.round(s * 1.2), max = Math.max(1, Math.floor(room / lh) + 1), lines = wrapLines(ctx, text, width, Infinity);
      if (lines.length <= max) return { lh, lines };
      if (s <= 20) return cut ? { lh, lines: wrapLines(ctx, text, width, max) } : null;
    }
  };
  let text = role, found = fit(text);
  while (!found && text.includes(";")) { text = text.slice(0, text.lastIndexOf(";")); found = fit(text); }
  return found || fit(text, true);
}
// The photo in its frame, or the person's initials when there is none (as avatar() does on the page).
function drawFace(ctx, img, p, x, y, w, h) {
  if (img) return drawPhoto(ctx, img, x, y, w, h);
  ctx.fillStyle = CARD.line; ctx.fillRect(x, y, w, h);
  ctx.fillStyle = CARD.muted; ctx.font = `600 ${Math.round(Math.min(w, h) * 0.38)}px ${CARD_FONTS.display}`;
  ctx.textAlign = "center"; ctx.fillText(initials(p.name), x + w / 2, y + h / 2 + Math.min(w, h) * 0.13); ctx.textAlign = "left";
}

// ", tied with X" when others show the same percentage as the closest ideology.
function tiedWith(ranked) {
  const ties = ranked.slice(1).filter((r) => pct(r.similarity) === pct(ranked[0].similarity));
  return ties.length ? `, tied with ${ties.length === 1 ? ties[0].name : `${ties.length} others`}` : "";
}
// The line over the ideology's name, fullest first; a card takes the first that fits. It says when the match is a tie
// and with what (a bare "tied" left readers asking). Without room, the tie goes, never the number of answers: the next
// closest ideologies below show the same percentage (Brandon, 2027-01-01).
function cardKickers(result, withMatch) {
  const { ranked, subject, answered } = result, match = pct(ranked[0].similarity);
  const whose = `${subject ? `${subject.name}'s` : "Your"} closest ideology`;
  const tied = tiedWith(ranked), tie = tied ? [tied, ""] : [""];
  const count = !subject && answered != null ? [` · based on ${answered} answers`, ` · ${answered} answers`] : [""];
  return tie.flatMap((t) => count.map((c) => `${whose}${t}${withMatch ? ` · ${match} match` : ""}${c}`.toUpperCase()));
}
// Draws it: the fullest that fits, else the shortest in smaller type.
function drawKicker(ctx, result, withMatch, x, y, width, size) {
  const kickers = cardKickers(result, withMatch);
  const set = (s) => { ctx.font = `500 ${s}px ${CARD_FONTS.mono}`; };
  set(size);
  const text = kickers.find((k) => ctx.measureText(k).width <= width) || kickers.at(-1);
  while (ctx.measureText(text).width > width && size > 16) set(--size);
  ctx.fillText(text, x, y);
}

async function cardFonts() {
  try {
    await Promise.all([
      document.fonts.load(`700 72px ${CARD_FONTS.display}`),
      document.fonts.load(`400 24px ${CARD_FONTS.body}`),
      document.fonts.load(`400 18px ${CARD_FONTS.mono}`),
    ]);
  } catch {}
}
function cardWash(ctx, top, W, H) {
  // Background: neutral, with a soft wash of the top ideology's traditional colors (or its mark
  // color when it has none), blended corner to corner so the colors set a mood without being a flag,
  // and three large soft glows of the same colors, in the colors' own order.
  ctx.fillStyle = CARD.bg; ctx.fillRect(0, 0, W, H);
  const wash = top.flag && top.flag.colors.length ? top.flag.colors.map((x) => x.hex) : [cardColor(top)];
  const grad = ctx.createLinearGradient(0, 0, W, H);
  (wash.length === 1 ? [wash[0], wash[0]] : wash).forEach((col, i, all) => grad.addColorStop(i / (all.length - 1), col));
  ctx.globalAlpha = 0.16; ctx.fillStyle = grad; ctx.fillRect(0, 0, W, H);
  // Glows: top right, bottom left, lower right.
  [[W * 0.95, H * 0.08, W * 0.75], [W * 0.05, H * 0.95, W * 0.85], [W * 0.9, H * 0.7, W * 0.5]].forEach(([x, y0, r], i) => {
    const col = wash[i % wash.length], glow = ctx.createRadialGradient(x, y0, 0, x, y0, r);
    glow.addColorStop(0, col); glow.addColorStop(1, col.slice(0, 7) + "00");
    ctx.globalAlpha = 0.12; ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H);
  });
  ctx.globalAlpha = 1;
}

// `result.subject` ({ name }) draws a person's card: the labels speak about them instead of "you".
// What the share card shows, in words: the canvas's label for screen readers and the saved image's alt text.
// `shown`: how many people the card shows (the detailed one shows four).
function shareCardAlt(result, shown = 3) {
  const { ranked } = result, [top] = ranked, people = (result.people || []).slice(0, shown);
  const parts = [`${result.example ? "Example result card" : "Political Ideology Atlas result card"}${result.subject ? ` for ${result.subject.name}` : ""}.`,
    `Closest ideology: ${top.name}${tiedWith(ranked)}, ${pct(top.similarity)} match${result.answered != null ? `, based on ${result.answered} answers` : ""}.`];
  if (people.length) parts.push(`Closest public figure: ${people[0].name}, ${pct(people[0].similarity)} match.`);
  parts.push(`Also close: ${ranked.slice(1, 4).map((r) => `${r.name} ${pct(r.similarity)}`).join(", ")}.`);
  if (people.length > 1) parts.push(`Other similar people: ${people.slice(1).map((p) => `${p.name} ${pct(p.similarity)}`).join(", ")}.`);
  parts.push("Match percentages measure closeness on the dividing lines.");
  parts.push(`Below that, the dividing lines, with ${result.subject ? `${result.subject.name}'s` : "your"} estimated range on each, and where ${top.name}${people.length ? ` and ${people[0].name} sit` : " sits"}.${cardPastAlt(result, CARD_LINES)}`);
  return parts.join(" ");
}

// The marks on a card's dividing lines, the same on both cards and in their keys: someone's range, the closest
// ideology and the closest person.
function cardRange(ctx, x1, x2, cy, cut1 = false, cut2 = false) {
  const a = cut1 ? 0 : 11, b = cut2 ? 0 : 11; // flat where the track cuts the range off
  ctx.fillStyle = CARD.accent; ctx.globalAlpha = 0.6; ctx.beginPath(); ctx.roundRect(x1, cy - 11, x2 - x1, 22, [a, b, b, a]); ctx.fill();
  ctx.globalAlpha = 1; ctx.strokeStyle = CARD.accent; ctx.lineWidth = 2.5; ctx.stroke();
}
// Marks past an end of the track, as arrows pointing off it, one above the other in the key's order (agreed with
// Codex, 2027-01-01): an open one for the range, filled for the ideology, outlined for the person.
function cardArrows(ctx, kinds, side, end, top, cy) {
  kinds.forEach((kind, n) => {
    const y = cy + (n - (kinds.length - 1) / 2) * 13, tip = end + side * 14, back = end + side * 3;
    ctx.beginPath(); ctx.moveTo(back, y - 5); ctx.lineTo(tip, y); ctx.lineTo(back, y + 5);
    ctx.lineJoin = ctx.lineCap = "round";
    if (kind === "range") { ctx.strokeStyle = CARD.accent; ctx.lineWidth = 4; ctx.stroke(); }
    else {
      ctx.closePath(); ctx.fillStyle = kind === "top" ? cardColor(top) : CARD.surface; ctx.fill();
      ctx.strokeStyle = kind === "top" ? cardColor(top) : CARD.point; ctx.lineWidth = 2; ctx.stroke();
    }
    ctx.lineJoin = "miter"; ctx.lineCap = "butt";
  });
}
// The marks on line i in the key's order, each with the end it is past (pastEnd).
const cardMarks = (i, { you, spread, ranked: [top] }, near) => [["range", pastEnd(i, you[i], spread[i])], ["top", pastEnd(i, top.scores[i])],
  ...(near ? [["near", pastEnd(i, near[i])]] : [])];
// Those past an end, in words, for the cards' alt text.
function cardPastAlt(result, lines) {
  const person = (result.people || [])[0], near = person && positions(model, person.profile);
  const who = { range: result.subject ? `${result.subject.name}'s range` : "your range", top: result.ranked[0].name, near: person && person.name };
  const parts = Array.from({ length: lines }, (_, i) => cardMarks(i, result, near).filter(([, side]) => side)
    .map(([kind, side]) => `${who[kind]} (${lineInfo(i)[side < 0 ? "low" : "high"]})`)).flat();
  return parts.length ? ` Arrows mark places past the end of a line: ${parts.join(", ")}.` : "";
}
// White-edged and smaller than the range is tall, so the range shows around it.
function cardDot(ctx, top, x, cy) {
  const d = new Path2D(shapePath(styleOf(top).shape, x, cy, 8));
  ctx.fillStyle = cardColor(top); ctx.fill(d); ctx.strokeStyle = CARD.surface; ctx.lineWidth = 2; ctx.stroke(d);
}
// Drawn under the dot and a little larger, so its points still show when both sit at the same place.
function cardDiamond(ctx, x, cy) {
  const d = new Path2D(shapePath("diamond", x, cy, 8.5));
  ctx.fillStyle = CARD.surface; ctx.fill(d); ctx.strokeStyle = CARD.point; ctx.lineWidth = 3; ctx.stroke(d);
}

// Dividing line i from x0 to x1, with its marks. `near`: the closest person's places, if any.
function cardAxis(ctx, i, result, near, x0, x1, cy) {
  const { you, spread, ranked: [top] } = result, marks = cardMarks(i, result, near), past = Object.fromEntries(marks);
  const px = (v) => x0 + scaleOf(i)(v) * (x1 - x0);
  // Bigger lines (more of the differences) get a thicker track; the biggest comes first.
  const track = 2 + 6 * lineWeight(i);
  ctx.strokeStyle = "rgba(23, 32, 43, 0.18)"; ctx.lineWidth = track; ctx.lineCap = "round";
  ctx.beginPath(); ctx.moveTo(x0, cy); ctx.lineTo(x1, cy); ctx.stroke(); ctx.lineCap = "butt";
  // Ticks to read a place by: the middle of the track, and smaller ones halfway to each end
  // (Brandon, 2026-11-10: without them it was hard to see who is nearer the middle). Only marks on
  // the track as drawn.
  ctx.strokeStyle = "rgba(23, 32, 43, 0.45)";
  [[0.5, 2.5, track / 2 + 9], [0.25, 1.5, track / 2 + 5], [0.75, 1.5, track / 2 + 5]].forEach(([f, w, h]) => {
    const tx = x0 + f * (x1 - x0);
    ctx.lineWidth = w; ctx.beginPath(); ctx.moveTo(tx, cy - h); ctx.lineTo(tx, cy + h); ctx.stroke();
  });
  if (!past.range) { const r = rangeEnds(px, you[i], spread[i], x0, x1); cardRange(ctx, r.x1, r.x2, cy, r.cut1, r.cut2); }
  if (near && !past.near) cardDiamond(ctx, px(near[i]), cy);
  if (!past.top) cardDot(ctx, top, px(top.scores[i]), cy);
  for (const side of [-1, 1]) cardArrows(ctx, marks.filter(([, at]) => at === side).map(([kind]) => kind), side, side < 0 ? x0 : x1, top, cy);
}

// A white box for one section of a card.
function cardBox(ctx, x, y, w, h, radius) {
  ctx.fillStyle = CARD.surface; ctx.strokeStyle = "rgba(23, 32, 43, 0.08)"; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.roundRect(x, y, w, h, radius); ctx.fill(); ctx.stroke();
}

// The front page's sample card is marked, so a screenshot of it isn't taken for someone's result: a pill ending at
// `right`, 46px tall.
function examplePill(ctx, right, y, fill, ink) {
  ctx.font = `600 26px ${CARD_FONTS.mono}`;
  const w = ctx.measureText("EXAMPLE").width + 36;
  ctx.fillStyle = fill; ctx.beginPath(); ctx.roundRect(right - w, y, w, 46, 23); ctx.fill();
  ctx.fillStyle = ink; ctx.fillText("EXAMPLE", right - w + 18, y + 32);
}

// A color mixed `f` of the way to white, as one solid color, not white with alpha: an icon's paths are filled one by
// one, and with alpha their overlaps would show darker.
function towardWhite(color, f) {
  const rgb = color.startsWith("#") ? [1, 3, 5].map((i) => parseInt(color.slice(i, i + 2), 16)) : color.match(/\d+/g).map(Number);
  return `rgb(${rgb.map((v) => Math.round(v + (255 - v) * f)).join(", ")})`;
}

// `result`: { ranked, you, spread, people, answered }, with `subject` on a person's card.
async function drawShareCard(canvas, result, site = `${location.host}${location.pathname.replace(/\/$/, "")}`) {
  canvas.setAttribute("role", "img");
  canvas.setAttribute("aria-label", shareCardAlt(result));
  await cardFonts();
  // A feed shows the card at about a third of its size, so nothing that should be read in the feed
  // is set below ~26px, and the card shows only what fits at that size.
  const people = (result.people || []).slice(0, 4);
  const W = 1080, H = people.length ? 1350 : 1040, PAD = 72; // without people, shorter by their box
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext("2d");
  const { ranked } = result;
  const top = ranked[0];
  const markColor = cardColor;
  const photos = await Promise.all(people.map(loadPhoto));

  cardWash(ctx, top, W, H);
  ctx.textBaseline = "alphabetic";

  // Header: a small label saying whose closest ideology this is, set tight above the band with the
  // ideology name, then how close and on how many answers (Brandon, 2026-12-09: the label reads before
  // the thing it names, but shouldn't take much room). The site is named in the footer, beside its address.
  const kickerW = W - PAD * 2;
  // One line: whose closest ideology, how close, and on how many answers.
  ctx.fillStyle = CARD.muted;
  drawKicker(ctx, result, true, PAD, 74, kickerW, 26);
  // The name on a band in the ideology's mark color, bleeding off the left edge, so it anchors the
  // card. The mark color stands out 3:1 against the light background, so white text on it does too.
  const bandY = 90, bandH = 108, bandInset = 28;
  // The band ends at most just past the right margin, with the same room after the name at any length;
  // a smaller (long) name sits centred in it by its capital height.
  // With an icon, the band runs on past the name to hold it, faint and cut off by the band's edges, as far
  // as the band can go; past that the icon is background behind the name's end, never a reason to shrink
  // the name. The default one isn't worth the room.
  const bandIcon = ICONS[top.icon] ? 120 : 0;
  const title = nameFit(ctx, top.name, W - PAD * 2 + 8 - bandInset * 2, [84, 44], 700, CARD_FONTS.display);
  const bandW = Math.min(PAD + bandInset * 2 + Math.max(...title.lines.map((l) => ctx.measureText(l).width)) + bandIcon, W - PAD + 8);
  ctx.fillStyle = markColor(top);
  ctx.beginPath(); ctx.roundRect(-20, bandY, bandW + 20, bandH, 20); ctx.fill();
  if (bandIcon) {
    ctx.save(); ctx.clip();
    drawIcon(ctx, top, bandW - 138, bandY - 18, 144, towardWhite(markColor(top), 0.3));
    ctx.restore();
  }
  ctx.fillStyle = "#ffffff";
  const capH = ctx.measureText("H").actualBoundingBoxAscent;
  title.lines.forEach((l, i) => ctx.fillText(l, PAD, bandY + (bandH + capH) / 2 + (i - (title.lines.length - 1) / 2) * title.size * 1.06));
  const subY = bandY + bandH;

  const card = (x, y, w, h) => cardBox(ctx, x, y, w, h, 22);

  let y = subY + 22;
  // Hero: the person who thinks most like you.
  if (people.length) {
    const p = people[0], hh = 290;
    card(PAD, y, W - PAD * 2, hh);
    const pw = 290;
    ctx.save();
    ctx.beginPath(); ctx.roundRect(PAD, y, pw, hh, [22, 0, 0, 22]); ctx.clip();
    drawFace(ctx, photos[0], p, PAD, y, pw, hh);
    ctx.restore();
    const tx = PAD + pw + 40;
    const tw = W - PAD - 36 - tx;
    // At this box's bottom right, beside the percentage, where the line has room to spare.
    if (result.example) examplePill(ctx, W - PAD - 28, y + hh - 74, CARD.accent2, CARD.surface);
    ctx.fillStyle = markColor(top); ctx.font = `600 24px ${CARD_FONTS.mono}`;
    ctx.fillText("CLOSEST PUBLIC FIGURE", tx, y + 42);
    ctx.fillStyle = CARD.ink; const nameLines = nameLines2(ctx, p.name, tw, 48);
    nameLines.forEach((l, i) => ctx.fillText(l, tx, y + 92 + i * 50));
    const ry = y + 92 + (nameLines.length - 1) * 50 + 37;
    if (p.role) {
      // As much of the role as fits above the percentage (its capitals rise about 56px), keeping 14px clear.
      const { lh, lines } = roleLines(ctx, p.role, tw, y + hh - 28 - 56 - 14 - ry, 28);
      ctx.fillStyle = CARD.muted;
      lines.forEach((l, i) => ctx.fillText(l, tx, ry + i * lh));
    }
    ctx.fillStyle = CARD.ink; ctx.font = `700 76px ${CARD_FONTS.display}`;
    ctx.fillText(pct(p.similarity), tx, y + hh - 28);
    const pw2 = ctx.measureText(pct(p.similarity)).width;
    ctx.fillStyle = CARD.muted; ctx.font = `400 30px ${CARD_FONTS.body}`;
    ctx.fillText("match", tx + pw2 + 14, y + hh - 32);
    y += hh + 20;
  }

  // Two columns: the next three ideologies under a heading, for people who don't know the site, and two
  // more people as photo tiles, large enough to read as faces in a feed; two, not three, so the
  // ideologies have room (Brandon, 2026-12-09).
  const HEAD = 40, ch = 220 + HEAD;
  const morePeople = people.slice(1, 3);
  // Each ideology: name and percentage on one row. No bars: the next matches are usually within a few
  // points of each other, so bars on a 0-100% scale all looked the same length (Brandon, 2026-11-10).
  const closeIdeos = ranked.slice(1, 4);
  // The tiles are a little narrower than tall; the ideologies get the rest of the row, and a name
  // longer than that wraps to a second line.
  const IDEO_FIXED = 64 + 76, IDEO_PX = 28, GAP = 28, TILE_GAP = 14, TILE_W = 190;
  const rowW = W - PAD * 2;
  const ideoW = morePeople.length ? rowW - GAP - TILE_W * 2 - TILE_GAP : rowW;
  // Whether every name fits in `maxLines` lines at the current font, with no piece wider than the room.
  const allFit = (names, maxW, maxLines) => names.every((t) =>
    (String(t).match(/[^\s–-]+[–-]?/g) || []).every((p) => ctx.measureText(p).width <= maxW) &&
    breakLines(ctx, t, maxW, maxLines + 1).length <= maxLines);
  card(PAD, y, ideoW, ch);
  const ICON = 40;
  const ideoNameW = ideoW - IDEO_FIXED - ICON - 4;
  // One size for the three names: the largest (28px down to 22px) at which each fits in two lines and the
  // three rows fit the box; the rows are then spread evenly down it.
  let ideoSize = IDEO_PX, ideoLines;
  for (;; ideoSize--) {
    ctx.font = `600 ${ideoSize}px ${CARD_FONTS.body}`;
    ideoLines = closeIdeos.map((r) => breakLines(ctx, r.name, ideoNameW, 2));
    const used = ideoLines.reduce((t, l) => t + l.length * (ideoSize + 4), 0);
    if (ideoSize <= 22 || (allFit(closeIdeos.map((r) => r.name), ideoNameW, 2) && used <= ch - HEAD - 64)) break;
  }
  // Rows are spaced by what shows: the text from the first line's cap top to the last line's baseline, or
  // the icon where it is taller, with equal room above, between and below them (spacing by line boxes left
  // the room under the last baseline counted as text, so the top margin looked narrower than the bottom).
  ctx.font = `600 ${ideoSize}px ${CARD_FONTS.body}`;
  const rowLh = ideoSize + 4, nameCapH = ctx.measureText("H").actualBoundingBoxAscent;
  const inks = ideoLines.map((l) => nameCapH + (l.length - 1) * rowLh), heights = inks.map((h) => Math.max(h, ICON));
  ctx.fillStyle = markColor(top); ctx.font = `600 24px ${CARD_FONTS.mono}`;
  ctx.fillText("NEXT CLOSEST IDEOLOGIES", PAD + 20, y + 42);
  const space = (ch - HEAD - heights.reduce((t, h) => t + h, 0)) / (closeIdeos.length + 1);
  let ry = y + HEAD + space;
  closeIdeos.forEach((r, i) => {
    const capTop = ry + (heights[i] - inks[i]) / 2, cy = capTop + inks[i] / 2, x = PAD + 36 + ICON;
    ctx.font = `600 ${ideoSize}px ${CARD_FONTS.body}`; ctx.fillStyle = CARD.ink;
    ideoLines[i].forEach((l, n) => ctx.fillText(l, x, capTop + nameCapH + n * rowLh));
    // The ideology's icon in its color before the name (color without a bar's look of a percentage: Brandon,
    // 2026-11-10), centred on the text's capitals (first line's cap top to last line's baseline), not the row box.
    drawIcon(ctx, r, PAD + 20, cy - ICON / 2, ICON, markColor(r));
    ctx.fillStyle = CARD.muted; ctx.font = `400 26px ${CARD_FONTS.mono}`; ctx.textAlign = "right";
    ctx.fillText(pct(r.similarity), PAD + ideoW - 32, cy + 9); ctx.textAlign = "left";
    ry += heights[i] + space;
  });
  if (morePeople.length) {
    // Each tile: the photo filling it, darkened toward the bottom, with the name and the percentage in
    // white over it. Tiles keep their width even when only one person is shown.
    const x0 = PAD + ideoW + GAP, tw = TILE_W, inner = tw - 24;
    // One name size for all tiles: the largest (26px down to 20px) at which every name fits in two
    // lines, else in three.
    const names = morePeople.map((p) => p.name);
    const fits = (size, max) => { ctx.font = `600 ${size}px ${CARD_FONTS.body}`; return allFit(names, inner, max); };
    let size = 26, maxLines = 2;
    while (size > 20 && !fits(size, 2)) size--;
    if (!fits(size, 2)) { maxLines = 3; size = 26; while (size > 20 && !fits(size, 3)) size--; }
    morePeople.forEach((p, i) => {
      const tx = x0 + i * (tw + TILE_GAP);
      ctx.font = `600 ${size}px ${CARD_FONTS.body}`;
      const nameLines = breakLines(ctx, p.name, inner, maxLines);
      // The percentage goes at the right of the name's last line when it fits there, else on its own below.
      const pctText = pct(p.similarity);
      const lastW = ctx.measureText(nameLines.at(-1)).width;
      ctx.font = `500 26px ${CARD_FONTS.mono}`;
      const pctW = ctx.measureText(pctText).width;
      const inline = lastW + 12 + pctW <= inner;
      const pctH = inline ? 0 : 34;
      ctx.save();
      ctx.beginPath(); ctx.roundRect(tx, y, tw, ch, 18); ctx.clip();
      drawFace(ctx, photos[i + 1], p, tx, y, tw, ch);
      // The shade starts above the name, however many lines it takes.
      const textTop = y + ch - 18 - pctH - nameLines.length * (size + 4);
      const shade = ctx.createLinearGradient(0, textTop - 50, 0, y + ch);
      shade.addColorStop(0, "rgba(10, 14, 20, 0)"); shade.addColorStop(0.35, "rgba(10, 14, 20, 0.72)"); shade.addColorStop(1, "rgba(10, 14, 20, 0.9)");
      ctx.fillStyle = shade; ctx.fillRect(tx, y, tw, ch);
      ctx.restore();
      ctx.strokeStyle = "rgba(23, 32, 43, 0.12)"; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect(tx, y, tw, ch, 18); ctx.stroke();
      ctx.fillStyle = "#ffffff"; ctx.font = `600 ${size}px ${CARD_FONTS.body}`;
      const by = y + ch - 18;
      nameLines.forEach((l, n) => ctx.fillText(l, tx + 12, by - pctH - (nameLines.length - 1 - n) * (size + 4)));
      ctx.font = `500 26px ${CARD_FONTS.mono}`;
      if (inline) { ctx.textAlign = "right"; ctx.fillText(pctText, tx + tw - 12, by); ctx.textAlign = "left"; }
      else ctx.fillText(pctText, tx + 12, by);
    });
  }
  y += ch + 12;

  // Where you stand on the real dividing lines: all of them, unless the card runs out of room. Each
  // row is "low end  ──▬▬──  high end", so rows can sit 36px apart. Key and rows sit in a white box like
  // the sections above, so they read clearly over the colored wash (Brandon, 2026-12-17); the box
  // ends ~20px above where the footer rule was.
  const IN = 24, boxTop = y;
  y += IN - 6;
  const room = H - 130 - IN - (y + 68);
  const lines = Math.max(1, Math.min(CARD_LINES, Math.floor(room / 36) + 1));
  const lh = lines > 1 ? Math.min(64, room / (lines - 1)) : 0;
  card(PAD, boxTop, W - PAD * 2, y + 68 + (lines - 1) * lh + IN + 4 - boxTop);
  // The closest person, if any, gets a third marker: a white diamond, so shape tells the three apart.
  const near = people[0] || null;
  const nearScores = near ? positions(model, near.profile) : null;
  const dotMark = (x, yy) => cardDot(ctx, top, x, yy), diamondMark = (x, yy) => cardDiamond(ctx, x, yy);
  {
    // Key, left to right: the range (yours, or the person's the card is about), your top ideology, the
    // closest person. A name too long for the row shrinks to its surname (keeping a suffix like
    // "Jr." with it) or is shortened.
    const surname = (name) => {
      name = name.length > 20 ? name.replace(/ of .*$/, "") : name; // a ruler keeps their name, not the country's
      if (ctx.measureText(name).width <= 240) return name;
      const words = name.split(/\s+/);
      return words.slice(/^(Jr|Sr)\.?$|^[IVX]+$/.test(words.at(-1)) && words.length > 2 ? -2 : -1).join(" ");
    };
    ctx.font = `400 26px ${CARD_FONTS.body}`; ctx.fillStyle = CARD.muted;
    const items = [[null, result.subject ? `${surname(result.subject.name)}'s range` : "Your range"], [dotMark, top.name]];
    if (near) items.push([diamondMark, surname(near.name)]);
    const lead = (mark) => (mark ? 30 : 44); // the range's sample is wider than a mark
    const widths = () => items.reduce((t, [mark, t2]) => t + lead(mark) + ctx.measureText(t2).width + 28, -28);
    // Smaller type before anything is cut, then between words.
    const roomW = W - PAD * 2 - IN * 2;
    for (let size = 25; widths() > roomW && size >= 20; size--) ctx.font = `400 ${size}px ${CARD_FONTS.body}`;
    if (widths() > roomW) items[1][1] = wrapLines(ctx, top.name, roomW - (widths() - ctx.measureText(top.name).width), 1)[0];
    // Spread across the full width, like justified text: equal space between the items.
    const sizes = items.map(([mark, text]) => lead(mark) + ctx.measureText(text).width);
    const gap = items.length > 1 ? (W - PAD * 2 - IN * 2 - sizes.reduce((t, w) => t + w, 0)) / (items.length - 1) : 0;
    let kx = PAD + IN;
    items.forEach(([mark, text], n) => {
      if (mark) mark(kx + 10, y + 21); else cardRange(ctx, kx, kx + 34, y + 21);
      ctx.fillStyle = CARD.muted; ctx.fillText(text, kx + lead(mark), y + 30);
      kx += sizes[n] + gap;
    });
  }
  // An end's name (the same one lineInfo gives the page), as large as fits its column (down to 22px);
  // shortened only if it can't fit even then.
  const endLabel = (text, x, ty, align) => {
    const sizeFor = (text) => {
      let size = 30;
      ctx.font = `600 ${size}px ${CARD_FONTS.display}`;
      while (ctx.measureText(text).width > END_W && size > 22) ctx.font = `600 ${--size}px ${CARD_FONTS.display}`;
      return ctx.measureText(text).width <= END_W ? size : 0;
    };
    if (!sizeFor(text)) {
      while (ctx.measureText(text).width > END_W && text.length > 4) text = text.slice(0, -2) + "…";
    }
    ctx.fillStyle = CARD.ink; ctx.textAlign = align; ctx.fillText(text, x, ty + 10); ctx.textAlign = "left";
  };
  const END_W = 290 - IN;
  for (let i = 0; i < lines; i++) {
    const ty = y + 68 + i * lh;
    const x0 = PAD + IN + END_W + 24, x1 = W - PAD - IN - END_W - 24;
    const L = lineInfo(i);
    endLabel(L.low, x0 - 24, ty, "right");
    endLabel(L.high, x1 + 24, ty, "left");
    cardAxis(ctx, i, result, nearScores, x0, x1, ty);
  }

  // Footer: no rule above it; the box above already sets it apart.
  ctx.fillStyle = CARD.muted; ctx.font = `400 26px ${CARD_FONTS.body}`;
  ctx.fillText("Match percentages measure closeness on the dividing lines.", PAD, H - 90);
  drawGlobe(ctx, PAD, H - 70, 44);
  ctx.fillStyle = CARD.ink; ctx.font = `500 28px ${CARD_FONTS.mono}`;
  ctx.fillText(SITE_NAME.toUpperCase(), PAD + 62, H - 38);
  ctx.textAlign = "right"; ctx.fillText(site.toUpperCase(), W - PAD, H - 38); ctx.textAlign = "left";
}

// The person furthest away, unless so few are placed that they are already on the card as one of the closest.
const furthestPerson = ({ people, oppositePerson: p }) => (p && !people.slice(0, 4).some((q) => q.id === p.id) ? p : null);

// What the detailed card shows, in words. It goes into the saved file too, so the answers are only counted here.
function detailedCardAlt(result) {
  const { ranked } = result, oppositePerson = furthestPerson(result), far = ranked.at(-1), n = detailedApart(result).length;
  return `${shareCardAlt(result, 4).replace(/ Below that, .*$/, "")} ` +
    `Furthest away: ${far.name} ${pct(far.similarity)}${oppositePerson ? `, ${oppositePerson.name} ${pct(oppositePerson.similarity)}` : ""}. ` +
    `Below that, your estimated range on ${REAL_LINES} dividing lines, and where ${ranked[0].name}${result.people.length ? ` and ${result.people[0].name} sit` : " sits"}${n ? `, and ${n} answers that set you apart` : ""}.${cardPastAlt(result, REAL_LINES)}`;
}

// The answers whose side under half of both ideologies and people are on, at most `n`, lowest total of the two shares
// holding them as strongly first (Brandon, 2026-12-31), so every row has both figures. The side decides what is listed,
// so a strong answer on a side most take isn't called unusual for its strength alone.
function detailedApart({ given }, n = 6) {
  return given.flatMap((a, q) => {
    if (!a) return [];
    const ideologies = shareHolding(model.ideologies, q, a), people = shareHolding(PEOPLE_LIST, q, a);
    return ideologies && people && Math.max(ideologies.side, people.side) < 0.5 ? [{ q, a, ideologies, people }] : [];
  }).sort((x, y) => (x.ideologies.share + x.people.share) - (y.ideologies.share + y.people.share)).slice(0, n);
}
const STRONGLY = "Strongly: "; // before a strong answer there
const isStrong = (a) => Math.abs(a) === 2;

// The detailed share image (1500 wide, as tall as it needs), for places where people open the image: the closest
// ideology and person, the next three of each, the furthest of each, every named dividing line, and the answers that
// set the taker apart. Only the next three: ranks further down are too close together to mean much (Brandon, 2026-12-31).
// `result` is the short card's, plus { given, oppositePerson }.
async function drawDetailedCard(canvas, result, site = `${location.host}${location.pathname.replace(/\/$/, "")}`) {
  await cardFonts();
  const { ranked } = result, oppositePerson = furthestPerson(result), top = ranked[0], people = result.people.slice(0, 4);
  const photos = await Promise.all([...people, oppositePerson].map(loadPhoto));
  const W = 1500, PAD = 62, GAP = 24, COL = (W - PAD * 2 - GAP) / 2, IN = 30, BAND = 300, RIGHT = PAD + COL + GAP;
  const ctx = canvas.getContext("2d");
  const color = cardColor(top);
  const font = (weight, size, family) => { ctx.font = `${weight} ${size}px ${CARD_FONTS[family]}`; };

  // Measured first, since the card's height depends on them.
  const apart = detailedApart(result), PCT_W = 200, APART_LH = 34, EMOJI_W = 48;
  font(400, 27, "body");
  const apartLines = apart.map((d) => wrapLines(ctx, (isStrong(d.a) ? STRONGLY : "") + stance(QUESTIONS[d.q], d.a).text, W - PAD * 2 - IN * 2 - PCT_W * 2 - EMOJI_W - 20, Infinity)); // whole, however long: cut, a statement could say something else
  const rowH = (lines) => Math.max(lines.length * APART_LH + 24, 78); // room for a share with its count under it
  const LINE_H = 50, perCol = Math.ceil(REAL_LINES / 2);
  // The closest person's box, taller when their role needs it even in the smallest type.
  const HERO_W = 290, heroTw = COL - HERO_W - 32 - IN, heroRoom = (names, hh) => hh - 26 - 42 - 12 - (90 + (names.length - 1) * 43 + 34);
  let heroH = 312;
  if (people.length && people[0].role) {
    const names = nameLines2(ctx, people[0].name, heroTw, 42);
    font(400, 20, "body");
    heroH += Math.max(0, (wrapLines(ctx, people[0].role, heroTw, Infinity).length - 1) * 24 - heroRoom(names, heroH));
  }
  const topH = people.length ? heroH + 328 : 300, linesH = 110 + perCol * LINE_H;
  const apartH = apart.length ? 100 + apartLines.reduce((t, l) => t + rowH(l), 0) : 0;
  const linesY = BAND + GAP + topH + GAP, apartY = linesY + linesH + GAP;
  const H = apartY + (apartH ? apartH + GAP : 0) + 126;
  canvas.width = W; canvas.height = H; // clears the context, so everything is set again below
  cardWash(ctx, top, W, H);
  ctx.textBaseline = "alphabetic";

  const right = (text, x, y) => { ctx.textAlign = "right"; ctx.fillText(text, x, y); ctx.textAlign = "left"; };
  const box = (x, y, w, h, title) => {
    cardBox(ctx, x, y, w, h, 20);
    if (title) { ctx.fillStyle = color; font(600, 23, "mono"); ctx.fillText(title.toUpperCase(), x + IN, y + 48); }
  };
  // Shortened to fit `w` at the current font.
  const clip = (text, w) => wrapLines(ctx, text, w, 1)[0];
  const face = (img, p, x, y, d) => {
    ctx.save(); ctx.beginPath(); ctx.arc(x + d / 2, y + d / 2, d / 2, 0, Math.PI * 2); ctx.clip();
    drawFace(ctx, img, p, x, y, d, d);
    ctx.restore();
  };
  // One match: its picture (`mark`, 64px), name and percentage, centred on cy.
  const row = (x, cy, w, name, similarity, mark) => {
    mark(x + IN, cy - 32);
    ctx.fillStyle = CARD.ink;
    const { lines, size } = nameFit(ctx, name, w - IN * 2 - 64 - 20 - 90, [31, 27], 600, CARD_FONTS.body), lh = size + 3;
    lines.forEach((l, i) => ctx.fillText(l, x + IN + 84, cy + 10 + (i - (lines.length - 1) / 2) * lh));
    ctx.fillStyle = CARD.muted; font(500, 29, "mono"); right(pct(similarity), x + w - IN, cy + 10);
  };
  const ideologyMark = (r) => (x, y) => drawIcon(ctx, r, x + 6, y + 6, 52, cardColor(r));
  // Rows spread evenly under a box's title.
  const listBox = (x, y, h, title, rows) => {
    box(x, y, COL, h, title);
    const step = (h - 76) / rows.length;
    rows.forEach(([name, similarity, mark], i) => row(x, y + 66 + step * (i + 0.5), COL, name, similarity, mark));
  };

  // Header: a band in the ideology's color with its icon, faint, behind the name's end.
  ctx.fillStyle = color; ctx.fillRect(0, 0, W, BAND);
  if (ICONS[top.icon]) {
    ctx.save(); ctx.beginPath(); ctx.rect(0, 0, W, BAND); ctx.clip();
    drawIcon(ctx, top, W - 400, -30, 370, towardWhite(color, 0.18));
    ctx.restore();
  }
  ctx.fillStyle = "#ffffff";
  drawKicker(ctx, result, false, PAD, 78, W - PAD * 2 - (result.example ? 170 : 0), 27);
  if (result.example) { examplePill(ctx, W - PAD, 46, "#ffffff", color); ctx.fillStyle = "#ffffff"; }
  font(700, 88, "display");
  const matchW = ctx.measureText(pct(top.similarity)).width;
  right(pct(top.similarity), W - PAD, 222);
  font(500, 26, "mono"); right("MATCH", W - PAD, 260);
  const title = nameFit(ctx, top.name, W - PAD * 2 - Math.max(matchW, 90) - 50, [116, 76], 700, CARD_FONTS.display);
  title.lines.forEach((l, i) => ctx.fillText(l, PAD, title.lines.length > 1 ? 172 + i * title.size * 1.06 : 222));

  // Closest person and the next three on the left; the next three ideologies and the furthest of each on the right.
  const y = BAND + GAP, ideologyRows = ranked.slice(1, 4).map((r) => [r.name, r.similarity, ideologyMark(r)]);
  if (people.length) {
    const p = people[0], pw = HERO_W, hh = people.length > 1 ? heroH : topH, tx = PAD + pw + 32, tw = heroTw;
    box(PAD, y, COL, hh);
    ctx.save(); ctx.beginPath(); ctx.roundRect(PAD, y, pw, hh, [20, 0, 0, 20]); ctx.clip();
    drawFace(ctx, photos[0], p, PAD, y, pw, hh);
    ctx.restore();
    ctx.fillStyle = color; font(600, 21, "mono"); ctx.fillText("CLOSEST PUBLIC FIGURE", tx, y + 44);
    ctx.fillStyle = CARD.ink; const names = nameLines2(ctx, p.name, tw, 42), ry = y + 90 + (names.length - 1) * 43 + 34;
    names.forEach((l, i) => ctx.fillText(l, tx, y + 90 + i * 43));
    if (p.role) {
      const { lh, lines } = roleLines(ctx, p.role, tw, heroRoom(names, hh), 24);
      ctx.fillStyle = CARD.muted;
      lines.forEach((l, i) => ctx.fillText(l, tx, ry + i * lh));
    }
    ctx.fillStyle = CARD.ink; font(700, 58, "display"); ctx.fillText(pct(p.similarity), tx, y + hh - 26);
    const w = ctx.measureText(pct(p.similarity)).width;
    ctx.fillStyle = CARD.muted; font(400, 26, "body"); ctx.fillText("match", tx + w + 12, y + hh - 28);
    if (people.length > 1) listBox(PAD, y + hh + GAP, topH - hh - GAP, "Next closest people",
      people.slice(1).map((q, i) => [q.name, q.similarity, (x, ty) => face(photos[i + 1], q, x, ty, 64)]));
  }
  const far = ranked.at(-1), farH = people.length ? 224 : 0;
  const ideologyX = people.length ? RIGHT : PAD;
  listBox(ideologyX, y, people.length ? topH - farH - GAP : topH, "Next closest ideologies", ideologyRows);
  listBox(RIGHT, people.length ? y + topH - farH : y, people.length ? farH : topH, "Furthest from you", [
    [far.name, far.similarity, ideologyMark(far)],
    ...(oppositePerson ? [[oppositePerson.name, oppositePerson.similarity, (x, ty) => face(photos.at(-1), oppositePerson, x, ty, 64)]] : []),
  ]);

  // Every named dividing line, in two columns read down.
  box(PAD, linesY, W - PAD * 2, linesH, "Where you stand");
  {
    // Key, from the right: the closest person, the ideology, your range.
    font(400, 25, "body");
    let kx = W - PAD - IN;
    const item = (text, room, mark) => {
      kx -= ctx.measureText(text).width; ctx.fillStyle = CARD.muted; ctx.fillText(text, kx, linesY + 48);
      kx -= room; mark(kx, linesY + 40); kx -= 36;
    };
    if (people.length) item(clip(people[0].name, 320), 30, (x, cy) => cardDiamond(ctx, x + 10, cy));
    item(clip(top.name, 440), 30, (x, cy) => cardDot(ctx, top, x + 10, cy));
    item("Your range", 44, (x, cy) => cardRange(ctx, x, x + 34, cy));
  }
  const near = people.length ? positions(model, people[0].profile) : null;
  const inner = (W - PAD * 2 - IN * 2 - 36) / 2, END_W = 222;
  const endName = (text, x, cy, align) => {
    fitText(ctx, text, END_W, 27, 600, CARD_FONTS.display); // stops at 24
    for (let s = 23; ctx.measureText(text).width > END_W && s >= 18; s--) font(600, s, "display");
    ctx.fillStyle = CARD.ink; ctx.textAlign = align; ctx.fillText(clip(text, END_W), x, cy + 8); ctx.textAlign = "left";
  };
  Array.from({ length: REAL_LINES }, (_, i) => i).forEach((i, k) => {
    const x = PAD + IN + Math.floor(k / perCol) * (inner + 36), cy = linesY + 102 + (k % perCol) * LINE_H;
    const x0 = x + END_W + 22, x1 = x + inner - END_W - 22, L = lineInfo(i);
    endName(L.low, x0 - 22, cy, "right"); endName(L.high, x1 + 22, cy, "left");
    cardAxis(ctx, i, result, near, x0, x1, cy);
  });

  // The answers that set the taker apart, with the share of ideologies and of people on the same side.
  if (apart.length) {
    box(PAD, apartY, W - PAD * 2, apartH, "What sets you apart");
    const end = W - PAD - IN;
    ctx.fillStyle = CARD.muted; font(400, 23, "body");
    right("who agrees at least as strongly, of those that take a side:", end - PCT_W * 2 + 10, apartY + 48);
    right("Ideologies", end - PCT_W, apartY + 48); right("People", end, apartY + 48);
    let ty = apartY + 78;
    apart.forEach((d, i) => {
      const h = rowH(apartLines[i]), mid = ty + h / 2, first = mid - (apartLines[i].length - 1) * APART_LH / 2 + 9;
      ctx.fillStyle = CARD.line; ctx.fillRect(PAD + IN, ty, W - PAD * 2 - IN * 2, 1.5);
      ctx.fillStyle = CARD.ink; font(400, 27, "body");
      ctx.fillText(QUESTIONS[d.q].icon || "•", PAD + IN, mid + 10); // the emoji the results page shows beside it
      apartLines[i].forEach((l, n) => {
        const tag = !n && isStrong(d.a) ? STRONGLY : "", x = PAD + IN + EMOJI_W;
        if (tag) { ctx.fillStyle = color; ctx.fillText(tag, x, first); ctx.fillStyle = CARD.ink; }
        ctx.fillText(l.slice(tag.length), x + ctx.measureText(tag).width, first + n * APART_LH);
      });
      [[d.ideologies, end - PCT_W], [d.people, end]].forEach(([s, x]) => {
        ctx.fillStyle = CARD.ink; font(500, 28, "mono"); right(pct(s.share), x, mid + 1);
        ctx.fillStyle = CARD.muted; font(400, 20, "mono"); right(`${s.on} of ${s.taking}`, x, mid + 26);
      });
      ty += h;
    });
  }

  ctx.fillStyle = CARD.muted; font(400, 23, "body");
  ctx.fillText("Match percentages measure closeness on the dividing lines, not answers in common. People are placed from the public record.", PAD, H - 100);
  drawGlobe(ctx, PAD, H - 76, 42);
  ctx.fillStyle = CARD.ink; font(500, 27, "mono");
  ctx.fillText(SITE_NAME.toUpperCase(), PAD + 60, H - 46);
  right(site.toUpperCase(), W - PAD, H - 46);
}

// The people closest to a set of answers, for the result card (empty until people are audited).
function cardPeople(answers, include = () => true) {
  const list = typeof PEOPLE === "undefined" ? [] : PEOPLE.filter(include);
  return list.length ? matchPeople(model, answers, list.map((p) => ({ ...p, profile: p.profile.slice(0, QUESTIONS.length) }))).slice(0, 4) : [];
}

// Draws a 1200x630 result card. With no `result`, draws the generic link-preview image.
async function drawCard(canvas, result = null, site = `${location.host}${location.pathname.replace(/\/$/, "")}`) {
  await cardFonts();
  const ctx = canvas.getContext("2d");
  const W = 1200, H = 630;
  ctx.fillStyle = CARD.bg;
  ctx.fillRect(0, 0, W, H);
  if (result) {
    // A light neutral wash.
    ctx.globalAlpha = 0.1;
    ctx.fillStyle = CARD.point;
    ctx.fillRect(0, 0, W, H);
    ctx.globalAlpha = 1;
  }
  ctx.textBaseline = "alphabetic";
  // Photos are served from the site itself (img/), so the canvas can still be saved.
  const photos = result && result.people ? await Promise.all(result.people.slice(0, 3).map((p) => new Promise((resolve) => {
    if (!p.image) return resolve(null);
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => resolve(null);
    img.src = p.image.url;
  }))) : [];

  drawGlobe(ctx, 60, 60, 32);
  ctx.fillStyle = CARD.muted;
  ctx.font = `500 18px ${CARD_FONTS.mono}`;
  ctx.fillText(SITE_NAME.toUpperCase(), 104, 83);

  if (result) {
    const { ranked } = result;
    const people = (result.people || []).slice(0, 4);
    const mark = (ideo, x, y, r) => {
      ctx.fillStyle = CARD.point;
      ctx.fill(new Path2D(shapePath(styleOf(ideo).shape, x, y, r)));
    };
    ctx.fillStyle = CARD.ink;
    fitText(ctx, ranked[0].name, 540, 64, 700, CARD_FONTS.display);
    ctx.fillText(ranked[0].name, 60, 156);
    const rows = people.length ? 4 : 5;
    ranked.slice(0, rows).forEach((r, i) => {
      const y = 222 + i * 56;
      mark(r, 70, y - 8, 7);
      ctx.fillStyle = CARD.ink;
      ctx.font = `${i === 0 ? 600 : 400} 23px ${CARD_FONTS.body}`;
      ctx.fillText(r.name, 88, y);
      ctx.fillStyle = CARD.muted;
      ctx.font = `400 19px ${CARD_FONTS.mono}`;
      ctx.textAlign = "right";
      ctx.fillText(pct(r.similarity), 600, y);
      ctx.textAlign = "left";
      ctx.fillStyle = "rgba(23, 32, 43, 0.12)";
      ctx.fillRect(60, y + 12, 540, 9);
      ctx.fillStyle = CARD.point;
      ctx.fillRect(60, y + 12, 540 * r.similarity, 9);
    });
    if (people.length) {
      ctx.fillStyle = CARD.muted;
      ctx.font = `500 15px ${CARD_FONTS.mono}`;
      ctx.fillText("CLOSEST PEOPLE", 60, 462);
      people.forEach((p, i) => {
        const x = 60 + i * 180, cy = 506, r = 24;
        ctx.save();
        ctx.beginPath(); ctx.arc(x + r, cy, r, 0, Math.PI * 2); ctx.closePath();
        ctx.fillStyle = CARD.line; ctx.fill();
        if (photos[i]) {
          ctx.clip();
          const img = photos[i], side = Math.min(img.width, img.height);
          ctx.drawImage(img, (img.width - side) / 2, (img.height - side) * 0.15, side, side, x, cy - r, r * 2, r * 2);
        } else {
          ctx.fillStyle = CARD.muted; ctx.font = `600 16px ${CARD_FONTS.display}`; ctx.textAlign = "center";
          ctx.fillText(p.name.split(/\s+/).map((w) => w[0]).slice(0, 2).join(""), x + r, cy + 6); ctx.textAlign = "left";
        }
        ctx.restore();
        ctx.fillStyle = CARD.ink;
        ctx.font = `600 16px ${CARD_FONTS.body}`;
        let name = p.name;
        while (ctx.measureText(name).width > 118 && name.length > 4) name = name.slice(0, -2) + "…";
        ctx.fillText(name, x + 56, cy - 3);
        ctx.fillStyle = CARD.muted;
        ctx.font = `400 15px ${CARD_FONTS.mono}`;
        ctx.fillText(pct(p.similarity), x + 56, cy + 17);
      });
    }
  } else {
    ctx.fillStyle = CARD.ink;
    ctx.font = `700 60px ${CARD_FONTS.display}`;
    const y = wrapText(ctx, "How should society work?", 60, 170, 540, 68);
    ctx.fillStyle = CARD.muted;
    ctx.font = `400 26px ${CARD_FONTS.body}`;
    wrapText(ctx, "This test finds what divides political ideologies, then shows where you stand and which come closest to your views.", 60, y + 20, 520, 38);
  }

  ctx.fillStyle = CARD.ink;
  ctx.font = `500 20px ${CARD_FONTS.mono}`;
  ctx.fillText(`Take the test: ${site}`, 60, 585);

  // Where you stand: one row per real dividing line, with its plain-language ends.
  const mx = 660, my = 50, ms = 490;
  ctx.fillStyle = CARD.surface;
  ctx.strokeStyle = CARD.line;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.roundRect(mx, my, ms, ms, 14);
  ctx.fill();
  ctx.stroke();

  ctx.fillStyle = CARD.muted;
  ctx.font = `500 15px ${CARD_FONTS.mono}`;
  ctx.fillText(result ? "WHERE YOU STAND" : "THE DIVIDING LINES", mx + 28, my + 40);

  // The generic preview shows only the strongest lines: hundreds of ideologies need room to read as dots.
  const lines = result ? CARD_LINES : Math.min(4, CARD_LINES);
  const top = result ? result.ranked[0] : null;
  const rowH = (ms - 80) / lines;
  for (let i = 0; i < lines; i++) {
    const L = lineInfo(i);
    const y0 = my + 64 + i * rowH;
    const x0 = mx + 36, x1 = mx + ms - 36;
    const px = (v) => x0 + scaleOf(i)(v) * (x1 - x0);
    const ty = y0 + rowH * 0.55;

    if (result) {
      ctx.fillStyle = "rgba(23, 32, 43, 0.1)"; ctx.fillRect(x0, y0 + 4, 140, 8);
      ctx.fillStyle = CARD.muted; ctx.fillRect(x0, y0 + 4, 140 * lineWeight(i), 8);
    }
    ctx.fillStyle = CARD.muted;
    ctx.font = `400 15px ${CARD_FONTS.body}`;
    ctx.fillText(L.low, x0, ty + 26);
    ctx.textAlign = "right";
    ctx.fillText(L.high, x1, ty + 26);
    ctx.textAlign = "left";

    ctx.strokeStyle = CARD.line;
    ctx.lineWidth = 4;
    ctx.lineCap = "round";
    ctx.beginPath(); ctx.moveTo(x0, ty); ctx.lineTo(x1, ty); ctx.stroke();

    if (!result) {
      // Generic preview: every ideology as a faint dot, spread a little vertically so clusters show.
      for (const [k, d] of lineDots(i).entries()) {
        ctx.globalAlpha = 0.18;
        ctx.fillStyle = CARD.point;
        ctx.fill(new Path2D(shapePath(styleOf(d).shape, px(d.scores[i]), ty + ((k % 5) - 2) * 4, 4)));
      }
      ctx.globalAlpha = 1;
      continue;
    }
    // Your top match, faint, for comparison; then you, as a dark ring.
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = CARD.point;
    ctx.fill(new Path2D(shapePath(styleOf(top).shape, px(top.scores[i]), ty, 9)));
    ctx.globalAlpha = 1;
    const ux = px(result.you[i]);
    ctx.fillStyle = CARD.surface; ctx.strokeStyle = CARD.ink; ctx.lineWidth = 4;
    ctx.beginPath(); ctx.arc(ux, ty, 11, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = CARD.ink;
    ctx.beginPath(); ctx.arc(ux, ty, 4, 0, Math.PI * 2); ctx.fill();
  }
  if (result) {
    // Key for the two markers.
    const ky = my + ms - 22;
    ctx.font = `400 14px ${CARD_FONTS.body}`;
    ctx.fillStyle = CARD.surface; ctx.strokeStyle = CARD.ink; ctx.lineWidth = 3;
    ctx.beginPath(); ctx.arc(mx + 44, ky - 5, 7, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
    ctx.fillStyle = CARD.muted;
    ctx.fillText("You", mx + 58, ky);
    ctx.globalAlpha = 0.45;
    ctx.fillStyle = CARD.point;
    ctx.fill(new Path2D(shapePath(styleOf(top).shape, mx + 112, ky - 5, 7)));
    ctx.globalAlpha = 1;
    ctx.fillStyle = CARD.muted;
    ctx.fillText(top.name, mx + 126, ky);
  }
  ctx.lineCap = "butt";
}

// ---------- Static page content ----------

const mapPick = (box, svgId) => (item, kind) => (kind === "person" ? personPickCard : pickCard)($(box), item, { onClose: () => $(svgId).unpick() });
// Named like the People map: two outliers, then a random spread.
mountMap($("ideo-map").closest("figure"), { spread: 14,
  onPick: mapPick("ideo-pick", "ideo-map"),
  onUnpick: () => { $("ideo-pick").hidden = true; } },
  { extraNote: "Nearby dots have similar positions on these two lines. The names are picked at random: two near the edges, then others spread out so they don't overlap." });
// The People page map: people only, with the same Across and Up pickers as the other maps.
if (PEOPLE_LIST.length) mountMap($("people-map").closest("figure"), { show: "people", spread: 14, onPick: mapPick("people-pick", "people-map"), onUnpick: () => { $("people-pick").hidden = true; } },
  { extraNote: "Nearby dots have similar positions on these two lines. The names are picked at random: two near the edges, then others spread out so they don't overlap." });
else $("people-map").closest("figure").hidden = true;
// The deploy writes the count in already (scripts/pages.js --stamp); rewriting the same text would
// repaint the hero paragraph, which browsers then report as the page's main paint.
for (const el of document.querySelectorAll(".ideology-count")) {
  if (el.textContent !== `${model.ideologies.length}`) el.textContent = `${model.ideologies.length}`;
}
// The front page's quiz length, the same way (DONE_STATEMENTS: worked out by scripts/build.js).
if (typeof DONE_STATEMENTS !== "undefined") {
  const fill = (cls, text) => { for (const el of document.querySelectorAll(cls)) if (el.textContent !== text) el.textContent = text; };
  fill(".done-count", `${DONE_STATEMENTS}`);
  fill(".done-minutes", quizMinutes(DONE_STATEMENTS));
}

// Be upfront while the site still runs on hand-written profiles instead of researched audits.
const auditedCount = model.ideologies.filter((i) => i.audited).length;
if (auditedCount < model.ideologies.length) {
  $("data-status").hidden = false;
  $("data-status").textContent = auditedCount
    ? `Work in progress: ${auditedCount} of the ${model.ideologies.length} ideology profiles have been researched and sourced so far. The rest are preliminary profiles written by hand.`
    : `Work in progress: the ${model.ideologies.length} ideology profiles used right now are preliminary and written by hand. Researched, sourced profiles for over 250 ideologies are on the way.`;
}
listLineSizes($("line-sizes"));

// The home page shows an example result drawn by the same code as the share image: one of EXAMPLES at random
// (people.js; made at build time by scripts/examples.js, one per historical person), matched here with the live
// model. Like a real result, "No opinion" counts as an answer. Drawn the first time the home page shows, once the
// browser is idle, so it doesn't hold up the page, and a visit that starts on another page doesn't pay for it.
// Living people are left out: an example can pair one with an ideology they'd reject.
let exampleDrawn = false;
function drawExample() {
  if (exampleDrawn || typeof EXAMPLES === "undefined" || !EXAMPLES.length) return;
  exampleDrawn = true;
  (window.requestIdleCallback || ((f) => setTimeout(f, 50)))(drawExampleNow, { timeout: 1000 });
}
function drawExampleNow() {
  const [code, answered] = EXAMPLES[Math.floor(Math.random() * EXAMPLES.length)];
  const sample = decodeAnswers(code);
  const { you, ranked } = match(model, sample);
  const past = PEOPLE_LIST.filter((p) => !p.living);
  const result = { you, spread: lineSpread(model, sample), ranked, people: cardPeople(sample, (p) => !p.living), answered, example: true };
  // The same two cards as the results page, on tabs. Each is drawn when first asked for, on its own canvas.
  const canvas = $("example-card"), made = {};
  const make = { short: async (c) => { await drawShareCard(c, result); return shareCardAlt(result); },
    detailed: async (c) => {
      const detailed = { ...result, given: sample, oppositePerson: past.length ? matchPeople(model, sample, past).at(-1) : null };
      await drawDetailedCard(c, detailed); return detailedCardAlt(detailed);
    } };
  const chosen = () => document.querySelector('input[name="example-kind"]:checked').value;
  const show = async () => {
    const kind = chosen();
    const { c, alt } = await (made[kind] = made[kind] || (async () => { const c = document.createElement("canvas"); return { alt: await make[kind](c), c }; })());
    if (chosen() !== kind) return;
    canvas.width = c.width; canvas.height = c.height;
    canvas.getContext("2d").drawImage(c, 0, 0);
    canvas.setAttribute("aria-label", alt);
  };
  document.querySelectorAll('input[name="example-kind"]').forEach((r) => r.addEventListener("change", show));
  show();
}

// ---------- Explore ----------

function renderExplore() {
  const query = fold($("explore-search").value.trim());
  // Name matches first, then other names ("MAGA"), then summaries; A-Z within each.
  const alias = (i) => (query && !fold(i.name).includes(query) ? (i.aliases || []).find((n) => fold(n).includes(query)) : null);
  const tier = (i) => (!query || fold(i.name).includes(query) ? 0 : alias(i) ? 1 : 2);
  const shown = model.ideologies
    .filter((i) => !query || fold(i.name).includes(query) || alias(i) || fold(i.summary || "").includes(query))
    .sort((a, b) => tier(a) - tier(b) || a.name.localeCompare(b.name));
  $("explore-count").textContent = shown.length === model.ideologies.length
    ? `${shown.length} ideologies`
    : `${shown.length} of ${model.ideologies.length} ideologies`;
  $("explore-list").innerHTML = shown.length ? `<ul class="matches">${shown.map(ideologyRow).join("")}</ul>`
    : `<p class="muted">No ideologies match “${esc(query)}”.</p>`;
}
$("explore-search").addEventListener("input", renderExplore);
renderExplore();

// ---------- People ----------

// Round photo from Wikipedia (freely licensed); initials when there is no free image.
function avatar(p, size = 36) {
  if (p.image) {
    // A logo sits inside the circle with a margin; percentage padding would follow the parent's width.
    return `<img class="avatar${p.image.logo ? " logo" : ""}"${p.image.logo ? ` style="padding:${Math.round(size * 0.16)}px"` : ""} src="${esc(p.image.url)}" alt="" width="${size}" height="${size}" loading="lazy" decoding="async" referrerpolicy="no-referrer">`;
  }
  return `<span class="avatar initials" style="width:${size}px;height:${size}px" aria-hidden="true">${esc(initials(p.name))}</span>`;
}
// Of the first two capitalized words: a particle ("du", "bin") isn't one.
function initials(name) {
  const words = name.split(/\s+/).filter(Boolean), named = words.filter((w) => w[0] !== w[0].toLowerCase());
  return (named.length ? named : words).map((w) => w[0]).slice(0, 2).join("");
}
const imageCredit = (p) => p.image
  ? `<p class="credit">${p.image.logo ? "Logo" : "Photo"}: ${esc(p.image.artist)}, <a href="${esc(p.image.source)}" target="_blank" rel="noopener">${esc(p.image.license)}</a>, via Wikimedia Commons</p>`
  : "";

// AI models (audits/PROMPT_MODEL.md) sit with the people but took the quiz themselves: their answers
// live in audits/models, carry the model's own reason instead of sourced research, and have a date
// taken instead of a birth year.
const auditFolder = (p) => (p.kind === "model" ? "models" : "people");
const auditLabel = (p) => (p.kind === "model" ? "Its answers" : null);
const lifeLine = (p) => (p.kind === "model" ? `took the quiz ${p.takenAt}` : p.living ? `born ${p.born}` : `born ${p.born}, historical`);

// People are matched by where both sides fall on the dividing lines, so a match can rest on few
// shared answers; this says how many there were and how often they took the same side.
function sharedAnswersLine(given, profile, you_) {
  let both = 0, same = 0;
  given.forEach((g, j) => {
    const v = profile[j];
    if (g == null || v == null) return;
    both++;
    if (Math.sign(g) === Math.sign(v)) same++;
  });
  if (!both) return `${you_ === "you" ? "You haven't" : "They haven't"} answered any of the same statements; the match comes only from where ${you_ === "you" ? "you" : "they"} both fall on the dividing lines.`;
  return `${you_ === "you" ? "You" : "They"} both answered ${both} of the same statement${both === 1 ? "" : "s"} and took the same side on ${same}.`;
}

function personBody(p) {
  const links = [p.wikipedia && `<a href="${esc(p.wikipedia)}" target="_blank" rel="noopener">Wikipedia</a>`,
    `<a href="${REPO}/blob/main/audits/${auditFolder(p)}/${esc(p.id)}.json" target="_blank" rel="noopener">${auditLabel(p) || "How this profile was researched"}</a>`].filter(Boolean);
  return `<div class="person-head">${avatar(p, 72)}<div class="stack">
    <p class="muted small">${esc(p.role || "")}${p.role ? " · " : ""}${esc(p.region)} · ${lifeLine(p)}</p>
    ${imageCredit(p)}</div></div>
    ${p.summary ? `<p>${esc(p.summary)}</p>` : ""}
    <p class="read-more small"><span class="muted">Read more:</span> ${links.join('<span class="muted"> · </span>')}</p>`;
}

let peopleRegion = null;
function renderPeople() {
  const list = typeof PEOPLE === "undefined" ? [] : PEOPLE;
  $("people-status").hidden = list.length > 0;
  $("people-browse").hidden = list.length === 0;
  if (!list.length) {
    $("people-status").textContent = "Coming soon: profiles of around 250 people are being researched, each from their own words and record. Once they're ready, your results will include the people who think most like you.";
    return;
  }
  const q = fold($("people-search").value.trim());
  // Name matches first, then other names ("AOC"), then roles; A-Z within each.
  const tier = (p) => (!q || fold(p.name).includes(q) ? 0 : (p.aliases || []).some((n) => fold(n).includes(q)) ? 1 : fold(p.role || "").includes(q) ? 2 : 3);
  const shown = list.filter((p) => (!peopleRegion || p.region === peopleRegion) && tier(p) < 3)
    .sort((a, b) => tier(a) - tier(b) || a.name.localeCompare(b.name));
  $("people-count").textContent = `${shown.length} of ${list.length} people`;
  $("people-list").innerHTML = shown.map(personRow).join("") || `<li class="muted">No one matches “${esc(q)}”.</li>`;
}
(() => {
  const list = typeof PEOPLE === "undefined" ? [] : PEOPLE;
  const regions = [...new Set(list.map((p) => p.region))].sort();
  $("people-regions").innerHTML = [["", "All"], ...regions.map((r) => [r, r])]
    .map(([v, label]) => `<button class="chip-btn" data-region="${esc(v)}" aria-pressed="${v === ""}">${esc(label)}</button>`).join("");
  $("people-regions").addEventListener("click", (e) => {
    const b = e.target.closest("[data-region]");
    if (!b) return;
    peopleRegion = b.dataset.region || null;
    for (const x of $("people-regions").children) x.setAttribute("aria-pressed", String(x === b));
    renderPeople();
  });
  $("people-search").addEventListener("input", renderPeople);
  renderPeople();
})();

// ---------- Detail pages: one per ideology and per person ----------
// (Row and link helpers are function declarations: the lists use them before this point in the file.)

function ideologyHref(id) { return `#/ideologies/${encodeURIComponent(id)}`; }
function personHref(id) { return `#/people/${encodeURIComponent(id)}`; }
// Profiles can cover more statements than the site's current model; use only the shared ones.
const onModel = (profile) => profile.slice(0, QUESTIONS.length);

// Where `scores` sits on each shown dividing line, with every ideology as a faint marker. `other`
// (a second set of scores) adds a filled marker, for comparing two sides.
function lineStrips(scores, { selfId = null, other = null, spread = null, otherSpread = null, name = "", otherName = "" } = {}) {
  const strip = (i) => {
    const L = lineInfo(i);
    const pos = stripPos(i);
    const { marks, notes } = rangeMarks(i, [[scores, spread, name, "var(--accent)"], [other, otherSpread, otherName, "var(--accent-2)"]]
      .filter(([s]) => s).map(([s, bars, who, color]) => ({ x: s[i], sd: bars ? bars[i] : 0, who: who === "You" ? "Your range" : `${who}'s range`, color })));
    return `<div class="axis">
      <div class="axis-head"><h3>${lineTitle(L)}</h3>${weightBar(i)}</div>
      <svg viewBox="0 0 600 34" style="width:100%;height:auto;display:block" aria-hidden="true">
        ${TRACK}
        ${lineDots(i).filter((d) => d.id !== selfId).map((d) => `<path d="${shapePath(styleOf(d).shape, pos(d.scores[i]), 17, 4)}" fill="${colorOf(d)}" opacity="0.35"><title>${esc(d.name)}</title></path>`).join("")}
        ${marks}
      </svg>
      ${notes}
      <details><summary>What divides the two sides?${L.unnamed ? "" : `<span class="visually-hidden"> ${esc(L.low)} and ${esc(L.high)}</span>`}</summary>${lineSides(L, describeAxis(model, i, QUESTIONS).cluster)}</details>
    </div>`;
  };
  return Array.from({ length: REAL_LINES }, (_, i) => strip(i)).join("");
}


// Topic emoji for a statement; decorative (the sentence carries the meaning), so hidden from screen readers.
const topicIcon = (q) => `<span class="topic" aria-hidden="true">${q.icon || "•"}</span>`;

// Key positions: the strongly held ones (or the leanings, if there are none), most distinctive first,
// each with its topic emoji; reasoning and sources are added once the audit loads. The milder ones
// sit in a collapsed list below, and unknown statements are counted with a link to the full audit.
// `key` (the compare key of whoever holds these positions) links each statement to the test, with
// their answer marked.
function positionsList(profile, audit, auditUrl = null, key = null) {
  const answerOf = (j) => audit && audit.answers && audit.answers[QUESTIONS[j].id];
  const all = QUESTIONS.map((_, j) => j);
  const unknown = all.filter((j) => profile[j] == null);
  const strongest = Math.max(...all.map((j) => Math.abs(profile[j] ?? 0)));
  // Most distinctive first (distance from the average ideology's answer, as in "what it stands for").
  const byDistinct = (x, y) => distinctiveness(model.mean, profile, y) - distinctiveness(model.mean, profile, x) || x - y;
  const known = all.filter((j) => profile[j] != null && strongest > 0 && Math.abs(profile[j]) === strongest).sort(byDistinct);
  const milder = all.filter((j) => profile[j] != null && !known.includes(j))
    .sort((x, y) => Math.abs(profile[y]) - Math.abs(profile[x]) || byDistinct(x, y));
  const sourceLink = (sid) => {
    const s = audit && (audit.sources || []).find((x) => x.id === sid);
    return s ? `<a href="${esc(s.url)}" target="_blank" rel="noopener" title="${esc(s.title)}">${esc(sid)}</a>` : esc(sid);
  };
  const item = (j) => {
    const v = profile[j];
    const a = answerOf(j); // its reasoning shows only when it's for the answer shown (audits can be newer than data.js)
    return `<li>${topicIcon(QUESTIONS[j])}
      <div class="stack-tight">
        <p class="stance">${statementLink(QUESTIONS[j], v === 0 ? QUESTIONS[j].text : stance(QUESTIONS[j], v).text, key)}</p>
        ${v === 0 && strongest > 0 ? `<p class="muted small">Neither agrees nor disagrees.</p>` : ""}
        ${a && a.value === v && (a.rationale || a.reason) ? `<p class="muted small">${esc(a.rationale || a.reason)}
          ${a.sources && a.sources.length ? `<span class="conf">sources ${a.sources.map(sourceLink).join(", ")}</span>` : ""}</p>` : ""}
      </div></li>`;
  };
  const mild = milder.length ? `<details class="milder"><summary>${milder.length} milder position${milder.length === 1 ? "" : "s"}</summary>
    <ul class="positions">${milder.map(item).join("")}</ul></details>` : "";
  const link = auditUrl ? `<a href="${esc(auditUrl)}" target="_blank" rel="noopener">see the full audit</a>` : "";
  const more = unknown.length ? `<p class="muted small">No known position on ${unknown.length}${link ? `: ${link}` : ""}.</p>`
    : link ? `<p class="muted small">${link[0]}${link.slice(1).replace(">see", ">See")}.</p>` : "";
  return `<ul class="positions">${known.map(item).join("")}</ul>${mild}${more}`;
}

// Sources behind a current position first; the rest (behind candidate answers, aliases or key figures only) folded
// below, so a reader doesn't take them for evidence of a position.
function sourcesList(audit) {
  if (!audit || !audit.sources || !audit.sources.length) return "";
  const behind = new Set();
  // Only positions the page shows (active statements), not the audit's candidate answers.
  for (const q of QUESTIONS) { const a = (audit.answers || {})[q.id]; if (a && a.value != null) for (const sid of a.sources || []) behind.add(sid); }
  const li = (s) => `
    <li id="src-${esc(s.id)}"><span class="mono small">${esc(s.id)}</span>
      <a href="${esc(s.url)}" target="_blank" rel="noopener">${esc(s.title)}</a>${s.author ? ` <span class="muted small">· ${esc(s.author)}</span>` : ""}
      <span class="muted small">· ${esc(s.kind)}</span></li>`;
  const main = audit.sources.filter((s) => behind.has(s.id)), other = audit.sources.filter((s) => !behind.has(s.id));
  const rest = other.length ? `<details class="milder"><summary>${other.length} source${other.length === 1 ? "" : "s"} checked but not used for any position</summary>
    <ol class="sources">${other.map(li).join("")}</ol></details>` : "";
  return `<section class="stack"><h2>Sources</h2>${main.length ? `<ol class="sources">${main.map(li).join("")}</ol>` : ""}${rest}</section>`;
}

// The audit JSON is published next to the site; fetch it for reasoning and sources. It carries the same deploy
// stamp as the scripts (?v=<commit>), so a browser or CDN copy cached for up to 10 minutes can't pair an old audit's
// reasoning with the new data.js positions (2026-11-12: Social liberalism showed a -2 stance with an old
// "No stated position found." under it).
const auditCache = new Map();
const DEPLOY_STAMP = ((document.querySelector('script[src*="app.js"]') || {}).src || "").split("?v=")[1] || "";
function loadAudit(folder, id) {
  const key = `${folder}/${id}`;
  if (!auditCache.has(key)) {
    auditCache.set(key, fetch(`audits/${folder}/${encodeURIComponent(id)}.json${DEPLOY_STAMP ? `?v=${DEPLOY_STAMP}` : ""}`)
      .then((r) => (r.ok ? r.json() : null)).catch(() => null));
  }
  return auditCache.get(key);
}

function ideologyRow(r) { return `<li><a class="row-link" href="${ideologyHref(r.id)}">
  <span class="match-name">${posGlyph(r)}${esc(r.name)}</span>
  ${r.similarity != null ? `<span class="mono small">${pct(r.similarity)}</span>` : ""}
  <span class="arrow" aria-hidden="true">→</span></a></li>`; }
function personRow(p) { return `<li><a class="row-link" href="${personHref(p.id)}">
  <span class="match-name">${avatar(p)}${esc(p.name)}</span>
  ${p.similarity != null ? `<span class="mono small">${pct(p.similarity)}</span>` : `<span class="muted small row-region">${esc(p.region)}</span>`}
  <span class="arrow" aria-hidden="true">→</span></a></li>`; }

// An ideology's key figures and key works (from its audit). Someone with a page here links to it; anyone else
// links to their Wikipedia article. A work links to the copy its audit opened, else its article, else its author.
// A row with nowhere to go is plain.
const sameArticle = (a, b) => !!a && !!b && decodeURIComponent(a) === decodeURIComponent(b);
function linkRow(href, internal, inner) {
  return href
    ? `<li><a class="row-link" href="${esc(href)}"${internal ? "" : ` target="_blank" rel="noopener"`}>${inner}<span></span><span class="arrow" aria-hidden="true">${internal ? "→" : "↗"}</span></a></li>`
    : `<li><div class="row-link row-static">${inner}<span></span><span></span></div></li>`;
}
function keyFigureRow(f) {
  const person = f.wikipedia ? PEOPLE_LIST.find((p) => sameArticle(p.wikipedia, f.wikipedia)) : null;
  return linkRow(person ? personHref(person.id) : f.wikipedia, !!person,
    `<span class="match-name">${avatar(person || f)}<span class="stack-tight"><span>${esc(f.name)}</span>${f.role ? `<span class="muted small">${esc(f.role)}</span>` : ""}</span></span>`);
}
// A work with no copy or article of its own links to its author: their page here, or their Wikipedia article.
function keyWorkRow(w) {
  const person = !w.url && w.authorWikipedia ? PEOPLE_LIST.find((p) => sameArticle(p.wikipedia, w.authorWikipedia)) : null;
  return linkRow(person ? personHref(person.id) : w.url || w.authorWikipedia, !!person,
    `<span class="match-name"><span class="stack-tight"><span>${esc(w.title)}</span>${w.author ? `<span class="muted small">${esc(w.author)}</span>` : ""}</span></span>`);
}
const keyFiguresAndWorks = (ideo) => (ideo.keyFigures && ideo.keyFigures.length
  ? `<section class="stack"><h2>Key figure${ideo.keyFigures.length > 1 ? "s" : ""}</h2><ul class="matches">${ideo.keyFigures.map(keyFigureRow).join("")}</ul></section>` : "")
  + (ideo.keyWorks && ideo.keyWorks.length
  ? `<section class="stack"><h2>Key works</h2><ul class="matches">${ideo.keyWorks.map(keyWorkRow).join("")}</ul></section>` : "");

function yourMatchLine(value, name) {
  return value == null ? "" : `<p class="your-match">Your answers match ${esc(name)} <strong>${pct(value)}</strong>. <a href="#/results">Back to your results</a></p>`;
}

function renderIdeologyPage(id) {
  const ideo = model.ideologies.find((i) => i.id === id);
  if (!ideo) return false;
  const root = $("ideology-detail");
  const neighbors = match(model, ideo.profile).ranked.filter((r) => r.id !== ideo.id).slice(0, 5);
  const people = PEOPLE_LIST.length ? matchPeople(model, ideo.profile, PEOPLE_LIST.map((p) => ({ ...p, profile: onModel(p.profile) }))).slice(0, 5) : [];
  const yours = lastAnswers ? match(model, lastAnswers).ranked.find((r) => r.id === ideo.id).similarity : null;
  const draw = (audit) => {
    root.innerHTML = `
      <a class="back" href="#/ideologies">← All ideologies</a>
      <div class="detail-head stack tinted" style="${flagTint(ideo)}">
        <h1>${esc(ideo.name)}</h1>
        ${aboutWithImage(ideo)}
        ${audit && audit.scope ? `<p class="muted small"><strong>Scope:</strong> ${esc(audit.scope)}</p>` : ""}
        ${yourMatchLine(yours, ideo.name)}
      </div>
      ${ideo.beliefs.length ? `<section class="stack">${beliefSection(ideo, 6, "h2")}</section>` : ""}
      ${keyFiguresAndWorks(ideo)}
      <section class="stack"><h2>Where it sits</h2>${lineStrips(ideo.scores, { selfId: ideo.id, name: ideo.name, spread: lineSpread(model, ideo) })}</section>
      <section class="stack"><h2>Closest ideologies</h2><ul class="matches">${neighbors.map(ideologyRow).join("")}</ul></section>
      ${people.length ? `<section class="stack"><h2>People closest to it</h2><ul class="matches">${people.map(personRow).join("")}</ul></section>` : ""}
      ${comparePicker(`i:${ideo.id}`)}
      <section class="stack"><h2>Key positions</h2>
        ${ideo.audited ? "" : `<p class="muted small">This is a preliminary profile, so reasoning and sources aren't available yet.</p>`}
        ${positionsList(ideo.profile, audit, ideo.audited ? `${REPO}/blob/main/audits/profiles/${ideo.id}.json` : null, `i:${ideo.id}`)}</section>
      ${sourcesList(audit)}`;
  };
  draw(null);
  if (ideo.audited) loadAudit("profiles", ideo.id).then((a) => { if (a && $("page-ideology").dataset.id === id) draw(a); });
  $("page-ideology").dataset.id = id;
  return ideo.name;
}

function renderPersonPage(id) {
  const p = PEOPLE_LIST.find((x) => x.id === id);
  if (!p) return false;
  const root = $("person-detail");
  const profile = onModel(p.profile);
  const closest = match(model, profile).ranked.slice(0, 5);
  const similar = matchPeople(model, profile, PEOPLE_LIST.filter((x) => x.id !== p.id).map((x) => ({ ...x, profile: onModel(x.profile) }))).slice(0, 5);
  const yours = lastAnswers ? (matchPeople(model, lastAnswers, [{ ...p, profile }])[0] || {}).similarity : null;
  const keyOf = model.ideologies.filter((i) => (i.keyFigures || []).some((f) => sameArticle(f.wikipedia, p.wikipedia)));
  const draw = (audit) => {
    root.innerHTML = `
      <a class="back" href="#/people">← All people</a>
      <div class="person-hero">
        ${avatar(p, 128)}
        <div class="stack">
          <span class="eyebrow">${esc(p.region)} · ${lifeLine(p)}</span>
          <h1>${esc(p.name)}</h1>
          ${p.role ? `<p class="muted">${esc(p.role)}</p>` : ""}
          ${p.related && p.related.length ? `<p class="small muted">Answers the same way as ${p.related.map((r) => esc(r.name)).join(", ")}, so the test can't tell them apart.</p>` : ""}
          ${imageCredit(p)}
        </div>
      </div>
      ${p.summary ? `<p class="lede">${esc(p.summary)}</p>` : ""}
      <p class="read-more small"><span class="muted">Read more:</span> ${p.wikipedia ? `<a href="${esc(p.wikipedia)}" target="_blank" rel="noopener">Wikipedia</a> · ` : ""}<a href="${REPO}/blob/main/audits/${auditFolder(p)}/${esc(p.id)}.json" target="_blank" rel="noopener">${auditLabel(p) || "The full audit"}</a></p>
      ${yourMatchLine(yours, p.name)}
      ${keyOf.length ? `<section class="stack"><h2>Key figure of</h2><ul class="matches">${keyOf.map(ideologyRow).join("")}</ul></section>` : ""}
      <section class="stack"><h2>Closest ideologies</h2>
        <p class="muted small">Based on the ${profile.filter((x) => x != null).length} statements where ${esc(p.name)} has a known position.</p>
        <ul class="matches">${closest.map(ideologyRow).join("")}</ul></section>
      <section class="stack"><h2>Where they sit</h2>${lineStrips(positions(model, profile), { name: p.name, spread: lineSpread(model, { ...p, profile }) })}</section>
      ${similar.length ? `<section class="stack"><h2>Similar people</h2><ul class="matches">${similar.map(personRow).join("")}</ul></section>` : ""}
      <section class="stack"><h2>Share card</h2>
        <canvas id="person-card" class="card-preview" width="1080" height="1350" aria-label="Shareable image of ${esc(p.name)}'s result"></canvas></section>
      ${comparePicker(`p:${p.id}`)}
      <section class="stack"><h2>Key positions</h2>${positionsList(profile, audit, `${REPO}/blob/main/audits/${auditFolder(p)}/${p.id}.json`, `p:${p.id}`)}</section>
      ${sourcesList(audit)}`;
    // The same card a visitor gets, with this person in the "you" spot.
    const ranked = match(model, profile).ranked;
    drawShareCard($("person-card"), { ranked, you: positions(model, profile), spread: lineSpread(model, { ...p, profile }), subject: p, people: similar.slice(0, 4) });
  };
  draw(null);
  loadAudit(auditFolder(p), p.id).then((a) => { if (a && $("page-person").dataset.id === id) draw(a); });
  $("page-person").dataset.id = id;
  return p.name;
}

// ---------- Menu and routing ----------

// Compare any two of: an ideology (i:<id>), a person or AI model (p:<id>) and your own answers (me),
// at #/compare/<a>/<b>. Display only: nothing here feeds back into the ideologies.
function myAnswers() {
  if (lastAnswers) return lastAnswers;
  const saved = load();
  return saved && saved.answers.some((a) => a != null) ? saved.answers.map((a) => a ?? null) : null;
}
function compareSide(key) {
  if (key === "me") {
    const profile = myAnswers();
    return profile && { key, name: "You", profile, href: "#/results" };
  }
  const [kind, id] = [key.slice(0, 2), key.slice(2)];
  if (kind === "i:") {
    const i = model.ideologies.find((x) => x.id === id);
    return i && { key, name: i.name, profile: i.profile, href: ideologyHref(id) };
  }
  if (kind === "p:") {
    const p = PEOPLE_LIST.find((x) => x.id === id);
    return p && { key, name: p.name, profile: onModel(p.profile), href: personHref(id) };
  }
  return null;
}
const compareHref = (a, b) => `#/compare/${encodeURIComponent(a)}/${encodeURIComponent(b)}`;

// Every ideology, person and AI model as a picker option: the label is what the visitor types.
const compareOptions = () => [
  ...(myAnswers() ? [{ key: "me", label: "You (your answers)" }] : []),
  ...model.ideologies.map((i) => ({ key: `i:${i.id}`, label: i.name, aliases: i.aliases || [] })),
  // Names show plainly; a person who shares a name with an ideology gets "(person)" to tell them apart.
  ...PEOPLE_LIST.map((p) => ({ key: `p:${p.id}`, label: model.ideologies.some((i) => i.name === p.name) ? `${p.name} (person)` : p.name, aliases: p.aliases || [] })),
];
function comparePicker(selfKey) {
  const mine = myAnswers() ? `<a class="btn" href="${compareHref("me", selfKey)}">Compare with your answers</a>` : "";
  return `<section class="stack"><h2>Compare</h2>
    ${mine}
    ${comboBox("compare-pick", "Compare with another ideology or person", "", selfKey)}
  </section>`;
}
// The Compare tab's two boxes: once both name something, show that pair.
function comparePickers(aKey = "", bKey = "") {
  return `<div class="compare-pickers">${comboBox("compare-a", "An ideology, a person or you", aKey)}
    <span class="muted" aria-hidden="true">and</span>${comboBox("compare-b", "Another one to compare with", bKey)}</div>`;
}

// A search box with its own suggestion list (ARIA combobox). The browser's <datalist> opened only on a
// second click and differs between browsers, so this one opens on focus and filters as you type.
function comboBox(id, text, key = "", self = "") {
  const label = (compareOptions().find((o) => o.key === key) || {}).label || "";
  return `<div class="combo"><label class="visually-hidden" for="${id}">${text}</label>
    <input id="${id}" class="search" type="text" role="combobox" aria-autocomplete="list" aria-expanded="false" aria-controls="${id}-list"
      value="${esc(label)}" data-key="${esc(key)}"${self ? ` data-self="${esc(self)}"` : ""} placeholder="${text}" autocomplete="off" spellcheck="false">
    <ul id="${id}-list" class="combo-list" role="listbox" hidden></ul></div>`;
}
function comboOpen(input) {
  const list = $(`${input.id}-list`);
  const options = compareOptions();
  const q = fold(input.value.trim());
  // A box that already names something shows everything, so it's easy to switch.
  const all = !q || options.some((o) => fold(o.label) === q);
  // Browsing (nothing typed): you, then ideologies and people A–Z under headings. Searching: every
  // match, best first (where the text appears earliest in the name).
  const byName = (x, y) => x.label.localeCompare(y.label);
  const group = (kind) => options.filter((o) => (kind === "me" ? o.key === "me" : o.key.startsWith(kind)));
  const groups = all
    ? [["", group("me")], ["Ideologies", group("i:").sort(byName)], ["People", group("p:").sort(byName)]]
    : [["", options.filter((o) => fold(o.label).includes(q) || (o.aliases || []).some((n) => fold(n).includes(q)))
      // Name matches first (earliest in the name first), then other names ("MAGA" finds Make America Great Again).
      .map((o) => (fold(o.label).includes(q) ? o : { ...o, also: o.aliases.find((n) => fold(n).includes(q)) }))
      .sort((x, y) => !!x.also - !!y.also || (x.also ? 0 : fold(x.label).indexOf(q) - fold(y.label).indexOf(q)) || byName(x, y))]];
  let n = 0;
  list.innerHTML = groups.filter(([, items]) => items.length).map(([title, items]) =>
    (title ? `<li class="combo-group" role="presentation">${title}</li>` : "") +
    items.map((o) => `<li id="${input.id}-opt-${n++}" role="option" data-key="${esc(o.key)}" aria-selected="false">${esc(o.label)}</li>`).join("")).join("")
    || `<li class="muted" aria-disabled="true">No match</li>`;
  list.hidden = false;
  input.setAttribute("aria-expanded", "true");
  input.removeAttribute("aria-activedescendant");
}
function comboClose(input) {
  $(`${input.id}-list`).hidden = true;
  input.setAttribute("aria-expanded", "false");
  input.removeAttribute("aria-activedescendant");
}
function comboMove(input, step) {
  const items = [...$(`${input.id}-list`).querySelectorAll("[role=option]")];
  if (!items.length) return;
  const at = items.findIndex((li) => li.getAttribute("aria-selected") === "true");
  const next = items[(at + step + items.length) % items.length];
  items.forEach((li) => li.setAttribute("aria-selected", String(li === next)));
  input.setAttribute("aria-activedescendant", next.id);
  next.scrollIntoView({ block: "nearest" });
}
// Choosing: on a page's own box, open that comparison; on the Compare tab, move to the other box until
// both are set, then open the pair.
function comboChoose(input, li) {
  input.value = li.textContent;
  input.dataset.key = li.dataset.key;
  comboClose(input);
  if (input.id === "compare-pick") { go(compareHref(input.dataset.self, li.dataset.key)); return; }
  const a = $("compare-a").dataset.key, b = $("compare-b").dataset.key;
  if (a && b && a !== b) go(compareHref(a, b));
  else $(input.id === "compare-a" ? "compare-b" : "compare-a").focus();
}
const isCombo = (el) => el && el.getAttribute && el.getAttribute("role") === "combobox";
document.addEventListener("focusin", (e) => { if (isCombo(e.target)) { e.target.select(); comboOpen(e.target); } });
document.addEventListener("focusout", (e) => { if (isCombo(e.target)) comboClose(e.target); });
document.addEventListener("input", (e) => { if (isCombo(e.target)) { e.target.dataset.key = ""; comboOpen(e.target); } });
document.addEventListener("keydown", (e) => {
  if (!isCombo(e.target)) return;
  const input = e.target, list = $(`${input.id}-list`);
  if (e.key === "ArrowDown" || e.key === "ArrowUp") {
    e.preventDefault();
    if (list.hidden) comboOpen(input);
    comboMove(input, e.key === "ArrowDown" ? 1 : -1);
  } else if (e.key === "Enter") {
    const li = list.querySelector("[aria-selected=true]") || list.querySelector("[role=option]");
    if (li && !list.hidden) { e.preventDefault(); comboChoose(input, li); }
  } else if (e.key === "Escape") comboClose(input);
});
// mousedown, not click: it fires before the box loses focus and closes the list.
// Any press inside the list (an option, a heading or its scrollbar) keeps focus in the box, which
// would otherwise close the list.
document.addEventListener("mousedown", (e) => {
  const list = e.target.closest && e.target.closest(".combo-list");
  if (!list) return;
  e.preventDefault();
  const li = e.target.closest("[role=option]");
  if (li) comboChoose($(list.id.replace(/-list$/, "")), li);
});

// The Compare tab without a pair yet: just the two boxes.
function renderCompareHome() {
  $("compare-detail").innerHTML = `
    <h1>Compare</h1>
    <p class="lede">Pick any two: ideologies, people or your own answers.</p>
    ${comparePickers(myAnswers() ? "me" : "")}`;
  return "Compare";
}

function renderComparePage(aKey, bKey) {
  const a = compareSide(aKey), b = compareSide(bKey);
  const root = $("compare-detail");
  if (!a || !b) {
    root.innerHTML = `<h1>Compare</h1><p>${aKey === "me" || bKey === "me"
      ? `Take the test first to compare your own answers. <a href="#/test">${begun() ? "Continue" : "Start"} the test</a>`
      : "One of these isn't in the atlas any more."}</p>`;
    return "Compare";
  }
  const both = QUESTIONS.map((_, j) => j).filter((j) => a.profile[j] != null && b.profile[j] != null);
  // Counted and ordered as on the results page: agreeing is taking the same side at any strength,
  // parting ways the opposite side. Positions few ideologies share come first among agreements; the
  // biggest gaps first among disagreements, then the second side's more distinctive positions.
  const gap = (j) => Math.abs(a.profile[j] - b.profile[j]);
  const apart = both.filter((j) => a.profile[j] * b.profile[j] < 0)
    .sort((x, y) => gap(y) - gap(x) || sideShare(x, b.profile[x]) - sideShare(y, b.profile[y]) || x - y);
  const agree = both.filter((j) => a.profile[j] !== 0 && Math.sign(a.profile[j]) === Math.sign(b.profile[j]))
    .sort((x, y) => sideShare(x, a.profile[x]) - sideShare(y, a.profile[y]) || gap(x) - gap(y)
      || Math.abs(a.profile[y]) - Math.abs(a.profile[x]) || x - y);
  // The rest of the statements both have a position on: one (or both) takes neither side. Listed too,
  // so every statement the headline counts appears somewhere; the firmest side taken first.
  const neither = both.filter((j) => a.profile[j] === 0 || b.profile[j] === 0)
    .sort((x, y) => gap(y) - gap(x) || x - y);
  const statements = (n) => `${n} statement${n === 1 ? "" : "s"}`;
  // The first few show; the rest, in the same order, sit in a collapsed list below them.
  const list = (items, shown, item, none) => {
    if (!items.length) return `<ul class="iconed"><li class='muted'>${none}</li></ul>`;
    const rest = items.slice(shown);
    return `<ul class="iconed">${items.slice(0, shown).map(item).join("")}</ul>${rest.length
      ? `<details class="milder"><summary>${rest.length} more</summary><ul class="iconed">${rest.map(item).join("")}</ul></details>` : ""}`;
  };
  const link = (s) => `<a href="${s.href}">${esc(s.name)}</a>`;
  // When one side is the visitor, the page speaks to them ("you") rather than about "them".
  const mine = a.key === "me" || b.key === "me";
  const other = a.key === "me" ? b : a;
  const they = mine ? "you" : "they";
  const They = mine ? "You" : "They";
  const otherKey = mine ? other.key : [a.key, b.key];
  // The headline is the number the results, ideology and person pages show: how alike the two are
  // placed on the dividing lines (matchPeople ranks any two profiles), with how many statements they
  // actually share, since a thin record can be placed close on few of them.
  const alike = (matchPeople(model, a.profile, [{ ...b, views12m: 0 }])[0] || {}).similarity;
  const shared = `${both.length} of the same statement${both.length === 1 ? "" : "s"}`;
  const lede = alike != null
    ? `<p class="lede">${mine ? `You and ${esc(other.name)} are` : "They are"} placed <strong>${pct(alike)}</strong> alike on the dividing lines. ${mine ? "You both answered" : "Both have a position on"} ${shared}.</p>` : "";
  root.innerHTML = `
    ${comparePickers(aKey, bKey)}
    <h1>${esc(a.name)} and ${esc(b.name)}</h1>
    ${lede}
    <section class="stack"><h2>Where ${they} sit</h2>
      <p class="read-more small">${bandSwatch("var(--accent)")} ${link(a)} · ${bandSwatch("var(--accent-2)")} ${link(b)}</p>
      ${lineStrips(positions(model, a.profile), { other: positions(model, b.profile), spread: lineSpread(model, a), otherSpread: lineSpread(model, b), name: a.name, otherName: b.name })}</section>
    <section class="stack"><h2>${They} agree on ${statements(agree.length)}</h2>
      ${list(agree, 8, (j) => `<li>${topicIcon(QUESTIONS[j])}<span>${statementLink(QUESTIONS[j], stance(QUESTIONS[j], a.profile[j]).text, otherKey)}</span></li>`, `No position ${they} hold on the same side.`)}</section>
    <section class="stack"><h2>${They} part ways on ${statements(apart.length)}</h2>
      ${list(apart, 4, (j) => versus(QUESTIONS[j], a.profile[j], b.profile[j], a.name, b.name, otherKey), `No statement where ${they} take opposite sides.`)}</section>
    ${neither.length ? `<section class="stack"><h2>${mine ? "One of you takes" : "One of them takes"} neither side on ${statements(neither.length)}</h2>
      ${[[2, mine ? "One of you feels strongly, the other takes neither side" : "One feels strongly, the other takes neither side"],
        [1, mine ? "One of you leans, the other takes neither side" : "One leans, the other takes neither side"],
        [0, mine ? "Neither of you takes a side" : "Neither takes a side"]]
        .map(([g, heading]) => [heading, neither.filter((j) => gap(j) === g)]).filter(([, js]) => js.length)
        .map(([heading, js]) => `<h3>${heading} (${js.length})</h3>${list(js, 4, (j) => versus(QUESTIONS[j], a.profile[j], b.profile[j], a.name, b.name, otherKey), "")}`).join("")}</section>` : ""}
    <p class="muted small"><a href="${compareHref(b.key, a.key)}">Swap sides</a></p>`;
  return `${a.name} and ${b.name}`;
}

function closeMenu() {
  $("nav-links").classList.remove("open");
  $("menu-btn").setAttribute("aria-expanded", "false");
}
$("menu-btn").addEventListener("click", () => {
  const open = $("nav-links").classList.toggle("open");
  $("menu-btn").setAttribute("aria-expanded", String(open));
});
document.addEventListener("keydown", (e) => {
  if (e.key !== "Escape") return;
  closeMenu();
  for (const svg of document.querySelectorAll("svg.chart")) if (svg.unpick) svg.unpick();
});

// Routes: #/ (home), #/test[/<statement id>[/<compare key>[/<compare key>]]], #/results, #/ideologies[/<id>], #/people[/<id>],
// #/compare/<a>/<b>, #/about, #/shared/<answers> (someone's shared result; #/results is always your own).
// Older share links (?r=<answers>) open as #/shared/<answers>, and the address drops the query.
{
  const url = new URL(location.href), old = url.searchParams.get("r");
  if (old != null) {
    url.searchParams.delete("r");
    if (/^(#\/?)?$|^#\/results$/.test(url.hash)) url.hash = `#/shared/${old}`;
    history.replaceState(null, "", url);
  }
}
function route() {
  const [page = "", arg, arg2, arg3] = location.hash.replace(/^#\/?/, "").split("/");
  $("start").firstChild.textContent = begun() ? "Continue the test " : "Start the test ";
  $("last-result").hidden = !savedResult();

  if (page === "test") {
    if (arg) {
      askStatement(decodeURIComponent(arg));
      const q = QUESTIONS.findIndex((s) => s.id === decodeURIComponent(arg));
      comparing = arg2 && q >= 0 ? { q, keys: [arg2, arg3].filter(Boolean).map(decodeURIComponent) } : null;
      history.replaceState(null, "", `${location.pathname}#/test`); // so a reload doesn't ask it again
    }
    if (order.length === 0) startQuiz(load());
    else {
      if (!QUESTIONS.some((s) => s.id === decodeURIComponent(arg || ""))) toWaiting(); // no statement asked for, or one no longer in the test
      show("test");
      renderQuestion();
    }
  } else if (page === "shared") {
    const shared = decodeAnswers(arg);
    if (shared) { show("results"); showResults(shared); } else go("#/");
  } else if (page === "results") {
    if (lastAnswers) { show("results"); showResults(); }
    else if ((lastAnswers = savedResult())) { show("results"); showResults(); }
    else go("#/");
  } else if (page === "ideologies" && arg) {
    const name = renderIdeologyPage(decodeURIComponent(arg));
    if (name) show("ideology", { title: name }); else go("#/ideologies");
  } else if (page === "ideologies") {
    show("ideologies");
  } else if (page === "people" && arg) {
    const name = renderPersonPage(decodeURIComponent(arg));
    if (name) show("person", { title: name }); else go("#/people");
  } else if (page === "people") {
    show("people");
  } else if (page === "compare" && arg && arg2) {
    show("compare", { title: renderComparePage(decodeURIComponent(arg), decodeURIComponent(arg2)) });
  } else if (page === "compare") {
    show("compare", { title: renderCompareHome() });
  } else if (page === "about") {
    show("about");
  } else {
    show("home");
  }
}
window.addEventListener("hashchange", route);
route();
document.documentElement.classList.remove("routing");

// ---------- WebMCP ----------
// Tools for AI agents in the browser (WebMCP draft: https://webmachinelearning.github.io/webmcp/), so an
// agent can take the test for its user without clicking. Browsers without it skip this. The tools call
// the same functions as the buttons, so answers are saved and shown as usual.
const modelContext = (typeof document !== "undefined" && document.modelContext) || navigator.modelContext;
if (modelContext && modelContext.registerTool) {
  const reply = (data) => ({ content: [{ type: "text", text: JSON.stringify(data, null, 2) }] });
  const ANSWER_WORDS = [...SHOWN_CHOICES.map((c) => c.label.toLowerCase()), "no opinion"];
  // Opens the test (resuming saved answers) unless it's already on screen.
  const openTest = () => {
    if (!$("page-test").hidden && order.length) return;
    history.pushState(null, "", `${location.pathname}#/test`);
    route();
  };
  const current = () => {
    if (position >= order.length) return { finished: true, note: "No statements left. Call get_result." };
    const progress = placementProgress(model, answers);
    return {
      statement: QUESTIONS[order[position]].text,
      number: position + 1,
      placedOnEveryLine: progress >= 1,
      progress: pct(progress),
      resultAvailable: resultReady(answers),
      answers: ANSWER_WORDS,
    };
  };
  const result = () => {
    const given = !order.length ? savedResult() : resultReady(answers, position >= order.length) ? answers : null;
    if (!given) return { error: "Not enough answers for a result yet. Keep answering statements." };
    const { ranked } = match(model, given);
    const people = PEOPLE_LIST.length ? matchPeople(model, given, PEOPLE_LIST) : [];
    // The plain pages (built for each ideology and person) read without the script, unlike the #/ routes.
    const at = (kind, id) => `${location.origin}${location.pathname.replace(/[^/]*$/, "")}${kind}/${encodeURIComponent(id)}/`;
    return {
      closestIdeologies: ranked.slice(0, 8).map((r) => ({ name: r.name, match: pct(r.similarity), page: at("ideologies", r.id) })),
      closestPeople: people.slice(0, 5).map((p) => ({ name: p.name, alike: pct(p.similarity), page: at("people", p.id) })),
      shareLink: shareUrl(given),
    };
  };
  const tools = [
    {
      name: "get_current_statement",
      description: `Opens the ${SITE_NAME} political ideology test and returns the statement waiting for an answer, with how far along the test is. Answers given earlier in this browser are kept.`,
      inputSchema: { type: "object", properties: {} },
      execute: async () => { openTest(); return reply(current()); },
    },
    {
      name: "answer_statement",
      description: "Answers the current statement of the test with the user's own view and returns the next statement. Answer as the user would, not with your own opinion.",
      inputSchema: {
        type: "object",
        properties: { answer: { type: "string", enum: ANSWER_WORDS, description: "How much the user agrees. \"no opinion\" skips the statement." } },
        required: ["answer"],
      },
      execute: async ({ answer: word } = {}) => {
        const k = ANSWER_WORDS.indexOf(String(word || "").toLowerCase());
        if (k < 0) return reply({ error: `answer must be one of: ${ANSWER_WORDS.join(", ")}` });
        openTest();
        if (position >= order.length) return reply(current());
        answer(k < SHOWN_CHOICES.length ? SHOWN_CHOICES[k].value : null);
        return reply(current());
      },
    },
    {
      name: "get_result",
      description: "Returns the user's closest political ideologies and people from the answers given so far, with a link to the full result page. Needs enough answers to place the user on every dividing line.",
      inputSchema: { type: "object", properties: {} },
      execute: async () => reply(result()),
    },
  ];
  for (const tool of tools) Promise.resolve(modelContext.registerTool(tool)).catch(() => {});
}
