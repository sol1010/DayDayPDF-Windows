const dot = (p, axis) => p[0] * axis[0] + p[1] * axis[1];
const cross = (a, b) => a[0] * b[1] - a[1] * b[0];
const sub = (a, b) => [a[0] - b[0], a[1] - b[1]];

function limits(box, axis) {
  const ends = [dot([box[0], box[1]], axis), dot([box[2], box[1]], axis),
    dot([box[0], box[3]], axis), dot([box[2], box[3]], axis)];
  return [Math.min(...ends), Math.max(...ends)];
}

function crosses(a, b, [p, q]) {
  const ab = sub(b, a), pq = sub(q, p), denom = cross(ab, pq);
  if (Math.abs(denom) < .001) return false;
  const delta = sub(p, a), t = cross(delta, pq) / denom, u = cross(delta, ab) / denom;
  return t > 0 && t < 1 && u >= 0 && u <= 1;
}

function matrixOf(F, M, obj, buf) {
  return F.FPDFPageObj_GetMatrix(obj, buf) ? Array.from(new Float32Array(M.HEAPU8.buffer, buf, 6)) : null;
}

function pathRules(F, M, obj, buf, rules) {
  const matrix = matrixOf(F, M, obj, buf);
  if (!matrix) return;
  const [a,b,c,d,e,f] = matrix;
  let previous, start;
  const count = F.FPDFPath_CountSegments(obj);
  for (let j = 0; j < count; j++) {
    const seg = F.FPDFPath_GetPathSegment(obj, j);
    if (!seg || !F.FPDFPathSegment_GetPoint(seg, buf, buf + 4)) continue;
    const [x,y] = new Float32Array(M.HEAPU8.buffer, buf, 2);
    const point = [a*x+c*y+e, b*x+d*y+f], type = F.FPDFPathSegment_GetType(seg);
    if (type === 2) start = point;
    if (type === 0 && previous) rules.push([previous, point]);
    if (start && F.FPDFPathSegment_GetClose(seg)) rules.push([point, start]);
    previous = point;
  }
}

export function readTextGroup(F, M, page, objects, anchor, selected) {
  const buf = M.wasmExports.malloc(24);
  const textPage = F.FPDFText_LoadPage(page);
  if (!textPage) { M.wasmExports.free(buf); throw new Error('텍스트를 읽을 수 없습니다.'); }
  try {
    const anchorObj = F.FPDFPage_GetObject(page, anchor.i);
    const matrix = matrixOf(F, M, anchorObj, buf);
    if (!matrix) return [];
    const length = Math.hypot(matrix[0], matrix[1]);
    if (!length) return [];
    const axis = [matrix[0] / length, matrix[1] / length], normal = [-axis[1], axis[0]];
    const band = limits(anchor.b, normal), sections = [], rules = [];
    const allowed = selected && new Set(selected.map(o => o.i));
    const decoder = new TextDecoder('utf-16le');
    for (const entry of objects) {
      if (entry.type !== 1 || entry.invisible || (allowed && !allowed.has(entry.i))) continue;
      if (!allowed) {
        const [lo,hi] = limits(entry.b, normal);
        if (lo > band[1]+1 || hi < band[0]-1) continue;
      }
      const obj = F.FPDFPage_GetObject(page, entry.i), m = matrixOf(F, M, obj, buf);
      const scale = m && Math.hypot(m[0], m[1]);
      if (!scale || (m[0]*axis[0]+m[1]*axis[1])/scale < .999) continue;
      if (!F.FPDFTextObj_GetFontSize(obj, buf)) continue;
      const size = new Float32Array(M.HEAPU8.buffer, buf, 1)[0] * Math.hypot(m[2],m[3]);
      if (!(size > 0)) continue;
      const bytes = F.FPDFTextObj_GetText(obj, textPage, 0, 0);
      if (bytes <= 2) continue;
      const ptr = M.wasmExports.malloc(bytes);
      let text;
      try {
        F.FPDFTextObj_GetText(obj, textPage, ptr, bytes);
        text = decoder.decode(M.HEAPU8.subarray(ptr,ptr+bytes)).replace(/\0+$/, '');
      } finally { M.wasmExports.free(ptr); }
      if (!text) continue;
      const origin = [m[4],m[5]], [left,right] = limits(entry.b, axis);
      sections.push({ i:entry.i, b:entry.b, text, size, matrix:m, origin, left, right,
        base:dot(origin,normal), center:[(entry.b[0]+entry.b[2])/2,(entry.b[1]+entry.b[3])/2] });
    }
    if (!sections.some(s => s.i === anchor.i) || (allowed && sections.length !== allowed.size)) return [];
    if (sections.length > 1) {
      const extent = sections.reduce((b,s) => [Math.min(b[0],s.b[0]),Math.min(b[1],s.b[1]),
        Math.max(b[2],s.b[2]),Math.max(b[3],s.b[3])], [...sections[0].b]);
      for (const entry of objects) {
        const [l,b,r,t] = entry.b;
        if (entry.type === 2 && l <= extent[2] && r >= extent[0] && b <= extent[3] && t >= extent[1])
          pathRules(F, M, F.FPDFPage_GetObject(page, entry.i), buf, rules);
      }
    }
    return groupTextSections(sections, rules, anchor.i, !!allowed);
  } finally { F.FPDFText_ClosePage(textPage); M.wasmExports.free(buf); }
}

export function groupTextSections(sections, rules, anchorIndex, paragraph) {
  const rows = [];
  for (const part of sections.slice().sort((a,b) => b.base-a.base || a.left-b.left)) {
    const row = rows.at(-1);
    if (row && Math.abs(row[0].base-part.base) <= .22*Math.min(row[0].size,part.size)) row.push(part);
    else rows.push([part]);
  }
  const lines = [];
  for (const row of rows) {
    row.sort((a,b) => a.left-b.left);
    let line;
    for (const part of row) {
      const prev = line?.parts.at(-1);
      const gap = prev ? part.left-prev.right : 0, em = prev ? Math.min(part.size,prev.size) : part.size;
      if (!prev || gap > .78*em || gap < -.40*em || rules.some(rule => crosses(prev.center,part.center,rule))) {
        if (paragraph && prev) return [];
        line = { parts:[], text:'' }; lines.push(line);
      } else if (gap > .21*em && !/\s$/.test(line.text) && !/^\s/.test(part.text)) line.text += ' ';
      line.text += part.text;
      line.parts.push(part);
    }
  }
  if (!paragraph) return lines.filter(line => line.parts.some(s => s.i === anchorIndex));
  for (let i=1; i<lines.length; i++) {
    if (rules.some(rule => crosses(lines[i-1].parts[0].center,lines[i].parts[0].center,rule))) return [];
  }
  return lines;
}
