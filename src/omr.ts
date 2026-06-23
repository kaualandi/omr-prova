import type { GrayImage } from "./render.ts";
import { alignTemplate, cellPixel, type Transform } from "./align.ts";
import { diskMean, type Blob } from "./imageproc.ts";
import {
  buildTemplate,
  BUBBLE_R,
  QUESTION_COUNT,
  ALTERNATIVES,
  type Alternative,
  type Cell,
} from "./template.ts";

export type Status = "ok" | "blank" | "ambiguous";

export interface QuestionResult {
  /** 1-based question number */
  questao: number;
  /** chosen alternative, or undefined when blank / in doubt / smudged */
  resposta: Alternative | undefined;
  status: Status;
  /** per-alternative darkness (0..1), for transparency/debugging */
  scores: Record<Alternative, number>;
}

export interface PageResult {
  pagina: number;
  respostas: QuestionResult[];
  /** median alignment residual in px (lower = better) */
  alignResidual: number;
}

// --- tuning constants (calibrated against the reference CamScanner sheets) ---
/** darkRatio at/above which a centered bubble counts as filled on its own. */
const MARK_STRONG = 0.5;
/** below this, a bubble is considered empty (only printed letter/ring ink). */
const EMPTY_MAX = 0.28;
/** a non-winner bubble this dark signals a second/erased mark -> ambiguous. */
const SECOND_MARK = 0.42;
/** fraction of bubble radius used to sample the interior (avoids the printed ring). */
const SAMPLE_R = 0.72;
/** hard cap on blob→cell distance (px factor of bubble radius). */
const ASSIGN_MAX_R = 3.6;
/** a blob is assigned to its nearest cell only if it is this much closer than the 2nd-nearest. */
const ASSIGN_RATIO = 0.72;

/**
 * Assign each detected filled blob to a template cell using a Voronoi-ratio test:
 * the nearest cell must be clearly closer than the 2nd-nearest. This accepts
 * edge-column marks displaced by local scan warp (no neighbour on the outer side)
 * while rejecting marks that fall ambiguously between two bubbles. Returns the set
 * of cell keys (`question*10+altIndex`) that received a blob.
 */
function blobMarkedCells(cells: Cell[], T: Transform, blobs: Blob[], maxDist: number): Set<number> {
  const px = cells.map((c) => ({ c, ...cellPixel(c, T) }));
  const marked = new Set<number>();
  for (const b of blobs) {
    let d1 = Infinity, d2 = Infinity;
    let bestCell: Cell | null = null;
    for (const p of px) {
      const dd = (b.cx - p.x) ** 2 + (b.cy - p.y) ** 2;
      if (dd < d1) { d2 = d1; d1 = dd; bestCell = p.c; }
      else if (dd < d2) { d2 = dd; }
    }
    const near = Math.sqrt(d1);
    const next = Math.sqrt(d2);
    if (bestCell && near <= maxDist && near <= ASSIGN_RATIO * next) {
      marked.add(bestCell.question * 10 + bestCell.altIndex);
    }
  }
  return marked;
}

/** Classify one page's 36 questions. */
export function gradePage(img: GrayImage, pagina: number): PageResult {
  const tmpl = buildTemplate();
  const { transform: T, blobs, residualMedian } = alignTemplate(img, tmpl);
  const bubbleRpx = BUBBLE_R * img.width;
  const sampleR = bubbleRpx * SAMPLE_R;
  const blobMarks = blobMarkedCells(tmpl, T, blobs, bubbleRpx * ASSIGN_MAX_R);

  const respostas: QuestionResult[] = [];
  for (let q = 1; q <= QUESTION_COUNT; q++) {
    const cells = tmpl.filter((c) => c.question === q);
    const scores = {} as Record<Alternative, number>;
    const marked: { alt: Alternative; strength: number; dr: number }[] = [];
    let topDr = 0;
    for (const c of cells) {
      const { x, y } = cellPixel(c, T);
      const dr = diskMean(img, x, y, sampleR).darkRatio;
      scores[c.alt] = Math.round(dr * 100) / 100;
      if (dr > topDr) topDr = dr;
      const hasBlob = blobMarks.has(c.question * 10 + c.altIndex);
      if (hasBlob || dr >= MARK_STRONG) {
        // blob-confirmed marks rank above their (possibly low) centered darkness
        marked.push({ alt: c.alt, strength: hasBlob ? Math.max(dr, 0.6) : dr, dr });
      }
    }

    let resposta: Alternative | undefined;
    let status: Status;
    if (marked.length === 1) {
      const winner = marked[0];
      const secondMaxDark = Math.max(
        0,
        ...ALTERNATIVES.filter((a) => a !== winner.alt).map((a) => scores[a]),
      );
      if (secondMaxDark >= SECOND_MARK) {
        resposta = undefined; // a second bubble is filled -> double/erased
        status = "ambiguous";
      } else {
        resposta = winner.alt;
        status = "ok";
      }
    } else if (marked.length >= 2) {
      resposta = undefined;
      status = "ambiguous";
    } else {
      resposta = undefined;
      status = topDr >= EMPTY_MAX ? "ambiguous" : "blank";
    }

    respostas.push({ questao: q, resposta, status, scores });
  }

  return { pagina, respostas, alignResidual: Math.round(residualMedian * 10) / 10 };
}
