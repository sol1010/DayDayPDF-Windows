// A boundary belongs to both neighbours. Keep all coordinates in the scroll
// surface so the same slot can drive the indicator and the eventual move.
export function thumbnailSlots(boxes, columnGap, rowGap) {
  const rows = [];
  for (const box of boxes) {
    let row = rows.at(-1);
    if (!row || box.top >= row.bottom) {
      row = { top:box.top, bottom:box.bottom, items:[] };
      rows.push(row);
    }
    row.top = Math.min(row.top, box.top);
    row.bottom = Math.max(row.bottom, box.bottom);
    row.items.push(box);
  }
  const grid = rows.some(row => row.items.length > 1);
  function gap(items, point, start, end, spacing) {
    const i = items.findIndex(item => point < (item[start] + item[end]) / 2);
    const next = items[i], prev = i < 0 ? items.at(-1) : items[i - 1];
    const index = next ? next.index : prev.index + 1;
    const center = !prev ? next[start] - spacing / 2 : !next ? prev[end] + spacing / 2
      : (prev[end] + next[start]) / 2;
    return { index, center };
  }
  return (x, y) => {
    if (!rows.length) return null;
    if (!grid) {
      const { index, center } = gap(boxes, y, 'top', 'bottom', rowGap);
      const { left, right } = boxes[0];
      return { index, vertical:false, left:left + 4, top:center, width:right - left - 8, height:3 };
    }
    const row = rows.find((r, i) => !rows[i+1] || y < (r.bottom + rows[i+1].top) / 2);
    const { index, center } = gap(row.items, x, 'left', 'right', columnGap);
    return { index, vertical:true, left:center, top:row.top + 4, width:3, height:row.bottom - row.top - 8 };
  };
}

export function bindThumbnailDrop(sidebar, pages, movePages, external = null) {
  const line = document.createElement('div');
  line.className = 'thumbInsertion';
  line.setAttribute('aria-hidden', 'true');
  let drag = null, point = null;
  function clear() {
    point = null;
    line.remove();
    if (drag?.external) drag = null;
  }
  function finish() {
    drag = null;
    clear();
  }
  external?.onOfferChange(() => { if (drag?.external) clear(); });
  function locate({ clientX, clientY }) {
    const bounds = sidebar.getBoundingClientRect();
    const size = [sidebar.clientWidth, sidebar.clientHeight, sidebar.scrollHeight].join(':');
    if (drag.size !== size) {
      const style = getComputedStyle(sidebar);
      const boxes = Array.from(sidebar.querySelectorAll('.thumb'), tile => ({
        index:+tile.dataset.k, left:tile.offsetLeft, right:tile.offsetLeft + tile.offsetWidth,
        top:tile.offsetTop, bottom:tile.offsetTop + tile.offsetHeight,
      }));
      drag.slots = thumbnailSlots(boxes, parseFloat(style.columnGap), parseFloat(style.rowGap));
      drag.size = size;
    }
    return drag.slots(clientX - bounds.left - sidebar.clientLeft + sidebar.scrollLeft,
      clientY - bounds.top - sidebar.clientTop + sidebar.scrollTop);
  }
  function show() {
    if (!point) return;
    const slot = locate(point);
    if (!slot) return clear();
    line.classList.toggle('vertical', slot.vertical);
    line.style.left = slot.left + 'px';
    line.style.top = slot.top + 'px';
    line.style.width = slot.width + 'px';
    line.style.height = slot.height + 'px';
    if (!line.isConnected) sidebar.append(line);
  }
  sidebar.addEventListener('dragstart', event => {
    const tile = event.target.closest('.thumb');
    if (!tile || event.defaultPrevented) return;
    const from = +tile.dataset.k;
    if (external && !external.begin(from, event.dataTransfer)) {
      event.preventDefault();
      return;
    }
    drag = { from, page:pages()[from] };
    if (!external) {
      event.dataTransfer.setData('text/plain', tile.dataset.k);
      event.dataTransfer.effectAllowed = 'move';
    }
  });
  sidebar.addEventListener('dragover', event => {
    if (event.dataTransfer.types.includes('Files')) return;
    const remote = external?.over(event);
    if (remote && drag?.external !== remote) drag = { external:remote };
    if (!drag || drag.external && !remote) return clear();
    event.preventDefault();
    event.dataTransfer.dropEffect = drag.external ? 'copy' : 'move';
    point = { clientX:event.clientX, clientY:event.clientY };
    show();
  });
  sidebar.addEventListener('scroll', show, { passive:true });
  sidebar.addEventListener('dragleave', event => {
    if (!sidebar.contains(event.relatedTarget)) clear();
  });
  sidebar.addEventListener('drop', event => {
    if (!drag || event.dataTransfer.types.includes('Files')) return;
    event.preventDefault();
    const { from, page, external: remote } = drag;
    const slot = locate(event);
    finish();
    if (remote) return external.drop(event, slot?.index ?? 0, remote);
    external?.end(true);
    if (slot && page && pages()[from] === page) movePages(from, slot.index);
  });
  window.addEventListener('dragend', e => { external?.end(false, e.dataTransfer?.dropEffect === 'none'); finish(); });
  window.addEventListener('drop', finish);
}
