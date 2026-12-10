import test from 'node:test';
import assert from 'node:assert/strict';
import pdf from 'pdf-lib';
import { preservePrintRules } from '../../src/features/print-export/vector-rules.js';
import { readContent } from '../../src/features/recovery/marked-page-filter.js';
import { pdfContentTokens } from '../../src/features/original-editor/text-columns.js';
import { alignPrinterMedia, makePdfPrintCopy } from '../../src/features/print-export/pdf-print-copy.js';

const key = pdf.PDFName.of, encode = new TextEncoder(), decode = new TextDecoder();
const rule = '10 10 m 90 10 l 90 10.12 l 10 10.12 l h';
const next = '90 20 -80 -.12 re';
const preserve = (doc, signal) => preservePrintRules(doc, pdf, signal, pdfContentTokens, readContent);
const media = [{first: 1, last: 1, width: 100, height: 100}];
async function fixture(...chunks) {
  const doc = await pdf.PDFDocument.create(), page = doc.addPage([100,100]);
  page.node.set(key('Contents'), doc.context.obj(chunks.map(s => doc.context.register(doc.context.flateStream(encode.encode(s))))));
  return doc.save();
}
const contents = stream => decode.decode(pdf.decodePDFRawStream(stream).decode());

test('original-size sharp print keeps coordinates, winding and fill across stream boundaries', async () => {
  const input = await fixture('q '+rule, next+' f* Q');
  const {bytes} = await alignPrinterMedia(pdf, input, media, undefined, false, preserve);
  const out = await pdf.PDFDocument.load(bytes);
  assert.equal(contents(out.getPage(0).node.Contents()).replace(/\s+/g,' ').trim(), 'q '+rule+' f* '+next+' f* Q');
  assert.equal(await preserve(out), false);
  assert.equal((await pdf.PDFDocument.load(input)).getPage(0).node.Contents().size(), 2);
});

test('rings, crossing rules, curves, clips, strokes, non-rule shapes and special paints keep their original paths', async () => {
  for (const op of [
    rule+' 20 10 30 .1 re f*', rule+' 20 5 .12 15 re f',
    rule+' 0 0 m 1 2 3 4 5 6 c h '+next+' f',
    rule+' '+next+' W* f*', rule+' '+next+' B', '0 0 10 10 re '+rule+' f',
    'q /G gs '+rule+' '+next+' f Q', '/P scn '+rule+' '+next+' f',
    'BT [('+rule+' '+next+' f*)] TJ ET', '% '+rule+' '+next+' f*',
    'BI /W 1 /H 1 ID '+rule+' '+next+' f* EI',
  ]) {
    const input = await fixture(op);
    assert.equal((await alignPrinterMedia(pdf, input, media, undefined, false, preserve)).bytes, input, op);
  }
  await assert.rejects(alignPrinterMedia(pdf, await fixture(rule), media, AbortSignal.abort(), false, preserve), {name:'AbortError'});
});

test('fit-to-sheet output corrects a shared nested Form and keeps its transform and resources', async () => {
  const doc = await pdf.PDFDocument.create(), ctx = doc.context, page = doc.addPage([100,100]);
  const form = ctx.flateStream(rule+' '+next+' F', {Type:'XObject', Subtype:'Form', BBox:[0,0,100,100], Matrix:[1,0,0,1,2,3], Resources:{}});
  const formRef = ctx.register(form);
  page.node.set(key('Resources'),ctx.obj({XObject:{Rules:formRef}}));
  page.node.set(key('Contents'),ctx.register(ctx.flateStream('q /Rules Do Q q /Rules Do Q')));
  const result = await makePdfPrintCopy(pdf, await doc.save(), {paper:'a4', orientation:'portrait', copies:1, preserveRules:preserve});
  const out = await pdf.PDFDocument.load(result);
  const forms = out.context.enumerateIndirectObjects().map(([,obj])=>obj).filter(obj=>obj.dict?.get(key('Subtype')) === key('Form'));
  const fixed = forms.find(obj=>String(obj.dict.get(key('Matrix'))) === '[ 1 0 0 1 2 3 ]');
  assert.ok(fixed.dict.has(key('Resources')));
  assert.equal(contents(fixed).replace(/\s+/g,' '),rule+' F '+next+' F');
  assert.ok(forms.some(obj=>contents(obj).includes('/Rules Do Q q /Rules Do')));
});
