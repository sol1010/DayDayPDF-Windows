async function paintDrawing(src, width, height) {
  async function inflate(data, max) {
    const reader = new Response(data).body.pipeThrough(new DecompressionStream("deflate")).getReader();
    const chunks = [];
    let length = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      length += value.length;
      if (length > max) {
        await reader.cancel();
        throw Error("large");
      }
      chunks.push(value);
    }
    if (chunks.length === 1) return chunks[0];
    const out = new Uint8Array(length);
    let i = 0;
    for (const chunk of chunks) {
      out.set(chunk, i);
      i += chunk.length;
    }
    return out;
  }
  const tiles = Object.values(src.tiles);
  let pixels = 0;
  for (const a of tiles) {
    pixels += a.w * a.h;
    if (pixels > 3_000_000 || !a.h || !a.w || a.h > 4096 || a.w > 4096 || !(a.bpp === 8 || a.bpp === 1 && a.channels === 1)) return null;
  }
  const [b] = await Promise.all([inflate(src.stream, 48_000_000), ...tiles.map(async (a) => {
    const length = Math.ceil(a.w * a.bpp * a.channels / 8) * a.h;
    a.data = await inflate(src.images.subarray(a.start, a.end), length);
    if (a.data.length !== length) throw Error("size");
  })]);
  const total = b.length, decoder = new TextDecoder("ascii"), line = (s, e) => decoder.decode(b.subarray(s, e));
  const first = b.indexOf(10) + 1;
  if (first < 1 || first > 128) return null;
  const matrix = /^q (\d{1,5}\.\d{1,12}) 0 0 -(\d{1,5}\.\d{1,12}) (\d{1,5}\.\d{1,12}) (\d{1,5}\.\d{1,12}) cm\n$/.exec(line(0, first));
  if (!matrix) return null;
  const sx = +matrix[1] * width / src.w, sy = +matrix[2] * height / src.h, tx = +matrix[3] * width / src.w, ty = height - matrix[4] * height / src.h;
  const scale = Math.min(sx, sy);
  if (!(scale > 0 && Math.max(sx, sy) / scale < 1.02 && width * height <= 10_000_000)) return null;
  if (new Uint8Array(Uint32Array.of(1).buffer)[0] !== 1) return null;
  const pixels32 = new Uint32Array(width * height).fill(0xffffffff);
  let left = 0, top = 0, right = width, bottom = height, ink = 0, r = 0.5, budget = 60_000_000;
  function unclip() {
    left = 0;
    top = 0;
    right = width;
    bottom = height;
  }
  function clipBox(x, y, w, h) {
    left = Math.max(0, Math.round(tx + sx * x));
    right = Math.min(width, Math.round(tx + sx * (x + w)));
    top = Math.max(0, Math.round(ty + sy * y));
    bottom = Math.min(height, Math.round(ty + sy * (y + h)));
  }

  function blend(i, c, a) {
    if (a >= 255) {
      pixels32[i] = c;
      return;
    }
    if (a <= 0) return;
    const d = pixels32[i], k = 256 - a;
    const rb = ((c & 0xff00ff) * a + (d & 0xff00ff) * k) >>> 8;
    const green = ((c & 0xff00) * a + (d & 0xff00) * k) >>> 8;
    pixels32[i] = 0xff000000 | (rb & 0xff00ff) | (green & 0xff00);
  }

  function draw(x, y, u, v) {
    x = x * sx + tx - 0.5;
    y = y * sy + ty - 0.5;
    u = u * sx + tx - 0.5;
    v = v * sy + ty - 0.5;
    const dx = u - x, dy = v - y, d = dx * dx + dy * dy, s = d ? 1 / d : 0, p = r + 0.5;
    const y0 = Math.max(top, Math.ceil(Math.min(y, v) - p)), y1 = Math.min(bottom - 1, Math.floor(Math.max(y, v) + p));
    const start = Math.max(left, Math.ceil(Math.min(x, u) - p)), stop = Math.min(right - 1, Math.floor(Math.max(x, u) + p));
    const slope = Math.abs(dy) > 2 ? dx / dy : 0, span = p * (1 + Math.abs(slope));
    const columns = Math.max(1, stop - start + 1);
    budget -= Math.max(1, y1 - y0 + 1) * (slope ? Math.min(2 * span + 2, columns) : columns);
    if (budget < 0) throw Error("drawing limit");
    for (let j = y0; j <= y1; j++) {
      const a = j - y, z = x + a * slope;
      const lo = slope ? Math.max(start, Math.ceil(z - span)) : start, hi = slope ? Math.min(stop, Math.floor(z + span)) : stop;
      for (let i = lo; i <= hi; i++) {
        const delta = i - x, k = Math.min(1, Math.max(0, (delta * dx + a * dy) * s));
        const h = delta - dx * k, l = a - dy * k;
        const alpha = p - Math.sqrt(h * h + l * l);
        if (alpha > 0) blend(j * width + i, ink, alpha * 255 + 0.5 | 0);
      }
    }
  }

  function buttLine(x, y, u, v) {
    if (y !== v) throw Error("unsupported cap");
    const a = Math.min(x, u) * sx + tx, b = Math.max(x, u) * sx + tx;
    const center = y * sy + ty;
    const from = Math.max(left, Math.floor(a)), to = Math.min(right, Math.ceil(b));
    for (let j = Math.max(top, Math.floor(center - r)); j < Math.min(bottom, center + r); j++) {
      budget -= Math.max(0, to - from);
      if (budget < 0) throw Error("drawing limit");
      const vertical = Math.min(j + 1, center + r) - Math.max(j, center - r);
      for (let i = from; i < to; i++)
        blend(j * width + i, ink, Math.round(255 * vertical * (Math.min(i + 1, b) - Math.max(i, a))));
    }
  }
  const edges = new Float64Array(16384), nodes = new Float64Array(4096);
  let size = 0;
  function edge(x, y, u, v) {
    if (y === v) return;
    if (size >= edges.length) throw Error("polygon");
    edges[size++] = x * sx + tx;
    edges[size++] = y * sy + ty;
    edges[size++] = u * sx + tx;
    edges[size++] = v * sy + ty;
  }
  function fill() {
    let lo = bottom, hi = top;
    for (let i = 1; i < size; i += 2) {
      lo = Math.min(lo, edges[i]);
      hi = Math.max(hi, edges[i]);
    }
    for (let y = Math.max(top, Math.ceil(lo - 0.5)); y < Math.min(bottom, hi - 0.5); y++) {
      budget -= size;
      if (budget < 0) throw Error("fill limit");
      const row = y + 0.5;
      let n = 0;
      for (let i = 0; i < size; i += 4) {
        const y1 = edges[i + 1], y2 = edges[i + 3];
        if ((y1 > row) === (y2 > row)) continue;
        const x = edges[i] + (row - y1) * (edges[i + 2] - edges[i]) / (y2 - y1);
        let k = n++;
        while (k && nodes[k - 1] > x) {
          budget--;
          nodes[k] = nodes[k - 1];
          k--;
        }
        nodes[k] = x;
      }
      if (n % 2) throw Error("open polygon");
      for (let i = 0; i + 1 < n; i += 2) {
        const a = Math.max(left, nodes[i]), end = Math.min(right, nodes[i + 1]);
        if (a < end) {
          budget -= end - a;
          const offset = y * width;
          if (Math.floor(a) === Math.floor(end)) {
            blend(offset + Math.floor(a), ink, Math.round((end - a) * 255));
          } else {
            if (a % 1) blend(offset + Math.floor(a), ink, Math.round((Math.ceil(a) - a) * 255));
            pixels32.fill(ink, offset + Math.ceil(a), offset + Math.floor(end));
            if (end % 1) blend(offset + Math.floor(end), ink, Math.round((end % 1) * 255));
          }
        }
      }
    }
    size = 0;
  }

  function image(t, x, y, w, h) {
    if (!t?.visible || !w || !h) throw Error("image");
    const m = src.tiles[t.mask], mask = m?.data;
    if (t.mask && (!m || m.channels !== 1 || m.w !== t.w || m.h !== t.h || m.bpp !== 8)) throw Error("mask");
    const a = x * sx + tx, c = (y - h) * sy + ty, sw = w * sx, sh = h * sy;
    const x0 = Math.max(left, Math.round(a)), y0 = Math.max(top, Math.round(c)), x1 = Math.min(right, Math.round(a + sw)), y1 = Math.min(bottom, Math.round(c + sh));
    budget -= Math.max(0, x1 - x0) * Math.max(0, y1 - y0);
    if (budget < 0) throw Error("image limit");
    for (let j = y0; j < y1; j++) {
      const iy = Math.min(t.h - 1, Math.max(0, Math.floor((j + 0.5 - c) / sh * t.h)));
      for (let k = x0; k < x1; k++) {
        const ix = Math.min(t.w - 1, Math.max(0, Math.floor((k + 0.5 - a) / sw * t.w)));
        const i = iy * t.w + ix;
        let color;
        if (t.channels === 3) color = t.data[i * 3] | t.data[i * 3 + 1] << 8 | t.data[i * 3 + 2] << 16;
        else color = (t.bpp === 8 ? t.data[i] : (t.data[iy * Math.ceil(t.w / 8) + (ix >> 3)] >> 7 - ix % 8 & 1) * 255) * 0x010101;
        blend(j * width + k, 0xff000000 | color, mask ? mask[i] : 255);
      }
    }
  }
  let pos = first, strokes = 0, groups = 0;
  function integer() {
    const negative = b[pos] === 45;
    if (negative) pos++;
    const start = pos;
    let num = 0;
    while (b[pos] >= 48 && b[pos] <= 57) {
      num = num * 10 + b[pos++] - 48;
      if (num > 100_000) throw Error("coord");
    }
    if (pos === start || b[pos++] !== 32) throw Error("integer");
    return negative ? -num : num;
  }

  function path(end, filled) {
    let x = 0, y = 0, firstX = 0, firstY = 0, painted = false, open = false;
    if (b[pos++] !== 110 || b[pos++] !== 32) throw Error("path start");
    while (pos < end) {
      const op = b[pos];
      if (op === 10 || op === 13 || op === 32) { pos++; continue; }
      if (op === 45 || op >= 48 && op <= 57) {
        const u = integer(), v = integer();
        if (b[pos] === 109) {
          if (open) throw Error("unfinished path");
          open = true;
          painted = false;
          firstX = u;
          firstY = v;
        } else if (b[pos] === 108 && open) {
          if (filled) edge(x, y, u, v);
          else draw(x, y, u, v);
        } else throw Error("path");
        x = u;
        y = v;
      } else if (op === 104 && open) {
        open = false;
        if (filled) edge(x, y, firstX, firstY);
        else draw(x, y, firstX, firstY);
        x = firstX;
        y = firstY;
      } else if (op === 83 && !filled) {
        open = false;
        painted = true;
      } else if (op === 102 && b[pos + 1] === 42 && filled && !open) {
        fill();
        pos++;
        painted = true;
      } else throw Error("path op");
      pos++;
    }
    if (!painted) throw Error("incomplete path");
  }
  const header = /^(?:([01]) J\r\n([01]) j\r\n10 M\r\n([012](?:\.\d{1,6})?) w\r\n\[\] 0 d\r\n)?([01](?:\.\d{1,8})?) ([01](?:\.\d{1,8})?) ([01](?:\.\d{1,8})?) rg \4 \5 \6 RG\r\n$/;
  let clip = false;
  const pens = new Map();
  while (pos < total - 2) {
    if (b[pos] !== 113 || ++groups > 150_000) return null;
    if (b[pos + 1] === 32) {
      const e = b.indexOf(10, pos);
      if (e < 0 || e - pos > 128) return null;
      const cmd = line(pos, e);
      pos = e + 1;
      let m = /^q (\d+) 0 0 -(\d+) (\d+) (\d+) cm \/I(\d+) Do Q$/.exec(cmd);
      if (m) {
        image(src.tiles[m[5]], +m[3], +m[4], +m[1], +m[2]);
        if (clip) {
          if (b[pos] !== 81 || b[pos + 1] !== 10) return null;
          pos += 2;
          clip = false;
          unclip();
        }
      } else {
        m = /^q (\d+) (\d+) (\d+) (\d+) re W n$/.exec(cmd);
        if (!m || clip) return null;
        clipBox(+m[1], +m[2], +m[3], +m[4]);
        clip = true;
      }
      continue;
    }
    if (clip || b[pos + 1] !== 10) return null;
    const end = b.indexOf(81, pos + 2);
    if (end < 0 || b[end + 1] !== 10) return null;
    pos += 2;
    const clipped = b[pos] === 110;
    if (clipped) {
      const e = b.indexOf(10, pos);
      if (e < 0 || e - pos > 128 || line(e + 1, e + 7) !== "W* n\r\n") return null;
      const box = /^n (\d+) (\d+) m (\d+) \2 l \3 (\d+) l \1 \4 l h \r$/.exec(line(pos, e));
      if (!box || +box[3] < +box[1] || +box[4] < +box[2]) return null;
      clipBox(+box[1], +box[2], box[3] - box[1], box[4] - box[2]);
      pos = e + 7;
    }
    const g = b.indexOf(71, pos);
    if (g < 0 || g - pos > 180 || g >= end) return null;
    const hd = line(pos, g + 3);
    let style = pens.get(hd);
    if (!style) {
      style = header.exec(hd);
      if (!style || style[1] !== style[2] || pens.size >= 1024 ||
          +style[4] > 1 || +style[5] > 1 || +style[6] > 1) return null;
      style.ink = 0xff000000 | Math.round(style[4] * 255) | Math.round(style[5] * 255) << 8 | Math.round(style[6] * 255) << 16;
      style.radius = style[3] ? Math.max(0.5, scale * style[3] / 2) : 0;
      pens.set(hd, style);
    }
    ink = style.ink;
    r = style.radius;
    pos = g + 3;
    if (b[pos] === 110) {
      if (style[1] === '0') return null;
      path(end, !style[3]);
    } else {
      if (!style[3]) return null;
      while (pos < end) {
        let x = integer(), y = integer();
        if (b[pos++] !== 109 || b[pos++] !== 32) return null;
        do {
          const u = integer(), v = integer();
          if (b[pos++] !== 108 || b[pos++] !== 32) return null;
          if (style[1] === '0') buttLine(x, y, u, v);
          else draw(x, y, u, v);
          x = u;
          y = v;
        } while (b[pos] !== 83);
        if (b[++pos] !== 10) return null;
        pos++;
        strokes++;
      }
    }
    if (pos !== end) return null;
    if (clipped) unclip();
    pos = end + 2;
  }
  if (clip || line(pos, total) !== "Q\n" || strokes < 50_000) return null;
  const canvas = new OffscreenCanvas(width, height), ctx = canvas.getContext("2d", { alpha: false });
  ctx.putImageData(new ImageData(new Uint8ClampedArray(pixels32.buffer), width, height), 0, 0);
  return canvas;
}

self.onmessage = async ({ data: { raw, width, height } }) => {
  try {
    if (!Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
        width < 1 || height < 1 || Math.max(width, height) > 1024) {
      postMessage(null);
      return;
    }
    const factor = Math.min(12, 1452 / Math.max(width, height));
    const canvas = await paintDrawing(raw, Math.round(width * factor), Math.round(height * factor));
    if (!canvas) { postMessage(null); return; }
    const small = new OffscreenCanvas(width, height);
    const ctx = small.getContext('2d', { alpha: false });
    ctx.imageSmoothingQuality = 'high';
    ctx.drawImage(canvas, 0, 0, width, height);
    canvas.width = canvas.height = 0;
    const bitmap = small.transferToImageBitmap();
    postMessage(bitmap, [bitmap]);
  } catch { postMessage(null); }
};
