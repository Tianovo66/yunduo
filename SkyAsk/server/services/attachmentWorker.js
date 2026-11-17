// Parse untrusted documents in a bounded worker, never the HTTP event loop.
const { parentPort, workerData } = require('node:worker_threads');
async function run() {
  const buffer = Buffer.from(workerData.buffer);
  if (workerData.ext === '.docx') {
    const result = await require('mammoth').extractRawText({ buffer });
    return { text: result.value, images: [], pages: null, warning: 'Word内的图片和公式对象未参与识别；图形题请另选图片或PDF。' };
  }
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const { createCanvas } = require('@napi-rs/canvas');
  const task = getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, useSystemFonts: true, stopAtErrors: true });
  let doc;
  try {
    doc = await task.promise;
    if (doc.numPages > 3) throw new Error('一次最多识别3页PDF，请先选取题目所在页。');
    const pages = [], images = [];
    // Render every page: native text alone silently loses diagrams and equations.
    for (let i = 1; i <= doc.numPages; i++) {
      const page = await doc.getPage(i);
      const viewport = page.getViewport({ scale: Math.min(2, 1800 / Math.max(page.view[2] - page.view[0], page.view[3] - page.view[1])) });
      const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height));
      await page.render({ canvasContext: canvas.getContext('2d'), viewport }).promise;
      images.push(canvas.toBuffer('image/jpeg', 85));
      pages.push(i);
      page.cleanup();
    }
    return { text: '', images, pages: pages.length };
  } finally { await task.destroy(); }
}
run().then(result => parentPort.postMessage({ result })).catch(error => parentPort.postMessage({ error: error.message }));
