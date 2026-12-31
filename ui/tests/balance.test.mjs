import test from 'node:test';
import assert from 'node:assert/strict';
import { balanceSources, sustained, trim } from '../src/balance.ts';
const unity = {inputGain:1, synthGain:1, volume:1, masterGain:1};

test('rests and one loud pick do not set the sustained level', () => {
  assert.equal(sustained([0, 0.001, 1]),0);
  assert.equal(sustained([...Array(90).fill(0), ...Array(16).fill(.12), .9]), .12);
});

test('a dense lead is tucked in while a dynamic guitar with the same peak keeps its attack', () => {
  const peaks = {guitar:.6, tab:0, backing:.6};
  const rms = {guitar:.22, tab:0, backing:.12};
  const dense = balanceSources(unity, peaks, rms);
  assert.equal(dense.inputGain, .61);
  assert.equal(dense.volume, 1);
  assert.deepEqual(balanceSources(unity, peaks, {...rms, guitar:.12}), unity);
});

test('two accompaniments share headroom, silence does not cause a boost', () => {
  const g = {...unity, inputGain:0, masterGain:.72};
  const peaks = {guitar:0,tab:.48,backing:.48};
  const result = balanceSources(g,peaks,{guitar:0,tab:.12,backing:.12});
  assert.deepEqual(result, {...g,synthGain:.88,volume:.88});
});

test('a hot transient is caught without readjusting the entire mix', () => {
  const result = balanceSources(unity,{guitar:1.3,tab:0,backing:.5},{guitar:.15,tab:0,backing:.08});
  assert.deepEqual(result, {...unity,inputGain:.5});
});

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
