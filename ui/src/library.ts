import type {CloudLibrary} from './cloud';
import {catalog,type Song} from './catalog';
import {drills} from './drills';
type Item=LibrarySong & {remote?:Song};
import type { Bridge, LibrarySong, Session } from './bridge';
import './library.css';
import type { Section } from './trainer';

function line(tag: 'span' | 'strong', text: string) {
  const node = document.createElement(tag);
  node.textContent = text;
  return node;
}

function time(seconds = 0) {
  return Math.floor(seconds / 60) + ':' + String(Math.floor(seconds % 60)).padStart(2, '0');
}

export class SongLibrary {
  private cloud!:CloudLibrary;
  private selected='';
  private visible:Item[]=[];
  private pick<T extends HTMLElement=HTMLElement>(selector:string){return this.dialog.querySelector<T>(selector)!;}
  attach(cloud:CloudLibrary){
    this.cloud=cloud;
    this.pick('[data-cloud]').onclick=()=>cloud.open();
    this.pick('[data-publish]').onclick=()=>{this.flush();cloud.open(true);};
    this.pick('[data-refresh]').onclick=()=>cloud.reload();
    cloud.changed=()=>{
      this.pick('[data-cloud]').textContent=cloud.userId?'Account':'Sign in';
      this.pick('[data-refresh]').hidden=!cloud.userId;
      this.options();
      this.render();
    };
    cloud.changed();
  }
  private button = document.getElementById('library')!;
  private dialog = document.createElement('dialog');
  private current = '';
  private songs: LibrarySong[] = [];
  private search: HTMLInputElement;
  private filter: HTMLSelectElement;
  private list: HTMLElement;
  private message: HTMLElement;
  private bridge: Bridge;
  private flush = () => {};
  private recall = (_:string) => {};
  private pending?: {song:string; passage:string};
  connect(flush:()=>void, recall:(id:string)=>void) { this.flush=flush; this.recall=recall; }
  resume(key:string) {
    if (this.pending?.song===key) this.recall(this.pending.passage);
    this.pending=undefined;
  }
  private history() {
    const data:Record<string,unknown>={};
    this.flush();
    for (const song of this.songs) {
      for (const key of ['trainer','voices','mix']) {
        const name='spt.'+key+'.'+song.id;
        const value=localStorage.getItem(name);
        if (value) data[name]=JSON.parse(value);
      }
    }
    return data;
  }
  private restoreHistory() {
    const file = document.createElement('input');
    file.type='file';
    file.accept='.json';
    file.onchange = async () => {
      const chosen=file.files?.[0];
      if (!chosen) return;
      let restored=0;
      try {
        if(chosen.size>12*1024*1024) throw Error();
        const backup=JSON.parse(await chosen.text());
        for(const song of this.songs) {
          if (!/^[a-f0-9]{16}$/.test(song.id)) continue;
          const key='spt.trainer.'+song.id;
          const data=backup[key];
          if(!data || !Array.isArray(data.sections) || !data.stats || !data.days) continue;
          if(!data.sections.every((s:Section)=>s && typeof s.name==='string' && typeof s.id==='string'
            && Number.isInteger(s.from) && s.from>0 && Number.isInteger(s.to) && s.to>=s.from
            && Number.isFinite(s.speed) && (s.track===undefined || (Number.isInteger(s.track) && s.track>=0))
            && (!s.note || typeof s.note==='string') && (!s.state || typeof s.state==='string'))) continue;
          if(!Object.values(data.days).every(n=>typeof n==='number' && Number.isFinite(n) && n>=0)) continue;
          const existing=JSON.parse(localStorage.getItem(key)||'null');
          if(existing?.sections?.length || existing?.stats?.seconds || existing?.stats?.loops) continue;
          localStorage.setItem(key,JSON.stringify(data));
          const mode='spt.mix.'+song.id, voices='spt.voices.'+song.id;
          if(!localStorage.getItem(mode) && ['custom','learn','minus','band','recording'].includes(backup[mode]))
            localStorage.setItem(mode, JSON.stringify(backup[mode]));
          if(!localStorage.getItem(voices) && backup[voices] && typeof backup[voices]==='object'
              && Object.values(backup[voices]).every(n=>typeof n==='number' && Number.isInteger(n) && n>=-1 && n<128))
            localStorage.setItem(voices,JSON.stringify(backup[voices]));
          if(song.id===this.current) this.reloaded(song.id);
          restored++;
        }
        this.message.textContent='Restored '+restored+' songs. Existing practice history was kept.';
        if(!this.dialog.querySelector<HTMLElement>('.dashboard')!.hidden) this.dashboard();
      } catch {this.message.textContent='Could not finish restoring practice.json. Check the file and available storage.';}
    };
    file.click();
  }
  reloaded = (_id:string)=>{};
  private dashboard() {
    const root = this.dialog.querySelector<HTMLElement>('.dashboard')!;
    const entries:{song:LibrarySong; section:Section}[]=[];
    let today=0,week=0;
    let latest:typeof entries[number]|undefined;
    let history: Record<string,unknown>;
    try { history=this.history(); } catch { root.textContent='Local practice history unavailable.'; return; }
    for(const song of this.songs){
      const data=history['spt.trainer.'+song.id] as {days?:Record<string,number>; sections?:Section[]; last?:string};
      if (!data) continue;
      for(let i=0;i<7;i++){
        const day=new Date();
        day.setDate(day.getDate()-i);
        const seconds=data.days?.[day.toDateString()]||0;
        if(!i) today+=seconds;
        week+=seconds;
      }
      for(const section of data.sections||[]){
        if(section.queued) entries.push({song,section});
        if(!latest && section.id && section.id===data.last) latest={song,section};
      }
    }
    root.replaceChildren(line('strong','Today '+time(today)+' · Last 7 days '+time(week)));
    const open = ({song,section}:typeof entries[number], resume=false)=>{
      const row=document.createElement('div');
      const button=document.createElement('button');
      button.append(line('strong',(resume?'Resume · ':'')+section.name+' — '+(song.title||song.name)),
        line('span',[section.state||'Learning',Math.round(section.speed*100)+'%',section.best?'Best '+section.best+'%':'', section.note].filter(Boolean).join(' · ')));
      button.onclick=()=>{
        this.dialog.close();
        if (song.id===this.current) this.recall(section.id!);
        else {
          this.pending={song:song.id,passage:section.id!};
          this.bridge.library?.({cmd:'open',id:song.id});
        }
      };
      row.append(button);
      root.append(row);
    };
    if (latest) open(latest,true);
    else if(this.songs.length){
      const first=this.songs[0];
      const resume=document.createElement('button');
      resume.textContent='Continue · '+(first.title||first.name);
      resume.onclick=()=>{
        if(first.id===this.current) this.dialog.close();
        else this.bridge.library?.({cmd:'open',id:first.id});
      };
      root.append(resume);
    }
    root.append(line('strong','Practice queue'));
    entries.sort((a,b)=>a.section.queued!-b.section.queued!).forEach(item=>open(item));
    const restore=document.createElement('button');
    restore.textContent='Restore missing history from practice.json…';
    restore.onclick=()=>this.restoreHistory();
    root.append(restore);
    if (!entries.length) root.append(line('span','Save a loop in Practice, then choose + Queue under Practice notes.'));
  }

  constructor(bridge: Bridge) {
    this.bridge = bridge;
    const dialog = this.dialog;
    dialog.id = 'song-library';
    dialog.setAttribute('aria-labelledby', 'library-title');
    dialog.innerHTML = `
      <div class="dialog-head">
        <h2 id="library-title">Tab browser</h2>
        <button data-cloud>Sign in</button><button data-refresh hidden>Refresh</button>
        <button data-publish hidden>Publish current tab</button>
        <button type="button" data-close>Back to player</button>
      </div>
      <div class="library-nav"><button data-continue hidden></button><button type="button" data-dashboard aria-pressed="false">Practice dashboard</button></div>
      <div class="dashboard" hidden></div>
      <div class="library-tools">
        <input type="search" aria-label="Search songs" placeholder="Search songs, artists or passages · Ctrl+K" autofocus>
        <select aria-label="Filter songs"></select>
        <select aria-label="Sort songs" data-order><option>Recent</option><option>Title</option><option>Artist</option></select>
      </div>
      <details class="facets"><summary>Filters</summary><div></div></details>
      <div class="browser-grid"><div class="library-list"></div><aside></aside></div>
      <p role="status" class="muted"></p>
      <footer>
        <button type="button" data-transcribe>Transcribe audio…</button>
        <button type="button" data-folder title="Import scores and link matching audio files in this folder">Import folder…</button>
        <button type="button" data-backup title="Copy scores, session settings and playlists to a folder. Includes trainer history and notes. External audio is excluded.">Back up…</button>
        <button type="button" class="primary" data-add>Open score…</button>
      </footer>`;
    document.body.append(dialog);
    this.list = dialog.querySelector('.library-list')!;
    this.search = dialog.querySelector('input')!;
    this.filter = dialog.querySelector('select')!;
    this.message = dialog.querySelector('[role=status]')!;
    const dashboard=dialog.querySelector<HTMLElement>('.dashboard')!;
    const toggle=dialog.querySelector<HTMLButtonElement>('[data-dashboard]')!;
    toggle.onclick=()=>{
      dashboard.hidden=!dashboard.hidden;
      toggle.setAttribute('aria-pressed',String(!dashboard.hidden));
      toggle.textContent=dashboard.hidden?'Practice dashboard':'Return to songs';
      this.pick('.browser-grid').hidden=this.pick('.facets').hidden=!dashboard.hidden;
      this.pick('[data-continue]').hidden=!dashboard.hidden||!this.songs.length;
      dialog.querySelector<HTMLElement>('.library-tools')!.hidden=!dashboard.hidden;
      if(!dashboard.hidden) this.dashboard();
    };
    this.button.setAttribute('aria-haspopup', 'dialog');
    this.button.addEventListener('click', () => {
      this.flush();
      if(!dashboard.hidden) toggle.click();

      this.message.textContent = 'Loading songs…';
      dialog.showModal();
      this.search.focus();
      bridge.library?.({ cmd: 'list' });
    });
    dialog.querySelector('[data-close]')!.addEventListener('click', () => dialog.close());
    dialog.querySelector('[data-add]')!.addEventListener('click', () => { dialog.close(); bridge.openFile(); });
    dialog.querySelector('[data-folder]')!.addEventListener('click', () => bridge.library?.({ cmd: 'folder' }));
    bridge.onCandidate?.(({ name }) => { this.message.textContent = 'Checking ' + name; });
    dialog.querySelector('[data-backup]')!.addEventListener('click', () => {
      try { bridge.library?.({cmd:'backup',history:JSON.stringify(this.history())}); }
      catch {this.message.textContent='Could not read practice history.';}
    });
    this.search.addEventListener('input', () => this.render());
    this.filter.addEventListener('change', () => this.render());
    this.pick('[data-order]').onchange=()=>this.render();
    window.addEventListener('keydown',e=>{
      if(this.button.hidden||e.isComposing||document.querySelector('dialog[open]:not(#song-library)'))return;
      if(e.ctrlKey && !e.shiftKey && ['k','l'].includes(e.key.toLowerCase())){
        e.preventDefault();
        if(!dialog.open)this.button.click();
        if(!dashboard.hidden)toggle.click();
        this.search.select();
        return;
      }
      if(!dialog.open||!dashboard.hidden||!(e.target===this.search || (e.target as HTMLElement)?.matches?.('.library-song')))return;
      const index=this.visible.findIndex(s=>s.id===this.selected);
      if(index<0)return;
      if(e.key==='Enter'){e.preventDefault();this.openItem(this.visible[index]);}
      if(e.key==='ArrowDown'||e.key==='ArrowUp'){
        e.preventDefault();
        const next=this.visible[index+(e.key==='ArrowDown'?1:-1)];
        if(!next)return;
        this.select(next);
        const row=this.list.querySelector<HTMLElement>('[aria-current=true] .library-song')!;
        if(e.target!==this.search)row.focus();
        row.scrollIntoView({block:'nearest'});
      }
    });
    bridge.onLibrary?.(({ songs, message }) => {
      this.songs = songs.sort((a, b) => (b.updated || 0) - (a.updated || 0));
      this.options();
      this.render();
      if (!dashboard.hidden) this.dashboard();
      if (message) {
        this.pending=undefined;
        this.message.textContent = message;
        if (!dialog.open) dialog.showModal();
      }
    });
  }

  get isOpen() { return this.dialog.open; }

  session(s: Session) {
    this.current = s.libraryId ?? '';
    this.pick('[data-publish]').hidden=!this.current;
    this.button.hidden = !s.app || !this.bridge.library;
    if (this.isOpen) this.dialog.close();
  }

  loaded(title: string, artist: string, _part: string, tuning: string) {
    if (this.current) this.bridge.library?.({ cmd: 'loaded', id: this.current, title, artist, tuning });
  }

  private options(){
    const previous=this.filter.value;
    this.filter.replaceChildren(new Option('All tabs','all'),new Option('On this device','device'),new Option('Favorites','favorites'));
    if(this.cloud.userId)this.filter.append(new Option('Community','community'),new Option('My uploads','mine'));
    for(const group of [...new Set(this.songs.map(s=>s.playlist))].sort())
      if(group)this.filter.add(new Option('Collection · '+group,'playlist:'+group));
    this.filter.value=previous;
    if(!this.filter.value)this.filter.value='all';
    const area=this.pick('.facets div');
    const rows=this.cloud.rows;
    const choices:Record<string,string[]>={
      tuning:[...this.songs,...rows].map(s=>s.tuning||''),practice:['Saved passages'],
      instrument:rows.flatMap(s=>s.instruments.split(', ')),level:rows.map(s=>s.difficulty),
      capo:rows.length?['With capo','No capo']:[],media:rows.length?['Backing','YouTube']:[]
    };
    const previousFilters=this.filters();
    area.replaceChildren();
    for(const [key,values] of Object.entries(choices)){
      if(!values.some(Boolean))continue;
      const field=document.createElement('select');
      field.name=key;
      field.setAttribute('aria-label',key);
      field.add(new Option('Any '+key,''));
      for(const value of new Set(values.filter(Boolean)))field.add(new Option(value,value));
      field.value=previousFilters[key]||'';
      if(field.selectedIndex<0)field.selectedIndex=0;
      field.onchange=()=>this.render();
      area.append(field);
    }
    const clear=document.createElement('button');
    clear.textContent='Reset filters';
    clear.onclick=()=>{
      area.querySelectorAll('select').forEach(f=>f.selectedIndex=0);
      this.filter.selectedIndex=0;
      this.search.value='';
      this.render();
    };
    area.append(clear);
    const resume=this.pick('[data-continue]');
    const first=this.songs[0];
    resume.hidden=!first||!this.pick('.dashboard').hidden;
    if(first){
      const data=this.practice(first);
      const last=data.sections?.find((p:Section)=>p.id&&p.id===data.last);
      resume.textContent='Continue practicing · '+(first.title||first.name)+(last?' · '+last.name:'');
      resume.onclick=()=>{
        if(last && first.id===this.current){this.dialog.close();this.recall(last.id!);return;}
        if(last)this.pending={song:first.id,passage:last.id!};
        this.openItem(first);
      };
    }
  }
  private practice(s:LibrarySong){
    try{return JSON.parse(localStorage.getItem('spt.trainer.'+s.id)||'{}')||{};}catch{return {};}
  }
  private filters(){
    return Object.fromEntries([...this.dialog.querySelectorAll<HTMLSelectElement>('.facets select')].map(f=>[f.name,f.value]));
  }
  private render(){
    const group=this.filter.value;
    const items:Item[]=[...this.songs,...this.cloud.rows.map(remote=>({id:remote.id,title:remote.title,artist:remote.artist,tuning:remote.tuning,remote,name:remote.score_name}))];
    const rows=items.filter(s=>{
      if(group==='device')return !s.remote;
      if(group==='community')return !!s.remote;
      if(group==='mine')return s.remote?.owner_id===this.cloud.userId;
      if(group==='favorites')return s.favorite;
      return !group.startsWith('playlist:')||group==='playlist:'+s.playlist;
    }).map(item=>({...item.remote,item,title:item.title||item.name,artist:item.artist||'',tuning:item.tuning||'',
      instruments:item.remote?.instruments||'',score_name:[item.name,item.playlist].join(' '),
      created_at:item.remote?.created_at||new Date(item.updated||0).toISOString(),
      drills:item.remote?.drills||drills(this.practice(item).sections)}));
    const filters=this.filters();
    const count=Object.values(filters).filter(Boolean).length;
    this.pick('.facets summary').textContent=count?'Filters ('+count+')':'Filters';
    const matches=catalog(rows,this.search.value,filters,this.pick<HTMLSelectElement>('[data-order]').value);
    this.visible=matches.map(s=>s.item);
    const scroll=this.list.scrollTop;
    const focus=(document.activeElement as HTMLElement)?.dataset.key;
    this.list.replaceChildren(...this.visible.map(s=>this.row(s)));
    const current=this.visible.find(s=>s.id===this.selected);
    this.select(current||this.visible[0]);
    this.list.scrollTop=current?scroll:0;
    if(focus)[...this.list.querySelectorAll<HTMLElement>('[data-key]')].find(n=>n.dataset.key===focus)?.focus();
    this.message.textContent=matches.length+(matches.length===1?' tab':' tabs')+(!this.cloud.userId?' · Sign in for community tabs and practices.':'');
    if(!matches.length)this.list.append(line('span',items.length?'No matches. Try another collection or reset filters.':'Open a score or sign in to browse the community.'));
    this.pick<HTMLButtonElement>('[data-backup]').disabled=!this.songs.length;
  }
  private openItem(s:Item){
    if(s.remote)this.cloud.download(s.remote);
    else if(s.id===this.current)this.dialog.close();
    else this.bridge.library?.({cmd:'open',id:s.id});
  }
  private select(s?:Item){
    this.selected=s?.id||'';
    const detail=this.pick('aside');
    detail.replaceChildren();
    detail.hidden=!s;
    if(!s)return;
    for(const row of this.list.children)row.setAttribute('aria-current',String((row as HTMLElement).dataset.id===s.id));
    const r=s.remote;
    const play=document.createElement('button');
    play.className='primary';
    play.textContent=r?'Download and open':s.id===this.current?'Return to tab':'Open tab';
    play.onclick=()=>this.openItem(s);
    const data=r?[r.instruments,r.tuning,r.capo?'Capo '+r.capo:'',r.difficulty,r.audio_size?'Backing track':'',r.youtube?'YouTube':'']:
      [s.tuning,Math.round((s.speed||1)*100)+'%',time(s.position),s.from?'Bars '+s.from+'–'+s.to:''];
    detail.append(line('span',r?'Published by '+r.contributor:'On this device'),line('strong',s.title||s.name),
      line('span',s.artist||s.name),play,line('span',data.filter(Boolean).join(' · ')));
    if(r && r.owner_id===this.cloud.userId){
      const remove=document.createElement('button');
      remove.textContent='Remove publication';
      remove.onclick=()=>this.cloud.remove(r);
      detail.append(remove);
    }
    if(!r)detail.append(this.collection(s));
    const passages=r?.drills||drills(this.practice(s).sections);
    if(passages.length)detail.append(line('strong','Practice passages'));
    for(const p of passages)detail.append(line('span',p.name+' · '+p.from+'–'+p.to+' · '+Math.round(p.speed*100)+'%'));
  }

  private row(song: Item) {
    const row = document.createElement('div');
    row.className = 'library-row';
    row.dataset.id=song.id;
    const star = document.createElement('button');
    star.className = 'library-star';
    star.dataset.key = song.id;
    star.setAttribute('aria-pressed', String(!!song.favorite));
    star.setAttribute('aria-label', 'Favorite ' + (song.title || song.name));
    star.textContent = song.favorite ? '★' : '☆';
    star.onclick = () => this.bridge.library?.({ cmd: 'edit', id: song.id, favorite: !song.favorite });

    const open = document.createElement('button');
    open.className = 'library-song';
    open.title = song.name;
    open.onfocus=()=>{if(song.id!==this.selected)this.select(song);};
    const r=song.remote;
    open.append(line('strong',(song.id===this.current?'Current · ':'')+(song.title||song.name)),
      line('span',[song.artist,song.tuning,r?'Community · '+r.contributor:song.playlist||'On this device',r?.drills.length?'Practice':''].filter(Boolean).join(' · ')));
    open.onclick=()=>this.select(song);
    open.ondblclick=()=>this.openItem(song);
    if(r)row.append(line('span','↓'));else row.append(star);
    row.append(open);
    return row;
  }
  private collection(song:LibrarySong){
    const tag = document.createElement('button');
    tag.className = 'library-tag';
    tag.textContent = song.playlist || '+ Collection';
    tag.title = 'Set collection for ' + song.name;
    tag.onclick = () => {
      const form = document.createElement('form');
      const edit = document.createElement('input');
      edit.value = song.playlist || '';
      edit.maxLength = 60;
      const names=document.createElement('datalist');
      names.id='collection-names';
      for(const name of new Set(this.songs.map(s=>s.playlist)))if(name)names.append(new Option(name,name));
      edit.setAttribute('list',names.id);
      edit.placeholder = 'Collection name';
      edit.setAttribute('aria-label', 'Collection name. Clear to remove.');
      const save = document.createElement('button');
      save.textContent = 'Save';
      const cancel = document.createElement('button');
      cancel.type = 'button';
      cancel.textContent = 'Cancel';
      cancel.onclick = () => { form.replaceWith(tag); tag.focus(); };
      form.onsubmit = event => {
        event.preventDefault();
        this.bridge.library?.({ cmd: 'edit', id: song.id, playlist: edit.value.trim() });
      };
      form.append(edit, names, save, cancel);
      tag.replaceWith(form);
      edit.focus();
      edit.select();
    };
    return tag;
  }
}
