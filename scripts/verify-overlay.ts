/**
 * Visual verification tool: renders each requested page with the detected grid
 * overlaid. The chosen alternative gets a green ring; other bubbles a faint blue
 * ring. A left-margin dot shows the verdict (green=ok, red=ambiguous, orange=blank).
 * Use it to eyeball that the grid lands on the printed bubbles.
 *
 *   bun run scripts/verify-overlay.ts <pdf> [pages e.g. "1,4,9"] [outDir]
 */
import sharp from "sharp";
import { mkdirSync } from "node:fs";
import { renderPdfToGray } from "../src/render.ts";
import { alignTemplate, cellPixel } from "../src/align.ts";
import { buildTemplate, BUBBLE_R } from "../src/template.ts";
import { gradePage } from "../src/omr.ts";

const PDF = process.argv[2]!;
const pageNums = (process.argv[3] ?? "1").split(",").map((s) => parseInt(s, 10));
const outDir = process.argv[4] ?? "debug";
mkdirSync(outDir, { recursive: true });

const bytes = new Uint8Array(await Bun.file(PDF).arrayBuffer());
const pages = renderPdfToGray(bytes, 200);
const tmpl = buildTemplate();

for (const pn of pageNums) {
  const img = pages[pn - 1];
  const { transform: T } = alignTemplate(img);
  const grade = gradePage(img, pn);
  const W = img.width, H = img.height;
  const rgb = Buffer.alloc(W * H * 3);
  for (let i = 0; i < W * H; i++) { rgb[i * 3] = rgb[i * 3 + 1] = rgb[i * 3 + 2] = img.data[i]; }
  const r = BUBBLE_R * W * 0.72;
  const ring = (x: number, y: number, rad: number, cr: number, cg: number, cb: number) => {
    for (let a = 0; a < 360; a += 5) {
      const px = Math.round(x + rad * Math.cos((a * Math.PI) / 180));
      const py = Math.round(y + rad * Math.sin((a * Math.PI) / 180));
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const k = (py * W + px) * 3; rgb[k] = cr; rgb[k + 1] = cg; rgb[k + 2] = cb;
    }
  };
  const dot = (x: number, y: number, cr: number, cg: number, cb: number, rad = 3) => {
    for (let dy = -rad; dy <= rad; dy++) for (let dx = -rad; dx <= rad; dx++) {
      const px = Math.round(x + dx), py = Math.round(y + dy);
      if (px < 0 || py < 0 || px >= W || py >= H) continue;
      const k = (py * W + px) * 3; rgb[k] = cr; rgb[k + 1] = cg; rgb[k + 2] = cb;
    }
  };
  for (const qr of grade.respostas) {
    const cells = tmpl.filter((c) => c.question === qr.questao);
    for (const c of cells) {
      const { x, y } = cellPixel(c, T);
      const chosen = qr.resposta === c.alt;
      // ring: chosen => green, others => faint gray
      if (chosen) ring(x, y, r, 0, 200, 0);
      else ring(x, y, r, 150, 150, 255);
    }
    // status marker at the question's A-cell, left side
    const a0 = cellPixel(cells[0], T);
    if (qr.status === "ok") dot(a0.x - r - 6, a0.y, 0, 180, 0, 2);
    else if (qr.status === "ambiguous") dot(a0.x - r - 6, a0.y, 255, 0, 0, 3);
    else dot(a0.x - r - 6, a0.y, 255, 160, 0, 3); // blank = orange
  }
  const out = `${outDir}/decision_p${pn}.png`;
  await sharp(rgb, { raw: { width: W, height: H, channels: 3 } }).png().toFile(out);
  console.log(`page ${pn}: ${out}`);
}
