// Only accept self-contained, single-stream drawings with a classic xref table.
export function readDrawingPage(bytes, index, ref, probe = false) {
  const opening = index === 0 && probe === 'opening';
  if ((!opening && (!Number.isSafeInteger(ref?.num) || ref.gen !== 0)) || !Number.isSafeInteger(index) || index < 0 ||
      !bytes || bytes.length < 1_000_000 || bytes.length > 512 * 1024 * 1024) return null;
  const decode = new TextDecoder("ascii");
  const read = (start, length) => decode.decode(bytes.subarray(start, start + length));
  const end = /trailer\n<< \/Size (\d+) \/Root 1 0 R >>\nstartxref\n(\d+)\n%%EOF\s*$/.exec(read(bytes.length - 256, 256));
  if (!end || +end[1] > 200_000) return null;
  const xref = +end[2], table = "xref\n0 " + end[1] + "\n";
  if (read(xref, table.length) !== table || read(xref + table.length + 20 * +end[1], 7) !== "trailer") return null;
  const offset = number => {
    if (number <= 0 || number >= +end[1]) return 0;
    const entry = read(xref + table.length + 20 * number, 20);
    return /^\d{10} 00000 n \n$/.test(entry) ? +entry.slice(0, 10) : 0;
  };
  const parent = offset(2);
  if (parent <= 0 || parent >= xref || xref - parent > 65536) return null;
  const tree = read(parent, xref - parent);
  const kids = /^2 0 obj\n<< \/Type \/Pages \/Count \d+ \/Kids \[([\d R]+)\] >>\nendobj\n1 0 obj\n<< \/Type \/Catalog \/Pages 2 0 R >>\nendobj\n$/.exec(tree);
  if (!kids) return null;
  const number = +kids[1].split(" 0 R ")[index]?.split(" ")[0];
  if (opening) ref = { num: number, gen: 0 };
  if (ref.num !== number) return null;
  const at = offset(ref.num);
  if (!at || at >= xref || !read(at, 80).startsWith(ref.num + " 0 obj\n<< /Type /Page /Parent 2 0 R /MediaBox [0 0 ")) return null;
  const page = read(at, Math.min(131072, xref - at));
  const fields = /^\d+ 0 obj\n<< \/Type \/Page \/Parent 2 0 R \/MediaBox \[0 0 (\d{1,5}(?:\.\d{1,12})?) (\d{1,5}(?:\.\d{1,12})?)\] \/Resources << \/XObject << ((?:\/I\d+ \d+ 0 R )*)>> >> \/Contents (\d+) 0 R >>\nendobj\n/.exec(page);
  if (!fields) return null;
  const [, w, h, images, id] = fields, content = offset(+id);
  if (!(w > 0 && h > 0 && w <= 14400 && h <= 14400 && +id + 1 === ref.num && content > 0)) return null;
  const head = /^(\d+) 0 obj\n<< +\/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/.exec(read(content, 128));
  if (!head || head[1] !== id || +head[2] < 1_000_000 || +head[2] > 16_000_000) return null;
  const start = content + head[0].length, stop = start + +head[2];
  if (stop >= at || at - stop > 32 || !/^\s*endstream\nendobj\n$/.test(read(stop, at - stop))) return null;
  if (probe === true) return true;
  let first = +id;
  for (const m of images.matchAll(/\/I(\d+) (\d+) 0 R/g)) {
    if (m[1] !== m[2] || +m[1] < 3 || +m[1] >= +id) return null;
    first = Math.min(first, +m[1]);
  }
  if (first < +id && read(offset(first), 220).includes("/SMask " + (first - 1) + " 0 R")) first--;
  if (first < 3 || +id - first > 1024) return null;
  if (opening && (first !== 3 || +head[2] < 2_000_000 || +head[2] > 9_000_000)) return null;
  const imageStart = offset(first), tiles = {};
  if (!(imageStart > 0 && content >= imageStart && content - imageStart <= 8_000_000)) return null;
  for (let i = first; i < +id; i++) {
    const pos = offset(i), next = offset(i + 1);
    const obj = /^(\d+) 0 obj\n<< \/Type \/XObject \/Subtype \/Image \/Width (\d+) \/Height (\d+) \/BitsPerComponent (\d+) \/ColorSpace \/Device(Gray|RGB) (?:\/SMask (\d+) 0 R )?\/Filter \/FlateDecode \/Length (\d+) >>\nstream\n/.exec(read(pos, 300));
    if (!obj || +obj[1] !== i || obj[6] && (+obj[6] !== i - 1 || i === first)) return null;
    const finish = pos + obj[0].length + +obj[7];
    if (pos < imageStart || next > content || next < finish || next - finish > 32 || !/^\s*endstream\nendobj\n$/.test(read(finish, next - finish))) return null;
    tiles[i] = {
      w: +obj[2], h: +obj[3], bpp: +obj[4], channels: obj[5] === "RGB" ? 3 : 1,
      mask: +obj[6] || 0, start: pos + obj[0].length - imageStart, end: finish - imageStart,
    };
  }
  for (const m of images.matchAll(/\/I(\d+) /g)) {
    if (!tiles[m[1]]) return null;
    tiles[m[1]].visible = true;
  }
  return {
    ...(opening && { number, page: fields[0], offsets: Array.from({length: +id - first}, (_, i) => offset(first + i) - imageStart) }),
    w: +w,
    h: +h,
    tiles,
    images: bytes.slice(imageStart, content),
    stream: bytes.slice(start, stop)
  };
}

export function createDrawingThumbnailPainter(workerSource) {
  const unavailable = new WeakMap();
  const cancelled = () => Object.assign(new Error('Drawing cancelled'), { name: 'RenderingCancelledException' });

  async function paint(bytes, page, canvas, width, height, hook) {
    if (!bytes || bytes.length < 1_000_000 || !page || page.rotate || page.userUnit !== 1 ||
        !Number.isSafeInteger(width) || !Number.isSafeInteger(height) ||
        width < 1 || height < 1 || Math.max(width, height) > 1024 ||
        typeof Worker !== 'function' || typeof OffscreenCanvas !== 'function' ||
        typeof DecompressionStream !== 'function') return false;
    const index = page.pageNumber - 1;
    if (unavailable.get(bytes)?.has(index)) return false;
    let worker, timer, rejectTask;
    const task = { cancel() { rejectTask?.(cancelled()); } };
    try {
      const raw = readDrawingPage(bytes, index, page.ref);
      if (!raw || page.view[0] !== 0 || page.view[1] !== 0 ||
          Math.abs(page.view[2] - raw.w) > .001 || Math.abs(page.view[3] - raw.h) > .001) return false;
      const url = URL.createObjectURL(new Blob([workerSource], { type: 'text/javascript' }));
      try { worker = new Worker(url, { type: 'module' }); }
      finally { URL.revokeObjectURL(url); }
      const ready = new Promise((resolve, reject) => {
        rejectTask = reject;
        worker.onmessage = event => resolve(event.data);
        worker.onerror = () => resolve(null);
        timer = setTimeout(resolve, 5000, null);
        worker.postMessage({ raw, width, height }, [raw.images.buffer, raw.stream.buffer]);
      });
      hook?.(task);
      const result = await ready;
      if (!result) {
        if (!unavailable.has(bytes)) unavailable.set(bytes, new Set());
        unavailable.get(bytes).add(index);
        return false;
      }
      try {
        canvas.width = width; canvas.height = height;
        canvas.getContext('2d').drawImage(result, 0, 0);
        return true;
      } finally { result.close(); }
    } catch (error) {
      if (error.name === 'RenderingCancelledException') throw error;
      return false;
    } finally {
      if (worker) {
        worker.terminate();
        clearTimeout(timer);
        hook?.(null, task);
      }
    }
  }
  return paint;
}
