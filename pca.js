// PCA over the ideology x question matrix, plus placement and matching.
// No dependencies: the covariance matrix is symmetric, so Householder reduction to tridiagonal form
// and the implicit QL method (tred2 + tql2, as in EISPACK/JAMA) give all eigenvalues/eigenvectors.

function symmetricEigen(matrix) {
  const n = matrix.length;
  // Stored transposed (W[j][i] is the textbook W[j][i]): the loops below walk V by column, so they walk W by row,
  // which keeps them in cache. Same arithmetic in the same order as the textbook form, so the same results.
  const W = Array.from({ length: n }, (_, j) => Float64Array.from(matrix, (row) => row[j]));
  const d = new Float64Array(n), e = new Float64Array(n);

  // tred2
  for (let j = 0; j < n; j++) d[j] = W[j][n - 1];
  for (let i = n - 1; i > 0; i--) {
    let scale = 0, h = 0;
    for (let k = 0; k < i; k++) scale += Math.abs(d[k]);
    if (scale === 0) {
      e[i] = d[i - 1];
      for (let j = 0; j < i; j++) { d[j] = W[j][i - 1]; W[j][i] = 0; W[i][j] = 0; }
    } else {
      for (let k = 0; k < i; k++) { d[k] /= scale; h += d[k] * d[k]; }
      let f = d[i - 1];
      let g = Math.sqrt(h);
      if (f > 0) g = -g;
      e[i] = scale * g;
      h -= f * g;
      d[i - 1] = f - g;
      for (let j = 0; j < i; j++) e[j] = 0;
      for (let j = 0; j < i; j++) {
        f = d[j];
        W[i][j] = f;
        g = e[j] + W[j][j] * f;
        for (let k = j + 1; k <= i - 1; k++) { g += W[j][k] * d[k]; e[k] += W[j][k] * f; }
        e[j] = g;
      }
      f = 0;
      for (let j = 0; j < i; j++) { e[j] /= h; f += e[j] * d[j]; }
      const hh = f / (h + h);
      for (let j = 0; j < i; j++) e[j] -= hh * d[j];
      for (let j = 0; j < i; j++) {
        f = d[j]; g = e[j];
        for (let k = j; k <= i - 1; k++) W[j][k] -= f * e[k] + g * d[k];
        d[j] = W[j][i - 1];
        W[j][i] = 0;
      }
    }
    d[i] = h;
  }
  for (let i = 0; i < n - 1; i++) {
    W[i][n - 1] = W[i][i];
    W[i][i] = 1;
    const h = d[i + 1];
    if (h !== 0) {
      for (let k = 0; k <= i; k++) d[k] = W[i + 1][k] / h;
      for (let j = 0; j <= i; j++) {
        let g = 0;
        for (let k = 0; k <= i; k++) g += W[i + 1][k] * W[j][k];
        for (let k = 0; k <= i; k++) W[j][k] -= g * d[k];
      }
    }
    for (let k = 0; k <= i; k++) W[i + 1][k] = 0;
  }
  for (let j = 0; j < n; j++) { d[j] = W[j][n - 1]; W[j][n - 1] = 0; }
  W[n - 1][n - 1] = 1;
  e[0] = 0;

  // tql2
  for (let i = 1; i < n; i++) e[i - 1] = e[i];
  e[n - 1] = 0;
  let f = 0, tst1 = 0;
  const eps = 2 ** -52;
  for (let l = 0; l < n; l++) {
    tst1 = Math.max(tst1, Math.abs(d[l]) + Math.abs(e[l]));
    let m = l;
    while (m < n && Math.abs(e[m]) > eps * tst1) m++;
    if (m > l) {
      do {
        let g = d[l];
        let p = (d[l + 1] - g) / (2 * e[l]);
        let r = Math.hypot(p, 1);
        if (p < 0) r = -r;
        d[l] = e[l] / (p + r);
        d[l + 1] = e[l] * (p + r);
        const dl1 = d[l + 1];
        let h = g - d[l];
        for (let i = l + 2; i < n; i++) d[i] -= h;
        f += h;
        p = d[m];
        let c = 1, c2 = c, c3 = c, s = 0, s2 = 0;
        const el1 = e[l + 1];
        for (let i = m - 1; i >= l; i--) {
          c3 = c2; c2 = c; s2 = s;
          g = c * e[i];
          h = c * p;
          r = Math.hypot(p, e[i]);
          e[i + 1] = s * r;
          s = e[i] / r;
          c = p / r;
          p = c * d[i] - s * g;
          d[i + 1] = h + s * (c * g + s * d[i]);
          for (let k = 0; k < n; k++) {
            h = W[i + 1][k];
            W[i + 1][k] = s * W[i][k] + c * h;
            W[i][k] = c * W[i][k] - s * h;
          }
        }
        p = (-s * s2 * c3 * el1 * e[l]) / dl1;
        e[l] = s * p;
        d[l] = c * p;
      } while (Math.abs(e[l]) > eps * tst1);
    }
    d[l] += f;
    e[l] = 0;
  }

  // Columns of V (rows of W) are eigenvectors; return them sorted by eigenvalue, largest first.
  return Array.from(d, (value, i) => ({ value: Math.max(value, 0), vector: Array.from(W[i]) }))
    .sort((x, y) => y.value - x.value);
}


const dot = (x, y) => x.reduce((sum, xi, i) => sum + xi * y[i], 0);

// Mean and covariance of the profiles, by statement. An ideology with no known position on a
// statement (null) is filled with that statement's mean over the ideologies that have one, so after
// centring it adds nothing to the lines. Also returns the centred rows.
function covariance(rows) {
  const m = rows.length;
  const n = rows[0].length;
  const mean = Array.from({ length: n }, (_, j) => {
    let s = 0, c = 0;
    for (const r of rows) if (r[j] != null) { s += r[j]; c++; }
    return c ? s / c : 0;
  });
  const centered = rows.map((r) => r.map((x, j) => (x == null ? 0 : x - mean[j])));

  // Row by row over the answered statements alone: a blank is 0 after centring and adds nothing to any sum, and four in
  // five are blank. The sums are the same numbers, added in the same order.
  const sums = Array.from({ length: n }, () => new Float64Array(n));
  for (const row of centered) {
    const at = [];
    for (let j = 0; j < n; j++) if (row[j] !== 0) at.push(j);
    for (let p = 0; p < at.length; p++) {
      const x = row[at[p]], sum = sums[at[p]];
      for (let q = p; q < at.length; q++) sum[at[q]] += x * row[at[q]];
    }
  }
  const cov = Array.from({ length: n }, () => new Array(n));
  for (let i = 0; i < n; i++) for (let j = i; j < n; j++) cov[i][j] = cov[j][i] = sums[i][j] / (m - 1);
  return { mean, cov, centered };
}

// The lines of a covariance matrix: its eigenvectors carrying variance, biggest first.
function componentsOf(cov) {
  const eig = symmetricEigen(cov);
  const total = eig.reduce((s, e) => s + e.value, 0);
  return eig
    .filter((e) => e.value / total > 1e-9) // at most m-1 components carry any variance
    .map((e) => {
      // Eigenvector signs are arbitrary; make the largest loading positive so axes are stable.
      const big = e.vector.reduce((b, x) => (Math.abs(x) > Math.abs(b) ? x : b), 0);
      const vector = big < 0 ? e.vector.map((x) => -x) : e.vector;
      return { eigenvalue: e.value, share: e.value / total, vector };
    });
}

// Builds the axes from the reference profiles. `varianceTarget` decides how many
// axes are kept: the fewest that together explain that share of the variance.
function buildModel(ideologies, opts = {}) {
  const { varianceTarget = 0.8, minAxes = 2 } = opts;
  const { mean, cov } = covariance(ideologies.map((i) => i.profile));
  const components = componentsOf(cov);

  let kept = 0;
  for (let cum = 0; kept < components.length && (cum < varianceTarget || kept < minAxes); kept++) {
    cum += components[kept].share;
  }

  // The profiles stay on the model: the placement context measures the noise on their answered cells (answeredNoise).
  const model = { mean, components, kept, ideologies: [], profiles: ideologies.map((i) => i.profile) };
  if (opts.skipExtras) return model;
  // The real lines are counted on this bare model (parallel analysis) before anything is placed on
  // them; the build counts them once and passes `realLines` in.
  model.realLines = opts.realLines ?? meaningfulAxes(model, ideologies);
  model.ideologies = ideologies.map((i) => ({ ...i }));
  model.ideologies.forEach((i) => { Object.assign(i, locate(model, i.profile)); i.scores = positions(model, i.profile, i.at); });
  return model;
}

// Varimax rotation of the first k components: turns them within the space they span so each one is
// driven by a separate cluster of statements rather than a blend of everything, as factor analysis
// does before naming factors. The lines come out at an angle to each other (each is scaled to unit length after the
// turn), not perpendicular, so which lines are used changes the distances matching takes. Returns
// components in the same shape (unit vector, eigenvalue = the sum of its squared rotated loadings, share), biggest first,
// followed by the untouched components after k.
function varimax(model, k, { iters = 100 } = {}) {
  const total = model.components.reduce((s, c) => s + c.eigenvalue, 0);
  const n = model.mean.length;
  const L = Array.from({ length: n }, (_, j) => model.components.slice(0, k).map((c) => c.vector[j] * Math.sqrt(c.eigenvalue)));
  for (let it = 0; it < iters; it++) {
    let turned = false;
    for (let a = 0; a < k; a++) for (let b = a + 1; b < k; b++) {
      let A = 0, B = 0, C = 0, D = 0;
      for (const r of L) { const u = r[a] ** 2 - r[b] ** 2, v = 2 * r[a] * r[b]; A += u; B += v; C += u * u - v * v; D += 2 * u * v; }
      const phi = 0.25 * Math.atan2(D - (2 * A * B) / n, C - (A * A - B * B) / n);
      if (Math.abs(phi) < 1e-10) continue;
      turned = true;
      const cs = Math.cos(phi), sn = Math.sin(phi);
      for (const r of L) { const x = r[a], y = r[b]; r[a] = cs * x + sn * y; r[b] = -sn * x + cs * y; }
    }
    if (!turned) break;
  }
  const rotated = Array.from({ length: k }, (_, a) => {
    const eigenvalue = L.reduce((s, r) => s + r[a] ** 2, 0);
    let vector = L.map((r) => r[a] / Math.sqrt(eigenvalue));
    const big = vector.reduce((m, x) => (Math.abs(x) > Math.abs(m) ? x : m), 0);
    if (big < 0) vector = vector.map((x) => -x);
    return { eigenvalue, share: eigenvalue / total, vector };
  }).sort((x, y) => y.eigenvalue - x.eigenvalue);
  return [...rotated, ...model.components.slice(k)];
}

// The same model from parts build.js computed ahead of time (mean and the leading components), so
// the page skips the eigen-decomposition, which grows with the cube of the statement count.
// `placement`: the shipped placement context (PLACEMENT in data.js), which placing answers, the quiz's
// next-question selector and "Done" need; the shipped parts hold too few components to work it out.
function modelFromParts(ideologies, parts, placement = null) {
  const model = { mean: parts.mean, components: parts.components, kept: parts.kept, labels: parts.labels || [], span: parts.span, realLines: parts.realLines,
    placement: placementFromParts(placement), ideologies: [] };
  // An ideology's scores (drawn) are its place on the real lines (matched), from the build when shipped.
  model.ideologies = ideologies.map((i) => {
    const l = located(model, i);
    return { ...i, ...l, scores: positions(model, i.profile, l && l.at) };
  });
  return model;
}

// Gaussian elimination with partial pivoting for a small dense system.
function solve(M, b) {
  const n = b.length;
  const a = M.map((row, i) => [...row, b[i]]);
  for (let c = 0; c < n; c++) {
    let p = c;
    for (let r = c + 1; r < n; r++) if (Math.abs(a[r][c]) > Math.abs(a[p][c])) p = r;
    [a[c], a[p]] = [a[p], a[c]];
    for (let r = c + 1; r < n; r++) {
      const f = a[r][c] / a[c][c];
      for (let k = c; k <= n; k++) a[r][k] -= f * a[c][k];
    }
  }
  const x = new Array(n).fill(0);
  for (let r = n - 1; r >= 0; r--) {
    let s = a[r][n];
    for (let k = r + 1; k < n; k++) s -= a[r][k] * x[k];
    x[r] = s / a[r][r];
  }
  return x;
}

const answeredIndexes = (answers) => answers.flatMap((x, j) => (x == null ? [] : [j]));

// ---- The fit measure ------------------------------------------------------------------------------
// Everything that says how close a set of answers is to a profile is here, implemented once:
// placement (answers -> a position), the distance between two positions, the similarity scale
// (0-100%) and how precisely the answers place you (lineBars, which also drive the quiz's
// next-question selector and "Done"). Every ranking (match(), topMatch(), matchPeople(), the Compare
// page), the selector and its progress go through these functions only, so changing the measure here
// changes them all together and they cannot drift apart.
//
// Fit is distance on the real dividing lines (matchLines). Silence (null) is never scored, as "Neither" or as disagreement: a decision,
// not a default (test.js checks it). Placement reads the real lines from the answered statements
// only (see locate), and until they give every line a finite bar there is no position at all.
//
// Each real line counts by how precisely the two places are known on it: 1 / (bar² + bar²), the
// inverse of the variance of the gap between them, so a gap on a line either list is barely placed on says less. The
// weights are shares of their total (distance), so an uncertain place is neither a bonus nor a penalty:
// the lines it is surer of count for more instead. Nothing is tuned: the bars are the ones drawn
// (lineBars). An earlier weight (until 2026-12-16) multiplied each gap by a reliability without dividing by the
// total, which made less certain ideologies look closer for the same gap (Brandon).

// Where a list of answers sits on the real lines (`at`) and its bar on each (`bars`), or null until no line's bar is infinite
// (placed()). The place comes from the answers alone (fromAnswers), with no baseline pulling it toward
// the middle, so a list can sit past the furthest ideology on a line (Brandon, 2026-12-06: the
// baseline's pull at Done was 20-30% on the first lines, and someone 1.5x past the furthest ideology
// showed up next to it). Ideologies in a model carry it (modelFromParts, buildModel).
function locate(model, answers) {
  const known = answeredIndexes(answers), ctx = placementOf(model);
  if (!placed(ctx, known)) return null;
  return { at: fromAnswers(ctx, known, answers.map((x, j) => (x == null ? null : x - model.mean[j]))), // only `known` is read
    bars: lineBars(ctx, known) };
}
// Whether the answered statements give every real line a finite bar: the one condition for having a
// place at all (results, "Results so far", rankings, an ideology's or person's place).
const placed = (ctx, knownIdx) => knownIdx.length > 0 && barVariances(ctx, knownIdx).every(Number.isFinite);
const isPlaced = (model, answers) => placed(placementOf(model), answeredIndexes(answers));
// The place on the real lines from the answers alone: the least-squares fit of the answers (centred on
// the statement means) on the components, z = (AᵀA)⁻¹ Aᵀy, read on each line. Only called once placed().
function fromAnswers(ctx, knownIdx, centred) {
  const comps = ctx.model.components.slice(0, ctx.k);
  const rhs = comps.map((c) => knownIdx.reduce((s, j) => s + c.vector[j] * centred[j], 0) / ctx.noise);
  const z = solve(information(ctx, knownIdx), rhs);
  return ctx.lines.map((row) => row.reduce((s, x, a) => s + x * z[a], 0));
}
// How far a list of answers' place on each real line may be off, for drawing a range around it: its
// bars (lineBars: one standard deviation from the answers alone, Infinity on a line they don't reach,
// drawn across the whole strip). A record with shipped bars (ideologies, people) uses them; otherwise
// they are worked out from which statements are answered.
function lineSpread(model, record) {
  if (record && record.bars) return record.bars.map((b) => (b == null ? Infinity : b));
  const answers = Array.isArray(record) ? record : record.profile;
  return lineBars(placementOf(model), answeredIndexes(answers));
}
// Where a list of answers sits on the real lines, or null until placed (locate).
const place = (model, answers) => { const l = locate(model, answers); return l && l.at; };
// A list of answers as shipped by the build (ideologies in IDEOLOGIES, people in PEOPLE carry `at` and `bars`, so
// the page doesn't work it out for each; test.js checks they are current), or located here.
const located = (model, r) => (r.at && r.bars ? { at: r.at, bars: r.bars } : locate(model, r.profile));
// Scores on every component the model has, for drawing: the real lines from the answers (place());
// components past them aren't placed (0, their middle). The page draws only real lines, so that is
// only ever a model built here with every component (buildModel), whose extra scores nothing reads.
function positions(model, answers, at = place(model, answers)) {
  const k = model.components.length;
  const out = new Array(k).fill(0);
  if (at) at.slice(0, k).forEach((x, i) => { out[i] = x; });
  return out;
}

// The distance between two located lists of answers (locate): Euclidean on the real lines, each gap
// weighted by how precisely both are placed on that line (above). Scaled to the number of lines, so two
// lists equally sure of every line are as far apart as unweighted. No position is no basis for a match.
function distance(a, b) {
  if (!a || !b) return Infinity;
  let s = 0, total = 0;
  for (let k = 0; k < a.at.length; k++) {
    const w = 1 / (a.bars[k] ** 2 + b.bars[k] ** 2);
    s += w * (a.at[k] - b.at[k]) ** 2;
    total += w;
  }
  return Math.sqrt((s / total) * a.at.length);
}

// The distances from a set of answers to each of `places` (located lists of answers, such as a model's
// ideologies), or null until placed (locate): no basis to rank anyone, rather than everyone measured
// from the centre.
function fitTo(model, answers, places) {
  const you = locate(model, answers);
  return you && places.map((p) => distance(you, p));
}

// The similarity scale's 0% end: the furthest apart any two clearly placed ideologies are (drawable on every
// line). Not any two: one thinly sourced place can be any distance off, and it would stretch the scale for
// everyone. Not the typical distance either: half the list then shows 0%, and good matches read as poor ones
// (Brandon, 2026-12-16). Fixed for a model, whatever was answered; the build ships it (MODEL.span), so the page
// doesn't compare every pair.
function fitScale(model) {
  if (model.span == null) {
    const clear = model.ideologies.filter((i) => i.bars && i.bars.every((_, k) => drawable(i.bars, k)));
    const at = clear.length > 1 ? clear : model.ideologies;
    let widest = 0;
    for (let a = 0; a < at.length; a++) for (let b = a + 1; b < at.length; b++) widest = Math.max(widest, distance(at[a], at[b]));
    model.span = widest;
  }
  return model.span;
}

// The distance the quiz can't tell from the same place: what bars averaging ±SAME_BAR put between two identical sets
// of views. (Done's average when the percentage was set; kept when Done was lowered to ±1.5, since the bars are too
// narrow, so the percentages didn't move.) One allowance for everyone, not each list's own bars: those would put nearly the
// whole catalog at 100% for a thinly sourced ideology, and make A's match with B differ from B's with A.
const SAME_BAR = 2;
const sameDistance = (model) => SAME_BAR * Math.sqrt(matchLines(model));

// A distance as a similarity: 100% within sameDistance, 0% as far apart as any two clearly placed ideologies, or
// further. Without the allowance, someone sharing an ideology's every view read as an 88% match, only because the
// quiz is short (Brandon, 2026-12-16: agreeing on 15 statements and parting ways on 1 showed 83%).
const similarity = (model, d) => {
  const span = fitScale(model), same = sameDistance(model);
  if (!(span > same) || d == null) return 0;
  return Math.max(0, 1 - Math.sqrt(Math.max(0, d * d - same * same) / (span * span - same * same)));
};

// "Done", in one place: the quiz is done once your place is settled on every line and overall: no real
// line's bar (lineBars: ±1 standard deviation of your place from your answers alone, as drawn:
// lineSpread) wider than ±DONE.widest, and the bars averaging at most ±DONE.mean, in line units
// (Brandon, 2026-11-01).
// doneGap says how far a set of bars is from that (1 or less = done); placementProgress and nextQuestion
// both go through it, so the quiz asks for what "Done" needs.
// The average decides: the selector narrows the widest line, so the widest-bar limit is a floor for a
// lopsided set. Doubled to ±4 / ±2 on 2026-12-07 (Brandon), with the noise and spread measured on the
// answered cells: the bars came out 2.6x wider, and ±2 / ±1 would have taken 128 statements.
// The average lowered to ±1.5 on 2026-12-16 (Brandon), about 60 statements instead of 39, until there is a better
// measure than the bars: they are too narrow when the quiz stops, and a taker's top match still changed after 45 answers.
// Back to about 40 statements on 2026-12-17 (Brandon), once short quizzes no longer came out too near the middle
// (answeredStrengths). That takes ±3: the strengths lower the noise, so the same answers give narrower bars.
// Then ±2.5, about 45 statements, the same day (Brandon): guessing well-documented people's hidden answers from their
// place gets better fast up to about 45 answers and slowly after.
const DONE = { widest: 4, mean: 2.5 };
function doneGap(ctx, variances, done = DONE) {
  const bars = variances.map(Math.sqrt);
  return Math.max(Math.max(...bars) / done.widest, bars.reduce((t, b) => t + b, 0) / bars.length / done.mean);
}
// How far the quiz has placed you, from 0 to 1, counted in statements. Bars are infinite on every line
// until the answers reach every component (one answered statement reaches at most one more), so the way
// to Done has two stretches: reaching the components (k statements), then narrowing the bars to Done
// (the rest of the statementsToDone a taker who answers every one needs). The first moves one step with
// each answer that reaches a new component; the second by 1/doneGap, which grows from 0 (infinite bars)
// to 1 at Done. Each stretch is weighted by its number of statements, so the bar moves with every
// statement instead of averaging two scales that stalled in turn (one full by the 7th statement, the
// other empty until the 23rd: the bar sat at 50% for 16 statements, Brandon, 2026-12-06). It only grows
// as you answer and is 1 exactly at Done; "No opinion" answers don't move it. `done` is for scripts
// comparing Done targets.
function placementProgress(model, answers, done = DONE) {
  const known = answeredIndexes(answers);
  if (!known.length) return 0;
  const ctx = placementOf(model), gap = doneGap(ctx, barVariances(ctx, known), done);
  if (gap <= 1) return 1;
  const total = Math.max(ctx.k + 1, statementsToDone(model, done));
  return (Math.min(ctx.k, componentsReached(ctx, known)) + (total - ctx.k) / gap) / total;
}
// How many components the answers reach: the rank of their information.
function componentsReached(ctx, knownIdx) {
  const eig = symmetricEigen(information(ctx, knownIdx)), top = eig[0].value;
  return eig.filter((e) => e.value > top * 1e-9).length;
}

// How many statements the quiz asks before Done for a taker who answers every one (the front page's
// "N statements"). The bars depend only on which statements are answered, not on the answers, so one
// run gives the number for everyone who answers all; "No opinion" answers add statements.
// scripts/build.js ships it in data.js as DONE_STATEMENTS; test.js checks it is current. Kept on the
// model per Done target, since placementProgress weighs its stretches with it; the page seeds it from
// DONE_STATEMENTS (seedStatementsToDone) instead of working it out.
function statementsToDone(model, done = DONE) {
  const key = `${done.widest}/${done.mean}`;
  model.toDone ??= {};
  if (model.toDone[key] !== undefined) return model.toDone[key];
  const n = model.mean.length; // one entry per statement
  const ctx = placementOf(model), answers = new Array(n).fill(null), asked = new Set();
  let count = n;
  for (let i = 1; i <= n; i++) {
    const next = nextQuestion(model, answers, asked, done);
    if (!next) { count = i - 1; break; }
    asked.add(next.q);
    answers[next.q] = 1;
    if (doneGap(ctx, barVariances(ctx, answeredIndexes(answers)), done) <= 1) { count = i; break; }
  }
  return (model.toDone[key] = count);
}
// The order the quiz asks every statement in for a taker who answers every one: nextQuestion depends on
// which statements are answered, not how, so one walk gives it for all such takers. scripts/build.js
// ships it in data.js as QUIZ_ORDER for the home page's example taker, who can't afford the selector
// on the page (two thirds of a second in Node for the whole order); test.js checks it is current.
function quizOrder(model, done = DONE) {
  const answers = new Array(model.mean.length).fill(null), asked = new Set(), order = [];
  for (let next; (next = nextQuestion(model, answers, asked, done)); ) {
    asked.add(next.q);
    answers[next.q] = 1;
    order.push(next.q);
  }
  return order;
}
function seedStatementsToDone(model, count, done = DONE) {
  (model.toDone ??= {})[`${done.widest}/${done.mean}`] = count;
}
// The quiz's length in minutes for that many statements, as the front page states it: 10 to 15 seconds a
// statement (the rate behind its first "48 statements (8–12 minutes)", 2026-11-03).
function quizMinutes(statements) {
  return `${Math.round(statements * 10 / 60)}–${Math.round(statements * 15 / 60)}`;
}

// The placement context answers are placed with: shipped (modelFromParts), or worked out from a
// model built here (buildModel), which has every component.
function placementOf(model) {
  if (model.placement === undefined) model.placement = placementContext(model);
  if (!model.placement) throw new Error("This model has no placement context: pass PLACEMENT to modelFromParts.");
  return model.placement;
}
// ---- End of the fit measure -----------------------------------------------------------------------

// Ranks ideologies by fit, nearest first, with each one's similarity. Until the answers are placed (locate) there is
// no basis to rank: every ideology is at distance 0 and 0% similarity, in catalog order.
function match(model, answers) {
  const d = fitTo(model, answers, model.ideologies);
  const ranked = model.ideologies
    .map((i, k) => ({ ...i, distance: d ? d[k] : 0, similarity: d ? similarity(model, d[k]) : 0 }))
    .sort((x, y) => x.distance - y.distance);
  return { you: positions(model, answers), ranked };
}

// The index of the smallest distance; ties (and no basis at all) go to the earlier one, as in match().
function nearest(d) {
  let best = 0;
  if (d) for (let k = 1; k < d.length; k++) if (d[k] < d[best]) best = k;
  return best;
}
// The id match() would rank first, without sorting or similarities.
const topMatch = (model, answers) => model.ideologies[nearest(fitTo(model, answers, model.ideologies))].id;

// The dividing lines that are real (they beat shuffled noise, see meaningfulAxes): matching, placing
// answers and the quiz's progress all use these, however many are stable enough to draw
// (STABLE_LINES). Counted once per model (buildModel) and shipped with it (build.js).
function matchLines(model) {
  if (model.realLines == null) throw new Error("This model has no count of real lines (realLines): build it with buildModel or ship it from build.js.");
  return Math.min(model.components.length, model.realLines);
}

// Ranks people (or any profiles: the Compare page ranks one ideology against another this way) by fit,
// on the same scale as ideologies, closest first. Nothing answered: an empty list.
function matchPeople(model, answers, people) {
  const d = fitTo(model, answers, people.map((p) => located(model, p)));
  if (!d) return [];
  return people.map((p, k) => ({ ...p, distance: d[k], similarity: similarity(model, d[k]) }))
    .sort((a, b) => a.distance - b.distance);
}

// Picks the unasked statement that brings the bars closest to Done (doneGap), from
// the covariance with that statement added (an exact rank-one update, lineVariancesWith). It depends on
// which statements you answered, not how: "No opinion" leaves a statement asked but unknown. Until the
// answers reach every line (bars still infinite: the first k answers at least), the baseline's
// covariance (posteriorCov) ranks the statements instead, the same narrowing measured from the
// ideologies' spread. `worst` is the gap to Done after answering it. `done` is for scripts comparing
// Done targets.
function nextQuestion(model, answers, asked, done = DONE) {
  const ctx = placementOf(model), known = answeredIndexes(answers);
  const C = barVariances(ctx, known).every(isFinite) ? barCov(ctx, known) : posteriorCov(ctx, known), v = lineVariances(ctx, C);
  let best = null;
  for (let q = 0; q < answers.length; q++) {
    if (asked.has(q)) continue;
    const worst = doneGap(ctx, lineVariancesWith(ctx, C, v, q), done);
    if (!best || worst < best.worst) best = { q, worst };
  }
  return best;
}

// How many dividing lines are stable enough to name and draw (build.js, app.js), however many beat noise: the
// lines that come back the same when the ideologies are resampled (bootstrap of the rotated lines: congruence >= 0.85 with the
// full-data line in at least 80% of resamples, at 17 and at 18 real lines). Lines past it are in a
// collapsed section, named from a bank (audits/line-labels.json `smaller`), since each resample gives a different line there. Lines once counted stable can stop passing
// as audits come in (gender roles and regional autonomy did), so the test is rerun when named lines lose their names.
const STABLE_LINES = 8;

// How many dividing lines the results draw and name (app.js; the About page's caption, stamped by pages.js):
// the real ones (matchLines), at least 2 and at most the stable ones.
const shownLines = (model) => Math.min(STABLE_LINES, model.components.length, Math.max(2, matchLines(model)));

// Parallel analysis: how many axes reflect real structure rather than noise. Each run shuffles
// every statement's answers independently across ideologies (keeping each statement's spread
// but destroying any pattern between statements) and recomputes the eigenvalues. An axis
// counts as real if its eigenvalue beats the same-rank eigenvalue in `quantile` of the runs.
// Deterministic (seeded), so the result is stable between builds.
function meaningfulAxes(model, ideologies, { runs = 60, quantile = 0.95, seed = 12345 } = {}) {
  // mulberry32: the earlier generator lost precision past 2^53 and repeated after about 10,000 numbers, fewer than one
  // run needs.
  let state = seed;
  const rand = () => {
    state = (state + 0x6d2b79f5) | 0;
    let t = Math.imul(state ^ (state >>> 15), 1 | state);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
  const rows = ideologies.map((i) => i.profile);
  const m = rows.length, n = rows[0].length;
  const random = [];
  for (let run = 0; run < runs; run++) {
    const cols = Array.from({ length: n }, (_, j) => {
      const col = rows.map((r) => r[j]);
      for (let i = m - 1; i > 0; i--) { const k = Math.floor(rand() * (i + 1)); [col[i], col[k]] = [col[k], col[i]]; }
      return col;
    });
    const shuffled = Array.from({ length: m }, (_, i) => ({ profile: cols.map((c) => c[i]) }));
    random.push(buildModel(shuffled, { skipExtras: true }).components.map((c) => c.eigenvalue));
  }
  let count = 0;
  for (const c of model.components) {
    const sorted = random.map((r) => r[count] || 0).sort((a, b) => a - b);
    if (c.eigenvalue > sorted[Math.min(runs - 1, Math.floor(quantile * runs))]) count++;
    else break;
  }
  return count;
}

// The placement context: how precisely a list of answers is placed on each real line. Depends only on WHICH
// statements have a recorded position, never on the answers, so unusual views are not penalized.
// Bayesian: before any evidence, a position is as spread out as the ideologies are on each dividing
// line (answeredSpread); each recorded statement narrows that along the lines it measures, weighted
// by the leftover noise per statement (answeredNoise). Precision is judged on the lines matching uses
// (`rotated`: the rotated real lines, which span the same space as the first k components; the
// components themselves without).
// Each statement counts at its measured strength (answeredStrengths), not the one the components give it, which
// its blanks shrink.
function placementContext(model, { lines, rotated, noise: measured, strengths: known } = {}) {
  const k = Math.max(2, Math.min(lines ?? matchLines(model), model.components.length));
  // `strengths`: answeredStrengths measured before on the same model (the build keeps it in audits/lines.json).
  const strengths = known ?? answeredStrengths(model, k);
  // `noise`: answeredNoise measured before on the same model (the build keeps it in audits/lines.json).
  const noise = measured ?? answeredNoise(model, k);
  const spread = answeredSpread(model, k);
  const comps = model.components.slice(0, k);
  // lines[i][a]: line i's loading on component a, so a score on line i is Σ_a lines[i][a] · score on a.
  const toLines = rotated ? rotated.slice(0, k).map((r) => comps.map((c) => dot(r.vector, c.vector)))
    : comps.map((_, i) => comps.map((__, a) => (a === i ? 1 : 0)));
  return { model: { components: strengthened(comps, strengths) }, k, noise, spread, lines: toLines };
}

// The components with each statement's loadings times its strength.
const strengthened = (comps, strengths) => comps.map((c) => ({ ...c, vector: c.vector.map((x, j) => x * strengths[j]) }));

// How strongly each statement's answers really move along the first k components, as a multiple of its loadings. The
// covariance behind the components fills each blank with the statement's mean, so a statement few ideologies answer
// looks weaker than its answers are: on the least answered fifth, answers came out 1.6x as far from the mean as the
// components expected. The quiz asks the well-answered statements first, so the later ones pushed a taker outward: at
// 40 answers Haiku's personas sat at 70% of their distance from the middle with every answer, and at 93% with the
// strengths measured (2026-12-17).
// Each ideology is placed from its own answers, with the ideologies' spread (answeredSpread) as the starting point;
// each statement's multiple is then fitted on the ideologies that answered it, and the two steps repeat until the
// multiples settle. One with few answers leans on what is usual for statements answered about as often (a straight
// line on the log of the share answering), by how much the multiples really vary around it. Nothing is set by hand.
// Only the ratios matter to a place's shape, so they are scaled to leave the loadings' total size as it was: places
// and bars stay in about the same units.
function answeredStrengths(model, k) {
  if (!model.profiles) throw new Error("This model has no profiles to measure the strengths on: build it with buildModel.");
  const comps = model.components.slice(0, k), spread = answeredSpread(model, k), n = model.mean.length;
  const V = Array.from({ length: n }, (_, j) => comps.map((c) => c.vector[j]));
  const rows = model.profiles.map((p) => ({ p, known: answeredIndexes(p) })).filter((r) => r.known.length);
  const share = V.map((_, j) => Math.log(Math.max(1, rows.filter((r) => r.p[j] != null).length) / rows.length));
  const cells = rows.reduce((s, r) => s + r.known.length, 0);
  let b = V.map(() => 1), noise = rows.reduce((s, r) => s + r.known.reduce((t, j) => t + (r.p[j] - model.mean[j]) ** 2, 0), 0) / cells || 1e-6;
  for (let it = 0; it < 200; it++) {
    const xx = new Float64Array(n), xy = new Float64Array(n), yy = new Float64Array(n);
    for (const { p, known } of rows) {
      const M = comps.map((_, a) => comps.map((__, c) => (a === c ? 1 / spread[a] : 0))), rhs = new Array(k).fill(0);
      for (const j of known) {
        const v = V[j], w = b[j] / noise, y = p[j] - model.mean[j];
        for (let a = 0; a < k; a++) { const f = w * b[j] * v[a], row = M[a]; rhs[a] += w * v[a] * y; for (let c = a; c < k; c++) row[c] += f * v[c]; }
      }
      for (let a = 0; a < k; a++) for (let c = 0; c < a; c++) M[a][c] = M[c][a];
      const C = inverse(M), z = C.map((r) => dot(r, rhs));
      for (const j of known) {
        const v = V[j], x = dot(v, z), y = p[j] - model.mean[j];
        let own = 0; // the place's own uncertainty, read on this statement
        for (let a = 0; a < k; a++) { const row = C[a]; let t = row[a] * v[a] / 2; for (let c = a + 1; c < k; c++) t += row[c] * v[c]; own += 2 * v[a] * t; }
        xx[j] += x * x + own; xy[j] += x * y; yy[j] += y * y;
      }
    }
    const js = V.map((_, j) => j).filter((j) => xx[j] > 1e-9);
    const raw = js.map((j) => xy[j] / xx[j]), err = js.map((j) => noise / xx[j]), x = js.map((j) => share[j]);
    let vary = 0.1, at = raw;
    for (let r = 0; r < 100; r++) {
      const w = err.map((e) => 1 / (e + vary)), W = w.reduce((s, y) => s + y, 0), mx = dot(w, x) / W, my = dot(w, raw) / W;
      const sxx = w.reduce((s, y, i) => s + y * (x[i] - mx) ** 2, 0);
      const slope = sxx > 1e-9 ? w.reduce((s, y, i) => s + y * (x[i] - mx) * (raw[i] - my), 0) / sxx : 0;
      at = x.map((y) => my + slope * (y - mx));
      const next = Math.max(1e-6, w.reduce((s, y, i) => s + y * y * ((raw[i] - at[i]) ** 2 - err[i]), 0) / w.reduce((s, y) => s + y * y, 0));
      const settled = Math.abs(next - vary) < 1e-9;
      vary = next;
      if (settled) break;
    }
    const was = b;
    b = b.slice();
    js.forEach((j, i) => { b[j] = (raw[i] / err[i] + at[i] / vary) / (1 / err[i] + 1 / vary); });
    noise = Math.max(1e-6, V.reduce((s, _, j) => s + yy[j] - 2 * b[j] * xy[j] + b[j] ** 2 * xx[j], 0) / cells);
    if (Math.max(...b.map((y, j) => Math.abs(y - was[j]))) < 1e-3) break;
  }
  const size = (f) => V.reduce((s, v, j) => s + f(j) ** 2 * dot(v, v), 0), scale = Math.sqrt(size(() => 1) / size((j) => b[j]));
  return b.map((y) => y * scale);
}

// The inverse of a small symmetric positive-definite matrix, in place on its upper half (sweep operator).
function inverse(M) {
  const n = M.length, a = M.map((r) => Float64Array.from(r)), col = new Float64Array(n);
  for (let p = 0; p < n; p++) {
    const d = a[p][p];
    for (let i = 0; i < n; i++) col[i] = i < p ? a[i][p] : a[p][i];
    for (let i = 0; i < n; i++) {
      if (i === p) continue;
      const f = col[i] / d, row = a[i];
      for (let j = i; j < n; j++) if (j !== p) row[j] -= f * col[j];
    }
    for (let i = 0; i < n; i++) if (i < p) a[i][p] = col[i] / d; else if (i > p) a[p][i] = col[i] / d;
    a[p][p] = -1 / d;
  }
  return a.map((r, i) => Array.from(r, (_, j) => -(j >= i ? a[i][j] : a[j][i])));
}

// The leftover noise per statement: how far an answer sits from what the real lines predict for it, measured
// on the answers the ideologies gave, never on the statements they left blank, and on ideologies the lines
// were not fitted to. The ideologies are split into NOISE_FOLDS groups (by their order); the lines are fitted
// to all groups but one, and each ideology of the group left out is placed from its own answers (fromAnswers'
// fit on the first k components); its leftover is pooled over all groups, divided by the answers left over
// after fitting k components (Σ residual² / Σ (answers − k)). Ideologies with no more answers than components
// fit exactly and say nothing about it. Measured on the ideologies the lines were fitted to, the leftover came
// out 1.25x too small (0.620 against 0.77 left out), and bars too narrow; subtracting the k numbers per
// statement the lines take overshot (0.881), because the lines come from the covariance with blanks filled,
// not from a fit to the answered cells (2026-12-10). With the measured noise, places from 70% of an ideology's
// answers fall within one bar 70% of the time and two bars 95%, on ideologies left out of the lines. More
// groups fit the lines to more of the landscape: 10 gave 0.769 and 5 gave 0.779.
const NOISE_FOLDS = 10;
function answeredNoise(model, k) {
  if (!model.profiles) throw new Error("This model has no profiles to measure the noise on: build it with buildModel.");
  let leftover = 0, spare = 0;
  for (let f = 0; f < NOISE_FOLDS; f++) {
    const fitted = buildModel(model.profiles.filter((_, i) => i % NOISE_FOLDS !== f).map((profile) => ({ profile })), { skipExtras: true });
    const comps = strengthened(fitted.components.slice(0, k), answeredStrengths(fitted, k)); // the strengths fitted without them too
    for (const profile of model.profiles.filter((_, i) => i % NOISE_FOLDS === f)) {
      const known = answeredIndexes(profile);
      if (known.length <= k) continue;
      const M = comps.map(() => new Array(k).fill(0));
      for (const j of known) for (let a = 0; a < k; a++) for (let b = 0; b < k; b++) M[a][b] += comps[a].vector[j] * comps[b].vector[j];
      const z = solve(M, comps.map((c) => known.reduce((t, j) => t + c.vector[j] * (profile[j] - fitted.mean[j]), 0)));
      if (!z.every(Number.isFinite)) continue;
      for (const j of known) leftover += (profile[j] - fitted.mean[j] - comps.reduce((t, c, a) => t + c.vector[j] * z[a], 0)) ** 2;
      spare += known.length - k;
    }
  }
  return spare ? leftover / spare : 1e-6;
}

// How spread out the ideologies are along each of the first k components, measured on the answers they gave:
// for each pair of statements, the covariance over the ideologies that answered both (divided by how many
// did, less one), projected on the component (Σ_ij v_i v_j C_ij). The eigenvalues can't serve: the
// covariance they come from fills each blank with the statement mean, and 78% of the landscape is blank,
// so they put the ideologies about a third as far apart as their places are (2026-12-07).
function answeredSpread(model, k) {
  if (!model.profiles) throw new Error("This model has no profiles to measure the spread on: build it with buildModel.");
  const n = model.mean.length, S = new Float64Array(n * n), N = new Float64Array(n * n);
  for (const profile of model.profiles) {
    const known = answeredIndexes(profile);
    for (const i of known) {
      const di = profile[i] - model.mean[i];
      for (const j of known) { S[i * n + j] += di * (profile[j] - model.mean[j]); N[i * n + j]++; }
    }
  }
  return model.components.slice(0, k).map((c) => {
    let s = 0;
    for (let i = 0; i < n; i++) {
      if (!c.vector[i]) continue;
      for (let j = 0; j < n; j++) { const m = N[i * n + j]; if (m > 1) s += c.vector[i] * c.vector[j] * S[i * n + j] / (m - 1); }
    }
    if (!(s > 0)) throw new Error(`A component has no positive spread on the answered cells.`);
    return s;
  });
}

// The placement context, rebuilt from what the build ships (PLACEMENT in data.js): the page's MODEL
// carries only the rotated lines, not the unrotated components or the noise level.
function placementFromParts(parts) {
  return parts && { model: { components: parts.components }, k: parts.k, noise: parts.noise,
    spread: parts.components.map((c) => c.spread),
    lines: parts.lines || parts.components.map((_, i) => parts.components.map((__, a) => (a === i ? 1 : 0))) };
}

// The posterior covariance on the components, C = (S⁻¹ + AᵀA / noise)⁻¹ (S: answeredSpread), for statements `knownIdx`.
function posteriorCov(ctx, knownIdx) {
  const { model, k, noise } = ctx;
  const comps = model.components.slice(0, k);
  const M = comps.map(() => comps.map(() => 0));
  for (const j of knownIdx) {
    for (let a = 0; a < k; a++) {
      const x = comps[a].vector[j] / noise;
      for (let b = a; b < k; b++) M[a][b] += x * comps[b].vector[j];
    }
  }
  for (let a = 0; a < k; a++) { M[a][a] += 1 / ctx.spread[a]; for (let b = 0; b < a; b++) M[a][b] = M[b][a]; }
  return comps.map((_, i) => solve(M, comps.map((__, j) => (j === i ? 1 : 0)))); // M⁻¹ (symmetric)
}
// Each line's variance under covariance C.
const lineVariances = (ctx, C) => ctx.lines.map((row) => row.reduce((s, x, a) => s + x * row.reduce((t, y, b) => t + C[a][b] * y, 0), 0));
// Each line's variance after also answering statement j (exact rank-one update of C), without rebuilding C.
function lineVariancesWith(ctx, C, v, j) {
  const u = ctx.model.components.slice(0, ctx.k).map((c) => c.vector[j]);
  const Cu = C.map((r) => r.reduce((s, x, b) => s + x * u[b], 0));
  const denom = ctx.noise + u.reduce((s, x, a) => s + x * Cu[a], 0);
  return ctx.lines.map((row, i) => v[i] - row.reduce((s, x, a) => s + x * Cu[a], 0) ** 2 / denom);
}
// ---- Bars: how far a place may be off, from the answers alone ----
// The information the answered statements give about the components, without the baseline: AᵀA / noise
// (posteriorCov adds the baseline, S⁻¹, to it).
function information(ctx, knownIdx) {
  const comps = ctx.model.components.slice(0, ctx.k), k = ctx.k;
  const M = comps.map(() => new Array(k).fill(0));
  for (const j of knownIdx) {
    for (let a = 0; a < k; a++) {
      const x = comps[a].vector[j] / ctx.noise;
      for (let b = a; b < k; b++) M[a][b] += x * comps[b].vector[j];
    }
  }
  for (let a = 0; a < k; a++) for (let b = 0; b < a; b++) M[a][b] = M[b][a];
  return M;
}
// Each real line's variance from the answers alone: Infinity on a line they don't reach (a line with a
// share in a direction no answered statement measures). From the eigen decomposition of the information
// (a pseudo-inverse); a direction counts as measured above 1e-9 of the best-measured one, as components
// count as carrying variance (buildModel).
function barVariances(ctx, knownIdx) {
  if (!knownIdx.length) return ctx.lines.map(() => Infinity);
  const eig = symmetricEigen(information(ctx, knownIdx)), top = eig[0].value;
  return ctx.lines.map((row) => {
    let v = 0;
    for (const e of eig) {
      const x = dot(row, e.vector);
      if (e.value > top * 1e-9) v += (x * x) / e.value;
      else if (x * x > 1e-9 * dot(row, row)) return Infinity;
    }
    return v;
  });
}
// The bars: ±1 standard deviation of a place on each real line, from the answers alone. What the page
// draws (lineSpread), who is shown (uncertainty) and the quiz's Done (DONE) all use them.
const lineBars = (ctx, knownIdx) => barVariances(ctx, knownIdx).map(Math.sqrt);
// The covariance on the components from the answers alone, once they reach every line (information
// invertible): the selector's rank-one updates start from it (nextQuestion).
function barCov(ctx, knownIdx) {
  const M = information(ctx, knownIdx);
  return M.map((_, i) => solve(M, M.map((__, j) => (j === i ? 1 : 0))));
}

// Who is shown: every ideology, person and AI model whose known positions reach every dividing line, so that it has
// a place at all (locate), with bars averaging at most ±MAX_MEAN_BAR. The limit keeps out thin records, with barely
// more answers than there are lines, whose place one answer can move a long way; not ones merely vague (Brandon,
// 2026-12-17). No limit on a single line's bar: the distance counts an uncertain line for less instead.
const MAX_MEAN_BAR = 8;
function uncertainty(ctx, profile) {
  const bars = lineBars(ctx, answeredIndexes(profile));
  const mean = bars.reduce((t, x) => t + x, 0) / bars.length, worst = Math.max(...bars);
  return { known: answeredIndexes(profile).length, bars, worst, mean, placed: mean <= MAX_MEAN_BAR }; // an unreached line makes the mean infinite
}

// Whether a place is drawn on line i (a map's axis or a line strip): its bar there is at most ±4. A drawing
// limit only, as one far-off dot would squash all the others; ranking, lists and pages never use it (Brandon, 2026-12-16).
const DRAWN_BAR = 4;
const drawable = (bars, i) => bars[i] != null && bars[i] <= DRAWN_BAR;

// How far off a distance may be from placement error alone, for a list of answers with positions on
// `knownIdx`: its variance on every line, each weighted as distance() does between two such lists
// (w = 1 / bar², so s² = lines² / Σ 1 / bar²). For every statement answered: the closest two ideologies
// can be and still be told apart (build.js).
const distanceSpread = (ctx, knownIdx) => ctx.k / Math.sqrt(barVariances(ctx, knownIdx).reduce((t, v) => t + 1 / v, 0));

// Describes an axis by the statements that load on it most and the ideologies at each end.
function describeAxis(model, index, questions, count = 3) {
  const c = model.components[index];
  const byLoading = c.vector.map((w, q) => ({ q, text: questions[q].text, w })).sort((x, y) => y.w - x.w);
  const byScore = model.ideologies.slice().sort((x, y) => x.scores[index] - y.scores[index]);
  return {
    positive: byLoading.slice(0, count),
    negative: byLoading.slice(-count).reverse(),
    // The line's cluster: its strongest statements whichever end they point to, among those mostly
    // about this line (over half their squared weight across the drawn lines is on it), so one shared
    // with another line isn't shown as this line's. A rotated line usually loads on one end only.
    cluster: byLoading.filter((p) => {
      const lines = model.components.slice(0, model.labels ? Math.min(model.labels.length, STABLE_LINES) : index + 1);
      return p.w * p.w > lines.reduce((s, l) => s + l.vector[p.q] ** 2, 0) / 2;
    }).sort((x, y) => Math.abs(y.w) - Math.abs(x.w)).slice(0, count * 2),
    lowEnd: byScore.slice(0, 2).map((i) => i.name),
    highEnd: byScore.slice(-2).reverse().map((i) => i.name),
  };
}

// Share links carry only the answers, by slot in SHARE_SLOTS (audits/share-slots.json, append-only), so links
// keep working as statements are added. "4." links (2026-11-07, Brandon: long links weren't being shared) are
// gap-packed: one URL-safe character per answered slot, holding how many slots were skipped before it (0-11) and
// the answer (0-4 for strongly disagree..strongly agree): 5 x 12 = 60 characters, plus 4 that skip 12, 24, 48 or
// 96 more slots. A typical result (~48 answers) is ~66 characters; unanswered slots cost nothing.
// Older links still open: "3." holds one character per slot (0-4, "-" for skipped, not asked or no longer asked;
// trailing "-" dropped, missing slots read as not asked); "2." (before v1.0) exactly one per v1.0 statement, which
// are the first V2_SLOTS slots.
const SHARE_CODE = "01234";
const V2_SLOTS = 490;
const SHARE_B64 = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
const SHARE_SKIPS = [12, 24, 48, 96]; // characters 60..63
function encodeShare(given, ids, slots) {
  const at = new Map(ids.map((id, j) => [id, j]));
  let out = "", gap = 0;
  for (const id of slots) {
    const a = at.has(id) ? given[at.get(id)] : null;
    if (a == null) { gap++; continue; }
    for (let k = SHARE_SKIPS.length - 1; k >= 0; k--) while (gap >= 12 && gap >= SHARE_SKIPS[k]) { out += SHARE_B64[60 + k]; gap -= SHARE_SKIPS[k]; }
    out += SHARE_B64[gap * 5 + a + 2];
    gap = 0;
  }
  return "4." + out;
}
// Answers indexed like `ids`, or null if the string isn't a share link.
function decodeShare(s, ids, slots) {
  const at = new Map(slots.map((id, k) => [id, k]));
  const v4 = /^4\.([A-Za-z0-9_-]*)$/.exec(s || "");
  if (v4) {
    const bySlot = new Map();
    let pos = 0;
    for (const ch of v4[1]) {
      const c = SHARE_B64.indexOf(ch);
      if (c >= 60) { pos += SHARE_SKIPS[c - 60]; continue; }
      pos += Math.floor(c / 5);
      if (pos >= slots.length) return null;
      bySlot.set(pos, (c % 5) - 2);
      pos++;
    }
    return ids.map((id) => (bySlot.has(at.get(id)) ? bySlot.get(at.get(id)) : null));
  }
  const m = /^([23])\.([0-4-]*)$/.exec(s || "");
  if (!m || m[2].length > slots.length || (m[1] === "2" && m[2].length !== V2_SLOTS)) return null;
  return ids.map((id) => {
    const c = m[2][at.get(id)];
    return c == null || c === "-" ? null : SHARE_CODE.indexOf(c) - 2;
  });
}


// How distinctive an answer is: its distance from the average ideology's answer to that statement
// (model.mean). Key positions are listed most distinctive first everywhere: an ideology's "what it
// stands for", its page and a person's page.
function distinctiveness(mean, profile, j) { return Math.abs(profile[j] - mean[j]); }

if (typeof module !== "undefined") {
  module.exports = { STABLE_LINES, shownLines, matchLines, place, locate, isPlaced, positions, posteriorCov, lineSpread, drawable, distance, fitTo, fitScale, similarity, topMatch, answeredIndexes, encodeShare, decodeShare, symmetricEigen, covariance, componentsOf, buildModel, modelFromParts, varimax, match, matchPeople, nextQuestion, meaningfulAxes, placementContext, answeredNoise, answeredStrengths, uncertainty, distanceSpread, lineBars, barVariances, MAX_MEAN_BAR, DONE, doneGap, placementFromParts, placementProgress, statementsToDone, seedStatementsToDone, quizOrder, quizMinutes, describeAxis, distinctiveness };
}
