import {pulseTempo} from '../src/pulse.ts';
import {appendBlock} from '../src/blocks.ts';
import test from 'node:test';
import assert from 'node:assert/strict';
import * as at from '@coderline/alphatab';
import {arrange,fullMixLead,cleanDetections,estimateTempo,guitarPro,tunings} from '../src/transcription.ts';

const hit=(pitch,time,duration=0.38,strength=0.8)=>({time,pitch,duration,strength});
function roundTrip(notes,tuning,bpm=120){
  const bytes=guitarPro(notes,tuning,bpm,'Lead "take"');
  return at.importer.ScoreLoader.loadScoreFromBytes(bytes,new at.Settings());
}
test('tempo estimate rejects insufficient data and groups chord attacks',()=>{
  assert.equal(estimateTempo([]),null);
  for(const bpm of [74,100,120,167]){
    const events=Array.from({length:16},(_,i)=>[hit(52,i*60/bpm),hit(59,i*60/bpm+0.02)]).flat();
    assert.equal(estimateTempo(events),bpm);
  }
});
test('weak precursors and overtones are filtered without losing octave chords or repeated notes',()=>{
  const phrase=[hit(40,0),hit(52,0.04,0.3,0.33),hit(45,0.41,0.08,0.3),hit(45,0.5),hit(57,0.51),hit(45,0.75,0.1)];
  assert.deepEqual(cleanDetections(phrase).map(n=>n.pitch),[40,45,57,45]);
});
test('all tuning presets round-trip in Guitar Pro, including the lowest open string',()=>{
  for(const tuning of Object.values(tunings)){
    const notes=arrange([hit(tuning.at(-1),0)],tuning,120,1,false);
    const score=roundTrip(notes,tuning);
    assert.equal(score.tempo,120);
    const staff=score.tracks[0].staves[0];
    assert.deepEqual([...staff.tuning],tuning);
    const first=staff.bars[0].voices[0].beats[0].notes[0];
    assert.equal(first.fret,0);
    assert.equal(first.realValue,tuning.at(-1));
  }
});
test('chords have unique strings and ringing notes stay tied across bar lines',()=>{
  const t=tunings.Standard;
  const notes=arrange([hit(40,1.75,0.75),hit(47,1.75,0.25),hit(52,1.75,0.5)],t,120,3,false);
  assert.equal(new Set(notes.map(n=>n.string)).size,3);
  const bars=roundTrip(notes,t).tracks[0].staves[0].bars;
  assert.equal(bars.length,2);
  for(const bar of bars)assert.equal(bar.voices[0].beats.reduce((v,b)=>v+b.playbackDuration,0),3840);
  assert.deepEqual(bars[1].voices[0].beats[0].notes.map(n=>n.realValue).sort(),[40,52]);
  assert(bars[1].voices[0].beats[0].notes.every(n=>n.isTieDestination));
});
test('lead chooses one playable note, truncates overlaps and keeps leading silence',()=>{
  const notes=arrange([hit(24,0),hit(64,0.5,0.9),hit(60,0.5,0.3,0.4),hit(65,1)],tunings.Standard,120,2,true);
  assert.equal(notes.length,2);
  assert.equal(notes[0].tick,4);
  assert.equal(notes[0].length,4);
  const beats=roundTrip(notes,tunings.Standard).tracks[0].staves[0].bars[0].voices[0].beats;
  assert(beats[0].isRest);
  assert.equal(beats[1].notes[0].realValue,64);
});
test('invalid edits cannot silently corrupt a score',()=>{
  const n={tick:0,string:1,fret:1,length:3};
  assert.throws(()=>roundTrip([n,n],tunings.Standard),/Overlapping/);
  assert.throws(()=>roundTrip([{...n,fret:25}],tunings.Standard),/Check/);
  assert.throws(()=>roundTrip([],tunings.Standard),/No notes/);
});

test('full mix suppresses accompaniment but keeps clear low leads',()=>{
  const notes=[hit(40,0,1,0.54),hit(64,0,1,0.54),hit(42,1,1,0.84),hit(67,2,1,0.3)];
  assert.deepEqual(fullMixLead(notes),[notes[1],notes[2]]);
});
test('held notes cross analysis boundaries without duplicating or erasing a re-pick',()=>{
  const notes=[hit(60,11,2)];
  appendBlock(notes,[hit(60,11,4),hit(60,14,1),hit(65,24)],12,24);
  assert.deepEqual(notes,[hit(60,11,3),hit(60,14,1)]);
});
test('GP export retains trailing silent bars in a recording',()=>{
  const bytes=guitarPro([{tick:0,length:1,string:1,fret:0,review:false}],tunings.Standard,120,'Rest',6);
  assert.equal(at.importer.ScoreLoader.loadScoreFromBytes(bytes,new at.Settings()).masterBars.length,3);
});

test('waveform pulse handles dense recordings and skips silence and short clips',()=>{
  const rate=22050;
  const samples=new Float32Array(rate*10);
  assert.equal(pulseTempo(samples),null);
  for(const bpm of [90,132]){
    samples.fill(0);
    for(let beat=0;beat<10*bpm/60;beat++){
      const start=Math.round(beat*rate*60/bpm);
      for(let j=0;j<2000;j++)samples[start+j]=Math.sin(j/50)*Math.exp(-j/500);
    }
    assert.equal(pulseTempo(samples),bpm);
    assert.equal(pulseTempo(samples.subarray(0,rate*4)),null);
  }
});
