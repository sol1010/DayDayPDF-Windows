// A detailed CAD page can contain hundreds of thousands of separate paths.
// Keep every PDF object pickable, but never create that many DOM elements.
export const originalOutlineLimit = 1500;

// Self-contained for both the editor and the display worker.
export function readOriginalPathStyle(F, M, pg, index) {
  const o = F.FPDFPage_GetObject(pg, index);
  if (!o || F.FPDFPageObj_GetType(o) !== 2) return null;
  const st = { stroke: '#d32f2f', fill: '', strokeOp: 1, fillOp: 1, sw: 1, strokeOn: true };
  let fillMode = 0;
  const b = M.wasmExports.malloc(16);
  if (!b) return null;
  try {
    const hex = u => '#' + [u[0], u[1], u[2]].map(v => (v & 255).toString(16).padStart(2, '0')).join('');
    if (F.FPDFPageObj_GetStrokeColor(o, b, b + 4, b + 8, b + 12)) {
      const u = new Uint32Array(M.HEAPU8.buffer, b, 4);
      st.stroke = hex(u); st.strokeOp = (u[3] & 255) / 255;
    }
    if (F.FPDFPageObj_GetFillColor(o, b, b + 4, b + 8, b + 12)) {
      const u = new Uint32Array(M.HEAPU8.buffer, b, 4);
      st.fill = hex(u); st.fillOp = (u[3] & 255) / 255;
    }
    if (F.FPDFPageObj_GetStrokeWidth(o, b)) {
      st.sw = Math.max(1, Math.round(new Float32Array(M.HEAPU8.buffer, b, 1)[0]));
    }
    if (F.FPDFPath_GetDrawMode(o, b, b + 4)) {
      const u = new Int32Array(M.HEAPU8.buffer, b, 2);
      fillMode = u[0];
      st.strokeOn = !!u[1];
      if (!u[0]) st.fill = '';
    }
    return { style: st, fillMode };
  } finally { M.wasmExports.free(b); }
}

export function outlineSelection(hits) {
  if (hits.length <= originalOutlineLimit) return hits;
  const b = hits[0].b.slice();
  for (const hit of hits) {
    b[0] = Math.min(b[0], hit.b[0]); b[1] = Math.min(b[1], hit.b[1]);
    b[2] = Math.max(b[2], hit.b[2]); b[3] = Math.max(b[3], hit.b[3]);
  }
  return [{ b, isA: hits[0].isA }];
}

export function positionOriginalOutline(el, hit, rect) {
  if (hit.isA) { delete el.dataset.i; el.dataset.a = hit.a; }
  else { delete el.dataset.a; el.dataset.i = hit.i; }
  el.style.left = (rect.l * 100) + '%'; el.style.top = (rect.t * 100) + '%';
  el.style.width = (rect.w * 100) + '%'; el.style.height = (rect.h * 100) + '%';
}

// Store one enclosing rectangle per run of consecutive objects. Walking the
// matching runs backwards preserves paint order, even for overlapping paths.
const runs = new WeakMap();
const stride = 64;
export function denseOriginalHit(objects, inside, lineFor, textOnly) {
  let bounds = runs.get(objects);
  if (!bounds) {
    bounds = [];
    for (let start = 0; start < objects.length; start += stride) {
      const end = Math.min(start + stride, objects.length);
      const r = [Infinity, Infinity, -Infinity, -Infinity];
      for (let i = start; i < end; i++) {
        const o = objects[i], b = (lineFor?.(objects, o) || o).b;
        r[0] = Math.min(r[0], b[0]); r[1] = Math.min(r[1], b[1]);
        r[2] = Math.max(r[2], b[2]); r[3] = Math.max(r[3], b[3]);
      }
      bounds.push(r);
    }
    runs.set(objects, bounds);
  }
  let top = null;
  for (let j = bounds.length - 1; j >= 0; j--) {
    if (!inside(bounds[j])) continue;
    const start = j * stride;
    for (let i = Math.min(start + stride, objects.length) - 1; i >= start; i--) {
      const o = objects[i], line = lineFor?.(objects, o);
      if (textOnly && !line) continue;
      const target = line || o;
      if ((!top || target.invisible) && inside(target.b)) {
        if (target.invisible) return o;
        top = o;
      }
    }
  }
  return top;
}
