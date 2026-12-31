import type { Bridge, Transport } from './bridge';
import type { midi } from '@coderline/alphatab';
import './studio.css';

const get = (id: string) => document.getElementById(id)!;
const input = (id: string) => get(id) as HTMLInputElement;
export function read<T>(key: string, fallback: T): T {
  try { return JSON.parse(localStorage.getItem('spt.' + key) || 'null') ?? fallback; } catch { return fallback; }
}
export function store(key: string, value: unknown) {
  try { localStorage.setItem('spt.' + key, JSON.stringify(value)); } catch { /* private browsing */ }
}

export function setupStudio(bridge: Bridge, actions: Record<string, () => void>) {
  const backend = window.__JUCE__?.backend;
  const limit = input('limit-output');
  const hide = input('auto-hide');
  const highlight = input('highlight-bar');
  const width = input('cursor-width');
  limit.checked = read('limit', false);
  hide.checked = read('hide', false);
  highlight.checked = read('highlight', true);
  width.value = read('cursor', '2');
  function apply() {
    document.documentElement.style.setProperty('--cursor-w', width.value + 'px');
    document.body.classList.toggle('no-bar', !highlight.checked);
    bridge.practice({ cmd: 'limit', enabled: limit.checked });
  }
  for (const field of [limit,hide,highlight,width]) field.onchange = () => {
    store('limit',limit.checked); store('hide',hide.checked);
    store('highlight',highlight.checked); store('cursor',width.value);
    apply();
  };
  apply();
  get('clip-alert').onclick = () => get('clip-alert').hidden = true;
  get('stage-click').onclick = () => get('metronome').click();
  get('bank-open').onclick = () => bridge.practice({cmd:'bank'});
  get('bank-reset').onclick = () => bridge.practice({cmd:'bank', reset:true});
  backend?.addEventListener('bank', (name: string) => {
    get('bank-name').textContent = name || 'Built-in Sonivox';
    get('bank-reset').hidden = !name || name === 'Loading…';
    (get('bank-open') as HTMLButtonElement).disabled = name === 'Loading…';
  });
  const list = get('bindings-list');
  const keys = read<Record<string,string>>('shortcuts', {});
  const devices = document.createElement('select');
  devices.setAttribute('aria-label','MIDI input');
  devices.onchange = () => bridge.practice({cmd:'pedal',id:devices.value});
  const help=document.createElement('p');
  help.className='small muted';
  help.textContent='Choose Assign, then press a letter, number or MIDI switch. Assignments override default keys in practice mode.';
  list.before(help);
  get('bindings').addEventListener('toggle', () => {
    if (document.body.classList.contains('app') && backend) bridge.practice({cmd:'devices'});
  });
  backend?.addEventListener('devices', (items: {id:string; name:string}[]) => {
    const old = devices.value;
    devices.replaceChildren(new Option('MIDI input off',''), ...items.map(d=>new Option(d.name,d.id)));
    devices.value = old;
    list.prepend(devices);
  });
  let learning = '';
  function show() {
    list.querySelectorAll('.row').forEach(n=>n.remove());
    for (const action of Object.keys(actions)) {
      const row = document.createElement('div');
      row.className='row';
      const button = document.createElement('button');
      const key = Object.keys(keys).find(k=>keys[k]===action);
      button.textContent = learning===action ? 'Press key or pedal…' : key || 'Assign';
      button.onclick = () => { learning = learning === action ? '' : action; show(); };
      row.append(action, button);
      if (key) {
        const clear = document.createElement('button');
        clear.textContent='Clear';
        clear.onclick=()=>{delete keys[key];store('shortcuts',keys);show();};
        row.append(clear);
      }
      list.append(row);
    }
  }
  show();
  get('help-dialog').addEventListener('close',()=>{learning='';show();});
  function dispatch(key: string) {
    if (learning && (get('bindings') as HTMLDetailsElement).open) {
      for (const k of Object.keys(keys)) if (keys[k]===learning) delete keys[k];
      keys[key]=learning;
      learning='';
      store('shortcuts', keys);
      show();
      return true;
    }
    if (!document.querySelector('dialog[open]') && document.body.matches('.practice.has-score') && Object.hasOwn(actions,keys[key])) {
      actions[keys[key]]();
      return true;
    }
    return false;
  }
  backend?.addEventListener('pedal',(code:number)=>{
    if(code<0){devices.value='';devices.options[0].text='MIDI input unavailable';return;}
    dispatch(code<128?'Note '+code:'CC '+(code-128));
  });
  window.addEventListener('keydown', e=>{
    if (e.altKey || e.metaKey || e.ctrlKey || e.isComposing || !/^[a-z0-9]$/i.test(e.key)) return;
    if (!learning && (e.target as HTMLElement)?.closest('input,textarea,select,[contenteditable]')) return;
    const key = e.key.toUpperCase();
    if (e.repeat ? !!keys[key] : dispatch(key)) {e.preventDefault(); e.stopImmediatePropagation();}
  },true);
  let interaction=0;
  const wake=()=>{ interaction=performance.now();document.body.classList.remove('concert-hide'); };
  for(const type of ['pointermove','keydown','pointerdown','focusin']) window.addEventListener(type,wake);
  let sections: {tick:number; button:HTMLButtonElement}[]=[];
  let current=-2;
  return {
    session(standalone:boolean) {
      // Respect the user's saved switch. Only new standalone mixes default to protection.
      limit.checked = read('limit', standalone);
      bridge.practice({cmd:'limit', enabled:limit.checked});
    },
    sections(bars: midi.MidiTickLookup['masterBars'], seek:(tick:number)=>void) {
      const nav=get('stage-sections');
      nav.replaceChildren(); sections=[]; current=-2;
      for(const {start,masterBar} of bars) {
        const name=masterBar.section?.text || masterBar.section?.marker;
        if (!name) continue;
        const button=document.createElement('button');
        button.textContent=name;button.title='Bar '+(masterBar.index+1);
        button.onclick=()=>seek(start);
        nav.append(button);sections.push({tick:start,button});
      }
    },
    frame(t:Transport, tick:number, bpm:number, title:string, progress:string) {
      if ((t.rawLvl ?? t.iLvl ?? 0)>=0.999) get('clip-alert').hidden=false;
      const active=document.body.matches('.focused.practice.has-score');
      document.body.classList.toggle('concert-hide',active && hide.checked && !!t.pPlaying && performance.now()-interaction>3500);
      if (!active) return;
      const update=(id:string,value:string)=>{const node=get(id);if(node.textContent!==value)node.textContent=value;};
      update('stage-title',title);
      update('stage-bpm',Math.round(bpm)+' BPM');
      update('stage-progress',t.pCount?'Count '+t.pCount:t.pResting?'Rest '+Math.ceil(t.restSeconds||0)+'s':progress);
      const pressed=get('metronome').getAttribute('aria-pressed')!;
      if (get('stage-click').getAttribute('aria-pressed')!==pressed) get('stage-click').setAttribute('aria-pressed',pressed);
      let next=-1;
      while (next+1<sections.length && sections[next+1].tick<=tick) ++next;
      if(next!==current){
        sections[current]?.button.removeAttribute('aria-current');
        sections[next]?.button.setAttribute('aria-current','true');
        current=next;
      }
    }
  };
}
