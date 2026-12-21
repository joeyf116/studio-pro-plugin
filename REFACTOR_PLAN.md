# StudioProTab review and refactor plan

Reviewed the shared web UI and native playback and export paths against the README. Each step can ship independently after its checks pass.

## Standards and reliability

1. High priority. PluginProcessor restores a saved backing track without checking the result. PracticePlayer also ignores decode failure. Reject failed reads before swapping buffers, clear old audio on failed restore, retain the saved path for recovery and show a warning. Verify valid, missing and corrupt files in sequence. Keep the current track when a manual replacement fails.
2. Medium priority. PluginEditor changes MIDI file extensions after overwrite confirmation and ignores write errors. Confirm the normalized destination, check the write and report failure. Test cancellation, an existing .mid sibling and a read-only destination.

## User experience and feature readiness

1. High priority. A failed score import leaves the previous synth, timeline and export action available. Share the empty-session reset, expose a retry action and clear stale timing before MIDI generation. Exercise valid, invalid and valid files in order.
2. High priority. Global shortcuts override keyboard activation and radio navigation. Give controls and modal dialogs first use of their keys, prevent repeated toggle commands and verify shortcuts still work from the score.
3. Medium priority. Playback scans tempo changes and expanded bars every frame. Extract ordered lookup logic and compare boundary and long-song results with the current linear implementation. Keep score numbering separate from playback order for repeats.

## Delivery order

Start with the three shared UI steps, then native restore and export. Preserve the session format and bridge commands. Before release, exercise both the standalone app and a DAW host, including a repeated passage, a tempo change, a loop and reopening a saved song. Browser smoke tests alone cannot establish native audio or host synchronization.

## Practice layout

The primary task is to learn a passage, then play along without the selected part. The header shows the active track, mute and solo only while the sidebar is closed to avoid duplicating the mixer. The footer groups the timeline, playback, speed, loop and Follow. The sidebar retains notation, zoom, mixer and backing track settings. Compact windows collapse the sidebar without changing the saved desktop preference.

[Songsterr](https://www.songsterr.com/plus) documents playback speed, measure loops, solo and mute. [Ultimate Guitar](https://apps.apple.com/us/app/ultimate-guitar-chords-tabs/id357828853) describes adjustable reading size, autoscroll and backing tracks. These are reference workflows. The specific layout is a StudioProTab design choice and still needs testing with musicians.

## Regression checks

- Run `node --test ui/tests/*.test.mjs` with Node 24. Run `npm run build` from the UI directory.
- In the browser preview, open a two-part MusicXML score in practice mode (`?app`). Change tracks, mute the new part and check the corresponding sidebar button. Choose 75%, adjust to 80%, then return to 100%. Select a loop and verify the displayed range.
- Resize from 1250 to 480 pixels. Check that the selected part stays readable, the sidebar collapses, and playback and loop controls fit. Return to desktop size and verify the previous sidebar preference.
- Expand Appearance. In dark mode, use Space on the light-score checkbox and the arrow keys on theme radios. Playback position should stay unchanged. Verify Space on the score toggles playback.
- Open invalid data after loading a score. Verify the retry button appears, export is disabled, and old tracks and notation disappear. Reopen the valid score. Repeat in host mode and verify the practice transport remains hidden.

- Use a long score and scroll several lines away while paused, playing, and looping. Playback should continue without moving the viewport. Resume with F, then seek offscreen. Turn Follow off explicitly, restart playback and check that the viewport stays put.
- Toggle the fretboard with B. Compare a chord, a rest, a capo and an alternate tuning with the tab, then switch to bass and a non-fretted part. Mirror the neck and verify that open strings stay on the correct side, with the first string still at the top.
