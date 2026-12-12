import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../../src/editor-app.js', import.meta.url), 'utf8');
const defaults = source.slice(source.indexOf('const DEFAULT_KEYS ='), source.indexOf('const RESERVED_COMBOS'));
const restore = source.slice(source.indexOf('let keymap ='), source.indexOf('function updateBtnTitles()'));
const close = key => ({ key, ctrl: true, alt: false, shift: false });

test('the PC close shortcut upgrades the old default and preserves custom shortcuts', () => {
  for (const [stored, expected] of [
    [null, 'Ctrl+W'],
    [{ closeTab: close('q') }, 'Ctrl+W'],
    [{ closeTab: close('r') }, 'Ctrl+R'],
    [{ closeTab: close('q'), closeTabVersion: 2 }, 'Ctrl+Q'],
  ]) {
    const settings = { get: name => name === 'keymap' && stored ? JSON.stringify(stored) : null };
    assert.equal(runInNewContext(defaults + restore + 'comboStr(keymap.closeTab)', { settings }), expected);
  }
});

test('Ctrl+W sends one close request and leaves open dialogs in control', () => {
  const handler = source.slice(source.indexOf('function closeTabFromControlW('), source.indexOf('function handleEditorShortcut('));
  for (const [repeat, modal, requests] of [[false, false, 1], [true, false, 0], [false, true, 0]]) {
    const messages = [];
    runInNewContext(defaults + restore + handler + 'closeTabFromControlW(repeat)', {
      settings: { get: () => null }, repeat, document: { querySelector: () => modal },
      desktopHost: { send: message => messages.push(message.type) },
    });
    assert.deepEqual(messages, requests ? ['requestClose'] : []);
  }
});

test('closing the last native tab retires its recovery entry and closes its own window', async () => {
  const host = await readFile(new URL('../../windows/PdfEditor.Preview/MainWindow.xaml.cs', import.meta.url), 'utf8');
  const close = host.slice(host.indexOf('private async Task CloseTabCoreAsync('), host.indexOf('private async Task StageClosingTabReplacementAsync('));
  assert.match(close, /ConfirmUnsavedChangesAsync\(session\)[\s\S]*NativeTabs\.Remove\(session\)/);
  assert.match(close, /ClosedRecoveryTabs\.Record\(\[session.Id\]\)[\s\S]*if \(NativeTabs\.Count == 0\)\s*\{\s*Close\(\);/);
  assert.doesNotMatch(close, /CreateTabAsync|Application\.Current\.Shutdown/);
});
