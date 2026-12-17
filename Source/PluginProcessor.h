#pragma once

#include <juce_audio_processors/juce_audio_processors.h>

//==============================================================================
/** Audio pass-through effect that reads the host transport (playhead) and
    keeps the loaded Guitar Pro file plus view settings in the plugin state,
    so they are saved with the Studio Pro song.
*/
class StudioProTabProcessor final : public juce::AudioProcessor
{
public:
    StudioProTabProcessor();
    ~StudioProTabProcessor() override = default;

    //==========================================================================
    void prepareToPlay (double, int) override {}
    void releaseResources() override {}
    bool isBusesLayoutSupported (const BusesLayout& layouts) const override;
    void processBlock (juce::AudioBuffer<float>&, juce::MidiBuffer&) override;
    using AudioProcessor::processBlock;

    //==========================================================================
    juce::AudioProcessorEditor* createEditor() override;
    bool hasEditor() const override                          { return true; }

    const juce::String getName() const override              { return JucePlugin_Name; }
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
        double zoom = 1.0;
        juce::String staveProfile { "default" };
    };

    Session getSession() const;
    void setScore (juce::MemoryBlock data, const juce::String& name);
    void setViewSettings (int startBar, int trackIndex, double zoom, const juce::String& staveProfile);

    /** Incremented whenever setStateInformation replaces the session, so an
        open editor can push the restored score to the web view. */
    int getSessionGeneration() const noexcept { return sessionGeneration.load(); }

private:
    std::atomic<double> ppq { 0.0 }, bpm { 120.0 };
    std::atomic<int> timeSigNumerator { 4 }, timeSigDenominator { 4 };
    std::atomic<bool> isPlaying { false }, transportValid { false };

    mutable juce::CriticalSection sessionLock;
    Session session;
    std::atomic<int> sessionGeneration { 0 };

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (StudioProTabProcessor)
};
