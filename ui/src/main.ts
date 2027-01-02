import {setupLooper} from './looper';
import {setupSuites} from './suites';
import {setupTour} from './tour';
import {setupAmpCues} from './ampCues';
import {setupTakes} from './takes';
import { CloudLibrary } from './cloud';
import { setupBalance } from './balance';
import { Trainer } from './trainer';
import { Rhythm } from './rhythm';
import { SongLibrary } from './library';
import { Fretboard, pitch } from './fretboard';
import { upperBound } from './timeline';
import { VideoSync, type SyncPoint } from './video';
import * as alphaTab from '@coderline/alphatab';
import './style.css';
import { sections, shiftRange } from './passages';
import { setupInterface } from './audioInterface';
import { setupFlow8 } from './flow8';
import { setupStudio, read, store } from './studio';
import { updatePanels, setFocus, openJump, enableJump } from './workspace';
import { base64ToBytes, bytesToBase64, createBridge, type Session, type Transport } from './bridge';
import { fixForcedBeamsAcrossTuplets, resetAllForcedBeams } from './sanitize';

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
  trackList: el<HTMLUListElement>('track-list'),
  startBar: el<HTMLInputElement>('start-bar'),
  zoomOut: el<HTMLButtonElement>('zoom-out'),
  zoomIn: el<HTMLButtonElement>('zoom-in'),
  zoomVal: el<HTMLOutputElement>('zoom-val'),
  follow: el<HTMLButtonElement>('follow'),
  exportMidi: el<HTMLButtonElement>('export-midi'),
  status: el<HTMLSpanElement>('status'),
  loopInfo: el<HTMLSpanElement>('loop-info'),
  loopClear: el<HTMLButtonElement>('loop-clear'),
  loopToggle: el<HTMLButtonElement>('loop-toggle'),
  goStart: el<HTMLButtonElement>('go-start'),
  goPrev: el<HTMLButtonElement>('go-prev'),
  goNext: el<HTMLButtonElement>('go-next'),
  posTime: el<HTMLSpanElement>('pos-time'),
  posTotal: el<HTMLSpanElement>('pos-total'),
  posBar: el<HTMLButtonElement>('pos-bar'),
  strip: el<HTMLDivElement>('strip'),
  stripBars: el<HTMLDivElement>('strip-bars'),
  stripSections: el<HTMLDivElement>('strip-sections'),
  stripLoop: el<HTMLDivElement>('strip-loop'),
  stripHead: el<HTMLDivElement>('strip-head'),
  speedDown: el<HTMLButtonElement>('speed-down'),
  speedUp: el<HTMLButtonElement>('speed-up'),
  pPlayLabel: el<HTMLSpanElement>('p-play-label'),
  help: el<HTMLButtonElement>('help'),
  helpDialog: el<HTMLDialogElement>('help-dialog'),
  helpClose: el<HTMLButtonElement>('help-close'),
  overlays: el<HTMLDivElement>('overlays'),
  scoreWrap: el<HTMLDivElement>('score-wrap'),
  mode: el<HTMLSelectElement>('mode'),
  practiceControls: el<HTMLSpanElement>('practice-controls'),
  pPlay: el<HTMLButtonElement>('p-play'),
  pStop: el<HTMLButtonElement>('p-stop'),
  pSpeed: el<HTMLInputElement>('p-speed'),
  parts: el<HTMLElement>('part-controls'),
  part: el<HTMLSelectElement>('part'),
  partMute: el<HTMLButtonElement>('part-mute'),
  partSolo: el<HTMLButtonElement>('part-solo'),
  pSpeedLabel: el<HTMLSelectElement>('p-speed-label'),
  pBacking: el<HTMLButtonElement>('p-backing'),
  pBackingName: el<HTMLSpanElement>('p-backing-name'),
  pBackingClear: el<HTMLButtonElement>('p-backing-clear'),
  syncBacking: el<HTMLButtonElement>('sync-backing'),
  undoSync: el<HTMLButtonElement>('undo-sync'),
  backingResult: el<HTMLElement>('backing-result'),
  pOffset: el<HTMLInputElement>('p-offset'),
  pVolume: el<HTMLInputElement>('p-volume'),
  viewport: el<HTMLElement>('viewport'),
  empty: el<HTMLElement>('empty'),
  cursor: el<HTMLDivElement>('cursor'),
  barHighlight: el<HTMLDivElement>('bar-highlight'),
  alphaTab: el<HTMLDivElement>('alphatab'),
  emptyOpen: el<HTMLButtonElement>('empty-open'),
  sidebarToggle: el<HTMLButtonElement>('sidebar-toggle'),
  pVolumeVal: el<HTMLOutputElement>('p-volume-val'),
  muteBacking: el<HTMLButtonElement>('mute-backing'),
  mixInput: el<HTMLInputElement>('mix-input'),
  mixInputVal: el<HTMLOutputElement>('mix-input-val'),
  muteInput: el<HTMLButtonElement>('mute-input'),
  mixMaster: el<HTMLInputElement>('mix-master'),
  mixSynth: el<HTMLInputElement>('mix-synth'),
  mixSynthVal: el<HTMLOutputElement>('mix-synth-val'),
  muteSynth: el<HTMLButtonElement>('mute-synth'),
  mixMasterVal: el<HTMLOutputElement>('mix-master-val'),
  meterInput: el<HTMLDivElement>('meter-input'),
  meterOutput: el<HTMLDivElement>('meter-output'),
  paperScore: el<HTMLInputElement>('paper-score'),
};
const themeRadios = [...document.querySelectorAll<HTMLInputElement>('input[name="theme"]')];
const staveRadios = [...document.querySelectorAll<HTMLInputElement>('input[name="stave"]')];
const ZOOM_STEPS = [0.5, 0.6, 0.7, 0.8, 0.9, 1, 1.1, 1.25, 1.5, 1.75, 2];
/** In a normal browser, ?app shows the standalone app's layout (for UI work). */
const devAppMode = new URLSearchParams(location.search).has('app');

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
const view = {
  startBar: 1, trackIndex: 0, zoom: 1.5, staveProfile: 'default', loopFromBar: 0, loopToBar: 0,
  mode: 'host' as 'host' | 'practice', audioOffset: 0, speed: 1, volume: 1,
  inputGain: 1, masterGain: 1, inputMute: false, backingMute: false, loopEnabled: true,
  synthGain: 1, synthMute: false, trackMix: '', youtubeId: '', videoOffset: 0, videoSync: '',
};
/** Song tempo map in playback order: tick <-> milliseconds for the practice player. */
let tempoMap: { tick: number; ms: number; bpm: number }[] = [];
/** Practice position (s) where the current Play started; Stop returns here. */
let playStartPos = 0;
let practiceLoopKey = '';
let fileName = '';
let score: alphaTab.model.Score | null = null;
let tickLookup: alphaTab.midi.MidiTickLookup | null = null;
let rendered = false;
let transport: Transport & { receivedAt: number } = {
  ppq: 0, bpm: 120, num: 4, den: 4, playing: false, valid: false, receivedAt: performance.now(),
  looping: false, loopStart: 0, loopEnd: 0,
};
let lastBeat: FindBeatResult | null = null;
let lastSystem: unknown = null;
let lastStatus = '';
/** Render-failure recovery step for the current track: 0 none, 1 beams reset, 2 rhythm hidden. */
let recoveryStep = 0;
let renderNote = '';
let renderGeneration = 0;
let loopAnchor = 0;
let overlayKey = '';
let loopInfoKey = '';
let errorText = '';

// ---------------------------------------------------------------------------
// alphaTab
// ---------------------------------------------------------------------------
// Only the internal stream uses CC119 as a key tag. Export stays standard SMF1.
// Call the base methods with the original tick so grace-note offsets apply once.
class PlaybackMidiHandler extends alphaTab.midi.AlphaSynthMidiFileHandler {
  override addNoteBend(track: number, tick: number, channel: number, key: number, value: number) {
    this.addControlChange(track, tick, channel, 119 as alphaTab.midi.ControllerType, key);
    this.addBend(track, tick, channel, Math.max(0, Math.min(16383, value)));
  }
}

const api = new alphaTab.AlphaTabApi(ui.alphaTab, {
  core: {
    fontDirectory: new URL('./font/', document.baseURI).href,
    // Layout and drawing run in a web worker, so the page (cursor, transport,
    // meters) never stalls while a long score renders; only the systems that
    // are on screen are put into the page.
    useWorkers: true,
    enableLazyLoading: true,
  },
  display: {
    layoutMode: alphaTab.LayoutMode.Page,
    scale: 1.5,
    systemPaddingTop: 14,
    systemPaddingBottom: 14,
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
  const title = s.title.trim() || fileName.replace(/\.[^.]+$/, '');
  ui.fileName.textContent = s.artist ? title + ' — ' + s.artist : title;
  ui.fileName.title = fileName;
  resumeFollowing();
  lastBeat = null;

  // One MIDI pass gives both the tick lookup (playback order, repeats expanded)
  // for the cursor and the standard MIDI file the built-in synth plays.
  // Each step is guarded so one problem (unusual file data) doesn't stop the rest.
  let midi: alphaTab.midi.MidiFile | null = null;
  tickLookup = null;
  tempoMap = [];
  guarded('timing', () => {
    const m = new alphaTab.midi.MidiFile();
    m.format = alphaTab.midi.MidiFileFormat.MultiTrack;
    const generator = new alphaTab.midi.MidiFileGenerator(s, api.settings, new PlaybackMidiHandler(m, true));
    generator.generate();
    tempoMap = buildTempoMap(generator.tickLookup);
    tickLookup = generator.tickLookup;
    midi = m;
  });
  practiceLoopKey = '';

  if (!(view.trackIndex >= 0 && view.trackIndex < s.tracks.length)) {
    view.trackIndex = 0;
    api.renderTracks([s.tracks[0]]);
  }
  guarded('loop editor', setupRanges);
  guarded('metronome', () => rhythm.setScore(tickLookup, msAtTick));
  guarded('amp presets',()=>ampCues.load((tickLookup?.masterBars??[]).map(m=>({
    bar:m.masterBar.index+1,seconds:msAtTick(m.start)/1000
  })),s.masterBars.length));
  guarded('trainer', () => trainer.load(songKey));
  guarded('track list', buildTrackList);
  guarded('timeline', buildStrip);
  guarded('tab sound', () => loadSynth(midi));
  ui.exportMidi.disabled = false;
  ui.empty.hidden = true;
  trainer.importPassages(cloud.consume(localSession?.data),s.tracks.length);
  library.resume(songKey);
  library.loaded(s.title, s.artist, s.tracks[view.trackIndex]?.name ?? '', document.getElementById('info-tuning')!.textContent ?? '');
});

api.renderStarted.on(() => {
  rendered = false;
  overlayKey = '';
  hideCursor();
});
api.postRenderFinished.on(() => {
  rendered = true;
  expectedScrollTop = ui.viewport.scrollTop;
  renderGeneration++;
  lastBeat = null;
  lastSystem = null;
});
api.error.on((e) => {
  const message = (e as Error)?.message ?? String(e);
  if (score) onRenderFailed(message);
  else showError(`Could not open file: ${message}`);
});

/**
 * Drawing a part failed (an alphaTab bug triggered by unusual data). Retry with
 * progressively simpler display settings so the cursor still gets a layout,
 * and if even that fails, keep whatever layout exists so the cursor works
 * wherever bars were drawn.
 */
function onRenderFailed(message: string) {
  console.error(`Render failed (step ${recoveryStep}): ${message}`);
  const track = score?.tracks[view.trackIndex];
  if (score && track && recoveryStep === 0) {
    recoveryStep = 1;
    resetAllForcedBeams(track);
    renderNote = 'Simplified beaming in this part so it could be drawn';
    // renderScore, not render(): the score has changed and the worker has its own copy.
    api.renderScore(score, [view.trackIndex]);
    return;
  }
  if (score && recoveryStep === 1) {
    recoveryStep = 2;
    api.settings.notation.rhythmMode = alphaTab.TabRhythmMode.Hidden;
    api.updateSettings();
    renderNote = 'Rhythm marks hidden for this part because it could not be drawn';
    api.renderScore(score, [view.trackIndex]);
    return;
  }
  renderNote = `Part could not be fully drawn (${message})`;
  // Use the partial layout, if any, rather than leaving the cursor off.
  rendered = !!api.renderer.boundsLookup;
  renderGeneration++;
  lastBeat = null;
  lastSystem = null;
}

/** Undo recovery settings before drawing a different part. */
function resetRecovery() {
  recoveryStep = 0;
  renderNote = '';
  if (api.settings.notation.rhythmMode !== alphaTab.TabRhythmMode.Automatic) {
    api.settings.notation.rhythmMode = alphaTab.TabRhythmMode.Automatic;
    api.updateSettings();
  }
}
/** The song's video sync points (older songs saved a single offset). */
function videoSyncPoints(): SyncPoint[] {
  try {
    const p = view.videoSync ? JSON.parse(view.videoSync) : null;
    if (Array.isArray(p)) return p;
  } catch { /* fall back to the offset */ }
  return view.videoOffset ? [{ s: 0, v: view.videoOffset }] : [];
}

/** Run one step of loading; report a failure (with where it happened) instead of aborting. */
function guarded(what: string, fn: () => void) {
  try {
    fn();
  } catch (e) {
    console.error(`${what} failed`, e);
    showError(`${what}: ${(e as Error)?.message ?? e}`);
  }
}

window.addEventListener('error', (e) => {
  console.error('Uncaught', e.error ?? e.message, e.filename, e.lineno);
  // Name the first frame of our own code (or the source), so a report says where it came from.
  const stack = String((e.error as Error | undefined)?.stack ?? '');
  const frame = stack.split('\n').slice(1).find((l) => l.includes('/assets/')) ?? '';
  const where = frame.match(/at (\S+)/)?.[1] ?? '';
  showError(`${e.message}${where ? ` (in ${where})` : ''}`);
});
window.addEventListener('unhandledrejection', (e) => showError(String(e.reason?.message ?? e.reason)));

function showError(text: string) {
  errorText = text;
  console.error(text);
}

// ---------------------------------------------------------------------------
// Bridge to the plugin
// ---------------------------------------------------------------------------
const fretboard = new Fretboard();
const bridge = createBridge();
setupFlow8();
setupInterface();
const library = new SongLibrary(bridge);
const transcribeStart=el<HTMLButtonElement>('transcribe-start');
transcribeStart.hidden=!devAppMode;
transcribeStart.onclick=document.querySelector<HTMLButtonElement>('[data-transcribe]')!.onclick=async()=>{
  practiceStop();
  try{
    const module=await import('./transcribe');
    module.transcribe(localSession);
  }catch{
    window.alert('Could not load the local transcriber. Restart Overwound and try again.');
  }
};
let localSession: Session | undefined;
const cloud = new CloudLibrary(() => {
  const s=localSession;
  if(!s?.libraryId || !s.data || !score)return null;
  const instruments=new Set(score.tracks.map(track=>{
    if(track.isPercussion)return 'Drums';
    const program=track.playbackInfo.program;
    if(program>=32 && program<=39)return 'Bass';
    if(program>=24 && program<=31)return 'Guitar';
    if(program<=7)return 'Piano';
    return 'Other';
  }));
  const staff=score.tracks[view.trackIndex]?.staves[0];
  return {
    localId:s.libraryId, data:s.data, score_name:s.name.slice(-200), title:score.title.trim()||s.name,
    artist:score.artist, instruments:[...instruments].join(', '), capo:staff?.capo||0,
    tuning:el('info-tuning').hidden?'':el('info-tuning').textContent||'', youtube:view.youtubeId, points:videoSyncPoints(),
    audio_ext:s.hasBackingTrack?s.backingTrack?.split('.').pop()?.toLowerCase()||'':'',
    audio_offset:view.audioOffset
  };
},bytes=>{
  const imported=alphaTab.importer.ScoreLoader.loadScoreFromBytes(bytes,new alphaTab.Settings());
  return !!imported.tracks.length && !!imported.masterBars.length;
});
library.attach(cloud);
bridge.onCandidate?.(({ id, data }) => {
  try {
    const imported = alphaTab.importer.ScoreLoader.loadScoreFromBytes(base64ToBytes(data), new alphaTab.Settings());
    const tuning = imported.tracks[0]?.staves[0]?.tuning ?? [];
    bridge.library?.({ cmd: 'validated', id, ok: !!imported.tracks.length && !!imported.masterBars.length,
      title: imported.title, artist: imported.artist, tuning: [...tuning].reverse().map(v => pitch(v)).join(' ') });
  } catch {
    bridge.library?.({ cmd: 'validated', id, ok: false });
  }
});
const rhythm = new Rhythm(bridge);
let songKey = '';
const mixMode = el<HTMLSelectElement>('mix-mode');
const voice = el<HTMLSelectElement>('voice');
let voices: Record<number,number> = {};
for (const [i, name] of ['Nylon','Steel','Jazz','Clean','Muted','Overdrive','Distortion','Harmonics','Acoustic bass','Finger bass','Pick bass','Fretless'].entries())
  voice.add(new Option(name, String(24+i)));
for(const [name,program] of [['Piano',0],['Organ',16],['Strings',48],['Synth',80]] as const)
  voice.add(new Option(name,String(program)));
voice.onchange = () => {
  voices[view.trackIndex] = Number(voice.value);
  store('voices.'+songKey, voices);
  sendTrackMix();
};
mixMode.onchange = () => {
  store('mix.'+songKey,mixMode.value);
  markTracks();
  sendTrackMix();
  sendMix();
};
const studio = setupStudio(bridge, {
  'Play / pause': togglePlay, 'Loop': toggleLoop, 'Restart': goToStart,
  'Previous bar':()=>stepBar(-1), 'Next bar':()=>stepBar(1),
  'Faster':()=>stepSpeed(0.05), 'Slower':()=>stepSpeed(-0.05),
  'Metronome':()=>el('metronome').click(), 'Focus':()=>el('focus').click(),
  'Set A':()=>el('mark-a').click(), 'Set B':()=>el('mark-b').click(),
});

const trainer = new Trainer({
  part:()=>view.trackIndex, select:selectTrack,
  view, setLoop, setSpeed, play: practicePlay, stop: practiceStop, seek: goToStart,
  bounds: () => preciseLoop,
  restoreBounds: (bounds) => {
    if (bounds && Number.isFinite(bounds.start) && Number.isFinite(bounds.end)
        && bounds.start >= 0 && bounds.end > bounds.start
        && bounds.end <= (tickLookup?.masterBars.at(-1)?.end ?? 0)) {
      preciseLoop = bounds;
      showBounds();
      saveView();
    }
  },
  sync: syncPracticeLoop, barCount: () => score?.masterBars.length ?? 0,
});

// YouTube video in a floating panel, following the tab's clock.
const video = new VideoSync(
  {
    barAtCursor: () => {
      const bars = tickLookup?.masterBars;
      if (!bars?.length) return null;
      const i = Math.max(0, playbackBarAt(currentTick() + 2));
      return { bar: bars[i].masterBar.index + 1, seconds: msAtTick(bars[i].start) / 1000 };
    },
    beatsFrom: (fromSeconds, count) => {
      const out: number[] = [];
      const bars = tickLookup?.masterBars ?? [];
      let tick = tickAtMs(fromSeconds * 1000);
      for (let k = 0; k < count; k++) {
        out.push(msAtTick(tick) / 1000);
        const m = bars[Math.max(0, playbackBarAt(tick + 1))]?.masterBar;
        tick += (TICKS_PER_QUARTER * 4) / (m?.timeSignatureDenominator ?? 4);
      }
      return out;
    },
    scoreSeconds: () => {
      if (!score || !tickLookup) return null;
      if (view.mode === 'practice') return currentPracticePos() - view.audioOffset;
      return transport.valid ? msAtTick(currentTick()) / 1000 : null;
    },
    playing: () => (view.mode === 'practice' ? !!transport.pPlaying && !(looper.active && (transport.deck?.free || transport.deck?.intro)) : transport.playing),
    rate: () => (view.mode === 'practice' ? view.speed : 1),
  },
  {
    soundChanged: () => sendMix(),
    backingOffset: () => bridge.inPlugin && document.body.classList.contains('has-backing') ? view.audioOffset : null,
    autoSync: () => startSync(true),
    restoreBacking: applyOffset,
    cancelSync: () => { if (videoMatching) resetSync(); },
    userPlay: () => { if (view.mode === 'practice' && !transport.pPlaying) practicePlay(); },
    userPause: () => { if (view.mode === 'practice' && transport.pPlaying) togglePlay(); },
    userSeek: (seconds) => { if (view.mode === 'practice') seekToTick(tickAtMs(Math.max(0, seconds) * 1000)); },
    changed: (id, points) => {
      view.youtubeId = id;
      view.videoSync = points.length ? JSON.stringify(points) : '';
      view.videoOffset = points.length ? points[0].v - points[0].s : 0;
      saveView();
    },
  },
);

const monitor=el<HTMLDetailsElement>('monitor');
const latency=el<HTMLInputElement>('latency');
latency.value=read('latency','0');
latency.onchange=()=>{if(latency.validity.valid)store('latency',latency.value);};
monitor.ontoggle=()=>bridge.practice({cmd:'monitor',enabled:monitor.open});
const ampCues=setupAmpCues(()=>currentBarIndex()+1,bar=>{
  const target=tickLookup?.masterBars.find(m=>m.masterBar.index===bar-1);
  if(target)seekToTick(target.start);
},()=>!!transport.pPlaying);
const looper=setupLooper(bridge,(from,to,speed)=>{
  if(!tickLookup || !from || !score)return null;
  const all=tickLookup.masterBars;
  const first=all.findIndex(b=>b.masterBar.index+1===from);
  const last=all.findIndex((b,i)=>i>=first&&b.masterBar.index+1===to);
  if(first<0||last<first)return null;
  const begin=Math.max(0,first-4);
  const bars=all.slice(begin,last+1).map(b=>{
    const {timeSignatureNumerator:num,timeSignatureDenominator:den}=b.masterBar;
    const step=960*4*(den===8&&num>=6&&num%3===0?3:1)/den;
    const beats:number[]=[];
    for(let i=b.start;i<b.end&&beats.length<128;i+=step)beats.push(practiceSecondsAt(i));
    return {start:practiceSecondsAt(b.start),end:practiceSecondsAt(b.end),beats};
  });
  return {bars,first:first-begin,last:last-begin,speed,
    label:'Bars '+from+'–'+to+' · '+Math.round(speed*100)+'%'};
},(from,to,speed)=>{setSpeed(speed);useBars(from,to);},()=>view.inputMute||view.inputGain===0,()=>{
  const total=score?.masterBars.length??0;
  const from=view.loopFromBar||Math.max(1,currentBarIndex()+1);
  return {from,to:view.loopToBar||Math.min(total,from+3),total,speed:view.speed,
    title:score?.title||fileName};
});
const takes=setupTakes({
  section:()=>{
    const loop=loopActive()?practiceLoopTicks():null;
    return {
      start:loop?Math.max(0,practiceSecondsAt(loop.start)):currentPracticePos(),
      loop:loop?(view.loopFromBar===view.loopToBar?'Bar '+view.loopFromBar:'Bars '+view.loopFromBar+'–'+view.loopToBar):'',
      playback:!!score||document.body.classList.contains('has-backing'),
      wraps:transport.pLoopCount??0,
      playing:!!transport.pPlaying
    };
  },
  play:(seconds)=>{setPracticePos(seconds);practicePlay();},
  stop:practiceStop
});
const suites = setupSuites(bridge,()=>looper.active,()=>takes.active,()=>!!transport.pPlaying);
const tour = setupTour(()=>bridge.openFile(),()=>takes.active || looper.active || !!transport.pPlaying);
const balance = setupBalance(
  () => ({ inputGain: view.inputGain, synthGain: view.synthGain, masterGain: view.masterGain, volume: view.volume }),
  gains => {
    Object.assign(view, gains);
    syncMixFaders();
    sendMix();
    saveView();
  }
);
bridge.onTransport((t) => {
  looper.frame(t.deck,t.iLvl);
  suites.frame(t.metroStep);
  takes.frame(t);
  balance.frame(t);
  transport = { ...t, receivedAt: performance.now() };
  ampCues.follow();
  if (monitor.open && t.pitchHz!==undefined) {
    const note = 69 + 12*Math.log2(t.pitchHz/440);
    const cents = Math.round(100*(note-Math.round(note)));
    el('pitch-check').textContent=t.pitchHz>0 ? pitch(Math.round(note),true)+' '+(cents>0?'+':'')+cents+'¢' : 'Listening…';
  }
  if (monitor.open && t.attack!==undefined && t.pPlaying) {
    const speed=t.pSpeed||1;
    const at=t.attack-view.audioOffset-Math.max(0,Math.min(500,Number(latency.value)))*speed/1000;
    const delta=Math.round(1000*(at-rhythm.nearest(at))/speed);
    el('attack-check').textContent=Number.isFinite(delta) ? Math.abs(delta)<10?'On beat':Math.abs(delta)+' ms '+(delta<0?'early':'late') : '';
  }
  if(!looper.active)trainer.tick(t);
  rhythm.update(t.pCount ?? 0);
  if (t.analysisId !== undefined && t.analysisId === pendingSync) finishSync(t.suggestedOffset);
});

bridge.onSession((s: Session) => {
  balance.reset();
  studio.session(!!s.app);
  localSession=s;
  looper.session(!!s.app,s.libraryId||'');
  suites.session(!!s.app);
  ampCues.session(s.app?s.libraryId||'':'');
  cloud.close();
  library.session(s);
  tour.session(s);
  transcribeStart.hidden=!s.app&&!devAppMode;
  trainer.publish=s.app && s.libraryId ? ()=>{trainer.save();cloud.open(true);} : undefined;
  resetBounds();
  songKey = s.libraryId || s.name;
  voices = read('voices.'+songKey, {});
  mixMode.value = read('mix.'+songKey, 'custom');
  mixMode.options[4].disabled = !s.hasBackingTrack;
  if (!mixMode.value || (mixMode.value === 'recording' && !s.hasBackingTrack)) mixMode.value='custom';
  playStartPos = s.resumePosition ?? 0;
  enableJump(false);
  resetSync();
  view.startBar = s.startBar ?? 1;
  view.trackIndex = s.trackIndex ?? 0;
  view.zoom = s.zoom || 1.5;
  view.staveProfile = s.staveProfile || 'default';
  view.loopFromBar = s.loopFromBar ?? 0;
  view.loopToBar = s.loopToBar ?? 0;
  const isApp = !!s.app || devAppMode;
  document.body.classList.toggle('app', isApp);
  if (isApp) document.title = 'Overwound';
  view.mode = isApp || s.mode === 'practice' ? 'practice' : 'host';
  view.inputGain = s.inputGain ?? 1;
  view.masterGain = s.masterGain ?? 1;
  view.inputMute = !!s.inputMute;
  view.backingMute = !!s.backingMute;
  view.loopEnabled = s.loopEnabled ?? true;
  savedLoop = s.loopSettings || '';
  view.synthGain = s.synthGain ?? 1;
  view.synthMute = !!s.synthMute;
  view.trackMix = s.trackMix ?? '';
  view.youtubeId = s.youtubeId ?? '';
  view.videoOffset = s.videoOffset ?? 0;
  view.videoSync = s.videoSync ?? '';
  try { trackMix = view.trackMix ? JSON.parse(view.trackMix) : {}; } catch { trackMix = {}; }
  document.body.classList.toggle('has-backing', !!s.hasBackingTrack);
  view.audioOffset = s.audioOffset ?? 0;
  view.speed = s.speed || 1;
  view.volume = s.volume ?? 1;
  loopAnchor = view.loopFromBar;
  showBounds();
  ui.pBackingName.textContent = s.backingTrack ? s.backingTrack.split(/[\\/]/).pop()! : s.hasBackingTrack ? 'Loaded' : '';
  ui.pBackingName.title = s.backingTrack || 'The tab plays by itself; add a recording to play along with it too';
  if (s.backingTrack && !s.hasBackingTrack) {
    ui.pBackingName.textContent = 'Unavailable: ' + ui.pBackingName.textContent;
    ui.pBackingName.title = 'Could not load ' + s.backingTrack + '. Add the recording again or remove it.';
  }
  ui.pBacking.textContent = s.hasBackingTrack ? 'Replace…' : s.backingTrack ? 'Relink…' : 'Add track…';
  ui.pBackingClear.hidden = !s.hasBackingTrack && !s.backingTrack;
  bridge.practice({ cmd: 'speed', speed: view.speed });
  sendMix();
  practiceLoopKey = '';
  syncControls();

  errorText = '';
  resetRecovery();
  if (!s.data) {
    clearScore();
    return;
  }

  fileName = s.name;
  ui.fileName.textContent = s.name;
  applyDisplaySettings();

  let loaded: alphaTab.model.Score;
  try {
    loaded = alphaTab.importer.ScoreLoader.loadScoreFromBytes(base64ToBytes(s.data), api.settings);
  } catch (e) {
    clearScore();
    showError(`Could not open file: ${(e as Error)?.message ?? e}`);
    return;
  }
  ui.scoreWrap.hidden = false;
  video.setSong(view.youtubeId, videoSyncPoints());
  const fixed = fixForcedBeamsAcrossTuplets(loaded);
  if (fixed > 0) console.info(`Adjusted beaming on ${fixed} beat(s) to avoid an alphaTab drawing bug`);
  if (view.trackIndex >= loaded.tracks.length) view.trackIndex = 0;
  // Phrase breaks cap the row length while still letting dense bars wrap sooner.
  loaded.stylesheet.barNumberDisplay = alphaTab.model.BarNumberDisplay.AllBars;
  for (const track of loaded.tracks) {
    for (let bar = 4; bar < loaded.masterBars.length; bar += 4) track.addLineBreaks(bar);
  }
  applyStaffDisplay(loaded);
  api.renderScore(loaded, [view.trackIndex]);
});

function clearScore() {
  trainer.load('');
  rhythm.setScore(null, msAtTick);
  score = null;
  tickLookup = null;
  tempoMap = [];
  rendered = false;
  lastBeat = null;
  lastSystem = null;
  fileName = '';
  ui.fileName.textContent = 'No file loaded';
  ui.exportMidi.disabled = true;
  ui.scoreWrap.hidden = true;
  ui.empty.hidden = false;
  ui.overlays.replaceChildren();
  hideCursor();
  buildTrackList();
  buildStrip();
  loadSynth(null);
  video.setSong('', []);
}

function saveView() {
  const loopSettings = savedLoop = JSON.stringify({ bounds:preciseLoop, lead:lead.value, rest:rest.value });
  bridge.saveViewSettings({ ...view, loopSettings });
  if (mixMode.value !== "custom" || video.audible) sendMix();
}

function syncControls() {
  ui.startBar.value = String(view.startBar);
  ui.zoomVal.textContent = `${Math.round(view.zoom * 100)}%`;
  for (const r of staveRadios) r.checked = r.value === view.staveProfile;
  markSelectedTrack();
  ui.mode.value = view.mode;
  ui.loopToggle.setAttribute('aria-pressed', String(view.loopEnabled && !!view.loopFromBar));
  document.body.classList.toggle('practice', view.mode === 'practice');
  updatePanels();
  ui.pSpeed.value = String(Math.round(view.speed * 100));
  showSpeed();
  ui.pOffset.value = String(view.audioOffset);
  syncMixFaders();
}

function syncMixFaders() {
  ui.pVolume.value = String(Math.round(view.volume * 100));
  ui.mixInput.value = String(Math.round(view.inputGain * 100));
  ui.mixMaster.value = String(Math.round(view.masterGain * 100));
  ui.mixSynth.value = String(Math.round(view.synthGain * 100));
  showMix();
}

function showSpeed() {
  const pct = `${Math.round(view.speed * 100)}%`;
  ui.pSpeedLabel.value = pct;
  if (ui.pSpeedLabel.selectedIndex < 0) {
    ui.pSpeedLabel.options[0].text = pct;
    ui.pSpeedLabel.selectedIndex = 0;
  }
  ui.pSpeed.setAttribute('aria-valuetext', pct);
}

// ---------------------------------------------------------------------------
// Mix: guitar (the live input), backing track and master levels
// ---------------------------------------------------------------------------
function dbText(gain: number) {
  if (gain <= 0.0001) return '-\u221e dB';
  const db = 20 * Math.log10(gain);
  return `${db > 0 ? '+' : ''}${db.toFixed(1)} dB`;
}

function showMix() {
  const rows: [HTMLInputElement, HTMLOutputElement, HTMLButtonElement | null, number, boolean][] = [
    [ui.mixInput, ui.mixInputVal, ui.muteInput, view.inputGain, view.inputMute],
    [ui.pVolume, ui.pVolumeVal, ui.muteBacking, view.volume, video.audible || (mixMode.value === 'custom' ? view.backingMute : mixMode.value !== 'recording')],
    [ui.mixMaster, ui.mixMasterVal, null, view.masterGain, false],
    [ui.mixSynth, ui.mixSynthVal, ui.muteSynth, view.synthGain, mixMode.value === 'custom' ? view.synthMute : mixMode.value === 'recording'],
  ];
  for (const [slider, out, mute, gain, muted] of rows) {
    const text = muted ? 'Muted' : dbText(gain);
    out.textContent = text;
    slider.setAttribute('aria-valuetext', text);
    mute?.setAttribute('aria-pressed', String(muted));
  }
}

function sendMix() {
  bridge.practice({ cmd: 'mix', input: view.inputMute ? 0 : view.inputGain, master: view.masterGain });
  const mode = mixMode.value;
  const recording = mode === 'recording';
  for (const control of [ui.muteSynth,ui.muteBacking]) control.disabled=mode!=='custom';
  ui.muteBacking.disabled ||= video.audible;
  ui.pVolume.disabled = video.audible;
  showMix();
  const custom = mode === 'custom';
  bridge.practice({ cmd: 'volume', volume: !video.audible && (custom ? !view.backingMute : recording) ? view.volume : 0 });
  bridge.practice({ cmd: 'synthVolume', volume: (custom ? view.synthMute : recording) ? 0 : view.synthGain });
}

function bindFader(slider: HTMLInputElement, set: (gain: number) => void) {
  slider.addEventListener('input', () => {
    set(Number(slider.value) / 100);
    showMix();
    sendMix();
  });
  slider.addEventListener('change', () => saveView());
  slider.addEventListener('dblclick', () => {
    slider.value = '100';
    set(1);
    showMix();
    sendMix();
    saveView();
  });
}

bindFader(ui.mixInput, (g) => (view.inputGain = g));
bindFader(ui.pVolume, (g) => (view.volume = g));
bindFader(ui.mixMaster, (g) => (view.masterGain = g));
const room = el<HTMLInputElement>('tab-room');
const roomValue = el<HTMLOutputElement>('tab-room-value');
function updateRoom() {
  roomValue.value = room.valueAsNumber ? room.value + '%' : 'Dry';
  bridge.practice({ cmd: 'synthRoom', amount: room.valueAsNumber / 100 });
}
try {
  const saved = localStorage.getItem('spt.tabRoom');
  if (saved !== null && Number.isFinite(Number(saved))) room.value = saved;
} catch { /* Storage may be unavailable in a host. */ }
room.oninput = updateRoom;
room.onchange = () => { try { localStorage.setItem('spt.tabRoom', room.value); } catch {} };
updateRoom();

bindFader(ui.mixSynth, (g) => (view.synthGain = g));
ui.muteSynth.addEventListener('click', () => {
  view.synthMute = !view.synthMute;
  showMix();
  sendMix();
  saveView();
});

ui.muteInput.addEventListener('click', () => {
  view.inputMute = !view.inputMute;
  showMix();
  sendMix();
  saveView();
});
ui.muteBacking.addEventListener('click', () => {
  view.backingMute = !view.backingMute;
  showMix();
  sendMix();
  saveView();
});

/** Peak meter with a short hold: -60 dB .. 0 dB across the bar. */
const meterState = new Map<HTMLDivElement, number>();
function updateMeter(meter: HTMLDivElement, peak: number | undefined) {
  const db = peak && peak > 0 ? 20 * Math.log10(peak) : -100;
  const frac = Math.min(1, Math.max(0, (db + 60) / 60));
  const shown = Math.max(frac, (meterState.get(meter) ?? 0) - 0.02);
  meterState.set(meter, shown);
  meter.style.width = `${(shown * 100).toFixed(1)}%`;
  meter.classList.toggle('hot', db > -6 && db < 0);
  meter.classList.toggle('clip', db >= 0);
}

// ---------------------------------------------------------------------------
// Appearance: light / dark / system theme, and a dark score to match
// ---------------------------------------------------------------------------
const darkQuery = window.matchMedia('(prefers-color-scheme: dark)');

function storedTheme() {
  try { return localStorage.getItem('spt.theme') || 'system'; } catch { return 'system'; }
}
function storedPaper() {
  try { return localStorage.getItem('spt.paperScore') === '1'; } catch { return false; }
}

let scoreIsDark: boolean | null = null;

function applyTheme() {
  const theme = storedTheme();
  const paper = storedPaper();
  document.documentElement.dataset.theme = theme;
  document.documentElement.classList.toggle('paper-score', paper);
  for (const r of themeRadios) r.checked = r.value === theme;
  ui.paperScore.checked = paper;

  const dark = theme === 'dark' || (theme === 'system' && darkQuery.matches);
  ui.paperScore.disabled = !dark;
  const darkScore = dark && !paper;
  if (darkScore === scoreIsDark) return;
  scoreIsDark = darkScore;

  const res = api.settings.display.resources as any;
  const c = (hex: string) => alphaTab.model.Color.fromJson(hex)!;
  const palette = getComputedStyle(document.documentElement);
  const sheet = (role:string) => c(palette.getPropertyValue('--paper-' + role).trim());
  res.barNumberFont.size = 13;
  res.mainGlyphColor = sheet('ink');
  res.secondaryGlyphColor = sheet('soft');
  res.scoreInfoColor = sheet('ink');
  res.staffLineColor = sheet('soft');
  res.barSeparatorColor = sheet('ink');
  res.barNumberColor = sheet('accent');
  api.updateSettings();
  if (score) {
    rendered = false;
    api.render();
  }
}

for (const r of themeRadios) {
  r.addEventListener('change', () => {
    try { localStorage.setItem('spt.theme', r.value); } catch { /* storage unavailable */ }
    applyTheme();
  });
}
ui.paperScore.addEventListener('change', () => {
  try { localStorage.setItem('spt.paperScore', ui.paperScore.checked ? '1' : '0'); } catch { /* storage unavailable */ }
  applyTheme();
});
darkQuery.addEventListener('change', () => applyTheme());

// ---------------------------------------------------------------------------
// Sidebar
// ---------------------------------------------------------------------------
const compactSidebar = matchMedia('(max-width: 860px)');
function setSidebar(open: boolean, remember: boolean) {
  document.body.classList.toggle('sidebar-hidden', !open);
  ui.sidebarToggle.setAttribute('aria-expanded', String(open));
  if (remember && !compactSidebar.matches) {
    try { localStorage.setItem('spt.sidebar', open ? '1' : '0'); } catch { /* storage unavailable */ }
  }
}
ui.sidebarToggle.addEventListener('click', () => setSidebar(document.body.classList.contains('sidebar-hidden'), true));
function restoreSidebar() {
  let saved: string | null = null;
  try { saved = localStorage.getItem('spt.sidebar'); } catch { /* storage unavailable */ }
  setSidebar(!compactSidebar.matches && saved === '1', false);
}
restoreSidebar();
compactSidebar.addEventListener('change', restoreSidebar);
ui.viewport.addEventListener('pointerdown', () => {
  if (compactSidebar.matches) setSidebar(false, false);
});

function applyDisplaySettings() {
  api.settings.display.scale = view.zoom;
  // The title and artist already appear in the toolbar.
  api.settings.notation.elements.set(alphaTab.NotationElement.ScoreTitle, false);
  api.settings.notation.elements.set(alphaTab.NotationElement.ScoreArtist, false);
  // The Tab / Both / Notes choice is applied to the staves themselves (below), not
  // through alphaTab's stave profiles: a profile that asks for notation a staff
  // doesn't have (e.g. "Notes" on a tab-only part, "Tab" on drums) leaves the
  // system empty and alphaTab 1.9 crashes ("reading 'staves'").
  api.settings.display.staveProfile = alphaTab.StaveProfile.Default;
  api.updateSettings();
  if (score) applyStaffDisplay(score);
}

interface StaffDisplay { tab: boolean; notation: boolean; slash: boolean; numbered: boolean }
const fileStaffDisplay = new WeakMap<alphaTab.model.Staff, StaffDisplay>();

/** Show tab / notation per staff for the chosen view, always leaving something drawable. */
function applyStaffDisplay(s: alphaTab.model.Score) {
  for (const track of s.tracks) {
    for (const staff of track.staves) {
      let file = fileStaffDisplay.get(staff);
      if (!file) {
        file = { tab: staff.showTablature, notation: staff.showStandardNotation, slash: staff.showSlash, numbered: staff.showNumbered };
        fileStaffDisplay.set(staff, file);
      }
      const canTab = !staff.isPercussion && staff.tuning.length > 0;
      let d: StaffDisplay;
      switch (view.staveProfile) {
        case 'tab': d = { tab: canTab, notation: !canTab, slash: false, numbered: false }; break;
        case 'scoretab': d = { tab: canTab, notation: true, slash: false, numbered: false }; break;
        case 'score': d = { tab: false, notation: true, slash: false, numbered: false }; break;
        default: d = { ...file, tab: file.tab && canTab };
      }
      if (!d.tab && !d.notation && !d.slash && !d.numbered) d.notation = true;
      staff.showTablature = d.tab;
      staff.showStandardNotation = d.notation;
      staff.showSlash = d.slash;
      staff.showNumbered = d.numbered;
    }
  }
}

// ---------------------------------------------------------------------------
// Toolbar
// ---------------------------------------------------------------------------
ui.open.addEventListener('click', () => bridge.openFile());
ui.emptyOpen.addEventListener('click', () => bridge.openFile());

// ---------------------------------------------------------------------------
// Track list: pick the track to show; mute / solo / volume for the tab's sound
// ---------------------------------------------------------------------------
interface TrackMixEntry { m?: boolean; s?: boolean; v?: number }
let trackMix: Record<number, TrackMixEntry> = {};
const TRACK_COLORS = ['#e8833a', '#4f8fd6', '#3aa676', '#b067c9', '#d6b23a', '#d65a6f', '#3ab0b0', '#8a8f99'];
let expandedTrack = -1;

function trackLabel(t: alphaTab.model.Track) {
  if (t.isPercussion) return 'Drums';
  const strings = t.staves[0]?.tuning?.length ?? 0;
  return strings ? `${strings}-string` : '';
}

const trackFilter = el<HTMLInputElement>('track-filter');
const clearMS = el<HTMLButtonElement>('clear-ms');
trackFilter.oninput = () => {
  const query = trackFilter.value.trim().toLocaleLowerCase();
  let matches = 0;
  for (const row of ui.trackList.querySelectorAll<HTMLLIElement>('.track')) {
    row.hidden = !row.querySelector('.track-text')!.textContent!.toLocaleLowerCase().includes(query);
    if (!row.hidden) ++matches;
  }
  el('track-empty').hidden = matches > 0;
};
el('track-bank').addEventListener('bankview', () => {
  trackFilter.value = '';
  trackFilter.dispatchEvent(new Event('input'));
  markTracks();
});
clearMS.onclick = () => {
  for (const [index, item] of Object.entries(trackMix)) {
    if (item.v === undefined) delete trackMix[Number(index)];
    else trackMix[Number(index)] = {v: item.v};
  }
  markTracks();
  sendTrackMix();
  saveView();
};
function buildTrackList() {
  const tracks = score?.tracks ?? [];
  ui.parts.hidden = tracks.length === 0;
  ui.part.replaceChildren(...tracks.map((t, i) => new Option(t.name || `Track ${i + 1}`, String(i))));
  document.body.classList.toggle('has-score', tracks.length > 0);
  updatePanels();
  expandedTrack = -1;
  trackFilter.value = '';
  trackFilter.hidden = tracks.length < 5;
  el('track-empty').hidden = true;
  ui.trackList.replaceChildren(...tracks.map((t, i) => {
    const mix = trackMix[i] ?? {};
    const li = document.createElement('li');
    li.className = 'track';
    li.dataset.index = String(i);
    li.style.setProperty('--track-color', TRACK_COLORS[i % TRACK_COLORS.length]);
    const name = t.name || `Track ${i + 1}`;
    li.innerHTML = `
      <div class="track-row">
        <button class="track-pick" type="button" title="Show this track">
          <span class="dot" aria-hidden="true"></span>
          <span class="track-text"><span class="track-name"></span><span class="track-info"></span></span>
        </button>
        <button class="track-more icon-btn small" type="button" aria-expanded="false" title="Track volume">
          <svg aria-hidden="true"><use href="#i-chevron" /></svg><span class="sr-only">Volume for ${escapeHtml(name)}</span>
        </button>
        <button class="track-mute" type="button" aria-pressed="false" title="Mute this track's sound">M<span class="sr-only"> (mute ${escapeHtml(name)})</span></button>
        <button class="track-solo" type="button" aria-pressed="false" title="Solo: hear only this track">S<span class="sr-only"> (solo ${escapeHtml(name)})</span></button>
      </div>
      <div class="track-vol" hidden>
        <input type="range" min="0" max="150" step="1" aria-label="Volume for ${escapeHtml(name)}" title="Double-click for 0 dB" />
        <output></output>
      </div>`;
    li.querySelector('.track-name')!.textContent = name;
    li.querySelector('.track-info')!.textContent = trackLabel(t);
    li.querySelector<HTMLButtonElement>('.track-pick')!.addEventListener('click', () => selectTrack(i));
    li.querySelector<HTMLButtonElement>('.track-mute')!.addEventListener('click', e => setTrackMix(i, { m: (e.currentTarget as HTMLButtonElement).getAttribute('aria-pressed') !== 'true' }));
    li.querySelector<HTMLButtonElement>('.track-solo')!.addEventListener('click', e => setTrackMix(i, { s: (e.currentTarget as HTMLButtonElement).getAttribute('aria-pressed') !== 'true' }));
    li.querySelector<HTMLButtonElement>('.track-more')!.addEventListener('click', () => {
      expandedTrack = expandedTrack === i ? -1 : i;
      markTracks();
    });
    const vol = li.querySelector<HTMLInputElement>('.track-vol input')!;
    vol.value = String(Math.round((mix.v ?? 1) * 100));
    vol.addEventListener('input', () => setTrackMix(i, { v: Number(vol.value) / 100 }, false));
    vol.addEventListener('change', () => saveView());
    vol.addEventListener('dblclick', () => { vol.value = '100'; setTrackMix(i, { v: 1 }); });
    return li;
  }));
  markTracks();
  updateSongInfo();
}

function escapeHtml(text: string) {
  return text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

function markSelectedTrack() { markTracks(); }

ui.part.addEventListener('change', () => selectTrack(ui.part.selectedIndex));
ui.partMute.addEventListener('click', e => setTrackMix(view.trackIndex, { m: (e.currentTarget as HTMLButtonElement).getAttribute('aria-pressed') !== 'true' }));
ui.partSolo.addEventListener('click', e => setTrackMix(view.trackIndex, { s: (e.currentTarget as HTMLButtonElement).getAttribute('aria-pressed') !== 'true' }));

function markTracks() {
  ui.part.selectedIndex = view.trackIndex;
  const custom = mixMode.value === 'custom';
  const mixer = !!ui.trackList.closest('#mix-tracks');
  const muted = (i: number) => custom ? !!trackMix[i]?.m : mixMode.value === 'recording' || (mixMode.value === 'minus' && i === view.trackIndex);
  clearMS.hidden = !custom || !Object.values(trackMix).some(m => m.m || m.s);
  el('track-note').hidden = custom || !mixer;
  ui.partMute.setAttribute('aria-pressed', String(muted(view.trackIndex)));
  ui.partSolo.setAttribute('aria-pressed', String(custom && !!trackMix[view.trackIndex]?.s));
  const anySolo = Object.values(trackMix).some((m) => m.s);
  for (const li of ui.trackList.querySelectorAll<HTMLLIElement>('.track')) {
    const i = Number(li.dataset.index);
    const mix = trackMix[i] ?? {};
    const selected = i === view.trackIndex;
    li.classList.toggle('selected', selected);
    li.querySelector('.track-pick')!.setAttribute('aria-current', selected ? 'true' : 'false');
    li.querySelector('.track-mute')!.setAttribute('aria-pressed', String(muted(i)));
    li.querySelector('.track-solo')!.setAttribute('aria-pressed', String(custom && !!mix.s));
    li.classList.toggle('silent', mixMode.value==='custom' ? !!mix.m || (anySolo && !mix.s)
      : mixMode.value==='recording' || (mixMode.value==='minus' && selected));
    const open = mixer || expandedTrack === i;
    li.querySelector('.track-more')!.setAttribute('aria-expanded', String(open));
    (li.querySelector('.track-vol') as HTMLElement).hidden = !open;
    const out = li.querySelector('.track-vol output')!;
    const volume = custom ? (mix.v ?? 1) : mixMode.value === 'learn' && !selected ? 0.32 : 1;
    li.querySelector<HTMLInputElement>('.track-vol input')!.value = String(Math.round(volume * 100));
    out.textContent = dbText(volume);
  }
}

function setTrackMix(i: number, change: TrackMixEntry, save = true) {
  if (mixMode.value !== 'custom') { mixMode.value = 'custom'; mixMode.dispatchEvent(new Event('change')); }
  const next = { ...(trackMix[i] ?? {}), ...change };
  if (!next.m) delete next.m;
  if (!next.s) delete next.s;
  if (next.v === undefined || Math.abs(next.v - 1) < 0.001) delete next.v;
  if (Object.keys(next).length) trackMix[i] = next; else delete trackMix[i];
  markTracks();
  sendTrackMix();
  if (save) saveView();
}

/** Per-MIDI-channel gains for the synth, from each track's mute / solo / volume. */
function sendTrackMix() {
  view.trackMix = Object.keys(trackMix).length ? JSON.stringify(trackMix) : '';
  if (!score) return;
  const mode = mixMode.value;
  const descriptions: Record<string,string> = {
    custom:'Use M to mute or S to solo a part.', learn:'Your part leads. Other parts play quietly.',
    minus:'Your selected part is muted. Play it with the band.', band:'All score parts play together.',
    recording:'Only the backing recording and your live input play.'
  };
  el('mix-description').textContent=descriptions[mode];
  voice.value=String(voices[view.trackIndex] ?? -1);
  voice.disabled=!!score.tracks[view.trackIndex]?.isPercussion || mode==='recording';
  const programs = new Array<number>(16).fill(-1);
  const gains = new Array<number>(16).fill(1);
  const anySolo = Object.values(trackMix).some((m) => m.s);
  score.tracks.forEach((t, i) => {
    const m = trackMix[i] ?? {};
    const selected = i === view.trackIndex;
    const g = mode === 'learn' ? (selected ? 1 : 0.32)
      : mode === 'minus' ? (selected ? 0 : 1) : mode !== 'custom' ? 1
      : m.m || (anySolo && !m.s) ? 0 : (m.v ?? 1);
    for (const ch of [t.playbackInfo.primaryChannel, t.playbackInfo.secondaryChannel])
      if (ch >= 0 && ch < 16) {
        gains[ch] = g;
        if (!t.isPercussion) programs[ch] = voices[i] ?? -1;
      }
  });
  bridge.practice({cmd:'programs', values: programs});
  bridge.practice({ cmd: 'synthChannels', gains });
}

/** Send the tab's MIDI to the built-in synth (standard MIDI, same timeline as the cursor). */
function loadSynth(midi: alphaTab.midi.MidiFile | null) {
  if (!midi) {
    bridge.practice({ cmd: 'synthLoad', data: '' });
    return;
  }
  bridge.practice({ cmd: 'synthLoad', data: bytesToBase64(midi.toBinary()) });
  sendTrackMix();
}

// Song facts at the bottom of the sidebar.
const KEYS = ['Cb', 'Gb', 'Db', 'Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#'];
const MINOR_KEYS = ['Ab', 'Eb', 'Bb', 'F', 'C', 'G', 'D', 'A', 'E', 'B', 'F#', 'C#', 'G#', 'D#', 'A#'];

function updateSongInfo() {
  const section = document.getElementById('song-info')!;
  const track = score?.tracks[view.trackIndex];
  const frettedStaff = fretboard.setTrack(track);
  section.hidden = !score;
  if (!score || !track) return;
  const first = score.masterBars[0];
  const set = (id: string, text: string) => { document.getElementById(id)!.textContent = text; };
  set('info-tempo', `\u2669 = ${Math.round(score.tempo)}`);
  set('info-time', first ? `${first.timeSignatureNumerator}/${first.timeSignatureDenominator}` : '');
  const bar = track.staves[0]?.bars[0];
  const ks = (bar?.keySignature ?? 0) as number;
  const minor = ((bar?.keySignatureType ?? 0) as number) === 1;
  set('info-key', `${(minor ? MINOR_KEYS : KEYS)[ks + 7] ?? ''} ${minor ? 'minor' : 'major'}`);
  set('info-bars', String(score.masterBars.length));
  const staff = frettedStaff ?? track.staves[0];
  const tuning = staff?.tuning ?? [];
  const strings = track.isPercussion ? [] : [...tuning].reverse();
  set('part-title', track.name || 'Part ' + (view.trackIndex + 1));
  el('capo-badge').hidden = !staff?.capo;
  el('info-tuning').hidden = !strings.length;
  set('info-tuning', strings.map(v => pitch(v)).join(' ') || '–');
  document.getElementById('info-tuning')!.title = strings.length
    ? 'Tuning before capo, last string to first: ' + strings.map(v => pitch(v, true)).join(' ')
    : '';
  set('info-capo', staff?.capo ? String(staff.capo) : '\u2014');
}

// Arrow keys move between tracks inside the list.
ui.trackList.addEventListener('keydown', (e) => {
  if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return;
  if (!(e.target as HTMLElement).classList.contains('track-pick')) return;
  e.preventDefault();
  e.stopPropagation();
  const visible = [...ui.trackList.querySelectorAll<HTMLLIElement>('.track:not([hidden])')];
  const index = visible.indexOf((e.target as HTMLElement).closest('li')!);
  const target = visible[index + (e.key === 'ArrowDown' ? 1 : -1)];
  if (!target) return;
  selectTrack(Number(target.dataset.index));
  ui.trackList.querySelector<HTMLButtonElement>('.selected .track-pick')?.focus();
});

function selectTrack(index: number) {
  if (!score || index < 0 || index >= score.tracks.length) return;
  view.trackIndex = index;
  sendTrackMix();
  markSelectedTrack();
  // The cursor is derived from Studio Pro's playhead and the shared bar timeline,
  // so swapping tracks only needs a re-render; drop cached beat/layout data now so
  // nothing from the previous track's layout is reused while the new one renders.
  rendered = false;
  lastBeat = null;
  lastSystem = null;
  hideCursor();
  resetRecovery();
  api.renderTracks([score.tracks[index]]);
  updateSongInfo();
  saveView();
}

// ---------------------------------------------------------------------------
// Keyboard shortcuts (listed in the ? dialog)
// ---------------------------------------------------------------------------
function isTyping(t: EventTarget | null) {
  return (t instanceof HTMLInputElement && t.type !== 'range' && t.type !== 'checkbox' && t.type !== 'radio')
    || t instanceof HTMLSelectElement || t instanceof HTMLTextAreaElement;
}

window.addEventListener('keydown', (e) => {
  if (document.querySelector('dialog[open]') || e.isComposing || e.defaultPrevented) return;
  if(e.ctrlKey && e.shiftKey && e.key.toLowerCase()==='l' && localSession?.app){
    e.preventDefault();
    if(!e.repeat)el('looper-home').click();
    return;
  }
  if (e.ctrlKey && (e.key === 'o' || e.key === 'O')) {
    e.preventDefault();
    if (!e.repeat) bridge.openFile();
    return;
  }
  if (e.ctrlKey || e.altKey || e.metaKey || isTyping(e.target)) return;
  if (e.target instanceof HTMLElement) {
    if (e.target.isContentEditable) return;
    if (e.key === ' ' && e.target.closest('button, input, summary')) return;
    if (e.key.startsWith('Arrow') && e.target.matches('input[type=radio]')) return;
  }
  if (e.repeat && [' ', 'l', 'f', 'b', 'v', 't', 'z', 'g'].includes(e.key.toLowerCase())) {
    e.preventDefault();
    return;
  }
  // Arrow keys and Home on a slider move the slider.
  if (e.target instanceof HTMLInputElement && e.target.type === 'range' && /^(Arrow|Home|End|Page)/.test(e.key)) return;

  let handled = true;
  switch (e.key) {
    case ' ':
      if (view.mode !== 'practice') { handled = false; break; }
      togglePlay();
      break;
    case 'ArrowLeft': stepBar(-1); break;
    case 'ArrowRight': stepBar(1); break;
    case 'Home': goToStart(); break;
    case '-': case '_': stepSpeed(-0.05); break;
    case '=': case '+': stepSpeed(0.05); break;
    case 'l': case 'L': toggleLoop(); break;
    case 'Escape':
      if (takes.stopActive()) break;
      if (pendingA !== null) cancelMark();
      else if (document.body.classList.contains('focused')) setFocus(false);
      else if (compactSidebar.matches && !document.body.classList.contains('sidebar-hidden')) setSidebar(false, false);
      else setLoop(0, 0);
      break;
    case '.': if (score) stepZoom(1); break;
    case ',': if (score) stepZoom(-1); break;
    case 'z': case 'Z': if (score) setFocus(!document.body.classList.contains('focused')); break;
    case 'g': case 'G': if (score && view.mode === 'practice') goToBar(); break;
    case '[': selectTrack(view.trackIndex - 1); break;
    case ']': selectTrack(view.trackIndex + 1); break;
    case 'f': case 'F': setFollow(!followEnabled || browsing); break;
    case 'b': case 'B': fretboard.toggle(); break;
    case 'v': case 'V': video.setOpen(!video.open); break;
    case 't': case 'T': if (!video.tap()) handled = false; break;
    case '?': openHelp(); break;
    default: handled = false;
  }
  if (handled) {
    e.preventDefault();
    e.stopImmediatePropagation();
  }
}, true);

function openHelp() {
  if (!ui.helpDialog.open) ui.helpDialog.showModal();
}
ui.help.addEventListener('click', openHelp);
ui.helpClose.addEventListener('click', () => ui.helpDialog.close());
ui.helpDialog.addEventListener('click', (e) => { if (e.target === ui.helpDialog) ui.helpDialog.close(); });

// Manual browsing pauses following for this session without changing the saved preference.
let followEnabled = true;
let browsing = false;
let expectedScrollTop = 0;
let wasPlaying = false;
const followLabel = ui.follow.querySelector('span')!;

function updateFollowButton() {
  const label = browsing ? 'Resume' : 'Follow';
  followLabel.textContent = label;
  ui.follow.setAttribute('aria-label', browsing ? 'Resume following the cursor' : label);
  ui.follow.setAttribute('aria-pressed', String(followEnabled && !browsing));
  ui.follow.title = browsing ? 'Return to the cursor and resume following (F)' : 'Scroll the tab with the cursor (F)';
}

function resumeFollowing() {
  browsing = false;
  lastSystem = null;
  updateFollowButton();
}

function setFollow(on: boolean) {
  followEnabled = on;
  resumeFollowing();
  try { localStorage.setItem('spt.follow', on ? '1' : '0'); } catch { /* storage unavailable */ }
}
ui.follow.addEventListener('click', () => setFollow(!followEnabled || browsing));
try { followEnabled = localStorage.getItem('spt.follow') !== '0'; } catch { /* storage unavailable */ }
updateFollowButton();

ui.viewport.addEventListener('scroll', () => {
  if (!rendered || !score || !followEnabled || browsing) return;
  if (Math.abs(ui.viewport.scrollTop - expectedScrollTop) < 1) return;
  browsing = true;
  updateFollowButton();
}, { passive: true });

ui.startBar.addEventListener('change', () => {
  const v = Math.round(Number(ui.startBar.value));
  view.startBar = Number.isFinite(v) ? v : 1;
  ui.startBar.value = String(view.startBar);
  saveView();
});

function stepZoom(dir: number) {
  const i = ZOOM_STEPS.findIndex((z) => z >= view.zoom - 1e-6);
  const next = ZOOM_STEPS[Math.min(ZOOM_STEPS.length - 1, Math.max(0, (i < 0 ? ZOOM_STEPS.length - 1 : i) + dir))];
  if (next === view.zoom) return;
  view.zoom = next;
  ui.zoomVal.textContent = `${Math.round(view.zoom * 100)}%`;
  applyDisplaySettings();
  if (score) api.render();
  saveView();
}
ui.zoomOut.addEventListener('click', () => stepZoom(-1));
ui.zoomIn.addEventListener('click', () => stepZoom(1));

for (const r of staveRadios) {
  r.addEventListener('change', () => {
    view.staveProfile = r.value;
    resetRecovery();
    applyDisplaySettings();
    // renderScore: the staves changed, and the render worker keeps its own copy of the score.
    if (score) api.renderScore(score, [view.trackIndex]);
    saveView();
  });
}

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
// Practice loop (picked in the tab) and Studio Pro's loop range
// ---------------------------------------------------------------------------
const rest = el<HTMLSelectElement>('loop-rest');
const lead = el<HTMLSelectElement>('lead-bars');
const cancelAB = el<HTMLButtonElement>('cancel-ab');
const markB = el<HTMLButtonElement>('mark-b');
const rangeStatus = el<HTMLElement>('ab-status');
let pendingA: number | null = null;
let previousLoop: { from: number; to: number; enabled: boolean; bounds: typeof preciseLoop } | null = null;
let preciseLoop: { start: number; end: number } | null = null;

const quickLoop=el<HTMLFormElement>('quick-loop');
const quickFrom=el<HTMLInputElement>('quick-from');
const quickTo=el<HTMLInputElement>('quick-to');
let editingRange=false;
quickLoop.oninput=()=>{
  editingRange=true;
  quickTo.setCustomValidity('');
  quickLoop.classList.add('editing');
  ui.loopToggle.title='Apply loop range (Enter)';
};
quickLoop.onsubmit=e=>{
  e.preventDefault();
  quickTo.setCustomValidity(quickTo.valueAsNumber<quickFrom.valueAsNumber?'End bar must be at or after the start.':'');
  if(quickLoop.reportValidity()){useBars(quickFrom.valueAsNumber,quickTo.valueAsNumber);quickFrom.blur();quickTo.blur();}
};
for(const field of [quickFrom,quickTo]){
  field.onfocus=()=>field.select();
  field.onkeydown=e=>{
    if(e.key==='Escape'){e.preventDefault();showBounds();field.blur();}
  };
}

const fromField = el<HTMLInputElement>('bar-from');
const toField = el<HTMLInputElement>('bar-to');
const loopSection = el<HTMLSelectElement>('loop-section');
const backRange = el<HTMLButtonElement>('range-back');
const nextRange = el<HTMLButtonElement>('range-next');
let savedLoop = '';

function setupRanges() {
  const bars = score?.masterBars ?? [];
  quickFrom.max = quickTo.max = fromField.max = toField.max = String(bars.length);
  const markers = sections(bars);
  loopSection.hidden = !markers.length;
  loopSection.replaceChildren(new Option('Loop a section…', ''), ...markers.map(r =>
    new Option(r.name + ' · ' + r.from + '–' + r.to, r.from + '/' + r.to)));
  try {
    const data = JSON.parse(savedLoop || '{}');
    lead.value = ['1','2'].includes(data.lead) ? data.lead : '0';
    rest.value = ['1','2','4','8'].includes(data.rest) ? data.rest : '0';
    const b = data.bounds;
    if (view.loopFromBar && b && Number.isFinite(b.start) && Number.isFinite(b.end)
        && b.start >= 0 && b.end > b.start && b.end <= (tickLookup?.masterBars.at(-1)?.end ?? 0))
      preciseLoop = { start:b.start, end:b.end };
  } catch { lead.value = rest.value = '0'; }
  showBounds();
}

function useBars(from: number, to: number) {
  if (!score || !tickLookup || !Number.isInteger(from) || !Number.isInteger(to) || from < 1 || to < from || to > score.masterBars.length) {
    rangeStatus.textContent = 'Enter a valid range with the end at or after the start.';
    return;
  }
  setLoop(from, to);
  syncPracticeLoop();
  goToStart();
}
el('bar-range').onsubmit = e => {
  e.preventDefault();
  useBars(fromField.valueAsNumber, toField.valueAsNumber);
};
loopSection.onchange = () => {
  if (!loopSection.value) return;
  const [from,to] = loopSection.value.split('/').map(Number);
  useBars(from,to);
};
function adjacent(direction: -1 | 1) {
  return shiftRange({from:view.loopFromBar,to:view.loopToBar}, score?.masterBars.length ?? 0, direction);
}
for (const [button, dir] of [[backRange,-1],[nextRange,1]] as const) {
  button.onclick=()=>{
    const range = adjacent(dir);
    if (range) useBars(range.from,range.to);
  };
}
lead.onchange = rest.onchange = () => { saveView(); syncPracticeLoop(); };

function showBounds() {
  editingRange=false;
  quickLoop.classList.remove('editing');
  quickTo.setCustomValidity('');
  quickFrom.value=view.loopFromBar?String(view.loopFromBar):'';
  quickTo.value=view.loopToBar?String(view.loopToBar):'';
  ui.loopInfo.classList.toggle('exact-loop',!!preciseLoop);
  ui.loopToggle.title='Loop on / off (L)';
  fromField.value = String(view.loopFromBar || 1);
  toField.value = String(view.loopToBar || 1);
  loopSection.selectedIndex = 0;
  el('move-loop').hidden = !view.loopFromBar || !!preciseLoop;
  backRange.disabled = !adjacent(-1);
  nextRange.disabled = !adjacent(1);
  const size = view.loopToBar - view.loopFromBar + 1;
  el('loop-summary').textContent = preciseLoop ? 'A–B' : view.loopFromBar ? size + (size===1?' bar':' bars') : '';
  const seconds = (tick: number) => (msAtTick(tick) / 1000).toFixed(2) + ' s';
  markB.disabled = pendingA === null;
  cancelAB.hidden = pendingA === null;
  el('loop-options').hidden = !view.loopFromBar;
  el('loop-current').hidden = pendingA !== null || !!view.loopFromBar;
  rangeStatus.textContent = preciseLoop ? `A ${seconds(preciseLoop.start)} → B ${seconds(preciseLoop.end)}`
    : pendingA !== null ? `A at ${seconds(pendingA)}. Move to the end and set B.`
    : view.loopFromBar ? 'Set A and B for a partial bar.' : 'Drag over bars or mark two points during playback.';
}

function resetBounds() {
  previousLoop = null;
  pendingA = preciseLoop = null;
  showBounds();
}

el('mark-a').onclick = () => {
  if (!tickLookup) return;
  const previous = previousLoop ?? { from: view.loopFromBar, to: view.loopToBar, enabled: view.loopEnabled, bounds: preciseLoop };
  setLoop(0, 0);
  previousLoop = previous;
  pendingA = Math.max(0, currentTick());
  showBounds();
};
markB.onclick = () => {
  if (!tickLookup?.masterBars.length || pendingA === null) return;
  const bars = tickLookup.masterBars;
  const start = pendingA;
  const end = Math.min(currentTick(), bars.at(-1)!.end);
  if (msAtTick(end) - msAtTick(start) < 100) {
    rangeStatus.textContent = 'Set B at least 0.1 seconds after A.';
    return;
  }
  const from = bars[playbackBarAt(start)].masterBar.index + 1;
  const to = bars[playbackBarAt(end - 0.001)].masterBar.index + 1;
  if (to < from) {
    rangeStatus.textContent = 'Choose points within the same repeat.';
    return;
  }
  setLoop(from, to);
  preciseLoop = { start, end };
  showBounds();
  saveView();
  syncPracticeLoop();
  goToStart();
};
function cancelMark() {
  const saved = previousLoop;
  if (!saved) return;
  setLoop(saved.from, saved.to);
  preciseLoop = saved.bounds;
  if (saved.from && !saved.enabled) toggleLoop();
  else saveView();
  showBounds();
  syncPracticeLoop();
}
cancelAB.onclick = cancelMark;
el('loop-current').onclick = toggleLoop;

function setLoop(from: number, to: number) {
  savedLoop = '';
  view.loopFromBar = from;
  view.loopToBar = to;
  resetBounds();
  if (from) view.loopEnabled = true;
  if (!from) loopAnchor = 0;
  ui.loopToggle.setAttribute('aria-pressed', String(view.loopEnabled && !!from));
  saveView();
}

function toggleLoop() {
  if (!view.loopFromBar) {
    // No loop yet: loop the current bar.
    const bar = currentBarIndex();
    if (bar >= 0) setLoop(bar + 1, bar + 1);
    return;
  }
  view.loopEnabled = !view.loopEnabled;
  ui.loopToggle.setAttribute('aria-pressed', String(view.loopEnabled));
  saveView();
}

ui.loopClear.addEventListener('click', () => setLoop(0, 0));
ui.loopToggle.addEventListener('click', () => editingRange ? quickLoop.requestSubmit() : toggleLoop());

/** The loop is marked and switched on. */
function loopActive() {
  return !!view.loopFromBar && view.loopEnabled;
}

/** Index of the bar (0-based) under a point in alphaTab's coordinates, or -1. */
function barAtPos(x: number, y: number): number {
  const lookup = api.renderer.boundsLookup;
  if (!score || !lookup) return -1;
  for (let i = 0; i < score.masterBars.length; i++) {
    const b = lookup.findMasterBarByIndex(i)?.realBounds;
    if (b && x >= b.x && x < b.x + b.w && y >= b.y && y < b.y + b.h) return i;
  }
  return -1;
}

/** Score tick under a point: the clicked note's start, or the bar start. */
function tickAtPos(x: number, y: number, bar: number): number {
  const lookup = api.renderer.boundsLookup;
  const beat = lookup?.getBeatAtPos(x, y);
  if (beat && tickLookup && beat.voice.bar.masterBar.index === bar) return tickLookup.getBeatStart(beat);
  const m = tickLookup?.masterBars.find((b) => b.masterBar.index === bar);
  return m?.start ?? 0;
}

// Click on the tab: move the playhead there. Drag across bars: mark a loop.
// Shift+click: stretch the loop to that bar.
let tabDrag: { bar: number; x: number; y: number; moved: boolean; pointerId: number } | null = null;

function scorePoint(e: PointerEvent | MouseEvent) {
  const rect = ui.alphaTab.getBoundingClientRect();
  return { x: e.clientX - rect.left, y: e.clientY - rect.top };
}

ui.scoreWrap.addEventListener('pointerdown', (e) => {
  if (!score || !rendered || e.button !== 0) return;
  const p = scorePoint(e);
  const bar = barAtPos(p.x, p.y);
  if (bar < 0) return;
  e.preventDefault();
  if (e.shiftKey) {
    const anchor = loopAnchor || view.loopFromBar || bar + 1;
    setLoop(Math.min(anchor, bar + 1), Math.max(anchor, bar + 1));
    loopAnchor = anchor;
    return;
  }
  tabDrag = { bar, x: e.clientX, y: e.clientY, moved: false, pointerId: e.pointerId };
  ui.scoreWrap.setPointerCapture(e.pointerId);
});

ui.scoreWrap.addEventListener('pointermove', (e) => {
  if (!tabDrag || e.pointerId !== tabDrag.pointerId) return;
  if (!tabDrag.moved && Math.hypot(e.clientX - tabDrag.x, e.clientY - tabDrag.y) < 6) return;
  const p = scorePoint(e);
  const bar = barAtPos(p.x, p.y);
  if (bar < 0) return;
  if (!tabDrag.moved && bar === tabDrag.bar) return;   // still inside the first bar: not a drag yet
  tabDrag.moved = true;
  ui.scoreWrap.classList.add('dragging');
  loopAnchor = tabDrag.bar + 1;
  setLoop(Math.min(tabDrag.bar, bar) + 1, Math.max(tabDrag.bar, bar) + 1);
});

ui.scoreWrap.addEventListener('pointerup', (e) => {
  if (!tabDrag || e.pointerId !== tabDrag.pointerId) return;
  const drag = tabDrag;
  tabDrag = null;
  ui.scoreWrap.classList.remove('dragging');
  if (drag.moved) return;
  const p = scorePoint(e);
  seekToTick(tickAtPos(p.x, p.y, drag.bar));
});
ui.scoreWrap.addEventListener('pointercancel', () => { tabDrag = null; ui.scoreWrap.classList.remove('dragging'); });

function quartersPerHostBar() {
  return (transport.num * 4) / transport.den;
}

function startOffsetQuarters() {
  return (view.startBar - 1) * quartersPerHostBar();
}

/** Score tick -> Studio Pro position "bar.beat.16th" (assumes one host time signature). */
function hostPosition(tick: number): string {
  const qPerBar = quartersPerHostBar();
  const q = startOffsetQuarters() + tick / TICKS_PER_QUARTER;
  const bar = Math.floor(q / qPerBar);
  let rest = q - bar * qPerBar;
  const beatLen = 4 / transport.den;
  const beat = Math.floor(rest / beatLen + 1e-6);
  rest -= beat * beatLen;
  const sixteenth = Math.floor(rest / 0.25 + 1e-6);
  return `${bar + 1}.${beat + 1}.${sixteenth + 1}`;
}

/** Tick range of the practice loop, following the song's playback order. */
function practiceLoopTicks(): { start: number; end: number } | null {
  if (!tickLookup || !view.loopFromBar) return null;
  const bars = tickLookup.masterBars;
  const extra = view.mode === 'practice' ? Number(lead.value) : 0;
  if (preciseLoop) {
    const first = playbackBarAt(preciseLoop.start);
    if (first < 0) return null;
    return extra ? { start: bars[Math.max(0, first - extra)].start, end: preciseLoop.end } : preciseLoop;
  }
  const i = bars.findIndex((m) => m.masterBar.index === view.loopFromBar - 1);
  if (i < 0) return null;
  let j = i;
  while (j < bars.length && bars[j].masterBar.index !== view.loopToBar - 1) j++;
  if (j >= bars.length) j = i;
  return { start: bars[Math.max(0, i - extra)].start, end: bars[j].end };
}

/** Studio Pro's loop range as score ticks, or null when it isn't looping. */
function hostLoopTicks(): { start: number; end: number } | null {
  if (view.mode !== 'host' || !transport.valid || !transport.looping) return null;
  const off = startOffsetQuarters();
  const start = ((transport.loopStart ?? 0) - off) * TICKS_PER_QUARTER;
  const end = ((transport.loopEnd ?? 0) - off) * TICKS_PER_QUARTER;
  return end > start ? { start, end } : null;
}

function barRangeLabel(start: number, end: number): string {
  const bars = tickLookup?.masterBars ?? [];
  const first = bars.find((m) => end > m.start && start < m.end);
  const last = [...bars].reverse().find((m) => end > m.start && start < m.end);
  if (!first || !last) return 'outside the song';
  const a = first.masterBar.index + 1;
  const b = last.masterBar.index + 1;
  return a === b ? `bar ${a}` : `bars ${a}\u2013${b}`;
}

function updateLoopInfo() {
  const practice = practiceLoopTicks();
  const host = hostLoopTicks();
  const key = JSON.stringify([practice, host, view.startBar, transport.num, transport.den, view.mode, view.loopEnabled]);
  if (key === loopInfoKey) return;
  loopInfoKey = key;

  ui.loopClear.hidden = !practice;
  ui.loopToggle.setAttribute('aria-pressed', String(!!practice && view.loopEnabled));
  ui.loopInfo.classList.remove('active', 'match', 'off');
  ui.loopInfo.title = '';

  if (practice) {
    const label = preciseLoop ? 'A–B' : view.loopFromBar === view.loopToBar ? `Bar ${view.loopFromBar}` : `Bars ${view.loopFromBar}\u2013${view.loopToBar}`;
    const matches = host && Math.abs(host.start - practice.start) < 2 && Math.abs(host.end - practice.end) < 2;
    if (!view.loopEnabled) {
      ui.loopInfo.textContent = `${label} (off)`;
      ui.loopInfo.classList.add('off');
    } else if (view.mode === 'practice') {
      ui.loopInfo.textContent = label;
      ui.loopInfo.classList.add('match');
    } else if (matches) {
      ui.loopInfo.textContent = `${label} \u00b7 Studio Pro is looping it`;
      ui.loopInfo.classList.add('match');
    } else {
      ui.loopInfo.textContent = `${label} \u00b7 set Studio Pro to ${hostPosition(practice.start)} \u2192 ${hostPosition(practice.end)}`;
      ui.loopInfo.title = host ? `Studio Pro is looping ${barRangeLabel(host.start, host.end)}` : 'Studio Pro is not looping';
      ui.loopInfo.classList.add('active');
    }
  } else if (host) {
    ui.loopInfo.textContent = `Studio Pro loops ${barRangeLabel(host.start, host.end)}`;
  } else {
    ui.loopInfo.textContent = 'No loop';
    ui.loopInfo.title = 'Drag across bars on the tab or the timeline to mark a loop';
  }
}

function overlayBox(cls: string, x: number, y: number, w: number, h: number) {
  const d = document.createElement('div');
  d.className = cls;
  d.style.transform = `translate(${x}px, ${y}px)`;
  d.style.width = `${w}px`;
  d.style.height = `${h}px`;
  return d;
}

function updateOverlays() {
  const lookup = api.renderer.boundsLookup;
  const host = hostLoopTicks();
  const key = JSON.stringify([rendered, renderGeneration, view.loopFromBar, view.loopToBar, view.loopEnabled, host]);
  if (key === overlayKey) return;
  overlayKey = key;

  const boxes: HTMLElement[] = [];
  if (rendered && lookup && score && tickLookup) {
    if (view.loopFromBar) {
      for (let i = view.loopFromBar - 1; i <= view.loopToBar - 1; i++) {
        const b = lookup.findMasterBarByIndex(i)?.realBounds;
        if (b) boxes.push(overlayBox(view.loopEnabled ? 'sel' : 'sel off', b.x, b.y, b.w, b.h));
      }
    }
    if (host) {
      const seen = new Set<string>();
      for (const m of tickLookup.masterBars) {
        if (host.end <= m.start || host.start >= m.end) continue;
        const b = lookup.findMasterBarByIndex(m.masterBar.index)?.realBounds;
        if (!b) continue;
        const len = Math.max(1, m.end - m.start);
        const x0 = b.x + b.w * Math.max(0, (host.start - m.start) / len);
        const x1 = b.x + b.w * Math.min(1, (host.end - m.start) / len);
        const k = `${m.masterBar.index}:${Math.round(x0)}:${Math.round(x1)}`;
        if (seen.has(k)) continue;
        seen.add(k);
        boxes.push(overlayBox('host', x0, b.y, x1 - x0, b.h));
      }
    }
  }
  ui.overlays.replaceChildren(...boxes);
}

// ---------------------------------------------------------------------------
// Built-in practice player
// ---------------------------------------------------------------------------
function buildTempoMap(lookup: alphaTab.midi.MidiTickLookup) {
  const points: { tick: number; ms: number; bpm: number }[] = [];
  for (const m of lookup.masterBars) {
    const changes = m.tempoChanges.length ? m.tempoChanges : [{ tick: m.start, tempo: m.tempo }];
    for (const c of changes) {
      const prev = points[points.length - 1];
      if (!prev) {
        points.push({ tick: c.tick, ms: (c.tick / TICKS_PER_QUARTER) * (60000 / c.tempo), bpm: c.tempo });
      } else if (c.tick >= prev.tick) {
        const ms = prev.ms + ((c.tick - prev.tick) / TICKS_PER_QUARTER) * (60000 / prev.bpm);
        if (c.tick === prev.tick) prev.bpm = c.tempo;
        else points.push({ tick: c.tick, ms, bpm: c.tempo });
      }
    }
  }
  return points;
}

function tickAtMs(ms: number): number {
  if (!tempoMap.length) return (ms / 500) * TICKS_PER_QUARTER;
  const p = tempoMap[Math.max(0, upperBound(tempoMap, 'ms', ms) - 1)];
  return p.tick + ((ms - p.ms) * p.bpm / 60000) * TICKS_PER_QUARTER;
}

function msAtTick(tick: number): number {
  if (!tempoMap.length) return (tick / TICKS_PER_QUARTER) * 500;
  const p = tempoMap[Math.max(0, upperBound(tempoMap, 'tick', tick) - 1)];
  return p.ms + ((tick - p.tick) / TICKS_PER_QUARTER) * (60000 / p.bpm);
}

/** Score tick -> seconds in the backing track's timeline. */
function practiceSecondsAt(tick: number) {
  return msAtTick(tick) / 1000 + view.audioOffset;
}

function currentPracticePos(): number {
  const pos = transport.pPos ?? 0;
  if (!transport.pPlaying || transport.pCount || transport.pResting ||
      (looper.active && (transport.deck?.intro || transport.deck?.free))) return pos;
  const elapsed = Math.min(performance.now() - transport.receivedAt, MAX_EXTRAPOLATION_MS);
  return pos + (elapsed / 1000) * (transport.pSpeed ?? 1);
}

function practicePlay() {
  const loop = loopActive() ? practiceLoopTicks() : null;
  let pos = transport.pPos ?? 0;
  if (loop) {
    const start = practiceSecondsAt(loop.start);
    const end = practiceSecondsAt(loop.end);
    if (pos < start - 0.05 || pos >= end) {
      pos = start;
      bridge.practice({ cmd: 'seek', seconds: pos });
    }
  }
  playStartPos = pos;
  bridge.practice({ cmd: 'play' });
}

/** Stop and go back to where Play was pressed. */
function practiceStop() {
  trainer.resetPass();
  bridge.practice({ cmd: 'stop' });
  setPracticePos(playStartPos);
}

/** Space / the Play button: play, or pause where you are. */
function togglePlay() {
  if (view.mode !== 'practice') return;
  if (transport.pPlaying) {
    const pos = currentPracticePos();
    bridge.practice({ cmd: 'stop' });
    setPracticePos(pos);
    playStartPos = pos;
  } else {
    practicePlay();
  }
}

function setPracticePos(seconds: number) {
  bridge.practice({ cmd: 'seek', seconds });
  // Show the new position straight away instead of waiting for the next update.
  transport = { ...transport, pPos: seconds, receivedAt: performance.now() };
}

/** Move the playhead to a score tick (practice player only; Studio Pro owns its playhead). */
function seekToTick(tick: number) {
  if (view.mode !== 'practice') {
    notice('Studio Pro controls the playhead: move it in Studio Pro');
    return;
  }
  const seconds = Math.max(0, practiceSecondsAt(tick));
  trainer.resetPass();
  resumeFollowing();
  setPracticePos(seconds);
  if (!transport.pPlaying) playStartPos = seconds;
  lastBeat = null;
}

/** The current position as a score tick (can be negative before the song starts). */
function currentTick(): number {
  if (view.mode === 'practice') return tickAtMsSigned((currentPracticePos() - view.audioOffset) * 1000);
  return (currentPpq() - startOffsetQuarters()) * TICKS_PER_QUARTER;
}

function tickAtMsSigned(ms: number) {
  return ms < 0 ? (ms / 1000) * (tempoMap[0]?.bpm ?? 120) / 60 * TICKS_PER_QUARTER : tickAtMs(ms);
}

/** Index into tickLookup.masterBars (playback order) for a tick, or -1 before the song. */
function playbackBarAt(tick: number): number {
  const bars = tickLookup?.masterBars ?? [];
  if (!bars.length || tick < bars[0].start) return -1;
  return Math.min(upperBound(bars, 'end', tick), bars.length - 1);
}

/** Score bar index (0-based) at the playhead, or -1. */
function currentBarIndex(): number {
  const i = playbackBarAt(currentTick());
  return i >= 0 ? tickLookup!.masterBars[i].masterBar.index : -1;
}

/** Previous / next bar, in playback order. Back from inside a bar goes to its start first. */
function stepBar(dir: number) {
  const bars = tickLookup?.masterBars;
  if (!bars?.length) return;
  // A few ticks of slack: a seek to a bar start can land a hair before it after the ms round trip.
  const tick = currentTick() + 2;
  let i = playbackBarAt(tick);
  if (dir < 0 && i >= 0 && tick - bars[i].start > TICKS_PER_QUARTER / 4) dir = 0;
  i = Math.min(bars.length - 1, Math.max(0, i + dir));
  seekToTick(bars[i].start);
}

function goToStart() {
  const loop = loopActive() ? practiceLoopTicks() : null;
  seekToTick(loop ? loop.start : 0);
}

ui.pSpeedLabel.addEventListener('change', () => setSpeed(parseInt(ui.pSpeedLabel.value, 10) / 100));

function stepSpeed(delta: number) {
  setSpeed(view.speed + delta);
}

function setSpeed(speed: number) {
  view.speed = Math.min(1.5, Math.max(0.25, Math.round(speed * 20) / 20));
  ui.pSpeed.value = String(Math.round(view.speed * 100));
  showSpeed();
  bridge.practice({ cmd: 'speed', speed: view.speed });
  saveView();
}

ui.speedDown.addEventListener('click', () => stepSpeed(-0.05));
ui.speedUp.addEventListener('click', () => stepSpeed(0.05));
function goToBar() {
  openJump(tickLookup, currentBarIndex(), seekToTick);
}
ui.posBar.addEventListener('click', goToBar);
ui.goStart.addEventListener('click', () => goToStart());
ui.goPrev.addEventListener('click', () => stepBar(-1));
ui.goNext.addEventListener('click', () => stepBar(1));

// ---------------------------------------------------------------------------
// Timeline strip: the whole song in playback order, the playhead and the loop
// ---------------------------------------------------------------------------
let stripTotalMs = 0;

function formatTime(ms: number) {
  const t = Math.max(0, Math.floor(ms / 1000));
  return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`;
}

function buildStrip() {
  const bars = tickLookup?.masterBars ?? [];
  stripTotalMs = bars.length ? msAtTick(bars[bars.length - 1].end) : 0;
  ui.posTotal.textContent = formatTime(stripTotalMs);
  const segs: HTMLElement[] = [];
  const marks: HTMLElement[] = [];
  bars.forEach((m, i) => {
    const d = document.createElement('div');
    d.className = 'seg';
    const len = msAtTick(m.end) - msAtTick(m.start);
    d.style.flexGrow = String(Math.max(1, len));
    const section = m.masterBar.section;
    if (section && (i === 0 || bars[i - 1].masterBar.index !== m.masterBar.index)) {
      d.classList.add('section-start');
      const label = document.createElement('span');
      label.className = 'section';
      label.textContent = section.text || section.marker || '';
      label.style.left = `${(msAtTick(m.start) / Math.max(1, stripTotalMs)) * 100}%`;
      label.title = label.textContent;
      if (label.textContent) marks.push(label);
    }
    segs.push(d);
  });
  ui.stripBars.replaceChildren(...segs);
  studio.sections(bars,seekToTick);
  ui.stripSections.replaceChildren(...marks);
  ui.strip.classList.toggle('has-sections', marks.length > 0);
  layoutSectionLabels();
}

/** Hide section names that would overlap the one before them. */
function layoutSectionLabels() {
  const width = ui.strip.clientWidth;
  let free = -Infinity;
  for (const label of ui.stripSections.children as HTMLCollectionOf<HTMLElement>) {
    const left = (parseFloat(label.style.left) / 100) * width;
    label.style.visibility = '';
    const fits = left >= free;
    label.style.visibility = fits ? '' : 'hidden';
    if (fits) free = left + Math.min(label.scrollWidth, 120) + 6;
  }
}
new ResizeObserver(() => layoutSectionLabels()).observe(ui.strip);

function stripFraction(tick: number) {
  return stripTotalMs > 0 ? Math.min(1, Math.max(0, msAtTick(Math.max(0, tick)) / stripTotalMs)) : 0;
}

/** Playback-order bar under an x position on the strip. */
function stripBarAt(clientX: number) {
  const bars = tickLookup?.masterBars ?? [];
  if (!bars.length) return null;
  const r = ui.strip.getBoundingClientRect();
  const ms = Math.min(1, Math.max(0, (clientX - r.left) / r.width)) * stripTotalMs;
  const i = playbackBarAt(tickAtMs(ms));
  return bars[Math.max(0, i)];
}

let stripKey = '';
function updateTimeline(tick: number) {
  const bars = tickLookup?.masterBars ?? [];
  const bpm = tempoMap[Math.max(0,upperBound(tempoMap,'tick',tick)-1)]?.bpm ?? 120;
  studio.frame(transport,tick,bpm*view.speed, (score?.title || fileName) + ' · ' + (score?.tracks[view.trackIndex]?.name || ''), trainer.progressText());
  const songMs = tick < 0 ? 0 : msAtTick(tick);
  const i = playbackBarAt(tick);
  const barNo = i >= 0 ? bars[i].masterBar.index + 1 : 0;
  const total = score?.masterBars.length ?? 0;
  const timeText = formatTime(songMs);
  const barText = total ? `Bar ${barNo || 1} / ${total}` : 'Bar \u2013';
  if (ui.posTime.textContent !== timeText) ui.posTime.textContent = timeText;
  if (ui.posBar.textContent !== barText) {
    ui.posBar.textContent = barText;
    ui.strip.setAttribute('aria-valuenow', String(Math.round(stripFraction(tick) * 100)));
    ui.strip.setAttribute('aria-valuetext', `${barText}, ${timeText} of ${formatTime(stripTotalMs)}`);
  }
  ui.stripHead.style.left = `${(stripFraction(tick) * 100).toFixed(3)}%`;

  const loop = practiceLoopTicks();
  const key = JSON.stringify([loop, view.loopEnabled, stripTotalMs]);
  if (key !== stripKey) {
    stripKey = key;
    ui.stripLoop.hidden = !loop;
    if (loop) {
      const a = stripFraction(loop.start), b = stripFraction(loop.end);
      ui.stripLoop.style.left = `${a * 100}%`;
      ui.stripLoop.style.width = `${Math.max(0.4, (b - a) * 100)}%`;
      ui.stripLoop.classList.toggle('off', !view.loopEnabled);
    }
  }
  const canMove = view.mode === 'practice' && !!bars.length;
  if (ui.posBar.disabled === canMove) enableJump(canMove);
  if (ui.goStart.disabled === canMove) ui.goStart.disabled = ui.goPrev.disabled = ui.goNext.disabled = !canMove;
}

let stripDrag: { mode: 'seek' | 'start' | 'end'; x: number; moved: boolean; fromBar: number; pointerId: number } | null = null;

ui.strip.addEventListener('pointerdown', (e) => {
  if (!tickLookup || e.button !== 0) return;
  const handle = (e.target as HTMLElement).dataset?.handle as 'start' | 'end' | undefined;
  const bar = stripBarAt(e.clientX);
  if (!bar) return;
  e.preventDefault();
  ui.strip.setPointerCapture(e.pointerId);
  stripDrag = { mode: handle ?? 'seek', x: e.clientX, moved: false, fromBar: bar.masterBar.index + 1, pointerId: e.pointerId };
});

ui.strip.addEventListener('pointermove', (e) => {
  if (!stripDrag || e.pointerId !== stripDrag.pointerId) return;
  if (!stripDrag.moved && Math.abs(e.clientX - stripDrag.x) < 4) return;
  stripDrag.moved = true;
  const bar = stripBarAt(e.clientX);
  if (!bar) return;
  const n = bar.masterBar.index + 1;
  if (stripDrag.mode === 'start') setLoop(Math.min(n, view.loopToBar), Math.max(n, view.loopToBar));
  else if (stripDrag.mode === 'end') setLoop(Math.min(view.loopFromBar, n), Math.max(view.loopFromBar, n));
  else setLoop(Math.min(stripDrag.fromBar, n), Math.max(stripDrag.fromBar, n));
});

ui.strip.addEventListener('pointerup', (e) => {
  if (!stripDrag || e.pointerId !== stripDrag.pointerId) return;
  const drag = stripDrag;
  stripDrag = null;
  if (drag.moved || drag.mode !== 'seek') return;
  const bar = stripBarAt(e.clientX);
  if (bar) seekToTick(bar.start);
});
ui.strip.addEventListener('pointercancel', () => { stripDrag = null; });

let noticeText = '';
let noticeTimer = 0;
function notice(text: string) {
  noticeText = text;
  lastStatus = '';
  window.clearTimeout(noticeTimer);
  noticeTimer = window.setTimeout(() => { noticeText = ''; lastStatus = ''; }, 3000);
}

/** Keep the player's loop in step with the loop picked in the tab. */
function syncPracticeLoop() {
  const loop = view.mode === 'practice' && loopActive() ? practiceLoopTicks() : null;
  const msg = loop && practiceSecondsAt(loop.end) > 0
    ? { cmd: 'loop' as const, enabled: true, rest: Number(rest.value), start: Math.max(0, practiceSecondsAt(loop.start)), end: practiceSecondsAt(loop.end) }
    : { cmd: 'loop' as const, enabled: false, start: 0, end: 0 };
  const key = JSON.stringify(msg);
  if (key === practiceLoopKey) return;
  practiceLoopKey = key;
  bridge.practice(msg);
}

ui.mode.addEventListener('change', () => {
  view.mode = ui.mode.value === 'practice' ? 'practice' : 'host';
  if (view.mode === 'host') {
    resetSync();
    bridge.practice({ cmd: 'stop' });
  }
  syncControls();
  saveView();
});
ui.pPlay.addEventListener('click', () => togglePlay());
ui.pStop.addEventListener('click', () => practiceStop());
ui.pSpeed.addEventListener('input', () => {
  view.speed = Math.min(1.5, Math.max(0.25, Number(ui.pSpeed.value) / 100));
  showSpeed();
  bridge.practice({ cmd: 'speed', speed: view.speed });
});
ui.pSpeed.addEventListener('change', () => saveView());
let videoMatching = false;
let syncId = 0;
let pendingSync: number | undefined;
let syncTimeout = 0;
let previousOffset = 0;

function resetSync(message = '') {
  if (videoMatching) video.syncResult(message || 'Sync cancelled.');
  videoMatching = false;
  pendingSync = undefined;
  window.clearTimeout(syncTimeout);
  ui.syncBacking.disabled = false;
  ui.syncBacking.textContent = 'Auto-sync';
  ui.undoSync.hidden = true;
  ui.backingResult.textContent = message;
}

function applyOffset(seconds: number) {
  view.audioOffset = seconds;
  ui.pOffset.value = String(seconds);
  saveView();
  syncPracticeLoop();
}

function finishSync(offset?: number) {
  if (offset === undefined || !Number.isFinite(offset)) {
    resetSync('No clear match. Set bar 1 manually or move it closer and retry.');
    return;
  }
  if (videoMatching) {
    videoMatching = false;
    resetSync();
    const previous = view.audioOffset;
    applyOffset(offset);
    video.syncResult('', offset, previous);
    return;
  }
  if (Math.abs(offset - view.audioOffset) < 0.005) {
    resetSync('Already aligned.');
    return;
  }
  previousOffset = view.audioOffset;
  resetSync(`Bar 1 aligned at ${offset.toFixed(2)} s. Play to check.`);
  applyOffset(offset);
  ui.undoSync.hidden = false;
}

ui.syncBacking.addEventListener('click', () => startSync(false));
function startSync(forVideo: boolean) {
  if (pendingSync !== undefined) {
    if (forVideo) video.syncResult('Backing sync is running. Try again when it finishes.');
    return;
  }
  videoMatching = forVideo;
  if (!tickLookup || !bridge.inPlugin) return resetSync('Load a score and recording in Practice first.');
  pendingSync = ++syncId;
  ui.undoSync.hidden = true;
  ui.syncBacking.disabled = true;
  ui.syncBacking.textContent = 'Matching…';
  ui.backingResult.textContent = '';
  syncTimeout = window.setTimeout(() => resetSync('Matching timed out. Try again.'), 30000);
  bridge.practice({ cmd: 'syncBacking', id: pendingSync, centre: view.audioOffset });
}
ui.undoSync.addEventListener('click', () => {
  applyOffset(previousOffset);
  resetSync('Previous offset restored.');
});
ui.pOffset.addEventListener('input', () => resetSync());
ui.pOffset.addEventListener('change', () => {
  const v = Number(ui.pOffset.value);
  applyOffset(Number.isFinite(v) ? v : 0);
});
ui.pBacking.addEventListener('click', () => bridge.openBackingTrack());
ui.pBackingClear.addEventListener('click', () => bridge.clearBackingTrack());

// ---------------------------------------------------------------------------
// Cursor following Studio Pro's playhead (or the practice player)
// ---------------------------------------------------------------------------
function currentPpq(): number {
  if (!transport.playing) return transport.ppq;
  const elapsed = Math.min(performance.now() - transport.receivedAt, MAX_EXTRAPOLATION_MS);
  let ppq = transport.ppq + (elapsed / 60000) * transport.bpm;
  // Wrap like the host does, so the cursor doesn't overshoot the loop end between updates.
  const { looping, loopStart = 0, loopEnd = 0 } = transport;
  if (looping && loopEnd > loopStart && transport.ppq < loopEnd && ppq >= loopEnd) {
    ppq = loopStart + (ppq - loopEnd);
  }
  return ppq;
}

function hideCursor() {
  fretboard.clear();
  ui.cursor.hidden = true;
  ui.barHighlight.hidden = true;
}

function setStatus(text: string) {
  if (renderNote) text = text ? `${renderNote} · ${text}` : renderNote;
  if (errorText) text = text ? `${errorText} · ${text}` : errorText;
  if (noticeText) text = noticeText;
  if (document.body.matches('.focused.practice') && !errorText && !noticeText && !renderNote && /^(?:[\d.]+ bpm|Rest between loops)$/i.test(text)) text='';
  if (transport.pResting && !document.body.classList.contains('focused')) text = 'Rest between loops';
  if (text !== lastStatus) {
    ui.status.textContent = text;
    lastStatus = text;
  }
}

function findMasterBarLookup(tick: number) {
  if (!tickLookup) return null;
  const bars = tickLookup.masterBars;
  const bar = bars[upperBound(bars, 'end', tick)];
  return bar && tick >= bar.start ? bar : null;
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

// A single instant move on entering an offscreen line. Repeated smooth requests
// fight user input and never settle when the staff is taller than the viewport.
function followLine(mbb: MasterBarBounds) {
  const system = mbb.staffSystemBounds ?? mbb;
  if (system === lastSystem) return;
  lastSystem = system;
  const { y, h } = system.realBounds;
  const vp = ui.viewport;
  // Turn the page a line early only when both rows actually fit.
  const next = api.renderer.boundsLookup?.staffSystems[system.index + 1]?.realBounds;
  const pairHeight = next ? next.y + next.h - y : h;
  const visibleHeight = pairHeight <= vp.clientHeight ? pairHeight : h;
  if (y >= vp.scrollTop && y + visibleHeight <= vp.scrollTop + vp.clientHeight) return;
  const margin = Math.max(0, Math.min(vp.clientHeight * 0.12, vp.clientHeight - visibleHeight));
  vp.scrollTop = Math.max(0, y - margin);
  expectedScrollTop = vp.scrollTop;
}

new ResizeObserver(() => { lastSystem = null; }).observe(ui.viewport);

function update() {
  video.tick(performance.now());
  requestAnimationFrame(update);
  updateMeter(ui.meterInput, transport.iLvl);
  updateMeter(ui.meterOutput, transport.oLvl);
  updateLoopInfo();
  updateOverlays();
  syncPracticeLoop();
  const playing = !!transport.pPlaying;
  if (ui.pPlay.classList.contains('playing') !== playing) {
    ui.pPlay.classList.toggle('playing', playing);
    ui.pPlayLabel.textContent = playing ? 'Pause' : 'Play';
    ui.pPlay.setAttribute('aria-label', ui.pPlayLabel.textContent);
  }

  const practiceMode = view.mode === 'practice';
  const moving = practiceMode ? playing : transport.playing;
  if (moving && !wasPlaying) resumeFollowing();
  wasPlaying = moving;
  updateTimeline(score && tickLookup && (practiceMode || transport.valid) ? currentTick() : -1);

  if (!transport.valid && !practiceMode) {
    hideCursor();
    setStatus(bridge.inPlugin
      ? 'No playhead from the host. Insert the plugin on a track in Studio Pro.'
      : 'Dev mode: Space = play/stop, Home = rewind');
    return;
  }

  const hostInfo = practiceMode
    ? ''
    : `Studio Pro ${transport.bpm.toFixed(1)} bpm${transport.playing ? '' : ' (stopped)'}`;
  const join = (a: string, b: string) => (a && b ? `${a} \u00b7 ${b}` : a || b);

  if (looper.active && transport.deck?.free) { hideCursor(); setStatus('Free loop'); return; }
  if (!score || !tickLookup) {
    hideCursor();
    setStatus(hostInfo);
    return;
  }

  const lastBar = tickLookup.masterBars[tickLookup.masterBars.length - 1];
  let tick: number;

  if (practiceMode) {
    const songMs = (currentPracticePos() - view.audioOffset) * 1000;
    if (songMs < 0) {
      hideCursor();
      setStatus(join(`Song starts in ${(-songMs / 1000).toFixed(1)} s`, hostInfo));
      return;
    }
    tick = tickAtMs(songMs);
  } else {
    const quartersPerBar = quartersPerHostBar();
    const songQuarters = currentPpq() - startOffsetQuarters();
    tick = songQuarters * TICKS_PER_QUARTER;
    if (tick < 0) {
      hideCursor();
      const barsToGo = Math.ceil(-songQuarters / quartersPerBar);
      setStatus(join(`Song starts in ${barsToGo} bar${barsToGo === 1 ? '' : 's'}`, hostInfo));
      return;
    }
  }

  if (!lastBar || tick >= lastBar.end) {
    hideCursor();
    // A silent practice clock has no natural end; stop it after the last bar.
    if (practiceMode && transport.pPlaying && !looper.active && !(transport.pDuration ?? 0)) bridge.practice({ cmd: 'stop' });
    setStatus(join('End of song', hostInfo));
    return;
  }

  const beat = tickLookup.findBeat(new Set([view.trackIndex]), tick, lastBeat);
  lastBeat = beat;

  const masterBar = beat?.masterBar ?? findMasterBarLookup(tick);
  if (!masterBar) {
    hideCursor();
    setStatus(hostInfo);
    return;
  }
  const barStatus = join(`${Math.round(masterBar.tempo * (practiceMode ? view.speed : 1))} bpm`, hostInfo);

  // The bar position comes from the timeline alone; drawing needs a layout.
  const lookup = rendered ? api.renderer.boundsLookup : null;
  const mbb = lookup ? lookup.findMasterBarByIndex(masterBar.masterBar.index) : null;
  if (!mbb) {
    hideCursor();
    setStatus(rendered ? barStatus : join('Drawing\u2026', barStatus));
    return;
  }

  fretboard.update(beat);
  const x = cursorX(tick, beat, mbb);
  const { y, w, h } = mbb.realBounds;

  ui.barHighlight.hidden = false;
  ui.barHighlight.style.transform = `translate(${mbb.realBounds.x}px, ${y}px)`;
  ui.barHighlight.style.width = `${w}px`;
  ui.barHighlight.style.height = `${h}px`;

  ui.cursor.hidden = false;
  ui.cursor.style.transform = `translate(${x}px, ${y}px)`;
  ui.cursor.style.height = `${h}px`;

  if (followEnabled && !browsing && !tabDrag) followLine(mbb);

  setStatus(barStatus);
}

applyTheme();
if (devAppMode) {
  document.body.classList.add('app');
  view.mode = 'practice';
  syncControls();
}
requestAnimationFrame(update);
library.reloaded = id=>{
  trainer.load(id,true);
  voices=read('voices.'+id,{});
  mixMode.value=read('mix.'+id,'custom');
  if(mixMode.selectedOptions[0]?.disabled) mixMode.value='custom';
  sendTrackMix();
  sendMix();
};
library.connect(()=>trainer.save(), id=>trainer.recall(id));
bridge.ready();
