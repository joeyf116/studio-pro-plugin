import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const css = readFileSync(new URL('../src/style.css', import.meta.url), 'utf8');
const site = readFileSync(new URL('../../site/style.css', import.meta.url), 'utf8');
const tokens = rule => Object.fromEntries([...rule.matchAll(/--([\w-]+):\s*(#[\da-f]{6})\s*;/gi)].map(m => [m[1], m[2]]));
function luminance(hex) {
  const [r,g,b] = hex.slice(1).match(/../g).map(s => parseInt(s,16)/255)
    .map(x => x <= .04045 ? x / 12.92 : ((x + .055) / 1.055) ** 2.4);
  return .2126*r + .7152*g + .0722*b;
}
function check(theme, text, surface, min=4.5) {
  const a = luminance(theme[text]), b = luminance(theme[surface]);
  const ratio = (Math.max(a,b)+.05)/(Math.min(a,b)+.05);
  assert.ok(ratio >= min, text+' on '+surface+' has contrast '+ratio.toFixed(2));
}
const light = tokens(css.match(/:root\s*\{[^}]+\}/)[0]);
const dark = {...light, ...tokens(css.match(/:root\[data-theme=dark\]\s*\{[^}]+\}/)[0])};
for (const [name, theme] of Object.entries({light,dark})) {
  test(name+' workspace text, action labels and controls', () => {
    for(const background of ['bg','panel','panel-2','control','control-hover']){
      for(const label of ['text','muted','accent-text','good','warn']) check(theme,label,background);
      for(const label of ['control-line','focus','loop','accent-edge']) check(theme,label,background,3);
    }
    check(theme,'accent-ink','accent');
    check(theme,'accent-ink','accent-2');
  });
}
test('score labels, staff lines and loop markers on both sheets', () => {
  const sheets = [...css.matchAll(/\{\s*--paper:[^}]+\}/g)];
  assert.ok(sheets.length>=2);
  for(const [sheet] of sheets){
    const theme=tokens(sheet);
    for(const role of ['ink','soft','accent']) check(theme,'paper-'+role,'paper');
    check(theme,'paper-loop','paper',3);
  }
});
test('page uses the app logo colors with legible labels', () => {
  const palette=tokens(site);
  assert.equal(palette.copper,light.accent);
  assert.equal(palette.ink,light['accent-ink']);
  for(const role of ['ink','soft']) check(palette,role,'paper');
  for(const role of ['paper','dim','highlight','copper']) check(palette,role,'night');
  check(palette,'ink','copper');
  check(palette,'edge','night',3);
});
