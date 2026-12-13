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
  getViewport, isScrolling, paintPage, trackRender, drawObjects,
  createCanvas, cachePut, scheduleCleanup, warn, getPageRaster = () => null,
}) => {
  const renderCanvas = createCanvas();

  async function renderThumbnail(element, cachedOnly = false) {
    const index = +element.dataset.k;
    const pageModel = getPageAt(index);
    if (!pageModel) return true;
    const image = element.querySelector('img');
    if (!image) return true;
    const key = makeKey(pageModel);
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
      const raster = getPageRaster(pageModel, index);
      if (raster?.canvas?.width >= width && (raster.precise || element.dataset.preview !== key)) return raster;
      return null;
    }
    if (cachedOnly && !availableRaster()) return false;
    cancelCleanup(pageModel);
    const token = (element._thumbToken || 0) + 1;
    element._thumbToken = token;
    try {
      const viewport = await getViewport(pageModel, 1);
      if (isScrolling() || element._thumbToken !== token || +element.dataset.k !== index) return false;
      width = getPixelWidth(image, pageModel, viewport);
      const raster = availableRaster();
      if (cachedOnly && !raster) return false;
      if (raster) {
        renderCanvas.width = width;
        renderCanvas.height = Math.max(1, Math.round(width * viewport.height / viewport.width));
        const context = renderCanvas.getContext('2d');
        context.imageSmoothingQuality = 'high';
        context.drawImage(raster.canvas, 0, 0, width, renderCanvas.height);
      } else {
        await paintPage(pageModel, renderCanvas, width / viewport.width, 1, (task, finished) => {
          trackRender(task, finished, element, token);
        });
      }
      if (isScrolling() || element._thumbToken !== token ||
          +element.dataset.k !== index || getPageAt(index) !== pageModel) return false;
      drawObjects(pageModel, renderCanvas, viewport.width);
      const outputWidth = renderCanvas.width;
      const outputHeight = renderCanvas.height;
      const blob = await new Promise(resolve => renderCanvas.toBlob(resolve, width > maxPixelWidth ? 'image/png' : 'image/webp', .8));
      if (!blob) return false;
      if (element._thumbToken !== token ||
          +element.dataset.k !== index || getPageAt(index) !== pageModel || makeKey(pageModel) !== key) return false;
      if (raster && !raster.precise) {
        setImage(element, key, blob, outputWidth, outputHeight, true);
        return false;
      }
      cachePut(pageModel.src, key, blob, outputWidth, outputHeight);
      setImage(element, key, blob, outputWidth, outputHeight);
      scheduleCleanup(pageModel);
      return getPixelWidth(image, pageModel, viewport) <= width;
    } catch (error) {
      if (error?.name === 'RenderingCancelledException') return false;
      warn('썸네일 렌더 실패', error);
      return true;
    }
  }

  return Object.freeze({ renderThumbnail });
};
