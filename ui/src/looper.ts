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

type Source = {from:number;to:number;total:number;speed:number;title:string};
type Timing = {bars:Bar[];first:number;last:number;label:string;speed:number};

export function setupLooper(bridge:Bridge, range:(from:number,to:number,speed:number)=>Timing|null,
  restore:(from:number,to:number,speed:number)=>void, muted:()=>boolean, source:()=>Source) {
  const button=document.getElementById('looper') as HTMLButtonElement;
  const home=document.getElementById('looper-home') as HTMLButtonElement;
  const panel=document.getElementById('loop-deck') as HTMLDialogElement;
  panel.innerHTML=`
    <div class="lp-head lp-row">
      <button data-close title="Back to player (Esc)">← Player</button>
      <h1 id="looper-title">Looper</h1><span data-song></span>
      <label>Guitar in <meter data-input min="0" max="60" high="54" optimum="42" aria-label="Guitar input level"></meter></label>
    </div>
    <div class="lp-body">
      <div class="lp-stage">
        <div class="lp-setup">
          <label>Source <select data-mode><option value="tab">Tab loop</option><option value="free">Free loop</option></select></label>
          <div data-tab class="lp-row">
            <label>From bar<input required data-from type="number" min="1"></label>
            <label>To bar<input required data-to type="number" min="1"></label>
            <label>Speed %<input required data-speed type="number" min="25" max="150" step="5"></label>
          </div>
          <div data-free hidden class="lp-row">
            <label>Tempo (BPM)<input required data-bpm type="number" min="35" max="260" value="90"></label>
            <label>Bars (4/4)<input required data-bars type="number" min="1" max="32" value="4"></label>
          </div>
          <label>Count-in <select data-count><option value="0">Off</option><option value="1">1 bar</option><option value="2" selected>2 bars</option><option value="3">3 bars</option><option value="4">4 bars</option></select></label>
          <label data-roll-label title="Falls back to clicks at the start of the song"><input type="checkbox" data-roll> Play preceding bars</label>
          <label data-click-label><input type="checkbox" data-click checked> Metronome</label>
          <label>After pass <select data-after><option value="loop">Play loop</option><option value="stop">Stop</option><option value="continuous">Continuous overdub</option></select></label>
        </div>
        <div class="lp-live">
          <div class="lp-dial">
            <strong data-state role="status"></strong>
            <b data-bar></b><span data-beat></span>
          </div>
          <strong data-range></strong>
          <div class="lp-row"><button data-record class="primary" aria-keyshortcuts="R">Record loop</button><button data-play>Play loop</button><button data-stop>Stop</button></div>
          <span class="lp-keys">R to record or overdub · Esc to return to the player</span>
        </div>
      </div>
      <div class="lp-row lp-foot"><span data-hint></span><button data-restore hidden>Restore timing</button></div>
      <div class="lp-row lp-tools"><h2>Layers <span data-size></span></h2>
        <button data-undo>Undo</button><button data-redo>Redo</button>
        <button data-clear>Clear</button><button data-save>Save loop</button><button data-export>Export WAV</button>
      </div>
      <div data-list></div>
      <p data-empty>Record your first pass, then overdub to add a layer. Only your guitar is captured.</p>
    </div>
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
  const from=el<HTMLInputElement>('from'), to=el<HTMLInputElement>('to'), speed=el<HTMLInputElement>('speed');
  const fields=[mode,count,bars,bpm,roll,click,after,from,to,speed];
  const actions=['record','play','stop','undo','redo','clear','save','export'].map(name=>el(name));
  const meter=el<HTMLMeterElement>('input');
  let timing:Timing|null=null;
  function refresh(){
    timing=config();
    const data=timing;
    el('range').textContent=data?data.label+' · '+((data.bars[data.last].end-data.bars[data.first].start)/data.speed).toFixed(1)+' s':
      free?'Enter a valid tempo and length':'Check bars and speed (5% steps)';
  }
  function select() {
    free=mode.value==='free';
    el('free').hidden=el('click-label').hidden=!free;
    el('tab').hidden=el('roll-label').hidden=free;
    layers=[]; list.replaceChildren(); revision='';
    hint.textContent=message='Loading loop…';
    for(const b of actions)b.disabled=true;
    el('restore').hidden=true;
    refresh();
    send('open');
  }
  function open() {
    if(panel.open || home.hidden)return;
    const context=source();
    el('song').textContent=context.title||'No tab loaded';
    if(!active){
      mode.options[0].disabled=!context.total||!song;
      if(mode.options[0].disabled)mode.value='free';
      from.max=to.max=String(context.total);
      from.value=String(context.from);
      to.value=String(context.to);
      speed.value=String(Math.round(context.speed*100));
      select();
    }
    panel.showModal();
    badge.hidden=true;
    for(const b of [button,home])b.setAttribute('aria-expanded','true');
  }
  button.onclick=home.onclick=open;
  el('close').onclick=()=>panel.close();
  panel.onclose=()=>{
    for(const b of [button,home])b.setAttribute('aria-expanded','false');
  };
  panel.onkeydown=e=>{
    if(confirm.open||e.repeat||e.ctrlKey||e.metaKey||e.altKey||e.isComposing)return;
    if((e.target as HTMLElement).matches('input,select,textarea'))return;
    if(e.key.toLowerCase()==='r'){e.preventDefault();el('record').click();}
  };
  mode.onchange=select;
  for(const input of [bars,bpm,from,to,speed])input.oninput=refresh;
  el('restore').onclick=()=>{
    const label=el('restore').dataset.label||'';
    const saved=label.match(/^Bars (\d+)–(\d+) · (\d+)%$/);
    const tempo=label.match(/^(\d+) bars · (\d+) BPM$/);
    if(saved){from.value=saved[1];to.value=saved[2];speed.value=saved[3];}
    if(tempo){bars.value=tempo[1];bpm.value=tempo[2];}
    refresh();
  };
  function config(){
    if(!free)return [from,to,speed].every(i=>i.checkValidity())&&+to.value>=+from.value?
      range(+from.value,+to.value,+speed.value/100):null;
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
    if(!free)restore(+from.value,+to.value,data.speed);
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
        <div class="lp-wave"><canvas width="288" height="32" aria-hidden="true"></canvas></div>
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
      ctx.fillStyle=getComputedStyle(row).color;
      layer.peaks.forEach((p,i)=>{const h=Math.max(1,Math.min(16,Math.sqrt(p)*20));ctx.fillRect(i*3,16-h,2,h*2);});
    });
  }
  const phases=['Playing','Armed','Count-in','Recording','Finishing'];
  const bar=el('bar'), beat=el('beat');
  function show(node:HTMLElement,value:string){
    if(node.textContent!==value)node.textContent=value;
  }
  function dial(s:DeckState){
    const pos=Math.max(0,Math.min(1,s.position));
    panel.style.setProperty('--lp-pos',(pos*100)+'%');
    const data=timing;
    if(s.count||!data){
      show(bar,s.count?String(s.count):'–');
      show(beat,s.count?'beats left':'Set timing');
      return;
    }
    const {bars,first,last}=data;
    const start=bars[first].start;
    const now=start+pos*(bars[last].end-start);
    let i=first;
    while(i<last&&bars[i+1].start<=now)i++;
    let n=1;
    while(n<bars[i].beats.length&&bars[i].beats[n]<=now)n++;
    show(bar,String(i-first+1)+' / '+(last-first+1));
    show(beat,active?'Beat '+n+' of '+bars[i].beats.length:'Bars');
  }
  return {
    session(app:boolean,key:string){
      home.hidden=button.hidden=!app;
      if(song===key&&app)return;
      if(confirm.open)confirm.close();
      if(panel.open)panel.close();
      song=key; mode.value=song?'tab':'free';
      active=false;layers=[];button.textContent='Looper';badge.hidden=true;
    },
    frame(s?:DeckState,input=0){
      if(!s||s.free!==free)return;
      active=s.phase>=0;
      if(s.layers){
        const next=JSON.stringify(s.layers.map(l=>l.peaks));
        layers=s.layers;
        if(next!==revision){rows();revision=next;}
      }
      const armed=s.phase>0;
      badge.hidden=panel.open||!s.count;
      if(s.count)show(badge,String(s.count));
      const state=active?phases[s.phase]:'Ready';
      show(button,!panel.open&&active?(s.count?'Count '+s.count:state):'Looper');
      button.classList.toggle('lp-hot',armed);
      if(!panel.open)return;
      show(status,state);
      panel.classList.toggle('lp-hot',armed);
      meter.value=input>0?60+20*Math.log10(input):0;
      dial(s);
      show(el('size'),layers.length+' / 8');
      el('empty').hidden=!!layers.length;
      const data=timing;
      const mismatch=!!layers.length&&s.label!==data?.label;
      el('restore').hidden=active||!mismatch;
      if(mismatch&&el('restore').dataset.label!==s.label)el('restore').dataset.label=s.label;
      const text=mismatch?'Saved loop · '+s.label+' — restore timing to play.':
        s.note&&s.note!=='Saved locally'?s.note:
        muted()?'Unmute Guitar in the mixer and raise its level to record.':
        !data?el('range').textContent!:
        armed?'Stop cancels only the unfinished pass.':
        active?'Overdub counts through the final bars. Late entries wait a pass.':
        layers.length?'Layers save locally. Export a WAV before changing the loop.':
        'Recording starts after the count-in and ends automatically after one pass.';
      if(message!==text)hint.textContent=message=text;
      for(const field of fields)field.disabled=active;
      for(const b of panel.querySelectorAll<HTMLButtonElement>('[data-replace]'))b.disabled=active||mismatch||muted()||!data;
      el('record').disabled=muted()||armed||layers.length>=8||(!active&&(!data||mismatch));
      show(el('record'),layers.length?'Overdub':'Record loop');
      el('play').disabled=active||!layers.length||mismatch||!data;
      el('stop').disabled=!active;
      el('undo').disabled=!s.undo||armed;
      el('redo').disabled=!s.redo||armed;
      for(const op of ['clear','save','export'])el(op).disabled=!layers.length||armed;
    },
    get active(){return active;},
  };
}
