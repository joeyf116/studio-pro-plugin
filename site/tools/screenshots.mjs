// Takes the product page screenshots from the real app UI, playing the demo song.
// Usage: (cd ui && npm ci && npm run build) && node site/tools/screenshots.mjs [filter]
// Needs Playwright with Chromium. The mock below stands in for the C++ host.
import { createServer } from 'node:http';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync, existsSync, mkdtempSync } from 'node:fs';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import { join, extname, normalize } from 'node:path';
import { fileURLToPath } from 'node:url';
const { chromium } = createRequire(import.meta.url)('playwright');

const root = fileURLToPath(new URL('../../', import.meta.url));
const dist = join(root, 'ui/dist');
const gp = join(mkdtempSync(join(tmpdir(), 'spt-')), 'Low Tide.gp');
execFileSync(process.execPath, [join(root, 'site/tools/demo-score.mjs'), gp]);
const score = readFileSync(gp).toString('base64');

const types = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.woff2': 'font/woff2', '.woff': 'font/woff', '.svg': 'image/svg+xml' };
const server = createServer((req, res) => {
  const path = normalize(new URL(req.url, 'http://x').pathname.replace(/\/$/, '/index.html'));
  const file = join(dist, path);
  if (!existsSync(file)) return res.writeHead(404).end();
  res.writeHead(200, { 'content-type': types[extname(file)] ?? 'application/octet-stream' }).end(readFileSync(file));
}).listen(0);
const url = `http://127.0.0.1:${server.address().port}/`;

function host({ score, theme, session, at }) {
  localStorage.setItem('spt.theme', theme);
  localStorage.setItem('spt.trainer.00000000000000a1', JSON.stringify({
    sections: [
      { id: 'a', name: 'Chorus melody', from: 13, to: 16, speed: 0.8 },
      { id: 'b', name: 'Solo, first run', from: 21, to: 24, speed: 0.6 },
      { id: 'c', name: 'Solo ending', from: 27, to: 28, speed: 0.7 },
    ], stats: { seconds: 0, loops: 0 }, days: {}, last: 'b',
  }));
  const day = 86400e3, now = Date.now();
  const songs = [
    ['a1', 'Low Tide', 'Set list', 0.7, true], ['a2', 'Paper Lanterns', 'Set list', 1, false], ['a3', 'Night Bus', 'Set list', 0.85, true],
    ['a4', 'Copper Wire', 'Warm-ups', 0.6, false], ['a5', 'Slow Orbit', 'Learning', 0.75, false], ['a6', 'Harbor Lights', 'Learning', 0.9, false],
  ].map(([id, title, playlist, speed, favorite], i) => ({
    id: '00000000000000' + id, name: title + '.gp', title, artist: 'Demo song', playlist, speed, favorite,
    tuning: ['Guitar Standard Tuning', 'Guitar Standard Tuning', 'Guitar Dropped D Tuning'][i % 3], position: 30, updated: now - i * day,
  }));
  const on = {};
  const p = { pos: at, speed: session.speed ?? 1, playing: false };
  const send = (id, value) => on[id]?.forEach((fn) => fn(value));
  const reply = {
    uiReady: () => send('session', { libraryId: '00000000000000a1', name: 'Low Tide.gp', data: score, startBar: 1, zoom: 1.25, staveProfile: 'default', app: true, mode: 'practice',
      trackIndex: 0, resumePosition: at, synthGain: 1, inputGain: 1, masterGain: 1, volume: 1, loopEnabled: true, ...session }),
    library: () => send('libraryResult', { songs, message: '' }),
    practice: (c) => {
      if (c.cmd === 'seek') p.pos = c.seconds;
      if (c.cmd === 'speed') p.speed = c.speed;
      if (c.cmd === 'play') p.playing = true;
      if (c.cmd === 'stop') p.playing = false;
    },
  };
  window.__JUCE__ = { backend: {
    addEventListener: (id, fn) => (on[id] ??= []).push(fn),
    emitEvent: (id, value) => setTimeout(() => reply[id]?.(value)),
  } };
  // The clock is frozen, so a screenshot always lands on the same beat.
  window.__seek = (s) => { p.pos = s; };
  setInterval(() => send('transport', { ppq: 0, bpm: 112, num: 4, den: 4, playing: false, valid: false, pPos: p.pos, pSpeed: p.speed,
    pPlaying: p.playing, pDuration: 0, iLvl: 0.42, oLvl: 0.6, rawLvl: 0.4, tabLvl: 0.4, mixLvl: 0.5 }), 33);
}

const bar = 4 * 60 / 112;
const shots = [
  { name: 'player', at: 20 * bar + 0.4, session: { zoom: 1.1, staveProfile: 'tab', speed: 0.7, loopFromBar: 21, loopToBar: 24 }, themes: ['dark'], sidebar: true, panel: 'practice-panel' },
  { name: 'fretboard', at: 12 * bar + 0.1, session: { zoom: 1.25, staveProfile: 'scoretab' }, fret: true },
  { name: 'mixer', at: 4 * bar + 0.1, session: { zoom: 1.25, staveProfile: 'tab' }, sidebar: true, panel: 'mixer-panel' },
  { name: 'library', at: 0, session: {}, library: true },
];
const browser = await chromium.launch({ channel: process.env.PLAYWRIGHT_CHANNEL });
for (const shot of shots) for (const theme of shot.themes ?? ['dark']) {
  if (process.argv[2] && !shot.name.includes(process.argv[2])) continue;
  const page = await browser.newPage({ viewport: shot.size ?? { width: 1280, height: 800 }, deviceScaleFactor: 2, colorScheme: theme });
  page.on('pageerror', (e) => console.error(shot.name, e.message));
  await page.addInitScript(host, { score, theme, session: shot.session, at: shot.at });
  await page.goto(url);
  await page.waitForSelector('#alphatab svg');
  const open = await page.getAttribute('#sidebar-toggle', 'aria-expanded') === 'true';
  if (open !== !!shot.sidebar) await page.click('#sidebar-toggle');
  if (shot.panel) await page.click(`[aria-controls="${shot.panel}"]`);
  if (shot.fret) await page.click('#fret-toggle');
  await page.evaluate((s) => window.__seek(s), shot.at);
  if (shot.library) await page.click('#library');
  await page.mouse.move(640, 5);
  await page.waitForTimeout(1500);
  const png = (await page.screenshot()).toString('base64');
  const base = join(root, 'site/assets', shot.name + (shot.themes ? '-' + theme : ''));
  // Chromium also does the WebP conversion, at full size and at half.
  const sheet = await browser.newPage();
  for (const [scale, suffix] of [[1, ''], [0.5, '-1280']]) {
    const data = await sheet.evaluate(async ([png, scale]) => {
      const image = new Image();
      image.src = 'data:image/png;base64,' + png;
      await image.decode();
      const canvas = Object.assign(document.createElement('canvas'), { width: image.width * scale, height: image.height * scale });
      const context = canvas.getContext('2d');
      context.imageSmoothingQuality = 'high';
      context.drawImage(image, 0, 0, canvas.width, canvas.height);
      return canvas.toDataURL('image/webp', 0.88).split(',')[1];
    }, [png, scale]);
    writeFileSync(base + suffix + '.webp', Buffer.from(data, 'base64'));
  }
  await sheet.close();
  console.log(base);
  await page.close();
}
// Generate the link preview from the same wordmark, headline and app capture.
if (!process.argv[2] || process.argv[2] === 'player') {
  const card = await browser.newPage({ viewport: { width: 1200, height: 630 } });
  await card.goto(new URL('../index.html', import.meta.url).href);
  await card.addStyleTag({ content: [
    'nav, .intro > :not(h1), main > section, footer { display: none; }',
    '.bar { justify-content: center; padding: 26px 0 0; }',
    '.intro { padding: 22px 0 36px; }',
    '.intro h1 { font-size: 52px; max-width: 23ch; }',
    '.shot { width: 86%; }',
  ].join('\n') });
  await card.evaluate(async () => {
    await document.fonts.ready;
    await Promise.all([...document.querySelectorAll('.brand img, .shot')].map(img => img.decode()));
  });
  await card.screenshot({ path: join(root, 'site/assets/social.png') });
  await card.close();
}
await browser.close();
server.close();
