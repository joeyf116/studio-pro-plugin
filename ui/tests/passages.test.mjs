import test from 'node:test';
import assert from 'node:assert/strict';
import { sections, shiftRange } from '../src/passages.ts';

test('passages move by their inclusive width without clipping', () => {
  const a = { from: 1, to: 4 };
  const b = { from: 5, to: 8 };
  assert.deepEqual(shiftRange(a, 9, 1), b);
  assert.deepEqual(shiftRange(b, 9, -1), a);
  assert.equal(shiftRange(a, 9, -1), null);
  assert.equal(shiftRange(b, 9, 1), null);
  assert.equal(shiftRange({from: 5, to: 4}, 9, 1), null);
});

test('section boundaries preserve repeated labels and unmarked intros', () => {
  const verse = {section: {text: 'Verse'}};
  assert.deepEqual(sections([{}, verse, {}, {section: {marker: 'B'}}, verse]), [
    {name: 'Verse', from: 2, to: 3},
    {name: 'B', from: 4, to: 4},
    {name: 'Verse', from: 5, to: 5}
  ]);
  assert.deepEqual(sections([{}, {section: null}]), []);
});
