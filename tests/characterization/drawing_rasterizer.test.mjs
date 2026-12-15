import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { runInNewContext } from 'node:vm';
import { readDrawingPage, createDrawingThumbnailPainter } from '../../src/rendering/drawing-rasterizer.js';

const worker = await readFile(new URL('../../src/workers/drawing-image-worker.js', import.meta.url), 'utf8');
const ref = { num: 6, gen: 0 };
const drawing = [
  'q 1.0 0 0 -1.0 0.0 80.0 cm\n',
  'q\n1 J\r\n1 j\r\n10 M\r\n2 w\r\n[] 0 d\r\n1 0 0 rg 1 0 0 RG\r\n',
  '10 10 m 30 10 l S\n',
  '90 75 m 90 75 l S\n'.repeat(62000),
  'Q\nq\nn 5 20 m 25 20 l 25 35 l 5 35 l h \r\nW* n\r\n',
  '0 0 1 rg 0 0 1 RG\r\nn -5 20 m 50 20 l 50 40 l -5 40 l h \r\nf*\r\nQ\n',
  'q 10 0 0 -10 60 60 cm /I4 Do Q\nQ\n',
].join('');

function fixture(commands = drawing) {
  const chunks = [], offsets = [];
  let offset = 0;
  function write(value) {
    const data = Buffer.from(value);
    chunks.push(data);
    offset += data.length;
  }
  function object(num, dict, bytes) {
    offsets[num] = offset;
    write(num + ' 0 obj\n<< ' + dict);
    if (bytes) {
      write(' /Filter /FlateDecode /Length ' + bytes.length + ' >>\nstream\n');
      write(bytes);
      write('\nendstream\n');
    } else write(' >>\n');
    write('endobj\n');
  }
  write('%PDF-1.7\n');
  const image = '/Type /XObject /Subtype /Image /Width 1 /Height 1 /BitsPerComponent 8 /ColorSpace /Device';
  object(3, image + 'Gray', deflateSync(Buffer.of(128)));
  object(4, image + 'RGB /SMask 3 0 R', deflateSync(Buffer.of(0,255,0)));
  object(5, '', deflateSync(commands, { level: 0 }));
  object(6, '/Type /Page /Parent 2 0 R /MediaBox [0 0 100 80] /Resources << /XObject << /I4 4 0 R >> >> /Contents 5 0 R');
  object(2, '/Type /Pages /Count 1 /Kids [6 0 R]');
  object(1, '/Type /Catalog /Pages 2 0 R');
  const xref = offset;
  write('xref\n0 7\n0000000000 65535 f \n');
  for (const n of offsets.slice(1)) write(String(n).padStart(10, '0') + ' 00000 n \n');
  write('trailer\n<< /Size 7 /Root 1 0 R >>\nstartxref\n' + xref + '\n%%EOF\n');
  return new Uint8Array(Buffer.concat(chunks));
}

async function raster(source) {
  class Canvas {
    getContext() { return { putImageData: image => { this.data = image.data; } }; }
  }
  class Raster { constructor(data) { this.data = data; } }
  const draw = runInNewContext(worker + '\npaintDrawing', { self: {}, ImageData: Raster, OffscreenCanvas: Canvas,
    Math, Response, DecompressionStream, TextDecoder });
  try { return (await draw(source, 100, 80))?.data ?? null; }
  catch { return null; }
}

const bandsWorker = await readFile(new URL('../../src/workers/drawing-bands-worker.js', import.meta.url), 'utf8');
const divide = runInNewContext(bandsWorker + '\ndivideDrawing', { self: {}, TextEncoder, TextDecoder });
const openingSource = await readFile(new URL('../../src/rendering/opening-drawing.js', import.meta.url), 'utf8');

test('opening waits for every band and releases all workers on cancellation, errors and timeout', async () => {
  for (const mode of ['ready', 'cancel', 'error', 'timeout']) {
    const draws = [];
    let expire, live = 0, closed = 0;
    class Worker {
      constructor() { live++; }
      terminate() { live--; }
      postMessage(message) {
        let data = {};
        if (message.raw) data = Array.from({ length: 3 }, () => ({ pdf: new ArrayBuffer(16), bottom: 101 }));
        if (message.band) {
          const { from, to } = message.band;
          assert.equal(message.band.bottom, 101);
          data = mode === 'error' && from === 33 ? { error: 'bad band' } :
            { image: { width: 200, height: to - from, close() { closed++; } } };
        }
        queueMicrotask(() => this.onmessage({ data }));
      }
    }
    const ctx = { drawImage(image, x, y) { draws.push([y, image.height]); } };
    const start = runInNewContext(openingSource.replace('export function', 'function') + '\nstartOpeningDrawing', {
      document: {createElement: () => ({ getContext: () => ctx })}, Worker, URL, Blob,
      setTimeout(fn) { expire = fn; }, clearTimeout() {},
    });
    const raw = { w: 200, h: 101, images: new Uint8Array(), stream: new Uint8Array() };
    const task = start({raw, scale: 1, count: 3, splitter: '', renderer: '',
      wasm: () => mode === 'timeout' ? new Promise(() => {}) : Promise.resolve(new ArrayBuffer(4)) });
    if (mode === 'cancel') task.cancel();
    if (mode === 'timeout') { await new Promise(resolve => setImmediate(resolve)); expire(); }
    const image = await task.result;
    if (mode === 'ready') {
      assert.deepEqual(draws, [[0,33],[33,34],[67,34]]);
      assert.deepEqual([image.width,image.height,closed], [200,101,3]);
    } else assert.equal(image, null);
    task.cancel();
    assert.equal(live, 0);
  }
});

test('opening bands keep original graphics order, cross-boundary lines, masks and image clipping', () => {
  const group = segments => 'q\n1 J\r\n1 j\r\n10 M\r\n1 w\r\n[] 0 d\r\n0 0 0 rg 0 0 0 RG\r\n' + segments + 'Q\n';
  const top = '10 10 m 19 10 l S\n', bottom = '20 67 m 27 65 l S\n';
  const cross = '-1 5 m 30 40 l 99 74 l S\n';
  const matrix = 'q 1.0 0 0 -1.0 0.0 80.0 cm\n';
  const image = 'q 5 20 80 45 re W n\nq 10 0 0 -10 60 60 cm /I4 Do Q\nQ\n';
  const paths = group(top.repeat(60000)) + group(cross) + group(bottom.repeat(60000));
  const commands = matrix + paths + image + 'Q\n';
  const input = fixture(commands), original = input.slice();
  const raw = readDrawingPage(input, 0, null, 'opening');
  const parts = divide(Buffer.from(commands), raw, 320, 2);
  assert.equal(parts.length, 2);
  for (const [index, part] of parts.entries()) {
    const pdf = Buffer.from(part.pdf).toString('latin1');
    assert.equal(part.bottom, 320);
    assert.ok(pdf.includes('/SMask 3 0 R'));
    assert.ok(pdf.includes('/I4 4 0 R'));
    assert.ok(pdf.includes(matrix + (index ? group(cross) + group(bottom.repeat(60000)) :
      group(top.repeat(60000)) + group(cross)) + image + 'Q\nendstream'));
    const offset = Number(/startxref\n(\d+)\n/.exec(pdf)[1]);
    assert.ok(pdf.startsWith('xref\n0 7\n', offset));
    for (let i = 1; i <= 6; i++) {
      const start = Number(pdf.slice(offset + 9 + i * 20, offset + 19 + i * 20));
      assert.ok(pdf.startsWith(i + ' 0 obj\n', start));
    }
  }
  assert.deepEqual(input, original);
  const strokes = divide(Buffer.from(matrix + paths + 'Q\n'), raw, 320, 2);
  assert.ok(strokes[0].bottom >= 296);
  assert.equal(divide(Buffer.from(matrix + 'BT\n' + paths + 'ET\nQ\n'), raw, 320, 2), null);
  assert.equal(divide(Buffer.from(matrix + group(top.repeat(120000)) + 'Q\n'), raw, 320, 2), null);
  assert.equal(readDrawingPage(fixture(), 0, null, 'opening'), null);
});

test('cold drawing raster preserves order, negative coordinates, clips and image masks', async () => {
  const bytes = fixture(), original = bytes.slice();
  const input = readDrawingPage(bytes, 0, ref);
  assert.ok(input);
  assert.equal(readDrawingPage(bytes, 0, ref, true), true);
  const image = await raster(input);
  const rgb = (x,y) => [...image.subarray((y*100+x)*4, (y*100+x)*4+3)];
  assert.deepEqual(rgb(20,10), [255,0,0]);
  assert.deepEqual(rgb(20,25), [0,0,255]);
  assert.deepEqual(rgb(30,25), [255,255,255]);
  assert.deepEqual(rgb(65,55), [127,255,127]);
  assert.deepEqual(bytes, original);
});

test('drawing fast path rejects a different page, annotations, new revisions and unknown commands', async () => {
  const bytes = fixture();
  assert.equal(readDrawingPage(bytes, 1, ref), null);
  assert.equal(readDrawingPage(bytes, 0, {num: 5, gen: 0}), null);
  const changed = bytes.slice();
  changed.set(Buffer.from('/Annots  '), Buffer.from(changed).indexOf('/MediaBox'));
  assert.equal(readDrawingPage(changed, 0, ref), null);
  assert.equal(readDrawingPage(Buffer.concat([bytes, Buffer.from('new revision')]), 0, ref), null);
  for (const bad of [drawing.replace('Q\nq\n', 'Q\nBT\nq\n'), drawing.replace('h \r\nf*', 'h \r\nn f*'),
    drawing.replace('/I4 Do', '/I8 Do'), drawing.replace('1 J','2 J')]) {
    const input = readDrawingPage(bytes, 0, ref);
    input.stream = deflateSync(bad);
    assert.equal(await raster(input), null);
  }
});

test('unsupported page geometry uses the normal renderer', async () => {
  const paint = createDrawingThumbnailPainter(worker);
  const bytes = fixture();
  const page = { view: [0,0,100,80], ref, userUnit: 1, pageNumber: 1 };
  assert.equal(await paint(bytes,{...page, rotate:90},{},100,80), false);
  assert.equal(await paint(bytes,page,{},5000,4000), false);
});

test('drawing worker accepts only thumbnail dimensions and always downsamples', async () => {
  const self = {}, sizes = [], output = [];
  class Canvas {
    constructor(w,h) { this.size = [w,h]; }
    getContext() { return {drawImage: () => {}}; }
    transferToImageBitmap() { return this.size; }
  }
  runInNewContext(worker + '\npaintDrawing = draw;', {self, OffscreenCanvas: Canvas,
    draw: (_, w, h) => { sizes.push([w,h]); return new Canvas(w,h); },
    postMessage: result => output.push(result) });
  for (const [width,height] of [[3508,2480],[168,1025],[0,50],[168,119]]) {
    await self.onmessage({data:{width,height}});
  }
  assert.deepEqual(sizes, [[1452,1029]]);
  assert.deepEqual(output, [null,null,null,[168,119]]);
});
