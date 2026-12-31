#pragma once
#include "Metronome.h"

#include <juce_audio_formats/juce_audio_formats.h>
#include <signalsmith-stretch/signalsmith-stretch.h>
#include "TabSynth.h"
#include "LoopRun.h"
#include <future>
#include <optional>

//==============================================================================
/** A small practice transport that runs inside the plugin, independent of the
    host's transport: Play / Stop / Seek / Loop and a speed control that slows
    a backing track down without changing its pitch (Signalsmith Stretch).

    Without a backing track it still runs as a silent clock, so the tab can be
    followed at any speed.

    Threading: control methods are called on the message thread and only touch
    atomics; process() runs on the audio thread. The backing track is swapped
    under a SpinLock that the audio thread only try-locks.
*/
class PracticePlayer
{
public:
    PracticePlayer();
    Metronome metronome;
    void attachLoop (LoopRun*);
    double loopRate() const { return deviceRate.load(); }

    //==========================================================================
    // Audio thread
    void prepare (double sampleRate, int maximumBlockSize);
    /** Adds the backing track (if any) to the buffer and advances the clock. */
    SourcePeak backingPeak;
    SourceRms backingRms;
    void process (juce::AudioBuffer<float>& buffer);

    //==========================================================================
    // Message thread
    bool loadBackingTrack (const juce::File& file, juce::String& error);
    void clearBackingTrack();
    std::future<std::optional<double>> analyseBacking (double centre);

    struct Beat
    {
        double time, duration; // seconds in the unscaled score
        int meter;             // beats in this bar, positive on downbeats, negative otherwise
    };
    void setBeatGrid (std::vector<Beat>);
    void setRhythm (bool enabled, float gain, int bars);
    void play();
    void stop();
    void seek (double seconds);
    void setSpeed (double ratio);                 // 0.25 .. 1.5, 1 = original
    void setLoop (bool enabled, double startSeconds, double endSeconds, double restSeconds = 0.0);
    void setVolume (float gain);
    /** Seconds into the backing track where bar 1 of the tab starts (also used
        to place the tab synth on the same timeline). */
    void setScoreOffset (double seconds) { scoreOffset = seconds; }

    /** The tab's own sound (General MIDI synth), following this transport. */
    TabSynth& getSynth() noexcept { return synth; }

    struct State
    {
        double position = 0.0;   // seconds in the backing track's timeline
        double speed = 1.0;
        double duration = 0.0;   // 0 when there is no backing track
        bool isPlaying = false;
        bool hasTrack = false;
        int countRemaining = 0;
        int loopCount = 0;
        bool resting = false;
        double restSeconds = 0;
    };

    State getState() const;

    // Called by the amp immediately before process() consumes a pending seek.
    double ampScoreTime() const noexcept
    {
        const auto target = pendingSeek.load();
        return (target >= 0 ? target : position.load()) - scoreOffset.load();
    }

    static constexpr double minSpeed = 0.25, maxSpeed = 1.5;

private:
    std::atomic<LoopRun*> run { nullptr };
    std::atomic<int> readers { 0 };
    std::atomic<double> deviceRate { 0 };
    void processLoop (LoopRun&, juce::AudioBuffer<float>&);
    struct Track
    {
        juce::AudioBuffer<float> audio;
        double sampleRate = 44100.0;
    };

    void processSong (juce::AudioBuffer<float>&, double pos, double currentSpeed, bool clicks = true);
    void mixClick (juce::AudioBuffer<float>&, int start, int end);
    void renderClicks (juce::AudioBuffer<float>&, double scoreTime, double step);
    int renderCountIn (juce::AudioBuffer<float>&, double scoreTime, double step);
    void configureStretch (const Track&);
    void fillInput (const Track&, double startSample, int numSamples);

    juce::AudioFormatManager formatManager;
    TabSynth synth;
    std::atomic<double> scoreOffset { 0.0 };

    juce::SpinLock trackLock;                 // guards track + stretch configuration
    std::shared_ptr<Track> track;
    signalsmith::stretch::SignalsmithStretch<float> stretch;

    std::atomic<bool> playing { false }, loopEnabled { false };
    std::atomic<double> speed { 1.0 }, position { 0.0 }, pendingSeek { -1.0 };
    std::atomic<double> loopStart { 0.0 }, loopEnd { 0.0 }, duration { 0.0 };
    std::atomic<double> loopRest { 0.0 };
    std::atomic<double> restLeft { 0 };
    std::atomic<bool> resting { false };
    int restSamples = 0;
    float currentVolume = 1.0f;
    std::atomic<float> volume { 1.0f };

    juce::SpinLock beatLock;
    std::vector<Beat> beatGrid;
    std::atomic<bool> clickEnabled { false }, requestCount { false };
    std::atomic<float> clickGain { 0.5f };
    std::atomic<int> countBars { 0 }, countRemaining { 0 }, loopCount { 0 };

    // Audio-thread state
    std::vector<float> pulses[2];
    int pulse = 0, pulseIndex = -1;
    int countMeter = 0, countLeft = 0;
    double beatSeconds = 0, untilBeat = 0;
    double hostSampleRate = 44100.0;
    int maxBlockSize = 512;
    double readPosition = 0.0;   // next source sample to feed the stretcher
    double inputCarry = 0.0;
    std::atomic<bool> needsSeek { true };
    std::vector<float> inputScratch[2], outputScratch[2];

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (PracticePlayer)
};
