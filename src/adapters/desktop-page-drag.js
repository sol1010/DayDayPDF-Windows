export function createDesktopPageDrag({ windowObject, host, tabId, capture, destination, notify }) {
  const prefix = 'anfyPDF:pages:';
  const format = 'application/x-anfypdf-pages';
  const valid = id => /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i.test(id || '');
  const transfers = new Set();
  let offer = null, sending = null, receiving = null, clearOffer;

  function connection(id) {
    const channel = new windowObject.BroadcastChannel('anfypdf-pages:' + id);
    let timer;
    const job = {
      id,
      send: data => channel.postMessage(data),
      expire(ms) {
        windowObject.clearTimeout(timer);
        timer = windowObject.setTimeout(() => {
          if (receiving === job) notify('페이지 복사 시간이 초과되었습니다.');
          job.close();
        }, ms);
      },
      close() {
        if (!transfers.delete(job)) return;
        windowObject.clearTimeout(timer);
        if (sending === job) release();
        if (receiving === job) receiving = null;
        channel.close();
      },
    };
    channel.onmessage = event => job.receive(event.data);
    transfers.add(job);
    return job;
  }

  function release() {
    const job = sending;
    sending = null;
    host.send({ type:'thumbnail-drag-end', apiVersion:4, id:job.id });
    return job;
  }
  function begin(from, data) {
    const source = capture(from);
    if (!source) return false;
    if (sending) end();
    const id = windowObject.crypto.randomUUID();
    data.setData('text/plain', prefix + id);
    data.setData(format, id);
    data.effectAllowed = 'copyMove';
    const job = sending = connection(id);
    job.expire(180000);
    job.receive = async message => {
      const target = message?.target;
      if (job.requested || !target || target === tabId || message.type !== 'request') return;
      job.requested = true;
      job.expire(120000);
      try {
        const packet = await source.serialize();
        if (transfers.has(job)) job.send({ type:'data', target, packet, count:source.count });
      } catch {
        if (transfers.has(job)) job.send({ type:'failed', target });
      } finally { job.close(); }
    };
    host.send({ type:'thumbnail-drag-start', apiVersion:4, id });
    return true;
  }
  function end(local = false, cancelled = false) {
    if (!sending) return;
    const job = release();
    if (local) job.close();
    // A tab may still be waking up when Windows ends the drag.
    else if (!job.requested) job.expire(cancelled ? 2000 : 50000);
  }
  function accept(id, index) {
    if (!valid(id) || sending?.id === id) return;
    if (receiving) { notify('이전 페이지 복사가 진행 중입니다.'); return; }
    const insert = destination(index);
    if (!insert) return;
    const job = receiving = connection(id);
    let started = false;
    job.expire(120000);
    job.receive = async message => {
      if (started || message?.target !== tabId) return;
      started = true;
      try {
        if (message.type !== 'data' || !await insert(message.packet, message.count, () => receiving === job))
          throw new Error();
        notify(message.count + '페이지를 복사했습니다.');
      } catch {
        if (receiving === job) notify('페이지를 복사하지 못했습니다. 원본은 그대로입니다.');
      } finally { job.close(); }
    };
    job.send({ type:'request', target:tabId });
  }
  const unsubscribe = host.onMessage(message => {
    if (message?.cmd === 'thumbnail-drag') {
      offer = valid(message.id) ? message.id : null;
      clearOffer?.();
    }
    if (message?.cmd === 'thumbnail-tab-drop') accept(message.id, null);
  });
  return {
    begin, end,
    onOfferChange(fn) { clearOffer = fn; },
    over(event) {
      const types = event.dataTransfer.types;
      return offer && !types.includes('Files') && (types.includes(format) || types.includes('text/plain')) ? offer : null;
    },
    drop(event, index, expected) {
      const data = event.dataTransfer;
      if (!expected || expected !== offer || data.types.includes('Files')) return;
      const id = data.getData(format);
      if (id ? id === expected : data.getData('text/plain') === prefix + expected) accept(expected, index);
    },
    dispose() {
      unsubscribe();
      for (const job of transfers) job.close();
    },
  };
}
