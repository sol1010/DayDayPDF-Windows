import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { init } from '@embedpdf/pdfium';
import * as pdf from 'pdf-lib';
import { wrapPageShadings } from '../../src/features/original-editor/clipboard-shadings.js';
import { expandHits, textBlock } from '../../src/features/original-editor/inline-text-editor.js';
import { copyMarkupAnnotations } from '../../src/features/original-editor/clipboard-selection.js';
import { importPageObjects, pageObjectTypes } from '../../src/features/original-editor/object-bounds.js';

test('pasted gradient stays vector, retains its color and draws above existing content', async () => {
  const F=await init({thisProgram:'clipboard-test',wasmBinary:await readFile(new URL('../../assets/windows-vendor/pdfium/2.15.0/pdfium.wasm',import.meta.url))});
  F.PDFiumExt_Init();
  const M=F.pdfium, h=M.wasmExports;
  const withDoc=async (bytes,run) => {
    const ptr=h.malloc(bytes.length); M.HEAPU8.set(bytes,ptr);
    const doc=F.FPDF_LoadMemDocument(ptr,bytes.length,'');
    try { return await run(doc); } finally { F.FPDF_CloseDocument(doc); h.free(ptr); }
  };
  const save=doc=>{
    const writer=F.PDFiumExt_OpenFileWriter();
    try {
      assert.ok(F.PDFiumExt_SaveAsCopy(doc,writer));
      const size=F.PDFiumExt_GetFileWriterSize(writer), ptr=h.malloc(size);
      try { F.PDFiumExt_GetFileWriterData(writer,ptr,size); return M.HEAPU8.slice(ptr,ptr+size); }
      finally { h.free(ptr); }
    } finally { F.PDFiumExt_CloseFileWriter(writer); }
  };
  const pixels=(doc,expected)=>{
    const page=F.FPDF_LoadPage(doc,0), bitmap=F.FPDFBitmap_Create(200,100,0);
    try {
      assert.deepEqual(pageObjectTypes(F,page),expected);
      F.FPDFBitmap_FillRect(bitmap,0,0,200,100,0xffffffff);
      F.FPDF_RenderPageBitmap(bitmap,page,0,0,200,100,0,0);
      const pos=F.FPDFBitmap_GetBuffer(bitmap)+F.FPDFBitmap_GetStride(bitmap)*65;
      const row=M.HEAPU8.slice(pos,pos+800);
      return x=>Array.from(row.slice(x*4,x*4+3));
    } finally {
      F.FPDFBitmap_Destroy(bitmap);
      F.FPDF_ClosePage(page);
    }
  };
  try {
    const source=await pdf.PDFDocument.create(), sheet=source.addPage([200,100]), ctx=source.context;
    const fn=ctx.register(ctx.obj({FunctionType:2,Domain:[0,1],C0:[1,0,0],C1:[0,1,0],N:1}));
    sheet.node.Resources().set(pdf.PDFName.of('Shading'),ctx.obj({Paint:{ShadingType:2,ColorSpace:'DeviceRGB',Coords:[10,0,50,0],Function:fn,Extend:[true,true]}}));
    sheet.pushOperators(pdf.pushGraphicsState(),pdf.rectangle(10,30,40,20),pdf.clip(),pdf.endPath(),pdf.PDFOperator.of('sh',[pdf.PDFName.of('Paint')]),pdf.popGraphicsState());
    const original=await source.save();
    const expected=await withDoc(original,doc=>[15,40].map(pixels(doc,[4])));
    const isolated=await pdf.PDFDocument.create(), [piece]=await isolated.copyPages(source,[0]);isolated.addPage(piece);
    const raw=await pdf.PDFDocument.load(await isolated.save());
    wrapPageShadings(pdf,raw,raw.getPage(0));
    const dest=await pdf.PDFDocument.create(), target=dest.addPage([200,100]);
    target.drawText('Existing',{x:0,y:80,size:8});
    const fragment=await raw.save();
    const output=await withDoc(await dest.save(),doc=>withDoc(fragment,sourceDoc=>{
      const pg=F.FPDF_LoadPage(doc,0);
      try {assert.equal(importPageObjects(F,doc,pg,sourceDoc,0,[1,0,0,1,90,0]),1);}
      finally {F.FPDF_ClosePage(pg);}
      return save(doc);
    }));
    await withDoc(output,doc=>assert.deepEqual([105,130].map(pixels(doc,[1,5])),expected));
  } finally {F.FPDF_DestroyLibrary();}
});

test('annotation selection preserves individual hits and distinguishes page object indices', () => {
  const shape = { i: 0, type: 2 };
  const objects = [shape];
  const square = { a: 0, isA: true, sub: 5 };
  const note = { a: 1, isA: true, sub: 1 };
  assert.equal(textBlock(objects, square), undefined);
  assert.deepEqual(expandHits(objects, [square]), [square]);
  assert.deepEqual(expandHits(objects, [shape, square, note, square]), [shape, square, note]);
});

test('markup annotations remain separate with translated and rotated endpoints',async()=>{
  const src=await pdf.PDFDocument.create(), page=src.addPage([200,200]);
  for (const x of [20,50]) page.node.addAnnot(src.context.register(src.context.obj({
    Type:'Annot',Subtype:'Line',Rect:[x,20,x+15,30],L:[x,20,x+15,30],P:page.ref
  })));
  const dest=await pdf.PDFDocument.create(), target=dest.addPage([300,400]);
  assert.equal(copyMarkupAnnotations(pdf,dest,target,src,0,[0,1,-1,0,140,20]),0);
  const reopened=await pdf.PDFDocument.load(await dest.save()), annots=reopened.getPage(0).node.Annots();
  assert.equal(annots.size(),2);
  for (const [i,x] of [20,50].entries()) {
    const annot=annots.lookup(i), coords=key=>annot.lookup(pdf.PDFName.of(key)).asArray().map(n=>n.asNumber());
    assert.deepEqual(coords('Rect'),[110,x+20,120,x+35]);
    assert.deepEqual(coords('L'),[120,x+20,110,x+35]);
  }
});
