#include "TabSynth.h"

#include <juce_audio_formats/juce_audio_formats.h>
#include <BinaryData.h>

#define TSF_IMPLEMENTATION
#define TSF_STATIC
#if defined (_MSC_VER)
 #pragma warning (push, 0)
#elif defined (__GNUC__)
 #pragma GCC diagnostic push
 #pragma GCC diagnostic ignored "-Wall"
 #pragma GCC diagnostic ignored "-Wextra"
 #pragma GCC diagnostic ignored "-Wshadow"
 #pragma GCC diagnostic ignored "-Wconversion"
 #pragma GCC diagnostic ignored "-Wsign-conversion"
 #pragma GCC diagnostic ignored "-Wfloat-conversion"
 #pragma GCC diagnostic ignored "-Wimplicit-fallthrough"
 #pragma GCC diagnostic ignored "-Wcast-align"
 #pragma GCC diagnostic ignored "-Wuseless-cast"
 #pragma GCC diagnostic ignored "-Wold-style-cast"
 #pragma GCC diagnostic ignored "-Wzero-as-null-pointer-constant"
 #pragma GCC diagnostic ignored "-Wpedantic"
 #pragma GCC diagnostic ignored "-Wunused-parameter"
 #pragma GCC diagnostic ignored "-Wswitch-enum"
 #pragma GCC diagnostic ignored "-Wdouble-promotion"
#endif
#include <tsf.h>
#if defined (_MSC_VER)
 #pragma warning (pop)
#elif defined (__GNUC__)
 #pragma GCC diagnostic pop
#endif

namespace
{
    constexpr int maxVoices = 256;
    constexpr int scratchFrames = 1024;
    constexpr int drumChannel = 9;
    constexpr double jumpTolerance = 0.02;   // seconds: anything bigger is a seek
}

TabSynth::TabSynth()
{
    for (auto& g : channelGain)
        g = 1.0f;

    synth = tsf_load_memory (BinaryData::sonivox_sf2, BinaryData::sonivox_sf2Size);
    jassert (synth != nullptr);

    if (synth != nullptr)
    {
        tsf_set_output (synth, TSF_STEREO_INTERLEAVED, 44100, -3.0f);
        tsf_set_max_voices (synth, maxVoices);   // pre-allocate: no allocation on the audio thread
        resetChannels();                          // creates all 16 channels up front, for the same reason
    }

    scratch.resize ((size_t) scratchFrames * 2);
}

TabSynth::~TabSynth()
{
    if (synth != nullptr)
        tsf_close (synth);
}

//==============================================================================
bool TabSynth::loadMidi (const void* data, size_t size, juce::String& error)
{
    juce::MemoryInputStream in (data, size, false);
    juce::MidiFile file;

    if (! file.readFrom (in))
    {
        error = "Couldn't read the song's MIDI";
        return false;
    }

    file.convertTimestampTicksToSeconds();

    auto newSong = std::make_unique<Song>();

    for (int t = 0; t < file.getNumTracks(); ++t)
    {
        const auto* track = file.getTrack (t);

        for (const auto* holder : *track)
        {
            const auto& m = holder->message;

            if (m.isMetaEvent() || m.isSysEx() || m.getRawDataSize() < 2)
                continue;

            const auto* raw = m.getRawData();
            newSong->events.push_back ({ m.getTimeStamp(), raw[0],
                                         raw[1],
                                         (juce::uint8) (m.getRawDataSize() > 2 ? raw[2] : 0) });
        }
    }

    // Time order; at the same moment: note-offs, then controllers/programs, then note-ons.
    const auto rank = [] (const Event& e)
    {
        const auto type = e.status & 0xf0;
        if (type == 0x80 || (type == 0x90 && e.data2 == 0)) return 0;
        if (type == 0x90) return 2;
        return 1;
    };

    std::stable_sort (newSong->events.begin(), newSong->events.end(),
                      [&] (const Event& a, const Event& b)
                      {
                          if (a.time != b.time) return a.time < b.time;
                          return rank (a) < rank (b);
                      });

    const auto length = newSong->events.empty() ? 0.0 : newSong->events.back().time;

    {
        const juce::SpinLock::ScopedLockType sl (songLock);
        std::swap (song, newSong);
        needsReset = true;
    }

    songLength = length;
    return true;   // the old song is freed here, on the message thread
}

std::vector<double> TabSynth::noteOnsets() const
{
    // Only the message thread replaces the song. The audio thread only reads its events.
    std::vector<double> times;
    if (song != nullptr)
        for (const auto& event : song->events)
            if ((event.status & 0xf0) == 0x90 && event.data2 != 0)
                times.push_back (event.time);
    return times;
}

void TabSynth::clear()
{
    std::unique_ptr<Song> old;

    {
        const juce::SpinLock::ScopedLockType sl (songLock);
        std::swap (song, old);
        needsReset = true;
    }

    songLength = 0.0;
}

void TabSynth::setChannelGains (const std::array<float, numChannels>& gains)
{
    for (size_t i = 0; i < gains.size(); ++i)
        channelGain[i] = juce::jlimit (0.0f, 2.0f, gains[i]);

    gainsChanged = true;
}

void TabSynth::setGain (float gain)
{
    masterGain = juce::jlimit (0.0f, 4.0f, gain);
}

//==============================================================================
void TabSynth::prepare (double newSampleRate, int)
{
    sampleRate = newSampleRate > 0 ? newSampleRate : 44100.0;

    if (synth != nullptr)
    {
        tsf_note_off_all (synth);
        tsf_set_output (synth, TSF_STEREO_INTERLEAVED, (int) std::lround (sampleRate), -3.0f);
    }

    needsReset = true;
    lastTo = -1.0;
}

void TabSynth::resetChannels()
{
    for (int ch = numChannels - 1; ch >= 0; --ch)
    {
        tsf_channel_sounds_off_all (synth, ch);
        tsf_channel_set_presetnumber (synth, ch, 0, ch == drumChannel ? 1 : 0);
        tsf_channel_set_pitchwheel (synth, ch, 8192);
        tsf_channel_set_pitchrange (synth, ch, 2.0f);
        tsf_channel_set_pan (synth, ch, 0.5f);
        tsf_channel_set_sustain (synth, ch, 0);
        ccVolume[(size_t) ch] = 100;
        ccExpression[(size_t) ch] = 127;
        applyVolume (ch);
    }
}

void TabSynth::applyVolume (int ch)
{
    const auto v = (float) ccVolume[(size_t) ch] / 127.0f * (float) ccExpression[(size_t) ch] / 127.0f;
    tsf_channel_set_volume (synth, ch, v * v * v * channelGain[(size_t) ch].load());
}

void TabSynth::apply (const Event& e)
{
    const int ch = e.status & 0x0f;

    switch (e.status & 0xf0)
    {
        case 0x90:
            if (e.data2 > 0) { tsf_channel_note_on (synth, ch, e.data1, (float) e.data2 / 127.0f); break; }
            [[fallthrough]];
        case 0x80:
            tsf_channel_note_off (synth, ch, e.data1);
            break;

        case 0xb0:
            if (e.data1 == 7)        { ccVolume[(size_t) ch] = e.data2;     applyVolume (ch); }
            else if (e.data1 == 11)  { ccExpression[(size_t) ch] = e.data2; applyVolume (ch); }
            else if (e.data1 != 39 && e.data1 != 43)
                tsf_channel_midi_control (synth, ch, e.data1, e.data2);
            break;

        case 0xc0:
            tsf_channel_set_presetnumber (synth, ch, e.data1, ch == drumChannel ? 1 : 0);
            break;

        case 0xe0:
            tsf_channel_set_pitchwheel (synth, ch, e.data1 | (e.data2 << 7));
            break;

        default:
            break;
    }
}

void TabSynth::chaseTo (const Song& s, double seconds)
{
    resetChannels();

    size_t i = 0;

    for (; i < s.events.size() && s.events[i].time < seconds; ++i)
    {
        const auto type = s.events[i].status & 0xf0;

        if (type != 0x80 && type != 0x90)
            apply (s.events[i]);
    }

    nextEvent = i;
}

void TabSynth::renderSamples (juce::AudioBuffer<float>& buffer, int start, int count)
{
    const auto gain = masterGain.load();
    const auto outChannels = buffer.getNumChannels();

    while (count > 0)
    {
        const auto n = juce::jmin (count, scratchFrames);
        tsf_render_float (synth, scratch.data(), n, 0);

        if (gain > 0.0f && outChannels > 0)
        {
            for (int ch = 0; ch < outChannels; ++ch)
            {
                auto* dest = buffer.getWritePointer (ch, start);
                const auto* src = scratch.data() + juce::jmin (ch, 1);

                for (int i = 0; i < n; ++i)
                    dest[i] += src[i * 2] * gain;
            }
        }

        start += n;
        count -= n;
    }
}

void TabSynth::render (juce::AudioBuffer<float>& buffer, double from, double to)
{
    if (synth == nullptr)
        return;

    const juce::SpinLock::ScopedTryLockType sl (songLock);

    if (! sl.isLocked())
        return;

    if (gainsChanged.exchange (false))
        for (int ch = 0; ch < numChannels; ++ch)
            applyVolume (ch);

    const auto numSamples = buffer.getNumSamples();

    if (needsReset.exchange (false))
    {
        for (int ch = 0; ch < numChannels; ++ch)
            tsf_channel_note_off_all (synth, ch);   // let notes ring out with their release

        lastTo = -1.0;
    }

    if (song == nullptr || to <= from)
    {
        // Stopped: only the release tails of notes that were playing.
        renderSamples (buffer, 0, numSamples);
        return;
    }

    const auto& events = song->events;

    if (lastTo < 0.0 || std::abs (from - lastTo) > jumpTolerance)
        chaseTo (*song, from);

    int done = 0;

    while (nextEvent < events.size() && events[nextEvent].time < to)
    {
        const auto& e = events[nextEvent];
        const auto at = juce::jlimit (done, numSamples, (int) ((e.time - from) / (to - from) * numSamples));
        renderSamples (buffer, done, at - done);
        done = at;
        apply (e);
        ++nextEvent;
    }

    renderSamples (buffer, done, numSamples - done);
    lastTo = to;
}
