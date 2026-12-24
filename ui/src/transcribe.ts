import {fullMixLead,cleanDetections,arrange,estimateTempo,guitarPro,pitchName,tunings,type Detection,type TabNote} from './transcription';
import {wave,openDraft} from './draftAudio';
import {encode, native as transfer} from './localFiles';
import {base64ToBytes,type Session} from './bridge';
import PitchWorker from './transcription.worker?worker&inline';
import license from '@spotify/basic-pitch/LICENSE?raw';
import './transcribe.css';

const dialog=document.createElement('dialog');
dialog.id='transcribe';
dialog.setAttribute('aria-labelledby','transcribe-title');
dialog.innerHTML=`
  <header><h2 id="transcribe-title">Transcribe audio</h2><button data-close>Close</button></header>
  <p>Local processing · Best with an isolated guitar. A full mix may include notes from other instruments.</p>
  <div class="draft-row"><button data-choose>Choose recording…</button><button data-backing hidden>Use current backing</button><strong data-track>WAV, MP3 or FLAC</strong></div>
  <input type="file" hidden aria-label="Choose recording" accept="audio/*,.wav,.mp3,.flac,.ogg,.m4a">
  <fieldset data-range hidden>
    <canvas width="1440" height="136" title="Drag to select the passage. You can also enter the start and end below." aria-label="Recording waveform"></canvas>
    <div class="draft-row">
      <label>Start (s)<input data-start type="number" min="0" step="0.01"></label>
      <label>End (s)<input data-end type="number" min="0" step="0.01"></label>
      <button data-whole>Whole track</button><button data-listen>Listen</button>
      <button data-run class="primary">Transcribe selection</button>
    </div>
  </fieldset>
  <div class="draft-row"><p role="status"></p><button data-stop hidden>Cancel analysis</button></div>
  <section data-result hidden>
    <div class="draft-row">
      <label>Tempo (4/4)<input data-bpm type="number" min="30" max="300" value="120"></label>
      <label>Tuning<select data-tuning></select></label>
      <label>Part<select data-part><option>Guitar with chords</option><option>Single-note lead</option><option>Full mix · lead guitar</option></select></label>
      <label><input type="checkbox" data-clean checked> Filter overtones</label>
      <button data-apply>Rebuild tab</button>
    </div>
    <div class="draft-row">
      <strong data-summary></strong><label><input type="checkbox" data-review> Needs review</label>
      <button data-add>Add note</button><button data-undo>Undo</button>
    </div>
    <p>Position and length use sixteenths. String 1 is highest. Hear plays the surrounding recording.</p>
    <div class="draft-table"><table><thead><tr><th>Bar</th><th>Position</th><th>Length</th><th>String</th><th>Fret</th><th>Pitch</th><th>Check</th></tr></thead><tbody></tbody></table></div>
    <div class="draft-row"><button data-prev>Previous</button><span data-page></span><button data-next>Next</button></div>
    <footer><button data-export>Save Guitar Pro…</button><button data-open class="primary">Practice with recording</button></footer>
  </section>
  <details><summary>About local transcription</summary>
    <p>Spotify Basic Pitch and TensorFlow.js run on this device. Audio stays local. This is a constant-tempo draft. Rebuild after changing tempo, tuning or part. The .gp file contains notation only.</p>
    <pre></pre>
  </details>`;
document.body.append(dialog);
const get=<T extends HTMLElement=HTMLElement>(selector:string)=>dialog.querySelector<T>(selector)!;
const input=(key:string)=>get<HTMLInputElement>('[data-'+key+']');
const status=(message:string)=>{get('[role=status]').textContent=message;};
const start=input('start'), end=input('end'), bpm=input('bpm'), file=get<HTMLInputElement>('[type=file]');
const tuning=get<HTMLSelectElement>('[data-tuning]'),part=get<HTMLSelectElement>('[data-part]');
const canvas=get<HTMLCanvasElement>('canvas'),range=get<HTMLFieldSetElement>('fieldset');
const result=get('section'),review=input('review');
get('pre').textContent='Basic Pitch © 2022 Spotify AB · TensorFlow.js © Google LLC\n'+license;
const native=!!window.__JUCE__;
input('open').hidden=!native;
for(const name of Object.keys(tunings))tuning.add(new Option(name,name));
let audio:AudioBuffer|undefined, title='', player:AudioBufferSourceNode|undefined, context:AudioContext|undefined;
let generation=0;
let worker:Worker|undefined, opening=false, loading=false, edited=false;
let detections:Detection[]=[], notes:TabNote[]=[], history:(()=>void)[]=[], page=0, applied='';
const pageSize=16;
const config=()=>JSON.stringify({tempo:bpm.value,tuning:tuning.value,part:part.value,clean:input('clean').checked});
const key=()=>tunings[tuning.value];
const duration=()=>end.valueAsNumber-start.valueAsNumber;
const stop=()=>{player?.stop();player=undefined;input('listen').textContent='Listen';};
function play(from:number,to:number){
  stop();
  if(!audio||to<=from)return;
  context??=new AudioContext();
  void context.resume();
  const source=context.createBufferSource();
  source.buffer=audio;
  source.connect(context.destination);
  source.onended=()=>{if(player===source){player=undefined;input('listen').textContent='Listen';}};
  source.start(0,from,to-from);
  player=source;
  input('listen').textContent='Stop';
}
function busy(){
  file.disabled=opening||loading||!!worker;
  input('choose').disabled=input('backing').disabled=file.disabled;
  range.disabled=opening||loading||!!worker;
  input('stop').hidden=!worker;
  input('close').disabled=opening;
  result.inert=opening||loading;
}
function cancel(){
  worker?.terminate();worker=undefined;busy();
}
function draw(){
  if(!audio)return;
  const c=canvas.getContext('2d')!, w=canvas.width,h=canvas.height;
  const css=getComputedStyle(dialog);
  c.clearRect(0,0,w,h);
  c.fillStyle=css.getPropertyValue('--muted');
  const data=audio.getChannelData(0), step=data.length/w;
  for(let x=0;x<w;x++){
    let peak=0;
    for(let i=Math.floor(x*step);i<(x+1)*step;i+=Math.max(1,Math.floor(step/80)))peak=Math.max(peak,Math.abs(data[i]||0));
    c.fillRect(x,h*(1-peak)/2,1,Math.max(1,h*peak));
  }
  const scale=w/audio.duration;
  c.fillStyle=css.getPropertyValue('--accent');
  c.globalAlpha=0.32;
  c.fillRect(scale*start.valueAsNumber,0,scale*duration(),h);
  c.globalAlpha=1;
}
function reset(){
  stop();notes=[];history=[];detections=[];edited=false;result.hidden=true;
  draw();status('Select 1 second to 6 minutes. Start at the first beat for the closest alignment.');
}
function valid(){
  if(!audio||!(start.valueAsNumber>=0&&end.valueAsNumber<=audio.duration+0.001&&duration()>=1&&duration()<=360)){
    status('Choose 1–360 seconds within the recording.');return false;
  }
  return true;
}
input('choose').onclick=()=>{file.value='';file.click();};
file.onchange=()=>{
  const selected=file.files?.[0];
  if(!selected)return;
  if(selected.size>200*1024*1024)return status('Select a file up to 200 MB.');
  void load(selected.name,()=>selected.arrayBuffer());
};
async function load(name:string, read:(active:()=>boolean)=>Promise<ArrayBuffer>){
  if(!discard())return;
  const token=++generation;
  const active=()=>token===generation&&dialog.open;
  loading=true;busy();stop();
  status('Decoding on this device…');
  try{
    const decoded=await new OfflineAudioContext(2,1,44100).decodeAudioData(await read(active));
    if(!active())return;
    if(decoded.duration<1)throw Error('Choose a recording at least one second long.');
    audio=decoded;get('[data-track]').textContent=name+' · '+audio.duration.toFixed(1)+' s';
    title=(name.replace(/\.[^.]+$/,'').slice(0,100)||'Guitar')+' – draft';
    end.max=start.max=String(Math.floor(audio.duration*100)/100);
    range.hidden=false;
    start.value='0';end.value=String(Math.min(360,Number(end.max)));
    reset();
  }catch(e){if(active())status(e instanceof DOMException?'Cannot decode this file. Try a WAV or MP3 recording.':(e as Error).message);}
  finally{if(token===generation){loading=false;busy();}}
};
function discard(){return !edited||window.confirm('Discard your edits to this draft?');}
let drag:number|undefined;
const position=(e:PointerEvent)=>{
  const rect=canvas.getBoundingClientRect();
  return Math.max(0,Math.min(1,(e.clientX-rect.left)/rect.width))*Number(end.max);
};
canvas.onpointerdown=e=>{
  if(range.disabled||!audio||!discard())return;
  drag=position(e);canvas.setPointerCapture(e.pointerId);
};
canvas.onpointermove=e=>{
  if(drag===undefined)return;
  const t=position(e);
  start.value=Math.min(t,drag).toFixed(2);end.value=Math.max(t,drag).toFixed(2);
  reset();
};
canvas.onpointerup=canvas.onpointercancel=()=>{drag=undefined;};
for(const field of [start,end]){
  field.onfocus=()=>{field.defaultValue=field.value;};
  field.onchange=()=>{if(discard())reset();else field.value=field.defaultValue;};
}
input('whole').onclick=()=>{if(discard()){start.value='0';end.value=end.max;reset();}};
input('listen').onclick=()=>{if(player)stop();else if(valid())play(start.valueAsNumber,end.valueAsNumber);};
input('stop').onclick=()=>{cancel();status('Analysis canceled.');};
input('run').onclick=async()=>{
  if(!audio||!valid()||!discard())return;
  reset();status('Preparing recording…');
  try{
    const job=worker=new PitchWorker();
    busy();
    job.onerror=e=>{if(worker!==job)return;cancel();status('Analysis failed. '+e.message);};
    job.onmessage=({data})=>{
      if(worker!==job)return;
      if(data.error){cancel();status(data.error);return;}
      if(!data.notes){status('Analyzing locally · '+Math.round(data.progress*100)+'%');return;}
      cancel();detections=data.notes;
      if(!detections.length)return status('No guitar notes detected. Try a clearer recording or another selection.');
      const tempo=data.tempo??estimateTempo(cleanDetections(detections));
      bpm.value=String(tempo||120);
      review.checked=false;
      rebuild();
      status((tempo?'Estimated '+tempo+' bpm.':'Tempo uncertain. Starting at 120 bpm.')+' For a band recording, try Full mix · lead guitar and rebuild.');
    };
    const mono=new OfflineAudioContext(1,Math.ceil(duration()*22050),22050);
    const source=mono.createBufferSource();source.buffer=audio;source.connect(mono.destination);
    source.start(0,start.valueAsNumber,duration());
    const samples=(await mono.startRendering()).getChannelData(0).slice();
    if(worker===job)job.postMessage(samples,[samples.buffer]);
  }catch(e){cancel();status((e as Error).message);}
};
function rebuild(){
  const events=input('clean').checked?cleanDetections(detections):detections;
  notes=arrange(part.selectedIndex===2?fullMixLead(events):events,key(),bpm.valueAsNumber,duration(),part.selectedIndex!==0);
  get('.draft-table').inert=false;applied=config();history=[];edited=false;page=0;result.hidden=false;
  render();
}
input('apply').onclick=()=>{
  if(!bpm.reportValidity()||!bpm.value||!discard())return;
  rebuild();status('Tab rebuilt from the local analysis.');
};
function remember(undo:()=>void){
  if(history.length>=20)history.shift();
  history.push(undo);edited=true;
}
function ready(){
  if(config()===applied)return true;
  status('Rebuild tab to apply changes. This replaces manual edits.');return false;
}
function summary(){
  get('[data-summary]').textContent=notes.length+' notes · '+notes.filter(n=>n.review).length+' to review';
}
function render(){
  const visible=notes.filter(n=>!review.checked||n.review);
  page=Math.max(0,Math.min(page,Math.ceil(visible.length/pageSize)-1));
  const rows=get('tbody');rows.replaceChildren();
  summary();
  input('prev').disabled=!page;
  input('next').disabled=(page+1)*pageSize>=visible.length;
  input('undo').disabled=!history.length;
  get('[data-page]').textContent=visible.length?'Page '+(page+1)+' of '+Math.ceil(visible.length/pageSize):'No matching notes';
  for(const note of visible.slice(page*pageSize,(page+1)*pageSize)){
    const tr=document.createElement('tr');
    const cell=()=>tr.appendChild(document.createElement('td'));
    function field(label:string,value:number,min:number,max:number,change:(v:number)=>void){
      const el=document.createElement('input');
      el.type='number';el.value=String(value);el.min=String(min);el.max=String(max);el.required=true;
      el.setAttribute('aria-label',label);
      el.onchange=()=>{
        if(!el.reportValidity()||!ready()){el.value=String(value);return;}
        const before={...note};
        remember(()=>Object.assign(note,before));value=el.valueAsNumber;change(value);note.review=false;
        pitch.textContent=pitchName(key()[note.string-1]+note.fret);
        input('undo').disabled=false;
        summary();
      };
      cell().append(el);
    }
    field('Bar',Math.floor(note.tick/16)+1,1,3000,v=>note.tick=(v-1)*16+note.tick%16);
    field('Position',note.tick%16+1,1,16,v=>note.tick=Math.floor(note.tick/16)*16+v-1);
    field('Length',note.length,1,256,v=>note.length=v);
    field('String',note.string,1,key().length,v=>note.string=v);
    field('Fret',note.fret,0,24,v=>note.fret=v);
    const pitch=cell();
    pitch.textContent=pitchName(key()[note.string-1]+note.fret)+(note.review?' ?':'');
    const actions=cell();
    const action=(text:string,fn:()=>void)=>{
      const b=document.createElement('button');b.textContent=text;b.onclick=fn;actions.append(b);
    };
    action('Hear',()=>{
      const at=start.valueAsNumber+note.tick*15/bpm.valueAsNumber;
      play(Math.max(start.valueAsNumber,at-0.25),Math.min(end.valueAsNumber,at+note.length*15/bpm.valueAsNumber+0.25));
    });
    action('Delete',()=>{const i=notes.indexOf(note);remember(()=>notes.splice(i,0,note));notes.splice(i,1);render();});
    rows.append(tr);
  }
}
for(const el of [bpm,tuning,part,input('clean')])el.oninput=()=>{
  get('.draft-table').inert=config()!==applied;
  if(ready())status('');
};
input('apply').addEventListener('click',()=>{get('.draft-table').inert=config()!==applied;});
review.onchange=()=>{if(!ready()){review.checked=!review.checked;return;}page=0;render();};
input('prev').onclick=()=>{if(!ready())return;page--;render();};
input('next').onclick=()=>{if(!ready())return;page++;render();};
input('undo').onclick=()=>{if(history.length){if(!ready())return;history.pop()!();render();}};
input('add').onclick=()=>{
  if(!ready())return;
  remember(()=>notes.pop());review.checked=false;
  const last=notes.at(-1);
  notes.push({tick:last?last.tick+last.length:0,length:2,string:1,fret:0,review:true});
  page=Math.floor((notes.length-1)/pageSize);render();
  get('tbody tr:last-child input').focus();
};
async function finish(open:boolean){
  if(!ready())return;
  stop();
  try{
    const bytes=guitarPro(notes,key(),bpm.valueAsNumber,title,duration());
    const name=title+'.gp';
    if(open){
      opening=true;busy();
      if(await openDraft(name,bytes,wave(audio!,start.valueAsNumber,end.valueAsNumber),status)){
        edited=false;
        status('Practice copy opened. You can still edit or export this draft.');
        dialog.close();
      }
      else status('Kept the existing session.');
    }else if(native){
      window.__JUCE__!.backend.emitEvent('saveGuitarPro',{name,data:encode(bytes)});
    }else{
      const link=document.createElement('a');
      link.href=URL.createObjectURL(new Blob([new Uint8Array(bytes)]));
      link.download=name;link.click();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
    }
  }catch(e){status((e as Error).message);}
  finally{opening=false;busy();}
}
input('open').onclick=()=>finish(true);
input('export').onclick=()=>finish(false);
input('close').onclick=()=>dialog.close();
dialog.oncancel=e=>{if(opening)e.preventDefault();};
dialog.onclose=()=>{generation++;loading=false;stop();cancel();void context?.close();context=undefined;};
export function transcribe(session?:Session){
  const backing=input('backing');
  const id=session?.libraryId;
  backing.hidden=!native||!id||!session?.hasBackingTrack;
  const name=session?.backingTrack?.split(/[\\/]/).pop()||'Backing';
  backing.title=name;
  backing.onclick=()=>load(name,async active=>{
    let bytes:Uint8Array<ArrayBuffer>|undefined;
    let offset=0;
    do{
      if(!active())throw Error('Canceled.');
      const part=await transfer('read',{song:id,offset});
      if(!active())throw Error('Canceled.');
      if(!bytes)bytes=new Uint8Array(part.size);
      const next=base64ToBytes(part.data);
      if(!next.length || bytes.length!==part.size)throw Error('Backing recording changed. Try again.');
      bytes.set(next,offset);
      offset+=next.length;
      status('Reading backing · '+Math.round(100*offset/part.size)+'%');
    }while(offset<bytes.length);
    return bytes.buffer;
  });
  dialog.showModal();
  draw();
}
