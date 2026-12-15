export function startOpeningDrawing({ raw, scale, count, splitter, renderer, wasm, cdn }) {
  if (!raw || !(scale > 0) || !Number.isInteger(count) || count < 2 || count > 6 || raw.images.length > 2_000_000) return null;
  const width = Math.round(Math.fround(raw.w) * scale), height = Math.round(Math.fround(raw.h) * scale);
  if (width < 1 || height < count || width * height > 10_000_000 || Math.max(width, height) > 12000) return null;
  const workers = new Set();
  let stopped = false, release;
  const aborted = new Promise(resolve => { release = resolve; });
  function cancel() {
    if (stopped) return;
    stopped = true;
    release(null);
    for (const w of workers) {
      w.terminate();
      w.fail?.(new Error('Opening cancelled'));
    }
    workers.clear();
  }
  function launch(source) {
    if (stopped) throw Error('Opening cancelled');
    const url = URL.createObjectURL(new Blob([source], { type: 'text/javascript' }));
    let worker;
    try { worker = new Worker(url, { type: 'module' }); }
    finally { URL.revokeObjectURL(url); }
    workers.add(worker);
    return (message, transfer = []) => new Promise((resolve, reject) => {
      if (stopped) throw Error('Opening cancelled');
      worker.fail = reject;
      worker.onerror = worker.onmessageerror = () => reject(new Error('Drawing worker unavailable'));
      worker.onmessage = ({ data }) => {
        worker.fail = null;
        if (stopped || !data || data.error) {
          data?.image?.close();
          reject(new Error('Drawing unavailable'));
        } else resolve(data);
      };
      worker.postMessage(message, transfer);
    });
  }
  async function paint() {
    const canvas = document.createElement('canvas');
    canvas.width = width; canvas.height = height;
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) return null;
    const divide = launch(splitter);
    const senders = Array.from({ length: count }, () => launch(renderer));
    const binary = Promise.resolve().then(wasm);
    const parts = divide({ raw, height, count }, [raw.stream.buffer, raw.images.buffer]);
    const jobs = senders.map(async (send, i) => {
      const ready = binary.then(b => {
        const copy = b.slice(0);
        return send({ type: 'init', cdn, wasm: copy }, [copy]);
      });
      const [files] = await Promise.all([parts, ready]);
      const { pdf: bytes, bottom } = files[i];
      await send({ type: 'open', bytes }, [bytes]);
      const from = Math.floor(i * height / count), to = Math.floor((i + 1) * height / count);
      const { image } = await send({ type: 'paint', index: 0, width, height, fullWidth: width, fullHeight: height,
        x: 0, y: 0, rotation: 0, readingAhead: true, band: { from, to, bottom: Math.max(to, bottom) },
        copyRaster: { width, height, rows: Math.floor(8000000 / width) } });
      try {
        if (!image || image.width !== width || image.height !== to - from) throw Error('Incomplete drawing');
        ctx.drawImage(image, 0, from);
      } finally { image?.close(); }
    });
    await Promise.all(jobs);
    return stopped || ctx.isContextLost?.() ? null : canvas;
  }
  const timer = setTimeout(cancel, 6500);
  const result = Promise.race([paint(), aborted]).catch(() => null).finally(() => { clearTimeout(timer); cancel(); });
  return { cancel, result, scale, number: raw.number };
}
