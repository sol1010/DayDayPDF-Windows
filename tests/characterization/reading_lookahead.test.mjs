import test from 'node:test';
import assert from 'node:assert/strict';
import { createReadingLookahead, readingWorkerLimit } from '../../src/rendering/reading-lookahead.js';

function canvas() {
  return { width: 0, height: 0, getContext() {
    return { drawImage: source => { this.pixel = source.pixel; } };
  } };
}

function setup(count = 2) {
  const active = [], timers = new Set();
  const worker = () => ({
    async paintPage(page, target, scale, dpr, hook, options) {
      assert.equal(options.copyScale, 4.1667);
      let finish;
      const result = new Promise(resolve => { finish = resolve; });
      const cancel = () => finish(false);
      hook({ cancel });
      active.push({ page, target, finish });
      const ok = await result; hook(null);
      if (ok) { target.width = 3508; target.height = 2480; target.pixel = page.idx; }
      return ok;
    },
  });
  const queue = createReadingLookahead({ painters: Array.from({ length: count }, worker), createCanvas: canvas,
    setTimer: cb => { timers.add(cb); return cb; }, clearTimer: cb => timers.delete(cb) });
  const add = (i, current = () => true, limit) => queue.start({src: 1, idx: i}, String(i), 4.1667, current, limit);
  return { queue, active, timers, add };
}

test('reading limits bound concurrent PDF copies on large files and smaller devices', () => {
  const mb = 1024 * 1024;
  assert.equal(readingWorkerLimit(6, 8, 29 * mb, 15), 4);
  assert.equal(readingWorkerLimit(6, 8, 60 * mb, 15), 2);
  assert.equal(readingWorkerLimit(12, 8, 96 * mb, 100), 2);
  assert.equal(readingWorkerLimit(4, 8), 1);
  assert.equal(readingWorkerLimit(6, 4), 1);
  assert.equal(readingWorkerLimit(6, undefined), 1);
});

test('jumping across a drawing cancels stale work and preserves the requested page', async () => {
  const { queue, active, add } = setup(4);
  for (let i = 1; i <= 4; i++) assert.ok(add(i));
  assert.equal(add(5), false);
  const pending = queue.copy('1', canvas());
  queue.trim(page => page.idx >= 4);
  assert.equal(await pending, false);
  assert.ok(add(4)); assert.ok(add(5, undefined, 2));
  assert.equal(add(6, undefined, 2), false);
  assert.equal(active.length, 5);
  active[3].finish(true);
  const target = canvas();
  assert.ok(await queue.copy('4', target));
  assert.equal(target.pixel, 4);
  queue.clear();
  assert.equal(queue.has('5'), false);
});

test('fifteen dense drawings share two slots, coalesce requests and release pixels when consumed', async () => {
  const { queue, active, timers, add } = setup();
  for (let i = 0; i < 15; i++) {
    assert.ok(add(i)); assert.ok(add(i));
    if (i < 14) { assert.ok(add(i + 1)); assert.equal(add(i + 2), false); }
    const target = canvas();
    const pending = queue.copy(String(i), target);
    active[i].finish(true); assert.ok(await pending);
    assert.deepEqual([target.width, target.height, target.pixel], [3508,2480,i]);
    assert.equal(active[i].target.width, 0);
  }
  assert.equal(active.length, 15);
  assert.equal(timers.size, 0);
});

test('stale, interrupted, expired and unsuccessful jobs cannot supply the next page', async () => {
  const { queue, active, timers, add } = setup();
  let valid = true;
  add(0, () => valid); valid = false; active[0].finish(true);
  assert.equal(await queue.copy('0', canvas()), false);
  add(1); add(2); queue.trim(p => p.idx === 2);
  assert.equal(queue.has('1'), false);
  await assert.rejects(queue.copy('2', canvas(), task => task?.cancel()), {name: 'RenderingCancelledException'});
  active[2].finish(true); await new Promise(resolve => setImmediate(resolve));
  for (const expire of timers) expire();
  assert.equal(queue.has('2'), false);
  add(3); active[3].finish(false); assert.equal(await queue.copy('3', canvas()), false);
  add(4); queue.clear(1);
  assert.equal(queue.has('4'), false);
});
