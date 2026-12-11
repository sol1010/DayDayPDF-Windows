'use strict';
async function maintainRecovery({ mode, ids = [], protect = [], before }) {
  if (mode === 'startup-theme') {
    return { theme: localStorage.getItem('pdfEditor.theme'), glass: localStorage.getItem('pdfEditor.glassEffect') !== '0' };
  }
  const guid = /^[0-9a-f]{32}$/;
  if (!['inspect', 'legacy', 'retire', 'available'].includes(mode) || ![...ids, ...protect].every(id => guid.test(id))) throw Error('Invalid recovery request');
  const protectedIds = new Set(protect);
  const dbName = 'pdfEditorAutosave';
  const empty = { removed: 0, clean: 0, retained: 0, retainedDigest: '', available: [] };
  if (!(await indexedDB.databases()).some(entry => entry.name === dbName)) return empty;
  const db = await new Promise((resolve, reject) => {
    const r = indexedDB.open(dbName);
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
    r.onupgradeneeded = () => r.transaction.abort();
  });
  try {
    if (mode === 'available') {
      const available = [];
      await new Promise((resolve, reject) => {
        const tx = db.transaction('kv'), kv = tx.objectStore('kv');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || Error('Recovery lookup aborted'));
        for (const id of ids) {
          const r = kv.getKey('desktop:' + id + ':session');
          r.onsuccess = () => { if (r.result !== undefined) available.push(id); };
        }
      });
      return { ...empty, available };
    }
    if (mode === 'retire') {
      const targets = [...new Set(ids)].filter(id => !protectedIds.has(id));
      if (!targets.length) return empty;
      await new Promise((resolve, reject) => {
        const tx = db.transaction('kv','readwrite'), kv = tx.objectStore('kv');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || Error('Recovery transaction aborted'));
        for (const id of targets) {
          const prefix = 'desktop:' + id + ':src:';
          kv.delete('desktop:' + id + ':session');
          const r = kv.getAllKeys(IDBKeyRange.bound(prefix, prefix + '\uffff'));
          r.onsuccess = () => { for (const k of r.result) if (/^\d+$/.test(k.slice(prefix.length))) kv.delete(k); };
        }
      });
      return { ...empty, removed: targets.length };
    }
    const keys = await new Promise((resolve, reject) => {
      const r = db.transaction('kv').objectStore('kv').getAllKeys();
      r.onsuccess = () => resolve(r.result);
      r.onerror = () => reject(r.error);
    });
    const groups = new Map(), retained = [];
    for (const key of keys) {
      const m = typeof key === 'string' && /^desktop:([0-9a-f]{32}):(session|src:\d+)$/.exec(key);
      if (!m) { retained.push(key); continue; }
      if (!groups.has(m[1])) groups.set(m[1], []);
      groups.get(m[1]).push(key);
    }
    const candidates = [];
    for (const [id, group] of groups) {
      if (protectedIds.has(id)) retained.push(...group);
      else candidates.push(id);
    }
    let clean = 0, removed = 0;
    for (let i = 0; i < candidates.length; i += 24) {
      await new Promise((resolve, reject) => {
        const tx = db.transaction('kv', mode === 'inspect' ? 'readonly' : 'readwrite');
        tx.oncomplete = resolve;
        tx.onabort = () => reject(tx.error || Error('Recovery transaction aborted'));
        const kv = tx.objectStore('kv');
        for (const id of candidates.slice(i, i + 24)) {
          const group = groups.get(id);
          const finish = eligible => {
            if (!eligible) { retained.push(...group); return; }
            clean++;
            if (mode === 'inspect') return;
            for (const key of group) kv.delete(key);
            removed++;
          };
          {
            const r = kv.get('desktop:' + id + ':session');
            r.onsuccess = () => {
              const s = r.result;
              finish(s?.v === 2 && Number.isFinite(s.t) && s.t <= before && Array.isArray(s.docs) &&
                s.docs.length > 0 && s.docs.every(doc => doc?.dirty === false) && Array.isArray(s.srcIds));
            };
          }
        }
      });
    }
    const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(JSON.stringify(retained.sort())));
    return { removed, clean, retained: retained.length, retainedDigest: Array.from(new Uint8Array(digest), b => b.toString(16).padStart(2,'0')).join('') };
  } finally { db.close(); }
}
chrome.webview.addEventListener('message', async ({ data }) => {
  try { chrome.webview.postMessage({ ok: true, ...await maintainRecovery(data) }); }
  catch (error) { chrome.webview.postMessage({ ok: false, error: String(error) }); }
});
