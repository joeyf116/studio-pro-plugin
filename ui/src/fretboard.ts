import type { midi, model } from '@coderline/alphatab';

const names = ['C', 'C♯', 'D', 'D♯', 'E', 'F', 'F♯', 'G', 'G♯', 'A', 'A♯', 'B'];
export function pitch(value: number, octave = false) {
  if (!Number.isFinite(value)) return '–';
  const midi = Math.round(value);
  return names[(midi % 12 + 12) % 12] + (octave ? String(Math.floor(midi / 12) - 1) : '');
}

export function openPitch(staff: model.Staff, row: number) {
  return staff.tuning[row] + staff.capo - staff.transpositionPitch;
}

/** alphaTab numbers strings from the bass side. Players count from the treble side. */
export function activePositions(staff: model.Staff, lookup: midi.BeatTickLookup) {
  const positions = [];
  for (const { beat } of lookup.highlightedBeats) {
    if (beat.voice.bar.staff !== staff || beat.isRest) continue;
    for (const note of beat.notes) {
      const row = staff.tuning.length - note.string;
      if (!note.isVisible || !Number.isInteger(row) || row < 0 || row >= staff.tuning.length) continue;
      const fret = note.isDead ? 0 : note.fret;
      if (!Number.isInteger(fret) || fret < 0 || fret > 48) continue;
      const name = note.isDead ? '×' : pitch(note.realValue);
      const label = note.isDead ? 'muted' : `fret ${fret}, ${name}`;
      positions.push({ string: note.string, fret, name, label: `String ${row + 1}, ${label}` });
    }
  }
  return positions;
}

function preference(key: string) {
  try { return localStorage.getItem(key) === '1'; } catch { return false; }
}

function remember(key: string, on: boolean) {
  try { localStorage.setItem(key, on ? '1' : '0'); } catch { /* private webview */ }
}

/** Reuse the cursor's playback lookup. Never infer fingering from pitch alone. */
export class Fretboard {
  private button = document.getElementById('fret-toggle')!;
  private panel = document.getElementById('fretboard')!;
  private neck = document.getElementById('fret-neck')!;
  private mirror = document.getElementById('fret-mirror') as HTMLInputElement;
  private staff?: model.Staff;
  private enabled = preference('spt.fretboard');
  private frets = 24;
  private cells: HTMLElement[][] = [];
  private active = new Set<HTMLElement>();
  private context = new Set<HTMLElement>();
  private bar?: model.Bar;
  private beat?: midi.BeatTickLookup;

  constructor() {
    new ResizeObserver(() => {
      if (!this.panel.hidden) this.revealNotes();
    }).observe(this.neck);
    this.button.addEventListener('click', () => this.toggle());
    this.mirror.checked = preference('spt.leftHanded');
    this.mirror.addEventListener('change', () => {
      remember('spt.leftHanded', this.mirror.checked);
      this.build();
    });
  }

  toggle() {
    if (!this.staff) return;
    this.enabled = !this.enabled;
    remember('spt.fretboard', this.enabled);
    this.build();
  }

  setTrack(track?: model.Track) {
    this.staff = track?.staves.find(staff => !staff.isPercussion && staff.tuning.length &&
      staff.tuning.every(value => Number.isFinite(value) && value > 0) &&
      staff.bars.some(bar => bar.voices.some(v => v.beats.some(b => b.notes.some(n => n.isStringed && n.fret >= 0)))));
    this.build();
    return this.staff;
  }

  private build() {
    this.clear();
    this.button.hidden = !this.staff;
    this.panel.hidden = !this.staff || !this.enabled;
    this.button.setAttribute('aria-pressed', String(!this.panel.hidden));
    this.neck.replaceChildren();
    this.cells = [];
    const staff = this.staff;
    if (!staff || this.panel.hidden) return;

    this.frets = 24;
    for (const bar of staff.bars) for (const voice of bar.voices) for (const beat of voice.beats)
      for (const n of beat.notes) if (n.isStringed && n.fret <= 48) this.frets = Math.max(this.frets, n.fret);

    const capo = staff.capo || 0;
    document.getElementById('fret-capo')!.textContent = capo ? `Capo ${capo} · frets relative to capo` : '';
    this.neck.style.setProperty('--columns', String(this.frets + 1));
    this.neck.dir = this.mirror.checked ? 'rtl' : 'ltr';
    const nodes = document.createDocumentFragment();
    for (let fret = 0; fret <= this.frets; fret++) {
      const label = document.createElement('span');
      label.textContent = String(fret);
      if (fret === 0) label.className = 'nut';
      else if ([3, 5, 7, 9, 0].includes(fret % 12)) label.className = 'inlay';
      nodes.append(label);
    }
    // alphaTab tuning is high-to-low, but its string numbers start at the lowest string.
    staff.tuning.forEach((_, row) => {
      const open = openPitch(staff, row);
      const string = staff.tuning.length - row;
      this.cells[string] = [];
      for (let fret = 0; fret <= this.frets; fret++) {
        const cell = document.createElement('span');
        cell.className = fret ? 'wire' : 'nut';
        if (!fret) cell.textContent = cell.dataset.pitch = pitch(open);
        cell.title = `String ${row + 1} · ${fret ? 'Fret ' + fret : 'Open'} · ${pitch(open + fret, true)}`;
        this.cells[string].push(cell);
        nodes.append(cell);
      }
    });
    this.neck.append(nodes);
    this.neck.scrollLeft = 0;
  }

  private resetActive() {
    for (const cell of this.active) {
      cell.classList.remove('playing');
      cell.textContent = cell.classList.contains('nut') ? cell.dataset.pitch! : '';
    }
    this.active.clear();
  }

  clear() {
    if (!this.beat && !this.bar) return;
    this.resetActive();
    for (const cell of this.context) cell.classList.remove('nearby');
    this.context.clear();
    this.bar = this.beat = undefined;
    this.neck.setAttribute('aria-label', 'Fretboard');
  }

  update(result: midi.MidiTickLookupFindBeatResult | null) {
    if (this.panel.hidden || !this.staff) return;
    if (!result) return this.clear();
    if (this.beat === result.beatLookup) return;
    const bar = this.staff.bars[result.masterBar.masterBar.index];
    if (!bar) return this.clear();
    if (this.bar !== bar) {
      this.clear();
      this.bar = bar;
      for (const voice of bar.voices) for (const beat of voice.beats) for (const n of beat.notes) {
        const cell = this.cells[n.string]?.[n.fret];
        if (!cell || !n.isVisible || n.isDead) continue;
        cell.classList.add('nearby');
        this.context.add(cell);
      }
    }
    this.beat = result.beatLookup;
    this.resetActive();
    const notes = activePositions(this.staff, this.beat);
    for (const note of notes) {
      const cell = this.cells[note.string][note.fret];
      this.active.add(cell);
      cell.classList.add('playing');
      cell.textContent = note.name;
    }
    this.neck.setAttribute('aria-label', notes.map(n => n.label).join('. ') || 'Fretboard, rest');
    this.revealNotes();
  }

  private revealNotes() {
    if (!this.active.size || this.neck.scrollWidth <= this.neck.clientWidth) return;
    const boxes = [...this.active].filter(c => !c.classList.contains('nut')).map(c => c.getBoundingClientRect());
    if (!boxes.length) return;
    const viewport = this.neck.getBoundingClientRect();
    const nutWidth = this.cells[1][0].offsetWidth;
    const left = viewport.left + (this.mirror.checked ? 0 : nutWidth);
    const right = viewport.right - (this.mirror.checked ? nutWidth : 0);
    const start = Math.min(...boxes.map(b => b.left));
    const end = Math.max(...boxes.map(b => b.right));
    if (start < left || end > right) this.neck.scrollLeft += (start + end - left - right) / 2;
  }
}
