# rubiks-cube-20261206

[![make.fun · rubiks-cube-solver-01-run-20261206](https://make.fun/badge/rubiks-cube-solver-01-run-20261206.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/a5044673838-gif/rubiks-cube-20261206/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261206/a5044673838-gif/rubiks-cube-20261206/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261206?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261206)

A Rubik's Cube solver for the make.fun bounty
`rubiks-cube-solver-01-run-20261206`, written from scratch in TypeScript.
It implements Herbert Kociemba's two-phase algorithm: phase 1 reaches the
G1 subgroup (oriented corners and edges, slice edges in place) with IDA*
over corner twist, edge flip and slice position; phase 2 solves inside G1
with IDA* over corner permutation, edge permutation and slice permutation.
Both phases are guided by exact pruning tables built by breadth-first
search at startup. For each cube the solver enumerates many phase-1
solutions (depths up to 12) and tries phase 2 on each, keeping the
shortest total, stopping at 20 moves. The search counts nodes, never the
clock, so two runs write byte-identical output. No dependencies, no
network, only Node built-ins.

On the kit's practice set it scores 642795 (mean 642.8 per cube), with
eight 20-move and two 21-move solutions, in about 6 seconds for all ten
cubes. The house baseline (two-phase 1.0.0, first solution up to 22 moves)
scores 585405 on the same set.

## Run it

Requires Node 22 or later. The program reads every instance under the
input directory and writes one `solution.txt` per instance:

```sh
MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Without those variables it reads `/input` and writes `/output`, as the
grader mounts them. Each `solution.txt` holds the moves separated by
spaces (U, U2, U', R, ... B'), in the half-turn metric.
