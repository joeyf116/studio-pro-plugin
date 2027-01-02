#pragma once
#include "InputMonitor.h"
#include "TakeAudio.h"

#include <juce_audio_processors/juce_audio_processors.h>
#include "PracticePlayer.h"
#include "StorageNames.h"

//==============================================================================
/** Audio pass-through effect that reads the host transport (playhead) and
    keeps the loaded Guitar Pro file plus view settings in the plugin state,
    so they are saved with the Studio Pro song.
*/
class OverwoundProcessor final : public juce::AudioProcessor
{
public:
    TakeAudio takeAudio;
    std::function<int()> loopLatency;
    std::function<juce::var (const juce::String&)> audioInterface;
    std::function<void (bool)> openAmpWindow;
    // Standalone host only. Plugin state never crosses the WebView bridge.
    std::function<juce::var (const juce::String&, const juce::var&)> ampCues;
    OverwoundProcessor();
    ~OverwoundProcessor() override = default;

    //==========================================================================
    void prepareToPlay (double sampleRate, int samplesPerBlock) override;
    void releaseResources() override {}
    bool isBusesLayoutSupported (const BusesLayout& layouts) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;
    using AudioProcessor::processBlock;

    //==========================================================================
    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override                          { return true; }

    const juce::String getName() const override              { return "Overwound"; }
    bool acceptsMidi() const override                        { return false; }
    bool producesMidi() const override                       { return false; }
    bool isMidiEffect() const override                       { return false; }
    double getTailLengthSeconds() const override             { return 0.0; }

    int getNumPrograms() override                            { return 1; }
    int getCurrentProgram() override                         { return 0; }
    void setCurrentProgram (int) override                    {}
    const juce::String getProgramName (int) override         { return {}; }
    void changeProgramName (int, const juce::String&) override {}

    void getStateInformation (juce::MemoryBlock& destData) override;
    void setStateInformation (const void* data, int sizeInBytes) override;

    //==========================================================================
    /** Snapshot of the host transport, written on the audio thread. */
    struct Transport
    {
        double ppq = 0.0;          // position in quarter notes from song start
        double bpm = 120.0;
        int timeSigNumerator = 4;
        int timeSigDenominator = 4;
        bool isPlaying = false;
        bool isLooping = false;    // host loop/cycle is switched on and its range is known
        double loopStartPpq = 0.0;
        double loopEndPpq = 0.0;
        bool isValid = false;      // false when there is no host playhead (e.g. Standalone)
    };

    Transport getTransport() const;

    /** The loaded score and how it is shown. Accessed from the message thread
        and from the host's state save/restore calls. */
    struct Session
    {
        juce::MemoryBlock scoreData;
        juce::String scoreName;
        int startBar = 1;          // Studio Pro bar where bar 1 of the score starts
        int trackIndex = 0;
        double zoom = 1.5;
        juce::String staveProfile { "default" };
        int loopFromBar = 0;       // practice loop picked in the tab (score bar numbers, 0 = none)
        int loopToBar = 0;
        bool loopEnabled = true;   // loop range kept but switched off when false

        // Practice player
        juce::String mode { "host" };   // "host" = follow Studio Pro, "practice" = built-in player
        juce::String backingTrackPath;
        double audioOffset = 0.0;       // seconds into the backing track where bar 1 starts
        double speed = 1.0;
        double volume = 1.0;

        // Mix
        double inputGain = 1.0;         // the live signal passing through (your guitar / amp)
        double masterGain = 1.0;        // final output
        bool inputMute = false;
        bool backingMute = false;
        double synthGain = 1.0;         // the tab's own sound (built-in synth)
        bool synthMute = false;
        juce::String loopSettings;
        juce::String trackMix;          // per-track mute / solo / volume, JSON kept for the UI
        juce::String youtubeId;         // YouTube video played along with the song
        double videoOffset = 0.0;       // seconds into the video where bar 1 starts
        juce::String videoSync;         // sync points JSON [{s, v}], kept for the UI
    };

    Session getSession() const;
    void setScore (juce::MemoryBlock data, const juce::String& name);
    struct ViewSettings
    {
        int startBar = 1, trackIndex = 0;
        double zoom = 1.5;
        juce::String staveProfile;
        int loopFromBar = 0, loopToBar = 0;
        bool loopEnabled = true;
        juce::String mode;
        double audioOffset = 0.0, speed = 1.0, volume = 1.0;
        double inputGain = 1.0, masterGain = 1.0;
        bool inputMute = false, backingMute = false;
        double synthGain = 1.0;
        bool synthMute = false;
        juce::String loopSettings;
        juce::String trackMix;
        juce::String youtubeId;
        double videoOffset = 0.0;
        juce::String videoSync;
    };

    void setViewSettings (const ViewSettings&);

    PracticePlayer& getPracticePlayer() noexcept { return practice; }

    /** Live mix (message thread): gain on the signal passing through, and on the final output. */
    InputMonitor monitor;
    std::atomic<bool> limitPeaks { false };
    void setMix (float inputGain, float masterGain) noexcept;

    /** Peak levels since the last call (linear), for the UI meters. */
    struct Levels { float input, output, raw, tab, backing, beforeLimiter, guitarRms, tabRms, backingRms; };
    Levels takePeakLevels() noexcept;

    /** Loads (or with an empty file, clears) the practice backing track and remembers its path. */
    bool setBackingTrack (const juce::File& file, juce::String& error);

    /** Incremented whenever setStateInformation replaces the session, so an
        open editor can push the restored score to the web view. */
    int getSessionGeneration() const noexcept { return sessionGeneration.load(); }

    /** Set by the standalone practice app: there is no host transport, so the
        UI hides the Studio Pro-only controls and always uses the practice player. */
    void setRunningInApp (bool shouldBeInApp) noexcept { runningInApp = shouldBeInApp; }
    bool firstLaunch = false;
    bool isRunningInApp() const noexcept              { return runningInApp.load(); }

private:
    std::atomic<double> ppq { 0.0 }, bpm { 120.0 };
    std::atomic<int> timeSigNumerator { 4 }, timeSigDenominator { 4 };
    std::atomic<bool> isPlaying { false }, isLooping { false }, transportValid { false };
    std::atomic<double> loopStartPpq { 0.0 }, loopEndPpq { 0.0 };

    PracticePlayer practice;

    mutable juce::CriticalSection sessionLock;
    Session session;
    std::atomic<int> sessionGeneration { 0 };
    std::atomic<bool> runningInApp { false };

    std::atomic<float> inputGainTarget { 1.0f }, masterGainTarget { 1.0f };
    float releaseStep = 0, limiterGain = 1;
    int holdSamples = 0, holdLeft = 0;
    SourceRms guitarRms;
    float inputGainCurrent = 1.0f, masterGainCurrent = 1.0f;   // audio thread
    SourcePeak rawPeak, mixPeak;
    std::atomic<float> inputPeak { 0.0f }, outputPeak { 0.0f };

    void applyMix (const Session&);

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (OverwoundProcessor)
};
