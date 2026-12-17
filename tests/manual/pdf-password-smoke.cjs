const { chromium } = require('playwright');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const root = path.resolve(__dirname, '../..');
const web = path.join(root, 'windows/PdfEditor.Preview/WebApp');
const fixture = file => fs.readFileSync(path.join(root, 'tests/fixtures', file));
const input = 'dialog.pdfPasswordDialog[open] input[type=password]';

(async () => {
  const browser = await chromium.launch({ executablePath: process.env.BROWSER_PATH ||
    'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe', headless: true });
  try {
    const errors = [];
    async function start(data) {
      const page = await browser.newPage();
      page.setDefaultTimeout(10000);
      page.on('pageerror', error => errors.push(error.message));
      await page.addInitScript(() => {
        localStorage.setItem('pdfEditor.tutorialSeen', '1');
        const handlers = {};
        const emit = (key, e) => handlers[key]?.forEach(f => f(e));
        window.prompt = () => { throw Error('WebView2 script dialogs are disabled'); };
        window.messages = [];
        window.host = data => emit('message', { data });
        Object.defineProperty(window.chrome ||= {}, 'webview', { value: {
          addEventListener(key, fn) { (handlers[key] ||= []).push(fn); },
          removeEventListener() {}, releaseBuffer() {},
          postMessage({ type, ok, saveAs, name, error }) {
            messages.push({ type, ok, saveAs, name, error });
            if (type === 'view-ready') queueMicrotask(() => host({ cmd: 'dismiss-boot-splash', waitForPage: true }));
          }
        } });
        window.openBytes = bytes => emit('sharedbufferreceived', {
          additionalData: { cmd: 'open-document', name: 'sample.pdf', requestId: 'open' },
          getBuffer: () => new Uint8Array(bytes).buffer
        });
      });
      await page.route('**/*', route => {
        const url = new URL(route.request().url());
        if (url.hostname === 'pc-fonts.anfypdf.invalid') return route.fulfill({ json: [] });
        if (url.hostname !== '127.0.0.1') return route.abort();
        if (url.pathname === '/view.html') return route.fulfill({ path: path.join(web, 'view.html'), contentType: 'text/html' });
        const relative = '.' + decodeURIComponent(url.pathname);
        const file = [web, root].map(dir => {
          const candidate = path.resolve(dir, relative);
          return candidate.startsWith(path.join(dir, 'assets') + path.sep) && fs.existsSync(candidate) && candidate;
        }).find(Boolean);
        if (!file) return route.abort();
        const mime = { '.wasm': 'application/wasm', '.mjs': 'text/javascript', '.js': 'text/javascript' };
        return route.fulfill({ path: file, contentType: mime[path.extname(file)] });
      });
      await page.goto('http://127.0.0.1/view.html?opening=1');
      await page.waitForFunction(() => messages.some(m => m.type === 'view-ready'));
      await page.evaluate(bytes => openBytes(bytes), Array.from(data));
      return page;
    }
    async function checkResult(page, expected) {
      await page.waitForFunction(() => messages.some(m => m.type === 'document-ready'));
      assert.equal(await page.evaluate(() => messages.find(m => m.type === 'document-ready').ok), expected);
      assert.equal(await page.locator(input).count(), 0);
      if (expected) await page.waitForSelector('#pg0[data-rendered]');
    }
    async function checkLabels(page, from, to) {
      const start = await page.locator(from).boundingBox();
      const end = await page.locator(to).boundingBox();
      await page.mouse.move(start.x + 3, start.y + start.height / 2);
      await page.mouse.down();
      await page.mouse.move(end.x + end.width - 4, end.y + end.height / 2, { steps: 10 });
      await page.mouse.up();
      assert.equal(await page.evaluate(() => String(getSelection())), '');
    }
    async function checkRecovery(page, enabled) {
      await page.evaluate(() => {
        window.messages = [];
        host({ cmd: 'flush', requestId: 'idle-test' });
      });
      await page.waitForFunction(() => messages.some(m => m.type === 'flush-done'));
      assert.equal(await page.evaluate(() => !messages.find(m => m.type === 'flush-done').error), enabled);
      const keys = await page.evaluate(() => new Promise((resolve, reject) => {
        const open = indexedDB.open('pdfEditorAutosave');
        open.onerror = () => reject(open.error);
        open.onsuccess = () => {
          const read = open.result.transaction('kv').objectStore('kv').getAllKeys();
          read.onerror = () => reject(read.error);
          read.onsuccess = () => { open.result.close(); resolve(read.result); };
        };
      }));
      assert.equal(keys.some(key => key.endsWith(':session')), enabled);
      assert.equal(keys.some(key => key.includes(':src:')), enabled);
    }
    const encrypted = fixture('encrypted-user-password.pdf');
    const cancel = await start(encrypted);
    await cancel.waitForSelector(input);
    await cancel.waitForFunction(() => messages.some(m => m.type === 'presentation-ready'));
    assert.equal(await cancel.evaluate(() => document.activeElement.type), 'password');
    assert.equal(await cancel.evaluate(() => messages.some(m => m.type === 'document-ready')), false);
    await cancel.press(input, 'Enter');
    await cancel.waitForSelector('dialog [role=alert]:not(:empty)');
    await cancel.press(input, 'Escape');
    await checkResult(cancel, false);
    await cancel.close();

    const page = await start(encrypted);
    await page.waitForSelector(input);
    await checkLabels(page, '.pdfPasswordDialog h3', '.pdfPasswordDialog [data-filename]');
    assert.equal(await page.locator(input).evaluate(el => getComputedStyle(el).userSelect), 'text');
    await page.fill(input, 'wrong');
    await page.press(input, 'Enter');
    await page.waitForSelector('dialog [role=alert]:not(:empty)');
    assert.equal(await page.inputValue(input), '');
    await page.fill(input, 'fixture-open');
    await page.press(input, 'Enter');
    await checkResult(page, true);
    await page.waitForSelector('#lockBarUnlock');
    await checkRecovery(page, false);
    assert.equal(await page.isDisabled('#btnSaveAs'), true);
    await page.click('#lockBarUnlock');
    await page.click('dialog.pdfPasswordDialog [type=button]');
    assert.equal(await page.isDisabled('#btnSaveAs'), true);
    await page.click('#lockBarUnlock');
    await page.fill(input, 'fixture-owner');
    await page.press(input, 'Enter');
    await page.waitForFunction(() => !document.getElementById('btnSaveAs').disabled);
    await checkRecovery(page, false);
    await page.evaluate(() => host({ cmd: 'save-target', canSaveInPlace: true }));
    assert.equal(await page.isHidden('#btnSave'), true);
    await page.keyboard.press('Control+s');
    await page.waitForFunction(() => messages.some(m => m.type === 'save-put'));
    const save = await page.evaluate(() => messages.find(m => m.type === 'save-put'));
    assert.equal(save.saveAs, true);
    assert.notEqual(save.name, 'sample.pdf');
    await page.close();

    const ordinary = await start(fixture('text-vector-links.pdf'));
    await checkResult(ordinary, true);
    await checkRecovery(ordinary, true);
    await ordinary.evaluate(() => host({ cmd: 'confirm-close', requestId: 'close-test',
      title: 'sample.pdf', folder: 'Test folder', canSaveInPlace: true }));
    await ordinary.locator('#closeDocOverlay').waitFor({ state: 'visible' });
    await checkLabels(ordinary, '#closeDocTitle', '#closeDocCancel');
    await ordinary.locator('#closeDocCancel').click();
    await ordinary.locator('#closeDocOverlay').waitFor({ state: 'hidden' });
    await ordinary.evaluate(() => host({ cmd: 'save-target', canSaveInPlace: true }));
    assert.equal(await ordinary.evaluate(() => document.getElementById('btnSave').hidden), false);
    assert.deepEqual(errors, []);
    console.log('PDF password, retry, cancel, permissions, save-as and ordinary open passed');
  } finally { await browser.close(); }
})().catch(error => { console.error(error); process.exitCode = 1; });
