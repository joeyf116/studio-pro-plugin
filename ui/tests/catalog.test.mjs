import test from 'node:test';
import assert from 'node:assert/strict';
import { catalog, timing } from '../src/catalog.ts';

const lead = {title:'Intro', artist:'Zephyr', contributor:'Sam', instruments:'Guitar, Bass', tuning:'D A D G B E',
  difficulty:'Easy', capo:2, audio_size:4500000, youtube:'abcdefghijk', created_at:'2026-05-08'};
const solo = {...lead, title:'Solo', artist:'April', instruments:'Guitar', tuning:'E A D G B E', difficulty:'Advanced',
  capo:0, audio_size:0, youtube:'', created_at:'2026-06-02'};
const songs=[lead,solo];

test('search matches words across title, contributor and artist',()=>{
  assert.deepEqual(catalog(songs,'SAM zeph intro',{},'Recent'),[lead]);
});
test('instrument, tuning, difficulty, capo and attachments combine',()=>{
  for(const media of ['Backing','YouTube'])
    assert.deepEqual(catalog(songs,'',{instrument:'Bass',level:'Easy',capo:'With capo',tuning:lead.tuning,media},'Recent'),[lead]);
  assert.deepEqual(catalog(songs,'',{instrument:'Bass',capo:'No capo'},'Title'),[]);
});
test('sorting does not mutate the catalog',()=>{
  assert.deepEqual(catalog(songs,'',{},'Artist'),[solo,lead]);
  assert.deepEqual(catalog(songs,'',{},'Title'),[lead,solo]);
  assert.deepEqual(catalog(songs,'',{},'Recent'),[solo,lead]);
  assert.equal(songs[0],lead);
});
test('video metadata only transfers bounded numeric timing points',()=>{
  assert.deepEqual(timing([{s:1,v:0.3,extra:'ignore'}]),[{s:1,v:0.3}]);
  for(const bad of [null,{},[null],[{s:0,v:Infinity}],[{s:'0',v:1}]]) assert.throws(()=>timing(bad));
});


test('practice search finds named passages and excludes bare tabs',()=>{
  const practice={...lead,drills:[{name:'Bridge run'}]};
  assert.deepEqual(catalog([practice,solo],'bridge sam',{practice:'Saved passages'},'Title'),[practice]);
  assert.deepEqual(catalog([practice,solo],'',{practice:'Saved passages'},'Title'),[practice]);
});
