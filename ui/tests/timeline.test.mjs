import { test } from 'node:test';
import assert from 'node:assert/strict';
import { upperBound } from '../src/timeline.ts';

test('tempo changes take effect at the exact tick, including duplicate entries', () => {
  const points = [0, 960, 960, 1920].map(tick => ({ tick }));
  assert.equal(upperBound([], 'tick', 0), 0);
  for (const tick of [-1, 0, 959.99, 960, 961, 1920, 2000]) {
    assert.equal(upperBound(points, 'tick', tick), points.filter(p => p.tick <= tick).length);
  }
});

test('playback order follows bar ends even when the score repeats', () => {
  const bars = Array.from({ length: 16384 }, (_, i) => ({ index: i % 8, end: (i + 1) * 3840 }));
  for (const tick of [0, 3839, 3840, 30720, 40000001, bars.at(-1).end]) {
    const i = bars.findIndex(b => tick < b.end);
    assert.equal(upperBound(bars, 'end', tick), i < 0 ? bars.length : i);
  }
});
