export function startOpeningThumbnails(sidebar, pdf, select, firstRaster, paintDrawing) {
  const list = document.createElement('div');
  list.className = 'openingThumbs';
  const records = new Map(), waiting = new Set(), running = new Set();
  let count = 0, detached = false, stopped = false, deliver = null;
  sidebar.append(list);

  function pump() {
    while (!stopped && running.size < 3 && waiting.size) {
      const record = waiting.values().next().value;
      waiting.delete(record);
      running.add(record);
      paint(record).finally(() => { running.delete(record); pump(); });
    }
  }
  async function paint(record) {
    try {
      const { page, size } = record;
      const viewport = page.getViewport({ scale: 160 / Math.max(size.width, size.height) });
      const canvas = document.createElement('canvas');
      canvas.width = Math.max(1, Math.ceil(viewport.width));
      canvas.height = Math.max(1, Math.ceil(viewport.height));
      const bitmap = record.index === 0 && firstRaster ? await firstRaster : null;
      if (stopped || !record.near) return;
      const context = canvas.getContext('2d');
      record.drawing = null;
      if (bitmap) {
        context.imageSmoothingQuality = 'high';
        context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
      }
      else if (paintDrawing && await paintDrawing(page, canvas, task => { record.task = task; })) {
        record.drawing = canvas;
      } else {
        if (stopped || !record.near) return;
        record.task = page.render({ canvasContext: context, viewport });
        await record.task.promise;
      }
      if (stopped || !record.near) return;
      const blob = await new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
      if (!blob || stopped || !record.near) return;
      record.blob = blob;
      if (detached) deliver?.(record);
      else record.paper.replaceChildren(canvas);
    } catch (error) {
      if (error?.name === 'RenderingCancelledException' && record.near && !stopped) waiting.add(record);
    } finally { record.task = null; }
  }
  async function measure(record) {
    try {
      if (!record.page) {
        const page = await pdf.getPage(record.index + 1);
        if (stopped) return;
        record.page = page;
        record.size = page.getViewport({ scale: 1 });
      }
      if (stopped || !record.near) return;
      const { width, height } = record.size;
      record.paper.style.aspectRatio = width + ' / ' + height;
      record.paper.dataset.sized = '';
      if (detached) deliver?.(record);
      if (!record.blob && !running.has(record)) { waiting.add(record); pump(); }
    } catch {}
  }
  function activate(record) {
    if (record.near) return;
    record.near = true;
    measure(record);
  }
  const observer = new IntersectionObserver(entries => {
    for (const entry of entries) {
      const record = records.get(Number(entry.target.dataset.index));
      if (detached) return;
      if (entry.isIntersecting) {
        activate(record);
        if (record.index === count - 1) append();
      } else {
        record.near = false;
        waiting.delete(record);
        record.task?.cancel();
        record.blob = null;
        record.drawing = null;
        record.paper.replaceChildren();
      }
    }
  }, { root: sidebar, rootMargin: '100px 0px' });
  function append() {
    const end = Math.min(pdf.numPages, count + 24);
    const fragment = document.createDocumentFragment();
    while (count < end) {
      const index = count++, tile = document.createElement('button');
      tile.type = 'button'; tile.className = 'openingThumb'; tile.dataset.index = index;
      tile.onclick = () => select(index + 1);
      const paper = document.createElement('span'); paper.className = 'openingPaper';
      const num = document.createElement('span'); num.className = 'num'; num.textContent = index + 1;
      tile.append(paper, num); fragment.append(tile);
      records.set(index, { index, paper, near: false });
      observer.observe(tile);
    }
    list.append(fragment);
  }
  append();
  const columns = Math.max(1, Math.floor(sidebar.clientWidth / Math.max(1, list.firstElementChild?.offsetWidth || 168)));
  const initial = Math.min(count, 16, columns * Math.max(2, Math.ceil(sidebar.clientHeight / 105)));
  for (let i = 0; i < initial; i++) activate(records.get(i));
  return {
    finish(receive) {
      observer.disconnect();
      list.remove();
      detached = true; deliver = receive;
      if (receive) {
        for (const record of records.values()) if (record.near && record.size) receive(record);
      } else {
        stopped = true; waiting.clear();
        for (const record of running) record.task?.cancel();
      }
    },
  };
}

export function startOpeningReader(viewer, pdf, firstRaster, translate, pageFitRect, blitPagePreview) {
  const root = document.createElement('section');
  root.className = 'firstRead';
  root.tabIndex = 0;
  root.setAttribute('aria-label', translate('페이지 미리보기'));
  const stage = document.createElement('div');
  stage.className = 'firstReadPage';
  const bar = document.createElement('div');
  bar.className = 'firstReadBar';
  const button = (label, symbol, by) => {
    const el = document.createElement('button');
    el.type = 'button';
    el.setAttribute('aria-label', translate(label));
    el.textContent = symbol;
    el.onclick = () => show(number + by);
    return el;
  };
  const prev = button('이전 페이지', '‹', -1), next = button('다음 페이지', '›', 1);
  const input = document.createElement('input');
  input.type = 'number'; input.min = '1'; input.max = String(pdf.numPages);
  input.setAttribute('aria-label', translate('페이지 번호'));
  input.onchange = () => show(input.valueAsNumber);
  input.onkeydown = e => {
    if (e.key === 'Enter') { e.preventDefault(); show(input.valueAsNumber); root.focus(); }
    e.stopPropagation();
  };
  const status = document.createElement('span');
  status.textContent = translate('편집 준비 중');
  bar.append(prev, input, document.createTextNode(' / ' + pdf.numPages), next, status);
  root.append(stage, bar);

  let number = 0, revision = 0, task = null, closed = false, lastWheel = -Infinity;
  async function show(requested) {
    const pageNumber = Math.min(pdf.numPages, Math.max(1, Math.trunc(requested) || number || 1));
    input.value = String(pageNumber);
    if (closed || number === pageNumber) return;
    number = pageNumber;
    prev.disabled = number === 1; next.disabled = number === pdf.numPages;
    const token = ++revision;
    task?.cancel();
    try {
      const page = await pdf.getPage(number);
      if (closed || token !== revision) return;
      const natural = page.getViewport({scale: 1});
      const canvas = document.createElement('canvas');
      const useFirst = pageNumber === 1 && firstRaster && !pdf.isPureXfa && !await pdf.getFieldObjects().catch(() => true);
      const bitmap = useFirst ? await firstRaster : null;
      if (closed || token !== revision) return;
      const frame = pageFitRect(viewer);
      const fit = Math.max(.1, Math.min((frame.width - 24) / natural.width, (frame.height - 52) / natural.height));
      if (bitmap) {
        blitPagePreview(bitmap, canvas, natural.width * fit, natural.height * fit, 2 * (devicePixelRatio || 1), 0);
      } else {
        const scale = Math.min(fit * Math.min(2, devicePixelRatio || 1),
          4096 / Math.max(natural.width, natural.height), Math.sqrt(4000000 / (natural.width * natural.height)));
        const viewport = page.getViewport({scale});
        canvas.width = Math.max(1, Math.ceil(viewport.width)); canvas.height = Math.max(1, Math.ceil(viewport.height));
        task = page.render({canvasContext: canvas.getContext('2d'), viewport});
        await task.promise;
      }
      if (closed || token !== revision) return;
      stage.replaceChildren(canvas);
      root.dataset.painted = String(pageNumber);
      if (!root.isConnected) viewer.append(root);
    } catch {
      if (!closed && token === revision && stage.firstChild) {
        number = Number(root.dataset.painted);
        input.value = String(number); prev.disabled = number === 1; next.disabled = number === pdf.numPages;
      }
    }
  }
  root.addEventListener('wheel', e => {
    if (e.ctrlKey || !e.deltaY) return;
    e.preventDefault(); e.stopPropagation();
    if (performance.now() - lastWheel > 180) { lastWheel = performance.now(); show(number + Math.sign(e.deltaY)); }
  }, {passive: false});
  function onKey(e) {
    if (!root.isConnected || e.target === input ||
        !(root.contains(e.target) || e.target === document.body || e.target === viewer)) return;
    const direction = {PageDown:1, ArrowDown:1, ArrowRight:1, PageUp:-1, ArrowUp:-1, ArrowLeft:-1}[e.key];
    if (direction && !e.ctrlKey && !e.altKey && !e.metaKey) {
      e.preventDefault(); e.stopPropagation(); show(number + direction);
    }
  }
  document.addEventListener('keydown', onKey, true);
  show(1);
  return {
    show,
    finish() {
      closed = true; document.removeEventListener('keydown', onKey, true); task?.cancel(); root.remove();
      return { number, canvas: Number(root.dataset.painted) === number ? stage.firstElementChild : null };
    },
  };
}
