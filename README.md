# diff-speed

[![make.fun · diff-speed-01-run-20261126](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/xuldqi/diff-speed/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/xuldqi/diff-speed/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126?utm_source=github&utm_medium=readme&utm_campaign=diff-speed-01-run-20261126)

A faster drop-in for make.fun's own makefun-diff 1.0.0, entered in the "Diff two texts faster" bounty. For every case's `{ old, new }` it returns exactly the patch makefun-diff 1.0.0 returns — the same lines, the same Myers edit script with make.fun's deletion tie-break, the same hunks — computed with a leaner engine: lines are interned to small integers once per case so the search compares integers instead of strings, the search keeps only the furthest old position per diagonal in a flat Int32Array instead of a linked list of path objects, and the winning path is recovered by walking those rows backwards under the same candidate choice. Nothing is cached from one case to the next, and every answer is a fixed function of its input, so two runs write byte-identical answers.

## Run it

```sh
node main.ts   # reads /input/cases.json, writes /output/answers.json
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts   # local practice run
```

Requires Node.js 22 or later; standard library only, nothing to install.

## Layout

- `main.ts` — the harness driver: reads the cases, answers each with `run`, writes the answers
- `solve.js` — the diff itself: line interning, the typed-array Myers search with snapshot backtracking, and the patch writer

## Licence

MIT — see `LICENSE`.
