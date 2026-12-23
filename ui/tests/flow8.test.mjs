import { test } from 'node:test';
import assert from 'node:assert/strict';
import { controls, display } from '../src/flow8Map.ts';

test('analog strips expose sends and processing, phantom only on inputs 1 and 2',()=>{
  for(let ch=1;ch<=7;ch++){
    const cc = controls(ch).map(c=>c.cc);
    assert.equal(cc.includes(12),ch<=2);
    for(const n of [8,9,11]) assert.equal(cc.includes(n),ch!==7);
    for(const n of [1,2,3,4,5,6,7,10,14,15,16,17]) assert.ok(cc.includes(n));
    assert.ok(controls(ch).every(c=>c.channel===ch));
  }
});
test('bus and FX channel boundaries',()=>{
  for(const ch of [8,9,10]){
    const rows=controls(ch);
    assert.equal(rows.filter(r=>r.kind==='eq').length,9);
    assert.equal(rows.some(r=>r.cc===10),ch===8);
  }
  for(const ch of [11,12]) assert.deepEqual(controls(ch).map(c=>c.cc),[7]);
  assert.deepEqual(controls(13),[]);
  assert.deepEqual(controls(15).map(c=>[c.channel,c.cc]),[[15,-1],[12,7],[15,1],[15,2],[16,-2],[16,1]]);
  assert.deepEqual(controls(16).map(c=>c.cc),[-1]);
});
test('MIDI boundary values and centre detents',()=>{
  assert.equal(display('level',0),'Off');
  assert.equal(display('level',1),'-70.0 dB');
  assert.equal(display('level',127),'+10.0 dB');
  assert.equal(display('pan',64),'Center');
  assert.equal(display('eq',64),'0.0 dB');
  assert.equal(display('cut',127),'600 Hz');
  assert.equal(display('limit',0),'-30.0 dB');
  assert.equal(display('gain',127),'+60.0 dB');
});
