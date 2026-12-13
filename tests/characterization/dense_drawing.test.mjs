import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { denseOriginalHit, outlineSelection, originalOutlineLimit, positionOriginalOutline }
  from '../../src/features/original-editor/object-outlines.js';
import { hitBlock } from '../../src/features/original-editor/inline-text-editor.js';

function paths(n) {
  return Array.from({ length:n }, (_, i) => {
    const x = i % 500, y = Math.floor(i / 500);
    return { type:2, i, b:[x,y,x+1,y+1] };
  });
}

test('large drawings keep original IDs and use one rectangle for bulk selection', () => {
  const objects = paths(208914), selection = outlineSelection(objects);
  assert.deepEqual(selection.map(o => o.b), [[0,0,500,418]]);
  assert.equal(objects.length, 208914);
  const normal = objects.slice(0, originalOutlineLimit);
  assert.equal(outlineSelection(normal),normal);
  for (const i of [0,63,64,701,197625,208913]) {
    const [x,y] = objects[i].b;
    const inside = b => b[0] <= x+.5 && x+.5 <= b[2] && b[1] <= y+.5 && y+.5 <= b[3];
    assert.equal(denseOriginalHit(objects,inside),objects[i]);
    assert.equal(hitBlock(objects,inside),objects[i]);
  }
  assert.equal(denseOriginalHit(objects, () => false),null);
});

test('topmost paint, hidden OCR and text group hit testing survive the dense path', () => {
  const a = paths(2048);
  const inside = b => b[0] <= 5 && b[2] >= 5 && b[1] <= 1 && b[3] >= 1;
  const upper = {i:2048,type:2,b:[2,0,20,6]}; a.push(upper);
  assert.equal(denseOriginalHit(a,inside), upper);
  const line = {i:80,type:1,b:[0,0,10,3],invisible:true};
  const lineFor = (_,o) => o.i===80 ? line : null;
  const b = a.slice();
  assert.equal(denseOriginalHit(b,inside,lineFor), b[80]);
  assert.equal(denseOriginalHit(b,inside,lineFor,true), b[80]);
  assert.equal(denseOriginalHit(a,inside,undefined,true), null);
});

test('one hover outline switches between annotation and path without a stale ID', () => {
  const el={style:{},dataset:{}}, rect={l:.25,t:.125,w:.50,h:.75};
  positionOriginalOutline(el,{isA:true,a:4},rect);
  assert.deepEqual(el.dataset,{a:4});
  positionOriginalOutline(el,{i:7},rect);
  assert.deepEqual(el.dataset,{i:7});
  assert.equal(el.style.top,'12.5%');
  assert.equal(el.style.width,'50%');
  const css=readFileSync(new URL('../../src/styles/editors.css',import.meta.url),'utf8');
  assert.doesNotMatch(css,/\.pageWrap:has\([^)]*inlineLineEditor[^)]*\)\s*>\s*\.origGhost/);
});
