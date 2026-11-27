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
//   - The search keeps, per d, only the furthest old position reached on each diagonal, in a
//     small Int32Array row of its own, instead of a linked list of path objects per diagonal
//     per d. No path object is allocated anywhere in the search.
//   - The winning path is recovered by walking the stored rows backwards, re-applying the
//     same candidate choice the forward pass made, which reproduces the baseline's component
//     list exactly (fuzz-verified against makefun-diff 1.0.0 itself, and on the practice set).
// Everything is a fixed function of the input: no clock, no randomness, nothing cached from
// one case to the next, so two runs write byte-identical answers.

const KEEP = 0;
const DELETE = 1;
const INSERT = 2;
const OPS = ['=', '-', '+'];
const CONTEXT = 3;
/** Sentinel for "no path reaches this diagonal": real old positions are >= -1. */
const NONE = -2;

/**
 * A text's lines as integer ids, plus the split parts for printing. Two lines share an id
 * exactly when makefun-diff's tokenize would make them the same string: the id packs the
 * interned content and whether the line carries its "\n" (every line but a text's last does;
 * the last does only when the text ends in one, in which case it is not a line at all).
 */
function internLines(text, map) {
  const parts = text.split('\n');
  const last = parts.length - 1;
  const n = last + (parts[last] !== '' ? 1 : 0);
  const ids = new Int32Array(n);
  for (let i = 0; i < n; i++) {
    let base = map.get(parts[i]);
    if (base === undefined) {
      base = map.size;
      map.set(parts[i], base);
    }
    ids[i] = base * 2 + (i < last ? 1 : 0);
  }
  return { parts, ids, n };
}

/**
 * The edit runs of the middle slices: A[ao .. ao+n) into B[bo .. bo+m), as a flat array
 * [kind, count, kind, count, ...] in order, kinds KEEP/DELETE/INSERT, counts >= 1, no two
 * neighbours of a kind. Exactly the runs the baseline's component list spells.
 */
function editRuns(A, ao, n, B, bo, m) {
  if (n === 0) return m === 0 ? [] : [INSERT, m];
  if (m === 0) return [DELETE, n];

  // The search's memory: rows[d] holds, for each diagonal k of depth d (at index k + d), the
  // furthest old position a path of d edits reaches on it, or NONE where no path reaches.
  const rows = [];
  // d = 0: the snake from the first lines, on diagonal 0.
  let x = 0;
  while (x < n && x < m && A[ao + x] === B[bo + x]) x++;
  rows.push(new Int32Array([x - 1]));
  if (x >= n && x >= m) return x > 0 ? [KEEP, x] : [];

  let D = -1;
  let K = 0;
  for (let d = 1; ; d++) {
    const prev = rows[d - 1];
    const cur = new Int32Array(2 * d + 1);
    for (let k = -d; k <= d; k += 2) {
      let delX = -2;
      let insX = -2;
      if (k > -d) {
        const rp = prev[k + d - 2];
        if (rp !== NONE && rp + 1 < n) delX = rp + 1;
      }
      if (k < d) {
        const ap = prev[k + d];
        if (ap !== NONE && ap - k < m) insX = ap;
      }
      if (delX === -2 && insX === -2) {
        cur[k + d] = NONE;
        continue;
      }
      // The candidate further into the old text, and the deletion when both reach one point.
      let oldPos = delX >= insX ? delX : insX;
      let newPos = oldPos - k;
      while (oldPos + 1 < n && newPos + 1 < m && A[ao + oldPos + 1] === B[bo + newPos + 1]) {
        oldPos++;
        newPos++;
      }
      cur[k + d] = oldPos;
      if (oldPos + 1 >= n && newPos + 1 >= m) {
        D = d;
        K = k;
        break;
      }
    }
    rows.push(cur);
    if (D >= 0) break;
  }

  // Walk the stored rows back from (D, K): at each step re-apply the forward choice, cross
  // the snake it ended with, then the one edit before it. Segments come out in reverse.
  const seg = [];
  let d = D;
  let k = K;
  while (d > 0) {
    const prev = rows[d - 1];
    let delX = -2;
    let insX = -2;
    if (k > -d) {
      const rp = prev[k + d - 2];
      if (rp !== NONE && rp + 1 < n) delX = rp + 1;
    }
    if (k < d) {
      const ap = prev[k + d];
      if (ap !== NONE && ap - k < m) insX = ap;
    }
    const cur = rows[d][k + d];
    let pre;
    let kind;
    if (delX >= insX) {
      pre = delX;
      kind = DELETE;
      k = k - 1;
    } else {
      pre = insX;
      kind = INSERT;
      k = k + 1;
    }
    const snake = cur - pre;
    if (snake > 0) seg.push(KEEP, snake);
    seg.push(kind, 1);
    d--;
  }
  const s0 = rows[0][0] + 1;
  if (s0 > 0) seg.push(KEEP, s0);

  // Reverse the segments and merge neighbours of a kind (consecutive edits of one kind are
  // one run, as the baseline's addToPath merges them).
  const runs = [];
  for (let i = seg.length - 2; i >= 0; i -= 2) {
    const kind = seg[i];
    const count = seg[i + 1];
    if (runs.length > 0 && runs[runs.length - 2] === kind) runs[runs.length - 1] += count;
    else runs.push(kind, count);
  }
  return runs;
}

/** One line as the patch writes it: its op, the line, and "%" on its own line when it had no newline. */
function written(out, op, parts, i) {
  const hasNl = i < parts.length - 1;
  out.push(hasNl ? op + parts[i] + '\n' : op + parts[i] + '\n%\n');
}

/** makefun-diff 1.0.0's patch of input.old into input.new, computed faster. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const map = new Map();
  const a = internLines(input.old, map);
  const b = internLines(input.new, map);
  const n = a.n;
  const m = b.n;
  const A = a.ids;
  const B = b.ids;

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  const mid = editRuns(A, prefix, n - prefix - suffix, B, prefix, m - prefix - suffix);

  // The full run list: prefix kept, the middle's runs, suffix kept (unmerged, as the baseline
  // builds it; the grouping below reads keeps only as positions, so it cannot differ).
  const runs = [];
  if (prefix > 0) runs.push(KEEP, prefix);
  for (let i = 0; i < mid.length; i++) runs.push(mid[i]);
  if (suffix > 0) runs.push(KEEP, suffix);

  // The change runs: each a stretch of deletions and insertions between two kept lines, at
  // old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (let i = 0; i < runs.length; i += 2) {
    const kind = runs[i];
    const count = runs[i + 1];
    if (kind === KEEP) {
      o += count;
      p += count;
      continue;
    }
    let c = changes.length > 0 ? changes[changes.length - 1] : undefined;
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (kind === DELETE) {
      c.dels += count;
      o += count;
      deleted += count;
    } else {
      c.ins += count;
      p += count;
      inserted += count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const hunks = [];
  for (const c of changes) {
    const h = hunks.length > 0 ? hunks[hunks.length - 1] : undefined;
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }

  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  const ap = a.parts;
  const bp = b.parts;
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
