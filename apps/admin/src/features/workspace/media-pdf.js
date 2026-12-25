import { getDocument, GlobalWorkerOptions } from 'pdfjs-dist';
import worker from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { ui } from '../../app/i18n.js';

GlobalWorkerOptions.workerSrc = worker;

export async function showMediaPdf(host, blob, signal) {
  const buffer = await blob.arrayBuffer();
  if (signal.aborted) return;
  const task = getDocument({ data: new Uint8Array(buffer), isEvalSupported: false, enableXfa: false, useWasm: false, disableAutoFetch: true });
  const close = () => { task.destroy().catch(() => {}); };
  signal.addEventListener('abort', close, { once: true });
  try {
    const documentPdf = await task.promise;
    if (signal.aborted) return;
    const toolbar = document.createElement('div'); toolbar.className = 'session-media-pdf-pages';
    const previous = document.createElement('button'), next = document.createElement('button'), pageLabel = document.createElement('span');
    for (const [button, label] of [[previous, 'Trang trước'], [next, 'Trang sau']]) {
      button.type = 'button'; button.className = 'secondary'; button.textContent = ui(label);
    }
    pageLabel.setAttribute('aria-live', 'polite'); toolbar.append(previous, pageLabel, next);
    const canvas = document.createElement('canvas'); canvas.className = 'session-media-pdf-canvas';
    host.replaceChildren(toolbar, canvas);
    let current = 1;
    async function draw(number) {
      previous.disabled = next.disabled = true;
      try {
        const page = await documentPdf.getPage(number);
        if (signal.aborted) return;
        const base = page.getViewport({ scale: 1 });
        const scale = Math.min(1.8, 1450 / base.width, 2000 / base.height);
        const viewport = page.getViewport({ scale });
        canvas.width = Math.max(1, Math.floor(viewport.width)); canvas.height = Math.max(1, Math.floor(viewport.height));
        await page.render({ canvas, viewport }).promise;
        if (signal.aborted) return;
        current = number;
        pageLabel.textContent = current + ' / ' + documentPdf.numPages;
      } catch (error) { if (!signal.aborted) pageLabel.textContent = ui('Không xem trước được PDF.'); }
      finally {
        if (!signal.aborted) { previous.disabled = current <= 1; next.disabled = current >= documentPdf.numPages; }
      }
    }
    (previous.onclick = () => draw(current - 1));
    (next.onclick = () => draw(current + 1));
    await draw(1);
  } catch (error) { close(); if (!signal.aborted) throw error; }
}
