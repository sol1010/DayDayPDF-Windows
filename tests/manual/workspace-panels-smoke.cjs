const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { chromium } = require(process.env.PLAYWRIGHT_MODULE || 'playwright');
const root = path.resolve(__dirname, '../..');
const web = path.join(root, 'windows/PdfEditor.Preview/WebApp');
const origin = 'https://app.pdfeditor.local';
const errors = [];
const names = ['thumbs', 'topToolbar', 'workspaceTools', 'inspector'];

async function start(profile) {
  const context = await chromium.launchPersistentContext(profile, {
    headless: true, executablePath: process.env.BROWSER_PATH, viewport: { width: 1440, height: 960 },
  });
  context.setDefaultTimeout(12000);
  await context.route('**/*', route => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const file = decodeURIComponent(url.pathname).slice(1);
    for (const base of [web, root]) {
      const dest = path.resolve(base, file);
      if (dest.startsWith(base + path.sep) && fs.statSync(dest, { throwIfNoEntry: false })?.isFile())
        return route.fulfill({ path: dest });
    }
    return route.fulfill({ status: 404 });
  });
  await context.addInitScript(() => {
    localStorage.setItem('pdfEditor.tutorialSeen', '1');
    const messages = new Set();
    window.host = data => messages.forEach(f => f({ data }));
    window.chrome ||= {};
    Object.defineProperty(window.chrome, 'webview', { value: {
      addEventListener(type, f) { if (type === 'message') messages.add(f); },
      removeEventListener(type, f) { messages.delete(f); },
      postMessage(m) {
        if (m.type === 'view-ready') queueMicrotask(() => host({ cmd: 'dismiss-boot-splash' }));
        if (m.type === 'panel-menu') window.panels = Object.fromEntries(m.items.map(i => [i.key, i.shown]));
      },
    } });
  });
  return context;
}

async function open(context, id, file) {
  const page = await context.newPage();
  page.on('pageerror', e => { errors.push(e.message); console.error(e.message); });
  await page.goto(origin + '/view.html?tab=' + id);
  await page.waitForFunction(() => window.panels && !document.querySelector('#appBootSplash')?.offsetWidth);
  await page.locator('#fileInput').setInputFiles(path.join(root, 'tests/fixtures', file + '.pdf'));
  await page.waitForFunction(() => 'inspector' in panels && !document.querySelector('#spinner.show'));
  return page;
}
async function check(page, flags) {
  const expected = [...flags].map(Number).map(Boolean);
  await page.waitForFunction(({ keys, expected }) => {
    const visible = id => !!document.getElementById(id)?.getClientRects().length;
    const shown = ['sidebar', 'toolbar', 'wsTools', 'workspaceInspector'].map(visible);
    return keys.every((key, i) => panels[key] === expected[i] && shown[i] === expected[i]);
  }, { keys: names, expected }).catch(async e => {
    console.error('Expected ' + flags, await page.evaluate(() => ({
      menu: window.panels, layout: document.documentElement.dataset.workspace,
      display: ['sidebar','toolbar','wsTools','workspaceInspector'].map(id => getComputedStyle(document.getElementById(id)).display),
    })));
    throw e;
  });
}
const toggle = (p, key) => p.evaluate(key => host({cmd: 'toggle-panel', key}), key);
const layout = (p, id) => p.evaluate(id => document.querySelector('[data-layout="' + id + '"]').click(), id);

(async () => {
  const temp = path.join(root, 'tmp');
  fs.mkdirSync(temp, { recursive: true });
  const profile = fs.mkdtempSync(path.join(temp, 'panel-test-'));
  let context;
  try {
    context = await start(profile);
    const a = await open(context, 1, 'text-vector-links');
    const b = await open(context, 2, 'mixed-page-sizes-rotations');
    await check(a, '1111');
    await check(b, '1111');
    for (const key of names) await toggle(a, key);
    await check(a, '0000');
    await check(b, '0000');
    const c = await open(context, 3, 'annotations-form');
    await check(c, '0000');
    for (const key of ['F4', 'F7', 'F5', 'F6']) await b.keyboard.press(key);
    await check(a, '1111');
    await check(b, '1111');
    await check(c, '1111');
    console.log('PASS menu, new tab, shortcuts and cross-tab sync');
    await a.evaluate(() => host({cmd:'toggle-thumbnails'}));
    await check(b, '0111');
    await b.evaluate(() => document.querySelector('.wsPageButton').click());
    await b.waitForFunction(() => document.documentElement.hasAttribute('data-ws-pages'));
    await check(a, '0111');
    await toggle(a,'thumbs');
    await b.waitForFunction(() => !('thumbs' in panels));
    await b.keyboard.press('Escape');
    await check(b, '1111');
    await b.evaluate(() => document.querySelector('#btnThumbs').click());
    await check(a, '0111');
    await toggle(a, 'workspaceTools');
    await toggle(b, 'inspector');
    await check(c, '0100');
    await layout(a, 'office');
    await check(b, '0110');
    await layout(a, 'studio');
    await check(b, '0100');
    await toggle(c, 'topToolbar');
    await check(b, '0000');
    console.log('PASS organizer, thumbnail button, independent workspace toolbars');
    await context.close();
    context = await start(profile);
    const reopened = await open(context, 4, 'text-vector-links');
    await check(reopened, '0000');
    for (const key of ['F4', 'F7', 'F5']) await reopened.keyboard.press(key);
    await check(reopened, '1110');
    const other = await open(context, 5, 'mixed-page-sizes-rotations');
    await check(other, '1110');
    await other.reload();
    await other.waitForFunction(() => window.panels && !document.querySelector('#appBootSplash')?.offsetWidth);
    await other.locator('#fileInput').setInputFiles(path.join(root, 'tests/fixtures/annotations-form.pdf'));
    await check(other, '1110');
    assert.deepEqual(errors, []);
    console.log('PASS persistent profile restart');
  } finally {
    await context?.close();
    if (path.dirname(profile) === temp && path.basename(profile).startsWith('panel-test-'))
      fs.rmSync(profile, { recursive: true, force: true, maxRetries: 3 });
  }
})().catch(e => { console.error(e); process.exitCode = 1; });
