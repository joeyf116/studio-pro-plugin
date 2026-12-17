# StudioProTab

A VST3 plugin for **Fender Studio Pro 8** (formerly Studio One) that opens a
Guitar Pro file and scrolls the tab along with Studio Pro's playhead, so you
can practice songs without leaving the DAW.

- Reads Guitar Pro 3–8 files (`.gp3`, `.gp4`, `.gp5`, `.gpx`, `.gp`) and MusicXML, using [alphaTab](https://github.com/CoderLine/alphaTab).
- Follows Studio Pro by **beats**, not seconds. Slow the song tempo down to practice and the tab stays in step. Looping and cycle work the same way.
- Shows a cursor and a bar highlight, and turns the page automatically (turn off **Follow** to scroll yourself).
- **Starts at bar**: the Studio Pro bar where bar 1 of the tab begins, so you can leave room for a count-in or line the tab up with a recording.
- Lets you choose the track, the view (as in file / tab only / notation + tab / notation only) and the zoom.
- **Export MIDI** writes a multi-track MIDI file with the song's tempo map. Drag it into Studio Pro to get the parts on instrument tracks and the song tempo on the tempo track.
- The loaded file and all view settings are saved inside your Studio Pro song.

## How it works

```
Studio Pro ──playhead (ppq, bpm, time sig)──▶ PluginProcessor (audio thread, atomics)
                                                   │  30 Hz timer
                                                   ▼
                                           PluginEditor ── WebView2 ──▶ ui/ (alphaTab)
                                                   ▲                      │
                                   file dialogs, state ◀── events ────────┘
```

* `Source/PluginProcessor.*` is an audio pass-through effect. It reads the host playhead in `processBlock` and keeps the score bytes and view settings in the plugin state.
* `Source/PluginEditor.*` hosts the web UI in a `juce::WebBrowserComponent` (WebView2 on Windows). It serves the UI from an embedded zip and bridges events in both directions: `session` and `transport` go to the page; `uiReady`, `openFile`, `viewSettings` and `saveMidi` come back.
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
cmake --build build --config Release --target StudioProTab_VST3
```

The first configure downloads JUCE 9.0.7, which takes a few minutes. The build runs
`npm install` and `npm run build` in `ui/` automatically.

The plugin ends up in `build\StudioProTab_artefacts\Release\VST3\StudioProTab.vst3`.
Copy that folder to `C:\Program Files\Common Files\VST3\` (needs admin), then in
Studio Pro open **Plug-in Manager** and rescan.

There's also a `StudioProTab_Standalone` target for quick UI checks. It has no
playhead, so the cursor won't move.

## Using it in Studio Pro

1. Insert **StudioProTab** as an effect on any track (an empty audio track works fine).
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

## Known limitations / next steps

* The cursor follows Studio Pro's bars and beats. If your Studio Pro tempo map
  doesn't match the GP file (e.g. you're playing along to an original recording),
  export the MIDI tempo map or adjust **Starts at bar**.
* No built-in GP playback sound yet. Use Export MIDI and an instrument track.
  A possible next step is an instrument version of the plugin that outputs the
  GP notes as MIDI in sync.
* Clicking in the tab can't move Studio Pro's playhead, because VST3 plugins can't control host transport.
* CLAP isn't built because JUCE has no CLAP target yet. `clap-juce-extensions` could add it.

## Licenses

* JUCE is used under AGPLv3 (or a commercial JUCE licence). Pick a licence for this repo that is compatible, or get a JUCE licence before distributing builds.
* alphaTab is MPL-2.0. Its Bravura font is SIL OFL.
