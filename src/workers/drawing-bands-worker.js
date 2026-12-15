async function inflateDrawing(data) {
  const reader = new Blob([data]).stream().pipeThrough(new DecompressionStream('deflate')).getReader();
  const chunks = [];
  let length = 0;
  for (;;) {
    const { value, done } = await reader.read();
    if (done) break;
    length += value.length;
    if (length > 36_000_000) { await reader.cancel(); return null; }
    chunks.push(value);
  }
  const bytes = new Uint8Array(length);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.length; }
  return bytes;
}

function bandDocument(raw, matrix, block) {
  const encode = new TextEncoder();
  const root = '%PDF-1.7\n1 0 obj\n<< /Type /Catalog /Pages 2 0 R >>\nendobj\n';
  const prefix = root + '2 0 obj\n<< /Type /Pages /Count 1 /Kids [' + raw.number + ' 0 R] >>\nendobj\n';
  const length = matrix.length + block.length + 2;
  const content = (raw.number - 1) + ' 0 obj\n<< /Length ' + length + ' >>\nstream\n';
  const end = 'Q\nendstream\nendobj\n';
  const at = prefix.length + raw.images.length;
  const pageAt = at + content.length + matrix.length + block.length + end.length;
  const offsets = [9, root.length, ...raw.offsets.map(n => n + prefix.length), at, pageAt];
  const size = offsets.length + 1;
  const tail = end + raw.page + 'xref\n0 ' + size + '\n0000000000 65535 f \n' +
    offsets.map(n => String(n).padStart(10, '0') + ' 00000 n \n').join('') +
    'trailer\n<< /Size ' + size + ' /Root 1 0 R >>\nstartxref\n' + (pageAt + raw.page.length) + '\n%%EOF\n';
  const output = new Uint8Array(pageAt - end.length + tail.length);
  let pos = 0;
  for (const data of [encode.encode(prefix), raw.images, encode.encode(content), matrix, block, encode.encode(tail)]) {
    output.set(data, pos);
    pos += data.length;
  }
  return output.buffer;
}

// Preserve the original transformation and order. A group touching two bands is rendered in both.
function divideDrawing(bytes, raw, height, count) {
  const decoder = new TextDecoder('ascii');
  const text = (start, end) => decoder.decode(bytes.subarray(start, end));
  const first = bytes.indexOf(10) + 1;
  if (!first || first > 128) return null;
  const matrix = /^q (\d{1,5}\.\d{1,12}) 0 0 -(\d{1,5}\.\d{1,12}) (\d{1,5}\.\d{1,12}) (\d{1,5}\.\d{1,12}) cm\n$/.exec(text(0, first));
  if (!matrix) return null;
  const sy = +matrix[2] * height / raw.h, ty = height - +matrix[4] * height / raw.h;
  if (!(sy > 0 && sy <= 4 && +matrix[1] === +matrix[2] && Math.abs(ty) <= height)) return null;
  const limit = Math.ceil(bytes.length * 1.9 / count);
  const blocks = Array.from({ length: count }, () => ({ data: new Uint8Array(limit), used: 0, bottom: 0 }));
  const styles = new Map();
  const header = /^(?:([01]) J\r\n[01] j\r\n10 M\r\n([012](?:\.\d{1,6})?) w\r\n\[\] 0 d\r\n)?(?:[01](?:\.\d{1,8})? ){3}rg (?:[01](?:\.\d{1,8})? ){3}RG\r\n$/;
  let pos = first, strokes = 0, groups = 0;
  function integer() {
    const neg = bytes[pos] === 45;
    if (neg) pos++;
    const start = pos;
    let value = 0;
    while (bytes[pos] >= 48 && bytes[pos] <= 57) {
      value = value * 10 + bytes[pos++] - 48;
      if (value > 100000) throw Error('coordinate');
    }
    if (pos === start || bytes[pos++] !== 32) throw Error('number');
    return neg ? -value : value;
  }
  while (pos < bytes.length - 2) {
    const start = pos;
    if (++groups > 150000 || bytes[pos++] !== 113) return null;
    let from = 0, to = count - 1, bottom = height;
    if (bytes[pos] === 32) {
      let e = bytes.indexOf(10, pos);
      if (e < 0 || e - start > 128) return null;
      const clip = /^q \d+ \d+ \d+ \d+ re W n$/.test(text(start, e));
      if (clip) { pos = e + 1; e = bytes.indexOf(10, pos); }
      if (e < 0 || e - pos > 128) return null;
      const image = /^q \d+ 0 0 -\d+ \d+ \d+ cm \/I(\d+) Do Q$/.exec(text(clip ? pos : start, e));
      if (!image || !raw.tiles[image[1]]?.visible) return null;
      pos = e + 1;
      if (clip && (bytes[pos++] !== 81 || bytes[pos++] !== 10)) return null;
    } else {
      if (bytes[pos++] !== 10) return null;
      const end = bytes.indexOf(81, pos);
      if (end < pos || bytes[end + 1] !== 10) return null;
      if (bytes[pos] === 110) {
        const e = bytes.indexOf(10, pos);
        if (e < pos || e - pos > 128 || !/^n \d+ \d+ m \d+ \d+ l \d+ \d+ l \d+ \d+ l h \r\nW\* n\r\n$/.test(text(pos, e + 7))) return null;
        pos = e + 7;
      }
      const g = bytes.indexOf(71, pos);
      if (g < pos || g - pos > 180 || g + 3 >= end) return null;
      const key = text(pos, g + 3);
      let style = styles.get(key);
      if (!style) {
        style = header.exec(key);
        if (!style || styles.size >= 1024) return null;
        styles.set(key, style);
      }
      pos = g + 3;
      if (bytes[pos] === 110) {
        if (!/^n [\d \r\nmlhSf*-]+(?:S|f\*)\r?\n$/.test(text(pos, end))) return null;
      } else {
        if (!style[2]) return null;
        let lo = Infinity, hi = -Infinity;
        while (pos < end) {
          integer();
          const y = integer();
          lo = Math.min(lo, y); hi = Math.max(hi, y);
          if (bytes[pos++] !== 109 || bytes[pos++] !== 32) return null;
          do {
            integer();
            const v = integer();
            lo = Math.min(lo, v); hi = Math.max(hi, v);
            if (bytes[pos++] !== 108 || bytes[pos++] !== 32) return null;
          } while (bytes[pos] !== 83);
          pos++;
          if (bytes[pos++] !== 10) return null;
          strokes++;
        }
        if (pos !== end) return null;
        const pad = 3 + sy * +style[2] * (key.includes('0 j') ? 10 : 1);
        from = Math.max(0, Math.floor((lo * sy + ty - pad) * count / height));
        to = Math.min(count - 1, Math.floor((hi * sy + ty + pad) * count / height));
        bottom = Math.ceil(hi * sy + ty + pad);
      }
      pos = end + 2;
    }
    for (let i = from; i <= to; i++) {
      const block = blocks[i];
      if (block.used + pos - start > limit) return null;
      block.data.set(bytes.subarray(start, pos), block.used);
      block.used += pos - start;
      block.bottom = Math.max(block.bottom, bottom);
    }
  }
  if (strokes < 100000 || text(pos, bytes.length) !== 'Q\n') return null;
  return blocks.map(b => ({
    pdf: bandDocument(raw, bytes.subarray(0, first), b.data.subarray(0, b.used)),
    bottom: Math.min(height, b.bottom),
  }));
}

self.onmessage = async ({ data: { raw, height, count } }) => {
  try {
    const bytes = await inflateDrawing(raw.stream);
    const parts = bytes && divideDrawing(bytes, raw, height, count);
    postMessage(parts, parts ? parts.map(part => part.pdf) : []);
  } catch { postMessage(null); }
};
