import type { Transport } from './bridge';

export type Gains = { inputGain: number; synthGain: number; volume: number; masterGain: number };
type Peaks = { guitar: number; tab: number; backing: number };
const silence = (): Peaks => ({ guitar: 0, tab: 0, backing: 0 });

// Round down to fader steps. Never raise a level, even for a quiet passage.
export function trim(gain: number, peak: number, ceiling: number) {
  if (!(peak > ceiling)) return gain;
  return Math.floor(100 * gain * ceiling / peak) / 100;
}

// Ignore rests and short outliers. Require multiple active meter updates so a
// stray pick or a click bleeding into the input can't set the mix.
export function sustained(samples: number[]) {
  const active = samples.filter(v => v >= 0.006 && Number.isFinite(v)).sort((a,b) => a-b);
  return active.length >= 10 ? active[Math.floor((active.length-1)*0.7)] : 0;
}

export function balanceSources(gains: Gains, peaks: Peaks, rms: Peaks = silence()): Gains {
  if (rms.guitar || rms.tab || rms.backing) {
    // Allow transient-rich parts higher peaks than a compressed amp at the
    // same sustained level. Keep tab + backing within one shared power budget.
    const channel = (gain:number, peak:number, level:number, target:number) =>
      trim(gain, Math.max(peak / 0.65, level / target), 1);
    const band = Math.hypot(rms.tab, rms.backing);
    const guitarTarget = band >= 0.04 ? Math.min(0.16, Math.max(0.08, band*1.12)) : 0.16;
    const inputGain = channel(gains.inputGain, peaks.guitar, rms.guitar, guitarTarget);
    const guitar = gains.inputGain ? rms.guitar * inputGain / gains.inputGain : 0;
    const bandTarget = guitar >= 0.04 ? Math.min(0.15, Math.max(0.08, guitar*1.12)) : 0.15;
    const share = (level:number) => band && level ? bandTarget * level / band : bandTarget;
    return {
      ...gains, inputGain,
      synthGain: channel(gains.synthGain, peaks.tab, rms.tab, share(rms.tab)),
      volume: channel(gains.volume, peaks.backing, rms.backing, share(rms.backing)),
    };
  }
  // Leave 6 dB of guitar headroom. Keep accompaniment below a clearly audible
  // guitar, with a floor on the target so a stray noise cannot mute the band.
  const guitar = Math.min(0.5, peaks.guitar);
  const accompaniment = guitar >= 0.1 ? Math.max(0.2, guitar * 0.8) : 0.4;
  return {
    ...gains,
    inputGain: trim(gains.inputGain, peaks.guitar, 0.5),
    synthGain: trim(gains.synthGain, peaks.tab, accompaniment),
    volume: trim(gains.volume, peaks.backing, accompaniment),
  };
}

export function setupBalance(read: () => Gains, apply: (g: Gains) => void) {
  const tools = document.getElementById('balance-tools')!;
  const button = document.getElementById('balance')!;
  const undo = document.getElementById('undo-balance')!;
  const status = document.getElementById('balance-status')!;
  const hint = status.textContent;
  const limit = document.getElementById('limit-output') as HTMLInputElement;
  const names = { inputGain: 'Guitar', synthGain: 'Tab', volume: 'Backing', masterGain: 'Master' };
  let before: Gains | undefined;
  let peaks = silence();
  const levels = {guitar: [] as number[], tab: [] as number[], backing: [] as number[]};
  let raw = 0, mix = 0, started = 0;
  let checking = false;
  let timer: number | undefined;
  let previousLimit = false;

  function stop(message: string | null) {
    window.clearInterval(timer);
    timer = undefined;
    button.textContent = 'Auto-balance';
    status.textContent = message;
  }
  function reset() {
    stop(hint);
    before = undefined;
    undo.hidden = true;
  }
  function setLimit(on: boolean) {
    limit.checked = on;
    limit.dispatchEvent(new Event('change'));
  }
  function restore() {
    if (!before) return;
    apply(before);
    setLimit(previousLimit);
    reset();
    status.textContent = 'Previous levels and limiter restored.';
  }
  undo.onclick = restore;
  button.onclick = () => {
    if (timer !== undefined) return restore();
    before = read();
    previousLimit = limit.checked;
    setLimit(true);
    undo.hidden = true;
    peaks = silence();
    for (const samples of Object.values(levels)) samples.length = 0;
    raw = mix = 0;
    checking = false;
    started = performance.now();
    button.textContent = 'Cancel';
    status.textContent = 'Play your loudest passage now.';
    timer = window.setInterval(() => {
      const elapsed = performance.now() - started;
      if (!before) return reset();
      if (!checking && elapsed >= 5000) {
        if (Math.max(peaks.guitar, peaks.tab, peaks.backing, mix) < 0.001) {
          restore();
          stop('No signal detected. Start playback or check your input and try again.');
          return;
        }
        apply(balanceSources(before, peaks, {
          guitar:sustained(levels.guitar), tab:sustained(levels.tab), backing:sustained(levels.backing)
        }));
        checking = true;
        mix = 0;
        started = performance.now();
      } else if (checking && elapsed >= 2000) {
        const after = read();
        after.masterGain = trim(after.masterGain, mix, 0.79);
        apply(after);
        const changes = (Object.keys(names) as (keyof Gains)[])
          .filter(k => after[k] < before![k])
          .map(k => names[k] + ' ' + (after[k] ? (20 * Math.log10(after[k] / before![k])).toFixed(1) + ' dB' : 'muted'));
        stop((changes.join(' · ') || 'No trim needed') + '. Limiter on.'
          + (raw >= 0.999 ? ' Check amp output.' : peaks.guitar < 0.001 ? ' No guitar heard.' : '')
          + (mix < 0.001 ? ' Silent output check. Repeat while playing.' : ''));
        undo.hidden = false;
        return;
      }
      const left = Math.ceil(((checking ? 2000 : 5000) - (performance.now() - started)) / 1000);
      status.textContent = (checking ? 'Checking output' : 'Keep playing') + ' · ' + left + ' s';
    }, 250);
  };
  // A user edit supersedes the measurement or any pending undo.
  for (const id of ['mix-input','mix-synth','mix-master','p-volume','mix-mode','limit-output','mute-input','mute-synth','mute-backing']) {
    const control = document.getElementById(id);
    control?.addEventListener('input', reset);
    control?.addEventListener('click', () => { if (control.tagName === 'BUTTON') reset(); });
    control?.addEventListener('dblclick', reset);
  }
  return { reset, frame(t: Transport) {
    if (t.mixLvl === undefined) return;
    tools.hidden = false;
    if (timer === undefined || (checking && performance.now() - started < 150)) return;
    raw = Math.max(raw, t.rawLvl || 0);
    mix = Math.max(mix, t.mixLvl);
    if (checking) return;
    levels.guitar.push(t.guitarRms ?? 0);
    levels.tab.push(t.tabRms ?? 0);
    levels.backing.push(t.backingRms ?? 0);
    peaks.guitar = Math.max(peaks.guitar, t.iLvl || 0);
    peaks.tab = Math.max(peaks.tab, t.tabLvl || 0);
    peaks.backing = Math.max(peaks.backing, t.backingLvl || 0);
  }};
}
