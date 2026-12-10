const paint = new Set(['f', 'F', 'f*', 'n', 'S', 's', 'B', 'B*', 'b', 'b*']);
const fill = new Set(['f', 'F', 'f*']);
const numeric = /^[+-]?(?:\d+\.?\d*|\.\d+)$/;
const streamLimit = 8 * 1024 * 1024;

function box(x, y, right, top, end) {
  const width = Math.abs(right - x), height = Math.abs(top - y);
  if (!width || !height || Math.max(width, height) < 16 * Math.min(width, height)) return null;
  return { left: Math.min(x, right), right: Math.max(x, right), bottom: Math.min(y, top), top: Math.max(y, top), end };
}

function closedRule(points, end) {
  if (points.length === 5 && points[4][0] === points[0][0] && points[4][1] === points[0][1]) points.pop();
  if (points.length !== 4) return null;
  const [[x,y],[a,b],[u,v],[c,d]] = points;
  if (!(x === a && b === v && u === c && d === y) && !(y === b && a === u && v === d && c === x)) return null;
  return box(x, y, u, v, end);
}

function disjoint(rects) {
  const sorted = rects.slice().sort((a,b) => a.left - b.left);
  let checks = 0;
  for (let i = 0; i < sorted.length; i++) {
    const a = sorted[i];
    for (let j = i+1; j < sorted.length && sorted[j].left < a.right; j++) {
      const b = sorted[j];
      if (++checks > 100000 || (b.bottom < a.top && a.bottom < b.top)) return false;
    }
  }
  return true;
}

function separatePrintRules(bytes, pdfContentTokens) {
  const next = pdfContentTokens(bytes), inserts = [], states = [];
  let args = [], points = [], rules = [], invalid = false, depth = 0, specialPaint = false;
  for (let token; (token = next());) {
    const { word, end } = token;
    if (word === '[' || word === '<<') { depth++; continue; }
    if (word === ']' || word === '>>') { if (!depth) return null; depth--; continue; }
    if (depth) continue;
    if (word === 'BI') break;
    if (numeric.test(word)) { if (args.length < 5) args.push(Number(word)); continue; }
    if (paint.has(word)) {
      if (fill.has(word) && !invalid && !specialPaint && !points.length && !args.length && rules.length > 1 && disjoint(rules)) {
        for (let i = 0; i < rules.length-1; i++) inserts.push([rules[i].end, word]);
      }
      invalid = false; points = []; rules = [];
    } else if (word === 'm') {
      if (points.length || args.length !== 2) invalid = true;
      points = [args];
    } else if (word === 'l') {
      if (!points.length || points.length >= 5 || args.length !== 2) invalid = true;
      else points.push(args);
    } else if (word === 'h' || word === 're') {
      const rect = word === 'h' && !args.length ? closedRule(points, end)
        : word === 're' && !points.length && args.length === 4 ? box(args[0], args[1], args[0]+args[2], args[1]+args[3], end) : null;
      if (!rect || rules.length >= 4096) invalid = true;
      else if (!invalid) rules.push(rect);
      points = [];
    } else {
      if (points.length || rules.length || ['c','v','y','W','W*'].includes(word)) invalid = true;
      if (word === 'q') states.push(specialPaint);
      if (word === 'Q') specialPaint = states.pop() ?? false;
      if (word === 'gs' || word === 'scn') specialPaint = true;
    }
    args = [];
  }
  if (!inserts.length) return null;
  const out = new Uint8Array(bytes.length + inserts.reduce((n,[,word]) => n+word.length+2, 0));
  let start = 0, offset = 0;
  for (const [end, word] of inserts) {
    out.set(bytes.subarray(start, end), offset); offset += end-start;
    out[offset++] = 32;
    for (const char of word) out[offset++] = char.charCodeAt(0);
    out[offset++] = 32;
    start = end;
  }
  out.set(bytes.subarray(start), offset);
  return out;
}

export async function preservePrintRules(doc, pdf, signal, pdfContentTokens, readContent) {
  const key = pdf.PDFName.of, ctx = doc.context;
  let changed = false;
  async function corrected(streams) {
    let size = 0;
    const parts = [];
    for (const stream of streams) {
      signal?.throwIfAborted();
      if (!(stream instanceof pdf.PDFRawStream) || stream.dict.has(key('F')) || size >= streamLimit) return null;
      const data = await readContent(stream, pdf, streamLimit - size);
      if (!data) return null;
      parts.push(data); size += data.length + 1;
    }
    if (parts.length === 1) return separatePrintRules(parts[0], pdfContentTokens);
    const joined = new Uint8Array(size);
    let at = 0;
    for (const part of parts) { joined.set(part, at); at += part.length; joined[at++] = 10; }
    return separatePrintRules(joined, pdfContentTokens);
  }
  for (const page of doc.getPages()) {
    signal?.throwIfAborted();
    try {
      const content = page.node.Contents();
      if (!content) continue;
      const streams = content instanceof pdf.PDFArray ? content.asArray().map(ref => ctx.lookup(ref)) : [content];
      const fixed = await corrected(streams);
      if (fixed) { page.node.set(key('Contents'), ctx.register(ctx.flateStream(fixed))); changed = true; }
    } catch { signal?.throwIfAborted(); }
  }
  for (const [ref, stream] of ctx.enumerateIndirectObjects()) {
    signal?.throwIfAborted();
    if (!(stream instanceof pdf.PDFRawStream) || stream.dict.get(key('Subtype')) !== key('Form')) continue;
    try {
      const fixed = await corrected([stream]);
      if (!fixed) continue;
      const updated = ctx.flateStream(fixed);
      for (const [name, value] of stream.dict.entries())
        if (!['/Length','/Filter','/DecodeParms','/DL'].includes(String(name))) updated.dict.set(name, value);
      ctx.assign(ref, updated); changed = true;
    } catch { signal?.throwIfAborted(); }
  }
  return changed;
}
