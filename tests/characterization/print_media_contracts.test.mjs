import test from 'node:test';
import assert from 'node:assert/strict';
import pdfLib from 'pdf-lib';
import { printPreviewSamples, fitPrintContent, unrotatePrintableSheet, printFeedRuns, printBatches, submitPrintBatches, addPrintMediaRun, alignPrinterMedia, makePdfPrintCopy, withPrintTitle, printPaperSize, printPaperSizes } from '../../src/features/print-export/pdf-print-copy.js';
import { normalizePrintPreferences } from '../../src/ui/editor/print-dialog-controller.js';

test('printable media and saved selections use the same physical dimensions', () => {
  const keys = ['auto', ...Object.keys(printPaperSizes).map(key => key.toLowerCase())];
  for (const paper of keys) assert.equal(normalizePrintPreferences({ paper }, keys).paper, paper);
  assert.equal(printPaperSize('auto', 'portrait'), null);
  assert.deepEqual(printPaperSize('legal', 'landscape'), [1008, 612]);
  assert.ok(printPaperSize('b4 (jis)', 'portrait')[0] > printPaperSize('b4 (iso)', 'portrait')[0]);
  const runs = [];
  for (const [i, size] of [[100, 200], [100, 200], [200, 100], [100, 200]].entries())
    addPrintMediaRun(runs, i + 1, ...size);
  assert.deepEqual(runs.map(r => [r.first, r.last]), [[1, 2], [3, 3], [4, 4]]);
});

test('queued sheets keep duplex sides and collated copies together across paper changes', () => {
  const ranges = printFeedRuns([
    { first: 1, last: 4, width: 595, height: 842 }, { first: 5, last: 13, width: 842, height: 595 },
    { first: 14, last: 16, width: 612, height: 792 },
  ]);
  const batches = [...printBatches(ranges, 'long', 2)];
  assert.deepEqual(batches.map(b => [b.first, b.last, b.copy]), [[1,2,0],[3,10,0],[11,13,0],[14,16,0],[1,8,1],[9,13,1],[14,16,1]]);
  assert.equal([...printBatches(ranges, 'simplex', 1)][0].last, 1);
});

test('prepare the next batch during submission, submit one at a time', async () => {
  const events = [];
  let finish;
  const result = await submitPrintBatches([1,2,3], async batch => {
    events.push('prepare' + batch);
    if (finish) finish();
    return batch;
  }, async batch => {
    events.push('send' + batch);
    if (batch < 3) await new Promise(resolve => { finish = resolve; });
    events.push('end' + batch);
    return { ok: true };
  }, new AbortController().signal);
  assert.equal(result.ok, true);
  assert.deepEqual(events, ['prepare1','send1','prepare2','end1','send2','prepare3','end2','send3','end3']);
});

test('cancellation and failed preparation preserve the submitted range', async () => {
  const sent = [];
  const abort = new AbortController();
  const result = await submitPrintBatches([1,2,3], async batch => {
    if (batch === 2) abort.abort();
    return batch;
  }, async batch => { sent.push(batch); return { ok: true }; }, abort.signal);
  assert.deepEqual(sent, [1]);
  assert.deepEqual(result, { canceled: true, submitted: true });
  await assert.rejects(submitPrintBatches([1,2], async batch => {
    if (batch === 2) throw new Error('bad page');
    return batch;
  }, async () => ({ ok: true }), new AbortController().signal), /이미 전송.*bad page/);
  const beforeFirst = await submitPrintBatches([1], async () => 1, async () => ({ canceled: true, submitted: false }), new AbortController().signal);
  assert.deepEqual(beforeFirst, { canceled: true, submitted: false });
});

test('original-size PDF output respects rotation, crop, user units and collated copies', async () => {
  const input = await pdfLib.PDFDocument.create();
  input.addPage([200, 300]).drawText('one');
  const second = input.addPage([600, 400]);
  second.drawText('two');
  second.setCropBox(20, 30, 280, 160);
  second.setRotation(pdfLib.degrees(90));
  second.node.set(pdfLib.PDFName.of('UserUnit'), pdfLib.PDFNumber.of(2));
  const bytes = await input.save();
  const renamed = await withPrintTitle(pdfLib, bytes, 'job.pdf');
  assert.equal((await pdfLib.PDFDocument.load(renamed)).getTitle(), 'job.pdf');
  assert.equal(await withPrintTitle(pdfLib, renamed, 'job.pdf'), renamed);
  const options = { paper: 'auto', orientation: 'auto', copies: 2, name: '인쇄 시험.pdf' };
  const out = await pdfLib.PDFDocument.load(await makePdfPrintCopy(pdfLib, bytes, options));
  assert.deepEqual(out.getPages().map(p => [p.getWidth(), p.getHeight()]), [[200,300],[320,560],[200,300],[320,560]]);
  assert.equal(out.getTitle(), options.name);
  const fixed = await pdfLib.PDFDocument.load(await makePdfPrintCopy(pdfLib, bytes, { ...options, paper: 'legal', orientation: 'portrait', copies: 1 }));
  assert.ok(fixed.getPages().every(p => p.getWidth() === 612 && p.getHeight() === 1008));
  await assert.rejects(makePdfPrintCopy(pdfLib, bytes, { ...options, signal: AbortSignal.abort() }), { name: 'AbortError' });
});

test('physical fit keeps all four edges inside each sheet including rotated feed and asymmetric margins', async () => {
  const landscape = { width: 840, height: 600, x: 12, top: 15, usableWidth: 800, usableHeight: 550 };
  const portrait = unrotatePrintableSheet(landscape, true);
  assert.deepEqual(portrait, { width: 600, height: 840, x: 15, top: 28, usableWidth: 550, usableHeight: 800 });
  assert.deepEqual(unrotatePrintableSheet(portrait, false), landscape);
  const input = await pdfLib.PDFDocument.create();
  for (const size of [[840, 600], [600, 840]]) input.addPage(size).drawRectangle({ width: size[0], height: size[1] });
  const result = await pdfLib.PDFDocument.load(await makePdfPrintCopy(pdfLib, await input.save(), {
    copies: 1, sheets: [{ last: 1, sheet: landscape }, { last: 2, sheet: portrait }],
  }));
  for (const [i, sheet] of [landscape, portrait].entries()) {
    const page = result.getPage(i);
    assert.deepEqual(page.getSize(), { width: sheet.width, height: sheet.height });
    const fit = fitPrintContent(sheet.width, sheet.height, sheet);
    assert.ok(fit.x >= sheet.x && fit.top >= sheet.top);
    assert.ok(fit.x + fit.scale * sheet.width <= sheet.x + sheet.usableWidth + 1e-8);
    assert.ok(fit.top + fit.scale * sheet.height <= sheet.top + sheet.usableHeight + 1e-8);
    const stream = page.node.Contents().lookup(0);
    const content = new TextDecoder().decode(pdfLib.decodePDFRawStream(stream).decode());
    assert.ok(content.includes(fit.scale + ' 0 0 ' + fit.scale));
  }
});

test('physical printers keep one feed direction across standard and custom sheets', async () => {
  const pdf = await pdfLib.PDFDocument.create();
  for (const size of [[595.32, 841.92], [842, 595], [595, 842], [1190.55, 841.89], [595.2, 841.68], [596, 842]]) {
    pdf.addPage(size).drawText('Orientation check');
  }
  pdf.getPage(2).setRotation(pdfLib.degrees(90));
  pdf.getPage(2).setCropBox(0, 0, 595, 842);
  const bytes = await pdf.save();
  const runs = [];
  for (const [i, size] of [[595.32, 841.92], [842, 595], [842, 595], [1190.55, 841.89], [595.2, 841.68], [596, 842]].entries())
    addPrintMediaRun(runs, i + 1, ...size);
  const print = await alignPrinterMedia(pdfLib, bytes, runs);
  assert.deepEqual(print.mediaRuns.map(r => [r.first, r.last]), [[1, 3], [4, 4], [5, 5], [6, 6]]);
  assert.deepEqual(print.mediaRuns.map(r => [r.width, r.height]), [printPaperSizes.A4, printPaperSizes.A3, printPaperSizes.A4, [596, 842]]);
  const printed = await pdfLib.PDFDocument.load(print.bytes);
  assert.deepEqual(printed.getPages().map(p => p.getRotation().angle), [0, 270, 0, 270, 0, 0]);
  assert.deepEqual(printed.getPage(2).getCropBox(), pdf.getPage(2).getCropBox());
  assert.equal((await pdfLib.PDFDocument.load(bytes)).getPage(2).getRotation().angle, 90);

  const reversed = await pdfLib.PDFDocument.create();
  reversed.addPage([842, 595]).drawText('Landscape first');
  reversed.addPage([595, 842]).drawText('Portrait second');
  const reversedBytes = await reversed.save();
  const landscape = await alignPrinterMedia(pdfLib, reversedBytes, [
    { first: 1, last: 1, width: 842, height: 595 }, { first: 2, last: 2, width: 595, height: 842 },
  ]);
  assert.deepEqual(landscape.mediaRuns, [{ first: 1, last: 2, width: printPaperSizes.A4[1], height: printPaperSizes.A4[0] }]);
  assert.equal((await pdfLib.PDFDocument.load(landscape.bytes)).getPage(1).getRotation().angle, 90);
  const single = await pdfLib.PDFDocument.create();
  single.addPage([595.32, 841.92]);
  const singleBytes = await single.save();
  assert.equal((await alignPrinterMedia(pdfLib, singleBytes, runs.slice(0, 1))).bytes, singleBytes);
  await assert.rejects(alignPrinterMedia(pdfLib, bytes, runs, AbortSignal.abort()), { name: 'AbortError' });
});

test('print preview resolves subpixel strokes within a bounded backing canvas', () => {
  assert.equal(printPreviewSamples(484, 685, .813), 4);
  assert.equal(printPreviewSamples(484, 685, 5), 1);
  for (const [width,height,scale] of [[155,220,.26],[1500,2100,2.5],[2500,100,.2]]) {
    const samples = printPreviewSamples(width,height,scale);
    assert.ok(Number.isInteger(samples) && samples >= 1 && samples <= 6);
    assert.ok(width * height * samples ** 2 <= 6000000 && Math.max(width,height) * samples <= 6000);
  }
});
