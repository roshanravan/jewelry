/**
 * Rayan Gems Inc. — Hybrid PDF Text + Capped-JPEG Certificate Preprocessor
 *
 * Uses shared lab-scanner-rules defaults:
 *   - For digital PDFs: extracts embedded text via pdfjs-dist `page.getTextContent()`
 *     sorted by (y descending, x ascending) coordinates for exact string fidelity,
 *     AND renders Page 1 to a dimension-capped JPEG (longest edge <= 1560px, quality 0.88)
 *     so Vision AI can verify diagram-only values (GIA table_pct vs depth_pct).
 *   - NEVER renders uncapped 3.0x PNGs.
 *   - Leaves the caller's original `.pdf` File completely untouched for the Resend dossier.
 *   - For images: caps longest edge to <= 1560px JPEG (quality 0.88) while keeping the original intact.
 */

const PDFJS_CDN_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.min.mjs';
const PDFJS_WORKER_URL = 'https://cdn.jsdelivr.net/npm/pdfjs-dist@4.10.38/build/pdf.worker.min.mjs';

export const HYBRID_SCAN_DEFAULTS = {
  maxLongestEdgePx: 1560,
  jpegQuality: 0.88,
  rowYTolerancePt: 3.0,
  minEmbeddedTextChars: 40,
};

let cachedPdfjs = null;

/**
 * Sorts pdfjs-dist `page.getTextContent().items` into approximate visual reading order:
 * top-to-bottom (y descending within row tolerance) then left-to-right (x ascending).
 */
export function sortPdfTextItems(items = [], rowTolerancePt = HYBRID_SCAN_DEFAULTS.rowYTolerancePt) {
  const cleaned = (items || [])
    .map((it) => {
      const str = String(it?.str ?? '').trim();
      const tx = Array.isArray(it?.transform) ? it.transform : [1, 0, 0, 1, 0, 0];
      return { str, x: Number(tx[4] || 0), y: Number(tx[5] || 0) };
    })
    .filter((it) => it.str.length > 0);

  if (!cleaned.length) return '';

  cleaned.sort((a, b) => {
    if (Math.abs(b.y - a.y) > rowTolerancePt) return b.y - a.y;
    return a.x - b.x;
  });

  const rows = [];
  let currentRow = [cleaned[0]];
  for (let i = 1; i < cleaned.length; i++) {
    const prev = currentRow[0];
    const cur = cleaned[i];
    if (Math.abs(cur.y - prev.y) <= rowTolerancePt) {
      currentRow.push(cur);
    } else {
      currentRow.sort((a, b) => a.x - b.x);
      rows.push(currentRow.map((r) => r.str).join(' '));
      currentRow = [cur];
    }
  }
  currentRow.sort((a, b) => a.x - b.x);
  rows.push(currentRow.map((r) => r.str).join(' '));

  return rows.join('\n').trim();
}

async function loadPdfJs() {
  if (cachedPdfjs) return cachedPdfjs;
  const pdfjs = await import(/* @vite-ignore */ PDFJS_CDN_URL);
  if (pdfjs?.GlobalWorkerOptions) {
    pdfjs.GlobalWorkerOptions.workerSrc = PDFJS_WORKER_URL;
  }
  cachedPdfjs = pdfjs;
  return pdfjs;
}

/**
 * Renders Page 1 of a loaded PDFDocumentProxy to a dimension-capped JPEG (longest edge <= 1560px).
 */
async function renderPdfPageToCappedJpeg(page, baseName, maxEdge = HYBRID_SCAN_DEFAULTS.maxLongestEdgePx, quality = HYBRID_SCAN_DEFAULTS.jpegQuality) {
  const baseViewport = page.getViewport({ scale: 1.0 });
  const longestSide = Math.max(baseViewport.width, baseViewport.height, 1);
  // Cap longest edge strictly at ~1560px (never uncapped 3.0x PNG!)
  const scale = Math.min(maxEdge / longestSide, 2.2);
  const viewport = page.getViewport({ scale });

  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(viewport.width));
  canvas.height = Math.max(1, Math.round(viewport.height));
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(0, 0, canvas.width, canvas.height);

  await page.render({ canvasContext: ctx, viewport }).promise;

  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
  if (!blob) throw new Error('Failed to encode Page 1 JPEG preview.');

  const safeStem = String(baseName || 'certificate').replace(/\.[^.]+$/, '');
  return {
    file: new File([blob], `${safeStem}_page1.jpg`, { type: 'image/jpeg', lastModified: Date.now() }),
    width: canvas.width,
    height: canvas.height,
  };
}

/**
 * Caps a standalone uploaded image (JPG/PNG/WEBP) to <= 1560px longest edge JPEG (quality 0.88).
 */
async function capImageToJpeg(file, maxEdge = HYBRID_SCAN_DEFAULTS.maxLongestEdgePx, quality = HYBRID_SCAN_DEFAULTS.jpegQuality) {
  try {
    const bitmap = await createImageBitmap(file);
    let { width, height } = bitmap;
    const longest = Math.max(width, height, 1);
    if (longest > maxEdge) {
      const ratio = maxEdge / longest;
      width = Math.round(width * ratio);
      height = Math.round(height * ratio);
    }
    const canvas = document.createElement('canvas');
    canvas.width = width;
    canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, width, height);
    ctx.drawImage(bitmap, 0, 0, width, height);
    bitmap.close();

    const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/jpeg', quality));
    if (!blob) return { file, width, height };
    const safeStem = String(file.name || 'certificate').replace(/\.[^.]+$/, '');
    return {
      file: new File([blob], `${safeStem}_scan.jpg`, { type: 'image/jpeg', lastModified: Date.now() }),
      width,
      height,
    };
  } catch {
    return { file, width: 0, height: 0 };
  }
}

/**
 * Prepares a lab certificate file for POST /api/ocr-lab without mutating the original File:
 *   - PDF: extracts embedded text (y, x sorted) + capped Page 1 JPEG (<=1560px, q=0.88).
 *   - Image: produces capped JPEG (<=1560px, q=0.88).
 */
export async function prepareLabScanPayload(originalFile, opts = {}) {
  const maxEdge = opts.maxLongestEdgePx || HYBRID_SCAN_DEFAULTS.maxLongestEdgePx;
  const quality = opts.jpegQuality || HYBRID_SCAN_DEFAULTS.jpegQuality;
  const isPdf =
    originalFile?.type === 'application/pdf' || /\.pdf$/i.test(String(originalFile?.name || ''));

  if (!isPdf) {
    const capped = await capImageToJpeg(originalFile, maxEdge, quality);
    return {
      scanFile: capped.file,
      originalFile,
      extractedText: '',
      extractionMode: 'vision_only',
      renderDims: capped.width ? `${capped.width}x${capped.height}` : '',
      usedPdfJs: false,
    };
  }

  try {
    const pdfjs = await loadPdfJs();
    const buf = await originalFile.arrayBuffer();
    const loadingTask = pdfjs.getDocument({ data: new Uint8Array(buf) });
    const pdfDoc = await loadingTask.promise;

    const page1 = await pdfDoc.getPage(1);
    const tc1 = await page1.getTextContent();
    let extractedText = sortPdfTextItems(tc1?.items || []);

    // If page 1 text is brief and page 2 exists (e.g. cover + grading sheet), inspect page 2 text too
    if (extractedText.length < 180 && pdfDoc.numPages >= 2) {
      const page2 = await pdfDoc.getPage(2);
      const tc2 = await page2.getTextContent();
      const text2 = sortPdfTextItems(tc2?.items || []);
      if (text2) extractedText = [extractedText, text2].filter(Boolean).join('\n\n');
    }

    const rendered = await renderPdfPageToCappedJpeg(page1, originalFile.name, maxEdge, quality);
    await pdfDoc.destroy();

    const hasEmbeddedText = extractedText.length >= HYBRID_SCAN_DEFAULTS.minEmbeddedTextChars;
    return {
      scanFile: rendered.file,
      originalFile, // Untouched original PDF preserved for Resend dossier!
      extractedText: hasEmbeddedText ? extractedText.slice(0, 12000) : '',
      extractionMode: hasEmbeddedText ? 'hybrid_text_plus_vision' : 'vision_only',
      renderDims: `${rendered.width}x${rendered.height}`,
      usedPdfJs: true,
    };
  } catch (err) {
    // Graceful fallback if pdfjs-dist CDN is blocked: pass original PDF untouched to Worker
    console.warn('[Lab OCR] pdfjs-dist unavailable, falling back to raw PDF relay:', err?.message || err);
    return {
      scanFile: originalFile,
      originalFile,
      extractedText: '',
      extractionMode: 'raw_pdf_fallback',
      renderDims: '',
      usedPdfJs: false,
    };
  }
}
