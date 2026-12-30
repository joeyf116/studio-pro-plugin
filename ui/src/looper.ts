import type {Bridge} from './bridge';
import './looper.css';

type Layer = {name:string; mute:boolean; solo:boolean; volume:number; pan:number; peaks:number[]};
export type DeckState = {phase:number; count:number; position:number; free:boolean; intro:boolean; undo:boolean; redo:boolean;
  layers?:Layer[]; note:string; label:string};
type Bar = {start:number; end:number; beats:number[]};

// Times here are unscaled score seconds. The native engine converts every
// boundary to samples once, using the actual device rate and practice speed.
export function loopGrid(bars:Bar[], first:number, last:number, count:number, roll:boolean) {
  const start=bars[first].start, end=bars[last].end;
  const beats:(number|boolean)[]=[];
  const preRoll=roll && first>=count && bars[first-count].start>=0;
  if(!preRoll) {
    const bar=bars[first], step=bar.end-bar.start;
    for(let i=count;i>0;i--)
      bar.beats.forEach((t,j)=>beats.push(t-start-i*step,j===0));
  }
  for(let i=preRoll?first-count:first;i<=last;i++)
    bars[i].beats.forEach((t,j)=>beats.push(t-start,j===0));
  let countDuration=0;
  for(let i=0;i<count;i++) {
    const bar=bars[last-i%(last-first+1)];
    countDuration+=bar.end-bar.start;
  }
  return {start,duration:end-start,beats,countDuration,preRoll};
}

export function setupLooper(bridge:Bridge, range:()=>{bars:Bar[];first:number;last:number;label:string;speed:number}|null,
  restore:(from:number,to:number,speed:number)=>void, muted:()=>boolean) {
  const button=document.getElementById('looper') as HTMLButtonElement;
  const panel=document.getElementById('loop-deck')!;
  panel.innerHTML=`
    <div class="lp-row">
      <select aria-label="Loop source" data-mode><option value="tab">Tab loop</option><option value="free">Free loop</option></select>
      <strong data-range></strong>
      <span data-free hidden>
        <label><input data-bpm type="number" min="35" max="260" value="90"> BPM</label>
        <label><input data-bars type="number" min="1" max="32" value="4"> bars · 4/4</label>
        <label><input type="checkbox" data-click checked> Click</label>
      </span>
      <label>Count-in <select data-count><option value="0">Off</option><option value="1">1 bar</option><option value="2" selected>2 bars</option><option value="3">3 bars</option><option value="4">4 bars</option></select></label>
      <label data-roll-label title="Hear the preceding bars on the first pass. Falls back to clicks at the beginning."><input type="checkbox" data-roll> Song pre-roll</label>
      <label>After pass <select data-after><option value="loop">Loop</option><option value="stop">Stop</option><option value="continuous">Continuous overdub</option></select></label>
      <button data-close aria-label="Collapse looper">×</button>
    </div>
    <div class="lp-row">
      <button data-record class="primary">Record loop</button><button data-play>Play loop</button><button data-stop>Stop</button>
      <strong data-state role="status"></strong>
      <progress data-progress max="1" value="0" aria-label="Loop position"></progress>
      <button data-undo>Undo</button><button data-redo>Redo</button>
    </div>
    <div data-list></div>
    <div class="lp-row lp-foot"><span data-hint></span><button data-restore hidden>Restore timing</button><button data-clear>Clear</button><button data-save>Save loop</button><button data-export>Export WAV</button></div>
    <dialog data-confirm><h3>Clear all loop layers?</h3><p>Export a WAV first if you want to keep the recording.</p>
      <button data-cancel>Cancel</button> <button data-remove>Clear layers</button></dialog>`;
  const el=<T extends HTMLElement=HTMLButtonElement>(name:string)=>panel.querySelector<T>('[data-'+name+']')!;
  const mode=el<HTMLSelectElement>('mode'), count=el<HTMLSelectElement>('count'), after=el<HTMLSelectElement>('after');
  const bars=el<HTMLInputElement>('bars'), bpm=el<HTMLInputElement>('bpm'), click=el<HTMLInputElement>('click');
  const roll=el<HTMLInputElement>('roll'), hint=el('hint'), list=el('list'), status=el('state');
  const confirm=el<HTMLDialogElement>('confirm');
  const badge=document.createElement('strong');
  badge.id='lp-cue';
  badge.hidden=true;
  document.getElementById('viewport')!.append(badge);
  let song='', free=false, layers:Layer[]=[], active=false, revision='', message='';
  const send=(op:string, params:object={})=>bridge.practice({cmd:'looper',op,free,...params});
  function select() {
    free=mode.value==='free';
    el('free').hidden=!free;
    el('roll-label').hidden=free;
    layers=[]; list.replaceChildren(); message='';revision='';
    send('open');
  }
  function toggle() {
    panel.hidden=!panel.hidden;
    button.setAttribute('aria-expanded',String(!panel.hidden));
    if(!panel.hidden && !active)select();
  }
  button.onclick=toggle;
  el('close').onclick=toggle;
  mode.onchange=select;
  function config(){
    if(!free)return range();
    if(!bpm.checkValidity()||!bars.checkValidity()||!bars.valueAsNumber||!bpm.valueAsNumber)return null;
    const step=60/bpm.valueAsNumber;
    return {first:0,last:bars.valueAsNumber-1,label:bars.value+' bars · '+bpm.value+' BPM',speed:1,
      bars:Array.from({length:bars.valueAsNumber},(_,i)=>({start:4*i*step,end:4*(i+1)*step,
        beats:[0,1,2,3].map(b=>(4*i+b)*step)}))};
  }
  function start(op:string,index=-1) {
    if(op==='record'&&muted())return;
    if(active){send(op,{index});return;}
    const data=config();
    if(!data)return;
    const grid=loopGrid(data.bars,data.first,data.last,Number(count.value),roll.checked&&!free);
    send(op,{...grid,index,label:data.label,speed:data.speed,after:after.value,click:click.checked});
  }
  el('record').onclick=()=>start('record');
  el('play').onclick=()=>start('play');
  for(const op of ['stop','undo','redo','save','export'])el(op).onclick=()=>send(op);
  el('clear').onclick=()=>confirm.showModal();
  el('cancel').onclick=()=>confirm.close();
  el('remove').onclick=()=>{confirm.close();send('clear');};
  function rows(){
    list.replaceChildren();
    layers.forEach((layer,index)=>{
      const row=document.createElement('div');
      row.className='lp-row lp-layer';
      row.innerHTML=`<input maxlength="40" aria-label="Layer ${index+1} name">
        <canvas width="288" height="32" aria-hidden="true"></canvas>
        <label>Level <input type="range" min="0" max="100"></label>
        <label>Pan <input type="range" min="-100" max="100"></label>
        <button aria-label="Mute layer ${index+1}" title="Mute">M</button>
        <button aria-label="Solo layer ${index+1}" title="Solo">S</button>
        <button title="Record a new pass in place of this layer">Replace</button>
        <button title="Export this layer without mixer changes">WAV</button>`;
      const [name,level,pan]=row.querySelectorAll('input');
      const [mute,solo,replace,wav]=row.querySelectorAll('button');
      const sync=()=>send('mix',{index,name:name.value,volume:+level.value/100,pan:+pan.value/100,
        mute:mute.ariaPressed==='true',solo:solo.ariaPressed==='true'});
      name.value=layer.name; level.value=String(Math.round(layer.volume*100)); pan.value=String(Math.round(layer.pan*100));
      mute.ariaPressed=String(layer.mute);solo.ariaPressed=String(layer.solo);
      for(const b of [mute,solo])b.onclick=()=>{b.ariaPressed=String(b.ariaPressed!=='true');sync();};
      name.onchange=sync;
      level.oninput=pan.oninput=sync;
      replace.dataset.replace='';
      replace.onclick=()=>start('record',index);
      wav.onclick=()=>send('export',{index});
      list.append(row);
      const ctx=row.querySelector('canvas')!.getContext('2d')!;
      ctx.fillStyle=getComputedStyle(button).color;
      layer.peaks.forEach((p,i)=>{const h=Math.max(1,Math.min(16,Math.sqrt(p)*20));ctx.fillRect(i*3,16-h,2,h*2);});
    });
  }
  const phases=['Playing','Armed · waiting for full count','Get ready','Recording','Finishing'];
  return {
    session(app:boolean,key:string){
      button.hidden=!app;
      if(song===key&&!panel.hidden)return;
      panel.hidden=true;
      button.setAttribute('aria-expanded','false');
      song=key; mode.value=song?'tab':'free';
      mode.options[0].disabled=!song;
      active=false;layers=[];button.textContent='Looper';badge.hidden=true;
    },
    frame(s?:DeckState){
      if(!s||s.free!==free)return;
      active=s.phase>=0;
      if(s.layers){
        const next=JSON.stringify(s.layers.map(l=>l.peaks));
        layers=s.layers;
        if(next!==revision){rows();revision=next;}
      }
      const armed=s.phase>0;
      badge.hidden=!s.count;
      if(s.count && badge.textContent!==String(s.count))badge.textContent=String(s.count);
      const state=active ? phases[s.phase]+(s.count?' · '+s.count:'') : layers.length?layers.length+' / 8 layers':'Ready';
      const title=panel.hidden&&active?(s.count?'Count '+s.count:s.phase===1?'Armed':state):'Looper';
      if(button.textContent!==title)button.textContent=title;
      button.classList.toggle('lp-hot',armed);
      if(panel.hidden)return;
      if(status.textContent!==state)status.textContent=state;
      status.classList.toggle('lp-hot',armed);
      el<HTMLProgressElement>('progress').value=s.position;
      const data=config();
      const label=free?'':data?.label||'Select bars below';
      if(el('range').textContent!==label)el('range').textContent=label;
      const mismatch=!!layers.length&&s.label!==data?.label;
      const saved=s.label.match(/^Bars (\d+)–(\d+) · (\d+)%$/);
      const tempo=s.label.match(/^(\d+) bars · (\d+) BPM$/);
      el('restore').hidden=active||!mismatch||(!saved&&!tempo);
      el('restore').onclick=()=>{
        if(saved)restore(+saved[1],+saved[2],+saved[3]/100);
        if(tempo){bars.value=tempo[1];bpm.value=tempo[2];}
      };
      const text=muted()?'Unmute Guitar in the mixer and raise its level to record.':
        mismatch?'Saved loop · '+s.label+' — restore that range and speed to play.':
        s.note&&s.note!=='Saved locally' ? s.note :
        !data?'Enter From and To, then press Enter.':armed?'Stop cancels only the unfinished pass.':
        active?'Overdub counts through the final bars. Late entries wait a pass.':
        'Guitar only · '+(s.note||'Layers save locally')+' · Stop before editing timing or replacing a layer.';
      if(message!==text){hint.textContent=message=text;}
      for(const field of [mode,count,bars,bpm,roll,click,after])field.disabled=active;
      for(const b of panel.querySelectorAll<HTMLButtonElement>('[data-replace]'))b.disabled=active||mismatch||muted();
      el('record').disabled=muted()||armed||layers.length>=8||(!active&&(!data||mismatch));
      const action=layers.length?'Overdub':'Record loop';
      if(el('record').textContent!==action)el('record').textContent=action;
      el('play').disabled=active||!layers.length||mismatch;
      el('stop').disabled=!active;
      el('undo').disabled=!s.undo||armed;
      el('redo').disabled=!s.redo||armed;
      for(const op of ['clear','save','export'])el(op).disabled=!layers.length||armed;
    },
    get active(){return active;},
  };
}
