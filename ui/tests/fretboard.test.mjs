import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as alphaTab from '@coderline/alphatab';
import { activePositions, openPitch, pitch } from '../src/fretboard.ts';

const guitar = { tuning: [64, 59, 55, 50, 45, 38], capo: 2 };
const bass = { tuning: [43, 38, 33, 28], capo: 0 };
const item = (staff, ...notes) => ({
  beat: { voice: { bar: { staff } }, notes: notes.map(n => ({ isVisible: true, realValue: staff.tuning[staff.tuning.length - n.string] + staff.capo + n.fret, ...n })) }
});

test('a capoed drop D chord uses the selected staff and includes open strings', () => {
  const highlightedBeats = [
    item(guitar, { string: 6, fret: 0 }, { string: 5, fret: 1 }),
    item(guitar, { string: 1, fret: 0 }),
    item(bass, { string: 1, fret: 3 }),
  ];
  assert.deepEqual(activePositions(guitar, { highlightedBeats }).map(n => n.label),
    ['String 1, fret 0, F♯', 'String 2, fret 1, D', 'String 6, fret 0, E']);
  assert.equal(activePositions(bass, { highlightedBeats })[0].label, 'String 4, fret 3, G');
});

test('rests, invisible notes and missing fingerings stay blank, dead notes show a cross', () => {
  const rest = item(bass, { string: 2, fret: 5 });
  rest.beat.isRest = true;
  const highlightedBeats = [rest, item(bass, { string: 0, fret: -1 }, { string: 2, fret: NaN }, { string: 1, fret: 3, isVisible: false },
    { string: 3, isDead: true, fret: -1 })];
  assert.deepEqual(activePositions(bass, { highlightedBeats }),
    [{ string: 3, fret: 0, name: '×', label: 'String 2, muted' }]);
});

for (const [tuning, expected] of [
  ['E4 B3 G3 D3 A2 E2', [64, 59, 55, 50, 45, 40]],
  ['E4 B3 G3 D3 A2 D2', [64, 59, 55, 50, 45, 38]],
  ['Eb4 Bb3 Gb3 Db3 Ab2 Eb2', [63, 58, 54, 49, 44, 39]],
  ['G2 D2 A1 E1', [43, 38, 33, 28]],
  ['G2 D2 A1 E1 B0', [43, 38, 33, 28, 23]],
  ['E4 B3 G3 D3 A2 E2 B1', [64, 59, 55, 50, 45, 40, 35]],
  ['E4 B3 G3 D3 A2 E2 B1 F#1', [64, 59, 55, 50, 45, 40, 35, 30]],
  ['A4 E4 C4 G4', [69, 64, 60, 67]],
]) {
  test('GP7 import preserves each string with capo 2: ' + tuning, () => {
    const importer = new alphaTab.importer.AlphaTexImporter();
    const settings = new alphaTab.Settings();
    const chord = expected.map((_, i) => (i % 4) + '.' + (i + 1)).join(' ');
    importer.initFromString('\\tempo 90 . \\track "Part" \\staff {tabs} \\tuning ' + tuning + ' \\capo 2 (' + chord + ').1', settings);
    const file = new alphaTab.exporter.Gp7Exporter().export(importer.readScore(), settings);
    const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(file, settings);
    const staff = score.tracks[0].staves[0];
    assert.deepEqual(staff.tuning, expected);
    const beat = staff.bars[0].voices[0].beats[0];
    const notes = activePositions(staff, { highlightedBeats: [{ beat }] });
    assert.equal(notes.length, expected.length);
    for (const [row, value] of expected.entries()) {
      assert.equal(openPitch(staff, row), value + 2);
      const string = expected.length - row;
      const note = notes.find(n => n.string === string);
      assert.equal(note.fret, row % 4);
      assert.equal(note.name, pitch(value + 2 + row % 4));
      assert.equal(beat.notes.find(n => n.string === string).realValue, value + 2 + row % 4);
    }
  });
}

test('MusicXML tuning lines count from the opposite end to technical string numbers', () => {
  const tuning = ['D2', 'A2', 'D3', 'G3', 'B3', 'E4'].map(([step, octave], i) =>
    `<staff-tuning line="${i + 1}"><tuning-step>${step}</tuning-step><tuning-octave>${octave}</tuning-octave></staff-tuning>`
  ).join('');
  const xml = `<score-partwise version="3.1"><part-list><score-part id="P1"><part-name>Drop D</part-name></score-part></part-list>
    <part id="P1"><measure number="1"><attributes><divisions>1</divisions><clef><sign>TAB</sign><line>5</line></clef>
    <staff-details><staff-lines>6</staff-lines>${tuning}</staff-details></attributes>
    <note><pitch><step>D</step><octave>2</octave></pitch><duration>4</duration><type>whole</type>
    <notations><technical><string>6</string><fret>0</fret></technical></notations></note></measure></part></score-partwise>`;
  const score = alphaTab.importer.ScoreLoader.loadScoreFromBytes(new TextEncoder().encode(xml), new alphaTab.Settings());
  const staff = score.tracks[0].staves[0];
  const beat = staff.bars[0].voices[0].beats[0];
  assert.equal(pitch(openPitch(staff, 5), true), 'D2');
  assert.equal(activePositions(staff, { highlightedBeats: [{ beat }] })[0].label, 'String 6, fret 0, D');
});
