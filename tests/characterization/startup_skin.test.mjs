import assert from 'node:assert/strict';
import test from 'node:test';
import { readFile } from 'node:fs/promises';
import { runInNewContext } from 'node:vm';
import { renderEditorHtml } from '../../build_editor.mjs';

test('the first head script restores the saved skin before the viewer or vendors load', async () => {
  const html = await renderEditorHtml();
  const firstScript = /<script>([\s\S]*?)<\/script>/.exec(html);
  assert.ok(firstScript && firstScript.index < html.indexOf('<script src='));
  for (const [theme, glass, expectedTheme, expectedGlass] of [
    ['light', '1', 'light', true], ['dark', '1', 'dark', true],
    ['light', '0', 'light', false], ['dark', '0', 'dark', false],
    ['white', '1', 'white', false], ['white', '0', 'white', false],
    ['glass', '0', 'light', true], [null, null, 'dark', true],
  ]) {
    for (const mode of ['0', '1']) {
      const values = new Map([['pdfEditor.theme', theme], ['pdfEditor.glassEffect', glass], ['pdfEditor.transparentMode', mode]]);
      const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
      const root = { dataset: {}, toggleAttribute(name, value) { this[name] = value; } };
      runInNewContext(firstScript[1], { window: { localStorage: storage }, document: { documentElement: root } });
      assert.equal(root.dataset.theme, expectedTheme);
      assert.equal(root['data-glass'], expectedGlass);
      assert.equal(root['data-transparent-mode'], undefined);
    }
  }
});

test('startup reads existing skin without opening the recovery database', async () => {
  const maintenance = await readFile(new URL('../../windows/PdfEditor.Preview/recovery-maintenance.js', import.meta.url), 'utf8');
  for (const theme of ['white', 'light', 'dark', 'glass', null]) {
    for (const glass of ['0', '1', null]) {
      const context = {
        chrome: { webview: { addEventListener() {} } },
        localStorage: { getItem: key => key === 'pdfEditor.theme' ? theme : glass },
      };
      const value = await runInNewContext(maintenance + "\nmaintainRecovery({mode: 'startup-theme'})", context);
      assert.equal(value.theme, theme);
      assert.equal(value.glass, glass !== '0');
    }
  }
});

test('the caption follows the active tab through native and browser loading', async () => {
  const base = new URL('../../windows/PdfEditor.Preview/', import.meta.url);
  const [host, xaml, html] = await Promise.all([
    readFile(new URL('MainWindow.xaml.cs', base), 'utf8'),
    readFile(new URL('MainWindow.xaml', base), 'utf8'),
    renderEditorHtml(),
  ]);
  assert.ok(html.indexOf('html[data-booting]') < html.indexOf('<script src='));
  assert.match(xaml, /x:Name="LoadingCaption" Grid.Row="0"[^>]*LoadingBackgroundBrush/);
  assert.match(host, /_activeSession = session;\s*if \(previous != session [^\n]+\)\s*SetLoadingCaption\(session.IsAwaitingPresentation\)/);
  assert.match(host, /session.IsAwaitingPresentation = false;\s*if \(session == _activeSession\) SetLoadingCaption\(false\)/);
});

test('a returning tab applies the host theme before acknowledging a painted frame', async () => {
  const source = await readFile(new URL('../../src/editor-app.js', import.meta.url), 'utf8');
  const start = source.indexOf("else if (message.cmd === 'set-theme'");
  const end = source.indexOf("else if (message.cmd === 'dismiss-boot-splash')", start);
  assert.ok(start >= 0 && end > start);
  const apply = source.slice(start, end).trim().replace(/^else /, '');
  for (const confirmFrame of [false, true]) {
    const frames = [], sent = [];
    const context = {
      message: { cmd: 'set-theme', theme: 'light', glassEffect: false, revision: 7, confirmFrame },
      settings: {}, readThemePreferences: () => ({ theme: 'dark', glassEffect: true }),
      applyTheme(notify) { assert.equal(notify, false); }, syncThemeOpts() {},
      requestAnimationFrame: callback => frames.push(callback),
      desktopHost: { send: message => sent.push(message) },
    };
    runInNewContext(apply, context);
    assert.equal(context.theme, 'light');
    assert.equal(context.glassEffect, false);
    assert.equal(frames.length, confirmFrame ? 1 : 0);
    assert.equal(sent.length, 0);
    if (confirmFrame) {
      frames.shift()();
      assert.equal(sent.length, 0);
      frames.shift()();
      assert.equal(sent[0].type, 'theme-frame-ready');
      assert.equal(sent[0].revision, 7);
    }
  }
});
