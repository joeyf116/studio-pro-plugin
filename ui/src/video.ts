// YouTube video that plays in step with the tab, in a floating, resizable
// picture-in-picture panel.
//
// Uses the official YouTube IFrame Player API (no downloading, no audio
// extraction): the video is streamed by YouTube's own embedded player and we
// only call play / pause / seekTo / setPlaybackRate / mute on it. The player
// is never covered and is kept at least 200x200 px, as YouTube's embed rules
// require.
//
// The practice player is the clock. The video follows it:
//   video time = map(score time), from one or more sync points (score s -> video s).
//   One point = a constant offset. Several = straight lines between them, for
//   live videos whose tempo drifts. Sync points come from tapping along on the
//   beat (averaged) or from matching a bar to a moment in the video, so nobody
//   has to type seconds.

const YT_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const;
const MIN_W = 360;           // 16:9 -> 202 px tall: keeps the player above YouTube's 200x200 minimum
const HEAD_H = 34, FOOT_H = 38;
const SEEK_TOLERANCE = 0.25; // s: bigger drift while playing -> seek
const SEEK_COOLDOWN = 1200;  // ms between corrective seeks (seeks buffer)

export interface SyncPoint { s: number; v: number }

export interface VideoClock {
  /** The bar at the cursor: its number (1-based) and start in score seconds. */
  barAtCursor(): { bar: number; seconds: number } | null;
  /** Score seconds of `count` beats starting at `fromSeconds` (a bar start), following the time signature and tempo. */
  beatsFrom(fromSeconds: number, count: number): number[];
  /** Score seconds at the playhead (0 = bar 1), or null when nothing is loaded. */
  scoreSeconds(): number | null;
  playing(): boolean;
  /** Playback speed (1 = original). */
  rate(): number;
}

export interface VideoHost {
  /** The user pressed play / pause or scrubbed in the video itself while it is synced. */
  userPlay(): void;
  userPause(): void;
  userSeek(scoreSeconds: number): void;
  /** Video or sync points changed: save with the song. */
  changed(videoId: string, points: SyncPoint[]): void;
}

interface Rect { x: number; y: number; w: number }

declare global {
  interface Window {
    YT?: any;
    onYouTubeIframeAPIReady?: () => void;
  }
}

let apiPromise: Promise<any> | null = null;
function loadYouTubeApi(): Promise<any> {
  if (window.YT?.Player) return Promise.resolve(window.YT);
  if (!apiPromise) {
    apiPromise = new Promise((resolve, reject) => {
      const prev = window.onYouTubeIframeAPIReady;
      window.onYouTubeIframeAPIReady = () => { prev?.(); resolve(window.YT); };
      const s = document.createElement('script');
      s.src = 'https://www.youtube.com/iframe_api';
      s.async = true;
      s.onerror = () => { apiPromise = null; reject(new Error('Could not reach YouTube. Check the internet connection.')); };
      document.head.appendChild(s);
    });
  }
  return apiPromise;
}

/** Video id from a YouTube link (watch, youtu.be, shorts, embed, live) or a bare id. */
export function parseYouTubeId(text: string): string | null {
  const t = text.trim();
  if (/^[\w-]{11}$/.test(t)) return t;
  try {
    const u = new URL(t.includes('://') ? t : `https://${t}`);
    const host = u.hostname.replace(/^(www\.|m\.|music\.)/, '');
    let id: string | null = null;
    if (host === 'youtu.be') id = u.pathname.slice(1).split('/')[0];
    else if (host === 'youtube.com' || host === 'youtube-nocookie.com') {
      id = u.searchParams.get('v');
      const m = u.pathname.match(/^\/(?:shorts|embed|live|v)\/([\w-]{11})/);
      if (!id && m) id = m[1];
    }
    return id && /^[\w-]{11}$/.test(id) ? id : null;
  } catch {
    return null;
  }
}

const ERRORS: Record<number, string> = {
  2: 'That link doesn\u2019t point to a YouTube video.',
  5: 'This video can\u2019t be played in an embedded player.',
  100: 'The video was removed or is private.',
  101: 'The video\u2019s owner doesn\u2019t allow it to be played in other apps.',
  150: 'The video\u2019s owner doesn\u2019t allow it to be played in other apps.',
  153: 'YouTube refused the player (no referrer). Please report this.',
};

export class VideoSync {
  private player: any = null;
  private ready = false;
  private videoId = '';
  private points: SyncPoint[] = [];
  private syncMode: '' | 'tap' | 'match' = '';
  private taps: { v: number; s: number }[] = [];
  private tapStart: { bar: number; seconds: number } | null = null;
  private tapBeats: number[] = [];
  private linked = true;
  private sound = false;
  private lastSeekAt = 0;
  private lastCommandAt = 0;
  private commandedPlaying = false;
  private pausedVideoTime: number | null = null;
  private arbitraryRates = false;
  private appliedRate = 1;
  private lastTick = 0;
  private docked = false;

  private panel = el<HTMLElement>('video-panel');
  private head = el<HTMLElement>('video-head');
  private title = el<HTMLElement>('video-title');
  private holder = el<HTMLElement>('video-holder');
  private form = el<HTMLFormElement>('video-form');
  private url = el<HTMLInputElement>('video-url');
  private error = el<HTMLElement>('video-error');
  private foot = el<HTMLElement>('video-foot');
  private linkBtn = el<HTMLButtonElement>('video-link');
  private soundBtn = el<HTMLButtonElement>('video-sound');
  private syncBtn = el<HTMLButtonElement>('video-sync');
  private syncInfo = el<HTMLElement>('video-sync-info');
  private syncBar = el<HTMLElement>('video-syncbar');
  private tapBtn = el<HTMLButtonElement>('sync-tap');
  private tapStatus = el<HTMLElement>('sync-tap-status');
  private tapApply = el<HTMLButtonElement>('sync-tap-apply');
  private matchStatus = el<HTMLElement>('sync-match-status');
  private resize = el<HTMLElement>('video-resize');
  private toggleBtn = el<HTMLButtonElement>('video-toggle');
  private dockBtn = el<HTMLButtonElement>('video-dock');

  constructor(private clock: VideoClock, private host: VideoHost) {
    try {
      this.sound = localStorage.getItem('spt.videoSound') === '1';
      this.docked = localStorage.getItem('spt.videoDock') === '1';
    } catch { /* storage unavailable */ }
    this.wire();
    this.restoreRect();
    this.render();
  }

  // ---------------------------------------------------------------- public
  get open() { return !this.panel.hidden; }

  setOpen(open: boolean) {
    this.panel.hidden = !open;
    this.toggleBtn.setAttribute('aria-pressed', String(open));
    this.applyDock();
    try { localStorage.setItem('spt.videoOpen', open ? '1' : '0'); } catch { /* storage unavailable */ }
    if (open) {
      this.clampRect();
      if (this.videoId) void this.ensurePlayer();
      else setTimeout(() => this.url.focus(), 0);
    } else if (this.player && this.ready) {
      this.command(() => this.player.pauseVideo(), false);
    }
  }

  /** A song was opened: its saved video (or none). */
  setSong(videoId: string, points: SyncPoint[]) {
    const changed = videoId !== this.videoId;
    this.videoId = videoId;
    this.points = sortPoints(points);
    this.closeSync();
    this.render();
    if (!changed) return;
    this.error.hidden = true;
    if (!videoId) {
      this.destroyPlayer();
      return;
    }
    let reopen = true;
    try { reopen = localStorage.getItem('spt.videoOpen') !== '0'; } catch { /* storage unavailable */ }
    if (reopen) this.setOpen(true);
    if (this.open) void this.ensurePlayer();
  }

  /** Call every frame; does real work a few times a second. */
  tick(now: number) {
    if (!this.ready || !this.open || now - this.lastTick < 200) return;
    this.lastTick = now;
    const score = this.clock.scoreSeconds();
    if (score === null) return;
    const want = this.videoAt(score);
    const state = this.player.getPlayerState?.();
    const have: number = this.player.getCurrentTime?.() ?? 0;

    if (!this.linked) return;

    if (this.clock.playing()) {
      if (want < 0) {
        // Bar 1 hasn't reached the video's start yet: hold the first frame.
        if (state === YT_STATE.PLAYING) this.command(() => this.player.pauseVideo(), false);
        if (have > 0.05 && now - this.lastSeekAt > SEEK_COOLDOWN) this.seek(0, now);
        return;
      }
      if (state !== YT_STATE.PLAYING && state !== YT_STATE.BUFFERING && !this.commandedPlaying) {
        this.seek(want, now);
        this.command(() => this.player.playVideo(), true);
        return;
      }
      if (state === YT_STATE.ENDED) return;
      const drift = have - want;
      if (Math.abs(drift) > SEEK_TOLERANCE && now - this.lastSeekAt > SEEK_COOLDOWN) {
        this.seek(want + 0.08 * this.clock.rate(), now);   // small lead: the seek itself takes a moment
      }
      this.applyRate(drift);
    } else {
      if (this.commandedPlaying || state === YT_STATE.PLAYING) {
        this.command(() => this.player.pauseVideo(), false);
      }
      // Paused: the frame follows the tab, and scrubbing the video moves the tab.
      const target = Math.max(0, want);
      if (this.pausedVideoTime !== null && Math.abs(have - this.pausedVideoTime) > 0.4
          && now - this.lastCommandAt > 800 && now - this.lastSeekAt > 800) {
        this.pausedVideoTime = have;
        this.host.userSeek(this.scoreAt(have));
        return;
      }
      if (Math.abs(have - target) > 0.1 && now - this.lastSeekAt > 300) this.seek(target, now);
      else this.pausedVideoTime = have;
    }
  }

  // --------------------------------------------------------------- player
  private async ensurePlayer() {
    if (this.player || !this.videoId) {
      if (this.player && this.ready && this.player.getVideoData?.().video_id !== this.videoId) {
        this.player.cueVideoById(this.videoId);
      }
      return;
    }
    let YT: any;
    try {
      YT = await loadYouTubeApi();
    } catch (e) {
      this.showError((e as Error).message);
      return;
    }
    if (this.player) return;
    const mount = document.createElement('div');
    this.holder.replaceChildren(mount);
    this.ready = false;
    this.player = new YT.Player(mount, {
      videoId: this.videoId,
      width: '100%',
      height: '100%',
      playerVars: {
        playsinline: 1,
        rel: 0,
        enablejsapi: 1,
        origin: location.origin,
        widget_referrer: location.origin,
      },
      events: {
        onReady: () => {
          this.ready = true;
          if (this.sound) this.player.unMute(); else this.player.mute();
          this.probeRates();
          this.title.textContent = this.player.getVideoData?.().title || 'Video';
          this.pausedVideoTime = null;
        },
        onStateChange: (e: { data: number }) => this.stateChanged(e.data),
        onError: (e: { data: number }) => this.showError(ERRORS[e.data] ?? `YouTube error ${e.data}`),
      },
    });
  }

  private destroyPlayer() {
    try { this.player?.destroy(); } catch { /* already gone */ }
    this.player = null;
    this.ready = false;
    this.holder.replaceChildren();
    this.title.textContent = 'Video';
  }

  private stateChanged(state: number) {
    if (state === YT_STATE.PLAYING || state === YT_STATE.CUED) {
      this.error.hidden = true;
      this.title.textContent = this.player.getVideoData?.().title || 'Video';
    }
    if (!this.linked) return;
    // Play / pause pressed on the video itself (not by us): drive the tab.
    const ours = performance.now() - this.lastCommandAt < 700;
    if (ours) return;
    if (state === YT_STATE.PLAYING && !this.clock.playing()) {
      this.commandedPlaying = true;
      this.host.userPlay();
    } else if (state === YT_STATE.PAUSED && this.clock.playing()) {
      this.commandedPlaying = false;
      this.host.userPause();
    }
  }

  private command(fn: () => void, playing: boolean) {
    this.lastCommandAt = performance.now();
    this.commandedPlaying = playing;
    try { fn(); } catch { /* player not ready */ }
  }

  private seek(seconds: number, now: number) {
    this.lastSeekAt = now;
    this.lastCommandAt = now;
    this.pausedVideoTime = seconds;
    try { this.player.seekTo(Math.max(0, seconds), true); } catch { /* player not ready */ }
  }

  /** Does this player take any rate (not just 0.25 steps)? Then small drifts can be eased out. */
  private probeRates() {
    try {
      this.player.setPlaybackRate(1.07);
      this.arbitraryRates = Math.abs(this.player.getPlaybackRate() - 1.07) < 0.001;
      this.player.setPlaybackRate(1);
    } catch {
      this.arbitraryRates = false;
    }
    this.appliedRate = 1;
  }

  private applyRate(drift: number) {
    let rate = Math.min(2, Math.max(0.25, this.clock.rate()));
    if (this.arbitraryRates) {
      rate *= 1 - Math.max(-0.04, Math.min(0.04, drift * 0.3));   // ease small drift out
    } else {
      const rates: number[] = this.player.getAvailablePlaybackRates?.() ?? [1];
      rate = rates.reduce((a, b) => (Math.abs(b - rate) < Math.abs(a - rate) ? b : a), 1);
    }
    if (Math.abs(rate - this.appliedRate) > 0.004) {
      this.appliedRate = rate;
      try { this.player.setPlaybackRate(rate); } catch { /* player not ready */ }
    }
  }

  private showError(text: string) {
    this.error.textContent = text;
    this.error.hidden = false;
  }

  // ------------------------------------------------------------------- UI
  private render() {
    const has = !!this.videoId;
    this.form.hidden = has;
    this.holder.hidden = !has;
    this.foot.hidden = !has;
    this.linkBtn.setAttribute('aria-pressed', String(this.linked));
    this.linkBtn.querySelector('span')!.textContent = this.linked ? 'Synced' : 'Free';
    this.linkBtn.title = this.linked
      ? 'The video follows the tab. Click to move the video on its own, then click again to sync from there.'
      : 'Click to sync: what the video shows now lines up with the tab\u2019s cursor.';
    this.soundBtn.setAttribute('aria-pressed', String(this.sound));
    this.dockBtn.setAttribute('aria-pressed', String(this.docked));
    this.dockBtn.title = this.docked ? 'Float the video over the tab' : 'Dock the video beside the tab';
    this.soundBtn.querySelector('span')!.textContent = this.sound ? 'Sound on' : 'Muted';
    const n = this.points.length;
    this.syncInfo.textContent = n === 0 ? 'Not lined up' : n === 1 ? 'Lined up' : `${n} sync points`;
    this.syncInfo.classList.toggle('warn', n === 0);
    this.syncBtn.setAttribute('aria-expanded', String(!!this.syncMode));
    this.syncBar.hidden = !this.syncMode;
    this.syncBar.dataset.mode = this.syncMode;
    for (const b of this.syncBar.querySelectorAll<HTMLButtonElement>('[data-sync-mode]'))
      b.setAttribute('aria-pressed', String(b.dataset.syncMode === this.syncMode));
    el('sync-clear').hidden = n === 0;
    this.renderTap();
    this.clampRect();   // the line-up bar makes the panel taller: keep it on screen
  }

  // ------------------------------------------------------------- mapping
  /** Score seconds -> video seconds. */
  videoAt(s: number): number {
    const p = this.points;
    if (!p.length) return s;
    if (p.length === 1 || s <= p[0].s) return s + (p[0].v - p[0].s);
    const last = p[p.length - 1];
    if (s >= last.s) return s + (last.v - last.s);
    let i = 1;
    while (p[i].s < s) i++;
    const a = p[i - 1], b = p[i];
    return a.v + ((s - a.s) * (b.v - a.v)) / (b.s - a.s);
  }

  /** Video seconds -> score seconds. */
  scoreAt(v: number): number {
    const p = this.points;
    if (!p.length) return v;
    if (p.length === 1 || v <= p[0].v) return v - (p[0].v - p[0].s);
    const last = p[p.length - 1];
    if (v >= last.v) return v - (last.v - last.s);
    let i = 1;
    while (p[i].v < v) i++;
    const a = p[i - 1], b = p[i];
    return a.s + ((v - a.v) * (b.s - a.s)) / (b.v - a.v);
  }

  /** Add a sync point (replacing any within 2 s of the same place in the score). */
  private addPoint(point: SyncPoint) {
    const rounded = { s: round3(point.s), v: round3(point.v) };
    this.points = sortPoints([...this.points.filter((p) => Math.abs(p.s - rounded.s) > 2), rounded]);
    // Points must move forward in both timelines; drop ones the new point contradicts.
    this.points = this.points.filter((p) => p === rounded || (p.s < rounded.s) === (p.v < rounded.v));
    this.render();
    this.host.changed(this.videoId, this.points);
    this.lastSeekAt = 0;   // re-align straight away
    this.pausedVideoTime = null;
  }

  // ---------------------------------------------------------------- sync
  private openSync(mode: 'tap' | 'match') {
    this.syncMode = mode;
    this.linked = false;          // the video moves on its own while lining up
    this.taps = [];
    this.tapStart = null;
    if (this.ready) {
      this.command(() => this.player.pauseVideo(), false);
      this.player.setPlaybackRate(1);   // tap at the real tempo
      this.appliedRate = 1;
    }
    if (this.clock.playing()) this.host.userPause();
    this.render();
    if (mode === 'tap') this.tapBtn.focus();
  }

  private closeSync() {
    if (!this.syncMode) return;
    this.syncMode = '';
    this.linked = true;
    this.pausedVideoTime = null;
    this.render();
  }

  /** One tap on a beat (T key or the Tap button), while the video plays. */
  tap(): boolean {
    if (this.syncMode !== 'tap' || !this.ready) return false;
    const v: number = this.player.getCurrentTime();
    if (this.player.getPlayerState() !== YT_STATE.PLAYING) {
      this.tapStatus.textContent = 'Play the video first, then tap on each beat.';
      return true;
    }
    if (!this.tapStart) {
      this.tapStart = this.clock.barAtCursor();
      if (!this.tapStart) return true;
      this.tapBeats = this.clock.beatsFrom(this.tapStart.seconds, 64);
      this.taps = [];
    }
    // A pause longer than two beats starts over.
    const prev = this.taps[this.taps.length - 1];
    if (prev && v - prev.v > 2.5 * Math.max(0.2, beatLength(this.tapBeats, this.taps.length))) {
      this.taps = [];
    }
    const k = this.taps.length;
    if (k < this.tapBeats.length) this.taps.push({ v, s: this.tapBeats[k] });
    this.renderTap();
    return true;
  }

  private tapResult(): { offset: number; spread: number } | null {
    if (this.taps.length < 4) return null;
    const offsets = this.taps.map((t) => t.v - t.s).sort((a, b) => a - b);
    const median = offsets[Math.floor(offsets.length / 2)];
    const spread = [...offsets.map((o) => Math.abs(o - median))].sort((a, b) => a - b)[Math.floor(offsets.length / 2)];
    // Average the taps close to the median (drops a stray early/late tap).
    const kept = offsets.filter((o) => Math.abs(o - median) <= Math.max(0.06, 3 * spread));
    return { offset: kept.reduce((a, b) => a + b, 0) / kept.length, spread };
  }

  private renderTap() {
    const res = this.tapResult();
    this.tapApply.disabled = !res;
    if (!this.tapStart) {
      const bar = this.clock.barAtCursor()?.bar;
      this.tapStatus.textContent = `Starting at bar ${bar ?? 1}. Play the video and tap on every beat from that bar\u2019s first beat.`;
    } else if (!res) {
      this.tapStatus.textContent = `Bar ${this.tapStart.bar}: ${this.taps.length} tap${this.taps.length === 1 ? '' : 's'}\u2026 keep going (4 or more)`;
    } else {
      const ms = Math.round(res.spread * 1000);
      this.tapStatus.textContent = `${this.taps.length} taps, steady to \u00b1${ms} ms${ms > 60 ? ' (tap a few more for a better fit)' : ''}`;
    }
    const cursor = this.clock.barAtCursor();
    this.matchStatus.textContent = cursor
      ? `Move the video to where bar ${cursor.bar} starts, then press Set.`
      : 'Click a bar in the tab first.';
  }

  private applyTaps() {
    const res = this.tapResult();
    if (!res || !this.tapStart) return;
    const mid = this.taps[Math.floor(this.taps.length / 2)].s;
    this.addPoint({ s: mid, v: mid + res.offset });
    this.closeSync();
  }

  private setMatch() {
    const cursor = this.clock.barAtCursor();
    if (!cursor || !this.ready) return;
    this.addPoint({ s: cursor.seconds, v: this.player.getCurrentTime() });
    this.closeSync();
  }

  private nudgeVideo(delta: number) {
    if (!this.ready) return;
    const t = Math.max(0, this.player.getCurrentTime() + delta);
    this.player.pauseVideo();
    this.seek(t, performance.now());
  }

  private wire() {
    this.toggleBtn.addEventListener('click', () => this.setOpen(!this.open));
    el('video-close').addEventListener('click', () => this.setOpen(false));
    el('video-change').addEventListener('click', () => {
      this.url.value = this.videoId ? `https://youtu.be/${this.videoId}` : '';
      this.form.hidden = false;
      this.url.focus();
      this.url.select();
    });
    this.form.addEventListener('submit', (e) => {
      e.preventDefault();
      const id = parseYouTubeId(this.url.value);
      if (!id) {
        this.showError('Paste a YouTube link, like https://www.youtube.com/watch?v=\u2026');
        return;
      }
      const isNew = id !== this.videoId;
      this.error.hidden = true;
      this.videoId = id;
      if (isNew) this.points = [];
      this.render();
      this.host.changed(this.videoId, this.points);
      void this.ensurePlayer();
    });
    el('video-remove').addEventListener('click', () => {
      this.videoId = '';
      this.points = [];
      this.closeSync();
      this.destroyPlayer();
      this.render();
      this.host.changed('', []);
    });
    this.linkBtn.addEventListener('click', () => {
      this.closeSync();
      this.linked = !this.linked;
      this.pausedVideoTime = null;
      this.render();
    });
    this.syncBtn.addEventListener('click', () => (this.syncMode ? this.closeSync() : this.openSync('tap')));
    for (const b of this.syncBar.querySelectorAll<HTMLButtonElement>('[data-sync-mode]'))
      b.addEventListener('click', () => this.openSync(b.dataset.syncMode as 'tap' | 'match'));
    el('sync-close').addEventListener('click', () => this.closeSync());
    el('sync-clear').addEventListener('click', () => {
      this.points = [];
      this.render();
      this.host.changed(this.videoId, this.points);
    });
    this.tapBtn.addEventListener('pointerdown', (e) => { e.preventDefault(); this.tap(); });
    this.tapBtn.addEventListener('keydown', (e) => { if (e.key === ' ' || e.key === 'Enter') { e.preventDefault(); this.tap(); } });
    el('sync-tap-restart').addEventListener('click', () => { this.taps = []; this.tapStart = null; this.renderTap(); });
    this.tapApply.addEventListener('click', () => this.applyTaps());
    el('sync-play').addEventListener('click', () => {
      if (!this.ready) return;
      if (this.player.getPlayerState() === YT_STATE.PLAYING) this.player.pauseVideo(); else this.player.playVideo();
      if (this.syncMode === 'tap') this.tapBtn.focus();
    });
    for (const b of this.syncBar.querySelectorAll<HTMLButtonElement>('[data-nudge]'))
      b.addEventListener('click', () => this.nudgeVideo(Number(b.dataset.nudge)));
    el('sync-set').addEventListener('click', () => this.setMatch());
    // Clicking YouTube's own controls moves keyboard focus into its frame; while tapping, take it back
    // so T keeps working.
    window.addEventListener('blur', () => {
      if (this.syncMode === 'tap') setTimeout(() => this.tapBtn.focus(), 0);
    });
    this.soundBtn.addEventListener('click', () => {
      this.sound = !this.sound;
      try { localStorage.setItem('spt.videoSound', this.sound ? '1' : '0'); } catch { /* storage unavailable */ }
      if (this.ready) { if (this.sound) this.player.unMute(); else this.player.mute(); }
      this.render();
    });

    this.dockBtn.addEventListener('click', () => this.setDocked(!this.docked));

    // Drag by the header (floats a docked video), resize from the corner (16:9 kept).
    this.dragging(this.head, (r, dx, dy) => {
      if (this.docked && Math.hypot(dx, dy) > 8) this.setDocked(false);
      return this.docked ? r : { ...r, x: r.x + dx, y: r.y + dy };
    }, (t) => !(t as HTMLElement).closest('button'));
    this.dragging(this.resize, (r, dx) => ({ ...r, w: r.w + (this.docked ? -dx : dx) }));
    window.addEventListener('resize', () => this.clampRect());
  }

  private dragging(handle: HTMLElement, apply: (r: Rect, dx: number, dy: number) => Rect, accept: (t: EventTarget | null) => boolean = () => true) {
    let start: { x: number; y: number; rect: Rect; id: number } | null = null;
    handle.addEventListener('pointerdown', (e) => {
      if (e.button !== 0 || !accept(e.target)) return;
      e.preventDefault();
      handle.setPointerCapture(e.pointerId);
      start = { x: e.clientX, y: e.clientY, rect: this.rect(), id: e.pointerId };
      this.panel.classList.add('moving');   // the iframe ignores the pointer while dragging
    });
    handle.addEventListener('pointermove', (e) => {
      if (!start || e.pointerId !== start.id) return;
      this.setRect(apply(start.rect, e.clientX - start.x, e.clientY - start.y));
    });
    const end = (e: PointerEvent) => {
      if (!start || e.pointerId !== start.id) return;
      start = null;
      this.panel.classList.remove('moving');
      this.saveRect();
    };
    handle.addEventListener('pointerup', end);
    handle.addEventListener('pointercancel', end);
  }

  private rect(): Rect {
    return { x: this.panel.offsetLeft, y: this.panel.offsetTop, w: this.panel.offsetWidth };
  }

  private setDocked(docked: boolean) {
    this.docked = docked;
    try { localStorage.setItem('spt.videoDock', docked ? '1' : '0'); } catch { /* storage unavailable */ }
    this.applyDock();
    this.render();
    this.saveRect();
  }

  /** Docked: a column on the right, and the tab narrows to make room. */
  private applyDock() {
    const on = this.docked && !this.panel.hidden;
    document.body.classList.toggle('video-docked', on);
    this.panel.classList.toggle('docked', on);
    this.clampRect();
  }

  private setRect(r: Rect) {
    const maxW = Math.max(MIN_W, Math.min(window.innerWidth - 16, this.docked ? window.innerWidth * 0.6 : Infinity));
    const w = Math.min(maxW, Math.max(MIN_W, r.w));
    if (this.docked && !this.panel.hidden) {
      const top = document.getElementById('topbar')?.offsetHeight ?? 52;
      Object.assign(this.panel.style, { left: `${window.innerWidth - w}px`, top: `${top}px`, width: `${w}px` });
      document.documentElement.style.setProperty('--video-dock-w', `${w}px`);
      return;
    }
    const h = Math.max((w * 9) / 16 + HEAD_H + FOOT_H, this.panel.offsetHeight);
    const x = Math.min(Math.max(8, r.x), Math.max(8, window.innerWidth - w - 8));
    const y = Math.min(Math.max(8, r.y), Math.max(8, window.innerHeight - h - 8));
    Object.assign(this.panel.style, { left: `${x}px`, top: `${y}px`, width: `${w}px` });
  }

  private clampRect() { if (!this.panel.hidden) this.setRect(this.rect()); }

  private saveRect() {
    try { localStorage.setItem('spt.videoRect', JSON.stringify(this.rect())); } catch { /* storage unavailable */ }
  }

  private restoreRect() {
    let r: Rect | null = null;
    try { r = JSON.parse(localStorage.getItem('spt.videoRect') || 'null'); } catch { /* storage unavailable */ }
    this.applyDock();
    // Default: bottom right, above the timeline.
    const w = 420;
    this.setRect(r ?? { x: window.innerWidth - w - 24, y: window.innerHeight - ((w * 9) / 16 + HEAD_H + FOOT_H) - 96, w });
  }
}

function sortPoints(points: SyncPoint[]) {
  return [...points].filter((p) => Number.isFinite(p.s) && Number.isFinite(p.v)).sort((a, b) => a.s - b.s);
}

function round3(x: number) {
  return Math.round(x * 1000) / 1000;
}

function beatLength(beats: number[], k: number) {
  return k > 0 && k < beats.length ? beats[k] - beats[k - 1] : 0.5;
}

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Missing #${id}`);
  return e as T;
}
