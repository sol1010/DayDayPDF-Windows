import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import test from 'node:test';
import { runInNewContext } from 'node:vm';

const source = await readFile(new URL('../../src/editor-app.js', import.meta.url), 'utf8');
const defaults = source.slice(source.indexOf('const DEFAULT_KEYS ='), source.indexOf('const RESERVED_COMBOS'));
const restore = source.slice(source.indexOf('let keymap ='), source.indexOf('function updateBtnTitles()'));
const close = key => ({ key, ctrl: true, alt: false, shift: false });

const fnKey = (key,shift=false) => ({key,ctrl:false,alt:false,shift});
const previousPanels = { workspaceTools:fnKey('F8'), inspector:fnKey('F9'), topToolbar:fnKey('F8',true) };
function loadKeys(saved) {
  const settings = { get: name => name === 'keymap' && saved ? JSON.stringify(saved) : null };
  return runInNewContext(defaults + restore + 'keymap', { settings });
}
test('panel shortcuts use F4 to F7 and Shift+F6 on fresh and upgraded profiles', () => {
  for(const profile of [null,previousPanels]) {
    const map = loadKeys(profile);
    assert.deepEqual([map.thumbs,map.workspaceTools,map.inspector,map.topToolbar,map.inspectorFold]
      .map(b=>[b.key,b.ctrl,b.alt,b.shift]), ['F4','F5','F6','F7','F6'].map((key,i)=>[key,false,false,i===4]));
  }
});
test('new panel defaults keep a previously assigned function key available to its owner', () => {
  const map = loadKeys({print:fnKey('F5'),save:fnKey('F6',true)});
  assert.equal(map.print.key, 'F5');
  assert.equal(map.workspaceTools, undefined);
  assert.equal(map.inspectorFold, undefined);
  assert.equal(map.inspector.key, 'F6');
  assert.equal(map.topToolbar.shift, false);
  const upgraded = loadKeys({...previousPanels,print:fnKey('F6'),topToolbar:fnKey('F3')});
  assert.equal(upgraded.inspector.key,'F9');
  assert.equal(upgraded.print.key,'F6');
  assert.equal(upgraded.workspaceTools.key,'F5');
  assert.equal(upgraded.topToolbar.key,'F3');
  assert.equal(loadKeys({...previousPanels,panelKeysVersion:2}).workspaceTools.key,'F8');
});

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
