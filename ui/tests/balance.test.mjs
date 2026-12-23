import test from 'node:test';
import assert from 'node:assert/strict';
import { balanceSources, trim } from '../src/balance.ts';
const unity = {inputGain:1, synthGain:1, volume:1, masterGain:1};

test('a hot backing track leaves quiet guitar and tab untouched', () => {
  assert.deepEqual(balanceSources(unity,{guitar:0.25, tab:0.13, backing:2}), {...unity, volume:0.1});
});
test('silence never boosts or unmutes any source', () => {
  const original = {...unity, inputGain:0, volume:0.32};
  assert.deepEqual(balanceSources(original,{guitar:0,tab:0,backing:0}),original);
});
test('hot guitar and tab are trimmed independently before the master', () => {
  assert.deepEqual(balanceSources(unity,{guitar:2,tab:1,backing:0}),{...unity,inputGain:0.25,synthGain:0.4});
});
test('master reduces summed overload and leaves quiet mixes alone', () => {
  assert.equal(trim(1,1.58,0.79),0.5);
  assert.equal(trim(0.8,0.2,0.79),0.8);
});
