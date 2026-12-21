#include "PracticePlayer.h"
#include "BackingSync.h"

namespace
{
    // Generous scratch size: covers a seek pre-roll plus a block at the fastest rate.
    constexpr int scratchSamples = 1 << 17;
}

PracticePlayer::PracticePlayer()
{
    formatManager.registerBasicFormats();

    for (auto& v : inputScratch)  v.resize (scratchSamples);
    for (auto& v : outputScratch) v.resize (scratchSamples);
}

//==============================================================================
void PracticePlayer::prepare (double sampleRate, int maximumBlockSize)
{
    const juce::SpinLock::ScopedLockType sl (trackLock);

    hostSampleRate = sampleRate > 0 ? sampleRate : 44100.0;
    maxBlockSize = juce::jmax (1, maximumBlockSize);

    for (auto& v : outputScratch)
        if ((int) v.size() < maxBlockSize)
            v.resize ((size_t) maxBlockSize);

    if (track != nullptr)
        configureStretch (*track);

    needsSeek = true;
    synth.prepare (hostSampleRate, maxBlockSize);
}

void PracticePlayer::configureStretch (const Track& t)
{
    stretch.presetDefault (2, (float) t.sampleRate);
    // The stretcher keeps pitch in samples; correct for file vs. host sample rate.
    stretch.setTransposeFactor ((float) (t.sampleRate / hostSampleRate));
    stretch.reset();
}

void PracticePlayer::fillInput (const Track& t, double startSample, int numSamples)
{
    const auto total = t.audio.getNumSamples();
    const auto first = (int) std::floor (startSample);
    const auto srcChannels = t.audio.getNumChannels();

    for (int ch = 0; ch < 2; ++ch)
    {
        auto* dest = inputScratch[(size_t) ch].data();
        const auto* src = t.audio.getReadPointer (juce::jmin (ch, srcChannels - 1));

        for (int i = 0; i < numSamples; ++i)
        {
            const auto idx = first + i;
            dest[i] = (idx >= 0 && idx < total) ? src[idx] : 0.0f;
        }
    }
}

void PracticePlayer::process (juce::AudioBuffer<float>& buffer)
{
    const auto numSamples = buffer.getNumSamples();

    if (const auto seekTo = pendingSeek.exchange (-1.0); seekTo >= 0.0)
    {
        position = seekTo;
        needsSeek = true;
    }

    if (! playing.load())
    {
        const auto at = position.load() - scoreOffset.load();
        synth.render (buffer, at, at);   // release tails only
        return;
    }

    const auto currentSpeed = juce::jlimit (minSpeed, maxSpeed, speed.load());
    auto pos = position.load();

    if (loopEnabled.load())
    {
        const auto ls = loopStart.load(), le = loopEnd.load();

        if (le > ls && (pos >= le || pos < ls - 0.5))
        {
            pos = ls;
            needsSeek = true;
        }
    }

    const juce::SpinLock::ScopedTryLockType sl (trackLock);

    if (sl.isLocked() && track != nullptr)
    {
        const auto& t = *track;
        const auto rate = currentSpeed * t.sampleRate / hostSampleRate;   // source samples per output sample
        const auto outCount = juce::jmin (numSamples, (int) outputScratch[0].size());

        if (needsSeek)
        {
            const auto start = pos * t.sampleRate;
            const auto seekLength = juce::jlimit (0, scratchSamples, stretch.outputSeekLength ((float) rate));
            fillInput (t, start, seekLength);
            float* in[2] = { inputScratch[0].data(), inputScratch[1].data() };
            stretch.outputSeek (in, seekLength);
            readPosition = start + seekLength;
            inputCarry = 0.0;
            needsSeek = false;
        }

        const auto exactIn = outCount * rate + inputCarry;
        const auto inCount = juce::jlimit (0, scratchSamples, (int) std::floor (exactIn));
        inputCarry = exactIn - inCount;

        fillInput (t, readPosition, inCount);
        readPosition += inCount;

        float* in[2]  = { inputScratch[0].data(),  inputScratch[1].data() };
        float* out[2] = { outputScratch[0].data(), outputScratch[1].data() };
        stretch.process (in, inCount, out, outCount);

        const auto gain = volume.load();

        for (int ch = 0; ch < buffer.getNumChannels(); ++ch)
            buffer.addFrom (ch, 0, outputScratch[(size_t) juce::jmin (ch, 1)].data(), outCount, gain);

        if (pos >= duration.load() + 0.5 && ! synth.hasSong())
            playing = false;   // ran off the end of the backing track
    }

    const auto next = pos + numSamples * currentSpeed / hostSampleRate;
    const auto offset = scoreOffset.load();
    synth.render (buffer, pos - offset, next - offset);
    position = next;

    // Without a backing track, stop a moment after the last note of the tab.
    if (synth.hasSong() && next - offset > synth.getLength() + 2.0
        && next >= duration.load() + 0.5 && ! loopEnabled.load())
    {
        playing = false;
        synth.allNotesOff();
    }
}

//==============================================================================
bool PracticePlayer::loadBackingTrack (const juce::File& file, juce::String& error)
{
    std::unique_ptr<juce::AudioFormatReader> reader (formatManager.createReaderFor (file));

    if (reader == nullptr)
    {
        error = "Unsupported or unreadable audio file: " + file.getFileName();
        return false;
    }

    if (reader->lengthInSamples <= 0 || reader->lengthInSamples > (juce::int64) std::numeric_limits<int>::max())
    {
        error = "Audio file is empty or too long: " + file.getFileName();
        return false;
    }

    auto newTrack = std::make_shared<Track>();
    newTrack->sampleRate = reader->sampleRate > 0 ? reader->sampleRate : 44100.0;

    const auto channels = (int) juce::jlimit (1u, 2u, reader->numChannels);
    newTrack->audio.setSize (channels, (int) reader->lengthInSamples);
    if (! reader->read (&newTrack->audio, 0, (int) reader->lengthInSamples, 0, true, channels > 1))
    {
        error = "Could not decode audio: " + file.getFileName();
        return false;
    }

    duration = newTrack->audio.getNumSamples() / newTrack->sampleRate;

    {
        const juce::SpinLock::ScopedLockType sl (trackLock);
        configureStretch (*newTrack);
        std::swap (track, newTrack);
        needsSeek = true;
    }

    return true;   // an in-flight analysis can finish reading the previous track
}

std::future<std::optional<double>> PracticePlayer::analyseBacking (double centre)
{
    std::shared_ptr<const Track> snapshot;
    {
        const juce::SpinLock::ScopedLockType sl (trackLock);
        snapshot = track;
    }
    return std::async (std::launch::async, [snapshot, centre, notes = synth.noteOnsets()] () -> std::optional<double>
    {
        if (! snapshot) return {};
        const auto& buffer = snapshot->audio;
        return BackingSync::estimate (buffer.getArrayOfReadPointers(), buffer.getNumChannels(),
                                      buffer.getNumSamples(), snapshot->sampleRate, notes, centre);
    });
}

void PracticePlayer::clearBackingTrack()
{
    std::shared_ptr<Track> old;

    {
        const juce::SpinLock::ScopedLockType sl (trackLock);
        std::swap (track, old);
    }

    duration = 0.0;
}

void PracticePlayer::play()
{
    pendingSeek = position.load();   // re-prime the stretcher at the current position
    playing = true;
}

void PracticePlayer::stop()
{
    playing = false;
    synth.allNotesOff();
}

void PracticePlayer::seek (double seconds)
{
    pendingSeek = juce::jmax (0.0, seconds);

    if (! playing.load())
        position = juce::jmax (0.0, seconds);
}

void PracticePlayer::setSpeed (double ratio)
{
    speed = juce::jlimit (minSpeed, maxSpeed, ratio);
}

void PracticePlayer::setLoop (bool enabled, double startSeconds, double endSeconds)
{
    loopStart = juce::jmax (0.0, startSeconds);
    loopEnd = juce::jmax (0.0, endSeconds);
    loopEnabled = enabled && endSeconds > startSeconds;
}

void PracticePlayer::setVolume (float gain)
{
    volume = juce::jlimit (0.0f, 2.0f, gain);
}

PracticePlayer::State PracticePlayer::getState() const
{
    State s;
    s.position = position.load();
    s.speed = speed.load();
    s.duration = duration.load();
    s.isPlaying = playing.load();
    s.hasTrack = s.duration > 0.0;
    return s;
}
