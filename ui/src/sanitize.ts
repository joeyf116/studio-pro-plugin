import * as alphaTab from '@coderline/alphatab';

/**
 * Works around data that makes alphaTab 1.9 crash while drawing.
 *
 * Guitar Pro lets a beat force its beam to merge with the next beat even when
 * that next beat belongs to a different tuplet (or is not a tuplet at all).
 * alphaTab then builds a beam group that is flagged as a tuplet but whose first
 * beat has no tuplet group, and TabBarRenderer.emitHelperSkyline throws
 * "Cannot read properties of null (reading 'beats')". Rendering stops, so the
 * cursor never gets layout data.
 *
 * Turning those forced merges back to automatic beaming only changes how the
 * beams are drawn. Timing, notes and tuplets are untouched.
 *
 * @returns how many beats were changed.
 */
export function fixForcedBeamsAcrossTuplets(score: alphaTab.model.Score): number {
  let fixed = 0;
  forEachBeat(score, (beat) => {
    const next = beat.nextBeat;
    if (
      beat.beamingMode === alphaTab.model.BeatBeamingMode.ForceMergeWithNext &&
      next &&
      next.voice === beat.voice &&
      beat.tupletGroup !== next.tupletGroup
    ) {
      beat.beamingMode = alphaTab.model.BeatBeamingMode.Auto;
      fixed++;
    }
  });
  return fixed;
}

/** Last resort before hiding rhythm: drop every forced beam merge in a track. */
export function resetAllForcedBeams(track: alphaTab.model.Track): number {
  let fixed = 0;
  for (const staff of track.staves)
    for (const bar of staff.bars)
      for (const voice of bar.voices)
        for (const beat of voice.beats) {
          if (beat.beamingMode !== alphaTab.model.BeatBeamingMode.Auto) {
            beat.beamingMode = alphaTab.model.BeatBeamingMode.Auto;
            fixed++;
          }
        }
  return fixed;
}

function forEachBeat(score: alphaTab.model.Score, fn: (beat: alphaTab.model.Beat) => void) {
  for (const track of score.tracks)
    for (const staff of track.staves)
      for (const bar of staff.bars)
        for (const voice of bar.voices)
          for (const beat of voice.beats) fn(beat);
}
