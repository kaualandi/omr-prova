import { renderPdfToGray } from "../src/render.ts";
import { detectFilledBlobs } from "../src/align.ts";

const PDF = process.argv[2]!;
const bytes = new Uint8Array(await Bun.file(PDF).arrayBuffer());
const pages = renderPdfToGray(bytes, 200);

// rough block x-regions to bucket blobs
const BLOCKS = [
  { lo: 0.10, hi: 0.24, guess: 0.125 },
  { lo: 0.26, hi: 0.41, guess: 0.292 },
  { lo: 0.43, hi: 0.57, guess: 0.458 },
  { lo: 0.59, hi: 0.73, guess: 0.625 },
  { lo: 0.74, hi: 0.93, guess: 0.797 },
];
const DX = 0.02092;
const ROW_GUESS = [0.2461, 0.2683, 0.2905, 0.3123, 0.3348, 0.3573, 0.3792, 0.4011];

// Collect all in-grid blobs as normalized (nx, ny)
type P = { nx: number; ny: number; page: number };
const pts: P[] = [];
for (let p = 0; p < pages.length; p++) {
  const img = pages[p];
  for (const b of detectFilledBlobs(img)) {
    pts.push({ nx: b.cx / img.width, ny: b.cy / img.height, page: p });
  }
}

// Per block: recover per-page A_X (snap), average; refine DX by linear fit of (index -> nx).
const blockAX: number[] = [];
let allDxPairs: { idx: number; nx: number; aX: number }[] = [];
for (let bi = 0; bi < BLOCKS.length; bi++) {
  const B = BLOCKS[bi];
  const aXs: number[] = [];
  for (let p = 0; p < pages.length; p++) {
    const xs = pts.filter((q) => q.page === p && q.nx >= B.lo && q.nx <= B.hi).map((q) => q.nx);
    if (xs.length === 0) continue;
    const aXp = xs.map((nx) => nx - Math.round((nx - B.guess) / DX) * DX);
    const aX = aXp.reduce((a, b) => a + b, 0) / aXp.length;
    aXs.push(aX);
    for (const nx of xs) allDxPairs.push({ idx: Math.round((nx - aX) / DX), nx, aX });
  }
  blockAX.push(aXs.reduce((a, b) => a + b, 0) / aXs.length);
}

// Global DX via least squares over (idx -> nx - aX)
let sIdx = 0, sNx = 0, sII = 0, sIN = 0, n = 0;
for (const { idx, nx, aX } of allDxPairs) {
  const y = nx - aX; sIdx += idx; sNx += y; sII += idx * idx; sIN += idx * y; n++;
}
const dx = (n * sIN - sIdx * sNx) / (n * sII - sIdx * sIdx);

// Rows: snap each blob ny to nearest row guess, average per row
const rowAcc: number[][] = ROW_GUESS.map(() => []);
for (const q of pts) {
  let bi = 0, bd = Infinity;
  for (let r = 0; r < ROW_GUESS.length; r++) {
    const d = Math.abs(q.ny - ROW_GUESS[r]);
    if (d < bd) { bd = d; bi = r; }
  }
  if (bd < 0.011) rowAcc[bi].push(q.ny);
}
const rowY = rowAcc.map((a) => a.reduce((x, y) => x + y, 0) / a.length);

console.log("BLOCK_A_X =", blockAX.map((v) => +v.toFixed(4)));
console.log("ALT_DX    =", +dx.toFixed(5));
console.log("ROW_Y     =", rowY.map((v) => +v.toFixed(4)));
console.log("row counts:", rowAcc.map((a) => a.length));
