// Thin wrapper over the JUCE WebBrowserComponent event bridge.
// Outside the plugin (npm run dev in a browser) it falls back to a file
// picker and a simulated 120 bpm transport (Space = play/stop) for testing.

export interface Transport {
  metroStep?: number;
  deck?: import('./looper').DeckState;
  ppq: number;
  bpm: number;
  num: number;
  den: number;
  playing: boolean;
  /** Studio Pro's loop is switched on (loopStart/loopEnd are in quarter notes). */
  looping?: boolean;
  loopStart?: number;
  loopEnd?: number;
  valid: boolean;
  /** Built-in practice player: position (s), speed ratio, playing, backing track length (s, 0 = none). */
  pPos?: number;
  pSpeed?: number;
  pPlaying?: boolean;
  pDuration?: number;
  pCount?: number;
  pLoopCount?: number;
  pitchHz?: number;
  attack?: number;
  restSeconds?: number;
  pResting?: boolean;
  analysisId?: number;
  suggestedOffset?: number;
  /** Peak levels since the last update (linear, 1 = 0 dBFS): guitar/input after its fader, and the final output. */
  iLvl?: number;
  rawLvl?: number;
  tabLvl?: number;
  backingLvl?: number;
  mixLvl?: number;
  guitarRms?: number;
  tabRms?: number;
  backingRms?: number;
  oLvl?: number;
}

export type PracticeCommand =
  | {cmd:'metronome';running:boolean;bpm:number;beats:number;division:number;sound:number;level:number;gap:number;accents:number[]}
  | {cmd:'looper'; op:string; free:boolean; [key:string]:unknown}
  | { cmd: 'beatGrid'; beats: number[] }
  | { cmd: 'rhythm'; enabled: boolean; gain: number; bars: number }
  | { cmd: 'play' }
  | { cmd: 'stop' }
  | { cmd: 'seek'; seconds: number }
  | { cmd: 'speed'; speed: number }
  | { cmd: 'volume'; volume: number }
  | { cmd: 'loop'; enabled: boolean; start: number; end: number; rest?: number }
  | { cmd: 'mix'; input: number; master: number }
  /** Built-in synth: the tab's MIDI (base64 standard MIDI file, '' = none), its level, per-channel gains. */
  | { cmd: 'syncBacking'; id: number; centre: number }
  | { cmd: 'synthLoad'; data: string }
  | { cmd: 'programs'; values: number[] }
  | { cmd: 'bank'; reset?: boolean }
  | { cmd: 'limit' | 'monitor'; enabled: boolean }
  | { cmd: 'devices' }
  | { cmd: 'pedal'; id: string }
  | { cmd: 'synthRoom'; amount: number }
  | { cmd: 'synthVolume'; volume: number }
  | { cmd: 'synthChannels'; gains: number[] };

export interface LibrarySong {
  id: string; name: string; title?: string; artist?: string; tuning?: string;
  speed?: number; position?: number; updated?: number; playlist?: string;
  favorite?: boolean; from?: number; to?: number;
}

export type LibraryRequest =
  | { cmd: 'folder' }
  | { cmd: 'validated'; id: string; ok: boolean; title?: string; artist?: string; tuning?: string }
  | { cmd: 'list' | 'backup'; history?: string }
  | { cmd: 'loaded'; id: string; title: string; artist: string; tuning: string }
  | { cmd: 'open'; id: string }
  | { cmd: 'edit'; id: string; favorite?: boolean; playlist?: string };

export interface Session {
  firstLaunch?: boolean;
  libraryId?: string;
  resumePosition?: number;
  name: string;
  data: string; // base64, empty when no file is loaded
  startBar: number;
  trackIndex: number;
  zoom: number;
  staveProfile: string;
  /** Practice loop picked in the tab, as score bar numbers (0 = none). */
  loopFromBar?: number;
  loopToBar?: number;
  mode?: string;
  backingTrack?: string;
  hasBackingTrack?: boolean;
  audioOffset?: number;
  speed?: number;
  volume?: number;
  /** Mix: linear gains (1 = 0 dB) and mutes. */
  inputGain?: number;
  masterGain?: number;
  inputMute?: boolean;
  backingMute?: boolean;
  loopEnabled?: boolean;
  loopSettings?: string;
  synthGain?: number;
  synthMute?: boolean;
  /** Per-track mute / solo / volume for the synth, as JSON (kept by the host for the UI). */
  trackMix?: string;
  /** YouTube video played along with the song, and where bar 1 is in it (s). */
  youtubeId?: string;
  videoOffset?: number;
  /** Video sync points as JSON [{s: score seconds, v: video seconds}, ...]. */
  videoSync?: string;
  /** True in the standalone practice app (no host transport: always the practice player). */
  app?: boolean;
}

interface JuceBackend {
  addEventListener(id: string, fn: (payload: any) => void): unknown;
  emitEvent(id: string, payload: unknown): void;
}

declare global {
  interface Window {
    __JUCE__?: { backend: JuceBackend };
  }
}

type Handler<T> = (value: T) => void;

export interface Bridge {
  readonly inPlugin: boolean;
  library?(request: LibraryRequest): void;
  onCandidate?(fn: Handler<{ id: string; name: string; data: string }>): void;
  onLibrary?(fn: Handler<{ songs: LibrarySong[]; message: string }>): void;
  onTransport(fn: Handler<Transport>): void;
  onSession(fn: Handler<Session>): void;
  ready(): void;
  openFile(): void;
  saveViewSettings(s: Omit<Session, 'name' | 'data'>): void;
  practice(c: PracticeCommand): void;
  openBackingTrack(): void;
  clearBackingTrack(): void;
  saveMidi(name: string, base64: string): void;
}

export function createBridge(): Bridge {
  const backend = window.__JUCE__?.backend;
  return backend ? juceBridge(backend) : devBridge();
}

function juceBridge(backend: JuceBackend): Bridge {
  return {
    inPlugin: true,
    library: (request) => backend.emitEvent('library', request),
    onCandidate: (fn) => void backend.addEventListener('libraryCandidate', fn),
    onLibrary: (fn) => void backend.addEventListener('libraryResult', fn),
    onTransport: (fn) => void backend.addEventListener('transport', fn),
    onSession: (fn) => void backend.addEventListener('session', fn),
    ready: () => backend.emitEvent('uiReady', {}),
    openFile: () => backend.emitEvent('openFile', {}),
    saveViewSettings: (s) => backend.emitEvent('viewSettings', s),
    practice: (c) => backend.emitEvent('practice', c),
    openBackingTrack: () => backend.emitEvent('openBackingTrack', {}),
    clearBackingTrack: () => backend.emitEvent('clearBackingTrack', {}),
    saveMidi: (name, data) => backend.emitEvent('saveMidi', { name, data }),
  };
}

function devBridge(): Bridge {
  let sessionHandler: Handler<Session> | null = null;
  let transportHandler: Handler<Transport> | null = null;
  const settings = { startBar: 1, trackIndex: 0, zoom: 1.5, staveProfile: 'default', loopFromBar: 0, loopToBar: 0 };

  const t: Transport = { ppq: 0, bpm: 120, num: 4, den: 4, playing: false, valid: true, looping: false, loopStart: 12, loopEnd: 24 };
  const p = { resumeAt: 0, rest: 0, wraps: 0, pos: 0, speed: 1, playing: false, loop: { enabled: false, start: 0, end: 0 } };
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    if (p.playing && now >= p.resumeAt) {
      p.pos += ((now - last) / 1000) * p.speed;
      if (p.loop.enabled && p.pos >= p.loop.end) { p.pos = p.loop.start; p.wraps++; p.resumeAt = now + p.rest * 1000; }
    }
    const live = p.playing || t.playing;
    Object.assign(t, {
      pResting: now < p.resumeAt, pLoopCount: p.wraps, pPos: p.pos, pSpeed: p.speed, pPlaying: p.playing, pDuration: 0,
      iLvl: live ? 0.25 + 0.25 * Math.random() : 0.02 * Math.random(),
      oLvl: live ? 0.45 + 0.3 * Math.random() : 0.03 * Math.random(),
    });
    if (t.playing) t.ppq += ((now - last) / 60000) * t.bpm;
    if (t.looping && t.ppq >= t.loopEnd!) t.ppq = t.loopStart! + (t.ppq - t.loopEnd!);
    last = now;
    transportHandler?.({ ...t });
  }, 33);
  window.addEventListener('keydown', (e) => {
    if (e.defaultPrevented || e.ctrlKey || e.altKey || e.metaKey || e.isComposing) return;
    if (e.target instanceof HTMLElement && e.target.closest('dialog, input, textarea, select, [contenteditable]')) return;
    if (e.code === 'Space' && !(e.target instanceof HTMLElement && e.target.closest('button, summary'))) {
      e.preventDefault();
      t.playing = !t.playing;
    } else if (e.code === 'Home') {
      t.ppq = 0;
    } else if (e.code === 'KeyL') {
      t.looping = !t.looping; // fake host loop over host bars 4-6
    }
  });

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.gp,.gpx,.gp5,.gp4,.gp3,.musicxml,.mxl,.xml';
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    sessionHandler?.({ ...settings, trackIndex: 0, loopFromBar: 0, loopToBar: 0, name: file.name, data: bytesToBase64(bytes) });
    input.value = '';
  });

  return {
    inPlugin: false,
    onTransport: (fn) => (transportHandler = fn),
    onSession: (fn) => (sessionHandler = fn),
    ready: () => undefined,
    openFile: () => input.click(),
    saveViewSettings: (s) => Object.assign(settings, s),
    practice: (c) => {
      if (c.cmd === 'play') {
        if (p.loop.enabled && (p.pos < p.loop.start - 0.5 || p.pos >= p.loop.end)) p.pos = p.loop.start;
        p.playing = true;
      } else if (c.cmd === 'stop') p.playing = false;
      else if (c.cmd === 'seek') { p.resumeAt = 0; p.pos = Math.max(0, c.seconds); }
      else if (c.cmd === 'speed') p.speed = c.speed;
      else if (c.cmd === 'loop') {
        p.loop = { enabled: c.enabled, start: c.start, end: c.end };
        p.rest = c.rest ?? 0;
        if (!c.enabled || !p.rest) p.resumeAt = 0;
      }
      (window as any).__lastPractice = { ...(window as any).__lastPractice, [c.cmd]: c };
    },
    openBackingTrack: () => undefined,
    clearBackingTrack: () => undefined,
    saveMidi: (name, data) => {
      const a = document.createElement('a');
      a.href = URL.createObjectURL(new Blob([base64ToBytes(data) as BlobPart], { type: 'audio/midi' }));
      a.download = name;
      a.click();
    },
  };
}

export function bytesToBase64(bytes: Uint8Array): string {
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

export function base64ToBytes(b64: string): Uint8Array {
  const binary = atob(b64);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i);
  return bytes;
}
