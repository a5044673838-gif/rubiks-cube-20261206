// Rubik's Cube solver, written from scratch in this session.
//
// Herbert Kociemba's two-phase algorithm, implemented independently:
//   phase 1 reaches the subgroup G1 (corners oriented, edges oriented, the
//   four UD-slice edges inside the slice) with IDA* over (corner twist,
//   edge flip, slice position), guided by exact pruning tables;
//   phase 2 solves inside G1 with IDA* over (corner permutation, edge
//   permutation of the eight UD edges, slice permutation), again guided by
//   exact pruning tables.
// All tables are built by breadth-first search at startup. The search
// counts nodes, never the clock, so two runs write byte-identical output.
// Node 22+, no dependencies, no network, only node built-ins.

import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

// ---------------------------------------------------------------- cube model
// Corners URF UFL ULB UBR DFR DLF DBL DRB = 0..7.
// Edges UR UF UL UB DR DF DL DB FR FL BL BR = 0..11.
// A move is face*3 + power: face 0=U 1=R 2=F 3=D 4=L 5=B, power 0 = quarter
// turn clockwise, 1 = half turn, 2 = counter-clockwise quarter turn.
// cp[to] = the corner that moves to position `to`; co[to] = the twist added
// there; same shape for the edges. These six quarter turns are the cube
// itself: a face turn as seen looking at that face.
const BASIC_CP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7], // U
  [4, 1, 2, 0, 7, 5, 6, 3], // R
  [1, 5, 2, 3, 0, 4, 6, 7], // F
  [0, 1, 2, 3, 5, 6, 7, 4], // D
  [0, 2, 6, 3, 4, 1, 5, 7], // L
  [0, 1, 3, 7, 4, 5, 2, 6], // B
];
const BASIC_CO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0],
  [2, 0, 0, 1, 1, 0, 0, 2],
  [1, 2, 0, 0, 2, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 2, 0, 0, 2, 1, 0],
  [0, 0, 1, 2, 0, 0, 2, 1],
];
const BASIC_EP: number[][] = [
  [3, 0, 1, 2, 4, 5, 6, 7, 8, 9, 10, 11], // U
  [8, 1, 2, 3, 11, 5, 6, 7, 4, 9, 10, 0], // R
  [0, 9, 2, 3, 4, 8, 6, 7, 1, 5, 10, 11], // F
  [0, 1, 2, 3, 5, 6, 7, 4, 8, 9, 10, 11], // D
  [0, 1, 10, 3, 4, 5, 9, 7, 8, 2, 6, 11], // L
  [0, 1, 2, 11, 4, 5, 6, 10, 8, 9, 3, 7], // B
];
const BASIC_EO: number[][] = [
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 1, 0, 0, 0, 1, 0, 0, 1, 1, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  [0, 0, 0, 1, 0, 0, 0, 1, 0, 0, 1, 1],
];

const MOVE_NAMES = ['U', "U2", "U'", 'R', 'R2', "R'", 'F', 'F2', "F'", 'D', 'D2', "D'", 'L', 'L2', "L'", 'B', 'B2', "B'"];
// Phase 2 may only use U/D quarter turns and half turns of R/L/F/B.
const P2_MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
const P2_FACE = [0, 0, 0, 3, 3, 3, 1, 4, 2, 5];

interface Cubie {
  cp: number[];
  co: number[];
  ep: number[];
  eo: number[];
}

function identityCubie(): Cubie {
  return {
    cp: [0, 1, 2, 3, 4, 5, 6, 7],
    co: [0, 0, 0, 0, 0, 0, 0, 0],
    ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
    eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
  };
}

function cloneCubie(c: Cubie): Cubie {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// this = this after move m (m applied after whatever this already holds).
function applyMove(c: Cubie, m: number): void {
  const face = (m / 3) | 0;
  const times = (m % 3) + 1;
  const bcp = BASIC_CP[face];
  const bco = BASIC_CO[face];
  const bep = BASIC_EP[face];
  const beo = BASIC_EO[face];
  for (let k = 0; k < times; k++) {
    const ncp = new Array<number>(8);
    const nco = new Array<number>(8);
    const nep = new Array<number>(12);
    const neo = new Array<number>(12);
    for (let i = 0; i < 8; i++) {
      ncp[i] = c.cp[bcp[i]];
      nco[i] = (c.co[bcp[i]] + bco[i]) % 3;
    }
    for (let i = 0; i < 12; i++) {
      nep[i] = c.ep[bep[i]];
      neo[i] = (c.eo[bep[i]] + beo[i]) % 2;
    }
    c.cp = ncp;
    c.co = nco;
    c.ep = nep;
    c.eo = neo;
  }
}

// ---------------------------------------------------------------- facelets
// Kociemba facelet order: faces U R F D L B, nine facelets each, row by row
// as seen from outside with U up (F at the bottom of U's picture, F at the
// top of D's). Facelet index = 9 * face + (number - 1).
const CORNER_FACELET: number[][] = [
  [8, 9, 20], // URF: U9 R1 F3
  [6, 18, 38], // UFL: U7 F1 L3
  [0, 36, 47], // ULB: U1 L1 B3
  [2, 45, 11], // UBR: U3 B1 R3
  [29, 26, 15], // DFR: D3 F9 R7
  [27, 44, 24], // DLF: D1 L9 F7
  [33, 53, 42], // DBL: D7 B9 L7
  [35, 17, 51], // DRB: D9 R9 B7
];
const EDGE_FACELET: number[][] = [
  [5, 10], // UR: U6 R2
  [7, 19], // UF: U8 F2
  [3, 37], // UL: U4 L2
  [1, 46], // UB: U2 B2
  [32, 16], // DR: D6 R8
  [28, 25], // DF: D2 F8
  [30, 43], // DL: D4 L8
  [34, 52], // DB: D8 B8
  [23, 12], // FR: F6 R4
  [21, 41], // FL: F4 L6
  [50, 39], // BL: B6 L4
  [48, 14], // BR: B4 R6
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

function fromFacelets(s: string): Cubie | null {
  if (!/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== 'URFDLB'[i]) return null;
  const c = identityCubie();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const key = s[CORNER_FACELET[i][ori]] + col1 + col2;
    const j = CORNER_COLOR.indexOf(key);
    if (j < 0) return null;
    c.cp[i] = j;
    c.co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.indexOf(a + b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.indexOf(b + a);
      o = 1;
    }
    if (j < 0) return null;
    c.ep[i] = j;
    c.eo[i] = o;
  }
  return c;
}

// ---------------------------------------------------------------- combinatorics
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320, 362880, 3628800, 39916800];
const CNK: number[][] = [];
for (let n = 0; n <= 12; n++) {
  CNK.push([]);
  for (let k = 0; k <= 12; k++) {
    if (k < 0 || k > n) CNK[n].push(0);
    else if (k === 0 || k === n) CNK[n].push(1);
    else CNK[n].push(CNK[n - 1][k - 1] + CNK[n - 1][k]);
  }
}

// Lehmer code of a permutation of 0..n-1.
function permIndex(arr: number[], n: number): number {
  let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (arr[j] < arr[i]) c++;
    idx = idx * (n - i) + c;
  }
  return idx;
}

function permFromIndex(idx: number, n: number): number[] {
  const avail: number[] = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const out: number[] = [];
  let rem = idx;
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (rem / f) | 0;
    out.push(avail.splice(q, 1)[0]);
    rem -= q * f;
  }
  return out;
}

// Corner twist: base-3 digits of co[0..6]; co[7] is forced by the sum.
function twistIndex(co: number[]): number {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}

// Edge flip: base-2 digits of eo[0..10]; eo[11] is forced by the parity.
function flipIndex(eo: number[]): number {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}

// Slice: which 4 of the 12 edge positions hold the slice edges (8..11),
// as a combinadic sum over the ascending positions p_j: sum C(p_j, j+1).
// The solved cube holds them at 8,9,10,11, whose sum is C(12,4)-1 = 494,
// so the index is flipped to make the solved cube 0.
const SLICE_MAX = 494;
function sliceIndex(ep: number[]): number {
  let idx = 0;
  let k = 0;
  for (let pos = 0; pos < 12; pos++) {
    if (ep[pos] >= 8) {
      idx += CNK[pos][k + 1];
      k++;
    }
  }
  return SLICE_MAX - idx;
}

function sliceFromIndex(idx: number): number[] {
  const pos: number[] = [];
  let rem = SLICE_MAX - idx;
  for (let j = 3; j >= 0; j--) {
    let p = j;
    while (CNK[p + 1][j + 1] <= rem) p++;
    rem -= CNK[p][j + 1];
    pos.push(p);
  }
  return pos.reverse();
}

// ---------------------------------------------------------------- move tables
// twistMove[twist * 18 + move], flipMove, sliceMove: phase 1 coordinates.
const TWIST_N = 2187;
const FLIP_N = 2048;
const SLICE_N = 495;
const CP_N = 40320;
const SLP_N = 24;

const twistMove = new Int16Array(TWIST_N * 18);
const flipMove = new Int16Array(FLIP_N * 18);
const sliceMove = new Int16Array(SLICE_N * 18);
// cpMove2[cp * 10 + phase2 move], epMove2, slpMove2: phase 2 coordinates.
const cpMove2 = new Uint16Array(CP_N * 10);
const epMove2 = new Uint16Array(CP_N * 10);
const slpMove2 = new Uint16Array(SLP_N * 10);

function buildMoveTables(): void {
  for (let t = 0; t < TWIST_N; t++) {
    const co = [0, 0, 0, 0, 0, 0, 0, 0];
    let x = t;
    let sum = 0;
    for (let i = 6; i >= 0; i--) {
      co[i] = x % 3;
      sum += co[i];
      x = (x / 3) | 0;
    }
    co[7] = (3 - (sum % 3)) % 3;
    for (let m = 0; m < 18; m++) {
      const c = identityCubie();
      c.co = co.slice();
      applyMove(c, m);
      twistMove[t * 18 + m] = twistIndex(c.co);
    }
  }
  for (let f = 0; f < FLIP_N; f++) {
    const eo = [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0];
    let x = f;
    let sum = 0;
    for (let i = 10; i >= 0; i--) {
      eo[i] = x % 2;
      sum += eo[i];
      x = (x / 2) | 0;
    }
    eo[11] = sum % 2;
    for (let m = 0; m < 18; m++) {
      const c = identityCubie();
      c.eo = eo.slice();
      applyMove(c, m);
      flipMove[f * 18 + m] = flipIndex(c.eo);
    }
  }
  for (let s = 0; s < SLICE_N; s++) {
    const at = sliceFromIndex(s);
    const ep = new Array<number>(12);
    let si = 0;
    let ni = 0;
    for (let pos = 0; pos < 12; pos++) {
      if (si < 4 && at[si] === pos) {
        ep[pos] = 8 + si;
        si++;
      } else {
        ep[pos] = ni;
        ni++;
      }
    }
    for (let m = 0; m < 18; m++) {
      const c = identityCubie();
      c.ep = ep.slice();
      applyMove(c, m);
      sliceMove[s * 18 + m] = sliceIndex(c.ep);
    }
  }
  for (let p = 0; p < CP_N; p++) {
    const cp = permFromIndex(p, 8);
    for (let mi = 0; mi < 10; mi++) {
      const c = identityCubie();
      c.cp = cp.slice();
      applyMove(c, P2_MOVES[mi]);
      cpMove2[p * 10 + mi] = permIndex(c.cp, 8);
    }
  }
  for (let p = 0; p < CP_N; p++) {
    const e8 = permFromIndex(p, 8);
    const ep = e8.concat([8, 9, 10, 11]);
    for (let mi = 0; mi < 10; mi++) {
      const c = identityCubie();
      c.ep = ep.slice();
      applyMove(c, P2_MOVES[mi]);
      epMove2[p * 10 + mi] = permIndex(c.ep.slice(0, 8), 8);
    }
  }
  for (let p = 0; p < SLP_N; p++) {
    const s4 = permFromIndex(p, 4).map((v) => v + 8);
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(s4);
    for (let mi = 0; mi < 10; mi++) {
      const c = identityCubie();
      c.ep = ep.slice();
      applyMove(c, P2_MOVES[mi]);
      slpMove2[p * 10 + mi] = permIndex(c.ep.slice(8, 12).map((v) => v - 8), 4);
    }
  }
}

// ---------------------------------------------------------------- pruning tables
// Exact distances in a projected space, by breadth-first search from the
// solved coordinate. dist[a * sizeB + b] over two coordinates at once.
function buildPrune(
  sizeA: number,
  sizeB: number,
  moveA: Int16Array | Uint16Array,
  moveB: Int16Array | Uint16Array,
  nMoves: number,
): Int8Array {
  const total = sizeA * sizeB;
  const dist = new Int8Array(total).fill(-1);
  const queue = new Int32Array(total);
  dist[0] = 0;
  queue[0] = 0;
  let head = 0;
  let tail = 1;
  while (head < tail) {
    const s = queue[head++];
    const d = dist[s];
    const a = (s / sizeB) | 0;
    const b = s % sizeB;
    const baseA = a * nMoves;
    const baseB = b * nMoves;
    for (let m = 0; m < nMoves; m++) {
      const ns = moveA[baseA + m] * sizeB + moveB[baseB + m];
      if (dist[ns] === -1) {
        dist[ns] = d + 1;
        queue[tail++] = ns;
      }
    }
  }
  return dist;
}

// Phase 1: (slice, twist) and (slice, flip). Phase 2: (slice perm, corner
// perm) and (slice perm, edge perm). Filled once at startup.
let pruneST: Int8Array;
let pruneSF: Int8Array;
let pruneSC: Int8Array;
let pruneSE: Int8Array;

function initTables(): void {
  buildMoveTables();
  pruneST = buildPrune(SLICE_N, TWIST_N, sliceMove, twistMove, 18);
  pruneSF = buildPrune(SLICE_N, FLIP_N, sliceMove, flipMove, 18);
  pruneSC = buildPrune(SLP_N, CP_N, slpMove2, cpMove2, 10);
  pruneSE = buildPrune(SLP_N, CP_N, slpMove2, epMove2, 10);
}

// ---------------------------------------------------------------- search
// One shared node counter per cube; the limit is set before each dive so a
// dive can spend only its allowance. Deterministic: no clock, no randomness.
let nodesUsed = 0;
let nodeLimit = 0;
let aborted = false;

const path1 = new Array<number>(13);
const path2 = new Array<number>(20);
let p1Found: number[][] = [];
let p1Want = 0;
let p2Found: number[] | null = null;

function h1(tw: number, fl: number, sl: number): number {
  const a = pruneST[sl * TWIST_N + tw];
  const b = pruneSF[sl * FLIP_N + fl];
  let h = a > b ? a : b;
  if (h < 0) h = 0;
  return h;
}

function h2(cp: number, ep: number, sl: number): number {
  const a = pruneSC[sl * CP_N + cp];
  const b = pruneSE[sl * CP_N + ep];
  let h = a > b ? a : b;
  if (h < 0) h = 0;
  return h;
}

// Phase 1 depth-first search to maxDepth; collects up to p1Want solutions.
function dfs1(depth: number, maxDepth: number, tw: number, fl: number, sl: number, lastFace: number): void {
  const h = h1(tw, fl, sl);
  if (h === 0) {
    p1Found.push(path1.slice(0, depth));
    return;
  }
  if (depth + h > maxDepth) return;
  if (++nodesUsed > nodeLimit) {
    aborted = true;
    return;
  }
  for (let m = 0; m < 18; m++) {
    const f = (m / 3) | 0;
    if (f === lastFace) continue;
    if (lastFace === 3 && f === 0) continue; // after D, no U (commutes)
    if (lastFace === 4 && f === 1) continue; // after L, no R
    if (lastFace === 5 && f === 2) continue; // after B, no F
    path1[depth] = m;
    dfs1(depth + 1, maxDepth, twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m], f);
    if (aborted || p1Found.length >= p1Want) return;
  }
}

// Phase 2 depth-first search to maxDepth; keeps the first (shortest) hit.
function dfs2(depth: number, maxDepth: number, cp: number, ep: number, sl: number, lastFace: number): void {
  const h = h2(cp, ep, sl);
  if (h === 0) {
    p2Found = path2.slice(0, depth);
    return;
  }
  if (depth + h > maxDepth) return;
  if (++nodesUsed > nodeLimit) {
    aborted = true;
    return;
  }
  for (let mi = 0; mi < 10; mi++) {
    const f = P2_FACE[mi];
    if (f === lastFace) continue;
    if (lastFace === 3 && f === 0) continue;
    if (lastFace === 4 && f === 1) continue;
    if (lastFace === 5 && f === 2) continue;
    path2[depth] = P2_MOVES[mi];
    dfs2(depth + 1, maxDepth, cpMove2[cp * 10 + mi], epMove2[ep * 10 + mi], slpMove2[sl * 10 + mi], f);
    if (p2Found !== null || aborted) return;
  }
}

// Budgets, in nodes. The search counts nodes, never the clock: a per-cube
// cap, a run-wide cap shared by all ten cubes (later cubes still keep a
// floor), and a stop at 20 moves, past which shorter answers are rare at
// phase-1 depths up to 12 and cost more than they gain.
const CUBE_NODE_BUDGET = 3000000;
const CUBE_NODE_FLOOR = 250000;
const RUN_NODE_BUDGET = 18000000;
const P1_ALLOWANCE = 1600000;
const P2_PER_SOLUTION = 500000;
const P1_COLLECT = 20000;
const P1_MAX_DEPTH = 12;
const P2_MAX_DEPTH = 18;
const GOOD_ENOUGH = 20;

let bestMoves: number[] | null = null;
let bestLen = 99;
let cubeNodeCap = CUBE_NODE_BUDGET;
let runNodesUsed = 0;

function tryPhase2(c: Cubie, p1: number[]): void {
  const c2 = cloneCubie(c);
  for (const m of p1) applyMove(c2, m);
  const cp = permIndex(c2.cp, 8);
  const ep = permIndex(c2.ep.slice(0, 8), 8);
  const sl = permIndex(c2.ep.slice(8, 12).map((v) => v - 8), 4);
  const h = h2(cp, ep, sl);
  const d1 = p1.length;
  if (d1 + h >= bestLen) return;
  const maxD2 = Math.min(bestLen - 1 - d1, P2_MAX_DEPTH);
  for (let d2 = h; d2 <= maxD2; d2++) {
    p2Found = null;
    aborted = false;
    nodeLimit = Math.min(cubeNodeCap, nodesUsed + P2_PER_SOLUTION);
    dfs2(0, d2, cp, ep, sl, -1);
    if (p2Found !== null) {
      const total = p1.concat(p2Found);
      if (total.length < bestLen) {
        bestLen = total.length;
        bestMoves = total;
      }
      return;
    }
    if (aborted) return;
  }
}

function solveCube(facelets: string): number[] {
  const c = fromFacelets(facelets);
  if (c === null) throw new Error('cube.txt names no cube');
  bestMoves = null;
  bestLen = 99;
  nodesUsed = 0;
  cubeNodeCap = Math.min(CUBE_NODE_BUDGET, Math.max(CUBE_NODE_FLOOR, RUN_NODE_BUDGET - runNodesUsed));

  const tw0 = twistIndex(c.co);
  const fl0 = flipIndex(c.eo);
  const sl0 = sliceIndex(c.ep);
  const h0 = h1(tw0, fl0, sl0);

  // Phase 1 by increasing depth; at each depth enumerate every phase-1
  // solution of exactly that length and try phase 2 on each, keeping the
  // shortest total. The first depth that yields anything already gives a
  // valid answer, and later depths only improve it.
  for (let d = h0; d <= P1_MAX_DEPTH; d++) {
    if (bestLen <= GOOD_ENOUGH) break;
    if (nodesUsed >= cubeNodeCap) break;
    p1Found = [];
    p1Want = P1_COLLECT;
    aborted = false;
    nodeLimit = Math.min(cubeNodeCap, nodesUsed + P1_ALLOWANCE);
    dfs1(0, d, tw0, fl0, sl0, -1);
    const exact = p1Found.filter((p) => p.length === d);
    for (const p1 of exact) {
      if (bestLen <= GOOD_ENOUGH) break;
      if (nodesUsed >= cubeNodeCap) break;
      tryPhase2(c, p1);
    }
  }
  runNodesUsed += nodesUsed;
  if (process.env.MAKEFUN_DEBUG) {
    process.stderr.write(`cube nodes=${nodesUsed} best=${bestLen} runNodes=${runNodesUsed}\n`);
  }
  return bestMoves ?? [];
}

// ---------------------------------------------------------------- driver
const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

initTables();
for (const id of readdirSync(I).sort()) {
  let moves: number[] = [];
  try {
    const facelets = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    moves = solveCube(facelets);
  } catch (e) {
    process.stderr.write(`error on ${id}: ${e}\n`);
    moves = [];
  }
  mkdirSync(join(O, id), { recursive: true });
  writeFileSync(join(O, id, 'solution.txt'), moves.map((m) => MOVE_NAMES[m]).join(' ') + '\n');
}
