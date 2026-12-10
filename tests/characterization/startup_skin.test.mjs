import assert from 'node:assert/strict';
import test from 'node:test';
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
    const values = new Map([['pdfEditor.theme', theme], ['pdfEditor.glassEffect', glass]]);
    const storage = { getItem: key => values.get(key), setItem: (key, value) => values.set(key, value) };
    const root = { dataset: {}, toggleAttribute(name, value) { this[name] = value; } };
    runInNewContext(firstScript[1], { window: { localStorage: storage }, document: { documentElement: root } });
    assert.equal(root.dataset.theme, expectedTheme);
    assert.equal(root['data-glass'], expectedGlass);
  }
});
