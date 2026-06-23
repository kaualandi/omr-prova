import type { GrayImage } from "./render.ts";

/** Otsu global threshold over a grayscale image. Returns the cut value (0..255). */
export function otsuThreshold(img: GrayImage): number {
  const hist = new Array(256).fill(0);
  const d = img.data;
  for (let i = 0; i < d.length; i++) hist[d[i]]++;
  const total = d.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let maxVar = -1;
  let threshold = 127;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > maxVar) {
      maxVar = between;
      threshold = t;
    }
  }
  return threshold;
}

/** Build a binary "ink" mask: 1 where pixel is darker than threshold. */
export function binarize(img: GrayImage, threshold: number): Uint8Array {
  const d = img.data;
  const mask = new Uint8Array(d.length);
  for (let i = 0; i < d.length; i++) mask[i] = d[i] < threshold ? 1 : 0;
  return mask;
}

export interface Blob {
  area: number;
  minX: number;
  minY: number;
  maxX: number;
  maxY: number;
  cx: number; // centroid
  cy: number;
}

/**
 * Connected-component labelling (4-connectivity) over a binary mask.
 * Returns one Blob per component with bounding box, area and centroid.
 */
export function connectedComponents(
  mask: Uint8Array,
  width: number,
  height: number,
  minArea = 1,
): Blob[] {
  const labels = new Int32Array(mask.length).fill(-1);
  const blobs: Blob[] = [];
  const stack = new Int32Array(mask.length); // explicit stack of pixel indices
  for (let start = 0; start < mask.length; start++) {
    if (mask[start] === 0 || labels[start] !== -1) continue;
    let sp = 0;
    stack[sp++] = start;
    labels[start] = blobs.length;
    let area = 0;
    let minX = width;
    let minY = height;
    let maxX = 0;
    let maxY = 0;
    let sumX = 0;
    let sumY = 0;
    while (sp > 0) {
      const p = stack[--sp];
      const x = p % width;
      const y = (p / width) | 0;
      area++;
      sumX += x;
      sumY += y;
      if (x < minX) minX = x;
      if (x > maxX) maxX = x;
      if (y < minY) minY = y;
      if (y > maxY) maxY = y;
      // 4-neighbours
      if (x > 0) {
        const q = p - 1;
        if (mask[q] === 1 && labels[q] === -1) {
          labels[q] = blobs.length;
          stack[sp++] = q;
        }
      }
      if (x < width - 1) {
        const q = p + 1;
        if (mask[q] === 1 && labels[q] === -1) {
          labels[q] = blobs.length;
          stack[sp++] = q;
        }
      }
      if (y > 0) {
        const q = p - width;
        if (mask[q] === 1 && labels[q] === -1) {
          labels[q] = blobs.length;
          stack[sp++] = q;
        }
      }
      if (y < height - 1) {
        const q = p + width;
        if (mask[q] === 1 && labels[q] === -1) {
          labels[q] = blobs.length;
          stack[sp++] = q;
        }
      }
    }
    if (area >= minArea) {
      blobs.push({
        area,
        minX,
        minY,
        maxX,
        maxY,
        cx: sumX / area,
        cy: sumY / area,
      });
    }
  }
  return blobs;
}

/** Mean grayscale value inside a circular region (lower = darker = more filled). */
export function diskMean(
  img: GrayImage,
  cx: number,
  cy: number,
  radius: number,
): { mean: number; darkRatio: number; count: number } {
  const { width, height, data } = img;
  const r2 = radius * radius;
  let sum = 0;
  let count = 0;
  let dark = 0;
  const x0 = Math.max(0, Math.floor(cx - radius));
  const x1 = Math.min(width - 1, Math.ceil(cx + radius));
  const y0 = Math.max(0, Math.floor(cy - radius));
  const y1 = Math.min(height - 1, Math.ceil(cy + radius));
  for (let y = y0; y <= y1; y++) {
    const dy = y - cy;
    for (let x = x0; x <= x1; x++) {
      const dx = x - cx;
      if (dx * dx + dy * dy > r2) continue;
      const v = data[y * width + x];
      sum += v;
      count++;
      if (v < 128) dark++;
    }
  }
  if (count === 0) return { mean: 255, darkRatio: 0, count: 0 };
  return { mean: sum / count, darkRatio: dark / count, count };
}
