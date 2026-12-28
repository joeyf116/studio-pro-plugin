type Tone = {id:string; name:string; amp:string; bar:number};
type Reply = {song:string; armed:boolean; amp:string; bypassed:boolean; rows:Tone[];
  error:string; editing:string; canUndo:boolean};
type Grid = {bar:number; seconds:number}[];

export function setupAmpCues(current:()=>number, jump:(bar:number)=>void, playing:()=>boolean) {
  const backend = window.__JUCE__?.backend;
  const dialog = document.querySelector<HTMLDialogElement>('#amp-cues')!;
  const shortcut = document.querySelector<HTMLElement>('#amp-shortcut')!;
  const control = document.querySelector<HTMLElement>('#amp-control')!;
  const power = document.querySelector<HTMLButtonElement>('#amp-power')!;
  const now = document.querySelector<HTMLButtonElement>('#amp-now')!;
  const get = <T extends HTMLElement=HTMLButtonElement>(s:string)=>dialog.querySelector<T>(s)!;
  const field = get<HTMLInputElement>('#tone-bar'), name = get<HTMLInputElement>('[data-name]');
  const rename = get<HTMLInputElement>('[data-rename]'), select = get<HTMLSelectElement>('[data-tone]');
  const list = get('[data-list]'), form = get<HTMLFormElement>('[data-form]');
  const editor = get<HTMLFormElement>('[data-editor]'), arm = get('[data-arm]');
  const status = get('[role=status]'), add = get('[data-add]');
  let song='', grid:Grid=[], rows:Tone[]=[], tones:Tone[]=[], waiting='', total=0;
  let armed=false, canCapture=false, editing='', lastBar=-1, wasPlaying=false;
  const atBar = () => Math.max(1,current());

  function request(cmd:string, data:Record<string,unknown>={}) {
    if(waiting || !backend || !song) return;
    waiting=cmd;
    power.disabled=true;
    if(cmd==='arm') now.querySelector('span')!.textContent='Loading…';
    dialog.setAttribute('aria-busy','true');
    if(cmd==='arm' || cmd==='edit') status.textContent='Loading presets…';
    backend.emitEvent('ampCues',{...data,song,cmd});
  }

  function open() {
    if(!dialog.open) dialog.showModal();
    if(form.hidden && !rows.length) showForm(true);
    list.querySelector('.sounding')?.scrollIntoView({block:'nearest'});
  }
  now.onclick=open;
  shortcut.querySelector('button')!.onclick=open;
  get('[data-close]').onclick=()=>dialog.close();
  dialog.oncancel=e=>{
    if(editing || waiting) e.preventDefault();
  };
  get('[data-open-amp]').onclick=get('[data-reopen]').onclick=()=>backend?.emitEvent('ampWindow',false);
  get('[data-change-amp]').onclick=()=>backend?.emitEvent('ampWindow',true);
  get('[data-undo]').onclick=()=>request('undo');
  get('[data-discard]').onclick=()=>request('off');
  arm.onclick=power.onclick=()=>armed ? request('off') : request('arm',{grid});

  function updateForm() {
    const capture=!select.value;
    get('[data-capture]').hidden=!capture;
    name.required=capture;
    name.disabled=!capture;
    field.setCustomValidity('');
    const existing=rows.find(r=>r.bar===field.valueAsNumber);
    add.disabled=capture ? !canCapture : existing?.id===select.value;
    add.textContent=existing ? 'Replace at bar '+existing.bar : capture ? 'Save tone at bar '+field.value : 'Add change';
  }
  select.onchange=field.oninput=updateForm;
  get('[data-here]').onclick=()=>{field.value=String(atBar());updateForm();};
  function showForm(show:boolean) {
    form.hidden=!show;
    get('[data-actions]').hidden=armed || show;
    if(show && !rows.length) get('[data-actions]').hidden=get('[data-undo]').hidden;
    if(!show) return;
    field.value=String(rows[0]?.bar===1 ? atBar() : 1);
    select.value=tones.find(t=>t.id!==rows.find(r=>r.bar===atBar())?.id)?.id || '';
    updateForm();
  }
  get('[data-new]').onclick=()=>{
    showForm(true);
    field.focus();
    field.select();
    form.scrollIntoView({block:'nearest'});
  };
  get('[data-cancel]').onclick=()=>showForm(false);
  form.onsubmit=e=>{
    e.preventDefault();
    const bar=field.valueAsNumber;
    request(select.value?'assign':'capture',{bar,tone:select.value,name:name.value.trim()});
  };
  editor.onsubmit=e=>{
    e.preventDefault();
    request('save',{tone:editing,name:rename.value.trim()});
  };

  function renderRows() {
    list.replaceChildren();
    rows.forEach((r,index)=>{
      const row=document.createElement('div');
      row.dataset.bar=String(r.bar);
      const end=(rows[index+1]?.bar ?? total+1)-1;
      const range=end===r.bar ? String(r.bar) : r.bar+'–'+end;
      const go=document.createElement('button');
      go.textContent=armed ? range : '– '+end;
      go.title='Jump to bar '+r.bar;
      go.setAttribute('aria-label',go.title+' · '+r.name);
      go.onclick=()=>{jump(r.bar);dialog.close();};
      row.append(go);
      if(armed) {
        const label=document.createElement('strong');
        label.textContent=r.name;
        row.append(label);
      } else {
        const choice=document.createElement('select');
        choice.setAttribute('aria-label','Tone at bar '+r.bar);
        for(const t of tones) choice.add(new Option(t.name,t.id));
        choice.value=r.id;
        choice.title=r.amp;
        choice.onchange=()=>request('assign',{bar:r.bar,tone:choice.value});
        row.append(choice);
        const start=document.createElement('input');
        start.type='number';
        start.min='2';
        start.max=String(total);
        start.required=true;
        start.value=String(r.bar);
        start.disabled=r.bar===1;
        start.title=r.bar===1?'The first tone starts at bar 1':'Move change to another bar';
        start.setAttribute('aria-label','Start bar for '+r.name+' at '+r.bar);
        start.onfocus=()=>start.select();
        start.onchange=()=>{
          if(start.valueAsNumber===r.bar) return;
          if(!start.checkValidity() || rows.some(t=>t.bar===start.valueAsNumber)) {
            status.textContent='Choose an unused bar between 2 and '+total+'.';
            start.value=String(r.bar);
          } else request('move',{from:r.bar,bar:start.valueAsNumber});
        };
        start.onkeydown=e=>{
          if(e.key==='Enter') start.blur();
          if(e.key==='Escape'){e.preventDefault();start.value=String(r.bar);start.blur();}
        };
        row.prepend(start);
      }
      const edit=document.createElement('button');
      edit.textContent='Edit';
      edit.title='Edit '+r.name+' in '+r.amp+' for every use in this song';
      edit.setAttribute('aria-label',edit.title);
      edit.onclick=()=>request('edit',{tone:r.id});
      row.append(edit);
      if(!armed) {
        const remove=document.createElement('button');
        remove.textContent='×';
        remove.title='Remove change at bar '+r.bar;
        remove.setAttribute('aria-label',remove.title);
        remove.disabled=r.bar===1 && rows.length>1;
        remove.onclick=()=>request('remove',{bar:r.bar});
        row.append(remove);
      }
      list.append(row);
    });
  }

  function follow() {
    if(!song || !grid.length) return;
    const bar=atBar(), running=playing();
    if(bar===lastBar && running===wasPlaying) return;
    lastBar=bar;
    wasPlaying=running;
    const active=armed ? rows.filter(r=>r.bar<=bar).at(-1) : tones.find(t=>t.id===editing);
    const label=active?.name || (rows.length?'Presets off':'Amp presets');
    shortcut.querySelector('[data-state]')!.textContent=active?.name || (rows.length?'Off':'');
    now.querySelector('span')!.textContent=editing?'Editing '+label:label;
    control.classList.toggle('live',!!active);
    now.title=active ? (editing?'Editing ':'Active preset · ')+label+' · '+active.amp : 'Open amp presets';
    now.setAttribute('aria-label',now.title);
    for(const item of list.children) item.classList.toggle('sounding',armed && Number((item as HTMLElement).dataset.bar)===active?.bar);
    dialog.classList.toggle('running',running);
  }

  backend?.addEventListener('ampCuesResult',(reply:Reply)=>{
    if(reply.song!==song || !song) return;
    const cmd=waiting, priorEdit=editing;
    waiting='';
    dialog.removeAttribute('aria-busy');
    armed=reply.armed;
    editing=reply.editing || '';
    rows=[...reply.rows].sort((a,b)=>a.bar-b.bar);
    tones=[...new Map(rows.map(t=>[t.id,t])).values()];
    canCapture=!!reply.amp && !reply.bypassed;
    const edit=tones.find(t=>t.id===editing);
    get('[data-heading]').textContent=edit?'Edit '+edit.name:armed?'Switching on':rows.length?'Switching off':'Set your first tone';
    get('[data-info]').textContent=edit ? edit.amp : armed?'Select a bar range to jump there. Edit pauses switching.':
      rows.length ? 'Change a start bar or choose a different tone. Select a range to jump.' :
      'Save your amp sound at bar 1, then add changes where the tone shifts.';
    get('[data-schedule]').hidden=!!edit;
    editor.hidden=!edit;
    get('[data-close]').disabled=!!edit;
    if(edit) {
      if(priorEdit!==editing) rename.value=edit.name;
      get('[data-impact]').textContent='Adjust the sound in the amp window. Save applies to bars '+rows.filter(r=>r.id===editing).map(r=>r.bar).join(', ')+'.';
    }
    arm.hidden=!!edit || !rows.length;
    arm.textContent=armed?'Turn off':'Enable switching';
    arm.setAttribute('aria-pressed',String(armed));
    arm.disabled=!armed && (!canCapture || !grid.length || rows[0]?.bar!==1);
    power.hidden=arm.hidden || arm.disabled;
    power.disabled=false;
    power.setAttribute('aria-pressed',String(armed));
    power.title=armed?'Turn off preset switching':'Enable preset switching';
    power.setAttribute('aria-label',power.title);
    if(reply.error && cmd==='arm' && !dialog.open) open();
    get('[data-open-amp]').textContent=reply.amp?'Open '+reply.amp:'Choose amp…';
    get('[data-change-amp]').hidden=!reply.amp;
    get('[data-amp]').textContent=reply.amp?'Choose a sound in the plugin, then name it here.':'Load an installed VST3 amp to start.';
    get('[data-undo]').hidden=!reply.canUndo;
    get('[data-cancel]').hidden=!rows.length;
    const chosen=select.value;
    select.replaceChildren(new Option('New from amp…',''));
    for(const t of tones) select.add(new Option(t.name,t.id));
    if(tones.some(t=>t.id===chosen)) select.value=chosen;
    renderRows();
    list.classList.toggle('armed',armed);
    if(!reply.error && cmd==='capture') name.value='';
    if(!rows.length || armed || (!reply.error && cmd)) showForm(!rows.length);
    else updateForm();
    get('[data-new]').hidden=!rows.length;
    status.textContent=reply.error || (reply.bypassed?'Turn off Bypass in the Amp menu.':
      !canCapture && rows.length?'Load an amp from the Amp menu to enable switching.':
      armed?'Follows playback, loops and jumps.':edit?'Cancel restores the manual amp.':
      rows.length && rows[0].bar!==1?'Add a starting tone at bar 1.':
      cmd==='undo'?'Last change undone.':cmd==='save'?'Tone saved. Enable switching when ready.':
      'Saved on this device for this song.');
    lastBar=-1;
    follow();
  });
  return {
    session(id:string) {
      if(id===song) return;
      song=id;grid=[];rows=[];tones=[];waiting=editing='';armed=false;lastBar=-1;
      dialog.close();
      control.hidden=shortcut.hidden=true;
      name.value='';
    },
    load(bars:Grid,count:number) {
      grid=bars;
      total=count;
      field.max=String(count);
      control.hidden=shortcut.hidden=!backend || !song || !bars.length;
      if(!control.hidden) request('status');
    },
    follow
  };
}
