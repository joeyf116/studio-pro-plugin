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
    overrides.fill (-1);
    for (auto& g : channelGain)
        g = 1.0f;

    synth = tsf_load_memory (BinaryData::sonivox_sf2, BinaryData::sonivox_sf2Size);
    jassert (synth != nullptr);

    if (synth != nullptr)
    {
        tsf_set_output (synth, TSF_STEREO_UNWEAVED, 44100, -3.0f);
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
bool TabSynth::loadMidi (const void* data, size_t size, juce::String& error, bool keyedBends)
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
        const auto trackStart = newSong->events.size();

        for (const auto* holder : *track)
        {
            const auto& m = holder->message;

            if (m.isMetaEvent() || m.isSysEx() || m.getRawDataSize() < 2)
                continue;

            const auto* raw = m.getRawData();
            // Collapse the private key marker before sorting tracks together.
            int bendKey = -1;
            if (keyedBends && (raw[0] & 0xf0) == 0xe0 && newSong->events.size() > trackStart)
            {
                const auto& prev = newSong->events.back();
                if (prev.status == (0xb0 | (raw[0] & 15)) && prev.data1 == 119 && juce::exactlyEqual (prev.time, m.getTimeStamp()))
                {
                    bendKey = prev.data2;
                    newSong->events.pop_back();
                }
            }
            newSong->events.push_back ({ m.getTimeStamp(), raw[0],
                                         raw[1],
                                         (juce::uint8) (m.getRawDataSize() > 2 ? raw[2] : 0), bendKey });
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
                          if (! juce::exactlyEqual (a.time, b.time)) return a.time < b.time;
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

std::vector<BackingSync::Note> TabSynth::noteOnsets() const
{
    // Only the message thread replaces the song. The audio thread only reads its events.
    constexpr int drums = 9;
    std::vector<BackingSync::Note> notes;
    if (song != nullptr)
        for (const auto& event : song->events)
            if ((event.status & 0xf0) == 0x90 && event.data2 != 0)
                notes.push_back ({ event.time, (event.status & 0x0f) == drums ? -1 : (int) event.data1 });
    return notes;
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

TabSynth::Bank TabSynth::readBank (const juce::File& file)
{
    Bank next (nullptr, tsf_close);
    if (file == juce::File{})
        next.reset (tsf_load_memory (BinaryData::sonivox_sf2, BinaryData::sonivox_sf2Size));
    else
    {
        juce::MemoryBlock data;
        if (! file.hasFileExtension ("sf2") || file.getSize() > 256 * 1024 * 1024 || ! file.loadFileAsData (data)
            || data.getSize() < 12 || std::memcmp (data.getData(), "RIFF", 4) || std::memcmp (static_cast<const char*> (data.getData()) + 8, "sfbk", 4))
            return next;
        next.reset (tsf_load_memory (data.getData(), (int) data.getSize()));
    }
    if (next)
    {
        for (int i = 0; i < 128; ++i)
            if (tsf_get_presetindex (next.get(), 0, i) < 0) { next.reset(); return next; }
        if (tsf_get_presetindex (next.get(), 128, 0) < 0 || ! tsf_set_max_voices (next.get(), maxVoices)
            || ! tsf_channel_init (next.get(), numChannels - 1)) next.reset();
    }
    return next;
}

void TabSynth::installBank (Bank next)
{
    if (! next) return;
    {
        const juce::SpinLock::ScopedLockType lock (songLock);
        auto* old = synth;
        synth = next.release();
        next.reset (old);
        tsf_set_output (synth, TSF_STEREO_UNWEAVED, (int) std::lround (sampleRate), -3.0f);
        resetChannels();
        needsReset = true;
    }
}

void TabSynth::setPrograms (const std::array<int, numChannels>& programs)
{
    const juce::SpinLock::ScopedLockType lock (songLock);
    if (programs != overrides) { overrides = programs; programsChanged = true; }
}

void TabSynth::setGain (float gain)
{
    masterGain = juce::jlimit (0.0f, 4.0f, gain);
}

//==============================================================================
void TabSynth::prepare (double newSampleRate, int)
{
    const juce::SpinLock::ScopedLockType lock (songLock);
    sampleRate = newSampleRate > 0 ? newSampleRate : 44100.0;
    updateRoom();
    room.setSampleRate (sampleRate);
    room.reset();

    if (synth != nullptr)
    {
        tsf_note_off_all (synth);
        tsf_set_output (synth, TSF_STEREO_UNWEAVED, (int) std::lround (sampleRate), -3.0f);
    }

    needsReset = true;
    lastTo = -1.0;
}

void TabSynth::resetChannels()
{
    for (int ch = numChannels - 1; ch >= 0; --ch)
    {
        tsf_channel_sounds_off_all (synth, ch);
        original[(size_t) ch] = 0;
        tsf_channel_set_presetnumber (synth, ch, juce::jmax (0, overrides[(size_t) ch]), ch == drumChannel ? 1 : 0);
        tsf_channel_set_pitchwheel (synth, ch, 8192);
        tsf_channel_set_pitchrange (synth, ch, 2.0f);
        tsf_channel_set_pan (synth, ch, 0.5f);
        tsf_channel_set_sustain (synth, ch, 0);
        keyWheels[(size_t) ch].fill (-1);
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

// TinySoundFont exposes only channel pitch bends. Use its own voice tuning
// calculation so the region root, fine tuning and sample rate stay intact.
void TabSynth::tuneKey (int ch, int key, int wheel)
{
    const auto shift = (float) (wheel - 8192) / 8192.0f * tsf_channel_get_pitchrange (synth, ch)
                     + tsf_channel_get_tuning (synth, ch);
    for (int i = 0; i < synth->voiceNum; ++i)
    {
        auto& voice = synth->voices[i];
        if (voice.playingPreset >= 0 && voice.playingChannel == ch && voice.playingKey == key
            && voice.ampenv.segment < TSF_SEGMENT_RELEASE)
            tsf_voice_calcpitchratio (&voice, shift, synth->outSampleRate);
    }
}

void TabSynth::updateRoom()
{
    const auto amount = roomAmount.load();
    if (juce::exactlyEqual (amount, appliedRoom)) return;
    appliedRoom = amount;
    juce::Reverb::Parameters p;
    p.roomSize = 0.22f;
    p.damping = 0.68f;
    p.width = 0.85f;
    p.wetLevel = amount * 0.25f;
    p.dryLevel = 0.5f - amount * 0.04f;
    room.setParameters (p);
}

void TabSynth::apply (const Event& e)
{
    const int ch = e.status & 0x0f;

    switch (e.status & 0xf0)
    {
        case 0x90:
            if (e.data2 > 0)
            {
                tsf_channel_note_on (synth, ch, e.data1, (float) e.data2 / 127.0f);
                const auto wheel = keyWheels[(size_t) ch][e.data1];
                if (wheel >= 0) tuneKey (ch, e.data1, wheel);
                break;
            }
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
            original[(size_t) ch] = e.data1;
            tsf_channel_set_presetnumber (synth, ch, overrides[(size_t) ch] < 0 ? e.data1 : overrides[(size_t) ch], ch == drumChannel ? 1 : 0);
            break;

        case 0xe0:
            if (e.bendKey >= 0)
            {
                const int wheel = e.data1 | (e.data2 << 7);
                keyWheels[(size_t) ch][(size_t) e.bendKey] = wheel;
                tuneKey (ch, e.bendKey, wheel);
            }
            else
            {
                auto& wheels = keyWheels[(size_t) ch];
                const auto wheel = e.data1 | (e.data2 << 7);
                // A channel-wide whammy change supersedes earlier key bends,
                // even if the channel wheel itself was already centred.
                if (tsf_channel_get_pitchwheel (synth, ch) == wheel)
                    for (int key = 0; key < 128; ++key)
                        if (wheels[(size_t) key] >= 0) tuneKey (ch, key, wheel);
                wheels.fill (-1);
                tsf_channel_set_pitchwheel (synth, ch, wheel);
            }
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

        if (type != 0x80 && type != 0x90 && s.events[i].bendKey < 0)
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
        room.processStereo (scratch.data(), scratch.data() + n, n);

        const float initialGain = currentGain > 0 ? currentGain : gain;
        const float step = (gain - initialGain) / (float) n;
        currentGain = gain;
        if (gain > 0.0f && outChannels > 0)
        {
            float energy = 0;
            for (int ch = 0; ch < outChannels; ++ch)
            {
                auto* dest = buffer.getWritePointer (ch, start);
                const auto* src = scratch.data() + juce::jmin (ch, 1) * n;

                float peak = 0;
                for (int i = 0; i < n; ++i)
                {
                    const auto sample = (outChannels == 1 ? 0.5f * (src[i] + src[n + i]) : src[i]) * (initialGain + step * (float) i);
                    peak = juce::jmax (peak, std::abs (sample));
                    energy += sample * sample;
                    dest[i] += sample;
                }
                tabPeak.push (peak);
            }
            tabRms.add (energy / (float) outChannels, n);
        }

        start += n;
        count -= n;
    }
}

void TabSynth::render (juce::AudioBuffer<float>& buffer, double from, double to)
{
    const juce::SpinLock::ScopedTryLockType sl (songLock);
    if (! sl.isLocked() || synth == nullptr) return;
    if (programsChanged)
    {
        for (size_t ch = 0; ch < numChannels; ++ch)
            tsf_channel_set_presetnumber (synth, (int) ch, overrides[ch] < 0 ? original[ch] : overrides[ch], ch == drumChannel ? 1 : 0);
        programsChanged = false;
    }

    updateRoom();
    if (gainsChanged.exchange (false))
        for (int ch = 0; ch < numChannels; ++ch)
            applyVolume (ch);

    const auto numSamples = buffer.getNumSamples();

    if (needsReset.exchange (false))
    {
        for (int ch = 0; ch < numChannels; ++ch)
            tsf_channel_note_off_all (synth, ch);   // let notes ring out with their release

        room.reset();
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
