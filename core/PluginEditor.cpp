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
                   .getChildFile ("StudioProTab")
                   .getChildFile ("WebView2");
    }
}

//==============================================================================
StudioProTabEditor::StudioProTabEditor (StudioProTabProcessor& p)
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
                       sendSession();
                   })
                   .withEventListener ("openFile", [this] (const juce::var&) { openFile(); })
                   .withEventListener ("viewSettings", [this] (const juce::var& v)
                   {
                       StudioProTabProcessor::ViewSettings settings;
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
                       saveMidi (v.getProperty ("name", "song.mid").toString(),
                                 v.getProperty ("data", {}).toString());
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

StudioProTabEditor::~StudioProTabEditor()
{
    stopTimer();
}

void StudioProTabEditor::paint (juce::Graphics& g)
{
    g.fillAll (juce::Colour (0xff141417));
}

void StudioProTabEditor::resized()
{
    webView.setBounds (getLocalBounds());
}

//==============================================================================
void StudioProTabEditor::timerCallback()
{
    if (! uiReady)
        return;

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

    const auto p = processor.getPracticePlayer().getState();
    obj->setProperty ("pCount", p.countRemaining);
    obj->setProperty ("pLoopCount", p.loopCount);
    obj->setProperty ("pResting", p.resting);
    obj->setProperty ("pPos", p.position);
    obj->setProperty ("pSpeed", p.speed);
    obj->setProperty ("pPlaying", p.isPlaying);
    obj->setProperty ("pDuration", p.duration);
    obj->setProperty ("valid", t.isValid);

    const auto levels = processor.takePeakLevels();
    obj->setProperty ("iLvl", levels.input);
    obj->setProperty ("oLvl", levels.output);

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

void StudioProTabEditor::sendSession()
{
    queuedAnalysisId = 0;
    const auto s = processor.getSession();

    auto* obj = new juce::DynamicObject();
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
    obj->setProperty ("trackMix", s.trackMix);
    obj->setProperty ("youtubeId", s.youtubeId);
    obj->setProperty ("videoOffset", s.videoOffset);
    obj->setProperty ("videoSync", s.videoSync);
    obj->setProperty ("app", processor.isRunningInApp());

    webView.emitEventIfBrowserIsVisible ("session", juce::var (obj));
}

void StudioProTabEditor::openFile()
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

        safeThis->processor.setScore (std::move (data), file.getFileName());
        safeThis->sendSession();
    });
}

void StudioProTabEditor::handlePracticeCommand (const juce::var& v)
{
    auto& player = processor.getPracticePlayer();
    const auto cmd = v.getProperty ("cmd", {}).toString();

    if (cmd == "play")        player.play();
    else if (cmd == "stop")   player.stop();
    else if (cmd == "seek")   player.seek ((double) v.getProperty ("seconds", 0.0));
    else if (cmd == "speed")  player.setSpeed ((double) v.getProperty ("speed", 1.0));
    else if (cmd == "volume") player.setVolume ((float) (double) v.getProperty ("volume", 1.0));
    else if (cmd == "mix")    processor.setMix ((float) (double) v.getProperty ("input", 1.0),
                                                (float) (double) v.getProperty ("master", 1.0));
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
            if (! player.getSynth().loadMidi (decoded.getData(), decoded.getDataSize(), error))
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

void StudioProTabEditor::openBackingTrack()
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
            juce::AlertWindow::showMessageBoxAsync (juce::MessageBoxIconType::WarningIcon, "StudioProTab", error);

        safeThis->sendSession();
    });
}

void StudioProTabEditor::saveMidi (const juce::String& suggestedName, const juce::String& base64Data)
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

    chooser = std::make_unique<juce::FileChooser> ("Export MIDI", start, "*.mid");

    const auto chooserFlags = juce::FileBrowserComponent::saveMode
                     | juce::FileBrowserComponent::canSelectFiles
                     | juce::FileBrowserComponent::warnAboutOverwriting;

    chooser->launchAsync (chooserFlags, [data, safeThis = juce::Component::SafePointer (this)] (const juce::FileChooser& fc)
    {
        auto file = fc.getResult();

        if (safeThis == nullptr || file == juce::File{})
            return;

        const bool addExtension = ! file.hasFileExtension ("mid;midi");
        if (addExtension)
            file = file.withFileExtension ("mid");

        auto write = [file, data] (int confirmed)
        {
            if (confirmed == 1 && ! file.replaceWithData (data->getData(), data->getSize()))
                juce::AlertWindow::showMessageBoxAsync (juce::MessageBoxIconType::WarningIcon,
                                                        "Export MIDI", "Could not write " + file.getFullPathName());
        };

        // The chooser only confirmed the original path.
        if (addExtension && file.existsAsFile())
        {
            const auto options = juce::MessageBoxOptions()
                                     .withIconType (juce::MessageBoxIconType::QuestionIcon)
                                     .withTitle ("Export MIDI")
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
std::optional<juce::WebBrowserComponent::Resource> StudioProTabEditor::getResource (const juce::String& url)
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
