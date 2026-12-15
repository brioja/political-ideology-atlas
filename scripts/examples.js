// The home page's example results, made at build time (Brandon, 2026-12-15: random ones made in the browser kept
// showing the same people, the few who sit near many ideologies). One example per historical person, with that
// person as the closest match, so every one of them comes up equally often; living people are left out, since an
// example can pair one with an ideology they'd reject. scripts/build.js ships them in people.js as EXAMPLES:
// [answers as a share link's code, statements asked]. The page matches the answers with the live model itself.
//
// Each is a simulated test-taker who mostly thinks like the person: the person's own answers, with the statements they
// have no known position on answered as one of two of their five nearest ideologies would (a taker drawn from
// ideologies alone never led to 89 of 197 people, Churchill and Plato among them, 2026-12-15). The taker answers in the
// quiz's own order (QUIZ_ORDER), says "No opinion" to some, nudges up to a quarter of the answers by a point and stops at Done. Of the
// tries the person leads, the one whose other two people have appeared least so far is kept. A person no try leads
// has none.
const { matchPeople, placementProgress, encodeShare } = require("../pca.js");

const TRIES = 40; // at most, per person; each nudges fewer answers than the last, so someone with a close neighbour can lead
const ENOUGH = 4; // tries led by the person to choose between

// Seeded, so the same data gives the same examples (mulberry32 over the person's id).
function random(text) {
  let a = 0;
  for (const c of text) a = (Math.imul(a, 31) + c.charCodeAt(0)) | 0;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

// A simulated taker like `person`: { answers, asked }, or null when their answers can't reach Done.
function taker(model, order, person, nearest, rand, nudge) {
  const pick = (n) => Math.floor(rand() * n);
  const five = nearest.slice(0, 5), fill = [...five.splice(pick(5), 1), ...five.splice(pick(4), 1)].map((i) => i.profile);
  const replies = order.map((j) => {
    const xs = person.profile[j] != null ? [person.profile[j]] : fill.map((p) => p[j]).filter((x) => x != null);
    if (!xs.length || rand() < 0.1) return null;
    const x = xs[pick(xs.length)];
    return rand() < nudge ? Math.max(-2, Math.min(2, x + (rand() < 0.5 ? -1 : 1))) : x;
  });
  const answersTo = (n) => { const a = new Array(order.length).fill(null); for (let k = 0; k < n; k++) a[order[k]] = replies[k]; return a; };
  const done = (n) => placementProgress(model, answersTo(n)) >= 1;
  if (!done(order.length)) return null;
  // The fewest statements that reach Done, by halving: more answers never undo it.
  let lo = 0, hi = order.length;
  while (hi - lo > 1) { const mid = (lo + hi) >> 1; if (done(mid)) hi = mid; else lo = mid; }
  return { answers: answersTo(hi), asked: hi };
}

function makeExamples(model, people, order, ids, slots) {
  const past = people.filter((p) => !p.living), seen = new Map(), out = [], without = [];
  for (const person of past) {
    const rand = random(person.id), led = [];
    const nearest = matchPeople(model, person.profile, model.ideologies);
    for (let t = 0; t < TRIES && led.length < ENOUGH; t++) {
      const x = taker(model, order, person, nearest, rand, 0.25 * (1 - t / TRIES));
      if (!x) continue;
      const top = matchPeople(model, x.answers, past).slice(0, 3);
      if (top[0].id === person.id) led.push({ ...x, others: top.slice(1).map((p) => p.id) });
    }
    if (!led.length) { without.push(person.name); continue; }
    const cost = (x) => x.others.reduce((t, id) => t + (seen.get(id) || 0), 0);
    const best = led.reduce((a, b) => (cost(b) < cost(a) ? b : a));
    for (const id of best.others) seen.set(id, (seen.get(id) || 0) + 1);
    out.push([encodeShare(best.answers, ids, slots), best.asked]);
  }
  return { examples: out, without, seen };
}

module.exports = { makeExamples };
