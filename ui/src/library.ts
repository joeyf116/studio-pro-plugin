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
        <h2 id="library-title">Song library</h2>
        <button type="button" data-close>Close</button>
      </div>
      <button type="button" data-dashboard aria-pressed="false">Practice dashboard</button>
      <div class="dashboard" hidden></div>
      <div class="library-tools">
        <input type="search" aria-label="Search songs" placeholder="Search songs, artists or tuning" autofocus>
        <select aria-label="Filter songs"></select>
      </div>
      <div class="library-list"></div>
      <p role="status" class="muted"></p>
      <footer>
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
      this.list.hidden=!dashboard.hidden;
      dialog.querySelector<HTMLElement>('.library-tools')!.hidden=!dashboard.hidden;
      if(!dashboard.hidden) this.dashboard();
    };
    this.button.setAttribute('aria-haspopup', 'dialog');
    this.button.addEventListener('click', () => {
      this.flush();
      if(!dashboard.hidden) toggle.click();
      this.search.value = '';
      this.filter.value = 'all';
      this.message.textContent = 'Loading songs…';
      dialog.showModal();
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
    this.search.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.isComposing) return;
      e.preventDefault();
      this.list.querySelector<HTMLButtonElement>('.library-song')?.click();
    });
    bridge.onLibrary?.(({ songs, message }) => {
      this.songs = songs.sort((a, b) => (b.updated || 0) - (a.updated || 0));
      const filter = this.filter.value;
      const groups = new Set(songs.map(song => song.playlist).filter(Boolean));
      this.filter.replaceChildren(new Option('All songs', 'all'), new Option('Favorites', 'favorites'));
      for (const group of groups) if (group) this.filter.add(new Option(group, 'playlist:' + group));
      this.filter.value = filter;
      if (!this.filter.value) this.filter.value = 'all';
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
    this.button.hidden = !s.app || !this.bridge.library;
    if (this.isOpen) this.dialog.close();
  }

  loaded(title: string, artist: string, _part: string, tuning: string) {
    if (this.current) this.bridge.library?.({ cmd: 'loaded', id: this.current, title, artist, tuning });
  }

  private render() {
    const query = this.search.value.trim().toLocaleLowerCase();
    const group = this.filter.value;
    const filtered = this.songs.filter(s => {
      if (group === 'favorites' && !s.favorite) return false;
      if (group.startsWith('playlist:') && group !== 'playlist:' + s.playlist) return false;
      return [s.title, s.artist, s.name, s.tuning, s.playlist].join(' ').toLocaleLowerCase().includes(query);
    });
    const focus = this.list.contains(document.activeElement) ? (document.activeElement as HTMLElement).dataset.key : '';
    this.list.replaceChildren(...filtered.map(s => this.row(s)));
    if (focus) [...this.list.querySelectorAll<HTMLElement>('[data-key]')].find(n => n.dataset.key === focus)?.focus();
    this.message.textContent = !this.songs.length ? 'Open a score to save it here automatically.'
      : !filtered.length ? 'No matches. Try another search or playlist.'
      : filtered.length + (filtered.length === 1 ? ' song' : ' songs');
    this.dialog.querySelector<HTMLButtonElement>('[data-backup]')!.disabled = !this.songs.length;
  }

  private row(song: LibrarySong) {
    const row = document.createElement('div');
    row.className = 'library-row';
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
    const details = [
      song.artist, song.tuning, Math.round((song.speed || 1) * 100) + '%', time(song.position),
      song.from ? 'Bars ' + song.from + '–' + song.to : '',
      song.updated ? new Date(song.updated).toLocaleDateString() : '',
    ];
    const current = song.id === this.current;
    open.append(line('strong', (current ? 'Current · ' : '') + (song.title || song.name || 'Untitled')),
      line('span', details.filter(Boolean).join(' · ')));
    open.onclick = () => {
      if (current) this.dialog.close();
      else this.bridge.library?.({ cmd: 'open', id: song.id });
    };

    const tag = document.createElement('button');
    tag.className = 'library-tag';
    tag.textContent = song.playlist || '+ Playlist';
    tag.title = 'Set playlist for ' + song.name;
    tag.onclick = () => {
      const form = document.createElement('form');
      const edit = document.createElement('input');
      edit.value = song.playlist || '';
      edit.maxLength = 60;
      edit.placeholder = 'Playlist name';
      edit.setAttribute('aria-label', 'Playlist name. Clear to remove.');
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
      form.append(edit, save, cancel);
      tag.replaceWith(form);
      edit.focus();
    };
    row.append(star, open, tag);
    return row;
  }
}
