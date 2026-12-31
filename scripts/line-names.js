// Names for the dividing lines, from audits/line-labels.json: the one place that decides whether a name fits a
// line (build.js) and whether a name follows the naming rules (scripts/line-names-check.js, test.js).
//
// A name set has two ends, each a short name and the anchor statements whose agreement pushes toward that end.
// It names a line while at least 2 anchors of each end (all of them, if an end has fewer) are among that end's
// TOP strongest statements. An end with no anchors is named only as the other end's opposite: it always holds,
// for lines that load on one end only.
//
// `lines` names the drawn lines (1-8). `smaller` is the bank for the lines past them: they change from build to
// build, so each build looks every one of them up in the bank (after any drawn name set left unused), and a name
// comes back by itself when its line does (Brandon, 2026-12-19). Smaller lines still without a name then take a set
// under a looser rule (`led`): an end also holds when its single strongest statement is one of its anchors, for a line
// that is still about the same thing but lost a second anchor from the TOP. Counting anchors across both ends (3 of 4)
// was tried instead: on 25 past builds it named 14 lines, all wrongly at one end; this named 2, both rightly
// (2026-12-31). A line no set fits stays "Line N", which fails test.js.

// The longest end name the page fits on phones and the share card (END_CHARS in app.js).
const END_CHARS = 20;
const TOP = 10;
const MAX_WORDS = 3;

// The statement indexes of a line, from its low end to its high end.
const endOrder = (vector) => vector.map((w, j) => [w, j]).sort((a, b) => a[0] - b[0]).map((x) => x[1]);

// `ids`: the line's statements, this end's strongest first.
const holds = (end, ids, qIndex, led) => {
  const top = new Set(ids.slice(0, TOP));
  return end.anchors.filter((id) => top.has(qIndex[id])).length >= Math.min(2, end.anchors.length)
    || (led && end.anchors.some((id) => qIndex[id] === ids[0]));
};

// 1 when the set's first end is the line's low end, -1 when it is the high end, 0 when the set doesn't fit.
function fit(vector, set, qIndex, led = false) {
  const low = endOrder(vector), high = low.slice().reverse();
  const [a, b] = set.ends;
  if (holds(a, low, qIndex, led) && holds(b, high, qIndex, led)) return 1;
  if (holds(b, low, qIndex, led) && holds(a, high, qIndex, led)) return -1;
  return 0;
}

// Names lines from..to-1 (`vectors[i]`) from `sets`, tried in order, skipping keys in `used` (which it fills).
// Returns one entry per line: { low, high, flip } (flip: the vector must be negated so the first end is low),
// or null. `backup`: a second pass over the lines left without a name, under the looser rule.
function nameLines(vectors, sets, qIndex, from, to, used, key = (k) => k, backup = false) {
  const out = Array(Math.max(0, to - from)).fill(null);
  for (const led of backup ? [false, true] : [false]) for (let i = from; i < to; i++) {
    if (out[i - from]) continue;
    for (const [k, set] of sets.entries()) {
      if (used.has(key(k))) continue;
      const f = fit(vectors[i], set, qIndex, led);
      if (!f) continue;
      used.add(key(k));
      out[i - from] = { low: set.ends[0].name, high: set.ends[1].name, flip: f < 0 };
      break;
    }
  }
  return out;
}

// The naming rules a name set must follow, as problems (empty when it passes). `active`: the active statement ids.
// `others`: the other sets in the file, so a pair isn't named twice. Plain words a casual test taker understands
// is the one rule no script can check: the maintainer reviews every name.
function nameProblems(set, active, others = []) {
  const out = [];
  if (!set || !Array.isArray(set.ends) || set.ends.length !== 2) return ["needs exactly two ends"];
  for (const end of set.ends) {
    const n = end && end.name;
    if (typeof n !== "string" || !n.trim()) { out.push("an end has no name"); continue; }
    if (n !== n.trim() || /\s{2}/.test(n)) out.push(`"${n}": stray spaces`);
    if (n.length > END_CHARS) out.push(`"${n}": ${n.length} characters, at most ${END_CHARS} fit on phones and the share card`);
    if (n.split(/\s+/).length > MAX_WORDS) out.push(`"${n}": more than ${MAX_WORDS} words; one short name per end`);
    if (/[\/,;&()+:]|\b(and|or|vs|versus)\b/i.test(n)) out.push(`"${n}": one name per end, not a list or a pair`);
    if (/[^A-Za-z' -]/.test(n.replace(/[\/,;&()+:]/g, ""))) out.push(`"${n}": letters, spaces, hyphens and apostrophes only`);
    if (!/^[A-Z]/.test(n) || n.split(/\s+/).slice(1).some((w) => /^[A-Z]/.test(w) && w !== "God")) out.push(`"${n}": sentence case ("Free trade")`);
    if (!Array.isArray(end.anchors)) { out.push(`"${n}": anchors must be a list`); continue; }
    for (const id of end.anchors) if (!active.has(id)) out.push(`"${n}": anchor ${id} isn't an active statement`);
    if (new Set(end.anchors).size !== end.anchors.length) out.push(`"${n}": an anchor is listed twice`);
  }
  const [a, b] = set.ends;
  if (a && b && a.name && b.name) {
    if (a.name.toLowerCase() === b.name.toLowerCase()) out.push("both ends have the same name");
    const pair = (s) => s.ends.map((e) => (e.name || "").toLowerCase()).sort().join("|");
    if (others.some((o) => o !== set && o && Array.isArray(o.ends) && o.ends.length === 2 && pair(o) === pair(set))) out.push(`${a.name} / ${b.name} is named twice in the file`);
  }
  if (a && b && Array.isArray(a.anchors) && Array.isArray(b.anchors)) {
    const both = a.anchors.filter((id) => b.anchors.includes(id));
    if (both.length) out.push(`anchored on both ends: ${both.join(", ")}`);
    if (Math.max(a.anchors.length, b.anchors.length) < 2) out.push("at least one end needs 2 anchors");
  }
  return out;
}

module.exports = { END_CHARS, MAX_WORDS, TOP, endOrder, fit, nameLines, nameProblems };
