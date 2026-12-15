// The grid fits the page inside the card. Quantize requests so a small resize
// can reuse the same bitmap, and cap both axes for very long drawings.
export function organizerPixelWidth(boxWidth, boxHeight, aspect, dpr, baseWidth) {
  if (!(boxWidth > 0 && boxHeight > 0 && aspect > 0)) return baseWidth;
  const cssWidth = Math.min(boxWidth, boxHeight * aspect);
  const density = Math.max(2, Math.min(3, (dpr || 1) * 1.5));
  const pixels = Math.ceil(cssWidth * density / 64) * 64;
  return Math.max(1, Math.min(Math.max(baseWidth, pixels), 1024, Math.floor(1024 * aspect)));
}

export const createThumbnailRenderer = ({
  getPageAt, maxPixelWidth, makeKey, cacheGet, setImage, cancelCleanup,
  getPixelWidth = () => maxPixelWidth,
  getViewport, isScrolling, paintDrawing, paintPage, trackRender, drawObjects,
  createCanvas, cachePut, scheduleCleanup, warn, getPageRaster = () => null,
  baseKey, maxBasePixels = 2 * 1024 * 1024,
}) => {
  const bases = new Map();
  let pixels = 0;

  function discard(key) {
    const { canvas } = bases.get(key);
    pixels -= canvas.width * canvas.height;
    canvas.width = canvas.height = 0;
    bases.delete(key);
  }

  function invalidateSource(id) {
    for (const [key, base] of bases) if (base.src === id) discard(key);
  }

  function remember(key, src, source, thumbnailOnly) {
    const area = source.width * source.height;
    if (!key || !area || area > maxBasePixels || bases.has(key)) return;
    while (bases.size && (pixels + area > maxBasePixels || bases.size >= 64))
      discard(bases.keys().next().value);
    const canvas = createCanvas();
    canvas.width = source.width; canvas.height = source.height;
    canvas.getContext('2d').drawImage(source, 0, 0);
    bases.set(key, { canvas, src, precise: true, thumbnailOnly });
    pixels += area;
  }

  async function snapshot(source) {
    const width = maxPixelWidth, height = Math.max(1, Math.round(width * source.height / source.width));
    if (!source.width || height > 1024) return null;
    const canvas = createCanvas();
    try {
      canvas.width = width; canvas.height = height;
      const ctx = canvas.getContext('2d');
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(source, 0, 0, width, height);
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      return blob && { blob, width, height };
    } catch { return null; }
    finally { canvas.width = canvas.height = 0; }
  }

  function encode(canvas, immediate) {
    if (immediate && canvas.width * canvas.height <= 65536 &&
        typeof Uint8Array.fromBase64 === 'function' && canvas.toDataURL) {
      const png = canvas.toDataURL('image/png');
      if (png.startsWith('data:image/png;base64,'))
        return new Blob([Uint8Array.fromBase64(png.slice(22))], { type: 'image/png' });
    }
    return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
  }

  async function renderThumbnail(element, cachedOnly = false) {
    const index = +element.dataset.k;
    const pageModel = getPageAt(index);
    if (!pageModel) return true;
    const image = element.querySelector('img');
    if (!image) return true;
    const key = makeKey(pageModel);
    const base = baseKey?.(pageModel);
    let width = getPixelWidth(image, pageModel);
    const current = element.dataset.rendered === key;
    if (current && (element._thumbPixelWidth || maxPixelWidth) >= width) return true;
    const hit = cacheGet(key);
    if (hit) {
      // Keep a small cached preview on screen while the larger one is painted.
      if (!current || hit.w > element._thumbPixelWidth) setImage(element, key, hit.blob, hit.w, hit.h);
      if (hit.w >= width) return true;
    }
    function availableRaster() {
      const saved = base && bases.get(base + '@' + width);
      if (saved) return saved;
      const raster = getPageRaster(pageModel, index);
      if (raster?.canvas?.width >= width && (raster.precise || element.dataset.preview !== key)) return raster;
      return null;
    }
    if (cachedOnly && !availableRaster()) return false;
    cancelCleanup(pageModel);
    const token = (element._thumbToken || 0) + 1;
    element._thumbToken = token;
    const stale = () => element._thumbToken !== token || +element.dataset.k !== index ||
      getPageAt(index) !== pageModel || makeKey(pageModel) !== key;
    let renderCanvas;
    try {
      const viewport = await getViewport(pageModel, 1);
      if (isScrolling() || stale()) return false;
      width = getPixelWidth(image, pageModel, viewport);
      const raster = availableRaster();
      if (cachedOnly && !raster) return false;
      renderCanvas = createCanvas();
      let thumbnailOnly = !!raster?.thumbnailOnly;
      if (raster) {
        renderCanvas.width = width;
        renderCanvas.height = Math.max(1, Math.round(width * viewport.height / viewport.width));
        const context = renderCanvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        context.drawImage(raster.canvas, 0, 0, width, renderCanvas.height);
      } else {
        const track = (task, finished) => trackRender(task, finished, element, token);
        const scale = width / viewport.width;
        thumbnailOnly = await paintDrawing?.(pageModel, renderCanvas, scale, track) === true;
        if (!thumbnailOnly) {
          if (isScrolling() || stale()) return false;
          await paintPage(pageModel, renderCanvas, scale, 1, track);
        }
      }
      if (isScrolling() || stale()) return false;
      if (base && (!raster || raster.precise)) remember(base + '@' + width, pageModel.src, renderCanvas, thumbnailOnly);
      const pending = drawObjects(pageModel, renderCanvas, viewport.width);
      if (pending) await pending;
      if (stale()) return false;
      const outputWidth = renderCanvas.width;
      const outputHeight = renderCanvas.height;
      const blob = await encode(renderCanvas, cachedOnly && element._thumbNear);
      if (!blob) return false;
      if (stale()) return false;
      if (raster && !raster.precise) {
        setImage(element, key, blob, outputWidth, outputHeight, true);
        return false;
      }
      cachePut(pageModel.src, key, blob, outputWidth, outputHeight, thumbnailOnly);
      setImage(element, key, blob, outputWidth, outputHeight);
      scheduleCleanup(pageModel);
      return getPixelWidth(image, pageModel, viewport) <= width;
    } catch (error) {
      if (error?.name === 'RenderingCancelledException') return false;
      warn('썸네일 렌더 실패', error);
      return true;
    } finally {
      if (renderCanvas) renderCanvas.width = renderCanvas.height = 0;
    }
  }

  function rememberBase(page, canvas, thumbnailOnly = false) {
    if (baseKey) remember(baseKey(page) + '@' + canvas.width, page.src, canvas, thumbnailOnly);
  }
  return Object.freeze({ renderThumbnail, invalidateSource, snapshot, rememberBase });
};
