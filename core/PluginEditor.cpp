#include <utility>
#include "PluginEditor.h"
#include "BinaryData.h"

namespace
{
    juce::ZipFile* getUiZip()
    {
        static juce::MemoryInputStream stream (BinaryData::ui_zip, (size_t) BinaryData::ui_zipSize, false);
        static juce::ZipFile zip (stream);
        return &zip;
    }

    juce::String getMimeType (const juce::String& path)
    {
        static const std::unordered_map<juce::String, const char*> mimeTypes {
            { "html",  "text/html; charset=utf-8" },
            { "htm",   "text/html; charset=utf-8" },
            { "js",    "text/javascript; charset=utf-8" },
            { "mjs",   "text/javascript; charset=utf-8" },
            { "css",   "text/css; charset=utf-8" },
            { "json",  "application/json; charset=utf-8" },
            { "map",   "application/json; charset=utf-8" },
            { "svg",   "image/svg+xml; charset=utf-8" },
            { "png",   "image/png" },
            { "ico",   "image/vnd.microsoft.icon" },
            { "woff",  "font/woff" },
            { "woff2", "font/woff2" },
            { "otf",   "font/otf" },
            { "ttf",   "font/ttf" },
            { "eot",   "application/vnd.ms-fontobject" },
            { "sf2",   "application/octet-stream" },
            { "sf3",   "application/octet-stream" },
        };

        const auto ext = path.fromLastOccurrenceOf (".", false, false).toLowerCase();

        if (const auto it = mimeTypes.find (ext); it != mimeTypes.end())
            return it->second;

        return "application/octet-stream";
    }

    juce::File getWebViewDataFolder()
    {
        // WebView2 needs a writable folder; the DAW's install folder usually isn't.
        return juce::File::getSpecialLocation (juce::File::userApplicationDataDirectory)
                   .getChildFile (StorageNames::dataFolder)
                   .getChildFile ("WebView2");
    }
}

//==============================================================================
OverwoundEditor::OverwoundEditor (OverwoundProcessor& p)
    : AudioProcessorEditor (&p),
      processor (p),
      webView (juce::WebBrowserComponent::Options{}
                   .withBackend (juce::WebBrowserComponent::Options::Backend::webview2)
                   .withWinWebView2Options (juce::WebBrowserComponent::Options::WinWebView2{}
                                                .withUserDataFolder (getWebViewDataFolder()))
                   .withNativeIntegrationEnabled()
                   .withKeepPageLoadedWhenBrowserIsHidden()
                   .withResourceProvider ([this] (const auto& url) { return getResource (url); })
                   .withEventListener ("uiReady", [this] (const juce::var&)
                   {
                       uiReady = true;
                       webView.emitEventIfBrowserIsVisible ("bank", processor.getPracticePlayer().getSynth().bankName);
                       sendSession();
                       sendAudioInterface();
                   })
                   .withEventListener ("audioInterface", [this] (const juce::var& v)
                   {
                       sendAudioInterface (v.toString());
                   })
                   .withEventListener ("flow8", [this] (const juce::var& v)
                   {
                       webView.emitEventIfBrowserIsVisible ("flow8Result", flowMixer.handle (v));
                   })
                   .withEventListener ("ampWindow", [this] (const juce::var& change)
                   {
                       if (processor.openAmpWindow) processor.openAmpWindow ((bool) change);
                   })
                   .withEventListener ("ampCues", [this] (const juce::var& v) { sendAmpCues (v); })
                   .withEventListener ("takeAudio", [this] (const juce::var& on)
                   {
                       if (processor.isRunningInApp()) processor.takeAudio.setEnabled ((bool) on);
                   })
                   .withEventListener ("cloudFile", [this] (const juce::var& v)
                   {
                       if (processor.isRunningInApp()) handleCloud (v);
                   })
                   .withEventListener ("library", [this] (const juce::var& v)
                   {
                       if (processor.isRunningInApp()) handleLibrary (v);
                   })
                   .withEventListener ("openFile", [this] (const juce::var&) { openFile(); })
                   .withEventListener ("viewSettings", [this] (const juce::var& v)
                   {
                       OverwoundProcessor::ViewSettings settings;
                       settings.startBar = (int) v.getProperty ("startBar", 1);
                       settings.trackIndex = (int) v.getProperty ("trackIndex", 0);
                       settings.zoom = (double) v.getProperty ("zoom", 1.0);
                       settings.staveProfile = v.getProperty ("staveProfile", "default").toString();
                       settings.loopFromBar = (int) v.getProperty ("loopFromBar", 0);
                       settings.loopToBar = (int) v.getProperty ("loopToBar", 0);
                       settings.loopEnabled = (bool) v.getProperty ("loopEnabled", true);
                       settings.mode = v.getProperty ("mode", "host").toString();
                       settings.audioOffset = (double) v.getProperty ("audioOffset", 0.0);
                       settings.speed = (double) v.getProperty ("speed", 1.0);
                       settings.volume = (double) v.getProperty ("volume", 1.0);
                       settings.inputGain = (double) v.getProperty ("inputGain", 1.0);
                       settings.masterGain = (double) v.getProperty ("masterGain", 1.0);
                       settings.inputMute = (bool) v.getProperty ("inputMute", false);
                       settings.backingMute = (bool) v.getProperty ("backingMute", false);
                       settings.synthGain = (double) v.getProperty ("synthGain", 1.0);
                       settings.synthMute = (bool) v.getProperty ("synthMute", false);
                       settings.loopSettings = v.getProperty ("loopSettings", "").toString();
                       settings.trackMix = v.getProperty ("trackMix", {}).toString();
                       settings.youtubeId = v.getProperty ("youtubeId", {}).toString();
                       settings.videoOffset = (double) v.getProperty ("videoOffset", 0.0);
                       settings.videoSync = v.getProperty ("videoSync", {}).toString();
                       processor.setViewSettings (settings);
                   })
                   .withEventListener ("practice", [this] (const juce::var& v) { handlePracticeCommand (v); })
                   .withEventListener ("openBackingTrack", [this] (const juce::var&) { openBackingTrack(); })
                   .withEventListener ("clearBackingTrack", [this] (const juce::var&)
                   {
                       juce::String error;
                       processor.setBackingTrack ({}, error);
                       sendSession();
                   })
                   .withEventListener ("saveMidi", [this] (const juce::var& v)
                   {
                       exportFile (v.getProperty ("name", "song.mid").toString(),
                                   v.getProperty ("data", {}).toString(), false);
                   })
                   .withEventListener ("saveGuitarPro", [this] (const juce::var& v)
                   {
                       if (processor.isRunningInApp())
                           exportFile (v.getProperty ("name", "draft.gp").toString(),
                                       v.getProperty ("data", {}).toString(), true);
                   }))
{
    lastSessionGeneration = processor.getSessionGeneration();

    addAndMakeVisible (webView);
    webView.goToURL (juce::WebBrowserComponent::getResourceProviderRoot());

    setResizable (true, true);
    setResizeLimits (480, 320, 4000, 3000);
    setSize (1100, 700);

    startTimerHz (30);
}

OverwoundEditor::~OverwoundEditor()
{
    stopTimer();
    processor.getPracticePlayer().metronome.stop();
    deck.close (processor.getPracticePlayer());
    processor.takeAudio.setEnabled (false);
    pedal.reset();
    processor.monitor.enabled = false;
    library.save (processor);
}

void OverwoundEditor::paint (juce::Graphics& g)
{
    g.fillAll (juce::Colour (0xff141312));
}

void OverwoundEditor::resized()
{
    webView.setBounds (getLocalBounds());
}

//==============================================================================
void OverwoundEditor::handleIncomingMidiMessage (juce::MidiInput*, const juce::MidiMessage& msg)
{
    if (msg.isNoteOn()) pedalEvent = msg.getNoteNumber();
    else if (msg.isController() && msg.getControllerValue() > 0) pedalEvent = 128 + msg.getControllerNumber();
}

void OverwoundEditor::loadBank (juce::File file)
{
    if (pendingBank.valid()) return;
    nextBank = file.getFileName();
    webView.emitEventIfBrowserIsVisible ("bank", "Loading…");
    pendingBank = std::async (std::launch::async, [file] { return TabSynth::readBank (file); });
}

void OverwoundEditor::sendAudioInterface (const juce::String& command)
{
    if (processor.audioInterface && uiReady)
        webView.emitEventIfBrowserIsVisible ("audioInterfaceResult", processor.audioInterface (command));
}

void OverwoundEditor::openFlowMixer()
{
    webView.emitEventIfBrowserIsVisible ("flow8Open", true);
}

void OverwoundEditor::timerCallback()
{
    if (! uiReady)
        return;

    if (const auto audio = processor.takeAudio.drain (processor.getSampleRate()); ! audio.isVoid())
        webView.emitEventIfBrowserIsVisible ("takeAudioData", audio);

    if (flowMixer.connected() && ++flowPoll >= 60)
    {
        flowPoll = 0;
        const auto result = flowMixer.status();
        if (!flowMixer.connected()) webView.emitEventIfBrowserIsVisible ("flow8Result", result);
    }
    if (const auto code = pedalEvent.exchange (-1); code >= 0)
        webView.emitEventIfBrowserIsVisible ("pedal", code);
    if (pendingBank.valid() && pendingBank.wait_for (std::chrono::seconds (0)) == std::future_status::ready)
    {
        auto& synth = processor.getPracticePlayer().getSynth();
        if (auto bank = pendingBank.get())
        {
            synth.installBank (std::move (bank));
            synth.bankName = nextBank;
        }
        else juce::AlertWindow::showMessageBoxAsync (juce::MessageBoxIconType::WarningIcon, "Sound bank unchanged",
                "Choose a complete General MIDI SF2 bank with drums, up to 256 MB.");
        webView.emitEventIfBrowserIsVisible ("bank", synth.bankName);
    }
    // The host may restore state (e.g. undo, preset load) while we are open.
    if (const auto gen = processor.getSessionGeneration(); gen != lastSessionGeneration)
    {
        lastSessionGeneration = gen;
        sendSession();
    }

    const auto t = processor.getTransport();

    auto* obj = new juce::DynamicObject();
    obj->setProperty ("ppq", t.ppq);
    obj->setProperty ("bpm", t.bpm);
    obj->setProperty ("num", t.timeSigNumerator);
    obj->setProperty ("den", t.timeSigDenominator);
    obj->setProperty ("playing", t.isPlaying);
    obj->setProperty ("looping", t.isLooping);
    obj->setProperty ("loopStart", t.loopStartPpq);
    obj->setProperty ("loopEnd", t.loopEndPpq);

    if (auto state = deck.status (processor.getPracticePlayer()); !state.isVoid()) obj->setProperty ("deck", state);
    if (processor.isRunningInApp())
        obj->setProperty ("metroStep", processor.getPracticePlayer().metronome.indicator());
    const auto p = processor.getPracticePlayer().getState();
    if (processor.monitor.enabled)
    {
        const auto hz = processor.monitor.readHz();
        if (hz >= 0) obj->setProperty ("pitchHz", hz);
        const auto attack = processor.monitor.onset.exchange (-1);
        if (attack >= 0) obj->setProperty ("attack", attack);
    }
    obj->setProperty ("pCount", p.countRemaining);
    obj->setProperty ("pLoopCount", p.loopCount);
    obj->setProperty ("restSeconds", p.restSeconds);
    obj->setProperty ("pResting", p.resting);
    obj->setProperty ("pPos", p.position);
    obj->setProperty ("pSpeed", p.speed);
    obj->setProperty ("pPlaying", p.isPlaying);
    obj->setProperty ("pDuration", p.duration);
    obj->setProperty ("valid", t.isValid);

    const auto levels = processor.takePeakLevels();
    obj->setProperty ("iLvl", levels.input);
    obj->setProperty ("oLvl", levels.output);
    obj->setProperty ("rawLvl", levels.raw);
    obj->setProperty ("tabLvl", levels.tab);
    obj->setProperty ("backingLvl", levels.backing);
    obj->setProperty ("mixLvl", levels.beforeLimiter);
    obj->setProperty ("guitarRms", levels.guitarRms);
    obj->setProperty ("tabRms", levels.tabRms);
    obj->setProperty ("backingRms", levels.backingRms);

    if (backingAnalysis.valid() && webView.isShowing()
        && backingAnalysis.wait_for (std::chrono::seconds (0)) == std::future_status::ready)
    {
        obj->setProperty ("analysisId", analysisId);
        try
        {
            if (const auto result = backingAnalysis.get())
                obj->setProperty ("suggestedOffset", *result);
        }
        catch (const std::exception&) {} // report unavailable without changing the current offset
    }
    if (! backingAnalysis.valid() && queuedAnalysisId != 0)
    {
        analysisId = std::exchange (queuedAnalysisId, 0);
        try
        {
            backingAnalysis = processor.getPracticePlayer().analyseBacking (queuedCentre);
        }
        catch (const std::exception&)
        {
            obj->setProperty ("analysisId", analysisId);
            obj->removeProperty ("suggestedOffset");
        }
    }
    webView.emitEventIfBrowserIsVisible ("transport", juce::var (obj));
}

void OverwoundEditor::sendAmpCues (const juce::var& request)
{
    if (processor.ampCues && uiReady)
        webView.emitEventIfBrowserIsVisible ("ampCuesResult", processor.ampCues (library.current, request));
}

void OverwoundEditor::sendSession()
{
    queuedAnalysisId = 0;
    const auto s = processor.getSession();

    auto* obj = new juce::DynamicObject();
    if (processor.isRunningInApp())
    {
        deck.stop (processor.getPracticePlayer());
        library.attach (processor, SongLibrary::key (s.scoreData));
        obj->setProperty ("libraryId", library.current);
        obj->setProperty ("firstLaunch", processor.firstLaunch);
        obj->setProperty ("resumePosition", processor.getPracticePlayer().getState().position);
    }
    obj->setProperty ("name", s.scoreName);
    // Standard base64 (MemoryBlock::toBase64Encoding uses a JUCE-specific format).
    obj->setProperty ("data", s.scoreData.getSize() > 0 ? juce::Base64::toBase64 (s.scoreData.getData(), s.scoreData.getSize())
                                                        : juce::String());
    obj->setProperty ("startBar", s.startBar);
    obj->setProperty ("trackIndex", s.trackIndex);
    obj->setProperty ("zoom", s.zoom);
    obj->setProperty ("staveProfile", s.staveProfile);
    obj->setProperty ("loopFromBar", s.loopFromBar);
    obj->setProperty ("loopToBar", s.loopToBar);
    obj->setProperty ("loopEnabled", s.loopEnabled);
    obj->setProperty ("mode", s.mode);
    obj->setProperty ("backingTrack", juce::File::isAbsolutePath (s.backingTrackPath)
                                          ? juce::File (s.backingTrackPath).getFileName() : juce::String());
    obj->setProperty ("hasBackingTrack", processor.getPracticePlayer().getState().hasTrack);
    obj->setProperty ("audioOffset", s.audioOffset);
    obj->setProperty ("speed", s.speed);
    obj->setProperty ("volume", s.volume);
    obj->setProperty ("inputGain", s.inputGain);
    obj->setProperty ("masterGain", s.masterGain);
    obj->setProperty ("inputMute", s.inputMute);
    obj->setProperty ("backingMute", s.backingMute);
    obj->setProperty ("synthGain", s.synthGain);
    obj->setProperty ("synthMute", s.synthMute);
    obj->setProperty ("loopSettings", s.loopSettings);
    obj->setProperty ("trackMix", s.trackMix);
    obj->setProperty ("youtubeId", s.youtubeId);
    obj->setProperty ("videoOffset", s.videoOffset);
    obj->setProperty ("videoSync", s.videoSync);
    obj->setProperty ("app", processor.isRunningInApp());

    webView.emitEventIfBrowserIsVisible ("session", juce::var (obj));
    sendAmpCues();
}

void OverwoundEditor::sendLibrary (const juce::String& message)
{
    auto* obj = new juce::DynamicObject();
    obj->setProperty ("songs", juce::var (library.items()));
    obj->setProperty ("message", message);
    webView.emitEventIfBrowserIsVisible ("libraryResult", juce::var (obj));
}

void OverwoundEditor::nextCandidate()
{
    candidateData.reset();
    while (! candidates.isEmpty())
    {
        const auto& file = candidates.getLast();
        if (file.loadFileAsData (candidateData) && ! candidateData.isEmpty()
            && ! library.contains (SongLibrary::key (candidateData)))
        {
            auto* obj = new juce::DynamicObject();
            obj->setProperty ("id", SongLibrary::key (candidateData));
            obj->setProperty ("name", file.getFileName());
            obj->setProperty ("data", juce::Base64::toBase64 (candidateData.getData(), candidateData.getSize()));
            webView.emitEventIfBrowserIsVisible ("libraryCandidate", juce::var (obj));
            return;
        }
        candidateData.reset();
        candidates.removeLast();
        ++skipped;
    }
    sendLibrary ("Imported " + juce::String (imported) + " songs. Skipped " + juce::String (skipped)
                 + " existing or unreadable files.");
}

// Stage encoded video alongside a user-selected target. Never accept paths from JS.
void OverwoundEditor::handleTakeFile (const juce::var& v)
{
    const auto reply = [safe = juce::Component::SafePointer (this), request = v.getProperty ("request", 0)]
                       (const juce::String& error = {}, bool cancelled = false)
    {
        if (safe == nullptr) return;
        auto* obj = new juce::DynamicObject();
        obj->setProperty ("request", request);
        obj->setProperty ("error", error);
        obj->setProperty ("cancelled", cancelled);
        safe->webView.emitEventIfBrowserIsVisible ("cloudResult", juce::var (obj));
    };
    const auto cmd = v.getProperty ("cmd", "").toString();
    if (cmd == "takeBegin")
    {
        takeFile.reset();
        const juce::String ext = v.getProperty ("ext", "").toString() == "mp4" ? ".mp4" : ".webm";
        const auto name = "Playthrough " + juce::Time::getCurrentTime().formatted ("%Y-%m-%d %H-%M-%S") + ext;
        takeChooser = std::make_unique<juce::FileChooser> ("Save playthrough",
            juce::File::getSpecialLocation (juce::File::userMoviesDirectory).getChildFile (name), "*" + ext);
        takeChooser->launchAsync (juce::FileBrowserComponent::saveMode | juce::FileBrowserComponent::canSelectFiles
                                  | juce::FileBrowserComponent::warnAboutOverwriting,
            [safe = juce::Component::SafePointer (this), ext, reply] (const juce::FileChooser& fc)
            {
                if (safe == nullptr) return;
                auto target = fc.getResult();
                if (target == juce::File{}) return reply ({}, true);
                if (! target.hasFileExtension (ext))
                {
                    target = target.withFileExtension (ext);
                    if (target.exists()) return reply ("Choose a different filename or include " + ext + ".");
                }
                safe->takeFile = std::make_unique<juce::TemporaryFile> (target);
                reply();
            });
        return;
    }
    if (cmd == "takeAbort") { takeFile.reset(); return reply(); }
    if (! takeFile) return reply ("Choose a video destination first.");
    const auto size = takeFile->getFile().getSize();
    if (cmd == "takeFinish")
    {
        if (size <= 0 || size != (juce::int64) v.getProperty ("size", 0) || ! takeFile->overwriteTargetFileWithTemporary())
            return reply ("Could not finish saving the video. Check disk space and try again.");
        takeFile.reset();
        return reply();
    }
    const auto data = v.getProperty ("data", "").toString();
    juce::MemoryOutputStream bytes;
    if (cmd != "takeChunk" || size != (juce::int64) v.getProperty ("offset", -1) || size > 512 * 1024 * 1024
        || data.isEmpty() || data.length() > 700000 || ! juce::Base64::convertFromBase64 (bytes, data)
        || ! takeFile->getFile().appendData (bytes.getData(), bytes.getDataSize()))
        return reply ("Cannot write this video. Check disk space and try again.");
    reply();
}

// Only the currently attached backing can be read. Incoming paths are always
// generated here, never supplied by a cloud record or by the browser.
void OverwoundEditor::handleCloud (const juce::var& v)
{
    auto* obj = new juce::DynamicObject();
    juce::var reply (obj);
    obj->setProperty ("request", v.getProperty ("request", 0));
    auto finish = [&] (const juce::String& error = {})
    {
        obj->setProperty ("error", error);
        webView.emitEventIfBrowserIsVisible ("cloudResult", reply);
    };
    const auto cmd = v.getProperty ("cmd", "").toString();
    const auto offset = (int) v.getProperty ("offset", 0);
    constexpr int chunk = 512 * 1024;
    constexpr int limit = 200 * 1024 * 1024;
    if (cmd.startsWith ("take")) return handleTakeFile (v);
    if (cmd == "read")
    {
        const auto s = processor.getSession();
        if (library.current != v.getProperty ("song", "").toString()
            || ! juce::File::isAbsolutePath (s.backingTrackPath))
            return finish ("Song changed. Please retry.");
        const juce::File file (s.backingTrackPath);
        auto stream = file.createInputStream();
        if (! stream || offset < 0 || ! stream->setPosition (offset))
            return finish ("Cannot read the backing track.");
        const auto size = stream->getTotalLength();
        if (size > limit) return finish ("Backing exceeds 200 MB. Use a compressed copy.");
        juce::MemoryBlock bytes;
        if (size <= offset || stream->readIntoMemoryBlock (bytes, chunk) <= 0)
            return finish ("Backing track is missing or incomplete.");
        obj->setProperty ("data", juce::Base64::toBase64 (bytes.getData(), bytes.getSize()));
        obj->setProperty ("size", size);
        return finish();
    }
    if (cmd == "begin")
    {
        incomingAudio.reset();
        audioBytes = 0;
        const auto ext = v.getProperty ("ext", "").toString();
        if (ext.isNotEmpty())
        {
            if (! juce::StringArray { "wav","mp3","aif","aiff","flac","ogg" }.contains (ext))
                return finish ("Unsupported backing format.");
            const auto folder = getWebViewDataFolder().getParentDirectory().getChildFile ("CloudAudio");
            if (folder.createDirectory().failed()) return finish ("Cannot create audio folder.");
            incomingAudio = std::make_unique<juce::TemporaryFile> (folder.getChildFile (juce::Uuid().toString() + "." + ext));
        }
        return finish();
    }
    if (cmd == "abort") { incomingAudio.reset(); return finish(); }
    const auto data = v.getProperty ("data", "").toString();
    juce::MemoryOutputStream bytes;
    if (data.isEmpty() || data.length() > (cmd == "append" ? 700000 : 22500000)
        || ! juce::Base64::convertFromBase64 (bytes, data))
        return finish ("Invalid song data.");
    if (cmd == "append")
    {
        if (! incomingAudio || offset != audioBytes || audioBytes + (juce::int64) bytes.getDataSize() > limit
            || ! incomingAudio->getFile().appendData (bytes.getData(), bytes.getDataSize()))
            return finish ("Cannot save the backing track.");
        audioBytes += (juce::int64) bytes.getDataSize();
        return finish();
    }
    if (cmd != "open" || audioBytes != (int) v.getProperty ("size", 0)
        || (audioBytes > 0) != (incomingAudio != nullptr)) return finish ("Incomplete download.");
    auto score = bytes.getMemoryBlock();
    const auto id = SongLibrary::key (score);
    if (library.contains (id) && ! (bool) v.getProperty ("replace", false))
    {
        obj->setProperty ("duplicate", true);
        return finish();
    }
    if (! library.save (processor)) return finish ("Save the current song before switching.");
    juce::File audio;
    if (incomingAudio)
    {
        audio = incomingAudio->getTargetFile();
        if (! incomingAudio->overwriteTargetFileWithTemporary()) return finish ("Cannot save audio.");
        incomingAudio.reset();
    }
    juce::String error;
    const auto old = processor.getSession();
    if (! processor.setBackingTrack (audio, error))
    {
        if (audio.existsAsFile()) audio.deleteFile();
        return finish (error.isEmpty() ? "Cannot decode audio." : error);
    }
    auto& player = processor.getPracticePlayer();
    player.stop();
    player.seek (0);
    player.getSynth().clear();
    library.current.clear();
    processor.setScore (std::move (score), juce::File::createLegalFileName (v.getProperty ("name", "Song.gp").toString()));
    OverwoundProcessor::ViewSettings settings;
    settings.mode = "practice";
    settings.inputGain = old.inputGain;
    settings.masterGain = old.masterGain;
    settings.inputMute = old.inputMute;
    settings.zoom = old.zoom;
    settings.audioOffset = juce::jlimit (-86400.0, 86400.0, (double) v.getProperty ("audioOffset", 0));
    settings.youtubeId = v.getProperty ("youtube", "").toString();
    settings.videoSync = v.getProperty ("points", "").toString();
    processor.setViewSettings (settings);
    finish();
    sendSession();
}

void OverwoundEditor::handleLibrary (const juce::var& v)
{
    const auto cmd = v.getProperty ("cmd", "").toString();
    const auto id = v.getProperty ("id", "").toString();
    if (cmd == "validated")
    {
        if (candidates.isEmpty() || id != SongLibrary::key (candidateData)) return;
        if ((bool) v.getProperty ("ok", false) && library.importScore (candidates.getLast(), candidateData, v))
            ++imported;
        else
            ++skipped;
        candidates.removeLast();
        nextCandidate();
        return;
    }
    if (cmd == "folder")
    {
        chooser = std::make_unique<juce::FileChooser> ("Import scores and same-name audio from folder");
        chooser->launchAsync (juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectDirectories,
            [safe = juce::Component::SafePointer (this)] (const juce::FileChooser& fc)
            {
                if (! safe || ! fc.getResult().isDirectory()) return;
                safe->candidates = fc.getResult().findChildFiles (juce::File::findFiles, false,
                    "*.gp;*.gpx;*.gp5;*.gp4;*.gp3;*.musicxml;*.mxl;*.xml");
                safe->imported = safe->skipped = 0;
                safe->nextCandidate();
            });
        return;
    }
    if (cmd == "loaded")
    {
        if (id == library.current && ! library.save (processor, v))
            sendLibrary ("Could not save this song. Check your disk space.");
        return;
    }
    if (cmd == "edit")
    {
        sendLibrary (library.edit (id, v) ? "" : "Could not save the library change.");
        return;
    }
    if (! library.save (processor))
    {
        sendLibrary ("Could not save the current song. Check your disk space.");
        return;
    }
    if (cmd == "open")
    {
        deck.stop (processor.getPracticePlayer());
        if (! library.restore (processor, id))
            sendLibrary ("Could not read the saved score. Open the original file to recover it.");
        return;
    }
    if (cmd == "backup")
    {
        chooser = std::make_unique<juce::FileChooser> ("Choose a folder for your library backup");
        chooser->launchAsync (juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectDirectories,
            [safe = juce::Component::SafePointer (this), history = v.getProperty ("history", "").toString()] (const juce::FileChooser& fc)
            {
                if (safe != nullptr && fc.getResult().isDirectory())
                    safe->sendLibrary (safe->library.backup (fc.getResult(), history) ? "Library backup saved."
                        : "Backup incomplete. Check permissions and free space.");
            });
        return;
    }
    sendLibrary();
}

void OverwoundEditor::openFile()
{
    chooser = std::make_unique<juce::FileChooser> ("Open a Guitar Pro file",
                                                   juce::File{},
                                                   "*.gp;*.gpx;*.gp5;*.gp4;*.gp3;*.musicxml;*.mxl;*.xml");

    const auto chooserFlags = juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectFiles;

    chooser->launchAsync (chooserFlags, [safeThis = juce::Component::SafePointer (this)] (const juce::FileChooser& fc)
    {
        if (safeThis == nullptr)
            return;

        const auto file = fc.getResult();

        if (! file.existsAsFile())
            return;

        juce::MemoryBlock data;

        if (! file.loadFileAsData (data))
            return;

        auto& engine = safeThis->processor;
        if (engine.isRunningInApp())
        {
            auto& songs = safeThis->library;
            if (! songs.save (engine))
            {
                safeThis->sendLibrary ("Could not save this song. Check your disk space before switching.");
                return;
            }
            const auto id = SongLibrary::key (data);
            if (songs.contains (id) && songs.restore (engine, id))
                return; // The session generation change sends the restored session.

            auto& player = engine.getPracticePlayer();
            player.stop();
            player.seek (0);
            player.getSynth().clear();
            if (songs.current.isNotEmpty())
            {
                juce::String error;
                engine.setBackingTrack ({}, error);
                const auto session = engine.getSession();
                OverwoundProcessor::ViewSettings settings;
                settings.mode = "practice";
                settings.zoom = session.zoom;
                settings.staveProfile = session.staveProfile;
                settings.inputGain = session.inputGain;
                settings.masterGain = session.masterGain;
                settings.inputMute = session.inputMute;
                engine.setViewSettings (settings);
            }
            songs.current.clear();
        }
        engine.setScore (std::move (data), file.getFileName());
        safeThis->sendSession();
    });
}

void OverwoundEditor::handlePracticeCommand (const juce::var& v)
{
    auto& player = processor.getPracticePlayer();
    const auto cmd = v.getProperty ("cmd", {}).toString();

    if (cmd == "metronome" && processor.isRunningInApp())
    {
        if (!(bool) v.getProperty ("running", false)) { player.metronome.stop(); return; }
        if (deck.active()) return;
        Metronome::Settings s;
        s.bpm = (int) v.getProperty ("bpm", 100);
        s.beats = (int) v.getProperty ("beats", 4);
        s.division = (int) v.getProperty ("division", 1);
        s.sound = (int) v.getProperty ("sound", 0);
        s.level = (int) v.getProperty ("level", 50);
        s.gap = (int) v.getProperty ("gap", 0);
        const auto accents = v.getProperty ("accents", {});
        if (auto* list = accents.getArray())
            for (int i = 0; i < juce::jmin (12, list->size()); ++i)
                s.accents[(size_t) i] = (int) (*list)[i];
        if (player.getState().isPlaying) player.stop();
        player.metronome.configure (s);
        return;
    }
    if (cmd == "looper" && processor.isRunningInApp())
    {
        player.metronome.stop();
        deck.command (player, library.current, v, processor.loopLatency ? processor.loopLatency() : 0);
        return;
    }
    if (deck.active() && (cmd == "play" || cmd == "seek" || cmd == "stop" || cmd == "speed"))
        deck.stop (player);
    if (cmd == "monitor") processor.monitor.enabled = (bool) v.getProperty ("enabled", false);
    else if (cmd == "limit") processor.limitPeaks = (bool) v.getProperty ("enabled", false);
    else if (cmd == "programs")
    {
        std::array<int, TabSynth::numChannels> programs;
        programs.fill (-1);
        const auto values = v.getProperty ("values", {});
        if (auto* a = values.getArray())
            for (int i = 0; i < juce::jmin (a->size(), 16); ++i)
                if (i != 9) programs[(size_t) i] = juce::jlimit (-1, 127, (int) (*a)[i]);
        player.getSynth().setPrograms (programs);
    }
    else if (cmd == "bank" && ! pendingBank.valid())
    {
        if ((bool) v.getProperty ("reset", false)) { loadBank ({}); return; }
        chooser = std::make_unique<juce::FileChooser> ("Choose a trusted General MIDI SoundFont", juce::File{}, "*.sf2");
        chooser->launchAsync (juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectFiles,
            [safe = juce::Component::SafePointer (this)] (const juce::FileChooser& fc)
            {
                if (safe && fc.getResult().existsAsFile()) safe->loadBank (fc.getResult());
            });
    }
    else if (cmd == "devices" && processor.isRunningInApp())
    {
        juce::Array<juce::var> list;
        for (const auto& d : juce::MidiInput::getAvailableDevices())
        {
            auto* item = new juce::DynamicObject();
            item->setProperty ("id", d.identifier);
            item->setProperty ("name", d.name);
            list.add (juce::var (item));
        }
        webView.emitEventIfBrowserIsVisible ("devices", juce::var (list));
    }
    else if (cmd == "pedal" && processor.isRunningInApp())
    {
        pedal.reset();
        const auto device = v.getProperty ("id", "").toString();
        if (device.isNotEmpty())
        {
            pedal = juce::MidiInput::openDevice (device, this);
            if (pedal) pedal->start();
            else webView.emitEventIfBrowserIsVisible ("pedal", -1);
        }
    }
    else if (cmd == "play")        player.play();
    else if (cmd == "stop")   player.stop();
    else if (cmd == "seek")   player.seek ((double) v.getProperty ("seconds", 0.0));
    else if (cmd == "speed")  player.setSpeed ((double) v.getProperty ("speed", 1.0));
    else if (cmd == "volume") player.setVolume ((float) (double) v.getProperty ("volume", 1.0));
    else if (cmd == "mix")    processor.setMix ((float) (double) v.getProperty ("input", 1.0),
                                                (float) (double) v.getProperty ("master", 1.0));
    else if (cmd == "synthRoom")
        player.getSynth().setRoom ((float) (double) v.getProperty ("amount", 0.18));
    else if (cmd == "synthVolume")
        player.getSynth().setGain ((float) (double) v.getProperty ("volume", 1.0));
    else if (cmd == "synthChannels")
    {
        std::array<float, TabSynth::numChannels> gains;
        gains.fill (1.0f);

        if (const auto* arr = v.getProperty ("gains", {}).getArray())
            for (int i = 0; i < juce::jmin ((int) gains.size(), arr->size()); ++i)
                gains[(size_t) i] = (float) (double) (*arr)[i];

        player.getSynth().setChannelGains (gains);
    }
    else if (cmd == "rhythm")
        player.setRhythm ((bool) v.getProperty ("enabled", false),
                          (float) (double) v.getProperty ("gain", 0.5),
                          (int) v.getProperty ("bars", 0));
    else if (cmd == "beatGrid")
    {
        const auto grid = v.getProperty ("beats", {});
        std::vector<PracticePlayer::Beat> beats;
        if (const auto* values = grid.getArray())
        {
            beats.reserve ((size_t) values->size() / 3);
            for (int i = 0; i + 2 < values->size(); i += 3)
            {
                const double time = (double) (*values)[i];
                const double duration = (double) (*values)[i + 1];
                const int meter = (int) (*values)[i + 2];
                if (! std::isfinite (time) || ! (duration > 0 && duration < 60)
                    || meter < -64 || meter > 64 || meter == 0
                    || (! beats.empty() && time <= beats.back().time))
                    continue;
                beats.push_back ({ time, duration, meter });
            }
        }
        player.setBeatGrid (std::move (beats));
    }
    else if (cmd == "syncBacking")
    {
        // Coalesce retries without blocking the message thread on a previous job.
        queuedAnalysisId = (int) v.getProperty ("id", 0);
        queuedCentre = (double) v.getProperty ("centre", 0.0);
    }
    else if (cmd == "synthLoad")
    {
        juce::MemoryOutputStream decoded;

        if (juce::Base64::convertFromBase64 (decoded, v.getProperty ("data", {}).toString()) && decoded.getDataSize() > 0)
        {
            juce::String error;
            if (! player.getSynth().loadMidi (decoded.getData(), decoded.getDataSize(), error, true))
            {
                player.getSynth().clear();
                DBG (error);
            }
        }
        else
        {
            player.getSynth().clear();
        }
    }
    else if (cmd == "loop")   player.setLoop ((bool) v.getProperty ("enabled", false),
                                              (double) v.getProperty ("start", 0.0),
                                              (double) v.getProperty ("end", 0.0),
                                              (double) v.getProperty ("rest", 0.0));
}

void OverwoundEditor::openBackingTrack()
{
    chooser = std::make_unique<juce::FileChooser> ("Open a backing track",
                                                   juce::File{},
                                                   "*.mp3;*.wav;*.aif;*.aiff;*.flac;*.ogg");

    const auto chooserFlags = juce::FileBrowserComponent::openMode | juce::FileBrowserComponent::canSelectFiles;

    chooser->launchAsync (chooserFlags, [safeThis = juce::Component::SafePointer (this)] (const juce::FileChooser& fc)
    {
        if (safeThis == nullptr)
            return;

        const auto file = fc.getResult();

        if (! file.existsAsFile())
            return;

        juce::String error;

        if (! safeThis->processor.setBackingTrack (file, error))
            juce::AlertWindow::showMessageBoxAsync (juce::MessageBoxIconType::WarningIcon, "Overwound", error);

        safeThis->sendSession();
    });
}

void OverwoundEditor::exportFile (const juce::String& suggestedName, const juce::String& base64Data, bool guitarPro)
{
    auto data = std::make_shared<juce::MemoryBlock>();

    {
        juce::MemoryOutputStream out (*data, false);

        if (! juce::Base64::convertFromBase64 (out, base64Data))
            return;
    }

    if (data->getSize() == 0)
        return;

    const auto start = juce::File::getSpecialLocation (juce::File::userDocumentsDirectory)
                           .getChildFile (juce::File::createLegalFileName (suggestedName));

    const juce::String title = guitarPro ? "Export Guitar Pro" : "Export MIDI";
    chooser = std::make_unique<juce::FileChooser> (title, start, guitarPro ? "*.gp" : "*.mid");

    const auto chooserFlags = juce::FileBrowserComponent::saveMode
                     | juce::FileBrowserComponent::canSelectFiles
                     | juce::FileBrowserComponent::warnAboutOverwriting;

    chooser->launchAsync (chooserFlags, [data, guitarPro, title, safeThis = juce::Component::SafePointer (this)] (const juce::FileChooser& fc)
    {
        auto file = fc.getResult();

        if (safeThis == nullptr || file == juce::File{})
            return;

        const bool addExtension = ! file.hasFileExtension (guitarPro ? "gp" : "mid;midi");
        if (addExtension)
            file = file.withFileExtension (guitarPro ? "gp" : "mid");

        auto write = [file, data, title] (int confirmed)
        {
            if (confirmed == 1 && ! file.replaceWithData (data->getData(), data->getSize()))
                juce::AlertWindow::showMessageBoxAsync (juce::MessageBoxIconType::WarningIcon,
                                                        title, "Could not write " + file.getFullPathName());
        };

        // The chooser only confirmed the original path.
        if (addExtension && file.existsAsFile())
        {
            const auto options = juce::MessageBoxOptions()
                                     .withIconType (juce::MessageBoxIconType::QuestionIcon)
                                     .withTitle (title)
                                     .withMessage ("Replace " + file.getFullPathName() + "?")
                                     .withButton ("Replace", 1)
                                     .withButton ("Cancel", 0);
            safeThis->exportConfirmation = juce::AlertWindow::showScopedAsync (options, write);
        }
        else
            write (1);
    });
}

//==============================================================================
std::optional<juce::WebBrowserComponent::Resource> OverwoundEditor::getResource (const juce::String& url)
{
    auto path = url.fromFirstOccurrenceOf ("/", false, false).upToFirstOccurrenceOf ("?", false, false);

    if (path.isEmpty())
        path = "index.html";

    static juce::CriticalSection zipLock;
    const juce::ScopedLock sl (zipLock);

    auto* zip = getUiZip();

    if (auto* entry = zip->getEntry (path))
    {
        std::unique_ptr<juce::InputStream> in (zip->createStreamForEntry (*entry));

        if (in == nullptr)
            return std::nullopt;

        juce::MemoryBlock block;
        in->readIntoMemoryBlock (block);

        std::vector<std::byte> bytes (block.getSize());
        std::memcpy (bytes.data(), block.getData(), block.getSize());

        return juce::WebBrowserComponent::Resource { std::move (bytes), getMimeType (path) };
    }

    return std::nullopt;
}
