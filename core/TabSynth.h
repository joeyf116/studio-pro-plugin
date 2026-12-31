#pragma once

#include <juce_audio_basics/juce_audio_basics.h>
#include <array>
#include "BackingSync.h"

struct tsf;

// Single audio writer, UI consumes the highest sample since its previous poll.
class SourcePeak
{
public:
    void push (float peak) noexcept
    {
        if (peak > value.load (std::memory_order_relaxed))
            value.store (peak, std::memory_order_relaxed);
    }
    float take() noexcept { return value.exchange (0.0f, std::memory_order_relaxed); }
private:
    std::atomic<float> value { 0.0f };
};

// Accumulate short RMS windows across small device callbacks. The UI polls
// the strongest completed window, independently of the sample-peak meter.
class SourceRms
{
public:
    void add (float stereoMeanEnergy, int frames) noexcept
    {
        energy += stereoMeanEnergy;
        count += frames;
        if (count >= 1024)
        {
            power.push (energy / (float) count);
            energy = 0;
            count = 0;
        }
    }
    float take() noexcept { return std::sqrt (power.take()); }
private:
    SourcePeak power;
    float energy = 0;
    int count = 0;
};

//==============================================================================
/** Plays the tab itself: the MIDI that alphaTab generates from the Guitar Pro
    file, through a General MIDI sound bank (TinySoundFont + Sonivox), so a song
    can be heard without a backing track.

    The synth follows the practice clock in score seconds, so speed changes just
    stretch the note timing (no time-stretching artefacts) and loops/seeks jump
    straight to the new position.

    Threading: loadMidi / setChannelGains / setGain are called on the message
    thread; render() runs on the audio thread. The song is swapped under a
    SpinLock that the audio thread only try-locks.
*/
class TabSynth
{
public:
    SourcePeak tabPeak;
    SourceRms tabRms;
    TabSynth();
    ~TabSynth();

    static constexpr int numChannels = 16;

    //==========================================================================
    // Message thread
    /** Standard MIDI file bytes (alphaTab's MidiFileGenerator output). */
    bool loadMidi (const void* data, size_t size, juce::String& error, bool keyedBends = false);
    void clear();
    std::vector<BackingSync::Note> noteOnsets() const;
    bool hasSong() const { return songLength.load() > 0.0; }
    double getLength() const { return songLength.load(); }

    /** Per-channel gain (track mute / solo / volume), 0..2. */
    void setChannelGains (const std::array<float, numChannels>& gains);
    void setGain (float gain);
    using Bank = std::unique_ptr<tsf, void (*) (tsf*)>;
    static Bank readBank (const juce::File&);
    void installBank (Bank);
    juce::String bankName;
    void setPrograms (const std::array<int, numChannels>& programs);
    void setRoom (float amount) { roomAmount = juce::jlimit (0.0f, 1.0f, amount); }

    //==========================================================================
    // Audio thread (prepare is called while audio is stopped)
    void prepare (double sampleRate, int maximumBlockSize);

    /** Adds the synth for score time [fromSeconds, toSeconds) to buffer. A jump
        backwards or forwards (seek, loop) silences the old notes and restores
        the instruments and controllers in effect at the new position. */
    void render (juce::AudioBuffer<float>& buffer, double fromSeconds, double toSeconds);

    /** Silence everything at the next render (stop / pause). */
    void allNotesOff() { needsReset = true; }

private:
    struct Event
    {
        double time;          // seconds at speed 1
        juce::uint8 status, data1, data2;
        int bendKey = -1;
    };

    struct Song
    {
        std::vector<Event> events;
    };

    void chaseTo (const Song&, double seconds);
    void apply (const Event&);
    void applyVolume (int channel);
    void renderSamples (juce::AudioBuffer<float>&, int start, int count);
    void resetChannels();

    tsf* synth = nullptr;
    std::array<int, numChannels> overrides {}, original {};
    bool programsChanged = false;

    juce::SpinLock songLock;
    std::unique_ptr<Song> song;
    std::atomic<double> songLength { 0.0 };

    std::array<std::atomic<float>, numChannels> channelGain;
    float currentGain = 1.0f;
    std::atomic<float> masterGain { 1.0f };
    std::atomic<bool> gainsChanged { true }, needsReset { true };

    // Audio-thread state
    double sampleRate = 44100.0;
    double lastTo = -1.0;
    size_t nextEvent = 0;
    std::array<int, numChannels> ccVolume {}, ccExpression {};
    void tuneKey (int channel, int key, int wheel);
    void updateRoom();
    juce::Reverb room;
    std::atomic<float> roomAmount { 0.18f };
    float appliedRoom = -1.0f;
    std::array<std::array<int, 128>, numChannels> keyWheels {};
    std::vector<float> scratch;   // planar stereo

    JUCE_DECLARE_NON_COPYABLE_WITH_LEAK_DETECTOR (TabSynth)
};
