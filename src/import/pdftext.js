// Turn a PDF into layout-like text lines (columns kept apart by spaces), in the browser or Node.
// Each text item is placed at a character column proportional to its x position.

let pdfjsPromise;
async function loadPdfjs() {
  if (!pdfjsPromise) {
    pdfjsPromise = (async () => {
      if (typeof window === 'undefined') {
        return await import('pdfjs-dist/legacy/build/pdf.mjs');
      }
      const lib = await import('pdfjs-dist/build/pdf.mjs');
      const worker = await import('pdfjs-dist/build/pdf.worker.min.mjs?url');
      lib.GlobalWorkerOptions.workerSrc = worker.default;
      return lib;
    })();
  }
  return pdfjsPromise;
}

export async function pdfToLines(data, { charWidth = 4.2 } = {}) {
  const pdfjs = await loadPdfjs();
  const doc = await pdfjs.getDocument({ data, isEvalSupported: false, useSystemFonts: false, verbosity: 0 }).promise;
  const out = [];
  for (let p = 1; p <= doc.numPages; p++) {
    const page = await doc.getPage(p);
    const tc = await page.getTextContent();
    const rows = new Map();
    for (const it of tc.items) {
      if (!it.str || !it.str.trim()) continue;
      const y = Math.round(it.transform[5] / 2) * 2;
      if (!rows.has(y)) rows.set(y, []);
      rows.get(y).push({ x: it.transform[4], s: it.str });
    }
    const ys = [...rows.keys()].sort((a, b) => b - a);
    for (const y of ys) {
      const items = rows.get(y).sort((a, b) => a.x - b.x);
      let line = '';
      for (const it of items) {
        const col = Math.round(it.x / charWidth);
        if (line.length < col) line += ' '.repeat(col - line.length);
        else if (line.length && !line.endsWith(' ')) line += '  ';
        line += it.s;
      }
      out.push(line.replace(/\s+$/, ''));
    }
    out.push('');
  }
  return out;
}
