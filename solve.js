// A faster drop-in for makefun-diff 1.0.0: run(input) returns, for every input { old, new },
// exactly the patch makefun-diff 1.0.0 returns, computed with a leaner engine.
//
// The rule (the baseline's header states it in words): a text is cut into lines after every
// "\n" (a "\r" stays part of its line; a last line without "\n" is a line too, and two lines
// are equal only as whole code units, newline included). The longest common prefix of the
// lines is kept, then the longest common suffix of what is left; between them Myers's greedy
// search runs: for d = 0, 1, 2, ... and each diagonal k = x - y, the furthest point a path of
// d edits reaches on k comes from one old line past the furthest (d-1)-point on k - 1 (a
// deletion) or one new line past the furthest (d-1)-point on k + 1 (an insertion), whichever
// lies further into the old text, the deletion when both reach the same point; a move past
// either text's end is no candidate, no edge diagonal is pruned, and from the reached point
// the path follows every run of equal lines as far as it goes. The first path to reach both
// ends is the script. The patch is the header line, then hunks with up to 3 kept lines of
// context, change runs at most 6 kept lines apart sharing a hunk, each run's deletions listed
// before its insertions, and a line that ends its text without a newline written with one and
// followed by a line "%". Identical texts are the header alone.
//
// Where the speed comes from (the answers do not change):
//   - Lines are interned to small integers once per case (content plus a has-newline bit), so
//     every comparison in the search is an integer comparison, never a string comparison.
//   - The search runs in a band around the end diagonal. A patience-style pass first builds
//     an actual edit script of the middle (unique lines as anchors, longest increasing chain
//     of them, exact searches on the small gaps): its length dub is an upper bound on the
//     true distance D. A path of d edits on diagonal k can still reach the end within dub
//     edits only when |k - (n - m)| <= dub - d, so the search computes just those diagonals;
//     every value the winning path is built from lies inside the band (a diagonal outside it
//     would need more than dub edits in total), so the banded values equal the unbanded ones
//     and the script is the baseline's, exactly. Should the bound ever undershoot (it cannot:
//     it is the length of a real script), the search notices the end was not reached and
//     falls back to the unbanded search below.
//   - The search's rows live packed in one flat Int32Array (row d in d + 1 slots, slot j for
//     diagonal 2j - d), not one array per depth, and the winning path is recovered by walking
//     the stored rows backwards, re-applying the same candidate choice the forward pass made.
// Everything is a fixed function of the input: no clock, no randomness, nothing carried from
// one case to the next (the bound's scratch arrays are restamped per segment), so two runs
// write byte-identical answers.
const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const OPS = ['=', '-', '+'];
const CONTEXT = 3;
const NONE = -2;

function internLines(text, map) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const n = last + (parts[last] !== '' ? 1 : 0);
  const ids = new Int32Array(n);
  for (let i = 0; i < last; i++) {
    let base = map.get(parts[i]);
    if (base === undefined) {
      base = map.size;
      map.set(parts[i], base);
    }
    ids[i] = base * 2 + 1;
  }
  if (n > last) {
    let base = map.get(parts[last]);
    if (base === undefined) {
      base = map.size;
      map.set(parts[last], base);
    }
    ids[last] = base * 2;
  }
  return { parts, ids, n };
}

// ---- upper bound on the middle's edit distance (patience anchors) ----
// Scratch arrays sized to the number of distinct ids; gen stamps avoid clearing.
let cntA = new Int32Array(0), cntB = new Int32Array(0), posB = new Int32Array(0);
let stmA = new Int32Array(0), stmB = new Int32Array(0), gen = 0;

function tinyD(A, ao, n, B, bo, m) {
  // The exact D of a tiny slice (values only), by the same greedy rule as the search.
  let prev = new Int32Array(1);
  let x = 0;
  while (x < n && x < m && A[ao + x] === B[bo + x]) x++;
  prev[0] = x - 1;
  if (x >= n && x >= m) return 0;
  for (let d = 1; ; d++) {
    const cur = new Int32Array(2 * d + 1).fill(NONE);
    for (let k = -d; k <= d; k += 2) {
      let delX = -2, insX = -2;
      if (k > -d) { const rp = prev[k + d - 2]; if (rp !== NONE && rp + 1 < n) delX = rp + 1; }
      if (k < d) { const ap = prev[k + d]; if (ap !== NONE && ap - k < m) insX = ap; }
      if (delX === -2 && insX === -2) continue;
      let o = delX >= insX ? delX : insX, nw = o - k;
      while (o + 1 < n && nw + 1 < m && A[ao + o + 1] === B[bo + nw + 1]) { o++; nw++; }
      cur[k + d] = o;
      if (o + 1 >= n && nw + 1 >= m) return d;
    }
    prev = cur;
  }
}

function ubound(A, ao, n, B, bo, m, depth) {
  let p = 0;
  while (p < n && p < m && A[ao + p] === B[bo + p]) p++;
  let s = 0;
  while (s < n - p && s < m - p && A[ao + n - 1 - s] === B[bo + m - 1 - s]) s++;
  ao += p; bo += p; n -= p + s; m -= p + s;
  if (n === 0) return m;
  if (m === 0) return n;
  if (n <= 14 && m <= 14) return tinyD(A, ao, n, B, bo, m);
  if (depth > 32 || n + m <= 28) return n + m;
  gen++;
  for (let i = 0; i < m; i++) {
    const v = B[bo + i];
    if (stmB[v] !== gen) { stmB[v] = gen; cntB[v] = 1; posB[v] = i; }
    else cntB[v]++;
  }
  for (let i = 0; i < n; i++) {
    const v = A[ao + i];
    if (stmA[v] !== gen) { stmA[v] = gen; cntA[v] = 1; }
    else cntA[v]++;
  }
  // anchors in A order
  const anchA = [];
  const anchB = [];
  for (let i = 0; i < n; i++) {
    const v = A[ao + i];
    if (cntA[v] === 1 && stmB[v] === gen && cntB[v] === 1) { anchA.push(i); anchB.push(posB[v]); }
  }
  if (anchA.length === 0) return n + m;
  // LIS over anchB, recover chain
  const a = anchB.length;
  const tails = [], tailIdx = [], prevIdx = new Int32Array(a).fill(-1);
  for (let i = 0; i < a; i++) {
    const b = anchB[i];
    let lo = 0, hi = tails.length;
    while (lo < hi) { const mid = (lo + hi) >> 1; if (tails[mid] < b) lo = mid + 1; else hi = mid; }
    if (lo > 0) prevIdx[i] = tailIdx[lo - 1];
    tails[lo] = b; tailIdx[lo] = i;
  }
  const chain = [];
  for (let i = tailIdx[tails.length - 1]; i !== -1 && i !== undefined; i = prevIdx[i]) chain.push(i);
  chain.reverse();
  let total = 0, pa = 0, pb = 0;
  for (const ci of chain) {
    const ai = anchA[ci], bi = anchB[ci];
    total += ubound(A, ao + pa, ai - pa, B, bo + pb, bi - pb, depth + 1);
    pa = ai + 1; pb = bi + 1;
  }
  total += ubound(A, ao + pa, n - pa, B, bo + pb, m - pb, depth + 1);
  return total;
}

// ---- banded Myers, rows packed in one flat Int32Array ----
function editRuns(A0, ao, n, B0, bo, m) {
  if (n === 0) return m === 0 ? [] : [INSERT, m];
  if (m === 0) return [DELETE, n];
  const A = A0.subarray(ao, ao + n);
  const B = B0.subarray(bo, bo + m);
  const kend = n - m;
  let dub = ubound(A, 0, n, B, 0, m, 0);
  if (dub > n + m) dub = n + m;
  if (dub < Math.abs(kend)) dub = Math.abs(kend);
  if (dub > 9000) return editRunsFull(A, n, B, m);

  // row d occupies slots off[d] .. off[d]+d (slot j <-> k = 2j - d)
  const off = new Int32Array(dub + 2);
  for (let d = 1; d <= dub + 1; d++) off[d] = off[d - 1] + d;
  const rows = new Int32Array(off[dub + 1]);

  let x = 0;
  while (x < n && x < m && A[x] === B[x]) x++;
  rows[0] = x - 1;
  if (x >= n && x >= m) return x > 0 ? [KEEP, x] : [];

  let D = -1, K = 0;
  for (let d = 1; d <= dub; d++) {
    const po = off[d - 1], co = off[d];
    const slack = dub - d;
    let kLo = kend - slack; if (kLo < -d) kLo = -d;
    let kHi = kend + slack; if (kHi > d) kHi = d;
    if (((kLo + d) & 1) !== 0) kLo++;
    let k = kLo;
    for (let j = (k + d) >> 1, jEnd = (kHi + d) >> 1; j <= jEnd; j++, k += 2) {
      let delX = -2, insX = -2;
      if (j > 0) { const rp = rows[po + j - 1]; if (rp !== NONE && rp + 1 < n) delX = rp + 1; }
      if (j < d) { const ap = rows[po + j]; if (ap !== NONE && ap - k < m) insX = ap; }
      if (delX === -2 && insX === -2) { rows[co + j] = NONE; continue; }
      let oldPos = delX >= insX ? delX : insX;
      let newPos = oldPos - k;
      while (oldPos + 1 < n && newPos + 1 < m && A[oldPos + 1] === B[newPos + 1]) { oldPos++; newPos++; }
      rows[co + j] = oldPos;
      if (oldPos + 1 >= n && newPos + 1 >= m) { D = d; K = k; break; }
    }
    if (D >= 0) break;
  }
  if (D < 0) return editRunsFull(A, n, B, m); // bound was wrong (cannot happen); stay exact

  const seg = [];
  let d = D, k = K;
  while (d > 0) {
    const po = off[d - 1], co = off[d];
    const j = (k + d) >> 1;
    let delX = -2, insX = -2;
    if (j > 0) { const rp = rows[po + j - 1]; if (rp !== NONE && rp + 1 < n) delX = rp + 1; }
    if (j < d) { const ap = rows[po + j]; if (ap !== NONE && ap - k < m) insX = ap; }
    const cur = rows[co + j];
    let pre, kind;
    if (delX >= insX) { pre = delX; kind = DELETE; k = k - 1; }
    else { pre = insX; kind = INSERT; k = k + 1; }
    const snake = cur - pre;
    if (snake > 0) seg.push(KEEP, snake);
    seg.push(kind, 1);
    d--;
  }
  const s0 = rows[0] + 1;
  if (s0 > 0) seg.push(KEEP, s0);
  const runs = [];
  for (let i = seg.length - 2; i >= 0; i -= 2) {
    const kind = seg[i], count = seg[i + 1];
    if (runs.length > 0 && runs[runs.length - 2] === kind) runs[runs.length - 1] += count;
    else runs.push(kind, count);
  }
  return runs;
}

// Unbanded fallback (the original algorithm), used only if the bound ever undershoots.
function editRunsFull(A, n, B, m) {
  const rows = [];
  let x = 0;
  while (x < n && x < m && A[x] === B[x]) x++;
  rows.push(new Int32Array([x - 1]));
  if (x >= n && x >= m) return x > 0 ? [KEEP, x] : [];
  let D = -1, K = 0;
  for (let d = 1; ; d++) {
    const prev = rows[d - 1];
    const cur = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      let delX = -2, insX = -2;
      if (k > -d) { const rp = prev[k + d - 2]; if (rp !== NONE && rp + 1 < n) delX = rp + 1; }
      if (k < d) { const ap = prev[k + d]; if (ap !== NONE && ap - k < m) insX = ap; }
      if (delX === -2 && insX === -2) { cur[k + d] = NONE; continue; }
      let oldPos = delX >= insX ? delX : insX;
      let newPos = oldPos - k;
      while (oldPos + 1 < n && newPos + 1 < m && A[oldPos + 1] === B[newPos + 1]) { oldPos++; newPos++; }
      cur[k + d] = oldPos;
      if (oldPos + 1 >= n && newPos + 1 >= m) { D = d; K = k; break; }
    }
    rows.push(cur);
    if (D >= 0) break;
  }
  const seg = [];
  let d = D, k = K;
  while (d > 0) {
    const prev = rows[d - 1];
    let delX = -2, insX = -2;
    if (k > -d) { const rp = prev[k + d - 2]; if (rp !== NONE && rp + 1 < n) delX = rp + 1; }
    if (k < d) { const ap = prev[k + d]; if (ap !== NONE && ap - k < m) insX = ap; }
    const cur = rows[d][k + d];
    let pre, kind;
    if (delX >= insX) { pre = delX; kind = DELETE; k = k - 1; }
    else { pre = insX; kind = INSERT; k = k + 1; }
    const snake = cur - pre;
    if (snake > 0) seg.push(KEEP, snake);
    seg.push(kind, 1);
    d--;
  }
  const s0 = rows[0][0] + 1;
  if (s0 > 0) seg.push(KEEP, s0);
  const runs = [];
  for (let i = seg.length - 2; i >= 0; i -= 2) {
    const kind = seg[i], count = seg[i + 1];
    if (runs.length > 0 && runs[runs.length - 2] === kind) runs[runs.length - 1] += count;
    else runs.push(kind, count);
  }
  return runs;
}

function written(out, op, parts, i) {
  const hasNl = i < parts.length - 1;
  out.push(hasNl ? op + parts[i] + '\n' : op + parts[i] + '\n%\n');
}

export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const map = new Map();
  const a = internLines(input.old, map);
  const b = internLines(input.new, map);
  const n = a.n, m = b.n;
  const A = a.ids, B = b.ids;
  if (cntA.length < map.size * 2 + 2) {
    const sz = map.size * 2 + 2;
    cntA = new Int32Array(sz); cntB = new Int32Array(sz); posB = new Int32Array(sz);
    stmA = new Int32Array(sz); stmB = new Int32Array(sz);
  }
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;
  const mid = editRuns(A, prefix, n - prefix - suffix, B, prefix, m - prefix - suffix);
  const runs = [];
  if (prefix > 0) runs.push(KEEP, prefix);
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push(KEEP, suffix);
  const changes = [];
  let o = 0, p = 0, deleted = 0, inserted = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const kind = runs[i], count = runs[i + 1];
    if (kind === KEEP) { o += count; p += count; continue; }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) { c = { o, p, dels: 0, ins: 0 }; changes.push(c); }
    if (kind === DELETE) { c.dels += count; o += count; deleted += count; }
    else { c.ins += count; p += count; inserted += count; }
  }
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const ap = a.parts, bp = b.parts;
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) written(out, OPS[KEEP], ap, at);
      for (let i = 0; i < c.dels; i++) written(out, OPS[DELETE], ap, c.o + i);
      for (let i = 0; i < c.ins; i++) written(out, OPS[INSERT], bp, c.p + i);
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) written(out, OPS[KEEP], ap, at);
  }
  return out.join('');
}
