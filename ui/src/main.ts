import * as alphaTab from '@coderline/alphatab';
import './style.css';
import { base64ToBytes, bytesToBase64, createBridge, type Session, type Transport } from './bridge';

/** alphaTab's MIDI resolution: ticks per quarter note. */
const TICKS_PER_QUARTER = 960;
/** Never extrapolate the playhead further than this past the last host update. */
const MAX_EXTRAPOLATION_MS = 250;

type MasterBarBounds = alphaTab.rendering.MasterBarBounds;
type FindBeatResult = alphaTab.midi.MidiTickLookupFindBeatResult;

const el = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;
const ui = {
  open: el<HTMLButtonElement>('open'),
  fileName: el<HTMLSpanElement>('file-name'),
  track: el<HTMLSelectElement>('track'),
  startBar: el<HTMLInputElement>('start-bar'),
  stave: el<HTMLSelectElement>('stave'),
  zoom: el<HTMLSelectElement>('zoom'),
  follow: el<HTMLInputElement>('follow'),
  exportMidi: el<HTMLButtonElement>('export-midi'),
  status: el<HTMLSpanElement>('status'),
  viewport: el<HTMLElement>('viewport'),
  empty: el<HTMLElement>('empty'),
  cursor: el<HTMLDivElement>('cursor'),
  barHighlight: el<HTMLDivElement>('bar-highlight'),
  alphaTab: el<HTMLDivElement>('alphatab'),
};

const staveProfiles: Record<string, alphaTab.StaveProfile> = {
  default: alphaTab.StaveProfile.Default,
  tab: alphaTab.StaveProfile.Tab,
  scoretab: alphaTab.StaveProfile.ScoreTab,
  score: alphaTab.StaveProfile.Score,
};

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const view = { startBar: 1, trackIndex: 0, zoom: 1, staveProfile: 'default' };
let fileName = '';
let score: alphaTab.model.Score | null = null;
let tickLookup: alphaTab.midi.MidiTickLookup | null = null;
let rendered = false;
let transport: Transport & { receivedAt: number } = {
  ppq: 0, bpm: 120, num: 4, den: 4, playing: false, valid: false, receivedAt: performance.now(),
};
let lastBeat: FindBeatResult | null = null;
let lastSystem: unknown = null;
let lastStatus = '';
let errorText = '';

// ---------------------------------------------------------------------------
// alphaTab
// ---------------------------------------------------------------------------
const api = new alphaTab.AlphaTabApi(ui.alphaTab, {
  core: {
    fontDirectory: new URL('./font/', document.baseURI).href,
    useWorkers: false,
    enableLazyLoading: false,
  },
  display: {
    layoutMode: alphaTab.LayoutMode.Page,
    scale: 1,
  },
  player: {
    // We draw our own cursor from Studio Pro's playhead; no built-in synth.
    playerMode: alphaTab.PlayerMode.Disabled,
    enableCursor: false,
    enableUserInteraction: false,
  },
} as any);

api.scoreLoaded.on((s) => {
  score = s;
  lastBeat = null;

  // Tick lookup in playback order (repeats expanded), same timeline as MIDI export.
  const midi = new alphaTab.midi.MidiFile();
  const generator = new alphaTab.midi.MidiFileGenerator(s, api.settings, new alphaTab.midi.AlphaSynthMidiFileHandler(midi));
  generator.generate();
  tickLookup = generator.tickLookup;

  ui.track.replaceChildren(
    ...s.tracks.map((t, i) => new Option(t.name || `Track ${i + 1}`, String(i))),
  );
  if (view.trackIndex >= s.tracks.length) {
    view.trackIndex = 0;
    api.renderTracks([s.tracks[0]]);
  }
  ui.track.value = String(view.trackIndex);
  ui.exportMidi.disabled = false;
  ui.empty.hidden = true;
});

api.renderStarted.on(() => {
  rendered = false;
  hideCursor();
});
api.postRenderFinished.on(() => {
  rendered = true;
  lastBeat = null;
  lastSystem = null;
});
api.error.on((e) => showError(`Could not open file: ${(e as Error)?.message ?? e}`));
window.addEventListener('error', (e) => showError(e.message));
window.addEventListener('unhandledrejection', (e) => showError(String(e.reason?.message ?? e.reason)));

function showError(text: string) {
  errorText = text;
  console.error(text);
}

// ---------------------------------------------------------------------------
// Bridge to the plugin
// ---------------------------------------------------------------------------
const bridge = createBridge();

bridge.onTransport((t) => {
  transport = { ...t, receivedAt: performance.now() };
});

bridge.onSession((s: Session) => {
  view.startBar = s.startBar ?? 1;
  view.trackIndex = s.trackIndex ?? 0;
  view.zoom = s.zoom || 1;
  view.staveProfile = s.staveProfile || 'default';
  syncControls();

  if (!s.data) {
    score = null;
    tickLookup = null;
    fileName = '';
    ui.fileName.textContent = 'No file loaded';
    ui.exportMidi.disabled = true;
    ui.empty.hidden = false;
    hideCursor();
    return;
  }

  errorText = '';
  fileName = s.name;
  ui.fileName.textContent = s.name;
  applyDisplaySettings();
  api.load(base64ToBytes(s.data), [view.trackIndex]);
});

function saveView() {
  bridge.saveViewSettings({ ...view });
}

function syncControls() {
  ui.startBar.value = String(view.startBar);
  ui.zoom.value = String(view.zoom);
  ui.stave.value = view.staveProfile;
  if (score) ui.track.value = String(view.trackIndex);
}

function applyDisplaySettings() {
  api.settings.display.scale = view.zoom;
  api.settings.display.staveProfile = staveProfiles[view.staveProfile] ?? alphaTab.StaveProfile.Default;
  api.updateSettings();
}

// ---------------------------------------------------------------------------
// Toolbar
// ---------------------------------------------------------------------------
ui.open.addEventListener('click', () => bridge.openFile());

ui.track.addEventListener('change', () => {
  if (!score) return;
  view.trackIndex = Number(ui.track.value);
  api.renderTracks([score.tracks[view.trackIndex]]);
  saveView();
});

ui.startBar.addEventListener('change', () => {
  const v = Math.round(Number(ui.startBar.value));
  view.startBar = Number.isFinite(v) ? v : 1;
  ui.startBar.value = String(view.startBar);
  saveView();
});

ui.zoom.addEventListener('change', () => {
  view.zoom = Number(ui.zoom.value) || 1;
  applyDisplaySettings();
  if (score) api.render();
  saveView();
});

ui.stave.addEventListener('change', () => {
  view.staveProfile = ui.stave.value;
  applyDisplaySettings();
  if (score) api.render();
  saveView();
});

ui.exportMidi.addEventListener('click', () => {
  if (!score) return;
  const midi = new alphaTab.midi.MidiFile();
  midi.format = alphaTab.midi.MidiFileFormat.MultiTrack;
  const generator = new alphaTab.midi.MidiFileGenerator(score, api.settings, new alphaTab.midi.AlphaSynthMidiFileHandler(midi, true));
  generator.generate();
  const base = fileName.replace(/\.[^.]+$/, '') || 'song';
  bridge.saveMidi(`${base}.mid`, bytesToBase64(midi.toBinary()));
});

// ---------------------------------------------------------------------------
// Cursor following Studio Pro's playhead
// ---------------------------------------------------------------------------
function currentPpq(): number {
  if (!transport.playing) return transport.ppq;
  const elapsed = Math.min(performance.now() - transport.receivedAt, MAX_EXTRAPOLATION_MS);
  return transport.ppq + (elapsed / 60000) * transport.bpm;
}

function hideCursor() {
  ui.cursor.hidden = true;
  ui.barHighlight.hidden = true;
}

function setStatus(text: string) {
  if (errorText) text = `${errorText} · ${text}`;
  if (text !== lastStatus) {
    ui.status.textContent = text;
    lastStatus = text;
  }
}

function findMasterBarLookup(tick: number) {
  if (!tickLookup) return null;
  return tickLookup.masterBars.find((m) => tick >= m.start && tick < m.end) ?? null;
}

function cursorX(tick: number, beat: FindBeatResult | null, mbb: MasterBarBounds): number {
  const lookup = api.renderer.boundsLookup;
  const barEnd = mbb.realBounds.x + mbb.realBounds.w;

  if (beat && lookup) {
    const bb = lookup.findBeat(beat.beat);
    if (bb) {
      let nextX = barEnd;
      const next = beat.nextBeat ? lookup.findBeat(beat.nextBeat.beat) : null;
      if (next && next.barBounds.masterBarBounds.staffSystemBounds === mbb.staffSystemBounds && next.onNotesX > bb.onNotesX) {
        nextX = next.onNotesX;
      }
      const span = Math.max(1, beat.end - beat.start);
      const frac = Math.min(1, Math.max(0, (tick - beat.start) / span));
      return bb.onNotesX + (nextX - bb.onNotesX) * frac;
    }
  }

  // No beat in this track for this bar (e.g. empty bar): sweep across the bar.
  const m = findMasterBarLookup(tick);
  const frac = m ? (tick - m.start) / Math.max(1, m.end - m.start) : 0;
  return mbb.realBounds.x + mbb.realBounds.w * frac;
}

function scrollIntoView(mbb: MasterBarBounds) {
  const system = mbb.staffSystemBounds;
  const top = (system?.realBounds.y ?? mbb.realBounds.y);
  const height = (system?.realBounds.h ?? mbb.realBounds.h);
  const vp = ui.viewport;
  const visible = top >= vp.scrollTop && top + height <= vp.scrollTop + vp.clientHeight;
  const lineChanged = system !== lastSystem;
  lastSystem = system;

  if (!visible || (lineChanged && transport.playing)) {
    vp.scrollTo({ top: Math.max(0, top - vp.clientHeight * 0.15), behavior: 'smooth' });
  }
}

function update() {
  requestAnimationFrame(update);

  if (!transport.valid) {
    hideCursor();
    setStatus(bridge.inPlugin
      ? 'No playhead from the host. Insert the plugin on a track in Studio Pro.'
      : 'Dev mode: Space = play/stop, Home = rewind');
    return;
  }

  const hostInfo = `Studio Pro ${transport.bpm.toFixed(1)} bpm${transport.playing ? '' : ' (stopped)'}`;

  if (!score || !tickLookup || !rendered) {
    hideCursor();
    setStatus(hostInfo);
    return;
  }

  const quartersPerBar = (transport.num * 4) / transport.den;
  const songQuarters = currentPpq() - (view.startBar - 1) * quartersPerBar;
  const tick = songQuarters * TICKS_PER_QUARTER;
  const lastBar = tickLookup.masterBars[tickLookup.masterBars.length - 1];

  if (tick < 0) {
    hideCursor();
    const barsToGo = Math.ceil(-songQuarters / quartersPerBar);
    setStatus(`Song starts in ${barsToGo} bar${barsToGo === 1 ? '' : 's'} · ${hostInfo}`);
    return;
  }
  if (!lastBar || tick >= lastBar.end) {
    hideCursor();
    setStatus(`End of song · ${hostInfo}`);
    return;
  }

  const beat = tickLookup.findBeat(new Set([view.trackIndex]), tick, lastBeat);
  lastBeat = beat;

  const masterBar = beat?.masterBar ?? findMasterBarLookup(tick);
  const lookup = api.renderer.boundsLookup;
  const mbb = masterBar && lookup ? lookup.findMasterBarByIndex(masterBar.masterBar.index) : null;
  if (!masterBar || !mbb) {
    hideCursor();
    return;
  }

  const x = cursorX(tick, beat, mbb);
  const { y, w, h } = mbb.realBounds;

  ui.barHighlight.hidden = false;
  ui.barHighlight.style.transform = `translate(${mbb.realBounds.x}px, ${y}px)`;
  ui.barHighlight.style.width = `${w}px`;
  ui.barHighlight.style.height = `${h}px`;

  ui.cursor.hidden = false;
  ui.cursor.style.transform = `translate(${x}px, ${y}px)`;
  ui.cursor.style.height = `${h}px`;

  if (ui.follow.checked) scrollIntoView(mbb);

  setStatus(`Bar ${masterBar.masterBar.index + 1} · Song ${Math.round(masterBar.tempo)} bpm · ${hostInfo}`);
}

requestAnimationFrame(update);
bridge.ready();
