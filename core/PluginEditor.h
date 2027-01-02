#pragma once

#include <juce_audio_devices/juce_audio_devices.h>
#include <juce_gui_extra/juce_gui_extra.h>
#include "PluginProcessor.h"
#include "SongLibrary.h"
#include "LoopDeck.h"
#include "Flow8Midi.h"

//==============================================================================
/** Hosts the alphaTab web UI in a WebView (WebView2 on Windows) and bridges it
    to the processor:

    C++ -> JS events:  "session"   (score bytes + view settings)
                       "transport" (host ppq / bpm / time signature, ~30 Hz)
    JS -> C++ events:  "uiReady", "openFile", "viewSettings", "saveMidi"
*/
class OverwoundEditor final : public juce::AudioProcessorEditor,
                                 private juce::MidiInputCallback, private juce::Timer
{
public:
    explicit OverwoundEditor (OverwoundProcessor&);
    ~OverwoundEditor() override;

    void paint (juce::Graphics&) override;
    void resized() override;
    void openFlowMixer();
    void showTour() { webView.emitEventIfBrowserIsVisible ("showTour", true); }
    void sendAudioInterface (const juce::String& command = {});
    void sendAmpCues (const juce::var& request = {});

private:
    void handleIncomingMidiMessage (juce::MidiInput*, const juce::MidiMessage&) override;
    std::unique_ptr<juce::MidiInput> pedal;
    std::atomic<int> pedalEvent { -1 };
    std::future<TabSynth::Bank> pendingBank;
    juce::String nextBank;
    void loadBank (juce::File);
    void timerCallback() override;

    juce::Array<juce::File> candidates;
    juce::MemoryBlock candidateData;
    int imported = 0, skipped = 0;
    void nextCandidate();
    Flow8::Remote flowMixer;
    int flowPoll = 0;
    SongLibrary library;
    LoopDeck deck;
    void handleCloud (const juce::var&);
    std::unique_ptr<juce::TemporaryFile> incomingAudio;
    std::unique_ptr<juce::TemporaryFile> takeFile;
    std::unique_ptr<juce::FileChooser> takeChooser;
    void handleTakeFile (const juce::var&);
    juce::int64 audioBytes = 0;
    void handleLibrary (const juce::var&);
    void sendLibrary (const juce::String& message = {});
    void sendSession();
    void openFile();
    void exportFile (const juce::String& suggestedName, const juce::String& base64Data, bool guitarPro);
    void handlePracticeCommand (const juce::var&);
    void openBackingTrack();

    std::optional<juce::WebBrowserComponent::Resource> getResource (const juce::String& url);

    OverwoundProcessor& processor;

    bool uiReady = false;
    int lastSessionGeneration = 0;
    std::unique_ptr<juce::FileChooser> chooser;
    juce::ScopedMessageBox exportConfirmation;
    std::future<std::optional<double>> backingAnalysis;
    int analysisId = 0, queuedAnalysisId = 0;
    double queuedCentre = 0.0;

    juce::WebBrowserComponent webView;

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (OverwoundEditor)
};
