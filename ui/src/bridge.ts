// Thin wrapper over the JUCE WebBrowserComponent event bridge.
// Outside the plugin (npm run dev in a browser) it falls back to a file
// picker and a simulated 120 bpm transport (Space = play/stop) for testing.

export interface Transport {
  ppq: number;
  bpm: number;
  num: number;
  den: number;
  playing: boolean;
  valid: boolean;
}

export interface Session {
  name: string;
  data: string; // base64, empty when no file is loaded
  startBar: number;
  trackIndex: number;
  zoom: number;
  staveProfile: string;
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
  onTransport(fn: Handler<Transport>): void;
  onSession(fn: Handler<Session>): void;
  ready(): void;
  openFile(): void;
  saveViewSettings(s: Omit<Session, 'name' | 'data'>): void;
  saveMidi(name: string, base64: string): void;
}

export function createBridge(): Bridge {
  const backend = window.__JUCE__?.backend;
  return backend ? juceBridge(backend) : devBridge();
}

function juceBridge(backend: JuceBackend): Bridge {
  return {
    inPlugin: true,
    onTransport: (fn) => void backend.addEventListener('transport', fn),
    onSession: (fn) => void backend.addEventListener('session', fn),
    ready: () => backend.emitEvent('uiReady', {}),
    openFile: () => backend.emitEvent('openFile', {}),
    saveViewSettings: (s) => backend.emitEvent('viewSettings', s),
    saveMidi: (name, data) => backend.emitEvent('saveMidi', { name, data }),
  };
}

function devBridge(): Bridge {
  let sessionHandler: Handler<Session> | null = null;
  let transportHandler: Handler<Transport> | null = null;
  const settings = { startBar: 1, trackIndex: 0, zoom: 1, staveProfile: 'default' };

  const t: Transport = { ppq: 0, bpm: 120, num: 4, den: 4, playing: false, valid: true };
  let last = performance.now();
  setInterval(() => {
    const now = performance.now();
    if (t.playing) t.ppq += ((now - last) / 60000) * t.bpm;
    last = now;
    transportHandler?.({ ...t });
  }, 33);
  window.addEventListener('keydown', (e) => {
    if (e.code === 'Space' && !(e.target instanceof HTMLInputElement)) {
      e.preventDefault();
      t.playing = !t.playing;
    } else if (e.code === 'Home') {
      t.ppq = 0;
    }
  });

  const input = document.createElement('input');
  input.type = 'file';
  input.accept = '.gp,.gpx,.gp5,.gp4,.gp3,.musicxml,.mxl,.xml';
  input.addEventListener('change', async () => {
    const file = input.files?.[0];
    if (!file) return;
    const bytes = new Uint8Array(await file.arrayBuffer());
    sessionHandler?.({ ...settings, trackIndex: 0, name: file.name, data: bytesToBase64(bytes) });
    input.value = '';
  });

  return {
    inPlugin: false,
    onTransport: (fn) => (transportHandler = fn),
    onSession: (fn) => (sessionHandler = fn),
    ready: () => undefined,
    openFile: () => input.click(),
    saveViewSettings: (s) => Object.assign(settings, s),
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
