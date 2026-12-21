import type { Bridge, LibrarySong, Session } from './bridge';
import './library.css';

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
      <div class="library-tools">
        <input type="search" aria-label="Search songs" placeholder="Search songs, artists or tuning" autofocus>
        <select aria-label="Filter songs"></select>
      </div>
      <div class="library-list"></div>
      <p role="status" class="muted"></p>
      <footer>
        <button type="button" data-folder title="Import scores and link matching audio files in this folder">Import folder…</button>
        <button type="button" data-backup title="Copy scores, session settings and playlists to a folder. External audio and trainer history are excluded.">Back up library…</button>
        <button type="button" class="primary" data-add>Open score…</button>
      </footer>`;
    document.body.append(dialog);
    this.list = dialog.querySelector('.library-list')!;
    this.search = dialog.querySelector('input')!;
    this.filter = dialog.querySelector('select')!;
    this.message = dialog.querySelector('[role=status]')!;
    this.button.setAttribute('aria-haspopup', 'dialog');
    this.button.addEventListener('click', () => {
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
    dialog.querySelector('[data-backup]')!.addEventListener('click', () => bridge.library?.({ cmd: 'backup' }));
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
      if (message) {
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
      : 'Select a song to resume. Practice saves your place when you switch songs or quit.';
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
