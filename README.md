# Overwound

<img src="branding/logo.svg" alt="Overwound" width="96">

[![Build](https://github.com/joeyf116/studio-pro-plugin/actions/workflows/build.yml/badge.svg)](https://github.com/joeyf116/studio-pro-plugin/actions/workflows/build.yml)

**Product page:** <https://joeyf116.github.io/studio-pro-plugin/>

**Download:** the [latest release](https://github.com/joeyf116/studio-pro-plugin/releases/latest) has the Overwound VST3 plugin and
app for Windows (x64) and Linux (x64). GitHub Actions builds both when the app changes.

**Windows install / update:** run `Overwound-Setup-<version>-x64.exe` from the release. It installs the app
(Program Files\Overwound, Start menu) and the VST3 (Common Files\VST3) together. Running the installer of a newer
release **upgrades the existing install in place**: same folder, one entry in *Installed apps*, the old VST3 bundle is
replaced, and the app is closed first if it's running (close Studio Pro too if it has the plugin loaded). Your settings and
songs in `%APPDATA%\StudioProTab` are kept, also when uninstalling. Uninstall from *Settings > Apps > Installed apps*.
The zip is still there for a manual install.

**Renamed in 1.12.0** — Overwound was called StudioProTab up to version 1.11. Updating from inside the app or running the
new installer replaces the old app, shortcuts and VST3. Your library, settings and saved Studio Pro songs carry over, which is
why the data folder is still `%APPDATA%\StudioProTab`. An existing install also stays in its original Program Files folder. If you
installed from the zip, delete the old `StudioProTab.vst3` yourself. Rescan plug-ins in Studio Pro after the update.

**Updates in 1.1.0 and later** — The Windows app checks GitHub for a newer stable release at startup.
Use **Help → Check for updates** at any time, or turn off **Check at startup** in the same menu.
Save your recordings, close any DAW using the plugin, choose **Update and reopen** (**Update now** on older versions), then approve the Windows administrator prompt.
The app downloads the installer, checks its size and SHA-256 against the GitHub release metadata, and closes
when setup starts. After a successful in-app update to 1.19.0 or later, Setup reopens the installed app. This upgrades the app and VST3 together. Manual installs keep their launch checkbox and ordinary unattended installs stay closed.
If you run from a zip, setup installs a separate copy in Program Files. Use the release zip to stay portable.
On Linux, **Help → View releases** opens the downloads page. The plugin itself never checks for updates.

**Making a release:** publish a GitHub release with a tag like `v1.0.1` (always higher than the last). The build takes the
version from the tag and attaches the installer, the Windows zip and the Linux tarball to the release.

A VST3 plugin for **Fender Studio Pro 8** (formerly Studio One) that opens a
Guitar Pro file and scrolls the tab along with Studio Pro's playhead, so you
can practice songs without leaving the DAW.

- Reads Guitar Pro 3–8 files (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`) and MusicXML, using [alphaTab](https://github.com/CoderLine/alphaTab).
- Follows Studio Pro by **beats**, not seconds. Slow the song tempo down to practice and the tab stays in step. Looping and cycle work the same way.
- **Follow** moves the score only when the cursor enters a line outside the visible area. Scroll freely while paused or playing. Manual scrolling suspends following until you choose **Resume** (F), jump to a note or bar in Practice, or restart playback. Turn **Follow** off explicitly to keep your place even when restarting.
- **Starts at bar**: the Studio Pro bar where bar 1 of the tab begins, so you can leave room for a count-in or line the tab up with a recording.
- Lets you choose the track, the view (as in file / tab only / notation + tab / notation only) and the zoom. You can swap tracks at any time, including during playback (also with the `[` and `]` keys). The cursor comes from Studio Pro's playhead and the song's shared bar timeline, so it stays in place on the new track. To see two guitar parts at once, insert a second instance and pick the other track in it. Both instances follow the same playhead.
- **Loops**
  - **Practice loop:** drag across bars in the tab, or along the song timeline at the bottom, to mark a range (Shift+click stretches it to another bar). Drag the loop's edges on the timeline to change it, press **L** to switch it on or off, and Esc to clear it. The range is shaded lightly behind the notes with an orange top line. The loop readout shows the exact Studio Pro positions to type into the loop's left and right locators (e.g. `3.3.1 → 5.4.1`), taking **Starts at bar** and the song's time signatures into account, and turns green once Studio Pro is looping that range. The range is saved with the song.
  - **Studio Pro's loop:** while the loop is switched on in Studio Pro, its range is shaded in the tab with a blue bottom line, and the cursor wraps with it.
- **Song timeline** under the tab: elapsed time and song length, the current bar out of the total, section names, the playhead and the loop. Click it to jump to a bar. Back / previous bar / next bar buttons sit beside it.
- **YouTube video** opens from **Video** (V) or **Tools → Mixer → YouTube**. Paste a link, then float or dock the player. It follows playback, speed and loops. A link timestamp such as `?t=1m12s` places bar 1 at 72 seconds.
  - **Auto-sync both** analyzes the local backing track and applies the result to both timelines. Use it when the recording and intro are identical. **Copy offset** uses the current backing offset for video only. **Undo** restores prior timing.
  - With a different intro or no backing file, select a bar, open **Fine-tune → Match a bar**, move the video to the first beat and press **Set**. Add more points for changing tempos, or use **Tap the beat** and press T on at least four beats. **Linked / Free** temporarily separates the two playheads.
  - Video starts muted. Turn sound on in the panel or Mixer to temporarily silence the local backing. Muting or closing video restores the previous mix. YouTube uses system audio outside the app limiter and Auto-balance. The official player streams the video. Overwound saves the video ID and timing points with the song.
- **Fretboard** (B) shows finger positions below the score for tracks with string and fret data. Orange notes are active, gray dots mark other positions in the measure, and column 0 shows open strings. Numbers are relative to the capo. Turn on **Left-handed** to mirror the neck. Hover over a fret for its string number and pitch with octave. The sidebar shows the original tuning before the capo. Both viewer preferences are saved locally. Use the score for bends, slides and other techniques.
- **Keyboard:** With focus on the score, Space play/pause, ←/→ previous/next bar, Home loop start or song start, −/+ speed in 5% steps, L loop on/off, Esc clear loop, `[` `]` tracks, F scroll with the cursor, V video, T tap the beat when lining up, Ctrl+O open, ? shows the list.
- **Practice player**: set **Cursor follows** to *Practice player* to use the plugin's own transport instead of Studio Pro's:
  - **Play / Pause** (or Space). Stop goes back to where you pressed Play. Click any note in the tab to move the playhead there.
  - **Speed** from 25% to 150%. Choose a preset from the percentage menu below the timeline, then use −/+ to adjust in 5% steps. Pitch stays the same (time-stretching by [Signalsmith Stretch](https://github.com/Signalsmith-Audio/signalsmith-stretch), MIT).
  - **The tab plays by itself.** The Guitar Pro file's own notes are played by a built-in General MIDI synth ([TinySoundFont](https://github.com/schellingb/TinySoundFont) with alphaTab's Sonivox sound bank), in time with the cursor, at any speed and around loops. The **Tab** fader in **Mixer** sets its level, and each track in the track list has **M** (mute), **S** (solo) and a volume (the arrow), so you can mute the part you're playing.
  - **Backing track (optional)**: **Add…** loads a recording (mp3/wav/flac/ogg) to play along with as well, for example a full mix or a stem. It plays through the plugin's output on the track it's inserted on, mixed with whatever is already on that track.
  - **Bar 1 at … s** sets where bar 1 of the tab falls in the backing track. Song time is mapped to the tab through the Guitar Pro file's tempo map.
  - **Auto-sync** compares the score's pitches, harmony and note attacks to the recording locally and sets the bar 1 offset if the match is clear. It also works on backing tracks that leave your part out. Choose **Undo** to restore the previous value. It checks the first six minutes of the score within 30 seconds either side of the current offset. For a long intro, enter a rough offset first. Very short or repetitive songs may require manual alignment. Recordings in free time or at a different tempo from the tab have no single offset that fits, so Auto-sync leaves them alone. This adjusts the starting point only and does not correct tempo drift or sync YouTube videos.
  - The practice loop repeats while it's switched on.
  - The backing track's path, speed, offset and volume are saved with the song (the audio file itself is not embedded).

  A VST3 plugin can't start Studio Pro's transport or change its tempo, which is why practice playback runs inside the plugin.
- **Export MIDI** writes a multi-track MIDI file with the song's tempo map. Drag it into Studio Pro to get the parts on instrument tracks and the song tempo on the tempo track.
- **Mix:** guitar (the live signal), backing track and master levels, with mutes and level meters, in the sidebar.
- **Light, dark or system theme**, with a dark score to match (or keep the score light). When the sidebar is hidden, the top bar shows the selected track and its mute and solo controls. The sidebar holds the full mixer, notation, zoom and theme settings. It collapses automatically in narrow windows. Colours meet WCAG 2.1 AA contrast, every control has a label, and focus is always visible.
- The loaded file and all view settings are saved inside your Studio Pro song.

## Practicing a passage

1. Open a score and choose the part in **Score**. Use **G** to jump to a section or bar. Press **Z** for Focus mode and **Esc** to leave it.
2. Choose the practice player if you are in the plugin. Select bars or use **Set A** and **Set B** in **Practice** to mark a shorter phrase at the playhead. B must be at least 0.1 seconds after A. Save a named passage to recall the exact points and speed.
3. Set a count-in, metronome level, lead-in bars and optional rest between repeats. In **Mixer**, turn down the part you want to play and adjust the backing track.
4. In **Speed trainer**, choose starting speed, target speed, step size and repetitions. For example, start at 60% and increase by 5 percentage points every three loops. Optionally extend the passage by a bar after reaching the target. Statistics measure playback time, completed loops and speed. They do not grade your playing.

### Focus and hands-free practice

Press **Z** for a larger transport, section buttons, playback BPM, count-in, rest countdown and trainer status. Choose cursor width, bar highlighting and optional control hiding under **Score → Appearance**. Move the pointer or press a key to show hidden controls.

Open **? → Keyboard and MIDI controls** to assign letters or numbers. In the standalone app, choose a MIDI input and press Assign followed by a note or a footswitch sending a nonzero controller value. Use a momentary switch. Assignments are saved locally. Select the device again after restart.

### Play-along mixer

**Learn my part** brings the selected part forward. **Play my part** leaves it out. **Full band** plays all synthesized parts. **Backing track** plays the linked recording without the synth. Switch back to **Custom mix** to restore your mute, solo and level choices. Track edits also return to Custom. Live input remains independent. Tracks sharing a MIDI channel share its instrument and gain.

Choose a part sound or load a trusted, complete General MIDI SF2 with drums (up to 256 MB) for this session. **Limit output peaks** applies a linked sample-peak ceiling to the master output. A latched input warning indicates that the input meter reached full scale.

**Practice → Live input check** estimates single-note pitch and compares isolated attacks to the nearest metronome pulse. Use clean input, leave space between notes and enter measured device latency if available. Chords, distortion and background sound can confuse the estimate. It does not score a performance.

### Tab sound

Use **Mixer → Room** to adjust the short stereo ambience on the generated tab audio. The default is 18%. Set it to **Dry** to hear the original samples without ambience. The control leaves live input, backing tracks and the click alone.

The internal player keeps bends, slides and vibrato separate by MIDI channel and note. A held note can stay in tune while another note in the chord bends. Simultaneous unisons sharing a MIDI channel still share pitch changes. Exported MIDI uses conventional channel-wide bends for compatibility.

## How it works

```
Studio Pro ──playhead (ppq, bpm, time sig)──▶ PluginProcessor (audio thread, atomics)
                                                   │  30 Hz timer
                                                   ▼
                                           PluginEditor ── WebView2 ──▶ ui/ (alphaTab)
                                                   ▲                      │
                                   file dialogs, state ◀── events ────────┘
```

* `core/PluginProcessor.*` is an audio pass-through effect. It reads the host playhead in `processBlock` and keeps the score bytes and view settings in the plugin state.
* `core/PracticePlayer.*` is the built-in practice transport. It plays a backing track through a pitch-preserving time-stretcher, wraps around the loop, and runs a clock even without audio. It's controlled from the UI through the `practice` event.
* `core/PluginEditor.*` hosts the web UI in a `juce::WebBrowserComponent` (WebView2 on Windows). It serves the UI from an embedded zip and bridges events in both directions: `session` and `transport` go to the page; `uiReady`, `openFile`, `viewSettings` and `saveMidi` come back.
* `plugin/PluginEntry.cpp` is the VST3 entry point. Everything in `core/` and `ui/` is shared with the practice app.
* `app/` is the standalone practice app (see below).
* `ui/src/main.ts` renders the score with alphaTab and builds a tick lookup in playback order (repeats expanded). It maps the host position to a tick as `(ppq − startOffset) × 960`, then draws the cursor between the current beat and the next one. Between host updates it extrapolates from the tempo, so the cursor moves smoothly.

## Building on Windows

Prerequisites:

1. **Visual Studio 2022** with the *Desktop development with C++* workload (includes CMake).
2. **Node.js 20+** (for building the web UI).
3. **Git**.
4. **The WebView2 NuGet package**, which JUCE links statically. In PowerShell:

   ```powershell
   Register-PackageSource -provider NuGet -name nugetRepository -location https://www.nuget.org/api/v2
   Install-Package Microsoft.Web.WebView2 -Scope CurrentUser -RequiredVersion 1.0.3485.44 -Source nugetRepository
   ```

   The WebView2 *runtime* already ships with Windows 10/11.

Build (from a "Developer PowerShell for VS 2022"):

```powershell
cmake -S . -B build -G "Visual Studio 17 2022" -A x64
cmake --build build --config Release --target Overwound_VST3
```

The first configure downloads JUCE 9.0.7, which takes a few minutes. The build runs
`npm install` and `npm run build` in `ui/` automatically.

The plugin ends up in `build\Overwound_artefacts\Release\VST3\Overwound.vst3`.
Copy that folder to `C:\Program Files\Common Files\VST3\` (needs admin), then in
Studio Pro open **Plug-in Manager** and rescan.

There's also an `Overwound_Standalone` target for quick UI checks. It has no
playhead, so the cursor won't move.

## Standalone practice app

The Overwound app is a Windows program that runs the same tab UI and practice
player without a DAW, and plays your guitar live through a VST3 amp sim such as
Neural DSP Archetype: Nolly.

```
audio input (e.g. Quantum ES 2 instrument input 1, ASIO) -> amp sim (VST3) -> practice player + tab -> outputs
```

### Song library

Open a score to add it to **Library**. Search by name, artist or tuning, star favorites or assign a playlist. Reopening a saved entry restores its session, including speed and position. Identical score files share one entry.

**Import folder** scans the selected folder only. It skips existing scores and unreadable files. A score named `Verse.gp` can link to `Verse.wav`, `Verse.flac`, `Verse.mp3` or `Verse.ogg`, in that order of preference. Audio stays at its original location. Use the mixer's sync controls to adjust timing.

In **Practice**, save a loop and expand **Practice notes** to write a reminder, choose a learning status or queue a passage. **Library → Practice dashboard** shows your queue, a resume shortcut and playback time for today and the last seven days. Best speed measures trainer repetitions, not playing accuracy.

**Back up** copies the scores and metadata from `%APPDATA%\StudioProTab\Library` to a new folder. Keep a separate copy of external audio. The backup includes a separate practice.json export of local passages, notes, queue, playback history and mix preferences. Keep SF2 files separately. After restoring the scores, open the Practice dashboard and choose **Restore missing history** to import practice.json. Songs with existing passages or playback history are skipped. To restore a backup manually, close the app and copy the saved `.song` and `.json` pairs into the library folder. Keep a copy of any newer sessions before overwriting them.

### Building the standalone app

Build it (same prerequisites as the plugin):

```powershell
cmake --build build --config Release --target OverwoundApp
```

The app is `build\OverwoundApp_artefacts\Release\Overwound.exe`.
ASIO is switched on; JUCE ships the ASIO headers, so no extra SDK download is needed.

First run:

1. Open **Audio → Audio setup** and select your native interface driver. For a PreSonus Quantum ES 2 on Windows, choose **ASIO → Quantum ES ASIO**. Plug the guitar into the front instrument jack. In **Mixer**, select **1 · Guitar** to use input 1 with main outputs 1 and 2. This preserves the sample rate and block size.
2. **Amp > Choose amp plug-in...**: pick the amp's `.vst3` in
   `C:\Program Files\Common Files\VST3`. Its window opens; **Amp > Show amp** brings it back.
3. Open a Guitar Pro file and a backing track in the tab UI. The app always uses the built-in practice player (Play/Stop, Speed %, loops).

The app remembers the audio device, the amp plug-in and its settings, and the
song, loops and speed between runs (`%APPDATA%\StudioProTab\StudioProTab Practice.settings`).

### Automatic amp presets by bar

Open **Amp presets** next to the playback speed in the standalone app, or use **Tools → Practice → Amp presets**. You need an installed, activated VST3 amp such as Archetype Nolly X or Archetype John Mayer X.

1. Pause playback. Open the amp, select your sound in the plugin, name it and save it at bar 1.
2. Select **Add change**. Enter the start bar or use the current bar. Choose a saved tone or **New from amp…** to capture another sound. Each tone lasts until the next change. You can reuse up to six distinct tones throughout the song.
3. Select **Enable switching**. The name next to speed shows the active tone. Use the power button there to turn switching on or off in one click. Changes follow loops, repeats, tempo changes and jumps, with an 8 ms crossfade at audio block boundaries.
4. Click the tone name to see the schedule. Select a range to jump there. With switching off, type a different start bar or pick a tone in its dropdown. Changes save immediately. Replacing or removing the last use of a tone removes its saved copy.
5. Select **Edit** on a row to open a working copy in the amp. This turns switching off. **Save tone** changes the sound and name wherever that tone appears in this song. **Cancel** discards the edits. Both return you to the manual amp. Use **Undo** to reverse the last saved change before leaving the song.

Switching turns off when you change songs, change or bypass the amp, or restart the app. Use the power button to enable it again.

Each tone uses a separate plugin instance. Loading can take several seconds. Reduce the number of tones if you hear dropouts. These snapshots require the original plugins and any external impulse responses. They stay on this computer when you share a tab. On Windows they are stored in `%APPDATA%\StudioProTab\AmpCues`.

### Quick loop entry

Enter **From** and **To** beside the bottom-right loop button. Press **Enter** or click the loop button to apply the range and go to its start. The end bar is included. Use the same number twice for one bar. Escape while editing restores the previous range. With no pending edits the loop button still toggles looping. The sidebar and timeline use the same range.

### First time in Overwound

The standalone app offers a walkthrough on first launch. Try changing the example loop and speed without affecting any song. Use **Next** and **Back** or the arrow keys to move through the tour. **Skip tour** or **Esc** dismisses it. The final step can open a score, Library, Looper or Metronome.

Returning users can choose **Help → Take the tour**, press **?** and select **Take the tour**, or use the link on the empty Scores screen. Stop playback and return to Scores first. The tour stays out of the VST3.

### Practice workspaces (standalone app)

The top bar switches between **Scores** (Alt+1), **Looper** (Alt+2) and **Metronome** (Alt+3). Scores keeps your tab, library, mixer and playback tools together. Press Esc to return to Scores from either practice workspace. Focus mode hides navigation while you read.

### Metronome

Open **Metronome** with or without a tab. Type a tempo from 30 to 300 BPM, use the slider or ± buttons, or tap **T** at least twice. Choose 1–12 beats per bar. Each beat is one BPM pulse. Choose a straight beat, eighths, triplets, sixteenths, quintuplets, sextuplets or swung eighths (2:1). For a compound 6/8 feel, try two beats per bar and triplets.

Click a beat to cycle between accented, normal and muted. Choose Click, Woodblock, Hi-hat or Soft pulse. **Silent bars** adds one quiet bar after the selected number of audible bars. The visual pulse continues. Use **Start** or Space to play or stop. Settings are saved locally.

Starting pauses normal score playback. Leaving stops the independent click. An active loop or playthrough must finish before you can start the metronome. For tempo changes written into a song, use **Scores → Tools → Practice → Timing → Score click**. The score and Looper keep their own click and count-in settings.

### Hands-free guitar looper (standalone app)

Open **Looper** in the workspace bar, use the timeline's **Looper** button, or press **Ctrl+Shift+L**. The full-screen workspace shows the live guitar level, count-in, bar and beat position, and recorded layers. **Scores** or **Esc** takes you back to the score while the pass continues.

In **Tab loop**, choose the first and last bars and speed directly or use the selection carried over from the player. Set a count-in of 0–4 bars and click **Record loop** or press **R** outside an input field. The default is two bars of clicks followed by one recorded pass and looping playback. **Play preceding bars** uses the song for the first count-in when available. The looper uses whole bars and ignores the practice trainer's rest and lead-in.

Click **Overdub** while the loop plays. The count runs over the final bars, with no break in playback. Arming late waits for the next complete count. A short loop can repeat to cover a longer count. **After pass** can also stop automatically or alternate recording and preparation passes until there are eight layers. With the count off, continuous recording takes consecutive passes. Stop cancels an unfinished pass. **Play loop** restarts saved layers. The main Play button is for ordinary practice.

Only the guitar after the amp and Guitar fader goes into a take. Use headphones or speakers with direct instrument input, avoiding a system loopback input. Backing, tab, click and prior layers stay out of the recording. The app uses reported device and plug-in latency, and Auto-Balance checks the summed output including the layers. The webcam recorder remains separate.

Stop to replace a layer, or undo and redo the last recording or clear. Each layer has a name, waveform, level, pan, mute and solo. **Free loop** has a separate workspace for 4/4 loops at a chosen BPM and length, independent of any score or backing. Loops support up to 4,320,000 frames per layer (90 seconds at 48 kHz).

One working loop per song plus one free loop saves locally in the app data Loops folder. Reopen Looper and select **Restore timing** if the range, speed or free tempo changed. Keep the same audio sample rate and backing alignment. **Export WAV** writes a stereo 24-bit mix to Music/Overwound/Loops. The WAV button on a layer exports that take before its level and pan. Export before clearing or moving to a new range. These recordings are local and are not part of shared tabs or library backups.

## PreSonus Quantum ES 2

In the standalone app, **Mixer** shows the active driver, sample rate, buffer size and channel names. With Quantum ES ASIO selected, pause and choose **1 · Guitar** or **2 · Mic / line**. Each selects a single mono input and routes playback to the first stereo output pair. Use **Audio setup** for other routes, sample rate and buffer size.

Open **Universal Control** from the mixer or Audio menu on Windows to adjust hardware gain and monitoring. When monitoring through an amp plugin, turn down the dry input in the hardware monitor mix if you hear both signals. The Guitar fader in Overwound adjusts playback level after the amp. For webcam recording with the amp, choose **Overwound mix**. Check a loopback source before using it for direct monitoring.

## Behringer FLOW 8 mixer

When using the FLOW driver, open **Mixer → FLOW 8 mixer**. The standalone Audio menu also offers FLOW 8 when the active interface is outside the Quantum ES family. The hardware mixer works without a score and is independent of the software playback mixer.

### Guitar setup

1. Connect the rear USB data port to the computer and power the mixer. Install the [FLOW 8 ASIO driver](https://www.behringer.com/en/products/0603-AEW) on Windows if needed.
2. Keep **Recording (10×4)** for individual instrument inputs. Streaming (2×4) is for sending a stereo mix to the computer. Both modes have four USB playback channels. Close audio clients before changing USB modes.
3. For guitar on **6R**, choose **FLOW ASIO Driver** in Audio → Audio setup, enable only input 6 and choose a stereo playback pair. Try 48 kHz and 128 samples. Check the return routing for USB Out 1/2 or 3/4 in FLOW Mix. Avoid feeding Main L/R back into your amp input.
4. Pick your amp in **Amp → Choose amp plug-in**. If you hear both dry and processed guitar, check direct monitoring and the USB input tap in FLOW Mix.
5. In the FLOW 8 panel choose **FLOW 8 MIDI OUT** and **Connect**. If missing, check the USB cable, close other MIDI controllers and refresh. Connecting sends no settings. Closing the panel releases the MIDI port. Use **5/6** for the 6R guitar because MIDI addresses this pair together.

### Hardware controls

| Panel | Settings |
|---|---|
| Inputs | Main level, pan or balance, mute, solo, four EQ bands, sends to both monitors and both effects. Analog channels also have gain, low cut and compression. Phantom power is limited to inputs 1 and 2. |
| Outputs | Main and monitor levels, limiters and nine EQ bands. Main balance and FX return levels. |
| Effects | 16 presets per processor, percentage and A/B parameters, returns, global FX mute and tap tempo for FX 2 presets 1–12 (50–250 BPM). |
| Snapshots | Recall slots 1–15. Program 16 resets the mixer and requires typed confirmation. |

**USB controls are one-way.** Slider positions start as previews. Adjust a slider and press Send. Once sent, optional Live faders transmit further movements immediately. Switches, preset loads and taps send directly. The displayed units are estimates. Last sent values can become stale if you change the hardware elsewhere. Close and reopen to clear them. Snapshot recall clears all last sent values.

Save a known-good snapshot and lower monitoring volume before making changes. Check equipment compatibility before switching 48 V or recalling a snapshot. Use FLOW Mix for actual readings, routing, monitor pre/post settings, output delays, channel links and snapshot storage.

References include [Behringer's MIDI chart, pages 44–45](https://mediadl.musictribe.com/media/PLM/data/docs/P0DNM/QSG_BE_0603-AEW_FLOW-8_WW.pdf#page=23), [USB routing notes](https://cdn.mediavalet.com/aunsw/musictribe/DYE-BagROU-mTknESdbSdg/v_us3QSo9k6hOGeXI5KB1g/Original/BE-P0DNM-FLOW8-Firmware_V11739.pdf) and [community USB readback notes](https://github.com/abelroes/flow-8-midi/blob/main/docs/MANUAL.md).

## Using it in Studio Pro

1. Insert **Overwound** as an effect on any track (an empty audio track works fine).
2. Click **Open…** and pick your Guitar Pro file.
3. Set the song tempo in Studio Pro to the GP tempo (the status bar shows both), or use **Export MIDI** and drag the file into the arrangement to import the full tempo map.
4. Press play. To practice slower, lower Studio Pro's tempo and the tab follows.

## Developing the UI

```bash
cd ui
npm install
npm run dev
```

In a normal browser the page runs in **dev mode**: **Open…** uses a browser file
picker, and a fake 120 bpm transport runs (Space = play/stop, Home = rewind).

## Product page

`site/` is the page published to GitHub Pages by `.github/workflows/pages.yml`. `site/build.mjs` fills in the version,
download links, sizes and SHA-256 of the newest complete release. The page is redeployed when `site/` changes on `main`
and after **Build** has attached the files to a release. In the repository's *Settings > Pages*, **Source** must be
**GitHub Actions**.

```bash
node site/build.mjs                                # writes _site/
(cd ui && npm ci && npm run build)                 # then, with Playwright installed:
node site/tools/screenshots.mjs                    # retakes the screenshots from the current UI
```

## Known limitations / next steps

* The cursor follows Studio Pro's bars and beats. If your Studio Pro tempo map
  doesn't match the GP file (e.g. you're playing along to an original recording),
  export the MIDI tempo map or adjust **Starts at bar**.
* The practice player needs Studio Pro to keep processing the plugin while its own transport is stopped. If playback doesn't move, make sure the track isn't disabled or frozen and that the audio engine is running.
* No built-in GP playback sound yet. Use Export MIDI and an instrument track.
  A possible next step is an instrument version of the plugin that outputs the
  GP notes as MIDI in sync.
* Clicking in the tab can't move Studio Pro's playhead or set its loop, because VST3 plugins can't control the host transport. That's why the practice loop shows the positions for you to type into Studio Pro instead of setting them.
* alphaTab 1.9 crashes while drawing a part that forces a beam to join beats from different tuplets, which some Guitar Pro files do. The plugin switches those beats back to automatic beaming after loading (only the beam drawing changes; `ui/src/sanitize.ts`). If a part still can't be drawn, it retries with simplified beaming, then with rhythm marks hidden. The bar number in the status bar keeps following the playhead even while a part fails to draw.
* Studio Pro positions shown for the practice loop assume a single time signature in the Studio Pro song.
* CLAP isn't built because JUCE has no CLAP target yet. `clap-juce-extensions` could add it.

## Licenses

* Spotify Basic Pitch and TensorFlow.js are Apache 2.0. The transcriber bundles the model and includes license text in **About local transcription**.

Overwound is licensed under the [GNU AGPLv3](LICENSE). It includes:

* JUCE, used under AGPLv3.
* alphaTab is MPL-2.0. Its Bravura font is SIL OFL.
* TinySoundFont is MIT. The Sonivox sound bank (`core/soundfont/sonivox.sf2`) is Apache 2.0.
* Signalsmith Stretch is MIT.

## Practicing a Guitar Pro passage

1. In **Score**, pick the part you play. Check its tuning (lowest string number last) and capo. Search is available for scores with five or more tracks.
2. In **Mixer**, set the level for each tab part. Use **M** to mute or **S** to solo. Editing a preset returns to your custom mix. **Clear mute / solo** preserves fader levels. Hardware options depend on your interface.
3. In **Practice**, choose a marked section or enter the first and last bar and press **Loop**. Move to the previous or next passage to practice the same number of bars. Use A/B for a phrase that starts or ends inside a bar. Exact points, lead-in and rest are saved with the session.

### Returning to a drill

Set a loop and choose the start speed, target, increase and repetitions in **Practice**. The preview counts all repetitions, including added bars if enabled. Name and save the passage to keep its training plan. Use **Saved passages** at the top of Practice to reopen it. Playback starts when you press **Start training**.

Use **Edit passage & notes** to rename a drill or choose **Use current trainer settings** to replace its plan while keeping the original loop, notes and history. Passages saved before 1.8 use the current trainer settings until you attach a plan.

### Music Stand

The score opens with Tools collapsed unless you saved an open sidebar. New sessions start at 150% zoom. Use comma and period to shrink or enlarge the score. Four-bar groups wrap earlier when needed. Follow keeps the next line in sight when both lines fit. Scroll manually to browse, then press **F** to return.

### Auto-balance

Open **Tools → Mixer → Levels**. Start a representative loud section, click **Auto-balance** and keep playing with the backing for seven seconds. Include both low notes and sustained chords. The first five seconds measure the guitar, tab and backing separately. Short-window RMS estimates how loud each part stays while sample peaks protect against sharp attacks. The tab and backing share the accompaniment level. The final two seconds check the combined output before limiting. Keep playing during that check.

The resulting faders stay fixed until you change them. Auto-balance only reduces levels and enables a stereo-linked sample limiter at approximately −1.5 dBFS. **Undo** restores the previous levels and limiter setting. The standalone app defaults to limiting when no preference is saved. To capture the same post-master signal in a playthrough, select **Overwound mix** under **Sound**. The recorder requests 256 kbps audio. The actual format and bitrate depend on the encoder.

At 100% speed with matching file and device sample rates, backing playback reads directly from the decoded track. Speed changes and mismatched sample rates still use the stretch engine. Loop layers remain guitar-only so that overdubs never bake in the accompaniment or master limiter.

These adjustments affect the app mix. Individual Guitar Pro instruments share a synth output. Auto-balance does not change hardware gain, direct monitoring, or downstream DAW effects. If the guitar input is already distorted, check interface gain and amp output before repeating. The limiter controls sample peaks and cannot guarantee true-peak protection or repair recorded distortion.

## Record a playthrough

In the standalone app, mark a loop or place the playhead at the start of a section. Choose **Record** beside Play. **Record a take** on the empty screen works without a tab.

1. Allow camera access, check your framing and play a few notes to check the meter. The recorder requests 1080p at 30 fps when supported.
2. **Overwound mix** captures the stereo master after the limiter, including monitored input, tab, clicks and backing. It excludes other apps and the YouTube player. If you hear the guitar directly from a mixer, choose **Mixer or microphone** and select a stereo return containing both guitar and playback. Check that the mixer routes playback to that return. Only one audio source is recorded. There is no extra monitoring path.
3. If the guitar sounds ahead of the picture, increase **Audio delay**. It is saved for each camera and sound source. The FLOW 8 Main preset starts at 120 ms. Check timing with a visible pick attack.
4. Select **Record**. The optional three-second countdown gives you time to get ready. The camera records while you read the score. **One loop** ends the take on the first wrap. Turn it off for multiple passes. Press the red timer or Escape to end manually.
5. Play the take at normal speed, 75% or 50%, enable Repeat or choose **Try again**. Close the review to return to the score. **Review** reopens the most recent take. Save before quitting or replacing it.

Video stays on this device. The app holds one take in memory for up to six minutes of recording or about 400 MiB, whichever comes first. Saving uses MP4 where the webview supports it, otherwise WebM. Camera and encoder availability depend on the embedded browser and OS permissions. Close OBS if another application is using the camera. The recording is camera-only with the selected sound source. It does not capture the screen.

## Local transcription preview

In the standalone app choose **Transcribe audio** on the empty screen or in **Library**. Choose a local recording, or use the backing already attached to the current tab. No account, remote model download or upload is required. The app uses Spotify Basic Pitch with local WebAssembly acceleration and a CPU fallback. It works best with a single clean guitar.

1. Drag across the waveform or enter start and end times in seconds. **Listen** checks the selection. Start at a downbeat, ideally with a short 10–30 second passage.
2. Choose **Transcribe selection**. You can cancel analysis. The estimated tempo may be half or double the actual pulse. Set a different BPM, tuning or part and choose **Rebuild tab** before editing. For band recordings choose **Full mix · lead guitar** and rebuild. It favors clear melody notes over bass and quieter accompaniment. Switch back to **Single-note lead** for quiet or low-register solos. Disable **Filter overtones** to recover weak octave notes that might have been filtered.
3. Review the suggested strings and frets. **Needs review** flags uncertain timing, weak detections and wide stretches. Position 1 is the beginning of each bar, position 5 is beat two and a length of 4 is one quarter note. String 1 is the highest. **Hear** plays a short excerpt of the recording. Notes can be added, changed, deleted and undone.
4. **Save Guitar Pro** exports a GP7-format .gp file. **Practice with recording** opens a local library session with a WAV copy of the selected excerpt aligned to bar one. The recording is separate from the .gp file. Publish only if you want to share the tab and have permission.

This preview supports constant-tempo 4/4 passages of 1–360 seconds and files up to 200 MB. Audio decoding depends on the local WebView codecs and available memory. The whole file is decoded before selection. There is no stem separation, automatic tuning detection, technique recognition or YouTube audio extraction. Treat the fingering and rhythm as suggestions. Draft edits are held in memory until you export or open a practice copy.

The optional offline smoke test in ui/tests/transcribe.browser.cjs runs from ui after npm run build with playwright-core available and Edge installed. Set PLAYWRIGHT_CHANNEL to select a different Chromium channel. It blocks nonlocal requests, transcribes synthetic plucked notes, then reopens the downloaded file to check pitches and tempo.

## Tab browser in the app

Open **Library** (Ctrl+L) and use Ctrl+K to search titles, artists, tunings, contributors or passage names. Arrow keys select a result. Enter or a double-click opens it. **Continue practicing** returns to your latest local song and its last saved passage when available. Star local songs or assign a collection in the details pane. Local practice, folder import and backups work offline.

1. Choose **Sign in** or **New here? Create account**. Enter the emailed verification code when registering. The app keeps your session in memory until sign-out or exit.
2. Open a score, set up any backing track and video timing, and save named passages in Practice. Use **Publish current tab** in Library or **Publish tab and practices** in Practice. Review the included passages, select media and choose **Publish for everyone**. Only publish material you have permission to distribute.
3. Every signed-in player can browse the **Community** collection and download any publication. Use **Refresh** for new entries. No invitations are needed. Passages include bar ranges, speed and training plans. Opening a duplicate prompts before replacing the local session and media.
4. Each publication is a snapshot. Local changes stay on your device until you publish again. In **My uploads**, use **Remove publication** to stop future downloads. Copies already downloaded remain on those devices.

The private Supabase bucket holds scores up to 16 MiB and backing tracks up to 200 MiB per song in 4 MiB parts. YouTube is stored as an ID and timing points. Local file paths, mix levels, private notes, passwords and practice history are excluded from shared song data. The free project has aggregate storage and bandwidth quotas.

### Deployment

The desktop client uses a publishable key only. Keep admin credentials out of the app. The database schema and storage policies are in supabase/migrations. For a separate deployment, set the project URL and publishable key in ui/src/cloudStore.ts, enable verified email/password sign-in, configure SMTP and apply both email templates from supabase/templates. The templates must include the numeric Token variable for the desktop flow.
