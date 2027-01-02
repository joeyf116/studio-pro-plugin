import type {Session} from './bridge';
import './tour.css';

const steps = [
  {
    title:'Welcome to Overwound',
    text:'Start with a score, layer your own guitar parts in Looper, or work on timing in Metronome. This short tour lets you try a practice loop without loading a song.',
    target:'#suites', label:'Your practice spaces'
  },
  {
    title:'Find your first song',
    text:'Choose Open score for a Guitar Pro or MusicXML file. Overwound adds it to Library, where you can search, star favorites and pick up where you left off.',
    target:'#library', label:'Library · Ctrl+L'
  },
  {
    title:'Slow down a tricky phrase',
    text:'In Scores, enter From and To bars and press Enter. Use Space to play and L to toggle the loop. Try changing this example. It won’t affect your songs.',
    target:'#quick-loop', label:'Scores · Practice loop', demo:true
  },
  {
    title:'Hear yourself in the mix',
    text:'Choose your input and speakers in Audio → Audio setup. In Tools → Mixer, start the backing track and use Auto-balance while playing for seven seconds.',
    target:'#sidebar-toggle', label:'Tools · Mixer'
  },
  {
    title:'Build a loop hands-free',
    text:'Choose Free loop for a blank session or Tab loop for selected bars. Set a count-in and press Record loop. Capture ends automatically. Press Overdub to add another guitar part.',
    target:'#looper-home', label:'Looper · Alt+2'
  },
  {
    title:'Practice your timing',
    text:'Tap T to set a tempo, choose a subdivision and press Start. Click individual beats to accent or mute them. For a click that follows a song, use Score click in Tools → Practice.',
    target:'#metro-home', label:'Metronome · Alt+3'
  },
  {
    title:'What would you like to play?',
    text:'Choose a starting point or finish here. You can replay this walkthrough anytime from Help → Take the tour.',
    target:'#help', label:'Ready to practice'
  }
];
const seenKey='overwound.tour.seen';

export function setupTour(openFile:()=>void,busy:()=>boolean){
  const dialog=document.getElementById('welcome-tour') as HTMLDialogElement;
  const help=document.getElementById('help-dialog') as HTMLDialogElement;
  const replay=document.getElementById('tour-replay')!;
  const home=document.getElementById('tour-home')!;
  dialog.innerHTML=`
    <div class="tour-focus" aria-hidden="true"></div>
    <section class="tour-card">
      <header><svg aria-hidden="true"><use href="#logo"/></svg><b>Overwound</b>
        <button data-skip title="Dismiss tour (Esc)">Skip tour</button></header>
      <div class="tour-progress" aria-hidden="true">${steps.map(()=>'<i></i>').join('')}</div>
      <div aria-live="polite" aria-atomic="true">
        <div class="tour-step"></div>
        <h1 id="tour-title"></h1>
        <p id="tour-description"></p>
      </div>
      <div class="tour-demo" hidden>
        <div class="tour-bars" aria-hidden="true">${[1,2,3,4,5,6].map(n=>'<span>'+n+'</span>').join('')}</div>
        <div class="tour-fields">
          <label>From<select data-from></select></label>
          <label>To<select data-to></select></label>
          <label>Speed<select data-speed><option>50%</option><option>75%</option><option>100%</option></select></label>
        </div>
        <output aria-live="polite"></output>
      </div>
      <div class="tour-choices" hidden>
        <button data-open class="primary">Open score…</button>
        <button data-library>Library</button>
        <button data-looper>Looper</button>
        <button data-metro>Metronome</button>
      </div>
      <footer><button data-back>Back</button><span data-count></span><button data-next class="primary">Next</button></footer>
    </section>`;
  const get=<T extends HTMLElement=HTMLButtonElement>(q:string)=>dialog.querySelector<T>(q)!;
  const card=get<HTMLElement>('.tour-card'), focus=get<HTMLElement>('.tour-focus');
  const next=get('[data-next]'),back=get('[data-back]');
  const from=get<HTMLSelectElement>('[data-from]'), to=get<HTMLSelectElement>('[data-to]');
  const speed=get<HTMLSelectElement>('[data-speed]');
  let index=0,initialized=false,standalone=false;
  function preview(){
    get('.tour-bars').querySelectorAll('span').forEach((node,i)=>
      node.classList.toggle('selected',i+1>=+from.value && i+1<=+to.value));
    get('output').textContent='Example · Bars '+from.value+'–'+to.value+' at '+speed.value;
  }
  for(let i=1;i<=6;i++){
    from.add(new Option(String(i)));to.add(new Option(String(i)));
  }
  from.onchange=()=>{if(+from.value>+to.value)to.value=from.value;preview();};
  to.onchange=()=>{if(+to.value<+from.value)from.value=to.value;preview();};
  speed.onchange=preview;

  function position(){
    if(!dialog.open)return;
    const rect=document.querySelector(steps[index].target)?.getBoundingClientRect();
    const margin=14;
    const center=()=>{
      focus.hidden=true;
      card.style.left=card.style.top='';
    };
    if(!rect?.width || rect.left<0 || rect.right>innerWidth+1 || rect.top<0 || rect.bottom>innerHeight)return center();
    const top=rect.bottom+margin+4;
    const y=top+card.offsetHeight+margin<=innerHeight?top:rect.top-card.offsetHeight-margin-4;
    if(y<margin)return center();
    focus.hidden=false;
    Object.assign(focus.style,{top:rect.top-3+'px',left:rect.left-3+'px',width:rect.width+6+'px',height:rect.height+6+'px'});
    card.style.left=Math.max(margin,Math.min(innerWidth-card.offsetWidth-margin,rect.left+(rect.width-card.offsetWidth)/2))+'px';
    card.style.top=y+'px';
  }
  function render(){
    const step=steps[index], last=index===steps.length-1;
    get('.tour-step').textContent=step.label;
    get('h1').textContent=step.title;
    get('p').textContent=step.text;
    get('.tour-demo').hidden=!step.demo;
    get('.tour-choices').hidden=!last;
    get('[data-skip]').hidden=last;
    back.disabled=index===0;
    next.textContent=last?'Finish':index===0?'Show me':'Next';
    next.classList.toggle('primary',!last);
    get('[data-count]').textContent=(index+1)+' of '+steps.length;
    get('.tour-progress').querySelectorAll('i').forEach((dot,i)=>dot.classList.toggle('seen',i<=index));
    card.scrollTop=0;
    position();
    next.focus({preventScroll:true});
  }
  function finish(){
    try{localStorage.setItem(seenKey,'1');}catch{/* Native settings also identify a returning installation. */}
    dialog.close();
  }
  function start(){
    if(!standalone||dialog.open)return;
    if(help.open)help.close();
    if(document.querySelector('dialog[open]')||busy()){
      window.alert('Return to Scores and stop playback or recording before starting the tour.');
      return;
    }
    index=0;
    from.value='2';to.value='4';speed.value='75%';preview();
    dialog.showModal();
    render();
  }
  home.onclick=replay.onclick=start;
  window.__JUCE__?.backend.addEventListener('showTour',start);
  get('[data-skip]').onclick=finish;
  dialog.oncancel=e=>{e.preventDefault();finish();};
  back.onclick=()=>{if(index>0){--index;render();}};
  next.onclick=()=>{if(index===steps.length-1)finish();else{++index;render();}};
  get('[data-open]').onclick=()=>{finish();openFile();};
  for(const [name,id] of [['library','library'],['looper','looper-home'],['metro','metro-home']]){
    get('[data-'+name+']').onclick=()=>{finish();document.getElementById(id)!.click();};
  }
  dialog.onkeydown=e=>{
    if(e.isComposing||e.altKey||e.ctrlKey||e.metaKey||e.target instanceof HTMLSelectElement)return;
    if(e.key==='ArrowRight'||e.key==='ArrowLeft'){
      e.preventDefault();
      if(!e.repeat)(e.key==='ArrowRight'?next:back).click();
    }
  };
  window.addEventListener('resize',position);
  new ResizeObserver(position).observe(card);
  return {
    session(s:Session){
      standalone=!!s.app;
      home.hidden=replay.hidden=!standalone;
      if(dialog.open)dialog.close();
      if(initialized)return;
      initialized=true;
      if(!standalone||!s.firstLaunch||s.data)return;
      try{if(localStorage.getItem(seenKey))return;}catch{/* optional */}
      requestAnimationFrame(()=>{
        if(standalone&&!busy()&&!document.querySelector('dialog[open]'))start();
      });
    }
  };
}
