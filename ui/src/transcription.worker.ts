/// <reference types="vite/client" />
import * as tf from '@tensorflow/tfjs';
import { BasicPitch, outputToNotesPoly } from '@spotify/basic-pitch';
import graph from '@spotify/basic-pitch/model/model.json?raw';
import weights from '@spotify/basic-pitch/model/group1-shard1of1.bin?url&inline';
import { pulseTempo } from './pulse';
import { appendBlock } from './blocks';
import { setWasmPaths } from '@tensorflow/tfjs-backend-wasm';
import plain from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm.wasm?url&inline';
import simd from '@tensorflow/tfjs-backend-wasm/dist/tfjs-backend-wasm-simd.wasm?url&inline';
import type { Detection } from './transcription';

// Both the network and its weights ship inside the app. No model URL or remote inference.
async function detect(samples:Float32Array) {
  // No remote binaries or cross-origin isolation required in the embedded browser.
  const binary=(url:string)=>url.startsWith('data:')?URL.createObjectURL(new Blob([
    Uint8Array.from(atob(url.split(',')[1]),c=>c.charCodeAt(0))
  ],{type:'application/wasm'})):url;
  const fast=binary(simd);
  tf.env().set('WASM_HAS_MULTITHREAD_SUPPORT',false);
  setWasmPaths({'tfjs-backend-wasm.wasm':binary(plain),'tfjs-backend-wasm-simd.wasm':fast,
    'tfjs-backend-wasm-threaded-simd.wasm':fast});
  if(!await tf.setBackend('wasm').catch(()=>false))await tf.setBackend('cpu');
  await tf.ready();
  const { modelTopology, weightsManifest } = JSON.parse(graph);
  const weightData = weights.startsWith('data:')
    ? Uint8Array.from(atob(weights.split(',')[1]), c => c.charCodeAt(0)).buffer
    : await (await fetch(new URL(weights,self.location.href))).arrayBuffer();
  const model = await tf.loadGraphModel(tf.io.fromMemory({
    modelTopology, weightSpecs: weightsManifest[0].weights, weightData
  }));
  const detector = new BasicPitch(Promise.resolve(model));
  const notes:Detection[]=[];
  // Basic Pitch expects 2 seconds less one FFT hop, with 30 shared frames.
  // Frame by hand so the WASM backend doesn't need tf.signal.frame.
  const rate=22050, windowSize=2*rate-256, pad=15*256, hop=windowSize-2*pad;
  const frames:number[][]=[], onsets:number[][]=[];
  const secondsPerFrame=hop/(142*rate);
  const total=Math.ceil(samples.length/hop*142);
  const block=1032, context=86;
  let base=0, next=0;
  for(let pos=0;pos<samples.length;pos+=hop){
    const input=new Float32Array(windowSize);
    input.set(samples.subarray(Math.max(0,pos-pad),pos-pad+windowSize),Math.max(0,pad-pos));
    tf.engine().startScope();
    try {
      const [f,o]=await detector.evaluateSingleFrame(tf.tensor3d(input,[1,windowSize,1]),0);
      frames.push(...detector.unwrapOutput(f).arraySync());
      onsets.push(...detector.unwrapOutput(o).arraySync());
    } finally {tf.engine().endScope();}
    // Bound the polyphonic decoder's working set, keeping context on both sides.
    while(next<total && base+frames.length>=Math.min(total,next+block+context)){
      const count=Math.min(total,next+block+context)-base;
      const raw=outputToNotesPoly(frames.slice(0,count).map(r=>r.slice()),onsets.slice(0,count),0.5,0.3,5,true,1550,42,true);
      const events=raw.map(n=>({
        pitch:n.pitchMidi,time:(base+n.startFrame)*secondsPerFrame,
        duration:n.durationFrames*secondsPerFrame,strength:n.amplitude
      })).sort((a,b)=>a.time-b.time);
      appendBlock(notes,events,next*secondsPerFrame,Math.min(samples.length/rate,(next+block)*secondsPerFrame));
      next+=block;
      const drop=next-context-base;
      frames.splice(0,drop);onsets.splice(0,drop);base+=drop;
    }
    self.postMessage({progress:Math.min(1,(pos+hop)/samples.length)});
  }
  self.postMessage({notes,tempo:pulseTempo(samples)});
}

self.onmessage=({data}:MessageEvent<Float32Array>)=>{
  detect(data).catch(e=>self.postMessage({error:e.message || 'Could not analyze the recording.'}));
};
