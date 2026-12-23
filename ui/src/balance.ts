import type { Transport } from './bridge';

export type Gains = { inputGain: number; synthGain: number; volume: number; masterGain: number };
type Peaks = { guitar: number; tab: number; backing: number };
const silence = (): Peaks => ({ guitar: 0, tab: 0, backing: 0 });

// Round down to fader steps. Never raise a level, even for a quiet passage.
export function trim(gain: number, peak: number, ceiling: number) {
  if (!(peak > ceiling)) return gain;
  return Math.floor(100 * gain * ceiling / peak) / 100;
}

export function balanceSources(gains: Gains, peaks: Peaks): Gains {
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
        apply(balanceSources(before, peaks));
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
          + (raw >= 0.999 ? ' Check amp or interface gain and repeat.' : peaks.guitar < 0.001 ? ' No guitar heard.' : ''));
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
    peaks.guitar = Math.max(peaks.guitar, t.iLvl || 0);
    peaks.tab = Math.max(peaks.tab, t.tabLvl || 0);
    peaks.backing = Math.max(peaks.backing, t.backingLvl || 0);
  }};
}
