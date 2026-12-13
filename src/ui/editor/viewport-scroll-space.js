// Fit and page jumps avoid floating tools. Scrolling and painting use the full viewport.
export function pageFitRect(viewer) {
  const rect = viewer.getBoundingClientRect();
  const style = viewer.ownerDocument.defaultView.getComputedStyle(viewer);
  const x = parseFloat(style.scrollPaddingLeft) || 0, y = parseFloat(style.scrollPaddingTop) || 0;
  const left = (rect.left || 0) + x, top = rect.top + y;
  const width = Math.max(0, viewer.clientWidth - x - (parseFloat(style.scrollPaddingRight) || 0));
  const height = Math.max(0, viewer.clientHeight - y - (parseFloat(style.scrollPaddingBottom) || 0));
  return {left,top,width,height,right:left+width,bottom:top+height};
}

export function createViewportScrollSpace({ viewer, windowObject: win }) {
  let observer = null, space = 0;
  function resize() {
    const next = Math.max(0, viewer.clientHeight / 2 - 24) / 2;
    if (next === space) return;
    const top = viewer.scrollTop, delta = next - space;
    space = next;
    viewer.style.setProperty('--page-scroll-space', `${space}px`);
    if (viewer.querySelector('.pageWrap')) viewer.scrollTop = top + delta;
  }
  function align(wraps, fromBottom = false) {
    const rects = [...wraps].filter(w => w.style.display !== 'none').map(w => w.getBoundingClientRect());
    if (!rects.length) return;
    const view = pageFitRect(viewer);
    const top = Math.min(...rects.map(r => r.top)), bottom = Math.max(...rects.map(r => r.bottom));
    const height = bottom - top;
    const usable = view.height;
    const offset = height <= usable - 48
      ? (top + bottom) / 2 - view.top - usable / 2
      : fromBottom ? bottom - view.top - usable + 24 : top - view.top - 24;
    viewer.scrollTop += offset;
  }
  function mount() {
    if (observer) return false;
    resize();
    observer = new win.ResizeObserver(resize);
    observer.observe(viewer);
    return true;
  }
  function dispose() {
    if (!observer) return false;
    observer.disconnect();
    observer = null;
    return true;
  }
  return Object.freeze({ name: 'viewport-scroll-space', mount, dispose, align });
}
