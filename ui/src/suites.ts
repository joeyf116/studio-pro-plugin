import type {Bridge} from './bridge';
import './suites.css';

const divisions=['Beat','Eighths','Triplets','Sixteenths','Quintuplets','Sextuplets','Swing'];
const voices=['Click','Woodblock','Hi-hat','Soft pulse'];
const accents=['Muted','Normal','Accent'];
const defaults=()=>({bpm:100,beats:4,division:1,sound:0,level:50,gap:0,
  accents:Array.from({length:12},(_,i):number=>i?1:2)});
const storageKey='overwound.metronome';
function load(){
  const config=defaults();
  try {
    const data=JSON.parse(localStorage.getItem(storageKey)||'{}');
    for(const [key,min,max] of [['bpm',30,300],['beats',1,12],['division',1,7],['sound',0,3],['level',0,100],['gap',0,8]] as const)
      if(Number.isInteger(data[key])&&data[key]>=min&&data[key]<=max)config[key]=data[key];
    if(Array.isArray(data.accents)&&data.accents.length===12&&data.accents.every((a:number)=>[0,1,2].includes(a)))
      config.accents=data.accents;
  }catch{/* Storage may be disabled. */}
  if(![0,1,2,3,4,7,8].includes(config.gap))config.gap=0;
  return config;
}

export function setupSuites(bridge:Bridge,looping:()=>boolean,recording:()=>boolean,playing:()=>boolean){
  const main=document.getElementById('suites')!;
  const deck=document.getElementById('loop-deck') as HTMLDialogElement;
  const metro=document.getElementById('metro-page') as HTMLDialogElement;
  const loopHome=document.getElementById('looper-home')!;
  const metroHome=document.getElementById('metro-home')!;
  const cfg=load();
  metro.innerHTML=`
    <div class="mt-body">
      <div class="mt-heading">
        <h1 id="metro-title">Metronome</h1>
        <span data-status role="status"></span>
      </div>
      <section class="mt-clock" aria-label="Tempo">
        <div class="mt-tempo">
          <button data-minus aria-label="Decrease tempo" title="Decrease by 1 BPM">−</button>
          <label><input type="number" min="30" max="300" data-bpm aria-label="Tempo in beats per minute" required>BPM</label>
          <button data-plus aria-label="Increase tempo" title="Increase by 1 BPM">+</button>
        </div>
        <input type="range" min="30" max="300" data-slider aria-label="Adjust tempo">
        <div class="mt-actions">
          <button data-start class="primary" autofocus aria-keyshortcuts="Space">Start</button>
          <button data-tap aria-keyshortcuts="T" title="Tap at least twice (T)">Tap tempo</button>
        </div>
        <div data-beatrow aria-label="Beat accents" role="group"></div>
        <div class="mt-caption"><span>Click a beat to cycle accent, normal and mute.</span>
          <button data-reset>Reset accents</button>
        </div>
      </section>
      <section class="mt-controls" aria-label="Rhythm settings">
        <div class="mt-pattern">
          <h2>Subdivision</h2>
          <div data-parts role="group" aria-label="Subdivision"></div>
        </div>
        <div class="mt-options">
          <label>Beats per bar<select data-beats>${Array.from({length:12},(_,i)=>'<option>'+(i+1)+'</option>').join('')}</select></label>
          <label>Click sound<select data-sound>${voices.map((v,i)=>'<option value="'+i+'">'+v+'</option>').join('')}</select></label>
          <label>Silent bars<select data-gap>
            <option value="0">Off</option>${[1,2,3,4,7,8].map(n=>'<option value="'+n+'">'+n+' on · 1 silent</option>').join('')}
          </select></label>
          <label>Volume <span><input type="range" data-level min="0" max="100" aria-label="Click volume"> <output data-percent></output></span></label>
        </div>
      </section>
      <p class="mt-foot">Space to start or stop · T to tap · Esc to return to Scores. Leaving stops the click.</p>
    </div>`;
  const get=<T extends HTMLElement=HTMLButtonElement>(key:string)=>metro.querySelector<T>('[data-'+key+']')!;
  const bpm=get<HTMLInputElement>('bpm'), slider=get<HTMLInputElement>('slider');
  const level=get<HTMLInputElement>('level'), start=get('start'), status=get('status');
  const row=get('beatrow'), parts=get('parts');
  let running=false,lastStep=-1,lastStatus='',taps:number[]=[];
  let tapTimer:number|undefined;
  function send(){
    bridge.practice({cmd:'metronome',running,...cfg});
  }
  function change(){
    try{localStorage.setItem(storageKey,JSON.stringify(cfg));}catch{/* optional */}
    if(running)send();
    lastStep=-1;
    updateStatus();
  }
  function updateStatus(step=lastStep){
    const bar=Math.floor(Math.max(0,step)/1000);
    const quiet=!!cfg.gap && bar%(cfg.gap+1)===cfg.gap;
    const blocked=looping()?'Stop the loop in Looper to start.':recording()?'Finish the recording in Scores to start.':'';
    const text=blocked || (cfg.level===0 || !cfg.accents.slice(0,cfg.beats).some(Boolean)?'Muted · visual pulse only':
      running?(quiet?'Silent bar · ':'Playing · ')+'Bar '+(bar+1):
      playing()?'Start pauses score playback.':'Ready');
    if(text!==lastStatus)status.textContent=lastStatus=text;
    start.disabled=!!blocked&&!running;
    if(start.textContent!==(running?'Stop':'Start'))start.textContent=running?'Stop':'Start';
    metro.classList.toggle('mt-quiet',running&&quiet);
    metro.classList.toggle('mt-running',running);
  }
  function stop(){
    if(running){running=false;send();}
    lastStep=-1;
    row.querySelectorAll('.current').forEach(n=>n.classList.remove('current'));
    updateStatus();
  }
  function toggle(){
    if(running)return stop();
    if(looping()||recording())return updateStatus();
    running=true;
    send();
    updateStatus();
  }
  start.onclick=toggle;
  function setBpm(value:number){
    if(!Number.isFinite(value))value=cfg.bpm;
    cfg.bpm=Math.max(30,Math.min(300,Math.round(value)));
    bpm.value=slider.value=String(cfg.bpm);
    get('minus').disabled=cfg.bpm===30;
    get('plus').disabled=cfg.bpm===300;
  }
  function tempo(value:number){setBpm(value);change();}
  bpm.onchange=()=>tempo(bpm.valueAsNumber);
  bpm.onkeydown=e=>{if(e.key==='Enter')bpm.blur();};
  slider.oninput=()=>tempo(+slider.value);
  get('minus').onclick=()=>tempo(cfg.bpm-1);
  get('plus').onclick=()=>tempo(cfg.bpm+1);
  setBpm(cfg.bpm);
  function tap(){
    const now=performance.now(),delta=now-taps[taps.length-1];
    if(delta<150)return;
    if(delta>2100)taps=[];
    taps.push(now);
    taps=taps.slice(-6);
    if(taps.length>1)tempo(60000*(taps.length-1)/(now-taps[0]));
    get('tap').textContent=taps.length===1?'Tap again':'Tap tempo';
    window.clearTimeout(tapTimer);
    tapTimer=window.setTimeout(()=>{taps=[];get('tap').textContent='Tap tempo';},2100);
  }
  get('tap').onclick=tap;
  function dots(n:number){
    return Array.from({length:n===7?2:n},()=>'<i></i>').join('');
  }
  function draw(){
    const focus=row.contains(document.activeElement)?Array.from(row.children).indexOf(document.activeElement!):-1;
    row.replaceChildren();
    row.style.setProperty('--beats',String(cfg.beats));
    for(let i=0;i<cfg.beats;i++){
      const b=document.createElement('button');
      const a=cfg.accents[i];
      b.dataset.accent=String(a);
      b.setAttribute('aria-label','Beat '+(i+1)+' · '+accents[a]);
      b.title=accents[a]+' · click to change';
      b.innerHTML='<strong>'+(i+1)+'</strong><span>'+dots(cfg.division)+'</span>';
      b.onclick=()=>{cfg.accents[i]=(a+2)%3;draw();change();};
      row.append(b);
    }
    if(focus>=0)(row.children[focus] as HTMLElement)?.focus({preventScroll:true});
    Array.from(parts.children).forEach((part,i)=>part.setAttribute('aria-pressed',String(i+1===cfg.division)));
  }
  divisions.forEach((name,i)=>{
    const b=document.createElement('button');
    b.innerHTML='<span aria-hidden="true">'+dots(i+1)+'</span>'+name;
    b.onclick=()=>{cfg.division=i+1;draw();change();};
    parts.append(b);
  });
  get('reset').onclick=()=>{cfg.accents=defaults().accents;draw();change();};
  for(const key of ['beats','gap','sound'] as const){
    const select=get<HTMLSelectElement>(key);
    select.value=String(cfg[key]);
    select.onchange=()=>{cfg[key]=+select.value;if(key==='beats')draw();change();};
  }
  level.value=String(cfg.level);
  get('percent').textContent=level.value+'%';
  level.oninput=()=>{cfg.level=+level.value;get('percent').textContent=level.value+'%';change();};
  draw();

  function go(index:number){
    if(main.hidden || document.querySelector('dialog[open]:not(#loop-deck,#metro-page)'))return;
    if(index===(deck.open?1:metro.open?2:0))return;
    if(deck.open)deck.close();
    if(metro.open){stop();metro.close();}
    if(index===1)loopHome.click();
    if(index===2){
      taps=[];
      get('tap').textContent='Tap tempo';
      updateStatus();
      metro.showModal();
      metro.scrollTop=0;
    }
  }
  for(const [i,panel] of [deck,metro].entries()){
    const nav=main.cloneNode(true) as HTMLElement;
    nav.removeAttribute('id');
    nav.hidden=false;
    nav.querySelectorAll<HTMLButtonElement>('button').forEach((b,index)=>{
      b.removeAttribute('id');
      b.removeAttribute('aria-current');
      b.hidden=false;
      if(index===0)b.dataset.close='';
      if(i+1===index)b.setAttribute('aria-current','page');
      b.onclick=()=>go(index);
    });
    panel.prepend(nav);
  }
  metroHome.onclick=()=>go(2);
  metro.oncancel=()=>stop();
  metro.onclose=()=>{if(!metro.open)stop();};
  window.addEventListener('pagehide',stop);
  window.addEventListener('keydown',e=>{
    if(e.defaultPrevented||e.isComposing||e.repeat||e.ctrlKey||e.metaKey||main.hidden)return;
    if(e.altKey&&['1','2','3'].includes(e.key)){
      e.preventDefault();go(+e.key-1);return;
    }
    if(!metro.open||e.altKey||!(e.target instanceof HTMLElement)||e.target.matches('input[type=number],select'))return;
    if(e.key.toLowerCase()==='t'){e.preventDefault();tap();}
    if(e.code==='Space'&&(!e.target.closest('button:focus-visible')||e.target===start)){
      e.preventDefault();toggle();
    }
  });
  return {
    session(app:boolean){
      main.hidden=!app;
      if(!app&&metro.open){stop();metro.close();}
    },
    frame(step?:number){
      if(!metro.open)return;
      if(running&&(looping()||recording()))stop();
      updateStatus(step);
      if(!running||step===undefined||step<0||step===lastStep)return;
      lastStep=step;
      const beat=Math.floor(step%1000/10);
      row.querySelectorAll('.current').forEach(n=>n.classList.remove('current'));
      const b=row.children[beat];
      b?.classList.add('current');
      b?.querySelectorAll('i')[step%10]?.classList.add('current');
    }
  };
}
