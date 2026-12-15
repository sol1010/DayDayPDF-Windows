export function originalPrintBytes(pages, getSource) {
  if (!pages.length) return null;
  const sourceId = pages[0].src, source = getSource(sourceId);
  if (!source?.bytes || source.locked || source.doc?.numPages !== pages.length) return null;
  return pages.every((p, index) => p.src === sourceId && p.idx === index &&
    !p.blank && !p.resize && !p.crop && !(p.rot % 360) && !p.texts?.length)
    ? source.bytes : null;
}

export async function canvasImageBytes(canvas, type, quality) {
  const blob = await canvasImageBlob(canvas, type, quality);
  return new Uint8Array(await blob.arrayBuffer());
}

export async function canvasImageBlob(canvas, type, quality) {
  return new Promise((resolve, reject) => canvas.toBlob(value =>
    value && value.type === type ? resolve(value) : reject(new Error('이미지를 만들지 못했습니다.')), type, quality));
}

export async function drawCanvasRgb(output, page, canvas, pdfLib,
  Compression = globalThis.CompressionStream, signal, pristine) {
  if (typeof Compression !== 'function') return false;
  signal?.throwIfAborted();
  const rgb = pristine?.rgb || await pristine?.encoding || await compressCanvasRgb(canvas, Compression, signal);
  signal?.throwIfAborted();
  embedRgb(output, page, canvas, pdfLib, rgb);
  if (pristine && rgb.byteLength <= 8 * 1024 * 1024) pristine.rgb = rgb;
  return true;
}

async function compressCanvasRgb(canvas, Compression, signal, pause) {
  const stream = new Compression('deflate'), writer = stream.writable.getWriter();
  const result = new Response(stream.readable).arrayBuffer();
  result.catch(() => {});
  const context = canvas.getContext('2d'), width = canvas.width, height = canvas.height;
  const stripHeight = Math.max(1, Math.min(128, Math.floor(1048576 / width)));
  let lastYield = pause && performance.now();
  try {
    for (let y = 0; y < height; y += stripHeight) {
      signal?.throwIfAborted();
      const rows = Math.min(stripHeight, height - y);
      const rgba = context.getImageData(0, y, width, rows).data;
      const rgb = new Uint8Array(width * rows * 3);
      for (let i = 0, j = 0; i < rgba.length; i += 4) {
        const alpha = rgba[i + 3];
        if (alpha === 255) {
          rgb[j++] = rgba[i]; rgb[j++] = rgba[i + 1]; rgb[j++] = rgba[i + 2];
        } else {
          rgb[j++] = Math.round((rgba[i] * alpha + 255 * (255 - alpha)) / 255);
          rgb[j++] = Math.round((rgba[i + 1] * alpha + 255 * (255 - alpha)) / 255);
          rgb[j++] = Math.round((rgba[i + 2] * alpha + 255 * (255 - alpha)) / 255);
        }
      }
      await writer.write(rgb);
      if (pause && performance.now() - lastYield >= 12 && y + rows < height) {
        await pause();
        lastYield = performance.now();
      }
    }
    await writer.close();
    const data = new Uint8Array(await result);
    signal?.throwIfAborted();
    return data;
  } catch (error) {
    await writer.abort(error).catch(() => {});
    throw error;
  }
}

function embedRgb(output, page, canvas, pdfLib, data) {
  const image = output.context.stream(data, { Type: 'XObject', Subtype: 'Image',
    Width: canvas.width, Height: canvas.height, BitsPerComponent: 8, ColorSpace: 'DeviceRGB', Filter: 'FlateDecode' });
  const name = page.node.newXObject('Raster', output.context.register(image));
  page.pushOperators(pdfLib.pushGraphicsState(),
    pdfLib.concatTransformationMatrix(page.getWidth(), 0, 0, page.getHeight(), 0, 0),
    pdfLib.drawObject(name), pdfLib.popGraphicsState());
}

export function createRasterOutputFeature({ pdfLib, getViewport, paintPage, drawObjects,
  prepareImages = async () => {}, createCanvas, yieldTask = () => new Promise(resolve => setTimeout(resolve, 0)) }) {
  let recent, expiry, reading;
  function releaseRecent(sourceId) {
    if (reading && (sourceId === undefined || reading.src === sourceId)) reading = null;
    if (!recent || (sourceId !== undefined && recent.src !== sourceId)) return;
    dropBase();
  }

  function dropBase() {
    if (!recent) return;
    clearTimeout(expiry);
    clearTimeout(recent.timer);
    recent.controller?.abort();
    recent.canvas.width = recent.canvas.height = 0;
    recent = null;
  }

  function remember(model, key, canvas, owned) {
    const base = owned || createCanvas();
    if (!owned) { base.width = canvas.width; base.height = canvas.height; }
    const context = base.getContext('2d', { alpha: false });
    if (!context) return;
    if (!owned) context.drawImage(canvas, 0, 0);
    recent = { key, src: model.src, canvas: base, context };
    expiry = setTimeout(dropBase, 60000);
    return recent;
  }

  function available(key) {
    return recent?.key === key && !recent.context.isContextLost?.();
  }

  function copyBase(canvas) {
    canvas.width = recent.canvas.width; canvas.height = recent.canvas.height;
    canvas.getContext('2d').drawImage(recent.canvas, 0, 0);
  }

  async function shareReadingRaster(model, key, canvas, paint, current, prepareOnly = false) {
    if (reading?.key === key) {
      if (prepareOnly) return;
      await reading.done.catch(() => {});
    }
    if (available(key)) {
      if (!prepareOnly) copyBase(canvas);
      return;
    }
    if (prepareOnly && reading) return;
    const ticket = { key, src: model.src };
    reading = ticket;
    try {
      ticket.done = Promise.resolve().then(async () => {
        const painted = await paint();
        if (!painted || reading !== ticket || !current()) return;
        dropBase();
        const base = remember(model, key, canvas, painted.openingCanvas);
        if (painted.openingCanvas) ticket.opening = true;
        if (!base || model.texts?.length || typeof CompressionStream !== 'function') return;
        base.timer = setTimeout(() => {
          if (recent !== base || base.rgb || base.context.isContextLost?.()) return;
          base.controller = new AbortController();
          base.encoding = compressCanvasRgb(base.canvas, CompressionStream, base.controller.signal, yieldTask)
            .then(rgb => {
              if (recent === base && rgb.byteLength <= 8 * 1024 * 1024) base.rgb = rgb;
              return rgb;
            }, () => null).finally(() => { base.encoding = null; });
        }, prepareOnly ? 100 : 1200);
      });
      await ticket.done;
      if (ticket.opening) return { deferCache: true };
    } finally { if (reading === ticket) reading = null; }
  }

  async function render(pages, options, consume) {
    const { scale, maxEdge = 12000, maxPixels = 6e7, onProgress = () => {},
      intent = 'display', transformCanvas, fitWithin, signal, supersample, withPage } = options;
    const check = () => { if (signal?.aborted) throw new DOMException('이미지 변환을 취소했습니다.', 'AbortError'); };
    let limited = false;
    const canvas = createCanvas();
    canvas.getContext('2d', { alpha: false });
    try {
      for (let index = 0; index < pages.length; index++) {
        check(); onProgress(index, pages.length);
        const page = pages[index], viewport = await getViewport(page, 1);
        const sheet = options.autoRotateFit && fitWithin && (fitWithin[0] > fitWithin[1]) !== (viewport.width > viewport.height)
          ? [fitWithin[1], fitWithin[0]] : fitWithin;
        const targetScale = sheet ? scale * Math.min(sheet[0] / viewport.width, sheet[1] / viewport.height) : scale;
        const safeScale = Math.min(targetScale, maxEdge / Math.max(1, viewport.width, viewport.height),
          Math.sqrt(maxPixels / Math.max(1, viewport.width * viewport.height)));
        limited ||= safeScale < targetScale * .99;
        let pristine;
        const paint = async model => {
          check();
          await prepareImages(model);
          const key = options.baseKey && pages.length === 1 && model === page && !transformCanvas &&
            !supersample && intent === 'display' && viewport.width * viewport.height * safeScale ** 2 <= 10000000 &&
            await options.baseKey(model, safeScale);
          if (key && !available(key) && reading?.key === key) await reading.done.catch(() => {});
          check();
          if (key && available(key)) {
            copyBase(canvas);
          } else {
            if (options.baseKey) releaseRecent();
            await paintPage(model, canvas, safeScale, 1, null, { intent, signal, supersample });
            check();
            if (key) remember(model, key, canvas);
          }
          if (key && recent) {
            clearTimeout(expiry);
            clearTimeout(recent.timer);
            expiry = setTimeout(dropBase, 20000);
            if (!model.texts?.length) pristine = recent;
            else recent.controller?.abort();
          }
          check();
          await drawObjects(model, canvas, viewport.width);
        };
        if (withPage) await withPage(page, paint);
        else await paint(page);
        if (transformCanvas) transformCanvas(canvas);
        check(); await consume(canvas, viewport, index, pristine); check();
        canvas.width = canvas.height = 0;
        onProgress(index + 1, pages.length);
        await yieldTask();
      }
      return { limited };
    } finally { canvas.width = canvas.height = 0; }
  }
  async function buildPdf(pages, options) {
    const output = await pdfLib.PDFDocument.create();
    if (options.name) output.setTitle(options.name);
    const { type = 'image/png', quality = 1 } = options;
    const state = await render(pages, options, async (canvas, viewport, index, pristine) => {
      const page = output.addPage([viewport.width, viewport.height]);
      options.onRaster?.(canvas, index);
      if (type === 'image/png' && await drawCanvasRgb(output, page, canvas, pdfLib, undefined, options.signal, pristine)) return;
      const bytes = await canvasImageBytes(canvas, type, quality);
      if (type === 'image/png') {
        if (drawOpaquePng(output, page, bytes, pdfLib)) return;
      }
      const image = type === 'image/png' ? await output.embedPng(bytes) : await output.embedJpg(bytes);
      page.drawImage(image, { x: 0, y: 0, width: viewport.width, height: viewport.height });
    });
    options.signal?.throwIfAborted();
    const bytes = await output.save({ useObjectStreams: false });
    options.signal?.throwIfAborted();
    return { ...state, bytes };
  }
  return Object.freeze({ render, buildPdf, releaseRecent, shareReadingRaster,
    readingCanvas: key => available(key) ? recent.canvas : null });
}

export function drawOpaquePng(output, page, bytes, pdfLib) {
  const signature = [137,80,78,71,13,10,26,10];
  if (bytes.length < 33 || signature.some((value,index) => bytes[index] !== value)) return false;
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength), chunks = [];
  let width = 0, height = 0, colors = 0, total = 0, ended = false;
  for (let at = 8; at + 12 <= bytes.length;) {
    const length = view.getUint32(at), start = at + 8, end = start + length;
    if (end + 4 > bytes.length) return false;
    const type = String.fromCharCode(...bytes.subarray(at + 4, at + 8));
    if (type === 'IHDR') {
      if (length !== 13 || bytes[start+8] !== 8 || ![0,2].includes(bytes[start+9]) ||
          bytes[start+10] || bytes[start+11] || bytes[start+12]) return false;
      width = view.getUint32(start); height = view.getUint32(start+4); colors = bytes[start+9] === 2 ? 3 : 1;
    } else if (type === 'tRNS' || type === 'iCCP') return false;
    else if (type === 'IDAT') { chunks.push(bytes.subarray(start,end)); total += length; }
    else if (type === 'IEND') { ended = true; break; }
    at = end + 4;
  }
  if (!ended || !width || !height || !total || !colors) return false;
  const data = new Uint8Array(total); let at = 0;
  for (const chunk of chunks) { data.set(chunk,at); at += chunk.length; }
  const image = output.context.stream(data, {
    Type: 'XObject', Subtype: 'Image', Width: width, Height: height,
    BitsPerComponent: 8, ColorSpace: colors === 3 ? 'DeviceRGB' : 'DeviceGray', Filter: 'FlateDecode',
    DecodeParms: { Predictor: 15, Colors: colors, BitsPerComponent: 8, Columns: width },
  });
  const ref = output.context.register(image), name = page.node.newXObject('Raster',ref);
  page.pushOperators(pdfLib.pushGraphicsState(),
    pdfLib.concatTransformationMatrix(page.getWidth(),0,0,page.getHeight(),0,0),
    pdfLib.drawObject(name),pdfLib.popGraphicsState());
  return true;
}
