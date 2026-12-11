import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

import { createStartupReveal, waitForStartupContentReady } from '../../src/core/startup-guard.js';

function createScheduler() {
  const frames = [];
  const timers = new Map();
  const cleared = [];
  let nextTimer = 1;
  return {
    frames,
    cleared,
    requestFrame(callback) { frames.push(callback); },
    runFrame() {
      const callback = frames.shift();
      assert.ok(callback, '실행할 animation frame이 있어야 합니다');
      callback();
    },
    setTimer(callback, delay) {
      const id = nextTimer++;
      timers.set(id, { callback, delay });
      return id;
    },
    clearTimer(id) { cleared.push(id); timers.delete(id); },
    fireFirstTimer() {
      const [id, record] = timers.entries().next().value || [];
      assert.ok(record, '실행할 deadline 타이머가 있어야 합니다');
      timers.delete(id);
      record.callback();
    },
    firstDelay() { return timers.values().next().value?.delay; },
  };
}

test('startup deadline resolves even when a hidden WebView stops every animation frame', async () => {
  const scheduler = createScheduler();
  let resolved = false;
  const ready = waitForStartupContentReady({
    hasActiveContent: () => true,
    hasPaintedContent: () => false,
    isRenderSettled: () => false,
    requestFrame: callback => scheduler.requestFrame(callback),
    setTimer: (callback, delay) => scheduler.setTimer(callback, delay),
    clearTimer: id => scheduler.clearTimer(id),
    now: () => 0,
    timeoutMs: 12000,
  }).then(() => { resolved = true; });

  assert.equal(scheduler.firstDelay(), 12000);
  assert.equal(resolved, false);
  scheduler.fireFirstTimer();
  await ready;
  assert.equal(resolved, true);
});

test('painted startup content waits for two presentation frames before becoming ready', async () => {
  const scheduler = createScheduler();
  let resolved = false;
  const ready = waitForStartupContentReady({
    hasActiveContent: () => true,
    hasPaintedContent: () => true,
    isRenderSettled: () => false,
    requestFrame: callback => scheduler.requestFrame(callback),
    setTimer: (callback, delay) => scheduler.setTimer(callback, delay),
    clearTimer: id => scheduler.clearTimer(id),
    now: () => 0,
  }).then(() => { resolved = true; });

  scheduler.runFrame();
  scheduler.runFrame();
  assert.equal(resolved, false);
  scheduler.runFrame();
  await ready;
  assert.equal(resolved, true);
  assert.deepEqual(scheduler.cleared, [1]);
});

test('an empty render queue becomes startup-ready only after the settle delay', async () => {
  const scheduler = createScheduler();
  let now = 0;
  const ready = waitForStartupContentReady({
    hasActiveContent: () => true,
    hasPaintedContent: () => false,
    isRenderSettled: () => true,
    requestFrame: callback => scheduler.requestFrame(callback),
    setTimer: (callback, delay) => scheduler.setTimer(callback, delay),
    clearTimer: id => scheduler.clearTimer(id),
    now: () => now,
    settleDelayMs: 250,
  });

  scheduler.runFrame();
  assert.equal(scheduler.frames.length, 1);
  now = 250;
  scheduler.runFrame();
  scheduler.runFrame();
  scheduler.runFrame();
  await ready;
});

test('desktop launch holds the splash until a committed page survives two frames', () => {
  let next = 0, shown = 0, painted = false;
  const frames = new Map();
  const reveal = createStartupReveal({
    requestFrame: cb => { frames.set(++next, cb); return next; },
    cancelFrame: id => frames.delete(id),
    reveal: () => shown++,
  });
  function tick() {
    const [id, cb] = frames.entries().next().value;
    frames.delete(id); cb();
  }
  reveal(() => painted);
  tick(); tick();
  painted = true; tick();
  painted = false; tick();
  assert.equal(shown, 0);
  painted = true; tick(); tick();
  assert.equal(shown, 1);
  reveal(null);
  assert.equal(shown, 1);
});

test('a preview and a page that is still moving cannot release the splash', () => {
  let frame, layout = null, shown = 0;
  const request = createStartupReveal({
    requestFrame: callback => { frame = callback; return 1; },
    cancelFrame: () => {}, reveal: () => shown++,
  });
  request(() => layout);
  frame(); frame();
  layout = 'first-page:100:80:400:600'; frame();
  layout = 'first-page:110:70:410:615'; frame();
  assert.equal(shown, 0);
  frame(); assert.equal(shown, 1);
});

test('an open error releases the splash even when the WebView is parked', () => {
  let shown = 0, canceled = 0;
  const reveal = createStartupReveal({
    requestFrame: () => 41,
    cancelFrame: id => { assert.equal(id, 41); canceled++; },
    reveal: () => shown++,
  });
  reveal(() => false);
  reveal(null);
  assert.equal(canceled, 1);
  assert.equal(shown, 1);
});

test('PC loading UI keeps the normal top-right close affordance and never hides the active controller', async () => {
  const [template, shellCss, main, xaml, host] = await Promise.all([
    readFile(new URL('../../src/PDF편집기.template.html', import.meta.url), 'utf8'),
    readFile(new URL('../../src/styles/shell.css', import.meta.url), 'utf8'),
    readFile(new URL('../../src/main.js', import.meta.url), 'utf8'),
    readFile(new URL('../../windows/PdfEditor.Preview/MainWindow.xaml', import.meta.url), 'utf8'),
    readFile(new URL('../../windows/PdfEditor.Preview/MainWindow.xaml.cs', import.meta.url), 'utf8'),
  ]);

  assert.doesNotMatch(template + shellCss, /appBootExit/);
  assert.match(main, /setTimeout\(\(\) => bootSplash\?\.classList\.add\('showProgress'\), 2000\)/);
  assert.match(main, /document\.documentElement\.removeAttribute\('data-booting'\)/);
  assert.match(main, /type: 'startup-error'/);
  assert.match(xaml, /x:Name="TabCloseButton"[\s\S]{0,650}Click="OnNativeTabCloseClick"/);
  assert.match(xaml, /Content="&#xE8BB;"[\s\S]{0,180}Click="OnCloseClick"/);
  const ready = host.slice(host.indexOf('if (type == "view-ready")'), host.indexOf('if (type == "window-resize")'));
  assert.match(ready, /DismissStartupLoadingOverlay\(\);[\s\S]*?dismiss-boot-splash[\s\S]*?await SendPendingDocumentAsync/);
  assert.match(host, /window\.RefreshActivityStatus\(\);\s*foreach \(TabSession tab/);
  assert.match(host, /controller\.IsVisible = true/);
  assert.match(host, /SetContentHostVisible\(true\)/);
  assert.doesNotMatch(host, /controller\.IsVisible = session\.ViewReady/);
  assert.match(host, /_startupReadyTimeoutTimer = new\(\) \{ Interval = TimeSpan\.FromSeconds\(60\) \}/);
});

test('both native loading screens use the same product name as the editor splash', async () => {
  const [xaml, host, svg] = await Promise.all([
    readFile(new URL('../../windows/PdfEditor.Preview/MainWindow.xaml', import.meta.url), 'utf8'),
    readFile(new URL('../../windows/PdfEditor.Preview/MainWindow.xaml.cs', import.meta.url), 'utf8'),
    readFile(new URL('../../src/assets/anfypdf-wordmark.svg', import.meta.url), 'utf8'),
  ]);
  const name = /const string ProductName = "([^"]+)"/.exec(host)?.[1];
  assert.ok(name);
  assert.equal(/<text\b[^>]*>([^<]+)<\/text>/.exec(svg)?.[1], name);
  assert.match(xaml, /x:Key="LoadingWordmark"[^>]*>\s*<Setter Property="AutomationProperties.Name" Value="\{x:Static local:MainWindow\.ProductName\}"/);
  for (const screen of ['LoadingOverlay', 'StartupLoadingOverlay']) {
    const start = xaml.indexOf('x:Name="' + screen + '"');
    assert.ok(start >= 0);
    const overlay = xaml.slice(start, xaml.indexOf('</Border>', start));
    assert.match(overlay, /<local:LoadingWordmark Style="\{StaticResource LoadingWordmark\}"/);
    assert.doesNotMatch(overlay, /<Path\b/);
  }
});

test('PC windows retain opaque theme backgrounds and offer the glass effect', async () => {
  const host = await readFile(new URL('../../windows/PdfEditor.Preview/MainWindow.xaml.cs', import.meta.url), 'utf8');
  const settings = await readFile(new URL('../../src/ui/editor/templates/dialogs.html', import.meta.url), 'utf8');
  assert.doesNotMatch(settings, /setTransparentMode|setTransparencyValue/);
  assert.match(settings, /id="setGlassEffect"/);
  assert.doesNotMatch(host, /_transparentMode|RefreshShellOpacity|window-shell-opacity/);
  assert.match(host, /System\.Drawing\.Color\.FromArgb\(_loadingBackground\.R, _loadingBackground\.G, _loadingBackground\.B\)/);
});

test('the visible splash finishes its 100ms fade and a parked tab can finish immediately', async () => {
  const source = await readFile(new URL('../../src/main.js', import.meta.url), 'utf8');
  const bootstrap = source.slice(source.indexOf('const bootSplash'), source.indexOf('\ntry {'));
  for (const hidden of [false, true]) {
    const events = [], listeners = new Map();
    let complete;
    const finished = new Promise(resolve => { complete = resolve; });
    const splash = {
      animate(frames, options) {
        assert.equal(options.duration, 100);
        assert.deepEqual(Array.from(frames, frame => frame.opacity), [1, 0]);
        return { finished, finish: complete };
      },
      remove() { events.push('removed'); },
    };
    const document = {
      hidden, getElementById: () => splash, documentElement: { removeAttribute() {} },
      addEventListener: (name, callback) => listeners.set(name, callback),
      removeEventListener: name => listeners.delete(name),
    };
    const window = {
      addEventListener: (name, callback) => listeners.set(name, callback),
      dispatchEvent: event => events.push(event.type),
      chrome: { webview: { postMessage: message => events.push(message.type) } },
    };
    runInNewContext(bootstrap, { window, document, Event, setTimeout, clearTimeout });
    const done = listeners.get('pdf-editor-dismiss-boot-splash')();
    if (!hidden) {
      assert.deepEqual(events, []);
      document.hidden = true;
      listeners.get('visibilitychange')();
    }
    await done;
    assert.deepEqual(events.slice(-3), ['removed', 'pdf-editor-ready', 'presentation-ready']);
    assert.equal(listeners.has('visibilitychange'), false);
  }
});

test('resuming a discarded preview restores its document silently and crash recovery reports completion', async () => {
  const source = await readFile(new URL('../../src/editor-app.js', import.meta.url), 'utf8');
  const start = source.indexOf('windowTransfer.setStartupPromise((async () => {');
  const end = source.indexOf('})());', start);
  assert.ok(start >= 0 && end > start);
  for (const mode of ['', 'idle', '1']) {
    const messages = [], events = [];
    let done;
    runInNewContext(source.slice(start, end + 6), {
      URLSearchParams, location: { search: mode ? '?restore=' + mode : '' }, desktopViewMode: true,
      windowTransfer: { setStartupPromise(promise) { done = promise; } },
      autosaveEnabled: true, autosaveSessionKey: 'tab', STARTUP_STORAGE_TIMEOUT_MS: 1000,
      idbGet: async () => ({ docs: ['document'] }), withStartupTimeout: promise => promise,
      restoreAutosavedSession: async session => events.push(...session.docs),
      waitForStartupContentPaint: async () => events.push('paint'), detachToken: null,
      editorStore: { documents: ['document'] },
      spin(on, message) { if (on) messages.push(message); }, toast(message) { messages.push(message); },
    });
    await done;
    assert.deepEqual(events, mode ? ['document', 'paint'] : []);
    assert.equal(messages.length, mode === '1' ? 2 : 0);
  }
});

test('the desktop editor acknowledges a readiness probe only after its startup finishes', async () => {
  const source = await readFile(new URL('../../src/editor-app.js', import.meta.url), 'utf8');
  const start = source.indexOf('function handleDesktopHostCommand(message)');
  const end = source.indexOf("  if (message.cmd === 'background-preview')", start);
  assert.ok(start >= 0 && end > start);
  const probe = source.slice(start, end) + '}';
  for (const ready of [false, true]) {
    const messages = [];
    runInNewContext(probe + "\nhandleDesktopHostCommand({ cmd: 'check-view-ready' });", {
      desktopViewMode: true, desktopViewReady: ready, desktopHost: { send: message => messages.push(message.type) },
    });
    assert.deepEqual(messages, ready ? ['view-ready'] : []);
  }
});
