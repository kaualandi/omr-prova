import type { GrayImage } from "./render.ts";
import { otsuThreshold, binarize, connectedComponents, type Blob } from "./imageproc.ts";
import { buildTemplate, ALT_DX, type Cell } from "./template.ts";

/**
 * Projective (homography) mapping from normalized template coords -> image pixels.
 * Stored as 8 coefficients (h8 is implicitly 1):
 *   px = (h0*nx + h1*ny + h2) / (h6*nx + h7*ny + 1)
 *   py = (h3*nx + h4*ny + h5) / (h6*nx + h7*ny + 1)
 * A homography exactly models a planar sheet viewed under perspective, which is
 * what CamScanner leaves behind after its (imperfect) auto-correction.
 */
export interface Transform {
  h: number[]; // length 8
}

/** Normalized bounding region where answer bubbles can live (excludes QR codes, header, footer). */
const GRID_REGION = { x0: 0.08, x1: 0.93, y0: 0.21, y1: 0.43 };

/** Detect solid, roughly-circular filled-bubble blobs inside the grid region. */
export function detectFilledBlobs(img: GrayImage): Blob[] {
  const th = otsuThreshold(img);
  const mask = binarize(img, th);
  const all = connectedComponents(mask, img.width, img.height, 80);
  const { width: W, height: H } = img;
  return all.filter((b) => {
    const bw = b.maxX - b.minX + 1;
    const bh = b.maxY - b.minY + 1;
    const aspect = bw / bh;
    const fill = b.area / (bw * bh);
    const diam = (bw + bh) / 2;
    if (!(diam >= 22 && diam <= 64 && aspect > 0.55 && aspect < 1.8 && fill > 0.6)) return false;
    const nx = b.cx / W;
    const ny = b.cy / H;
    return nx >= GRID_REGION.x0 && nx <= GRID_REGION.x1 && ny >= GRID_REGION.y0 && ny <= GRID_REGION.y1;
  });
}

/** Solve a dense NxN linear system A x = b via Gaussian elimination with partial pivoting. */
function solveLinear(A: number[][], b: number[]): number[] | null {
  const n = b.length;
  const M = A.map((row, i) => [...row, b[i]]);
  for (let col = 0; col < n; col++) {
    let piv = col;
    for (let row = col + 1; row < n; row++) if (Math.abs(M[row][col]) > Math.abs(M[piv][col])) piv = row;
    if (Math.abs(M[piv][col]) < 1e-12) return null;
    [M[col], M[piv]] = [M[piv], M[col]];
    for (let row = 0; row < n; row++) {
      if (row === col) continue;
      const f = M[row][col] / M[col][col];
      for (let k = col; k <= n; k++) M[row][k] -= f * M[col][k];
    }
  }
  return M.map((row, i) => row[n] / row[i]);
}

type Pair = { nx: number; ny: number; px: number; py: number };

/** Least-squares affine (6-DOF) expressed as a homography (h6=h7=0). */
function fitAffine(pairs: Pair[]): Transform | null {
  if (pairs.length < 3) return null;
  let Sxx = 0, Sxy = 0, Sx = 0, Syy = 0, Sy = 0, N = 0;
  let Sxpx = 0, Sypx = 0, Spx = 0, Sxpy = 0, Sypy = 0, Spy = 0;
  for (const p of pairs) {
    Sxx += p.nx * p.nx; Sxy += p.nx * p.ny; Sx += p.nx;
    Syy += p.ny * p.ny; Sy += p.ny; N += 1;
    Sxpx += p.nx * p.px; Sypx += p.ny * p.px; Spx += p.px;
    Sxpy += p.nx * p.py; Sypy += p.ny * p.py; Spy += p.py;
  }
  const M = [[Sxx, Sxy, Sx], [Sxy, Syy, Sy], [Sx, Sy, N]];
  const cx = solveLinear(M, [Sxpx, Sypx, Spx]);
  const cy = solveLinear(M, [Sxpy, Sypy, Spy]);
  if (!cx || !cy) return null;
  return { h: [cx[0], cx[1], cx[2], cy[0], cy[1], cy[2], 0, 0] };
}

/** Least-squares homography (8-DOF) via DLT normal equations. */
function fitHomography(pairs: Pair[]): Transform | null {
  if (pairs.length < 4) return null;
  // Build A^T A (8x8) and A^T b (8) from 2 rows per correspondence.
  const ATA: number[][] = Array.from({ length: 8 }, () => new Array(8).fill(0));
  const ATb: number[] = new Array(8).fill(0);
  const addRow = (row: number[], rhs: number) => {
    for (let i = 0; i < 8; i++) {
      ATb[i] += row[i] * rhs;
      for (let j = 0; j < 8; j++) ATA[i][j] += row[i] * row[j];
    }
  };
  for (const p of pairs) {
    addRow([p.nx, p.ny, 1, 0, 0, 0, -p.nx * p.px, -p.ny * p.px], p.px);
    addRow([0, 0, 0, p.nx, p.ny, 1, -p.nx * p.py, -p.ny * p.py], p.py);
  }
  const h = solveLinear(ATA, ATb);
  if (!h || h.some((v) => !Number.isFinite(v))) return null;
  return { h };
}

export function cellPixel(c: Cell, T: Transform): { x: number; y: number } {
  const h = T.h;
  const den = h[6] * c.nx + h[7] * c.ny + 1;
  return {
    x: (h[0] * c.nx + h[1] * c.ny + h[2]) / den,
    y: (h[3] * c.nx + h[4] * c.ny + h[5]) / den,
  };
}

function residuals(pairs: Pair[], T: Transform): number[] {
  return pairs.map((p) => {
    const x = cellPixel({ nx: p.nx, ny: p.ny } as Cell, T).x;
    const y = cellPixel({ nx: p.nx, ny: p.ny } as Cell, T).y;
    return Math.hypot(x - p.px, y - p.py);
  });
}

/**
 * Align the template to a page using ICP on filled blobs. Starts with an affine
 * fit, then upgrades to a homography once correspondences are stable, with
 * iterative outlier rejection. Returns the transform plus the blobs used.
 */
export function alignTemplate(img: GrayImage, cells: Cell[] = buildTemplate()): {
  transform: Transform;
  blobs: Blob[];
  residualMedian: number;
} {
  const { width: W, height: H } = img;
  const blobs = detectFilledBlobs(img);
  // initial: identity normalized->pixel (affine)
  let T: Transform = { h: [W, 0, 0, 0, H, 0, 0, 0] };
  const altSpacingPx = ALT_DX * W;

  for (let iter = 0; iter < 10; iter++) {
    const cellPx = cells.map((c) => ({ ...cellPixel(c, T), c }));
    const pairs: Pair[] = [];
    const gate = altSpacingPx * (iter === 0 ? 2.0 : 0.7);
    for (const blob of blobs) {
      let best = Infinity;
      let bestCell: Cell | null = null;
      for (const cp of cellPx) {
        const dd = (blob.cx - cp.x) ** 2 + (blob.cy - cp.y) ** 2;
        if (dd < best) { best = dd; bestCell = cp.c; }
      }
      if (bestCell && Math.sqrt(best) <= gate) {
        pairs.push({ nx: bestCell.nx, ny: bestCell.ny, px: blob.cx, py: blob.cy });
      }
    }
    if (pairs.length < 4) {
      const aff = fitAffine(pairs);
      if (aff) T = aff;
      break;
    }

    // Use homography once we have a decent, well-spread set; else affine.
    const nxs = pairs.map((p) => p.nx), nys = pairs.map((p) => p.ny);
    const spread = (Math.max(...nxs) - Math.min(...nxs)) * (Math.max(...nys) - Math.min(...nys));
    const useHomography = pairs.length >= 8 && spread > 0.03 && iter >= 1;

    let fit = (useHomography ? fitHomography(pairs) : fitAffine(pairs)) ?? fitAffine(pairs);
    if (!fit) break;
    // outlier rejection
    const res = residuals(pairs, fit);
    const sorted = [...res].sort((x, y) => x - y);
    const med = sorted[sorted.length >> 1] ?? 0;
    const cut = Math.max(3 * med, 6);
    const kept = pairs.filter((_, i) => res[i] <= cut);
    if (kept.length >= (useHomography ? 8 : 3) && kept.length < pairs.length) {
      const refit = (useHomography ? fitHomography(kept) : fitAffine(kept)) ?? fitAffine(kept);
      if (refit) fit = refit;
    }
    T = fit;
  }

  // final residual over all in-grid blobs (nearest cell)
  const res: number[] = [];
  for (const blob of blobs) {
    let best = Infinity;
    for (const c of cells) {
      const p = cellPixel(c, T);
      const dd = (blob.cx - p.x) ** 2 + (blob.cy - p.y) ** 2;
      if (dd < best) best = dd;
    }
    res.push(Math.sqrt(best));
  }
  res.sort((a, b) => a - b);
  return { transform: T, blobs, residualMedian: res[res.length >> 1] ?? 0 };
}
