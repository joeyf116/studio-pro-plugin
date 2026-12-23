import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advance, validPlan, workload } from '../src/trainerProgress.ts';

const plan = { start: 70, target: 85, step: 10, repeats: 2, expand: false };
const first = { speed: 70, done: 0, end: 4 };

test('trainer requires all repetitions at each speed, including the exact target', () => {
  const once = advance(plan, first, 1, 10);
  assert.equal(once.done, 1);
  const faster = advance(plan, once, 1, 10);
  assert.equal(faster.speed, 80);
  const target = advance(plan, faster, 2, 10);
  assert.equal(target.speed, 85);
  assert.equal(advance(plan, target, 2, 10), null);
});

test('missed updates cannot skip speeds and expansion stops at the last bar', () => {
  assert.deepEqual(advance(plan, first, 20, 5), { speed: 80, done: 0, end: 4 });
  const expanding = { ...plan, expand: true };
  assert.deepEqual(advance(expanding, { ...first, speed: 85 }, 2, 5), { ...first, end: 5 });
  assert.equal(advance(expanding, { ...first, speed: 85, end: 5 }, 2, 5), null);
});

test('only settings supported by the transport can start a workout', () => {
  assert(validPlan(plan));
  assert(validPlan({ ...plan, start: 85 }));
  for (const change of [{ target: 65 }, { start: 27 }, { step: 0 }, { repeats: 1.5 }, { repeats: 21 }])
    assert(!validPlan({ ...plan, ...change }));
});

test('practice preview counts every pass through the exact target and added bars', () => {
  const expanding = { ...plan, expand: true };
  let round = first;
  let completed = 0;
  while (round) {
    assert.deepEqual(workload(expanding, 4, 6, round), { total: 18, completed });
    completed++;
    round = advance(expanding, round, 1, 6);
  }
  assert.equal(completed, 18);
});

test('single speed plan counts only the selected repetitions', () => {
  assert.deepEqual(workload({...plan, target:70}, 1, 100), {total:2, completed:0});
});
