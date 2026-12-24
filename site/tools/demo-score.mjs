// Builds the original demo song shown in the product page screenshots.
// Usage: node site/tools/demo-score.mjs <out.gp>   (after `npm ci` in ui/)
import { createRequire } from 'node:module';
import { writeFileSync } from 'node:fs';
const require = createRequire(new URL('../../ui/package.json', import.meta.url));
const at = require('@coderline/alphatab');

const times = (n, bar) => Array(n).fill(bar);
const section = { 0: 'Intro', 4: 'Verse', 12: 'Chorus', 20: 'Solo' };

// 28 bars in A minor: Am, F, C, G.
const lead = [
  '5.3.8 7.3.8 5.2.8 8.2.8 7.3.4 5.2.4', '5.3.8 6.2.8 5.2.8 8.2.8 7.3.2',
  '5.4.8 5.3.8 5.2.8 8.1.8 7.1.8 5.1.8 8.2.4', '7.4.8 7.3.8 8.2.8 7.3.8 5.3.2',
  ...['5.2.4 8.2.8 5.2.8 7.3.4 5.3.4', '7.3.8 5.3.8 7.4.4 5.3.2', '5.3.8 5.2.8 8.2.4 5.1.4 8.2.4', '7.3{b (0 4)}.4 5.2.8 7.3.8 5.3.2'],
  ...['5.2.4 8.2.8 5.2.8 7.3.4 5.3.4', '7.3.8 5.3.8 7.4.4 5.3.8 7.3.8 5.2.4', '8.2.8 5.1.8 8.1.4 7.1.4 5.1.4', '8.2{b (0 4)}.4 5.2.8 7.3.8 7.3{v}.2'],
  ...times(2, null).flatMap((_, i) => ['12.1.4 10.1.8 8.1.8 10.2.4 8.2.4', '10.2.8 8.2.8 10.3.4 9.3.2', '8.1.8 12.1.8 10.1.8 8.1.8 10.2.4 8.2.4',
    i ? '10.1.4 7.1.4 8.2{v}.2' : '10.1.4 7.1.4 8.2.8 7.2.8 10.3.4']),
  '5.1.16 8.1.16 5.1.16 8.2.16 5.2.16 7.3.16 5.2.16 8.2.16 5.1.8 8.1{b (0 4)}.8 5.1.4',
  '8.2{b (0 4)}.8 5.2.16 7.3.16 5.3.16 7.3.16 5.2.16 7.3.16 5.3.16 7.4.16 5.4.8 7.4.4',
  '5.3.16 7.3.16 5.2.16 8.2.16 5.1.16 8.1.16 5.1.16 8.2.16 12.1.8 8.1.8 5.1.4',
  '7.1.16 5.1.16 8.2.16 5.2.16 7.3.16 5.2.16 8.2.16 5.1.16 7.1.8 8.1.8 10.1{b (0 4)}.4',
  '12.1.16 8.1.16 10.2.16 9.3.16 10.4.16 9.3.16 10.2.16 8.1.16 12.1.8 13.1.8 12.1.4',
  '13.1.16 10.1.16 10.2.16 10.3.16 10.2.16 10.1.16 13.1.16 10.1.16 12.1.4 10.1.4',
  '15.1{b (0 4)}.8 12.1.8 13.2.8 12.1.8 15.1.8 12.1.8 13.2.4', '15.1{b (0 4)}.4 12.1.8 13.2.8 14.3{v}.2',
];
const chord = { Am: ['(7.4 7.5 5.6)', '5.6'], F: ['(3.4 3.5 1.6)', '1.6'], C: ['(5.3 5.4 3.5)', '3.5'], G: ['(5.4 5.5 3.6)', '3.6'] };
const order = ['Am', 'F', 'C', 'G'];
const rhythm = Array.from({ length: 28 }, (_, i) => {
  const [full, root] = chord[order[i % 4]];
  return i < 4 ? `${full}.2 ${full}.4 ${full}.4`
    : i < 12 ? `${full}.8 ${root}{pm}.8 ${root}{pm}.8 ${full}.8 ${root}{pm}.8 ${root}{pm}.8 ${full}.4`
      : `${full}.4 ${full}.8 ${full}.8 ${full}.4 ${full}.4`;
});
const low = { Am: '5.4', F: '1.4', C: '3.3', G: '3.4' };
const bass = Array.from({ length: 28 }, (_, i) => Array(8).fill(low[order[i % 4]] + '.8').join(' '));
const drums = Array.from({ length: 28 }, (_, i) => i < 4 ? '(36 42).4 (42).4 (38 42).4 (42).4'
  : '(36 42).8 (42).8 (38 42).8 (42).8 (36 42).8 (36 42).8 (38 42).8 (42).8');

const bars = (list, marks) => list.map((b, i) => (marks && section[i] ? `\\section "${section[i]}" ` : '') + b).join(' |\n');
const tex = `\\title "Low Tide" \\artist "Demo song" \\tempo 112
.
\\track "Lead guitar" "Ld." \\staff {tabs score} \\tuning E4 B3 G3 D3 A2 E2 \\instrument 29 \\ks aminor
${bars(lead, true)}
\\track "Rhythm guitar" "Rh." \\staff {tabs score} \\tuning E4 B3 G3 D3 A2 E2 \\instrument 30
${bars(rhythm)}
\\track "Bass" "Bs." \\staff {tabs score} \\tuning G2 D2 A1 E1 \\instrument 33 \\clef f4
${bars(bass)}
\\track "Drums" "Dr." \\staff {score} \\instrument percussion
${bars(drums)}`;

const settings = new at.Settings();
const importer = new at.importer.AlphaTexImporter();
importer.initFromString(tex, settings);
let score;
try { score = importer.readScore(); } catch (e) {
  const all = [importer.lexerDiagnostics, importer.parserDiagnostics, importer.semanticDiagnostics].flatMap((d) => [...(d ?? [])]);
  console.error(e.message, all.filter((d) => d.severity === 2).slice(0, 5).map((d) => `${d.start?.line}:${d.start?.col} ${d.message}`));
  process.exit(1);
}
if (score.masterBars.length !== 28) throw new Error('Expected 28 bars, got ' + score.masterBars.length);
for (const t of score.tracks) for (const b of t.staves[0].bars) {
  const ticks = b.voices[0].beats.reduce((n, x) => n + x.playbackDuration, 0);
  if (ticks !== 3840) throw new Error(`${t.name} bar ${b.index + 1}: ${ticks} ticks`);
}
writeFileSync(process.argv[2], new at.exporter.Gp7Exporter().export(score, settings));
