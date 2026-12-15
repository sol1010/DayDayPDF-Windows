export function readingWorkerLimit(cores, memory, bytes = 0, pageCount = 1) {
  if (!(cores >= 6 && memory >= 8)) return 1;
  const mib = bytes / (1024 * 1024);
  if (mib > 64 || mib > 3 * pageCount) return 2;
  return 4;
}

export function createReadingLookahead({ painters, createCanvas, setTimer = setTimeout, clearTimer = clearTimeout }) {
  const slots = new Map();

  function remove(entry) {
    if (slots.get(entry.key) !== entry) return;
    slots.delete(entry.key);
    clearTimer(entry.timer);
    entry.task?.cancel();
    entry.canvas.width = entry.canvas.height = 0;
  }

  function clear(src) {
    for (const entry of slots.values()) if (src == null || entry.src === src) remove(entry);
  }

  function trim(keep) {
    for (const entry of slots.values()) if (!keep(entry.page)) remove(entry);
  }

  function start(page, key, scale, current, limit = painters.length, opening = null) {
    if (slots.has(key)) return true;
    if (slots.size >= limit) return false;
    const painter = painters.slice(-limit).find(p => ![...slots.values()].some(slot => slot.painter === p));
    if (!painter || !current()) return false;
    const canvas = createCanvas();
    const entry = { key, page, src: page.src, canvas, painter };
    slots.set(key, entry);
    const valid = () => slots.get(key) === entry && current();
    const track = task => { entry.task = task; if (task && !valid()) task.cancel(); };
    entry.ready = painter.paintPage(page, canvas, 1, 1, track, { copyScale: scale, copyOnly: valid, readingAhead: true, opening })
      .then(painted => {
        if (!painted || !valid()) { remove(entry); return false; }
        entry.timer = setTimer(() => remove(entry), 20000);
        return true;
      }, () => { remove(entry); return false; });
    return true;
  }

  async function copy(key, target, hook, consume = () => true) {
    const entry = slots.get(key);
    if (!entry) return false;
    entry.task?.resume?.();
    let cancel, stopped = false;
    const cancelled = new Promise(resolve => { cancel = resolve; });
    const task = { cancel() { stopped = true; cancel(false); } };
    hook?.(task);
    try {
      const ok = await Promise.race([entry.ready, cancelled]);
      if (stopped) throw Object.assign(new Error('Reading cancelled'), { name: 'RenderingCancelledException' });
      if (!ok || slots.get(key) !== entry || entry.canvas.getContext('2d').isContextLost?.()) return false;
      target.width = entry.canvas.width; target.height = entry.canvas.height;
      target.getContext('2d').drawImage(entry.canvas, 0, 0);
      if (consume()) remove(entry);
      return true;
    } finally { hook?.(null, task); }
  }

  return Object.freeze({ start, clear, trim, copy, has: key => slots.has(key) });
}
