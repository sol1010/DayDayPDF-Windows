import test from 'node:test';
import assert from 'node:assert/strict';
import * as PDFLib from 'pdf-lib';
import { deflateSync, inflateSync } from 'node:zlib';
const { PDFDocument, StandardFonts, PDFName } = PDFLib;
import { pagePtToFrac, pageFracToPt, pageRectToDispRect } from '../../src/core/geometry.js';
import { createPageTransfer } from '../../src/features/print-export/pdf-page-transfer.js';
const transfer = createPageTransfer(PDFLib);

test('deleted and extracted pages cannot return through Dest, GoTo or chained links', async () => {
  const src = await PDFDocument.create(), ctx = src.context;
  const [first, second, third] = Array.from({length:3}, () => src.addPage([400,300]));
  for (const [page, key] of [[second, 'excluded-two'], [third, 'excluded-three']]) {
    page.node.set(PDFName.of('Contents'), ctx.register(ctx.stream('%'+key+'\n')));
  }
  const add = (p, attrs) => p.node.addAnnot(ctx.register(ctx.obj({
    Type:'Annot', Subtype:'Link', Rect:[10,10,80,35], P:p.ref, ...attrs,
  })));
  add(first,{ Dest:[second.ref,'Fit'] });
  add(first,{ A:{ S:'GoTo', D:[second.ref,'Fit'] } });
  add(second,{ Dest:[third.ref,'Fit'] });
  add(first,{ A:{ S:'URI', URI:PDFLib.PDFString.of('https://example.org/') } });
  const original = await PDFDocument.load(await src.save());
  for (const order of [[0], [0,1], [2,1,0]]) {
    const out = await PDFDocument.create();
    const copied = await transfer.prepare(out,order.map(idx=>({src:0,idx})),()=>original);
    for (let i=0;i<order.length;i++) out.addPage(copied.get(i));
    const pdf = await PDFDocument.load(await out.save());
    const objects = pdf.context.enumerateIndirectObjects();
    assert.equal(objects.filter(([,v])=>v instanceof PDFLib.PDFPageLeaf).length,order.length);
    const streams = objects.filter(([,v])=>v instanceof PDFLib.PDFRawStream)
      .map(([,v])=>PDFLib.decodePDFRawStream(v).decode()).map(v=>new TextDecoder().decode(v)).join('\n');
    assert.equal(streams.includes('excluded-two'),order.includes(1));
    assert.equal(streams.includes('excluded-three'),order.includes(2));
    const p = pdf.getPage(order.indexOf(0)), annots = p.node.Annots();
    assert.equal(annots.size(),order.length===1?1:3);
    for (let i=0;i<annots.size();i++) {
      const a=annots.lookup(i);
      assert.equal(a.get(PDFName.of('P')),p.ref);
      if (i===annots.size()-1) assert.equal(a.lookup(PDFName.of('A')).lookup(PDFName.of('S')),PDFName.of('URI'));
      else {
        const dest=a.lookup(PDFName.of('Dest')) || a.lookup(PDFName.of('A')).lookup(PDFName.of('D'));
        assert.equal(dest.get(0),pdf.getPage(order.indexOf(1)).ref);
      }
    }
    if (order.length===2) assert.equal(pdf.getPage(1).node.Annots().size(),0);
  }
  assert.equal(original.getPage(0).node.Annots().size(),3);
});

test('resizing a nonzero crop transforms annotations and keeps layers, forms, labels and empty pages', async () => {
  const src=await PDFDocument.create(), ctx=src.context, N=PDFName.of;
  const page=src.addPage([600,400]);
  page.setMediaBox(150,90,600,400);
  page.setCropBox(250,140,400,300);
  page.drawRectangle({x:190,y:90,width:300,height:45});
  const field=src.getForm().createTextField('Site');
  field.addToPage(page,{x:300,y:225,width:100,height:25});
  field.setText('TEST 204');
  const note=ctx.register(ctx.obj({Type:'Annot',Subtype:'Square',P:page.ref,Rect:[260,150,320,200]}));
  page.node.addAnnot(note);
  const layer=ctx.register(ctx.obj({Type:'OCG',Name:PDFLib.PDFString.of('Hidden')}));
  src.catalog.set(N('OCProperties'),ctx.obj({OCGs:[layer],D:{OFF:[layer]}}));
  page.node.Resources().set(N('Properties'),ctx.obj({Hidden:layer}));
  src.catalog.set(N('PageLabels'),ctx.obj({Nums:[0,{S:'D',P:PDFLib.PDFString.of('A-')}]}));
  src.addPage([100,200]);
  src.setTitle('Original');
  const source=await PDFDocument.load(await src.save(),{updateMetadata:false});
  const dest=await PDFDocument.create();
  const copies=await transfer.copyPages(dest,source,[0,1],{whole:true});
  for (const copy of copies)
    dest.addPage(transfer.resize(copy,{width:800,height:600,fullWidth:800,fullHeight:600}));
  const pdf=await PDFDocument.load(await dest.save());
  const p=pdf.getPage(0);
  assert.deepEqual(pdf.getPage(1).getSize(),{width:800,height:600});
  assert.equal(pdf.getTitle(),'Original');
  assert.equal(pdf.getForm().getTextField('Site').getText(),'TEST 204');
  assert.ok(pdf.catalog.lookup(N('PageLabels')));
  const hidden=p.node.Resources().lookup(N('Properties')).get(N('Hidden'));
  assert.ok(hidden);
  assert.equal(pdf.catalog.lookup(N('OCProperties')).lookup(N('D')).lookup(N('OFF')).get(0),hidden);
  const square=p.node.Annots().asArray().map(v=>pdf.context.lookup(v))
    .find(a=>a.get(N('Subtype'))===N('Square'));
  assert.equal(square.get(N('P')),p.ref);
  assert.deepEqual(square.lookup(N('Rect')).asArray().map(v=>v.asNumber()),[20,20,140,120]);
  assert.deepEqual(source.getPage(0).getCropBox(),{x:250,y:140,width:400,height:300});
});

test('page transfer keeps original coordinates upright under all quarter turns',async()=>{
  for (const [angle,rect] of [[0,[10,20,40,60]],[90,[20,160,60,190]],
    [180,[160,40,190,80]],[270,[40,10,80,40]]]) {
    const src=await PDFDocument.create(), pg=src.addPage([200,100]);
    pg.setRotation(PDFLib.degrees(angle));
    pg.node.addAnnot(src.context.register(src.context.obj({
      Type:'Annot',Subtype:'Square',Rect:[10,20,40,60],P:pg.ref
    })));
    const [width,height]=angle%180?[100,200]:[200,100];
    const out=await PDFDocument.create();
    const [p]=await transfer.copyPages(out,src,[0],{whole:true});
    transfer.resize(p,{width,height,fullWidth:width,fullHeight:height});
    const result=p.node.Annots().lookup(0).lookup(PDFName.of('Rect'));
    assert.deepEqual(result.asArray().map(v=>v.asNumber()),rect);
    assert.equal(p.getRotation().angle,0);
  }
});
import { originalPrintBytes, canvasImageBytes, drawOpaquePng, drawCanvasRgb, createRasterOutputFeature } from '../../src/features/print-export/output-preparation.js';

test('RGBA output compresses bounded strips and preserves every RGB pixel on white paper', async () => {
  const width = 257, height = 300, expected = new Uint8Array(width * height * 3), reads = [];
  const canvas = { width, height, getContext: () => ({ getImageData(x, y, w, h) {
    reads.push(h); assert.equal(x, 0); assert.equal(w, width);
    const data = new Uint8ClampedArray(w * h * 4);
    for (let row = 0; row < h; row++) for (let col = 0; col < w; col++) {
      const at = (row * w + col) * 4, alpha = col % 3 === 0 ? 128 : 255;
      data.set([col % 256, (y + row) % 256, 60, alpha], at);
      const target = ((y + row) * w + col) * 3;
      for (let c = 0; c < 3; c++) expected[target + c] = Math.round((data[at + c] * alpha + 255 * (255 - alpha)) / 255);
    }
    return { data };
  } }) };
  const pdf = await PDFDocument.create(), page = pdf.addPage([500, 600]);
  assert.equal(await drawCanvasRgb(pdf, page, canvas, PDFLib), true);
  assert.ok(reads.length > 1 && Math.max(...reads) <= 128);
  const reopened = await PDFDocument.load(await pdf.save());
  const image = reopened.context.enumerateIndirectObjects().map(([, v]) => v)
    .find(v => v instanceof PDFLib.PDFRawStream && v.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'));
  assert.deepEqual(new Uint8Array(inflateSync(image.contents)), expected);
  assert.equal(image.dict.lookup(PDFName.of('Width')).asNumber(), width);
  assert.equal(await drawCanvasRgb(pdf, page, canvas, PDFLib, null), false);
});

test('raster output consumes pages in order, caps pixels and releases its only canvas on failure', async () => {
  const canvas = { width: 0, height: 0, getContext: () => ({}) }, seen = [], progress = [], intents = [];
  let prepared = -1;
  const feature = createRasterOutputFeature({ pdfLib: PDFLib, createCanvas: () => canvas,
    getViewport: async () => ({ width: 2384, height: 1684 }),
    prepareImages: async p => { prepared = p.idx; },
    paintPage: async (p, c, scale, dpr, hook, options) => {
      assert.equal(prepared, p.idx); intents.push(options.intent);
      assert.equal(c.width, 0); c.width = Math.round(2384 * scale); c.height = Math.round(1684 * scale);
    }, drawObjects: () => {}, yieldTask: async () => {},
  });
  const pages = Array.from({ length: 30 }, (_, idx) => ({ idx }));
  const result = await feature.render(pages, { scale: 300 / 72, maxEdge: 6000, maxPixels: 16e6,
    intent: 'print', onProgress: (done, total) => progress.push([done, total]),
  }, async (c, viewport, index) => { assert.ok(c.width * c.height < 16010000); seen.push(index); });
  assert.deepEqual(seen, pages.map(p => p.idx)); assert.ok(result.limited);
  assert.deepEqual(progress.at(-1), [30, 30]); assert.ok(intents.every(i => i === 'print'));
  assert.equal(canvas.width, 0); assert.equal(canvas.height, 0);
  await assert.rejects(feature.render(pages, { scale: 1 }, () => { throw Error('encode failed'); }), /encode failed/);
  assert.equal(canvas.width, 0); assert.equal(canvas.height, 0);
});

test('image printing targets paper DPI while export retains source resolution', async () => {
  const dimensions = [{ width: 2384, height: 1684 }, { width: 400, height: 600 }];
  const canvas = { width: 0, height: 0, getContext: () => ({}) }, scales = [];
  const feature = createRasterOutputFeature({ pdfLib: PDFLib, createCanvas: () => canvas,
    getViewport: async p => dimensions[p.idx], prepareImages: async () => {},
    paintPage: async (p, c, scale) => { scales.push(scale); }, drawObjects: () => {}, yieldTask: async () => {},
  });
  const result = await feature.render([{ idx: 0 }, { idx: 1 }], {
    scale: 300 / 72, fitWithin: [595.28, 841.89], maxEdge: 6000, maxPixels: 16e6,
  }, async () => {});
  assert.ok(Math.abs(dimensions[0].width * scales[0] - 595.28 * 300 / 72) < .001);
  assert.ok(Math.abs(dimensions[1].height * scales[1] - 841.89 * 300 / 72) < .001);
  assert.equal(result.limited, false, 'Fitting a drawing to paper does not reduce its requested print DPI');
  await feature.render([{ idx: 1 }], { scale: 2 }, async () => {});
  assert.equal(scales.at(-1), 2, 'Image export keeps the requested source scale');
});

test('resized and cropped paper maps edit points both ways at all rotations', () => {
  const view = [-35, 20, 565, 420];
  for (const rot of [0,90,180,270]) for (const resize of [undefined,[300,500],[900,300]]) for (const crop of [undefined,[.13,.2,.6,.55]]) {
    const p={resize,crop};
    for(const point of [[-35,20],[565,420],[150,95],[300,220]]) {
      const frac=pagePtToFrac(p,view,rot,...point), actual=pageFracToPt(p,view,rot,...frac);
      point.forEach((value,i)=>assert.ok(Math.abs(actual[i]-value)<1e-8));
    }
  }
  const page={resize:[400,400]};
  assert.deepEqual(pageRectToDispRect(page,[0,0,400,200],0,[0,0,400,200]),{l:0,t:.25,w:1,h:.5});
  assert.ok(pageFracToPt(page,[0,0,400,200],0,.5,.1)[1]>200,'margin cannot select original ink');
});

test('print identity rejects changed, reordered, partial, or locked content', () => {
  const bytes=new Uint8Array([1,2,3]), source={bytes,doc:{numPages:2}};
  const pages=[0,1].map(idx=>({src:1,idx,rot:0,texts:[]}));
  assert.equal(originalPrintBytes(pages,()=>source),bytes);
  for(const edit of [{rot:90},{resize:[500,600]},{crop:[0,0,.5,1]},{texts:[{type:'rect'}]},{blank:[1,1]},{src:2},{idx:1}])
    assert.equal(originalPrintBytes([{...pages[0],...edit},pages[1]],()=>source),null);
  assert.equal(originalPrintBytes(pages.slice(1),()=>source),null);
  assert.equal(originalPrintBytes(pages,()=>({...source,locked:true})),null);
});

test('batched output shares fonts while repeated pages have independent page dictionaries', async () => {
  const source=await PDFDocument.create(), font=await source.embedFont(StandardFonts.Helvetica);
  for(let i=0;i<3;i++)source.addPage([600,400]).drawText('Drawing '+i,{font,x:20,y:40});
  const out=await PDFDocument.create(), pages=[0,1,0,2].map(idx=>({src:1,idx}));
  const copies=await transfer.prepare(out,pages,async()=>source);
  for(let i=0;i<pages.length;i++)out.addPage(copies.get(i));
  copies.get(0).setSize(800,200);
  assert.equal(copies.get(2).getWidth(),600);
  assert.notEqual(copies.get(0).node,copies.get(2).node);
  const result=await PDFDocument.load(await out.save());
  assert.equal(result.getPageCount(),4);
  assert.equal(result.getPage(0).getWidth(),800); assert.equal(result.getPage(2).getWidth(),600);
  const firstFont=copies.get(0).node.Resources().lookup(PDFName.of('Font')).values()[0];
  const secondFont=copies.get(1).node.Resources().lookup(PDFName.of('Font')).values()[0];
  assert.equal(firstFont.toString(),secondFont.toString());
});

test('image encoding returns bytes without base64 and rejects encoder fallback', async () => {
  const raw=new Uint8Array([255,216,255,3]);
  const canvas={toBlob(callback,type){callback(new Blob([raw],{type}));},toDataURL(){throw Error('base64 must not be used');}};
  assert.deepEqual(await canvasImageBytes(canvas,'image/jpeg',.9),raw);
  await assert.rejects(canvasImageBytes({toBlob(cb){cb(new Blob([],{type:'image/png'}));}},'image/jpeg',.9));
});

test('resized output retains one shared image across 30 pages, repeated indexes and multiple sources', async () => {
  const makeSource = async () => {
    const doc = await PDFDocument.create();
    const image = doc.context.register(doc.context.flateStream(new Uint8Array([40, 80, 120]), {
      Type: 'XObject', Subtype: 'Image', Width: 1, Height: 1, ColorSpace: 'DeviceRGB', BitsPerComponent: 8,
    }));
    for (let index = 0; index < 30; index++) {
      const page = doc.addPage([600, 400]), name = page.node.newXObject('Drawing', image);
      page.pushOperators(PDFLib.drawObject(name));
    }
    return doc;
  };
  const sources = [await makeSource(), await makeSource()], output = await PDFDocument.create();
  const pages = Array.from({length: 30}, (_, idx) => ({src: 0, idx, resize: [400, 600]}));
  pages.push({src: 0, idx: 0, resize: [200, 300]}, {src: 1, idx: 0, resize: [400, 600]},
    {blank: [400, 600]}, {src: 0, idx: 1});
  const copied = await transfer.prepare(output, pages, id => sources[id]);
  assert.equal(copied.size, 33);
  assert.ok(!copied.has(32) && copied.has(33));
  for (const [index, page] of copied) {
    if (!pages[index].resize) continue;
    const [width, height] = pages[index].resize;
    output.addPage(transfer.resize(page, {width, height, fullWidth:width, fullHeight:height}));
  }
  const saved = await PDFDocument.load(await output.save());
  assert.equal(saved.getPageCount(), 32);
  const images = saved.context.enumerateIndirectObjects().filter(([, value]) =>
    value instanceof PDFLib.PDFRawStream && value.dict.get(PDFName.of('Subtype')) === PDFName.of('Image'));
  assert.equal(images.length, 2, 'Each source shares its image across resized output pages');
});

test('opaque PNG output preserves filtered pixel bytes without recompression and rejects alpha', async () => {
  const chunk=(type,data)=>{
    const b=Buffer.alloc(data.length+12);b.writeUInt32BE(data.length,0);b.write(type,4);b.set(data,8);
    let crc=0xffffffff;for(const value of b.subarray(4,-4)){crc^=value;for(let bit=0;bit<8;bit++)crc=(crc>>>1)^((crc&1)?0xedb88320:0);}
    b.writeUInt32BE((crc^0xffffffff)>>>0,b.length-4);return b;
  };
  const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(2,0);ihdr.writeUInt32BE(1,4);ihdr[8]=8;ihdr[9]=2;
  const pixels=Buffer.from([0,255,0,0,0,0,255]), compressed=deflateSync(pixels);
  const png=Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',compressed.subarray(0,3)),chunk('IDAT',compressed.subarray(3)),chunk('IEND',Buffer.alloc(0))]);
  const doc=await PDFDocument.create(),page=doc.addPage([100,50]);
  assert.equal(drawOpaquePng(doc,page,png,PDFLib),true);
  const saved=await PDFDocument.load(await doc.save()),objects=saved.getPage(0).node.Resources().lookup(PDFName.of('XObject'));
  const image=saved.context.lookup(objects.values()[0]);
  assert.deepEqual(Buffer.from(image.contents),compressed);
  assert.deepEqual(inflateSync(image.contents),pixels);
  assert.equal(image.dict.lookup(PDFName.of('DecodeParms')).lookup(PDFName.of('Predictor')).asNumber(),15);
  const transparent=Buffer.from(png);transparent[25]=6;
  assert.equal(drawOpaquePng(doc,page,transparent,PDFLib),false);
  assert.equal(drawOpaquePng(doc,page,png.subarray(0,png.length-8),PDFLib),false);
});


test('PNG image-only copies bypass PNG encoding, keep page order and contain no original text or edit metadata', async () => {
  let pixel;
  const canvas = { width: 0, height: 0, toBlob() { throw Error('Unnecessary PNG encode'); },
    getContext: () => ({ getImageData: () => ({ data: new Uint8ClampedArray([...pixel, 255]) }) }) };
  const feature = createRasterOutputFeature({ pdfLib: PDFLib, createCanvas: () => canvas,
    getViewport: async p => ({ width: 100 + p.idx, height: 200 }),
    paintPage: async (p, c) => { c.width = c.height = 1; pixel = [p.idx, 50, 100]; },
    drawObjects: (p, c, width) => assert.equal(width, 100 + p.idx), yieldTask: async () => {},
  });
  const { bytes } = await feature.buildPdf([{ idx: 2 }, { idx: 0 }, { idx: 1 }], { scale: 1 });
  const doc = await PDFDocument.load(bytes);
  assert.equal(doc.getKeywords(), undefined);
  assert.deepEqual(doc.getPages().map(p => p.getWidth()), [102, 100, 101]);
  for (const [i, page] of doc.getPages().entries()) {
    assert.equal(page.node.Resources().lookup(PDFName.of('Font'))?.keys().length || 0, 0);
    const entries = page.node.Resources().lookup(PDFName.of('XObject')).entries(); assert.equal(entries.length, 1);
    const image = doc.context.lookup(entries[0][1]);
    assert.equal(image.dict.get(PDFName.of('Subtype')), PDFName.of('Image'));
    assert.deepEqual([...inflateSync(image.contents)], [[2, 50, 100], [0, 50, 100], [1, 50, 100]][i]);
  }
});

test('lossless single page copies reuse only an identical pristine background', async t => {
  let paints = 0, reads = 0;
  const model = { src: 2, rot: 0, texts: [] };
  const options = { scale: 1, baseKey: (p, scale) => [p.src, p.rot, scale].join(':') };
  const feature = createRasterOutputFeature({
    pdfLib: PDFLib, getViewport: async () => ({ width: 100, height: 200 }),
    createCanvas: () => ({
      getContext() { return {
        drawImage: other => { this.pixel = other.pixel; },
        getImageData: () => { reads++; return { data: Uint8ClampedArray.of(...this.pixel, 255) }; },
      }; },
    }),
    async paintPage(p, c, scale) {
      paints++; c.width = c.height = 1; c.pixel = [p.src, p.rot, scale];
    },
    drawObjects(p, c) { if (p.texts.length) c.pixel = p.texts[0]; },
    yieldTask: async () => {},
  });
  t.after(() => feature.releaseRecent());
  async function copy(expected) {
    const { bytes } = await feature.buildPdf([model], options);
    const doc = await PDFDocument.load(bytes);
    const image = doc.getPage(0).node.Resources().lookup(PDFName.of('XObject')).entries()[0][1];
    assert.deepEqual([...inflateSync(doc.context.lookup(image).contents)], expected);
  }
  await copy([2,0,1]); await copy([2,0,1]);
  assert.deepEqual([paints, reads], [1,1]);
  model.texts = [[255,0,0]]; await copy([255,0,0]);
  model.texts = [[0,255,0]]; await copy([0,255,0]);
  model.texts = []; await copy([2,0,1]);
  assert.deepEqual([paints, reads], [1,3]);
  model.src = 3; await copy([3,0,1]);
  model.rot = 90; await copy([3,90,1]);
  options.scale = 2; await copy([3,90,2]);
  feature.releaseRecent(3); await copy([3,90,2]);
  assert.equal(paints, 5);
  options.withPage = (p, paint) => paint({ ...p, src: 9 });
  await copy([9,90,2]);
  delete options.withPage;
  await copy([3,90,2]);
  assert.equal(paints, 7);
});

test('a first copy joins the visible dense page and applies only the latest overlays', async t => {
  const model = { src: 4, texts: [] }, options = { scale: 1, baseKey: () => '4:0' };
  const canvas = () => ({
    width: 1, height: 1, getContext() { return {
      drawImage: other => { this.pixel = other.pixel; },
      getImageData: () => ({ data: Uint8ClampedArray.of(this.pixel,0,0,255) }),
    }; },
  });
  let paints = 0, finish;
  const feature = createRasterOutputFeature({
    createCanvas: canvas, getViewport: async () => ({ width: 1, height: 1 }),
    paintPage: async (_, output) => { paints++; output.pixel = 80; },
    drawObjects: (page, output) => { if (page.texts.length) output.pixel = page.texts[0]; },
    yieldTask: async () => {},
  });
  t.after(() => feature.releaseRecent());
  const copy = async pixel => feature.render([model], options, output => assert.equal(output.pixel, pixel));
  const input = canvas(); input.pixel = 43;
  const gate = new Promise(r => { finish = r; });
  const view = feature.shareReadingRaster(model, '4:0', input, () => gate, () => true);
  const first = copy(43);
  await new Promise(resolve => setImmediate(resolve));
  finish(true); await Promise.all([first, view]);
  const zoom = canvas();
  await feature.shareReadingRaster(model, '4:0', zoom, () => assert.fail('duplicate render'), () => true);
  assert.equal(zoom.pixel, 43);
  model.texts.push(99); await copy(99);
  model.texts.length = 0; await copy(43);
  assert.equal(paints, 0);
  feature.releaseRecent(4);
  await feature.shareReadingRaster(model, '4:0', input, async () => true, () => false);
  await copy(80);
  feature.releaseRecent();
  const stale = feature.shareReadingRaster(model, '4:0', input, async () => true, () => true);
  feature.releaseRecent(4); await stale; await copy(80);
  assert.equal(paints, 2);
});

test('cancelled image output never consumes a partial page and releases its canvas', async () => {
  const abort = new AbortController(), canvas = { width: 0, height: 0, getContext: () => ({}) };
  const feature = createRasterOutputFeature({ createCanvas: () => canvas,
    getViewport: async () => ({ width: 100, height: 200 }),
    paintPage: async (_p, c) => { c.width = 100; c.height = 200; abort.abort(); },
    drawObjects: () => assert.fail('Cancelled page must not be composed'),
  });
  await assert.rejects(feature.render([{}], { scale: 1, signal: abort.signal }, () => assert.fail('Cancelled page must not be consumed')), { name: 'AbortError' });
  assert.equal(canvas.width, 0); assert.equal(canvas.height, 0);
});
