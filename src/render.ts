import * as mupdf from "mupdf";

export interface GrayImage {
  width: number;
  height: number;
  /** 1 byte per pixel, 0=black .. 255=white, length = width*height */
  data: Uint8Array;
}

/** Render every page of a PDF to a dense grayscale raster. */
export function renderPdfToGray(pdfBytes: Uint8Array, dpi = 200): GrayImage[] {
  const doc = mupdf.Document.openDocument(pdfBytes, "application/pdf");
  const n = doc.countPages();
  const scale = dpi / 72;
  const mtx = mupdf.Matrix.scale(scale, scale);
  const out: GrayImage[] = [];
  for (let i = 0; i < n; i++) {
    const page = doc.loadPage(i);
    const pix = page.toPixmap(mtx, mupdf.ColorSpace.DeviceGray, false, true);
    const w = pix.getWidth();
    const h = pix.getHeight();
    const stride = pix.getStride();
    const src = pix.getPixels();
    // Normalize to a dense width-stride buffer (mupdf gray stride usually == width).
    let data: Uint8Array;
    if (stride === w) {
      data = new Uint8Array(src.buffer.slice(src.byteOffset, src.byteOffset + w * h));
    } else {
      data = new Uint8Array(w * h);
      for (let y = 0; y < h; y++) {
        data.set(src.subarray(y * stride, y * stride + w), y * w);
      }
    }
    out.push({ width: w, height: h, data });
    pix.destroy?.();
    page.destroy?.();
  }
  doc.destroy?.();
  return out;
}
