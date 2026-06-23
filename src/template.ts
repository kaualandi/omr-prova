/**
 * Normalized geometry of the answer card (fractions of page width/height).
 * Measured from CamScanner renders of the reference template at 200 dpi.
 *
 * Layout: 36 questions in 5 column-blocks of up to 8 rows.
 *   block 0 -> Q1..Q8, block 1 -> Q9..Q16, block 2 -> Q17..Q24,
 *   block 3 -> Q25..Q32, block 4 -> Q33..Q36.
 * Each question has 5 alternatives A..E laid out left-to-right.
 */
export const ALTERNATIVES = ["A", "B", "C", "D", "E"] as const;
export type Alternative = (typeof ALTERNATIVES)[number];

export const QUESTION_COUNT = 36;

/** Normalized X of the "A" bubble for each of the 5 column-blocks. */
export const BLOCK_A_X = [0.1269, 0.2968, 0.4636, 0.627, 0.7964];
/** Normalized X distance between consecutive alternatives within a block. */
export const ALT_DX = 0.02054;
/** Normalized Y of each of the 8 rows. */
export const ROW_Y = [0.2449, 0.2672, 0.2893, 0.3115, 0.3338, 0.356, 0.378, 0.4];
/** Number of questions in each block (last block has only 4). */
export const BLOCK_SIZES = [8, 8, 8, 8, 4];
/** Normalized bubble radius (≈13px at 200dpi over a 1653px-wide page). */
export const BUBBLE_R = 0.0079;

export interface Cell {
  question: number; // 1-based
  alt: Alternative;
  altIndex: number; // 0..4
  /** normalized center */
  nx: number;
  ny: number;
}

/** Build the full list of 180 bubble cells in normalized coordinates. */
export function buildTemplate(): Cell[] {
  const cells: Cell[] = [];
  let q = 0;
  for (let block = 0; block < BLOCK_SIZES.length; block++) {
    for (let row = 0; row < BLOCK_SIZES[block]; row++) {
      q++;
      for (let a = 0; a < ALTERNATIVES.length; a++) {
        cells.push({
          question: q,
          alt: ALTERNATIVES[a],
          altIndex: a,
          nx: BLOCK_A_X[block] + a * ALT_DX,
          ny: ROW_Y[row],
        });
      }
    }
  }
  return cells;
}
