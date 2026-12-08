import { PDFDocument, PDFName } from 'pdf-lib';
import { prepareOcrSource } from '../../src/tools/ocr-runtime.js';
import assert from 'node:assert/strict';
import test from 'node:test';

test('replacing OCR removes old and current text layers and preserves page content', async () => {
  const doc = await PDFDocument.create();
  const page = doc.addPage();
  const add = () => {
    const ref = doc.context.register(doc.context.contentStream([]));
    page.node.addContentStream(ref);
    return ref;
  };
  const original = add();
  for (const name of ['DaydayPDFOCRText', 'anfyPDFOCRText']) page.node.set(PDFName.of(name), add());
  const source = await doc.save();
  assert.deepEqual(await prepareOcrSource(source), source);
  const edited = await PDFDocument.load(await prepareOcrSource(source, { forceOcr: true }));
  const node = edited.getPages()[0].node;
  assert.deepEqual(node.Contents().asArray().map(String), [String(original)]);
  for (const name of ['DaydayPDFOCRText', 'anfyPDFOCRText']) assert.equal(node.has(PDFName.of(name)), false);
});
