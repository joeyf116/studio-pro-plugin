type Tone={id:string;name:string;amp:string;bar:number};
type Reply={song:string;armed:boolean;amp:string;bypassed:boolean;rows:Tone[];error:string};
type Grid={bar:number;seconds:number}[];

export function setupAmpCues(current:()=>number,jump:(bar:number)=>void){
  const backend=window.__JUCE__?.backend;
  const panel=document.querySelector<HTMLElement>('#amp-cues')!;
  const get=<T extends HTMLElement=HTMLButtonElement>(s:string)=>panel.querySelector<T>(s)!;
  const field=get<HTMLInputElement>('#tone-bar'), name=get<HTMLInputElement>('[data-name]');
  const select=get<HTMLSelectElement>('[data-tone]'), list=get('[data-list]');
  const arm=get('[data-arm]'), add=get('[data-add]'), status=get('[role=status]');
  let song='',grid:Grid=[],rows:Tone[]=[],armed=false,canCapture=false,waiting='',lastBar=-1;

  function request(cmd:string,data:Record<string,unknown>={}){
    if(waiting||!backend||!song)return;
    waiting=cmd;
    if(cmd==='arm')status.textContent='Loading amp presets…';
    get<HTMLFieldSetElement>('fieldset').disabled=true;
    arm.disabled=true;
    backend.emitEvent('ampCues',{song,cmd,...data});
  }
  function form(){
    const fresh=!select.value;
    name.hidden=!fresh;
    add.disabled=fresh&&!canCapture;
    const replace=rows.some(r=>r.bar===field.valueAsNumber);
    add.textContent=fresh?(replace?'Replace with current amp':'Capture current amp'):(replace?'Replace cue':'Assign tone');
  }
  get('[data-open-amp]').onclick=()=>backend?.emitEvent('ampWindow',false);
  get('[data-change-amp]').onclick=()=>backend?.emitEvent('ampWindow',true);
  select.onchange=field.oninput=form;
  get('[data-here]').onclick=()=>{field.value=String(Math.max(1,current()));form();};
  add.onclick=()=>{
    if(!field.reportValidity())return;
    const bar=field.valueAsNumber;
    if(!select.value&&!name.value.trim()){name.focus();status.textContent='Enter a name for this tone.';return;}
    const old=rows.find(r=>r.bar===bar);
    if(old&&!window.confirm('Replace “'+old.name+'” at bar '+bar+'?'))return;
    request(select.value?'assign':'capture',{bar,tone:select.value,name:name.value.trim()});
  };
  arm.onclick=()=>armed?request('off'):request('arm',{grid});

  function follow(){
    if(!armed)return;
    const bar=Math.max(1,current());
    if(lastBar===bar)return;
    lastBar=bar;
    const active=rows.filter(r=>r.bar<=bar).at(-1);
    get('[data-state]').textContent=active?.name||'On';
    for(const item of list.children)item.classList.toggle('sounding',Number((item as HTMLElement).dataset.bar)===active?.bar);
  }
  backend?.addEventListener('ampCuesResult',(reply:Reply)=>{
    if(reply.song!==song)return;
    const previous=waiting;
    waiting='';
    armed=reply.armed;
    lastBar=-1;
    rows=[...reply.rows].sort((a,b)=>a.bar-b.bar);
    canCapture=!!reply.amp&&!reply.bypassed;
    get('[data-open-amp]').textContent=reply.amp?'Show amp':'Choose amp…';
    get('[data-change-amp]').hidden=!reply.amp;
    get('[data-amp]').textContent=armed?'Playing saved tones. Turn off switching to edit.':
      !reply.amp?'Choose a VST3 amp to start.':
      reply.bypassed?'Turn off Bypass in the Amp menu.':
      'Choose a preset in '+reply.amp+', then capture it here.';
    get('[data-state]').textContent=rows.length?String(rows.length):'';
    const chosen=select.value;
    select.replaceChildren(new Option('Current amp settings',''));
    const seen=new Set<string>();
    list.replaceChildren();
    for(const r of rows){
      if(!seen.has(r.id)){
        seen.add(r.id);
        select.add(new Option(r.name+' · '+r.amp,r.id));
      }
      const row=document.createElement('div');
      row.dataset.bar=String(r.bar);
      const go=document.createElement('button');
      go.textContent=r.bar+' · '+r.name;
      go.title='Go to bar '+r.bar+' · '+r.amp;
      go.onclick=()=>{field.value=String(r.bar);form();jump(r.bar);};
      const remove=document.createElement('button');
      remove.textContent='×';remove.setAttribute('aria-label','Remove tone from bar '+r.bar);
      remove.disabled=armed;
      remove.onclick=()=>{
        if(window.confirm('Remove “'+r.name+'” from bar '+r.bar+'?'))request('remove',{bar:r.bar});
      };
      row.append(go,remove);list.append(row);
    }
    if(seen.has(chosen))select.value=chosen;
    if(previous==='capture'&&!reply.error)name.value='';
    get<HTMLFieldSetElement>('fieldset').disabled=armed;
    arm.textContent=armed?'Turn off switching':'Enable switching';
    arm.setAttribute('aria-pressed',String(armed));
    arm.disabled=!armed&&(!canCapture||!grid.length||rows[0]?.bar!==1);
    status.textContent=reply.error||(armed?'Switching follows playback and loops.':
      rows[0]?.bar!==1?'Start with a tone at bar 1.':'Pause to edit. Saved on this device for this tab.');
    form();follow();
  });
  return {
    session(id:string){
      if(id===song)return;
      song=id;grid=[];rows=[];waiting='';armed=false;
      panel.hidden=true;field.value='1';name.value='';
    },
    load(bars:Grid,count:number){
      grid=bars;
      field.max=String(count);
      panel.hidden=!backend||!song||!bars.length;
      if(!panel.hidden)request('status');
    },
    follow
  };
}
