import test from 'node:test';
import assert from 'node:assert/strict';
import { linkTime, parseYouTubeId } from '../src/videoLink.ts';

test('YouTube share links accept time in seconds or units', () => {
  assert.equal(linkTime('https://youtu.be/abcdefghijk?t=1m12s'), 72);
  assert.equal(linkTime('youtube.com/watch?v=abcdefghijk&t=0'), 0);
  assert.equal(linkTime('https://youtube.com/embed/abcdefghijk?start=45'), 45);
  assert.equal(linkTime('https://youtu.be/abcdefghijk#t=1h12m3s'), 4323);
});

test('absent and malformed timestamps do not replace saved sync', () => {
  for (const t of ['', '?t=-2', '?t=2seconds', '?t=999999', '?t=']) {
    assert.equal(linkTime('https://youtu.be/abcdefghijk' + t), null);
  }
});

test('video IDs come only from recognized YouTube hosts or bare IDs', () => {
  assert.equal(parseYouTubeId('https://youtube.com/shorts/abcdefghijk?t=3'), 'abcdefghijk');
  assert.equal(parseYouTubeId('abcdefghijk'), 'abcdefghijk');
  assert.equal(parseYouTubeId('https://example.org/watch?v=abcdefghijk'), null);
});
