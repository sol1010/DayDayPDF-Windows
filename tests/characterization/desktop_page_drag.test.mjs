import assert from 'node:assert/strict';
import test from 'node:test';
import { randomUUID } from 'node:crypto';
import { createDesktopPageDrag } from '../../src/adapters/desktop-page-drag.js';

function pair(t, { serialize, insert } = {}) {
  const log = [], inserted = [];
  let done;
  const result = new Promise(resolve => { done = resolve; });
  function tab(tabId) {
    let dispatch;
    const adapter = createDesktopPageDrag({
      windowObject:globalThis, tabId,
      host:{
        send:message => log.push(message.type),
        onMessage(fn) { dispatch = fn; return () => { dispatch = null; }; },
      },
      capture() {
        return { count:2, serialize:serialize ?? (() => new Uint8Array([3, 4])) };
      },
      destination:index => async (packet, count, live) => {
        if (insert) return insert(live);
        if (!live()) return false;
        inserted.push([index, count, ...packet]);
        return true;
      },
      notify:done,
    });
    t.after(() => adapter.dispose());
    return { adapter, dispatch };
  }
  const a = tab('a'), b = tab('b');
  const map = new Map();
  const dataTransfer = {
    setData:(key,value) => map.set(key,value),
    getData:key => map.get(key) || '',
    get types() { return [...map.keys()]; },
  };
  assert.ok(a.adapter.begin(0, dataTransfer));
  const id = dataTransfer.getData('application/x-anfypdf-pages');
  b.dispatch({cmd:'thumbnail-drag',id});
  return {a,b,id,log,inserted,result,event:{ dataTransfer }};
}

test('A drag exposes only a ticket and only the matching destination can copy', {timeout:3000}, async t => {
  const {a,b,id,log,inserted,result,event} = pair(t);
  assert.equal(event.dataTransfer.getData('text/plain'),'anfyPDF:pages:'+id);
  assert.equal(b.adapter.over(event),id);
  assert.equal(a.adapter.over(event),null);
  b.adapter.drop(event,5,randomUUID());
  event.dataTransfer.setData('application/x-anfypdf-pages',randomUUID());
  b.adapter.drop(event,8,id);
  event.dataTransfer.setData('application/x-anfypdf-pages',id);
  b.adapter.drop(event,2,id);
  assert.match(await result,/복사했습니다/);
  assert.deepEqual(inserted,[[2,2,3,4]]);
  a.adapter.end();
  assert.deepEqual(log,['thumbnail-drag-start','thumbnail-drag-end']);
});

test('A native tab drop can request pages after dragend', {timeout:3000}, async t => {
  const {a,b,id,inserted,result} = pair(t);
  a.adapter.end();
  b.dispatch({cmd:'thumbnail-drag',id:null});
  b.dispatch({cmd:'thumbnail-tab-drop',id});
  assert.match(await result,/복사했습니다/);
  assert.deepEqual(inserted,[[null,2,3,4]]);
});

test('File drops, stale requests, cancelled drags and local reordering do not serialize', t => {
  let calls = 0;
  const {a,b,id,event,log} = pair(t,{serialize:() => { calls++; }});
  event.dataTransfer.setData('Files','example.pdf');
  assert.equal(b.adapter.over(event),null);
  b.adapter.drop(event,1,id);
  b.dispatch({cmd:'thumbnail-drag',id:null});
  b.adapter.drop(event,2,id);
  a.adapter.end(true);
  a.adapter.end();
  assert.deepEqual(log,['thumbnail-drag-start','thumbnail-drag-end']);
  assert.equal(calls,0);
});

test('An invalidated source never partially inserts pages', {timeout:3000}, async t => {
  const {b,id,event,inserted,result} = pair(t,{serialize:async () => { throw new Error('changed'); }});
  b.adapter.drop(event,0,id);
  assert.match(await result,/복사하지 못했습니다/);
  assert.deepEqual(inserted,[]);
});

test('Closing a destination invalidates insertion in progress', {timeout:3000}, async t => {
  let finish;
  const stopped = new Promise(resolve => { finish=resolve; });
  const {b,id,event} = pair(t,{insert:async live => {
    const before=live();
    b.adapter.dispose();
    finish([before,live()]);
    return false;
  }});
  b.adapter.drop(event,3,id);
  assert.deepEqual(await stopped,[true,false]);
});
