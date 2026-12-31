import type { midi } from '@coderline/alphatab';
import type { Bridge } from './bridge';
import './rhythm.css';

export class Rhythm {
  private slot = document.getElementById('rhythm-slot')!;
  private toggle: HTMLButtonElement;
  private count: HTMLSelectElement;
  private level: HTMLInputElement;
  private badge: HTMLElement;
  private previous = 0;

  constructor(private bridge: Bridge) {
    this.slot.innerHTML = `
      <div class="row">
        <button id="metronome" type="button" class="toggle" aria-pressed="false" title="Follow the tempo of the score">Score click</button>
        <output id="click-level-text" for="click-level">50%</output>
      </div>
      <input type="range" id="click-level" aria-label="Metronome and count-in volume" min="0" max="100" value="50">
      <div class="row">
        <label for="count-in">Count-in</label>
        <select id="count-in" title="Count the beats before playback at your current speed">
          <option value="0">Off</option>
          <option value="1">1 bar</option>
          <option value="2">2 bars</option>
        </select>
      </div>`;
    this.toggle = this.slot.querySelector('#metronome')!;
    this.count = this.slot.querySelector('#count-in')!;
    this.level = this.slot.querySelector('#click-level')!;
    this.badge = document.createElement('span');
    this.badge.id = 'count-badge';
    this.badge.hidden = true;
    document.getElementById('p-play')!.append(this.badge);

    try {
      const settings = JSON.parse(localStorage.getItem('spt.rhythm') || '{}');
      if (settings.enabled === true) this.toggle.setAttribute('aria-pressed', 'true');
      if ([0, 1, 2].includes(settings.bars)) this.count.value = String(settings.bars);
      if (Number.isFinite(settings.gain)) this.level.value = String(Math.round(settings.gain * 100));
    } catch { /* Use defaults if storage is unavailable. */ }
    this.toggle.addEventListener('click', () => {
      this.toggle.setAttribute('aria-pressed', String(this.toggle.getAttribute('aria-pressed') !== 'true'));
      this.send();
    });
    this.count.addEventListener('change', () => this.send());
    this.level.addEventListener('input', () => this.send());
    this.setScore(null, () => 0);
  }

  private send() {
    const enabled = this.toggle.getAttribute('aria-pressed') === 'true';
    const gain = Number(this.level.value) / 100;
    const bars = Number(this.count.value);
    this.slot.querySelector('#click-level-text')!.textContent = this.level.value + '%';
    this.bridge.practice({ cmd: 'rhythm', enabled, gain, bars });
    try { localStorage.setItem('spt.rhythm', JSON.stringify({ enabled, gain, bars })); } catch { /* optional */ }
  }

  private grid: number[] = [];
  nearest(seconds: number) {
    let lo = 0, hi = this.grid.length;
    while (lo < hi) {
      const mid = (lo+hi)>>>1;
      if (this.grid[mid] < seconds) lo=mid+1; else hi=mid;
    }
    const a=this.grid[lo-1] ?? -Infinity, b=this.grid[lo] ?? Infinity;
    return seconds-a < b-seconds ? a : b;
  }
  setScore(lookup: midi.MidiTickLookup | null, msAtTick: (tick: number) => number) {
    const beats: number[] = [];
    for (const bar of lookup?.masterBars ?? []) {
      const num = bar.masterBar.timeSignatureNumerator;
      const den = bar.masterBar.timeSignatureDenominator;
      if (!(num > 0 && num <= 64 && den > 0 && den <= 256)) continue;
      // Compound meters use a dotted-quarter pulse. Keep pickup bars at their actual length.
      const group = den === 8 && num >= 6 && num % 3 === 0 ? 3 : 1;
      const step = 960 * 4 * group / den;
      for (let tick = bar.start; tick < bar.end; tick += step) {
        const ms = msAtTick(tick);
        const duration = (msAtTick(tick + step) - ms) / 1000;
        beats.push(ms / 1000, duration, (tick === bar.start ? num : -num) / group);
      }
    }
    this.grid = beats.filter((_,i)=>i%3===0);
    this.toggle.disabled = this.count.disabled = this.level.disabled = !beats.length;
    this.bridge.practice({ cmd: 'beatGrid', beats });
    this.send();
  }

  update(remaining: number) {
    if (remaining === this.previous) return;
    this.previous = remaining;
    this.badge.hidden = remaining <= 0;
    this.badge.textContent = String(remaining);
  }
}
