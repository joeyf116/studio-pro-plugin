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
//   video time = score time + offset   (offset = where bar 1 is in the video)

const YT_STATE = { ENDED: 0, PLAYING: 1, PAUSED: 2, BUFFERING: 3, CUED: 5 } as const;
const MIN_W = 360;           // 16:9 -> 202 px tall: keeps the player above YouTube's 200x200 minimum
const HEAD_H = 34, FOOT_H = 38;
const SEEK_TOLERANCE = 0.25; // s: bigger drift while playing -> seek
const SEEK_COOLDOWN = 1200;  // ms between corrective seeks (seeks buffer)

export interface VideoClock {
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
  /** Video or offset changed: save with the song. */
  changed(videoId: string, offset: number): void;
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
  private offset = 0;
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
  private offsetOut = el<HTMLOutputElement>('video-offset');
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
  setSong(videoId: string, offset: number) {
    const changed = videoId !== this.videoId;
    this.videoId = videoId;
    this.offset = offset;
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
    const want = score + this.offset;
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
        this.host.userSeek(have - this.offset);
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
    const sign = this.offset < 0 ? '\u2212' : '';
    this.offsetOut.textContent = `${sign}${Math.abs(this.offset).toFixed(2)} s`;
  }

  private setOffset(offset: number) {
    this.offset = Math.round(offset * 100) / 100;
    this.render();
    this.host.changed(this.videoId, this.offset);
    this.lastSeekAt = 0;   // re-align straight away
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
      if (isNew) this.offset = 0;
      this.render();
      this.host.changed(this.videoId, this.offset);
      void this.ensurePlayer();
    });
    el('video-remove').addEventListener('click', () => {
      this.videoId = '';
      this.offset = 0;
      this.destroyPlayer();
      this.render();
      this.host.changed('', 0);
    });
    this.linkBtn.addEventListener('click', () => {
      if (this.linked) {
        this.linked = false;
      } else {
        // Re-sync: whatever the video shows now is where the tab's cursor is.
        const score = this.clock.scoreSeconds();
        if (this.ready && score !== null) this.setOffset(this.player.getCurrentTime() - score);
        this.linked = true;
        this.pausedVideoTime = null;
      }
      this.render();
    });
    el('video-earlier').addEventListener('click', () => this.setOffset(this.offset - 0.05));
    el('video-later').addEventListener('click', () => this.setOffset(this.offset + 0.05));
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
    const h = (w * 9) / 16 + HEAD_H + FOOT_H;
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

function el<T extends HTMLElement = HTMLElement>(id: string): T {
  const e = document.getElementById(id);
  if (!e) throw new Error(`Missing #${id}`);
  return e as T;
}
